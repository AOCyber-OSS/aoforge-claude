'use strict';

/**
 * repo-ownership.test.cjs — TRD 97-01 task 1 (D-97-09): which named files live in another checkout, and the refusal text.
 *
 * `foreignFiles(cwd, files)` is asked about every layout the commit tests spawn (the numbers in the test names are the
 * TRD's test list): nested, sibling, submodule, linked worktree, a path in no repository, symlinks and unresolved
 * directory names. `ownershipRefusal(...)` is checked as data: the reason, the checkouts, the command per checkout.
 *
 * no_llm_test_data: every repository is a disposable `git init` under the OS temp dir (__fixtures__/multi-repo-fixtures.cjs).
 * Nothing here reads or writes this repository, the real ~/.claude, the network or any port.
 */

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const mr = require('./__fixtures__/multi-repo-fixtures.cjs');
const { foreignFiles, ownershipRefusal } = require('./repo-ownership.cjs');

// foreignFiles runs git in this process's environment: a suite started from a git hook must not redirect it.
for (const key of Object.keys(process.env)) {
  if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX)$/.test(key)) delete process.env[key];
}

const TOOL = 'node ~/.claude/aoforge/bin/aof-tools.cjs';

after(() => mr.cleanup());

/** [file, root, kind] of every foreign file, for one readable comparison. */
const found = (cwd, files) => foreignFiles(cwd, files).map((f) => [f.file, f.root, f.kind]);

describe('foreignFiles: another repository', () => {
  test('1. a file of a nested repository the parent gitignores is foreign, with its real path and root', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: true });
    assert.deepEqual(foreignFiles(parent, ['ui/w.txt']), [
      { file: 'ui/w.txt', abs: path.join(nested, 'w.txt'), root: nested, kind: 'other_repository' },
    ]);
  });

  test('2. beside a file of this checkout, only the nested repository\'s file is reported', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: true });
    assert.deepEqual(found(parent, ['pkg/p.txt', 'ui/w.txt']), [['ui/w.txt', nested, 'other_repository']]);
  });

  test('3-4. a sibling repository is foreign by absolute and by relative path', () => {
    const { app, lib } = mr.siblingRepos();
    const abs = path.join(lib, 'foo.go');
    assert.deepEqual(found(app, ['main.go', abs, '../lib/foo.go']), [
      [abs, lib, 'other_repository'],
      ['../lib/foo.go', lib, 'other_repository'],
    ]);
  });

  test('4. a relative path is relative to cwd, not to the top of the checkout', () => {
    const { app, lib } = mr.siblingRepos();
    const cmd = path.join(app, 'cmd');
    assert.deepEqual(found(cmd, ['run.go', '../main.go', '../../lib/foo.go']), [['../../lib/foo.go', lib, 'other_repository']]);
  });

  test('6. two foreign repositories are each reported with their own root', () => {
    const { app, lib, tool } = mr.siblingRepos();
    assert.deepEqual(found(app, ['../lib/foo.go', '../tool/t.txt']), [
      ['../lib/foo.go', lib, 'other_repository'],
      ['../tool/t.txt', tool, 'other_repository'],
    ]);
  });

  test('7. a nested repository that is not gitignored is foreign too', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: false });
    assert.deepEqual(found(parent, ['ui/w.txt', 'ui/new.txt']), [
      ['ui/w.txt', nested, 'other_repository'],
      ['ui/new.txt', nested, 'other_repository'],
    ]);
  });

  test('9. the nested repository\'s own directory is foreign when the parent has no gitlink for it', () => {
    const { parent, nested } = mr.nestedRepo({ ignored: false });
    assert.deepEqual(found(parent, ['ui', 'ui/']), [
      ['ui', nested, 'other_repository'],
      ['ui/', nested, 'other_repository'],
    ]);
  });

  test('a directory of this checkout that contains another repository is this checkout\'s own', () => {
    const { parent } = mr.nestedRepo({ ignored: false });
    assert.deepEqual(found(parent, ['.']), []);
  });
});

describe('foreignFiles: submodules', () => {
  test('8. a file inside a submodule is foreign; the submodule\'s own directory is a pointer of the parent', () => {
    const { parent, sub } = mr.submoduleRepo();
    mr.movePointer(sub);
    assert.deepEqual(found(parent, ['sub/c.txt']), [['sub/c.txt', sub, 'other_repository']]);
    assert.deepEqual(found(parent, ['sub', 'sub/', path.join(parent, 'sub')]), []);
  });

  test('8. a submodule just added (staged) and one just removed from the index (still in HEAD) are both pointers', () => {
    const { base, parent, child } = mr.submoduleRepo();
    mr.git(parent, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', child, 'second');
    mr.git(parent, 'rm', '-q', '--cached', 'sub');
    assert.ok(fs.existsSync(path.join(base, 'parent', 'sub', '.git')), 'the removed submodule is still on disk');
    assert.deepEqual(found(parent, ['second', 'sub']), []);
  });

  test('8. a submodule directory named from another repository is foreign: the pointer is not that repository\'s', () => {
    const { base, parent, sub } = mr.submoduleRepo();
    const other = mr.repoAt(path.join(base, 'other'), { 'o.txt': 'o\n' });
    assert.deepEqual(found(other, ['../parent/sub']), [['../parent/sub', sub, 'other_repository']]);
    assert.deepEqual(found(parent, ['../other']), [['../other', other, 'other_repository']]);
  });

  test('8. a submodule whose name holds glob characters is looked up literally', () => {
    const { parent, child } = mr.submoduleRepo();
    mr.git(parent, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '--name', 'odd', child, 's[ub]');
    assert.deepEqual(found(parent, ['s[ub]']), []);
  });
});

describe('foreignFiles: another checkout of this repository', () => {
  test('10. a linked worktree\'s own file, named from inside it, is its own', () => {
    const { app } = mr.siblingRepos();
    const wt = mr.worktreeOf(app, 'one');
    assert.deepEqual(found(wt, ['main.go', path.join(wt, 'cmd/run.go')]), []);
  });

  for (const inside of [true, false]) {
    test(`11. a linked worktree ${inside ? 'inside' : 'beside'} the main checkout: its file named from main is other_checkout`, () => {
      const { app } = mr.siblingRepos();
      const wt = mr.worktreeOf(app, 'one', { inside });
      const rel = path.relative(app, path.join(wt, 'main.go'));
      assert.deepEqual(found(app, [rel, 'main.go']), [[rel, wt, 'other_checkout']]);
    });
  }

  test('12. main\'s file and another worktree\'s file, named from inside a linked worktree, are other_checkout', () => {
    const { app } = mr.siblingRepos();
    const one = mr.worktreeOf(app, 'one');
    const two = mr.worktreeOf(app, 'two', { inside: false });
    const mainFile = path.join(app, 'main.go');
    const twoFile = path.join(two, 'main.go');
    assert.deepEqual(found(one, [mainFile, twoFile, 'main.go']), [
      [mainFile, app, 'other_checkout'],
      [twoFile, two, 'other_checkout'],
    ]);
  });

  test('12. a second repository and a worktree in one call keep their own kinds', () => {
    const { app, lib } = mr.siblingRepos();
    const wt = mr.worktreeOf(app, 'one');
    const wtFile = path.join(wt, 'main.go');
    assert.deepEqual(found(app, ['../lib/foo.go', wtFile]), [
      ['../lib/foo.go', lib, 'other_repository'],
      [wtFile, wt, 'other_checkout'],
    ]);
  });
});

describe('foreignFiles: paths of this checkout and paths of no checkout', () => {
  test('13. a gitignored file of this checkout is this checkout\'s', () => {
    const { app } = mr.siblingRepos();
    mr.write(app, 'dist/out.txt', 'built\n');
    assert.deepEqual(found(app, ['dist/out.txt', 'dist/not-there.txt']), []);
  });

  test('14. a deleted file is judged by its nearest existing parent directory', () => {
    const { parent, nested } = mr.nestedRepo();
    fs.rmSync(path.join(nested, 'old'), { recursive: true });
    fs.rmSync(path.join(parent, 'pkg'), { recursive: true });
    assert.deepEqual(found(parent, ['ui/old/gone.txt', 'pkg/p.txt']), [['ui/old/gone.txt', nested, 'other_repository']]);
  });

  test('15. a symlink belongs to the checkout that holds the link, not to its target', () => {
    const { app, lib } = mr.siblingRepos();
    fs.symlinkSync(path.join(lib, 'foo.go'), path.join(app, 'foo-link.go'));
    fs.symlinkSync(lib, path.join(app, 'lib-link'));
    assert.deepEqual(found(app, ['foo-link.go', 'lib-link']), []);
    assert.deepEqual(found(app, ['lib-link/foo.go']), [['lib-link/foo.go', lib, 'other_repository']]);
  });

  test('17. a path in no repository is outside_repository, with no root', () => {
    const { base, app } = mr.siblingRepos();
    const loose = mr.write(base, 'loose/n.txt', 'n\n');
    assert.deepEqual(foreignFiles(app, [loose, 'main.go']), [
      { file: loose, abs: loose, root: null, kind: 'outside_repository' },
    ]);
  });

  test('20. a cwd that is in no repository, and an empty list, report nothing', () => {
    const { base, app } = mr.siblingRepos();
    assert.deepEqual(foreignFiles(base, [path.join(app, 'main.go'), 'x.txt']), []);
    assert.deepEqual(foreignFiles(app, []), []);
  });

  test('a directory whose .git git does not accept is left to git', () => {
    const { app } = mr.siblingRepos();
    mr.write(app, 'empty/a.txt', 'a\n');
    fs.mkdirSync(path.join(app, 'empty', '.git'));
    mr.write(app, 'broken/a.txt', 'a\n');
    mr.write(app, 'broken/.git', 'not a gitdir line\n');
    assert.deepEqual(found(app, ['empty/a.txt', 'broken/a.txt']), []);
  });
});

describe('foreignFiles: directory names that are not real paths', () => {
  test('18. through a symlinked directory: a submodule stays a pointer, a sibling gets its real root and path', () => {
    const { base, parent, sub } = mr.submoduleRepo();
    const other = mr.repoAt(path.join(base, 'other'), { 'o.txt': 'o\n' });
    mr.movePointer(sub);
    const alias = path.join(mr.tempBase(), 'alias');
    fs.symlinkSync(base, alias);

    assert.deepEqual(foreignFiles(parent, [path.join(alias, 'parent', 'sub'), path.join(alias, 'parent', 'a.txt')]), []);
    const named = path.join(alias, 'other', 'o.txt');
    assert.deepEqual(foreignFiles(parent, [named]), [
      { file: named, abs: path.join(other, 'o.txt'), root: other, kind: 'other_repository' },
    ]);
    assert.deepEqual(foreignFiles(path.join(alias, 'parent'), ['a.txt', path.join(parent, 'a.txt')]), [], 'cwd through the link');
  });

  test('18. /tmp against /private/tmp: the same directory under two names is one checkout', (t) => {
    if (process.platform !== 'darwin') return t.skip('/tmp is a link to /private/tmp on macOS only');
    const short = fs.mkdtempSync('/tmp/df-ownership-');
    t.after(() => fs.rmSync(short, { recursive: true, force: true }));
    const real = fs.realpathSync(short);
    assert.notEqual(real, short, 'precondition: /tmp is a link');
    const one = mr.repoAt(path.join(real, 'one'), { 'a.txt': 'a\n' });
    const two = mr.repoAt(path.join(real, 'two'), { 'b.txt': 'b\n' });
    assert.deepEqual(found(one, [path.join(short, 'one', 'a.txt')]), []);
    assert.deepEqual(found(path.join(short, 'one'), [path.join(real, 'one', 'a.txt')]), []);
    const named = path.join(short, 'two', 'b.txt');
    assert.deepEqual(found(one, [named]), [[named, two, 'other_repository']]);
  });

  test('18. another letter case on a case-insensitive file system is the same checkout', (t) => {
    const { base, parent, sub } = mr.submoduleRepo();
    const shouted = path.join(base, 'PARENT');
    if (!fs.existsSync(shouted)) return t.skip('case-sensitive file system');
    mr.movePointer(sub);
    assert.deepEqual(found(parent, [path.join(shouted, 'a.txt'), path.join(shouted, 'sub')]), []);
  });
});

describe('foreignFiles: cost', () => {
  test('files of the same checkout spawn no git; a foreign file does', (t) => {
    if (process.platform === 'win32') return t.skip('needs a POSIX shim');
    const { base, app } = mr.siblingRepos();
    const log = path.join(base, 'git-calls.log');
    const shim = mr.write(base, 'shim/git', `#!/bin/sh\necho "$@" >> '${log}'\nexit 1\n`);
    fs.chmodSync(shim, 0o755);
    const ask = (files) => {
      const code = `require(${JSON.stringify(path.join(__dirname, 'repo-ownership.cjs'))}).foreignFiles(${JSON.stringify(app)}, ${JSON.stringify(files)})`;
      const r = spawnSync(process.execPath, ['-e', code], {
        env: { ...process.env, PATH: `${path.dirname(shim)}${path.delimiter}${process.env.PATH}` }, encoding: 'utf-8',
      });
      assert.equal(r.status, 0, r.stderr);
      return fs.existsSync(log) ? fs.readFileSync(log, 'utf-8') : '';
    };
    mr.write(app, 'dist/out.txt', 'built\n');
    assert.equal(ask(['main.go', path.join(app, 'cmd/run.go'), 'dist/out.txt', 'missing.go', '.']), '');
    assert.notEqual(ask(['../lib/foo.go']), '', 'control: the shim records a call');
  });
});

describe('ownershipRefusal', () => {
  const at = (root, rel, kind) => ({ file: path.join(root, rel), abs: path.join(root, rel), root, kind });

  test('one other repository: the result keys, the grouped files and a quoted command', () => {
    const foreign = [at('/r/lib', 'foo.go', 'other_repository'), at('/r/lib', 'a dir/b.go', 'other_repository')];
    const r = ownershipRefusal({ message: "fix: it's done", files: ['main.go', ...foreign.map((f) => f.file)], foreign });
    assert.deepEqual(Object.keys(r), ['committed', 'hash', 'reason', 'checkouts', 'own_files', 'error']);
    assert.equal(r.committed, false);
    assert.equal(r.hash, null);
    assert.equal(r.reason, 'other_repository');
    assert.deepEqual(r.checkouts, [{
      root: '/r/lib',
      kind: 'other_repository',
      files: ['/r/lib/foo.go', '/r/lib/a dir/b.go'],
      command: `${TOOL} --cwd '/r/lib' commit 'fix: it'\\''s done' --files 'foo.go' 'a dir/b.go'`,
    }]);
    assert.deepEqual(r.own_files, ['main.go']);
  });

  test('the reason: other_repository over other_checkout over outside_repository', () => {
    const repo = at('/r/lib', 'a', 'other_repository');
    const wt = at('/r/wt', 'a', 'other_checkout');
    const out = { file: '/x/a', abs: '/x/a', root: null, kind: 'outside_repository' };
    const reason = (...foreign) => ownershipRefusal({ message: 'm', files: foreign.map((f) => f.file), foreign }).reason;
    assert.equal(reason(out, wt, repo), 'other_repository');
    assert.equal(reason(out, wt), 'other_checkout');
    assert.equal(reason(out), 'outside_repository');
  });

  test('each checkout is listed once with its own kind; a path in no repository has no root and no command', () => {
    const foreign = [
      at('/r/lib', 'a', 'other_repository'),
      at('/r/wt', 'a', 'other_checkout'),
      { file: '/x/a', abs: '/x/a', root: null, kind: 'outside_repository' },
      at('/r/lib', 'b', 'other_repository'),
    ];
    const r = ownershipRefusal({ message: 'm', files: foreign.map((f) => f.file), foreign });
    assert.deepEqual(r.checkouts.map((c) => [c.root, c.kind, c.files, c.command]), [
      ['/r/lib', 'other_repository', ['/r/lib/a', '/r/lib/b'], `${TOOL} --cwd '/r/lib' commit 'm' --files 'a' 'b'`],
      ['/r/wt', 'other_checkout', ['/r/wt/a'], `${TOOL} --cwd '/r/wt' commit 'm' --files 'a'`],
      [null, 'outside_repository', ['/x/a'], null],
    ]);
  });

  test('the message says, in order: nothing happened, what lives where, the commands, this checkout\'s own files', () => {
    const foreign = [at('/r/lib', 'a.txt', 'other_repository'), at('/r/wt', 'b.txt', 'other_checkout')];
    const r = ownershipRefusal({ message: 'm', files: ['main.go', ...foreign.map((f) => f.file)], foreign });
    const parts = [
      'Nothing was staged or committed',
      '/r/lib/a.txt',
      'another repository',
      'another checkout of this repository',
      r.checkouts[0].command,
      r.checkouts[1].command,
      'main.go',
    ];
    const places = parts.map((p) => r.error.indexOf(p));
    assert.ok(places.every((i) => i >= 0), `missing: ${parts.filter((p, i) => places[i] < 0).join(' | ')}\n${r.error}`);
    assert.deepEqual(places, [...places].sort((a, b) => a - b), r.error);
  });

  test('with no file of this checkout named, own_files is empty and the message does not mention any', () => {
    const foreign = [at('/r/lib', 'a.txt', 'other_repository')];
    const r = ownershipRefusal({ message: 'm', files: ['/r/lib/a.txt'], foreign });
    assert.deepEqual(r.own_files, []);
    assert.doesNotMatch(r.error, /this checkout's own/i);
  });

  test('16. an amend keeps --amend, leaves out a message that was not given, and says whose commit is rewritten', () => {
    const foreign = [at('/r/lib', 'a.txt', 'other_repository')];
    const files = ['/r/lib/a.txt'];
    const bare = ownershipRefusal({ message: undefined, amend: true, files, foreign });
    assert.equal(bare.checkouts[0].command, `${TOOL} --cwd '/r/lib' commit --amend --files 'a.txt'`);
    assert.match(bare.error, /rewrites the last commit of that other checkout/);
    const worded = ownershipRefusal({ message: 'fix: x', amend: true, files, foreign });
    assert.equal(worded.checkouts[0].command, `${TOOL} --cwd '/r/lib' commit --amend 'fix: x' --files 'a.txt'`);
    const plain = ownershipRefusal({ message: 'fix: x', amend: false, files, foreign });
    assert.doesNotMatch(plain.error, /rewrites/);
  });

  test('the other checkout\'s own root is named as `.`, and a name that starts with a dash stays a path', () => {
    const foreign = [
      { file: 'wt', abs: '/r/wt', root: '/r/wt', kind: 'other_checkout' },
      at('/r/lib', '--odd.txt', 'other_repository'),
    ];
    const r = ownershipRefusal({ message: 'm', files: foreign.map((f) => f.file), foreign });
    assert.equal(r.checkouts[0].command, `${TOOL} --cwd '/r/wt' commit 'm' --files '.'`);
    assert.equal(r.checkouts[1].command, `${TOOL} --cwd '/r/lib' commit 'm' --files './--odd.txt'`);
  });
});

test('the fixtures run under a fake home, never the real one', () => {
  assert.notEqual(mr.home(), os.homedir());
});
