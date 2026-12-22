---
objective: 84-review-foundations
job: "06"
subsystem: review
tags: [tree-sitter, wasm, vendoring, dart, stack-neutrality]
requires:
  - objective: 84-review-foundations
    provides: "84-05: the vendored runtime, official grammars, VENDOR.json shape, verifyVendor and the vendoring script"
provides: ["a self-built Dart grammar WASM vendored with provenance", "a git-build source kind in the vendoring script", "a mechanical path rule in the stack-neutrality guard"]
affects: [84-07, 84-09, 87, 90]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified: []
key-decisions: []
requirements-completed: [FND-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: pending
completed: 2026-12-22
---

# Objective 84 TRD 06: Self-built Dart grammar WASM and neutral vendored paths Summary

**In progress (checkpoint, not complete).**

## Progress
- [x] Task 1: build and vendor the Dart grammar through the script — b2dacfcb
- [x] Task 2: the neutrality path rule and the vendored-data ALLOW entries — (this commit)
