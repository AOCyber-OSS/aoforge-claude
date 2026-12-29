---
objective: 86-github-review-posting
trd: "04"
type: standard
wave: 2
depends_on: ["86-01", "86-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/gh-review.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
autonomous: true
requirements: [POST-01, POST-02, POST-04, QUAL-02]
must_haves:
  truths:
    - "Every GitHub call review posting makes goes through gh-client (ghRead, ghWrite, ghPaginate); gh-review adds no HTTP client, no dependency and no spawn"
    - "There is exactly one AOForge Review check run per head SHA: an existing run for that name and SHA is updated, never created twice, and a re-run does not duplicate its annotations"
    - "Annotations are sent at most 50 per call: the first page with the create or update, the rest as further updates"
    - "The review is always posted with event COMMENT; a payload carrying any event is refused before a call is made; a 422 on a comment line is retried once with every inline comment folded into the body, so one bad line cannot fail the review"
    - "With AOFORGE_REVIEW_APP_TOKEN set every call runs under the App token, otherwise under the ambient workflow token; check runs refused with 403 or 404 come back as a typed unavailable result the caller can fall back from; the token never appears in a result"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/gh-review.cjs
      provides: "identityFrom, httpStatusOf, readPrHead, readPrFiles, findCheckRun, upsertCheckRun, updateCheckRun, listPostedFingerprints, postReview, postStatus, upsertStickyComment, ANNOTATIONS_PER_CALL, APP_TOKEN_ENV"
      exports: ["identityFrom", "httpStatusOf", "readPrHead", "readPrFiles", "findCheckRun", "upsertCheckRun", "updateCheckRun", "listPostedFingerprints", "postReview", "postStatus", "upsertStickyComment", "ANNOTATIONS_PER_CALL", "APP_TOKEN_ENV"]
      min_lines: 200
    - path: plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs
      provides: "fake-GitHub tests of every function"
  key_links:
    - from: "gh-review.cjs"
      to: "gh-client.cjs ghRead/ghWrite/ghPaginate"
      via: "require('./gh-client.cjs')"
      pattern: "require\\('\\./gh-client\\.cjs'\\)"
    - from: "gh-review.cjs listPostedFingerprints / upsertCheckRun / upsertStickyComment"
      to: "review/fingerprint.cjs parseFindingMarkers, parseAnnotationTag, isStickyBody"
      via: "require('./review/fingerprint.cjs')"
      pattern: "review/fingerprint\\.cjs"
    - from: "gh-seam.repo.test.cjs GUARDED"
      to: "gh-review.cjs"
      via: "listed as a direct writer (not in NO_DIRECT_WRITE)"
      pattern: "'gh-review\\.cjs'"
---

# TRD 86-04: `lib/gh-review.cjs`, the GitHub poster

<objective>
Build the review sibling `lib/gh-review.cjs`: the only place review code talks to GitHub, entirely through gh-client.
It reads the PR head and files, finds or creates the one "AOForge Review" check run per head SHA and pages its
annotations 50 per call without duplicating them on a re-run (POST-01), posts one batched review that is always
`event: COMMENT` and survives a bad comment line (POST-02), reads back the fingerprint markers already posted (QUAL-02),
runs under the App token when configured and the workflow token otherwise, and returns a typed "check runs unavailable"
result for 403/404 plus the commit-status and sticky-comment writers the fallback uses (POST-04).

Purpose: one thin, tested poster with no policy in it. Policy lives in 86-03 (composition); orchestration in 86-05.
Output: `lib/gh-review.cjs`, `lib/gh-review.test.cjs`, and a GUARDED entry in `gh-seam.repo.test.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The write call shape to copy (gh-check-cli.cjs `postStatus`): a JSON body through `--input -`:

```js
const r = client.ghWrite(['api', '--method', 'POST', `repos/${ctx.repo}/statuses/${ctx.sha}`, '--input', '-'], {
  input: JSON.stringify(body),
});
if (!r.ok) throw new Error(`could not post ${context} on ${String(ctx.sha).slice(0, 7)}: ${why(r)}`);
```

The sticky-comment upsert to mirror (gh-check-cli.cjs `writeReconcileComment`): list every comment with
`client.ghPaginate(`repos/${repo}/issues/${prNumber}/comments`)`, find the one whose FIRST line is the marker, PATCH
`repos/${repo}/issues/comments/${existing.id}` when found, else POST a new one. A re-run never leaves two.

gh-client facts (lib/gh-client.cjs): `ghWrite(args, opts)` is paced (1 s apart) and budgeted (450 writes per process),
retried only on secondary rate limits; `ghRead` is retried the same way, never paced; `ghPaginate(apiPath, opts)` →
`{ ok: true, items } | { ok: false, error, stderr, status }`; `opts` goes to spawnSync untouched, so
`{ env: { ...env, GH_TOKEN: token } }` selects the token gh authenticates with (gh prefers `GH_TOKEN` over
`GITHUB_TOKEN`). A bare 403 is a permission error and is not retried.

Real gh error shape (and the fake's, 86-02): exit 1, stderr `gh: Resource not accessible by integration (HTTP 403)`,
stdout the JSON body with `"status":"403"`.

Boundary (lib/review/boundary.repo.test.cjs): `gh-review.cjs` is a REVIEW_SIBLING, so it may require Node built-ins,
`./review/*.cjs`, `./gh-client.cjs` (whole) and `./helpers.cjs` (destructured `output`, `error`, `localDate`,
`safeReadFile` only), and nothing else: not gh-check-cli.cjs, not gh-comments.cjs, not compat's home builders.

From 86-01: `parseFindingMarkers(text)`, `parseAnnotationTag(raw)`, `isStickyBody(body)`, `STICKY_MARKER`.
From 86-02: `createReviewFake({ repo, pr, head, files, pageSize, appToken, checks, rejectLines })` with `push`,
`seedComment`, `seedReviewComment`, `failNext`, `onWrite`, `calls()`, `writes()`, `checkRuns`, `reviews`,
`reviewComments`, `statuses`, `issueComments`.
</codebase_examples>

<anti_patterns>
- Never accept `event` from a caller and never send APPROVE or REQUEST_CHANGES (proposal non-goal; FEATURES TS-21).
- Never POST a second check run for a name and SHA that already has one; GitHub APPENDS annotations on update, so skip
  the ones already present (by `raw_details` fingerprint tag) instead of re-sending them.
- Never put the token in a returned object, an error message or a log line; only `identity.opts.env` holds it.
- Do not treat a 403 on check runs as an exception to throw: it is the expected fallback signal; return
  `{ ok: false, unavailable: true, http_status }`.
- Do not require gh-check-cli.cjs (outside the boundary allowlist); reproduce its status and sticky-comment call shapes.
- Do not count a human's comment that happens to contain a marker: markers count only from comments by a Bot user.
</anti_patterns>

<error_recovery>
- `gh-seam.repo.test.cjs` test 17 fails: a `runGh(` or a spawn crept into gh-review.cjs; call gh-client only.
- Boundary guard fails with `must-destructure`: `helpers.cjs` must be destructured; prefer not requiring it at all.
- If paging tests sleep for real, install `client._setSleep(() => {})` and `client._setNow(() => 0)` in `beforeEach` and
  `client._resetClient()` in `afterEach`.
- A partial failure (create succeeded, annotation page 2 failed) returns `{ ok: false, partial: true, id, error }` so the
  caller can report it; never retry by creating again.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs
@plugins/aoforge/aoforge/bin/lib/gh-check-cli.cjs (lines 76-200 and 363-430: helpers, postStatus, sticky comment)
@plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs (GUARDED and NO_DIRECT_WRITE lists)
@.aoforge/objectives/86-github-review-posting/86-01-SUMMARY.md and 86-02-SUMMARY.md (exports as built)

Directive (user playbook, execution-time): one failing test at a time.
</context>

<research_context>
`.aoforge/research/ARCHITECTURE.md` §4: use `--input -` JSON bodies for check runs and reviews (nested
`output.annotations[]` cannot be written with `-f`); 200 annotations = 4 writes under the 1 s pacing, fine.
`.aoforge/research/PITFALLS.md` Pitfall 17: list existing review comments PAGINATED (only the first 30 come back by
default, so a marker on page 2 is otherwise missed) and post only net-new fingerprints; update the one check run per head
rather than create a second. Pitfall 3: always state which identity path ran.
Decision (locked, POST-04 over proposal §6.6): the workflow `GITHUB_TOKEN` with `checks: write` and
`pull-requests: write` can post check runs; the App token is used when configured; 403/404 on check runs → fallback.
</research_context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Identity, error classification and the read side</name>
  <files>plugins/aoforge/aoforge/bin/lib/gh-review.cjs, plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs</files>
  <action>
RED first: test-list cases 1-5 and 9. Then implement (ctx is `{ repo, identity }` throughout):

```
APP_TOKEN_ENV = 'AOFORGE_REVIEW_APP_TOKEN'
identityFrom(env = process.env):
  token = env[APP_TOKEN_ENV]; if a non-empty string:
    return { kind: 'app', describe: 'GitHub App token', opts: { env: { ...env, GH_TOKEN: token } } }
  return { kind: 'workflow', describe: 'workflow token (GH_TOKEN / GITHUB_TOKEN)', opts: {} }
  # give the identity object a toJSON() returning { kind, describe }, so JSON.stringify(identity) can never print the
  # token; callers must never log identity.opts
httpStatusOf(r): /\(HTTP (\d{3})\)/ in r.stderr -> Number; else JSON.parse(r.stdout).status -> Number; else null
reason(r): JSON message from stdout, else the first non-empty stderr line, else 'gh failed'
readPrHead(ctx, pr) -> { ok: true, sha, state } | { ok: false, http_status, error: 'could not read pull request #N: ...' }
  ghRead(['api', `repos/${repo}/pulls/${pr}`], ctx.identity.opts)
readPrFiles(ctx, pr) -> { ok: true, files } | { ok: false, error }   ghPaginate(`repos/${repo}/pulls/${pr}/files`, opts)
findCheckRun(ctx, sha, name) -> { ok: true, run|null } | { ok: false, unavailable: boolean, http_status, error }
  ghRead(['api', `repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}`], opts)
  pick runs with run.name === name && run.head_sha === sha; prefer external_id 'aoforge-review', then the highest id
  unavailable = http_status is 403 or 404
listPostedFingerprints(ctx, pr) -> { ok: true, fingerprints: Set } | { ok: false, error }
  ghPaginate review comments (`pulls/${pr}/comments`) and reviews (`pulls/${pr}/reviews`); keep items whose
  user.type === 'Bot'; parseFindingMarkers(body) over each; union
```
Every gh call passes `ctx.identity.opts` (merged with `input` for writes). Header comment: objective 86, TRD 86-04,
POST-01/02/04, QUAL-02; "every call through gh-client"; the boundary rule; the API list with signatures.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>Cases 1-5 and 9 pass against the 86-02 fake; RED observed first; the boundary guard scans gh-review.cjs (it now exists) and passes.</done>
  <recovery>If `findCheckRun` misses the run in the fake, the check name was not URL-encoded (`AOForge%20Review`).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Check-run upsert with paging, the COMMENT-only review, status and sticky comment</name>
  <files>plugins/aoforge/aoforge/bin/lib/gh-review.cjs, plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs, plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</files>
  <action>
RED first: test-list cases 6-8 and 10-15. Then:

```
ANNOTATIONS_PER_CALL = 50
upsertCheckRun(ctx, payload)      # payload = { name, head_sha, external_id, status: 'completed', conclusion,
                                  #             output: { title, summary, text }, annotations: [...] }  (86-03 shape)
  f = findCheckRun(ctx, payload.head_sha, payload.name); if !f.ok return f
  todo = payload.annotations
  if f.run: tags = annotation tags already on the run (ghPaginate check-runs/{id}/annotations, parseAnnotationTag on
            raw_details); todo = todo.filter(a => !tags.has(parseAnnotationTag(a.raw_details)))
  pages = chunk(todo, 50); first = pages[0] || []
  base output = { title, summary, text } (+ annotations: first when non-empty)
  no run  -> POST repos/{repo}/check-runs { name, head_sha, external_id, status, conclusion, output }   created = true
  run     -> PATCH repos/{repo}/check-runs/{id} { name, external_id, status, conclusion, output }      (no head_sha)
  each later page -> PATCH { output: { title, summary, annotations: page } }
  return { ok: true, id, created, annotation_calls: max(1, pages.length), annotations_posted: todo.length,
           annotations_skipped: payload.annotations.length - todo.length }
  on failure: 403/404 before anything was written -> { ok: false, unavailable: true, http_status, error }
              after a write -> { ok: false, partial: true, id, http_status, error }; anything else -> { ok: false, error }
updateCheckRun(ctx, id, body) -> { ok, id } | { ok: false, unavailable, http_status, error }   one PATCH (superseded note)
REVIEW_EVENT = 'COMMENT' (frozen)
postReview(ctx, pr, payload)      # payload = { commit_id, body, comments: [{ path, line, side, body }] }
  if Object.prototype.hasOwnProperty.call(payload, 'event') -> throw TypeError('postReview sets event itself (COMMENT)')
  POST repos/{repo}/pulls/{pr}/reviews { commit_id, body, event: REVIEW_EVENT, comments? }
  ok -> { ok: true, id, inline: comments.length, folded: false }
  httpStatusOf === 422 and comments non-empty -> retry ONCE with comments omitted and body =
      body + '\n\n**Findings that could not be placed on a line**\n\n' + comments.map(c => `- \`${c.path}:${c.line}\`\n\n${c.body}`).join('\n\n')
      ok -> { ok: true, id, inline: 0, folded: true }; else { ok: false, http_status, error }
  other failure -> { ok: false, http_status, error }
postStatus(ctx, sha, { state, context, description, target_url? }) -> { ok } | { ok: false, http_status, error }
  description clipped to 140 defensively; POST repos/{repo}/statuses/{sha}
upsertStickyComment(ctx, pr, body) -> { ok: true, id, created } | { ok: false, error }
  body must satisfy isStickyBody (else TypeError); list issue comments (paginated); existing = first item with
  user.type === 'Bot' and isStickyBody(item.body); PATCH issues/comments/{id} or POST issues/{pr}/comments
```

In `gh-seam.repo.test.cjs` add `'gh-review.cjs'` to GUARDED with a comment in the file's style ("objective 86 (TRD
86-04): review posting. It writes check runs, reviews, statuses and one sticky comment through gh-client.ghWrite (the
runner has no outbox), so it is guarded but not in NO_DIRECT_WRITE."). Do not add it to NO_DIRECT_WRITE.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>All 15 cases pass; every recorded review POST in the fake has event COMMENT; no call ever sends more than 50 annotations; gh-review.cjs is GUARDED; RED observed first.</done>
  <recovery>If the 422 retry posts two reviews, the first attempt must have stored nothing (the fake guarantees it); check the retry is only taken on 422.</recovery>
</task>

</tasks>

## Test list

All against `createReviewFake` installed with `client._setRunGh(fake.runGh)`; pacing stubbed.
1. `identityFrom({ AOFORGE_REVIEW_APP_TOKEN: 'fake-app-token', PATH: '/usr/bin' })` → kind 'app', `opts.env.GH_TOKEN` 'fake-app-token' and `opts.env.PATH` kept; `identityFrom({})` and an empty value → kind 'workflow', `opts` `{}`; `JSON.stringify(identity)` never contains the token.
2. `httpStatusOf` reads 403 from `gh: ... (HTTP 403)` stderr, falls back to stdout JSON `status`, and is null for a network-style failure.
3. `readPrHead` returns the fake's head SHA; after `fake.push(sha('b'))` it returns `sha('b')`; PR 99 → `{ ok: false, http_status: 404 }` with an error naming #99.
4. `readPrFiles` returns 5 files across pages with `pageSize: 2`.
5. `findCheckRun`: none → `run: null`; a run created for the name and SHA → that run; a run with another name on the same SHA → ignored; `checks: { workflow: 403 }` → `{ ok: false, unavailable: true, http_status: 403 }`; 404 likewise.
6. `upsertCheckRun` with 0 annotations → exactly one POST and `annotation_calls: 1`; with 120 → one POST carrying 50, then PATCHes of 50 and 20 (`annotation_calls: 3`, `annotations_posted: 120`), and the fake run holds 120 annotations.
7. Second `upsertCheckRun` for the same SHA and the same 120 annotations → zero POSTs, one PATCH, `annotations_posted: 0`, `annotations_skipped: 120`, the fake still holds 120 and has one run for that SHA; with 5 extra annotations → 125.
8. `upsertCheckRun` under `checks: { workflow: 403 }` → `{ ok: false, unavailable: true, http_status: 403 }` and nothing written; `failNext('check-runs', { status: 500 })` on the create → `{ ok: false, unavailable: false }`; failure on page 2 → `{ ok: false, partial: true, id }`.
9. `listPostedFingerprints` collects markers from bot review comments and bot review bodies on page 2 (`pageSize: 2`), and ignores a human's review comment (`seedReviewComment({ type: 'User', body: findingMarker(fp) })`).
10. `postReview` sends `event: 'COMMENT'`; a payload with `event: 'APPROVE'` (or any `event` key) throws `TypeError` and the fake records no call.
11. `postReview` with one comment on a line outside the diff → first POST 422, one retry with no comments and that comment's body (with its marker) in the review body → `{ ok: true, folded: true }`; the fake holds exactly one review; `rejectLines` on an in-diff line behaves the same.
12. A second 422 (fake `failNext` on the retry) → `{ ok: false, http_status: 422 }`, still no stored review.
13. `postStatus` posts context, state and a description clipped to 140 characters.
14. `upsertStickyComment`: no sticky comment → POST (`created: true`); run again → PATCH of the same id, one comment total; a human comment whose first line is the marker is left alone and a new bot comment is created; the bot sticky comment on page 2 (`pageSize: 2`, three comments) is found and PATCHed.
15. Identity end to end: with `identityFrom({ AOFORGE_REVIEW_APP_TOKEN: 'fake-app-token' })` every call in `fake.calls()` has actor 'app'; with the workflow identity every call has actor 'workflow'; across this file every `fake.reviews` entry has `event === 'COMMENT'` (checked in an `afterEach`).

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades", watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- The three test files exit 0.
- `rg -n -e "spawnSync" -e "child_process" -e "https?://" -e "fetch\\(" plugins/aoforge/aoforge/bin/lib/gh-review.cjs` is empty (no client, no spawn, no URL).
- `rg -n "APPROVE|REQUEST_CHANGES" plugins/aoforge/aoforge/bin/lib/gh-review.cjs` matches only comments or the refusal.
- No token-shaped string, email, home path or private host in the new files.
</verification>

<success_criteria>
- One check run per head SHA with annotations paged in 50s and no duplicates on a re-run (POST-01).
- A COMMENT-only batched review that survives a bad line (POST-02).
- App-token and workflow-token identities, and typed check-run unavailability with status and sticky-comment writers (POST-04).
- Posted fingerprints read back from bot comments only (QUAL-02).
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-04-SUMMARY.md` (via `aof-tools summary post`)
with the exact exported signatures and result shapes for 86-05. Executors: no network; never port 8080; never run
`aoforge-watch` by hand; never kill a process you did not start.
</output>
