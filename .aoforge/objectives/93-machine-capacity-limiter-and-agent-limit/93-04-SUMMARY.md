---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "04"
subsystem: resources
tags: [node, capacity, history, cli, tdd]
requires:
  - objective: 93-02
    provides: "readLight/readFull, resourcePaths, resourceConfig"
provides: []
affects: [93-05, 93-06, 93-08, 93-09]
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

# Objective 93 TRD 04: Capacity limits and history Summary

## Progress
- [x] Task 1: history.cjs and deriveLimits — 209a1abf
- [x] Task 2: runCheck, readCapacity and overrides — (this commit)
- [ ] Task 3: `aof-tools resources check|limits` CLI
