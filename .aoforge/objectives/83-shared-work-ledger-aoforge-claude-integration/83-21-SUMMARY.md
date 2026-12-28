---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "21"
subsystem: work-ledger
tags: [node, work-ledger, waits, cli]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-20 appendOps, linkArtifacts, KIND_PREFIX; 83-19 name file, humanHandle, slug; 83-07 wait and resolve verbs"
provides: []
affects: [83-22, 83-23, 83-24, 83-26]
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

# Objective 83 TRD 21: Explicit waits with artifacts, and ledger name Summary

## Progress
- [x] Task 1: Explicit waits with artifacts and their journal ops (rows 1-7) — (this commit)
- [ ] Task 2: ledger name (rows 8-10) — next step: append the staged rows 8-10 (stage/name-rows.txt) to work-ledger-cli.explicit.test.cjs, run them red, then copy the staged CLI, help, FLAG_SPEC, PROBES and client (NO_IDENTITY export) back in
