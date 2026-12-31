'use strict';

// bundle.test.cjs (TRD 99-05) — one proposed bundle per conflict: its owner, its vehicle and the steps an approval takes.
//
// Test list (in this order):
//  15. Owner: the unit with the higher STAGE_RANK; a tie goes to the earlier claim time, then the lower PR number.
//  16. Vehicle: a shared barrier -> sequence (owner lands first); two PRs in one repo with the ledger set up ->
//      ledger-batch; a claim or a unit of <= 5 files -> one-pr into the owner's branch; else sequence; two PRs with no
//      ledger -> sequence with the note "a ledger batch needs the ledger (not set up)".
//  17. Steps, in channel order: one inbox step per member unit (repo, worktree path or null, branch), always; with a
//      ledger one ledger-new-batch step for a ledger-batch bundle, else one ledger-wait-owner step; a comment step per
//      GitHub issue or PR of the members, at most 6. No step uses a Claude-only channel.
//  18. findingId is ov- + 10 hex of sha256('conflict\n' + sorted unit keys), stable across input order.
//  19. wrong-owner: the owner is always the owner of one of the finding's own units (or unknown); inbox steps target
//      only the finding's own units, never the caller's worktree; the ledger wait goes only to the owner.
//  Also: every conflict findings() returns carries exactly one bundle with its id; the texts say Proposed, never
//  Approved.

const crypto = require('node:crypto');
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const fp = require('./footprint.cjs');
const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const as = require('./assemble.cjs');
const sc = require('./score.cjs');
const bd = require('./bundle.cjs');

const ALPHA = fp.parseMap(ux.ALPHA_MAP, '.aoforge/footprint.yml').map;
const SUB = 'internal/billing/sub.go';
const LEDGER = { configured: true };
const NO_LEDGER = { configured: false };

const own = (name) => ({ session: ux.SESSION[name] || null, name, person: null, source: 'session-file', confidence: 'high' });
const prUnit = (n, branch, files, o = {}) => ux.unit({
  map: ALPHA, branch, files, stage: 'pr', kinds: ['pr', 'branch'], links: [`https://github.com/o/alpha/pull/${n}`],
  pr: { number: n, url: `https://github.com/o/alpha/pull/${n}`, linked_issues: [] }, ...o,
});
const wtUnit = (branch, files, o = {}) => ux.unit({ map: ALPHA, branch, files, ...o });
const claimUnit = (n, o = {}) => ux.unit({
  map: ALPHA, key: `o/alpha#issue:${n}`, branch: null, root: null, stage: 'claim', kinds: ['claim'], confidence: 'medium',
  footprint: fp.intentFootprint(ALPHA, { repo: 'o/alpha', subsystems: ['billing'] }).footprint,
  claim: { number: n, url: `https://github.com/o/alpha/issues/${n}`, claimant: { at: '2026-12-29T09:00:00Z' } }, ...o,
});

/** The bundle of the one conflict between a and b. */
function bundleOf(a, b, ledger = NO_LEDGER, self = null) {
  const r = sc.findings([a, b], { ledger, self });
  assert.equal(r.conflicts.length, 1);
  return r.conflicts[0].bundle;
}

describe('bundle', () => {
  test('STAGE_RANK is the decision', () => {
    assert.deepEqual(bd.STAGE_RANK, { pr: 5, draft: 4, branch: 3, worktree: 2, claim: 1, plan: 0 });
  });

  test('15. the furthest-along unit owns it; a tie goes to the earlier claim, then the lower PR number', () => {
    const pr = prUnit(7, 'fix/12-billing', [SUB], { owner: own('b7') });
    const wt = wtUnit('feat/b', [SUB], { owner: own('c1') });
    assert.equal(bundleOf(pr, wt).owner.key, pr.key);
    assert.equal(bundleOf(pr, wt).owner.name, 'b7');

    const early = wtUnit('feat/early', [SUB], { owner: own('c1'), claim: { number: 3, claimant: { at: '2026-12-28T09:00:00Z' } } });
    const late = wtUnit('feat/a-late', [SUB], { owner: own('b7'), claim: { number: 4, claimant: { at: '2026-12-29T09:00:00Z' } } });
    assert.equal(bundleOf(early, late).owner.key, early.key);

    const p9 = prUnit(9, 'feat/a9', [SUB], { owner: own('c1') });
    const p7 = prUnit(7, 'feat/z7', [SUB], { owner: own('b7') });
    assert.equal(bundleOf(p9, p7).owner.key, p7.key);
  });

  test('16. the vehicle respects barriers and the ledger', () => {
    const mig = (n, branch, file, o) => prUnit(n, branch, [SUB, file], o);
    const barrier = bundleOf(mig(7, 'feat/a', 'migrations/0003_drop.sql'), mig(8, 'feat/b', 'migrations/0004_add.sql'), LEDGER);
    assert.equal(barrier.vehicle, 'sequence');
    assert.match(barrier.reason, /migrations barrier/);

    const twoPrs = [prUnit(7, 'feat/a', [SUB], { owner: own('b7') }), prUnit(8, 'feat/b', [SUB], { owner: own('c1') })];
    assert.equal(bundleOf(...twoPrs, LEDGER).vehicle, 'ledger-batch');
    const noLedger = bundleOf(...twoPrs, NO_LEDGER);
    assert.equal(noLedger.vehicle, 'sequence');
    assert.equal(noLedger.note, 'a ledger batch needs the ledger (not set up)');

    const pr = prUnit(7, 'fix/12-billing', [SUB], { owner: own('b7') });
    const claim = bundleOf(pr, claimUnit(20, { owner: { name: 'd4' } }), LEDGER);
    assert.equal(claim.vehicle, 'one-pr');
    assert.match(claim.reason, /fix\/12-billing/);
    assert.equal(bundleOf(pr, wtUnit('feat/small', [SUB, 'internal/billing/a.go'])).vehicle, 'one-pr');

    const big = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => `internal/billing/${x}.go`);
    assert.equal(bundleOf(pr, wtUnit('feat/big', [SUB, ...big])).vehicle, 'sequence');
  });

  test('17. steps in channel order: inbox per member, one ledger step with a ledger, at most six comments', () => {
    const pr = prUnit(7, 'fix/12-billing', [SUB], { owner: own('b7'), root: '/wt/b7-billing' });
    const wt = wtUnit('feat/issue-13-x', [SUB], { owner: own('c1'), root: '/wt/c1-csv', claim: { number: 13, url: 'https://github.com/o/alpha/issues/13', claimant: { at: '2026-12-29T09:00:00Z' } } });
    const b = bundleOf(pr, wt, LEDGER);
    assert.deepEqual(b.steps.map((s) => s.do), ['inbox', 'inbox', 'ledger-wait-owner', 'comment', 'comment']);
    assert.deepEqual(b.steps.filter((s) => s.do === 'inbox').map((s) => s.target), [
      { repo: 'o/alpha', worktree: '/wt/c1-csv', branch: 'feat/issue-13-x', unit: wt.key },
      { repo: 'o/alpha', worktree: '/wt/b7-billing', branch: 'fix/12-billing', unit: pr.key },
    ]);
    assert.deepEqual(b.steps.filter((s) => s.do === 'comment').map((s) => [s.target.kind, s.target.number]), [['issue', 13], ['pr', 7]]);
    assert.equal(b.steps[0].text, `Overlap ${b.id}: alpha feat/issue-13-x and PR #7 share internal/billing/sub.go. Proposed: one PR, owner b7.`);
    assert.equal(b.summary, 'one PR, owner b7');
    assert.equal(b.reason, 'fold feat/issue-13-x into PR #7 (fix/12-billing)');
    for (const s of b.steps) assert.doesNotMatch(s.text, /Approved/);

    const plain = bundleOf(pr, wt, NO_LEDGER);
    assert.deepEqual(plain.steps.map((s) => s.do), ['inbox', 'inbox', 'comment', 'comment'], 'no ledger, no ledger step');

    const batch = bundleOf(pr, prUnit(8, 'feat/b', [SUB], { owner: own('c1'), root: null }), LEDGER);
    assert.deepEqual(batch.steps.map((s) => s.do), ['inbox', 'inbox', 'ledger-new-batch', 'comment', 'comment']);
    const nb = batch.steps.find((s) => s.do === 'ledger-new-batch');
    assert.equal(nb.target.repo, 'o/alpha');
    assert.deepEqual(nb.target.links, ['https://github.com/o/alpha/pull/7', 'https://github.com/o/alpha/pull/8']);
    assert.equal(batch.steps.find((s) => s.do === 'inbox' && s.target.unit.endsWith('feat/b')).target.worktree, null);

    const many = prUnit(7, 'fix/12-billing', [SUB], { owner: own('b7'), pr: { number: 7, url: 'https://github.com/o/alpha/pull/7', linked_issues: [1, 2, 3, 4, 5] } });
    const capped = bundleOf(many, wt, LEDGER);
    assert.equal(capped.steps.filter((s) => s.do === 'comment').length, 6);
    assert.ok(capped.steps.every((s) => ['inbox', 'ledger-new-batch', 'ledger-wait-owner', 'comment'].includes(s.do)));
  });

  test('18. findingId is stable and derived from the sorted unit keys', () => {
    const keys = ['o/alpha#branch:fix/12-billing', 'o/alpha#branch:feat/issue-13-x'];
    const want = 'ov-' + crypto.createHash('sha256').update('conflict\n' + [...keys].sort().join('\n')).digest('hex').slice(0, 10);
    assert.equal(bd.findingId(keys), want);
    assert.equal(bd.findingId([...keys].reverse()), want);
    assert.match(want, /^ov-[0-9a-f]{10}$/);
  });

  test('19. wrong-owner: the owner, the inbox steps and the wait belong to the finding\'s own units only', () => {
    const self = { sessionId: ux.SESSION.a5, name: 'a5' };
    const pr = prUnit(7, 'fix/12-billing', [SUB], { owner: own('b7'), root: '/wt/b7-billing' });
    const wt = wtUnit('feat/b', [SUB], { owner: own('c1'), root: '/wt/c1-csv' });
    const b = bundleOf(pr, wt, LEDGER, self);
    assert.equal(b.owner.name, 'b7');
    assert.notEqual(b.owner.session, ux.SESSION.a5);
    const roots = b.steps.filter((s) => s.do === 'inbox').map((s) => s.target.worktree);
    assert.deepEqual(roots.sort(), ['/wt/b7-billing', '/wt/c1-csv']);
    assert.ok(!roots.includes('/wt/a5-x'), 'never the caller\'s worktree');
    const wait = b.steps.find((s) => s.do === 'ledger-wait-owner');
    assert.equal(wait.target.on, ux.SESSION.b7);
    assert.equal(wait.target.for, 'https://github.com/o/alpha/pull/7');

    const nobody = bundleOf(wtUnit('feat/a', [SUB]), wtUnit('feat/b', [SUB]), LEDGER, self);
    assert.deepEqual([nobody.owner.session, nobody.owner.name, nobody.owner.label], [null, null, 'unknown']);
    assert.ok(!nobody.steps.some((s) => s.do === 'ledger-wait-owner'), 'no wait on an unknown owner');
    assert.match(nobody.note, /owner is unknown/);

    // The fixture world: b7's worktree is claimed by a5 (F2); a5 runs the check and still owns nothing it does not own.
    const s = ux.sources({ ledger: true });
    const units = as.assemble({ ...s }).units;
    const r = sc.findings(units, { ledger: s.ledger, self: s.self });
    assert.ok(r.conflicts.length > 0);
    for (const c of r.conflicts) {
      assert.equal(c.bundle.id, c.id);
      assert.ok(c.units.includes(c.bundle.owner.key));
      const member = units.find((u) => u.key === c.bundle.owner.key);
      assert.equal(c.bundle.owner.name, member.owner.name);
      for (const st of c.bundle.steps.filter((x) => x.do === 'inbox')) assert.ok(c.units.includes(st.target.unit));
    }
    const billing = r.conflicts.find((c) => c.units.includes('o/alpha#branch:fix/12-billing') && c.units.includes('o/alpha#branch:feat/issue-13-x'));
    assert.equal(billing.bundle.owner.name, 'b7', 'the worktree owner, not the claimant a5');
  });
});
