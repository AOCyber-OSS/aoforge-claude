'use strict';

/**
 * A hermetic PATH: one directory holding symlinks to only the tools a test names. FOR TESTS ONLY.
 *
 * A test that needs "no gh" (or no core binary) on PATH cannot lean on what /usr/bin or /bin happen to hold, and it
 * cannot drop every PATH directory that holds a gh either: GitHub's Ubuntu runner ships /usr/bin/gh, so the first
 * premise is false there and the second drops tar and gzip along with it (PR #185's CI: `spawnSync tar ENOENT`). A
 * macOS checkout keeps gh in Homebrew's directory, so neither shows up locally. toolDir() builds the PATH from nothing:
 *
 *   const tools = toolDir(path.join(root, 'tools'), ['node', 'tar', 'gzip']);
 *   spawnSync('tar', ['-xzf', archive, '-C', out], { env: { ...env, PATH: [fakeBin, tools].join(path.delimiter) } });
 *
 * Each tool is linked to where `command -v` finds it on the caller's PATH, at test time. `node` is the running node
 * (process.execPath), so a `#!/usr/bin/env node` script runs on the node that runs the test. A tool that cannot be
 * found throws, naming it: a missing tool fails as itself, never as an ENOENT further on. GNU tar runs `gzip` from
 * PATH for -z (bsdtar decompresses in-process), so an extraction needs both on every machine.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TOOL_NAME = /^[A-Za-z0-9_][A-Za-z0-9._+-]*$/;

/** Where `command -v <name>` finds `name` on `searchPath` (default the caller's PATH): an absolute path, or null. */
function whichTool(name, searchPath = process.env.PATH || '') {
  if (!TOOL_NAME.test(String(name))) throw new Error(`whichTool: not a tool name: ${name}`);
  const r = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8', env: { PATH: searchPath } });
  const found = r.status === 0 ? String(r.stdout || '').trim() : '';
  return found && path.isAbsolute(found) ? found : null;
}

/**
 * Creates `dir` (if missing) with one symlink per name in `names`, each to the tool `command -v` finds (`node`: the
 * running node), and returns `dir`. Throws when a tool is not on the caller's PATH. Nothing else is placed in `dir`.
 */
function toolDir(dir, names) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) {
    const target = name === 'node' ? process.execPath : whichTool(name);
    if (!target) throw new Error(`toolDir: ${name} is not on PATH (${process.env.PATH || ''}); the test needs it`);
    const link = path.join(dir, name);
    fs.rmSync(link, { force: true });
    fs.symlinkSync(target, link);
  }
  return dir;
}

module.exports = { whichTool, toolDir };
