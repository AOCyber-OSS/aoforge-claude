'use strict';

/**
 * Tests for changelog-on-tag.js PreToolUse hook
 *
 * Quick task 15: the hook previously validated CHANGELOG.md + the three
 * release manifests against the WORKING TREE unconditionally, even when the
 * gated `git tag -a vX.Y.Z <commit-ish>` command named a specific commit-ish.
 * Retroactive/backfill tagging of a historical commit was therefore judged
 * against the wrong tree. This suite locks in commit-ish-aware resolution:
 *
 *   - No commit-ish => working-tree behavior, byte-for-byte unchanged.
 *   - A commit-ish (either accepted position) => resolved via
 *     `git rev-parse --verify <c>^{commit}`; on success all four gated files
 *     are read via `git show <c>:<path>` instead of `fs`.
 *   - Unresolvable commit-ish => silent fallback to the working-tree reader.
 *     Never deny, never throw.
 *
 * Also locks in TRD 27-04-style invocation-aware detection (ported from
 * gate-commits.js via the shared stripHeredocs/stripQuoted helpers): a
 * command that merely MENTIONS a tag command inside quotes no longer fires
 * the gate.
 *
 * Harness: subprocess spawn with JSON piped to stdin, real throwaway git
 * fixture repos hand-built in os.tmpdir() via execFileSync (never Bash —
 * building repos from a Bash tool call would itself trip gate-commits.js).
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync, execFileSync } = require('child_process');

const HOOK_PATH = path.join(__dirname, 'changelog-on-tag.js');

// ---------------------------------------------------------------------------
// Fixture builder — hand-written, no generated/sampled data.
// ---------------------------------------------------------------------------

/** Hand-built manifest shapes. Only the fields the hook reads. */
function manifests(version, marketEntryVersion = version) {
  return {
    'package.json': JSON.stringify({ name: 'x', version }, null, 2),
    'plugins/aoforge/.claude-plugin/plugin.json': JSON.stringify({ name: 'aoforge', version }, null, 2),
    '.claude-plugin/marketplace.json': JSON.stringify({
      name: 'aocyber',
      version,
      plugins: [{ name: 'aoforge', version: marketEntryVersion }],
    }, null, 2),
    'CHANGELOG.md': `# Changelog\n\n## [${version}] - 2026-01-01\n\n- entry\n`,
  };
}

/**
 * Same shape as manifests(), but the CHANGELOG.md entry is for `tagVersion`
 * while the three manifest files carry `manifestVersion`. Needed whenever a
 * test wants the CHANGELOG check to PASS (entry matches the tag under test)
 * so the manifest-mismatch deny is the one that actually fires and can be
 * asserted on — using manifests(X) alone ties both checks to the same X and
 * the CHANGELOG check (which runs first) masks the manifest assertion.
 */
function manifestsForTag(tagVersion, manifestVersion, marketEntryVersion = manifestVersion) {
  const m = manifests(manifestVersion, marketEntryVersion);
  m['CHANGELOG.md'] = `# Changelog\n\n## [${tagVersion}] - 2026-01-01\n\n- entry\n`;
  return m;
}

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

/**
 * Returns { root, sha, cleanup }. `commitFiles` is committed; `worktreeFiles`
 * (optional) is then written on top WITHOUT committing, so the two trees
 * differ. `branches` (optional) are created pointing at the commit. `at` (optional) is the directory to build in.
 */
function mkRepo({ commitFiles, worktreeFiles, branches = [], at }) {
  if (at) fs.mkdirSync(at, { recursive: true });
  const root = fs.realpathSync(at || fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-on-tag-')));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.email=t@t', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', ...args,
  ], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  git('init', '-q', '.');
  writeTree(root, commitFiles);
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  const sha = git('rev-parse', 'HEAD');
  for (const b of branches) git('branch', b);
  if (worktreeFiles) writeTree(root, worktreeFiles); // uncommitted divergence
  return { root, sha, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// ---------------------------------------------------------------------------
// Assertion helpers
// ---------------------------------------------------------------------------

function runHook(payload, cwd, extraEnv = {}) {
  const env = { ...process.env, AOFORGE_SKIP_CHANGELOG_GATE: undefined, ...extraEnv };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  return spawnSync(process.execPath, [HOOK_PATH], {
    cwd, input: JSON.stringify(payload), encoding: 'utf-8', env,
  });
}

function isDeny(stdout) {
  if (!stdout || stdout.trim() === '') return false;
  try {
    const parsed = JSON.parse(stdout);
    return parsed.hookSpecificOutput &&
      parsed.hookSpecificOutput.permissionDecision === 'deny';
  } catch {
    return false;
  }
}

function isPassThrough(stdout) {
  return !stdout || stdout.trim() === '';
}

function denyReason(stdout) {
  return JSON.parse(stdout).hookSpecificOutput.permissionDecisionReason;
}

function tagCmd(tag, extra) {
  return `git tag -a ${tag} ${extra}`;
}

// ---------------------------------------------------------------------------
// Integration cases (subprocess, real git fixture repos)
// ---------------------------------------------------------------------------

describe('changelog-on-tag — commit-ish-aware tree resolution', () => {

  // 1. No commit-ish, working tree in sync => pass through (existing behavior)
  test('case 1: no commit-ish, working tree in sync => pass through', () => {
    const { root, cleanup } = mkRepo({ commitFiles: manifests('2.6.0') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: tagCmd('v2.6.0', '-m "release"'),
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 2. No commit-ish, working tree out of sync => deny citing working-tree values
  test('case 2: no commit-ish, working tree out of sync => deny citing working-tree values', () => {
    const { root, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0'),
      // CHANGELOG entry matches the tag so the (earlier) changelog check
      // passes and the manifest-mismatch deny is the one that actually fires.
      worktreeFiles: manifestsForTag('2.6.0', '2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: tagCmd('v2.6.0', '-m "release"'),
      } }, root);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      assert.match(denyReason(r.stdout), /2\.7\.0/);
    } finally { cleanup(); }
  });

  // 3. HEADLINE: commit-ish tree fully in sync, working tree disagrees => pass through
  test('case 3 (HEADLINE): commit-ish tree in sync, working tree disagrees => pass through', () => {
    const { root, sha, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0'),   // committed tree: all 2.6.0
      worktreeFiles: manifests('2.7.0'), // working tree:   all 2.7.0
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 ${sha} -m "release"`,
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 4. Commit-ish with a manifest mismatch => deny citing the COMMIT's values, names the commit-ish
  test('case 4: commit-ish manifest mismatch => deny citing commit values, not working tree', () => {
    const { root, sha, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0', '2.5.0'), // mirrors 556f8d3: marketplace entry stale
      worktreeFiles: manifests('2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 ${sha} -m "release"`,
      } }, root);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      const reason = denyReason(r.stdout);
      assert.match(reason, /2\.5\.0/);
      assert.doesNotMatch(reason, /2\.7\.0/);
      assert.match(reason, new RegExp(sha));
    } finally { cleanup(); }
  });

  // 5. Commit-ish with no CHANGELOG entry at that commit (working tree HAS it) => deny with changelog message
  test('case 5: commit-ish missing changelog entry => deny with changelog message', () => {
    const commitFiles = manifests('2.6.0');
    commitFiles['CHANGELOG.md'] = '# Changelog\n\n## [2.5.0] - 2026-01-01\n\n- entry\n';
    const { root, sha, cleanup } = mkRepo({
      commitFiles,
      worktreeFiles: manifests('2.6.0'), // working tree HAS the 2.6.0 entry
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 ${sha} -m "release"`,
      } }, root);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      assert.match(denyReason(r.stdout), /CHANGELOG\.md has no entry/);
    } finally { cleanup(); }
  });

  // 6. Commit-ish with CHANGELOG.md entirely absent at that commit => pass through (full return)
  test('case 6: CHANGELOG.md absent at commit => pass through (manifest check skipped too)', () => {
    const commitFiles = manifests('2.6.0', '9.9.9'); // manifest mismatch at commit
    delete commitFiles['CHANGELOG.md']; // never committed
    const { root, sha, cleanup } = mkRepo({ commitFiles });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 ${sha} -m "release"`,
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 7. `-m "release message"` + branch named "message" + no real commit-ish => pass through
  test('case 7: -m "release message" is not read as a commit-ish (discriminating)', () => {
    const { root, cleanup } = mkRepo({
      commitFiles: manifests('9.9.9'),   // stale tree, reachable as branch "message"
      worktreeFiles: manifests('2.6.0'), // working tree in sync with the tag
      branches: ['message'],
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'git tag -a v2.6.0 -m "release message"',
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 8. Commit-ish in trailing position => same result as leading position
  test('case 8: trailing-position commit-ish (tag -a <tag> -m <msg> <commit>) => pass through', () => {
    const { root, sha, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0'),
      worktreeFiles: manifests('2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 -m "release" ${sha}`,
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 9. `-u <keyid> <commit>` => keyid not read as the commit-ish
  test('case 9: -u <keyid> <commit> => keyid is not read as the commit-ish', () => {
    const { root, sha, cleanup } = mkRepo({
      // CHANGELOG entry matches the tag so the commit's manifest mismatch
      // (not the changelog check) is the one that fires and can be asserted on.
      commitFiles: manifestsForTag('2.6.0', '9.9.9'), // out of sync with the tag
      worktreeFiles: manifests('2.6.0'), // in sync with the tag
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 -u someone@example.com ${sha} -m "release"`,
      } }, root);
      // Correct parsing resolves `sha` as the commit-ish (out of sync) => deny.
      // If the keyid were misread as the commit-ish, it would fail rev-parse,
      // fall back to the in-sync working tree, and pass through instead.
      assert.ok(isDeny(r.stdout), `expected deny (proves keyid was skipped), got: ${r.stdout}`);
      const reason = denyReason(r.stdout);
      assert.match(reason, /9\.9\.9/);
      assert.doesNotMatch(reason, /someone@example\.com/);
    } finally { cleanup(); }
  });

  // 10. Unresolvable commit-ish + out-of-sync working tree => deny citing WORKING-TREE values
  test('case 10: unresolvable commit-ish falls back to working tree (proves fallback reads it)', () => {
    const { root, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0'),
      // CHANGELOG entry matches the tag so the manifest-mismatch deny fires.
      worktreeFiles: manifestsForTag('2.6.0', '2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'git tag -a v2.6.0 deadbeefdeadbeef -m "release"',
      } }, root);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      assert.match(denyReason(r.stdout), /2\.7\.0/);
    } finally { cleanup(); }
  });

  // 11. AOFORGE_SKIP_CHANGELOG_GATE=1 bypasses, both with and without a commit-ish
  test('case 11a: escape hatch bypasses without a commit-ish', () => {
    const { root, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0'),
      worktreeFiles: manifests('2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: tagCmd('v2.6.0', '-m "release"'),
      } }, root, { AOFORGE_SKIP_CHANGELOG_GATE: '1' });
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  test('case 11b: escape hatch bypasses with a commit-ish', () => {
    const { root, sha, cleanup } = mkRepo({
      commitFiles: manifests('2.6.0', '2.5.0'),
      worktreeFiles: manifests('2.7.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: `git tag -a v2.6.0 ${sha} -m "release"`,
      } }, root, { AOFORGE_SKIP_CHANGELOG_GATE: '1' });
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 12. Command separator stops the scan; behaves as no-commit-ish
  test('case 12: && separator stops the token scan; behaves as no-commit-ish', () => {
    const { root, cleanup } = mkRepo({
      commitFiles: manifests('1.0.0'),
      // CHANGELOG entry matches the tag so the manifest-mismatch deny fires.
      worktreeFiles: manifestsForTag('1.0.0', '2.6.0'),
    });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'git tag -a v1.0.0 && git push origin v1.0.0',
      } }, root);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      assert.match(denyReason(r.stdout), /2\.6\.0/);
    } finally { cleanup(); }
  });

  // 13. Command merely MENTIONING a tag command inside quotes => pass through (live-reproduced false positive)
  test('case 13: quoted mention of a tag command is not an invocation', () => {
    const { root, cleanup } = mkRepo({ commitFiles: manifests('2.6.0') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'echo "git tag -a v9.9.9 -m x"',
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 14. tool_name !== 'Bash' => pass through
  test('case 14: tool_name !== "Bash" => pass through', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-on-tag-nonbash-')));
    try {
      const r = runHook({ tool_name: 'Edit', tool_input: {
        command: 'git tag -a v9.9.9 -m x',
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  // 15. Non-semver tag => pass through
  test('case 15: non-semver tag => pass through', () => {
    const { root, cleanup } = mkRepo({ commitFiles: manifests('2.6.0') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'git tag -a release-1 -m "x"',
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 16. Repo with no CHANGELOG.md and no manifests => pass through (no-op for other repos)
  test('case 16: repo with no CHANGELOG.md and no manifests => pass through', () => {
    const { root, cleanup } = mkRepo({ commitFiles: { 'README.md': '# hi\n' } });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: {
        command: 'git tag -a v1.0.0 -m "x"',
      } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  // 17. Real history: v2.6.0 at 556f8d3 denies on the marketplace entry alone (conditional)
  const REPO_ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: __dirname, encoding: 'utf-8',
  }).trim();

  function hasCommit(sha) {
    try {
      execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: REPO_ROOT, stdio: 'ignore' });
      return true;
    } catch { return false; }
  }

  const commit556Present = hasCommit('556f8d3');

  // TRD 78-02: the hook reads one plugin manifest. 556f8d3 predates the objective 72 rename, so its tree has no
  // plugins/aoforge manifest and the version-sync check is skipped (the CHANGELOG check still ran and passed).
  test('case 17: real history — a pre-rename tree (v2.6.0 at 556f8d3) has no AOForge manifest: pass through', {
    skip: commit556Present ? false : 'commit 556f8d3 not present in this checkout',
  }, () => {
    const r = runHook({ tool_name: 'Bash', tool_input: {
      command: 'git tag -a v2.6.0 556f8d3 -m "release"',
    } }, REPO_ROOT);
    assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
  });

  // TRD 78-02: no second manifest path. A plugin manifest only under the pre-rename plugin directory is not read,
  // so mismatched versions there are not gated (the tree has no AOForge manifest).
  test('case 17b: a manifest only under the pre-rename plugin directory is not read', () => {
    const { LEGACY } = require('../aoforge/bin/lib/legacy-names.cjs');
    const files = manifestsForTag('3.1.0', '3.1.0');
    delete files['plugins/aoforge/.claude-plugin/plugin.json'];
    files[`plugins/${LEGACY.slug}/.claude-plugin/plugin.json`] = JSON.stringify({ name: LEGACY.slug, version: '0.0.1' }, null, 2);
    const { root, cleanup } = mkRepo({ commitFiles: files });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a v3.1.0 -m "x"' } }, root);
      assert.ok(isPassThrough(r.stdout), `expected pass-through, got: ${r.stdout}`);
    } finally { cleanup(); }
  });

  test('case 17c: the hook names exactly one manifest, the AOForge one', () => {
    const { PLUGIN_MANIFEST } = require('./changelog-on-tag.js');
    assert.equal(PLUGIN_MANIFEST, 'plugins/aoforge/.claude-plugin/plugin.json');
  });

});

// ---------------------------------------------------------------------------
// Unit cases — direct require of the exported parser
// ---------------------------------------------------------------------------

const { parseTagCommand } = require('./changelog-on-tag.js');

describe('changelog-on-tag — parseTagCommand()', () => {

  test('case 18: leading-position commit-ish', () => {
    assert.deepEqual(
      parseTagCommand('git tag -a v2.6.0 556f8d3 -m "x"'),
      { tag: 'v2.6.0', commitish: '556f8d3' },
    );
  });

  test('case 19: trailing-position commit-ish', () => {
    assert.deepEqual(
      parseTagCommand('git tag -a v2.6.0 -m "x" 556f8d3'),
      { tag: 'v2.6.0', commitish: '556f8d3' },
    );
  });

  test('case 20: no commit-ish, multi-word message', () => {
    assert.deepEqual(
      parseTagCommand('git tag -a v1.0.0 -m "multi word msg"'),
      { tag: 'v1.0.0', commitish: null },
    );
  });

  test('case 21: -u value-consuming flag does not eat the commit-ish', () => {
    const result = parseTagCommand('git tag -a v1.0.0 -u alice 556f8d3');
    assert.equal(result.commitish, '556f8d3');
  });

  test('case 22: quoted mention => null', () => {
    assert.equal(parseTagCommand('echo "git tag -a v9.9.9"'), null);
  });

});

// ---------------------------------------------------------------------------
// Objective 77 — `<plugin>--vX.Y.Z` tags (the form plugin dependency ranges resolve from)
// ---------------------------------------------------------------------------

describe('changelog-on-tag — prefixed release tags (objective 77)', () => {
  function packFiles(packVersion, entryVersion = packVersion, changelog = `## [${packVersion}]`) {
    const m = manifests('3.1.0');
    m['plugins/aoforge-stack-demo/.claude-plugin/plugin.json'] = JSON.stringify({ name: 'aoforge-stack-demo', version: packVersion });
    m['plugins/aoforge-stack-demo/CHANGELOG.md'] = `# Changelog\n\n${changelog} - 2026-10-15\n`;
    m['.claude-plugin/marketplace.json'] = JSON.stringify({
      name: 'aocyber', version: '3.1.0',
      plugins: [{ name: 'aoforge', version: '3.1.0' }, { name: 'aoforge-stack-demo', version: entryVersion }],
    });
    return m;
  }

  test('aoforge--vX.Y.Z is gated exactly like vX.Y.Z', () => {
    const { root, cleanup } = mkRepo({ commitFiles: manifests('3.1.0') });
    try {
      assert.ok(isPassThrough(runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a aoforge--v3.1.0 -m x' } }, root).stdout));
      assert.ok(isDeny(runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a aoforge--v3.1.1 -m x' } }, root).stdout));
    } finally { cleanup(); }
  });

  test('a pack tag passes when its CHANGELOG, plugin.json and marketplace entry agree', () => {
    const { root, cleanup } = mkRepo({ commitFiles: packFiles('1.0.0') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a aoforge-stack-demo--v1.0.0 -m x' } }, root);
      assert.ok(isPassThrough(r.stdout), r.stdout);
    } finally { cleanup(); }
  });

  test('a pack tag is denied on a missing CHANGELOG entry or a version mismatch, and never checks package.json', () => {
    let repo = mkRepo({ commitFiles: packFiles('1.0.0', '1.0.0', '## [0.9.0]') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a aoforge-stack-demo--v1.0.0 -m x' } }, repo.root);
      assert.ok(isDeny(r.stdout));
      assert.match(denyReason(r.stdout), /aoforge-stack-demo\/CHANGELOG\.md has no entry/);
    } finally { repo.cleanup(); }
    repo = mkRepo({ commitFiles: packFiles('1.0.0', '0.9.0') });
    try {
      const r = runHook({ tool_name: 'Bash', tool_input: { command: 'git tag -a aoforge-stack-demo--v1.0.0 -m x' } }, repo.root);
      assert.ok(isDeny(r.stdout));
      assert.match(denyReason(r.stdout), /marketplace\.json \[aoforge-stack-demo\]: 0\.9\.0/);
      assert.doesNotMatch(denyReason(r.stdout), /package\.json/);
    } finally { repo.cleanup(); }
  });
});

// ---------------------------------------------------------------------------
// Quick 34 — the printed fix must work as printed for every tag form. For `aoforge--vX.Y.Z` the
// hint used to pass the prefixed tag to `changelog update`, which wrote `## [aoforge--vX.Y.Z]`.
// ---------------------------------------------------------------------------

describe('changelog-on-tag — the CHANGELOG hint for prefixed tags (quick 34)', () => {
  const AOF_TOOLS = path.join(__dirname, '..', 'aoforge', 'bin', 'aof-tools.cjs');
  const GIT_FLAGS = ['-c', 'user.email=t@t', '-c', 'user.name=T', '-c', 'commit.gpgsign=false'];
  const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } });

  /** Manifests at 3.1.1 and a CHANGELOG that stops at 3.1.0. */
  function at311() {
    const m = manifests('3.1.1');
    m['CHANGELOG.md'] = '# Changelog\n\n## [3.1.0] - 2026-10-16\n\n- entry\n';
    return m;
  }

  test('aoforge--v3.1.1 is denied with a hint that passes the bare version', () => {
    const { root, cleanup } = mkRepo({ commitFiles: at311() });
    try {
      const r = runHook(bash('git tag -a aoforge--v3.1.1 -m x'), root);
      assert.ok(isDeny(r.stdout), r.stdout);
      const reason = denyReason(r.stdout);
      assert.ok(reason.includes('changelog update --version v3.1.1'), reason);
      assert.ok(!reason.includes('--version aoforge--v'), reason);
    } finally { cleanup(); }
  });

  test('the plain v3.1.1 deny reason, byte for byte', () => {
    const { root, cleanup } = mkRepo({ commitFiles: at311() });
    try {
      const r = runHook(bash('git tag -a v3.1.1 -m x'), root);
      assert.ok(isDeny(r.stdout), r.stdout);
      assert.equal(denyReason(r.stdout),
        `CHANGELOG.md has no entry for v3.1.1 in ${root}. Run before tagging: ` +
        `  node ~/.claude/aoforge/bin/aof-tools.cjs --cwd ${root} changelog update --version v3.1.1 ` +
        'Then commit the CHANGELOG update, then re-run the tag command. ' +
        'Escape hatch: `AOFORGE_SKIP_CHANGELOG_GATE=1 git tag …` (the assignment on the tag command itself).');
    } finally { cleanup(); }
  });

  test('a pack tag deny names the pack CHANGELOG and the ## [version] heading', () => {
    const files = manifests('3.1.0');
    files['plugins/aoforge-stack-demo/.claude-plugin/plugin.json'] = JSON.stringify({ name: 'aoforge-stack-demo', version: '1.0.0' });
    files['plugins/aoforge-stack-demo/CHANGELOG.md'] = '# Changelog\n\n## [0.9.0] - 2026-10-01\n\n- old\n';
    files['.claude-plugin/marketplace.json'] = JSON.stringify({
      name: 'aocyber', version: '3.1.0',
      plugins: [{ name: 'aoforge', version: '3.1.0' }, { name: 'aoforge-stack-demo', version: '1.0.0' }],
    });
    const { root, cleanup } = mkRepo({ commitFiles: files });
    try {
      const r = runHook(bash('git tag -a aoforge-stack-demo--v1.0.0 -m x'), root);
      assert.ok(isDeny(r.stdout), r.stdout);
      const reason = denyReason(r.stdout);
      assert.ok(reason.includes('plugins/aoforge-stack-demo/CHANGELOG.md'), reason);
      assert.ok(reason.includes('## [1.0.0]'), reason);
    } finally { cleanup(); }
  });

  test('end to end: running the hinted changelog update and committing makes aoforge--v3.1.1 pass', () => {
    const { root, cleanup } = mkRepo({ commitFiles: at311() });
    try {
      const cmd = 'git tag -a aoforge--v3.1.1 -m x';
      const first = runHook(bash(cmd), root);
      assert.ok(isDeny(first.stdout), first.stdout);
      const m = /--version (\S+)/.exec(denyReason(first.stdout));
      assert.ok(m, denyReason(first.stdout));
      const upd = spawnSync(process.execPath, [AOF_TOOLS, '--cwd', root, 'changelog', 'update', '--version', m[1]], { encoding: 'utf-8' });
      assert.equal(upd.status, 0, upd.stderr);
      execFileSync('git', [...GIT_FLAGS, 'commit', '-qam', 'docs: changelog'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
      const second = runHook(bash(cmd), root);
      assert.ok(isPassThrough(second.stdout), second.stdout);
    } finally { cleanup(); }
  });
});

// ---------------------------------------------------------------------------
// Quick 37 — this repository's own release tags. The gate reads the working tree when the tag
// command names no commit, so every tag a release of the current versions pushes must pass here.
// ---------------------------------------------------------------------------

describe('this repository: release tags pass the gate (quick 37)', () => {
  // hooks/ -> plugins/aoforge/ -> plugins/ -> the repository root.
  const REPO = path.join(__dirname, '..', '..', '..');
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));
  const packs = () => fs.readdirSync(path.join(REPO, 'plugins'))
    .filter((d) => /^aoforge-stack-/.test(d) && fs.existsSync(path.join(REPO, 'plugins', d, '.claude-plugin', 'plugin.json')))
    .sort()
    .map((d) => ({ dir: d, ...readJson(`plugins/${d}/.claude-plugin/plugin.json`) }));

  test('19: v<core>, aoforge--v<core> and every <pack>--v<version> are allowed against the working tree', () => {
    const core = readJson('package.json').version;
    const found = packs();
    assert.ok(found.length >= 2, `expected the flutter and web packs, found ${found.map((p) => p.dir).join(', ')}`);
    const tags = [`v${core}`, `aoforge--v${core}`, ...found.map((p) => `${p.name}--v${p.version}`)];
    for (const tag of tags) {
      const r = runHook({ tool_name: 'Bash', tool_input: { command: `git tag -a ${tag} -m x` } }, REPO);
      assert.equal(r.status, 0, `${tag}: ${r.stderr}`);
      assert.ok(!isDeny(r.stdout), `${tag} denied: ${isDeny(r.stdout) ? denyReason(r.stdout) : r.stdout}`);
    }
  });

  test('19b (quick 58): a version with no CHANGELOG entry is denied here by the plain, cd and -C forms', () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-on-tag-outside-')));
    try {
      const forms = [
        ['git tag -a v999.0.0 -m x', REPO],
        [`cd ${REPO} && git tag -a v999.0.0 -m x`, outside],
        [`git -C ${REPO} tag -a v999.0.0 -m x`, outside],
      ];
      for (const [command, cwd] of forms) {
        const r = runHook({ tool_name: 'Bash', tool_input: { command } }, cwd);
        assert.ok(isDeny(r.stdout), `${command} from ${cwd}: expected deny, got: ${r.stdout}`);
        assert.match(denyReason(r.stdout), /CHANGELOG\.md has no entry for v999\.0\.0/);
      }
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });

  test('20: 3.1.0 and both packs\' 1.0.0 carry their release date, 2026-10-17', () => {
    const heading = (rel, version) => {
      const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
      const line = text.split('\n').find((l) => l.startsWith(`## [${version}]`));
      assert.equal(line, `## [${version}] - 2026-10-17`, `${rel}: ${line}`);
    };
    heading('CHANGELOG.md', '3.1.0');
    heading('plugins/aoforge-stack-flutter/CHANGELOG.md', '1.0.0');
    heading('plugins/aoforge-stack-web/CHANGELOG.md', '1.0.0');
  });
});

// ---------------------------------------------------------------------------
// Quick 58 — the gate judges the repository the command tags, accepts its inline bypass, judges every
// tag invocation and leaves pre-release tags alone.
//
// Two repositories side by side: `gated` keeps a CHANGELOG that stops at 9.9.8 (so v9.9.9 is denied there) and
// `plain` keeps none (so every tag passes there). The verdict therefore says which one was judged.
// ---------------------------------------------------------------------------

const CHANGELOG_998 = '# Changelog\n\n## [9.9.8] - 2026-01-01\n\n- entry\n';
const CHANGELOG_999 = '# Changelog\n\n## [9.9.9] - 2026-01-02\n\n- entry\n\n## [9.9.8] - 2026-01-01\n\n- entry\n';
const BYPASS = 'AOFORGE_SKIP_CHANGELOG_GATE=1';

function mkWorkspace({ gatedName = 'gated' } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'changelog-on-tag-ws-')));
  const gated = mkRepo({ at: path.join(base, gatedName), commitFiles: { 'CHANGELOG.md': CHANGELOG_998 } });
  const plain = mkRepo({ at: path.join(base, 'plain'), commitFiles: { 'README.md': '# plain\n' } });
  return {
    base,
    gated: gated.root,
    gatedSha: gated.sha,
    plain: plain.root,
    plainSha: plain.sha,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

const run = (command, cwd, env) => runHook({ tool_name: 'Bash', tool_input: { command } }, cwd, env);

function assertDenied(command, cwd, version = '9.9.9', env = {}) {
  const r = run(command, cwd, env);
  assert.equal(r.status, 0, `${command}: ${r.stderr}`);
  assert.ok(isDeny(r.stdout), `${command}: expected deny, got: ${r.stdout || 'pass-through'}`);
  const reason = denyReason(r.stdout);
  assert.ok(reason.includes(`has no entry for v${version}`), `${command}: ${reason}`);
  return reason;
}

function assertAllowed(command, cwd, env = {}) {
  const r = run(command, cwd, env);
  assert.equal(r.status, 0, `${command}: ${r.stderr}`);
  assert.ok(isPassThrough(r.stdout), `${command}: expected pass-through, got: ${r.stdout}`);
}

describe('changelog-on-tag — the repository a `cd` leads to (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('cd into a repository without a CHANGELOG: its tag is not judged by the session repository', () => {
    assertAllowed(`cd ${ws.plain} && git tag -a v9.9.9 -m x`, ws.gated);
  });

  test('cd into a gated repository: its tag is denied from a session in another one', () => {
    assertDenied(`cd ${ws.gated} && git tag -a v9.9.9 -m x`, ws.plain);
  });

  test('every literal form of cd reaches the tagged repository', () => {
    const tag = 'git tag -a v9.9.9 -m x';
    for (const command of [
      `cd ${ws.gated}; ${tag}`,
      `cd ${ws.gated}\n${tag}`,
      `cd '${ws.gated}' && ${tag}`,
      `cd "${ws.gated}" && ${tag}`,
      `cd ../gated && ${tag}`,
      `cd ${ws.base} && cd gated && ${tag}`,
      `cd -- ${ws.gated} && ${tag}`,
      `cd -P ${ws.gated} && ${tag}`,
      `cd ${ws.gated} >/dev/null 2>&1 && ${tag}`,
      `cd ${ws.gated} || exit 1\n${tag}`,
      `cd ${ws.gated} && git fetch -q 2>&1 | tail -1; ${tag}`,
      `(cd ${ws.gated} && ${tag})`,
    ]) assertDenied(command, ws.plain);
    assertDenied(`cd ~/gated && ${tag}`, ws.plain, '9.9.9', { HOME: ws.base });
    assertDenied(`cd && cd gated && ${tag}`, ws.plain, '9.9.9', { HOME: ws.base });
  });

  test('a session outside any repository still judges the repository it cds into', () => {
    assertDenied(`cd ${ws.gated} && git tag -a v9.9.9 -m x`, ws.base);
  });

  test('a cd that does not reach the tag is not applied', () => {
    const tag = 'git tag -a v9.9.9 -m x';
    for (const command of [
      `(cd ${ws.plain} && true) && ${tag}`,
      `(cd ${ws.plain}); ${tag}`,
      `cd ${ws.plain} | cat; ${tag}`,
      `cd ${ws.plain} & ${tag}`,
      `cd ${ws.plain} 2>&1 | cat; ${tag}`,
      `echo cd ${ws.plain} && ${tag}`,
      `echo "cd ${ws.plain} && x" && ${tag}`,
      `cat <<'EOF'\ncd ${ws.plain}\nEOF\n${tag}`,
      `${tag} && cd ${ws.plain}`,
    ]) assertDenied(command, ws.gated);
  });

  test('a cd after || is the failure path and is not applied', () => {
    const tag = 'git tag -a v9.9.9 -m x';
    assertDenied(`true || cd ${ws.plain}; ${tag}`, ws.gated);
    assertDenied(`cd ${ws.gated} || cd ${ws.plain}; ${tag}`, ws.plain);
  });

  test('a directory that cannot be resolved falls back to the session directory', () => {
    const tag = 'git tag -a v9.9.9 -m x';
    for (const command of [
      `cd "$WORK" && ${tag}`,
      `cd $(mktemp -d) && ${tag}`,
      `cd ${ws.base}/no-such-dir; ${tag}`,
      `cd ${ws.plain} && cd - && ${tag}`,
      `git -C "$REPO" tag -a v9.9.9 -m x`,
      `git -C ${ws.base}/no-such-dir tag -a v9.9.9 -m x`,
    ]) assertDenied(command, ws.gated);
  });

  test('an absolute operand after an unresolvable one is still resolved', () => {
    assertAllowed(`cd "$WORK" && git -C ${ws.plain} tag -a v9.9.9 -m x`, ws.gated);
    assertAllowed(`cd "$WORK"; cd ${ws.plain} && git tag -a v9.9.9 -m x`, ws.gated);
  });
});

describe('changelog-on-tag — `git -C <repo> tag` (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('a gated repository named by -C is denied from a session in another one', () => {
    assertDenied(`git -C ${ws.gated} tag -a v9.9.9 -m x`, ws.plain);
    assertDenied(`git -C '${ws.gated}' tag v9.9.9`, ws.plain);
  });

  test('a repository without a CHANGELOG named by -C passes from a gated session', () => {
    assertAllowed(`git -C ${ws.plain} tag -a v9.9.9 -m x`, ws.gated);
  });

  test('relative and chained -C operands resolve as git resolves them, after any cd', () => {
    assertDenied(`cd ${ws.base} && git -C gated tag -a v9.9.9 -m x`, ws.plain);
    assertDenied(`git -C ${ws.base} -C gated tag -a v9.9.9 -m x`, ws.plain);
    assertDenied(`git -C ../gated tag -a v9.9.9 -m x`, ws.plain);
  });

  test('other global flags do not hide the invocation, and --git-dir=<repo>/.git names the repository', () => {
    assertDenied(`git --no-pager -C ${ws.gated} tag v9.9.9`, ws.plain);
    assertDenied(`git -c tag.gpgsign=false -C ${ws.gated} tag v9.9.9`, ws.plain);
    assertDenied(`git --git-dir=${ws.gated}/.git tag v9.9.9`, ws.plain);
  });

  test('a -C operand spelled `git` is a directory, not a second git command', () => {
    const own = mkWorkspace();
    try {
      mkRepo({ at: path.join(own.gated, 'git'), commitFiles: { 'README.md': '# nested\n' } });
      assertAllowed('git -C git tag -a v9.9.9 -m x', own.gated);
    } finally { own.cleanup(); }
  });

  test('a commit-ish is read from the repository -C names', () => {
    const own = mkWorkspace();
    try {
      writeTree(own.gated, { 'CHANGELOG.md': CHANGELOG_999 }); // the working tree has the entry, the commit does not
      assertAllowed(`git -C ${own.gated} tag -a v9.9.9 -m x`, own.plain);
      const reason = assertDenied(`git -C ${own.gated} tag -a v9.9.9 ${own.gatedSha} -m x`, own.plain);
      assert.ok(reason.includes(`(at commit ${own.gatedSha})`), reason);
    } finally { own.cleanup(); }
  });
});

describe('changelog-on-tag — the inline bypass (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('the assignment prefix on the tag command itself skips it, optionally after env', () => {
    for (const command of [
      `${BYPASS} git tag -a v9.9.9 -m x`,
      `env ${BYPASS} git tag -a v9.9.9 -m x`,
      `FOO=1 ${BYPASS} git tag v9.9.9`,
      `cd ${ws.gated} && ${BYPASS} git tag -a v9.9.9 -m x && git push origin v9.9.9`,
      `${BYPASS} git -C ${ws.gated} tag -a v9.9.9 -m x`,
      `${BYPASS} /usr/bin/git tag v9.9.9`,
    ]) assertAllowed(command, ws.gated);
  });

  test('any other appearance of the variable does not count', () => {
    for (const command of [
      `export ${BYPASS}; git tag -a v9.9.9 -m x`,
      `${BYPASS}; git tag -a v9.9.9 -m x`,
      `${BYPASS} true && git tag -a v9.9.9 -m x`,
      `echo ${BYPASS} && git tag -a v9.9.9 -m x`,
      `echo "${BYPASS} git tag v9.9.9" && git tag v9.9.9`,
      `cat <<'EOF'\n${BYPASS} git tag v9.9.9\nEOF\ngit tag v9.9.9`,
      `git tag -a v9.9.9 -m "${BYPASS}"`,
      `AOFORGE_SKIP_CHANGELOG_GATE=0 git tag v9.9.9`,
      `${BYPASS} AOFORGE_SKIP_CHANGELOG_GATE=0 git tag v9.9.9`,
    ]) assertDenied(command, ws.gated);
  });

  test('it skips that invocation only', () => {
    assertDenied(`${BYPASS} git tag v9.9.9 && git tag v9.9.7`, ws.gated, '9.9.7');
    assertDenied(`git tag v9.9.9 && ${BYPASS} git tag v9.9.7`, ws.gated, '9.9.9');
  });
});

describe('changelog-on-tag — every tag invocation is judged (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('a passing first tag does not wave a failing second one through', () => {
    assertDenied('git tag -a v9.9.8 -m ok && git tag -a v9.9.9 -m x', ws.gated);
    assertDenied(`git -C ${ws.plain} tag v9.9.9; cd ${ws.gated} && git tag v9.9.9`, ws.plain);
    assertDenied(`git tag -l 'v9*'; git tag v9.9.9`, ws.gated);
  });
});

describe('changelog-on-tag — pre-release tags are not judged (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('vX.Y.Z-<suffix> passes, for plain, prefixed and pack tags', () => {
    for (const command of [
      'git tag -a v9.9.9-rc.1 -m x',
      `git tag v9.9.9-rc.1 ${ws.gatedSha}`,
      'git tag aoforge--v9.9.9-rc.1',
      'git tag -a aoforge-stack-demo--v9.9.9-rc.1 -m x',
      'git tag -a v9.9.9-dryrun-4242 -m x',
    ]) assertAllowed(command, ws.gated);
  });

  test('a release tag beside a pre-release one is still judged', () => {
    assertDenied('git tag v9.9.9-rc.1 && git tag v9.9.9', ws.gated);
  });

  test('the reported command: cd into a repository without a CHANGELOG, then an rc tag on a commit', () => {
    assertAllowed(`cd ${ws.plain} && git tag -a v0.59.3-rc.1 ${ws.plainSha} -m x`, ws.gated);
  });
});

describe('changelog-on-tag — the deny message names what it judged (quick 58)', () => {
  const AOF_TOOLS = path.join(__dirname, '..', 'aoforge', 'bin', 'aof-tools.cjs');

  test('it names the tagged repository, aims the fix at it and shows the inline prefix', () => {
    const ws = mkWorkspace();
    try {
      const reason = assertDenied(`git -C ${ws.gated} tag -a v9.9.9 -m x`, ws.plain);
      assert.ok(reason.includes(`has no entry for v9.9.9 in ${ws.gated}.`), reason);
      assert.ok(reason.includes(`aof-tools.cjs --cwd ${ws.gated} changelog update --version v9.9.9`), reason);
      assert.ok(reason.includes(`\`${BYPASS} git tag …\``), reason);
    } finally { ws.cleanup(); }
  });

  test('a path with a space is quoted in the fix, and the fix works as printed from the other repository', () => {
    const ws = mkWorkspace({ gatedName: 'gated repo' });
    try {
      const command = `cd '${ws.gated}' && git tag -a v9.9.9 -m x`;
      const reason = assertDenied(command, ws.plain);
      const fix = /node ~\/\.claude\/aoforge\/bin\/aof-tools\.cjs (.+? --version v\S+)/.exec(reason);
      assert.ok(fix, reason);
      assert.ok(fix[1].startsWith(`--cwd '${ws.gated}' `), reason);
      // Run the printed arguments through a shell, as the reader would, from the session's repository.
      const upd = spawnSync('/bin/sh', ['-c', `'${process.execPath}' '${AOF_TOOLS}' ${fix[1]}`], { cwd: ws.plain, encoding: 'utf-8' });
      assert.equal(upd.status, 0, upd.stderr);
      assert.match(fs.readFileSync(path.join(ws.gated, 'CHANGELOG.md'), 'utf8'), /^## \[9\.9\.9\]/m);
      assertAllowed(command, ws.plain);
    } finally { ws.cleanup(); }
  });

  test('a manifest mismatch names the repository too', () => {
    const { root, cleanup } = mkRepo({ commitFiles: manifestsForTag('2.6.0', '2.5.0') });
    const ws = mkWorkspace();
    try {
      const r = run(`cd ${root} && git tag -a v2.6.0 -m x`, ws.plain);
      assert.ok(isDeny(r.stdout), `expected deny, got: ${r.stdout}`);
      const reason = denyReason(r.stdout);
      assert.ok(reason.includes(`out of sync for tag v2.6.0 in ${root}:`), reason);
      assert.ok(reason.includes(`\`${BYPASS} git tag …\``), reason);
    } finally { cleanup(); ws.cleanup(); }
  });
});

describe('changelog-on-tag — unchanged matching, and no throw (quick 58)', () => {
  let ws;
  before(() => { ws = mkWorkspace(); });
  after(() => ws.cleanup());

  test('forms the gate already caught are still caught', () => {
    for (const command of [
      '/usr/bin/git tag v9.9.9',
      '\\git tag v9.9.9',
      'x=`git tag v9.9.9`',
      'command git tag -a v9.9.9 -m x',
      'git tag -a -m x v9.9.9',
      'git tag -a v9.9.9 2>&1 | tail -1',
      'git tag v9.9.9;git push origin v9.9.9',
    ]) assertDenied(command, ws.gated);
  });

  test('an unquoted command substitution as the -m value does not hide the tag', () => {
    assertDenied('git tag -a -m $(date +%s) v9.9.9', ws.gated);
    assertDenied('git tag -m $(date +%s) v9.9.9 && git push origin v9.9.9', ws.gated);
    assertDenied('x=$(git tag -m x v9.9.9)', ws.gated);
  });

  test('a backslash continuation is one command', () => {
    assertDenied('git tag -a \\\n  v9.9.9 -m x', ws.gated);
  });

  test('listing and deleting a tag are not creating one', () => {
    assertAllowed('git tag -d v9.9.9', ws.gated);
    assertAllowed('git tag -l v9.9.9', ws.gated);
  });

  test('a CHANGELOG.md that cannot be read is not judged: exit 0 and silent', () => {
    const own = mkWorkspace();
    try {
      fs.mkdirSync(path.join(own.plain, 'CHANGELOG.md'));
      const r = run('git tag v9.9.9', own.plain);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, '');
      assert.ok(isPassThrough(r.stdout), r.stdout);
    } finally { own.cleanup(); }
  });
});
