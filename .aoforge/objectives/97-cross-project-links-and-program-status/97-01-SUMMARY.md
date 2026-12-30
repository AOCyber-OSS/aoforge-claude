---
objective: 97-cross-project-links-and-program-status
job: "01"
subsystem: cli
tags: [node, git, commit, verify]
requires: []
provides: []
affects: []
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

# Objective 97 TRD 01: Refuse files of another checkout; resolve absolute paths Summary

## Progress
- [ ] Task 1: Multi-repository fixture builders and the ownership module — next step: write plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs until repo-ownership.test.cjs passes
- [ ] Task 2: The commit command refuses before it stages
- [ ] Task 3: Absolute paths in the verify verbs
