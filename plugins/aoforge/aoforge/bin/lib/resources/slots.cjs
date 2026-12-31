'use strict';

/**
 * Slot dirs and the waiting queue (TRD 93-05).
 *
 * Slots are claimed exactly as `~/.local/bin/heavy` claims them, so the old script and the plugin runner share one
 * set: `mkdir <dir>/slot<N>` (no recursive: the mkdir is the lock), then the `owner` line
 * `pid <pid> HH:MM <cwd> :: <command>` with the pid as field 2, plus the plugin's `meta.json` beside it (the old
 * script's `rm -rf` removes both). A slot is reclaimed only when its owner pid is dead, or its owner file has stayed
 * empty for over 60 s; it is released only by the pid that owns it. Nothing here touches another live owner's slot or
 * another live waiter's queue entry.
 *
 * Every function takes `{paths, fs, isAlive, now}` (defaults: real) in the same options object.
 */

const nodeFs = require('fs');
const path = require('path');
const slotDirs = require('./slot-dirs.cjs');

const EMPTY_OWNER_GRACE_MS = 60000;
const CLAIM_LOCK_STALE_MS = 5000;
const COMMAND_MAX = 300;

function seams(o) {
  return {
    paths: o.paths,
    fs: o.fs || nodeFs,
    isAlive: o.isAlive || slotDirs.isAlive,
    now: o.now || (() => Date.now()),
  };
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function oneLine(text) {
  return String(text == null ? '' : text).replace(/\s*\n\s*/g, ' ');
}

/** The old script's owner line for this job. */
function ownerLine({ pid, cwd, command, now }) {
  return `pid ${pid} ${hhmm(now)} ${oneLine(cwd)} :: ${oneLine(command).slice(0, COMMAND_MAX)}\n`;
}

function readOwner(fs, dir) {
  try {
    return fs.readFileSync(path.join(dir, 'owner'), 'utf-8').split('\n')[0];
  } catch {
    return null;
  }
}

/** True when the slot in `dir` may be taken over: its owner is dead, or its owner has been empty for over 60 s. */
function reclaimable(s, dir) {
  const line = readOwner(s.fs, dir);
  const owner = slotDirs.parseOwnerLine(line || '');
  if (owner.pid !== null) return !s.isAlive(owner.pid);
  let mtime;
  try {
    mtime = s.fs.statSync(path.join(dir, line === null ? '' : 'owner')).mtimeMs;
  } catch {
    return false;
  }
  return s.now() - mtime > EMPTY_OWNER_GRACE_MS;
}

/** The same rule for callers outside this module (doctor check 41): `{fs, isAlive, now}` seams, real by default. */
function isReclaimable(dir, o = {}) {
  return reclaimable(seams(o), dir);
}

/** `<stateDir>/claim-<kind>.lock`: never in the slot dirs, which the old script and `--status` read. */
function claimLockPath(s, kind) {
  return path.join(s.paths.stateDir, `claim-${kind}.lock`);
}

/**
 * Take the per-kind claim lock (mkdir). A lock older than CLAIM_LOCK_STALE_MS (by the injected clock) was left by a
 * claimer that died inside a claim: remove it and take it, after re-checking it was not re-taken a moment ago. A fresh
 * lock is another claimer's: false, and it is never removed.
 */
function takeClaimLock(s, lock, pid) {
  s.fs.mkdirSync(path.dirname(lock), { recursive: true });
  const tryTake = () => {
    try {
      s.fs.mkdirSync(lock);
    } catch (err) {
      if (err && err.code === 'EEXIST') return false;
      throw err;
    }
    try {
      s.fs.writeFileSync(path.join(lock, 'pid'), `${pid}\n`);
    } catch {
      // The pid file is for people; the dir is the lock.
    }
    return true;
  };
  if (tryTake()) return true;
  let mtime;
  try {
    mtime = s.fs.statSync(lock).mtimeMs;
  } catch {
    return tryTake(); // released between our mkdir and the stat
  }
  if (s.now() - mtime <= CLAIM_LOCK_STALE_MS) return false;
  try {
    if (s.fs.statSync(lock).mtimeMs !== mtime) return false;
  } catch {
    return tryTake();
  }
  s.fs.rmSync(lock, { recursive: true, force: true });
  return tryTake();
}

/**
 * Claim the first free slot of 1..count under the per-kind claim lock (TRD 95-04): plugin claimers are serialized,
 * so two of them can never both take the last place. Returns `{slot, dir}`, or null when there is no free place or
 * another claimer holds the lock (the caller tries again on its next poll). With `requireNoHeavyHolder` (TRD 100-01)
 * it also returns null, writing nothing, while a live heavy holder not in `stuckKeys` exists. With `yieldToHigh`
 * (`{nowMs, starveMs}`, TRD 100-07: a normal claimer) it returns null, writing nothing, while another live waiter of
 * the kind is high or starved (priority.cjs).
 * @param {{kind, count, pid, cwd, command, meta, paths, fs, isAlive, now, requireNoHeavyHolder?, stuckKeys?, yieldToHigh?}} o
 */
function claimSlot(o) {
  const s = seams(o);
  const lock = claimLockPath(s, o.kind);
  if (!takeClaimLock(s, lock, o.pid)) return null;
  try {
    return claimUnderLock(o, s);
  } finally {
    try {
      s.fs.rmSync(lock, { recursive: true, force: true });
    } catch {
      // A lock we cannot remove goes stale in CLAIM_LOCK_STALE_MS and the next claimer takes it over.
    }
  }
}

function claimUnderLock(o, s) {
  const parent = s.paths.slotsDir(o.kind);
  s.fs.mkdirSync(parent, { recursive: true });
  const nowMs = s.now();
  const write = (dir, n) => {
    s.fs.writeFileSync(path.join(dir, 'owner'), ownerLine({ pid: o.pid, cwd: o.cwd, command: o.command, now: nowMs }));
    const m = o.meta || {};
    const meta = {
      schema: 1,
      pid: o.pid,
      session_id: m.session_id || null,
      agent_id: m.agent_id || null,
      claude_pid: m.claude_pid || null,
      kind: o.kind,
      label: m.label || null,
      started_at: new Date(nowMs).toISOString(),
      admit_bytes: Number.isFinite(m.admit_bytes) ? m.admit_bytes : null,
      cwd: o.cwd || null,
      // TRD 100-02: the lane the job asked for and, for a light request moved to heavy, the capacity check's entry.
      requested_kind: m.requested_kind || null,
      promoted: m.promoted || null,
    };
    s.fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta) + '\n');
    return { slot: n, dir };
  };
  const tryMkdir = (dir) => {
    try {
      s.fs.mkdirSync(dir);
      return true;
    } catch (err) {
      if (err && err.code === 'EEXIST') return false;
      throw err;
    }
  };
  // One count (RES-23): every live holder takes a place, so a job above the limit leaves none to claim.
  if (freeSlots(o).free === 0) return null;
  // TRD 100-01 (P-53): a floor admission re-checks "no heavy job running" here, under the claim lock, so of several
  // waiters that all saw none, only the first claims. A holder in `stuckKeys` (`slot:pid`, 95-02 stuck) is not running.
  if (o.requireNoHeavyHolder) {
    const stuckKeys = o.stuckKeys instanceof Set ? o.stuckKeys : new Set();
    const heavy = freeSlots({ ...o, kind: 'heavy' }).held;
    if (heavy.some((h) => !stuckKeys.has(`${h.slot}:${h.pid}`))) return null;
  }
  // TRD 100-07 (RES-58): a normal claimer yields while a high (or starved) waiter is queued, re-checked here.
  if (o.yieldToHigh) {
    const y = o.yieldToHigh;
    const waiters = liveWaiters({ paths: s.paths, fs: s.fs, isAlive: s.isAlive, kind: o.kind });
    if (require('./priority.cjs').highWaiting(waiters, { nowMs: Number.isFinite(y.nowMs) ? y.nowMs : nowMs, starveMs: y.starveMs, exceptPid: o.pid })) return null;
  }
  for (let n = 1; n <= o.count; n++) {
    const dir = path.join(parent, `slot${n}`);
    if (tryMkdir(dir)) return write(dir, n);
    const before = readOwner(s.fs, dir);
    if (!reclaimable(s, dir)) continue;
    // Re-read just before removing, so a slot re-taken a moment ago is left alone.
    if (readOwner(s.fs, dir) !== before) continue;
    s.fs.rmSync(dir, { recursive: true, force: true });
    if (tryMkdir(dir)) return write(dir, n); // losing this race to another claimer is fine
  }
  return null;
}

/** Remove `dir` only when its owner pid is `pid`. */
function releaseSlot(o) {
  const s = seams(o);
  const owner = slotDirs.parseOwnerLine(readOwner(s.fs, o.dir) || '');
  if (owner.pid === null || owner.pid !== o.pid) return false;
  s.fs.rmSync(o.dir, { recursive: true, force: true });
  return true;
}

/**
 * Merge `patch` into the meta.json of the caller's own slot (TRD 95-02): atomic `meta.json.<pid>.tmp` + rename; the
 * `owner` line is never rewritten. Returns false, writing nothing, when the owner line names another pid (another
 * runner's slot) or the dir or its meta is gone.
 */
function updateSlotMeta(o) {
  const s = seams(o);
  const owner = slotDirs.parseOwnerLine(readOwner(s.fs, o.dir) || '');
  if (owner.pid === null || owner.pid !== o.pid) return false;
  const file = path.join(o.dir, 'meta.json');
  const tmp = `${file}.${o.pid}.tmp`;
  try {
    const meta = JSON.parse(s.fs.readFileSync(file, 'utf-8'));
    s.fs.writeFileSync(tmp, JSON.stringify({ ...meta, ...o.patch }) + '\n');
    s.fs.renameSync(tmp, file);
    return true;
  } catch {
    try {
      s.fs.rmSync(tmp, { force: true });
    } catch {
      // nothing to clean up
    }
    return false;
  }
}

/**
 * `{free, held}` for a kind with `count` places: every live holder counts, whatever its slot number (RES-23: the old
 * script's own count put a job in slot2 while the plugin's limit was 1). A dead owner's slot is free; an empty owner
 * is held for EMPTY_OWNER_GRACE_MS and free after that, the same rule `claimSlot` reclaims by.
 */
function freeSlots(o) {
  const s = seams(o);
  const parent = s.paths.slotsDir(o.kind);
  const held = slotDirs
    .listHolders(parent, { fs: s.fs, isAlive: s.isAlive })
    .filter((h) => h.slot >= 1 && h.alive && !(h.pid === null && reclaimable(s, path.join(parent, `slot${h.slot}`))));
  return { free: Math.max(0, o.count - held.length), held };
}

function queueFile(s, kind, pid) {
  return path.join(s.paths.queueDir(kind), `${pid}.json`);
}

function readEntry(s, file) {
  try {
    return JSON.parse(s.fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function writeEntry(s, file, entry) {
  s.fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  s.fs.writeFileSync(tmp, JSON.stringify(entry) + '\n');
  s.fs.renameSync(tmp, file);
}

/** Write this waiter's entry with `since` = now. */
function enqueue(o) {
  const s = seams(o);
  const entry = {
    pid: o.pid,
    session_id: o.session_id || null,
    agent_id: o.agent_id || null,
    label: o.label || null,
    cwd: o.cwd || null,
    reason: o.reason || null,
    since: new Date(s.now()).toISOString(),
    // TRD 100-02: as the slot meta.
    requested_kind: o.requested_kind || null,
    promoted: o.promoted || null,
  };
  // TRD 100-07: the waiter's class and why (heavy, from the job's own env or cwd), when the runner decided one.
  if (o.priority && typeof o.priority === 'object') {
    entry.priority = o.priority.class === 'high' ? 'high' : 'normal';
    entry.priority_why = o.priority.why || null;
    entry.priority_path = o.priority.path || null;
  }
  writeEntry(s, queueFile(s, o.kind, o.pid), entry);
  return entry;
}

/** Update this waiter's reason (and `updated_at`), keeping `since`. */
function updateQueue(o) {
  const s = seams(o);
  const file = queueFile(s, o.kind, o.pid);
  const entry = readEntry(s, file);
  if (!entry) return false;
  entry.reason = o.reason || null;
  entry.updated_at = new Date(s.now()).toISOString();
  writeEntry(s, file, entry);
  return true;
}

/** Remove a queue entry: always the caller's own (`pid === selfPid`), another pid's only when that pid is dead. */
function dequeue(o) {
  const s = seams(o);
  const selfPid = o.selfPid === undefined ? process.pid : o.selfPid;
  if (o.pid !== selfPid && s.isAlive(o.pid)) return false;
  const file = queueFile(s, o.kind, o.pid);
  if (!s.fs.existsSync(file)) return false;
  s.fs.rmSync(file, { force: true });
  return true;
}

/** Remove the entries of dead waiters; returns their pids. Live entries, of any session, stay. */
function pruneDeadWaiters(o) {
  const s = seams(o);
  const removed = [];
  for (const w of slotDirs.listWaiters(s.paths.queueDir(o.kind), { fs: s.fs, isAlive: s.isAlive })) {
    if (w.alive) continue;
    s.fs.rmSync(w.file, { force: true });
    removed.push(w.pid);
  }
  return removed;
}

/** Live waiters, oldest first. */
function liveWaiters(o) {
  const s = seams(o);
  return slotDirs.listWaiters(s.paths.queueDir(o.kind), { fs: s.fs, isAlive: s.isAlive }).filter((w) => w.alive);
}

/** Index of `pid` among live waiters sorted by `since` then pid; -1 when absent. */
function queuePosition(o) {
  return liveWaiters(o).findIndex((w) => w.pid === o.pid);
}

module.exports = {
  ownerLine,
  isReclaimable,
  claimSlot,
  releaseSlot,
  updateSlotMeta,
  freeSlots,
  enqueue,
  updateQueue,
  dequeue,
  pruneDeadWaiters,
  liveWaiters,
  queuePosition,
};
