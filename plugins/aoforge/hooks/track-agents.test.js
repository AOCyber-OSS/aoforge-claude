'use strict';

/**
 * track-agents.js (TRD 93-06, case 16; TRD 96-02, cases 11-14). Spawned with HOME at a temp dir and no CLAUDE_PID; it
 * never prints, never blocks. In-process cases pass `env`, `exec`, `isAlive` and `now` explicitly: no real `ps`, and
 * never `process.env` (a suite run from a Claude Code Bash carries a real CLAUDE_PID).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const hp = require('./__fixtures__/resource-hook-fixtures.js');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');
const history = require('../aoforge/bin/lib/resources/history.cjs');
const tracker = require('./track-agents.js');

const realExecGuard = fx.forbidRealExec();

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
  // TRD 96-02 case 12: the spawned hook has no CLAUDE_PID, so it never samples and writes no agents history.
  assert.deepEqual(fs.readdirSync(paths.historyDir).filter((n) => n.startsWith('agents-')), []);
});

test('16b. with resources.enabled false nothing is recorded', (t) => {
  const { send, paths } = setup(t);
  fs.mkdirSync(path.dirname(paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(paths.globalConfigFile, JSON.stringify({ resources: { enabled: false } }));
  send(hp.subagentStartPayload({ agentId: 'a1' }));
  assert.equal(fs.existsSync(path.join(paths.agentsDir, `${A}.json`)), false);
});

// ─── TRD 96-02: samples of the session's Claude tree around agent starts and stops ───

const MIB = 1048576;
const NOW = Date.parse('2026-12-28T12:40:00.000Z');

/** An exec answering each ps call with the next Claude tree of `pid` from `mibs` (or failing with `code`). */
function treeExec(pid, mibs, { code = 0 } = {}) {
  let i = 0;
  const exec = (cmd, args) => {
    exec.calls.push({ tool: path.basename(String(cmd)), argv: (args || []).map(String) });
    if (code !== 0) return { status: code, stdout: '', stderr: 'ps: refused', timedOut: false };
    const mib = mibs[Math.min(i++, mibs.length - 1)];
    return { status: 0, stdout: fx.claudeTreePs({ claudePid: pid, claudeMiB: mib }), stderr: '', timedOut: false };
  };
  exec.calls = [];
  return exec;
}

function inProcess(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const errs = [];
  const run = (payload, env, more = {}) =>
    tracker.run(payload, { home: h.home, env, isAlive: () => false, now: () => NOW, stderr: (line) => errs.push(line), ...more });
  const agentLines = () => history.readHistory('agents', { paths, fs, now: () => NOW });
  const reg = (sid) => JSON.parse(fs.readFileSync(path.join(paths.agentsDir, `${sid}.json`), 'utf-8'));
  return { h, paths, run, agentLines, reg, errs };
}

const envOf = (session) => ({ CLAUDE_PID: String(session.claudePid) });

test('96-02 11. with CLAUDE_PID: Start a1, Start a2, Stop a1 write three agents lines; the stop line is (1300 - 500) / 2 = 400 MiB', (t) => {
  const { run, agentLines, errs } = inProcess(t);
  const exec = treeExec(fx.SESSION_A.claudePid, [500, 900, 1300]);
  run(hp.subagentStartPayload({ agentId: 'a1' }), envOf(fx.SESSION_A), { exec });
  run(hp.subagentStartPayload({ agentId: 'a2' }), envOf(fx.SESSION_A), { exec });
  run(hp.subagentStopPayload({ agentId: 'a1' }), envOf(fx.SESSION_A), { exec });
  assert.equal(exec.calls.length, 3);
  const lines = agentLines();
  assert.deepEqual(
    lines.map((l) => [l.event, l.agent_id, l.running, l.tree_rss_bytes / MIB, l.base_bytes / MIB]),
    [
      ['start', 'a1', 1, 500, 500],
      ['start', 'a2', 2, 900, 500],
      ['stop', 'a1', 2, 1300, 500],
    ],
  );
  assert.deepEqual(lines[2], {
    schema: 1,
    at: '2026-12-28T12:40:00.000Z',
    event: 'stop',
    session_id: A,
    agent_id: 'a1',
    agent_type: 'general-purpose',
    claude_pid: fx.SESSION_A.claudePid,
    tree_rss_bytes: 1300 * MIB,
    excluded_rss_bytes: 0,
    running: 2,
    base_bytes: 500 * MIB,
    per_agent_bytes: 400 * MIB,
  });
  assert.deepEqual(errs, []);
});

test('96-02 12. without CLAUDE_PID the registry updates exactly as before, with no ps call and no agents history', (t) => {
  const { run, reg, paths, errs } = inProcess(t);
  const exec = treeExec(fx.SESSION_A.claudePid, [500]);
  run(hp.subagentStartPayload({ agentId: 'a1' }), {}, { exec });
  run(hp.subagentStartPayload({ agentId: 'a2' }), {}, { exec });
  run(hp.subagentStopPayload({ agentId: 'a1' }), {}, { exec });
  assert.deepEqual(Object.keys(reg(A).agents), ['a2']);
  assert.equal(reg(A).rss_base, undefined);
  assert.equal(reg(A).claude_pid, undefined);
  assert.equal(exec.calls.length, 0);
  assert.deepEqual(fs.readdirSync(paths.historyDir).filter((n) => n.startsWith('agents-')), []);
  assert.deepEqual(errs, []);
});

test('96-02 13. failure: ps exiting 1 updates the registry silently with no line; a history dir that is a file gives one stderr line', (t) => {
  const { run, reg, agentLines, errs, paths } = inProcess(t);
  run(hp.subagentStartPayload({ agentId: 'a1' }), envOf(fx.SESSION_A), { exec: treeExec(fx.SESSION_A.claudePid, [], { code: 1 }) });
  assert.deepEqual(Object.keys(reg(A).agents), ['a1']);
  assert.deepEqual(agentLines(), []);
  assert.deepEqual(errs, []);

  fs.rmSync(paths.historyDir, { recursive: true, force: true });
  fs.writeFileSync(paths.historyDir, 'not a dir');
  run(hp.subagentStartPayload({ agentId: 'a2' }), envOf(fx.SESSION_A), { exec: treeExec(fx.SESSION_A.claudePid, [900]) });
  assert.deepEqual(Object.keys(reg(A).agents).sort(), ['a1', 'a2'], 'the registry is updated before the history write');
  assert.equal(errs.length, 1);
  assert.match(errs[0], /^\[aoforge\] track-agents: \S.*\n$/);
});

test('96-02 14. isolation: A\'s stop uses A\'s 500 MiB base, B\'s uses B\'s 300; B\'s calls never touch A\'s registry; the cost pools both', (t) => {
  const { run, paths, agentLines } = inProcess(t);
  const execA = treeExec(fx.SESSION_A.claudePid, [500, 900, 1300]);
  const execB = treeExec(fx.SESSION_B.claudePid, [300, 700]);
  run(hp.subagentStartPayload({ agentId: 'a1' }), envOf(fx.SESSION_A), { exec: execA });
  run(hp.subagentStartPayload({ agentId: 'a2' }), envOf(fx.SESSION_A), { exec: execA });
  const fileA = path.join(paths.agentsDir, `${A}.json`);
  const bytesA = fs.readFileSync(fileA, 'utf-8');
  const mtimeA = fs.statSync(fileA).mtimeMs;
  run(hp.subagentStartPayload({ sessionId: B, agentId: 'b1' }), envOf(fx.SESSION_B), { exec: execB });
  run(hp.subagentStopPayload({ sessionId: B, agentId: 'b1' }), envOf(fx.SESSION_B), { exec: execB });
  assert.equal(fs.readFileSync(fileA, 'utf-8'), bytesA);
  assert.equal(fs.statSync(fileA).mtimeMs, mtimeA);
  run(hp.subagentStopPayload({ agentId: 'a1' }), envOf(fx.SESSION_A), { exec: execA });

  const stops = agentLines().filter((l) => l.event === 'stop');
  assert.deepEqual(
    stops.map((l) => [l.session_id, l.claude_pid, l.base_bytes / MIB, l.running, l.per_agent_bytes / MIB]),
    [
      [B, fx.SESSION_B.claudePid, 300, 1, 400],
      [A, fx.SESSION_A.claudePid, 500, 2, 400],
    ],
  );
  const { agentCostStats } = require('../aoforge/bin/lib/resources/agent-cost.cjs');
  assert.deepEqual(agentCostStats(agentLines(), { now: NOW }), { n: 2, p50: null, p90: null, sessions: { [B]: 1, [A]: 1 } });
});

// ─── Quick 63 (12-31, #197): a stopped agent with no transcript is judged by its task output file ───

test('quick 63 2e. async_launched records the task output file; with no transcript found, a fresh output file keeps an agent counted past staleMinutes of registry silence and an idle one lets it go; B\'s registry is never touched', (t) => {
  const { h, paths, run, reg } = inProcess(t);
  const agentsLib = require('../aoforge/bin/lib/resources/agents.cjs');
  const tasks = path.join(h.home, 'tmp', 'claude-501', '-wt', A, 'tasks');
  fs.mkdirSync(tasks, { recursive: true });
  const outputOf = (id, minAfterNow) => {
    const file = path.join(tasks, `${id}.output`);
    fs.writeFileSync(file, '{"type":"assistant"}\n');
    const when = new Date(NOW + minAfterNow * 60000);
    fs.utimesSync(file, when, when);
    return file;
  };
  const launched = (id, outputFile, sessionId = A) => {
    const p = hp.postAgentPayload({ sessionId, status: 'async_launched', agentId: id });
    p.tool_response.outputFile = outputFile;
    return run(p, {});
  };
  const busy = outputOf('busy', 195);
  const idle = outputOf('idle', 0);
  run(hp.subagentStartPayload({ agentId: 'busy' }), {});
  launched('busy', busy);
  launched('idle', idle);
  launched('junk', '/tmp/not-a-task-file.txt');
  assert.deepEqual([reg(A).agents.busy.output_file, reg(A).agents.idle.output_file, reg(A).agents.junk.output_file], [busy, idle, undefined]);

  run(hp.subagentStartPayload({ sessionId: B, agentId: 'b1' }), {});
  const bBefore = fs.readFileSync(path.join(paths.agentsDir, `${B}.json`), 'utf-8');
  const later = NOW + 200 * 60000;
  const live = agentsLib.liveCount({ paths, fs, now: () => later, sessionId: A, staleMinutes: 180 });
  assert.deepEqual(live.agents.map((a) => a.id), ['busy'], 'idle (output file 200 min old) and junk (no file, 200 min silent) are gone');
  assert.equal(fs.readFileSync(path.join(paths.agentsDir, `${B}.json`), 'utf-8'), bBefore);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
