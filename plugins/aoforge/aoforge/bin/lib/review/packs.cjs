'use strict';

/**
 * review/packs.cjs — load the stack packs of an AOForge checkout with no Claude Code install (objective 84, TRD 84-08,
 * FND-03).
 *
 * A self-hosted runner has no runtime home and no SessionStart hook, so nothing may mirror the packs for it. The CI
 * recipe, in three lines:
 *   1. `mirrorCheckoutPacks({ checkoutRoot, stacksDir })` runs each pack's own `hooks/sync-pack.cjs`, the same script
 *      the plugin runs at session start, into `stacksDir`.
 *   2. Spawn `<checkout>/plugins/aoforge/aoforge/bin/aof-tools.cjs` with the returned `env`
 *      (`AOFORGE_STACKS_DIR` for pack discovery, `AOFORGE_CORE_LIB` so a mirrored pack finds core in this checkout).
 *   3. Which packs are active is still decided per project (config, profile `extends`, `select.runtime`); a repo that
 *      selects none gets none.
 *
 * Packs are found by their manifest, never by name: core names no pack. A pack that did not mirror is reported as an
 * `error` with the script's first stderr line. The sync script fails open (one stderr line, exit 0), so an exit code
 * alone proves nothing: a pack counts as mirrored only when its manifest is in place and the script said nothing about
 * skipping. Node built-ins only; the review boundary guard scans this file.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MANIFEST = 'aoforge-stack.json';
const SYNC_SCRIPT = path.join('hooks', 'sync-pack.cjs');
/** The marker the sync script writes to stderr when it skips a pack (pack-mirror.cjs fails open). */
const SKIPPED_MARKER = 'stack pack mirror skipped';
const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const DEFAULT_TIMEOUT_MS = 60000;

/** Absolute plugin directories under `<checkoutRoot>/plugins` that hold a pack manifest, sorted by name. */
function manifestDirs(checkoutRoot) {
  const plugins = path.join(path.resolve(checkoutRoot), 'plugins');
  let entries;
  try {
    entries = fs.readdirSync(plugins, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((ent) => ent.isDirectory() && fs.existsSync(path.join(plugins, ent.name, MANIFEST)))
    .map((ent) => path.join(plugins, ent.name))
    .sort();
}

/**
 * checkoutPackRoots(checkoutRoot) -> absolute pack directories, sorted: the plugin dirs holding both `aoforge-stack.json`
 * and `hooks/sync-pack.cjs`. A plugin dir without a manifest (core itself) is not a pack and is not listed.
 */
function checkoutPackRoots(checkoutRoot) {
  return manifestDirs(checkoutRoot).filter((root) => fs.existsSync(path.join(root, SYNC_SCRIPT)));
}

/** First non-empty line of `text`, trimmed; '' when there is none. */
function firstLine(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).find((line) => line !== '') || '';
}

/** The pack name from its manifest: `{ name }` when valid, else `{ error }`. */
function readPackName(root) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), 'utf8'));
  } catch (e) {
    return { error: `${MANIFEST} is unreadable: ${firstLine(e.message)}` };
  }
  if (manifest && typeof manifest.name === 'string' && NAME_PATTERN.test(manifest.name)) return { name: manifest.name };
  return { error: `${MANIFEST} has no valid name` };
}

/** Run one pack's own sync script with a minimal environment and judge the result. */
function mirrorOne({ root, stacksDir, home, timeoutMs }) {
  const parsed = readPackName(root);
  const name = parsed.name || path.basename(root);
  const script = path.join(root, SYNC_SCRIPT);
  if (!fs.existsSync(script)) return { name, root, status: 'error', detail: `${SYNC_SCRIPT} is missing` };

  // PATH, HOME, CLAUDE_PLUGIN_ROOT and AOFORGE_STACKS_DIR only: a runner's environment holds secrets this step never
  // needs, and a variable inherited from the parent could point the script at a different tree.
  const env = { CLAUDE_PLUGIN_ROOT: root, AOFORGE_STACKS_DIR: stacksDir };
  if (process.env.PATH !== undefined) env.PATH = process.env.PATH;
  if (home !== undefined) env.HOME = home;

  const r = spawnSync(process.execPath, [script], {
    env, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderrLine = firstLine(r.stderr);

  if (r.error) {
    const timedOut = r.error.code === 'ETIMEDOUT';
    return {
      name, root, status: 'error',
      detail: timedOut ? `${SYNC_SCRIPT} timed out after ${timeoutMs} ms` : `${SYNC_SCRIPT} did not run: ${firstLine(r.error.message)}`,
    };
  }
  if (r.status !== 0) {
    const how = r.status === null ? `was killed by ${r.signal}` : `exit ${r.status}`;
    return { name, root, status: 'error', detail: stderrLine ? `${how}: ${stderrLine}` : how };
  }
  // Fails open: exit 0 with a skip line means nothing was mirrored, even when an older copy sits at the destination.
  if (parsed.error || stderrLine.includes(SKIPPED_MARKER)) {
    return { name, root, status: 'error', detail: stderrLine || parsed.error };
  }
  if (!fs.existsSync(path.join(stacksDir, name, MANIFEST))) {
    return { name, root, status: 'error', detail: stderrLine || `${SYNC_SCRIPT} left no ${name}/${MANIFEST} in ${stacksDir}` };
  }
  return { name, root, status: 'mirrored', detail: path.join(stacksDir, name) };
}

/**
 * mirrorCheckoutPacks({ checkoutRoot, stacksDir, coreLib, home, timeoutMs })
 *   -> { stacksDir, env: { AOFORGE_STACKS_DIR, AOFORGE_CORE_LIB }, packs: [{ name, root, status, detail }] }
 *
 * `status` is `mirrored` or `error`; `detail` is the destination for a mirrored pack and the reason for an error.
 * `coreLib` defaults to this checkout's `bin/lib`, the directory a mirrored pack's own code needs to find core.
 * `home` defaults to this process's HOME. Never throws for one bad pack: it is reported and the others still mirror.
 * A plugin dir with a manifest but no sync script is reported too, so a pack is never silently left out.
 */
function mirrorCheckoutPacks({
  checkoutRoot, stacksDir, coreLib = path.join(__dirname, '..'), home = process.env.HOME, timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const dest = path.resolve(stacksDir);
  fs.mkdirSync(dest, { recursive: true });
  const packs = manifestDirs(checkoutRoot).map((root) => mirrorOne({ root, stacksDir: dest, home, timeoutMs }));
  return {
    stacksDir: dest,
    env: { AOFORGE_STACKS_DIR: dest, AOFORGE_CORE_LIB: coreLib },
    packs,
  };
}

module.exports = { checkoutPackRoots, mirrorCheckoutPacks };
