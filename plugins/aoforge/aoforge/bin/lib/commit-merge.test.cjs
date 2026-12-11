'use strict';

/**
 * commit-merge.test.cjs — `aof-tools commit --merge`: finish an in-progress merge through aof-tools.
 *
 * WHY. `aof-tools commit` makes a pathspec (partial) commit, which git refuses while MERGE_HEAD exists (issue #100
 * finding 5), so the `merge_in_progress` refusal used to send every catch-up merge to `AOFORGE_ALLOW_RAW_COMMIT=1 git
 * commit --no-edit`, a bypass the standing rules forbid. `--merge` commits the WHOLE index while a merge is in
 * progress, and refuses whenever doing so could record a half-finished resolution.
 *
 * Test list (behaviour cases, written before any test code):
 *   M1  no merge in progress → exit 1, `reason: no_merge_in_progress`, HEAD unchanged
 *   M2  `--merge` with `--files` → usage error naming both flags, exit 1, nothing committed
 *   M3  `--merge` with `--amend` → usage error naming both flags, exit 1, nothing committed
 *   M4  a clean `git merge --no-ff --no-commit` then `--merge` with no message → a two-parent commit carrying git's
 *       MERGE_MSG ("Merge branch 'side'"), MERGE_HEAD gone
 *   M5  a conflicted merge, resolved and staged, then `--merge "<msg>"` → a two-parent commit with the resolution and
 *       exactly that message
 *   M6  an unresolved conflict → exit 1, `reason: unmerged_paths`, the conflicted path listed, MERGE_HEAD kept
 *   M7  a tracked file with unstaged changes during the merge → exit 1, `reason: unstaged_changes`, that path listed,
 *       the edit and MERGE_HEAD kept (untracked files do not count)
 *   M8  the Co-Authored-By trailer in the message lands on the merge commit, byte for byte
 *   M9  the plain `merge_in_progress` refusal names `aof-tools commit --merge` and `git merge --abort`, and no longer
 *       suggests AOFORGE_ALLOW_RAW_COMMIT
 *   M10 the documented flow passes gate-commits end to end: `git merge --no-ff --no-commit <branch>` and
 *       `node ~/.claude/aoforge/bin/aof-tools.cjs commit --merge` are not denied, while a raw `git commit` with no
 *       merge in progress still is
 *
 * Store mode (the gh gate and the `Refs #` trailer on a merge commit) is covered in misc-commit-gate.test.cjs (10a-10b).
 *
 * no_llm_test_data: every repo is a hand-built disposable `git init` under the OS temp dir (makeProject), two branches
 * diverging from one base commit. aof-tools runs as a child process with AOFORGE_ALLOW_RAW_COMMIT removed from its env.
 * Fixture git commands carry no escape: they are not run through the hook. Nothing touches this repository.
 */

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOLS_PATH = path.join(__dirname, '..', 'aof-tools.cjs');
// The one PreToolUse(Bash) registration: it runs gate-commits.js with the other Bash hooks and merges their decisions.
const HOOK_PATH = path.join(__dirname, '..', '..', '..', 'hooks', 'pre-bash.js');
const HAS_GIT = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const TRAILER = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

let tmpRoots = [];
afterEach(() => {
  for (const d of tmpRoots) fs.rmSync(d, { recursive: true, force: true });
  tmpRoots = [];
});

function cleanEnv() {
  const env = { ...process.env };
  delete env.AOFORGE_ALLOW_RAW_COMMIT;
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[k];
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_EDITOR = 'true';
  env.GIT_MERGE_AUTOEDIT = 'no';
  return env;
}

/** Run git in `dir`; returns { status, out, err } and never throws. */
function gitRun(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, env: cleanEnv(), encoding: 'utf-8' });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

/** Run git in `dir`, asserting success. */
function git(dir, ...args) {
  const r = gitRun(dir, ...args);
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.err}`);
  return r.out;
}

function run(argv, cwd) {
  const r = spawnSync(process.execPath, [TOOLS_PATH, ...argv], { cwd, env: cleanEnv(), encoding: 'utf-8' });
  const out = (r.stdout || '').trim();
  let json = null;
  try { json = JSON.parse(out); } catch { /* not JSON */ }
  return { status: r.status, out, err: (r.stderr || '').trim(), json };
}

function write(dir, rel, text) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

/**
 * An initialized AOForge project (ROADMAP.md present, so gate-commits treats it as one) on `main`, plus a `side`
 * branch. `main` and `side` are `{relPath: content}` maps, each committed on its own branch after the base commit.
 */
function makeProject({ main = {}, side = {} } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-commit-merge-')));
  tmpRoots.push(dir);
  git(dir, 'init', '-q', '.');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'config', 'user.email', 'test@test.com');
  git(dir, 'config', 'user.name', 'Test User');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.hooksPath', '/dev/null');
  write(dir, '.aoforge/config.json', '{"commit_docs":true}\n');
  write(dir, '.aoforge/ROADMAP.md', '# Roadmap\n');
  write(dir, 'src/a.js', 'base a\n');
  write(dir, 'src/b.js', 'base b\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'chore: init');
  git(dir, 'branch', 'side');
  if (Object.keys(side).length) {
    git(dir, 'checkout', '-q', 'side');
    for (const [rel, text] of Object.entries(side)) write(dir, rel, text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feat: side change');
    git(dir, 'checkout', '-q', 'main');
  }
  if (Object.keys(main).length) {
    for (const [rel, text] of Object.entries(main)) write(dir, rel, text);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'feat: main change');
  }
  return dir;
}

/** Start `git merge --no-ff --no-commit side`, which stops with MERGE_HEAD (clean or conflicted). */
function startMerge(dir) {
  gitRun(dir, 'merge', '--no-ff', '--no-commit', 'side');
  assert.ok(fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD')), 'fixture must leave a merge in progress');
}

const mergeInProgress = (dir) => fs.existsSync(path.join(dir, '.git', 'MERGE_HEAD'));
const head = (dir) => git(dir, 'rev-parse', 'HEAD');
const parents = (dir) => git(dir, 'log', '-1', '--format=%P').split(/\s+/).filter(Boolean);
const headMessage = (dir) => git(dir, 'log', '-1', '--format=%B');

describe('aof-tools commit --merge refusals', () => {
  test('M1. no merge in progress → no_merge_in_progress, exit 1, HEAD unchanged', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject();
    const before = head(dir);
    const r = run(['commit', '--merge'], dir);
    assert.equal(r.status, 1, `${r.out} ${r.err}`);
    assert.equal(r.json && r.json.reason, 'no_merge_in_progress', r.out);
    assert.equal(r.json.committed, false);
    assert.match(r.json.error, /no merge in progress/i);
    assert.equal(head(dir), before);
  });
});

describe('aof-tools commit --merge usage errors', () => {
  for (const [label, extra] of [['M2', ['--files', 'src/a.js']], ['M3', ['--amend']]]) {
    test(`${label}. --merge with ${extra[0]} → usage error naming both flags, nothing committed`, (t) => {
      if (!HAS_GIT) return t.skip('git not installed');
      const dir = makeProject({ side: { 'src/b.js': 'side b\n' } });
      startMerge(dir);
      const before = head(dir);
      const r = run(['commit', '--merge', 'Merge side', ...extra], dir);
      assert.equal(r.status, 1, `${r.out} ${r.err}`);
      assert.match(r.err, /--merge/);
      assert.match(r.err, new RegExp(extra[0]));
      assert.equal(head(dir), before, 'nothing was committed');
      assert.ok(mergeInProgress(dir), 'the merge is still in progress');
    });
  }
});

describe('aof-tools commit --merge refuses a half-finished resolution', () => {
  test('M6. an unresolved conflict → unmerged_paths naming the path, MERGE_HEAD kept', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/a.js': 'side a\n' } });
    startMerge(dir);
    const before = head(dir);
    const r = run(['commit', '--merge'], dir);
    assert.equal(r.status, 1, `${r.out} ${r.err}`);
    assert.equal(r.json && r.json.reason, 'unmerged_paths', r.out);
    assert.deepEqual(r.json.unmerged, ['src/a.js']);
    assert.match(r.json.error, /src\/a\.js/);
    assert.equal(head(dir), before);
    assert.ok(mergeInProgress(dir), 'the merge is still in progress');
  });

  test('M7. unstaged changes to a tracked file → unstaged_changes naming the path, edit and MERGE_HEAD kept', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/a.js': 'side a\n' } });
    startMerge(dir);
    write(dir, 'src/a.js', 'resolved a\n');
    git(dir, 'add', 'src/a.js');
    write(dir, 'src/a.js', 'resolved a, then edited again\n');
    write(dir, 'notes.txt', 'an untracked file does not count\n');
    const before = head(dir);
    const r = run(['commit', '--merge'], dir);
    assert.equal(r.status, 1, `${r.out} ${r.err}`);
    assert.equal(r.json && r.json.reason, 'unstaged_changes', r.out);
    assert.deepEqual(r.json.unstaged, ['src/a.js']);
    assert.match(r.json.error, /src\/a\.js/);
    assert.equal(head(dir), before);
    assert.ok(mergeInProgress(dir), 'the merge is still in progress');
    assert.equal(fs.readFileSync(path.join(dir, 'src/a.js'), 'utf-8'), 'resolved a, then edited again\n');
  });
});

describe('aof-tools commit --merge finishes the merge', () => {
  test('M4. a clean --no-commit merge, no message → a two-parent commit with git\'s MERGE_MSG', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/b.js': 'side b\n' } });
    const mainTip = head(dir);
    const sideTip = git(dir, 'rev-parse', 'side');
    startMerge(dir);
    const r = run(['commit', '--merge'], dir);
    assert.equal(r.status, 0, `${r.out} ${r.err}`);
    assert.equal(r.json.committed, true, r.out);
    assert.equal(r.json.reason, 'committed');
    assert.equal(r.json.merge, true);
    assert.ok(r.json.hash);
    assert.deepEqual(parents(dir), [mainTip, sideTip]);
    assert.equal(headMessage(dir), "Merge branch 'side'");
    assert.ok(!mergeInProgress(dir), 'MERGE_HEAD is gone');
    assert.equal(git(dir, 'show', 'HEAD:src/b.js'), 'side b');
    assert.equal(git(dir, 'status', '--porcelain'), '');
  });

  test('M5. a conflicted merge, resolved and staged, then --merge "<msg>" → the resolution and exactly that message', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/a.js': 'side a\n' } });
    const mainTip = head(dir);
    const sideTip = git(dir, 'rev-parse', 'side');
    startMerge(dir);
    write(dir, 'src/a.js', 'resolved a\n');
    git(dir, 'add', 'src/a.js');
    const r = run(['commit', '--merge', 'Merge side into main'], dir);
    assert.equal(r.status, 0, `${r.out} ${r.err}`);
    assert.equal(r.json.committed, true, r.out);
    assert.deepEqual(parents(dir), [mainTip, sideTip]);
    assert.equal(headMessage(dir), 'Merge side into main');
    assert.equal(git(dir, 'show', 'HEAD:src/a.js'), 'resolved a');
    assert.ok(!mergeInProgress(dir), 'MERGE_HEAD is gone');
  });

  test('M8. the Co-Authored-By trailer in the message lands on the merge commit', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/b.js': 'side b\n' } });
    startMerge(dir);
    const msg = `Merge branch 'side' into main\n\n${TRAILER}`;
    const r = run(['commit', '--merge', msg], dir);
    assert.equal(r.status, 0, `${r.out} ${r.err}`);
    assert.equal(headMessage(dir), msg);
    assert.equal(git(dir, 'log', '-1', '--format=%(trailers:key=Co-Authored-By,valueonly)'),
      'Claude Opus 5.5 <noreply@anthropic.com>');
    assert.equal(parents(dir).length, 2);
  });
});

describe('the merge_in_progress refusal points at --merge', () => {
  test('M9. names aof-tools commit --merge and git merge --abort, and not AOFORGE_ALLOW_RAW_COMMIT', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/a.js': 'side a\n' } });
    startMerge(dir);
    write(dir, 'src/a.js', 'resolved a\n');
    const r = run(['commit', 'Merge side', '--files', 'src/a.js'], dir);
    assert.equal(r.status, 1, `${r.out} ${r.err}`);
    assert.equal(r.json && r.json.reason, 'merge_in_progress', r.out);
    const text = r.json.error;
    assert.match(text, /aof-tools commit --merge/);
    assert.match(text, /git merge --abort/);
    assert.ok(text.indexOf('aof-tools commit --merge') < text.indexOf('git merge --abort'), '--merge is named first');
    assert.doesNotMatch(text, /AOFORGE_ALLOW_RAW_COMMIT/);
  });
});

/** Feed `command` to the PreToolUse(Bash) dispatcher as Claude Code would, cwd = `dir`, with a throwaway HOME. */
function hookDecision(command, dir) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'df-commit-merge-home-'));
  tmpRoots.push(home);
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    cwd: dir,
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir }),
    env: { ...cleanEnv(), HOME: home },
    encoding: 'utf-8',
  });
  assert.equal(r.status, 0, `hook exited ${r.status}: ${r.stderr}`);
  const out = (r.stdout || '').trim();
  if (!out) return { decision: 'none', reason: '' };
  const hso = JSON.parse(out).hookSpecificOutput || {};
  return { decision: hso.permissionDecision || 'none', reason: hso.permissionDecisionReason || '' };
}

describe('the documented catch-up flow passes the Bash hooks', () => {
  test('M10. git merge --no-ff --no-commit, then aof-tools commit --merge: neither denied; a raw git commit still is', (t) => {
    if (!HAS_GIT) return t.skip('git not installed');
    const dir = makeProject({ main: { 'src/a.js': 'main a\n' }, side: { 'src/b.js': 'side b\n' } });

    const raw = hookDecision('git commit -m "x"', dir);
    assert.equal(raw.decision, 'deny', 'a raw git commit with no merge in progress is still blocked');

    const mergeCmd = 'git merge --no-ff --no-commit side';
    assert.notEqual(hookDecision(mergeCmd, dir).decision, 'deny', mergeCmd);
    gitRun(dir, 'merge', '--no-ff', '--no-commit', 'side');
    assert.ok(mergeInProgress(dir), 'the merge stopped before committing');

    const finish = `node ~/.claude/aoforge/bin/aof-tools.cjs commit --merge "Merge side into main\n\n${TRAILER}"`;
    assert.notEqual(hookDecision(finish, dir).decision, 'deny', finish);
    const r = run(['commit', '--merge', `Merge side into main\n\n${TRAILER}`], dir);
    assert.equal(r.status, 0, `${r.out} ${r.err}`);
    assert.equal(parents(dir).length, 2);
    assert.ok(!mergeInProgress(dir));
  });
});

