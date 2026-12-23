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
//   pulls/{pr}/reviews (list, POST), pulls/{pr}/comments (list)                       [Task 2]
//   statuses/{sha} (POST)                                                              [Task 2]
//   issues/{pr}/comments (list, POST), issues/comments/{id} (PATCH)                    [Task 2]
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
//                code's own tests assert it never sends one.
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
// Live state a test may read: `checkRuns` (each stored run carries its `annotations` array; the API never serves
// that field on a run, only on the annotations route), `reviews`, `reviewComments`, `statuses` (`{ [sha]: [...] }`,
// newest first), `issueComments`, plus the getters `head` and `appToken`.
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

  // Internal counter clock: strictly increasing ISO strings, never wall time.
  let clock = 0;
  const tick = () => new Date(BASE_TIME + (++clock) * 1000).toISOString().replace('.000Z', 'Z');

  let nextRunId = 70001;

  const log = [];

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
    return dispatch(argv, entry, o);
  }

  // ─── Test controls ─────────────────────────────────────────────────────────

  /** A `git push` the test made: the PR head becomes `sha` and `files` are its diff. No call is recorded. */
  function push(sha, files) {
    if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new TypeError('gh-review-fake: push needs a 40-hex sha');
    byHead.set(sha, indexFiles(files));
    head = sha;
  }

  const copyEntry = (e) => ({ args: e.args.slice(), actor: e.actor, input: clone(e.input) });

  return {
    runGh,
    push,
    calls: () => log.map(copyEntry),
    writes: () => log.filter((e) => isWriteArgs(e.args)).map(copyEntry),
    checkRuns,
    get head() { return head; },
    get appToken() { return appToken; },
  };
}

module.exports = { createReviewFake };
