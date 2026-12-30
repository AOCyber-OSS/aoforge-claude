'use strict';

/**
 * gate-agents.js (TRD 93-06, cases 9-15 and 17). Fake homes only: the hook runs with HOME pointing at a temp dir,
 * so it never reads the real capacity file, registry or ~/.claude/projects.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const { agentPayload } = require('./__fixtures__/resource-hook-fixtures.js');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');
const agents = require('../aoforge/bin/lib/resources/agents.cjs');
const gate = require('./gate-agents.js');

// TRD 96-05: the gate can now take a light reading; every in-process case passes fake machine seams or a fresh
// capacity file, and this guard records any call that would have reached the real machine.
const realExecGuard = fx.forbidRealExec();

const HOOK = path.join(__dirname, 'gate-agents.js');
const A = fx.SESSION_A.id;
const B = fx.SESSION_B.id;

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
  const run = (payload) => {
    const err = [];
    const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s) });
    return { out, err: err.join('') };
  };
  const spawn = (payload) =>
    spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify(payload),
      env: { PATH: process.env.PATH, HOME: h.home },
      encoding: 'utf-8',
      timeout: 20000,
    });
  return { h, paths, base, run, spawn };
}

function fresh(limits) {
  return fx.capacityFile({ checked_at: new Date().toISOString(), limits });
}

function denyReason(out) {
  assert.ok(out, 'expected a decision');
  assert.equal(out.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  return out.hookSpecificOutput.permissionDecisionReason;
}

test('9. limit 1, no agents: the hook process exits 0 silently and writes one reservation', (t) => {
  const { spawn, paths } = setup(t, { capacity: fresh({ agents_per_session: 1 }) });
  const r = spawn(agentPayload({ toolUseId: 'toolu_x' }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
  const reg = JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8'));
  assert.deepEqual(reg.pending.map((p) => p.tool_use_id), ['toolu_x']);
  assert.deepEqual(reg.agents, {});
});

test('10. limit 1, one running agent: deny naming the count, the limit and the capacity check time', (t) => {
  // Half an hour ago, so the file is never over 24 h old whenever the test runs; HH:MM is local time.
  const when = new Date(Date.now() - 30 * 60000);
  const hhmm = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
  const { run, base } = setup(t, { capacity: fx.capacityFile({ checked_at: when.toISOString() }) });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const reason = denyReason(run(agentPayload()).out);
  assert.equal(
    reason,
    'AOForge agent limit: this session already runs 1 subagent(s); the limit is 1 ' +
      `(capacity check at ${hhmm}: busy, agents_per_session 1: state busy (memory pressure warn)). ` +
      'Wait for one to finish (you are notified when it does), or do this work in this session. ' +
      'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits',
  );
});

test('11. two Agent calls in one message with limit 1: the first passes, the second is denied', (t) => {
  const { run } = setup(t, { capacity: fresh({ agents_per_session: 1 }) });
  assert.equal(run(agentPayload({ toolUseId: 't1' })).out, null);
  assert.match(denyReason(run(agentPayload({ toolUseId: 't2' })).out), /already runs 1 subagent\(s\); the limit is 1/);
});

test('12. a subagent calling Agent (agent_id set) is never gated and nothing is written', (t) => {
  const { run, base, paths } = setup(t, { capacity: fresh({ agents_per_session: 1 }) });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const before = fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8');
  assert.equal(run(agentPayload({ agentId: 'a1' })).out, null);
  assert.equal(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8'), before);
  assert.equal(run({ ...agentPayload(), tool_name: 'Read' }).out, null, 'another tool is never gated');
});

test('13. isolation: session B at its limit never stops session A; A\'s deny counts only A', (t) => {
  const { run, base } = setup(t, { capacity: fresh({ agents_per_session: 2 }) });
  for (const id of ['b1', 'b2', 'b3']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose' });
  assert.equal(run(agentPayload({ sessionId: A, toolUseId: 't1' })).out, null);
  assert.equal(run(agentPayload({ sessionId: A, toolUseId: 't2' })).out, null);
  const reason = denyReason(run(agentPayload({ sessionId: A, toolUseId: 't3' })).out);
  assert.match(reason, /already runs 2 subagent\(s\); the limit is 2/);
  assert.match(denyReason(run(agentPayload({ sessionId: B, toolUseId: 't4' })).out), /already runs 3 subagent\(s\)/);
});

test('14. no capacity file means 1; an idle capacity of 3 allows a third; resources.enabled false never denies', (t) => {
  // TRD 96-05 (named change, was `the limit is 1 (no capacity check yet: default 1)`): no file means a light reading
  // on the spot, here the idle fake Mac (agents_total 17), so the second call is allowed and the reading is taken
  // once; with the reading switched off it is 1 per session, said as such.
  const none = setup(t);
  const m = fx.machineSeams();
  const seamed = (p) => gate.run(p, { home: none.h.home, env: {}, stderr: () => {}, sleepSync: () => {}, ...m });
  assert.equal(seamed(agentPayload({ toolUseId: 't1' })), null);
  assert.equal(seamed(agentPayload({ toolUseId: 't2' })), null);
  assert.equal(m.calls.filter((c) => c.cmd === 'sysctl').length, 1);
  const noRead = setup(t);
  const offRun = (p) => gate.run(p, { home: noRead.h.home, env: { AOFORGE_RESOURCES_NO_REFRESH: '1' }, stderr: () => {} });
  assert.equal(offRun(agentPayload({ toolUseId: 't1' })), null);
  assert.match(denyReason(offRun(agentPayload({ toolUseId: 't2' }))), /the limit is 1 \(no capacity check and no reading \(off\): 1 per session\)/);

  const idle = setup(t, { capacity: fresh({ agents_per_session: 3 }) });
  agents.onStart({ ...idle.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  agents.onStart({ ...idle.base, sessionId: A, agentId: 'a2', agentType: 'general-purpose' });
  assert.equal(idle.run(agentPayload({ toolUseId: 't3' })).out, null);
  assert.match(denyReason(idle.run(agentPayload({ toolUseId: 't4' })).out), /already runs 3 subagent\(s\); the limit is 3/);

  const off = setup(t, { capacity: fresh({ agents_per_session: 1 }), config: { resources: { enabled: false } } });
  agents.onStart({ ...off.base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  assert.equal(off.run(agentPayload()).out, null);
  assert.equal(off.run(agentPayload()).out, null);
});

test('15. a corrupt registry fails open: exit 0, no decision, one stderr line', (t) => {
  const { spawn, paths } = setup(t, { capacity: fresh({ agents_per_session: 1 }) });
  fs.mkdirSync(paths.agentsDir, { recursive: true });
  fs.writeFileSync(path.join(paths.agentsDir, `${A}.json`), '{not json');
  const r = spawn(agentPayload());
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^\[aoforge\] gate-agents skipped: /);
  assert.equal(r.stderr.trim().split('\n').length, 1);
  const bad = spawnSync(process.execPath, [HOOK], { input: 'not json at all', env: { PATH: process.env.PATH, HOME: paths.stateDir }, encoding: 'utf-8' });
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
  const LEDGER = /work-ledger-(?:hook|attention)\.js/;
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

// ─── TRD 96-03: the machine rule (cases 10-12, 15). Every in-process call passes env {}, isAlive and sleepSync. ───

const C = fx.SESSION_C.id;
const D = 'dddddddd-0000-4000-8000-00000000000d';
const SEE = 'See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits';
const WAIT = 'Wait for one to finish (you are notified when it does), or do this work in this session. ';
const AGENTS_TOTAL_REASON = 'agents_total 3: free 3.2 GiB (budget 3.2 - 0.0 running jobs) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 3 more + 0 running';

function hhmmOf(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A capacity file checked 30 min ago with agents_total (the machine rule), and its HH:MM. */
function machineCapacity(agentsTotal = 3) {
  const when = Date.now() - 30 * 60000;
  const reasons = fx.capacityFile().reasons.concat([AGENTS_TOTAL_REASON.replace(/^agents_total 3/, `agents_total ${agentsTotal}`)]);
  return { capacity: fx.capacityFile({ checked_at: new Date(when).toISOString(), limits: { agents_total: agentsTotal, agents_per_session: 1 }, reasons }), at: hhmmOf(when) };
}

const liveAB = (pid) => pid === fx.SESSION_A.claudePid || pid === fx.SESSION_B.claudePid;

function runWith(h, payload, more = {}) {
  const err = [];
  const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s), isAlive: liveAB, sleepSync: () => {}, ...more });
  return { out, err: err.join('') };
}

const lockLeft = (paths) => (fs.existsSync(paths.agentsDir) ? fs.readdirSync(paths.agentsDir).filter((n) => n.startsWith('machine.lock')) : []);

test('96-03 10. machine rule: B runs 2, A runs 1, agents_total 3: A is denied with the machine text; session D\'s first call is allowed', (t) => {
  const { capacity, at } = machineCapacity(3);
  const { h, base, paths } = setup(t, { capacity });
  for (const id of ['b1', 'b2']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose', claudePid: fx.SESSION_B.claudePid });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose', claudePid: fx.SESSION_A.claudePid });
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out);
  assert.equal(
    reason,
    'AOForge agent limit: the machine already runs 3 subagent(s) across 2 session(s), 1 of them in this session; ' +
      `the machine limit is 3 (capacity check at ${at}: busy, ${AGENTS_TOTAL_REASON}). Every session keeps at least 1. ` +
      WAIT +
      SEE,
  );
  const d = runWith(h, agentPayload({ sessionId: D, toolUseId: 'td' }));
  assert.equal(d.out, null);
  assert.equal(d.err, '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${D}.json`), 'utf-8')).pending.length, 1);
  assert.deepEqual(lockLeft(paths), []);
});

test('96-03 11. the ceiling text for an override set by session B; without agents_total the per-session texts stay as today and no machine lock is taken', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { capacity } = machineCapacity(20);
  const { h, base, paths } = setup(t, { capacity });
  const o = capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_per_session: 2 }, set_by: B, reason: 'soak' });
  for (const id of ['a1', 'a2']) agents.onStart({ ...base, sessionId: A, agentId: id, agentType: 'general-purpose' });
  assert.equal(
    denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out),
    `AOForge agent limit: this session already runs 2 subagent(s); the per-session ceiling is 2 (override by ${B} until ${hhmmOf(Date.parse(o.expires_at))}: soak). ` +
      WAIT +
      SEE,
  );
  assert.deepEqual(lockLeft(paths), []);

  // Per session: the same agents and override with a capacity file that has no agents_total.
  const old = setup(t, { capacity: fresh({ agents_per_session: 1 }) });
  capacityLib.writeOverride({ home: old.h.home, env: {} }, { values: { agents_per_session: 2 }, set_by: B, reason: 'soak' });
  for (const id of ['a1', 'a2']) agents.onStart({ ...old.base, sessionId: A, agentId: id, agentType: 'general-purpose' });
  const reason = denyReason(runWith(old.h, agentPayload({ sessionId: A, toolUseId: 't1' })).out);
  assert.match(reason, /^AOForge agent limit: this session already runs 2 subagent\(s\); the limit is 2 \(capacity check at \d\d:\d\d: busy, agents_per_session 1: state busy \(memory pressure warn\); override by bbbbbbbb-/);
  assert.deepEqual(lockLeft(old.paths), [], 'the per-session path never takes the machine lock');
});

test('96-03 12. isolation: B\'s 3 agents count in A\'s machine total, A\'s refusal says 1 of them in this session; B\'s bytes never change; dead C never counts', (t) => {
  const { capacity } = machineCapacity(3);
  const { h, base, paths } = setup(t, { capacity });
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
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out);
  assert.match(reason, /^AOForge agent limit: the machine already runs 4 subagent\(s\) across 2 session\(s\), 1 of them in this session; the machine limit is 3 /);
  agents.onStop({ ...base, sessionId: A, agentId: 'a1' });
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't2' })).out, null, 'A with none running is let through');
  assert.equal(fs.readFileSync(files[B], 'utf-8'), bBefore);
  assert.equal(fs.readFileSync(files[C], 'utf-8'), cBefore);
  // The same machine with agents_total 5: A at 1 is allowed (C's 4 would have made it 8), its second call denied.
  fs.writeFileSync(paths.capacityFile, JSON.stringify(machineCapacity(5).capacity));
  assert.equal(runWith(h, agentPayload({ sessionId: A, toolUseId: 't3' })).out, null, 'machine 3 + A 1 = 4 < 5');
  assert.match(denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't4' })).out), /the machine already runs 5 subagent\(s\) across 2 session\(s\), 2 of them in this session; the machine limit is 5 /);
  assert.deepEqual(lockLeft(paths), []);
});

test('96-03 15. lock busy: a live process holds a fresh machine.lock; the call is admitted with A\'s reservation and exactly one stderr line', (t) => {
  const { capacity } = machineCapacity(3);
  const { h, paths } = setup(t, { capacity });
  const lockPath = path.join(paths.agentsDir, 'machine.lock');
  const bytes = fx.lockFile(lockPath, { pid: fx.SESSION_B.claudePid, token: 'b0b0b0b0b0b0b0b0', at: new Date().toISOString() });
  let slept = 0;
  const r = runWith(h, agentPayload({ sessionId: A, toolUseId: 'tbusy' }), { sleepSync: (ms) => { slept += ms; } });
  assert.equal(r.out, null);
  assert.equal(r.err, `[aoforge] gate-agents: the machine agent lock is busy (held by pid ${fx.SESSION_B.claudePid} for 500 ms); admitted without the machine count\n`);
  assert.ok(slept >= 500);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${A}.json`), 'utf-8')).pending.map((p) => p.tool_use_id), ['tbusy']);
  assert.equal(fs.readFileSync(lockPath, 'utf-8'), bytes);
  assert.deepEqual(lockLeft(paths), ['machine.lock'], 'only the holder\'s lock, no aside file');
});

// ─── TRD 96-04: the configured ceiling and an override of agents_total (cases 11-12) ───

test('96-04 11. a configured max_agents_per_session 1 is the ceiling with machine room left; an override agents_per_session=3 wins over it', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { capacity } = machineCapacity(20);
  const { h, base } = setup(t, { capacity, config: { resources: { max_agents_per_session: 1 } } });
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

test('96-04 12. an override agents_total=4 set by session B: the machine refusal\'s capacity line names it', (t) => {
  const capacityLib = require('../aoforge/bin/lib/resources/capacity.cjs');
  const { capacity } = machineCapacity(20);
  const { h, base } = setup(t, { capacity });
  const o = capacityLib.writeOverride({ home: h.home, env: {} }, { values: { agents_total: 4 }, set_by: B, reason: 'soak' });
  for (const id of ['b1', 'b2', 'b3']) agents.onStart({ ...base, sessionId: B, agentId: id, agentType: 'general-purpose' });
  agents.onStart({ ...base, sessionId: A, agentId: 'a1', agentType: 'general-purpose' });
  const reason = denyReason(runWith(h, agentPayload({ sessionId: A, toolUseId: 't1' })).out);
  assert.match(reason, /the machine already runs 4 subagent\(s\) across 2 session\(s\), 1 of them in this session; the machine limit is 4 \(/);
  assert.ok(reason.includes(`; override by ${B} until ${hhmmOf(Date.parse(o.expires_at))}: soak). Every session keeps at least 1.`), reason);
});

// ─── TRD 96-05: the gate reads inline when there is no check, and refreshes a stale one (cases 10-11) ───

function runSeamed(h, payload, seams, more = {}) {
  const err = [];
  const out = gate.run(payload, { home: h.home, env: {}, stderr: (s) => err.push(s), isAlive: liveAB, sleepSync: () => {}, ...seams, ...more });
  return { out, err: err.join('') };
}

test('96-05 10. no capacity file: the gate takes the reading (agents_total 3); three calls from A and B pass, the fourth is refused naming that check; switched off, 1 per session', (t) => {
  const { h, paths } = setup(t);
  const m = fx.machineSeams({ levelPct: 25 });
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'a1' }), m).out, null);
  assert.equal(runSeamed(h, agentPayload({ sessionId: B, toolUseId: 'b1' }), m).out, null);
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 'a2' }), m).out, null);
  const reason = denyReason(runSeamed(h, agentPayload({ sessionId: B, toolUseId: 'b2' }), m).out);
  const rec = JSON.parse(fs.readFileSync(paths.capacityFile, 'utf-8'));
  assert.equal(rec.limits.agents_total, 3);
  assert.ok(
    reason.startsWith(
      'AOForge agent limit: the machine already runs 3 subagent(s) across 2 session(s), 1 of them in this session; the machine limit is 3 ' +
        `(capacity check at ${hhmmOf(Date.parse(rec.checked_at))}: idle, agents_total 3: free 3.2 GiB`,
    ),
    reason,
  );
  assert.equal(m.calls.filter((c) => c.cmd === 'sysctl').length, 1, 'one reading for the four calls');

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

test('96-05 11. a 2 h old check starts one detached refresh and the decision uses its limits; fresh or locked starts none; a throwing spawn changes nothing', (t) => {
  const twoHoursOld = () => fx.machineCapacityFile({ checked_at: new Date(Date.now() - 2 * 3600000).toISOString() });
  const { h, paths } = setup(t, { capacity: twoHoursOld() });
  const spawns = [];
  const spawnDetached = (cmd, args, o) => spawns.push({ cmd, args, home: o.env.HOME });
  const m = fx.machineSeams();
  assert.equal(runSeamed(h, agentPayload({ sessionId: A, toolUseId: 't1' }), m, { spawnDetached }).out, null);
  assert.equal(spawns.length, 1);
  assert.deepEqual(spawns[0].args.slice(-2), ['resources', 'check']);
  assert.equal(spawns[0].home, h.home);
  assert.equal(m.calls.length, 0, 'a stale check is never re-read inline');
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
  assert.equal(r.out, null, 'machine 1 of 8: allowed whatever the refresh did');
  assert.equal(r.err, '');
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
