---
objective: 98-agent-backpressure
job: "03"
subsystem: resources
tags: [node, resources, backpressure, capacity]
requires:
  - objective: 98-02
    provides: "the gate no longer reads agents_total; the backpressure signals from 98-01"
provides: []
affects: [capacity, resources-cli]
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

# Objective 98 TRD 03: The capacity check reports backpressure Summary

## Progress
- [x] Task 1: Fixture: the 98 capacity record — (this commit) (RED 75f8f5df)
- [ ] Task 2: agents_total from backpressure in deriveLimits; the override as a ceiling — next step: add the forbidRealExec guard and case 1 to capacity.test.cjs (deriveSticky on the sticky reading equals fx.backpressureCapacityFile() limits, reasons and inputs.backpressure), run it RED, then change the agents block of deriveLimits
- [ ] Task 3: runCheck schema and isolation; the CLI tests' numbers; samples marked information
