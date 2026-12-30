'use strict';

/**
 * Agent backpressure (TRD 98-01, objective 98): the signals that say whether the machine keeps up with the work
 * already running, shared by the agent gate (98-02), the capacity check (98-03) and `resources limits` (98-04).
 *
 *   evaluate      pure: the queue, the slot holders and a reading in; four signals (heavy_queue, memory_pressure,
 *                 swap, load) with plain-words texts out. Clear only when none fails; light waiters and unknown
 *                 signals never fail and are named.
 *   machineSignals  memory pressure, swap and load from the freshest reading: the capacity check's when at most
 *                 FRESH_MS (120 s) old (no command), else one pulse from the injected `pulse` (probe.readPulse).
 *   readLiveSlots the live heavy and light waiters and holders, every session's, read from their files (no command).
 *   swapWindow    the 95-06 swap rule (moved here from capacity.cjs): swap written out over a 10 min to 3 h window.
 *
 * Thresholds (OBJECTIVE.md P-40..P-42): backlog is live heavy waiters above the heavy slots in force; memory pressure
 * fails only at critical; swap fails at swap_growth_gib_per_hour or more over the window; load fails at load1 >= cpus.
 *
 * Nothing here reads environment variables, the home directory or the clock: every input is passed in.
 */

const nodeFs = require('fs');
const { RESOURCE_DEFAULTS } = require('./paths.cjs');
const slotDirs = require('./slot-dirs.cjs');

const GIB = 1073741824;
const HOUR_MS = 3600000;
const PREVIOUS_WINDOW_MS = 3 * HOUR_MS;
// TRD 95-06: a swap rate needs at least 10 minutes, so a lazy refresh minutes after the hourly check never turns a
// tiny interval into a huge per-hour rate.
const WINDOW_MIN_MS = 10 * 60000;
// TRD 98-01 (P-44): the capacity check's reading answers memory, swap and load while it is at most this old.
const FRESH_MS = 120000;

function gib(bytes) {
  const text = (bytes / GIB).toFixed(1);
  // Float noise just below zero (14.0 - 4.0 - 10.0 = -1e-9) prints as 0.0, never -0.0.
  return text === '-0.0' ? '0.0' : text;
}

/**
 * Swap growth between `previous` (the window reading) and `reading` (RES-24). `usedDelta` is 93's swap_growth (the
 * used-bytes delta, previous up to 3 h old). The rate needs a window of 10 min to 3 h: bytes swapped out since the
 * window reading (the cumulative counter), else (no counter, or a lower one after a reboot) the used-bytes growth,
 * never below 0 (macOS releases swap files, so used bytes falling is not pressure), per hour.
 * -> {usedDelta, rate (bytes/h), minutes, swapping, text, ignoredWhy}
 */
function swapWindow(reading, previous, cfg) {
  const out = { usedDelta: null, rate: null, minutes: null, swapping: false, text: null, ignoredWhy: 'no reading 10 min to 3 h old' };
  const cur = reading && reading.swap;
  const prev = previous && previous.swap;
  const dt = previous ? Date.parse(reading.at) - Date.parse(previous.at) : NaN;
  if (!(dt >= 0 && dt <= PREVIOUS_WINDOW_MS)) return out;
  if (cur && prev && Number.isFinite(cur.used_bytes) && Number.isFinite(prev.used_bytes)) out.usedDelta = cur.used_bytes - prev.used_bytes;
  if (dt < WINDOW_MIN_MS) return out;
  out.minutes = Math.round(dt / 60000);
  const counted =
    cur && prev && Number.isFinite(cur.swapouts_bytes) && Number.isFinite(prev.swapouts_bytes) && cur.swapouts_bytes >= prev.swapouts_bytes
      ? cur.swapouts_bytes - prev.swapouts_bytes
      : null;
  const growth = counted !== null ? counted : out.usedDelta === null ? null : Math.max(0, out.usedDelta);
  if (growth === null) {
    out.ignoredWhy = `no swap reading in the ${out.minutes}m window`;
    return out;
  }
  out.rate = growth / (dt / HOUR_MS);
  const limit = cfg.swap_growth_gib_per_hour;
  out.swapping = out.rate >= limit * GIB;
  const r = (out.rate / GIB).toFixed(1);
  out.text = counted !== null ? `swap growing ${r} GiB/h` : `swap grew ${gib(growth)} GiB in ${out.minutes}m (${r} GiB/h)`;
  if (r === '0.0') out.ignoredWhy = `swap not growing: 0.0 GiB/h over ${out.minutes}m`;
  else if (counted !== null) out.ignoredWhy = `swap growing ${r} GiB/h over ${out.minutes}m, under ${limit} GiB/h`;
  else out.ignoredWhy = `${out.text}, under ${limit} GiB/h`;
  return out;
}

const PRESSURE_TEXT = Object.freeze({
  normal: 'memory pressure normal',
  warn: 'memory pressure warn (not critical)',
  critical: 'memory pressure critical',
});

function count(v) {
  return Number.isFinite(v) ? v : 0;
}

/**
 * The four backpressure signals, in a fixed order, and the light queue (reported, never a signal).
 * -> {clear, failed (ids in signal order), signals [{id, ok, unknown, text, ...numbers}], light {waiting, text},
 *     text (every signal and the light queue, `; `), failed_text (the failing signals only, `; `, '' when clear)}
 */
function evaluate({ queue, held, heavySlots, pressure, swap, load1, cpus, config } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const limit = cfg.swap_growth_gib_per_hour;

  const waiting = count(queue && queue.heavy);
  const heldHeavy = count(held && held.heavy);
  const slots = Number.isFinite(heavySlots) ? heavySlots : null;
  const heavyOk = slots === null || waiting <= slots;
  const heavy = {
    id: 'heavy_queue',
    ok: heavyOk,
    unknown: slots === null,
    text:
      slots === null
        ? `heavy queue ${waiting} waiting (slots unknown)`
        : `heavy queue ${waiting} waiting for ${slots} slot(s) (${heldHeavy} held)${heavyOk ? '' : ', more than the slots'}`,
    waiting,
    slots,
    held: heldHeavy,
  };

  // P-40: only critical refuses; a macOS warn follows swap fullness (95-06) and the swap signal covers it.
  const p = PRESSURE_TEXT[pressure] ? pressure : null;
  const memory = { id: 'memory_pressure', ok: p !== 'critical', unknown: p === null, text: p === null ? 'memory pressure unknown' : PRESSURE_TEXT[p], pressure: p };

  const rate = swap && Number.isFinite(swap.rate) ? swap.rate : null;
  const minutes = swap && Number.isFinite(swap.minutes) ? swap.minutes : null;
  const swapOk = rate === null || rate < limit * GIB;
  let swapText;
  if (rate === null) {
    const why = swap && swap.ignoredWhy;
    swapText = `swap rate unknown${why ? ` (${why})` : ''}`;
  } else {
    const head = `swap written out at ${(rate / GIB).toFixed(1)} GiB/h${minutes === null ? '' : ` over ${minutes}m`}`;
    swapText = swapOk ? `${head}, under ${limit} GiB/h` : `${head} (limit ${limit} GiB/h)`;
  }
  const swapSignal = { id: 'swap', ok: swapOk, unknown: rate === null, text: swapText, rate, minutes, limit_gib_per_hour: limit };

  const l1 = Number.isFinite(load1) ? load1 : null;
  const c = Number.isInteger(cpus) && cpus > 0 ? cpus : null;
  const loadUnknown = l1 === null || c === null;
  const loadOk = loadUnknown || l1 < c;
  const load = {
    id: 'load',
    ok: loadOk,
    unknown: loadUnknown,
    text: loadUnknown ? 'load1 unknown' : `load1 ${l1.toFixed(2)} ${loadOk ? 'under' : 'at or above'} ${c} cpus`,
    load1: l1,
    cpus: c,
  };

  const lightWaiting = count(queue && queue.light);
  const light = { waiting: lightWaiting, text: `light queue ${lightWaiting} waiting (not a signal)` };

  const signals = [heavy, memory, swapSignal, load];
  const failing = signals.filter((s) => !s.ok);
  return {
    clear: failing.length === 0,
    failed: failing.map((s) => s.id),
    signals,
    light,
    text: [...signals.map((s) => s.text), light.text].join('; '),
    failed_text: failing.map((s) => s.text).join('; '),
  };
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** An age in words: under 120 s `<n> s`, under 120 min `<n> min`, else `<n> h` (floor). */
function ageText(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 120) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 120) return `${m} min`;
  return `${Math.floor(m / 60)} h`;
}

/** The record's own reading (an object with a parseable `at`), or null (a 3.4.0 record has none). */
function recordReading(record) {
  const r = record && record.reading;
  return r && typeof r === 'object' && Number.isFinite(Date.parse(r.at)) ? r : null;
}

/** The record's own swap rate (95-06 window, bytes per hour), or unknown with the window's reason. */
function recordSwap(record) {
  const inputs = (record && record.inputs) || {};
  if (Number.isFinite(inputs.swap_rate)) {
    return { rate: inputs.swap_rate, minutes: Number.isFinite(inputs.window_minutes) ? inputs.window_minutes : null, ignoredWhy: null };
  }
  return { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' };
}

function fieldsOf(reading) {
  const memory = (reading && reading.memory) || {};
  const cpu = (reading && reading.cpu) || {};
  return {
    pressure: memory.pressure === undefined ? null : memory.pressure,
    load1: Number.isFinite(cpu.load1) ? cpu.load1 : null,
    cpus: Number.isInteger(cpu.count) && cpu.count > 0 ? cpu.count : null,
  };
}

/**
 * The freshest memory, swap and load (P-44, P-46): the capacity record's reading when it is at most FRESH_MS old (no
 * command runs); otherwise one `pulse()` (the caller's probe.readPulse), unless AOFORGE_RESOURCES_NO_REFRESH=1 in
 * `env` (the record's reading with its age, or none). The swap rate is the pulse against the record's reading when
 * that is 10 min to 3 h older, else the record's own window rate.
 * -> {source: 'record'|'pulse'|'none', at, age_ms, took_ms, why, pressure, load1, cpus, swap {rate, minutes,
 *     ignoredWhy}, errors, source_text}
 */
function machineSignals({ record, nowMs, env = {}, config, pulse } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const reading = recordReading(record);
  const readingMs = reading ? Date.parse(reading.at) : null;
  const ageMs = reading ? nowMs - readingMs : null;
  const fromRecord = (why) => ({
    source: 'record',
    at: reading.at,
    age_ms: ageMs,
    took_ms: 0,
    why,
    ...fieldsOf(reading),
    swap: recordSwap(record),
    errors: [],
    source_text: `reading at ${hhmm(readingMs)}, ${ageText(ageMs)} old${why ? ` (no new reading: ${why})` : ''}`,
  });
  // No new reading: the record's reading with its age named, or none at all (every machine signal unknown).
  const noNew = (why) =>
    reading
      ? fromRecord(why)
      : {
          source: 'none',
          at: null,
          age_ms: null,
          took_ms: 0,
          why,
          pressure: null,
          load1: null,
          cpus: null,
          swap: recordSwap(record),
          errors: [],
          source_text: `no reading (${why})`,
        };
  if (reading && ageMs <= FRESH_MS) return fromRecord(null);
  if (env.AOFORGE_RESOURCES_NO_REFRESH === '1') return noNew('off');
  let p;
  try {
    p = pulse();
  } catch (err) {
    const out = noNew('failed');
    out.errors = [{ source: 'pulse', message: String((err && err.message) || err).split('\n')[0] }];
    return out;
  }
  // The pulse against the record's reading (10 min to 3 h older), else the record's own window rate.
  const sw = swapWindow(p, reading, cfg);
  const own = recordSwap(record);
  let swap = { rate: sw.rate, minutes: sw.minutes, ignoredWhy: null };
  if (sw.rate === null) swap = own.rate !== null ? own : { rate: null, minutes: null, ignoredWhy: sw.ignoredWhy };
  return {
    source: 'pulse',
    at: p.at,
    age_ms: 0,
    took_ms: p.took_ms,
    why: null,
    ...fieldsOf(p),
    swap,
    errors: p.errors || [],
    source_text: `reading taken now in ${p.took_ms} ms`,
  };
}

/**
 * The queue and the slot holders as they are now (P-44), read from their files on every call: live waiters per kind
 * from `paths.queueDir(kind)`, live holders per kind from `paths.slotsDir(kind)`. Every session's alike: the backlog is
 * the machine's, and sessions appear only in `waiting_by_session` (a waiter with no session id is counted but not
 * listed). No command, no write; a missing dir counts 0.
 * -> {queue: {heavy, light}, held: {heavy, light}, waiting_by_session: {heavy: {<id>: n}, light: {<id>: n}}}
 */
function readLiveSlots({ paths, fs = nodeFs, isAlive = slotDirs.isAlive } = {}) {
  const out = { queue: { heavy: 0, light: 0 }, held: { heavy: 0, light: 0 }, waiting_by_session: { heavy: {}, light: {} } };
  for (const kind of ['heavy', 'light']) {
    for (const w of slotDirs.listWaiters(paths.queueDir(kind), { fs, isAlive })) {
      if (!w.alive) continue;
      out.queue[kind] += 1;
      if (typeof w.session_id === 'string' && w.session_id) {
        out.waiting_by_session[kind][w.session_id] = (out.waiting_by_session[kind][w.session_id] || 0) + 1;
      }
    }
    out.held[kind] = slotDirs.listHolders(paths.slotsDir(kind), { fs, isAlive }).filter((h) => h.alive).length;
  }
  return out;
}

module.exports = {
  FRESH_MS,
  WINDOW_MIN_MS,
  PREVIOUS_WINDOW_MS,
  swapWindow,
  evaluate,
  machineSignals,
  readLiveSlots,
};
