---
objective: 85-model-gateway
job: "07"
subsystem: review-gateway
tags: [model-gateway, tool-loop, loop-guard, post-condition, repair-shim, json-schema]
requires:
  - objective: 85-model-gateway
    provides: "85-03 repair shim (extractToolCall, repairJson) and loop guard (createLoopGuard), 85-02 flat schemas, 85-06 gateway core (complete with inspect and retry)"
provides:
  - "review/gateway-session.cjs createSession(gateway, options): next(observation), history, steps, in tools mode and json mode"
  - "explicit outcomes for every loop failure: loop, max_steps, no_tool_call, malformed, schema, postcondition, plus the gateway's own"
  - "review/__fixtures__/scripted-models.cjs: scripted looping, plain-text, done-early and recovering models, and sessionGateway()"
affects: [85-09, 87, 91, 92]
tech-stack:
  added: []
  patterns:
    - "the gateway is a parameter, so the session never requires the gateway core and the facade can wire gateway.session() to it later without a cycle"
    - "a turn works on a copy of the history and keeps it only when it ends in an action or a done: every other outcome leaves the history as it was"
    - "scripted fake-transport routes (reply i of a route answers request i) make a looping or plain-text model deterministic"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs
  modified: []
key-decisions:
  - "Only the done tool (tools mode) or the done value (json mode) is a claim, and only a holding post-condition ends the session; plain text with tool_calls null is no_tool_call, never done"
  - "postcondition is required and its answer must be true or { ok: true } to hold: undefined, a string or any other shape is a rejection, and a post-condition that throws is a rejection with its first line"
  - "the loop guard runs before the post-condition: a third identical claim on one screen is answered already applied and not re-checked"
  - "the corrective re-ask budget is one per unusable reply, reset when a usable reply arrives; the done-rejection budget (maxDoneRejections) belongs to the session, not to one next() call"
  - "next() keeps a turn in the history only when it returns an action or a done, so after a skip or a transport error the caller can send the same observation again"
requirements-completed: [GW-03]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 10min
completed: 2026-12-23
tokens_input: 8432201
tokens_output: 93537
tokens_cache_read: 8229350
tokens_cache_write: 202747
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 07: The tool-loop session Summary

**`createSession(gateway, options)` drives a loop role one model turn at a time through `gateway.complete`: an identical call on an identical screen gets "already applied" on the third and a stop on the fourth, plain text is re-asked once and then `no_tool_call` (never done), tool arguments are repaired or re-asked once, and "done" holds only when the caller's post-condition does.**

## Performance

- Duration: 10 min (started 2026-12-23T04:44Z, completed 04:54Z)
- Tasks: 2 of 2 (5 commits: fixtures, then RED and GREEN for each task)
- Files: 3 created (`gateway-session.cjs` 381 lines, `gateway-session.test.cjs` 770 lines with 49 tests, `scripted-models.cjs` 255 lines), 0 modified

## Progress
- [x] Task 1: Fixtures and the tools-mode session with loop fingerprinting — 867b8794
- [x] Task 2: Post-conditions and json mode — 23b4b755

## Accomplishments

- **Loop fingerprinting (GW-03).** Every usable action goes through `createLoopGuard.observe(action, observation)` before it is returned. The looping model gets 4 requests: actions at steps 1 and 2, then the third identical call is answered with a tool result holding `alreadyAppliedMessage(2)`, and the fourth ends as `{ status: 'error', kind: 'loop', step: 4 }`. The same action on a screen that keeps changing is progress and ends only at `maxSteps` (`max_steps`, step 13 with the default 12). A model that changes its action after "already applied" simply continues.
- **Plain text is never done.** A reply with `tool_calls: null` is asked again once with `Reply with exactly one tool call; plain text is not accepted.`, then reported as `no_tool_call`. The post-condition is never called for it, and the ledger shows two `ui-loop` error calls of kind `no_tool_call` with one retry.
- **Repair or one re-ask.** `extractToolCall` recovers a call written into the content (counted as repaired in the ledger) and damaged arguments; arguments outside the tool's flat schema (`validateValue`), cut-off JSON and an unknown tool each get one corrective re-ask naming the reason, then are reported as `schema` or `malformed`.
- **Done is a claim.** A done reply calls `postcondition(claim, observation)`. A rejection is fed back (`Not done: <reason>. Continue.`) as the done call's tool result and the model carries on; `maxDoneRejections` (default 2, over the session) rejections end as `{ kind: 'postcondition' }` after the next claim.
- **Json mode.** `mode: 'json'` sends a flat `json_schema` response format and the schema in the prompt, repairs and validates each reply, and reads `value[actionKey] === doneValue` as the claim; the loop guard, re-ask and post-condition apply unchanged.
- **Every step is `gateway.complete`.** Health, the host lock, the ledger and the repair counters apply to the loop role; all requests in the tests go to the ui host's chat route, and the report states `ui-loop` wall time and tokens. A stub gateway proves the session never reaches the transport itself.

## `createSession` options (for objectives 91 and 92)

```
createSession(gateway, { role, mode = 'tools', postcondition,            // postcondition(claim, observation) -> true | { ok: true } | false | { ok: false, reason }
  tools: [{ name, description, parameters }], doneTool = 'done', toolChoice = 'required',   // tools mode
  schema, schemaName = 'action', actionKey = 'action', doneValue = 'done',                    // json mode
  system = '', maxSteps = 12, repeatLimit = 3, maxDoneRejections = 2, maxTokens })
  -> { next(observation), get history (a copy), get steps }
```

`gateway` needs only `complete(request, { inspect, retry })` (and, when present, `roles`, to check `role`). A bad option is a `TypeError` at construction: gateway without `complete`, missing `postcondition`, a tool whose parameters are not flat (named), a `doneTool` that is not a tool, a json schema whose `actionKey` enum lacks `doneValue`, an unknown `mode`, an unknown role, duplicate tools, non-positive `maxSteps`/`maxTokens`, `repeatLimit` under 2, negative `maxDoneRejections`. `next(observation)` takes the screen as text; a non-string is a `TypeError`, and two overlapping turns on one session are refused.

## Outcome table

| `next()` resolves | When |
|---|---|
| `{ status: 'action', step, action, fingerprint }` | a usable action that is not a done claim; `action` is `{ name, args }` in tools mode and the reply object in json mode |
| `{ status: 'done', step, claim }` | a done claim whose post-condition held |
| `{ status: 'skipped', reason }` | the gateway skipped the call (host down, model not served, variable unset, lock not acquired); no request is sent for a down host and the post-condition is not called |
| `{ status: 'error', kind: 'loop', step, reason }` | the fourth identical action on one screen (`loop: the model repeated an action it was told was already applied`) |
| `{ status: 'error', kind: 'max_steps', step, reason }` | an action past `maxSteps` (`max steps 12 reached`); rejected done claims count as steps |
| `{ status: 'error', kind: 'no_tool_call' \| 'malformed' \| 'schema', step, reason }` | an unusable reply that is still unusable after the one re-ask |
| `{ status: 'error', kind: 'postcondition', step, reason }` | more than `maxDoneRejections` rejected claims (`the post-condition did not hold after 3 done claims: <reason>`) |
| `{ status: 'error', kind: 'http' \| 'timeout' \| 'lock' \| 'refused', step, reason }` | the gateway's own failures, returned as is (never re-asked) |
| `{ status: 'error', kind: 'internal', step, reason }` | the gateway answered in a shape that is not ok, skipped or error (never read as an action or a pass) |

Only an `action` or a `done` keeps the turn in `history`; any other outcome leaves it as it was, so a caller may send the same observation again after a skip or an error. `step` is the number of actions the guard has seen (a corrective re-ask is not a step).

## Messages the session injects

| Situation | Role | Content |
|---|---|---|
| first observation, or any observation in json mode | user | the observation text |
| observation after an action (tools mode) | tool, `tool_call_id: call_<n>` | the observation text |
| third identical action on one screen | tool (json: user) | `alreadyAppliedMessage(2)`: `Already applied: this exact action was taken 2 times on this same screen or state and changed nothing. Choose a different action, or finish if the goal is met.` |
| a reply with no tool call | assistant, then user | the model's text (cut to 4000), then `Reply with exactly one tool call; plain text is not accepted.` |
| unusable or schema-invalid arguments | assistant, then user | the call written as `name(arguments)`, then `Your tool call was not usable: <reason>. Reply with exactly one tool call that matches that tool's parameters.` (json mode: `Your reply was not usable: <reason>. Reply again with only one JSON object that matches the schema.`) |
| a done claim the post-condition rejects | tool (json: user) | `Not done: <reason>. Continue.` |

Assistant calls are normalised before they join the history: one call per turn (a second call in the same reply is dropped, so every call has exactly one result), id `call_<n>` where n counts assistant calls in the session (including the injected and rejected ones), `content: null`, arguments as `JSON.stringify(args)`. The system message is the caller's `system`, then the rule "reply with exactly one tool call per turn", then each tool's name, description and JSON schema (json mode: the caller's `system` and `schemaPrompt(schema)`).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures and tools-mode session | `node --test review/gateway-session.test.cjs review/boundary.repo.test.cjs review/gateway-network.repo.test.cjs` (125 tests at the time) | 0 | PASS |
| 2: post-conditions and json mode | `node --test review/gateway-session.test.cjs model-gateway.test.cjs review/gateway-loop.test.cjs review/boundary.repo.test.cjs review/gateway-network.repo.test.cjs` (269 tests; with every other gateway test and the stack-neutrality guard 549) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| fixtures | 5552e001 | test: scripted model fixtures |
| 1 | 154b8f54 (RED), 867b8794 (GREEN) | test, feat |
| 2 | 62efb222 (RED), 23b4b755 (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test gateway-session, gateway-loop, gateway-repair, gateway-schema, gateway-ledger, gateway-lock, gateway-roles, gateway-transport, gateway-batch, boundary.repo, gateway-network.repo, model-schemas.repo, model-gateway, stack-neutrality.repo` | 0 (549 tests, 0 fail) | PASS |
| test (full) | `npm test` | not run | not_available: this worktree has no `node_modules` and the dispatch says the orchestrator runs the full suite after the merge |
| source check | `rg -n "require\(" gateway-session.cjs` | 0 | PASS: only `./gateway-repair.cjs`, `./gateway-loop.cjs`, `./gateway-schema.cjs`; `rg model-gateway gateway-session.cjs` has no match |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test gateway-session.test.cjs` | 1 (`Cannot find module './gateway-session.cjs'`) | FAIL (correct) |
| GREEN (task 1) | `node --test gateway-session.test.cjs boundary.repo.test.cjs gateway-network.repo.test.cjs` | 0 (125 tests) | PASS (correct) |
| RED (task 2) | `node --test gateway-session.test.cjs` | 1 (17 of 48 fail: the post-condition rejection path and every json-mode test; 31 pass) | FAIL (correct) |
| GREEN (task 2) | the five-file verify command | 0 (269 tests) | PASS (correct) |

Mutations confirmed the tests bite: dropping the screen from the fingerprint fails 2a and 5; removing the corrective re-ask fails 6, 6b and 8 to 8d; letting `undefined` hold fails 9b; making the rejection budget unreachable fails four of the post-condition tests; and removing the unexpected-gateway-answer check fails 13c.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 truths (the scripted looping model gets "already applied" after its third identical call and stops on the fourth, 4 requests; plain text is re-asked once and then `no_tool_call`, never done, post-condition never called; done holds only when the post-condition does, a rejected claim is fed back and repeated rejections end as `postcondition`; malformed or schema-invalid arguments are repaired by the shim or re-asked once, then reported; every step goes through `gateway.complete`, so health, the host lock and the ledger apply)
- Gate failures: None in the scoped gate; the full `npm test` is the orchestrator's after the merge

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs`, `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs`
- Modified: none (the shared fixtures `gateway-fixtures.cjs` and `model-gateway.cjs` were read only), plus the state files `trd finalize` records

## Decisions Made

See `key-decisions`. Also: `postcondition` receives `(claim, observation)`, so a checker can read the screen the claim was made on; a json-mode fingerprint covers the whole reply object, so a free-text field that changes every turn (such as `summary`) makes two otherwise identical actions look different, and objective 91 should keep such fields out of the schema or empty for non-done actions; `tools` is ignored in json mode and `schema` in tools mode; the only per-session tool list is the one given at construction (a per-screen `restrictEnum` of node ids would need a new session or a later option, which objective 91 can add).

## Deviations from Plan

### Additions inside the TRD's intent (no rule triggered)

**1. A gateway answer outside ok, skipped and error is an `internal` error.** The TRD sketch trusts `complete`; because the gateway is an injected parameter and "nothing is ever pass", an answer that is not an object, has another status, or is `ok` without an inspected reply is `{ status: 'error', kind: 'internal' }` (test 13c).

**2. Outcomes carry no host or model.** Gateway errors come back as `{ status, kind, reason, step }` and a skip as `{ status, reason }` (the reason already names the host and the variable), rather than the gateway's full record, so a raw reply never reaches a caller through the session.

**3. TDD sequencing inside the TRD.** In task 1 a done claim whose post-condition did not hold ended the turn at once and `next()` in json mode was not wired; task 2 replaced both. Task 1's RED tests did not cover either, so no passing test was weakened. More tests than the 13 listed cases were written (49 in all): construction cases 1a to 1h, 2b to 2f, 5b, 6b, 6c, 8b to 8e, 9b to 9d, 10b to 10e, 11b to 11i, 13b and 13c.

## Issues Encountered

None. The only friction was the dispatch's no-`node_modules` worktree, which is why the full suite is left to the orchestrator.

## User Setup Required

None. Nothing connects anywhere until a caller builds a gateway with `AOFORGE_LLM_<HOST>_URL`; no CLI verb ships in this TRD.

## Next Objective Readiness

85-09 can add `gateway.session(options)` as `createSession(gateway, options)` (the module takes the gateway as a parameter, so the facade requires the session and not the other way round). Objective 91 (accessibility-tree UI loop) supplies `tools`, a `postcondition` over the real app state and, per screen, the observation text; objective 92 can run the same session against its fixed tool-call suite. If a real server rejects `tool_choice: 'required'` (objective 87's finding), pass `toolChoice: 'auto'`; a plain-text reply is then handled exactly as above.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs`, `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs`
- FOUND commits: 5552e001, 154b8f54, 867b8794, 62efb222, 23b4b755
- Working tree clean after the last task commit; `rg model-gateway gateway-session.cjs` has no match.
