---
objective: 96-limits-derived-from-the-machine
job: "03"
subsystem: resources
tags: [node, resources, agents, hooks, locking]
requires:
  - objective: 96-02
    provides: "registry claude_pid, agentRegistry/writeAgentRegistry fixtures, stuck.readClaudeSession"
provides: ["machine-wide agent admission across every live session's registry", "an owned lock with pid and token"]
affects: [resources, gate-agents]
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

# Objective 96 TRD 03: The agent gate admits against the machine, not the session Summary

## Progress
- [x] Task 1: Fixtures: several sessions' registries, lock files, a lock race — 137a8719
- [x] Task 2: An owned lock: pid and token, safe takeover, release by token — bfc8c10e
- [x] Task 3: machineCount across every session, read only, and the reading's agent count — cc6946f3
- [x] Task 4: Machine-wide admit, the gate's refusals and the lock-busy path — (this commit)
