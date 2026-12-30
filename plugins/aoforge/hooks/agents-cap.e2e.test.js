'use strict';

/**
 * The machine-wide agent refusal, end to end (TRD 95-08, RES-26, RES-27; rewritten by TRD 96-04, RES-34, RES-37;
 * rewritten again by TRD 98-02 for backpressure, RES-40 to RES-46). The real gate-agents.js and track-agents.js
 * processes run in the order Claude Code runs them (PreToolUse(Agent), then SubagentStart, ..., SubagentStop or Stop),
 * with the capacity check taken by the real rule (capacity.runCheck) on a fake machine in a temp home. Every registry
 * entry comes from a spawned hook, except the one dead session's registry in case 21, which is written with
 * fx.writeAgentRegistry because a spawned hook cannot carry a dead Claude pid. The spawned hooks get HOME = the temp
 * home, no CLAUDE_PID, and every spawned gate gets hp.HOOK_ENV (AOFORGE_RESOURCES_NO_REFRESH=1), so none takes a
 * pulse of the real machine; nothing reads or writes the real home. The live heavy waiters are written by
 * hp.liveWaiters for the test runner's own pid and its parent's, which are alive in every spawned gate.
 *
 * Spawned gates cap bursts at the real core count (os.cpus().length; CI runs on 4 cores), so each case keeps at most
 * 3 admissions within 120 s before a call that must be allowed.
 *
 * Named changes from 96-04: cases 13, 16 and 18 (a machine limit of 3 or 0) become backpressure: a live backlog
 * (case 18), a load over the cores (case 19, which keeps 16's two calls in one message). Cases 14, 15, 17, 19 and 20
 * keep their meaning as cases 18-21 below: a session with none is let through (18), a closed machine opens again (18),
 * the override ceilings (20), a dead session never counts, isolation and the escapes (21).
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
const A = fx.SESSION_A.id;
const B = fx.SESSION_B.id;
const C = fx.SESSION_C.id;
const D = 'dddddddd-0000-4000-8000-00000000000d';
const SEE = 'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits';
const WAIT = 'Wait for one to finish (you are notified when it does), or do this work in this session. ';

/** HH:MM in local time, as gate-agents.js formats a time. */
function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A temp home whose capacity check comes from the real rule on `scenario` (the tight machine: heavy_slots 1). */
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
      hp.runHookProcess(GATE, hp.agentPayload({ sessionId, transcriptPath, toolUseId: `toolu_${sessionId.slice(0, 8)}_${++calls}`, agentId }), {
        home,
        env: { ...hp.HOOK_ENV, ...env },
      }),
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
  assert.equal(r.stderr, '', `${what}: no stderr line (a require that failed open would print one)`);
}

/** The deny's exact shape; returns its reason. */
function assertDenied(r, what) {
  assert.equal(r.status, 0, `${what}: a deny still exits 0 (${r.stderr})`);
  assert.ok(r.stdout.startsWith(DENY_PREFIX), `${what}: a PreToolUse deny on stdout, got ${r.stdout}`);
  assert.deepEqual(Object.keys(r.json), ['hookSpecificOutput']);
  assert.deepEqual(Object.keys(r.json.hookSpecificOutput), ['hookEventName', 'permissionDecision', 'permissionDecisionReason']);
  return r.json.hookSpecificOutput.permissionDecisionReason;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The backpressure refusal as the spawned gate prints it: every fixed part exact, the HH:MM from the record's
 * `reading.at`, the age matched, since the spawned gate's clock is the real one.
 */
function backpressureText(record, { failed, count, machine: onMachine, sessions }) {
  return new RegExp(
    '^' +
      esc(`AOForge agent limit: work is piling up on this machine, so no new subagent now: ${failed} `) +
      esc(`(queue read now; reading at ${hhmm(Date.parse(record.reading.at))}, `) +
      '\\d+ s old\\)\\. ' +
      esc(`This session runs ${count} subagent(s); the machine runs ${onMachine} across ${sessions} session(s). Every session keeps at least 1. `) +
      esc(WAIT + SEE) +
      '$',
  );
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
  assert.deepEqual(hp.HOOK_ENV, { AOFORGE_RESOURCES_NO_REFRESH: '1', AOFORGE_RESOURCES_CPUS: '16' });
  assert.ok(Object.isFrozen(hp.HOOK_ENV));
});

test('98-02 17 (96-04 13). clear idle machine: A launches 3 and B launches 1, every Agent call allowed; no memory number caps them', (t) => {
  const m = machine(t, hp.idleMachineScenario());
  const a = session(m, A, ['a1', 'a2', 'a3']);
  const b = session(m, B, ['b1']);
  for (const id of ['a1', 'a2', 'a3']) a.launch(id);
  b.launch('b1');
  assert.deepEqual(Object.keys(a.registry().agents).sort(), ['a1', 'a2', 'a3']);
  assert.deepEqual(Object.keys(b.registry().agents), ['b1']);
  assert.deepEqual([a.registry().pending, b.registry().pending], [[], []], 'each reservation was used by its agent');
});

test('98-02 18 (96-04 14, 15). live backlog on the tight machine: A\'s second is refused naming the heavy queue; B\'s first is allowed; with the waiters gone A\'s second is allowed', (t) => {
  const m = machine(t);
  assert.equal(m.record.limits.heavy_slots, 1, m.record.reasons.join('\n'));
  const waiters = hp.liveWaiters(m.h.stateDir, 'heavy', B, 2);
  const a = session(m, A, ['a1', 'a2']);
  const b = session(m, B, ['b1']);
  a.launch('a1');
  const reason = assertDenied(a.gate(), 'A\'s second with 2 live waiters for 1 slot');
  t.diagnostic(`case 18 refusal: ${reason}`);
  assert.match(
    reason,
    backpressureText(m.record, { failed: 'heavy queue 2 waiting for 1 slot(s) (0 held), more than the slots', count: 1, machine: 1, sessions: 1 }),
  );
  assert.deepEqual(a.registry().pending, [], 'a denied call reserves nothing');
  b.launch('b1');
  for (const f of waiters) fs.rmSync(f);
  a.launch('a2');
  assert.deepEqual(Object.keys(a.registry().agents).sort(), ['a1', 'a2']);
});

test('98-02 19 (96-04 16). loaded machine: A\'s and B\'s first calls are allowed; each second, the one in A\'s same message too, is refused naming the load', (t) => {
  const m = machine(t, hp.loadedMachineScenario());
  const a = session(m, A, ['a1']);
  const b = session(m, B, ['b1']);
  const failed = 'load1 12.40 at or above 10 cpus';
  assertAllowed(a.gate(), 'A\'s first call of the message');
  const ra = assertDenied(a.gate(), 'A\'s second call, before any SubagentStart');
  assert.match(ra, backpressureText(m.record, { failed, count: 1, machine: 1, sessions: 1 }));
  assert.equal(a.registry().pending.length, 1, 'the first call\'s reservation counts');
  b.launch('b1');
  const rb = assertDenied(b.gate(), 'B\'s second');
  assert.match(rb, backpressureText(m.record, { failed, count: 1, machine: 2, sessions: 2 }));
});

test('98-02 20 (96-04 17). ceilings: an override agents_total=2 set by B caps the machine; an override agents_per_session=1 set by B caps A, never B\'s first', (t) => {
  const m = machine(t, hp.idleMachineScenario());
  const o = capacity.writeOverride({ home: m.h.home, env: {} }, { values: { agents_total: 2 }, hours: 4, set_by: B, reason: 'B load test' });
  const a = session(m, A, ['a1', 'a2']);
  const c = session(m, C, ['c1']);
  a.launch('a1');
  a.launch('a2');
  assert.equal(
    assertDenied(a.gate(), 'A\'s third at the machine ceiling 2'),
    `AOForge agent limit: the machine already runs 2 subagent(s) across 1 session(s), 2 of them in this session; the machine ceiling is 2 (override by ${B} until ${hhmm(Date.parse(o.expires_at))}: B load test). Every session keeps at least 1. ` +
      WAIT +
      SEE,
  );
  c.launch('c1');

  const m2 = machine(t, hp.idleMachineScenario());
  const a2 = session(m2, A, ['a1', 'a2']);
  const b2 = session(m2, B, ['b1']);
  a2.launch('a1');
  const o2 = capacity.writeOverride({ home: m2.h.home, env: {} }, { values: { agents_per_session: 1 }, hours: 4, set_by: B, reason: 'B load test' });
  assert.equal(
    assertDenied(a2.gate(), 'A under B\'s override'),
    `AOForge agent limit: this session already runs 1 subagent(s); the per-session ceiling is 1 (override by ${B} until ${hhmm(Date.parse(o2.expires_at))}: B load test). ` +
      WAIT +
      SEE,
  );
  assert.equal(fs.existsSync(b2.registryFile), false, 'the setter B has no registry yet: only A was refused');
  assertAllowed(b2.gate(), 'B\'s first under its own override');
});

test('98-02 21 (96-04 19, 20). a dead session never counts; isolation: B\'s registry is untouched by A\'s hooks; a subagent\'s own call, the escapes and a Stop trim', (t) => {
  const m = machine(t);
  const now = new Date().toISOString();
  const deadAgents = {};
  for (const id of ['c1', 'c2', 'c3']) deadAgents[id] = { type: 'general-purpose', started_at: now, last_event_at: now };
  // Written directly: a spawned hook cannot carry a dead Claude pid (the hooks get no CLAUDE_PID).
  fx.writeAgentRegistry(m.h.stateDir, fx.agentRegistry({ sessionId: C, agents: deadAgents, pending: [{ tool_use_id: 'toolu_c', at: now }], claude_pid: fx.deadPid() }));
  const a = session(m, A, ['a1', 'a2']);
  const b = session(m, B, ['b1']);
  b.launch('b1');
  const bBefore = fs.readFileSync(b.registryFile, 'utf-8');
  a.launch('a1');
  a.launch('a2');
  const waiters = hp.liveWaiters(m.h.stateDir, 'heavy', B, 2);
  // 96-04 19 and 95-08 5: dead C's 3 agents never count; B's agent counts on the machine, never as A's own.
  const reason = assertDenied(a.gate(), 'A at 2 with a live backlog');
  assert.match(
    reason,
    backpressureText(m.record, { failed: 'heavy queue 2 waiting for 1 slot(s) (0 held), more than the slots', count: 2, machine: 3, sessions: 2 }),
  );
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
  // 95-08 8: a Stop listing one running subagent trims A's registry; with the backlog gone the next call is allowed.
  const st = a.stopHook([{ id: 'a2', type: 'subagent', status: 'running', agent_type: 'general-purpose' }]);
  assert.equal(st.status, 0, st.stderr);
  assert.deepEqual(Object.keys(a.registry().agents), ['a2']);
  for (const f of waiters) fs.rmSync(f);
  assertAllowed(a.gate(), 'after the Stop trim, the backlog gone');
  assert.equal(fs.readFileSync(b.registryFile, 'utf-8'), bBefore, 'A\'s gate and tracker calls never wrote B\'s registry');
  const d = session(m, D, []);
  assertAllowed(d.gate(), 'a fourth session\'s first');
});
