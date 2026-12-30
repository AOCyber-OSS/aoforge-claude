'use strict';

// plan-fixtures.test.cjs (TRD 99-04) — the planned-work fixtures are what they claim to be.
//
// Test list:
//   F1. trdText gives a TRD whose frontmatter extractFrontmatter reads back (objective, trd, files_modified,
//       requirements, wave, depends_on) and whose tasks hold the given names and files.
//   F2. planWorld builds alpha (main and b7's worktree) and beta with the cases the reader needs; wrong-owner: the
//       worktree copy and the main copy of 42-01 are distinct files and only the worktree's is newer.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { extractFrontmatter } = require('../frontmatter.cjs');
const px = require('../__fixtures__/overlap-plan-fixtures.cjs');

after(() => px.cleanup());

describe('overlap plan fixtures', () => {
  test('F1. trdText round-trips through extractFrontmatter, with its tasks', () => {
    const text = px.trdText({
      objective: '41-billing-export', trd: '02', files: ['a/b.go', 'c.go'], requirements: ['BIL-02', 'BIL-03'], wave: 2,
      depends_on: ['41-01'], tasks: [{ name: 'Task 1: One', files: ['a/b.go'] }, { name: 'Task 2: Two', files: ['c.go', 'd.go'] }],
    });
    const fm = extractFrontmatter(text);
    assert.equal(fm.objective, '41-billing-export');
    assert.equal(String(fm.trd), '02');
    assert.deepEqual(fm.files_modified, ['a/b.go', 'c.go']);
    assert.deepEqual(fm.requirements, ['BIL-02', 'BIL-03']);
    assert.equal(String(fm.wave), '2');
    assert.deepEqual(fm.depends_on, ['41-01']);
    assert.match(text, /<name>Task 2: Two<\/name>\n {2}<files>c\.go, d\.go<\/files>/);
  });

  test('F2. the world has the delivered, planned, verified and branch-done cases', () => {
    const w = px.planWorld();
    const ls = (root, dir) => fs.readdirSync(path.join(root, '.aoforge', 'objectives', dir)).sort();
    assert.deepEqual(ls(w.alpha, '41-billing-export'), ['41-01-SUMMARY.md', '41-01-ledger-TRD.md', '41-02-csv-export-TRD.md']);
    assert.deepEqual(ls(w.alpha, '40-old'), ['40-01-old-TRD.md', '40-VERIFICATION.md']);
    assert.deepEqual(ls(w.alphaWt, '44-done-on-branch'), ['44-01-SUMMARY.md', '44-01-done-TRD.md']);
    assert.deepEqual(ls(w.alpha, '44-done-on-branch'), ['44-01-done-TRD.md']);
    assert.deepEqual(ls(w.alphaWt, '43-invoice-tools'), ['43-01-invoice-csv-TRD.md']);
    assert.deepEqual(ls(w.beta, '7-exports'), ['7-01-exports-TRD.md']);
    assert.ok(fs.existsSync(path.join(w.alpha, '.aoforge', 'footprint.yml')));
    assert.deepEqual(w.repos.map((r) => [r.repo, r.worktrees.map((x) => x.owner)]), [['o/alpha', ['b7']], ['o/beta', []]]);
  });

  test('F2. wrong-owner: the two copies of 42-01 are distinct files; only the worktree copy is newer', () => {
    const w = px.planWorld();
    const main = path.join(w.alpha, '.aoforge', 'objectives', '42-dashboard-tiles', '42-01-tiles-TRD.md');
    const wt = path.join(w.alphaWt, '.aoforge', 'objectives', '42-dashboard-tiles', '42-01-tiles-TRD.md');
    assert.notEqual(fs.readFileSync(main, 'utf8'), fs.readFileSync(wt, 'utf8'));
    assert.ok(fs.statSync(wt).mtimeMs > fs.statSync(main).mtimeMs);
  });

  test('plan() builds an in-memory plan record with its key', () => {
    const p = px.plan({ repo: 'o/beta', trdKey: '7-01', owner: 'c1', tasks: ['Task 1: X'] });
    assert.equal(p.key, 'o/beta#plan:7-01');
    assert.equal(p.owner, 'c1');
    assert.deepEqual(p.tasks, [{ name: 'Task 1: X', files: [] }]);
  });
});
