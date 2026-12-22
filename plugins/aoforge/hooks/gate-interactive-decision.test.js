/**
 * gate-interactive-decision.test.js (quick 49, TRD 49-07 task 2): the interactive-fallback decision site in
 * gate-interactive.js, run as the hook is run, in a child process (standalone and through pre-bash.js).
 *
 * The model is asked only on a pattern hit, before the pending handoff record is written. In mode `on` the command
 * runs (no deny, no pending record) only when the model's P(interactive) is under 0.2; otherwise it is denied and
 * queued exactly as today. With decision off, shadow or unavailable the output is today's.
 *
 * Every hook child gets NODE_TEST_CONTEXT, a fake HOME, a temp decision state dir and no watcher pid file, and reads its
 * model answers from a fake-responses file: no test opens a socket or touches the real ~/.claude/aoforge/state.
 */

'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/decision-fixtures.cjs');

const HOOK = path.join(__dirname, 'gate-interactive.js');
const PRE_BASH = path.join(__dirname, 'pre-bash.js');

const INTERACTIVE = 'ssh-keygen -t ed25519';
const PLAIN = 'ls -la';

const made = [];
after(() => fx.cleanup(made));

function world({ decision, p } = {}) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const scratch = fx.makeTempDir('gate-interactive-decision-');
  made.push(project, home, scratch);
  const w = {
    project: project.root,
    home,
    scratch,
    stateDir: fx.stateDirIn(home),
    guardDir: path.join(scratch, 'guard'),
    pidFile: path.join(home, 'no-such-watcher.pid'),
    pending: path.join(project.root, '.aoforge-handoff', 'pending'),
    responses: null,
  };
  if (p !== undefined) {
    w.responses = fx.writeFakeResponses(scratch, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#interactive': { status: 200, json: fx.systemOneJson({ interactive: fx.nounAnswer(p) }) },
    });
  }
  return w;
}

function childEnv(w) {
  const env = { ...process.env };
  for (const k of ['AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_SKIP_INTERACTIVE_GATE']) delete env[k];
  Object.assign(env, {
    HOME: w.home,
    NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || 'child-v8',
    AOFORGE_DECISION_STATE_DIR: w.stateDir,
    AOFORGE_PROGRESS_GUARD_DIR: w.guardDir, // pre-bash also runs guard-no-progress
    AOFORGE_HANDOFF_PID_FILE: w.pidFile, // no watcher: the deny reason is the paste instruction
  });
  if (w.responses) env.AOFORGE_DECISION_FAKE_RESPONSES = w.responses;
  return env;
}

/** One PreToolUse(Bash) call from the project's directory. -> {stdout, stderr, status, decision}. */
function call(w, command, { script = HOOK, cwd = w.project } = {}) {
  const payload = { session_id: 's1', hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } };
  const r = spawnSync(process.execPath, [script], { cwd, input: JSON.stringify(payload), encoding: 'utf8', env: childEnv(w) });
  let decision = null;
  if (r.stdout && r.stdout.trim()) {
    try { decision = JSON.parse(r.stdout).hookSpecificOutput.permissionDecision || null; } catch { /* not JSON */ }
  }
  return { stdout: r.stdout, stderr: r.stderr, status: r.status, decision };
}

function pendingRecords(w) {
  let names = [];
  try { names = fs.readdirSync(w.pending).filter((n) => n.endsWith('.json')); } catch { return []; }
  return names.map((n) => JSON.parse(fs.readFileSync(path.join(w.pending, n), 'utf8')));
}

function jobs(w) {
  const dir = path.join(w.stateDir, 'jobs');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
  return names.map((n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')));
}

const decisionOn = (extra) => fx.enabledDecision({ useCases: { 'interactive-fallback': 'on' }, ...extra });

describe('gate-interactive decision: unchanged when decision is off or unavailable', () => {
  test('11. no decision config: a pattern hit is denied and queued as today, and no state dir is made', () => {
    const w = world({ p: 0.05 });
    const r = call(w, INTERACTIVE);
    assert.equal(r.status, 0);
    assert.equal(r.decision, 'deny');
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /requires the user's shell/);
    const records = pendingRecords(w);
    assert.equal(records.length, 1);
    assert.equal(records[0].cmd, INTERACTIVE);
    assert.equal(fs.existsSync(w.stateDir), false, 'decision off: nothing is created');
  });

  test('11b. the deny output is identical with and without a decision section that is off', () => {
    const bare = world();
    const off = world({ decision: fx.enabledDecision({ enabled: false, useCases: { 'interactive-fallback': 'on' } }), p: 0.05 });
    const a = call(bare, INTERACTIVE);
    const b = call(off, INTERACTIVE);
    // The handoff id is random; the rest of the output is the same.
    const strip = (r) => r.stdout.replace(/h-[0-9a-f]{8}/g, 'h-ID');
    assert.equal(strip(a), strip(b));
    assert.equal(pendingRecords(off).length, 1);
    assert.equal(fs.existsSync(off.stateDir), false);
  });

  test('16. mode on with the model unreachable (127.0.0.1:11499): today\'s deny and pending record', () => {
    const w = world({ decision: decisionOn({ baseUrl: 'http://127.0.0.1:11499' }) }); // no fake responses: down
    const r = call(w, INTERACTIVE);
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
  });

  test('16b. mode on, the model answers something the adapter cannot read: today\'s deny', () => {
    const w = world({ decision: decisionOn() });
    w.responses = fx.writeFakeResponses(w.scratch, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#interactive': { status: 200, json: { model: 'clef', answers: {}, usage: {} } },
    });
    const r = call(w, INTERACTIVE);
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
  });

  test('16c. no project above the working directory: today\'s deny, and the client is never asked', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-interactive-bare-'));
    made.push(bare);
    const r = call(w, INTERACTIVE, { cwd: bare });
    assert.equal(r.decision, 'deny');
    assert.equal(fs.existsSync(w.stateDir), false);
  });
});

describe('gate-interactive decision: mode on', () => {
  test('12. the model is sure the command is not interactive (p 0.05): it runs, with no deny and no pending record', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const r = call(w, INTERACTIVE);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
    assert.deepEqual(pendingRecords(w), []);
    assert.equal(fs.existsSync(path.join(w.project, '.aoforge-handoff')), false, 'no pending directory either');
  });

  test('13. the model is not sure enough (p 0.25): today\'s deny and pending record', () => {
    const w = world({ decision: decisionOn(), p: 0.25 });
    const r = call(w, INTERACTIVE);
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
  });

  test('13b. the threshold: p exactly 0.2 is still diverted, p just under it runs', () => {
    const at = world({ decision: decisionOn(), p: 0.2 });
    assert.equal(call(at, INTERACTIVE).decision, 'deny');
    assert.equal(pendingRecords(at).length, 1);
    const under = world({ decision: decisionOn(), p: 0.19 });
    const r = call(under, INTERACTIVE);
    assert.equal(r.stdout, '');
    assert.deepEqual(pendingRecords(under), []);
  });

  test('13c. a shell-flow hit is confirmed too (nvm use): p 0.05 runs it', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const r = call(w, 'nvm use 18');
    assert.equal(r.stdout, '');
    assert.deepEqual(pendingRecords(w), []);
  });

  test('14. a command with no pattern hit sends no request and prints nothing', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const r = call(w, PLAIN);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(w.stateDir), false, 'no probe, no request, no log record');
  });

  test('14b. a hit skipped by its own flags is not a hit: no request', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const r = call(w, 'ssh-keygen -t ed25519 -N "" -f /tmp/key');
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(w.stateDir), false);
  });

  test('14c. the hook does not ask the model when AOFORGE_SKIP_INTERACTIVE_GATE=1', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const env = { ...childEnv(w), AOFORGE_SKIP_INTERACTIVE_GATE: '1' };
    const r = spawnSync(process.execPath, [HOOK], {
      cwd: w.project,
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: INTERACTIVE } }),
      encoding: 'utf8',
      env,
    });
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(w.stateDir), false);
  });
});

describe('gate-interactive decision: shadow mode', () => {
  test('15. p 0.05 in shadow: today\'s deny (the heuristic acts), and one job holding the command', () => {
    const w = world({ decision: fx.enabledDecision({ useCases: { 'interactive-fallback': 'shadow' } }), p: 0.05 });
    const r = call(w, INTERACTIVE);
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
    const queued = jobs(w);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].kind, 'shadow');
    assert.equal(queued[0].use_case, 'interactive-fallback');
    assert.equal(queued[0].heuristic, true, 'the rule diverts');
    assert.deepEqual(queued[0].input, { command: INTERACTIVE });
  });

  test('15b. no pattern hit in shadow: no job', () => {
    const w = world({ decision: fx.enabledDecision({ useCases: { 'interactive-fallback': 'shadow' } }) });
    const r = call(w, PLAIN);
    assert.equal(r.stdout, '');
    assert.deepEqual(jobs(w), []);
  });
});

describe('gate-interactive decision: through pre-bash.js', () => {
  test('17. mode on, p 0.05: the merged output has no deny and no pending record is written', () => {
    const w = world({ decision: decisionOn(), p: 0.05 });
    const r = call(w, INTERACTIVE, { script: PRE_BASH });
    assert.equal(r.status, 0);
    assert.equal(r.decision, null);
    assert.equal(r.stdout, '');
    assert.deepEqual(pendingRecords(w), []);
  });

  test('17b. mode on, p 0.25: the merged output carries today\'s deny', () => {
    const w = world({ decision: decisionOn(), p: 0.25 });
    const r = call(w, INTERACTIVE, { script: PRE_BASH });
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
  });

  test('17c. no decision config: pre-bash denies as today', () => {
    const w = world({ p: 0.05 });
    const r = call(w, INTERACTIVE, { script: PRE_BASH });
    assert.equal(r.decision, 'deny');
    assert.equal(pendingRecords(w).length, 1);
    assert.equal(fs.existsSync(w.stateDir), false);
  });
});
