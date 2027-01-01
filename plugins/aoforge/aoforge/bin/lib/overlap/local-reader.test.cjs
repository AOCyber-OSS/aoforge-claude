'use strict';

// local-reader.test.cjs (TRD 99-02) — every known repo's worktrees and pushed branches, read only and bounded.
//
// Test list (in this order):
//   1. discoverRepos: this checkout's main checkout first, then registry projects, then configured paths; a linked
//      worktree as cwd resolves to its main checkout; duplicates by real path dropped; a non-repo path is a warning;
//      slug from https and scp-style GitHub URLs, null with no origin.
//   2. worktrees: main and linked worktrees listed (roots); a worktree whose directory is gone is skipped with a reason.
//   3. a worktree unit holds committed-on-branch, staged, unstaged and untracked files with their status and state; a
//      rename holds both paths.
//   4. a clean worktree with no commits ahead gives no unit.
//   5. pushed branches: recent remote branches with their files vs the base; origin/HEAD and the base excluded;
//      feat/stale skipped as older than maxAgeDays and counted.
//   6. bounds: maxWorktrees and maxBranches skip with reason `limit`; a timeout on one worktree skips it (`timeout`)
//      and reads the others; an exceeded budget skips the rest (`budget`).
//   7. lines: with wantLines, added and removed lines per path; past maxDiffBytes the unit has lines_truncated.
//   8. refs_as_of is the FETCH_HEAD mtime; no runner call is a fetch.
//   9. wrong-owner no-write: after readLocal over the whole world no index byte and no file mtime changed in any
//      worktree or .git, and the runner log holds only whitelisted subcommands; a fetch is refused with no spawn.
//  10. (quick 66) ancestry: one `rev-list --parents <heads> --not <base>` per repo gives which head contains which;
//      a head on the base has no entry; bases names each repo's base; one unit needs no call; a failure or a timeout
//      is a warning and no ancestry, with every unit still read.
//  11. (quick 66) dirty_files: a worktree unit's uncommitted paths, sorted, both ends of a rename, [] when clean; a
//      wholly untracked directory is listed file by file (one `ls-files`), or as the directory, with a warning, when
//      that fails. Branch units carry [].

const { describe, test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const gx = require('../__fixtures__/overlap-git-fixtures.cjs');
const mr = require('../__fixtures__/multi-repo-fixtures.cjs');
const lr = require('./local-reader.cjs');

const NOW = Date.parse(gx.FIXED_NOW);

/** The real runner, as the seam sees it: (argv, options) -> {status, stdout, stderr, error}. */
function realRunner(argv, options) {
  const r = spawnSync('git', argv, options);
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? { code: r.error.code, message: r.error.message } : null };
}

/** The git subcommand of a logged argv (after -C <dir>, -c <k=v> and --no-optional-locks). */
function subcommandOf(argv) {
  let i = 0;
  while (i < argv.length) {
    if (argv[i] === '-C' || argv[i] === '-c') i += 2;
    else if (argv[i].startsWith('--')) i += 1;
    else break;
  }
  return argv.slice(i, i + 2);
}

let w;
before(() => {
  w = gx.world();
});
after(() => gx.cleanup());
afterEach(() => lr._setGitRunner(null));

const alphaRepo = () => ({ root: w.main, name: 'alpha', slug: null });
const read = (o = {}) => lr.readLocal({ repos: [alphaRepo()], env: w.env, home: w.home, now: NOW, ...o });
const unitOf = (r, branch) => r.units.find((u) => u.branch === branch);

describe('1. discoverRepos', () => {
  test('main checkout first, then registry, then configured; linked worktree cwd; duplicates; non-repo; slugs', () => {
    const base = mr.tempBase();
    const beta = mr.repoAt(path.join(base, 'beta'), { 'b.txt': 'b\n' });
    mr.git(beta, 'remote', 'add', 'origin', 'https://github.com/AOCyberAI/beta.git');
    const gamma = mr.repoAt(path.join(base, 'gamma'), { 'g.txt': 'g\n' });
    mr.git(gamma, 'remote', 'add', 'origin', 'git@github.com:o/gamma.git');
    const plain = path.join(base, 'not-a-repo');
    fs.mkdirSync(plain);
    const registry = path.join(base, 'projects.json');
    fs.writeFileSync(registry, JSON.stringify({ version: 1, projects: { beta: { path: beta }, again: { path: w.wt.b }, plain: { path: plain } } }));
    const env = { ...w.env, AOFORGE_PROJECTS_FILE: registry };
    const r = lr.discoverRepos({ cwd: w.wt.a, home: w.home, env, configPaths: [gamma, w.main] });
    assert.deepEqual(r.repos, [
      { root: w.main, name: 'alpha', slug: null },
      { root: beta, name: 'beta', slug: 'AOCyberAI/beta' },
      { root: gamma, name: 'gamma', slug: 'o/gamma' },
    ]);
    assert.ok(r.warnings.some((x) => x.includes(plain) && /not a git repo/.test(x)), r.warnings.join('\n'));
  });
});

describe('2-4. worktrees', () => {
  test('2. every worktree root is listed, clean ones too', () => {
    const r = read();
    assert.deepEqual([...r.roots].sort(), [w.main, w.wt.a, w.wt.b, w.wt.orphan].sort());
  });

  test('2. a worktree whose directory is gone is skipped with a reason', () => {
    const gone = path.join(w.base, 'wt-gone');
    mr.git(w.main, 'worktree', 'add', '-q', '-b', 'feat/gone', gone);
    fs.rmSync(gone, { recursive: true, force: true });
    try {
      const r = read();
      const s = r.skipped.find((x) => x.what === gone || x.what.endsWith('wt-gone'));
      assert.ok(s, JSON.stringify(r.skipped));
      assert.match(s.reason, /missing|prunable/);
      assert.ok(!r.units.some((u) => u.branch === 'feat/gone'));
    } finally {
      mr.git(w.main, 'worktree', 'prune');
    }
  });

  test('3. wt-a: committed and unstaged files with status and state', () => {
    const u = unitOf(read(), 'feat/a-billing');
    assert.ok(u);
    assert.equal(u.kind, 'worktree');
    assert.equal(u.repo, 'local:alpha');
    assert.equal(u.repo_root, w.main);
    assert.equal(u.root, w.wt.a);
    assert.equal(u.base, 'origin/main');
    assert.match(u.head, /^[0-9a-f]{40}$/);
    assert.equal(u.dirty, true);
    assert.deepEqual(u.files, [
      { path: 'internal/billing/sub.go', status: 'M', state: 'committed' },
      { path: 'web/app.js', status: 'M', state: 'unstaged' },
    ]);
    assert.equal(u.updated_at, new Date(NOW - 3600000).toISOString());
  });

  test('3. wt-b: a staged rename holds both paths, and an untracked file', () => {
    const u = unitOf(read(), 'fix/193-dashboard');
    assert.deepEqual(u.files, [
      { path: 'internal/dashboard/new.go', status: '?', state: 'untracked' },
      { path: 'internal/dashboard/tiles.go', status: 'R', state: 'staged', old_path: 'internal/dashboard/tile.go' },
    ]);
  });

  test('4. a clean worktree with no commits ahead gives no unit, and neither does the main checkout', () => {
    const r = read();
    assert.equal(unitOf(r, 'chore/x'), undefined);
    assert.equal(unitOf(r, 'main'), undefined);
  });
});

describe('5. pushed branches', () => {
  test('recent remote branches with their files; HEAD, the base and stale branches excluded', () => {
    const r = read();
    const pushed = r.units.filter((u) => u.kind === 'branch');
    assert.deepEqual(pushed.map((u) => u.branch), ['feat/pushed-only']);
    const u = pushed[0];
    assert.equal(u.root, null);
    assert.equal(u.base, 'origin/main');
    assert.equal(u.dirty, false);
    assert.deepEqual(u.files, [{ path: 'migrations/0002_add.sql', status: 'A', state: 'committed' }]);
    assert.equal(u.updated_at, new Date(NOW - 86400000).toISOString());
    assert.ok(r.skipped.some((s) => s.what === 'origin/feat/stale' && s.reason === 'age'), JSON.stringify(r.skipped));
  });
});

describe('6. bounds', () => {
  test('maxWorktrees and maxBranches skip with reason limit, newest kept', () => {
    const r = read({ limits: { maxWorktrees: 1, maxBranches: 0 } });
    assert.deepEqual(r.units.map((u) => u.branch), ['feat/a-billing']);
    const limited = r.skipped.filter((s) => s.reason === 'limit').map((s) => s.what);
    assert.ok(limited.includes(w.wt.b) && limited.includes(w.wt.orphan) && limited.includes(w.main), JSON.stringify(limited));
    assert.ok(limited.includes('origin/feat/pushed-only'));
  });

  test('a timeout on one worktree skips it and the others are read', () => {
    lr._setGitRunner((argv, options) => {
      if (argv[1] === w.wt.a) return { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'timed out' } };
      return realRunner(argv, options);
    });
    const r = read();
    assert.equal(unitOf(r, 'feat/a-billing'), undefined);
    assert.ok(unitOf(r, 'fix/193-dashboard'));
    assert.ok(r.skipped.some((s) => s.what === w.wt.a && s.reason === 'timeout'), JSON.stringify(r.skipped));
  });

  test('an exceeded budget skips the rest', () => {
    const r = read({ limits: { budgetMs: 0 } });
    assert.deepEqual(r.units, []);
    assert.ok(r.skipped.some((s) => s.reason === 'budget'), JSON.stringify(r.skipped));
  });

  test('a budget spent part way keeps what was read and spawns nothing after it', () => {
    let t = 0;
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    // Every clock read advances 100 ms: the repo and the newest worktree fit in 1500 ms, the rest do not.
    const r = read({ limits: { budgetMs: 1500 }, clock: () => (t += 100) });
    assert.ok(unitOf(r, 'feat/a-billing'), JSON.stringify(r.skipped));
    assert.ok(r.skipped.some((s) => s.reason === 'budget'), JSON.stringify(r.skipped));
    assert.ok(!r.skipped.some((s) => s.reason === 'timeout'), 'an exhausted budget is not a timeout');
    assert.ok(r.skipped.every((s) => typeof s.repo === 'string' && typeof s.what === 'string'));
    assert.ok(runner.log.length < 12, `${runner.log.length} calls`);
  });
});

describe('7. lines', () => {
  test('wantLines gives added and removed lines per path', () => {
    const r = read({ wantLines: (u) => u.branch === 'feat/a-billing' });
    const u = unitOf(r, 'feat/a-billing');
    const sub = u.lines.find((l) => l.path === 'internal/billing/sub.go');
    assert.deepEqual(sub.added, ['func Cancel(s *Sub) { s.Status = StatusCanceled }']);
    assert.deepEqual(sub.removed, ['func Cancel(s *Sub) { s.State = "x" }']);
    assert.ok(u.lines.some((l) => l.path === 'web/app.js'));
    assert.equal(u.lines_truncated, false);
    assert.equal(unitOf(r, 'fix/193-dashboard').lines, undefined);
  });

  test('past maxDiffBytes the unit has lines_truncated', () => {
    const r = read({ wantLines: () => true, limits: { maxDiffBytes: 40 } });
    assert.equal(unitOf(r, 'feat/a-billing').lines_truncated, true);
  });
});

describe('8. refs_as_of', () => {
  test('is the FETCH_HEAD mtime, and nothing fetches', () => {
    const when = new Date(NOW - 7200000);
    fs.utimesSync(path.join(w.main, '.git', 'FETCH_HEAD'), when, when);
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    const r = read();
    assert.deepEqual(r.refs_as_of, { 'local:alpha': when.toISOString() });
    assert.ok(runner.log.length > 0);
    assert.ok(!runner.log.some((argv) => argv.includes('fetch') || argv.includes('pull')));
  });
});

describe('10. ancestry', () => {
  const stackRead = (s, o = {}) => lr.readLocal({ repos: [{ root: s.main, name: 'alpha', slug: null }], env: s.env, home: s.home, now: NOW, ...o });
  const revLists = (log) => log.filter((argv) => subcommandOf(argv)[0] === 'rev-list');

  test('one rev-list per repo, over the heads and excluding the base', () => {
    const s = gx.stackWorld();
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    const r = stackRead(s);
    assert.deepEqual(r.units.map((u) => u.branch).sort(), ['feat/lower', 'feat/sibling', 'feat/twin', 'feat/upper', 'parked/old']);
    const calls = revLists(runner.log);
    assert.equal(calls.length, 1, calls.join('\n'));
    const args = calls[0].slice(calls[0].indexOf('rev-list'));
    assert.equal(args[1], '--parents');
    assert.deepEqual(args.slice(-2), ['--not', 'origin/main']);
    assert.deepEqual(args.slice(2, -2).sort(), [...new Set(Object.values(s.heads))].sort(), 'each head once');
    assert.deepEqual(r.bases, { 'local:alpha': 'origin/main' });
    const { lower, upper, sibling, parked } = s.heads;
    assert.deepEqual(r.ancestry, {
      'local:alpha': { [lower]: [lower], [upper]: [lower, upper].sort(), [sibling]: [lower, sibling].sort() },
    });
    assert.equal(r.ancestry['local:alpha'][parked], undefined, 'reachable from main: no entry');
    assert.deepEqual(r.warnings, []);
  });

  test('a single unit needs no rev-list', () => {
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    const r = read({ limits: { maxWorktrees: 1, maxBranches: 0 } });
    assert.equal(r.units.length, 1);
    assert.deepEqual(revLists(runner.log), []);
    assert.deepEqual(r.ancestry, {});
  });

  test('a failure or a timeout is a warning and no ancestry; the units are still read', () => {
    const s = gx.stackWorld();
    const cases = [
      [{ status: 128, stdout: '', stderr: 'fatal: bad object', error: null }, 'fatal: bad object'],
      [{ status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'timed out' } }, 'timeout'],
    ];
    for (const [answer, why] of cases) {
      lr._setGitRunner((argv, options) => (argv.includes('rev-list') ? answer : realRunner(argv, options)));
      const r = stackRead(s);
      assert.deepEqual(r.ancestry, {}, why);
      assert.equal(r.units.length, 5, why);
      assert.deepEqual(r.warnings, [`local:alpha: commit ancestry not read (${why}); stacks come from PR base branches only`]);
    }
  });
});

describe('11. uncommitted files', () => {
  const stackRead = (s) => lr.readLocal({ repos: [{ root: s.main, name: 'alpha', slug: null }], env: s.env, home: s.home, now: NOW });

  test('unstaged, staged (both ends of a rename) and untracked paths; branch units have none', () => {
    const r = read();
    assert.deepEqual(unitOf(r, 'feat/a-billing').dirty_files, ['web/app.js'], 'the committed file is not uncommitted');
    assert.deepEqual(unitOf(r, 'fix/193-dashboard').dirty_files,
      ['internal/dashboard/new.go', 'internal/dashboard/tile.go', 'internal/dashboard/tiles.go']);
    const branches = r.units.filter((u) => u.kind === 'branch');
    assert.ok(branches.length > 0);
    for (const u of branches) assert.deepEqual(u.dirty_files, [], u.branch);
  });

  test('a clean worktree has [], and a new directory is listed file by file, or as itself when that fails', () => {
    const s = gx.stackWorld();
    assert.deepEqual(unitOf(stackRead(s), 'feat/lower').dirty_files, []);
    assert.deepEqual(unitOf(stackRead(s), 'parked/old').dirty_files, ['web/app.js']);

    mr.write(s.wt.lower, 'notes/a.md', 'a\n');
    mr.write(s.wt.lower, 'notes/deep/[id].md', 'b\n');
    const listed = unitOf(stackRead(s), 'feat/lower');
    assert.deepEqual(listed.dirty_files, ['notes/a.md', 'notes/deep/[id].md']);
    assert.ok(listed.files.some((f) => f.path === 'notes/'), 'files is as before');

    lr._setGitRunner((argv, options) => (argv.includes('ls-files') ? { status: 128, stdout: '', stderr: 'fatal: no', error: null } : realRunner(argv, options)));
    const failed = stackRead(s);
    assert.deepEqual(unitOf(failed, 'feat/lower').dirty_files, ['notes/']);
    assert.ok(failed.warnings.some((w) => /^local:alpha .*wt-lower: untracked directories not listed \(exit 128\)/.test(w)), failed.warnings.join('\n'));
  });
});

describe('9. wrong-owner no-write', () => {
  /** Every file's mtime and size under `dir`, and every index file's bytes. No git. */
  function snapshot(dirs) {
    const out = {};
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else {
          const st = fs.statSync(p);
          out[p] = `${st.mtimeMs}:${st.size}`;
          if (e.name === 'index') out[p] += ':' + crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
        }
      }
    };
    for (const d of dirs) walk(d);
    return out;
  }

  test('wrong-owner: readLocal changes no index byte and no mtime in any worktree or .git; only whitelisted commands', () => {
    const dirs = [w.main, w.wt.a, w.wt.b, w.wt.orphan];
    const before = snapshot(dirs);
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    read({ wantLines: () => true });
    assert.deepEqual(snapshot(dirs), before);
    // diff-index (plumbing) reads the working tree for lines: porcelain `git diff` against it rewrites the index.
    const allowed = ['rev-parse', 'remote get-url', 'worktree list', 'symbolic-ref', 'status', 'diff', 'diff-index', 'for-each-ref', 'merge-base', 'rev-list', 'ls-files'];
    for (const argv of runner.log) {
      const [a, b] = subcommandOf(argv);
      assert.ok(allowed.includes(a) || allowed.includes(`${a} ${b}`), argv.join(' '));
      assert.ok(argv.includes('--no-optional-locks'), argv.join(' '));
      assert.ok(argv.includes('core.fsmonitor=false') && argv.includes('core.untrackedCache=false'), argv.join(' '));
    }
  });

  test('every porcelain git diff passes --no-ext-diff and --no-textconv, so no repo-configured program runs', () => {
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    read({ wantLines: () => true });
    const diffs = runner.log.filter((argv) => subcommandOf(argv)[0] === 'diff');
    assert.ok(diffs.length > 0, 'the read ran at least one git diff');
    for (const argv of diffs) {
      assert.ok(argv.includes('--no-ext-diff'), argv.join(' '));
      assert.ok(argv.includes('--no-textconv'), argv.join(' '));
    }
  });

  test('wrong-owner: the runner refuses a fetch, a write-form symbolic-ref and --output, spawning nothing', () => {
    const runner = gx.recordingRunner(realRunner);
    lr._setGitRunner(runner);
    for (const args of [['fetch', 'origin'], ['gc'], ['stash'], ['update-index', '--refresh'], ['worktree', 'prune'],
      ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/x'], ['diff', '--output=/tmp/x'],
      ['diff', '--name-status', 'HEAD'], ['diff', '--merge-base', 'origin/main']]) {
      const r = lr.runGit(w.main, args, { env: w.env });
      assert.equal(r.refused, true, args.join(' '));
      assert.equal(r.status, null);
    }
    assert.deepEqual(runner.log, []);
  });

  test('wrong-owner: the child env carries GIT_OPTIONAL_LOCKS=0', () => {
    let seen = null;
    lr._setGitRunner((argv, options) => {
      seen = options.env;
      return realRunner(argv, options);
    });
    lr.runGit(w.main, ['rev-parse', '--git-common-dir'], { env: w.env });
    assert.equal(seen.GIT_OPTIONAL_LOCKS, '0');
    assert.equal(seen.GIT_TERMINAL_PROMPT, '0');
  });
});
