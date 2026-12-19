'use strict';

/**
 * decision-store.cjs — on-disk state of the decision client (quick 49, TRD 49-02). Everything lives under one state
 * directory (decision-config.stateDir: ~/.claude/aoforge/state/decision, or $AOFORGE_DECISION_STATE_DIR) that the
 * caller passes in as `dir`:
 *
 *   health.json            {schema: 1, entries: {"<base_url>|<model>": rec}}   the health cache (task 2)
 *   stamps/<name>          mtime is the stamp: 'notice' (once-per-outage notice), 'warm' (warm-up guard)
 *
 * Fail open, like hook-marker-store.cjs and progress-guard-store.cjs: node builtins only, every function swallows its
 * own errors and answers null, false, 0 or a no-op, because a broken state dir must never break a hook. Writes are
 * tmp + rename. Top-level requires are fs, path and ./decision-systemone.cjs only (the status line loads this file
 * from the runtime mirror; the state directory path itself comes from decision-config.stateDir, in the caller);
 * probe() loads the transport lazily, so the status line never needs it.
 *
 * A health record is {status: 'up'|'cold'|'missing'|'down', base_url, model, checked_at, ms, error}. `checked_at` is an
 * ISO string when this module writes it; readers also accept epoch milliseconds.
 */

const fs = require('fs');
const path = require('path');
const { hasModel } = require('./decision-systemone.cjs');

/** How long a health record of each status is trusted before a caller must probe again. */
const TTL_MS = Object.freeze({ up: 300000, cold: 15000, missing: 60000, down: 60000 });
/** The "decision model is unavailable" notice is sent at most once per this long. */
const NOTICE_QUIET_MS = 21600000;
/** A warm-up request is queued at most once per this long. */
const WARM_GUARD_MS = 120000;
/** Detached shadow workers running at once. */
const MAX_WORKERS = 2;
/** A queued job older than this is dropped. */
const JOB_MAX_AGE_MS = 600000;
/** The status line shows nothing for health older than this. */
const STATUS_MAX_AGE_MS = 1800000;

const PROBE_TIMEOUT_MAX_MS = 2000; // a health check must be quick even when decision.timeoutMs is long
const FUTURE_SKEW_MS = 60000; // a record dated this far ahead of the clock is not trusted
const STAMP_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

function usableDir(dir) {
  return typeof dir === 'string' && dir !== '';
}

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function firstLine(text, max = 160) {
  return String(text).split('\n')[0].slice(0, max);
}

function nowOr(nowMs) {
  return typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
}

// tmp + rename. Returns whether the file landed. Never throws.
function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch { /* nothing to clean up */ }
    return false;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ---- health cache ----

function healthKey(baseUrl, model) {
  return `${String(baseUrl).replace(/\/+$/, '')}|${model}`;
}

function healthFile(dir) {
  return path.join(dir, 'health.json');
}

/** The time a record was taken, in epoch ms (NaN when it has none). */
function checkedAtMs(rec) {
  if (!isObject(rec)) return NaN;
  const v = rec.checked_at;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') return Date.parse(v);
  return NaN;
}

/** readHealth(dir, {baseUrl, model}) -> the cached record for that endpoint and model, or null. Never throws. */
function readHealth(dir, { baseUrl, model } = {}) {
  try {
    if (!usableDir(dir) || typeof baseUrl !== 'string' || typeof model !== 'string') return null;
    const file = readJson(healthFile(dir));
    if (!isObject(file) || !isObject(file.entries)) return null;
    const key = healthKey(baseUrl, model);
    if (!Object.prototype.hasOwnProperty.call(file.entries, key)) return null;
    const rec = file.entries[key];
    if (!isObject(rec) || !Object.prototype.hasOwnProperty.call(TTL_MS, rec.status)) return null;
    return rec;
  } catch {
    return null;
  }
}

/**
 * writeHealth(dir, rec) -> whether it landed. Merges one entry (keyed by rec.base_url and rec.model) into health.json.
 * A malformed existing file is replaced. Two processes writing at once may lose one entry; it is re-probed.
 */
function writeHealth(dir, rec) {
  try {
    if (!usableDir(dir) || !isObject(rec) || typeof rec.base_url !== 'string' || typeof rec.model !== 'string') return false;
    const existing = readJson(healthFile(dir));
    const entries = isObject(existing) && isObject(existing.entries) ? { ...existing.entries } : {};
    entries[healthKey(rec.base_url, rec.model)] = rec;
    return atomicWrite(healthFile(dir), `${JSON.stringify({ schema: 1, entries }, null, 2)}\n`);
  } catch {
    return false;
  }
}

/** freshHealth(rec, nowMs) -> rec while it is younger than TTL_MS[rec.status], else null. */
function freshHealth(rec, nowMs = Date.now()) {
  if (!isObject(rec) || !Object.prototype.hasOwnProperty.call(TTL_MS, rec.status)) return null;
  const at = checkedAtMs(rec);
  if (!Number.isFinite(at)) return null;
  const age = nowOr(nowMs) - at;
  if (age > TTL_MS[rec.status] || age < -FUTURE_SKEW_MS) return null;
  return rec;
}

// ---- probe ----

// The model names of an /api/tags or /api/ps body, or null when it is not that shape.
function modelNames(json) {
  if (!isObject(json) || !Array.isArray(json.models)) return null;
  const names = [];
  for (const m of json.models) {
    if (!isObject(m)) continue;
    if (typeof m.name === 'string') names.push(m.name);
    else if (typeof m.model === 'string') names.push(m.model);
  }
  return names;
}

function describeFailure(r) {
  if (!isObject(r)) return 'no answer';
  if (typeof r.error === 'string' && r.error !== '') return firstLine(r.error);
  return r.timedOut ? 'timeout' : `HTTP ${r.status}`;
}

/**
 * probe({baseUrl, model, timeoutMs}, {request, now}) -> a health record. GET /api/tags says whether the model is
 * pulled, GET /api/ps whether it is loaded:
 *   up       present and loaded           cold     present, not loaded (or /api/ps could not be read)
 *   missing  not in /api/tags             down     /api/tags did not answer, or answered nonsense
 * Both GETs use min(timeoutMs, 2000). `request` is decision-transport.request by default. Never throws.
 */
function probe(params, deps = {}) {
  const p = isObject(params) ? params : {};
  const model = typeof p.model === 'string' ? p.model : '';
  const base = typeof p.baseUrl === 'string' ? p.baseUrl.replace(/\/+$/, '') : '';
  const timeoutMs = Number.isFinite(p.timeoutMs) && p.timeoutMs > 0 ? Math.min(p.timeoutMs, PROBE_TIMEOUT_MAX_MS) : PROBE_TIMEOUT_MAX_MS;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const t0 = now();
  const finish = (status, error) => {
    const t1 = now();
    return { status, base_url: base, model, checked_at: new Date(t1).toISOString(), ms: t1 - t0, error: error || null };
  };
  try {
    const send = deps.request || require('./decision-transport.cjs').request;
    const get = (route) => send({ method: 'GET', url: base + route, timeoutMs });
    const tags = get('/api/tags');
    if (!isObject(tags) || tags.ok !== true) return finish('down', describeFailure(tags));
    const names = modelNames(tags.json);
    if (names === null) return finish('down', '/api/tags returned an unexpected body');
    if (!hasModel(names, model)) return finish('missing', `model ${model} is not pulled (not in /api/tags)`);
    const ps = get('/api/ps');
    if (!isObject(ps) || ps.ok !== true) return finish('cold', `/api/ps: ${describeFailure(ps)}`);
    const loaded = modelNames(ps.json);
    if (loaded === null) return finish('cold', '/api/ps returned an unexpected body');
    return finish(hasModel(loaded, model) ? 'up' : 'cold', null);
  } catch (e) {
    return finish('down', firstLine(e && e.message ? e.message : e));
  }
}

// ---- stamps ----

function stampFile(dir, name) {
  if (!usableDir(dir) || typeof name !== 'string' || !STAMP_NAME_RE.test(name)) return null;
  return path.join(dir, 'stamps', name);
}

/** touchStamp(dir, name, nowMs) writes stamps/<name> and sets its mtime to nowMs. A no-op when it cannot. */
function touchStamp(dir, name, nowMs) {
  try {
    const file = stampFile(dir, name);
    if (file === null) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '', 'utf8');
    const seconds = nowOr(nowMs) / 1000;
    fs.utimesSync(file, seconds, seconds);
  } catch { /* fail open */ }
}

/** stampAgeMs(dir, name, nowMs) -> nowMs minus the stamp's mtime, or Infinity when there is no stamp. */
function stampAgeMs(dir, name, nowMs) {
  try {
    const file = stampFile(dir, name);
    if (file === null) return Infinity;
    return nowOr(nowMs) - fs.statSync(file).mtimeMs;
  } catch {
    return Infinity;
  }
}

// ---- status line ----

/**
 * statusSegment(cfg, healthRec, nowMs) -> '' | '◆ <model>' | '◇ <model> <cold|missing|down>'. '' when decision is
 * off or skipped, when there is no record, or when the record is older than STATUS_MAX_AGE_MS. It reads a record; it
 * never probes. The model is shown without its ':latest' suffix.
 */
function statusSegment(cfg, healthRec, nowMs) {
  try {
    if (!isObject(cfg) || cfg.enabled !== true || cfg.skipped) return '';
    if (!isObject(healthRec) || !Object.prototype.hasOwnProperty.call(TTL_MS, healthRec.status)) return '';
    const at = checkedAtMs(healthRec);
    if (!Number.isFinite(at)) return '';
    const age = nowOr(nowMs) - at;
    if (age > STATUS_MAX_AGE_MS || age < -FUTURE_SKEW_MS) return '';
    const model = String(cfg.model || '').replace(/:latest$/, '');
    if (model === '') return '';
    return healthRec.status === 'up' ? `◆ ${model}` : `◇ ${model} ${healthRec.status}`;
  } catch {
    return '';
  }
}

module.exports = {
  TTL_MS,
  NOTICE_QUIET_MS,
  WARM_GUARD_MS,
  MAX_WORKERS,
  JOB_MAX_AGE_MS,
  STATUS_MAX_AGE_MS,
  readHealth,
  writeHealth,
  freshHealth,
  checkedAtMs,
  probe,
  touchStamp,
  stampAgeMs,
  statusSegment,
};
