---
objective: 84-review-foundations
job: "01"
subsystem: review-cli
tags: [cli, review, flag-guard]
requires: []
provides: ["aof-tools review plan|run|judge|report skeleton (not_implemented, exit 2)"]
affects: [85-review-ledger, 84-07, 84-09]
tech-stack:
  added: []
  patterns: ["pure argv parser + thin router", "FLAG_SPEC/PROBES/help parity"]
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

# Objective 84 TRD 01: `aof-tools review` skeleton Summary

**In progress.**

## Progress
- [x] Task 1: review router and argument parser (lib/review/cli.cjs) — (this commit)
- [ ] Task 2: register the family (dispatcher, help, FLAG_SPEC, PROBES) with spawned CLI tests — next step: add spawned cases 1-10 to lib/review/cli.test.cjs and see them fail with `Unknown command: review`
