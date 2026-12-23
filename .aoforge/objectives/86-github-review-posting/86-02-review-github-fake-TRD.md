---
objective: 86-github-review-posting
trd: "02"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs
autonomous: true
requirements: [POST-01, POST-04, POST-06]
must_haves:
  truths:
    - "A stateful in-memory fake GitHub answers every REST shape review posting uses (PR head and files, check runs and their annotations, reviews and review comments, commit statuses, issue comments) through gh-client's `_setRunGh` seam, with no network"
    - "The fake enforces the GitHub limits the posting code must respect: more than 50 annotations in one call, a summary or text over 65,535 characters, or a review comment on a line outside the head diff is a 422 that stores nothing"
    - "The fake tells the App token from the workflow token per call (`opts.env.GH_TOKEN`) and can refuse check runs for either identity with 403 or 404, so the fallback path is testable"
    - "A test can move the PR head (a push) between calls, so the stale-head guard is testable; an argv the fake does not implement fails loudly"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs
      provides: "createReviewFake(options) -> { runGh, push, seedComment, failNext, onWrite, calls, writes, checkRuns, reviews, reviewComments, statuses, issueComments }"
      min_lines: 250
    - path: plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs
      provides: "self-test of every route, limit and knob"
  key_links:
    - from: "gh-review-fake.cjs runGh(args, opts)"
      to: "gh-client _setRunGh"
      via: "tests install the fake only through the client seam"
      pattern: "_setRunGh\\(fake\\.runGh\\)"
---

# TRD 86-02: A fake GitHub for review posting

<objective>
Build the hand-made, stateful fake GitHub that every posting test in objective 86 runs against, installed through
gh-client's `_setRunGh` seam: PR head and files, check runs with annotations, batched reviews with comments, commit
statuses and issue comments, plus the identity and failure knobs the fallback and stale-head paths need.

Purpose: success criterion 5 is a "three-push fake-GitHub scenario". The existing `__fixtures__/gh-fake.cjs` (1,754
lines, objective 46-50) has no check-run, review or PR-files routes; a focused fake keeps that shared fixture untouched
and models exactly the GitHub behaviours that make the posting tests meaningful (the 50-annotation and 65,535-character
limits, append-on-PATCH annotations, the whole-review 422 on a bad line, 403 for a token without checks).
Output: `__fixtures__/gh-review-fake.cjs` and its self-test `lib/gh-review-fake.test.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
How a test installs a fake today (gh-check-cli.test.cjs), copy this exactly:

```js
const client = require('./gh-client.cjs');
const { createFakeGitHub } = require('./__fixtures__/gh-fake.cjs');
beforeEach(() => { client._setSleep(() => {}); client._setNow(() => 0); fake = createFakeGitHub({ repo: 'o/r' }); client._setRunGh(fake.runGh); });
afterEach(() => { client._resetClient(); });
```

The runner contract every fake answers (gh-client `defaultRunGh`): `runGh(args, opts)` returns
`{ ok, status, stdout, stderr }`; `opts.input` is the JSON body of `gh api ... --input -`; `opts.env` (when present) is the
child environment. gh-client calls a list endpoint as `['api', '--paginate', '--slurp', path]` and expects stdout to be
an array of pages (`[[...items]]`); a single resource is `['api', path]`; a write is
`['api', '--method', 'POST'|'PATCH', path, '--input', '-']`.

How real `gh api` reports an HTTP error (what the posting code parses): exit status 1, stderr
`gh: Resource not accessible by integration (HTTP 403)` / `gh: Not Found (HTTP 404)` /
`gh: Unprocessable Entity (HTTP 422)`, stdout the JSON body, e.g.
`{"message":"Resource not accessible by integration","documentation_url":"https://docs.github.com/rest","status":"403"}`.

Loud-gap rule from gh-fake.cjs: "an argv shape the fake does not implement returns
`{ok:false, status:1, stderr:'[gh-fake] unsupported: <argv>'}` so a gap is loud, never a quiet success."

gh-fake's comment model to mirror: `{ id, body, user: { login }, created_at, updated_at, html_url }`; database ids are
large integers distinct from PR numbers.
</codebase_examples>

<anti_patterns>
- Do not extend `__fixtures__/gh-fake.cjs` (shared by objectives 46-50 tests); this fake is separate on purpose.
- Do not let the fake accept what GitHub refuses (more than 50 annotations, a comment off the diff): a permissive fake
  makes every posting test pass vacuously.
- No real tokens or GitHub token prefixes (`ghp_`, `ghs_`, `github_pat_`) in fixtures: the security sweep flags them. Use
  `fake-app-token` / `fake-workflow-token`.
- No network, no port, never 8080; no `Date.now()` in stored timestamps (use an internal counter clock as gh-fake does).
</anti_patterns>

<error_recovery>
- If the self-test passes with gh-client's pacing sleeping for real, `_setSleep(() => {})` and `_setNow(() => 0)` were not
  installed; the suite must stay fast.
- If a route misses because of a query string (`?check_name=...`), split the path on `?` and decode the query with
  `URLSearchParams` before matching.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-fake.cjs (lines 1-130 and createFakeGitHub's option handling: the house style to mirror)
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs (ghRead, ghWrite, ghPaginate argv shapes; isWriteArgs)
@plugins/aoforge/aoforge/bin/lib/gh-fake.test.cjs (self-test style)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: PR, files and check-run routes with GitHub's limits</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs, plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs</files>
  <action>
RED first: write self-test cases 1-6 and 11-12 (test list) against an empty module, then build the fake.

`createReviewFake(options)` options (all optional): `repo` ('example-org/example-repo'), `pr` (7), `head` (40-hex,
default 'a' x 40), `files` (array of pulls/{n}/files entries for that head; default []), `pageSize` (30; small values let
tests prove pagination), `appToken` ('fake-app-token'), `appLogin` ('aoforge-review[bot]'), `workflowLogin`
('github-actions[bot]'), `checks` (`{ app: 'ok'|403|404, workflow: 'ok'|403|404 }`, default both 'ok'), `rejectLines`
(array of `'path:line'` strings that a review comment is refused on even when in the diff).

Identity per call: `opts && opts.env && opts.env.GH_TOKEN === appToken` → actor `{ kind: 'app', login: appLogin, type:
'Bot' }`, otherwise the workflow actor `{ kind: 'workflow', login: workflowLogin, type: 'Bot' }`. Every call is logged as
`{ args, actor: kind, input: parsed body or null }`; `calls()` returns the log, `writes()` only POST/PATCH entries.

State per head: `push(sha, files)` sets the PR head to `sha` and stores `files` for it (a git push); `GET pulls/{n}`
returns `{ number, state: 'open', head: { sha, ref: 'feature' }, base: { ref: 'main' } }`; an unknown PR number → 404.
`--paginate --slurp repos/{repo}/pulls/{n}/files` → `[[...files of the current head]]` split into pages of `pageSize`
(still one outer array; gh-client flattens). Commentable RIGHT lines per file are derived by the fake's OWN minimal
patch walk (hunk header, ' '/'' context and '+' advance the new counter, '-' does not, '\' ignored), not by importing
`lib/review/diff-hunks.cjs`, so the fake is an independent oracle.

Check runs (`repos/{repo}/check-runs`, `repos/{repo}/check-runs/{id}`, `repos/{repo}/check-runs/{id}/annotations`,
`repos/{repo}/commits/{sha}/check-runs?check_name=<url-encoded>`):
- POST creates `{ id (from 70001), name, head_sha, status, conclusion, external_id, output: { title, summary, text,
  annotations_count }, app: { slug: actor kind } }`, storing annotations separately.
- PATCH merges top-level fields (`name`, `status`, `conclusion`, `external_id`, `output` title/summary/text) and APPENDS
  `output.annotations` (GitHub semantics); `head_sha` in a PATCH body is ignored.
- GET list filters by `check_name` (decoded) and head SHA → `{ total_count, check_runs: [...] }`.
- `--paginate --slurp .../annotations` returns stored annotations, paged.
- 422 (nothing stored) for: more than 50 annotations in one call; `output.summary` or `output.text` longer than 65,535;
  an annotation missing `path`, `start_line`, `end_line`, `annotation_level` or `message`, or with a level outside
  `notice|warning|failure`; `status: 'completed'` without `conclusion`; a PATCH whose `output` lacks `title` or `summary`;
  an empty `name`.
- `checks[actor.kind] === 403` → every check-run route answers 403 "Resource not accessible by integration"; `404` →
  "Not Found". Errors use the real gh shape (codebase_examples).
- Exposed live: `checkRuns` (array of stored runs, each with `annotations` array).

Header comment in gh-fake's style: what it models, every option, the error shape, the loud-gap rule, "install ONLY
through `client._setRunGh(fake.runGh)`".
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` exits 0</verify>
  <done>Cases 1-6, 11 and 12 pass; RED observed first; no route accepts what GitHub refuses.</done>
  <recovery>If a write is not seen as a write by `writes()`, classify with gh-client's exported `isWriteArgs(args)` as gh-fake does.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Review, comment and status routes, failure injection and write hooks</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs, plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs</files>
  <action>
RED first: self-test cases 7-10 and 13-14, then the routes.

Reviews (`repos/{repo}/pulls/{n}/reviews`, `repos/{repo}/pulls/{n}/comments`):
- POST body `{ commit_id, body, event, comments?: [{ path, line, side, body }] }`. 422 (nothing stored) when: `event`
  is not one of `COMMENT|APPROVE|REQUEST_CHANGES`; `event` is COMMENT or REQUEST_CHANGES with an empty body and no
  comments; any comment's `path:line` is not a RIGHT line of the current head's diff for that file, or is listed in
  `rejectLines` (message "Pull request review thread line must be part of the diff"). The fake records `event` as sent
  (it does not refuse APPROVE: the posting code's own tests assert it never sends one).
- Stored review: `{ id (from 80001), user: { login, type: 'Bot' }, body, state: 'COMMENTED' (APPROVED /
  CHANGES_REQUESTED for the other events), event, commit_id }`; each comment `{ id (from 90001), pull_request_review_id,
  path, line, side, body, user, commit_id }`.
- `--paginate --slurp` GET of reviews and of review comments, paged by `pageSize`.

Commit statuses: POST `repos/{repo}/statuses/{sha}` `{ state, context, description, target_url? }` → stored newest
first per sha (state must be `error|failure|pending|success`, description at most 140 characters, else 422).

Issue comments: `--paginate --slurp repos/{repo}/issues/{n}/comments` (paged), POST same path `{ body }`, PATCH
`repos/{repo}/issues/comments/{id}` `{ body }`; 404 for an unknown id. `seedComment(body, { login, type })` adds a comment
by another author (default a human: `type: 'User'`); `seedReviewComment({ path, line, body, login, type })` seeds a review
comment the same way.

Knobs: `failNext(match, response)` — the next call whose argv joined by spaces contains `match` (string or RegExp) gets
`response` (`{ status, message }` → rendered in the gh error shape) instead; one-shot. `onWrite(fn)` — called after each
successful write with `{ args, input }`, so a test can `push()` a new head mid-run (the stale-head race). Exposed live:
`reviews`, `reviewComments`, `statuses` (`{ sha: [...] }`), `issueComments`.

Unsupported argv → `{ ok: false, status: 1, stdout: '', stderr: '[gh-review-fake] unsupported: <argv>' }`.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` exits 0</verify>
  <done>All 14 self-test cases pass; RED observed first; the fake exports `createReviewFake` only.</done>
  <recovery>If the 422 diff check rejects a valid line, compare against the fake's own patch walk on a literal patch in the self-test before touching the route.</recovery>
</task>

</tasks>

## Test list

Self-test `lib/gh-review-fake.test.cjs` (every case installs the fake through `client._setRunGh` and calls
`client.ghRead` / `ghWrite` / `ghPaginate`, never `fake.runGh` directly, so the seam is proven). It defines its own
`const sha = (c) => c.repeat(40);` and literal patch strings: 86-01's fixture builders run in a parallel wave and are not
a dependency of this TRD.
1. `GET pulls/7` returns the seeded head SHA; `push(sha('b'), files)` changes it; `GET pulls/99` fails with stderr containing `(HTTP 404)`.
2. `ghPaginate('repos/example-org/example-repo/pulls/7/files')` returns the current head's files across pages (`pageSize: 2`, 5 files).
3. A POST check run is listed by `commits/{sha}/check-runs?check_name=AOForge%20Review`; a run with another name or on another SHA is not.
4. POST with 51 annotations → 422 and `checkRuns` stays empty; POST with 50 succeeds; PATCH with 20 more appends (70 stored); the annotations list endpoint pages them.
5. PATCH whose `output` lacks `summary` → 422; summary of 65,536 characters → 422; `status: completed` without `conclusion` → 422; an annotation with level `error` → 422.
6. `checks: { workflow: 403 }` → POST check-runs fails with `(HTTP 403)` and stdout JSON message "Resource not accessible by integration"; the same call with `opts.env.GH_TOKEN = 'fake-app-token'` succeeds; `checks: { workflow: 404 }` → `(HTTP 404)`.
7. A review POST with a comment on a head line outside every hunk → 422 "must be part of the diff", nothing stored; the same review with only in-hunk comments → stored with its comments, `user.type` 'Bot', state COMMENTED.
8. `rejectLines: ['src/a.js:11']` makes an otherwise valid comment 422.
9. `event: 'MERGE'` → 422; `event: 'COMMENT'` with empty body and no comments → 422.
10. Statuses: POST stored under its sha; description of 141 characters → 422. Issue comments: POST, list (paged) and PATCH; PATCH of an unknown id → 404; `seedComment` by a human has `user.type` 'User'.
11. `calls()` records `actor: 'app'` only for calls carrying the App token; `writes()` holds only POST/PATCH calls.
12. An unsupported argv (`['api', 'repos/example-org/example-repo/hooks']`) fails with stderr starting `[gh-review-fake] unsupported:`.
13. `failNext('check-runs', { status: 500, message: 'Server Error' })` fails exactly the next matching call with `(HTTP 500)`; the call after it succeeds.
14. `onWrite` receives each successful write; a hook that calls `push(sha('c'), [])` makes the next `GET pulls/7` return `sha('c')`.

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades", watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- The self-test exits 0 and runs in under 5 seconds (pacing stubbed).
- `rg -n -e 'ghp_' -e 'ghs_' -e 'github_pat_' -e '8080' plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` is empty.
- `git diff --stat` shows `__fixtures__/gh-fake.cjs` unchanged.
</verification>

<success_criteria>
- Every GitHub shape 86-04 and 86-05 need is answered by a fake that refuses what GitHub refuses.
- The identity, checks-refusal, push and failure knobs exist and are self-tested.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-02-SUMMARY.md` (via `aof-tools summary post`),
listing the fake's options and exposed state for 86-04/86-05. Executors: no network, never port 8080, never run
`aoforge-watch` by hand, never kill a process you did not start.
</output>
