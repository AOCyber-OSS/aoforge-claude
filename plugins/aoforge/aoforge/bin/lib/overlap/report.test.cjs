'use strict';

// report.test.cjs (TRD 99-06) — the overlap report as Mark reads it, and as JSON.
//
// Test list:
//  14. renderText pins the text for the fixture report: header, both sections, claims with no footprint, Sources,
//      Skipped and the ledger line; info-level conflicts hidden unless all.
//  15. toJson: every list an array, ids stable, generated_at from now.
//  Also: wrong-owner: only the running session's own units carry "you".

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const bd = require('./bundle.cjs');
const opps = require('./opportunities.cjs');
const run = require('./run.cjs');
const rp = require('./report.cjs');

/** The report runOverlap builds from the 99-05 unit fixtures (no fs, git or gh). */
function fixtureReport({ flags = {}, reverse = false, skipped = [] } = {}) {
  const s = ux.sources();
  const order = (xs) => (reverse ? [...xs].reverse() : xs);
  const deps = {
    discoverRepos: () => ({ repos: [{ root: '/repos/alpha', name: 'alpha', slug: 'o/alpha' }, { root: '/repos/beta', name: 'beta', slug: 'o/beta' }], warnings: [] }),
    currentCheckout: () => ({ main: '/repos/alpha', top: '/wt/a5-x', branch: 'feat/x' }),
    siblingPaths: () => [],
    readLocal: () => ({ units: order(s.local.units), roots: s.local.roots, skipped, warnings: [], refs_as_of: { 'o/alpha': '2026-12-30T10:00:00.000Z' } }),
    readSessions: () => ({ sessions: s.local.sessions, warnings: [] }),
    loadMap: (root) => ({ ok: true, map: root.endsWith('alpha') ? s.maps['o/alpha'] : s.maps['o/beta'] }),
    readGitHub: () => ({ claims: order(s.github.claims), prs: order(s.github.prs), skipped: [{ repo: 'o/beta', reason: 'gh: not signed in' }], warnings: [], rate: null }),
    readPlans: () => ({ plans: s.plans, skipped: [], warnings: [] }),
    coreFootprint: () => ({ ok: false, reason: 'offline' }),
    ledgerReady: () => false,
    selfSession: () => s.self,
    clock: () => Date.parse(ux.NOW),
  };
  return run.runOverlap({ cwd: '/wt/a5-x', home: '/home/none', env: {}, now: ux.NOW, flags, deps });
}

const MIGRATE = ['o/alpha#branch:feat/migrate', 'o/alpha#branch:feat/migrate-2'];
const SEQ = ['o/alpha#branch:fix/12-billing', 'o/alpha#plan:50-01'];

describe('report', () => {
  test('14. the text: header, conflicts, opportunities, unmatched claims, sources, skipped and the ledger line', () => {
    const r = fixtureReport({ skipped: [{ repo: 'o/alpha', what: '/wt/old-1', reason: 'limit' }, { repo: 'o/alpha', what: '/wt/old-2', reason: 'limit' }] });
    const ov = bd.findingId(MIGRATE);
    const op = opps.opportunityId('sequence-after-active', SEQ);
    assert.equal(rp.renderText(r), [
      'Overlap check, 2026-12-30 12:00 UTC: 2 repos, ledger not set up',
      'Conflicts in active work (1)',
      `  ${ov}  watch  o/alpha: draft PR #8 feat/migrate (pat) and PR #9 feat/migrate-2 (kim)`,
      '    share   files -; subsystems -; barriers migrations',
      '    bundle  sequence, kim lands first: they share the migrations barrier, which rides alone: PR #9 lands first, then PR #8',
      `    approve aof-tools overlap approve ${ov} --yes   (only after Mark says yes)`,
      '  (4 info-level hidden; --all shows them)',
      'Streamline opportunities in planned work (1)',
      `  ${op}  sequence-after-active  o/alpha: PR #7 fix/12-billing (b7) and plan 50-01`,
      '    saving  avoids a conflict on 1 shared file(s)',
      '    propose Plan 50-01 after PR #7 (o/alpha): they share internal/billing/sub.go.',
      'Claims with no footprint (1): o/alpha#22',
      'Sources: 5 claims (1 by linked PR, high; 1 by branch name, medium; 1 by label, medium; 1 by title, low), 3 PRs, 2 branches (as of last fetch 2 h ago), 3 worktrees, 1 plan',
      'Skipped: o/beta (gh: not signed in); 2 local reads in o/alpha (limit)',
      'No ledger: a bundle can be one PR or a sequence, not a ledger batch.',
      '',
    ].join('\n'));
  });

  test('14. --all shows the info-level conflicts; an empty section says none; GitHub not read is said', () => {
    const all = rp.renderText(fixtureReport({ flags: { all: true } }));
    assert.match(all, /^Conflicts in active work \(5\)$/m);
    assert.doesNotMatch(all, /info-level hidden/);
    assert.match(all, / info {2}o\/alpha: branch feat\/issue-13-x \(c1\) and PR #7 fix\/12-billing \(b7\)$/m);
    const none = rp.renderText(fixtureReport({ flags: { github: false } }));
    assert.match(none, /^Sources: GitHub not read, 2 branches \(as of last fetch 2 h ago\), 3 worktrees, 1 plan$/m);
    const scoped = rp.renderText(fixtureReport({ flags: { forSubject: 'feat/x' } }));
    assert.match(scoped, /^Overlap check, 2026-12-30 12:00 UTC: 2 repos, ledger not set up, for feat\/x$/m);
    assert.match(scoped, /^Conflicts in active work \(0\)\n {2}none$/m);
  });

  test('wrong-owner: only the running session\'s units say you', () => {
    const text = rp.renderText(fixtureReport({ flags: { forSubject: 'feat/x', all: true } }));
    assert.doesNotMatch(text, /\(b7, you\)|\(c1, you\)/);
    const r = fixtureReport({ flags: { all: true } });
    const named = rp.unitLabel(r.units.find((u) => u.key === 'o/alpha#branch:feat/x'));
    assert.equal(named, 'branch feat/x (a5, you)');
    assert.equal(rp.unitLabel(r.units.find((u) => u.key === 'o/alpha#branch:fix/12-billing')), 'PR #7 fix/12-billing (b7)');
  });

  test('15. toJson: every list an array, generated_at from now, ids stable across input order', () => {
    const j = JSON.parse(rp.toJson(fixtureReport()));
    assert.equal(j.version, rp.REPORT_VERSION);
    assert.equal(j.version, 1);
    assert.equal(j.generated_at, ux.NOW);
    for (const k of ['conflicts', 'opportunities', 'unmatched_claims', 'units', 'skipped', 'warnings', 'repos', 'sources_missing']) assert.ok(Array.isArray(j[k]), k);
    assert.equal(typeof j.sources, 'object');
    assert.deepEqual(j.ledger, { configured: false });
    const ids = (x) => [...x.conflicts.map((c) => c.id), ...x.opportunities.map((o) => o.id)];
    assert.deepEqual(ids(JSON.parse(rp.toJson(fixtureReport({ reverse: true })))), ids(j));
    assert.deepEqual(JSON.parse(rp.toJson({ version: 1 })).conflicts, [], 'a partial report still has its lists');
  });
});
