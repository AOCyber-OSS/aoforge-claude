---
objective: 100-heavy-jobs-follow-live-load
job: "07"
subsystem: resources
tags: [node, limiter]
requires:
  - objective: 100-01
    provides: "the four job signals, the floor, the claim lock"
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
  gates_defined: 3
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-30
---

# Objective 100 TRD 07: Priority lane and memory holds Summary

## Progress
- [x] Task 1: Fixtures, settings and priority.cjs — 417f3f63
- [x] Task 2: The priority lane in the queue, the claim and the runner — (this commit)
- [ ] Task 3: Two memory holds, the slots view, the docs — next step: write probe case 12, backpressure cases 13-14, runner case 15 and slots-view/CLI case 16 (RED), then vm_free in probe, the holds in jobSignals and memHoldsOf
