---
objective: 95-resource-stalemates-and-soak-fixes
job: "07"
subsystem: resources
tags: [node, limiter, classifier, shell]
requires:
  - objective: 93
    provides: "classify-command, shell-words parseCommand, limit-heavy hook"
provides: []
affects: [95-09]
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
completed: 2026-12-29
---

# Objective 95 TRD 07: Small jobs, heredocs and labels Summary

## Progress
- [x] Task 1: Case table: the soak's literal commands and the new rules — b76344ad
- [x] Task 2: Narrow runs light, node --test, the lane in the note, labels — 5dbc2688
- [x] Task 3: Route commands after heredocs — (this commit)
