---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "20"
subsystem: work-ledger
tags: [node, work-ledger, waits, attention]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-19 name file, humanHandle, gitFacts and payload fixtures; 83-07 wait fixtures; 83-02 client run"
provides: []
affects: [83-21, 83-22, 83-23, 83-26, 83-28]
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
completed: 2026-12-28
---

# Objective 83 TRD 20: Waits on you, the core Summary

## Progress
- [x] Task 1: Attention fixtures (A1) — 59d11619
- [x] Task 2: classify, journal, fold, plan, artifacts (rows 1-8) — (this commit)
- [ ] Task 3: recordWait, the worker and its lock (rows 9-17) — next step: copy the staged work-ledger-attention-worker.test.cjs into bin/lib, run rows 9-17 red, then add recordWait, linkArtifacts, graceMs, the lock, runWorker and startWorker to work-ledger-attention.cjs
