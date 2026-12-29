'use strict';

/**
 * Tests for review/gateway-lock.cjs (objective 85, TRD 85-04, GW-05): the per-host TTL lock. Every test runs on the
 * fake clock and the fake sleep of __fixtures__/host-lock-fixtures.cjs, so nothing here waits on a real timer. Lock
 * files live in throwaway temp directories that afterEach removes; the owners, tokens and paths are invented.
 */

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const lockLib = require('./gateway-lock.cjs');
const fx = require('./__fixtures__/host-lock-fixtures.cjs');

const TTL = 600000;
const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) fx.cleanup(dir);
});

/** A fresh lock dir, a fake clock and sleep, and a `make` that builds a lock on them (host `review` by default). */
function setup() {
  const clock = fx.fakeClock();
  const sleep = fx.fakeSleep(clock);
  const dir = fx.makeLockDir();
  made.push(dir);
  const make = (opts = {}) => lockLib.createHostLock({ dir, host: 'review', now: clock.now, sleep, ...opts });
  return { clock, sleep, dir, make, file: path.join(dir, 'review.lock') };
}

/** A record another owner could have written: live for an hour unless `over` says otherwise. */
function otherRecord(clock, over = {}) {
  const now = clock.now();
  return {
    token: 'other-owner-token',
    owner: 'other-run',
    pid: 4242,
    host: 'review',
    acquired_at: now,
    expires_at: now + 3_600_000,
    ...over,
  };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('resolveLockDir', () => {
  test('1. defaults to an OS temp directory; the env var wins; an explicit dir wins over both; unsafe paths refuse', () => {
    assert.deepEqual(lockLib.resolveLockDir({ env: {} }), {
      ok: true,
      dir: path.join(os.tmpdir(), 'aoforge-review-locks'),
    });
    assert.deepEqual(lockLib.resolveLockDir({ env: { AOFORGE_REVIEW_LOCK_DIR: '' } }), {
      ok: true,
      dir: path.join(os.tmpdir(), 'aoforge-review-locks'),
    });
    assert.deepEqual(lockLib.resolveLockDir({ env: { AOFORGE_REVIEW_LOCK_DIR: '/Users/example/locks' } }), {
      ok: true,
      dir: '/Users/example/locks',
    });
    assert.deepEqual(
      lockLib.resolveLockDir({ env: { AOFORGE_REVIEW_LOCK_DIR: '/Users/example/locks' }, dir: '/Users/example/other' }),
      { ok: true, dir: '/Users/example/other' },
    );

    const refusals = [
      { env: { AOFORGE_REVIEW_LOCK_DIR: 'relative/locks' } },
      { env: {}, dir: 'relative/locks' },
      { env: {}, dir: '/Users/example/project/.aoforge/locks' },
      { env: {}, dir: '/Users/example/project/.AOFORGE/locks' },
      { env: {}, dir: '/Users/example/project/.AoForge' },
      { env: { AOFORGE_REVIEW_LOCK_DIR: '/Users/example/project/.aoforge' } },
      { env: {}, dir: '/Users/example/project/.aoforge/../locks' },
    ];
    for (const input of refusals) {
      const res = lockLib.resolveLockDir(input);
      assert.equal(res.ok, false, JSON.stringify(input));
      assert.equal(typeof res.reason, 'string');
      assert.ok(res.reason.length > 0);
    }
    assert.equal(lockLib.resolveLockDir({ env: {}, dir: 42 }).ok, false);
  });

  test('the defaults are the documented ones', () => {
    assert.equal(lockLib.DEFAULT_TTL_MS, 600000);
    assert.equal(lockLib.DEFAULT_POLL_MS, 500);
    assert.equal(lockLib.DEFAULT_ACQUIRE_TIMEOUT_MS, 1200000);
  });
});

describe('createHostLock: validation', () => {
  test('a host that is not a config host name is a TypeError', () => {
    const { dir } = setup();
    for (const host of ['Review', '', 'a'.repeat(33), '../x', 'a b', '1host', undefined, 7]) {
      assert.throws(() => lockLib.createHostLock({ dir, host }), TypeError, String(host));
    }
    assert.doesNotThrow(() => lockLib.createHostLock({ dir, host: 'a'.repeat(32) }));
  });
});

describe('acquire', () => {
  test('2. a free host is acquired at once; the file holds the full record with expires_at = acquired_at + ttl, mode 0600', async () => {
    const { clock, sleep, dir, make, file } = setup();
    const lock = make({ owner: 'run-a', ttlMs: TTL });
    assert.equal(lock.held, false);
    assert.deepEqual(await lock.acquire(), { ok: true, waitedMs: 0, stole: false });
    assert.equal(lock.held, true);
    assert.equal(sleep.calls.length, 0);

    const onDisk = readJson(file);
    assert.deepEqual(Object.keys(onDisk).sort(), ['acquired_at', 'expires_at', 'host', 'owner', 'pid', 'token']);
    assert.equal(typeof onDisk.token, 'string');
    assert.ok(onDisk.token.length >= 8);
    assert.equal(onDisk.token, lock.token);
    assert.equal(onDisk.owner, 'run-a');
    assert.equal(onDisk.pid, process.pid);
    assert.equal(onDisk.host, 'review');
    assert.equal(onDisk.acquired_at, clock.now());
    assert.equal(onDisk.expires_at, onDisk.acquired_at + TTL);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dir), ['review.lock']);
  });

  test('2b. with no ttlMs the record uses DEFAULT_TTL_MS and an owner is always recorded', async () => {
    const { file, make } = setup();
    const lock = make();
    assert.equal((await lock.acquire()).ok, true);
    const onDisk = readJson(file);
    assert.equal(onDisk.expires_at - onDisk.acquired_at, lockLib.DEFAULT_TTL_MS);
    assert.equal(typeof onDisk.owner, 'string');
    assert.ok(onDisk.owner.length > 0);
  });

  test('3. two locks on one host: the second waits (polling through the injected sleep) until the first releases, and never overlaps it', async () => {
    const { clock, dir, file } = setup();
    const overlap = [];
    const holders = [];
    const sleep = fx.fakeSleep(clock, {
      onSleep: (_ms, n) => {
        overlap.push(a.held && b.held);
        holders.push(readJson(file).token);
        if (n === 3) a.release();
      },
    });
    const a = lockLib.createHostLock({ dir, host: 'review', now: clock.now, sleep, owner: 'run-a' });
    const b = lockLib.createHostLock({ dir, host: 'review', now: clock.now, sleep, owner: 'run-b' });

    assert.equal((await a.acquire()).ok, true);
    const tokenA = a.token;
    const res = await b.acquire();

    assert.deepEqual(res, { ok: true, waitedMs: 1500, stole: false });
    assert.deepEqual(sleep.calls, [500, 500, 500]);
    assert.deepEqual(overlap, [false, false, false], 'both held at once');
    assert.deepEqual(holders, [tokenA, tokenA, tokenA], 'the file changed hands while A still held');
    assert.equal(a.held, false);
    assert.equal(b.held, true);
    assert.notEqual(b.token, tokenA);
    assert.equal(readJson(file).token, b.token);
  });

  test('3b. two withHostLock runs on one host never overlap, whichever way their polls fall', async () => {
    const { clock, dir } = setup();
    const sleep = fx.fakeSleep(clock);
    let inside = 0;
    let maxInside = 0;
    const order = [];
    const work = (name) => async () => {
      inside += 1;
      maxInside = Math.max(maxInside, inside);
      order.push(`${name}:in`);
      for (let i = 0; i < 3; i += 1) await tick();
      order.push(`${name}:out`);
      inside -= 1;
      return name;
    };
    const opts = { dir, host: 'review', now: clock.now, sleep };
    const [ra, rb] = await Promise.all([
      lockLib.withHostLock({ ...opts, owner: 'run-a' }, work('a')),
      lockLib.withHostLock({ ...opts, owner: 'run-b' }, work('b')),
    ]);
    assert.equal(ra, 'a');
    assert.equal(rb, 'b');
    assert.equal(maxInside, 1);
    assert.deepEqual(order, ['a:in', 'a:out', 'b:in', 'b:out']);
    assert.deepEqual(fs.readdirSync(dir), [], 'a lock file was left behind');
  });

  test('4. different hosts do not wait on each other', async () => {
    const { dir, sleep, make } = setup();
    const review = make({ host: 'review' });
    const ui = make({ host: 'ui' });
    assert.deepEqual(await review.acquire(), { ok: true, waitedMs: 0, stole: false });
    assert.deepEqual(await ui.acquire(), { ok: true, waitedMs: 0, stole: false });
    assert.equal(sleep.calls.length, 0);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['review.lock', 'ui.lock']);
  });

  test('5. an expired record is taken over (stole: true), leaving no tombstone', async () => {
    const { clock, dir, make, file } = setup();
    fx.writeLockRecord(
      dir,
      'review',
      otherRecord(clock, { token: 'old-token', acquired_at: clock.now() - 700000, expires_at: clock.now() - 1 }),
    );
    const lock = make();
    assert.deepEqual(await lock.acquire(), { ok: true, waitedMs: 0, stole: true });
    assert.equal(readJson(file).token, lock.token);
    assert.notEqual(lock.token, 'old-token');
    assert.deepEqual(fs.readdirSync(dir), ['review.lock']);
  });

  test('5b. a live record is never taken over', async () => {
    const { clock, dir, make, file } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    const before = fs.readFileSync(file, 'utf8');
    const res = await make({ acquireTimeoutMs: 1000, pollMs: 500 }).acquire();
    assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 1000 });
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    assert.deepEqual(fs.readdirSync(dir), ['review.lock']);
  });

  test('5c. two locks over one expired record: exactly one takes it, the other waits behind it', async () => {
    const { clock, dir, make, file } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock, { token: 'old-token', expires_at: clock.now() - 5 }));
    const a = make({ owner: 'run-a' });
    const b = make({ owner: 'run-b', acquireTimeoutMs: 1000, pollMs: 500 });
    const [ra, rb] = [await a.acquire(), await b.acquire()];
    assert.equal(ra.ok, true);
    assert.equal(ra.stole, true);
    assert.deepEqual(rb, { ok: false, reason: 'timeout', waitedMs: 1000 });
    assert.equal(readJson(file).token, a.token);
    assert.equal(b.held, false);
  });

  test('6. a corrupt lock older than the TTL (by mtime) is taken over; a corrupt fresh one is not', async () => {
    for (const body of ['{"token":"half-writ', '', 'not json', '{"token":"no-expiry"}', '[1,2]']) {
      const stale = setup();
      fx.writeLockRecord(stale.dir, 'review', body, { mtimeMs: stale.clock.now() - TTL - 1000 });
      const lock = stale.make({ ttlMs: TTL });
      assert.deepEqual(await lock.acquire(), { ok: true, waitedMs: 0, stole: true }, `stale ${JSON.stringify(body)}`);
      assert.equal(readJson(stale.file).token, lock.token);

      const fresh = setup();
      fx.writeLockRecord(fresh.dir, 'review', body, { mtimeMs: fresh.clock.now() - 1000 });
      const res = await fresh.make({ ttlMs: TTL, acquireTimeoutMs: 1000, pollMs: 500 }).acquire();
      assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 1000 }, `fresh ${JSON.stringify(body)}`);
      assert.equal(fs.readFileSync(fresh.file, 'utf8'), body);
    }
  });

  test('7. acquire gives up after its timeout with an explicit result (4 sleeps) and leaves the other owner\'s file alone', async () => {
    const { clock, dir, sleep, make, file } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    const before = fs.readFileSync(file, 'utf8');
    const lock = make({ acquireTimeoutMs: 2000, pollMs: 500 });
    const res = await lock.acquire();
    assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 2000 });
    assert.deepEqual(sleep.calls, [500, 500, 500, 500]);
    assert.equal(lock.held, false);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  test('7b. a timeout of zero never sleeps and a poll never oversleeps the timeout', async () => {
    const { clock, dir, sleep, make } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    assert.equal((await make({ acquireTimeoutMs: 0 }).acquire()).reason, 'timeout');
    assert.equal(sleep.calls.length, 0);
    const res = await make({ acquireTimeoutMs: 700, pollMs: 500 }).acquire();
    assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 700 });
    assert.deepEqual(sleep.calls, [500, 200]);
  });
});

describe('acquire: a lock moved by mistake is put back', () => {
  for (const [label, restored] of [
    ['another owner replaced the stale lock first', (clock) => otherRecord(clock, { token: 'live-token' })],
    ['the holder renewed it first', (clock) => otherRecord(clock, { token: 'old-token' })],
  ]) {
    test(`12. ${label}: the live lock is linked back, no tombstone stays, and the acquire keeps waiting`, async () => {
      const { clock, dir, file, sleep } = setup();
      fx.writeLockRecord(dir, 'review', otherRecord(clock, { token: 'old-token', expires_at: clock.now() - 5 }));
      let swapped = false;
      const fsImpl = {
        ...fs,
        renameSync(from, to) {
          if (!swapped && from === file) {
            swapped = true;
            fx.writeLockRecord(dir, 'review', restored(clock));
          }
          return fs.renameSync(from, to);
        },
      };
      const lock = lockLib.createHostLock({
        dir,
        host: 'review',
        now: clock.now,
        sleep,
        fsImpl,
        acquireTimeoutMs: 1000,
        pollMs: 500,
      });
      const res = await lock.acquire();
      assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 1000 });
      assert.equal(swapped, true);
      assert.equal(readJson(file).token, restored(clock).token);
      assert.equal(readJson(file).expires_at > clock.now(), true);
      assert.deepEqual(fs.readdirSync(dir), ['review.lock']);
    });
  }
});

describe('acquire: errors are explicit results, never throws', () => {
  test('10. a regular file where the directory should be -> reason error with the errno code', async () => {
    const { dir, make } = setup();
    const notADir = path.join(dir, 'not-a-dir');
    fs.writeFileSync(notADir, 'x');
    for (const bad of [notADir, path.join(notADir, 'sub')]) {
      const res = await make({ dir: bad }).acquire();
      assert.equal(res.ok, false);
      assert.equal(res.reason, 'error');
      assert.match(res.detail, /^E[A-Z]+$/);
      assert.equal(typeof res.waitedMs, 'number');
    }
  });

  test('10b. a directory under a planning directory is refused as an error result and nothing is created', async () => {
    const { dir, make } = setup();
    const bad = path.join(dir, '.aoforge', 'locks');
    const lock = make({ dir: bad });
    const res = await lock.acquire();
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'error');
    assert.equal(typeof res.detail, 'string');
    assert.equal(fs.existsSync(path.join(dir, '.aoforge')), false);
    assert.equal(lock.held, false);
    assert.deepEqual(lock.renew(), { ok: false, reason: 'lost' });
    assert.deepEqual(lock.release(), { ok: true, removed: false });
  });
});

describe('renew and release', () => {
  test('8. renew moves expires_at forward and keeps the token; once another owner replaced the file it is lost', async () => {
    const { clock, dir, make, file } = setup();
    const lock = make({ ttlMs: TTL });
    await lock.acquire();
    const first = readJson(file);
    clock.advance(30000);
    assert.deepEqual(lock.renew(), { ok: true });
    const second = readJson(file);
    assert.equal(second.token, first.token);
    assert.equal(second.acquired_at, first.acquired_at);
    assert.equal(second.expires_at, clock.now() + TTL);
    assert.ok(second.expires_at > first.expires_at);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dir), ['review.lock'], 'a renew temp file was left behind');

    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    assert.deepEqual(lock.renew(), { ok: false, reason: 'lost' });
    assert.equal(lock.held, false);
    assert.equal(readJson(file).token, 'other-owner-token');
  });

  test('8b. renew is lost when the file is gone, and before anything was acquired', async () => {
    const { make, file } = setup();
    const lock = make();
    assert.deepEqual(lock.renew(), { ok: false, reason: 'lost' });
    await lock.acquire();
    fs.unlinkSync(file);
    assert.deepEqual(lock.renew(), { ok: false, reason: 'lost' });
  });

  test('9. release removes its own file; another owner\'s file stays', async () => {
    const { clock, dir, make, file } = setup();
    const lock = make();
    await lock.acquire();
    assert.deepEqual(lock.release(), { ok: true, removed: true });
    assert.equal(lock.held, false);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(lock.release(), { ok: true, removed: false });

    const second = make();
    await second.acquire();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    const before = fs.readFileSync(file, 'utf8');
    assert.deepEqual(second.release(), { ok: true, removed: false });
    assert.equal(second.held, false);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  test('9b. release never removes a lock that was never ours', () => {
    const { clock, dir, make, file } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    const before = fs.readFileSync(file, 'utf8');
    assert.deepEqual(make().release(), { ok: true, removed: false });
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });
});

describe('withHostLock', () => {
  test('11. runs fn once inside the lock, passes the lock in, returns its result and releases', async () => {
    const { dir, file } = setup();
    const clock = fx.fakeClock();
    const sleep = fx.fakeSleep(clock);
    let calls = 0;
    let heldInside = null;
    let existedInside = null;
    const out = await lockLib.withHostLock({ dir, host: 'review', now: clock.now, sleep }, async (lock) => {
      calls += 1;
      heldInside = lock.held;
      existedInside = fs.existsSync(file);
      return { answer: 42 };
    });
    assert.deepEqual(out, { answer: 42 });
    assert.equal(calls, 1);
    assert.equal(heldInside, true);
    assert.equal(existedInside, true);
    assert.equal(fs.existsSync(file), false);
  });

  test('11b. releases in finally when fn throws, and rethrows that error', async () => {
    const { clock, dir, sleep, file } = setup();
    const boom = new Error('call failed');
    await assert.rejects(
      lockLib.withHostLock({ dir, host: 'review', now: clock.now, sleep }, async () => {
        throw boom;
      }),
      (err) => err === boom,
    );
    assert.equal(fs.existsSync(file), false);
  });

  test('11c. when acquire fails it resolves the failure and never calls fn', async () => {
    const { clock, dir, sleep } = setup();
    fx.writeLockRecord(dir, 'review', otherRecord(clock));
    let calls = 0;
    const res = await lockLib.withHostLock(
      { dir, host: 'review', now: clock.now, sleep, acquireTimeoutMs: 1000, pollMs: 500 },
      async () => {
        calls += 1;
      },
    );
    assert.deepEqual(res, { ok: false, reason: 'timeout', waitedMs: 1000 });
    assert.equal(calls, 0);
    assert.equal(readJson(path.join(dir, 'review.lock')).token, 'other-owner-token');
  });
});
