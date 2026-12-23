---
objective: 86-github-review-posting
verified: 2026-12-23T00:00:00Z
status: passed
score: 5/5 must-haves verified
---

# Objective 86: GitHub review posting Verification Report

**Objective Goal:** Findings reach the PR as exactly one check run and at most one batched review per head SHA, advisory by default, without duplicates or silent degradation.
**Status:** passed
**Re-verification:** No, initial verification

## Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | One "AOForge Review" check run per SHA, annotations paged in 50s, capped output; clean PR gets no review | VERIFIED | gh-review.cjs upsertCheckRun; report-scenario SC1 passes |
| 2 | One COMMENT-only review; out-of-hunk finding goes in body; bad line folded (422) | VERIFIED | gh-review.cjs sets REVIEW_EVENT=COMMENT and throws on a payload `event` key; no APPROVE or REQUEST_CHANGES in non-test source; SC2 |
| 3 | Neutral/success default; required:true gives failure on evidenced error; skipped/missing never success | VERIFIED | report-compose.cjs conclude() lines 180-198; SC3 |
| 4 | Workflow token and App token both work; check-run refusal falls back to status plus sticky comment, visibly | VERIFIED | report.cjs fallback records mode 'status-fallback' and warnings; token never in the record; SC4 |
| 5 | Three-push scenario: no duplicate by fingerprint marker; stale head discarded with note | VERIFIED | report.cjs superseded path closes the stale run neutral and notes it; SC5 |

**Score:** 5/5

## Artifacts and Key Links

All 15 declared artifacts exist, are substantive and are wired. The mechanical key-link check reported
"Source file not found" for all links. The cause is the tool resolving bare names, not a defect, and I
confirmed each link by grep: report.cjs requires gh-review, report-compose and diff-hunks; cli.cjs requires
report.cjs; gh-seam.repo.test.cjs lists gh-review.cjs.

## Tests

526 of 526 pass over review/*.test.cjs, the boundary guard, gh-review, gh-review-fake, gh-seam.repo,
context-budget, dispatch-completeness, doc-refs and rename-guard.

## Constraint checks

- No APPROVE or REQUEST_CHANGES is ever sent. The event is fixed to COMMENT.
- The fallback is visible, in warnings and in the output record.
- The App token (AOFORGE_REVIEW_APP_TOKEN) is passed only as GH_TOKEN env and never appears in a record.
- package.json, scripts/eval81, scripts/eval82 and CLAUDE.md are unchanged versus 39246c97.
- No new dependency. No port 8080.
- Hygiene grep over files added since 39246c97 found no emails, home paths, private IPs or tokens.

## Requirements Coverage

POST-01 to POST-06 and QUAL-02 are covered by the TRDs and the SC1-SC5 scenario. No orphans were found.

## Anti-Patterns

None blocking.

## Human Verification

None. Real-GitHub EMU behavior of GITHUB_TOKEN check runs is deferred to Objective 87's smoke, per the roadmap.

## Gaps Summary

None.

_Verifier: Claude (verifier)_
