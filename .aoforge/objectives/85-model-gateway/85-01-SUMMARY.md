---
objective: 85-model-gateway
job: "01"
subsystem: review
tags: [model-gateway, transport, roles, network-guard]
requires:
  - objective: 84-review-foundation
    provides: "review/config.cjs ROLES, DEFAULTS and endpointEnv; review/boundary.repo.test.cjs"
provides: ["gateway role routing from env", "the review family's only network code", "the GW-01 network guard", "shared gateway fixtures"]
affects: [85-06, 85-07, 85-08, 85-09]
tech-stack:
  added: []
  patterns: ["injectable fetch behind a test-context guard", "reasons name variables, never values"]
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

# Objective 85 TRD 01: Role routing, the transport and the network guard Summary

**In progress.**

## Progress
- [x] Task 1: Shared gateway fixtures (hand-built) — 65f1326f
- [x] Task 2: gateway-roles.cjs (role routing from env) — (this commit)
- [ ] Task 3: gateway-transport.cjs and the network guard — next step: write gateway-transport.test.cjs (cases 11-20) and gateway-network.repo.test.cjs (21-22), run red, commit, then write gateway-transport.cjs
