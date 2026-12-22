---
objective: 84-review-foundations
job: "08"
subsystem: review-ci
tags: [review, packs, ci, empty-home, tdd]
requires:
  - objective: 84-review-foundations
    provides: "84-01 review CLI skeleton (review plan exits 2, not_implemented)"
provides: []
affects: [84-09, 87-review-workflow]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/packs.cjs
    - plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs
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
completed: 2026-12-22
---

# Objective 84 TRD 08: CI pack loading from a checkout Summary

**In progress (checkpoint, not complete).**

## Progress
- [x] Task 1: lib/review/packs.cjs (find and mirror checkout packs) — (this commit)
- [ ] Task 2: the empty-HOME proof over the real packs — next step: write plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs (cases 6-10) and run it with stack-packs.test.cjs
