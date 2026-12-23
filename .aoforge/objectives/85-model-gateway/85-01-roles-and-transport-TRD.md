---
objective: 85-model-gateway
trd: "01"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-roles.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-transport.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs
autonomous: true
requirements: [GW-01]
must_haves:
  truths:
    - "Each of the six roles (triage, reviewer, refuter, ui-loop, grounding, escalation) resolves to a host, an endpoint and an optional key read from AOFORGE_LLM_<HOST>_URL / _API_KEY in the environment it is given"
    - "A role whose endpoint variable is unset or unusable (not http/https, carries credentials, port 8080, query or fragment) resolves to status skipped with a reason that names the variable and never repeats its value"
    - "Escalation resolves to skipped while review.escalation.enabled is false, so nothing leaves the machine by default"
    - "The default transport makes no connection under node --test unless a fetch implementation is injected, never throws, refuses port 8080 and never puts the URL or the Authorization header into a result"
    - "A repo test fails when any review module other than gateway-transport.cjs calls fetch, requires http/https/net/tls/dgram/http2/undici, or (outside the gateway files) spells /v1/chat/completions or /v1/models"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs
      provides: "fakeTransport, fakeFetch, chat/models response builders, transport result builders, gatewayEnv, reviewConfig, PLANTED_KEY, FIXTURE_URLS"
      min_lines: 120
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs
      provides: "GATEWAY_ROLES, ESCALATION_HOST, resolveRole, checkEndpointUrl"
      exports: ["GATEWAY_ROLES", "ESCALATION_HOST", "resolveRole", "checkEndpointUrl"]
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs
      provides: "request(req, deps): the only network code of the review family"
      exports: ["request", "NETWORK_DISABLED"]
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs
      provides: "the GW-01 network guard with sensitivity controls"
      min_lines: 60
  key_links:
    - from: "gateway-roles.cjs resolveRole"
      to: "review/config.cjs endpointEnv + ROLES"
      via: "require('./config.cjs')"
      pattern: "endpointEnv"
    - from: "gateway-transport.cjs request"
      to: "globalThis.fetch (or deps.fetchImpl)"
      via: "NODE_TEST_CONTEXT guard before any fetch"
      pattern: "NODE_TEST_CONTEXT"
    - from: "gateway-network.repo.test.cjs"
      to: "every non-test .cjs under lib/review/ plus lib/model-gateway.cjs and lib/gh-review.cjs when present"
      via: "recursive walk + comment-stripped regex scan"
      pattern: "gateway-transport"
---

# TRD 85-01: Role routing, the transport and the network guard

<objective>
Give the model gateway its two lowest layers and the guard that keeps them the only way out: role resolution from the
runner environment (`gateway-roles.cjs`), the one module allowed to open a connection (`gateway-transport.cjs`), and a
repo test that fails when any other review module talks to the network. Also build the shared hand-made fixtures every
later gateway TRD (85-06 to 85-09) uses.

Purpose: GW-01. "The gateway is the only module that calls a model ... behind an injectable transport, and `npm test`
never touches a network." Routing by role and the no-network guarantee are the base the rest of objective 85 stands on.
Output: fixtures, two modules with tests, one repo guard.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/review/
├── __fixtures__/gateway-fixtures.cjs   ← CREATE (shared by 85-06..85-09)
├── gateway-roles.cjs                   ← CREATE
├── gateway-roles.test.cjs              ← CREATE
├── gateway-transport.cjs               ← CREATE
├── gateway-transport.test.cjs          ← CREATE
└── gateway-network.repo.test.cjs       ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.5 Model gateway, §9 Models, §10 Model access, §11 Security)
@plugins/aoforge/aoforge/bin/lib/review/config.cjs (ROLES, DEFAULTS, endpointEnv: the variable NAMES; the gateway reads the values)
@plugins/aoforge/aoforge/bin/lib/decision-transport.cjs (pattern only, NEVER require it: test-context guard, never-throw result shape, refused port)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/decision-fixtures.cjs (pattern for a hand-built fixture module and fakeTransport)
@plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (header: what review code may require)
</context>

<embedded_context>

<codebase_examples>
Module header and export style (review/config.cjs):
```js
'use strict';

/**
 * review/config.cjs — objective 84, TRD 84-04 (FND-08)
 * ...
 *   validateReviewSection(section) -> {config, errors}                     pure; `section` is the parsed value
 *   endpointEnv(host) -> {url, api_key}                                    the two variable NAMES for a host
 */
const fs = require('fs');
...
module.exports = { DEFAULTS, ROLES, ESCALATION_TRIGGERS, validateReviewSection, readReviewConfig, endpointEnv };
```
`endpointEnv('review')` -> `{ url: 'AOFORGE_LLM_REVIEW_URL', api_key: 'AOFORGE_LLM_REVIEW_API_KEY' }`; it throws a
TypeError for a non-host name. `ROLES` is `['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding']`; DEFAULTS hosts are
`ui, review, review, ui, ui`; models default to `''`. `config.escalation` is `{ enabled, triggers, max_hunks }` (no host
or model: escalation's model selection is objective 88).

The decision transport's never-throw result and test guard (copy the shape, do not import):
```js
function failure(error, timedOut = false) {
  return { ok: false, status: 0, json: null, error, timedOut, ms: 0 };
}
function testContext(env) { return Boolean(env && env.NODE_TEST_CONTEXT); }
...
if (!deps.spawnSyncImpl && testContext(env)) return fakeResponse(...);   // seam lifts the guard
```
Its child catches fetch errors like this (useful for the error code):
```js
const timedOut = ac.signal.aborted || (e && e.name === 'AbortError');
const cause = e && e.cause;
const code = cause && (cause.code || (Array.isArray(cause.errors) && cause.errors[0] && cause.errors[0].code));
```
Test file header style: `'use strict';`, a doc comment naming objective/TRD/requirement, `const { describe, test } =
require('node:test'); const assert = require('node:assert/strict');`, temp dirs cleaned in `afterEach`.
</codebase_examples>

<anti_patterns>
- Requiring `lib/decision-transport.cjs` or `decision-config.cjs`: the boundary guard refuses it and the decision client
  is loopback-only by design. Copy the patterns.
- Echoing an endpoint URL or a key in a reason, error or result. Reasons name the VARIABLE (`AOFORGE_LLM_REVIEW_URL`),
  never its value: a URL may carry credentials and the reason reaches CI logs.
- Reading `process.env` inside `resolveRole`: take `env` as a parameter (default only at the gateway's edge, 85-06).
- A transport that rejects its promise. Every failure is a resolved `{ ok: false, ... }`.
- Calling `globalThis.fetch` before the test-context check: the guard must run first, so a forgotten injection in a test
  still cannot connect.
</anti_patterns>

<error_recovery>
- Node 16 has no global fetch (package.json engines is `>=16.7.0`): the transport answers
  `fetch is not available (Node 18 or newer is needed)` instead of throwing.
- `new URL()` throws on garbage: wrap it; an unparseable endpoint is `not a URL`.
- If the network guard flags a legitimate line (for example a comment that says "fetch("), strip comments before the
  scan rather than adding an exception.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency.
- Never port 8080 anywhere. Fixture endpoints are TEST-NET-1 with ports 9301 (review), 9302 (ui), 9303 (escalation):
  never 8091 or 11434 in a fixture. No names, emails, home paths, private hosts or real keys; the planted key is
  `sk-test-not-a-real-key`; any path in a fixture is under `/Users/example`.
- Boundary guard: review code may require Node built-ins, `lib/review/*`, `bin/vendor/`, the siblings and ALLOWED; no
  `.claude` literal; no compat home builders. `__fixtures__/` and `*.test.cjs` are outside its scan.
- Stack-neutrality guard: no `flutter|dart|maestro|playwright|pubspec|browser_` anywhere in core files.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only (no generated data); no property-based testing; no `.feature` files.
- `node --test` sets `NODE_TEST_CONTEXT` in each test process; that is what the transport guard reads.
</gotchas>

## Test list

Fixtures (Task 1) are exercised through the tests below; no separate fixture test.

`gateway-roles.test.cjs`:
1. `GATEWAY_ROLES` is exactly `triage, reviewer, refuter, ui-loop, grounding, escalation` (config ROLES then escalation).
2. With `gatewayEnv()` and `reviewConfig()`, `reviewer` resolves to `{ ok: true, host: 'review', baseUrl:
   'http://192.0.2.10:9301', apiKey: <review key>, model: 'reviewer-model', env: { url: 'AOFORGE_LLM_REVIEW_URL', ... } }`;
   `triage` resolves to host `ui`.
3. A role re-hosted in config (`models.refuter.host = 'cpu-box'`) reads `AOFORGE_LLM_CPU_BOX_URL`.
4. Unset URL variable -> `{ ok: false, status: 'skipped', reason }` naming `AOFORGE_LLM_UI_URL`.
5. Missing key with a URL set -> ok, `apiKey: null` (a key is optional).
6. `checkEndpointUrl`: `http://192.0.2.10:9301/` and `.../v1` and `.../v1/` normalise to `http://192.0.2.10:9301`;
   `https://192.0.2.30:9303/gw` keeps its path `/gw`; refused with a reason each: `ftp://192.0.2.10`, `not a url`,
   `http://user:pw@192.0.2.10:9301`, `http://192.0.2.10:8080`, `http://192.0.2.10:9301/?a=1`, `http://192.0.2.10:9301/#x`.
7. A refused URL's reason names the variable and contains neither the URL nor `pw` nor the planted key.
8. Escalation with `escalation.enabled: false` -> skipped, reason says escalation is off and nothing leaves the machine;
   with `enabled: true` and `AOFORGE_LLM_ESCALATION_URL` set -> ok, host `escalation`, model `''`.
9. An unknown role (`critic`) throws a TypeError listing GATEWAY_ROLES.
10. `resolveRole` reads only the `env` it is given (same result with `process.env` holding a different URL).

`gateway-transport.test.cjs` (fake fetch injected unless the case says otherwise):
11. Without `fetchImpl`, under node --test: `{ ok: false, status: 0, error: NETWORK_DISABLED }`, and a
    `globalThis.fetch` stub that throws on call was not called.
12. POST with a JSON body: fake fetch sees `method`, `content-type: application/json`, the serialised body, the caller's
    `authorization` header and `redirect: 'error'`; a 200 JSON reply -> `{ ok: true, status: 200, json }`.
13. HTTP 500 with `{ error: { message: 'model failed to load' } }` -> `ok: false`, `error: 'HTTP 500: model failed to load'`.
14. A 200 non-JSON body -> `ok: false`, `error: 'response is not JSON'`.
15. A fetch rejection with `cause.code = 'ECONNREFUSED'` -> `{ ok: false, status: 0, error: 'ECONNREFUSED' }`.
16. A fetch that waits on the abort signal with `timeoutMs: 20` -> `timedOut: true`, `error: 'timeout after 20 ms'`.
17. Refused without calling fetch: method `DELETE`, URL with port 8080, `file:///Users/example/x`, a non-object request.
18. No failure result (cases 13-17) contains the URL or the planted key from the authorization header.
19. A body over the size cap -> `ok: false`, error names the cap.
20. `fetchImpl` absent and not under test, with `globalThis.fetch` undefined -> the Node 18 message (simulate by
    passing `env: {}` and temporarily deleting `globalThis.fetch`, restored in `finally`).

`gateway-network.repo.test.cjs`:
21. Controls (synthetic sources through the checker): `require('node:https')` in `review/x.cjs` fails;
    `require('http')` fails; `fetch(url)` in `review/x.cjs` fails; `fetch(url)` in `review/gateway-transport.cjs` passes;
    `'/v1/chat/completions'` in `review/judge.cjs` fails and in `review/gateway-ask.cjs` / `model-gateway.cjs` passes;
    a `// fetch(` comment passes; `'curl'` as a string literal fails.
22. Real scan: every non-test `.cjs` under `lib/review/` (any depth, `__fixtures__` excluded) plus
    `lib/model-gateway.cjs` and `lib/gh-review.cjs` when present yields no offenders, and the scan saw
    `gateway-transport.cjs` and found its `fetch` call (proves the scan reaches it).

<tasks>

<task type="auto">
  <name>Task 1: Shared gateway fixtures (hand-built)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs</files>
  <action>
Create the fixture module (Node built-ins only, not a test file; header lists every builder; "every value is written by
hand: no model writes or paraphrases a fixture"). Builders:

- `PLANTED_KEY = 'sk-test-not-a-real-key'`; `FIXTURE_URLS = { review: 'http://192.0.2.10:9301', ui:
  'http://192.0.2.20:9302', escalation: 'https://192.0.2.30:9303' }`.
- `gatewayEnv(spec)`: default `{ review: true, ui: true }`. Per host: `true` -> URL from FIXTURE_URLS plus key
  `${PLANTED_KEY}-${host}`; a string -> that URL, no key; `{ url, key }` -> as given (either may be omitted); `false` or
  absent -> no variables. Variable names are written literally (`AOFORGE_LLM_REVIEW_URL`, ...); for any other host,
  upper-case it and map `-` to `_`.
- `reviewConfig(over)`: a `readReviewConfig`-shaped object written out by hand (not read from config.cjs DEFAULTS so a
  drift shows): `enabled: true, required: false, ignore: [], max_findings: 10`, models `triage: {host:'ui', model:
  'ui-model'}`, `reviewer: {host:'review', model:'reviewer-model'}`, `refuter: {host:'review', model:'refuter-model'}`,
  `'ui-loop': {host:'ui', model:'ui-model'}`, `grounding: {host:'ui', model:'grounding-model'}` (triage and ui-loop share
  one model on purpose, as in proposal §9), `targets`, `escalation: { enabled: false, triggers: [...4], max_hunks: 5 }`,
  `errors: []`. `over.models.<role>` merges per role; other keys merge one level deep.
- Response bodies: `usage(prompt, completion)`; `modelsList(ids)` -> `{ object: 'list', data: [{ id, object: 'model' }] }`;
  `chatText(text, { usage, finishReason = 'stop' })` -> `{ id: 'chatcmpl-fixture', object: 'chat.completion', choices:
  [{ index: 0, finish_reason, message: { role: 'assistant', content: text } }], usage }`; `chatJson(value, opts)` =
  chatText(JSON.stringify(value)); `chatToolCall(name, args, opts)` -> message `{ role: 'assistant', content: null,
  tool_calls: [{ id: 'call_1', type: 'function', function: { name, arguments: string args verbatim or JSON.stringify } }] }`.
- Transport results (the gateway-transport result shape): `ok(json, { ms = 5 })`, `httpError(status, json)`,
  `unreachable(code = 'ECONNREFUSED')`, `timedOut(ms)`.
- `fakeTransport(routes)` -> `{ request, calls }`. `request(req)` is async; it records `{ method, url, headers, body }`
  (body parsed when a string) in `calls`, then looks up `${method} ${url}` and falls back to `${method} ${pathname}`. A
  route is a result object, an array (a queue, consumed in order; an exhausted queue answers
  `unreachable('FAKE_SCRIPT_EXHAUSTED')`), or a function `(req, callIndex) => result | Promise<result>` (concurrency tests
  return a deferred promise). An unknown route answers `unreachable('NO_FAKE_ROUTE')`.
- `deferred()` -> `{ promise, resolve, reject }`.
- `fakeFetch(script)` for transport tests: an async `fetch(url, init)` that records calls; script entries are
  `{ status, body (string or object), headers }`, `{ reject: { code } }` (throws `TypeError('fetch failed')` with `cause:
  { code }`), or `{ hang: true }` (a promise that rejects with an `AbortError` when `init.signal` aborts). Returns a
  Response-like `{ ok, status, headers: { get }, text: async () => string }`.
Commit: `test(85-01): shared hand-built gateway fixtures`.
  </action>
  <verify>node -e "const f=require('./plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs'); const e=f.gatewayEnv(); if(!e.AOFORGE_LLM_REVIEW_URL.includes('192.0.2.10:9301')) process.exit(1); console.log(Object.keys(f).join(','))"  (exit 0); rg -n -e ':8080' -e ':8091' -e ':11434' plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs  (no output)</verify>
  <done>The module loads with Node built-ins only and exports every builder above; no refused port or personal data in it.</done>
  <recovery>If a later task needs another builder, add it here in the same commit series; never inline a real host or key.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: gateway-roles.cjs (role routing from env)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-roles.test.cjs</files>
  <action>
RED: Test list 1-10; run (module missing). Commit `test(85-01): failing tests for gateway role routing`.

GREEN: `gateway-roles.cjs` (requires only `./config.cjs`). Header: objective 85, TRD 85-01, GW-01; "names the endpoint
of each role; reads only the env it is handed; reasons name variables, never values".

```js
const { ROLES, DEFAULTS, endpointEnv } = require('./config.cjs');
const ESCALATION_HOST = 'escalation';
const GATEWAY_ROLES = Object.freeze([...ROLES, 'escalation']);

// checkEndpointUrl(value) -> { ok: true, baseUrl } | { ok: false, why }   (why never contains value)
//   parse with new URL (catch -> 'not a URL'); protocol http:|https: else 'not http or https';
//   username or password -> 'carries credentials; put the key in the _API_KEY variable';
//   port '8080' -> 'port 8080 is never used for a model server'; search or hash -> 'has a query or fragment';
//   baseUrl = origin + pathname without trailing '/' and without a final '/v1'.

// resolveRole(role, { config, env }) ->
//   { ok: true, role, host, model, baseUrl, apiKey, env: { url, api_key } }
//   { ok: false, role, host, status: 'skipped', reason, env: { url, api_key } }
//   role not in GATEWAY_ROLES -> throw TypeError(`unknown gateway role "<role>"; roles: ...`)
```
Rules: host = `ESCALATION_HOST` for escalation, else `config.models[role].host` (fall back to `DEFAULTS.models[role]`
when config or the entry is missing). Escalation with `!(config.escalation && config.escalation.enabled)` -> skipped,
reason `escalation is off for this repo (review.escalation.enabled is false); nothing leaves the machine`. Unset or empty
URL -> `<URL var> is not set`. Refused URL -> `<URL var> is not a usable endpoint: <why>`. `apiKey` =
`env[api_key var]` when a non-empty string, else `null`. `model` = `''` for escalation, else the configured model
(`''` means "use the only model the host serves", decided at health time in 85-06). Return frozen objects.

Run GREEN plus `boundary.repo.test.cjs`. Commit `feat(85-01): gateway role routing from env`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-roles.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-10 pass; six roles resolve or skip with variable-named reasons; no value is ever echoed.</done>
  <recovery>If `endpointEnv` throws for a configured host, the config was not validated: treat it as skipped with reason
`review.models.<role>.host is not a host name`, and add a test.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: gateway-transport.cjs and the network guard</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-transport.test.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs</files>
  <action>
RED: Test list 11-22; run. Commit `test(85-01): failing tests for the gateway transport and network guard`.

GREEN transport (Node built-ins only; header: "the only network code of the review family; GW-01"):

```js
const NETWORK_DISABLED = 'network disabled under node --test';
const MAX_BODY_BYTES = 8 * 1024 * 1024;
// request({ method, url, headers, body, timeoutMs }, { env = process.env, fetchImpl, now = Date.now } = {})
//   -> Promise<{ ok, status, json, text, error, timedOut, ms }>   never rejects
// 1. validate: object; method GET|POST; URL http/https and not port 8080 (else 'request refused: ...', fetch not called)
// 2. if (!deps.fetchImpl && env && env.NODE_TEST_CONTEXT) return failure(NETWORK_DISABLED)   // BEFORE touching fetch
// 3. const f = deps.fetchImpl || globalThis.fetch; missing -> failure('fetch is not available (Node 18 or newer is needed)')
// 4. AbortController + setTimeout(timeoutMs, default 300000); fetch(url, { method, headers: { ...json content-type when
//    body, ...req.headers }, body: JSON.stringify(body), signal, redirect: 'error' })
// 5. text = await res.text(); > MAX_BODY_BYTES (Buffer.byteLength) -> failure('response larger than 8 MiB')
// 6. parse JSON; !res.ok -> error 'HTTP <status>' + (': ' + first line of json.error.message || json.error, <= 160 chars)
//    when present; ok but not JSON -> error 'response is not JSON'
// 7. catch: timedOut -> 'timeout after <n> ms'; else cause code (ECONNREFUSED, ENOTFOUND, ...) or first line of message
// 8. clearTimeout in finally; `text` kept to its first 2000 chars for diagnostics; ms from deps.now
```
The URL and headers never enter `error` or `text`.

GREEN guard `gateway-network.repo.test.cjs` (house style of `stack-neutrality.repo.test.cjs`): a `checkSource(source,
rel)` function -> offenders `[{ rule, line }]` over the source with `//` and `/* */` comments blanked (keep line
numbers). Rules: `net-module` (require of `http|https|net|tls|dgram|http2|undici`, with or without `node:`), `fetch`
(`(?<![\w$.])fetch\s*\(` or `globalThis.fetch`, allowed only in `review/gateway-transport.cjs`), `model-path`
(`/v1/chat/completions` or `/v1/models` in a string, allowed only in `model-gateway.cjs` and `review/gateway-*.cjs`),
`shell-http` (a string literal that is exactly `curl` or `wget`). Controls (case 21) then the real scan (case 22).
Commit `feat(85-01): gateway transport and the network guard`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-transport.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 11-22 pass; under node --test the default transport cannot connect; only gateway-transport.cjs calls fetch.</done>
  <recovery>If the guard trips on an existing review module (84's vendor.cjs, packs.cjs), read the hit: a real network
call is a finding to report in the SUMMARY, not something to allow silently; a false positive (for example a word inside
a regex) gets a narrower pattern plus a control proving the rule still bites.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-roles.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-transport.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling (85-02..85-05) still in progress is reported, not fixed here.
- `rg -n 'process\.env' plugins/aoforge/aoforge/bin/lib/review/gateway-roles.cjs` prints nothing.
- `rg -n -e '8080' plugins/aoforge/aoforge/bin/lib/review/gateway-transport.cjs` shows only the refusal rule.
</verification>

<success_criteria>
- GW-01 (part): six roles route to env endpoints behind an injectable transport; the transport is the only network code
  and cannot connect under node --test; a repo guard keeps it that way.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-01-SUMMARY.md` (through `aof-tools summary post`),
listing the fixture builders and their signatures for 85-06..85-09, and the transport result shape.
</output>
