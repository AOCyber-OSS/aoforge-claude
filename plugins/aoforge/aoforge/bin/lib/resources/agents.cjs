'use strict';

/**
 * Each session's running subagents (TRD 93-06, 93-CONTEXT P-11).
 *
 * One registry file per session, `<state>/resources/agents/<session_id>.json`:
 *   {schema: 1, session_id, transcript_dir, agents: {<id>: {type, started_at, last_event_at}}, pending: [{tool_use_id, at}],
 *    claude_pid, rss_base: {bytes, at}}
 *
 * TRD 96-02 added `claude_pid` (the session's Claude process, from CLAUDE_PID) and `rss_base` (its process tree's RSS
 * when its first running agent started, the base of each per-agent cost sample); both are optional, schema stays 1.
 *
 * Fed by hooks/track-agents.js (SubagentStart adds, SubagentStop and a `completed` PostToolUse(Agent) remove, Stop
 * trims to the running `subagent` background tasks) and read by hooks/gate-agents.js, which reserves a `pending`
 * entry when it lets an Agent call through so two calls in one message cannot both pass. Every Agent call is worth
 * exactly one: a reservation until its agent first appears, then the agent until it ends.
 *
 * Liveness: the subagent transcript's mtime is the primary signal (`stale_agent_minutes`); `finished: true` in its
 * meta file is only a fast prune, since some ended agents never get it (93-RESEARCH section 1). Anything started
 * over 24 h ago and any reservation over 120 s old is dropped.
 *
 * A function only ever writes the file of the session it is given. `machineCount` (TRD 96-03) reads every other
 * session's file for the machine-wide total, read only, and never writes one. Writes are lock-guarded (`agents/<session_id>.lock`, a mkdir) and atomic (tmp + rename). A lock that is
 * held for 500 ms makes the call throw `registry is locked`, which the hooks treat as fail open.
 *
 * All functions take `{paths, fs, now, sleepSync}` (defaults: real) plus a `sessionId`.
 */

const nodeFs = require('fs');
const path = require('path');

const PENDING_MAX_MS = 120000;
const AGENT_MAX_MS = 24 * 3600000;
const LOCK_STALE_MS = 5000;
const LOCK_RETRY_MS = 25;
const LOCK_GIVE_UP_MS = 500;
const TERMINAL = new Set(['completed', 'failed', 'killed', 'stopped', 'cancelled', 'canceled', 'done', 'error']);
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function realSleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function seams(o) {
  return {
    paths: o.paths,
    fs: o.fs || nodeFs,
    now: o.now || (() => Date.now()),
    sleepSync: o.sleepSync || realSleepSync,
  };
}

function checkSession(sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) {
    throw new Error(`bad session id ${JSON.stringify(sessionId)}`);
  }
  return sessionId;
}

function registryFile(s, sessionId) {
  return path.join(s.paths.agentsDir, `${checkSession(sessionId)}.json`);
}

function emptyRegistry(sessionId) {
  return { schema: 1, session_id: sessionId, transcript_dir: null, agents: {}, pending: [] };
}

/** The session's registry, or an empty one when it has no file. A corrupt file throws. */
function readRegistry(s, sessionId) {
  const file = registryFile(s, sessionId);
  let text;
  try {
    text = s.fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { reg: emptyRegistry(sessionId), exists: false };
    throw err;
  }
  const reg = JSON.parse(text);
  if (!reg || typeof reg !== 'object' || typeof reg.agents !== 'object' || reg.agents === null || !Array.isArray(reg.pending)) {
    throw new Error(`agent registry ${file} is not valid`);
  }
  return { reg, exists: true };
}

function writeRegistry(s, sessionId, reg) {
  const file = registryFile(s, sessionId);
  s.fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  s.fs.writeFileSync(tmp, JSON.stringify(reg) + '\n');
  s.fs.renameSync(tmp, file);
}

/** Run `fn` holding the session's lock; throws `registry is locked` after 500 ms of waiting. */
function withLock(s, sessionId, fn) {
  s.fs.mkdirSync(s.paths.agentsDir, { recursive: true });
  const lock = path.join(s.paths.agentsDir, `${checkSession(sessionId)}.lock`);
  let waited = 0;
  for (;;) {
    try {
      s.fs.mkdirSync(lock);
      break;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
    }
    let mtime = null;
    try {
      mtime = s.fs.statSync(lock).mtimeMs;
    } catch {
      continue; // released between the mkdir and the stat
    }
    if (s.now() - mtime > LOCK_STALE_MS) {
      try {
        s.fs.rmdirSync(lock);
      } catch {
        // Another waiter removed it first.
      }
      continue;
    }
    if (waited >= LOCK_GIVE_UP_MS) throw new Error(`agent registry is locked (${lock})`);
    s.sleepSync(LOCK_RETRY_MS);
    waited += LOCK_RETRY_MS;
  }
  try {
    return fn();
  } finally {
    try {
      s.fs.rmdirSync(lock);
    } catch {
      // Already gone.
    }
  }
}

/** Read, change and save the session's registry under its lock. `change` returns false to skip the write. */
function update(o, change) {
  const s = seams(o);
  return withLock(s, o.sessionId, () => {
    const { reg, exists } = readRegistry(s, o.sessionId);
    const result = change(reg, s, exists);
    if (result === false) return false;
    writeRegistry(s, o.sessionId, reg);
    return result === undefined ? true : result;
  });
}

function noteTranscript(reg, transcriptPath) {
  if (typeof transcriptPath === 'string' && transcriptPath) reg.transcript_dir = path.dirname(transcriptPath);
}

function dropOldestPending(reg) {
  if (!reg.pending.length) return;
  reg.pending.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  reg.pending.shift();
}

function addAgent(reg, s, agentId, agentType) {
  const at = new Date(s.now()).toISOString();
  if (reg.agents[agentId]) {
    reg.agents[agentId].last_event_at = at;
    return false;
  }
  reg.agents[agentId] = { type: agentType || null, started_at: at, last_event_at: at };
  dropOldestPending(reg);
  return true;
}

/** Reserve one place for an Agent call the gate lets through. */
function reserve(o) {
  return update(o, (reg, s) => {
    noteTranscript(reg, o.transcriptPath);
    reg.pending.push({ tool_use_id: o.toolUseId || null, at: new Date(s.now()).toISOString() });
  });
}

/**
 * SubagentStart: add (or refresh) the agent; a new one takes the place of the oldest reservation. With `claudePid`
 * the registry records the session's Claude pid; with `sample` (`{tree_rss_bytes, at}`, TRD 96-02) a new agent
 * joining a registry with no agents (reservations do not count) sets `rss_base`, the session's memory with none
 * running. -> {added, running: <agents after>, rss_base}
 */
function onStart(o) {
  if (!o.agentId || o.agentType === '') return false; // internal agents (empty type) are not counted
  return update(o, (reg, s) => {
    noteTranscript(reg, o.transcriptPath);
    const wasEmpty = Object.keys(reg.agents).length === 0;
    const added = addAgent(reg, s, o.agentId, o.agentType);
    if (Number.isInteger(o.claudePid) && o.claudePid > 1) reg.claude_pid = o.claudePid;
    if (added && wasEmpty && o.sample && Number.isFinite(o.sample.tree_rss_bytes)) {
      reg.rss_base = { bytes: o.sample.tree_rss_bytes, at: o.sample.at };
    }
    return { added, running: Object.keys(reg.agents).length, rss_base: reg.rss_base || null };
  });
}

/** Read only, no lock: whether the session's registry holds `agentId` (the tracker samples only a known agent's stop). */
function hasAgent(o) {
  if (!o.agentId) return false;
  try {
    const { reg, exists } = readRegistry(seams(o), o.sessionId);
    return exists && Boolean(reg.agents[o.agentId]);
  } catch {
    return false;
  }
}

/**
 * SubagentStop: remove the agent; an unknown id changes nothing (false). A known one returns
 * `{removed: true, running: <agents before the removal>, rss_base}` for the tracker's per-agent sample (TRD 96-02).
 */
function onStop(o) {
  if (!o.agentId) return false;
  const s = seams(o);
  const { reg, exists } = readRegistry(s, o.sessionId);
  if (!exists || !reg.agents[o.agentId]) return false;
  return update(o, (r) => {
    if (!r.agents[o.agentId]) return false;
    const running = Object.keys(r.agents).length;
    delete r.agents[o.agentId];
    if (Number.isInteger(o.claudePid) && o.claudePid > 1) r.claude_pid = o.claudePid;
    return { removed: true, running, rss_base: r.rss_base || null };
  });
}

/** PostToolUse(Agent): `completed` removes the agent (or its reservation); `async_launched` adds it when absent. */
function onPostAgent(o) {
  if (o.status === 'completed') {
    return update(o, (reg) => {
      if (o.agentId && reg.agents[o.agentId]) {
        delete reg.agents[o.agentId];
        return undefined;
      }
      if (!reg.pending.length) return false;
      dropOldestPending(reg); // a foreground agent that ended before its SubagentStart was seen
      return undefined;
    });
  }
  if (o.status === 'async_launched' && o.agentId) {
    return update(o, (reg, s) => {
      if (reg.agents[o.agentId]) return false;
      addAgent(reg, s, o.agentId, o.agentType);
      return undefined;
    });
  }
  return false;
}

function transcriptOf(reg, id) {
  if (!reg.transcript_dir) return null;
  return path.join(reg.transcript_dir, reg.session_id, 'subagents', `agent-${id}.jsonl`);
}

function mtimeOf(s, file) {
  if (!file) return null;
  try {
    return s.fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function finished(s, reg, id) {
  const t = transcriptOf(reg, id);
  if (!t) return false;
  try {
    const meta = JSON.parse(s.fs.readFileSync(t.replace(/\.jsonl$/, '.meta.json'), 'utf-8'));
    return meta && meta.finished === true;
  } catch {
    return false;
  }
}

function lastActivity(s, reg, id) {
  const m = mtimeOf(s, transcriptOf(reg, id));
  if (m !== null) return m;
  const a = reg.agents[id] || {};
  const t = Date.parse(a.last_event_at || a.started_at);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Stop: when `backgroundTasks` is an array, drop the least recently active agents until the registry holds as many
 * as there are running `subagent` tasks, and clear the reservations. Absent: nothing changes.
 */
function reconcile(o) {
  if (!Array.isArray(o.backgroundTasks)) return false;
  const running = o.backgroundTasks.filter(
    (t) => t && t.type === 'subagent' && !TERMINAL.has(String(t.status || '').toLowerCase()),
  ).length;
  const s = seams(o);
  const { reg, exists } = readRegistry(s, o.sessionId);
  if (!exists || (Object.keys(reg.agents).length <= running && !reg.pending.length)) return false;
  return update(o, (r, ss) => {
    const ids = Object.keys(r.agents).sort((a, b) => lastActivity(ss, r, a) - lastActivity(ss, r, b));
    let changed = r.pending.length > 0;
    r.pending = [];
    while (ids.length > running) {
      delete r.agents[ids.shift()];
      changed = true;
    }
    return changed ? undefined : false;
  });
}

/**
 * The liveness rule every count uses (liveCount, admit, machineCount): an agent is gone when its transcript is idle
 * over `staleMs`, when it started over 24 h ago, or when its meta says finished.
 */
function agentGone(s, reg, id, a, nowMs, staleMs) {
  const mtime = mtimeOf(s, transcriptOf(reg, id));
  const started = Date.parse(a.started_at);
  const stale = mtime !== null && nowMs - mtime > staleMs;
  const tooOld = Number.isFinite(started) && nowMs - started > AGENT_MAX_MS;
  return stale || tooOld || finished(s, reg, id);
}

/** A reservation is live for 120 s. */
function pendingLive(p, nowMs) {
  return nowMs - Date.parse(p.at) <= PENDING_MAX_MS;
}

function staleMsOf(o) {
  return (Number.isFinite(o.staleMinutes) ? o.staleMinutes : 180) * 60000;
}

/**
 * Prune and count: agents whose transcript is idle over `staleMinutes`, whose meta says finished, or that started
 * over 24 h ago, and reservations over 120 s old, are dropped (and the drop saved).
 * @returns {{count: number, agents: Array<{id, type, started_at}>, pending: number}}
 */
function liveCount(o) {
  const s = seams(o);
  const staleMs = staleMsOf(o);
  const { exists } = readRegistry(s, o.sessionId);
  const result = { count: 0, agents: [], pending: 0 };
  if (!exists) return result;
  update(o, (reg) => {
    const nowMs = s.now();
    let changed = false;
    for (const [id, a] of Object.entries(reg.agents)) {
      if (agentGone(s, reg, id, a, nowMs, staleMs)) {
        delete reg.agents[id];
        changed = true;
      }
    }
    const keep = reg.pending.filter((p) => pendingLive(p, nowMs));
    if (keep.length !== reg.pending.length) changed = true;
    reg.pending = keep;
    result.agents = Object.entries(reg.agents).map(([id, a]) => ({ id, type: a.type, started_at: a.started_at }));
    result.pending = reg.pending.length;
    result.count = result.agents.length + result.pending;
    return changed ? undefined : false;
  });
  return result;
}

/**
 * TRD 96-03 (RES-33): admission against the machine total. Under the owned machine lock (`agents/machine.lock`),
 * then the session lock: this session's own count after its pruning, plus every other live session's (read only).
 *   allowed = own === 0 || (machine < machineLimit && (ceiling === null || own < ceiling))
 * A LockTimeout on the machine lock propagates (the gate admits without the count). Lock order is always machine
 * lock, then session lock; track-agents takes only the session lock.
 */
function admitMachine(o) {
  const s = seams(o);
  const staleMs = staleMsOf(o);
  const ceiling = Number.isInteger(o.ceiling) && o.ceiling >= 1 ? o.ceiling : null;
  const out = { allowed: false, count: 0, machine: 0, sessions: 0, machineLimit: o.machineLimit, ceiling, why: null, agents: [], pending: 0 };
  s.fs.mkdirSync(s.paths.agentsDir, { recursive: true });
  const { acquire } = require('./owned-lock.cjs');
  const held = acquire(path.join(s.paths.agentsDir, 'machine.lock'), {
    isAlive: o.isAlive || defaultIsAlive,
    now: s.now,
    sleepSync: s.sleepSync,
    fs: s.fs,
  });
  try {
    update(o, (reg) => {
      const nowMs = s.now();
      for (const [id, a] of Object.entries(reg.agents)) {
        if (agentGone(s, reg, id, a, nowMs, staleMs)) delete reg.agents[id];
      }
      reg.pending = reg.pending.filter((p) => pendingLive(p, nowMs));
      out.agents = Object.entries(reg.agents).map(([id, a]) => ({ id, type: a.type, started_at: a.started_at }));
      out.pending = reg.pending.length;
      const own = out.agents.length + out.pending;
      const others = machineCount({ paths: s.paths, fs: s.fs, now: s.now, isAlive: o.isAlive, staleMinutes: o.staleMinutes, skipSession: o.sessionId });
      out.count = own;
      out.machine = own + others.total;
      out.sessions = others.sessions.length + (own > 0 ? 1 : 0);
      out.allowed = own === 0 || (out.machine < o.machineLimit && (ceiling === null || own < ceiling));
      out.why = own === 0 ? 'first' : out.allowed ? 'room' : ceiling !== null && own >= ceiling ? 'ceiling' : 'machine';
      if (out.allowed) {
        noteTranscript(reg, o.transcriptPath);
        if (Number.isInteger(o.claudePid) && o.claudePid > 1) reg.claude_pid = o.claudePid;
        reg.pending.push({ tool_use_id: o.toolUseId || null, at: new Date(nowMs).toISOString() });
      }
    });
  } finally {
    held.release();
  }
  return out;
}

/**
 * The gate's check and reservation under one lock: prune, count, and reserve when the count is below `limit`.
 * With a finite `machineLimit` >= 0 (TRD 96-03) the machine rule runs instead (admitMachine).
 * @returns {{allowed: boolean, count: number, agents, pending}}
 */
function admit(o) {
  if (Number.isFinite(o.machineLimit) && o.machineLimit >= 0) return admitMachine(o);
  const s = seams(o);
  const staleMs = staleMsOf(o);
  const out = { allowed: false, count: 0, agents: [], pending: 0 };
  update(o, (reg) => {
    const nowMs = s.now();
    for (const [id, a] of Object.entries(reg.agents)) {
      if (agentGone(s, reg, id, a, nowMs, staleMs)) delete reg.agents[id];
    }
    reg.pending = reg.pending.filter((p) => pendingLive(p, nowMs));
    out.agents = Object.entries(reg.agents).map(([id, a]) => ({ id, type: a.type, started_at: a.started_at }));
    out.pending = reg.pending.length;
    out.count = out.agents.length + out.pending;
    if (out.count < o.limit) {
      out.allowed = true;
      noteTranscript(reg, o.transcriptPath);
      reg.pending.push({ tool_use_id: o.toolUseId || null, at: new Date(nowMs).toISOString() });
    }
  });
  return out;
}

/**
 * TRD 96-03 (RES-33): the agents and reservations running on the whole machine, from every session's registry.
 * Read only: the liveness rule is applied in memory and no other session's file is ever written. A registry whose
 * recorded Claude pid is gone counts 0 (`dead`, P-37); one with no `claude_pid` (written before 96-02) counts as
 * live; an unparsable one is skipped and named in `unreadable`; a stray `*.json` that is not a registry is ignored.
 * @returns {{total, by_session: {<id>: n}, sessions: string[], dead: string[], unreadable: string[]}}
 */
function machineCount(o = {}) {
  if (!o.paths) throw new Error('machineCount: paths is required');
  const s = seams(o);
  const alive = o.isAlive || defaultIsAlive;
  const staleMs = staleMsOf(o);
  const nowMs = s.now();
  const out = { total: 0, by_session: {}, sessions: [], dead: [], unreadable: [] };
  let names;
  try {
    names = s.fs.readdirSync(s.paths.agentsDir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return out;
    throw err;
  }
  for (const name of names.sort()) {
    const m = /^(.+)\.json$/.exec(name);
    if (!m || !SESSION_RE.test(m[1]) || m[1] === o.skipSession) continue;
    const id = m[1];
    let reg;
    try {
      reg = JSON.parse(s.fs.readFileSync(path.join(s.paths.agentsDir, name), 'utf-8'));
    } catch {
      out.unreadable.push(name);
      continue;
    }
    if (!reg || typeof reg !== 'object' || reg.session_id !== id) continue; // not a registry
    if (typeof reg.agents !== 'object' || reg.agents === null || !Array.isArray(reg.pending)) {
      out.unreadable.push(name);
      continue;
    }
    if (Number.isInteger(reg.claude_pid) && !alive(reg.claude_pid)) {
      out.dead.push(id);
      continue;
    }
    let n = 0;
    for (const [aid, a] of Object.entries(reg.agents)) if (!agentGone(s, reg, aid, a || {}, nowMs, staleMs)) n++;
    n += reg.pending.filter((p) => p && pendingLive(p, nowMs)).length;
    if (n >= 1) {
      out.by_session[id] = n;
      out.sessions.push(id);
      out.total += n;
    }
  }
  return out;
}

function defaultIsAlive(pid) {
  return require('./slot-dirs.cjs').isAlive(pid);
}

/**
 * The number of live Claude Code sessions on the machine: `<claudeSessionsDir>/<pid>.json` files whose `pid` field
 * equals the name (a reused pid keeps an old process's file) and whose pid is alive. A missing dir is 0.
 */
function liveSessionCount(o = {}) {
  if (!o.paths) throw new Error('liveSessionCount: paths is required');
  const s = seams(o);
  const alive = o.isAlive || defaultIsAlive;
  // Required here, not at the top: stuck.cjs requires probe.cjs, which requires this module for its agents step.
  const { readClaudeSession } = require('./stuck.cjs');
  let names;
  try {
    names = s.fs.readdirSync(s.paths.claudeSessionsDir);
  } catch (err) {
    if (err && err.code === 'ENOENT') return 0;
    throw err;
  }
  let n = 0;
  for (const name of names) {
    const m = /^(\d+)\.json$/.exec(name);
    if (!m) continue;
    const pid = Number(m[1]);
    if (readClaudeSession(s.fs, s.paths.claudeSessionsDir, pid) && alive(pid)) n++;
  }
  return n;
}

module.exports = {
  machineCount,
  liveSessionCount,
  reserve,
  onStart,
  hasAgent,
  onStop,
  onPostAgent,
  reconcile,
  liveCount,
  admit,
  registryFile: (o, sessionId) => registryFile(seams(o), sessionId),
};
