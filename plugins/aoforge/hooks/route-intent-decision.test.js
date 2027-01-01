/**
 * route-intent-decision.test.js (quick 49, TRD 49-06 task 1): the two decision sites in route-intent.js,
 * run as the hook is run, in a child process.
 *
 *   routing          the regex router found nothing: clef may add one short, non-obligatory suggestion (mode on)
 *   override-intent  an override phrase is present: clef may refuse to arm the edit override (mode on)
 *
 * Every hook child gets NODE_TEST_CONTEXT, a temp state dir and a fake HOME, and reads its model answers from a
 * fake-responses file: no test opens a socket or touches the real ~/.claude/aoforge/state.
 */

'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/decision-fixtures.cjs');
const store = require('../aoforge/bin/lib/decision-store.cjs');
const { matchIntent, renderDirective } = require('./route-intent.js');

const HOOK_PATH = path.join(__dirname, 'route-intent.js');
const WORKER_PATH = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'decision-worker.cjs');
const CLASSES = ['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none'];

// Prompts the regex router leaves unrouted (asserted below, so a change to INTENT_MAP shows up here).
const UNROUTED = 'please put together a little script that lists the todos';
const ROUTED = 'Fix the login bug';
const OVERRIDE_PROMPT = 'just edit the README typo';
const MENTION_PROMPT = 'the docs say you can just edit files directly, is that right?';

const made = [];
after(() => fx.cleanup(made));

function advisory(skill, p) {
  return `AOForge routing (local model, advisory): this looks like ${skill} work (p=${p}). Use it if it fits; otherwise carry on.`;
}

function upRoutes(extra) {
  return {
    'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
    'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
    ...extra,
  };
}

/** A fake model that answers the routing question with `pick` at probability `p`. */
function routingRoutes(pick, p) {
  const rest = (1 - p) / (CLASSES.length - 1);
  const probs = Object.fromEntries(CLASSES.map((c) => [c, c === pick ? p : rest]));
  return upRoutes({ 'POST /v1/systemone#skill': { status: 200, json: fx.systemOneJson({ skill: fx.choiceAnswer(pick, probs) }) } });
}

/** A fake model that answers the override question with P(true) = p. */
function overrideRoutes(p) {
  return upRoutes({ 'POST /v1/systemone#override': { status: 200, json: fx.systemOneJson({ override: fx.nounAnswer(p) }) } });
}

/** modes: the use-case modes to set on top of "everything off". */
function decisionWith(modes) {
  const off = Object.fromEntries(Object.keys(fx.enabledDecision().useCases).map((n) => [n, 'off']));
  return fx.enabledDecision({ useCases: { ...off, ...modes } });
}

/** A temp project, fake HOME, state dir and hook env. `decision: undefined` writes no decision section. */
function harness({ decision, routes, env: extraEnv } = {}) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const filesDir = fx.makeTempDir('decision-fake-');
  made.push(project, home, filesDir);
  const stateDir = fx.stateDirIn(home);
  const env = { ...process.env, NODE_TEST_CONTEXT: 'child-v8', HOME: home, AOFORGE_DECISION_STATE_DIR: stateDir };
  delete env.AOFORGE_DECISION_BASE_URL;
  delete env.AOFORGE_DECISION_MODEL;
  delete env.AOFORGE_DECISION_FAKE_RESPONSES;
  if (routes) env.AOFORGE_DECISION_FAKE_RESPONSES = fx.writeFakeResponses(filesDir, routes);
  Object.assign(env, extraEnv || {});
  const marker = path.join(project.planningDir, '.edit-override');
  return { project, home, filesDir, stateDir, env, marker };
}

function runHook(h, prompt) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    cwd: h.project.root,
    env: h.env,
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: h.project.root, prompt }),
    encoding: 'utf8',
    timeout: 20000,
  });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  return r;
}

function context(r) {
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}

function jobFiles(h) {
  const dir = path.join(h.stateDir, 'jobs');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f)) : [];
}

test('the prompts these tests rely on are routed (or not) by the regex as assumed', () => {
  assert.deepEqual(matchIntent(UNROUTED, { skillActive: false }), []);
  assert.deepEqual(matchIntent(OVERRIDE_PROMPT, { skillActive: false }), []);
  assert.deepEqual(matchIntent(MENTION_PROMPT, { skillActive: false }), []);
  assert.deepEqual(matchIntent('how do the hooks decide what to route?', { skillActive: false }), []);
  assert.equal(matchIntent(ROUTED, { skillActive: false }).length, 1);
});

describe('routing: asked only when the regex router found nothing', () => {
  test('1. without a decision section (or with it disabled) nothing changes: unrouted is silent, routed is the box', () => {
    const none = harness({});
    const disabled = harness({ decision: { ...fx.enabledDecision(), enabled: false } });
    for (const h of [none, disabled]) {
      assert.equal(runHook(h, UNROUTED).stdout, '');
      assert.equal(fs.existsSync(h.stateDir), false, 'decision off touches no state');
    }
    const a = runHook(none, ROUTED);
    const b = runHook(disabled, ROUTED);
    assert.equal(a.stdout, b.stdout);
    const expected = renderDirective(matchIntent(ROUTED, { skillActive: false }), ROUTED, '.aoforge');
    assert.equal(context(a), expected);
    assert.match(context(a), /OBLIGATORY/);
  });

  test('2. mode on, an unrouted prompt, a confident answer: one advisory line naming the skill, never the box', () => {
    const h = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('quick', 0.83) });
    const r = runHook(h, UNROUTED);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(out), ['hookSpecificOutput']);
    assert.equal(out.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.equal(out.hookSpecificOutput.additionalContext, advisory('/aoforge:quick', '0.83'));
    assert.doesNotMatch(r.stdout, /OBLIGATORY/);
    assert.equal(fs.existsSync(h.marker), false);
  });

  test('2b. every suggested class names its own skill', () => {
    const expected = { micro: 'micro', build: 'build', debug: 'debug', plan: 'plan-objective', verify: 'verify-work', status: 'status' };
    for (const [pick, skill] of Object.entries(expected)) {
      const h = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes(pick, 0.9) });
      assert.equal(context(runHook(h, UNROUTED)), advisory(`/aoforge:${skill}`, '0.90'), pick);
    }
  });

  test('2c. p of exactly 0.5 still suggests', () => {
    const h = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('build', 0.5) });
    assert.equal(context(runHook(h, UNROUTED)), advisory('/aoforge:build', '0.50'));
  });

  test('3. mode on, answer none, or a low-confidence answer: silent', () => {
    const none = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('none', 0.95) });
    assert.equal(runHook(none, UNROUTED).stdout, '');
    const weak = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('build', 0.4) });
    assert.equal(runHook(weak, UNROUTED).stdout, '');
  });

  test('4. mode on, a prompt the regex routes: today\'s box, and no request is made', () => {
    const h = harness({ decision: decisionWith({ routing: 'on' }), routes: upRoutes({}) });
    const r = runHook(h, ROUTED);
    assert.equal(context(r), renderDirective(matchIntent(ROUTED, { skillActive: false }), ROUTED, '.aoforge'));
    assert.equal(fs.existsSync(h.stateDir), false, 'no client was built, so no state was written');
  });

  test('5. shadow: silent for an unrouted prompt, one job queued, and the worker logs at most 120 chars of the prompt', () => {
    const long = `${UNROUTED} ${'and then some more words about it '.repeat(10)}`;
    assert.deepEqual(matchIntent(long, { skillActive: false }), []);
    const h = harness({ decision: decisionWith({ routing: 'shadow' }), routes: routingRoutes('quick', 0.9) });
    const r = runHook(h, long);
    assert.equal(r.stdout, '');
    const jobs = jobFiles(h);
    assert.equal(jobs.length, 1);
    const job = JSON.parse(fs.readFileSync(jobs[0], 'utf8'));
    assert.equal(job.kind, 'shadow');
    assert.equal(job.use_case, 'routing');
    assert.equal(job.heuristic, 'none');
    assert.equal(job.input.prompt, long.trim());
    assert.equal(job.input.skillActive, false);

    // The record the worker writes from that job carries the excerpt only.
    const w = spawnSync(process.execPath, [WORKER_PATH, h.stateDir], { env: h.env, encoding: 'utf8', timeout: 20000 });
    assert.equal(w.status, 0, w.stderr);
    const log = store.readRecords(h.stateDir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].use_case, 'routing');
    assert.equal(log[0].value, 'quick');
    assert.ok(log[0].excerpt.length > 0 && log[0].excerpt.length <= 120, `excerpt is ${log[0].excerpt.length} chars`);
  });

  test('6. mode on with the model unreachable: silent, the same as today', () => {
    const h = harness({
      decision: decisionWith({ routing: 'on' }),
      routes: {},
      env: { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499' },
    });
    const r = runHook(h, UNROUTED);
    assert.equal(r.stdout, '');
    const plain = harness({});
    assert.equal(runHook(plain, UNROUTED).stdout, r.stdout);
  });

  test('11. an interrogative prompt, a slash command or a live skill marker is never sent to the model', () => {
    const h = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('quick', 0.9) });
    assert.equal(runHook(h, 'how do the hooks decide what to route?').stdout, '');
    assert.equal(runHook(h, '/foo please put together a script').stdout, '');
    assert.equal(fs.existsSync(h.stateDir), false);

    fs.writeFileSync(path.join(h.project.planningDir, '.skill-active'), '{}');
    assert.equal(runHook(h, UNROUTED).stdout, '');
    assert.equal(fs.existsSync(h.stateDir), false);
  });

  test('11b. a polite "can you ..." request is an interrogative too: the regex skips it, so is the model', () => {
    const h = harness({ decision: decisionWith({ routing: 'on' }), routes: routingRoutes('quick', 0.9) });
    assert.equal(runHook(h, 'can you tidy the nightly exports into one folder').stdout, '');
    assert.equal(fs.existsSync(h.stateDir), false);
  });
});

describe('override-intent: confirms a phrase, never invents one', () => {
  test('7. mode on, a phrase and a confident yes: the marker is armed, nothing is printed', () => {
    const h = harness({ decision: decisionWith({ 'override-intent': 'on' }), routes: overrideRoutes(0.92) });
    const r = runHook(h, OVERRIDE_PROMPT);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), true);
  });

  test('8. mode on, a phrase that is only a mention (p 0.03): the marker stays unarmed, nothing is printed', () => {
    const h = harness({ decision: decisionWith({ 'override-intent': 'on' }), routes: overrideRoutes(0.03) });
    const r = runHook(h, MENTION_PROMPT);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), false);
  });

  test('8b. p of exactly 0.5 is not a confirmation', () => {
    const h = harness({ decision: decisionWith({ 'override-intent': 'on' }), routes: overrideRoutes(0.5) });
    runHook(h, OVERRIDE_PROMPT);
    assert.equal(fs.existsSync(h.marker), false);
  });

  test('9. mode on, no phrase in the prompt: never armed, and the model is not asked', () => {
    const h = harness({ decision: decisionWith({ 'override-intent': 'on' }), routes: overrideRoutes(0.99) });
    const r = runHook(h, 'please rewrite the changelog wording for the release');
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), false);
    assert.equal(fs.existsSync(h.stateDir), false, 'no request, no job, no record');
  });

  test('10. shadow: the heuristic acts (armed) and one job is queued even when the model would say no', () => {
    const h = harness({ decision: decisionWith({ 'override-intent': 'shadow' }), routes: overrideRoutes(0.03) });
    const r = runHook(h, MENTION_PROMPT);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), true);
    const jobs = jobFiles(h);
    assert.equal(jobs.length, 1);
    const job = JSON.parse(fs.readFileSync(jobs[0], 'utf8'));
    assert.equal(job.use_case, 'override-intent');
    assert.equal(job.heuristic, true);
  });

  test('10b. mode on with the model unreachable: the phrase arms the marker, as today', () => {
    const h = harness({
      decision: decisionWith({ 'override-intent': 'on' }),
      routes: {},
      env: { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499' },
    });
    const r = runHook(h, OVERRIDE_PROMPT);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), true);
  });

  test('10c. without a decision section a phrase arms the marker, as today', () => {
    const h = harness({});
    assert.equal(runHook(h, OVERRIDE_PROMPT).stdout, '');
    assert.equal(fs.existsSync(h.marker), true);
    assert.equal(fs.existsSync(h.stateDir), false);
  });

  test('10d. a prompt with a phrase is asked the override question only, never the routing question', () => {
    const h = harness({
      decision: decisionWith({ routing: 'on', 'override-intent': 'on' }),
      routes: { ...routingRoutes('quick', 0.9), ...overrideRoutes(0.03) },
    });
    const r = runHook(h, MENTION_PROMPT);
    assert.equal(r.stdout, '');
    assert.equal(fs.existsSync(h.marker), false);
    assert.deepEqual(store.readRecords(h.stateDir, {}).map((rec) => rec.use_case), ['override-intent']);
  });
});

describe('a prompt the harness delivered asks the model nothing (quick 68, #204)', () => {
  test('neither question is put to it, and the edit gate stays shut', () => {
    const h = harness({
      decision: decisionWith({ routing: 'on', 'override-intent': 'on' }),
      routes: { ...routingRoutes('quick', 0.83), ...overrideRoutes(0.99) },
    });
    for (const text of [UNROUTED, OVERRIDE_PROMPT, ROUTED]) {
      const r = runHook(h, `Another Claude session sent a message:\n<agent-message from="a1">\n${text}\n</agent-message>`);
      assert.equal(r.stdout, '', text);
    }
    assert.equal(fs.existsSync(h.marker), false);
    assert.equal(fs.existsSync(h.stateDir), false, 'no model was asked, nothing was logged');
  });
});
