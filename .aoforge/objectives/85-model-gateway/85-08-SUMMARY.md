---
objective: 85-model-gateway
job: "08"
subsystem: review-gateway
tags: [model-gateway, batching, host-lock, swap-proof, usage-report]
requires:
  - objective: 85-model-gateway
    provides: "85-04 planBatches and the host lock, 85-05 usage ledger, 85-06 gateway core (preflight, ask, withHostLock, lastModel, report)"
provides:
  - "review/gateway-batch.cjs runBatch(gateway, calls): a phase of model calls grouped by host and model, each host's groups under one hold of its lock, hosts side by side"
  - "the end-to-end proof of GW-05 and GW-06 over the fake transport: 2 model swaps per host for the multi-model PR (6 and 3 naive), concurrent work on one host serialises, the report states per-role wall time and tokens"
affects: [85-09, 87]
tech-stack:
  added: []
  patterns:
    - "one withHostLock per host around all of its model groups; the gateway's re-entrant lock lets every ask inside reuse it"
    - "the loaded-model hint: planBatches gets loaded = gateway.lastModel(host), so a later phase starts with the model the host already holds"
    - "virtual time in tests: timers fire only once every chain is blocked, so overlapping hosts measure exact per-call wall time"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
key-decisions:
  - "runBatch takes the host lock once per host and keeps it across that host's model groups: releasing it between groups would let another job load a third model in the gap"
  - "the host and model of a call come from gateway.preflight(roles), never from the call: a host or model field on a call is ignored, and only the six ask fields reach gateway.ask"
  - "a call that throws, or a host whose withHostLock throws, is an error of kind internal with a fixed reason and the error's class name: nothing the error said is copied into a result"
  - "every input id gets exactly one result, in input order: a lock that cannot be had skips each of that host's calls with the gateway's reason, and one failed call never stops its group"
requirements-completed: [GW-05, GW-06]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 7min
completed: 2026-12-23
tokens_input: 5794461
tokens_output: 64033
tokens_cache_read: 5631661
tokens_cache_write: 162716
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 08: Batched runs and the two-swap proof Summary

**`runBatch(gateway, calls)` asks a phase of model calls grouped by host and model under one hold of each host's lock, with hosts side by side, and the multi-model fixture PR then makes 2 model swaps on each host (6 and 3 asked one by one) with per-role wall time and token counts in the report.**

## Performance

- Duration: 7 min (started 2026-12-23T04:44Z, completed 04:51Z)
- Tasks: 2 of 2 (4 commits: RED and GREEN for each task)
- Files: 1 created (`gateway-batch-run.test.cjs`, 554 lines, 18 tests), 1 modified (`gateway-batch.cjs`, now 254 lines, with `runBatch` and no `require` at all)

## Progress

- [x] Task 1: runBatch (grouped execution under each host's lock) — 18d13262
- [x] Task 2: The loaded-model hint and the multi-model PR proof (swaps, contention, report) — dd419b6a

## Accomplishments

- **`runBatch` (GW-05).** Validates its input (TypeError before any request), preflights each distinct role once, skips the calls whose role is not ready with the gateway's reason, groups the rest with `planBatches`, and runs one chain per host in parallel. A chain holds the host lock once (`gateway.withHostLock`) and asks its groups in order inside that hold; the gateway's lock is re-entrant per async chain, so each `ask` reuses it and renews it. Another caller waits until the batch is done with the host.
- **The loaded-model hint.** `planBatches(ready, { loaded })` with `loaded[host] = gateway.lastModel(host)`: a second phase on the same gateway (the refuter pass after the reviewer pass, or a re-review) starts with the model the host already holds.
- **The proof (GW-05, GW-06).** Over the real gateway, the fake transport, a fake clock and a fake sleep: what the transport received (the `model` of each chat POST, in order) and the gateway's own report agree with each other and with `countSwaps`.

### Measured fixture numbers (objective 87 can rely on these)

Multi-model PR (nine calls, host `review` serves reviewer-model and refuter-model, host `ui` serves ui-model and grounding-model):

| | batched (`runBatch`) | asked one by one in input order |
|---|---|---|
| host review swaps | 2 (`reviewer-model` x3 then `refuter-model` x3) | 6 |
| host ui swaps | 2 (`ui-model` x2 then `grounding-model`) | 3 |
| two phases (3 reviewer calls, then 3 refuter calls plus a re-review) | 2 on review (phase 2 posts the re-review first) | 3 without the hint |
| batch time on the fake clock | 18.0 s (the review host's 18 s; the ui host's 3.5 s runs inside it) | |

Report after the batch (per-call time on the fake clock: reviewer 4 s, refuter 2 s, ui 1 s, grounding 1.5 s):

| Role | Calls | Wall time | Prompt tokens | Completion tokens |
|---|---:|---:|---:|---:|
| reviewer | 3 | 12.0 s | 3600 | 450 |
| refuter | 3 | 6.0 s | 2700 | 180 |
| triage | 1 | 1.0 s | 400 | 40 |
| ui-loop | 1 | 1.0 s | 400 | 40 |
| grounding | 1 | 1.5 s | 300 | 20 |
| totals | 9 | 21.5 s (sum of roles) | 7400 | 730 |

`formatReport()` carries a row per role in the form `| reviewer | 3 | 3 | 0 | 0 | 12.0 s | 3600 | 450 |` and a line per host (`- review: up, 2 model swaps, lock wait ...`). Contention: a second gateway on the same lock directory, asking for a reviewer call while the batch held host review, issued its POST only after all six of the batch's review POSTs and reported `lock_wait_ms > 0`.

## `runBatch` contract (for 85-09 and objective 87)

`runBatch(gateway, calls) -> Promise<result[]>` (exported beside `planBatches`, `countSwaps`, `flattenBatches`).

- **Input.** `calls` is an array of ask requests plus an id: `{ id, role, messages, schema, schemaName, system?, maxTokens? }`. `id` is a unique non-empty string, `role` a role the gateway serves. The `gateway` needs `preflight`, `lastModel`, `withHostLock` and `ask` (a `createGateway` result, or a wrapper that keeps those). Anything else is a rejection with a `TypeError` before any request (non-array `calls`, a missing, empty, numeric or repeated id, a non-object call, a call with no role, an unknown role, a gateway missing a member). An empty array resolves to `[]` with no request.
- **Output.** One result per input id, in input order. An ok or failed call is the gateway's `ask` outcome with `id` added (`status: 'ok'` with `value`, `repaired`, `attempts`, `usage`, `ms`; or `status: 'error'` with `kind` and `reason`). A call that did not run is `{ id, status: 'skipped', role, host, reason }`: its role was not ready at preflight (host down, variable unset, model not served, escalation off), the host's lock could not be had (`host review busy: lock not acquired within 2 s`), or the host went down mid-run (the gateway's own skip). Nothing is ever `pass`.
- **Failure scope.** One failed call (malformed twice, an HTTP error) does not stop its group; a host that is down or busy does not stop the other host. A call whose `ask` throws, or a host whose `withHostLock` throws, is `{ id, status: 'error', kind: 'internal', role, host, model, reason: 'the call failed unexpectedly (<ErrorName>)' }`.
- **Phases.** Call it once per phase on one gateway. Each phase starts every host with the model it holds (`gateway.lastModel`), so reviewer calls then refuter calls swap the review host twice in total, not once per alternation.
- **What it does not do.** It cannot write to the ledger: the lock-busy skips of a batch are in the results but not in `report().roles.<role>.skipped` (the gateway has no member for it, and 85-09's `gateway.batch()` wires this verb). Host and model are never taken from a call.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: runBatch | `node --test .../review/gateway-batch-run.test.cjs .../review/gateway-batch.test.cjs .../review/boundary.repo.test.cjs .../review/gateway-network.repo.test.cjs` (120 tests) | 0 | PASS |
| 2: loaded-model hint and PR proof | `node --test .../review/gateway-batch-run.test.cjs .../model-gateway.test.cjs .../review/gateway-ledger.test.cjs .../review/gateway-batch.test.cjs .../review/boundary.repo.test.cjs .../review/gateway-network.repo.test.cjs` (290 tests) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | 8755a481 (RED), 18d13262 (GREEN) | test, feat |
| 2 | d04b0778 (RED), dd419b6a (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped, task 2) | the six-file command above | 0 (290 tests) | PASS |
| test (stability) | `node --test .../gateway-batch-run.test.cjs`, six runs in a row | 0 (18 of 18 each) | PASS |
| test (full) | `npm test` | not run | not_available: the worktree has no `node_modules` and the orchestrator runs the full suite after merging |
| source check | `rg -n "require\(" .../review/gateway-batch.cjs` | 1 (no match) | PASS |
| source check | `rg -n "8080\|8091\|11434"` and `rg -n "setTimeout"` over both files | 1 (no match) | PASS |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test gateway-batch-run.test.cjs` | 1 (12 of 12 fail: `runBatch is not a function`) | FAIL (correct) |
| GREEN (task 1) | the four-file verify command | 0 (120 tests) | PASS (correct) |
| RED (task 2) | `node --test gateway-batch-run.test.cjs` | 1 (test 4 fails: phase 2 posted `refuter-model` x3 then `reviewer-model`; 17 of 18 pass) | FAIL (correct) |
| GREEN (task 2) | the six-file verify command | 0 (290 tests) | PASS (correct) |

Cases that were green on arrival in the task 2 RED commit (grouping from task 1 already gives them), kept as the criterion-5 proof: 2 (two swaps per host), 3 (six and three asked one by one), 5 (contention), 11 (the report) and 12 (no `pass`, no key, no endpoint). Only case 4 (the loaded-model hint) was red.

Three mutations confirmed the tests bite: running the hosts one after the other fails case 6; taking the lock once per call instead of once per host fails case 18; and the missing hint fails case 4 (the RED run). The test builders' first design (a route that advances the shared clock) was tried and fails case 11 with reviewer `wall_ms` 15500 instead of 12000 (see Deviations).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 truths (2 swaps per host for the fixture PR, 6 and 3 naive; two phases swap the review host twice because phase 2 starts with the loaded model; a second gateway's call to a held host waits and issues its POST after the batch's six; a down host or busy lock skips only that host's calls and one failed call does not stop its group; `report()` and `formatReport()` state per-role wall time, token counts and per-host swaps)
- Gate failures: None in the scoped gate. The full `npm test` was not run here (see the gate table).

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs`
- Modified: `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs` (header, `runBatch`, its helpers and the export), plus the state files `trd finalize` records
- Not touched: `model-gateway.cjs`, the shared fixtures, `package.json`, `CLAUDE.md`, `gh-review.cjs`, `review/cli.cjs`

## Decisions Made

See `key-decisions`. Also: `runBatch` validates the `gateway` parameter and the role names before any request, so a mistyped role is a TypeError, not a skipped call; the loaded-model hint reads `gateway.lastModel(host)` for each host in the batch and ignores a model the batch does not use (a `planBatches` rule); an empty batch makes no preflight at all.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Test builder `timedRoutes(clock)` became a virtual-time scheduler**
- **Found during:** Task 2 (experiment while preparing the SUMMARY; the test was written with the scheduler from the start)
- **Issue:** the TRD's builder answers each chat POST by calling `clock.advance(<per-model ms>)`. The two hosts run side by side on one shared clock, so an advance made for a ui call lands inside every review call in flight, and the other way round. Tried that way, case 11 reads reviewer `wall_ms` 15500 (not 12000) and case 6 reads a batch time of 21500 ms (not 18000).
- **Fix:** `virtualTime(clock)` in the test file: a route waits on `time.wait(ms)`, which registers a timer; once every chain is blocked (a `setImmediate` after the microtasks drain) the earliest timer fires and the clock moves to it. A call's wall time is then exactly its own duration whatever else runs. `verdictAnswer(time)` replaces `timedRoutes(clock)`; everything else in the builders is as the TRD describes.
- **Files modified:** `gateway-batch-run.test.cjs`
- **Commit:** 8755a481

### Additions inside the TRD's intent (no rule triggered)

- **Tests 13 to 18** beyond the TRD's twelve: a throwing `ask` and a throwing `withHostLock` (kind `internal`, no leaked text), an empty batch, an unknown role, the exact ask fields a call passes on (a host or model on a call is ignored), and exactly one `withHostLock` per host. Case 18 is the deterministic proof that the lock is held across groups; case 5 cannot catch a release-and-retake in the same tick because the fake lock re-acquires in microtasks.
- **Case 12 plants the key and the endpoints** in a ui health failure and a review HTTP 500 message (not only in a clean run), so the scrub in the gateway is exercised through `runBatch`.

## Issues Encountered

- None blocking. `runBatch` writes nothing to the ledger, so a lock-busy skip is visible in the results and in the host's `lock_wait_ms`, not in the role's `skipped` count; 85-09 may want a gateway member for that if the check-run summary should count them.
- A second gateway on the same lock directory needs its own fake clock in a test: sharing the batch's clock would let its polling advance the batch's wall time.

## User Setup Required

None.

## Next Objective Readiness

85-09 (facade) can wrap `runBatch` as `gateway.batch()` as it stands: it needs only `preflight`, `lastModel`, `withHostLock` and `ask` from the gateway. Objective 87's `review judge` calls `runBatch` once for the reviewer pass and once for the refuter pass on one gateway and reads `gateway.report()` and `gateway.formatReport()` afterwards; the numbers above are what the fixture PR measures.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs`, `.aoforge/objectives/85-model-gateway/85-08-SUMMARY.md`
- FOUND commits: 8755a481, 18d13262, d04b0778, dd419b6a
- Working tree clean after the last task commit (`git status --short` printed nothing).
