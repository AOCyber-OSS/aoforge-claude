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

    // The files of a head that was never pushed do not exist: an empty list, not an error.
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
