---
objective: 86-github-review-posting
job: "02"
subsystem: review
tags: [github, fake, fixture, check-runs, reviews]
requires: []
provides: ["createReviewFake: a stateful in-memory fake GitHub for review posting tests"]
affects: [86-04, 86-05]
tech-stack:
  added: []
  patterns: ["stateful fake behind gh-client _setRunGh", "independent patch-walk oracle"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-review-fake.cjs
    - plugins/aoforge/aoforge/bin/lib/gh-review-fake.test.cjs
  modified: []
key-decisions: []
requirements-completed: [POST-01, POST-04, POST-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-23
---

# Objective 86 TRD 02: A fake GitHub for review posting Summary

**In progress.**

## Progress
- [x] Task 1: PR, files and check-run routes with GitHub's limits — (this commit)
- [ ] Task 2: Review, comment and status routes, failure injection and write hooks — next step: add self-test cases 7-10, 13, 14 to gh-review-fake.test.cjs, observe RED, then add the review, status and issue-comment routes, failNext and onWrite to __fixtures__/gh-review-fake.cjs
