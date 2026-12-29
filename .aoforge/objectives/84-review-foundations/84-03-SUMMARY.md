---
objective: 84-review-foundations
job: "03"
subsystem: review-foundations
tags: [json-schema, stack-packs, status-rank, review]
requires: []
provides: ["impact-result and standup-result schemas with validateResult(kind, value)", "optional evidence, fingerprint and confidence keys on a verify finding", "skipped ranks above fail and an unknown status merges as error, so neither merges as pass"]
affects: [85-model-gateway, 86-review-markers, 87-evidence-gating, 89-standup, 90-impact, 84-09-docs]
tech-stack:
  added: []
  patterns: ["pack-to-core contract documents validated by json-schema-lite, one schema file per result kind", "schema subset guard: a test walks each schema and rejects any keyword json-schema-lite ignores"]
key-files:
  created:
    - plugins/aoforge/aoforge/schemas/impact-result.schema.json
    - plugins/aoforge/aoforge/schemas/standup-result.schema.json
    - plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs
    - plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/review-results.cjs
  modified:
    - plugins/aoforge/aoforge/schemas/verify-result.schema.json
    - plugins/aoforge/aoforge/bin/lib/stack-packs-cli.cjs
key-decisions:
  - "STATUS_RANK is error 4 > missing 3 > skipped 2 > fail 1 > pass 0: skipped sits with missing (both mean not checked) and above fail, so a check that could not run outranks a finding"
  - "mergeStatus counts a status with no own STATUS_RANK entry as error (it used to read as pass); the own-property test also refuses inherited names such as toString"
  - "verify-result's top-level status enum is unchanged (contract 1): skipped is a step status there and a review-target status in the impact and standup schemas"
  - "A dependent's via label is a lowercase token pattern, not a closed enum, because engines differ; name-match is the reserved label for recall-only matches"
requirements-completed: [FND-05]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 21min
completed: 2026-12-22
tokens_input: 5937046
tokens_output: 37922
tokens_cache_read: 5821167
tokens_cache_write: 115769
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 03: Result schemas and status rank Summary

**Impact and standup result schemas, evidence/fingerprint/confidence on findings, and a status rank where skipped, missing and unknown statuses can never merge as pass.**

## Performance
- Duration: 21 min (full suite run ~12 of them)
- Started: 2026-12-22T18:08:52Z
- Completed: 2026-12-22
- Tasks: 2 of 2
- Files: 5 created, 2 modified

## Progress
- [x] Task 1: builders, impact/standup schemas, finding keys and validateResult — 3cfba8da
- [x] Task 2: skipped and unknown statuses never merge as pass — 71bcdb98

## Accomplishments
- `schemas/impact-result.schema.json` and `schemas/standup-result.schema.json` exist, use only keywords json-schema-lite enforces, and name no stack.
- A verify finding may carry `evidence`, `fingerprint` and `confidence`; a v1 finding still validates and verify's top-level status enum is untouched.
- `lib/review/result-schemas.cjs` exports `validateResult(kind, value)`, `schemaFor(kind)` (cached, deep-frozen) and `RESULT_KINDS`; it requires only Node built-ins and `../json-schema-lite.cjs`.
- `STATUS_RANK` gained `skipped`; `mergeStatus` treats an unknown status as `error`. Merging `pass` with any other status declared by any of the three schemas yields that status.

### Final field lists (for 84-09's docs)

**impact-result** (required: `status`; no root `additionalProperties: false`)
- `status` enum `pass|fail|missing|error|skipped`; `engine` string (`core-fallback` is the core tree-sitter fallback); `summary`, `reason`, `install_hint` strings; `truncated` boolean
- `widen[]` `{ reason (required), path }`: non-empty means run the full suite
- `symbols[]` `{ file, name (required), kind, start_line (integer >= 1), end_line (integer >= 1) }`
- `dependents[]` `{ file, of, via (required), symbol }`; `via` matches `^[a-z][a-z0-9-]*$`, `name-match` is the reserved recall-only label
- `tests[]` `{ id (required), file, reason }`
- `surfaces[]` `{ id, kind (required), target, file }`; `target` is a pack ui target id

**standup-result** (required: `status`)
- `status` (same enum); `phase` enum `toolchain|install|setup|services|run|ready|seed|test|teardown`; `handle` opaque string passed back for teardown; `summary`, `reason`, `install_hint`; `duration_ms` integer >= 0
- `endpoints[]` `{ name, url (required), port (integer >= 1) }`
- `readiness[]` `{ kind, status (required), target, duration_ms }`; `kind` enum `service|tcp|http|log`, `status` enum `pass|fail|skipped`
- `artifacts[]` `{ path (required), kind }` (verify-result's shape)

**verify-result finding, new optional keys**
- `evidence[]` `{ kind (required, enum test|flow|check|agreement), artifact, detail }`; `fingerprint` string, `minLength 1`, stable id (file, symbol or hunk anchor, rule class, normalised claim; never a line number), computed by the review code; `confidence` number, `minimum 0`, 0..1 by convention (the upper bound is the consumer's check, the subset has no `maximum`)

### Status rank (worst first)
`error 4 > missing 3 > skipped 2 > fail 1 > pass 0`. Only `pass` ranks 0. An unknown status merges as `error`. `stack verify` still exits 0 pass, 1 fail, 2 for everything else (so also `skipped`). Pack verify output stays contract 1 (`pass|fail|missing|error`, steps may be `skipped`): the "error > missing > fail > pass" wording in `docs/AOF-TOOLS-REFERENCE.md`, `help.cjs` and verify-result's description stays true for verify and is left for 84-09 to extend with the review-target order.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: builders, schemas, finding keys, validateResult | `node --test plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs` | 0 (30 pass) | PASS |
| 2: skipped and unknown statuses never merge as pass | `node --test plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs` | 0 (74 pass) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 46c378ae | test |
| 1 GREEN | 3cfba8da | feat |
| 2 RED | 54e6b631 | test |
| 2 GREEN | 71bcdb98 | fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test .../review/result-schemas.test.cjs .../stack-packs.test.cjs .../stack-neutrality.repo.test.cjs` | 0 | PASS |
| test (full) | `npm test` | 1 | 14 failures, none in files this TRD touches (see Issues Encountered) |
| neutrality | `rg -n -i 'flutter\|\bdart\b\|maestro\|playwright\|pubspec'` over the two new schemas | no match | PASS |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test .../review/result-schemas.test.cjs` | 1 (module `./result-schemas.cjs` not found) | FAIL (correct) |
| GREEN (task 1) | same | 0 | PASS (correct) |
| RED (task 2) | `node --test --test-name-pattern="status rank" .../result-schemas.test.cjs` | 1 (`skipped` has no rank; `pass` merged with `skipped` and with `bogus` read as pass) | FAIL (correct) |
| GREEN (task 2) | `node --test .../result-schemas.test.cjs .../stack-packs.test.cjs` | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (impact and standup validate with failing paths reported; finding keys optional and v1-compatible; every status has a rank and only pass ranks 0; unknown merges as error; new schemas use only supported keywords, enforced by the subset test)
- Gate failures: none in scope. `stack-packs.test.cjs`'s `mergeStatus orders error > missing > fail > pass` stayed green and unedited.

## Files Created/Modified
- Created: `schemas/impact-result.schema.json`, `schemas/standup-result.schema.json`, `bin/lib/review/result-schemas.cjs`, `bin/lib/review/result-schemas.test.cjs` (28 tests), `bin/lib/__fixtures__/review-results.cjs` (builders `finding`, `verifyResult`, `impactResult`, `standupResult`)
- Modified: `schemas/verify-result.schema.json` (finding `evidence`, `fingerprint`, `confidence`; description), `bin/lib/stack-packs-cli.cjs` (`STATUS_RANK`, `mergeStatus`, a `verifyPacksCli` comment)

## Decisions Made
See `key-decisions` in the frontmatter. No caller reads `STATUS_RANK` numerically (grep over `plugins/`): `mergeStatus` is its only consumer, so renumbering needed no caller change.

## Deviations from Plan

### Auto-fixed Issues

None - TRD executed as written, with these small differences:
- **Issue paths in the tests.** The test list names `symbols.0`; json-schema-lite writes array indexes as `symbols[0]` and keys under it as `symbols[0].file`. The tests assert the real paths.
- **Extra builder and tests.** Added a `verifyResult(over)` builder (a finding must sit in a document to be validated) and tests beyond the 16 listed: all nine standup phases, all four evidence kinds, `skipped` refused as verify's top-level status, a `format: date-time` guard, a stack-name check on the two new schemas, header-key checks, `schemaFor` caching, and an inherited-name case (`toString`) for `mergeStatus`.

## Issues Encountered
Full `npm test` (15009 tests: 14894 pass, 14 fail, 101 skipped) had 14 failures, none in a file this TRD touches. The only code that uses the touched modules is `stack-packs.test.cjs` (green) and the new test.
- `aoforge-watch.test.cjs` (7 failures, daemon never writes its pid file), `handoff-e2e` (6), `watcher-shell` W-3 fish end-to-end (1, 600 s timeout): daemon and shell tests. The watcher file passes 35/35 in the main checkout at the same base and fails here in the provisioned worktree, so it is a worktree environment effect, not this change.
- `stack-drafter-fleet.test.cjs` trades case (1): fails identically in the main checkout at the base (reads real fleet repos on this machine).
- `roadmap-reconcile.test.cjs` E2E1: reported the unticked 84-03 ROADMAP checkbox the moment this TRD's SUMMARY existed; cleared by the final state update (roadmap progress), same shape as the TRD 39-03 note.

## User Setup Required
None.

## Next Objective Readiness
84-04 onward can import `validateResult` and `schemaFor` from `lib/review/result-schemas.cjs` and `STATUS_RANK` / `mergeStatus` from `stack-packs-cli.cjs`. Open for later TRDs: `stack-pack.schema.json` does not yet declare the `impact` and `standup` hooks (the new schema descriptions point at "contract 2"), and the confidence upper bound (<= 1) must be enforced by whatever consumes findings. 84-09's docs should add the `error > missing > skipped > fail > pass` order beside the verify wording.

## Self-Check: PASSED
All seven files exist (`schemas/impact-result.schema.json`, `schemas/standup-result.schema.json`, `schemas/verify-result.schema.json`, `bin/lib/stack-packs-cli.cjs`, `bin/lib/review/result-schemas.cjs`, `bin/lib/review/result-schemas.test.cjs`, `bin/lib/__fixtures__/review-results.cjs`) and commits 46c378ae, 3cfba8da, 54e6b631 and 71bcdb98 are in the log.
