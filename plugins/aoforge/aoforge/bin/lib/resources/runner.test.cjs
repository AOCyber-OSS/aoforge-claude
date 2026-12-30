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
const capacity = require('./capacity.cjs');
const runner = require('./runner.cjs');
// TRD 96-05 case 13: session A's agent gate takes the reading that B's runner then reads.
const gate = require('../../../../hooks/gate-agents.js');
const { agentPayload } = require('../../../../hooks/__fixtures__/resource-hook-fixtures.js');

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
      home: h.home,
      platform: 'darwin',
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
      // The heartbeat's output lookup follows the platform: lsof (answered by the fake exec), never a real /proc.
      platform: 'darwin',
      // TRD 96-05 (named change): an inline reading never asks the real machine for its CPU count.
      cpus: () => 10,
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
  // TRD 96-05 (named change): this exec answers only the job's ps samples, so the inline capacity reading is switched
  // off; with no capacity file it would spend the samples on sysctl and vm_stat.
  const env = { ...opts.env, AOFORGE_RESOURCES_NO_REFRESH: '1' };
  const code = await runner.runJob({ ...opts, env, argv: [fakeJob, '--ms', '400'] });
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

// ─── TRD 95-02 Task 2: the runner heartbeat and the owner's notice ───

/** An fs that records every write to an `owner` file and every meta.json it renames into place. */
function spyFs() {
  const ownerWrites = [];
  const metas = [];
  const spy = {
    ...fs,
    writeFileSync: (file, ...rest) => {
      if (path.basename(String(file)) === 'owner') ownerWrites.push(String(file));
      return fs.writeFileSync(file, ...rest);
    },
    renameSync: (from, to) => {
      if (path.basename(String(to)) === 'meta.json') metas.push(JSON.parse(fs.readFileSync(from, 'utf-8')));
      return fs.renameSync(from, to);
    },
  };
  return { spy, ownerWrites, metas };
}

test('95-02 1. runJob writes child_pid into its own slot meta right after spawn; the owner line is written once', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const { spy, ownerWrites } = spyFs();
  let seen = null;
  const { opts } = jobOpts(h, {
    fs: spy,
    onSpawn: (child) => {
      const dir = path.join(h.heavyDir, 'slot1');
      seen = {
        child: child.pid,
        meta: JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8')),
        owner: fs.readFileSync(path.join(dir, 'owner'), 'utf-8'),
      };
    },
  });
  const code = await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '100'] });
  assert.equal(code, 0);
  assert.equal(seen.meta.child_pid, seen.child);
  assert.equal(seen.meta.pid, process.pid);
  assert.equal(seen.meta.session_id, fx.SESSION_A.id);
  assert.match(seen.owner, new RegExp(`^pid ${process.pid} \\d\\d:\\d\\d `));
  assert.equal(ownerWrites.length, 1, 'the owner line is written once, by the claim');
});

function answer(stdout) {
  return { status: 0, stdout, stderr: '', timedOut: false };
}

/**
 * A scripted machine for heartbeat cases: each heartbeat `ps` is one beat, and beat k runs at T0 + (k - 1) x stepMs
 * up to beat `stopAfter` (the runner reads its clock before the ps, so the clock moves after each answer). ps answers
 * this process (the runner) and the child with `cpuAt(beat)` seconds; lsof answers the child's fd 1 as `lsofFile`;
 * `onBeat(beat)` runs before the answer. Anything else exits 1.
 */
function beatMachine({ cpuAt = () => 0.2, lsofFile = null, stepMs = 5 * 60000, stopAfter = Infinity, onBeat = () => {} } = {}) {
  const m = { beat: 0, t: T0, child: null };
  m.now = () => m.t;
  m.onSpawn = (c) => {
    m.child = c;
  };
  m.exec = (cmd, args) => {
    if (cmd === 'ps' && args[1] === 'pid=,ppid=,etime=,time=') {
      m.beat += 1;
      onBeat(m.beat, m);
      const out = answer(
        fx.psCpuText([
          { pid: process.pid, ppid: 1, etime: '10:00', time: '1:00.00' },
          { pid: m.child.pid, ppid: process.pid, etime: '00:01', time: fx.cpuTime(cpuAt(m.beat)) },
        ]),
      );
      if (m.beat < stopAfter) m.t += stepMs;
      return out;
    }
    if (cmd === 'lsof' && lsofFile) return answer(fx.lsofText([{ pid: m.child.pid, fd: 1, name: lsofFile }]));
    return { status: 1, stdout: '', stderr: 'unanswered in this case', timedOut: false };
  };
  return m;
}

test('95-02 2. the heartbeat samples the child tree (not the runner) and writes meta.progress', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const { spy, metas } = spyFs();
  const m = beatMachine({ stopAfter: 1 });
  const { opts } = jobOpts(h, { fs: spy, exec: m.exec, now: m.now, heartbeatEveryMs: 20, onSpawn: m.onSpawn });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '300'] }), 0);
  const beats = metas.filter((x) => x.progress);
  assert.ok(beats.length >= 1, `beats: ${beats.length}`);
  const p = beats[0].progress;
  assert.equal(p.sampled_at, T0);
  assert.equal(p.cpu_s, 0.2);
  assert.equal(p.cpu_mark_at, T0);
  assert.deepEqual(p.pids, [m.child.pid], 'the runner\'s own pid is not in the tree');
  assert.equal(beats[0].child_pid, m.child.pid);
});

test('95-02 3. a flat child with old output gets one owner notice; its own notice write is not output; a later job write is', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const { spy, metas } = spyFs();
  const log = path.join(h.home, 'job.log');
  fs.writeFileSync(log, 'job output\n');
  const setMtime = (ms) => fs.utimesSync(log, ms / 1000, ms / 1000);
  setMtime(T0 - 60 * 60000);
  const NOTICE_AT = T0 + 15 * 60000;
  const m = beatMachine({
    lsofFile: log,
    stopAfter: 6,
    onBeat: (beat) => {
      if (beat === 5) setMtime(NOTICE_AT + 1000); // the runner's own notice line landed in the job's output file
      if (beat === 6) setMtime(NOTICE_AT + 10000); // the job wrote again
    },
  });
  const { opts, lines } = jobOpts(h, { fs: spy, exec: m.exec, now: m.now, heartbeatEveryMs: 20, onSpawn: m.onSpawn });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '700'] }), 0);
  assert.ok(m.beat >= 6, `beats: ${m.beat}`);
  const notices = lines.filter((l) => l.includes('has used no CPU'));
  assert.deepEqual(notices, [
    '[aoforge] fake-job --ms has used no CPU for 15m and written no output for 75m while holding heavy slot 1; 0 waiting. If it hangs, stop it: AOForge will not.\n',
  ]);
  const at = (ms) => metas.filter((x) => x.progress && x.progress.sampled_at === ms).pop().progress;
  assert.equal(at(NOTICE_AT).notice_at, NOTICE_AT);
  assert.equal(at(T0 + 20 * 60000).output_mtime_ms, T0 - 60 * 60000, 'a write 1 s after the notice is the runner\'s own');
  assert.equal(at(T0 + 25 * 60000).output_mtime_ms, NOTICE_AT + 10000, 'a write 10 s after it is the job\'s');
});

test('95-02 4. a child whose CPU grows every beat never gets a notice', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const m = beatMachine({ cpuAt: (beat) => beat * 1.0 });
  const { opts, lines } = jobOpts(h, { exec: m.exec, now: m.now, heartbeatEveryMs: 20, onSpawn: m.onSpawn });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '400'] }), 0);
  assert.ok(m.beat >= 4, `beats: ${m.beat}`);
  assert.deepEqual(lines.filter((l) => l.includes('has used no CPU')), []);
});

test('95-02 4b. three failed beats in a row stop the heartbeat with one line; the job keeps running', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  let psCalls = 0;
  const exec = (cmd, args) => {
    if (cmd === 'ps' && args[1] === 'pid=,ppid=,etime=,time=') psCalls += 1;
    return { status: 1, stdout: '', stderr: 'ps: boom', timedOut: false };
  };
  const { opts, lines } = jobOpts(h, { exec, heartbeatEveryMs: 20 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '400', '--exit', '4'] }), 4, 'the job ran to its end');
  assert.equal(psCalls, 3, 'no beat after the third failure');
  const stopped = lines.filter((l) => l.includes('stuck check stopped'));
  assert.equal(stopped.length, 1);
  assert.match(stopped[0], /^\[aoforge\] stuck check stopped for fake-job --ms after 3 failed samples \(ps exited 1: ps: boom\); the job keeps running\n$/);
});

// ─── TRD 95-02 Task 3: stuck marks in the waiter's lines ───

const STUCK_MARK = 'STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/flutter, pid 4242)';

test('95-02 6. a waiter behind B\'s stuck old-script holder names it STUCK with B\'s session, worktree and pid', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { exec, isAlive } = fx.stalledOldScript(h, { now: T0 });
  const { opts, lines } = waitOpts(h, clock(), { exec, isAlive, waitS: 0 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(lines[0], `[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 old script bash -c 1h01m ${STUCK_MARK}; 0 ahead; waited 0m00s\n`);
});

test('95-02 7. a holder that turns stuck between polls makes the waiter print again within the same minute', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  // B's plugin job, heartbeat 30 s old: CPU idle 14m59s at the first poll, 15m01s at the second.
  const progress = { first_seen_at: T0 - 20 * 60000, sampled_at: T0 - 30000, cpu_s: 0.3, pids: [5001], cpu_mark_s: 0.3, cpu_mark_at: T0 - 15 * 60000 + 1000, output_mtime_ms: null, output_visible: false, notice_at: null };
  const meta = fx.pluginMeta({ pid: 5000, session_id: fx.SESSION_B.id, claude_pid: 7002, child_pid: 5001, started_at: new Date(T0 - 20 * 60000).toISOString(), progress, cwd: '/tmp/src/wt-b' });
  fx.writeSlotDir(h.heavyDir, 1, { pid: 5000, cwd: '/tmp/src/wt-b', command: 'go test ./...', meta });
  const { opts, lines } = waitOpts(h, clock(), { isAlive: () => true, waitS: 4 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(lines.length, 2, lines.join(''));
  assert.doesNotMatch(lines[0], /STUCK/);
  assert.match(lines[1], /slot1 session bbbbbbbb go test 20m STUCK \(no CPU 15m, output not visible; session bbbbbbbb, worktree \.\.\.\/src\/wt-b, pid 5000\); 0 ahead; waited 0m02s/);
});

test('95-02 8. gave up (75): the message carries the mark and who to ask; nothing signals a holder', async (t) => {
  const { h, shim, fakeJob } = shimSetup(t);
  const { exec, isAlive } = fx.stalledOldScript(h, { now: T0 });
  const paths = resourcePaths({ home: h.home });
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(T0).toISOString(), limits: { heavy_slots: 1, light_slots: 1, agents_per_session: 1, admit_bytes: {} } })));
  const signals = [];
  const realKill = process.kill;
  process.kill = (pid, sig) => {
    signals.push([pid, sig === undefined ? 'SIGTERM' : sig]);
    return true;
  };
  let code;
  let lines;
  try {
    const j = jobOpts(h, { exec, isAlive, waitS: 0, now: () => T0 });
    lines = j.lines;
    code = await runner.runJob({ ...j.opts, argv: [fakeJob] });
  } finally {
    process.kill = realKill;
  }
  assert.equal(code, 75);
  assert.deepEqual(shim.records('fake-job'), [], 'the job never ran');
  const gaveUp = lines.find((l) => l.startsWith('[aoforge] gave up'));
  assert.ok(gaveUp.includes(`slots: 1/1 held by slot1 old script bash -c 1h01m ${STUCK_MARK}`), gaveUp);
  assert.ok(
    lines.includes('[aoforge] slot1 looks stuck: ask session bbbbbbbb ("B session") to stop pid 4242, or stop it yourself if it is yours; AOForge does not stop another session\'s job.\n'),
    lines.join(''),
  );
  assert.deepEqual(signals.filter(([, sig]) => sig !== 0), [], 'no signal other than the liveness probe');
});

test('95-02 13c. a waiter whose stuck check fails (ps exits 1) prints its usual line: no mark, no error text', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { isAlive } = fx.stalledOldScript(h, { now: T0 });
  const exec = () => ({ status: 1, stdout: '', stderr: 'ps: boom', timedOut: false });
  const { opts, lines } = waitOpts(h, clock(), { exec, isAlive, waitS: 0 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.deepEqual(lines, ['[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 old script bash -c 1h01m; 0 ahead; waited 0m00s\n']);
});

// ─── TRD 95-03: limits and holders re-read on every poll ───

function hhmmLocal(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** capacity.json checked 30 min before T0 (fresh: no refresh) with `limits` merged over the defaults. */
function capacityAt(h, limits, checkedAt = T0 - 30 * 60000) {
  const file = resourcePaths({ home: h.home }).capacityFile;
  const rec = fx.capacityFile({ checked_at: new Date(checkedAt).toISOString(), limits: { heavy_slots: 1, light_slots: 1, agents_per_session: 1, ...limits } });
  fs.writeFileSync(file, JSON.stringify(rec));
}

/** A plugin holder of `session` in heavy slot `n` (pid alive through the case's `isAlive`). */
function sessionHolder(h, n, { pid, session = fx.SESSION_B, label = 'go test' }) {
  const meta = fx.pluginMeta({ pid, session_id: session.id, claude_pid: session.claudePid, label, started_at: new Date(T0 - 5 * 60000).toISOString(), cwd: `/tmp/src/wt-${n}` });
  fx.writeSlotDir(h.heavyDir, n, { pid, cwd: `/tmp/src/wt-${n}`, command: `${label} ./...`, meta });
}

test('95-03 1. A waits at 1/1; B raises heavy_slots to 2 mid-wait: A claims slot2 on the next poll and names B\'s override', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  const c = fx.scriptedClock({
    start: T0,
    actions: {
      1: () => capacity.writeOverride({ home: h.home, now: c.now }, { values: { heavy_slots: 2 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' }),
    },
  });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.ok(lines.includes(`[aoforge] heavy slots now 2 (was 1; override by bbbbbbbb until ${hhmmLocal(T0 + 60 * 60000)}: soak)\n`), lines.join(''));
  assert.ok(lines.includes('[aoforge] got heavy slot 2 after 0m02s\n'), lines.join(''));
});

const SESSION_C = Object.freeze({ id: 'cccccccc-0000-4000-8000-00000000000c', claudePid: 7003 });

test('95-03 2. A waits at 1/1; B\'s slot dir goes away during the first sleep: A claims slot1 on the next poll (2 s)', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true }) } });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.ok(lines.includes('[aoforge] got heavy slot 1 after 0m02s\n'), lines.join(''));
  assert.equal(c.polls, 1);
});

test('95-03 3. the override (2) is cleared mid-wait while B and C hold both slots: A keeps waiting at 1/1 and says why', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  capacity.writeOverride({ home: h.home, now: () => T0 }, { values: { heavy_slots: 2 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' });
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => capacity.clearOverride({ home: h.home }) } });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 2 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  const at = lines.findIndex((l) => l.includes('heavy slots now'));
  assert.match(lines[at - 1], /slots: 2\/2 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m; 0 ahead; waited 0m00s/, lines.join(''));
  assert.equal(lines[at], `[aoforge] heavy slots now 1 (was 2; capacity check ${hhmmLocal(T0 - 30 * 60000)})\n`);
  // RES-23 (TRD 95-04): C's slot2 above the new limit still counts, so this reads 2/1 (was 1/1 before 95-04).
  assert.match(lines[at + 1], /^\[aoforge\] waiting for a heavy slot: slots: 2\/1 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m; 0 ahead; waited 0m02s\n$/);
});

test('95-03 4. capacity.json rewritten mid-wait with heavy_slots 2 (a check finished): applied on the next poll', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => capacityAt(h, { heavy_slots: 2 }, T0) } });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.ok(lines.includes(`[aoforge] heavy slots now 2 (was 1; capacity check ${hhmmLocal(T0)})\n`), lines.join(''));
  assert.ok(lines.includes('[aoforge] got heavy slot 2 after 0m02s\n'), lines.join(''));
});

test('95-03 5. the label\'s admission memory falls from 6 GiB to 3 GiB with 4 GiB free: admitted on the next poll', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const label = 'fake-job'; // labelOf([<bin>/fake-job]): the basename, no subcommand
  capacityAt(h, { heavy_slots: 1, admit_bytes: { [label]: 6 * GIB } });
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => capacityAt(h, { heavy_slots: 1, admit_bytes: { [label]: 3 * GIB } }) } });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, readMemory: () => mem(4) });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.ok(lines.some((l) => /^\[aoforge\] waiting for a heavy slot: memory: 4\.0 GiB free \(.*\), this job needs 6\.0 GiB; 0 ahead; waited 0m00s\n$/.test(l)), lines.join(''));
  assert.ok(lines.includes('[aoforge] got heavy slot 1 after 0m02s\n'), lines.join(''));
});

test('95-03 6. readLimits throws once: one line, the previous count is kept, and the wait goes on to a claim', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  let reads = 0;
  const readLimits = () => {
    reads += 1;
    if (reads === 1) throw new Error('capacity file unreadable');
    return { count: 1, admitBytes: 5 * GIB, override: null, checked_at: null };
  };
  const c = fx.scriptedClock({ start: T0, actions: { 2: () => fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true }) } });
  const { opts, lines } = waitOpts(h, c, { readLimits, isAlive: () => true });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 1, lines.join(''));
  assert.deepEqual(lines.filter((l) => l.includes('could not re-read')), ['[aoforge] could not re-read the limits (capacity file unreadable); keeping heavy slots 1\n']);
  assert.equal(reads, 2, 'read at the top of polls 2 and 3');
});

test('95-03 7. gave up after the count rose to 2 with both slots held: the exit-75 message says 2/2', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const c = fx.scriptedClock({
    start: T0,
    actions: { 1: () => capacity.writeOverride({ home: h.home, now: c.now }, { values: { heavy_slots: 2 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' }) },
  });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 4 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  const gaveUp = lines.find((l) => l.startsWith('[aoforge] gave up'));
  assert.match(gaveUp, /^\[aoforge\] gave up after 0m04s waiting for a heavy slot \(slots: 2\/2 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m\)\. /);
});

test('95-03 8. isolation: B\'s override is named as B\'s, never A\'s; B\'s slot dir, meta and queue entry stay byte-identical', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  // B also has a job waiting ahead of A, so A keeps waiting after the count rises.
  const bQueue = fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 6103, session_id: fx.SESSION_B.id, since: new Date(T0 - 60000).toISOString(), reason: 'slots: 1/1 held' });
  const bFiles = [path.join(h.heavyDir, 'slot1', 'owner'), path.join(h.heavyDir, 'slot1', 'meta.json'), bQueue];
  const before = bFiles.map((f) => fs.readFileSync(f));
  const c = fx.scriptedClock({
    start: T0,
    actions: { 1: () => capacity.writeOverride({ home: h.home, now: c.now }, { values: { heavy_slots: 2 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' }) },
  });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 6 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  const now2 = lines.filter((l) => l.includes('heavy slots now 2'));
  assert.equal(now2.length, 1, lines.join(''));
  assert.match(now2[0], /override by bbbbbbbb until/);
  assert.doesNotMatch(lines.join(''), /override by aaaaaaaa/);
  bFiles.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]), `${path.basename(f)} is byte-identical`));
});

test('95-03 9. nothing changes for 5 minutes of polls: 6 status lines (the first, then one a minute), not 150', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const readLimits = () => ({ count: 1, admitBytes: 5 * GIB, override: null, checked_at: null });
  const c = fx.scriptedClock({ start: T0 });
  const { opts, lines } = waitOpts(h, c, { readLimits, isAlive: () => true, waitS: 300 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(c.polls, 150);
  assert.deepEqual(
    lines.map((l) => l.match(/waited (\S+)\n$/)[1]),
    ['0m00s', '1m00s', '2m00s', '3m00s', '4m00s', '5m00s'],
  );
});

test('95-03 10. readCapacity runs once per poll and the poll interval stays 2000 ms', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  let reads = 0;
  const readCap = (o) => {
    reads += 1;
    return capacity.readCapacity(o);
  };
  const slept = [];
  const c = fx.scriptedClock({ start: T0 });
  const sleep = async (ms) => {
    slept.push(ms);
    await c.sleep(ms);
  };
  const { opts } = jobOpts(h, { now: c.now, sleep, isAlive: () => true, waitS: 10, readCapacity: readCap });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  assert.deepEqual(slept, [2000, 2000, 2000, 2000, 2000]);
  assert.equal(reads, 6, 'six polls (0, 2, 4, 6, 8, 10 s), one read each');
});

// ─── TRD 95-04: one count ───

test('95-04 7. limit 1 with A\'s job in slot1 and an old script in slot2: the waiter says 2/1 held and waits', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101, session: fx.SESSION_A });
  // sessionHolder starts its holders 5 min before T0; this case wants 3 min.
  const metaFile = path.join(h.heavyDir, 'slot1', 'meta.json');
  fs.writeFileSync(metaFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(metaFile, 'utf-8')), started_at: new Date(T0 - 3 * 60000).toISOString() }) + '\n');
  fx.writeSlotDir(h.heavyDir, 2, { pid: 6102, hhmm: hhmmLocal(T0 - 9 * 60000), cwd: '/tmp/src/old', command: 'npm test -- --watch=false' });
  const { opts, lines } = waitOpts(h, clock(), { isAlive: () => true, waitS: 0 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(lines[0], '[aoforge] waiting for a heavy slot: slots: 2/1 held by slot1 session aaaaaaaa go test 3m, slot2 old script npm test 9m; 0 ahead; waited 0m00s\n');
  assert.deepEqual(fs.readdirSync(h.heavyDir).sort(), ['slot1', 'slot2'], 'no third slot');
});

test('95-07 2. labelOf skips env and its assignments: env TMPDIR=/x npm test is npm test (heavy); env TMPDIR=/x make daemon is make daemon', () => {
  assert.deepEqual(runner.labelOf(['env', 'TMPDIR=/x', 'npm', 'test']), { label: 'npm test', kind: 'heavy', creates_containers: true });
  assert.deepEqual(runner.labelOf(['env', 'TMPDIR=/x', 'make', 'daemon']), { label: 'make daemon', kind: null, creates_containers: false });
  assert.equal(runner.labelOf(['timeout', '600', '/usr/bin/make', 'daemon']).label, 'make daemon');
});

// Keep this case last (TRD 95-02).
// ─── TRD 96-05: the runner reads inline when there is no capacity check ───

test('96-05 9. runner: no capacity file; one inline reading for the whole wait names the limits; with NO_REFRESH the why is fixed fallback (off)', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  // The tight machine (25 % free) gives heavy 1. B's override 2 holds while B and C fill both slots; it is cleared
  // during the first sleep (the limits line names the inline check), and the slots free during the second.
  const m = fx.machineSeams({ levelPct: 25 });
  capacity.writeOverride({ home: h.home, now: () => T0 }, { values: { heavy_slots: 2 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' });
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const freeBoth = () => ['slot1', 'slot2'].forEach((d) => fs.rmSync(path.join(h.heavyDir, d), { recursive: true, force: true }));
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => capacity.clearOverride({ home: h.home }), 2: freeBoth } });
  const seams = { exec: m.exec, platform: m.platform, cpus: m.cpus, procRoot: m.procRoot };
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, ...seams });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.equal(m.calls.filter((x) => x.cmd === 'sysctl').length, 1, 'one reading across the polls');
  assert.equal(c.polls, 2, 'three looks: the first, then one after each sleep');
  assert.ok(lines.includes(`[aoforge] heavy slots now 1 (was 2; capacity check ${hhmmLocal(T0)})\n`), lines.join(''));
  assert.equal(JSON.parse(fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8')).checked_at, new Date(T0).toISOString());

  // Switched off: no reading, the fixed fallback (heavy 2) named as such once the override (3) is cleared.
  const off = shimSetup(t);
  const m2 = fx.machineSeams({ levelPct: 25 });
  capacity.writeOverride({ home: off.h.home, now: () => T0 }, { values: { heavy_slots: 3 }, hours: 1, set_by: fx.SESSION_B.id, reason: 'soak' });
  for (const n of [1, 2, 3]) sessionHolder(off.h, n, { pid: 6100 + n });
  const freeAll = () => ['slot1', 'slot2', 'slot3'].forEach((d) => fs.rmSync(path.join(off.h.heavyDir, d), { recursive: true, force: true }));
  const c2 = fx.scriptedClock({ start: T0, actions: { 1: () => capacity.clearOverride({ home: off.h.home }), 2: freeAll } });
  const job2 = jobOpts(off.h, { now: c2.now, sleep: c2.sleep, isAlive: () => true, exec: m2.exec, platform: m2.platform, cpus: m2.cpus, procRoot: m2.procRoot });
  const env = { ...job2.opts.env, AOFORGE_RESOURCES_NO_REFRESH: '1' };
  assert.equal(await runner.runJob({ ...job2.opts, env, argv: [off.fakeJob] }), 0, job2.lines.join(''));
  assert.equal(m2.calls.filter((x) => x.cmd === 'sysctl').length, 0);
  assert.ok(job2.lines.includes('[aoforge] heavy slots now 2 (was 3; fixed fallback (off))\n'), job2.lines.join(''));
});

test('96-05 13. isolation: A\'s gate takes the reading; B\'s runner then starts with zero exec calls and the same checked_at; the record names no session', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const mA = fx.machineSeams();
  const gateA = gate.run(agentPayload({ sessionId: fx.SESSION_A.id, toolUseId: 'a1' }), { home: h.home, env: {}, stderr: () => {}, sleepSync: () => {}, ...mA });
  assert.equal(gateA, null);
  assert.equal(mA.calls.filter((x) => x.cmd === 'sysctl').length, 1, 'A took the reading');
  const file = resourcePaths({ home: h.home }).capacityFile;
  const bytes = fs.readFileSync(file, 'utf-8');
  const rec = JSON.parse(bytes);

  const mB = fx.machineSeams();
  const seen = [];
  const readCap = (o) => {
    const rc = capacity.readCapacity(o);
    seen.push(rc);
    return rc;
  };
  const envB = { PATH: path.dirname(process.execPath), CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id, CLAUDE_PID: String(process.ppid) };
  const { opts, lines } = jobOpts(h, { env: envB, readCapacity: readCap, exec: mB.exec, platform: mB.platform, cpus: mB.cpus, procRoot: mB.procRoot });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.deepEqual(mB.calls, [], 'B made no exec call');
  assert.equal(seen[0].capacity.checked_at, rec.checked_at);
  assert.deepEqual(seen[0].inline, { taken: false, why: 'fresh' });
  assert.equal(fs.readFileSync(file, 'utf-8'), bytes, 'B never rewrote the record');

  const scrubbed = JSON.parse(bytes);
  if (scrubbed.reading && scrubbed.reading.agents) delete scrubbed.reading.agents.by_session;
  if (scrubbed.override) delete scrubbed.override.set_by;
  const text = JSON.stringify(scrubbed);
  for (const s of [fx.SESSION_A.id, fx.SESSION_B.id]) assert.ok(!text.includes(s.slice(0, 8)), `the record names ${s.slice(0, 8)}`);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
