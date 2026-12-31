'use strict';

// claims.test.cjs (TRD 99-03) — who claimed an issue: claim comments, an Owner line, assignees, releases.
//
// Test list (in this order):
//   1. "Claimed by Aoforge session (9ca576b1). Plan: ..." -> {kind: 'comment', text: 'Aoforge session',
//      session_hint: '9ca576b1', person: <comment author>, at}.
//   2. Variants parse (`**Claimed** by b7`, `claimed by a5:`); non-claims do not ("unclaimed by", "> Claimed by x",
//      "I see this was claimed by x").
//   3. An issue body line "Owner: Aoforge session (2)." -> {kind: 'owner-line', session_hint: '2'}.
//   4. A later Released / Unclaimed / Dropping my claim / Handing off comment ends the claim (active: false); a new
//      claim after a release is active with the new claimant.
//   5. Assignees -> {kind: 'assignee', person: login, session_hint: null} each.
//   6. No claim and no assignee -> null.
//   7. wrong-owner: two claims by different sessions -> the latest is the claimant, the earlier in previous; never
//      merged into one owner.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { claimsOf, CLAIM_RE, RELEASE_RE } = require('./claims.cjs');
const { cassette } = require('../__fixtures__/overlap-gh-fake.cjs');

const comment = (body, createdAt, login = 'pat-fixture') => ({ body, createdAt, author: { login } });
const issue = (o = {}) => ({
  number: 40, title: 'An invented issue', url: 'https://github.com/o/alpha/issues/40', body: '', createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-02T09:00:00Z', labels: { nodes: [] }, assignees: { nodes: [] }, comments: { nodes: [] }, ...o,
});
const withComments = (...nodes) => issue({ comments: { nodes } });
const alphaIssue = (n) => cassette('o/alpha').data.repository.issues.nodes.find((x) => x.number === n);

describe('claimsOf', () => {
  test('1. a claim comment gives its text, session hint, person and time', () => {
    const c = claimsOf(withComments(comment('Claimed by Aoforge session (9ca576b1). Plan: fix the writer.', '2026-12-03T09:00:00Z', 'kim-fixture')), { repo: 'o/alpha' });
    assert.equal(c.repo, 'o/alpha');
    assert.equal(c.number, 40);
    assert.equal(c.active, true);
    assert.deepEqual(c.claimant, { kind: 'comment', text: 'Aoforge session', session_hint: '9ca576b1', person: 'kim-fixture', at: '2026-12-03T09:00:00Z' });
    assert.deepEqual(c.previous, []);
    assert.deepEqual(c.assignees, []);
  });

  test('2. claim variants parse at line start; quoted, prefixed and mid-sentence mentions do not', () => {
    for (const [text, who] of [['**Claimed** by b7', 'b7'], ['claimed by a5: taking the billing half', 'a5'], ['  Claimed by c1 (c1).', 'c1'], ['Plan below.\nClaimed by d4', 'd4']]) {
      const c = claimsOf(withComments(comment(text, '2026-12-03T09:00:00Z')), { repo: 'o/alpha' });
      assert.ok(c, text);
      assert.equal(c.claimant.text, who, text);
      assert.equal(c.claimant.session_hint, who, text);
    }
    for (const text of ['unclaimed by b7', '> Claimed by x', 'I see this was claimed by x', 'Reclaimed by x']) {
      assert.equal(claimsOf(withComments(comment(text, '2026-12-03T09:00:00Z')), { repo: 'o/alpha' }), null, text);
      assert.ok(!text.split('\n').some((l) => CLAIM_RE.test(l)) || text.startsWith('>'), text);
    }
  });

  test('3. an Owner line in the body is a claim', () => {
    const c = claimsOf(alphaIssue(14), { repo: 'o/alpha' });
    assert.deepEqual(c.claimant, { kind: 'owner-line', text: 'Aoforge session', session_hint: '2', person: null, at: '2026-12-17T09:00:00Z' });
    assert.equal(c.active, true);
  });

  test('4. a later release ends the claim; a claim after the release is active with the new claimant', () => {
    for (const release of ['Released: back to the pool.', 'Unclaimed.', 'Dropping my claim, sorry.', 'Handing off to b7.', '**Released**']) {
      assert.ok(RELEASE_RE.test(release), release);
      const c = claimsOf(withComments(comment('Claimed by a5 (a5).', '2026-12-03T09:00:00Z'), comment(release, '2026-12-04T09:00:00Z')), { repo: 'o/alpha' });
      assert.equal(c.active, false, release);
      assert.equal(c.claimant.session_hint, 'a5');
    }
    const c = claimsOf(alphaIssue(12), { repo: 'o/alpha' });
    assert.equal(c.active, true);
    assert.equal(c.claimant.session_hint, 'b7');
    assert.equal(c.claimant.person, 'kim-fixture');
    assert.deepEqual(c.previous.map((p) => p.session_hint), ['a5']);
  });

  test('5. assignees are listed, and an assignee is the claimant when nothing else claims', () => {
    const c = claimsOf(alphaIssue(13), { repo: 'o/alpha' });
    assert.deepEqual(c.assignees, [{ kind: 'assignee', text: 'dana-fixture', session_hint: null, person: 'dana-fixture', at: null }]);
    assert.deepEqual(c.claimant, c.assignees[0]);
    assert.equal(c.active, true);
    const both = claimsOf(issue({ assignees: { nodes: [{ login: 'dana-fixture' }] }, comments: { nodes: [comment('Claimed by a5 (a5).', '2026-12-03T09:00:00Z')] } }), { repo: 'o/alpha' });
    assert.equal(both.claimant.kind, 'comment');
    assert.equal(both.assignees.length, 1);
  });

  test('6. no claim and no assignee is null', () => {
    assert.equal(claimsOf(alphaIssue(15), { repo: 'o/alpha' }), null);
    assert.equal(claimsOf(issue(), { repo: 'o/alpha' }), null);
    assert.equal(claimsOf(withComments(comment('Released.', '2026-12-03T09:00:00Z')), { repo: 'o/alpha' }), null);
  });

  test('7. wrong-owner: two claims by different sessions are never merged; the latest is the claimant', () => {
    const c = claimsOf(withComments(
      comment('Claimed by a5 (a5).', '2026-12-03T09:00:00Z', 'pat-fixture'),
      comment('Claimed by b7 (b7).', '2026-12-05T09:00:00Z', 'kim-fixture'),
    ), { repo: 'o/alpha' });
    assert.equal(c.claimant.session_hint, 'b7');
    assert.equal(c.claimant.person, 'kim-fixture');
    assert.deepEqual(c.previous, [{ kind: 'comment', text: 'a5', session_hint: 'a5', person: 'pat-fixture', at: '2026-12-03T09:00:00Z' }]);
  });

  test('7. wrong-owner: comments are ordered by time, not by list order', () => {
    const c = claimsOf(withComments(
      comment('Claimed by b7 (b7).', '2026-12-05T09:00:00Z'),
      comment('Claimed by a5 (a5).', '2026-12-03T09:00:00Z'),
    ), { repo: 'o/alpha' });
    assert.equal(c.claimant.session_hint, 'b7');
  });
});
