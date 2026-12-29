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
- [x] Task 1: Fixture builders for process trees, CPU times, lsof, Claude session files and /private/tmp homes — d512be0d (test), 8db765d7 (feat)
- [x] Task 2: Tree CPU sampling, the progress store and the CPU window — 1b52583b (test), (this commit)
- [ ] Task 3: Output idle time and session attribution — next step: add outputFiles (lsof darwin, /proc fd links linux) and attributeSession to stuck.cjs, wire both into observe, cases 8, 9, 11, 12, 14, 15 in stuck.test.cjs
