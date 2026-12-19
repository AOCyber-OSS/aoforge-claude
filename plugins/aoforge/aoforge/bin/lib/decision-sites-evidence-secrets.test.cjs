'use strict';

// Quick 49, TRD 49-09: the two batch screening sites of the local decision model.
//   summary-evidence    `verify objective-evidence`: a first judgement per must_haves truth, from the SUMMARY alone
//   secret-vs-fixture   `security sweep`: a triage on each Secrets hit (a hit is never removed)
//
// Most cases spawn the real `aof-tools` in a temp project with `NODE_TEST_CONTEXT` and a temp state dir, so the model's
// answers come only from the fake-responses file and nothing reaches the network or the real home. The cases that need
// a counting transport or a different answer per hit run in process: the real client and the real adapters over
// fx.fakeTransport. Token-shaped values are built at run time from parts, so this file holds no value the sweep matches.

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const { decideOnce } = require('./decision-client.cjs');
const evidenceMod = require('./objective-evidence.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const CLOSED_PORT_URL = 'http://127.0.0.1:11499';

const made = [];
after(() => fx.cleanup(made));

// ---- environment ----

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('AOFORGE_DECISION_') || k === 'AOFORGE_SKIP_DECISION') delete env[k];
  }
  return env;
}

/** A spawned process under a test run: fake HOME, temp state dir, optional fake-responses file. */
function spawnEnv({ home, stateDir, responses, extra } = {}) {
  const env = { ...cleanEnv(), NODE_TEST_CONTEXT: 'child-v8', ...(extra || {}) };
  if (home) env.HOME = home;
  if (stateDir) env.AOFORGE_DECISION_STATE_DIR = stateDir;
  if (responses) env.AOFORGE_DECISION_FAKE_RESPONSES = responses;
  return env;
}

function runTools(root, argv, env) {
  const r = spawnSync(process.execPath, [TOOLS, '--cwd', root, ...argv], { encoding: 'utf8', env });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* raw output or an error */ }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

const upRoutes = (post) => ({
  'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
  'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
  ...(post || {}),
});

/** A fresh temp project with a decision section, plus a fake HOME, a state dir and a place for response files. */
function world(decision) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const filesDir = fx.makeTempDir('decision-fake-');
  made.push(project, home, filesDir);
  return { project, root: project.root, planningDir: project.planningDir, home, stateDir: fx.stateDirIn(home), filesDir };
}

function put(root, rel, text) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

const onFor = (useCase) => fx.enabledDecision({ useCases: { [useCase]: 'on' } });
const shadowFor = (useCase) => fx.enabledDecision({ useCases: { [useCase]: 'shadow' } });

function jobFiles(stateDir) {
  const dir = path.join(stateDir, 'jobs');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => path.join(dir, n)) : [];
}

// ---- verify objective-evidence ----

const TRUTHS3 = ['Users can sign in with a password', 'A session cookie is set on sign in', 'Sign out clears the session'];

const trdText = (truths) => `---
objective: 01-auth
requirements: [AUTH-01]
must_haves:
${truths.length ? `  truths:\n${truths.map((t) => `    - "${t}"`).join('\n')}\n` : ''}  artifacts:
    - path: src/auth.js
      provides: sign in
---
<tasks>
<task type="auto"><name>one</name></task>
</tasks>
`;

const SUMMARY_FINAL = `---
duration: 5min
---
# Auth Summary

**Sign in works and sets a session cookie**

## Accomplishments

- Sign in checks the password and sets the cookie
- The cookie is cleared by the sign-out route

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: sign in | \`node --test auth.test.js\` | 0 | PASS |
| 2: cookie | \`node --test cookie.test.js\` | 0 | PASS |

## Self-Check: PASSED
`;

const SUMMARY_CHECKPOINT = `---
duration: 5min
---
# Auth Summary

## Progress

- [x] Task 1: one - abc1234
- [ ] Task 2: two - next step: add the sign-out handler to src/auth.js
`;

/** trds: [{n: '01', truths: [...], summary: text | null}] -> a project with objective 1 holding them. */
function evidenceWorld(decision, trds) {
  const w = world(decision);
  for (const t of trds) {
    put(w.root, `.aoforge/objectives/01-auth/01-${t.n}-flow-TRD.md`, trdText(t.truths));
    if (t.summary) put(w.root, `.aoforge/objectives/01-auth/01-${t.n}-SUMMARY.md`, t.summary);
  }
  put(w.root, 'src/auth.js', 'module.exports = {};\n');
  return w;
}

const TWO_TRDS = [
  { n: '01', truths: TRUTHS3, summary: SUMMARY_FINAL },
  { n: '02', truths: ['Passwords are hashed before storage'], summary: SUMMARY_FINAL },
  { n: '03', truths: [], summary: SUMMARY_FINAL },
];

/** The answers of one fake POST: c1 .. cN with the given probabilities. */
const evidenceAnswers = (ps) => fx.systemOneJson(Object.fromEntries(ps.map((p, i) => [`c${i + 1}`, fx.nounAnswer(p)])));

function responsesFor(w, routes) {
  return fx.writeFakeResponses(w.filesDir, upRoutes(routes));
}

/** The in-process decideOnce: the real client and adapters over a fake transport. */
function viaFake(w, tr) {
  const env = { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: w.stateDir, PATH: process.env.PATH };
  return (planningDir, useCase, input, heuristic, o) => decideOnce(planningDir, useCase, input, heuristic, {
    ...(o || {}), env, home: w.home, deps: { request: tr.request, spawnWorker: () => {}, notify: () => {} },
  });
}

describe('verify objective-evidence: summary-evidence', () => {
  test('1. with no decision config, and with decision skipped or guarded off, the output is the same and has no model fields', () => {
    const base = evidenceWorld(undefined, TWO_TRDS);
    const plain = runTools(base.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: base.home }));
    assert.equal(plain.status, 0, plain.stdout + plain.stderr);
    assert.ok(!('model_unevidenced' in plain.json.rollup));
    assert.ok(plain.json.trds.every((t) => !('model_evidence' in t)));

    const w = evidenceWorld(onFor('summary-evidence'), TWO_TRDS);
    const skipped = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: w.home, stateDir: w.stateDir, extra: { AOFORGE_SKIP_DECISION: '1' } }));
    assert.deepEqual(skipped.json, plain.json);
    // A test run with no state dir reads every mode as off, whatever the config says.
    const guarded = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: w.home }));
    assert.deepEqual(guarded.json, plain.json);
    assert.equal(skipped.stdout, plain.stdout);
    assert.deepEqual(jobFiles(w.stateDir), []);
  });

  test('2. mode on: a model_evidence entry per truth, and the unevidenced truth in the rollup and the prose', () => {
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths: TRUTHS3, summary: SUMMARY_FINAL }]);
    const responses = responsesFor(w, { 'POST /v1/systemone#c1': { status: 200, json: evidenceAnswers([0.9, 0.8, 0.1]) } });
    const env = spawnEnv({ home: w.home, stateDir: w.stateDir, responses });
    const r = runTools(w.root, ['verify', 'objective-evidence', '1'], env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json.trds[0].model_evidence, [
      { truth: TRUTHS3[0], evidenced: true, p: 0.9 },
      { truth: TRUTHS3[1], evidenced: true, p: 0.8 },
      { truth: TRUTHS3[2], evidenced: false, p: 0.1 },
    ]);
    assert.deepEqual(r.json.rollup.model_unevidenced, [`01-01: ${TRUTHS3[2]}`]);
    // The mechanical fields are what they were.
    assert.equal(r.json.rollup.summaries, 1);
    assert.equal(r.json.trds[0].summary.self_check, 'PASSED');

    const raw = runTools(w.root, ['verify', 'objective-evidence', '1', '--raw'], env);
    assert.equal(raw.status, 0, raw.stdout + raw.stderr);
    const lines = raw.stdout.split('\n').filter((l) => l.includes('model_unevidenced'));
    assert.deepEqual(lines, [`model_unevidenced: 01-01: ${TRUTHS3[2]}`]);
  });

  test('2b. a truth cut to 80 characters in the rollup entry, whole in model_evidence', () => {
    const long = `${'Every request that reaches the API is checked for a valid session token '.repeat(2)}and logged`;
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths: [long], summary: SUMMARY_FINAL }]);
    const responses = responsesFor(w, { 'POST /v1/systemone#c1': { status: 200, json: evidenceAnswers([0.2]) } });
    const r = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.equal(r.json.trds[0].model_evidence[0].truth, long);
    assert.equal(r.json.rollup.model_unevidenced[0], `01-01: ${long.slice(0, 80)}`);
  });

  test('2c. a run with every truth evidenced has model_evidence and an empty model_unevidenced', () => {
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths: TRUTHS3, summary: SUMMARY_FINAL }]);
    const responses = responsesFor(w, { 'POST /v1/systemone#c1': { status: 200, json: evidenceAnswers([0.9, 0.9, 0.9]) } });
    const r = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.equal(r.json.trds[0].model_evidence.length, 3);
    assert.deepEqual(r.json.rollup.model_unevidenced, []);
    const raw = runTools(w.root, ['verify', 'objective-evidence', '1', '--raw'], spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.ok(!raw.stdout.includes('model_unevidenced'));
  });

  test('3. six truths are two requests, and the six entries keep the truths order', () => {
    const truths = ['t one', 't two', 't three', 't four', 't five', 't six'];
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths, summary: SUMMARY_FINAL }]);
    const posts = [];
    const tr = fx.fakeTransport(upRoutes({
      'POST /v1/systemone': (req) => {
        posts.push(Object.keys(req.body.questions));
        // The first request (c1-c4) says yes, the second (c1-c2) says no.
        const p = posts.length === 1 ? 0.9 : 0.1;
        return { status: 200, json: evidenceAnswers(Object.keys(req.body.questions).map(() => p)) };
      },
    }));
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: viaFake(w, tr) });
    assert.deepEqual(posts, [['c1', 'c2', 'c3', 'c4'], ['c1', 'c2']]);
    const entries = r.trds[0].model_evidence;
    assert.deepEqual(entries.map((e) => e.truth), truths);
    assert.deepEqual(entries.map((e) => e.evidenced), [true, true, true, true, false, false]);
    assert.deepEqual(r.rollup.model_unevidenced, ['01-01: t five', '01-01: t six']);
  });

  test('3b. a model call asks with a cold wait, and with the SUMMARY text and the truths', () => {
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths: TRUTHS3, summary: SUMMARY_FINAL }]);
    const seen = [];
    const spy = (planningDir, useCase, input, heuristic, o) => {
      seen.push({ planningDir, useCase, input, heuristic, o });
      return { value: heuristic, source: 'heuristic', mode: 'off', reason: 'off', p: null, ms: 0 };
    };
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: spy });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].planningDir, path.join(w.root, '.aoforge'));
    assert.equal(seen[0].useCase, 'summary-evidence');
    assert.deepEqual(seen[0].input.truths, TRUTHS3);
    assert.equal(seen[0].input.summaryText, SUMMARY_FINAL);
    assert.deepEqual(seen[0].heuristic, [true, true, true]);
    assert.equal(seen[0].o.coldWaitMs, 60000);
    assert.ok(!('model_evidence' in r.trds[0]), 'a heuristic answer adds nothing');
    assert.ok(!('model_unevidenced' in r.rollup));
  });

  test('3c. a decision that answers off is asked once, not once per TRD', () => {
    const w = evidenceWorld(onFor('summary-evidence'), TWO_TRDS);
    const order = [];
    const off = (planningDir, useCase, input, heuristic) => {
      order.push(input.truths);
      return { value: heuristic, source: 'heuristic', mode: 'off', reason: 'off', p: null, ms: 0 };
    };
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: off });
    assert.equal(order.length, 1);
    assert.ok(r.trds.every((t) => !('model_evidence' in t)));
  });

  test('3d. with the model answering, every TRD is asked and each carries its own structural heuristic', () => {
    const failed = SUMMARY_FINAL.replace('## Self-Check: PASSED', '## Self-Check: FAILED');
    const noEvidence = SUMMARY_FINAL.replace(/## Task Evidence[\s\S]*?(?=## Self-Check)/, '');
    const emptyRow = SUMMARY_FINAL.replace(/\| 1: sign in[^\n]*\n\| 2: cookie[^\n]*\n/, '| - | - | - | - |\n');
    const trds = [
      { n: '01', truths: ['a', 'b'], summary: failed },
      { n: '02', truths: ['a', 'b'], summary: noEvidence },
      { n: '03', truths: ['a', 'b'], summary: emptyRow },
      { n: '04', truths: ['a', 'b'], summary: SUMMARY_FINAL },
    ];
    const w = evidenceWorld(onFor('summary-evidence'), trds);
    const heuristics = [];
    const answer = (planningDir, useCase, input, heuristic) => {
      heuristics.push(heuristic);
      return { value: [true, true], source: 'model', mode: 'on', reason: null, p: [0.9, 0.9], ms: 1 };
    };
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: answer });
    assert.deepEqual(heuristics, [[false, false], [false, false], [false, false], [true, true]]);
    assert.equal(r.trds.filter((t) => t.model_evidence).length, 4);
  });

  test('3e. an answer of the wrong length is dropped, not attached', () => {
    const w = evidenceWorld(onFor('summary-evidence'), [{ n: '01', truths: TRUTHS3, summary: SUMMARY_FINAL }]);
    const bad = () => ({ value: [true], source: 'model', mode: 'on', reason: null, p: [0.9], ms: 1 });
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: bad });
    assert.ok(!('model_evidence' in r.trds[0]));
    assert.ok(!('model_unevidenced' in r.rollup));
  });

  test('3f. a decideOnce that throws leaves the mechanical output unchanged', () => {
    const w = evidenceWorld(undefined, TWO_TRDS);
    const plain = evidenceMod.evidence(w.root, '1', { decideOnce: () => { throw new Error('boom'); } });
    assert.ok(plain.trds.every((t) => !('model_evidence' in t)));
    assert.ok(!('model_unevidenced' in plain.rollup));
  });

  test('4. a checkpoint-only SUMMARY, a missing SUMMARY and a TRD without truths are never asked', () => {
    const w = evidenceWorld(onFor('summary-evidence'), [
      { n: '01', truths: TRUTHS3, summary: SUMMARY_CHECKPOINT },
      { n: '02', truths: TRUTHS3, summary: null },
      { n: '03', truths: [], summary: SUMMARY_FINAL },
    ]);
    const tr = fx.fakeTransport(upRoutes({ 'POST /v1/systemone': { status: 200, json: evidenceAnswers([0.9, 0.9, 0.9]) } }));
    const r = evidenceMod.evidence(w.root, '1', { decideOnce: viaFake(w, tr) });
    assert.equal(tr.calls.length, 0, 'no probe and no request');
    assert.ok(r.trds.every((t) => !('model_evidence' in t)));
    assert.ok(!('model_unevidenced' in r.rollup));
    assert.deepEqual(r.rollup.checkpoints, ['01-01']);
  });

  test('5. mode on against the closed port 127.0.0.1:11499 gives the output of test 1', () => {
    const base = evidenceWorld(undefined, TWO_TRDS);
    const plain = runTools(base.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: base.home }));
    const w = evidenceWorld(onFor('summary-evidence'), TWO_TRDS);
    const down = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({
      home: w.home, stateDir: w.stateDir, extra: { AOFORGE_DECISION_BASE_URL: CLOSED_PORT_URL },
    }));
    assert.equal(down.status, 0, down.stdout + down.stderr);
    assert.deepEqual(down.json, plain.json);
  });

  test('6. shadow: the same output as test 1, and one job per TRD that has truths and a final SUMMARY', () => {
    const base = evidenceWorld(undefined, TWO_TRDS);
    const plain = runTools(base.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: base.home }));
    const w = evidenceWorld(shadowFor('summary-evidence'), [
      ...TWO_TRDS,
      { n: '04', truths: TRUTHS3, summary: SUMMARY_CHECKPOINT },
    ]);
    const r = runTools(w.root, ['verify', 'objective-evidence', '1'], spawnEnv({ home: w.home, stateDir: w.stateDir }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.json.trds.every((t) => !('model_evidence' in t)));
    assert.ok(!('model_unevidenced' in r.json.rollup));
    const jobs = jobFiles(w.stateDir).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    assert.equal(jobs.length, 2);
    assert.ok(jobs.every((j) => j.kind === 'shadow' && j.use_case === 'summary-evidence'));
    assert.deepEqual(jobs.map((j) => j.input.truths).sort(), [TRUTHS3, ['Passwords are hashed before storage']].sort());
    assert.deepEqual(r.json.trds.slice(0, 3), plain.json.trds);
  });
});

// ---- the agents are told what the new fields mean ----

describe('agent notes', () => {
  const agents = path.join(__dirname, '..', '..', '..', 'agents');
  const read = (name) => fs.readFileSync(path.join(agents, name), 'utf8');

  test('verifier.md names model_evidence and model_unevidenced, and says it never replaces the verifier\'s own reading', () => {
    const t = read('verifier.md');
    assert.ok(t.includes('model_evidence'));
    assert.ok(t.includes('rollup.model_unevidenced'));
    assert.match(t, /never mark a truth verified on it alone/);
  });
});
