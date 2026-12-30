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
- [x] Task 1: Fixture seams for a fake machine to read inline — (this commit)
- [ ] Task 2: readCapacity reads inline when there is no usable check — next step: capacity.test.cjs 96-05 case 1 (no file, inline with machineSeams), run it RED, then the inline branch in readCapacity; cases 2-8 in turn, then the named changes to cases 9 and 10
- [ ] Task 3: The runner, the agent gate and doctor check 40
