'use strict';

/**
 * review/diff-hunks.cjs — objective 86, TRD 86-01 (POST-02)
 * Which head lines of a pull request accept an inline review comment. GitHub takes a comment with `side: RIGHT` on an
 * added or a context line inside a hunk of the PR's diff, and fails the WHOLE batched review (422, "Pull request review
 * thread line must be part of the diff") when one comment names a line that is not. So every finding's position is
 * checked against the parsed diff before posting, and the ones that do not fit go to the review body instead.
 *
 * Positions come from the head side of the diff a `pulls/{n}/files` entry carries in its `patch`, never from checked-out
 * text. A patch is walked line by line and counted from each `@@ -a,b +c,d @@` header, the way GitHub numbers it: a
 * regex over the whole text would not survive a hunk that contains something that looks like a header.
 *
 * Node built-ins only (it needs none): it is held to that by the review boundary guard.
 *
 *   parsePatch(patch) -> { ok: true, hunks: [{oldStart, oldLines, newStart, newLines, heading, right}], right, left }
 *                      | { ok: false, error }            right/left are Sets of head/base line numbers
 *   buildDiffMap(files) -> Map<filename, { ok, right, hunks, noPatch?, problem? }>
 *   locate(map, file, line) -> { commentable, heading, reason }
 *                      reason: 'in-hunk' | 'outside-hunk' | 'file-not-in-diff' | 'no-patch' | 'no-line'
 */

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function parsePatch(patch) {
  if (typeof patch !== 'string') return { ok: false, error: 'patch is not a string' };
  const right = new Set();
  const left = new Set();
  const hunks = [];
  let cur = null;
  let oldLine = 0;
  let newLine = 0;
  // What the current header still promises. Only a blank line needs it: `git` and GitHub may trim a context line's
  // single space, so a blank line is context while the header says more lines are due, and nothing once they are
  // all read (a patch that ends with a newline must not invent a context line).
  let oldDue = 0;
  let newDue = 0;

  for (const raw of patch.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

    if (line.startsWith('@@')) {
      const m = HUNK_RE.exec(line);
      if (!m) return { ok: false, error: `unparseable hunk header: ${line}` };
      cur = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        heading: m[5].trim(),
        right: [],
      };
      hunks.push(cur);
      oldLine = cur.oldStart;
      newLine = cur.newStart;
      oldDue = cur.oldLines;
      newDue = cur.newLines;
      continue;
    }
    if (!cur) continue; // `diff --git`, `index`, `---` and `+++` lines, if a caller passes them

    const c = line.charAt(0);
    if (c === '\\') continue; // "\ No newline at end of file"
    if (c === '+') {
      right.add(newLine);
      cur.right.push(newLine);
      newLine += 1;
      newDue = Math.max(0, newDue - 1);
    } else if (c === '-') {
      left.add(oldLine);
      oldLine += 1;
      oldDue = Math.max(0, oldDue - 1);
    } else if (c === ' ' || (line === '' && oldDue > 0 && newDue > 0)) {
      right.add(newLine);
      cur.right.push(newLine);
      left.add(oldLine);
      newLine += 1;
      oldLine += 1;
      newDue = Math.max(0, newDue - 1);
      oldDue = Math.max(0, oldDue - 1);
    }
  }
  return { ok: true, hunks, right, left };
}

function normPath(file) {
  let p = String(file ?? '').replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

// A file with no usable patch (binary, too large for GitHub to inline, a pure rename, or one this module cannot read)
// keeps an entry, so `locate` can say why a finding on it cannot be commented on.
function noPatchEntry(problem) {
  const entry = { ok: false, noPatch: true, right: new Set(), hunks: [] };
  if (problem) entry.problem = problem;
  return entry;
}

function buildDiffMap(files) {
  const map = new Map();
  if (!Array.isArray(files)) return map;
  for (const f of files) {
    if (!f || typeof f.filename !== 'string' || f.filename === '') continue;
    if (typeof f.patch !== 'string' || f.patch.trim() === '') {
      map.set(f.filename, noPatchEntry());
      continue;
    }
    const parsed = parsePatch(f.patch);
    map.set(f.filename, parsed.ok ? { ok: true, right: parsed.right, hunks: parsed.hunks } : noPatchEntry(parsed.error));
  }
  return map;
}

// A finding with no line has nothing to locate, so that is judged first; the rest follow the diff's own shape.
function locate(map, file, line) {
  const miss = (reason) => ({ commentable: false, heading: null, reason });
  if (!Number.isInteger(line) || line < 1) return miss('no-line');
  if (!(map instanceof Map)) return miss('file-not-in-diff');
  const entry = map.get(file) ?? map.get(normPath(file));
  if (!entry) return miss('file-not-in-diff');
  if (entry.noPatch) return miss('no-patch');
  if (!entry.right.has(line)) return miss('outside-hunk');
  const hunk = entry.hunks.find((h) => h.right.includes(line));
  return { commentable: true, heading: hunk && hunk.heading ? hunk.heading : null, reason: 'in-hunk' };
}

module.exports = { parsePatch, buildDiffMap, locate };
