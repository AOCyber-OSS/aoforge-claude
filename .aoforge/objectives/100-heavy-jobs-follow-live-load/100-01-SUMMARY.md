---
objective: 100-heavy-jobs-follow-live-load
job: "01"
subsystem: resources
tags: [node, resources, limiter]
requires:
  - objective: 98
    provides: "backpressure.machineSignals and the pulse"
provides: []
affects: [resources, runner]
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
completed: 2026-12-31
---

# Objective 100 TRD 01: Heavy jobs are admitted by live load Summary

## Progress
- [x] Task 1: Fixtures: a machine that changes per poll, a pulse sequence and a pulse cache file — (this commit)
- [ ] Task 2: jobSignals with Mark's free-swap rule, and the shared pulse cache in machineSignals — next step: add backpressure.test.cjs cases 1-8 (jobSignals texts, the cache, the lost lock, bounded pulses), RED, then jobSignals and pulseCache in backpressure.cjs and swap_free_floor_gib/pulseFile in paths.cjs
- [ ] Task 3: The gate in waitForSlot, the floor under the claim lock, and runJob's wiring
