---
objective: 84-review-foundations
job: "03"
subsystem: review-foundations
tags: [json-schema, stack-packs, status-rank]
requires: []
provides: ["impact and standup result schemas", "finding evidence/fingerprint/confidence keys", "skipped and unknown statuses never merge as pass"]
affects: [86-review-markers, 87-evidence-gating, 89-standup, 90-impact]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 0min
completed: 2026-12-22
---

# Objective 84 TRD 03: Result schemas and status rank Summary

**Checkpoint, not complete.**

## Progress
- [x] Task 1: builders, impact/standup schemas, finding keys and validateResult — (this commit)
- [ ] Task 2: skipped and unknown statuses never merge as pass — next step: add cases 12-15 to /plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs, then change STATUS_RANK and mergeStatus in stack-packs-cli.cjs
