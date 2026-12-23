---
objective: 86-github-review-posting
job: "06"
subsystem: review
tags: [review, github-posting, cli, report, docs]
requires:
  - objective: 86-github-review-posting
    provides: "86-05 runReport and its result record"
provides: []
affects: [87]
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

# Objective 86 TRD 06: review report on the command line, reference and changelog Summary

**In progress.**

## Progress

- [ ] Task 1: Wire `review report --input` to runReport — next step: edit plugins/aoforge/aoforge/bin/lib/review/cli.cjs (SUBCOMMANDS.report, parseReviewArgs --input, reportSettings, cmdReviewRoute report branch) and flag-spec.cjs until cli.test.cjs is green
- [ ] Task 2: Help text, usage comment, reference and changelog
