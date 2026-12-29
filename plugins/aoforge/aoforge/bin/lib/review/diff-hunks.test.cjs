'use strict';
// objective 86, TRD 86-01 (POST-02): diff-hunks.cjs — which head lines of a PR accept a review comment.
// A batched review fails whole on one line that is not in the diff, so the mapper must be exact about what is.
// Most cases build their patch with patch() from the fixtures; the multi-hunk and CRLF patches below are typed by hand
// so the builder is not the only oracle.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('../__fixtures__/review-report-fixtures.cjs');
const { parsePatch, buildDiffMap, locate } = require('./diff-hunks.cjs');

const sorted = (set) => [...set].sort((a, b) => a - b);

// Two hunks. Head lines in the first hunk: 1-5 (a, b3, c, d, e). In the second: 21-24 (}, blank, // end, export).
// Old lines 1-4 and 20-22. Head lines 6-20 and 25 onward are in no hunk.
const MULTI_HUNK = [
  '@@ -1,4 +1,5 @@ import { add } from "./a";',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '+const c = 4;',
  ' const d = 5;',
  ' const e = 6;',
  '@@ -20,3 +21,4 @@ function tail() {',
  ' }',
  ' ',
  '+// end',
  ' export {};',
].join('\n');

// A CRLF patch, typed with literal \r\n, and its LF twin typed with \n.
const CRLF_PATCH = '@@ -5,3 +5,4 @@ function f() {\r\n a\r\n b\r\n+c\r\n d';
const LF_TWIN = '@@ -5,3 +5,4 @@ function f() {\n a\n b\n+c\n d';

describe('parsePatch', () => {
  test('14. context and added lines are in right with their head numbers; deleted lines are only in left', () => {
    const p = parsePatch(fx.patch([{ oldStart: 3, newStart: 3, lines: [' c1', '-d1', '+a1', '+a2', ' c2'] }]));
    assert.equal(p.ok, true);
    assert.deepEqual(sorted(p.right), [3, 4, 5, 6]);
    assert.deepEqual(sorted(p.left), [3, 4, 5]);
    const del = parsePatch(fx.patch([{ oldStart: 10, newStart: 10, lines: [' c1', '-d1', '-d2', '-d3', ' c2'] }]));
    assert.deepEqual(sorted(del.right), [10, 11]);
    assert.deepEqual(sorted(del.left), [10, 11, 12, 13, 14]);
    assert.deepEqual(del.hunks[0].right, [10, 11]);
  });

  test('15. a hand-typed two-hunk patch: each hunk resets both counters, and the gap between them is not in right', () => {
    const p = parsePatch(MULTI_HUNK);
    assert.equal(p.ok, true);
    assert.equal(p.hunks.length, 2);
    assert.deepEqual(p.hunks[0].right, [1, 2, 3, 4, 5]);
    assert.deepEqual(p.hunks[1].right, [21, 22, 23, 24]);
    assert.deepEqual(sorted(p.right), [1, 2, 3, 4, 5, 21, 22, 23, 24]);
    assert.deepEqual(sorted(p.left), [1, 2, 3, 4, 20, 21, 22]);
    assert.deepEqual(
      p.hunks.map((h) => [h.oldStart, h.oldLines, h.newStart, h.newLines]),
      [[1, 4, 1, 5], [20, 3, 21, 4]]
    );
  });

  test('16. a header with omitted counts parses with counts of 1', () => {
    const p = parsePatch('@@ -1 +1 @@\n-old\n+new');
    assert.equal(p.ok, true);
    assert.deepEqual([p.hunks[0].oldLines, p.hunks[0].newLines], [1, 1]);
    assert.deepEqual(sorted(p.right), [1]);
    assert.deepEqual(sorted(p.left), [1]);
    const half = parsePatch('@@ -4,2 +4 @@\n ctx\n-gone');
    assert.deepEqual([half.hunks[0].oldLines, half.hunks[0].newLines], [2, 1]);
    assert.deepEqual(sorted(half.right), [4]);
  });

  test('17. a new file maps every head line and a deleted file maps none', () => {
    const added = parsePatch('@@ -0,0 +1,3 @@\n+one\n+two\n+three');
    assert.deepEqual(sorted(added.right), [1, 2, 3]);
    assert.equal(added.left.size, 0);
    const deleted = parsePatch('@@ -1,2 +0,0 @@\n-one\n-two');
    assert.equal(deleted.ok, true);
    assert.equal(deleted.right.size, 0);
    assert.deepEqual(sorted(deleted.left), [1, 2]);
  });

  test('18. "\\ No newline at end of file" does not advance either counter', () => {
    const p = parsePatch(['@@ -1,2 +1,2 @@', ' a', '-b', '\\ No newline at end of file', '+c', '\\ No newline at end of file'].join('\n'));
    assert.equal(p.ok, true);
    assert.deepEqual(sorted(p.right), [1, 2]);
    assert.deepEqual(sorted(p.left), [1, 2]);
  });

  test('19. a CRLF patch gives the same sets and headings as its LF twin', () => {
    const crlf = parsePatch(CRLF_PATCH);
    const lf = parsePatch(LF_TWIN);
    assert.equal(crlf.ok, true);
    assert.deepEqual(sorted(crlf.right), [5, 6, 7, 8]);
    assert.deepEqual(sorted(crlf.right), sorted(lf.right));
    assert.deepEqual(sorted(crlf.left), sorted(lf.left));
    assert.equal(crlf.hunks[0].heading, 'function f() {');
    assert.equal(crlf.hunks[0].heading, lf.hunks[0].heading);
    const built = fx.patch([{ oldStart: 2, newStart: 2, heading: 'h', lines: [' a', '+b', ' c'] }]);
    assert.deepEqual(sorted(parsePatch(built.replace(/\n/g, '\r\n')).right), sorted(parsePatch(built).right));
  });

  test('20. the heading after the second @@ is captured, and absent is the empty string', () => {
    const p = parsePatch('@@ -10,6 +10,7 @@ function add(a, b) {\n a\n b\n c\n+d\n e\n f\n g');
    assert.equal(p.hunks[0].heading, 'function add(a, b) {');
    assert.equal(parsePatch('@@ -1 +1 @@\n-a\n+b').hunks[0].heading, '');
    assert.equal(parsePatch('@@ -1 +1 @@   spaced heading  \n-a\n+b').hunks[0].heading, 'spaced heading');
  });

  test('23. a blank line inside a hunk is context (GitHub trims a context line down to nothing on some patches)', () => {
    const p = parsePatch('@@ -1,4 +1,5 @@\n a\n\n+b\n\n c');
    assert.equal(p.ok, true);
    assert.deepEqual(sorted(p.right), [1, 2, 3, 4, 5]);
    assert.deepEqual(sorted(p.left), [1, 2, 3, 4]);
  });

  test('23b. a trailing newline after the last line does not invent a context line', () => {
    const p = parsePatch('@@ -1,2 +1,3 @@\n a\n+b\n c\n');
    assert.deepEqual(sorted(p.right), [1, 2, 3]);
    const crlf = parsePatch('@@ -1,2 +1,3 @@\r\n a\r\n+b\r\n c\r\n');
    assert.deepEqual(sorted(crlf.right), [1, 2, 3]);
  });

  test('lines before the first hunk are ignored', () => {
    const p = parsePatch('diff --git a/src/a.js b/src/a.js\nindex 1..2 100644\n@@ -1 +1 @@\n-a\n+b');
    assert.equal(p.ok, true);
    assert.deepEqual(sorted(p.right), [1]);
  });

  test('an unparseable @@ line is an error that quotes the line, not a guess', () => {
    const p = parsePatch('@@ -1,2 +x @@\n a\n+b');
    assert.equal(p.ok, false);
    assert.match(p.error, /unparseable hunk header: @@ -1,2 \+x @@/);
    assert.equal(parsePatch('@@@ -1,2 -1,2 +1,3 @@@\n a').ok, false);
  });

  test('a patch that is not a string is an error', () => {
    for (const bad of [undefined, null, 7, {}]) assert.equal(parsePatch(bad).ok, false);
  });
});

describe('buildDiffMap', () => {
  test('21. keys a renamed file by its new filename', () => {
    const map = buildDiffMap([fx.prFile({ filename: 'src/new.js', previous_filename: 'src/old.js', status: 'renamed' })]);
    assert.equal(map.has('src/new.js'), true);
    assert.equal(map.has('src/old.js'), false);
    assert.equal(map.get('src/new.js').ok, true);
    assert.deepEqual(sorted(map.get('src/new.js').right), [8, 9, 10, 11]);
  });

  test('21b. a file with no patch is noPatch with an empty right set', () => {
    const map = buildDiffMap([
      { filename: 'img/logo.png', status: 'added', additions: 0, deletions: 0 },
      { filename: 'src/big.js', status: 'modified', patch: undefined },
      { filename: 'src/num.js', status: 'modified', patch: 42 },
      { filename: 'src/empty.js', status: 'renamed', patch: '' },
    ]);
    for (const name of ['img/logo.png', 'src/big.js', 'src/num.js', 'src/empty.js']) {
      const entry = map.get(name);
      assert.equal(entry.noPatch, true, name);
      assert.equal(entry.right.size, 0, name);
    }
  });

  test('21c. an unparseable header is noPatch with a problem', () => {
    const map = buildDiffMap([{ filename: 'src/a.js', patch: '@@ nonsense @@\n+a' }]);
    const entry = map.get('src/a.js');
    assert.equal(entry.noPatch, true);
    assert.equal(entry.right.size, 0);
    assert.match(entry.problem, /unparseable hunk header/);
  });

  test('21d. a missing list or an entry without a filename adds nothing, and entries keep their order', () => {
    assert.equal(buildDiffMap(undefined).size, 0);
    assert.equal(buildDiffMap(null).size, 0);
    assert.equal(buildDiffMap([{ patch: '@@ -1 +1 @@\n-a\n+b' }, null, 'x']).size, 0);
    const map = buildDiffMap([fx.prFile(), fx.prFile({ filename: 'src/b.js' })]);
    assert.deepEqual([...map.keys()], ['src/a.js', 'src/b.js']);
  });
});

describe('locate', () => {
  const map = buildDiffMap([
    fx.prFile(),
    { filename: 'src/multi.js', status: 'modified', patch: MULTI_HUNK },
    { filename: 'img/logo.png', status: 'added' },
    { filename: 'src/plain.js', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' },
  ]);

  test('22. an added or context line inside a hunk is commentable and carries the hunk heading', () => {
    assert.deepEqual(locate(map, 'src/a.js', 11), { commentable: true, heading: 'function add(a, b) {', reason: 'in-hunk' });
    assert.deepEqual(locate(map, 'src/a.js', 9), { commentable: true, heading: 'function add(a, b) {', reason: 'in-hunk' });
  });

  test('22b. the heading is the one of the hunk that holds the line', () => {
    assert.equal(locate(map, 'src/multi.js', 3).heading, 'import { add } from "./a";');
    assert.equal(locate(map, 'src/multi.js', 23).heading, 'function tail() {');
  });

  test('20b. a hunk with no heading gives heading null', () => {
    assert.deepEqual(locate(map, 'src/plain.js', 1), { commentable: true, heading: null, reason: 'in-hunk' });
  });

  test('15b. a line in the gap between two hunks, before the first or after the last is outside-hunk', () => {
    for (const line of [6, 10, 20, 25, 400]) {
      assert.deepEqual(locate(map, 'src/multi.js', line), { commentable: false, heading: null, reason: 'outside-hunk' }, `line ${line}`);
    }
    assert.equal(locate(map, 'src/a.js', 7).reason, 'outside-hunk');
    assert.equal(locate(map, 'src/a.js', 12).reason, 'outside-hunk');
  });

  test('22c. a file that is not in the diff, and a file with no patch', () => {
    assert.deepEqual(locate(map, 'src/other.js', 3), { commentable: false, heading: null, reason: 'file-not-in-diff' });
    assert.deepEqual(locate(map, 'img/logo.png', 1), { commentable: false, heading: null, reason: 'no-patch' });
    assert.equal(locate(map, undefined, 3).reason, 'file-not-in-diff');
  });

  test('22d. a missing, zero, negative, fractional or non-integer line is no-line, never commentable', () => {
    for (const line of [undefined, null, 0, -3, 1.5, '11', NaN]) {
      assert.deepEqual(locate(map, 'src/a.js', line), { commentable: false, heading: null, reason: 'no-line' }, String(line));
    }
  });

  test('a deleted line number that happens to be a head line elsewhere is judged by the head side only', () => {
    const m = buildDiffMap([{ filename: 'src/d.js', patch: fx.patch([{ oldStart: 10, newStart: 10, lines: [' c1', '-d1', '-d2', '-d3', ' c2'] }]) }]);
    assert.equal(locate(m, 'src/d.js', 10).commentable, true);
    assert.equal(locate(m, 'src/d.js', 11).commentable, true);
    assert.equal(locate(m, 'src/d.js', 12).commentable, false);
    assert.equal(locate(m, 'src/d.js', 13).commentable, false);
  });

  test('a file written ./src/a.js or with backslashes finds the same entry', () => {
    assert.equal(locate(map, './src/a.js', 11).commentable, true);
    assert.equal(locate(map, 'src\\a.js', 11).commentable, true);
  });

  test('a map that is not a Map is a file-not-in-diff, not a throw', () => {
    assert.equal(locate(undefined, 'src/a.js', 11).reason, 'file-not-in-diff');
    assert.equal(locate({}, 'src/a.js', 11).reason, 'file-not-in-diff');
  });

  test('the result is a fresh object each call', () => {
    const one = locate(map, 'src/a.js', 11);
    one.commentable = false;
    assert.equal(locate(map, 'src/a.js', 11).commentable, true);
  });
});
