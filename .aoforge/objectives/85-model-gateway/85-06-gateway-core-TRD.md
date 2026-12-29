---
objective: 85-model-gateway
trd: "06"
type: standard
wave: 2
depends_on: ["85-01", "85-02", "85-03", "85-04", "85-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
  - plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs
autonomous: true
requirements: [GW-01, GW-02, GW-03, GW-04, GW-05, GW-06]
must_haves:
  truths:
    - "createGateway routes each role to its env endpoint through an injected transport; with the fake transport no test opens a connection"
    - "A host is health-checked (GET /v1/models) once per run before work; an unreachable, refusing or malformed host marks every role on it skipped with a reason naming the variable, never ok"
    - "A host that drops mid-run fails the call in flight as an error and skips later calls on that host with the reason"
    - "ask sends response_format json_schema with a flat schema (also embedded in the system prompt), repairs the reply, validates it with json-schema-lite, retries once with the reason, then reports malformed or schema"
    - "A non-flat schema is refused before any request"
    - "Two concurrent calls to one host, from one gateway or from two gateways sharing a lock directory, never overlap; calls to different hosts do"
    - "Every call, retry, repair, skip, lock wait and swap reaches the ledger, and report() states per-role wall time and tokens"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
      provides: "createGateway: resolve, health, preflight, complete, ask, withHostLock, lastModel, report, formatReport"
      exports: ["createGateway"]
      min_lines: 250
    - path: plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs
      provides: "health, routing, complete, lock serialisation and ask repair/retry tests over the fake transport"
      min_lines: 300
  key_links:
    - from: "model-gateway.cjs complete"
      to: "review/gateway-transport.cjs request (default) or opts.transport.request"
      via: "POST <base>/v1/chat/completions inside withHostLock"
      pattern: "/v1/chat/completions"
    - from: "model-gateway.cjs health"
      to: "GET <base>/v1/models"
      via: "cached promise per host"
      pattern: "/v1/models"
    - from: "model-gateway.cjs withHostLock"
      to: "review/gateway-lock.cjs createHostLock"
      via: "AsyncLocalStorage map of held hosts (re-entrant per async chain)"
      pattern: "AsyncLocalStorage"
    - from: "model-gateway.cjs ask"
      to: "gateway-schema responseFormat/schemaPrompt/validateValue + gateway-repair repairJson"
      via: "lint, request, repair, validate, retry once"
      pattern: "repairJson"
    - from: "model-gateway.cjs"
      to: "review/gateway-ledger.cjs createLedger"
      via: "start/finish/skip/lockWait/hostStatus on every path"
      pattern: "ledger\\.(start|skip|finish)"
---

# TRD 85-06: The gateway core (`lib/model-gateway.cjs`)

<objective>
Assemble the wave-1 pieces into the one module that calls a model: `createGateway` resolves roles from the env, health
checks each host once before work, sends OpenAI-compatible chat requests through the injected transport under the
per-host lock, and turns every outcome into `ok`, `skipped` or `error` in the ledger. On top of the raw `complete` call
it builds `ask`: a flat schema as `response_format` and in the system prompt, the repair shim, json-schema-lite
validation and exactly one retry.

Purpose: GW-01 (the gateway is the only caller, behind an injectable transport), GW-02 (flat `json_schema` requests,
validated replies), GW-03 (repair or retry once, then report), GW-04 (health before work; a down host is `skipped` with
the reason), GW-05 (calls to one host serialise under the TTL lock), GW-06 (every call reaches the ledger). The
tool-loop session (85-07) and the batch runner (85-08) build on `complete`, `withHostLock` and `lastModel`.
Output: `lib/model-gateway.cjs` and its test.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/85-model-gateway/85-01-SUMMARY.md (fixtures, resolveRole, transport result shape)
@.aoforge/objectives/85-model-gateway/85-02-SUMMARY.md (responseFormat, toolDefinition, schemaPrompt, validateValue, lintFlatSchema)
@.aoforge/objectives/85-model-gateway/85-03-SUMMARY.md (repairJson)
@.aoforge/objectives/85-model-gateway/85-04-SUMMARY.md (createHostLock, resolveLockDir, fakeClock/fakeSleep, writeLockRecord)
@.aoforge/objectives/85-model-gateway/85-05-SUMMARY.md (ledger API and report keys)
@plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
@docs/PROPOSAL-pr-review.md (§6.5, §9, §10)
</context>

<embedded_context>

<codebase_examples>
What the sibling may require (boundary guard): Node built-ins and `./review/*`, so:
```js
const { AsyncLocalStorage } = require('node:async_hooks');
const { GATEWAY_ROLES, resolveRole } = require('./review/gateway-roles.cjs');
const defaultTransport = require('./review/gateway-transport.cjs');
const { lintFlatSchema, responseFormat, schemaPrompt, validateValue } = require('./review/gateway-schema.cjs');
const { repairJson } = require('./review/gateway-repair.cjs');
const { resolveLockDir, createHostLock } = require('./review/gateway-lock.cjs');
const { createLedger, formatReport } = require('./review/gateway-ledger.cjs');
```
Request body (OpenAI-compatible; llama-server and LM Studio both accept it):
```js
{ model, messages, temperature: 0, seed: 0, max_tokens: 2048, stream: false,
  response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } } }   // ask only
// tool mode (85-07): tools: [{ type: 'function', function: { name, description, parameters } }], tool_choice
```
Reply read: `json.choices[0].message` (`content`, `tool_calls`), `json.choices[0].finish_reason`, `json.usage`.
Health reply: `{ object: 'list', data: [{ id: 'reviewer-model', object: 'model' }, ...] }`.
</codebase_examples>

<anti_patterns>
- Reading `process.env` anywhere but the `createGateway` default parameter.
- Retrying a transport failure or a skipped role. Only malformed and schema failures get the one retry; a timeout on a
  27B model already cost minutes.
- Holding the lock during the health check: `GET /v1/models` loads no model, and holding it would serialise preflight.
- A non-re-entrant lock: 85-08 holds a host's lock across a model group and calls `ask` inside it. Track held hosts in
  an `AsyncLocalStorage` store per gateway, so a nested call in the same async chain reuses the lock while a concurrent
  call (a different chain) waits.
- Putting the URL, the key or a reply body into a reason. Reasons name host and variable: `host review
  (AOFORGE_LLM_REVIEW_URL): unreachable (ECONNREFUSED)`.
- Turning anything into `pass`. Outcomes are `ok | skipped | error`; preflight states are `ready | skipped`.
</anti_patterns>

<error_recovery>
- A lock directory that `resolveLockDir` refuses is a configuration error: `createGateway` throws a TypeError with the
  reason (early and loud), rather than letting every call skip.
- If a concurrency test hangs, a deferred was never resolved or the fake sleep does not yield: resolve the first call's
  deferred before awaiting the second, and give each concurrency test a `{ timeout: 5000 }` option so a hang fails.
- If the boundary guard flags a require, the module reached outside `./review/` or ALLOWED: fix the require.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- `lib/model-gateway.cjs` is a review sibling: the boundary guard scans it (no `.claude` literal, no compat builders, no
  `lib/decision-*.cjs`), and the 85-01 network guard allows it to spell `/v1/models` and `/v1/chat/completions` but not
  to call `fetch`.
- Tests pass `lockDir` from `makeLockDir()`, a fake clock and sleep, and the fake transport; no test may rely on the
  default transport (it refuses under node --test anyway).
- `gateway-fixtures.cjs` is modified only to add builders this TRD needs; 85-07 and 85-08 run in parallel next and must
  not edit it, so add anything they will obviously need too (for example `chatToolCall` is already there).
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`. No CLI verb in this objective.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Setup per test: `fakeTransport` routes, `gatewayEnv()`, `reviewConfig()`, `makeLockDir()`, `fakeClock()`/`fakeSleep()`;
`createGateway({ config, env, transport, now: clock.now, sleep, lockDir })`. Review serves `reviewer-model` and
`refuter-model`; ui serves `ui-model` and `grounding-model` unless a case says otherwise.

Health and routing (Task 1):
1. `createGateway({})` without `config` throws a TypeError; a refused `lockDir` (a path with a `.aoforge` segment)
   throws a TypeError naming the rule.
2. `gateway.roles` is the six roles; `resolve('reviewer')` is cached (same object twice).
3. `health('review')` issues `GET http://192.0.2.10:9301/v1/models` with `authorization: Bearer <review key>` and
   timeout 5000; up with the model ids; a second call and two concurrent calls issue no further request.
4. Down reasons: unreachable -> `host review (AOFORGE_LLM_REVIEW_URL): unreachable (ECONNREFUSED)`; timeout ->
   `... health check timed out after 5000 ms`; 401 -> `... HTTP 401: the host refused the key in
   AOFORGE_LLM_REVIEW_API_KEY`; 500 -> `... HTTP 500`; 200 `{}` -> `... GET /v1/models did not return a model list`.
5. `preflight(['reviewer', 'refuter', 'triage'])` with ui unreachable -> reviewer and refuter `{ status: 'ready', host,
   model }`, triage `{ status: 'skipped', host: 'ui', reason }`; the report shows host ui down and triage skipped with
   that reason (one skip per role from preflight, however often preflight runs).
6. Model selection: configured but not served -> skipped `model reviewer-model is not served by host review`; `''`
   with one served model -> ready with it; `''` with two -> skipped `no model set for role reviewer
   (review.models.reviewer.model) and host review serves 2 models`.
7. Unset `AOFORGE_LLM_UI_URL` -> ui roles skipped naming it; no request to any ui URL. Escalation disabled -> skipped,
   no request.
8. No result, reason or report (JSON or `formatReport`) contains the planted key or a fixture URL.

`complete`, lock and ledger (Task 2):
9. `complete({ role: 'reviewer', messages })` -> one POST to `.../v1/chat/completions` with body `{ model:
   'reviewer-model', messages, temperature: 0, seed: 0, max_tokens: 2048, stream: false }` and the auth header; returns
   `{ status: 'ok', role, host, model, message, finishReason, usage, ms }`; the ledger shows one reviewer call with
   tokens and a swap on host review.
10. A skipped role -> `{ status: 'skipped', reason }`, no POST, a ledger skip.
11. `responseFormat` or a tool whose schema fails `lintFlatSchema` -> `{ status: 'error', kind: 'refused' }`, no POST.
12. HTTP 500 -> `kind: 'http'`, reason `HTTP 500: ...`; timeout -> `kind: 'timeout'`; no `choices` -> `kind: 'malformed'`.
13. Unreachable mid-run (health ok, POST answers `unreachable()`) -> that call `kind: 'http'`; a following refuter call
    -> skipped `host review (AOFORGE_LLM_REVIEW_URL): became unreachable during the run (ECONNREFUSED)`, no POST; the
    report shows host review down.
14. Two concurrent `complete` calls on host review (POST route returns a `deferred()` promise per call): after letting
    the event loop run (several `sleep` ticks), exactly one POST was issued; resolving it lets the second POST start;
    both end `ok`; the report's `hosts.review.lock_wait_ms` is greater than 0.
15. The same with two gateways sharing one `lockDir` (two processes on one runner).
16. Concurrent calls to hosts review and ui both POST before either resolves.
17. `withHostLock('review', () => gateway.complete({ role: 'reviewer', messages }))` resolves `{ ok: true, value }` with
    one POST (re-entrant, no deadlock); no lock file remains afterwards.
18. Another owner's live lock (`writeLockRecord`) and `lock: { acquireTimeoutMs: 1000, pollMs: 250 }` -> `complete`
    resolves skipped `host review busy: lock not acquired within 1 s`, no POST; `withHostLock` resolves
    `{ ok: false, reason }` without running its function.
19. `lastModel('review')` is `refuter-model` after a reviewer call then a refuter call.

`ask` (Task 3), with the shipped `refuter-verdict` schema:
20. A clean reply -> `{ status: 'ok', value, repaired: false, attempts: 1 }`; the POST body carries `response_format`
    `{ type: 'json_schema', json_schema: { name: 'refuter_verdict', strict: true, schema } }` and a first system message
    that is the caller's `system` text, a blank line, then `schemaPrompt(schema)`.
21. A fenced or think-prefixed reply -> ok, `repaired: true`, `attempts: 1`; ledger `repaired: 1`.
22. Malformed then valid -> ok, `attempts: 2`; the second request ends with the assistant's raw reply (cut to 4000
    chars) and a user message `Your reply was not usable: <reason>. Reply again with only one JSON object that matches
    the schema.`; ledger `retries: 1`; `usage` and `ms` in the result are summed over both attempts.
23. Malformed twice -> `{ status: 'error', kind: 'malformed', attempts: 2, reason }`.
24. Schema-invalid twice (`decision: 'maybe'`) -> `kind: 'schema'`, reason names `decision`.
25. `finish_reason: 'length'` with a truncated body twice -> the reason says the reply was cut off (finish_reason length).
26. A tool call instead of content -> treated as malformed (`expected a JSON reply, got a tool call`), retried once.
27. A non-flat schema -> `kind: 'refused'`, no request; a down host -> skipped, no retry.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: createGateway, health checks and preflight</name>
  <files>plugins/aoforge/aoforge/bin/lib/model-gateway.cjs, plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs, plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs</files>
  <action>
RED: Test list 1-8 (add any fixture builder you need first, in its own commit). Commit `test(85-06): failing tests for
gateway routing and health checks`.

GREEN `lib/model-gateway.cjs` (header: objective 85, TRD 85-06, GW-01..GW-06; "the only module that calls a model;
outcomes are ok, skipped or error, never pass"; API list):

```js
// createGateway({ config, env = process.env, transport = defaultTransport, now = Date.now, sleep = realSleep,
//   lockDir, lock: { ttlMs, pollMs, acquireTimeoutMs } = {}, timeouts: { healthMs = 5000, callMs = 300000 } = {},
//   owner = `gateway-${process.pid}`, temperature = 0, seed = 0, maxTokens = 2048 }) -> gateway
// state: resolved (Map role -> resolveRole result), healthCache (Map host -> Promise<health>),
//        preflightSkips (Set role), ledger = createLedger({ now }), als = new AsyncLocalStorage()
// resolve(role)        -> resolveRole(role, { config, env }) memoised
// health(host)         -> Promise<{ host, status: 'up'|'down', models, reason? }>; one request per host per gateway
//                         GET `${baseUrl}/v1/models`, headers from the first resolved role on that host;
//                         ledger.hostStatus(host, ...)
// prepare(role)        -> { status: 'ready', role, host, model, baseUrl, headers } | { status: 'skipped', role, host, reason }
//                         resolve -> health -> selectModel (configured served | '' with exactly one served)
// preflight(roles = GATEWAY_ROLES) -> { [role]: { status: 'ready', host, model } | { status: 'skipped', host, reason } }
//                         a skipped role is recorded with ledger.skip once per gateway
```
The base URL of a host comes from the first role resolved to it; two roles with one host share it. Run GREEN plus
`boundary.repo.test.cjs` and `gateway-network.repo.test.cjs`. Commit `feat(85-06): gateway routing, health checks and
preflight`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-8 pass; a down or unconfigured host yields skipped roles with variable-named reasons; nothing leaks.</done>
  <recovery>If health caching double-requests under concurrency, cache the promise before awaiting it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: complete() under the per-host lock, with the ledger</name>
  <files>plugins/aoforge/aoforge/bin/lib/model-gateway.cjs, plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs</files>
  <action>
RED: Test list 9-19. Commit `test(85-06): failing tests for gateway calls and host serialisation`.

GREEN:
```js
// withHostLock(host, fn) -> Promise<{ ok: true, value } | { ok: false, reason }>
//   held = als.getStore(); held && held.has(host) -> { ok: true, value: await fn() }
//   lk = createHostLock({ dir, host, ...lockOpts, now, sleep, owner }); acq = await lk.acquire()
//   !acq.ok -> { ok: false, reason: acq.reason === 'timeout'
//                ? `host ${host} busy: lock not acquired within ${seconds} s` : `host ${host} lock failed: ${acq.detail}` }
//   ledger.lockWait(host, acq.waitedMs); next = new Map(held); next.set(host, lk)
//   try { return { ok: true, value: await als.run(next, fn) } } finally { lk.release() }
// complete({ role, messages, responseFormat, tools, toolChoice, maxTokens }, { inspect, retry } = {}) ->
//   (the second argument is for ask and the 85-07 session: inspect(message, finishReason) ->
//    { ok: true, value, repaired } | { ok: false, kind, reason } runs before ledger.finish, so a malformed reply is
//    recorded as an error call of that kind, a repaired one as repaired; retry marks the call as a retry)
//   p = await prepare(role); skipped -> ledger.skip(role, p.host, p.reason), return { status: 'skipped', role, host, reason }
//   lint responseFormat.json_schema.schema and every tools[i].function.parameters -> { status: 'error', kind: 'refused' }
//   r = await withHostLock(p.host, async () => {
//     host marked down meanwhile -> skipped; als.getStore().get(host).renew() lost -> error kind 'lock'
//     token = ledger.start(role, host, model)
//     res = await transport.request({ method: 'POST', url: `${baseUrl}/v1/chat/completions`, headers, body,
//                                     timeoutMs: callMs })
//     classify: res.ok && choices[0].message -> ok; timedOut -> 'timeout'; status 0 -> 'http' + markDown(host);
//               HTTP status -> 'http'; no choices -> 'malformed'
//     ok and inspect given -> i = inspect(message, finishReason); !i.ok -> error of i.kind (message kept on the outcome)
//     ledger.finish(token, { status, kind, usage, retry, repaired: i && i.repaired }); return the outcome
//     (ok outcome: { status: 'ok', ..., message, finishReason, usage, ms, inspected: i })  })
//   !r.ok -> ledger.skip(role, host, r.reason); skipped
// lastModel(host) -> ledger.lastModel(host); report() -> ledger.report(); formatReport() -> formatReport(report())
```
`markDown(host, code)` replaces the health cache entry with a resolved down result, reason `host <h> (<var>): became
unreachable during the run (<code>)`, and calls `ledger.hostStatus`. Usage is kept only when its fields are
non-negative integers. Run GREEN plus the guards. Commit `feat(85-06): gateway calls under the per-host TTL lock`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 9-19 pass; calls to one host never overlap within or across gateways; every outcome is in the ledger.</done>
  <recovery>If case 15 is flaky, both gateways must poll through the same fake sleep and clock; check that the second
gateway's acquire really polls (EEXIST path) and does not treat the live lock as expired.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: ask() with flat schemas, repair, validation and one retry</name>
  <files>plugins/aoforge/aoforge/bin/lib/model-gateway.cjs, plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs</files>
  <action>
RED: Test list 20-27 (load the schema with `loadModelSchema('refuter-verdict')`). Commit `test(85-06): failing tests
for schema-valid asks with repair and retry`.

GREEN:
```js
// ask({ role, messages, schema, schemaName = 'response', system = '', maxTokens }) ->
//   { status: 'ok', role, host, model, value, repaired, attempts, usage, ms }
//   | { status: 'skipped', ... } | { status: 'error', kind: 'refused'|'malformed'|'schema'|'http'|'timeout'|'lock', reason, attempts }
// 1. lintFlatSchema(schema) errors -> refused (no request); rf = responseFormat(schemaName, schema)
// 2. msgs = [{ role: 'system', content: (system ? system + '\n\n' : '') + schemaPrompt(schema) }, ...messages]
// 3. inspect(message, finishReason):
//      content not a string (a tool call came back) -> { ok: false, kind: 'malformed', reason: 'expected a JSON reply, got a tool call' }
//      p = repairJson(content); !p.ok -> kind 'malformed', reason p.reason (+ ' (finish_reason length: the reply was cut
//        off)' when finishReason === 'length')
//      errs = validateValue(p.value, schema); errs.length -> kind 'schema', reason the first three `${path}: ${msg}`
//      else { ok: true, value: p.value, repaired: p.repaired }
// 4. for attempt 1..2: out = await complete({ role, messages: msgs, responseFormat: rf, maxTokens },
//                                           { inspect, retry: attempt === 2 })
//      skipped, refused, http, timeout, lock -> return it as is (no retry)
//      ok -> return { status: 'ok', ..., value: out.inspected.value, repaired: out.inspected.repaired, attempts }
//      malformed or schema on attempt 1 -> msgs = [...msgs, { role: 'assistant', content: String(raw).slice(0, 4000) },
//        { role: 'user', content: `Your reply was not usable: ${reason}. Reply again with only one JSON object that
//        matches the schema.` }]
// 5. both failed -> { status: 'error', kind, reason, attempts: 2 }; usage and ms summed over the attempts
```
Run GREEN plus every gateway test. Commit `feat(85-06): schema-valid ask with repair and one retry`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 20-27 pass; a reply is ok only after repair and validation; at most two requests per ask; every failure
names its kind and reason.</done>
  <recovery>If the ledger's `finish` lacks a field this needs, do not edit `gateway-ledger.cjs` silently: make the
smallest addition with a test in `gateway-ledger.test.cjs`, record both files as a deviation in the SUMMARY, and keep
the report keys unchanged.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end.
- `rg -n "process\.env" plugins/aoforge/aoforge/bin/lib/model-gateway.cjs` shows only the `createGateway` default.
- `rg -n "fetch" plugins/aoforge/aoforge/bin/lib/model-gateway.cjs` prints nothing.
</verification>

<success_criteria>
- GW-01: every model call goes through `createGateway` behind an injectable transport; tests make no connection.
- GW-02: requests carry flat `json_schema` response formats; replies are validated with json-schema-lite.
- GW-03: malformed or schema-invalid replies are repaired or retried once, then reported.
- GW-04: a host is checked with `GET /v1/models` before work; a down host makes its roles `skipped` with the reason.
- GW-05: calls to one host serialise under the TTL lock, across gateways on one machine.
- GW-06: the ledger records every call; `report()` states per-role wall time and tokens.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-06-SUMMARY.md` (through `aof-tools summary post`),
listing the gateway API with outcome shapes, the reason strings, the lock re-entrancy rule and anything 85-07/85-08 must
call (complete, withHostLock, lastModel, preflight).
</output>
