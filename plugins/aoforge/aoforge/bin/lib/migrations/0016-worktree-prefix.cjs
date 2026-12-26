'use strict';

// Migration 0016 — move the old default workstream worktree prefix inside the project (quick 52).
//
// `workstreams.worktree_prefix` defaulted to `../{project}-ws-`, which put every workstream worktree beside the
// project, and templates/config.json wrote that default into every new project. The default is now
// `.claude/worktrees/ws-`. A config that still holds exactly the old default moves to it; any other value is the
// user's and stays. Only that value's text changes, so key order and formatting survive. Worktrees that already
// exist are not touched: workstreams.json records their paths.
//
//   detect   applies when config.json parses and `workstreams.worktree_prefix` is exactly the old default
//   apply    one value rewritten; idempotent. Dry run writes nothing.

const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const { planningRoot, planningRel } = require('../compat.cjs');

const OLD_PREFIX = '../{project}-ws-';
const NEW_PREFIX = '.claude/worktrees/ws-';
// A `"worktree_prefix": "<string>"` member: the key and separator, then the string literal.
const MEMBER_RE = /("worktree_prefix"\s*:\s*)("(?:[^"\\]|\\.)*")/g;

function parse(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

/**
 * The config text with `workstreams.worktree_prefix` moved to the new default, or null when there is nothing to do.
 * The key may appear elsewhere in the file, so a candidate counts only when it parses to exactly the original config
 * with that one value changed.
 */
function rewrite(text) {
  const config = parse(text);
  const section = config && config.workstreams;
  if (!section || section.worktree_prefix !== OLD_PREFIX) return null;
  const wanted = { ...config, workstreams: { ...section, worktree_prefix: NEW_PREFIX } };

  for (const m of text.matchAll(MEMBER_RE)) {
    if (parse(m[2]) !== OLD_PREFIX) continue;
    const at = m.index + m[1].length;
    const candidate = text.slice(0, at) + JSON.stringify(NEW_PREFIX) + text.slice(at + m[2].length);
    if (isDeepStrictEqual(parse(candidate), wanted)) return candidate;
  }
  return null;
}

function plan(root) {
  const file = path.join(planningRoot(root), 'config.json');
  let text;
  try { text = fs.readFileSync(file, 'utf-8'); } catch { return { file, next: null }; }
  return { file, next: rewrite(text) };
}

function detect(ctx) {
  const rel = planningRel(ctx.projectRoot, 'config.json');
  if (plan(ctx.projectRoot).next === null) {
    return { applies: false, reason: `${rel}: workstreams.worktree_prefix is not the old default ${OLD_PREFIX}` };
  }
  return {
    applies: true,
    reason: `${rel}: workstreams.worktree_prefix is the old default ${OLD_PREFIX}; ${NEW_PREFIX} keeps worktrees in the project`,
  };
}

function apply(ctx) {
  const rel = planningRel(ctx.projectRoot, 'config.json');
  const { file, next } = plan(ctx.projectRoot);
  if (next === null) return { changed: [], notes: detect(ctx).reason };
  if (!ctx.dryRun) fs.writeFileSync(file, next);
  return {
    changed: [rel],
    notes: `workstreams.worktree_prefix: ${OLD_PREFIX} -> ${NEW_PREFIX} (existing worktrees stay where they are)`,
  };
}

module.exports = {
  id: '0016',
  title: 'Provision workstream worktrees inside the project (.claude/worktrees/)',
  since: '3.2.0',
  safety: 'auto',
  detect,
  apply,
};
