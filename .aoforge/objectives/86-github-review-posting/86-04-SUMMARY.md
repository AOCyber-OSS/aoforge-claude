---
objective: 86-github-review-posting
job: "04"
subsystem: review
tags: [github, check-runs, reviews, gh-client, annotations, fingerprints]
requires:
  - objective: 86-github-review-posting
    provides: "86-01 fingerprint markers (parseFindingMarkers, parseAnnotationTag, isStickyBody, STICKY_MARKER) and 86-02 createReviewFake"
provides:
  - "gh-review.cjs: identityFrom, httpStatusOf, readPrHead, readPrFiles, findCheckRun, upsertCheckRun, updateCheckRun, listPostedFingerprints, postReview, postStatus, upsertStickyComment, ANNOTATIONS_PER_CALL, APP_TOKEN_ENV"
affects: [86-05]
tech-stack:
  added: []
  patterns:
    - "every GitHub call through gh-client ghRead/ghWrite/ghPaginate; JSON bodies on --input -"
    - "typed results, never thrown: { ok: false, unavailable, partial, http_status, error }"
    - "an identity object whose token-bearing opts and toJSON are non-enumerable"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/gh-review.cjs
    - plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
key-decisions:
  - "Every paged check-run PATCH repeats output.title, output.summary and output.text (user-approved plan-checker note): real GitHub may not carry text over the way the fake does, and a test asserts each page carries it"
  - "findCheckRun lists with filter=all&per_page=100 and prefers external_id 'aoforge-review', then the highest id, so a duplicate left by an old race is seen and not created again"
  - "A 403 or 404 before any write is unavailable:true (the fallback signal); after a write it is partial:true, unavailable:false, so a caller never falls back as if nothing had been posted, and a re-run finishes the run by skipping the tags already on it"
  - "The App token is scrubbed out of every error string and held only in a non-enumerable identity.opts, so no result, JSON or inspect output can carry it"
  - "upsertStickyComment returns a failure when the comment list cannot be read, instead of posting a possible second sticky comment (gh-check-cli's reconcile comment does the opposite)"
requirements-completed: [POST-01, POST-02, POST-04, QUAL-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 7min
completed: 2026-12-23
tokens_input: 8140765
tokens_output: 74012
tokens_cache_read: 7952132
tokens_cache_write: 188531
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 04: gh-review.cjs, the GitHub poster Summary

**One thin poster for every GitHub write review makes: one check run per head SHA with annotations paged 50 a call and never repeated, a review that is always COMMENT and survives a bad line, App-or-workflow identity, and a typed "check runs unavailable" result with the status and sticky-comment writers the fallback uses.**

## Performance

- **Duration:** 7 min
- **Started:** 2026-12-23T15:26:39Z
- **Completed:** 2026-12-23T15:33:42Z
- **Tasks:** 2 of 2 (each TDD: a RED commit, then a GREEN commit)
- **Files:** 2 created (`gh-review.cjs`, 412 lines; `gh-review.test.cjs`, 21 cases), 1 modified (`gh-seam.repo.test.cjs`, one GUARDED entry)

## Progress

- [x] Task 1: Identity, error classification and the read side — 5b96b4c5
- [x] Task 2: Check-run upsert with paging, the COMMENT-only review, status and sticky comment — 90d154fe

## Accomplishments

`gh-review.cjs` requires only `./gh-client.cjs` and `./review/fingerprint.cjs`: no spawn, no URL, no HTTP client, no dependency. Every function takes `ctx = { repo, identity }`. A failed call is a result, never a throw; every failure carries `http_status` (the HTTP code, or `null` when there was none) and an `error` string with the token scrubbed. The only throws are programming errors (a bad `ctx`, a payload with an `event` key, a sticky body without its marker, a check-run payload without name, head_sha and output).

### Exported API and result shapes (for 86-05)

| Function | Returns |
|---|---|
| `identityFrom(env = process.env)` | `{ kind: 'app' \| 'workflow', describe, opts }`; `AOFORGE_REVIEW_APP_TOKEN` (trimmed, non-empty) puts `GH_TOKEN` in `opts.env` and keeps the rest of `env`; otherwise `opts` is `{}`. `opts` and `toJSON` are non-enumerable: `JSON.stringify(identity)` is `{ kind, describe }` |
| `httpStatusOf(r)` | `number \| null`: `(HTTP nnn)` from stderr, else the JSON `status` from stdout; gh-client's own `status` (the exit code) is never read as a code |
| `readPrHead(ctx, pr)` | `{ ok: true, sha, state }` \| `{ ok: false, http_status, error }` |
| `readPrFiles(ctx, pr)` | `{ ok: true, files }` (paginated) \| `{ ok: false, http_status, error }` |
| `findCheckRun(ctx, sha, name)` | `{ ok: true, run \| null }` \| `{ ok: false, unavailable: boolean, http_status, error }` |
| `upsertCheckRun(ctx, payload)` | `{ ok: true, id, created, annotation_calls, annotations_posted, annotations_skipped }` \| `{ ok: false, unavailable: true, http_status, error }` (403/404, nothing written) \| `{ ok: false, unavailable: false, partial: true, id, http_status, error }` \| `{ ok: false, unavailable: false, http_status, error }` |
| `updateCheckRun(ctx, id, body)` | `{ ok: true, id }` \| `{ ok: false, unavailable, http_status, error }` (one PATCH, for the superseded note) |
| `listPostedFingerprints(ctx, pr)` | `{ ok: true, fingerprints: Set }` from review comments and review bodies (both paginated), Bot authors only \| `{ ok: false, http_status, error }` |
| `postReview(ctx, pr, { commit_id, body, comments: [{ path, line, side, body }] })` | `{ ok: true, id, inline, folded }` \| `{ ok: false, http_status, error }`; `side` defaults to `RIGHT`; throws `TypeError` if the payload has an `event` key |
| `postStatus(ctx, sha, { state, context, description, target_url })` | `{ ok: true }` \| `{ ok: false, http_status, error }`; description is whitespace-collapsed and cut to 140 characters (137 plus `...`) |
| `upsertStickyComment(ctx, pr, body)` | `{ ok: true, id, created }` \| `{ ok: false, http_status, error }`; throws `TypeError` unless `isStickyBody(body)` |
| `ANNOTATIONS_PER_CALL` | `50` |
| `APP_TOKEN_ENV` | `'AOFORGE_REVIEW_APP_TOKEN'` |

`upsertCheckRun` payload (the 86-03 shape): `{ name, head_sha, external_id, status, conclusion, output: { title, summary, text }, annotations }`, each annotation carrying `raw_details: annotationTag(fp)`. The create sends `name, head_sha, external_id, status, conclusion, output`; an update sends the same without `head_sha`; each later page is `PATCH { output: { title, summary, text, annotations } }`. An existing run's annotation tags are read paginated first and a tagged annotation already on it is skipped; an untagged annotation is always sent, because it cannot be told apart.

### Behaviour proven against the 86-02 fake

- 120 annotations: one POST of 50, then PATCHes of 50 and 20 (`annotation_calls: 3`), the run holds 120; the same 120 again is zero POSTs, one PATCH, `annotations_posted: 0`, `annotations_skipped: 120`; 125 posts only the 5 new ones.
- Plan-checker note applied: every paged PATCH carries `output.title`, `output.summary` and `output.text` (test 6b asserts each of the three writes, on a create and on an update of an existing run, and that a payload with no text sends none on any page).
- A failure on page 2 is `partial` with the run id; a re-run updates that same run and posts the remaining 70.
- Check runs refused with 403 or 404 write nothing and come back `unavailable: true`; a 500 is `unavailable: false`.
- `postReview` sends `event: 'COMMENT'` and nothing else; a 422 with comments is retried once with every comment folded into the body (markers kept) and the fake stores exactly one review; a second 422, a 500, or a 422 with no comments is not retried further.
- App identity: every call of a full pass through all eight GitHub-facing functions is actor `app`; workflow identity: every one is `workflow`. A failure message that echoes the token comes back scrubbed.
- 13 mutations of `gh-review.cjs` were each caught by the suite (page text dropped, 60 per call, no dedupe, no fold retry, humans counted, APPROVE event, no scrub, sticky matching humans, create instead of update, 403 not unavailable, event guard removed, lowest id preferred, no status clip); the file was restored byte for byte afterwards.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Identity, error classification and the read side | `node --test .../gh-review.test.cjs .../gh-seam.repo.test.cjs .../review/boundary.repo.test.cjs` | 0 (81 pass) | PASS |
| 2: Check-run upsert, COMMENT-only review, status, sticky comment | `node --test .../gh-review.test.cjs .../gh-seam.repo.test.cjs .../review/boundary.repo.test.cjs` | 0 (95 pass) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 9e05dff4 | test |
| 1 GREEN | 5b96b4c5 | feat |
| 2 RED | 43d30846 | test |
| 2 GREEN | 90d154fe | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test .../gh-review.test.cjs .../gh-seam.repo.test.cjs .../review/boundary.repo.test.cjs` | 0 (95 tests, 0 fail) | PASS |
| repo guards | `node --test rename-guard stack-neutrality regex-escape builtin-sweep reconcile-guard planning-writes model-placeholders builtin-status doc-refs flag-spec gh-review-fake gh-fake` | 0 (257 tests, 0 fail) | PASS |
| test (full suite) | `npm test` | not run | not_available: the dispatch forbade it in this worktree (no node_modules, no node-pty); the orchestrator runs it after the wave merge |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED, Task 1 | `node --test .../gh-review.test.cjs` | 1 (`Cannot find module './gh-review.cjs'`) | FAIL (correct) |
| GREEN, Task 1 | `node --test .../gh-review.test.cjs` | 0 (7 of 7) | PASS (correct) |
| RED, Task 2 | `node --test .../gh-review.test.cjs` | 1 (7 pass, 14 fail: the Task 2 functions do not exist) | FAIL (correct) |
| GREEN, Task 2 | `node --test .../gh-review.test.cjs` | 0 (21 of 21) | PASS (correct) |

Each RED was committed before its implementation (9e05dff4 before 5b96b4c5, 43d30846 before 90d154fe).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (all calls through gh-client; one run per head SHA with no duplicated annotations; at most 50 annotations per call; COMMENT-only with the 422 fold; App/workflow identity with typed unavailability and no token in any result)
- Gate failures: None
- `rg -e spawnSync -e child_process -e "https?://" -e "fetch\("` over `gh-review.cjs` is empty; `rg "APPROVE|REQUEST_CHANGES"` over it is empty; the hygiene scan (token prefixes, home paths, private IPs, port 8080, email addresses) over both new files is empty.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/gh-review.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs` (modified: `'gh-review.cjs'` in GUARDED, not in NO_DIRECT_WRITE)

## Decisions Made

- See `key-decisions` above. In addition: a whitespace-only `AOFORGE_REVIEW_APP_TOKEN` counts as unset, and a set token is used trimmed, so a trailing newline from a secret file cannot turn every call into an auth failure.
- `findCheckRun` returns `unavailable: true` for a 404 as well as a 403, as the TRD says; `updateCheckRun` on a run id that does not exist therefore also reports `unavailable: true` with `http_status: 404`, and 86-05 should read `http_status` when it needs to tell the two apart.
- `postReview` builds the request body from `commit_id`, `body` and the four comment fields only, so an unexpected key in a caller's payload is never forwarded.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] GUARDED entry landed with Task 1, not Task 2**
- **Found during:** Task 1
- **Issue:** `gh-seam.repo.test.cjs` test 23 fails for any `gh-*.cjs` in lib that is not in GUARDED, so the Task 1 commit (which creates `gh-review.cjs`) would have left the guard red until Task 2.
- **Fix:** Added `'gh-review.cjs'` to GUARDED in the Task 1 GREEN commit, with the comment the TRD specifies; Task 2 only exercised it.
- **Files modified:** `plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs`
- **Commit:** 5b96b4c5

### Additions inside the TRD's intent

- Plan-checker note (user-approved): paged PATCHes send title, summary and text; test 6b added.
- Tests beyond the 15 listed: an exports pin (exactly the 13 names), 5b (run preference), 6b (page text), 7b (update re-sends conclusion and summary; another SHA gets its own run), 8b (partial then finished by a re-run), 8c (`updateCheckRun`).
- `scrub()` of the token from error text (Rule 2: the TRD forbids the token in any error message, and a remote message can echo a credential back).

## Issues Encountered

None. The suite passed on the first GREEN run of each task, so the 13-mutation check was run to confirm the tests are not vacuous.

## User Setup Required

None. To use the App identity set `AOFORGE_REVIEW_APP_TOKEN` in the runner's environment; otherwise the ambient `GH_TOKEN` / `GITHUB_TOKEN` is used.

## Next Objective Readiness

86-05 can `require('./gh-review.cjs')` and run a report pass: `identityFrom()` once, `readPrHead` then `readPrFiles`, `listPostedFingerprints` to drop already-posted findings, `upsertCheckRun` and on `unavailable` the `postStatus` plus `upsertStickyComment` fallback, then `postReview`. The stale-head check (head moved between `readPrHead` and `postReview`) is 86-05's: `postReview` posts against the `commit_id` it is given.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/gh-review.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/gh-review.test.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs (GUARDED entry)
- FOUND commits: 9e05dff4, 5b96b4c5, 43d30846, 90d154fe
