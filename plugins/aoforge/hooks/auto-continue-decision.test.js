/**
 * auto-continue-decision.test.js (quick 49, TRD 49-06 task 2): the decision site in auto-continue.js.
 *
 * `decide(payload, deps)` asks the decision client (deps.decide, by default a lazy decideOnce) once, after every
 * cheap check has passed. Mode on and a model answer decide the block; every other result leaves today's regex
 * classifier (announcedAction) in charge. In-process tests use a fake deps.decide; the spawned ones run the hook
 * with a fake-responses file, a temp state dir and a fake HOME, so nothing reaches a socket or the real state.
 */

'use strict';

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/decision-fixtures.cjs');
const store = require('../aoforge/bin/lib/decision-store.cjs');
const { stopPayload, writeSkillMarker } = require('./__fixtures__/stop-fixtures.js');
const { decide, announcedAction, reasonFor, MODEL_REASON } = require('./auto-continue.js');

const HOOK_PATH = path.join(__dirname, 'auto-continue.js');

const ANNOUNCED = 'Tests are green.\n\nWriting the predicate.';
const QUESTION = 'Should I start wave 3?';
const HANDOFF = 'Next: run /aoforge:verify-work 44';
const PLAIN = 'Everything is committed and the suite is green.';

const EXPECTED_MODEL_REASON =
  'AOForge auto-continue (local model): your last message reads as stopping before work you were already doing. ' +
  'Continue in this turn, or ask the user one explicit question. Never use port 8080.';

const made = [];
after(() => {
  fx.cleanup(made);
});

function tmpProject({ marker = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-autocontinue-decision-')));
  made.push(root);
  const planning = path.join(root, '.aoforge');
  fs.mkdirSync(planning, { recursive: true });
  if (marker) writeSkillMarker(planning);
  return { root, planning };
}

/** A fake deps.decide that records its calls and answers with `answer`. */
function fakeDecide(answer) {
  const calls = [];
  const fn = (...args) => {
    calls.push(args);
    if (typeof answer === 'function') return answer(...args);
    return answer;
  };
  fn.calls = calls;
  return fn;
}

const live = () => true;

function run(message, deps) {
  const { root } = tmpProject();
  return decide(stopPayload({ cwd: root, last_assistant_message: message }), { env: {}, cwd: root, markerLive: live, ...deps });
}

describe('model reason', () => {
  test('MODEL_REASON is exported and names the local model and the port rule', () => {
    assert.equal(MODEL_REASON, EXPECTED_MODEL_REASON);
  });
});

describe('without a decision answer the hook is exactly today\'s hook', () => {
  test('12. no deps.decide and no decision config: an announced action blocks, a question and a handoff do not', () => {
    const blocked = run(ANNOUNCED);
    assert.equal(blocked.block, true);
    assert.equal(blocked.reason, reasonFor(announcedAction(ANNOUNCED)));
    assert.equal(run(QUESTION), null);
    assert.equal(run(HANDOFF), null);
    assert.equal(run(PLAIN), null);
  });

  test('12b. a project with the use case switched off, in-process, is also unchanged', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: { 'auto-continue': 'off' } }) });
    made.push(project);
    writeSkillMarker(project.planningDir);
    const out = decide(stopPayload({ cwd: project.root, last_assistant_message: ANNOUNCED }), { env: {}, cwd: project.root, markerLive: live });
    assert.equal(out.reason, reasonFor('Writing the predicate.'));
    assert.equal(decide(stopPayload({ cwd: project.root, last_assistant_message: PLAIN }), { env: {}, cwd: project.root, markerLive: live }), null);
  });

  test('16. a heuristic result changes nothing, even one that disagrees with the regex classifier', () => {
    const agree = fakeDecide({ value: true, source: 'heuristic', mode: 'shadow', reason: 'shadow' });
    assert.equal(run(ANNOUNCED, { decide: agree }).reason, reasonFor('Writing the predicate.'));
    const none = fakeDecide({ value: false, source: 'heuristic', mode: 'off', reason: 'off' });
    assert.equal(run(PLAIN, { decide: none }), null);
    // A heuristic result is never acted on: a (wrong) value true with no announcement stays a stop.
    const wrong = fakeDecide({ value: true, source: 'heuristic', mode: 'shadow', reason: 'shadow' });
    assert.equal(run(PLAIN, { decide: wrong }), null);
    const wrongOff = fakeDecide({ value: false, source: 'heuristic', mode: 'shadow', reason: 'shadow' });
    assert.equal(run(ANNOUNCED, { decide: wrongOff }).reason, reasonFor('Writing the predicate.'));
  });

  test('16b. a fake that throws, or returns nothing usable, leaves today\'s result', () => {
    const boom = fakeDecide(() => { throw new Error('boom'); });
    assert.equal(run(ANNOUNCED, { decide: boom }).reason, reasonFor('Writing the predicate.'));
    assert.equal(run(PLAIN, { decide: boom }), null);
    for (const junk of [null, undefined, 'yes', 7, {}, { value: true }, { source: 'model' }]) {
      const f = fakeDecide(junk);
      assert.equal(run(PLAIN, { decide: f }), null, JSON.stringify(junk));
      assert.equal(run(ANNOUNCED, { decide: f }).reason, reasonFor('Writing the predicate.'), JSON.stringify(junk));
    }
  });
});

describe('mode on and a model answer decides', () => {
  test('13. a model yes with an announced action gives today\'s reason for that action', () => {
    const f = fakeDecide({ value: true, source: 'model', mode: 'on', reason: null, p: 0.9 });
    const out = run(ANNOUNCED, { decide: f });
    assert.equal(out.block, true);
    assert.equal(out.reason, reasonFor('Writing the predicate.'));
  });

  test('14. a model yes with no announced action blocks with the model reason', () => {
    assert.equal(announcedAction(PLAIN), null);
    const f = fakeDecide({ value: true, source: 'model', mode: 'on', reason: null, p: 0.88 });
    const out = run(PLAIN, { decide: f });
    assert.equal(out.block, true);
    assert.equal(out.reason, EXPECTED_MODEL_REASON);
    assert.ok(out.reason.includes('Never use port 8080'));
  });

  test('14b. a model yes on a question the regex vetoes still blocks, with the model reason', () => {
    const f = fakeDecide({ value: true, source: 'model', mode: 'on', reason: null, p: 0.7 });
    assert.equal(run(QUESTION, { decide: f }).reason, EXPECTED_MODEL_REASON);
  });

  test('15. a model no lets the stop through, even for an announced action', () => {
    const f = fakeDecide({ value: false, source: 'model', mode: 'on', reason: null, p: 0.12 });
    assert.equal(run(ANNOUNCED, { decide: f }), null);
    assert.equal(run(PLAIN, { decide: f }), null);
  });

  test('15b. the client is asked once, with the message, no running background task and the regex answer as heuristic', () => {
    const f = fakeDecide({ value: true, source: 'heuristic', mode: 'shadow', reason: 'shadow' });
    const { root, planning } = tmpProject();
    decide(stopPayload({ cwd: root, last_assistant_message: ANNOUNCED }), { env: {}, cwd: root, markerLive: live, decide: f });
    assert.equal(f.calls.length, 1);
    const [planningDir, useCase, input, heuristic] = f.calls[0];
    assert.equal(planningDir, planning);
    assert.equal(useCase, 'auto-continue');
    assert.deepEqual(input, { message: ANNOUNCED, backgroundRunning: false });
    assert.equal(heuristic, true);

    const g = fakeDecide({ value: false, source: 'heuristic', mode: 'shadow', reason: 'shadow' });
    decide(stopPayload({ cwd: root, last_assistant_message: PLAIN }), { env: {}, cwd: root, markerLive: live, decide: g });
    assert.equal(g.calls[0][3], false);
  });
});

describe('17. the client is never asked before the cheap checks have passed', () => {
  const ask = () => fakeDecide({ value: true, source: 'model', mode: 'on', reason: null, p: 0.99 });

  test('no planning directory', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-autocontinue-noplan-')));
    made.push(root);
    const f = ask();
    assert.equal(decide(stopPayload({ cwd: root, last_assistant_message: ANNOUNCED }), { env: {}, cwd: root, markerLive: live, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });

  test('stop_hook_active', () => {
    const { root } = tmpProject();
    const f = ask();
    assert.equal(decide(stopPayload({ cwd: root, stop_hook_active: true, last_assistant_message: ANNOUNCED }), { env: {}, cwd: root, markerLive: live, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });

  test('a non-Stop event', () => {
    const { root } = tmpProject();
    const f = ask();
    const p = stopPayload({ cwd: root, hook_event_name: 'SubagentStop', last_assistant_message: ANNOUNCED });
    assert.equal(decide(p, { env: {}, cwd: root, markerLive: live, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });

  test('a running background task', () => {
    const { root } = tmpProject();
    const f = ask();
    const p = stopPayload({ cwd: root, last_assistant_message: ANNOUNCED, background_tasks: [{ id: 't1', status: 'running' }] });
    assert.equal(decide(p, { env: {}, cwd: root, markerLive: live, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });

  test('a skill marker that is not live', () => {
    const { root } = tmpProject({ marker: false });
    const f = ask();
    assert.equal(decide(stopPayload({ cwd: root, last_assistant_message: ANNOUNCED }), { env: {}, cwd: root, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });

  test('the skip variable', () => {
    const { root } = tmpProject();
    const f = ask();
    const p = stopPayload({ cwd: root, last_assistant_message: ANNOUNCED });
    assert.equal(decide(p, { env: { AOFORGE_SKIP_AUTOCONTINUE: '1' }, cwd: root, markerLive: live, decide: f }), null);
    assert.equal(f.calls.length, 0);
  });
});

// ---------------------------------------------------------------------------
// Spawned hook: the real default decide, the real client, the fake-responses file
// ---------------------------------------------------------------------------

function upRoutes(extra) {
  return {
    'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
    'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
    ...extra,
  };
}

function continueRoutes(p) {
  return upRoutes({ 'POST /v1/systemone#continue': { status: 200, json: fx.systemOneJson({ continue: fx.nounAnswer(p) }) } });
}

function decisionWith(mode) {
  const off = Object.fromEntries(Object.keys(fx.enabledDecision().useCases).map((n) => [n, 'off']));
  return fx.enabledDecision({ useCases: { ...off, 'auto-continue': mode } });
}

function harness({ decision, routes, env: extraEnv, marker = true } = {}) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const filesDir = fx.makeTempDir('decision-fake-');
  made.push(project, home, filesDir);
  if (marker) writeSkillMarker(project.planningDir);
  const stateDir = fx.stateDirIn(home);
  const env = { ...process.env, NODE_TEST_CONTEXT: 'child-v8', HOME: home, AOFORGE_DECISION_STATE_DIR: stateDir };
  delete env.AOFORGE_SKIP_AUTOCONTINUE;
  delete env.AOFORGE_DECISION_BASE_URL;
  delete env.AOFORGE_DECISION_MODEL;
  delete env.AOFORGE_DECISION_FAKE_RESPONSES;
  if (routes) env.AOFORGE_DECISION_FAKE_RESPONSES = fx.writeFakeResponses(filesDir, routes);
  Object.assign(env, extraEnv || {});
  return { project, home, stateDir, env };
}

function runHook(h, message, payloadExtra) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    cwd: h.project.root,
    env: h.env,
    input: JSON.stringify(stopPayload({ cwd: h.project.root, last_assistant_message: message, ...(payloadExtra || {}) })),
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  return r;
}

describe('the spawned hook', () => {
  test('18. mode on, a model yes and a message with no announcement: a block with the model reason', () => {
    const h = harness({ decision: decisionWith('on'), routes: continueRoutes(0.88) });
    const r = runHook(h, PLAIN);
    assert.deepEqual(JSON.parse(r.stdout), { decision: 'block', reason: EXPECTED_MODEL_REASON });
  });

  test('18b. mode on, a model yes and an announced action: today\'s reason for it', () => {
    const h = harness({ decision: decisionWith('on'), routes: continueRoutes(0.88) });
    assert.deepEqual(JSON.parse(runHook(h, ANNOUNCED).stdout), { decision: 'block', reason: reasonFor('Writing the predicate.') });
  });

  test('18c. mode on, a model no: the stop goes through even for an announced action', () => {
    const h = harness({ decision: decisionWith('on'), routes: continueRoutes(0.1) });
    assert.equal(runHook(h, ANNOUNCED).stdout, '');
    const records = store.readRecords(h.stateDir, {});
    assert.equal(records.length, 1);
    assert.equal(records[0].use_case, 'auto-continue');
    assert.equal(records[0].value, false);
  });

  test('18d. the once-guard, a running background task and a missing marker never reach the model', () => {
    const h = harness({ decision: decisionWith('on'), routes: continueRoutes(0.99) });
    assert.equal(runHook(h, PLAIN, { stop_hook_active: true }).stdout, '');
    assert.equal(runHook(h, PLAIN, { background_tasks: [{ id: 't1', status: 'running' }] }).stdout, '');
    assert.equal(fs.existsSync(h.stateDir), false, 'no client was built, so no state was written');

    const bare = harness({ decision: decisionWith('on'), routes: continueRoutes(0.99), marker: false });
    assert.equal(runHook(bare, PLAIN).stdout, '');
    assert.equal(fs.existsSync(bare.stateDir), false);
  });

  test('19. mode on with the model unreachable: the same output as a project with no decision section', () => {
    const down = harness({ decision: decisionWith('on'), routes: {}, env: { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499' } });
    const plain = harness({});
    for (const message of [ANNOUNCED, PLAIN, QUESTION, HANDOFF]) {
      const a = runHook(down, message);
      const b = runHook(plain, message);
      assert.equal(a.stdout, b.stdout, message);
    }
    assert.deepEqual(JSON.parse(runHook(down, ANNOUNCED).stdout), { decision: 'block', reason: reasonFor('Writing the predicate.') });
    assert.equal(runHook(down, PLAIN).stdout, '');
  });

  test('19b. shadow: today\'s output, and one job per asked stop', () => {
    const h = harness({ decision: decisionWith('shadow'), routes: continueRoutes(0.1) });
    assert.deepEqual(JSON.parse(runHook(h, ANNOUNCED).stdout), { decision: 'block', reason: reasonFor('Writing the predicate.') });
    assert.equal(runHook(h, PLAIN).stdout, '');
    const jobsDir = path.join(h.stateDir, 'jobs');
    const jobs = fs.readdirSync(jobsDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(jobsDir, f), 'utf8')));
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs.map((j) => j.use_case), ['auto-continue', 'auto-continue']);
    assert.deepEqual(jobs.map((j) => j.heuristic).sort(), [false, true]);
  });

  test('19c. without a decision section the hook writes no state at all', () => {
    const h = harness({});
    assert.deepEqual(JSON.parse(runHook(h, ANNOUNCED).stdout), { decision: 'block', reason: reasonFor('Writing the predicate.') });
    assert.equal(fs.existsSync(h.stateDir), false);
  });
});
