'use strict';

/**
 * An exclusive lock file with an owner (TRD 96-03): the machine-wide agent lock, `agents/machine.lock`.
 *
 * The body is `{"pid", "token", "at"}`, created with `wx` (exclusive create). What it guarantees:
 *   - one holder at a time: only an exclusive create takes the lock;
 *   - a release never removes a lock it does not own: it checks the token, moves the file aside under a unique name,
 *     checks the token again in what it moved, and puts back anything that is not its own;
 *   - a live holder keeps its lock however slow it is, up to `liveStaleMs` (60 s); a dead holder's lock is taken over
 *     at once, a hung one's (alive pid, the same token seen on two reads, older than liveStaleMs) after that;
 *   - a takeover moves the stale lock aside and removes it only when the moved file still carries the token it
 *     judged; a newer lock moved by mistake is put back with a hard link.
 * The one gap left: a third waiter can create the lock between a mistaken move and its restore; the restore then
 * leaves that waiter's lock in place, and two holders run at once for that moment. For the agent gate the cost is one
 * extra admitted agent.
 *
 * Every seam is injected: fs, now, sleepSync, isAlive, pid, token.
 */

const nodeFs = require('fs');
const crypto = require('crypto');
const { isAlive: realIsAlive } = require('./slot-dirs.cjs');

function realSleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

/** The lock's raw text and parsed holder (`{pid, token, at}`), or holder null when empty, unreadable or gone. */
function readLock(fs, file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    return { raw: null, holder: null, gone: Boolean(err && err.code === 'ENOENT') };
  }
  let holder = null;
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object' && typeof v.token === 'string') holder = { pid: v.pid, token: v.token, at: v.at };
  } catch {
    holder = null;
  }
  return { raw, holder, gone: false };
}

function mtimeOf(fs, file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return NaN;
  }
}

/** The identity a takeover or release judges: the token, else the raw text of an unparsable lock. */
function identityOf(read) {
  return read.holder ? read.holder.token : read.raw;
}

/**
 * Move `file` aside and remove it only when what was moved carries `expected`; otherwise put it back.
 * -> 'removed' | 'restored' | 'gone'
 */
function moveAside(fs, file, expected, pid) {
  const aside = `${file}.${pid}.${randomHex(4)}.aside`;
  try {
    fs.renameSync(file, aside);
  } catch (err) {
    if (err && err.code === 'ENOENT') return 'gone';
    throw err;
  }
  const moved = readLock(fs, aside);
  if (identityOf(moved) === expected) {
    fs.unlinkSync(aside);
    return 'removed';
  }
  try {
    fs.linkSync(aside, file);
  } catch (err) {
    if (!err || err.code !== 'EEXIST') {
      fs.unlinkSync(aside);
      throw err;
    }
  }
  fs.unlinkSync(aside);
  return 'restored';
}

/** Thrown by acquire when the lock stays held for `giveUpMs`. */
class LockTimeout extends Error {
  constructor(holder, waitedMs) {
    super(`lock is busy (held by ${holder && Number.isInteger(holder.pid) ? `pid ${holder.pid}` : 'an unknown process'} for ${waitedMs} ms of waiting)`);
    this.name = 'LockTimeout';
    this.holder = holder;
    this.waitedMs = waitedMs;
  }
}

/**
 * Take the lock. -> {token, release()} ; throws LockTimeout {holder, waitedMs}.
 */
function acquire(
  file,
  {
    pid = process.pid,
    token = randomHex(8),
    isAlive = realIsAlive,
    now = () => Date.now(),
    sleepSync = realSleepSync,
    fs = nodeFs,
    liveStaleMs = 60000,
    retryMs = 25,
    giveUpMs = 500,
  } = {},
) {
  const body = JSON.stringify({ pid, token, at: new Date(now()).toISOString() });
  let waited = 0;
  // The first identity (token, or the raw text of an unparsable lock) read in this call, and when it was first read.
  let seen = null;
  for (;;) {
    try {
      fs.writeFileSync(file, body, { flag: 'wx' });
      break;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
    }
    const cur = readLock(fs, file);
    if (cur.gone) continue; // released between the create and the read
    const id = identityOf(cur);
    // A dead owner's lock is stale at once. A live owner's only when the same lock was seen on an earlier read of this
    // call and is older than liveStaleMs (hung, or a reused pid); a live holder younger than that is never stale.
    let stale = cur.holder !== null && Number.isInteger(cur.holder.pid) && !isAlive(cur.holder.pid);
    if (!stale && seen !== null && seen.id === id) {
      const atMs = cur.holder && Number.isFinite(Date.parse(cur.holder.at)) ? Date.parse(cur.holder.at) : mtimeOf(fs, file);
      stale = now() - (Number.isFinite(atMs) ? atMs : seen.firstAt) > liveStaleMs;
    } else if (!stale) {
      seen = { id, firstAt: now() };
    }
    if (stale) {
      moveAside(fs, file, id, pid);
      seen = null;
      continue;
    }
    if (waited >= giveUpMs) throw new LockTimeout(cur.holder, waited);
    sleepSync(retryMs);
    waited += retryMs;
  }
  const release = () => {
    const cur = readLock(fs, file);
    if (!cur.holder || cur.holder.token !== token) return false;
    return moveAside(fs, file, token, pid) === 'removed';
  };
  return { token, release };
}

module.exports = { acquire, LockTimeout, readLock };
