---
objective: 85-model-gateway
trd: "02"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/flat-schemas.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs
  - plugins/aoforge/aoforge/schemas/model/refuter-verdict.schema.json
  - plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs
autonomous: true
requirements: [GW-02]
must_haves:
  truths:
    - "lintFlatSchema rejects any schema with anyOf/oneOf/allOf/not/$ref/$defs at any depth, a nested object, an array of objects or arrays, a type union, or a keyword json-schema-lite does not enforce"
    - "A flat schema (top-level object, additionalProperties false, every property required, scalar or scalar-array properties) lints clean"
    - "responseFormat and toolDefinition refuse a schema that fails the lint, so no non-flat schema can be turned into a request body"
    - "restrictEnum narrows a string property to the ids actually present (for example node ids in a tree) and the result still lints clean"
    - "A repo test lints every schema under schemas/model/ and fails on a planted nested-anyOf or nested-object schema"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs
      provides: "lintFlatSchema, restrictEnum, responseFormat, toolDefinition, schemaPrompt, validateValue, loadModelSchema, scanSchemaDir, MODEL_SCHEMA_DIR"
      exports: ["lintFlatSchema", "restrictEnum", "responseFormat", "toolDefinition", "schemaPrompt", "validateValue", "loadModelSchema", "scanSchemaDir", "MODEL_SCHEMA_DIR"]
    - path: plugins/aoforge/aoforge/schemas/model/refuter-verdict.schema.json
      provides: "the refuter's flat keep-or-drop verdict"
      contains: "\"additionalProperties\": false"
    - path: plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs
      provides: "lint of every shipped model schema plus planted-bad controls"
      min_lines: 40
  key_links:
    - from: "gateway-schema.cjs validateValue"
      to: "lib/json-schema-lite.cjs validate"
      via: "require('../json-schema-lite.cjs')"
      pattern: "json-schema-lite"
    - from: "model-schemas.repo.test.cjs"
      to: "schemas/model/*.schema.json"
      via: "scanSchemaDir(MODEL_SCHEMA_DIR)"
      pattern: "scanSchemaDir"
---

# TRD 85-02: Flat response schemas and their lint

<objective>
Make "schemas stay flat" a rule the code enforces: a lint that rejects nested `anyOf`, nested objects and every other
construct an open llama.cpp grammar bug crashes on, helpers that turn only lint-clean schemas into `response_format` and
tool definitions, a validator over `json-schema-lite`, and the first shipped model schema (the refuter's keep-or-drop
verdict) under a new `schemas/model/` directory that a repo test lints in full.

Purpose: GW-02. "Requests use `response_format` `json_schema` with flat schemas; a lint test rejects nested
`anyOf`/objects in any review schema; responses are validated with `json-schema-lite`." A local server that ignores
`response_format` still gets its output validated locally, so the lint also refuses keywords json-schema-lite would not
enforce.
Output: fixtures, `gateway-schema.cjs` with tests, `refuter-verdict.schema.json`, `model-schemas.repo.test.cjs`.
</objective>

<file_tree>
plugins/aoforge/aoforge/
├── bin/lib/review/
│   ├── __fixtures__/flat-schemas.cjs     ← CREATE
│   ├── gateway-schema.cjs                ← CREATE
│   ├── gateway-schema.test.cjs           ← CREATE
│   └── model-schemas.repo.test.cjs       ← CREATE
└── schemas/model/
    └── refuter-verdict.schema.json       ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.5 "Flat JSON-schema constrained output", §9 the refuter's one keep-or-drop judgment)
@plugins/aoforge/aoforge/bin/lib/json-schema-lite.cjs (the keywords it enforces; validate(value, schema) -> [{path, msg}])
@plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs (how a review module locates aoforge/schemas/ and freezes a parsed schema)
@plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs (the "uses only keywords json-schema-lite enforces" walk, $id convention)
</context>

<embedded_context>

<codebase_examples>
Locating and freezing schemas (review/result-schemas.cjs):
```js
const { validate } = require('../json-schema-lite.cjs');
const SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas');
function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
function validateResult(kind, value) { return validate(value, schemaFor(kind)); }
```
json-schema-lite enforces: `$ref`, `type` (string or union array), `const`, `enum`, `pattern`, `minLength`,
`format: date`, `minimum`, `required`, `properties`, `additionalProperties`, `propertyNames`, `items`, `uniqueItems`,
`anyOf`, `oneOf`. It ignores `maximum`, `maxLength`, `minItems`, `maxItems`, `default`, `examples` and the rest.
Existing `$id` convention: `https://aoforge.aocyber.ai/schemas/<name>/v1`; the model schemas use
`https://aoforge.aocyber.ai/schemas/model/<name>/v1`.

OpenAI-compatible request shapes the helpers build:
```js
{ type: 'json_schema', json_schema: { name: 'refuter_verdict', strict: true, schema } }          // response_format
{ type: 'function', function: { name: 'click', description: '...', parameters: schema } }        // one tool
```
</codebase_examples>

<anti_patterns>
- A lint that throws on odd input. It returns `[{ path, msg }]` for anything (null, an array, a cycle-free deep object);
  the gateway calls it on caller-supplied schemas.
- Allowing `anyOf` "only at the top level". The rule is no combinators anywhere: the crash is in the server's grammar
  builder, not in nesting depth alone.
- Mutating the caller's schema in `restrictEnum`: return a new frozen copy.
- Designing the reviewer's finding schema here: that is objective 87's decision. This TRD ships only the refuter verdict,
  which proposal §9 fully specifies.
</anti_patterns>

<error_recovery>
- If `sync-runtime` or a mirror test enumerates `schemas/` and trips on the new `model/` subdirectory, read the test:
  the mirror copies directories recursively; fix the enumerating test's filter only when it assumed a flat directory,
  and say so in the SUMMARY.
- If the stack-neutrality guard flags a word in a schema description, reword the description.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: `gateway-schema.cjs` may require Node built-ins and `../json-schema-lite.cjs` (ALLOWED, class
  `schema`) only.
- Stack-neutrality scans `aoforge/schemas/` too: no `flutter|dart|maestro|playwright|pubspec|browser_`.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Fixtures (`__fixtures__/flat-schemas.cjs`, written first, by hand): `flatAction()` (action enum
`click|type|scroll|back|done`, `node_id` string, `text` string), `flatVerdict()`, `flatWithArray()` (`tags`: array of
string enum), and bad ones: `nestedObject()`, `arrayOfObjects()`, `nestedAnyOf()` (a property with `anyOf`),
`topAnyOf()`, `withOneOf()`, `withAllOf()`, `withRef()` (`$ref` + `$defs`), `typeUnion()` (`type: ['string','null']`),
`openObject()` (no `additionalProperties: false`), `notAllRequired()`, `unenforcedKeyword()` (`maximum`), `emptyEnum()`,
`arrayOfArrays()`.

`gateway-schema.test.cjs`:
1. Each good fixture lints to `[]`.
2. Each bad fixture lints to at least one error whose `path` points at the offending node and whose `msg` names the rule
   (`nested object`, `array of objects`, `anyOf`, `oneOf`, `allOf`, `$ref`, `type union`, `additionalProperties`,
   `required`, `not enforced`, `enum`).
3. Non-schemas (`null`, `[]`, `'x'`, `{ type: 'string' }`) lint to one root error and never throw.
4. `restrictEnum(flatAction(), 'node_id', ['n1', 'n7'])` -> a new schema with that enum, lint-clean, original unchanged
   and the result frozen; throws a TypeError for an unknown key, a non-string property, an empty list, duplicates or a
   non-string value.
5. `responseFormat('refuter_verdict', flatVerdict())` -> the json_schema shape with `strict: true`; a bad schema throws a
   TypeError whose message lists the lint errors; a bad name (`'Bad Name'`) throws.
6. `toolDefinition('click', 'Click a node', flatAction())` -> the function shape; a bad schema throws.
7. `schemaPrompt(schema)` contains the compact JSON of the schema and the words "one JSON object".
8. `validateValue({ decision: 'keep', reason: 'r', confidence: 0.8 }, verdict)` -> `[]`; `decision: 'maybe'`, an extra
   key, a missing `reason` -> errors from json-schema-lite.
9. `loadModelSchema('refuter-verdict')` returns a frozen schema; an unknown name or a path-like name (`../x`) throws.
10. `scanSchemaDir(tmp)` over a temp dir holding one good and one `nestedAnyOf` file -> one offender naming the file;
    an empty dir -> an offender saying no schema was found; an unparseable file -> an offender.

`model-schemas.repo.test.cjs`:
11. `schemas/model/` holds at least one `*.schema.json`; `scanSchemaDir(MODEL_SCHEMA_DIR)` returns `[]`.
12. Each file's `$id` is `https://aoforge.aocyber.ai/schemas/model/<file name without .schema.json>/v1`.
13. Controls: copying the real directory into a temp dir and adding `nestedObject()` or `nestedAnyOf()` as a file makes
    the scan fail naming that file (the guard bites).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders and gateway-schema.cjs</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/flat-schemas.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs</files>
  <action>
1. Write `flat-schemas.cjs` (each builder returns a fresh object). Commit `test(85-02): flat and non-flat schema fixtures`.
2. RED: Test list 1-8 (9-10 come with Task 2). Commit `test(85-02): failing tests for the flat-schema lint`.
3. GREEN `gateway-schema.cjs` (header: objective 85, TRD 85-02, GW-02; "llama.cpp crashes on complex anyOf or nested
   schemas, so every schema the gateway sends is flat; the lint also refuses keywords json-schema-lite would not enforce,
   because a server may ignore response_format and the local validation is then the only check").

```js
const SCALAR = ['string', 'integer', 'number', 'boolean'];
const ROOT_KEYS = ['$schema', '$id', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties'];
const PROP_KEYS = ['type', 'enum', 'const', 'description', 'minimum', 'minLength', 'pattern', 'items'];
const ITEM_KEYS = ['type', 'enum', 'description', 'minimum', 'minLength', 'pattern'];
const COMBINATORS = ['anyOf', 'oneOf', 'allOf', 'not', '$ref', '$defs', 'definitions', 'if', 'then', 'else',
  'patternProperties', 'dependentSchemas'];

// lintFlatSchema(schema) -> [{ path, msg }]
//  root: plain object, type 'object', properties = non-empty plain object, additionalProperties === false,
//        required = array listing exactly the property keys; keys outside ROOT_KEYS -> 'keyword X is not enforced ...'
//  every node: any COMBINATORS key -> '<kw> is not allowed: nested combinators crash the server grammar; keep schemas flat'
//  property: type a single string (array -> 'type union ...'); 'object' or a `properties` key -> 'nested object ...';
//            'array' needs items whose type is in SCALAR (object/array items -> 'array of objects|arrays ...');
//            enum: non-empty, unique, every value matches the type; keys outside PROP_KEYS -> not enforced
//  paths in the json-schema-lite style: 'properties.node_id', 'properties.tags.items'
```
`restrictEnum(schema, key, values)`, `responseFormat(name, schema)` (name `^[a-z][a-z0-9_-]{0,63}$`),
`toolDefinition(name, description, schema)` (same name rule), `schemaPrompt(schema)` -> `'Reply with one JSON object
and nothing else. It must match this JSON Schema:\n' + JSON.stringify(schema)`, `validateValue(value, schema)` ->
`validate(value, schema)`. Throwing helpers throw a TypeError naming the first three lint errors.
Run GREEN plus `boundary.repo.test.cjs`. Commit `feat(85-02): flat-schema lint and request helpers`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-8 pass; every bad fixture is refused with a rule-specific message; helpers never build a request from a
non-flat schema.</done>
  <recovery>If a good fixture fails the lint, the rule is too broad: narrow it and add the fixture case that proves the
narrower rule still rejects its bad twin.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: schemas/model/ with the refuter verdict, loader and the repo lint</name>
  <files>plugins/aoforge/aoforge/schemas/model/refuter-verdict.schema.json, plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs, plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs</files>
  <action>
RED: Test list 9-13 (temp dirs from `fs.mkdtempSync(path.join(os.tmpdir(), 'model-schemas-'))`, removed in
`afterEach`). Commit `test(85-02): failing tests for model schema loading and the repo lint`.

GREEN:
1. `schemas/model/refuter-verdict.schema.json` (2-space JSON):
```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://aoforge.aocyber.ai/schemas/model/refuter-verdict/v1",
  "title": "Refuter verdict",
  "description": "The refuter's one keep-or-drop judgment on one finding. Flat by rule: no nested objects, no anyOf.",
  "type": "object",
  "additionalProperties": false,
  "required": ["decision", "reason", "confidence"],
  "properties": {
    "decision": { "type": "string", "enum": ["keep", "drop"], "description": "keep posts the finding; drop discards it" },
    "reason": { "type": "string", "minLength": 1, "description": "one or two sentences on why" },
    "confidence": { "type": "number", "minimum": 0, "description": "from 0 to 1" }
  }
}
```
2. In `gateway-schema.cjs`: `MODEL_SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas', 'model')`;
   `loadModelSchema(name)` (name `^[a-z][a-z0-9-]{0,63}$`, else TypeError; reads `<name>.schema.json` once, caches,
   deep-freezes, throws when it fails the lint); `scanSchemaDir(dir)` -> `[{ file, path, msg }]` (no `*.schema.json`
   -> one offender `no model schema found`; unparseable -> `not valid JSON`; each file's lint errors; a `$id` that does
   not match the file name).
3. `model-schemas.repo.test.cjs`: cases 11-13.
Run GREEN. Commit `feat(85-02): model schema directory with the refuter verdict, linted by a repo test`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs  (exit 0)</verify>
  <done>Cases 9-13 pass; the shipped schema lints clean; a planted nested schema fails the repo test; existing schema
tests stay green.</done>
  <recovery>If an existing test that walks `schemas/` breaks on the subdirectory, see error_recovery; do not move the
model schemas elsewhere without recording why in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-schema.test.cjs plugins/aoforge/aoforge/bin/lib/review/model-schemas.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling still in progress is reported, not fixed here.
- `node -e "const s=require('./plugins/aoforge/aoforge/bin/lib/review/gateway-schema.cjs'); console.log(s.lintFlatSchema(s.loadModelSchema('refuter-verdict')).length)"` prints 0.
</verification>

<success_criteria>
- GW-02 (part): flat schemas only, enforced by a lint at helper time and by a repo test over every shipped model schema;
  values are validated with json-schema-lite.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-02-SUMMARY.md` (through `aof-tools summary post`),
listing the lint rules, the helper signatures and the `schemas/model/` convention for objectives 87 and 91.
</output>
