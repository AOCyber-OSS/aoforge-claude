---
objective: 85-model-gateway
job: "02"
subsystem: review
tags: [model-gateway, json-schema, flat-schemas, lint, response-format]
requires: []
provides:
  - "lintFlatSchema: a lint that refuses every schema construct an open llama.cpp grammar bug crashes on, plus every keyword json-schema-lite would not enforce"
  - "restrictEnum, responseFormat, toolDefinition, schemaPrompt: helpers that only turn a lint-clean schema into a request"
  - "validateValue: local validation of a model reply over json-schema-lite"
  - "schemas/model/ with the refuter verdict, loadModelSchema, scanSchemaDir and a repo test that lints every shipped model schema"
affects: [85-06-gateway-core, 85-07-tool-loop-session, "objective 87", "objective 91"]
tech-stack:
  added: []
  patterns:
    - "lint-before-request: a helper lints a JSON copy of the schema and sends that copy, so what was checked is what goes out"
    - "one construct, one error: a node with a combinator is reported and not examined further"
    - "schemas/model/<name>.schema.json with $id https://aoforge.aocyber.ai/schemas/model/<name>/v1"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/flat-schemas.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs
    - plugins/aoforge/aoforge/schemas/model/refuter-verdict.schema.json
  modified: []
key-decisions:
  - "No combinator anywhere, not even a top-level anyOf on an otherwise flat object: the crash is in the server's grammar builder, not in nesting depth"
  - "The lint also refuses keywords json-schema-lite does not enforce (maximum, maxLength, minItems, uniqueItems...), because a server that ignores response_format leaves local validation as the only check"
  - "Helpers lint a JSON copy and return that copy, so a caller mutating its schema afterwards cannot change a body that was already checked"
  - "schemaPrompt lints too: every schema the gateway sends is flat, whichever way it is sent"
  - "restrictEnum only narrows: a value outside an enum the property already declares is a TypeError"
  - "scanSchemaDir checks the file name against the loader's name rule and the $id against the file name, so a schema that loadModelSchema could not load fails CI"
requirements-completed: [GW-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 32min
completed: 2026-12-22
tokens_input: 12874034
tokens_output: 85526
tokens_cache_read: 12658120
tokens_cache_write: 215760
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 02: Flat response schemas and their lint Summary

**A flat-schema lint that rejects combinators, nested objects, type unions and unenforced keywords, request helpers that refuse any schema failing it, and a `schemas/model/` directory (the refuter's keep-or-drop verdict) that a repo test lints in full.**

## Performance
- Duration: 32 min
- Tasks: 2 of 2 (5 commits: fixtures, then RED and GREEN for each task)
- Files: 5 created, 0 modified
- Tests: 80 in the two new test files (`gateway-schema.test.cjs` 73: 59 for task 1 and 14 for task 2; `model-schemas.repo.test.cjs` 7)

## Progress
- [x] Task 1: Fixture builders and gateway-schema.cjs — 63c743ab
- [x] Task 2: schemas/model/ with the refuter verdict, loader and the repo lint — 14986970

## Accomplishments

**The lint rules** (`lintFlatSchema(schema) -> [{ path, msg }]`, never throws, `''` is the root path):

| Rule | Error path | Message names |
|---|---|---|
| Input is a plain JSON object with root `type: "object"` | `''` | one root error otherwise (null, an array, a string, `{ type: 'string' }`) |
| No `anyOf`, `oneOf`, `allOf`, `not`, `$ref`, `$defs`, `definitions`, `if`, `then`, `else`, `patternProperties`, `dependentSchemas` at any node (root, property, items) | `<node>.<keyword>` | `<kw> is not allowed` |
| `properties` is a non-empty object; `additionalProperties` is exactly `false` | `properties`, `additionalProperties` | `additionalProperties must be false` |
| `required` lists exactly the property keys (no missing, extra, duplicate or non-string entry) | `required` | `required must list every property: "x" is missing` |
| A property is not an object and has no `properties` | `properties.<k>` | `nested object` |
| A property names one type: no union, a type is present, and it is string, integer, number, boolean or array | `properties.<k>.type` | `type union` |
| An array property has `items` that is a scalar schema | `properties.<k>.items` | `array of objects`, `array of arrays` |
| Keywords outside the allowlist for the position (root, property, array property, items) | `<node>.<keyword>` | `keyword "x" is not enforced by json-schema-lite` |
| An enum is a non-empty, duplicate-free array of values of the node's type; `const`, `minimum`, `minLength`, `pattern` suit the type and carry a valid value (a pattern must compile) | `<node>.enum` etc. | `enum must not be empty`, `enum has a duplicate value` |

**Helper signatures** (all in `gateway-schema.cjs`; a TypeError names the first three lint errors and `and N more`):

- `lintFlatSchema(schema)`
- `restrictEnum(schema, key, values) -> frozen copy` narrowing string property `key` to `values` (for example the node ids present in a tree)
- `responseFormat(name, schema) -> { type: 'json_schema', json_schema: { name, strict: true, schema } }`
- `toolDefinition(name, description, schema) -> { type: 'function', function: { name, description, parameters } }`
- `schemaPrompt(schema) -> 'Reply with one JSON object and nothing else. It must match this JSON Schema:\n<compact JSON>'`
- `validateValue(value, schema) -> [{ path, msg }]` (json-schema-lite)
- `loadModelSchema(name)`, `scanSchemaDir(dir)`, `MODEL_SCHEMA_DIR`

Names for `responseFormat` and `toolDefinition` match `^[a-z][a-z0-9_-]{0,63}$`; schema names for `loadModelSchema` match `^[a-z][a-z0-9-]{0,63}$`.

**The `schemas/model/` convention for objectives 87 and 91:** one `<name>.schema.json` per schema under `plugins/aoforge/aoforge/schemas/model/`, flat by the rules above, with `$id` `https://aoforge.aocyber.ai/schemas/model/<name>/v1`, loaded with `loadModelSchema('<name>')` (read once, deep-frozen, linted on load). `model-schemas.repo.test.cjs` runs `scanSchemaDir(MODEL_SCHEMA_DIR)`, so a schema added there that is not flat, is not valid JSON or carries the wrong `$id` fails CI. Objective 87 designs the reviewer's finding schema and adds it as a file here; it must stay flat (parallel scalar arrays instead of an array of objects). The refuter verdict ships now: `decision` (`keep` | `drop`), `reason` (string, min length 1), `confidence` (number, minimum 0). `maximum` is not enforced by json-schema-lite and so is not declared: a `confidence` above 1 passes validation, and the consumer must clamp or reject it.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture builders and gateway-schema.cjs | `node --test gateway-schema.test.cjs boundary.repo.test.cjs` (RED first: module not found, exit 1) | 0 | PASS |
| 2: schemas/model/ with the refuter verdict, loader and the repo lint | `node --test gateway-schema.test.cjs model-schemas.repo.test.cjs result-schemas.test.cjs stack-neutrality.repo.test.cjs boundary.repo.test.cjs` (180 tests; RED first: loader and scanner absent, exit 1) | 0 | PASS |

The TRD verification one-liner (`lintFlatSchema(loadModelSchema('refuter-verdict')).length`) printed `0`.

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | 8400c173 | test: flat and non-flat schema fixtures |
| 1 | ce628b7b | test (RED): failing tests for the flat-schema lint |
| 1 | 63c743ab | feat (GREEN): flat-schema lint and request helpers |
| 2 | 9bc82bb3 | test (RED): failing tests for model schema loading and the repo lint |
| 2 | 14986970 | feat (GREEN): model schema directory with the refuter verdict, linted by a repo test |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test gateway-schema.test.cjs model-schemas.repo.test.cjs boundary.repo.test.cjs` | 0 | PASS |
| test (scoped, neighbours) | `node --test result-schemas.test.cjs stack-neutrality.repo.test.cjs runtime-digest.test.cjs sync-runtime.test.js 10-runtime-mirror.test.cjs json-schema-lite.test.cjs stack-pack-contract.test.cjs` | 0 | PASS |
| test (full) | `npm test` in the worktree | 1 | FAIL: environmental or already present at the base, none in a file this TRD touched (Issues Encountered) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test gateway-schema.test.cjs` | 1 | FAIL (correct): `Cannot find module './gateway-schema.cjs'` |
| GREEN (task 1) | `node --test gateway-schema.test.cjs` | 0 | PASS (correct): 59 tests |
| RED (task 2) | `node --test gateway-schema.test.cjs model-schemas.repo.test.cjs` | 1 | FAIL (correct): the 59 task-1 tests pass, the loader, scanner and repo tests fail |
| GREEN (task 2) | the five-file verification command above | 0 | PASS (correct): 180 tests |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5. The lint rejects every bad fixture at the offending node with a rule-specific message and lints each good fixture clean. `responseFormat` and `toolDefinition` (and `schemaPrompt`, `restrictEnum`) throw on a schema that fails it. `restrictEnum` returns a frozen lint-clean copy. The repo test lints every file under `schemas/model/` and fails on a planted nested-anyOf and a planted nested-object schema.
- Gate failures: none in scope; see Issues Encountered for the full-suite run.

## Files Created/Modified

Created:
- `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/flat-schemas.cjs` (16 hand-built builders: 3 flat, 13 bad)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs`
- `plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs`
- `plugins/aoforge/aoforge/schemas/model/refuter-verdict.schema.json`

`gateway-schema.cjs` requires Node built-ins (`fs`, `path`) and `../json-schema-lite.cjs` only (ALLOWED class `schema`); `boundary.repo.test.cjs` passes, and it scans the new module. The mirror (`sync-runtime`, `runtime-digest`) copies `schemas/model/` recursively and its tests stayed green with no filter change.

## Decisions Made

See `key-decisions` in the frontmatter. One more worth recording: the `$id` and file-name checks live in `scanSchemaDir` (the repo test's engine) and not in the lint, because they are properties of a file in a directory, not of a schema in a request.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Lint rules beyond the TRD's sketch**
- **Found during:** Task 1
- **Issue:** The sketch listed combinators, nested objects, unions, enum shape and unknown keywords. Left alone, several constructs would still have passed the lint and then been ignored or crashed local validation: a `pattern` that does not compile makes json-schema-lite's `new RegExp` throw at validate time; `minimum`, `minLength` and `pattern` on the wrong type are silently skipped; `items` on a scalar property and `enum` on an array property do nothing useful; a property with no `type` accepts anything, including a nested object.
- **Fix:** The lint also requires a type, a keyword suited to the type with a valid value, a compilable pattern, `items` only on an array property and no `enum` on an array property. Each has a test.
- **Files modified:** `gateway-schema.cjs`, `gateway-schema.test.cjs`
- **Commit:** 63c743ab

**2. [Rule 2 - Missing critical functionality] `schemaPrompt` lints too**
- **Found during:** Task 1
- **Issue:** The TRD names only `responseFormat` and `toolDefinition` as refusing a bad schema, but `schemaPrompt` is the third way a schema reaches a server, and "every schema the gateway sends is flat" would otherwise have a hole.
- **Fix:** `schemaPrompt` lints a JSON copy and throws a TypeError like the others.
- **Commit:** 63c743ab

**3. [Rule 1 - Test scope] Dropped a planned "2-space JSON" formatting assertion**
- **Found during:** Task 2
- **Issue:** I had added a repo test requiring each model schema to equal `JSON.stringify(parsed, null, 2)`. The existing schemas, and the TRD's own snippet for the refuter verdict, use hand-compacted one-line objects, so the assertion would have forced a house style the repo does not have.
- **Fix:** Removed the assertion before the RED commit; the shipped file follows the TRD's text exactly.

Otherwise the TRD was executed as written.

## Issues Encountered

**Full `npm test` (worktree, exit 1).** The run took far longer than the usual 7 minutes, under load from other worktrees' runs. None of the failures involve a file this TRD touched:

- `aoforge-watch.test.cjs` and `handoff-e2e.test.cjs` (6 and 5 tests in the full run): the daemon does not start inside this worktree, which has no `node_modules`. The same 7 failures in `aoforge-watch.test.cjs` reproduce on an extract of the base commit `f632b51b` in a scratch directory, and the file passes 35/35 in the main checkout, which has `node_modules`.
- `watcher-shell.test.cjs`: it sat for 8 minutes on a spawned `fish` shell with no output. I ended that one test process, which my own `npm test` had started, so the file reports as failed.
- `stack init against the real fleet` and `trades: draft has no unaccepted conflict` (`stack-drafter-fleet.test.cjs`): they read the real repositories of the machine's fleet.
- `SC1 behavioral audit` (`planning-writes.audit.test.js`): `spawnSync ... EPIPE` under load; the file passes 65/65 when run alone.
- `E2E1: SELF-TEST reconcile dry-run against this repo ROADMAP` (`roadmap-reconcile.test.cjs`): reported the unticked `85-02` line once the SUMMARY existed. `roadmap update-job-progress 85` ticked it and the file then passes 82/82.

A manual `aoforge-watch start --foreground` I ran to look at the daemon failure appended a few lines to the real `~/.claude/aoforge/state/watch/aoforge-watch.log`; the process exited and left no pid file.

## User Setup Required

None.

## Next Objective Readiness

Ready. TRD 85-06 (the gateway core, "schema-valid ask with one retry") and 85-07 (the tool-loop session) can import `responseFormat`, `toolDefinition`, `schemaPrompt`, `validateValue` and `restrictEnum` from `review/gateway-schema.cjs` and call `validateValue` on every reply. GW-02 is delivered for schemas, lint and validation; sending `response_format` and retrying a reply that fails validation belong to 85-06. Objective 87 adds the reviewer's schema under `schemas/model/`; objective 91 loads `refuter-verdict`.

## Self-Check: PASSED

All five created files and the SUMMARY exist; all five commit hashes (8400c173, ce628b7b, 63c743ab, 9bc82bb3, 14986970) are in the log.
