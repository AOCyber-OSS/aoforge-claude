---
objective: 85-model-gateway
job: "03"
subsystem: review
tags: [model-gateway, repair-shim, loop-guard, tool-calls, json]
requires: []
provides:
  - "repairJson(text): structural repair of local-model JSON, with the steps it applied"
  - "extractToolCall(message, { toolNames }): tool_calls, content and plain-text outcomes"
  - "canonicalJson, fingerprint, createLoopGuard, alreadyAppliedMessage: loop fingerprinting"
affects: [85-06, 85-07]
tech-stack:
  added: []
  patterns: ["pure module, Object.freeze on returned objects, structural repairs only", "guard state in a closure, no module-level state"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/model-outputs.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-repair.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-loop.test.cjs
  modified: []
key-decisions:
  - "A reply that is valid JSON but not an object (array, scalar) fails at once as 'not an object'; the shim never lifts an inner object out of an array"
  - "strip-fences takes the first fence whose body starts with { or [, so a fenced code sample before the verdict is skipped"
  - "An orphan </think> keeps what follows it and an unclosed <think> drops what follows it; a reply that is only a think block is a failure, not an empty object"
  - "A bare-content reply needs an arguments or parameters key to count as a tool call; inside <tool_call> tags a name alone is enough"
  - "Loop counts are per fingerprint over the whole session, not consecutive runs, so alternating A/B is stopped at step 7"
requirements-completed: [GW-03]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 27min
completed: 2026-12-22
tokens_input: 4668327
tokens_output: 63269
tokens_cache_read: 4553004
tokens_cache_write: 115235
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 03: The repair shim and the loop guard Summary

**Pure repair shim for local-model JSON and tool-call output (strip think/fences, balanced-object extraction, trailing commas, double encoding) plus a state-aware loop guard that injects "already applied" on the third identical call and stops on the fourth.**

## Performance
- Duration: 27 min (most of it the full `npm test` run, 22 min)
- Tasks: 2 of 2
- Files: 5 created, 0 modified, 656 lines

## Progress
- [x] Task 1: Fixtures and gateway-repair.cjs — 381f5715
- [x] Task 2: gateway-loop.cjs (fingerprints and the loop guard) — 2b1a2389

## Accomplishments
- `repairJson(text)` turns the usual local-model damage into the intended object and names each step it applied; output it cannot repair comes back as `{ ok: false, reason }`, with `truncated: true` when the reply ends inside the object. A reply over 1 MiB is refused before scanning, and nothing throws.
- `extractToolCall(message, { toolNames })` reads `tool_calls` (first call, `extra_calls` for the rest), repairs malformed arguments through `repairJson`, recovers a call written into content (`<tool_call>` block or bare JSON, `arguments` or `parameters`), and reports a plain-text reply with `tool_calls: null` as `no_tool_call`, never as done.
- `createLoopGuard` fingerprints an action together with the state it was chosen from: `ok, ok, inject, stop` for the same action on the same state, `ok x4, inject, inject, stop` for alternating A/B (stopped at step 7, inside 12), and no inject at all for the same action on a changing state until `maxSteps`.
- 39 repair tests and 15 loop tests over 21 hand-written reply fixtures and 15 tool-message builders.

### Repair steps, in the order they are tried (for 85-06)
Each step runs on the previous step's output, the parse is tried after each, and a step that changes nothing is not listed in `steps`:

| # | Step | What it does |
|---|---|---|
| 0 | (as is) | the trimmed text is parsed first; a clean reply has `repaired: false`, `steps: []` |
| 1 | `strip-think` | removes `<think>...</think>`; an orphan `</think>` keeps what follows; an unclosed `<think>` drops what follows |
| 2 | `strip-fences` | body of the first ``` fence that starts with `{` or `[` (else one that contains `{`); an unclosed fence counts |
| 3 | `extract-object` | the balanced object from the first `{`, string- and escape-aware |
| 4 | `trailing-commas` | drops `,` before `}` or `]`, outside strings |
| - | `double-encoded` | listed where it happens: the parse gave a string that itself repairs to an object |

### Failure kinds (for 85-06 and 85-07)
| Source | Shape | When |
|---|---|---|
| `repairJson` | `{ ok: false, reason }` | empty or non-string reply; over 1 MiB; no `{` found; balanced but still invalid; JSON that is an array or a scalar ("not an object"); only a think block |
| `repairJson` | `{ ok: false, reason, truncated: true }` | the reply ends inside the object ("likely cut off by max_tokens" is the caller's wording) |
| `extractToolCall` | `{ ok: false, kind: 'no_tool_call', reason }` | plain text with `tool_calls` null, or neither content nor tool calls, or content JSON that is not a call |
| `extractToolCall` | `{ ok: false, kind: 'malformed', reason }` | unknown tool (reason lists the allowed tools, the name cut to 64 chars), no function name, arguments not an object or not repairable, a `<tool_call>` block that is empty or not JSON, a non-object message; `truncated: true` is added when the arguments or block were cut off |

Success is `{ ok: true, name, args, repaired, source: 'tool_calls' | 'content' }`, with `extra_calls` when more than one call came. Empty arguments become `{}` with `repaired: true`; arguments that already are an object give `repaired: false`; a call recovered from content is always `repaired: true`.

### Loop-guard verdict table (for 85-06 and 85-07)
`observe(action, state)` returns `{ verdict, fingerprint, count, step, reason? }`. `count` is the number of times this fingerprint has been seen in the session, this call included. Defaults: `repeatLimit` 3, `maxSteps` 12.

| Condition (checked in this order) | verdict | reason |
|---|---|---|
| `step > maxSteps` | `stop` | `max steps <maxSteps> reached` |
| `count < repeatLimit` | `ok` | none |
| `count === repeatLimit` | `inject` | `alreadyAppliedMessage(count - 1)`: the session sends it as the tool result and the model gets one more try |
| `count > repeatLimit` | `stop` | `loop: the model repeated an action it was told was already applied` |

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures and gateway-repair.cjs | `node --test .../gateway-repair.test.cjs .../boundary.repo.test.cjs` | 0 | PASS (102 tests) |
| 2: gateway-loop.cjs | `node --test .../gateway-loop.test.cjs .../gateway-repair.test.cjs .../boundary.repo.test.cjs` | 0 | PASS (117 tests) |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | ff4d425f | test: hand-written local-model reply fixtures |
| 1 | 772aefee | test (RED): failing tests for the repair shim |
| 1 | 381f5715 | feat (GREEN): JSON and tool-call repair shim |
| 2 | e8521954 | test (RED): failing tests for loop fingerprinting |
| 2 | 2b1a2389 | feat (GREEN): loop fingerprinting with already-applied injection |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test gateway-repair.test.cjs gateway-loop.test.cjs boundary.repo.test.cjs` | 0 | PASS (117 pass, 0 fail) |
| test (full) | `npm test` | 1 | 15177 pass, 16 fail, 101 skipped; none owned by this TRD (see Issues Encountered) |
| requires | `rg -n "require\(" gateway-repair.cjs gateway-loop.cjs` | 0 | PASS (only `crypto`, in gateway-loop.cjs; gateway-repair.cjs requires nothing) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test gateway-repair.test.cjs` | 1 | FAIL (correct: `Cannot find module './gateway-repair.cjs'`) |
| GREEN (Task 1) | `node --test gateway-repair.test.cjs` | 0 | PASS (39 tests) |
| RED (Task 2) | `node --test gateway-loop.test.cjs` | 1 | FAIL (correct: `Cannot find module './gateway-loop.cjs'`) |
| GREEN (Task 2) | `node --test gateway-loop.test.cjs` | 0 | PASS (15 tests) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (repair names its steps; unrepairable output reported with a reason; `no_tool_call` is its own outcome; third identical call injects and the fourth stops, with the state in the fingerprint)
- Gate failures: none owned by this TRD

## Files Created/Modified
- `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/model-outputs.cjs` (fixtures)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-repair.cjs` and `gateway-repair.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/review/gateway-loop.cjs` and `gateway-loop.test.cjs`

## Decisions Made
- Valid JSON that is not an object (array, number, boolean, null) fails at once as "not an object". The shim never lifts an inner object out of an array: that would be guessing. A leading balanced array followed by prose is treated the same way.
- `strip-fences` prefers the first fence whose body starts with `{` or `[`, so a fenced diff before the verdict does not hide it; a fence nobody closed still counts, because a complete object inside one is common.
- `strip-think` handles the three shapes seen from local models: a closed block, a closing tag only (the chat template opened it), and an opening tag never closed. A reply that is only a think block is its own failure reason, not "truncated".
- A bare content reply is a tool call only with an `arguments` or `parameters` key (or a known name inside `<tool_call>` tags); `{"name": "John"}` stays plain text. A bare call that was cut off after `"name"` is `malformed` with `truncated: true`, not plain text.
- The state in a fingerprint is `String(state ?? '')`, so the caller passes a digest string, not an object.

## Deviations from Plan

None - TRD executed as written. Additions inside the TRD's scope, none needing a rule: extra fixtures (`ORPHAN_CLOSE_THINK`, `THINK_ONLY`, `TWO_FENCES`, `BRACE_ESCAPED_QUOTE`, `COMMA_IN_STRING`, `TRUNCATED_NESTED`, `ARRAY_THEN_PROSE`, `DOUBLE_ENCODED`, `BROKEN_OBJECT`, five more tool-message builders) and tests beyond the 18 listed cases (13b, 14b-d, 15b-c, 17b-d, and the 2b-2d, 3b, 4b, 5b, 6b, 8b-c, 9b-c, 11b-c, 12c-e groups).

The SUMMARY output path is `85-03-SUMMARY.md` as the TRD's `<output>` block says.

## Issues Encountered

`npm test` in the worktree: 16 failures, all outside this TRD.

- 12 tests in `aoforge-watch.test.cjs`, `aoforge-watch-files`, the multi-project CLI and the handoff pipeline end-to-end suite: the daemon does not start. The worktree has no `node_modules`, so `node-pty` is missing. Environmental, as the dispatch warned.
- 2 fish-shell tests (`watcher-shell` W-3, `wrappers/fish` FW-9): `fish` is not usable here (W-3 ran to its 600 s timeout). Environmental.
- 1 `stack-drafter-fleet` "trades" test: it reads the real project fleet on this machine and finds `npx vitest --run` against `npm test`. It fails the same way on the main checkout at the base commit, so it predates this TRD.
- 1 `roadmap-reconcile` E2E1 self-test: it reported `85-03` unticked in ROADMAP.md while this TRD's SUMMARY already existed. That is ordinary bookkeeping, closed by `trd finalize` (roadmap progress); re-run after finalize, see Next Objective Readiness.

## User Setup Required

None

## Next Objective Readiness

85-06 (gateway core) takes `repairJson` for its retry-once policy: one retry on `ok: false`, then report `reason`, and `truncated` becomes "likely cut off by max_tokens". 85-07 (tool-loop session) takes `extractToolCall` and the loop guard: `no_tool_call` is for the session to decide (never treat it as done), `inject` sends `alreadyAppliedMessage(count - 1)` as the tool result, `stop` ends the run with the guard's `reason`. Neither module has side effects, so both can be driven from scripted replies.

## Self-Check: PASSED

- Files: all five created files exist.
- Commits: ff4d425f, 772aefee, 381f5715, e8521954, 2b1a2389 all found.
- Tests: scoped gates exit 0; the 16 `npm test` failures are listed above and none touches the review library.
