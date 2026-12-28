---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "15"
subsystem: work-ledger
tags: [node, work-ledger, install, release]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-02 installDir, discoverBinary, the contract rule, installHint and signInHint; 83-03/83-11 VERBS and cmdLedgerRoute"
provides: []
affects: [83-04, 83-10]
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

# Objective 83 TRD 15: Install the core release binaries, and whoami Summary

## Progress
- [x] Task 1: Precondition, then the install and whoami fixtures (rows F1-F4) — c9f65ab4
- [x] Task 2: work-ledger-install.cjs (rows U1-U3, then I1-I11 driven through installRelease) — (this commit)
- [ ] Task 3: The install and whoami verbs, registrations and the gated e2e (rows I1-I12 spawned, W1-W2, E1) — next step: write work-ledger-cli.install.test.cjs (spawned aof-tools ledger install/whoami against the fake gh and fake ledger) and run it RED
