'use strict';

// Hand-built layouts of more than one checkout (TRD 97-01, D-97-09), so a test can name a file that lives in another one:
//
//   nestedRepo({ ignored = true })     -> { base, home, parent, nested }     <parent>/ui is a repository of its own
//   siblingRepos()                     -> { base, home, app, lib, tool }     three repositories side by side
//   submoduleRepo()                    -> { base, home, parent, sub, child } <parent>/sub is a submodule cloned from child
//   worktreeOf(repo, name, { inside }) -> path                               a linked worktree on branch wt/<name>:
//                                         <repo>/.claude/worktrees/<name> (ignored, as AOForge provisions them) or, with
//                                         `inside: false`, beside the repository
//   indexState(repo)                   -> { bytes, entries, staged }         for a before/after comparison
//   git(dir, ...args), head(dir), write(dir, rel, content), cleanup()
//
// no_llm_test_data: literal, hand-written content. Every repository is a disposable `git init` under the OS temp dir with
// a local identity, and every git call runs with upgrade-fixtures' gitEnv on one fake home shared by the whole test file
// (node --test runs each file in its own process). Every returned path is a real path.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const fx = require('./upgrade-fixtures.cjs');

const made = [];
let sharedHome = null;

function home() {
  if (!sharedHome) {
    sharedHome = fs.realpathSync(fx.makeFakeHome());
    made.push(sharedHome);
  }
  return sharedHome;
}

/** A new empty directory (a real path) that cleanup() removes. */
function tempBase() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-multi-repo-')));
  made.push(dir);
  return dir;
}

function cleanup() {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
  sharedHome = null;
}

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], {
    env: fx.gitEnv(home()), encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function head(dir) {
  return git(dir, 'rev-parse', 'HEAD');
}

function write(dir, rel, content) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf-8');
  return abs;
}

/** A repository at `dir` whose first commit holds `files` (rel -> content). */
function repoAt(dir, files) {
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  fx.initGitFixture(dir, home());
  return dir;
}

function nestedRepo({ ignored = true } = {}) {
  const base = tempBase();
  const parent = repoAt(path.join(base, 'parent'), {
    '.gitignore': ignored ? 'dist/\nui/\n' : 'dist/\n',
    '.aoforge/config.json': '{"commit_docs":true}\n',
    'pkg/p.txt': 'p\n',
  });
  // Created after the parent's first commit, so the parent never recorded it.
  const nested = repoAt(path.join(parent, 'ui'), { 'w.txt': 'w\n', 'old/gone.txt': 'gone\n' });
  return { base, home: home(), parent, nested };
}

function siblingRepos() {
  const base = tempBase();
  const app = repoAt(path.join(base, 'app'), {
    '.gitignore': 'dist/\n',
    '.aoforge/config.json': '{"commit_docs":true}\n',
    'main.go': 'package main\n',
    'cmd/run.go': 'package cmd\n',
  });
  const lib = repoAt(path.join(base, 'lib'), { 'foo.go': 'package lib\n' });
  const tool = repoAt(path.join(base, 'tool'), { 't.txt': 't\n' });
  return { base, home: home(), app, lib, tool };
}

function submoduleRepo() {
  const base = tempBase();
  const child = repoAt(path.join(base, 'child'), { 'c.txt': 'c\n' });
  const parent = repoAt(path.join(base, 'parent'), {
    '.aoforge/config.json': '{"commit_docs":true}\n',
    'a.txt': 'a\n',
  });
  git(parent, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', child, 'sub');
  const sub = path.join(parent, 'sub');
  git(sub, 'config', 'user.name', 'AOForge Fixture');
  git(sub, 'config', 'user.email', 'fixture@aoforge.invalid');
  git(sub, 'config', 'commit.gpgsign', 'false');
  git(parent, 'commit', '-q', '-m', 'add the submodule');
  return { base, home: home(), parent, sub, child };
}

/** Commit inside a submodule's checkout, so the parent sees a moved pointer. Returns the new commit. */
function movePointer(sub) {
  write(sub, 'c.txt', 'c moved\n');
  git(sub, 'commit', '-q', '-am', 'move the submodule');
  return head(sub);
}

function worktreeOf(repo, name, { inside = true } = {}) {
  const dir = inside ? path.join(repo, '.claude', 'worktrees', name) : path.join(path.dirname(repo), name);
  if (inside) fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  git(repo, 'worktree', 'add', '-q', '-b', `wt/${name}`, dir);
  return fs.realpathSync(dir);
}

/** The index as bytes (a hash), as entries and as the staged names. Read the bytes first: git may refresh the file. */
function indexState(repo) {
  const file = path.resolve(repo, git(repo, 'rev-parse', '--git-path', 'index'));
  return {
    bytes: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
    entries: git(repo, 'ls-files', '-s'),
    staged: git(repo, 'diff', '--cached', '--name-only'),
  };
}

module.exports = {
  tempBase,
  repoAt,
  nestedRepo,
  siblingRepos,
  submoduleRepo,
  movePointer,
  worktreeOf,
  indexState,
  git,
  head,
  write,
  home,
  cleanup,
};
