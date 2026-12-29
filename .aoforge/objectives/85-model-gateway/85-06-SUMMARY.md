---
objective: 85-model-gateway
job: "06"
subsystem: review-gateway
tags: [model-gateway, health-check, host-lock, flat-schema, repair-shim, usage-ledger]
requires:
  - objective: 85-model-gateway
    provides: "85-01 roles and transport, 85-02 flat schemas, 85-03 repair shim, 85-04 host lock, 85-05 usage ledger"
provides:
  - "lib/model-gateway.cjs createGateway: resolve, health, prepare, preflight, withHostLock, complete, ask, lastModel, report, formatReport"
  - "an ok/skipped/error outcome for every model call, never pass, with reasons that name the host and the variable"
  - "a re-entrant per-host lock (AsyncLocalStorage) that 85-08 holds across a model group"
affects: [85-07, 85-08, 85-09, 86, 87, 88]
tech-stack:
  added: []
  patterns:
    - "health promise cached before it is awaited, so concurrent callers share one GET /v1/models"
    - "AsyncLocalStorage store of held hosts: re-entrant inside one async chain, exclusive across chains and across gateways on one lock directory"
    - "a reply inspector hook that runs before the ledger write, so a malformed reply is recorded as an error of its kind"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
    - plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs
key-decisions:
  - "ask holds the host lock across both attempts, so no other caller can swap the model between a malformed reply and its retry"
  - "ask retries only a reply the model wrote (malformed or schema-invalid); a server that sent no choices, a timeout, an HTTP error and a dropped host are never retried"
  - "a timeout does not mark a host down; only a call that got no answer at all (status 0) does, and the next call on that host is skipped with the reason"
  - "a lost lock is an error of kind lock and is also written to the ledger as a skip, because nothing was sent and no swap happened"
  - "a request the flat-schema lint refuses is refused before the health check, so a bad schema costs no request at all"
requirements-completed: [GW-01, GW-02, GW-03, GW-04, GW-05, GW-06]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 25min
completed: 2026-12-23
tokens_input: 16863248
tokens_output: 138551
tokens_cache_read: 16590865
tokens_cache_write: 272221
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 06: The gateway core Summary

**`createGateway` is the one module that calls a model: it health-checks each host once, sends OpenAI-compatible chat requests through an injected transport under a per-host TTL lock, turns every outcome into `ok`, `skipped` or `error` in the ledger, and `ask` adds a flat `json_schema` response format, the repair shim, json-schema-lite validation and exactly one retry.**

## Performance

- Duration: 25 min (started 2026-12-23T04:18Z, completed 04:44Z; about 12 min of it the full `npm test` run)
- Tasks: 3 of 3 (7 commits: one fixture change, then RED and GREEN for each task)
- Files: 2 created (`model-gateway.cjs` 661 lines, `model-gateway.test.cjs` 1360 lines, 111 tests), 1 modified (`gateway-fixtures.cjs`, one line plus its comment)

## Progress
- [x] Task 1: createGateway, health checks and preflight — c9a5ede2
- [x] Task 2: complete() under the per-host lock, with the ledger — aac16e55
- [x] Task 3: ask() with flat schemas, repair, validation and one retry — 3919b6e1

## Accomplishments

- **Routing and health (GW-01, GW-04).** `createGateway({ config, env, transport, now, sleep, lockDir, ... })` resolves each role from the environment it is handed and reads the process environment nowhere else (`rg process.env` shows only the default parameter). `health(host)` is one `GET <base>/v1/models` per host per gateway, with the host key and a 5000 ms timeout; the promise is cached before it is awaited, so concurrent callers share it. A host that is unreachable, times out, refuses the key, answers an error status or does not return a model list is `down`, and every role on it is `skipped` with a reason that names the host and the variable. The health check never holds the lock.
- **Calls under the lock (GW-01, GW-05, GW-06).** `complete` sends `POST <base>/v1/chat/completions` inside `withHostLock`, so two calls to one host never overlap, from one gateway or from two gateways sharing a lock directory, while calls to different hosts do. The lock is re-entrant per async chain (an `AsyncLocalStorage` map of held hosts), so a nested call inside a held group reuses it and a call from another chain waits. Every call, retry, repair, skip, lock wait and swap reaches the ledger, and `report()` states per-role wall time and tokens.
- **Schema-valid asks (GW-02, GW-03).** `ask` lints the schema (refused, with no request at all, when it is not flat), sends it as the `response_format` and in the system prompt, repairs the reply, validates it with json-schema-lite and retries exactly once with the reason and the model's own reply fed back. `usage` and `ms` are summed over both attempts.
- **Nothing leaks.** Every reason names a host and a variable. Text taken from the transport is scrubbed of the endpoint (in every spelling) and the key a second time before it is used. A test plants the key and the fixture URLs in transport errors and checks results, reports and `formatReport()`; a mutation (removing the scrub) fails it.

## Gateway API (for 85-07, 85-08 and 85-09)

```
createGateway({ config, env = process env, transport = review/gateway-transport, now = Date.now, sleep,
                lockDir, lock: { ttlMs, pollMs, acquireTimeoutMs }, timeouts: { healthMs = 5000, callMs = 300000 },
                owner = `gateway-<pid>`, temperature = 0, seed = 0, maxTokens = 2048 })
```

A missing `config`, a transport without `request`, a refused `lockDir` (a `.aoforge` segment, or a relative path), a bad lock option or a bad timeout or token cap is a `TypeError` at construction, not a skipped role later.

| Member | Returns |
|---|---|
| `roles` | the six role names |
| `resolve(role)` | the memoised `resolveRole` result; an unknown role is a `TypeError` |
| `health(host)` | `{ host, status: 'up' \| 'down', models, reason? }`, one request per host |
| `prepare(role)` | `{ status: 'ready', role, host, model, baseUrl, headers }` or `{ status: 'skipped', role, host, reason }`; no ledger write |
| `preflight(roles = all)` | checks each host once in parallel, then `{ [role]: { status: 'ready', host, model } \| { status: 'skipped', host, reason } }`; one ledger skip per role however often it runs |
| `withHostLock(host, fn)` | `{ ok: true, value } \| { ok: false, reason }` |
| `complete(request, { inspect, retry })` | an outcome (below) |
| `ask(request)` | an outcome (below) |
| `lastModel(host)` | the model the host served last, or `null` |
| `report()` / `formatReport()` | the ledger's report object / its Markdown table |

**Outcomes.** `ok | skipped | error`; nothing is ever `pass`.

- `complete` ok: `{ status: 'ok', role, host, model, message, finishReason, usage, ms, inspected? }`. `usage` is `{ prompt_tokens, completion_tokens, total_tokens }` or `null` (only non-negative integers are kept, never a guess). `ms` is the ledger's wall time on the injected clock. `inspected` is whatever the `inspect` hook returned.
- skipped: `{ status: 'skipped', role, host, reason }` (down host, model not served, unset variable, escalation off, lock not acquired).
- error: `{ status: 'error', kind, reason, role, host, model, message?, finishReason?, usage?, ms? }` with `kind` one of `refused` (nothing sent, not in the ledger), `http`, `timeout`, `malformed`, `lock`, `internal`, or the kind an `inspect` hook returned (`ask` uses `malformed` and `schema`).
- `ask` ok: `{ status: 'ok', role, host, model, value, repaired, attempts, usage, ms }`; `ask` error adds `attempts` (0 when refused, 1 or 2 otherwise).

**`complete(request, hooks)`.** `request` is `{ role, messages, responseFormat, tools, toolChoice, maxTokens }`; the body is `{ model, messages, temperature, seed, max_tokens, stream: false }` plus `response_format`, `tools` and `tool_choice` only when given. `hooks.inspect(message, finishReason) -> { ok: true, value, repaired } | { ok: false, kind, reason }` runs before the ledger write, so a reply the caller cannot use is an error call of that kind and a repaired one counts as repaired; `hooks.retry` marks the call a retry. A request with no messages, a bad `maxTokens`, or a `responseFormat` or tool parameters that fail `lintFlatSchema` is `error`/`refused` before any request, the health check included. 85-07 builds its tool loop on `complete` with its own `inspect`.

**Reason strings** (the host and variable are always named, never a URL, key or reply body):

| Case | Reason |
|---|---|
| unreachable | `host review (AOFORGE_LLM_REVIEW_URL): unreachable (ECONNREFUSED)` |
| health timeout | `host review (AOFORGE_LLM_REVIEW_URL): health check timed out after 5000 ms` |
| 401 / 403 | `host review (AOFORGE_LLM_REVIEW_URL): HTTP 401: the host refused the key in AOFORGE_LLM_REVIEW_API_KEY` |
| other status | `host review (AOFORGE_LLM_REVIEW_URL): HTTP 500` |
| not a model list | `host review (AOFORGE_LLM_REVIEW_URL): GET /v1/models did not return a model list` |
| dropped mid-run | `host review (AOFORGE_LLM_REVIEW_URL): became unreachable during the run (ECONNREFUSED)` |
| unset or bad variable, escalation off | the `gateway-roles` reason (`AOFORGE_LLM_UI_URL is not set`, `escalation is off for this repo ...`) |
| model not served | `model reviewer-model is not served by host review` |
| model not chosen | `no model set for role reviewer (review.models.reviewer.model) and host review serves 2 models` |
| lock busy | `host review busy: lock not acquired within 1 s` |
| other lock failure | `host review lock failed: <errno code>` |
| lock lost | `host review lock was lost before the call` |
| call failures | `HTTP 500: model failed to load`, `call timed out after 300000 ms`, `unreachable (ECONNRESET)`, `the reply has no choices`, `the reply has no message` |
| ask | `expected a JSON reply, got a tool call`, the repair reason (plus ` (finish_reason length: the reply was cut off)`), or the first three schema errors as `path: message` |

**Lock re-entrancy rule.** `withHostLock(host, fn)` reuses a lock the current async chain already holds and otherwise acquires the host's file lock, records the wait in the ledger (also when the acquire fails), runs `fn` inside an `AsyncLocalStorage` store that lists the held hosts, and releases in `finally`. A call from a different async chain (or a different gateway on the same lock directory) waits. `fn`'s result comes back wrapped in `value`, so it cannot be mistaken for the acquire failure. Each `complete` renews the lock before sending. 85-08 should hold a host with `withHostLock(host, async () => { ...many ask/complete calls... })`; each call inside re-checks the host's health and renews the lock.

**Ledger rules.** Each `complete` that returns skipped writes one ledger skip (so a role skipped by preflight and then called again counts both); `preflight` writes one per role once; a lost lock is written as a skip because nothing was sent; `refused` is not written. Host health is recorded on every health check and on a mid-run drop. `lastModel(host)` is how 85-08 reads which model a host holds.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: createGateway, health checks and preflight | `node --test .../model-gateway.test.cjs .../review/boundary.repo.test.cjs .../review/gateway-network.repo.test.cjs` (129 tests at the time) | 0 | PASS |
| 2: complete() under the per-host lock | `node --test .../model-gateway.test.cjs .../review/gateway-lock.test.cjs .../review/boundary.repo.test.cjs .../review/gateway-network.repo.test.cjs` (197 tests) | 0 | PASS |
| 3: ask() | `node --test .../model-gateway.test.cjs .../review/gateway-schema.test.cjs .../review/gateway-repair.test.cjs .../review/gateway-ledger.test.cjs .../review/boundary.repo.test.cjs .../review/gateway-network.repo.test.cjs` (371 tests) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| fixtures | 4806b7b1 | test: fakeTransport records each request's timeout |
| 1 | bba27cbd (RED), c9a5ede2 (GREEN) | test, feat |
| 2 | eba0793d (RED), aac16e55 (GREEN) | test, feat |
| 3 | 47f5ebae (RED), 3919b6e1 (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test model-gateway.test.cjs gateway-schema.test.cjs gateway-repair.test.cjs gateway-ledger.test.cjs gateway-lock.test.cjs boundary.repo.test.cjs gateway-network.repo.test.cjs` | 0 (371 tests) | PASS |
| test (full) | `npm test` (15668 tests: 15618 pass, 3 fail, 47 skipped) | 1 | 3 failures, none in this TRD's files (see Post-TRD Verification); E2E1 clears when `trd finalize` ticks the roadmap row |
| source check | `rg -n "process\.env" model-gateway.cjs` | 0 | PASS (only the `createGateway` default parameter) |
| source check | `rg -n "fetch" model-gateway.cjs` | 1 (no match) | PASS |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test model-gateway.test.cjs` | 1 (`Cannot find module './model-gateway.cjs'`) | FAIL (correct) |
| GREEN (task 1) | `node --test model-gateway.test.cjs boundary.repo.test.cjs gateway-network.repo.test.cjs` | 0 (129 tests) | PASS (correct) |
| RED (task 2) | `node --test model-gateway.test.cjs` | 1 (42 of 77 fail: `gateway.complete is not a function`; the 35 task-1 tests pass) | FAIL (correct) |
| GREEN (task 2) | the four-file verify command | 0 (197 tests) | PASS (correct) |
| RED (task 3) | `node --test model-gateway.test.cjs` | 1 (33 fail: `gateway.ask is not a function`) | FAIL (correct) |
| GREEN (task 3) | the six-file verify command | 0 (371 tests) | PASS (correct) |

Three mutations confirmed the tests bite: removing the endpoint and key scrub fails test 8a; giving every call its own lock directory fails tests 13d, 14, 15, 17b, 17c and 18a to 18d among others; dropping the retry fails 22a, 22b, 22c, 23, 24, 24c, 26a and 26b; and moving `attempts` out of the host lock fails test 28.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 7/7 truths (routing through an injected transport with no connection; one health check per host before work, down hosts skipped with the variable named; a mid-run drop is an error then skips; `ask` sends a flat `json_schema` format and prompt, repairs, validates, retries once; a non-flat schema is refused before any request; calls to one host never overlap across gateways while different hosts do; every outcome is in the ledger and `report()` states wall time and tokens)
- Gate failures: the scoped gate is green. The full `npm test` has 3 failures, none in a file this TRD created or changed:
  - `roadmap-reconcile.test.cjs` E2E1 (`trd_summary_exists`): the ROADMAP row for 85-06 is unticked while its SUMMARY exists. It is this TRD's own bookkeeping and clears when `roadmap update-job-progress` ticks the row in `trd finalize`.
  - `stack-drafter-fleet.test.cjs` "trades" (`stack init against the real fleet`): compares a draft against another repository's committed STACK.md on this machine. Pre-existing, unrelated.
  - `watcher-shell.test.cjs` W-3 (`ShellSession({shell:"fish"})`): the 600 s timeout. Pre-existing, environmental.

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs`, `plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs`
- Modified: `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs` (`fakeTransport` calls now also record `timeoutMs`), plus the state files `trd finalize` records

## Decisions Made

See `key-decisions`. Also: `prepare` is exposed on the gateway (not in the TRD's list) because 85-07 needs the endpoint and model a call will use without sending one; a transport that throws or answers a non-object is a transport fault (`http`, reason `transport error`) and does not mark the host down; an `inspect` hook that throws or answers in the wrong shape is kind `internal`; a `content` that is a list of text parts is read as its text; when a tool call comes back to `ask` with no text, the retry echoes the placeholder `(no text reply)` as the assistant turn.

## Deviations from Plan

### Additions inside the TRD's intent (no rule triggered)

**1. `fakeTransport` records `timeoutMs`**
- **Found during:** Task 1, test 3 ("timeout 5000")
- **Issue:** the fixture recorded `{ method, url, headers, body }` only, so a test could not see the timeout a request carried.
- **Fix:** one added field and its comment; nothing else uses `fakeTransport` yet. Committed on its own (4806b7b1) before the RED tests, as the TRD asks for fixture changes.

**2. `ask` takes the lock once for both attempts, and retries only a reply the model wrote**
- The TRD's sketch calls `complete` twice. With only that, the lock would be released between a malformed reply and its retry, and another caller could swap the model on a 27B host in between. `ask` now wraps both attempts in one `withHostLock`, and test 28 pins it.
- The sketch retries every `malformed` outcome. A transport-level `malformed` (no `choices`, a 200 that is not JSON) has no model reply to feed back and is a server fault, so it is returned as is (the anti-pattern list forbids retrying a transport failure). Test 27 pins that too.

**3. More refusals before any request.** `complete` also refuses missing messages and a `maxTokens` that is not a positive integer; `createGateway` rejects a bad `maxTokens`, lock option or timeout with a `TypeError` (it builds one throwaway `createHostLock` to validate the lock options; it touches no file).

## Issues Encountered

- The full suite ran in the main checkout (which has `node_modules`, so the PTY and daemon suites ran) and took 12 min 19 s; the three failures are listed above.
- The health check and the lock acquire both pass through the injected `sleep` and `now`, so every concurrency test runs on the fake clock; a test that forgets to inject them would wait on real timers, and each concurrency test carries `{ timeout: 5000 }` so a hang fails instead of stalling the suite.

## User Setup Required

None. Nothing connects anywhere until a caller sets `AOFORGE_LLM_<HOST>_URL` and builds a gateway; no CLI verb ships in this objective.

## Next Objective Readiness

85-07 (tool-loop session) can call `gateway.complete({ role, messages, tools, toolChoice }, { inspect })` with its own `inspect` built on `extractToolCall`, and `gateway.prepare(role)` for the model it will use. 85-08 (batched runs) can hold a host with `gateway.withHostLock(host, fn)`, call `ask` and `complete` inside it, read `gateway.lastModel(host)` and `gateway.report().hosts[host].swaps`, and embed `gateway.formatReport()`. 85-09's facade can wrap `createGateway` as is. The gateway fixtures are unchanged apart from the recorded `timeoutMs`, so the two parallel TRDs can use them without editing.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs`, `plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs`, `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs`
- FOUND commits: 4806b7b1, bba27cbd, c9a5ede2, eba0793d, aac16e55, 47f5ebae, 3919b6e1
- Working tree clean apart from the untracked `amp` file, which was never staged.
