---
objective: 96-limits-derived-from-the-machine
job: "06"
subsystem: resources
tags: [node, resources, cli, docs]
requires:
  - objective: 96-05
    provides: "readCapacity({inline: true}) and the inline result object"
provides: ["resources limits explains every limit and the agents now", "the docs describe the machine-derived rule"]
affects: [resources, docs]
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

# Objective 96 TRD 06: resources limits shows the arithmetic; the docs describe the new rule Summary

## Progress
- [x] Task 1: `resources limits` explains every limit — (this commit)
- [ ] Task 2: Docs, site guide, references, CHANGELOG and CLAUDE.md — next step: docs/RESOURCES.md "Limits and how they are derived" from OBJECTIVE.md's rule block, the worked examples from the 96-01 and 96-04 SUMMARYs, then the other five files and the CLAUDE.md count
