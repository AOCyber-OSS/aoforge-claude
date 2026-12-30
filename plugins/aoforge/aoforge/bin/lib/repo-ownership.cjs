'use strict';

/**
 * repo-ownership.cjs — which of the files a command names live in another checkout (D-97-09, TRD 97-01).
 *
 * A checkout is one working tree: a repository's main checkout, a linked worktree, a submodule, a nested or a sibling
 * repository. `git add` can only stage files of the checkout it runs in, and says so in a way that is easy to miss: a file
 * of a nested ignored repository or of a worktree reads as "ignored", a sibling's fails after other files were staged.
 *
 * The top level of the working tree decides, never a path prefix (a worktree and a nested repository both live inside the
 * main checkout's directory) and never the repository's identity (a worktree shares it). The identity only picks the
 * wording: "another checkout of this repository" or "another repository".
 *
 *   foreignFiles(cwd, files)  -> [{ file, abs, root, kind }], empty when every file is this checkout's (or cwd has none)
 *   ownershipRefusal({ message, amend, files, foreign }) -> the result `commit` prints before it stages anything
 *
 * Read-only. When every file is this checkout's, no git process is started.
 */

const fs = require('fs');
const path = require('path');

const { execGit } = require('./helpers.cjs');
const { repoIdentity } = require('./exec-context.cjs');

const TOOL = 'node ~/.claude/aoforge/bin/aof-tools.cjs';

// The reason code of a refusal is the first of these any file has.
const KINDS = ['other_repository', 'other_checkout', 'outside_repository'];

/** `dir`, or its nearest parent that exists (a named file may be a deletion, directory included). */
function existingDir(dir) {
  let at = dir;
  while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  return at;
}

// The native form also returns the letter case on disk, which is how git reports a top level on a case-insensitive disk.
function realDir(dir) {
  try { return fs.realpathSync.native(dir); } catch { return dir; }
}

/** The absolute path with links resolved in every parent. The last component stays as named: a link is its holder's file. */
function realAbs(cwd, file) {
  const named = path.resolve(cwd, String(file));
  const dir = existingDir(path.dirname(named));
  return path.join(realDir(dir), path.relative(dir, named));
}

function isRealDirectory(p) {
  try { return fs.lstatSync(p).isDirectory(); } catch { return false; }
}

/** The directory of the checkout that holds `p` (a realAbs path): the nearest one with a `.git`, or null. */
function holderOf(p) {
  let dir = existingDir(isRealDirectory(p) ? p : path.dirname(p));
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** Whether `home` records `rel` as a submodule pointer, in the index or (a pointer staged for removal) in HEAD. */
function isGitlink(home, rel) {
  return [['ls-files', '-s'], ['ls-tree', 'HEAD']].some((list) =>
    execGit(home, ['--literal-pathspecs', ...list, '--', rel]).stdout.startsWith('160000 '));
}

function foreignFiles(cwd, files) {
  const home = holderOf(realDir(path.resolve(cwd)));
  if (home === null) return [];

  const identities = new Map();
  const identityOf = (dir) => {
    if (!identities.has(dir)) identities.set(dir, repoIdentity(dir));
    return identities.get(dir);
  };

  const foreign = [];
  for (const file of files) {
    const abs = realAbs(cwd, file);
    const root = holderOf(abs);
    if (root === home) continue;
    if (root === null) {
      foreign.push({ file, abs, root: null, kind: 'outside_repository' });
      continue;
    }
    // A submodule's own directory is a pointer in the checkout around it, so naming it there is an ordinary commit.
    if (abs === root && holderOf(path.dirname(abs)) === home
      && isGitlink(home, path.relative(home, abs).split(path.sep).join('/'))) continue;
    const theirs = identityOf(root);
    const ours = identityOf(home);
    // A `.git` that git does not accept is no checkout: leave the path to git, as before.
    if (!theirs || !ours || theirs.checkout === ours.checkout) continue;
    foreign.push({ file, abs, root, kind: theirs.commonDir === ours.commonDir ? 'other_checkout' : 'other_repository' });
  }
  return foreign;
}

/** One POSIX shell word, always single-quoted. */
function shellWord(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/** A file as the other checkout names it: relative to its root, `.` for the root, never something that reads as a flag. */
function nameIn(root, abs) {
  const rel = path.relative(root, abs) || '.';
  return rel.startsWith('-') ? `./${rel}` : rel;
}

function commandFor({ root, entries, message, amend }) {
  return [
    TOOL, '--cwd', shellWord(root), 'commit',
    ...(amend ? ['--amend'] : []),
    ...(message ? [shellWord(message)] : []),
    '--files', ...entries.map((e) => shellWord(nameIn(root, e.abs))),
  ].join(' ');
}

function whereabouts({ root, kind, files }) {
  const names = `${files.join(', ')} ${files.length === 1 ? 'is' : 'are'}`;
  if (kind === 'outside_repository') return `${names} in no git repository, so it cannot be committed`;
  return `${names} in ${kind === 'other_checkout' ? 'another checkout of this repository' : 'another repository'}: ${root}`;
}

/**
 * The refusal, as `commit` prints it: `reason`, one entry in `checkouts` per place the foreign files live in (`files` as
 * the caller named them, `command` null when there is no repository to commit in), and `own_files`, the named files that are
 * this checkout's. `error` is the same for a person: nothing happened, what lives where, the commands, the files left.
 */
function ownershipRefusal({ message, amend, files, foreign }) {
  const groups = new Map();
  for (const entry of foreign) {
    if (!groups.has(entry.root)) groups.set(entry.root, []);
    groups.get(entry.root).push(entry);
  }
  const checkouts = [...groups].map(([root, entries]) => ({
    root,
    kind: entries[0].kind,
    files: entries.map((e) => e.file),
    command: root === null ? null : commandFor({ root, entries, message, amend }),
  }));
  const named = new Set(foreign.map((e) => e.file));
  const ownFiles = files.filter((f) => !named.has(f));

  const commands = checkouts.map((c) => c.command).filter(Boolean);
  const text = [
    'Nothing was staged or committed: a commit takes only files of the checkout it runs in.',
    ...checkouts.map((c) => `  ${whereabouts(c)}`),
  ];
  if (commands.length) {
    text.push('Commit them where they live:', ...commands.map((c) => `  ${c}`));
    if (amend) text.push('With --amend, that command rewrites the last commit of that other checkout.');
  }
  if (ownFiles.length) text.push(`This checkout's own files need their own call: ${ownFiles.join(', ')}`);

  return {
    committed: false,
    hash: null,
    reason: KINDS.find((kind) => foreign.some((e) => e.kind === kind)),
    checkouts,
    own_files: ownFiles,
    error: text.join('\n'),
  };
}

module.exports = { foreignFiles, ownershipRefusal };
