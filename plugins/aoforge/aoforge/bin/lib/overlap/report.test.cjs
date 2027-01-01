'use strict';

// report.test.cjs (TRD 99-06) — the overlap report as Mark reads it, and as JSON.
//
// Test list:
//  14. renderText pins the text for the fixture report: header, both sections, claims with no footprint, Sources,
//      Skipped and the ledger line; info-level conflicts hidden unless all.
//  15. toJson: every list an array, ids stable, generated_at from now.
//  16. The text shows the first 10 opportunities in report order, then `+N more (--all)`; the header keeps the total;
//      `all` (the flag or the report's scope.all) shows every one; toJson keeps every one; exactly 10 has no line.
//      wrong-owner: the cap moves "you" onto no other session's line; with all, only a5's own line says you.
//  Also: wrong-owner: only the running session's own units carry "you".
//  17 (quick 66). Stacks get one section after the conflicts, one line per chain, lowest first; no section when there
//      are none; toJson always holds `stacks`.
//  18 (quick 66). Warnings are in the text, one line each, ten at most before `+N more warnings (--all)`.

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
    // No state dir in the fixture world (home /home/none): without these, "seen repos not recorded" is a warning line.
    readSeen: () => [],
    recordSeen: () => {},
  };
  return run.runOverlap({ cwd: '/wt/a5-x', home: '/home/none', env: {}, now: ux.NOW, flags, deps });
}

/**
 * A report with `n` sequence opportunities in report order: op-…01 to op-…n, each b7's plan 50-NN before c1's plan
 * 60-NN, except the 11th, which pairs the running session's branch feat/x (a5, you) with c1's plan 60-11.
 */
function manyOpportunities(n) {
  const pad = (i) => String(i).padStart(2, '0');
  const units = [{ key: 'o/alpha#branch:feat/x', repo: 'o/alpha', stage: 'branch', branch: 'feat/x', owner: { name: 'a5' }, you: true }];
  const opportunities = [];
  for (let i = 1; i <= n; i++) {
    const before = i === 11 ? 'o/alpha#branch:feat/x' : `o/alpha#plan:50-${pad(i)}`;
    const after = `o/alpha#plan:60-${pad(i)}`;
    if (i !== 11) units.push({ key: before, repo: 'o/alpha', stage: 'plan', owner: { name: 'b7' } });
    units.push({ key: after, repo: 'o/alpha', stage: 'plan', owner: { name: 'c1' } });
    opportunities.push({
      id: `op-${String(i).padStart(10, '0')}`, kind: 'sequence', members: [before, after],
      saving: 'avoids a conflict on 1 shared file(s)', proposal: `Plan 60-${pad(i)} after ${i === 11 ? 'feat/x' : `plan 50-${pad(i)}`}.`,
    });
  }
  return { version: 1, generated_at: '2026-12-30T12:00:00.000Z', repos: ['o/alpha'], units, opportunities, ledger: { configured: true } };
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
      'Skipped: 2 local reads in o/alpha (limit); o/beta (gh: not signed in)',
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

  test('17. stacks: one section after the conflicts, a line per chain; none, no section', () => {
    const unit = (branch, number, name) => ({
      key: `o/alpha#branch:${branch}`, repo: 'o/alpha', stage: 'pr', branch, pr: { number }, owner: { name }, you: false,
    });
    const units = [unit('feat/c', 9, 'a5'), unit('feat/b', 8, 'c1'), unit('feat/a', 7, 'b7'), unit('feat/d', 10, null)];
    const e = (lower, upper, via = 'pr-base') => ({ units: [`o/alpha#branch:feat/${lower}`, `o/alpha#branch:feat/${upper}`], via });
    const r = {
      version: 1, generated_at: '2026-12-30T12:00:00.000Z', repos: ['o/alpha'], units,
      stacks: [e('a', 'b'), e('a', 'c'), e('a', 'd', 'ancestor'), e('b', 'c')],
    };
    const text = rp.renderText(r);
    assert.ok(text.includes([
      'Conflicts in active work (0)',
      '  none',
      'Stacks, not conflicts (4 pairs)',
      '  o/alpha: PR #7 feat/a (b7) <- PR #8 feat/b (c1) <- PR #9 feat/c (a5)',
      '  o/alpha: PR #7 feat/a (b7) <- PR #10 feat/d (no owner)',
      'Streamline opportunities in planned work (0)',
    ].join('\n')), text);
    assert.match(rp.renderText({ ...r, stacks: [e('a', 'b')] }), /^Stacks, not conflicts \(1 pair\)$/m);
    assert.doesNotMatch(rp.renderText({ ...r, stacks: [] }), /Stacks, not conflicts/);
    assert.doesNotMatch(rp.renderText(fixtureReport({ flags: { all: true } })), /Stacks, not conflicts/);
    assert.deepEqual(JSON.parse(rp.toJson({ version: 1 })).stacks, []);
    assert.deepEqual(JSON.parse(rp.toJson(r)).stacks, r.stacks);
  });

  test('18. warnings are lines of the text, capped at ten unless --all', () => {
    const base = { version: 1, generated_at: '2026-12-30T12:00:00.000Z', repos: ['o/alpha'], ledger: { configured: true } };
    const text = rp.renderText({ ...base, warnings: ['one thing', 'another thing'] });
    assert.match(text, /^Warning: one thing\nWarning: another thing$/m);
    assert.doesNotMatch(rp.renderText(base), /Warning/);
    const many = Array.from({ length: 13 }, (_, i) => `warning number ${i}`);
    const capped = rp.renderText({ ...base, warnings: many });
    assert.deepEqual(capped.split('\n').filter((l) => l.startsWith('Warning: ')), many.slice(0, 10).map((w) => `Warning: ${w}`));
    assert.match(capped, /^\+3 more warnings \(--all\)$/m);
    const all = rp.renderText({ ...base, warnings: many }, { all: true });
    assert.equal(all.split('\n').filter((l) => l.startsWith('Warning: ')).length, 13);
    assert.doesNotMatch(all, /more warnings/);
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

  test('16. the text caps opportunities at 10, then "+N more (--all)"; --all and --json keep every one; wrong-owner: the cap moves "you" onto no other line', () => {
    const r = manyOpportunities(12);
    const ids = (t) => [...t.matchAll(/^ {2}(op-[0-9a-f]{10}) {2}/gm)].map((m) => m[1]);
    const every = r.opportunities.map((o) => o.id);
    const text = rp.renderText(r);
    assert.match(text, /^Streamline opportunities in planned work \(12\)$/m, 'the header keeps the total');
    assert.deepEqual(ids(text), every.slice(0, 10), 'the first 10, in report order');
    assert.match(text, /^ {4}propose Plan 60-10 after plan 50-10\.\n {2}\+2 more \(--all\)\n/m);
    assert.equal(text.split('\n').filter((l) => /more \(--all\)/.test(l)).length, 1);
    // wrong-owner: a5's own opportunity is the 11th; the cap puts "you" on no b7 or c1 line
    assert.doesNotMatch(text, /, you\)/);
    assert.match(text, /^ {2}op-0000000001 {2}sequence {2}o\/alpha: plan 50-01 \(b7\) and plan 60-01 \(c1\)$/m);

    const all = rp.renderText(r, { all: true });
    assert.deepEqual(ids(all), every);
    assert.doesNotMatch(all, /more \(--all\)/);
    assert.deepEqual(all.split('\n').filter((l) => /, you\)/.test(l)), ['  op-0000000011  sequence  o/alpha: branch feat/x (a5, you) and plan 60-11 (c1)']);
    assert.deepEqual(ids(rp.renderText({ ...r, scope: { all: true } })), every, 'a report run with --all shows every one');
    assert.deepEqual(JSON.parse(rp.toJson(r)).opportunities.map((o) => o.id), every, '--json keeps every one');
    assert.doesNotMatch(rp.renderText(manyOpportunities(10)), /more \(--all\)/, 'exactly 10: no line');
  });
});
