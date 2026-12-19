'use strict';

/**
 * decision-cli.cjs — `aof-tools decision status|probe|shadow-report` (quick 49, TRD 49-11): how the user sees and checks
 * the local decision model, and decides from evidence which use cases to turn from shadow to on.
 *
 *   status          the decision.* config (enabled, model, baseUrl, timeoutMs, every use case's mode, errors), the cached
 *                   health with its age, and the use cases that are not wired. It reads files only: no request.
 *   probe           one health check of the configured loopback endpoint (GET /api/tags, then /api/ps), written to the
 *                   health cache. A disabled config still probes: the user is checking before turning the model on. At
 *                   most one probe per 60 s: inside that window it prints the cached record instead of asking again,
 *                   and its GETs use half the call timeout (at most 1.5 s), the way the client's own probe does.
 *   shadow-report   per use case and mode (shadow, on): records, model answers, agreement with the heuristic, unavailable
 *                   and dropped counts, p50 and p95 latency. It reads the shadow JSONL only.
 *
 * These share the `decision` command with the decision queue (`open|answer`, planning-verbs-cli.cjs); the dispatcher sends
 * only these three names here. They write nothing to the project (probe writes the runtime health cache). Unknown flags
 * are refused twice: by the dispatcher's flag guard (FLAG_SPEC `decision`) and here, so a direct call is as strict.
 *
 * Output: prose by default, the result JSON with --raw (the same as the planning verbs).
 *
 * execute(cwd, args, deps) -> {exit, result, text} | {exit: 1, error}   the whole command without process I/O, for tests
 *   deps: {env, home, now, request}   the environment, HOME, a clock and a transport stand-in (decision-transport.request)
 * cmdDecisionModel(cwd, args, raw, deps)   execute + print + exit
 */

const { findProjectRoot, planningRoot } = require('./compat.cjs');
const {
  USE_CASES, EXCLUDED, readDecisionConfig, modeFor, stateDir,
} = require('./decision-config.cjs');
const { resolveEndpoint } = require('./decision-client.cjs');
const store = require('./decision-store.cjs');

const SUBCOMMANDS = Object.freeze(['status', 'probe', 'shadow-report']);

/** The flags each subcommand accepts (all of them take a value). `--raw`, `--cwd` and `--help` are the dispatcher's. */
const FLAGS = Object.freeze({
  status: Object.freeze([]),
  probe: Object.freeze([]),
  'shadow-report': Object.freeze(['--since', '--use-case']),
});

const DAY_MS = 86400000;
const DEFAULT_SINCE_DAYS = 7;
/** At most one probe per this long, per endpoint and model: inside it `probe` answers from the health cache. */
const PROBE_MIN_INTERVAL_MS = 60000;
// The client's probe timeout (decision-client.cjs probeTimeoutMs): half the call timeout, between 100 ms and 1.5 s, so a
// health GET is always shorter than the decision call it guards.
const PROBE_TIMEOUT_MAX_MS = 1500;
const PROBE_TIMEOUT_MIN_MS = 100;
const MODE_ORDER = ['shadow', 'on'];

const probeTimeoutMs = (timeoutMs) => Math.max(PROBE_TIMEOUT_MIN_MS, Math.min(PROBE_TIMEOUT_MAX_MS, Math.floor(timeoutMs / 2)));

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const fail = (error) => ({ exit: 1, error });
const done = (result, text) => ({ exit: 0, result, text });

// ---- flags ----

function parseFlags(sub, rest) {
  const accepted = FLAGS[sub];
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (typeof token !== 'string') continue;
    if (!token.startsWith('--')) return { error: `unexpected argument ${token} for decision ${sub}` };
    const eq = token.indexOf('=');
    const name = eq === -1 ? token : token.slice(0, eq);
    if (!accepted.includes(name)) {
      const list = accepted.length > 0 ? `accepted: ${accepted.join(', ')}` : 'it takes no flags';
      return { error: `unknown flag ${name} for decision ${sub} (${list})` };
    }
    let value;
    if (eq !== -1) {
      value = token.slice(eq + 1);
    } else if (typeof rest[i + 1] === 'string' && !rest[i + 1].startsWith('--')) {
      value = rest[i + 1];
      i += 1;
    }
    const noValue = name === '--since' ? '--since needs a number of days' : '--use-case needs a use case name';
    if (value === undefined || value === '') return { error: noValue };
    flags[name === '--since' ? 'since' : 'useCase'] = value;
  }
  return { flags };
}

/** `--since` as a number of days, or an error: a plain positive decimal, so `1e3`, `0x10` and `-5` are refused. */
function parseDays(text) {
  if (text === undefined) return { days: DEFAULT_SINCE_DAYS };
  const days = /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  if (!(days > 0)) return { error: `--since expects a positive number of days, got ${text}` };
  return { days };
}

function checkUseCase(name) {
  if (name === undefined) return { useCase: null };
  if (has(EXCLUDED, name)) return { error: `${name} is not wired (${EXCLUDED[name]}), so it has no records` };
  if (!USE_CASES.includes(name)) return { error: `unknown use case ${name} (use cases: ${USE_CASES.join(', ')})` };
  return { useCase: name };
}

// ---- shared ----

function context(cwd, deps) {
  const env = isObject(deps.env) ? deps.env : process.env;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const root = findProjectRoot(cwd);
  return {
    env,
    now,
    planningDir: root ? planningRoot(root) : null,
    dir: stateDir({ env, ...(typeof deps.home === 'string' && deps.home !== '' ? { home: deps.home } : {}) }),
  };
}

/** The time a health record was taken, epoch ms (NaN when it has none); the store writes ISO strings. */
function checkedAtMs(health) {
  const v = isObject(health) ? health.checked_at : undefined;
  if (typeof v === 'number') return v;
  return typeof v === 'string' ? Date.parse(v) : NaN;
}

/** formatAge(ms) -> '45 s', '2 min', '3 h' or '4 d'. */
function formatAge(ms) {
  const s = Math.max(0, ms) / 1000;
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 129600) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

const cell = (v) => (v === null || v === undefined ? '-' : String(v));
const table = (head, rows) => [
  `| ${head.join(' | ')} |`,
  `|${head.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
];

// ---- status ----

function healthView(rec, nowMs) {
  if (!isObject(rec)) return null;
  const at = checkedAtMs(rec);
  return {
    status: rec.status,
    base_url: rec.base_url,
    model: rec.model,
    checked_at: Number.isFinite(at) ? new Date(at).toISOString() : null,
    age_ms: Number.isFinite(at) ? Math.max(0, nowMs - at) : null,
    ms: Number.isFinite(rec.ms) ? rec.ms : null,
    error: typeof rec.error === 'string' && rec.error !== '' ? rec.error : null,
    fresh: store.freshHealth(rec, nowMs) !== null,
  };
}

function healthLines(health) {
  if (health === null) return ['health: never probed'];
  const parts = [];
  if (health.age_ms !== null) parts.push(`${formatAge(health.age_ms)} ago`);
  if (health.ms !== null) parts.push(`${health.ms} ms`);
  if (!health.fresh) parts.push('stale');
  const lines = [`health: ${health.status}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`];
  if (health.error !== null) lines.push(`health error: ${health.error}`);
  return lines;
}

function runStatus(ctx) {
  const cfg = readDecisionConfig(ctx.planningDir, { env: ctx.env });
  const nowMs = ctx.now();
  const health = healthView(store.readHealth(ctx.dir, { baseUrl: cfg.baseUrl, model: cfg.model }), nowMs);
  const config = {
    enabled: cfg.enabled,
    skipped: cfg.skipped === true,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    timeoutMs: cfg.timeoutMs,
    keepAlive: cfg.keepAlive,
    sources: cfg.sources,
    useCases: Object.fromEntries(USE_CASES.map((name) => [name, cfg.useCases[name]])),
    effective: Object.fromEntries(USE_CASES.map((name) => [name, modeFor(cfg, name)])),
    errors: cfg.errors,
  };
  const result = { config, state_dir: ctx.dir, health, excluded: { ...EXCLUDED } };

  const fromEnv = (key, name) => (cfg.sources && cfg.sources[key] === 'env' ? ` (from ${name})` : '');
  const text = [
    `enabled: ${config.skipped ? 'no (AOFORGE_SKIP_DECISION=1)' : config.enabled ? 'yes' : 'no'}`,
    `model: ${config.model}${fromEnv('model', 'AOFORGE_DECISION_MODEL')}`,
    `baseUrl: ${config.baseUrl}${fromEnv('baseUrl', 'AOFORGE_DECISION_BASE_URL')}`,
    `timeoutMs: ${config.timeoutMs}`,
    `keepAlive: ${config.keepAlive}`,
    `state: ${ctx.dir}`,
    ...(config.errors.length > 0 ? ['errors:', ...config.errors.map((e) => `  - ${e}`)] : ['errors: none']),
    '',
    ...table(['use case', 'mode', 'effective'], USE_CASES.map((name) => [name, config.useCases[name], config.effective[name]])),
    '',
    ...healthLines(health),
    `not wired: ${Object.keys(EXCLUDED).join(', ')} (reasons: decision status --raw)`,
  ].join('\n');
  return done(result, text);
}

// ---- probe ----

function probeNote(rec) {
  if (rec.status === 'cold') return 'The model is pulled but not loaded: the first model call loads it (it can take a minute); the rule-based checks run until then.';
  if (rec.status === 'missing') return `${rec.error || `model ${rec.model} is not pulled`}; the rule-based checks run.`;
  if (rec.status === 'down') return `${rec.error || 'no answer'}; the rule-based checks run.`;
  return null;
}

function runProbe(ctx, deps) {
  const cfg = readDecisionConfig(ctx.planningDir, { env: ctx.env });
  const ep = resolveEndpoint('decision', cfg, ctx.env);
  if (ep.error) return fail(ep.error);

  const nowMs = ctx.now();
  const prior = store.readHealth(ctx.dir, ep);
  const at = checkedAtMs(prior);
  const age = Number.isFinite(at) ? nowMs - at : NaN;
  const cached = prior !== null && age >= 0 && age < PROBE_MIN_INTERVAL_MS;

  let rec = prior;
  let line;
  if (cached) {
    const wait = PROBE_MIN_INTERVAL_MS - age;
    line = `${ep.model} at ${ep.baseUrl}: ${rec.status} (cached, probed ${formatAge(age)} ago; the next probe is allowed in ${formatAge(wait)})`;
    rec = { ...rec, cached: true, next_probe_in_ms: Math.ceil(wait) };
  } else {
    rec = store.probe({ baseUrl: ep.baseUrl, model: ep.model, timeoutMs: probeTimeoutMs(ep.timeoutMs) }, { request: deps.request, now: ctx.now });
    store.writeHealth(ctx.dir, rec);
    line = `${ep.model} at ${ep.baseUrl}: ${rec.status} (${rec.ms} ms)`;
    rec = { ...rec, cached: false };
  }
  const note = probeNote(rec);
  return done(rec, note ? `${line}\n${note}` : line);
}

// ---- shadow-report ----

const rank = (sorted, q) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];

const isUnavailable = (reason) => typeof reason === 'string' && (reason.startsWith('unavailable:') || reason === 'timeout');

/**
 * summarize(records) -> {records, rows}. One row per use case and mode (shadow or on) over the shadow log's records:
 *   records      the records of that group
 *   model        those where the model answered (value is not null; `false` is an answer)
 *   agree        model answers where `agree` is true, agree_pct its share of `model` to one decimal (null with no answer)
 *   unavailable  reason `unavailable:<status>` or `timeout`;  dropped  reason `dropped-stale`
 *   p50_ms, p95_ms  nearest-rank percentiles of `ms` over the model answers (null with none)
 * Rows follow the use-case order, shadow before on; a name outside the ten goes last. A record that is not an object or
 * has no use_case is skipped, and a record without a mode counts under its `source`, else shadow.
 */
function summarize(records) {
  const groups = new Map();
  let total = 0;
  for (const r of Array.isArray(records) ? records : []) {
    if (!isObject(r) || typeof r.use_case !== 'string' || r.use_case === '') continue;
    const mode = typeof r.mode === 'string' && r.mode !== '' ? r.mode : typeof r.source === 'string' && r.source !== '' ? r.source : 'shadow';
    const key = `${r.use_case}\u0000${mode}`;
    if (!groups.has(key)) groups.set(key, { use_case: r.use_case, mode, records: 0, model: 0, agree: 0, unavailable: 0, dropped: 0, latencies: [] });
    const g = groups.get(key);
    total += 1;
    g.records += 1;
    if (r.value !== null && r.value !== undefined) {
      g.model += 1;
      if (r.agree === true) g.agree += 1;
      if (typeof r.ms === 'number' && Number.isFinite(r.ms)) g.latencies.push(r.ms);
    }
    if (isUnavailable(r.reason)) g.unavailable += 1;
    if (r.reason === 'dropped-stale') g.dropped += 1;
  }
  const index = (name) => (USE_CASES.includes(name) ? USE_CASES.indexOf(name) : USE_CASES.length);
  const modeIndex = (mode) => (MODE_ORDER.includes(mode) ? MODE_ORDER.indexOf(mode) : MODE_ORDER.length);
  const rows = [...groups.values()]
    .sort((a, b) => index(a.use_case) - index(b.use_case) || (a.use_case < b.use_case ? -1 : a.use_case > b.use_case ? 1 : 0)
      || modeIndex(a.mode) - modeIndex(b.mode) || (a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0))
    .map((g) => {
      const sorted = g.latencies.slice().sort((a, b) => a - b);
      return {
        use_case: g.use_case,
        mode: g.mode,
        records: g.records,
        model: g.model,
        agree: g.agree,
        agree_pct: g.model > 0 ? Math.round((g.agree / g.model) * 1000) / 10 : null,
        unavailable: g.unavailable,
        dropped: g.dropped,
        p50_ms: sorted.length > 0 ? rank(sorted, 0.5) : null,
        p95_ms: sorted.length > 0 ? rank(sorted, 0.95) : null,
      };
    });
  return { records: total, rows };
}

function runShadowReport(ctx, flags) {
  const days = parseDays(flags.since);
  if (days.error) return fail(days.error);
  const uc = checkUseCase(flags.useCase);
  if (uc.error) return fail(uc.error);

  const sinceMs = ctx.now() - days.days * DAY_MS;
  const records = store.readRecords(ctx.dir, { sinceMs, ...(uc.useCase ? { useCase: uc.useCase } : {}) });
  const summary = summarize(records);
  const result = {
    since_days: days.days,
    since: new Date(sinceMs).toISOString(),
    use_case: uc.useCase,
    state_dir: ctx.dir,
    records: summary.records,
    rows: summary.rows,
  };

  const window = `${days.days} ${days.days === 1 ? 'day' : 'days'}`;
  if (summary.rows.length === 0) {
    const text = [
      `No decision records${uc.useCase ? ` for ${uc.useCase}` : ''} in the last ${window}.`,
      'A record is written when decision.enabled is true and a wired call runs (mode shadow or on).',
    ].join('\n');
    return done(result, text);
  }
  const head = ['use case', 'mode', 'records', 'model', 'agree', 'agree %', 'unavailable', 'dropped', 'p50 ms', 'p95 ms'];
  const body = summary.rows.map((r) => [r.use_case, r.mode, r.records, r.model, r.agree, r.agree_pct, r.unavailable, r.dropped, r.p50_ms, r.p95_ms]);
  const text = [
    `Decision records, last ${window}${uc.useCase ? `, use case ${uc.useCase}` : ''}: ${summary.records}`,
    '',
    ...table(head, body),
  ].join('\n');
  return done(result, text);
}

// ---- entry points ----

function execute(cwd, args, deps) {
  try {
    const d = isObject(deps) ? deps : {};
    const [sub, ...rest] = Array.isArray(args) ? args : [];
    if (!SUBCOMMANDS.includes(sub)) return fail(`Unknown decision subcommand${sub ? `: ${sub}` : ''}. Available: open, answer, ${SUBCOMMANDS.join(', ')}`);
    const parsed = parseFlags(sub, rest);
    if (parsed.error) return fail(parsed.error);
    const ctx = context(cwd, d);
    if (sub === 'status') return runStatus(ctx);
    if (sub === 'probe') return runProbe(ctx, d);
    return runShadowReport(ctx, parsed.flags);
  } catch (e) {
    return fail(`decision ${Array.isArray(args) && args[0] ? args[0] : ''} failed: ${String((e && e.message) || e).split('\n')[0]}`);
  }
}

/** cmdDecisionModel(cwd, args, raw, deps): args[0] is status, probe or shadow-report. Prose by default, JSON with --raw. */
function cmdDecisionModel(cwd, args, raw, deps = {}) {
  const { output, error } = require('./helpers.cjs');
  const r = execute(cwd, args, deps);
  if (r.exit !== 0) return error(r.error);
  return output(r.result, !raw, `${r.text}\n`);
}

module.exports = { cmdDecisionModel, execute, summarize, SUBCOMMANDS };
