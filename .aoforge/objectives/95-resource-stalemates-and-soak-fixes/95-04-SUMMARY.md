---
objective: 95-resource-stalemates-and-soak-fixes
job: "04"
subsystem: resources
tags: [node, limiter, posix-sh]
requires:
  - objective: 95-03
    provides: "waiters re-read limits and holders each poll"
provides: []
affects: [95-05]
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

# Objective 95 TRD 04: One count for old and new callers, and a repo-owned heavy Summary

## Progress
- [x] Task 1: Fixture builders for shim runs — 4794a0b4
- [x] Task 2: Every live holder counts — d7582be3
- [x] Task 3: The heavy shim and aof-slot --status — (this commit)
