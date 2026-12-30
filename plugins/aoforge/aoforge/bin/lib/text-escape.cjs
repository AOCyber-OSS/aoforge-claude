'use strict';
// lib/text-escape.cjs — dependency-free escapes shared by lib modules and hooks (objective 54).
// objectiveNumPattern (leading-zero tolerant, objective 56) and boldLabelPattern build RegExp fragments for ROADMAP text;
// milestoneHeadingPattern builds the heading rule shared by the MILESTONES.md writers (objective 68).
//
// Requires nothing on purpose: hooks load this on every call, and helpers.cjs reads the model-profiles
// JSON at require time.

/** Escape every RegExp metacharacter so `s` matches literally. */
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * An objective number as a RegExp source fragment with a trailing boundary: `4.1` never matches
 * `4.10`, `4.1.2` or `401`, and `4` never matches `4.1` or `41`. A sentence-ending period is allowed.
 *
 * A numeric id matches with any number of leading zeros, so the directory's digits (`04`) find a ROADMAP heading
 * written `Objective 4:` and the reverse. Every caller places the pattern after `Objective\s+`, `\|\s*` or `^`,
 * so the `0*` cannot absorb a digit of a longer number (`4` still never matches `14`, `40` or `041`).
 * A non-numeric id stays a literal.
 */
function objectiveNumPattern(n) {
  const s = String(n);
  if (!/^\d/.test(s)) return `${escapeRegExp(s)}(?!\\.?\\d)`;
  return `0*${escapeRegExp(s.replace(/^0+(?=\d)/, ''))}(?!\\.?\\d)`;
}

/** A markdown bold label as a RegExp source fragment: `**Goal:**` and `**Goal**:` both match; the label is escaped. */
function boldLabelPattern(label) {
  return `\\*\\*${escapeRegExp(label)}(?::\\*\\*|\\*\\*:)`;
}

/** A GitHub-flavoured markdown table cell: backslash first, then pipe, then newlines -> space. */
function mdCell(value) {
  const s = value === undefined || value === null ? '' : String(value);
  return s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * The one rule for a version's `## ` heading in MILESTONES.md, shared by the writers of that file (`milestone complete`,
 * `milestone put`): a RegExp source for the heading line, no flags (callers add `m`). `v1.0` and `1.0` name the same
 * milestone, so a legacy `## 1.0 ...` entry counts; the version must end at whitespace or the end of the line, so
 * `v1.0` never matches `## v1.0.1`, `## v1.00` or `## v10.0`, and the dot is a literal dot.
 */
function milestoneHeadingPattern(version) {
  return `^## +v?${escapeRegExp(String(version).replace(/^v/i, ''))}(?=\\s|$)`;
}

/** A field from another session (a title, a name, a key) is at most this many characters where it reaches a model. */
const FIELD_MAX = 120;
/** Line breaks: CR, LF, tab, NEL, LINE SEPARATOR, PARAGRAPH SEPARATOR. */
const BREAKS_RE = /[\r\n\t\u0085\u2028\u2029]+/g;
/** C0 controls, DEL and the C1 controls (an ESC or a CSI can never start a terminal sequence). */
const CONTROLS_RE = /[\x00-\x1f\x7f-\x9f]/g;
/** Bidi controls and invisible format characters: they reorder or hide text a reader sees. */
const FORMAT_RE = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/**
 * Text someone else wrote, as one safe line (review fix 7, TRD 83-16 follow-up): line breaks become a space, C0, DEL
 * and C1 controls `?`, bidi and invisible format characters are removed, and with a positive `max` the result is at
 * most `max` code points, the last an ellipsis when it was cut.
 */
function untrustedText(s, max) {
  let t = String(s == null ? '' : s).replace(BREAKS_RE, ' ').replace(CONTROLS_RE, '?').replace(FORMAT_RE, '');
  if (Number.isInteger(max) && max > 0) {
    const points = Array.from(t);
    if (points.length > max) t = `${points.slice(0, max - 1).join('')}…`;
  }
  return t;
}

module.exports = { escapeRegExp, objectiveNumPattern, boldLabelPattern, mdCell, milestoneHeadingPattern, untrustedText, FIELD_MAX };
