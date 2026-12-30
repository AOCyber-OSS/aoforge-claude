---
objective: 98-agent-backpressure
job: "01"
subsystem: resources
tags: [node, resources, backpressure, probe]
requires:
  - objective: 96-05
    provides: "readCapacity inline, machineSeams, the 95-06 swap window"
provides: []
affects: [resources, gate-agents, capacity]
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

# Objective 98 TRD 01: The backpressure signals, the pulse and the live slots Summary

## Progress
- [x] Task 1: Fixtures: queue and slot states for several sessions, pulse seams, a signals record — (this commit)
- [ ] Task 2: evaluate and machineSignals in backpressure.cjs; swapWindow moved — next step: create plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs with case 1 (all clear text), run it RED, then move swapWindow out of capacity.cjs into backpressure.cjs
- [ ] Task 3: probe.readPulse and backpressure.readLiveSlots
