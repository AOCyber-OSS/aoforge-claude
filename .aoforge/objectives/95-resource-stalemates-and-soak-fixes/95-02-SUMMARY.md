---
objective: 95-resource-stalemates-and-soak-fixes
job: "02"
subsystem: resources
tags: [node, limiter]
requires:
  - objective: 95-01
    provides: "stuck.cjs observe/verdict"
provides: []
affects: [95-03, 95-04]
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

# Objective 95 TRD 02: Stuck marks where people look, and a notice for the owner Summary

## Progress
- [x] Task 1: Fixture builders, CPU/lsof scenarios, and fake exec in every existing helper — 8c41443d
- [x] Task 2: Runner heartbeat and the owner's notice — 4197bdee
- [x] Task 3: Stuck marks in the waiter's messages and in resources slots — (this commit)
