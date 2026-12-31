---
objective: 100-heavy-jobs-follow-live-load
job: "04"
subsystem: resources
tags: [node, resources]
requires:
  - objective: 100-03
    provides: "rss_sample_bytes and containers in holder meta"
provides: []
affects: [resources]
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
completed: 2026-12-31
---

# Objective 100 TRD 04: An early warning before the machine locks up Summary

## Progress
- [x] Task 1: Fixtures, paths and strain.cjs: the rule, episodes, the notice and once-per-session delivery — 28872a48
- [x] Task 2: Heavy waiters and running jobs observe — f78f9f33
- [x] Task 3: `resources` and `resources limits` show the warning, heavy jobs now and light to heavy — (this commit)
