'use strict';

/**
 * Tests for gh-review.cjs (objective 86, TRD 86-04): the one place review code talks to GitHub.
 *
 * Every case runs against the stateful fake of TRD 86-02 (`createReviewFake`), installed ONLY through gh-client's
 * `_setRunGh` seam, so a case that passes proves the call went through gh-client and was answered the way GitHub
 * answers it. The fake refuses what GitHub refuses (51 annotations, a review comment off the diff, a completed run
 * with no conclusion), so none of these pass vacuously. Hermetic: no network, no real `gh`, no home directory.
 * gh-client's write pacing is stubbed (`_setSleep`, `_setNow`) and restored in afterEach.
 *
 * Invariant held across the whole file: every review the fake ever stored has `event === 'COMMENT'` (afterEach).
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const util = require('node:util');

const client = require('./gh-client.cjs');
const { createReviewFake } = require('./__fixtures__/gh-review-fake.cjs');
const { findingMarker, annotationTag, STICKY_MARKER } = require('./review/fingerprint.cjs');
const review = require('./gh-review.cjs');

const REPO = 'example-org/example-repo';
const APP_TOKEN = 'fake-app-token';
const CHECK_NAME = 'AOForge Review';

const sha = (c) => c.repeat(40);
/** A 16-hex fingerprint that is easy to tell apart in a failure message. */
const fp = (n) => n.toString(16).padStart(16, '0');

// src/a.js: new lines 1-4 and 10-13 are in the diff; 5-9 and 14+ are not.
const PATCH_A = ['@@ -1,3 +1,4 @@', ' one', '+two', ' three', ' four', '@@ -10,3 +10,4 @@', ' ten', '+eleven', ' twelve', ' thirteen'].join('\n');
const FILES = [{ filename: 'src/a.js', status: 'modified', additions: 2, deletions: 0, changes: 2, patch: PATCH_A }];

/** n check-run annotations in the shape the composer (86-03) sends: the fingerprint tag rides in raw_details. */
const annotations = (n, from = 1) => Array.from({ length: n }, (_, i) => ({
  path: 'src/a.js',
  start_line: from + i,
  end_line: from + i,
  annotation_level: 'warning',
  title: `finding ${from + i}`,
  message: `message ${from + i}`,
  raw_details: annotationTag(fp(from + i)),
}));

/** The composer's check-run payload (86-03): one run per head SHA, annotations inside the payload. */
const runPayload = (annots = [], extra = {}) => ({
  name: CHECK_NAME,
  head_sha: sha('a'),
  external_id: 'aoforge-review',
  status: 'completed',
  conclusion: 'neutral',
  output: { title: 'AOForge Review: findings', summary: 'the summary', text: 'the long text' },
  annotations: annots,
  ...extra,
});

const methodOf = (call) => call.args[call.args.indexOf('--method') + 1];

let fake = null;
// Every fake a case created: the afterEach invariant covers all of them, not only the last.
const fakes = [];

/** A fresh fake installed ONLY through the client seam. */
function install(options) {
  fake = createReviewFake(options);
  fakes.push(fake);
  client._setRunGh(fake.runGh);
  return fake;
}

const workflowCtx = () => ({ repo: REPO, identity: review.identityFrom({}) });
const appCtx = () => ({ repo: REPO, identity: review.identityFrom({ AOFORGE_REVIEW_APP_TOKEN: APP_TOKEN }) });

// A write straight through gh-client, to seed the fake with something another run left behind.
const write = (method, apiPath, body) => client.ghWrite(['api', '--method', method, `repos/${REPO}/${apiPath}`, '--input', '-'], { input: JSON.stringify(body) });
const seedRun = (extra = {}) => {
  const r = write('POST', 'check-runs', {
    name: CHECK_NAME,
    head_sha: sha('a'),
    external_id: 'aoforge-review',
    status: 'completed',
    conclusion: 'neutral',
    output: { title: CHECK_NAME, summary: 'seeded' },
    ...extra,
  });
  assert.equal(r.ok, true, r.stderr);
  return JSON.parse(r.stdout);
};

beforeEach(() => {
  client._setSleep(() => {});
  client._setNow(() => 0);
});

afterEach(() => {
  try {
    for (const each of fakes) {
      for (const stored of each.reviews) assert.equal(stored.event, 'COMMENT', `review ${stored.id} was not a COMMENT review`);
    }
  } finally {
    fake = null;
    fakes.length = 0;
    client._resetClient();
  }
});

describe('gh-review: identity, errors and the read side (TRD 86-04 Task 1)', () => {
  it('1: identityFrom runs under the App token when set, else the workflow token, and never prints the token', () => {
    const app = review.identityFrom({ AOFORGE_REVIEW_APP_TOKEN: APP_TOKEN, PATH: '/usr/bin' });
    assert.equal(app.kind, 'app');
    assert.equal(app.opts.env.GH_TOKEN, APP_TOKEN);
    assert.equal(app.opts.env.PATH, '/usr/bin', 'the rest of the environment is kept');
    assert.equal(typeof app.describe, 'string');
    assert.equal(review.APP_TOKEN_ENV, 'AOFORGE_REVIEW_APP_TOKEN');

    for (const env of [{}, { AOFORGE_REVIEW_APP_TOKEN: '' }, { AOFORGE_REVIEW_APP_TOKEN: '   ' }, { PATH: '/usr/bin' }]) {
      const workflow = review.identityFrom(env);
      assert.equal(workflow.kind, 'workflow', JSON.stringify(env));
      assert.deepEqual(workflow.opts, {});
    }

    assert.deepEqual(JSON.parse(JSON.stringify(app)), { kind: 'app', describe: app.describe });
    assert.ok(!JSON.stringify(app).includes(APP_TOKEN), 'JSON.stringify never carries the token');
    assert.ok(!util.inspect(app, { depth: 6 }).includes(APP_TOKEN), 'util.inspect never carries the token');
  });

  it('2: httpStatusOf reads the code from gh stderr, falls back to the JSON body, and is null for a network failure', () => {
    assert.equal(review.httpStatusOf({ ok: false, stderr: 'gh: Resource not accessible by integration (HTTP 403)', stdout: '' }), 403);
    assert.equal(review.httpStatusOf({ ok: false, stderr: '', stdout: '{"message":"Not Found","status":"404"}' }), 404);
    assert.equal(review.httpStatusOf({ ok: false, stderr: 'gh: command not found', stdout: '' }), null);
    assert.equal(review.httpStatusOf({ ok: false, stderr: 'dial tcp: i/o timeout', stdout: 'not json' }), null);
    assert.equal(review.httpStatusOf({ ok: false, stderr: '', stdout: '' }), null);
    assert.equal(review.httpStatusOf(null), null);
    // gh-client's own `status` is the process exit code, never an HTTP status.
    assert.equal(review.httpStatusOf({ ok: false, status: 1, stderr: 'gh: Unprocessable Entity (HTTP 422)\nbad line', stdout: '' }), 422);
    assert.equal(review.httpStatusOf({ ok: false, status: 1, stderr: 'boom', stdout: '' }), null);
  });

  it('3: readPrHead returns the head the fake serves, follows a push, and reports an unknown PR', () => {
    install({ head: sha('a') });
    const ctx = workflowCtx();
    assert.deepEqual(review.readPrHead(ctx, 7), { ok: true, sha: sha('a'), state: 'open' });

    fake.push(sha('b'), []);
    assert.equal(review.readPrHead(ctx, 7).sha, sha('b'));

    const missing = review.readPrHead(ctx, 99);
    assert.equal(missing.ok, false);
    assert.equal(missing.http_status, 404);
    assert.match(missing.error, /#99/);
  });

  it('4: readPrFiles returns every file across pages', () => {
    const files = ['a', 'b', 'c', 'd', 'e'].map((n) => ({ filename: `src/${n}.js`, patch: '@@ -1,1 +1,2 @@\n one\n+two' }));
    install({ files, pageSize: 2 });
    const got = review.readPrFiles(workflowCtx(), 7);
    assert.equal(got.ok, true);
    assert.deepEqual(got.files.map((f) => f.filename), files.map((f) => f.filename));
    assert.ok(fake.calls().some((c) => c.args.includes('--paginate')), 'the list is paginated');

    const missing = review.readPrFiles(workflowCtx(), 99);
    assert.equal(missing.ok, false);
    assert.match(missing.error, /#99/);
  });

  it('5: findCheckRun finds the run for the name and SHA, ignores others, and types 403 and 404 as unavailable', () => {
    install();
    const ctx = workflowCtx();
    assert.deepEqual(review.findCheckRun(ctx, sha('a'), CHECK_NAME), { ok: true, run: null });

    const mine = seedRun();
    seedRun({ name: 'Some Other Check' });
    seedRun({ head_sha: sha('b') });
    const found = review.findCheckRun(ctx, sha('a'), CHECK_NAME);
    assert.equal(found.ok, true);
    assert.equal(found.run.id, mine.id);
    assert.equal(found.run.name, CHECK_NAME);
    assert.equal(found.run.head_sha, sha('a'));
    assert.equal(review.findCheckRun(ctx, sha('c'), CHECK_NAME).run, null, 'another SHA has no run');
    // The name is URL-encoded: a run whose name merely starts with ours is not ours.
    assert.equal(review.findCheckRun(ctx, sha('a'), 'AOForge').run, null);

    for (const code of [403, 404]) {
      install({ checks: { workflow: code } });
      const denied = review.findCheckRun(workflowCtx(), sha('a'), CHECK_NAME);
      assert.equal(denied.ok, false);
      assert.equal(denied.unavailable, true, `HTTP ${code} is the fallback signal`);
      assert.equal(denied.http_status, code);
      assert.equal(typeof denied.error, 'string');
    }

    install();
    fake.failNext('check-runs', { status: 500, message: 'Server Error' });
    const broken = review.findCheckRun(workflowCtx(), sha('a'), CHECK_NAME);
    assert.equal(broken.ok, false);
    assert.equal(broken.unavailable, false, 'a 500 is not the fallback signal');
    assert.equal(broken.http_status, 500);
  });

  it('5b: findCheckRun prefers the run AOForge created, then the newest', () => {
    install();
    const ctx = workflowCtx();
    const ours = seedRun({ external_id: 'aoforge-review' });
    seedRun({ external_id: 'someone-elses' });
    assert.equal(review.findCheckRun(ctx, sha('a'), CHECK_NAME).run.id, ours.id, 'external_id wins over a newer run');

    install();
    seedRun({ external_id: 'first' });
    const newest = seedRun({ external_id: 'second' });
    assert.equal(review.findCheckRun(workflowCtx(), sha('a'), CHECK_NAME).run.id, newest.id, 'no AOForge run: the highest id');
  });

  it('9: listPostedFingerprints reads bot review comments and bot review bodies across pages, never a human', () => {
    install({ pageSize: 2 });
    const bot = { login: 'aoforge-review[bot]', type: 'Bot' };
    // Three bot review comments (page 2 holds the third), one human comment that quotes a marker.
    fake.seedReviewComment({ path: 'src/a.js', line: 2, body: `one\n${findingMarker(fp(1))}`, ...bot });
    fake.seedReviewComment({ path: 'src/a.js', line: 3, body: `two\n${findingMarker(fp(2))}`, ...bot });
    fake.seedReviewComment({ path: 'src/a.js', line: 4, body: `three\n${findingMarker(fp(3))}`, ...bot });
    fake.seedReviewComment({ path: 'src/a.js', line: 5, body: `a human quoting a marker ${findingMarker(fp(9))}`, type: 'User' });
    // Three review bodies by the workflow bot: the last is on page 2.
    for (const n of [4, 5, 6]) {
      const r = write('POST', 'pulls/7/reviews', { commit_id: sha('a'), body: `summary ${n}\n${findingMarker(fp(n))}`, event: 'COMMENT' });
      assert.equal(r.ok, true, r.stderr);
    }

    const got = review.listPostedFingerprints(workflowCtx(), 7);
    assert.equal(got.ok, true);
    assert.ok(got.fingerprints instanceof Set);
    assert.deepEqual([...got.fingerprints].sort(), [fp(1), fp(2), fp(3), fp(4), fp(5), fp(6)]);
    assert.ok(!got.fingerprints.has(fp(9)), 'a human comment is not a posted finding');

    const missing = review.listPostedFingerprints(workflowCtx(), 99);
    assert.equal(missing.ok, false);
    assert.equal(typeof missing.error, 'string');
  });
});

describe('gh-review: check runs, the COMMENT-only review, status and sticky comment (TRD 86-04 Task 2)', () => {
  it('exports exactly the API 86-05 builds on, and pages annotations 50 at a time', () => {
    assert.deepEqual(Object.keys(review).sort(), [
      'ANNOTATIONS_PER_CALL', 'APP_TOKEN_ENV', 'findCheckRun', 'httpStatusOf', 'identityFrom', 'listPostedFingerprints',
      'postReview', 'postStatus', 'readPrFiles', 'readPrHead', 'updateCheckRun', 'upsertCheckRun', 'upsertStickyComment',
    ]);
    assert.equal(review.ANNOTATIONS_PER_CALL, 50);
  });

  it('6: upsertCheckRun creates one run; 120 annotations go 50 with the create, then 50 and 20 as updates', () => {
    install();
    const none = review.upsertCheckRun(workflowCtx(), runPayload([]));
    assert.deepEqual(none, { ok: true, id: none.id, created: true, annotation_calls: 1, annotations_posted: 0, annotations_skipped: 0 });
    assert.deepEqual(fake.writes().map(methodOf), ['POST']);
    assert.equal(fake.writes()[0].input.output.annotations, undefined, 'no annotation key when there is nothing to send');

    install();
    const all = annotations(120);
    const r = review.upsertCheckRun(workflowCtx(), runPayload(all));
    assert.deepEqual(r, { ok: true, id: fake.checkRuns[0].id, created: true, annotation_calls: 3, annotations_posted: 120, annotations_skipped: 0 });

    const writes = fake.writes();
    assert.deepEqual(writes.map(methodOf), ['POST', 'PATCH', 'PATCH']);
    assert.deepEqual(writes.map((w) => w.input.output.annotations.length), [50, 50, 20]);
    assert.ok(writes.every((w) => w.input.output.annotations.length <= review.ANNOTATIONS_PER_CALL), 'never more than 50 in one call');
    assert.equal(writes[0].input.head_sha, sha('a'), 'the create names the head SHA');
    assert.equal(writes[1].input.head_sha, undefined, 'an update does not');

    assert.equal(fake.checkRuns.length, 1);
    assert.deepEqual(fake.checkRuns[0].annotations.map((a) => a.message), all.map((a) => a.message), 'every annotation, in order');
    assert.equal(fake.checkRuns[0].status, 'completed');
    assert.equal(fake.checkRuns[0].conclusion, 'neutral');
  });

  it('6b: every paged PATCH carries output.title, output.summary and output.text, never a bare page of annotations', () => {
    install();
    const payload = runPayload(annotations(120));
    assert.equal(review.upsertCheckRun(workflowCtx(), payload).ok, true);
    const writes = fake.writes();
    assert.equal(writes.length, 3);
    for (const w of writes) {
      assert.equal(w.input.output.title, payload.output.title, `${methodOf(w)} carries the title`);
      assert.equal(w.input.output.summary, payload.output.summary, `${methodOf(w)} carries the summary`);
      assert.equal(w.input.output.text, payload.output.text, `${methodOf(w)} carries the text`);
    }
    assert.equal(fake.checkRuns[0].output.text, payload.output.text);

    // An update of a run that already exists pages the same way.
    install();
    const seeded = seedRun();
    const again = review.upsertCheckRun(workflowCtx(), payload);
    assert.equal(again.id, seeded.id);
    const patches = fake.writes().filter((w) => methodOf(w) === 'PATCH');
    assert.deepEqual(patches.map((w) => w.input.output.annotations.length), [50, 50, 20]);
    for (const w of patches) assert.equal(w.input.output.text, payload.output.text);

    // A payload with no text sends none on any page.
    install();
    const bare = runPayload(annotations(60), { output: { title: 't', summary: 's' } });
    assert.equal(review.upsertCheckRun(workflowCtx(), bare).ok, true);
    for (const w of fake.writes()) assert.ok(!('text' in w.input.output));
  });

  it('7: a second run for the same SHA updates the one run and does not repeat its annotations', () => {
    install();
    const ctx = workflowCtx();
    const first = review.upsertCheckRun(ctx, runPayload(annotations(120)));
    assert.equal(first.ok, true);
    const before = fake.writes().length;

    const second = review.upsertCheckRun(ctx, runPayload(annotations(120)));
    assert.deepEqual(second, { ok: true, id: first.id, created: false, annotation_calls: 1, annotations_posted: 0, annotations_skipped: 120 });
    const added = fake.writes().slice(before);
    assert.deepEqual(added.map(methodOf), ['PATCH'], 'zero POSTs, one PATCH');
    assert.equal(added[0].input.output.annotations, undefined);
    assert.equal(added[0].input.head_sha, undefined);
    assert.equal(fake.checkRuns.length, 1, 'one run for that SHA');
    assert.equal(fake.checkRuns[0].annotations.length, 120, 'still 120');

    const third = review.upsertCheckRun(ctx, runPayload(annotations(125)));
    assert.equal(third.created, false);
    assert.equal(third.annotations_posted, 5);
    assert.equal(third.annotations_skipped, 120);
    assert.equal(fake.checkRuns.length, 1);
    assert.equal(fake.checkRuns[0].annotations.length, 125);
    assert.deepEqual(fake.checkRuns[0].annotations.slice(120).map((a) => a.message), annotations(5, 121).map((a) => a.message));
  });

  it('7b: an update re-sends the summary and conclusion, and another SHA gets its own run', () => {
    install();
    const ctx = workflowCtx();
    const first = review.upsertCheckRun(ctx, runPayload(annotations(3)));
    const second = review.upsertCheckRun(ctx, runPayload(annotations(3), { conclusion: 'failure', output: { title: 'T2', summary: 'S2', text: 'X2' } }));
    assert.equal(second.id, first.id);
    assert.equal(fake.checkRuns[0].conclusion, 'failure');
    assert.equal(fake.checkRuns[0].output.title, 'T2');
    assert.equal(fake.checkRuns[0].output.text, 'X2');

    const other = review.upsertCheckRun(ctx, runPayload(annotations(3), { head_sha: sha('b') }));
    assert.equal(other.created, true);
    assert.notEqual(other.id, first.id);
    assert.equal(fake.checkRuns.length, 2, 'one run per head SHA');
  });

  it('8: check runs refused with 403 or 404 are typed unavailable and nothing is written; other failures are not', () => {
    for (const code of [403, 404]) {
      install({ checks: { workflow: code } });
      const r = review.upsertCheckRun(workflowCtx(), runPayload(annotations(3)));
      assert.equal(r.ok, false);
      assert.equal(r.unavailable, true, `HTTP ${code}`);
      assert.equal(r.http_status, code);
      assert.equal(typeof r.error, 'string');
      assert.equal(fake.writes().length, 0);
      assert.equal(fake.checkRuns.length, 0);
    }

    // A 500 on the create is a failure, not the fallback signal.
    install();
    fake.failNext(/--method POST .*check-runs/, { status: 500, message: 'Server Error' });
    const broken = review.upsertCheckRun(workflowCtx(), runPayload(annotations(3)));
    assert.equal(broken.ok, false);
    assert.equal(broken.unavailable, false);
    assert.equal(broken.partial, undefined);
    assert.equal(broken.http_status, 500);
    assert.equal(fake.checkRuns.length, 0);

    // A refusal while listing an existing run's annotations is also nothing-written.
    install();
    seedRun();
    fake.failNext(/check-runs\/\d+\/annotations/, { status: 403, message: 'Resource not accessible by integration' });
    const denied = review.upsertCheckRun(workflowCtx(), runPayload(annotations(3)));
    assert.equal(denied.unavailable, true);
    assert.equal(fake.writes().length, 1, 'only the seed write');
  });

  it('8b: a failure on page 2 is partial, names the run, and a re-run finishes it without creating a second run', () => {
    install();
    const ctx = workflowCtx();
    fake.failNext(/--method PATCH .*check-runs\/\d+/, { status: 500, message: 'Server Error' });
    const cut = review.upsertCheckRun(ctx, runPayload(annotations(120)));
    assert.equal(cut.ok, false);
    assert.equal(cut.partial, true);
    assert.equal(cut.unavailable, false);
    assert.equal(cut.id, fake.checkRuns[0].id);
    assert.equal(cut.http_status, 500);
    assert.equal(fake.checkRuns[0].annotations.length, 50, 'the create went through');

    const done = review.upsertCheckRun(ctx, runPayload(annotations(120)));
    assert.equal(done.ok, true);
    assert.equal(done.created, false, 'never retried by creating again');
    assert.equal(done.annotations_skipped, 50);
    assert.equal(done.annotations_posted, 70);
    assert.equal(fake.checkRuns.length, 1);
    assert.equal(fake.checkRuns[0].annotations.length, 120);

    // 403 after a write is still partial, not "unavailable": something was already posted.
    install();
    fake.failNext(/--method PATCH .*check-runs\/\d+/, { status: 403, message: 'Resource not accessible by integration' });
    const late = review.upsertCheckRun(workflowCtx(), runPayload(annotations(60)));
    assert.equal(late.partial, true);
    assert.equal(late.unavailable, false);
  });

  it('8c: updateCheckRun sends one PATCH, and types a refusal as unavailable', () => {
    install({ checks: { app: 403 } });
    const run = seedRun();
    const body = { status: 'completed', conclusion: 'neutral', output: { title: 'Superseded', summary: 'A newer push replaced this run.' } };

    const ok = review.updateCheckRun(workflowCtx(), run.id, body);
    assert.deepEqual(ok, { ok: true, id: run.id });
    assert.equal(fake.checkRuns[0].output.title, 'Superseded');
    assert.deepEqual(fake.writes().slice(1).map(methodOf), ['PATCH']);

    const denied = review.updateCheckRun(appCtx(), run.id, body);
    assert.equal(denied.ok, false);
    assert.equal(denied.unavailable, true);
    assert.equal(denied.http_status, 403);

    const gone = review.updateCheckRun(workflowCtx(), 999999, body);
    assert.equal(gone.ok, false);
    assert.equal(gone.http_status, 404);
  });

  it('10: postReview always sends event COMMENT and refuses a payload that carries an event', () => {
    install({ files: FILES });
    const ctx = workflowCtx();
    const r = review.postReview(ctx, 7, {
      commit_id: sha('a'),
      body: 'summary',
      comments: [{ path: 'src/a.js', line: 2, side: 'RIGHT', body: `note\n${findingMarker(fp(1))}` }],
    });
    assert.deepEqual(r, { ok: true, id: fake.reviews[0].id, inline: 1, folded: false });
    assert.equal(fake.writes()[0].input.event, 'COMMENT');
    assert.equal(fake.reviews[0].event, 'COMMENT');
    assert.equal(fake.reviewComments.length, 1);

    const calls = fake.calls().length;
    for (const event of ['APPROVE', 'REQUEST_CHANGES', 'COMMENT', undefined]) {
      assert.throws(() => review.postReview(ctx, 7, { commit_id: sha('a'), body: 'x', event }), TypeError, String(event));
    }
    assert.equal(fake.calls().length, calls, 'a refused payload makes no call');

    // A summary-only review has no comments key at all.
    const plain = review.postReview(ctx, 7, { commit_id: sha('a'), body: 'only a summary' });
    assert.deepEqual(plain, { ok: true, id: fake.reviews[1].id, inline: 0, folded: false });
    assert.equal(fake.writes()[1].input.comments, undefined);
  });

  it('11: a 422 on a comment line is retried once with every comment folded into the review body', () => {
    install({ files: FILES });
    const ctx = workflowCtx();
    const good = { path: 'src/a.js', line: 2, side: 'RIGHT', body: `good\n${findingMarker(fp(1))}` };
    const bad = { path: 'src/a.js', line: 7, side: 'RIGHT', body: `bad\n${findingMarker(fp(2))}` };
    const r = review.postReview(ctx, 7, { commit_id: sha('a'), body: 'summary', comments: [good, bad] });

    assert.deepEqual(r, { ok: true, id: fake.reviews[0].id, inline: 0, folded: true });
    const writes = fake.writes();
    assert.equal(writes.length, 2, 'the refused attempt and one retry, no more');
    assert.equal(writes[0].input.comments.length, 2);
    assert.equal(writes[1].input.comments, undefined);
    assert.equal(writes[1].input.event, 'COMMENT');
    assert.equal(fake.reviews.length, 1, 'exactly one stored review');
    assert.equal(fake.reviewComments.length, 0);
    const body = fake.reviews[0].body;
    assert.ok(body.startsWith('summary'));
    assert.match(body, /Findings that could not be placed on a line/);
    assert.ok(body.includes('`src/a.js:2`') && body.includes('`src/a.js:7`'));
    assert.ok(body.includes(findingMarker(fp(1))) && body.includes(findingMarker(fp(2))), 'markers survive the fold');

    // A line inside the diff that GitHub refuses anyway behaves the same.
    install({ files: FILES, rejectLines: ['src/a.js:3'] });
    const inDiff = review.postReview(workflowCtx(), 7, { commit_id: sha('a'), body: 'summary', comments: [{ path: 'src/a.js', line: 3, side: 'RIGHT', body: 'x' }] });
    assert.equal(inDiff.folded, true);
    assert.equal(fake.reviews.length, 1);
  });

  it('12: a second 422, a non-422 failure or a 422 with no comments is not retried into success', () => {
    install({ files: FILES });
    fake.failNext(/pulls\/7\/reviews/, { status: 422, message: 'Unprocessable Entity' });
    fake.failNext(/pulls\/7\/reviews/, { status: 422, message: 'Unprocessable Entity' });
    const twice = review.postReview(workflowCtx(), 7, { commit_id: sha('a'), body: 's', comments: [{ path: 'src/a.js', line: 2, side: 'RIGHT', body: 'x' }] });
    assert.equal(twice.ok, false);
    assert.equal(twice.http_status, 422);
    assert.equal(typeof twice.error, 'string');
    assert.equal(fake.writes().length, 2, 'one retry, no third attempt');
    assert.equal(fake.reviews.length, 0, 'still no stored review');

    install({ files: FILES });
    fake.failNext(/pulls\/7\/reviews/, { status: 500, message: 'Server Error' });
    const server = review.postReview(workflowCtx(), 7, { commit_id: sha('a'), body: 's', comments: [{ path: 'src/a.js', line: 2, side: 'RIGHT', body: 'x' }] });
    assert.equal(server.ok, false);
    assert.equal(server.http_status, 500);
    assert.equal(fake.writes().length, 1, 'a 500 is not retried');

    install({ files: FILES });
    fake.failNext(/pulls\/7\/reviews/, { status: 422, message: 'Unprocessable Entity' });
    const noComments = review.postReview(workflowCtx(), 7, { commit_id: sha('a'), body: 's' });
    assert.equal(noComments.ok, false);
    assert.equal(fake.writes().length, 1, 'nothing to fold, so nothing to retry');
  });

  it('13: postStatus posts the state and context with a description clipped to 140 characters', () => {
    install();
    const ok = review.postStatus(workflowCtx(), sha('a'), {
      state: 'success',
      context: 'aoforge/review',
      description: 'x'.repeat(200),
      target_url: 'https://example.com/runs/1',
    });
    assert.deepEqual(ok, { ok: true });
    const posted = fake.statuses[sha('a')][0];
    assert.equal(posted.state, 'success');
    assert.equal(posted.context, 'aoforge/review');
    assert.equal(posted.description.length, 140);
    assert.equal(posted.target_url, 'https://example.com/runs/1');

    const short = review.postStatus(workflowCtx(), sha('a'), { state: 'pending', context: 'aoforge/review', description: 'queued' });
    assert.equal(short.ok, true);
    assert.equal(fake.statuses[sha('a')][0].description, 'queued');

    const bad = review.postStatus(workflowCtx(), sha('a'), { state: 'great', context: 'aoforge/review', description: 'x' });
    assert.equal(bad.ok, false);
    assert.equal(bad.http_status, 422);
    assert.equal(typeof bad.error, 'string');
  });

  it('14: upsertStickyComment creates one bot comment, edits it in place, and leaves a human quoting the marker alone', () => {
    install();
    const ctx = workflowCtx();
    assert.throws(() => review.upsertStickyComment(ctx, 7, 'no marker on the first line'), TypeError);
    assert.throws(() => review.upsertStickyComment(ctx, 7, `intro\n${STICKY_MARKER}`), TypeError);
    assert.equal(fake.calls().length, 0, 'a refused body makes no call');

    const first = review.upsertStickyComment(ctx, 7, `${STICKY_MARKER}\nfirst`);
    assert.deepEqual(first, { ok: true, id: fake.issueComments[0].id, created: true });
    const second = review.upsertStickyComment(ctx, 7, `${STICKY_MARKER}\nsecond`);
    assert.deepEqual(second, { ok: true, id: first.id, created: false });
    assert.equal(fake.issueComments.length, 1);
    assert.equal(fake.issueComments[0].body, `${STICKY_MARKER}\nsecond`);
    assert.deepEqual(fake.writes().map(methodOf), ['POST', 'PATCH']);

    // A human whose comment starts with the marker is not the sticky comment.
    install();
    const human = fake.seedComment(`${STICKY_MARKER}\nquoted by a person`);
    const created = review.upsertStickyComment(workflowCtx(), 7, `${STICKY_MARKER}\nmine`);
    assert.equal(created.created, true);
    assert.equal(fake.issueComments.length, 2);
    assert.equal(fake.issueComments[0].id, human.id);
    assert.equal(fake.issueComments[0].body, `${STICKY_MARKER}\nquoted by a person`, 'the human comment is untouched');

    // The bot's sticky comment on page 2 is found and edited, not duplicated.
    install({ pageSize: 2 });
    fake.seedComment('first human');
    fake.seedComment('second human');
    const sticky = fake.seedComment(`${STICKY_MARKER}\nold`, { login: 'aoforge-review[bot]', type: 'Bot' });
    const edited = review.upsertStickyComment(workflowCtx(), 7, `${STICKY_MARKER}\nnew`);
    assert.deepEqual(edited, { ok: true, id: sticky.id, created: false });
    assert.equal(fake.issueComments.length, 3);
    assert.equal(fake.issueComments[2].body, `${STICKY_MARKER}\nnew`);

    const missing = review.upsertStickyComment(workflowCtx(), 99, `${STICKY_MARKER}\nx`);
    assert.equal(missing.ok, false);
    assert.equal(typeof missing.error, 'string');
  });

  it('15: every call runs under the identity it was given, and the token never leaves in a result', () => {
    // One pass through every function that talks to GitHub.
    const everything = (ctx) => [
      review.readPrHead(ctx, 7),
      review.readPrFiles(ctx, 7),
      review.findCheckRun(ctx, sha('a'), CHECK_NAME),
      review.upsertCheckRun(ctx, runPayload(annotations(60))),
      review.listPostedFingerprints(ctx, 7),
      review.postReview(ctx, 7, { commit_id: sha('a'), body: 'summary', comments: [{ path: 'src/a.js', line: 2, side: 'RIGHT', body: 'x' }] }),
      review.postStatus(ctx, sha('a'), { state: 'success', context: 'aoforge/review', description: 'done' }),
      review.upsertStickyComment(ctx, 7, `${STICKY_MARKER}\nsummary`),
    ];

    for (const [kind, ctx] of [['app', appCtx()], ['workflow', workflowCtx()]]) {
      install({ files: FILES });
      const results = everything(ctx);
      assert.ok(results.every((r) => r.ok === true), JSON.stringify(results));
      const calls = fake.calls();
      assert.ok(calls.length > 8);
      assert.ok(calls.every((c) => c.actor === kind), `every call ran as ${kind}`);
      assert.ok(!JSON.stringify(results).includes(APP_TOKEN), 'no result carries the token');
      assert.equal(fake.reviews.length, 1);
    }

    // The failure message of a call that echoes the token back is scrubbed too.
    install();
    fake.failNext('statuses', { status: 500, message: `bad credentials ${APP_TOKEN}` });
    const failed = review.postStatus(appCtx(), sha('a'), { state: 'success', context: 'aoforge/review', description: 'x' });
    assert.equal(failed.ok, false);
    assert.ok(!JSON.stringify(failed).includes(APP_TOKEN), failed.error);
  });
});
