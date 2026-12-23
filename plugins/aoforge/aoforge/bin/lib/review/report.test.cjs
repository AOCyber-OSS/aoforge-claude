'use strict';

/**
 * Tests for report.cjs `runReport` (objective 86, TRD 86-05): the orchestration that turns a report input into one check
 * run (or the visible fallback), at most one batched COMMENT review, and the stale-head guard.
 *
 * Every case runs against the stateful fake GitHub of TRD 86-02 (`createReviewFake`), installed only through
 * gh-client's `_setRunGh` seam. Hermetic: no network, no real `gh`, no home directory; gh-client's write pacing is
 * stubbed and restored in afterEach. Invariants held across the whole file (afterEach): every review the fake ever
 * stored is a COMMENT review, and no result record contains the App token.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('../gh-client.cjs');
const { createReviewFake } = require('../__fixtures__/gh-review-fake.cjs');
const { sha, patch, prFile, finding, target, reportInput } = require('../__fixtures__/review-report-fixtures.cjs');
const { findingMarker, isStickyBody } = require('./fingerprint.cjs');
const { classify, STATUS_CONTEXT } = require('./report-compose.cjs');
const { buildDiffMap } = require('./diff-hunks.cjs');
const { runReport } = require('./report.cjs');

const REPO = 'example-org/example-repo';
const APP_TOKEN = 'fake-app-token';
const APP_ENV = { AOFORGE_REVIEW_APP_TOKEN: APP_TOKEN };
const FILES = [prFile()]; // src/a.js: new lines 8-11 are in the diff

// F1 is on a line inside the hunk (inline); F2 is on a line outside every hunk (review body).
const F1 = () => finding();
const F2 = () => {
  const f = finding({ severity: 'warning', line: 40, rule: 'state', message: 'total is never reset (line 40)' });
  delete f.symbol;
  return f;
};

let fake = null;
const fakes = [];
const results = [];

function install(options = {}) {
  fake = createReviewFake({ head: sha('a'), files: FILES, ...options });
  fakes.push(fake);
  client._setRunGh(fake.runGh);
  return fake;
}

/** runReport against the installed fake; `env` defaults to an empty environment so the workflow identity runs. */
function run(input, extra = {}) {
  const result = runReport({ input, repo: REPO, env: {}, ...extra });
  results.push(result);
  return result;
}

const argvOf = (call) => call.args.join(' ');
const methodOf = (call) => call.args[call.args.indexOf('--method') + 1];
const runsOn = (head) => fake.checkRuns.filter((r) => r.head_sha === head && r.name === 'AOForge Review');
const stickyComments = () => fake.issueComments.filter((c) => isStickyBody(c.body));
const markerCount = (text, fp) => text.split(findingMarker(fp)).length - 1;

/** The fingerprint report-compose gives `f` against `files`: the marker a review carries for it. */
function fingerprintOf(f, files = FILES) {
  return classify({ findings: [f] }, buildDiffMap(files)).posted[0].fingerprint;
}

/** A check run left by an earlier run, written straight through gh-client. */
function seedRun(head, extra = {}) {
  const r = client.ghWrite(['api', '--method', 'POST', `repos/${REPO}/check-runs`, '--input', '-'], {
    input: JSON.stringify({
      name: 'AOForge Review',
      head_sha: head,
      external_id: 'aoforge-review',
      status: 'in_progress',
      output: { title: 'AOForge Review', summary: 'running' },
      ...extra,
    }),
  });
  assert.equal(r.ok, true, r.stderr);
  return JSON.parse(r.stdout);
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

describe('runReport: the check run, the review and the conclusion (TRD 86-05 Task 1)', () => {
  it('1: a clean PR gets one success check run and no review-related request at all', () => {
    install();
    const result = run(reportInput({ findings: [] }));

    assert.equal(result.command, 'review report');
    assert.equal(result.status, 'posted');
    assert.equal(result.exit_code, 0);
    assert.equal(result.mode, 'check-run');
    assert.equal(result.conclusion, 'success');
    assert.equal(result.review, null);
    assert.equal(result.repo, REPO);
    assert.equal(result.pr, 7);
    assert.equal(result.head_sha, sha('a'));
    assert.equal(result.identity, 'workflow');
    assert.deepEqual(result.counts, { posted: 0, advisory: 0 });
    assert.deepEqual([result.warnings, result.notes, result.errors], [[], [], []]);
    assert.equal(result.check_run.created, true);
    assert.equal(result.check_run.id, fake.checkRuns[0].id);

    assert.equal(runsOn(sha('a')).length, 1);
    assert.equal(fake.checkRuns[0].conclusion, 'success');
    assert.equal(fake.reviews.length, 0);
    const review = fake.calls().filter((c) => /pulls\/7\/(comments|reviews)|issues\/7\/comments/.test(argvOf(c)));
    assert.deepEqual(review.map(argvOf), [], 'the clean path makes no review-related request');
  });

  it('2: F1 in the hunk and F2 outside it: one neutral check run with two annotations, one review with F1 inline and F2 in the body', () => {
    install();
    const f1 = F1();
    const f2 = F2();
    const result = run(reportInput({ findings: [f1, f2] }));

    assert.equal(result.status, 'posted');
    assert.equal(result.mode, 'check-run');
    assert.equal(result.conclusion, 'neutral');
    assert.deepEqual(result.counts, { posted: 2, advisory: 0 });
    assert.equal(result.check_run.annotations_posted, 2);

    assert.equal(runsOn(sha('a')).length, 1);
    assert.equal(fake.checkRuns[0].conclusion, 'neutral');
    assert.equal(fake.checkRuns[0].annotations.length, 2);

    assert.equal(fake.reviews.length, 1);
    assert.equal(fake.reviewComments.length, 1);
    assert.ok(fake.reviewComments[0].body.includes(findingMarker(fingerprintOf(f1))), 'F1 is the inline comment');
    assert.ok(fake.reviews[0].body.includes(findingMarker(fingerprintOf(f2))), 'F2 is in the review body');
    assert.equal(result.review.inline, 1);
    assert.equal(result.review.body, 1);
    assert.equal(result.review.skipped_duplicates, 0);
    assert.equal(result.review.folded, false);
    assert.equal(result.review.id, fake.reviews[0].id);
  });

  it('3: required with an evidenced error concludes failure; not required concludes neutral', () => {
    install();
    assert.equal(run(reportInput(), { required: true }).conclusion, 'failure');
    assert.equal(fake.checkRuns[0].conclusion, 'failure');

    install();
    assert.equal(run(reportInput(), { required: false }).conclusion, 'neutral');
    assert.equal(fake.checkRuns[0].conclusion, 'neutral');
  });

  it('4: a skipped target with no findings concludes neutral, never success, and the summary names the target and why', () => {
    install();
    const result = run(reportInput({ findings: [], targets: [target({ id: 'integration', status: 'skipped', reason: 'no runner available' })] }));

    assert.equal(result.conclusion, 'neutral');
    assert.equal(fake.checkRuns[0].conclusion, 'neutral');
    assert.match(fake.checkRuns[0].output.summary, /integration/);
    assert.match(fake.checkRuns[0].output.summary, /no runner available/);
    assert.equal(fake.reviews.length, 0);
  });

  it('5: a finding without evidence is advisory: no annotation, no review comment, listed in the summary, conclusion unchanged', () => {
    install();
    const unbacked = finding();
    delete unbacked.evidence;
    const result = run(reportInput({ findings: [unbacked] }));

    assert.equal(result.conclusion, 'success');
    assert.deepEqual(result.counts, { posted: 0, advisory: 1 });
    assert.equal(fake.checkRuns[0].annotations.length, 0);
    assert.match(fake.checkRuns[0].output.summary, /no evidence/);
    assert.match(fake.checkRuns[0].output.summary, /add returns NaN/);
    assert.equal(fake.reviews.length, 0);
    assert.equal(fake.reviewComments.length, 0);
    assert.equal(result.review, null);
  });

  it('6: check runs refused (403 or 404) post a commit status and one sticky comment, still post the review, and say so', () => {
    for (const code of [403, 404]) {
      install({ checks: { workflow: code } });
      const result = run(reportInput({ findings: [F1(), F2()] }));

      assert.equal(result.status, 'posted', `HTTP ${code}`);
      assert.equal(result.exit_code, 0);
      assert.equal(result.mode, 'status-fallback');
      assert.equal(result.check_run, null);
      assert.equal(result.fallback.http_status, code);
      assert.equal(result.fallback.status_context, STATUS_CONTEXT);
      assert.equal(result.fallback.status_posted, true);
      assert.equal(result.fallback.comment_posted, true);
      assert.ok(result.fallback.reason.length > 0);
      assert.ok(result.warnings.length > 0, 'the fallback is never silent');
      assert.match(result.warnings[0], /check runs are unavailable/);
      assert.match(result.warnings[0], new RegExp(`HTTP ${code}`));
      assert.match(result.warnings[0], /commit status/);

      assert.equal(fake.checkRuns.length, 0);
      assert.equal(fake.statuses[sha('a')].length, 1);
      assert.equal(fake.statuses[sha('a')][0].context, 'aoforge/review');
      assert.equal(stickyComments().length, 1);
      assert.equal(result.fallback.comment_id, stickyComments()[0].id);
      assert.equal(fake.reviews.length, 1, 'the review is still posted');
      assert.equal(result.review.inline, 1);
      assert.equal(result.review.body, 1);
    }
  });

  it('7: a fallback re-run on the same SHA edits the sticky comment and the status, and never adds a second comment', () => {
    install({ checks: { workflow: 403 } });
    run(reportInput({ findings: [F1()] }));
    const firstId = stickyComments()[0].id;
    const before = fake.writes().length;

    const again = run(reportInput({ findings: [F1()] }));
    assert.equal(again.mode, 'status-fallback');
    assert.equal(stickyComments().length, 1);
    assert.equal(stickyComments()[0].id, firstId);
    const edits = fake.writes().slice(before).filter((c) => methodOf(c) === 'PATCH' && /issues\/comments\//.test(argvOf(c)));
    assert.equal(edits.length, 1, 'the second run edited the comment in place');
    assert.equal(fake.reviews.length, 1, 'F1 was already posted, so no second review');
    assert.equal(again.review, null);
    assert.match(again.notes.join('\n'), /no new findings/);
  });

  it('8: with AOFORGE_REVIEW_APP_TOKEN every call runs as the App, the record says so, and the token is not in it', () => {
    install();
    const result = run(reportInput({ findings: [F1(), F2()] }), { env: APP_ENV });

    assert.equal(result.identity, 'app');
    assert.equal(result.status, 'posted');
    const actors = new Set(fake.calls().map((c) => c.actor));
    assert.deepEqual([...actors], ['app']);
    assert.ok(fake.calls().length > 5, 'a full pass was made');
    assert.ok(!JSON.stringify(result).includes(APP_TOKEN));
    assert.match(fake.checkRuns[0].output.summary, /Posted as: /);
  });

  it('9: an App token refused for checks falls back and names the checks: write permission', () => {
    install({ checks: { app: 403 } });
    const result = run(reportInput({ findings: [F1()] }), { env: APP_ENV });

    assert.equal(result.identity, 'app');
    assert.equal(result.mode, 'status-fallback');
    assert.ok(result.warnings.some((w) => /check runs are unavailable/.test(w)));
    assert.ok(result.warnings.some((w) => /checks: write/.test(w) && /App/.test(w)), result.warnings.join('\n'));
    assert.equal(new Set(fake.calls().map((c) => c.actor)).size, 1);
  });

  it('10a: a result pinned to an older head is discarded: zero writes, a note naming both SHAs', () => {
    install();
    fake.push(sha('b'), FILES);
    const result = run(reportInput({ head_sha: sha('a') }));

    assert.equal(result.status, 'superseded');
    assert.equal(result.exit_code, 0);
    assert.equal(result.head_sha, sha('a'));
    assert.equal(result.current_head_sha, sha('b'));
    assert.equal(result.mode, null);
    assert.equal(fake.writes().length, 0);
    const note = result.notes.join('\n');
    assert.ok(note.includes(sha('a')) && note.includes(sha('b')), note);
    assert.match(note, /discarded/);
    assert.equal(fake.reviews.length, 0);
  });

  it('10b: an unfinished AOForge check run on the stale SHA is closed neutral as Superseded, with exactly one write', () => {
    install();
    seedRun(sha('a'));
    fake.push(sha('b'), FILES);
    const before = fake.writes().length;
    const result = run(reportInput({ head_sha: sha('a') }));

    assert.equal(result.status, 'superseded');
    const writes = fake.writes().slice(before);
    assert.equal(writes.length, 1);
    assert.equal(methodOf(writes[0]), 'PATCH');
    assert.equal(fake.checkRuns.length, 1);
    assert.equal(fake.checkRuns[0].status, 'completed');
    assert.equal(fake.checkRuns[0].conclusion, 'neutral');
    assert.match(fake.checkRuns[0].output.title, /Superseded/);
    assert.equal(runsOn(sha('b')).length, 0, 'nothing is created on the new head');
  });

  it('10c: a completed check run on the stale SHA holds a valid result and is left alone', () => {
    install();
    seedRun(sha('a'), { status: 'completed', conclusion: 'success', output: { title: 'AOForge Review: success', summary: 'all good' } });
    fake.push(sha('b'), FILES);
    const snapshot = JSON.stringify(fake.checkRuns);
    const before = fake.writes().length;
    const result = run(reportInput({ head_sha: sha('a') }));

    assert.equal(result.status, 'superseded');
    assert.equal(fake.writes().length, before);
    assert.equal(JSON.stringify(fake.checkRuns), snapshot);
  });

  it('10d: a stale head with check runs refused still reports superseded, and says it could not look', () => {
    install({ checks: { workflow: 403 } });
    fake.push(sha('b'), FILES);
    const result = run(reportInput({ head_sha: sha('a') }));

    assert.equal(result.status, 'superseded');
    assert.equal(result.exit_code, 0);
    assert.equal(fake.writes().length, 0);
    assert.match(result.notes.join('\n'), /could not look for an unfinished AOForge Review check run/);
  });

  it('11: a head that moves after the check run is posted discards the review and says so', () => {
    install();
    let moved = false;
    fake.onWrite(({ args }) => {
      if (!moved && /check-runs/.test(args.join(' '))) {
        moved = true;
        fake.push(sha('c'), FILES);
      }
    });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(moved, true);
    assert.equal(result.status, 'posted');
    assert.equal(result.exit_code, 0);
    assert.equal(result.review, null);
    assert.equal(result.current_head_sha, sha('c'));
    assert.match(result.notes.join('\n'), /review was discarded/);
    assert.ok(result.notes.join('\n').includes(sha('c')));
    assert.equal(fake.reviews.length, 0);
    assert.equal(runsOn(sha('a')).length, 1, 'the check run for the pinned head stays');
  });

  it('11b: a head that cannot be re-read before the review still posts it, with a warning', () => {
    install();
    let armed = false;
    fake.onWrite(({ args }) => {
      if (!armed && /check-runs/.test(args.join(' '))) {
        armed = true;
        fake.failNext(/pulls\/7$/, { status: 500, message: 'Server Error' });
      }
    });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'posted');
    assert.equal(fake.reviews.length, 1);
    assert.match(result.warnings.join('\n'), /could not re-read the pull request head/);
  });

  it('12: invalid input or repo is refused before any GitHub call', () => {
    install();
    const missing = reportInput();
    delete missing.head_sha;
    const bad = [
      { input: missing, repo: REPO },
      { input: reportInput({ findings: 'nope' }), repo: REPO },
      { input: null, repo: REPO },
      { input: undefined, repo: REPO },
      { input: reportInput(), repo: 'not a repo' },
      { input: reportInput(), repo: 'a/b/c' },
      { input: reportInput(), repo: '../x' },
      { input: reportInput(), repo: 'owner/..' },
      { input: reportInput(), repo: '' },
      { input: (() => { const i = reportInput(); delete i.repo; return i; })(), repo: undefined },
    ];
    for (const args of bad) {
      const result = runReport({ ...args, env: {} });
      results.push(result);
      assert.equal(result.status, 'invalid', JSON.stringify(args));
      assert.equal(result.exit_code, 1);
      assert.ok(result.errors.length > 0);
      assert.equal(result.mode, null);
    }
    assert.equal(fake.calls().length, 0, 'zero gh calls for invalid input');
    assert.equal(runReport().status, 'invalid', 'no argument at all is invalid, not a throw');
  });

  it('12b: the repo falls back to the one the input names', () => {
    install();
    const result = runReport({ input: reportInput(), env: {} });
    results.push(result);
    assert.equal(result.status, 'posted');
    assert.equal(result.repo, REPO);
  });

  it('13: a PR that cannot be read is an error with no write', () => {
    install();
    fake.failNext(/pulls\/7$/, { status: 404, message: 'Not Found' });
    const result = run(reportInput());

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.ok(result.errors.length > 0);
    assert.equal(fake.writes().length, 0);
  });

  it('13b: PR files that cannot be read are an error with no write', () => {
    install();
    fake.failNext(/pulls\/7\/files/, { status: 500, message: 'Server Error' });
    const result = run(reportInput());

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(fake.writes().length, 0);
  });

  it('13c: a check run that fails for a reason other than permission is an error and posts no review', () => {
    install();
    fake.failNext(/--method POST .*check-runs/, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.mode, null);
    assert.equal(result.fallback, null);
    assert.ok(result.errors.length > 0);
    assert.equal(fake.reviews.length, 0);
    assert.equal(fake.statuses[sha('a')], undefined, 'a server error is not a reason to fall back');
  });

  it('14: when the posted comments cannot be listed the check run stays, no review is posted, and a note says why', () => {
    install();
    fake.failNext(/pulls\/7\/comments/, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'posted');
    assert.equal(result.exit_code, 0);
    assert.equal(result.review, null);
    assert.match(result.notes.join('\n'), /could not read the comments already posted/);
    assert.equal(runsOn(sha('a')).length, 1);
    assert.equal(fake.reviews.length, 0);
  });

  it('15: a comment line GitHub refuses with 422 folds the finding into the review body, once, and says so', () => {
    install({ rejectLines: ['src/a.js:11'] });
    const f1 = F1();
    const result = run(reportInput({ findings: [f1] }));

    assert.equal(result.status, 'posted');
    assert.equal(fake.reviews.length, 1);
    assert.equal(fake.reviewComments.length, 0);
    assert.ok(fake.reviews[0].body.includes(findingMarker(fingerprintOf(f1))));
    assert.equal(result.review.folded, true);
    assert.equal(result.review.inline, 0);
    assert.match(result.notes.join('\n'), /refused \(422\)/);
  });

  it('16: a re-run of the same result posts no second review and counts what it skipped', () => {
    install();
    run(reportInput({ findings: [F1(), F2()] }));
    const reviews = fake.reviews.length;
    const again = run(reportInput({ findings: [F1(), F2()] }));

    assert.equal(fake.reviews.length, reviews);
    assert.equal(again.review, null);
    assert.match(again.notes.join('\n'), /no new findings since the last review \(2 already posted\)/);
    assert.equal(runsOn(sha('a')).length, 1);
    assert.equal(fake.checkRuns[0].annotations.length, 2, 'annotations are not duplicated');
    assert.equal(again.check_run.annotations_posted, 0);
    assert.equal(again.check_run.annotations_skipped, 2);
  });

  it('16b: a review that GitHub refuses outright is an error, and the check run it follows stays', () => {
    install();
    fake.failNext(/--method POST .*pulls\/7\/reviews/, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.mode, 'check-run');
    assert.equal(result.review, null);
    assert.ok(result.errors.some((e) => /review/.test(e)), result.errors.join('\n'));
    assert.equal(fake.reviews.length, 0);
    assert.equal(runsOn(sha('a')).length, 1);
  });

  it('17: a check run that is only partly written is an error naming the failure, with no review', () => {
    // 51 findings need a second annotation call; the second call fails after the run exists.
    const lines = Array.from({ length: 60 }, (_, i) => `+added ${i}`);
    const files = [prFile({ patch: patch([{ oldStart: 0, newStart: 1, lines }]) })];
    install({ files });
    fake.failNext(/--method PATCH .*check-runs\/\d+/, { status: 500, message: 'Server Error' });
    const findings = Array.from({ length: 51 }, (_, i) => finding({ line: i + 1, message: `problem ${i} here` }));
    const result = run(reportInput({ findings }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.mode, null);
    assert.equal(fake.reviews.length, 0);
    assert.equal(fake.statuses[sha('a')], undefined);
    assert.ok(result.errors.length > 0);
  });
});

describe('runReport: a failed fallback write is reported, never silent (user-approved plan-checker note)', () => {
  it('18a: the commit status fails: the sticky comment and the review are still posted and the failure is in errors', () => {
    install({ checks: { workflow: 403 } });
    fake.failNext(/statuses\//, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.mode, 'status-fallback');
    assert.equal(result.fallback.status_posted, false);
    assert.equal(result.fallback.comment_posted, true);
    assert.ok(result.errors.some((e) => /commit status/.test(e) && /aoforge\/review/.test(e)), result.errors.join('\n'));
    assert.ok(result.warnings.some((w) => /check runs are unavailable/.test(w)), 'the fallback warning is still there');
    assert.equal(stickyComments().length, 1);
    assert.equal(fake.reviews.length, 1, 'the review is still posted');
    assert.equal(result.review.inline, 1);
    assert.equal(fake.statuses[sha('a')], undefined);
  });

  it('18b: the sticky comment fails: the commit status and the review are still posted and the failure is in errors', () => {
    install({ checks: { workflow: 403 } });
    fake.failNext(/issues\/7\/comments/, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1()] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.mode, 'status-fallback');
    assert.equal(result.fallback.status_posted, true);
    assert.equal(result.fallback.comment_posted, false);
    assert.equal(result.fallback.comment_id, null);
    assert.ok(result.errors.some((e) => /sticky comment/.test(e)), result.errors.join('\n'));
    assert.equal(fake.statuses[sha('a')].length, 1);
    assert.equal(stickyComments().length, 0);
    assert.equal(fake.reviews.length, 1, 'the review is still posted');
  });

  it('18c: both fallback writes fail: the review is still posted and both failures are listed', () => {
    install({ checks: { workflow: 403 } });
    fake.failNext(/statuses\//, { status: 500, message: 'Server Error' });
    fake.failNext(/issues\/7\/comments/, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [F1(), F2()] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.fallback.status_posted, false);
    assert.equal(result.fallback.comment_posted, false);
    assert.equal(result.errors.length, 2);
    assert.equal(fake.reviews.length, 1);
    assert.equal(result.review.inline, 1);
    assert.equal(result.review.body, 1);
  });

  it('18d: a failed fallback write never carries the App token into the record', () => {
    install({ checks: { app: 403 } });
    fake.failNext(/statuses\//, { status: 500, message: `bad credentials ${APP_TOKEN}` });
    const result = run(reportInput({ findings: [F1()] }), { env: APP_ENV });

    assert.equal(result.status, 'error');
    assert.ok(result.errors.length > 0);
    assert.ok(!JSON.stringify(result).includes(APP_TOKEN));
  });

  it('18e: a failed fallback write on a clean PR is still an error (there is no review to post)', () => {
    install({ checks: { workflow: 403 } });
    fake.failNext(/statuses\//, { status: 500, message: 'Server Error' });
    const result = run(reportInput({ findings: [] }));

    assert.equal(result.status, 'error');
    assert.equal(result.exit_code, 1);
    assert.equal(result.review, null);
    assert.equal(fake.reviews.length, 0);
  });
});
