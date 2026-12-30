---
objective: 96-limits-derived-from-the-machine
job: "05"
subsystem: resources
tags: [node, resources, capacity, hooks, doctor]
requires:
  - objective: 96-04
    provides: "agents_total in the capacity record; DEFAULT_LIMITS with no agents_total"
provides: ["readCapacity({inline}) takes a light reading when there is no usable check", "the runner and the agent gate read inline; the gate refreshes a stale check"]
affects: [resources, gate-agents, doctor]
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

# Objective 96 TRD 05: A light reading on the spot instead of fixed fallback limits Summary

## Progress
- [x] Task 1: Fixture seams for a fake machine to read inline — 48fe67ea
- [x] Task 2: readCapacity reads inline when there is no usable check — (this commit)
- [ ] Task 3: The runner, the agent gate and doctor check 40 — next step: runner.test.cjs 96-05 case 9 (runJob, no capacity file, machineSeams), run it RED, then inline: true in runner.cjs; then gate cases 10-11, doctor 40 case 12, isolation case 13
