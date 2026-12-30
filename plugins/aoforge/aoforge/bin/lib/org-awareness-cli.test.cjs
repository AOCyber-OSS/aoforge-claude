'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const path = require('path');

const dfTools = path.resolve(__dirname, '..', 'aof-tools.cjs');

// The spawned scans below run with the caller's HOME. Point them at a registry that does not exist, so no test reads the
// one of this machine (TRD 97-02).
process.env.AOFORGE_PROJECTS_FILE = path.join(__dirname, 'aof-no-registry', 'projects.json');

// ─── Group CLI — org-awareness-cli.cjs subcommand wiring ─────────────────────

test('CLI1 — scan-siblings returns JSON to stdout with exit 0', () => {
  const r = spawnSync('node', [dfTools, 'org-awareness', 'scan-siblings', '03', '--raw'], {
    encoding: 'utf-8',
    cwd: path.resolve(__dirname, '..', '..', '..', '..', '..', '..'),
    timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  let parsed;
  assert.doesNotThrow(() => { parsed = JSON.parse(r.stdout); }, `stdout should be valid JSON, got: ${r.stdout}`);
  assert.ok('matches' in parsed, 'result should have matches field');
  assert.ok('warnings' in parsed, 'result should have warnings field');
  assert.ok('scanned_repos' in parsed, 'result should have scanned_repos field');
});

test('CLI2 — scan-siblings with --raw flag returns same parseable JSON', () => {
  const r = spawnSync('node', [dfTools, 'org-awareness', 'scan-siblings', '03', '--raw'], {
    encoding: 'utf-8',
    cwd: path.resolve(__dirname, '..', '..', '..', '..', '..', '..'),
    timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `stderr: ${r.stderr}`);
  const parsed = JSON.parse(r.stdout);
  assert.ok(Array.isArray(parsed.matches));
});

test('CLI3 — no subcommand prints help to stderr + exit 1', () => {
  const r = spawnSync('node', [dfTools, 'org-awareness'], {
    encoding: 'utf-8',
    timeout: 5000,
  });
  assert.strictEqual(r.status, 1, `expected exit 1, got ${r.status}`);
  assert.match(r.stderr, /scan-siblings|Usage/i, `expected help text in stderr, got: ${r.stderr}`);
});

test('CLI4 — --help prints help to stderr + exit 0', () => {
  const r = spawnSync('node', [dfTools, 'org-awareness', '--help'], {
    encoding: 'utf-8',
    timeout: 5000,
  });
  assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}`);
  assert.match(r.stderr, /scan-siblings|Usage/i, `expected help text in stderr, got: ${r.stderr}`);
});

test('CLI5 — scan-libs with objective_id returns parseable JSON with exit 0 (TRD 03-02)', () => {
  const r = spawnSync('node', [dfTools, 'org-awareness', 'scan-libs', '03', '--raw'], {
    encoding: 'utf-8',
    cwd: path.resolve(__dirname, '..', '..', '..', '..', '..', '..'),
    timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `expected exit 0, got ${r.status}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  let parsed;
  assert.doesNotThrow(() => { parsed = JSON.parse(r.stdout); }, `stdout should be valid JSON, got: ${r.stdout}`);
  assert.ok('candidates' in parsed, 'result should have candidates field');
  assert.ok('scanned' in parsed, 'result should have scanned field');
});

// ─── Sibling sources end to end (TRD 97-02, PRG-03, PRG-07) ───────────────────
//
// Test list, spawned with a fake HOME and hand-built git projects; the numbers are the TRD's.
//   9.  Registry only: scan-siblings and `planning sibling-trd-scan` find a registered project, with no sibling_repos set.
//   10. Registry and configured paths: registry first, then configured; a project in both, also by symlink, appears once.
//   11. Configured paths only: the whole result, spelled out as it was before the registry existed.
//   12. Neither: empty, and the warning names both ways. A Source/ directory in the home is not scanned.
//   13. considerations: with neither source the sibling section says so; with siblings and no match it keeps the sentinel.
//   14. The current project is not its own sibling, from the main checkout, a subdirectory and a linked worktree.
//   15. A registered path that is gone: a warning naming the project, the rest still scanned.
//   16. The library path: the config key, then a registered project of that name, then the old default.
//   17. An unreadable registry: a warning, configured paths still used.

const fs = require('fs');
const os = require('os');
const { gitTestEnv } = require('./__fixtures__/wiki-remote.cjs');
const { DEFAULT_EDEN_LIBS_PATH } = require('./org-awareness.cjs');

const NOT_CONFIGURED =
  'no sibling repos configured: register one with "aof-tools projects add <path>" or set awareness.sibling_repos';

const TRD_TEXT = '---\nobjective: 18-login\ntrd: "01"\nfiles_modified:\n  - src/login.js\n---\n# Login\n';

/**
 * A temp base with a fake home, a `gh` that always fails, and git projects. Every project has PROJECT.md, one matching
 * TRD and one SUMMARY for objective 18. `self` is the project the scans run in. Removed after the test.
 */
function sandbox(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aof-siblings-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const bin = path.join(base, 'bin');
  write(path.join(bin, 'gh'), '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const env = { ...process.env, ...gitTestEnv(home), PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  delete env.AOFORGE_PROJECTS_FILE;
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf-8' });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const s = {
    base,
    home,
    write,
    run(cwd, ...argv) {
      const r = spawnSync(process.execPath, [dfTools, ...argv], { cwd, env, encoding: 'utf-8', timeout: 30000 });
      assert.strictEqual(r.status, 0, `${argv.join(' ')}: ${r.stderr}`);
      return r.stdout;
    },
    json: (cwd, ...argv) => JSON.parse(s.run(cwd, ...argv, '--raw')),
    /** The siblings each scan found, by both commands, which must agree on the set. */
    siblings(cwd) {
      const trds = s.json(cwd, 'planning', 'sibling-trd-scan', '18');
      const work = s.json(cwd, 'org-awareness', 'scan-siblings', '18');
      assert.deepStrictEqual(work.matches.map((m) => m.path).sort(), trds.siblings.slice().sort());
      assert.deepStrictEqual(trds.matches.map((m) => m.sibling_repo), trds.siblings);
      return trds.siblings;
    },
    project(rel) {
      const dir = path.join(base, rel);
      write(path.join(dir, '.aoforge', 'PROJECT.md'), '---\nkind: cli\n---\n# A project\n');
      write(path.join(dir, '.aoforge', 'objectives', '18-login', '18-01-TRD.md'), TRD_TEXT);
      write(path.join(dir, '.aoforge', 'objectives', '18-login', '18-01-SUMMARY.md'), 'Built the login form.\n');
      git(dir, 'init', '-q');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'first');
      return dir;
    },
    worktree(main, name) {
      const dir = path.join(main, '.claude', 'worktrees', name);
      git(main, 'worktree', 'add', '-q', dir, '-b', name);
      return dir;
    },
    configure: (dir, awareness) => write(path.join(dir, '.aoforge', 'config.json'), JSON.stringify({ awareness })),
    register: (projects) => write(
      path.join(home, '.claude', 'aoforge', 'projects.json'),
      JSON.stringify({ version: 1, projects: Object.fromEntries(Object.entries(projects).map(([n, p]) => [n, { path: p }])) }),
    ),
  };
  s.self = s.project('self');
  return s;
}

test('9. a registered project is found by both scans, with no sibling_repos set', (t) => {
  const s = sandbox(t);
  const alpha = s.project('alpha');
  s.run(s.base, 'projects', 'add', alpha);
  assert.deepStrictEqual(s.siblings(s.self), [alpha]);
  assert.deepStrictEqual(s.json(s.self, 'org-awareness', 'scan-siblings', '18').warnings, []);
});

test('10. the registry comes first, then the configured paths, each project once', (t) => {
  const s = sandbox(t);
  const [alpha, beta, gamma] = ['alpha', 'beta', 'gamma'].map(s.project);
  const link = path.join(s.base, 'link-to-gamma');
  fs.symlinkSync(gamma, link);
  s.register({ gamma });
  s.configure(s.self, { sibling_repos: [link, beta, gamma, alpha] });
  assert.deepStrictEqual(s.siblings(s.self), [gamma, beta, alpha]);
});

test('11. configured paths alone give the result they gave before the registry', (t) => {
  const s = sandbox(t);
  const alpha = s.project('alpha');
  const missing = path.join(s.base, 'missing');
  s.configure(s.self, { sibling_repos: [alpha, missing] });
  assert.deepStrictEqual(s.json(s.self, 'planning', 'sibling-trd-scan', '18'), {
    ok: true,
    scanned: 1,
    siblings: [alpha],
    matches: [{
      sibling_repo: alpha,
      trd_path: path.join(alpha, '.aoforge', 'objectives', '18-login', '18-01-TRD.md'),
      objective: '18-login',
      trd: '01',
      files_modified: ['src/login.js'],
      confidence: null,
      supersedes: null,
      prerequisite_for: null,
    }],
    warnings: [`configured sibling path not found: ${missing}`],
  });
  const { matches, scanned_repos: scanned } = s.json(s.self, 'org-awareness', 'scan-siblings', '18');
  assert.strictEqual(scanned, 1);
  assert.deepStrictEqual(matches.map((m) => [m.repo, m.best_objective, m.summary_count]), [['alpha', '18-login', 1]]);
});

test('12. with neither source nothing is scanned, not even a Source directory in the home, and the warning names both ways', (t) => {
  const s = sandbox(t);
  s.project(path.join('home', 'Source', 'other-project'));
  assert.deepStrictEqual(s.siblings(s.self), []);
  assert.deepStrictEqual(s.json(s.self, 'planning', 'sibling-trd-scan', '18').warnings, [NOT_CONFIGURED]);
  assert.deepStrictEqual(s.json(s.self, 'org-awareness', 'scan-siblings', '18'), {
    matches: [], warnings: [NOT_CONFIGURED], scanned_repos: 0, configured: false,
  });
  assert.ok(s.run(s.self, 'planning', 'sibling-trd-scan', '18').includes(NOT_CONFIGURED));
});

test('13. considerations says when no sibling project is configured, and keeps the sentinel when none matched', (t) => {
  const s = sandbox(t);
  const section = () => /### Sibling repos\n(.*)/.exec(s.run(s.self, 'org-awareness', 'considerations', '18'))[1];
  assert.strictEqual(section(), '_(no sibling projects configured: aof-tools projects add <path>)_');
  const alpha = s.project('alpha');
  fs.rmSync(path.join(alpha, '.aoforge', 'PROJECT.md')); // a project the scan skips: a source, and no match
  s.register({ alpha });
  assert.strictEqual(section(), '_(no matches)_');
});

test('14. the current project is not its own sibling, from the main checkout, a subdirectory or a linked worktree', (t) => {
  const s = sandbox(t);
  const alpha = s.project('alpha');
  s.register({ alpha, self: s.self });
  assert.deepStrictEqual(s.siblings(s.self), [alpha]);
  assert.deepStrictEqual(s.siblings(s.worktree(s.self, 'feature-x')), [alpha]);
  assert.deepStrictEqual(s.siblings(path.join(s.self, '.aoforge')), [alpha]);
});

test('15. a registered path that is gone is a warning naming the project, and the rest is scanned', (t) => {
  const s = sandbox(t);
  const beta = s.project('beta');
  const gone = path.join(s.base, 'gone');
  s.register({ alpha: gone, beta });
  assert.deepStrictEqual(s.siblings(s.self), [beta]);
  assert.deepStrictEqual(s.json(s.self, 'org-awareness', 'scan-siblings', '18').warnings, [`registered project not found: alpha (${gone})`]);
});

test('16. the library path is the config key, then a registered project of that name, then the old default', (t) => {
  const s = sandbox(t);
  const libraryPath = () => s.json(s.self, 'org-awareness', 'scan-libs', '18').path;
  assert.strictEqual(libraryPath(), path.join(s.home, DEFAULT_EDEN_LIBS_PATH.slice(2)));
  const library = s.project('library');
  s.register({ [path.basename(DEFAULT_EDEN_LIBS_PATH)]: library });
  assert.strictEqual(libraryPath(), library);
  assert.strictEqual(s.json(s.self, 'org-awareness', 'considerations', '18').libs.path, library);
  s.configure(s.self, { eden_libs_path: '/p/configured' });
  assert.strictEqual(libraryPath(), '/p/configured');
});

test('17. an unreadable registry is a warning, and the configured paths are still used', (t) => {
  const s = sandbox(t);
  const alpha = s.project('alpha');
  const file = path.join(s.home, '.claude', 'aoforge', 'projects.json');
  s.write(file, '{oops');
  s.configure(s.self, { sibling_repos: [alpha] });
  assert.deepStrictEqual(s.siblings(s.self), [alpha]);
  const all = s.json(s.self, 'org-awareness', 'considerations', '18');
  for (const [what, warnings] of [
    ['sibling-trd-scan', s.json(s.self, 'planning', 'sibling-trd-scan', '18').warnings],
    ['scan-siblings', s.json(s.self, 'org-awareness', 'scan-siblings', '18').warnings],
    ['scan-libs', s.json(s.self, 'org-awareness', 'scan-libs', '18').warnings],
    ['considerations siblings', all.siblings.warnings],
    ['considerations libs', all.libs.warnings],
  ]) {
    assert.ok(warnings.some((w) => w.includes(file) && /not valid JSON/.test(w)), `${what}: ${JSON.stringify(warnings)}`);
  }
});
