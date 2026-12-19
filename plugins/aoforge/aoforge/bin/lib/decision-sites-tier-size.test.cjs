'use strict';

// Tests for the model-tier and change-size call sites (quick 49, TRD 49-08): `resolve-model --task`, `init quick`
// and `micro start`. Every test spawns the real `aof-tools` in a temp project, with a fake HOME and state dir and the
// test-only fake-responses file as the only model: nothing here opens a socket (NODE_TEST_CONTEXT is set, so the
// transport never connects) and nothing writes the real ~/.claude/aoforge/state.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const init = require('./init.cjs');
const { MODEL_IDS } = require('./helpers.cjs');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const CLOSED_PORT_URL = 'http://127.0.0.1:11499';

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});

/** probs(pick, p, classes) -> class probabilities: `pick` gets p and the others share the rest. */
function probs(pick, p, classes) {
  const rest = classes.filter((c) => c !== pick);
  return Object.fromEntries(classes.map((c) => [c, c === pick ? p : (1 - p) / rest.length]));
}

const TIERS = ['haiku', 'sonnet', 'opus'];
const SIZES = ['micro', 'quick', 'build'];

/**
 * routes({tier, size, cold}) -> fake-responses routes. `tier` and `size` are [pick, p]; a use case left out has no
 * route, so a request for it fails. The model is loaded unless `cold`.
 */
function routes({ tier, size, cold } = {}) {
  const r = {
    'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
    'GET /api/ps': { status: 200, json: fx.psJson(cold ? [] : ['clef:latest']) },
  };
  if (tier) r['POST /v1/systemone#tier'] = { status: 200, json: fx.systemOneJson({ tier: fx.choiceAnswer(tier[0], probs(tier[0], tier[1], TIERS)) }) };
  if (size) r['POST /v1/systemone#size'] = { status: 200, json: fx.systemOneJson({ size: fx.choiceAnswer(size[0], probs(size[0], size[1], SIZES)) }) };
  return r;
}

/**
 * setup({mode, extra, answers, baseUrl}) -> {root, stateDir, run}. `mode` (off|shadow|on) sets model-tier and
 * change-size; undefined writes no decision section at all. `answers` are the fake model's routes.
 */
function setup({ mode, extra, answers, baseUrl } = {}) {
  const decision = mode === undefined
    ? undefined
    : fx.enabledDecision({ ...(baseUrl ? { baseUrl } : {}), useCases: { 'model-tier': mode, 'change-size': mode } });
  const project = fx.makeProject({ decision, extra });
  const home = fx.makeHome();
  const stateDir = fx.makeTempDir('decision-state-');
  const scratch = fx.makeTempDir('decision-fake-');
  made.push(project, home, stateDir, scratch);
  const responses = answers ? fx.writeFakeResponses(scratch, answers) : null;

  function run(args) {
    const env = { ...process.env, HOME: home, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: stateDir };
    for (const k of ['AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_SKIP_DECISION']) delete env[k];
    if (responses) env.AOFORGE_DECISION_FAKE_RESPONSES = responses;
    return childProcess.spawnSync(process.execPath, [AOF_TOOLS, '--cwd', project.root, ...args], { env, encoding: 'utf8', timeout: 60000 });
  }
  return { root: project.root, stateDir, run };
}

const json = (r) => {
  assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const logFiles = (stateDir) => (fs.existsSync(stateDir) ? fs.readdirSync(stateDir).filter((n) => /^shadow-.*\.jsonl$/.test(n)) : []);
const logRecords = (stateDir) => logFiles(stateDir)
  .flatMap((n) => fs.readFileSync(path.join(stateDir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const jobFiles = (stateDir) => {
  const dir = path.join(stateDir, 'jobs');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
};
const jobsOf = (stateDir) => jobFiles(stateDir).map((n) => JSON.parse(fs.readFileSync(path.join(stateDir, 'jobs', n), 'utf8')));

const withoutTime = ({ timestamp, ...rest }) => rest;
const withoutVolatile = ({ timestamp, runtime_root, ...rest }) => rest; // runtime_root follows HOME, which differs per setup()
const DECISION_FIELDS = ['decision_p', 'decision_tier', 'role_tier'];
const noDecisionFields = (o) => DECISION_FIELDS.every((k) => !(k in o));

const QUALITY = { model_profile: 'quality' }; // executor and the table: opus; codebase-mapper, verifier: sonnet

describe('resolve-model --task with decision off or unavailable (test 1, 8)', () => {
  test('1a. no decision config: --task changes nothing, raw and JSON', () => {
    const s = setup();
    const plainRaw = s.run(['resolve-model', 'executor', '--raw']);
    const taskRaw = s.run(['resolve-model', 'executor', '--task', 'rename a variable', '--raw']);
    assert.equal(taskRaw.status, 0);
    assert.equal(taskRaw.stdout, plainRaw.stdout);
    const plain = s.run(['resolve-model', 'executor']);
    const task = s.run(['resolve-model', 'executor', '--task', 'rename a variable']);
    assert.equal(task.stdout, plain.stdout);
    assert.ok(noDecisionFields(json(task)));
    assert.equal(json(task).tier_source, 'table');
  });

  test('1b. decision enabled with every use case off: --task changes nothing and nothing is written', () => {
    const s = setup({ mode: 'off', answers: routes({ tier: ['opus', 0.9] }) });
    const plain = s.run(['resolve-model', 'executor']);
    const task = s.run(['resolve-model', 'executor', '--task', 'design a new subsystem']);
    assert.equal(task.stdout, plain.stdout);
    assert.deepEqual(logFiles(s.stateDir), []);
    assert.deepEqual(jobFiles(s.stateDir), []);
  });

  test('1c. init quick: no decision fields without a decision config', () => {
    const s = setup();
    const out = json(s.run(['init', 'quick', 'x']));
    assert.ok(!('size_suggestion' in out));
    assert.ok(!('executor_tier_source' in out));
    assert.equal(out.executor_model, s.run(['resolve-model', 'executor', '--raw']).stdout);
    assert.deepEqual(withoutTime(json(s.run(['init', 'quick', 'x']))), withoutTime(out));
  });

  test('1d. micro start: no size_suggestion without a decision config', () => {
    const s = setup();
    const out = json(s.run(['micro', 'start', 'fix typo']));
    assert.equal(out.ok, true);
    assert.ok(!('size_suggestion' in out));
  });

  test('8. mode on against a closed port: the same output as without --task', () => {
    const s = setup({ mode: 'on', baseUrl: CLOSED_PORT_URL });
    const plain = s.run(['resolve-model', 'executor']);
    const task = s.run(['resolve-model', 'executor', '--task', 'rename a variable']);
    assert.equal(task.stdout, plain.stdout);
    assert.ok(noDecisionFields(json(task)));
    const quick = json(s.run(['init', 'quick', 'add a flag']));
    assert.ok(!('size_suggestion' in quick));
    assert.ok(!('executor_tier_source' in quick));
    const micro = json(s.run(['micro', 'start', 'fix typo']));
    assert.equal(micro.ok, true);
    assert.ok(!('size_suggestion' in micro));
  });

  test('8b. mode on, the model answers nothing usable: the table tier', () => {
    const s = setup({ mode: 'on', answers: routes() }); // tags and ps, no #tier route
    const task = json(s.run(['resolve-model', 'executor', '--task', 'rename a variable']));
    assert.equal(task.tier_source, 'table');
    assert.ok(noDecisionFields(task));
  });
});

describe('resolve-model --task in mode on (tests 2-6)', () => {
  test('2. clef answers haiku for the executor: raised to sonnet, with the decision named', () => {
    const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ tier: ['haiku', 0.8] }) });
    const out = json(s.run(['resolve-model', 'executor', '--task', 'rename a variable in one file']));
    assert.equal(out.tier, 'sonnet');
    assert.equal(out.model, 'sonnet');
    assert.equal(out.tier_source, 'decision');
    assert.equal(out.role_tier, 'opus');
    assert.equal(out.decision_tier, 'haiku');
    assert.equal(out.decision_p, 0.8);
    assert.equal(out.agent, 'executor');
    assert.equal(out.model_id, MODEL_IDS.sonnet);
    assert.equal(s.run(['resolve-model', 'executor', '--task', 'rename a variable in one file', '--raw']).stdout, 'sonnet');
  });

  test('3. clef answers opus for --task @file: model inherit, tier opus, decision_p set', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.7] }) });
    fs.writeFileSync(path.join(s.root, 'task.md'), '---\nwave: 1\n---\n<objective>\nDesign a new subsystem across services.\n</objective>\n', 'utf8');
    const out = json(s.run(['resolve-model', 'executor', '--task', '@task.md']));
    assert.equal(out.model, 'inherit');
    assert.equal(out.tier, 'opus');
    assert.equal(out.tier_source, 'decision');
    assert.equal(out.role_tier, 'sonnet');
    assert.equal(out.decision_p, 0.7);
    assert.equal(logRecords(s.stateDir).length, 1);
  });

  test('3b. --task @missing-file is the same as no --task: no decision, no request', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.7] }) });
    const plain = s.run(['resolve-model', 'executor']);
    const out = s.run(['resolve-model', 'executor', '--task', '@no-such-file.md']);
    assert.equal(out.stdout, plain.stdout);
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('3c. an empty --task is the same as no --task', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.7] }) });
    const plain = s.run(['resolve-model', 'executor']);
    assert.equal(s.run(['resolve-model', 'executor', '--task', '']).stdout, plain.stdout);
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('4a. clef answers haiku for codebase-mapper: haiku, below the role tier, with the decision named', () => {
    const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ tier: ['haiku', 0.8] }) });
    const out = json(s.run(['resolve-model', 'codebase-mapper', '--task', 'list the files that import the config module']));
    assert.equal(out.tier, 'haiku');
    assert.equal(out.model, 'haiku');
    assert.equal(out.tier_source, 'decision');
    assert.equal(out.role_tier, 'sonnet');
  });

  for (const agent of ['verifier', 'job-checker']) {
    test(`4b. clef answers haiku for ${agent}: the verdict floor holds`, () => {
      const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ tier: ['haiku', 0.9] }) });
      const out = json(s.run(['resolve-model', agent, '--task', 'check that the file exists']));
      assert.equal(out.tier, 'sonnet');
      assert.equal(out.model, 'sonnet');
      assert.equal(out.decision_tier, 'haiku');
    });
  }

  test('4c. clef may raise a floor agent: opus for the verifier', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.9] }) });
    const out = json(s.run(['resolve-model', 'verifier', '--task', 'judge a cross-subsystem migration']));
    assert.equal(out.tier, 'opus');
    assert.equal(out.model, 'inherit');
  });

  test('4d. an unknown agent keeps its loud fallback and asks nothing', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.9] }) });
    const r = s.run(['resolve-model', 'no-such-agent', '--task', 'do something']);
    const out = json(r);
    assert.equal(out.model, 'sonnet');
    assert.equal(out.unknown_agent, true);
    assert.match(r.stderr, /unknown agent/);
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('5. a model_overrides entry wins: no decision fields and no request', () => {
    const s = setup({ mode: 'on', extra: { model_overrides: { executor: 'haiku' } }, answers: routes({ tier: ['opus', 0.9] }) });
    const out = json(s.run(['resolve-model', 'executor', '--task', 'design a new subsystem']));
    assert.equal(out.tier, 'haiku');
    assert.equal(out.tier_source, 'model_overrides');
    assert.ok(noDecisionFields(out));
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('6. --escalate-from wins: one rung up, no decision fields and no request', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['haiku', 0.9] }) });
    const out = json(s.run(['resolve-model', 'executor', '--escalate-from', 'sonnet', '--task', 'x']));
    assert.equal(out.tier, 'opus');
    assert.equal(out.tier_source, 'escalation');
    assert.ok(noDecisionFields(out));
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('2b. the answer is logged once with its use case', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['sonnet', 0.6] }) });
    json(s.run(['resolve-model', 'executor', '--task', 'add a flag with tests']));
    const recs = logRecords(s.stateDir);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].use_case, 'model-tier');
    assert.equal(recs[0].source, 'on');
    assert.equal(recs[0].value, 'sonnet');
    assert.equal(recs[0].heuristic, 'sonnet');
  });
});

describe('resolve-model --task in shadow (test 7)', () => {
  test('7. shadow: the table tier, no decision fields, one job file', () => {
    const s = setup({ mode: 'shadow', answers: routes({ tier: ['opus', 0.9] }) });
    const plain = json(s.run(['resolve-model', 'executor']));
    const out = json(s.run(['resolve-model', 'executor', '--task', 'design a new subsystem']));
    assert.deepEqual(out, plain);
    assert.equal(out.tier_source, 'table');
    const jobs = jobsOf(s.stateDir);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].use_case, 'model-tier');
    assert.equal(jobs[0].heuristic, 'sonnet');
    assert.deepEqual(logFiles(s.stateDir), []);
  });
});

describe('taskText (the --task argument)', () => {
  const { _taskText: taskText } = init;
  const dir = () => {
    const d = fx.makeTempDir('decision-task-');
    made.push(d);
    return d;
  };

  test('text is returned trimmed; empty, blank and non-strings are empty', () => {
    const d = dir();
    assert.equal(taskText(d, '  rename a variable\n'), 'rename a variable');
    assert.equal(taskText(d, ''), '');
    assert.equal(taskText(d, '   '), '');
    assert.equal(taskText(d, undefined), '');
    assert.equal(taskText(d, 42), '');
  });

  test('@file reads the file relative to cwd: the objective block, else the body without its frontmatter', () => {
    const d = dir();
    fs.writeFileSync(path.join(d, 'a.md'), '---\nwave: 1\nfiles_modified:\n  - x.js\n---\n\n<objective>\nWire the thing.\n</objective>\n\n<context>\nmore\n</context>\n', 'utf8');
    assert.equal(taskText(d, '@a.md'), 'Wire the thing.');
    fs.writeFileSync(path.join(d, 'b.md'), '---\nwave: 1\n---\nJust a body.\n', 'utf8');
    assert.equal(taskText(d, '@b.md'), 'Just a body.');
    fs.writeFileSync(path.join(d, 'c.md'), 'No frontmatter at all.\n', 'utf8');
    assert.equal(taskText(d, '@c.md'), 'No frontmatter at all.');
    assert.equal(taskText(d, `@${path.join(d, 'c.md')}`), 'No frontmatter at all.');
  });

  test('a missing file, a directory and a bare @ are empty', () => {
    const d = dir();
    assert.equal(taskText(d, '@nope.md'), '');
    assert.equal(taskText(d, `@${d}`), '');
    assert.equal(taskText(d, '@'), '');
  });

  test('a file over 64 KiB is read only up to 64 KiB', () => {
    const d = dir();
    fs.writeFileSync(path.join(d, 'big.md'), `${'a'.repeat(70 * 1024)}END`, 'utf8');
    const text = taskText(d, '@big.md');
    assert.ok(text.length <= 64 * 1024);
    assert.ok(!text.includes('END'));
  });
});

describe('help (test 11)', () => {
  test('11. resolve-model --help lists --task', () => {
    const s = setup();
    const r = s.run(['resolve-model', '--help']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /--task <text\|@file>/);
    assert.match(r.stdout, /model-tier/);
  });
});

describe('init quick: model-tier for the executor and change-size (test 9)', () => {
  test('9. mode on: executor_model from clef, executor_tier_source, size_suggestion', () => {
    const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ tier: ['sonnet', 0.6], size: ['quick', 0.7] }) });
    const out = json(s.run(['init', 'quick', 'add a flag']));
    assert.equal(out.executor_model, 'sonnet');
    assert.equal(out.executor_tier_source, 'decision');
    assert.deepEqual(out.size_suggestion, { size: 'quick', p: 0.7 });
    // planner, checker and verifier stay from the role table
    for (const [field, agent] of [['planner_model', 'planner'], ['checker_model', 'job-checker'], ['verifier_model', 'verifier']]) {
      assert.equal(out[field], s.run(['resolve-model', agent, '--raw']).stdout, field);
    }
    assert.equal(out.description, 'add a flag');
    const recs = logRecords(s.stateDir);
    assert.deepEqual(recs.map((r) => r.use_case).sort(), ['change-size', 'model-tier']);
  });

  test('9b. mode on: the model sizes it build and the executor tier agrees with the table: both fields still named', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['sonnet', 0.9], size: ['build', 0.8] }) });
    const out = json(s.run(['init', 'quick', 'replace the storage layer']));
    assert.equal(out.executor_model, 'sonnet');
    assert.equal(out.executor_tier_source, 'decision');
    assert.deepEqual(out.size_suggestion, { size: 'build', p: 0.8 });
  });

  test('9c. clef answers haiku for the executor: init quick keeps it at sonnet', () => {
    const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ tier: ['haiku', 0.9], size: ['micro', 0.9] }) });
    const out = json(s.run(['init', 'quick', 'fix a typo']));
    assert.equal(out.executor_model, 'sonnet');
    assert.deepEqual(out.size_suggestion, { size: 'micro', p: 0.9 });
  });

  test('9d. a model_overrides entry for the executor wins in init quick; the size is still suggested', () => {
    const s = setup({
      mode: 'on', extra: { model_overrides: { executor: 'haiku' } }, answers: routes({ tier: ['opus', 0.9], size: ['quick', 0.7] }),
    });
    const out = json(s.run(['init', 'quick', 'add a flag']));
    assert.equal(out.executor_model, 'haiku');
    assert.ok(!('executor_tier_source' in out));
    assert.deepEqual(out.size_suggestion, { size: 'quick', p: 0.7 });
    assert.deepEqual(logRecords(s.stateDir).map((r) => r.use_case), ['change-size']);
  });

  test('9e. a cold model is waited for in init quick (a CLI one-off): both answers arrive', () => {
    const s = setup({ mode: 'on', extra: QUALITY, answers: routes({ cold: true, tier: ['sonnet', 0.6], size: ['quick', 0.7] }) });
    const out = json(s.run(['init', 'quick', 'add a flag']));
    assert.equal(out.executor_tier_source, 'decision');
    assert.deepEqual(out.size_suggestion, { size: 'quick', p: 0.7 });
  });

  test('9f. init quick without a description asks nothing', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['opus', 0.9], size: ['build', 0.9] }) });
    const out = json(s.run(['init', 'quick']));
    assert.ok(!('size_suggestion' in out));
    assert.ok(!('executor_tier_source' in out));
    assert.deepEqual(logFiles(s.stateDir), []);
  });

  test('9g. a description that starts with @ is text, never a file', () => {
    const s = setup({ mode: 'on', answers: routes({ tier: ['sonnet', 0.6], size: ['quick', 0.7] }) });
    fs.writeFileSync(path.join(s.root, 'notes.md'), 'a file the description must not read', 'utf8');
    const out = json(s.run(['init', 'quick', '@notes.md', 'fix']));
    assert.equal(out.description, '@notes.md fix');
    assert.deepEqual(out.size_suggestion, { size: 'quick', p: 0.7 });
    assert.ok(logRecords(s.stateDir).every((r) => !r.excerpt.includes('must not read')));
  });

  test('9h. shadow: init quick prints no decision fields and queues both questions', () => {
    const s = setup({ mode: 'shadow', answers: routes({ tier: ['opus', 0.9], size: ['build', 0.9] }) });
    const plain = setup();
    const out = json(s.run(['init', 'quick', 'add a flag']));
    assert.deepEqual(withoutVolatile(out), withoutVolatile(json(plain.run(['init', 'quick', 'add a flag']))));
    const jobs = jobsOf(s.stateDir);
    assert.deepEqual(jobs.map((j) => j.use_case).sort(), ['change-size', 'model-tier']);
    assert.equal(jobs.find((j) => j.use_case === 'change-size').heuristic, 'quick');
  });
});

describe('micro start: change-size (test 10)', () => {
  test('10. mode on: ok, size_suggestion build, and the marker is still written', () => {
    const s = setup({ mode: 'on', answers: routes({ size: ['build', 0.6] }) });
    const out = json(s.run(['micro', 'start', 'rename the README heading']));
    assert.equal(out.ok, true);
    assert.deepEqual(out.size_suggestion, { size: 'build', p: 0.6 });
    assert.equal(out.marker.skill, 'micro');
    assert.ok(fs.existsSync(path.join(s.root, '.aoforge', '.skill-active')));
    assert.ok(fs.existsSync(path.join(s.root, '.aoforge', '.micro-description')));
  });

  test('10b. a cold model is not waited for in micro: ok, no suggestion, a warm-up is queued', () => {
    const s = setup({ mode: 'on', answers: routes({ cold: true, size: ['build', 0.6] }) });
    const out = json(s.run(['micro', 'start', 'rename the README heading']));
    assert.equal(out.ok, true);
    assert.ok(!('size_suggestion' in out));
    const recs = logRecords(s.stateDir);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].reason, 'unavailable:cold');
    assert.deepEqual(jobsOf(s.stateDir).map((j) => j.kind), ['warm']);
  });

  test('10c. shadow: micro prints no size_suggestion and queues the question with the micro heuristic', () => {
    const s = setup({ mode: 'shadow', answers: routes({ size: ['build', 0.6] }) });
    const out = json(s.run(['micro', 'start', 'rename the README heading']));
    assert.equal(out.ok, true);
    assert.ok(!('size_suggestion' in out));
    const jobs = jobsOf(s.stateDir);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].use_case, 'change-size');
    assert.equal(jobs[0].heuristic, 'micro');
  });

  test('10d. a refused start (no description) asks nothing', () => {
    const s = setup({ mode: 'on', answers: routes({ size: ['build', 0.6] }) });
    const r = s.run(['micro', 'start']);
    assert.notEqual(r.status, 0);
    assert.deepEqual(logFiles(s.stateDir), []);
  });
});

describe('workflows show the suggestion and never switch on their own (task 2)', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', name), 'utf8');

  test('quick.md parses size_suggestion and executor_tier_source and asks before changing size', () => {
    const md = read('quick.md');
    assert.match(md, /`size_suggestion`/);
    assert.match(md, /`executor_tier_source`/);
    assert.match(md, /local model sizes this as/);
    assert.match(md, /never switch on your own/);
  });

  test('micro.md shows a quick or build suggestion and never re-routes on its own', () => {
    const md = read('micro.md');
    assert.match(md, /`size_suggestion`/);
    assert.match(md, /local model sizes this as/);
    assert.match(md, /never switch on your own/);
  });

  test('execute-objective.md step 3 asks resolve-model executor --task per TRD and keeps the sonnet floor and the model-source note', () => {
    const md = read('execute-objective.md');
    assert.match(md, /resolve-model executor --task @<TRD path>/);
    assert.match(md, /never downgrade executor below sonnet/);
    assert.match(md, /<!-- model-source: resolved_executor_model from executor_model -->/);
    assert.match(md, /task_count/);
  });
});
