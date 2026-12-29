---
objective: 85-model-gateway
trd: "03"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/model-outputs.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs
autonomous: true
requirements: [GW-03]
must_haves:
  truths:
    - "repairJson turns the usual local-model damage (think blocks, code fences, prose around the object, trailing commas, double-encoded strings) into the intended object and says which steps it applied"
    - "Output it cannot repair (truncated, not an object, empty) is reported with a reason, never guessed at"
    - "extractToolCall reads tool_calls, repairs malformed arguments, recovers a tool call written into content, and reports a plain-text reply with tool_calls null as no_tool_call, never as done"
    - "The loop guard fingerprints an action together with the state it was chosen from: the third identical call yields inject (already applied), the fourth yields stop; a repeated action on a changing state is not a loop; maxSteps stops any run"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/model-outputs.cjs
      provides: "hand-written raw model replies and tool-call messages"
      min_lines: 60
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs
      provides: "repairJson, extractToolCall"
      exports: ["repairJson", "extractToolCall"]
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs
      provides: "canonicalJson, fingerprint, createLoopGuard, alreadyAppliedMessage"
      exports: ["canonicalJson", "fingerprint", "createLoopGuard", "alreadyAppliedMessage"]
  key_links:
    - from: "gateway-repair.cjs extractToolCall"
      to: "gateway-repair.cjs repairJson"
      via: "arguments string and content fallback both go through repairJson"
      pattern: "repairJson\\("
    - from: "gateway-loop.cjs createLoopGuard.observe"
      to: "fingerprint(action, state)"
      via: "sha256 over canonical JSON of the action and a digest of the state"
      pattern: "createHash\\('sha256'\\)"
---

# TRD 85-03: The repair shim and the loop guard

<objective>
Build the two pure pieces that keep a small local model's mistakes explicit: a repair shim for malformed JSON and
tool-call output, and a loop guard that fingerprints repeated identical calls. Both are pure functions over strings
and objects, so they are tested here against hand-written replies of the kinds local models produce; the gateway core
(85-06) and the tool-loop session (85-07) wire them in.

Purpose: GW-03. "Malformed tool or JSON output is repaired by a shim or retried once, then reported; repeated identical
calls are fingerprinted and stopped." Proposal §6.5: a small shim took one model from about 69% malformed tool calls to
usable, and "after three identical calls the gateway injects 'already applied'"; a reply with `tool_calls: null` is
handled explicitly, never read as "done". The retry-once policy lives in 85-06; this TRD supplies the repair and the
verdicts.
Output: fixtures, `gateway-repair.cjs`, `gateway-loop.cjs`, each with tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/review/
├── __fixtures__/model-outputs.cjs   ← CREATE
├── gateway-repair.cjs               ← CREATE
├── gateway-repair.test.cjs          ← CREATE
├── gateway-loop.cjs                 ← CREATE
└── gateway-loop.test.cjs            ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.5 tool-argument repair shim, loop fingerprinting, post-condition checks; §14 Phase 5 exit: a scripted looping model stopped within 12 steps)
</context>

<embedded_context>

<codebase_examples>
OpenAI-compatible assistant message shapes the shim reads:
```js
// tool mode, well formed
{ role: 'assistant', content: null,
  tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'click', arguments: '{"node_id":"n7"}' } }] }
// json mode
{ role: 'assistant', content: '{"decision":"keep","reason":"...","confidence":0.8}' }
```
Damage seen from local models (write these into the fixtures by hand, each as a literal string; three separate
replies below):
~~~text
<think>The hunk adds a null check...</think>
{"decision":"keep","reason":"real bug","confidence":0.7}

Here is my verdict:
```json
{"decision": "drop", "reason": "style only", "confidence": 0.9,}
```

<tool_call>
{"name": "click", "arguments": {"node_id": "n7"}}
</tool_call>
~~~
Pure-module style: a doc comment listing each export with its signature, `Object.freeze` on returned objects, no I/O.
</codebase_examples>

<anti_patterns>
- Regex-only "repair" that rewrites text inside strings (single-quote or smart-quote replacement). Only structural
  steps that respect JSON strings: strip think blocks, take a fenced block, take the first balanced object, drop trailing
  commas outside strings.
- Reading `finish_reason` or plain text as completion. `no_tool_call` is its own outcome; the session decides (85-07).
- Counting identical actions without the state: "scroll" three times on a page that keeps moving is progress, not a loop.
- A loop guard with hidden global state. Each guard is an object from `createLoopGuard`; tests create fresh ones.
</anti_patterns>

<error_recovery>
- A brace inside a string must not end the balanced-object scan: track `inString` and backslash escapes.
- An unclosed object (the reply was cut off) is `truncated: true` in the failure, so the caller can say "likely cut off
  by max_tokens" in its report.
- Very large replies: refuse above 1 MiB rather than scanning them.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: both modules require Node built-ins only (`crypto` for the fingerprint).
- Fixture model names, tool names and node ids are neutral (`click`, `type_text`, `scroll`, `done`, `n7`); no stack names
  (`flutter|dart|maestro|playwright|pubspec|browser_`), no real model names needed.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only (no generated data); no property-based testing; no `.feature` files.
</gotchas>

## Test list

Fixtures (`__fixtures__/model-outputs.cjs`, written first): `CLEAN`, `THINK_PREFIX`, `FENCED_JSON`, `FENCED_PLAIN`
(fence without a language), `PROSE_WRAPPED`, `TRAILING_COMMAS` (object and array), `THINK_AND_FENCE`, `BRACE_IN_STRING`
(`"reason": "use {} here"` plus prose after), `TRUNCATED`, `TOP_LEVEL_ARRAY`, `NOT_JSON`, `EMPTY`; tool messages
`toolCallOk()`, `toolCallBadArgs()` (trailing comma in arguments), `toolCallDoubleEncoded()` (arguments is a JSON string
of a JSON string), `toolCallObjectArgs()` (arguments already an object), `toolCallEmptyArgs()` (`''`),
`toolCallUnknownName()`, `toolCallTwo()` (two calls), `toolCallInContent()` (the `<tool_call>` form, tool_calls null),
`toolCallJsonInContent()` (`{"name":"click","arguments":{...}}` as content), `plainTextNoTool()` ("I have clicked the
button, the task is done." with tool_calls null).

`gateway-repair.test.cjs`:
1. `CLEAN` -> `{ ok: true, repaired: false, steps: [] }` and the value.
2. Each damaged JSON fixture -> ok, `repaired: true`, the expected value, and `steps` naming what ran
   (`strip-think`, `strip-fences`, `extract-object`, `trailing-commas`) in order.
3. `BRACE_IN_STRING` keeps `"use {} here"` intact.
4. `TRUNCATED` -> `{ ok: false, truncated: true }` with a reason saying the reply ends inside the object.
5. `TOP_LEVEL_ARRAY` and a bare string -> `ok: false`, reason "not an object"; `NOT_JSON`, `EMPTY`, `null`, a number ->
   `ok: false` with a reason; nothing throws.
6. A 1 MiB + 1 byte string -> `ok: false`, reason names the cap.
7. `extractToolCall(toolCallOk(), { toolNames: ['click', 'done'] })` -> `{ ok: true, name: 'click', args: { node_id:
   'n7' }, repaired: false, source: 'tool_calls' }`.
8. Bad, double-encoded, object and empty arguments -> ok with `repaired: true` (empty -> `{}`), except object args
   (`repaired: false`).
9. Unknown tool name -> `{ ok: false, kind: 'malformed' }`, reason names the allowed tools (the name is cut to 64 chars).
10. Two tool calls -> the first, with `extra_calls: 1`.
11. `<tool_call>` content and JSON-in-content -> ok, `source: 'content'`, `repaired: true`.
12. `plainTextNoTool()` -> `{ ok: false, kind: 'no_tool_call' }`, reason says plain text with no tool call; a message
    with neither content nor tool_calls -> `no_tool_call`; a non-object message -> `malformed`.

`gateway-loop.test.cjs`:
13. `canonicalJson` sorts keys at every depth and keeps array order; `{b:1,a:{d:2,c:3}}` equals `{a:{c:3,d:2},b:1}`.
14. `fingerprint(action, state)` is 16 lower-case hex chars, equal for key-reordered actions, different for a different
    state or action.
15. Scripted looping model: the same action on the same state -> verdicts `ok, ok, inject, stop` at steps 1-4; the
    `inject` carries `alreadyAppliedMessage(2)`; the `stop` reason says the action was repeated after "already applied".
16. Alternating A/B on constant states -> `ok, ok, ok, ok, inject, inject, stop`: stopped by step 7 (within 12).
17. The same action on a changing state 20 times with `maxSteps: 12` -> no inject; step 13 -> `stop`, reason
    `max steps 12 reached`.
18. Options validated: `repeatLimit` < 2 or `maxSteps` < 1 throws a TypeError; defaults are 3 and 12.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures and gateway-repair.cjs</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/model-outputs.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs</files>
  <action>
1. Write `model-outputs.cjs` (literal strings and message builders, each fresh). Commit `test(85-03): hand-written
   local-model reply fixtures`.
2. RED: Test list 1-12. Commit `test(85-03): failing tests for the repair shim`.
3. GREEN `gateway-repair.cjs` (header: objective 85, TRD 85-03, GW-03; "pure; structural repairs only").

```js
const MAX_REPLY_BYTES = 1024 * 1024;
// repairJson(text) -> { ok: true, value, repaired, steps } | { ok: false, reason, truncated? }
//   guard: non-string or blank -> 'empty reply'; > MAX_REPLY_BYTES -> 'reply larger than 1 MiB'
//   tryParse(t): JSON.parse; a plain object -> value; array/scalar -> remember 'not an object'
//   attempt order, each step applied to the result of the previous, parse tried after each:
//     0 as-is (trimmed)
//     1 strip-think      remove every <think>...</think> block
//     2 strip-fences     take the body of the first ``` fence (optional language tag)
//     3 extract-object   from the first '{', the balanced object (string- and escape-aware); unbalanced -> truncated
//     4 trailing-commas  drop ',' followed by optional whitespace and '}' or ']', outside strings
//     5 double-encoded   the parse gave a string that itself parses to an object
//   a step that changes nothing is not listed in `steps`
// extractToolCall(message, { toolNames }) ->
//   { ok: true, name, args, repaired, source: 'tool_calls'|'content', extra_calls? }
//   | { ok: false, kind: 'no_tool_call'|'malformed', reason }
//   tool_calls non-empty: first call; name must be in toolNames; arguments: object as-is; '' -> {} (repaired);
//     string -> repairJson (repaired when it repaired)
//   else content: '<tool_call>' ... '</tool_call>' body or the whole content through repairJson; an object with a
//     known `name` and an object `arguments` (or `parameters`) -> source 'content', repaired true
//   else -> no_tool_call: 'the model replied in plain text with no tool call'
```
Run GREEN. Commit `feat(85-03): JSON and tool-call repair shim`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-12 pass; every repair names its steps; unrepairable output and plain-text replies are explicit failures.</done>
  <recovery>If one step's output breaks a later case (for example trailing-comma removal inside a string), make the step
string-aware and add the fixture that caught it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: gateway-loop.cjs (fingerprints and the loop guard)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs</files>
  <action>
RED: Test list 13-18. Commit `test(85-03): failing tests for loop fingerprinting`.

GREEN `gateway-loop.cjs` (Node `crypto` only; header: GW-03, "an action is a loop only when it repeats on the same
state; after repeatLimit identical calls the session injects 'already applied', one more and it stops").

```js
// canonicalJson(value) -> string        sorted keys recursively; arrays in order; undefined members dropped
// fingerprint(action, state) -> sha256(canonicalJson(action) + '\n' + sha256(String(state ?? ''))).slice(0, 16)
// createLoopGuard({ repeatLimit = 3, maxSteps = 12 } = {}) -> {
//   observe(action, state) -> { verdict: 'ok'|'inject'|'stop', fingerprint, count, step, reason? }
//     step += 1; step > maxSteps -> stop 'max steps <n> reached'
//     count = occurrences of this fingerprint including this one
//     count < repeatLimit -> ok; count === repeatLimit -> inject, reason alreadyAppliedMessage(count - 1);
//     count > repeatLimit -> stop 'loop: the model repeated an action it was told was already applied'
//   get step()
// }
// alreadyAppliedMessage(times) -> 'Already applied: this exact action was taken <times> times on this same screen or
//   state and changed nothing. Choose a different action, or finish if the goal is met.'
```
Run GREEN. Commit `feat(85-03): loop fingerprinting with already-applied injection`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 13-18 pass; a scripted looping model is stopped at step 4 and an alternating one by step 7.</done>
  <recovery>If the alternating case stops later than expected, check that counts are per fingerprint over the whole
session, not consecutive runs only.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling still in progress is reported, not fixed here.
- `rg -n "require\(" plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs` shows Node built-ins only.
</verification>

<success_criteria>
- GW-03 (part): malformed JSON and tool output is repaired or reported with a reason; plain text is never "done";
  identical calls on the same state are fingerprinted, answered with "already applied", then stopped.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-03-SUMMARY.md` (through `aof-tools summary post`),
listing the repair steps in order, the failure kinds and the loop-guard verdict table for 85-06 and 85-07.
</output>
