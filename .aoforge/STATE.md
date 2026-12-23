# AOForge State

## Project Reference

See: .aoforge/PROJECT.md (updated 2026-10-09 in TRD 72-22, AOForge wording)

**Building:** AOForge (formerly DevFlow Claude) — meta-prompting plugin for Claude Code, evolving into program-aware coordination layer for AO-Cyber-Systems org
**Core Value:** AI workflow orchestration + cross-repo program awareness for AI-assisted development
**Current focus:** v1.7 roadmap approved 2026-12-21 (PR review renumbered 84-92; 83 is Mark's shared work ledger, already planned); next /aoforge:plan-objective 84
**Ecosystem:** AODex (Rails+Go API) + AOSentry (LLM Gateway) + Flutter (macOS Hub) + DevFlow (local platform CLI/daemon) + AOForge (this — Claude Code plugin, formerly DevFlow Claude)

## Current Position

**Milestone:** v1.7 PR Review — started 2026-10-21; objective: not started (roadmap approved 2026-12-21: 83 shared work ledger (planned, 12 TRDs), 84-92 PR review); spec docs/PROPOSAL-pr-review.md. Previous: v1.6 Hardening & Release, completed 2026-10-21 (objectives 65-82; .aoforge/MILESTONES.md, milestones/v1.6-ROADMAP.md, milestones/v1.6-REQUIREMENTS.md). AOForge 3.1.0 released: tag `v3.1.0` (648fea48) on `main` f907f4fc, 2026-10-21, alias `aoforge--v3.1.0`, mirrored to AOCyber-OSS/aoforge-claude.
**Branch:** `docs/pr-review-proposal`
**Objective complete:** 0 — Refine (kind, work) defaults table from codebase evidence (verified 2026-05-04, 443/443 tests, all 10 SC met)
**Objective complete:** 1 — GitHub coordination layer (verified 2026-05-04, 563/563 tests, all 6 TRDs done, SC-9 + SC-10 met)
**Objective complete:** 2 — Cross-repo awareness layer (verified 2026-05-04, 731/731 tests with integration flags, all 10 SC met, 7 TRDs done)
**Objective complete:** 3 — Planning-time org awareness (verified 2026-05-05, 842/842 tests, all 10 SC met, 7 TRDs done, SC-9 + SC-10 closed)
**Objective complete:** 4 — Duplicate-work detection + 4-option resolution flow (verified 2026-05-05, 967/987 tests pass, all 10 SC met, 6 TRDs done)
**Objective complete:** 5 — Initiative context layer (verified 2026-05-05, 1097/1097 tests pass, all 10 SC met, 5 TRDs done)
**Objective complete:** 6 — Unified check-todos morning-standup view (verified 2026-05-05, 1290/1291 tests pass, all 10 SC met, 4 TRDs done, SC-6 through SC-10 closed)
**Objective complete:** 8 — Program-aware TUI viewer (verified 2026-05-05, 1356/1356 tests pass, all 10 SC met, 3 TRDs done, SC-6 + SC-9 + SC-10 closed)
**Objective complete:** 12 — Skill consolidation (verified 2026-05-06, 1471/1496 tests pass, all 7 TRDs done, Phase A handoff snapshot committed)
**Objective complete:** 13 — Phase H prompt extraction (verified 2026-05-06, 1471/1471 tests pass, all 4 TRDs done, 2000 lines cut from 7 agents, ~7002 tokens gross cut, 20 @-references verified 0 dangling)
**Objective complete:** 19 — PTY handoff watcher (verified 2026-05-06, 1911/1940 tests pass + 2 pre-existing failures unchanged + 27 skipped, all 5 TRDs done, +7 new tests in Wave 3 [4 pass + 3 architectural-gap skips]. Architectural findings documented for v1.3+ follow-up.)
**Objective complete:** 20 — Daemon polish bundle (verified 2026-05-06, 2053/2055 tests pass + 2 pre-existing failures unchanged + 34 skipped, all 5 TRDs done across 2 waves). Wave 1: 20-01 OS notifications + 20-02 auto-launch + 20-03 multi-project + 20-05 cross-shell (8 commits). Wave 2: 20-04 status-line indicator (2 commits, +25 new tests, statusline.test.js created fresh — first-ever test file for that hook). 10 commits across waves; all 5 daemon polish features (notifications, auto-launch, multi-project, status-line, cross-shell) shipped behind opt-in feature flags with byte-identical default-OFF behavior.
**Objective complete:** 21 — Bidirectional GH sync + configurable defaults table (verified 2026-05-06, all 5 TRDs done across 2 waves). Wave 1: 21-01 gh-pull CLI (19 tests) + 21-04 defaults-table loader + 21-05 intent provenance. Wave 2: 21-02 sync-state tracking (22 tests, `lib/sync-state.cjs` with hashFrontmatter + recordSync) + 21-03 conflict resolution (25 tests, `lib/conflict.cjs` with detectConflict + 3-way diff + --resolve={disk,gh,merge} flag). Total ~114 new tests (~67 Wave 1 + 47 Wave 2). 11 atomic commits in Wave 2 (RED + GREEN per task pairs). All TDD TRDs followed test-first. `_readSyncStateRaw` stub from 21-01 cleanly removed; `cmdGhSyncObjectives`/`ghStatus` switched to `_runGh` test seam (back-compat preserved).
**Objective complete:** 25 — Fleet audit fixes (verified 2026-07-22, 6/6 SC met, 6 TRDs done across 2 waves; 2681 tests / 8 pre-existing failures only; fleet: 6 kind: commits + opsCluster/eden-press CLAUDE.md + eden-press editGate warn; global ~/.claude/CLAUDE.md routing + TDD-by-kind playbook)
**Objective complete:** 35 — Stack profile loader (verified 2026-09-27, 10/10 STK requirements, 11 TRDs in 6 waves; branch `feat/stack-profile-loader`. 11 devflow-watch/handoff-e2e failures confirmed pre-existing on base `0fb49ae`. Signing is serialized from wave 2 on — same-wave executors run one after another in the main checkout)
**Objective complete:** 36 — Upgrade in place (verified 2026-09-27 passed 66/66, UPG-01..UPG-08, 36-VERIFICATION.md 93462b4; branch `feat/stack-profile-loader`; 10/10 TRDs done — 36-01 upgrade runner `lib/upgrade.cjs` + shared `__fixtures__/upgrade-fixtures.cjs` complete 2026-09-27; 36-02 `lib/managed-block.cjs` + `lib/notices.cjs` primitives complete 2026-09-27; 36-07 `bootstrap_objectives.paths` + one-line bootstrap surface in plan/execute-objective workflows + dead `backfillAllObjectives` import removed complete 2026-09-27 — wave 1 closed; wave 2: 36-04a migrations 0001 config-stamp / 0002 job-to-trd / 0003 state-json-seed + `validate health --repair` W003/E005/W008/W009 delegating to them complete 2026-09-27 (JOB migration no longer forces `Status: Resumed`); 36-04b migrations 0004 objective-md-backfill (auto, NN-named dirs only, revives `backfillAllObjectives(cwd, {match, dryRun})` which now returns `paths`) / 0006 kind-work (confirm, needs `options.kind`, wraps `migrate.apply({backup:false})`; default in-repo backup unchanged) complete 2026-09-27; 36-04c migration 0005 claude-md-block (auto; rewrites only the `# Development Rules` section of an EXISTING CLAUDE.md DEVFLOW block, stamps `v=2 src=claude-md`, never adds a block, never downgrades a newer one) + corrected `templates/claude-md.md` (`template_version: "2"`, Objectives, `~/.claude/devflow/` paths) + map-codebase writes versioned markers complete 2026-09-27; 36-06 `lib/global-upgrade.cjs` (legacy `~/.claude/{skills,agents}/df-*` + `devflow/VERSION` MOVED to `devflow/backups/legacy-<ts>/`; managed `v=1 src=global-claude-md` block in `~/.claude/CLAUDE.md` — notice-only over a hand-written DevFlow Routing section, `confirm` adopts, template bump rewrites only the block) + `templates/global-claude-md.md` + sync-runtime runs the bundled module after a good mirror (`DEVFLOW_SKIP_GLOBAL_UPGRADE=1` skips) complete 2026-09-27; wave 3: 36-03 `df-tools upgrade [--check|--apply|--only|--confirm|--path|--kind|--default-work|--global]` (`lib/upgrade-cli.cjs`, HELP_TABLE entry) + `validate health` Check 13 W040 (`project-behind` / `upgrade-check-not-available`, not repairable) + `status check --migrate` runs check → apply → confirm 0006 with `--kind` → `df-tools commit --files` complete 2026-09-27; 36-05 SessionStart `hooks/upgrade-project.js` (fast path on stamp == bundled version, sync apply via bundled `upgrade.cjs`, ONE detached `df-tools commit --files <changed_files>` skipped on rebase/merge/cherry-pick/revert/bisect, detached HEAD, dirty-before, not-a-repo; signing failure reported, never bypassed) + `route-results.js` emits project + global notices once (`DEVFLOW_SKIP_NOTICES=1`) + hooks.json SessionStart index 1 complete 2026-09-27; wave 4: 36-08 dogfood — checkout `upgrade --apply` stamped this repo v2.10.1 (0001 created `.planning/config.json`, 0004 backfilled OBJECTIVE.md for 28/30/31; backup `~/.claude/devflow/backups/devflow-claude-d3dccfe9/2026-09-27T23-33-24-984Z`; commit 6cb8130 = exactly changed_files) + CHANGELOG [Unreleased], CLAUDE.md, USER-GUIDE, intent hint, gen-docs HOOK_DOCS (17c7894) complete 2026-09-27; full-suite gate holds (3781 tests, 1 fail = MA-7 pre-existing); 10/10 TRDs executed and verified)
**Objective complete:** 37 — /aoforge:adopt + backup pruning (verified 2026-09-28, 7/7)
**Objective complete:** 38 — Documentation auto-correction (verified 2026-09-28, 9/9)
**Objective complete:** 39 — Wire the telemetry & audit CLI (verified 2026-09-28, 12/12)
**Objective complete:** 40 — Tooling correctness (completed 2026-09-28, 6/6 TRDs, verified 8/8)
**Objective complete:** 41 — Retroactive verification of 27–34 (verified 2026-09-28, 6/6)
**Objective complete:** 44 — Autonomy hardening (verified 2026-09-29, 7/7 SC after gap cycle 1; 10 TRDs in 4 waves. Changes: executor/verifier turn caps removed; INCOMPLETE outcome with SendMessage resume; SubagentStop executor gate; auto-continue Stop hook; edit gate allows devflow:* agents; commit gate allows merge/rebase/cherry-pick completion via rebase-merge/rebase-apply only, plus the inline bypass; migration 0008; config-get defaults; 13 legacy agent-read instructions removed and CI-guarded. Both hooks were E2E-tested live on Claude Code 2.1.284. Full npm test 5341/5374, with the single failure being environmental MA-7 doctl. Not yet released: installed plugin is 2.11.0)
**Objective complete:** 46 — GitHub sync foundations (completed 2026-09-30, 10/10 TRDs)
**Objective complete:** 47 — GitHub authoritative store (completed 2026-10-01, 14/14 TRDs)
**Objective complete:** 48 — Planning write-path migration (completed 2026-10-01, 23/23 TRDs)
**Objective complete:** 49 — Objective branch and PR lifecycle (completed 2026-10-01, 15/15 TRDs)
**Objective complete:** 50 — GitHub enforcement and setup (completed 2026-10-01, 13/13 TRDs)
**Objective complete:** 51 — GitHub migration and docs (completed 2026-10-01, 10/10 TRDs)
**Objective complete:** 43 — Stack drafter rules (completed 2026-10-04, 15/15 TRDs)
**Objective complete:** 52 — Store-mode polish (completed 2026-10-04, 6/6 TRDs)
**Objective complete:** 54 — CodeQL cleanup (completed 2026-10-04, 10/10 TRDs)
**Objective complete:** 42, 45, 53 — Codebase-aware stack drafter (15/15), DevFlow doctor (10/10), Worktree and health hygiene (7/7; completed 2026-10-04)
**Objective complete:** 55 — Store live-smoke fixes (completed 2026-10-05, 8/8 TRDs)
**Objective complete:** 56 — Objective-number correctness (completed 2026-10-05, 5/5 TRDs)
**Objective complete:** 57 — Estimation data foundation (completed 2026-10-05, 7/7 TRDs)
**Objective complete:** 58 — Estimation engine and surfacing (completed 2026-10-05, 10/10 TRDs)
**Objective complete:** 59 — State and merge plumbing (completed 2026-10-05, 7/7 TRDs)
**Objective complete:** 60 — Edit gate enforces the action (completed 2026-10-06, 7/7 TRDs)
**Objective complete:** 61 — Store-mode rough edges and observability (completed 2026-10-06, 9/9 TRDs)
**Objective complete:** 62 — Built-in sweep (completed 2026-10-06, 11/11 TRDs)
**Objective complete:** 63 — Todo store, hook coexistence and built-in inventory (completed 2026-10-07, 7/7 TRDs)
**Objective complete:** 64 — Estimate accuracy validation (completed 2026-10-08, 10/10 TRDs)
**Objective complete:** 65 — Release v1.5 (completed 2026-10-08, 4/4 TRDs)
**Objective complete:** 66 — Executor token stamp (completed 2026-10-08, 4/4 TRDs)
**Objective complete:** 67 — Minutes recalibration (completed 2026-10-08, 9/9 TRDs)
**Objective complete:** 68 — Milestone and objective verbs (completed 2026-10-08, 7/7 TRDs)
**Objective complete:** 69 — Drafts, health and doctor (completed 2026-10-08, 6/6 TRDs)
**Objective complete:** 70 — CLI defects and hook shape (completed 2026-10-08, 3/3 TRDs)
**Objective complete:** 71 — Stack drafter and verify policy (completed 2026-10-08, 5/5 TRDs)
**Objective complete:** 72 — Rename to AOForge and naming cleanup (completed 2026-10-09, 27/27 TRDs)
**Objective complete:** 73 — Handoff gaps and result injection (completed 2026-10-10, 14/14 TRDs)
**Objective complete:** 75 — Prospective estimate retest and todo sweep (completed 2026-10-10, 5/5 TRDs)
**Objective complete:** 78 — Remove the rename shims (completed 2026-10-17, 12/12 TRDs)
**Objective complete:** 80 — Adopt migrates legacy projects (completed 2026-10-17, 9/9 TRDs)
**Objective complete:** 82 — 3.1.0 follow-ups (completed 2026-10-18, 11/11 TRDs)
**Objective complete:** 79 — Reconcile and release 3.1.0 (completed 2026-10-21, 10/10 TRDs)
**Objective complete:** 74 — Operations decisions (completed 2026-10-21, 9/9 TRDs)
**Objective complete:** 84 — Review foundations (completed 2026-12-22, 9/9 TRDs)
**Objective complete:** 86 — GitHub review posting (completed 2026-12-23, 6/6 TRDs)
**Status:** Objective 86 executed — 6/6 TRDs complete, ready for verification
Last activity: 2026-12-21 - Completed quick task 51: NVIDIA 24 GB advice and docs from the measured RTX 3090 run
**Progress:** [██████████] 98%

## Branch State (post-merge)

- `main` — has the merged kind/work intent model (PR #8) + seamless-handoff watcher (PR #19). 349/349 tests pass.
- `feature/v1.1` (this branch) — clean off new main; carries v1.1 planning + TDD-scope research framing. 408/408 tests pass (381 + 27 from TRD 0.2 new tests).
- `feature/v1.1-coordination` (superseded) — earlier name for v1.1 work; same content, can be deleted.
- `feature/seamless-handoff`, `handoff-completion-work`, `proposal/kind-and-work` — all merged via PRs #19 and #8; safe to delete.

## Recent Decisions

- **Objective 26 killed (2026-10-01, GMD-04)** — user decision; status cancelled, Disposition in its OBJECTIVE.md, decision DECISION-002.
- **TRD 39-04 complete (2026-09-28)** — New `lib/dispatch-completeness.test.cjs` spawns every `Object.keys(COMMANDS)` entry (71 commands) against the real `df-tools.cjs` binary, `--cwd`/`HOME` mkdtemp-isolated, never asserting exit code (many legitimately exit 1 on missing args) — only that stderr never matches `Error: Unknown command:`. A second, narrower check extracts `df-tools` command names from CLAUDE.md's `### Core Tool` bullets plus a whole-file `df-tools[.cjs] <word>` scan of CLAUDE.md and `context-discipline.md`, and holds every extracted name (minus a 4-entry justified EXEMPT: `internals`, `auto`, `confirm`, `df-tools` — all prose false positives) to a 15-name FLOOR that must be documented AND dispatch. RED failed on exactly `session-audit`, `transcript-export`, `override` (3 names, not the TRD's predicted 4 — `context` was already documented in `context-discipline.md` before this TRD ran). GREEN: CLAUDE.md's Telemetry & audit bullet and both Context management mentions rewritten to name all four commands as live, fronted by `lib/audit-cli.cjs`; `not yet wired`/`CLI command is not wired` strings removed from the file. Strict TDD (2 commits: 29bd7f8 test RED, c1faf99 docs GREEN). 7 new tests (4 unconditional + 3 `IS_DEVFLOW_CHECKOUT`-gated). Full suite 4168/4135 pass/1 pre-existing fail (MA-7 handoff-e2e)/32 skipped — up from baseline 4161/4128/1/32 by exactly the 7 added, no regressions. Objective 39: 4/5 TRDs done (`39-04-SUMMARY.md`).
- **TRD 39-02 complete (2026-09-28)** — `lib/audit-cli.cjs` (created in 39-01) extended with `runTranscriptExport`/`formatExportRaw` and `runOverride`/`formatOverrideRaw`, wiring the two writers: `df-tools transcript-export [--out <file>] [--full <dir>] [--limit N] [--root <dir>] [--raw]` (dispatches to `transcript-export.exportTranscripts()`, defaulting the index to `~/.claude/devflow/transcript-index.jsonl`, resolved at call time; incremental — a re-run reports `skipped === <n>`) and `df-tools override --gate <edits|commits|changelog> --reason "<why>" | --list [--limit N] [--raw]` (dispatches to `override.recordOverride` + `pruneLog` on success, or `override.readOverrides` for `--list`; `recordOverride`/`pruneLog` get their first production caller). Strict TDD, RED then GREEN per task (4 task commits: f0bc937 test, c030969 feat, 86b9823 test, 7993dc2 feat). One mid-flight deviation: the override implementation was accidentally included in the Task 1 GREEN commit (c030969) ahead of its own RED test; caught before Task 2 began and corrected with an explicit back-out commit (0439549) so the override RED test (86b9823) still precedes its GREEN (7993dc2) in history. 19 new tests (7 transcript-export CLI-spawn + 12 override CLI-spawn/unit). Full suite 4161/4127 pass/2 fail/32 skipped — the 2nd failure (`roadmap-reconcile.test.cjs` E2E1, 39-03's ROADMAP checkbox not yet ticked) is pre-existing, confirmed present at base commit 83734b5 via a disposable worktree, unrelated to this TRD; MA-7 handoff-e2e remains the only TRD-39-series-relevant pre-existing failure. Objective 39: 3/5 TRDs done (`39-02-SUMMARY.md`).
- **TRD 39-03 complete (2026-09-28)** — `lib/hook-inventory.test.cjs` pins CLAUDE.md's `### Hooks` bullet list to `hooks.json` + plugin.json's `statusLine` in both directions (pure parsers: `hooksSection`/`parseBullets`/`registeredScripts`/`classifyInventory`). RED caught `inject-org-context.js`/`inject-handoff-results.js` documented as live when neither is registered (both carry a `DRAFT` header); GREEN moved them into a new `**Draft (not registered in hooks.json):**` group, descriptions preserved (reworded to "would ..."). Separately, four site pages' `df-tools override --gate gate-edits` examples corrected to `--gate edits`, matching `lib/override.cjs`'s real `GATES` keys (`edits`/`commits`/`changelog`); hook-name mentions of `gate-edits`/`gate-commits` elsewhere on those pages left untouched. Strict TDD on Task 1 (2 commits: 47e1e0d test, 48f7326 docs); Task 2 single commit (3d0a5d8). 5 new tests; full suite 4142/4109 pass/1 pre-existing fail (MA-7 handoff-e2e)/32 skipped — up from 39-01 baseline (4137/4104/1/32) by exactly the 5 added, no regressions. Objective 39: 2/5 TRDs done (`39-03-SUMMARY.md`). Follow-up noted: `telemetry --scan` site lines remain unimplemented/deferred, out of this TRD's scope.
- **TRD 39-01 complete (2026-09-28)** — `lib/audit-cli.cjs` wires the previously-orphaned `context-audit.analyze()` (TRD 29-04) and `session-audit.analyze()` (TRD 31-03) into `df-tools context [--limit N] [--root <dir>] [--raw]` and `df-tools session-audit [--since YYYY-MM-DD] [--limit N] [--root <dir>] [--raw]`. Pure `run*()` front-end (`parseAuditArgs`/`resolveRoot`/`runContext`/`runSessionAudit`/formatters) keeps process.exit-calling dispatch code out of unit tests; CLI tests spawn the real binary with `--cwd` + `env.HOME` isolation, none read the real `~/.claude/projects` corpus. Strict TDD (RED then GREEN per task, 4 commits: 8cfd62a, 57648f2, 38ff795, bb1b8e3). 18 new tests (7 unit + 11 CLI-spawn); full suite 4137/4104 pass/1 pre-existing fail (MA-7 handoff-e2e)/32 skipped — up from baseline (f0702de) 4119/4086/1/32 by exactly the 18 added, no regressions. Objective 39: 1/5 TRDs done (`39-01-SUMMARY.md`).
- **TRD 20-04 complete (2026-05-06)** — `hooks/statusline.js` extended with watcher status segment (~30 LOC additive, wrapped in nested try/catch). Reads project-local `.planning/config.json` for `daemon.status_line` flag (default OFF), requires `lib/watcher-state.cjs` from synced runtime path, queries `isWatcherLive()` + `readPidFile()`, sums per-project pending counts across `watching: []` (multi-project from 20-03). Renders `▶ watcher` (green idle) or `⏸ N pending` (yellow active) or hides entirely (zero output bytes). First-ever `statusline.test.js` shipped (561 lines, 25 tests across S/A/F/P/D groups). `templates/config.json` adds `daemon.status_line: false`. `docs/handoff-watcher-guide.md` adds `### Status-line indicator` subsection. 2089 total / 2053 pass / 2 pre-existing failures unchanged / 34 skipped (delta: +25 tests, all pass). Commits: 1740dfc (test:), fb9d2c3 (feat:). Wave 2 of objective 20 — DONE.
- **Plan org-aware, execute repo-focused** — devflow-claude consults org state at planning time; execution stays repo-local. Brains at plan time, not exec time. (Project memory: `project_devflow_claude_scope`)
- **Continue executing — no manual paste** — seamless-handoff watcher daemon (Approach B) shipped; daemon executes queued commands in user's interactive shell, injects results back via UserPromptSubmit hook. v1.1 limit: stdio-pipe dispatch can't satisfy true TTY-required prompts (doctl auth init etc.); v1.2 PTY backend closes that gap.
- **Org-level coordination via GitHub** — Product Roadmap project (`PVT_kwDODwqLrc4BRsOP`) is the substrate. devflow-claude#9 [Roadmap] now exists with 9 v1.1 sub-issues (#10–#18). Linked as sub-issue of devflow#30 (DevFlow Internal Alpha Q2 2026 epic).
- **Three research docs anchor v1.1**:
  - `github-coordination-layer.md` — structural (GH Issues + Projects v2 + sub-issues)
  - `cross-session-coordination.md` — runtime (heartbeat + duplicate detection + initiatives + check-todos + handoff)
  - `org-context-resolver.md` — foundational service every other v1.1 capability depends on

## Blockers / Concerns


None

### Quick Tasks Completed

| # | Description | Date | Commit | Status | Directory |
|---|-------------|------|--------|--------|-----------|
| 1 | Add release-on-tag GitHub Actions workflow | 2026-05-07 | 046eb34 | [1-add-release-on-tag-github-actions-workfl](./quick/1-add-release-on-tag-github-actions-workfl/) |
| 2 | Extend tag gate to verify three-manifest version sync | 2026-05-07 | 455f1bf | [2-extend-tag-gate-to-verify-three-manifest](./quick/2-extend-tag-gate-to-verify-three-manifest/) |
| 3 | add benchmark to df-tools usage Commands list | 2026-05-08 | e9c3ebc | devflow-claude |
| 4 | scope init.cjs auto-bootstrap to target objective only | 2026-05-08 | efed0d1 | [4-scope-init-bootstrap-to-target-objective](./quick/4-scope-init-bootstrap-to-target-objective/) |
| 5 | loosen benchmark.cjs objective-id parser to catch bare-number forms | 2026-05-08 | 35ce925 | [5-loosen-benchmark-cjs-objective-id-parser](./quick/5-loosen-benchmark-cjs-objective-id-parser/) |
| 6 | tighten structured-return templates in 3 agents to cut cache-read cost | 2026-05-08 | 6b90c59 | [6-tighten-structured-return-templates-in-3](./quick/6-tighten-structured-return-templates-in-3/) |
| 7 | compact executor + job-checker structured-return templates | 2026-05-08 | e45560d | [7-compact-executor-job-checker-structured](./quick/7-compact-executor-job-checker-structured/) |
| 8 | add df-tools benchmark session subcommand for per-session orchestrator cost | 2026-05-08 | aab81a5 | [8-add-df-tools-benchmark-session-subcommand](./quick/8-add-df-tools-benchmark-session-subcommand/) |
| 9 | add planning sibling-trd-scan subcommand for cross-repo TRD discovery | 2026-05-08 | ac04d73 | [9-add-planning-sibling-trd-scan-subcommand](./quick/9-add-planning-sibling-trd-scan-subcommand/) |
| 10 | fix init.cjs --include gate regression + novel-domain failsafe inversion | 2026-05-08 | 425df18 | [10-fix-init-include-gate-and-novel-domain-failsafe](./quick/10-fix-init-include-gate-and-novel-domain-failsafe/) |
| 11 | fix micro F1 atomic STATE.md commit + F2 placeholder dir lifecycle | 2026-05-08 | 515dfe9 | [11-fix-micro-f1-atomic-state-and-f2-counter-collision](./quick/11-fix-micro-f1-atomic-state-and-f2-counter-collision/) |
| 12 | extend route-intent: broader-lexicon + matchIntent enrichment + disambig box + "Triggered by:" echo (15 new INTENT_MAP entries, 41 new tests) | 2026-05-24 | 4e32687 | [12-extend-route-intent-broader-lexicon-disambig-echo](./quick/12-extend-route-intent-broader-lexicon-disambig-echo/) |
| 13 | add /aoforge:flow skill for multi-step skill chaining | 2026-05-24 | 8898bf7 | devflow-claude |
| 14 | Fix df-tools bugs: objective add slug/collision/flag-reject, commit pathspec isolation, verify trd field (dir numbered 3 pre-merge) | 2026-06-12 | 5fdedb2 | [3-fix-df-tools-bugs-objective-add-slug-col](./quick/3-fix-df-tools-bugs-objective-add-slug-col/) |
| 15 | Make /aoforge:objective model-invocable; gate `objective remove` cascade behind `--confirm` (dry-run by default) (dir numbered 13) | 2026-08-25 | bd12f42 | Verified | [13-make-objective-skill-model-invocable-add](./quick/13-make-objective-skill-model-invocable-add/) |
| 16 | Bump `mcp` gem 0.12.0 → 0.25.0 in both aosentry-mcp lockfiles (closes 10 Dependabot alerts, 5 advisories) + add missing `.github/dependabot.yml` (dir numbered 14) | 2026-09-01 | 3598bb7 | — | [14-bump-mcp-gem-to-0-25-0-in-aosentry-mcp-l](./quick/14-bump-mcp-gem-to-0-25-0-in-aosentry-mcp-l/) |
| 17 | Fix `changelog-on-tag` gate to validate the tagged commit's tree instead of the working tree (unblocks retroactive tagging); also backport TRD 27-04 quote/heredoc stripping so mentions no longer false-positive. First test file for this hook, 23 cases (dir numbered 15) | 2026-09-02 | c5770e8 | — | [15-fix-changelog-on-tag-gate-to-validate-th](./quick/15-fix-changelog-on-tag-gate-to-validate-th/) |
| 18 | Roadmap reconciler accepts slugless `NN-MM-TRD.md` lines (obj 32/33 reconciled); 34-06 checkpoint approved; STATE current position refreshed (dir numbered 16) | 2026-09-26 | a778a7b | — | [16-fix-roadmap-reconciler-slugless-trd-line](./quick/16-fix-roadmap-reconciler-slugless-trd-line/) |
| 19 | CI pins node 26 so a throwing `after()` hook fails the gate (#101, micro; merged as #105) | 2026-09-26 | ff5725e | — | micro (no dir) |
| 20 | `exec-context check --id` refuses a parallel sibling on a shared git index; `exec-context release` (#98) (dir numbered 17) | 2026-09-26 | 8451947 | — | [17-exec-context-check-refuses-a-parallel-si](./quick/17-exec-context-check-refuses-a-parallel-si/) |
| 21 | sync-runtime never downgrades the home mirror (semver-gated; older plugin sessions leave a newer mirror untouched) | 2026-09-28 | eeecc0b | — | [21-sync-runtime-never-downgrades-the-home-m](./quick/21-sync-runtime-never-downgrades-the-home-m/) |
| 22 | CodeQL: stack-profile mergeFrontmatter refuses prototype keys; roadmap-progress escapes objective numbers fully (PR #114) | 2026-09-28 | f6dedf3, ec943dc | — | [22-codeql-stack-profile-proto-guard-roadmap](./quick/22-codeql-stack-profile-proto-guard-roadmap/) |
| 21 | Stack profile proposal: per-project `.planning/STACK.md` with a general-purpose default (`references/stack-general.md`), template, schema, and Go/Dart/Flutter example profiles. Docs only, not wired in (dir numbered 18) | 2026-09-27 | 2946f97 | — | [18-stack-profile-proposal-per-project-stack](./quick/18-stack-profile-proposal-per-project-stack/) |
| 22 | Stack loop runs for every project: restate objective 35 invariant (micro, dir numbered 19; row originally auto-written with wrong number and shifted columns) | 2026-09-27 | c71ecf3 | — | — |
| 23 | Jobs line replaces its leading count instead of prepending a second one (follow-up to debug fix cbf238d; keeps the author's noun/verb) (dir numbered 20) | 2026-09-28 | 3ee4cfb | — | [20-jobs-line-replaces-its-leading-count-ins](./quick/20-jobs-line-replaces-its-leading-count-ins/) |
| 23 | note stack-profile review status and next steps in CLAUDE.md | 2026-09-28 | 60f8560 | devflow-claude | Atomic |
| 24 | Objective 44 follow-ups: job-index reads files_modified; commit_docs/gitignore gates skip only .planning paths; stale-REBASE_HEAD fixture comment (security-audit report-file follow-up closed by live harness test: not blocked) | 2026-09-29 | b7057a3 | — | [24-objective-44-follow-ups](./quick/24-objective-44-follow-ups/) |
| 25 | Move no-progress guard state out of the repo: per-session files under ~/.claude/devflow/state/progress-guard/; telemetry reads them; stops per-call file-watcher dumps | 2026-09-30 | 2b673aa | — | [25-move-progress-guard-state-out-of-project](./quick/25-move-progress-guard-state-out-of-project/) |
| 26 | validate health W007 reads archived milestone roadmaps and ROADMAP.md checklist lines (no false positives for archived objectives) | 2026-09-30 | 13be101 | — | [26-validate-health-w007-reads-archived-mile](./quick/26-validate-health-w007-reads-archived-mile/) |
| 27 | bump actions/checkout to v7 in devflow-checks workflow | 2026-10-03 | c01a82ce | devflow-claude | Atomic |
| 28 | Fix #120: micro commit --files sweeps in unrelated staged changes | 2026-10-03 | 0012a82f | Done | [28-fix-120-micro-commit-files-sweeps-in-unr](./quick/28-fix-120-micro-commit-files-sweeps-in-unr/) |
| 29 | Fix 8 new CodeQL alerts on release PR #121 (ReDoS, regex injection, table-cell escaping) | 2026-10-04 | 518a25fa | Done | [29-fix-new-codeql-alerts-on-release-pr-121](./quick/29-fix-new-codeql-alerts-on-release-pr-121/) |
| 30 | in-loop reserved-key guard in config-set (CodeQL #89) | 2026-10-05 | 967bf9dd | devflow-claude | Atomic |
| 31 | session-audit counts edit-gate bypasses / routed / abandoned (DECISION-001 data) | 2026-10-05 | 60a4def7 | Done | [31-count-edit-gate-bypasses-in-session-audi](./quick/31-count-edit-gate-bypasses-in-session-audi/) |
| 32 | hook-runner waits for stdout to drain before settling (CI flake on release PR #126) | 2026-10-08 | 1e12f7f0 | Done | [32-fix-hook-runner-stdout-drain-race-causin](./quick/32-fix-hook-runner-stdout-drain-race-causin/) |
| 33 | Clear the 13 new CodeQL alerts on release PR #126 (mdCell table escaping, exact hint asserts, argv spawn) | 2026-10-08 | 8d4396af | Done | [33-clear-codeql-alerts-on-release-pr-126](./quick/33-clear-codeql-alerts-on-release-pr-126/) |
| 34 | 3.1.0 release blockers (core version, prefixed release tags, changelog hint) and security sweep secret leak + regex cost | 2026-10-16 | f7e68425 | Done | [34-release-blockers-for-3-1-0-and-security-](./quick/34-release-blockers-for-3-1-0-and-security-/) |
| 35 | Model overrides bind, no-progress guard on every non-Bash tool, advance-job archive committed, stack verify --task path and unavailable packs | 2026-10-16 | 64fbcb11 | Done | [35-model-overrides-no-progress-matcher-adva](./quick/35-model-overrides-no-progress-matcher-adva/) |
| 36 | Verb correctness: roadmap-coverage on the shared parser, checkpoint SUMMARYs not done, trd finalize safe retry, planning verbs write the running worktree | 2026-10-16 | 98948a16 | Done | [36-verb-correctness-roadmap-coverage-trd-fi](./quick/36-verb-correctness-roadmap-coverage-trd-fi/) |
| 37 | Sonnet 5.5 cache rate 0.05x, 3.1.0 and pack 1.0.0 dated 2026-10-16, release dry run + explicit permissions + tag-rules inspector | 2026-10-16 | 51c29758 | Done | [37-sonnet-cache-rate-release-dates-release-](./quick/37-sonnet-cache-rate-release-dates-release-/) |
| 38 | Flutter projects with a web platform select the web pack (soft_depends); web pack executor browser self-check | 2026-10-16 | 6e29a60a | Done | [38-flutter-web-selects-web-pack-web-pack-ex](./quick/38-flutter-web-selects-web-pack-web-pack-ex/) |
| 39 | Core neutrality sweep: web/Flutter procedure leaves verify-work, checkpoints, templates; guard scans all of core and browser_ tools | 2026-10-16 | 68dab58c | Done | [39-move-remaining-web-and-flutter-procedure](./quick/39-move-remaining-web-and-flutter-procedure/) |
| 40 | df- agent alias removed from model resolution, df- wording reworded, rename guard catches df- agent/skill names, root skip in verify-completion test | 2026-10-17 | 9ff86db7 | Done | [40-remove-df-leftovers-tighten-the-rename-g](./quick/40-remove-df-leftovers-tighten-the-rename-g/) |
| 41 | calibrate --also-root counts a moved checkout's agent overhead; live calibration rebuilt (164 spawns, Sonnet 5.5 cache 0.05x) | 2026-10-17 | 7983bacd | Done | [41-calibrate-matches-pre-move-transcripts](./quick/41-calibrate-matches-pre-move-transcripts/) |
| 42 | Objective 76 gaps: every workflow model placeholder supplied (guard), ui-evaluator escalation, benchmark counts executors, retroactive 76/77 SUMMARYs | 2026-10-17 | 1cb50783 | Done | [42-close-objective-76-gaps](./quick/42-close-objective-76-gaps/) |
| 43 | Adopt finishes a migrated ignored tree at its commit; migration 0005 keeps ## sections (data-loss fix); reference names /aoforge:adopt; checker nits | 2026-10-17 | 81e89eb2 | Done | [43-adopt-routes-past-a-migrated-gitignored-](./quick/43-adopt-routes-past-a-migrated-gitignored-/) |
| 44 | Objective 76 records agree with objective 81 (76 complete, MEF-06 partial), MEF-01..05 ticked, eval81 prereg tests symlink-safe | 2026-10-18 | ca1d0de0 | Done | [44-cleanups-stale-objective-76-wording-mef-](./quick/44-cleanups-stale-objective-76-wording-mef-/) |
| 45 | PR review proposal (docs/PROPOSAL-pr-review.md): self-hosted Actions runners, local-first models, `aof-tools review` + pack impact/standup/ui hooks, six phases | 2026-10-21 | 25c5bb1d | Done | [45-write-pr-review-proposal-doc](./quick/45-write-pr-review-proposal-doc/) |
| 46 | README drift: docs link, What's new heading, release badge link | 2026-12-02 | f0504220 | aoforge-claude | Atomic |
| 47 | Local decision-model eval harness (scripts/eval-decide): 5 Ollama System One models vs AOForge heuristics on routing, bash risk, diff risk | 2026-12-18 | 253bc8c3 | Done | [47-local-decision-model-eval-harness-script](./quick/47-local-decision-model-eval-harness-script/) |
| 48 | Decision-model eval expansion: 12 more AOForge decision points (15 total, 730 hand-labelled cases) x 5 local System One models; REPORT.md verdicts (clef adopt on 7, hybrids on 4, keep heuristic on bash/trd-quality, do-not-use on review-triage) | 2026-12-18 | 965f738d | Verified | [48-decision-model-eval-expansion-12-more-ao](./quick/48-decision-model-eval-expansion-12-more-ao/) |
| 49 | Local decision model: clef via loopback Ollama /v1/systemone at 10 AOForge decision sites (off/shadow/on, fail-open to each rule-based check), `aof-tools decision status|probe|shadow-report`, doctor check 34, status-line mark; this repo in shadow | 2026-12-19 | 81a20395 | Verified | [49-local-decision-model-clef-with-rule-fall](./quick/49-local-decision-model-clef-with-rule-fall/) |
| 50 | Decision-model setup: `aof-tools decision setup [--yes]` checks hardware, disk, Ollama and clef (ready/installable/insufficient) and with --yes installs Ollama (Homebrew first, else verified official download) and pulls the model; doctor check 34 reports the same verdict read-only | 2026-12-20 | 5025b481 | Verified | [50-decision-model-setup](./quick/50-decision-model-setup/) |
| 51 | NVIDIA 24 GB advice and docs from the measured RTX 3090 run: `memory-tight` names the partial GPU offload (55 of 65 layers, ~0.4 s warm, ~16 s first); USER-GUIDE NVIDIA row measured, Linux pull received GGUF Q4_K_M | 2026-12-21 | 8e1f4c85 | Done | [51-decision-setup-nvidia-24-gb-advice-and-d](./quick/51-decision-setup-nvidia-24-gb-advice-and-d/) |

## Accumulated Context

### Roadmap Evolution

- 2026-09-30 Objectives 46–51 added: GitHub as system of record (sync foundations, authoritative store, planning write-path migration, objective branch and PR lifecycle, enforcement and setup, migration and docs). Design: `docs/PROPOSAL-github-system-of-record.md`. Open fact to confirm: which private repos are on a plan that includes wikis.

## Session Continuity

Last session: 2026-12-23T16:22:19.664Z
Resume file: `None`
Stopped at: Completed 86-06-report-cli-and-docs-TRD.md
