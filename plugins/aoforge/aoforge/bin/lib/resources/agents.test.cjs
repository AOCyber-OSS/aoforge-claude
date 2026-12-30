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

// ─── TRD 96-03: admission against the machine total (cases 5-8) ───

const D = 'dddddddd-0000-4000-8000-00000000000d';

function machineAdmit(s, sessionId, more = {}) {
  return agents.admit({ ...s.base, now: () => NOW96, sessionId, toolUseId: `toolu_${sessionId.slice(0, 1)}`, staleMinutes: 180, ...more });
}

const lockLeft = (s) => fs.readdirSync(s.paths.agentsDir).filter((n) => n.startsWith('machine.lock'));

test('96-03 5. machine rule, limit 6 with 6 running: A (2 running) is denied for the machine; a session with none is allowed first; the count is then 7', (t) => {
  const s = threeSessions(t);
  const a = machineAdmit(s, A, { machineLimit: 6 });
  assert.deepEqual(
    { allowed: a.allowed, why: a.why, count: a.count, machine: a.machine, sessions: a.sessions, machineLimit: a.machineLimit, ceiling: a.ceiling },
    { allowed: false, why: 'machine', count: 2, machine: 6, sessions: 2, machineLimit: 6, ceiling: null },
  );
  const d = machineAdmit(s, D, { machineLimit: 6 });
  assert.deepEqual([d.allowed, d.why, d.count, d.machine], [true, 'first', 0, 6]);
  assert.equal(s.count().total, 7);
  assert.deepEqual(lockLeft(s), [], 'the machine lock is released');
});

test('96-03 6. room: limit 8, A at 2 is allowed and its reservation carries claude_pid; B\'s file is untouched; B then sees the machine at 7', (t) => {
  const s = threeSessions(t);
  const bBefore = fs.readFileSync(s.files[B], 'utf-8');
  const a = machineAdmit(s, A, { machineLimit: 8, claudePid: fx.SESSION_A.claudePid });
  assert.deepEqual([a.allowed, a.why, a.count, a.machine], [true, 'room', 2, 6]);
  const regA = s.read(A);
  assert.equal(regA.pending.length, 1);
  assert.equal(regA.claude_pid, fx.SESSION_A.claudePid);
  assert.equal(fs.readFileSync(s.files[B], 'utf-8'), bBefore);
  const b = machineAdmit(s, B, { machineLimit: 8 });
  assert.deepEqual([b.allowed, b.why, b.count, b.machine], [true, 'room', 4, 7]);
  assert.deepEqual(lockLeft(s), []);
});

test('96-03 7. ceiling: an override agents_per_session=2 as ceiling 2 with limit 20 denies A at 2 (why ceiling) and allows A at 1', (t) => {
  const s = threeSessions(t);
  const at2 = machineAdmit(s, A, { machineLimit: 20, ceiling: 2 });
  assert.deepEqual([at2.allowed, at2.why, at2.ceiling], [false, 'ceiling', 2]);
  const reg = s.read(A);
  delete reg.agents[Object.keys(reg.agents)[0]];
  fx.writeAgentRegistry(s.h.stateDir, reg);
  const at1 = machineAdmit(s, A, { machineLimit: 20, ceiling: 2 });
  assert.deepEqual([at1.allowed, at1.why, at1.count], [true, 'room', 1]);
});

test('96-03 8. edge: machine limit 0 lets every session\'s first Agent call through and denies its second', (t) => {
  const s = setup(t);
  for (const sid of [A, B, D]) {
    const first = machineAdmit(s, sid, { machineLimit: 0 });
    assert.deepEqual([first.allowed, first.why], [true, 'first'], sid);
    const second = machineAdmit(s, sid, { machineLimit: 0 });
    assert.deepEqual([second.allowed, second.why, second.count], [false, 'machine', 1], sid);
  }
});
