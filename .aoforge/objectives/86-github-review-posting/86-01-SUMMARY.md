---
objective: 86-github-review-posting
job: "01"
subsystem: review
tags: [review, fingerprint, diff-hunks]
requires: []
provides: ["stable finding fingerprint and hidden markers", "diff-hunk mapper for commentable head lines", "report fixture builders"]
affects: [86-03, 86-04, 86-05]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-23
---

# Objective 86 TRD 01: Finding fingerprints and the diff-hunk mapper Summary

**In progress (checkpoint, not complete).**

## Progress
- [x] Task 1: Hand-built report fixture builders — 81f1d4ad
- [x] Task 2: fingerprint.cjs: stable fingerprint and hidden markers — (this commit)
- [ ] Task 3: diff-hunks.cjs: which head lines accept a review comment — next step: write plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs cases 14-23 and watch them fail with node --test
