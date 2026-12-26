'use strict';

// doc-refs.cjs — the single resolver for stale command references (objective 38, TRD 38-01).
//
// Command-rename knowledge lives in exactly one place: skill-route.cjs's DEPRECATION_MAP
// (renamed commands) and REMOVED_COMMANDS (commands dropped with no replacement). This module
// imports both and declares no mapping of its own — every later TRD in objective 38 (38-07 doc
// staleness gate, 38-08 migration, 38-09 CI test) calls resolveToken/scanText/rewriteText here
// rather than re-declaring rename logic.
//
// One command form is read: `/<namespace>:<name>`, where the namespace is NAMES.slug. Text typed
// under any other namespace is not an AOForge command reference and is never a finding.
//
// CommonJS, synchronous fs, no new npm dependencies (runtime model, TRD 38-01).

const fs = require('fs');
const path = require('path');
const { DEPRECATION_MAP, REMOVED_COMMANDS } = require('./skill-route.cjs');
const { NAMES } = require('./legacy-names.cjs');
const { escapeRegExp } = require('./text-escape.cjs');
const { WORKTREE_BASE } = require('./worktree-base.cjs');

class DocRefsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DocRefsError';
  }
}

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// The namespace a command reference is typed under: the current one only (TRD 78-02).
const NAMESPACES = Object.freeze([NAMES.slug]);

// Slash-anchored: matches "/<namespace>:name" only when the leading "/" is not itself preceded
// by an identifier character, so a token can never be torn out of a larger word. Capture group 2
// is "the token" everywhere in this module — the bare command name, greedy over [a-z0-9-]+, so
// "/aoforge:progress-bar" captures "progress-bar", never "progress".
const TOKEN_RE = new RegExp(
  `(?<![A-Za-z0-9_])\\/(${NAMESPACES.map(escapeRegExp).join('|')}):([a-z][a-z0-9-]*)`,
  'g',
);

const IGNORE_START = 'doc-refs:ignore-start';
const IGNORE_END = 'doc-refs:ignore-end';

// ─── resolveToken ───────────────────────────────────────────────────────────────

/**
 * Classify one (prefix, name) pair. Only the current namespace is a command reference, so any
 * other prefix is `ok` (nothing to report). Precedence for the current namespace (must_haves
 * truth 2): removed -> renamed -> unknown (only when liveSkills is given and lacks the name) -> ok.
 */
function resolveToken(prefix, name, { liveSkills } = {}) {
  if (!NAMESPACES.includes(prefix)) {
    return { kind: 'ok', replacement: null };
  }
  if (REMOVED_COMMANDS.includes(name)) {
    return { kind: 'removed', replacement: null };
  }
  if (hasOwn(DEPRECATION_MAP, name)) {
    return { kind: 'renamed', replacement: NAMES.commandNs + DEPRECATION_MAP[name] };
  }
  if (liveSkills && !liveSkills.has(name)) {
    return { kind: 'unknown', replacement: null };
  }
  return { kind: 'ok', replacement: null };
}

/** Every command token in `text`, in text order: [{index, full, prefix, name}]. */
function _tokens(text) {
  const tokens = [];
  const re = new RegExp(TOKEN_RE.source, 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    tokens.push({ index: m.index, full: m[0], prefix: m[1], name: m[2] });
  }
  return tokens;
}

// ─── shared scan plumbing (scanText + rewriteText walk the same token stream) ────

// 0-based character offset each line starts at. lineStarts.length === text.split('\n').length,
// so line index i pairs with rawLines[i] from the same split.
function _lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

// Binary search for the last line start <= offset -> 0-based line index.
function _lineIndexForOffset(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Which 0-based line indices fall inside a doc-refs:ignore-start/ignore-end region
 * (inclusive of both marker lines). Markers are matched by substring on any line, so they
 * work inside Markdown, YAML or JS comments alike. Throws DocRefsError if a region is
 * never closed.
 */
function _ignoredLines(rawLines) {
  const ignored = new Set();
  let openLine = -1;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const hasStart = line.includes(IGNORE_START);
    const hasEnd = line.includes(IGNORE_END);
    if (openLine === -1 && hasStart) {
      ignored.add(i);
      openLine = i;
      if (hasEnd) openLine = -1; // start and end on the same line
      continue;
    }
    if (openLine !== -1) {
      ignored.add(i);
      if (hasEnd) openLine = -1;
    }
  }
  if (openLine !== -1) {
    throw new DocRefsError(
      `Unclosed ${IGNORE_START} (no matching ${IGNORE_END}) starting at line ${openLine + 1}`,
    );
  }
  return ignored;
}

// ─── scanText ────────────────────────────────────────────────────────────────────

/**
 * Every non-ok token in `text`, with 1-based line/col. Lines inside an ignore region are
 * skipped entirely (an unclosed ignore-start throws DocRefsError before anything is returned).
 * `liveSkills` classifies a token whose name is not a live skill as unknown; without it,
 * unknown is never reported.
 */
function scanText(text, { liveSkills } = {}) {
  const rawLines = text.split('\n');
  const ignored = _ignoredLines(rawLines);
  const lineStarts = _lineStarts(text);
  const results = [];
  for (const t of _tokens(text)) {
    const lineIdx = _lineIndexForOffset(lineStarts, t.index);
    if (ignored.has(lineIdx)) continue;
    const { kind, replacement } = resolveToken(t.prefix, t.name, { liveSkills });
    if (kind === 'ok') continue;
    results.push({
      line: lineIdx + 1,
      col: t.index - lineStarts[lineIdx] + 1,
      token: t.name,
      kind,
      replacement,
    });
  }
  return results;
}

// ─── rewriteText ─────────────────────────────────────────────────────────────────

/**
 * Rewrites `renamed` tokens in place; leaves `removed` tokens and ignore regions
 * byte-identical, and preserves every other byte (line endings included) by only ever
 * slicing the original string around matched spans. Idempotent: a second pass over the
 * output has zero changes. A token is never unknown here (no live-skill set is consulted).
 */
function rewriteText(text) {
  const rawLines = text.split('\n');
  const ignored = _ignoredLines(rawLines);
  const lineStarts = _lineStarts(text);
  const changes = [];
  const removed = [];
  let result = '';
  let cursor = 0;
  for (const t of _tokens(text)) {
    if (t.index < cursor) continue;
    const lineIdx = _lineIndexForOffset(lineStarts, t.index);
    if (ignored.has(lineIdx)) continue;
    const { kind, replacement } = resolveToken(t.prefix, t.name);
    if (kind === 'removed') {
      removed.push({ token: t.name, line: lineIdx + 1 });
      continue;
    }
    if (kind === 'renamed') {
      result += text.slice(cursor, t.index);
      result += replacement;
      cursor = t.index + t.full.length;
      changes.push({ from: t.full, to: replacement, line: lineIdx + 1 });
    }
    // ok/unknown (unknown cannot occur here — no liveSkills is passed): leave untouched.
  }
  result += text.slice(cursor);
  return { text: result, changes, removed };
}

// ─── scanLegacyAgentPaths ────────────────────────────────────────────────────────
//
// Objective 44 (AUT-03, TRD 44-08). Agents ship inside the plugin, and a typed subagent gets
// its definition as the system prompt; global-upgrade moves the legacy home-directory copies
// into a backup. A spawn prompt telling an agent to read "<home>/.claude/agents/<name>.md"
// therefore spends a turn on a Read that fails. This matches a concrete <name>.md, with or
// without a leading "@"; a glob naming the legacy location ("agents/df-*") never matches.
//
// Deliberately NOT part of scanText/rewriteText: those power migration 0007's rewrite, which
// must never touch agent paths. The CI gate (doc-refs.repo.test.cjs tests 11-14) calls this.
const LEGACY_AGENT_PATH_RE = /@?~\/\.claude\/agents\/[A-Za-z0-9_-]+\.md/g;

/** Every legacy agent-path token in `text`: [{line, token}], 1-based lines (as scanText). */
function scanLegacyAgentPaths(text) {
  const results = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const re = new RegExp(LEGACY_AGENT_PATH_RE.source, 'g');
    let m;
    while ((m = re.exec(lines[i])) !== null) {
      results.push({ line: i + 1, token: m[0] });
    }
  }
  return results;
}

// ─── liveSkillNames ──────────────────────────────────────────────────────────────

/** Subdirectory names of `skillsDir` that contain a SKILL.md file. */
function liveSkillNames(skillsDir) {
  const names = new Set();
  let entries;
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    return names;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (fs.existsSync(path.join(skillsDir, e.name, 'SKILL.md'))) names.add(e.name);
  }
  return names;
}

// ─── walkFiles ───────────────────────────────────────────────────────────────────

// Tiny glob -> RegExp: supports "**/" (zero or more path segments), a trailing "**" (the
// rest of the path, including slashes), "*" (anything but a slash) and literal segments.
// The include/exclude lists this module is called with are fixed and repo-authored, so
// nothing beyond these three shapes is needed.
function _globToRegExp(glob) {
  let re = '';
  let i = 0;
  while (i < glob.length) {
    if (glob.startsWith('**/', i)) {
      re += '(?:.*/)?';
      i += 3;
      continue;
    }
    if (glob.startsWith('**', i) && i + 2 === glob.length) {
      re += '.*';
      i += 2;
      continue;
    }
    const ch = glob[i];
    if (ch === '*') {
      re += '[^/]*';
    } else if ('.+^${}()|[]\\'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
    i += 1;
  }
  return new RegExp('^' + re + '$');
}

/**
 * Stack-based walk from `root` (mirrors project-hygiene.cjs's _walkStatsReal pattern — no
 * glob dependency). Returns sorted posix-relative file paths matching every pattern in
 * `include` (when given) and none in `exclude`. Always skips node_modules, .git and the worktrees
 * nested under .claude/worktrees (other checkouts of the project, quick 52).
 */
function walkFiles(root, { include = [], exclude = [] } = {}) {
  const includeRe = include.map(_globToRegExp);
  const excludeRe = exclude.map(_globToRegExp);
  const results = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = path.join(current, e.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (e.isDirectory()) {
        if (rel !== WORKTREE_BASE) stack.push(full);
        continue;
      }
      if (!e.isFile()) continue;
      if (includeRe.length && !includeRe.some((r) => r.test(rel))) continue;
      if (excludeRe.some((r) => r.test(rel))) continue;
      results.push(rel);
    }
  }
  results.sort();
  return results;
}

module.exports = {
  resolveToken,
  scanText,
  rewriteText,
  liveSkillNames,
  walkFiles,
  globToRegExp: _globToRegExp,
  TOKEN_RE,
  NAMESPACES,
  DocRefsError,
  scanLegacyAgentPaths,
  LEGACY_AGENT_PATH_RE,
};
