---
objective: 86-github-review-posting
job: "05"
subsystem: review
tags: [review, github-posting, report, check-run, fallback, scenario, stale-head]
requires:
  - objective: 86-github-review-posting
    provides: "86-03 composition (validateReportInput, classify, conclude, buildCheckRun, buildReview, buildFallback, buildSuperseded) and 86-04 poster (gh-review.cjs), 86-02 fake GitHub, 86-01 fixtures and diff map"
provides:
  - "report.cjs runReport({ input, repo, required, env }): the one orchestration behind `review report`; returns a result record and never throws for a GitHub failure"
  - "POST-06: a result pinned to an older head is discarded with a note naming both SHAs; an unfinished AOForge check run on the stale SHA is closed neutral Superseded, a completed one is left alone; the head is re-read just before the review"
  - "POST-04: refused check runs fall back to a commit status plus one sticky comment, visibly (mode, fallback, warnings); a failed fallback write is reported in errors and does not stop the review"
  - "POST-05 and QUAL-02: fingerprints already posted by the bot are skipped; a clean PR makes no review-related request"
  - "report-scenario.test.cjs: the three-push acceptance test, one named test per objective 86 success criterion (SC1-SC5)"
affects: [86-06, 87]
tech-stack:
  added: []
  patterns:
    - "the orchestrator owns order and policy; every payload comes from report-compose and every GitHub call from gh-review"
    - "a result record with status, exit_code, mode, warnings, notes and errors, so the CLI only prints it"
    - "a failure that cannot stop later work is recorded in errors and decides the final status, never swallowed"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/report.cjs
    - plugins/aoforge/aoforge/bin/lib/review/report.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs
  modified: []
key-decisions:
  - "Plan-checker note (user-approved): in fallback, a failed commit-status or sticky-comment write still lets the batched review post; the failed write is listed in errors, the record's status is error with exit_code 1, and fallback.status_posted / comment_posted say which one failed"
  - "A run that recorded any error is never reported as posted: settle() turns posted into error, so a review that posted does not hide a failed fallback write"
  - "repo defaults to input.repo; an explicit repo wins; both are checked against owner/name with no . or .. segment before any gh call"
  - "A failed re-read of the head before the review warns and still posts (the review is pinned to commit_id), where an explicit move discards it"
  - "A stale head whose check runs cannot be listed (403/404) is still superseded with exit 0 and a note that nothing could be closed"
requirements-completed: [POST-01, POST-02, POST-03, POST-04, POST-05, POST-06, QUAL-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 20min
completed: 2026-12-23
tokens_input: 10826593
tokens_output: 81916
tokens_cache_read: 10623120
tokens_cache_write: 203347
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 05: runReport and the three-push scenario Summary

**`runReport` posts one AOForge Review check run (or a visible commit-status and sticky-comment fallback) and at most one batched COMMENT review for the pinned head, discards a stale result with a note, never duplicates a finding by fingerprint, and a three-push fake-GitHub scenario proves all five objective 86 success criteria.**

## Performance

- **Duration:** 20 min (12 of them the full suite)
- **Started:** 2026-12-23T15:38:06Z
- **Completed:** 2026-12-23T15:58:27Z
- **Tasks:** 2 of 2
- **Files created:** 3 (`report.cjs` 229 lines, `report.test.cjs` 30 tests, `report-scenario.test.cjs` 5 tests); no existing file modified

## Progress

- [x] Task 1: runReport with the stale-head guard, the visible fallback and dedupe — 81b43cba
- [x] Task 2: The three-push fake-GitHub scenario (SC1-SC5) — 67392d9c

## Accomplishments

- `runReport` runs the TRD's order: validate input and repo (zero gh calls on failure), identity, read the PR head (stale: superseded), read the files, classify and conclude, check run or fallback, nothing to post: done, read the posted fingerprints, build the review (nothing new: done), re-read the head (moved: done), post one COMMENT review.
- Stale head (POST-06): found at the start, an unfinished (`queued` or `in_progress`) AOForge check run on the stale SHA is closed neutral with the Superseded title by one PATCH; a completed one is untouched; nothing is created on the new head and no review, status or comment is posted. A head that moves between the check run and the review discards the review with a note naming both SHAs.
- Visible fallback (POST-04): a 403 or 404 on check runs gives `mode: 'status-fallback'`, `fallback = { reason, http_status, status_context, status_posted, comment_posted, comment_id }`, a warning naming the HTTP code and the reason, and for an App token a second warning naming `checks: write`. The review still posts.
- Plan-checker note applied and tested (tests 18a to 18e): a failed commit status, a failed sticky comment or both leave the review posted and put each failed write in `errors`; the record is `status: 'error'`, `exit_code: 1`.
- Dedupe (POST-05, QUAL-02): the comment and review lists are read only when something is postable; `buildReview` drops the fingerprints the bot already posted; the record counts them in `review.skipped_duplicates` and a re-run says `no new findings since the last review (N already posted)`.
- The scenario (`report-scenario.test.cjs`) is three pushes of `src/a.js` with hand-built patches. F1 (error, symbol `add`) moves from line 11 to 15 and F2 (warning, out of the hunks, message `(line 40)` then `(line 44)`) moves from 40 to 44; both keep their fingerprint, so B's review holds only the new F3. Five tests named SC1 to SC5, one per success criterion.
- 35 tests in the two new test files plus the boundary guard's 63: 98 pass. 22 mutations of `report.cjs` against `report.test.cjs`: one survived (a review that fails outright was silent), a test was added, and the mutation is then killed; the scenario alone kills the criterion-level ones.

## Result record (for 86-06)

`runReport` returns:

| Field | Value |
|---|---|
| `command` | `'review report'` |
| `status` / `exit_code` | `posted` 0, `superseded` 0, `invalid` 1, `error` 1 (a run with any entry in `errors` is `error`) |
| `repo`, `pr`, `head_sha` | what was asked for; `current_head_sha` is the PR head when it differs (superseded, or moved before the review), else null |
| `identity` | `'app'` or `'workflow'` |
| `mode` | `'check-run'`, `'status-fallback'`, or null (nothing posted) |
| `conclusion` | `success`, `neutral`, `failure`, or null before classification |
| `check_run` | `{ id, created, annotation_calls, annotations_posted, annotations_skipped }` or null |
| `fallback` | `{ reason, http_status, status_context, status_posted, comment_posted, comment_id }` or null |
| `review` | `{ id, inline, body, skipped_duplicates, folded }` or null (clean, advisory only, nothing new, head moved, comments unreadable) |
| `counts` | `{ posted, advisory }` |
| `warnings`, `notes`, `errors` | string arrays: a fallback is always in `warnings`, a failed write always in `errors`, the stale and moved-head messages in `notes` |

The signature is `runReport({ input, repo, required = false, env = process.env })` with no argument at all returning `invalid`. The record never contains a token (asserted after every test).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: runReport | `node --test .../review/report.test.cjs .../review/boundary.repo.test.cjs` | 0 (93 pass: 30 report tests plus the boundary guard's 63) | PASS |
| 2: three-push scenario | `node --test .../review/report-scenario.test.cjs` | 0 (5 pass); `rg "^test\('SC"` lists five tests | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 12fa3a46 (RED, carries the first checkpoint), 81b43cba (GREEN) | test, feat |
| 2 | 67392d9c | test (the acceptance test; it passed once Task 1 was right, as the TRD expects) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test .../review/report.test.cjs .../review/report-scenario.test.cjs .../review/boundary.repo.test.cjs` | 0 (98 tests, 0 fail) | PASS |
| repo guards | `node --test stack-neutrality rename-guard regex-escape gh-seam reconcile-guard flag-spec planning-writes doc-refs` (`.repo.test.cjs`) | 0 (123 tests, 0 fail) | PASS |
| test (full `npm test`) | `npm test` (one run, 741 s, default concurrency) | 1: 15,462 tests, 15,412 pass, 3 fail, 47 skipped | PASS apart from the failures below, none of them in this TRD's files |

The three failures: `stack-drafter-fleet` "trades" and `watcher-shell` W-3 fish (the two known pre-existing failures), and `roadmap-reconcile` E2E1 "zero drift in this repo's ROADMAP". E2E1 reported exactly one drift line: `86-05` has a SUMMARY (this checkpoint) while its ROADMAP checkbox is not yet ticked. It is the expected state between a SUMMARY and the roadmap update (`trd finalize`, or the orchestrator's roadmap refresh after the wave); it clears once the box is ticked.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test .../review/report.test.cjs` | 1 (`Cannot find module './report.cjs'`) | FAIL (correct) |
| GREEN (Task 1) | `node --test .../review/report.test.cjs` | 0 (28 of 29 on the first run; the one failure was the test's own regex missing the words `AOForge Review` inside a note, fixed in the test) | PASS (correct) |
| RED (mutation) | `report.cjs` with the review-failure `errors.push` removed | 0 (survived) | test 16b added; the mutation is then killed |
| Task 2 | `node --test .../review/report-scenario.test.cjs` | first run 6 of 7 (the one failure read the fake's call log as a string, where it holds the parsed body: a test-side mistake) | PASS after the fix |

Each Task 1 RED was committed before its implementation (12fa3a46 before 81b43cba). The directive "one failing test at a time" was followed per function, not per commit: the whole test file was committed RED, then `report.cjs` was written in the TRD's step order and the file run after each step; the mutation pass then proved each test can fail.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (one check run and at most one batched review; stale head discarded, unfinished run closed, head re-checked before the review; fallback visible with the review still posted; no duplicate by fingerprint; the three-push scenario with SC1 to SC5)
- Gate failures: the full suite's three (two known pre-existing, plus the roadmap-reconcile E2E1 explained above); none is in a file this TRD touched
- `report.cjs` requires `../gh-review.cjs`, `./report-compose.cjs` and `./diff-hunks.cjs` only; the boundary guard passes. `rg -e "/Users/" -e "ghp_" -e "8080"` over the three files is empty.

## Files Created/Modified

Created (all under `plugins/aoforge/aoforge/bin/lib/review/`): `report.cjs`, `report.test.cjs`, `report-scenario.test.cjs`. Nothing existing was modified.

## Decisions Made

- See `key-decisions` above.
- In fallback mode a re-run appends a second commit status with the same context (GitHub keeps status history, the latest is the current one); the sticky comment is edited in place and stays one. SC4 asserts one status after the first run, one distinct context across every run, and one sticky comment throughout.
- `review.inline` reports what GitHub actually accepted inline (0 when the review was folded), not what was planned.

## Deviations from Plan

### Auto-fixed Issues

None.

### Additions inside the TRD's intent

- **Plan-checker note (user-approved):** in fallback, a failed commit-status or sticky-comment write no longer ends the run; the review still posts and the failure is reported in `errors` (TRD action step 6 said to stop). Tests 18a to 18e.
- `fallback` carries `status_posted` and `comment_posted` beyond the TRD's `{ reason, http_status, status_context, comment_id }`, so the CLI can say which write failed.
- Tests beyond the 15 listed: 10d (stale head with check runs refused), 11b (head cannot be re-read), 12b (repo from the input), 13b and 13c (files unreadable, check run server error is not a fallback), 16 (re-run dedupe and the skipped count), 16b (a review GitHub refuses), 17 (a half-written check run), 18a to 18e.
- A warning when the head cannot be re-read before the review (the TRD only discards on an explicit move).
- SC1 includes the 120-finding paging and cap check inside one test, and SC4 includes the refused-checks fallback inside one test, so the scenario file has exactly five tests named SC1 to SC5.

## Issues Encountered

None. The preflight passed on the first run (`base_visible: true`, claim recorded for 86-05). One flaw in my own first scenario draft was a test-side fixture mistake, described under TDD Evidence.

## Discovered commands

None. The stack profile (`general`) names `npm test` with scoped `node --test {files}`, which is what ran.

## User Setup Required

None.

## Next Objective Readiness

86-06 (`review report --input` wired, help, reference, CHANGELOG) calls `runReport({ input, repo, required, env })` and prints the record: map `status`/`exit_code` to the process exit code, print `warnings`, `notes` and `errors` visibly (the fallback and a failed fallback write are only ever shown there), and take `required` from `review.required` in the review config. No GitHub call is made by the CLI itself. The known quirk to document: a check run of an older head that was already `completed` is never edited, so a superseded result leaves no trace on GitHub except in the CLI output.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/review/report.cjs`, `report.test.cjs` and `report-scenario.test.cjs` (`ls -l` of each path).
- FOUND commits: 12fa3a46, 81b43cba, 67392d9c (`git log --oneline --all`).
- Working tree clean after the last task commit apart from the untracked `amp` file, which is not this TRD's and was never staged.
