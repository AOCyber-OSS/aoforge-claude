---
objective: 85-model-gateway
job: "09"
subsystem: review-gateway
tags: [model-gateway, facade, scenarios, docs, ledger]
requires:
  - objective: 85-model-gateway
    provides: "85-06 gateway core, 85-07 tool-loop session, 85-08 batched runs and the 85-01..85-05 pieces under them"
provides:
  - "gateway.session(options) and gateway.batch(calls) on the object createGateway returns, so one require reaches every capability"
  - "model-gateway-scenario.test.cjs: one scenario per success criterion of objective 85, each through the facade alone, with globalThis.fetch replaced by a stub that throws"
  - "every call skipped because its host's lock was busy is written into the usage report (closes the gap 85-08 flagged)"
  - "the Model gateway bullet in docs/AOF-TOOLS-REFERENCE.md and the Unreleased CHANGELOG entry"
affects: [87, 88, 91, 92]
tech-stack:
  added: []
  patterns:
    - "the facade builds a private view of the gateway for runBatch: { ...gateway, recordSkip }, so the ledger write is not a public member a caller could abuse"
    - "scenario tests stub globalThis.fetch in before() and assert in afterEach() that it was never called"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
key-decisions:
  - "gateway.batch hands runBatch a private recordSkip (not a public gateway member), so a lock-busy skip reaches the report and a caller still cannot write a skip the gateway did not see"
  - "runBatch treats recordSkip as optional and swallows a throw from it: the ledger is a report, never part of a call's answer, and a gateway without one behaves exactly as in 85-08"
  - "a call skipped at preflight is not recorded a second time by runBatch: preflight already writes one ledger skip per role, and the ask path writes its own"
  - "no CLI verb and no CLAUDE.md change: the gateway is documented in docs/AOF-TOOLS-REFERENCE.md and the CHANGELOG only"
requirements-completed: [GW-01, GW-02, GW-03, GW-04, GW-05, GW-06]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 17min
completed: 2026-12-23
tokens_input: 11381954
tokens_output: 67849
tokens_cache_read: 11174775
tokens_cache_write: 207045
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 09: The facade, the success-criteria scenarios and the docs Summary

**`createGateway` now returns `session` and `batch` beside its other methods, fifteen scenario tests prove each of objective 85's five success criteria through that facade alone (fetch stubbed to throw, never called), a lock-busy skip in a batch finally reaches the report, and the gateway is documented in the reference and the CHANGELOG.**

## Performance

- Duration: 17 min (started 2026-12-23T04:55Z, completed 05:12Z; the full suite ran in four parallel shards, about 10 min of that, all of it the 600 s timeout of one known hanging test)
- Tasks: 2 of 2 (3 commits: RED, GREEN, docs)
- Files: 1 created (`model-gateway-scenario.test.cjs`, 523 lines, 15 tests), 5 modified (`model-gateway.cjs` +20, `gateway-batch.cjs` +20, `gateway-batch-run.test.cjs` +63, the reference, the CHANGELOG)

## Progress
- [x] Task 1: session/batch on the facade and the success-criteria scenarios — eac758f3
- [x] Task 2: Reference bullet, CHANGELOG entry and the full suite — 17e44a59

## Accomplishments

- **The facade (GW-01..GW-06).** `gateway.session = (options) => createSession(gateway, options)` and `gateway.batch = (calls) => runBatch({ ...gateway, recordSkip }, calls)`. Both modules take the gateway as a parameter and never require `model-gateway.cjs`, so there is no cycle; the module header lists them in its API block. A bad session option is a `TypeError` at construction and a bad batch is a rejection before any request (scenario 0b).
- **One scenario per success criterion**, in `model-gateway-scenario.test.cjs`, using only `createGateway` and its methods (the fixtures are the shared hand-built ones: fake transport, fake clock, fake sleep, a fresh lock directory). `globalThis.fetch` is replaced in `before` by a recorder that throws, and an `afterEach` fails any test during which it was called.
- **Closed the 85-08 gap.** `runBatch` skipped a call whose host's lock was busy but could not write the ledger, so the report's `skipped` count and reasons missed it. `gateway.batch` now passes `runBatch` a private `recordSkip(role, host, reason)`; `runBatch` calls it once per such call and treats it as optional. Scenario 10 shows the report after a batch against a held host: reviewer `skipped` 3, refuter `skipped` 3, the busy reason in `skip_reasons`, and `formatReport()` carries a `- reviewer skipped: host review busy: lock not acquired within 2 s` line. Without the fix the same test reads `skipped` 0 (run before the fix: scenario 10 and the 85-08-level test 19 failed, the others passed).
- **Documentation.** One long `Model gateway` bullet directly after the Review bullet (the Review text is untouched, objective 86 edits it) with exact names, defaults and values, and one `### Added` entry at the top of Unreleased. `CLAUDE.md` is unchanged.

## Success criteria and requirements to scenarios

| Criterion of objective 85 | Scenarios (`model-gateway-scenario.test.cjs`) | Module tests underneath |
|---|---|---|
| 1. Every model call goes through the injectable transport; `npm test` makes no network connection | 1 (full run: preflight, ask, a three-turn session, a nine-call batch; fetch never called), 2 (no transport injected: every one of six configured roles is skipped `network disabled under node --test`) | `gateway-transport.test`, `gateway-network.repo.test`, `model-gateway.test` |
| 2. A role resolves to its endpoint from env; a lint rejects nested `anyOf` and nested objects | 3 (six roles to three hosts, one health check per host at that host's URL), 3b (unset variable is skipped, variable named), 4 (nested `anyOf` and nested object are `error`/`refused`, zero requests) | `gateway-roles.test`, `gateway-schema.test`, `model-schemas.repo.test` |
| 3. Malformed output is repaired or retried once then reported; a looping model is stopped | 5a (fenced reply repaired, one request), 5b (malformed then valid: ok after one retry), 5c (malformed twice: `malformed`, exactly two requests), 6 (looping model told "already applied", stopped `loop` on the fourth request) | `gateway-repair.test`, `gateway-loop.test`, `gateway-session.test`, `model-gateway.test` |
| 4. An unreachable host is skipped with the reason, never pass | 7 (preflight, ask, a batch of six review calls and a session moved to host review are all `skipped` with the reason; no chat request reached the host; nothing says ok or pass) | `model-gateway.test`, `gateway-batch-run.test` |
| 5. Calls to one host serialise, at most two swaps per host, the report states wall time and tokens | 8 (two gateways on one lock directory: POST events are post A, done A, post B, done B), 9 (swaps at most 2 on both hosts, one model at a time on review, a table row with wall time and both token counts for each of the five roles that ran), 10 (busy host: the skips are in the report) | `gateway-lock.test`, `gateway-batch.test`, `gateway-batch-run.test`, `gateway-ledger.test` |

| Requirement | Where it is proved |
|---|---|
| GW-01 transport and roles | scenarios 1, 2, 3, 3b |
| GW-02 flat schemas | scenario 4 |
| GW-03 repair, retry, loop | scenarios 5a-5c, 6 |
| GW-04 health and skipped | scenarios 2, 3b, 7 |
| GW-05 lock and batching | scenarios 8, 9, 10 |
| GW-06 usage report | scenarios 9, 10 (and 6, 5a: `ui-loop` calls, `repaired`, `retries`) |

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: session/batch on the facade | `node --test model-gateway-scenario.test.cjs model-gateway.test.cjs review/gateway-session.test.cjs review/gateway-batch-run.test.cjs review/gateway-batch.test.cjs review/boundary.repo.test.cjs review/gateway-network.repo.test.cjs` (304 tests) | 0 | PASS |
| 2: reference, CHANGELOG, full suite | the four shards below; `rg -n -o -e 'Model gateway' docs/AOF-TOOLS-REFERENCE.md` (one hit, line 32); `rg -n -o -e 'objective 85' CHANGELOG.md` (one hit, line 29); `git log --oneline --grep='(85-' -- CLAUDE.md package.json package-lock.json scripts/eval81 scripts/eval82` and `git status --short CLAUDE.md` (both empty) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | f60dba03 (RED), eac758f3 (GREEN) | test, feat |
| 2 | 17e44a59 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | the seven-file command above | 0 (304 tests) | PASS |
| test (every gateway test and guard) | `node --test` over `model-gateway-scenario`, `model-gateway`, the ten `review/gateway-*.test.cjs`, `boundary.repo`, `gateway-network.repo`, `model-schemas.repo`, `stack-neutrality.repo` | 0 (585 tests) | PASS |
| test (docs guards) | `node --test doc-refs.repo rename-guard.repo runtime-path-reads.repo changelog dispatch-completeness` | 0 (85 tests) | PASS |
| test (stability) | `node --test model-gateway-scenario.test.cjs`, five runs in a row | 0 (15 of 15 each) | PASS |
| test (full) | `npm test`'s globs, 531 files from `git ls-files`, run as four parallel shards (see Post-TRD Verification) | 1 | 15753 tests: 15704 pass, 2 fail, 47 skipped; both failures pre-existing and in files this TRD did not touch |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test model-gateway-scenario.test.cjs review/gateway-batch-run.test.cjs` | 1 (8 of 36 fail: scenarios 0a, 0b, 1, 6, 7, 9, 10 are `gateway.session`/`gateway.batch is not a function`, 85-08-level test 19 is the missing `recordSkip` call; the other 28 pass) | FAIL (correct) |
| GREEN (task 1) | the seven-file verify command | 0 (304 tests) | PASS (correct) |

Green on arrival in the RED commit, kept as the criterion proofs: scenarios 2, 3, 3b, 4, 5a, 5b, 5c and 8 (they call only methods that already existed; they pin the contract the later objectives rely on) and 85-08-level tests 19b and 19c (no `recordSkip`, nothing to record).

A mutation confirmed the gap tests bite: with `session` and `batch` wired but `runBatch` not yet calling `recordSkip`, scenario 10 and test 19 failed and the other 34 tests of those two files passed.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 truths (`gateway.session` and `gateway.batch` are on the facade; a scenario per success criterion passes through it with fetch never called, six roles from env plus the flat-schema refusal, repair, retry and a stopped looping model, a down host read as skipped, serialised host calls with at most two swaps per host and a report of per-role wall time and tokens; the reference and the CHANGELOG document the gateway; CLAUDE.md is unchanged and the full suite passes apart from two known failures)
- Gate failures: the full suite has two failures, both pre-existing and unrelated to this TRD:
  - `stack-drafter-fleet.test.cjs`, "trades: draft has no unaccepted conflict with the committed STACK.md" (`stack init against the real fleet`): compares a draft against another repository's committed STACK.md on this machine. Re-run alone it fails the same way; 85-06's SUMMARY recorded it on its own base.
  - `watcher-shell.test.cjs` W-3 (`ShellSession({shell:"fish"}).dispatch()`): the 600 s timeout, environmental (fish is installed here).
- The full run was split into four parallel shards of `git ls-files` (531 test files: the `npm test` globs; one shard held only `watcher-shell.test.cjs`): 4819 + 5786 + 5065 + 83 = 15753 tests, every file run once. `roadmap-reconcile` E2E1, which failed in 85-06's run, passes.
- `rg -n -e ':8080' -e ':8091' -e ':11434'` over the files this TRD wrote or changed prints nothing. Over the TRD's wider glob it still prints the negative-case fixtures that 85-01 wrote on purpose (`gateway-transport.test.cjs` and `gateway-roles.test.cjs` assert that port 8080 is refused); none of them is mine and none binds or connects.

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs`
- Modified: `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs` (two requires, the API block, a private `recordSkip`, the two facade methods), `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs` (the `recordSkip` helper and its call in `runHost`, the header), `plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs` (tests 19, 19b, 19c), `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`, plus the state files `trd finalize` records
- Not touched: `CLAUDE.md`, `package.json`, `package-lock.json`, `scripts/eval81`, `scripts/eval82`, `gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`, `aof-tools.cjs`, the Review bullet of the reference

## Decisions Made

See `key-decisions`. Also: the reference bullet lists `prepare(role)` among the methods (the TRD's list omitted it; the gateway has had it since 85-06) and documents the session options and the `{ id, role, messages, schema, schemaName, system?, maxTokens? }` batch call shape from the 85-07 and 85-08 SUMMARIES.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A lock-busy skip in a batch was missing from the report**
- **Found during:** Task 1 (flagged by the 85-08 SUMMARY and by the dispatch, then reproduced as RED scenario 10)
- **Issue:** `runBatch` skips a call whose host's lock could not be had without asking, so neither `preflight` nor `ask` wrote it to the ledger. The result said `skipped`; `report().roles.<role>.skipped` stayed 0 and `formatReport()` had no skipped-role line.
- **Fix:** `runBatch` calls an optional `gateway.recordSkip(role, host, reason)` once per such call (a throw from it is swallowed, a gateway without it is unchanged); `createGateway` supplies it to `gateway.batch` only, as `{ ...gateway, recordSkip }`, so it is not a public member. Regression tests: 19, 19b, 19c at the `runBatch` level and scenario 10 through the facade.
- **Files modified:** `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs`, `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs`
- **Commit:** f60dba03 (tests), eac758f3 (fix)

### Notes inside the TRD's intent (no rule triggered)

- The scenario file has 15 tests, not the nine in the TRD's list: 0a and 0b (the facade members and their bad-input behaviour), 3b (an unset variable), and 5a, 5b, 5c for the three parts of case 5. Case 7 additionally checks `report()` and `formatReport()` for the down host.
- Case 2 configures escalation on with all three hosts in env, so all six roles are "configured" and every one is skipped as network disabled.
- Preflight skips are still counted once per role (85-06's rule), not once per batch call: a role skipped at preflight shows `skipped` 1 with its reason however many calls were skipped for it. Only the lock-busy path, which had no ledger write at all, now counts per call.

## Issues Encountered

- A first run of scenario 3 failed on my own test: the expected URL list was not sorted the way the actual list is. Fixed before the RED commit.
- `watcher-shell.test.cjs` W-3 hangs for its 600 s timeout on a machine with fish installed, so the run was sharded and that file ran alone in its own shard; the other three shards finished in 2 to 3 minutes.

## User Setup Required

None. No command ships; nothing connects anywhere until a caller sets `AOFORGE_LLM_<HOST>_URL` and builds a gateway.

## Next Objective Readiness

Objective 87 (`review judge`, `review run --local`) can `require('./model-gateway.cjs')` and use `preflight`, `ask`, `batch` and `formatReport` as the scenarios do; call `gateway.batch` once per phase (reviewer pass, then refuter pass) on one gateway so the loaded-model hint saves a swap, and embed `formatReport()` in the check-run summary. Objectives 91 and 92 build their UI loops on `gateway.session`. On real hosts, objective 87 must measure what the fakes cannot:

- **`tool_choice: 'required'`**: whether llama-swap and llama.cpp accept it. If a server rejects it, pass `toolChoice: 'auto'` to the session; plain-text replies are already handled as `no_tool_call`.
- **`response_format` honouring**: whether the server enforces the flat `json_schema` or ignores it. The local validation is the only check either way, but the repair and retry rates per model are the number to record.
- **Token reporting**: whether `usage` comes back on non-streaming chat completions for every model. A host that omits it makes `tokens_reported` `partial` or `none`, and the report states `n/a`, never 0.
- **Model-list health check**: whether `GET /v1/models` on llama-swap lists models that are not loaded (the preflight reads the list to decide `model ... is not served by host ...`).
- **Cross-machine contention**: the lock is a local file and serialises one machine only; two runners (or a runner and a developer) sharing one GPU host still thrash it. Measure the swap cost under that, and the TTL (600 s) and acquire timeout (1200 s) against real 27B load times.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs`, `plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs`, `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`
- FOUND commits: f60dba03, eac758f3, 17e44a59
- `git diff --stat HEAD -- CLAUDE.md package.json package-lock.json` is empty; the working tree holds only the untracked `amp` file, which was never staged.
