---
objective: 100-heavy-jobs-follow-live-load
job: "05"
subsystem: resources
tags: [node, hooks, docs]
requires:
  - objective: 100-04
    provides: "strain.takeNotice"
provides: []
affects: [hooks, docs]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 3
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-31
---

# Objective 100 TRD 05: The hooks tell sessions; compatibility end to end; the docs Summary

## Progress
- [x] Task 1: The limiter's note names the moved lane; both hooks hand over the early warning once — b29f5822
- [x] Task 2: Compatibility end to end through the shim and the runner — c9d39a16
- [x] Task 3: The docs, CHANGELOG and CLAUDE.md describe the rule — (this commit)
