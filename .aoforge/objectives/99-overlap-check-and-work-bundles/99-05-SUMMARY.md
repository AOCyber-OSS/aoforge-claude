---
objective: 99-overlap-check-and-work-bundles
job: "05"
subsystem: overlap
tags: [node, overlap, scoring]
requires: []
provides: []
affects: [overlap]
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

# Objective 99 TRD 05: Units, scoring and bundles Summary

## Progress
- [x] Task 1: Unit fixtures (sources in the shapes of 99-02 to 99-04) — (this commit)
- [ ] Task 2: assemble.cjs, units of work and claim matching (test list 1-9) — next step: footprint.cjs intentFootprint is committed (shared with 99-08, checker warning 8). Move /private/tmp/overlap-check-resume-99-05/assemble.test.cjs (RED captured, not committed) and assemble.cjs (an untested draft) into plugins/aoforge/aoforge/bin/lib/overlap/, run `heavy --light node --test` on assemble.test.cjs, then commit test(99-05), then feat(99-05). If /private/tmp was cleared, rewrite both from test list 1-9.
- [ ] Task 3: score.cjs and bundle.cjs (test list 10-19)
