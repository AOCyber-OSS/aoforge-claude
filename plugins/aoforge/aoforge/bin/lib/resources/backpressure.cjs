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
 *                 With `pulseCache` (the runner, TRD 100-01) the pulse is shared machine-wide through <stateDir>/pulse.json:
 *                 used while at most FRESH_MS old, else taken by the winner of an O_EXCL lock and written atomically.
 *   jobSignals    pure (TRD 100-01): the four signals of heavy job admission, memory_pressure, swap, swap_free (Mark's
 *                 option 1: under the floor fails only while swap is written out) and load; no heavy-queue signal.
 *   readLiveSlots the live heavy and light waiters and holders, every session's, read from their files (no command).
 *   swapWindow    the 95-06 swap rule (moved here from capacity.cjs): swap written out over a 10 min to 3 h window.
 *   recentSwap    3.7.1: swap written out over the short window (the newest earlier pulse 5 to 15 min older, kept in
 *                 pulse.json's `recent`). The swap rule, the free-swap floor and the swap-used ceiling hold only while
 *                 it shows growth; with no short-window reading they hold as before.
 *
 * Thresholds (OBJECTIVE.md P-40..P-42): backlog is live heavy waiters above the heavy slots in force; memory pressure
 * fails only at critical; swap fails at swap_growth_gib_per_hour or more over the window; load fails at load1 >= cpus.
 *
 * Nothing here reads environment variables, the home directory or the clock: every input is passed in; the pulse
 * cache's file and lock are named by the caller.
 */

const nodeFs = require('fs');
const path = require('path');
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
// 3.7.1: "swap is being written out" needs recent evidence. The short window compares the reading with the newest
// earlier pulse at least SHORT_WINDOW_MS and at most SHORT_MAX_MS older; pulse.json keeps the swap counters of the
// pulses of the last HISTORY_KEEP_MS (at most HISTORY_MAX of them) in `recent`.
const SHORT_WINDOW_MS = 5 * 60000;
const SHORT_MAX_MS = 15 * 60000;
const HISTORY_KEEP_MS = 20 * 60000;
const HISTORY_MAX = 30;

/** `{at, swapouts_bytes, used_bytes}` of a reading, pulse or cache; null with no time or no swap number. */
function swapCounters(reading) {
  const sw = reading && reading.swap;
  if (!sw || !Number.isFinite(Date.parse(reading.at))) return null;
  const so = Number.isFinite(sw.swapouts_bytes) ? sw.swapouts_bytes : null;
  const used = Number.isFinite(sw.used_bytes) ? sw.used_bytes : null;
  if (so === null && used === null) return null;
  return { at: reading.at, swapouts_bytes: so, used_bytes: used };
}

/** The swap history a cache carries: its own `recent` and its own counters (oldest first), or null with no cache. */
function cacheHistory(cache) {
  if (!cache) return null;
  const list = Array.isArray(cache.recent) ? cache.recent.filter((e) => e && Number.isFinite(Date.parse(e.at))) : [];
  const own = swapCounters(cache);
  return own ? [...list, own] : list;
}

/** The `recent` to write with a new pulse at `atIso`: the previous cache's history, at most HISTORY_KEEP_MS older. */
function historyFor(previous, atIso) {
  const atMs = Date.parse(atIso);
  return (cacheHistory(previous) || [])
    .filter((e) => {
      const dt = atMs - Date.parse(e.at);
      return dt > 0 && dt <= HISTORY_KEEP_MS;
    })
    .slice(-HISTORY_MAX);
}

/**
 * Swap written out over the short window: `reading` against the newest `history` entry 5 to 15 min older. Growth is
 * the swap-out counter's (vm_stat swapouts), else (no counter, or a lower one after a reboot) the used-bytes growth.
 * -> {minutes, grew, bytes}, or null when there is no such entry (then the long window alone decides, as before).
 */
function recentSwap(reading, history) {
  const cur = swapCounters(reading);
  if (!cur || !Array.isArray(history)) return null;
  const curMs = Date.parse(cur.at);
  let ref = null;
  let refDt = Infinity;
  for (const e of history) {
    const dt = curMs - Date.parse(e && e.at);
    if (dt >= SHORT_WINDOW_MS && dt <= SHORT_MAX_MS && dt < refDt) {
      ref = e;
      refDt = dt;
    }
  }
  if (!ref) return null;
  let bytes = null;
  if (Number.isFinite(cur.swapouts_bytes) && Number.isFinite(ref.swapouts_bytes) && cur.swapouts_bytes >= ref.swapouts_bytes) {
    bytes = cur.swapouts_bytes - ref.swapouts_bytes;
  } else if (Number.isFinite(cur.used_bytes) && Number.isFinite(ref.used_bytes)) {
    bytes = Math.max(0, cur.used_bytes - ref.used_bytes);
  }
  if (bytes === null) return null;
  return { minutes: Math.round(refDt / 60000), grew: bytes > 0, bytes };
}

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

/** P-40: only critical refuses; a macOS warn follows swap fullness (95-06) and the swap signal covers it. */
function pressureSignal(pressure) {
  const p = PRESSURE_TEXT[pressure] ? pressure : null;
  return { id: 'memory_pressure', ok: p !== 'critical', unknown: p === null, text: p === null ? 'memory pressure unknown' : PRESSURE_TEXT[p], pressure: p };
}

/** The short-window result carried on `swap.recent` (recentSwap), or null. */
function recentOf(swap) {
  const r = swap && swap.recent;
  return r && typeof r === 'object' && typeof r.grew === 'boolean' && Number.isFinite(r.minutes) ? r : null;
}

/**
 * The 95-06 swap rule: written out at `limit` GiB/h or more fails; an unknown rate is clear and names why. 3.7.1: with a
 * short-window reading (`swap.recent`) that shows no growth, a long-window rate over the limit is swap written out
 * earlier, not now, and is clear; with growth, or no short reading, it fails as before.
 */
function swapRateSignal(swap, limit) {
  const rate = swap && Number.isFinite(swap.rate) ? swap.rate : null;
  const minutes = swap && Number.isFinite(swap.minutes) ? swap.minutes : null;
  const recent = recentOf(swap);
  const over = rate !== null && rate >= limit * GIB;
  const earlier = over && recent !== null && !recent.grew;
  const ok = !over || earlier;
  let text;
  if (rate === null) {
    const why = swap && swap.ignoredWhy;
    text = `swap rate unknown${why ? ` (${why})` : ''}`;
  } else if (earlier) {
    text = `swap written out earlier (${(rate / GIB).toFixed(1)} GiB/h${minutes === null ? '' : ` over ${minutes}m`}) but not in the last ${recent.minutes}m`;
  } else {
    const head = `swap written out at ${(rate / GIB).toFixed(1)} GiB/h${minutes === null ? '' : ` over ${minutes}m`}`;
    text = ok ? `${head}, under ${limit} GiB/h` : `${head} (limit ${limit} GiB/h)`;
  }
  return { id: 'swap', ok, unknown: rate === null, text, rate, minutes, limit_gib_per_hour: limit, ...(recent ? { recent } : {}) };
}

/** P-41: load1 at or above the core count fails; an unknown load or core count is clear. */
function loadSignal(load1, cpus) {
  const l1 = Number.isFinite(load1) ? load1 : null;
  const c = Number.isInteger(cpus) && cpus > 0 ? cpus : null;
  const unknown = l1 === null || c === null;
  const ok = unknown || l1 < c;
  return {
    id: 'load',
    ok,
    unknown,
    text: unknown ? 'load1 unknown' : `load1 ${l1.toFixed(2)} ${ok ? 'under' : 'at or above'} ${c} cpus`,
    load1: l1,
    cpus: c,
  };
}

/**
 * TRD 100-01 (P-60, Mark's option 1, 12-30): free swap under `swap_free_floor_gib` fails only while swap is written out
 * at the swap rule (`swapSig` failed); low free swap alone is clear and says so. No swap configured (total 0) and a
 * floor of 0 (or not a number) are clear. Heavy jobs only: evaluate() and the agent gate never build it.
 */
function swapFreeSignal({ free, total, floorGib, swapSig }) {
  const f = Number.isFinite(free) ? free : null;
  const t = Number.isFinite(total) ? total : null;
  const floor = Number.isFinite(floorGib) && floorGib > 0 ? floorGib : null;
  const out = (ok, unknown, text) => ({ id: 'swap_free', ok, unknown, text, free_bytes: f, total_bytes: t, floor_gib: Number.isFinite(floorGib) ? floorGib : null });
  if (t === 0) return out(true, false, 'no swap configured (free swap ignored)');
  if (floor === null) return out(true, false, 'free swap floor off');
  if (f === null || t === null) return out(true, true, 'free swap unknown');
  if (f >= floor * GIB) return out(true, false, `free swap ${gib(f)} GiB, at or over the ${floor} GiB floor`);
  const under = `free swap ${gib(f)} GiB under the ${floor} GiB floor`;
  if (swapSig.unknown) return out(true, true, `${under}, swap rate unknown`);
  // 3.7.1: swapSig already needs growth in the short window when there is one.
  const quiet = swapSig.recent && !swapSig.recent.grew;
  if (swapSig.ok) return out(true, false, quiet ? `${under}, swap not written out in the last ${swapSig.recent.minutes}m` : `${under}, swap not being written out`);
  return out(false, false, `${under} and swap is being written out`);
}

/**
 * TRD 100-07 (RES-59): holds when swap used is over the ceiling (GiB); unknown is clear; a ceiling of 0 is off.
 * 3.7.1 (P-60 option 1): with a short-window reading (`recent`, recentSwap) that shows no growth the ceiling does not
 * hold: swap used stays high long after swapping stops. With growth, or no short reading, it holds as before.
 */
function swapUsedSignal(used, ceilingGib, recent = null) {
  const u = Number.isFinite(used) ? used : null;
  const ceil = Number.isFinite(ceilingGib) && ceilingGib > 0 ? ceilingGib : null;
  const out = (ok, unknown, text) => ({ id: 'swap_used', ok, unknown, text, used_bytes: u, ceiling_gib: Number.isFinite(ceilingGib) ? ceilingGib : null });
  if (ceil === null) return out(true, false, 'swap used ceiling off');
  if (u === null) return out(true, true, 'swap used unknown');
  if (u > ceil * GIB) {
    if (recent && !recent.grew) return out(true, false, `swap used ${gib(u)} GiB > ${ceil}, not growing in the last ${recent.minutes}m`);
    return out(false, false, `swap used ${gib(u)} GiB > ${ceil}`);
  }
  return out(true, false, `swap used ${gib(u)} GiB, at or under the ${ceil} GiB ceiling`);
}

/** TRD 100-07 (RES-59): holds when free memory (percent of the total) is under the floor; unknown is clear; 0 is off. */
function memFreeSignal(pct, floorPct) {
  const p = Number.isFinite(pct) ? pct : null;
  const floor = Number.isFinite(floorPct) && floorPct > 0 ? floorPct : null;
  const out = (ok, unknown, text) => ({ id: 'mem_free', ok, unknown, text, free_pct: p, floor_pct: Number.isFinite(floorPct) ? floorPct : null });
  const shown = (x) => String(Math.round(x * 10) / 10);
  if (floor === null) return out(true, false, 'free memory floor off');
  if (p === null) return out(true, true, 'free memory unknown');
  if (p < floor) return out(false, false, `free memory ${shown(p)}% < ${floor}%`);
  return out(true, false, `free memory ${shown(p)}%, at or over the ${floor}% floor`);
}

/**
 * The four job signals (TRD 100-01, P-51, P-60) for heavy admission, from a machineSignals result: memory_pressure,
 * swap, swap_free and load, in that order. No heavy-queue signal: a waiter would count against itself (P-51).
 * TRD 100-07: with `holds` ({swap_used_bytes, mem_free_pct} of the same reading, memHoldsOf), swap_used and mem_free
 * come before load (load stays last, as every reason and line ends with it); without it the result is the 100-01 one.
 * -> {clear, failed, signals, text, failed_text, source_text}
 */
function jobSignals({ pressure, swap, swap_free_bytes, swap_total_bytes, load1, cpus, config, source_text, holds } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const swapSig = swapRateSignal(swap, cfg.swap_growth_gib_per_hour);
  const signals = [
    pressureSignal(pressure),
    swapSig,
    swapFreeSignal({ free: swap_free_bytes, total: swap_total_bytes, floorGib: cfg.swap_free_floor_gib, swapSig }),
    ...(holds && typeof holds === 'object'
      ? [swapUsedSignal(holds.swap_used_bytes, cfg.swap_used_ceiling_gib, recentOf(swap)), memFreeSignal(holds.mem_free_pct, cfg.mem_free_floor_pct)]
      : []),
    loadSignal(load1, cpus),
  ];
  const failing = signals.filter((s) => !s.ok);
  return {
    clear: failing.length === 0,
    failed: failing.map((s) => s.id),
    signals,
    text: signals.map((s) => s.text).join('; '),
    failed_text: failing.map((s) => s.text).join('; '),
    source_text: source_text || null,
  };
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

  const memory = pressureSignal(pressure);
  const swapSignal = swapRateSignal(swap, limit);
  const load = loadSignal(load1, cpus);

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
function machineSignals({ record, nowMs, env = {}, config, pulse, pulseCache, history } = {}) {
  const cfg = config || RESOURCE_DEFAULTS;
  const reading = recordReading(record);
  const readingMs = reading ? Date.parse(reading.at) : null;
  const ageMs = reading ? nowMs - readingMs : null;
  // 3.7.1: the swap history for the short window: the shared cache's (read at most once), else the caller's `history`
  // (cacheHistory of pulse.json, read only). `swap.recent` is set only when there is a short-window reading.
  let cacheRead;
  const cacheNow = () => {
    if (cacheRead === undefined) cacheRead = pulseCache ? readPulseCache(pulseCache) : null;
    return cacheRead;
  };
  const historyNow = () => (pulseCache ? cacheHistory(cacheNow()) : Array.isArray(history) ? history : null);
  const withRecent = (swap, src, hist) => {
    const r = recentSwap(src, hist);
    return r ? { ...swap, recent: r } : swap;
  };
  // TRD 100-01: free and total swap of the reading used, for the job signals. Only a caller that passes a pulseCache
  // (the runner) gets them, so the agent gate's and `resources limits`' result stays the 98-01 one, key for key.
  // TRD 100-07: and the memory holds of the same reading (swap used, free memory), the runner only too.
  // With no reading at all there is nothing to hold on (the four signals are unknown, as in 100-01).
  const withSwapFree = (out, src) => (pulseCache ? { ...out, ...swapFreeOf(src), ...(src ? { holds: memHoldsOf(src) } : {}) } : out);
  const fromRecord = (why) =>
    withSwapFree(
      {
        source: 'record',
        at: reading.at,
        age_ms: ageMs,
        took_ms: 0,
        why,
        ...fieldsOf(reading),
        swap: withRecent(recordSwap(record), reading, historyNow()),
        errors: [],
        source_text: `reading at ${hhmm(readingMs)}, ${ageText(ageMs)} old${why ? ` (no new reading: ${why})` : ''}`,
      },
      reading,
    );
  // No new reading: the record's reading with its age named, or none at all (every machine signal unknown).
  const noNew = (why) =>
    reading
      ? fromRecord(why)
      : withSwapFree(
          {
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
          },
          null,
        );
  // The pulse (or the shared cache's) against the record's reading (10 min to 3 h older), else the record's own rate.
  const swapOf = (p, hist) => {
    const sw = swapWindow(p, reading, cfg);
    const own = recordSwap(record);
    const base = sw.rate !== null ? { rate: sw.rate, minutes: sw.minutes, ignoredWhy: null } : own.rate !== null ? own : { rate: null, minutes: null, ignoredWhy: sw.ignoredWhy };
    return withRecent(base, p, hist);
  };
  const fromPulse = (p, hist) =>
    withSwapFree(
      {
        source: 'pulse',
        at: p.at,
        age_ms: 0,
        took_ms: p.took_ms,
        why: null,
        ...fieldsOf(p),
        swap: swapOf(p, hist),
        errors: p.errors || [],
        source_text: `reading taken now in ${p.took_ms} ms`,
      },
      p,
    );
  if (reading && ageMs <= FRESH_MS) return fromRecord(null);
  if (env.AOFORGE_RESOURCES_NO_REFRESH === '1') return noNew('off');
  let lock = null;
  if (pulseCache) {
    const cached = cacheNow();
    if (cached && nowMs - Date.parse(cached.at) <= FRESH_MS) {
      const cachedAge = nowMs - Date.parse(cached.at);
      return withSwapFree(
        {
          source: 'cache',
          at: cached.at,
          age_ms: cachedAge,
          took_ms: 0,
          why: null,
          ...fieldsOf(cached),
          swap: swapOf(cached, cacheHistory(cached)),
          errors: Array.isArray(cached.errors) ? cached.errors : [],
          source_text: `pulse at ${hhmm(Date.parse(cached.at))}, ${ageText(cachedAge)} old (shared)`,
        },
        cached,
      );
    }
    try {
      lock = takePulseLock(pulseCache, nowMs);
    } catch (err) {
      return noNew(`pulse cache unavailable (${(err && err.code) || 'error'})`);
    }
    // P-52 revised: another reader is taking the machine's pulse right now; wait for its cache, never a second one.
    if (!lock) return noNew('another reader is taking a new one');
  }
  let p;
  try {
    p = pulse();
  } catch (err) {
    if (lock) releasePulseLock(pulseCache, lock);
    const out = noNew('failed');
    out.errors = [{ source: 'pulse', message: String((err && err.message) || err).split('\n')[0] }];
    return out;
  }
  // 3.7.1: the new cache keeps the previous one's history and counters (the last 20 min) for the short window.
  const recent = pulseCache ? historyFor(cacheNow(), p.at) : null;
  if (lock) {
    try {
      writePulseCache(pulseCache, p, recent);
    } finally {
      releasePulseLock(pulseCache, lock);
    }
  }
  return fromPulse(p, pulseCache ? recent : historyNow());
}

/**
 * TRD 100-07: `{swap_used_bytes, mem_free_pct}` of a reading, pulse or cache: swap used as read; free memory from vm_stat
 * (memory.vm_free_pct: free + inactive + speculative over the total on macOS, MemAvailable over MemTotal on Linux).
 */
function memHoldsOf(src) {
  const sw = src && src.swap;
  const m = (src && src.memory) || {};
  const pct = Number.isFinite(m.vm_free_pct) ? m.vm_free_pct : null;
  return { swap_used_bytes: sw && Number.isFinite(sw.used_bytes) ? sw.used_bytes : null, mem_free_pct: pct };
}

/** `{swap_free_bytes, swap_total_bytes}` of a reading, pulse or cache (total - used), null when either is unknown. */
function swapFreeOf(src) {
  const sw = src && src.swap;
  const total = sw && Number.isFinite(sw.total_bytes) ? sw.total_bytes : null;
  const used = sw && Number.isFinite(sw.used_bytes) ? sw.used_bytes : null;
  if (total === null || used === null) return { swap_free_bytes: null, swap_total_bytes: null };
  return { swap_free_bytes: Math.max(0, total - used), swap_total_bytes: total };
}

// TRD 100-01 (P-52 revised): a pulse lock older than this was left by a reader that died mid-pulse (a pulse is two
// commands of at most 1 s each).
const PULSE_LOCK_STALE_MS = 10000;
// 3.7.1: `recent` is the swap counters of the pulses of the last 20 min ({at, swapouts_bytes, used_bytes}; no session).
const PULSE_CACHE_KEYS = Object.freeze(['schema', 'at', 'took_ms', 'memory', 'swap', 'cpu', 'errors', 'recent']);

/** The shared pulse cache, or null when it is missing or does not parse into a pulse with a readable `at`. */
function readPulseCache({ file, fs = nodeFs }) {
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return c && typeof c === 'object' && c.schema === 1 && Number.isFinite(Date.parse(c.at)) ? c : null;
  } catch {
    return null;
  }
}

/**
 * Take the pulse lock with an O_EXCL create; a lock over PULSE_LOCK_STALE_MS old (by the injected clock) is removed
 * and taken once. Returns the token written into it (so only its taker removes it), or null when another reader
 * holds it. Throws on any error other than EEXIST (the caller takes no pulse then).
 */
function takePulseLock({ lockFile, fs = nodeFs }, nowMs) {
  const token = `${process.pid} ${nowMs} ${Math.random().toString(36).slice(2, 10)}\n`;
  const tryTake = () => {
    let fd;
    try {
      fd = fs.openSync(lockFile, 'wx');
    } catch (err) {
      if (err && err.code === 'EEXIST') return false;
      throw err;
    }
    try {
      fs.writeSync(fd, token);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  };
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  if (tryTake()) return token;
  let mtime;
  try {
    mtime = fs.statSync(lockFile).mtimeMs;
  } catch {
    return tryTake() ? token : null; // released between our open and the stat
  }
  if (nowMs - mtime <= PULSE_LOCK_STALE_MS) return null;
  try {
    fs.unlinkSync(lockFile);
  } catch {
    // Another reader took it over first; the retry below loses to it.
  }
  return tryTake() ? token : null;
}

/** Remove the pulse lock only while it still holds our token: a lock another reader took over is never removed. */
function releasePulseLock({ lockFile, fs = nodeFs }, token) {
  try {
    if (fs.readFileSync(lockFile, 'utf-8') === token) fs.unlinkSync(lockFile);
  } catch {
    // Gone already, or unreadable: a lock left behind goes stale in PULSE_LOCK_STALE_MS.
  }
}

/** Write the pulse as the shared cache, atomically (`pulse.json.<pid>.tmp`, then rename): no session, job or pid. */
function writePulseCache({ file, fs = nodeFs }, p, recent = []) {
  const body = {};
  for (const k of PULSE_CACHE_KEYS) body[k] = k === 'schema' ? 1 : k === 'recent' ? (Array.isArray(recent) ? recent : []) : p[k] === undefined ? null : p[k];
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(body) + '\n');
    fs.renameSync(tmp, file);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // nothing to clean up
    }
  }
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
  jobSignals,
  machineSignals,
  PULSE_LOCK_STALE_MS,
  readLiveSlots,
  // TRD 100-04: `resources limits` sizes free swap from the reading it used, as the runner does.
  swapFreeOf,
  // TRD 100-07: and the memory holds.
  memHoldsOf,
  // 3.7.1: the short swap window; `resources limits` reads pulse.json's history without writing it.
  SHORT_WINDOW_MS,
  SHORT_MAX_MS,
  recentSwap,
  cacheHistory,
  readPulseCache,
};
