'use strict';

// unit-fixtures.test.cjs (TRD 99-05) — the hand-built unit sources are in the exact shapes the real modules emit.
//
// Test list:
//   F1. sources() holds local units, sessions, PRs, claims and plans whose key sets equal one record built by each
//       real parser (local-reader on the git fixture world, owners.readSessions, github-reader on the cassettes,
//       plans-reader on the plan world), and `expected` names the cases below.
//   F2. wrong-owner: PR 7 by person `pat` on fix/12-billing is checked out in b7's worktree, and a5 claims issue 12.

const { describe, test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('../gh-client.cjs');
const gx = require('../__fixtures__/overlap-git-fixtures.cjs');
const px = require('../__fixtures__/overlap-plan-fixtures.cjs');
const { fakeGitHub } = require('../__fixtures__/overlap-gh-fake.cjs');
const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const lr = require('./local-reader.cjs');
const owners = require('./owners.cjs');
const gr = require('./github-reader.cjs');
const pr = require('./plans-reader.cjs');

const keys = (o) => Object.keys(o).sort();

let w;
before(() => {
  w = gx.world();
});
after(() => {
  gx.cleanup();
  px.cleanup();
});
afterEach(() => client._setRunGh(null));

describe('overlap unit fixtures', () => {
  test('F1. every hand-built record has the fields the real module emits', () => {
    const s = ux.sources();
    const real = lr.readLocal({ repos: [{ root: w.main, name: 'alpha', slug: null }], env: w.env, home: w.home, now: gx.FIXED_NOW });
    const realWorktree = real.units.find((u) => u.kind === 'worktree');
    const realBranch = real.units.find((u) => u.kind === 'branch');
    const ownWorktree = s.local.units.find((u) => u.kind === 'worktree');
    const ownBranch = s.local.units.find((u) => u.kind === 'branch');
    assert.deepEqual(keys(ownWorktree), keys(realWorktree));
    assert.deepEqual(keys(ownBranch), keys(realBranch));
    assert.deepEqual(keys(ownWorktree.files[0]), keys(realWorktree.files.find((f) => !f.old_path)));

    const realSessions = owners.readSessions({ env: w.env, home: w.home }).sessions;
    assert.deepEqual(keys(s.local.sessions[0]), keys(realSessions[0]));

    client._setRunGh(fakeGitHub({ query: gr.queryFor(gr.GH_LIMITS) }).run);
    const gh = gr.readGitHub({ repos: ['o/alpha'] });
    assert.deepEqual(keys(s.github.prs[0]), keys(gh.prs[0]));
    assert.deepEqual(keys(s.github.prs[0].files[0]), keys(gh.prs[0].files[0]));
    const realClaim = gh.claims.find((c) => c.claimant && c.claimant.kind === 'comment');
    assert.deepEqual(keys(s.github.claims[0]), keys(realClaim));
    assert.deepEqual(keys(s.github.claims[0].claimant), keys(realClaim.claimant));

    const plans = pr.readPlans({ repos: px.planWorld().repos }).plans;
    assert.deepEqual(keys(s.plans[0]), keys(plans[0]));

    assert.deepEqual(keys(s), ['ledger', 'local', 'github', 'maps', 'now', 'opportunities', 'plans', 'self'].sort());
    assert.equal(s.maps['o/alpha'].source !== 'default', true);
    assert.equal(s.maps['o/beta'].source, 'default');
    assert.equal(ux.sources({ ledger: true }).ledger.configured, true);
    assert.ok(ux.expected.units.length >= 9);
    assert.deepEqual(ux.expected.unmatched, ['o/alpha#22']);
  });

  test('F2. wrong-owner: pat\'s PR 7 is in b7\'s worktree and a5 claims issue 12', () => {
    const s = ux.sources();
    const pr7 = s.github.prs.find((p) => p.number === 7);
    assert.equal(pr7.author, 'pat');
    assert.equal(pr7.head, 'fix/12-billing');
    assert.deepEqual(pr7.linked_issues, [12]);
    const wt = s.local.units.find((u) => u.kind === 'worktree' && u.branch === 'fix/12-billing');
    const b7 = s.local.sessions.find((x) => x.name === 'b7');
    assert.equal(b7.cwd, wt.root);
    const claim = s.github.claims.find((c) => c.number === 12);
    assert.equal(claim.claimant.session_hint, 'a5');
    assert.equal(s.self.name, 'a5', 'the caller is a5: the report must not make a5 the owner of b7\'s worktree');
    assert.equal(ux.expected.owners['o/alpha#branch:fix/12-billing'], 'b7');
  });
});
