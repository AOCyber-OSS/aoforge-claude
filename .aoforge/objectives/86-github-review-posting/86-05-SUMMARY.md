---
objective: 86-github-review-posting
job: "05"
subsystem: review
tags: [review, github-posting, report, check-run, fallback, scenario]
requires:
  - objective: 86-github-review-posting
    provides: "86-03 composition (validateReportInput, classify, conclude, buildCheckRun, buildReview, buildFallback, buildSuperseded) and 86-04 poster (gh-review.cjs)"
provides: []
affects: [86-06, 87]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 2
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-23
---

# Objective 86 TRD 05: runReport and the three-push scenario Summary

**In progress (checkpoint, not complete).**

## Progress

- [x] Task 1: runReport with the stale-head guard, the visible fallback and dedupe — (this commit)
- [ ] Task 2: The three-push fake-GitHub scenario (SC1-SC5) — next step: write plugins/aoforge/aoforge/bin/lib/review/report-scenario.test.cjs with tests SC1 to SC5 over a runScenario() helper, then run the full suite
