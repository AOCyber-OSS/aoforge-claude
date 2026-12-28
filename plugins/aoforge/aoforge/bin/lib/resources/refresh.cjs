'use strict';

/**
 * The lazy capacity refresh (TRD 93-08, 93-CONTEXT P-12). Without the LaunchAgents (Linux, or not installed), a
 * starting job finds `capacity.json` missing or over 90 minutes old and starts one detached
 * `aof-tools resources check`, at most once per 10 minutes machine-wide (`check.lock`). It never waits for it: the
 * job runs on the limits it has, and the next one reads the fresh check.
 *
 *   maybeRefresh({home, env, fs, now, spawnDetached}) -> {started, reason: 'disabled'|'fresh'|'lock held'|'stale'|'missing'}
 *   releaseCheckLock({paths, env, fs, now})            -> true when `resources check` removed the lock
 *
 * The child gets HOME set to the runner's home, so it writes the state the runner reads, and
 * AOFORGE_RESOURCES_REFRESH=<runner pid>, so the finished check removes only the lock its own runner wrote (or a
 * lock over 10 minutes old, left by a check that crashed). AOFORGE_RESOURCES_NO_REFRESH=1 turns the refresh off (tests
 * that run the real runner set it).
 */

const nodeFs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { resourcePaths } = require('./paths.cjs');
const { readCapacity } = require('./capacity.cjs');

const LOCK_MAX_MS = 10 * 60000;
const AOF_TOOLS = path.resolve(__dirname, '..', '..', 'aof-tools.cjs');

function realSpawnDetached(cmd, args, opts) {
  const child = childProcess.spawn(cmd, args, { detached: true, stdio: 'ignore', env: opts.env });
  child.on('error', () => {});
  child.unref();
}

function readLock(fs, file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function lockAgeMs(fs, file, lock, nowMs) {
  const at = lock && Date.parse(lock.started_at);
  if (Number.isFinite(at)) return nowMs - at;
  try {
    return nowMs - fs.statSync(file).mtimeMs;
  } catch {
    return Infinity;
  }
}

function maybeRefresh(o = {}) {
  const fs = o.fs || nodeFs;
  const now = o.now || (() => Date.now());
  const env = o.env || {};
  if (env.AOFORGE_RESOURCES_NO_REFRESH === '1') return { started: false, reason: 'disabled' };
  const rc = (o.readCapacity || readCapacity)({ home: o.home, env, fs, now });
  if (!rc.missing && !rc.stale) return { started: false, reason: 'fresh' };
  const paths = resourcePaths({ home: o.home, env });
  const nowMs = now();
  if (fs.existsSync(paths.checkLock)) {
    const lock = readLock(fs, paths.checkLock);
    if (lockAgeMs(fs, paths.checkLock, lock, nowMs) < LOCK_MAX_MS) return { started: false, reason: 'lock held' };
  }
  fs.mkdirSync(path.dirname(paths.checkLock), { recursive: true });
  const tmp = `${paths.checkLock}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, started_at: new Date(nowMs).toISOString() }));
  fs.renameSync(tmp, paths.checkLock);
  const childEnv = { ...env, HOME: o.home, AOFORGE_RESOURCES_REFRESH: String(process.pid) };
  (o.spawnDetached || realSpawnDetached)(process.execPath, [AOF_TOOLS, 'resources', 'check'], { env: childEnv });
  return { started: true, reason: rc.capacity ? 'stale' : 'missing' };
}

function releaseCheckLock(o = {}) {
  const fs = o.fs || nodeFs;
  const now = o.now || (() => Date.now());
  const env = o.env || {};
  const paths = o.paths || resourcePaths({ home: o.home, env });
  if (!fs.existsSync(paths.checkLock)) return false;
  const lock = readLock(fs, paths.checkLock);
  const mine = lock && env.AOFORGE_RESOURCES_REFRESH && String(lock.pid) === String(env.AOFORGE_RESOURCES_REFRESH);
  if (!mine && lockAgeMs(fs, paths.checkLock, lock, now()) < LOCK_MAX_MS) return false;
  fs.rmSync(paths.checkLock, { force: true });
  return true;
}

module.exports = { maybeRefresh, releaseCheckLock, LOCK_MAX_MS };
