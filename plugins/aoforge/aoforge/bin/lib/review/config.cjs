'use strict';

/**
 * review/config.cjs — objective 84, TRD 84-04 (FND-08)
 *
 * The `review.*` section of .aoforge/config.json: the NON-SECRET settings of PR review (on/off, advisory or required,
 * ignore globs, the finding cap, which model and host serves each role, targets, escalation). Endpoints and keys are
 * never kept here: they come from the runner environment or from Actions secrets, as AOFORGE_LLM_<HOST>_URL and
 * AOFORGE_LLM_<HOST>_API_KEY. This module only NAMES those variables (endpointEnv); the gateway reads them.
 *
 * Every refused value is reported with its key path and falls back to the default, so a bad section never turns
 * review on by accident. A key that looks like an endpoint or a secret, or any URL-shaped string anywhere under
 * `review`, is an error that names the variables and never repeats the value: the text of an error reaches the
 * terminal, `validate health` and notices.
 *
 * Node built-ins only (fs, path): it is held to that by the review boundary guard. The single source of the defaults
 * is DEFAULTS; templates/config.json carries the same section and config.test.cjs holds the two equal.
 *
 *   validateReviewSection(section) -> {config, errors}                     pure; `section` is the parsed value
 *   readReviewConfig(planningDir, {fsImpl}) -> {...config, errors}         never throws; an absent file is DEFAULTS
 *   endpointEnv(host) -> {url, api_key}                                    the two variable NAMES for a host
 */

const fs = require('fs');
const path = require('path');

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// The roles a model can be assigned to; escalation has its own section.
const ROLES = Object.freeze(['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding']);

// What may send a finding to the larger model (objective 88).
const ESCALATION_TRIGGERS = Object.freeze(['high-severity', 'disagreement', 'failed-postcondition', 'security-path']);

// `host` names a gateway host, not an address: `review` (the GPU box) and `ui` (the UI-loop box).
const DEFAULTS = deepFreeze({
  enabled: false,
  required: false,
  ignore: [],
  max_findings: 10,
  models: {
    triage: { host: 'ui', model: '' },
    reviewer: { host: 'review', model: '' },
    refuter: { host: 'review', model: '' },
    'ui-loop': { host: 'ui', model: '' },
    grounding: { host: 'ui', model: '' },
  },
  targets: { include: [], exclude: [] },
  escalation: { enabled: false, triggers: [...ESCALATION_TRIGGERS], max_hunks: 5 },
});

const TOP_KEYS = Object.freeze(['enabled', 'required', 'ignore', 'max_findings', 'models', 'targets', 'escalation']);
const ROLE_KEYS = Object.freeze(['host', 'model']);
const TARGET_KEYS = Object.freeze(['include', 'exclude']);
const ESCALATION_KEYS = Object.freeze(['enabled', 'triggers', 'max_hunks']);

const MAX_FINDINGS_MIN = 1;
const MAX_FINDINGS_MAX = 100;
const MAX_HUNKS_MIN = 1;
const MAX_HUNKS_MAX = 50;
const IGNORE_MAX_LENGTH = 256;
const MAX_DEPTH = 8;

const HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const TARGET_RE = /^[a-z][a-z0-9-]*$/;
const SAFE_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;

// A key named like an endpoint or a secret. camelCase is split first (apiKey -> api_Key). `host` alone is not matched.
const SECRET_KEY_RE =
  /(^|[_-])((host|base)_?url|url|uri|endpoint|api[_-]?key|key|token|secret|password|passwd|credential|authorization|bearer)s?$/i;
// A string that starts with a scheme and `://`.
const URL_VALUE_RE = /^\s*[a-z][a-z0-9+.-]*:\/\//i;

// Stands for a refused URL-shaped array element so later indexes in error paths stay true to the file.
const REFUSED = Symbol('refused');

function isPlainObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function defaultsCopy() {
  return JSON.parse(JSON.stringify(DEFAULTS));
}

// A key as it appears in an error path: a plain identifier, else a placeholder. A key is user text and may be anything.
function safeKey(key) {
  return SAFE_KEY_RE.test(key) ? key : '<invalid key>';
}

function isSecretKey(key) {
  return SECRET_KEY_RE.test(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2'));
}

function secretMessage(where) {
  return `${where}: endpoints and keys are not read from config.json; set AOFORGE_LLM_<HOST>_URL and `
    + 'AOFORGE_LLM_<HOST>_API_KEY in the runner environment or as Actions secrets';
}

/**
 * The secret rule, applied first and to the whole section. Returns a copy with every key named like an endpoint or a
 * secret removed and every URL-shaped string removed (an array element becomes REFUSED so indexes hold), one error per
 * removal. The copy's objects have no prototype, so a `__proto__` key in the file is only an ordinary key.
 */
function scrub(value, where, errors, depth) {
  if (typeof value === 'string') {
    if (!URL_VALUE_RE.test(value)) return value;
    errors.push(secretMessage(where));
    return REFUSED;
  }
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) {
    errors.push(`${where}: nested too deeply; ignored`);
    return REFUSED;
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => scrub(item, `${where}.${i}`, errors, depth + 1));
  }
  const out = Object.create(null);
  for (const key of Object.keys(value)) {
    const keyPath = `${where}.${safeKey(key)}`;
    if (isSecretKey(key)) {
      errors.push(secretMessage(keyPath));
      continue;
    }
    const clean = scrub(value[key], keyPath, errors, depth + 1);
    if (clean !== REFUSED) out[key] = clean;
  }
  return out;
}

function unknownKeys(obj, known, where, errors) {
  for (const key of Object.keys(obj)) {
    if (!known.includes(key)) errors.push(`${where}.${safeKey(key)}: unknown key (known: ${known.join(', ')})`);
  }
}

function readBool(obj, key, where, fallback, errors) {
  if (!has(obj, key)) return fallback;
  const v = obj[key];
  if (v === true || v === false) return v;
  errors.push(`${where}: must be true or false; using ${fallback}`);
  return fallback;
}

function readInt(obj, key, where, min, max, fallback, errors) {
  if (!has(obj, key)) return fallback;
  const v = obj[key];
  if (Number.isInteger(v) && v >= min && v <= max) return v;
  errors.push(`${where}: must be an integer from ${min} to ${max}; using ${fallback}`);
  return fallback;
}

// An array whose items each pass `problemOf` (returns null, or why the item is refused). A refused item is dropped.
function readList(obj, key, where, what, fallback, problemOf, errors) {
  if (!has(obj, key)) return fallback;
  const list = obj[key];
  if (!Array.isArray(list)) {
    errors.push(`${where}: must be an array of ${what}; using ${fallback.length === 0 ? '[]' : 'the default'}`);
    return fallback;
  }
  const out = [];
  list.forEach((item, i) => {
    if (item === REFUSED) return;
    const problem = problemOf(item);
    if (problem) errors.push(`${where}.${i}: ${problem}`);
    else out.push(item);
  });
  return out;
}

function ignoreProblem(item) {
  if (typeof item !== 'string' || item.trim() === '' || item.length > IGNORE_MAX_LENGTH || item.includes('\u0000')) {
    return `must be a non-empty glob string of at most ${IGNORE_MAX_LENGTH} characters, without NUL`;
  }
  return null;
}

function targetProblem(item) {
  if (typeof item === 'string' && TARGET_RE.test(item)) return null;
  return "must be an id of lower-case letters, digits and '-', starting with a letter";
}

function triggerProblem(item) {
  if (typeof item === 'string' && ESCALATION_TRIGGERS.includes(item)) return null;
  return `unknown trigger (known: ${ESCALATION_TRIGGERS.join(', ')})`;
}

function readModels(value, errors) {
  const out = defaultsCopy().models;
  if (value === undefined) return out;
  if (!isPlainObject(value)) {
    errors.push('review.models: must be an object of role -> {host, model}; using the defaults');
    return out;
  }
  for (const role of Object.keys(value)) {
    const where = `review.models.${safeKey(role)}`;
    const spec = value[role];
    if (!ROLES.includes(role)) {
      errors.push(`${where}: unknown role (known: ${ROLES.join(', ')})`);
      continue;
    }
    if (!isPlainObject(spec)) {
      errors.push(`${where}: must be an object with host and model; using the defaults`);
      continue;
    }
    unknownKeys(spec, ROLE_KEYS, where, errors);
    if (has(spec, 'host')) {
      if (typeof spec.host === 'string' && HOST_RE.test(spec.host)) out[role].host = spec.host;
      else errors.push(`${where}.host: must be a host name of lower-case letters, digits and '-'; using ${out[role].host}`);
    }
    if (has(spec, 'model')) {
      if (typeof spec.model === 'string' && (spec.model === '' || MODEL_RE.test(spec.model))) out[role].model = spec.model;
      else errors.push(`${where}.model: must be empty or a model name (letters, digits, '.', '_', ':', '/', '@', '+' and '-'); using the default`);
    }
  }
  return out;
}

function readTargets(value, errors) {
  const out = defaultsCopy().targets;
  if (value === undefined) return out;
  if (!isPlainObject(value)) {
    errors.push('review.targets: must be an object with include and exclude; using the defaults');
    return out;
  }
  unknownKeys(value, TARGET_KEYS, 'review.targets', errors);
  out.include = readList(value, 'include', 'review.targets.include', 'target ids', out.include, targetProblem, errors);
  out.exclude = readList(value, 'exclude', 'review.targets.exclude', 'target ids', out.exclude, targetProblem, errors);
  return out;
}

function readEscalation(value, errors) {
  const out = defaultsCopy().escalation;
  if (value === undefined) return out;
  if (!isPlainObject(value)) {
    errors.push('review.escalation: must be an object; using the defaults');
    return out;
  }
  unknownKeys(value, ESCALATION_KEYS, 'review.escalation', errors);
  out.enabled = readBool(value, 'enabled', 'review.escalation.enabled', out.enabled, errors);
  const triggers = readList(value, 'triggers', 'review.escalation.triggers', 'trigger names', out.triggers, triggerProblem, errors);
  out.triggers = triggers.filter((name, i) => triggers.indexOf(name) === i);
  out.max_hunks = readInt(value, 'max_hunks', 'review.escalation.max_hunks', MAX_HUNKS_MIN, MAX_HUNKS_MAX, out.max_hunks, errors);
  return out;
}

/**
 * validateReviewSection(section) -> {config, errors}. `section` is the parsed `review` value of config.json, or
 * undefined when the project has none (DEFAULTS, no errors). `config` is a fresh object shaped like DEFAULTS; each
 * refused value is reported by key path and read as its default. Pure: no file, no environment.
 */
function validateReviewSection(section) {
  const errors = [];
  if (section === undefined) return { config: defaultsCopy(), errors };

  const sec = scrub(section, 'review', errors, 0);
  if (sec === REFUSED) return { config: defaultsCopy(), errors };
  if (!isPlainObject(sec)) {
    errors.push('review: must be an object; using the defaults');
    return { config: defaultsCopy(), errors };
  }

  unknownKeys(sec, TOP_KEYS, 'review', errors);
  const config = defaultsCopy();
  config.enabled = readBool(sec, 'enabled', 'review.enabled', config.enabled, errors);
  config.required = readBool(sec, 'required', 'review.required', config.required, errors);
  config.ignore = readList(sec, 'ignore', 'review.ignore', 'glob strings', config.ignore, ignoreProblem, errors);
  config.max_findings = readInt(
    sec, 'max_findings', 'review.max_findings', MAX_FINDINGS_MIN, MAX_FINDINGS_MAX, config.max_findings, errors,
  );
  config.models = readModels(sec.models, errors);
  config.targets = readTargets(sec.targets, errors);
  config.escalation = readEscalation(sec.escalation, errors);
  return { config, errors };
}

// The `review` value of <planningDir>/config.json: {section} (undefined when absent), or {errors} when the file is
// unusable. An absent file is normal. A parse failure never quotes the file: its text could hold a credential.
function readSection(planningDir, fsImpl) {
  if (!planningDir) return { section: undefined };
  let text;
  try {
    text = fsImpl.readFileSync(path.join(planningDir, 'config.json'), 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { section: undefined };
    const code = e && typeof e.code === 'string' && /^[A-Z0-9_]{1,24}$/.test(e.code) ? ` (${e.code})` : '';
    return { errors: [`config.json: cannot be read${code}`] };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { errors: ['config.json: not valid JSON'] };
  }
  if (!isPlainObject(parsed)) return { errors: ['config.json: not a JSON object'] };
  return { section: has(parsed, 'review') ? parsed.review : undefined };
}

/**
 * readReviewConfig(planningDir, {fsImpl}) -> {enabled, required, ignore, max_findings, models, targets, escalation,
 * errors}. Reads the `review` section of <planningDir>/config.json over DEFAULTS. Always returns a fresh object and
 * never throws: a missing file or section is DEFAULTS with no errors, an unusable file is DEFAULTS plus one error.
 * It reads no environment; see endpointEnv.
 */
function readReviewConfig(planningDir, { fsImpl = fs } = {}) {
  try {
    const read = readSection(planningDir, fsImpl || fs);
    if (read.errors) return { ...defaultsCopy(), errors: read.errors };
    const { config, errors } = validateReviewSection(read.section);
    return { ...config, errors };
  } catch {
    return { ...defaultsCopy(), errors: ['review config could not be read'] };
  }
}

/**
 * endpointEnv(host) -> {url, api_key}: the NAMES of the two variables that carry a host's endpoint and key.
 * `review` -> AOFORGE_LLM_REVIEW_URL and AOFORGE_LLM_REVIEW_API_KEY; `-` becomes `_`. The values are the gateway's to
 * read from the runner environment; nothing here looks at them. Throws a TypeError for anything that is not a host name.
 */
function endpointEnv(host) {
  if (typeof host !== 'string' || !HOST_RE.test(host)) {
    throw new TypeError('endpointEnv: host must be a name of lower-case letters, digits and "-", starting with a letter');
  }
  const name = host.toUpperCase().replace(/-/g, '_');
  return { url: `AOFORGE_LLM_${name}_URL`, api_key: `AOFORGE_LLM_${name}_API_KEY` };
}

module.exports = {
  DEFAULTS,
  ROLES,
  ESCALATION_TRIGGERS,
  validateReviewSection,
  readReviewConfig,
  endpointEnv,
};
