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
// TRD 98-03 (case 11): every runCheck and inline case passes fakeExec or fx.machineSeams; this guard records any call
// that would have reached the real machine. Its check is the last test in the file.
const realExecGuard = fx.forbidRealExec();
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
// TRD 98-03 (named change, was agents 17): agents_total is 0 running + 1 more with every signal clear, the share 1.
test('6. an idle machine gives heavy 4 (from memory), light 1, agents 1, state idle', () => {
  const r = derive(idleReading());
  assert.equal(r.limits.heavy_slots, 4);
  assert.ok(r.reasons[0].endsWith('= 4; at most 10 cpus'), r.reasons[0]);
  assert.equal(r.limits.light_slots, 1);
  assert.equal(r.limits.agents_per_session, 1);
  assert.equal(r.reasons.find((x) => x.startsWith('agents_per_session')), 'agents_per_session 1: share of 1 across 1 session(s) (at least 1)');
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
  // TRD 98-03 (named change, was 13): the swap signal fails at 1.5 GiB/h, so agents_total is 0 and the share 1.
  assert.equal(grew.limits.agents_per_session, 1);
  assert.equal(grew.limits.agents_total, 0);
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
  // TRD 98-03 (named change, was share 8): agents_total 1 (every signal clear), the share 1.
  assert.equal(d.limits.agents_per_session, 1);
  assert.equal(agentsOf(d), 'agents_per_session 1: share of 1 across 1 session(s) (at least 1)');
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

test('95-06 7. warn with 2.1 GiB more swapped out than 60 min earlier: heavy 1, the warn counts with the rate, busy, share 1 (98-03; 96-04 had 5)', () => {
  const r = sticky();
  const d = deriveSticky(r, { previous: windowOf(r, 60, { swapouts: 2.1 * GIB }) });
  assert.equal(d.limits.heavy_slots, 1);
  assert.equal(heavyOf(d), `${STICKY_BUDGET.replace('heavy_slots 2', 'heavy_slots 1')}; -1 memory pressure warn with swap growing 2.1 GiB/h; at most 10 cpus`);
  assert.equal(d.state, 'busy');
  // TRD 96-04 (named change, was 1 for busy): the share, 9.3 - 3.3 held back - 0.4 jobs = 5.6 GiB free; the state
  // text moved to its label line.
  // TRD 98-03 (named change, was 5): the swap signal fails at 2.1 GiB/h, so agents_total is 0 and the share 1.
  assert.equal(d.limits.agents_per_session, 1);
  assert.equal(d.limits.agents_total, 0);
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

// ─── TRD 96-04: the share, the state as a label; TRD 98-03: agents_total from backpressure (cases 1-8) ───
//
// TRD 98-03 (named change): 96-04 1-8 and 4b pinned the free/cost division (totals 0, 8, 20, 25, 17, 2). The
// division is gone: agents_total = the agents running at the reading + 1 when every backpressure signal is clear,
// else + 0. Those cases became 98-03 1-8 below; the per-agent cost stays in the record as information.

const totalOf = (d) => d.reasons.find((x) => x.startsWith('agents_total'));

/** Case 5's 12-28 reading: two holders (rss 3.0, admit 5.0 each) and 2.0 GiB swapped out over the hour. */
function twoHolderSwapping() {
  const swapped = fx.deepMerge(busyReading(true), { swap: { swapouts_bytes: 100 * GIB } });
  const hourOld = { at: '2026-12-28T11:00:00.000Z', swap: { ...fx.reading().swap, swapouts_bytes: 98 * GIB } };
  return derive(swapped, { previous: hourOld });
}

const agentCostLib = require('./agent-cost.cjs');
const idle32 = (over = {}) => fx.deepMerge(JSON.parse(JSON.stringify(fx.IDLE_32_READING)), over);
const LIVE = { expires_at: '2026-12-28T16:00:00.000Z', set_by: 'mark', reason: 'soak' };

test('98-03 1 (96-04 2). the sticky 12-29 reading: agents_total 1, 0 running + 1 more with every signal clear; the share 1; the 98 fixture record', () => {
  const d = deriveSticky(sticky());
  assert.equal(
    totalOf(d),
    'agents_total 1: 0 running + 1 more (every signal clear: heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); ' +
      'swap rate unknown (no reading 10 min to 3 h old); load1 3.18 under 10 cpus; light queue 0 waiting (not a signal))',
  );
  assert.equal(agentsOf(d), 'agents_per_session 1: share of 1 across 1 session(s) (at least 1)');
  assert.equal(stateOf(d), 'state normal: 2 waiting (a label; no limit depends on it)');
  assert.deepEqual([d.limits.heavy_slots, d.limits.light_slots], [2, 2]);
  assert.deepEqual([d.inputs.backpressure.clear, d.inputs.backpressure.room, d.inputs.backpressure.failed], [true, 1, []]);
  // F5's other half: the fixture capacity file of the 98 shape carries exactly these limits, reasons and signals.
  const b = fx.backpressureCapacityFile();
  assert.deepEqual(d.limits, b.limits);
  assert.deepEqual(d.reasons, b.reasons);
  assert.deepEqual(d.state, b.state);
  assert.deepEqual(d.inputs.agent_cost, b.inputs.agent_cost);
  assert.deepEqual(d.inputs.agents, b.inputs.agents);
  assert.deepEqual(d.inputs.backpressure, b.inputs.backpressure);
});

test('98-03 2 (96-04 1). the 12-28 two-holder reading with swap written out at 2.0 GiB/h over 60m: agents_total 0, held back by swap; share 1', () => {
  const d = twoHolderSwapping();
  assert.equal(
    totalOf(d),
    'agents_total 0: 0 running + 0 more (held back: swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); ' +
      'signals: heavy queue 0 waiting for 2 slot(s) (2 held); memory pressure warn (not critical); swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); ' +
      'load1 5.75 under 10 cpus; light queue 0 waiting (not a signal))',
  );
  assert.deepEqual([d.limits.agents_total, d.limits.agents_per_session], [0, 1]);
  assert.deepEqual([d.inputs.backpressure.clear, d.inputs.backpressure.room, d.inputs.backpressure.failed], [false, 0, ['swap']]);
  assert.equal(stateOf(d), 'state busy: memory pressure warn with swap growing 2.0 GiB/h (a label; no limit depends on it)');
  // Information only: the cost and the jobs at their admit size are still recorded.
  assert.equal(d.limits.agent_bytes, GIB);
  assert.equal(d.inputs.jobs, 10 * GIB);
});

test('98-03 3 (96-04 3). running agents: IDLE_32 with 3 running in 4 sessions gives 3 + 1 = 4, share 1; load1 12 gives 3 + 0', () => {
  const running = { agents: { running: 3, by_session: {}, sessions: 4, dead: [] } };
  const d = derive(idle32(running));
  assert.deepEqual([d.limits.agents_total, d.limits.agents_per_session], [4, 1]);
  assert.ok(totalOf(d).startsWith('agents_total 4: 3 running + 1 more (every signal clear: '), totalOf(d));
  assert.equal(agentsOf(d), 'agents_per_session 1: share of 4 across 4 session(s) (at least 1)');
  const loaded = derive(idle32({ ...running, cpu: { load1: 12 } }));
  assert.equal(loaded.limits.agents_total, 3);
  assert.ok(totalOf(loaded).startsWith('agents_total 3: 3 running + 0 more (held back: load1 12.00 at or above 10 cpus; signals: '), totalOf(loaded));
});

test('98-03 4. backlog at the reading: 5 waiting for heavy 4 holds back; 2 waiting under a live override heavy_slots=1 holds back too', () => {
  const backlog = derive(idle32({ queue: { heavy: 5, light: 0 } }));
  assert.equal(backlog.limits.heavy_slots, 4);
  assert.equal(backlog.limits.agents_total, 0);
  assert.ok(totalOf(backlog).startsWith('agents_total 0: 0 running + 0 more (held back: heavy queue 5 waiting for 4 slot(s) (0 held), more than the slots; signals: '), totalOf(backlog));
  const two = idle32({ queue: { heavy: 2, light: 0 } });
  assert.equal(derive(two).limits.agents_total, 1, 'the derived heavy 4 is clear for 2 waiting');
  const overridden = derive(two, { override: { ...LIVE, heavy_slots: 1 } });
  assert.equal(overridden.limits.heavy_slots, 1);
  assert.equal(overridden.limits.agents_total, 0);
  assert.equal(overridden.derived.agents_total, 0, 'the signals are evaluated against the slots in force');
  assert.ok(totalOf(overridden).includes('held back: heavy queue 2 waiting for 1 slot(s) (0 held), more than the slots;'), totalOf(overridden));
  // A configured max_heavy_slots clamps the override's slots, as applyOverride does.
  const clamped = derive(idle32({ queue: { heavy: 3, light: 0 } }), { override: { ...LIVE, heavy_slots: 9 }, config: config({ max_heavy_slots: 2 }) });
  assert.ok(totalOf(clamped).includes('held back: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots;'), totalOf(clamped));
});

test('98-03 5 (96-04 6). critical pressure holds back (total = running, heavy 1); load1 10.00 on 10 cpus holds back', () => {
  const d = derive(idle32({ memory: { pressure: 'critical' }, agents: { running: 2, by_session: {}, sessions: 1, dead: [] } }));
  assert.equal(d.limits.heavy_slots, 1);
  assert.equal(d.limits.agents_total, 2);
  assert.ok(totalOf(d).startsWith('agents_total 2: 2 running + 0 more (held back: memory pressure critical; signals: '), totalOf(d));
  const atCores = derive(idle32({ cpu: { load1: 10 } }));
  assert.equal(atCores.limits.agents_total, 0);
  assert.ok(totalOf(atCores).includes('(held back: load1 10.00 at or above 10 cpus; signals: '), totalOf(atCores));
});

test('98-03 6 (96-04 4, 4b, 5, 7). the division is gone: samples, no samples, a bad default and 10 heavy holders all give agents_total 1', () => {
  const lines = [...fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A), ...fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B)];
  const agentStats = agentCostLib.agentCostStats(lines, { now: Date.parse('2026-12-28T13:00:00.000Z') });
  const sampled = derive(idle32(), { agentStats });
  const none = derive(idle32());
  const bad = derive(idle32(), { config: config({ default_agent_mem_gib: 0 }) });
  const crowded = derive(idle32({ slots: { heavy: holders(10, 3 * GIB), light: [], held_rss_bytes: 30 * GIB } }));
  for (const [name, d] of Object.entries({ sampled, none, bad, crowded })) {
    assert.equal(d.limits.agents_total, 1, name);
    assert.ok(!totalOf(d).includes('per agent'), `${name}: no division in the reason: ${totalOf(d)}`);
    assert.ok(Number.isFinite(d.inputs.jobs) && Number.isFinite(d.inputs.free_for_agents), name);
  }
  assert.equal(sampled.limits.agent_bytes, 702 * 1048576);
  assert.equal(none.limits.agent_bytes, GIB);
  assert.equal(bad.inputs.agent_cost.ignored, 'default_agent_mem_gib 0 is not a number > 0');
  assert.ok(!totalOf(bad).includes('ignored'), 'the ignored default is information in inputs.agent_cost, not in the reason');
  assert.ok(crowded.inputs.free_for_agents < 0, 'the old rule would have given 0 more');
  assert.ok(totalOf(crowded).includes('heavy queue 0 waiting for '), totalOf(crowded));
});

test('98-03 7 (96-04 8). overrides: agents_total is a ceiling (min); agents_per_session replaces the share; max_agents_per_session caps the share', () => {
  const twoRunning = idle32({ agents: { running: 2, by_session: {}, sessions: 1, dead: [] } });
  const five = derive(twoRunning, { override: { ...LIVE, agents_total: 5 } });
  assert.deepEqual([five.limits.agents_total, five.derived.agents_total], [3, 3], 'min of 3 and 5: an override never raises it');
  const one = derive(twoRunning, { override: { ...LIVE, agents_total: 1 } });
  assert.deepEqual([one.limits.agents_total, one.derived.agents_total], [1, 3]);
  const share = derive(twoRunning, { override: { ...LIVE, agents_per_session: 2 } });
  assert.deepEqual([share.limits.agents_per_session, share.derived.agents_per_session, share.limits.agents_total], [2, 3, 3]);
  const capped = derive(idle32({ agents: { running: 4, by_session: {}, sessions: 1, dead: [] } }), { config: config({ max_agents_per_session: 2 }) });
  assert.equal(capped.limits.agents_total, 5);
  assert.equal(capped.limits.agents_per_session, 2);
  assert.equal(agentsOf(capped), 'agents_per_session 2: share of 5 across 1 session(s) (at least 1); ceiling 2 (max_agents_per_session)');
  assert.ok(!agentsOf(derive(idle32())).includes('ceiling'));
  // readCapacity re-applies the live override on derived_limits with the same rule.
  const limits = capacity.applyOverride({ agents_total: 3 }, [], { ...LIVE, agents_total: 5 }, config(), NOW).limits;
  assert.equal(limits.agents_total, 3);
  assert.equal(capacity.applyOverride({ heavy_slots: 2 }, [], { ...LIVE, agents_total: 5 }, config(), NOW).limits.agents_total, 5, 'no derived number: the override is the value');
});

test('98-03 8. null memory keeps the fixed fallback: no agents_total key and no inputs.backpressure; LIMIT_KEYS and DEFAULT_LIMITS unchanged', () => {
  const d = derive(fx.reading({ memory: { total_bytes: null, available_bytes: null, available_pct: null, pressure: null } }));
  const { admit_bytes, ...rest } = d.limits;
  assert.ok(admit_bytes);
  assert.deepEqual(rest, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
  assert.equal('agents_total' in d.limits, false);
  assert.equal('backpressure' in d.inputs, false);
  assert.deepEqual(capacity.LIMIT_KEYS, ['heavy_slots', 'light_slots', 'agents_per_session', 'agents_total']);
  assert.deepEqual(capacity.DEFAULT_LIMITS, { heavy_slots: 2, light_slots: 1, agents_per_session: 1 });
});

// TRD 98-03 (named change, was "agents_total=5 replaces the total" with limits 5 and derived 17): an override
// agents_total is a ceiling, so on the idle reading (derived 1) the limit stays 1; agents_per_session=2 gives [2, 1].
test('96-04 9. overrides: agents_total=5 caps the total (stays 1), agents_per_session=2 the share; writeOverride takes agents_total; null memory carries no agents_total; LIMIT_KEYS is explicit', (t) => {
  const live = { expires_at: '2026-12-28T16:00:00.000Z', set_by: 'mark', reason: 'soak' };
  const total = derive(idleReading(), { override: { ...live, agents_total: 5 } });
  assert.equal(total.limits.agents_total, 1);
  assert.equal(total.derived.agents_total, 1, 'derived keeps the machine\'s own number');
  assert.ok(total.reasons.some((x) => /^override by mark until \d\d:\d\d: soak$/.test(x)), total.reasons.join('\n'));
  const share = derive(idleReading(), { override: { ...live, agents_per_session: 2 } });
  assert.deepEqual([share.limits.agents_per_session, share.limits.agents_total], [2, 1]);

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
  // TRD 98-03 (named change, was " more + 5 running" and 5 + the division): running + room, room 1 with every signal
  // clear on the idle fake Mac.
  assert.ok(a.reasons.find((x) => x.startsWith('agents_total')).startsWith('agents_total 6: 5 running + 1 more (every signal clear: '), JSON.stringify(a.reasons));
  assert.equal(a.limits.agents_total, 5 + a.inputs.backpressure.room);
  assert.equal(a.limits.agents_total, 6);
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

// ─── TRD 98-03: runCheck's record is schema 1 with only added fields, and the machine's (cases 9-10) ───

/** runCheck on the idle fake Mac (fx.machineSeams: 70 % free, 10 cpus, heavy 4) in `h`, as session `sessionId`. */
function idleCheck(h, sessionId) {
  return capacity.runCheck({ home: h.home, env: sessionId ? { CLAUDE_CODE_SESSION_ID: sessionId } : {}, fs, now: () => NOW, kind: 'light', ...fx.machineSeams() });
}

test('98-03 9. schema: runCheck on the idle fake Mac writes schema 1 with every key of the 3.4.0 and 96 records, plus inputs.backpressure', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  idleCheck(h);
  const written = JSON.parse(fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8'));
  assert.equal(written.schema, 1);
  for (const old of [fx.capacityFile(), fx.machineCapacityFile()]) {
    for (const key of Object.keys(old)) assert.ok(key in written, `top level ${key}`);
    for (const key of Object.keys(old.limits)) assert.ok(key in written.limits, `limits ${key}`);
    for (const key of Object.keys(old.inputs || {})) assert.ok(key in written.inputs, `inputs ${key}`);
  }
  for (const key of ['jobs', 'free_for_agents', 'agents', 'agent_cost', 'backpressure']) assert.ok(key in written.inputs, `inputs ${key}`);
  assert.deepEqual(Object.keys(written.inputs.backpressure), ['clear', 'room', 'failed', 'signals', 'light', 'text', 'failed_text']);
  assert.deepEqual([written.limits.heavy_slots, written.limits.agents_total, written.limits.agents_per_session], [4, 1, 1]);
  assert.equal(written.limits.agent_bytes, GIB);
});

test('98-03 10. isolation, runCheck: A\'s 2 and B\'s 3 agents, B\'s 2 live waiters: running 5, agents_total 6; the same whichever session; dead C adds nothing; no registry written', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  const paths = resourcePaths({ home: h.home });
  const { files } = fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: fx.SESSION_A.id, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3 },
      { sessionId: fx.SESSION_C.id, claudePid: fx.deadPid(), agents: 3 },
    ],
    { now: NOW },
  );
  // B's 2 live heavy waiters (pids alive in this process), and dead C's waiter.
  const waiterFiles = fx.writeWaiters(h.stateDir, 'heavy', [
    { pid: process.pid, session_id: fx.SESSION_B.id },
    { pid: process.ppid, session_id: fx.SESSION_B.id },
  ]);
  const deadWaiter = fx.writeWaiters(h.stateDir, 'heavy', [{ pid: fx.deadPid(), session_id: fx.SESSION_C.id }]);
  const at = '2026-12-28T11:00:00.000Z';
  for (const line of [...fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A, { at }), ...fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B, { at })]) {
    history.appendHistory('agents', line, { paths, fs, now: () => NOW });
  }
  const watched = [files[fx.SESSION_A.id], files[fx.SESSION_B.id], files[fx.SESSION_C.id], ...waiterFiles, ...deadWaiter];
  const before = watched.map((f) => fs.readFileSync(f, 'utf-8'));

  const a = idleCheck(h, fx.SESSION_A.id);
  assert.equal(a.limits.heavy_slots, 4);
  assert.equal(a.inputs.agents.running, 5);
  assert.deepEqual(a.inputs.agents.dead, [fx.SESSION_C.id]);
  assert.equal(a.limits.agents_total, 6);
  assert.equal(a.inputs.backpressure.signals[0].text, 'heavy queue 2 waiting for 4 slot(s) (0 held)');
  assert.ok(a.reasons.find((x) => x.startsWith('agents_total')).startsWith('agents_total 6: 5 running + 1 more (every signal clear: heavy queue 2 waiting for 4 slot(s) (0 held); '));
  assert.equal(a.inputs.agent_cost.n, 8);
  assert.equal(a.inputs.agent_cost.source, 'samples');

  const b = idleCheck(h, fx.SESSION_B.id);
  const pick = (r) => ({ limits: r.limits, reasons: r.reasons, agents: r.inputs.agents, cost: r.inputs.agent_cost, backpressure: r.inputs.backpressure });
  assert.deepEqual(pick(a), pick(b));
  assert.deepEqual(watched.map((f) => fs.readFileSync(f, 'utf-8')), before, 'no registry or queue file was written');

  // The samples change no number: the same machine with no samples gives the same agents_total.
  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  fx.sessionsWithAgents(
    h2.stateDir,
    [
      { sessionId: fx.SESSION_A.id, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3 },
    ],
    { now: NOW },
  );
  fx.writeWaiters(h2.stateDir, 'heavy', [
    { pid: process.pid, session_id: fx.SESSION_B.id },
    { pid: process.ppid, session_id: fx.SESSION_B.id },
  ]);
  const noSamples = idleCheck(h2, fx.SESSION_A.id);
  assert.equal(noSamples.inputs.agent_cost.n, 0);
  assert.equal(noSamples.limits.agents_total, 6);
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
  // TRD 98-03 (named change, was [4, 17]): agents_total is 0 running + 1 more on the idle machine.
  assert.deepEqual([rc.limits.heavy_slots, rc.limits.agents_total], [4, 1]);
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

// TRD 98-03 case 11. Keep this case last (the 95-02 convention).
// ─── TRD 100-02: large light jobs run heavy (the light budget and light_to_heavy) ───

const G = (x) => Math.round(x * GIB);

/** Stats with the light lane's p90 `lightGib` (n 30) and the light-asked runs per label `{label: [p90Gib, n]}`. */
function lightStats(lightGib, labels = {}) {
  const byLightLabel = {};
  for (const [label, [p90, n]] of Object.entries(labels)) byLightLabel[label] = { n, p90_rss: p90 === null ? null : G(p90) };
  return { byLabel: {}, byKind: { light: { n: 30, p90_rss: G(lightGib) } }, byLightLabel };
}

const reasonOf = (r, key) => r.reasons.find((x) => x.startsWith(`${key} `));

test('100-02 3. a label whose light runs measure 2.3 GiB over the 2.08 GiB light budget is listed in light_to_heavy with its reason', () => {
  const r = derive(idleReading(), { stats: lightStats(2.08, { 'go test': [2.3, 6] }) });
  assert.deepEqual(r.limits.light_to_heavy, { 'go test': { p90_rss: G(2.3), n: 6, budget_bytes: G(2.08) } });
  assert.deepEqual(r.derived.light_to_heavy, r.limits.light_to_heavy);
  assert.equal(
    reasonOf(r, 'light_to_heavy'),
    'light_to_heavy 1: go test 2.3 GiB (p90 of 6 light runs) over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)',
  );
  assert.deepEqual(r.inputs.light_budget, { bytes: G(2.08), job_mem_light: G(2.08), default_bytes: G(1.5) });
});

test('100-02 4. the floor: light jobs at 1.1 GiB give a 1.5 GiB budget; a label at 1.4 stays, one at 1.6 moves', () => {
  const r = derive(idleReading(), { stats: lightStats(1.1, { 'dart analyze': [1.4, 10], 'flutter test': [1.6, 10] }) });
  assert.deepEqual(Object.keys(r.limits.light_to_heavy), ['flutter test']);
  assert.equal(r.limits.light_to_heavy['flutter test'].budget_bytes, G(1.5));
  assert.equal(
    reasonOf(r, 'light_to_heavy'),
    'light_to_heavy 1: flutter test 1.6 GiB (p90 of 10 light runs) over the 1.5 GiB light budget (max of 1.1 per light job and 1.5 default_job_mem_gib.light)',
  );
  assert.deepEqual(r.inputs.light_budget, { bytes: G(1.5), job_mem_light: G(1.1), default_bytes: G(1.5) });
});

test('100-02 5. edges: exactly the budget stays; n 4 never moves; no light history writes no light_to_heavy and no reason, the budget at its default', () => {
  const at = derive(idleReading(), { stats: lightStats(2.08, { 'go test': [2.08, 20], 'flutter test': [9, 4] }) });
  assert.equal('light_to_heavy' in at.limits, false);
  assert.equal('light_to_heavy' in at.derived, false);
  assert.equal(reasonOf(at, 'light_to_heavy'), undefined);
  const none = derive(idleReading());
  assert.equal('light_to_heavy' in none.limits, false);
  assert.equal(none.reasons.some((x) => x.startsWith('light_to_heavy')), false);
  assert.deepEqual(none.inputs.light_budget, { bytes: G(1.5), job_mem_light: G(1.5), default_bytes: G(1.5) });
});

test('100-02 6. stable: the moved label\'s runs recorded kind heavy, requested_kind light give the same budget and the same list', () => {
  const asked = (kind) => ({ requested_kind: 'light', kind, at: '2026-12-27T12:00:00.000Z' });
  const base = [...fx.lightRuns('node --test', Array(85).fill(1), { at: '2026-12-27T12:00:00.000Z' }), ...fx.lightRuns('flutter test', Array(8).fill(1.8), { at: '2026-12-27T12:00:00.000Z' })];
  const before = history.jobStats([...base, ...fx.lightRuns('go test', Array(7).fill(2.5), { at: '2026-12-27T12:00:00.000Z' })], { now: NOW });
  const after = history.jobStats([...base, ...fx.lightRuns('go test', Array(7).fill(2.5), asked('heavy'))], { now: NOW });
  const a = derive(idleReading(), { stats: before });
  const b = derive(idleReading(), { stats: after });
  assert.deepEqual(Object.keys(a.limits.light_to_heavy), ['go test']);
  assert.equal(a.inputs.light_budget.bytes, G(1.8));
  assert.deepEqual(b.limits.light_to_heavy, a.limits.light_to_heavy, 'moving go test never pulls flutter test over');
  assert.deepEqual(b.inputs.light_budget, a.inputs.light_budget);
});

test('100-02 7. two labels move, the bigger first in the reason', () => {
  const r = derive(idleReading(), { stats: lightStats(2.08, { 'flutter test': [2.14, 102], 'go test': [2.26, 178], 'node --test': [0.35, 60] }) });
  assert.deepEqual(Object.keys(r.limits.light_to_heavy), ['go test', 'flutter test']);
  assert.equal(
    reasonOf(r, 'light_to_heavy'),
    'light_to_heavy 2: go test 2.3 GiB (p90 of 178 light runs), flutter test 2.1 GiB (p90 of 102 light runs) over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)',
  );
});

test('100-02 8. the fallback path keeps a moved label; an override leaves it; readCapacity returns it in rc.limits; lightToHeavy finds it or null', (t) => {
  const noMem = fx.reading({ memory: { total_bytes: null, available_bytes: null, available_pct: null, pressure: null } });
  const stats = lightStats(2.08, { 'go test': [2.3, 6] });
  const fb = derive(noMem, { stats });
  assert.equal(fb.reasons[0], 'memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session');
  assert.deepEqual(fb.limits.light_to_heavy, { 'go test': { p90_rss: G(2.3), n: 6, budget_bytes: G(2.08) } });
  assert.equal(fb.inputs.light_budget.bytes, G(2.08));
  const override = { heavy_slots: 1, expires_at: new Date(NOW + HOUR).toISOString(), set_by: fx.SESSION_B.id, reason: 'soak' };
  const over = derive(idleReading(), { stats, override });
  assert.equal(over.limits.heavy_slots, 1);
  assert.deepEqual(over.limits.light_to_heavy, fb.limits.light_to_heavy);

  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(fx.promotedCapacityFile({ now: NOW })));
  capacity.writeOverride({ home: h.home, now: () => NOW }, { values: { heavy_slots: 1 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' });
  const rc = capacity.readCapacity({ home: h.home, fs, now: () => NOW });
  assert.equal(rc.limits.heavy_slots, 1);
  assert.deepEqual(rc.limits.light_to_heavy, { 'go test': { p90_rss: G(2.3), n: 178, budget_bytes: G(2.1) } });
  assert.deepEqual(capacity.lightToHeavy(rc.limits, 'go test'), { label: 'go test', p90_rss: G(2.3), n: 178, budget_bytes: G(2.1) });
  assert.equal(capacity.lightToHeavy(rc.limits, 'node --test'), null);
  assert.equal(capacity.lightToHeavy({}, 'go test'), null);
  assert.equal(capacity.lightToHeavy(null, 'go test'), null);
  assert.equal(capacity.lightToHeavy({ light_to_heavy: { 'go test': 'yes' } }, 'go test'), null);
  assert.equal(capacity.lightToHeavy({ light_to_heavy: [] }, 'go test'), null);
});

test('100-02 9. additive: runCheck with a moved label still writes every key of the 98 record, schema 1, plus light_to_heavy and light_budget', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { resourcePaths } = require('./paths.cjs');
  const hctx = { paths: resourcePaths({ home: h.home }), fs, now: () => NOW };
  const at = '2026-12-27T12:00:00.000Z';
  for (const r of [...fx.lightRuns('node --test', Array(50).fill(0.5), { at }), ...fx.lightRuns('go test', [3, 3, 3, 3, 3], { at })]) history.appendHistory('jobs', r, hctx);
  idleCheck(h);
  const written = JSON.parse(fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8'));
  assert.equal(written.schema, 1);
  const bp = fx.backpressureCapacityFile();
  for (const key of Object.keys(bp)) assert.ok(key in written, `top level ${key}`);
  for (const key of Object.keys(bp.limits)) assert.ok(key in written.limits, `limits ${key}`);
  for (const key of Object.keys(bp.inputs)) assert.ok(key in written.inputs, `inputs ${key}`);
  assert.deepEqual(Object.keys(written.limits.light_to_heavy), ['go test']);
  assert.deepEqual(written.derived_limits.light_to_heavy, written.limits.light_to_heavy);
  assert.ok(written.reasons.some((x) => x.startsWith('light_to_heavy 1: go test 3.0 GiB (p90 of 5 light runs) over the 1.5 GiB light budget')), written.reasons.join('\n'));
  assert.equal(written.inputs.light_budget.bytes, G(1.5));
});

test('100-03 12. a running job counts its tree plus its containers at admit: 1 GiB + 2 GiB over a 1.5 GiB admit is 3 GiB; a holder without containers counts as before', () => {
  const withC = fx.holder({ slot: 1, rss_bytes: GIB, containers_bytes: 2 * GIB, admit_bytes: 1.5 * GIB });
  const plain = fx.holder({ slot: 2, pid: 66803, rss_bytes: GIB, admit_bytes: 1.5 * GIB });
  const one = derive(idleReading({ slots: { heavy: [withC], light: [], held_rss_bytes: GIB } }));
  assert.equal(one.inputs.jobs, 3 * GIB);
  const before = derive(idleReading({ slots: { heavy: [plain], light: [], held_rss_bytes: GIB } }));
  assert.equal(before.inputs.jobs, 1.5 * GIB, 'no containers: max(tree, admit) as before');
  const both = derive(idleReading({ slots: { heavy: [withC, plain], light: [], held_rss_bytes: 2 * GIB } }));
  assert.equal(both.inputs.jobs, 4.5 * GIB);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});

// ─── TRD 100-06: the check's hung step, hung.json, the inboxes and the orphan stop ───

test('100-06 16. runCheck (not inline) reads the baseline, writes hung.json and one inbox per session, stops only the orphans (TERM, KILL after 5 s); autoheal off stops nothing; an inline reading takes no hung ps', (t) => {
  const { resourcePaths } = require('./paths.cjs');
  const HUNG = fx.HUNG_PS_ARGV.join(' ');
  const workers = [...Array(12).keys()].map((i) => ({ pid: 2000 + i, ppid: 7002, elapsedS: 7200, cpuS: 3.1, rssKiB: 51200, command: 'node /w/worker.js' }));
  const rows = [
    { pid: 6000, ppid: 1, elapsedS: 30 * 86400, cpuS: 12, rssKiB: 4000, command: '-zsh' },
    { pid: 7001, ppid: 6000, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
    { pid: 6001, ppid: 1, elapsedS: 30 * 86400, cpuS: 11, rssKiB: 4000, command: '-zsh' },
    { pid: 7002, ppid: 6001, elapsedS: 20 * 86400, cpuS: 800, rssKiB: 500000, command: 'claude' },
    ...fx.fsmonitorRows({ claudePid: 7001, n: 1, firstPid: 1000, ageMin: 90 }),
    ...workers,
    { pid: 900, ppid: 1, elapsedS: 5400, cpuS: 0.01, rssKiB: 2048, command: fx.FSMONITOR_WRAPPER },
    { pid: 901, ppid: 900, elapsedS: 5400, cpuS: 0.4, rssKiB: 2048, command: fx.FSMONITOR_GIT },
    { pid: 4000, ppid: 1, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: 'flutter_tester' },
  ];
  const setup = () => {
    const h = fx.makeResourceHome();
    t.after(h.cleanup);
    const paths = resourcePaths({ home: h.home });
    fx.writeClaudeSession(h.home, { pid: 7001, sessionId: fx.SESSION_A.id, name: 'Biz org API' });
    fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session' });
    const baseline = {};
    for (const w of workers) baseline[w.pid] = { start_ms: NOW - 7200000, cpu_s: 3.0, tree_cpu_s: 3.0 };
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(paths.hungFile, JSON.stringify({ schema: 1, at: new Date(NOW - HOUR).toISOString(), sessions: [], baseline }));
    const inner = fakeExec(scenario());
    const hungCalls = [];
    const exec = (cmd, args = [], o = {}) => {
      if (path.basename(String(cmd)) === 'ps' && args.join(' ') === HUNG) {
        hungCalls.push(o.timeout);
        return { status: 0, stdout: fx.procTable(rows), stderr: '' };
      }
      return inner(cmd, args, o);
    };
    const alive = new Set([900, 901, 4000]);
    const kills = [];
    let clock = 0;
    const stop = {
      kill: (pid, sig) => {
        kills.push([pid, sig]);
        if (!alive.has(pid)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
        if (sig === 'SIGKILL' || pid !== 901) alive.delete(pid);
      },
      isAlive: (pid) => alive.has(pid),
      sleepSync: (ms) => { clock += ms; },
      now: () => clock,
    };
    return { h, paths, exec, hungCalls, kills, stop };
  };

  const s = setup();
  const rec = capacity.runCheck({ ...checkOpts(s.h), exec: s.exec, stop: s.stop });
  assert.deepEqual(s.hungCalls, [3000]);
  const b = rec.reading.hung.sessions.find((x) => x.session_id === fx.SESSION_B.id);
  assert.deepEqual([b.count, b.groups[0].rule], [12, 'repeat'], 'the baseline from hung.json');
  assert.deepEqual(rec.reading.hung.orphans_stopped, { count: 2, pids: [901, 4000] });
  assert.equal(rec.reading.hung.baseline, undefined);
  const written = JSON.parse(fs.readFileSync(s.paths.hungFile, 'utf-8'));
  assert.equal(written.schema, 1);
  assert.deepEqual(written.baseline[2000], { start_ms: NOW - 7200000, cpu_s: 3.1, tree_cpu_s: 3.1 });
  assert.deepEqual(fs.readdirSync(s.paths.stateDir).filter((n) => n.endsWith('.tmp')), []);
  assert.deepEqual(s.kills.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p), [900, 901, 4000]);
  assert.deepEqual(s.kills.filter(([, sig]) => sig === 'SIGKILL').map(([p]) => p), [901]);
  for (const p of [1000, 1001, 7001, 7002, ...workers.map((w) => w.pid)]) assert.ok(!s.kills.some(([k]) => k === p), `pid ${p} has a live session up its chain`);
  const inbox = (sid) => JSON.parse(fs.readFileSync(path.join(s.paths.noticesDir, `${sid}.json`), 'utf-8'));
  assert.deepEqual(inbox(fx.SESSION_A.id).findings.map((f) => [f.rule, f.pid]), [['fsmonitor', 1001]]);
  assert.deepEqual(new Set(inbox(fx.SESSION_B.id).findings.map((f) => f.rule)), new Set(['repeat']));
  assert.equal(inbox(fx.SESSION_B.id).findings.length, 12);
  assert.ok(inbox(fx.SESSION_A.id).findings.every((f) => f.fp.startsWith(`${fx.SESSION_A.id}|`)));
  assert.deepEqual(fs.readdirSync(s.paths.noticesDir).filter((n) => n.endsWith('.seen.json')), [], 'the check delivers nothing');

  const off = setup();
  fs.writeFileSync(off.paths.globalConfigFile, JSON.stringify({ resources: { autoheal: 'off' } }));
  const offRec = capacity.runCheck({ ...checkOpts(off.h), exec: off.exec, stop: off.stop });
  assert.deepEqual(off.kills, []);
  assert.deepEqual(offRec.reading.hung.orphans_stopped, { count: 0, pids: [] });
  assert.equal(offRec.reading.hung.orphaned.count, 2, 'still reported');

  const inline = setup();
  fs.rmSync(inline.paths.hungFile);
  capacity.readCapacity({ ...checkOpts(inline.h), exec: inline.exec, stop: inline.stop, inline: true });
  assert.deepEqual(inline.hungCalls, []);
  assert.equal(fs.existsSync(inline.paths.hungFile), false);
  assert.equal(fs.existsSync(inline.paths.noticesDir), false);
  assert.deepEqual(inline.kills, []);
});
