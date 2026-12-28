---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "03"
subsystem: resources
tags: [node, shell-words, classifier, tdd]
requires:
  - objective: 93-01
    provides: "fixtures"
provides: []
affects: [93-05, 93-07]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 2
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-28
---

# Objective 93 TRD 03: Heavy-command classifier Summary

## Progress
- [x] Task 1: Case table and the heavy table on one simple command — (this commit)
- [ ] Task 2: classifyCommand over segments with offsets and notes
- [ ] Task 3: applyRewrites and idempotence
