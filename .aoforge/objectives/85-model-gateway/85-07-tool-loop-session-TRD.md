---
objective: 85-model-gateway
trd: "07"
type: standard
wave: 3
depends_on: ["85-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs
autonomous: true
requirements: [GW-03]
must_haves:
  truths:
    - "A scripted looping model (the same tool call on the same state) gets 'already applied' after its third identical call and is stopped as a loop on the fourth"
    - "A reply in plain text with tool_calls null is re-asked once and then reported as no_tool_call; it is never read as done"
    - "Done is a claim: the caller's postcondition must hold before the session reports done; a rejected claim is fed back and repeated rejections end as a postcondition error"
    - "Malformed or schema-invalid tool arguments are repaired by the shim or re-asked once, then reported"
    - "Every step goes through gateway.complete, so health, the host lock and the ledger apply to loop roles too"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs
      provides: "createSession(gateway, options) with next(observation)"
      exports: ["createSession"]
      min_lines: 150
    - path: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs
      provides: "scripted model routes: looping, plain-text, done-early, recovering"
      min_lines: 40
  key_links:
    - from: "gateway-session.cjs next"
      to: "gateway.complete(request, { inspect })"
      via: "one call per model turn"
      pattern: "\\.complete\\("
    - from: "gateway-session.cjs"
      to: "gateway-loop.cjs createLoopGuard + alreadyAppliedMessage"
      via: "observe(action, observation) before an action is returned"
      pattern: "createLoopGuard"
    - from: "gateway-session.cjs inspect (tools mode)"
      to: "gateway-repair.cjs extractToolCall + gateway-schema.cjs validateValue"
      via: "tool call recovered, then validated against that tool's parameters"
      pattern: "extractToolCall"
---

# TRD 85-07: The tool-loop session (fingerprints, plain text, post-conditions)

<objective>
Give loop roles (the accessibility-tree UI loop, grounding) a session object that drives one model turn at a time
through the gateway and keeps every loop failure explicit: identical calls on the same state get "already applied" and
then stop, plain text is never "done", tool arguments are repaired or re-asked once, and "done" holds only when the
caller's post-condition does.

Purpose: GW-03 ("repeated identical calls are fingerprinted and stopped"; malformed tool output repaired or retried once,
then reported) and proposal §6.5's loop fingerprinting and post-condition checks. Objective 85's success criterion 3
needs a scripted looping model to be stopped; objective 92 later hardens the same session against a fixed tool-call suite.
Output: `gateway-session.cjs`, scripted-model fixtures, tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/review/
├── __fixtures__/scripted-models.cjs   ← CREATE
├── gateway-session.cjs                ← CREATE
└── gateway-session.test.cjs           ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/85-model-gateway/85-06-SUMMARY.md (complete(request, { inspect, retry }), outcome shapes, report keys)
@.aoforge/objectives/85-model-gateway/85-03-SUMMARY.md (extractToolCall, repairJson, createLoopGuard verdicts)
@plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs
@plugins/aoforge/aoforge/bin/lib/review/__fixtures__/gateway-fixtures.cjs (read only: do not edit, 85-08 runs beside you)
@docs/PROPOSAL-pr-review.md (§6.5 loop fingerprinting and post-condition checks; §12 drive by accessibility tree)
</context>

<embedded_context>

<codebase_examples>
Tool protocol the session speaks (OpenAI-compatible):
```js
// request
{ messages, tools: [{ type: 'function', function: { name: 'click', description, parameters } }], tool_choice: 'required' }
// assistant turn kept in history, normalised by the session (id synthesised when the call came from content)
{ role: 'assistant', content: null,
  tool_calls: [{ id: 'call_3', type: 'function', function: { name: 'click', arguments: '{"node_id":"n7"}' } }] }
// the caller's observation after applying that action is sent back as the tool result
{ role: 'tool', tool_call_id: 'call_3', content: '<pruned accessibility tree text>' }
```
Loop guard verdicts from 85-03: `observe(action, state)` -> `ok` (count < 3), `inject` (count 3, with
`alreadyAppliedMessage(2)`), `stop` (count 4, or past `maxSteps`).
Gateway outcome kinds from 85-06: `ok`, `skipped`, `error` with `refused|malformed|schema|http|timeout|lock` (and the
kinds an `inspect` returns).
</codebase_examples>

<anti_patterns>
- Treating `finish_reason: 'stop'` or a polite sentence ("I clicked it, the task is done") as completion. Only the done
  tool (tools mode) or the done action value (json mode) is a claim, and only a holding post-condition ends the session.
- Defaulting `postcondition` to "always true". It is required; a caller that truly has nothing to check passes
  `() => true` explicitly and owns that choice.
- Calling the transport directly: every turn is `gateway.complete`, or health, lock and ledger are bypassed.
- Fingerprinting without the observation: the same "scroll" on a moving page is progress.
- Editing `gateway-fixtures.cjs` or `model-gateway.cjs`: 85-08 runs beside you and 85-09 wires the facade.
</anti_patterns>

<error_recovery>
- If a test hangs, a scripted route ran out (the fake answers `FAKE_SCRIPT_EXHAUSTED`) or the inner loop is unbounded:
  every inner re-ask must count against maxSteps, the corrective re-ask budget (1 per turn) or maxDoneRejections.
- If the server rejects `tool_choice: 'required'` in objective 87's real runs, that is 87's finding; keep it an option
  (`toolChoice`) defaulting to `'required'`.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: `gateway-session.cjs` requires Node built-ins and `./gateway-*.cjs` only; it receives the gateway as a
  parameter and never requires `../model-gateway.cjs` (85-09 wires `gateway.session()` to it; that avoids a cycle).
- Stack-neutrality: tool names, node ids and observations in fixtures stay neutral (`click`, `type_text`, `scroll`,
  `done`, `n7`, "Settings screen"); no `browser_` prefix, no stack names.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Fixtures (`__fixtures__/scripted-models.cjs`, written first, using `gateway-fixtures.cjs` builders): `TOOLS` (click
`{node_id}` with an enum, type_text `{node_id, text}`, scroll `{direction: up|down}`, done `{summary}`; all flat),
`ACTION_SCHEMA` (json mode: `action` enum `click|scroll|done`, `node_id`, `summary`), and route scripts for
`POST /v1/chat/completions`: `loopingModel()` (always click n7), `loopThenRecover()` (click n7 x3, then scroll down),
`plainTextModel()` ("I clicked the button, the task is done." with tool_calls null, every turn),
`toolCallInContentModel()`, `badArgsThenGood()`, `doneTooEarly()` (done, then click n3, then done),
`stubbornDone()` (done with summaries a, b, c), plus `sessionGateway(routes, opts)` that builds a gateway over the fake
transport with ui up (serving ui-model), a lock dir, fake clock and sleep.

`gateway-session.test.cjs`:
1. `createSession` throws a TypeError for: a gateway without `complete`, a missing `postcondition`, a tool with a
   non-flat parameters schema, a `doneTool` not among the tools, a json schema whose `action` enum lacks the done value,
   an unknown `mode`.
2. Tools mode: `next('Home screen ...')` -> `{ status: 'action', step: 1, action: { name: 'click', args: { node_id:
   'n7' } }, fingerprint }`; the request carries the four tool definitions, `tool_choice: 'required'` and a system message
   that lists each tool's name and schema; the next `next('Settings screen ...')` sends `{ role: 'tool', tool_call_id:
   'call_1', content: 'Settings screen ...' }`; a done reply with the postcondition true -> `{ status: 'done', step: 2,
   claim: { name: 'done', args } }`.
3. `loopingModel()`, the same observation each turn: actions at steps 1 and 2; the third `next` sends a fourth request
   whose last message is a tool message holding `alreadyAppliedMessage(2)`, the model repeats, and `next` resolves
   `{ status: 'error', kind: 'loop', step: 4 }`; exactly 4 requests were made.
4. `loopThenRecover()`: the injected turn is answered with scroll, which is returned as an action; no error.
5. The same action with a different observation each turn and `maxSteps: 12` -> no injection; the 13th model action
   -> `{ status: 'error', kind: 'max_steps' }`.
6. `plainTextModel()` -> one corrective re-ask (`Reply with exactly one tool call; plain text is not accepted.`), then
   `{ status: 'error', kind: 'no_tool_call' }`; never `done`; the postcondition was never called; the report shows two
   ui-loop error calls of kind `no_tool_call`.
7. `toolCallInContentModel()` -> an action; the report's ui-loop `repaired` is 1.
8. `badArgsThenGood()` (node_id outside the enum, then valid) -> one re-ask naming the schema error, then the action.
9. `doneTooEarly()` with a postcondition that fails once (`{ ok: false, reason: 'route did not change' }`) -> the model
   gets a tool message `Not done: route did not change. Continue.`, its next action (click n3) is returned; a later done
   with the postcondition holding -> done.
10. `stubbornDone()` with a postcondition that always fails and `maxDoneRejections: 2` -> `{ status: 'error', kind:
    'postcondition', reason }` after the third claim.
11. Json mode with `ACTION_SCHEMA`: an action value is returned and a done value with a holding postcondition ends the
    session; the request uses `response_format` json_schema instead of tools.
12. ui host unreachable -> `next` resolves `{ status: 'skipped', reason }`; no chat request; the postcondition was never
    called.
13. Every chat request in these tests went to the ui host's `/v1/chat/completions` (fake transport `calls`), and the
    report lists ui-loop wall time and tokens.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures and the tools-mode session with loop fingerprinting</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/scripted-models.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs</files>
  <action>
1. Write `scripted-models.cjs`. Commit `test(85-07): scripted model fixtures`.
2. RED: Test list 1-8 and 12-13. Commit `test(85-07): failing tests for the tool-loop session`.
3. GREEN `gateway-session.cjs` (header: objective 85, TRD 85-07, GW-03; "one model turn per step through
   gateway.complete; loop, plain text and unmet post-conditions are explicit outcomes").

```js
// createSession(gateway, { role, mode = 'tools', tools, doneTool = 'done', toolChoice = 'required',
//   schema, schemaName = 'action', actionKey = 'action', doneValue = 'done', system = '', postcondition,
//   maxSteps = 12, repeatLimit = 3, maxDoneRejections = 2, maxTokens }) -> { next, get history, get steps }
// creation: validate (TypeErrors above); defs = tools.map(t => toolDefinition(t.name, t.description, t.parameters));
//   system message = system + tool list with JSON schemas (tools) or schemaPrompt(schema) (json); guard = createLoopGuard
// next(observation):
//   push tool result for the pending call (tools mode) or a user message (first turn, json mode)
//   correctiveLeft = 1
//   loop:
//     out = await gateway.complete({ role, messages: history, tools: defs, toolChoice } | { role, messages, responseFormat },
//                                  { inspect })
//     inspect (tools): t = extractToolCall(message, { toolNames }); !t.ok -> t; errs = validateValue(t.args, params of
//       t.name); errs -> { ok: false, kind: 'schema', reason }; else { ok: true, value: t, repaired: t.repaired }
//     skipped / refused / http / timeout / lock -> return as is
//     malformed | schema | no_tool_call: correctiveLeft-- > 0 -> push the raw assistant text (cut to 4000) and a user
//       correction, continue; else return { status: 'error', kind, reason, step: guard.step }
//     v = guard.observe(action, observation)
//       stop   -> { status: 'error', kind: reason starts with 'max steps' ? 'max_steps' : 'loop', reason, step }
//       inject -> push normalised assistant call + tool message alreadyAppliedMessage(...); continue
//       ok and a done claim -> r = await postcondition(claim); true or { ok: true } -> { status: 'done', step, claim }
//                              else rejections++ > maxDoneRejections -> { status: 'error', kind: 'postcondition', ... }
//                              else push call + tool message `Not done: ${reason}. Continue.`; continue
//       ok -> push normalised assistant call; return { status: 'action', step, action, fingerprint }
```
Tool call ids are `call_<n>` (n counts assistant calls in this session). Run GREEN plus the boundary and network
guards. Commit `feat(85-07): tool-loop session with loop fingerprinting and explicit plain-text handling`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-8 and 12-13 pass; the scripted looping model stops at step 4 with kind loop; plain text ends as
no_tool_call, never done.</done>
  <recovery>If the ledger counts a corrective re-ask oddly, check that the second complete call passes `{ retry: true }`
so it lands in `retries`, and that the first failed call is an error of its kind.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Post-conditions and json mode</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs</files>
  <action>
RED: Test list 9-11. Commit `test(85-07): failing tests for post-condition checks and json-mode sessions`.

GREEN: complete the done path (postcondition result `true`, `{ ok: true }`, `false` or `{ ok: false, reason }`; a
postcondition that throws counts as a rejection with reason `postcondition threw: <first line>`), and json mode
(`responseFormat(schemaName, schema)`; inspect = `repairJson` then `validateValue`; the action is the value; a claim is
`value[actionKey] === doneValue`; history keeps `{ role: 'assistant', content: JSON.stringify(value) }` and the next
observation as a user message). Run GREEN plus every gateway test. Commit `feat(85-07): post-condition checks and json
-mode sessions`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 9-11 pass; done requires the post-condition; repeated rejected claims end as a postcondition error.</done>
  <recovery>If the loop guard and the done path interact unexpectedly (a repeated done on one state), the guard runs
first by design: a third identical done on one state is answered "already applied", not re-checked.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by 85-08 (running beside this TRD) is reported, not fixed here.
- `rg -n "model-gateway" plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs` shows no require.
</verification>

<success_criteria>
- GW-03: a scripted looping model is stopped by call fingerprinting (already applied, then stop); malformed or plain-text
  tool output is repaired or re-asked once, then reported; done holds only with the caller's post-condition.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-07-SUMMARY.md` (through `aof-tools summary post`),
listing `createSession` options, the outcome table and the messages the session injects, for objectives 91 and 92.
</output>
