'use strict';

/**
 * The acceptance test of objective 86 (TRD 86-05): a three-push scenario against the stateful fake GitHub of TRD 86-02,
 * with one named test per success criterion of the objective.
 *
 *   SC1  one "AOForge Review" check run per head SHA, annotations paged in 50s, capped output, a clean PR gets the check
 *        run and no review comments
 *   SC2  one `event: COMMENT` review per head, a finding outside the hunks lands in the body, one bad line cannot fail it
 *   SC3  neutral/success by default, `required` makes an evidenced error conclude failure, a skipped target is never success
 *   SC4  the workflow token and an App token both work; refused check runs fall back, visibly
 *   SC5  a re-push does not duplicate a finding (fingerprint, not line number); a result pinned to an old head is discarded
 *
 * The three pushes (file src/a.js, a hand-built patch for each):
 *   head A  hunk under `function add(a, b) {` adding line 11.   F1 error, symbol add, line 11 (in the hunk)
 *                                                               F2 warning, line 40 (outside every hunk)
 *   head B  four lines added above it, so the hunk moves 4:     F1 at line 15, F2 at line 44 (its message says so),
 *                                                               and a new in-hunk F3 (info) at line 3
 *   head C  one more commit (adds src/b.js). B's result is reported after this push; then a clean result for C.
 *
 * Hermetic: no network, no real `gh`, no home directory; write pacing is stubbed and restored in afterEach. Held across
 * the file (afterEach): every stored review is a COMMENT review, and no result record contains the App token.
 */

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('../gh-client.cjs');
const { createReviewFake } = require('../__fixtures__/gh-review-fake.cjs');
const { sha, patch, prFile, finding, target, reportInput } = require('../__fixtures__/review-report-fixtures.cjs');
const { findingMarker, isStickyBody } = require('./fingerprint.cjs');
const { classify } = require('./report-compose.cjs');
const { buildDiffMap } = require('./diff-hunks.cjs');
const { runReport } = require('./report.cjs');

const REPO = 'example-org/example-repo';
const APP_TOKEN = 'fake-app-token';
const APP_ENV = { AOFORGE_REVIEW_APP_TOKEN: APP_TOKEN };
const A = sha('a');
const B = sha('b');
const C = sha('c');

// ---------------------------------------------------------------------------------------------------------------
// The three heads.

const ADD_LINES = [' const x = a;', ' const y = b;', ' let total = 0;', '+total = x + y;'];

const FILES_A = [prFile()]; // hunk @@ -8,3 +8,4 @@ function add(a, b) {: new lines 8-11
const FILES_B = [
  prFile({
    additions: 5,
    patch: patch([
      { oldStart: 1, newStart: 1, lines: [' // header', '+// added 1', '+// added 2', '+// added 3', '+// added 4', ' // more'] },
      { oldStart: 8, newStart: 12, heading: 'function add(a, b) {', lines: ADD_LINES }, // the same change, now new lines 12-15
    ]),
  }),
];
const FILES_C = [
  ...FILES_B,
  prFile({ filename: 'src/b.js', status: 'added', additions: 1, patch: patch([{ oldStart: 0, newStart: 1, lines: ['+export const b = 1;'] }]) }),
];

function noSymbol(f) {
  delete f.symbol;
  return f;
}

const F1_A = () => finding(); // error, symbol add, rule logic, line 11
const F1_B = () => finding({ line: 15 });
const F2_A = () => noSymbol(finding({ severity: 'warning', line: 40, rule: 'state', message: 'total is never reset (line 40)' }));
const F2_B = () => noSymbol(finding({ severity: 'warning', line: 44, rule: 'state', message: 'total is never reset (line 44)' }));
const F3_B = () => noSymbol(finding({ severity: 'info', line: 3, rule: 'naming', message: 'name the header comment you added' }));

const input = (head, findings, extra = {}) => reportInput({ head_sha: head, findings, ...extra });
const INPUT_A = (extra) => input(A, [F1_A(), F2_A()], extra);
const INPUT_B = (extra) => input(B, [F1_B(), F2_B(), F3_B()], extra);
const INPUT_C = () => input(C, []);

// ---------------------------------------------------------------------------------------------------------------
// Harness.

let fake = null;
const fakes = [];
const results = [];

function install(options = {}) {
  fake = createReviewFake({ head: A, files: FILES_A, ...options });
  fakes.push(fake);
  client._setRunGh(fake.runGh);
  return fake;
}

function run(doc, extra = {}) {
  const result = runReport({ input: doc, repo: REPO, env: {}, ...extra });
  results.push(result);
  return result;
}

beforeEach(() => {
  client._setSleep(() => {});
  client._setNow(() => 0);
});

afterEach(() => {
  try {
    for (const each of fakes) {
      for (const stored of each.reviews) assert.equal(stored.event, 'COMMENT', `review ${stored.id} was not a COMMENT review`);
    }
    for (const result of results) assert.ok(!JSON.stringify(result).includes(APP_TOKEN), 'the App token leaked into a result record');
  } finally {
    fake = null;
    fakes.length = 0;
    results.length = 0;
    client._resetClient();
  }
});

const clone = (value) => JSON.parse(JSON.stringify(value));

/** Everything the fake holds that a report can change, minus the write counter. */
function snapshot() {
  return clone({
    runs: fake.checkRuns.map((r) => ({ id: r.id, head: r.head_sha, status: r.status, conclusion: r.conclusion, output: r.output, annotations: r.annotations })),
    reviews: fake.reviews.map((r) => ({ id: r.id, event: r.event, body: r.body })),
    reviewComments: fake.reviewComments.map((c) => ({ id: c.id, body: c.body, line: c.line })),
    statuses: fake.statuses,
    issueComments: fake.issueComments.map((c) => ({ id: c.id, body: c.body })),
  });
}

const runsOn = (head) => fake.checkRuns.filter((r) => r.head_sha === head && r.name === 'AOForge Review');
const stickyComments = () => fake.issueComments.filter((c) => isStickyBody(c.body));
const commentsOf = (review) => fake.reviewComments.filter((c) => c.pull_request_review_id === review.id);
const methodOf = (call) => call.args[call.args.indexOf('--method') + 1];
const markerCount = (text, fp) => text.split(findingMarker(fp)).length - 1;

/** The fingerprint a finding gets against a head's diff (what its marker carries). */
function fingerprintOf(f, files) {
  return classify({ findings: [f] }, buildDiffMap(files)).posted[0].fingerprint;
}

/** How many times `fp`'s marker appears across every review body and every review comment the fake holds. */
function appearances(fp) {
  const bodies = [...fake.reviews.map((r) => r.body), ...fake.reviewComments.map((c) => c.body)];
  return bodies.reduce((n, body) => n + markerCount(body, fp), 0);
}

/**
 * The scenario: report A, report A again at once, push B and report it, push C, report B's (now stale) result, then a
 * clean result for C. `snap` holds the fake's state after each step.
 */
function runScenario({ env = {}, fakeOptions = {} } = {}) {
  install(fakeOptions);
  const s = { fake, snap: {}, writes: {}, calls: {} };
  const step = (name, doc) => {
    const before = fake.writes().length;
    const callsBefore = fake.calls().length;
    s[name] = run(doc, { env });
    s.writes[name] = fake.writes().slice(before);
    s.calls[name] = fake.calls().slice(callsBefore);
    s.snap[name] = snapshot();
    return s[name];
  };
  step('a1', INPUT_A());
  step('a2', INPUT_A());
  fake.push(B, FILES_B);
  step('b', INPUT_B());
  fake.push(C, FILES_C);
  s.snap.beforeStale = snapshot();
  step('bStale', INPUT_B());
  step('c', INPUT_C());
  return s;
}

// ---------------------------------------------------------------------------------------------------------------

test('SC1: one AOForge Review check run per head SHA, annotations paged in 50s, capped output, and a clean PR gets no review', () => {
  const s = runScenario();

  // Each head has exactly one check run, after every run of the scenario.
  for (const head of [A, B, C]) assert.equal(runsOn(head).length, 1, `head ${head.slice(0, 7)} has one AOForge Review check run`);
  assert.equal(fake.checkRuns.length, 3, 'and nothing else was created');

  // Reporting A again straight after its first run changes nothing: one run, annotations not duplicated, one review.
  assert.deepEqual(s.snap.a2, s.snap.a1, 'the immediate re-run of A left the fake exactly as it was');
  assert.equal(runsOn(A)[0].annotations.length, 2);
  assert.equal(s.snap.a2.reviews.length, 1);
  assert.equal(s.a2.check_run.created, false);
  assert.equal(s.a2.check_run.annotations_posted, 0);
  assert.equal(s.a2.check_run.annotations_skipped, 2);
  assert.deepEqual(s.writes.a2.map((c) => `${methodOf(c)} ${c.args.find((a) => /check-runs/.test(a))}`), [`PATCH repos/${REPO}/check-runs/${runsOn(A)[0].id}`], 'the re-run only refreshes the check run');

  // The clean run on C creates a success check run and adds no review.
  assert.equal(s.c.mode, 'check-run');
  assert.equal(s.c.conclusion, 'success');
  assert.equal(runsOn(C)[0].conclusion, 'success');
  assert.equal(s.c.review, null);
  assert.equal(fake.reviews.length, 2, 'A and B have a review; the clean C has none');
  assert.deepEqual(s.calls.c.filter((c) => /pulls\/7\/(comments|reviews)|issues\/7\/comments/.test(c.args.join(' '))), [], 'the clean run makes no review-related request');
  assert.deepEqual(s.writes.c.map((c) => `${methodOf(c)} ${c.args.find((a) => /check-runs/.test(a))}`), [`POST repos/${REPO}/check-runs`]);

  // Annotations are paged in 50s and every cap holds for a report of 120 findings.
  assertLargeReportIsPaged();
});

/** SC1, the cap half: 120 findings go out 50 annotations a call, with the summary and text inside 65,535 characters. */
function assertLargeReportIsPaged() {
  // A 130-line added file so every finding has an in-diff line; each message is long enough to overflow the text cap.
  const lines = Array.from({ length: 130 }, (_, i) => `+line ${i + 1}`);
  install({ files: [prFile({ additions: 130, patch: patch([{ oldStart: 0, newStart: 1, lines }]) })] });
  const findings = Array.from({ length: 120 }, (_, i) => finding({ line: i + 1, symbol: `sym${i}`, message: `problem ${i}: ${'x'.repeat(700)}` }));
  const result = run(input(A, findings));

  assert.equal(result.status, 'posted');
  assert.equal(result.check_run.annotation_calls, 3, '120 annotations in calls of 50, 50 and 20');
  assert.equal(result.check_run.annotations_posted, 120);
  assert.equal(runsOn(A).length, 1);
  assert.equal(runsOn(A)[0].annotations.length, 120);

  const checkWrites = fake.writes().filter((c) => /check-runs/.test(c.args.join(' ')));
  assert.equal(checkWrites.length, 3);
  for (const call of checkWrites) {
    const body = typeof call.input === 'string' ? JSON.parse(call.input) : call.input;
    const annotations = (body.output && body.output.annotations) || [];
    assert.ok(annotations.length <= 50, `a call carried ${annotations.length} annotations`);
    assert.ok(body.output.summary.length <= 65535, `summary is ${body.output.summary.length} characters`);
    if (typeof body.output.text === 'string') assert.ok(body.output.text.length <= 65535, `text is ${body.output.text.length} characters`);
    for (const a of annotations) assert.ok(a.message.length <= 4000 && a.title.length <= 255);
  }
  const first = typeof checkWrites[0].input === 'string' ? JSON.parse(checkWrites[0].input) : checkWrites[0].input;
  assert.ok(first.output.text.length > 60000, 'the text really was long enough to need capping');
  assert.ok(first.output.summary.includes(A), 'the head SHA survives the cap');

  assert.equal(fake.reviews.length, 1, 'one batched review for all 120');
  assert.equal(fake.reviewComments.length, 120);
}

test('SC2: every review is one COMMENT review per head; F1 goes inline, F2 in the body, and a bad line is folded, not fatal', () => {
  const s = runScenario();

  assert.equal(fake.reviews.length, 2);
  for (const review of fake.reviews) assert.equal(review.event, 'COMMENT');
  assert.equal(fake.writes().filter((c) => /pulls\/7\/reviews/.test(c.args.join(' ')) && methodOf(c) === 'POST').length, 2, 'one review POST per head with news');

  const fp1 = fingerprintOf(F1_A(), FILES_A);
  const fp2 = fingerprintOf(F2_A(), FILES_A);
  const [reviewA] = fake.reviews;
  assert.equal(commentsOf(reviewA).length, 1);
  assert.equal(markerCount(commentsOf(reviewA)[0].body, fp1), 1, 'F1 is the inline comment');
  assert.equal(markerCount(reviewA.body, fp2), 1, 'F2, outside every hunk, is in the review body');
  assert.equal(markerCount(reviewA.body, fp1), 0);
  assert.deepEqual([s.a1.review.inline, s.a1.review.body], [1, 1]);

  // One bad line cannot fail the review: GitHub refuses F1's line, and the one review is posted with F1 folded in.
  install({ rejectLines: ['src/a.js:11'] });
  const folded = run(INPUT_A());
  assert.equal(folded.status, 'posted');
  assert.equal(fake.reviews.length, 1, 'still exactly one review');
  assert.equal(fake.reviewComments.length, 0);
  assert.equal(markerCount(fake.reviews[0].body, fp1), 1, 'F1 was folded into the body');
  assert.equal(markerCount(fake.reviews[0].body, fp2), 1);
  assert.equal(folded.review.folded, true);
});

test('SC3: neutral or success by default, failure only when required with an evidenced error, a skipped target is never success', () => {
  // Defaults: findings conclude neutral, a clean PR success.
  const s = runScenario();
  assert.equal(runsOn(A)[0].conclusion, 'neutral');
  assert.equal(runsOn(B)[0].conclusion, 'neutral');
  assert.equal(runsOn(C)[0].conclusion, 'success');
  assert.deepEqual([s.a1.conclusion, s.b.conclusion, s.c.conclusion], ['neutral', 'neutral', 'success']);

  // required: true with F1 (an evidenced error) concludes failure.
  install();
  assert.equal(run(INPUT_A(), { required: true }).conclusion, 'failure');
  assert.equal(runsOn(A)[0].conclusion, 'failure');

  // required: true with only F2 (a warning) is still neutral.
  install();
  const warningOnly = run(input(A, [F2_A()]), { required: true });
  assert.equal(warningOnly.conclusion, 'neutral');
  assert.equal(runsOn(A)[0].conclusion, 'neutral');

  // An error finding that has no evidence is advisory: required does not turn it into a failure.
  install();
  const unbacked = F1_A();
  delete unbacked.evidence;
  assert.equal(run(input(A, [unbacked]), { required: true }).conclusion, 'success');

  // A skipped target with no findings is neutral, never success; so is a missing one.
  for (const status of ['skipped', 'missing']) {
    install();
    const incomplete = run(input(A, [], { targets: [target({ id: 'integration', status, reason: 'no runner' })] }));
    assert.equal(incomplete.conclusion, 'neutral', status);
    assert.equal(runsOn(A)[0].conclusion, 'neutral', status);
  }
  // `required` only ever raises an evidenced error to failure: with no error, a skipped target stays neutral.
  install();
  assert.equal(run(input(A, [], { targets: [target({ status: 'skipped' })] }), { required: true }).conclusion, 'neutral');
});

/** The facts every identity and mode must agree on for the three pushes: dedupe, one review per head, the stale guard. */
function assertScenarioHolds(s) {
  assert.deepEqual([s.a1.status, s.a2.status, s.b.status, s.c.status], ['posted', 'posted', 'posted', 'posted']);
  assert.equal(fake.reviews.length, 2);
  assert.deepEqual([s.a1.review.inline, s.a1.review.body], [1, 1]);
  assert.equal(s.a2.review, null);
  assert.equal(s.b.review.inline, 1);
  assert.equal(s.b.review.body, 0);
  assert.equal(s.b.review.skipped_duplicates, 2);
  assert.equal(s.bStale.status, 'superseded');
  assert.equal(s.c.review, null);
}

test('SC4: the workflow token and an App token both work, and refused check runs fall back visibly with the review still posted', () => {
  const workflow = runScenario();
  assertScenarioHolds(workflow);
  assert.equal(workflow.a1.identity, 'workflow');
  assert.deepEqual([...new Set(fake.calls().map((c) => c.actor))], ['workflow']);

  const app = runScenario({ env: APP_ENV });
  assertScenarioHolds(app);
  assert.equal(app.a1.identity, 'app');
  assert.deepEqual([...new Set(fake.calls().map((c) => c.actor))], ['app'], 'every call acted as the App');
  assert.ok(fake.calls().length > 20, 'a whole scenario was run');
  assert.deepEqual([app.a1.review.inline, app.a1.review.body, app.b.review.inline], [workflow.a1.review.inline, workflow.a1.review.body, workflow.b.review.inline]);

  // With check runs refused, the fallback is visible in the output.
  assertFallbackIsVisible();
});

/** SC4, the fallback half: refused check runs post a status and a sticky comment, visibly, and the review still posts. */
function assertFallbackIsVisible() {
  const s = runScenario({ fakeOptions: { checks: { workflow: 403 } } });
  assertScenarioHolds(s);

  for (const name of ['a1', 'a2', 'b', 'c']) {
    assert.equal(s[name].mode, 'status-fallback', name);
    assert.equal(s[name].fallback.http_status, 403, name);
    assert.ok(s[name].warnings.length > 0, `${name}: the fallback is never silent`);
    assert.match(s[name].warnings[0], /check runs are unavailable/, name);
    assert.equal(s[name].check_run, null, name);
  }
  assert.equal(fake.checkRuns.length, 0, 'no check run was created');

  // One aoforge/review status on A after its first run, one sticky comment, and still one after every re-run.
  assert.equal(s.snap.a1.statuses[A].length, 1);
  assert.equal(s.snap.a1.statuses[A][0].context, 'aoforge/review');
  assert.equal(s.snap.a1.issueComments.length, 1);
  assert.equal(stickyComments().length, 1, 'one sticky comment after A, a re-run, B and C');
  assert.ok(stickyComments()[0].body.includes(C), 'and it was edited to the newest head');
  for (const head of [A, B, C]) {
    assert.deepEqual([...new Set(fake.statuses[head].map((st) => st.context))], ['aoforge/review'], `head ${head.slice(0, 7)}`);
  }
  assert.equal(fake.statuses[C][0].state, 'success');

  // The same refusal as a 404, and for an App token, is the same fallback with the App's permission named.
  install({ checks: { app: 404 } });
  const app = run(INPUT_A(), { env: APP_ENV });
  assert.equal(app.mode, 'status-fallback');
  assert.equal(app.fallback.http_status, 404);
  assert.ok(app.warnings.some((w) => /checks: write/.test(w)));
  assert.equal(fake.reviews.length, 1);
}

test('SC5: a re-push never duplicates a finding comment, though F1 and F2 moved lines; a result pinned to an old head is discarded', () => {
  const s = runScenario();

  // The fingerprint is the same on both heads: that is what makes the marker, not the line, the identity.
  const fp1 = fingerprintOf(F1_A(), FILES_A);
  const fp2 = fingerprintOf(F2_A(), FILES_A);
  const fp3 = fingerprintOf(F3_B(), FILES_B);
  assert.equal(fingerprintOf(F1_B(), FILES_B), fp1, 'F1 keeps its fingerprint when it moves from line 11 to 15');
  assert.equal(fingerprintOf(F2_B(), FILES_B), fp2, 'F2 keeps its fingerprint when it moves from line 40 to 44');
  assert.equal(new Set([fp1, fp2, fp3]).size, 3);

  // Across all review comments and bodies each of F1, F2 and F3 appears exactly once.
  for (const [name, fp] of [['F1', fp1], ['F2', fp2], ['F3', fp3]]) assert.equal(appearances(fp), 1, `${name} was posted exactly once (${fp})`);

  // B's review holds only F3.
  const reviewB = fake.reviews[1];
  assert.equal(commentsOf(reviewB).length, 1);
  assert.equal(markerCount(commentsOf(reviewB)[0].body, fp3), 1);
  assert.equal(markerCount(reviewB.body, fp1) + markerCount(reviewB.body, fp2) + markerCount(reviewB.body, fp3), 0, "F3 is inline, and F1 and F2 are not repeated in B's body");
  assert.match(commentsOf(reviewB)[0].body, /name the header comment/);
  assert.equal(s.b.review.skipped_duplicates, 2);
  assert.match(s.a2.notes.join('\n'), /no new findings since the last review \(2 already posted\)/);

  // B's result, reported after push 3: superseded, nothing posted, B's completed check run untouched.
  assert.equal(s.bStale.status, 'superseded');
  assert.equal(s.bStale.exit_code, 0);
  assert.equal(s.bStale.head_sha, B);
  assert.equal(s.bStale.current_head_sha, C);
  const note = s.bStale.notes.join('\n');
  assert.ok(note.includes(B) && note.includes(C), `the note names both SHAs: ${note}`);
  assert.equal(s.writes.bStale.length, 0, 'the stale result wrote nothing at all');
  assert.deepEqual(s.snap.bStale, s.snap.beforeStale, 'no check run, review, status or comment was added or changed');
  assert.equal(s.snap.bStale.runs.filter((r) => r.head === C).length, 0, 'no check run on C yet');
  assert.equal(s.snap.bStale.runs.find((r) => r.head === B).status, 'completed');
  assert.equal(s.snap.bStale.reviews.length, 2);
});
