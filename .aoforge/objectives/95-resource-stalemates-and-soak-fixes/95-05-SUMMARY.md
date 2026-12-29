---
objective: 95-resource-stalemates-and-soak-fixes
job: "05"
subsystem: resources
tags: [node, limiter, installer]
requires:
  - objective: 95-04
    provides: "bin/heavy shim with marker `# aoforge-heavy-shim v1`"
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

# Objective 95 TRD 05: resources install-heavy Summary

## Progress
- [x] Task 1: The old-script fixture — e9c07711
- [x] Task 2: install-heavy: classify, plan, apply, restore, and the CLI — 57ace98a
- [x] Task 3: Doctor check 41 knows the shim — (this commit)
