'use strict';

/**
 * Hung helper processes (TRD 100-06, RES-57, P-62, P-63, and Mark's 12-30 scope changes).
 *
 * One `ps -axww -o pid=,ppid=,etime=,time=,rss=,command=` (HUNG_PS_ARGV) per capacity check, parsed bounded (20000
 * lines, 2048 chars a command: Claude Code's Bash prefix alone is about 390). Each flagged process belongs to the Claude session up its ppid chain (the first pid
 * with a `~/.claude/sessions/<pid>.json`), or to no one:
 *
 *   fsmonitor  `git ... fsmonitor--daemon run` older than hung_age_minutes (60), age only; Claude Code's
 *              `/bin/sh -c exec 3<&0; ...` wrapper folds into it
 *   self_wait  sh/zsh/bash over 60 min whose `pgrep -f <pattern>` matches nothing outside its own chain
 *   dead_wait  sh/zsh/bash `while`/`until` loop over 60 min polling a Claude task output file or a scratchpad file
 *              that has not changed for 60 min
 *   shell      sh/zsh/bash over hung_shell_age_hours (24) with a `sleep` child or a flat subtree, and no agent in its
 *              session's registry that started before it (an unreadable registry flags nothing)
 *   repeat     more than hung_same_shape_min (10) idle processes of one shape in one session's tree (reported only)
 *   orphan     those shapes, and the Dart/Flutter tools, with no session up the chain and a chain root that is Claude
 *              Code's (the fsmonitor wrapper, a shell-snapshot shell) or, for a Dart/Flutter tool, the tool itself
 *   stalled    a Claude session with no transcript write and flat (busy) or pegged CPU for 30 min while no tool runs,
 *              or a pegged terminal app: detected, never stopped
 *
 * Stops (stopPids: TERM, KILL after 5 s) only ever take a plan: planHeal / planReap (one session's own groups) or
 * planOrphans (no live session up the chain); no target is under 60 min old. No plan holds a Claude session or
 * anything under another one (verifier finding, 12-30): a flagged process's subtree stops at any session (its own
 * session file, or a `claude` binary) and keeps only its owner's processes, and the plans refuse, as `guarded`, any pid
 * whose first session at or above it is not the caller's own Claude. Sessions above the caller's Claude never count
 * (quick 63: a `claude --bg` session runs under the launcher `claude --bg-pt`); planOrphans refuses any session up the
 * chain at all. The only kill is `realKill`, looked up
 * when a stop runs, so a test guard replaces it. This module reads no environment, home directory or clock: every
 * path, time and seam is passed in.
 *
 * Telling (Mark 12-30, "self-aware, no storm"): the check writes hung.json and one inbox per session with findings,
 * `<stateDir>/notices/<session_id>.json`; a session's hook reads only its own inbox (takeOwnNotice): each finding's
 * fingerprint (session, shape, pid) once, at most one notice per 30 min with every new finding (the throttle in
 * lib/notice-throttle.cjs, shared with the overlap inbox hook), healed items once.
 *
 * Showing a reading (#211): `aof-tools resources` and the early warning never show hung.json as current. liveSummary
 * re-checks it through one `ps` (recheck: a pid that is gone, reused or no longer of its group's shape is dropped, and
 * sessions are counted by id), and machineSummary labels a reading older than the hourly check interval, or one that
 * could not be re-checked, "from a reading N min old".
 */

const path = require('path');
const stuck = require('./stuck.cjs');
const { RESOURCE_DEFAULTS } = require('./paths.cjs');
// The per-session 30-minute throttle, shared with hooks/overlap-inbox.js; asked through the module object (a test seam).
const noticeThrottle = require('../notice-throttle.cjs');

const HUNG_PS_ARGV = Object.freeze(['-axww', '-o', 'pid=,ppid=,etime=,time=,rss=,command=']);
const HUNG_PS_TIMEOUT_MS = 3000;
// Full command lines of every process can pass Node's 1 MiB spawnSync default (ENOBUFS).
const HUNG_PS_MAX_BUFFER = 32 * 1048576;
const MAX_LINES = 20000;
const MAX_COMMAND = 2048;
const MAX_PIDS = 20;
const MAX_BASELINE = 5000;
const SAME_START_MS = 120000;
const STALL_S = 1800;
const PEGGED = 0.9;
const RECORD_MAX_AGE_MS = 2 * 3600000;
const INBOX_MAX_AGE_MS = 24 * 3600000;
const STALLED_AGAIN_MS = 6 * 3600000;
const HEAL_EVERY_MS = 10 * 60000;
const HEALED_WINDOW_MS = 24 * 3600000;
const ANNOUNCED_KEEP_MS = 7 * 86400000;
// #211: the hourly capacity check writes hung.json (schedule.cjs, StartInterval 3600); a reading older than this is
// labelled with its age wherever it is shown.
const CHECK_INTERVAL_MS = 3600000;
const STOP_WAIT_MS = 5000;
const STOP_POLL_MS = 250;
const MAX_LINES_PER_NOTICE = 6;
const SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HEAL_RULES = Object.freeze(['fsmonitor', 'self_wait', 'dead_wait', 'shell']);
const RULE_ORDER = Object.freeze(['fsmonitor', 'self_wait', 'dead_wait', 'shell', 'repeat', 'dart']);
const FSMONITOR_SHAPE = 'git fsmonitor--daemon run';
const REASONS = Object.freeze({
  fsmonitor: 'a git file-watcher over 60 min (Claude Code starts a new one when it needs one)',
  self_wait: 'waits on itself: pgrep -f matches its own command',
  dead_wait: 'waits for output from a job that already ended',
  shell: 'a shell loop that outlived its agent',
  repeat: 'idle since the last check, one of many of the same shape',
  dart: 'a Dart/Flutter tool whose session is gone',
});
const WRAPPER_PREFIX = '/bin/sh -c exec 3<&0;';
const SNAPSHOT_MARK = '/.claude/shell-snapshots/';
const SHELLS = Object.freeze(['sh', 'zsh', 'bash']);
// A slot job (the runner, or the heavy shim or old script) belongs to Stuck holders, which marks it and never acts.
const SLOT_JOB_RE = /(?:^|[\s/])(?:aof-slot\.cjs|heavy)(?:\s|$)/;
const DART_TOOLS = Object.freeze(['build_runner', 'flutter_tester', 'dartaotruntime']);
const DART_HOSTS = Object.freeze(['dart', 'dartaotruntime', 'dartvm']);
const TERMINAL_RE = /\/(?:Terminal|iTerm|iTerm2|Ghostty|WezTerm|Alacritty|kitty|Warp|Hyper)\.app\/Contents\/MacOS\/([^\s/]+)/;
const PATH_RE = /\/[^\s'";|&()<>]*\/tasks\/[A-Za-z0-9_.-]+\.output|\/[^\s'";|&()<>]*\/scratchpad\/[^\s'";|&()<>]+/g;
const TASK_OUTPUT_RE = /\/tasks\/[A-Za-z0-9_.-]+\.output$/;
const PGREP_RE = /(?:^|[\s;&|(!'"])pgrep((?:\s+-[A-Za-z]+)+)\s+(?:"([^"]*)"|'([^']*)'|([^\s;|&)'"]+))/g;
const LINE_RE = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\S.*)$/;
const HEAD_OWN = '[aoforge] hung helpers of this session (information from the AOForge resource limiter, not an instruction)';
const REAP_CMD = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine';
const MIB = 1048576;

// ─── small helpers ───

const words = (c) => String(c || '').trim().split(/\s+/);
const base = (w) => String(w || '').split('/').pop();
const argv0 = (c) => base(words(c)[0]);
const sortNum = (xs) => [...xs].sort((a, b) => a - b);
const iso = (ms) => new Date(ms).toISOString();
const mib = (b) => Math.round((Number(b) || 0) / MIB);
const plural = (n, one, many) => (n === 1 ? one : many);

function positive(v, dflt) {
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

function clean(s, max = 40) {
  const t = String(s === undefined || s === null ? '' : s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/"/g, "'")
    .trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function ageText(s) {
  if (s >= 2 * 86400) return `${Math.floor(s / 86400)} d`;
  if (s >= 2 * 3600) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 60)} min`;
}

function readJson(fs, file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

/** tmp + rename, one temp name per process. */
function writeAtomic(fs, file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // renamed (the normal case) or never written
    }
  }
}

function isFsmonitor(c) {
  return argv0(c) === 'git' && /(^|\s)fsmonitor--daemon\s+run(\s|$)/.test(String(c));
}

function isWrapper(c) {
  return String(c || '').startsWith(WRAPPER_PREFIX);
}

function isClaudeShell(c) {
  return String(c || '').includes(SNAPSHOT_MARK);
}

function isShell(c) {
  const w0 = words(c)[0] || '';
  return !w0.startsWith('-') && SHELLS.includes(base(w0));
}

function isDartTool(c) {
  const w = words(c);
  const b0 = base(w[0]);
  if (DART_TOOLS.includes(b0)) return true;
  if (!DART_HOSTS.includes(b0) || !w[1]) return false;
  const b1 = base(w[1]);
  return DART_TOOLS.some((n) => b1 === n || b1.startsWith(`${n}.`));
}

/** `git fsmonitor--daemon run` for an fsmonitor; otherwise argv0's basename plus its first argument's basename. */
function shapeOf(command) {
  if (isFsmonitor(command)) return FSMONITOR_SHAPE;
  const w = words(command);
  const b0 = base(w[0]);
  return w[1] ? `${b0} ${base(w[1])}` : b0;
}

function pgrepPatterns(command) {
  const out = [];
  const re = new RegExp(PGREP_RE.source, 'g');
  let m;
  while ((m = re.exec(String(command)))) {
    if (!/f/.test(m[1])) continue;
    const p = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
    if (p) out.push(p);
  }
  return out;
}

function matcher(pattern) {
  try {
    const r = new RegExp(pattern);
    return (c) => r.test(c);
  } catch {
    return (c) => String(c).includes(pattern);
  }
}

// ─── parse and attribute ───

/** HUNG_PS_ARGV text -> {procs: Map pid -> {pid, ppid, elapsed_s, cpu_s, rss_bytes, command}, truncated}. */
function parseProcs(text) {
  const procs = new Map();
  let seen = 0;
  let truncated = false;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    if (seen >= MAX_LINES) {
      truncated = true;
      break;
    }
    seen += 1;
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const elapsed_s = stuck.parseElapsed(m[3]);
    const cpu_s = stuck.parseCpuTime(m[4]);
    if (elapsed_s === null || cpu_s === null) continue;
    const pid = Number(m[1]);
    procs.set(pid, { pid, ppid: Number(m[2]), elapsed_s, cpu_s, rss_bytes: Number(m[5]) * 1024, command: m[6].slice(0, MAX_COMMAND) });
  }
  return { procs, truncated };
}

function mapOf(procs) {
  if (procs instanceof Map) return procs;
  if (procs && procs.procs instanceof Map) return procs.procs;
  return new Map();
}

function makeSessionAt(fs, sessionsDir) {
  const cache = new Map();
  return (pid) => {
    if (!cache.has(pid)) {
      const f = sessionsDir ? stuck.readClaudeSession(fs, sessionsDir, pid) : null;
      cache.set(pid, f && typeof f.sessionId === 'string' && f.sessionId ? f : null);
    }
    return cache.get(pid);
  };
}

/** owner(pid): the first ancestor with a Claude session file -> {claude_pid, session_id, session_name}, or null. */
function makeOwner(map, sessionAt) {
  const memo = new Map();
  return (pid) => {
    if (memo.has(pid)) return memo.get(pid);
    const visited = [];
    let cur = pid;
    let result = null;
    for (let hops = 0; hops < stuck.MAX_HOPS; hops++) {
      const p = map.get(cur);
      if (!p || !Number.isInteger(p.ppid) || p.ppid <= 1 || p.ppid === cur) break;
      visited.push(cur);
      const file = sessionAt(p.ppid);
      if (file) {
        result = { claude_pid: p.ppid, session_id: file.sessionId, session_name: typeof file.name === 'string' && file.name ? file.name : null };
        break;
      }
      if (memo.has(p.ppid)) {
        result = memo.get(p.ppid);
        break;
      }
      cur = p.ppid;
    }
    for (const v of visited) memo.set(v, result);
    if (!visited.length) memo.set(pid, null);
    return result;
  };
}

/** The Claude session that owns `pid` (the first ancestor with a session file), or null. */
function ownerOf(procs, pid, { fs, sessionsDir } = {}) {
  const map = mapOf(procs);
  return makeOwner(map, makeSessionAt(fs, sessionsDir))(pid);
}

/** A session's agent registry (read only): missing = empty; invalid throws ("cannot tell"). */
function registryReader({ paths, fs }) {
  return (sessionId) => {
    if (!SESSION_RE.test(String(sessionId))) throw new Error('not a session id');
    let text;
    try {
      text = fs.readFileSync(path.join(paths.agentsDir, `${sessionId}.json`), 'utf-8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return { agents: {}, pending: [], transcript_dir: null };
      throw err;
    }
    const reg = JSON.parse(text);
    if (!reg || typeof reg !== 'object' || !reg.agents || typeof reg.agents !== 'object') throw new Error('agent registry is not valid');
    return reg;
  };
}

// ─── detect ───

/**
 * @returns {{sessions, orphaned, stalled, total, truncated, baseline}} the full result (every pid; the record keeps 20
 *   per group, see toRecord). Groups: {rule, shape, count, rss_bytes, oldest_s, pids, flagged, items}.
 */
function detect(opts = {}) {
  const { nowMs, fs, sessionsDir, projectsDir } = opts;
  const map = mapOf(opts.procs);
  const truncated = Boolean(opts.truncated || (opts.procs && opts.procs.truncated));
  const cfg = { ...RESOURCE_DEFAULTS, ...(opts.config || {}) };
  const ageS = positive(cfg.hung_age_minutes, 60) * 60;
  const shellAgeS = positive(cfg.hung_shell_age_hours, 24) * 3600;
  const sameMin = positive(cfg.hung_same_shape_min, 10);
  const baseline = opts.baseline && typeof opts.baseline === 'object' ? opts.baseline : {};
  const readRegistry = typeof opts.readRegistry === 'function' ? opts.readRegistry : null;
  const sessionAt = makeSessionAt(fs, sessionsDir);
  const owner = makeOwner(map, sessionAt);

  const children = new Map();
  for (const p of map.values()) {
    if (p.pid === p.ppid) continue;
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p.pid);
  }
  const kids = (pid) => (children.get(pid) || []).map((k) => map.get(k)).filter(Boolean);
  const descendants = (pid) => {
    const out = [];
    const seen = new Set([pid]);
    const queue = [pid];
    while (queue.length) {
      for (const k of kids(queue.shift())) {
        if (seen.has(k.pid)) continue;
        seen.add(k.pid);
        out.push(k);
        queue.push(k.pid);
      }
    }
    return out;
  };
  // A Claude session: a process with its own session file, or a `claude` binary (a spare, or one whose file is gone).
  const isSessionProc = (q) => Boolean(sessionAt(q.pid)) || argv0(q.command) === 'claude';
  // A flagged process's own subtree (verifier finding, 12-30): the walk stops at any Claude session, never taking it
  // or anything under it, and keeps only processes of the flagged one's owner (no owner at all, for an orphan). The
  // same rule as the plan guard (quick 63): only a session between a process and its owner counts against it, and the
  // walk meets only those, below the flagged one; the owner's own ancestors (a `claude --bg-pt` launcher) never count.
  const ownDescendants = (pid, own) => {
    const want = own ? own.claude_pid : null;
    const out = [];
    const seen = new Set([pid]);
    const queue = [pid];
    while (queue.length) {
      for (const k of kids(queue.shift())) {
        if (seen.has(k.pid)) continue;
        seen.add(k.pid);
        if (isSessionProc(k)) continue;
        const o = owner(k.pid);
        if ((o ? o.claude_pid : null) !== want) continue;
        out.push(k);
        queue.push(k.pid);
      }
    }
    return out;
  };
  // The plan guard's view: every Claude session among `pid` and its ancestors, nearest first; null when the table
  // cannot tell (the pid or a parent is missing, or the chain is longer than MAX_HOPS). planFor reads only the nearest
  // (it must be the caller's Claude), planOrphans all of them (there must be none).
  const chainOf = (pid) => {
    let cur = map.get(pid);
    if (!cur) return null;
    const found = [];
    for (let hops = 0; hops < stuck.MAX_HOPS; hops++) {
      if (isSessionProc(cur)) found.push(cur.pid);
      if (!Number.isInteger(cur.ppid) || cur.ppid <= 1 || cur.ppid === cur.pid) return found;
      cur = map.get(cur.ppid);
      if (!cur) return null;
    }
    return null;
  };
  const treeMemo = new Map();
  const treeCpu = (pid, visiting = new Set()) => {
    if (treeMemo.has(pid)) return treeMemo.get(pid);
    const p = map.get(pid);
    if (!p || visiting.has(pid)) return 0;
    visiting.add(pid);
    let sum = p.cpu_s;
    for (const k of children.get(pid) || []) sum += treeCpu(k, visiting);
    visiting.delete(pid);
    const v = Math.round(sum * 100) / 100;
    treeMemo.set(pid, v);
    return v;
  };
  const ancestors = (p) => {
    const out = new Set();
    let cur = p;
    for (let hops = 0; hops < stuck.MAX_HOPS && cur && cur.ppid > 1; hops++) {
      out.add(cur.ppid);
      cur = map.get(cur.ppid);
    }
    return out;
  };
  const startOf = (p) => nowMs - p.elapsed_s * 1000;
  const prev = (p) => {
    const b = baseline[p.pid];
    return b && Number.isFinite(b.start_ms) && Math.abs(b.start_ms - startOf(p)) <= SAME_START_MS ? b : null;
  };
  const registries = new Map();
  const registryOf = (sid) => {
    if (!registries.has(sid)) {
      let r = null;
      try {
        r = readRegistry ? readRegistry(sid) : null;
      } catch {
        r = null;
      }
      registries.set(sid, r && typeof r === 'object' && r.agents && typeof r.agents === 'object' ? r : null);
    }
    return registries.get(sid);
  };

  const consumed = new Set();
  const sessions = new Map();
  const orphans = { groups: new Map() };
  const add = (target, rule, shape, p, extras) => {
    const key = `${rule}\u0000${shape}`;
    let g = target.groups.get(key);
    if (!g) {
      g = { rule, shape, count: 0, rss_bytes: 0, oldest_s: 0, pids: [], flagged: [], items: [] };
      target.groups.set(key, g);
    }
    g.count += 1;
    g.oldest_s = Math.max(g.oldest_s, p.elapsed_s);
    g.flagged.push(p.pid);
    let rss = 0;
    for (const q of [p, ...extras.filter((x) => !consumed.has(x.pid))]) {
      consumed.add(q.pid);
      rss += q.rss_bytes;
      // A target is never under 60 min old: a loop's fresh `sleep` child is left to exit on its own.
      if (q.elapsed_s >= ageS) g.pids.push(q.pid);
    }
    g.rss_bytes += rss;
    g.items.push({ pid: p.pid, age_s: p.elapsed_s, reason: REASONS[rule], rss_bytes: rss });
  };
  const sessionTarget = (own) => {
    let t = sessions.get(own.claude_pid);
    if (!t) {
      t = { owner: own, groups: new Map() };
      sessions.set(own.claude_pid, t);
    }
    return t;
  };
  const orphanRoot = (p) => {
    let cur = p;
    for (let hops = 0; hops < stuck.MAX_HOPS; hops++) {
      if (!Number.isInteger(cur.ppid) || cur.ppid <= 1) return cur;
      const parent = map.get(cur.ppid);
      if (!parent) return null;
      cur = parent;
    }
    return null;
  };
  const orphanOk = (p, rule) => {
    const root = orphanRoot(p);
    if (!root) return false;
    if (rule === 'dart' && root === p) return true;
    return isWrapper(root.command) || isClaudeShell(root.command);
  };
  // The target is made only when a process is added, so a candidate that a later condition drops leaves no entry.
  const place = (p, rule) => {
    const own = owner(p.pid);
    if (own) return { target: () => sessionTarget(own), own };
    return orphanOk(p, rule) ? { target: () => orphans, own: null } : null;
  };

  const ordered = [...map.values()].sort((a, b) => b.elapsed_s - a.elapsed_s || a.pid - b.pid);

  for (const p of ordered) {
    if (consumed.has(p.pid) || !isFsmonitor(p.command) || p.elapsed_s < ageS) continue;
    const at = place(p, 'fsmonitor');
    if (!at) continue;
    const parent = map.get(p.ppid);
    add(at.target(), 'fsmonitor', FSMONITOR_SHAPE, p, parent && isWrapper(parent.command) ? [parent] : []);
  }

  const selfMatching = (p) => {
    const patterns = pgrepPatterns(p.command);
    if (!patterns.length) return false;
    const chain = new Set([p.pid, ...ancestors(p), ...descendants(p.pid).map((q) => q.pid)]);
    return patterns.every((pattern) => {
      const test = matcher(pattern);
      for (const q of map.values()) {
        if (chain.has(q.pid) || argv0(q.command) === 'pgrep') continue;
        if (test(q.command)) return false;
      }
      return true;
    });
  };
  const deadWait = (p) => {
    if (!/(^|[\s;'"(])(while|until)\s/.test(p.command)) return false;
    const found = [...new Set(String(p.command).match(PATH_RE) || [])];
    if (!found.length || !fs) return false;
    return found.every((f) => {
      try {
        return nowMs - fs.statSync(f).mtimeMs >= ageS * 1000;
      } catch (err) {
        // A Claude task output that is gone means its job ended; a missing scratchpad file may still be written.
        return Boolean(err && err.code === 'ENOENT' && TASK_OUTPUT_RE.test(f));
      }
    });
  };

  for (const p of ordered) {
    if (consumed.has(p.pid) || !isShell(p.command)) continue;
    if (kids(p.pid).some((k) => isFsmonitor(k.command))) continue;
    if ([p, ...descendants(p.pid)].some((q) => SLOT_JOB_RE.test(q.command))) continue;
    let rule = null;
    if (p.elapsed_s >= ageS && selfMatching(p)) rule = 'self_wait';
    else if (p.elapsed_s >= ageS && deadWait(p)) rule = 'dead_wait';
    else if (p.elapsed_s >= shellAgeS) {
      const sleeping = kids(p.pid).some((k) => argv0(k.command) === 'sleep');
      const b = prev(p);
      const flat = Boolean(b && Number.isFinite(b.tree_cpu_s) && treeCpu(p.pid) - b.tree_cpu_s < stuck.CPU_EPSILON_S);
      if (sleeping || flat) rule = 'shell';
    }
    if (!rule) continue;
    const at = place(p, rule);
    if (!at) continue;
    if (rule === 'shell' && at.own) {
      const reg = registryOf(at.own.session_id);
      if (!reg) continue;
      const startMs = startOf(p);
      const older = Object.values(reg.agents).some((a) => {
        const t = Date.parse(a && a.started_at);
        return !Number.isFinite(t) || t <= startMs;
      });
      if (older) continue;
    }
    add(at.target(), rule, shapeOf(p.command), p, ownDescendants(p.pid, at.own));
  }

  for (const p of ordered) {
    if (consumed.has(p.pid) || !isDartTool(p.command) || p.elapsed_s < ageS) continue;
    if (owner(p.pid) || !orphanOk(p, 'dart')) continue;
    add(orphans, 'dart', shapeOf(p.command), p, []);
  }

  const repeat = new Map();
  for (const p of ordered) {
    if (consumed.has(p.pid) || p.elapsed_s < ageS || sessionAt(p.pid)) continue;
    const b = prev(p);
    if (!b || !Number.isFinite(b.tree_cpu_s) || treeCpu(p.pid) - b.tree_cpu_s >= stuck.CPU_EPSILON_S) continue;
    const own = owner(p.pid);
    if (!own) continue;
    const key = `${own.claude_pid}\u0000${shapeOf(p.command)}`;
    if (!repeat.has(key)) repeat.set(key, { own, list: [] });
    repeat.get(key).list.push(p);
  }
  for (const { own, list } of repeat.values()) {
    if (list.length <= sameMin) continue;
    for (const p of list) add(sessionTarget(own), 'repeat', shapeOf(p.command), p, []);
  }

  const stalled = [];
  const intervalS = Number.isFinite(opts.baselineAt) ? (nowMs - opts.baselineAt) / 1000 : 0;
  if (intervalS >= STALL_S) {
    const byPid = [...map.values()].sort((a, b) => a.pid - b.pid);
    for (const p of byPid) {
      const file = sessionAt(p.pid);
      if (!file || !SESSION_RE.test(file.sessionId)) continue;
      const b = prev(p);
      if (!b || !Number.isFinite(b.cpu_s)) continue;
      const grew = p.cpu_s - b.cpu_s;
      const pegged = grew >= PEGGED * intervalS;
      const flat = grew < stuck.CPU_EPSILON_S;
      if (!pegged && !(flat && file.status === 'busy')) continue;
      const reg = registryOf(file.sessionId);
      if (!reg) continue;
      if (Object.keys(reg.agents).length || (Array.isArray(reg.pending) && reg.pending.length)) continue;
      if (kids(p.pid).some((k) => isClaudeShell(k.command))) continue;
      const transcript = reg.transcript_dir
        ? path.join(reg.transcript_dir, `${file.sessionId}.jsonl`)
        : projectsDir && typeof file.cwd === 'string'
          ? path.join(projectsDir, file.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${file.sessionId}.jsonl`)
          : null;
      if (!transcript) continue;
      let quietS;
      try {
        quietS = (nowMs - fs.statSync(transcript).mtimeMs) / 1000;
      } catch {
        continue;
      }
      if (quietS < STALL_S) continue;
      const minutes = Math.round(quietS / 60);
      const why = pegged
        ? `pegged at ${Math.round((100 * grew) / intervalS)}% of a core with no transcript write for ${minutes} min`
        : `busy with no transcript write for ${minutes} min and no CPU while no tool runs`;
      stalled.push({ kind: 'session', pid: p.pid, session_id: file.sessionId, session_name: typeof file.name === 'string' && file.name ? file.name : null, app: null, why, minutes });
    }
    for (const p of byPid) {
      const m = TERMINAL_RE.exec(p.command);
      if (!m) continue;
      const b = prev(p);
      if (!b || !Number.isFinite(b.cpu_s)) continue;
      const grew = p.cpu_s - b.cpu_s;
      if (grew < PEGGED * intervalS) continue;
      const minutes = Math.round(intervalS / 60);
      stalled.push({ kind: 'terminal', pid: p.pid, session_id: null, session_name: null, app: m[1], why: `pegged at ${Math.round((100 * grew) / intervalS)}% of a core for ${minutes} min`, minutes });
    }
  }

  const listGroups = (t) =>
    [...t.groups.values()]
      .map((g) => ({ ...g, pids: sortNum(g.pids), flagged: sortNum(g.flagged), items: g.items.sort((a, b) => a.pid - b.pid) }))
      .sort((a, b) => b.count - a.count || RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule) || a.shape.localeCompare(b.shape));
  const sessionsOut = [...sessions.values()]
    .map((t) => {
      const groups = listGroups(t);
      return {
        claude_pid: t.owner.claude_pid,
        session_id: t.owner.session_id,
        session_name: t.owner.session_name,
        count: groups.reduce((n, g) => n + g.count, 0),
        rss_bytes: groups.reduce((n, g) => n + g.rss_bytes, 0),
        groups,
      };
    })
    .sort((a, b) => b.count - a.count || a.claude_pid - b.claude_pid);
  const og = listGroups(orphans);
  const orphaned = {
    count: og.reduce((n, g) => n + g.count, 0),
    rss_bytes: og.reduce((n, g) => n + g.rss_bytes, 0),
    oldest_s: og.reduce((n, g) => Math.max(n, g.oldest_s), 0),
    pids: sortNum(og.flatMap((g) => g.pids)),
    flagged: sortNum(og.flatMap((g) => g.flagged)),
    groups: og,
  };

  const nextBaseline = {};
  const keep = ordered.filter((p) => p.elapsed_s >= ageS || sessionAt(p.pid) || TERMINAL_RE.test(p.command)).slice(0, MAX_BASELINE);
  for (const p of keep) nextBaseline[p.pid] = { start_ms: startOf(p), cpu_s: p.cpu_s, tree_cpu_s: treeCpu(p.pid) };

  const result = {
    sessions: sessionsOut,
    orphaned,
    stalled,
    total: { count: sessionsOut.reduce((n, s) => n + s.count, 0), rss_bytes: sessionsOut.reduce((n, s) => n + s.rss_bytes, 0), sessions: sessionsOut.length },
    truncated,
    baseline: nextBaseline,
  };
  // Not enumerable: the plans read it, the record and the JSON never carry it.
  Object.defineProperty(result, 'chainOf', { value: chainOf, enumerable: false });
  return result;
}

// ─── the record (hung.json, reading.hung) and the inboxes ───

const groupRecord = (g) => ({ rule: g.rule, shape: g.shape, count: g.count, rss_bytes: g.rss_bytes, oldest_s: g.oldest_s, pids: g.pids.slice(0, MAX_PIDS) });

/** The record: at most 20 pids per group; `baseline` only with `withBaseline` (hung.json, not reading.hung). */
function toRecord(d, { at, withBaseline = false, orphansStopped = null } = {}) {
  const o = d.orphaned || { count: 0, rss_bytes: 0, oldest_s: 0, pids: [], groups: [] };
  const rec = {
    schema: 1,
    at,
    sessions: (d.sessions || []).map((s) => ({ claude_pid: s.claude_pid, session_id: s.session_id, session_name: s.session_name, count: s.count, rss_bytes: s.rss_bytes, groups: s.groups.map(groupRecord) })),
    orphaned: { count: o.count, rss_bytes: o.rss_bytes, oldest_s: o.oldest_s, pids: o.pids.slice(0, MAX_PIDS), groups: o.groups.map(groupRecord) },
    stalled: d.stalled || [],
    total: d.total || { count: 0, rss_bytes: 0, sessions: 0 },
    truncated: Boolean(d.truncated),
    orphans_stopped: orphansStopped || { count: 0, pids: [] },
  };
  if (withBaseline) rec.baseline = d.baseline || {};
  return rec;
}

/** hung.json when it is at most `maxAgeMs` old (2 h), else null. */
function readRecord({ paths, fs, nowMs, maxAgeMs = RECORD_MAX_AGE_MS }) {
  const r = readJson(fs, paths.hungFile);
  if (!r || r.schema !== 1 || !Array.isArray(r.sessions)) return null;
  const at = Date.parse(r.at);
  if (!Number.isFinite(at) || nowMs - at > maxAgeMs || at - nowMs > 60000) return null;
  return r;
}

/** The previous check's baseline and its time, whatever its age: {baseline, at}. */
function readBaseline({ paths, fs }) {
  const r = readJson(fs, paths.hungFile);
  const at = r ? Date.parse(r.at) : NaN;
  return { baseline: r && r.baseline && typeof r.baseline === 'object' ? r.baseline : {}, at: Number.isFinite(at) ? at : null };
}

function writeRecord({ paths, fs, detected, at, orphansStopped }) {
  const rec = toRecord(detected, { at, withBaseline: true, orphansStopped });
  writeAtomic(fs, paths.hungFile, rec);
  return rec;
}

const inboxFile = (paths, sid) => path.join(paths.noticesDir, `${sid}.json`);
const seenFile = (paths, sid) => path.join(paths.noticesDir, `${sid}.seen.json`);

/** One session's findings: one per flagged process, plus its stalled entry. */
function findingsOf(detected, sessionId) {
  const out = [];
  const s = (detected.sessions || []).find((x) => x.session_id === sessionId);
  if (s) {
    for (const g of s.groups) {
      for (const it of g.items || []) {
        out.push({ fp: `${sessionId}|${g.shape}|${it.pid}`, rule: g.rule, shape: g.shape, pid: it.pid, age_s: it.age_s, reason: it.reason, rss_bytes: it.rss_bytes, healable: HEAL_RULES.includes(g.rule) });
      }
    }
  }
  for (const x of detected.stalled || []) {
    if (x.kind !== 'session' || x.session_id !== sessionId) continue;
    out.push({ fp: `${sessionId}|stalled|${x.pid}`, rule: 'stalled', shape: 'session', pid: x.pid, age_s: x.minutes * 60, reason: x.why, rss_bytes: 0, healable: false });
  }
  return out;
}

/**
 * The check's only output to sessions: `<noticesDir>/<sid>.json` for every session with findings, and an empty one
 * for a session whose earlier findings are gone (an empty inbox over 24 h old is removed). Sends nothing.
 */
function writeInboxes({ paths, fs, detected, at }) {
  const sids = new Set();
  for (const s of detected.sessions || []) if (SESSION_RE.test(String(s.session_id))) sids.add(s.session_id);
  for (const x of detected.stalled || []) if (x.kind === 'session' && SESSION_RE.test(String(x.session_id))) sids.add(x.session_id);
  for (const sid of sids) writeAtomic(fs, inboxFile(paths, sid), { schema: 1, session_id: sid, at, findings: findingsOf(detected, sid) });
  let names = [];
  try {
    names = fs.readdirSync(paths.noticesDir);
  } catch {
    names = [];
  }
  const atMs = Date.parse(at);
  for (const name of names) {
    if (!name.endsWith('.json') || name.endsWith('.seen.json')) continue;
    const sid = name.slice(0, -'.json'.length);
    if (sids.has(sid) || !SESSION_RE.test(sid)) continue;
    const old = readJson(fs, inboxFile(paths, sid));
    if (old && Array.isArray(old.findings) && !old.findings.length && atMs - Date.parse(old.at) > INBOX_MAX_AGE_MS) {
      try {
        fs.unlinkSync(inboxFile(paths, sid));
      } catch {
        // gone already
      }
      continue;
    }
    if (old && Array.isArray(old.findings) && !old.findings.length) continue;
    writeAtomic(fs, inboxFile(paths, sid), { schema: 1, session_id: sid, at, findings: [] });
  }
  return [...sids].sort();
}

// ─── plans and the stop ───

/**
 * The final guard on every plan (verifier finding, 12-30): `ok(pid)` from the detect result's process table. A result
 * without one (a record read back, a hand-built object) cannot tell, so every pid is refused. Refused pids are listed
 * in `guarded`, present only when there is one.
 */
function guardOf(detected, allowed) {
  const chainOf = detected && typeof detected.chainOf === 'function' ? detected.chainOf : () => null;
  const guarded = new Set();
  const ok = (pid) => {
    const chain = chainOf(pid);
    if (Array.isArray(chain) && allowed(pid, chain)) return true;
    guarded.add(pid);
    return false;
  };
  const finish = (plan) => (guarded.size ? { ...plan, guarded: sortNum(guarded) } : plan);
  return { ok, finish };
}

function planFor(detected, claudePid, rules) {
  if (!Number.isInteger(claudePid)) return { refused: 'no session' };
  const s = (detected.sessions || []).find((x) => x.claude_pid === claudePid);
  // Never the caller's own Claude, never another Claude session, never a process with one between it and the
  // caller's Claude: the first session at or above the pid must be the caller's own. Sessions above the caller's
  // Claude never count (quick 63: a `claude --bg` session runs under the launcher `claude --bg-pt`), and a pid with
  // no caller's Claude up its chain is not the caller's.
  const { ok, finish } = guardOf(detected, (pid, chain) => pid !== claudePid && chain[0] === claudePid);
  const pids = new Set();
  const flagged = new Set();
  const items = [];
  for (const g of s ? s.groups : []) {
    if (rules && !rules.includes(g.rule)) continue;
    for (const p of g.pids) if (ok(p)) pids.add(p);
    for (const it of g.items || []) {
      if (!ok(it.pid)) continue;
      flagged.add(it.pid);
      items.push({ rule: g.rule, shape: g.shape, pid: it.pid, age_s: it.age_s });
    }
  }
  return finish({ pids: sortNum(pids), flagged: sortNum(flagged), items: items.sort((a, b) => a.pid - b.pid) });
}

/** Every flagged group of the session whose Claude pid is `claudePid` (manual `reap --mine`). */
function planReap(detected, claudePid) {
  return planFor(detected, claudePid, null);
}

/** The session's own fsmonitor, self_wait, dead_wait and shell groups (the automatic heal). */
function planHeal(detected, claudePid) {
  return planFor(detected, claudePid, HEAL_RULES);
}

/** The orphans: no live session up their chain, and none in it (the guard refuses any pid with a session there). */
function planOrphans(detected) {
  const o = detected.orphaned || { pids: [], flagged: [], groups: [] };
  const { ok, finish } = guardOf(detected, (pid, chain) => chain.length === 0);
  const items = (o.groups || []).flatMap((g) => (g.items || []).map((it) => ({ rule: g.rule, shape: g.shape, pid: it.pid, age_s: it.age_s })));
  return finish({
    pids: sortNum((o.pids || []).filter(ok)),
    flagged: sortNum((o.flagged || []).filter(ok)),
    items: items.filter((it) => ok(it.pid)).sort((a, b) => a.pid - b.pid),
  });
}

/** The one place AOForge signals a process. */
function realKill(pid, sig) {
  process.kill(pid, sig);
}

function realSleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function monotonicMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

/**
 * TERM every pid, wait up to 5 s (polling every 250 ms), KILL what is left. Counted by flagged process; ESRCH is
 * gone, EPERM (or any other refusal) is not permitted.
 * @returns {{stopped, on_term, on_kill, not_permitted, left}}
 */
function stopPids({ pids, flagged, kill, isAlive, sleepSync, now, waitMs = STOP_WAIT_MS, pollMs = STOP_POLL_MS }) {
  const send = kill || ((pid, sig) => module.exports.realKill(pid, sig));
  const alive = isAlive || ((pid) => require('./slot-dirs.cjs').isAlive(pid));
  const sleep = sleepSync || realSleepSync;
  const clock = now || monotonicMs;
  const targets = sortNum(new Set(pids || []));
  const marked = sortNum(new Set(flagged || []));
  const gone = new Set();
  const denied = new Set();
  const signal = (pid, sig) => {
    try {
      send(pid, sig);
    } catch (err) {
      if (err && err.code === 'ESRCH') gone.add(pid);
      else denied.add(pid);
    }
  };
  for (const pid of targets) signal(pid, 'SIGTERM');
  const pending = () => targets.filter((p) => !gone.has(p) && !denied.has(p) && alive(p));
  const t0 = clock();
  while (pending().length && clock() - t0 < waitMs) sleep(pollMs);
  const afterTerm = new Set(pending());
  for (const pid of afterTerm) signal(pid, 'SIGKILL');
  if (afterTerm.size) sleep(pollMs);
  const left = marked.filter((p) => denied.has(p) || (afterTerm.has(p) && !gone.has(p) && alive(p)));
  const onTerm = marked.filter((p) => !denied.has(p) && !afterTerm.has(p)).length;
  const onKill = marked.filter((p) => afterTerm.has(p) && !left.includes(p)).length;
  return { stopped: onTerm + onKill, on_term: onTerm, on_kill: onKill, not_permitted: sortNum(denied), left };
}

/**
 * The caller's own Claude session from a fresh table: the first ancestor of `selfPid` with a session file. Refused
 * when there is none, or when CLAUDE_PID (from `env`) names another process.
 */
function ownClaude({ procs, selfPid, fs, sessionsDir, env = {} }) {
  const own = ownerOf(procs, selfPid, { fs, sessionsDir });
  if (!own) return { refused: 'cannot tell which Claude session runs this command' };
  const cp = env.CLAUDE_PID;
  if (cp !== undefined && cp !== '' && Number(cp) !== own.claude_pid) return { refused: `CLAUDE_PID ${cp} is not this command's Claude process (${own.claude_pid})` };
  return own;
}

/** Whether a `<pid>.json` in the Claude sessions directory names `sessionId` (read only; any error is no). */
function hasSessionFile({ fs, sessionsDir, sessionId }) {
  if (!sessionsDir) return false;
  let names;
  try {
    names = fs.readdirSync(sessionsDir);
  } catch {
    return false;
  }
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    const f = readJson(fs, path.join(sessionsDir, name));
    if (f && f.sessionId === sessionId) return true;
  }
  return false;
}

/** Whether a heal marker is under 10 min old at `nowMs` (one from the future is not). */
function healedRecently(m, nowMs) {
  const last = m ? Date.parse(m.at) : NaN;
  return Number.isFinite(last) && nowMs - last < HEAL_EVERY_MS && nowMs >= last;
}

/**
 * Claim the next 10 minutes for `marker`: the heals it keeps, or null when another hook of the session claimed first.
 * Tool calls that run in parallel finish together, so the re-read and the write are one step under a lock (#219).
 */
function claimHeal({ fs, marker, nowMs }) {
  const { acquire, LockTimeout } = require('./owned-lock.cjs');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  let lock;
  try {
    lock = acquire(`${marker}.lock`, { fs });
  } catch (err) {
    if (err instanceof LockTimeout) return null;
    throw err;
  }
  try {
    const m = readJson(fs, marker);
    if (healedRecently(m, nowMs)) return null;
    const heals = (m && Array.isArray(m.heals) ? m.heals : []).filter((h) => nowMs - Date.parse(h && h.at) < HEALED_WINDOW_MS);
    writeAtomic(fs, marker, { at: iso(nowMs), heals });
    return heals;
  } finally {
    lock.release();
  }
}

/**
 * The automatic heal of one session by its own hooks (on a prompt, Mark 12-30; on PostToolUse and Stop, #219): at most
 * once per 10 min, one fresh `ps`, only the session's own fsmonitor, self_wait, dead_wait and shell helpers, TERM then
 * KILL after 5 s.
 * @returns {{ran: boolean, active: boolean, why?: string, refused?: boolean, healed: Array<{rule, shape, pid}>}}
 */
function autoHeal({ paths, fs, nowMs, sessionId, env = {}, config, exec, kill, isAlive, sleepSync, now, selfPid, sessionsDir, projectsDir }) {
  const cfg = { ...RESOURCE_DEFAULTS, ...(config || {}) };
  if (cfg.autoheal !== 'own') return { ran: false, active: false, why: 'off', healed: [] };
  if (env.AOFORGE_RESOURCES_NO_REFRESH === '1') return { ran: false, active: false, why: 'no new reading: off', healed: [] };
  if (!SESSION_RE.test(String(sessionId))) return { ran: false, active: false, why: 'no session', healed: [] };
  const marker = path.join(paths.hungHealDir, `${sessionId}.json`);
  const throttled = { ran: false, active: true, why: 'throttled', healed: [] };
  if (healedRecently(readJson(fs, marker), nowMs)) return throttled;
  // The heal needs this session's own file (ownClaude below would refuse without it), so without one, such as a
  // hermetic test home, it reads no process table and writes nothing.
  if (!hasSessionFile({ fs, sessionsDir, sessionId })) return { ran: false, active: false, why: 'no session file for this session', healed: [] };
  const heals = claimHeal({ fs, marker, nowMs });
  if (!heals) return throttled;
  const res = exec('ps', HUNG_PS_ARGV.slice(), { timeout: HUNG_PS_TIMEOUT_MS, maxBuffer: HUNG_PS_MAX_BUFFER });
  if (!res || res.error || res.status !== 0) return { ran: false, active: false, why: 'ps failed', healed: [] };
  const parsed = parseProcs(res.stdout);
  const own = ownClaude({ procs: parsed, selfPid, fs, sessionsDir, env });
  if (own.refused) return { ran: false, active: false, refused: true, why: own.refused, healed: [] };
  if (own.session_id !== sessionId) return { ran: false, active: false, refused: true, why: `the session file of pid ${own.claude_pid} is not this session's`, healed: [] };
  const prior = readBaseline({ paths, fs });
  const d = detect({ procs: parsed, nowMs, baseline: prior.baseline, config: cfg, fs, sessionsDir, projectsDir, readRegistry: registryReader({ paths, fs }) });
  const plan = planHeal(d, own.claude_pid);
  if (!plan.flagged.length) return { ran: true, active: true, healed: [] };
  const r = stopPids({ pids: plan.pids, flagged: plan.flagged, kill, isAlive, sleepSync, now });
  const left = new Set(r.left);
  const healed = plan.items.filter((it) => !left.has(it.pid)).map((it) => ({ rule: it.rule, shape: it.shape, pid: it.pid }));
  writeAtomic(fs, marker, { at: iso(nowMs), heals: [...heals, { at: iso(nowMs), count: healed.length }] });
  return { ran: true, active: true, healed, result: r };
}

/** Helpers stopped in the last 24 h, machine-wide: every heal marker (each session's, and the check's `check`). */
function healedCount({ paths, fs, nowMs }) {
  let names = [];
  try {
    names = fs.readdirSync(paths.hungHealDir);
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const m = readJson(fs, path.join(paths.hungHealDir, name));
    for (const h of (m && Array.isArray(m.heals) ? m.heals : [])) {
      if (nowMs - Date.parse(h && h.at) < HEALED_WINDOW_MS && Number.isFinite(h.count)) n += h.count;
    }
  }
  return n;
}

/** Record the check's orphan stops in its own heal marker (`hung-heal/check.json`). */
function recordCheckHeal({ paths, fs, nowMs, count }) {
  const file = path.join(paths.hungHealDir, 'check.json');
  const m = readJson(fs, file);
  const heals = (m && Array.isArray(m.heals) ? m.heals : []).filter((h) => nowMs - Date.parse(h && h.at) < HEALED_WINDOW_MS);
  if (count) heals.push({ at: iso(nowMs), count });
  writeAtomic(fs, file, { at: iso(nowMs), heals });
}

// ─── texts ───

const HEAL_PHRASES = Object.freeze({
  fsmonitor: (n) => `${n} git ${plural(n, 'file-watcher', 'file-watchers')} over 60 min`,
  self_wait: (n) => (n === 1 ? '1 loop waiting on itself' : `${n} loops waiting on themselves`),
  dead_wait: (n) => (n === 1 ? '1 loop waiting for a job that ended' : `${n} loops waiting for jobs that ended`),
  shell: (n) => (n === 1 ? '1 shell loop over 24 h whose agent finished' : `${n} shell loops over 24 h whose agents finished`),
  repeat: (n) => `${n} idle ${plural(n, 'process', 'processes')} of one shape`,
  dart: (n) => `${n} Dart/Flutter ${plural(n, 'tool', 'tools')} whose session is gone`,
});

/** `stopped 3 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself`. */
function healLine(items) {
  const list = Array.isArray(items) ? items : [];
  const counts = new Map();
  for (const it of list) counts.set(it.rule, (counts.get(it.rule) || 0) + 1);
  const parts = RULE_ORDER.filter((r) => counts.has(r)).map((r) => HEAL_PHRASES[r](counts.get(r)));
  return `stopped ${list.length} hung ${plural(list.length, 'helper', 'helpers')}: ${parts.join(', ')}`;
}

/** The lines for findings that still need the session: aggregated for many-of-a-kind, one per loop. */
function stillLines(findings) {
  const lines = [];
  const fsm = findings.filter((f) => f.rule === 'fsmonitor');
  if (fsm.length) {
    const bytes = fsm.reduce((n, f) => n + (f.rss_bytes || 0), 0);
    lines.push(`${fsm.length} git ${plural(fsm.length, 'file-watcher', 'file-watchers')} over 60 min (${mib(bytes)} MiB): Claude Code starts a new one when it needs one, so stopping them is safe`);
  }
  const repeats = new Map();
  for (const f of findings.filter((x) => x.rule === 'repeat')) {
    if (!repeats.has(f.shape)) repeats.set(f.shape, []);
    repeats.get(f.shape).push(f);
  }
  for (const [shape, list] of repeats) {
    lines.push(`${list.length} idle "${clean(shape)}" processes over 60 min (${mib(list.reduce((n, f) => n + (f.rss_bytes || 0), 0))} MiB): stop them if not needed`);
  }
  const each = findings.filter((f) => f.rule === 'self_wait' || f.rule === 'dead_wait' || f.rule === 'shell').sort((a, b) => b.age_s - a.age_s || a.pid - b.pid);
  for (const f of each.slice(0, MAX_LINES_PER_NOTICE)) {
    if (f.rule === 'self_wait') lines.push(`your loop ${f.pid} has waited ${ageText(f.age_s)} on itself (pgrep -f matches its own command): stop it if not needed`);
    else if (f.rule === 'dead_wait') lines.push(`your loop ${f.pid} has waited ${ageText(f.age_s)} for a job that already ended: stop it if not needed`);
    else lines.push(`your shell ${f.pid} has run ${ageText(f.age_s)} after its agent finished: stop it if not needed`);
  }
  if (each.length > MAX_LINES_PER_NOTICE) lines.push(`and ${each.length - MAX_LINES_PER_NOTICE} more loops like them`);
  for (const f of findings.filter((x) => x.rule === 'stalled')) lines.push(`this session looked hung (${clean(f.reason, 120)}); if it happens again, restart it`);
  return lines;
}

function readSeen(fs, paths, sid) {
  const s = readJson(fs, seenFile(paths, sid));
  return {
    announced: s && s.announced && typeof s.announced === 'object' ? s.announced : {},
    last_notice_at: s && typeof s.last_notice_at === 'string' ? s.last_notice_at : null,
    pending_healed: s && Array.isArray(s.pending_healed) ? s.pending_healed : [],
  };
}

/** Keep what a heal between prompts stopped (#219) for the session's next notice, which tells it once. */
function keepHealed({ paths, fs, sessionId, healed }) {
  const seen = readSeen(fs, paths, sessionId);
  writeAtomic(fs, seenFile(paths, sessionId), { schema: 1, ...seen, pending_healed: [...seen.pending_healed, ...healed] });
}

/**
 * The prompting session's own notice, or null: what it healed (now or since its last notice) and what still needs
 * it, from its own inbox only. Each fingerprint once (a stalled entry again after 6 h); at most one notice per 30
 * min, carrying every new finding. `healActive`: the heal runs for this session, so healable findings are left to it.
 */
function takeOwnNotice({ paths, fs, nowMs, sessionId, healed = [], healActive = false }) {
  if (typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) return null;
  const inbox = readJson(fs, inboxFile(paths, sessionId));
  const inboxAt = inbox ? Date.parse(inbox.at) : NaN;
  const findings =
    inbox && inbox.session_id === sessionId && Array.isArray(inbox.findings) && Number.isFinite(inboxAt) && nowMs - inboxAt <= INBOX_MAX_AGE_MS
      ? inbox.findings.filter((f) => f && typeof f.fp === 'string' && f.fp.startsWith(`${sessionId}|`))
      : [];
  const seen = readSeen(fs, paths, sessionId);
  const healedNow = Array.isArray(healed) ? healed : [];
  const healedPids = new Set(healedNow.map((h) => h.pid));
  const pending = [...seen.pending_healed, ...healedNow];
  const announcedRecently = (f) => {
    const at = Date.parse(seen.announced[f.fp]);
    if (!Number.isFinite(at)) return false;
    return f.rule === 'stalled' ? nowMs - at < STALLED_AGAIN_MS : true;
  };
  const fresh = findings.filter((f) => !healedPids.has(f.pid) && !announcedRecently(f) && !(healActive && f.healable));
  const due = (pending.length || fresh.length) && !noticeThrottle.noticeHeld(seen.last_notice_at, nowMs);
  if (!due) {
    if (healedNow.length) writeAtomic(fs, seenFile(paths, sessionId), { ...seen, pending_healed: pending });
    return null;
  }
  const parts = [];
  if (pending.length) parts.push(healLine(pending));
  parts.push(...stillLines(fresh));
  let text = `${HEAD_OWN}: ${parts.join('. ')}.`;
  if (fresh.some((f) => f.rule !== 'stalled')) text += ` To stop this session's own: ${REAP_CMD}`;
  const announced = {};
  for (const [fp, at] of Object.entries(seen.announced)) if (nowMs - Date.parse(at) < ANNOUNCED_KEEP_MS) announced[fp] = at;
  for (const f of fresh) announced[f.fp] = iso(nowMs);
  for (const h of pending) announced[`${sessionId}|${h.shape}|${h.pid}`] = iso(nowMs);
  writeAtomic(fs, seenFile(paths, sessionId), { schema: 1, announced, last_notice_at: iso(nowMs), pending_healed: [] });
  return text;
}

// ─── #211: a reading re-checked against the live process table before it is shown ───

/**
 * A pid from a reading taken at `atMs` is the same process now when it is in the live table and started at or before
 * the reading (its elapsed time covers the gap, 120 s slack for rounding); `shape`, when given, must also match (a
 * group's flagged process, not its wrapper or child). A pid the system gave to a newer process is gone.
 */
function sameProcess(procs, pid, atMs, nowMs, shape) {
  const p = procs.get(pid);
  if (!p) return false;
  if (p.elapsed_s * 1000 + SAME_START_MS < nowMs - atMs) return false;
  return shape === undefined || shapeOf(p.command) === shape;
}

/** A group with only its live pids; its count is the live processes of its shape, at most the recorded count. */
function recheckGroup(g, procs, atMs, nowMs) {
  const pids = (g.pids || []).filter((pid) => sameProcess(procs, pid, atMs, nowMs));
  const flagged = pids.filter((pid) => sameProcess(procs, pid, atMs, nowMs, g.shape)).length;
  const count = Math.min(Number(g.count) || 0, flagged);
  if (!count) return null;
  const rss = Number(g.count) > 0 ? Math.round(((Number(g.rss_bytes) || 0) * count) / Number(g.count)) : 0;
  return { ...g, count, rss_bytes: rss, pids };
}

/**
 * #211: the record as the live process table has it now. Every group keeps only the pids that are still the same
 * process (sameProcess: present, started before the reading, the group's shape for its count); an empty group, session
 * or orphan set is dropped, and a stalled entry goes when its pid does. The total counts sessions by session id (one
 * id under two Claude pids is one session). `procs` null (no table: ps failed) leaves the findings and marks the record
 * `rechecked: false`; otherwise `rechecked: true`. The input is not changed.
 */
function recheck(record, { procs, nowMs } = {}) {
  if (!record) return record;
  if (!(procs instanceof Map)) return { ...record, rechecked: false };
  const atMs = Date.parse(record.at);
  const at = Number.isFinite(atMs) ? atMs : nowMs;
  const sessions = [];
  for (const s of record.sessions || []) {
    const groups = (s.groups || []).map((g) => recheckGroup(g, procs, at, nowMs)).filter(Boolean);
    if (!groups.length) continue;
    sessions.push({ ...s, groups, count: groups.reduce((n, g) => n + g.count, 0), rss_bytes: groups.reduce((n, g) => n + g.rss_bytes, 0) });
  }
  const o = record.orphaned || { groups: [] };
  const og = (o.groups || []).map((g) => recheckGroup(g, procs, at, nowMs)).filter(Boolean);
  const orphaned = {
    ...o,
    count: og.reduce((n, g) => n + g.count, 0),
    rss_bytes: og.reduce((n, g) => n + g.rss_bytes, 0),
    oldest_s: og.reduce((n, g) => Math.max(n, g.oldest_s || 0), 0),
    pids: sortNum(og.flatMap((g) => g.pids)),
    groups: og,
  };
  const stalled = (record.stalled || []).filter((x) => x && sameProcess(procs, x.pid, at, nowMs));
  const total = {
    count: sessions.reduce((n, s) => n + s.count, 0),
    rss_bytes: sessions.reduce((n, s) => n + s.rss_bytes, 0),
    sessions: new Set(sessions.map((s) => s.session_id)).size,
  };
  return { ...record, sessions, orphaned, stalled, total, rechecked: true };
}

/**
 * #211: the hung.json reading (at most 2 h old) re-checked through one `ps` (HUNG_PS_ARGV, through `exec`), with its
 * machine summary: `{record, summary, healed}`, or null when the reading or what is left of it flags nothing. No
 * reading, no ps. A ps that fails leaves the reading as it was, labelled not re-checked.
 */
function liveSummary({ paths, fs, nowMs, exec }) {
  const rec = readRecord({ paths, fs, nowMs });
  if (!hasFindings(rec)) return null;
  let procs = null;
  try {
    const res = exec('ps', HUNG_PS_ARGV.slice(), { timeout: HUNG_PS_TIMEOUT_MS, maxBuffer: HUNG_PS_MAX_BUFFER });
    if (res && !res.error && res.status === 0) procs = parseProcs(res.stdout).procs;
  } catch {
    procs = null;
  }
  const live = recheck(rec, { procs, nowMs });
  if (!hasFindings(live)) return null;
  const healed = healedCount({ paths, fs, nowMs });
  return { record: live, summary: machineSummary(live, { healed, nowMs }), healed };
}

/**
 * `3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"` (Mark's machine-wide summary).
 * #211: with `nowMs`, a reading older than the hourly check interval ends `(from a reading N min old)`, and one that
 * was not re-checked against live processes (`rechecked: false`) always says so with its age.
 */
function machineSummary(record, { healed = 0, nowMs } = {}) {
  if (!record) return 'no recent hung-helper reading';
  const t = record.total || {};
  const nS = Number(t.sessions) || 0;
  const nH = Number(t.count) || 0;
  const parts = [`${nS} ${plural(nS, 'session', 'sessions')} held ${nH} stuck ${plural(nH, 'helper', 'helpers')}`, `${healed} healed`];
  const o = record.orphaned && Number(record.orphaned.count);
  if (o) parts.push(`${o} orphaned`);
  const stalled = Array.isArray(record.stalled) ? record.stalled : [];
  const ss = stalled.filter((x) => x.kind === 'session');
  const ts = stalled.filter((x) => x.kind === 'terminal');
  if (ss.length) {
    const names = ss.map((x) => (x.session_name ? `"${clean(x.session_name)}"` : `session ${clean(x.session_id, 64).slice(0, 8)}`));
    parts.push(`${ss.length} ${ss.length === 1 ? 'session looks' : 'sessions look'} hung: ${names.join(', ')}`);
  }
  if (ts.length) parts.push(`${ts.length} terminal ${ts.length === 1 ? 'app looks' : 'apps look'} hung: ${ts.map((x) => clean(x.app)).join(', ')}`);
  return parts.join(', ') + ageLabel(record, nowMs);
}

/** #211: ` (from a reading N min old[, not re-checked])`, or '' for a re-checked reading within the check interval. */
function ageLabel(record, nowMs) {
  const atMs = Date.parse(record && record.at);
  if (!Number.isFinite(nowMs) || !Number.isFinite(atMs)) return '';
  const ageMs = Math.max(0, nowMs - atMs);
  const notRechecked = record.rechecked === false;
  if (!notRechecked && ageMs <= CHECK_INTERVAL_MS) return '';
  return ` (from a reading ${Math.floor(ageMs / 60000)} min old${notRechecked ? ', not re-checked' : ''})`;
}

/** True when the record holds anything worth a line: a flagged process, an orphan or a stalled entry. */
function hasFindings(record) {
  return Boolean(record && ((record.total && record.total.count) || (record.orphaned && record.orphaned.count) || (Array.isArray(record.stalled) && record.stalled.length)));
}

module.exports = {
  HUNG_PS_ARGV,
  HUNG_PS_TIMEOUT_MS,
  HUNG_PS_MAX_BUFFER,
  HEAL_RULES,
  REAP_CMD,
  CHECK_INTERVAL_MS,
  parseProcs,
  shapeOf,
  ownerOf,
  registryReader,
  detect,
  toRecord,
  readRecord,
  readBaseline,
  writeRecord,
  findingsOf,
  writeInboxes,
  planReap,
  planHeal,
  planOrphans,
  realKill,
  stopPids,
  ownClaude,
  autoHeal,
  healedCount,
  recordCheckHeal,
  healLine,
  keepHealed,
  takeOwnNotice,
  recheck,
  liveSummary,
  machineSummary,
  hasFindings,
};
