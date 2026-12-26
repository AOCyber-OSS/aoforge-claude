'use strict';

/**
 * compat.worktree.test.cjs — quick 52: a linked worktree nested inside its own main checkout resolves the same
 * roots as one beside it. "Inside the main checkout's directory" is not "in the main checkout".
 *
 * Test list
 *
 *  1. findProjectRoot, planning tracked: each worktree is its own project root.
 *  2. findProjectRoot, planning untracked: neither worktree walks up into the main checkout's planning directory.
 *  3. findProjectRoot continues ABOVE the main checkout, as a sibling's walk does.
 *  4. a relative `gitdir:` (git's relative worktree paths) is read the same.
 *  5. a `.git` file that is not a worktree of an enclosing repository (a submodule, another repository's worktree)
 *     does not stop the walk.
 *  6. planning-mode (resolveMainRoot, resolveCheckoutRoot, resolveVerbRoot) answers the same for both.
 *  7. isInNestedWorktree: a path in a nested worktree of the project's own repository, and nothing else.
 */

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { findProjectRoot, isInNestedWorktree } = require('./compat.cjs');
const planningMode = require('./planning-mode.cjs');
const { makeNestedAndSibling } = require('./__fixtures__/nested-worktree-fixtures.cjs');

const fixtures = [];
afterEach(() => {
  while (fixtures.length) fixtures.pop().cleanup();
});

function make(opts) {
  const f = makeNestedAndSibling(opts);
  fixtures.push(f);
  return f;
}

/** findProjectRoot with no $HOME, from `dir` and from a subdirectory of it (both must agree). */
function rootFrom(dir) {
  const here = findProjectRoot(dir, { maxUp: Infinity, home: '' });
  assert.equal(findProjectRoot(path.join(dir, 'src'), { maxUp: Infinity, home: '' }), here);
  return here;
}

describe('findProjectRoot from a nested worktree (quick 52)', () => {
  test('1: planning tracked — each worktree is its own root', () => {
    const f = make({ planning: 'tracked' });
    assert.equal(rootFrom(f.nested), f.nested);
    assert.equal(rootFrom(f.sibling), f.sibling);
    assert.equal(rootFrom(f.main), f.main);
  });

  test('2: planning untracked — neither worktree borrows the main checkout', () => {
    const f = make({ planning: 'untracked' });
    assert.equal(rootFrom(f.sibling), null);
    assert.equal(rootFrom(f.nested), null);
    assert.equal(rootFrom(f.main), f.main, 'the main checkout itself is unaffected');
    assert.equal(findProjectRoot(path.join(f.main, '.claude'), { home: '' }), f.main,
      'a directory between the main checkout and the worktree base is still the main checkout');
  });

  test('3: the walk goes on above the main checkout', () => {
    const f = make({ planning: 'untracked' });
    fs.mkdirSync(path.join(f.base, '.aoforge'));
    assert.equal(rootFrom(f.nested), f.base);
    assert.equal(rootFrom(f.sibling), f.base);
  });

  test('4: a relative gitdir is read the same', () => {
    const f = make({ planning: 'untracked' });
    const gitFile = path.join(f.nested, '.git');
    const gitdir = fs.readFileSync(gitFile, 'utf-8').replace(/^gitdir:\s*/, '').trim();
    fs.writeFileSync(gitFile, `gitdir: ${path.relative(f.nested, gitdir)}\n`);
    assert.equal(rootFrom(f.nested), null);
  });

  test('5: a submodule or a foreign worktree does not stop the walk', () => {
    const f = make({ planning: 'untracked' });
    const other = make({ planning: 'untracked' });
    const submodule = path.join(f.main, 'vendor', 'sub');
    const foreign = path.join(f.main, 'vendor', 'foreign');
    fs.mkdirSync(path.join(submodule, 'src'), { recursive: true });
    fs.writeFileSync(path.join(submodule, '.git'), 'gitdir: ../../.git/modules/sub\n');
    other.git(other.main, 'worktree', 'add', '-q', '-b', 'foreign', foreign);

    assert.equal(rootFrom(submodule), f.main);
    assert.equal(rootFrom(foreign), f.main);
  });
});

describe('planning-mode roots from a nested worktree (quick 52)', () => {
  test('6: tracked — a verb writes the worktree it runs in, config and journal stay in main', () => {
    const f = make({ planning: 'tracked' });
    for (const wt of [f.nested, f.sibling]) {
      assert.equal(planningMode.resolveMainRoot(wt), f.main, wt);
      assert.equal(planningMode.resolveCheckoutRoot(wt), wt, wt);
      assert.equal(planningMode.resolveVerbRoot(wt), wt, wt);
    }
  });

  test('6: untracked — both fall back to the main checkout', () => {
    const f = make({ planning: 'untracked' });
    for (const wt of [f.nested, f.sibling]) {
      assert.equal(planningMode.resolveMainRoot(wt), f.main, wt);
      assert.equal(planningMode.resolveCheckoutRoot(wt), f.main, wt);
      assert.equal(planningMode.resolveVerbRoot(wt), f.main, wt);
    }
  });
});

describe('isInNestedWorktree (quick 52)', () => {
  test('7: true only for a nested worktree of the repository the project is in', () => {
    const f = make({ planning: 'tracked' });
    const other = make({ planning: 'tracked' });
    const foreign = path.join(f.main, 'vendor', 'foreign');
    other.git(other.main, 'worktree', 'add', '-q', '-b', 'foreign', foreign);

    assert.equal(isInNestedWorktree(f.main, path.join(f.nested, 'src', 'a.js')), true);
    assert.equal(isInNestedWorktree(f.main, path.join(f.nested, 'new', 'file.js')), true, 'not created yet');
    assert.equal(isInNestedWorktree(f.main, path.join(f.main, 'src', 'a.js')), false);
    assert.equal(isInNestedWorktree(f.main, path.join(f.main, '.claude', 'settings.json')), false);
    assert.equal(isInNestedWorktree(f.nested, path.join(f.nested, 'src', 'a.js')), false,
      'a worktree is not nested inside itself');
    assert.equal(isInNestedWorktree(f.base, path.join(f.nested, 'src', 'a.js')), false,
      'a project ABOVE the repository holds its worktrees wherever they are');
    assert.equal(isInNestedWorktree(f.main, path.join(foreign, 'src', 'a.js')), false,
      "another repository's worktree is not this project's");
    assert.equal(isInNestedWorktree(f.main, path.join(f.sibling, 'src', 'a.js')), false);
  });
});
