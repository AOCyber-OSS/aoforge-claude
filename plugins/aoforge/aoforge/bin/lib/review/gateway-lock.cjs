'use strict';

/**
 * review/gateway-lock.cjs — the per-host TTL lock of the model gateway (objective 85, TRD 85-04, GW-05).
 *
 * llama-swap reloads a model (tens of seconds for a 27B) whenever the requested model changes, so two callers sharing
 * one GPU host would thrash it. This lock serialises calls to one host from every process on this machine; it cannot
 * serialise two machines, because it is a file in a local directory. The gateway core (85-06) holds it around each
 * call and the batch runner (85-08) holds it across each model group.
 *
 * One lock per host: `<lockDir>/<host>.lock`, created with `fs.writeFileSync(..., { flag: 'wx', mode: 0o600 })` so
 * "create if absent" is atomic. The file holds one JSON object:
 *   { token, owner, pid, host, acquired_at, expires_at }      (times are `now()` milliseconds)
 * `token` is a random UUID and is the only identity: renew and release act on the file only while it still carries
 * their own token, so they never touch another owner's lock.
 *
 * TTL. A holder renews before each call, so the TTL only has to outlive one call. An expired lock (`expires_at` in the
 * past) is taken over. A file that is not a valid record (a process died between creating it and writing it) has no
 * `expires_at`, so its mtime plus the TTL decides. A live lock is never taken over.
 *
 * Takeover is rename-based, not unlink-then-create (two waiters could both unlink, and the second would delete the
 * first one's fresh lock): the expired file is renamed to a unique tombstone, the tombstone is re-read, and it is
 * deleted only when it is the very record that was seen and is still expired. Any other content means a live lock was
 * moved by mistake, and it is linked back. That put-back leaves a window of a few instructions in which the lock path
 * is empty; a holder who loses the lock that way finds out at its next `renew()` (reason `lost`).
 *
 * Where the files live: AOFORGE_REVIEW_LOCK_DIR, else an OS temp directory. Never inside a project planning directory:
 * runtime files do not belong there (the hook audit fails on them), so any path with such a segment is refused.
 *
 * Nothing here throws once a lock exists: acquire, renew and release resolve explicit results (`reason` timeout, lost
 * or error). The clock, the sleep and the fs are parameters, so the tests run without real waits. Node built-ins only;
 * the review boundary guard scans this file.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

/** Renewed before each call, so it only has to outlive one call. */
const DEFAULT_TTL_MS = 600000;
const DEFAULT_POLL_MS = 500;
/** A waiter outlasts a few queued 27B-model calls; past this it reports a timeout and the role is skipped. */
const DEFAULT_ACQUIRE_TIMEOUT_MS = 1200000;

const ENV_LOCK_DIR = 'AOFORGE_REVIEW_LOCK_DIR';
const DEFAULT_DIR_NAME = 'aoforge-review-locks';
const PLANNING_SEGMENT = '.aoforge';
const DEFAULT_OWNER = 'aof-review';
/** The same rule review/config.cjs applies to host names. */
const HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** Retries without sleeping (a lock that vanished, or one just taken over) before the loop checks the timeout. */
const MAX_IMMEDIATE_RETRIES = 64;

function realSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasPlanningSegment(p) {
  return p.split(/[\\/]+/).some((segment) => segment.toLowerCase() === PLANNING_SEGMENT);
}

/**
 * resolveLockDir({ env, dir }) -> { ok: true, dir } | { ok: false, reason }
 * An explicit `dir` wins, then AOFORGE_REVIEW_LOCK_DIR, then `<os tmpdir>/aoforge-review-locks`. The result must be an
 * absolute path with no planning-directory segment (any case).
 */
function resolveLockDir({ env = process.env, dir } = {}) {
  let candidate;
  if (dir !== undefined) {
    candidate = dir;
  } else if (env && typeof env[ENV_LOCK_DIR] === 'string' && env[ENV_LOCK_DIR] !== '') {
    candidate = env[ENV_LOCK_DIR];
  } else {
    candidate = path.join(os.tmpdir(), DEFAULT_DIR_NAME);
  }
  if (typeof candidate !== 'string' || candidate === '') {
    return { ok: false, reason: 'the lock directory must be a non-empty path' };
  }
  if (!path.isAbsolute(candidate)) {
    return { ok: false, reason: `the lock directory must be an absolute path, got "${candidate}"` };
  }
  const resolved = path.resolve(candidate);
  if (hasPlanningSegment(candidate) || hasPlanningSegment(resolved)) {
    return {
      ok: false,
      reason: `the lock directory must not be inside a ${PLANNING_SEGMENT} directory; set ${ENV_LOCK_DIR} to a runner workspace or a temp dir`,
    };
  }
  return { ok: true, dir: resolved };
}

function errDetail(err) {
  return (err && (err.code || err.name)) || 'error';
}

function token8(token) {
  return String(token).replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'unknown';
}

function randomSuffix() {
  return crypto.randomBytes(4).toString('hex');
}

/** A parsed lock record, or null when `raw` is not one (not JSON, not an object, no token, no numeric expires_at). */
function parseRecord(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.token !== 'string' || value.token === '') return null;
  if (typeof value.expires_at !== 'number' || !Number.isFinite(value.expires_at)) return null;
  return value;
}

function positiveNumber(name, value, { allowZero = false } = {}) {
  const ok = typeof value === 'number' && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0);
  if (!ok) throw new TypeError(`createHostLock: ${name} must be a ${allowZero ? 'non-negative' : 'positive'} number`);
  return value;
}

/**
 * createHostLock({ dir, host, ttlMs, pollMs, acquireTimeoutMs, now, sleep, owner, fsImpl, env }) -> {
 *   acquire()  Promise<{ ok: true, waitedMs, stole } | { ok: false, reason: 'timeout' | 'error', detail?, waitedMs }>
 *   renew()    { ok: true } | { ok: false, reason: 'lost' | 'error', detail? }
 *   release()  { ok: true, removed } | { ok: false, reason: 'error', detail, removed: false }
 *   held, token, path
 * }
 * A host that is not a config host name is a TypeError; so is a bad number option. A refused lock directory is not: it
 * surfaces from acquire() as `{ ok: false, reason: 'error' }`, so a bad AOFORGE_REVIEW_LOCK_DIR skips the role instead
 * of crashing the run.
 */
function createHostLock(options = {}) {
  const {
    host,
    ttlMs = DEFAULT_TTL_MS,
    pollMs = DEFAULT_POLL_MS,
    acquireTimeoutMs = DEFAULT_ACQUIRE_TIMEOUT_MS,
    now = Date.now,
    sleep = realSleep,
    owner = DEFAULT_OWNER,
    fsImpl = fs,
  } = options;
  if (typeof host !== 'string' || !HOST_RE.test(host)) {
    throw new TypeError(`createHostLock: host must match ${HOST_RE}, got ${JSON.stringify(host)}`);
  }
  positiveNumber('ttlMs', ttlMs);
  positiveNumber('pollMs', pollMs);
  positiveNumber('acquireTimeoutMs', acquireTimeoutMs, { allowZero: true });
  if (typeof now !== 'function') throw new TypeError('createHostLock: now must be a function');
  if (typeof sleep !== 'function') throw new TypeError('createHostLock: sleep must be a function');

  const resolved = resolveLockDir({ env: options.env, dir: options.dir });
  const lockPath = resolved.ok ? path.join(resolved.dir, `${host}.lock`) : null;

  let token = null;
  let held = false;

  /** { raw, record, mtimeMs } of `file`, or null when it does not exist. Other fs errors propagate. */
  function readLock(file) {
    let raw;
    let stat;
    try {
      raw = fsImpl.readFileSync(file, 'utf8');
      stat = fsImpl.statSync(file);
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
    return { raw, record: parseRecord(raw), mtimeMs: stat.mtimeMs };
  }

  function isExpired(entry) {
    const expiresAt = entry.record ? entry.record.expires_at : entry.mtimeMs + ttlMs;
    return now() >= expiresAt;
  }

  function sameLock(a, b) {
    if (a.record && b.record) return a.record.token === b.record.token;
    if (!a.record && !b.record) return a.raw === b.raw;
    return false;
  }

  /** Best-effort removal of a tombstone nobody reads again: a failure leaves one stray file, so it is a return value. */
  function removeTombstone(file) {
    try {
      fsImpl.unlinkSync(file);
      return true;
    } catch {
      return false;
    }
  }

  /** True when this lock's token is the one in the file right now. */
  function ownsFile() {
    if (!held || token === null || lockPath === null) return false;
    const seen = readLock(lockPath);
    return seen !== null && seen.record !== null && seen.record.token === token;
  }

  /** Creates the lock file if it is absent. true = created and now held; false = something is already there. */
  function tryCreate() {
    const candidate = crypto.randomUUID();
    const acquiredAt = now();
    const record = {
      token: candidate,
      owner: String(owner),
      pid: process.pid,
      host,
      acquired_at: acquiredAt,
      expires_at: acquiredAt + ttlMs,
    };
    try {
      fsImpl.writeFileSync(lockPath, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (err && err.code === 'EEXIST') return false;
      throw err;
    }
    token = candidate;
    held = true;
    return true;
  }

  /**
   * Moves the expired lock `seen` out of the way. 'removed' = it was that record and still expired, so it is gone;
   * 'restored' = it had changed hands or been renewed, so it was linked back; 'gone' = someone else already moved it.
   */
  function takeOver(seen) {
    const tag = seen.record ? token8(seen.record.token) : 'corrupt';
    const tomb = `${lockPath}.stale-${tag}-${randomSuffix()}`;
    try {
      fsImpl.renameSync(lockPath, tomb);
    } catch (err) {
      if (err && err.code === 'ENOENT') return 'gone';
      throw err;
    }
    const moved = readLock(tomb);
    if (moved === null) return 'gone';
    if (sameLock(seen, moved) && isExpired(moved)) {
      removeTombstone(tomb);
      return 'removed';
    }
    try {
      fsImpl.linkSync(tomb, lockPath);
    } catch (err) {
      // EEXIST: another waiter already holds a fresh lock, which is fine. Anything else is a real error.
      if (!err || err.code !== 'EEXIST') {
        removeTombstone(tomb);
        throw err;
      }
    }
    removeTombstone(tomb);
    return 'restored';
  }

  async function acquire() {
    const start = now();
    const waited = () => Math.max(0, now() - start);
    if (lockPath === null) return { ok: false, reason: 'error', detail: resolved.reason, waitedMs: 0 };
    try {
      if (ownsFile()) return { ok: true, waitedMs: 0, stole: false };
      held = false;
      token = null;
      fsImpl.mkdirSync(resolved.dir, { recursive: true, mode: 0o700 });
      let stolePending = false;
      let immediate = 0;
      for (;;) {
        if (tryCreate()) return { ok: true, waitedMs: waited(), stole: stolePending };
        stolePending = false;
        const seen = readLock(lockPath);
        let outcome = 'live';
        if (seen === null) outcome = 'gone';
        else if (isExpired(seen)) outcome = takeOver(seen);
        if (outcome === 'removed') stolePending = true;
        if ((outcome === 'removed' || outcome === 'gone') && immediate < MAX_IMMEDIATE_RETRIES) {
          immediate += 1;
          continue;
        }
        const elapsed = waited();
        if (elapsed >= acquireTimeoutMs) return { ok: false, reason: 'timeout', waitedMs: elapsed };
        await sleep(Math.min(pollMs, acquireTimeoutMs - elapsed));
        immediate = 0;
      }
    } catch (err) {
      return { ok: false, reason: 'error', detail: errDetail(err), waitedMs: waited() };
    }
  }

  function renew() {
    if (!held || token === null || lockPath === null) return { ok: false, reason: 'lost' };
    try {
      const seen = readLock(lockPath);
      if (seen === null || seen.record === null || seen.record.token !== token) {
        held = false;
        token = null;
        return { ok: false, reason: 'lost' };
      }
      const next = { ...seen.record, expires_at: now() + ttlMs };
      const temp = `${lockPath}.renew-${token8(token)}-${randomSuffix()}`;
      fsImpl.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
      try {
        fsImpl.renameSync(temp, lockPath);
      } catch (err) {
        removeTombstone(temp);
        throw err;
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'error', detail: errDetail(err) };
    }
  }

  function release() {
    const mine = token;
    held = false;
    token = null;
    if (mine === null || lockPath === null) return { ok: true, removed: false };
    try {
      const seen = readLock(lockPath);
      if (seen === null || seen.record === null || seen.record.token !== mine) return { ok: true, removed: false };
      fsImpl.unlinkSync(lockPath);
      return { ok: true, removed: true };
    } catch (err) {
      if (err && err.code === 'ENOENT') return { ok: true, removed: false };
      return { ok: false, reason: 'error', detail: errDetail(err), removed: false };
    }
  }

  return {
    acquire,
    renew,
    release,
    get held() {
      return held;
    },
    get token() {
      return token;
    },
    get path() {
      return lockPath;
    },
  };
}

/**
 * withHostLock(lockOptions, fn) -> acquires the host lock, runs `fn(lock)` once and releases in `finally`.
 * When acquire fails it returns that failure (`{ ok: false, reason, ... }`) without calling `fn`. Otherwise it returns
 * whatever `fn` returns, untouched, and rethrows whatever `fn` throws (after releasing). `fn` receives the lock so it
 * can `renew()` between calls.
 */
async function withHostLock(lockOptions, fn) {
  if (typeof fn !== 'function') throw new TypeError('withHostLock: fn must be a function');
  const lock = createHostLock(lockOptions);
  const got = await lock.acquire();
  if (!got.ok) return got;
  try {
    return await fn(lock);
  } finally {
    lock.release();
  }
}

module.exports = {
  DEFAULT_TTL_MS,
  DEFAULT_POLL_MS,
  DEFAULT_ACQUIRE_TIMEOUT_MS,
  resolveLockDir,
  createHostLock,
  withHostLock,
};
