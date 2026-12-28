'use strict';

/**
 * track-agents.js (TRD 93-06, case 16). Spawned with HOME at a temp dir; it never prints, never blocks.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const hp = require('./__fixtures__/resource-hook-fixtures.js');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');

const HOOK = path.join(__dirname, 'track-agents.js');
const A = fx.SESSION_A.id;
const B = fx.SESSION_B.id;

function setup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const send = (payload) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify(payload),
      env: { PATH: process.env.PATH, HOME: h.home },
      encoding: 'utf-8',
      timeout: 20000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '', 'track-agents never prints a decision');
    return r;
  };
  const reg = (sid) => JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${sid}.json`), 'utf-8'));
  return { h, paths, send, reg };
}

test('16. SubagentStart adds, SubagentStop removes, PostToolUse(Agent) adds and removes, Stop trims; always silent', (t) => {
  const { send, reg, paths } = setup(t);
  send(hp.subagentStartPayload({ agentId: 'a1' }));
  send(hp.subagentStartPayload({ agentId: 'a2' }));
  assert.deepEqual(Object.keys(reg(A).agents).sort(), ['a1', 'a2']);
  send(hp.subagentStopPayload({ agentId: 'a1' }));
  assert.deepEqual(Object.keys(reg(A).agents), ['a2']);

  send(hp.postAgentPayload({ status: 'async_launched', agentId: 'a3' }));
  assert.deepEqual(Object.keys(reg(A).agents).sort(), ['a2', 'a3']);
  send(hp.postAgentPayload({ status: 'completed', agentId: 'a3' }));
  assert.deepEqual(Object.keys(reg(A).agents), ['a2']);

  send(hp.subagentStartPayload({ sessionId: B, agentId: 'b1' }));
  send(hp.stopPayload({ backgroundTasks: undefined }));
  assert.deepEqual(Object.keys(reg(A).agents), ['a2'], 'no task registry: unchanged');
  send(hp.stopPayload({ backgroundTasks: [] }));
  assert.deepEqual(reg(A).agents, {});
  assert.deepEqual(Object.keys(reg(B).agents), ['b1'], 'A\'s Stop never touches B');

  // Bad input and a corrupt registry: still exit 0 and silent.
  fs.writeFileSync(path.join(paths.agentsDir, `${A}.json`), '{bad');
  const r = send(hp.subagentStartPayload({ agentId: 'a9' }));
  assert.match(r.stderr, /^\[aoforge\] track-agents: /);
  const raw = spawnSync(process.execPath, [HOOK], { input: 'nope', env: { PATH: process.env.PATH, HOME: paths.stateDir }, encoding: 'utf-8' });
  assert.equal(raw.status, 0);
  assert.equal(raw.stdout, '');
});

test('16b. with resources.enabled false nothing is recorded', (t) => {
  const { send, paths } = setup(t);
  fs.mkdirSync(path.dirname(paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(paths.globalConfigFile, JSON.stringify({ resources: { enabled: false } }));
  send(hp.subagentStartPayload({ agentId: 'a1' }));
  assert.equal(fs.existsSync(path.join(paths.agentsDir, `${A}.json`)), false);
});
