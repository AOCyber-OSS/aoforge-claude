'use strict';

/**
 * The agents-per-session refusal, end to end (TRD 95-08, RES-26, RES-27). The real gate-agents.js and
 * track-agents.js processes run in the order Claude Code runs them (PreToolUse(Agent), then SubagentStart, ...,
 * SubagentStop or Stop), with the limit derived by the real capacity rule (capacity.runCheck) on a fake machine in a
 * temp home. Every registry entry comes from a spawned hook; nothing reads or writes the real home.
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

/** HH:MM in local time, as gate-agents.js formats a capacity check's time. */
function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A temp home whose capacity check comes from the real rule on `scenario`. */
function machine(t, scenario = hp.idleMachineScenario()) {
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

function capacityText(record) {
  const why = record.reasons.find((x) => x.startsWith('agents_per_session'));
  return `capacity check at ${hhmm(Date.parse(record.checked_at))}: ${record.state}, ${why.slice(0, why.indexOf('(') + 1)}`;
}

test('95-08 1. idle machine: agents 3 from the real rule; three Agent calls are allowed, the fourth is denied with the count, the limit and the capacity reason', (t) => {
  const m = machine(t);
  assert.equal(m.record.state, 'idle');
  assert.equal(m.record.limits.agents_per_session, 3);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3', 'a4']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  const reason = assertDenied(a.gate(), 'the fourth Agent call');
  assert.ok(reason.includes('already runs 3 subagent(s)'), reason);
  assert.ok(reason.includes('the limit is 3'), reason);
  const expected = `capacity check at ${hhmm(Date.parse(m.record.checked_at))}: idle, agents_per_session 3: state idle (`;
  assert.equal(capacityText(m.record), expected);
  assert.ok(reason.includes(expected), reason);
  assert.deepEqual(Object.keys(a.registry().agents).sort(), ['a1', 'a2', 'a3']);
  assert.deepEqual(a.registry().pending, [], 'a denied call reserves nothing');
});

test('95-08 2. after a SubagentStop of one agent, the next Agent call is allowed', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3', 'a4']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  assertDenied(a.gate(), 'at the cap');
  const st = a.stop('a2');
  assert.equal(st.status, 0, st.stderr);
  assertAllowed(a.gate(), 'after a2 stopped');
});

test('95-08 3. two Agent calls in one message at 2 of 3: the first is allowed and its reservation counts, the second is denied', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  a.launch('a1');
  a.launch('a2');
  assertAllowed(a.gate(), 'the first call of the message');
  const reason = assertDenied(a.gate(), 'the second call, before any SubagentStart');
  assert.ok(reason.includes('already runs 3 subagent(s)'), reason);
  assert.equal(a.registry().pending.length, 1);
});

test('95-08 4. an override agents_per_session=2 set by session B refuses A at 3 running, naming B as the setter', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  const o = capacity.writeOverride({ home: m.h.home, env: {} }, { values: { agents_per_session: 2 }, hours: 4, set_by: fx.SESSION_B.id, reason: 'B load test' });
  const reason = assertDenied(a.gate(), 'A under B\'s override');
  assert.ok(reason.includes('already runs 3 subagent(s)'), reason);
  assert.ok(reason.includes('the limit is 2'), reason);
  assert.ok(reason.includes(`override by ${fx.SESSION_B.id} until ${hhmm(Date.parse(o.expires_at))}: B load test`), reason);
  assert.equal(fs.existsSync(path.join(m.paths.agentsDir, `${fx.SESSION_B.id}.json`)), false, 'the setter B has no registry: only A was refused');
});

test('95-08 5. isolation: with A at its cap, B is allowed; B\'s three running agents never count against A', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3', 'a4']);
  const b = session(m, fx.SESSION_B.id, ['b1', 'b2', 'b3']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  assertDenied(a.gate(), 'A at its cap');
  for (const id of ['b1', 'b2', 'b3']) b.launch(id);
  assert.equal(a.stop('a1').status, 0);
  assertAllowed(a.gate(), 'A at 2 of 3 with B running 3');
  assert.deepEqual(Object.keys(b.registry().agents).sort(), ['b1', 'b2', 'b3']);
  assert.deepEqual(Object.keys(a.registry().agents).sort(), ['a2', 'a3']);
});

test('95-08 6. a subagent\'s own Agent call at A\'s cap is allowed and writes nothing to A\'s registry', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  const before = fs.readFileSync(a.registryFile, 'utf-8');
  assertAllowed(a.gate({ agentId: 'a1' }), 'a1\'s own Agent call');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), before);
});

test('95-08 7. busy machine (a counted warn under 95-06): agents 1; the second Agent call is denied with the busy reason', (t) => {
  const m = machine(t, hp.busyMachineScenario());
  assert.equal(m.record.state, 'busy');
  assert.equal(m.record.limits.agents_per_session, 1);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2']);
  a.launch('a1');
  const reason = assertDenied(a.gate(), 'the second Agent call');
  assert.ok(reason.includes('already runs 1 subagent(s)'), reason);
  assert.ok(reason.includes('the limit is 1'), reason);
  assert.ok(reason.includes(`capacity check at ${hhmm(Date.parse(m.record.checked_at))}: busy, agents_per_session 1: state busy (`), reason);
});

test('95-08 8. a Stop whose background_tasks lists one running subagent trims the registry, and the next Agent call is allowed', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  assertDenied(a.gate(), 'at the cap');
  const st = a.stopHook([{ id: 'a3', type: 'subagent', status: 'running', agent_type: 'general-purpose' }]);
  assert.equal(st.status, 0, st.stderr);
  assert.equal(Object.keys(a.registry().agents).length, 1);
  assertAllowed(a.gate(), 'after the Stop trim');
});

test('95-08 9. the escapes: AOFORGE_SKIP_AGENT_GATE=1 or resources.enabled false allow the fourth call and write nothing', (t) => {
  const m = machine(t);
  const a = session(m, fx.SESSION_A.id, ['a1', 'a2', 'a3']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  const before = fs.readFileSync(a.registryFile, 'utf-8');
  assertAllowed(a.gate({ env: { AOFORGE_SKIP_AGENT_GATE: '1' } }), 'with AOFORGE_SKIP_AGENT_GATE=1');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), before);
  fs.mkdirSync(path.dirname(m.paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(m.paths.globalConfigFile, JSON.stringify({ resources: { enabled: false } }));
  assertAllowed(a.gate(), 'with resources.enabled false');
  assert.equal(fs.readFileSync(a.registryFile, 'utf-8'), before);
});
