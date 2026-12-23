---
objective: 85-model-gateway
job: "05"
subsystem: review-gateway
tags: [usage-ledger, model-gateway, telemetry]
requires: []
provides: ["createLedger: per-role calls, wall time and tokens, per-host swaps and lock wait", "formatReport: Markdown table for a check-run summary"]
affects: [85-06, 85-08, 87, 86]
tech-stack:
  added: []
  patterns: ["clock-injected pure module", "null (never 0) for unreported tokens"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs
  modified: []
key-decisions: []
requirements-completed: [GW-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: pending
completed: 2026-12-22
---

# Objective 85 TRD 05: The usage ledger Summary

**In progress.**

## Progress
- [x] Task 1: Fixtures and the ledger accounting — (this commit)
- [ ] Task 2: formatReport (the Markdown the check run embeds) — next step: add the formatReport tests (cases 11-13) to gateway-ledger.test.cjs, commit RED, then write formatReport in gateway-ledger.cjs
