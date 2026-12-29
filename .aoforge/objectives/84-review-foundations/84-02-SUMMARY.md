---
objective: 84-review-foundations
job: "02"
subsystem: stack-packs
tags: [stack-packs, contract, schema, compatibility]
requires: []
provides:
  - "pack contract 2 in core: CONTRACT_VERSIONS [1, 2], manifest keys impact, standup, ui.targets, ui.replay, ui.explore"
  - "old/new pack contract compatibility matrix, with the released 3.1.1 core as a frozen fixture"
affects: [85-review-engine, 89-impact, 90-ui-review, 91-standup]
tech-stack:
  added: []
  patterns: ["frozen released-core fixture (byte-checked against the release tag) for compatibility tests", "hand-written manifest factory functions"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/pack-manifests.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/contract-1-core.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/stack-pack.contract-1.schema.json
  modified:
    - plugins/aoforge/aoforge/schemas/stack-pack.schema.json
    - plugins/aoforge/aoforge/bin/lib/stack-packs.cjs
    - plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs
key-decisions:
  - "An unsupported contract returns that one issue before the schema runs: the schema is this core's, and its complaints about keys a newer contract introduced would be noise"
  - "A contract-1 pack declaring a contract-2 key is refused by a rule in validateManifest (CONTRACT_2_KEYS), not by two schemas: the schema accepts the keys for contract 2 and the contract check gates them"
  - "The released contract-1 core is a verbatim function over a byte copy of the 3.1.1 schema, and test 9 compares that copy with the tag, so the old-core side of the matrix measures what 3.1.1 really does"
requirements-completed: [FND-04]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 22min
completed: 2026-12-22
tokens_input: 5926851
tokens_output: 43949
tokens_cache_read: 5805833
tokens_cache_write: 120912
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 02: Pack contract 2 Summary

**Core now supports stack pack contracts 1 and 2: the manifest schema and `validateManifest` accept `impact`, `standup` and `ui.targets|replay|explore` for contract 2, refuse them on contract 1, and a frozen copy of the 3.1.1 core proves the old core refuses a contract-2 pack while contract-1 packs keep loading everywhere.**

## Performance
- Duration: 22min (started 2026-12-22T18:08Z, finished 18:31Z; the full suite took 17min of it, with sibling suites running)
- Tasks: 2 of 2
- Files: 4 created, 3 modified, all under `plugins/aoforge/aoforge/`; nothing under `plugins/aoforge-stack-*/` changed

## Progress
- [x] Task 1: fixture builders, the contract-1 core fixture and the failing compat tests — f770f079
- [x] Task 2: schema and validateManifest for contract 2 — 5816a0fc

## Accomplishments
- `stack-pack.schema.json`: `contract` is `enum [1, 2]`; new `$defs.hook` (`command` argv, `result_schema` const 1, `timeout_s` integer >= 1, no other key); root `impact` and `standup` reference it; `ui` gains `targets`, `replay` and `explore`. The invocation conventions live in the schema `description` text only: no core code runs these hooks in this objective.
- `stack-packs.cjs`: `CONTRACT_VERSIONS` is `[1, 2]`; `CONTRACT_2_KEYS` is exported; `validateManifest` returns a single issue for an unsupported contract and one issue per declared contract-2 key on a contract-1 manifest.
- `stack-pack-contract.test.cjs`: 30 tests across new core, released core and discovery. `stack-packs.test.cjs` soft-dependency test 8 now mirrors `contract: 3` as "a contract core does not support".
- Both shipped packs (`aoforge-stack-flutter`, `aoforge-stack-web`) validate unchanged on contract 1, on the new core and on the frozen 3.1.1 core.

## Final hook shapes, for 84-09's reference docs

Manifest keys (contract 2 only; `${PACK_ROOT}` in an argv entry is replaced by core with the pack's mirror directory, so write `${PACK_ROOT}/bin/...`, never a bare relative path):

| Key | Shape | Core runs it as |
|---|---|---|
| `impact` | `{ command: argv (required), result_schema?: 1, timeout_s?: integer >= 1 }` | `command` in the project root; reads one impact-result document (84-03) from stdout |
| `standup` | same hook shape | `command` with `AOFORGE_REVIEW_ACTION=up`, reads a standup-result (its `handle`) from stdout; later the same command with `AOFORGE_REVIEW_ACTION=down` and `AOFORGE_REVIEW_HANDLE=<handle>` |
| `ui.targets` | array of `{ id: ^[a-z][a-z0-9-]*$, runner: string or array of strings (each non-empty), driver: non-empty string, platform?: non-empty string }`, no other key | the `plan` job copies `runner` verbatim into the CI matrix, so the caller template never names a stack or an OS |
| `ui.replay` | argv | once per target, with `AOFORGE_REVIEW_TARGET=<id>`; reads a verify-result document (findings and artifacts) |
| `ui.explore` | argv | as replay; its output is advisory and never fails a review by itself |

Environment variables core sets for these hooks (a pack ignores any it does not know):

| Variable | Set for | Value |
|---|---|---|
| `AOFORGE_REVIEW_BASE` | impact | commit SHA of the review base |
| `AOFORGE_REVIEW_HEAD` | impact | commit SHA of the review head |
| `AOFORGE_REVIEW_CHANGED` | impact | path of a file listing the changed paths, one per line |
| `AOFORGE_REVIEW_ACTION` | standup | `up` or `down` |
| `AOFORGE_REVIEW_HANDLE` | standup (`down`) | the `handle` the `up` call returned |
| `AOFORGE_REVIEW_TARGET` | ui.replay, ui.explore | the target id |

An engine a pack drives that is not installed reports `missing`, never `pass`. Standup ports come from the operating system, never fixed.

Issue strings (exact):
- `<key> requires contract 2 (this pack declares contract 1)` where `<key>` is one of `impact`, `standup`, `ui.targets`, `ui.replay`, `ui.explore`
- `contract N is not supported (core supports 1, 2); update AOForge core, or use a pack release for a supported contract` (a single issue, no schema noise)
- the released 3.1.1 core says `contract 2 is not supported (core supports 1)` for a contract-2 pack

Release order: core ships contract 2 first; a pack that moves to contract 2 names the minimum core in its release notes and its plugin.json `aoforge` range. Nothing in this TRD changes a pack.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures and failing compat tests | `node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs` (RED run) | 1 | PASS (expected failure set) |
| 2: schema and validateManifest | `node --test stack-pack-contract.test.cjs stack-packs.test.cjs stack-neutrality.repo.test.cjs json-schema-lite.test.cjs` | 0 | PASS (106 tests) |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | f770f079 | test (RED) |
| 2 | 5816a0fc | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs` | 0 | PASS |
| neutrality + schema lite | `node --test plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/json-schema-lite.test.cjs` | 0 | PASS |
| full suite | `npm test` | 1 | 15011 tests, 14897 pass, 13 fail, 101 skipped: none owned by this TRD (see below) |

Full-suite failures (13), none caused by this TRD's changes:
- 11 environmental: this fresh worktree has no `node_modules`, so `node-pty` is missing and the daemon cannot spawn its shell (`failed to spawn shell: node-pty not installed` in the watch log). Five in `aoforge-watch.test.cjs` (daemon start, already-running, pid-file location, stale pid, single-project back-compat), five in `handoff-e2e.test.cjs`, and `watcher-shell.test.cjs` W-3 (fish shell, 600s timeout). The daemon starts and stays up when run from the main checkout at the same base commit, and exits 3 from this worktree with the `node-pty` error. None of these files or the code they exercise changed.
- 1 pre-existing at the base commit: `stack-drafter-fleet.test.cjs` "trades" (`committed npx vitest --run vs draft npm test`). Reproduced in the main checkout at WAVE_BASE.
- 1 caused by the checkpoint itself, cleared by `trd finalize`: `roadmap-reconcile.test.cjs` E2E1 reported one drift item, the `84-02` TRD line unticked in ROADMAP.md while its SUMMARY exists. Re-run after finalize, below.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs` | 1 | FAIL (correct): 23 of 30 failed |
| GREEN | `node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs` | 0 | PASS (correct): 30 of 30 |

RED failing set: new-core cases 3, 3b, 4 (all five keys), 4b, 5, 5b, 6 (all twelve shape cases) and discovery case 10. Passing on the unchanged core, because they pin today's behaviour: 1, 2, 4c, 7, 8, 8b and 9. This is the set the TRD predicted (3, 4, 5, 6, 10 fail; 1, 2, 7, 8 pass). 3b, 4b, 4c, 5b and 8b are additions to the TRD's list.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (contract list [1, 2]; contract-2 manifest valid and discovered enabled; one issue per contract-2 key on contract 1; maximal contract-1 and both shipped packs valid; 3.1.1 core refuses contract 2 and accepts contract 1; contract 3 gets one issue only)
- `node -e "console.log(require('./plugins/aoforge/aoforge/bin/lib/stack-packs.cjs').CONTRACT_VERSIONS)"` prints `[ 1, 2 ]`
- Gate failures: None
- `git diff --stat` shows no change under `plugins/aoforge-stack-*/`

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs`, `plugins/aoforge/aoforge/bin/lib/__fixtures__/pack-manifests.cjs`, `plugins/aoforge/aoforge/bin/lib/__fixtures__/contract-1-core.cjs`, `plugins/aoforge/aoforge/bin/lib/__fixtures__/stack-pack.contract-1.schema.json`
- Modified: `plugins/aoforge/aoforge/schemas/stack-pack.schema.json`, `plugins/aoforge/aoforge/bin/lib/stack-packs.cjs`, `plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs`

## Decisions Made

- An unsupported contract returns one issue before the schema runs, with a remedy ("update AOForge core, or use a pack release for a supported contract").
- The contract-2 key rule is a code rule over `CONTRACT_2_KEYS` (own-property walk, `ui.<key>` only when `ui` is a plain object), applied only when `contract === 1`; the schema itself accepts the keys, which keeps one schema and one source of truth for the key shapes.
- `$ref` beside `description` is used for `impact` and `standup` (json-schema-lite derefs the node and ignores the sibling description, as the existing `cli` key already relies on); the inline-hook recovery path was not needed.
- The old-core fixture is a verbatim copy plus a byte-checked schema copy rather than a reconstruction, so the compat matrix does not rest on reasoning about 3.1.1.

## Deviations from Plan

None - TRD executed exactly as written. Five tests (3b, 4b, 4c, 5b, 8b) were added beyond the TRD's list of ten cases; they cover the exported constants, the all-five-keys case, a contract-1 ui with only old keys, a contract-3 pack declaring contract-2 keys, and the shipped packs on the frozen core.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

84-03 (result schemas) can reference `schemas/impact-result.schema.json` and the standup-result and verify-result documents named in the descriptions. 84-08 (CI pack loading) and 84-09 (docs) can quote the hook shapes and variables above. Objectives 89-91 implement the core side of each hook without another contract change. No pack declares contract 2 yet; each moves when it gives a hook, naming the minimum core.

## Self-Check: PASSED

- Created and modified files all exist (the four created files, the schema, `stack-packs.cjs`, `stack-packs.test.cjs`).
- Commits f770f079 and 5816a0fc exist; the working tree was clean after Task 2.
- No change under `plugins/aoforge-stack-*/`; no home path, email or private host in the committed diff.
