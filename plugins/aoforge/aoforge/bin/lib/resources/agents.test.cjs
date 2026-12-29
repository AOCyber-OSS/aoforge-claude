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
