'use strict';

/**
 * Slot dirs and the waiting queue (TRD 93-05). Fake homes only: the real ~/.cache/heavy-slots is never touched.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');

// TRD 100-01: nothing here may reach a real ps, sysctl or docker.
const realExecGuard = fx.forbidRealExec();

const { resourcePaths } = require('./paths.cjs');
const slots = require('./slots.cjs');

const NOW = Date.parse('2026-12-28T12:30:00.000Z');

function setup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  return { h, base: { paths: resourcePaths({ home: h.home }), fs, now: () => NOW } };
}

function meta(over = {}) {
  return { session_id: fx.SESSION_A.id, agent_id: null, claude_pid: null, label: 'go test', admit_bytes: 5368709120, ...over };
}

test('1. claimSlot takes slot1 of an empty dir with the old script owner line and a meta.json', (t) => {
  const { h, base } = setup(t);
  const got = slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid: 4242, cwd: '/tmp/wt', command: 'go test ./...', meta: meta() });
  assert.deepEqual(got, { slot: 1, dir: path.join(h.heavyDir, 'slot1') });
  const owner = fs.readFileSync(path.join(h.heavyDir, 'slot1', 'owner'), 'utf-8');
  assert.match(owner, /^pid 4242 \d\d:\d\d \/tmp\/wt :: go test \.\/\.\.\.\n$/);
  assert.equal(owner.split(' ')[1], '4242');
  const m = JSON.parse(fs.readFileSync(path.join(h.heavyDir, 'slot1', 'meta.json'), 'utf-8'));
  assert.equal(m.schema, 1);
  assert.equal(m.pid, 4242);
  assert.equal(m.session_id, fx.SESSION_A.id);
  assert.equal(m.kind, 'heavy');
  assert.equal(m.label, 'go test');
  assert.equal(m.started_at, '2026-12-28T12:30:00.000Z');
  assert.equal(m.cwd, '/tmp/wt');
  const long = slots.claimSlot({ ...base, kind: 'light', count: 1, pid: 1, cwd: '/w', command: 'x'.repeat(9000), meta: meta() });
  assert.equal(long.dir, path.join(h.lightDir, 'slot1'));
  const line = fs.readFileSync(path.join(long.dir, 'owner'), 'utf-8').trim();
  assert.equal(line.split(' :: ')[1].length, 300, 'the command is cut to 300 characters');
});

test('2. old-script interop: a live old-script slot1 sends the plugin to slot2; with count 1 there is none', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: 'go test ./...' });
  const got = slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid: 4242, cwd: '/w', command: 'npm test', meta: meta() });
  assert.equal(got.slot, 2);
  fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true });
  assert.equal(slots.claimSlot({ ...base, kind: 'heavy', count: 1, pid: 4242, cwd: '/w', command: 'npm test', meta: meta() }), null);
  assert.ok(fs.existsSync(path.join(h.heavyDir, 'slot1', 'owner')), 'the live old-script slot stays');
});

test('3. a dead owner is reclaimed; an empty owner is held for 60 s, then reclaimed', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.deadPid() });
  const got = slots.claimSlot({ ...base, kind: 'heavy', count: 1, pid: 4242, cwd: '/w', command: 'go test', meta: meta() });
  assert.equal(got.slot, 1);
  assert.match(fs.readFileSync(path.join(h.heavyDir, 'slot1', 'owner'), 'utf-8'), /^pid 4242 /);

  const { h: h2, base: b2 } = setup(t);
  fx.writeSlotDir(h2.heavyDir, 1, { pid: 1, emptyOwner: true });
  const ownerFile = path.join(h2.heavyDir, 'slot1', 'owner');
  const fresh = new Date(NOW - 10000);
  fs.utimesSync(ownerFile, fresh, fresh);
  assert.equal(slots.claimSlot({ ...b2, kind: 'heavy', count: 1, pid: 4242, cwd: '/w', command: 'go test', meta: meta() }), null);
  const old = new Date(NOW - 61000);
  fs.utimesSync(ownerFile, old, old);
  assert.equal(slots.claimSlot({ ...b2, kind: 'heavy', count: 1, pid: 4242, cwd: '/w', command: 'go test', meta: meta() }).slot, 1);
});

test('4. isolation: releaseSlot never removes another session\'s live slot; the owner\'s own release does', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: { session_id: fx.SESSION_B.id } });
  const dir = path.join(h.heavyDir, 'slot1');
  assert.equal(slots.releaseSlot({ ...base, dir, pid: fx.SESSION_A.claudePid }), false);
  assert.ok(fs.existsSync(dir));
  assert.equal(slots.releaseSlot({ ...base, dir, pid: fx.SESSION_B.claudePid }), true);
  assert.equal(fs.existsSync(dir), false);
  assert.equal(slots.releaseSlot({ ...base, dir, pid: fx.SESSION_B.claudePid }), false, 'already gone');
});

test('5. freeSlots counts a dead owner as free, a live old-script owner as held, and (95-04) a live slot above count too', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.deadPid() });
  fx.writeSlotDir(h.heavyDir, 2, { pid: process.pid });
  fx.writeSlotDir(h.heavyDir, 3, { pid: process.pid });
  const r = slots.freeSlots({ ...base, kind: 'heavy', count: 2 });
  // RES-23 (TRD 95-04): the live slot3 above the limit counts now; before, it was ignored and free was 1.
  assert.equal(r.free, 0);
  assert.deepEqual(r.held.map((x) => x.slot), [2, 3]);
  assert.equal(slots.freeSlots({ ...base, kind: 'light', count: 1 }).free, 1);
});

test('6. queue: positions by since; dequeue never removes another live entry; prune removes only dead pids', (t) => {
  const { h, base } = setup(t);
  let clock = NOW;
  const q = { ...base, now: () => clock };
  slots.enqueue({ ...q, kind: 'heavy', pid: fx.SESSION_A.claudePid, session_id: fx.SESSION_A.id, label: 'go test', cwd: '/a', reason: 'slots' });
  clock += 1000;
  slots.enqueue({ ...q, kind: 'heavy', pid: fx.SESSION_B.claudePid, session_id: fx.SESSION_B.id, label: 'npm test', cwd: '/b', reason: 'slots' });
  assert.equal(slots.queuePosition({ ...q, kind: 'heavy', pid: fx.SESSION_A.claudePid }), 0);
  assert.equal(slots.queuePosition({ ...q, kind: 'heavy', pid: fx.SESSION_B.claudePid }), 1);
  assert.equal(slots.queuePosition({ ...q, kind: 'heavy', pid: 999999 }), -1);
  slots.updateQueue({ ...q, kind: 'heavy', pid: fx.SESSION_A.claudePid, reason: 'memory: 3.0 GiB free' });
  const qa = JSON.parse(fs.readFileSync(path.join(h.stateDir, 'queue', 'heavy', `${fx.SESSION_A.claudePid}.json`), 'utf-8'));
  assert.equal(qa.reason, 'memory: 3.0 GiB free');
  assert.equal(qa.since, '2026-12-28T12:30:00.000Z', 'since survives an update');

  // A (this process) asks to dequeue B's live entry: refused.
  assert.equal(slots.dequeue({ ...q, kind: 'heavy', pid: fx.SESSION_B.claudePid, selfPid: fx.SESSION_A.claudePid }), false);
  assert.ok(fs.existsSync(path.join(h.stateDir, 'queue', 'heavy', `${fx.SESSION_B.claudePid}.json`)));
  assert.equal(slots.dequeue({ ...q, kind: 'heavy', pid: fx.SESSION_A.claudePid, selfPid: fx.SESSION_A.claudePid }), true);

  const dead = fx.deadPid();
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: dead, session_id: fx.SESSION_B.id });
  assert.deepEqual(slots.pruneDeadWaiters({ ...q, kind: 'heavy' }), [dead]);
  assert.deepEqual(fs.readdirSync(path.join(h.stateDir, 'queue', 'heavy')), [`${fx.SESSION_B.claudePid}.json`]);
});

test('7. twenty claim attempts against count 2 yield exactly two holders until one is released', (t) => {
  const { h, base } = setup(t);
  const claims = [];
  for (let i = 0; i < 20; i++) {
    const got = slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid: process.pid, cwd: '/w', command: `job ${i}`, meta: meta() });
    if (got) claims.push(got);
  }
  assert.deepEqual(claims.map((c) => c.slot), [1, 2]);
  assert.equal(slots.releaseSlot({ ...base, dir: claims[0].dir, pid: process.pid }), true);
  const again = slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid: process.pid, cwd: '/w', command: 'job 21', meta: meta() });
  assert.equal(again.slot, 1);
  assert.deepEqual(fs.readdirSync(h.heavyDir).sort(), ['slot1', 'slot2']);
});

test('95-02 5. isolation: updateSlotMeta on session B\'s slot returns false and leaves its meta.json byte-identical', (t) => {
  const { h, base } = setup(t);
  const bMeta = fx.pluginMeta({ pid: 5000, session_id: fx.SESSION_B.id, claude_pid: 7002, started_at: new Date(NOW).toISOString(), cwd: '/tmp/wt-b' });
  const dir = fx.writeSlotDir(h.heavyDir, 1, { pid: 5000, cwd: '/tmp/wt-b', meta: bMeta });
  const before = fs.readFileSync(path.join(dir, 'meta.json'));
  const ownerBefore = fs.readFileSync(path.join(dir, 'owner'));
  assert.equal(slots.updateSlotMeta({ ...base, dir, pid: 4242, patch: { child_pid: 4243, progress: { sampled_at: NOW } } }), false);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'meta.json')), before);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'owner')), ownerBefore);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['meta.json', 'owner'], 'no tmp file left');
  // B's own runner may update it; the owner line still does not change.
  assert.equal(slots.updateSlotMeta({ ...base, dir, pid: 5000, patch: { child_pid: 5001 } }), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8')).child_pid, 5001);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'owner')), ownerBefore);
  assert.equal(slots.updateSlotMeta({ ...base, dir: path.join(h.heavyDir, 'slot9'), pid: 5000, patch: {} }), false, 'a removed slot is ignored');
});

// ─── TRD 95-04: one count for old and new callers (RES-23) ───

test('95-04 1. limit 2 with a live old-script holder in slot3: free 1, held 1 (a holder above the limit counts)', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 3, { pid: process.pid, command: 'go build ./...' });
  const r = slots.freeSlots({ ...base, kind: 'heavy', count: 2 });
  assert.equal(r.free, 1);
  assert.deepEqual(r.held.map((x) => x.slot), [3]);
});

test('95-04 2. limit 1 with a live old-script holder in slot2: free 0; claimSlot returns null and creates no slot1', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 2, { pid: process.pid, command: 'npm test' });
  assert.equal(slots.freeSlots({ ...base, kind: 'heavy', count: 1 }).free, 0);
  assert.equal(slots.claimSlot({ ...base, kind: 'heavy', count: 1, pid: 4242, cwd: '/w', command: 'go test', meta: meta() }), null);
  assert.deepEqual(fs.readdirSync(h.heavyDir), ['slot2']);
});

test('95-04 3. limit 2 with an old script in slot1: the claim takes slot2', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: 'go test ./...' });
  const got = slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid: 4242, cwd: '/w', command: 'npm test', meta: meta() });
  assert.deepEqual(got, { slot: 2, dir: path.join(h.heavyDir, 'slot2') });
});

test('95-04 4. the claim lock: a fresh lock held elsewhere refuses; a 6 s old one is taken over; serialized claims never overfill', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 3, { pid: process.pid, command: 'go build ./...' });
  const lock = path.join(h.stateDir, 'claim-heavy.lock');
  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, 'pid'), '99999\n');
  const fresh = new Date(NOW - 1000);
  fs.utimesSync(lock, fresh, fresh);
  const claim = (pid) => slots.claimSlot({ ...base, kind: 'heavy', count: 2, pid, cwd: '/w', command: 'go test', meta: meta() });
  assert.equal(claim(4242), null, 'another claimer holds a fresh lock');
  assert.deepEqual(fs.readdirSync(h.heavyDir), ['slot3'], 'no slot dir was created');
  assert.ok(fs.existsSync(lock), 'another claimer\'s fresh lock is never removed');

  const stale = new Date(NOW - 6000);
  fs.utimesSync(lock, stale, stale);
  assert.equal(claim(process.pid).slot, 1, 'a lock 6 s old is stale: taken over (A is this live process)');
  assert.equal(fs.existsSync(lock), false, 'released after the claim');

  // A took slot1 above; slot3 is live: B finds no place.
  assert.equal(claim(4343), null);
  assert.equal(fs.existsSync(lock), false, 'released after a refused claim too');
  assert.equal(slots.freeSlots({ ...base, kind: 'heavy', count: 2 }).held.length, 2, 'exactly 2 live holders');
});

test('95-04 5. dead holders above the limit neither count nor get removed here (doctor check 41 removes them)', (t) => {
  const { h, base } = setup(t);
  fx.writeSlotDir(h.heavyDir, 3, { pid: fx.deadPid(), command: 'go build ./...' });
  const r = slots.freeSlots({ ...base, kind: 'heavy', count: 1 });
  assert.deepEqual([r.free, r.held.length], [1, 0]);
  assert.equal(slots.claimSlot({ ...base, kind: 'heavy', count: 1, pid: process.pid, cwd: '/w', command: 'go test', meta: meta() }).slot, 1);
  assert.ok(fs.existsSync(path.join(h.heavyDir, 'slot3', 'owner')), 'the dead slot3 is left for doctor check 41');
});

test('100-01 9. claimSlot requireNoHeavyHolder: a live heavy holder refuses (nothing written); a stuck one in stuckKeys does not; none claims slot1; no flag claims as before', (t) => {
  const { h, base } = setup(t);
  const live = { ...base, isAlive: fx.aliveOnly([5001]) };
  const claim = (over) => slots.claimSlot({ ...live, kind: 'heavy', count: 2, pid: process.pid, cwd: '/tmp/wt', command: 'go test ./...', meta: meta(), ...over });
  fx.writeSlotDir(h.heavyDir, 1, { pid: 5001, meta: fx.pluginMeta({ pid: 5001, session_id: fx.SESSION_B.id, started_at: '2026-12-28T12:20:00.000Z' }) });
  const before = fs.readFileSync(path.join(h.heavyDir, 'slot1', 'meta.json'));
  assert.equal(claim({ requireNoHeavyHolder: true }), null);
  assert.deepEqual(fs.readdirSync(h.heavyDir), ['slot1'], 'no slot2 written');
  assert.equal(claim({ requireNoHeavyHolder: true, stuckKeys: new Set(['2:5001']) }), null, 'a key of another slot does not exempt it');
  assert.deepEqual(claim({ requireNoHeavyHolder: true, stuckKeys: new Set(['1:5001']) }), { slot: 2, dir: path.join(h.heavyDir, 'slot2') });
  assert.ok(fs.readFileSync(path.join(h.heavyDir, 'slot1', 'meta.json')).equals(before), 'B\'s holder is byte-identical');
  fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true });
  assert.equal(claim({}).slot, 2, 'without the flag: as before');
  fs.rmSync(path.join(h.heavyDir, 'slot2'), { recursive: true, force: true });

  const empty = setup(t);
  assert.deepEqual(
    slots.claimSlot({ ...empty.base, isAlive: fx.aliveOnly([]), kind: 'heavy', count: 2, pid: process.pid, cwd: '/tmp/wt', command: 'go test', meta: meta(), requireNoHeavyHolder: true }),
    { slot: 1, dir: path.join(empty.h.heavyDir, 'slot1') },
  );
  // A light holder never counts against a heavy claim's floor.
  const light = setup(t);
  fx.writeSlotDir(light.h.lightDir, 1, { pid: 5002 });
  assert.equal(
    slots.claimSlot({ ...light.base, isAlive: fx.aliveOnly([5002]), kind: 'heavy', count: 1, pid: process.pid, cwd: '/w', command: 'go test', meta: meta(), requireNoHeavyHolder: true }).slot,
    1,
  );
});

test('100-07 5. claimSlot yieldToHigh: a normal claimer gets null while another live pid waits high (nothing written), slot1 once it leaves; a starved normal counts; a dead or own entry does not; without the option the claim is as before', (t) => {
  const { h, base } = setup(t);
  const live = { ...base, isAlive: fx.aliveOnly([process.pid, 8201, 8301]) };
  const yieldTo = { nowMs: NOW, starveMs: 30 * 60000 };
  const claim = (over) => slots.claimSlot({ ...live, kind: 'heavy', count: 2, pid: process.pid, cwd: '/tmp/wt', command: 'go test ./...', meta: meta(), ...over });
  const high = fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 8201, session_id: fx.SESSION_B.id, since: new Date(NOW - 60000).toISOString(), priority: 'high', priority_why: 'env' });
  assert.equal(claim({ yieldToHigh: yieldTo }), null);
  assert.equal(fs.existsSync(path.join(h.heavyDir, 'slot1')), false, 'nothing written');
  assert.deepEqual(claim({}), { slot: 1, dir: path.join(h.heavyDir, 'slot1') }, 'without the option: as before');
  fs.rmSync(path.join(h.heavyDir, 'slot1'), { recursive: true, force: true });
  fs.rmSync(high);
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 8301, session_id: fx.SESSION_B.id, since: new Date(NOW - 31 * 60000).toISOString() });
  assert.equal(claim({ yieldToHigh: yieldTo }), null, 'a normal waiting 31 min is high');
  fs.rmSync(path.join(h.stateDir, 'queue', 'heavy', '8301.json'));
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 8401, session_id: fx.SESSION_B.id, since: new Date(NOW - 60000).toISOString(), priority: 'high' });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: process.pid, session_id: fx.SESSION_A.id, since: new Date(NOW - 60000).toISOString(), priority: 'high' });
  assert.deepEqual(claim({ yieldToHigh: yieldTo }), { slot: 1, dir: path.join(h.heavyDir, 'slot1') }, 'a dead high (8401) and the claimer\'s own entry do not hold it');
});

// Keep this case last (TRD 100-01).
test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
