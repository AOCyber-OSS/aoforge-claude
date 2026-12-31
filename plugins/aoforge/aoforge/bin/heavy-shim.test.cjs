'use strict';

/**
 * The repo-owned `heavy` shim (TRD 95-04, cases 9-17). Every run is `/bin/sh bin/heavy ...` with a temp HOME, the
 * repo's own runner and PATH shims for every tool the runner calls (fx.shimRun / fx.shimEnv). Nothing here reads or
 * writes the real ~/.local/bin/heavy, ~/.cache/heavy-slots or ~/.claude/aoforge.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const fx = require('./lib/__fixtures__/resource-fixtures.cjs');

const STATUS_OUT = 'heavy slot1: pid 4242 08:55 /tmp/wt :: go test ./...\nlight slot1: \n';

/** A temp home with a fresh capacity check (tiny admission sizes, so memory never holds a job back). */
function setup(t, limits = { heavy_slots: 1, light_slots: 1 }) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.freshCapacity(h.home, { ...limits, admit_bytes: { '*heavy': 1, '*light': 1 } });
  const shims = fx.shimTools(h.home);
  const run = (args, more = {}) => fx.shimRun({ home: h.home, args, shims, ...more });
  return { h, shims, run };
}

/** Spawn the shim without waiting; `done` resolves with `{code, signal, stdout, stderr}`. */
function start(s, args, { env = {}, withSystemPath = false } = {}) {
  const child = spawn('/bin/sh', [fx.REPO_HEAVY_SHIM, ...args], {
    cwd: s.h.home,
    env: fx.shimEnv({ home: s.h.home, env, shims: s.shims, withSystemPath }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => {
    stdout += d;
  });
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr })));
  return { child, done };
}

function waitFor(cond, ms = 15000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - started > ms) return reject(new Error('condition not met in time'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

/** Run `heavy <args>` with fake-job touching a file first; return the owner line of `dir/slot<n>` seen while it ran. */
async function ownerWhileRunning(s, args, { dir, slot, env, withSystemPath }) {
  const touch = path.join(s.h.home, `started-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const r = start(s, [...args, '--touch', touch, '--ms', '1500'], { env, withSystemPath });
  await waitFor(() => fs.existsSync(touch));
  const owner = fs.readFileSync(path.join(dir, `slot${slot}`, 'owner'), 'utf-8');
  const res = await r.done;
  return { owner, res, touch };
}

function writeStatusSlots(h) {
  fx.writeSlotDir(h.heavyDir, 1, { pid: 4242, hhmm: '08:55', cwd: '/tmp/wt', command: 'go test ./...' });
  fx.writeSlotDir(h.lightDir, 1, { pid: 1, emptyOwner: true });
}

test('95-04 9. heavy fake-job --exit 3 with a free slot runs under the runner (AOFORGE_SLOT=heavy:1) and exits 3', (t) => {
  const s = setup(t);
  const r = s.run(['fake-job', '--exit', '3']);
  assert.equal(r.status, 3, r.stderr);
  assert.equal(s.shims.records('fake-job')[0].env.AOFORGE_SLOT, 'heavy:1');
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), [], 'released');
});

test('95-04 10. heavy --light fake-job runs in the light lane', (t) => {
  const s = setup(t);
  const r = s.run(['--light', 'fake-job']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(s.shims.records('fake-job')[0].env.AOFORGE_SLOT, 'light:1');
});

test('95-04 11. one limit: limit 1 with a live old-script holder in slot2, HEAVY_WAIT=1 heavy fake-job gives up (75)', (t) => {
  const s = setup(t);
  fx.writeSlotDir(s.h.heavyDir, 2, { pid: process.pid, cwd: '/tmp/old', command: 'npm test' });
  const r = s.run(['fake-job'], { env: { HEAVY_WAIT: '1' } });
  assert.equal(r.status, 75, r.stderr);
  assert.deepEqual(s.shims.records('fake-job'), [], 'the job never ran');
  assert.match(r.stderr, /^\[aoforge\] gave up after \d+m\d\ds waiting for a heavy slot \(slots: 1\/1 held by slot2 old script npm test /m);
});

test('95-04 12. HEAVY_SLOTS=4 does not raise the limit while the runner is reachable', (t) => {
  const s = setup(t);
  fx.writeSlotDir(s.h.heavyDir, 2, { pid: process.pid, cwd: '/tmp/old', command: 'npm test' });
  const r = s.run(['fake-job'], { env: { HEAVY_WAIT: '1', HEAVY_SLOTS: '4' } });
  assert.equal(r.status, 75, r.stderr);
  assert.deepEqual(s.shims.records('fake-job'), []);
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), ['slot2']);
});

test('95-04 13. heavy --status through the shim prints the runner\'s status lines', (t) => {
  const s = setup(t);
  writeStatusSlots(s.h);
  const r = s.run(['--status']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, STATUS_OUT);
});

test('95-04 14. fallback without the runner: the old rules on the same dirs (owner line, HEAVY_SLOTS, dead-owner reclaim, --light)', async (t) => {
  const s = setup(t);
  const fallback = { env: { AOFORGE_SLOT_RUNNER: '/nonexistent/aof-slot.cjs' }, withSystemPath: true };

  const a = await ownerWhileRunning(s, ['fake-job'], { dir: s.h.heavyDir, slot: 1, ...fallback });
  assert.equal(a.res.code, 0, a.res.stderr);
  const touchArg = a.touch;
  assert.match(a.owner, new RegExp(`^pid \\d+ \\d\\d:\\d\\d ${s.h.home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} :: fake-job --touch ${touchArg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} --ms 1500\\n$`));
  assert.equal(s.shims.records('fake-job')[0].env.AOFORGE_SLOT, null, 'no runner: no AOFORGE_SLOT');
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), [], 'the slot is gone after');

  // HEAVY_SLOTS is the fallback's own count: with two live holders, 3 places leave slot3.
  fx.writeSlotDir(s.h.heavyDir, 1, { pid: process.pid, command: 'go test ./...' });
  fx.writeSlotDir(s.h.heavyDir, 2, { pid: process.pid, command: 'npm test' });
  const b = await ownerWhileRunning(s, ['fake-job'], { dir: s.h.heavyDir, slot: 3, env: { ...fallback.env, HEAVY_SLOTS: '3' }, withSystemPath: true });
  assert.equal(b.res.code, 0, b.res.stderr);
  assert.match(b.owner, /^pid \d+ /);
  fs.rmSync(path.join(s.h.heavyDir, 'slot1'), { recursive: true });
  fs.rmSync(path.join(s.h.heavyDir, 'slot2'), { recursive: true });

  // A dead owner's slot is reclaimed.
  const dead = fx.deadPid();
  fx.writeSlotDir(s.h.heavyDir, 1, { pid: dead, command: 'go build ./...' });
  fx.writeSlotDir(s.h.heavyDir, 2, { pid: process.pid, command: 'npm test' });
  const c = await ownerWhileRunning(s, ['fake-job'], { dir: s.h.heavyDir, slot: 1, ...fallback });
  assert.equal(c.res.code, 0, c.res.stderr);
  assert.doesNotMatch(c.owner, new RegExp(`^pid ${dead} `));
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), ['slot2']);

  // --light makes and uses heavy-light-slots.
  fs.rmSync(s.h.lightDir, { recursive: true, force: true });
  const d = await ownerWhileRunning(s, ['--light', 'fake-job'], { dir: s.h.lightDir, slot: 1, ...fallback });
  assert.equal(d.res.code, 0, d.res.stderr);
  assert.match(d.owner, /^pid \d+ \d\d:\d\d .* :: fake-job /);
  assert.deepEqual(fs.readdirSync(s.h.lightDir), []);

  // --status works in the fallback too.
  writeStatusSlots(s.h);
  fs.rmSync(path.join(s.h.heavyDir, 'slot2'), { recursive: true });
  const st = s.run(['--status'], fallback);
  assert.equal(st.status, 0, st.stderr);
  assert.equal(st.stdout, STATUS_OUT);
});

test('95-04 15. no command: usage on stderr, exit 2 (runner path and fallback)', (t) => {
  const s = setup(t);
  const usage = 'usage: heavy [--light] <command...> | heavy --status\n';
  for (const more of [{}, { env: { AOFORGE_SLOT_RUNNER: '/nonexistent/aof-slot.cjs' }, withSystemPath: true }]) {
    for (const args of [[], ['--light']]) {
      const r = s.run(args, more);
      assert.equal(r.status, 2, `${args.join(' ')} ${JSON.stringify(more)}: ${r.stderr}`);
      assert.equal(r.stderr, usage);
    }
  }
});

test('95-04 16. isolation: B\'s live slot is byte-identical after A\'s shim and fallback runs; A\'s waiting entry is A\'s', async (t) => {
  const s = setup(t, { heavy_slots: 2, light_slots: 1 });
  const meta = fx.pluginMeta({ pid: process.pid, session_id: fx.SESSION_B.id, claude_pid: fx.SESSION_B.claudePid, started_at: new Date().toISOString(), cwd: '/tmp/wt-b' });
  fx.writeSlotDir(s.h.heavyDir, 1, { pid: process.pid, cwd: '/tmp/wt-b', command: 'go test ./...', meta });
  const bFiles = ['owner', 'meta.json'].map((f) => path.join(s.h.heavyDir, 'slot1', f));
  const before = bFiles.map((f) => fs.readFileSync(f));
  const asA = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id };

  assert.equal(s.run(['fake-job'], { env: asA }).status, 0);
  assert.equal(s.run(['fake-job'], { env: { ...asA, AOFORGE_SLOT_RUNNER: '/nonexistent/aof-slot.cjs' }, withSystemPath: true }).status, 0);
  bFiles.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]), `${path.basename(f)} is byte-identical`));
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), ['slot1']);

  // Limit 1 now: A waits behind B; its queue entry names A.
  fx.freshCapacity(s.h.home, { heavy_slots: 1, light_slots: 1, admit_bytes: { '*heavy': 1, '*light': 1 } });
  const queueDir = path.join(s.h.stateDir, 'queue', 'heavy');
  const w = start(s, ['fake-job'], { env: { ...asA, HEAVY_WAIT: '3' } });
  await waitFor(() => fs.existsSync(queueDir) && fs.readdirSync(queueDir).length > 0);
  const entries = fs.readdirSync(queueDir).map((f) => JSON.parse(fs.readFileSync(path.join(queueDir, f), 'utf-8')));
  assert.deepEqual(entries.map((e) => e.session_id), [fx.SESSION_A.id]);
  const res = await w.done;
  assert.equal(res.code, 75, res.stderr);
  bFiles.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]), `${path.basename(f)} is still byte-identical`));
});

test('95-04 17. SIGTERM to a running heavy fake-job stops the job, releases the slot and exits 143', async (t) => {
  const s = setup(t);
  const touch = path.join(s.h.home, 'started');
  const r = start(s, ['fake-job', '--touch', touch, '--ms', '5000']);
  await waitFor(() => fs.existsSync(touch));
  r.child.kill('SIGTERM');
  const res = await r.done;
  assert.equal(res.code, 143, res.stderr);
  assert.deepEqual(fs.readdirSync(s.h.heavyDir), []);
  assert.deepEqual(s.shims.records('fake-job'), [], 'the job was stopped before it finished');
});

// ─── TRD 100-05: compatibility end to end through the shim and the runner (cases 7-11) ───

const GIB = 1073741824;
const asA = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id };

/** A capacity record (literal fixture) written into the temp home, checked `ageSec` before now. */
function writeRecord(h, rec) {
  const file = require('./lib/resources/paths.cjs').resourcePaths({ home: h.home }).capacityFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rec));
}

/** A temp home for the 100-05 cases with its PATH shims; `run` and `start` as in setup(). */
function live(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const shims = fx.shimTools(h.home);
  return { h, shims, run: (args, more = {}) => fx.shimRun({ home: h.home, args, shims, ...more }) };
}

/** B's live heavy holder: a plugin slot dir whose owner pid is this test process. Returns its files. */
function bHolder(h, n = 1) {
  const dir = fx.sampledHolder(h, 'heavy', n, { pid: process.pid, session_id: fx.SESSION_B.id, claude_pid: fx.SESSION_B.claudePid, label: 'go test', rssGib: 3, startedAt: new Date().toISOString(), cwd: '/tmp/wt-b' });
  return ['owner', 'meta.json'].map((f) => path.join(dir, f));
}

function jobsOf(h) {
  const { resourcePaths } = require('./lib/resources/paths.cjs');
  return require('./lib/resources/history.cjs').readHistory('jobs', { paths: resourcePaths({ home: h.home }), fs, now: () => Date.now(), sinceMs: 3600000 });
}

test('100-05 7. heavy --light of a label the check moved takes heavy slot1 (meta heavy, asked light) and is recorded promoted; an unlisted label stays light', async (t) => {
  const s = live(t);
  const touch = path.join(s.h.home, 'started-7');
  const argv = ['fake-job', '--touch', touch, '--ms', '1500'];
  const label = require('./lib/resources/runner.cjs').labelOf(argv).label;
  writeRecord(s.h, fx.promotedCapacityFile({ now: Date.now(), ageSec: 10, labels: { [label]: { p90Gib: 2.3, n: 178 } } }));
  const r = start(s, ['--light', ...argv], { env: asA });
  await waitFor(() => fs.existsSync(touch));
  const meta = JSON.parse(fs.readFileSync(path.join(s.h.heavyDir, 'slot1', 'meta.json'), 'utf-8'));
  assert.deepEqual(fs.readdirSync(s.h.lightDir), [], 'the light lane stays empty');
  const res = await r.done;
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual([meta.kind, meta.requested_kind, meta.label, meta.promoted.label], ['heavy', 'light', label, label]);
  assert.equal(s.shims.records('fake-job')[0].env.AOFORGE_SLOT, 'heavy:1');
  const [rec] = jobsOf(s.h);
  assert.deepEqual([rec.kind, rec.requested_kind, rec.promoted], ['heavy', 'light', true]);

  const s2 = live(t);
  writeRecord(s2.h, fx.promotedCapacityFile({ now: Date.now(), ageSec: 10, labels: { 'flutter test': { p90Gib: 2.3, n: 50 } } }));
  const r2 = s2.run(['--light', 'fake-job', '--exit', '0'], { env: asA });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(s2.shims.records('fake-job')[0].env.AOFORGE_SLOT, 'light:1');
});

test('100-05 8. loaded machine: behind B\'s heavy job at load1 30 on 10 cpus, HEAVY_WAIT=3 heavy fake-job exits 75 naming the signal; with B gone it starts at once', (t) => {
  const s = live(t);
  bHolder(s.h);
  writeRecord(s.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 2, load1: 30 }));
  const r = s.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(r.status, 75, r.stderr);
  assert.deepEqual(s.shims.records('fake-job'), [], 'the job never ran');
  const gaveUp = r.stderr.split('\n').find((l) => l.startsWith('[aoforge] gave up'));
  t.diagnostic(`case 8 exit-75 line: ${gaveUp}`);
  assert.match(gaveUp, /^\[aoforge\] gave up after 0m0[3-9]s waiting for a heavy slot \(machine busy: load1 30\.00 at or above 10 cpus \(reading at \d\d:\d\d, \d+ s old\); 1 heavy running\)\. /);
  fs.rmSync(path.join(s.h.heavyDir, 'slot1'), { recursive: true, force: true });
  const t0 = Date.now();
  const again = s.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(again.status, 0, again.stderr);
  assert.ok(Date.now() - t0 < 3000, 'the floor: no wait');
  assert.doesNotMatch(again.stderr, /waiting for a heavy slot/);
});

test('100-05 9. free swap (Mark\'s call, P-60): 1.6 of 14 GiB free while swap is written out holds the job back naming both; low free swap alone admits it; a floor of 0 drops the free-swap reason', (t) => {
  const record = (rate) => {
    const rec = fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 2, load1: 3, swapRateGibH: rate, windowMinutes: 60 });
    rec.reading.swap = { ...rec.reading.swap, total_bytes: 14 * GIB, used_bytes: Math.round(12.4 * GIB) };
    return rec;
  };
  const s = live(t);
  bHolder(s.h);
  writeRecord(s.h, record(2));
  const held = s.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(held.status, 75, held.stderr);
  const line = held.stderr.split('\n').find((l) => l.startsWith('[aoforge] gave up'));
  t.diagnostic(`case 9 exit-75 line: ${line}`);
  assert.ok(line.includes('free swap 1.6 GiB under the 3 GiB floor and swap is being written out'), line);
  assert.ok(line.includes('swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h)'), line);

  // TRD 100-07 (named change, Mark 12-30): 12.4 GiB of swap used is over the new 10 GiB swap-used ceiling, so the
  // free-swap rule is checked alone with that hold off; with the default ceiling the same reading holds the job.
  const s2 = live(t);
  bHolder(s2.h);
  writeRecord(s2.h, record(0.2));
  const cfg2 = require('./lib/resources/paths.cjs').resourcePaths({ home: s2.h.home }).globalConfigFile;
  fs.mkdirSync(path.dirname(cfg2), { recursive: true });
  fs.writeFileSync(cfg2, JSON.stringify({ resources: { swap_used_ceiling_gib: 0 } }));
  const calm = s2.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(calm.status, 0, calm.stderr);
  fs.rmSync(cfg2);
  const ceiling = s2.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(ceiling.status, 75, ceiling.stderr);
  assert.ok(ceiling.stderr.includes('machine busy: swap used 12.4 GiB > 10 ('), ceiling.stderr);

  const s3 = live(t);
  bHolder(s3.h);
  writeRecord(s3.h, record(2));
  const cfg = require('./lib/resources/paths.cjs').resourcePaths({ home: s3.h.home }).globalConfigFile;
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ resources: { swap_free_floor_gib: 0 } }));
  const off = s3.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(off.status, 75, 'the swap rate still holds it back');
  const offLine = off.stderr.split('\n').find((l) => l.startsWith('[aoforge] gave up'));
  assert.ok(offLine.includes('swap written out at 2.0 GiB/h'), offLine);
  assert.ok(!offLine.includes('free swap'), offLine);
});

test('100-05 10. operator settings hold: an override heavy_slots=1 waits on slots at load1 3; max_heavy_slots 1 clamps an override of 3; HEAVY_SLOTS=4 raises nothing', (t) => {
  const capacity = require('./lib/resources/capacity.cjs');
  const s = live(t);
  bHolder(s.h);
  writeRecord(s.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 2, load1: 3 }));
  capacity.writeOverride({ home: s.h.home, env: {}, fs }, { values: { heavy_slots: 1 }, set_by: fx.SESSION_B.id, reason: 'soak' });
  const r = s.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(r.status, 75, r.stderr);
  assert.match(r.stderr, /\(slots: 1\/1 held by slot1 session bbbbbbbb go test /);

  const s2 = live(t);
  bHolder(s2.h);
  writeRecord(s2.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 2, load1: 3 }));
  const cfg = require('./lib/resources/paths.cjs').resourcePaths({ home: s2.h.home }).globalConfigFile;
  fs.mkdirSync(path.dirname(cfg), { recursive: true });
  fs.writeFileSync(cfg, JSON.stringify({ resources: { max_heavy_slots: 1 } }));
  capacity.writeOverride({ home: s2.h.home, env: {}, fs }, { values: { heavy_slots: 3 }, set_by: fx.SESSION_B.id, reason: 'soak' });
  const clamped = s2.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  assert.equal(clamped.status, 75, clamped.stderr);
  assert.match(clamped.stderr, /\(slots: 1\/1 held by slot1 session bbbbbbbb go test /);

  const s3 = live(t);
  bHolder(s3.h);
  writeRecord(s3.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 1, load1: 3 }));
  const env4 = s3.run(['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '2', HEAVY_SLOTS: '4' } });
  assert.equal(env4.status, 75, env4.stderr);
  assert.deepEqual(s3.shims.records('fake-job'), []);
});

test('100-05 11. isolation: B\'s slot dir, meta and queue entry are byte-identical after A waits on a busy machine and runs; A\'s queue entry is A\'s with its own reason', async (t) => {
  const s = live(t);
  const bFiles = bHolder(s.h);
  const queueDir = path.join(s.h.stateDir, 'queue', 'heavy');
  const bQueue = fx.writeQueueEntry(s.h.stateDir, 'heavy', { pid: process.ppid, session_id: fx.SESSION_B.id, since: new Date(Date.now() - 60000).toISOString(), reason: 'B waits' });
  const files = [...bFiles, bQueue];
  const before = files.map((f) => fs.readFileSync(f));
  writeRecord(s.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 3, load1: 30 }));
  const w = start(s, ['fake-job', '--exit', '0'], { env: { ...asA, HEAVY_WAIT: '3' } });
  await waitFor(() => fs.readdirSync(queueDir).length > 1);
  const entries = fs.readdirSync(queueDir).map((f) => JSON.parse(fs.readFileSync(path.join(queueDir, f), 'utf-8')));
  const mine = entries.filter((e) => e.session_id === fx.SESSION_A.id);
  assert.equal(mine.length, 1);
  assert.match(mine[0].reason, /^machine busy: load1 30\.00 at or above 10 cpus /);
  assert.deepEqual([mine[0].requested_kind, mine[0].promoted], ['heavy', null]);
  const res = await w.done;
  assert.equal(res.code, 75, res.stderr);
  writeRecord(s.h, fx.signalsCapacityFile({ now: Date.now(), ageSec: 10, heavySlots: 3, load1: 3 }));
  assert.equal(s.run(['fake-job', '--exit', '0'], { env: asA }).status, 0);
  files.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(before[i]), `${path.basename(f)} is byte-identical`));
});
