---
objective: 85-model-gateway
job: "08"
subsystem: review-gateway
tags: [model-gateway, batching, host-lock, swap-proof, usage-report]
requires:
  - objective: 85-model-gateway
    provides: "85-04 planBatches and the host lock, 85-05 usage ledger, 85-06 gateway core"
provides:
  - "review/gateway-batch.cjs runBatch(gateway, calls): grouped execution under one hold of each host's lock"
affects: [85-09, 87]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
key-decisions: []
requirements-completed: [GW-05, GW-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-23
---

# Objective 85 TRD 08: Batched runs and the two-swap proof Summary

**In progress.**

## Progress
- [x] Task 1: runBatch (grouped execution under each host's lock) — 18d13262
- [x] Task 2: The loaded-model hint and the multi-model PR proof (swaps, contention, report) — (this commit)
