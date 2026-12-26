'use strict';

/**
 * worktree-base.cjs — where AOForge provisions worktrees, and how the main checkout is kept from listing them
 * (quick 52).
 *
 * Executor worktrees (`exec-context worktree`) and workstream worktrees (`workstreams provision`) live INSIDE the
 * project, under `.claude/worktrees/`, the base Claude Code's own worktrees use, so the directory that holds the
 * projects holds only projects. Before quick 52 executor worktrees went to `<dirname>/.df-worktrees/<basename>/`;
 * `legacyWorktreeBase` names that directory for code that still has to recognise it (transcripts of earlier runs).
 *
 * A worktree inside the checkout would show up as untracked content in the main checkout, so `ensureIgnored` adds the
 * base to `<git common dir>/info/exclude`: local to the clone, never a tracked `.gitignore`.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { realpathDeep } = require('./bash-write-gate.cjs');

/** Relative to a checkout root, posix. */
const WORKTREE_BASE = '.claude/worktrees';
const EXCLUDE_LINE = `${WORKTREE_BASE}/`;
/** A path under the base: a directory-only pattern does not match the base while it does not exist. */
const PROBE = `${WORKTREE_BASE}/aof-ignore-probe`;

/** The directory `root`'s worktrees are provisioned in. */
function worktreeBase(root) {
  return path.join(root, ...WORKTREE_BASE.split('/'));
}

/** Where executor worktrees went before quick 52: beside the repository. */
function legacyWorktreeBase(root) {
  return path.join(path.dirname(root), '.df-worktrees', path.basename(root));
}

/** True when `target` (which need not exist yet) is below `root`'s worktree base, in any symlinked spelling. */
function isUnderWorktreeBase(root, target) {
  const rel = path.relative(realpathDeep(worktreeBase(root)), realpathDeep(target));
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** True when git ignores the base in `mainRoot`, false when it does not. Throws when git cannot say. */
function gitIgnoresBase(mainRoot) {
  const r = spawnSync('git', ['check-ignore', '-q', '--', PROBE], { cwd: mainRoot, encoding: 'utf-8' });
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  const why = (r.stderr || (r.error && r.error.message) || `exit ${r.status}`).trim();
  throw new Error(`git check-ignore failed in ${mainRoot}: ${why}`);
}

function readOrEmpty(file) {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

/**
 * ensureIgnored(mainRoot, commonDir) -> { ignored: true, changed, file? } | { ignored: false, reason }
 *
 * Makes the MAIN checkout ignore the worktree base. Nothing is written when git already ignores it (a `.gitignore`,
 * `info/exclude` or the user's global ignore file). Otherwise `.claude/worktrees/` is appended once to
 * `<commonDir>/info/exclude`; the existing bytes stay. Never throws: the caller warns and goes on, because a listed
 * worktree is untidy, not broken.
 */
function ensureIgnored(mainRoot, commonDir) {
  // A bare repository has no checkout that could list the directory.
  if (path.resolve(mainRoot) === path.resolve(commonDir)) return { ignored: true, changed: false };

  try {
    if (gitIgnoresBase(mainRoot)) return { ignored: true, changed: false };

    const file = path.join(commonDir, 'info', 'exclude');
    const overridden = `git still lists ${EXCLUDE_LINE} with that line in ${file}; a .gitignore rule re-includes it`;
    const text = readOrEmpty(file);
    if (text.split(/\r?\n/).includes(EXCLUDE_LINE)) return { ignored: false, reason: overridden };

    fs.mkdirSync(path.dirname(file), { recursive: true });
    const separator = text !== '' && !text.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(file, `${separator}${EXCLUDE_LINE}\n`);

    return gitIgnoresBase(mainRoot)
      ? { ignored: true, changed: true, file }
      : { ignored: false, reason: overridden };
  } catch (e) {
    return { ignored: false, reason: e.message };
  }
}

/** `ensureIgnored`, with the one warning its callers share. stderr, so a command's JSON stdout stays parseable. */
function ignoreOrWarn(mainRoot, commonDir) {
  const result = ensureIgnored(mainRoot, commonDir);
  if (!result.ignored) {
    process.stderr.write(
      `Warning: ${WORKTREE_BASE} is not ignored in ${mainRoot}, so the main checkout will list it (${result.reason}).\n`
    );
  }
  return result;
}

module.exports = {
  WORKTREE_BASE,
  worktreeBase,
  legacyWorktreeBase,
  isUnderWorktreeBase,
  ensureIgnored,
  ignoreOrWarn,
};
