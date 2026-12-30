'use strict';

// Test list (TRD 97-02 task 1, PRG-03): the per-machine registry of project names and paths, at library level. The numbers
// are the TRD's. Every test has its own temp home; the real ~/.claude/aoforge/projects.json is never named or read.
//
//   0. registryFile is <home>/.claude/aoforge/projects.json; a read with no file is ok, empty, and creates nothing.
//   2. addProject stores the main checkout's absolute path under the directory's name; a given name wins; from a linked
//      worktree, a subdirectory or a relative path it stores the main checkout.
//   3. The same name with another path updates it and says what it replaced; the same name and path writes nothing. Names
//      are compared without case. An unusable name is refused.
//   4. A path that does not exist, is not a directory or is not in a git repository is refused with nothing written. A
//      repository without .aoforge/ is accepted with a note.
//   5. removeProject removes; an unknown name lists the known ones.
//   7. AOFORGE_PROJECTS_FILE moves the file, and nothing appears under the home.
//   8. Bad JSON, a wrong shape or a newer version: readRegistry names the file; add and remove leave its bytes alone.
//   A. Writes go through a temp file beside the target and leave none behind; unknown keys survive a rewrite.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { gitTestEnv } = require('./__fixtures__/wiki-remote.cjs');
const { registryFile, readRegistry, addProject, removeProject } = require('./project-registry.cjs');

// ─── builders ────────────────────────────────────────────────────────────────

/** A temp base with an empty home; removed after the test. `opts` is the {home, env} every export takes. */
function sandbox(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aof-registry-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env: { ...process.env, ...gitTestEnv(home) }, encoding: 'utf-8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  return {
    base,
    home,
    opts: { home, env: {} },
    file: path.join(home, '.claude', 'aoforge', 'projects.json'),
    /** A git repository at <base>/<rel> with one commit, holding .aoforge/ unless `planning` is false. */
    project(rel, { planning = true } = {}) {
      const dir = path.join(base, rel);
      fs.mkdirSync(planning ? path.join(dir, '.aoforge') : dir, { recursive: true });
      git(dir, 'init', '-q');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'first');
      return dir;
    },
    /** A linked worktree of `main` where AOForge puts them. */
    worktree(main, name) {
      const dir = path.join(main, '.claude', 'worktrees', name);
      git(main, 'worktree', 'add', '-q', dir, '-b', name);
      return dir;
    },
    /** Write the registry file by hand, as bytes. */
    registry(text) {
      const file = path.join(home, '.claude', 'aoforge', 'projects.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      return file;
    },
  };
}

const stored = (file) => JSON.parse(fs.readFileSync(file, 'utf-8'));

// ─── reading ─────────────────────────────────────────────────────────────────

describe('registryFile and readRegistry', () => {
  test('0. the file sits in the runtime home, and a read without it is ok, empty and creates nothing', (t) => {
    const s = sandbox(t);
    assert.equal(registryFile(s.opts), s.file);
    assert.deepEqual(readRegistry(s.opts), { ok: true, file: s.file, projects: [], error: null });
    assert.deepEqual(fs.readdirSync(s.home), []);
  });

  test('0b. projects come back sorted by name', (t) => {
    const s = sandbox(t);
    s.registry(JSON.stringify({ version: 1, projects: { gamma: { path: '/p/gamma' }, Beta: { path: '/p/beta' }, alpha: { path: '/p/alpha' } } }));
    assert.deepEqual(readRegistry(s.opts).projects, [
      { name: 'alpha', path: '/p/alpha' },
      { name: 'Beta', path: '/p/beta' },
      { name: 'gamma', path: '/p/gamma' },
    ]);
  });
});

// ─── adding ──────────────────────────────────────────────────────────────────

describe('addProject', () => {
  test('2. stores the absolute path under the directory name', (t) => {
    const s = sandbox(t);
    const dir = s.project('alpha');
    const r = addProject({ ...s.opts, path: dir, cwd: s.base });
    assert.equal(r.ok, true, r.message);
    assert.equal(r.name, 'alpha');
    assert.equal(r.path, dir);
    assert.equal(r.replaced, null);
    assert.equal(r.unchanged, false);
    assert.equal(r.note, null);
    assert.deepEqual(stored(s.file), { version: 1, projects: { alpha: { path: dir } } });
  });

  test('2b. a given name wins over the directory name', (t) => {
    const s = sandbox(t);
    const dir = s.project('checkouts/one');
    assert.equal(addProject({ ...s.opts, name: 'beta', path: dir, cwd: s.base }).name, 'beta');
    assert.deepEqual(readRegistry(s.opts).projects, [{ name: 'beta', path: dir }]);
  });

  test('2c. from a linked worktree it stores the main checkout, under the main checkout name', (t) => {
    const s = sandbox(t);
    const main = s.project('alpha');
    const wt = s.worktree(main, 'feature-x');
    const r = addProject({ ...s.opts, path: '.', cwd: wt });
    assert.equal(r.ok, true, r.message);
    assert.deepEqual(readRegistry(s.opts).projects, [{ name: 'alpha', path: main }]);
  });

  test('2d. a relative path is resolved against cwd, and a subdirectory stores the checkout', (t) => {
    const s = sandbox(t);
    const dir = s.project('alpha');
    fs.mkdirSync(path.join(dir, 'src'));
    assert.equal(addProject({ ...s.opts, path: 'alpha/src', cwd: s.base }).path, dir);
  });

  test('2e. a submodule stores its own checkout, not a directory inside the parent .git', (t) => {
    const s = sandbox(t);
    const lib = s.project('lib-origin');
    const parent = s.project('alpha');
    const r = spawnSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'sub'], {
      cwd: parent, env: { ...process.env, ...gitTestEnv(s.home) }, encoding: 'utf-8',
    });
    assert.equal(r.status, 0, r.stderr);
    const added = addProject({ ...s.opts, path: path.join(parent, 'sub'), cwd: s.base });
    assert.equal(added.path, path.join(parent, 'sub'));
    assert.equal(added.name, 'sub');
  });

  test('3. the same name with another path updates it and says what it replaced', (t) => {
    const s = sandbox(t);
    const one = s.project('one');
    const two = s.project('two');
    addProject({ ...s.opts, name: 'alpha', path: one, cwd: s.base });
    const r = addProject({ ...s.opts, name: 'alpha', path: two, cwd: s.base });
    assert.equal(r.ok, true, r.message);
    assert.equal(r.replaced, one);
    assert.ok(r.message.includes(one) && r.message.includes(two), r.message);
    assert.deepEqual(readRegistry(s.opts).projects, [{ name: 'alpha', path: two }]);
  });

  test('3b. the same name and path changes nothing, not even the bytes', (t) => {
    const s = sandbox(t);
    const dir = s.project('alpha');
    const text = `{"projects":{"alpha":{"path":${JSON.stringify(dir)}}},"version":1}`;
    s.registry(text);
    const r = addProject({ ...s.opts, path: dir, cwd: s.base });
    assert.equal(r.ok, true, r.message);
    assert.equal(r.unchanged, true);
    assert.equal(r.replaced, null);
    assert.equal(fs.readFileSync(s.file, 'utf-8'), text);
  });

  test('3c. names are compared without case, and the stored spelling stays', (t) => {
    const s = sandbox(t);
    const one = s.project('one');
    const two = s.project('two');
    addProject({ ...s.opts, name: 'Alpha', path: one, cwd: s.base });
    assert.equal(addProject({ ...s.opts, name: 'alpha', path: two, cwd: s.base }).replaced, one);
    assert.deepEqual(readRegistry(s.opts).projects, [{ name: 'Alpha', path: two }]);
  });

  test('3d. a name that is not letters, digits, ".", "_", "-" is refused, and nothing is written', (t) => {
    const s = sandbox(t);
    const dir = s.project('alpha');
    for (const name of ['', ' ', '-alpha', '.alpha', '_alpha', 'al pha', 'al/pha', 'alpha:1', '__proto__']) {
      const r = addProject({ ...s.opts, name, path: dir, cwd: s.base });
      assert.equal(r.ok, false, `accepted ${JSON.stringify(name)}`);
      assert.match(r.message, /name/);
    }
    assert.equal(fs.existsSync(s.file), false);
    assert.equal(addProject({ ...s.opts, name: 'a.b_c-1', path: dir, cwd: s.base }).ok, true);
  });

  test('3e. a directory whose name cannot be used asks for one', (t) => {
    const s = sandbox(t);
    const r = addProject({ ...s.opts, path: s.project('my project'), cwd: s.base });
    assert.equal(r.ok, false);
    assert.match(r.message, /aof-tools projects add <name> <path>/);
    assert.equal(fs.existsSync(s.file), false);
  });

  test('4. a missing path, a file and a plain directory are refused, each with its reason, and nothing is written', (t) => {
    const s = sandbox(t);
    fs.writeFileSync(path.join(s.base, 'file.txt'), 'x');
    fs.mkdirSync(path.join(s.base, 'plain'));
    for (const [rel, reason] of [['missing', /does not exist/], ['file.txt', /not a directory/], ['plain', /not (in )?a git repository/]]) {
      const r = addProject({ ...s.opts, name: 'alpha', path: rel, cwd: s.base });
      assert.equal(r.ok, false, rel);
      assert.match(r.message, reason);
      assert.ok(r.message.includes(path.join(s.base, rel)), r.message);
    }
    assert.deepEqual(fs.readdirSync(s.home), []);
  });

  test('4b. a repository without .aoforge/ is accepted with a note that scans skip it', (t) => {
    const s = sandbox(t);
    const r = addProject({ ...s.opts, path: s.project('gamma', { planning: false }), cwd: s.base });
    assert.equal(r.ok, true, r.message);
    assert.match(r.note, /\.aoforge\/.*scans skip it/);
    assert.equal(readRegistry(s.opts).projects.length, 1);
  });
});

// ─── removing ────────────────────────────────────────────────────────────────

describe('removeProject', () => {
  test('5. removes the named project, compared without case, and leaves the others', (t) => {
    const s = sandbox(t);
    s.registry(JSON.stringify({ version: 1, projects: { alpha: { path: '/p/alpha' }, beta: { path: '/p/beta' } } }));
    const r = removeProject({ ...s.opts, name: 'ALPHA' });
    assert.equal(r.ok, true, r.message);
    assert.deepEqual(r.removed, { name: 'alpha', path: '/p/alpha' });
    assert.deepEqual(readRegistry(s.opts).projects, [{ name: 'beta', path: '/p/beta' }]);
  });

  test('5b. an unknown name is refused and lists the known names', (t) => {
    const s = sandbox(t);
    s.registry(JSON.stringify({ version: 1, projects: { beta: { path: '/p/beta' }, alpha: { path: '/p/alpha' } } }));
    const r = removeProject({ ...s.opts, name: 'delta' });
    assert.equal(r.ok, false);
    assert.equal(r.removed, null);
    assert.deepEqual(r.known, ['alpha', 'beta']);
    assert.match(r.message, /delta.*alpha, beta/);
  });

  test('5c. with no registry file it is refused and creates nothing', (t) => {
    const s = sandbox(t);
    const r = removeProject({ ...s.opts, name: 'constructor' });
    assert.equal(r.ok, false);
    assert.deepEqual(r.known, []);
    assert.deepEqual(fs.readdirSync(s.home), []);
  });
});

// ─── the file ────────────────────────────────────────────────────────────────

describe('the registry file', () => {
  test('7. AOFORGE_PROJECTS_FILE moves it, and nothing appears under the home', (t) => {
    const s = sandbox(t);
    const file = path.join(s.base, 'elsewhere', 'list.json');
    const opts = { home: s.home, env: { AOFORGE_PROJECTS_FILE: file } };
    assert.equal(registryFile(opts), file);
    assert.equal(addProject({ ...opts, path: s.project('alpha'), cwd: s.base }).ok, true);
    assert.equal(readRegistry(opts).projects[0].name, 'alpha');
    assert.equal(removeProject({ ...opts, name: 'alpha' }).ok, true);
    assert.deepEqual(stored(file).projects, {});
    assert.deepEqual(fs.readdirSync(s.home), []);
  });

  const BAD = {
    'not JSON': '{"version": 1, "projects": {',
    'an array': '[]',
    'no version': '{"projects": {}}',
    'a version that is not a number': '{"version": "1", "projects": {}}',
    'a newer version': '{"version": 2, "projects": {}}',
    'no projects': '{"version": 1}',
    'projects as a list': '{"version": 1, "projects": [{"path": "/p/alpha"}]}',
    'an entry without a path': '{"version": 1, "projects": {"alpha": {}}}',
    'an entry with a relative path': '{"version": 1, "projects": {"alpha": {"path": "alpha"}}}',
    'an unusable name': '{"version": 1, "projects": {"__proto__": {"path": "/p/alpha"}}}',
  };
  for (const [what, text] of Object.entries(BAD)) {
    test(`8. ${what}: the error names the file, and add and remove leave its bytes alone`, (t) => {
      const s = sandbox(t);
      s.registry(text);
      const r = readRegistry(s.opts);
      assert.equal(r.ok, false);
      assert.deepEqual(r.projects, []);
      assert.ok(r.error.includes(s.file), r.error);
      const added = addProject({ ...s.opts, path: s.project('alpha'), cwd: s.base });
      const removed = removeProject({ ...s.opts, name: 'alpha' });
      for (const w of [added, removed]) {
        assert.equal(w.ok, false);
        assert.ok(w.message.includes(r.error), w.message);
      }
      assert.equal(fs.readFileSync(s.file, 'utf-8'), text);
    });
  }

  test('8b. bad JSON carries the parse error, a newer version says so', (t) => {
    const s = sandbox(t);
    s.registry('{oops');
    assert.match(readRegistry(s.opts).error, /not valid JSON \(.+\)/);
    s.registry('{"version": 7, "projects": {}}');
    assert.match(readRegistry(s.opts).error, /version 7.*newer/);
  });

  test('8c. a file that cannot be read is an error, not an empty registry', (t) => {
    const s = sandbox(t);
    fs.mkdirSync(s.file, { recursive: true });
    const r = readRegistry(s.opts);
    assert.equal(r.ok, false);
    assert.ok(r.error.includes(s.file), r.error);
  });

  test('A. a rewrite keeps unknown keys and leaves no temp file beside the target', (t) => {
    const s = sandbox(t);
    s.registry(JSON.stringify({ version: 1, comment: 'mine', projects: { beta: { path: '/p/beta', tag: 'x' } } }));
    const dir = s.project('beta');
    assert.equal(addProject({ ...s.opts, path: dir, cwd: s.base }).replaced, '/p/beta');
    assert.deepEqual(stored(s.file), { version: 1, comment: 'mine', projects: { beta: { path: dir, tag: 'x' } } });
    assert.deepEqual(fs.readdirSync(path.dirname(s.file)), ['projects.json']);
  });

  test('A2. a write that fails is reported with the file, and leaves no temp file', { skip: process.getuid && process.getuid() === 0 }, (t) => {
    const s = sandbox(t);
    const dir = s.project('alpha');
    const parent = path.dirname(s.file);
    fs.mkdirSync(parent, { recursive: true });
    fs.chmodSync(parent, 0o555);
    t.after(() => fs.chmodSync(parent, 0o755));
    const r = addProject({ ...s.opts, path: dir, cwd: s.base });
    assert.equal(r.ok, false);
    assert.match(r.message, /cannot write/);
    assert.ok(r.message.includes(s.file), r.message);
    assert.deepEqual(fs.readdirSync(parent), []);
  });
});
