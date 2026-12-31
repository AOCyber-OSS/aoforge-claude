---
objective: 100-heavy-jobs-follow-live-load
job: "03"
subsystem: resources
tags: [node, resources, docker]
requires:
  - objective: 100-02
    provides: "requested_kind and promoted in slot meta"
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

# Objective 100 TRD 03: Containers are charged to the job that started them Summary

## Progress
- [x] Task 1: Fixtures; docker found after ENOENT; the reading charges fresh container samples once — b6f597ec
- [x] Task 2: The runner's container sampler and the job's measured size — f4b4c745
- [x] Task 3: Running jobs count their containers in the check; `resources slots` shows them — (this commit)
