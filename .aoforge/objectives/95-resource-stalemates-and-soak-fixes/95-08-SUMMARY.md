---
objective: 95-resource-stalemates-and-soak-fixes
job: "08"
subsystem: resources
tags: [node, hooks, e2e]
requires:
  - objective: 93
    provides: "gate-agents.js, track-agents.js, agents.cjs, capacity.runCheck"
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

# Objective 95 TRD 08: The agents-per-session refusal, end to end Summary

## Progress
- [x] Task 1: Fixture helpers for spawned hooks and fake machines — (this commit)
- [ ] Task 2: The refusal at the cap, end to end — next step: run agents-cap.e2e.test.js against the broken gate (admit's count < limit made count <= limit), then the second mutation set, revert, run green
