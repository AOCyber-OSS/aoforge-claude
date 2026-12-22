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

// ---- the runtime: probe, request, fail-open bookkeeping (shared with decision-worker.cjs) ----

const PROBE_TIMEOUT_MAX_MS = 1500; // two probe GETs at most, so a hung Ollama costs a hook 3 s, not 4
const PROBE_TIMEOUT_MIN_MS = 100;
const BUDGET_SLACK_MS = 1000; // a call may spend timeoutMs plus this on the probe and the request together
const MIN_REQUEST_MS = 200; // below this much budget left, a request is not worth sending

const probeTimeoutMs = (timeoutMs) => Math.max(PROBE_TIMEOUT_MIN_MS, Math.min(PROBE_TIMEOUT_MAX_MS, Math.floor(timeoutMs / 2)));

function firstLine(text, max = 160) {
  return String(text === null || text === undefined ? '' : text).split('\n')[0].slice(0, max);
}

function noticeMessage(ep, status) {
  return `Local decision model ${ep.model} at ${ep.baseUrl} is ${status}; AOForge is using its rule-based checks. Run \`aof-tools decision probe\` to re-check.`;
}

/**
 * makeRuntime({dir, ep, store, so, request, now, notify, spawnWorker, env}) -> {ask, post, record, setHealth,
 * maybeNotice, maybeWarm, spawnIfRoom}. One endpoint, one state dir. The client builds one per mode-on call; the worker
 * builds one per job. Nothing here throws: every side effect (health, notice, warm-up, log) is best effort.
 *
 *   ask(adapter, inputs, {coldWaitMs, warm}) -> {ok: true, value, p, ms} | {ok: false, reason, ms}
 *     Reads the cached health or probes (GET /api/tags, /api/ps), then POSTs one System One request per input and
 *     joins the answers. A cold model is a fallback unless coldWaitMs > 0 (then the request waits through the load).
 *   post(body, timeoutMs, warm) -> {ok: true, r} | {ok: false, reason}   one POST /v1/systemone, health bookkeeping
 *   record({useCase, mode, source, a, input, heuristic, res})            one shadow-log line, excerpt only
 */
function makeRuntime({ dir, ep, store, so, request, now, notify, spawnWorker, env }) {
  const iso = () => new Date(now()).toISOString();

  function setHealth(status, error, ms) {
    const rec = { status, base_url: ep.baseUrl, model: ep.model, checked_at: iso(), ms: ms || 0, error: error ? firstLine(error) : null };
    try {
      store.writeHealth(dir, rec);
    } catch { /* fail open: the next call probes again */ }
    return rec;
  }

  function spawnIfRoom() {
    try {
      if (store.runningCount(dir, now()) < store.MAX_WORKERS) spawnWorker(dir, env);
    } catch { /* the job stays queued */ }
  }

  // One global notice per outage: at most every NOTICE_QUIET_MS, whichever process (hook or worker) sees it first.
  function maybeNotice(status) {
    try {
      const t = now();
      if (store.stampAgeMs(dir, 'notice', t) <= store.NOTICE_QUIET_MS) return;
      store.touchStamp(dir, 'notice', t);
      notify({ level: 'warn', source: 'decision', key: 'decision-unavailable', status, model: ep.model, baseUrl: ep.baseUrl, message: noticeMessage(ep, status) });
    } catch { /* a notice must never change an answer */ }
  }

  // One warm-up request per WARM_GUARD_MS: queue a job and make sure a worker will run it.
  function maybeWarm() {
    try {
      const t = now();
      if (store.stampAgeMs(dir, 'warm', t) <= store.WARM_GUARD_MS) return;
      store.touchStamp(dir, 'warm', t);
      const file = store.writeJob(dir, {
        kind: 'warm', baseUrl: ep.baseUrl, model: ep.model, keepAlive: ep.keepAlive, timeoutMs: ep.timeoutMs, created_at: t,
      });
      if (file) spawnIfRoom();
    } catch { /* fail open */ }
  }

  function post(body, timeoutMs, warm) {
    let r = null;
    try {
      r = request({ method: 'POST', url: `${ep.baseUrl}/v1/systemone`, body, timeoutMs });
    } catch {
      r = null;
    }
    if (!isObject(r)) return { ok: false, reason: 'error' };
    if (r.timedOut === true) {
      setHealth('cold', r.error || 'timeout', r.ms); // a loading model: the short cold TTL brings a re-probe soon
      if (warm) maybeWarm();
      return { ok: false, reason: 'timeout' };
    }
    if (r.status === 404) {
      setHealth('missing', 'no /v1/systemone', r.ms);
      maybeNotice('missing');
      return { ok: false, reason: 'unavailable:missing' };
    }
    if (r.ok !== true) {
      if (!(r.status > 0)) { // no HTTP status was seen: refused, reset, unreachable, or the transport failed
        setHealth('down', r.error, r.ms);
        maybeNotice('down');
        return { ok: false, reason: 'unavailable:down' };
      }
      return { ok: false, reason: r.status === 200 ? 'malformed' : 'error' };
    }
    return { ok: true, r };
  }

  function ask(a, inputs, o = {}) {
    const t0 = now();
    const fail = (reason) => ({ ok: false, reason, ms: Math.max(0, now() - t0) });

    let rec = store.freshHealth(store.readHealth(dir, ep), t0);
    if (!rec) {
      rec = store.probe({ baseUrl: ep.baseUrl, model: ep.model, timeoutMs: probeTimeoutMs(ep.timeoutMs) }, { request, now });
      try {
        store.writeHealth(dir, rec);
      } catch { /* fail open */ }
    }
    if (rec.status === 'down' || rec.status === 'missing') {
      maybeNotice(rec.status);
      return fail(`unavailable:${rec.status}`);
    }
    const cold = rec.status === 'cold';
    const coldWaitMs = Number.isFinite(o.coldWaitMs) && o.coldWaitMs > 0 ? o.coldWaitMs : 0;
    if (cold && coldWaitMs === 0) {
      if (o.warm) maybeWarm();
      return fail('unavailable:cold');
    }

    const wanted = cold ? Math.max(ep.timeoutMs, coldWaitMs) : ep.timeoutMs;
    const endAt = t0 + wanted + BUDGET_SLACK_MS;
    const values = [];
    const ps = [];
    for (const x of inputs) {
      const remaining = endAt - now();
      if (remaining < MIN_REQUEST_MS) return fail('timeout');
      let body;
      let questions;
      try {
        questions = a.questions(x);
        body = so.buildRequest(ep.model, a.state(x), questions, { keepAlive: ep.keepAlive });
      } catch {
        return fail('error');
      }
      const res = post(body, Math.min(wanted, remaining), o.warm === true);
      if (!res.ok) return fail(res.reason);
      let out;
      try {
        out = a.fromAnswers(so.parseResponse(res.r.json, questions).answers, x);
      } catch (e) {
        return fail(e instanceof so.ParseError ? 'malformed' : 'error');
      }
      if (!isObject(out) || out.value === undefined) return fail('malformed');
      values.push(out.value);
      ps.push(out.p);
    }
    if (cold) setHealth('up', null, 0); // an answer proves the model is loaded
    const chunked = typeof a.chunks === 'function';
    return {
      ok: true,
      value: chunked ? [].concat(...values) : values[0],
      p: chunked ? [].concat(...ps) : ps[0],
      ms: Math.max(0, now() - t0),
    };
  }

  function record({ useCase, mode, source, a, input, heuristic, res }) {
    try {
      const ok = res.ok === true;
      let agree = null;
      if (ok) {
        try {
          agree = typeof a.agree === 'function' ? Boolean(a.agree(heuristic, res.value)) : heuristic === res.value;
        } catch { /* agree stays null */ }
      }
      let excerpt = '';
      try {
        if (typeof a.logExcerpt === 'function') excerpt = String(a.logExcerpt(input) || '');
      } catch { /* no excerpt */ }
      store.appendRecord(dir, {
        use_case: useCase,
        mode,
        source,
        model: ep.model,
        heuristic,
        value: ok ? res.value : null,
        p: ok ? res.p : null,
        agree,
        ms: res.ms,
        reason: ok ? null : res.reason,
        excerpt,
      }, now());
    } catch { /* the log is best effort */ }
  }

  return { ask, post, record, setHealth, maybeNotice, maybeWarm, spawnIfRoom };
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

      const rt = makeRuntime({ dir, ep, store: parts.store, so: parts.so, request: parts.request, now, notify: parts.notify, spawnWorker: parts.spawnWorker, env });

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
        rt.spawnIfRoom();
        return fallback('shadow', m);
      }

      const res = rt.ask(a, pre.inputs, { coldWaitMs: call.coldWaitMs, warm: true });
      rt.record({ useCase, mode: 'on', source: 'on', a, input: pre.prepared, heuristic, res });
      if (!res.ok) return fallback(res.reason, m);
      return { value: res.value, source: 'model', mode: 'on', reason: null, p: res.p, ms: elapsed() };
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

module.exports = { createClient, decideOnce, resolveEndpoint, REASONS, resolveParts, prepareInputs, makeRuntime };
