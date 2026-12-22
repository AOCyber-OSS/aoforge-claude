---
objective: 84-review-foundations
trd: "05"
subsystem: review
tags: [tree-sitter, wasm, vendoring, integrity]
requires: []
provides: []
affects: [84-06, 84-07, 84-09, 87, 90]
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

# Objective 84 TRD 05: Vendored web-tree-sitter runtime and official grammars Summary

## Progress
- [x] Task 1: vendor integrity rules (lib/review/vendor.cjs) — 16dd1161
- [x] Task 2: the re-vendoring script, then vendor the runtime and official grammars — (this commit)
- [ ] Task 3: the loader (lib/review/tree-sitter.cjs) — next step: write tree-sitter.test.cjs cases 12-16 with SAMPLES for go, javascript, python, typescript, tsx; run red; commit
