---
objective: 86-github-review-posting
job: "03"
subsystem: review
tags: [review, github-posting, check-run, report-compose]
requires:
  - objective: 86-github-review-posting
    provides: "86-01 fingerprint.cjs and diff-hunks.cjs, the report fixture builders"
provides: []
affects: [86-04, 86-05]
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

# Objective 86 TRD 03: Composing the check run, the review and the fallback Summary

**Checkpoint, not complete.**

## Progress

- [x] Task 1: Input schema, classification and the conclusion — (this commit)
- [ ] Task 2: Check-run, review, fallback and superseded payloads with caps — next step: append cases 5-10 to report-compose.test.cjs (RED), then capText, buildCheckRun, buildReview, buildFallback, buildSuperseded and the constants in report-compose.cjs
