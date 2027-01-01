'use strict';

// git-fixtures.test.cjs (TRD 99-02) — the temp git world the local reader is tested on is what it claims to be.
//
// Test list:
//   F1. world() builds a bare origin, a main checkout `alpha` pushed to it with origin/HEAD set, worktrees wt-a (beside,
//       feat/a-billing: a commit and an unstaged edit), wt-b (inside .claude/worktrees/b, fix/193-dashboard: an
//       untracked file and a staged rename), wt-orphan (chore/x, clean), pushed branches feat/pushed-only (recent) and
//       feat/stale (60 days before FIXED_NOW), and session name files for A, B and C; `expect` names each unit.
//   F2. wrong-owner: the session files name three distinct roots (A inside wt-a, B wt-b, C the main checkout), and no
//       session file names wt-orphan.
//   F3. stackWorld() (quick 66): upper and sibling both contain lower and not each other; feat/twin is upper's commit;
//       parked/old is an older main commit with one uncommitted edit.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const gx = require('../__fixtures__/overlap-git-fixtures.cjs');
const mr = require('../__fixtures__/multi-repo-fixtures.cjs');

after(() => gx.cleanup());

describe('overlap git world', () => {
  const w = gx.world();

  test('F1. origin, main checkout and origin/HEAD', () => {
    assert.ok(fs.existsSync(path.join(w.origin, 'HEAD')), 'a bare origin');
    assert.equal(mr.git(w.main, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'), 'origin/main');
    assert.equal(mr.git(w.main, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    for (const f of ['internal/billing/sub.go', 'internal/dashboard/tile.go', 'web/app.js']) {
      assert.ok(fs.existsSync(path.join(w.main, f)), f);
    }
  });

  test('F1. worktrees on their branches, with the changes each unit must hold', () => {
    assert.equal(mr.git(w.wt.a, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/a-billing');
    assert.equal(mr.git(w.wt.b, 'rev-parse', '--abbrev-ref', 'HEAD'), 'fix/193-dashboard');
    assert.equal(mr.git(w.wt.orphan, 'rev-parse', '--abbrev-ref', 'HEAD'), 'chore/x');
    assert.ok(w.wt.b.startsWith(path.join(w.main, '.claude', 'worktrees') + path.sep), 'wt-b lies inside the main checkout');
    assert.ok(!w.wt.a.startsWith(w.main + path.sep), 'wt-a lies beside it');
    // mr.git trims its output, so the first line's leading space (unstaged, not staged) is checked on porcelain v2.
    assert.match(mr.git(w.wt.a, 'status', '--porcelain=v2'), /^1 \.M .* web\/app\.js$/m);
    assert.match(mr.git(w.wt.b, 'status', '--porcelain'), /R {2}internal\/dashboard\/tile\.go -> internal\/dashboard\/tiles\.go/);
    assert.match(mr.git(w.wt.b, 'status', '--porcelain'), /\?\? internal\/dashboard\/new\.go/);
    assert.equal(mr.git(w.wt.orphan, 'status', '--porcelain'), '');
    assert.deepEqual(Object.keys(w.expect).sort(), ['chore/x', 'feat/a-billing', 'feat/pushed-only', 'feat/stale', 'fix/193-dashboard']);
    assert.deepEqual(w.expect['feat/a-billing'].paths, ['internal/billing/sub.go', 'web/app.js']);
    assert.equal(w.expect['chore/x'].unit, false);
  });

  test('F1. pushed branches, one recent and one stale', () => {
    const refs = mr.git(w.main, 'for-each-ref', '--format=%(refname:short) %(committerdate:unix)', 'refs/remotes/origin');
    assert.match(refs, /origin\/feat\/pushed-only /);
    const stale = /origin\/feat\/stale (\d+)/.exec(refs);
    assert.ok(stale);
    assert.equal(Number(stale[1]) * 1000, Date.parse(gx.FIXED_NOW) - 60 * 86400000);
    assert.ok(fs.existsSync(path.join(w.main, '.git', 'FETCH_HEAD')));
  });

  test('F1. session name files in the documented shape, under a temp state dir', () => {
    assert.equal(w.env.AOFORGE_WORK_LEDGER_DIR, w.state);
    assert.equal(w.env.HOME, w.home);
    for (const s of Object.values(gx.SESSIONS)) {
      const f = JSON.parse(fs.readFileSync(path.join(w.state, 'sessions', `${s.sessionId}.json`), 'utf8'));
      assert.equal(f.v, 1);
      assert.equal(f.session_id, s.sessionId);
      assert.equal(f.name, s.name);
      assert.equal(typeof f.pid, 'number');
    }
  });

  test('F3. the stack world: lower under upper and sibling, a twin of upper, a parked old main commit', () => {
    const s = gx.stackWorld();
    const contains = (upper, lower) => mr.git(s.main, 'merge-base', upper, lower) === mr.git(s.main, 'rev-parse', lower);
    assert.ok(contains('feat/upper', 'feat/lower'));
    assert.ok(contains('feat/sibling', 'feat/lower'));
    assert.ok(!contains('feat/upper', 'feat/sibling'));
    assert.ok(!contains('feat/sibling', 'feat/upper'));
    assert.equal(mr.git(s.main, 'rev-parse', 'origin/feat/twin'), s.heads.upper);
    assert.ok(contains('origin/main', 'parked/old'));
    assert.notEqual(mr.git(s.main, 'rev-parse', 'origin/main'), s.heads.parked, 'an OLD main commit');
    assert.ok(contains('feat/lower', 'parked/old'), 'so ancestry alone would put it under every branch');
    assert.match(mr.git(s.wt.parked, 'status', '--porcelain=v2'), /^1 \.M .* web\/app\.js$/m);
  });

  test('F2. wrong-owner: the session files name three distinct roots, none of them wt-orphan', () => {
    const cwds = Object.values(gx.SESSIONS).map((s) => w.cwdOf[s.name]);
    assert.ok(cwds[0].startsWith(w.wt.a + path.sep), 'A runs inside wt-a');
    assert.equal(w.cwdOf.b7, w.wt.b);
    assert.equal(w.cwdOf.c1, w.main);
    assert.equal(new Set(cwds).size, 3);
    for (const c of cwds) assert.ok(c !== w.wt.orphan && !c.startsWith(w.wt.orphan + path.sep));
  });
});
