---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "06"
subsystem: resources
tags: [node, hooks, agents, tdd]
requires:
  - objective: 93-04
    provides: "readCapacity agents_per_session"
provides: []
affects: [93-09]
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

# Objective 93 TRD 06: Agents per session Summary

## Progress
- [x] Task 1: agents.cjs registry — 6699d65a
- [x] Task 2: gate-agents.js and track-agents.js — c9d1d0c7
- [x] Task 3: Register the hooks and document them — (this commit)
