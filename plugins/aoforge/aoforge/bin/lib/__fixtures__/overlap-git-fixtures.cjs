'use strict';

/**
 * A temp git world for the overlap check's local reader (TRD 99-02). FOR TESTS ONLY.
 *
 * no_llm_test_data: literal, hand-written content. Temp dirs only (multi-repo-fixtures' tempBase and fake home), no
 * network: the origin is a bare repository on disk. The fixture writes its own repositories freely; the code under test
 * must never write to them, which is why the index files are left stat-dirty (see touchTracked).
 *
 *   world() -> { base, home, state, env, origin, main, wt: {a, b, orphan}, cwdOf, expect }
 *
 *   origin.git            bare, main pushed, origin/HEAD -> main
 *   alpha/                main checkout: internal/billing/sub.go, internal/dashboard/tile.go, web/app.js
 *   wt-a/                 beside alpha, feat/a-billing: sub.go changed and committed (not pushed), web/app.js edited
 *   alpha/.claude/worktrees/b   fix/193-dashboard: untracked internal/dashboard/new.go, staged rename tile.go -> tiles.go
 *   wt-orphan/            chore/x, clean, no commits ahead
 *   origin feat/pushed-only     adds migrations/0002_add.sql, committed a day before FIXED_NOW
 *   origin feat/stale           committed 60 days before FIXED_NOW
 *   state/sessions/<uuid>.json  name files for a5 (inside wt-a), b7 (wt-b) and c1 (the main checkout)
 *
 *   stackWorld() -> { base, home, env, origin, main, wt: {parked, lower, upper, sibling}, heads }
 *
 *   A second world for stacked work (quick 66), with no session files:
 *   alpha/                main checkout on main, clean, one commit past the one wt-parked sits on
 *   wt-parked/            parked/old at that OLDER main commit, web/app.js edited and not committed
 *   wt-lower/             feat/lower from main: internal/billing/sub.go committed
 *   wt-upper/             feat/upper from feat/lower: web/app.js committed
 *   wt-sibling/           feat/sibling from feat/lower: internal/billing/sub.go changed again
 *   origin feat/twin      feat/upper's commit pushed under a second name, no worktree
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const mr = require('./multi-repo-fixtures.cjs');
const ufx = require('./upgrade-fixtures.cjs');

const FIXED_NOW = '2026-12-30T00:00:00Z';
const DAY = 86400000;

/** The three sessions, in order A, B, C. pids are fake: owners.cjs's pid seam decides which are alive. */
const SESSIONS = Object.freeze({
  A: Object.freeze({ sessionId: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'a5', pid: 40101 }),
  B: Object.freeze({ sessionId: 'bbbbbbbb-2222-4222-8222-222222222222', name: 'b7', pid: 40102 }),
  C: Object.freeze({ sessionId: 'cccccccc-3333-4333-8333-333333333333', name: 'c1', pid: 40103 }),
});

const iso = (ms) => new Date(ms).toISOString();

/** git with a fixed commit date (author and committer). */
function gitAt(dir, whenMs, ...args) {
  const env = { ...ufx.gitEnv(mr.home()), GIT_AUTHOR_DATE: iso(whenMs), GIT_COMMITTER_DATE: iso(whenMs) };
  return execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function identity(dir) {
  mr.git(dir, 'config', 'user.name', 'AOForge Fixture');
  mr.git(dir, 'config', 'user.email', 'fixture@aoforge.invalid');
  mr.git(dir, 'config', 'commit.gpgsign', 'false');
}

/**
 * Sets every tracked file's mtime away from what the index recorded, so a `git status` that refreshes its stat cache
 * would rewrite the index (a reader without --no-optional-locks would then fail the no-write test).
 */
function touchTracked(dir) {
  const files = mr.git(dir, 'ls-files').split('\n').filter(Boolean);
  const when = new Date(Date.parse(FIXED_NOW) - 5 * DAY);
  for (const rel of files) {
    const abs = path.join(dir, rel);
    if (fs.existsSync(abs)) fs.utimesSync(abs, when, when);
  }
}

/** The index file of a checkout (a linked worktree's lives under the common dir). */
function indexFile(dir) {
  return path.resolve(dir, mr.git(dir, 'rev-parse', '--git-path', 'index'));
}

function nameFile(state, s, cwd, setAtMs) {
  const dir = path.join(state, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    v: 1, session_id: s.sessionId, name: s.name, source: 'set', provisional: false, cwd,
    host: 'fixture-host', pid: s.pid, socket: null, surfaces: { wave: null, node_session: null }, set_at: iso(setAtMs),
  };
  fs.writeFileSync(path.join(dir, `${s.sessionId}.json`), JSON.stringify(record, null, 2) + '\n');
}

function world() {
  const base = mr.tempBase();
  const home = mr.home();
  const now = Date.parse(FIXED_NOW);

  const origin = path.join(base, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: ufx.gitEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });

  const main = mr.repoAt(path.join(base, 'alpha'), {
    'internal/billing/sub.go': 'package billing\n\nfunc Cancel(s *Sub) { s.State = "x" }\n',
    'internal/dashboard/tile.go': 'package dashboard\n\nfunc Tile() string { return "subs" }\n',
    'web/app.js': "export const app = 'alpha';\n",
  });
  mr.git(main, 'remote', 'add', 'origin', origin);
  mr.git(main, 'push', '-q', 'origin', 'main');
  mr.git(main, 'remote', 'set-head', 'origin', 'main');

  // wt-a, beside the repo: a commit on the branch, and an unstaged edit.
  const a = path.join(base, 'wt-a');
  mr.git(main, 'worktree', 'add', '-q', '-b', 'feat/a-billing', a);
  mr.write(a, 'internal/billing/sub.go', 'package billing\n\nfunc Cancel(s *Sub) { s.Status = StatusCanceled }\n');
  mr.git(a, 'commit', '-q', '-am', 'billing: cancel sets the status');
  mr.write(a, 'web/app.js', "export const app = 'alpha, edited';\n");

  // wt-b, inside .claude/worktrees: a staged rename and an untracked file.
  fs.appendFileSync(path.join(main, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  const b = path.join(main, '.claude', 'worktrees', 'b');
  mr.git(main, 'worktree', 'add', '-q', '-b', 'fix/193-dashboard', b);
  mr.git(b, 'mv', 'internal/dashboard/tile.go', 'internal/dashboard/tiles.go');
  mr.write(b, 'internal/dashboard/new.go', 'package dashboard\n');

  // wt-orphan: clean, nothing ahead.
  const orphan = path.join(base, 'wt-orphan');
  mr.git(main, 'worktree', 'add', '-q', '-b', 'chore/x', orphan);

  // Pushed branches, from a clone of the origin, then fetched into alpha.
  const pusher = path.join(base, 'pusher');
  execFileSync('git', ['clone', '-q', origin, pusher], { env: ufx.gitEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
  identity(pusher);
  mr.git(pusher, 'checkout', '-q', '-b', 'feat/pushed-only');
  mr.write(pusher, 'migrations/0002_add.sql', 'CREATE TABLE notes (id bigint);\n');
  mr.git(pusher, 'add', '-A');
  gitAt(pusher, now - DAY, 'commit', '-q', '-m', 'add the notes table');
  mr.git(pusher, 'push', '-q', 'origin', 'feat/pushed-only');
  mr.git(pusher, 'checkout', '-q', 'main');
  mr.git(pusher, 'checkout', '-q', '-b', 'feat/stale');
  mr.write(pusher, 'web/old.js', 'export const old = 1;\n');
  mr.git(pusher, 'add', '-A');
  gitAt(pusher, now - 60 * DAY, 'commit', '-q', '-m', 'an old idea');
  mr.git(pusher, 'push', '-q', 'origin', 'feat/stale');
  mr.git(main, 'fetch', '-q', 'origin');

  // Real paths (macOS /var is /private/var).
  const wt = { a: fs.realpathSync(a), b: fs.realpathSync(b), orphan: fs.realpathSync(orphan) };

  // Stat-dirty tracked files, then index mtimes in a known order: wt-a newest, then wt-b, wt-orphan, main.
  for (const dir of [main, wt.a, wt.b, wt.orphan]) touchTracked(dir);
  [[wt.a, 1], [wt.b, 2], [wt.orphan, 3], [main, 4]].forEach(([dir, hours]) => {
    const t = new Date(now - hours * 3600000);
    fs.utimesSync(indexFile(dir), t, t);
  });

  const state = path.join(base, 'state');
  const cwdOf = { a5: path.join(wt.a, 'internal'), b7: wt.b, c1: main };
  nameFile(state, SESSIONS.A, cwdOf.a5, now - 3 * 3600000);
  nameFile(state, SESSIONS.B, cwdOf.b7, now - 2 * 3600000);
  nameFile(state, SESSIONS.C, cwdOf.c1, now - 1 * 3600000);

  const env = { ...ufx.gitEnv(home), HOME: home, AOFORGE_WORK_LEDGER_DIR: state };
  const expect = {
    'feat/a-billing': { kind: 'worktree', root: wt.a, unit: true, paths: ['internal/billing/sub.go', 'web/app.js'] },
    'fix/193-dashboard': {
      kind: 'worktree', root: wt.b, unit: true,
      paths: ['internal/dashboard/new.go', 'internal/dashboard/tile.go', 'internal/dashboard/tiles.go'],
    },
    'chore/x': { kind: 'worktree', root: wt.orphan, unit: false, paths: [] },
    'feat/pushed-only': { kind: 'branch', unit: true, paths: ['migrations/0002_add.sql'] },
    'feat/stale': { kind: 'branch', unit: false, paths: ['web/old.js'] },
  };
  return { base, home, state, env, origin, main, wt, cwdOf, expect };
}

/** A runner (the local reader's seam shape: (argv, options) -> result) that logs every argv, then calls `real`. */
function recordingRunner(real) {
  const log = [];
  const runner = (argv, options) => {
    log.push(argv.slice());
    return real(argv, options);
  };
  runner.log = log;
  return runner;
}

function stackWorld() {
  const base = mr.tempBase();
  const home = mr.home();
  const now = Date.parse(FIXED_NOW);

  const origin = path.join(base, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: ufx.gitEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });

  const main = mr.repoAt(path.join(base, 'alpha'), {
    'internal/billing/sub.go': 'package billing\n\nfunc Cancel(s *Sub) { s.State = "x" }\n',
    'web/app.js': "export const app = 'alpha';\n",
  });
  mr.git(main, 'remote', 'add', 'origin', origin);
  mr.git(main, 'push', '-q', 'origin', 'main');
  mr.git(main, 'remote', 'set-head', 'origin', 'main');

  const add = (dir, branch, from) => {
    const at = path.join(base, dir);
    mr.git(main, 'worktree', 'add', '-q', '-b', branch, at, from);
    return fs.realpathSync(at);
  };
  const commit = (dir, rel, content, message) => {
    mr.write(dir, rel, content);
    mr.git(dir, 'add', '-A');
    gitAt(dir, now - DAY, 'commit', '-q', '-m', message);
  };

  // parked/old is branched before main moves on, and its only change is never committed.
  const parked = add('wt-parked', 'parked/old', 'main');
  commit(main, 'README.md', '# alpha\n', 'add a readme');
  mr.git(main, 'push', '-q', 'origin', 'main');
  mr.write(parked, 'web/app.js', "export const app = 'alpha, parked';\n");

  const lower = add('wt-lower', 'feat/lower', 'main');
  commit(lower, 'internal/billing/sub.go', 'package billing\n\nfunc Cancel(s *Sub) { s.Status = StatusCanceled }\n', 'billing: set the status');
  const upper = add('wt-upper', 'feat/upper', 'feat/lower');
  commit(upper, 'web/app.js', "export const app = 'alpha, upper';\n", 'web: show the status');
  const sibling = add('wt-sibling', 'feat/sibling', 'feat/lower');
  commit(sibling, 'internal/billing/sub.go', 'package billing\n\nfunc Cancel(s *Sub) { s.Status = StatusEnded }\n', 'billing: end instead');

  mr.git(main, 'push', '-q', 'origin', 'feat/upper:feat/twin');
  mr.git(main, 'fetch', '-q', 'origin');

  const state = path.join(base, 'state');
  const env = { ...ufx.gitEnv(home), HOME: home, AOFORGE_WORK_LEDGER_DIR: state };
  const wt = { parked, lower, upper, sibling };
  const heads = Object.fromEntries(Object.entries(wt).map(([name, dir]) => [name, mr.head(dir)]));
  return { base, home, env, origin, main, wt, heads };
}

module.exports = { world, stackWorld, FIXED_NOW, SESSIONS, recordingRunner, indexFile, cleanup: mr.cleanup };
