'use strict';

/**
 * The per-session subagent registry (TRD 93-06, cases 1-8). Fake homes and fake transcript dirs only: the real
 * ~/.claude/projects is never read.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { writeTranscriptLayout } = require('../../../../hooks/__fixtures__/resource-hook-fixtures.js');
const { resourcePaths } = require('./paths.cjs');
const agents = require('./agents.cjs');

const A = fx.SESSION_A.id;
const B = fx.SESSION_B.id;

function setup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const base = { paths, fs, sleepSync: () => {} };
  const file = (sid) => path.join(paths.agentsDir, `${sid}.json`);
  const read = (sid) => JSON.parse(fs.readFileSync(file(sid), 'utf-8'));
  return { h, paths, base, file, read, projects: path.join(h.home, 'projects') };
}

test('1. onStart adds the agent and consumes the oldest reservation; a second onStart for it is a no-op', (t) => {
  const { base, read, projects } = setup(t);
  const main = writeTranscriptLayout(projects, A, []);
  agents.reserve({ ...base, sessionId: A, toolUseId: 't1', transcriptPath: main });
  agents.reserve({ ...base, sessionId: A, toolUseId: 't2' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', transcriptPath: main });
  let reg = read(A);
  assert.equal(reg.schema, 1);
  assert.equal(reg.session_id, A);
  assert.equal(reg.transcript_dir, path.dirname(main));
  assert.deepEqual(Object.keys(reg.agents), ['a1']);
  assert.equal(reg.agents.a1.type, 'general-purpose');
  assert.deepEqual(reg.pending.map((p) => p.tool_use_id), ['t2']);
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', transcriptPath: main });
  reg = read(A);
  assert.deepEqual(Object.keys(reg.agents), ['a1']);
  assert.deepEqual(reg.pending.map((p) => p.tool_use_id), ['t2'], 'a resumed agent consumes nothing');
  assert.equal(agents.liveCount({ ...base, sessionId: A }).count, 2);
});

test('2. onStop removes the agent; an unknown id or an internal agent (empty type) changes nothing', (t) => {
  const { base, file, read } = setup(t);
  agents.onStop({ ...base, sessionId: A, agentId: 'zz' });
  assert.equal(fs.existsSync(file(A)), false, 'no registry is created by a stop');
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a2', agentType: 'general-purpose' });
  agents.onStop({ ...base, sessionId: A, agentId: 'a1' });
  assert.deepEqual(Object.keys(read(A).agents), ['a2']);
  const before = fs.readFileSync(file(A), 'utf-8');
  agents.onStop({ ...base, sessionId: A, agentId: 'zz' });
  agents.onStart({ ...base, sessionId: A, agentId: 'internal1', agentType: '' });
  agents.onStop({ ...base, sessionId: A, agentId: 'internal1' });
  assert.equal(fs.readFileSync(file(A), 'utf-8'), before);
});

test('3. onPostAgent: completed removes; async_launched for an unseen id adds it in place of its reservation', (t) => {
  const { base, read } = setup(t);
  agents.reserve({ ...base, sessionId: A, toolUseId: 't1' });
  agents.onPostAgent({ ...base, sessionId: A, status: 'async_launched', agentId: 'a9' });
  let reg = read(A);
  assert.deepEqual(Object.keys(reg.agents), ['a9']);
  assert.deepEqual(reg.pending, []);
  agents.onPostAgent({ ...base, sessionId: A, status: 'async_launched', agentId: 'a9' });
  assert.deepEqual(Object.keys(read(A).agents), ['a9']);
  agents.onPostAgent({ ...base, sessionId: A, status: 'completed', agentId: 'a9' });
  reg = read(A);
  assert.deepEqual(reg.agents, {});
  assert.equal(agents.liveCount({ ...base, sessionId: A }).count, 0);
});

test('4. liveCount prunes a transcript idle 200 min, a finished meta and an agent started over 24 h ago', (t) => {
  const { base, read, projects } = setup(t);
  const main = writeTranscriptLayout(projects, A, [
    { id: 'old', mtimeMsAgo: 200 * 60000 },
    { id: 'new', mtimeMsAgo: 5 * 60000 },
    { id: 'done', mtimeMsAgo: 1000, finished: true },
  ]);
  for (const id of ['old', 'new', 'done']) agents.onStart({ ...base, sessionId: A, agentId: id, agentType: 'general-purpose', transcriptPath: main });
  agents.onStart({ ...base, now: () => Date.now() - 25 * 3600000, sessionId: A, agentId: 'ancient', agentType: 'general-purpose' });
  const r = agents.liveCount({ ...base, sessionId: A, staleMinutes: 180 });
  assert.equal(r.count, 1);
  assert.deepEqual(r.agents.map((x) => x.id), ['new']);
  assert.equal(r.pending, 0);
  assert.deepEqual(Object.keys(read(A).agents), ['new'], 'the prune is saved');
});

test('5. liveCount counts reservations younger than 120 s and drops older ones', (t) => {
  const { base, read } = setup(t);
  const now = Date.now();
  agents.reserve({ ...base, now: () => now - 130000, sessionId: A, toolUseId: 'old' });
  agents.reserve({ ...base, now: () => now - 10000, sessionId: A, toolUseId: 'young' });
  const r = agents.liveCount({ ...base, now: () => now, sessionId: A });
  assert.equal(r.count, 1);
  assert.equal(r.pending, 1);
  assert.deepEqual(read(A).pending.map((p) => p.tool_use_id), ['young']);
});

test('6. reconcile trims to the running subagent tasks by least recent activity; absent tasks change nothing', (t) => {
  const { base, file, read, projects } = setup(t);
  const main = writeTranscriptLayout(projects, A, [
    { id: 'a1', mtimeMsAgo: 30 * 60000 },
    { id: 'a2', mtimeMsAgo: 60000 },
  ]);
  agents.onStart({ ...base, sessionId: A, agentId: 'a2', agentType: 'general-purpose', transcriptPath: main });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', transcriptPath: main });
  agents.reserve({ ...base, sessionId: A, toolUseId: 't1' });
  const before = fs.readFileSync(file(A), 'utf-8');
  agents.reconcile({ ...base, sessionId: A, backgroundTasks: undefined });
  assert.equal(fs.readFileSync(file(A), 'utf-8'), before, 'no task registry: no reconciliation');
  agents.reconcile({
    ...base,
    sessionId: A,
    backgroundTasks: [
      { id: 'x', type: 'subagent', status: 'running', agent_type: 'general-purpose' },
      { id: 's', type: 'shell', status: 'running', command: 'go test ./...' },
      { id: 'y', type: 'subagent', status: 'completed', agent_type: 'general-purpose' },
    ],
  });
  const reg = read(A);
  assert.deepEqual(Object.keys(reg.agents), ['a2'], 'a1 (idle 30 min) is dropped, a2 kept');
  assert.deepEqual(reg.pending, []);
  agents.reconcile({ ...base, sessionId: A, backgroundTasks: [] });
  assert.deepEqual(read(A).agents, {});
});

test('7. isolation: session B\'s agents live in B\'s file; A counts none of them and A\'s writes never touch it', (t) => {
  const { base, file, paths } = setup(t);
  for (const id of ['b1', 'b2', 'b3']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose' });
  const bBefore = fs.readFileSync(file(B), 'utf-8');
  const bStat = fs.statSync(file(B)).mtimeMs;
  assert.equal(agents.liveCount({ ...base, sessionId: A }).count, 0);
  agents.reserve({ ...base, sessionId: A, toolUseId: 't1' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  agents.onStop({ ...base, sessionId: A, agentId: 'b1' });
  agents.reconcile({ ...base, sessionId: A, backgroundTasks: [] });
  assert.equal(fs.readFileSync(file(B), 'utf-8'), bBefore);
  assert.equal(fs.statSync(file(B)).mtimeMs, bStat);
  // TRD 96-03 (named change): machineCount reads B's file for the machine total and leaves it byte-identical.
  assert.equal(agents.machineCount({ paths, fs }).by_session[B], 3);
  assert.equal(fs.readFileSync(file(B), 'utf-8'), bBefore);
  assert.equal(agents.liveCount({ ...base, sessionId: B }).count, 3);
  assert.throws(() => agents.liveCount({ ...base, sessionId: '../escape' }), /session id/);
  assert.deepEqual(fs.readdirSync(paths.agentsDir).filter((n) => n.endsWith('.json')).sort(), [`${A}.json`, `${B}.json`].sort());
});

test('8. lock: a lock older than 5 s is removed and the write goes ahead; a fresh lock makes the call give up cleanly', (t) => {
  const { base, file, read, paths } = setup(t);
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const lock = path.join(paths.agentsDir, `${A}.lock`);
  fs.mkdirSync(lock);
  const old = new Date(Date.now() - 6000);
  fs.utimesSync(lock, old, old);
  agents.onStart({ ...base, sessionId: A, agentId: 'a2', agentType: 'general-purpose' });
  assert.deepEqual(Object.keys(read(A).agents).sort(), ['a1', 'a2']);
  assert.equal(fs.existsSync(lock), false, 'the lock is released after the write');

  fs.mkdirSync(lock);
  const before = fs.readFileSync(file(A), 'utf-8');
  let slept = 0;
  assert.throws(
    () => agents.onStart({ ...base, sleepSync: (ms) => { slept += ms; }, sessionId: A, agentId: 'a3', agentType: 'general-purpose' }),
    /registry is locked/,
  );
  assert.ok(slept >= 500, `waited ${slept} ms before giving up`);
  assert.equal(fs.readFileSync(file(A), 'utf-8'), before);
  assert.ok(fs.existsSync(lock), 'a live lock is never removed by a waiter');
  fs.rmdirSync(lock);
});

// ─── TRD 96-02: the session's memory base and its Claude pid (cases 9-10) ───

const MIB = 1048576;
const sampleOf = (mib, at = '2026-12-28T12:30:00.000Z') => ({ tree_rss_bytes: mib * MIB, at });

test('96-02 9. the first agent of a registry holding only a reservation sets rss_base and claude_pid; later starts keep that base', (t) => {
  const { base, read } = setup(t);
  agents.reserve({ ...base, sessionId: A, toolUseId: 't1' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid, sample: sampleOf(500) });
  let reg = read(A);
  assert.deepEqual(reg.rss_base, { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' });
  assert.equal(reg.claude_pid, fx.SESSION_A.claudePid);
  agents.onStart({ ...base, sessionId: A, agentId: 'a2', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid, sample: sampleOf(900, '2026-12-28T12:35:00.000Z') });
  reg = read(A);
  assert.deepEqual(reg.rss_base, { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' }, 'a second agent keeps the base');
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid, sample: sampleOf(1200, '2026-12-28T12:36:00.000Z') });
  reg = read(A);
  assert.deepEqual(reg.rss_base, { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' }, 'a resumed agent changes nothing');
  assert.deepEqual(Object.keys(reg.agents).sort(), ['a1', 'a2']);
});

test('96-02 10. onStop of a known agent returns removed, the agents running before it, and the base; an unknown id is false, file untouched', (t) => {
  const { base, file, read } = setup(t);
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid, sample: sampleOf(500) });
  agents.onStart({ ...base, sessionId: A, agentId: 'a2', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid, sample: sampleOf(900) });
  assert.deepEqual(agents.onStop({ ...base, sessionId: A, agentId: 'a1' }), {
    removed: true,
    running: 2,
    rss_base: { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' },
  });
  assert.deepEqual(Object.keys(read(A).agents), ['a2']);
  const before = fs.readFileSync(file(A), 'utf-8');
  assert.equal(agents.onStop({ ...base, sessionId: A, agentId: 'zz' }), false);
  assert.equal(fs.readFileSync(file(A), 'utf-8'), before);
});

// ─── TRD 96-03: the machine-wide count across every session's registry (cases 1-4, 13) ───

const NOW96 = Date.parse('2026-12-28T12:30:00.000Z');
const C = fx.SESSION_C.id;

/** Case 1's machine: A (live pid) 2 agents; B (live pid) 3 agents, 1 reservation, 2 stale; C (dead pid) 4 agents. */
function threeSessions(t) {
  const s = setup(t);
  const deadPid = fx.deadPid();
  const { files } = fx.sessionsWithAgents(
    s.h.stateDir,
    [
      { sessionId: A, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: B, claudePid: fx.SESSION_B.claudePid, agents: 3, pending: 1, stale: 2 },
      { sessionId: C, claudePid: deadPid, agents: 4 },
    ],
    { now: NOW96 },
  );
  const count = (more = {}) => agents.machineCount({ paths: s.paths, fs, now: () => NOW96, ...more });
  return { ...s, files, deadPid, count };
}

test('96-03 1. machineCount sums every live session\'s agents and reservations; a session whose Claude pid is gone counts 0', (t) => {
  const { count } = threeSessions(t);
  assert.deepEqual(count(), { total: 6, by_session: { [A]: 2, [B]: 4 }, sessions: [A, B], dead: [C], unreadable: [] });
});

test('96-03 2. isolation: counting reads B\'s and C\'s files and leaves them byte-identical (B\'s stale agents stay); skipSession A gives 4', (t) => {
  const { count, files } = threeSessions(t);
  const before = [B, C].map((id) => [fs.readFileSync(files[id], 'utf-8'), fs.statSync(files[id]).mtimeMs]);
  count();
  assert.deepEqual([B, C].map((id) => [fs.readFileSync(files[id], 'utf-8'), fs.statSync(files[id]).mtimeMs]), before);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(files[B], 'utf-8')).agents).length, 5, 'only B prunes B');
  assert.equal(count({ skipSession: A }).total, 4);
});

test('96-03 3. edge: no claude_pid counts as live; a 130 s reservation and a finished agent do not count; an empty or missing agents dir is 0', (t) => {
  const s = setup(t);
  const main = writeTranscriptLayout(s.projects, A, [{ id: 'a2', finished: true }]);
  fx.writeAgentRegistry(
    s.h.stateDir,
    fx.agentRegistry({
      sessionId: A,
      transcript_dir: path.dirname(main),
      agents: {
        a1: { type: 'general-purpose', started_at: '2026-12-28T12:25:00.000Z', last_event_at: '2026-12-28T12:25:00.000Z' },
        a2: { type: 'general-purpose', started_at: '2026-12-28T12:25:00.000Z', last_event_at: '2026-12-28T12:25:00.000Z' },
      },
      pending: [{ tool_use_id: 'old', at: '2026-12-28T12:27:50.000Z' }],
    }),
  );
  const count = () => agents.machineCount({ paths: s.paths, fs, now: () => NOW96 });
  assert.deepEqual(count(), { total: 1, by_session: { [A]: 1 }, sessions: [A], dead: [], unreadable: [] });
  fs.rmSync(s.paths.agentsDir, { recursive: true, force: true });
  assert.equal(count().total, 0, 'no agents dir');
  fs.mkdirSync(s.paths.agentsDir);
  assert.equal(count().total, 0, 'an empty agents dir');
  assert.throws(() => agents.machineCount({ fs, now: () => NOW96 }), /paths is required/);
});

test('96-03 4. failure: B\'s file is {bad and is named unreadable; A and C as in case 1; a stray notes.json and an .aside file are ignored', (t) => {
  const { count, files, paths } = threeSessions(t);
  fs.writeFileSync(files[B], '{bad');
  fs.writeFileSync(path.join(paths.agentsDir, 'notes.json'), JSON.stringify({ note: 'not a registry' }));
  fs.writeFileSync(path.join(paths.agentsDir, 'machine.lock.123.ab.aside'), '{}');
  assert.deepEqual(count(), { total: 2, by_session: { [A]: 2 }, sessions: [A], dead: [C], unreadable: [`${B}.json`] });
});

test('96-03 13. liveSessionCount: A\'s and B\'s live session files count, a dead pid and a reused pid do not; no dir is 0; no paths throws', (t) => {
  const s = setup(t);
  const count = () => agents.liveSessionCount({ paths: s.paths, fs });
  assert.equal(count(), 0, 'no sessions dir');
  fx.writeClaudeSession(s.h.home, { pid: fx.SESSION_A.claudePid, sessionId: A });
  fx.writeClaudeSession(s.h.home, { pid: fx.SESSION_B.claudePid, sessionId: B });
  fx.writeClaudeSession(s.h.home, { pid: fx.deadPid(), sessionId: C });
  fx.writeClaudeSession(s.h.home, { pid: 1, sessionId: 'reused', fields: { pid: 2 } });
  assert.equal(count(), 2);
  assert.throws(() => agents.liveSessionCount({ fs }), /liveSessionCount: paths is required/);
});

// ─── TRD 96-03 cases 5-8, moved by TRD 98-02 from machineLimit to machineCeiling and backpressure; 98-02 cases 1-6b ───

const D = 'dddddddd-0000-4000-8000-00000000000d';
const CLEAR = Object.freeze({ clear: true, failed: [] });
const CLOSED = Object.freeze({ clear: false, failed: ['load'] });

/** The backpressure path (TRD 98-02): every signal clear unless `more.backpressure` says otherwise. */
function machineAdmit(s, sessionId, more = {}) {
  return agents.admit({ ...s.base, now: () => NOW96, sessionId, toolUseId: `toolu_${sessionId.slice(0, 1)}`, staleMinutes: 180, backpressure: CLEAR, ...more });
}

const lockLeft = (s) => fs.readdirSync(s.paths.agentsDir).filter((n) => n.startsWith('machine.lock'));

// TRD 98-02 (named change, was the machine rule's limit 6 and why 'machine'): an override agents_total is a machine
// ceiling now; the old memory-derived limit is gone.
test('96-03 5 / 98-02 3. machine ceiling 6 with 6 running: A (2 running) is refused (machine_ceiling); a session with none is allowed first; the count is then 7', (t) => {
  const s = threeSessions(t);
  const a = machineAdmit(s, A, { machineCeiling: 6 });
  assert.deepEqual(
    { allowed: a.allowed, why: a.why, count: a.count, machine: a.machine, sessions: a.sessions, machineCeiling: a.machineCeiling, ceiling: a.ceiling },
    { allowed: false, why: 'machine_ceiling', count: 2, machine: 6, sessions: 2, machineCeiling: 6, ceiling: null },
  );
  assert.equal('machineLimit' in a, false, 'machineLimit is gone');
  const d = machineAdmit(s, D, { machineCeiling: 6 });
  assert.deepEqual([d.allowed, d.why, d.count, d.machine], [true, 'first', 0, 6]);
  assert.equal(s.count().total, 7);
  assert.deepEqual(lockLeft(s), [], 'the machine lock is released');
});

// TRD 98-02 (named change, was the machine rule's limit 8): room while every signal is clear; no number caps it.
test('96-03 6 / 98-02 1. room while clear: A at 2 is allowed and its reservation carries claude_pid; B\'s file is untouched; B then sees the machine at 7; A at 5 is allowed too', (t) => {
  const s = threeSessions(t);
  const bBefore = fs.readFileSync(s.files[B], 'utf-8');
  const a = machineAdmit(s, A, { claudePid: fx.SESSION_A.claudePid });
  assert.deepEqual([a.allowed, a.why, a.count, a.machine], [true, 'room', 2, 6]);
  const regA = s.read(A);
  assert.equal(regA.pending.length, 1);
  assert.equal(regA.claude_pid, fx.SESSION_A.claudePid);
  assert.equal(fs.readFileSync(s.files[B], 'utf-8'), bBefore);
  const b = machineAdmit(s, B);
  assert.deepEqual([b.allowed, b.why, b.count, b.machine], [true, 'room', 4, 7]);
  assert.deepEqual(lockLeft(s), []);

  const five = setup(t);
  fx.sessionsWithAgents(five.h.stateDir, [{ sessionId: A, claudePid: fx.SESSION_A.claudePid, agents: 5 }], { now: NOW96 });
  const r = machineAdmit(five, A, { claudePid: fx.SESSION_A.claudePid });
  assert.deepEqual([r.allowed, r.why, r.count, r.machine, r.recent], [true, 'room', 5, 5, 0], 'agents started 5 min ago are not recent');
  assert.equal(five.read(A).pending.length, 1);
});

// TRD 98-02 (named change, was limit 20 with the ceiling): the per-session ceiling with every signal clear.
test('96-03 7. ceiling: an override agents_per_session=2 as ceiling 2 refuses A at 2 (why ceiling) and allows A at 1', (t) => {
  const s = threeSessions(t);
  const at2 = machineAdmit(s, A, { ceiling: 2 });
  assert.deepEqual([at2.allowed, at2.why, at2.ceiling], [false, 'ceiling', 2]);
  const reg = s.read(A);
  delete reg.agents[Object.keys(reg.agents)[0]];
  fx.writeAgentRegistry(s.h.stateDir, reg);
  const at1 = machineAdmit(s, A, { ceiling: 2 });
  assert.deepEqual([at1.allowed, at1.why, at1.count], [true, 'room', 1]);
});

// TRD 98-02 (named change, was machine limit 0): closed signals let every first through and refuse each second.
test('96-03 8 / 98-02 2. backpressure closed: every session\'s first Agent call is allowed and its second refused, naming the failed signal', (t) => {
  const s = setup(t);
  for (const sid of [A, B, D]) {
    const first = machineAdmit(s, sid, { backpressure: CLOSED });
    assert.deepEqual([first.allowed, first.why], [true, 'first'], sid);
    // Quick 63 (named change, was the same default tool_use_id): a second Agent call has its own id; the same id is the
    // same call (#197).
    const second = machineAdmit(s, sid, { backpressure: CLOSED, toolUseId: `toolu_${sid.slice(0, 1)}2` });
    assert.deepEqual([second.allowed, second.why, second.count, second.failed], [false, 'backpressure', 1, ['load']], sid);
  }
  // Session C with none is allowed its first after A's refusal: the machine count is then 4 (A, B, D, C).
  const two = setup(t);
  agents.onStart({ ...two.base, now: () => NOW96, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const a = machineAdmit(two, A, { backpressure: CLOSED });
  assert.deepEqual([a.allowed, a.why, a.failed], [false, 'backpressure', ['load']]);
  const c = machineAdmit(two, C, { backpressure: CLOSED });
  assert.deepEqual([c.allowed, c.why, c.machine], [true, 'first', 1]);
  assert.equal(agents.machineCount({ paths: two.paths, fs, now: () => NOW96 }).total, 2);
});

/** A registry for `sessionId` whose agents and reservations started `ago` seconds before NOW96. */
function registryAt(s, sessionId, { agentsAgo = [], pendingAgo = [], claudePid = null } = {}) {
  const at = (sec) => new Date(NOW96 - sec * 1000).toISOString();
  const agentsMap = {};
  agentsAgo.forEach((sec, i) => {
    agentsMap[`${sessionId.slice(0, 1)}${i + 1}`] = { type: 'general-purpose', started_at: at(sec), last_event_at: at(sec) };
  });
  const pending = pendingAgo.map((sec, i) => ({ tool_use_id: `toolu_${sessionId.slice(0, 1)}p${i + 1}`, at: at(sec) }));
  return fx.writeAgentRegistry(s.h.stateDir, fx.agentRegistry({ sessionId, agents: agentsMap, pending, claude_pid: claudePid }));
}

test('98-02 4. order: the per-session ceiling before the burst cap before backpressure', (t) => {
  const s = setup(t);
  registryAt(s, A, { agentsAgo: [10, 20] });
  const ceiling = machineAdmit(s, A, { ceiling: 2, burstCap: 2, backpressure: CLOSED });
  assert.deepEqual([ceiling.allowed, ceiling.why, ceiling.recent], [false, 'ceiling', 2]);
  const one = setup(t);
  registryAt(one, A, { agentsAgo: [10] });
  registryAt(one, B, { pendingAgo: [30], claudePid: fx.SESSION_B.claudePid });
  const burst = machineAdmit(one, A, { burstCap: 2, backpressure: CLOSED });
  assert.deepEqual([burst.allowed, burst.why, burst.recent, burst.burstCap], [false, 'burst', 2, 2]);
  const closed = machineAdmit(one, A, { burstCap: 3, backpressure: CLOSED });
  assert.deepEqual([closed.allowed, closed.why, closed.recent], [false, 'backpressure', 2]);
});

test('98-02 5. isolation: B\'s registry is byte-identical after A\'s admits; B counts in machine, never in A\'s count; dead C counts nothing', (t) => {
  const s = threeSessions(t);
  const before = [B, C].map((id) => fs.readFileSync(s.files[id], 'utf-8'));
  const a = machineAdmit(s, A, { backpressure: CLOSED });
  assert.deepEqual([a.allowed, a.why, a.count, a.machine, a.sessions], [false, 'backpressure', 2, 6, 2]);
  const room = machineAdmit(s, A);
  assert.deepEqual([room.allowed, room.count, room.machine], [true, 2, 6]);
  assert.deepEqual([B, C].map((id) => fs.readFileSync(s.files[id], 'utf-8')), before);
  assert.equal(a.recent, 1, 'B\'s reservation 30 s old is recent; dead C\'s agents are not counted at all');
});

test('98-02 6. lock busy: a live holder\'s fresh machine.lock makes admit throw LockTimeout on the backpressure path', (t) => {
  const s = threeSessions(t);
  const lockPath = path.join(s.paths.agentsDir, 'machine.lock');
  const bytes = fx.lockFile(lockPath, { pid: fx.SESSION_B.claudePid, token: 'b0b0b0b0b0b0b0b0', at: new Date(NOW96).toISOString() });
  const regBefore = fs.readFileSync(s.files[A], 'utf-8');
  assert.throws(() => machineAdmit(s, A, { burstCap: 1, backpressure: CLOSED }), (err) => err && err.name === 'LockTimeout');
  assert.equal(fs.readFileSync(lockPath, 'utf-8'), bytes);
  assert.equal(fs.readFileSync(s.files[A], 'utf-8'), regBefore, 'nothing was reserved or pruned');
});

test('98-02 6b. recent admissions: reservations and starts at most 120 s old, every live session, a used reservation counted once', (t) => {
  const s = setup(t);
  const bFile = registryAt(s, B, { agentsAgo: [60], pendingAgo: [30, 30], claudePid: fx.SESSION_B.claudePid });
  registryAt(s, A, { agentsAgo: [10] });
  const bBefore = fs.readFileSync(bFile, 'utf-8');
  const capped = machineAdmit(s, A, { burstCap: 4 });
  assert.deepEqual([capped.allowed, capped.why, capped.recent, capped.burstCap], [false, 'burst', 4, 4]);
  const under = machineAdmit(s, A, { burstCap: 5 });
  assert.deepEqual([under.allowed, under.why, under.recent], [true, 'room', 4]);
  assert.equal(fs.readFileSync(bFile, 'utf-8'), bBefore, 'B\'s file is byte-identical');
  const count = (more) => agents.machineCount({ paths: s.paths, fs, now: () => NOW96, ...more });
  assert.equal(count({ withRecent: true, skipSession: A }).recent_total, 3);
  assert.equal('recent_total' in count({}), false, 'the shape is unchanged without withRecent');

  // The 120 s edge: 121 s old does not count, 120 s old does.
  const edge = setup(t);
  registryAt(edge, B, { agentsAgo: [121, 120], pendingAgo: [121, 120], claudePid: fx.SESSION_B.claudePid });
  assert.equal(agents.machineCount({ paths: edge.paths, fs, now: () => NOW96, withRecent: true }).recent_total, 2);
  // A dead session's 3 fresh reservations count nothing.
  registryAt(edge, C, { pendingAgo: [1, 2, 3], claudePid: fx.deadPid() });
  assert.equal(agents.machineCount({ paths: edge.paths, fs, now: () => NOW96, withRecent: true }).recent_total, 2);

  // reserve then onStart for the same call: the reservation is used by the agent, which counts once.
  const used = setup(t);
  const o = { ...used.base, now: () => NOW96, sessionId: D };
  agents.reserve({ ...o, toolUseId: 'toolu_d1' });
  assert.equal(agents.machineCount({ paths: used.paths, fs, now: () => NOW96, withRecent: true }).recent_total, 1);
  agents.onStart({ ...o, agentId: 'd1', agentType: 'general-purpose' });
  assert.equal(agents.machineCount({ paths: used.paths, fs, now: () => NOW96, withRecent: true }).recent_total, 1);
});

// ─── Quick 63 (12-31, #197): one reservation per tool_use_id; a stopped agent is pruned ───

test('quick 63 2a. the same tool_use_id evaluated twice (two gate instances on one call) admits once and counts once, by backpressure and by the fixed fallback', (t) => {
  const s = setup(t);
  registryAt(s, A, { agentsAgo: [600, 600] });
  const first = machineAdmit(s, A, { toolUseId: 'toolu_same', ceiling: 3 });
  assert.deepEqual([first.allowed, first.why, first.count], [true, 'room', 2]);
  const second = machineAdmit(s, A, { toolUseId: 'toolu_same', ceiling: 3 });
  assert.deepEqual([second.allowed, second.why, second.count, second.recent], [true, 'room', 2, 0], 'its own reservation never counts against it');
  assert.deepEqual(s.read(A).pending.map((p) => p.tool_use_id), ['toolu_same']);
  assert.equal(agents.liveCount({ ...s.base, now: () => NOW96, sessionId: A }).count, 3, 'counted once');

  const fb = setup(t);
  const o = { ...fb.base, now: () => NOW96, sessionId: A, limit: 1, toolUseId: 'toolu_one' };
  assert.deepEqual([agents.admit(o).allowed, agents.admit(o).allowed], [true, true]);
  assert.deepEqual(fb.read(A).pending.map((p) => p.tool_use_id), ['toolu_one']);
  assert.equal(agents.admit({ ...o, toolUseId: 'toolu_two' }).allowed, false, 'another call still counts it');

  // The gate's lock-busy path reserves without a count: the same call twice is still one reservation.
  agents.reserve({ ...o, toolUseId: 'toolu_busy' });
  agents.reserve({ ...o, toolUseId: 'toolu_busy' });
  assert.deepEqual(fb.read(A).pending.map((p) => p.tool_use_id), ['toolu_one', 'toolu_busy']);
});

test('quick 63 2b. a refusal leaves no reservation for its tool_use_id, even one another gate instance wrote for the same call; a retry at once is admitted', (t) => {
  const s = setup(t);
  registryAt(s, A, { agentsAgo: [600, 600] });
  const admitted = machineAdmit(s, A, { toolUseId: 'toolu_x', ceiling: 3 });
  assert.deepEqual([admitted.allowed, s.read(A).pending.map((p) => p.tool_use_id)], [true, ['toolu_x']]);
  const refused = machineAdmit(s, A, { toolUseId: 'toolu_x', ceiling: 3, backpressure: CLOSED });
  assert.deepEqual([refused.allowed, refused.why, refused.count], [false, 'backpressure', 2]);
  assert.deepEqual(s.read(A).pending, [], 'the refused call keeps no reservation');
  const retry = machineAdmit(s, A, { toolUseId: 'toolu_y', ceiling: 3 });
  assert.deepEqual([retry.allowed, retry.why, retry.count], [true, 'room', 2]);
  assert.deepEqual(s.read(A).pending.map((p) => p.tool_use_id), ['toolu_y']);

  const fb = setup(t);
  const o = { ...fb.base, now: () => NOW96, sessionId: A };
  agents.onStart({ ...o, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(agents.admit({ ...o, limit: 2, toolUseId: 'toolu_f' }).allowed, true);
  const no = agents.admit({ ...o, limit: 1, toolUseId: 'toolu_f' });
  assert.deepEqual([no.allowed, no.count, fb.read(A).pending], [false, 1, []]);
  assert.equal(agents.admit({ ...o, limit: 2, toolUseId: 'toolu_g' }).allowed, true, 'the retry is admitted');
});

test('quick 63 2d. a stopped agent with no transcript (TaskStop sends no SubagentStop) is gone once its last event is older than staleMinutes; B\'s are never pruned or counted by A', (t) => {
  const s = setup(t);
  const at = (min) => new Date(NOW96 - min * 60000).toISOString();
  const ag = (min) => ({ type: 'aoforge:planner', started_at: at(min), last_event_at: at(min) });
  fx.writeAgentRegistry(s.h.stateDir, fx.agentRegistry({ sessionId: A, agents: { stopped: ag(200), young: ag(10) } }));
  const bFile = fx.writeAgentRegistry(s.h.stateDir, fx.agentRegistry({ sessionId: B, agents: { bstopped: ag(200), bfresh: ag(10) }, claude_pid: fx.SESSION_B.claudePid }));
  const bBefore = fs.readFileSync(bFile, 'utf-8');
  assert.equal(agents.liveCount({ ...s.base, now: () => NOW96, sessionId: A, staleMinutes: 300 }).count, 2, 'under staleMinutes it still counts');
  const a = machineAdmit(s, A, { toolUseId: 'toolu_a', ceiling: 2 });
  assert.deepEqual([a.allowed, a.why, a.count, a.machine, a.agents.map((x) => x.id)], [true, 'room', 1, 2, ['young']], 'the stopped one no longer holds the ceiling');
  assert.deepEqual(Object.keys(s.read(A).agents), ['young'], 'the prune is saved in A\'s own file');
  assert.equal(fs.readFileSync(bFile, 'utf-8'), bBefore, 'B\'s file is never written by A');
  assert.deepEqual(agents.machineCount({ paths: s.paths, fs, now: () => NOW96, staleMinutes: 180 }).by_session, { [A]: 2, [B]: 1 });
});
