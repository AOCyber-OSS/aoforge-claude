'use strict';

/**
 * decision-client.cjs — the one client every decision call site uses (quick 49, TRD 49-05).
 *
 *   createClient({planningDir, env, home, now, deps}) -> {config, mode(useCase), decide(useCase, input, heuristic, opts)}
 *   decideOnce(planningDir, useCase, input, heuristic, opts)   one decision, never throws
 *   resolveEndpoint(role, cfg, env)                            the only place config and env become an endpoint
 *   REASONS                                                    every reason string a result can carry
 *
 * decide() always answers {value, source: 'heuristic'|'model', mode, reason, p, ms}. `value` is the caller's own
 * rule-based answer (`heuristic`) unless mode is `on` and the model answered; then source is 'model', reason null.
 * Whatever goes wrong the caller gets its heuristic and a named reason, and nothing here throws or waits past the
 * configured timeout (plus about a second for a health probe). The call sites act on `source === 'model'` only.
 *
 *   off      the use case is off, decision is disabled or skipped, the config was refused, or a test runs without
 *            AOFORGE_DECISION_STATE_DIR. Nothing is read, written or sent.
 *   shadow   the heuristic acts. The call writes one job file and, when fewer than two workers run, starts one
 *            detached worker (decision-worker.cjs) that asks the model and appends model vs heuristic to the shadow log.
 *            A shadow call never probes and never waits for the model.
 *   on       the model's answer acts, when the cached or probed health is up. A down, missing or cold model, a timeout,
 *            an answer that does not parse and any error give the heuristic with the reason.
 *
 * Top-level requires are decision-config.cjs and builtins only: a hook in a project with decision disabled pays one small
 * require and one config read. The store, transport, System One port, adapters and notices load on first need.
 *
 * Objective 84's gateway can take over the `decision` role by replacing resolveEndpoint (and the injected transport);
 * no call site changes. The extra exports (makeRuntime, prepareInputs, resolveParts) are for decision-worker.cjs.
 */

const os = require('os');
const path = require('path');
const { readDecisionConfig, modeFor, stateDir, validateBaseUrl, DEFAULTS } = require('./decision-config.cjs');

const REASONS = Object.freeze([
  'off', 'shadow', 'not-asked', 'unavailable:down', 'unavailable:missing', 'unavailable:cold',
  'timeout', 'malformed', 'error',
]);

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function testContext(env) {
  return Boolean(env && env.NODE_TEST_CONTEXT);
}

// A client built with an env that lacks NODE_TEST_CONTEXT is still inside `node --test` when the process is.
function inTestRun(env) {
  return testContext(env) || testContext(process.env);
}

// ---- endpoint ----

/**
 * resolveEndpoint(role, cfg, env) -> {role: 'decision', kind: 'systemone', baseUrl, model, keepAlive, timeoutMs} | {error}.
 * `cfg` is a readDecisionConfig result (the env overrides AOFORGE_DECISION_BASE_URL and AOFORGE_DECISION_MODEL are
 * already in it); with no cfg it is read from `env`. A refused base URL or a missing model is an {error}, never a default.
 */
function resolveEndpoint(role, cfg, env) {
  if (role !== 'decision') return { error: `no endpoint for role ${JSON.stringify(role)}` };
  const c = isObject(cfg) ? cfg : readDecisionConfig(null, { env: env || process.env });
  const url = validateBaseUrl(c.baseUrl);
  if (!url.ok) return { error: `decision base URL refused: ${url.error}` };
  if (typeof c.model !== 'string' || c.model === '') return { error: 'decision model is not set' };
  return {
    role: 'decision',
    kind: 'systemone',
    baseUrl: url.url,
    model: c.model,
    keepAlive: typeof c.keepAlive === 'string' && c.keepAlive !== '' ? c.keepAlive : DEFAULTS.keepAlive,
    timeoutMs: Number.isFinite(c.timeoutMs) && c.timeoutMs > 0 ? c.timeoutMs : DEFAULTS.timeoutMs,
  };
}

// ---- lazily loaded parts ----

function defaultSpawnWorker(env) {
  return (dir) => {
    if (inTestRun(env)) return; // a test sees the job file; it never starts a process
    try {
      const childProcess = require('child_process');
      const workerEnv = {};
      if (env.PATH) workerEnv.PATH = env.PATH;
      if (env.HOME) workerEnv.HOME = env.HOME;
      if (env.AOFORGE_DECISION_STATE_DIR) workerEnv.AOFORGE_DECISION_STATE_DIR = env.AOFORGE_DECISION_STATE_DIR;
      const child = childProcess.spawn(process.execPath, [path.join(__dirname, 'decision-worker.cjs'), dir], {
        detached: true,
        stdio: 'ignore',
        env: workerEnv,
      });
      child.on('error', () => {}); // a spawn failure must not become an uncaught exception in the hook
      child.unref();
    } catch { /* fail open: the job file stays and the next call tries again */ }
  };
}

/**
 * resolveParts({deps, env, home, homeGiven, now}) -> {store, so, request, lookup, spawnWorker, notify}. Anything in
 * `deps` wins; the rest is the real module, required here (not at load time).
 */
function resolveParts({ deps = {}, env, home, homeGiven, now }) {
  return {
    store: deps.store || require('./decision-store.cjs'),
    so: require('./decision-systemone.cjs'),
    lookup: deps.lookup || require('./decision-usecases.cjs').get,
    request: deps.request || ((req) => {
      const transport = require('./decision-transport.cjs');
      const transportEnv = !testContext(env) && testContext(process.env) ? { ...env, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT } : env;
      return transport.request(req, { env: transportEnv });
    }),
    spawnWorker: deps.spawnWorker || defaultSpawnWorker(env),
    notify: deps.notify || ((n) => {
      if (inTestRun(env) && !homeGiven) return; // a test that did not choose a HOME never writes the real one
      const notices = require('./notices.cjs');
      notices.appendNotice(
        notices.globalNoticesPath(home),
        { level: n.level, source: n.source, message: n.message, key: n.key },
        { now: new Date(now()) },
      );
    }),
  };
}

/**
 * prepareInputs(adapter, input, prepareDeferred) -> {reason: 'not-asked'} | {prepared, inputs}. `prepared` is the
 * adapter's prepared input; `inputs` are the request inputs (one, or one per chunk) after shouldAsk said yes for each.
 * A deferPrepare adapter is prepared only when prepareDeferred is true (the worker, or mode on); otherwise `prepared`
 * is the raw input, `inputs` is null and nothing is asked, because a shadow job carries the raw locator.
 */
function prepareInputs(a, input, prepareDeferred) {
  const deferred = a.deferPrepare === true;
  if (deferred && !prepareDeferred) return { prepared: input, inputs: null };
  let prepared = input;
  if (typeof a.prepare === 'function') prepared = a.prepare(input);
  if (prepared === null || prepared === undefined) return { reason: 'not-asked' };
  const inputs = typeof a.chunks === 'function' ? a.chunks(prepared) : [prepared];
  if (!Array.isArray(inputs) || inputs.length === 0) return { reason: 'not-asked' };
  if (typeof a.shouldAsk === 'function' && !inputs.every((x) => a.shouldAsk(x))) return { reason: 'not-asked' };
  return { prepared, inputs };
}

// ---- the client ----

/**
 * createClient({planningDir, env = process.env, home = os.homedir(), now = Date.now, deps = {}}).
 * deps: {request, store, lookup, spawnWorker, notify} replace the transport, store module, adapter lookup, worker spawn
 * and notice writer. `home` is where the global notice goes; a test passes a temp one.
 */
function createClient(opts = {}) {
  const o = isObject(opts) ? opts : {};
  const env = isObject(o.env) ? o.env : process.env;
  const homeGiven = typeof o.home === 'string' && o.home !== '';
  const home = homeGiven ? o.home : os.homedir();
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const deps = isObject(o.deps) ? o.deps : {};

  const cfg = readDecisionConfig(o.planningDir || null, { env });
  const guard = testContext(env) && !env.AOFORGE_DECISION_STATE_DIR;
  const mode = (useCase) => (guard ? 'off' : modeFor(cfg, useCase));

  function decide(useCase, input, heuristic, callOpts) {
    const call = isObject(callOpts) ? callOpts : {};
    let t0 = 0;
    try {
      t0 = now();
    } catch { /* the clock is the caller's; ms stays 0 */ }
    const elapsed = () => {
      try {
        return Math.max(0, now() - t0);
      } catch {
        return 0;
      }
    };
    const fallback = (reason, m) => ({ value: heuristic, source: 'heuristic', mode: m, reason, p: null, ms: elapsed() });
    let m = 'off';
    try {
      m = mode(useCase);
      if (m === 'off') return fallback('off', 'off');

      const parts = resolveParts({ deps, env, home, homeGiven, now });
      const ep = resolveEndpoint('decision', cfg, env);
      if (ep.error) return fallback('error', m);
      const dir = stateDir({ env, home });
      const a = parts.lookup(useCase);
      if (!isObject(a)) return fallback('error', m);

      const pre = prepareInputs(a, input, m === 'on');
      if (pre.reason) return fallback(pre.reason, m);

      if (m === 'shadow') {
        const st = parts.store;
        const rec = st.freshHealth(st.readHealth(dir, ep), now());
        if (rec && (rec.status === 'down' || rec.status === 'missing')) return fallback(`unavailable:${rec.status}`, m);
        const file = st.writeJob(dir, {
          kind: 'shadow',
          use_case: useCase,
          input: pre.prepared,
          heuristic,
          baseUrl: ep.baseUrl,
          model: ep.model,
          keepAlive: ep.keepAlive,
          timeoutMs: ep.timeoutMs,
          created_at: now(),
        });
        if (!file) return fallback('error', m);
        if (st.runningCount(dir, now()) < st.MAX_WORKERS) parts.spawnWorker(dir, env);
        return fallback('shadow', m);
      }

      return fallback('error', m);
    } catch {
      return fallback('error', m);
    }
  }

  return { config: cfg, mode, decide };
}

/**
 * decideOnce(planningDir, useCase, input, heuristic, opts) -> the decide() result; one call with a client of its own.
 * opts: {env, home, now, deps} for createClient and {coldWaitMs} for decide. Any exception gives the heuristic, 'error'.
 */
function decideOnce(planningDir, useCase, input, heuristic, opts) {
  try {
    const o = isObject(opts) ? opts : {};
    const c = createClient({ planningDir, env: o.env, home: o.home, now: o.now, deps: o.deps });
    return c.decide(useCase, input, heuristic, { coldWaitMs: o.coldWaitMs });
  } catch {
    return { value: heuristic, source: 'heuristic', mode: 'off', reason: 'error', p: null, ms: 0 };
  }
}

module.exports = { createClient, decideOnce, resolveEndpoint, REASONS, resolveParts, prepareInputs };
