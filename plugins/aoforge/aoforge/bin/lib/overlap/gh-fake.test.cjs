'use strict';

// gh-fake.test.cjs (TRD 99-03) — the strict GitHub stand-in and its cassettes are what they claim to be.
//
// Test list:
//   F1. The fake answers the reader's exact request for o/alpha and o/beta from their cassettes; any other argv is
//       `[fake] unsupported`; every argv and its timeout are recorded; a repo set to {fail} or {timeout: true} answers
//       as gh does.
//   F2. wrong-owner: every issue and PR url in a cassette names its own repo; the only mention of another repo is beta
//       PR 3's body text "See o/alpha#12", which is prose, not a link.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { fakeGitHub, cassette, requestFor } = require('../__fixtures__/overlap-gh-fake.cjs');

describe('overlap gh fake', () => {
  test('F1. the exact request for each repo is answered from its cassette', () => {
    const gh = fakeGitHub();
    for (const slug of ['o/alpha', 'o/beta']) {
      const r = gh.run(requestFor(slug), { timeout: 20000 });
      assert.equal(r.ok, true, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), cassette(slug));
    }
    assert.deepEqual(gh.calls.map((c) => [c.argv[c.argv.length - 1], c.timeout]), [['name=alpha', 20000], ['name=beta', 20000]]);
  });

  test('F1. any other argv is unsupported', () => {
    const gh = fakeGitHub();
    for (const argv of [['issue', 'list'], ['api', 'graphql', '-f', 'query=query{viewer{login}}'], [...requestFor('o/alpha'), '--paginate'], requestFor('o/gamma')]) {
      const r = gh.run(argv, {});
      assert.equal(r.ok, false);
      assert.match(r.stderr, /^\[fake\] unsupported/);
    }
    assert.equal(gh.calls.length, 4);
  });

  test('F1. a repo set to fail or time out answers as gh does', () => {
    const gh = fakeGitHub({ repos: { 'o/alpha': { fail: 'gh: Could not resolve to a Repository (HTTP 404)' }, 'o/beta': { timeout: true } } });
    const failed = gh.run(requestFor('o/alpha'), {});
    assert.deepEqual(failed, { ok: false, status: 1, stdout: '', stderr: 'gh: Could not resolve to a Repository (HTTP 404)' });
    const slow = gh.run(requestFor('o/beta'), {});
    assert.equal(slow.ok, false);
    assert.equal(slow.status, null);
    assert.match(slow.stderr, /timed out after 20 s \(ETIMEDOUT\)/);
  });

  test('F1. the cassettes hold what the reader tests need', () => {
    const alpha = cassette('o/alpha').data;
    assert.deepEqual(alpha.repository.issues.nodes.map((n) => n.number), [12, 13, 14, 15]);
    assert.deepEqual(alpha.repository.pullRequests.nodes.map((n) => n.number), [7, 8]);
    const pr8 = alpha.repository.pullRequests.nodes[1];
    assert.equal(pr8.isDraft, true);
    assert.equal(pr8.files.totalCount, 140);
    assert.equal(pr8.files.nodes.length, 100);
    assert.equal(alpha.rateLimit.remaining, 4800);
    assert.equal(cassette('o/beta').data.rateLimit.remaining, 150);
  });

  test('F2. wrong-owner: every url names its own repo; beta PR 3 mentions o/alpha#12 only in prose', () => {
    for (const slug of ['o/alpha', 'o/beta']) {
      const repo = cassette(slug).data.repository;
      assert.equal(repo.nameWithOwner, slug);
      for (const n of [...repo.issues.nodes, ...repo.pullRequests.nodes]) {
        assert.ok(n.url.startsWith(`https://github.com/${slug}/`), n.url);
      }
    }
    const beta = JSON.stringify(cassette('o/beta'));
    assert.equal((beta.match(/o\/alpha/g) || []).length, 1);
    assert.ok(!JSON.stringify(cassette('o/alpha')).includes('o/beta'));
  });
});
