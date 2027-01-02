'use strict';

/**
 * merge-precheck: the cheap pre-check before the merge parser (review round 2, 2026-12-22). It requires nothing, so
 * merge-preflight.js loads it at startup and a command that fails it loads nothing else.
 *
 * The rule is: when the hook is not sure, it asks. This check only decides whether the parser runs, so it is loose.
 *   1. Normalize: join backslash-newlines, decode ANSI-C `$'...'` escapes, remove quotes and backslashes, lowercase
 *      (the shell joins `g"h"`, `g\h` and `mer""ge` back together, and macOS file systems ignore case: `GH` runs gh).
 *   2. Match when the normalized text has a gh-like word (`gh`, `=gh`, `/opt/homebrew/bin/gh`, `GH`), or when it mentions
 *      `merge` (this also covers `pulls/N/merge`, `mergePullRequest` and `enablePullRequestAutoMerge`) next to a `$`, a
 *      backtick, a glob or a brace, any of which may become gh or merge only when the shell expands it.
 * merge-command.js then decides: a merge it reads, an ask, or proven data (plain `git merge`, `git log --merges` and an
 * `aof-tools commit "..."` message stay quiet).
 */

/** A REST merge path (`pulls/<n>/merge`) and the GraphQL merge mutations, as gh would send them. */
const API_PATH_RE = /pulls\/[^\s'"/]+\/merge\b/;
const API_MUTATION_RE = /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/;

const ANSI_SIMPLE = {
  n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?',
};

/** One code point, or '' when it is out of range. */
function codePoint(n) {
  return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

/** The text of an ANSI-C `$'...'` body: \xHH, \uHHHH, \UHHHHHHHH, octal \NNN, \cX and the one-letter escapes. */
function decodeAnsiC(body) {
  return body.replace(/\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3})|c([\s\S])|([\s\S]))/g,
    (m, x, u, U, o, c, ch) => {
      if (x) return codePoint(parseInt(x, 16));
      if (u) return codePoint(parseInt(u, 16));
      if (U) return codePoint(parseInt(U, 16));
      if (o) return codePoint(parseInt(o, 8));
      if (c) return codePoint(c.toUpperCase().charCodeAt(0) & 0x1f);
      return ch in ANSI_SIMPLE ? ANSI_SIMPLE[ch] : `\\${ch}`;
    });
}

/** The text as the shell would join its words: continuations joined, `$'...'` decoded, no quotes or backslashes, lowercase. */
function normalize(text) {
  return String(text == null ? '' : text)
    .replace(/\\\r?\n/g, ' ')
    .replace(/\$'((?:[^'\\]|\\[\s\S])*)'/g, (m, body) => decodeAnsiC(body))
    .replace(/['"\\]/g, '')
    .toLowerCase();
}

/** A gh-like word in normalized text: `gh` on its own, after `=` or `/`, in any case. */
const GH_WORD_RE = /\bgh\b/;

/** Whether `text` may run a merge the parser has to read: see the top of this file. */
function mergePrecheck(text) {
  const n = normalize(text);
  if (GH_WORD_RE.test(n)) return true;
  return n.includes('merge') && /[$`*?[{]/.test(n);
}

module.exports = { mergePrecheck, normalize, decodeAnsiC, API_PATH_RE, API_MUTATION_RE, GH_WORD_RE };
