'use strict';

/**
 * Tests for __fixtures__/gh-review-fake.cjs (TRD 86-02): the stateful fake GitHub every review-posting test in
 * objective 86 runs against. They keep the fake honest before 86-04 and 86-05 trust it: each case installs the fake
 * through gh-client's `_setRunGh` seam and drives it with `client.ghRead` / `ghWrite` / `ghPaginate`, never
 * `fake.runGh` directly, so the seam itself is proven and the answers are what the posting code will see.
 *
 * Hermetic: no network, no real `gh`, no ~/.claude. gh-client's pacing is stubbed (`_setSleep`, `_setNow`) so the suite
 * stays fast. The fixture builders of 86-01 run in a parallel wave and are not a dependency: this file carries its own
 * `sha` helper and literal patch strings.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('./gh-client.cjs');
const { createReviewFake } = require('./__fixtures__/gh-review-fake.cjs');

const REPO = 'example-org/example-repo';
const RUNS = `repos/${REPO}/check-runs`;
const APP = { env: { GH_TOKEN: 'fake-app-token' } };

const sha = (c) => c.repeat(40);

// src/a.js: new lines 1-4 and 10-13 are in the diff (2 and 11 added); 5-9 and 14+ are outside it.
const PATCH_A = [
  '@@ -1,3 +1,4 @@',
  ' one',
  '+two',
  ' three',
  ' four',
  '@@ -10,3 +10,4 @@',
  ' ten',
  '+eleven',
  ' twelve',
  ' thirteen',
].join('\n');
// src/b.js: a removed line. RIGHT lines 30 and 31 (keep, tail); LEFT lines 30-32 (keep, gone, tail).
const PATCH_B = ['@@ -30,3 +30,2 @@', ' keep', '-gone', ' tail'].join('\n');
// src/c.js: "\ No newline at end of file" markers never count as a line on either side.
const PATCH_C = ['@@ -1,1 +1,1 @@', '-old', '\\ No newline at end of file', '+new', '\\ No newline at end of file'].join('\n');

const FILES = [
  { filename: 'src/a.js', status: 'modified', additions: 2, deletions: 0, changes: 2, patch: PATCH_A },
  { filename: 'src/b.js', status: 'modified', additions: 0, deletions: 1, changes: 1, patch: PATCH_B },
  { filename: 'src/c.js', status: 'modified', additions: 1, deletions: 1, changes: 2, patch: PATCH_C },
  { filename: 'docs/d.md', status: 'added', additions: 2, deletions: 0, changes: 2, patch: '@@ -0,0 +1,2 @@\n+alpha\n+beta' },
  { filename: 'assets/e.png', status: 'added', additions: 0, deletions: 0, changes: 0 },
];

let fake;

/** A fresh fake installed ONLY through the client seam, with the pacing stubbed. */
function install(options) {
  fake = createReviewFake(options);
  client._setRunGh(fake.runGh);
  return fake;
}

const j = (r) => JSON.parse(r.stdout);
const get = (apiPath, opts) => client.ghRead(['api', apiPath], opts);
const post = (apiPath, body, opts) => client.ghWrite(['api', '--method', 'POST', apiPath, '--input', '-'], { input: JSON.stringify(body), ...opts });
const patch = (apiPath, body, opts) => client.ghWrite(['api', '--method', 'PATCH', apiPath, '--input', '-'], { input: JSON.stringify(body), ...opts });

const annotations = (n, from = 1) => Array.from({ length: n }, (_, i) => ({
  path: 'src/a.js',
  start_line: from + i,
  end_line: from + i,
  annotation_level: 'warning',
  title: 'finding',
  message: `finding ${from + i}`,
}));
const output = (extra = {}) => ({ title: 'AOForge Review', summary: 'a summary', ...extra });
const runBody = (extra = {}) => ({ name: 'AOForge Review', head_sha: sha('a'), status: 'in_progress', external_id: 'review-7', ...extra });

function assertHttp(r, status) {
  assert.equal(r.ok, false);
  assert.match(r.stderr, new RegExp(`\\(HTTP ${status}\\)`));
}

beforeEach(() => {
  client._setSleep(() => {});
  client._setNow(() => 0);
});

afterEach(() => {
  client._resetClient();
});

// ─── Tests 1-2: the pull request and its files ───────────────────────────────

describe('pull request head and files', () => {
  it('1. GET pulls/7 returns the seeded head; push moves it; an unknown PR is a 404', () => {
    install();

    const first = get(`repos/${REPO}/pulls/7`);
    assert.equal(first.ok, true);
    const pr = j(first);
    assert.equal(pr.number, 7);
    assert.equal(pr.state, 'open');
    assert.equal(pr.head.sha, sha('a'));
    assert.equal(pr.head.ref, 'feature');
    assert.equal(pr.base.ref, 'main');

    fake.push(sha('b'), []);
    assert.equal(j(get(`repos/${REPO}/pulls/7`)).head.sha, sha('b'));
    assert.equal(fake.head, sha('b'));

    assertHttp(get(`repos/${REPO}/pulls/99`), 404);
    assertHttp(get(`repos/${REPO}/pulls/99/files`), 404);
    assertHttp(get('repos/example-org/other-repo/pulls/7'), 404);
  });

  it('2. pulls/7/files pages the current head\'s files (pageSize 2, 5 files) and follows a push', () => {
    install({ files: FILES, pageSize: 2 });

    const paged = client.ghRead(['api', '--paginate', '--slurp', `repos/${REPO}/pulls/7/files`]);
    assert.equal(paged.ok, true);
    assert.deepEqual(j(paged).map((page) => page.length), [2, 2, 1]);

    const all = client.ghPaginate(`repos/${REPO}/pulls/7/files`);
    assert.equal(all.ok, true);
    assert.deepEqual(all.items.map((f) => f.filename), FILES.map((f) => f.filename));
    assert.equal(all.items[0].patch, PATCH_A);

    fake.push(sha('b'), [FILES[3]]);
    const after = client.ghPaginate(`repos/${REPO}/pulls/7/files`);
    assert.deepEqual(after.items.map((f) => f.filename), ['docs/d.md']);

    // A push that changes no file leaves an empty list, not an error.
    fake.push(sha('c'), []);
    assert.deepEqual(client.ghPaginate(`repos/${REPO}/pulls/7/files`).items, []);
  });
});

// ─── Tests 3-6: check runs ───────────────────────────────────────────────────

describe('check runs', () => {
  it('3. a created run is listed by commit and check_name; another name or another SHA is not', () => {
    install();
    assert.equal(post(RUNS, runBody()).ok, true);
    assert.equal(post(RUNS, runBody({ name: 'Other Check' })).ok, true);
    assert.equal(post(RUNS, runBody({ head_sha: sha('b') })).ok, true);

    const named = j(get(`repos/${REPO}/commits/${sha('a')}/check-runs?check_name=AOForge%20Review`));
    assert.equal(named.total_count, 1);
    assert.equal(named.check_runs.length, 1);
    assert.equal(named.check_runs[0].name, 'AOForge Review');
    assert.equal(named.check_runs[0].head_sha, sha('a'));
    assert.equal(named.check_runs[0].external_id, 'review-7');
    assert.equal(named.check_runs[0].app.slug, 'workflow');
    assert.equal(named.check_runs[0].annotations, undefined, 'annotations come from their own endpoint');

    const onB = j(get(`repos/${REPO}/commits/${sha('b')}/check-runs?check_name=AOForge%20Review`));
    assert.equal(onB.total_count, 1);
    assert.equal(onB.check_runs[0].head_sha, sha('b'));

    assert.equal(j(get(`repos/${REPO}/commits/${sha('a')}/check-runs`)).total_count, 2);
    assert.equal(j(get(`repos/${REPO}/commits/${sha('c')}/check-runs?check_name=AOForge%20Review`)).total_count, 0);

    // The paginated form wraps one envelope per page.
    const slurped = client.ghRead(['api', '--paginate', '--slurp', `repos/${REPO}/commits/${sha('a')}/check-runs?check_name=AOForge%20Review`]);
    assert.equal(slurped.ok, true);
    assert.equal(j(slurped).length, 1);
    assert.equal(j(slurped)[0].total_count, 1);

    // A run is also readable by id; an unknown id is a 404.
    assert.equal(j(get(`${RUNS}/70001`)).name, 'AOForge Review');
    assertHttp(get(`${RUNS}/12345`), 404);
  });

  it('4. 51 annotations in one call is a 422 that stores nothing; 50 is stored and a PATCH appends', () => {
    install();

    const tooMany = post(RUNS, runBody({ output: output({ annotations: annotations(51) }) }));
    assertHttp(tooMany, 422);
    assert.equal(fake.checkRuns.length, 0);

    const created = post(RUNS, runBody({ output: output({ annotations: annotations(50) }) }));
    assert.equal(created.ok, true);
    assert.equal(j(created).id, 70001);
    assert.equal(j(created).output.annotations_count, 50);
    assert.equal(fake.checkRuns[0].annotations.length, 50);

    const appended = patch(`${RUNS}/70001`, { output: output({ annotations: annotations(20, 51) }) });
    assert.equal(appended.ok, true);
    assert.equal(j(appended).output.annotations_count, 70);
    assert.equal(fake.checkRuns[0].annotations.length, 70);

    // A PATCH over the limit changes nothing, including the annotations already stored.
    assertHttp(patch(`${RUNS}/70001`, { output: output({ annotations: annotations(51, 71) }) }), 422);
    assert.equal(fake.checkRuns[0].annotations.length, 70);

    // The annotations endpoint serves them in storage order, in pages of 30.
    const listed = client.ghPaginate(`${RUNS}/70001/annotations`);
    assert.equal(listed.ok, true);
    assert.equal(listed.items.length, 70);
    assert.equal(listed.items[0].message, 'finding 1');
    assert.equal(listed.items[69].message, 'finding 70');
    const pages = j(client.ghRead(['api', '--paginate', '--slurp', `${RUNS}/70001/annotations`]));
    assert.deepEqual(pages.map((page) => page.length), [30, 30, 10]);
  });

  it('5. GitHub\'s other refusals are 422s that change nothing', () => {
    install();
    assert.equal(post(RUNS, runBody({ output: output() })).ok, true);
    const before = JSON.stringify(fake.checkRuns);

    // output needs both title and summary
    assertHttp(patch(`${RUNS}/70001`, { output: { title: 'only a title' } }), 422);
    assertHttp(patch(`${RUNS}/70001`, { output: { summary: 'only a summary' } }), 422);
    // summary and text are capped at 65,535 characters
    assertHttp(patch(`${RUNS}/70001`, { output: output({ summary: 'x'.repeat(65536) }) }), 422);
    assertHttp(patch(`${RUNS}/70001`, { output: output({ text: 'x'.repeat(65536) }) }), 422);
    // a completed run needs a conclusion
    assertHttp(patch(`${RUNS}/70001`, { status: 'completed' }), 422);
    assertHttp(post(RUNS, runBody({ status: 'completed' })), 422);
    // annotations: a level outside notice|warning|failure, a missing field, an inverted range
    assertHttp(patch(`${RUNS}/70001`, { output: output({ annotations: [{ ...annotations(1)[0], annotation_level: 'error' }] }) }), 422);
    const noMessage = annotations(1)[0];
    delete noMessage.message;
    assertHttp(patch(`${RUNS}/70001`, { output: output({ annotations: [noMessage] }) }), 422);
    assertHttp(patch(`${RUNS}/70001`, { output: output({ annotations: [{ ...annotations(1)[0], start_line: 9, end_line: 3 }] }) }), 422);
    // a name is required
    assertHttp(post(RUNS, runBody({ name: '' })), 422);
    assertHttp(patch(`${RUNS}/70001`, { name: '' }), 422);

    assert.equal(JSON.stringify(fake.checkRuns), before);
    assert.equal(fake.checkRuns.length, 1);

    // The limits are inclusive: exactly 65,535 characters and a conclusion are accepted.
    assert.equal(patch(`${RUNS}/70001`, { output: output({ summary: 'x'.repeat(65535), text: 'y'.repeat(65535) }) }).ok, true);
    const done = patch(`${RUNS}/70001`, { status: 'completed', conclusion: 'neutral', head_sha: sha('f') });
    assert.equal(done.ok, true);
    assert.equal(j(done).status, 'completed');
    assert.equal(j(done).conclusion, 'neutral');
    assert.equal(j(done).head_sha, sha('a'), 'head_sha in a PATCH is ignored');
    assert.equal(j(done).output.text.length, 65535, 'a PATCH that leaves text out keeps it');
  });

  it('6. checks 403 / 404 refuse the identity that has no check access; the other identity still works', () => {
    install({ checks: { workflow: 403 } });

    const refused = post(RUNS, runBody());
    assertHttp(refused, 403);
    assert.equal(j(refused).message, 'Resource not accessible by integration');
    assert.equal(fake.checkRuns.length, 0);
    assertHttp(get(`repos/${REPO}/commits/${sha('a')}/check-runs`), 403);

    const viaApp = post(RUNS, runBody(), APP);
    assert.equal(viaApp.ok, true);
    assert.equal(j(viaApp).app.slug, 'app');
    assertHttp(patch(`${RUNS}/70001`, { status: 'in_progress' }), 403);
    assert.equal(patch(`${RUNS}/70001`, { status: 'in_progress' }, APP).ok, true);

    install({ checks: { workflow: 404 } });
    const missing = post(RUNS, runBody());
    assertHttp(missing, 404);
    assert.equal(j(missing).message, 'Not Found');

    // The other way round: the App token is the one refused.
    install({ checks: { app: 403 } });
    assertHttp(post(RUNS, runBody(), APP), 403);
    assert.equal(post(RUNS, runBody()).ok, true);

    // A token that is not the App's is the workflow identity.
    install({ checks: { workflow: 403 } });
    assertHttp(post(RUNS, runBody(), { env: { GH_TOKEN: 'fake-workflow-token' } }), 403);
  });
});

// ─── Tests 7-9 and 15-16: batched reviews and their review comments ─────────

describe('reviews', () => {
  const REVIEWS = `repos/${REPO}/pulls/7/reviews`;
  const review = (comments, extra = {}) => ({ commit_id: sha('a'), body: 'Review body', event: 'COMMENT', comments, ...extra });
  const note = (path, line, extra = {}) => ({ path, line, side: 'RIGHT', body: `note on ${path}:${line}`, ...extra });

  it('7. a comment on a line outside the head diff is a 422 for the whole review; in-hunk comments are stored', () => {
    install({ files: FILES });

    const bad = post(REVIEWS, review([note('src/a.js', 2), note('src/a.js', 6)]));
    assertHttp(bad, 422);
    assert.match(bad.stderr, /must be part of the diff/);
    assert.match(bad.stdout, /must be part of the diff/);
    assert.equal(fake.reviews.length, 0, 'the valid first comment is not stored on its own');
    assert.equal(fake.reviewComments.length, 0);

    // A file that is not in the diff, and a file with no patch (binary), have no commentable line at all.
    assertHttp(post(REVIEWS, review([note('src/other.js', 1)])), 422);
    assertHttp(post(REVIEWS, review([note('assets/e.png', 1)])), 422);

    const good = post(REVIEWS, review([note('src/a.js', 2), note('src/a.js', 11), note('docs/d.md', 1)]));
    assert.equal(good.ok, true);
    const stored = j(good);
    assert.equal(stored.id, 80001);
    assert.equal(stored.user.type, 'Bot');
    assert.equal(stored.user.login, 'github-actions[bot]');
    assert.equal(stored.state, 'COMMENTED');
    assert.equal(stored.event, 'COMMENT');
    assert.equal(stored.commit_id, sha('a'));
    assert.equal(stored.body, 'Review body');

    assert.equal(fake.reviews.length, 1);
    assert.deepEqual(fake.reviewComments.map((c) => `${c.path}:${c.line}`), ['src/a.js:2', 'src/a.js:11', 'docs/d.md:1']);
    assert.deepEqual(fake.reviewComments.map((c) => c.id), [90001, 90002, 90003]);
    for (const c of fake.reviewComments) {
      assert.equal(c.pull_request_review_id, 80001);
      assert.equal(c.side, 'RIGHT');
      assert.equal(c.user.type, 'Bot');
      assert.equal(c.commit_id, sha('a'));
    }

    // The App identity authors what it posts.
    const viaApp = post(REVIEWS, review([note('src/a.js', 4)]), APP);
    assert.equal(j(viaApp).user.login, 'aoforge-review[bot]');

    // Both lists answer, in storage order.
    const listedReviews = client.ghPaginate(REVIEWS);
    assert.deepEqual(listedReviews.items.map((r) => r.id), [80001, 80002]);
    const listedComments = client.ghPaginate(`repos/${REPO}/pulls/7/comments`);
    assert.equal(listedComments.items.length, 4);
    assert.equal(listedComments.items[3].path, 'src/a.js');

    // Another PR has no reviews.
    assertHttp(post(`repos/${REPO}/pulls/99/reviews`, review([])), 404);
    assertHttp(get(`repos/${REPO}/pulls/99/reviews`), 404);
  });

  it('8. rejectLines refuses a comment that is in the diff', () => {
    install({ files: FILES, rejectLines: ['src/a.js:11'] });

    const refused = post(REVIEWS, review([note('src/a.js', 11)]));
    assertHttp(refused, 422);
    assert.match(refused.stderr, /must be part of the diff/);
    assert.equal(fake.reviews.length, 0);

    assert.equal(post(REVIEWS, review([note('src/a.js', 12)])).ok, true);
    assert.equal(fake.reviews.length, 1);
  });

  it('9. an unknown event or an empty COMMENT is a 422; the event is recorded as sent', () => {
    install({ files: FILES });

    assertHttp(post(REVIEWS, review([note('src/a.js', 2)], { event: 'MERGE' })), 422);
    assertHttp(post(REVIEWS, { commit_id: sha('a'), body: 'no event', comments: [] }), 422);
    assertHttp(post(REVIEWS, review([], { body: '' })), 422);
    assertHttp(post(REVIEWS, review([], { body: '   ', event: 'REQUEST_CHANGES' })), 422);
    assert.equal(fake.reviews.length, 0);

    // An empty body is fine when there are comments (the diff comments are the review).
    const commentsOnly = post(REVIEWS, review([note('src/a.js', 2)], { body: '' }));
    assert.equal(commentsOnly.ok, true);
    assert.equal(j(commentsOnly).state, 'COMMENTED');

    const changes = post(REVIEWS, review([], { event: 'REQUEST_CHANGES', body: 'Please fix' }));
    assert.equal(j(changes).state, 'CHANGES_REQUESTED');
    assert.equal(j(changes).event, 'REQUEST_CHANGES');

    // The fake records APPROVE as sent: the posting code's own tests assert it never sends one.
    const approved = post(REVIEWS, review([], { event: 'APPROVE', body: '' }));
    assert.equal(j(approved).state, 'APPROVED');
    assert.equal(fake.reviews.at(-1).event, 'APPROVE');
  });

  it('15. the patch walk: RIGHT and LEFT lines, markers, and a push that changes the diff', () => {
    install({ files: FILES });
    const accepts = (n) => post(REVIEWS, review([n])).ok;

    // src/a.js: hunks cover new lines 1-4 and 10-13.
    for (const line of [1, 2, 3, 4, 10, 11, 12, 13]) assert.equal(accepts(note('src/a.js', line)), true, `a.js:${line}`);
    for (const line of [0, 5, 9, 14]) assert.equal(accepts(note('src/a.js', line)), false, `a.js:${line}`);

    // src/b.js: a removed line is on the LEFT side only.
    assert.equal(accepts(note('src/b.js', 30)), true);
    assert.equal(accepts(note('src/b.js', 31)), true);
    assert.equal(accepts(note('src/b.js', 32)), false, 'RIGHT stops at the new file\'s last line');
    assert.equal(accepts(note('src/b.js', 31, { side: 'LEFT' })), true, 'the removed line');
    assert.equal(accepts(note('src/b.js', 32, { side: 'LEFT' })), true);
    assert.equal(accepts(note('src/b.js', 33, { side: 'LEFT' })), false);
    assert.equal(accepts(note('src/b.js', 29)), false);
    assert.equal(accepts(note('src/b.js', 30, { side: 'MIDDLE' })), false);

    // src/c.js: "\ No newline at end of file" is not a line on either side.
    assert.equal(accepts(note('src/c.js', 1)), true);
    assert.equal(accepts(note('src/c.js', 2)), false);
    assert.equal(accepts(note('src/c.js', 1, { side: 'LEFT' })), true);
    assert.equal(accepts(note('src/c.js', 2, { side: 'LEFT' })), false);

    // A comment with a missing field is refused, not stored half-way.
    assert.equal(accepts({ path: 'src/a.js', line: 2 }), false);
    assert.equal(accepts({ body: 'no path', line: 2 }), false);
    assert.equal(accepts(note('src/a.js', 2.5)), false);

    // A push replaces the diff: what was valid on the old head is refused on the new one.
    fake.push(sha('b'), [FILES[3]]);
    assert.equal(accepts(note('src/a.js', 2)), false);
    assert.equal(accepts(note('docs/d.md', 2)), true);

    // A malformed literal patch is loud at push time and leaves the head alone.
    assert.throws(() => fake.push(sha('c'), [{ filename: 'x.js', patch: '@@ -1 +1 @@\nX not a diff line' }]), /not a diff line/);
    assert.equal(fake.head, sha('b'));
  });

  it('16. a review field or a comment field the fake does not model is loud, not dropped', () => {
    install({ files: FILES });

    const multiLine = post(REVIEWS, review([note('src/a.js', 4, { start_line: 2 })]));
    assert.equal(multiLine.ok, false);
    assert.match(multiLine.stderr, /^\[gh-review-fake\] unsupported field 'start_line'/);
    const odd = post(REVIEWS, review([], { pull_request_number: 7 }));
    assert.match(odd.stderr, /^\[gh-review-fake\] unsupported field 'pull_request_number'/);
    assert.equal(fake.reviews.length, 0);
    assert.equal(fake.reviewComments.length, 0);
  });
});

// ─── Test 10: commit statuses, issue comments and seeded human comments ─────

describe('commit statuses and comments', () => {
  const STATUSES = `repos/${REPO}/statuses/${sha('a')}`;
  const COMMENTS = `repos/${REPO}/issues/7/comments`;

  it('10. statuses are stored newest first; issue comments post, page and patch; a human is a User', () => {
    install({ files: FILES, pageSize: 2 });

    const first = post(STATUSES, { state: 'pending', context: 'AOForge Review', description: 'running', target_url: 'https://example.com/run/1' });
    assert.equal(first.ok, true);
    assert.equal(j(first).state, 'pending');
    const second = post(STATUSES, { state: 'success', context: 'AOForge Review', description: 'd'.repeat(140) });
    assert.equal(second.ok, true);
    assert.deepEqual(fake.statuses[sha('a')].map((s) => s.state), ['success', 'pending']);
    assert.deepEqual(Object.keys(fake.statuses), [sha('a')]);

    assertHttp(post(STATUSES, { state: 'success', context: 'AOForge Review', description: 'd'.repeat(141) }), 422);
    assertHttp(post(STATUSES, { state: 'ok', context: 'AOForge Review' }), 422);
    assertHttp(post(STATUSES, { context: 'AOForge Review' }), 422);
    assert.equal(fake.statuses[sha('a')].length, 2);

    // Issue comments: a human first, then the posting identity.
    const human = fake.seedComment('looks good to me');
    assert.equal(human.user.type, 'User');
    assert.notEqual(human.user.login, 'github-actions[bot]');
    const bot = fake.seedComment('another bot', { login: 'dependabot[bot]', type: 'Bot' });
    assert.equal(bot.user.type, 'Bot');

    const posted = post(COMMENTS, { body: 'AOForge review summary' });
    assert.equal(posted.ok, true);
    assert.equal(j(posted).user.login, 'github-actions[bot]');
    assert.equal(j(posted).user.type, 'Bot');
    assert.equal(fake.issueComments.length, 3);
    assertHttp(post(COMMENTS, { body: '' }), 422);
    assertHttp(post(`repos/${REPO}/issues/99/comments`, { body: 'x' }), 404);

    // Paged by pageSize 2: [2, 1].
    const pages = j(client.ghRead(['api', '--paginate', '--slurp', COMMENTS]));
    assert.deepEqual(pages.map((page) => page.length), [2, 1]);
    assert.equal(client.ghPaginate(COMMENTS).items.length, 3);

    const edited = patch(`repos/${REPO}/issues/comments/${j(posted).id}`, { body: 'AOForge review summary (updated)' });
    assert.equal(edited.ok, true);
    assert.equal(j(edited).body, 'AOForge review summary (updated)');
    assert.notEqual(j(edited).updated_at, j(edited).created_at);
    assert.equal(fake.issueComments.at(-1).body, 'AOForge review summary (updated)');
    assertHttp(patch(`repos/${REPO}/issues/comments/424242`, { body: 'x' }), 404);
    assertHttp(patch(`repos/${REPO}/issues/comments/${j(posted).id}`, { body: '' }), 422);

    // A seeded review comment is another author's and shows up in the review-comment list.
    const seeded = fake.seedReviewComment({ path: 'src/a.js', line: 2, body: 'a human note' });
    assert.equal(seeded.user.type, 'User');
    const listed = client.ghPaginate(`repos/${REPO}/pulls/7/comments`).items;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].body, 'a human note');
    assert.equal(fake.reviewComments.length, 1);
  });
});

// ─── Tests 11-12: the call log and the loud gap ──────────────────────────────

describe('call log and unsupported argv', () => {
  it('11. calls() records the actor per call; writes() holds only the POST and PATCH calls', () => {
    install();
    get(`repos/${REPO}/pulls/7`);
    const body = runBody();
    post(RUNS, body, APP);
    get(`${RUNS}/70001`, APP);
    patch(`${RUNS}/70001`, { status: 'in_progress' });
    get(`repos/${REPO}/pulls/7`, { env: { GH_TOKEN: 'something-else' } });

    const calls = fake.calls();
    assert.deepEqual(calls.map((c) => c.actor), ['workflow', 'app', 'app', 'workflow', 'workflow']);
    assert.equal(calls[0].input, null);
    assert.deepEqual(calls[1].input, body);
    assert.deepEqual(calls[1].args, ['api', '--method', 'POST', RUNS, '--input', '-']);

    const writes = fake.writes();
    assert.deepEqual(writes.map((w) => w.args[2]), ['POST', 'PATCH']);
    assert.deepEqual(writes.map((w) => w.actor), ['app', 'workflow']);

    // The log is a copy: editing it does not edit the fake's record.
    calls[1].input.name = 'tampered';
    calls[1].args.length = 0;
    assert.equal(fake.calls()[1].input.name, 'AOForge Review');
    assert.equal(fake.calls()[1].args.length, 6);
  });

  it('12. an argv the fake does not implement fails loudly', () => {
    install();
    for (const argv of [
      ['api', `repos/${REPO}/hooks`],
      ['pr', 'view', '7'],
      ['api', '--paginate', `repos/${REPO}/pulls/7/files`],
      ['api', '--jq', '.number', `repos/${REPO}/pulls/7`],
      ['api', '--method', 'DELETE', `${RUNS}/70001`],
    ]) {
      const r = client.ghRead(argv);
      assert.equal(r.ok, false, argv.join(' '));
      assert.match(r.stderr, /^\[gh-review-fake\] unsupported:/, argv.join(' '));
    }
  });
});

// ─── Tests 13-14: failure injection and write hooks ──────────────────────────

describe('failNext and onWrite', () => {
  it('13. failNext fails exactly the next matching call, in the gh error shape; the call after it succeeds', () => {
    install();

    fake.failNext('check-runs', { status: 500, message: 'Server Error' });
    // A call that does not match is untouched and does not consume the failure.
    assert.equal(get(`repos/${REPO}/pulls/7`).ok, true);

    const failed = get(`repos/${REPO}/commits/${sha('a')}/check-runs`);
    assertHttp(failed, 500);
    assert.equal(j(failed).message, 'Server Error');
    assert.equal(get(`repos/${REPO}/commits/${sha('a')}/check-runs`).ok, true);

    // A failed write stores nothing and fires no hook.
    const hooked = [];
    fake.onWrite((w) => hooked.push(w));
    fake.failNext(/--method POST .*check-runs/, { status: 502, message: 'Bad Gateway' });
    assertHttp(post(RUNS, runBody()), 502);
    assert.equal(fake.checkRuns.length, 0);
    assert.equal(hooked.length, 0);
    assert.equal(post(RUNS, runBody()).ok, true);
    assert.equal(hooked.length, 1);

    // Failures queue and are served in order, one per matching call.
    fake.failNext('pulls/7', { status: 503, message: 'Service Unavailable' });
    fake.failNext('pulls/7', { status: 404, message: 'Not Found' });
    assertHttp(get(`repos/${REPO}/pulls/7`), 503);
    assertHttp(get(`repos/${REPO}/pulls/7`), 404);
    assert.equal(get(`repos/${REPO}/pulls/7`).ok, true);

    // A secondary rate limit is retried by gh-client (pacing stubbed): the one-shot failure, then success.
    fake.failNext(RUNS, { status: 403, message: 'You have exceeded a secondary rate limit' });
    const retried = post(RUNS, runBody({ name: 'Second' }));
    assert.equal(retried.ok, true);
    assert.equal(retried.attempts, 2);

    assert.throws(() => fake.failNext(42, { status: 500, message: 'x' }), TypeError);
    assert.throws(() => fake.failNext('x', { message: 'no status' }), TypeError);
  });

  it('14. onWrite receives each successful write; a hook that pushes moves the head for the next call', () => {
    install();
    const seen = [];
    const off = fake.onWrite((w) => seen.push(w));

    const body = runBody();
    assert.equal(post(RUNS, body).ok, true);
    assert.equal(get(`repos/${REPO}/pulls/7`).ok, true);
    assertHttp(post(RUNS, runBody({ name: '' })), 422);
    assert.equal(seen.length, 1, 'a read and a refused write fire nothing');
    assert.deepEqual(seen[0].args, ['api', '--method', 'POST', RUNS, '--input', '-']);
    assert.deepEqual(seen[0].input, body);

    off();
    assert.equal(patch(`${RUNS}/70001`, { status: 'in_progress' }).ok, true);
    assert.equal(seen.length, 1, 'a removed hook is not called');

    // The stale-head race: the first write lands, then a push moves the head under the caller.
    fake.onWrite(() => fake.push(sha('c'), []));
    assert.equal(j(get(`repos/${REPO}/pulls/7`)).head.sha, sha('a'));
    assert.equal(post(RUNS, runBody({ name: 'Racing' })).ok, true);
    assert.equal(j(get(`repos/${REPO}/pulls/7`)).head.sha, sha('c'));
  });
});
