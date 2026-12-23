---
objective: 85-model-gateway
job: "04"
subsystem: review-gateway
tags: [lock, batching, gpu-host]
requires: []
provides: ["per-host TTL lock (gateway-lock.cjs)", "model batch planner (gateway-batch.cjs)", "host-lock fixtures (fake clock and sleep)"]
affects: [85-06, 85-08, 85-09]
requirements-completed: []
completed: 2026-12-22
---

# Objective 85 TRD 04: The per-host TTL lock and model batching Summary

(in progress: written at the end)

## Progress
- [x] Task 1: Fixtures and gateway-lock.cjs — (this commit)
- [ ] Task 2: gateway-batch.cjs (plan by model, count swaps) — next step: write gateway-batch.test.cjs (cases 12-16) against multiModelPrCalls(), commit RED, then write gateway-batch.cjs
