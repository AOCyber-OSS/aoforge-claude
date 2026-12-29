#!/usr/bin/env node
// DISPATCHED-BY: pre-bash.js — registered through hooks/pre-bash.js for PreToolUse(Bash); still runs standalone.

/**
 * AOForge Tag Gate (PreToolUse, Bash)
 *
 * Fires when Claude is about to run `git tag -a vX.Y.Z`. Enforces two invariants
 * on the repository being tagged:
 *
 *   1. CHANGELOG.md has a heading for that version (`## [X.Y.Z]`).
 *   2. The three release manifests carry matching versions:
 *        - package.json
 *        - plugins/aoforge/.claude-plugin/plugin.json (the only plugin manifest read;
 *          a tree from before the objective 72 rename has none, so it is skipped)
 *        - .claude-plugin/marketplace.json (the plugin entry matching plugin.json `.name`)
 *
 * If CHANGELOG is missing the entry, denies and tells Claude to run
 * `aof-tools changelog update --version vX.Y.Z` first.
 *
 * If any manifest version disagrees with the tag, denies with a per-file
 * mismatch listing.
 *
 * Commit-ish awareness (quick task 15): when the gated command names a
 * commit-ish (`git tag -a vX.Y.Z <commit-ish>`, in either git-accepted
 * position), all four gated files are read from THAT COMMIT's tree via
 * `git show <commit-ish>:<path>` instead of the working tree — so
 * retroactively tagging a historical commit is judged against its own tree,
 * not whatever the working tree happens to be on right now. The commit-ish is
 * verified with `git rev-parse --verify <c>^{commit}` first; if it doesn't
 * resolve to a real commit, the hook silently falls back to today's
 * working-tree behavior (never denies or throws on a bad ref). No commit-ish
 * at all => working-tree behavior, structurally unchanged.
 *
 * Which repository (quick 58): the session's directory, then each literal
 * `cd <path>` earlier in the same command, then the invocation's `-C` operands
 * (or a `--git-dir=<repo>/.git`). A `cd` in a pipeline, a background job or a
 * closed `( )` does not count. A directory that cannot be read from the text (a
 * variable, `cd -`, a path that is not there) falls back to the session's.
 * Every `git tag` invocation in the command is judged, each on its own.
 *
 * Repos without a CHANGELOG.md (at the resolved tree) skip the changelog
 * check silently — and that return skips the manifest check too.
 * Repos missing any of the three manifests (at the resolved tree) skip the
 * version-sync check silently (so the hook stays a no-op for repos that
 * aren't this one).
 * Tags that do not match vMAJOR.MINOR.PATCH skip silently, a pre-release
 * (`vX.Y.Z-rc.1`) among them.
 *
 * Detection is invocation-aware (TRD 27-04): it reads gate-commits.js's parse of
 * the command, where heredoc bodies are removed and quoted text is masked, so a
 * command that merely MENTIONS a tag command inside quotes (e.g.
 * `echo "git tag -a v9.9.9 -m x"`) is not treated as an invocation.
 *
 * Escape hatch: AOFORGE_SKIP_CHANGELOG_GATE=1 (covers both checks, with or
 * without a commit-ish), either in the hook's own env (set before Claude Code
 * was launched) or as an inline assignment prefix on the tag command itself,
 * optionally after `env`, which skips that invocation only.
 *
 * Filename intentionally retained as `changelog-on-tag.js` for now; rename deferred.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { gitInvocations, invocationDir, prefixAllows } = require('./gate-commits.js');
const { resolvePathWord } = require('../aoforge/bin/lib/shell-words.cjs');
const { escapeRegExp } = require('../aoforge/bin/lib/text-escape.cjs');
const { NAMES } = require('../aoforge/bin/lib/legacy-names.cjs');

// The plugin manifest. Only the AOForge one (TRD 78-02): a tree from before the objective 72 rename has none, so the
// version-sync check skips it like any other repo without the three manifests.
const PLUGIN_MANIFEST = `plugins/${NAMES.slug}/.claude-plugin/plugin.json`;

// Flags that consume the NEXT token as their value (never a commit-ish candidate).
const VALUE_FLAGS = new Set(['-m', '--message', '-F', '--file', '-u', '--local-user']);

// Matched against one `git tag` invocation's masked words, from `tag` on. `(?!-)` leaves a pre-release alone.
// Objective 77: also `<plugin>--vX.Y.Z`, the form Claude Code resolves plugin dependency ranges
// from. `aoforge--vX.Y.Z` is core's own release; any other prefix is a stack pack's release.
const TAG_RE = /^tag\s+(?:-a\s+)?(?:-m\s+\S+\s+)?((?:[a-z][a-z0-9-]*--)?v\d+\.\d+\.\d+)\b(?!-)/;
const CORE_PLUGIN = 'aoforge';

const SKIP_VAR = 'AOFORGE_SKIP_CHANGELOG_GATE';
const ESCAPE_HINT = `Escape hatch: \`${SKIP_VAR}=1 git tag …\` (the assignment on the tag command itself).`;

// An unquoted `$( )` given to `-m`. The parser splits a command at parentheses, which would cut the tag name off.
const SUBSTITUTED_MESSAGE = /(\s-m\s+)\$\([^()'"]*\)(?=\s)/g;

// A path operand that names a place by itself, whatever directory the command was in.
const ABSOLUTE_OPERAND = /^["']?(?:\/|~(?:\/|$))/;

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function findRepoRoot(start) {
  let dir = start;
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
  process.exit(0);
}

function parseJsonSafe(text) {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The command word of a git call: `git`, and also `/usr/bin/git`, `\git` or one opening a backtick substitution,
 * which this gate has always read. The longer spellings count only where they are the command itself, and no
 * spelling counts as a `-C` operand, so a directory named `git` (`cd ~/git`, `git -C git`) is not taken for one.
 */
function isGitWord(word, at, words) {
  if (words[at - 1] === '-C') return false;
  if (word === 'git') return true;
  return /[`\\/]git$/.test(word)
    && words.slice(0, at).every((w) => /^(?:env|command|exec|nohup|sudo|time|\w+=.*)$/.test(w));
}

/** The first word after a tag name that is neither a flag nor a flag's value, or null. */
function commitishIn(words) {
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith('-')) {
      if (VALUE_FLAGS.has(words[i])) i++; // skip the flag's value too
      continue;
    }
    return words[i];
  }
  return null;
}

/**
 * Every release tag `cmd` creates, in command order. `inv` is gate-commits' record of the invocation (its `cd`s,
 * `-C` operands and assignment prefix). Heredoc bodies and quoted text are data.
 *
 * @param {string} cmd
 * @returns {Array<{tag: string, commitish: string|null, inv: object}>}
 */
function parseTagCommands(cmd) {
  const found = [];
  const readable = String(cmd || '').replace(SUBSTITUTED_MESSAGE, '$1_');
  for (const inv of gitInvocations(readable, { isGit: isGitWord })) {
    if (inv.subcommand !== 'tag') continue;
    const words = ['tag', ...inv.args.map((a) => a.masked)];
    const m = words.join(' ').match(TAG_RE);
    if (!m) continue;
    const afterTag = m[0].split(/\s+/).length;
    found.push({ tag: m[1], commitish: commitishIn(words.slice(afterTag)), inv });
  }
  return found;
}

/**
 * The first release tag of `cmd` as `{ tag, commitish }` (commitish may be null), or null when the command creates
 * none.
 *
 * @param {string} cmd
 * @returns {{ tag: string, commitish: string|null } | null}
 */
function parseTagCommand(cmd) {
  const [first] = parseTagCommands(cmd);
  return first ? { tag: first.tag, commitish: first.commitish } : null;
}

function isDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}

/**
 * The directory one tag invocation runs in: `cwd`, each `cd` in effect, then its `-C` operands. Falls back to `cwd`
 * when that cannot be read from the text: a variable, `cd -`, or a path that is not there.
 */
function taggedDir(inv, cwd) {
  const operands = [...inv.cds, ...inv.cWords];
  const from = operands.reduce((at, w, i) => (ABSOLUTE_OPERAND.test(w) ? i : at), 0);
  let dir = invocationDir({ cWords: operands.slice(from) }, cwd);
  if (dir && inv.gitDirWord !== null) {
    const gitDir = resolvePathWord(inv.gitDirWord, dir);
    if (gitDir && path.basename(gitDir) === '.git') dir = path.dirname(gitDir);
  }
  return dir && isDirectory(dir) ? dir : cwd;
}

/**
 * Verifies `commitish` resolves to a real commit. Returns the same string on
 * success, or null on any failure (bad ref, git missing, not a repo) — never
 * throws.
 *
 * @param {string} repoRoot
 * @param {string} commitish
 * @returns {string|null}
 */
function resolveCommit(repoRoot, commitish) {
  try {
    execFileSync('git', ['rev-parse', '--verify', `${commitish}^{commit}`], {
      cwd: repoRoot,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return commitish;
  } catch {
    return null;
  }
}

/**
 * Builds a tree reader for the four gated files. With no commitish, reads the
 * working tree via `fs` (today's behavior, structurally unchanged). With a
 * resolved commitish, reads via `git show <commitish>:<path>` — absent paths
 * and any git failure return null, mirroring `fs.existsSync` false today.
 *
 * @param {string} repoRoot
 * @param {string|null} commitish
 * @returns {{ commitish: string|null, read: (rel: string) => string|null }}
 */
function makeTreeReader(repoRoot, commitish) {
  if (!commitish) {
    return {
      commitish: null,
      read: (rel) => {
        const p = path.join(repoRoot, rel);
        return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : null;
      },
    };
  }
  return {
    commitish,
    read: (rel) => {
      try {
        return execFileSync('git', ['show', `${commitish}:${rel}`], {
          cwd: repoRoot,
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 32 * 1024 * 1024,
        });
      } catch {
        return null;
      }
    },
  };
}

/** `text` as one shell word. */
function shellWord(text) {
  return /^[\w./@:+-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * A stack pack's release tag `<pack>--vX.Y.Z` (objective 77): its own CHANGELOG (when it has one)
 * names the version, and its plugin.json and marketplace entry carry it. package.json is core's.
 * Returns the reason to deny, or null.
 */
function packTagDenial({ reader, tag, tagPlugin, version, where }) {
  const dir = `plugins/${tagPlugin}`;
  const plugin = parseJsonSafe(reader.read(`${dir}/.claude-plugin/plugin.json`));
  const market = parseJsonSafe(reader.read('.claude-plugin/marketplace.json'));
  if (!plugin || !market || !Array.isArray(market.plugins)) return null; // not a plugin of this marketplace
  const changelog = reader.read(`${dir}/CHANGELOG.md`);
  if (changelog !== null && !new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm').test(changelog)) {
    return [
      `${dir}/CHANGELOG.md has no entry for ${tag} ${where}.`,
      `Add a \`## [${version}]\` section, commit it, then re-run the tag command.`,
      ESCAPE_HINT,
    ].join(' ');
  }
  const entry = market.plugins.find((p) => p && p.name === tagPlugin);
  const mismatches = [];
  if (plugin.version !== version) mismatches.push(`  ${dir}/.claude-plugin/plugin.json: ${plugin.version} (expected ${version})`);
  if (!entry) mismatches.push(`  .claude-plugin/marketplace.json: no entry named ${tagPlugin}`);
  else if (entry.version !== version) mismatches.push(`  .claude-plugin/marketplace.json [${tagPlugin}]: ${entry.version} (expected ${version})`);
  if (mismatches.length === 0) return null;
  return [
    `Manifest versions out of sync for tag ${tag} ${where}:`,
    ...mismatches,
    ``,
    `Update each file to ${version} and commit before tagging.`,
    ESCAPE_HINT,
  ].join('\n');
}

/** The reason to deny one release tag of the repository at `repoRoot`, or null. */
function tagDenial(repoRoot, { tag, commitish: named }) {
  const prefixMatch = tag.match(/^([a-z][a-z0-9-]*)--v/);
  const tagPlugin = prefixMatch ? prefixMatch[1] : null;
  const version = tag.replace(/^(?:[a-z][a-z0-9-]*--)?v/, '');

  const commitish = named ? resolveCommit(repoRoot, named) : null;
  const reader = makeTreeReader(repoRoot, commitish);
  const where = `in ${repoRoot}${commitish ? ` (at commit ${commitish})` : ''}`;

  if (tagPlugin && tagPlugin !== CORE_PLUGIN) return packTagDenial({ reader, tag, tagPlugin, version, where });

  const content = reader.read('CHANGELOG.md');
  if (content === null) return null; // No CHANGELOG at the resolved tree = nothing to gate (skips manifest check too)

  const versionRe = new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm');
  if (!versionRe.test(content)) {
    return [
      `CHANGELOG.md has no entry for ${tag} ${where}.`,
      `Run before tagging:`,
      // The bare version, not the tag: `--version aoforge--vX.Y.Z` would write `## [aoforge--vX.Y.Z]` (quick 34).
      `  node ~/.claude/aoforge/bin/aof-tools.cjs --cwd ${shellWord(repoRoot)} changelog update --version v${version}`,
      `Then commit the CHANGELOG update, then re-run the tag command.`,
      ESCAPE_HINT,
    ].join(' ');
  }

  // Manifest version-sync check.
  const pkg = parseJsonSafe(reader.read('package.json'));
  const plugin = parseJsonSafe(reader.read(PLUGIN_MANIFEST));
  const market = parseJsonSafe(reader.read('.claude-plugin/marketplace.json'));

  // Skip silently if any of the three are absent / unparseable — keeps hook a no-op for other repos.
  if (!pkg || !plugin || !market) return null;
  if (!Array.isArray(market.plugins) || market.plugins.length === 0) return null;

  const pluginName = plugin.name;
  const marketEntry =
    market.plugins.find((p) => p && p.name === pluginName) || market.plugins[0];

  const mismatches = [];
  if (pkg.version !== version) {
    mismatches.push(`  package.json: ${pkg.version} (expected ${version})`);
  }
  if (plugin.version !== version) {
    mismatches.push(`  ${PLUGIN_MANIFEST}: ${plugin.version} (expected ${version})`);
  }
  if (marketEntry && marketEntry.version !== version) {
    mismatches.push(`  .claude-plugin/marketplace.json [${marketEntry.name}]: ${marketEntry.version} (expected ${version})`);
  }

  if (mismatches.length === 0) return null;
  return [
    `Manifest versions out of sync for tag ${tag} ${where}:`,
    ...mismatches,
    ``,
    `Update each file to ${version} and commit before tagging.`,
    ESCAPE_HINT,
  ].join('\n');
}

/** The reason to deny the first release tag of `cmd` that fails, or null. */
function commandDenial(cmd, cwd) {
  for (const tagged of parseTagCommands(cmd)) {
    if (prefixAllows(tagged.inv.prefix, SKIP_VAR)) continue;
    try {
      const repoRoot = findRepoRoot(taggedDir(tagged.inv, cwd));
      const reason = repoRoot && tagDenial(repoRoot, tagged);
      if (reason) return reason;
    } catch {
      // This repository cannot be read, so it is not judged. The other invocations still are.
    }
  }
  return null;
}

function main() {
  if (process.env[SKIP_VAR] === '1') return;

  let input;
  try { input = JSON.parse(readStdin() || '{}'); } catch { return; }
  // `null`, an array or a string parses fine but is not a payload (TRD 63-05): exit 0 and say nothing.
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  if (input.tool_name !== 'Bash') return;

  const cmd = (input.tool_input && input.tool_input.command) || '';
  if (!cmd) return;

  let reason = null;
  try { reason = commandDenial(String(cmd), process.cwd()); } catch { return; } // never throw
  // Outside the try: under pre-bash, deny()'s process.exit is a throw that must reach the dispatcher.
  if (reason) deny(reason);
}

if (require.main === module) main();

module.exports = {
  main,
  parseTagCommand,
  makeTreeReader,
  resolveCommit,
  PLUGIN_MANIFEST,
};
