'use strict';

/**
 * misc-commit-foreign.test.cjs — TRD 97-01 tests 1-20 (D-97-09): `aof-tools commit --files` refuses the whole call when any
 * named file lives in another checkout.
 *
 * Before, a file of a nested ignored repository or of a linked worktree was dropped as "ignored" with exit 0, and a
 * sibling's file failed after the other named files had been staged. The test numbers are the TRD's test list:
 *
 *   1-9    another repository: nested (ignored or not), sibling (absolute or relative path), two at once, submodule
 *   10-12  another checkout of the same repository: a linked worktree, from main and the reverse, and a mixed call
 *   13-15  what stays as it was: ignored files of this checkout, deletions, symlinks
 *   16-19  --amend, a path in no repository, a symlinked directory name, --raw
 *   20     no --files, and a cwd that is in no repository
 *
 * Every refusal compares HEAD and the index (bytes, entries, staged names) of every checkout involved before and after. The
 * printed command is run as printed, with only the runtime path replaced by this checkout's aof-tools.
 *
 * no_llm_test_data: every repository is a disposable `git init` under the OS temp dir with a fake HOME
 * (__fixtures__/multi-repo-fixtures.cjs). Nothing here touches this repository, the real ~/.claude, the network or any port.
 */

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./__fixtures__/upgrade-fixtures.cjs');
const mr = require('./__fixtures__/multi-repo-fixtures.cjs');

const TOOLS_PATH = path.join(__dirname, '..', 'aof-tools.cjs');
const PRINTED_TOOL = 'node ~/.claude/aoforge/bin/aof-tools.cjs';

after(() => mr.cleanup());

/** `aof-tools --cwd <cwd> commit <args...>` in the fixture environment. */
function commit(cwd, ...args) {
  const r = spawnSync(process.execPath, [TOOLS_PATH, '--cwd', cwd, 'commit', ...args], {
    cwd, env: fx.gitEnv(mr.home()), encoding: 'utf-8',
  });
  const out = (r.stdout || '').trim();
  let json = null;
  try { json = JSON.parse(out); } catch { /* raw or not JSON */ }
  return { status: r.status, out, err: (r.stderr || '').trim(), json };
}

/** Run a printed command through a shell, from a directory that is in no checkout. */
function runPrinted(command) {
  assert.ok(command.startsWith(`${PRINTED_TOOL} --cwd `), command);
  const line = command.replace(PRINTED_TOOL, `'${process.execPath}' '${TOOLS_PATH}'`);
  const r = spawnSync('sh', ['-c', line], { cwd: mr.home(), env: fx.gitEnv(mr.home()), encoding: 'utf-8' });
  assert.equal(r.status, 0, `${command}\n${r.stdout}\n${r.stderr}`);
  assert.equal(JSON.parse(r.stdout).committed, true, r.stdout);
}

const snapshot = (dir) => ({ head: mr.head(dir), index: mr.indexState(dir) });
const lines = (text) => text.split('\n').filter(Boolean);
const lastFiles = (dir) => lines(mr.git(dir, 'show', '--name-only', '--no-renames', '--format=', 'HEAD')).sort();
const lastMessage = (dir) => mr.git(dir, 'log', '-1', '--format=%B');
const atHead = (dir, rel) => mr.git(dir, 'show', `HEAD:${rel}`);

/** Assert that `commit(cwd, ...args)` is refused and changed nothing in any checkout of `watch`. Returns the result. */
function assertRefused(cwd, args, { reason, watch }) {
  const before = watch.map(snapshot);
  const r = commit(cwd, ...args);
  assert.equal(r.status, 1, `exit ${r.status}: ${r.out}${r.err}`);
  assert.equal(r.json && r.json.committed, false, r.out);
  assert.equal(r.json.hash, null);
  assert.equal(r.json.reason, reason);
  assert.deepEqual(watch.map(snapshot), before, 'HEAD and index of every checkout are as they were');
  return r;
}

describe('commit --files: another repository is refused (tests 1-9)', () => {
  test('1. nested repository the parent gitignores, named alone', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: true });
    mr.write(nested, 'w.txt', 'w changed\n');
    const r = assertRefused(parent, ['feat: w', '--files', 'ui/w.txt'], { reason: 'other_repository', watch: [parent, nested] });
    assert.deepEqual(r.json.checkouts.map((c) => [c.root, c.kind, c.files]), [[nested, 'other_repository', ['ui/w.txt']]]);
    assert.match(r.json.error, /another repository/);
    assert.ok(r.json.error.includes(r.json.checkouts[0].command));
  });

  test('2. the same file beside a modified tracked file: the whole call is refused, the tracked file is not staged', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: true });
    mr.write(nested, 'w.txt', 'w changed\n');
    mr.write(parent, 'pkg/p.txt', 'p changed\n');
    const r = assertRefused(parent, ['feat: both', '--files', 'ui/w.txt', 'pkg/p.txt'], { reason: 'other_repository', watch: [parent, nested] });
    assert.deepEqual(r.json.own_files, ['pkg/p.txt']);
    assert.equal(mr.git(parent, 'status', '--porcelain'), 'M pkg/p.txt', 'modified, unstaged (git() trims the leading space)');
    assert.equal(mr.git(parent, 'diff', '--cached', '--name-only'), '');
  });

  test('3. sibling repository by absolute path beside main.go: main.go is not staged', () => {
    const { app, lib } = mr.siblingRepos();
    mr.write(app, 'main.go', 'package main // changed\n');
    const named = mr.write(lib, 'foo.go', 'package lib // changed\n');
    const r = assertRefused(app, ['feat: both', '--files', 'main.go', named], { reason: 'other_repository', watch: [app, lib] });
    assert.deepEqual(r.json.own_files, ['main.go']);
    assert.equal(r.json.checkouts[0].root, lib);
  });

  test('4. sibling repository by relative path', () => {
    const { app, lib } = mr.siblingRepos();
    mr.write(lib, 'foo.go', 'package lib // changed\n');
    const r = assertRefused(app, ['feat: foo', '--files', '../lib/foo.go'], { reason: 'other_repository', watch: [app, lib] });
    assert.deepEqual(r.json.checkouts.map((c) => [c.root, c.files]), [[lib, ['../lib/foo.go']]]);
  });

  test('5. the printed command commits the file there: a message with a quote, a file name with a space', () => {
    const { app, lib } = mr.siblingRepos();
    const named = mr.write(lib, 'docs/a file.txt', 'new\n');
    const message = "fix: it's the lib's file";
    const r = assertRefused(app, [message, '--files', named], { reason: 'other_repository', watch: [app, lib] });
    const appBefore = snapshot(app);
    runPrinted(r.json.checkouts[0].command);
    assert.deepEqual(lastFiles(lib), ['docs/a file.txt']);
    assert.equal(lastMessage(lib), message);
    assert.deepEqual(snapshot(app), appBefore);
  });

  test('6. two foreign repositories in one call: both listed, one command each', () => {
    const { app, lib, tool } = mr.siblingRepos();
    mr.write(lib, 'foo.go', 'package lib // changed\n');
    mr.write(tool, 't.txt', 't changed\n');
    const r = assertRefused(app, ['feat: both', '--files', '../lib/foo.go', '../tool/t.txt'], { reason: 'other_repository', watch: [app, lib, tool] });
    assert.deepEqual(r.json.checkouts.map((c) => c.root), [lib, tool]);
    for (const c of r.json.checkouts) {
      assert.ok(c.command.includes(`--cwd '${c.root}'`), c.command);
      assert.ok(r.json.error.includes(c.command));
    }
  });

  test('7. nested repository that is not gitignored', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: false });
    mr.write(nested, 'w.txt', 'w changed\n');
    assertRefused(parent, ['feat: w', '--files', 'ui/w.txt'], { reason: 'other_repository', watch: [parent, nested] });
  });

  test('8. submodule: a file inside it is refused; its own directory commits the moved pointer', () => {
    const { parent, sub } = mr.submoduleRepo();
    const moved = mr.movePointer(sub);
    assertRefused(parent, ['feat: c', '--files', 'sub/c.txt'], { reason: 'other_repository', watch: [parent, sub] });

    const r = commit(parent, 'chore: bump sub', '--files', 'sub');
    assert.equal(r.status, 0, r.out + r.err);
    assert.equal(r.json.committed, true);
    assert.deepEqual(lastFiles(parent), ['sub']);
    assert.match(mr.git(parent, 'ls-tree', 'HEAD', 'sub'), new RegExp(`^160000 commit ${moved}\\t`));
  });

  test('9. a nested repository\'s own directory that is not a submodule: refused, no gitlink committed', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: false });
    assertRefused(parent, ['feat: ui', '--files', 'ui'], { reason: 'other_repository', watch: [parent, nested] });
    assert.equal(mr.git(parent, 'ls-tree', 'HEAD', 'ui'), '');
  });
});

describe('commit --files: another checkout of this repository (tests 10-12)', () => {
  test('10. --cwd <linked worktree> with the worktree\'s own file commits as before', () => {
    const { app } = mr.siblingRepos();
    const wt = mr.worktreeOf(app, 'one');
    mr.write(wt, 'main.go', 'package main // in the worktree\n');
    const mainBefore = snapshot(app);
    const r = commit(wt, 'feat: main', '--files', 'main.go');
    assert.equal(r.status, 0, r.out + r.err);
    assert.deepEqual(Object.keys(r.json).sort(), ['committed', 'hash', 'reason']);
    assert.deepEqual(lastFiles(wt), ['main.go']);
    assert.deepEqual(snapshot(app), mainBefore);
  });

  for (const inside of [true, false]) {
    for (const beside of [false, true]) {
      test(`11. worktree ${inside ? 'inside' : 'outside'} main's directory, its file named from main ${beside ? 'beside a tracked file' : 'alone'}`, () => {
        const { app } = mr.siblingRepos();
        const wt = mr.worktreeOf(app, 'one', { inside });
        const named = path.relative(app, mr.write(wt, 'new.go', 'package main\n'));
        if (beside) mr.write(app, 'main.go', 'package main // changed\n');
        const files = beside ? ['main.go', named] : [named];
        const r = assertRefused(app, ['feat: new', '--files', ...files], { reason: 'other_checkout', watch: [app, wt] });
        assert.match(r.json.error, /another checkout of this repository/);
        assert.doesNotMatch(r.json.error, /another repository/);
        assert.deepEqual(r.json.checkouts.map((c) => [c.root, c.kind]), [[wt, 'other_checkout']]);

        const mainBefore = snapshot(app);
        runPrinted(r.json.checkouts[0].command);
        assert.equal(mr.git(wt, 'branch', '--show-current'), 'wt/one');
        assert.deepEqual(lastFiles(wt), ['new.go']);
        assert.deepEqual(snapshot(app), mainBefore);
      });
    }
  }

  test('12. the reverse: main\'s file and another worktree\'s file, named from inside a linked worktree', () => {
    const { app } = mr.siblingRepos();
    const one = mr.worktreeOf(app, 'one');
    const two = mr.worktreeOf(app, 'two', { inside: false });
    const mainFile = mr.write(app, 'main.go', 'package main // changed\n');
    const twoFile = mr.write(two, 'main.go', 'package main // changed in two\n');
    const watch = [app, one, two];
    assertRefused(one, ['feat: a', '--files', mainFile], { reason: 'other_checkout', watch });
    assertRefused(one, ['feat: a', '--files', twoFile], { reason: 'other_checkout', watch });
    const r = assertRefused(one, ['feat: a', '--files', mainFile, twoFile], { reason: 'other_checkout', watch });
    assert.deepEqual(r.json.checkouts.map((c) => c.root), [app, two]);
  });

  test('12. a second repository and a worktree in one call: other_repository, each listed with its kind and command', () => {
    const { app, lib } = mr.siblingRepos();
    const wt = mr.worktreeOf(app, 'one');
    const wtFile = mr.write(wt, 'main.go', 'package main // changed\n');
    const libFile = mr.write(lib, 'foo.go', 'package lib // changed\n');
    const r = assertRefused(app, ['feat: both', '--files', wtFile, libFile], { reason: 'other_repository', watch: [app, lib, wt] });
    assert.deepEqual(r.json.checkouts, [
      { root: wt, kind: 'other_checkout', files: [wtFile], command: `${PRINTED_TOOL} --cwd '${wt}' commit 'feat: both' --files 'main.go'` },
      { root: lib, kind: 'other_repository', files: [libFile], command: `${PRINTED_TOOL} --cwd '${lib}' commit 'feat: both' --files 'foo.go'` },
    ]);
  });
});

describe('commit --files: what this checkout owns is unchanged (tests 13-15)', () => {
  test('13. a gitignored file of this checkout: alone skipped_gitignored, beside a tracked file skipped_ignored, exit 0', () => {
    const { app } = mr.siblingRepos();
    mr.write(app, 'dist/out.txt', 'built\n');
    const alone = commit(app, 'feat: out', '--files', 'dist/out.txt');
    assert.equal(alone.status, 0, alone.err);
    assert.deepEqual(alone.json, { committed: false, hash: null, reason: 'skipped_gitignored' });

    mr.write(app, 'main.go', 'package main // changed\n');
    const beside = commit(app, 'feat: both', '--files', 'dist/out.txt', 'main.go');
    assert.equal(beside.status, 0, beside.err);
    assert.deepEqual({ ...beside.json, hash: 'x' }, { committed: true, hash: 'x', reason: 'committed', skipped_ignored: ['dist/out.txt'] });
    assert.deepEqual(lastFiles(app), ['main.go']);
  });

  test('14. a deleted file of a nested repository is refused; a deleted tracked file of this one commits', () => {
    const { parent, nested } = mr.nestedRepo();
    fs.rmSync(path.join(nested, 'old'), { recursive: true });
    assertRefused(parent, ['chore: drop', '--files', 'ui/old/gone.txt'], { reason: 'other_repository', watch: [parent, nested] });

    fs.rmSync(path.join(parent, 'pkg'), { recursive: true });
    const r = commit(parent, 'chore: drop p', '--files', 'pkg/p.txt');
    assert.equal(r.status, 0, r.out + r.err);
    assert.equal(mr.git(parent, 'show', '--name-status', '--format=', 'HEAD'), 'D\tpkg/p.txt');
  });

  test('15. a symlink in this checkout that points into another one commits', () => {
    const { app, lib } = mr.siblingRepos();
    fs.symlinkSync('../lib/foo.go', path.join(app, 'foo-link.go'));
    fs.symlinkSync('../lib', path.join(app, 'lib-link'));
    const libBefore = snapshot(lib);
    const r = commit(app, 'feat: links', '--files', 'foo-link.go', 'lib-link');
    assert.equal(r.status, 0, r.out + r.err);
    assert.deepEqual(lastFiles(app), ['foo-link.go', 'lib-link']);
    assert.match(mr.git(app, 'ls-tree', 'HEAD', 'lib-link'), /^120000 blob /);
    assert.deepEqual(snapshot(lib), libBefore);
  });
});

describe('commit --files: amend, no repository, linked directory names, raw (tests 16-19)', () => {
  test('16. --amend without a message: refused; the printed command amends the other checkout and keeps its message', () => {
    const { app, lib } = mr.siblingRepos();
    const named = mr.write(lib, 'foo.go', 'package lib // amended\n');
    const r = assertRefused(app, ['--amend', '--files', named], { reason: 'other_repository', watch: [app, lib] });
    const { command } = r.json.checkouts[0];
    assert.equal(command, `${PRINTED_TOOL} --cwd '${lib}' commit --amend --files 'foo.go'`);
    assert.match(r.json.error, /rewrites the last commit of that other checkout/);

    const before = { app: snapshot(app), lib: mr.head(lib) };
    runPrinted(command);
    assert.notEqual(mr.head(lib), before.lib);
    assert.equal(mr.git(lib, 'rev-list', '--count', 'HEAD'), '1', 'the one commit was rewritten, none was added');
    assert.equal(lastMessage(lib), 'init');
    assert.equal(atHead(lib, 'foo.go'), 'package lib // amended');
    assert.deepEqual(snapshot(app), before.app);
  });

  test('16. --amend with a message: refused; the printed command carries both', () => {
    const { app, lib } = mr.siblingRepos();
    const named = mr.write(lib, 'foo.go', 'package lib // amended\n');
    const r = assertRefused(app, ['--amend', 'feat: reworded', '--files', named], { reason: 'other_repository', watch: [app, lib] });
    assert.equal(r.json.checkouts[0].command, `${PRINTED_TOOL} --cwd '${lib}' commit --amend 'feat: reworded' --files 'foo.go'`);
  });

  test('17. a path in no repository: outside_repository, no --cwd command, nothing staged', () => {
    const { base, app } = mr.siblingRepos();
    const loose = mr.write(base, 'loose/n.txt', 'n\n');
    mr.write(app, 'main.go', 'package main // changed\n');
    const r = assertRefused(app, ['feat: n', '--files', 'main.go', loose], { reason: 'outside_repository', watch: [app] });
    assert.deepEqual(r.json.checkouts, [{ root: null, kind: 'outside_repository', files: [loose], command: null }]);
    assert.doesNotMatch(r.json.error, /--cwd/);
    assert.match(r.json.error, /in no git repository/);
  });

  test('18. through a symlinked directory: the submodule\'s directory commits, a sibling\'s file is refused with a plain command', () => {
    const { base, parent, sub } = mr.submoduleRepo();
    const other = mr.repoAt(path.join(base, 'other'), { 'docs/o.txt': 'o\n' });
    const alias = path.join(mr.tempBase(), 'alias');
    fs.symlinkSync(base, alias);
    const moved = mr.movePointer(sub);

    const bump = commit(parent, 'chore: bump sub', '--files', path.join(alias, 'parent', 'sub'));
    assert.equal(bump.status, 0, bump.out + bump.err);
    assert.match(mr.git(parent, 'ls-tree', 'HEAD', 'sub'), new RegExp(`^160000 commit ${moved}\\t`));

    mr.write(other, 'docs/o.txt', 'o changed\n');
    const r = assertRefused(parent, ['fix: o', '--files', path.join(alias, 'other', 'docs', 'o.txt')], { reason: 'other_repository', watch: [parent, other] });
    const { command } = r.json.checkouts[0];
    assert.equal(command, `${PRINTED_TOOL} --cwd '${other}' commit 'fix: o' --files 'docs/o.txt'`);
    assert.doesNotMatch(command, /\.\./);
    runPrinted(command);
    assert.deepEqual(lastFiles(other), ['docs/o.txt']);
  });

  test('19. --raw: the reason code on stdout, the message on stderr, exit 1', () => {
    const { app, lib } = mr.siblingRepos();
    mr.write(lib, 'foo.go', 'package lib // changed\n');
    const before = [app, lib].map(snapshot);
    const r = commit(app, 'feat: foo', '--files', '../lib/foo.go', '--raw');
    assert.equal(r.status, 1);
    assert.equal(r.out, 'other_repository');
    assert.match(r.err, /Nothing was staged or committed/);
    assert.ok(r.err.includes(`--cwd '${lib}' commit 'feat: foo' --files 'foo.go'`), r.err);
    assert.deepEqual([app, lib].map(snapshot), before);
  });
});

describe('commit without a checkout to compare (test 20)', () => {
  test('20. no --files: the planning directory only, as before', () => {
    const { app } = mr.siblingRepos();
    mr.write(app, '.aoforge/STATE.md', '# State\n');
    mr.write(app, 'main.go', 'package main // changed\n');
    const r = commit(app, 'docs: state');
    assert.equal(r.status, 0, r.out + r.err);
    assert.deepEqual(Object.keys(r.json).sort(), ['committed', 'hash', 'reason']);
    assert.deepEqual(lastFiles(app), ['.aoforge/STATE.md']);
  });

  test('20. a cwd that is in no repository: git\'s own failure, as before', () => {
    const { base, app } = mr.siblingRepos();
    const before = snapshot(app);
    const r = commit(base, 'feat: main', '--files', path.join(app, 'main.go'));
    assert.equal(r.status, 1, r.out);
    assert.equal(r.json.reason, 'commit_failed');
    assert.match(r.json.error, /not a git repository/);
    assert.deepEqual(snapshot(app), before);
  });
});
