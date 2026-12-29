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
