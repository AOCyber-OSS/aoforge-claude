'use strict';

/**
 * The stuck-holder model (TRD 95-01). Every `ps` and `lsof` answer comes from a fake exec, every home is a temp dir
 * under /private/tmp, every Claude session file is written into it. Nothing here reads the real machine.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const shims = require('../__fixtures__/resource-shims.cjs');
const paths = require('./paths.cjs');
const stuck = require('./stuck.cjs');

const T0 = Date.parse('2026-12-29T14:47:00.000Z');
const MIN = 60000;
const PS_CPU = ['-axo', 'pid=,ppid=,etime=,time='];

function tempHome(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  return h;
}

/** A fake exec whose `ps` prints `rows`; `more` adds other tools (lsof). */
function psExec(rows, more = {}) {
  return shims.fakeExec(shims.makeScenario({ ps: [{ argv: PS_CPU, stdout: fx.psCpuText(rows) }], ...more }));
}

/** An old-script holder known only by its owner line (no meta). */
function oldScript(pid, over = {}) {
  const command = "bash -c 'gen_api.sh && dart pub run build_runner build'";
  return fx.holder({
    slot: 1,
    pid,
    plugin: false,
    label: null,
    kind: 'heavy',
    session_id: null,
    started_at: null,
    admit_bytes: null,
    rss_bytes: null,
    owner_line: `pid ${pid} 13:46 /tmp/wt-b :: ${command}`,
    hhmm: '13:46',
    cwd: '/tmp/wt-b',
    command,
    ...over,
  });
}

function observeAt(h, at, { exec, holders, config, env = {}, platform = 'darwin', procRoot } = {}) {
  return stuck.observe({ home: h.home, env, exec, now: () => at, platform, procRoot, holders, config });
}

test('1. parseCpuTime reads macOS and Linux ps time; junk is null', () => {
  assert.equal(stuck.parseCpuTime('0:00.07'), 0.07);
  assert.equal(stuck.parseCpuTime('909:49.57'), 54589.57);
  assert.equal(stuck.parseCpuTime('00:01:02'), 62);
  assert.equal(stuck.parseCpuTime('1-02:03:04'), 93784);
  assert.equal(stuck.parseCpuTime('abc'), null);
  assert.equal(stuck.parseCpuTime(''), null);
  assert.equal(stuck.parseCpuTime(undefined), null);
});

test('2. parseElapsed reads ps etime as whole seconds; junk is null', () => {
  assert.equal(stuck.parseElapsed('05:12'), 312);
  assert.equal(stuck.parseElapsed('1:02:03'), 3723);
  assert.equal(stuck.parseElapsed('29-23:27:04'), 2590024);
  assert.equal(stuck.parseElapsed('soon'), null);
  assert.equal(stuck.parseElapsed(''), null);
});

test('3. treeOf sums the root and every descendant, keeps the minimum elapsed and the sorted pids; excludeRoot; absent root', () => {
  const rows = fx.processTree({
    root: { pid: 500, elapsedS: 3660, cpuS: 12 },
    children: [
      { pid: 503, elapsedS: 600, cpuS: 0.5 },
      { pid: 502, ppid: 503, elapsedS: 60, cpuS: 0.07 },
    ],
  });
  rows.push({ pid: 900, ppid: 1, etime: '10:00', time: '5:00.00' });
  rows.push({ pid: 'junk', ppid: 'x', etime: '?', time: '?' });
  const map = stuck.parsePsCpu(fx.psCpuText(rows));
  assert.equal(map.size, 4, 'a bad line is skipped');
  assert.deepEqual(map.get(502), { pid: 502, ppid: 503, elapsed_s: 60, cpu_s: 0.07 });
  assert.deepEqual(stuck.treeOf(map, 500), { pids: [500, 502, 503], cpu_s: 12.57, min_elapsed_s: 60 });
  assert.deepEqual(stuck.treeOf(map, 500, { excludeRoot: true }), { pids: [502, 503], cpu_s: 0.57, min_elapsed_s: 60 });
  assert.equal(stuck.treeOf(map, 4242), null);
  assert.deepEqual(stuck.PS_CPU_ARGV, ['-axo', 'pid=,ppid=,etime=,time=']);
});

test('4. first sight of the 12-29 stall (61 min, 0.10 s) is stuck at once, idle since the youngest process started', (t) => {
  const h = tempHome(t);
  const res = observeAt(h, T0, { exec: psExec(fx.STALLED_BUILD_RUNNER), holders: [oldScript(4242)] });
  assert.equal(res.sampled, true);
  assert.equal(res.error, null);
  const v = res.holders[0].stuck;
  assert.equal(v.stuck, true);
  assert.equal(v.cpu_idle_ms, 59 * MIN, 'the dart child started 59 min ago');
  assert.equal(v.output, 'not visible');
  assert.equal(v.output_idle_ms, null);
});

/** A busy old-script tree: zsh 600 -> go 601, both 20 min old, `cpuS` seconds of CPU on the child. */
function busyTree(cpuS) {
  return fx.processTree({ root: { pid: 600, elapsedS: 1200, cpuS: 0.01 }, children: [{ pid: 601, elapsedS: 1200, cpuS }] });
}

test('5. a busy tree is not stuck at first sight; +0.3 s in 16 min is stuck; +2.0 s is progress and restarts the window', (t) => {
  const h = tempHome(t);
  const holders = [oldScript(600)];
  const first = observeAt(h, T0, { exec: psExec(busyTree(12)), holders });
  assert.equal(first.holders[0].stuck.stuck, false);
  assert.equal(first.holders[0].stuck.cpu_idle_ms, 0, 'the window starts at the first observation');

  const idle = observeAt(h, T0 + 16 * MIN, { exec: psExec(busyTree(12.3)), holders });
  assert.equal(idle.sampled, true);
  assert.equal(idle.holders[0].stuck.stuck, true);
  assert.equal(idle.holders[0].stuck.cpu_idle_ms, 16 * MIN);

  const h2 = tempHome(t);
  observeAt(h2, T0, { exec: psExec(busyTree(12)), holders });
  const busy = observeAt(h2, T0 + 16 * MIN, { exec: psExec(busyTree(14)), holders });
  assert.equal(busy.holders[0].stuck.stuck, false);
  assert.equal(busy.holders[0].stuck.cpu_idle_ms, 0, 'the window restarts');
  const later = observeAt(h2, T0 + 30 * MIN, { exec: psExec(busyTree(14.1)), holders });
  assert.equal(later.holders[0].stuck.cpu_idle_ms, 14 * MIN);
  assert.equal(later.holders[0].stuck.stuck, false);
});

test('6. a child that exits between samples (pid set changes, CPU sum drops) is progress: the window restarts', (t) => {
  const h = tempHome(t);
  const holders = [oldScript(600)];
  const three = fx.processTree({
    root: { pid: 600, elapsedS: 1200, cpuS: 0.01 },
    children: [{ pid: 601, elapsedS: 1200, cpuS: 3 }, { pid: 602, elapsedS: 1200, cpuS: 0.2 }],
  });
  observeAt(h, T0, { exec: psExec(three), holders });
  // 602 left (its 0.2 s leave the sum) and nothing else moved.
  const two = observeAt(h, T0 + 16 * MIN, { exec: psExec(three.slice(0, 2)), holders });
  assert.equal(two.holders[0].stuck.stuck, false);
  assert.equal(two.holders[0].stuck.cpu_idle_ms, 0);
  // A new child replaces it with the same CPU sum: the pid set alone changed.
  const swapped = [three[0], three[1], { ...three[2], pid: 603 }];
  const h2 = tempHome(t);
  observeAt(h2, T0, { exec: psExec(three), holders });
  const res = observeAt(h2, T0 + 16 * MIN, { exec: psExec(swapped), holders });
  assert.equal(res.holders[0].stuck.cpu_idle_ms, 0);
});

test('7. a slot re-claimed by another pid or another owner line starts a fresh entry: no idle time is inherited', (t) => {
  const h = tempHome(t);
  const stalled = fx.STALLED_BUILD_RUNNER;
  assert.equal(observeAt(h, T0, { exec: psExec(stalled), holders: [oldScript(4242)] }).holders[0].stuck.stuck, true);
  // The old script finished; a new job (pid 700, busy) took slot1 at once.
  const next = fx.processTree({ root: { pid: 700, elapsedS: 5, cpuS: 0.2 } });
  const reclaimed = observeAt(h, T0 + 2 * MIN, { exec: psExec(next), holders: [oldScript(700)] });
  assert.equal(reclaimed.holders[0].stuck.stuck, false);
  assert.equal(reclaimed.holders[0].stuck.cpu_idle_ms, 0);
  // Same pid, same pid set and the same CPU, but a different owner line (the pid was reused for a new job): fresh.
  const h2 = tempHome(t);
  const old = [{ pid: 4242, ppid: 1, etime: '01:01:00', time: '0:00.05' }];
  assert.equal(observeAt(h2, T0, { exec: psExec(old), holders: [oldScript(4242)] }).holders[0].stuck.stuck, true);
  const young = [{ pid: 4242, ppid: 1, etime: '00:05', time: '0:00.05' }];
  const other = oldScript(4242, { owner_line: 'pid 4242 14:49 /tmp/wt-c :: npm test' });
  const reused = observeAt(h2, T0 + 2 * MIN, { exec: psExec(young), holders: [other] });
  assert.equal(reused.holders[0].stuck.stuck, false);
  assert.equal(reused.holders[0].stuck.cpu_idle_ms, 0);
  // Another pid with the same shape: fresh too.
  const h3 = tempHome(t);
  observeAt(h3, T0, { exec: psExec(old), holders: [oldScript(4242)] });
  const moved = observeAt(h3, T0 + 2 * MIN, {
    exec: psExec([{ pid: 4300, ppid: 1, etime: '00:05', time: '0:00.05' }, { pid: 4242, ppid: 1, etime: '01:03:00', time: '0:00.05' }]),
    holders: [oldScript(4300, { owner_line: 'pid 4300 14:49 /tmp/wt-c :: npm test' })],
  });
  assert.equal(moved.holders[0].stuck.cpu_idle_ms, 0);
});

test('10. cheap: one ps per 60 s machine-wide; a progress.lock 3 s old means no ps; one 11 s old is taken over', (t) => {
  const h = tempHome(t);
  const holders = [oldScript(4242)];
  const exec = psExec(fx.STALLED_BUILD_RUNNER);
  const psCalls = () => exec.calls.filter((c) => c.tool === 'ps').length;
  const a = observeAt(h, T0, { exec, holders });
  const b = observeAt(h, T0 + 30000, { exec, holders });
  assert.equal(psCalls(), 1);
  assert.equal(a.sampled, true);
  assert.equal(b.sampled, false);
  assert.equal(b.holders[0].stuck.stuck, true, 'the second observer answers from progress.json');
  assert.equal(b.holders[0].stuck.cpu_idle_ms, 59 * MIN + 30000);

  const lock = paths.resourcePaths({ home: h.home }).progressLock;
  const at = T0 + 61000;
  fs.mkdirSync(lock);
  fs.utimesSync(lock, (at - 3000) / 1000, (at - 3000) / 1000);
  const held = observeAt(h, at, { exec, holders });
  assert.equal(psCalls(), 1, 'another observer is sampling: no ps');
  assert.equal(held.sampled, false);
  assert.equal(held.holders[0].stuck.stuck, true);
  assert.ok(fs.existsSync(lock), 'a live lock is left to its owner');

  fs.utimesSync(lock, (at - 11000) / 1000, (at - 11000) / 1000);
  const taken = observeAt(h, at, { exec, holders });
  assert.equal(psCalls(), 2, 'a crashed sampler\'s lock is taken over');
  assert.equal(taken.sampled, true);
  assert.equal(fs.existsSync(lock), false, 'released in finally');
});

test('13. resources.stuck_minutes in global-config sets the window: 5 makes 6 idle minutes stuck; the default is 15', (t) => {
  const tree = [{ pid: 800, ppid: 1, etime: '06:00', time: '0:00.20' }];
  const h = tempHome(t);
  fs.writeFileSync(paths.resourcePaths({ home: h.home }).globalConfigFile, JSON.stringify({ resources: { stuck_minutes: 5 } }));
  const five = observeAt(h, T0, { exec: psExec(tree), holders: [oldScript(800)] });
  assert.equal(five.holders[0].stuck.stuck, true);
  assert.equal(five.holders[0].stuck.cpu_idle_ms, 6 * MIN);

  const h2 = tempHome(t);
  observeAt(h2, T0, { exec: psExec(tree), holders: [oldScript(800)] });
  const later = observeAt(h2, T0 + 6 * MIN, { exec: psExec([{ ...tree[0], etime: '12:00' }]), holders: [oldScript(800)] });
  assert.equal(later.holders[0].stuck.cpu_idle_ms, 6 * MIN);
  assert.equal(later.holders[0].stuck.stuck, false, 'under the default 15 minutes, 6 idle minutes are not stuck');
});

test('16. ps exits 1: no verdicts, the error is carried, nothing throws; a corrupt progress.json starts empty; dead and starting holders get none', (t) => {
  const h = tempHome(t);
  const failing = shims.fakeExec(shims.makeScenario({ ps: [{ argv: PS_CPU, code: 1, stderr: 'ps: boom' }] }));
  const two = [oldScript(4242), oldScript(4300, { slot: 2, owner_line: 'pid 4300 14:00 /tmp/wt-c :: npm test' })];
  const res = observeAt(h, T0, { exec: failing, holders: two });
  assert.equal(res.error, 'ps exited 1: ps: boom');
  assert.deepEqual(res.holders.map((x) => x.stuck), [null, null]);
  assert.deepEqual(res.holders.map((x) => x.slot), [1, 2], 'the holders come back');
  // The failure is remembered for a minute: a failing ps still runs at most once a minute.
  observeAt(h, T0 + 20000, { exec: failing, holders: two });
  assert.equal(failing.calls.length, 1);

  const h2 = tempHome(t);
  fs.writeFileSync(paths.resourcePaths({ home: h2.home }).progressFile, '{nope');
  const ok = observeAt(h2, T0, { exec: psExec(fx.STALLED_BUILD_RUNNER), holders: [oldScript(4242)] });
  assert.equal(ok.error, null);
  assert.equal(ok.holders[0].stuck.stuck, true);

  const h3 = tempHome(t);
  const odd = observeAt(h3, T0, {
    exec: psExec(fx.STALLED_BUILD_RUNNER),
    holders: [oldScript(4242, { alive: false }), oldScript(null, { slot: 2, owner_line: '' })],
  });
  assert.deepEqual(odd.holders.map((x) => x.stuck), [null, null]);
});
