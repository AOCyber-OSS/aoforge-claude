---
objective: 84-review-foundations
trd: "08"
type: standard
wave: 2
depends_on: ["84-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/packs.cjs
  - plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs
autonomous: true
requirements: [FND-03]
must_haves:
  truths:
    - "With HOME set to an empty directory and no Claude Code installed, each checkout pack's own hooks/sync-pack.cjs mirrors it into an AOFORGE_STACKS_DIR, and `aof-tools stack discover` run from the checkout lists the web and Flutter packs installed, enabled and without issues"
    - "In the same empty-HOME run a fixture project that extends the Flutter pack's profile and enables the web pack resolves its stack with the profile taken from the pack tier, and both packs are active"
    - "`aof-tools review plan --pr 1` runs in that environment and exits 2 (not implemented) without error"
    - "After the whole run the empty HOME still holds no `.claude` directory: nothing on the review path needed or created the Claude Code runtime home"
    - "mirrorCheckoutPacks finds packs by their manifest (no pack names in core), runs each pack's own sync script with a minimal environment, and reports a pack that failed to mirror instead of hiding it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/packs.cjs
      provides: "checkoutPackRoots(checkoutRoot) and mirrorCheckoutPacks({ checkoutRoot, stacksDir, coreLib, home })"
      exports: [checkoutPackRoots, mirrorCheckoutPacks]
    - path: plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs
      provides: "the empty-HOME proof over the real checkout packs"
  key_links:
    - from: "review/packs.cjs mirrorCheckoutPacks"
      to: "plugins/<pack>/hooks/sync-pack.cjs"
      via: "spawnSync(process.execPath, [script]) with CLAUDE_PLUGIN_ROOT=<pack root> and AOFORGE_STACKS_DIR=<stacksDir>"
      pattern: "sync-pack.cjs"
    - from: "ci-pack-loading.repo.test.cjs"
      to: "plugins/aoforge/aoforge/bin/aof-tools.cjs stack discover|resolve, review plan"
      via: "spawned with env { HOME: <empty>, AOFORGE_STACKS_DIR, AOFORGE_CORE_LIB }"
      pattern: "AOFORGE_STACKS_DIR"
---

# TRD 84-08: CI pack loading from a checkout, proven with an empty HOME

<objective>
Prove the review path needs neither Claude Code nor its runtime mirror: packs load from an AOForge checkout through
`AOFORGE_STACKS_DIR` plus each pack's own `hooks/sync-pack.cjs`, and core runs from the checkout path. Package the
mirroring step as one small function the workflow (objective 87) and `review run --local` can call.

Purpose: FND-03. A self-hosted runner has no `~/.claude/aoforge` and no SessionStart hook; if anything on the review
path silently needs them, the first CI run fails or, worse, reads a stale mirror. This TRD makes that a test.
Output: `lib/review/packs.cjs`, its unit tests, and the empty-HOME repo test.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@plugins/aoforge/aoforge/bin/lib/pack-mirror.cjs (the byte-identical source of every pack's hooks/sync-pack.cjs)
@plugins/aoforge/aoforge/bin/lib/stack-packs.cjs (stacksDir honours AOFORGE_STACKS_DIR; pluginEnabled is true under it; discoverPacks needs <stacksDir>/<manifest.name>/)
@plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs (the `run(args, { cwd, stacksDir, home })` spawn helper and repoStacks())
</context>

<research_context>
From v1.7 research (ARCHITECTURE.md §2, STACK.md), file:line checked at planning:
- `stacksDir()` returns `AOFORGE_STACKS_DIR` when set (stack-packs.cjs:36); `pluginEnabled()` returns true whenever it
  is set (:56), so no installed_plugins.json is needed.
- `discoverPacks` reads `<stacksDir>/<name>/aoforge-stack.json` and requires the directory name to equal
  `manifest.name`. The checkout dirs are `plugins/aoforge-stack-<name>/`, so pointing AOFORGE_STACKS_DIR at `plugins/`
  fails ("does not match its mirror directory"): each pack must be mirrored first.
- `pack-mirror.cjs` as a script honours `CLAUDE_PLUGIN_ROOT` (the pack root) and `AOFORGE_STACKS_DIR` (the
  destination), copies into `<dest>/<name>/` skipping hooks, tests and `__fixtures__`, and fails open (one stderr line,
  exit 0). Each pack ships it as `hooks/sync-pack.cjs` (a drift test keeps the copies identical).
- A mirrored pack's own code finds core through `AOFORGE_CORE_LIB`, else `<repo>/plugins/aoforge/aoforge/bin/lib`
  relative to the pack, else `~/.claude/aoforge/bin/lib` (aoforge-stack-flutter lib/core.cjs). From a temp stacks dir
  with an empty HOME only AOFORGE_CORE_LIB works, so the review environment sets it.
- Which packs are active is still decided per project (config `stacks.enabled`, the profile `extends` chain,
  `select.runtime`, `soft_depends`); a repo without those gets no pack, and the plan job must say so (objective 87).
</research_context>

<embedded_context>

<codebase_examples>
stack-packs.test.cjs spawn helper (copy its HOME isolation):

```js
function run(args, { cwd, stacksDir, home }) {
  const env = { ...process.env, HOME: home || tmp('pack-home-') };
  if (stacksDir) env.AOFORGE_STACKS_DIR = stacksDir; else delete env.AOFORGE_STACKS_DIR;
  const r = spawnSync(process.execPath, [AOF_TOOLS, ...args], { cwd, env, encoding: 'utf8' });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* text output */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
```

The pack-tier assertion used for `stack resolve`:
`assert.ok(resolved.json.chain.some((l) => l.id === 'demo' && l.source === 'pack'))`.
</codebase_examples>

<anti_patterns>
- No pack names in `packs.cjs` (core): find packs by `plugins/*/aoforge-stack.json` plus `hooks/sync-pack.cjs`. The
  repo test may name `web` and `flutter` (tests are exempt from the neutrality scan).
- Do not call core's `pack-mirror.cjs` in place of the pack's own sync script: FND-03 proves the path the workflow will
  use (each pack's script), and the drift test already keeps them equal.
- Do not pass the parent environment to the sync script: a runner's env holds secrets the mirror step never needs.
  Pass `PATH`, `HOME`, `CLAUDE_PLUGIN_ROOT`, `AOFORGE_STACKS_DIR` only.
- `packs.cjs` requires only Node built-ins (84-07's boundary guard); no `.claude` path literal anywhere in it.
</anti_patterns>

<error_recovery>
- `stack discover` shows a pack as broken: read its `issues` (a manifest name mismatch means the mirror landed in the
  wrong directory; a contract issue means 84-02's schema change and the pack disagree: report, do not edit the pack).
- If the empty HOME gains a `.claude` directory, find the writer (`ls -laR` the HOME after each spawn) and report it in
  the SUMMARY with the command that wrote it. Fix it only if the writer is on the review path you own (packs.cjs);
  otherwise record it as a finding for objective 87 and assert the narrower property (no `.claude/aoforge` runtime
  home was read) with that reason in a comment.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral;
  no emails, names, home paths or real secrets (fixture homes are fresh temp dirs; any example path is
  `/Users/example`); never port 8080; commits only through `aof-tools commit`; no direct writes under `.aoforge/`.
- Spawn the CHECKOUT's binary (`plugins/aoforge/aoforge/bin/aof-tools.cjs`, resolved from `__dirname`), never
  `~/.claude/aoforge/bin/aof-tools.cjs`.
- `review plan` exits 2 by design (84-01: not implemented). The assertion is "exit 2 with `status: not_implemented`",
  i.e. the review entry point loaded and ran with no Claude Code present.
- `mirrorCheckoutPacks` returns `{ stacksDir, env: { AOFORGE_STACKS_DIR, AOFORGE_CORE_LIB }, packs: [{ name, root,
  status: 'mirrored' | 'error', detail }] }`. A pack whose script exits 0 but left no `<stacksDir>/<name>/aoforge-stack.json`
  is `error` with the script's stderr line (sync-pack fails open, so the exit code alone proves nothing).
- 84-07 (same wave) scans every lib/review/ module; if its test file exists when you finish, run it on packs.cjs.
</gotchas>

## Test list

Fixture builders first (top of packs.test.cjs, hand-built): `makeCheckout({ packs })` creates a temp
`<root>/plugins/<dir>/` per pack with `aoforge-stack.json` (`{ schema: 1, name, plugin, contract: 1 }`), a
`.claude-plugin/plugin.json`, and a `hooks/sync-pack.cjs` copied from core's `pack-mirror.cjs`; options to omit the
sync script or break the manifest.

packs.cjs (packs.test.cjs):
1. `checkoutPackRoots(root)` returns the pack dirs (sorted) that hold both `aoforge-stack.json` and
   `hooks/sync-pack.cjs`; a plugin dir without a manifest (core itself) is not listed.
2. `mirrorCheckoutPacks({ checkoutRoot, stacksDir })` mirrors two synthetic packs: `<stacksDir>/<name>/aoforge-stack.json`
   exists for each, `packs[*].status === 'mirrored'`.
3. A pack whose manifest has no valid name -> `status: 'error'` with the script's stderr line; the other pack still
   mirrors.
4. The child environment is minimal: a sync script replaced (in the fixture) by one that writes its `process.env` keys
   to a file shows exactly PATH, HOME, CLAUDE_PLUGIN_ROOT, AOFORGE_STACKS_DIR (plus what Node itself adds).
5. `env.AOFORGE_CORE_LIB` is the checkout's `bin/lib` (a dir holding helpers.cjs) by default; `coreLib` overrides it.
Empty HOME over the real checkout (ci-pack-loading.repo.test.cjs, guarded by an IS_AOFORGE_CHECKOUT check):
6. `mirrorCheckoutPacks({ checkoutRoot: <repo root>, stacksDir: <tmp>, home: <empty tmp> })` mirrors every
   `plugins/aoforge-stack-*` pack (both web and flutter), all `mirrored`.
7. `aof-tools stack discover` (cwd a fixture project, env `{ PATH, HOME: <empty>, ...result.env }`) lists `web` and
   `flutter` installed, `enabled: true`, `issues: []`.
8. The fixture project (`.aoforge/config.json` `{ "stacks": { "enabled": ["web"] } }`, `.aoforge/STACK.md` with
   `schema: 1` and `extends: flutter`): discover's `active` contains both; `stack resolve` JSON `chain` has
   `{ id: 'flutter', source: 'pack' }`.
9. `aof-tools review plan --pr 1` in the same env exits 2 with `status: 'not_implemented'`.
10. After 6-9 the empty HOME contains no `.claude` entry (and, recorded in the SUMMARY, nothing at all).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: lib/review/packs.cjs (find and mirror checkout packs)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/packs.cjs, plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs</files>
  <action>
Builders, then RED: packs.test.cjs cases 1-5; run (module missing); commit `test(84-08): failing tests for checkout
pack mirroring`.

GREEN: `lib/review/packs.cjs` (fs, path, child_process only; header: FND-03, the CI recipe in three lines):
- `checkoutPackRoots(checkoutRoot)`: `fs.readdirSync(<checkoutRoot>/plugins)`, keep dirs holding
  `aoforge-stack.json` and `hooks/sync-pack.cjs`, sorted, absolute.
- `mirrorCheckoutPacks({ checkoutRoot, stacksDir, coreLib = path.join(__dirname, '..'), home = process.env.HOME })`:
  `fs.mkdirSync(stacksDir, { recursive: true })`; for each root read the manifest name (a parse failure is that pack's
  `error`), spawn `process.execPath [<root>/hooks/sync-pack.cjs]` with `env: { PATH: process.env.PATH, HOME: home,
  CLAUDE_PLUGIN_ROOT: root, AOFORGE_STACKS_DIR: stacksDir }`, `encoding: 'utf8'`, a 60 s timeout; then check
  `<stacksDir>/<name>/aoforge-stack.json` exists -> `mirrored`, else `error` with the first stderr line. Return the
  shape in gotchas. Never throws for one bad pack.
GREEN run; commit `feat(84-08): mirror checkout packs through each pack's own sync script`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs  (exit 0)</verify>
  <done>Cases 1-5 pass; packs.cjs requires only fs, path and child_process and names no pack.</done>
  <recovery>If a synthetic pack's sync script cannot find its manifest, check that `CLAUDE_PLUGIN_ROOT` is the pack root
(not its hooks/ dir): pack-mirror falls back to `path.join(__dirname, '..')` only when the variable is unset.</recovery>
</task>

<task type="auto">
  <name>Task 2: the empty-HOME proof over the real packs</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs</files>
  <action>
Write ci-pack-loading.repo.test.cjs with cases 6-10 in one `describe('review path with an empty HOME and no Claude
Code (FND-03)')`, a `before` that creates the empty HOME, the stacks dir and the fixture project (temp dirs, cleaned in
`after`), and a spawn helper whose env is exactly `{ PATH: process.env.PATH, HOME: home, ...result.env }` (no inherited
AOFORGE_* or CLAUDE_* variables). Guard with the IS_AOFORGE_CHECKOUT pattern (skip with a reason outside a checkout).
Run it. This is a characterization of behaviour that exists once 84-01 and Task 1 are in; if a case fails, that is a
real gap on the review path: diagnose it per error_recovery before changing any assertion.
Commit `test(84-08): the review path loads checkout packs with an empty HOME`.
<!-- TDD-EXCEPTION: integration proof over existing behaviour (packs.cjs from Task 1, the stack layer, 84-01's entry point); it adds no production code, and any failure it finds is fixed test-first in the module that owns it. -->
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs  (exit 0)</verify>
  <done>Cases 6-10 pass: both packs mirrored and enabled, the flutter profile resolves from the pack tier, web is
active, `review plan` exits 2, and the empty HOME has no `.claude`.</done>
  <recovery>If 84-02's contract change made a shipped manifest invalid (case 7 shows issues), do not edit the pack:
report it as a blocker for 84-02 in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by 84-06 or 84-07 in progress is reported, not fixed here.
- If `plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exists, run it: packs.cjs passes.
</verification>

<success_criteria>
- FND-03: with an empty HOME and no Claude Code, a test loads the web and Flutter packs from the checkout via
  AOFORGE_STACKS_DIR plus each pack's sync-pack.cjs, resolves a stack, and runs the review entry point.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-08-SUMMARY.md` (through `aof-tools summary
post`): the CI recipe (env variables, order of steps) for objective 87's workflow and 84-09's reference docs, and
whether the empty HOME stayed completely empty.
</output>
