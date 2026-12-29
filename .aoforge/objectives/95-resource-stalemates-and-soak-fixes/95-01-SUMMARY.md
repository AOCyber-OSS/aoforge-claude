---
objective: 95-resource-stalemates-and-soak-fixes
job: "01"
subsystem: resources
tags: [node, limiter]
requires:
  - objective: 93
    provides: "slot dirs, probe seams, resource fixtures and shims"
provides: []
affects: [95-02, 95-03]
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
completed: 2026-12-29
---

# Objective 95 TRD 01: The stuck-holder model Summary

## Progress
- [x] Task 1: Fixture builders for process trees, CPU times, lsof, Claude session files and /private/tmp homes — (this commit)
- [ ] Task 2: Tree CPU sampling, the progress store and the CPU window — next step: create lib/resources/stuck.cjs with parseCpuTime/parseElapsed/parsePsCpu/treeOf/observe, add stuck_minutes and progress paths in paths.cjs, claude_pid/child_pid/progress in slot-dirs listHolders, export execFailure from probe.cjs
- [ ] Task 3: Output idle time and session attribution
