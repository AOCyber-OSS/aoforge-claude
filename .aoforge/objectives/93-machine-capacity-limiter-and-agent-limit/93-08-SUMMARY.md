---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "08"
subsystem: resources
tags: [node, cli, launchd, tdd]
requires:
  - objective: 93-04
    provides: "readCapacity, runCheck, resources CLI"
  - objective: 93-05
    provides: "slot dirs, queue, runJob"
provides: []
affects: [93-09]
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

# Objective 93 TRD 08: Slots view, schedule and lazy refresh Summary

## Progress
- [x] Task 1: resources slots and the bare resources view — c1848541
- [x] Task 2: schedule install, uninstall and status — 710af60a
- [x] Task 3: Lazy refresh from the runner — (this commit)
