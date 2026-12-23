---
objective: 85-model-gateway
job: "03"
subsystem: review
tags: [model-gateway, repair, loop-guard]
requires: []
provides: ["repairJson and extractToolCall (gateway-repair.cjs)", "canonicalJson, fingerprint, createLoopGuard, alreadyAppliedMessage (gateway-loop.cjs)"]
affects: [85-06, 85-07]
tech-stack:
  added: []
  patterns: ["pure module, Object.freeze on returned objects, structural repairs only"]
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-22
---

# Objective 85 TRD 03: The repair shim and the loop guard Summary

**In progress.**

## Progress
- [ ] Task 1: Fixtures and gateway-repair.cjs — next step: write gateway-repair.test.cjs (cases 1-12) against the committed fixtures and commit it RED
- [ ] Task 2: gateway-loop.cjs (fingerprints and the loop guard) — next step: write gateway-loop.test.cjs (cases 13-18) and commit it RED
