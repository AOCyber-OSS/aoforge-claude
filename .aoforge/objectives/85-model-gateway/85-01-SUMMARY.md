---
objective: 85-model-gateway
job: "01"
subsystem: review
tags: [model-gateway, transport, roles, network-guard]
requires:
  - objective: 84-review-foundations
    provides: "review/config.cjs ROLES, DEFAULTS and endpointEnv; review/boundary.repo.test.cjs"
provides:
  - "lib/review/gateway-roles.cjs: GATEWAY_ROLES, ESCALATION_HOST, resolveRole, checkEndpointUrl"
  - "lib/review/gateway-transport.cjs: request(req, deps), NETWORK_DISABLED (the review family's only network code)"
  - "lib/review/gateway-network.repo.test.cjs: the GW-01 network guard with sensitivity controls"
  - "lib/review/__fixtures__/gateway-fixtures.cjs: shared hand-built gateway fixtures for 85-06 to 85-09"
affects: [85-06, 85-07, 85-08, 85-09]
tech-stack:
  added: []
  patterns:
    - "injectable fetch behind a NODE_TEST_CONTEXT guard that runs before globalThis.fetch is looked at"
    - "skip reasons name the environment variable, never its value"
    - "a repo guard with synthetic-source controls before the real scan"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-roles.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-transport.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs
  modified: []
key-decisions:
  - "The transport scrubs error and text of the URL, its origin and host, and any credential-looking header value, and drops a failure body that echoes one, so no result can carry them into a CI log"
  - "A refusal (bad method, URL, port 8080, credentials in the URL) resolves before the test-context guard, so its reason is the real one"
  - "The guard's shell-http rule matches a string literal that STARTS with curl or wget, a superset of the TRD's exact match, so execSync('curl -s ...') is caught as well"
requirements-completed: [GW-01]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 31min
completed: 2026-12-23
tokens_input: 8771800
tokens_output: 79395
tokens_cache_read: 8592597
tokens_cache_write: 179073
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 01: Role routing, the transport and the network guard Summary

**Six gateway roles route to AOFORGE_LLM_<HOST>_URL endpoints from a handed-in environment, one never-throwing transport is the only code that can open a connection (and cannot under node --test), and a repo guard fails when any other review module calls fetch, requires a net module or spells the OpenAI paths.**

## Performance
- Duration: 31 min (started 2026-12-23T03:44:38Z, completed 04:15Z; about 24 min of it the full `npm test` run, which shared the machine with the sibling wave-1 executors)
- Tasks: 3 of 3
- Files: 6 created, 0 modified

## Progress
- [x] Task 1: Shared gateway fixtures (hand-built) — 65f1326f
- [x] Task 2: gateway-roles.cjs (role routing from env) — 5716ce94
- [x] Task 3: gateway-transport.cjs and the network guard — 59c3cadc

## Accomplishments
- `gateway-roles.cjs`: `resolveRole(role, { config, env })` resolves triage, reviewer, refuter, ui-loop, grounding and escalation to `{ ok, host, model, baseUrl, apiKey, env }` or `{ ok: false, status: 'skipped', reason }`. It requires only `./config.cjs`, takes `env` as a parameter and never reads the process environment.
- Skip reasons name the variable (`AOFORGE_LLM_UI_URL is not set`, `... is not a usable endpoint: port 8080 is never used for a model server`) and never repeat a value; a URL carrying credentials, a query or a fragment, a non-http(s) scheme or port 8080 is refused. Escalation stays skipped while `review.escalation.enabled` is false, even with its URL set.
- `gateway-transport.cjs`: `request()` is async, never rejects, refuses anything but GET/POST over http(s) off port 8080, answers `NETWORK_DISABLED` under node --test before it looks at fetch, caps the reply at 8 MiB (header and body), enforces a timeout with `AbortController`, and sends `redirect: 'error'`.
- `gateway-network.repo.test.cjs`: rules `net-module`, `fetch`, `model-path`, `shell-http` over comment-blanked, string-masked source, with 25+ synthetic controls (including lexer hazards), then a real scan of every non-test `.cjs` under `lib/review/` plus `model-gateway.cjs` and `gh-review.cjs` when present. No existing review module (84's vendor, packs, tree-sitter, cli, config) tripped it.
- `gateway-fixtures.cjs`: the hand-built builders below.

### Fixture builders (for 85-06 to 85-09)
`require('./__fixtures__/gateway-fixtures.cjs')`:

| Export | Signature and shape |
|---|---|
| `PLANTED_KEY` | `'sk-test-not-a-real-key'` |
| `FIXTURE_URLS` | `{ review: 'http://192.0.2.10:9301', ui: 'http://192.0.2.20:9302', escalation: 'https://192.0.2.30:9303' }` |
| `gatewayEnv(spec)` | env object; default spec `{ review: true, ui: true }`; per host `true` (fixture URL + key `${PLANTED_KEY}-${host}`), a string (URL, no key), `{ url, key }`, or `false`/absent. `true` for a host with no fixture URL throws |
| `reviewConfig(over)` | readReviewConfig-shaped object written by hand (models triage/ui-loop/grounding on host `ui`, reviewer/refuter on `review`, escalation off); `over.models.<role>` merges per role, other object keys merge one level deep |
| `usage(prompt, completion)` | `{ prompt_tokens, completion_tokens, total_tokens }` |
| `modelsList(ids)` | `{ object: 'list', data: [{ id, object: 'model' }] }` |
| `chatText(text, { usage, finishReason })` | chat completion; `finishReason` default `'stop'`; `usage` default `usage(10, 5)`, `usage: null` omits the block |
| `chatJson(value, opts)` | `chatText(JSON.stringify(value), opts)` |
| `chatToolCall(name, args, opts)` | message with `content: null` and one `tool_calls` entry (`call_1`); `args` string verbatim or JSON.stringify'd; `finishReason` default `'tool_calls'` |
| `ok(json, { ms })` / `httpError(status, json)` / `unreachable(code)` / `timedOut(ms)` | transport results (shape below) |
| `fakeTransport(routes)` | `{ request, calls }`; `calls` entries `{ method, url, headers, body }` (body parsed when a JSON string); route key `${method} ${url}` then `${method} ${pathname}`; a route is a result, an array queue (exhausted -> `unreachable('FAKE_SCRIPT_EXHAUSTED')`), or `(req, callIndex) => result \| Promise`; unknown route -> `unreachable('NO_FAKE_ROUTE')` |
| `deferred()` | `{ promise, resolve, reject }` |
| `fakeFetch(script)` | async `fetch(url, init)` with a `.calls` array of `{ url, init }`; entries `{ status, body, headers }`, `{ reject: { code } }`, `{ hang: true }` |

### Transport result shape
`request(req, { env, fetchImpl, now })` resolves (never rejects) with
`{ ok, status, json, text, error, timedOut, ms }`:
`ok` true only for 2xx with JSON; `status` 0 when nothing was received or the request was refused; `json` parsed body or null; `text` first 2000 chars, scrubbed; `error` null or one line (`request refused: ...`, `network disabled under node --test`, `HTTP 500: model failed to load`, `ECONNREFUSED`, `timeout after 20 ms`, `response is not JSON`, `response larger than 8 MiB`, `fetch is not available (Node 18 or newer is needed)`); `timedOut` boolean; `ms` from the injected clock. A request is `{ method: 'GET'|'POST', url, headers, body, timeoutMs }`; a string body is sent verbatim, any other body as JSON; default timeout 300000 ms.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Shared gateway fixtures | `node -e "const f=require('./plugins/.../gateway-fixtures.cjs'); ...gatewayEnv()..."` and `rg -n -e ':8080' -e ':8091' -e ':11434' gateway-fixtures.cjs` (no output) | 0 | PASS |
| 2: gateway-roles.cjs | `node --test gateway-roles.test.cjs boundary.repo.test.cjs` (87 tests) | 0 | PASS |
| 3: transport and guard | `node --test gateway-transport.test.cjs gateway-network.repo.test.cjs boundary.repo.test.cjs` (together with the roles tests: 155 tests, 0 failed) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | 65f1326f | test: shared hand-built gateway fixtures |
| 2 | 28cda87e (RED), 5716ce94 (GREEN) | test, feat |
| 3 | 32dc2832 (RED), 59c3cadc (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test gateway-roles.test.cjs gateway-transport.test.cjs gateway-network.repo.test.cjs boundary.repo.test.cjs` | 0 | PASS |
| test (full) | `npm test` (15332 tests: 15219 pass, 12 fail, 101 skipped) | 1 | FAIL, none in this TRD's files; 11 are environmental, 1 clears when the roadmap row is ticked (see Issues Encountered) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (roles) | `node --test gateway-roles.test.cjs` | 1 | FAIL (correct): `Cannot find module './gateway-roles.cjs'` |
| GREEN (roles) | `node --test gateway-roles.test.cjs boundary.repo.test.cjs` | 0 | PASS (correct): 87 tests |
| RED (transport, guard) | `node --test gateway-transport.test.cjs gateway-network.repo.test.cjs` | 1 | FAIL (correct): `Cannot find module './gateway-transport.cjs'`, and the real-scan cases that need the transport fail (5 failed, 28 passed: the controls and the no-offender scan pass without it) |
| GREEN (transport, guard) | the four scoped test files | 0 | PASS (correct): 155 tests |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (roles resolve from env; unusable URL skips with a variable-named reason that never repeats a value; escalation skipped while off; default transport cannot connect under node --test, refuses port 8080 and leaks nothing; the repo guard fails on a net-module require, a fetch outside the transport or the OpenAI paths outside the gateway files)
- `rg -n 'process\.env' gateway-roles.cjs` prints nothing; the `8080` literal appears once in `gateway-transport.cjs` (the refusal rule)
- Gate failures: None

## Files Created/Modified

Created, all under `plugins/aoforge/aoforge/bin/lib/review/`: `__fixtures__/gateway-fixtures.cjs`, `gateway-roles.cjs`, `gateway-roles.test.cjs`, `gateway-transport.cjs`, `gateway-transport.test.cjs`, `gateway-network.repo.test.cjs`. Nothing modified.

## Decisions Made

- `resolveRole` returns `host: null` and `env: { url: null, api_key: null }` when a configured host is not a host name (the recovery path of the TRD), so no unvalidated config text reaches a result.
- The transport honours `Content-Type` supplied by the caller in any letter case instead of sending a second one.
- A header value is scrubbed from results only when the header name looks like a credential (`auth|key|token|secret|cookie|credential`), so a plain `content-type` value is never replaced inside an error detail.
- The timeout is capped at 2^31-1 ms (setTimeout fires immediately beyond it).

## Deviations from Plan

None - TRD executed exactly as written. Three additions beyond the test list, all inside the TRD's own intent: a transport refusal for a URL that carries credentials (a real `fetch` rejects those with a message that would repeat the URL), a `Content-Length` pre-check for the 8 MiB cap, and the broader `shell-http` match noted under key decisions.

## Issues Encountered

- `npm test` in the worktree ran alongside the other wave-1 executors' full test runs, so it took 23.8 minutes instead of the usual 6.5.
- The full run reports 12 failures, none in a file this TRD created or in `boundary.repo.test.cjs`:
  - 9 in the watcher and daemon suites (`aoforge-watch start`, `multi-project CLI`, `handoff pipeline - end-to-end`, `LK-2`) and 1 in `watcher-shell` (`W-3 fish`, a 600 s timeout). The worktree has no `node_modules` (no `node-pty`) and the machine was loaded by sibling test runs; the same suites skip their PTY cases with `# node-pty unavailable`. Environmental, not attributed to this TRD.
  - 1 in `stack init against the real fleet` (`trades: new conflict: test: committed npx vitest --run vs draft npm test`), which reads repositories outside this checkout. Unrelated to the review family.
  - 1 in `E2E1: SELF-TEST - reconcile dry-run against this repo ROADMAP` (`trd_summary_exists`: 85-01 has a SUMMARY but its ROADMAP row is unticked). It is the expected state between posting the SUMMARY and `trd finalize` and clears once `roadmap update-job-progress` ticks the row; see Next Objective Readiness for the re-run.

## User Setup Required

None. Nothing connects anywhere until 85-06 wires `AOFORGE_LLM_<HOST>_URL` into the gateway.

## Next Objective Readiness

85-06 (gateway core) can require `gateway-roles.cjs` and `gateway-transport.cjs` and inject `fakeTransport` from the fixtures. 85-06 reads `process.env` at the gateway edge and passes it to `resolveRole`; the transport already defaults to it.

## Self-Check: PASSED

- All six created files FOUND under `plugins/aoforge/aoforge/bin/lib/review/`.
- All five task commits FOUND: 65f1326f, 28cda87e, 5716ce94, 32dc2832, 59c3cadc.
- Working tree clean before the SUMMARY post.
