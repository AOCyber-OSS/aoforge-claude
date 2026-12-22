---
objective: 84-review-foundations
job: "04"
subsystem: review-config
tags: [config, validation, review, secrets]
requires: []
provides: ["review.* config section (DEFAULTS, validateReviewSection, readReviewConfig, endpointEnv)", "validate health Check 24 (W070)"]
affects: [85-gateway, 86-required, 87-ignore-targets, 88-escalation]
tech-stack:
  added: []
  patterns: ["DEFAULTS deep-frozen and held equal to the template section", "secret rule applied first, value never echoed"]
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

# Objective 84 TRD 04: review.* configuration Summary

**In progress**

## Progress
- [x] Task 1: lib/review/config.cjs and the template section — (this commit)
- [ ] Task 2: validate health Check 24 (W070 review-config) — next step: write validate-review-config.test.cjs cases 14-15 (RED), then add Check 24 after Check 23 in validate.cjs
