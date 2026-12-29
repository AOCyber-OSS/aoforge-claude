---
objective: 85-model-gateway
trd: "05"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs
autonomous: true
requirements: [GW-06]
must_haves:
  truths:
    - "The ledger reports, per role, calls, ok, skipped, errors, retries, repairs, wall time and prompt/completion/total tokens, and per host its health, model swaps, models used and lock wait"
    - "Tokens a server did not report read as n/a (or partial), never as 0"
    - "Skipped roles carry their reasons into the report; no status in the report is ever 'pass'"
    - "formatReport renders a Markdown table a check-run summary can embed, with wall time in seconds and token counts per role"
    - "The report never contains an endpoint URL or an API key"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
      provides: "createLedger, formatReport"
      exports: ["createLedger", "formatReport"]
    - path: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs
      provides: "stepClock, usageOf, a scripted call sequence"
      min_lines: 25
  key_links:
    - from: "gateway-ledger.cjs start(role, host, model)"
      to: "per-host swap count"
      via: "a model different from the host's last model counts one swap"
      pattern: "swaps"
    - from: "formatReport(report)"
      to: "report.roles[role].wall_ms and token totals"
      via: "one table row per active role"
      pattern: "Wall time"
---

# TRD 85-05: The usage ledger (per-role wall time and tokens)

<objective>
Build the ledger the gateway writes every call into and the report it renders: per-role call counts, wall time and
token counts, per-host health, model swaps and lock wait. It is a pure, clock-injected module, so it is built and tested
in wave 1; the gateway core (85-06) feeds it and the batch runner (85-08) reads its swap counts.

Purpose: GW-06. "Each report states per-role wall time and token counts." Objective 87 measures the pipeline on a real
3090; the numbers it reports come from this ledger. A server that omits `usage` must read as "not reported", never as a
free call.
Output: fixtures, `gateway-ledger.cjs` with tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/review/
├── __fixtures__/ledger-fixtures.cjs   ← CREATE
├── gateway-ledger.cjs                 ← CREATE
└── gateway-ledger.test.cjs            ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.5, §13 "A skipped target is not a pass")
@plugins/aoforge/aoforge/bin/lib/review/config.cjs (ROLES; escalation is the sixth gateway role)
</context>

<embedded_context>

<codebase_examples>
OpenAI-compatible `usage` block (some local servers omit it, or omit `total_tokens`):
```json
{ "prompt_tokens": 1834, "completion_tokens": 212, "total_tokens": 2046 }
```
Status vocabulary the review uses (objective 84 rank, `error > missing > skipped > fail > pass`): the gateway's call
outcomes are `ok`, `skipped` and `error` (with a `kind`); nothing here produces `pass`.

Report shape this TRD fixes (85-06 and 85-08 depend on these key names):
```js
{
  roles: { reviewer: { calls, ok, errors, skipped, retries, repaired, wall_ms,
                       prompt_tokens, completion_tokens, total_tokens, tokens_reported, skip_reasons, error_kinds } },
  hosts: { review: { health, reason, models_used, swaps, lock_wait_ms, calls } },
  totals: { calls, wall_ms, prompt_tokens, completion_tokens, total_tokens },
}
```
</codebase_examples>

<anti_patterns>
- Defaulting a missing token count to 0: sum only reported values; when none were reported the total is `null` and
  `tokens_reported` is `'none'`.
- Wall time from `Date.now()` inside the module: take `now` as a parameter; tests use a stepping clock.
- Storing request or response bodies in the ledger: counts, durations, model ids, host names and reasons only.
- Folding lock wait into a role's wall time: lock wait is per host and reported separately.
</anti_patterns>

<error_recovery>
- `finish` with an unknown token (double finish, programming error): throw a TypeError; it is a bug in the caller.
- Usage fields that are not non-negative integers are treated as not reported for that call.
- `total_tokens` missing but both parts present: total = prompt + completion for that call.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: Node built-ins only (the module needs none beyond plain JS).
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Fixtures (`__fixtures__/ledger-fixtures.cjs`, written first): `stepClock(start = 0)` -> `{ now, advance }`;
`usageOf(prompt, completion, total)` (total optional); `prSequence(ledger, clock)` drives a hand-written sequence:
four reviewer calls on host review (reviewer-model, 4 s each, with usage; the fourth is flagged `retry: true` and the
second `repaired: true`), then two refuter calls (refuter-model, 2 s each, the second without usage), one triage call on
host ui (ui-model, 1 s, usage), and grounding skipped with reason `host ui (AOFORGE_LLM_UI_URL): unreachable
(ECONNREFUSED)`.

`gateway-ledger.test.cjs`:
1. An empty ledger reports `roles: {}`, `hosts: {}`, totals with zero calls and `null` token totals.
2. One ok call: `calls 1, ok 1, wall_ms` = clock delta, token fields from usage, `tokens_reported: 'all'`.
3. `total_tokens` absent -> derived from prompt + completion.
4. Usage missing on one of two calls -> sums of the reported call, `tokens_reported: 'partial'`; on all calls ->
   `null` totals, `'none'`.
5. Swaps: models A, A, B, A on one host -> `swaps 3`; first call counts; `lastModel(host)` is `A` afterwards; a second
   host counts separately; `models_used` lists distinct models in first-use order.
6. `skip(role, host, reason)` -> `skipped 1`, the reason in `skip_reasons` (deduplicated), no wall time added; a skipped
   role with no calls still appears in the report.
7. `finish(token, { status: 'error', kind: 'schema' })` -> `errors 1`, `error_kinds: { schema: 1 }`; `retry: true` and
   `repaired: true` count into `retries` and `repaired`.
8. `lockWait(host, ms)` sums into `hosts[host].lock_wait_ms`; `hostStatus(host, { status: 'down', reason })` sets
   `health` and `reason`.
9. A double `finish` or an unknown token throws a TypeError.
10. `prSequence` report: reviewer `calls 4` (3 + retry), wall time 16 s, refuter `tokens_reported: 'partial'`, host
    review `swaps 2`, grounding skipped with its reason; no value anywhere in `JSON.stringify(report)` equals `'pass'`.
11. `formatReport(report)` -> a Markdown table with header `| Role | Calls | OK | Skipped | Errors | Wall time | Prompt
    tokens | Completion tokens |`, one row per role with activity, wall time as `16.0 s`, tokens as integers, `n/a` for
    none and `<n> (partial)` for partial; then one line per host (`- review: up, 2 model swaps, lock wait 0.0 s`;
    `- ui: down: <reason>`); then a line per skipped role with its reasons.
12. `formatReport` of an empty report -> a single line `No model calls were made.`
13. Planted values: a reason built with the variable name only appears; a test feeds a fake URL and key into nothing
    but asserts `formatReport` output never contains `http://` or `sk-test` (the ledger API takes no URL or key).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures and the ledger accounting</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs</files>
  <action>
1. Write `ledger-fixtures.cjs`. Commit `test(85-05): ledger fixtures`.
2. RED: Test list 1-10. Commit `test(85-05): failing tests for the usage ledger`.
3. GREEN `gateway-ledger.cjs` (header: objective 85, TRD 85-05, GW-06; "counts and durations only; never a body, URL
   or key").

```js
// createLedger({ now = Date.now } = {}) -> {
//   start(role, host, model) -> token          swap when model !== lastModel(host) (first call on a host counts)
//   finish(token, { status: 'ok'|'error', kind, usage, retry, repaired })   wall_ms += now() - started
//   skip(role, host, reason)
//   lockWait(host, ms)
//   hostStatus(host, { status: 'up'|'down', reason })
//   lastModel(host) -> string | null
//   report() -> fresh plain object (shape in codebase_examples); totals sum every role
// }
```
`tokens_reported`: `'all'` when every finished call of the role reported usage, `'partial'` when some did, `'none'`
when none did (and the token totals are then `null`); a role with only skips has `'none'`.
Run GREEN. Commit `feat(85-05): usage ledger with per-role wall time and tokens`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-10 pass; unreported tokens are null, never 0; swaps and lock wait are per host.</done>
  <recovery>If `prSequence` totals disagree, print the report in the failing assertion and check the fixture's clock
steps before changing the module.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: formatReport (the Markdown the check run embeds)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs</files>
  <action>
RED: Test list 11-13. Commit `test(85-05): failing tests for the usage report text`.

GREEN: `formatReport(report) -> string`. Rows in `GATEWAY_ROLES` order where known (`triage, reviewer, refuter, ui-loop,
grounding, escalation`; write the list out here, do not import the roles module, which is a wave-1 sibling), any other
role after them alphabetically. Wall time `(ms / 1000).toFixed(1) + ' s'`. Escape `|` in reasons. Hosts sorted by name.
Run GREEN. Commit `feat(85-05): usage report table`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs  (exit 0)</verify>
  <done>Cases 11-13 pass; the table states per-role wall time and token counts, n/a where a server reported none.</done>
  <recovery>If a reason breaks the table, escape it rather than truncating; truncate only above 300 characters.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling still in progress is reported, not fixed here.
- `rg -n "Date\.now" plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs` shows only the default parameter.
</verification>

<success_criteria>
- GW-06 (part): the report states per-role wall time and token counts, per-host swaps and lock wait, and never turns an
  unreported count into 0 or a skip into a pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-05-SUMMARY.md` (through `aof-tools summary post`),
listing the ledger API and the exact report keys for 85-06, 85-08 and objective 86's check-run summary.
</output>
