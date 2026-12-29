---
objective: 86-github-review-posting
job: "02"
subsystem: review
tags: [github, fake, fixture, check-runs, reviews, gh-client]
requires:
  - objective: 46-gh-client
    provides: "gh-client `_setRunGh` seam, `isWriteArgs`, `ghRead`/`ghWrite`/`ghPaginate`"
provides:
  - "createReviewFake(options): a stateful in-memory fake GitHub (PR head and files, check runs with annotations, batched reviews, commit statuses, issue comments) installed through gh-client's _setRunGh"
affects: [86-04, 86-05]
tech-stack:
  added: []
  patterns:
    - "stateful fake behind gh-client _setRunGh, answering in gh's error shape"
    - "independent patch-walk oracle (not lib/review/diff-hunks.cjs)"
    - "loud gap: an unmodelled argv or request field fails with a [gh-review-fake] message"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs
    - plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs
  modified: []
key-decisions:
  - "Review comments are checked against the CURRENT head's diff whatever the request's commit_id says, so a push between reading the head and posting is a testable stale-head race"
  - "An unmodelled request field (review start_line, a check-run key outside the allowlist) is a loud non-HTTP failure, never silently dropped"
  - "The fake models LEFT-side comments as well as RIGHT, from its own patch walk, so it stays an independent oracle"
requirements-completed: [POST-01, POST-04, POST-06]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 9min
completed: 2026-12-23
tokens_input: 5573611
tokens_output: 94783
tokens_cache_read: 5391018
tokens_cache_write: 182513
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 02: A fake GitHub for review posting Summary

**A 800-line stateful fake GitHub (`createReviewFake`) that answers every REST shape review posting uses through gh-client's `_setRunGh`, refuses what GitHub refuses (51 annotations, 65,536-character text, a review comment off the head diff, a completed run with no conclusion), tells the App token from the workflow token per call, and lets a test push a new head mid-run.**

## Performance

- Duration: 9 min
- Started: 2026-12-23T15:15:34Z
- Completed: 2026-12-23
- Tasks: 2 (each TDD: a RED commit then a GREEN commit)
- Files modified: 2 created, 0 modified (`__fixtures__/gh-fake.cjs` untouched)

## Progress

- [x] Task 1: PR, files and check-run routes with GitHub's limits — 37f6deac
- [x] Task 2: Review, comment and status routes, failure injection and write hooks — 83bf3730

## Accomplishments

- `__fixtures__/gh-review-fake.cjs` (806 lines, exports `createReviewFake` only) and `lib/gh-review-fake.test.cjs` (16 cases, about 50 ms with pacing stubbed).
- Every case drives the fake through `client.ghRead` / `ghWrite` / `ghPaginate` after `client._setRunGh(fake.runGh)`; none call `fake.runGh` directly.
- All 14 listed cases plus two additions: case 15 (the patch walk: RIGHT and LEFT lines, `\ No newline` markers, a push that changes the diff, a malformed literal patch throwing at `push`) and case 16 (an unmodelled review or comment field is loud).
- Mutation check: raising the annotation limit to 60, the text limit to 70,000 and removing the diff check made cases 4, 5, 7, 8 and 15 fail, so the refusals are exercised, not assumed. The fixture was restored byte for byte afterwards.

### What 86-04 and 86-05 get (options and exposed state)

`createReviewFake(options)`, every option optional, an unknown option throws:

| Option | Default | Meaning |
|---|---|---|
| `repo` | `example-org/example-repo` | the one repository; a path under another repo is a 404 |
| `pr` | `7` | the one PR number; any other is a 404 |
| `head` | 40 x `a` | PR head SHA |
| `files` | `[]` | `pulls/{pr}/files` entries (`{ filename, patch, ... }`) for that head |
| `pageSize` | `30` | list page size |
| `appToken` | `fake-app-token` | `opts.env.GH_TOKEN` equal to this is the App; anything else is the workflow token |
| `appLogin` / `workflowLogin` | `aoforge-review[bot]` / `github-actions[bot]` | author of what each identity writes |
| `checks` | `{ app: 'ok', workflow: 'ok' }` | per identity `'ok'`, `403` ("Resource not accessible by integration") or `404` ("Not Found") on every check-run route |
| `rejectLines` | `[]` | `'path:line'` strings a review comment is refused on even when in the diff |

Returned object: `runGh`, `push(sha, files)`, `seedComment(body, {login, type})`, `seedReviewComment({path, line, body, side, login, type})`, `failNext(match, {status, message})` (string or RegExp, one-shot, queued), `onWrite(fn)` (returns an `off()`), `calls()` (`{ args, actor: 'app'|'workflow', input }`), `writes()`, and live state `checkRuns` (each with an `annotations` array), `reviews`, `reviewComments`, `statuses` (`{ [sha]: [...] }`, newest first), `issueComments`, plus getters `head` and `appToken`. Ids: check runs from 70001, reviews 80001, review comments 90001, issue comments 100001, statuses 110001.

Routes: `pulls/{pr}` (GET), `pulls/{pr}/files`, `check-runs` (POST), `check-runs/{id}` (GET, PATCH), `check-runs/{id}/annotations`, `commits/{sha}/check-runs?check_name=&filter=&status=`, `pulls/{pr}/reviews` (list, POST), `pulls/{pr}/comments` (list), `statuses/{sha}` (POST), `issues/{pr}/comments` (list, POST), `issues/comments/{id}` (PATCH). A list answers `--paginate --slurp` (one outer array of pages; the check-run list wraps each page as `{ total_count, check_runs }`) and a plain GET (first page, `per_page` and `page` honoured).

Things 86-04 must send to stay inside the fake (anything else is a loud `[gh-review-fake] unsupported field ...` failure, add it to the fake and its self-test when a real need appears): review body keys `commit_id, body, event, comments`; review comment keys `path, line, side, body`; check-run keys `name, head_sha, status, conclusion, external_id, output{title, summary, text, annotations}, details_url, started_at, completed_at`; status keys `state, context, description, target_url`; issue comment key `body`. A review POST needs `event` (COMMENT, APPROVE or REQUEST_CHANGES); a check-run POST needs `name` and `head_sha`; an `output` needs a non-empty `title` and `summary`; a status needs a 40-hex sha.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: PR, files and check-run routes with GitHub's limits | `node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` | 0 | PASS |
| 2: Review, comment and status routes, failure injection and write hooks | `node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | eabefaed | test |
| 1 GREEN | 37f6deac | feat |
| 2 RED | eb875d93 | test |
| 2 GREEN | 83bf3730 | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` | 0 | PASS |
| repo guards | `node --test lib/review/boundary.repo.test.cjs rename-guard stack-neutrality regex-escape builtin-sweep reconcile-guard planning-writes model-placeholders gh-fake.test.cjs` | 0 | PASS |
| test (full suite) | `npm test` | not run | not_available (the executor was told not to run it in this worktree: no node_modules; the orchestrator runs it after the wave merge) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED, Task 1 (8 cases, module exports `{}`) | `node --test .../gh-review-fake.test.cjs` | 1 | FAIL (correct: `createReviewFake is not a function`) |
| GREEN, Task 1 | `node --test .../gh-review-fake.test.cjs` | 0 | PASS (correct, 8 of 8) |
| RED, Task 2 (8 new cases) | `node --test .../gh-review-fake.test.cjs` | 1 | FAIL (correct: routes unsupported, `failNext` and `onWrite` missing) |
| GREEN, Task 2 | `node --test .../gh-review-fake.test.cjs` | 0 | PASS (correct, 16 of 16) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (every route answers through `_setRunGh`; the 50-annotation, 65,535-character and off-diff refusals store nothing; the App and workflow identities are told apart and either can be refused with 403 or 404; `push` moves the head and an unimplemented argv fails loudly)
- Gate failures: None
- `rg -e ghp_ -e ghs_ -e github_pat_ -e 8080` over both files is empty; the suite runs in about 50 ms; `git diff --stat` shows `__fixtures__/gh-fake.cjs` unchanged.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs` (created)

## Decisions Made

- The diff check uses the current head's files, not the diff of the request's `commit_id`. The TRD says so, and it is what makes the stale-head guard testable with `push` / `onWrite`.
- The fake's patch walk also tracks the LEFT (old-file) side so a `side: 'LEFT'` comment is judged as GitHub judges it; any other side is a 422.
- Unmodelled request fields are a loud failure with a `[gh-review-fake] unsupported field` stderr (status 1, no HTTP code) rather than a 422, so they cannot be mistaken for a GitHub refusal.
- The commit check-run list collapses to the newest run per name unless `filter=all`, as GitHub's default does.

## Deviations from Plan

None - TRD executed exactly as written. Additions inside the TRD's intent, listed so 86-04 knows them: cases 15 and 16 beyond the 14 listed; a POST check run without `head_sha` is a 422; a status sha must be 40 hex; `seedReviewComment` seeds a review comment with a `null` review id and does not add a review; `onWrite` returns a remover; the `head` and `appToken` getters.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

86-04 (gh-review-posting) and 86-05 (report run and the three-push scenario) can install the fake with `client._setRunGh(fake.runGh)`, seed a diff with `files` or `push`, and assert on `checkRuns`, `reviews`, `reviewComments`, `statuses` and `issueComments`, with `calls()` / `writes()` carrying the acting identity.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs
- FOUND commits: eabefaed, 37f6deac, eb875d93, 83bf3730
