---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "02"
subsystem: resources
tags: [node, probe, tdd]
requires:
  - objective: 93-01
    provides: "fakeExec, builders and the schema-1 reading"
provides: []
affects: [93-04, 93-05, 93-08]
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

# Objective 93 TRD 02: Probe readings Summary

## Progress
- [x] Task 1: paths.cjs and slot-dirs.cjs — ea769af9
- [x] Task 2: readMemory, treeRss and the Docker disk estimate — (this commit)
- [ ] Task 3: readLight and readFull
