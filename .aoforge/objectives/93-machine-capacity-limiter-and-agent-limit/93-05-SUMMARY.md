---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "05"
subsystem: resources
tags: [node, limiter, slots, tdd]
requires:
  - objective: 93-04
    provides: "readCapacity, appendHistory"
provides: []
affects: [93-07, 93-08, 93-09]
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
completed: 2026-12-28
---

# Objective 93 TRD 05: Slots and the job runner Summary

## Progress
- [x] Task 1: slots.cjs (claim, release, reclaim, queue) — 4fb0400e
- [x] Task 2: runner admission, FIFO wait and deadline — (this commit)
- [ ] Task 3: runJob, peak RSS, job record and the aof-slot.cjs entrypoint
