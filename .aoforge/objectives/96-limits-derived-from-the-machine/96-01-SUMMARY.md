---
objective: 96-limits-derived-from-the-machine
job: "01"
subsystem: resources
tags: [node, resources, capacity]
requires:
  - objective: 95
    provides: "the 95-06 memory rule (warn counts with swap growing or free memory low)"
provides: ["heavy slots bounded by the CPU count with max_heavy_slots an opt-in ceiling", "light slots from the budget left after the heavy slots"]
affects: [resources, capacity]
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

# Objective 96 TRD 01: Heavy and light slots from the machine Summary

## Progress
- [x] Task 1: Fixture readings for machines of several sizes — 562162bf
- [x] Task 2: Heavy slots bounded by the CPU count; max_heavy_slots an opt-in ceiling — (this commit)
- [ ] Task 3: Light slots from the budget left after the heavy slots — next step: write test-list cases 8-13 in capacity.test.cjs one at a time, then the left/held_back light arithmetic in capacity.cjs deriveLimits, then resources-cli.test.cjs case 15's light line
