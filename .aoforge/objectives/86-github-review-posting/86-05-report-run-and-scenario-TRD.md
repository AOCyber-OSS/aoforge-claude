---
objective: 86-github-review-posting
trd: "05"
type: standard
wave: 3
depends_on: ["86-03", "86-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/report.cjs
  - plugins/aoforge/aoforge/bin/lib/review/report.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs
autonomous: true
requirements: [POST-01, POST-02, POST-03, POST-04, POST-05, POST-06, QUAL-02]
must_haves:
  truths:
    - "runReport posts exactly one AOForge Review check run for the pinned head SHA and at most one batched COMMENT review per run; a clean PR gets the check run and no review"
    - "Before any write, runReport re-reads the PR head; a result pinned to an older SHA is discarded with a note naming both SHAs, and nothing is posted for it (an unfinished AOForge check run on the stale SHA is closed as neutral Superseded); the head is checked again just before the review"
    - "When check runs are refused (403/404) the result is posted as a commit status plus one sticky comment, the review is still posted, and the result record says mode status-fallback with the reason in warnings: never silent"
    - "A re-push never duplicates a finding comment: fingerprints already posted by the bot are skipped, by marker, whatever line the finding moved to"
    - "In a three-push fake-GitHub scenario every objective 86 success criterion holds, each in its own named test"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/report.cjs
      provides: "runReport({ input, repo, required, env }) -> result record"
      exports: ["runReport"]
      min_lines: 120
    - path: plugins/aoforge/aoforge/bin/lib/review/report.test.cjs
      provides: "per-path tests of runReport against the fake"
    - path: plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs
      provides: "the three-push scenario, tests SC1-SC5"
  key_links:
    - from: "report.cjs runReport"
      to: "gh-review.cjs (readPrHead, readPrFiles, upsertCheckRun, updateCheckRun, findCheckRun, listPostedFingerprints, postReview, postStatus, upsertStickyComment, identityFrom)"
      via: "require('../gh-review.cjs')"
      pattern: "require\\('\\.\\./gh-review\\.cjs'\\)"
    - from: "report.cjs runReport"
      to: "report-compose.cjs (validateReportInput, classify, conclude, buildCheckRun, buildReview, buildFallback, buildSuperseded) and diff-hunks.cjs buildDiffMap"
      via: "require('./report-compose.cjs'), require('./diff-hunks.cjs')"
      pattern: "require\\('\\./report-compose\\.cjs'\\)"
---

# TRD 86-05: `runReport` and the three-push scenario

<objective>
Wire composition (86-03) to the poster (86-04) in `lib/review/report.cjs`: validate the input, guard against a stale
head, read the diff, classify and conclude, post the one check run or the fallback, dedupe against what the bot already
posted, re-check the head, and post at most one COMMENT review, returning a result record the CLI (86-06) prints. Then
prove the whole objective in one fake-GitHub scenario of three pushes.

Purpose: POST-06 (stale head) and the visible fallback of POST-04 are orchestration rules; success criterion 5 asks for
the three-push scenario explicitly, and the scenario is the objective's acceptance test.
Output: `lib/review/report.cjs`, `report.test.cjs`, `report-scenario.test.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
APIs this TRD composes (read the 86-03 and 86-04 SUMMARYs for the signatures as built; these are the planned ones):

```js
// review/report-compose.cjs (86-03)
validateReportInput(doc) -> [{ path, msg }]
classify(input, diffMap) -> { posted: [{ finding, fingerprint, placement, anchor, reason }], advisory: [{ finding, fingerprint, why }] }
conclude({ posted, targets, required }) -> { conclusion, reasons, incomplete }
buildCheckRun({ input, classified, verdict, identity }) -> { name, head_sha, external_id, status, conclusion, output, annotations }
buildReview({ input, classified, alreadyPosted }) -> { payload: { commit_id, body, comments } | null, counts: { inline, body, skipped } }
buildFallback({ input, classified, verdict, identity, reason, httpStatus }) -> { status: { context, state, description }, comment: { body } }
buildSuperseded({ staleSha, currentSha }) -> { status, conclusion, output }
CHECK_NAME, STATUS_CONTEXT
// review/diff-hunks.cjs (86-01)
buildDiffMap(files) -> Map
// gh-review.cjs (86-04); ctx = { repo, identity }
identityFrom(env), readPrHead(ctx, pr), readPrFiles(ctx, pr), findCheckRun(ctx, sha, name), upsertCheckRun(ctx, payload),
updateCheckRun(ctx, id, body), listPostedFingerprints(ctx, pr), postReview(ctx, pr, payload), postStatus(ctx, sha, status),
upsertStickyComment(ctx, pr, body)
```

Fake (86-02): `createReviewFake({ repo, pr, head, files, pageSize, appToken, checks, rejectLines })`, `push(sha, files)`,
`onWrite(fn)`, `failNext(match, response)`, `calls()`, `writes()`, `checkRuns`, `reviews`, `reviewComments`, `statuses`,
`issueComments`. Fixture builders (86-01): `sha`, `patch`, `prFile`, `finding`, `advisoryFinding`, `target`,
`reportInput`.

Test harness to copy (gh-check-cli.test.cjs): `client._setSleep(() => {}); client._setNow(() => 0);
client._setRunGh(fake.runGh);` in `beforeEach`, `client._resetClient()` in `afterEach`.
</codebase_examples>

<anti_patterns>
- Do not post anything for a stale SHA beyond closing an unfinished AOForge check run on it; never create a check run
  on the new head from an old result, never post its review.
- Do not overwrite a COMPLETED check run on the stale SHA with "Superseded": it holds a valid result for that SHA. Only a
  `queued` or `in_progress` one is closed.
- Do not read existing comments when there is nothing to post (clean PR): fewer calls, and the clean path makes no
  review-related request at all.
- Never let a fallback pass silently: the result's `mode`, `fallback` and `warnings` must all say it.
- Never put the token in the result record.
</anti_patterns>

<error_recovery>
- If the scenario's dedupe assertion fails after push 2, print both fingerprints: a changed anchor (hunk heading) or a
  line reference the claim normalisation missed is the usual cause; fix the fixture's symbol or the 86-01 regex with a
  test, not the scenario.
- If gh-client's write budget (450) is hit, a test is looping; the scenario needs well under 50 writes.
- If a test sees real 1 s sleeps, pacing was not stubbed.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/86-github-review-posting/86-03-SUMMARY.md
@.aoforge/objectives/86-github-review-posting/86-04-SUMMARY.md
@.aoforge/objectives/86-github-review-posting/86-02-SUMMARY.md (fake options and state)
@docs/PROPOSAL-pr-review.md (§6.6, §13)

Directive (user playbook, execution-time): one failing test at a time.
</context>

<research_context>
`.aoforge/research/PITFALLS.md` Pitfall 12: concurrency cancellation is best-effort, so `report` must check at its start
that its pinned head SHA still equals the PR head and exit "superseded" without posting; a cancelled run can leave a
check run `in_progress` forever, so close it. Pitfall 17: post net-new findings only, one batched review per head; none
new → post nothing new (check run only). Pitfall 3: the check run (or fallback) must state which identity path ran.
</research_context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: runReport with the stale-head guard, the visible fallback and dedupe</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/report.cjs, plugins/aoforge/aoforge/bin/lib/review/report.test.cjs</files>
  <action>
RED first: test-list cases 1-15, one at a time. Then implement `runReport({ input, repo, required = false, env =
process.env })` (synchronous; it never throws for a GitHub failure, it returns `status: 'error'`):

```
rec = { command: 'review report', status, exit_code, repo, pr, head_sha, current_head_sha: null, identity: kind,
        mode: null, conclusion: null, check_run: null, fallback: null, review: null,
        counts: { posted, advisory }, warnings: [], notes: [], errors: [] }
1. errors = validateReportInput(input); repo must match owner/name -> on failure status 'invalid', exit 1, ZERO gh calls
2. identity = identityFrom(env); ctx = { repo, identity }
3. head = readPrHead(ctx, pr); !ok -> status 'error', exit 1
   head.sha !== input.head_sha -> SUPERSEDED:
     f = findCheckRun(ctx, input.head_sha, CHECK_NAME)
     if f.ok && f.run && f.run.status !== 'completed': updateCheckRun(ctx, f.run.id, buildSuperseded({ staleSha, currentSha }))
     notes += `head moved from <stale> to <current>: this result was discarded and nothing was posted for it`
     status 'superseded', exit 0, current_head_sha = head.sha; RETURN
4. files = readPrFiles -> !ok: status 'error', exit 1;  diffMap = buildDiffMap(files)
5. classified = classify(input, diffMap); verdict = conclude({ posted, targets, required }); rec.conclusion
6. cr = upsertCheckRun(ctx, buildCheckRun(...))
   ok -> mode 'check-run', check_run = { id, created, annotation_calls, annotations_posted, annotations_skipped }
   cr.unavailable -> FALLBACK: fb = buildFallback({ ..., reason: cr.error, httpStatus: cr.http_status })
        postStatus(ctx, head_sha, fb.status); upsertStickyComment(ctx, pr, fb.comment.body)
        mode 'status-fallback'; fallback = { reason, http_status, status_context, comment_id }
        warnings += 'check runs are unavailable to this token (HTTP <n>: <reason>); posted a commit status and a sticky
                     comment instead; annotations are not shown'
        identity app -> warnings += 'a GitHub App token was configured but check runs were refused: check the App has
                     checks: write'
        a failed status or sticky write -> errors, status 'error', exit 1
   other failure (incl. partial) -> errors, status 'error', exit 1, RETURN (no review)
7. if classified.posted is empty -> review null (clean PR or advisory only); status 'posted', exit 0, RETURN
8. seen = listPostedFingerprints(ctx, pr); !ok -> notes += 'could not read the comments already posted; the review was
   skipped so no finding is duplicated', status 'posted', exit 0, RETURN
9. { payload, counts } = buildReview({ input, classified, alreadyPosted: seen.fingerprints })
   payload null -> notes += 'no new findings since the last review (N already posted)'; RETURN posted/0
10. again = readPrHead(ctx, pr); again.ok && again.sha !== head_sha -> notes += 'head moved to <sha> after the check
    run was posted; the review was discarded'; current_head_sha; RETURN posted/0
11. rv = postReview(ctx, pr, payload); ok -> review = { id, inline, body: counts.body, skipped_duplicates:
    counts.skipped, folded }; folded -> notes += 'a comment line was refused (422); its findings were moved to the review
    body'; failure -> errors, status 'error', exit 1
status 'posted', exit 0
```
Header comment: objective 86, TRD 86-05, POST-01..06, QUAL-02; the order above; the result record fields.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/report.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>Cases 1-15 pass against the fake; RED observed first; `JSON.stringify(result)` never contains a token in any test.</done>
  <recovery>If the head-moved-after-check-run test is hard to drive, use the fake's `onWrite` hook to `push()` a new head on the first check-run write.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The three-push fake-GitHub scenario (SC1-SC5)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs</files>
  <action>
Write the scenario test first (it is the acceptance test; it should pass once Task 1 is right, so record which
assertion, if any, failed first and what fixed it). Build three heads with `patch()`:

- Push 1, head A (`sha('a')`): `src/a.js` hunk under heading `function add(a, b) {` adding line 11; F1 = evidenced error,
  symbol `add`, rule `logic`, line 11 (in the hunk); F2 = evidenced warning, `src/a.js` line 40 (outside every hunk), no
  symbol, message `total is never reset (line 40)`.
- Push 2, head B (`sha('b')`): the same change with 4 lines added above it, so F1 is at line 15 and F2 at line 44 with
  message `total is never reset (line 44)`; plus F3 = evidenced info at a new in-hunk line.
- Push 3, head C (`sha('c')`): another commit; the input pinned to B is reported after the push; then a clean input
  pinned to C.

Five named tests, each asserting its success criterion (they may share a `runScenario()` helper that returns the fake):
- `SC1`: after A, B and C, each head has exactly one `AOForge Review` check run (`fake.checkRuns` filtered by head);
  re-running report for A right after its first run, before push 2, changes nothing (still one run, its annotations not
  duplicated, still one review); a run with
  120 findings sends no call with more than 50 annotations and a summary at most 65,535 characters; the clean run on C
  creates a check run concluding `success` and adds no review.
- `SC2`: every `fake.reviews` entry has `event === 'COMMENT'`; A's review has F1 inline and F2 in the body (by marker);
  a run with `rejectLines` on F1's line still posts one review with F1 folded into the body.
- `SC3`: default runs conclude `neutral` with findings and `success` clean; `required: true` with F1 concludes
  `failure`; `required: true` with only F2 (a warning) concludes `neutral`; a `skipped` target with no findings concludes
  `neutral`, never `success`.
- `SC4`: the scenario passes with the workflow identity and with `AOFORGE_REVIEW_APP_TOKEN` (every call actor 'app');
  with `checks: { workflow: 403 }` the result has `mode: 'status-fallback'`, a non-empty `warnings` naming the fallback,
  one `aoforge/review` status on the head and one sticky comment (still one after a re-run), and the review still posted.
- `SC5`: after push 2, B's review contains only F3: across all review comments and bodies each of F1, F2, F3 appears
  exactly once by marker, although F1 and F2 moved lines; reporting B's result after push 3 returns `status:
  'superseded'`, `current_head_sha` C, a note naming both SHAs, adds no check run on C, no review, no status and no
  comment, and leaves B's completed check run unchanged.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs` exits 0; then `npm test` (full suite)</verify>
  <done>SC1-SC5 pass; the full suite is green apart from the known pre-existing failures.</done>
  <recovery>If SC5's "exactly once" fails for F2, the out-of-hunk finding's fingerprint changed between pushes: assert the two fingerprints in a focused 86-03 test first and fix the cause there.</recovery>
</task>

</tasks>

## Test list

`report.test.cjs` (Task 1), each against a fresh fake:
1. Clean PR (no findings, targets pass): one check run concluding `success`; no review POST; no comment list, review list or sticky-comment call in `fake.calls()`; result `status: 'posted'`, `mode: 'check-run'`, `review: null`, exit 0.
2. F1 in the hunk and F2 outside: one check run (`neutral`) with two annotations; one review with one inline comment carrying F1's marker and a body carrying F2's marker; `result.review.inline === 1`, `result.review.body === 1`.
3. `required: true` with an evidenced error → check run `failure`; the same with `required: false` → `neutral`.
4. A `skipped` target and no findings → `neutral`; the summary names the target and its reason.
5. A finding without evidence: no annotation, no review comment, listed in the summary's advisory lane; conclusion unchanged (`success` when it is the only finding).
6. `checks: { workflow: 403 }`: one `aoforge/review` status on the head SHA, one sticky comment, the review still posted; `mode: 'status-fallback'`, `fallback.http_status: 403`, a warning naming the fallback; 404 behaves the same.
7. Fallback re-run on the same SHA: the sticky comment is edited, still one.
8. `AOFORGE_REVIEW_APP_TOKEN` set: every call's actor is 'app'; `identity: 'app'`; the token string is absent from `JSON.stringify(result)`.
9. App token with `checks: { app: 403 }`: fallback, plus a warning naming the App's `checks: write`.
10. Superseded at start (fake head B, input head A, no check run on A): zero writes; `status: 'superseded'`, `current_head_sha` B, a note naming both SHAs, exit 0. With an `in_progress` AOForge check run on A: exactly one write, a PATCH concluding it `neutral` with the Superseded title. With a `completed` one on A: zero writes.
11. Head moves after the check run (`onWrite` pushes C on the first check-run write): no review POST; a note says the review was discarded; `status: 'posted'`.
12. Invalid input (missing `head_sha`, or a bad `repo`): `status: 'invalid'`, exit 1, zero gh calls.
13. PR read fails (404): `status: 'error'`, exit 1, zero writes.
14. The comment list fails (`failNext` on `pulls/7/comments`): the check run is posted, no review, a note explains why; exit 0.
15. A comment line refused with 422 (`rejectLines`): one review, `review.folded: true`, a note says so.

`report-scenario.test.cjs` (Task 2): SC1-SC5 as described in the task.

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/report.test.cjs plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades", watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- Both test files and the boundary guard exit 0; the scenario has tests named SC1 to SC5.
- `rg -n "test\\('SC[1-5]" plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs` lists five tests.
- report.cjs requires only `./report-compose.cjs`, `./diff-hunks.cjs`, `./fingerprint.cjs` (if needed) and `../gh-review.cjs`.
</verification>

<success_criteria>
- All five objective 86 success criteria are demonstrated against the fake GitHub, each by a named test.
- The stale-head guard (POST-06) and the visible fallback (POST-04) are enforced in one orchestration function.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-05-SUMMARY.md` (via `aof-tools summary post`)
with the result record's fields for 86-06. Executors: hand-built fixtures; no network; never port 8080; never run
`aoforge-watch` by hand; never kill a process you did not start.
</output>
