'use strict';

/**
 * The hermetic world the overlap command runs in (TRD 99-06). FOR TESTS ONLY.
 *
 * no_llm_test_data: composed from the hand-written fixtures of TRDs 99-02 to 99-04, never copied:
 *   - 99-02's git world (overlap-git-fixtures world()): alpha's main checkout, wt-a (a5), wt-b (b7), wt-orphan, the
 *     pushed branches and the session name files; alpha's origin is renamed to https://github.com/o/alpha.git so the
 *     local reader names it o/alpha, the slug 99-03's cassettes answer for (nothing fetches, so the URL is never used);
 *   - 99-04's plan trees (overlap-plan-fixtures planWorld()), copied into alpha's main checkout, b7's worktree and a
 *     beta checkout (origin https://github.com/o/beta.git), with `.aoforge/` excluded from git;
 *   - alpha's footprint.yml with values, so a billing write and a dashboard read collide;
 *   - 99-03's gh fake (overlap-gh-fake), installed by the test with gh-client `_setRunGh(fake.gh.run)`;
 *   - with `ledger: true`, the fake aoforge-ledger (work-ledger-fixtures installFakeLedger) answering `footprint`.
 *
 *   cliWorld({ledger, gh}) -> {base, home, cwd, env, main, beta, wt, state, overlapDir, fake: {gh, ledger},
 *                              snapshotAll, changedSince, cleanup}
 *
 * env: HOME (the fake home), AOFORGE_PROJECTS_FILE, AOFORGE_WORK_LEDGER_DIR (the session name files),
 * AOFORGE_OVERLAP_DIR, AOFORGE_SESSION_ID (a5) and a PATH with node and git but no aoforge-ledger (and no gh where the
 * platform keeps gh apart from git). Temp dirs only.
 */

const fs = require('fs');
const path = require('path');

const mr = require('./multi-repo-fixtures.cjs');
const gitFx = require('./overlap-git-fixtures.cjs');
const planFx = require('./overlap-plan-fixtures.cjs');
const ghFx = require('./overlap-gh-fake.cjs');
const wl = require('./work-ledger-fixtures.cjs');
const mapFx = require('./overlap-map-fixtures.cjs');

/** alpha's map: billing writes subscription.status, the dashboard reads it; migrations are a barrier. */
const CLI_MAP = [
  'version: 1',
  'subsystems:',
  '  billing:',
  '    paths: [internal/billing/**]',
  '    writes: [subscription.status]',
  '  dashboard:',
  '    paths: [internal/dashboard/**]',
  '    reads: [subscription.status]',
  'barriers:',
  '  migrations: [migrations/**]',
  '',
].join('\n');

const made = [];

const exists = (dir, name) => fs.existsSync(path.join(dir, name));

/** node's directory, and every PATH entry with git that holds no aoforge-ledger; gh-only entries are left out. */
function sandboxPath() {
  const dirs = [path.dirname(process.execPath)];
  for (const d of String(process.env.PATH || '').split(path.delimiter)) {
    if (!d || dirs.includes(d) || exists(d, 'aoforge-ledger')) continue;
    if (exists(d, 'git')) dirs.push(d);
  }
  return dirs.filter((d) => !exists(d, 'aoforge-ledger')).join(path.delimiter);
}

function copyTree(from, to) {
  if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, preserveTimestamps: true });
}

function excludeAoforge(repoGitDir) {
  fs.appendFileSync(path.join(repoGitDir, 'info', 'exclude'), '.aoforge/\n');
}

const GH = {
  ok: () => ghFx.fakeGitHub(),
  fail: () => ghFx.fakeGitHub({ repos: { 'o/alpha': { fail: 'gh: not signed in' }, 'o/beta': { fail: 'gh: not signed in' } } }),
  timeout: () => ghFx.fakeGitHub({ repos: { 'o/alpha': { timeout: true }, 'o/beta': { timeout: true } } }),
};

function cliWorld({ ledger = false, gh = 'ok' } = {}) {
  const w = gitFx.world();
  const base = w.base;
  mr.git(w.main, 'remote', 'set-url', 'origin', 'https://github.com/o/alpha.git');
  excludeAoforge(path.join(w.main, '.git'));

  const plans = planFx.planWorld();
  made.push(plans.base);
  copyTree(path.join(plans.alpha, '.aoforge'), path.join(w.main, '.aoforge'));
  copyTree(path.join(plans.alphaWt, '.aoforge'), path.join(w.wt.b, '.aoforge'));
  fs.writeFileSync(path.join(w.main, '.aoforge', 'footprint.yml'), CLI_MAP);

  const beta = mr.repoAt(path.join(base, 'beta'), { 'internal/exports/csv.go': 'package exports\n' });
  mr.git(beta, 'remote', 'add', 'origin', 'https://github.com/o/beta.git');
  excludeAoforge(path.join(beta, '.git'));
  copyTree(path.join(plans.beta, '.aoforge'), path.join(beta, '.aoforge'));

  const projectsFile = path.join(base, 'projects.json');
  fs.writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: { alpha: { path: w.main }, beta: { path: beta } } }, null, 2) + '\n');

  const overlapDir = path.join(base, 'overlap');
  const env = {
    ...w.env,
    PATH: sandboxPath(),
    AOFORGE_PROJECTS_FILE: projectsFile,
    AOFORGE_OVERLAP_DIR: overlapDir,
    AOFORGE_SESSION_ID: gitFx.SESSIONS.A.sessionId,
  };
  delete env.AOFORGE_LEDGER_BIN;
  delete env.CLAUDE_CODE_SESSION_ID;

  let fakeLedger = null;
  if (ledger) {
    fakeLedger = wl.installFakeLedger({ dir: path.join(base, 'ledger'), scenario: { footprint: mapFx.coreFootprintAnswer() } });
    env.AOFORGE_LEDGER_BIN = fakeLedger.binPath;
  }
  const fake = { gh: GH[gh] ? GH[gh]() : null, ledger: fakeLedger };

  // Not a repo or worktree: the overlap state dir, the fake ledger's logs, and the work-ledger state dir (session name
  // files; the client's handshake cache version.json lands there when the ledger is used).
  const skip = [overlapDir, w.state, fakeLedger ? fakeLedger.root : null].filter(Boolean);
  /** Every path under the world's repos and worktrees with its mtime and size. */
  function snapshotAll() {
    const all = planFx.snapshot(base);
    for (const k of Object.keys(all)) if (skip.some((d) => k === d || k.startsWith(d + path.sep))) delete all[k];
    return all;
  }
  /** The paths added, removed or changed since `before` (a snapshotAll result), sorted: [] when nothing changed. */
  function changedSince(before) {
    const now = snapshotAll();
    return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]).sort();
  }

  return {
    base, home: w.home, cwd: w.cwdOf.a5, env, main: w.main, beta, wt: w.wt, state: w.state, overlapDir, world: w, plans,
    fake, snapshotAll, changedSince, cleanup,
  };
}

function cleanup() {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
  planFx.cleanup();
  gitFx.cleanup();
}

module.exports = { cliWorld, cleanup, sandboxPath, CLI_MAP, SESSIONS: gitFx.SESSIONS, FIXED_NOW: gitFx.FIXED_NOW };
