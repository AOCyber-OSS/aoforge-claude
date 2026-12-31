'use strict';

/**
 * gate-agents.js (TRD 93-06, cases 9-15 and 17; 96-03 to 96-05; TRD 98-02, cases 7-16, 16b and 16c). Fake homes only:
 * the hook runs with HOME pointing at a temp dir, so it never reads the real capacity file, registry or
 * ~/.claude/projects.
 *
 * TRD 98-02: the gate admits by backpressure whenever there is a capacity record. Every in-process call passes
 * `cpus: () => 16` (the burst cap) unless the case gives its own, and a record whose reading is at most 120 s old or
 * the `fx.pulseSeams` / `fx.machineSeams` seams, so no case takes a pulse of the real machine; every spawned gate gets
 * `hp.HOOK_ENV` (the reading and the pulse off) and no CLAUDE_PID.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const hp = require('./__fixtures__/resource-hook-fixtures.js');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');
const agents = require('../aoforge/bin/lib/resources/agents.cjs');
const gate = require('./gate-agents.js');

const { agentPayload } = hp;

// TRD 96-05: the gate can now take a light reading; every in-process case passes fake machine seams or a fresh
// capacity file, and this guard records any call that would have reached the real machine.
const realExecGuard = fx.forbidRealExec();

const HOOK = path.join(__dirname, 'gate-agents.js');
const A = fx.SESSION_A.id;
const B = fx.SESSION_B.id;
const C = fx.SESSION_C.id;
const D = 'dddddddd-0000-4000-8000-00000000000d';
const SEE = 'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits';
const WAIT = 'Wait for one to finish (you are notified when it does), or do this work in this session. ';
const NOW = Date.parse('2026-12-30T12:00:00.000Z');

function setup(t, { capacity, config } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  if (capacity) fs.writeFileSync(paths.capacityFile, JSON.stringify(capacity));
  if (config) {
    fs.mkdirSync(path.dirname(paths.globalConfigFile), { recursive: true });
    fs.writeFileSync(paths.globalConfigFile, JSON.stringify(config));
  }
  const base = { paths, fs, sleepSync: () => {} };
  const run = (payload, more = {}) => {
    const err = [];
    const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s), cpus: () => 16, ...more });
    return { out, err: err.join('') };
  };
  const spawn = (payload) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify(payload),
      env: { PATH: process.env.PATH, HOME: h.home, ...hp.HOOK_ENV },
      encoding: 'utf-8',
      timeout: 20000,
    });
  return { h, paths, base, run, spawn };
}

/** A record whose reading is 40 s old at the real clock: load1 12.00 on 10 cpus (closed), or every signal clear. */
const loadedNow = () => fx.signalsCapacityFile({ now: Date.now(), load1: 12 });
const clearNow = () => fx.signalsCapacityFile({ now: Date.now() });

function denyReason(out) {
  assert.ok(out, 'expected a decision');
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  return out.hookSpecificOutput.permissionDecisionReason;
}

function hhmmOf(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The backpressure refusal as gate-agents.js prints it (TRD 98-02). */
function bpText({ failed, source, count, machine, sessions }) {
  return (
    `AOForge agent limit: work is piling up on this machine, so no new subagent now: ${failed} (queue read now; ${source}). ` +
    `This session runs ${count} subagent(s); the machine runs ${machine} across ${sessions} session(s). Every session keeps at least 1. ` +
    WAIT +
    SEE
  );
}

const READ_40S = `reading at ${hhmmOf(NOW - 40000)}, 40 s old`;

// TRD 98-02 (named change for 9-15): the 3.4.0 `fresh({agents_per_session: 1})` record becomes a signals record with
// load1 12.00 on 10 cpus, so every session's second call is refused by load: "limit 1" still holds.

test('9. load over the cores, no agents: the hook process exits 0 silently and writes one reservation', (t) => {
  const { spawn, paths } = setup(t, { capacity: loadedNow() });
  const r = spawn(agentPayload({ toolUseId: 'toolu_x' }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  const reg = JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8'));
  assert.deepEqual(reg.pending.map((p) => p.tool_use_id), ['toolu_x']);
  assert.deepEqual(reg.agents, {});
});

test('10. load over the cores, one running agent: deny naming the load signal, the reading\'s time and the counts', (t) => {
  // TRD 98-02 (named change, was the per-session text `the limit is 1 (capacity check at ...)`).
  const { run, base } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, load1: 12 }) });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const reason = denyReason(run(agentPayload(), { now: () => NOW }).out);
  assert.equal(reason, bpText({ failed: 'load1 12.00 at or above 10 cpus', source: READ_40S, count: 1, machine: 1, sessions: 1 }));
});

test('11. two Agent calls in one message with the load over the cores: the first passes, the second is denied', (t) => {
  const { run } = setup(t, { capacity: loadedNow() });
  assert.equal(run(agentPayload({ toolUseId: 't1' })).out, null);
  const reason = denyReason(run(agentPayload({ toolUseId: 't2' })).out);
  assert.match(reason, /so no new subagent now: load1 12\.00 at or above 10 cpus \(queue read now; reading at \d\d:\d\d, \d+ s old\)\. This session runs 1 subagent\(s\)/);
});

test('12. a subagent calling Agent (agent_id set) is never gated and nothing is written', (t) => {
  const { run, base, paths } = setup(t, { capacity: loadedNow() });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const before = fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8');
  assert.equal(run(agentPayload({ agentId: 'a1' })).out, null);
  assert.equal(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8'), before);
  assert.equal(run({ ...agentPayload(), tool_name: 'Read' }).out, null, 'another tool is never gated');
});

test('13. isolation: session B\'s 3 agents never count as A\'s; A\'s deny says 1 of its own and 4 on the machine', (t) => {
  // TRD 98-02 (named change, was the per-session limit 2): B's agents count on the machine, never as A's own.
  const { run, base } = setup(t, { capacity: loadedNow() });
  for (const id of ['b1', 'b2', 'b3']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose' });
  assert.equal(run(agentPayload({ sessionId: A, toolUseId: 't1' })).out, null);
  const reason = denyReason(run(agentPayload({ sessionId: A, toolUseId: 't2' })).out);
  assert.ok(reason.includes('This session runs 1 subagent(s); the machine runs 4 across 2 session(s).'), reason);
  assert.ok(denyReason(run(agentPayload({ sessionId: B, toolUseId: 't4' })).out).includes('This session runs 3 subagent(s)'));
});

test('14. no capacity file reads inline; an idle signals record allows a third and a fourth; resources.enabled false never denies', (t) => {
  // TRD 96-05: no file means a light reading on the spot (the idle fake Mac), here every signal clear, so the second
  // call is allowed and the reading is taken once; with the reading switched off it is 1 per session, said as such.
  const none = setup(t);
  const m = fx.machineSeams();
  const seamed = (p) => gate.run(p, { home: none.h.home, env: {}, stderr: () => {}, sleepSync: () => {}, ...m });
  assert.equal(seamed(agentPayload({ toolUseId: 't1' })), null);
  assert.equal(seamed(agentPayload({ toolUseId: 't2' })), null);
  assert.equal(m.calls.filter((c) => c.cmd === 'sysctl').length, 1, 'the inline reading; the record is then fresh, no pulse');
  const noRead = setup(t);
  const offRun = (p) => gate.run(p, { home: noRead.h.home, env: { AOFORGE_RESOURCES_NO_REFRESH: '1' }, stderr: () => {} });
  assert.equal(offRun(agentPayload({ toolUseId: 't1' })), null);
  assert.match(denyReason(offRun(agentPayload({ toolUseId: 't2' }))), /the limit is 1 \(no capacity check and no reading \(off\): 1 per session\)/);

  // TRD 98-02 (named change, was "an idle capacity of 3 allows a third" and its fourth refused): no number caps them.
  const idle = setup(t, { capacity: clearNow() });
  agents.onStart({ ...idle.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  agents.onStart({ ...idle.base, sessionId: A, agentId: 'a2', agentType: 'general-purpose' });
  assert.equal(idle.run(agentPayload({ toolUseId: 't3' })).out, null);
  assert.equal(idle.run(agentPayload({ toolUseId: 't4' })).out, null);

  const off = setup(t, { capacity: loadedNow(), config: { resources: { enabled: false } } });
  agents.onStart({ ...off.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(off.run(agentPayload()).out, null);
  assert.equal(off.run(agentPayload()).out, null);
});

test('15. a corrupt registry fails open: exit 0, no decision, one stderr line', (t) => {
  const { spawn, paths } = setup(t, { capacity: loadedNow() });
  fs.mkdirSync(paths.agentsDir, { recursive: true });
  fs.writeFileSync(path.join(paths.agentsDir, `${A}.json`), '{not json');
  const r = spawn(agentPayload());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^\[aoforge\] gate-agents skipped: /);
  assert.equal(r.stderr.trim().split('\n').length, 1);
  const bad = spawnSync(process.execPath, [HOOK], { input: 'not json at all', env: { PATH: process.env.PATH, HOME: paths.stateDir, ...hp.HOOK_ENV }, encoding: 'utf-8' });
  assert.equal(bad.status, 0);
  assert.equal(bad.stdout, '');
});

test('17. hooks.json registers both hooks and leaves every existing entry as it was, in order', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, 'hooks.json'), 'utf-8')).hooks;
  const flat = (event) =>
    (hooks[event] || []).flatMap((entry) =>
      entry.hooks.map((h) => `${entry.matcher === undefined ? '-' : entry.matcher} ${path.basename(h.command.split(' ').pop())}`),
    );
  const NEW = /gate-agents\.js|track-agents\.js/;
  // Objective 83's work-ledger hooks are registered beside these; work-ledger-attention.cost.test.js row 13 pins them.
  // TRD 99-08's overlap-inbox.js too: overlap-inbox.test.js case 8 pins it.
  const LEDGER = /work-ledger-(?:hook|attention)\.js|overlap-inbox\.js/;
  const ours = (event) => flat(event).filter((x) => !LEDGER.test(x));
  const before = {
    SessionStart: ['- sync-runtime.js', '- upgrade-project.js', '- awareness-cache-populate.js', '- classify-session.js', '- coexistence-guard.js'],
    Stop: ['- verify-completion.js', '- auto-continue.js', '- gh-flush.js', '- todo-sync.js', '- inject-handoff-results.js'],
    SubagentStop: ['- verify-commits.js', '- gate-executor-stop.js'],
    UserPromptSubmit: ['- route-intent.js', '- route-results.js'],
    UserPromptExpansion: ['- gate-skill-requires.js'],
    PreToolUse: ['Bash pre-bash.js', 'Edit|Write|MultiEdit gate-edits.js', 'Skill gate-skill-requires.js', '^(?!Bash$).* guard-no-progress.js'],
    PostToolUse: ['Bash gh-flush.js', '* inject-handoff-results.js'],
  };
  for (const [event, list] of Object.entries(before)) {
    assert.deepEqual(ours(event).filter((x) => !NEW.test(x)), list, event);
  }
  assert.deepEqual(flat('PreToolUse').filter((x) => NEW.test(x)), ['^(Agent|Task)$ gate-agents.js']);
  assert.equal(flat('PreToolUse').indexOf('^(Agent|Task)$ gate-agents.js'), 3, 'right after the Skill entry');
  assert.deepEqual(flat('SubagentStart'), ['- track-agents.js']);
  assert.deepEqual(flat('SubagentStop').filter((x) => NEW.test(x)), ['- track-agents.js']);
  assert.deepEqual(flat('PostToolUse').filter((x) => NEW.test(x)), ['^(Agent|Task)$ track-agents.js']);
  assert.deepEqual(ours('Stop'), ['- verify-completion.js', '- auto-continue.js', '- gh-flush.js', '- todo-sync.js', '- track-agents.js', '- inject-handoff-results.js']);
  // The matcher matches the Agent tool and its old name, nothing else.
  const re = new RegExp('^(Agent|Task)$');
  assert.deepEqual(['Agent', 'Task', 'TaskCreate', 'Bash', 'SendMessage'].filter((n) => re.test(n)), ['Agent', 'Task']);
});

// ─── TRD 96-03: the machine count (cases 10-12). Every in-process call passes env {}, isAlive and sleepSync. ───

const liveAB = (pid) => pid === fx.SESSION_A.claudePid || pid === fx.SESSION_B.claudePid;

function runWith(h, payload, more = {}) {
  const err = [];
  const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s), isAlive: liveAB, sleepSync: () => {}, cpus: () => 16, ...more });
  return { out, err: err.join('') };
}

const lockLeft = (paths) => (fs.existsSync(paths.agentsDir) ? fs.readdirSync(paths.agentsDir).filter((n) => n.startsWith('machine.lock')) : []);

test('96-03 10. backpressure: B runs 2, A runs 1, the load over the cores: A is refused with the counts; session D\'s first call is allowed', (t) => {
  // TRD 98-02 (named change, was the machine rule's `the machine limit is 3 (capacity check at ...)`).
  const { h, base, paths } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, load1: 12 }) });
  for (const id of ['b1', 'b2']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose', claudePid: fx.SESSION_B.claudePid });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid });
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW }).out);
  assert.equal(reason, bpText({ failed: 'load1 12.00 at or above 10 cpus', source: READ_40S, count: 1, machine: 3, sessions: 2 }));
  const d = runWith(h, agentPayload({ sessionId: D, toolUseId: 'td' }), { now: () => NOW });
  assert.equal(d.out, null);
  assert.equal(d.err, '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${D}.json`), 'utf-8')).pending.length, 1);
  assert.deepEqual(lockLeft(paths), []);
});

test('96-03 11. the ceiling text for an override set by session B; the fixed fallback keeps the per-session text and leaves no machine.lock', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { h, base, paths } = setup(t, { capacity: clearNow() });
  const o = capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_per_session: 2 }, set_by: B, reason: 'soak' });
  for (const id of ['a1', 'a2']) agents.onStart({ ...base, sessionId: A, agentId: id, agentType: 'general-purpose' });
  assert.equal(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out),
    `AOForge agent limit: this session already runs 2 subagent(s); the per-session ceiling is 2 (override by ${B} until ${hhmmOf(Date.parse(o.expires_at))}: soak). ` +
      WAIT +
      SEE,
  );
  assert.deepEqual(lockLeft(paths), []);

  // TRD 98-02 (named change, was "without agents_total"): no file and no reading, the per-session fixed fallback.
  const old = setup(t);
  capacityLib.writeOverride({ home: old.h.home, env: {} }, { values: { agents_per_session: 2 }, set_by: B, reason: 'soak' });
  for (const id of ['a1', 'a2']) agents.onStart({ ...old.base, sessionId: A, agentId: id, agentType: 'general-purpose' });
  const reason = denyReason(runWith(old.h, agentPayload({ sessionId: A, toolUseId: 't1' }), { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } }).out);
  assert.match(reason, /^AOForge agent limit: this session already runs 2 subagent\(s\); the limit is 2 \(no capacity check and no reading \(off\): 1 per session; override by bbbbbbbb-/);
  assert.deepEqual(lockLeft(old.paths), [], 'the per-session path never takes the machine lock');
});

test('96-03 12. isolation: B\'s 3 agents count in A\'s machine total, A\'s refusal says 1 of its own; B\'s bytes never change; dead C never counts', (t) => {
  const { h, base, paths } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, load1: 12 }) });
  const { files } = fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: B, claudePid: fx.SESSION_B.claudePid, agents: 3 },
      { sessionId: C, claudePid: fx.deadPid(), agents: 4 },
    ],
    { now: Date.now() },
  );
  const bBefore = fs.readFileSync(files[B], 'utf-8');
  const cBefore = fs.readFileSync(files[C], 'utf-8');
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const at = { now: () => NOW };
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), at).out);
  assert.ok(reason.includes('This session runs 1 subagent(s); the machine runs 4 across 2 session(s).'), reason);
  agents.onStop({ ...base, sessionId: A, agentId: 'a1' });
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' }), at).out, null, 'A with none running is let through');
  assert.equal(fs.readFileSync(files[B], 'utf-8'), bBefore);
  assert.equal(fs.readFileSync(files[C], 'utf-8'), cBefore);
  // TRD 98-02 (named change, was agents_total 5): with every signal clear A at 1 is allowed, and no number caps it;
  // with the load back over the cores A's next is refused, counting 2 of its own and 5 on the machine (C's 4 never).
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.signalsCapacityFile({ now: NOW })));
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't3' }), at).out, null);
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.signalsCapacityFile({ now: NOW, load1: 12 })));
  assert.ok(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't4' }), at).out).includes('This session runs 2 subagent(s); the machine runs 5 across 2 session(s).'),
  );
  assert.deepEqual(lockLeft(paths), []);
});

// ─── TRD 96-04: the configured ceiling and an override of agents_total (cases 11-12) ───

test('96-04 11. a configured max_agents_per_session 1 is the ceiling with every signal clear; an override agents_per_session=3 wins over it', (t) => {
  // TRD 98-02 (named change, was a record with agents_total 20): a signals record with every signal clear.
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { h, base } = setup(t, { capacity: clearNow(), config: { resources: { max_agents_per_session: 1 } } });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out),
    'AOForge agent limit: this session already runs 1 subagent(s); the per-session ceiling is 1 ' +
      '(max_agents_per_session in ~/.claude/aoforge/global-config.json). ' +
      WAIT +
      SEE,
  );
  capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_per_session: 3 }, set_by: B, reason: 'soak' });
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' })).out, null, 'the override ceiling 3 replaces the configured 1');
});

test('96-04 12. an override agents_total=4 set by session B is the machine ceiling, named in the refusal', (t) => {
  // TRD 98-02 (named change, was the machine limit's capacity line): the override is a ceiling with its own text.
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { h, base } = setup(t, { capacity: clearNow() });
  const o = capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_total: 4 }, set_by: B, reason: 'soak' });
  for (const id of ['b1', 'b2', 'b3']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out),
    `AOForge agent limit: the machine already runs 4 subagent(s) across 2 session(s), 1 of them in this session; the machine ceiling is 4 (override by ${B} until ${hhmmOf(Date.parse(o.expires_at))}: soak). Every session keeps at least 1. ` +
      WAIT +
      SEE,
  );
});

// ─── TRD 96-05: the gate reads inline when there is no check, and refreshes a stale one (cases 10-11) ───

function runSeamed(h, payload, seams, more = {}) {
  const err = [];
  const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s), isAlive: liveAB, sleepSync: () => {}, cpus: () => 16, ...seams, ...more });
  return { out, err: err.join('') };
}

test('96-05 10. no capacity file: the gate takes the reading, then every call is clear; with B\'s live backlog A\'s second is refused naming the queue; switched off, 1 per session', (t) => {
  // TRD 98-02 (named change, was agents_total 3 refusing the fourth call): the tight machine's reading is clear.
  const { h, paths } = setup(t);
  const m = fx.machineSeams({ levelPct: 25 });
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'a1' }), m).out, null);
  assert.equal(runSeamed(h, agentPayload({ sessionId: B, toolUseId: 'b1' }), m).out, null);
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'a2' }), m).out, null);
  assert.equal(runSeamed(h, agentPayload({ sessionId: B, toolUseId: 'b2' }), m).out, null);
  const rec = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.equal(rec.limits.heavy_slots, 1);
  fx.writeWaiters(h.stateDir, 'heavy', [
    { pid: fx.SESSION_A.claudePid, session_id: B },
    { pid: fx.SESSION_B.claudePid, session_id: B },
  ]);
  const reason = denyReason(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'a3' }), m).out);
  assert.ok(reason.includes('so no new subagent now: heavy queue 2 waiting for 1 slot(s) (0 held), more than the slots (queue read now; reading at '), reason);
  assert.equal(m.calls.filter((c) => c.cmd === 'sysctl').length, 1, 'one reading for the five calls');

  const off = setup(t);
  const env = { AOFORGE_RESOURCES_NO_REFRESH: '1' };
  const m2 = fx.machineSeams({ levelPct: 25 });
  assert.equal(runSeamed(off.h, agentPayload({ sessionId: A, toolUseId: 'a1' }), m2, { env }).out, null);
  assert.equal(
    denyReason(runSeamed(off.h, agentPayload({ sessionId: A, toolUseId: 'a2' }), m2, { env }).out),
    'AOForge agent limit: this session already runs 1 subagent(s); the limit is 1 (no capacity check and no reading (off): 1 per session). ' +
      WAIT +
      SEE,
  );
  assert.equal(m2.calls.length, 0);
});

test('96-05 11. a 2 h old check starts one detached refresh and one pulse (sysctl, vm_stat); fresh or locked starts no refresh; a throwing spawn changes nothing', (t) => {
  // TRD 98-02 (named change, was "never re-read inline", no exec call): a reading over 120 s old takes a pulse.
  const twoHoursOld = () => fx.machineCapacityFile({ checked_at: new Date(Date.now() - 2 * 3600000).toISOString() });
  const { h, paths } = setup(t, { capacity: twoHoursOld() });
  const spawns = [];
  const spawnDetached = (cmd, args, o) => spawns.push({ cmd, args, home: o.env.HOME });
  const m = fx.machineSeams();
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { spawnDetached }).out, null);
  assert.equal(spawns.length, 1);
  assert.deepEqual(spawns[0].args.slice(-2), ['resources', 'check']);
  assert.equal(spawns[0].home, h.home);
  assert.deepEqual(m.calls.map((c) => c.cmd), ['sysctl', 'vm_stat'], 'the pulse only: no docker, no ps');
  assert.equal(JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8')).limits.agents_total, 8, 'the file is left for the refresh');

  const fresh96 = setup(t, { capacity: fx.machineCapacityFile({ checked_at: new Date(Date.now() - 10 * 60000).toISOString() }) });
  const none = [];
  runSeamed(fresh96.h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { spawnDetached: (...a) => none.push(a) });
  assert.equal(none.length, 0, 'a fresh check starts nothing');

  const locked = setup(t, { capacity: twoHoursOld() });
  fs.writeFileSync(locked.paths.checkLock, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  runSeamed(locked.h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { spawnDetached: (...a) => none.push(a) });
  assert.equal(none.length, 0, 'a held check.lock starts nothing');

  const throwing = setup(t, { capacity: twoHoursOld() });
  agents.onStart({ ...throwing.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const r = runSeamed(throwing.h, agentPayload({ sessionId: A, toolUseId: 't2' }), m, {
    spawnDetached: () => {
      throw new Error('spawn EAGAIN');
    },
  });
  assert.equal(r.out, null, 'A at 1 with the pulse clear: allowed whatever the refresh did');
  assert.equal(r.err, '');
});

// ─── TRD 98-02: the gate admits by backpressure (cases 7-16, 16b) ───

const WAITERS_B = [7001, 7002, 7003];

test('98-02 7. backlog, exact text: B\'s 3 live heavy waiters for 2 slots refuse A\'s second call', (t) => {
  const { h, base } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, ageSec: 40 }) });
  fx.writeWaiters(h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW, isAlive: fx.aliveOnly(WAITERS_B) }).out);
  assert.equal(
    reason,
    'AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots ' +
      `(queue read now; reading at ${hhmmOf(NOW - 40000)}, 40 s old). This session runs 1 subagent(s); the machine runs 1 across 1 session(s). ` +
      'Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. ' +
      'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits',
  );
});

test('98-02 8. the queue is read live, not from the record: 5 in the record and none in the dir is allowed; 0 and 3 live is refused', (t) => {
  const recorded = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, queue: { heavy: 5, light: 0 } }) });
  agents.onStart({ ...recorded.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(runWith(recorded.h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW }).out, null);

  const live = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, queue: { heavy: 0, light: 0 } }) });
  fx.writeWaiters(live.h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
  agents.onStart({ ...live.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const reason = denyReason(runWith(live.h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW, isAlive: fx.aliveOnly(WAITERS_B) }).out);
  assert.ok(reason.includes('heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now;'), reason);
});

test('98-02 9. each signal in its words; warn and 9 light waiters alone never refuse', (t) => {
  const refusal = (rec, more = {}) => {
    const s = setup(t, { capacity: rec });
    agents.onStart({ ...s.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
    return runWith(s.h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW, ...more }).out;
  };
  assert.ok(denyReason(refusal(fx.signalsCapacityFile({ now: NOW, pressure: 'critical' }))).includes('so no new subagent now: memory pressure critical (queue read now;'));
  assert.ok(
    denyReason(refusal(fx.signalsCapacityFile({ now: NOW, swapRateGibH: 2.1, windowMinutes: 60 }))).includes(
      'so no new subagent now: swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h) (queue read now;',
    ),
  );
  assert.ok(denyReason(refusal(fx.signalsCapacityFile({ now: NOW, load1: 12 }))).includes('so no new subagent now: load1 12.00 at or above 10 cpus (queue read now;'));
  assert.equal(refusal(fx.signalsCapacityFile({ now: NOW, pressure: 'warn' })), null, 'warn is not critical');
  const lightWaiters = [7201, 7202, 7203, 7204, 7205, 7206, 7207, 7208, 7209];
  const s = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW }) });
  fx.writeWaiters(s.h.stateDir, 'light', lightWaiters.map((pid) => ({ pid, session_id: B })));
  agents.onStart({ ...s.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(runWith(s.h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW, isAlive: fx.aliveOnly(lightWaiters) }).out, null, 'light waiters are not a signal');
});

test('98-02 10. freshness and the time budget: 40 s old runs nothing; 3 min old runs sysctl then vm_stat at 1000 ms; off runs nothing', (t) => {
  const pulse = (ageSec, env = {}) => {
    const m = fx.pulseSeams({ stepMs: 400 });
    const s = setup(t, { capacity: fx.signalsCapacityFile({ now: m.now(), ageSec }) });
    fx.writeWaiters(s.h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
    agents.onStart({ ...s.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
    const r = runSeamed(s.h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { isAlive: fx.aliveOnly(WAITERS_B), env });
    return { m, reason: denyReason(r.out) };
  };
  const fresh = pulse(40);
  assert.deepEqual(fresh.m.calls, []);
  assert.ok(fresh.reason.includes('(queue read now; reading at '), fresh.reason);
  const old = pulse(180);
  assert.deepEqual(old.m.calls, [
    { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
    { cmd: 'vm_stat', args: [], timeout: 1000 },
  ]);
  assert.ok(old.reason.includes('more than the slots (queue read now; reading taken now in 800 ms).'), old.reason);
  const off = pulse(180, { AOFORGE_RESOURCES_NO_REFRESH: '1' });
  assert.deepEqual(off.m.calls, []);
  const start = Date.parse('2026-12-30T12:00:00.000Z');
  assert.ok(off.reason.includes(`(queue read now; reading at ${hhmmOf(start - 180000)}, 3 min old (no new reading: off)).`), off.reason);
});

test('98-02 11. fail open on a reading: a timed-out sysctl leaves pressure and load unknown and the call is allowed; with a backlog only the queue is named', (t) => {
  const once = (withBacklog) => {
    const m = fx.pulseSeams({ sysctl: 'timeout', stepMs: 1000, load: [12, 12, 12], pressure: 4 });
    const s = setup(t, { capacity: fx.signalsCapacityFile({ now: m.now(), ageSec: 180 }) });
    if (withBacklog) fx.writeWaiters(s.h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
    agents.onStart({ ...s.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
    let r;
    assert.doesNotThrow(() => {
      r = runSeamed(s.h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { isAlive: fx.aliveOnly(WAITERS_B) });
    });
    return r;
  };
  const quiet = once(false);
  assert.equal(quiet.out, null);
  assert.equal(quiet.err, '');
  const reason = denyReason(once(true).out);
  assert.ok(
    reason.includes('so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now; reading taken now in 2000 ms).'),
    reason,
  );
});

test('98-02 12. floor: with every signal failing, A\'s, B\'s and C\'s first calls are allowed and each second refused', (t) => {
  const { h } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW, pressure: 'critical', load1: 12 }) });
  fx.writeWaiters(h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
  const more = { now: () => NOW, isAlive: fx.aliveOnly(WAITERS_B) };
  for (const sid of [A, B, C]) {
    assert.equal(runWith(h, agentPayload({ sessionId: sid, toolUseId: `${sid.slice(0, 1)}1` }), more).out, null, `${sid}'s first`);
    const reason = denyReason(runWith(h, agentPayload({ sessionId: sid, toolUseId: `${sid.slice(0, 1)}2` }), more).out);
    assert.ok(reason.includes('so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots; memory pressure critical; load1 12.00 at or above 10 cpus (queue read now;'), reason);
    assert.ok(reason.includes('This session runs 1 subagent(s)'), reason);
  }
});

test('98-02 13. ceilings: an override agents_per_session=1, a configured max_agents_per_session 1, an override agents_total=2; A\'s first is never refused', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const per = setup(t, { capacity: clearNow() });
  const o1 = capacityLib.writeOverride({ home: per.h.home, env: {} }, { values: { agents_per_session: 1 }, set_by: B, reason: 'soak' });
  assert.equal(runWith(per.h, agentPayload({ sessionId: A, toolUseId: 't1' })).out, null, 'A\'s first');
  assert.equal(
    denyReason(runWith(per.h, agentPayload({ sessionId: A, toolUseId: 't2' })).out),
    `AOForge agent limit: this session already runs 1 subagent(s); the per-session ceiling is 1 (override by ${B} until ${hhmmOf(Date.parse(o1.expires_at))}: soak). ` + WAIT + SEE,
  );
  const cfg = setup(t, { capacity: clearNow(), config: { resources: { max_agents_per_session: 1 } } });
  assert.equal(runWith(cfg.h, agentPayload({ sessionId: A, toolUseId: 't1' })).out, null);
  assert.ok(denyReason(runWith(cfg.h, agentPayload({ sessionId: A, toolUseId: 't2' })).out).includes('the per-session ceiling is 1 (max_agents_per_session in ~/.claude/aoforge/global-config.json)'));
  const total = setup(t, { capacity: clearNow() });
  const o2 = capacityLib.writeOverride({ home: total.h.home, env: {} }, { values: { agents_total: 2 }, set_by: B, reason: 'soak' });
  agents.onStart({ ...total.base, sessionId: B, agentId: 'b1', agentType: 'general-purpose' });
  assert.equal(runWith(total.h, agentPayload({ sessionId: A, toolUseId: 't1' })).out, null, 'A\'s first at machine 1 of 2');
  assert.ok(
    denyReason(runWith(total.h, agentPayload({ sessionId: A, toolUseId: 't2' })).out).includes(
      `1 of them in this session; the machine ceiling is 2 (override by bbbbbbbb-0000-4000-8000-00000000000b until ${hhmmOf(Date.parse(o2.expires_at))}: soak)`,
    ),
  );
});

test('98-02 14. fallback: no file and the reading off: 1 per session, unchanged text, never a machine.lock', (t) => {
  const { h, paths } = setup(t);
  const env = { AOFORGE_RESOURCES_NO_REFRESH: '1' };
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { env }).out, null);
  assert.deepEqual(lockLeft(paths), []);
  assert.ok(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' }), { env }).out).includes('the limit is 1 (no capacity check and no reading (off): 1 per session)'),
  );
  assert.deepEqual(lockLeft(paths), []);
  assert.equal(fs.existsSync(paths.capacityFile), false);
});

test('98-02 15. lock busy (96-03 15 kept): admitted with A\'s reservation and one stderr line; the pulse ran before the lock; the burst cap is skipped', (t) => {
  const m = fx.pulseSeams();
  const { h, paths } = setup(t, { capacity: fx.signalsCapacityFile({ now: m.now(), ageSec: 180 }) });
  const lockPath = path.join(paths.agentsDir, 'machine.lock');
  // The lock is taken on the registry's own (real) clock, so its holder's time is the real one.
  const bytes = fx.lockFile(lockPath, { pid: fx.SESSION_B.claudePid, token: 'b0b0b0b0b0b0b0b0', at: new Date().toISOString() });
  let slept = 0;
  let callsAtFirstSleep = null;
  const sleepSync = (ms) => {
    if (callsAtFirstSleep === null) callsAtFirstSleep = m.calls.length;
    slept += ms;
  };
  const r = runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'tbusy' }), m, { sleepSync });
  assert.equal(r.out, null);
  assert.equal(r.err, `[aoforge] gate-agents: the machine agent lock is busy (held by pid ${fx.SESSION_B.claudePid} for 500 ms); admitted without the machine count\n`);
  assert.ok(slept >= 500);
  assert.equal(callsAtFirstSleep, 2, 'sysctl and vm_stat ran before the lock attempt');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8')).pending.map((p) => p.tool_use_id), ['tbusy']);
  assert.equal(fs.readFileSync(lockPath, 'utf-8'), bytes);
  assert.deepEqual(lockLeft(paths), ['machine.lock'], 'only the holder\'s lock, no aside file');

  // A busy lock skips the burst cap too: B's 3 fresh reservations and a cap of 1, still admitted on this path.
  const burst = setup(t, { capacity: clearNow() });
  for (const id of ['b1', 'b2', 'b3']) agents.reserve({ ...burst.base, sessionId: B, toolUseId: id });
  agents.onStart({ ...burst.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  fx.lockFile(path.join(burst.paths.agentsDir, 'machine.lock'), { pid: fx.SESSION_B.claudePid, token: 'b0b0b0b0b0b0b0b0', at: new Date().toISOString() });
  const rb = runWith(burst.h, agentPayload({ sessionId: A, toolUseId: 'tb' }), { cpus: () => 1 });
  assert.equal(rb.out, null);
  assert.match(rb.err, /the machine agent lock is busy/);
});

test('98-02 16. isolation: B\'s live waiters refuse A\'s second; B\'s registry and queue files are byte-identical; dead C counts nothing', (t) => {
  const { h, base, paths } = setup(t, { capacity: fx.signalsCapacityFile({ now: NOW }) });
  const waiterFiles = fx.writeWaiters(h.stateDir, 'heavy', WAITERS_B.map((pid) => ({ pid, session_id: B })));
  const deadWaiter = fx.writeWaiters(h.stateDir, 'heavy', [{ pid: 7004, session_id: C }]);
  const { files } = fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: B, claudePid: fx.SESSION_B.claudePid, agents: 1 },
      { sessionId: C, claudePid: fx.deadPid(), agents: 3 },
    ],
    { now: Date.now() },
  );
  const watched = [...waiterFiles, ...deadWaiter, files[B], files[C]];
  const before = watched.map((f) => fs.readFileSync(f, 'utf-8'));
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const isAlive = (pid) => WAITERS_B.includes(pid) || liveAB(pid);
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { now: () => NOW, isAlive }).out);
  assert.ok(reason.includes('heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots'), reason);
  assert.ok(reason.includes('This session runs 1 subagent(s); the machine runs 2 across 2 session(s).'), reason);
  assert.deepEqual(watched.map((f) => fs.readFileSync(f, 'utf-8')), before);
  assert.equal(JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8')).pending.length, 0, 'a refused call reserves nothing');
});

test('98-02 16b. burst, exact text: 4 admissions in 2 minutes on 4 cores refuse A; C\'s first is allowed; 5 cores allow A', (t) => {
  const { h, base } = setup(t, { capacity: clearNow() });
  for (const id of ['tb1', 'tb2', 'tb3']) agents.reserve({ ...base, sessionId: B, toolUseId: id });
  const at = new Date(Date.now() - 30000).toISOString();
  fx.writeAgentRegistry(h.stateDir, fx.agentRegistry({ sessionId: A, agents: { a1: { type: 'general-purpose', started_at: at, last_event_at: at } } }));
  assert.equal(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { cpus: () => 4 }).out),
    'AOForge agent limit: 4 subagent(s) were admitted on this machine in the last 2 minutes, at the burst cap of 4 (the core count), so no new subagent now. ' +
      'This session runs 1 subagent(s); the machine runs 4 across 2 session(s). Every session keeps at least 1. ' +
      'Wait a minute or two for them to start their work, or do this work in this session. ' +
      'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits',
  );
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' }), { cpus: () => 5 }).out, null, '4 admissions under a cap of 5');
  assert.equal(runWith(h, agentPayload({ sessionId: C, toolUseId: 'tc' }), { cpus: () => 4 }).out, null, 'C\'s first, at 5 admissions');
});

test('98-02 16c. AOFORGE_RESOURCES_CPUS stands in for the core count of a spawned gate; a value that is not a positive integer is ignored', (t) => {
  const { h, base } = setup(t, { capacity: clearNow() });
  for (const id of ['tb1', 'tb2', 'tb3']) agents.reserve({ ...base, sessionId: B, toolUseId: id });
  const at = new Date(Date.now() - 30000).toISOString();
  fx.writeAgentRegistry(h.stateDir, fx.agentRegistry({ sessionId: A, agents: { a1: { type: 'general-purpose', started_at: at, last_event_at: at } } }));
  const refused = runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' }), { cpus: undefined, env: { AOFORGE_RESOURCES_CPUS: '4' } }).out;
  assert.match(denyReason(refused), /at the burst cap of 4 \(the core count\)/);
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' }), { cpus: undefined, env: { AOFORGE_RESOURCES_CPUS: '5' } }).out, null, 'a cap of 5 admits the fifth');
  for (const junk of ['0', '-3', '4.5', 'many', '99999']) {
    const r = runWith(h, agentPayload({ sessionId: A, toolUseId: `tj-${junk}` }), { cpus: () => 4, env: { AOFORGE_RESOURCES_CPUS: junk } }).out;
    assert.doesNotMatch(String(denyReason(r) || ''), new RegExp(`burst cap of ${junk}\\b`), `${junk} is ignored`);
  }
});

// ─── Quick 63 (12-31, #197): two gate instances on one Agent call ───

test('quick 63 2c. two gate runs on one Agent call (12-31: 2 agents, ceiling 3) both admit and leave one reservation; a run that refuses the call drops it and the retry is admitted at once; B\'s reservation with the same id is never A\'s', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { h, base, paths } = setup(t, { capacity: clearNow() });
  capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_per_session: 3 }, set_by: A, reason: 'objective 100' });
  for (const id of ['a1', 'a2']) agents.onStart({ ...base, sessionId: A, agentId: id, agentType: 'general-purpose' });
  agents.reserve({ ...base, sessionId: B, toolUseId: 'toolu_dup' });
  const bFile = path.join(paths.agentsDir, `${B}.json`);
  const bBefore = fs.readFileSync(bFile, 'utf-8');
  const pendingA = () => JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8')).pending.map((p) => p.tool_use_id);
  const call = agentPayload({ sessionId: A, toolUseId: 'toolu_dup' });
  assert.equal(runWith(h, call).out, null, 'the first instance admits');
  assert.equal(runWith(h, call).out, null, 'the second instance on the same call admits too (it was refused at "already runs 3")');
  assert.deepEqual(pendingA(), ['toolu_dup']);

  // The same call refused by a run that sees the load over the cores: its reservation goes with the refusal.
  fs.writeFileSync(paths.capacityFile, JSON.stringify(loadedNow()));
  assert.match(denyReason(runWith(h, call).out), /This session runs 2 subagent\(s\); the machine runs 3 across 2 session\(s\)\./);
  assert.deepEqual(pendingA(), []);
  fs.writeFileSync(paths.capacityFile, JSON.stringify(clearNow()));
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 'toolu_retry' })).out, null, 'the retry is admitted at once');
  assert.deepEqual(pendingA(), ['toolu_retry']);
  assert.equal(fs.readFileSync(bFile, 'utf-8'), bBefore, 'B\'s registry, with its own toolu_dup, is untouched');
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
