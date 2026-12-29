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

// TRD 95-02: a case that forgets its exec seam fails here instead of running the real ps or lsof.
const realExecGuard = fx.forbidRealExec();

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

// ─── Task 3: output idle time and session attribution ───

/** An old-script tree idle 20 min (all processes 20 min old, 0.1 s): stuck at first sight on CPU. */
const IDLE_20 = [
  { pid: 4242, ppid: 1, etime: '20:00', time: '0:00.05' },
  { pid: 4250, ppid: 4242, etime: '20:00', time: '0:00.05' },
];

/** A regular file in the temp home last written `agoMs` before T0. */
function outputFile(h, name, agoMs) {
  const file = path.join(h.home, name);
  fs.writeFileSync(file, 'build output\n');
  fs.utimesSync(file, (T0 - agoMs) / 1000, (T0 - agoMs) / 1000);
  return file;
}

function lsofAnswer(entries, code = 0) {
  return { lsof: [{ argv: ['-a', '-b', '-w', '-p'], prefix: true, code, stdout: fx.lsofText(entries) }] };
}

test('8. old-script holder, CPU idle 20 min: output written 40 min ago is stuck (idle); written 2 min ago is not (active)', (t) => {
  const h = tempHome(t);
  const old = outputFile(h, 'old.log', 40 * MIN);
  const res = observeAt(h, T0, { exec: psExec(IDLE_20, lsofAnswer([{ pid: 4250, fd: 1, name: old }])), holders: [oldScript(4242)] });
  const v = res.holders[0].stuck;
  assert.equal(v.cpu_idle_ms, 20 * MIN);
  assert.equal(v.output, 'idle');
  assert.equal(v.output_idle_ms, 40 * MIN);
  assert.equal(v.stuck, true);

  const h2 = tempHome(t);
  const fresh = outputFile(h2, 'fresh.log', 2 * MIN);
  const busy = observeAt(h2, T0, { exec: psExec(IDLE_20, lsofAnswer([{ pid: 4250, fd: 2, name: fresh }])), holders: [oldScript(4242)] });
  assert.equal(busy.holders[0].stuck.output, 'active');
  assert.equal(busy.holders[0].stuck.output_idle_ms, 2 * MIN);
  assert.equal(busy.holders[0].stuck.stuck, false);
});

test('9. lsof answers only a pipe, or exits 1: output not visible, the verdict is CPU alone (stuck after 15 idle minutes)', (t) => {
  // A pipe has no path; a name that is not a regular file (here a directory in the temp home) is not an output.
  const hp = tempHome(t);
  const pipe = observeAt(hp, T0, {
    exec: psExec(IDLE_20, lsofAnswer([{ pid: 4250, fd: 1, name: 'pipe' }, { pid: 4250, fd: 2, name: hp.stateDir }])),
    holders: [oldScript(4242)],
  });
  assert.equal(pipe.holders[0].stuck.output, 'not visible');
  assert.equal(pipe.holders[0].stuck.output_idle_ms, null);
  assert.equal(pipe.holders[0].stuck.stuck, true);

  const failed = observeAt(tempHome(t), T0, { exec: psExec(IDLE_20, lsofAnswer([], 1)), holders: [oldScript(4242)] });
  assert.equal(failed.holders[0].stuck.output, 'not visible');
  assert.equal(failed.holders[0].stuck.stuck, true);
  assert.equal(failed.error, null, 'an lsof failure is not an observe error');

  const young = [{ pid: 4242, ppid: 1, etime: '10:00', time: '0:00.05' }];
  const notYet = observeAt(tempHome(t), T0, { exec: psExec(young, lsofAnswer([], 1)), holders: [oldScript(4242)] });
  assert.equal(notYet.holders[0].stuck.stuck, false, '10 idle minutes are under 15');
});

const SESSION_C = 'cccccccc-0000-4000-8000-00000000000c';

function who(v) {
  return { session_id: v.session_id, session_name: v.session_name, source: v.source, worktree: v.worktree };
}

/** A plugin holder: runner `pid` under Claude `claudePid`, job child `childPid`. */
function pluginHolder(over = {}) {
  return fx.holder({
    slot: 1,
    pid: 5000,
    plugin: true,
    session_id: fx.SESSION_B.id,
    claude_pid: 7002,
    child_pid: 5001,
    owner_line: 'pid 5000 14:00 /tmp/wt-b :: go test ./...',
    cwd: '/tmp/wt-b',
    ...over,
  });
}

test('11. attribution: plugin holder -> meta session and its name; old-script holder -> the Claude ancestor; none -> unknown', (t) => {
  const h = tempHome(t);
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session', cwd: '/tmp/wt-b' });
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: SESSION_C, name: 'C session', cwd: '/tmp/wt-c' });
  const rows = [
    { pid: 7002, ppid: 1, etime: '05:00:00', time: '10:00.00' },
    { pid: 5000, ppid: 7002, etime: '30:00', time: '0:01.00' },
    { pid: 5001, ppid: 5000, etime: '30:00', time: '0:00.10' },
    { pid: 7001, ppid: 1, etime: '05:00:00', time: '10:00.00' },
    { pid: 4100, ppid: 7001, etime: '30:00', time: '0:00.01' },
    { pid: 4242, ppid: 4100, etime: '30:00', time: '0:00.05' },
    { pid: 4300, ppid: 1, etime: '30:00', time: '0:00.05' },
  ];
  const holders = [
    pluginHolder(),
    oldScript(4242, { slot: 2, cwd: '/tmp/wt-c' }),
    oldScript(4300, { slot: 3, owner_line: 'pid 4300 14:00 /tmp/wt-d :: npm test', cwd: '/tmp/wt-d' }),
  ];
  const res = observeAt(h, T0, { exec: psExec(rows), holders });
  assert.deepEqual(who(res.holders[0].stuck), { session_id: fx.SESSION_B.id, session_name: 'B session', source: 'meta', worktree: '/tmp/wt-b' });
  assert.deepEqual(who(res.holders[1].stuck), { session_id: SESSION_C, session_name: 'C session', source: 'process-tree', worktree: '/tmp/wt-c' });
  assert.deepEqual(who(res.holders[2].stuck), { session_id: null, session_name: null, source: null, worktree: '/tmp/wt-d' });
  // The verdict is stored: a second observer within the minute answers the same attribution without ps.
  const again = observeAt(h, T0 + 10000, { exec: psExec([]), holders });
  assert.equal(again.sampled, false);
  assert.equal(again.holders[1].stuck.session_id, SESSION_C);
});

test('12. isolation: viewed from A, B\'s holders are B\'s, an unattributed one is unknown, never A; a reused-pid session file is ignored', (t) => {
  const h = tempHome(t);
  const env = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id };
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session' });
  // pid 7003 was reused: its old file names A but its pid field is the old process's.
  fx.writeClaudeSession(h.home, { pid: 7003, sessionId: fx.SESSION_A.id, name: 'A session', fields: { pid: 9999 } });
  // pid 7004 is A's Claude now; B's plugin meta points at it by mistake: the name must not be borrowed.
  fx.writeClaudeSession(h.home, { pid: 7004, sessionId: fx.SESSION_A.id, name: 'A session' });
  const rows = [
    { pid: 7002, ppid: 1, etime: '05:00:00', time: '10:00.00' },
    { pid: 5000, ppid: 7002, etime: '30:00', time: '0:01.00' },
    { pid: 5001, ppid: 5000, etime: '30:00', time: '0:00.10' },
    { pid: 4242, ppid: 7002, etime: '30:00', time: '0:00.05' },
    { pid: 4300, ppid: 1, etime: '30:00', time: '0:00.05' },
    { pid: 7003, ppid: 1, etime: '05:00:00', time: '10:00.00' },
    { pid: 4400, ppid: 7003, etime: '30:00', time: '0:00.05' },
    { pid: 7004, ppid: 1, etime: '05:00:00', time: '10:00.00' },
    { pid: 5100, ppid: 1, etime: '30:00', time: '0:00.05' },
  ];
  const holders = [
    pluginHolder(),
    oldScript(4242, { slot: 2 }),
    oldScript(4300, { slot: 3, owner_line: 'pid 4300 14:00 /tmp/wt-d :: npm test' }),
    oldScript(4400, { slot: 4, owner_line: 'pid 4400 14:00 /tmp/wt-e :: npm test' }),
    pluginHolder({ slot: 5, pid: 5100, child_pid: null, claude_pid: 7004, owner_line: 'pid 5100 14:00 /tmp/wt-b :: npm test' }),
  ];
  const res = observeAt(h, T0, { exec: psExec(rows), holders, env });
  const ids = res.holders.map((x) => x.stuck.session_id);
  assert.deepEqual(ids, [fx.SESSION_B.id, fx.SESSION_B.id, null, null, fx.SESSION_B.id]);
  assert.ok(!ids.includes(fx.SESSION_A.id), 'the viewer\'s session is never borrowed');
  assert.equal(res.holders[1].stuck.source, 'process-tree');
  assert.equal(res.holders[3].stuck.source, null, 'a session file whose pid field differs from its name is ignored');
  assert.equal(res.holders[4].stuck.session_name, null, 'a name from a file of another session is not borrowed');
});

test('10b. cheap: lsof runs only for trees whose CPU did not move, once for all of them together', (t) => {
  const h = tempHome(t);
  const quiet = [...IDLE_20, { pid: 4300, ppid: 1, etime: '20:00', time: '0:00.05' }];
  const holders = [
    oldScript(600),
    oldScript(4242, { slot: 2 }),
    oldScript(4300, { slot: 3, owner_line: 'pid 4300 14:00 /tmp/wt-d :: npm test' }),
  ];
  const lsof = { lsof: [{ argv: null, code: 1 }] };
  const first = psExec([...busyTree(12), ...quiet], lsof);
  observeAt(h, T0, { exec: first, holders });
  const lsofArgs = (exec) => exec.calls.filter((c) => c.tool === 'lsof').map((c) => c.argv[4]);
  assert.deepEqual(lsofArgs(first), ['4242,4250,4300'], 'the busy tree 600/601 is not looked at');
  const second = psExec([...busyTree(17), ...quiet], lsof);
  observeAt(h, T0 + 2 * MIN, { exec: second, holders });
  assert.deepEqual(lsofArgs(second), ['4242,4250,4300']);
  const noneQuiet = psExec([...busyTree(30)], lsof);
  observeAt(h, T0 + 4 * MIN, { exec: noneQuiet, holders: [oldScript(600)] });
  assert.deepEqual(lsofArgs(noneQuiet), [], 'no quiet tree, no lsof');
});

test('14. observe never signals: the exec recorder sees only ps and lsof, process.kill is never called, stuck.cjs has no kill', (t) => {
  const h = tempHome(t);
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session' });
  const rows = [{ pid: 7002, ppid: 1, etime: '05:00:00', time: '10:00.00' }, ...IDLE_20.map((r) => (r.pid === 4242 ? { ...r, ppid: 7002 } : r))];
  const exec = psExec(rows, lsofAnswer([{ pid: 4250, fd: 1, name: 'pipe' }]));
  const signals = [];
  const realKill = process.kill;
  process.kill = (...args) => {
    signals.push(args);
    return true;
  };
  let res;
  try {
    res = observeAt(h, T0, { exec, holders: [oldScript(4242)] });
  } finally {
    process.kill = realKill;
  }
  assert.equal(res.holders[0].stuck.stuck, true);
  assert.deepEqual(signals, []);
  assert.deepEqual([...new Set(exec.calls.map((c) => c.tool))].sort(), ['lsof', 'ps']);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'stuck.cjs'), 'utf-8'), /kill/);
});

test('15. Linux: /proc/<pid>/fd/1 and 2 links in a fake proc root give the output files; the Linux time format parses', (t) => {
  const h = tempHome(t);
  const procRoot = path.join(h.home, 'proc');
  const log = outputFile(h, 'build.log', 40 * MIN);
  const rows = fx.processTree({
    root: { pid: 4242, elapsedS: 1200, cpuS: 0 },
    children: [{ pid: 4250, elapsedS: 1200, cpuS: 0.5 }],
    platform: 'linux',
  });
  assert.equal(rows[1].time, '00:00:00', 'Linux time has whole seconds');
  // 4242's fd 1 points at a directory in the temp home (not a regular file), 4250's fd 2 at a pipe.
  for (const [pid, fd, target] of [[4242, '1', h.stateDir], [4250, '1', log], [4250, '2', 'pipe:[1234]']]) {
    fs.mkdirSync(path.join(procRoot, String(pid), 'fd'), { recursive: true });
    fs.symlinkSync(target, path.join(procRoot, String(pid), 'fd', fd));
  }
  const exec = psExec(rows);
  const res = observeAt(h, T0, { exec, holders: [oldScript(4242)], platform: 'linux', procRoot });
  const v = res.holders[0].stuck;
  assert.equal(v.output, 'idle');
  assert.equal(v.output_idle_ms, 40 * MIN);
  assert.equal(v.stuck, true);
  assert.deepEqual(exec.calls.map((c) => c.tool), ['ps'], 'Linux reads /proc, never lsof');
});

// ─── TRD 95-02: heartbeats ───

test('95-02 9. a plugin holder with a heartbeat 30 s old is judged from it (no ps); one 5 min old is sampled from child_pid', (t) => {
  const progress = {
    first_seen_at: T0 - 20 * MIN,
    sampled_at: T0 - 30000,
    cpu_s: 0.3,
    pids: [5001],
    cpu_mark_s: 0.3,
    cpu_mark_at: T0 - 20 * MIN,
    output_mtime_ms: null,
    output_visible: false,
    notice_at: null,
  };
  const h = tempHome(t);
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session' });
  const fresh = psExec([]);
  const res = observeAt(h, T0, { exec: fresh, holders: [pluginHolder({ progress })] });
  assert.deepEqual(fresh.calls, [], 'judged from the heartbeat: no ps, no lsof');
  assert.equal(res.holders[0].stuck.stuck, true);
  assert.equal(res.holders[0].stuck.cpu_idle_ms, 20 * MIN);
  assert.equal(res.holders[0].stuck.session_id, fx.SESSION_B.id);
  assert.equal(res.holders[0].stuck.session_name, 'B session');

  const h2 = tempHome(t);
  const rows = [
    { pid: 5000, ppid: 7002, etime: '30:00', time: '0:01.00' },
    { pid: 5001, ppid: 5000, etime: '30:00', time: '0:00.10' },
  ];
  const stale = psExec(rows);
  const res2 = observeAt(h2, T0, { exec: stale, holders: [pluginHolder({ progress: { ...progress, sampled_at: T0 - 5 * MIN } })] });
  assert.equal(stale.calls.filter((c) => c.tool === 'ps').length, 1, 'a heartbeat 5 min old is not trusted');
  assert.equal(res2.holders[0].stuck.cpu_idle_ms, 30 * MIN, 'sampled from child_pid 5001 (30 min, 0.1 s): stuck at first sight');
});

// Keep this case last (TRD 95-02).
test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
