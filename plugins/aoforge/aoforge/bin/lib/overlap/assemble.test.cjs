'use strict';

// assemble.test.cjs (TRD 99-05) — units of work from the local, GitHub and plan sources, with claims matched to them.
//
// Test list (in this order):
//   1. PR 7, the pushed branch fix/12-billing and b7's worktree on it are one unit: stage pr, files the union, kinds
//      [pr, branch, worktree], links [PR url].
//   2. A claim whose issue a PR closes joins that unit: claim_match {via: 'linked-pr', confidence: 'high'}.
//   3. A claim with no linked PR but a unit on feat/issue-13-x joins it (branch-name, medium); the number must be a
//      whole token of the branch name.
//   4. A claim labelled billing (a subsystem of alpha's footprint.yml) is a claim unit with an intent footprint (label,
//      medium); a claim whose title names dashboard is one too (title, low); never under the default map.
//   5. A claim with none of these is in unmatched_claims, not a unit.
//   6. Owner: the worktree session file wins; else the claim's session (high when the hint names a local session by
//      name or hex id prefix, else the hint as text, medium); else the PR author as a person (low).
//   7. A PR with files_truncated gives a medium unit; a core footprint, when given, replaces the plugin one.
//   8. wrong-owner: the F2 unit has owner b7 and owner_conflict {claim: 'a5', worktree: 'b7'}; owners never depend on
//      who runs the check, and a unit with no owner stays unowned.
//   9. wrong-owner: feat/x in alpha and feat/x in beta are two units.
//   Also: plans become plan units; a missing source is recorded in sources_missing.
//  10. (quick 66) A unit keeps its local head (the worktree's before the pushed branch's) and its PR keeps the base
//      branch; a PR with no local unit has no head.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const as = require('./assemble.cjs');

const run = (o = {}) => {
  const s = ux.sources();
  return as.assemble({ maps: s.maps, local: s.local, github: s.github, plans: s.plans, self: s.self, ...o });
};
const unitOf = (r, key) => r.units.find((u) => u.key === key);
const BILLING = 'o/alpha#branch:fix/12-billing';

describe('assemble', () => {
  test('1. a PR, its pushed branch and the worktree on it are one unit', () => {
    const r = run();
    const u = unitOf(r, BILLING);
    assert.equal(r.units.filter((x) => x.branch === 'fix/12-billing').length, 1);
    assert.equal(u.stage, 'pr');
    assert.deepEqual(u.kinds, ['pr', 'branch', 'worktree']);
    assert.deepEqual(u.files, ['internal/billing/sub.go', 'internal/dashboard/tile.go']);
    assert.equal(u.links[0], 'https://github.com/o/alpha/pull/7');
    assert.equal(u.root, '/wt/b7-billing');
    assert.equal(u.pr.number, 7);
    assert.deepEqual(u.footprint.subsystems, ['billing', 'dashboard']);
  });

  test('2. a claim on an issue a PR closes joins the PR unit, high', () => {
    const u = unitOf(run(), BILLING);
    assert.equal(u.claim.number, 12);
    assert.deepEqual(u.claim_match, { via: 'linked-pr', confidence: 'high' });
    assert.ok(u.links.includes('https://github.com/o/alpha/issues/12'));
  });

  test('3. a claim matches a branch name only by a whole-token number', () => {
    const u = unitOf(run(), 'o/alpha#branch:feat/issue-13-x');
    assert.equal(u.claim.number, 13);
    assert.deepEqual(u.claim_match, { via: 'branch-name', confidence: 'medium' });
    for (const [branch, want] of [['fix/193-dashboard', true], ['feat/issue-193', true], ['feat/193_x', true], ['193', true],
      ['feat/1930-x', false], ['release/v1.193', false], ['feat/x193', false]]) {
      assert.equal(as.branchNamesIssue(branch, 193), want, branch);
    }
  });

  test('4. a label or a title naming a declared subsystem gives a claim unit with an intent footprint', () => {
    const r = run();
    const label = unitOf(r, 'o/alpha#issue:20');
    assert.equal(label.stage, 'claim');
    assert.deepEqual(label.kinds, ['claim']);
    assert.deepEqual(label.claim_match, { via: 'label', confidence: 'medium' });
    assert.deepEqual(label.footprint.subsystems, ['billing']);
    assert.deepEqual(label.files, []);
    assert.equal(label.confidence, 'medium');
    const title = unitOf(r, 'o/alpha#issue:21');
    assert.deepEqual(title.claim_match, { via: 'title', confidence: 'low' });
    assert.deepEqual(title.footprint.subsystems, ['dashboard']);
    assert.equal(title.confidence, 'low');
    const s = ux.sources();
    const beta = as.assemble({ ...s, github: { prs: [], claims: [ux.claimRecord('o/beta', 5, 'a5', { labels: ['web'], title: 'web tweak' })] } });
    assert.deepEqual(beta.unmatched_claims.map((c) => c.key), ['o/beta#5'], 'default map: no label or title match');
  });

  test('5. a claim with no match is listed, not a unit', () => {
    const r = run();
    assert.deepEqual(r.unmatched_claims.map((c) => c.key), ux.expected.unmatched);
    assert.ok(!r.units.some((u) => u.key === 'o/alpha#issue:22'));
    assert.deepEqual(r.units.map((u) => u.key).sort(), ux.expected.units);
  });

  test('6. owner: session file, else claim session, else PR author', () => {
    const r = run();
    for (const [key, name] of Object.entries(ux.expected.owners)) assert.equal(unitOf(r, key).owner.name, name, key);
    assert.deepEqual(unitOf(r, 'o/alpha#branch:feat/issue-13-x').owner, { session: ux.SESSION.c1, name: 'c1', person: null, source: 'session-file', confidence: 'high' });
    assert.deepEqual(unitOf(r, 'o/alpha#issue:21').owner, { session: ux.SESSION.c1, name: 'c1', person: 'pat', source: 'claim', confidence: 'high' });
    assert.deepEqual(unitOf(r, 'o/alpha#issue:20').owner, { session: null, name: 'd4', person: 'pat', source: 'claim', confidence: 'medium' });
    assert.deepEqual(unitOf(r, 'o/alpha#branch:feat/migrate-2').owner, { session: null, name: null, person: 'kim', source: 'pr-author', confidence: 'low' });
  });

  test('7. a truncated PR is medium; a core footprint replaces the plugin one', () => {
    const s = ux.sources();
    assert.equal(unitOf(run(), 'o/alpha#branch:feat/migrate').confidence, 'medium');
    assert.equal(unitOf(run(), 'o/alpha#branch:feat/migrate').stage, 'draft');
    assert.equal(unitOf(run(), BILLING).confidence, 'high');
    const core = { repo: 'o/alpha', subsystems: ['billing'], barriers: [], risk: [], writes: ['subscription.status'], reads: [], files: ['internal/billing/sub.go', 'internal/dashboard/tile.go'], size: { files: 2 }, map: 'repo', value_map: true, engine: 'core' };
    const u = unitOf(run({ coreFootprints: { [s.github.prs[0].url]: core } }), BILLING);
    assert.equal(u.footprint.engine, 'core');
    assert.deepEqual(u.footprint.writes, ['subscription.status']);
    assert.deepEqual(u.files, ['internal/billing/sub.go', 'internal/dashboard/tile.go']);
  });

  test('8. wrong-owner: the worktree owner stands against the claim, and owners never follow the caller', () => {
    const r = run();
    const u = unitOf(r, BILLING);
    assert.equal(u.owner.name, 'b7');
    assert.deepEqual(u.owner_conflict, { claim: 'a5', worktree: 'b7' });
    assert.notEqual(u.owner.session, ux.SESSION.a5);
    const owners = (res) => res.units.map((x) => [x.key, x.owner]);
    for (const self of [{ sessionId: ux.SESSION.b7, name: 'b7' }, { sessionId: ux.SESSION.c1, name: 'c1' }, null]) {
      assert.deepEqual(owners(run({ self })), owners(r));
    }
    assert.deepEqual(unitOf(r, 'o/beta#branch:feat/x').owner, { session: null, name: null, person: null, source: 'none', confidence: 'low' });
    assert.equal(unitOf(r, 'o/alpha#branch:feat/issue-13-x').owner_conflict, undefined);
  });

  test('9. wrong-owner: the same branch name in two repos is two units', () => {
    const r = run();
    const a = unitOf(r, 'o/alpha#branch:feat/x');
    const b = unitOf(r, 'o/beta#branch:feat/x');
    assert.ok(a && b);
    assert.equal(a.owner.name, 'a5');
    assert.equal(b.owner.name, null);
    assert.deepEqual(b.kinds, ['branch']);
  });

  test('10. the head and the PR base are kept, for the stacks', () => {
    const s = ux.sources();
    s.local.units.find((u) => u.kind === 'branch' && u.branch === 'fix/12-billing').head = 'c'.repeat(40);
    s.github.prs.find((p) => p.number === 9).base = 'feat/migrate';
    const r = run({ local: s.local, github: s.github });
    assert.equal(unitOf(r, BILLING).head, 'a'.repeat(40), 'the worktree\'s, not the pushed branch\'s');
    assert.equal(unitOf(r, BILLING).pr.base, 'main');
    assert.equal(unitOf(r, 'o/alpha#branch:feat/migrate-2').pr.base, 'feat/migrate');
    assert.equal(unitOf(r, 'o/alpha#branch:feat/migrate-2').head, undefined, 'a PR with no local unit has no head');
    assert.equal(unitOf(r, 'o/beta#branch:feat/x').head, 'b'.repeat(40));
  });

  test('11. uncommitted paths are kept on the unit, for the stacks (quick 66)', () => {
    const s = ux.sources();
    s.local.units.find((u) => u.kind === 'worktree' && u.branch === 'fix/12-billing').dirty_files = ['internal/billing/z.go', 'internal/billing/sub.go'];
    const r = run({ local: s.local, github: s.github });
    assert.deepEqual(unitOf(r, BILLING).dirty_files, ['internal/billing/sub.go', 'internal/billing/z.go']);
    assert.equal(unitOf(r, 'o/alpha#branch:feat/x').dirty_files, undefined, 'a clean one has no list');
  });

  test('plans are plan units; a missing source is recorded', () => {
    const r = run({ github: undefined });
    const p = unitOf(r, 'o/alpha#plan:50-01');
    assert.equal(p.stage, 'plan');
    assert.deepEqual(p.kinds, ['plan']);
    assert.deepEqual(p.files, ['internal/billing/sub.go']);
    assert.equal(p.plan.trd, '01');
    assert.deepEqual(r.sources_missing, ['github']);
    assert.deepEqual(run({ github: { prs: [], claims: [], skipped: [{ repo: 'o/beta', reason: 'rate' }] } }).sources_missing, ['github:o/beta']);
    assert.deepEqual(as.assemble({}).sources_missing, ['local', 'github', 'plans']);
  });
});
