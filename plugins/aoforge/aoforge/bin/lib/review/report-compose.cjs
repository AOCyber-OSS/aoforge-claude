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
 *   buildCheckRun({ input, classified, verdict, identity }) -> the check-run payload (all annotations; the poster pages)
 *   buildReview({ input, classified, alreadyPosted }) -> { payload | null, counts: { inline, body, skipped } }
 *   buildFallback({ input, classified, verdict, identity, reason, httpStatus }) -> { status, comment }
 *   buildSuperseded({ staleSha, currentSha }) | (staleSha, currentSha) -> the check-run update for a moved head
 *   capText(text, max, note) -> text no longer than max UTF-16 units, cut on a code point, ending in the note
 *
 * The review payload carries no verdict field of its own: the poster adds COMMENT and refuses a payload that has one.
 * GitHub's limits, in characters unless said: check-run summary and text 65,535; review and comment body 65,536;
 * annotation title 255 and message at most 4,000 here (GitHub allows 64 KB); commit-status description 140.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('../json-schema-lite.cjs');
const { fingerprint, findingMarker, annotationTag, STICKY_MARKER } = require('./fingerprint.cjs');
const { locate } = require('./diff-hunks.cjs');

const CHECK_NAME = 'AOForge Review';
const EXTERNAL_ID = 'aoforge-review';
const STATUS_CONTEXT = 'aoforge/review';
const TEXT_MAX = 65535;
const COMMENT_MAX = 65536;
const STATUS_DESCRIPTION_MAX = 140;
const ANNOTATION_TITLE_MAX = 255;
const ANNOTATION_MESSAGE_MAX = 4000;

// Ours, well inside GitHub's limits: a check-run title is 255; a report's own summary line, a table cell and a list
// item are clipped so one long entry cannot push the verdict or the other findings out of a capped section.
const TITLE_MAX = 255;
const REPORT_SUMMARY_MAX = 2000;
const CELL_MAX = 200;
const ITEM_MESSAGE_MAX = 500;
const REASON_MAX = 300;
const TRUNCATION_NOTE = '\n\n... truncated: the full list is in the run artifact';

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

// ---------------------------------------------------------------------------------------------------------------
// Text helpers

/** The longest prefix of `s` that ends on a code point and is at most `units` UTF-16 units long. */
function takeUnits(s, units) {
  let i = 0;
  while (i < s.length && i < units) {
    const width = s.codePointAt(i) > 0xffff ? 2 : 1;
    if (i + width > units) break;
    i += width;
  }
  return s.slice(0, i);
}

/**
 * capText(text, max, note) -> text unchanged when it fits; otherwise its head plus `note`, at most `max` UTF-16 units
 * long (GitHub counts characters), cut on a code point so an emoji at the boundary never leaves a lone surrogate.
 */
function capText(text, max, note = TRUNCATION_NOTE) {
  const s = text === undefined || text === null ? '' : String(text);
  if (s.length <= max) return s;
  const budget = max - note.length;
  if (budget <= 0) return takeUnits(note, max);
  return takeUnits(s, budget) + note;
}

/** One line: whitespace runs collapsed, then cut to `max` with an ellipsis. */
function clip(text, max) {
  return capText(String(text ?? '').replace(/\s+/g, ' ').trim(), max, '...');
}

// Finding text is untrusted. A literal comment opener inside it could forge a finding marker or the sticky marker, or
// open a comment that hides the real marker after it, so the opener is written as an entity: it still reads as `<!--`.
function md(text) {
  return String(text ?? '').replace(/<!--/g, '&lt;!--');
}

function cell(text) {
  return md(clip(text, CELL_MAX).replace(/\\/g, '\\\\').replace(/\|/g, '\\|'));
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function shortSha(sha) {
  return String(sha ?? '').slice(0, 7);
}

function normPath(file) {
  let p = String(file ?? '').replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

// ---------------------------------------------------------------------------------------------------------------
// Classification and the conclusion

function hasEvidence(f) {
  return Array.isArray(f.evidence) && f.evidence.length > 0;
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

/**
 * conclude({ posted, targets = [], required = false }) -> { conclusion, reasons, incomplete }
 *   failure  required and at least one posted (so evidenced) finding is an error
 *   neutral  anything is incomplete (a target that is not `pass`), or any finding is posted
 *   success  nothing posted and every target passed (or there are no targets)
 * A skipped, missing, failed or errored target never concludes success, and only the posted list decides: advisory
 * findings never reach here.
 */
function conclude({ posted = [], targets = [], required = false } = {}) {
  const unfinished = asList(targets).filter((t) => t.status !== 'pass');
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

// ---------------------------------------------------------------------------------------------------------------
// The check run

const ANNOTATION_LEVEL = new Map([['error', 'failure'], ['warning', 'warning'], ['info', 'notice']]);
const TARGET_WORD = new Map([['fail', 'failed'], ['skipped', 'skipped'], ['missing', 'missing'], ['error', 'errored']]);

function findingWhere(f) {
  if (typeof f.file !== 'string' || f.file === '') return '';
  return Number.isInteger(f.line) && f.line >= 1 ? `${f.file}:${f.line}` : f.file;
}

function evidenceEntry(e) {
  const kind = e && typeof e.kind === 'string' ? e.kind : 'evidence';
  const artifact = e && e.artifact ? ` (${e.artifact})` : '';
  const detail = e && e.detail ? `: ${e.detail}` : '';
  return `${kind}${artifact}${detail}`;
}

function incompleteLabel(targets) {
  const unfinished = asList(targets).filter((t) => t.status !== 'pass');
  const statuses = new Set(unfinished.map((t) => t.status));
  const word = statuses.size === 1 ? TARGET_WORD.get([...statuses][0]) : undefined;
  return `${plural(unfinished.length, 'target')} ${word || 'not passed'}`;
}

function checkTitle(input, classified, verdict) {
  const n = classified.posted.length;
  const parts = [n === 0 ? 'no findings' : plural(n, 'finding')];
  if (verdict.incomplete) parts.push(`incomplete: ${incompleteLabel(input.targets)}`);
  return capText(`${CHECK_NAME}: ${verdict.conclusion} - ${parts.join(', ')}`, TITLE_MAX, '...');
}

function severityCounts(posted) {
  const counts = new Map([['error', 0], ['warning', 0], ['info', 0]]);
  for (const p of posted) counts.set(p.finding.severity, (counts.get(p.finding.severity) || 0) + 1);
  const shown = [...counts].filter(([, n]) => n > 0).map(([sev, n]) => `${sev} ${n}`);
  return shown.length > 0 ? shown.join(', ') : 'none';
}

function targetsTable(targets) {
  const rows = targets.map((t) => `| ${cell(t.id)} | ${cell(t.status)} | ${cell(t.reason)} |`);
  return ['| Target | Status | Reason |', '| --- | --- | --- |', ...rows].join('\n');
}

function advisoryLane(advisory) {
  const items = advisory.map((a) => {
    const where = findingWhere(a.finding);
    return `- ${a.why}: **${md(a.finding.severity)}** ${where ? `${md(where)} ` : ''}${md(clip(a.finding.message, ITEM_MESSAGE_MAX))}`;
  });
  return ['**Advisory** (listed here only: never posted, never changes the conclusion)', ...items].join('\n');
}

/** The summary sections after the head SHA line, in the order truncation can least afford to lose them. */
function summaryBlocks({ input, classified, verdict, identity }) {
  const blocks = [];
  if (identity && identity.describe) blocks.push(`Posted as: ${md(clip(identity.describe, CELL_MAX))}`);
  if (typeof input.summary === 'string' && input.summary.trim() !== '') {
    blocks.push(md(capText(input.summary.trim(), REPORT_SUMMARY_MAX, '...')));
  }
  blocks.push([`**Conclusion:** ${verdict.conclusion}`, ...verdict.reasons.map((r) => `- ${md(clip(r, REASON_MAX))}`)].join('\n'));
  const targets = asList(input.targets);
  if (targets.length > 0) blocks.push(targetsTable(targets));
  blocks.push(`Posted findings: ${severityCounts(classified.posted)}`);
  if (classified.advisory.length > 0) blocks.push(advisoryLane(classified.advisory));
  return blocks;
}

function findingBlock(p, n) {
  const f = p.finding;
  const label = f.rule || f.tool;
  const where = findingWhere(f);
  const lines = [`### ${n}. ${f.severity}: ${where ? md(where) : 'no file'}${label ? ` (${md(label)})` : ''}`, '', md(f.message)];
  const evidence = asList(f.evidence);
  if (evidence.length > 0) lines.push('', 'Evidence:', ...evidence.map((e) => `- ${md(evidenceEntry(e))}`));
  return lines.join('\n');
}

function findingsText(classified) {
  if (classified.posted.length === 0) return 'No findings were posted.';
  return classified.posted.map((p, i) => findingBlock(p, i + 1)).join('\n\n');
}

function annotationFor(p) {
  const f = p.finding;
  if (typeof f.file !== 'string' || f.file === '' || !Number.isInteger(f.line) || f.line < 1) return null;
  return {
    path: normPath(f.file),
    start_line: f.line,
    end_line: f.line,
    annotation_level: ANNOTATION_LEVEL.get(f.severity) || 'warning',
    title: capText(f.rule || f.tool || 'AOForge finding', ANNOTATION_TITLE_MAX, '...'),
    message: capText(f.message, ANNOTATION_MESSAGE_MAX, '...'),
    raw_details: annotationTag(p.fingerprint),
  };
}

/**
 * buildCheckRun({ input, classified, verdict, identity }) -> the AOForge Review check run for the full head SHA.
 * The summary opens with the SHA, then the verdict, targets and counts, then the advisory lane, so the cap cuts the
 * tail and never the verdict. Every posted finding with a file and a line is an annotation; paging them is the poster's.
 */
function buildCheckRun({ input, classified, verdict, identity }) {
  const summary = [`Reviewed commit: \`${input.head_sha}\``, ...summaryBlocks({ input, classified, verdict, identity })].join('\n\n');
  return {
    name: CHECK_NAME,
    head_sha: input.head_sha,
    external_id: EXTERNAL_ID,
    status: 'completed',
    conclusion: verdict.conclusion,
    output: {
      title: checkTitle(input, classified, verdict),
      summary: capText(summary, TEXT_MAX),
      text: capText(findingsText(classified), TEXT_MAX),
    },
    annotations: classified.posted.map(annotationFor).filter((a) => a !== null),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The review

function inlineComment(p) {
  const f = p.finding;
  const marker = findingMarker(p.fingerprint);
  const parts = [`**${md(f.severity)}** ${md(f.message)}`];
  const evidence = asList(f.evidence);
  if (evidence.length > 0) parts.push(`Evidence: ${md(evidence.map(evidenceEntry).join('; '))}`);
  // The marker is what a later run reads to recognise this comment, so the cap cuts the text and never the marker.
  const head = capText(parts.join('\n\n'), COMMENT_MAX - marker.length - 2, '...');
  return { path: normPath(f.file), line: f.line, side: 'RIGHT', body: `${head}\n\n${marker}` };
}

function bodyBullet(p) {
  const f = p.finding;
  const where = findingWhere(f).replace(/`/g, '');
  const marker = findingMarker(p.fingerprint);
  const line = `- ${where ? `\`${md(where)}\` ` : ''}**${md(f.severity)}** ${md(clip(f.message, ITEM_MESSAGE_MAX))} ${marker}`;
  return { line, marker };
}

/**
 * The body is the header, then one bullet per finding outside the diff, each ending in its marker. When the bullets do
 * not fit, whole bullets are kept from the front and the rest are reduced to their markers (45 characters each) behind
 * a pointer to the check run, so a later run still recognises them. More findings than that cannot all be marked: the
 * surplus is cut and is in the check run only.
 */
function reviewBody(headSha, count, outside) {
  const header = `AOForge Review of ${shortSha(headSha)}: ${plural(count, 'new finding')}`;
  if (outside.length === 0) return header;
  const prefix = `${header}\n\nFindings outside the diff\n`;
  const bullets = outside.map(bodyBullet);
  const full = [prefix, ...bullets.map((b) => b.line)].join('\n');
  if (full.length <= COMMENT_MAX) return full;

  const noticeReserve = 120;
  let used = prefix.length;
  let markersLeft = bullets.reduce((sum, b) => sum + b.marker.length + 1, 0);
  let kept = 0;
  for (const b of bullets) {
    const next = used + 1 + b.line.length;
    const rest = markersLeft - (b.marker.length + 1);
    if (next + rest + noticeReserve > COMMENT_MAX) break;
    used = next;
    markersLeft = rest;
    kept += 1;
  }
  const omitted = bullets.slice(kept);
  const notice = `... ${omitted.length} more ${omitted.length === 1 ? 'finding is' : 'findings are'} in the AOForge Review check run.`;
  const text = [prefix, ...bullets.slice(0, kept).map((b) => b.line), '', notice, ...omitted.map((b) => b.marker)].join('\n');
  return takeUnits(text, COMMENT_MAX);
}

/**
 * buildReview({ input, classified, alreadyPosted = new Set() }) -> { payload, counts: { inline, body, skipped } }
 * A posted finding whose fingerprint is in `alreadyPosted` is skipped. Nothing left (a clean PR, or every finding
 * already posted) is `payload: null`. Otherwise { commit_id, body, comments } with an inline comment for each finding on
 * a line GitHub takes a comment on and every other finding in the body. No verdict field: the poster adds COMMENT.
 */
function buildReview({ input, classified, alreadyPosted = new Set() }) {
  const seen = alreadyPosted instanceof Set ? alreadyPosted : new Set(asList(alreadyPosted));
  const fresh = classified.posted.filter((p) => !seen.has(p.fingerprint));
  const skipped = classified.posted.length - fresh.length;
  if (fresh.length === 0) return { payload: null, counts: { inline: 0, body: 0, skipped } };

  const inline = fresh.filter((p) => p.placement === 'inline');
  const outside = fresh.filter((p) => p.placement !== 'inline');
  return {
    payload: {
      commit_id: input.head_sha,
      body: reviewBody(input.head_sha, fresh.length, outside),
      comments: inline.map(inlineComment),
    },
    counts: { inline: inline.length, body: outside.length, skipped },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The fallback and the superseded note

function statusState(verdict) {
  if (verdict.conclusion === 'success') return 'success';
  if (verdict.conclusion === 'failure') return 'failure';
  return verdict.incomplete ? 'error' : 'success';
}

/**
 * buildFallback({ input, classified, verdict, identity, reason, httpStatus }) -> { status, comment }
 * For a token that cannot create check runs: a commit status (context aoforge/review, description at most 140) and the
 * body of the sticky summary comment, whose first line is STICKY_MARKER. It carries no finding markers: the review is
 * posted separately and owns those.
 */
function buildFallback({ input, classified, verdict, identity, reason, httpStatus }) {
  const n = classified.posted.length;
  const description = clip(
    `${CHECK_NAME} fallback: ${verdict.conclusion}, ${n === 0 ? 'no findings' : plural(n, 'finding')} on ${shortSha(input.head_sha)}`,
    STATUS_DESCRIPTION_MAX
  );
  const http = httpStatus === undefined || httpStatus === null ? 'unknown' : md(String(httpStatus));
  const why = md(clip(reason || 'no reason given', REASON_MAX));
  const body = [
    STICKY_MARKER,
    '',
    `**${CHECK_NAME}**: ${verdict.conclusion} on ${input.head_sha}`,
    '',
    `Posted via fallback: check runs are unavailable to this token (HTTP ${http}: ${why}). Annotations are not shown; the findings are listed below.`,
    '',
    summaryBlocks({ input, classified, verdict, identity }).join('\n\n'),
    '',
    '**Findings**',
    '',
    findingsText(classified),
  ].join('\n');
  return {
    status: { context: STATUS_CONTEXT, state: statusState(verdict), description },
    comment: { body: capText(body, COMMENT_MAX) },
  };
}

/**
 * buildSuperseded({ staleSha, currentSha }) or buildSuperseded(staleSha, currentSha) -> the check-run update that
 * closes a review whose head moved: neutral, naming both commits, with no annotations.
 */
function buildSuperseded(first, second) {
  const { staleSha, currentSha } = typeof first === 'string' ? { staleSha: first, currentSha: second } : first || {};
  return {
    status: 'completed',
    conclusion: 'neutral',
    output: {
      title: `Superseded: head moved to ${shortSha(currentSha)}`,
      summary: `This review was for ${staleSha}; the pull request head is now ${currentSha}. The result was discarded and nothing was posted for it.`,
    },
  };
}

module.exports = {
  validateReportInput,
  classify,
  conclude,
  buildCheckRun,
  buildReview,
  buildFallback,
  buildSuperseded,
  capText,
  CHECK_NAME,
  EXTERNAL_ID,
  STATUS_CONTEXT,
  TEXT_MAX,
  COMMENT_MAX,
  STATUS_DESCRIPTION_MAX,
  ANNOTATION_TITLE_MAX,
  ANNOTATION_MESSAGE_MAX,
};
