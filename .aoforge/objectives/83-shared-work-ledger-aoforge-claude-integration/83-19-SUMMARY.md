---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "19"
subsystem: work-ledger
tags: [node, work-ledger, hooks, session-names]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake and payload builders; 83-02 client run/resolveIdentity/stateDir; 83-09 SessionStart branch and deadlines"
provides: []
affects: [83-20, 83-21, 83-22, 83-23, 83-26, 83-30]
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

# Objective 83 TRD 19: Readable session names and the session's person Summary

## Progress
- [x] Task 1: Hook payload and git fixtures (F1-F3) — (this commit)
- [ ] Task 2: The name module, the client's name file and the person (rows 8-13) — next step: write work-ledger-session-name.test.cjs rows 11-13 and work-ledger-client.names.test.cjs rows 8-10, run them red, then build work-ledger-session-name.cjs
- [ ] Task 3: SessionStart writes the name file and asks for a name (rows 1-8)
