'use strict';

/**
 * Capacity limits (TRD 93-04): deriveLimits (pure), runCheck, readCapacity and overrides. No real machine reads.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { makeScenario, fakeExec } = require('../__fixtures__/resource-shims.cjs');
const { resourceConfig } = require('./paths.cjs');
const history = require('./history.cjs');
const capacity = require('./capacity.cjs');

const GIB = 1073741824;
const HOUR = 3600000;
const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const EMPTY_STATS = { byLabel: {}, byKind: {} };

function config(over = {}) {
  return { ...resourceConfig({ home: '/nonexistent-home' }), ...over };
}

function holders(n, rssEach) {
  return Array.from({ length: n }, (_, i) => fx.holder({ slot: i + 1, rss_bytes: rssEach }));
}

function busyReading(withHolders) {
  const list = withHolders ? holders(2, 3 * GIB) : [];
  return fx.reading({ slots: { heavy: list, light: [], held_rss_bytes: withHolders ? 6 * GIB : 0 } });
}

function idleReading(over = {}) {
  return fx.reading(
    fx.deepMerge(
      {
        memory: { available_pct: 70, available_bytes: Math.round(0.7 * 32 * GIB), pressure: 'normal' },
        cpu: { load1: 2, load5: 2, load15: 2 },
        swap: { total_bytes: 8 * GIB, used_bytes: 2 * GIB },
      },
      over,
    ),
  );
}

function derive(reading, more = {}) {
  return capacity.deriveLimits({ reading, previous: null, stats: EMPTY_STATS, config: config(), override: null, now: NOW, ...more });
}

// ─── Task 1: deriveLimits ───

// RES-24 (TRD 95-06 case 14): a warn now costs a slot only with swap growing or memory low, so this 12-28 reading gets
// the swap growth its scenario implies: a window reading 60 min earlier with 2.0 GiB less swapped out.
// TRD 96-01 (test list case 1): the heavy reason ends with the CPU bound, `at most 10 cpus`, in place of `cap 4`.
test('5 / 95-06 14 / 96-01 1. the 2026-12-28 reading: two holders holding 6 GiB give heavy 2; with no holders heavy 1', () => {
  const swapped = fx.deepMerge(busyReading(true), { swap: { swapouts_bytes: 100 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } };
  const r = derive(swapped, { previous: hourOld });
  assert.equal(r.limits.heavy_slots, 2);
  assert.equal(r.limits.light_slots, 1);
  assert.equal(r.limits.agents_per_session, 1);
  assert.equal(r.state, 'busy');
  assert.equal((r.inputs.budget / GIB).toFixed(1), '14.0');
  assert.equal((r.inputs.baseline / GIB).toFixed(1), '13.2');
  assert.equal((r.inputs.reserve / GIB).toFixed(1), '4.8');
  const heavyReason = r.reasons.find((x) => x.startsWith('heavy_slots'));
  assert.equal(
    heavyReason,
    'heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus',
  );
  // TRD 96-01: light 1 from the budget left, the line the fixture capacity file carries.
  assert.equal(r.reasons.find((x) => x.startsWith('light_slots')), fx.capacityFile().reasons[1]);
  // TRD 96-04 (named change): the agents reason is the share, with no state in it; the state has its own label line.
  assert.equal(r.reasons.find((x) => x.startsWith('agents_per_session')), 'agents_per_session 1: share of 0 across 1 session(s) (at least 1)');
  assert.ok(!r.reasons.find((x) => x.startsWith('agents_per_session')).includes('busy'));
  assert.equal(r.limits.admit_bytes['*heavy'], 5 * GIB);
  assert.equal(r.limits.admit_bytes['*light'], 2.5 * GIB);

  const empty = derive(busyReading(false));
  assert.equal((empty.inputs.budget / GIB).toFixed(1), '8.0');
  assert.equal(empty.limits.heavy_slots, 1);
  assert.equal(empty.limits.light_slots, 2, 'TRD 96-01: 4.0 GiB left after one heavy job holds two light jobs');
});

// TRD 96-01: heavy 4 now comes from memory (16.1 GiB / 4.0 per heavy job), not a cap; 4 cpus allow 4, 2 cpus give 2.
// Light is 1 (was 2): 1.6 GiB is left after four heavy jobs.
// TRD 96-04 (named change, was agents 3 from the idle row of the table): the share of agents_total 17 (17.6 GiB free
// / 1 GiB per agent) across 1 session.
test('6. an idle machine gives heavy 4 (from memory), light 1, agents 17, state idle', () => {
  const r = derive(idleReading());
  assert.equal(r.limits.heavy_slots, 4);
  assert.ok(r.reasons[0].endsWith('= 4; at most 10 cpus'), r.reasons[0]);
  assert.equal(r.limits.light_slots, 1);
  assert.equal(r.limits.agents_per_session, 17);
  assert.equal(r.state, 'idle');
  assert.equal(r.inputs.load_ratio, 0.2);
  // A waiter keeps the machine out of idle.
  assert.equal(derive(idleReading({ queue: { heavy: 1, light: 0 } })).state, 'normal');
  // The CPU count bounds heavy: 4 cpus allow the 4 memory gives, 2 cpus give 2.
  assert.equal(derive(idleReading({ cpu: { count: 4 } })).limits.heavy_slots, 4);
  assert.equal(derive(idleReading({ cpu: { count: 2 } })).limits.heavy_slots, 2);
});

test('7. critical pressure forces heavy 1; swap growth of 1.5 GiB in the last hour costs one slot; a 5 h old reading is ignored', () => {
  const critical = derive(idleReading({ memory: { pressure: 'critical' } }));
  assert.equal(critical.limits.heavy_slots, 1);
  assert.equal(critical.state, 'busy');
  assert.ok(critical.reasons[0].includes('critical'));

  const current = idleReading({ at: '2026-12-28T12:00:00.000Z', swap: { used_bytes: 3.5 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { total_bytes: 8 * GIB, used_bytes: 2 * GIB } };
  const grew = derive(current, { previous: hourOld });
  assert.equal(grew.inputs.swap_growth, 1.5 * GIB);
  assert.equal(grew.limits.heavy_slots, 3);
  assert.equal(grew.state, 'busy');
  // TRD 96-04 (named change, was 1 for busy): the share from its budget, 17.6 - 4.0 held back = 13.6 GiB free.
  assert.equal(grew.limits.agents_per_session, 13);
  assert.ok(grew.reasons[0].includes('-1 swap grew 1.5 GiB'));

  const stale = derive(current, { previous: { ...hourOld, at: '2026-12-28T07:00:00.000Z' } });
  assert.equal(stale.inputs.swap_growth, null);
  assert.equal(stale.limits.heavy_slots, 4);
  assert.equal(stale.state, 'idle');
});

test('8. a p90 of 6 GiB for go test lowers heavy slots and admits go test at 7 GiB; held RSS is not baseline', () => {
  const stats = {
    byLabel: { 'go test': { kind: 'heavy', n: 10, p50_rss: 4 * GIB, p90_rss: 6 * GIB, p50_ms: 1, p90_ms: 2 } },
    byKind: { heavy: { n: 10, p50_rss: 4 * GIB, p90_rss: 6 * GIB, p50_ms: 1, p90_ms: 2 } },
  };
  const r = derive(idleReading(), { stats });
  assert.equal(r.inputs.job_mem.heavy, 6 * GIB);
  assert.equal(r.limits.heavy_slots, 2);
  assert.equal(r.limits.light_slots, 3, 'TRD 96-01 (was 1): 5.6 GiB left after two 6 GiB heavy jobs');
  assert.equal(r.limits.admit_bytes['go test'], 7 * GIB);
  assert.equal(r.limits.admit_bytes['*heavy'], 7 * GIB);
  assert.equal(r.limits.admit_bytes['*light'], 2.5 * GIB);

  const held = derive(busyReading(true));
  const none = derive(busyReading(false));
  assert.equal(none.inputs.baseline - held.inputs.baseline, 6 * GIB);
  assert.equal(held.inputs.held, 6 * GIB);
});

// TRD 96-01: with no ceiling configured the override 9 applies as given; it is clamped to 4 only with max_heavy_slots 4.
test('9. an override above a configured max_heavy_slots is clamped with a reason; an expired override is ignored', () => {
  const live = { heavy_slots: 9, expires_at: '2026-12-28T16:00:00.000Z', set_by: 'mark', reason: 'sim run' };
  const unclamped = derive(busyReading(true), { override: live });
  assert.equal(unclamped.limits.heavy_slots, 9);
  assert.ok(!unclamped.reasons.some((x) => x.includes('clamped')));
  const r = derive(busyReading(true), { override: live, config: config({ max_heavy_slots: 4 }) });
  assert.equal(r.limits.heavy_slots, 4);
  assert.ok(r.reasons.some((x) => /override by mark until \d\d:\d\d: sim run/.test(x)), r.reasons.join('\n'));
  assert.ok(r.reasons.some((x) => x.includes('clamped to 4')));
  const one = derive(busyReading(true), { override: { ...live, heavy_slots: 1, agents_per_session: 2 } });
  assert.equal(one.limits.heavy_slots, 1);
  assert.equal(one.limits.agents_per_session, 2);
  // RES-24 (TRD 95-06 recovery): this expectation relied on the warn always costing a slot; like case 5, the 12-28
  // reading gets the swap growth its scenario implies (2.0 GiB swapped out over the 60 min window).
  const expired = derive(fx.deepMerge(busyReading(true), { swap: { swapouts_bytes: 100 * GIB } }), {
    previous: { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } },
    override: { ...live, expires_at: '2026-12-28T11:00:00.000Z' },
  });
  assert.equal(expired.limits.heavy_slots, 2);
  assert.ok(!expired.reasons.some((x) => x.startsWith('override')));
  const nullMemory = derive(fx.reading({ memory: { total_bytes: null, available_bytes: null, available_pct: null, pressure: null } }));
  assert.equal(nullMemory.limits.heavy_slots, 2);
  assert.equal(nullMemory.limits.light_slots, 1);
  assert.equal(nullMemory.limits.agents_per_session, 1);
  // TRD 96-05 (named change, was `memory reading unavailable; defaults`): the reason says which fixed numbers apply.
  assert.ok(nullMemory.reasons.includes('memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session'));
});

// ─── Task 2: runCheck, readCapacity and overrides ───

const IMAGE = (home) => path.join(home, 'Library', 'Containers', 'com.docker.docker', 'Data', 'vms', '0', 'data', 'Docker.raw');

function diskFs(home) {
  return {
    ...fs,
    statSync(p, ...rest) {
      if (p === IMAGE(home)) return { size: 1099511627776, blocks: 245931424 };
      return fs.statSync(p, ...rest);
    },
    statfsSync(p) {
      if (p === path.dirname(IMAGE(home))) return { bavail: 58458112, bsize: 4096, blocks: 0, bfree: 0 };
      return fs.statfsSync(p);
    },
  };
}

function scenario() {
  return makeScenario({
    sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }],
    docker: [
      { argv: fx.DOCKER_PS_ARGV, stdout: fx.dockerPsText([{ id: 'c1', name: 'pg', image: 'pg:17', status: 'Up', session: fx.SESSION_A.id }]) },
      { argv: fx.DOCKER_DF_ARGV, stdout: fx.dockerSystemDfText([{ Type: 'Images', TotalCount: '1', Active: '1', Size: '1GB', Reclaimable: '0B' }]) },
    ],
    du: [{ argv: null, stdout: '' }],
  });
}

function checkOpts(h, more = {}) {
  return { home: h.home, env: {}, exec: fakeExec(scenario()), fs: diskFs(h.home), now: () => NOW, platform: 'darwin', cpus: () => 10, ...more };
}

test('10. runCheck writes capacity.json and one capacity history line without container or worktree lists', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const rec = capacity.runCheck(checkOpts(h));
  const written = JSON.parse(fs.readFileSync(path.join(h.stateDir, 'capacity.json'), 'utf-8'));
  assert.deepEqual(written, rec);
  assert.equal(written.schema, 1);
  assert.equal(written.kind, 'light');
  assert.equal(written.checked_at, '2026-12-28T12:00:00.000Z');
  assert.equal(written.limits.heavy_slots, 1, 'the 2026-12-28 reading with no running jobs');
  assert.ok(written.reasons.length >= 3);
  assert.equal(written.reading.kind, 'light');
  // TRD 96-05 (named change): the temp name is per process (capacity.json.<pid>.tmp); none is left of any name.
  assert.deepEqual(fs.readdirSync(h.stateDir).filter((n) => n.startsWith('capacity.json') && n.endsWith('.tmp')), []);
  const lines = history.readHistory('capacity', { paths: require('./paths.cjs').resourcePaths({ home: h.home }), fs, now: () => NOW, sinceMs: HOUR });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].docker.containers, 1);
  assert.equal(typeof lines[0].docker.disk_free_estimate_bytes, 'number');
  assert.equal(lines[0].worktrees, undefined);
  assert.equal(lines[0].limits.heavy_slots, 1);
  assert.equal(lines[0].swap.used_bytes, fx.reading().swap.used_bytes);
});

test('11. runCheck --full records system df and the worktree total in the history line', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const root = path.join(h.home, 'Source', '.df-worktrees', 'one');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, '.git'), 'gitdir: x\n');
  const sc = scenario();
  sc.tools.du = [{ argv: ['-sk', root], prefix: false, code: 0, stdout: fx.duText([{ kib: 1024, path: root }]), stderr: '', delay_ms: 0 }];
  const rec = capacity.runCheck(checkOpts(h, { kind: 'full', exec: fakeExec(sc) }));
  assert.equal(rec.kind, 'full');
  const [line] = history.readHistory('capacity', { paths: require('./paths.cjs').resourcePaths({ home: h.home }), fs, now: () => NOW, sinceMs: HOUR });
  assert.equal(line.kind, 'full');
  assert.equal(line.docker.system_df.length, 1);
  assert.equal(line.worktrees_total_bytes, 1024 * 1024);
});

test('12. readCapacity: missing, stale, day-old and corrupt files', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const file = path.join(h.stateDir, 'capacity.json');
  const read = (now) => capacity.readCapacity({ home: h.home, env: {}, fs, now: () => now });
  const none = read(NOW);
  assert.equal(none.capacity, null);
  assert.equal(none.missing, true);
  assert.equal(none.limits.heavy_slots, 2);
  assert.equal(none.limits.light_slots, 1);
  assert.equal(none.limits.agents_per_session, 1);
  assert.deepEqual(capacity.DEFAULT_LIMITS, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });

  fs.writeFileSync(file, JSON.stringify(fx.capacityFile({ checked_at: '2026-12-28T10:00:00.000Z', limits: { heavy_slots: 3 } })));
  const stale = read(NOW);
  assert.equal(stale.stale, true);
  assert.equal(stale.missing, false);
  assert.equal(stale.ageMs, 2 * HOUR);
  assert.equal(stale.limits.heavy_slots, 3);

  const fresh = read(Date.parse('2026-12-28T10:30:00.000Z'));
  assert.equal(fresh.stale, false);

  const dayOld = read(Date.parse('2026-12-29T11:00:00.000Z'));
  assert.equal(dayOld.missing, true);
  assert.equal(dayOld.limits.heavy_slots, 2);

  fs.writeFileSync(file, '{corrupt');
  const corrupt = read(NOW);
  assert.equal(corrupt.missing, true);
  assert.equal(corrupt.limits.heavy_slots, 2);
});

test('13. writeOverride validates names and values, expires after 4 h by default; clearOverride removes it', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = { home: h.home, env: {}, fs, now: () => NOW };
  assert.throws(() => capacity.writeOverride(c, { values: { foo: 1 }, set_by: 'x', reason: 'r' }), /foo/);
  assert.throws(() => capacity.writeOverride(c, { values: { heavy_slots: 0 }, set_by: 'x', reason: 'r' }), /integer/);
  assert.throws(() => capacity.writeOverride(c, { values: {}, set_by: 'x', reason: 'r' }), /at least one/);
  const o = capacity.writeOverride(c, { values: { heavy_slots: 1 }, set_by: 'x', reason: 'r' });
  assert.equal(o.expires_at, '2026-12-28T16:00:00.000Z');
  assert.deepEqual(capacity.readOverride(c), o);
  assert.equal(capacity.readOverride({ ...c, now: () => NOW + 5 * HOUR }), null, 'expired');
  assert.equal(capacity.clearOverride(c), true);
  assert.equal(capacity.readOverride(c), null);
  assert.equal(capacity.clearOverride(c), false);
});

test('14. isolation: an override set by session A applies machine-wide; session B jobs count in the stats like A\'s', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = { home: h.home, env: {}, fs, now: () => NOW };
  capacity.writeOverride(c, { values: { heavy_slots: 1 }, set_by: fx.SESSION_A.id, reason: 'A asked' });
  const p = require('./paths.cjs').resourcePaths({ home: h.home });
  for (let i = 0; i < 5; i++) {
    history.appendHistory('jobs', fx.jobRecord({ at: '2026-12-28T11:00:00.000Z', session_id: fx.SESSION_B.id, peak_rss_bytes: 6 * GIB }), { paths: p, fs, now: () => NOW });
  }
  const rec = capacity.runCheck(checkOpts(h, { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id } }));
  assert.equal(rec.limits.heavy_slots, 1);
  assert.equal(rec.override.set_by, fx.SESSION_A.id);
  assert.ok(rec.reasons.some((x) => x.includes(`override by ${fx.SESSION_A.id}`)));
  assert.equal(rec.limits.admit_bytes['go test'], 7 * GIB, 'B\'s jobs set the machine-wide admission');
  assert.equal(capacity.readCapacity({ home: h.home, env: {}, fs, now: () => NOW }).limits.heavy_slots, 1);
});

// ─── TRD 95-06: pressure plus swap growth over a window (cases 5-13, 16; 14 is case 5 above) ───

const MIN = 60000;

/** A fresh copy of the 2026-12-29 14:47 reading with `over` merged in. */
function sticky(over = {}) {
  return fx.deepMerge(JSON.parse(JSON.stringify(fx.STICKY_SWAP_READING)), over);
}

/** A history-style reading `minutes` before `reading`, with `swapouts` and `used` that many bytes lower. */
function windowOf(reading, minutes, { swapouts = 0, used = 0 } = {}) {
  return {
    at: new Date(Date.parse(reading.at) - minutes * MIN).toISOString(),
    swap: { total_bytes: reading.swap.total_bytes, used_bytes: reading.swap.used_bytes - used, swapouts_bytes: reading.swap.swapouts_bytes - swapouts },
  };
}

function deriveSticky(reading, more = {}) {
  return capacity.deriveLimits({ reading, previous: null, stats: fx.STICKY_STATS, config: config(), override: null, now: Date.parse(reading.at), ...more });
}

const heavyOf = (d) => d.reasons.find((x) => x.startsWith('heavy_slots'));
const agentsOf = (d) => d.reasons.find((x) => x.startsWith('agents_per_session'));
// TRD 96-04: the state is a label with its own reason line.
const stateOf = (d) => d.reasons.find((x) => x.startsWith('state '));
const STICKY_BUDGET = 'heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2';

test('95-06 5. the 12-29 sticky-swap reading with no window reading gives heavy 2 (93 gave 1); the warn is ignored and says why', () => {
  const d = deriveSticky(sticky());
  assert.equal(d.limits.heavy_slots, 2);
  assert.equal(heavyOf(d), `${STICKY_BUDGET}; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); at most 10 cpus`);
  assert.equal(d.state, 'normal');
  // TRD 96-04 (named change, was 2 for normal): the share of agents_total 8; the state text is its own label line.
  assert.equal(d.limits.agents_per_session, 8);
  assert.equal(agentsOf(d), 'agents_per_session 8: share of 8 across 1 session(s) (at least 1)');
  assert.equal(stateOf(d), 'state normal: 2 waiting (a label; no limit depends on it)');
  assert.deepEqual([d.inputs.swap_rate, d.inputs.window_minutes, d.inputs.warn_counted], [null, null, false]);
});

test('95-06 6. the same with a window reading 62 min earlier and the same swap-outs: heavy 2, swap not growing', () => {
  const r = sticky();
  const d = deriveSticky(r, { previous: windowOf(r, 62) });
  assert.equal(d.limits.heavy_slots, 2);
  assert.ok(heavyOf(d).includes('memory pressure warn ignored (swap not growing: 0.0 GiB/h over 62m; 43% free)'), heavyOf(d));
  assert.deepEqual([d.inputs.swap_rate, d.inputs.window_minutes, d.inputs.warn_counted], [0, 62, false]);
  assert.equal(d.inputs.swap_growth, 0, 'swap_growth stays the used-bytes delta');
});

test('95-06 7. warn with 2.1 GiB more swapped out than 60 min earlier: heavy 1, the warn counts with the rate, busy, share 5 (96-04; was agents 1)', () => {
  const r = sticky();
  const d = deriveSticky(r, { previous: windowOf(r, 60, { swapouts: 2.1 * GIB }) });
  assert.equal(d.limits.heavy_slots, 1);
  assert.equal(heavyOf(d), `${STICKY_BUDGET.replace('heavy_slots 2', 'heavy_slots 1')}; -1 memory pressure warn with swap growing 2.1 GiB/h; at most 10 cpus`);
  assert.equal(d.state, 'busy');
  // TRD 96-04 (named change, was 1 for busy): the share, 9.3 - 3.3 held back - 0.4 jobs = 5.6 GiB free; the state
  // text moved to its label line.
  assert.equal(d.limits.agents_per_session, 5);
  assert.equal(stateOf(d), 'state busy: memory pressure warn with swap growing 2.1 GiB/h (a label; no limit depends on it)');
  assert.equal(d.inputs.warn_counted, true);
});

test('95-06 8. warn at 18% free with swap flat: -1 memory pressure warn with 18% free, busy', () => {
  const r = sticky({ memory: { available_pct: 18 } });
  const d = deriveSticky(r, { previous: windowOf(r, 60) });
  assert.ok(heavyOf(d).includes('; -1 memory pressure warn with 18% free;'), heavyOf(d));
  assert.equal(d.state, 'busy');
  assert.equal(d.inputs.warn_counted, true);
});

test('95-06 9. pressure normal with swap growing 1.5 GiB/h: -1 swap growing 1.5 GiB/h, busy', () => {
  const r = sticky({ memory: { pressure: 'normal' } });
  const d = deriveSticky(r, { previous: windowOf(r, 60, { swapouts: 1.5 * GIB }) });
  assert.equal(d.limits.heavy_slots, 1);
  assert.ok(heavyOf(d).includes('; -1 swap growing 1.5 GiB/h;'), heavyOf(d));
  assert.equal(d.state, 'busy');
  // TRD 96-04 (named change): the state text moved from the agents reason to its label line.
  assert.equal(stateOf(d), 'state busy: swap growing 1.5 GiB/h (a label; no limit depends on it)');
});

test('95-06 10. critical pressure forces heavy 1 whatever the swap', () => {
  const r = sticky({ memory: { pressure: 'critical' } });
  for (const previous of [null, windowOf(r, 60), windowOf(r, 60, { swapouts: 3 * GIB })]) {
    const d = deriveSticky(r, { previous });
    assert.equal(d.limits.heavy_slots, 1);
    assert.equal(d.state, 'busy');
    assert.ok(heavyOf(d).includes('critical memory pressure forces 1'));
  }
});

test('95-06 11. runCheck takes the newest history reading 10 min to 3 h old; a 4 h old one is no window; a reboot falls back to used bytes', (t) => {
  const withVmStat = () => ({ tools: { ...scenario().tools, ...makeScenario({ vm_stat: [{ argv: [], stdout: fx.vmStatText() }] }).tools } });
  const line = (h, minutes, swap) => {
    const at = NOW - minutes * MIN;
    history.appendHistory('capacity', { schema: 1, at: new Date(at).toISOString(), kind: 'light', swap }, { paths: require('./paths.cjs').resourcePaths({ home: h.home }), fs, now: () => at });
  };
  const nowSwap = { total_bytes: fx.reading().swap.total_bytes, used_bytes: fx.reading().swap.used_bytes, swapouts_bytes: 190277902 * 16384 };

  const a = fx.makeResourceHome();
  t.after(a.cleanup);
  line(a, 40, nowSwap);
  line(a, 2, nowSwap);
  const ra = capacity.runCheck(checkOpts(a, { exec: fakeExec(withVmStat()) }));
  assert.equal(ra.inputs.window_minutes, 40);
  assert.equal(ra.inputs.swap_rate, 0);

  const b = fx.makeResourceHome();
  t.after(b.cleanup);
  line(b, 240, nowSwap);
  const rb = capacity.runCheck(checkOpts(b, { exec: fakeExec(withVmStat()) }));
  assert.equal(rb.inputs.window_minutes, null);
  assert.ok(rb.reasons.some((x) => x.includes('no reading 10 min to 3 h old')), JSON.stringify(rb.reasons));

  const c = fx.makeResourceHome();
  t.after(c.cleanup);
  line(c, 40, { ...nowSwap, used_bytes: nowSwap.used_bytes - GIB, swapouts_bytes: nowSwap.swapouts_bytes + 5 * GIB });
  const rc = capacity.runCheck(checkOpts(c, { exec: fakeExec(withVmStat()) }));
  assert.equal(rc.inputs.window_minutes, 40);
  assert.equal((rc.inputs.swap_rate / GIB).toFixed(1), '1.5', 'the used-bytes growth: 1 GiB in 40 min');
  assert.ok(rc.reasons[0].includes('-1 memory pressure warn with swap grew 1.0 GiB in 40m (1.5 GiB/h)'), rc.reasons[0]);
});

test('95-06 12. readings without counters (93 style) use the used-bytes growth over the window', () => {
  const current = idleReading({ at: '2026-12-28T12:00:00.000Z', swap: { used_bytes: 3.5 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { total_bytes: 8 * GIB, used_bytes: 2 * GIB } };
  const d = derive(current, { previous: hourOld });
  assert.equal(d.inputs.swap_rate, 1.5 * GIB);
  assert.equal(d.inputs.window_minutes, 60);
  assert.ok(d.reasons[0].includes('-1 swap grew 1.5 GiB in 60m (1.5 GiB/h)'), d.reasons[0]);
  const shrank = derive(idleReading({ swap: { used_bytes: 1 * GIB } }), { previous: hourOld });
  assert.equal(shrank.inputs.swap_rate, 0, 'swap released is not growth');
  assert.equal(shrank.state, 'idle');
});

test('95-06 13. pressure_free_pct 50 makes the sticky warn count; swap_growth_gib_per_hour 3 makes 2.1 GiB/h not count', () => {
  const d = deriveSticky(sticky(), { config: config({ pressure_free_pct: 50 }) });
  assert.equal(d.limits.heavy_slots, 1);
  assert.ok(heavyOf(d).includes('-1 memory pressure warn with 43% free'), heavyOf(d));
  const r = sticky();
  const slow = deriveSticky(r, { previous: windowOf(r, 60, { swapouts: 2.1 * GIB }), config: config({ swap_growth_gib_per_hour: 3 }) });
  assert.equal(slow.limits.heavy_slots, 2);
  assert.ok(heavyOf(slow).includes('memory pressure warn ignored (swap growing 2.1 GiB/h over 60m, under 3 GiB/h; 43% free)'), heavyOf(slow));
  assert.equal(slow.state, 'normal');
});

test('95-06 16. isolation: B\'s override heavy_slots=1 replaces the derived 2 and names B; deriveLimits reads no session from the environment', () => {
  const r = sticky();
  const override = { heavy_slots: 1, set_by: fx.SESSION_B.id, reason: 'B big build', expires_at: new Date(Date.parse(r.at) + HOUR).toISOString() };
  const d = deriveSticky(r, { override });
  assert.equal(d.derived.heavy_slots, 2);
  assert.equal(d.limits.heavy_slots, 1);
  assert.ok(d.reasons.some((x) => x.startsWith(`override by ${fx.SESSION_B.id} until `)), JSON.stringify(d.reasons));
  const saved = process.env.CLAUDE_CODE_SESSION_ID;
  try {
    process.env.CLAUDE_CODE_SESSION_ID = fx.SESSION_A.id;
    const asA = deriveSticky(r, { override });
    delete process.env.CLAUDE_CODE_SESSION_ID;
    const unset = deriveSticky(r, { override });
    assert.deepEqual(asA, unset);
    assert.deepEqual(asA, d);
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = saved;
  }
});

// ─── TRD 96-01: heavy and light slots from the machine (test list cases 2-14; case 1 is case 5 above) ───

const lightOf = (d) => d.reasons.find((x) => x.startsWith('light_slots'));
const IDLE_BUDGET = 'budget 17.6 GiB (32.0 total - 9.6 baseline - 4.8 reserve) - 1.5 light = 16.1 / 4.0 per heavy job = 4';
const BIG_BUDGET = 'budget 83.2 GiB (128.0 total - 25.6 baseline - 19.2 reserve) - 1.5 light = 81.7 / 4.0 per heavy job = 20';

test('96-01 2. an idle 32 GiB machine: memory sets heavy 4, bounded by the 10 cpus, no cap', () => {
  const d = derive(fx.IDLE_32_READING);
  assert.equal(d.limits.heavy_slots, 4);
  assert.equal(heavyOf(d), `heavy_slots 4: ${IDLE_BUDGET}; at most 10 cpus`);
});

test('96-01 3. a 128 GiB 16-cpu box: memory allows 20, the CPU count bounds heavy at 16 (not 4)', () => {
  const d = derive(fx.BIG_BOX_READING);
  assert.equal((d.inputs.budget / GIB).toFixed(1), '83.2');
  assert.equal(d.limits.heavy_slots, 16);
  assert.equal(heavyOf(d), `heavy_slots 16: ${BIG_BUDGET}; at most 16 cpus`);
});

test('96-01 4. a configured max_heavy_slots 6 is an opt-in ceiling named in the heavy reason', () => {
  const d = derive(fx.BIG_BOX_READING, { config: config({ max_heavy_slots: 6 }) });
  assert.equal(d.limits.heavy_slots, 6);
  assert.equal(heavyOf(d), `heavy_slots 6: ${BIG_BUDGET}; at most 16 cpus; ceiling 6 (max_heavy_slots)`);
});

test('96-01 5. a max_heavy_slots of 0, "four" or 2.5 is ignored, and the heavy reason says so with its JSON text', () => {
  for (const [value, text] of [
    [0, '0'],
    ['four', '"four"'],
    [2.5, '2.5'],
  ]) {
    const d = derive(fx.BIG_BOX_READING, { config: config({ max_heavy_slots: value }) });
    assert.equal(d.limits.heavy_slots, 16, text);
    assert.equal(heavyOf(d), `heavy_slots 16: ${BIG_BUDGET}; at most 16 cpus; ceiling ignored (max_heavy_slots ${text} is not an integer >= 1)`);
  }
});

test('96-01 6. edge: the CPU count alone bounds heavy; 2 cpus give 2, 1 cpu gives 1', () => {
  const two = derive(fx.deepMerge(fx.IDLE_32_READING, { cpu: { count: 2 } }));
  assert.equal(two.limits.heavy_slots, 2);
  assert.ok(heavyOf(two).endsWith('= 4; at most 2 cpus'), heavyOf(two));
  const one = derive(fx.deepMerge(fx.IDLE_32_READING, { cpu: { count: 1 } }));
  assert.equal(one.limits.heavy_slots, 1);
  assert.ok(heavyOf(one).endsWith('= 4; at most 1 cpus'), heavyOf(one));
});

test('96-01 7. an override heavy_slots=9 applies as given with no ceiling, is clamped only to a configured one; an expired one changes nothing', () => {
  const live = { heavy_slots: 9, expires_at: '2026-12-28T16:00:00.000Z', set_by: 'mark', reason: 'sim run' };
  const free = derive(fx.IDLE_32_READING, { override: live });
  assert.equal(free.derived.heavy_slots, 4);
  assert.equal(free.limits.heavy_slots, 9);
  assert.ok(free.reasons.some((x) => /^override by mark until \d\d:\d\d: sim run$/.test(x)), free.reasons.join('\n'));
  assert.ok(!free.reasons.some((x) => x.includes('clamped')), free.reasons.join('\n'));
  const capped = derive(fx.IDLE_32_READING, { override: live, config: config({ max_heavy_slots: 4 }) });
  assert.equal(capped.limits.heavy_slots, 4);
  assert.ok(capped.reasons.includes('override heavy_slots 9 clamped to 4 (max_heavy_slots)'), capped.reasons.join('\n'));
  const expired = derive(fx.IDLE_32_READING, { override: { ...live, expires_at: '2026-12-28T11:00:00.000Z' } });
  assert.deepEqual(expired.limits, expired.derived);
  assert.ok(!expired.reasons.some((x) => x.startsWith('override')));
});

/** The 12-28 reading with two holders (6.0 held) and swap growing 2.0 GiB/h over a 60 min window (case 5's setup). */
function swappingBusy() {
  const swapped = fx.deepMerge(busyReading(true), { swap: { swapouts_bytes: 100 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } };
  return derive(swapped, { previous: hourOld });
}

test('96-01 8. light: the 12-28 reading keeps one heavy job\'s memory back for the counted warn, then 2 x 4.0 for heavy: light 1', () => {
  const d = swappingBusy();
  assert.equal(d.limits.light_slots, 1);
  assert.equal(lightOf(d), 'light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)');
  assert.equal(lightOf(d), fx.capacityFile().reasons[1], 'the fixture capacity file carries the same line');
});

test('96-01 9. light: the same reading with no holders and no swap window (warn ignored): heavy 1, light 2, nothing held back', () => {
  const d = derive(busyReading(false));
  assert.equal(d.limits.heavy_slots, 1);
  assert.equal(d.limits.light_slots, 2);
  assert.equal(lightOf(d), 'light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 / 1.5 per light job = 2; at most 9 (10 cpus - 1 heavy)');
});

test('96-01 10. light: idle 32 GiB gives 1; a heavy p90 of 6 GiB gives heavy 2, light 3; the big box with ceiling 6 gives light 10', () => {
  const idle = derive(fx.IDLE_32_READING);
  assert.equal(idle.limits.light_slots, 1);
  assert.ok(lightOf(idle).endsWith('= 1.6 / 1.5 per light job = 1; at most 6 (10 cpus - 4 heavy)'), lightOf(idle));
  const stats = { byLabel: {}, byKind: { heavy: { n: 10, p90_rss: 6 * GIB } } };
  const big = derive(fx.IDLE_32_READING, { stats });
  assert.deepEqual([big.limits.heavy_slots, big.limits.light_slots], [2, 3]);
  assert.ok(lightOf(big).endsWith('= 5.6 / 1.5 per light job = 3; at most 8 (10 cpus - 2 heavy)'), lightOf(big));
  const box = derive(fx.BIG_BOX_READING, { config: config({ max_heavy_slots: 6 }) });
  assert.deepEqual([box.limits.heavy_slots, box.limits.light_slots], [6, 10]);
  assert.ok(lightOf(box).endsWith('= 59.2 / 1.5 per light job = 39; at most 10 (16 cpus - 6 heavy)'), lightOf(box));
});

test('96-01 11. light: the 12-29 sticky reading with its measured job sizes: heavy 2, light 2', () => {
  const d = deriveSticky(sticky());
  assert.deepEqual([d.limits.heavy_slots, d.limits.light_slots], [2, 2]);
  assert.equal(lightOf(d), 'light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)');
});

test('96-01 12. edge: a small Mac gets heavy 1, light 1; a budget below one heavy job gives heavy 1 and light 1, each "at least 1"', () => {
  const small = derive(fx.SMALL_MAC_READING);
  assert.equal((small.inputs.budget / GIB).toFixed(1), '5.6');
  assert.deepEqual([small.limits.heavy_slots, small.limits.light_slots], [1, 1]);
  const tiny = derive(fx.machineReading({ totalGib: 10, freePct: 50, cpus: 4 }));
  assert.equal((tiny.inputs.budget / GIB).toFixed(1), '1.0');
  assert.deepEqual([tiny.limits.heavy_slots, tiny.limits.light_slots], [1, 1]);
  assert.ok(heavyOf(tiny).endsWith('= -1; at least 1; at most 4 cpus'), heavyOf(tiny));
  assert.equal((tiny.inputs.left / GIB).toFixed(1), '-3.0');
  assert.equal(lightOf(tiny), 'light_slots 1: budget 1.0 GiB - 1 x 4.0 per heavy job = -3.0 / 1.5 per light job = -2; at least 1; at most 3 (4 cpus - 1 heavy)');
});

test('96-01 13. failure: critical pressure forces heavy 1 and light 1, both reasons say so; inputs carry left and held_back', () => {
  const d = derive(fx.deepMerge(fx.IDLE_32_READING, { memory: { pressure: 'critical' } }));
  assert.deepEqual([d.limits.heavy_slots, d.limits.light_slots], [1, 1]);
  assert.ok(heavyOf(d).includes('critical memory pressure forces 1'), heavyOf(d));
  assert.equal(lightOf(d), 'light_slots 1: budget 17.6 GiB - 1 x 4.0 per heavy job = 13.6 / 1.5 per light job = 9; critical memory pressure forces 1');
  assert.equal(d.inputs.held_back, 0);
  assert.equal((d.inputs.left / GIB).toFixed(1), '13.6');
});

test('96-01 14. isolation: the limits are the machine\'s whichever session runs the check; B\'s holder and B\'s override count for A too', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const withPs = (rssKiB) => ({
    tools: { ...scenario().tools, ...makeScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: fx.psText([{ pid: fx.SESSION_B.claudePid, ppid: 1, rssKiB }]) }] }).tools },
  });
  const as = (session, exec) => capacity.runCheck(checkOpts(h, { env: { CLAUDE_CODE_SESSION_ID: session.id }, exec }));
  const pick = (rec) => ({ limits: rec.limits, reasons: rec.reasons, budget: rec.inputs.budget, held: rec.inputs.held });

  const a = as(fx.SESSION_A, fakeExec(scenario()));
  const b = as(fx.SESSION_B, fakeExec(scenario()));
  assert.deepEqual(pick(a), pick(b));
  assert.equal(a.limits.light_slots, 2, 'budget 8.0, heavy 1: 4.0 GiB left holds two light jobs');

  // B's job holds slot 1 with 6 GiB of the memory in use: it leaves the baseline and the limits move alike for A and B.
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_B.id } });
  const aHeld = as(fx.SESSION_A, fakeExec(withPs(6 * 1048576)));
  const bHeld = as(fx.SESSION_B, fakeExec(withPs(6 * 1048576)));
  assert.equal(aHeld.inputs.held, 6 * GIB);
  assert.deepEqual(pick(aHeld), pick(bHeld));
  assert.equal(aHeld.limits.heavy_slots, 3);
  assert.equal(aHeld.limits.light_slots, 1, 'three heavy jobs leave 2.0 GiB: light drops to 1 for A as for B');
  assert.ok(aHeld.inputs.budget > a.inputs.budget, 'held memory is taken out of the baseline');

  capacity.writeOverride({ home: h.home, env: {}, fs, now: () => NOW }, { values: { heavy_slots: 12 }, set_by: fx.SESSION_B.id, reason: 'B big build' });
  const aOver = as(fx.SESSION_A, fakeExec(withPs(6 * 1048576)));
  assert.equal(aOver.limits.heavy_slots, 12, 'no ceiling configured: the override applies as given');
  assert.equal(aOver.override.set_by, fx.SESSION_B.id);
  assert.ok(aOver.reasons.some((x) => x.startsWith(`override by ${fx.SESSION_B.id} until `)), JSON.stringify(aOver.reasons));
});

// ─── TRD 96-04: agents_total from the free budget after running jobs, the share, the state as a label ───

const totalOf = (d) => d.reasons.find((x) => x.startsWith('agents_total'));

/** Case 5's 12-28 reading: two holders (rss 3.0, admit 5.0 each) and 2.0 GiB swapped out over the hour. */
function twoHolderSwapping() {
  const swapped = fx.deepMerge(busyReading(true), { swap: { swapouts_bytes: 100 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } };
  return derive(swapped, { previous: hourOld });
}

test('96-04 1. the 12-28 two-holder reading: free 0.0 after the held-back memory and 10.0 of jobs at admit size: agents_total 0, share 1, state a label', () => {
  const d = twoHolderSwapping();
  assert.equal(
    totalOf(d),
    'agents_total 0: free 0.0 GiB (budget 14.0 - 4.0 held back for memory pressure - 10.0 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 0 more + 0 running',
  );
  assert.equal(d.limits.agents_total, 0);
  assert.equal(d.limits.agents_per_session, 1);
  assert.equal(d.limits.agent_bytes, GIB);
  assert.equal(stateOf(d), 'state busy: memory pressure warn with swap growing 2.0 GiB/h (a label; no limit depends on it)');
  assert.equal(d.inputs.jobs, 10 * GIB);
});

test('96-04 2. the sticky 12-29 reading: agents_total 8 from 9.0 GiB free after 0.4 of jobs; the share 8 for one session; state normal with 2 waiting', () => {
  const d = deriveSticky(sticky());
  assert.equal(totalOf(d), 'agents_total 8: free 9.0 GiB (budget 9.3 - 0.4 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running');
  assert.equal(agentsOf(d), 'agents_per_session 8: share of 8 across 1 session(s) (at least 1)');
  assert.equal(stateOf(d), 'state normal: 2 waiting (a label; no limit depends on it)');
  // The fixture capacity file of the 96 shape carries exactly these limits and reasons.
  const m = fx.machineCapacityFile();
  assert.deepEqual(d.limits, m.limits);
  assert.deepEqual(d.reasons, m.reasons);
  assert.deepEqual(d.inputs.agent_cost, m.inputs.agent_cost);
});

const agentCostLib = require('./agent-cost.cjs');
const idle32 = (over = {}) => fx.deepMerge(JSON.parse(JSON.stringify(fx.IDLE_32_READING)), over);

test('96-04 3. running agents are inside the baseline: IDLE_32 with 3 running in 4 sessions gives 17 more + 3 running = 20, share 5', () => {
  const d = derive(idle32({ agents: { running: 3, by_session: {}, sessions: 4, dead: [] } }));
  assert.equal(d.limits.agents_total, 20);
  assert.equal(d.limits.agents_per_session, 5);
  assert.ok(totalOf(d).endsWith('= 17 more + 3 running'), totalOf(d));
  assert.equal(agentsOf(d), 'agents_per_session 5: share of 20 across 4 session(s) (at least 1)');
});

test('96-04 4. with 8 samples from A and B (p90 702 MiB) IDLE_32 gives 25 more at 0.7 per agent; agent_bytes is the p90', () => {
  const lines = [...fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A), ...fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B)];
  const agentStats = agentCostLib.agentCostStats(lines, { now: Date.parse('2026-12-28T13:00:00.000Z') });
  const d = derive(idle32(), { agentStats });
  assert.equal(d.limits.agent_bytes, 702 * 1048576);
  assert.equal(d.limits.agents_total, 25);
  assert.ok(totalOf(d).includes(' / 0.7 per agent (p90 of 8 samples) = 25 more + 0 running'), totalOf(d));
});

test('96-04 4b. a default_agent_mem_gib of 0, -1 or "1" is ignored: the 1 GiB default gives 17 more and the reason says why', () => {
  for (const [bad, text] of [[0, '0'], [-1, '-1'], ['1', '"1"']]) {
    const d = derive(idle32(), { config: config({ default_agent_mem_gib: bad }) });
    assert.equal(d.limits.agents_total, 17, String(bad));
    assert.ok(totalOf(d).endsWith(`= 17 more + 0 running; default_agent_mem_gib ignored (default_agent_mem_gib ${text} is not a number > 0)`), totalOf(d));
  }
});

test('96-04 5. edge: an old-script holder (no admit_bytes) of 2.0 GiB counts at the heavy admit size 5.0; one above its admit counts at its rss', () => {
  const old = idleReading({ slots: { heavy: [fx.holder({ plugin: false, admit_bytes: null, rss_bytes: 2 * GIB })], light: [], held_rss_bytes: 2 * GIB } });
  assert.equal(derive(old).inputs.jobs, 5 * GIB);
  const big = idleReading({ slots: { heavy: [fx.holder({ rss_bytes: 6 * GIB })], light: [], held_rss_bytes: 6 * GIB } });
  assert.equal(derive(big).inputs.jobs, 6 * GIB);
  assert.ok(totalOf(derive(big)).includes(' - 6.0 running jobs at admit size)'), totalOf(derive(big)));
});

test('96-04 6. critical pressure on IDLE_32 with 2 running: 17 more by memory, but critical allows 0 more: total 2', () => {
  const d = derive(idle32({ memory: { pressure: 'critical' }, agents: { running: 2, by_session: {}, sessions: 1, dead: [] } }));
  assert.equal(d.limits.agents_total, 2);
  assert.ok(totalOf(d).endsWith('= 17 more; critical memory pressure allows 0 more + 2 running'), totalOf(d));
});

test('96-04 7. failure: free below zero (four holders on the 12-28 reading) gives a negative more, agents_total 0, share 1', () => {
  const swapped = fx.deepMerge(fx.reading({ slots: { heavy: holders(4, 3 * GIB), light: [], held_rss_bytes: 12 * GIB } }), { swap: { swapouts_bytes: 100 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } };
  const d = derive(swapped, { previous: hourOld });
  assert.ok(d.inputs.free_for_agents < 0);
  assert.match(totalOf(d), /^agents_total 0: free -\d+\.\d GiB .* = -\d+ more \+ 0 running$/);
  assert.equal(d.limits.agents_total, 0);
  assert.equal(d.limits.agents_per_session, 1);
});

test('96-04 8. a configured max_agents_per_session 2 caps the share with a ceiling reason; unset, no ceiling text', () => {
  const capped = derive(idleReading(), { config: config({ max_agents_per_session: 2 }) });
  assert.equal(capped.limits.agents_per_session, 2);
  assert.equal(agentsOf(capped), 'agents_per_session 2: share of 17 across 1 session(s) (at least 1); ceiling 2 (max_agents_per_session)');
  assert.equal(capped.limits.agents_total, 17, 'the ceiling is per session; the machine total stays');
  assert.ok(!agentsOf(derive(idleReading())).includes('ceiling'));
});

test('96-04 9. overrides: agents_total=5 replaces the total, agents_per_session=2 the share; writeOverride takes agents_total; null memory carries no agents_total; LIMIT_KEYS is explicit', (t) => {
  const live = { expires_at: '2026-12-28T16:00:00.000Z', set_by: 'mark', reason: 'soak' };
  const total = derive(idleReading(), { override: { ...live, agents_total: 5 } });
  assert.equal(total.limits.agents_total, 5);
  assert.equal(total.derived.agents_total, 17, 'derived keeps the machine\'s own number');
  assert.ok(total.reasons.some((x) => /^override by mark until \d\d:\d\d: soak$/.test(x)), total.reasons.join('\n'));
  const share = derive(idleReading(), { override: { ...live, agents_per_session: 2 } });
  assert.deepEqual([share.limits.agents_per_session, share.limits.agents_total], [2, 17]);

  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const rec = capacity.writeOverride({ home: h.home, env: {}, fs, now: () => NOW }, { values: { agents_total: 4 }, set_by: fx.SESSION_B.id, reason: 'soak' });
  assert.equal(rec.agents_total, 4);
  assert.equal(capacity.readOverride({ home: h.home, env: {}, fs, now: () => NOW }).agents_total, 4);

  const nullMemory = derive(fx.reading({ memory: { total_bytes: null, available_bytes: null, available_pct: null, pressure: null } }));
  const { admit_bytes, ...rest } = nullMemory.limits;
  assert.ok(admit_bytes);
  assert.deepEqual(rest, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
  assert.equal('agents_total' in nullMemory.limits, false, 'absent, not 0: the gate admits per session');
  assert.deepEqual(capacity.LIMIT_KEYS, ['heavy_slots', 'light_slots', 'agents_per_session', 'agents_total']);
  assert.deepEqual(capacity.DEFAULT_LIMITS, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
});

test('96-04 10. isolation, runCheck: A\'s 2 and B\'s 3 agents add 5 running; 8 samples (5 from A, 3 from B) set the cost; the same record whichever session runs it', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  const paths = resourcePaths({ home: h.home });
  fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: fx.SESSION_A.id, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3 },
    ],
    { now: NOW },
  );
  const at = '2026-12-28T11:00:00.000Z';
  for (const line of [...fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A, { at }), ...fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B, { at })]) {
    history.appendHistory('agents', line, { paths, fs, now: () => NOW });
  }
  const as = (session) => capacity.runCheck(checkOpts(h, { env: { CLAUDE_CODE_SESSION_ID: session.id } }));
  const a = as(fx.SESSION_A);
  assert.deepEqual(a.inputs.agents.by_session, { [fx.SESSION_A.id]: 2, [fx.SESSION_B.id]: 3 });
  assert.equal(a.inputs.agent_cost.n, 8);
  assert.equal(a.inputs.agent_cost.source, 'samples');
  assert.ok(a.reasons.find((x) => x.startsWith('agents_total')).endsWith(' more + 5 running'), JSON.stringify(a.reasons));
  const more = Math.floor(a.inputs.free_for_agents / a.inputs.agent_cost.bytes + 1e-9);
  assert.equal(a.limits.agents_total, 5 + more);
  const b = as(fx.SESSION_B);
  const pick = (r) => ({ limits: r.limits, reasons: r.reasons, agents: r.inputs.agents, cost: r.inputs.agent_cost });
  assert.deepEqual(pick(a), pick(b));
  // Schema 1 with only added fields: every key of the 3.4.0 record and of its limits is still there.
  const written = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.equal(written.schema, 1);
  for (const key of Object.keys(fx.capacityFile())) assert.ok(key in written, key);
  for (const key of Object.keys(fx.capacityFile().limits)) assert.ok(key in written.limits, key);
  assert.ok(Number.isInteger(written.limits.agents_per_session) && written.limits.agents_per_session >= 1);
});

// ─── TRD 96-05: readCapacity({inline}) takes a light reading when there is no usable check ───

function inlineHome(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  return { h, paths: resourcePaths({ home: h.home }) };
}

function readInline(h, seams, more = {}) {
  return capacity.readCapacity({ home: h.home, env: {}, fs, now: () => NOW, inline: true, ...seams, ...more });
}

const toolCalls = (seams, cmd) => seams.calls.filter((c) => c.cmd === cmd);

test('96-05 1. no file: one light reading (one sysctl, no du, no docker system df) is written as the check; limits from the idle machine', (t) => {
  const { h, paths } = inlineHome(t);
  const m = fx.machineSeams();
  const rc = readInline(h, m);
  assert.equal(toolCalls(m, 'sysctl').length, 1);
  assert.deepEqual(toolCalls(m, 'sysctl')[0].args, fx.SYSCTL_ARGV);
  assert.equal(toolCalls(m, 'du').length, 0);
  assert.ok(!m.calls.some((c) => c.cmd === 'docker' && c.args.includes('df')), JSON.stringify(m.calls));
  const written = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.equal(written.schema, 1);
  assert.equal(written.kind, 'light');
  assert.equal(history.readHistory('capacity', { paths, fs, now: () => NOW, sinceMs: HOUR }).length, 1);
  assert.deepEqual([rc.missing, rc.stale], [false, false]);
  assert.deepEqual({ ...rc.inline, took_ms: typeof rc.inline.took_ms }, { taken: true, why: 'no capacity check', took_ms: 'number' });
  assert.equal(rc.capacity.checked_at, written.checked_at);
  assert.deepEqual([rc.limits.heavy_slots, rc.limits.agents_total], [4, 17]);
});

test('96-05 2. a 26 h old file is replaced by a reading (capacity check 26h old); a corrupt file reads as no capacity check', (t) => {
  const { h, paths } = inlineHome(t);
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(NOW - 26 * HOUR).toISOString() })));
  const m = fx.machineSeams();
  const rc = readInline(h, m);
  assert.deepEqual([rc.inline.taken, rc.inline.why], [true, 'capacity check 26h old']);
  assert.equal(JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8')).checked_at, new Date(NOW).toISOString());
  fs.writeFileSync(paths.capacityFile, '{bad');
  const again = readInline(h, fx.machineSeams());
  assert.deepEqual([again.inline.taken, again.inline.why], [true, 'no capacity check']);
});

test('96-05 3. edge: a file 30 min or 2 h old is never re-read inline (2 h stays stale for the lazy refresh)', (t) => {
  const { h, paths } = inlineHome(t);
  for (const [minutes, stale] of [[30, false], [120, true]]) {
    fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(NOW - minutes * 60000).toISOString() })));
    const m = fx.machineSeams();
    const rc = readInline(h, m);
    assert.equal(m.calls.length, 0, `${minutes} min`);
    assert.deepEqual([rc.missing, rc.stale, rc.inline.taken], [false, stale, false]);
    assert.equal(rc.limits.heavy_slots, 2);
  }
});

test('96-05 4. edge: without inline (doctor, the slots view, the refresh) a missing file is the fixed fallback with no exec call', (t) => {
  const { h } = inlineHome(t);
  const m = fx.machineSeams();
  const rc = capacity.readCapacity({ home: h.home, env: {}, fs, now: () => NOW, ...m });
  assert.equal(m.calls.length, 0);
  assert.equal(rc.missing, true);
  assert.deepEqual(rc.inline, { taken: false, why: 'not asked' });
  assert.equal(rc.limits.heavy_slots, 2);
});

test('96-05 5. AOFORGE_RESOURCES_NO_REFRESH=1 turns the reading off: no exec call, the fixed fallback with no agents_total key', (t) => {
  const { h, paths } = inlineHome(t);
  const m = fx.machineSeams();
  const rc = readInline(h, m, { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } });
  assert.equal(m.calls.length, 0);
  const { admit_bytes, ...rest } = rc.limits;
  assert.ok(admit_bytes);
  assert.deepEqual(rest, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
  assert.equal('agents_total' in rc.limits, false);
  assert.deepEqual(rc.inline, { taken: false, why: 'off' });
  assert.equal(fs.existsSync(paths.capacityFile), false);
});

test('96-05 6. failure: a reading whose memory source fails is written with the fallback reason; runCheck throwing gives why failed; never a throw', (t) => {
  const { h, paths } = inlineHome(t);
  const rc = readInline(h, fx.failingMachineSeams());
  const written = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.ok(written.reasons.includes('memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session'), JSON.stringify(written.reasons));
  assert.deepEqual([rc.limits.heavy_slots, rc.limits.light_slots, rc.limits.agents_per_session], [2, 1, 1]);
  assert.equal('agents_total' in rc.limits, false);

  const stateDir = path.dirname(paths.capacityFile);
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.writeFileSync(stateDir, 'not a dir');
  let thrown = null;
  let failed;
  try {
    failed = readInline(h, fx.machineSeams());
  } catch (err) {
    thrown = err;
  }
  assert.equal(thrown, null);
  assert.equal(failed.inline.taken, false);
  assert.equal(failed.inline.why, 'failed');
  assert.match(failed.inline.error, /\S/);
  assert.deepEqual([failed.limits.heavy_slots, failed.limits.light_slots, failed.limits.agents_per_session], [2, 1, 1]);
  assert.equal('agents_total' in failed.limits, false);
});

test('96-05 7. the capacity file is written through capacity.json.<pid>.tmp and no temp file is left', (t) => {
  const { h, paths } = inlineHome(t);
  const renames = [];
  const watched = { ...fs, renameSync: (from, to) => (renames.push([from, to]), fs.renameSync(from, to)) };
  readInline(h, fx.machineSeams(), { fs: watched });
  assert.deepEqual(
    renames.filter(([, to]) => to === paths.capacityFile),
    [[`${paths.capacityFile}.${process.pid}.tmp`, paths.capacityFile]],
  );
  assert.deepEqual(fs.readdirSync(path.dirname(paths.capacityFile)).filter((n) => n.startsWith('capacity.json') && n.endsWith('.tmp')), []);
});

test('96-05 8. session B\'s live override heavy_slots=1 applies over the inline-derived limits and names B', (t) => {
  const { h } = inlineHome(t);
  capacity.writeOverride({ home: h.home, env: {}, fs, now: () => NOW }, { values: { heavy_slots: 1 }, set_by: fx.SESSION_B.id, reason: 'B build' });
  const rc = readInline(h, fx.machineSeams());
  assert.equal(rc.inline.taken, true);
  assert.equal(rc.capacity.derived_limits.heavy_slots, 4);
  assert.equal(rc.limits.heavy_slots, 1);
  assert.equal(rc.override.set_by, fx.SESSION_B.id);
});
