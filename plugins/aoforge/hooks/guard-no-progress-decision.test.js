/**
 * guard-no-progress-decision.test.js (quick 49, TRD 49-07 task 1): the no-progress decision site in
 * guard-no-progress.js, run as the hook is run, in a child process (standalone and through pre-bash.js).
 *
 * The model is asked only where the guard fired: at a counter trip (3rd and 5th identical call) and at a run point
 * (every 4th call of one tool's run, arguments varying). In mode `on` it may only soften a trip or add a stderr
 * warning at a run point; with decision off or unavailable the output is today's, byte for byte.
 *
 * Every hook child gets NODE_TEST_CONTEXT, a temp decision state dir, a temp progress-guard dir and a fake HOME,
 * and reads its model answers from a fake-responses file: no test opens a socket or touches the real
 * ~/.claude/aoforge/state.
 */

'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/decision-fixtures.cjs');
const { message } = require('../aoforge/bin/lib/progress-guard.cjs');
const guardStore = require('../aoforge/bin/lib/progress-guard-store.cjs');
const { trailingRun } = require('./guard-no-progress.js');

const HOOK = path.join(__dirname, 'guard-no-progress.js');
const PRE_BASH = path.join(__dirname, 'pre-bash.js');

const SOFTENED = ' (A local model judged these calls as making progress, so this is a warning, not a question.)';
const runPointMessage = (n, tool) => `No-progress guard (local model): your last ${n} ${tool} calls look like the same attempt repeated. Vary the approach or say plainly that you are stuck.`;
const warnText = (tool = 'Bash') => message({ repeats: 3, level: 'warn' }, tool);
const stuckText = (tool = 'Bash') => message({ repeats: 5, level: 'stuck' }, tool);
const askJson = (text) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } });

const made = [];
after(() => fx.cleanup(made));

/** n completed Bash calls in the shape of a Claude Code session transcript (tool_use, then its tool_result). */
function writeTranscript(file, n, command = 'go test ./...') {
  const lines = [];
  for (let i = 0; i < n; i++) {
    const id = `toolu_${i}`;
    lines.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } }));
    lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'FAIL: package not found' }] } }));
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
}

/**
 * A temp project (with `decision` as its config section), fake HOME, state dirs and a 5-call transcript. `p` is the
 * model's P(stuck); with no `p` there is no fake-responses file (the model reads as unavailable).
 */
function world({ decision, p, calls = 5 } = {}) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const scratch = fx.makeTempDir('npg-decision-');
  made.push(project, home, scratch);
  const w = {
    project: project.root,
    home,
    scratch,
    stateDir: fx.stateDirIn(home),
    guardDir: path.join(scratch, 'guard'),
    transcript: path.join(scratch, 'transcript.jsonl'),
    responses: null,
  };
  writeTranscript(w.transcript, calls);
  if (p !== undefined) {
    w.responses = fx.writeFakeResponses(scratch, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#stuck': { status: 200, json: fx.systemOneJson({ stuck: fx.nounAnswer(p) }) },
    });
  }
  return w;
}

function childEnv(w, extra = {}) {
  const env = { ...process.env };
  for (const k of ['AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_SKIP_PROGRESS_GUARD']) delete env[k];
  Object.assign(env, {
    HOME: w.home,
    NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || 'child-v8',
    AOFORGE_DECISION_STATE_DIR: w.stateDir,
    AOFORGE_PROGRESS_GUARD_DIR: w.guardDir,
  });
  if (w.responses) env.AOFORGE_DECISION_FAKE_RESPONSES = w.responses;
  return { ...env, ...extra };
}

/** One PreToolUse(Bash) call. `extra` is merged into the payload; script is the hook or pre-bash.js. */
function call(w, { script = HOOK, command = 'go test ./...', extra = {} } = {}) {
  const payload = {
    session_id: 's1',
    hook_event_name: 'PreToolUse',
    cwd: w.project,
    tool_name: 'Bash',
    tool_input: { command },
    transcript_path: w.transcript,
    ...extra,
  };
  const r = spawnSync(process.execPath, [script], { cwd: w.project, input: JSON.stringify(payload), encoding: 'utf8', env: childEnv(w) });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  return { stdout: r.stdout, stderr: r.stderr };
}

/** n identical calls; returns each call's result. */
function identical(w, n, opts) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(call(w, opts));
  return out;
}

const decisionOn = (extra) => fx.enabledDecision({ useCases: { 'no-progress': 'on' }, ...extra });

describe('trailingRun: the length of the current tool\'s run at the end of the recent calls', () => {
  test('counts the consecutive entries of the tool at the end, and stops at another tool', () => {
    const e = (tool) => ({ sig: 'x', tool });
    assert.equal(trailingRun([e('Bash'), e('Bash'), e('Read'), e('Bash'), e('Bash'), e('Bash')], 'Bash'), 3);
    assert.equal(trailingRun([e('Bash'), e('Bash'), e('Read')], 'Bash'), 0);
    assert.equal(trailingRun([e('Bash')], 'Bash'), 1);
  });

  test('is 0 for no recent calls or a malformed list', () => {
    assert.equal(trailingRun([], 'Bash'), 0);
    assert.equal(trailingRun(undefined, 'Bash'), 0);
    assert.equal(trailingRun([null, { tool: 'Bash' }], 'Bash'), 1);
  });
});

describe('guard-no-progress decision: unchanged when decision is off or unavailable', () => {
  test('1. no decision config: 3 and 5 identical calls give today\'s stderr warning and `ask`, byte for byte, and no state dir', () => {
    const w = world({ p: 0.1 });
    const r = identical(w, 6);
    assert.deepEqual(r.map((x) => x.stdout), ['', '', '', '', askJson(stuckText()), '']);
    assert.deepEqual(r.map((x) => x.stderr), ['', '', `${warnText()}\n`, '', '', '']);
    assert.equal(fs.existsSync(w.stateDir), false, 'decision off: nothing is created');
  });

  test('1b. a disabled decision section behaves the same', () => {
    const w = world({ decision: fx.enabledDecision({ enabled: false, useCases: { 'no-progress': 'on' } }), p: 0.1 });
    const r = identical(w, 5);
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(r[4].stdout, askJson(stuckText()));
    assert.equal(fs.existsSync(w.stateDir), false);
  });

  test('8. mode on with the model unreachable (127.0.0.1:11499): today\'s output at 3 and 5', () => {
    const w = world({ decision: decisionOn({ baseUrl: 'http://127.0.0.1:11499' }) }); // no fake responses: down
    const r = identical(w, 5);
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(r[2].stdout, '');
    assert.equal(r[3].stdout, '', 'the run point at call 4 adds nothing when the model is down');
    assert.equal(r[3].stderr, '');
    assert.equal(r[4].stdout, askJson(stuckText()));
    assert.equal(r[4].stderr, '');
  });

  test('8b. mode on with the model answering something the adapter cannot read: today\'s output', () => {
    const w = world({ decision: decisionOn() });
    w.responses = fx.writeFakeResponses(w.scratch, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#stuck': { status: 200, json: { model: 'clef', answers: {}, usage: {} } },
    });
    const r = identical(w, 5);
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(r[4].stdout, askJson(stuckText()));
  });
});

describe('guard-no-progress decision: mode on at a counter trip', () => {
  test('2. 5th identical call, model says progress (p 0.1): no `ask`, stderr carries the guard message and the local-model sentence', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = identical(w, 5);
    assert.deepEqual(r.map((x) => x.stdout), ['', '', '', '', ''], 'no `ask` anywhere');
    assert.equal(r[4].stderr, `${stuckText()}${SOFTENED}\n`);
  });

  test('3. 3rd identical call, model says progress (p 0.1): no stderr at all, on any of the 4 calls', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = identical(w, 4);
    assert.deepEqual(r.map((x) => x.stderr), ['', '', '', '']);
    assert.deepEqual(r.map((x) => x.stdout), ['', '', '', '']);
    assert.equal(fs.existsSync(w.stateDir), true, 'the model was asked at the trip');
  });

  test('4. 5th identical call, model says stuck (p 0.9): today\'s `ask`, and today\'s warning at the 3rd', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const r = identical(w, 5);
    assert.equal(r[2].stderr, `${warnText()}\n`, 'the 3rd call warns as today');
    assert.equal(r[4].stdout, askJson(stuckText()));
    assert.equal(r[4].stderr, '');
  });

  test('4b. the model\'s boundary: p exactly 0.5 is progress, not stuck', () => {
    const w = world({ decision: decisionOn(), p: 0.5 });
    const r = identical(w, 5);
    assert.equal(r[4].stdout, '');
    assert.equal(r[4].stderr, `${stuckText()}${SOFTENED}\n`);
  });

  test('9. a subagent payload (agent_id) with no agent transcript path: today\'s output and no request', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = identical(w, 5, { extra: { agent_id: 'agent-1' } });
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(r[4].stdout, askJson(stuckText()));
    assert.equal(fs.existsSync(w.stateDir), false, 'the main transcript does not hold a subagent\'s calls: nothing was asked');
  });

  test('9b. a subagent payload with an agent transcript path reads that one, not transcript_path', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const agentTranscript = path.join(w.scratch, 'agent-transcript.jsonl');
    writeTranscript(agentTranscript, 5);
    const r = identical(w, 5, { extra: { agent_id: 'agent-1', agent_transcript_path: agentTranscript, transcript_path: path.join(w.scratch, 'missing.jsonl') } });
    assert.equal(r[4].stdout, '');
    assert.equal(r[4].stderr, `${stuckText()}${SOFTENED}\n`);
  });

  test('9c. with fewer than 3 calls in the window nothing is asked, and today\'s output stands', () => {
    const w = world({ decision: decisionOn(), p: 0.1, calls: 1 }); // 1 completed call + the current one = 2
    const r = identical(w, 3);
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(fs.existsSync(w.stateDir), false, 'not-asked: no request, no log, no health file');
  });

  test('9d. a payload with no transcript path: today\'s output and no request', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = identical(w, 3, { extra: { transcript_path: undefined } });
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(fs.existsSync(w.stateDir), false);
  });
});

describe('guard-no-progress decision: run points (a same-tool run the counter cannot see)', () => {
  const varied = (i) => ({ command: `go test ./pkg${i}/...` });

  test('5. 4 Bash calls with varied arguments, model says stuck (p 0.9): a stderr warning at call 4, never stdout', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const r = [];
    for (let i = 1; i <= 4; i++) r.push(call(w, varied(i)));
    assert.deepEqual(r.map((x) => x.stdout), ['', '', '', ''], 'a run point never asks');
    assert.deepEqual(r.slice(0, 3).map((x) => x.stderr), ['', '', '']);
    assert.equal(r[3].stderr, `${runPointMessage(4, 'Bash')}\n`);
  });

  test('5b. the same run, model says progress (p 0.1): nothing, though the model was asked', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = [];
    for (let i = 1; i <= 4; i++) r.push(call(w, varied(i)));
    assert.deepEqual(r.map((x) => x.stderr), ['', '', '', '']);
    assert.deepEqual(r.map((x) => x.stdout), ['', '', '', '']);
    assert.equal(fs.existsSync(w.stateDir), true, 'the model was asked at the run point');
  });

  test('6. calls 1-3 of a varied same-tool run send no request in mode on', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    for (let i = 1; i <= 3; i++) {
      const r = call(w, varied(i));
      assert.equal(r.stderr, '');
      assert.equal(r.stdout, '');
    }
    assert.equal(fs.existsSync(w.stateDir), false, 'no probe, no request, no log record');
  });

  test('6b. calls 1-3 of a varied run queue no job in shadow', () => {
    const w = world({ decision: fx.enabledDecision({ useCases: { 'no-progress': 'shadow' } }) });
    for (let i = 1; i <= 3; i++) call(w, varied(i));
    assert.equal(fs.existsSync(path.join(w.stateDir, 'jobs')), false);
  });

  test('6c. an 8-call varied run asks at calls 4 and 8 only', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const stderr = [];
    for (let i = 1; i <= 8; i++) stderr.push(call(w, varied(i)).stderr);
    assert.deepEqual(stderr.map((s) => s !== ''), [false, false, false, true, false, false, false, true]);
    assert.equal(stderr[7], `${runPointMessage(8, 'Bash')}\n`);
  });

  test('6d. another tool in the run resets it: no run point at call 4 of Bash after a Read', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    call(w, varied(1));
    call(w, varied(2));
    const read = spawnSync(process.execPath, [HOOK], {
      cwd: w.project,
      input: JSON.stringify({ session_id: 's1', tool_name: 'Read', tool_input: { file_path: 'a.txt' }, transcript_path: w.transcript }),
      encoding: 'utf8',
      env: childEnv(w),
    });
    assert.equal(read.stderr, '');
    call(w, varied(3));
    const fourth = call(w, varied(4));
    assert.equal(fourth.stderr, '', 'the run is 2 Bash calls, not 4');
    assert.equal(fs.existsSync(w.stateDir), false);
  });

  test('6e. a window the 40-call cap has filled is not a run point on every call', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const file = guardStore.sessionFile(w.guardDir, 's1');
    const seed = (n) => guardStore.writeSession(file, {
      guard: { last: 'seeded', streak: 1, recent: Array.from({ length: n }, (_, i) => ({ sig: `s${i}`, tool: 'Bash' })), warnedAt: null },
      updated: Date.now(),
      project: w.project,
    });
    seed(39); // the next call fills the 40-entry window: the run is at least 40 long and its true length is unknown
    const full = call(w, varied(1));
    assert.equal(full.stderr, '');
    assert.equal(fs.existsSync(w.stateDir), false, 'a saturated window never asks');
    seed(35); // the next call makes a run of 36: a run point
    const r36 = call(w, varied(2));
    assert.equal(r36.stderr, `${runPointMessage(36, 'Bash')}\n`);
  });
});

describe('guard-no-progress decision: shadow mode', () => {
  test('7. 5 identical calls: today\'s `ask` (the heuristic acts), and one job per fired point holding the window', () => {
    const w = world({ decision: fx.enabledDecision({ useCases: { 'no-progress': 'shadow' } }), p: 0.1 });
    const r = identical(w, 5);
    assert.equal(r[2].stderr, `${warnText()}\n`);
    assert.equal(r[3].stderr, '');
    assert.equal(r[4].stdout, askJson(stuckText()), 'shadow never changes the output');
    // The trips at calls 3 and 5 and the run point at call 4 each queue one job.
    const jobs = fs.readdirSync(path.join(w.stateDir, 'jobs')).map((n) => JSON.parse(fs.readFileSync(path.join(w.stateDir, 'jobs', n), 'utf8')))
      .sort((a, b) => a.created_at - b.created_at);
    assert.equal(jobs.length, 3);
    assert.deepEqual(jobs.map((j) => j.heuristic), [true, false, true], 'a trip is the counter\'s "stuck", a run point its "no"');
    for (const j of jobs) {
      assert.equal(j.kind, 'shadow');
      assert.equal(j.use_case, 'no-progress');
    }
    const calls = jobs[2].input.calls;
    assert.equal(calls.length, 6, '5 completed transcript calls plus the current one');
    assert.deepEqual(calls[calls.length - 1], { tool: 'Bash', args: { command: 'go test ./...' }, result: '(about to run)' });
    assert.equal(calls[0].result, 'FAIL: package not found');
  });
});

describe('guard-no-progress decision: through pre-bash.js', () => {
  test('10. mode on, model says progress at the 5th identical call: the merged output has no `ask`', () => {
    const w = world({ decision: decisionOn(), p: 0.1 });
    const r = identical(w, 5, { script: PRE_BASH });
    // `go test` is a heavy command, so limit-heavy.js (TRD 93-07) may add its updatedInput to the merged output;
    // what this case proves is that no call carries a permission decision.
    for (const x of r) assert.doesNotMatch(x.stdout, /permissionDecision/, x.stdout);
    assert.ok(r[4].stderr.includes(`${stuckText()}${SOFTENED}`), r[4].stderr);
  });

  test('10b. mode on, model says stuck: the merged output still carries today\'s `ask`', () => {
    const w = world({ decision: decisionOn(), p: 0.9 });
    const r = identical(w, 5, { script: PRE_BASH });
    assert.equal(JSON.parse(r[4].stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(JSON.parse(r[4].stdout).hookSpecificOutput.permissionDecisionReason, stuckText());
  });

  test('10c. no decision config: pre-bash output is today\'s at 3 and 5', () => {
    const w = world({ p: 0.1 });
    const r = identical(w, 5, { script: PRE_BASH });
    assert.equal(r[2].stderr.trim(), warnText());
    assert.equal(JSON.parse(r[4].stdout).hookSpecificOutput.permissionDecision, 'deny');
    assert.equal(fs.existsSync(w.stateDir), false);
  });
});
