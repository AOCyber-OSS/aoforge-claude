'use strict';

/**
 * review/report-compose.cjs — objective 86, TRD 86-03 (POST-01, POST-02, POST-03, POST-05, QUAL-02)
 * Turns a review result (the report input document) into exactly what `review report` posts, with no GitHub access:
 * which findings are posted and where, the check's conclusion, the "AOForge Review" check-run payload, the single
 * batched review payload, the commit-status plus sticky-comment fallback and the "superseded" note.
 *
 * Pure: no GitHub, no clock, no randomness, no environment. The same input builds byte-identical payloads, so the
 * posting step (86-04) stays a thin poster and shadow mode (objective 87) can write these payloads instead of posting
 * them. Only an evidenced finding is posted; a finding without evidence and every advisory finding appear in the check
 * summary only and never change the conclusion (proposal §13).
 *
 * Requires only fs, path, ./fingerprint.cjs, ./diff-hunks.cjs and ../json-schema-lite.cjs; the review boundary guard
 * holds it to that.
 *
 *   validateReportInput(doc) -> [{ path, msg }]                 empty when the document is valid
 *   classify(input, diffMap) -> { posted, advisory }            which findings are posted, inline or in the body
 *   conclude({ posted, targets, required }) -> { conclusion, reasons, incomplete }
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('../json-schema-lite.cjs');
const { fingerprint } = require('./fingerprint.cjs');
const { locate } = require('./diff-hunks.cjs');

const SCHEMA_FILE = path.join(__dirname, '..', '..', '..', 'schemas', 'review-report-input.schema.json');

let schemaCache = null;

function reportInputSchema() {
  if (schemaCache === null) schemaCache = JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  return schemaCache;
}

/** validateReportInput(doc) -> [{ path, msg }]; an empty array means the document is valid. */
function validateReportInput(doc) {
  return validate(doc, reportInputSchema());
}

function hasEvidence(f) {
  return Array.isArray(f.evidence) && f.evidence.length > 0;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

// A finding's fingerprint is always the review's own: a supplied one is ignored, so a pack cannot mint a collision.
function describeFinding(f, diffMap) {
  const loc = locate(diffMap, f.file, f.line);
  const fp = fingerprint({
    file: f.file,
    symbol: f.symbol,
    anchor: loc.heading,
    rule: f.rule || f.tool,
    message: f.message,
  });
  return { loc, fp };
}

/**
 * classify(input, diffMap) -> { posted: [{ finding, fingerprint, placement, anchor, reason }],
 *                               advisory: [{ finding, fingerprint, why }] }
 * An evidenced entry of `input.findings` is posted: inline when its line is one GitHub takes a comment on, in the review
 * body otherwise (`reason` says why). An entry with no evidence, and every entry of `input.advisory`, is advisory.
 * Input order is kept; the advisory lane lists the unbacked findings first, then `input.advisory`.
 */
function classify(input, diffMap) {
  const posted = [];
  const advisory = [];
  for (const f of asList(input && input.findings)) {
    const { loc, fp } = describeFinding(f, diffMap);
    if (hasEvidence(f)) {
      posted.push({
        finding: f,
        fingerprint: fp,
        placement: loc.commentable ? 'inline' : 'body',
        anchor: f.symbol || loc.heading || '',
        reason: loc.reason,
      });
    } else {
      advisory.push({ finding: f, fingerprint: fp, why: 'no evidence' });
    }
  }
  for (const f of asList(input && input.advisory)) {
    advisory.push({ finding: f, fingerprint: describeFinding(f, diffMap).fp, why: 'advisory' });
  }
  return { posted, advisory };
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * conclude({ posted, targets = [], required = false }) -> { conclusion, reasons, incomplete }
 *   failure  required and at least one posted (so evidenced) finding is an error
 *   neutral  anything is incomplete (a target that is not `pass`), or any finding is posted
 *   success  nothing posted and every target passed (or there are no targets)
 * A skipped, missing, failed or errored target never concludes success, and only the posted list decides: advisory
 * findings never reach here.
 */
function conclude({ posted = [], targets = [], required = false } = {}) {
  const list = asList(targets);
  const unfinished = list.filter((t) => t.status !== 'pass');
  const incomplete = unfinished.length > 0;
  const errors = posted.filter((p) => p.finding.severity === 'error').length;

  const reasons = unfinished.map((t) => (t.reason ? `${t.id}: ${t.status} (${t.reason})` : `${t.id}: ${t.status}`));

  let conclusion;
  if (required && errors > 0) {
    conclusion = 'failure';
    reasons.push(`required: ${plural(errors, 'evidenced error finding')}`);
  } else if (incomplete || posted.length > 0) {
    conclusion = 'neutral';
    if (posted.length > 0) reasons.push(`${plural(posted.length, 'finding')} (advisory)`);
  } else {
    conclusion = 'success';
  }
  return { conclusion, reasons, incomplete };
}

module.exports = { validateReportInput, classify, conclude };
