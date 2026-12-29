---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "22"
subsystem: work-ledger
tags: [node, work-ledger, hooks, waits]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-20 classify, appendOps, readState, startWorker; 83-19 name file, humanHandle; 83-21 explicit ops"
provides: []
affects: [83-23, 83-24, 83-27, 83-28]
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
completed: 2026-12-29
---

# Objective 83 TRD 22: The attention hook and its hooks.json entries Summary

## Progress
- [x] Task 1: The hook (rows 1-11) — (this commit)
- [ ] Task 2: Registration and the cost row (rows 12-14) — next step: write plugins/aoforge/hooks/work-ledger-attention.cost.test.js rows 12-14, the coexistence and audit RUNS entries and Interrupt in builtin-status REQUIRED_EVENTS, run them red
