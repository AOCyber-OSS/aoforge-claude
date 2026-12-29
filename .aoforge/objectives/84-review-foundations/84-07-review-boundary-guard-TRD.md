---
objective: 84-review-foundations
trd: "07"
type: standard
wave: 2
depends_on: ["84-01", "84-03", "84-04", "84-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs
autonomous: true
requirements: [FND-02]
must_haves:
  truths:
    - "A repo test fails when any module under lib/review/ (or the review siblings lib/model-gateway.cjs and lib/gh-review.cjs, once they exist) requires a hook, a skill, a core module outside the allowlist, or a non-literal path"
    - "The same test fails on any use of compat.runtimeHome (or another home-dir builder: userDotFile, watchStateDir, userHomeDir) and on any literal that builds a ~/.claude path"
    - "An allowlisted module restricted to named exports (pure planning readers, the CLI helpers) passes only when the module destructures those names; a writer export (for example frontmatter's cmdFrontmatterSet) fails"
    - "Synthetic sources requiring each allowlisted pure planning reader pass the check; synthetic sources for each forbidden class fail with that class named"
    - "Every allowlist entry exists, exports the names it lists, and carries a class from FND-02 and a reason; the scan covers the real lib/review/ modules"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs
      provides: "checkModule(source, rel) and the allowlist; the real scan; sensitivity controls; stale-entry and coverage tests"
      min_lines: 150
  key_links:
    - from: "boundary.repo.test.cjs real scan"
      to: "every .cjs under bin/lib/review/ (tests and __fixtures__ excluded) plus REVIEW_SIBLINGS present on disk"
      via: "recursive walk + checkModule"
      pattern: "REVIEW_SIBLINGS"
    - from: "ALLOWED table"
      to: "helpers.cjs, compat.cjs, frontmatter.cjs, gh-body.cjs, planning-mode.cjs, gh-client.cjs, stack layer, json-schema-lite.cjs"
      via: "require + typeof check of every listed name (stale-entry test)"
      pattern: "planning-reader"
---

# TRD 84-07: The `lib/review/` boundary guard

<objective>
Turn the review family's dependency rule into a failing repo test: review code may depend only on the CLI framework,
`gh-client`, the stack layer, `json-schema-lite`, Node built-ins and an explicit allowlist of pure planning readers. It
may never reach hooks, skills, the Claude Code runtime home or a `~/.claude` path, so the same code runs in CI with no
Claude Code installed.

Purpose: FND-02. The rule is cheap to keep from the first module and expensive to retrofit after objectives 85-92 add
twenty modules. Plan-aware review (objective 88) needs planning readers, so the allowlist names them now, each
restricted to its pure exports.
Output: `lib/review/boundary.repo.test.cjs` (checker, allowlist, controls, real scan).
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs (house style for a repo guard: const table with reasons, one offenders assertion, stale-entry and coverage tests)
@plugins/aoforge/aoforge/bin/lib/review/cli.cjs (84-01), @plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs (84-03), @plugins/aoforge/aoforge/bin/lib/review/config.cjs (84-04), @plugins/aoforge/aoforge/bin/lib/review/vendor.cjs and tree-sitter.cjs (84-05): the modules the scan must pass today
</context>

<embedded_context>

<codebase_examples>
Exports the allowlist restricts (read at planning; the stale-entry test re-checks them):
- `compat.cjs`: planningDirName, planningRoot, planningRel, PLANNING_DIR_NAMES, isPlanningDirName, planningDirLabel,
  findProjectRoot (allowed) | userHomeDir, isUserHome, userDotFile, runtimeHome, watchStateDir (home-dir builders:
  forbidden) | isOwnAgentType, isOwnExecutor (Claude Code agent identity: forbidden).
- `helpers.cjs`: output, error, localDate, safeReadFile (allowed) | pluginVersion, installedPlugin, marketplaceCheckout
  read `~/.claude` (forbidden), plus model-profile tables (not review's).
- `frontmatter.cjs`: extractFrontmatter, parseMustHavesBlock (pure readers) | reconstructFrontmatter, spliceFrontmatter,
  setFrontmatterField, cmdFrontmatter* (writers or CLI).
- `gh-body.cjs`: extractPrMarker, extractMarker, extractSection, parseMeta, parseDirMarker (pure readers).
- `planning-mode.cjs`: planningMode, isStoreMode (readers).
- Whole-module classes: `gh-client.cjs` (gh-client), `stack-profile.cjs`, `stack-packs.cjs`, `stack-packs-cli.cjs`,
  `stack-verify.cjs` (stack), `json-schema-lite.cjs` (schema), `flag-guard.cjs` and `flag-spec.cjs` (cli).

Require forms found in core: `const { a, b } = require('./x.cjs');`, `const x = require('./x.cjs');`,
`require('./x.cjs').name`, and lazy `require(path.join(p.root, rel))` (stack-verify loads pack modules that way: the
stack layer may, review code may not).
</codebase_examples>

<anti_patterns>
- Do not parse JavaScript with a new dependency (no acorn): line-oriented regexes over the source, as the other repo
  guards do, with a sensitivity control for every rule.
- Do not exempt a file from the scan to make it pass: fix the module, or add a reasoned allowlist entry in one of the
  FND-02 classes. A new class is a requirements change, not a test edit.
- Do not scan test files or `__fixtures__` (tests may require anything); do scan every other `.cjs` under lib/review/
  at any depth.
</anti_patterns>

<error_recovery>
- A real module fails the scan: read the violation. If it is 84-0x code in this objective, fix that module (smallest
  change, its own tests stay green) and record it in the SUMMARY; never widen the allowlist for convenience.
- 84-08's `lib/review/packs.cjs` is written in this same wave: if it exists when you finish, it is in the scan; if it
  lands after you, 84-09's full `npm test` checks it.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral;
  no emails, names, home paths or real secrets (synthetic sources use `/Users/example`); never port 8080; commits only
  through `aof-tools commit`; no direct writes under `.aoforge/`.
- Allowed targets besides the ALLOWED table: Node built-ins (`require('module').builtinModules`, with or without the
  `node:` prefix); any `.cjs` under `bin/lib/review/`; files under `bin/vendor/` (vendored, pinned by VENDOR.json);
  REVIEW_SIBLINGS `lib/model-gateway.cjs` and `lib/gh-review.cjs` (proposal §6.5, §6.6 place them beside lib/review/;
  they are scanned by the same rules when they exist, and need not exist yet).
- Path literal rule: flag `'.claude'`, `".claude"`, `` `.claude ``, `'~/.claude`, and `/.claude/` inside any string or
  template literal; `.claude-plugin` is not a match (a different directory). `CLAUDE_PLUGIN_ROOT` is allowed: 84-08
  passes it to a pack's own sync-pack.cjs, which is how packs are mirrored.
- Writer names stay out even from an allowed module: destructuring a name not listed for that module is a violation
  ("frontmatter.cjs: setFrontmatterField is not a pure reader").
- A bare `const x = require('../frontmatter.cjs')` (no destructuring) of a name-restricted module is a violation, since
  the guard cannot see which members are used; whole-module classes may be required either way.
</gotchas>

## Test list

Fixture sources first (hand-written strings at the top of the test, `SOURCES.<case>`), checked through
`checkModule(source, rel)` -> `[{ rule, detail }]`, where `rel` is the module's path under `bin/lib/` (for resolving).

Controls, forbidden classes (each yields exactly its rule):
1. `require('../../../../hooks/gate-edits.js')` -> `hook`.
2. `require('../../../../skills/review/helper.cjs')` -> `skill` (a skill dir resolved from bin/lib/review/).
3. `const { runtimeHome } = require('../compat.cjs')` -> `home-builder`; so do `userDotFile`, `watchStateDir`,
   `userHomeDir`; and `compat.runtimeHome(` after `const compat = require('../compat.cjs')`.
4. `path.join(os.homedir(), '.claude', 'aoforge')` -> `claude-path`; `'~/.claude/aoforge/stacks'` -> `claude-path`.
5. `require('../state.cjs')` -> `not-allowed` (a core module outside the table).
6. `const { setFrontmatterField } = require('../frontmatter.cjs')` -> `not-a-reader`.
7. `const fm = require('../frontmatter.cjs')` -> `must-destructure`.
8. `require(path.join(root, rel))` and `import('x')` -> `dynamic`.
9. `const { pluginVersion } = require('../helpers.cjs')` -> `not-a-reader` (helpers is name-restricted).
Controls, allowed (no violation):
10. One synthetic module requiring every pure planning reader with every allowed name
    (`const { extractFrontmatter, parseMustHavesBlock } = require('../frontmatter.cjs')`, gh-body's readers,
    `const { planningRoot, findProjectRoot } = require('../compat.cjs')`, planning-mode's readers).
11. Built-ins (`require('fs')`, `require('node:path')`), a sibling (`require('./config.cjs')`), the vendored runtime
    (`require('../../vendor/tree-sitter/web-tree-sitter.cjs')`), a review sibling (`require('../model-gateway.cjs')`),
    whole-module classes (`require('../gh-client.cjs')`, `require('../stack-packs-cli.cjs')`,
    `require('../json-schema-lite.cjs')`), and `env.CLAUDE_PLUGIN_ROOT` and `'.claude-plugin'` literals.
Real scan and table hygiene:
12. Every non-test `.cjs` under bin/lib/review/ (recursive) plus present REVIEW_SIBLINGS -> no violations (offenders
    listed `rel:line: rule detail`).
13. The scan includes at least `review/cli.cjs`, `review/config.cjs`, `review/result-schemas.cjs`,
    `review/vendor.cjs` and `review/tree-sitter.cjs`.
14. Every ALLOWED entry: the file exists under bin/lib/, `class` is one of `cli`, `gh-client`, `stack`, `schema`,
    `planning-reader`, `reason` is at least 20 characters, and every listed name is exported (`typeof !== 'undefined'`).
15. FORBIDDEN_NAMES (the compat and helpers home-dir builders) are really exported by those modules (so the rule is not
    checking ghosts).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: checkModule, the allowlist and the sensitivity controls</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</files>
  <action>
RED: write the fixture sources and cases 1-11 calling `checkModule`, with `checkModule` stubbed to return `[]` (so the
forbidden-class controls 1-9 fail for the right reason). Run; commit `test(84-07): failing review boundary controls`.

GREEN: in the same file (header comment: FND-02, the rule in one paragraph, how to add an entry, classes), define
```js
const ALLOWED = {
  'helpers.cjs':        { class: 'cli', names: ['output', 'error', 'localDate', 'safeReadFile'], reason: '...' },
  'flag-guard.cjs':     { class: 'cli', names: null, reason: '...' },
  'flag-spec.cjs':      { class: 'cli', names: null, reason: '...' },
  'gh-client.cjs':      { class: 'gh-client', names: null, reason: 'every GitHub call goes through gh with retry and backoff' },
  'stack-profile.cjs':  { class: 'stack', names: null, reason: '...' },
  'stack-packs.cjs':    { class: 'stack', names: null, reason: '...' },
  'stack-packs-cli.cjs':{ class: 'stack', names: null, reason: 'STATUS_RANK, mergeStatus and pack result merging' },
  'stack-verify.cjs':   { class: 'stack', names: null, reason: 'the run guard pack commands execute under' },
  'json-schema-lite.cjs': { class: 'schema', names: null, reason: '...' },
  'compat.cjs':         { class: 'planning-reader', names: ['planningDirName', 'planningRoot', 'planningRel', 'findProjectRoot'], reason: '...' },
  'frontmatter.cjs':    { class: 'planning-reader', names: ['extractFrontmatter', 'parseMustHavesBlock'], reason: 'TRD must_haves for plan-aware review' },
  'gh-body.cjs':        { class: 'planning-reader', names: ['extractPrMarker', 'extractMarker', 'extractSection', 'parseMeta', 'parseDirMarker'], reason: '...' },
  'planning-mode.cjs':  { class: 'planning-reader', names: ['planningMode', 'isStoreMode'], reason: '...' },
};
const FORBIDDEN_NAMES = { 'compat.cjs': ['userHomeDir', 'isUserHome', 'userDotFile', 'runtimeHome', 'watchStateDir', 'isOwnAgentType', 'isOwnExecutor'], 'helpers.cjs': ['pluginVersion', 'installedPlugin', 'marketplaceCheckout'] };
const REVIEW_SIBLINGS = ['model-gateway.cjs', 'gh-review.cjs'];
```
`checkModule(source, rel)` (rel relative to bin/lib, e.g. `review/cli.cjs`): strip `//` and `/* */` comments first
(keep line numbers); find `require(` calls: a non-string-literal argument or `import(` -> `dynamic`; a literal
resolves (relative to `path.dirname(path.join(LIB, rel))`) to: built-in -> ok; under `bin/lib/review/` or a
REVIEW_SIBLING -> ok; under `bin/vendor/` -> ok; under the plugin's `hooks/` -> `hook`; under `skills/` -> `skill`;
an ALLOWED key -> check names (destructured `{ a, b: c }` or `require(...).a`; a name in FORBIDDEN_NAMES ->
`home-builder`, any other unlisted name -> `not-a-reader`; no destructuring of a name-restricted module ->
`must-destructure`); anything else -> `not-allowed`. Separately: any FORBIDDEN_NAMES token used as `.name` or
destructured anywhere -> `home-builder`; a `.claude` literal per gotchas -> `claude-path`.
Run controls (GREEN); commit `test(84-07): review boundary checker and controls`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (controls 1-11 pass)</verify>
  <done>Each forbidden control yields exactly its rule; each allowed control yields none.</done>
  <recovery>If the comment stripper eats a string containing `//` (a URL), strip comments with a small state machine that
skips string and template literals, and add a control for `'http://127.0.0.1:43123/x'` staying intact.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: the real scan, table hygiene and coverage</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</files>
  <action>
RED: add cases 12-15 (a `walk()` over bin/lib/review/ skipping `*.test.cjs` and `__fixtures__`, plus present
REVIEW_SIBLINGS; the coverage list in 13). Run against the tree as 84-01..84-05 left it. If everything already passes,
record that in the SUMMARY (the controls in Task 1 are the RED evidence that the rules bite); if a module violates,
that is the RED: fix the module (smallest change; its own tests stay green) and record it.
GREEN run; commit `test(84-07): scan lib/review against the boundary; allowlist hygiene`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/*.test.cjs  (exit 0)</verify>
  <done>Cases 12-15 pass on the real tree; every ALLOWED entry exports its names; the scan lists the five 84-0x modules.</done>
  <recovery>If a review module legitimately needs a core module outside the table, stop and record it as a decision for
the owner (an FND-02 class change), rather than adding an entry outside the five classes.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by 84-06 or 84-08 in progress is reported, not fixed here.
- Sensitivity spot check: temporarily add `require('../state.cjs')` to a scratch copy of a review module outside the
  repo and run `checkModule` on it through `node -e`; it reports `not-allowed`.
</verification>

<success_criteria>
- FND-02: the repo test fails when a lib/review/ module requires hooks, skills, `compat.runtimeHome` or builds a
  `~/.claude` path; it passes for the explicit allowlist of pure planning readers.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-07-SUMMARY.md` (through `aof-tools summary
post`): the classes, the ALLOWED table and how to add an entry (for 84-09's reference docs), and any module fixed.
</output>
