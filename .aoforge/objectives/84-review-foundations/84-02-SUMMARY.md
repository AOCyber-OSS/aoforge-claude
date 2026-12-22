---
objective: 84-review-foundations
job: "02"
subsystem: stack-packs
tags: [stack-packs, contract, schema]
requires: []
provides: ["pack contract 2 in core (impact, standup, ui.targets|replay|explore)", "old/new pack contract compatibility matrix"]
affects: [85-review-engine, 89-impact, 90-ui-review, 91-standup]
tech-stack:
  added: []
  patterns: ["frozen released-core fixture for compat tests"]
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

# Objective 84 TRD 02: Pack contract 2 Summary

**In progress.**

## Progress
- [x] Task 1: fixture builders, the contract-1 core fixture and the failing compat tests — (this commit)
- [ ] Task 2: schema and validateManifest for contract 2 — next step: edit stack-pack.schema.json (contract enum [1,2], $defs.hook, impact, standup, ui.targets|replay|explore) then stack-packs.cjs CONTRACT_VERSIONS and CONTRACT_2_KEYS
