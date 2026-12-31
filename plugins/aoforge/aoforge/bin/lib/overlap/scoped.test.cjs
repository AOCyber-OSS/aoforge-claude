'use strict';

// scoped.test.cjs (TRD 99-08) — the overlap check after a successful `ledger claim` or `ledger submit`.
//
// Test list:
//  10. subjectOf: submit <PR-URL> -> the PR; claim LG-212 --touches billing,dashboard -> touches:billing,dashboard;
//      claim LG-212 -> the current branch (null when detached); claim lane:x and claim LG-1 --operator h -> null.
//  12. scopedCheck after submit of PR 7 from a5's worktree: at most 3 "overlap: <id> <level> <other unit>: <shares>"
//      lines, then "see: aof-tools overlap --for <PR-URL>"; claim LG-212 checks a5's branch; --touches billing checks
//      a5's claim of billing; nothing to report is no line at all.
//  13. A failing check is one "overlap check skipped: <reason>" line (GitHub down for a PR subject, a budget of 0);
//      AOFORGE_OVERLAP=off and a cwd outside any checkout are no line and no read.
//  14. wrong-owner: the check creates nothing: the fake ledger records no new and no wait, the gh fake no write, the
//      inbox no file; the other unit of a line is never the session's own.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const cw = require('../__fixtures__/overlap-cli-fixtures.cjs');
const ghFx = require('../__fixtures__/overlap-gh-fake.cjs');
const ghClient = require('../gh-client.cjs');
const { queryFor, GH_LIMITS } = require('./github-reader.cjs');
const owners = require('./owners.cjs');
const scoped = require('./scoped.cjs');

const PR7 = 'https://github.com/o/alpha/pull/7';
const LINE = /^overlap: o[vp]-[0-9a-f]{10} (conflict|watch|info) .+: .+$/;
const DOWN = { fail: 'gh: not signed in' };

/** The gh fake for the scoped run's own query (its 30/30 caps); `down` answers every repo with a sign-in failure. */
function scopedGh(down = false) {
  const query = queryFor({ ...GH_LIMITS, ...scoped.SCOPED_GITHUB });
  const gh = ghFx.fakeGitHub({ query, ...(down ? { repos: { 'o/alpha': DOWN, 'o/beta': DOWN } } : {}) });
  ghClient._setRunGh(gh.run);
  return gh;
}

const check = (w, verb, positional, forward = positional, extra = {}) =>
  scoped.scopedCheck({ verb, positional, forward, cwd: w.cwd, env: w.env, home: w.home, now: cw.FIXED_NOW, ...extra });

describe('the overlap check on claim and submit', () => {
  before(() => owners._setPidCheck(() => true));
  after(() => {
    owners._setPidCheck(null);
    ghClient._setRunGh(null);
    cw.cleanup();
  });

  test('SCOPED_BUDGET_MS', () => {
    assert.equal(scoped.SCOPED_BUDGET_MS, 20000);
  });

  test('10. subjectOf', () => {
    const s = (verb, positional, forward = positional, branch = 'feat/a-billing') => scoped.subjectOf({ verb, positional, forward, branch });
    assert.equal(s('submit', [PR7]), PR7);
    assert.equal(s('submit', [`${PR7}/`]), PR7);
    assert.equal(s('submit', ['1402']), null);
    assert.equal(s('claim', ['LG-212'], ['LG-212', '--touches', 'billing,dashboard']), 'touches:billing,dashboard');
    assert.equal(s('claim', ['LG-212'], ['LG-212', '--touches=billing']), 'touches:billing');
    assert.equal(s('claim', ['LG-212'], ['LG-212', '--touches', ' , ']), 'feat/a-billing', 'an empty --touches is the branch');
    assert.equal(s('claim', ['LG-212']), 'feat/a-billing');
    assert.equal(s('claim', ['LG-212'], ['LG-212'], null), null, 'detached: no branch to check');
    assert.equal(s('claim', ['lane:x']), null, 'a resource key is not work');
    assert.equal(s('claim', ['LG-1'], ['LG-1', '--operator', 'h']), null, 'a lane claim is not work');
    assert.equal(s('release', ['LG-1']), null);
    assert.equal(s('claim', []), null);
  });

  test('12. submit, claim and claim --touches report the overlaps of that work', () => {
    const w = cw.cliWorld({ ledger: true });
    scopedGh();
    const sub = check(w, 'submit', [PR7]).lines;
    assert.ok(sub.length >= 2 && sub.length <= 4, sub.join('\n'));
    for (const l of sub.slice(0, -1)) assert.match(l, LINE);
    assert.equal(sub.at(-1), `see: aof-tools overlap --for ${PR7}`);
    assert.ok(sub.some((l) => l.includes('branch feat/a-billing (a5, you)')), 'PR 7 overlaps a5\'s own branch');

    const claim = check(w, 'claim', ['LG-212']).lines;
    assert.equal(claim.at(-1), 'see: aof-tools overlap --for feat/a-billing');
    assert.ok(claim.slice(0, -1).every((l) => LINE.test(l)) && claim.length >= 2);

    const touches = check(w, 'claim', ['LG-212'], ['LG-212', '--touches', 'billing']).lines;
    assert.equal(touches.at(-1), 'see: aof-tools overlap --for touches:billing');
    assert.ok(touches.some((l) => /fix\/193-dashboard/.test(l) && /values subscription\.status/.test(l)), touches.join('\n'));

    const none = cw.cliWorld();
    scopedGh();
    assert.deepEqual(check(none, 'claim', ['LG-212'], ['LG-212', '--touches', 'nosuch']).lines, [], 'nothing to report: no line');
  });

  test('13. a failing check is one skipped line; off and outside a checkout read nothing', () => {
    const down = cw.cliWorld();
    scopedGh(true);
    const r = check(down, 'submit', [PR7]).lines;
    assert.equal(r.length, 1);
    assert.match(r[0], /^overlap check skipped: github o\/alpha: .*not signed in/);

    const w = cw.cliWorld();
    const gh = scopedGh();
    const budget = check(w, 'submit', [PR7], [PR7], { budgetMs: 0 }).lines;
    assert.equal(budget.length, 1);
    assert.match(budget[0], /^overlap check skipped: .*budget/);

    const calls = gh.calls.length;
    assert.deepEqual(check(w, 'submit', [PR7], [PR7], { env: { ...w.env, AOFORGE_OVERLAP: 'off' } }).lines, []);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ovl-scoped-'));
    try {
      assert.deepEqual(check(w, 'claim', ['LG-212'], ['LG-212'], { cwd: outside }).lines, []);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
    assert.equal(gh.calls.length, calls, 'no GitHub read when off or outside a checkout');
  });

  test('14. wrong-owner: the check creates nothing, and never names the session\'s own unit as the other', () => {
    const w = cw.cliWorld({ ledger: true });
    const gh = scopedGh();
    const before = w.snapshotAll();
    const lines = [
      ...check(w, 'claim', ['LG-212']).lines,
      ...check(w, 'claim', ['LG-212'], ['LG-212', '--touches', 'billing,dashboard']).lines,
      ...check(w, 'submit', [PR7]).lines,
    ];
    assert.ok(lines.length > 0);
    const verbs = w.fake.ledger.readCalls().map((c) => c.argv[0]);
    assert.ok(!verbs.includes('new') && !verbs.includes('wait') && !verbs.includes('claim'), verbs.join(' '));
    assert.equal(gh.writes.length, 0);
    assert.ok(gh.calls.length > 0 && gh.calls.every((c) => c.argv[0] === 'api'), 'GitHub reads only');
    assert.equal(fs.existsSync(path.join(w.overlapDir, 'inbox')), false, 'no inbox notice');
    assert.equal(fs.existsSync(path.join(w.overlapDir, 'last.json')), false, 'the saved report is the full run\'s, not this one\'s');
    assert.deepEqual(w.changedSince(before), []);
    const claimLines = check(w, 'claim', ['LG-212']).lines.slice(0, -1);
    assert.ok(claimLines.every((l) => !l.includes('feat/a-billing (a5, you)')), 'a5\'s own branch is the subject, never the other');
  });
});
