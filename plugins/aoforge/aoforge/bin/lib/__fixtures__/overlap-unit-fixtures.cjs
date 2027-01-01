'use strict';

/**
 * Unit fixtures for the overlap check's assemble, score and bundle passes (TRD 99-05). FOR TESTS ONLY.
 *
 * no_llm_test_data: hand-built records in the exact shapes the 99-02..99-04 modules emit (local-reader units, owners
 * sessions, github-reader PRs, claims.cjs claims, plans-reader plans), one small builder per kind so every case is one
 * line. No fs, git or network: paths are invented strings.
 *
 *   sources({ledger}) -> {maps, local: {units, roots, sessions}, github: {prs, claims}, plans, opportunities, self, now,
 *                         ledger}
 *   expected          -> the unit keys, owners and levels the tests pin
 *   unit(o)           -> an assembled unit, for the score and bundle tests
 */

const fp = require('../overlap/footprint.cjs');

const NOW = '2026-12-30T12:00:00.000Z';

const ALPHA_MAP = [
  'version: 1',
  'subsystems:',
  '  billing: [internal/billing/**]',
  '  dashboard: [internal/dashboard/**]',
  '  web: [web/**]',
  'barriers:',
  '  migrations: [migrations/**]',
  '',
].join('\n');

const SESSION = Object.freeze({
  a5: 'aaaaaaaa-1111-4111-8111-111111111111',
  b7: 'bbbbbbbb-2222-4222-8222-222222222222',
  c1: '9ca576b1-3333-4333-8333-333333333333',
});

function session(name, cwd, alive = true) {
  return { sessionId: SESSION[name], name, cwd, pid: 1000 + Object.keys(SESSION).indexOf(name), alive, set_at: NOW };
}

/** A local-reader worktree unit. */
function worktreeUnit(repo, branch, root, paths, extra = {}) {
  return {
    kind: 'worktree', repo, repo_root: `/repos/${repo.split('/').pop()}`, root, branch, base: 'origin/main', head: 'a'.repeat(40),
    files: paths.map((p) => ({ path: p, status: 'M', state: 'committed' })), dirty: false, dirty_files: [], updated_at: NOW, ...extra,
  };
}

/** A local-reader pushed-branch unit. */
function branchUnit(repo, branch, paths, extra = {}) {
  return {
    kind: 'branch', repo, repo_root: `/repos/${repo.split('/').pop()}`, root: null, branch, base: 'origin/main', head: 'b'.repeat(40),
    files: paths.map((p) => ({ path: p, status: 'M', state: 'committed' })), dirty: false, dirty_files: [], updated_at: NOW, ...extra,
  };
}

/** A github-reader PR record. */
function prRecord(repo, number, head, paths, extra = {}) {
  return {
    repo, number, url: `https://github.com/${repo}/pull/${number}`, title: `PR ${number} on ${head}`, draft: false, head, base: 'main',
    author: 'pat', updated_at: NOW, body: '', body_truncated: false, files: paths.map((p) => ({ path: p, status: 'M' })),
    files_truncated: false, linked_issues: [], ...extra,
  };
}

/** A claims.cjs claim record, claimed by a comment carrying `hint`. */
function claimRecord(repo, number, hint, extra = {}) {
  const { at = '2026-12-29T09:00:00Z', title = `Issue ${number}`, labels = [], ...rest } = extra;
  return {
    repo, number, url: `https://github.com/${repo}/issues/${number}`, title, labels, updated_at: at, active: true,
    claimant: { kind: 'comment', text: hint, session_hint: hint, person: 'pat', at }, previous: [], assignees: [], ...rest,
  };
}

/** A plans-reader plan record. */
function planRecord(repo, trdKey, files, owner = null) {
  return {
    key: `${repo}#plan:${trdKey}`, repo, objective: `${trdKey.split('-')[0]}-fixture`, objective_dir: `${trdKey.split('-')[0]}-fixture`,
    trd: trdKey.split('-')[1], path: `/repos/${repo.split('/').pop()}/.aoforge/objectives/x/${trdKey}-TRD.md`, title: `Plan ${trdKey}`,
    files_modified: files, requirements: [], wave: 1, depends_on: [], tasks: [],
    where: owner ? { kind: 'worktree', root: `/wt/${owner}-plan`, branch: `plan/${trdKey}` } : { kind: 'main', root: `/repos/${repo.split('/').pop()}`, branch: null },
    owner, mtime: NOW,
  };
}

function sources({ ledger = false } = {}) {
  const maps = { 'o/alpha': fp.parseMap(ALPHA_MAP, '.aoforge/footprint.yml').map, 'o/beta': fp.defaultMap() };
  const units = [
    worktreeUnit('o/alpha', 'fix/12-billing', '/wt/b7-billing', ['internal/billing/sub.go']),
    branchUnit('o/alpha', 'fix/12-billing', ['internal/billing/sub.go', 'internal/dashboard/tile.go']),
    worktreeUnit('o/alpha', 'feat/issue-13-x', '/wt/c1-csv', ['internal/billing/export.go']),
    worktreeUnit('o/alpha', 'feat/x', '/wt/a5-x', ['web/x.js']),
    branchUnit('o/beta', 'feat/x', ['web/x.js']),
  ];
  const roots = ['/repos/alpha', '/wt/b7-billing', '/wt/c1-csv', '/wt/a5-x'];
  const sessions = [session('a5', '/wt/a5-x'), session('b7', '/wt/b7-billing'), session('c1', '/wt/c1-csv')];
  const prs = [
    prRecord('o/alpha', 7, 'fix/12-billing', ['internal/billing/sub.go', 'internal/dashboard/tile.go'], { linked_issues: [12] }),
    prRecord('o/alpha', 8, 'feat/migrate', ['migrations/0003_drop.sql'], { draft: true, files_truncated: true }),
    prRecord('o/alpha', 9, 'feat/migrate-2', ['migrations/0004_add.sql'], { author: 'kim' }),
  ];
  const claims = [
    claimRecord('o/alpha', 12, 'a5', { at: '2026-12-28T09:00:00Z' }),
    claimRecord('o/alpha', 13, 'c1'),
    claimRecord('o/alpha', 20, 'd4', { labels: ['billing'], title: 'Refund rounding' }),
    claimRecord('o/alpha', 21, '9ca576b1', { title: 'The dashboard tile flickers' }),
    claimRecord('o/alpha', 22, 'a5', { title: 'Docs typo', labels: ['docs'] }),
  ];
  const plans = [planRecord('o/alpha', '50-01', ['internal/billing/sub.go'])];
  return {
    maps,
    local: { units, roots, sessions },
    github: { prs, claims },
    plans,
    opportunities: [],
    self: { sessionId: SESSION.a5, name: 'a5' },
    now: NOW,
    ledger: { configured: Boolean(ledger) },
  };
}

const expected = Object.freeze({
  units: [
    'o/alpha#plan:50-01',
    'o/alpha#branch:feat/issue-13-x',
    'o/alpha#branch:feat/migrate',
    'o/alpha#branch:feat/migrate-2',
    'o/alpha#branch:feat/x',
    'o/alpha#branch:fix/12-billing',
    'o/alpha#issue:20',
    'o/alpha#issue:21',
    'o/beta#branch:feat/x',
  ].sort(),
  unmatched: ['o/alpha#22'],
  owners: {
    'o/alpha#branch:fix/12-billing': 'b7',
    'o/alpha#branch:feat/issue-13-x': 'c1',
    'o/alpha#branch:feat/x': 'a5',
    'o/alpha#issue:20': 'd4',
    'o/alpha#issue:21': 'c1',
  },
});

/** An assembled unit for the score and bundle tests; `paths` go through `map` (default map unless given). */
function unit(o = {}) {
  const repo = o.repo || 'o/alpha';
  const key = o.key || `${repo}#branch:${o.branch || 'feat/u'}`;
  const map = o.map || fp.defaultMap();
  const files = o.files || [];
  return {
    key, repo, branch: o.branch || (key.includes('#branch:') ? key.split('#branch:')[1] : null),
    kinds: o.kinds || ['worktree'], stage: o.stage || 'worktree', title: o.title || key, links: o.links || [],
    files, root: o.root === undefined ? `/wt/${key.split(':').pop()}` : o.root,
    footprint: o.footprint || fp.compute(map, { repo, paths: files }),
    confidence: o.confidence || 'high',
    owner: { session: null, name: null, person: null, source: 'none', confidence: 'low', ...(o.owner || {}) },
    ...(o.head ? { head: o.head } : {}),
    ...(o.dirty_files ? { dirty_files: o.dirty_files } : {}),
    ...(o.claim ? { claim: o.claim } : {}),
    ...(o.pr ? { pr: o.pr } : {}),
    ...(o.plan ? { plan: o.plan } : {}),
  };
}

module.exports = { sources, expected, unit, worktreeUnit, branchUnit, prRecord, claimRecord, planRecord, session, SESSION, ALPHA_MAP, NOW };
