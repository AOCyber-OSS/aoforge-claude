---
objective: 99-overlap-check-and-work-bundles
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-map-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/map-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.test.cjs
autonomous: true
requirements: [OVL-01, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "Each test file has a wrong-owner isolation case: one repo's map or footprint never applies to another repo's work."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "A list of changed paths gives the same subsystems, barriers and risk classes as the core ledger's footprint package for the same map (the FORMAT.md example map and the default map)"
    - "A repo's .aoforge/footprint.yml is read strictly: an unknown key, a duplicate key or a bad name is an error naming it; no file means the default map"
    - "Two footprints from the same repo compare by shared subsystems, data values, barrier classes and files; footprints from two different repos never share a subsystem or a file"
    - "When aoforge-ledger is installed, a PR's footprint can come from core's `footprint` command; with no binary the plugin's own result stands and nothing fails"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs"
      provides: "match, defaultMap, parseMap, loadMap, subsystemsOf, compute, compare"
      exports: ["match", "defaultMap", "parseMap", "loadMap", "subsystemsOf", "compute", "compare"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.cjs"
      provides: "coreFootprint: core's footprint for a PR, normalized, when the binary is installed"
      exports: ["coreFootprint", "fromCoreJson"]
    - path: "plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-map-fixtures.cjs"
      provides: "hand-built map texts, path sets and diff lines, including the FORMAT.md example map"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/yaml-lite.cjs"
      via: "parseMap parses footprint.yml with parseYamlLite"
      pattern: "parseYamlLite"
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs"
      via: "client.run('footprint', ...) is the only way core is spawned"
      pattern: "run\\('footprint'"
---

<objective>
Port the core ledger's footprint rules (AOCyberAI/aoforge `workledger/footprint`) to the plugin, so every source of
objective 99 (claims, PRs, branches, worktrees, plans) is described by one model, and add a bridge that asks core's
`aoforge-ledger footprint` for a PR's footprint when the binary is installed.

Purpose: OVL-01 (one footprint model for every source) and OVL-05 (works with no core binary; tests read no real repo
or network). Objective 99, issue aoforge-claude#193 (Mark 2026-12-30). Every later TRD of objective 99 builds on this.
Output: `lib/overlap/footprint.cjs`, `lib/overlap/core-footprint.cjs`, their fixtures and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-map-fixtures.cjs   ← CREATE
└── overlap/
    ├── map-fixtures.test.cjs               ← CREATE
    ├── footprint.cjs                       ← CREATE
    ├── footprint.test.cjs                  ← CREATE
    ├── core-footprint.cjs                  ← CREATE
    └── core-footprint.test.cjs             ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Decision (planner): **both**. The plugin ports the path and declaration rules, so the report works with no core
binary; when `aoforge-ledger` is installed and a local checkout of the PR's repo exists, `coreFootprint` asks core
(which adds the writer-change/writer-removed barriers and the migration classes). Core's command needs a PR URL, so it
can never describe a worktree, a branch with no PR or a plan: the port is required either way.

The rules to port, from `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/workledger/footprint/FORMAT.md`
(read it, read only; also `glob.go`, `default.go`, `overlap.go`, `map.go`):

- Globs: slash-separated, relative to the repo root. A `**` segment matches zero or more whole segments; `*` any run
  of characters and `?` exactly one, neither crosses `/`; every other character is literal. Port `glob.go`'s
  `matchSegments`/`matchSegment` as written (segment recursion for `**`, star backtracking inside a segment).
- Default map (no `.aoforge/footprint.yml`): every top-level directory is a subsystem (first segment of a path that
  contains `/`); a root file is in no subsystem. Barriers `ci` [`.github/workflows/**`], `contracts` [`proto/**`,
  `**/*.proto`, `openapi/**`, `go.mod`, `go.sum`], `migrations` [`migrations/**`, `**/migrations/**`]. No risk, values,
  writes, reads. `source: 'default'`.
- footprint.yml v1 keys: `version` (only 1), `subsystems` (name → glob list, or mapping with `paths` (required, ≥1),
  `writes`, `reads`, `tests`), `barriers` and `risk` (class → globs), `signals` (`writers`: kept, unused), `values`
  (value → list of write patterns, or mapping `write` (required, ≥1) and `read`). Unknown key → error naming the key
  and its line; duplicate key → error; empty file → error. Names: subsystem/barrier/risk `^[a-z0-9][a-z0-9_-]{0,62}$`,
  values `^[A-Za-z0-9_.-]+$`. A pattern that does not compile (JS `RegExp`) → error naming the value and pattern.
- compute: subsystems = every subsystem any path is in (a rename counts both paths); barriers = every class with a
  matching glob; risk likewise; writes/reads = declared writes/reads of the touched subsystems plus every value whose
  write (read) pattern matches an ADDED line, when lines are given. All lists sorted, deduplicated, never null.
- compare (overlap.go): shared subsystems; values = (a.writes ∩ b.reads) ∪ (a.reads ∩ b.writes) ∪ (a.writes ∩ b.writes)
  (two readers do not overlap); shared barrier classes. The plugin adds `files` (shared exact paths), which core does
  not count by itself; `overlap` is true when subsystems, values or barriers is non-empty OR files is non-empty.

yaml-lite (`lib/yaml-lite.cjs`, `parseYamlLite(text)`, throws `YamlLiteError` with a line) parses block maps, block
and flow lists and quoted scalars, which is the footprint.yml subset. Check in a test that it reports a duplicate key;
if it does not, detect duplicates yourself with a line scan of top-level and second-level keys before parsing.

The ledger client seam (`lib/work-ledger-client.cjs`): `discoverBinary({env, home, name})` → `{found, path, source,
looked}`; `isOff(env)` is not exported, so use `isConfigured({env, home})` plus `discoverBinary(...).found`;
`run(verb, args, {env, home, timeoutMs, needsIdentity: false})` never throws and returns
`{code, json, message, timed_out, missing, ...}`. Core's footprint JSON (`cmd_footprint.go` footprintView):

```json
{"pr":"https://github.com/o/r/pull/7","head":"feat/x","base":"main","value_map":false,
 "footprint":{"subsystems":[],"barriers":[],"risk":[],"writes":[],"reads":[],"tests":[],"full":false,
  "cross_repo":[],"size":{"files":0,"added":0,"deleted":0},"blast":0,"map":"default","migrations":[]}}
```

Tests drive core through `__fixtures__/work-ledger-fixtures.cjs`: `installFakeLedger({ scenario: { footprint:
okFootprint(...) } })` writes a fake binary; point `AOFORGE_LEDGER_BIN` at `fake.binPath`; `footprintObj(...)` builds
the object; `fake.readCalls()` returns each argv and env. Read those builders' signatures before using them.

Test style (every lib test): `const { describe, test } = require('node:test'); const assert =
require('node:assert/strict');`, a header comment with the test list and the TRD number, builders at the top.
</codebase_examples>

<anti_patterns>
- Do not import anything from `lib/resources/` or touch the agent gate: objective 98 (PR #194) owns them.
- Do not spawn `git` or `gh` in footprint.cjs: it is text in, data out (the 97-03 pattern "no fs, git or network in the
  parsers"). Only `loadMap` reads a file, through an injectable `fs`.
- Do not use a YAML npm package: the repo has one dependency (node-pty) on purpose.
- Do not port the SQL migration classifier or the writer-change/writer-removed logic: under the port every path under
  a `migrations` glob is a barrier (generous, as core was before 03-02). Say so in the module header.
- No LLM-made test data (no_llm_test_data), no property-based tests, no `.feature` files.
</anti_patterns>

<error_recovery>
- A map that fails to parse is an error result `{ok: false, error}` from `loadMap`, never a silent default (FORMAT.md:
  "A file that exists but does not parse is an error, never a silent default"). Callers decide what to do with it.
- `coreFootprint` never throws: a missing binary, a timeout, exit 4 (offline) or bad JSON is `{ok: false, reason}`
  and the caller keeps the plugin's own footprint.
</error_recovery>

</embedded_context>

<context>
@.aoforge/ROADMAP.md
@plugins/aoforge/aoforge/bin/lib/yaml-lite.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs

Mark's TDD playbook (~/.claude/CLAUDE.md) applies: test list first, fixture builders first, one test at a time
through RED → GREEN → REFACTOR, no batching.
</context>

<research_context>
No RESEARCH.md: the novel-domain detector fired on false signals (its "new dependency" candidate was the frontmatter
field name `files_modified`); the domain is the core's own footprint package, read directly from the checkout above.
</research_context>

<gotchas>
- RE2 and JS regex differ only in features RE2 lacks (lookaround, backreferences); a JS-only pattern compiles here but
  core refuses it. Refuse `(?=`, `(?!`, `(?<=`, `(?<!` and `\1`-style backreferences with an error naming the value,
  so a map the plugin accepts is one core accepts.
- A path may be in several subsystems; the default map's subsystem is only the first segment.
- In a monorepo under the default map (aoforge-claude: everything is under `plugins/`) every change shares one
  subsystem. Expose `map.source === 'default'` on the footprint so scoring (TRD 99-05) can weigh it low.
</gotchas>

## Test list

Footprint model (`overlap/footprint.test.cjs`), in this order:

1. match: `internal/**` matches `internal/x.go` and `internal/a/b.go`; `**/migrations/**` matches `migrations/1.sql`
   and `db/migrations/1.sql`; `*.go` does not match `a/b.go`; `go.mod` matches only `go.mod`; `?` matches one char.
2. defaultMap: `internal/billing/x.go` → subsystem `internal`; `README.md` → none; `db/migrations/2_x.sql` → barrier
   `migrations`; `.github/workflows/ci.yml` → `ci`; `api/v1.proto` → `contracts`.
3. parseMap on the FORMAT.md example (fixture EDEN_BIZ_MAP): six subsystems, three barrier classes, three risk
   classes, values `plan.price` and `subscription.status`, `source` as given.
4. parseMap errors: unknown top-level key, unknown subsystem field, duplicate key, version 2, bad subsystem name,
   long form with no paths, value pattern that does not compile, lookahead pattern: each error names the key or value.
5. loadMap: `<repo>/.aoforge/footprint.yml` when present, else default; an explicit mapPath wins; a present file that
   does not parse is `{ok: false}`, not the default.
6. compute with the example map: billing paths → subsystems [billing], writes [subscription.status], reads
   [plan.price]; a dashboard path → reads [subscription.status]; a root file and a `web/trades/x` path → [trades, web].
7. compute with lines: an added `sub.Status = StatusCanceled` in `internal/webhooks/stripe.go` adds write
   `subscription.status`; an added `if sub.Status == "active" {` adds read, not write.
8. compute output: every list sorted, deduplicated and an array (never null/undefined) for an empty path list.
9. compare: a billing change and a dashboard claim share value `subscription.status` with no file in common; two
   readers do not overlap; a migration in both shares `migrations`; shared exact paths appear in `files`; symmetric.
10. wrong-owner: footprints of two different repos that both touch `billing` and the same relative path compare with
    no shared subsystem, file or value (`compare` checks `repo` first); computing B's footprint does not change A's
    (no shared mutable state).

Core bridge (`overlap/core-footprint.test.cjs`):

11. no binary (`AOFORGE_LEDGER_BIN` unset, empty PATH, empty home) → `{ok: false, reason: /not installed/}` with no spawn.
12. fake core answers okFootprint → `{ok: true, footprint}` in the plugin's shape (`engine: 'core'`, lists copied,
    `files` from the caller, `repo` from the caller).
13. argv is exactly `footprint <PR-URL> --dir <checkout> --json` (read with `fake.readCalls()`); the timeout passed
    is the caller's.
14. core exit 4 (offline), a timeout and garbled JSON → `{ok: false, reason}` each, never a throw.
15. wrong-owner: the bridge forwards no session flag in argv (`--session`, `--session-id` absent) and the footprint
    it returns names the caller's repo, never the repo of the process's cwd.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Map fixtures (hand-built)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-map-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/map-fixtures.test.cjs</files>
  <action>
First, before any code: objective 98 (PR #194) merged into main as 87715734. Merge it into this branch: `git fetch
aocyberai main` then `git merge --no-edit aocyberai/main` on `feat/overlap-check` (resolve a planning-file conflict by
keeping both sides' sections). Check that `git log -1 --format=%H aocyberai/main` is 87715734 or a descendant and
record it in the SUMMARY. Objective 98's resources code and agent gate stay off limits for this whole objective.

Create `__fixtures__/overlap-map-fixtures.cjs` (no_llm_test_data: literal, hand-written content; header comment says
so). Export:
- `EDEN_BIZ_MAP`: the FORMAT.md example YAML, copied verbatim (it is core's `EdenBizMap` fixture).
- `BAD_MAPS`: `{ unknownKey, unknownSubsystemField, duplicateKey, version2, badName, noPaths, badPattern, lookahead }`,
  each a small YAML text with the one fault, plus the word the error must name (`{ text, names }`).
- `PATHS`: named path lists (`billing`, `dashboard`, `webhooks`, `migration`, `rootFile`, `trades`, `ci`).
- `LINES`: `{ statusWrite: {path, added: ['  sub.Status = StatusCanceled'], removed: []}, statusRead: {...
  'if sub.Status == "active" {'} }`.
- `repoWithMap(text)`: makes a temp dir `<tmp>/repo/.aoforge/footprint.yml` (fs.mkdtempSync under os.tmpdir()) and
  returns its path; `cleanup()` removes every dir made.
- `coreFootprintAnswer(overrides)`: builds core's footprint JSON through work-ledger-fixtures' `footprintObj` /
  `okFootprint` (read their signatures first), so a core shape change is edited in one place.
Write `overlap/map-fixtures.test.cjs` proving the fixtures are what they claim: EDEN_BIZ_MAP parses with
`parseYamlLite`; each BAD_MAPS text differs from a valid map in exactly its named fault (it parses as YAML except
duplicateKey, or carries the named key); repoWithMap writes the file and cleanup removes it; and a wrong-owner case:
two repoWithMap calls give two distinct directories, neither containing the other's map.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/map-fixtures.test.cjs exits 0</verify>
  <done>The fixtures load with no network and no real repo; the fixture test passes and names a wrong-owner case.</done>
  <recovery>If the merge of aocyberai/main conflicts outside `.aoforge/` planning files, stop and report the files (nothing of objective 99 is on the branch yet besides plans). If work-ledger-fixtures' builders do not cover footprint, build the JSON by hand in one function here and note it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: footprint.cjs, the ported map rules (test list 1-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs, plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs</files>
  <action>
One test at a time, in test-list order, RED then GREEN (commit `test(99-01): ...` then `feat(99-01): ...`).

Module shape (CommonJS, node builtins only, header comment naming TRD 99-01 and core's FORMAT.md as the source):
- `match(glob, path)` — port of glob.go.
- `defaultMap()` → `{source: 'default', topLevel: true, subsystems: [], barriers: [{name, globs}], risk: [], values: []}`.
- `parseMap(text, source)` → `{ok: true, map}` or `{ok: false, error}`; map holds subsystems `[{name, paths, writes,
  reads, tests}]`, barriers, risk, values `[{name, write: RegExp[], read: RegExp[]}]`, signals, `source`.
- `loadMap(repoRoot, {mapPath, fs})` → mapPath, else `<repoRoot>/.aoforge/footprint.yml`, else defaultMap().
- `subsystemsOf(map, path)`, sorted.
- `compute(map, {repo, paths, lines})` → `{repo, subsystems, barriers, risk, writes, reads, files, size: {files},
  map: map.source, value_map, engine: 'plugin'}`. `paths` are repo-relative; `lines` is optional
  `[{path, added: [], removed: []}]`; `files` is the sorted unique paths.
- `compare(a, b)` → `{subsystems, values, barriers, files, overlap}`; when `a.repo !== b.repo` every list is empty
  and overlap is false (cross-repo duplicates are decided by the plans pass, TRD 99-04, not here).

```
# PATTERN: lib/program/refs.cjs — pure functions, exported plainly, no module state
# GOTCHA: sort with a plain comparator ((x, y) => x < y ? -1 : x > y ? 1 : 0), not localeCompare: Go sorts bytes
# CRITICAL: never return null lists; [] everywhere
```
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs exits 0, with each test-list case present and a RED run captured before each GREEN</verify>
  <done>Cases 1-10 pass; the example map gives the same subsystems, barriers, risk, writes and reads FORMAT.md states.</done>
  <recovery>If yaml-lite refuses a construct the example map uses, extend yaml-lite only through its own test file in a separate commit and say why in the SUMMARY; never parse YAML by hand beyond the duplicate-key scan.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: core-footprint.cjs, core's footprint when installed (test list 11-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.cjs, plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.test.cjs</files>
  <action>
`coreFootprint({prUrl, dir, repo, files, env, home, timeoutMs = 15000})`:
1. If `!client.isConfigured({env, home})` or `!client.discoverBinary({env, home}).found` → `{ok: false, reason:
   'aoforge-ledger not installed'}` with no spawn.
2. `client.run('footprint', [prUrl, '--dir', dir], {env, home, timeoutMs, needsIdentity: false})`. The client
   appends `--json` itself (work-ledger-client.cjs `runUnguarded`), so core sees `footprint <url> --dir <dir> --json`;
   do not add a second `--json`.
3. Exit 0 with an object `json.footprint` → `fromCoreJson(json, {repo, files})`: copy subsystems, barriers, risk,
   writes, reads (arrays, sorted), `map`, `value_map: Boolean(json.value_map)`, `migrations`, `engine: 'core'`,
   `repo`, `files` sorted from the caller. Else `{ok: false, reason}` from `r.message`, `timed_out`, code 4 → 'offline'.
Never throws (wrap the body as work-ledger-client does). One test at a time with the fake ledger; no real binary.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.test.cjs exits 0; then, if `uptime` shows a 5-minute load under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 11-15 pass; with no binary the bridge spawns nothing; the full suite passes (or the SUMMARY records that the load was 10 or more and the suite was not run).</done>
  <recovery>If `run` adds identity env even with needsIdentity false, assert only on argv for case 15 and record the env behaviour in the SUMMARY; do not change work-ledger-client.cjs in this TRD.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/map-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "require('child_process')" plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs` prints nothing.
- No file under `plugins/aoforge/aoforge/bin/lib/resources/` or `plugins/aoforge/hooks/gate-agents.js` changed (`git diff --stat`).
</verification>

<success_criteria>
- footprint.cjs reproduces core's path, declaration and value rules for the example and default maps.
- core-footprint.cjs uses core when installed and degrades to `{ok: false}` with no spawn when not.
- RED and GREEN commits per task; the wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-01-SUMMARY.md`
</output>
