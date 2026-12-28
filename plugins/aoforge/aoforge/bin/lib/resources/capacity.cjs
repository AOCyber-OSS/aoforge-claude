'use strict';

/**
 * Capacity limits (TRD 93-04): turn a reading, the previous reading and the job history into heavy slots, light
 * slots, agents per session and per-label admission memory, each with a reason line that shows its arithmetic.
 *
 *   deriveLimits  pure: reading, previous, stats, config, override, now in; limits, state, reasons, inputs out.
 *   runCheck      take a light or full reading, derive, write capacity.json atomically, append a history line.
 *   readCapacity  the current limits for the limiter and the agent gate: Mark's defaults (heavy 2, light 1,
 *                 agents 1) when the file is missing, corrupt or over 24 h old; the live override applied.
 *   overrides     one machine-wide override with an expiry (`aof-tools resources limits --set`).
 *
 * The arithmetic is 93-CONTEXT "How the limits are derived", implemented exactly; nothing is rounded except in the
 * reason text (one decimal GiB).
 */

const nodeFs = require('fs');
const path = require('path');
const { resourcePaths, resourceConfig, RESOURCE_DEFAULTS } = require('./paths.cjs');
const { readLight, readFull } = require('./probe.cjs');
const { appendHistory, readHistory, pruneHistory, jobStats } = require('./history.cjs');

const GIB = 1073741824;
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const PREVIOUS_WINDOW_MS = 3 * HOUR_MS;
const STALE_MS = 90 * 60000;
const MISSING_MS = DAY_MS;
const STATS_WINDOW_MS = 14 * DAY_MS;
const MIN_SAMPLES = 5;
// Guards a floor against float noise (13.999999999 GiB of budget is 14), never a rounding of the inputs.
const FLOOR_EPSILON = 1e-9;

const DEFAULT_LIMITS = Object.freeze({ heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
const LIMIT_KEYS = Object.freeze(Object.keys(DEFAULT_LIMITS));

function gib(bytes) {
  return (bytes / GIB).toFixed(1);
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

/** Per-kind job memory: the 14-day p90 when there are enough samples, else the configured default. */
function jobMemory(stats, config) {
  const pick = (kind) => {
    const s = stats && stats.byKind && stats.byKind[kind];
    return s && s.n >= MIN_SAMPLES && Number.isFinite(s.p90_rss) ? s.p90_rss : config.default_job_mem_gib[kind] * GIB;
  };
  return { heavy: pick('heavy'), light: pick('light') };
}

/** Memory a job of each label needs free before it is admitted: p90 of that label (n >= 5) else its kind's, plus margin. */
function admitBytes(stats, config, jobMem) {
  const margin = config.admit_margin_gib * GIB;
  const admit = { '*heavy': jobMem.heavy + margin, '*light': jobMem.light + margin };
  for (const [label, s] of Object.entries((stats && stats.byLabel) || {})) {
    if (s && s.n >= MIN_SAMPLES && Number.isFinite(s.p90_rss)) admit[label] = s.p90_rss + margin;
  }
  return admit;
}

/** Replace the limits an unexpired override names (heavy clamped to [1, max_heavy_slots]); returns the applied override. */
function applyOverride(limits, reasons, override, config, nowMs) {
  const out = { ...limits };
  if (!override || !(Date.parse(override.expires_at) > nowMs)) return { limits: out, applied: null };
  for (const key of LIMIT_KEYS) {
    if (!Number.isInteger(override[key]) || override[key] < 1) continue;
    let value = override[key];
    if (key === 'heavy_slots' && value > config.max_heavy_slots) {
      reasons.push(`override heavy_slots ${value} clamped to ${config.max_heavy_slots} (max_heavy_slots)`);
      value = config.max_heavy_slots;
    }
    out[key] = value;
  }
  reasons.push(`override by ${override.set_by} until ${hhmm(Date.parse(override.expires_at))}: ${override.reason}`);
  return { limits: out, applied: override };
}

/**
 * Derive the limits. Pure.
 * @returns {{limits, derived, state, reasons: string[], inputs, override}}
 *   derived = the limits before any override (readCapacity re-applies the live override on top of it)
 */
function deriveLimits({ reading, previous = null, stats = { byLabel: {}, byKind: {} }, config, override = null, now } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const nowMs = Number.isFinite(now) ? now : Date.parse(reading && reading.at);
  const jobMem = jobMemory(stats, cfg);
  const admit = admitBytes(stats, cfg, jobMem);
  const reasons = [];
  const mem = (reading && reading.memory) || {};

  if (!Number.isFinite(mem.total_bytes) || !Number.isFinite(mem.available_bytes)) {
    reasons.push('memory reading unavailable; defaults');
    const derived = { ...DEFAULT_LIMITS, admit_bytes: admit };
    const o = applyOverride(derived, reasons, override, cfg, nowMs);
    return {
      limits: o.limits,
      derived,
      state: 'busy',
      reasons,
      inputs: { total: null, avail: null, held: null, baseline: null, reserve: null, budget: null, job_mem: jobMem, swap_growth: null, pressure: null, load_ratio: null },
      override: o.applied,
    };
  }

  const total = mem.total_bytes;
  const avail = mem.available_bytes;
  const held = (reading.slots && reading.slots.held_rss_bytes) || 0;
  const baseline = Math.max(0, total - avail - held);
  const reserve = Math.max(cfg.reserve_fraction * total, cfg.reserve_min_gib * GIB);
  const budget = total - baseline - reserve;
  const heavyRaw = Math.floor((budget - jobMem.light) / jobMem.heavy + FLOOR_EPSILON);

  let swapGrowth = null;
  if (previous && previous.swap && reading.swap && Number.isFinite(previous.swap.used_bytes) && Number.isFinite(reading.swap.used_bytes)) {
    const dt = Date.parse(reading.at) - Date.parse(previous.at);
    if (dt >= 0 && dt <= PREVIOUS_WINDOW_MS) swapGrowth = reading.swap.used_bytes - previous.swap.used_bytes;
  }
  const pressure = mem.pressure === undefined ? null : mem.pressure;
  const cpus = (reading.cpu && reading.cpu.count) || 1;
  const load15 = reading.cpu && Number.isFinite(reading.cpu.load15) ? reading.cpu.load15 : null;
  const loadRatio = load15 === null ? null : load15 / cpus;
  const swapUp = swapGrowth !== null && swapGrowth >= GIB;
  const penalty = pressure === 'warn' || swapUp ? 1 : 0;
  const cap = Math.min(cfg.max_heavy_slots, Math.max(1, Math.floor(cpus / 2)));
  let heavy = clamp(heavyRaw - penalty, 1, cap);
  if (pressure === 'critical') heavy = 1;

  const heavyParts = [
    `heavy_slots ${heavy}: budget ${gib(budget)} GiB (${gib(total)} total - ${gib(baseline)} baseline - ${gib(reserve)} reserve)` +
      ` - ${gib(jobMem.light)} light = ${gib(budget - jobMem.light)} / ${gib(jobMem.heavy)} per heavy job = ${heavyRaw}`,
  ];
  if (penalty) {
    const why = [];
    if (pressure === 'warn') why.push('memory pressure warn');
    if (swapUp) why.push(`swap grew ${gib(swapGrowth)} GiB`);
    heavyParts.push(`-1 ${why.join(' and ')}`);
  }
  if (pressure === 'critical') heavyParts.push('critical memory pressure forces 1');
  else if (heavyRaw - penalty < 1) heavyParts.push('at least 1');
  heavyParts.push(`cap ${cap}`);
  reasons.push(heavyParts.join('; '));

  const light = heavy >= 3 ? 2 : 1;
  reasons.push(`light_slots ${light}: heavy ${heavy} ${heavy >= 3 ? '>=' : '<'} 3`);

  const waiting = ((reading.queue && reading.queue.heavy) || 0) + ((reading.queue && reading.queue.light) || 0);
  const busy = [];
  if (pressure !== 'normal') busy.push(`memory pressure ${pressure === null ? 'unknown' : pressure}`);
  if (swapUp) busy.push(`swap grew ${gib(swapGrowth)} GiB`);
  if (load15 !== null && load15 >= 1.5 * cpus) busy.push(`load15 ${load15} >= 1.5 x ${cpus} cpus`);
  let state;
  let why;
  if (busy.length) {
    state = 'busy';
    why = busy.join(', ');
  } else if (load15 !== null && load15 < 0.5 * cpus && (swapGrowth === null || swapGrowth <= 0) && waiting === 0) {
    state = 'idle';
    why = `pressure normal, load15 ${load15} < 0.5 x ${cpus} cpus, swap not growing, nobody waiting`;
  } else {
    state = 'normal';
    const parts = [];
    if (load15 === null || load15 >= 0.5 * cpus) parts.push(`load15 ${load15 === null ? 'unknown' : load15}`);
    if (swapGrowth !== null && swapGrowth > 0) parts.push(`swap grew ${gib(swapGrowth)} GiB`);
    if (waiting) parts.push(`${waiting} waiting`);
    why = parts.join(', ');
  }
  const agents = state === 'busy' ? 1 : state === 'normal' ? 2 : cfg.max_agents_per_session;
  reasons.push(`agents_per_session ${agents}: state ${state} (${why})`);

  const derived = { heavy_slots: heavy, light_slots: light, agents_per_session: agents, admit_bytes: admit };
  const o = applyOverride(derived, reasons, override, cfg, nowMs);
  return {
    limits: o.limits,
    derived,
    state,
    reasons,
    inputs: { total, avail, held, baseline, reserve, budget, job_mem: jobMem, swap_growth: swapGrowth, pressure, load_ratio: loadRatio },
    override: o.applied,
  };
}

function writeJsonAtomic(fs, file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function readJson(fs, file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function ctxOf(opts = {}) {
  const env = opts.env || {};
  return {
    home: opts.home,
    env,
    fs: opts.fs || nodeFs,
    now: opts.now || (() => Date.now()),
    paths: resourcePaths({ home: opts.home, env }),
  };
}

/** The unexpired override, or null. */
function readOverride(opts = {}) {
  const c = ctxOf(opts);
  const o = readJson(c.fs, c.paths.overridesFile);
  if (!o || typeof o !== 'object' || !(Date.parse(o.expires_at) > c.now())) return null;
  return o;
}

/** Validate and write the machine-wide override; throws on a bad name or value. */
function writeOverride(opts, { values, hours = 4, set_by, reason } = {}) {
  const c = ctxOf(opts);
  const keys = Object.keys(values || {});
  if (!keys.length) throw new Error(`override: give at least one of ${LIMIT_KEYS.join(', ')}`);
  for (const key of keys) {
    if (!LIMIT_KEYS.includes(key)) throw new Error(`override: unknown limit "${key}" (allowed: ${LIMIT_KEYS.join(', ')})`);
    if (!Number.isInteger(values[key]) || values[key] < 1) throw new Error(`override: ${key} must be an integer >= 1`);
  }
  if (!(Number.isFinite(hours) && hours > 0)) throw new Error('override: --hours must be a number above 0');
  const nowMs = c.now();
  const record = {};
  for (const key of keys) record[key] = values[key];
  Object.assign(record, {
    expires_at: new Date(nowMs + hours * HOUR_MS).toISOString(),
    set_by: set_by || 'unknown',
    reason: reason || '',
    set_at: new Date(nowMs).toISOString(),
  });
  writeJsonAtomic(c.fs, c.paths.overridesFile, record);
  return record;
}

/** Remove the override; true when one was there. */
function clearOverride(opts = {}) {
  const c = ctxOf(opts);
  if (!c.fs.existsSync(c.paths.overridesFile)) return false;
  c.fs.rmSync(c.paths.overridesFile, { force: true });
  return true;
}

function historyLine(reading, d, kind) {
  const docker = {
    containers: reading.docker && Array.isArray(reading.docker.containers) ? reading.docker.containers.length : 0,
    disk_free_estimate_bytes: reading.docker && reading.docker.disk ? reading.docker.disk.free_estimate_bytes : null,
  };
  const line = {
    schema: 1,
    at: reading.at,
    kind,
    memory: reading.memory,
    swap: reading.swap,
    cpu: reading.cpu,
    docker,
    held_rss_bytes: reading.slots ? reading.slots.held_rss_bytes : 0,
    queue: reading.queue,
    limits: d.limits,
    state: d.state,
  };
  if (kind === 'full') {
    docker.system_df = reading.docker ? reading.docker.system_df : null;
    line.worktrees_total_bytes = reading.worktrees ? reading.worktrees.total_bytes : null;
  }
  return line;
}

/**
 * Take a reading, derive the limits, write capacity.json atomically and append one capacity history line.
 * @returns the capacity record written
 */
function runCheck(opts = {}) {
  const c = ctxOf(opts);
  const kind = opts.kind === 'full' ? 'full' : 'light';
  const config = resourceConfig({ home: c.home, fs: c.fs, env: c.env });
  const probeOpts = {
    exec: opts.exec,
    fs: c.fs,
    platform: opts.platform,
    procRoot: opts.procRoot,
    home: c.home,
    env: c.env,
    now: c.now,
    cpus: opts.cpus,
    config,
  };
  const reading = kind === 'full' ? readFull(probeOpts) : readLight(probeOpts);
  const hctx = { paths: c.paths, fs: c.fs, now: c.now };
  const recent = readHistory('capacity', { ...hctx, sinceMs: PREVIOUS_WINDOW_MS });
  const previous = recent.length ? recent[recent.length - 1] : null;
  const stats = jobStats(readHistory('jobs', { ...hctx, sinceMs: STATS_WINDOW_MS }), { now: c.now() });
  const override = readOverride(c);
  const nowMs = c.now();
  const d = deriveLimits({ reading, previous, stats, config, override, now: nowMs });
  const record = {
    schema: 1,
    checked_at: new Date(nowMs).toISOString(),
    kind,
    limits: d.limits,
    derived_limits: d.derived,
    state: d.state,
    reasons: d.reasons,
    override: d.override,
    inputs: d.inputs,
    reading_at: reading.at,
    reading,
  };
  writeJsonAtomic(c.fs, c.paths.capacityFile, record);
  appendHistory('capacity', historyLine(reading, d, kind), hctx);
  pruneHistory(hctx);
  return record;
}

function defaultAdmit(config) {
  return admitBytes({ byLabel: {}, byKind: {} }, config, jobMemory(null, config));
}

/**
 * The limits in force now. Never throws.
 * @returns {{capacity: object|null, limits, ageMs: number|null, stale: boolean, missing: boolean, override: object|null}}
 *   missing = no usable file or one over 24 h old (limits are DEFAULT_LIMITS); stale = missing or over 90 min old
 */
function readCapacity(opts = {}) {
  const c = ctxOf(opts);
  let capacity = readJson(c.fs, c.paths.capacityFile);
  if (!capacity || capacity.schema !== 1 || !capacity.limits || !Number.isFinite(Date.parse(capacity.checked_at))) capacity = null;
  const nowMs = c.now();
  const ageMs = capacity ? nowMs - Date.parse(capacity.checked_at) : null;
  const missing = capacity === null || ageMs > MISSING_MS;
  const stale = missing || ageMs > STALE_MS;
  let config;
  try {
    config = resourceConfig({ home: c.home, fs: c.fs, env: c.env });
  } catch {
    config = RESOURCE_DEFAULTS;
  }
  let base;
  if (missing) {
    base = { ...DEFAULT_LIMITS, admit_bytes: defaultAdmit(config) };
  } else {
    base = { ...(capacity.derived_limits || capacity.limits) };
    if (!base.admit_bytes) base.admit_bytes = defaultAdmit(config);
  }
  const override = readOverride(c);
  const limits = applyOverride(base, [], override, config, nowMs).limits;
  return { capacity, limits, ageMs, stale, missing, override };
}

module.exports = {
  DEFAULT_LIMITS,
  LIMIT_KEYS,
  deriveLimits,
  runCheck,
  readCapacity,
  readOverride,
  writeOverride,
  clearOverride,
  applyOverride,
};
