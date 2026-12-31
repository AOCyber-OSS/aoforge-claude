---
objective: 100-heavy-jobs-follow-live-load
job: "06"
subsystem: resources
tags: [node, hooks, processes]
requires:
  - objective: 100-05
    provides: "route-results reads the stdin session id"
provides: []
affects: [resources, hooks, doctor]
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
completed: 2026-12-30
---

# Objective 100 TRD 06: Hung helper processes are caught, healed and told to their own session Summary

## Progress
- [x] Task 1: Fixtures, settings and hung.cjs: parse, attribute, the rules, the plans, the stop and the texts — d87fd9e4
- [x] Task 2: The check records, writes the inboxes and stops orphans; route-results heals and tells; the early warning — (this commit)
- [ ] Task 3: `resources` shows it, `resources reap --mine`, doctor check 45 and the docs — next step: write resources-cli cases 20-22 and doctor case 23 (RED), then the overview line, `reap --mine` and doctor-checks/45-hung-helpers.cjs
