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
const sweepMod = require('./security-sweep.cjs');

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

// ---- security sweep ----

// Values the sweep matches, built at run time. REAL looks like a credential; FIXTURE is a placeholder.
const REAL_VALUE = ['Zq9Rt7', 'LmP2xV4w', 'Hd8Kc3Yb'].join('');
const FIXTURE_VALUE = ['dummy', '-', 'value', '-', 'for', '-', 'tests'].join('');
const TOKEN_VALUE = ['sk', '-', 'x'.repeat(40)].join('');

const passwordLine = (value) => `const password = "${value}";\n`;

function sweepWorld(decision, files) {
  const w = world(decision);
  for (const [rel, text] of Object.entries(files)) put(w.root, rel, text);
  return w;
}

const sweepArgs = ['security', 'sweep', '--focus', 'secrets-and-code'];

function secretHits(json) {
  return json.checks.filter((c) => c.category === 'Secrets').flatMap((c) => c.hits);
}

function secretAnswer(p) {
  return { status: 200, json: fx.systemOneJson({ real: fx.nounAnswer(p) }) };
}

describe('security sweep: secret-vs-fixture', () => {
  const TWO_SECRETS = {
    'src/config.js': passwordLine(REAL_VALUE) + `const apiToken = "${TOKEN_VALUE}";\n`,
    'tests/fixtures/sample.js': passwordLine(FIXTURE_VALUE),
  };

  test('7. with no decision config the raw lines are exactly what the sweep prints today, and nothing about triage', () => {
    const w = sweepWorld(undefined, TWO_SECRETS);
    const r = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.split('\n');
    assert.equal(lines[0], 'security sweep: focus secrets-and-code, 2 files scanned');
    assert.ok(lines.includes('[Secrets] src/config.js:1 const password = [REDACTED]'), r.stdout);
    assert.ok(lines.includes('[Secrets] tests/fixtures/sample.js:1 const password = [REDACTED]'), r.stdout);
    assert.ok(!r.stdout.includes('triage'));
    assert.ok(!r.stdout.includes(REAL_VALUE) && !r.stdout.includes(FIXTURE_VALUE) && !r.stdout.includes(TOKEN_VALUE));
    // Skipped, shadow-less and guarded runs print the same bytes.
    const skipped = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home, stateDir: w.stateDir, extra: { AOFORGE_SKIP_DECISION: '1' } }));
    assert.equal(skipped.stdout, r.stdout);
    const j = runTools(w.root, sweepArgs, spawnEnv({ home: w.home }));
    assert.ok(secretHits(j.json).every((h) => !('triage' in h) && !('triage_p' in h)));
    assert.ok(!('triage_skipped' in j.json));
  });

  test('8. mode on: a fixture-looking line is likely-fixture, a real-looking one likely-real; the redacted text stays', () => {
    const a = sweepWorld(onFor('secret-vs-fixture'), { 'tests/fixtures/sample.js': passwordLine(FIXTURE_VALUE) });
    const respA = responsesFor(a, { 'POST /v1/systemone#real': secretAnswer(0.05) });
    const envA = spawnEnv({ home: a.home, stateDir: a.stateDir, responses: respA });
    const fixture = runTools(a.root, sweepArgs, envA);
    assert.equal(fixture.status, 0, fixture.stdout + fixture.stderr);
    const [hit] = secretHits(fixture.json);
    assert.equal(hit.file, 'tests/fixtures/sample.js');
    assert.equal(hit.text, 'const password = [REDACTED]');
    assert.equal(hit.triage, 'likely-fixture');
    assert.equal(hit.triage_p, 0.05);
    const rawA = runTools(a.root, [...sweepArgs, '--raw'], envA);
    assert.ok(rawA.stdout.split('\n').includes('[Secrets] tests/fixtures/sample.js:1 const password = [REDACTED] (triage: likely fixture, p=0.05)'), rawA.stdout);

    const b = sweepWorld(onFor('secret-vs-fixture'), { 'src/config.js': passwordLine(REAL_VALUE) });
    const respB = responsesFor(b, { 'POST /v1/systemone#real': secretAnswer(0.93) });
    const envB = spawnEnv({ home: b.home, stateDir: b.stateDir, responses: respB });
    const real = runTools(b.root, sweepArgs, envB);
    const [realHit] = secretHits(real.json);
    assert.equal(realHit.triage, 'likely-real');
    assert.equal(realHit.triage_p, 0.93);
    assert.equal(realHit.text, 'const password = [REDACTED]');
    const rawB = runTools(b.root, [...sweepArgs, '--raw'], envB);
    assert.ok(rawB.stdout.split('\n').includes('[Secrets] src/config.js:1 const password = [REDACTED] (triage: likely real, p=0.93)'), rawB.stdout);
    // Neither the raw value nor the raw line reaches either output.
    for (const out of [fixture.stdout, rawA.stdout, real.stdout, rawB.stdout]) {
      assert.ok(!out.includes(REAL_VALUE) && !out.includes(FIXTURE_VALUE));
    }
  });

  test('8b. in one sweep each hit gets its own answer; no hit is removed or reordered; the raw line goes only to the request', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    const bodies = [];
    const tr = fx.fakeTransport(upRoutes({
      'POST /v1/systemone': (req) => {
        const body = JSON.stringify(req.body);
        bodies.push(body);
        return secretAnswer(body.includes('tests/fixtures') ? 0.04 : 0.95);
      },
    }));
    const base = sweepMod.sweep({ root: w.root, focus: 'secrets-and-code' });
    const before = JSON.parse(JSON.stringify(base));
    const result = sweepMod.triage(JSON.parse(JSON.stringify(base)), w.root, { decideOnce: viaFake(w, tr) });
    const hits = secretHits(result);
    // The same hits in the same order, with only the two triage fields added.
    const stripped = secretHits(JSON.parse(JSON.stringify(result))).map(({ triage, triage_p, ...rest }) => rest);
    assert.deepEqual(stripped, secretHits(before));
    assert.equal(hits.length, 3);
    const byFile = Object.fromEntries(hits.map((h) => [`${h.file}:${h.line}`, h.triage]));
    assert.equal(byFile['tests/fixtures/sample.js:1'], 'likely-fixture');
    assert.equal(byFile['src/config.js:1'], 'likely-real');
    assert.equal(byFile['src/config.js:2'], 'likely-real');
    // The request carried the line read from the file; the result never did.
    assert.equal(bodies.length, 3);
    assert.ok(bodies.some((b) => b.includes(REAL_VALUE)), 'the request holds the raw line');
    assert.ok(!JSON.stringify(result).includes(REAL_VALUE));
    assert.ok(!JSON.stringify(result).includes(TOKEN_VALUE));
    assert.ok(tr.calls.every((c) => c.url.startsWith('http://127.0.0.1:')));
  });

  test('9. a non-Secrets hit is never asked about and carries no triage', () => {
    const files = {
      'src/db.js': 'const rows = query("SELECT * FROM t WHERE id = " + id + " AND ok = 1");\n',
      'src/config.js': passwordLine(REAL_VALUE),
    };
    const w = sweepWorld(onFor('secret-vs-fixture'), files);
    const responses = responsesFor(w, { 'POST /v1/systemone#real': secretAnswer(0.93) });
    const r = runTools(w.root, sweepArgs, spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const injection = r.json.checks.find((c) => c.id === 'sql-injection').hits;
    assert.equal(injection.length, 1);
    assert.ok(!('triage' in injection[0]) && !('triage_p' in injection[0]));
    assert.equal(secretHits(r.json).length, 1);
    assert.equal(secretHits(r.json)[0].triage, 'likely-real');

    // And in process: one request for the one Secrets hit, none for the injection hit.
    const wp = sweepWorld(onFor('secret-vs-fixture'), files);
    const tr = fx.fakeTransport(upRoutes({ 'POST /v1/systemone': secretAnswer(0.93) }));
    sweepMod.triage(sweepMod.sweep({ root: wp.root, focus: 'secrets-and-code' }), wp.root, { decideOnce: viaFake(wp, tr) });
    assert.equal(tr.calls.filter((c) => c.method === 'POST').length, 1);
  });

  test('10. 45 secret hits: 40 are triaged and triage_skipped says 5', () => {
    const lines = Array.from({ length: 45 }, (_, i) => `const password = "${REAL_VALUE}${i}";`).join('\n') + '\n';
    const w = sweepWorld(onFor('secret-vs-fixture'), { 'src/many.js': lines });
    const responses = responsesFor(w, { 'POST /v1/systemone#real': secretAnswer(0.9) });
    const r = runTools(w.root, sweepArgs, spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const hits = secretHits(r.json);
    assert.equal(hits.length, 45);
    assert.equal(hits.filter((h) => h.triage).length, 40);
    assert.deepEqual(hits.slice(0, 40).every((h) => h.triage === 'likely-real'), true);
    assert.equal(r.json.triage_skipped, 5);
    const raw = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home, stateDir: w.stateDir, responses }));
    assert.ok(/5 Secrets hits were not triaged/.test(raw.stdout), raw.stdout);
  });

  test('10b. an answer that is not a model answer stops the asking and adds no field', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    const seen = [];
    const down = (...a) => {
      seen.push(a[2].file);
      return { value: true, source: 'heuristic', mode: 'on', reason: 'unavailable:down', p: null, ms: 1 };
    };
    const result = sweepMod.triage(sweepMod.sweep({ root: w.root, focus: 'secrets-and-code' }), w.root, { decideOnce: down });
    assert.equal(seen.length, 1, 'a down model is asked once, not once per hit');
    assert.ok(secretHits(result).every((h) => !('triage' in h)));
    assert.ok(!('triage_skipped' in result));
  });

  test('10c. a hit whose file cannot be read (not-asked) is skipped and the next hit is still asked', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    let n = 0;
    const answers = () => {
      n += 1;
      return n === 1
        ? { value: true, source: 'heuristic', mode: 'on', reason: 'not-asked', p: null, ms: 0 }
        : { value: false, source: 'model', mode: 'on', reason: null, p: 0.1, ms: 1 };
    };
    const result = sweepMod.triage(sweepMod.sweep({ root: w.root, focus: 'secrets-and-code' }), w.root, { decideOnce: answers });
    const hits = secretHits(result);
    assert.equal(n, 3);
    assert.ok(!('triage' in hits[0]));
    assert.equal(hits[1].triage, 'likely-fixture');
  });

  test('10d. a project with no planning directory gets no triage and no request', () => {
    const root = fx.makeTempDir('decision-bare-');
    made.push(root);
    put(root, 'src/config.js', passwordLine(REAL_VALUE));
    let asked = 0;
    const result = sweepMod.triage(sweepMod.sweep({ root, focus: 'secrets-and-code' }), root, {
      decideOnce: () => { asked += 1; return { value: true, source: 'model', mode: 'on', reason: null, p: 0.9, ms: 0 }; },
    });
    assert.equal(asked, 0);
    assert.ok(secretHits(result).every((h) => !('triage' in h)));
  });

  test('10e. sweep() itself stays pure: it never adds a triage field', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    const result = sweepMod.sweep({ root: w.root, focus: 'secrets-and-code' });
    assert.ok(secretHits(result).every((h) => !('triage' in h)));
    assert.ok(!('triage_skipped' in result));
  });

  test('11. shadow: the same output as today, and job files that name file and line but never the secret value', () => {
    const w = sweepWorld(shadowFor('secret-vs-fixture'), TWO_SECRETS);
    const plain = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home }));
    const r = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home, stateDir: w.stateDir }));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout, plain.stdout);
    const rj = runTools(w.root, sweepArgs, spawnEnv({ home: w.home, stateDir: w.stateDir }));
    assert.ok(secretHits(rj.json).every((h) => !('triage' in h)));
    const files = jobFiles(w.stateDir);
    assert.ok(files.length >= 3, `one job per Secrets hit, got ${files.length}`);
    const jobs = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    assert.ok(jobs.every((j) => j.use_case === 'secret-vs-fixture' && typeof j.input.file === 'string' && Number.isInteger(j.input.line)));
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const secret of [REAL_VALUE, FIXTURE_VALUE, TOKEN_VALUE]) assert.ok(!text.includes(secret), `${path.basename(f)} holds a secret value`);
    }
    // No shadow-log record carries one either.
    const logs = fs.existsSync(w.stateDir) ? fs.readdirSync(w.stateDir).filter((n) => n.startsWith('shadow-')) : [];
    for (const n of logs) {
      const text = fs.readFileSync(path.join(w.stateDir, n), 'utf8');
      for (const secret of [REAL_VALUE, FIXTURE_VALUE, TOKEN_VALUE]) assert.ok(!text.includes(secret));
    }
  });

  test('12. mode on against the closed port 127.0.0.1:11499 prints today\'s output', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    const plain = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({ home: w.home }));
    const down = runTools(w.root, [...sweepArgs, '--raw'], spawnEnv({
      home: w.home, stateDir: w.stateDir, extra: { AOFORGE_DECISION_BASE_URL: CLOSED_PORT_URL },
    }));
    assert.equal(down.status, 0, down.stdout + down.stderr);
    assert.equal(down.stdout, plain.stdout);
    const j = runTools(w.root, sweepArgs, spawnEnv({
      home: w.home, stateDir: w.stateDir, extra: { AOFORGE_DECISION_BASE_URL: CLOSED_PORT_URL },
    }));
    assert.ok(secretHits(j.json).every((h) => !('triage' in h)));
  });

  test('12b. the command takes no new argument: a triage flag is refused like any unknown one', () => {
    const w = sweepWorld(onFor('secret-vs-fixture'), TWO_SECRETS);
    const r = runTools(w.root, [...sweepArgs, '--triage'], spawnEnv({ home: w.home, stateDir: w.stateDir }));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /unknown argument/);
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

  test('security-auditor.md names the triage field and says read every hit anyway', () => {
    const t = read('security-auditor.md');
    assert.match(t, /triage: likely fixture\|likely real/);
    assert.match(t, /read every hit anyway/);
    assert.match(t, /never drop one on triage alone/);
  });
});
