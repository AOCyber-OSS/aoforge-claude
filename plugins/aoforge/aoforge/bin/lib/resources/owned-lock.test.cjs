'use strict';

/**
 * The owned lock (TRD 96-03, cases 9a-9g): pid and token, takeover only of a dead or hung holder, release only by
 * its owner. Temp homes under /private/tmp; every seam (fs, now, sleepSync, isAlive, pid, token) injected, except in
 * 9g, where two real child processes race with the real isAlive and env {PATH} only.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const lock = require('./owned-lock.cjs');

const NOW = Date.parse('2026-12-28T12:30:00.000Z');
const PID_A = 70001;
const PID_B = 70002;
const PID_DEAD = 70009;

function setup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const file = path.join(h.stateDir, 'agents', 'machine.lock');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const asides = () => fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.aside'));
  return { h, file, asides };
}

const liveAB = (pid) => pid === PID_A || pid === PID_B;

test('9a. acquire with no lock writes {pid, token, at}; release removes it and returns true; a second release returns false', (t) => {
  const { file, asides } = setup(t);
  const held = lock.acquire(file, { pid: PID_A, token: 'aaaa000000000001', isAlive: liveAB, now: () => NOW, sleepSync: () => {} });
  assert.equal(held.token, 'aaaa000000000001');
  assert.equal(fs.readFileSync(file, 'utf-8'), '{"pid":70001,"token":"aaaa000000000001","at":"2026-12-28T12:30:00.000Z"}');
  assert.equal(held.release(), true);
  assert.equal(fs.existsSync(file), false);
  assert.equal(held.release(), false);
  const own = lock.acquire(file, { isAlive: () => true, sleepSync: () => {} });
  assert.match(own.token, /^[0-9a-f]{16}$/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).pid, process.pid);
  assert.equal(own.release(), true);
  assert.deepEqual(asides(), []);
});

test('9b. release never deletes a newer lock: A holds, A is reported dead, B takes over; A\'s release is false and B still holds', (t) => {
  const { file, asides } = setup(t);
  const a = lock.acquire(file, { pid: PID_A, token: 'aaaa000000000001', isAlive: liveAB, now: () => NOW, sleepSync: () => {} });
  const b = lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: (p) => p === PID_B, now: () => NOW, sleepSync: () => {} });
  assert.equal(b.token, 'bbbb000000000002');
  assert.equal(a.release(), false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).token, 'bbbb000000000002');
  assert.deepEqual(asides(), []);
  assert.equal(b.release(), true);
});

test('9e. a hung holder (alive, 61 s, the same token on two reads) is taken over; a token that changes between reads, or one read of an empty lock, is not', (t) => {
  const { file, asides } = setup(t);
  const old = new Date(NOW - 61000).toISOString();
  fx.lockFile(file, { pid: PID_A, token: 'aaaa000000000001', at: old });
  const b = lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: liveAB, now: () => NOW, sleepSync: () => {} });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).token, 'bbbb000000000002');
  assert.equal(b.release(), true);

  // The holder re-acquires between every two reads: never the same token twice, never taken over.
  fx.lockFile(file, { pid: PID_A, token: 'aaaa000000000100', at: old });
  let n = 100;
  const reacquire = () => fx.lockFile(file, { pid: PID_A, token: `aaaa000000000${++n}`, at: old });
  assert.throws(() => lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: liveAB, now: () => NOW, sleepSync: reacquire }), /lock is busy/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).pid, PID_A);

  // An empty lock (being written) whose file is 61 s old: one read never takes it over.
  fs.writeFileSync(file, '');
  const mtime = new Date(NOW - 61000);
  fs.utimesSync(file, mtime, mtime);
  assert.throws(() => lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: liveAB, now: () => NOW, sleepSync: () => {}, giveUpMs: 0 }), (err) => err.holder === null);
  assert.equal(fs.readFileSync(file, 'utf-8'), '');
  assert.deepEqual(asides(), []);
});

test('9f. two waiters, deterministic: B acquiring inside A\'s takeover, or A inside B\'s, leaves exactly one holder, whose token the file carries', (t) => {
  const { file, asides } = setup(t);
  const opts = (pid, token, more = {}) => ({ pid, token, isAlive: liveAB, now: () => NOW, sleepSync: () => {}, ...more });
  const once = (fn) => {
    let done = false;
    return (...args) => {
      if (done) return undefined;
      done = true;
      return fn(...args);
    };
  };

  // B runs its whole acquire right after A's rename of the dead holder's lock.
  fx.lockFile(file, { pid: PID_DEAD, token: 'dead000000000009', at: new Date(NOW - 1000).toISOString() });
  let b = null;
  const inB = once(() => {
    b = lock.acquire(file, opts(PID_B, 'bbbb000000000002'));
  });
  const fsA = { ...fs, renameSync: (from, to) => { fs.renameSync(from, to); inB(); } };
  assert.throws(() => lock.acquire(file, opts(PID_A, 'aaaa000000000001', { fs: fsA })), (err) => err.name === 'LockTimeout' && err.holder.pid === PID_B);
  assert.ok(b, 'B holds');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).token, 'bbbb000000000002');
  assert.deepEqual(asides(), []);
  assert.equal(b.release(), true);

  // A runs its whole acquire after B judged the dead holder but before B's rename: B moves A's new lock, restores it.
  fx.lockFile(file, { pid: PID_DEAD, token: 'dead000000000009', at: new Date(NOW - 1000).toISOString() });
  let a = null;
  const inA = once(() => {
    a = lock.acquire(file, opts(PID_A, 'aaaa000000000001'));
  });
  const fsB = { ...fs, renameSync: (from, to) => { inA(); fs.renameSync(from, to); } };
  assert.throws(() => lock.acquire(file, opts(PID_B, 'bbbb000000000002', { fs: fsB })), (err) => err.name === 'LockTimeout' && err.holder.pid === PID_A);
  assert.ok(a, 'A holds');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).token, 'aaaa000000000001');
  assert.deepEqual(asides(), []);
  assert.equal(a.release(), true);
});

test('9g. two real processes race for a dead holder\'s lock, 10 rounds: never two enters without an exit between; each child holds once a round', async (t) => {
  const { spawn } = require('child_process');
  const { h, file, asides } = setup(t);
  const log = path.join(h.home, 'race.log');
  const src = fx.lockRaceScript({ lockFile: file, logFile: log, holdMs: 20 });
  // Our own children only, env {PATH} only; a child that never ends is killed after 30 s and fails the round.
  const child = () =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, ['-e', src], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      c.stderr.on('data', (d) => {
        err += d;
      });
      const timer = setTimeout(() => c.kill('SIGKILL'), 30000);
      c.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ pid: c.pid, code, err });
      });
    });
  const orders = [];
  for (let round = 1; round <= 10; round++) {
    fx.lockFile(file, { pid: fx.deadPid(), token: `dead00000000${String(round).padStart(4, '0')}`, at: new Date().toISOString() });
    fs.writeFileSync(log, '');
    const [c1, c2] = await Promise.all([child(), child()]);
    assert.equal(c1.code, 0, c1.err);
    assert.equal(c2.code, 0, c2.err);
    const lines = fs.readFileSync(log, 'utf-8').trim().split('\n');
    let inside = null;
    for (const line of lines) {
      const [event, pid] = line.split(' ');
      if (event === 'enter') {
        assert.equal(inside, null, `round ${round} overlapped: ${lines.join(' | ')}`);
        inside = pid;
      } else {
        assert.equal(inside, pid, `round ${round}: ${lines.join(' | ')}`);
        inside = null;
      }
    }
    const enters = lines.filter((l) => l.startsWith('enter ')).map((l) => Number(l.split(' ')[1]));
    assert.deepEqual(enters.slice().sort((a, b) => a - b), [c1.pid, c2.pid].sort((a, b) => a - b), `round ${round}: each child holds once`);
    assert.equal(fs.existsSync(file), false, 'the last holder released');
    assert.deepEqual(asides(), []);
    orders.push(lines.length);
  }
  t.diagnostic(`9g: 10 rounds, ${orders.join(',')} log lines each, no overlap`);
});

test('9c. a slow but live holder keeps its lock at 6 s and at 59 s: the waiter times out after 500 ms naming its pid; the bytes are unchanged', (t) => {
  const { file, asides } = setup(t);
  for (const ageS of [6, 59]) {
    const bytes = fx.lockFile(file, { pid: PID_A, token: 'aaaa000000000001', at: new Date(NOW - ageS * 1000).toISOString() });
    let slept = 0;
    assert.throws(
      () => lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: liveAB, now: () => NOW, sleepSync: (ms) => { slept += ms; } }),
      (err) => err instanceof lock.LockTimeout && err.name === 'LockTimeout' && err.holder.pid === PID_A && err.waitedMs >= 500,
    );
    assert.ok(slept >= 500, `slept ${slept} ms`);
    assert.equal(fs.readFileSync(file, 'utf-8'), bytes);
    assert.deepEqual(asides(), []);
  }
});

test('9d. a dead holder is taken over at once: no sleep, the old lock moved aside and removed, the new lock carries the waiter\'s token', (t) => {
  const { file, asides } = setup(t);
  fx.lockFile(file, { pid: PID_DEAD, token: 'dead000000000009', at: new Date(NOW - 1000).toISOString() });
  let slept = 0;
  const b = lock.acquire(file, { pid: PID_B, token: 'bbbb000000000002', isAlive: liveAB, now: () => NOW, sleepSync: (ms) => { slept += ms; } });
  assert.equal(slept, 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf-8')).token, b.token);
  assert.deepEqual(asides(), []);
  assert.equal(b.release(), true);
});
