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
      // TRD 100-03 (named change): no known docker path, so a docker ENOENT never stats the real machine.
      dockerPaths: [],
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

/**
 * capacity.json checked 30 min before T0 (fresh: no refresh) with `limits` merged over the defaults. TRD 100-01 (named
 * fixture change): the record has no reading, so a heavy waiter behind a holder would take a pulse; a calm shared pulse
 * cache taken at T0 answers its polls instead (load1 1.2: every job signal clear), and no pulse runs.
 */
function capacityAt(h, limits, checkedAt = T0 - 30 * 60000) {
  const file = resourcePaths({ home: h.home }).capacityFile;
  const rec = fx.capacityFile({ checked_at: new Date(checkedAt).toISOString(), limits: { heavy_slots: 1, light_slots: 1, agents_per_session: 1, ...limits } });
  fs.writeFileSync(file, JSON.stringify(rec));
  fx.pulseCacheFile(h, { now: T0 });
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

// ─── TRD 100-01: heavy jobs admitted by live load ───

const BUSY_32 = 'machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms)';

/** waitOpts for a heavy waiter gated by the readMachine seam `seq`: count 2, every pid alive, unless `more` says. */
function gatedOpts(h, c, seq, more = {}) {
  return waitOpts(h, c, { count: 2, readMachine: seq, isAlive: () => true, ...more });
}

/** Every file under `dir` with its bytes (base64), sorted by path. */
function filesUnder(dir) {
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

function queueEntryOf(h, pid = process.pid) {
  return JSON.parse(fs.readFileSync(path.join(h.stateDir, 'queue', 'heavy', `${pid}.json`), 'utf-8'));
}

test('100-01 10. spike then calm: A waits two polls on machine busy (line and queue entry), then claims slot2 on the third, 4 s on', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const seq = fx.machineSequence([{ load1: 32.1 }, { load1: 32.1 }, { load1: 4 }]);
  let entry = null;
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => { entry = queueEntryOf(h); } } });
  const { opts, lines } = gatedOpts(h, c, seq);
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 2, dir: path.join(h.heavyDir, 'slot2') });
  assert.equal(r.waitedMs, 4000);
  assert.deepEqual(lines, [`[aoforge] waiting for a heavy slot: ${BUSY_32}; 1 heavy running; 0 ahead; waited 0m00s\n`]);
  assert.equal(entry.reason, `${BUSY_32}; 1 heavy running`);
  assert.equal(seq.signalCalls, 3, 'the signals are read on every poll');
  assert.deepEqual(fs.readdirSync(path.join(h.stateDir, 'queue', 'heavy')), [], 'left the queue');
});

test('100-01 11. tightens mid-wait: both slots held, poll 2 frees slot2 at load1 25: the reason turns from slots to machine busy at once; load1 5 claims', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const seq = fx.machineSequence([{ load1: 25 }, { load1: 25 }, { load1: 5 }]);
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true }) } });
  const { opts, lines } = gatedOpts(h, c, seq);
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 2);
  assert.equal(r.waitedMs, 4000);
  assert.equal(lines.length, 2, lines.join(''));
  assert.match(lines[0], /^\[aoforge\] waiting for a heavy slot: slots: 2\/2 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m; 0 ahead; waited 0m00s\n$/);
  assert.equal(lines[1], '[aoforge] waiting for a heavy slot: machine busy: load1 25.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m02s\n');
});

test('100-01 12. the floor: no heavy holder at load1 50 and swap 3 GiB/h: claimed on the first poll, silent, the signals never read', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const seq = fx.machineSequence([{ load1: 50, swapRateGibH: 3 }]);
  const { opts, lines } = gatedOpts(h, clock(), seq);
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 1);
  assert.equal(r.waited, false);
  assert.deepEqual(lines, []);
  assert.equal(seq.calls, 1, 'one memory read');
  assert.equal(seq.signalCalls, 0, 'the signals are not read');
});

test('100-01 13. floor edge: light holders only claim at once; an old-script heavy holder (owner line, no meta) is a heavy job running', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.lightDir, 1, { pid: 6201, command: 'node --test a.test.cjs' });
  const seq = fx.machineSequence([{ load1: 40 }]);
  const r = await runner.waitForSlot(gatedOpts(h, clock(), seq).opts);
  assert.equal(r.claimed.slot, 1);
  assert.equal(seq.signalCalls, 0);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  fx.writeSlotDir(h2.heavyDir, 1, { pid: 6301, command: 'go test ./...' });
  const seq2 = fx.machineSequence([{ load1: 40 }]);
  const w = gatedOpts(h2, clock(), seq2, { waitS: 0 });
  const r2 = await runner.waitForSlot(w.opts);
  assert.equal(r2.gaveUp, true);
  assert.equal(r2.reason, 'machine busy: load1 40.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running');
  assert.equal(seq2.signalCalls, 1);
});

test('100-01 14. a stuck holder is no heavy job running: B\'s stalled old script in slot1, load1 40: A claims slot2 at once, its slot untouched', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { exec, isAlive } = fx.stalledOldScript(h, { now: T0 });
  const before = filesUnder(path.join(h.heavyDir, 'slot1'));
  const seq = fx.machineSequence([{ load1: 40 }]);
  const { opts, lines } = gatedOpts(h, clock(), seq, { exec, isAlive });
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 2, dir: path.join(h.heavyDir, 'slot2') });
  assert.deepEqual(lines, []);
  assert.equal(seq.signalCalls, 0, 'the floor: nothing runs, the signals are not read');
  assert.deepEqual(filesUnder(path.join(h.heavyDir, 'slot1')), before, 'the stuck holder\'s slot dir is byte-identical');
});

test('100-01 15. stuck plus running: B stuck in slot1, C running in slot2, count 3, load1 40: A waits and the reason names both', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { exec, isAlive } = fx.stalledOldScript(h, { now: T0 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const seq = fx.machineSequence([{ load1: 40 }]);
  const { opts, lines } = gatedOpts(h, clock(), seq, { exec, isAlive, count: 3, waitS: 0 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.equal(r.reason, 'machine busy: load1 40.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running, 1 stuck not counted');
  assert.equal(lines[0], `[aoforge] waiting for a heavy slot: ${r.reason}; 0 ahead; waited 0m00s\n`);
});

test('100-01 16. the locked re-check: a holder written between A\'s look and its claim makes the floor claim come back null; the next poll reads the signals', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const seq = fx.machineSequence([{ load1: 32.1 }]);
  let wrote = false;
  const readMachine = (a) => {
    // Another waiter claimed first: its holder lands after A looked (no holder) and before A's claim.
    if (!wrote) {
      wrote = true;
      fx.writeSlotDir(h.heavyDir, 1, { pid: 9001, meta: fx.pluginMeta({ pid: 9001, session_id: fx.SESSION_B.id, started_at: new Date(T0).toISOString() }) });
    }
    return seq(a);
  };
  const { opts, lines } = gatedOpts(h, clock(), readMachine, { waitS: 2 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.deepEqual(fs.readdirSync(h.heavyDir), ['slot1'], 'A never claimed');
  assert.equal(seq.signalCalls, 1, 'poll 1 took the floor (no read); poll 2 read them');
  assert.equal(lines.length, 2, lines.join(''));
  assert.equal(lines[0], '[aoforge] waiting for a heavy slot: machine busy: another heavy job is starting; 1 heavy running; 0 ahead; waited 0m00s\n');
  assert.equal(lines[1], `[aoforge] waiting for a heavy slot: ${BUSY_32}; 1 heavy running; 0 ahead; waited 0m02s\n`);
});

test('100-01 17. three waiters in three processes poll together with no heavy job running: exactly one claims, two wait on machine busy', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const { spawn } = require('child_process');
  const driver = path.join(h.home, 'waiter.cjs');
  fs.writeFileSync(
    driver,
    [
      "'use strict';",
      "const fs = require('fs');",
      "const path = require('path');",
      'const [home, dir, runnerPath, pathsPath, probePath, fixturesPath] = process.argv.slice(2);',
      'const probe = require(probePath);',
      'const realCalls = [];',
      "probe.realExec = (cmd) => { realCalls.push(String(cmd)); throw new Error('real exec called in a test: ' + cmd); };",
      'const fx = require(fixturesPath);',
      'const runner = require(runnerPath);',
      'const { resourcePaths } = require(pathsPath);',
      'const wait = (ms) => new Promise((r) => setTimeout(r, ms));',
      'const out = (body) => fs.writeFileSync(path.join(dir, `out-${process.pid}.json`), JSON.stringify(body));',
      '(async () => {',
      '  fs.writeFileSync(path.join(dir, `ready-${process.pid}`), "");',
      '  const until = Date.now() + 15000;',
      "  while (!fs.existsSync(path.join(dir, 'go'))) { if (Date.now() > until) throw new Error('no start barrier'); await wait(2); }",
      "  let t = Date.parse('2026-12-28T12:30:00.000Z');",
      '  const lines = [];',
      '  const seq = fx.machineSequence([{ load1: 32.1 }]);',
      '  const r = await runner.waitForSlot({',
      "    kind: 'heavy', count: 3, admitBytes: 5 * fx.GIB, label: 'go test', pid: process.pid, session_id: null, agent_id: null,",
      "    cwd: home, command: 'go test ./...', waitS: 6, paths: resourcePaths({ home, env: {} }), home, env: {}, platform: 'darwin', fs,",
      '    now: () => t, sleep: async (ms) => { await wait(100); t += ms; },',
      "    readMemory: () => seq({ signals: false }).memory, exec: () => ({ status: 1, stdout: '', stderr: 'ps: none', timedOut: false }),",
      '    readMachine: seq, stderr: (s) => lines.push(s),',
      '  });',
      '  out({ pid: process.pid, claimed: r.claimed || null, gaveUp: !!r.gaveUp, reason: r.reason || null, lines, realCalls });',
      '  if (r.claimed) {',
      '    const u2 = Date.now() + 20000;',
      "    while (!fs.existsSync(path.join(dir, 'release')) && Date.now() < u2) await wait(20);",
      '  }',
      '})().catch((e) => { out({ error: String((e && e.stack) || e) }); process.exit(1); });',
    ].join('\n') + '\n',
  );
  const dir = path.join(h.home, 'race');
  fs.mkdirSync(dir);
  const args = [driver, h.home, dir, path.join(__dirname, 'runner.cjs'), path.join(__dirname, 'paths.cjs'), path.join(__dirname, 'probe.cjs'), path.join(__dirname, '..', '__fixtures__', 'resource-fixtures.cjs')];
  const env = { HOME: h.home, PATH: path.dirname(process.execPath), AOFORGE_RESOURCES_NO_REFRESH: '1', AOFORGE_RESOURCES_CPUS: '16' };
  const children = [0, 1, 2].map(() => spawn(process.execPath, args, { env, stdio: 'ignore' }));
  const exited = children.map((ch) => new Promise((resolve) => ch.on('exit', resolve)));
  t.after(() => children.forEach((ch) => { try { ch.kill('SIGKILL'); } catch { /* gone */ } }));
  const waitFor = async (pred, what) => {
    const until = Date.now() + 20000;
    while (!pred()) {
      if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  await waitFor(() => fs.readdirSync(dir).filter((f) => f.startsWith('ready-')).length === 3, 'three ready waiters');
  fs.writeFileSync(path.join(dir, 'go'), '');
  await waitFor(() => fs.readdirSync(dir).filter((f) => f.startsWith('out-')).length === 3, 'three results');
  fs.writeFileSync(path.join(dir, 'release'), '');
  await Promise.all(exited);
  const results = fs.readdirSync(dir).filter((f) => f.startsWith('out-')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')));
  for (const res of results) assert.equal(res.error, undefined, res.error);
  const claimed = results.filter((res) => res.claimed);
  const waited = results.filter((res) => res.gaveUp);
  assert.equal(claimed.length, 1, JSON.stringify(results));
  assert.equal(waited.length, 2, JSON.stringify(results));
  for (const res of waited) {
    assert.equal(res.reason, `${BUSY_32}; 1 heavy running`);
    assert.ok(res.lines.some((l) => l.includes(`${BUSY_32}; 1 heavy running; `)), res.lines.join(''));
  }
  for (const res of results) assert.deepEqual(res.realCalls, [], 'no child called the real exec');
});

test('100-01 18. memory first: load1 40 with 1 GiB free and a holder waits on memory; with 16 GiB back it is machine busy', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const short = await runner.waitForSlot(gatedOpts(h, clock(), fx.machineSequence([{ load1: 40 }], { availGiB: 1 }), { waitS: 0 }).opts);
  assert.equal(short.reason, 'memory: 1.0 GiB free (after 0.0 GiB just admitted), this job needs 5.0 GiB');
  const roomy = await runner.waitForSlot(gatedOpts(h, clock(), fx.machineSequence([{ load1: 40 }], { availGiB: 16 }), { waitS: 0 }).opts);
  assert.equal(roomy.reason, 'machine busy: load1 40.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running');
});

test('100-01 19. the light lane is never gated: a light waiter with load1 50 and a heavy holder claims a free light slot at once', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const seq = fx.machineSequence([{ load1: 50 }]);
  const { opts, lines } = gatedOpts(h, clock(), seq, { kind: 'light', count: 1, admitBytes: 2.5 * GIB });
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 1, dir: path.join(h.lightDir, 'slot1') });
  assert.deepEqual(lines, []);
  assert.equal(seq.calls, 0, 'readMachine is never called for a light job');
});

test('100-01 20. unknown is clear: every signal unknown with a heavy holder is claimed on the first poll', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const seq = fx.machineSequence([{ load1: null, pressure: null, swapRateGibH: null, swapFreeGib: null }]);
  const r = await runner.waitForSlot(gatedOpts(h, clock(), seq).opts);
  assert.equal(r.claimed.slot, 2);
  assert.equal(seq.signalCalls, 1);
});

test('100-01 21. a readMachine that throws: one line, once; the job waits and claims on memory and slots alone', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  const seq = fx.machineSequence(['throw']);
  const c = fx.scriptedClock({ start: T0, actions: { 2: () => fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true }) } });
  const { opts, lines } = gatedOpts(h, c, seq);
  const r = await runner.waitForSlot(opts);
  assert.equal(r.claimed.slot, 2);
  assert.deepEqual(
    lines.filter((l) => l.includes('could not read the machine signals')),
    ['[aoforge] could not read the machine signals (machine read failed); admitting on memory and slots\n'],
  );
  assert.equal(seq.calls, 3, 'tried on every poll');
});

test('100-01 22. the deadline: load1 30 for the whole wait gives up with the machine-busy reason; the exit-75 message names it', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const r = await runner.waitForSlot(gatedOpts(h, fx.scriptedClock({ start: T0 }), fx.machineSequence([{ load1: 30 }]), { waitS: 6 }).opts);
  assert.equal(r.gaveUp, true);
  assert.equal(r.waitedMs, 6000);
  assert.equal(r.reason, 'machine busy: load1 30.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running');

  const job = shimSetup(t);
  sessionHolder(job.h, 1, { pid: 6101 });
  fs.writeFileSync(resourcePaths({ home: job.h.home }).capacityFile, JSON.stringify(fx.signalsCapacityFile({ now: T0, ageSec: 40, load1: 30, heavySlots: 2 })));
  const c = fx.scriptedClock({ start: T0 });
  const { opts, lines } = jobOpts(job.h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 6 });
  assert.equal(await runner.runJob({ ...opts, argv: [job.fakeJob] }), 75);
  assert.deepEqual(job.shim.records('fake-job'), [], 'the job never ran');
  const gaveUp = lines.find((l) => l.startsWith('[aoforge] gave up'));
  assert.ok(
    gaveUp.startsWith(`[aoforge] gave up after 0m06s waiting for a heavy slot (machine busy: load1 30.00 at or above 10 cpus (reading at ${hhmmLocal(T0 - 40000)}, 46 s old); 1 heavy running). `),
    gaveUp,
  );
});

test('100-01 23. isolation: B\'s holder counts and B\'s six younger waiters are no signal; A claims or waits on 1 heavy running; B\'s files stay byte-identical', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const writeA = () => fx.writeQueueEntry(h.stateDir, 'heavy', { pid: process.pid, session_id: fx.SESSION_A.id, since: new Date(T0 - 60000).toISOString() });
  writeA();
  for (let i = 0; i < 6; i++) fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 6201 + i, session_id: fx.SESSION_B.id, since: new Date(T0 - 30000 + i * 1000).toISOString() });
  const bFiles = () => filesUnder(h.home).filter(([p]) => p.includes(`${path.sep}slot1${path.sep}`) || /queue\/heavy\/62\d\d\.json$/.test(p));
  const before = bFiles();
  assert.equal(before.length, 8, 'B\'s owner, meta and six queue entries');

  const calm = await runner.waitForSlot(gatedOpts(h, clock(), fx.machineSequence([{ load1: 4 }])).opts);
  assert.equal(calm.claimed.slot, 2, 'ahead 0: B\'s queue never holds A back');
  fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true });

  writeA();
  const busy = await runner.waitForSlot(gatedOpts(h, clock(), fx.machineSequence([{ load1: 30 }]), { waitS: 0 }).opts);
  assert.equal(busy.reason, 'machine busy: load1 30.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running');
  assert.deepEqual(bFiles(), before, 'B\'s slot dir, meta and six entries are byte-identical');
});

// runJob wiring: a temp home, the fake-job shim, sysctl and vm_stat from a pulse sequence.

/** sysctl and vm_stat from `pulse` (fx.pulseSequence), ps and lsof from the quiet machine. */
function pulseExec(pulse) {
  const quiet = fx.fakeExec(fx.quietCpuScenario());
  return (cmd, args, o) => (['sysctl', 'vm_stat'].includes(path.basename(String(cmd))) ? pulse.exec(cmd, args, o) : quiet(cmd, args, o));
}

function writeSignalsRecord(h, opts) {
  fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(fx.signalsCapacityFile({ now: T0, ...opts })));
}

const cmds = (pulse) => pulse.calls.map((x) => x.cmd);

test('100-01 24. runJob, a record 40 s old: no pulse; each poll behind a holder calls sysctl once (readMemory), never vm_stat', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  sessionHolder(h, 1, { pid: 6101 });
  writeSignalsRecord(h, { ageSec: 40, heavySlots: 1 });
  const pulse = fx.pulseSequence([3]);
  const c = fx.scriptedClock({ start: T0 });
  const { opts } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 4, readMemory: undefined, exec: pulseExec(pulse) });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  assert.deepEqual(cmds(pulse), ['sysctl', 'sysctl', 'sysctl'], 'three polls, one readMemory each');
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).pulseFile), false, 'no pulse, no cache');
});

test('100-01 25. runJob, a record 3 min old: the first gated poll takes one pulse (its memory answers the memory rule) and writes pulse.json; the next reads it', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  sessionHolder(h, 1, { pid: 6101 });
  writeSignalsRecord(h, { ageSec: 180, heavySlots: 2 });
  const pulse = fx.pulseSequence([3], { levelPct: 10 });
  const c = fx.scriptedClock({ start: T0 });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 2, readMemory: undefined, exec: pulseExec(pulse) });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  assert.deepEqual(cmds(pulse), ['sysctl', 'vm_stat', 'sysctl'], 'poll 1: the pulse alone; poll 2: the cache and readMemory');
  assert.equal(lines[0], '[aoforge] waiting for a heavy slot: memory: 3.2 GiB free (after 0.0 GiB just admitted), this job needs 5.0 GiB; 0 ahead; waited 0m00s\n');
  const cache = JSON.parse(fs.readFileSync(resourcePaths({ home: h.home }).pulseFile, 'utf-8'));
  assert.equal(cache.at, new Date(T0).toISOString());
  assert.equal(cache.cpu.load1, 3);
});

test('100-01 26. runJob live end to end: B holds slot1, the pulse says load1 30 then 3 (the cache aged past 120 s): waits, then runs; no holder: no pulse at all', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  sessionHolder(h, 1, { pid: 6101 });
  writeSignalsRecord(h, { ageSec: 180, heavySlots: 2 });
  const pulse = fx.pulseSequence([30, 3]);
  let now = T0;
  const sleep = async () => {
    now += 121000;
  };
  const { opts, lines } = jobOpts(h, { now: () => now, sleep, isAlive: () => true, readMemory: undefined, exec: pulseExec(pulse), waitS: 300 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 0, lines.join(''));
  assert.deepEqual(cmds(pulse), ['sysctl', 'vm_stat', 'sysctl', 'vm_stat'], 'two pulses, 121 s apart');
  assert.equal(lines[0], '[aoforge] waiting for a heavy slot: machine busy: load1 30.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s\n');
  assert.ok(lines.includes('[aoforge] got heavy slot 2 after 2m01s\n'), lines.join(''));
  assert.deepEqual(fs.readdirSync(h.heavyDir), ['slot1'], 'slot2 released; B\'s slot1 untouched');
  // The record is stamped by the fake clock (12-28), so read the history at that time.
  const [rec] = history.readHistory('jobs', { paths: resourcePaths({ home: h.home }), fs, now: () => now, sinceMs: 3600000 });
  assert.equal(rec.waited_ms, 121000);
  assert.equal(rec.exit, 0);

  const solo = shimSetup(t);
  writeSignalsRecord(solo.h, { ageSec: 180, heavySlots: 2 });
  const p2 = fx.pulseSequence([30]);
  const j2 = jobOpts(solo.h, { now: () => T0, readMemory: undefined, exec: pulseExec(p2) });
  assert.equal(await runner.runJob({ ...j2.opts, argv: [solo.fakeJob] }), 0, j2.lines.join(''));
  assert.deepEqual(cmds(p2), ['sysctl'], 'the floor: readMemory only');
});

test('100-01 27. AOFORGE_RESOURCES_NO_REFRESH=1, a record 3 min old at load1 30 and B\'s holder: no pulse, no cache; held back naming the old reading', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  sessionHolder(h, 1, { pid: 6101 });
  writeSignalsRecord(h, { ageSec: 180, heavySlots: 2, load1: 30 });
  const pulse = fx.pulseSequence([3]);
  const { opts, lines } = jobOpts(h, { now: () => T0, isAlive: () => true, waitS: 0, readMemory: undefined, exec: pulseExec(pulse) });
  const env = { ...opts.env, AOFORGE_RESOURCES_NO_REFRESH: '1' };
  assert.equal(await runner.runJob({ ...opts, env, argv: [fakeJob] }), 75);
  assert.deepEqual(cmds(pulse), ['sysctl'], 'readMemory only: no vm_stat, no pulse');
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).pulseFile), false);
  const gaveUp = lines.find((l) => l.startsWith('[aoforge] gave up'));
  assert.ok(gaveUp.includes(`(machine busy: load1 30.00 at or above 10 cpus (reading at ${hhmmLocal(T0 - 180000)}, 3 min old (no new reading: off)); 1 heavy running)`), gaveUp);
});

// ─── TRD 100-02: a listed light request runs in the heavy lane ───

const G = (x) => Math.round(x * GIB);
const GO_TEST_PROMO = { label: 'go test', p90_rss: G(2.3), n: 178, budget_bytes: G(2.1) };

/** A `go` on the shim PATH that is the fake job (so `go test ...` is labelled `go test` and runs nothing real). */
function goShim(shim) {
  const go = path.join(shim.binDir, 'go');
  fs.copyFileSync(path.join(shim.binDir, 'fake-job'), go);
  fs.chmodSync(go, 0o755);
  return { PATH: [shim.binDir, path.dirname(process.execPath)].join(path.delimiter) };
}

function writePromoted(h, now = Date.now(), more = {}) {
  fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(fx.promotedCapacityFile({ now, ...more })));
}

const metaOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8'));

test('100-02 10. moved: a light `go test -run TestX ./pkg` with go test listed runs in heavy slot1; meta and record say heavy, asked light, promoted', async (t) => {
  const { h, shim } = shimSetup(t);
  writePromoted(h);
  let meta = null;
  const { opts, lines } = jobOpts(h, { onSpawn: () => { meta = metaOf(path.join(h.heavyDir, 'slot1')); } });
  const env = { ...opts.env, ...goShim(shim) };
  const code = await runner.runJob({ ...opts, env, kind: 'light', argv: ['go', 'test', '-run', 'TestX', './pkg'] });
  assert.equal(code, 0, lines.join(''));
  assert.deepEqual(fs.readdirSync(h.lightDir), [], 'the light dir stays empty');
  assert.equal(meta.kind, 'heavy');
  assert.equal(meta.requested_kind, 'light');
  assert.deepEqual(meta.promoted, GO_TEST_PROMO);
  assert.equal(shim.records('fake-job')[0].env.AOFORGE_SLOT, 'heavy:1');
  const [rec] = jobs(h);
  assert.deepEqual([rec.label, rec.kind, rec.requested_kind, rec.promoted, rec.exit], ['go test', 'heavy', 'light', true, 0]);
  assert.deepEqual(lines, [], 'silent: it claimed at once');
});

test('100-02 11. not listed: a light request whose label is not in light_to_heavy stays light, promoted null in meta and false in the record', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  writePromoted(h);
  let meta = null;
  const { opts } = jobOpts(h, { onSpawn: () => { meta = metaOf(path.join(h.lightDir, 'slot1')); } });
  assert.equal(await runner.runJob({ ...opts, kind: 'light', argv: [fakeJob, '--exit', '0'] }), 0);
  assert.deepEqual(fs.readdirSync(h.heavyDir), []);
  assert.deepEqual([meta.kind, meta.requested_kind, meta.promoted], ['light', 'light', null]);
  const [rec] = jobs(h);
  assert.deepEqual([rec.kind, rec.requested_kind, rec.promoted], ['light', 'light', false]);
});

test('100-02 12. waiting while moved: the line names the move; the queue entry carries it; a record rewritten without the list mid-wait keeps the job heavy', async (t) => {
  const { h, shim } = shimSetup(t);
  writePromoted(h, T0);
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  let entry = null;
  const c = fx.scriptedClock({
    start: T0,
    actions: {
      1: () => {
        entry = JSON.parse(fs.readFileSync(path.join(h.stateDir, 'queue', 'heavy', `${process.pid}.json`), 'utf-8'));
        fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(fx.signalsCapacityFile({ now: T0, ageSec: 40 })));
        fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true });
      },
    },
  });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
  const env = { ...opts.env, ...goShim(shim) };
  assert.equal(await runner.runJob({ ...opts, env, kind: 'light', argv: ['go', 'test', '-run', 'TestX', './pkg'] }), 0, lines.join(''));
  assert.equal(
    lines[0],
    '[aoforge] waiting for a heavy slot (moved from light: go test measures 2.3 GiB, over the 2.1 GiB light budget): slots: 2/2 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m; 0 ahead; waited 0m00s\n',
  );
  assert.deepEqual(entry.promoted, GO_TEST_PROMO);
  assert.equal(entry.requested_kind, 'light');
  assert.ok(lines.includes('[aoforge] got heavy slot 2 after 0m02s\n'), lines.join(''));
  assert.deepEqual(fs.readdirSync(h.lightDir), [], 'never moved back to light');
  const [rec] = history.readHistory('jobs', { paths: resourcePaths({ home: h.home }), fs, now: c.now, sinceMs: 3600000 });
  assert.deepEqual([rec.kind, rec.requested_kind, rec.promoted], ['heavy', 'light', true]);
});

test('100-02 13. never moved: a heavy request for a listed label stays heavy (promoted false); no capacity file (NO_REFRESH) moves nothing', async (t) => {
  const { h, shim } = shimSetup(t);
  writePromoted(h);
  let meta = null;
  const { opts } = jobOpts(h, { onSpawn: () => { meta = metaOf(path.join(h.heavyDir, 'slot1')); } });
  const env = { ...opts.env, ...goShim(shim) };
  assert.equal(await runner.runJob({ ...opts, env, kind: 'heavy', argv: ['go', 'test', './...'] }), 0);
  assert.deepEqual([meta.kind, meta.requested_kind, meta.promoted], ['heavy', 'heavy', null]);
  assert.deepEqual([jobs(h)[0].kind, jobs(h)[0].requested_kind, jobs(h)[0].promoted], ['heavy', 'heavy', false]);

  const off = shimSetup(t);
  let lightMeta = null;
  const j2 = jobOpts(off.h, { onSpawn: () => { lightMeta = metaOf(path.join(off.h.lightDir, 'slot1')); } });
  const env2 = { ...j2.opts.env, ...goShim(off.shim), AOFORGE_RESOURCES_NO_REFRESH: '1' };
  assert.equal(await runner.runJob({ ...j2.opts, env: env2, kind: 'light', argv: ['go', 'test', '-run', 'TestX', './pkg'] }), 0, j2.lines.join(''));
  assert.deepEqual([lightMeta.kind, lightMeta.requested_kind, lightMeta.promoted], ['light', 'light', null]);
  assert.deepEqual(fs.readdirSync(off.h.heavyDir), []);
});

test('100-02 14. isolation: go test measured from B\'s runs moves A\'s light request; A\'s record names A; B\'s light holder and queue entry stay byte-identical', async (t) => {
  const { h, shim } = shimSetup(t);
  const paths = resourcePaths({ home: h.home });
  const at = new Date(Date.now() - 86400000).toISOString();
  const hctx = { paths, fs, now: () => Date.now() };
  for (const r of [
    ...fx.lightRuns('node --test', Array(50).fill(0.5), { session_id: fx.SESSION_B.id, at }),
    ...fx.lightRuns('go test', [3, 3, 3, 3, 3], { session_id: fx.SESSION_B.id, at }),
  ]) history.appendHistory('jobs', r, hctx);
  capacity.runCheck({ home: h.home, fs, kind: 'light', ...fx.machineSeams() });
  const rec0 = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.deepEqual(Object.keys(rec0.limits.light_to_heavy), ['go test']);
  assert.ok(!JSON.stringify(rec0.limits.light_to_heavy).includes(fx.SESSION_B.id.slice(0, 8)), 'the list names no session');
  fx.writeSlotDir(h.lightDir, 1, { pid: 6301, command: 'node --test a.test.cjs', meta: fx.pluginMeta({ pid: 6301, session_id: fx.SESSION_B.id, kind: 'light', label: 'node --test', started_at: at }) });
  const bQueue = fx.writeQueueEntry(h.stateDir, 'light', { pid: 6302, session_id: fx.SESSION_B.id, label: 'node --test' });
  const bFiles = [path.join(h.lightDir, 'slot1', 'owner'), path.join(h.lightDir, 'slot1', 'meta.json'), bQueue];
  const before = bFiles.map((f) => fs.readFileSync(f));
  const { opts, lines } = jobOpts(h, { isAlive: () => true });
  const env = { ...opts.env, ...goShim(shim) };
  assert.equal(await runner.runJob({ ...opts, env, kind: 'light', argv: ['go', 'test', '-run', 'TestX', './pkg'] }), 0, lines.join(''));
  const mine = jobs(h).filter((r) => r.session_id === fx.SESSION_A.id);
  assert.equal(mine.length, 1);
  assert.deepEqual([mine[0].kind, mine[0].requested_kind, mine[0].promoted], ['heavy', 'light', true]);
  bFiles.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]), `${path.basename(f)} is byte-identical`));
});

// ─── TRD 100-03: the container sampler ───

const EventEmitter = require('events');
const STATS_ARGV = ['stats', '--no-stream', '--no-trunc', '--format', '{{.ID}}\t{{.MemUsage}}'];

/** docker's CreatedAt for an epoch ms, in UTC: `2026-12-28 12:30:05 +0000 UTC`. */
function dockerTime(ms) {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} +0000 UTC`;
}

/** The job records, read on the case's fake clock (the record's `at` is T0). */
function jobsAt(h, now = T0) {
  return history.readHistory('jobs', { paths: resourcePaths({ home: h.home }), fs, now: () => now, sinceMs: 3600000 });
}

/** A go test job (the fake job as `go`) on the T0 clock with fast container timers and the case's async exec. */
async function runGo(t, ex, { ms = 300, more = {}, setup } = {}) {
  const { h, shim } = shimSetup(t);
  capacityAt(h, { heavy_slots: 2 });
  if (setup) setup(h);
  const { spy, metas } = spyFs();
  const { opts, lines } = jobOpts(h, { fs: spy, now: () => T0, execAsync: ex, containerFirstMs: 10, containerEveryMs: 20, ...more });
  const env = { ...opts.env, ...goShim(shim) };
  const code = await runner.runJob({ ...opts, env, argv: ['go', 'test', './internal/migrate', '--ms', String(ms)] });
  return { h, code, lines, metas, rec: jobsAt(h)[0] };
}

const kinds = (ex) => ex.calls.map((c) => c.argv[0]);

test('100-03 5. charged: a go test job\'s container created after it started is sampled into its meta (stats for c1 only); the record keeps the peak', async (t) => {
  const ps = fx.dockerJobPsText([
    { id: 'c0', createdAt: dockerTime(T0 - 3600000) },
    { id: 'c1', createdAt: dockerTime(T0 + 5000) },
  ]);
  const ex = fx.fakeExecAsync(fx.containerScenario({ ps, stats: [fx.dockerStatsText([{ id: 'c1', mem: '1.5GiB / 7.654GiB' }]), fx.dockerStatsText([{ id: 'c1', mem: '2GiB / 7.654GiB' }])] }));
  const { code, lines, metas, rec } = await runGo(t, ex);
  assert.equal(code, 0, lines.join(''));
  const stats = ex.calls.filter((c) => c.argv[0] === 'stats');
  assert.ok(stats.length >= 2, `stats calls: ${stats.length}`);
  for (const c of stats) assert.deepEqual(c.argv, [...STATS_ARGV, 'c1'], 'c0 was created before the job');
  const first = metas.find((m) => m.containers);
  assert.deepEqual(first.containers, { count: 1, bytes: 1.5 * GIB, items: [{ id: 'c1', bytes: 1.5 * GIB }], sampled_at: T0 });
  assert.equal(rec.containers_peak_bytes, 2 * GIB);
  assert.equal(rec.label, 'go test');
});

test('100-03 6. isolation: a container labelled with B\'s session is never charged to A; one labelled with A\'s is', async (t) => {
  const ps = fx.dockerJobPsText([
    { id: 'c2', createdAt: dockerTime(T0 + 5000), session: fx.SESSION_B.id },
    { id: 'c3', createdAt: dockerTime(T0 + 5000), session: fx.SESSION_A.id },
  ]);
  const ex = fx.fakeExecAsync(fx.containerScenario({ ps, stats: fx.dockerStatsText([{ id: 'c3', mem: '512MiB / 7.654GiB' }]) }));
  const { code, metas, rec } = await runGo(t, ex, { ms: 200 });
  assert.equal(code, 0);
  for (const c of ex.calls.filter((x) => x.argv[0] === 'stats')) assert.deepEqual(c.argv, [...STATS_ARGV, 'c3']);
  const sampled = metas.filter((m) => m.containers);
  assert.ok(sampled.length >= 1);
  for (const m of sampled) assert.deepEqual(m.containers.items, [{ id: 'c3', bytes: 512 * MIB }]);
  assert.equal(rec.containers_peak_bytes, 512 * MIB);
});

test('100-03 7. no containers: node --test a.test.cjs runs no docker command and records containers_peak_bytes null', async (t) => {
  const { h } = shimSetup(t);
  capacityAt(h, { heavy_slots: 2 });
  fs.writeFileSync(path.join(h.home, 'a.test.cjs'), "require('node:test')('noop', () => {});\n");
  const ex = fx.fakeExecAsync(fx.containerScenario({ ps: fx.dockerJobPsText([{ id: 'c1', createdAt: dockerTime(T0 + 5000) }]) }));
  const exec = fx.fakeExec(fx.quietCpuScenario());
  const { opts, lines } = jobOpts(h, { exec, now: () => T0, execAsync: ex, containerFirstMs: 10, containerEveryMs: 20 });
  const code = await runner.runJob({ ...opts, argv: [process.execPath, '--test', 'a.test.cjs'] });
  assert.equal(code, 0, lines.join(''));
  assert.deepEqual(ex.calls, []);
  assert.deepEqual(exec.calls.filter((c) => c.tool === 'docker'), []);
  const [rec] = jobsAt(h);
  assert.equal(rec.label, 'node --test');
  assert.equal(rec.containers_peak_bytes, null);
});

test('100-03 8. docker fails: ENOENT (dockerPaths [] passed), a docker ps past 3000 ms or a docker stats exiting 1 stops the sampler after that call; nothing is charged', async (t) => {
  const ps = fx.dockerJobPsText([{ id: 'c1', createdAt: dockerTime(T0 + 5000) }]);
  const missing = fx.fakeExecAsync(fx.containerScenario({ ps }), { enoent: ['docker'] });
  const a = await runGo(t, missing, { ms: 200, more: { dockerPaths: [] } });
  assert.equal(a.code, 0);
  assert.equal(missing.calls.length, 1, 'one call, then the sampler stops');
  assert.equal(a.rec.containers_peak_bytes, null);
  assert.ok(!a.metas.some((m) => m.containers));

  const statsFail = fx.fakeExecAsync(fx.containerScenario({ ps, stats: '', statsCode: 1 }));
  const c = await runGo(t, statsFail, { ms: 200 });
  assert.deepEqual(kinds(statsFail), ['ps', 'stats']);
  assert.equal(c.rec.containers_peak_bytes, null);
  assert.ok(!c.metas.some((m) => m.containers));

  const slow = fx.fakeExecAsync(fx.containerScenario({ ps, psDelayMs: 3500 }));
  const b = await runGo(t, slow, { ms: 3300 });
  assert.equal(b.code, 0);
  assert.equal(slow.calls.length, 1, 'the timed-out ps is the last call');
  assert.equal(slow.calls[0].timeout, 3000);
  assert.equal(b.rec.containers_peak_bytes, null);
});

test('100-03 9. budget: each sample is one docker ps and, when a container is charged, one docker stats, both with 3000 ms; no stats when none is', async (t) => {
  const charged = fx.fakeExecAsync(
    fx.containerScenario({ ps: fx.dockerJobPsText([{ id: 'c1', createdAt: dockerTime(T0 + 5000) }]), stats: fx.dockerStatsText([{ id: 'c1', mem: '1GiB / 7.654GiB' }]) }),
  );
  await runGo(t, charged, { ms: 300 });
  const k = kinds(charged);
  const samples = k.filter((x) => x === 'ps').length;
  assert.ok(samples >= 5, `samples: ${samples}`);
  assert.deepEqual(k.slice(0, 10), ['ps', 'stats', 'ps', 'stats', 'ps', 'stats', 'ps', 'stats', 'ps', 'stats']);
  k.forEach((x, i) => assert.equal(x, i % 2 === 0 ? 'ps' : 'stats', `call ${i}`));
  for (const c of charged.calls) {
    assert.equal(c.timeout, 3000);
    assert.equal(c.cmd, 'docker');
    if (c.argv[0] === 'ps') assert.deepEqual(c.argv, fx.DOCKER_JOB_PS_ARGV);
  }

  const none = fx.fakeExecAsync(fx.containerScenario({ ps: fx.dockerJobPsText([{ id: 'c0', createdAt: dockerTime(T0 - 3600000) }]) }));
  const r = await runGo(t, none, { ms: 300 });
  assert.ok(none.calls.length >= 5);
  assert.deepEqual([...new Set(kinds(none))], ['ps'], 'no stats when no container is charged');
  assert.equal(r.rec.containers_peak_bytes, 0, 'it sampled, and charged none');
  assert.deepEqual(r.metas.filter((m) => m.containers)[0].containers, { count: 0, bytes: 0, items: [], sampled_at: T0 });
});

test('100-03 10b. async: while docker ps is pending the heartbeat keeps writing, SIGTERM reaches the child at once, a tick starts no second ps, and a late sample writes nothing', async (t) => {
  const { h } = shimSetup(t);
  capacityAt(h, { heavy_slots: 2 });
  const ex = fx.fakeExecAsync(
    fx.containerScenario({ ps: fx.dockerJobPsText([{ id: 'c1', createdAt: dockerTime(T0 + 5000) }]), psDelayMs: 300, stats: fx.dockerStatsText([{ id: 'c1', mem: '1GiB / 7.654GiB' }]) }),
  );
  const m = beatMachine({ stepMs: 0 });
  const writes = [];
  const spy = {
    ...fs,
    renameSync: (from, to) => {
      if (path.basename(String(to)) === 'meta.json') writes.push({ meta: JSON.parse(fs.readFileSync(from, 'utf-8')), pending: ex.pending });
      return fs.renameSync(from, to);
    },
  };
  const killed = [];
  const signals = new EventEmitter();
  const spawn = () => {
    const child = new EventEmitter();
    child.pid = 424242;
    child.kill = (sig) => {
      killed.push({ sig, pending: ex.pending });
      setImmediate(() => child.emit('exit', null, sig));
      return true;
    };
    return child;
  };
  const { opts } = jobOpts(h, { fs: spy, exec: m.exec, now: m.now, onSpawn: m.onSpawn, spawn, signals, execAsync: ex, containerFirstMs: 10, containerEveryMs: 20, heartbeatEveryMs: 20 });
  const term = setTimeout(() => signals.emit('SIGTERM'), 150);
  t.after(() => clearTimeout(term));
  const code = await runner.runJob({ ...opts, argv: ['go', 'test', './internal/migrate'] });
  assert.equal(code, 143);
  assert.deepEqual(killed, [{ sig: 'SIGTERM', pending: 1 }], 'forwarded while the docker ps was pending');
  const during = writes.filter((w) => w.meta.progress && w.pending === 1);
  assert.ok(during.length >= 2, `heartbeat writes while pending: ${during.length}`);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(ex.pending, 0, 'the late ps has resolved');
  assert.deepEqual(kinds(ex), ['ps'], 'no second ps while one was pending, no stats after the exit');
  assert.ok(!writes.some((w) => w.meta.containers), 'nothing written after the release');
});

test('100-03 10. the heartbeat writes the latest tree sample as rss_sample_bytes into A\'s own meta; B\'s slot meta is byte-identical after A\'s job', async (t) => {
  const { h, shim } = shimSetup(t);
  capacityAt(h, { heavy_slots: 2 });
  sessionHolder(h, 2, { pid: fx.SESSION_B.claudePid });
  const bMeta = path.join(h.heavyDir, 'slot2', 'meta.json');
  const before = fs.readFileSync(bMeta);
  const ps = fx.dockerJobPsText([
    { id: 'c1', createdAt: dockerTime(T0 + 5000), session: fx.SESSION_A.id },
    { id: 'c2', createdAt: dockerTime(T0 + 5000), session: fx.SESSION_B.id },
  ]);
  const ex = fx.fakeExecAsync(fx.containerScenario({ ps, stats: fx.dockerStatsText([{ id: 'c1', mem: '1GiB / 7.654GiB' }]) }));
  const m = beatMachine({ stepMs: 0 });
  const exec = (cmd, args, o) => {
    if (cmd === 'ps' && args[1] === 'pid=,ppid=,rss=') return answer(fx.psText([{ pid: m.child.pid, ppid: process.pid, rssKiB: 1048576 }]));
    return m.exec(cmd, args, o);
  };
  const { spy, metas } = spyFs();
  const { opts, lines } = jobOpts(h, {
    fs: spy,
    exec,
    now: m.now,
    onSpawn: m.onSpawn,
    execAsync: ex,
    sampleFirstMs: 80,
    sampleEveryMs: 10,
    heartbeatEveryMs: 20,
    containerFirstMs: 10,
    containerEveryMs: 20,
  });
  const env = { ...opts.env, ...goShim(shim) };
  assert.equal(await runner.runJob({ ...opts, env, argv: ['go', 'test', './internal/migrate', '--ms', '400'] }), 0, lines.join(''));
  const beats = metas.filter((x) => x.progress);
  assert.ok(beats.length >= 3, `beats: ${beats.length}`);
  assert.equal(beats[0].rss_sample_bytes, null, 'before the first tree sample');
  assert.equal(beats[beats.length - 1].rss_sample_bytes, GIB, 'the latest tree sample');
  assert.ok(metas.length > 0 && metas.every((x) => x.session_id === fx.SESSION_A.id && x.pid === process.pid), 'every meta written is A\'s');
  assert.deepEqual(metas.filter((x) => x.containers).pop().containers.items, [{ id: 'c1', bytes: GIB }]);
  assert.deepEqual(fs.readFileSync(bMeta), before, 'B\'s meta untouched');
});

// ─── TRD 100-04: heavy waiters and running jobs observe ───

// ─── TRD 100-07: the priority lane ───

const priority = require('./priority.cjs');
const HIGH_ENV = Object.freeze({ class: 'high', why: 'env', path: null });
const NORMAL = Object.freeze({ class: 'normal', why: null, path: null });
const waiterFile = (h, pid, sinceMs, more = {}) => fx.writeQueueEntry(h.stateDir, 'heavy', { pid, session_id: fx.SESSION_B.id, since: new Date(sinceMs).toISOString(), ...more });
const clearSeq = () => fx.machineSequence([{ load1: 3 }]);

test('100-07 6. ordering: both slots held, B (normal) queued first, A high (env): slot2 frees and A claims it ahead of B; FIFO within high: an earlier high keeps A waiting', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  sessionHolder(h, 2, { pid: 6102, session: SESSION_C });
  waiterFile(h, 8101, T0 - 5 * 60000);
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true }) } });
  const { opts, lines } = gatedOpts(h, c, clearSeq(), { priority: HIGH_ENV });
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 2, dir: path.join(h.heavyDir, 'slot2') }, lines.join(''));
  assert.match(lines[0], /slots: 2\/2 held by .*; 0 ahead; waited 0m00s\n$/, 'A is first in line although B queued first');

  const fifo = fx.makeResourceHome();
  t.after(fifo.cleanup);
  sessionHolder(fifo, 1, { pid: 6101 });
  waiterFile(fifo, 8201, T0 - 60000, { priority: 'high', priority_why: 'path' });
  const c2 = fx.scriptedClock({ start: T0 });
  const g = gatedOpts(fifo, c2, clearSeq(), { priority: HIGH_ENV, waitS: 4 });
  const r2 = await runner.waitForSlot(g.opts);
  assert.equal(r2.gaveUp, true, 'the earlier high keeps the one free slot');
  assert.match(g.lines[0], /; 1 ahead; /);
});

test('100-07 7. a normal waiter yields while a high waits: two slots free, a high queued (held on memory elsewhere): the reason names it, the entry carries priority normal; it claims once the high leaves', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const high = waiterFile(h, 8201, T0 - 60000, { priority: 'high', priority_why: 'env' });
  let entry = null;
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => { entry = queueEntryOf(h); }, 2: () => fs.rmSync(high) } });
  const { opts, lines } = gatedOpts(h, c, clearSeq(), { priority: NORMAL });
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(r.claimed, { slot: 1, dir: path.join(h.heavyDir, 'slot1') });
  assert.equal(r.waitedMs, 4000);
  assert.equal(lines[0], '[aoforge] waiting for a heavy slot: priority: 1 high-priority job waiting; 1 ahead; waited 0m00s\n');
  assert.deepEqual([entry.priority, entry.priority_why, entry.priority_path, entry.reason], ['normal', null, null, 'priority: 1 high-priority job waiting']);
});

test('100-07 8. starvation: A normal behind a high for priority_starve_minutes turns high (waited) and claims ahead of a high that queued after that moment; never ahead of the high that was already waiting', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const STARVE = 60000;
  const h1 = waiterFile(h, 8201, T0 - 30000, { priority: 'high', priority_why: 'env' });
  let atStarve = null;
  const c = fx.scriptedClock({
    start: T0,
    actions: {
      // At 62 s: A has waited past the 60 s guard; H1 (queued 30 s before A) is still ahead; the holder leaves.
      31: () => {
        atStarve = priority.orderWaiters(require('./slots.cjs').liveWaiters({ paths: resourcePaths({ home: h.home }), fs, isAlive: () => true, kind: 'heavy' }), { nowMs: c.now(), starveMs: STARVE }).map((w) => [w.pid, w.effective.why]);
        fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true });
        sessionHolder(h, 1, { pid: 6103 });
        fs.rmSync(h1);
        // H2 queues after A turned high (A since T0, high from T0 + 60 s).
        waiterFile(h, 8202, T0 + 61000, { priority: 'high', priority_why: 'path' });
      },
      32: () => fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true }),
    },
  });
  const { opts, lines } = gatedOpts(h, c, clearSeq(), { count: 1, priority: NORMAL, starveMs: STARVE, waitS: 120 });
  const r = await runner.waitForSlot(opts);
  assert.deepEqual(atStarve, [[8201, 'env'], [process.pid, 'starved']], 'the high already waiting stays ahead');
  assert.deepEqual(r.claimed, { slot: 1, dir: path.join(h.heavyDir, 'slot1') }, lines.join(''));
  assert.ok(lines.some((l) => l.includes('priority: 1 high-priority job waiting')), 'it yielded before it starved');
});

test('100-07 9. runJob: AOFORGE_HEAVY_PRIORITY=high in the job\'s env, or its cwd under a configured priority path, writes priority high (env or path) into its own queue entry; with neither, normal', async (t) => {
  const entryOf = async (more, config) => {
    const { h, fakeJob } = shimSetup(t);
    capacityAt(h, { heavy_slots: 1 });
    sessionHolder(h, 1, { pid: 6101 });
    if (config) fs.writeFileSync(resourcePaths({ home: h.home }).globalConfigFile, JSON.stringify({ resources: config(h) }));
    let entry = null;
    const c = fx.scriptedClock({ start: T0, actions: { 1: () => { entry = queueEntryOf(h); fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true }); } } });
    const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
    const o = more(opts, h);
    assert.equal(await runner.runJob({ ...o, argv: [fakeJob] }), 0, lines.join(''));
    return [entry.priority, entry.priority_why, entry.priority_path];
  };
  assert.deepEqual(await entryOf((o) => ({ ...o, env: { ...o.env, AOFORGE_HEAVY_PRIORITY: 'high' } })), ['high', 'env', null]);
  const byPath = await entryOf((o, h) => {
    fs.mkdirSync(path.join(h.home, 'src', 'aodex', 'flutter'), { recursive: true });
    return { ...o, cwd: path.join(h.home, 'src', 'aodex', 'flutter') };
  }, (h) => ({ priority_paths: [path.join(h.home, 'src', 'aodex')] }));
  assert.equal(byPath[0], 'high');
  assert.equal(byPath[1], 'path');
  assert.ok(byPath[2].endsWith(path.join('src', 'aodex')), byPath[2]);
  assert.deepEqual(await entryOf((o) => o), ['normal', null, null]);
});

test('100-07 10. isolation: A\'s env and A\'s cwd under the path raise only A; B\'s entry stays normal and byte-identical; B outside the path is normal', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  capacityAt(h, { heavy_slots: 1 });
  sessionHolder(h, 1, { pid: 6101 });
  fs.writeFileSync(resourcePaths({ home: h.home }).globalConfigFile, JSON.stringify({ resources: { priority_paths: [path.join(h.home, 'src', 'aoforge')] } }));
  const bFile = waiterFile(h, 8101, T0 - 60000);
  const bBefore = fs.readFileSync(bFile);
  let entry = null;
  const c = fx.scriptedClock({ start: T0, actions: { 1: () => { entry = queueEntryOf(h); fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true }); } } });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true });
  const env = { ...opts.env, AOFORGE_HEAVY_PRIORITY: 'high' };
  fs.mkdirSync(path.join(h.home, 'src', 'aoforge', 'wt'), { recursive: true });
  assert.equal(await runner.runJob({ ...opts, env, cwd: path.join(h.home, 'src', 'aoforge', 'wt'), argv: [fakeJob] }), 0, lines.join(''));
  assert.equal(entry.priority, 'high');
  assert.ok(fs.readFileSync(bFile).equals(bBefore), "B's entry is never written");
  assert.equal(priority.effectiveOf(JSON.parse(bBefore), { nowMs: T0, starveMs: 30 * 60000 }).class, 'normal');
  const cfg = require('./paths.cjs').resourceConfig({ home: h.home });
  assert.equal(priority.priorityOf({ kind: 'heavy', env: {}, cwd: path.join(h.home, 'src', 'aodex'), config: cfg, home: h.home }).class, 'normal', "B's cwd outside the path");
  assert.equal(priority.priorityOf({ kind: 'heavy', env: {}, cwd: path.join(h.home, 'src', 'aoforge', 'wt'), config: cfg, home: h.home }).class, 'high', "A's cwd inside");
});

test('100-07 11. never preempts: a high waiter behind a running normal holder in slot1 never signals or releases it; no override is written', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const before = filesUnder(h.heavyDir);
  const c = fx.scriptedClock({ start: T0 });
  const { opts } = gatedOpts(h, c, clearSeq(), { count: 1, priority: HIGH_ENV, waitS: 6 });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.deepEqual(filesUnder(h.heavyDir), before, 'the running holder is untouched');
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).overridesFile), false, 'no override');
});

const strain = require('./strain.cjs');
const LOAD_25_RAW = { source: 'pulse', why: null, pressure: 'normal', swap: { rate: 0, minutes: 60 }, load1: 25, cpus: 10, source_text: 'reading taken now in 0 ms' };

/** readMachine over machineSequence that also returns the raw machineSignals result when it read the signals. */
function rawMachine(states, raw) {
  const seq = fx.machineSequence(states);
  const fn = (q) => {
    const r = seq(q);
    return q && q.signals ? { ...r, raw } : r;
  };
  return fn;
}

/** Patch strain.observe for one case: `impl` gets the call; the original comes back after the case. */
function patchObserve(t, impl) {
  const original = strain.observe;
  const calls = [];
  strain.observe = (args) => {
    calls.push(args);
    return impl ? impl(args, original) : original(args);
  };
  t.after(() => {
    strain.observe = original;
  });
  return calls;
}

test('100-04 11. a heavy waiter observes at most every 30 s (0, 30, 60 s over 70 s of 2 s polls); held back at load1 25 for 190 s behind B, the notice names B\'s job', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  sessionHolder(h, 1, { pid: 6101 });
  const seen = [];
  const c = fx.scriptedClock({ start: T0 });
  const { opts } = gatedOpts(h, c, rawMachine([{ load1: 25 }], LOAD_25_RAW), { waitS: 70, observe: () => seen.push(c.now() - T0) });
  const r = await runner.waitForSlot(opts);
  assert.equal(r.gaveUp, true);
  assert.deepEqual(seen, [0, 30000, 60000]);

  const { h: h2, fakeJob } = shimSetup(t);
  fx.sampledHolder(h2, 'heavy', 1, { pid: 6101, session_id: fx.SESSION_B.id, label: 'go test', rssGib: 4, startedAt: new Date(T0 - 10 * 60000).toISOString() });
  writeSignalsRecord(h2, { ageSec: 180, heavySlots: 2 });
  const pulse = fx.pulseSequence([25]);
  const c2 = fx.scriptedClock({ start: T0 });
  const { opts: o2 } = jobOpts(h2, { now: c2.now, sleep: c2.sleep, isAlive: () => true, waitS: 190, readMemory: undefined, exec: pulseExec(pulse) });
  assert.equal(await runner.runJob({ ...o2, argv: [fakeJob] }), 75);
  const notice = JSON.parse(fs.readFileSync(resourcePaths({ home: h2.home }).earlyWarningFile, 'utf-8'));
  assert.equal(notice.episode, T0);
  assert.equal(notice.at, new Date(T0 + 180000).toISOString());
  assert.equal(notice.text, 'load1 25.00 over 2 x 10 cpus');
  assert.deepEqual(notice.top_jobs.map((j) => [j.label, j.session_id]), [['go test', fx.SESSION_B.id]]);
  assert.deepEqual(notice.waiting, { heavy: 1, light: 0 }, 'A itself, waiting');
});

test('100-04 12. no observation: a light waiter never calls observe; a heavy waiter under AOFORGE_RESOURCES_NO_REFRESH=1 with a 3 min old record observes the stale reading and writes nothing', async (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.lightDir, 1, { pid: 6201, meta: holderMeta({ kind: 'light', session_id: fx.SESSION_B.id }) });
  const seen = [];
  const c = fx.scriptedClock({ start: T0 });
  const { opts } = waitOpts(h, c, { kind: 'light', count: 1, waitS: 60, isAlive: () => true, readMachine: rawMachine([{ load1: 25 }], LOAD_25_RAW), observe: () => seen.push(c.now()) });
  assert.equal((await runner.waitForSlot(opts)).gaveUp, true);
  assert.deepEqual(seen, [], 'a light waiter reads no signals and observes nothing');

  const { h: h2, fakeJob } = shimSetup(t);
  sessionHolder(h2, 1, { pid: 6101 });
  writeSignalsRecord(h2, { ageSec: 180, heavySlots: 2, load1: 30 });
  const calls = patchObserve(t);
  const pulse = fx.pulseSequence([3]);
  const c2 = fx.scriptedClock({ start: T0 });
  const { opts: o2 } = jobOpts(h2, { now: c2.now, sleep: c2.sleep, isAlive: () => true, waitS: 40, readMemory: undefined, exec: pulseExec(pulse) });
  const env = { ...o2.env, AOFORGE_RESOURCES_NO_REFRESH: '1' };
  assert.equal(await runner.runJob({ ...o2, env, argv: [fakeJob] }), 75);
  assert.deepEqual(calls, [], 'the stale reading is no observation');
  const p = resourcePaths({ home: h2.home });
  assert.equal(fs.existsSync(p.strainFile), false);
  assert.equal(fs.existsSync(p.earlyWarningFile), false);
});

test('100-04 13. the heartbeat observes each beat from a fresh shared pulse cache (no command); an observe that throws leaves exit 0 and the heartbeat running', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  // A 10 min old record (no inline reading is written), so the shared pulse cache is the beat's reading.
  writeSignalsRecord(h, { ageSec: 600 });
  fx.pulseCacheFile(h, { now: T0, load1: 25 });
  const calls = patchObserve(t);
  const m = beatMachine({ stepMs: 0 });
  const execCalls = [];
  const exec = (cmd, args, o) => {
    execCalls.push(path.basename(String(cmd)));
    return m.exec(cmd, args, o);
  };
  const { spy, metas } = spyFs();
  const { opts } = jobOpts(h, { fs: spy, exec, now: m.now, onSpawn: m.onSpawn, heartbeatEveryMs: 20, kind: 'light' });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob, '--ms', '300'] }), 0);
  const beats = metas.filter((x) => x.progress).length;
  assert.ok(beats >= 3, `beats: ${beats}`);
  assert.equal(calls.length, beats, 'one observation per beat');
  for (const c of calls) {
    assert.equal(c.nowMs, T0);
    assert.equal(c.judged.text, 'load1 25.00 over 2 x 10 cpus');
  }
  assert.deepEqual([...new Set(execCalls)].filter((x) => x === 'sysctl' || x === 'vm_stat'), [], 'the cache answers: no pulse');

  const { h: h2, fakeJob: job2 } = shimSetup(t);
  writeSignalsRecord(h2, { ageSec: 600 });
  fx.pulseCacheFile(h2, { now: T0, load1: 25 });
  strain.observe = () => {
    throw new Error('observer broke');
  };
  const m2 = beatMachine({ stepMs: 0 });
  const s2 = spyFs();
  const { opts: o2, lines } = jobOpts(h2, { fs: s2.spy, exec: m2.exec, now: m2.now, onSpawn: m2.onSpawn, heartbeatEveryMs: 20 });
  assert.equal(await runner.runJob({ ...o2, argv: [job2, '--ms', '300'] }), 0);
  assert.ok(s2.metas.filter((x) => x.progress).length >= 3, 'the heartbeat kept beating');
  assert.ok(!lines.join('').includes('observer broke'), 'a failed observer prints nothing');
});

test('100-04 13b. shared pulses: three heartbeats (60 s) and two heavy waiters (2 s polls) over 5 min with a stale record take at most 3 pulses; a lost cache lock takes none and observes nothing', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeSignalsRecord(h, { ageSec: 600, heavySlots: 2 });
  const paths = resourcePaths({ home: h.home });
  const pulse = fx.pulseSequence([25]);
  let now = T0;
  const clockNow = () => now;
  const config = require('./paths.cjs').RESOURCE_DEFAULTS;
  const reader = () =>
    runner.liveReaders({ o: { home: h.home, exec: pulse.exec, platform: 'darwin', cpus: () => 10 }, env: {}, paths, fs, now: clockNow, isAlive: () => true, config });
  const beats = [reader(), reader(), reader()];
  const waiters = [reader(), reader()];
  const record = () => JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  const memory = () => ({ memory: { available_bytes: 16 * GIB, pressure: 'normal' } });
  for (let sec = 0; sec <= 300; sec += 2) {
    now = T0 + sec * 1000;
    for (const w of waiters) {
      const r = w.readMachine(record, memory)({ signals: true });
      assert.ok(r.raw && r.signals, 'the waiter reads the signals and the raw result');
    }
    if (sec % 60 === 0) for (const b of beats) b.observeBeat();
  }
  const vmStat = pulse.calls.filter((c) => c.cmd === 'vm_stat').length;
  assert.ok(vmStat >= 1 && vmStat <= 3, `pulses: ${vmStat}`);

  // A heartbeat whose stale cache is being refreshed by another reader (its lock held) takes no pulse, observes nothing.
  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  writeSignalsRecord(h2, { ageSec: 600, heavySlots: 2 });
  const p2 = resourcePaths({ home: h2.home });
  fx.pulseCacheFile(h2, { now: T0, ageSec: 600, load1: 25 });
  fs.writeFileSync(p2.pulseLockFile, 'another reader\n');
  const pulse2 = fx.pulseSequence([25]);
  const lost = runner.liveReaders({ o: { home: h2.home, exec: pulse2.exec, platform: 'darwin', cpus: () => 10 }, env: {}, paths: p2, fs, now: () => T0, isAlive: () => true, config });
  lost.observeBeat();
  assert.deepEqual(pulse2.calls, [], 'no pulse');
  assert.equal(fs.existsSync(p2.strainFile), false, 'nothing observed');
});

test('100-04 14. isolation: after A\'s waiter writes the notice, B\'s slot meta and queue entry are byte-identical and no delivery marker exists', async (t) => {
  const { h, fakeJob } = shimSetup(t);
  const bDir = fx.sampledHolder(h, 'heavy', 1, { pid: 6101, session_id: fx.SESSION_B.id, label: 'go test', rssGib: 4, startedAt: new Date(T0 - 10 * 60000).toISOString() });
  const bQueue = fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 6102, session_id: fx.SESSION_B.id, since: new Date(T0 - 60000).toISOString() });
  const before = [fs.readFileSync(path.join(bDir, 'meta.json')), fs.readFileSync(path.join(bDir, 'owner')), fs.readFileSync(bQueue)];
  writeSignalsRecord(h, { ageSec: 180, heavySlots: 2 });
  const pulse = fx.pulseSequence([25]);
  const c = fx.scriptedClock({ start: T0 });
  const { opts } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 190, readMemory: undefined, exec: pulseExec(pulse) });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  const p = resourcePaths({ home: h.home });
  assert.ok(fs.existsSync(p.earlyWarningFile), 'the notice was written');
  assert.deepEqual([fs.readFileSync(path.join(bDir, 'meta.json')), fs.readFileSync(path.join(bDir, 'owner')), fs.readFileSync(bQueue)], before);
  assert.equal(fs.existsSync(p.earlyWarningSeenDir) ? fs.readdirSync(p.earlyWarningSeenDir).length : 0, 0, 'observe never writes a marker');
});

// ─── TRD 100-07: the memory holds in the runner ───

test('100-07 15. B holds slot1: swap used 10.4 GiB holds A with the number, free memory 14% too; with no heavy holder A starts at once and the holds are not read; runJob reads them from the record', async (t) => {
  const run = async (state, { holder = true } = {}) => {
    const h = fx.makeResourceHome();
    t.after(h.cleanup);
    if (holder) sessionHolder(h, 1, { pid: 6101 });
    const seq = fx.machineSequence([state]);
    const c = fx.scriptedClock({ start: T0 });
    const g = gatedOpts(h, c, seq, { waitS: 2 });
    return { r: await runner.waitForSlot(g.opts), lines: g.lines, seq };
  };
  const swapped = await run({ load1: 3, holds: { swapUsedGib: 10.4, memFreePct: 40 } });
  assert.equal(swapped.r.gaveUp, true);
  assert.equal(swapped.r.reason, 'machine busy: swap used 10.4 GiB > 10 (reading taken now in 0 ms); 1 heavy running');
  const tight = await run({ load1: 3, holds: { swapUsedGib: 2, memFreePct: 14 } });
  assert.equal(tight.r.reason, 'machine busy: free memory 14% < 20% (reading taken now in 0 ms); 1 heavy running');
  const floor = await run({ load1: 3, holds: { swapUsedGib: 12, memFreePct: 5 } }, { holder: false });
  assert.deepEqual(floor.r.claimed, { slot: 1, dir: floor.r.claimed.dir });
  assert.equal(floor.seq.signalCalls, 0, 'the floor reads no signal');

  const { h, fakeJob } = shimSetup(t);
  sessionHolder(h, 1, { pid: 6101 });
  const rec = fx.signalsCapacityFile({ now: T0, ageSec: 40, heavySlots: 2 });
  rec.reading.swap.used_bytes = Math.round(10.4 * GIB);
  fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(rec));
  const c = fx.scriptedClock({ start: T0 });
  const { opts, lines } = jobOpts(h, { now: c.now, sleep: c.sleep, isAlive: () => true, waitS: 2 });
  assert.equal(await runner.runJob({ ...opts, argv: [fakeJob] }), 75);
  assert.ok(lines.some((l) => l.includes('machine busy: swap used 10.4 GiB > 10 (reading at ')), lines.join(''));
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
