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
const HEARTBEAT_TRUST_MS = 3 * 60000;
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

/** An exec call that never throws: a throw becomes an error result (`probe.execFailure` names it). */
function safeExec(exec, cmd, args, opts) {
  try {
    return exec(cmd, args, opts);
  } catch (err) {
    return { status: null, stdout: '', stderr: '', error: err, timedOut: false };
  }
}

// ─── Output files ───

const LSOF_TIMEOUT_MS = 2000;

/**
 * The regular files on fd 1 and 2 of `pids`: `{files: [{pid, path, mtime_ms, size}], visible}`. darwin: one `lsof`
 * for every pid; linux: the `<procRoot>/<pid>/fd/1|2` links. `visible` is false when no regular file is left (a
 * pipe, a TTY) or the lookup failed.
 */
function outputFiles({ pids, platform = process.platform, exec, fs = nodeFs, procRoot = '/proc' } = {}) {
  const none = { files: [], visible: false };
  if (!Array.isArray(pids) || pids.length === 0) return none;
  const candidates = [];
  if (platform === 'linux') {
    for (const pid of pids) {
      for (const fd of ['1', '2']) {
        try {
          candidates.push({ pid, path: fs.readlinkSync(path.join(procRoot, String(pid), 'fd', fd)) });
        } catch {
          // closed fd or another user's process: nothing to see
        }
      }
    }
  } else {
    const run = exec || probe.realExec;
    const res = safeExec(run, 'lsof', ['-a', '-b', '-w', '-p', pids.join(','), '-d', '1,2', '-Fpfn'], { timeout: LSOF_TIMEOUT_MS });
    // lsof exits 1 when one of the pids has gone since ps; what it printed for the others still counts.
    if (!res || res.timedOut || res.error || (res.status !== 0 && !String(res.stdout || '').trim())) return none;
    let pid = null;
    for (const line of String(res.stdout || '').split('\n')) {
      if (line.startsWith('p')) pid = Number(line.slice(1));
      else if (line.startsWith('n') && Number.isInteger(pid)) candidates.push({ pid, path: line.slice(1) });
    }
  }
  const files = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = `${c.pid}:${c.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const st = fs.statSync(c.path);
      if (st.isFile()) files.push({ pid: c.pid, path: c.path, mtime_ms: st.mtimeMs, size: st.size });
    } catch {
      // gone or unreadable: not an output we can watch
    }
  }
  return { files, visible: files.length > 0 };
}

// ─── Session attribution (P-23) ───

const MAX_HOPS = 64;

/**
 * Claude Code's `<dir>/<pid>.json` (read only, best effort), or null. Used only when its `pid` field equals the pid
 * in its name: a reused pid keeps an old process's file.
 */
function readClaudeSession(fs, dir, pid) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, `${pid}.json`), 'utf-8'));
    return s && typeof s === 'object' && !Array.isArray(s) && s.pid === pid ? s : null;
  } catch {
    return null;
  }
}

function text(v) {
  return typeof v === 'string' && v ? v : null;
}

/**
 * The session that owns a holder: a plugin holder's meta `session_id` (source `meta`, the name from Claude's
 * session file for its `claude_pid`); otherwise the first ancestor of the owner pid with a Claude session file
 * (source `process-tree`). Nothing found -> all null. The viewer's own session is never a fallback.
 */
function attributeSession({ holder, map, home, env = {}, fs = nodeFs } = {}) {
  const dir = resourcePaths({ home, env }).claudeSessionsDir;
  if (holder.plugin && text(holder.session_id)) {
    const claudePid = Number.isInteger(holder.claude_pid) ? holder.claude_pid : null;
    const file = claudePid === null ? null : readClaudeSession(fs, dir, claudePid);
    const name = file && file.sessionId === holder.session_id ? text(file.name) : null;
    return { session_id: holder.session_id, session_name: name, source: 'meta', claude_pid: claudePid };
  }
  let pid = holder.pid;
  for (let hops = 0; hops < MAX_HOPS && map; hops++) {
    const p = map.get(pid);
    if (!p || !Number.isInteger(p.ppid) || p.ppid <= 1 || p.ppid === pid) break;
    pid = p.ppid;
    const file = readClaudeSession(fs, dir, pid);
    if (file && text(file.sessionId)) {
      return { session_id: file.sessionId, session_name: text(file.name), source: 'process-tree', claude_pid: pid };
    }
  }
  return { session_id: null, session_name: null, source: null, claude_pid: null };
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

/**
 * The window step shared by observers and the owner's runner (95-02): `entry` (null for a first sight) advanced by
 * `sample` = `{cpu_s, pids, min_elapsed_s, output_mtime_ms?, output_visible?}`. A first-seen tree whose processes all
 * ran `stuckMs` with at most FIRST_SIGHT_CPU_S is back-dated (P-21); later, more than CPU_EPSILON_S, a drop or a
 * changed pid set restarts the window. Output fields change only when the sample carries them.
 */
function advanceEntry(entry, sample, nowMs, stuckMs) {
  const hasOutput = sample.output_visible !== undefined;
  if (!entry) {
    const firstSight = sample.min_elapsed_s !== null && sample.min_elapsed_s * 1000 >= stuckMs && sample.cpu_s <= FIRST_SIGHT_CPU_S;
    return {
      first_seen_at: nowMs,
      sampled_at: nowMs,
      cpu_s: sample.cpu_s,
      pids: sample.pids,
      cpu_mark_s: sample.cpu_s,
      cpu_mark_at: firstSight ? nowMs - sample.min_elapsed_s * 1000 : nowMs,
      output_mtime_ms: hasOutput ? sample.output_mtime_ms : null,
      output_visible: hasOutput ? sample.output_visible : false,
    };
  }
  // A drop is a process leaving (ps counts live processes only): activity, not idleness.
  const moved = sample.cpu_s - entry.cpu_mark_s > CPU_EPSILON_S || sample.cpu_s < entry.cpu_mark_s || !samePids(entry.pids, sample.pids);
  const next = {
    ...entry,
    sampled_at: nowMs,
    cpu_s: sample.cpu_s,
    pids: sample.pids,
    cpu_mark_s: moved ? sample.cpu_s : entry.cpu_mark_s,
    cpu_mark_at: moved ? nowMs : entry.cpu_mark_at,
  };
  if (hasOutput) {
    next.output_visible = sample.output_visible;
    next.output_mtime_ms = sample.output_mtime_ms;
  }
  return next;
}

/** Update (or start) one holder's entry from a fresh sample; a new pid or owner line starts a fresh entry. */
function updateEntry(prev, h, tree, root, nowMs, stuckMs) {
  const fresh = !prev || prev.pid !== h.pid || prev.owner_line !== h.owner_line;
  return { pid: h.pid, owner_line: h.owner_line, root_pid: root, ...advanceEntry(fresh ? null : prev, tree, nowMs, stuckMs) };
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

function readAllHolders(fs, p, isAlive) {
  const out = [];
  for (const kind of KINDS) for (const h of listHolders(p.slotsDir(kind), isAlive ? { fs, isAlive } : { fs })) out.push({ ...h, kind });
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
  const holders = Array.isArray(opts.holders) ? opts.holders : readAllHolders(fs, p, opts.isAlive);

  // A plugin holder whose own runner sampled it under 3 minutes ago is judged from that heartbeat (95-02); an older
  // heartbeat is not trusted (the runner may be hung or paused) and the holder is sampled like any other.
  const heartbeat = (h) => {
    const hb = h.plugin && h.progress && typeof h.progress === 'object' ? h.progress : null;
    if (!hb || !Number.isFinite(hb.sampled_at) || !Number.isFinite(hb.cpu_mark_at)) return null;
    const age = nowMs - hb.sampled_at;
    return age >= 0 && age < HEARTBEAT_TRUST_MS ? hb : null;
  };
  const toSample = holders.filter((h) => h.alive && h.pid !== null && !heartbeat(h));

  let store = readStore(fs, p.progressFile);
  let sampled = false;
  let writeError = null;
  const due = !(store.sampled_at !== null && nowMs - store.sampled_at < SAMPLE_EVERY_MS);
  if (due && toSample.length > 0 && takeLock(fs, p.progressLock, nowMs)) {
    try {
      store = readStore(fs, p.progressFile);
      const res = safeExec(exec, 'ps', PS_CPU_ARGV.slice(), { timeout: PS_TIMEOUT_MS });
      const failure = probe.execFailure('ps', res, PS_TIMEOUT_MS);
      // A failed ps keeps the last entries (a transient failure must not restart every window) and is remembered
      // for SAMPLE_EVERY_MS, so a failing ps still runs at most once a minute.
      const next = { schema: SCHEMA, sampled_at: nowMs, error: failure, holders: failure ? store.holders : {} };
      if (!failure) {
        const map = parsePsCpu(res.stdout);
        for (const h of toSample) {
          if (!map.has(h.pid)) continue;
          const { root, excludeRoot } = jobRoot(h, map);
          const tree = treeOf(map, root, { excludeRoot });
          if (!tree) continue;
          const key = holderKey(h);
          next.holders[key] = updateEntry(store.holders[key], h, tree, root, nowMs, stuckMs);
          next.holders[key].session = attributeSession({ holder: h, map, home: opts.home, env, fs });
        }
        // lsof only for trees whose CPU did not move in this sample, once for all of them together.
        const quiet = Object.values(next.holders).filter((e) => e.cpu_mark_at !== nowMs && e.pids.length > 0);
        if (quiet.length) {
          const pids = [...new Set(quiet.flatMap((e) => e.pids))].sort((a, b) => a - b);
          const out = outputFiles({ pids, platform: opts.platform || process.platform, exec, fs, procRoot: opts.procRoot });
          for (const e of quiet) {
            const mine = out.files.filter((f) => e.pids.includes(f.pid));
            e.output_visible = mine.length > 0;
            e.output_mtime_ms = mine.length ? Math.max(...mine.map((f) => f.mtime_ms)) : null;
          }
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
    const hb = h.alive && h.pid !== null ? heartbeat(h) : null;
    if (hb) {
      const s = attributeSession({ holder: h, map: null, home: opts.home, env, fs });
      return {
        ...h,
        stuck: {
          ...verdict(hb, nowMs, stuckMs),
          session_id: s.session_id,
          session_name: s.session_name,
          source: s.source,
          worktree: h.cwd === undefined ? null : h.cwd,
        },
      };
    }
    const entry = store.holders[holderKey(h)];
    if (store.error || !h.alive || h.pid === null || !entry || entry.pid !== h.pid || entry.owner_line !== h.owner_line) {
      return { ...h, stuck: null };
    }
    const s = entry.session || {};
    return {
      ...h,
      stuck: {
        ...verdict(entry, nowMs, stuckMs),
        session_id: s.session_id || null,
        session_name: s.session_name || null,
        source: s.source || null,
        worktree: h.cwd === undefined ? null : h.cwd,
      },
    };
  });
  const result = { holders: annotated, sampled, error: store.error || null };
  if (writeError) result.write_error = writeError;
  return result;
}

module.exports = {
  // TRD 100-06: the ppid walk's limit, shared with hung.cjs.
  MAX_HOPS,
  PS_CPU_ARGV,
  SAMPLE_EVERY_MS,
  LOCK_STALE_MS,
  CPU_EPSILON_S,
  FIRST_SIGHT_CPU_S,
  parseCpuTime,
  parseElapsed,
  parsePsCpu,
  treeOf,
  outputFiles,
  attributeSession,
  readClaudeSession,
  advanceEntry,
  verdict,
  observe,
};
