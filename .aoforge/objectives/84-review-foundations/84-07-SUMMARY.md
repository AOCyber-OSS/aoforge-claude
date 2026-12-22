---
objective: 84-review-foundations
trd: "07"
subsystem: review
tags: [boundary-guard, repo-test, allowlist]
requires:
  - objective: 84-review-foundations
    provides: "84-01 review CLI, 84-03 result schemas, 84-04 config, 84-05 vendor and tree-sitter modules (the scan must pass them)"
provides: []
affects: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: [FND-02]
---

# Objective 84 TRD 07: lib/review boundary guard Summary

**in progress**

## Progress
- [x] Task 1: checkModule, the allowlist and the sensitivity controls — RED 29b99bc9 — (this commit)
- [ ] Task 2: the real scan, table hygiene and coverage — next step: append cases 12-15 (walk() over bin/lib/review plus present REVIEW_SIBLINGS, coverage list, ALLOWED and FORBIDDEN_NAMES hygiene) to boundary.repo.test.cjs and run it against the real tree
