'use strict';

/**
 * report.cjs: `runReport`, the orchestration behind `aof-tools review report` (objective 86, TRD 86-05).
 * Requirements POST-01 to POST-06 and QUAL-02.
 *
 * It wires the pure composition of 86-03 (`report-compose.cjs`) to the poster of 86-04 (`gh-review.cjs`) and decides
 * nothing about the wording of what is posted. What it owns is the ORDER, and four rules about it:
 *
 *   1. A result pinned to an older head is never posted (POST-06). The PR head is read before any write; when it is not
 *      `input.head_sha` the run is "superseded": an AOForge check run still queued or in progress on the stale SHA is
 *      closed neutral, a completed one is left alone (it holds a valid result for that SHA), and nothing else is written.
 *      The head is read again just before the review, because the check run takes time and a push can land in between.
 *   2. Check runs that the token may not write (403 or 404) are never a silent loss (POST-04). The result goes out as a
 *      commit status plus one sticky comment, the review is still posted, and the record says `mode: 'status-fallback'`
 *      with the reason in `warnings`. A fallback write that itself fails is reported in `errors` and does not stop the
 *      review.
 *   3. A re-push never duplicates a finding comment (POST-05, QUAL-02): fingerprints the bot already posted are skipped.
 *      Nothing is read when there is nothing to post, so a clean PR makes no review-related request at all.
 *   4. A GitHub failure is a record, never a throw: `status: 'error'`.
 *
 * Order of a run (each step returns the record when it ends the run):
 *   validate input and repo -> identity -> read PR head (stale: superseded) -> read PR files -> classify and conclude ->
 *   check run (or fallback) -> nothing to post? done -> read posted fingerprints -> build review (nothing new? done) ->
 *   re-read head (moved? done) -> post one COMMENT review
 *
 * The result record (86-06 prints it; it never carries a token):
 *   command            'review report'
 *   status             'posted' | 'superseded' | 'invalid' | 'error'
 *   exit_code          0 for posted and superseded, 1 for invalid and error
 *   repo, pr, head_sha what was asked for; current_head_sha is the PR head when it differs (superseded, or moved)
 *   identity           'app' | 'workflow': which token path ran
 *   mode               'check-run' | 'status-fallback' | null (nothing was posted)
 *   conclusion         'success' | 'neutral' | 'failure' | null
 *   check_run          { id, created, annotation_calls, annotations_posted, annotations_skipped } | null
 *   fallback           { reason, http_status, status_context, status_posted, comment_posted, comment_id } | null
 *   review             { id, inline, body, skipped_duplicates, folded } | null
 *   counts             { posted, advisory }
 *   warnings, notes, errors   arrays of strings; a fallback is always in warnings, a failed write always in errors
 */

const { identityFrom, readPrHead, readPrFiles, findCheckRun, upsertCheckRun, updateCheckRun, listPostedFingerprints, postReview, postStatus, upsertStickyComment } = require('../gh-review.cjs');
const { validateReportInput, classify, conclude, buildCheckRun, buildReview, buildFallback, buildSuperseded, CHECK_NAME } = require('./report-compose.cjs');
const { buildDiffMap } = require('./diff-hunks.cjs');

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_INPUT_ERRORS = 20;

const shortSha = (sha) => String(sha).slice(0, 7);

function validRepo(repo) {
  return typeof repo === 'string' && REPO_RE.test(repo) && repo.split('/').every((part) => part !== '.' && part !== '..');
}

function newRecord(repo, input) {
  const doc = input && typeof input === 'object' ? input : {};
  return {
    command: 'review report',
    status: 'error',
    exit_code: 1,
    repo: typeof repo === 'string' ? repo : null,
    pr: Number.isInteger(doc.pr) ? doc.pr : null,
    head_sha: typeof doc.head_sha === 'string' ? doc.head_sha : null,
    current_head_sha: null,
    identity: null,
    mode: null,
    conclusion: null,
    check_run: null,
    fallback: null,
    review: null,
    counts: { posted: 0, advisory: 0 },
    warnings: [],
    notes: [],
    errors: [],
  };
}

/** End the run with `status`; a run that recorded an error is never reported as posted. */
function settle(rec, status) {
  const failed = status === 'invalid' || status === 'error' || rec.errors.length > 0;
  rec.status = status === 'posted' && rec.errors.length > 0 ? 'error' : status;
  rec.exit_code = failed ? 1 : 0;
  return rec;
}

const finish = (rec) => settle(rec, 'posted');

function inputProblems(input, repo) {
  const problems = [];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    problems.push('input: the report input must be a JSON object');
  } else {
    const found = validateReportInput(input);
    for (const p of found.slice(0, MAX_INPUT_ERRORS)) problems.push(`${p.path || 'input'}: ${p.msg}`);
    if (found.length > MAX_INPUT_ERRORS) problems.push(`input: ${found.length - MAX_INPUT_ERRORS} more problems not shown`);
  }
  if (!validRepo(repo)) problems.push('repo: must be owner/name (letters, digits, dot, dash and underscore)');
  return problems;
}

/** The head moved before anything was written: close an unfinished AOForge check run on the stale SHA, post nothing else. */
function supersede(ctx, rec, input, currentSha) {
  const stale = input.head_sha;
  rec.current_head_sha = currentSha;
  rec.notes.push(`head moved from ${stale} to ${currentSha}: this result was discarded and nothing was posted for it`);

  const found = findCheckRun(ctx, stale, CHECK_NAME);
  if (!found.ok) {
    rec.notes.push(`could not look for an unfinished ${CHECK_NAME} check run on ${shortSha(stale)}${found.http_status ? ` (HTTP ${found.http_status})` : ''}: ${found.error}; nothing was changed`);
  } else if (found.run && found.run.status !== 'completed') {
    const closed = updateCheckRun(ctx, found.run.id, buildSuperseded({ staleSha: stale, currentSha }));
    if (closed.ok) rec.notes.push(`closed the unfinished ${CHECK_NAME} check run ${found.run.id} on ${shortSha(stale)} as neutral (Superseded)`);
    else rec.warnings.push(`could not close the unfinished ${CHECK_NAME} check run ${found.run.id} on ${shortSha(stale)}: ${closed.error}`);
  }
  return settle(rec, 'superseded');
}

/** Check runs are refused to this token: the result goes out as a commit status plus the sticky comment, visibly. */
function postFallback(ctx, rec, { input, classified, verdict, identity, refused }) {
  const fb = buildFallback({ input, classified, verdict, identity, reason: refused.error, httpStatus: refused.http_status });
  const status = postStatus(ctx, input.head_sha, fb.status);
  const comment = upsertStickyComment(ctx, input.pr, fb.comment.body);

  rec.mode = 'status-fallback';
  rec.fallback = {
    reason: refused.error,
    http_status: refused.http_status,
    status_context: fb.status.context,
    status_posted: status.ok,
    comment_posted: comment.ok,
    comment_id: comment.ok ? comment.id : null,
  };
  const http = refused.http_status === null || refused.http_status === undefined ? 'no HTTP status' : `HTTP ${refused.http_status}`;
  const done = status.ok && comment.ok ? 'posted a commit status and a sticky comment instead' : 'a commit status and a sticky comment are the fallback (see errors for what failed)';
  rec.warnings.push(`check runs are unavailable to this token (${http}: ${refused.error}); ${done}; annotations are not shown`);
  if (ctx.identity.kind === 'app') {
    rec.warnings.push('a GitHub App token was configured but check runs were refused: check the App has checks: write');
  }
  if (!status.ok) rec.errors.push(`the fallback commit status ${fb.status.context} on ${shortSha(input.head_sha)} could not be posted: ${status.error}`);
  if (!comment.ok) rec.errors.push(`the fallback sticky comment on pull request #${input.pr} could not be posted: ${comment.error}`);
}

/**
 * runReport({ input, repo, required = false, env = process.env }) -> result record. Synchronous. `repo` is `owner/name`
 * and defaults to `input.repo`; `required` makes an evidenced error finding conclude `failure`; `env` chooses the identity
 * (an `AOFORGE_REVIEW_APP_TOKEN` means the App, else the ambient workflow token).
 */
function runReport({ input, repo, required = false, env = process.env } = {}) {
  const repoName = repo !== undefined && repo !== null ? repo : (input && typeof input === 'object' ? input.repo : undefined);
  const rec = newRecord(repoName, input);

  const problems = inputProblems(input, repoName);
  if (problems.length > 0) {
    rec.errors.push(...problems);
    return settle(rec, 'invalid');
  }

  const identity = identityFrom(env);
  rec.identity = identity.kind;
  const ctx = { repo: repoName, identity };

  const head = readPrHead(ctx, input.pr);
  if (!head.ok) {
    rec.errors.push(head.error);
    return settle(rec, 'error');
  }
  if (head.sha !== input.head_sha) return supersede(ctx, rec, input, head.sha);

  const prFiles = readPrFiles(ctx, input.pr);
  if (!prFiles.ok) {
    rec.errors.push(prFiles.error);
    return settle(rec, 'error');
  }
  const classified = classify(input, buildDiffMap(prFiles.files));
  const verdict = conclude({ posted: classified.posted, targets: input.targets, required: required === true });
  rec.conclusion = verdict.conclusion;
  rec.counts = { posted: classified.posted.length, advisory: classified.advisory.length };

  const run = upsertCheckRun(ctx, buildCheckRun({ input, classified, verdict, identity }));
  if (run.ok) {
    rec.mode = 'check-run';
    rec.check_run = {
      id: run.id,
      created: run.created,
      annotation_calls: run.annotation_calls,
      annotations_posted: run.annotations_posted,
      annotations_skipped: run.annotations_skipped,
    };
  } else if (run.unavailable) {
    postFallback(ctx, rec, { input, classified, verdict, identity, refused: run });
  } else {
    rec.errors.push(run.error);
    return settle(rec, 'error');
  }

  if (classified.posted.length === 0) return finish(rec);

  const seen = listPostedFingerprints(ctx, input.pr);
  if (!seen.ok) {
    rec.notes.push(`could not read the comments already posted (${seen.error}); the review was skipped so no finding is duplicated`);
    return finish(rec);
  }

  const { payload, counts } = buildReview({ input, classified, alreadyPosted: seen.fingerprints });
  if (payload === null) {
    rec.notes.push(`no new findings since the last review (${counts.skipped} already posted)`);
    return finish(rec);
  }

  const again = readPrHead(ctx, input.pr);
  if (!again.ok) {
    rec.warnings.push(`could not re-read the pull request head before the review (${again.error}); the review was posted against ${shortSha(input.head_sha)}`);
  } else if (again.sha !== input.head_sha) {
    rec.current_head_sha = again.sha;
    rec.notes.push(`head moved from ${input.head_sha} to ${again.sha} after the check run was posted; the review was discarded`);
    return finish(rec);
  }

  const posted = postReview(ctx, input.pr, payload);
  if (!posted.ok) {
    rec.errors.push(posted.error);
    return finish(rec);
  }
  rec.review = { id: posted.id, inline: posted.inline, body: counts.body, skipped_duplicates: counts.skipped, folded: posted.folded };
  if (posted.folded) rec.notes.push('a comment line was refused (422); its findings were moved to the review body');
  return finish(rec);
}

module.exports = { runReport };
