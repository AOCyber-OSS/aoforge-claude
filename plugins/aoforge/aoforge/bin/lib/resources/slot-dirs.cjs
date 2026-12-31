'use strict';

/**
 * Read-only view of the heavy-job slot directories and the plugin waiters' queue (TRD 93-02).
 *
 * A slot is `<dir>/slot<N>/` holding the old `~/.local/bin/heavy` script's `owner` line
 * (`pid <pid> HH:MM <cwd> :: <command>`) and, when the plugin runner claimed it, a `meta.json` beside it. An empty
 * owner is the instant between the old script's `mkdir` and `echo`: the slot is held. Nothing here deletes or
 * reclaims: claiming and reclaiming are slots.cjs's (93-05).
 */

const nodeFs = require('fs');
const path = require('path');

/** true when `pid` names a live process (EPERM counts as alive: it exists, owned by someone else). */
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !(err && err.code === 'ESRCH');
  }
}

/** Parse an owner line; `{pid: null, ...}` for empty or unreadable text. */
function parseOwnerLine(text) {
  const empty = { pid: null, hhmm: null, cwd: null, command: null };
  const line = String(text || '').split('\n')[0];
  const m = /^pid (\d+) (\S+) (.*)$/.exec(line);
  if (!m) return empty;
  const rest = m[3];
  const sep = rest.indexOf(' :: ');
  return {
    pid: Number(m[1]),
    hhmm: m[2],
    cwd: sep >= 0 ? rest.slice(0, sep) : rest,
    command: sep >= 0 ? rest.slice(sep + 4) : null,
  };
}

function readMeta(fs, file) {
  try {
    const meta = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : null;
  } catch {
    return null;
  }
}

/** Every `slot<N>` under `dir`, sorted by N, with its owner, liveness and the plugin's meta when present. */
function listHolders(dir, { fs = nodeFs, isAlive: alive = isAlive } = {}) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const holders = [];
  for (const name of names) {
    const m = /^slot(\d+)$/.exec(name);
    if (!m) continue;
    const slotDir = path.join(dir, name);
    let ownerLine = '';
    try {
      ownerLine = fs.readFileSync(path.join(slotDir, 'owner'), 'utf-8').split('\n')[0];
    } catch {
      ownerLine = '';
    }
    const owner = parseOwnerLine(ownerLine);
    const metaFile = path.join(slotDir, 'meta.json');
    const meta = fs.existsSync(metaFile) ? readMeta(fs, metaFile) : null;
    holders.push({
      slot: Number(m[1]),
      pid: owner.pid,
      alive: owner.pid === null ? true : alive(owner.pid),
      owner_line: ownerLine,
      hhmm: owner.hhmm,
      cwd: owner.cwd,
      command: owner.command,
      plugin: meta !== null,
      label: meta && meta.label !== undefined ? meta.label : null,
      kind: meta && meta.kind !== undefined ? meta.kind : null,
      session_id: meta && meta.session_id !== undefined ? meta.session_id : null,
      agent_id: meta && meta.agent_id !== undefined ? meta.agent_id : null,
      started_at: meta && meta.started_at !== undefined ? meta.started_at : null,
      admit_bytes: meta && meta.admit_bytes !== undefined ? meta.admit_bytes : null,
      claude_pid: meta && meta.claude_pid !== undefined ? meta.claude_pid : null,
      child_pid: meta && meta.child_pid !== undefined ? meta.child_pid : null,
      progress: meta && meta.progress !== undefined ? meta.progress : null,
      // TRD 100-02: a light request moved to heavy (null for every job before it).
      requested_kind: meta && meta.requested_kind !== undefined ? meta.requested_kind : null,
      promoted: meta && meta.promoted !== undefined ? meta.promoted : null,
      // TRD 100-03: the job's own container sample and its latest tree RSS sample (the heartbeat writes both).
      containers: meta && meta.containers !== undefined ? meta.containers : null,
      rss_sample_bytes: meta && meta.rss_sample_bytes !== undefined ? meta.rss_sample_bytes : null,
    });
  }
  return holders.sort((a, b) => a.slot - b.slot);
}

function sinceKey(since) {
  if (typeof since === 'number') return since;
  const t = Date.parse(since);
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
}

/** The plugin waiters in `queueDir` (`<pid>.json`), oldest `since` first, each with `alive`; bad files skipped. */
function listWaiters(queueDir, { fs = nodeFs, isAlive: alive = isAlive } = {}) {
  let names;
  try {
    names = fs.readdirSync(queueDir);
  } catch {
    return [];
  }
  const waiters = [];
  for (const name of names) {
    const m = /^(\d+)\.json$/.exec(name);
    if (!m) continue;
    const entry = readMeta(fs, path.join(queueDir, name));
    if (!entry) continue;
    const pid = Number.isInteger(entry.pid) ? entry.pid : Number(m[1]);
    waiters.push({ ...entry, pid, alive: alive(pid), file: path.join(queueDir, name) });
  }
  return waiters.sort((a, b) => sinceKey(a.since) - sinceKey(b.since) || a.pid - b.pid);
}

module.exports = { isAlive, parseOwnerLine, listHolders, listWaiters };
