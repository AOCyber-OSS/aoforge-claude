---
objective: 97-cross-project-links-and-program-status
job: "02"
subsystem: org-awareness
tags: [node, cli, registry, sibling-scan]
requires: []
provides: ["a per-machine project registry and the projects command", "sibling scanning from the registry, then the configured paths"]
affects: [org-awareness, planning]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: [PRG-03, PRG-07]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-29
---

# Objective 97 TRD 02: A per-machine project registry that sibling scanning uses Summary

## Progress
- [x] Task 1: The registry file — 754195d6
- [x] Task 2: The projects command — 4535968c
- [x] Task 3: Sibling scanning uses the registry, then configured paths, or says it has neither — (this commit)
