---
objective: 98-agent-backpressure
job: "02"
subsystem: resources
tags: [node, resources, backpressure, hooks]
requires:
  - objective: 98-01
    provides: "backpressure.cjs evaluate, machineSignals, readLiveSlots; probe.readPulse; the 98-01 fixtures"
provides: []
affects: [gate-agents, agents, resources]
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
completed: 2026-12-30
---

# Objective 98 TRD 02: The agent gate admits by backpressure Summary

## Progress
- [x] Task 1: Fixtures: loaded and critical machines, live waiters for spawned hooks, a swap window line — (this commit) (RED f5a41579)
- [ ] Task 2: admit takes backpressure and ceilings; the gate evaluates the signals and words the refusal — next step: rewrite agents.test.cjs 96-03 5-8 onto machineCeiling and backpressure, run them RED, then change admitMachine and admit in agents.cjs
- [ ] Task 3: The backpressure refusal end to end
