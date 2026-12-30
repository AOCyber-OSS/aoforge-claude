---
objective: 98-agent-backpressure
job: "04"
subsystem: resources
tags: [node, resources, backpressure, docs]
requires:
  - objective: 98-03
    provides: "capacity.json agents_total = running + room, inputs.backpressure"
provides: []
affects: [resources-cli, doctor-40, docs]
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

# Objective 98 TRD 04: resources limits explains the signals; the docs describe backpressure Summary

## Progress
- [x] Task 1: resources limits says whether a new agent is admitted now; doctor 40 names backpressure — c3cf5ee5
- [x] Task 2: RESOURCES.md, the references, the user guide, README, help and CHANGELOG — (this commit)
- [ ] Task 3: Site pages, CLAUDE.md and the full suite — next step: measure CLAUDE.md, make the two exact hook-line replacements, then the site agents row, gates.md cell and environment.md line 23
