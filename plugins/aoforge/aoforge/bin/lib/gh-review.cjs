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
 */
const client = require('./gh-client.cjs');
const { parseFindingMarkers } = require('./review/fingerprint.cjs');

const APP_TOKEN_ENV = 'AOFORGE_REVIEW_APP_TOKEN';

// The external_id the composer (86-03) stamps on the one check run per head SHA. findCheckRun prefers it over a
// run of the same name that something else created.
const CHECK_EXTERNAL_ID = 'aoforge-review';

// ─── Identity ────────────────────────────────────────────────────────────────

/**
 * The identity every call runs under. `opts` is handed to gh-client as-is (it goes to spawnSync untouched), so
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

function readOpts(ctx) {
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
  const r = client.ghRead(['api', `repos/${ctx.repo}/pulls/${pr}`], readOpts(ctx));
  if (!r.ok) return failure(ctx, `could not read pull request #${pr}`, r);
  const body = parseJson(r.stdout);
  const sha = body && body.head && body.head.sha;
  if (typeof sha !== 'string' || sha === '') {
    return { ok: false, http_status: null, error: `could not read pull request #${pr}: the response has no head SHA` };
  }
  return { ok: true, sha, state: typeof body.state === 'string' ? body.state : null };
}

function readPrFiles(ctx, pr) {
  const r = client.ghPaginate(`repos/${ctx.repo}/pulls/${pr}/files`, readOpts(ctx));
  if (!r.ok) return failure(ctx, `could not read the files of pull request #${pr}`, r);
  return { ok: true, files: r.items };
}

/**
 * The AOForge check run for `name` on `sha`, or `run: null`. All runs of that name come back (`filter=all`), so a
 * duplicate left by an old race is seen: the one AOForge created (external_id) wins, then the newest.
 */
function findCheckRun(ctx, sha, name) {
  const query = `check_name=${encodeURIComponent(name)}&filter=all&per_page=100`;
  const r = client.ghRead(['api', `repos/${ctx.repo}/commits/${sha}/check-runs?${query}`], readOpts(ctx));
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
    const r = client.ghPaginate(`repos/${ctx.repo}/pulls/${pr}/${endpoint}`, readOpts(ctx));
    if (!r.ok) return failure(ctx, `could not list the ${what} of pull request #${pr}`, r);
    for (const item of r.items) {
      if (!item || !item.user || item.user.type !== 'Bot') continue;
      for (const found of parseFindingMarkers(item.body)) fingerprints.add(found);
    }
  }
  return { ok: true, fingerprints };
}

module.exports = {
  identityFrom,
  httpStatusOf,
  readPrHead,
  readPrFiles,
  findCheckRun,
  listPostedFingerprints,
  APP_TOKEN_ENV,
};
