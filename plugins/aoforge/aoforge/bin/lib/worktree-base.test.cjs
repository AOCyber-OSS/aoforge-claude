'use strict';

/**
 * worktree-base.test.cjs — quick 52: where AOForge provisions worktrees, and how the main checkout is kept from
 * listing them.
 *
 * Test list
 *
 *  1. WORKTREE_BASE is `.claude/worktrees`; worktreeBase / legacyWorktreeBase build the new and the old directory.
 *  2. isUnderWorktreeBase: a path under the base (also not yet created, also through a symlink), not the base's
 *     siblings, not a path outside the project.
 *  3. ensureIgnored on a repo with no rule: appends `.claude/worktrees/` once to <common dir>/info/exclude, git then
 *     ignores the base, and no tracked file changes.
 *  4. a repo that already ignores it (.gitignore, or an exclude entry) gets no write.
 *  5. running twice adds one line.
 *  6. an exclude file without a trailing newline keeps its bytes; the entry starts on its own line.
 *  7. a missing info/ directory is created.
 *  8. a .gitignore that re-includes the base wins over info/exclude: a reason comes back, and no line piles up.
 *  9. failures return a reason and throw nothing: not a repository, and an info/ that cannot be written.
 * 10. a bare repository has no checkout to hide anything from: nothing is written and nothing is reported.
 *
 * Git is isolated (temp HOME and XDG_CONFIG_HOME, no system or global config), because a developer's global ignore
 * file may already list `.claude/worktrees/` and would turn these tests into no-ops.
 */

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const { applyGitTestEnv } = require('./__fixtures__/wiki-remote.cjs');
const {
  WORKTREE_BASE, worktreeBase, legacyWorktreeBase, isUnderWorktreeBase, ensureIgnored,
} = require('./worktree-base.cjs');

let tmp;
let restoreEnv;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-wtbase-')));
  restoreEnv = applyGitTestEnv(path.join(tmp, 'home'));
});

afterEach(() => {
  restoreEnv();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' }).trim();

function makeRepo(name = 'repo') {
  const root = path.join(tmp, name);
  fs.mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(root, 'README.md'), '# fixture\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'init');
  return { root, common: path.join(root, '.git'), exclude: path.join(root, '.git', 'info', 'exclude') };
}

const entries = (file) => fs.readFileSync(file, 'utf-8').split('\n').filter((l) => l === '.claude/worktrees/');

const isIgnored = (root) => spawnSync('git', ['check-ignore', '-q', `${WORKTREE_BASE}/x`], { cwd: root }).status === 0;

describe('worktree-base: the directories', () => {
  test('1: the base is .claude/worktrees, and the old base is beside the repository', () => {
    assert.equal(WORKTREE_BASE, '.claude/worktrees');
    assert.equal(worktreeBase('/a/proj'), path.join('/a/proj', '.claude', 'worktrees'));
    assert.equal(legacyWorktreeBase('/a/proj'), path.join('/a', '.df-worktrees', 'proj'));
  });

  test('2: isUnderWorktreeBase', () => {
    const { root } = makeRepo();
    const base = worktreeBase(root);
    assert.equal(isUnderWorktreeBase(root, path.join(base, '52-01')), true, 'not created yet');
    assert.equal(isUnderWorktreeBase(root, path.join(base, 'ws-a', 'deeper')), true);
    assert.equal(isUnderWorktreeBase(root, base), false, 'the base itself is not a worktree');
    assert.equal(isUnderWorktreeBase(root, path.join(root, '.claude', 'worktrees-other', 'x')), false);
    assert.equal(isUnderWorktreeBase(root, path.join(root, 'src')), false);
    assert.equal(isUnderWorktreeBase(root, path.join(tmp, 'elsewhere', 'x')), false);

    const link = path.join(tmp, 'link');
    fs.symlinkSync(root, link);
    assert.equal(isUnderWorktreeBase(root, path.join(link, '.claude', 'worktrees', 'x')), true, 'through a symlink');
  });
});

describe('worktree-base: ensureIgnored', () => {
  test('3: a repo with no rule gets one exclude line and no tracked change', () => {
    const { root, common, exclude } = makeRepo();
    assert.equal(isIgnored(root), false, 'fixture sanity');

    const result = ensureIgnored(root, common);

    assert.deepEqual(result, { ignored: true, changed: true, file: exclude });
    assert.equal(entries(exclude).length, 1);
    assert.equal(isIgnored(root), true);
    assert.equal(git(root, 'status', '--porcelain'), '', 'no .gitignore was created or edited');
  });

  test('4: an existing rule, in .gitignore or in info/exclude, is left as it is', () => {
    const tracked = makeRepo('tracked');
    fs.writeFileSync(path.join(tracked.root, '.gitignore'), '.claude/\n');
    const before = fs.readFileSync(tracked.exclude);
    assert.deepEqual(ensureIgnored(tracked.root, tracked.common), { ignored: true, changed: false });
    assert.deepEqual(fs.readFileSync(tracked.exclude), before, 'exclude bytes unchanged');

    const local = makeRepo('local');
    fs.writeFileSync(local.exclude, '/.claude/worktrees/\n');
    assert.deepEqual(ensureIgnored(local.root, local.common), { ignored: true, changed: false });
    assert.equal(fs.readFileSync(local.exclude, 'utf-8'), '/.claude/worktrees/\n');
  });

  test('5: running twice adds one line', () => {
    const { root, common, exclude } = makeRepo();
    ensureIgnored(root, common);
    const second = ensureIgnored(root, common);
    assert.deepEqual(second, { ignored: true, changed: false });
    assert.equal(entries(exclude).length, 1);
  });

  test('6: an exclude file without a trailing newline keeps its bytes', () => {
    const { root, common, exclude } = makeRepo();
    fs.writeFileSync(exclude, '# mine\r\n/node_modules');
    ensureIgnored(root, common);
    assert.equal(fs.readFileSync(exclude, 'utf-8'), '# mine\r\n/node_modules\n.claude/worktrees/\n');
  });

  test('7: a missing info/ directory is created', () => {
    const { root, common, exclude } = makeRepo();
    fs.rmSync(path.join(common, 'info'), { recursive: true, force: true });
    const result = ensureIgnored(root, common);
    assert.equal(result.ignored, true, result.reason);
    assert.equal(fs.readFileSync(exclude, 'utf-8'), '.claude/worktrees/\n');
  });

  test('8: a .gitignore that re-includes the base wins, and no line piles up', () => {
    const { root, common, exclude } = makeRepo();
    fs.writeFileSync(path.join(root, '.gitignore'), '!.claude/worktrees/\n');

    const first = ensureIgnored(root, common);
    assert.equal(first.ignored, false);
    assert.match(first.reason, /\.claude\/worktrees/);
    const second = ensureIgnored(root, common);
    assert.equal(second.ignored, false);
    assert.equal(entries(exclude).length, 1);
  });

  test('9: a failure returns a reason and throws nothing', () => {
    const plain = path.join(tmp, 'plain');
    fs.mkdirSync(plain);
    const notRepo = ensureIgnored(plain, path.join(plain, '.git'));
    assert.equal(notRepo.ignored, false);
    assert.ok(notRepo.reason.length > 0);
    assert.equal(fs.existsSync(path.join(plain, '.git')), false, 'nothing was created');

    const { root, common } = makeRepo();
    fs.rmSync(path.join(common, 'info'), { recursive: true, force: true });
    fs.writeFileSync(path.join(common, 'info'), 'a file where the directory should be\n');
    const blocked = ensureIgnored(root, common);
    assert.equal(blocked.ignored, false);
    assert.ok(blocked.reason.length > 0);
  });

  test('10: a bare repository has no checkout, so nothing is written or reported', () => {
    const bare = path.join(tmp, 'bare.git');
    fs.mkdirSync(bare);
    git(bare, 'init', '-q', '--bare', '.');
    const exclude = path.join(bare, 'info', 'exclude');
    const before = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf-8') : null;

    assert.deepEqual(ensureIgnored(bare, bare), { ignored: true, changed: false });
    assert.equal(fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf-8') : null, before);
  });
});
