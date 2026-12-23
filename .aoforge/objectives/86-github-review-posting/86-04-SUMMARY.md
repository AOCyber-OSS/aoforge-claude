---
objective: 86-github-review-posting
job: "04"
subsystem: review
tags: [github, check-runs, reviews, gh-client, annotations]
requires:
  - objective: 86-github-review-posting
    provides: "86-01 fingerprint markers and 86-02 createReviewFake"
provides: ["gh-review.cjs: the one GitHub poster for review output"]
affects: [86-05]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: [POST-01, POST-02, POST-04, QUAL-02]
verification:
  gates_defined: 2
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-23
---

# Objective 86 TRD 04: gh-review.cjs, the GitHub poster Summary

**In progress.**

## Progress

- [ ] Task 1: Identity, error classification and the read side — next step: write gh-review.cjs (identityFrom, httpStatusOf, readPrHead, readPrFiles, findCheckRun, listPostedFingerprints) until gh-review.test.cjs cases 1-5 and 9 pass
- [ ] Task 2: Check-run upsert with paging, the COMMENT-only review, status and sticky comment
