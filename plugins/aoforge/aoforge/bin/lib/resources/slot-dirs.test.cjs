'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const slots = require('./slot-dirs.cjs');

test('3. parseOwnerLine reads the old script owner line; the command keeps everything after the first separator', () => {
  assert.deepEqual(slots.parseOwnerLine('pid 66802 12:30 /tmp/wt :: go test ./...\n'), {
    pid: 66802,
    hhmm: '12:30',
    cwd: '/tmp/wt',
    command: 'go test ./...',
  });
  assert.equal(slots.parseOwnerLine('pid 7 09:05 /a b/c :: echo x :: y').command, 'echo x :: y');
  assert.equal(slots.parseOwnerLine('pid 7 09:05 /a b/c :: echo x :: y').cwd, '/a b/c');
  assert.deepEqual(slots.parseOwnerLine(''), { pid: null, hhmm: null, cwd: null, command: null });
  assert.equal(slots.parseOwnerLine('garbage').pid, null);
  assert.equal(slots.isAlive(process.pid), true);
  assert.equal(slots.isAlive('12'), false);
  assert.equal(slots.isAlive(fx.deadPid()), false);
});

test('4. listHolders reads old-script and plugin slots; an empty owner is held and alive', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: 'go test ./...' });
  fx.writeSlotDir(h.heavyDir, 2, {
    pid: process.pid,
    command: 'npm test',
    meta: { label: 'npm test', kind: 'heavy', session_id: fx.SESSION_A.id, agent_id: 'ag1', started_at: '2026-12-28T12:30:00.000Z', admit_bytes: 5368709120 },
  });
  fx.writeSlotDir(h.heavyDir, 10, { pid: 1, emptyOwner: true });
  fs.mkdirSync(path.join(h.heavyDir, 'not-a-slot'));
  const holders = slots.listHolders(h.heavyDir);
  assert.deepEqual(holders.map((x) => x.slot), [1, 2, 10]);
  assert.equal(holders[0].plugin, false);
  assert.equal(holders[0].pid, process.pid);
  assert.equal(holders[0].alive, true);
  assert.equal(holders[0].command, 'go test ./...');
  assert.equal(holders[0].label, null);
  assert.equal(holders[1].plugin, true);
  assert.equal(holders[1].label, 'npm test');
  assert.equal(holders[1].session_id, fx.SESSION_A.id);
  assert.equal(holders[1].agent_id, 'ag1');
  assert.equal(holders[1].admit_bytes, 5368709120);
  assert.equal(holders[2].pid, null);
  assert.equal(holders[2].alive, true, 'an empty owner is the instant between mkdir and echo: held');
  assert.equal(holders[2].owner_line, '');

  assert.equal(holders[0].claude_pid, null, 'an old-script slot has no meta');
  assert.equal(holders[0].child_pid, null);
  assert.equal(holders[0].progress, null);
  assert.equal(holders[1].claude_pid, null, 'absent in meta reads as null');
  fs.writeFileSync(
    path.join(h.heavyDir, 'slot2', 'meta.json'),
    JSON.stringify({ label: 'npm test', kind: 'heavy', session_id: fx.SESSION_A.id, claude_pid: 7001, child_pid: 7010, progress: { at: '2026-12-29T14:47:00.000Z' } }),
  );
  const withJob = slots.listHolders(h.heavyDir)[1];
  assert.equal(withJob.claude_pid, 7001);
  assert.equal(withJob.child_pid, 7010);
  assert.deepEqual(withJob.progress, { at: '2026-12-29T14:47:00.000Z' });

  fs.writeFileSync(path.join(h.heavyDir, 'slot2', 'meta.json'), '{broken');
  assert.equal(slots.listHolders(h.heavyDir)[1].plugin, false, 'malformed meta is an old-script slot');
  assert.deepEqual(slots.listHolders(path.join(h.home, 'missing')), []);
});

test('5. isolation: another session\'s live holder and a dead holder are reported, never deleted', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const dead = fx.deadPid();
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_B.claudePid, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_B.id } });
  fx.writeSlotDir(h.heavyDir, 2, { pid: dead });
  const holders = slots.listHolders(h.heavyDir);
  assert.equal(holders[0].alive, true);
  assert.equal(holders[0].session_id, fx.SESSION_B.id);
  assert.equal(holders[1].alive, false);
  assert.ok(fs.existsSync(path.join(h.heavyDir, 'slot1', 'owner')));
  assert.ok(fs.existsSync(path.join(h.heavyDir, 'slot2', 'owner')), 'the reader never reclaims');
});

test('6. listWaiters sorts by since, marks dead waiters and skips corrupt files', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const dead = fx.deadPid();
  const q = path.join(h.stateDir, 'queue', 'heavy');
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: process.pid, session_id: fx.SESSION_A.id, since: '2026-12-28T12:31:00.000Z' });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: fx.SESSION_B.claudePid, session_id: fx.SESSION_B.id, since: '2026-12-28T12:30:00.000Z' });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: dead, session_id: fx.SESSION_B.id, since: '2026-12-28T12:29:00.000Z' });
  fs.writeFileSync(path.join(q, '424242.json'), '{nope');
  fs.writeFileSync(path.join(q, 'README.txt'), 'not an entry');
  const waiters = slots.listWaiters(q);
  assert.deepEqual(waiters.map((w) => w.pid), [dead, fx.SESSION_B.claudePid, process.pid]);
  assert.deepEqual(waiters.map((w) => w.alive), [false, true, true]);
  assert.equal(waiters[1].session_id, fx.SESSION_B.id);
  assert.deepEqual(slots.listWaiters(path.join(h.home, 'missing')), []);
  assert.ok(fs.existsSync(path.join(q, `${dead}.json`)), 'the reader never prunes');
});
