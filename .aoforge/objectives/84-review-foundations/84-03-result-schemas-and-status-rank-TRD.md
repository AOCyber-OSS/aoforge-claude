---
objective: 84-review-foundations
trd: "03"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/schemas/impact-result.schema.json
  - plugins/aoforge/aoforge/schemas/standup-result.schema.json
  - plugins/aoforge/aoforge/schemas/verify-result.schema.json
  - plugins/aoforge/aoforge/bin/lib/stack-packs-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs
  - plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/review-results.cjs
autonomous: true
requirements: [FND-05]
must_haves:
  truths:
    - "An impact result (status, engine, widen, symbols, dependents, tests, surfaces) and a standup result (status, phase, handle, endpoints, readiness, artifacts) validate against their own schemas; malformed ones report the failing path"
    - "A finding may carry `evidence` (test | flow | check | agreement), `fingerprint` and `confidence`; a v1 finding without them still validates"
    - "Every status value any result schema allows has a rank, and only `pass` ranks as pass: merging `pass` with `skipped`, `missing`, `fail` or `error` never yields `pass`"
    - "An unknown status merges as `error` (today it silently merges as `pass`)"
    - "The new schemas use only keywords json-schema-lite enforces, so no constraint is silently ignored"
  artifacts:
    - path: plugins/aoforge/aoforge/schemas/impact-result.schema.json
      provides: "the pack impact hook's stdout contract"
      contains: "\"widen\""
    - path: plugins/aoforge/aoforge/schemas/standup-result.schema.json
      provides: "the pack standup hook's stdout contract"
      contains: "\"readiness\""
    - path: plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs
      provides: "validateResult(kind, value) for verify | impact | standup; RESULT_KINDS"
      exports: [validateResult, RESULT_KINDS, schemaFor]
    - path: plugins/aoforge/aoforge/bin/lib/stack-packs-cli.cjs
      provides: "STATUS_RANK with skipped; mergeStatus treats an unknown status as error"
      contains: "skipped"
  key_links:
    - from: "review/result-schemas.cjs validateResult"
      to: "schemas/{verify,impact,standup}-result.schema.json"
      via: "json-schema-lite validate over the schema read relative to __dirname"
      pattern: "result.schema.json"
    - from: "result-schemas.test.cjs status modelling"
      to: "stack-packs-cli.cjs STATUS_RANK / mergeStatus"
      via: "every enum value collected from the three schemas must have a rank above pass, except pass"
      pattern: "STATUS_RANK"
---

# TRD 84-03: Result schemas (`impact`, `standup`, finding keys) and never-pass status modelling

<objective>
Define what a pack's `impact` and `standup` hooks print, let findings carry evidence and a fingerprint, and make
`skipped` and `missing` impossible to merge into `pass`. Also close the hole that an unknown status merges as `pass`.

Purpose: FND-05. Objectives 86 (fingerprint markers), 87 (evidence gating), 89 (standup) and 90 (impact) build on these
documents; they must exist and be validated before a pack ships against them.
Output: two new schemas, the extended verify-result finding, `lib/review/result-schemas.cjs`, the STATUS_RANK change and
tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/
├── schemas/
│   ├── impact-result.schema.json      ← CREATE
│   ├── standup-result.schema.json     ← CREATE
│   └── verify-result.schema.json      ← MODIFY (finding evidence, fingerprint, confidence)
└── bin/lib/
    ├── stack-packs-cli.cjs            ← MODIFY (STATUS_RANK, mergeStatus)
    ├── review/result-schemas.cjs      ← CREATE
    ├── review/result-schemas.test.cjs ← CREATE
    └── __fixtures__/review-results.cjs ← CREATE (hand-built builders)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.4 impact/standup/evidence bullets; §13 finding policy: a skipped target is not a pass)
@plugins/aoforge/aoforge/schemas/verify-result.schema.json
</context>

<embedded_context>

<codebase_examples>
stack-packs-cli.cjs today:

```js
// Worst first. `missing` never counts as `pass`: a pack that is expected but cannot run blocks.
const STATUS_RANK = Object.freeze({ error: 3, missing: 2, fail: 1, pass: 0 });
function mergeStatus(statuses) {
  if (!statuses.length) return 'pass';
  return statuses.reduce((worst, s) => (STATUS_RANK[s] > STATUS_RANK[worst] ? s : worst), 'pass');
}
```

`STATUS_RANK['bogus']` is `undefined`, and `undefined > 0` is false, so `mergeStatus(['bogus'])` returns `'pass'`.
`verifyPacksCli` maps the merged status to an exit code: `pass` 0, `fail` 1, anything else 2.

verify-result finding today (no `additionalProperties: false`, so new optional keys are compatible):

```json
"findings": { "type": "array", "items": { "type": "object", "required": ["severity", "message"],
  "properties": { "id": {...}, "severity": { "enum": ["error", "warning", "info"] }, "tool": {...}, "file": {...},
                  "line": { "type": "integer", "minimum": 0 }, "message": {...}, "fix_available": {...} } } }
```

Schema files are read relative to the module: `path.join(__dirname, '..', '..', 'schemas', 'verify-result.schema.json')`
from `bin/lib/`; from `bin/lib/review/` it is `path.join(__dirname, '..', '..', '..', 'schemas', ...)`.
</codebase_examples>

<anti_patterns>
- No `maximum`, `minItems`, `if/then`, `allOf` or `format` other than `date`: json-schema-lite ignores them silently,
  so a constraint written with them is a lie. Range limits it cannot express (confidence <= 1) are stated in the
  description and enforced by the consumer later.
- No stack names in schema text: the `widen` description says "a lockfile, a dependency manifest, a generated file
  or an asset changed", never a stack-specific manifest name.
- Do not add `skipped` to verify-result's top-level status enum: pack verify output stays contract 1
  (`pass|fail|missing|error`, steps may be `skipped`). `skipped` is a review target status and lives in the two new
  schemas and in STATUS_RANK.
- Do not make `via` (how a dependent was found) a closed enum: engines differ. It is a lowercase token; `name-match`
  is the reserved label for recall-only matches (documented).
</anti_patterns>

<error_recovery>
- `stack-packs.test.cjs` 'mergeStatus orders error > missing > fail > pass' must stay green: only relative order and
  the new rows change. Do not edit that file (84-02 owns it this wave); put new assertions in result-schemas.test.cjs.
- If a schema fails to parse in a test, run `node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral;
  no emails, names, home paths or real secrets (example URLs use `http://127.0.0.1:<port>` or 192.0.2.x, never 8080);
  commits only through `aof-tools commit`; no direct writes under `.aoforge/`.
- `lib/review/result-schemas.cjs` may require only Node built-ins and `../json-schema-lite.cjs` (84-07's boundary
  guard). The status rank stays in the stack layer (`stack-packs-cli.cjs`); review code imports it from there.
- New rank, worst first: `error 4 > missing 3 > skipped 2 > fail 1 > pass 0`. `skipped` sits with `missing` (both
  mean "not checked"), above `fail`, consistent with verify's rule that a check that could not run outranks a finding.
- These are pack-to-core contract documents, not model-output schemas: objective 85's flat-schema lint (GW-02) is for
  what is sent to a model in `response_format`, so nesting here is allowed (one level of item objects).
</gotchas>

## Test list

Fixture builders first (`__fixtures__/review-results.cjs`, hand-built, fresh object per call): `impactResult(over)`,
`standupResult(over)`, `finding(over)`, each a complete valid document with neutral data (files `src/a.js`, test id
`test/a.test.js::adds`, surface `route:/settings`, endpoint `http://127.0.0.1:43123`).

Impact (`describe('impact-result')`):
1. `impactResult()` validates with `[]`; with `status: 'skipped', reason: 'no engine for this change'` too.
2. Missing `status` -> issue at `status`; `status: 'ok'` -> issue.
3. `symbols[0]` without `file` -> issue at `symbols.0`; `start_line: 0` -> issue.
4. `dependents[0].via: 'Name Match'` -> issue (pattern `^[a-z][a-z0-9-]*$`); `via: 'name-match'` passes.
5. `widen: [{ reason: 'lockfile changed', path: 'package-lock.json' }]` passes; a widen entry without `reason` fails.
Standup (`describe('standup-result')`):
6. `standupResult()` validates; `phase: 'deploy'` -> issue (phase enum: toolchain, install, setup, services, run, ready,
   seed, test, teardown).
7. `readiness[0].kind: 'ping'` -> issue (kind enum: service, tcp, http, log); `endpoints[0]` without `url` -> issue.
Findings (`describe('verify-result finding keys')`):
8. `finding({ evidence: [{ kind: 'test', artifact: 'junit.xml' }], fingerprint: 'f0a1b2c3d4e5', confidence: 0.8 })` passes.
9. `evidence[0].kind: 'opinion'` -> issue; `fingerprint: ''` -> issue; `confidence: -0.1` -> issue.
10. A v1 finding (`severity` + `message` only) still passes (compat).
validateResult (`describe('validateResult')`):
11. `validateResult('impact', impactResult())` -> `[]`; `validateResult('nope', {})` throws naming RESULT_KINDS.
Status modelling (`describe('status rank')`):
12. Collect every status enum value from the three schemas (top-level `status`, `steps.items.status`,
    `readiness.items.status`): each has an own STATUS_RANK entry; only `pass` has rank 0.
13. For each non-pass status s: `mergeStatus(['pass', s]) === s` and `mergeStatus([s, 'pass']) === s`.
14. Order: `mergeStatus(['fail', 'skipped']) === 'skipped'`; `mergeStatus(['skipped', 'missing']) === 'missing'`;
    `mergeStatus(['missing', 'error']) === 'error'`.
15. `mergeStatus(['pass', 'bogus']) === 'error'`; `mergeStatus(['bogus']) === 'error'`; `mergeStatus([]) === 'pass'`.
Subset guard (`describe('json-schema-lite subset')`):
16. Walk the impact, standup and verify-result schemas: every keyword is in the supported set (plus annotation-only
    `$schema`, `$id`, `$defs`, `title`, `description`, `schema_version`); `maximum` placed in a copy is reported.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: builders, impact/standup schemas, finding keys and validateResult</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/review-results.cjs, plugins/aoforge/aoforge/schemas/impact-result.schema.json, plugins/aoforge/aoforge/schemas/standup-result.schema.json, plugins/aoforge/aoforge/schemas/verify-result.schema.json, plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs, plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs</files>
  <action>
1. Builders (`__fixtures__/review-results.cjs`) as in the Test list.
2. RED: `review/result-schemas.test.cjs` cases 1-11 and 16; run (fails: no module, no schemas). Commit
   `test(84-03): failing tests for impact/standup results and finding keys`.
3. GREEN, schemas in the verify-result style (`$schema`, `$id` `https://aoforge.aocyber.ai/schemas/<name>/v1`,
   `schema_version: 1`, `title`, `description`, `required: ["status"]`; no root `additionalProperties: false`, matching
   verify-result, so later optional keys stay compatible):
   - impact-result: `status` enum `pass|fail|missing|error|skipped`; `engine` (string; `core-fallback` is the core
     tree-sitter fallback); `summary`, `reason`, `install_hint` strings; `truncated` boolean; `widen` array of
     `{ required: [reason], properties: { reason, path } }` (non-empty = run the full suite); `symbols` array of
     `{ required: [file, name], properties: { file, name, kind, start_line (integer min 1), end_line (integer min 1) } }`;
     `dependents` array of `{ required: [file, of, via], properties: { file, symbol, of, via (pattern ^[a-z][a-z0-9-]*$) } }`;
     `tests` array of `{ required: [id], properties: { id, file, reason } }`; `surfaces` array of
     `{ required: [id, kind], properties: { id, kind, target, file } }` (`target` = a pack ui target id). Description:
     printed by a pack's `impact` hook (stack-pack.schema.json, contract 2); an engine that is not installed reports
     `missing`; `name-match` dependents are recall candidates only.
   - standup-result: `status` (same enum); `phase` enum (toolchain, install, setup, services, run, ready, seed, test,
     teardown: where it stopped or what it reached); `handle` string (opaque; passed back for teardown); `summary`,
     `reason`, `install_hint`; `endpoints` array of `{ required: [name, url], properties: { name, url, port (integer min 1) } }`;
     `readiness` array of `{ required: [kind, status], properties: { kind enum service|tcp|http|log, target, status enum pass|fail|skipped, duration_ms (integer min 0) } }`;
     `artifacts` (verify-result's shape); `duration_ms`.
   - verify-result findings `properties` gain `evidence` (array of `{ required: [kind], properties: { kind enum
     test|flow|check|agreement, artifact, detail } }`), `fingerprint` (string, minLength 1; stable id: file, symbol or
     hunk anchor, rule class and normalised claim, never a line number; computed by the review code),
     `confidence` (number, minimum 0; 0..1 by convention, stated in the description). Update the description: the
     review adds these optional keys; status enum unchanged.
   - `lib/review/result-schemas.cjs`: `RESULT_KINDS = Object.freeze(['verify', 'impact', 'standup'])`,
     `schemaFor(kind)` (cached JSON.parse of `<schemas>/<kind>-result.schema.json`, throws on an unknown kind naming
     RESULT_KINDS), `validateResult(kind, value)` -> json-schema-lite issues (`[{ path, msg }]`).
   Run (GREEN). Commit `feat(84-03): impact and standup result schemas; finding evidence and fingerprint`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-11 and 16 pass; the two schemas exist and use only supported keywords; verify-result keeps its v1 status
enum and accepts the three new finding keys.</done>
  <recovery>If an `$id` collides with an existing schema id, use `.../impact-result/v1` and `.../standup-result/v1`
exactly; ids are documentation only (json-schema-lite ignores `$id`).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: skipped and unknown statuses never merge as pass</name>
  <files>plugins/aoforge/aoforge/bin/lib/stack-packs-cli.cjs, plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs</files>
  <action>
RED: add cases 12-15 to result-schemas.test.cjs (require `../stack-packs-cli.cjs`); run: 12 fails (no `skipped` rank)
and 15 fails (`bogus` merges as `pass`). Commit `test(84-03): failing status-rank tests (skipped, unknown)`.

GREEN in stack-packs-cli.cjs:
```js
// Worst first: error > missing > skipped > fail > pass. `missing` and `skipped` both mean "not checked" and never
// count as `pass` (PROPOSAL-pr-review §13); an unknown status counts as `error`, never as `pass`.
const STATUS_RANK = Object.freeze({ error: 4, missing: 3, skipped: 2, fail: 1, pass: 0 });
function mergeStatus(statuses) {
  if (!statuses.length) return 'pass';
  return statuses.reduce((worst, s) => {
    const known = Object.prototype.hasOwnProperty.call(STATUS_RANK, s) ? s : 'error';
    return STATUS_RANK[known] > STATUS_RANK[worst] ? known : worst;
  }, 'pass');
}
```
Update the `verifyPacksCli` comment (exit 2 also covers `skipped`; code unchanged). Run the status tests and
`stack-packs.test.cjs` (its mergeStatus test must stay green). Commit `fix(84-03): skipped and unknown statuses never
merge as pass`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs  (exit 0)</verify>
  <done>Cases 12-15 pass; `mergeStatus(['pass','bogus'])` is `error`; stack-packs.test.cjs unchanged and green.</done>
  <recovery>If some caller relied on the numeric values (grep `STATUS_RANK[` across bin/lib and the pack plugins),
keep the relative order and fix the caller to compare ranks, not literals.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling in progress (for example 84-02 editing
  stack-packs.test.cjs) is reported, not fixed here.
- `rg -n -i 'flutter|\bdart\b|maestro|playwright|pubspec' plugins/aoforge/aoforge/schemas/impact-result.schema.json plugins/aoforge/aoforge/schemas/standup-result.schema.json` prints nothing.
</verification>

<success_criteria>
- FND-05: impact and standup result schemas exist; findings may carry `evidence` and `fingerprint`; `skipped` and
  `missing` (and any unknown status) can never rank as pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-03-SUMMARY.md` (through `aof-tools summary
post`), with the final field lists of both schemas and the rank order for 84-09's docs.
</output>
