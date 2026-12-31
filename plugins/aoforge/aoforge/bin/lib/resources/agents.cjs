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
 * exactly one: a reservation until its agent first appears, then the agent until it ends. Quick 63 (#197): one
 * reservation per tool_use_id; a call never counts its own, and a refused call keeps none.
 *
 * Liveness: the subagent transcript's mtime is the primary signal (`stale_agent_minutes`); with no transcript found,
 * the task output file a background launch named (`output_file`), else the agent's last registry event (quick 63: an
 * agent stopped by TaskStop gets no SubagentStop). `finished: true` in its meta file is only a fast prune, since some
 * ended agents never get it (93-RESEARCH section 1). Anything started over 24 h ago and any reservation over 120 s old
 * is dropped.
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
// TRD 98-02 (P-47): an admission (a reservation or an agent's start) counts toward the burst cap for 120 s.
const RECENT_MS = 120000;
const AGENT_MAX_MS = 24 * 3600000;
const LOCK_STALE_MS = 5000;
const LOCK_RETRY_MS = 25;
const LOCK_GIVE_UP_MS = 500;
const TERMINAL = new Set(['completed', 'failed', 'killed', 'stopped', 'cancelled', 'canceled', 'done', 'error']);
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const TASK_OUTPUT_RE = /\/tasks\/[A-Za-z0-9_.-]+\.output$/;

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

/**
 * Quick 63 (#197): the reservations of the call `toolUseId` and the rest. Two gate instances can run on one Agent call
 * (a session that loaded hooks from two plugin copies): the second must not count the first's reservation for the
 * same call. With no id, every reservation is the rest.
 */
function splitOwn(pending, toolUseId) {
  if (!toolUseId) return { own: [], rest: pending };
  const own = [];
  const rest = [];
  for (const p of pending) (p && p.tool_use_id === toolUseId ? own : rest).push(p);
  return { own, rest };
}

/** The call's one reservation: its first existing one kept (later copies dropped), else a new one at `nowMs`. */
function reserveIn(reg, toolUseId, nowMs) {
  if (toolUseId && reg.pending.some((p) => p && p.tool_use_id === toolUseId)) {
    let kept = false;
    reg.pending = reg.pending.filter((p) => {
      if (!p || p.tool_use_id !== toolUseId) return true;
      if (kept) return false;
      kept = true;
      return true;
    });
    return;
  }
  reg.pending.push({ tool_use_id: toolUseId || null, at: new Date(nowMs).toISOString() });
}

/** Reserve one place for an Agent call the gate lets through; the same call twice is still one reservation. */
function reserve(o) {
  return update(o, (reg, s) => {
    noteTranscript(reg, o.transcriptPath);
    reserveIn(reg, o.toolUseId, s.now());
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
    const outputFile = taskOutputPath(o.outputFile);
    return update(o, (reg, s) => {
      const known = reg.agents[o.agentId];
      if (known) {
        if (!outputFile || known.output_file === outputFile) return false;
        known.output_file = outputFile;
        return undefined;
      }
      addAgent(reg, s, o.agentId, o.agentType);
      if (outputFile) reg.agents[o.agentId].output_file = outputFile;
      return undefined;
    });
  }
  return false;
}

/** Quick 63 (#197): a background agent's task output file (`/.../tasks/<id>.output`, only ever stat'ed), or null. */
function taskOutputPath(file) {
  if (typeof file !== 'string' || file.length > 4096 || !path.isAbsolute(file)) return null;
  return TASK_OUTPUT_RE.test(file) ? file : null;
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

/**
 * Quick 63 (#197): an agent's last activity, the first found of its transcript's mtime, its task output file's mtime
 * (a background agent's `<id>.output`, a link to the transcript), then its last registry event; null when none is
 * known.
 */
function activityOf(s, reg, id, a) {
  const m = mtimeOf(s, transcriptOf(reg, id));
  if (m !== null) return m;
  const out = mtimeOf(s, taskOutputPath(a && a.output_file));
  if (out !== null) return out;
  const t = Date.parse((a && (a.last_event_at || a.started_at)) || '');
  return Number.isFinite(t) ? t : null;
}

function lastActivity(s, reg, id) {
  const t = activityOf(s, reg, id, reg.agents[id]);
  return t === null ? 0 : t;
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
 * over `staleMs`, when it started over 24 h ago, or when its meta says finished. Quick 63 (#197): an agent stopped by
 * TaskStop gets no SubagentStop, so with no transcript found its task output file, else its last registry event, idle
 * over `staleMs` is gone too (activityOf).
 */
function agentGone(s, reg, id, a, nowMs, staleMs) {
  const started = Date.parse(a.started_at);
  if (Number.isFinite(started) && nowMs - started > AGENT_MAX_MS) return true;
  if (finished(s, reg, id)) return true;
  const last = activityOf(s, reg, id, a);
  return last !== null && nowMs - last > staleMs;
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
 * TRD 98-02 (P-47): the admissions a session made in the last 120 s, from its registry: live reservations (at most
 * 120 s old) plus agents not gone whose `started_at` is at most 120 s old. A reservation lasts only until its
 * SubagentStart replaces it with the agent, so a used reservation counts once, as the started agent.
 */
function recentIn(s, reg, nowMs, staleMs) {
  let n = reg.pending.filter((p) => p && pendingLive(p, nowMs)).length;
  for (const [id, a] of Object.entries(reg.agents)) {
    if (agentGone(s, reg, id, a || {}, nowMs, staleMs)) continue;
    const started = Date.parse(a && a.started_at);
    if (Number.isFinite(started) && nowMs - started <= RECENT_MS) n++;
  }
  return n;
}

/**
 * TRD 96-03 (RES-33), TRD 98-02 (RES-40, RES-41, RES-43): admission by backpressure. Under the owned machine lock
 * (`agents/machine.lock`), then the session lock: this session's own count after its pruning, plus every other live
 * session's (read only). First match:
 *   own === 0                                   -> allow   why 'first' (every session keeps at least 1)
 *   ceiling !== null && own >= ceiling          -> refuse  why 'ceiling' (override agents_per_session, else config)
 *   machineCeiling !== null && machine >= it    -> refuse  why 'machine_ceiling' (override agents_total)
 *   burstCap && recent >= burstCap              -> refuse  why 'burst' (admissions in the last 120 s, every session)
 *   !backpressure.clear                         -> refuse  why 'backpressure' (the signals, evaluated before the lock)
 *   otherwise                                   -> allow   why 'room', one reservation
 * A LockTimeout on the machine lock propagates (the gate admits without the count, skipping every rule here). Lock
 * order is always machine lock, then session lock; track-agents takes only the session lock.
 */
function admitMachine(o) {
  const s = seams(o);
  const staleMs = staleMsOf(o);
  const ceiling = Number.isInteger(o.ceiling) && o.ceiling >= 1 ? o.ceiling : null;
  const machineCeiling = Number.isInteger(o.machineCeiling) && o.machineCeiling >= 1 ? o.machineCeiling : null;
  const burstCap = Number.isInteger(o.burstCap) && o.burstCap >= 1 ? o.burstCap : null;
  const bp = o.backpressure || {};
  const out = {
    allowed: false,
    count: 0,
    machine: 0,
    sessions: 0,
    recent: 0,
    burstCap,
    ceiling,
    machineCeiling,
    why: null,
    failed: Array.isArray(bp.failed) ? bp.failed.slice() : [],
    agents: [],
    pending: 0,
  };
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
      // Quick 63 (#197): this call's own reservation (another gate instance's, for the same tool_use_id) never counts.
      const { rest } = splitOwn(reg.pending, o.toolUseId);
      out.agents = Object.entries(reg.agents).map(([id, a]) => ({ id, type: a.type, started_at: a.started_at }));
      out.pending = rest.length;
      const own = out.agents.length + out.pending;
      const others = machineCount({
        paths: s.paths,
        fs: s.fs,
        now: s.now,
        isAlive: o.isAlive,
        staleMinutes: o.staleMinutes,
        skipSession: o.sessionId,
        withRecent: true,
      });
      out.count = own;
      out.machine = own + others.total;
      out.sessions = others.sessions.length + (own > 0 ? 1 : 0);
      out.recent = recentIn(s, { ...reg, pending: rest }, nowMs, staleMs) + others.recent_total;
      if (own === 0) out.why = 'first';
      else if (ceiling !== null && own >= ceiling) out.why = 'ceiling';
      else if (machineCeiling !== null && out.machine >= machineCeiling) out.why = 'machine_ceiling';
      else if (burstCap !== null && out.recent >= burstCap) out.why = 'burst';
      else if (bp.clear !== true) out.why = 'backpressure';
      else out.why = 'room';
      out.allowed = out.why === 'first' || out.why === 'room';
      if (out.allowed) {
        noteTranscript(reg, o.transcriptPath);
        if (Number.isInteger(o.claudePid) && o.claudePid > 1) reg.claude_pid = o.claudePid;
        reserveIn(reg, o.toolUseId, nowMs);
      } else {
        // Quick 63 (#197): a refused call keeps no reservation, not even one another gate instance wrote for it.
        reg.pending = rest;
      }
    });
  } finally {
    held.release();
  }
  return out;
}

/**
 * The gate's check and reservation under one lock. With a `backpressure` object (TRD 98-02: any usable capacity
 * reading) the backpressure rule runs (admitMachine); without one, the per-session fixed fallback: prune, count, and
 * reserve when the count is below `limit`.
 * @returns {{allowed: boolean, count: number, agents, pending}}
 */
function admit(o) {
  if (o.backpressure && typeof o.backpressure === 'object') return admitMachine(o);
  const s = seams(o);
  const staleMs = staleMsOf(o);
  const out = { allowed: false, count: 0, agents: [], pending: 0 };
  update(o, (reg) => {
    const nowMs = s.now();
    for (const [id, a] of Object.entries(reg.agents)) {
      if (agentGone(s, reg, id, a, nowMs, staleMs)) delete reg.agents[id];
    }
    reg.pending = reg.pending.filter((p) => pendingLive(p, nowMs));
    // Quick 63 (#197): as admitMachine, this call's own reservation never counts against it.
    const { rest } = splitOwn(reg.pending, o.toolUseId);
    out.agents = Object.entries(reg.agents).map(([id, a]) => ({ id, type: a.type, started_at: a.started_at }));
    out.pending = rest.length;
    out.count = out.agents.length + out.pending;
    if (out.count < o.limit) {
      out.allowed = true;
      noteTranscript(reg, o.transcriptPath);
      reserveIn(reg, o.toolUseId, nowMs);
    } else {
      reg.pending = rest; // quick 63 (#197): a refused call keeps no reservation
    }
  });
  return out;
}

/**
 * TRD 96-03 (RES-33): the agents and reservations running on the whole machine, from every session's registry.
 * Read only: the liveness rule is applied in memory and no other session's file is ever written. A registry whose
 * recorded Claude pid is gone counts 0 (`dead`, P-37); one with no `claude_pid` (written before 96-02) counts as
 * live; an unparsable one is skipped and named in `unreadable`; a stray `*.json` that is not a registry is ignored.
 * TRD 98-02: with `withRecent: true` the result also has `recent_total`, the admissions of those live sessions in the
 * last 120 s (recentIn: live reservations plus agents started at most 120 s ago); without it the shape is unchanged.
 * @returns {{total, by_session: {<id>: n}, sessions: string[], dead: string[], unreadable: string[], recent_total?}}
 */
function machineCount(o = {}) {
  if (!o.paths) throw new Error('machineCount: paths is required');
  const s = seams(o);
  const alive = o.isAlive || defaultIsAlive;
  const staleMs = staleMsOf(o);
  const nowMs = s.now();
  const out = { total: 0, by_session: {}, sessions: [], dead: [], unreadable: [] };
  if (o.withRecent) out.recent_total = 0;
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
    if (o.withRecent) out.recent_total += recentIn(s, reg, nowMs, staleMs);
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
