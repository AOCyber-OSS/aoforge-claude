---
objective: 84-review-foundations
trd: "02"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/schemas/stack-pack.schema.json
  - plugins/aoforge/aoforge/bin/lib/stack-packs.cjs
  - plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/pack-manifests.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/contract-1-core.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/stack-pack.contract-1.schema.json
autonomous: true
requirements: [FND-04]
must_haves:
  truths:
    - "Core supports pack contracts 1 and 2 (`CONTRACT_VERSIONS` is `[1, 2]`); the manifest schema's `contract` is `enum [1, 2]`"
    - "A contract-2 manifest declaring `impact`, `standup`, `ui.targets`, `ui.replay` and `ui.explore` validates with no issues and its mirrored pack is discovered enabled"
    - "A contract-1 manifest declaring any of those keys gets exactly one issue per key, `<key> requires contract 2 (this pack declares contract 1)`, and is never enabled"
    - "Both shipped packs (contract 1) and a maximal contract-1 manifest still validate with no issues on the new core"
    - "The released contract-1 core (a byte copy of 3.1.1's schema and validateManifest, kept as a test fixture) refuses a contract-2 manifest with the issue `contract 2 is not supported (core supports 1)`, and still accepts contract-1 manifests"
    - "A pack declaring a contract this core does not support (3) gets one issue only, naming the contract and the supported list, with no schema noise"
  artifacts:
    - path: plugins/aoforge/aoforge/schemas/stack-pack.schema.json
      provides: "contract enum [1,2]; $defs.hook; root impact and standup; ui.targets, ui.replay, ui.explore"
      contains: "\"impact\""
    - path: plugins/aoforge/aoforge/bin/lib/stack-packs.cjs
      provides: "CONTRACT_VERSIONS [1, 2]; CONTRACT_2_KEYS; validateManifest contract rules"
      exports: [CONTRACT_VERSIONS, CONTRACT_2_KEYS, validateManifest]
    - path: plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs
      provides: "old/new compatibility tests"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/contract-1-core.cjs
      provides: "validateManifestV1: the 3.1.1 contract-1 core, verbatim, over the frozen schema"
  key_links:
    - from: "stack-packs.cjs validateManifest"
      to: "schemas/stack-pack.schema.json"
      via: "json-schema-lite validate, then the contract-2 key rule"
      pattern: "CONTRACT_2_KEYS"
    - from: "stack-pack-contract.test.cjs"
      to: "__fixtures__/contract-1-core.cjs validateManifestV1"
      via: "the old-core side of the compat matrix"
      pattern: "validateManifestV1"
---

# TRD 84-02: Pack contract 2 (`impact`, `standup`, `ui.targets|replay|explore`)

<objective>
Bump the stack pack contract to 2 in core before any pack declares a new hook. The manifest schema accepts the three
review hooks; a contract-1 pack that declares one is refused with a clear issue; packs declaring contract 1 keep
loading unchanged; and the old/new compatibility matrix is proven by tests, including the released contract-1 core's
behaviour against a contract-2 pack.

Purpose: FND-04. `verify` and `ui` set `additionalProperties: false`, so the schema has to change in core first and
core has to release first (packs resolve core from the `aoforge--vX.Y.Z` tag). Objectives 89-91 then implement the
core side of each hook without another contract change.
Output: the schema, the validateManifest rules, the fixtures and the compat tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/
├── schemas/stack-pack.schema.json            ← MODIFY
└── bin/lib/
    ├── stack-packs.cjs                       ← MODIFY
    ├── stack-packs.test.cjs                  ← MODIFY (soft-dep test: contract 2 -> 3)
    ├── stack-pack-contract.test.cjs          ← CREATE
    └── __fixtures__/
        ├── pack-manifests.cjs                ← CREATE (hand-built manifest builders)
        ├── contract-1-core.cjs               ← CREATE (3.1.1 validateManifest, verbatim)
        └── stack-pack.contract-1.schema.json ← CREATE (3.1.1 schema, byte copy)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.4 the sketch of the new declarations and the pack-assignment rule)
@plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs (makePack / makeProject / run helpers; the soft-dependency test 8 near line 666)
</context>

<embedded_context>

<codebase_examples>
Today's contract check (stack-packs.cjs, unchanged since `aoforge--v3.1.1`):

```js
const CONTRACT_VERSIONS = Object.freeze([1]);
function validateManifest(manifest) {
  const issues = schemaValidate(manifest, schema()).map((e) => `${e.path || '(root)'}: ${e.msg}`);
  if (manifest && typeof manifest.contract === 'number' && !CONTRACT_VERSIONS.includes(manifest.contract)) {
    issues.push(`contract ${manifest.contract} is not supported (core supports ${CONTRACT_VERSIONS.join(', ')})`);
  }
  return issues;
}
```

`discoverPacks` marks a pack `enabled: false` whenever `issues.length > 0`. The schema's `verify` object is the model
for the new hooks:

```json
"verify": { "type": "object", "required": ["command"], "additionalProperties": false,
  "properties": { "command": { "$ref": "#/$defs/argv" }, "changed_flag": { "type": "string" },
                  "all_flag": { "type": "string" }, "result_schema": { "const": 1 } } }
```

json-schema-lite supports only: `$ref`, `type` (string or union array), `const`, `enum`, `pattern`, `minLength`,
`format: date`, `minimum`, `required`, `properties`, `additionalProperties` (false | schema), `propertyNames`, `items`,
`uniqueItems`, `anyOf`, `oneOf`. Anything else (`maximum`, `minItems`, `if/then`) is silently ignored.

stack-packs.test.cjs builders: `makePack(manifest, files)` writes `{ schema: 1, contract: 1, ...manifest }`;
`mirrorPack({ packRoot, stacksDir })` mirrors it; `withStacksDir(dir, fn)` scopes `AOFORGE_STACKS_DIR`.
</codebase_examples>

<anti_patterns>
- Do not put a stack name, runner label or driver name in the schema text (core names the contract, packs fill it):
  examples in descriptions use neutral ids (`ui-web` is fine; no flutter, dart, maestro, playwright, pubspec).
- Do not edit the shipped pack manifests (`plugins/aoforge-stack-*/aoforge-stack.json`): they stay on contract 1 and
  are the "old pack on new core" evidence. Packs move to contract 2 in the objectives that give them a hook.
- Do not reproduce the old core by reasoning about it: the old-core fixture is a byte copy from the tag, so the test
  measures what 3.1.1 really does.
- Do not use LLM-generated sample manifests: the builders are hand-written factory functions.
</anti_patterns>

<error_recovery>
- `stack-packs.test.cjs` soft-dependency test 8 mirrors a pack with `contract: 2` to stand for "a contract core does
  not support". After this TRD contract 2 is supported, so that case would stop being broken: change it to
  `contract: 3` and keep its assertion (`reason: 'broken'`).
- If `git show aoforge--v3.1.1:...` is unavailable (shallow clone), fetch the tag (`git fetch origin tag aoforge--v3.1.1 --no-tags`)
  before copying; the copy must come from the tag, not from the working tree after this TRD's edits.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral;
  no emails, names, home paths or real secrets in committed files; never port 8080; commits only through
  `aof-tools commit`; no direct writes under `.aoforge/`.
- Copy the two fixture files from the tag BEFORE editing the schema or stack-packs.cjs:
  `git show aoforge--v3.1.1:plugins/aoforge/aoforge/schemas/stack-pack.schema.json > .../__fixtures__/stack-pack.contract-1.schema.json`.
  Fixtures are exempt from stack-neutrality and are not mirrored into the runtime (sync-runtime skips `__fixtures__`).
- `argv` entries are substituted with `${PACK_ROOT}` by core (`verifyPacks`: `a.replace('${PACK_ROOT}', p.root)`); the
  proposal's relative `"bin/aof-pack.cjs"` would resolve against the project root, so descriptions say to use
  `${PACK_ROOT}/...`.
- The invocation conventions below go into schema `description` text only (documentation of the contract). No core
  code runs these hooks in this objective; objectives 89-91 do.
- Pack release order: core ships contract 2 first; a pack that moves to contract 2 must name the minimum core in its
  release notes and its plugin.json `aoforge` range. 84-09 documents this; nothing here changes a pack.
</gotchas>

## Test list

Fixture builders first (`__fixtures__/pack-manifests.cjs`, hand-built): `contract1Manifest(over)` (minimal valid v1),
`maximalContract1Manifest()` (every v1 key: profiles, detect, fragments, subagents, models, cli, verify, fix, doctor,
requires_tool, install_hint, ui {metrics_paths, pattern_catalogue, must_not_extra}, select, soft_depends, gate_policy,
awareness), `contract2Manifest(over)` (contract 2 with impact, standup, ui.targets/replay/explore and a v1 verify).
Neutral ids only (`demo`, `aoforge-stack-demo`, target `ui-demo`).

New core (`stack-pack-contract.test.cjs`, `describe('new core')`):
1. Both shipped manifests (`packRoots()` from `__fixtures__/stack-pack-env.cjs`) validate with `[]`.
2. `maximalContract1Manifest()` validates with `[]`.
3. `contract2Manifest()` validates with `[]`; `ui.targets[0].runner` as a string and as an array of strings both pass.
4. For each of `impact`, `standup`, `ui.targets`, `ui.replay`, `ui.explore` on a contract-1 manifest: exactly one
   issue, `<key> requires contract 2 (this pack declares contract 1)`.
5. `contract: 3` (plus an unknown root key): exactly one issue, matching `/^contract 3 is not supported \(core supports 1, 2\)/`.
6. Shape errors on contract 2: `impact` without `command` -> issue; `impact.result_schema: 2` -> issue; a target with
   id `UI Web` -> issue; a target with an extra key -> issue; `runner: 5` -> issue; `ui.replay: "node x"` (string,
   not argv) -> issue; `standup.timeout_s: 0` -> issue.
Old core (`describe('released contract-1 core (3.1.1)')`):
7. `validateManifestV1(contract2Manifest())` includes `contract 2 is not supported (core supports 1)`.
8. `validateManifestV1(contract1Manifest())` and of `maximalContract1Manifest()` are `[]` (old packs unaffected).
9. The fixture schema equals `git show aoforge--v3.1.1:plugins/aoforge/aoforge/schemas/stack-pack.schema.json` byte for
   byte when that tag is reachable; otherwise the test is skipped with the reason (never silently passed).
Discovery (`describe('discovery across contracts')`), mirrored into a temp stacks dir:
10. A contract-2 pack is listed `enabled: true`, `issues: []`; a contract-3 pack `enabled: false` with one issue; a
    contract-1 pack declaring `impact` `enabled: false`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: fixture builders, the contract-1 core fixture and the failing compat tests</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/pack-manifests.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/contract-1-core.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/stack-pack.contract-1.schema.json, plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs</files>
  <action>
1. Fixture builders (hand-built, before any test): `__fixtures__/pack-manifests.cjs` exporting
   `contract1Manifest`, `maximalContract1Manifest`, `contract2Manifest` as in the Test list. Each returns a fresh
   object (no shared mutable state). `contract2Manifest` uses
   `impact: { command: ['node', '${PACK_ROOT}/bin/pack.cjs', 'impact'], result_schema: 1, timeout_s: 120 }`,
   `standup: { command: ['node', '${PACK_ROOT}/bin/pack.cjs', 'standup'], result_schema: 1 }`,
   `ui: { targets: [{ id: 'ui-demo', runner: 'aoforge-review', driver: 'demo-driver' }], replay: [...], explore: [...] }`.
2. Old-core fixture, copied from the tag BEFORE any edit to the real files:
   `__fixtures__/stack-pack.contract-1.schema.json` = `git show aoforge--v3.1.1:plugins/aoforge/aoforge/schemas/stack-pack.schema.json`
   (byte copy). `__fixtures__/contract-1-core.cjs`: a header comment (copied from aoforge--v3.1.1
   `bin/lib/stack-packs.cjs` validateManifest; do not edit; it stands for a contract-1 core in the compat tests),
   then `CONTRACT_VERSIONS_V1 = [1]` and `validateManifestV1(manifest)` = the 6-line 3.1.1 function verbatim, using
   `require('../json-schema-lite.cjs').validate` and the fixture schema.
3. `stack-pack-contract.test.cjs` with cases 1-10. Case 9 uses `spawnSync('git', ['show', ...], { cwd: repoRoot })`
   and `test.skip`-style `t.skip('tag aoforge--v3.1.1 not reachable')` when git fails.
Run: cases 3, 4, 5, 6 and 10 fail on today's core (RED); 1, 2, 7, 8 pass already (they pin today's behaviour).
Commit `test(84-02): pack contract 2 compat matrix (failing)`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs  (exit 1; failures are exactly the new-core cases 3-6 and 10)</verify>
  <done>Builders and both fixture files exist; the fixture schema is byte-identical to the 3.1.1 one; the RED run's
failing set is recorded in the SUMMARY.</done>
  <recovery>If case 7 does not report the contract issue on the old core, the fixture was copied after the edit or
from the wrong path: re-copy from the tag.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: schema and validateManifest for contract 2</name>
  <files>plugins/aoforge/aoforge/schemas/stack-pack.schema.json, plugins/aoforge/aoforge/bin/lib/stack-packs.cjs, plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs</files>
  <action>
Schema (`stack-pack.schema.json`), within the json-schema-lite subset:
- `contract`: `{ "description": "...1 or 2; impact, standup and ui.targets|replay|explore need 2...", "enum": [1, 2] }`.
- `$defs.hook`: `{ "type": "object", "required": ["command"], "additionalProperties": false, "properties": {
  "command": { "$ref": "#/$defs/argv" }, "result_schema": { "const": 1 }, "timeout_s": { "type": "integer", "minimum": 1 } } }`.
- Root `impact` and `standup`: `{ "description": ..., "$ref": "#/$defs/hook" }` (if json-schema-lite ignores
  `description` beside `$ref` correctly; otherwise wrap with `allOf`-free duplication of the hook object).
  Descriptions carry the invocation contract, neutrally worded:
  * impact: core runs `command` (`${PACK_ROOT}` substituted) in the project root and reads one impact-result document
    (schemas/impact-result.schema.json, 84-03) from stdout; inputs arrive in the environment as
    `AOFORGE_REVIEW_BASE` and `AOFORGE_REVIEW_HEAD` (commit SHAs) and `AOFORGE_REVIEW_CHANGED` (path of a file listing
    the changed paths, one per line); a pack ignores variables it does not know; an engine that is not installed
    reports `missing`, never `pass`.
  * standup: core runs `command` with `AOFORGE_REVIEW_ACTION=up` and reads a standup-result (its `handle`), and later
    the same command with `AOFORGE_REVIEW_ACTION=down` and `AOFORGE_REVIEW_HANDLE`; ports come from the OS, never fixed.
- `ui.properties` gains `targets` (array of `{ "type": "object", "required": ["id", "runner", "driver"],
  "additionalProperties": false, "properties": { "id": { "type": "string", "pattern": "^[a-z][a-z0-9-]*$" },
  "runner": { "anyOf": [ { "type": "string", "minLength": 1 }, { "type": "array", "items": { "type": "string", "minLength": 1 } } ] },
  "driver": { "type": "string", "minLength": 1 }, "platform": { "type": "string", "minLength": 1 } } }`),
  `replay` (`$ref argv`) and `explore` (`$ref argv`). Description: core runs replay/explore per target with
  `AOFORGE_REVIEW_TARGET=<id>` and reads a verify-result document (findings + artifacts); explore output is advisory.
  The `plan` job copies `runner` verbatim into the matrix, so the caller template never names a stack or OS.
- Root `description`: append one sentence on contract 2 (this objective). Keep `schema: { const: 1 }`.

stack-packs.cjs:
```js
const CONTRACT_VERSIONS = Object.freeze([1, 2]);
// Keys that arrive with contract 2 (objective 84, FND-04); a contract-1 pack may not declare them.
const CONTRACT_2_KEYS = Object.freeze(['impact', 'standup', 'ui.targets', 'ui.replay', 'ui.explore']);
```
`validateManifest(manifest)`: if `contract` is a number not in CONTRACT_VERSIONS return ONLY
`[\`contract ${n} is not supported (core supports ${CONTRACT_VERSIONS.join(', ')}); update AOForge core, or use a pack release for a supported contract\`]`
(schema noise about keys this core does not know helps nobody). Otherwise run the schema, then for `contract === 1`
push `\`${key} requires contract 2 (this pack declares contract 1)\`` for each CONTRACT_2_KEYS path present
(own-property walk, `ui.targets` = `manifest.ui && hasOwn(manifest.ui, 'targets')`). Export CONTRACT_2_KEYS. Update
the module header comment (contracts 1 and 2).

stack-packs.test.cjs: soft-dependency test 8 — `contract: 2` -> `contract: 3`, comment updated.

Run the contract tests (GREEN), the existing pack tests and the neutrality guard. Commit `feat(84-02): pack contract 2
(impact, standup, ui targets/replay/explore)`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/json-schema-lite.test.cjs  (exit 0)</verify>
  <done>Cases 1-10 pass (9 passes or is reported skipped with its reason); stack-packs.test.cjs and stack-neutrality stay
green; `node -e "console.log(require('./plugins/aoforge/aoforge/bin/lib/stack-packs.cjs').CONTRACT_VERSIONS)"` prints `[ 1, 2 ]`.</done>
  <recovery>If `$ref` plus `description` on one node does not validate through json-schema-lite (check `deref`), inline
the hook object in both `impact` and `standup` instead of `$ref`, and keep `$defs.hook` out.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/stack-pack-contract.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling in progress is reported, not fixed here.
- `git diff --stat` shows no change under `plugins/aoforge-stack-*/`.
</verification>

<success_criteria>
- FND-04: CONTRACT_VERSIONS is [1, 2]; the schema accepts impact, standup and ui.targets|replay|explore; the 3.1.1 core
  refuses a contract-2 pack with `contract 2 is not supported (core supports 1)`; contract-1 packs keep loading on the
  new core; the old/new matrix is in `stack-pack-contract.test.cjs`.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-02-SUMMARY.md` (through `aof-tools summary
post`), quoting the final hook shapes and the invocation environment variables for 84-09's reference docs.
</output>
