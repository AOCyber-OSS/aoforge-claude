'use strict';

/**
 * The machine-wide agent refusal, end to end (TRD 95-08, RES-26, RES-27; rewritten by TRD 96-04, RES-34, RES-37).
 * The real gate-agents.js and track-agents.js processes run in the order Claude Code runs them (PreToolUse(Agent),
 * then SubagentStart, ..., SubagentStop or Stop), with agents_total derived by the real capacity rule
 * (capacity.runCheck) on a fake machine in a temp home. Every registry entry comes from a spawned hook, except the one
 * dead session's registry in case 19, which is written with fx.writeAgentRegistry because a spawned hook cannot carry
 * a dead Claude pid. The spawned hooks get HOME = the temp home and no CLAUDE_PID; nothing reads or writes the real
 * home.
 *
 * Named changes from 95-08 (one per session, from a state table): case 1 is now the tight machine's 3 machine-wide
 * across two sessions; case 4's override agents_per_session is a per-session ceiling; case 5 now says B's agents count
 * toward the machine total but never as A's own; case 7 (busy) is agents_total 0 with every session's first allowed.
 * Cases 2, 3, 6, 8 and 9 keep their meaning on the tight machine.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const hp = require('./__fixtures__/resource-hook-fixtures.js');
const capacity = require('../aoforge/bin/lib/resources/capacity.cjs');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');

const GATE = path.join(__dirname, 'gate-agents.js');
const TRACK = path.join(__dirname, 'track-agents.js');
const DENY_PREFIX = '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",';
const C = fx.SESSION_C.id;

/** HH:MM in local time, as gate-agents.js formats a capacity check's time. */
function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A temp home whose capacity check comes from the real rule on `scenario` (the tight machine: agents_total 3). */
function machine(t, scenario = hp.tightMachineScenario()) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const record = hp.capacityFromScenario(h.home, scenario);
  const projects = path.join(h.home, '.claude', 'projects', '-tmp-wt');
  return { h, record, projects, paths: resourcePaths({ home: h.home }) };
}

/** One Claude session in `m`: its transcript layout (fresh agent transcripts for `ids`) and its hook calls. */
function session(m, sessionId, ids) {
  const transcriptPath = hp.writeTranscriptLayout(m.projects, sessionId, ids.map((id) => ({ id })));
  let calls = 0;
  const home = m.h.home;
  const s = {
    id: sessionId,
    registryFile: path.join(m.paths.agentsDir, `${sessionId}.json`),
    gate: ({ env = {}, agentId } = {}) =>
      hp.runHookProcess(GATE, hp.agentPayload({ sessionId, transcriptPath, toolUseId: `toolu_${sessionId.slice(0, 8)}_${++calls}`, agentId }), { home, env }),
    start: (agentId) => hp.runHookProcess(TRACK, hp.subagentStartPayload({ sessionId, agentId, transcriptPath }), { home }),
    stop: (agentId) => hp.runHookProcess(TRACK, hp.subagentStopPayload({ sessionId, agentId, transcriptPath }), { home }),
    stopHook: (backgroundTasks) => hp.runHookProcess(TRACK, hp.stopPayload({ sessionId, transcriptPath, backgroundTasks }), { home }),
    registry: () => JSON.parse(fs.readFileSync(s.registryFile, 'utf-8')),
    /** Launch one agent as Claude Code does: the gate allows the Agent call, then SubagentStart. */
    launch: (agentId) => {
      const g = s.gate();
      assertAllowed(g, `${agentId}: the Agent call`);
      const st = s.start(agentId);
      assert.equal(st.status, 0, st.stderr);
      assert.equal(st.stdout, '', 'track-agents is silent');
    },
  };
  return s;
}

function assertAllowed(r, what) {
  assert.equal(r.status, 0, `${what}: exit 0 (${r.stderr})`);
  assert.equal(r.stdout, '', `${what}: allowed silently, got ${r.stdout}`);
}

/** The deny's exact shape; returns its reason. */
function assertDenied(r, what) {
  assert.equal(r.status, 0, `${what}: a deny still exits 0 (${r.stderr})`);
  assert.ok(r.stdout.startsWith(DENY_PREFIX), `${what}: a PreToolUse deny on stdout, got ${r.stdout}`);
  assert.deepEqual(Object.keys(r.json), ['hookSpecificOutput']);
  assert.deepEqual(Object.keys(r.json.hookSpecificOutput), ['hookEventName', 'permissionDecision', 'permissionDecisionReason']);
  return r.json.hookSpecificOutput.permissionDecisionReason;
}

/** `capacity check at HH:MM: <state>, <the agents_total reason>`, built from the record as gate-agents.js prints it. */
function capacityText(record) {
  const why = record.reasons.find((x) => x.startsWith('agents_total'));
  return `capacity check at ${hhmm(Date.parse(record.checked_at))}: ${record.state}, ${why}`;
}

test('98-02 F4. loaded and critical machines, live waiters for spawned hooks, and the spawned-hook env', (t) => {
  const loaded = machine(t, hp.loadedMachineScenario());
  assert.deepEqual([loaded.record.reading.cpu.load1, loaded.record.reading.cpu.count], [12.4, 10]);
  assert.equal(loaded.record.reading.memory.pressure, 'normal');
  const critical = machine(t, hp.criticalMachineScenario());
  assert.equal(critical.record.reading.memory.pressure, 'critical');
  assert.equal(critical.record.reading.cpu.load1, 12.4);
  const files = hp.liveWaiters(loaded.h.stateDir, 'heavy', fx.SESSION_B.id, 2);
  assert.deepEqual(files, [process.pid, process.ppid].map((pid) => path.join(loaded.h.stateDir, 'queue', 'heavy', `${pid}.json`)));
  for (const f of files) {
    const w = JSON.parse(fs.readFileSync(f, 'utf-8'));
    assert.equal(w.session_id, fx.SESSION_B.id);
    assert.doesNotThrow(() => process.kill(w.pid, 0), `pid ${w.pid} is alive`);
  }
  assert.deepEqual(hp.liveWaiters(loaded.h.stateDir, 'light', fx.SESSION_A.id, 1), [path.join(loaded.h.stateDir, 'queue', 'light', `${process.pid}.json`)]);
  assert.deepEqual(hp.HOOK_ENV, { AOFORGE_RESOURCES_NO_REFRESH: '1' });
  assert.ok(Object.isFrozen(hp.HOOK_ENV));
});

test('95-08 1 / 96-04 13. tight machine: agents_total 3; A launches 2 and B 1; A\'s next call is denied with the machine count, the limit and the reason', (t) => {
  const m = machine(t);
  assert.equal(m.record.state, 'idle', m.record.reasons.join('\n'));
  assert.equal(m.record.limits.agents_total, 3);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  a.launch('a1');
  a.launch('a2');
  b.launch('b1');
  const reason = assertDenied(a.gate(), 'A at machine 3 of 3');
  const expected =
    'the machine already runs 3 subagent(s) across 2 session(s), 2 of them in this session; the machine limit is 3 ' +
    `(capacity check at ${hhmm(Date.parse(m.record.checked_at))}: idle, agents_total 3: free 3.2 GiB`;
  assert.ok(reason.includes(expected), reason);
  assert.ok(reason.includes(`(${capacityText(m.record)}). Every session keeps at least 1.`), reason);
  assert.deepEqual(Object.keys(a.registry().agents).sort(), ['a1', 'a2']);
  assert.deepEqual(a.registry().pending, [], 'a denied call reserves nothing');
});

test('96-04 14. session C, with none running, is allowed its first at 3 of 3 (machine 4); its second is denied', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  const c = session(m, C, ['c1', 'c2']);
  a.launch('a1');
  a.launch('a2');
  b.launch('b1');
  c.launch('c1');
  const reason = assertDenied(c.gate(), 'C at machine 4 of 3');
  assert.ok(reason.includes('the machine already runs 4 subagent(s) across 3 session(s), 1 of them in this session; the machine limit is 3 '), reason);
});

test('95-08 2 / 96-04 15. after a SubagentStop of A\'s and C stopping too, the next call by A is allowed (machine back under 3)', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  const c = session(m, C, ['c1']);
  a.launch('a1');
  a.launch('a2');
  b.launch('b1');
  c.launch('c1');
  assertDenied(a.gate(), 'A at machine 4 of 3');
  assert.equal(a.stop('a1').status, 0);
  assertDenied(a.gate(), 'A at machine 3 of 3 after one stop');
  assert.equal(c.stop('c1').status, 0);
  assertAllowed(a.gate(), 'A at machine 2 of 3');
});

test('95-08 3 / 96-04 16. two Agent calls in one message from A at machine 2 of 3: the first is allowed and its reservation counts, the second is denied', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  a.launch('a1');
  b.launch('b1');
  assertAllowed(a.gate(), 'the first call of the message');
  const reason = assertDenied(a.gate(), 'the second call, before any SubagentStart');
  assert.ok(reason.includes('the machine already runs 3 subagent(s) across 2 session(s), 2 of them in this session'), reason);
  assert.equal(a.registry().pending.length, 1);
});

test('95-08 4 / 96-04 17. an override agents_per_session=1 set by B is a per-session ceiling: A at 1 is denied naming B; B at 0 is allowed its first', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  a.launch('a1');
  const o = capacity.writeOverride({ home: m.h.home, env: {} }, { values: { agents_per_session: 1 }, hours: 4, set_by: fx.SESSION_B.id, reason: 'B load test' });
  const reason = assertDenied(a.gate(), 'A under B\'s override');
  assert.ok(
    reason.includes(`this session already runs 1 subagent(s); the per-session ceiling is 1 (override by ${fx.SESSION_B.id} until ${hhmm(Date.parse(o.expires_at))}: B load test)`),
    reason,
  );
  assert.equal(fs.existsSync(b.registryFile), false, 'the setter B has no registry yet: only A was refused');
  assertAllowed(b.gate(), 'B\'s first under its own override');
});

test('95-08 7 / 96-04 18. busy machine (a counted warn): agents_total 0; A\'s and B\'s first calls are allowed, each second is denied with the machine limit 0', (t) => {
  const m = machine(t, hp.busyMachineScenario());
  assert.equal(m.record.state, 'busy');
  assert.equal(m.record.limits.agents_total, 0);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2']);
  const b = session(m, fx.SESSION_B.id, ['b1', 'b2']);
  a.launch('a1');
  b.launch('b1');
  const ra = assertDenied(a.gate(), 'A\'s second');
  const rb = assertDenied(b.gate(), 'B\'s second');
  for (const r of [ra, rb]) {
    assert.ok(r.includes('1 of them in this session; the machine limit is 0 '), r);
    assert.ok(r.includes(`(${capacityText(m.record)}). Every session keeps at least 1.`), r);
  }
});

test('96-04 19. a dead session\'s 3 agents (claude_pid gone) never count: on the tight machine A still launches 3', (t) => {
  const m = machine(t);
  const now = new Date().toISOString();
  const deadAgents = {};
  for (const id of ['c1', 'c2', 'c3']) deadAgents[id] = { type: 'general-purpose', started_at: now, last_event_at: now };
  // Written directly: a spawned hook cannot carry a dead Claude pid (the hooks get no CLAUDE_PID).
  fx.writeAgentRegistry(m.h.stateDir, fx.agentRegistry({ sessionId: C, agents: deadAgents, claude_pid: fx.deadPid() }));
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3', 'a4']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  const reason = assertDenied(a.gate(), 'A at machine 3 of 3');
  assert.ok(reason.includes('the machine already runs 3 subagent(s) across 1 session(s), 3 of them in this session'), reason);
});

test('95-08 5, 6, 8, 9 / 96-04 20. isolation and escapes: B\'s registry is untouched by A\'s hooks; a subagent\'s own call, the escapes and a Stop trim', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3', 'a4']);
  const b = session(m, fx.SESSION_B.id, ['b1']);
  b.launch('b1');
  const bBefore = fs.readFileSync(b.registryFile, 'utf-8');
  a.launch('a1');
  a.launch('a2');
  // 95-08 5: B's agent counts toward the machine total, never as A's own.
  const reason = assertDenied(a.gate(), 'A at machine 3 of 3');
  assert.ok(reason.includes('across 2 session(s), 2 of them in this session'), reason);
  // 95-08 6: a subagent's own Agent call is never gated and writes nothing.
  const aBefore = fs.readFileSync(a.registryFile, 'utf-8');
  assertAllowed(a.gate({ agentId: 'a1' }), 'a1\'s own Agent call');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), aBefore);
  // 95-08 9: the escapes allow and write nothing.
  assertAllowed(a.gate({ env: { AOFORGE_SKIP_AGENT_GATE: '1' } }), 'with AOFORGE_SKIP_AGENT_GATE=1');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), aBefore);
  fs.mkdirSync(path.dirname(m.paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(m.paths.globalConfigFile, JSON.stringify({ resources: { enabled: false } }));
  assertAllowed(a.gate(), 'with resources.enabled false');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), aBefore);
  fs.writeFileSync(m.paths.globalConfigFile, JSON.stringify({ resources: { enabled: true } }));
  // 95-08 8: a Stop listing one running subagent trims A's registry, and the next call is allowed (machine 2 of 3).
  const st = a.stopHook([{ id: 'a2', type: 'subagent', status: 'running', agent_type: 'general-purpose' }]);
  assert.equal(st.status, 0, st.stderr);
  assert.deepEqual(Object.keys(a.registry().agents), ['a2']);
  assertAllowed(a.gate(), 'after the Stop trim');
  assert.equal(fs.readFileSync(b.registryFile, 'utf-8'), bBefore, 'A\'s gate and tracker calls never wrote B\'s registry');
});
