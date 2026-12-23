'use strict';

/**
 * gh-review.cjs — objective 86, TRD 86-04 (POST-01, POST-02, POST-04, QUAL-02)
 * The one place review code talks to GitHub. It is a thin poster with no policy in it: what to say lives in the
 * composer (86-03), when to say it in the orchestrator (86-05). Every GitHub call goes through gh-client
 * (ghRead, ghWrite, ghPaginate): this file adds no HTTP client, no dependency and no process spawn, so pacing, the
 * write budget and the secondary-rate-limit retry apply to review posting like every other writer.
 *
 * Boundary (lib/review/boundary.repo.test.cjs): this file is a review sibling, so it requires only Node built-ins,
 * `./review/*.cjs` and `./gh-client.cjs`.
 *
 * Every function takes `ctx = { repo: 'owner/name', identity }` first, with `identity` from identityFrom(). Results
 * are plain objects, never thrown, so a caller can branch on them: `{ ok: true, ... }` or `{ ok: false, error,
 * http_status }` (`http_status` is the HTTP code GitHub answered with, or null for a failure that had none). A
 * check-run call that GitHub refuses with 403 or 404 adds `unavailable: true`: that is the expected signal to fall back
 * to a commit status plus the sticky comment, not an error to throw. The App token never appears in a result, an
 * error message or an identity's JSON; only `identity.opts.env` holds it.
 *
 *   identityFrom(env = process.env) -> { kind: 'app' | 'workflow', describe, opts }
 *       AOFORGE_REVIEW_APP_TOKEN set -> every call runs with GH_TOKEN set to it; otherwise the ambient token
 *   httpStatusOf(r) -> number | null              the HTTP code of a failed gh result
 *   readPrHead(ctx, pr) -> { ok: true, sha, state } | { ok: false, http_status, error }
 *   readPrFiles(ctx, pr) -> { ok: true, files } | { ok: false, http_status, error }
 *   findCheckRun(ctx, sha, name) -> { ok: true, run | null } | { ok: false, unavailable, http_status, error }
 *   listPostedFingerprints(ctx, pr) -> { ok: true, fingerprints: Set } | { ok: false, http_status, error }
 *       finding markers already posted on the PR by a Bot user (a human quoting a marker does not count)
 *   upsertCheckRun(ctx, payload) -> { ok: true, id, created, annotation_calls, annotations_posted, annotations_skipped }
 *       | { ok: false, unavailable: true, http_status, error }        403/404, nothing written: fall back
 *       | { ok: false, unavailable: false, partial: true, id, http_status, error }   some of it was written
 *       | { ok: false, unavailable: false, http_status, error }
 *       payload = { name, head_sha, external_id, status, conclusion, output: { title, summary, text }, annotations }.
 *       One run per head SHA: an existing run is updated (never created twice) and an annotation whose fingerprint tag
 *       is already on it is skipped, because GitHub APPENDS annotations on update. At most 50 annotations per call: the
 *       first page rides the create or the update, each later page is one more update that repeats title, summary and
 *       text (GitHub may not carry them over from the first call).
 *   updateCheckRun(ctx, id, body) -> { ok: true, id } | { ok: false, unavailable, http_status, error }   one PATCH
 *   postReview(ctx, pr, { commit_id, body, comments: [{ path, line, side, body }] })
 *       -> { ok: true, id, inline, folded } | { ok: false, http_status, error }
 *       The event is always COMMENT and set here: a payload that carries an `event` key throws a TypeError before any
 *       call. A 422 with inline comments is retried once with every comment folded into the body, so one bad line
 *       cannot fail the review.
 *   postStatus(ctx, sha, { state, context, description, target_url }) -> { ok: true } | { ok: false, http_status, error }
 *   upsertStickyComment(ctx, pr, body) -> { ok: true, id, created } | { ok: false, http_status, error }
 *       `body` must start with the sticky marker (a TypeError otherwise). The one bot comment whose first line is the
 *       marker is edited in place; a human comment that quotes the marker is not it.
 */
const client = require('./gh-client.cjs');
const { parseFindingMarkers, parseAnnotationTag, isStickyBody, STICKY_MARKER } = require('./review/fingerprint.cjs');

const APP_TOKEN_ENV = 'AOFORGE_REVIEW_APP_TOKEN';

// GitHub accepts at most 50 annotations in one check-run request.
const ANNOTATIONS_PER_CALL = 50;
// A review is never anything but a comment: the posting code does not approve or request changes (proposal non-goal).
const REVIEW_EVENT = 'COMMENT';
// The most characters a commit-status description may hold.
const STATUS_DESCRIPTION_MAX = 140;

// The external_id the composer (86-03) stamps on the one check run per head SHA. findCheckRun prefers it over a
// run of the same name that something else created.
const CHECK_EXTERNAL_ID = 'aoforge-review';

// ─── Identity ────────────────────────────────────────────────────────────────

/**
 * The identity every call runs under. `opts` is handed to gh-client as-is (gh-client passes it to the gh process untouched), so
 * `{ env: { ...env, GH_TOKEN } }` selects the token gh authenticates with: gh prefers GH_TOKEN over GITHUB_TOKEN.
 * `opts` and `toJSON` are not enumerable, so printing, spreading or JSON.stringify-ing an identity never shows the
 * token. Callers must never log `identity.opts`.
 */
function identityFrom(env = process.env) {
  const raw = env ? env[APP_TOKEN_ENV] : undefined;
  const token = typeof raw === 'string' ? raw.trim() : '';
  const shown = token
    ? { kind: 'app', describe: 'GitHub App token' }
    : { kind: 'workflow', describe: 'workflow token (GH_TOKEN / GITHUB_TOKEN)' };
  const identity = { ...shown };
  Object.defineProperty(identity, 'opts', { value: token ? { env: { ...env, GH_TOKEN: token } } : {}, enumerable: false });
  Object.defineProperty(identity, 'toJSON', { value: () => ({ ...shown }), enumerable: false });
  return identity;
}

function optsOf(ctx) {
  if (!ctx || typeof ctx.repo !== 'string' || !ctx.identity || !ctx.identity.opts) {
    throw new TypeError('gh-review: ctx must be { repo, identity } with identity from identityFrom()');
  }
  return ctx.identity.opts;
}

// ─── Errors ──────────────────────────────────────────────────────────────────

const HTTP_IN_STDERR = /\(HTTP (\d{3})\)/;

function parseJson(text) {
  if (typeof text !== 'string' || text === '') return null;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/**
 * The HTTP code of a failed gh result, or null when it had none (no network, gh missing). gh prints
 * `gh: <message> (HTTP <code>)` on stderr and the JSON body, with `"status":"<code>"`, on stdout. The result's own
 * `status` is the process exit code and is never read as a code.
 */
function httpStatusOf(r) {
  if (!r || typeof r !== 'object') return null;
  const m = HTTP_IN_STDERR.exec(String(r.stderr || ''));
  if (m) return Number(m[1]);
  const body = parseJson(r.stdout);
  if (body && body.status !== undefined) {
    const n = Number(body.status);
    if (Number.isInteger(n) && n >= 100 && n <= 599) return n;
  }
  return null;
}

function errorDetails(errors) {
  if (!Array.isArray(errors)) return '';
  return errors
    .map((e) => (typeof e === 'string' ? e : e && typeof e.message === 'string' ? e.message : ''))
    .filter(Boolean)
    .join('; ');
}

/** What a failed gh call said: the JSON message (with its error details), else the first stderr line, else `r.error`. */
function reason(r) {
  const body = parseJson(r && r.stdout);
  if (body && typeof body.message === 'string' && body.message) {
    const detail = errorDetails(body.errors);
    return detail ? `${body.message}: ${detail}` : body.message;
  }
  const line = String((r && r.stderr) || '').split('\n').map((l) => l.trim()).find(Boolean);
  if (line) return line;
  if (r && typeof r.error === 'string' && r.error) return r.error;
  return 'gh failed';
}

/** A message with the App token, if this identity has one, replaced: it must not leave this module in a result. */
function scrub(ctx, text) {
  const env = ctx && ctx.identity && ctx.identity.opts && ctx.identity.opts.env;
  const token = env && typeof env.GH_TOKEN === 'string' ? env.GH_TOKEN : '';
  return token ? text.split(token).join('***') : text;
}

/** `{ ok: false, http_status, error: '<what>: <reason>' }` for a failed gh result. */
function failure(ctx, what, r) {
  return { ok: false, http_status: httpStatusOf(r), error: scrub(ctx, `${what}: ${reason(r)}`) };
}

/** As `failure`, for a check-run call: 403 and 404 mean check runs are unavailable to this identity. */
function checkFailure(ctx, what, r) {
  const f = failure(ctx, what, r);
  return { ok: false, unavailable: f.http_status === 403 || f.http_status === 404, http_status: f.http_status, error: f.error };
}

const shortSha = (sha) => String(sha).slice(0, 7);

// ─── The read side ───────────────────────────────────────────────────────────

function readPrHead(ctx, pr) {
  const r = client.ghRead(['api', `repos/${ctx.repo}/pulls/${pr}`], optsOf(ctx));
  if (!r.ok) return failure(ctx, `could not read pull request #${pr}`, r);
  const body = parseJson(r.stdout);
  const sha = body && body.head && body.head.sha;
  if (typeof sha !== 'string' || sha === '') {
    return { ok: false, http_status: null, error: `could not read pull request #${pr}: the response has no head SHA` };
  }
  return { ok: true, sha, state: typeof body.state === 'string' ? body.state : null };
}

function readPrFiles(ctx, pr) {
  const r = client.ghPaginate(`repos/${ctx.repo}/pulls/${pr}/files`, optsOf(ctx));
  if (!r.ok) return failure(ctx, `could not read the files of pull request #${pr}`, r);
  return { ok: true, files: r.items };
}

/**
 * The AOForge check run for `name` on `sha`, or `run: null`. All runs of that name come back (`filter=all`), so a
 * duplicate left by an old race is seen: the one AOForge created (external_id) wins, then the newest.
 */
function findCheckRun(ctx, sha, name) {
  const query = `check_name=${encodeURIComponent(name)}&filter=all&per_page=100`;
  const r = client.ghRead(['api', `repos/${ctx.repo}/commits/${sha}/check-runs?${query}`], optsOf(ctx));
  if (!r.ok) return checkFailure(ctx, `could not list the check runs of ${shortSha(sha)}`, r);
  const body = parseJson(r.stdout);
  if (!body || !Array.isArray(body.check_runs)) {
    return { ok: false, unavailable: false, http_status: null, error: `could not list the check runs of ${shortSha(sha)}: unparseable response` };
  }
  const rank = (run) => (run.external_id === CHECK_EXTERNAL_ID ? 1 : 0);
  const mine = body.check_runs
    .filter((run) => run && run.name === name && run.head_sha === sha)
    .sort((a, b) => rank(b) - rank(a) || b.id - a.id);
  return { ok: true, run: mine[0] || null };
}

/**
 * The finding fingerprints already posted on the PR, read back from its review comments and review bodies (both
 * paginated: GitHub returns 30 by default, so a marker on page 2 would otherwise be missed and posted twice).
 * Only a Bot user's markers count: a human who quotes a marker has not posted that finding.
 */
function listPostedFingerprints(ctx, pr) {
  const fingerprints = new Set();
  for (const [what, endpoint] of [['review comments', 'comments'], ['reviews', 'reviews']]) {
    const r = client.ghPaginate(`repos/${ctx.repo}/pulls/${pr}/${endpoint}`, optsOf(ctx));
    if (!r.ok) return failure(ctx, `could not list the ${what} of pull request #${pr}`, r);
    for (const item of r.items) {
      if (!item || !item.user || item.user.type !== 'Bot') continue;
      for (const found of parseFindingMarkers(item.body)) fingerprints.add(found);
    }
  }
  return { ok: true, fingerprints };
}

// ─── The write side ──────────────────────────────────────────────────────────

/** One REST write through gh-client (paced, budgeted): a JSON body on `--input -`, under the call's identity. */
function write(ctx, method, apiPath, body) {
  return client.ghWrite(['api', '--method', method, `repos/${ctx.repo}/${apiPath}`, '--input', '-'], {
    ...optsOf(ctx),
    input: JSON.stringify(body),
  });
}

/** The `id` of a created or updated object in a successful write's JSON answer, or null. */
function idOf(r) {
  const body = parseJson(r && r.stdout);
  return body && Number.isInteger(body.id) ? body.id : null;
}

function chunk(items, size) {
  const pages = [];
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size));
  return pages;
}

/**
 * The fingerprint tags of the annotations a run already holds (read paginated: the list is 30 a page by default).
 * An annotation without a tag is not in the set: it cannot be told apart, so it is sent.
 */
function annotationTagsOf(ctx, runId) {
  const r = client.ghPaginate(`repos/${ctx.repo}/check-runs/${runId}/annotations`, optsOf(ctx));
  if (!r.ok) return checkFailure(ctx, `could not list the annotations of check run ${runId}`, r);
  const tags = new Set();
  for (const a of r.items) {
    const tag = a ? parseAnnotationTag(a.raw_details) : null;
    if (tag) tags.add(tag);
  }
  return { ok: true, tags };
}

/** The `output` of one check-run call. Every page repeats title, summary and text; only the annotations differ. */
function outputOf(payload, page) {
  const out = { title: payload.output.title, summary: payload.output.summary };
  if (typeof payload.output.text === 'string') out.text = payload.output.text;
  if (page.length > 0) out.annotations = page;
  return out;
}

function assertRunPayload(payload) {
  const ok = payload && typeof payload === 'object'
    && typeof payload.name === 'string' && payload.name !== ''
    && typeof payload.head_sha === 'string' && payload.head_sha !== ''
    && payload.output && typeof payload.output === 'object';
  if (!ok) throw new TypeError('upsertCheckRun: payload needs { name, head_sha, output: { title, summary, text }, annotations }');
}

/**
 * The one check run per head SHA. An existing run for that name and SHA is updated, never created again, and the
 * annotations it already holds (by fingerprint tag) are not sent again. 50 annotations per call: the first page with
 * the create or update, every later page as one further update.
 */
function upsertCheckRun(ctx, payload) {
  assertRunPayload(payload);
  const found = findCheckRun(ctx, payload.head_sha, payload.name);
  if (!found.ok) return found;

  const all = Array.isArray(payload.annotations) ? payload.annotations : [];
  let todo = all;
  if (found.run) {
    const held = annotationTagsOf(ctx, found.run.id);
    if (!held.ok) return held;
    todo = all.filter((a) => {
      const tag = parseAnnotationTag(a && a.raw_details);
      return tag === null || !held.tags.has(tag);
    });
  }
  const pages = chunk(todo, ANNOTATIONS_PER_CALL);

  const fields = {
    name: payload.name,
    external_id: payload.external_id,
    status: payload.status,
    conclusion: payload.conclusion,
    output: outputOf(payload, pages[0] || []),
  };
  const first = found.run
    ? write(ctx, 'PATCH', `check-runs/${found.run.id}`, fields)
    : write(ctx, 'POST', 'check-runs', { ...fields, head_sha: payload.head_sha });
  const what = `could not ${found.run ? 'update' : 'create'} the ${payload.name} check run on ${shortSha(payload.head_sha)}`;
  if (!first.ok) return checkFailure(ctx, what, first);

  const id = found.run ? found.run.id : idOf(first);
  if (id === null) {
    return { ok: false, unavailable: false, partial: true, id: null, http_status: null, error: `${what}: the response has no id` };
  }
  for (let i = 1; i < pages.length; i++) {
    const next = write(ctx, 'PATCH', `check-runs/${id}`, { output: outputOf(payload, pages[i]) });
    if (!next.ok) {
      const f = failure(ctx, `could not add annotation page ${i + 1} of ${pages.length} to check run ${id}`, next);
      return { ok: false, unavailable: false, partial: true, id, http_status: f.http_status, error: f.error };
    }
  }
  return {
    ok: true,
    id,
    created: !found.run,
    annotation_calls: Math.max(1, pages.length),
    annotations_posted: todo.length,
    annotations_skipped: all.length - todo.length,
  };
}

/** One PATCH of an existing run (a superseded note on an older head's run). */
function updateCheckRun(ctx, id, body) {
  const r = write(ctx, 'PATCH', `check-runs/${id}`, body);
  if (!r.ok) return checkFailure(ctx, `could not update check run ${id}`, r);
  return { ok: true, id };
}

/**
 * One batched review, always `event: COMMENT`. The event is not an input: a payload that carries one is a programming
 * error and throws before any call. A 422 is what GitHub answers when one comment line is not in the diff, and it
 * refuses the whole review, so the review is posted once more with the comments folded into the body.
 */
function postReview(ctx, pr, payload) {
  if (!payload || typeof payload !== 'object') throw new TypeError('postReview: payload must be { commit_id, body, comments }');
  if (Object.prototype.hasOwnProperty.call(payload, 'event')) throw new TypeError('postReview sets event itself (COMMENT)');
  const summary = String(payload.body === undefined || payload.body === null ? '' : payload.body);
  const comments = (Array.isArray(payload.comments) ? payload.comments : [])
    .map((c) => ({ path: c.path, line: c.line, side: c.side || 'RIGHT', body: c.body }));

  const send = (body, inline) => write(ctx, 'POST', `pulls/${pr}/reviews`, {
    commit_id: payload.commit_id,
    body,
    event: REVIEW_EVENT,
    ...(inline.length > 0 ? { comments: inline } : {}),
  });
  const what = `could not post the review on pull request #${pr}`;

  const first = send(summary, comments);
  if (first.ok) return { ok: true, id: idOf(first), inline: comments.length, folded: false };
  if (httpStatusOf(first) !== 422 || comments.length === 0) return failure(ctx, what, first);

  const folded = `${summary}\n\n**Findings that could not be placed on a line**\n\n`
    + comments.map((c) => `- \`${c.path}:${c.line}\`\n\n${c.body}`).join('\n\n');
  const retry = send(folded, []);
  if (retry.ok) return { ok: true, id: idOf(retry), inline: 0, folded: true };
  return failure(ctx, what, retry);
}

/** `text` collapsed to one line and cut to `max` characters (code points), with an ellipsis when it was cut. */
function clip(text, max) {
  const chars = [...String(text).replace(/\s+/g, ' ').trim()];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, Math.max(0, max - 3)).join('')}...`;
}

/** The commit status the fallback posts when check runs are unavailable. */
function postStatus(ctx, sha, { state, context, description, target_url: targetUrl } = {}) {
  const body = { state, context };
  if (description !== undefined && description !== null) body.description = clip(description, STATUS_DESCRIPTION_MAX);
  if (targetUrl) body.target_url = targetUrl;
  const r = write(ctx, 'POST', `statuses/${sha}`, body);
  if (!r.ok) return failure(ctx, `could not post ${context} on ${shortSha(sha)}`, r);
  return { ok: true };
}

/**
 * The one sticky summary comment on the PR: the Bot comment whose first line is the marker is edited in place, else a
 * new one is posted, so a re-run never leaves two. A human comment that quotes the marker is a different comment.
 */
function upsertStickyComment(ctx, pr, body) {
  if (!isStickyBody(body)) throw new TypeError(`upsertStickyComment: the body's first line must be ${STICKY_MARKER}`);
  const listed = client.ghPaginate(`repos/${ctx.repo}/issues/${pr}/comments`, optsOf(ctx));
  if (!listed.ok) return failure(ctx, `could not list the comments of pull request #${pr}`, listed);
  const existing = listed.items.find((c) => c && Number.isInteger(c.id) && c.user && c.user.type === 'Bot' && isStickyBody(c.body));
  const r = existing
    ? write(ctx, 'PATCH', `issues/comments/${existing.id}`, { body })
    : write(ctx, 'POST', `issues/${pr}/comments`, { body });
  if (!r.ok) return failure(ctx, `could not post the summary comment on pull request #${pr}`, r);
  return { ok: true, id: existing ? existing.id : idOf(r), created: !existing };
}

module.exports = {
  identityFrom,
  httpStatusOf,
  readPrHead,
  readPrFiles,
  findCheckRun,
  upsertCheckRun,
  updateCheckRun,
  listPostedFingerprints,
  postReview,
  postStatus,
  upsertStickyComment,
  ANNOTATIONS_PER_CALL,
  APP_TOKEN_ENV,
};
