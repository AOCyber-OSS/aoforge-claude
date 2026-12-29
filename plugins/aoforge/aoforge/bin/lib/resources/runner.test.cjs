'use strict';

/**
 * The job runner (TRD 93-05): admission, FIFO wait with a deadline (fake clock, no real sleeps), runJob with the
 * fake-job shim. Fake homes only.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { installResourceShims, makeScenario } = require('../__fixtures__/resource-shims.cjs');
const { resourcePaths } = require('./paths.cjs');
const history = require('./history.cjs');
const runner = require('./runner.cjs');

// TRD 95-02: every poll and heartbeat reaches `ps`/`lsof`; a case that forgets its exec seam fails here instead.
const realExecGuard = fx.forbidRealExec();

const GIB = 1073741824;
const MIB = 1048576;
const T0 = Date.parse('2026-12-28T12:30:00.000Z');

function mem(availGiB, pressure = 'normal') {
  return { memory: { total_bytes: 32 * GIB, available_bytes: availGiB * GIB, available_pct: null, pressure }, swap: null, cpu: {}, errors: [] };
}

/** A fake clock: `sleep(ms)` advances it at once. */
function clock(start = T0) {
  let t = start;
  return { now: () => t, sleep: async (ms) => { t += ms; }, advance: (ms) => { t += ms; } };
}

function waitOpts(h, c, more = {}) {
  const lines = [];
  return {
    lines,
    opts: {
      kind: 'heavy',
      count: 1,
      admitBytes: 5 * GIB,
      label: 'go test',
      pid: process.pid,
      session_id: fx.SESSION_A.id,
      agent_id: null,
      cwd: '/tmp/wt',
      command: 'go test ./...',
      waitS: 60,
      paths: resourcePaths({ home: h.home }),
      fs,
      now: c.now,
      sleep: c.sleep,
      readMemory: () => mem(16),
      exec: fx.fakeExec(fx.quietCpuScenario()),
      stderr: (s) => lines.push(s),
      ...more,
    },
  };
}

function holderMeta(over = {}) {
  return { schema: 1, session_id: fx.SESSION_A.id, label: 'go test', kind: 'heavy', started_at: new Date(T0 - 12 * 60000).toISOString(), admit_bytes: 5 * GIB, ...over };
}

// ─── Task 2: admission, FIFO and the deadline ───

test('8. a free slot and enough memory: claimed at once, nothing printed', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = clock();
  const { opts, lines } = waitOpts(h, c);
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 1, dir: path.join(h.heavyDir, 'slot1') });
  assert.equal(r.waitedMs, 0);
  assert.equal(r.waited, false);
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readdirSync(path.join(h.stateDir, 'queue', 'heavy')), [], 'never queued');
});

test('9. short memory waits with a memory reason, then claims when memory frees', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = clock();
  const readings = [mem(3), mem(8)];
  const { opts, lines } = waitOpts(h, c, { readMemory: () => readings.shift() || mem(8) });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 1);
  assert.equal(r.waited, true);
  assert.equal(r.waitedMs, 2000);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[aoforge\] waiting for a heavy slot: memory: 3\.0 GiB free \(after 0\.0 GiB just admitted\), this job needs 5\.0 GiB; 0 ahead; waited 0m00s\n$/);
});

test('10. critical pressure waits even with free memory; a null memory reading never blocks', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = clock();
  const readings = [mem(20, 'critical'), mem(20, 'warn')];
  const { opts, lines } = waitOpts(h, c, { readMemory: () => readings.shift() });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 1);
  assert.match(lines[0], /memory: pressure critical/);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  const nullMem = { memory: { total_bytes: null, available_bytes: null, available_pct: null, pressure: null }, swap: null, cpu: {}, errors: [{ source: 'sysctl', message: 'x' }] };
  const w2 = waitOpts(h2, clock(), { readMemory: () => nullMem });
  const r2 = await runner.waitForSlot(w2.opts);
  assert.equal(r2.claimed.slot, 1);
  assert.deepEqual(w2.lines, []);
});

test('11. a plugin job admitted 20 s ago is deducted from available memory; one admitted 2 min ago is not', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: holderMeta({ session_id: fx.SESSION_B.id, started_at: new Date(T0 - 20000).toISOString() }) });
  const c = clock();
  const { opts, lines } = waitOpts(h, c, { count: 2, waitS: 0, readMemory: () => mem(8) });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.match(lines[0], /memory: 3\.0 GiB free \(after 5\.0 GiB just admitted\)/);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  fx.writeSlotDir(h2.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: holderMeta({ session_id: fx.SESSION_B.id, started_at: new Date(T0 - 120000).toISOString() }) });
  const w2 = waitOpts(h2, clock(), { count: 2, readMemory: () => mem(8) });
  const r2 = await runner.waitForSlot(w2.opts);
  assert.equal(r2.claimed.slot, 2);
});

test('12. FIFO: the older waiter claims the one free slot; the newer one waits with 1 ahead', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = clock();
  // W1 (SESSION_B's pid) has been waiting since before W2 arrives.
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: fx.SESSION_B.claudePid, session_id: fx.SESSION_B.id, since: new Date(T0 - 5000).toISOString() });
  const w2 = waitOpts(h, c, { pid: fx.SESSION_A.claudePid, waitS: 2 });
  const r2 = await runner.waitForSlot(w2.opts);
  assert.equal(r2.gaveUp, true, 'W2 never jumps the queue');
  assert.match(w2.lines[0], /; 1 ahead;/);
  assert.equal(fs.existsSync(path.join(h.stateDir, 'queue', 'heavy', `${fx.SESSION_A.claudePid}.json`)), false, 'W2 removed its own entry');

  const w1 = waitOpts(h, c, { pid: fx.SESSION_B.claudePid, session_id: fx.SESSION_B.id, selfPid: fx.SESSION_B.claudePid });
  const r1 = await runner.waitForSlot(w1.opts);
  assert.equal(r1.claimed.slot, 1);
  assert.equal(fs.existsSync(path.join(h.stateDir, 'queue', 'heavy', `${fx.SESSION_B.claudePid}.json`)), false, 'W1 left the queue');
});

test('13. the deadline: gives up after waitS of fake time, removes its entry and names the holders', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: holderMeta() });
  const c = clock();
  const { opts } = waitOpts(h, c, { waitS: 30 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(r.waitedMs, 30000);
  assert.match(r.reason, /^slots: 1\/1 held by slot1 session aaaaaaaa go test 12m$/);
  assert.deepEqual(fs.readdirSync(path.join(h.stateDir, 'queue', 'heavy')), []);
  // The old script writes local HH:MM, so its age is read against local time.
  const localNow = new Date(2026, 11, 28, 12, 30).getTime();
  assert.equal(
    runner.formatHolders(
      [
        fx.holder({ slot: 1, session_id: fx.SESSION_A.id, label: 'go test', started_at: new Date(localNow - 12 * 60000).toISOString() }),
        fx.holder({ slot: 2, plugin: false, session_id: null, label: null, command: 'flutter test test/a_test.dart', started_at: null, hhmm: '12:27' }),
        fx.holder({ slot: 3, plugin: false, pid: null, owner_line: '', session_id: null, label: null, command: null, started_at: null, hhmm: null }),
      ],
      localNow,
    ),
    'slot1 session aaaaaaaa go test 12m, slot2 old script flutter test 3m, slot3 starting',
  );
});

test('14. status lines are printed on the first wait and every 60 s, not on every poll', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: 'go test ./...' });
  const { opts, lines } = waitOpts(h, clock(), { waitS: 130 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(lines.length, 3);
  assert.match(lines[1], /waited 1m00s/);
  assert.match(lines[2], /waited 2m00s/);
  assert.match(lines[0], /slots: 1\/1 held by slot1 old script go test/);
});

// ─── Task 3: runJob ───

function shimSetup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const dir = path.join(h.home, 'shims');
  const shim = installResourceShims({ dir, scenario: makeScenario({}) });
  return { h, shim, fakeJob: path.join(shim.binDir, 'fake-job') };
}

function jobOpts(h, more = {}) {
  const lines = [];
  const refreshes = [];
  return {
    lines,
    opts: {
      kind: 'heavy',
      waitS: 10,
      home: h.home,
      cwd: h.home,
      // PATH holds only node's own dir, so the fake-job shim's `#!/usr/bin/env node` resolves and nothing else does.
      env: { PATH: path.dirname(process.execPath), CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id, CLAUDE_PID: String(process.pid) },
      readMemory: () => mem(16),
      exec: fx.fakeExec(fx.quietCpuScenario()),
      sleep: async () => {},
      stderr: (s) => lines.push(s),
      stdio: 'ignore',
      signals: new (require('events'))(),
      // Never start a real capacity check from a test (TRD 93-08): the lazy refresh's spawn is a recorder.
      spawnDetached: (cmd, args, o) => refreshes.push({ cmd, args, env: o.env }),
      ...more,
    },
    refreshes,
  };
}

function jobs(h) {
  return history.readHistory('jobs', { paths: resourcePaths({ home: h.home }), fs, now: () => Date.now(), sinceMs: 3600000 });
}

test('15. runJob returns the job exit code, releases the slot and records the job', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const { opts, lines } = jobOpts(h);
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--exit', '3'] });
  assert.equal(code, 3);
  assert.deepEqual(fs.readdirSync(h.heavyDir), [], 'slot released');
  const [rec] = jobs(h);
  assert.equal(rec.label, 'fake-job --exit');
  assert.equal(rec.kind, 'heavy');
  assert.equal(rec.exit, 3);
  assert.equal(rec.signal, null);
  assert.equal(rec.session_id, fx.SESSION_A.id);
  assert.equal(rec.claude_pid, process.pid);
  assert.equal(rec.waited_ms, 0);
  assert.ok(rec.duration_ms >= 0);
  assert.deepEqual(lines, [], 'silent on the happy path');
});

test('16. the child sees AOFORGE_SLOT and the parent session id', async (t) => {
  const { h, shim, fakeJob } = shimSetup(t);
  const { opts } = jobOpts(h);
  await runner.runJob({ ...opts, argv: [fakeJob] });
  const [rec] = shim.records('fake-job');
  assert.equal(rec.env.AOFORGE_SLOT, 'heavy:1');
  assert.equal(rec.env.CLAUDE_CODE_SESSION_ID, fx.SESSION_A.id);
});

test('17. peak RSS is the largest tree sample while the job runs', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  let child = null;
  const answers = [100, 300, 100];
  const exec = () => {
    const mib = answers.length > 1 ? answers.shift() : answers[0];
    return { status: 0, stdout: fx.psText([{ pid: child.pid, ppid: 1, rssKiB: mib * 1024 }]), stderr: '', timedOut: false };
  };
  const { opts } = jobOpts(h, { exec, sampleFirstMs: 5, sampleEveryMs: 20, onSpawn: (c) => { child = c; } });
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '400'] });
  assert.equal(code, 0);
  assert.equal(jobs(h)[0].peak_rss_bytes, 300 * MIB);
});

test('18. nested: with AOFORGE_SLOT set the job runs straight through, no slot, no record', async (t) => {
  const { h, shim, fakeJob } = shimSetup(t);
  const { opts } = jobOpts(h, { env: { PATH: path.dirname(process.execPath), AOFORGE_SLOT: 'heavy:2', CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } });
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--exit', '4'] });
  assert.equal(code, 4);
  assert.deepEqual(fs.readdirSync(h.heavyDir), []);
  assert.deepEqual(jobs(h), []);
  assert.equal(shim.records('fake-job')[0].env.AOFORGE_SLOT, 'heavy:2');
});

test('19. fail open: an unusable slot dir runs the job anyway with a limiter error note', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  fs.rmSync(path.join(h.home, '.cache'), { recursive: true, force: true });
  fs.writeFileSync(path.join(h.home, '.cache'), 'a file where the slot dirs should be');
  const { opts, lines } = jobOpts(h);
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--exit', '5'] });
  assert.equal(code, 5);
  assert.ok(lines.some((l) => /^\[aoforge\] limiter error \(.+\); running without a slot/.test(l)), lines.join(''));
});

test('19b. a job that does not exist exits 127 and still releases its slot', async (t) => {
  const { h } = shimSetup(t);
  const { opts, lines } = jobOpts(h);
  const code = await runner.runJob({ ...opts, argv: [path.join(h.home, 'no-such-tool')] });
  assert.equal(code, 127);
  assert.ok(lines.some((l) => /no-such-tool: command not found/.test(l)));
  assert.deepEqual(fs.readdirSync(h.heavyDir), []);
});

test('19c. a gave-up wait returns 75 without running the job and says how to recover', async (t) => {
  const { h, shim, fakeJob } = shimSetup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: holderMeta({ session_id: fx.SESSION_B.id }) });
  fx.writeSlotDir(h.heavyDir, 2, { pid: fx.SESSION_B.claudePid, meta: holderMeta({ session_id: fx.SESSION_B.id }) });
  const { opts, lines } = jobOpts(h, { waitS: 0, now: () => T0 });
  const code = await runner.runJob({ ...opts, argv: [fakeJob] });
  assert.equal(code, 75);
  assert.deepEqual(shim.records('fake-job'), [], 'the job never ran');
  const gaveUp = lines.find((l) => l.startsWith('[aoforge] gave up'));
  assert.match(gaveUp, /gave up after 0m00s waiting for a heavy slot \(slots: 2\/2 held by slot1 session bbbbbbbb go test 12m, slot2 session bbbbbbbb go test 12m\)\. Re-run with run_in_background: true or a longer timeout; see: node ~\/\.claude\/aoforge\/bin\/aof-tools\.cjs resources slots/);
});

test('20. SIGTERM to the runner reaches the child; the slot is released and the exit is 143', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const signals = new (require('events'))();
  const { opts } = jobOpts(h, {
    signals,
    onSpawn: () => {
      setTimeout(() => signals.emit('SIGTERM', 'SIGTERM'), 100);
    },
  });
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '10000'] });
  assert.equal(code, 143);
  assert.deepEqual(fs.readdirSync(h.heavyDir), []);
  assert.equal(jobs(h)[0].signal, 'SIGTERM');
});

test('15 (93-08). a stale capacity file starts the refresh once, never awaited, and the job runs at once', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const paths = resourcePaths({ home: h.home });
  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(Date.now() - 2 * 3600000).toISOString() })));
  const { opts, refreshes, lines } = jobOpts(h);
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--exit', '6'] });
  assert.equal(code, 6, lines.join(''));
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0].args.slice(1), ['resources', 'check']);
  assert.equal(refreshes[0].env.HOME, h.home);
  assert.ok(fs.existsSync(paths.checkLock), 'the lock keeps a second runner from starting another check');
  await runner.runJob({ ...opts, argv: [fakeJob] });
  assert.equal(refreshes.length, 1, 'the lock holds for 10 minutes');
  const fresh = jobOpts(h);
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date().toISOString() })));
  fs.rmSync(paths.checkLock);
  await runner.runJob({ ...fresh.opts, argv: [fakeJob] });
  assert.equal(fresh.refreshes.length, 0, 'a fresh check starts nothing');
  const broken = jobOpts(h, { spawnDetached: () => { throw new Error('spawn failed'); } });
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(Date.now() - 2 * 3600000).toISOString() })));
  assert.equal(await runner.runJob({ ...broken.opts, argv: [fakeJob, '--exit', '7'] }), 7, 'a refresh error never stops the job');
});

// Keep this case last (TRD 95-02).
test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
