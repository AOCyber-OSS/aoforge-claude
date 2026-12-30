'use strict';

// Test list (TRD 97-02 task 2, PRG-03): `aof-tools projects list|add|remove`, spawned with a fake HOME. The numbers are the
// TRD's; the registry's own rules are covered in project-registry.test.cjs, so here each case is about the command.
//
//   1. `projects list` and bare `projects` with no file: exit 0, nothing registered, how to add one; --json is an empty list
//      and the file path; nothing is created.
//   2. `add <path>` and `add <name> <path>`; from inside a linked worktree the main checkout is stored; `list` shows rows and
//      the file, and marks a path that is gone.
//   3. A second path for a name updates it and says what it replaced; the same path reports no change.
//   4. A missing path, a file and a directory outside git exit 1 with nothing written; a repository without .aoforge/ is
//      accepted with a note.
//   5. `remove <name>`; an unknown name exits 1 and lists the known names.
//   6. An unknown flag or subcommand, or a wrong number of arguments, exits 1 with usage before the file is read.
//   7. AOFORGE_PROJECTS_FILE moves the file; nothing appears under the fake home.
//   8. A registry that is not valid JSON: list, add and remove exit 1 naming the file, and its bytes stay.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { gitTestEnv } = require('./__fixtures__/wiki-remote.cjs');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');

// ─── builders ────────────────────────────────────────────────────────────────

/** A temp base with a fake home, git projects, and `run(...argv)` for `aof-tools projects`; removed after the test. */
function sandbox(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aof-projects-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const env = { ...process.env, ...gitTestEnv(home) };
  delete env.AOFORGE_PROJECTS_FILE;
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf-8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const file = path.join(home, '.claude', 'aoforge', 'projects.json');
  const runIn = (cwd, extraEnv, argv) => {
    const r = spawnSync(process.execPath, [AOF_TOOLS, 'projects', ...argv], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf-8', timeout: 30000 });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return {
    base,
    home,
    file,
    runIn,
    run: (...argv) => runIn(base, {}, argv),
    project(rel, { planning = true } = {}) {
      const dir = path.join(base, rel);
      fs.mkdirSync(planning ? path.join(dir, '.aoforge') : dir, { recursive: true });
      git(dir, 'init', '-q');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'first');
      return dir;
    },
    worktree(main, name) {
      const dir = path.join(main, '.claude', 'worktrees', name);
      git(main, 'worktree', 'add', '-q', dir, '-b', name);
      return dir;
    },
    registry(text) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    },
  };
}

const paths = (json) => JSON.parse(json).projects.map((p) => [p.name, p.path]);

// ─── list ────────────────────────────────────────────────────────────────────

test('1. list with no file says nothing is registered and how to add one, and creates nothing', (t) => {
  const s = sandbox(t);
  for (const argv of [['list'], []]) {
    const r = s.run(...argv);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /no projects registered/i);
    assert.match(r.out, /aof-tools projects add <path>/);
    assert.ok(r.out.includes(s.file), r.out);
  }
  for (const argv of [['list', '--json'], ['--json']]) {
    const r = s.run(...argv);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), { file: s.file, projects: [] });
  }
  assert.deepEqual(fs.readdirSync(s.home), []);
});

test('2. add stores the path under the directory name or a given one, and list shows them with the file last', (t) => {
  const s = sandbox(t);
  const one = s.project('alpha');
  const two = s.project('checkouts/two');
  const added = s.run('add', 'alpha');
  assert.equal(added.code, 0, added.err);
  assert.ok(added.out.includes('alpha') && added.out.includes(one), added.out);
  assert.equal(s.run('add', 'beta-long', two).code, 0);

  const lines = s.run('list').out.trimEnd().split('\n');
  assert.equal(lines[0], `alpha      ${one}`);
  assert.equal(lines[1], `beta-long  ${two}`);
  assert.ok(lines.at(-1).endsWith(s.file), lines.at(-1));
  assert.deepEqual(JSON.parse(s.run('list', '--json').out), {
    file: s.file,
    projects: [{ name: 'alpha', path: one, exists: true }, { name: 'beta-long', path: two, exists: true }],
  });
});

test('2b. add from inside a linked worktree stores the main checkout', (t) => {
  const s = sandbox(t);
  const main = s.project('alpha');
  const wt = s.worktree(main, 'feature-x');
  const r = s.runIn(wt, {}, ['add', '.']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(paths(s.run('list', '--json').out), [['alpha', main]]);
});

test('2c. list marks a path that no longer exists', (t) => {
  const s = sandbox(t);
  const one = s.project('alpha');
  s.run('add', 'alpha');
  fs.rmSync(one, { recursive: true });
  const r = s.run('list');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp('^alpha .*not found', 'm'));
  assert.equal(JSON.parse(s.run('list', '--json').out).projects[0].exists, false);
});

// ─── add ─────────────────────────────────────────────────────────────────────

test('3. adding a name again updates it and says what it replaced; the same path is no change', (t) => {
  const s = sandbox(t);
  const one = s.project('one');
  const two = s.project('two');
  s.run('add', 'alpha', one);
  const same = s.run('add', 'alpha', one);
  assert.equal(same.code, 0, same.err);
  assert.match(same.out, /already registered/);
  const other = s.run('add', 'alpha', two);
  assert.equal(other.code, 0, other.err);
  assert.ok(other.out.includes(`replaced ${one}`), other.out);
  assert.deepEqual(paths(s.run('list', '--json').out), [['alpha', two]]);
});

test('4. a path that cannot be a project exits 1 and nothing is written', (t) => {
  const s = sandbox(t);
  fs.writeFileSync(path.join(s.base, 'file.txt'), 'x');
  fs.mkdirSync(path.join(s.base, 'plain'));
  for (const [rel, reason] of [['missing', /does not exist/], ['file.txt', /not a directory/], ['plain', /git repository/]]) {
    const r = s.run('add', rel);
    assert.equal(r.code, 1, rel);
    assert.equal(r.out, '');
    assert.match(r.err, reason);
  }
  assert.deepEqual(fs.readdirSync(s.home), []);
});

test('4b. a repository without .aoforge/ is accepted, with a note', (t) => {
  const s = sandbox(t);
  s.project('gamma', { planning: false });
  const r = s.run('add', 'gamma');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /scans skip it/);
  assert.equal(paths(s.run('list', '--json').out).length, 1);
});

// ─── remove ──────────────────────────────────────────────────────────────────

test('5. remove forgets the project; an unknown name exits 1 and lists the known ones', (t) => {
  const s = sandbox(t);
  s.registry(JSON.stringify({ version: 1, projects: { beta: { path: '/p/beta' }, alpha: { path: '/p/alpha' } } }));
  const unknown = s.run('remove', 'delta');
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /delta.*alpha, beta/);
  const r = s.run('remove', 'alpha');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /removed alpha/);
  assert.deepEqual(paths(s.run('list', '--json').out), [['beta', '/p/beta']]);
});

// ─── arguments ───────────────────────────────────────────────────────────────

test('6. bad arguments exit 1 with usage before the registry is read', (t) => {
  const s = sandbox(t);
  s.registry('{oops');
  const cases = [
    [['show'], /unknown subcommand "show"/],
    [['list', '--all'], /unknown flag --all/],
    [['--all'], /unknown flag --all/],
    [['add', '.', '--json'], /unknown flag --json/],
    [['remove', 'alpha', '--force'], /unknown flag --force/],
    [['list', 'alpha'], /list takes no arguments/],
    [['add'], /add needs a path/],
    [['add', 'a', 'b', 'c'], /add takes a path, or a name and a path/],
    [['remove'], /remove needs a name/],
    [['remove', 'a', 'b'], /remove takes one name/],
  ];
  for (const [argv, reason] of cases) {
    const r = s.run(...argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, reason);
    assert.match(r.err, /usage: aof-tools projects/);
    assert.ok(!r.err.includes(s.file), `${argv.join(' ')} read the registry: ${r.err}`);
  }
});

// ─── the file ────────────────────────────────────────────────────────────────

test('7. AOFORGE_PROJECTS_FILE moves the file, and nothing appears under the home', (t) => {
  const s = sandbox(t);
  const dir = s.project('alpha');
  const env = { AOFORGE_PROJECTS_FILE: path.join(s.base, 'moved', 'projects.json') };
  assert.equal(s.runIn(s.base, env, ['add', 'alpha']).code, 0);
  assert.deepEqual(JSON.parse(s.runIn(s.base, env, ['list', '--json']).out), {
    file: env.AOFORGE_PROJECTS_FILE,
    projects: [{ name: 'alpha', path: dir, exists: true }],
  });
  assert.equal(s.runIn(s.base, env, ['remove', 'alpha']).code, 0);
  assert.deepEqual(fs.readdirSync(s.home), []);
});

test('8. a registry that is not valid JSON exits 1 naming the file, and its bytes stay', (t) => {
  const s = sandbox(t);
  s.project('alpha');
  s.registry('{oops');
  for (const argv of [['list'], ['list', '--json'], ['add', 'alpha'], ['remove', 'alpha']]) {
    const r = s.run(...argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.equal(r.out, '');
    assert.ok(r.err.includes(s.file), r.err);
    assert.match(r.err, /not valid JSON/);
  }
  assert.equal(fs.readFileSync(s.file, 'utf-8'), '{oops');
});
