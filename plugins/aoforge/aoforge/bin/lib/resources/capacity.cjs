'use strict';

/**
 * Capacity limits (TRD 93-04): turn a reading, the previous reading and the job history into heavy slots, light
 * slots, agents per session and per-label admission memory, each with a reason line that shows its arithmetic.
 *
 *   deriveLimits  pure: reading, previous, stats, config, override, now in; limits, state, reasons, inputs out.
 *   runCheck      take a light or full reading, derive, write capacity.json atomically, append a history line.
 *   readCapacity  the current limits for the limiter and the agent gate; with `inline` (TRD 96-05) a light reading
 *                 on the spot when the file is missing, corrupt or over 24 h old; the fixed fallback (heavy 2,
 *                 light 1, 1 agent per session) only when that reading is off or fails; the live override applied.
 *   overrides     one machine-wide override with an expiry (`aof-tools resources limits --set`).
 *
 * The arithmetic is 93-CONTEXT "How the limits are derived", implemented exactly; nothing is rounded except in the
 * reason text (one decimal GiB). TRD 95-06 (RES-24) changed the memory rule: a pressure `warn` costs a heavy slot
 * and makes the machine busy only with swap written out at swap_growth_gib_per_hour over a 10 min to 3 h window, or
 * free memory under pressure_free_pct; otherwise the heavy reason says it was ignored and why.
 *
 * TRD 98-03 (RES-44): agents_total is what the backpressure rule (backpressure.cjs `evaluate`, the agent gate's own
 * four signals) would admit at the reading: the agents running + 1 when every signal is clear, else + 0, capped by
 * an override of agents_total. No memory is divided by a per-agent cost; the cost, the running jobs and the memory
 * left for agents stay in `limits.agent_bytes` and `inputs` as information. The record is schema 1 and only gains
 * fields (`inputs.backpressure`).
 *
 * TRD 100-02 (RES-52, P-55): the light budget is max(job_mem.light, default_job_mem_gib.light), job_mem counting a job by
 * the lane it asked for; a label whose light-asked runs (n >= 5, 14 days) have a p90 above it is listed in
 * `limits.light_to_heavy` with a `light_to_heavy <n>: ...` reason, and the runner runs its light requests heavy.
 * `inputs.light_budget` is always written; the list and its reason only when a label moves. No override touches it.
 */

const nodeFs = require('fs');
const path = require('path');
const { resourcePaths, resourceConfig, RESOURCE_DEFAULTS } = require('./paths.cjs');
const { readLight, readFull } = require('./probe.cjs');
const { appendHistory, readHistory, pruneHistory, jobStats } = require('./history.cjs');
const { agentCostStats, agentCost } = require('./agent-cost.cjs');
// TRD 98-01: the 95-06 swap window rule and its two window constants live with the backpressure signals; TRD 98-03:
// the record's agents_total comes from the same four signals the agent gate evaluates.
const { swapWindow, evaluate, PREVIOUS_WINDOW_MS, WINDOW_MIN_MS } = require('./backpressure.cjs');

const GIB = 1073741824;
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const STALE_MS = 90 * 60000;
const MISSING_MS = DAY_MS;
const STATS_WINDOW_MS = 14 * DAY_MS;
const MIN_SAMPLES = 5;
// Guards a floor against float noise (13.999999999 GiB of budget is 14), never a rounding of the inputs.
const FLOOR_EPSILON = 1e-9;

// The fallback with no memory reading: no agents_total key at all (absent, not 0), so the gate admits per session,
// 1 each (TRD 96-03's per-session path).
const DEFAULT_LIMITS = Object.freeze({ heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
// TRD 96-04: explicit, so agents_total is an override key though the fallback carries none.
const LIMIT_KEYS = Object.freeze(['heavy_slots', 'light_slots', 'agents_per_session', 'agents_total']);

function gib(bytes) {
  const text = (bytes / GIB).toFixed(1);
  // Float noise just below zero (14.0 - 4.0 - 10.0 = -1e-9) prints as 0.0, never -0.0.
  return text === '-0.0' ? '0.0' : text;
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

/**
 * TRD 100-02 (P-55): the light budget, max(job_mem.light, default_job_mem_gib.light), and every label whose
 * light-asked runs (stats.byLightLabel, n >= MIN_SAMPLES) have a p90 strictly above it, by p90 descending.
 * -> {budget: {bytes, job_mem_light, default_bytes}, moved: {<label>: {p90_rss, n, budget_bytes}} | null, reason | null}
 */
function lightMoves(stats, cfg, jobMem) {
  const defaultBytes = cfg.default_job_mem_gib.light * GIB;
  const bytes = Math.max(jobMem.light, defaultBytes);
  const budget = { bytes, job_mem_light: jobMem.light, default_bytes: defaultBytes };
  const list = Object.entries((stats && stats.byLightLabel) || {})
    .filter(([, s]) => s && s.n >= MIN_SAMPLES && Number.isFinite(s.p90_rss) && s.p90_rss > bytes)
    .sort((a, b) => b[1].p90_rss - a[1].p90_rss || a[0].localeCompare(b[0]));
  if (!list.length) return { budget, moved: null, reason: null };
  const moved = {};
  for (const [label, s] of list) moved[label] = { p90_rss: s.p90_rss, n: s.n, budget_bytes: bytes };
  const parts = list.map(([label, s]) => `${label} ${gib(s.p90_rss)} GiB (p90 of ${s.n} light runs)`);
  const reason =
    `light_to_heavy ${list.length}: ${parts.join(', ')} over the ${gib(bytes)} GiB light budget ` +
    `(max of ${gib(jobMem.light)} per light job and ${gib(defaultBytes)} default_job_mem_gib.light)`;
  return { budget, moved, reason };
}

/**
 * TRD 100-02: the capacity check's verdict for a light request of `label`: its `light_to_heavy` entry plus `label`,
 * or null (no map, no entry, or not an object). The runner calls this once, at job start.
 */
function lightToHeavy(limits, label) {
  const map = limits && limits.light_to_heavy;
  if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.prototype.hasOwnProperty.call(map, label)) return null;
  const e = map[label];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  return { label, ...e };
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

/**
 * TRD 96-01 (RES-30): the opt-in heavy ceiling. `{value: n}` for an integer >= 1; `{ignored: <JSON text>}` for any
 * other configured value (global-config can hold anything); `{}` when none is configured (null or undefined).
 */
function ceilingOf(cfg) {
  const v = cfg ? cfg.max_heavy_slots : undefined;
  if (v === null || v === undefined) return {};
  if (Number.isInteger(v) && v >= 1) return { value: v };
  return { ignored: JSON.stringify(v) };
}

/**
 * Replace the limits an unexpired override names; returns the applied override. An override is a human's explicit
 * choice (TRD 96-01): heavy is clamped only to a configured max_heavy_slots ceiling, never to a built-in number.
 * TRD 98-03 (P-43): an override of agents_total is a ceiling, `min(derived, override)`, never a raise; with no
 * derived agents_total (the fixed fallback) the override is the value.
 */
function applyOverride(limits, reasons, override, config, nowMs) {
  const out = { ...limits };
  if (!override || !(Date.parse(override.expires_at) > nowMs)) return { limits: out, applied: null };
  const ceiling = ceilingOf(config);
  for (const key of LIMIT_KEYS) {
    if (!Number.isInteger(override[key]) || override[key] < 1) continue;
    let value = override[key];
    if (key === 'heavy_slots' && ceiling.value !== undefined && value > ceiling.value) {
      reasons.push(`override heavy_slots ${value} clamped to ${ceiling.value} (max_heavy_slots)`);
      value = ceiling.value;
    }
    if (key === 'agents_total' && Number.isFinite(limits.agents_total)) value = Math.min(limits.agents_total, value);
    out[key] = value;
  }
  reasons.push(`override by ${override.set_by} until ${hhmm(Date.parse(override.expires_at))}: ${override.reason}`);
  return { limits: out, applied: override };
}

/**
 * TRD 98-03: the heavy slots in force for the queue signal: an unexpired override's heavy_slots (clamped to a
 * configured max_heavy_slots, as applyOverride does), else the derived heavy.
 */
function heavyInForce(heavy, override, config, nowMs) {
  if (!override || !(Date.parse(override.expires_at) > nowMs)) return heavy;
  if (!Number.isInteger(override.heavy_slots) || override.heavy_slots < 1) return heavy;
  const ceiling = ceilingOf(config);
  return ceiling.value !== undefined ? Math.min(override.heavy_slots, ceiling.value) : override.heavy_slots;
}

/**
 * Derive the limits. Pure.
 * @returns {{limits, derived, state, reasons: string[], inputs, override}}
 *   derived = the limits before any override (readCapacity re-applies the live override on top of it)
 */
function deriveLimits({ reading, previous = null, stats = { byLabel: {}, byKind: {} }, agentStats = null, config, override = null, now } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const nowMs = Number.isFinite(now) ? now : Date.parse(reading && reading.at);
  const jobMem = jobMemory(stats, cfg);
  const admit = admitBytes(stats, cfg, jobMem);
  const moves = lightMoves(stats, cfg, jobMem);
  const reasons = [];
  const mem = (reading && reading.memory) || {};

  if (!Number.isFinite(mem.total_bytes) || !Number.isFinite(mem.available_bytes)) {
    reasons.push('memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session');
    const derived = { ...DEFAULT_LIMITS, admit_bytes: admit };
    if (moves.moved) {
      derived.light_to_heavy = moves.moved;
      reasons.push(moves.reason);
    }
    const o = applyOverride(derived, reasons, override, cfg, nowMs);
    return {
      limits: o.limits,
      derived,
      state: 'busy',
      reasons,
      inputs: {
        total: null,
        avail: null,
        held: null,
        baseline: null,
        reserve: null,
        budget: null,
        job_mem: jobMem,
        light_budget: moves.budget,
        swap_growth: null,
        swap_rate: null,
        window_minutes: null,
        warn_counted: false,
        pressure: null,
        load_ratio: null,
      },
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

  const sw = swapWindow(reading, previous, cfg);
  const swapGrowth = sw.usedDelta;
  const pressure = mem.pressure === undefined ? null : mem.pressure;
  const cpus = (reading.cpu && reading.cpu.count) || 1;
  const load15 = reading.cpu && Number.isFinite(reading.cpu.load15) ? reading.cpu.load15 : null;
  const loadRatio = load15 === null ? null : load15 / cpus;
  // RES-24: macOS raises `warn` when swap is nearly full even with half the memory free and nothing swapping, so a
  // warn counts only with swap being written out over the window, or free memory under pressure_free_pct.
  const freePct = Number.isFinite(mem.available_pct) ? mem.available_pct : null;
  const lowFree = freePct !== null && freePct < cfg.pressure_free_pct;
  const swapping = sw.swapping;
  const warnCounts = pressure === 'warn' && (swapping || lowFree);
  const penalty = warnCounts || swapping ? 1 : 0;
  const ceiling = ceilingOf(cfg);
  let heavy = clamp(heavyRaw - penalty, 1, cpus);
  if (pressure === 'critical') heavy = 1;
  if (ceiling.value !== undefined) heavy = Math.min(heavy, ceiling.value);

  const pctText = freePct === null ? 'free memory unknown' : `${freePct}% free`;
  const warnWith = [swapping ? sw.text : null, lowFree ? pctText : null].filter(Boolean).join(' and ');
  const memoryWhy = warnCounts ? `memory pressure warn with ${warnWith}` : swapping ? sw.text : null;
  const heavyParts = [
    `heavy_slots ${heavy}: budget ${gib(budget)} GiB (${gib(total)} total - ${gib(baseline)} baseline - ${gib(reserve)} reserve)` +
      ` - ${gib(jobMem.light)} light = ${gib(budget - jobMem.light)} / ${gib(jobMem.heavy)} per heavy job = ${heavyRaw}`,
  ];
  if (penalty) heavyParts.push(`-1 ${memoryWhy}`);
  else if (pressure === 'warn') heavyParts.push(`memory pressure warn ignored (${sw.ignoredWhy}; ${pctText})`);
  if (pressure === 'critical') heavyParts.push('critical memory pressure forces 1');
  else if (heavyRaw - penalty < 1) heavyParts.push('at least 1');
  heavyParts.push(`at most ${cpus} cpus`);
  if (ceiling.value !== undefined) heavyParts.push(`ceiling ${ceiling.value} (max_heavy_slots)`);
  else if (ceiling.ignored !== undefined) heavyParts.push(`ceiling ignored (max_heavy_slots ${ceiling.ignored} is not an integer >= 1)`);
  reasons.push(heavyParts.join('; '));

  // TRD 96-01 (RES-31): light gets what the budget holds after the heavy slots and, under a counted warn or swapping,
  // the memory of one heavy job held back (P-32), so light does not grow when heavy loses a slot.
  const heldBack = penalty * jobMem.heavy;
  const left = budget - heldBack - heavy * jobMem.heavy;
  const lightRaw = Math.floor(left / jobMem.light + FLOOR_EPSILON);
  const lightBound = Math.max(1, cpus - heavy);
  const light = pressure === 'critical' ? 1 : clamp(lightRaw, 1, lightBound);
  const lightParts = [
    `light_slots ${light}: budget ${gib(budget)} GiB${heldBack ? ` - ${gib(heldBack)} held back for memory pressure` : ''}` +
      ` - ${heavy} x ${gib(jobMem.heavy)} per heavy job = ${gib(left)} / ${gib(jobMem.light)} per light job = ${lightRaw}`,
  ];
  if (pressure === 'critical') {
    lightParts.push('critical memory pressure forces 1');
  } else {
    if (lightRaw < 1) lightParts.push('at least 1');
    lightParts.push(`at most ${lightBound} (${cpus} cpus - ${heavy} heavy)`);
  }
  reasons.push(lightParts.join('; '));
  if (moves.reason) reasons.push(moves.reason);

  const waiting = ((reading.queue && reading.queue.heavy) || 0) + ((reading.queue && reading.queue.light) || 0);
  const busy = [];
  if (pressure === 'critical' || pressure === null) busy.push(`memory pressure ${pressure === null ? 'unknown' : pressure}`);
  if (memoryWhy) busy.push(memoryWhy);
  if (load15 !== null && load15 >= 1.5 * cpus) busy.push(`load15 ${load15} >= 1.5 x ${cpus} cpus`);
  let state;
  let why;
  if (busy.length) {
    state = 'busy';
    why = busy.join(', ');
  } else if (load15 !== null && load15 < 0.5 * cpus && !(sw.rate > 0) && waiting === 0) {
    state = 'idle';
    why = `pressure ${pressure === 'warn' ? 'warn (ignored)' : 'normal'}, load15 ${load15} < 0.5 x ${cpus} cpus, swap not growing, nobody waiting`;
  } else {
    state = 'normal';
    const parts = [];
    if (load15 === null || load15 >= 0.5 * cpus) parts.push(`load15 ${load15 === null ? 'unknown' : load15}`);
    if (sw.rate > 0) parts.push(sw.text);
    if (waiting) parts.push(`${waiting} waiting`);
    why = parts.join(', ');
  }
  // TRD 98-03 (RES-44, objective 98): what the backpressure rule would admit at this reading. agents_total = the
  // agents and reservations running at the reading + 1 when every signal (heavy queue, memory pressure, swap, load) is
  // clear, else + 0; no memory is divided by a per-agent cost. The per-agent cost, the running jobs at their admit size
  // and the memory left for agents (TRD 96-04) stay in the record as information only. The share per live session
  // stays in agents_per_session for compatibility (P-36).
  const cost = agentCost(agentStats, cfg);
  const slotList = [...((reading.slots && reading.slots.heavy) || []), ...((reading.slots && reading.slots.light) || [])];
  const atAdmit = slotList
    .filter((h) => h && h.alive !== false)
    .reduce((sum, h) => {
      const kindAdmit = admit[h.kind === 'light' ? '*light' : '*heavy'];
      // TRD 100-03: the job's tree plus its own containers (the reading charged each container once).
      return sum + Math.max((Number(h.rss_bytes) || 0) + (Number(h.containers_bytes) || 0), Number(h.admit_bytes) || kindAdmit || 0);
    }, 0);
  const jobs = Math.max(held, atAdmit);
  const freeForAgents = budget - heldBack - jobs;
  const readingAgents = reading.agents || null;
  const running = readingAgents && Number.isFinite(readingAgents.running) ? readingAgents.running : 0;
  const sessions = Math.max(1, (readingAgents && readingAgents.sessions) || 0);
  const liveHolders = (list) => (Array.isArray(list) ? list.filter((h) => h && h.alive !== false).length : 0);
  const bp = evaluate({
    queue: reading.queue || { heavy: 0, light: 0 },
    held: { heavy: liveHolders(reading.slots && reading.slots.heavy), light: liveHolders(reading.slots && reading.slots.light) },
    heavySlots: heavyInForce(heavy, override, cfg, nowMs),
    pressure,
    swap: { rate: sw.rate, minutes: sw.minutes, ignoredWhy: sw.ignoredWhy },
    load1: reading.cpu && Number.isFinite(reading.cpu.load1) ? reading.cpu.load1 : null,
    // The count as read: a missing one makes the load signal unknown (not the slot arithmetic's `|| 1`).
    cpus: reading.cpu ? reading.cpu.count : null,
    config: cfg,
  });
  const room = bp.clear ? 1 : 0;
  const agentsTotal = running + room;
  const agentCeiling = Number.isInteger(cfg.max_agents_per_session) && cfg.max_agents_per_session >= 1 ? cfg.max_agents_per_session : null;
  let share = Math.max(1, Math.floor(agentsTotal / sessions + FLOOR_EPSILON));
  if (agentCeiling !== null) share = Math.min(share, agentCeiling);
  reasons.push(
    bp.clear
      ? `agents_total ${agentsTotal}: ${running} running + 1 more (every signal clear: ${bp.text})`
      : `agents_total ${agentsTotal}: ${running} running + 0 more (held back: ${bp.failed_text}; signals: ${bp.text})`,
  );
  reasons.push(
    `agents_per_session ${share}: share of ${agentsTotal} across ${sessions} session(s) (at least 1)` +
      (agentCeiling !== null ? `; ceiling ${agentCeiling} (max_agents_per_session)` : ''),
  );
  reasons.push(`state ${state}: ${why} (a label; no limit depends on it)`);

  const derived = {
    heavy_slots: heavy,
    light_slots: light,
    agents_total: agentsTotal,
    agents_per_session: share,
    agent_bytes: cost.bytes,
    admit_bytes: admit,
  };
  if (moves.moved) derived.light_to_heavy = moves.moved;
  const o = applyOverride(derived, reasons, override, cfg, nowMs);
  return {
    limits: o.limits,
    derived,
    state,
    reasons,
    inputs: {
      total,
      avail,
      held,
      baseline,
      reserve,
      budget,
      held_back: heldBack,
      left,
      jobs,
      free_for_agents: freeForAgents,
      agents: readingAgents,
      agent_cost: cost,
      // TRD 98-03: the one evaluate() result the agents_total reason was built from.
      backpressure: {
        clear: bp.clear,
        room,
        failed: bp.failed,
        signals: bp.signals,
        light: bp.light,
        text: bp.text,
        failed_text: bp.failed_text,
      },
      job_mem: jobMem,
      // TRD 100-02: the light budget the light_to_heavy list is measured against (always written).
      light_budget: moves.budget,
      swap_growth: swapGrowth,
      swap_rate: sw.rate,
      window_minutes: sw.minutes,
      warn_counted: warnCounts,
      pressure,
      load_ratio: loadRatio,
    },
    override: o.applied,
  };
}

function writeJsonAtomic(fs, file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // TRD 96-05: one temp name per process, so two sessions reading inline at once never rename each other's file.
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // renamed (the normal case) or never written
    }
  }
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
    // TRD 96-05: an inline reading from the runner or the gate passes its liveness seam through.
    isAlive: opts.isAlive,
    // TRD 100-03: the known docker paths tried after ENOENT (tests pass []).
    dockerPaths: opts.dockerPaths,
    config,
  };
  // TRD 100-06: the hung step for the check only (an inline reading passes `inline`), on the last check's baseline.
  let hungDetected = null;
  const hung = opts.inline ? null : require('./hung.cjs');
  if (hung) {
    const prior = hung.readBaseline({ paths: c.paths, fs: c.fs });
    Object.assign(probeOpts, { hung: true, hungBaseline: prior.baseline, hungBaselineAt: prior.at, onHung: (d) => { hungDetected = d; } });
  }
  const reading = kind === 'full' ? readFull(probeOpts) : readLight(probeOpts);
  if (hung && hungDetected) afterHung({ hung, c, config, reading, detected: hungDetected, stop: opts.stop });
  const hctx = { paths: c.paths, fs: c.fs, now: c.now };
  const recent = readHistory('capacity', { ...hctx, sinceMs: PREVIOUS_WINDOW_MS });
  // TRD 95-06: the window reading is the newest one 10 min to 3 h before this reading, not simply the newest.
  const readingMs = Date.parse(reading.at);
  const inWindow = recent.filter((l) => {
    const age = readingMs - Date.parse(l && l.at);
    return age >= WINDOW_MIN_MS && age <= PREVIOUS_WINDOW_MS;
  });
  const previous = inWindow.length ? inWindow[inWindow.length - 1] : null;
  const stats = jobStats(readHistory('jobs', { ...hctx, sinceMs: STATS_WINDOW_MS }), { now: c.now() });
  // TRD 96-04: the per-agent cost from the last 14 days of agents samples (96-02), every session's alike.
  const agentStats = agentCostStats(readHistory('agents', { ...hctx, sinceMs: STATS_WINDOW_MS }), { now: c.now() });
  const override = readOverride(c);
  const nowMs = c.now();
  const d = deriveLimits({ reading, previous, stats, agentStats, config, override, now: nowMs });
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

/**
 * TRD 100-06 (Mark 12-30): with autoheal own, stop the orphans (no live session up their chain; TERM, KILL after 5 s),
 * then write hung.json (with the baseline) and one inbox per session. The check sends nothing itself. A failure here
 * is one reading error; it never fails the check.
 */
function afterHung({ hung, c, config, reading, detected, stop }) {
  try {
    const nowMs = c.now();
    let stopped = { count: 0, pids: [] };
    if (config.autoheal === 'own') {
      const plan = hung.planOrphans(detected);
      if (plan.flagged.length) {
        const r = hung.stopPids({ pids: plan.pids, flagged: plan.flagged, ...(stop || {}) });
        const left = new Set(r.left);
        stopped = { count: r.stopped, pids: plan.flagged.filter((p) => !left.has(p)) };
      }
      hung.recordCheckHeal({ paths: c.paths, fs: c.fs, nowMs, count: stopped.count });
    }
    if (reading.hung) reading.hung.orphans_stopped = stopped;
    hung.writeRecord({ paths: c.paths, fs: c.fs, detected, at: reading.at, orphansStopped: stopped });
    hung.writeInboxes({ paths: c.paths, fs: c.fs, detected, at: reading.at });
  } catch (err) {
    reading.errors.push({ source: 'hung', message: err.message });
  }
}

function defaultAdmit(config) {
  return admitBytes({ byLabel: {}, byKind: {} }, config, jobMemory(null, config));
}

/**
 * The limits in force now. Never throws.
 *
 * TRD 96-05 (RES-35): with `inline: true` (the runner and the agent gate) and no usable check (no file, a corrupt
 * one or one over 24 h old), a light reading is taken on the spot with the caller's seams (`exec`, `platform`,
 * `procRoot`, `cpus`), written as the capacity check, and its limits are used. The fixed fallback (DEFAULT_LIMITS:
 * heavy 2, light 1, 1 agent per session, no agents_total) is left for a reading that is switched off
 * (AOFORGE_RESOURCES_NO_REFRESH=1), that throws, or that is not asked for (doctor, the slots view, the refresh).
 * A stale check (90 min to 24 h) is never re-read inline: the lazy refresh replaces it in the background.
 *
 * @returns {{capacity: object|null, limits, ageMs: number|null, stale: boolean, missing: boolean, override: object|null,
 *            inline: {taken: boolean, why: string, took_ms?: number, error?: string}}}
 *   missing = no usable check after any inline reading (limits are the fixed fallback); stale = missing or over 90 min
 */
function readCapacity(opts = {}) {
  const c = ctxOf(opts);
  let capacity = readJson(c.fs, c.paths.capacityFile);
  if (!capacity || capacity.schema !== 1 || !capacity.limits || !Number.isFinite(Date.parse(capacity.checked_at))) capacity = null;
  const nowMs = c.now();
  let ageMs = capacity ? nowMs - Date.parse(capacity.checked_at) : null;
  let missing = capacity === null || ageMs > MISSING_MS;
  let stale = missing || ageMs > STALE_MS;
  let inline = { taken: false, why: missing ? 'not asked' : stale ? 'stale' : 'fresh' };
  if (missing && opts.inline) {
    const why = capacity === null ? 'no capacity check' : `capacity check ${Math.floor(ageMs / HOUR_MS)}h old`;
    if (c.env.AOFORGE_RESOURCES_NO_REFRESH === '1') {
      inline = { taken: false, why: 'off' };
    } else {
      try {
        const rec = runCheck({ ...opts, kind: 'light' });
        capacity = rec;
        ageMs = c.now() - Date.parse(rec.checked_at);
        missing = false;
        stale = false;
        inline = { taken: true, why, took_ms: rec.reading && rec.reading.took_ms };
      } catch (err) {
        inline = { taken: false, why: 'failed', error: String((err && err.message) || err).split('\n')[0] };
      }
    }
  }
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
  return { capacity, limits, ageMs, stale, missing, override, inline };
}

module.exports = {
  DEFAULT_LIMITS,
  LIMIT_KEYS,
  deriveLimits,
  runCheck,
  readCapacity,
  lightToHeavy,
  readOverride,
  writeOverride,
  clearOverride,
  applyOverride,
};
