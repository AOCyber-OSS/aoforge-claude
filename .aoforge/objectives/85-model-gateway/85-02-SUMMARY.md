---
objective: 85-model-gateway
job: "02"
subsystem: review
tags: [model-gateway, json-schema, flat-schemas, lint]
requires: []
provides: ["lintFlatSchema and the request helpers that refuse a non-flat schema", "schemas/model/ with the refuter verdict"]
affects: [87-reviewer, 91-refuter]
tech-stack:
  added: []
  patterns: ["lint-before-request: a helper lints a JSON copy of the schema and sends that copy"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/flat-schemas.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs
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

# Objective 85 TRD 02: Flat response schemas and their lint Summary

**In progress.**

## Progress
- [x] Task 1: Fixture builders and gateway-schema.cjs — (this commit)
- [ ] Task 2: schemas/model/ with the refuter verdict, loader and the repo lint — next step: add test cases 9-13 to gateway-schema.test.cjs and create model-schemas.repo.test.cjs, then commit them red
