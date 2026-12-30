---
objective: 96-limits-derived-from-the-machine
job: "04"
subsystem: resources
tags: [node, resources, agents, capacity, hooks]
requires:
  - objective: 96-03
    provides: "reading.agents, machineCount, the gate's machine rule on rc.limits.agents_total"
provides: ["agents_total derived from the free budget after running jobs and the per-agent cost", "agents_per_session as each session's share", "max_agents_per_session as an opt-in ceiling"]
affects: [resources, gate-agents, capacity]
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

# Objective 96 TRD 04: The machine's agent budget, derived by the capacity check Summary

## Progress
- [x] Task 1: Fixtures: the new capacity file shape and a tight machine — (this commit)
- [ ] Task 2: agents_total, the share and the state label in deriveLimits and runCheck — next step: add capacity.test.cjs 96-04 case 1 (the 12-28 two-holder reading's agents_total 0 reason), run it RED, then the agent arithmetic in deriveLimits; cases 2-10 and 4b in turn, then the named changes
- [ ] Task 3: The configured ceiling and the end-to-end machine refusal
