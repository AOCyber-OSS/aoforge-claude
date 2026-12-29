---
objective: 95-resource-stalemates-and-soak-fixes
job: "06"
subsystem: resources
tags: [node, limiter, capacity]
requires:
  - objective: 93
    provides: "capacity check, readLight, deriveLimits"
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

# Objective 95 TRD 06: The memory rule Summary

## Progress
- [x] Task 1: Fixture builders for vm_stat, /proc/vmstat and the 12-29 readings — 85c6f00e
- [x] Task 2: Swap counters in the light reading — 51e28393
- [x] Task 3: The window and the rule — (this commit)
