---
objective: 100-heavy-jobs-follow-live-load
job: "02"
subsystem: resources
tags: [node, resources, limiter]
requires:
  - objective: 100-01
    provides: "the live heavy gate a moved job waits under"
provides: []
affects: [resources]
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

# Objective 100 TRD 02: Large light jobs run in the heavy lane Summary

## Progress
- [x] Task 1: Fixtures; job_mem by asked lane; the light budget and light_to_heavy in the check — 15cab8f3
- [x] Task 2: The runner moves a listed light request to heavy and records why — 84eb6cc1
- [x] Task 3: `resources slots` says a job moved from light — (this commit)
