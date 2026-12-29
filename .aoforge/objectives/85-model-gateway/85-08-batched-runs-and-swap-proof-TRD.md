---
objective: 85-model-gateway
trd: "08"
type: standard
wave: 3
depends_on: ["85-04", "85-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs
autonomous: true
requirements: [GW-05, GW-06]
must_haves:
  truths:
    - "runBatch runs a PR's model calls grouped by host and model under each host's lock, so the multi-model fixture PR makes 2 swaps on host review (6 when run naively) and 2 on host ui"
    - "Across two phases (reviewer calls, then refuter calls) the review host still swaps at most twice, because each phase starts with the model already loaded"
    - "While one batch holds a host, another gateway's call to that host waits until the batch's calls on it are done: no interleaved model"
    - "A down host or a busy lock makes that host's calls skipped with the reason while other hosts proceed; one failed call does not stop its group"
    - "After the batch, report() and formatReport() state per-role wall time and token counts and per-host swaps"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
      provides: "runBatch(gateway, calls) beside planBatches, countSwaps, flattenBatches"
      exports: ["planBatches", "countSwaps", "flattenBatches", "runBatch"]
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs
      provides: "multi-model PR swap proof, lock contention, skip propagation and report assertions"
      min_lines: 150
  key_links:
    - from: "gateway-batch.cjs runBatch"
      to: "gateway.preflight, gateway.lastModel, gateway.withHostLock, gateway.ask"
      via: "plan with loaded = lastModel per host, then one withHostLock per host around its groups"
      pattern: "withHostLock"
    - from: "runBatch"
      to: "planBatches"
      via: "group ready calls by host and model"
      pattern: "planBatches\\("
---

# TRD 85-08: Batched runs and the two-swap proof

<objective>
Turn the batching plan into execution: `runBatch(gateway, calls)` asks every call of a phase through the gateway,
grouped by host and model, holding each host's lock across that host's groups, with hosts running side by side. Then
prove, end to end over the fake transport, objective 85's success criterion 5: a multi-model PR makes at most two model
swaps per host, concurrent work on one GPU host serialises, and the report states per-role wall time and token counts.

Purpose: GW-05 ("calls are batched by model so a PR causes at most two model swaps per host") and GW-06 ("each report
states per-role wall time and token counts"). `review judge` (objective 87) calls `runBatch` once for the reviewer pass
and once for the refuter pass.
Output: `runBatch` in `gateway-batch.cjs` and `gateway-batch-run.test.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/85-model-gateway/85-06-SUMMARY.md (preflight, ask, withHostLock re-entrancy, lastModel, report keys)
@.aoforge/objectives/85-model-gateway/85-04-SUMMARY.md (planBatches rules, multiModelPrCalls, fake clock and sleep)
@plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
@plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
@plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs (read only: 85-07 runs beside you)
@plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs (read only)
</context>

<embedded_context>

<codebase_examples>
85-04's planner (already in `gateway-batch.cjs`):
```js
planBatches(calls, { loaded = {} } = {}) -> [{ host, model, calls }]   // per host, loaded model first, then first use
countSwaps(sequence, { loaded = {} } = {}) -> { [host]: n }
```
85-06's gateway surface this TRD uses: `preflight(roles)` -> `{ [role]: { status: 'ready', host, model } | { status:
'skipped', host, reason } }`; `ask({ role, messages, schema, schemaName, system, maxTokens })` -> `ok | skipped | error`;
`withHostLock(host, fn)` -> `{ ok: true, value } | { ok: false, reason }` (re-entrant inside `fn`); `lastModel(host)`;
`report()`; `formatReport()`.

Fixture PR (85-04 `multiModelPrCalls()`): `h1-review, t1, h1-refute, h2-review, g1, h2-refute, h3-review, u1, h3-refute`
with roles reviewer, triage, refuter, grounding and ui-loop; host review serves reviewer-model and refuter-model, host
ui serves ui-model (triage and ui-loop) and grounding-model.
</codebase_examples>

<anti_patterns>
- Releasing the host lock between model groups of one host: another job could load a third model in the gap and the PR
  would pay extra swaps. Hold it across the host's groups (the TTL is renewed per call by `complete`).
- Running two groups of one host concurrently. Within a host everything is sequential; only different hosts overlap.
- Dropping a call's result when a sibling fails: every input id gets exactly one result, in input order.
- Asserting swaps with `countSwaps` alone. The proof reads what the fake transport actually received (the `model` of
  each POST body in order) and the gateway's own report.
- Editing `model-gateway.cjs` or the shared fixtures: 85-07 runs beside you; 85-09 wires `gateway.batch()`.
</anti_patterns>

<error_recovery>
- If the contention test is flaky, make the second gateway's call wait on a deferred that the first batch's route
  resolves only after its last review call, and give the test `{ timeout: 5000 }`.
- If wall time reads 0, the fake transport is not advancing the fake clock: let the route function call
  `clock.advance(<per-model ms>)` before it returns.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: `gateway-batch.cjs` stays dependency-free (it receives the gateway as a parameter and never requires
  `../model-gateway.cjs`).
- Builders this test needs beyond the shared fixtures go at the top of `gateway-batch-run.test.cjs` (hand-built).
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Builders (top of the test file, hand-built): `prAskCalls()` maps `multiModelPrCalls()` to ask requests (`{ id, role,
messages: [{ role: 'user', content: 'hunk <id>' }], schema: loadModelSchema('refuter-verdict'), schemaName:
'refuter_verdict' }`); `timedRoutes(clock)` answers every chat POST with a valid verdict and usage, advancing the clock by
4000 ms (reviewer-model), 2000 ms (refuter-model), 1000 ms (ui-model) or 1500 ms (grounding-model) read from the body's
`model`, with usage per model (reviewer 1200/150, refuter 900/60, ui 400/40, grounding 300/20); `postedModels(calls,
host)` lists the `model` of each chat POST to a host in order.

`gateway-batch-run.test.cjs`:
1. `runBatch(gateway, prAskCalls())` returns 9 results in input order, each `{ id, status: 'ok', value, ... }`.
2. `postedModels(.., review)` is `reviewer-model` x3 then `refuter-model` x3; `report().hosts.review.swaps` is 2 and
   `hosts.ui.swaps` is 2.
3. The same calls asked one by one in input order on a fresh gateway -> review swaps 6 and ui swaps 3 (batching is what
   makes the difference).
4. Two phases on one gateway: phase 1 the three reviewer calls; phase 2, in this input order, the three refuter calls
   then a fourth reviewer call (a re-review) -> phase 2 posts the reviewer call first (the loaded model) and the review
   host's swaps over both phases total 2 (3 without the hint).
5. Contention: while `runBatch` holds host review, a second gateway sharing the lock dir calls `ask` for a reviewer
   call; its POST is issued only after all six of the batch's review POSTs, and its gateway reports `lock_wait_ms > 0`.
6. Hosts overlap: the first ui POST is issued before the batch's last review POST (hosts run side by side).
7. ui host unreachable -> `t1`, `g1`, `u1` skipped with the ui reason; the six review calls ok; no chat POST to ui.
8. A foreign live lock on host review and a short `acquireTimeoutMs` -> the six review calls skipped with
   `host review busy: lock not acquired within ...`; the ui calls ok.
9. One call answered malformed twice -> that id is `{ status: 'error', kind: 'malformed' }`; the rest of its group ok.
10. Duplicate ids, a missing id or a non-array `calls` -> TypeError before any request.
11. Report after test 1's batch: reviewer `calls 3, wall_ms 12000, prompt_tokens 3600, completion_tokens 450`, refuter
    `wall_ms 6000`, triage and ui-loop on ui-model, grounding `wall_ms 1500`; `formatReport()` has a row per role with
    `12.0 s` and the token counts, and `- review: up, 2 model swaps, ...`.
12. No result and no report text contains `'pass'` as a status, the planted key or a fixture URL.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: runBatch (grouped execution under each host's lock)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs</files>
  <action>
RED: Test list 1, 6, 7, 8, 9, 10. Commit `test(85-08): failing tests for batched gateway runs`.

GREEN, add to `gateway-batch.cjs` (header gains "runBatch: objective 85, TRD 85-08"):
```js
// runBatch(gateway, calls) -> Promise<[{ id, status, ... }]> in input order
// 1. validate: calls an array; ids non-empty strings, unique (TypeError naming the id)
// 2. pre = await gateway.preflight([...new Set(calls.map(c => c.role))])
// 3. results = new Map(); skipped roles -> results.set(id, { id, status: 'skipped', role, host, reason })
// 4. ready = calls with { host, model } from pre; hosts = first-appearance order
//    groups = planBatches(ready)            (Task 2 adds the loaded-model hint)
// 5. await Promise.all(hosts.map(async (host) => {
//      const mine = groups.filter(g => g.host === host)
//      const r = await gateway.withHostLock(host, async () => {
//        for (const g of mine) for (const c of g.calls) results.set(c.id, { id: c.id, ...(await gateway.ask(stripHost(c))) })
//      })
//      if (!r.ok) for each call of mine without a result -> { id, status: 'skipped', role, host, reason: r.reason }
//    }))
// 6. return calls.map(c => results.get(c.id))
```
`stripHost` passes only the ask fields (`role, messages, schema, schemaName, system, maxTokens`). Run GREEN plus
`gateway-batch.test.cjs`, the boundary and network guards. Commit `feat(85-08): batched gateway runs grouped by host
and model`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1, 6-10 pass; each host's calls run in model groups under one lock hold; failures stay per call.</done>
  <recovery>If a nested `ask` inside `withHostLock` deadlocks, 85-06's re-entrancy is not reaching through `ask`:
report it as a blocker against 85-06 in the SUMMARY with the failing case rather than adding a second lock path here.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The loaded-model hint and the multi-model PR proof (swaps, contention, report)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs</files>
  <action>
RED: Test list 4 (fails: without the hint phase 2 posts refuter first and the review host swaps 3 times), plus the
proof cases 2, 3, 5, 11 and 12. Cases that are green on arrival (grouping from Task 1 already gives them) are kept as the
criterion-5 proof; the SUMMARY says which ones were. Commit `test(85-08): failing phase test and the multi-model PR
proof`.

GREEN: in step 4, `loaded = Object.fromEntries(hosts.map((h) => [h, gateway.lastModel(h)]).filter(([, m]) => m))` and
`planBatches(ready, { loaded })`. Fix any other gap the cases expose in `runBatch` (not in the gateway). Commit
`feat(85-08): start each host's batch with the model it already has loaded`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs  (exit 0)</verify>
  <done>Cases 3, 4, 5, 11 and 12 pass: at most two swaps per host for the PR, naive order six; contention waits; the
report states per-role wall time and token counts.</done>
  <recovery>If test 5 shows interleaving, the batch released the lock between groups: hold it across the host's groups
as the pseudocode does.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by 85-07 (running beside this TRD) is reported, not fixed here.
- `rg -n "require\(" plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs` prints nothing.
</verification>

<success_criteria>
- GW-05: a multi-model PR makes at most two model swaps per host; concurrent work on one host serialises.
- GW-06: the report after the run states per-role wall time and token counts and per-host swaps.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-08-SUMMARY.md` (through `aof-tools summary post`),
listing `runBatch`'s contract and the measured fixture numbers (swaps, wall time, tokens) for objective 87.
</output>
