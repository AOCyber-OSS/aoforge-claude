---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "16"
subsystem: hooks
tags: [node, hooks, merge-runbook, work-ledger]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake aoforge-ledger; 83-02 work-ledger-client isConfigured/run and work-ledger-render renderItemLine"
provides: []
affects: [83-08, 83-10, 83-14]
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
completed: 2026-12-22
---

# Objective 83 TRD 16: merge preflight hook Summary

## Progress
- [x] Task 1: Fixtures and the shared merge-command parser (rows F1, P1-P2) — (this commit)
- [ ] Task 2: merge-preflight.js: Stage A and Stage B (rows 1-10) — next step: write row 1 in plugins/aoforge/hooks/merge-preflight.test.js (spawned hook, gh shim first on PATH, the 83-01 fake ledger answering footprint and list), run it RED, then create plugins/aoforge/hooks/merge-preflight.js
- [ ] Task 3: Dispatch through pre-bash, corpus cases, CLAUDE.md (rows 11-13)
