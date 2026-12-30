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
- [x] Task 1: Fixtures: queue and slot states for several sessions, pulse seams, a signals record — 2c2c96f7 (RED 202462fb)
- [x] Task 2: evaluate and machineSignals in backpressure.cjs; swapWindow moved — e1f097b4 (RED a34b612b)
- [x] Task 3: probe.readPulse and backpressure.readLiveSlots — (this commit) (RED c7efa1a8)
