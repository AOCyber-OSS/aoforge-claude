'use strict';

// github-reader.test.cjs (TRD 99-03) — claimed issues and open or draft PRs of each known repo, one bounded GraphQL
// request per repo, answered by the strict fake through gh-client's seam (no network, no real gh).
//
// Test list (in this order):
//    8. PR nodes -> {repo, number, url, title, draft, head, base, author, updated_at, files: [{path, status}],
//       files_truncated, linked_issues}; linked issues from closingIssuesReferences and from body refs to this repo
//       only, never `o/other#12`.
//    9. A PR body over 4000 characters is cut to 4000 (body_truncated: true).
//   10. One request per repo: the exact argv, with timeout GH_LIMITS.perCallMs (20000).
//   11. Bounds: more repos than maxRepos -> skipped `limit`; a failing and a timed-out repo are skipped with reasons
//       while the others are read; remaining below the rate floor skips the rest `rate limit low`.
//   12. A GraphQL `errors` answer is skipped with the first error message.
//   13. No network: the fake saw every request and PATH holds no gh.
//   14. wrong-owner: alpha PR 7's `#12` links alpha's issue 12 only; beta's PR mentioning o/alpha#12 links nothing.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('../gh-client.cjs');
const { fakeGitHub, cassette, requestFor } = require('../__fixtures__/overlap-gh-fake.cjs');
const gr = require('./github-reader.cjs');

afterEach(() => client._setRunGh(null));

const install = (spec) => {
  const gh = fakeGitHub({ query: gr.queryFor(gr.GH_LIMITS), ...spec });
  client._setRunGh(gh.run);
  return gh;
};
const alphaPrs = () => gr.prsOf(cassette('o/alpha').data.repository.pullRequests.nodes, { repo: 'o/alpha' });

describe('8-9. prsOf', () => {
  test('8. PR records with files, truncation and linked issues', () => {
    const [p7, p8] = alphaPrs();
    assert.deepEqual(p7, {
      repo: 'o/alpha', number: 7, url: 'https://github.com/o/alpha/pull/7', title: 'Cancel sets the subscription status',
      draft: false, head: 'fix/12-billing', base: 'main', author: 'kim-fixture', updated_at: '2026-12-29T11:00:00Z',
      body: 'Closes #12', body_truncated: false,
      files: [{ path: 'internal/billing/sub.go', status: 'M' }, { path: 'internal/dashboard/tile.go', status: 'M' }],
      files_truncated: false, linked_issues: [12],
    });
    assert.equal(p8.draft, true);
    assert.equal(p8.files.length, 100);
    assert.deepEqual(p8.files[0], { path: 'migrations/0003_drop.sql', status: 'A' });
    assert.equal(p8.files_truncated, true);
    assert.deepEqual(p8.linked_issues, []);
  });

  test('8. body refs: #N, Closes/Fixes #N, own-repo slug and issue URLs; another repo never', () => {
    const body = 'Fixes #3, see #4 and o/alpha#5, also https://github.com/O/Alpha/issues/6.\n'
      + 'Not o/other#12, not https://github.com/o/other/issues/13, not https://github.com/o/alpha/pull/14, not abc#15.';
    const [p] = gr.prsOf([{ ...cassette('o/alpha').data.repository.pullRequests.nodes[0], body, closingIssuesReferences: { nodes: [{ number: 2 }] } }], { repo: 'o/alpha' });
    assert.deepEqual(p.linked_issues, [2, 3, 4, 5, 6]);
  });

  test('9. a body over 4000 characters is cut', () => {
    const long = 'x'.repeat(4100);
    const [p] = gr.prsOf([{ ...cassette('o/alpha').data.repository.pullRequests.nodes[0], body: long }], { repo: 'o/alpha' });
    assert.equal(p.body.length, 4000);
    assert.equal(p.body_truncated, true);
  });
});

describe('10-13. readGitHub', () => {
  test('10. one request per repo, the exact argv, the timeout of GH_LIMITS', () => {
    const gh = install();
    const r = gr.readGitHub({ repos: ['o/alpha'] });
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(gh.calls, [{ argv: ['api', 'graphql', '-f', 'query=' + gr.queryFor(gr.GH_LIMITS), '-f', 'owner=o', '-f', 'name=alpha'], timeout: 20000 }]);
    assert.deepEqual(r.claims.map((c) => c.number), [12, 13, 14]);
    assert.deepEqual(r.prs.map((p) => p.number), [7, 8]);
    assert.deepEqual(r.rate, { cost: 1, remaining: 4800, resetAt: '2026-12-30T01:00:00Z' });
  });

  test('10. the query carries the limits as numbers and asks for what the parsers read', () => {
    const q = gr.queryFor(gr.GH_LIMITS);
    for (const part of ['issues(states:OPEN,first:50', 'pullRequests(states:OPEN,first:50', 'files(first:100)', 'comments(last:20)', 'rateLimit{cost remaining resetAt}', 'closingIssuesReferences(first:10)']) {
      assert.ok(q.includes(part), part);
    }
    assert.ok(gr.queryFor({ ...gr.GH_LIMITS, files: 7 }).includes('files(first:7)'));
    assert.ok(!/\$first|\$last|Int!/.test(q), 'no Int variables');
  });

  test('11. more repos than maxRepos are skipped limit', () => {
    const gh = install();
    const r = gr.readGitHub({ repos: ['o/alpha', 'o/beta'], limits: { ...gr.GH_LIMITS, maxRepos: 1 } });
    assert.deepEqual(r.skipped, [{ repo: 'o/beta', reason: 'limit' }]);
    assert.equal(gh.calls.length, 1);
  });

  test('11. a failing and a timed-out repo are skipped with what gh said; the others are read', () => {
    install({ repos: { 'o/alpha': cassette('o/alpha'), 'o/fail': { fail: 'gh: Could not resolve to a Repository with the name o/fail. (HTTP 404)\nmore' }, 'o/slow': { timeout: true } } });
    const r = gr.readGitHub({ repos: ['o/fail', 'o/slow', 'o/alpha'] });
    assert.deepEqual(r.skipped, [
      { repo: 'o/fail', reason: 'gh: Could not resolve to a Repository with the name o/fail. (HTTP 404)' },
      { repo: 'o/slow', reason: 'gh timed out after 20 s (ETIMEDOUT)' },
    ]);
    assert.deepEqual(r.prs.map((p) => `${p.repo}#${p.number}`), ['o/alpha#7', 'o/alpha#8']);
  });

  test('11. below the rate floor the remaining repos are skipped', () => {
    const gh = install();
    const r = gr.readGitHub({ repos: ['o/beta', 'o/alpha'] });
    assert.equal(gh.calls.length, 1);
    assert.deepEqual(r.skipped, [{ repo: 'o/alpha', reason: 'rate limit low (150 left, resets 2026-12-30T01:00:00Z)' }]);
    assert.deepEqual(r.prs.map((p) => `${p.repo}#${p.number}`), ['o/beta#3']);
  });

  test('12. a GraphQL errors answer is skipped with the first message', () => {
    install({ repos: { 'o/alpha': { data: { repository: null }, errors: [{ message: "Could not resolve to a Repository with the name 'o/alpha'." }, { message: 'second' }] } } });
    const r = gr.readGitHub({ repos: ['o/alpha'] });
    assert.deepEqual(r.skipped, [{ repo: 'o/alpha', reason: "Could not resolve to a Repository with the name 'o/alpha'." }]);
  });

  test('12. not JSON and not owner/name are skipped too, never a throw', () => {
    const gh = fakeGitHub({ query: gr.queryFor(gr.GH_LIMITS) });
    client._setRunGh((args, opts) => (args.includes('name=alpha') ? { ok: true, status: 0, stdout: '{"data": ', stderr: '' } : gh.run(args, opts)));
    const r = gr.readGitHub({ repos: ['o/alpha', 'local:thing', 'o/beta'] });
    assert.deepEqual(r.skipped.map((s) => [s.repo, s.reason]), [['o/alpha', 'not JSON'], ['local:thing', 'not a GitHub owner/name']]);
    assert.deepEqual(r.claims.map((c) => `${c.repo}#${c.number}`), ['o/beta#12']);
  });

  test('13. no network: every request reached the fake and PATH holds no gh', () => {
    const gh = install();
    const saved = process.env.PATH;
    process.env.PATH = '/nonexistent-overlap-test';
    try {
      const r = gr.readGitHub({ repos: ['o/alpha', 'o/beta'] });
      assert.equal(gh.calls.length, 2);
      assert.deepEqual(r.skipped, []);
    } finally {
      process.env.PATH = saved;
    }
  });

  test('13. a truncated issue or PR list is a warning', () => {
    const big = cassette('o/alpha');
    big.data.repository.issues.totalCount = 73;
    install({ repos: { 'o/alpha': big } });
    const r = gr.readGitHub({ repos: ['o/alpha'] });
    assert.ok(r.warnings.some((w) => /o\/alpha: 4 of 73 open issues read/.test(w)), r.warnings.join('\n'));
  });
});

describe('14. wrong-owner', () => {
  test("wrong-owner: alpha PR 7's #12 links alpha issue 12 only; beta's mention of o/alpha#12 links nothing", () => {
    install();
    const r = gr.readGitHub({ repos: ['o/alpha', 'o/beta'] });
    const p7 = r.prs.find((p) => p.repo === 'o/alpha' && p.number === 7);
    const p3 = r.prs.find((p) => p.repo === 'o/beta' && p.number === 3);
    assert.deepEqual(p7.linked_issues, [12]);
    assert.deepEqual(p3.linked_issues, []);
    const beta12 = r.claims.find((c) => c.repo === 'o/beta' && c.number === 12);
    assert.equal(beta12.claimant.session_hint, 'c1');
    assert.ok(!r.prs.some((p) => p.repo === 'o/beta' && p.linked_issues.includes(12)));
  });

  test('wrong-owner: requestFor and queryFor agree, so the fixture and the reader send one request', () => {
    assert.deepEqual(requestFor('o/alpha', gr.queryFor(gr.GH_LIMITS)).slice(0, 4)[3], 'query=' + gr.queryFor(gr.GH_LIMITS));
  });
});
