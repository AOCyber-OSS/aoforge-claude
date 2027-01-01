'use strict';

/**
 * Tests for upgrade-project.js — the SessionStart hook that upgrades a behind AOForge project in
 * place (TRD 36-05, UPG-05).
 *
 * Every spawn runs with cwd = a disposable fixture project and HOME = a disposable fake home
 * (`gitEnv(fakeHome)`), and CLAUDE_PLUGIN_ROOT = this repo's plugin dir, which is only READ.
 * Nothing here touches the real ~/.claude or this repository. Git fixtures come from
 * `initGitFixture`, which disables signing on the FIXTURE repo only; the signing-failure case
 * re-enables it on its own fixture with a gpg program that always fails.
 */

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

const F = require('../aoforge/bin/lib/__fixtures__/upgrade-fixtures.cjs');

const HOOK = path.join(__dirname, 'upgrade-project.js');
const ROUTE = path.join(__dirname, 'route-results.js');
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const BUNDLED = JSON.parse(
  fs.readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf-8'),
).version;
const NOTICES_REL = '.aoforge/.aoforge-notices.json';
const SUBJECT = `chore(aoforge): upgrade project to v${BUNDLED}`;
const ESCAPES = ['AOFORGE_SKIP_UPGRADE', 'AOFORGE_SKIP_NOTICES', 'AOFORGE_SKIP_HANDOFF_RESULTS', 'AOFORGE_SKIP_TRANSCRIPT_EXPORT'];

const cleanup = [];
after(() => {
  for (const d of cleanup) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});

// ─── helpers ──────────────────────────────────────────────────────────────────

function hookEnv(home, extra = {}) {
  const env = { ...F.gitEnv(home), CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT };
  for (const k of ESCAPES) delete env[k];
  return { ...env, ...extra };
}

function runHook(cwd, home, extra) {
  const r = spawnSync(process.execPath, [HOOK], {
    cwd, env: hookEnv(home, extra), encoding: 'utf-8', input: '{}', timeout: 60000,
  });
  assert.equal(r.status, 0, `hook must exit 0 (stderr: ${r.stderr})`);
  assert.equal(r.stdout, '', 'SessionStart hook stdout must stay empty');
  return r;
}

function runRoute(cwd, home, extra) {
  return spawnSync(process.execPath, [ROUTE], {
    cwd, env: hookEnv(home, extra), encoding: 'utf-8', input: '{}', timeout: 30000,
  });
}

function git(root, home, ...args) {
  return execFileSync('git', ['-C', root, ...args], {
    env: F.gitEnv(home), encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commitCount(root, home) {
  return Number(git(root, home, 'rev-list', '--count', 'HEAD'));
}

function gitPath(root, home, name) {
  return path.resolve(root, git(root, home, 'rev-parse', '--git-path', name));
}

function readNotices(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, NOTICES_REL), 'utf-8')).notices;
  } catch {
    return [];
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pollUntil(fn, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v || Date.now() >= end) return v;
    sleep(200);
  }
}

function commitNotice(root) {
  return readNotices(root).find((n) => n.source === 'upgrade-commit');
}

function applyNotice(root) {
  return readNotices(root).find((n) => n.source === 'upgrade-project' && n.detail && n.detail.changed_files);
}

function skipNotice(root) {
  return readNotices(root).find((n) => n.source === 'upgrade-project' && n.level === 'warn' &&
    /not committed/.test(n.message));
}

function setup({ gitRepo = true, v1 = {} } = {}) {
  const home = F.makeFakeHome();
  const root = F.makeV1Project(v1);
  cleanup.push(home, root);
  if (gitRepo) F.initGitFixture(root, home);
  return { home, root };
}

function readConfig(root) {
  return JSON.parse(fs.readFileSync(path.join(root, '.aoforge', 'config.json'), 'utf-8'));
}

function assertMigrated(root) {
  const cfg = readConfig(root);
  assert.equal(cfg.aoforge && cfg.aoforge.version, BUNDLED, 'config.json stamped with the bundled version');
  assert.equal(typeof cfg.planning, 'object', 'config.json nested');
  const obj = path.join(root, '.aoforge', 'objectives');
  assert.ok(fs.existsSync(path.join(obj, '01-alpha', '01-01-TRD.md')), 'JOB renamed to TRD');
  assert.ok(!fs.existsSync(path.join(obj, '01-alpha', '01-01-JOB.md')), 'old JOB path gone');
  assert.ok(fs.existsSync(path.join(root, '.aoforge', 'state.json')), 'state.json seeded');
  assert.ok(fs.existsSync(path.join(obj, '02-beta', 'OBJECTIVE.md')), '02-beta OBJECTIVE.md backfilled');
  assert.match(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf-8'), /<!-- AOFORGE:START v=2 /);
}

function assertSkipped(root, home, before, pattern) {
  const n = skipNotice(root);
  assert.ok(n, `expected a warn "not committed" notice, got ${JSON.stringify(readNotices(root))}`);
  assert.match(n.message, pattern);
  assert.equal(commitCount(root, home), before, 'no new commit');
  assert.equal(commitNotice(root), undefined, 'no commit child ran');
  assertMigrated(root);
}

function lockPathFor(home, root) {
  const real = fs.realpathSync(root);
  const slug = path.basename(real).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const hash8 = crypto.createHash('sha1').update(real).digest('hex').slice(0, 8);
  return path.join(home, '.claude', 'aoforge', 'locks', `${slug}-${hash8}.lock`);
}

/** Run the hook on a clean git fixture and wait for the detached child to finish. */
function runAndWaitForCommit(root, home) {
  const before = commitCount(root, home);
  runHook(root, home);
  const done = pollUntil(() => commitNotice(root));
  assert.ok(done, 'the detached commit child wrote its notice within 20 s');
  return before;
}

// ─── cases ────────────────────────────────────────────────────────────────────

describe('upgrade-project: no-op paths', () => {
  test('1: outside an AOForge project → exit 0, empty stdout, nothing under the fake home', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-upgrade-plain-'));
    cleanup.push(home, dir);
    fs.writeFileSync(path.join(dir, 'README.md'), 'not aoforge\n');
    runHook(dir, home);
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'backups')));
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'locks')));
  });

  test('2: AOFORGE_SKIP_UPGRADE=1 in a behind project → nothing changes', () => {
    const { home, root } = setup();
    const snap = F.snapshot(root);
    runHook(root, home, { AOFORGE_SKIP_UPGRADE: '1' });
    assert.deepEqual(F.diffSnapshots(snap, F.snapshot(root)), []);
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'backups')));
  });

  test('3: fast path — stamped with the bundled version → nothing written, no commit, no notices', () => {
    const home = F.makeFakeHome();
    const root = F.makeStampedProject(BUNDLED);
    cleanup.push(home, root);
    F.initGitFixture(root, home);
    const snap = F.snapshot(root);
    const before = commitCount(root, home);
    runHook(root, home);
    assert.deepEqual(F.diffSnapshots(snap, F.snapshot(root)), []);
    assert.equal(commitCount(root, home), before);
    assert.ok(!fs.existsSync(path.join(root, NOTICES_REL)));
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'backups')));
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'locks')));
  });
});

describe('upgrade-project: apply + detached commit', () => {
  test('4 (DoD): one background commit of exactly changed_files', () => {
    const { home, root } = setup();
    const before = runAndWaitForCommit(root, home);
    assertMigrated(root);

    const done = commitNotice(root);
    assert.equal(done.level, 'info', `commit notice: ${done.message}`);
    assert.equal(commitCount(root, home), before + 1, 'exactly one new commit');
    assert.equal(git(root, home, 'log', '-1', '--format=%s'), SUBJECT);

    const changed = applyNotice(root).detail.changed_files;
    assert.ok(changed.length > 0);
    // --no-renames: a JOB→TRD rename is two changed_files entries (old + new path); rename
    // detection would fold them into one line.
    const committed = git(root, home, 'show', '--name-only', '--no-renames', '--format=', 'HEAD')
      .split('\n').filter(Boolean);
    assert.deepEqual([...committed].sort(), [...changed].sort());
    assert.equal(git(root, home, 'status', '--porcelain'), '', 'working tree clean after the commit');
  });

  test('5: an unrelated staged file stays staged and is not in the upgrade commit', () => {
    const { home, root } = setup();
    fs.writeFileSync(path.join(root, 'notes.txt'), 'my notes\n');
    git(root, home, 'add', 'notes.txt');
    runAndWaitForCommit(root, home);
    assert.equal(git(root, home, 'log', '-1', '--format=%s'), SUBJECT);
    const committed = git(root, home, 'show', '--name-only', '--format=', 'HEAD').split('\n');
    assert.ok(!committed.includes('notes.txt'), 'notes.txt not committed');
    assert.equal(git(root, home, 'diff', '--cached', '--name-only'), 'notes.txt', 'notes.txt still staged');
  });

  test('6: the backup lands under the fake home, not in the project', () => {
    const { home, root } = setup();
    runAndWaitForCommit(root, home);
    const backups = path.join(home, '.claude', 'aoforge', 'backups');
    assert.ok(fs.existsSync(backups) && fs.readdirSync(backups).length === 1, 'one backup slug dir');
    const n = applyNotice(root);
    const backup = String(n.detail.backup);
    assert.ok(backup.startsWith(home) || backup.startsWith(fs.realpathSync(home)), `backup path ${backup}`);
    assert.ok(!Object.keys(F.snapshot(root)).some((p) => p.includes('backups/')));
  });

  test('19: mirror independence — the fake home has no ~/.claude/aoforge/bin and the commit still lands', () => {
    const { home, root } = setup();
    const mirrorBin = path.join(home, '.claude', 'aoforge', 'bin');
    assert.ok(!fs.existsSync(mirrorBin));
    const before = runAndWaitForCommit(root, home);
    assert.equal(commitNotice(root).level, 'info');
    assert.equal(commitCount(root, home), before + 1);
    assert.ok(!fs.existsSync(mirrorBin), 'the hook never created or used a home mirror');
  });
});

describe('upgrade-project: skip rules (no commit, changes left applied)', () => {
  test('7 (DoD): rebase in progress → no commit after 5 s, applied, warn notice', () => {
    const { home, root } = setup();
    fs.mkdirSync(gitPath(root, home, 'rebase-merge'), { recursive: true });
    const before = commitCount(root, home);
    runHook(root, home);
    sleep(5000);
    assertSkipped(root, home, before, /rebase in progress/);
  });

  test('8 (DoD): route-results emits the skip notice exactly once', () => {
    const { home, root } = setup();
    fs.mkdirSync(gitPath(root, home, 'rebase-merge'), { recursive: true });
    runHook(root, home);
    const r1 = runRoute(root, home);
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(r1.stdout.length > 0, 'first prompt emits the notices');
    const ctx = JSON.parse(r1.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /AOForge notices/);
    assert.match(ctx, /rebase in progress/);
    const r2 = runRoute(root, home);
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(r2.stdout, '', 'second prompt emits nothing');
  });

  test('9: merge in progress (MERGE_HEAD) → no commit, notice names merge', () => {
    const { home, root } = setup();
    fs.writeFileSync(gitPath(root, home, 'MERGE_HEAD'), `${git(root, home, 'rev-parse', 'HEAD')}\n`);
    const before = commitCount(root, home);
    runHook(root, home);
    assertSkipped(root, home, before, /merge in progress/);
  });

  test('10: cherry-pick in progress (CHERRY_PICK_HEAD) → no commit', () => {
    const { home, root } = setup();
    fs.writeFileSync(gitPath(root, home, 'CHERRY_PICK_HEAD'), `${git(root, home, 'rev-parse', 'HEAD')}\n`);
    const before = commitCount(root, home);
    runHook(root, home);
    assertSkipped(root, home, before, /cherry-pick in progress/);
  });

  test('11: bisect in progress (BISECT_LOG) → no commit', () => {
    const { home, root } = setup();
    fs.writeFileSync(gitPath(root, home, 'BISECT_LOG'), 'git bisect start\n');
    const before = commitCount(root, home);
    runHook(root, home);
    assertSkipped(root, home, before, /bisect in progress/);
  });

  test('12: detached HEAD → no commit, notice names detached HEAD', () => {
    const { home, root } = setup();
    git(root, home, 'checkout', '-q', '--detach');
    const before = commitCount(root, home);
    runHook(root, home);
    assertSkipped(root, home, before, /detached HEAD/);
  });

  test('13: dirty-before — a changed file had uncommitted edits → applied, no commit, file named', () => {
    const { home, root } = setup();
    const cfgPath = path.join(root, '.aoforge', 'config.json');
    const cfg = readConfig(root);
    fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, research: true }, null, 2) + '\n');
    const before = commitCount(root, home);
    runHook(root, home);
    assertSkipped(root, home, before, /uncommitted edits/);
    assert.match(skipNotice(root).message, /\.aoforge\/config\.json/);
  });

  test('14: signing failure → no commit, warn notice from upgrade-commit, signing never disabled', () => {
    const { home, root } = setup();
    const failSign = path.join(home, 'fail-sign.sh');
    fs.writeFileSync(failSign, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    git(root, home, 'config', '--local', 'commit.gpgsign', 'true');
    git(root, home, 'config', '--local', 'gpg.format', 'openpgp');
    git(root, home, 'config', '--local', 'gpg.program', failSign);
    const before = commitCount(root, home);
    runHook(root, home);
    const n = pollUntil(() => commitNotice(root));
    assert.ok(n, 'the commit child reported within 20 s');
    assert.equal(n.level, 'warn');
    assert.match(n.message, /not committed/);
    assert.equal(commitCount(root, home), before, 'no commit — and never retried unsigned');
    assert.equal(git(root, home, 'config', '--local', 'commit.gpgsign'), 'true', 'signing never flipped');
    const cfg = readConfig(root);
    assert.equal(cfg.aoforge.version, BUNDLED, 'migrations stay applied');
  });

  test('17: not a git repository → applied, notice says so, nothing spawned', () => {
    const { home, root } = setup({ gitRepo: false });
    runHook(root, home);
    assertMigrated(root);
    const n = skipNotice(root);
    assert.ok(n, JSON.stringify(readNotices(root)));
    assert.match(n.message, /not a git repository/);
    sleep(1000);
    assert.equal(commitNotice(root), undefined, 'no commit child');
  });
});

describe('upgrade-project: a feature branch is left alone (#154)', () => {
  function snapshot(root, home) {
    return {
      head: git(root, home, 'rev-parse', 'HEAD'),
      status: git(root, home, 'status', '--porcelain', '--untracked-files=all'),
      config: fs.readFileSync(path.join(root, '.aoforge', 'config.json'), 'utf-8'),
    };
  }

  function branchNotices(root) {
    return readNotices(root).filter((n) => n.key === 'upgrade-feature-branch');
  }

  function assertUntouched(root, home, before) {
    assert.deepEqual(snapshot(root, home), before, 'HEAD, git status and config.json unchanged');
    assert.equal(applyNotice(root), undefined, 'nothing was applied');
    assert.equal(commitNotice(root), undefined, 'no commit child ran');
  }

  test('a product feature branch → nothing applied or committed, one notice names the branch and the command', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'main');
    git(root, home, 'checkout', '-q', '-b', 'feat/checkout-page');
    const before = snapshot(root, home);
    runHook(root, home);
    runHook(root, home);
    sleep(1000);
    assertUntouched(root, home, before);
    const notices = branchNotices(root);
    assert.equal(notices.length, 1, 'repeated sessions replace the notice');
    assert.match(notices[0].message, /feat\/checkout-page/);
    assert.match(notices[0].message, /upgrade --apply/);
  });

  test('back on the default branch → the skipped upgrade applies and commits', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'main');
    git(root, home, 'checkout', '-q', '-b', 'feat/x');
    runHook(root, home);
    git(root, home, 'checkout', '-q', 'main');
    const before = runAndWaitForCommit(root, home);
    assert.equal(commitCount(root, home), before + 1);
    assertMigrated(root);
  });

  test('an aoforge/* branch still upgrades and commits', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'main');
    git(root, home, 'checkout', '-q', '-b', 'aoforge/adopt');
    const before = runAndWaitForCommit(root, home);
    assert.equal(commitCount(root, home), before + 1);
  });

  test('origin/HEAD names the default branch, so a local main is a feature branch there', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'main');
    git(root, home, 'update-ref', 'refs/remotes/origin/ao-main', 'HEAD');
    git(root, home, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/ao-main');
    const before = snapshot(root, home);
    runHook(root, home);
    assertUntouched(root, home, before);
    git(root, home, 'checkout', '-q', '-b', 'ao-main');
    const count = runAndWaitForCommit(root, home);
    assert.equal(commitCount(root, home), count + 1);
  });

  test('no nameable default branch → left alone', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'trunk');
    const before = snapshot(root, home);
    runHook(root, home);
    assertUntouched(root, home, before);
    assert.equal(branchNotices(root).length, 1);
  });

  test('a project in a sub-folder of a product repository is left alone too', () => {
    const { home, root } = setup({ gitRepo: false });
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-154-'));
    cleanup.push(repo);
    const sub = path.join(repo, 'go');
    fs.cpSync(root, sub, { recursive: true });
    F.initGitFixture(repo, home);
    git(repo, home, 'branch', '-M', 'main');
    git(repo, home, 'checkout', '-q', '-b', 'feat/x');
    const before = snapshot(sub, home);
    runHook(sub, home);
    assertUntouched(sub, home, before);
  });

  test('the commit child checks again: a branch switched after the apply gets no commit', () => {
    const { home, root } = setup();
    git(root, home, 'branch', '-M', 'main');
    git(root, home, 'checkout', '-q', '-b', 'feat/x');
    fs.appendFileSync(path.join(root, 'CLAUDE.md'), '\nchanged\n');
    const before = commitCount(root, home);
    const r = spawnSync(process.execPath, [HOOK, '--commit-child', root, BUNDLED, 'CLAUDE.md'], {
      cwd: root, env: hookEnv(home), encoding: 'utf-8', timeout: 60000,
    });
    assert.equal(r.status, 0);
    assert.equal(commitCount(root, home), before, 'no commit on the feature branch');
    assert.match(commitNotice(root).message, /not committed: .*feat\/x/);
  });
});

describe('upgrade-project: notices, lock, exclude', () => {
  test('15: a pending confirm migration (0006) → one action notice naming the migrate command', () => {
    const { home, root } = setup({ gitRepo: false });
    runHook(root, home);
    const actions = readNotices(root).filter((n) => n.level === 'action');
    assert.equal(actions.length, 1, JSON.stringify(readNotices(root)));
    assert.match(actions[0].message, /0006/);
    assert.match(actions[0].message, /\/aoforge:status check --migrate/);
  });

  test('16: a fresh held lock → nothing applied; a lock older than 120 s is stolen', () => {
    const { home, root } = setup({ gitRepo: false });
    const lock = lockPathFor(home, root);
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, 'held\n');
    const snap = F.snapshot(root);
    runHook(root, home);
    assert.deepEqual(F.diffSnapshots(snap, F.snapshot(root)), [], 'nothing applied under a held lock');
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'backups')));
    assert.ok(fs.existsSync(lock), 'a lock held by someone else is left alone');

    const old = (Date.now() - 200 * 1000) / 1000;
    fs.utimesSync(lock, old, old);
    runHook(root, home);
    assert.equal(readConfig(root).aoforge.version, BUNDLED, 'stale lock stolen, run proceeded');
    assert.ok(!fs.existsSync(lock), 'lock released after the run');
  });

  test('18: .git/info/exclude gains the notices file and git status never lists it', () => {
    const { home, root } = setup();
    fs.writeFileSync(gitPath(root, home, 'CHERRY_PICK_HEAD'), `${git(root, home, 'rev-parse', 'HEAD')}\n`);
    runHook(root, home);
    assert.ok(fs.existsSync(path.join(root, NOTICES_REL)), 'notices file written');
    const exclude = fs.readFileSync(gitPath(root, home, 'info/exclude'), 'utf-8');
    assert.ok(exclude.split('\n').includes(NOTICES_REL), exclude);
    const status = git(root, home, 'status', '--porcelain', '--untracked-files=all');
    assert.ok(!status.includes('.aoforge-notices.json'), status);
  });

  // #206: an older hook copy in a long-running session must never lower a newer project's stamp.
  test('#206: a project stamped newer than the bundled engine is left as is, with one notice saying so', () => {
    const newer = `${Number(BUNDLED.split('.')[0]) + 1}.0.0`;
    const home = F.makeFakeHome();
    const root = F.makeStampedProject(newer);
    cleanup.push(home, root);
    F.initGitFixture(root, home);
    const snap = F.snapshot(root);
    const before = commitCount(root, home);
    runHook(root, home);
    runHook(root, home);
    assert.deepEqual(F.diffSnapshots(snap, F.snapshot(root)).filter((p) => p !== NOTICES_REL), []);
    assert.equal(readConfig(root).aoforge.version, newer, 'the stamp is never lowered');
    assert.equal(commitCount(root, home), before);
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge', 'backups')));
    const notices = readNotices(root).filter((n) => n.source === 'upgrade-project');
    assert.equal(notices.length, 1, JSON.stringify(notices));
    assert.equal(notices[0].message, `AOForge did not upgrade this project: project is newer than this engine (${newer} > ${BUNDLED}); left as is. This session runs an older AOForge; restart it to load the current one.`);
  });

  test('failed migration → warn notice (malformed config.json halts the run)', () => {
    const { home, root } = setup({ gitRepo: false });
    fs.writeFileSync(path.join(root, '.aoforge', 'config.json'), '{ not json');
    runHook(root, home);
    const warns = readNotices(root).filter((n) => n.level === 'warn' && /fail/i.test(n.message));
    assert.equal(warns.length, 1, JSON.stringify(readNotices(root)));
  });
});

// ─── TRD 44-06 (AUT-05) — migration 0008 lands unattended ─────────────────────
//
// guard-no-progress.js rewrites the progress-guard file on every tool call, so in a repo that
// tracks it the file is essentially always dirty when a session starts. The dirty-before skip
// rule would then never let the 0008 commit land. Runtime-state paths are exempt: they are
// committed as deletions only (aof-tools commit's staged-removal path), never as content.

describe('upgrade-project: runtime-state untracking (TRD 44-06)', () => {
  const GUARD = '.aoforge/.progress-guard.json';
  const CACHE = '.aoforge/.awareness-cache.json';

  test('44-06 test 1: a tracked guard file modified before the hook → 0008 applied, the detached commit lands', () => {
    const home = F.makeFakeHome();
    const { root } = F.makeTrackedRuntimeStateProject({ tracked: [GUARD], home });
    cleanup.push(home, root);
    const latest = '{\n  "last": "Read:00aa11",\n  "count": 3\n}\n';
    fs.writeFileSync(path.join(root, GUARD), latest); // dirty before the hook runs

    const before = runAndWaitForCommit(root, home);
    const done = commitNotice(root);
    assert.equal(done.level, 'info', `commit notice: ${done.message}`);
    assert.equal(commitCount(root, home), before + 1, 'exactly one new commit');
    assert.equal(git(root, home, 'log', '-1', '--format=%s'), SUBJECT);

    const changed = applyNotice(root).detail.changed_files;
    assert.ok(changed.includes(GUARD) && changed.includes('.gitignore'), JSON.stringify(changed));

    const tree = git(root, home, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');
    assert.ok(!tree.includes(GUARD), 'HEAD no longer tracks the guard file');
    assert.ok(tree.includes('.gitignore'), '.gitignore committed');
    assert.equal(fs.readFileSync(path.join(root, GUARD), 'utf-8'), latest, 'working copy kept, latest bytes');
    const status = git(root, home, 'status', '--porcelain', '--untracked-files=all');
    assert.ok(!status.includes('.progress-guard.json'), `status must not list the guard file: ${status}`);
  });

  test('44-06: skipReason exempts dirty runtime-state paths, but not a dirty .gitignore', () => {
    const { skipReason } = require(HOOK);
    const state = (dirty, prefix = '') => ({ isRepo: true, busy: null, detached: false, prefix, dirty: new Set(dirty) });
    const changed = ['.gitignore', CACHE, GUARD, '.aoforge/config.json'];

    assert.equal(skipReason(state([GUARD, CACHE]), changed), null, 'runtime-state paths never block the commit');
    assert.equal(skipReason(state(['sub/' + GUARD], 'sub/'), changed), null, 'exempt under a repo prefix too');

    const r = skipReason(state(['.gitignore', GUARD]), changed);
    assert.match(String(r), /uncommitted edits existed before the upgrade in \.gitignore$/);
    assert.match(String(skipReason(state(['.aoforge/config.json']), changed)), /\.aoforge\/config\.json/);
  });

  // ─── TRD 45-02 (DOC-02) — nested `.aoforge/` runtime state ────────────────────
  const NESTED_GUARD = 'flutter/.aoforge/.progress-guard.json';

  test('45-02 test 10: a tracked NESTED guard file modified before the hook → 0008 applied, the detached commit lands', () => {
    const home = F.makeFakeHome();
    const { root } = F.makeTrackedRuntimeStateProject({ tracked: [NESTED_GUARD], home });
    cleanup.push(home, root);
    const latest = '{\n  "last": "Read:00aa11",\n  "count": 3\n}\n';
    fs.writeFileSync(path.join(root, NESTED_GUARD), latest); // dirty before the hook runs

    const before = runAndWaitForCommit(root, home);
    const done = commitNotice(root);
    assert.equal(done.level, 'info', `commit notice: ${done.message}`);
    assert.equal(commitCount(root, home), before + 1, 'exactly one new commit');
    assert.equal(git(root, home, 'log', '-1', '--format=%s'), SUBJECT);

    const changed = applyNotice(root).detail.changed_files;
    assert.ok(changed.includes(NESTED_GUARD) && changed.includes('.gitignore'), JSON.stringify(changed));

    const tree = git(root, home, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');
    assert.ok(!tree.includes(NESTED_GUARD), 'HEAD no longer tracks the nested guard file');
    assert.ok(tree.includes('.gitignore'), '.gitignore committed');
    assert.equal(fs.readFileSync(path.join(root, NESTED_GUARD), 'utf-8'), latest, 'working copy kept, latest bytes');
    const status = git(root, home, 'status', '--porcelain', '--untracked-files=all');
    assert.ok(!status.includes('.progress-guard.json'), `status must not list the nested guard file: ${status}`);
  });

  test('45-02: skipReason exempts dirty runtime-state paths at any depth, but nothing that only looks similar', () => {
    const { skipReason } = require(HOOK);
    const state = (dirty, prefix = '') => ({ isRepo: true, busy: null, detached: false, prefix, dirty: new Set(dirty) });
    const deep = 'packages/app/.aoforge/.awareness-cache.json';
    const changed = ['.gitignore', GUARD, NESTED_GUARD, deep];

    assert.equal(skipReason(state([NESTED_GUARD, deep]), changed), null, 'nested runtime-state paths never block the commit');
    assert.equal(skipReason(state(['sub/' + NESTED_GUARD], 'sub/'), changed), null, 'exempt under a repo prefix too');

    const lookalike = 'flutter/.aoforge/config.json';
    assert.match(String(skipReason(state([lookalike]), [...changed, lookalike])), /flutter\/\.aoforge\/config\.json$/);
    assert.match(String(skipReason(state(['.gitignore', NESTED_GUARD]), changed)), /in \.gitignore$/);
  });
});

// ─── objective 37 (ADP-05) — SessionStart backup prune ─────────────────────────
//
// Local helper: seedBackups(home, repoDir, ages) creates
//   <home>/.claude/aoforge/backups/<repoDir>/<ts>/.aoforge/config.json for each age in days,
//   relative to the REAL Date.now() (the hook calls `new Date()` itself, not an injected fixed
//   time). A name collision (two ages that round to the same ts) gets '-1', '-2', ... appended,
//   exactly like upgrade.cjs backupDirFor.
//
// Test list (TRD 37-06):
//   1. DoD: cwd = a non-AOForge mkdtemp dir; fake home with `app-0123abcd` holding 7 backups all
//      30 days old → after one hook run, exactly the oldest 2 are gone; stdout ''; exit 0.
//   2. DoD: run the hook again immediately → nothing removed; `.last-prune.json` bytes identical
//      to after run 1.
//   3. AOFORGE_SKIP_PRUNE=1 → nothing removed, no `.last-prune.json`.
//   4. AOFORGE_SKIP_UPGRADE=1 (prune not skipped) → prune still happens.
//   5. `<home>/.claude/aoforge/backups` is a FILE → exit 0, stdout '', stderr contains
//      "backup prune skipped"; in a behind AOForge fixture the upgrade still applies (config.json
//      stamp written).
//   6. In an AOForge project already stamped at the bundled version (fast path) the prune still
//      runs (7 ancient → 5).
//   7. No backups dir in the fake home → nothing created under `<home>/.claude/aoforge/` by the
//      prune.
//   8. Existing cases unchanged (the whole file passes) — covered by running this file in full.

function backupsRootFor(home) {
  return path.join(home, '.claude', 'aoforge', 'backups');
}

function seedPruneBackups(home, repoDir, ages) {
  const names = [];
  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  for (const age of ages) {
    const t = new Date(now - age * DAY_MS);
    const ts = t.toISOString().replace(/[:.]/g, '-');
    let name = ts;
    for (let n = 1; fs.existsSync(path.join(backupsRootFor(home), repoDir, name)); n++) name = `${ts}-${n}`;
    fs.mkdirSync(path.join(backupsRootFor(home), repoDir, name, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(backupsRootFor(home), repoDir, name, '.aoforge', 'config.json'), '{}\n');
    names.push(name);
  }
  return names;
}

describe('objective 37 — backup prune', () => {
  test('1 (DoD): non-AOForge cwd + fake home with 7 ancient backups → oldest 2 pruned', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-prune-plain-'));
    cleanup.push(home, dir);
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    const r = runHook(dir, home);
    assert.equal(r.stdout, '');
    const remaining = fs.readdirSync(path.join(backupsRootFor(home), 'app-0123abcd'));
    assert.equal(remaining.length, 5, JSON.stringify(remaining));
  });

  test('2 (DoD): running the hook again immediately removes nothing further; stamp bytes unchanged', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-prune-plain-'));
    cleanup.push(home, dir);
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    runHook(dir, home);
    const stampFile = path.join(backupsRootFor(home), '.last-prune.json');
    const before = fs.readFileSync(stampFile);
    runHook(dir, home);
    const after = fs.readFileSync(stampFile);
    assert.ok(before.equals(after), 'stamp bytes identical after an immediate second run');
    assert.equal(fs.readdirSync(path.join(backupsRootFor(home), 'app-0123abcd')).length, 5);
  });

  test('3: AOFORGE_SKIP_PRUNE=1 → nothing removed, no stamp written', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-prune-plain-'));
    cleanup.push(home, dir);
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    runHook(dir, home, { AOFORGE_SKIP_PRUNE: '1' });
    assert.equal(fs.readdirSync(path.join(backupsRootFor(home), 'app-0123abcd')).length, 7);
    assert.ok(!fs.existsSync(path.join(backupsRootFor(home), '.last-prune.json')));
  });

  test('4: AOFORGE_SKIP_UPGRADE=1 does not skip the prune', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-prune-plain-'));
    cleanup.push(home, dir);
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    runHook(dir, home, { AOFORGE_SKIP_UPGRADE: '1' });
    assert.equal(fs.readdirSync(path.join(backupsRootFor(home), 'app-0123abcd')).length, 5);
  });

  test('5: backups path is a FILE → prune skipped via stderr; the upgrade still applies', () => {
    // A current-shape project stamped at an OLD version: no registered migration's detect()
    // matches (the shape is already modern), so apply() advances the stamp via its
    // `newVersion !== from` bookkeeping WITHOUT ever calling backup() — the version write and
    // the blocked backups path never collide. This is deliberately NOT setup()/makeV1Project():
    // that fixture needs real auto migrations to run, and every one of those calls backup()
    // lazily before it applies, which would collide with the blocked path for a different
    // reason than the one this test is targeting (prune-vs-upgrade path collision).
    const home = F.makeFakeHome();
    const root = F.makeStampedProject('0.0.1');
    cleanup.push(home, root);
    F.initGitFixture(root, home);
    fs.mkdirSync(path.join(home, '.claude', 'aoforge'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'aoforge', 'backups'), 'not a dir\n');
    const r = runHook(root, home);
    assert.match(r.stderr, /backup prune skipped/);
    const cfg = readConfig(root);
    assert.equal(cfg.aoforge && cfg.aoforge.version, BUNDLED,
      'config.json stamped with the bundled version despite the blocked backups path');
  });

  test('6: fast-path project (already stamped at bundled version) still runs the prune', () => {
    const home = F.makeFakeHome();
    const root = F.makeStampedProject(BUNDLED);
    cleanup.push(home, root);
    F.initGitFixture(root, home);
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    runHook(root, home);
    assert.equal(fs.readdirSync(path.join(backupsRootFor(home), 'app-0123abcd')).length, 5);
  });

  test('7: no backups dir in the fake home → prune creates nothing under .claude/aoforge', () => {
    const home = F.makeFakeHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-prune-plain-'));
    cleanup.push(home, dir);
    runHook(dir, home);
    assert.ok(!fs.existsSync(path.join(home, '.claude', 'aoforge')));
  });
});

// ─── objective 61 (TRD 61-05, OBS-03): the throttled background transcript export ─────────────
//
// Tests 6-11 of the TRD. Every spawn has HOME = a fake home, so the stamp, the index and the
// transcripts all live under it; nothing reads or writes the real ~/.claude. A test that lets the
// detached child run waits for its index row before the temp home is removed (pollUntil, 15 s).

describe('objective 61 — transcript export', () => {
  const POLL_MS = 15000;

  function stampFor(home) {
    return path.join(home, '.claude', 'aoforge', 'state', 'transcript-export', 'last-run.json');
  }

  function indexFor(home) {
    return path.join(home, '.claude', 'aoforge', 'transcript-index.jsonl');
  }

  /** One session, two literal JSONL records, under <home>/.claude/projects/-tmp-demo/s1.jsonl. */
  function seedTranscript(home) {
    const dir = path.join(home, '.claude', 'projects', '-tmp-demo');
    fs.mkdirSync(dir, { recursive: true });
    const records = [
      { type: 'user', timestamp: '2026-10-01T00:00:00.000Z', cwd: '/tmp/demo', sessionId: 's1', version: '2.0.0',
        message: { role: 'user', content: 'run the scoped tests' } },
      { type: 'assistant', timestamp: '2026-10-01T00:00:05.000Z', cwd: '/tmp/demo', sessionId: 's1',
        message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Running them now.' }] } },
    ];
    fs.writeFileSync(path.join(dir, 's1.jsonl'), records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }

  function indexRows(home) {
    let raw;
    try { raw = fs.readFileSync(indexFor(home), 'utf-8'); } catch { return []; }
    const rows = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try { rows.push(JSON.parse(line)); } catch { /* a half-written line is not a row yet */ }
    }
    return rows;
  }

  function waitForIndexedSession(home) {
    return pollUntil(() => indexRows(home).some((r) => r.session === 's1'), POLL_MS);
  }

  function plainDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-txexport-plain-'));
    cleanup.push(dir);
    return dir;
  }

  function seededHome() {
    const home = F.makeFakeHome();
    cleanup.push(home);
    seedTranscript(home);
    return home;
  }

  test('6: non-AOForge cwd + one transcript → stamp written, the background child indexes s1', () => {
    const home = seededHome();
    const dir = plainDir();
    const r = runHook(dir, home);
    assert.equal(r.stdout, '');
    assert.ok(fs.existsSync(stampFor(home)), 'the window is claimed');
    assert.ok(waitForIndexedSession(home), `index holds an s1 row within ${POLL_MS} ms`);
    const rows = indexRows(home);
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0].session, 's1');
  });

  test('7: running again immediately → stamp bytes unchanged, still one s1 row', () => {
    const home = seededHome();
    const dir = plainDir();
    runHook(dir, home);
    assert.ok(waitForIndexedSession(home), 'first run indexed s1');
    const before = fs.readFileSync(stampFor(home));
    runHook(dir, home);
    sleep(1000);
    assert.ok(before.equals(fs.readFileSync(stampFor(home))), 'stamp bytes identical after an immediate second run');
    const rows = indexRows(home).filter((row) => row.session === 's1');
    assert.equal(rows.length, 1, 'no second export ran');
  });

  test('8: AOFORGE_SKIP_TRANSCRIPT_EXPORT=1 → no stamp, no index; the prune still runs', () => {
    const home = seededHome();
    const dir = plainDir();
    seedPruneBackups(home, 'app-0123abcd', [30, 30, 30, 30, 30, 30, 30]);
    runHook(dir, home, { AOFORGE_SKIP_TRANSCRIPT_EXPORT: '1' });
    sleep(500);
    assert.ok(!fs.existsSync(stampFor(home)), 'no stamp');
    assert.ok(!fs.existsSync(indexFor(home)), 'no index');
    assert.ok(fs.existsSync(path.join(backupsRootFor(home), '.last-prune.json')), 'the prune is an independent step');
  });

  test('9: AOFORGE_SKIP_PRUNE=1 and AOFORGE_SKIP_UPGRADE=1 do not skip the export', () => {
    const home = seededHome();
    const dir = plainDir();
    runHook(dir, home, { AOFORGE_SKIP_PRUNE: '1', AOFORGE_SKIP_UPGRADE: '1' });
    assert.ok(fs.existsSync(stampFor(home)), 'stamp written');
    assert.ok(waitForIndexedSession(home), 'the export ran and indexed s1');
  });

  test('10: no .claude/projects → no stamp, no index, no stderr line', () => {
    const home = F.makeFakeHome();
    cleanup.push(home);
    const dir = plainDir();
    const r = runHook(dir, home);
    assert.equal(r.stderr, '');
    assert.ok(!fs.existsSync(stampFor(home)));
    assert.ok(!fs.existsSync(indexFor(home)));
  });

  test('11: state path blocked by a FILE → one stderr line, stdout empty, exit 0, the upgrade still applies', () => {
    // Same shape as prune test 5: a current-shape project stamped at an OLD version, so apply() only
    // advances the stamp and never collides with the blocked path.
    const home = seededHome();
    const root = F.makeStampedProject('0.0.1');
    cleanup.push(root);
    F.initGitFixture(root, home);
    fs.mkdirSync(path.join(home, '.claude', 'aoforge', 'state'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'aoforge', 'state', 'transcript-export'), 'not a dir\n');
    const r = runHook(root, home);
    const lines = r.stderr.split('\n').filter((l) => l.includes('[aoforge] transcript export skipped:'));
    assert.equal(lines.length, 1, `exactly one skipped line (stderr: ${r.stderr})`);
    assert.equal(r.stdout, '');
    const cfg = readConfig(root);
    assert.equal(cfg.aoforge && cfg.aoforge.version, BUNDLED,
      'config.json stamped with the bundled version despite the blocked export state path');
  });
});
