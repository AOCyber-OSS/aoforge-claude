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
const { findingMarker } = require('./review/fingerprint.cjs');
const review = require('./gh-review.cjs');

const REPO = 'example-org/example-repo';
const APP_TOKEN = 'fake-app-token';
const CHECK_NAME = 'AOForge Review';

const sha = (c) => c.repeat(40);
/** A 16-hex fingerprint that is easy to tell apart in a failure message. */
const fp = (n) => n.toString(16).padStart(16, '0');

let fake = null;

/** A fresh fake installed ONLY through the client seam. */
function install(options) {
  fake = createReviewFake(options);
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
    if (fake) for (const stored of fake.reviews) assert.equal(stored.event, 'COMMENT', `review ${stored.id} was not a COMMENT review`);
  } finally {
    fake = null;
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
