'use strict';

/**
 * The backpressure signals (TRD 98-01): evaluate (four signals and their plain-words texts), machineSignals (the
 * capacity check's reading when at most 120 s old, else a pulse) and readLiveSlots (the queue and the slot holders
 * from their files). Fake readings, fake pulse seams and temp homes only: nothing reads the real machine.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');

const realExecGuard = fx.forbidRealExec();

const bp = require('./backpressure.cjs');
const probe = require('./probe.cjs');
const { RESOURCE_DEFAULTS, resourcePaths } = require('./paths.cjs');

const GIB = fx.GIB;

function config(over = {}) {
  return { ...RESOURCE_DEFAULTS, ...over };
}

/** The evaluate input of case 1 (every signal clear), with `over` replacing any field. */
function inputs(over = {}) {
  return {
    queue: { heavy: 2, light: 0 },
    held: { heavy: 2, light: 0 },
    heavySlots: 2,
    pressure: 'normal',
    swap: { rate: 0, minutes: 62, ignoredWhy: null },
    load1: 3.18,
    cpus: 10,
    config: config(),
    ...over,
  };
}

// ─── Task 2: evaluate ───

test('98-01 1. all clear: every signal ok, the text names the four signals and the light queue in order', () => {
  const ev = bp.evaluate(inputs());
  assert.equal(ev.clear, true);
  assert.deepEqual(ev.failed, []);
  assert.equal(ev.failed_text, '');
  assert.equal(
    ev.text,
    'heavy queue 2 waiting for 2 slot(s) (2 held); memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)',
  );
  assert.deepEqual(
    ev.signals.map((s) => [s.id, s.ok, s.unknown]),
    [
      ['heavy_queue', true, false],
      ['memory_pressure', true, false],
      ['swap', true, false],
      ['load', true, false],
    ],
  );
  assert.deepEqual(ev.light, { waiting: 0, text: 'light queue 0 waiting (not a signal)' });
});

test('98-01 2. backlog: 3 heavy waiting for 2 slots fails heavy_queue alone, more than the slots', () => {
  const ev = bp.evaluate(inputs({ queue: { heavy: 3, light: 0 } }));
  assert.equal(ev.clear, false);
  assert.deepEqual(ev.failed, ['heavy_queue']);
  assert.equal(ev.failed_text, 'heavy queue 3 waiting for 2 slot(s) (2 held), more than the slots');
  assert.deepEqual(
    { ...ev.signals[0], text: undefined },
    { id: 'heavy_queue', ok: false, unknown: false, text: undefined, waiting: 3, slots: 2, held: 2 },
  );
  assert.ok(ev.text.startsWith('heavy queue 3 waiting for 2 slot(s) (2 held), more than the slots; memory pressure normal; '), ev.text);
});

test('98-01 3. edge: 2 waiting for 2 slots is clear, an empty queue is clear, 2 waiting for 1 slot fails; unknown slots never fail', () => {
  assert.equal(bp.evaluate(inputs({ queue: { heavy: 2, light: 0 }, heavySlots: 2 })).clear, true);
  const empty = bp.evaluate(inputs({ queue: { heavy: 0, light: 0 }, held: { heavy: 0, light: 0 } }));
  assert.equal(empty.clear, true);
  assert.equal(empty.signals[0].text, 'heavy queue 0 waiting for 2 slot(s) (0 held)');
  const one = bp.evaluate(inputs({ queue: { heavy: 2, light: 0 }, heavySlots: 1, held: { heavy: 1, light: 0 } }));
  assert.deepEqual(one.failed, ['heavy_queue']);
  assert.equal(one.failed_text, 'heavy queue 2 waiting for 1 slot(s) (1 held), more than the slots');
  // P-42: a signal that cannot be judged is clear and named as unknown (the gate always passes a number).
  const unknown = bp.evaluate(inputs({ queue: { heavy: 5, light: 0 }, heavySlots: null }));
  assert.equal(unknown.clear, true);
  assert.deepEqual([unknown.signals[0].ok, unknown.signals[0].unknown], [true, true]);
  assert.equal(unknown.signals[0].text, 'heavy queue 5 waiting (slots unknown)');
});

test('98-01 4. memory: critical fails, warn is clear (not critical), null is clear and unknown', () => {
  const critical = bp.evaluate(inputs({ pressure: 'critical' }));
  assert.deepEqual(critical.failed, ['memory_pressure']);
  assert.equal(critical.failed_text, 'memory pressure critical');
  const warn = bp.evaluate(inputs({ pressure: 'warn' }));
  assert.equal(warn.clear, true);
  assert.equal(warn.signals[1].text, 'memory pressure warn (not critical)');
  assert.equal(warn.signals[1].unknown, false);
  const none = bp.evaluate(inputs({ pressure: null }));
  assert.equal(none.clear, true);
  assert.deepEqual(
    { ...none.signals[1] },
    { id: 'memory_pressure', ok: true, unknown: true, text: 'memory pressure unknown', pressure: null },
  );
  assert.equal(bp.evaluate(inputs({ pressure: undefined })).signals[1].text, 'memory pressure unknown');
});

test('98-01 5. swap: 2.1 GiB/h fails, exactly 1.0 fails, 0.4 is clear, a limit of 3 clears 2.1; rate null is clear and unknown', () => {
  const swap = (rate, minutes = 60, ignoredWhy = null) => ({ rate, minutes, ignoredWhy });
  const fast = bp.evaluate(inputs({ swap: swap(2.1 * GIB) }));
  assert.deepEqual(fast.failed, ['swap']);
  assert.equal(fast.failed_text, 'swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h)');
  assert.deepEqual(
    { ...fast.signals[2], text: undefined },
    { id: 'swap', ok: false, unknown: false, text: undefined, rate: 2.1 * GIB, minutes: 60, limit_gib_per_hour: 1 },
  );
  assert.deepEqual(bp.evaluate(inputs({ swap: swap(1.0 * GIB) })).failed, ['swap']);
  const slow = bp.evaluate(inputs({ swap: swap(0.4 * GIB) }));
  assert.equal(slow.clear, true);
  assert.equal(slow.signals[2].text, 'swap written out at 0.4 GiB/h over 60m, under 1 GiB/h');
  const roomy = bp.evaluate(inputs({ swap: swap(2.1 * GIB), config: config({ swap_growth_gib_per_hour: 3 }) }));
  assert.equal(roomy.clear, true);
  assert.equal(roomy.signals[2].text, 'swap written out at 2.1 GiB/h over 60m, under 3 GiB/h');
  const none = bp.evaluate(inputs({ swap: swap(null, null, 'no reading 10 min to 3 h old') }));
  assert.equal(none.clear, true);
  assert.deepEqual([none.signals[2].ok, none.signals[2].unknown], [true, true]);
  assert.equal(none.signals[2].text, 'swap rate unknown (no reading 10 min to 3 h old)');
  assert.equal(bp.evaluate(inputs({ swap: null })).signals[2].text, 'swap rate unknown');
});

test('98-01 6. load: 10.00 on 10 cpus fails, 9.99 is clear; load1 null or cpus null is clear and unknown', () => {
  const full = bp.evaluate(inputs({ load1: 10 }));
  assert.deepEqual(full.failed, ['load']);
  assert.equal(full.failed_text, 'load1 10.00 at or above 10 cpus');
  assert.deepEqual({ ...full.signals[3], text: undefined }, { id: 'load', ok: false, unknown: false, text: undefined, load1: 10, cpus: 10 });
  const under = bp.evaluate(inputs({ load1: 9.99 }));
  assert.equal(under.clear, true);
  assert.equal(under.signals[3].text, 'load1 9.99 under 10 cpus');
  for (const over of [{ load1: null }, { cpus: null }]) {
    const ev = bp.evaluate(inputs(over));
    assert.equal(ev.clear, true, JSON.stringify(over));
    assert.deepEqual([ev.signals[3].ok, ev.signals[3].unknown, ev.signals[3].text], [true, true, 'load1 unknown']);
  }
});

test('98-01 7. several at once: backlog, critical and load fail in signal order and failed_text joins the three', () => {
  const ev = bp.evaluate(inputs({ queue: { heavy: 4, light: 0 }, pressure: 'critical', load1: 14.5 }));
  assert.equal(ev.clear, false);
  assert.deepEqual(ev.failed, ['heavy_queue', 'memory_pressure', 'load']);
  assert.equal(
    ev.failed_text,
    'heavy queue 4 waiting for 2 slot(s) (2 held), more than the slots; memory pressure critical; load1 14.50 at or above 10 cpus',
  );
  assert.equal(
    ev.text,
    'heavy queue 4 waiting for 2 slot(s) (2 held), more than the slots; memory pressure critical; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; load1 14.50 at or above 10 cpus; light queue 0 waiting (not a signal)',
  );
});

test('98-01 8. light never fails: 9 light waiting is clear and the text ends with the light queue', () => {
  const ev = bp.evaluate(inputs({ queue: { heavy: 0, light: 9 } }));
  assert.equal(ev.clear, true);
  assert.deepEqual(ev.light, { waiting: 9, text: 'light queue 9 waiting (not a signal)' });
  assert.ok(ev.text.endsWith('; light queue 9 waiting (not a signal)'), ev.text);
  assert.equal(ev.signals.length, 4, 'the light queue is not a signal');
});

// ─── Task 2: machineSignals (pulse = a function over fx.pulseSeams) ───

const NOW = Date.parse('2026-12-30T12:00:00.000Z');

/** HH:MM in local time, as gate-agents.js and machineSignals print it. */
function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A pulse function over `fx.pulseSeams(opts)`; `pulse.seams.calls` records each command it ran. */
function pulseOver(opts = {}) {
  const seams = fx.pulseSeams(opts);
  const pulse = () => probe.readPulse(seams);
  pulse.seams = seams;
  return pulse;
}

test('98-01 9. a reading 40 s old: source record, no pulse, pressure and load from the reading, swap from the record', () => {
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 40, pressure: 'warn', load1: 3.18, swapRateGibH: 2.1, windowMinutes: 60 });
  const pulse = pulseOver();
  const sig = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse });
  assert.deepEqual(pulse.seams.calls, []);
  assert.deepEqual(sig, {
    source: 'record',
    at: '2026-12-30T11:59:20.000Z',
    age_ms: 40000,
    took_ms: 0,
    why: null,
    pressure: 'warn',
    load1: 3.18,
    cpus: 10,
    swap: { rate: 2.1 * GIB, minutes: 60, ignoredWhy: null },
    errors: [],
    source_text: `reading at ${hhmm(NOW - 40000)}, 40 s old`,
  });
  // Exactly 120 s is still fresh (and printed `2 min`: under 120 s is seconds); no record rate is unknown.
  const edge = bp.machineSignals({ record: fx.signalsCapacityFile({ now: NOW, ageSec: 120 }), nowMs: NOW, env: {}, config: config(), pulse });
  assert.equal(edge.source, 'record');
  assert.deepEqual(edge.swap, { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' });
  assert.equal(edge.source_text, `reading at ${hhmm(NOW - 120000)}, 2 min old`);
  assert.deepEqual(pulse.seams.calls, []);
});

test('98-01 10. a reading 3 min old: one pulse (sysctl, vm_stat); the record rate under 10 min, the window rate at 30 min', () => {
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 180, pressure: 'warn', load1: 9, swapRateGibH: 2.1, windowMinutes: 60 });
  const pulse = pulseOver({ stepMs: 400, pressure: 4, levelPct: 12, load: [11.5, 9, 7], cpus: 10 });
  const sig = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse });
  assert.deepEqual(
    pulse.seams.calls.map((c) => c.cmd),
    ['sysctl', 'vm_stat'],
  );
  assert.equal(sig.source, 'pulse');
  assert.equal(sig.source_text, 'reading taken now in 800 ms');
  assert.equal(sig.took_ms, 800);
  assert.equal(sig.at, '2026-12-30T12:00:00.000Z');
  assert.equal(sig.why, null);
  assert.deepEqual([sig.pressure, sig.load1, sig.cpus], ['critical', 11.5, 10], 'memory and load from the pulse, not the record');
  assert.deepEqual(sig.swap, { rate: 2.1 * GIB, minutes: 60, ignoredWhy: null }, 'the pulse is under 10 min after the record: its own rate');
  assert.deepEqual(sig.errors, []);

  // 2 GiB (131072 pages of 16384 bytes) more swapped out than the record 30 min before: 4.0 GiB/h over 30m.
  const older = fx.signalsCapacityFile({ now: NOW, ageSec: 1800, swapoutsBytes: 190146830 * 16384, swapRateGibH: 2.1, windowMinutes: 60 });
  const win = bp.machineSignals({ record: older, nowMs: NOW, env: {}, config: config(), pulse: pulseOver() });
  assert.equal(win.source, 'pulse');
  assert.deepEqual(win.swap, { rate: 4 * GIB, minutes: 30, ignoredWhy: null });
  assert.equal(
    bp.evaluate({ ...inputs(), swap: win.swap }).signals[2].text,
    'swap written out at 4.0 GiB/h over 30m (limit 1 GiB/h)',
  );
});

test('98-01 11. AOFORGE_RESOURCES_NO_REFRESH=1: a 3 min old record is used as it is, no record is no reading; zero calls', () => {
  const off = { AOFORGE_RESOURCES_NO_REFRESH: '1' };
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 180, pressure: 'critical', load1: 4 });
  const pulse = pulseOver();
  const sig = bp.machineSignals({ record, nowMs: NOW, env: off, config: config(), pulse });
  assert.deepEqual(pulse.seams.calls, []);
  assert.equal(sig.source, 'record');
  assert.equal(sig.why, 'off');
  assert.equal(sig.age_ms, 180000);
  assert.deepEqual([sig.pressure, sig.load1, sig.cpus], ['critical', 4, 10]);
  assert.equal(sig.source_text, `reading at ${hhmm(NOW - 180000)}, 3 min old (no new reading: off)`);

  const none = bp.machineSignals({ record: null, nowMs: NOW, env: off, config: config(), pulse });
  assert.deepEqual(pulse.seams.calls, []);
  assert.deepEqual(none, {
    source: 'none',
    at: null,
    age_ms: null,
    took_ms: 0,
    why: 'off',
    pressure: null,
    load1: null,
    cpus: null,
    swap: { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' },
    errors: [],
    source_text: 'no reading (off)',
  });
  const ev = bp.evaluate({ ...inputs(), pressure: none.pressure, swap: none.swap, load1: none.load1, cpus: none.cpus });
  assert.equal(ev.clear, true);
  assert.deepEqual(
    ev.signals.slice(1).map((s) => [s.id, s.unknown, s.text]),
    [
      ['memory_pressure', true, 'memory pressure unknown'],
      ['swap', true, 'swap rate unknown (no reading 10 min to 3 h old)'],
      ['load', true, 'load1 unknown'],
    ],
  );
  // Only the exact value '1' switches the pulse off.
  bp.machineSignals({ record, nowMs: NOW, env: { AOFORGE_RESOURCES_NO_REFRESH: 'true' }, config: config(), pulse });
  assert.equal(pulse.seams.calls.length, 2);
});

test('98-01 12. failure: a timed-out sysctl leaves pressure and load unknown; a throwing pulse keeps the record; a 3.4.0 record takes a pulse', () => {
  const older = fx.signalsCapacityFile({ now: NOW, ageSec: 1800, swapoutsBytes: 190146830 * 16384 });
  const slow = bp.machineSignals({ record: older, nowMs: NOW, env: {}, config: config(), pulse: pulseOver({ sysctl: 'timeout' }) });
  assert.equal(slow.source, 'pulse');
  assert.deepEqual([slow.pressure, slow.load1], [null, null]);
  assert.deepEqual(slow.swap, { rate: 4 * GIB, minutes: 30, ignoredWhy: null }, 'swap still from vm_stat');
  assert.deepEqual(slow.errors, [{ source: 'sysctl', message: 'sysctl timed out after 1000 ms' }]);
  const ev = bp.evaluate({ ...inputs(), pressure: slow.pressure, swap: slow.swap, load1: slow.load1, cpus: slow.cpus });
  assert.deepEqual(ev.failed, ['swap']);
  assert.deepEqual([ev.signals[1].text, ev.signals[3].text], ['memory pressure unknown', 'load1 unknown']);

  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 180, load1: 5 });
  const boom = () => {
    throw new Error('pulse blew up');
  };
  const failed = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: boom });
  assert.equal(failed.source, 'record');
  assert.equal(failed.why, 'failed');
  assert.equal(failed.load1, 5);
  assert.equal(failed.source_text, `reading at ${hhmm(NOW - 180000)}, 3 min old (no new reading: failed)`);
  const nothing = bp.machineSignals({ record: null, nowMs: NOW, env: {}, config: config(), pulse: boom });
  assert.deepEqual([nothing.source, nothing.why, nothing.source_text], ['none', 'failed', 'no reading (failed)']);

  // The 3.4.0 capacityFile() has no reading: a pulse is taken, whatever its checked_at.
  const legacy = pulseOver();
  const old = bp.machineSignals({ record: fx.capacityFile(), nowMs: NOW, env: {}, config: config(), pulse: legacy });
  assert.equal(old.source, 'pulse');
  assert.deepEqual(legacy.seams.calls.map((c) => c.cmd), ['sysctl', 'vm_stat']);
  assert.deepEqual(old.swap, { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' });
  assert.equal(old.source_text, 'reading taken now in 0 ms');
});

// ─── Task 3: readLiveSlots ───

/** Every file under `dir` with its bytes, sorted by path. */
function snapshot(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push([p, fs.readFileSync(p).toString('base64')]);
    }
  };
  walk(dir);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

test('98-01 16. isolation: several sessions\' waiters and holders count machine-wide, dead ones not at all; files only, nothing written', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const A = fx.SESSION_A.id;
  const B = fx.SESSION_B.id;
  const C = fx.SESSION_C.id;
  fx.writeWaiters(h.stateDir, 'heavy', [
    { pid: 7001, session_id: A },
    { pid: 7002, session_id: B },
    { pid: 7003, session_id: B },
    { pid: 7004, session_id: C },
  ]);
  fx.writeWaiters(h.stateDir, 'light', [{ pid: 7201, session_id: B }]);
  fx.writeHolders(h, 'heavy', [
    { pid: 7101, session_id: A },
    { pid: 7102, session_id: B },
    { pid: 7103, session_id: B },
  ]);
  const isAlive = fx.aliveOnly([7001, 7002, 7003, 7101, 7102, 7201]);
  const paths = resourcePaths({ home: h.home, env: {} });
  const before = snapshot(h.home);
  const live = bp.readLiveSlots({ paths, fs, isAlive });
  assert.deepEqual(live, {
    queue: { heavy: 3, light: 1 },
    held: { heavy: 2, light: 0 },
    waiting_by_session: { heavy: { [A]: 1, [B]: 2 }, light: { [B]: 1 } },
  });
  assert.deepEqual(snapshot(h.home), before, 'every file byte-identical and none added');

  const saved = process.env.CLAUDE_CODE_SESSION_ID;
  t.after(() => {
    if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = saved;
  });
  for (const id of [A, B]) {
    process.env.CLAUDE_CODE_SESSION_ID = id;
    assert.deepEqual(bp.readLiveSlots({ paths, fs, isAlive }), live, `the same as seen from ${id}`);
  }
});

test('98-01 17. edge: a home with no queue or slot dirs gives zeros and creates nothing', (t) => {
  const home = fs.mkdtempSync(path.join(fx.tmpBase(), 'aof-res-empty-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const live = bp.readLiveSlots({ paths: resourcePaths({ home, env: {} }), fs, isAlive: fx.aliveOnly([]) });
  assert.deepEqual(live, { queue: { heavy: 0, light: 0 }, held: { heavy: 0, light: 0 }, waiting_by_session: { heavy: {}, light: {} } });
  assert.deepEqual(fs.readdirSync(home), []);
});

// ─── TRD 100-01 Task 2: jobSignals (the four job signals) and the shared pulse cache ───

/** The jobSignals input of case 1 (every signal clear), with `over` replacing any field. */
function jobInputs(over = {}) {
  return {
    pressure: 'normal',
    swap: { rate: 0, minutes: 62, ignoredWhy: null },
    swap_free_bytes: 6 * GIB,
    swap_total_bytes: 8 * GIB,
    load1: 3.18,
    cpus: 10,
    config: config(),
    source_text: 'reading taken now in 0 ms',
    ...over,
  };
}

const swapAt = (gibH, minutes = 60) => ({ rate: gibH * GIB, minutes, ignoredWhy: null });

test('100-01 1. jobSignals all clear: four signals in order, the exact text, the source passed through; the fixture types the same', () => {
  const js = bp.jobSignals(jobInputs());
  assert.equal(js.clear, true);
  assert.deepEqual(js.failed, []);
  assert.equal(js.failed_text, '');
  assert.equal(js.source_text, 'reading taken now in 0 ms');
  assert.equal(
    js.text,
    'memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; free swap 6.0 GiB, at or over the 3 GiB floor; load1 3.18 under 10 cpus',
  );
  assert.deepEqual(
    js.signals.map((s) => [s.id, s.ok, s.unknown]),
    [
      ['memory_pressure', true, false],
      ['swap', true, false],
      ['swap_free', true, false],
      ['load', true, false],
    ],
  );
  assert.deepEqual(js.signals[2], { id: 'swap_free', ok: true, unknown: false, text: 'free swap 6.0 GiB, at or over the 3 GiB floor', free_bytes: 6 * GIB, total_bytes: 8 * GIB, floor_gib: 3 });
  assert.equal('light' in js, false, 'no light queue: jobs never read the queue');
  assert.deepEqual(js, fx.machineSequence([{ load1: 3.18 }])({ signals: true }).signals, 'the fixture literals agree with jobSignals');
});

test('100-01 2. jobSignals: load 10.00 on 10 fails, 9.99 is clear; swap 2.1 GiB/h fails; critical fails, warn is clear; all unknown is clear', () => {
  const full = bp.jobSignals(jobInputs({ load1: 10 }));
  assert.deepEqual(full.failed, ['load']);
  assert.equal(full.failed_text, 'load1 10.00 at or above 10 cpus');
  assert.equal(bp.jobSignals(jobInputs({ load1: 9.99 })).clear, true);
  const swapping = bp.jobSignals(jobInputs({ swap: swapAt(2.1) }));
  assert.deepEqual(swapping.failed, ['swap'], '6 GiB free is over the floor: swap alone');
  assert.equal(swapping.failed_text, 'swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h)');
  const critical = bp.jobSignals(jobInputs({ pressure: 'critical' }));
  assert.deepEqual(critical.failed, ['memory_pressure']);
  assert.equal(critical.failed_text, 'memory pressure critical');
  const warn = bp.jobSignals(jobInputs({ pressure: 'warn' }));
  assert.equal(warn.clear, true);
  assert.equal(warn.signals[0].text, 'memory pressure warn (not critical)');
  const unknown = bp.jobSignals(
    jobInputs({ pressure: null, swap: { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' }, swap_free_bytes: null, swap_total_bytes: null, load1: null, cpus: null }),
  );
  assert.equal(unknown.clear, true);
  assert.deepEqual(unknown.signals.map((s) => s.unknown), [true, true, true, true]);
  assert.equal(unknown.text, 'memory pressure unknown; swap rate unknown (no reading 10 min to 3 h old); free swap unknown; load1 unknown');
  assert.equal(bp.jobSignals({ config: config() }).clear, true, 'no input at all is unknown and clear');
});

test('100-01 3. Mark\'s option 1: under the free-swap floor fails only with swap written out; exactly the floor, no swap configured and floor 0 are clear', () => {
  const free = 1.6 * GIB;
  const total = 14 * GIB;
  const notWriting = bp.jobSignals(jobInputs({ swap_free_bytes: free, swap_total_bytes: total, swap: swapAt(0.2) }));
  assert.equal(notWriting.clear, true);
  assert.equal(notWriting.signals[2].text, 'free swap 1.6 GiB under the 3 GiB floor, swap not being written out');
  assert.equal(notWriting.signals[2].unknown, false);
  const rateUnknown = bp.jobSignals(jobInputs({ swap_free_bytes: free, swap_total_bytes: total, swap: { rate: null, minutes: null, ignoredWhy: 'no reading 10 min to 3 h old' } }));
  assert.equal(rateUnknown.clear, true);
  assert.equal(rateUnknown.signals[2].text, 'free swap 1.6 GiB under the 3 GiB floor, swap rate unknown');
  const writing = bp.jobSignals(jobInputs({ swap_free_bytes: free, swap_total_bytes: total, swap: swapAt(2.1) }));
  assert.deepEqual(writing.failed, ['swap', 'swap_free']);
  assert.equal(writing.signals[2].text, 'free swap 1.6 GiB under the 3 GiB floor and swap is being written out');
  assert.equal(
    writing.failed_text,
    'swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h); free swap 1.6 GiB under the 3 GiB floor and swap is being written out',
  );
  const atFloor = bp.jobSignals(jobInputs({ swap_free_bytes: 3 * GIB, swap_total_bytes: total, swap: swapAt(2.1) }));
  assert.deepEqual(atFloor.failed, ['swap'], 'exactly 3.0 GiB is at the floor');
  assert.equal(atFloor.signals[2].text, 'free swap 3.0 GiB, at or over the 3 GiB floor');
  const noSwap = bp.jobSignals(jobInputs({ swap_free_bytes: 0, swap_total_bytes: 0, swap: swapAt(2.1) }));
  assert.equal(noSwap.signals[2].ok, true);
  assert.equal(noSwap.signals[2].text, 'no swap configured (free swap ignored)');
  const off = bp.jobSignals(jobInputs({ swap_free_bytes: free, swap_total_bytes: total, swap: swapAt(2.1), config: config({ swap_free_floor_gib: 0 }) }));
  assert.deepEqual(off.failed, ['swap']);
  assert.equal(off.signals[2].text, 'free swap floor off');
  const loose = bp.jobSignals(jobInputs({ swap_free_bytes: free, swap_total_bytes: total, swap: swapAt(2.1), config: config({ swap_free_floor_gib: 1 }) }));
  assert.equal(loose.signals[2].text, 'free swap 1.6 GiB, at or over the 1 GiB floor', 'the floor as configured');
});

/** A signals record whose reading has `total` and `used` swap bytes. */
function swapRecord({ ageSec = 40, total, used }) {
  const r = fx.signalsCapacityFile({ now: NOW, ageSec });
  r.reading.swap = { ...r.reading.swap, total_bytes: total, used_bytes: used };
  return r;
}

function pulseCacheOf(h) {
  const p = resourcePaths({ home: h.home, env: {} });
  return { file: p.pulseFile, lockFile: p.pulseLockFile, fs };
}

test('100-01 4. evaluate is unchanged; machineSignals with a pulseCache returns free and total swap; without one its result is the 98-01 shape', (t) => {
  const ev = bp.evaluate(inputs());
  assert.equal(
    ev.text,
    'heavy queue 2 waiting for 2 slot(s) (2 held); memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)',
  );
  assert.equal(ev.signals.some((s) => s.id === 'swap_free'), false, 'the agent gate never sees free swap');
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const used = Math.round(12.4 * GIB);
  const record = swapRecord({ total: 14 * GIB, used });
  const withCache = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: pulseOver(), pulseCache: pulseCacheOf(h) });
  assert.equal(withCache.source, 'record');
  assert.equal(withCache.swap_free_bytes, 14 * GIB - used);
  assert.equal(withCache.swap_total_bytes, 14 * GIB);
  assert.equal(bp.jobSignals({ ...withCache, config: config() }).signals[2].text, 'free swap 1.6 GiB under the 3 GiB floor, swap rate unknown');
  const without = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: pulseOver() });
  assert.equal('swap_free_bytes' in without, false);
  assert.equal('swap_total_bytes' in without, false);
  // A reading with no swap numbers gives null, never NaN.
  const noSwap = fx.signalsCapacityFile({ now: NOW, ageSec: 40 });
  noSwap.reading.swap = null;
  const n = bp.machineSignals({ record: noSwap, nowMs: NOW, env: {}, config: config(), pulse: pulseOver(), pulseCache: pulseCacheOf(h) });
  assert.deepEqual([n.swap_free_bytes, n.swap_total_bytes], [null, null]);
  assert.deepEqual(fs.readdirSync(h.stateDir).filter((f) => f.startsWith('pulse')), [], 'a fresh record takes no pulse and writes no cache');
});

test('100-01 5. the cache: a 40 s old pulse.json answers with no pulse; at 130 s old one pulse rewrites it atomically and removes the lock', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 1800 });
  const file = fx.pulseCacheFile(h, { now: NOW, ageSec: 40, load1: 4.5 });
  const pulse = pulseOver({ load: [11, 9, 7] });
  const cached = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse, pulseCache: pulseCacheOf(h) });
  assert.deepEqual(pulse.seams.calls, [], 'no pulse');
  assert.equal(cached.source, 'cache');
  assert.equal(cached.source_text, `pulse at ${hhmm(NOW - 40000)}, 40 s old (shared)`);
  assert.equal(cached.age_ms, 40000);
  assert.deepEqual([cached.pressure, cached.load1, cached.cpus], ['normal', 4.5, 10]);
  assert.deepEqual(cached.swap, { rate: 0, minutes: 29, ignoredWhy: null }, 'the cache (40 s old) against the record 30 min old: 29m');
  assert.equal(cached.swap_free_bytes, 13958643712 - 2048 * fx.MIB);

  fx.pulseCacheFile(h, { now: NOW, ageSec: 130 });
  const fresh = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse, pulseCache: pulseCacheOf(h) });
  assert.deepEqual(pulse.seams.calls.map((c) => c.cmd), ['sysctl', 'vm_stat'], 'one pulse');
  assert.equal(fresh.source, 'pulse');
  assert.equal(fresh.load1, 11);
  const written = JSON.parse(fs.readFileSync(file, 'utf-8'));
  // 3.7.1 (named change): the cache also keeps `recent`, the swap counters of the pulses before it (no session in it).
  assert.deepEqual(Object.keys(written), ['schema', 'at', 'took_ms', 'memory', 'swap', 'cpu', 'errors', 'recent']);
  assert.equal(written.at, new Date(NOW).toISOString());
  assert.equal(written.cpu.load1, 11);
  assert.deepEqual(fs.readdirSync(h.stateDir).filter((f) => f.startsWith('pulse')), ['pulse.json'], 'no .tmp and no lock left');
  // A cache that does not parse is no cache.
  fs.writeFileSync(file, '{ not json');
  const broken = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: pulseOver(), pulseCache: pulseCacheOf(h) });
  assert.equal(broken.source, 'pulse');
});

test('100-01 6. a lost lock: a fresh pulse.lock takes no pulse (the record with its age, or none); a lock 11 s old is taken over', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const pc = pulseCacheOf(h);
  fs.writeFileSync(pc.lockFile, '7002 another reader\n');
  fs.utimesSync(pc.lockFile, (NOW - 3000) / 1000, (NOW - 3000) / 1000);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 180, load1: 6 });
  const pulse = pulseOver();
  const lost = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse, pulseCache: pc });
  assert.deepEqual(pulse.seams.calls, []);
  assert.equal(lost.source, 'record');
  assert.equal(lost.load1, 6);
  assert.equal(lost.source_text, `reading at ${hhmm(NOW - 180000)}, 3 min old (no new reading: another reader is taking a new one)`);
  const none = bp.machineSignals({ record: null, nowMs: NOW, env: {}, config: config(), pulse, pulseCache: pc });
  assert.deepEqual(pulse.seams.calls, []);
  assert.equal(none.source_text, 'no reading (another reader is taking a new one)');
  const js = bp.jobSignals({ ...none, config: config() });
  assert.equal(js.clear, true);
  assert.deepEqual(js.signals.map((s) => s.unknown), [true, true, true, true]);
  assert.equal(fs.readFileSync(pc.lockFile, 'utf-8'), '7002 another reader\n', 'the other reader\'s lock is left alone');

  fs.utimesSync(pc.lockFile, (NOW - 11000) / 1000, (NOW - 11000) / 1000);
  const taken = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse, pulseCache: pc });
  assert.equal(taken.source, 'pulse');
  assert.deepEqual(pulse.seams.calls.map((c) => c.cmd), ['sysctl', 'vm_stat']);
  assert.equal(fs.existsSync(pc.lockFile), false, 'the stale lock was taken over and removed');
  assert.equal(fs.existsSync(pc.file), true);
});

test('100-01 7. bounded: four waiters every 2 s and two heartbeats every 60 s over 300 s take three pulses (t 0, 122, 244)', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 1800 });
  let clockMs = NOW;
  const pulses = [];
  const pulse = () => {
    pulses.push(clockMs);
    return probe.readPulse({ ...fx.pulseSeams(), now: () => clockMs });
  };
  let reads = 0;
  for (let s = 0; s <= 300; s += 2) {
    clockMs = NOW + s * 1000;
    const callers = s % 60 === 0 ? 6 : 4;
    for (let i = 0; i < callers; i++) {
      bp.machineSignals({ record, nowMs: clockMs, env: {}, config: config(), pulse, pulseCache: pulseCacheOf(h) });
      reads += 1;
    }
  }
  assert.equal(reads, 151 * 4 + 6 * 2);
  assert.deepEqual(pulses.map((ms) => (ms - NOW) / 1000), [0, 122, 244]);
});

test('100-01 8. isolation: A\'s and B\'s waiters read the same cache and get the same signals; the cache names neither; A never deletes B\'s lock', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 1800 });
  const envA = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id, CLAUDE_PID: String(fx.SESSION_A.claudePid) };
  const envB = { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id, CLAUDE_PID: String(fx.SESSION_B.claudePid) };
  const pulseA = pulseOver({ load: [12, 9, 7] });
  const a = bp.machineSignals({ record, nowMs: NOW, env: envA, config: config(), pulse: pulseA, pulseCache: pulseCacheOf(h) });
  const pulseB = pulseOver();
  const b = bp.machineSignals({ record, nowMs: NOW + 2000, env: envB, config: config(), pulse: pulseB, pulseCache: pulseCacheOf(h) });
  assert.deepEqual(pulseB.seams.calls, [], 'B used A\'s pulse');
  assert.equal(a.source, 'pulse');
  assert.equal(b.source, 'cache');
  assert.deepEqual(bp.jobSignals({ ...b, config: config() }).failed, bp.jobSignals({ ...a, config: config() }).failed);
  assert.deepEqual([b.load1, b.pressure, b.swap_free_bytes], [a.load1, a.pressure, a.swap_free_bytes]);
  const text = fs.readFileSync(resourcePaths({ home: h.home, env: {} }).pulseFile, 'utf-8');
  for (const s of [fx.SESSION_A.id, fx.SESSION_B.id, fx.SESSION_A.id.slice(0, 8), fx.SESSION_B.id.slice(0, 8), 'label', 'session', 'pid']) {
    assert.ok(!text.includes(s), `pulse.json names ${s}`);
  }

  // B holds the lock while the cache is stale: A takes no pulse and leaves B's lock byte-identical.
  const pc = pulseCacheOf(h);
  fx.pulseCacheFile(h, { now: NOW, ageSec: 300 });
  fs.writeFileSync(pc.lockFile, `${fx.SESSION_B.claudePid} b-token\n`);
  fs.utimesSync(pc.lockFile, NOW / 1000, NOW / 1000);
  const before = fs.readFileSync(pc.lockFile);
  const lostA = bp.machineSignals({ record, nowMs: NOW + 1000, env: envA, config: config(), pulse: pulseOver(), pulseCache: pc });
  assert.equal(lostA.why, 'another reader is taking a new one');
  assert.ok(fs.readFileSync(pc.lockFile).equals(before), 'B\'s lock is untouched');
});

// Keep this case last (TRD 98-01 case 18, the 95-02 convention).
// ─── TRD 100-07: the two memory holds ───

test('100-07 13. jobSignals holds: swap used 10.4 GiB fails, 9.9 is clear; free memory 14% fails, 20% is clear; unknown is clear; 0 turns each off; no holds: the four signals', () => {
  const js = (holds, cfg = {}) => bp.jobSignals(jobInputs({ holds, config: config(cfg) }));
  const both = js({ swap_used_bytes: 10.4 * GIB, mem_free_pct: 14 });
  assert.deepEqual(both.signals.map((x) => x.id), ['memory_pressure', 'swap', 'swap_free', 'swap_used', 'mem_free', 'load']);
  assert.deepEqual(both.failed, ['swap_used', 'mem_free']);
  assert.equal(both.failed_text, 'swap used 10.4 GiB > 10; free memory 14% < 20%');
  assert.deepEqual(both, { ...fx.stateSignals({ load1: 3.18, holds: { swapUsedGib: 10.4, memFreePct: 14 } }), text: both.text }, 'the fixture literals agree');
  const ok = js({ swap_used_bytes: 9.9 * GIB, mem_free_pct: 20 });
  assert.equal(ok.clear, true);
  assert.deepEqual(ok.signals.slice(3, 5).map((x) => x.text), ['swap used 9.9 GiB, at or under the 10 GiB ceiling', 'free memory 20%, at or over the 20% floor']);
  const unknown = js({ swap_used_bytes: null, mem_free_pct: null });
  assert.deepEqual([unknown.clear, unknown.signals[3].text, unknown.signals[4].text, unknown.signals[3].unknown], [true, 'swap used unknown', 'free memory unknown', true]);
  const off = js({ swap_used_bytes: 30 * GIB, mem_free_pct: 1 }, { swap_used_ceiling_gib: 0, mem_free_floor_pct: 0 });
  assert.deepEqual([off.clear, off.signals[3].text, off.signals[4].text], [true, 'swap used ceiling off', 'free memory floor off']);
  assert.deepEqual(bp.jobSignals(jobInputs()).signals.map((x) => x.id), ['memory_pressure', 'swap', 'swap_free', 'load'], 'no holds: the 100-01 result');
});

test('100-07 14. machineSignals with the pulse cache carries holds from the same source (record, cache, pulse); without the cache there is no holds key', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = require('./paths.cjs').resourcePaths({ home: h.home });
  const NOWX = Date.parse('2026-12-30T12:00:00.000Z');
  const rec = fx.signalsCapacityFile({ now: NOWX, ageSec: 40 });
  rec.reading.swap.used_bytes = Math.round(10.4 * GIB);
  rec.reading.memory.vm_free_pct = 14;
  const cache = { file: paths.pulseFile, lockFile: paths.pulseLockFile, fs };
  const fromRecord = bp.machineSignals({ record: rec, nowMs: NOWX, env: {}, config: config(), pulse: () => { throw new Error('no pulse'); }, pulseCache: cache });
  assert.deepEqual(fromRecord.holds, { swap_used_bytes: Math.round(10.4 * GIB), mem_free_pct: 14 });
  const without = bp.machineSignals({ record: rec, nowMs: NOWX, env: {}, config: config(), pulse: () => { throw new Error('no pulse'); } });
  assert.equal('holds' in without, false, 'the agent gate and resources limits backpressure keep their 98-01 keys');
  const old = fx.signalsCapacityFile({ now: NOWX, ageSec: 600 });
  const pulsed = bp.machineSignals({
    record: old,
    nowMs: NOWX,
    env: {},
    config: config(),
    pulse: () => ({ schema: 1, at: new Date(NOWX).toISOString(), took_ms: 5, platform: 'linux', memory: { total_bytes: 32 * GIB, available_bytes: 4 * GIB, available_pct: 12.5, pressure: 'normal', vm_free_pct: 12.5 }, swap: { total_bytes: 8 * GIB, used_bytes: 3 * GIB }, cpu: { count: 10, load1: 1 }, errors: [] }),
    pulseCache: cache,
  });
  assert.deepEqual(pulsed.holds, { swap_used_bytes: 3 * GIB, mem_free_pct: 12.5 }, 'from the pulse');
  const cached = bp.machineSignals({ record: old, nowMs: NOWX + 1000, env: {}, config: config(), pulse: () => { throw new Error('no second pulse'); }, pulseCache: cache });
  assert.deepEqual([cached.source, cached.holds], ['cache', { swap_used_bytes: 3 * GIB, mem_free_pct: 12.5 }]);
});

// ─── 3.7.1: "swap is being written out" needs recent evidence ───
// Live 12-31 15:01-15:07: vm_stat swapouts flat, pressure normal, load1 falling 6.3 to 3.9 on 10 cpus, yet heavy waiters
// were held on "swap written out at 1.0-1.2 GiB/h over 51-60m" (the hourly check's window) with 1 of 3-4 slots used.

const S0 = 190277902 * 16384;
const BURST = Math.round(1.1 * GIB);
/** The hourly check's reading, 60 min old, before a 1.1 GiB burst; the runner's cache 40 s old (after it). */
function swapScene(t, { recent, swapoutsBytes = S0 + BURST, cfg = { swap_used_ceiling_gib: 3 } } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 3600, swapoutsBytes: S0 });
  fx.swapHistoryCache(h, { now: NOW, ageSec: 40, swapoutsBytes, usedGib: 4, totalGib: 5, recent });
  const c = config(cfg);
  const sig = bp.machineSignals({ record, nowMs: NOW, env: {}, config: c, pulse: pulseOver(), pulseCache: pulseCacheOf(h) });
  return { h, record, c, sig, js: bp.jobSignals({ ...sig, config: c }) };
}

test('3.7.1 swap 1. a burst 40 min ago and a flat last 5 min: the swap signal, the free-swap floor and the swap-used ceiling are clear and say why', (t) => {
  const flat = [600, 360, 240, 120].map((agoSec) => ({ agoSec }));
  const { sig, js } = swapScene(t, { recent: flat });
  assert.equal(sig.source, 'cache');
  assert.equal(sig.swap.minutes, 59);
  assert.deepEqual(sig.swap.recent, { minutes: 6, grew: false, bytes: 0 }, 'the newest reading at least 5 min older: 6 min');
  assert.equal(js.clear, true, js.failed_text);
  const text = (id) => js.signals.find((s) => s.id === id).text;
  assert.equal(text('swap'), 'swap written out earlier (1.1 GiB/h over 59m) but not in the last 6m');
  assert.equal(text('swap_free'), 'free swap 1.0 GiB under the 3 GiB floor, swap not written out in the last 6m');
  assert.equal(text('swap_used'), 'swap used 4.0 GiB > 3, not growing in the last 6m');
});

test('3.7.1 swap 2. still being written out in the last 5 min: held on all three, as today', (t) => {
  const growing = [{ agoSec: 600, swapoutsBytes: S0 + Math.round(0.9 * GIB) }, { agoSec: 360, swapoutsBytes: S0 + GIB }, { agoSec: 120 }];
  const { sig, js } = swapScene(t, { recent: growing });
  assert.deepEqual(sig.swap.recent, { minutes: 6, grew: true, bytes: BURST - GIB });
  assert.deepEqual(js.failed, ['swap', 'swap_free', 'swap_used']);
  assert.equal(
    js.failed_text,
    'swap written out at 1.1 GiB/h over 59m (limit 1 GiB/h); free swap 1.0 GiB under the 3 GiB floor and swap is being written out; swap used 4.0 GiB > 3',
  );
});

test('3.7.1 swap 3. no short-window reading (none 5 to 15 min older, or a pulse.json from before 3.7.1): today\'s behaviour, held', (t) => {
  const today = ['swap', 'swap_free', 'swap_used'];
  for (const [why, recent] of [
    ['only 2 and 4 min older', [{ agoSec: 240 }, { agoSec: 120 }]],
    ['only 20 min older', [{ agoSec: 1200 }]],
    ['no recent key', null],
  ]) {
    const { sig, js } = swapScene(t, { recent });
    assert.equal('recent' in sig.swap, false, why);
    assert.deepEqual(js.failed, today, why);
    assert.equal(js.signals[1].text, 'swap written out at 1.1 GiB/h over 59m (limit 1 GiB/h)', why);
  }
  // A rate under the limit is clear either way, with the 98-01 text.
  const under = swapScene(t, { recent: [{ agoSec: 360 }], swapoutsBytes: S0 + Math.round(0.5 * GIB) });
  assert.equal(under.js.signals[1].text, 'swap written out at 0.5 GiB/h over 59m, under 1 GiB/h');
});

test('3.7.1 swap 4. the pulse path keeps the history in pulse.json (no session in it): A\'s pulse and B\'s cache read give the same verdict (wrong-session isolation)', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const pulse = pulseOver();
  const pulseSwapouts = probe.readPulse(fx.pulseSeams()).swap.swapouts_bytes;
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 3600, swapoutsBytes: pulseSwapouts - BURST });
  // The cache is 130 s old (stale): A takes the pulse. Its history: 4 and 8 min before the cache, flat.
  fx.swapHistoryCache(h, { now: NOW, ageSec: 130, swapoutsBytes: pulseSwapouts, recent: [{ agoSec: 480 }, { agoSec: 240 }] });
  const envA = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id, CLAUDE_PID: String(fx.SESSION_A.claudePid) };
  const envB = { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id, CLAUDE_PID: String(fx.SESSION_B.claudePid) };
  const a = bp.machineSignals({ record, nowMs: NOW, env: envA, config: config(), pulse, pulseCache: pulseCacheOf(h) });
  assert.equal(a.source, 'pulse');
  assert.deepEqual(a.swap.recent, { minutes: 6, grew: false, bytes: 0 }, 'the entry 4 min before the 130 s old cache');
  const written = JSON.parse(fs.readFileSync(pulseCacheOf(h).file, 'utf-8'));
  assert.deepEqual(Object.keys(written), ['schema', 'at', 'took_ms', 'memory', 'swap', 'cpu', 'errors', 'recent']);
  assert.deepEqual(
    written.recent.map((e) => [(NOW - Date.parse(e.at)) / 1000, e.swapouts_bytes]),
    [
      [610, pulseSwapouts],
      [370, pulseSwapouts],
      [130, pulseSwapouts],
    ],
    'the old history and the old pulse, at most 20 min old',
  );
  const b = bp.machineSignals({ record, nowMs: NOW + 2000, env: envB, config: config(), pulse: pulseOver(), pulseCache: pulseCacheOf(h) });
  assert.equal(b.source, 'cache');
  assert.deepEqual(b.swap.recent, a.swap.recent);
  const ja = bp.jobSignals({ ...a, config: config() });
  const jb = bp.jobSignals({ ...b, config: config() });
  assert.deepEqual([jb.clear, jb.signals[1].text], [ja.clear, ja.signals[1].text]);
  assert.equal(ja.signals[1].text, 'swap written out earlier (1.1 GiB/h over 60m) but not in the last 6m');
  const text = fs.readFileSync(pulseCacheOf(h).file, 'utf-8');
  for (const s of [fx.SESSION_A.id, fx.SESSION_B.id, fx.SESSION_A.id.slice(0, 8), fx.SESSION_B.id.slice(0, 8), 'session', 'pid']) {
    assert.ok(!text.includes(s), `pulse.json names ${s}`);
  }
});

test('3.7.1 swap 5. a caller without the cache passes the history read only: `history` gives the same short window; none leaves the 98-01 result', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = fx.signalsCapacityFile({ now: NOW, ageSec: 40, swapRateGibH: 1.1, windowMinutes: 59 });
  const file = fx.swapHistoryCache(h, { now: NOW, ageSec: 100, recent: [{ agoSec: 300 }] });
  const history = bp.cacheHistory(bp.readPulseCache({ file, fs }));
  assert.equal(history.length, 2, 'the cache\'s history and the cache itself');
  const sig = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: pulseOver(), history });
  assert.equal(sig.source, 'record');
  assert.deepEqual(sig.swap.recent, { minutes: 6, grew: false, bytes: 0 }, 'the record reading against the entry 6 min older');
  assert.equal(bp.jobSignals({ ...sig, config: config() }).signals[1].text, 'swap written out earlier (1.1 GiB/h over 59m) but not in the last 6m');
  const without = bp.machineSignals({ record, nowMs: NOW, env: {}, config: config(), pulse: pulseOver() });
  assert.deepEqual(without.swap, { rate: 1.1 * GIB, minutes: 59, ignoredWhy: null });
  assert.equal(bp.cacheHistory(null), null);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
