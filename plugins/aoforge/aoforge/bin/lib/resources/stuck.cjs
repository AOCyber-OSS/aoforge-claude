'use strict';

/**
 * The stuck-holder model (TRD 95-01): is the job holding a slot doing anything?
 *
 * One `ps -axo pid=,ppid=,etime=,time=` gives the CPU of each holder's process tree. A tree that gains at most
 * CPU_EPSILON_S over `resources.stuck_minutes` and whose output files were not written that long is stuck (P-22: an
 * output that cannot be seen is not progress, CPU alone decides). Observations are shared across processes in
 * `<stateDir>/progress.json`, sampled at most once a minute machine-wide under `progress.lock`. A stuck verdict is a
 * mark, never an action (P-20): nothing here prints, waits or signals another process.
 */

const nodeFs = require('fs');
const path = require('path');
// Looked up as `probe.realExec` when observe runs, never destructured here: the test guard replaces that property.
const probe = require('./probe.cjs');
const { KINDS, resourcePaths, resourceConfig } = require('./paths.cjs');
const { listHolders } = require('./slot-dirs.cjs');

const PS_CPU_ARGV = Object.freeze(['-axo', 'pid=,ppid=,etime=,time=']);
const SAMPLE_EVERY_MS = 60000;
const LOCK_STALE_MS = 10000;
const CPU_EPSILON_S = 0.5;
const FIRST_SIGHT_CPU_S = 1.0;
const PS_TIMEOUT_MS = 2000;
const SCHEMA = 1;

const TIME_RE = /^(?:(\d+)-)?(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)$/;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function parseClock(t) {
  const m = TIME_RE.exec(String(t === undefined || t === null ? '' : t).trim());
  if (!m) return null;
  const [, days, hours, minutes, seconds] = m;
  return Number(days || 0) * 86400 + Number(hours || 0) * 3600 + Number(minutes || 0) * 60 + Number(seconds);
}

/** `ps time` (`[dd-][[hh:]mm:]ss[.ff]`: macOS `m:ss.cc`, Linux `[dd-]hh:mm:ss`) in seconds, or null. */
function parseCpuTime(t) {
  const s = parseClock(t);
  return s === null ? null : round2(s);
}

/** `ps etime` (`[[dd-]hh:]mm:ss`) in whole seconds, or null. */
function parseElapsed(t) {
  const s = parseClock(t);
  return s === null ? null : Math.floor(s);
}

/** `ps -axo pid=,ppid=,etime=,time=` text -> Map pid -> {pid, ppid, elapsed_s, cpu_s}; bad lines are skipped. */
function parsePsCpu(text) {
  const map = new Map();
  for (const line of String(text || '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 4) continue;
    const pid = Number(parts[0]);
    const ppid = Number(parts[1]);
    const elapsed_s = parseElapsed(parts[2]);
    const cpu_s = parseCpuTime(parts[3]);
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || elapsed_s === null || cpu_s === null) continue;
    map.set(pid, { pid, ppid, elapsed_s, cpu_s });
  }
  return map;
}

/**
 * The tree under `rootPid`: `{pids (sorted), cpu_s, min_elapsed_s}`, or null when the root is not in the table.
 * `excludeRoot` leaves the root out (a plugin runner spends CPU on its own samples). With no process counted,
 * `min_elapsed_s` is null.
 */
function treeOf(map, rootPid, { excludeRoot = false } = {}) {
  if (!map || !map.has(rootPid)) return null;
  const children = new Map();
  for (const p of map.values()) {
    if (p.pid === p.ppid) continue;
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p.pid);
  }
  const pids = [];
  let cpu = 0;
  let minElapsed = null;
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const p = map.get(pid);
    if (p && !(excludeRoot && pid === rootPid)) {
      pids.push(pid);
      cpu += p.cpu_s;
      if (minElapsed === null || p.elapsed_s < minElapsed) minElapsed = p.elapsed_s;
    }
    for (const c of children.get(pid) || []) stack.push(c);
  }
  return { pids: pids.sort((a, b) => a - b), cpu_s: round2(cpu), min_elapsed_s: minElapsed };
}

// ─── progress.json: observations shared by every observer on the machine ───

function emptyStore() {
  return { schema: SCHEMA, sampled_at: null, error: null, holders: {} };
}

/** The progress store, or an empty one when it is missing, unreadable or of another schema. */
function readStore(fs, file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!s || s.schema !== SCHEMA || typeof s.holders !== 'object' || s.holders === null || Array.isArray(s.holders)) {
      return emptyStore();
    }
    return { schema: SCHEMA, sampled_at: Number.isFinite(s.sampled_at) ? s.sampled_at : null, error: s.error || null, holders: s.holders };
  } catch {
    return emptyStore();
  }
}

/** Atomic write (`<file>.<pid>.tmp` + rename); returns an error message or null. */
function writeStore(fs, file, store) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(store) + '\n');
    fs.renameSync(tmp, file);
    return null;
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // nothing to clean up
    }
    return `progress.json not written: ${err.code || err.message}`;
  }
}

/** Take `progress.lock` (a dir): true when taken; a lock older than LOCK_STALE_MS is a crashed sampler's, taken over. */
function takeLock(fs, lock, nowMs) {
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.mkdirSync(lock);
    return true;
  } catch (err) {
    if (!err || err.code !== 'EEXIST') return false;
  }
  let mtime;
  try {
    mtime = fs.statSync(lock).mtimeMs;
  } catch {
    return false;
  }
  if (nowMs - mtime <= LOCK_STALE_MS) return false;
  try {
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock);
    return true;
  } catch {
    return false;
  }
}

function releaseLock(fs, lock) {
  try {
    fs.rmSync(lock, { recursive: true, force: true });
  } catch {
    // a lock we cannot remove goes stale in LOCK_STALE_MS
  }
}

// ─── The model ───

function holderKey(h) {
  return `${h.kind || 'heavy'}/slot${h.slot}`;
}

/** Which tree is the job: a plugin holder's live child, else the runner minus itself; an old-script holder's pid. */
function jobRoot(h, map) {
  if (h.plugin && Number.isInteger(h.child_pid) && map.has(h.child_pid)) return { root: h.child_pid, excludeRoot: false };
  if (h.plugin) return { root: h.pid, excludeRoot: true };
  return { root: h.pid, excludeRoot: false };
}

function samePids(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Update (or start) one holder's entry from a fresh sample. */
function updateEntry(prev, h, tree, root, nowMs, stuckMs) {
  const fresh = !prev || prev.pid !== h.pid || prev.owner_line !== h.owner_line;
  if (fresh) {
    const firstSight = tree.min_elapsed_s !== null && tree.min_elapsed_s * 1000 >= stuckMs && tree.cpu_s <= FIRST_SIGHT_CPU_S;
    return {
      pid: h.pid,
      owner_line: h.owner_line,
      root_pid: root,
      first_seen_at: nowMs,
      sampled_at: nowMs,
      cpu_s: tree.cpu_s,
      pids: tree.pids,
      cpu_mark_s: tree.cpu_s,
      cpu_mark_at: firstSight ? nowMs - tree.min_elapsed_s * 1000 : nowMs,
      output_mtime_ms: null,
      output_visible: false,
    };
  }
  // A drop is a process leaving (ps counts live processes only): activity, not idleness.
  const moved = tree.cpu_s - prev.cpu_mark_s > CPU_EPSILON_S || tree.cpu_s < prev.cpu_mark_s || !samePids(prev.pids, tree.pids);
  return {
    ...prev,
    pid: h.pid,
    owner_line: h.owner_line,
    root_pid: root,
    sampled_at: nowMs,
    cpu_s: tree.cpu_s,
    pids: tree.pids,
    cpu_mark_s: moved ? tree.cpu_s : prev.cpu_mark_s,
    cpu_mark_at: moved ? nowMs : prev.cpu_mark_at,
  };
}

/**
 * `{stuck, cpu_idle_ms, output_idle_ms, output}`: stuck when the CPU has been idle for `stuckMs` and the output is
 * not active (P-22: an output that cannot be seen is not progress).
 */
function verdict(entry, nowMs, stuckMs) {
  const cpu_idle_ms = Math.max(0, nowMs - entry.cpu_mark_at);
  let output = 'not visible';
  let output_idle_ms = null;
  if (entry.output_visible && Number.isFinite(entry.output_mtime_ms)) {
    output_idle_ms = Math.max(0, nowMs - entry.output_mtime_ms);
    output = output_idle_ms < stuckMs ? 'active' : 'idle';
  }
  return { stuck: cpu_idle_ms >= stuckMs && output !== 'active', cpu_idle_ms, output_idle_ms, output };
}

function readAllHolders(fs, p) {
  const out = [];
  for (const kind of KINDS) for (const h of listHolders(p.slotsDir(kind), { fs })) out.push({ ...h, kind });
  return out;
}

/**
 * Annotate every holder with a stuck verdict. `holders` is the full current set (default: both slot dirs, each
 * tagged with its kind). Samples `ps` at most once per SAMPLE_EVERY_MS machine-wide, under `progress.lock`; between
 * samples it answers from `progress.json`. Never throws, never signals.
 *
 * @returns {{holders: Array, sampled: boolean, error: string|null, write_error?: string}}
 */
function observe(opts = {}) {
  const fs = opts.fs || nodeFs;
  const env = opts.env || {};
  const exec = opts.exec || probe.realExec;
  const nowMs = typeof opts.now === 'function' ? opts.now() : Date.now();
  const p = resourcePaths({ home: opts.home, env });
  const config = opts.config || resourceConfig({ home: opts.home, fs, env });
  const stuckMs = (Number(config.stuck_minutes) > 0 ? Number(config.stuck_minutes) : 15) * 60000;
  const holders = Array.isArray(opts.holders) ? opts.holders : readAllHolders(fs, p);

  let store = readStore(fs, p.progressFile);
  let sampled = false;
  let writeError = null;
  const due = !(store.sampled_at !== null && nowMs - store.sampled_at < SAMPLE_EVERY_MS);
  if (due && takeLock(fs, p.progressLock, nowMs)) {
    try {
      store = readStore(fs, p.progressFile);
      const res = exec('ps', PS_CPU_ARGV.slice(), { timeout: PS_TIMEOUT_MS });
      const failure = probe.execFailure('ps', res, PS_TIMEOUT_MS);
      // A failed ps keeps the last entries (a transient failure must not restart every window) and is remembered
      // for SAMPLE_EVERY_MS, so a failing ps still runs at most once a minute.
      const next = { schema: SCHEMA, sampled_at: nowMs, error: failure, holders: failure ? store.holders : {} };
      if (!failure) {
        const map = parsePsCpu(res.stdout);
        for (const h of holders) {
          if (!h.alive || h.pid === null || !map.has(h.pid)) continue;
          const { root, excludeRoot } = jobRoot(h, map);
          const tree = treeOf(map, root, { excludeRoot });
          if (!tree) continue;
          const key = holderKey(h);
          next.holders[key] = updateEntry(store.holders[key], h, tree, root, nowMs, stuckMs);
        }
      }
      store = next;
      sampled = true;
      writeError = writeStore(fs, p.progressFile, store);
    } finally {
      releaseLock(fs, p.progressLock);
    }
  }

  const annotated = holders.map((h) => {
    const entry = store.holders[holderKey(h)];
    if (store.error || !h.alive || h.pid === null || !entry || entry.pid !== h.pid || entry.owner_line !== h.owner_line) {
      return { ...h, stuck: null };
    }
    return { ...h, stuck: verdict(entry, nowMs, stuckMs) };
  });
  const result = { holders: annotated, sampled, error: store.error || null };
  if (writeError) result.write_error = writeError;
  return result;
}

module.exports = {
  PS_CPU_ARGV,
  SAMPLE_EVERY_MS,
  LOCK_STALE_MS,
  CPU_EPSILON_S,
  FIRST_SIGHT_CPU_S,
  parseCpuTime,
  parseElapsed,
  parsePsCpu,
  treeOf,
  verdict,
  observe,
};
