'use strict';

/**
 * decision-config.cjs — quick 49 (TRD 49-01)
 *
 * The `decision.*` configuration of the local decision client: a loopback-only Ollama (model `clef`) that answers the
 * ten small decisions the hooks and CLI commands otherwise make by rule. Every answer falls back to the rule-based one,
 * so this module is conservative: anything it cannot read, parse or trust turns the client OFF, never somewhere new.
 *
 * Loaded from hooks and the status line, so node builtins only (fs, os, path): never helpers.cjs, config.cjs or
 * core.cjs, which read model-profiles.json at load. It never throws and never touches the network. The single source of
 * the defaults is templates/config.json, whose `decision` section decision-config.test.cjs holds equal to DEFAULTS.
 *
 *   readDecisionConfig(planningDir, {env, fsImpl}) -> the effective settings, with `errors` for every refused value
 *   modeFor(cfg, useCase)                          -> 'off' | 'shadow' | 'on'
 *   validateBaseUrl / isLoopbackUrl                -> the loopback-only rule, shared with the transport
 *   stateDir({env, home})                          -> where the health cache, shadow log and jobs live (never created here)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// The ten wired use cases, in the order the interface contract lists them.
const USE_CASES = Object.freeze([
  'routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback',
  'model-tier', 'change-size', 'summary-evidence', 'todo-dedupe', 'secret-vs-fixture',
]);

const MODES = Object.freeze(['off', 'shadow', 'on']);

// Decision points that are deliberately NOT wired, with the reason. Config rejects them by name so a typo or a
// hopeful `bash: on` is reported instead of silently doing nothing. Exported as EXCLUDED; the local name differs
// because repo-state-delegation.test.cjs forbids a declaration spelled like the repo-state set in any other lib file.
const NOT_WIRED = Object.freeze({
  bash: 'heuristic only: the gates run before every Bash command; hybrid:clef +2.7 points at p95 2.45 s (quick 48)',
  diff: 'no production call site yet (v1.7 PR review)',
  'context-relevance': 'no production call site yet (needs a context-pruning hook)',
  'trd-quality': 'keep the job-structure checks (quick 48: keep-heuristic)',
  'review-triage': 'do not use: best row 78.0%, under the 85% bar (quick 48)',
});

const DEFAULTS = deepFreeze({
  enabled: false,
  model: 'clef',
  baseUrl: 'http://127.0.0.1:11434',
  timeoutMs: 5000,
  keepAlive: '30m',
  useCases: Object.fromEntries(USE_CASES.map((name) => [name, 'shadow'])),
});

// Hostnames compared as strings, never resolved: `new URL` keeps the brackets of an IPv6 literal.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '::1', 'localhost']);
const FORBIDDEN_PORT = '8080'; // permanently occupied by another application on this machine
const TIMEOUT_MIN_MS = 200;
const TIMEOUT_MAX_MS = 120000;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const KEEP_ALIVE_RE = /^[0-9]{1,5}[smh]$/;

function isPlainObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// A value as it appears in an error message. A password in a URL is masked: errors reach the terminal and notices.
function show(value) {
  if (typeof value === 'string') return value === '' ? '""' : value.replace(/\/\/[^/?#]*@/, '//***@');
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function firstLine(text) {
  return String(text).split('\n')[0];
}

// -> {ok: true, u: URL} | {ok: false, reason}. The loopback rule: http only, no credentials, a loopback host, not the
// forbidden port. The path is not examined here.
function inspectUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return { ok: false, reason: 'not a URL string' };
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: 'not a valid absolute URL (expected http://127.0.0.1:<port>)' };
  }
  if (u.protocol !== 'http:') {
    return { ok: false, reason: `only http is allowed, not ${u.protocol.replace(/:$/, '')}` };
  }
  if (u.username !== '' || u.password !== '') return { ok: false, reason: 'credentials in the URL are refused' };
  if (!LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) {
    return { ok: false, reason: 'the host must be loopback (127.0.0.1, [::1] or localhost)' };
  }
  if (u.port === FORBIDDEN_PORT) return { ok: false, reason: `port ${FORBIDDEN_PORT} is refused` };
  return { ok: true, u };
}

/** isLoopbackUrl(url) -> whether url is http on a loopback host and not the forbidden port. Any path is allowed. */
function isLoopbackUrl(url) {
  return inspectUrl(url).ok;
}

/**
 * validateBaseUrl(url) -> {ok: true, url} | {ok: false, error}. A base URL is an origin: loopback http (see
 * isLoopbackUrl) with an empty path and no query or fragment. `url` comes back without a trailing slash, because
 * callers append /v1/systemone, /api/tags and /api/ps.
 */
function validateBaseUrl(url) {
  const r = inspectUrl(url);
  if (!r.ok) return { ok: false, error: `${show(url)}: ${r.reason}` };
  const { u } = r;
  if (u.pathname !== '/' || u.search !== '' || u.hash !== '') {
    return { ok: false, error: `${show(url)}: a base URL has no path, query or fragment` };
  }
  return { ok: true, url: u.origin };
}

function defaultsCopy() {
  return {
    enabled: DEFAULTS.enabled,
    model: DEFAULTS.model,
    baseUrl: DEFAULTS.baseUrl,
    timeoutMs: DEFAULTS.timeoutMs,
    keepAlive: DEFAULTS.keepAlive,
    useCases: { ...DEFAULTS.useCases },
    errors: [],
    sources: { model: 'default', baseUrl: 'default' },
    skipped: false,
  };
}

// The `decision` value of <planningDir>/config.json, or undefined. A missing file is normal (no error); anything else
// that stops us reading it is reported.
function readSection(planningDir, fsImpl, errors) {
  if (!planningDir) return undefined;
  let text;
  try {
    text = fsImpl.readFileSync(path.join(planningDir, 'config.json'), 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return undefined;
    errors.push(`config.json: cannot be read (${firstLine((e && e.message) || e)})`);
    return undefined;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    errors.push(`config.json: not valid JSON (${firstLine(e.message)})`);
    return undefined;
  }
  if (!isPlainObject(parsed)) {
    errors.push('config.json: not a JSON object');
    return undefined;
  }
  return parsed.decision;
}

function setUseCases(cfg, map, errors) {
  if (!isPlainObject(map)) {
    errors.push(`decision.useCases: must be an object of use case -> off|shadow|on, got ${show(map)}`);
    return;
  }
  for (const [name, mode] of Object.entries(map)) {
    if (has(NOT_WIRED, name)) {
      errors.push(`decision.useCases.${name}: not a decision use case (${NOT_WIRED[name]})`);
    } else if (!USE_CASES.includes(name)) {
      errors.push(`decision.useCases.${name}: unknown use case (known: ${USE_CASES.join(', ')})`);
    } else if (!MODES.includes(mode)) {
      errors.push(`decision.useCases.${name}: mode must be off, shadow or on, got ${show(mode)}; read as off`);
      cfg.useCases[name] = 'off';
    } else {
      cfg.useCases[name] = mode;
    }
  }
}

function build(planningDir, env, fsImpl) {
  const cfg = defaultsCopy();
  const { errors } = cfg;
  const section = readSection(planningDir, fsImpl, errors);
  let sec = {};
  if (section !== undefined) {
    if (isPlainObject(section)) sec = section;
    else errors.push(`decision: must be an object, got ${show(section)}`);
  }

  if (sec.enabled !== undefined) {
    if (sec.enabled === true) cfg.enabled = true;
    else if (sec.enabled !== false) errors.push(`decision.enabled: must be true or false, got ${show(sec.enabled)}`);
  }

  if (sec.timeoutMs !== undefined) {
    const t = sec.timeoutMs;
    if (Number.isInteger(t) && t >= TIMEOUT_MIN_MS && t <= TIMEOUT_MAX_MS) cfg.timeoutMs = t;
    else errors.push(`decision.timeoutMs: must be an integer from ${TIMEOUT_MIN_MS} to ${TIMEOUT_MAX_MS}, got ${show(t)}; using ${DEFAULTS.timeoutMs}`);
  }

  if (sec.keepAlive !== undefined) {
    if (typeof sec.keepAlive === 'string' && KEEP_ALIVE_RE.test(sec.keepAlive)) cfg.keepAlive = sec.keepAlive;
    else errors.push(`decision.keepAlive: must be a duration such as 30m or 1h, got ${show(sec.keepAlive)}; using ${DEFAULTS.keepAlive}`);
  }

  if (sec.useCases !== undefined) setUseCases(cfg, sec.useCases, errors);

  // The effective base URL and model: an environment variable replaces the config value, and only the effective value
  // is validated. A refused one is reported and switches the client off. It is never swapped for the default, so a
  // typo cannot send a prompt somewhere unexpected.
  const envSet = (v) => typeof v === 'string' && v !== '';
  let refused = false;

  if (envSet(env.AOFORGE_DECISION_BASE_URL) || sec.baseUrl !== undefined) {
    const fromEnv = envSet(env.AOFORGE_DECISION_BASE_URL);
    const raw = fromEnv ? env.AOFORGE_DECISION_BASE_URL : sec.baseUrl;
    const label = fromEnv ? 'AOFORGE_DECISION_BASE_URL' : 'decision.baseUrl';
    cfg.sources.baseUrl = fromEnv ? 'env' : 'config';
    const r = validateBaseUrl(raw);
    if (r.ok) {
      cfg.baseUrl = r.url;
    } else {
      errors.push(`${label}: ${r.error}`);
      cfg.baseUrl = typeof raw === 'string' ? raw : null;
      refused = true;
    }
  }

  if (envSet(env.AOFORGE_DECISION_MODEL) || sec.model !== undefined) {
    const fromEnv = envSet(env.AOFORGE_DECISION_MODEL);
    const raw = fromEnv ? env.AOFORGE_DECISION_MODEL : sec.model;
    const label = fromEnv ? 'AOFORGE_DECISION_MODEL' : 'decision.model';
    cfg.sources.model = fromEnv ? 'env' : 'config';
    if (typeof raw === 'string' && MODEL_RE.test(raw)) {
      cfg.model = raw;
    } else {
      errors.push(`${label}: ${show(raw)} is not a model name (letters, digits, '.', '_', ':' and '-' only, no spaces or '/')`);
      cfg.model = typeof raw === 'string' ? raw : null;
      refused = true;
    }
  }

  if (refused) cfg.enabled = false;
  cfg.skipped = env.AOFORGE_SKIP_DECISION === '1';
  return cfg;
}

/**
 * readDecisionConfig(planningDir, {env, fsImpl}) -> {enabled, model, baseUrl, timeoutMs, keepAlive, useCases, errors,
 * sources: {model, baseUrl}, skipped}. Fills `decision` from <planningDir>/config.json over DEFAULTS, then applies
 * AOFORGE_DECISION_BASE_URL and AOFORGE_DECISION_MODEL (`sources` says which: 'default' | 'config' | 'env').
 * AOFORGE_SKIP_DECISION=1 sets `skipped` (modeFor then answers 'off' everywhere). Always returns a fresh object, never
 * throws: a missing config is DEFAULTS, an unreadable, malformed or non-object one is DEFAULTS plus one error string.
 */
function readDecisionConfig(planningDir, { env = process.env, fsImpl = fs } = {}) {
  try {
    return build(planningDir || null, env || {}, fsImpl || fs);
  } catch (e) {
    const cfg = defaultsCopy();
    cfg.errors.push(`decision config could not be read (${firstLine((e && e.message) || e)})`);
    return cfg;
  }
}

/**
 * modeFor(cfg, useCase) -> 'off' | 'shadow' | 'on'. 'off' when the client is disabled or skipped, the use case is
 * unknown or excluded, or its mode value is invalid. A use case with no entry is 'shadow'.
 */
function modeFor(cfg, useCase) {
  if (!cfg || cfg.skipped || cfg.enabled !== true) return 'off';
  if (typeof useCase !== 'string' || !USE_CASES.includes(useCase)) return 'off';
  const map = isPlainObject(cfg.useCases) ? cfg.useCases : {};
  const mode = has(map, useCase) ? map[useCase] : 'shadow';
  return MODES.includes(mode) ? mode : 'off';
}

/**
 * stateDir({env, home}) -> $AOFORGE_DECISION_STATE_DIR, else <home>/.claude/aoforge/state/decision. Never creates the
 * directory: the store makes it on its first write.
 */
function stateDir({ env = process.env, home = os.homedir() } = {}) {
  const override = env && env.AOFORGE_DECISION_STATE_DIR;
  if (typeof override === 'string' && override !== '') return override;
  return path.join(home, '.claude', 'aoforge', 'state', 'decision');
}

module.exports = {
  DEFAULTS,
  USE_CASES,
  EXCLUDED: NOT_WIRED,
  MODES,
  validateBaseUrl,
  isLoopbackUrl,
  readDecisionConfig,
  modeFor,
  stateDir,
};
