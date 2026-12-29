'use strict';

// gh-review-fake.cjs (TRD 86-02) — a stateful, in-memory fake GitHub for objective 86's review-posting tests.
//
// Hand-built fixture: no network, no real `gh`. It models ONE pull request and exactly the REST shapes review
// posting uses, and it REFUSES what GitHub refuses (the 50-annotation and 65,535-character limits, a review
// comment on a line outside the head diff, a completed check run with no conclusion), so a posting test that
// passes did not pass vacuously. It is separate from `gh-fake.cjs` (objectives 46-50) on purpose: that fixture
// has no check-run, review or PR-files routes and stays untouched. Install it ONLY through the client seam:
//
//     const fake = createReviewFake({ files });
//     require('../gh-client.cjs')._setRunGh(fake.runGh);
//
// so a test that passes proves every call went through gh-client.
//
// Options (all optional; an unknown option throws):
//   repo          'example-org/example-repo'   the one repository; a path under another repo is a 404
//   pr            7                            the one pull request number; any other number is a 404
//   head          'a' x 40                     the PR's head SHA (40 hex characters)
//   files         []                           pulls/{pr}/files entries for that head ({filename, patch, ...})
//   pageSize      30                           list page size (a small value lets a test prove pagination)
//   appToken      'fake-app-token'             a call whose `opts.env.GH_TOKEN` equals this is the App; any other
//                                              call is the workflow token
//   appLogin      'aoforge-review[bot]'        author of what the App writes
//   workflowLogin 'github-actions[bot]'        author of what the workflow token writes
//   checks        { app:'ok', workflow:'ok' }  per identity: 'ok', 403 or 404. 403 answers every check-run route
//                                              "Resource not accessible by integration"; 404 answers "Not Found"
//   rejectLines   []                           'path:line' strings a review comment is refused on even when the
//                                              line is in the diff
//
// Routes (every body is `--input -`, i.e. `opts.input`; a list is `--paginate --slurp`, i.e. one outer array of
// pages, or a plain GET that returns the first page; `per_page` and `page` in the query are honoured):
//   pulls/{pr} (GET), pulls/{pr}/files (list)
//   check-runs (POST), check-runs/{id} (GET, PATCH), check-runs/{id}/annotations (list),
//     commits/{sha}/check-runs?check_name=&filter=&status= (list; each page is `{total_count, check_runs}`)
//   pulls/{pr}/reviews (list, POST), pulls/{pr}/comments (list of review comments)
//   statuses/{sha} (POST)
//   issues/{pr}/comments (list, POST), issues/comments/{id} (PATCH)
//
// What the fake enforces (nothing is stored on a 422):
//   check runs   more than 50 annotations in one call; `output.summary` or `output.text` over 65,535 characters;
//                an annotation missing path / start_line / end_line / annotation_level / message, with a level
//                outside notice|warning|failure, or with start_line after end_line; status `completed` with no
//                conclusion; an `output` without a title or a summary; an empty name; a POST without head_sha.
//                A PATCH APPENDS `output.annotations` (GitHub's semantics) and ignores `head_sha`.
//   reviews      an event outside COMMENT|APPROVE|REQUEST_CHANGES; a COMMENT or REQUEST_CHANGES review with an empty
//                body and no comments; a comment whose `path:line` (side RIGHT, or LEFT) is not in the CURRENT
//                head's diff for that file, or is in `rejectLines`. One bad comment refuses the whole review.
//                The line sets come from this file's OWN minimal patch walk, not from lib/review/diff-hunks.cjs,
//                so the fake is an independent oracle. APPROVE is recorded as sent, not refused: the posting
//                code's own tests assert it never sends one. The diff is the CURRENT head's whatever the
//                request's `commit_id` says, so a push between "read the head" and "post" is a stale-head race.
//   statuses     a state outside error|failure|pending|success; a description over 140 characters; a sha that is
//                not 40 hex characters.
//   comments     an empty body; an unknown PR (404); an unknown comment id (404).
//
// Errors are rendered as real `gh api` does: status 1, stderr `gh: <message> (HTTP <code>)` (the `errors` of the
// body follow on their own lines) and stdout the JSON body, e.g.
//   {"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}
// A request field the fake does not model (not a value it refuses, a field it has no behaviour for) and an argv
// shape it does not implement both return `{ok:false, status:1, stderr:'[gh-review-fake] unsupported: <argv>'}`
// (or `... unsupported field ...`), so a gap is loud, never a quiet success. Add the shape HERE (not in a test)
// when a later TRD needs it, and add a case to gh-review-fake.test.cjs.
//
// Identity: `calls()` logs `{ args, actor: 'app'|'workflow', input }` for every call (also a refused one);
// `writes()` is the POST/PATCH subset. `push(sha, files)` is a `git push` the test made: the head moves, the files
// of the new head replace the old, and review comments are checked against the new diff from then on.
//
// Test controls:
//   push(sha, files)                       move the PR head; `files` is that head's whole diff
//   seedComment(body, {login, type})       an issue comment by another author (default a human, type 'User')
//   seedReviewComment({path, line, body, side, login, type})   the same for a review comment (no review id,
//                                          and no diff check: it is setup, not a request)
//   failNext(match, {status, message})     the next call whose argv (joined by spaces) contains `match` (string) or
//                                          matches it (RegExp) fails with that HTTP status instead; one-shot, queued
//   onWrite(fn) -> off                     fn({args, input}) runs after every SUCCESSFUL write, so a test can
//                                          `push()` mid-run (the stale-head race); `off()` removes the hook
//   calls(), writes()                      copies of the call log
//
// Live state a test may read: `checkRuns` (each stored run carries its `annotations` array; the API never serves
// that field on a run, only on the annotations route), `reviews`, `reviewComments`, `statuses` (`{ [sha]: [...] }`,
// newest first), `issueComments`, plus the getters `head` and `appToken`.
// Ids: check runs from 70001, reviews 80001, review comments 90001, issue comments 100001, statuses 110001.
// Timestamps come from an internal counter clock (1 s per mutation), never from wall time.

const { isWriteArgs } = require('../gh-client.cjs');

const BASE_TIME = Date.parse('2026-01-01T00:00:00Z');
const SHA_RE = /^[0-9a-f]{40}$/;

const MAX_ANNOTATIONS = 50;
const MAX_TEXT = 65535;

const ANNOTATION_LEVELS = new Set(['notice', 'warning', 'failure']);
const RUN_STATUSES = new Set(['queued', 'in_progress', 'completed']);
const RUN_CONCLUSIONS = new Set(['action_required', 'cancelled', 'failure', 'neutral', 'success', 'skipped', 'stale', 'timed_out']);
const RUN_KEYS = new Set(['name', 'head_sha', 'status', 'conclusion', 'external_id', 'output', 'details_url', 'started_at', 'completed_at']);
const OUTPUT_KEYS = new Set(['title', 'summary', 'text', 'annotations']);

const MAX_STATUS_DESCRIPTION = 140;
const COMMIT_STATES = new Set(['error', 'failure', 'pending', 'success']);
// A review's `event` and the `state` GitHub reports for it.
const REVIEW_STATES = { COMMENT: 'COMMENTED', APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED' };
const REVIEW_KEYS = new Set(['commit_id', 'body', 'event', 'comments']);
const REVIEW_COMMENT_KEYS = new Set(['path', 'line', 'side', 'body']);
const STATUS_KEYS = new Set(['state', 'context', 'description', 'target_url']);
const DIFF_MESSAGE = 'Pull request review thread line must be part of the diff';

const OPTION_KEYS = new Set(['repo', 'pr', 'head', 'files', 'pageSize', 'appToken', 'appLogin', 'workflowLogin', 'checks', 'rejectLines']);

const ok = (stdout = '') => ({ ok: true, status: 0, stdout, stderr: '' });
const fail = (stderr, stdout = '') => ({ ok: false, status: 1, stdout, stderr });

/** The error `gh api` prints for an HTTP failure: exit 1, `gh: <message> (HTTP <code>)`, the JSON body on stdout. */
function httpError(code, message, errors) {
  const body = {
    message,
    ...(errors && errors.length ? { errors } : {}),
    documentation_url: 'https://docs.github.com/rest',
    status: String(code),
  };
  const detail = errors && errors.length ? `\n${errors.join('\n')}` : '';
  return fail(`gh: ${message} (HTTP ${code})${detail}`, JSON.stringify(body));
}

const notFound = () => httpError(404, 'Not Found');
const unprocessable = (reason) => httpError(422, 'Unprocessable Entity', [reason]);
const unsupported = (argv) => fail(`[gh-review-fake] unsupported: ${argv.join(' ')}`);
const unsupportedField = (where, key) => fail(`[gh-review-fake] unsupported field '${key}' in ${where}`);

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const charCount = (s) => [...s].length;
const clone = (v) => (v === undefined ? v : structuredClone(v));

/**
 * The lines of one file's `patch` that a review comment can anchor to. A minimal walk: a hunk header sets both
 * counters, ' ' and '' (a context line whose trailing space was trimmed) advance both sides, '+' advances the new
 * side, '-' advances the old side, '\' ("No newline at end of file") is ignored. Anything before the first hunk is a
 * file header and is skipped; any other leading character inside a hunk is a malformed patch and throws, so a typo
 * in a test's literal patch is loud.
 * @returns {{right:Set<number>, left:Set<number>}} RIGHT = new-file lines, LEFT = old-file lines
 */
function walkPatch(patch) {
  const right = new Set();
  const left = new Set();
  if (typeof patch !== 'string' || patch === '') return { right, left };
  let oldN = 0;
  let newN = 0;
  let inHunk = false;
  for (const line of patch.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldN = Number(header[1]);
      newN = Number(header[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    const c = line[0];
    if (c === '\\') continue;
    if (c === '+') right.add(newN++);
    else if (c === '-') left.add(oldN++);
    else if (c === ' ' || c === undefined) {
      right.add(newN++);
      left.add(oldN++);
    } else {
      throw new TypeError(`gh-review-fake: not a diff line inside a hunk: ${JSON.stringify(line)}`);
    }
  }
  return { right, left };
}

/** The stored files of one head and the commentable lines of each. */
function indexFiles(files) {
  if (!Array.isArray(files)) throw new TypeError('gh-review-fake: files must be an array of pulls/{n}/files entries');
  const lines = new Map();
  const stored = files.map((f) => {
    if (!isPlain(f) || typeof f.filename !== 'string' || f.filename === '') {
      throw new TypeError('gh-review-fake: every file needs a filename');
    }
    lines.set(f.filename, walkPatch(f.patch));
    return clone(f);
  });
  return { files: stored, lines };
}

/**
 * `gh api` argv: `--paginate`, `--slurp`, `--method|-X <m>`, `--input -`, `-H <header>` and one path. Anything else
 * (a flag, a second path, `--input <file>`) is not implemented and returns null.
 */
function parseApi(argv) {
  const out = { paginate: false, slurp: false, method: null, input: false, path: null };
  for (let i = 1; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--paginate') out.paginate = true;
    else if (tok === '--slurp') out.slurp = true;
    else if (tok === '--method' || tok === '-X') {
      i++;
      out.method = String(argv[i] || '').toUpperCase();
    } else if (tok.startsWith('--method=')) out.method = tok.slice('--method='.length).toUpperCase();
    else if (tok === '--input') {
      i++;
      if (argv[i] !== '-') return null;
      out.input = true;
    } else if (tok === '-H' || tok === '--header') i++;
    else if (tok.length > 1 && tok.startsWith('-')) return null;
    else if (out.path === null) out.path = tok.replace(/^\//, '');
    else return null;
  }
  return out.path === null ? null : out;
}

function createReviewFake(options = {}) {
  if (!isPlain(options)) throw new TypeError('createReviewFake: options must be an object');
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) throw new TypeError(`createReviewFake: unknown option '${key}'`);
  }

  const repo = options.repo === undefined ? 'example-org/example-repo' : options.repo;
  const prNumber = options.pr === undefined ? 7 : options.pr;
  const pageSize = options.pageSize === undefined ? 30 : options.pageSize;
  const appToken = options.appToken === undefined ? 'fake-app-token' : options.appToken;
  const appLogin = options.appLogin === undefined ? 'aoforge-review[bot]' : options.appLogin;
  const workflowLogin = options.workflowLogin === undefined ? 'github-actions[bot]' : options.workflowLogin;
  const rejectLines = new Set(options.rejectLines === undefined ? [] : options.rejectLines);
  const checks = { app: 'ok', workflow: 'ok', ...(options.checks || {}) };

  if (typeof repo !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new TypeError('createReviewFake: repo must be owner/name');
  if (!Number.isInteger(prNumber) || prNumber < 1) throw new TypeError('createReviewFake: pr must be a positive integer');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('createReviewFake: pageSize must be a positive integer');
  if (typeof appToken !== 'string' || appToken === '') throw new TypeError('createReviewFake: appToken must be a non-empty string');
  if (!Array.isArray(options.rejectLines === undefined ? [] : options.rejectLines)) throw new TypeError('createReviewFake: rejectLines must be an array');
  for (const key of Object.keys(checks)) {
    if (key !== 'app' && key !== 'workflow') throw new TypeError(`createReviewFake: checks has no identity '${key}'`);
    if (checks[key] !== 'ok' && checks[key] !== 403 && checks[key] !== 404) throw new TypeError(`createReviewFake: checks.${key} must be 'ok', 403 or 404`);
  }

  let head = options.head === undefined ? 'a'.repeat(40) : options.head;
  if (typeof head !== 'string' || !SHA_RE.test(head)) throw new TypeError('createReviewFake: head must be 40 hex characters');
  const byHead = new Map([[head, indexFiles(options.files === undefined ? [] : options.files)]]);

  // Live state.
  const checkRuns = [];
  const reviews = [];
  const reviewComments = [];
  const issueComments = [];
  const statuses = {};

  // Internal counter clock: strictly increasing ISO strings, never wall time.
  let clock = 0;
  const tick = () => new Date(BASE_TIME + (++clock) * 1000).toISOString().replace('.000Z', 'Z');

  let nextRunId = 70001;
  let nextReviewId = 80001;
  let nextReviewCommentId = 90001;
  let nextIssueCommentId = 100001;
  let nextStatusId = 110001;

  const log = [];
  const failures = [];
  const hooks = [];

  // ─── Identity ──────────────────────────────────────────────────────────────

  function actorFor(opts) {
    const token = opts && opts.env ? opts.env.GH_TOKEN : undefined;
    return token === appToken
      ? { kind: 'app', login: appLogin, type: 'Bot' }
      : { kind: 'workflow', login: workflowLogin, type: 'Bot' };
  }

  function checkAccess(actor) {
    if (checks[actor.kind] === 403) return httpError(403, 'Resource not accessible by integration');
    if (checks[actor.kind] === 404) return notFound();
    return null;
  }

  // ─── Lists ─────────────────────────────────────────────────────────────────

  /**
   * One list answer. `--paginate --slurp` is one outer array holding one entry per page (an empty list is one empty
   * page); a plain GET is the first page. `wrap` turns a page's items into the page's body (check-run lists wrap
   * `{ total_count, check_runs }`). Only the combinations gh-client uses are implemented.
   */
  function listOf(items, ctx, wrap = (page) => page) {
    if (ctx.p.paginate !== ctx.p.slurp) return null;
    const perPage = Number(ctx.qs.get('per_page')) > 0 ? Number(ctx.qs.get('per_page')) : pageSize;
    if (ctx.p.paginate) {
      const pages = [];
      for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage));
      if (pages.length === 0) pages.push([]);
      return ok(JSON.stringify(pages.map((page) => wrap(page))));
    }
    const page = Math.max(Number(ctx.qs.get('page')) || 1, 1);
    return ok(JSON.stringify(wrap(items.slice((page - 1) * perPage, page * perPage))));
  }

  // ─── Pull request and files ────────────────────────────────────────────────

  function getPull(ctx) {
    if (Number(ctx.m[1]) !== prNumber) return notFound();
    return ok(JSON.stringify({ number: prNumber, state: 'open', head: { sha: head, ref: 'feature' }, base: { ref: 'main' } }));
  }

  function listFiles(ctx) {
    if (Number(ctx.m[1]) !== prNumber) return notFound();
    return listOf(byHead.get(head).files, ctx);
  }

  // ─── Check runs ────────────────────────────────────────────────────────────

  /** A problem with an annotation, or null. */
  function annotationProblem(a, i) {
    const at = `output.annotations[${i}]`;
    if (!isPlain(a)) return `${at} must be an object`;
    if (!isText(a.path)) return `${at}.path is required`;
    if (!Number.isInteger(a.start_line) || a.start_line < 1) return `${at}.start_line is required (a positive integer)`;
    if (!Number.isInteger(a.end_line) || a.end_line < 1) return `${at}.end_line is required (a positive integer)`;
    if (a.start_line > a.end_line) return `${at}.start_line must not be after end_line`;
    if (!ANNOTATION_LEVELS.has(a.annotation_level)) return `${at}.annotation_level must be one of notice, warning, failure`;
    if (!isText(a.message)) return `${at}.message is required`;
    return null;
  }

  /** A problem with a request's `output`, or null. */
  function outputProblem(out) {
    if (!isPlain(out)) return 'output must be an object';
    if (!isText(out.title)) return 'output.title is required';
    if (!isText(out.summary)) return 'output.summary is required';
    if (charCount(out.summary) > MAX_TEXT) return `output.summary is too long (maximum ${MAX_TEXT} characters)`;
    if (out.text !== undefined && out.text !== null) {
      if (typeof out.text !== 'string') return 'output.text must be a string';
      if (charCount(out.text) > MAX_TEXT) return `output.text is too long (maximum ${MAX_TEXT} characters)`;
    }
    if (out.annotations !== undefined) {
      if (!Array.isArray(out.annotations)) return 'output.annotations must be an array';
      if (out.annotations.length > MAX_ANNOTATIONS) return `output.annotations has ${out.annotations.length} items (maximum ${MAX_ANNOTATIONS} per request)`;
      for (let i = 0; i < out.annotations.length; i++) {
        const problem = annotationProblem(out.annotations[i], i);
        if (problem) return problem;
      }
    }
    return null;
  }

  /**
   * Validate a POST (`prev` null) or PATCH body against the run it targets and return the fields to store, or an
   * error result. Nothing is stored here: the caller commits only on success, so a refusal changes nothing.
   */
  function planRun(prev, body) {
    if (!isPlain(body)) return { error: unprocessable('the request body must be a JSON object') };
    for (const key of Object.keys(body)) {
      if (!RUN_KEYS.has(key)) return { error: unsupportedField('a check run', key) };
      if (key === 'output' && isPlain(body.output)) {
        for (const sub of Object.keys(body.output)) {
          if (!OUTPUT_KEYS.has(sub)) return { error: unsupportedField('a check run output', sub) };
        }
      }
    }
    const name = body.name !== undefined ? body.name : (prev ? prev.name : undefined);
    if (!isText(name)) return { error: unprocessable('name is required') };
    if (!prev && !isText(body.head_sha)) return { error: unprocessable('head_sha is required') };
    if (body.status !== undefined && !RUN_STATUSES.has(body.status)) return { error: unprocessable('status must be one of queued, in_progress, completed') };
    if (body.conclusion !== undefined && body.conclusion !== null && !RUN_CONCLUSIONS.has(body.conclusion)) {
      return { error: unprocessable(`conclusion must be one of ${[...RUN_CONCLUSIONS].join(', ')}`) };
    }
    const conclusion = body.conclusion !== undefined ? body.conclusion : (prev ? prev.conclusion : null);
    // GitHub: giving a conclusion sets the status to completed unless a status is given.
    let status = body.status;
    if (status === undefined) status = body.conclusion ? 'completed' : (prev ? prev.status : 'queued');
    if (status === 'completed' && !conclusion) return { error: unprocessable('conclusion is required when status is completed') };

    let output = prev ? { ...prev.output } : { title: null, summary: null, text: null, annotations_count: 0 };
    let added = [];
    if (body.output !== undefined) {
      const problem = outputProblem(body.output);
      if (problem) return { error: unprocessable(problem) };
      added = body.output.annotations || [];
      output = {
        ...output,
        title: body.output.title,
        summary: body.output.summary,
        text: body.output.text !== undefined ? body.output.text : output.text,
      };
    }
    return {
      fields: {
        name,
        status,
        conclusion: conclusion === undefined ? null : conclusion,
        external_id: body.external_id !== undefined ? body.external_id : (prev ? prev.external_id : null),
        details_url: body.details_url !== undefined ? body.details_url : (prev ? prev.details_url : null),
        started_at: body.started_at !== undefined ? body.started_at : (prev ? prev.started_at : null),
        completed_at: body.completed_at !== undefined ? body.completed_at : (prev ? prev.completed_at : null),
        output,
      },
      added: clone(added),
    };
  }

  /** The run as the API serves it: everything but the stored `annotations`. */
  function publicRun(run) {
    const rest = { ...run };
    delete rest.annotations;
    return rest;
  }

  function createCheckRun(ctx) {
    const denied = checkAccess(ctx.actor);
    if (denied) return denied;
    const plan = planRun(null, ctx.body);
    if (plan.error) return plan.error;
    const run = {
      id: nextRunId++,
      head_sha: ctx.body.head_sha,
      ...plan.fields,
      app: { slug: ctx.actor.kind },
      annotations: plan.added,
    };
    run.output.annotations_count = run.annotations.length;
    checkRuns.push(run);
    return ok(JSON.stringify(publicRun(run)));
  }

  function findRun(id) {
    return checkRuns.find((r) => r.id === Number(id)) || null;
  }

  function getCheckRun(ctx) {
    const denied = checkAccess(ctx.actor);
    if (denied) return denied;
    const run = findRun(ctx.m[1]);
    return run ? ok(JSON.stringify(publicRun(run))) : notFound();
  }

  function updateCheckRun(ctx) {
    const denied = checkAccess(ctx.actor);
    if (denied) return denied;
    const run = findRun(ctx.m[1]);
    if (!run) return notFound();
    const plan = planRun(run, ctx.body);
    if (plan.error) return plan.error;
    Object.assign(run, plan.fields);
    run.annotations.push(...plan.added); // GitHub appends: a PATCH never replaces what is already there
    run.output.annotations_count = run.annotations.length;
    return ok(JSON.stringify(publicRun(run)));
  }

  function listAnnotations(ctx) {
    const denied = checkAccess(ctx.actor);
    if (denied) return denied;
    const run = findRun(ctx.m[1]);
    return run ? listOf(run.annotations, ctx) : notFound();
  }

  function listCommitRuns(ctx) {
    const denied = checkAccess(ctx.actor);
    if (denied) return denied;
    const wanted = ctx.qs.get('check_name');
    const status = ctx.qs.get('status');
    const filter = ctx.qs.get('filter') || 'latest';
    if (filter !== 'latest' && filter !== 'all') return unprocessable("filter must be 'latest' or 'all'");
    if (status !== null && !RUN_STATUSES.has(status)) return unprocessable('status must be one of queued, in_progress, completed');
    let found = checkRuns.filter((r) => r.head_sha === ctx.m[1] && (wanted === null || r.name === wanted) && (status === null || r.status === status));
    if (filter === 'latest') {
      // GitHub's default: only the newest run of each check name.
      const newest = new Map();
      for (const r of found) newest.set(r.name, r);
      found = found.filter((r) => newest.get(r.name) === r);
    }
    const total = found.length;
    return listOf(found.map(publicRun), ctx, (page) => ({ total_count: total, check_runs: page }));
  }

  // ─── Reviews and review comments ───────────────────────────────────────────

  const userOf = (actor) => ({ login: actor.login, type: actor.type });

  /** True when `path:line` on `side` of the CURRENT head's diff can carry a review comment. */
  function inDiff(path, line, side) {
    if (rejectLines.has(`${path}:${line}`)) return false;
    const lines = byHead.get(head).lines.get(path);
    return Boolean(lines) && (side === 'LEFT' ? lines.left : lines.right).has(line);
  }

  function listReviews(ctx) {
    return Number(ctx.m[1]) === prNumber ? listOf(reviews, ctx) : notFound();
  }

  function listReviewComments(ctx) {
    return Number(ctx.m[1]) === prNumber ? listOf(reviewComments, ctx) : notFound();
  }

  /**
   * A batched review. Validated whole before anything is stored: one comment off the diff refuses the review and
   * every comment in it, exactly as GitHub does.
   */
  function postReview(ctx) {
    if (Number(ctx.m[1]) !== prNumber) return notFound();
    const b = ctx.body;
    if (!isPlain(b)) return unprocessable('the request body must be a JSON object');
    for (const key of Object.keys(b)) {
      if (!REVIEW_KEYS.has(key)) return unsupportedField('a review', key);
    }
    if (typeof b.event !== 'string' || !hasOwn(REVIEW_STATES, b.event)) return unprocessable('event must be one of COMMENT, APPROVE, REQUEST_CHANGES');
    const text = b.body === undefined || b.body === null ? '' : b.body;
    if (typeof text !== 'string') return unprocessable('body must be a string');
    if (b.commit_id !== undefined && !isText(b.commit_id)) return unprocessable('commit_id must be a string');
    const comments = b.comments === undefined ? [] : b.comments;
    if (!Array.isArray(comments)) return unprocessable('comments must be an array');
    if (b.event !== 'APPROVE' && text.trim() === '' && comments.length === 0) {
      return unprocessable('body is required when event is COMMENT or REQUEST_CHANGES and the review has no comments');
    }

    const clean = [];
    for (let i = 0; i < comments.length; i++) {
      const c = comments[i];
      if (!isPlain(c)) return unprocessable(`comments[${i}] must be an object`);
      for (const key of Object.keys(c)) {
        if (!REVIEW_COMMENT_KEYS.has(key)) return unsupportedField('a review comment', key);
      }
      if (!isText(c.path)) return unprocessable(`comments[${i}].path is required`);
      if (!Number.isInteger(c.line) || c.line < 1) return unprocessable(`comments[${i}].line is required (a positive integer)`);
      if (!isText(c.body)) return unprocessable(`comments[${i}].body is required`);
      const side = c.side === undefined ? 'RIGHT' : c.side;
      if (side !== 'RIGHT' && side !== 'LEFT') return unprocessable(`comments[${i}].side must be RIGHT or LEFT`);
      if (!inDiff(c.path, c.line, side)) return unprocessable(DIFF_MESSAGE);
      clean.push({ path: c.path, line: c.line, side, body: c.body });
    }

    const at = tick();
    const commitId = b.commit_id !== undefined ? b.commit_id : head;
    const review = {
      id: nextReviewId++,
      user: userOf(ctx.actor),
      body: text,
      state: REVIEW_STATES[b.event],
      event: b.event,
      commit_id: commitId,
      submitted_at: at,
    };
    reviews.push(review);
    for (const c of clean) {
      reviewComments.push({
        id: nextReviewCommentId++,
        pull_request_review_id: review.id,
        ...c,
        user: userOf(ctx.actor),
        commit_id: commitId,
        created_at: at,
        updated_at: at,
      });
    }
    return ok(JSON.stringify(review));
  }

  // ─── Commit statuses ───────────────────────────────────────────────────────

  function postStatus(ctx) {
    const b = ctx.body;
    if (!isPlain(b)) return unprocessable('the request body must be a JSON object');
    for (const key of Object.keys(b)) {
      if (!STATUS_KEYS.has(key)) return unsupportedField('a commit status', key);
    }
    const sha = ctx.m[1];
    if (!SHA_RE.test(sha)) return unprocessable('the status must target a full 40-character commit SHA');
    if (!COMMIT_STATES.has(b.state)) return unprocessable('state must be one of error, failure, pending, success');
    if (b.context !== undefined && !isText(b.context)) return unprocessable('context must be a non-empty string');
    if (b.description !== undefined && b.description !== null) {
      if (typeof b.description !== 'string') return unprocessable('description must be a string');
      if (charCount(b.description) > MAX_STATUS_DESCRIPTION) return unprocessable(`description is too long (maximum ${MAX_STATUS_DESCRIPTION} characters)`);
    }
    const at = tick();
    const status = {
      id: nextStatusId++,
      sha,
      state: b.state,
      context: b.context !== undefined ? b.context : 'default',
      description: b.description !== undefined ? b.description : null,
      target_url: b.target_url !== undefined ? b.target_url : null,
      creator: userOf(ctx.actor),
      created_at: at,
      updated_at: at,
    };
    if (!hasOwn(statuses, sha)) statuses[sha] = [];
    statuses[sha].unshift(status);
    return ok(JSON.stringify(status));
  }

  // ─── Issue comments (the PR's conversation) ────────────────────────────────

  function storeIssueComment(text, user) {
    const at = tick();
    const id = nextIssueCommentId++;
    const comment = {
      id,
      body: text,
      user,
      created_at: at,
      updated_at: at,
      html_url: `https://github.com/${repo}/pull/${prNumber}#issuecomment-${id}`,
    };
    issueComments.push(comment);
    return comment;
  }

  /** The body of an issue-comment write: `{ body }` and nothing else, non-empty. Returns the text or an error result. */
  function commentText(body) {
    if (!isPlain(body)) return { error: unprocessable('the request body must be a JSON object') };
    for (const key of Object.keys(body)) {
      if (key !== 'body') return { error: unsupportedField('an issue comment', key) };
    }
    if (!isText(body.body)) return { error: unprocessable('body is required') };
    return { text: body.body };
  }

  function listIssueComments(ctx) {
    return Number(ctx.m[1]) === prNumber ? listOf(issueComments, ctx) : notFound();
  }

  function postIssueComment(ctx) {
    if (Number(ctx.m[1]) !== prNumber) return notFound();
    const c = commentText(ctx.body);
    if (c.error) return c.error;
    return ok(JSON.stringify(storeIssueComment(c.text, userOf(ctx.actor))));
  }

  function patchIssueComment(ctx) {
    const comment = issueComments.find((x) => x.id === Number(ctx.m[1]));
    if (!comment) return notFound();
    const c = commentText(ctx.body);
    if (c.error) return c.error;
    comment.body = c.text;
    comment.updated_at = tick();
    return ok(JSON.stringify(comment));
  }

  // ─── Routing ───────────────────────────────────────────────────────────────

  // `list` routes take --paginate --slurp (or a plain GET); every other route takes neither.
  // `query` is the set of query keys a route understands; any other key is unsupported (loud).
  const PAGING = ['per_page', 'page'];
  const routes = [
    { method: 'GET', re: /^pulls\/(\d+)$/, query: [], handler: getPull },
    { method: 'GET', re: /^pulls\/(\d+)\/files$/, list: true, query: PAGING, handler: listFiles },
    { method: 'POST', re: /^check-runs$/, query: [], handler: createCheckRun },
    { method: 'GET', re: /^check-runs\/(\d+)$/, query: [], handler: getCheckRun },
    { method: 'PATCH', re: /^check-runs\/(\d+)$/, query: [], handler: updateCheckRun },
    { method: 'GET', re: /^check-runs\/(\d+)\/annotations$/, list: true, query: PAGING, handler: listAnnotations },
    { method: 'GET', re: /^commits\/([^/]+)\/check-runs$/, list: true, query: [...PAGING, 'check_name', 'filter', 'status'], handler: listCommitRuns },
    { method: 'GET', re: /^pulls\/(\d+)\/reviews$/, list: true, query: PAGING, handler: listReviews },
    { method: 'POST', re: /^pulls\/(\d+)\/reviews$/, query: [], handler: postReview },
    { method: 'GET', re: /^pulls\/(\d+)\/comments$/, list: true, query: PAGING, handler: listReviewComments },
    { method: 'POST', re: /^statuses\/([^/]+)$/, query: [], handler: postStatus },
    { method: 'GET', re: /^issues\/(\d+)\/comments$/, list: true, query: PAGING, handler: listIssueComments },
    { method: 'POST', re: /^issues\/(\d+)\/comments$/, query: [], handler: postIssueComment },
    { method: 'PATCH', re: /^issues\/comments\/(\d+)$/, query: [], handler: patchIssueComment },
  ];

  function dispatch(argv, entry, opts) {
    if (argv[0] !== 'api') return unsupported(argv);
    const p = parseApi(argv);
    if (!p) return unsupported(argv);

    let body = null;
    if (p.input) {
      if (opts.input === undefined) return fail('[gh-review-fake] `--input -` was given but runGh received no opts.input (the request body)');
      try {
        body = JSON.parse(opts.input);
      } catch (e) {
        return fail(`[gh-review-fake] \`--input -\` body is not valid JSON: ${e.message}`);
      }
      entry.input = clone(body);
    }
    const method = p.method || (p.input ? 'POST' : 'GET');

    const queryAt = p.path.indexOf('?');
    const rawPath = queryAt < 0 ? p.path : p.path.slice(0, queryAt);
    const qs = new URLSearchParams(queryAt < 0 ? '' : p.path.slice(queryAt + 1));
    const target = /^repos\/([^/]+\/[^/]+)\/(.+)$/.exec(rawPath);
    if (!target) return unsupported(argv);

    for (const route of routes) {
      if (route.method !== method) continue;
      const m = route.re.exec(target[2]);
      if (!m) continue;
      if ([...qs.keys()].some((k) => !route.query.includes(k))) return unsupported(argv);
      if (!route.list && (p.paginate || p.slurp)) return unsupported(argv);
      if (method === 'GET' && p.input) return unsupported(argv);
      if (target[1] !== repo) return notFound();
      const result = route.handler({ m, body, qs, p, actor: actorFor(opts), argv });
      return result === null ? unsupported(argv) : result;
    }
    return unsupported(argv);
  }

  /** `opts.input` is the request body of `gh api --input -` (a JSON string); `opts.env.GH_TOKEN` picks the identity. */
  function runGh(args, opts = {}) {
    const argv = Array.isArray(args) ? args.map(String) : [];
    const o = opts || {};
    const entry = { args: argv, actor: actorFor(o).kind, input: null };
    log.push(entry);
    // A queued failure beats everything: nothing is served, nothing is stored and no write hook fires.
    const joined = argv.join(' ');
    const at = failures.findIndex((f) => f.test(joined));
    if (at >= 0) {
      const [{ response }] = failures.splice(at, 1);
      return httpError(response.status, response.message);
    }
    const result = dispatch(argv, entry, o);
    if (result.ok && isWriteArgs(argv)) {
      for (const hook of hooks.slice()) hook({ args: argv.slice(), input: clone(entry.input) });
    }
    return result;
  }

  // ─── Test controls ─────────────────────────────────────────────────────────

  /** A `git push` the test made: the PR head becomes `sha` and `files` are its diff. No call is recorded. */
  function push(sha, files) {
    if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new TypeError('gh-review-fake: push needs a 40-hex sha');
    byHead.set(sha, indexFiles(files));
    head = sha;
  }

  /**
   * The next call whose argv (joined by spaces) contains `match` (string) or matches it (RegExp) gets an HTTP error
   * instead: `{ status, message }` rendered in gh's error shape. One-shot; several queue and are served in order.
   */
  function failNext(match, response) {
    let test;
    if (typeof match === 'string' && match !== '') test = (text) => text.includes(match);
    else if (match instanceof RegExp) {
      test = (text) => {
        match.lastIndex = 0;
        return match.test(text);
      };
    } else throw new TypeError('gh-review-fake: failNext needs a non-empty string or a RegExp');
    if (!isPlain(response) || !Number.isInteger(response.status) || response.status < 400 || response.status > 599) {
      throw new TypeError('gh-review-fake: failNext needs a response { status (400-599), message }');
    }
    failures.push({ test, response: { status: response.status, message: response.message === undefined ? `HTTP ${response.status}` : String(response.message) } });
  }

  /** `fn({ args, input })` runs after every successful write. Returns a function that removes the hook. */
  function onWrite(fn) {
    if (typeof fn !== 'function') throw new TypeError('gh-review-fake: onWrite needs a function');
    hooks.push(fn);
    return () => {
      const at = hooks.indexOf(fn);
      if (at >= 0) hooks.splice(at, 1);
    };
  }

  /** Another author's PR conversation comment (default a human). Returns the stored comment. */
  function seedComment(body, { login = 'example-human', type = 'User' } = {}) {
    if (typeof body !== 'string' || body === '') throw new TypeError('gh-review-fake: seedComment needs a body');
    return storeIssueComment(body, { login, type });
  }

  /** Another author's review comment (default a human). Setup, not a request: the diff is not checked. */
  function seedReviewComment({ path, line, body, side = 'RIGHT', login = 'example-human', type = 'User' } = {}) {
    if (typeof path !== 'string' || path === '' || !Number.isInteger(line) || typeof body !== 'string' || body === '') {
      throw new TypeError('gh-review-fake: seedReviewComment needs path, line and body');
    }
    const at = tick();
    const comment = {
      id: nextReviewCommentId++,
      pull_request_review_id: null,
      path,
      line,
      side,
      body,
      user: { login, type },
      commit_id: head,
      created_at: at,
      updated_at: at,
    };
    reviewComments.push(comment);
    return comment;
  }

  const copyEntry = (e) => ({ args: e.args.slice(), actor: e.actor, input: clone(e.input) });

  return {
    runGh,
    push,
    seedComment,
    seedReviewComment,
    failNext,
    onWrite,
    calls: () => log.map(copyEntry),
    writes: () => log.filter((e) => isWriteArgs(e.args)).map(copyEntry),
    checkRuns,
    reviews,
    reviewComments,
    statuses,
    issueComments,
    get head() { return head; },
    get appToken() { return appToken; },
  };
}

module.exports = { createReviewFake };
