---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "01"
subsystem: resources
tags: [node, fixtures, tdd]
requires: []
provides: []
affects: [93-02, 93-03, 93-04, 93-05, 93-06, 93-07, 93-08, 94]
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
completed: 2026-12-28
---

# Objective 93 TRD 01: Resource fixtures Summary

## Progress
- [x] Task 1: Scenario, fakeExec and PATH shims — (this commit)
- [ ] Task 2: Text builders, canonical shapes, fake home and sessions — next step: add cases 6-12 to resource-fixtures.test.cjs against an empty __fixtures__/resource-fixtures.cjs and run RED
- [ ] Task 3: Hook payload and transcript builders
