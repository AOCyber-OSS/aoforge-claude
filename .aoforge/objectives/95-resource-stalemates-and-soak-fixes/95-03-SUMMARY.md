---
objective: 95-resource-stalemates-and-soak-fixes
job: "03"
subsystem: resources
tags: [node, limiter]
requires:
  - objective: 95-02
    provides: "waitForSlot per-poll stuck marks and change-driven status line"
provides: []
affects: [95-04]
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

# Objective 95 TRD 03: Waiters re-read limits and holders on every poll Summary

## Progress
- [x] Task 1: A scripted fake clock for multi-poll waits — fee031ff
- [x] Task 2: readLimits each poll and change-driven status lines — (this commit)
