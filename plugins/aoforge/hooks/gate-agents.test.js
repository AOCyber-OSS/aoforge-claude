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
  const none = setup(t);
  assert.equal(none.run(agentPayload({ toolUseId: 't1' })).out, null);
  assert.match(denyReason(none.run(agentPayload({ toolUseId: 't2' })).out), /the limit is 1 \(no capacity check yet: default 1\)/);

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
