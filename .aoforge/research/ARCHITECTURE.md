# Architecture Research

**Domain:** Local-first PR review inside an existing Node CJS CLI plus stack-pack plugin system (AOForge 3.1.0, milestone v1.7)
**Researched:** 2026-10-21
**Confidence:** HIGH for integration points (read from code); MEDIUM for CI/Actions behaviour (not run); LOW for anything about the model hosts

All paths below are relative to `plugins/aoforge/aoforge/bin/` unless stated. `lib/` = `plugins/aoforge/aoforge/bin/lib/`.

## Standard Architecture

### System Overview

```
 PR event (pull_request | issue_comment)  -- caller workflow (template, stack-neutral)
                        |  uses:
 .github/workflows/aoforge-review.yml (workflow_call, SHA-pinned actions)
                        |
 plan [aoforge-review]   checkout PR + checkout AOForge (sparse: bin, references, schemas, stack-profiles, packs)
   aof-tools review plan --pr N  -> plan.json (+ matrix output)      <- packs' `impact` / core tree-sitter fallback
        |  upload-artifact: review-plan
   +----+------------------------------------------+
 tests / ui-<target> (matrix, runs-on from plan)    |   each: download review-plan, then
   aof-tools review run --job <id>  -> result-<id>.json (+ artifacts/)   upload-artifact: review-job-<id>
   +----+------------------------------------------+
 report [aoforge-review]  download all review-job-*, review-plan
   aof-tools review judge  -> findings.json   (model-gateway: reviewer -> refuter, finding policy)
   aof-tools review report -> gh-review.cjs   (check run [App token] | status+sticky [fallback]; one batched review)

 Library layering (boundary rule):
   bin/lib/review/*  -->  CLI framework (helpers, flag-guard, help)  gh-client  stack layer (stack-profile, stack-packs, stack-verify)  packs (via manifest argv)
   NEVER: hooks/, skills/, ~/.claude/aoforge mirror, compat.runtimeHome
```

### Component Responsibilities

| Component | Responsibility | Status |
|-----------|----------------|--------|
| `aof-tools.cjs` `case 'review'` + `lib/review-cli.cjs` | Route `plan|run|judge|report|run --local` | NEW (lazy-required like every family) |
| `lib/help.cjs` COMMANDS entry, `lib/flag-spec.cjs` entry, `__fixtures__/flag-guard-fixtures.cjs` PROBES | Registration the guards demand | MODIFIED |
| `lib/review/plan.cjs` | diff -> impact (pack, else tree-sitter fallback) -> matrix; plan-aware TRD lookup | NEW |
| `lib/review/run.cjs` | One job; spawns pack commands via the stack-verify run-guard; emits verify-result-shaped JSON | NEW |
| `lib/review/judge.cjs` | Per-hunk bundles, reviewer, refuter, finding policy (§13 of proposal) | NEW |
| `lib/review/report.cjs` + `lib/gh-review.cjs` | Compose findings into check run / review / fallback; all calls via `gh-client` | NEW |
| `lib/model-gateway.cjs` | Only module that calls a model (OpenAI-compatible) | NEW (see boundary note) |
| `lib/stack-packs.cjs` | Pack discovery; gains checkout-layout loading | MODIFIED |
| `schemas/stack-pack.schema.json` | `impact`, `standup`, `ui.targets/replay/explore` | MODIFIED |
| `schemas/impact-result`, `standup-result` `.schema.json`; extra finding keys | New contract documents | NEW |
| `.github/workflows/aoforge-review.yml`, `templates/github/aoforge-review.yml` | Orchestration | NEW |
| `skills/review/SKILL.md` + `workflows/review.md` | Local pre-push wrapper only | NEW |

## Recommended Project Structure

```
plugins/aoforge/aoforge/bin/lib/
├── review-cli.cjs            # router only (thin; flags parsed here)
├── review/                   # boundary: requires only helpers, flag-guard, gh-client, stack-*, json-schema-lite, node builtins
│   ├── plan.cjs  run.cjs  judge.cjs  report.cjs  policy.cjs  plan-aware.cjs
│   ├── bundle.cjs            # per-hunk context packing
│   ├── fallback-impact.cjs   # web-tree-sitter changed symbols / name-match dependents
│   └── review-boundary.repo.test.cjs   # NEW guard: no require of hooks, skills, compat.runtimeHome, ~/.claude/aoforge
├── model-gateway.cjs         # NEW (see "Where the gateway sits")
├── gh-review.cjs             # NEW
└── stack-packs.cjs           # MODIFIED
plugins/aoforge/aoforge/bin/vendor/web-tree-sitter/   # vendored JS + grammar .wasm (decision: no npm dep)
plugins/aoforge/aoforge/schemas/{impact-result,standup-result}.schema.json
.github/workflows/aoforge-review.yml
plugins/aoforge/aoforge/templates/github/aoforge-review.yml
```

### Structure Rationale

- **`lib/review/` subdirectory:** the boundary rule becomes a mechanically testable path rule (a repo test greps requires under `lib/review/`), the same pattern as `gh-seam.repo.test.cjs`. Flat `lib/` has ~600 files; a prefix test on `review-*.cjs` is weaker.
- **Vendored WASM, not an npm dependency:** `package.json` has one runtime dependency (`node-pty`) and `json-schema-lite.cjs` states the policy "a schema validator package is not going to be the second". `sync-runtime` mirrors only `SUBDIRS = workflows, references, templates, bin, schemas, stack-profiles` and the CI checkout has no `npm install`, so `node_modules` is unreachable in both paths. Put the JS and `.wasm` under `bin/vendor/` (inside the mirrored `bin`).

## Answers to the eight questions (verified against code)

### 1. Dispatch, flag-guard, dispatch-completeness

- `aof-tools.cjs` is one `switch (command)` (starts at line 378; `case 'stack'` at 1187, `case 'gh'` at 1193). Families are lazily required: `lazy('./lib/x.cjs', [...])` at the top (lines 236-305). Add `const { cmdReviewRoute } = lazy('./lib/review-cli.cjs', ['cmdReviewRoute'])` and a `case 'review'`.
- `--help` pre-switch (line ~349) answers from `HELP_TABLE = help.cjs COMMANDS`. A command absent from `COMMANDS` falls to `default:` and errors "Unknown command". `review` MUST be in `help.cjs` (`usage`, `summary`, `mutates`, `details`). `help.test.cjs` checks COMMANDS against the switch both ways; `help-delegation.test.cjs` requires any command that prints its own help to honour `--help` at any argv position.
- `mutates: true` (line 367 gate) triggers `checkFlags(args, FLAG_SPEC)`: an unlisted `--flag` exits 1 before anything runs. `flag-spec.repo.test.cjs` then requires (a) every `mutates: true` command has a FLAG_SPEC entry and no non-mutating one does, (b) PROBES in `lib/__fixtures__/flag-guard-fixtures.cjs` has a key for each subcommand label, (c) every invocation documented in plugin prose/docs uses only listed flags. **Decision:** mark `review` `mutates: true` (it writes `plan.json`/artifacts) and give each subcommand a rule: `plan {values: --pr --out --base --head --repo}`, `run {values: --job --plan --out --sandbox, bools: --local}`, `judge {values: --plan --results --out}`, `report {values: --findings --pr --sha --mode, bools: --dry-run}`. A flag listed but never read is "a lie" per the spec file; add flags only with the code that reads them.
- `--cwd <dir>` is global and chdirs before dispatch; CI should pass it rather than `cd`.
- `dispatch-completeness.test.cjs` spawns the real binary for every `Object.keys(COMMANDS)` name and for every backticked name in CLAUDE.md's `### Core Tool` list (`- **Family** — \`...\``) and `context-discipline.md`. So adding `review` to COMMANDS forces `isDispatched('review')` to be true (a bare `review` must not print "Unknown command"; print usage, exit 1 is fine). If CLAUDE.md names the family, the name must dispatch (it will).
- `legacyLayoutGuard({command,args,cwd,commands})` refuses mutating commands in a legacy-only (pre-rename) project. CI repos adopting review have `.aoforge/`; a PR repo with no planning dir at all must still work: verify the guard passes for "no planning dir" (it only fires for legacy-only), and add a test.
- **Constraint on writes:** review output goes to `--out` (runner workspace/temp), never `.aoforge/` (proposal §6.3). `planning-writes.repo.test.cjs` scans prose (skills, workflows, agents, templates), not `lib/*.cjs`; `hooks/planning-writes.audit.test.js` bars hooks only. So the guard that actually protects this is a NEW test: assert `lib/review/` never builds a path under `planningRoot()`.

### 2. Pack and runtime location; what lets CI load packs from a checkout

Facts:
- `stack-packs.cjs`: `stacksDir(userHome)` returns `AOFORGE_STACKS_DIR` if set, else `~/.claude/aoforge/stacks`. `discoverPacks` reads `<stacksDir>/<name>/aoforge-stack.json` and **requires the directory name to equal `manifest.name`** (pushes an issue otherwise). `pluginEnabled` returns **true** whenever `AOFORGE_STACKS_DIR` is set (no registry needed).
- Packs live at `plugins/aoforge-stack-web/` and `plugins/aoforge-stack-flutter/` with manifest `name: "web"`, `"flutter"` and `plugin: "aoforge-stack-<name>"`. Dir name != manifest name, so pointing `AOFORGE_STACKS_DIR` at `plugins/` directly **fails** with "does not match its mirror directory".
- Mirroring is `lib/pack-mirror.cjs` `mirrorPack({packRoot, stacksDir})`, runnable as a script: with `CLAUDE_PLUGIN_ROOT=<pack dir>` and `AOFORGE_STACKS_DIR=<dest>` it copies to `<dest>/<name>/` (skips `hooks`, tests, `__fixtures__`). `sync-pack.cjs` in each pack is a byte-identical copy (drift test).
- Core runtime: `aof-tools.cjs` is location-independent (it requires `./lib/...` relatively; `helpers.cjs` reads `references/model-profiles.json`; `stack-packs` reads `../../schemas/...`; stack profile resolution reads bundled `stack-profiles/`). Running `node <checkout>/plugins/aoforge/aoforge/bin/aof-tools.cjs` is therefore sufficient for core; `~/.claude/aoforge` is not needed. `aoforge-checks.yml` does exactly this but its sparse checkout is only `plugins/aoforge/aoforge/bin` + `references`, which is NOT enough for review.

What review needs (CI, no SessionStart):
1. Sparse checkout: `bin`, `references`, `schemas`, `stack-profiles`, `templates` (if gh setup used), plus `plugins/aoforge-stack-*` (all packs, since activation is data-driven).
2. A pack-loading seam. Recommended minimal core change (MODIFIED `stack-packs.cjs`): honour a second env/flag `AOFORGE_PACKS_DIR` (and `review ... --packs-dir`) meaning "checkout layout": scan `<dir>/*/aoforge-stack.json`, skip the dir-name == manifest.name rule, set `root` to the pack dir, treat as enabled (same as `AOFORGE_STACKS_DIR`). Packs resolve their own files via `${PACK_ROOT}`/`p.root`, so checkout layout works (hooks and tests are simply present). Alternative with zero core change: a workflow step loops `CLAUDE_PLUGIN_ROOT=$p AOFORGE_STACKS_DIR=$RUNNER_TEMP/stacks node …/pack-mirror.cjs`. Prefer the alternative for Phase 1 (smaller, exercises the production mirror), and add `--packs-dir` when `review run --local` should work from a dev checkout without mirroring. Either way `stack-packs.test.cjs` needs a case.
3. `userHome` plumbing: `discover`, `verifyPacks`, `resolveFor` all take `userHome` (default `os.homedir()`); on a runner `~` is an ephemeral user. The org tier of profile lookup reads `<userHome>/.claude/aoforge/stacks/<id>.md`; harmless when absent.
4. Select pack by project, not by session: `activePacks` uses `.aoforge/config.json` `stacks.enabled`, the resolved profile `extends` chain, `select.runtime`, `soft_depends`. A target repo with no `.aoforge/` or no STACK.md gets **no active pack** → `plan` must report "no impact engine, core fallback" explicitly, never a silent pass.
5. Do NOT call `sync-runtime.js` or depend on `compat.runtimeHome` from `lib/review/`; `init.cjs:590` `runtime_root` is a skill/agent concern.

### 3. Pack manifest schema and compatible extension

Facts: `stack-pack.schema.json` has `additionalProperties:false` at root, in `verify`, `fix`, `doctor`, `ui`, `select`, `detect`. `contract` is `const: 1`; `stack-packs.cjs` `CONTRACT_VERSIONS = [1]` and `validateManifest` adds an issue if unsupported. `json-schema-lite` supports only $ref, type, const, enum, pattern, minLength, minimum, required, properties, additionalProperties, propertyNames, items, uniqueItems, anyOf, oneOf (`minItems`, `$id` ignored) → new schemas must stay in that subset and flat.

Consequences:
- New core + old packs: adding optional `impact`, `standup` at root and `targets/replay/explore` inside `ui` is purely additive; both shipped packs keep validating. `stack-packs.test.cjs` and any manifest-snapshot test stay green.
- New pack + old core (3.1.0): a manifest with `impact` is rejected by the old schema (`additionalProperties`) → pack listed with issues, never activated (`enabled:false`). This is a silent degradation, not a crash, but it kills the pack's `verify` too.
- **Recommendation:** make the two-way break explicit and loud. Bump `contract` for packs that use the new hooks: core `CONTRACT_VERSIONS = [1, 2]`, schema `contract: {enum:[1,2]}`; keep new keys schema-legal under both (one schema file), but add a `validateManifest` rule "`impact`/`standup`/`ui.targets` require contract 2". Old core then says "contract 2 is not supported (core supports 1)" instead of an obscure additionalProperties error; v1 packs are untouched. Core must release first; packs resolve core from the `aoforge--vX.Y.Z` tag, so pack release notes must name the minimum core. This is a roadmap-level decision: flag to the owner (alternative: stay on 1 and accept silent degrade).
- Shape: model on `verify`: `impact: {command: argv, result_schema: 1}`, `standup: {command, result_schema: 1}`; extend `ui` with `targets: [{id, runner, driver}]` (`id` pattern like `^[a-z][a-z0-9-]*$`, `runner` an enum-free string), `replay: argv`, `explore: argv`. Argv supports the `${PACK_ROOT}` substitution already done in `verifyPacks` (`a.replace('${PACK_ROOT}', p.root)`); proposal's `"bin/aof-pack.cjs"` relative argv would NOT resolve (cwd is projectRoot) → use `${PACK_ROOT}/bin/...`. Note `replace` substitutes the first occurrence only; use a shared helper.
- Core must not name stacks: runner labels (`aoforge-win`, `aoforge-mac`) and drivers appear only in pack manifests; `plan` copies them verbatim into the matrix. Matrix `runs-on` should be a JSON array/string from the pack so the caller template contains no stack or OS names.
- Result schemas: new `impact-result`, `standup-result`; extend `verify-result` findings with optional `evidence`/`confidence` (findings objects have no `additionalProperties:false`, so v1 stays compatible; still list them in `properties` so the schema documents them). Add `skipped` as a top-level status in review results only; verify-result top-level enum is `pass|fail|missing|error` (steps allow `skipped`) → the review result needs its own wrapper schema or an enum addition with `STATUS_RANK` updated in `stack-packs-cli.cjs` (`mergeStatus` indexes `STATUS_RANK[s]`; an unknown status would yield NaN comparisons). Safer: keep `skipped` at step level and let `review` own a `target_status` field.

### 4. gh-client auth; check runs vs statuses

- `gh-client.cjs` has no token handling: it spawns `gh`, which reads `GH_TOKEN`/`GITHUB_TOKEN` from the environment (`gh-check-cli.cjs` header: "`gh` ... authenticates from `GH_TOKEN`"). Identity is therefore chosen per step by `env: GH_TOKEN: ${{ steps.app.outputs.token || github.token }}` exactly as `aoforge-checks.yml` does. Self-hosted runners must have `gh` installed (preinstalled only on GitHub-hosted images) → runner provisioning task.
- Writes are paced (1/s) and budgeted (450/run); `ghWrite` retries secondary limits (60 s+ backoff) up to 4 times — a check run with many annotation pages must account for the 1 s pacing and the in-process budget. Check-run PATCH calls with 50 annotations each: 200 annotations = 4 writes, fine.
- `isWriteArgs` classifies `gh api` by method/`-f`/`--input`; `POST repos/{r}/check-runs` with `--input -` is detected as a write. Use `--input -` (JSON body) for check runs and reviews: nested `output.annotations[]` and `actions[]` cannot be expressed with `-f` flags. `gh-check-cli.cjs:173` already uses `--input -` with `{input: JSON}` — copy that call shape.
- `requireEnabled(cwd)`/`resolveRepo` demand `.aoforge/config.json` `github.enabled:true` and `github.repo`. `gh-check-cli` deliberately bypasses these (repo from `GITHUB_REPOSITORY`/event payload). `gh-review.cjs` must follow gh-check-cli, NOT `gh.cjs`: take `repo` and `sha` from env/event/flags; a review repo need not have store mode on. Do not call `requireEnabled`.
- Check runs: `POST /repos/{r}/check-runs` is accepted for GitHub App installation tokens only (`checks: write`); `GITHUB_TOKEN` can also create check runs in Actions in practice but the proposal's finding that annotations/images/actions need the App is the safe design; verify at implementation (MEDIUM). Statuses (`repos/{r}/statuses/{sha}`, `statuses: write`) carry only state, 140-char description, target_url, context. `gh-check-cli` posts status contexts `aoforge/linked-issue` and `aoforge/planning-consistency`; review adds its own context (`aoforge/review`) so the required-status machinery is untouched, and it should NOT be added to required checks by default.
- Fallback mode (no App) = commit status + sticky comment (`gh-check-cli` has sticky reconcile-comment code: `findReconcileComment`/`writeReconcileComment` with a `<!-- aoforge:reconcile -->` marker, lines 365-420 — reuse its marker pattern with `aoforge:review`) + batched review under `GITHUB_TOKEN` (`pull-requests: write`). `report --mode check|status|auto` with `auto` choosing by presence of the App token.
- Token permissions block for the new workflow: `contents: read`, `pull-requests: write`, `checks: write`, `statuses: write`; `scripts/workflow-permissions.test.cjs` requires a `permissions:` block at top level or on every job — new workflow must satisfy it. Also: batched review needs `pull-requests: write`; `plan` and `run` jobs should get `contents: read` only (least privilege per job).
- Idempotency: re-runs on `synchronize` must find and update the prior check run and sticky comment (marker lookup) and dismiss/replace the prior batched review (reviews can't be edited; post a new one and minimize/dismiss the old). Unlike objective issues, there is no ledger → state lives in markers in the posted bodies.

### 5. Mapping a PR to an objective/TRD (plan-aware review)

What exists:
- PR bodies built by AOForge open with `<!-- aoforge:pr=<objective id> -->` (`gh-body.cjs` `prMarker`/`extractPrMarker`, line 135). `gh-check-cli.cjs:307 findObjectiveIssue` resolves marker → issue whose body marker is `aoforge:id=<id>`, via closing references (`issues` map from `fetchIssues`) then the objective-labelled issue scan (label via `config.github.labels.objective` or default, with a rebrand guard that throws on a legacy-label repo — review must catch and degrade, not fail the review). TRDs are issues linked under the objective issue (`gh-hierarchy.linkedNumbers`; sub-issues or `trds` task list).
- In **local mode** (no store) there are no TRD issues; the objective id in the marker maps to `.aoforge/objectives/<dir>/<NN>-<MM>-TRD.md` (`stack-packs.cjs projectPlatforms` already walks `objectives/*/*-TRD.md` with `extractFrontmatter`). `must_haves` live in TRD frontmatter (`templates/job-prompt.md:32,584`); requirement IDs live in TRD frontmatter and `.aoforge/REQUIREMENTS.md`.
- The review runs on a checkout of the **PR head** which contains `.aoforge/objectives/...` when planning is committed (non-store). In store mode planning is in the wiki/cache, not the PR tree: use the objective issue body/TRD issues (via `gh`), which `gh-trd.cjs` models.

Recommendation: `lib/review/plan-aware.cjs` resolves in this order: (1) `aoforge:pr=<id>` marker in PR body → `find-objective` logic on the checked-out tree (`cmdFindObjective` in `objective.cjs`, reuse via function not CLI) → read TRD frontmatter `must_haves` and requirement ids; (2) PR body closing refs → objective issue (reuse `ghBody.extractMarker` + `gh-check-cli`'s search, which should be **extracted into a shared function** rather than imported from the `-cli` file, since `gh-check-cli` runs `main()` and `process.exit`; check before requiring); (3) branch name convention from `objective-branch.cjs`; (4) none → plain review, state "no linked plan" in the report (never claim plan-aware coverage). Output feeds `judge` as an extra context block and a distinct finding class "must_have not evidenced in diff" (advisory unless a test/flow evidences the miss — policy §13: model-only findings need refuter agreement). The linked-issue check (`runLinkedIssue`) is independent and not a dependency; do not make review wait on it.
- Boundary note: `gh-check` helpers are inside the allowed set (`gh-client`), but `objective.cjs`/`frontmatter.cjs`/`gh-body.cjs`/`gh-hierarchy.cjs` are core planning libs not on the proposal's allowed list. Extend the boundary rule's allowlist explicitly to "pure planning readers (frontmatter, gh-body markers, gh-hierarchy read paths)", or the plan-aware differentiator cannot be built.

### 6. Guards new code must pass (checklist)

| Guard | What it enforces | Review impact |
|-------|------------------|---------------|
| `dispatch-completeness.test.cjs`, `help.test.cjs`, `help-delegation.test.cjs` | COMMANDS ⇔ switch; CLAUDE.md-named commands dispatch | `help.cjs` entry; `--help` honoured at every argv position |
| `flag-spec.repo.test.cjs`, `flag-guard-cli.test.cjs` | FLAG_SPEC complete for `mutates:true`; PROBES; docs use known flags | spec entry + probe per subcommand; USER-GUIDE/skill examples must use only listed flags |
| `stack-neutrality.repo.test.cjs` | Core (`.claude-plugin, agents, skills, hooks, aoforge/` incl. templates, workflows, bin) must not match `/flutter\|\bdart\b\|maestro\|playwright\|pubspec\|browser_[a-z]/i` outside ALLOW | Applies to `lib/review/**`, the workflow `.github/…` is outside the scan, but `templates/github/aoforge-review.yml`, `skills/review`, `workflows/review.md`, schemas and fixtures-as-data under `aoforge/` ARE in scope. Test fixtures: only `*.test.cjs` and `__fixtures__` are exempt, so tree-sitter grammar file names (`tree-sitter-dart.wasm`) under `bin/vendor/` would fail the scan → ship grammars under a neutral id scheme (`grammars/<lang-id>.wasm` with an index JSON) or add a reasoned ALLOW entry (known precedent: `stack-detect.cjs` area markers). Go is out of scope of the pattern. |
| `planning-writes.repo.test.cjs` | No prose in skills/workflows/agents/templates instructs a planning-file write without a verb | `workflows/review.md` and the skill must not tell anyone to write `.aoforge/` files; mark read-only references with `<!-- planning-audit: allow <reason ≥20 chars> -->` |
| `runtime-path-reads.repo.test.cjs` | Agents never told to Read `~/.claude/aoforge/...`; use `<runtime>/<rel>` | Only if a review agent is added; the review path has no agent. The skill uses `@~/.claude/aoforge/workflows/review.md` as a line-start include (allowed class `skill_include`) |
| `context-budget.repo.test.cjs` | CLAUDE.md ≤ 200 lines and **≤ 20,000 chars**; skill footprint ≤ 90K chars; agent body ≤ 65K | **CLAUDE.md is 19,933 chars now (67 spare).** Documenting the `review` family in CLAUDE.md (Core Tool list, required by `dispatch-completeness` only if named) needs a trim elsewhere in the same change, or put detail in `docs/AOF-TOOLS-REFERENCE.md` and add one ≤60-char token to CLAUDE.md. Keep `SKILL.md` thin (workflow file read on demand) |
| `doc-refs.repo.test.cjs` | Unknown `/aoforge:<skill>` or `aof-tools <cmd>` in USER-GUIDE/README/skills/references fails | Skill + command must land in the same change as the first doc mention; `docs/PROPOSAL-pr-review.md` is outside the scan |
| `hook-inventory.test.cjs` | CLAUDE.md's hook list ⇔ `hooks.json` | No hooks added → untouched. (Do not add a hook for review; boundary rule.) |
| `rename-guard.repo.test.cjs`, `reconcile-guard.repo.test.cjs` | No pre-rename names; compat imports real | AOForge names only; do not import `compat` from `lib/review/` except `planningRoot` if plan-aware needs it (single-name, allowed) |
| `gh-seam.repo.test.cjs` | `gh` spawned only via `gh-client`; `git` spawned only at named seams (`objective-branch.cjs` etc.) | `gh-review.cjs` must use `client.ghWrite/ghRead/ghPaginate`. `git diff`/`git rev-parse` in `plan` needs its own git seam (an allow-listed site with `_setRunGit`-style injection) — do not `spawnSync('git')` inline. `spawnSync` of `curl`/`docker`/`xvfb` etc. for sandboxes likewise go through one `lib/review/exec.cjs` seam. |
| `scripts/workflow-permissions.test.cjs`, `aoforge-workflows.repo.test.cjs` | Every workflow declares `permissions:`; the sparse-checkout list reproduces and runs | New repo test for `aoforge-review.yml`: (a) rebuild sparse list and run `aof-tools review --help`/`plan` from it (catches the ENOENT class the checks workflow documents), (b) every `uses:` is a 40-hex SHA (proposal §16), (c) no `pull_request_target` |
| `planning-writes.audit.test.js` (hooks) | Hooks only | n/a |
| `release`/changelog gate | `v*` tag needs `## [X.Y.Z]`; version sync across package.json, plugin.json, marketplace.json | Packs release `<pack>--vX.Y.Z` with own CHANGELOG; schema/contract bump needs coordinated release order (core first) |

### 7. Where the model gateway sits; relation to model-profiles / resolve-model

- `resolve-model <agent-type>` (`init.cjs resolveAgentModel`) maps a Claude Code **agent** to a Claude **tier** (opus|sonnet|haiku) from `references/model-profiles.json`, config `model_profile`, OBJECTIVE/TRD override, pack `models`. It exists to fill the `model:` param when a skill spawns a subagent. The review path spawns no subagent and talks to OpenAI-compatible endpoints; `resolve-model` and `model-profiles.json` do not apply, and `model-placeholders.repo.test.cjs`/W063 pin checks do not either.
- `lib/model-gateway.cjs` is a sibling of `lib/review/`, loaded only by `review judge` and `review run` (exploration). It has **zero dependency on resolve-model**, to honour the boundary rule and to keep CI free of `~/.claude`. Role config: precedence flags > env (`AOFORGE_LLM_REVIEW_URL`, `AOFORGE_LLM_UI_URL`, `…_API_KEY`, `…_MODEL`) > repo config. Where repo config lives is an open choice: `.aoforge/config.json` `review.*` (read-only from `review`; `config-get` already exists) is consistent with `github.*`/`stacks.*`; Actions variables become env. Keep keys in config out of secrets.
- Claude escalation is the only seam to the existing model system: when a trigger fires the gateway shells out through an argv builder (the `scripts/eval81/lib/command.cjs` pattern, with `--permission-mode` made a parameter and an explicit `--tools` allowlist). Those Claude ids should come from `references/model-profiles.json`/`model-rates.json` via a single lookup (so W063 stale-id detection and cost estimation keep working), but the builder lives in `scripts/` today — outside `bin/`, not mirrored, not in the CI sparse checkout. Move the argv builder into `lib/review/` (new) rather than requiring `scripts/`. Default OFF per repo.
- Gateway must be injectable like `gh-client` (`_setTransport(fn)`) so every test is offline; follow the `_runGh` seam precedent. HTTP: use Node's built-in `fetch`/`http` (Node ≥18 — confirm the repo's engines floor), no new dependency. The CLI is synchronous by convention ("synchronous `fs` I/O"); network is inherently async, and `aof-tools.cjs main()` is already `async`, so `review judge` is async with sync file I/O — fine, but `gh-client` is `spawnSync` so interleaving gateway calls with gh writes serialises naturally.
- Health/skip semantics: `GET /v1/models` per host before any job; down host ⇒ result `status: "skipped"` (not in verify-result top-level enum; see §3) and report says so, exit code policy: skipped = exit 0 with check conclusion `neutral`, never `success`.

### 8. End-to-end data flow and artifact handoff

```
 plan job (runner: aoforge-review)
   in : PR number, event payload, base/head SHA, PR checkout (actions/checkout, ref = merge or head; NOT executed)
   run: aof-tools --cwd . review plan --pr N --out $RUNNER_TEMP/review/plan.json
        -> plan.json { schema:1, pr, base, head, widen, matrix:{include:[{job,runner,driver,reason}]},
                       skipped:[{target,reason}], changed:[…], impact:{symbols,dependents,tests,surfaces,source:"pack|fallback"},
                       plan_link:{objective,trds,must_haves}|null, packs_loaded:[…] }
   out: job output  matrix=<json>  (small, < 1 MB limit; GitHub's job-output cap is ~1 MB/ 50 MB workflow)
        artifact review-plan (plan.json + hunks/*.json bundles)
 matrix jobs (strategy.matrix = fromJSON(needs.plan.outputs.matrix); runs-on: ${{ matrix.runner }})
   steps: checkout PR; checkout AOForge sparse; download review-plan; load packs; review run --job ${{matrix.job}}
   out : result.json (verify-result-shaped: status, steps, findings[+evidence,confidence], artifacts[]) and artifacts/*
        artifact review-job-<job> (unique names; upload-artifact v4+ forbids duplicate names)
   always(): upload even on failure; job conclusion must not mask result (a failing test is a *finding*, job exits 0; infra error exits non-zero)
 report job (needs: [plan, matrix jobs], if: always())
   download review-plan + review-job-* (pattern + merge-multiple false)
   review judge  : bundles per hunk -> reviewer -> refuter per finding -> policy -> findings.json (+ skipped targets listed)
   review report : gh-review -> check run / statuses; one batched review; media links
```

Important mechanics and risks:
- A matrix job with `runs-on` taken from a plan output requires `fromJSON`; an **empty matrix** makes GitHub fail the job ("matrix must define at least one vector") → gate the job with `if: needs.plan.outputs.has_targets == 'true'`, and have `report` use `if: always() && !cancelled()` with `needs.*.result` inspection: `skipped` (no matrix) is correct, `cancelled`/`failure` of a job must surface as target `error`, not as a pass.
- `workflow_call` job outputs and artifacts: artifacts are the only way to move files between jobs on different runners (different VMs; `aoforge-win` and `aoforge-mac` share no filesystem). Plan JSON must be self-contained.
- Hunk bundles are produced in `plan` (needs the checkout and the impact graph) but are consumed in `judge` on the `report` runner: either upload them as part of `review-plan` or recompute in `report` from PR checkout. Recommend upload; keep bundles under artifact size limits (cap per bundle; count in plan).
- `run --local` = same functions with `plan`→`run`→`judge` in-process and a Markdown renderer, no `report`; identical findings JSON (temperature 0, fixed seed) is the Phase 1 exit criterion, so the pipeline stages must be pure functions of (plan, results, gateway) with the gateway injected.
- Comment-triggered runs (`issue_comment`): the workflow file comes from the default branch and the PR is checked out by number: `plan` must verify commenter permission (`GET repos/{r}/collaborators/{u}/permission`) with the read token before checkout, and must not check out fork code onto a runner that holds the App token.
- Secrets: the App private key is read only by `actions/create-github-app-token`; model API keys are job-level `env` only in `judge`/`run` steps that call the gateway; never in a step that executes PR code.

## Architectural Patterns

### Pattern 1: Pack hook = argv + result schema (existing `verify` pattern)
**What:** a pack declares a command argv; core spawns it, parses stdout JSON, validates against a bundled schema, merges worst-first.
**When to use:** `impact`, `standup`, `ui replay/explore`.
**Trade-offs:** stack-neutral core; costs a process spawn and requires strict schemas. A missing binary is `missing`, never `pass`.
```js
// extend, don't copy: generalise verifyPacks' spawn+validate into runPackHook(pack, hookName, extraArgs)
const argv = hook.command.map((a) => a.split('${PACK_ROOT}').join(p.root));
```

### Pattern 2: Seam-per-effect (gh-client, git, exec, model transport)
**What:** every side effect (gh, git, model HTTP, sandbox exec) goes through one injectable function, `_setX(fn)`.
**When to use:** all of `lib/review/`. Satisfies `gh-seam.repo.test.cjs` and makes the 20-defect corpus and `--local` parity testable offline.

### Pattern 3: Stage purity with file handoff
**What:** `plan → run → judge → report` each read JSON in and write JSON out (`--plan`, `--results`, `--out`), no shared in-memory state.
**Trade-offs:** matches Actions artifact handoff and `--local`; costs schema versioning for each file (give every JSON `schema: 1`).

## Data Flow

```
event -> plan.json -> [job result.json + artifacts]* -> findings.json -> {check run | status+comment} + batched review
 model-gateway: only judge (and optional explore) -> OpenAI-compatible host(s); sandboxes have no route to it
```

## Integration Points

### External services
| Service | Pattern | Notes |
|---------|---------|-------|
| GitHub REST | `gh api … --input -` via `gh-client` | `gh` must exist on self-hosted runners; token from `GH_TOKEN` |
| LLM hosts (8091 only; never 8080) | OpenAI-compatible, `fetch` | health `GET /v1/models`; per-host lock |
| Sandbox runtime | `exec` seam | Phase 3; no model access, no LAN |

### Internal boundaries
| Boundary | Communication | Notes |
|----------|---------------|-------|
| `lib/review/*` → `stack-packs`/`stack-verify` | function call | reuse run guard (`stack-verify.cjs`, guards work tree only; not a sandbox) |
| `lib/review/*` → `gh-client` | `ghWrite/ghRead/ghPaginate` | no `requireEnabled` |
| core → packs | manifest argv + JSON | `${PACK_ROOT}` substitution |
| skill → CLI | `aof-tools review run --local` | skill is a wrapper only |

## Recommended Build Order (objectives)

Dependencies: guards/registration and pack-loading gap gate everything; gateway and gh-review are independent of each other; judge needs gateway; report needs gh-review; the workflow needs plan+judge+report; `impact` schema precedes any pack engine; `standup` precedes UI; schema bump precedes any pack declaring new keys.

1. **O1 Foundations (no behaviour):** `review` skeleton in `help.cjs`/`flag-spec`/PROBES/dispatch; `lib/review/` boundary repo test; CI pack-loading seam (`pack-mirror` step or `AOFORGE_PACKS_DIR`) with a test; sparse-checkout-list repo test for the new workflow; schema work (`impact`/`standup`/`ui.*`, `impact-result`, `standup-result`, finding `evidence`/`confidence`, contract decision, `STATUS`/`skipped` modelling); CLAUDE.md budget trim; vendoring decision for web-tree-sitter (reason + audit). Reason: every later objective trips these guards; contract changes must land in core before packs.
2. **O2 Model gateway** and **O3 gh-review** (parallel; no mutual dependency). Gateway: injectable transport, flat schemas, repair shim, fingerprinting, post-conditions, host lock, health. gh-review: check run + annotations paging, images, batched review, sticky/status fallback, marker idempotency; tested against `gh-fake` style seams (`gh-fake.test.cjs`, `_setRunGh`).
3. **O4 Diff-only pipeline (proposal Phase 1):** `plan` (git seam, tree-sitter changed symbols, per-hunk bundles, plan-aware resolution), `judge`, `report`, `run --local`, `aoforge-review.yml` + caller template + `gh setup` step (new `{{review_workflow}}` placeholder; `gh-setup.cjs renderTemplates`/`checks-pin.cjs` pin logic must cover the second workflow or the two drift), `/aoforge:review` skill, runner provisioning notes. Exit measurements per proposal.
4. **O5 impact + test selection (Phase 2):** hook runner generalisation, `impact` engines in packs, packs declare `verify` (today neither web nor flutter does), JUnit normalisation, flake classification, dependents layer. Pack changes are separate plugin releases after core (O1) ships.
5. **O6 standup + sandbox (Phase 3)**, **O7 UI web+mobile (Phase 4)**, **O8 desktop + hardening (Phase 5)**, **Phase 6 optional**.
Plan-aware review can ship in O4 because it depends only on TRD frontmatter and the PR marker; its must-have-evidencing findings should stay advisory until O5 supplies test evidence.

## Anti-Patterns

1. **Copying `aoforge-checks.yml`'s sparse list.** It lacks `schemas`, `stack-profiles` and packs; review dies on first schema load. Guard with the rebuild-and-run repo test.
2. **Requiring `gh-check-cli.cjs` as a library.** It is a CLI with `main`; extract shared functions first.
3. **Calling `requireEnabled`/`gh.cjs` paths from CI.** They need store-mode config the PR repo may not have.
4. **Using `spawnSync` for git/gh/sandbox inline.** Fails `gh-seam.repo.test.cjs` and breaks offline tests.
5. **Treating `skipped`/`missing` as pass in the aggregate.** `STATUS_RANK` ordering must be extended consciously; unknown statuses currently produce NaN comparisons.
6. **Naming stacks in core** (grammar filenames, template examples, `aoforge-win` in the caller template).
7. **Letting `bypassPermissions` or `~/.claude/aoforge` reach the CI path.**

## Open Questions

- Contract bump (2) vs additive-on-1: owner decision (§3).
- Whether `GITHUB_TOKEN` suffices for check-run creation in Actions (annotations/images/actions): confirm at O3; the design already degrades.
- Repo config home for `review.*` (config.json vs Actions variables only).
- Whether `aoforge-checks.yml` and `aoforge-review.yml` share a version pin (`checks-pin.cjs`, `gh setup`): extend to both.
- Vendored tree-sitter size and the grammar-file naming vs stack-neutrality scan.

## Sources

- Code read: `aof-tools.cjs` (236-376, 1187), `lib/{help,flag-spec,flag-guard,stack-packs,stack-packs-cli,pack-mirror,gh-client,gh-check-cli,gh-body,stack-verify,json-schema-lite,runtime-digest}.cjs`, `schemas/{stack-pack,verify-result}.schema.json`, `.github/workflows/aoforge-checks.yml`, `templates/github/aoforge.yml`, guard tests named in §6, `docs/PROPOSAL-pr-review.md` §5-§16, `scripts/eval81/lib/command.cjs`.
- Not verified by execution: any Actions behaviour (empty matrix, artifact limits, check-run permissions with `GITHUB_TOKEN`). Treat as MEDIUM until the first live workflow run.
