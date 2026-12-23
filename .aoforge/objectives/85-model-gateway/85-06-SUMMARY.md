---
objective: 85-model-gateway
job: "06"
subsystem: review-gateway
tags: [model-gateway, health-check, host-lock, schema-asks]
requires:
  - objective: 85-model-gateway
    provides: "85-01 roles and transport, 85-02 flat schemas, 85-03 repair and loop guard, 85-04 host lock, 85-05 usage ledger"
provides: ["lib/model-gateway.cjs createGateway"]
affects: [85-07, 85-08, 85-09]
tech-stack:
  added: []
  patterns: []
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
completed: 2026-12-23
---

# Objective 85 TRD 06: The gateway core Summary

**In progress.**

## Progress
- [x] Task 1: createGateway, health checks and preflight — (this commit)
- [ ] Task 2: complete() under the per-host lock, with the ledger — next step: add withHostLock and complete to /Users/justin/dev/aoforge-claude/plugins/aoforge/aoforge/bin/lib/model-gateway.cjs after the RED tests 9-19 are committed
- [ ] Task 3: ask() with flat schemas, repair, validation and one retry
