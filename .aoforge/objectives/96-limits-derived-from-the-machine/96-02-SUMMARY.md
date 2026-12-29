---
objective: 96-limits-derived-from-the-machine
job: "02"
subsystem: resources
tags: [node, resources, agents, hooks]
requires:
  - objective: 96-01
    provides: "RESOURCE_DEFAULTS.default_agent_mem_gib 1"
provides: ["per-agent cost samples at SubagentStart and SubagentStop", "the agents history stream and its p90 cost"]
affects: [resources, track-agents]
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

# Objective 96 TRD 02: The per-agent cost, measured from the session's own memory Summary

## Progress
- [x] Task 1: Fixture builders: Claude process trees, sample lines, registries — 9b83d092
- [x] Task 2: agent-cost.cjs and the agents history stream — (this commit)
- [ ] Task 3: The registry's base and the tracker's samples — next step: write agents.test.cjs case 9 (rss_base on the first agent), run it RED, then claudePid/sample in agents.cjs onStart; cases 10-14 in turn, track-agents.js sampling at case 11
