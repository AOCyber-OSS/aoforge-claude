'use strict';

/**
 * review/fingerprint.cjs — objective 86, TRD 86-01 (QUAL-02)
 * A stable finding fingerprint and the hidden markers that carry it through a posted review, so a later run can
 * recognise a finding it already posted and does not post it again. Identity is the file, the symbol or hunk anchor,
 * the rule class and the normalised claim: never the line number and never the raw message text (a pushed commit
 * shifts lines, and a reworded line reference must not mint a new comment).
 *
 * Node built-ins only (node:crypto): it is held to that by the review boundary guard. One module owns every marker
 * string, so the writer and the reader cannot drift.
 *
 *   normaliseClaim(message) -> string                    lowercase, single-spaced, line references removed
 *   fingerprint({file, symbol, anchor, rule, message}) -> 16 lowercase hex characters
 *   findingMarker(fp) -> '<!-- aoforge:finding fp=<fp> -->'      throws TypeError unless fp is 16 lowercase hex
 *   parseFindingMarkers(text) -> string[]                every fingerprint in a body, first-seen order, unique
 *   annotationTag(fp) -> 'aoforge-fp=<fp>'               goes in a check-run annotation's raw_details
 *   parseAnnotationTag(raw) -> fp | null
 *   STICKY_MARKER                                        '<!-- aoforge:review -->', the first line of the summary body
 *   isStickyBody(body) -> boolean                        true only when the body's first line is STICKY_MARKER
 */
const crypto = require('node:crypto');

const FP_RE = /^[0-9a-f]{16}$/;
const FINDING_MARKER_RE = /<!--\s*aoforge:finding\s+fp=([0-9a-f]{16})\s*-->/g;
const ANNOTATION_TAG_RE = /(?:^|\s)aoforge-fp=([0-9a-f]{16})(?:\s|$)/;
const SEPARATOR = '\u001f';

const STICKY_MARKER = '<!-- aoforge:review -->';

// A line reference is part of where a claim points, not of what it claims: `line 10`, `lines 10-12`, `line 10:4`,
// `L10`, `L10-L12`, `src/a.js:10` and `src/a.js:10:4` all drop out. Other digits stay ("timeout 30s" is not
// "timeout 60s").
function normaliseClaim(message) {
  let s = String(message ?? '').normalize('NFC');
  s = s.replace(/\bL\d+(?:-L?\d+)?\b/g, ' '); // case-sensitive, so it runs before lowercasing
  s = s.toLowerCase();
  s = s.replace(/\blines?\s+\d+(?:\s*(?:-|\u2013|to|:)\s*\d+)?\b/g, ' ');
  // A one-character lookbehind, not a captured run of path characters: the run was rescanned from every start, so one
  // enormous token took quadratic time.
  s = s.replace(/(?<=[\w./-]):\d+(?::\d+)?\b/g, '');
  // Trailing punctuation may follow a removed reference ("at line 10."), so whitespace goes with it.
  return s.replace(/`/g, '').replace(/\s+/g, ' ').trim().replace(/[\s.!;:,]+$/, '');
}

function normPath(file) {
  let p = String(file ?? '').replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

function squash(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

// The hash input is an array joined with the ASCII unit separator, so text moved across a field boundary changes the
// hash: never JSON.stringify of an object (key order) and never the line number.
function fingerprint({ file, symbol, anchor, rule, message } = {}) {
  const parts = [
    normPath(file),
    squash(symbol || anchor || ''),
    (String(rule ?? '').trim() || 'general').toLowerCase(),
    normaliseClaim(message),
  ];
  return crypto.createHash('sha256').update(parts.join(SEPARATOR)).digest('hex').slice(0, 16);
}

function assertFingerprint(fp, who) {
  if (typeof fp !== 'string' || !FP_RE.test(fp)) {
    throw new TypeError(`${who}: a fingerprint is 16 lowercase hex characters, got ${JSON.stringify(fp)}`);
  }
}

function findingMarker(fp) {
  assertFingerprint(fp, 'findingMarker');
  return `<!-- aoforge:finding fp=${fp} -->`;
}

function parseFindingMarkers(text) {
  if (typeof text !== 'string') return [];
  const seen = new Set();
  const out = [];
  for (const m of text.matchAll(FINDING_MARKER_RE)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  return out;
}

function annotationTag(fp) {
  assertFingerprint(fp, 'annotationTag');
  return `aoforge-fp=${fp}`;
}

function parseAnnotationTag(raw) {
  if (typeof raw !== 'string') return null;
  const m = ANNOTATION_TAG_RE.exec(raw);
  return m ? m[1] : null;
}

// The summary comment's marker is matched on the body's first line after CRLF normalisation, the same idiom as the
// reconcile comment in gh-check-cli.cjs: a quoted copy of the marker further down is not the sticky comment.
function isStickyBody(body) {
  if (typeof body !== 'string') return false;
  return body.replace(/\r\n/g, '\n').split('\n', 1)[0].trim() === STICKY_MARKER;
}

module.exports = {
  normaliseClaim,
  fingerprint,
  findingMarker,
  parseFindingMarkers,
  annotationTag,
  parseAnnotationTag,
  STICKY_MARKER,
  isStickyBody,
};
