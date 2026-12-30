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
- [x] Task 1: Fixture: the 98 capacity record — a75f477c (RED 75f8f5df)
- [x] Task 2: agents_total from backpressure in deriveLimits; the override as a ceiling — (this commit) (RED 099bfcd4)
- [ ] Task 3: runCheck schema and isolation; the CLI tests' numbers; samples marked information — next step: add cases 9 and 10 (runCheck on the idle fake Mac) to capacity.test.cjs, then the named changes in resources-cli.test.cjs (15, 96-06 1, 6, 7) and the comments in agent-cost.cjs and paths.cjs
