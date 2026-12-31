# Roadmap: AOForge

## Milestones

- ✅ **v1.1 — DevFlow Coordination Layer** — Objectives 0–9, 6, 8, 24 (shipped 2026-05-06)
- ✅ **v1.2 — Token Efficiency + Ambient Mode + Handoff Polish** — Objectives 10–23, 25 (shipped 2026-07-22)
- ✅ **v1.3 — Autonomy hardening, stack profile, upgrade/adopt, doc auto-correction** — Objectives 27–41 (completed 2026-09-28; plugin v2.11.0, merged to `main` with 2.13.0)
- ✅ **v1.4 — GitHub as system of record, stack drafter, doctor, autonomy hardening** — Objectives 42–54 (completed 2026-10-05; plugin v2.13.0 + v2.13.1; 26 killed)
- ✅ **v1.5 — Gate & Plumbing** — Objectives 55–64 (completed 2026-10-08; 55 in plugin v2.13.2, 56–64 unreleased; EST-08 not met, accepted)
- ✅ **v1.6 — Hardening & Release** — Objectives 65–82 (completed 2026-10-21; plugin v2.14.0, v3.0.0 and v3.1.0; EST-11 not met and MEF-06 partial, accepted)
- 🚧 **v1.7 — PR Review** — Objectives 83–92 (roadmap approved 2026-12-21; started 2026-10-21; 83 is the shared work ledger, Mark, planned on `plan/shared-ledger`)

Full archived roadmaps: `.aoforge/milestones/v1.2-ROADMAP.md` (v1.1 + v1.2 detail), `.aoforge/milestones/v1.3-ROADMAP.md` (v1.3 detail; audit: `milestones/v1.3-MILESTONE-AUDIT.md`), `.aoforge/milestones/v1.4-ROADMAP.md` (v1.4 detail; audit: `milestones/v1.4-MILESTONE-AUDIT.md`), `.aoforge/milestones/v1.5-ROADMAP.md` (v1.5 detail; audit: `milestones/v1.5-MILESTONE-AUDIT.md`; requirements: `milestones/v1.5-REQUIREMENTS.md`), `.aoforge/milestones/v1.6-ROADMAP.md` (v1.6 detail; requirements: `milestones/v1.6-REQUIREMENTS.md`). Milestone history: `.aoforge/MILESTONES.md`.

## Objectives

<details>
<summary>✅ v1.1 DevFlow Coordination Layer — SHIPPED 2026-05-06</summary>

- [x] Objective 0: Refine (kind, work) defaults table (6/6 plans)
- [x] Objective 1: GitHub coordination layer (6/6 plans)
- [x] Objective 2: Cross-repo awareness layer (7/7 plans)
- [x] Objective 3: Planning-time org awareness (7/7 plans)
- [x] Objective 4: Duplicate-work detection + resolution flow (6/6 plans)
- [x] Objective 5: Initiative context layer (5/5 plans)
- [x] Objective 6: Unified check-todos (4/4 plans)
- [x] Objective 7: Handoff watcher (shipped via PR #19)
- [x] Objective 8: Program-aware TUI viewer (3/3 plans)
- [x] Objective 9: Roadmap ↔ disk reconciliation (3/3 delivered; 09-03 SUMMARY.md missing — docs gap only)
- [x] Objective 24: Natural-language routing trigger fixes (3/3 plans)

</details>

<details>
<summary>✅ v1.2 Token Efficiency + Ambient Mode + Handoff Polish — SHIPPED 2026-07-22</summary>

- [x] Objective 10: Phase E — Agent-spawn audit (2/2 plans)
- [x] Objective 11: Phase D — build → verifier wiring (1/1 plan)
- [x] Objective 12: Phase G+I — Skill consolidation 28→14 (7/7 plans)
- [x] Objective 13: Phase H — Prompt extraction to references (4/4 plans)
- [x] Objective 14: Phase F — Default-on safety nets (5/5 plans)
- [x] Objective 15: Phase A — Authoritative routing keystone (5/5 plans)
- [x] Objective 16: Phase B — /devflow:micro skill (4/4 plans)
- [x] Objective 17: Phase C — Auto-init detection (4/4 plans)
- [x] Objective 18: v1.1 polish bundle (3/3 plans)
- [x] Objective 19: PTY support for handoff watcher (5/5 plans)
- [x] Objective 20: Daemon polish bundle (5/5 plans)
- [x] Objective 21: Bidirectional GH sync + configurable defaults table (5/5 plans)
- [x] Objective 22: Workflow-impediment fixes (4/4 plans)
- [x] Objective 10: Autonomous mode overhaul (9/9 plans) <!-- duplicate number, parallel session -->
- [x] Objective 23: Claude compatibility cleanup (5/5 plans)
- [x] Objective 10: Flutter UI verification process (9/9 plans, released v2.2.0) <!-- duplicate number, parallel session -->
- [x] Objective 25: Fleet audit fixes (6/6 plans, UAT 8/8 pass)

</details>

<details>
<summary>✅ v1.3 Autonomy Hardening, Stack Profile, Upgrade/Adopt, Doc Auto-correction — COMPLETED 2026-09-28 (plugin v2.11.0)</summary>

- [x] Objective 27: Gate correctness (5/6; 27-03 deferred → DECISION-001) — verified 6/6
- [x] Objective 28: Model tier binding and escalation (5/6; 28-06 deferred) — verified 6/6
- [x] Objective 29: Context discipline (4/4) — verified 5/5
- [x] Objective 30: Agent environment hygiene (4/4) — verified 5/5
- [x] Objective 31: Telemetry and retention (3/3) — verified 6/6
- [x] Objective 32: Visual-eval default path tells the truth (4/4) — verified 23/23, human_needed (CI secret)
- [x] Objective 33: The visual gate actually runs in CI (3/3) — verified 22/22
- [x] Objective 34: UI Oracle Loop W1b — Surface Spec (11/11) — verified 9/9, human_needed (branch protection)
- [x] Objective 35: Stack profile loader (11/11) — verified 10/10
- [x] Objective 36: Upgrade in place (10/10) — verified 66/66
- [x] Objective 37: /devflow:adopt + backup pruning (16/16) — verified 7/7
- [x] Objective 38: Documentation auto-correction (12/12) — verified 9/9
- [x] Objective 39: Wire the telemetry & audit CLI (5/5, gap closure) — verified 12/12
- [x] Objective 40: Tooling correctness (6/6, gap closure) — verified 8/8
- [x] Objective 41: Retroactive verification of 27–34 (8/8, gap closure) — verified 6/6

</details>

<details>
<summary>✅ v1.4 GitHub as System of Record, Stack Drafter, Doctor, Autonomy Hardening — COMPLETED 2026-10-05 (plugin v2.13.0 + v2.13.1)</summary>

- [x] Objective 42: Codebase-aware stack drafter (15/15) — verified 5/6, gap closed by 43
- [x] Objective 43: Stack drafter rules (15/15, gap closure) — verified 36/36
- [x] Objective 44: Autonomy hardening (10/10) — verified 7/7
- [x] Objective 45: DevFlow doctor + runtime hygiene (10/10) — verified 13/13
- [x] Objective 46: GitHub sync foundations (10/10) — verified 6/6
- [x] Objective 47: GitHub authoritative store (14/14) — verified 6/6
- [x] Objective 48: Planning write-path migration (23/23) — verified 10/10, human_needed (live smoke)
- [x] Objective 49: Objective branch and PR lifecycle (15/15) — verified 4/4
- [x] Objective 50: GitHub enforcement and setup (13/13) — verified 4/4
- [x] Objective 51: GitHub migration and docs (10/10) — verified 3/3
- [x] Objective 52: Store-mode polish (6/6, tech debt) — verified 32/32
- [x] Objective 53: Worktree and health hygiene (7/7, tech debt) — verified 8/8
- [x] Objective 54: CodeQL cleanup (10/10) — verified 9/9; CodeQL on main 56 → 0
- [—] Objective 26: GitHub issue auto-build monitor — killed 2026-10-01 (GMD-04)

</details>

<details>
<summary>✅ v1.5 Gate & Plumbing — COMPLETED 2026-10-08 (Objective 55 in plugin v2.13.2; 56–64 unreleased)</summary>

- [x] Objective 55: Store live-smoke fixes (8/8) — verified 7/7
- [x] Objective 56: Objective-number correctness (5/5) — verified 6/6
- [x] Objective 57: Estimation data foundation (7/7) — verified 4/4
- [x] Objective 58: Estimation engine and surfacing (10/10) — verified 4/4
- [x] Objective 59: State and merge plumbing (7/7) — verified 5/5
- [x] Objective 60: Edit gate enforces the action (7/7) — verified 5/5
- [x] Objective 61: Store-mode rough edges and observability (9/9) — verified 5/5
- [x] Objective 62: Built-in sweep (11/11) — verified 3/3, UAT approved
- [x] Objective 63: Todo store, hook coexistence and built-in inventory (7/7) — verified 3/3, UAT approved
- [x] Objective 64: Estimate accuracy validation (10/10, incl. one gap-closure cycle) — verified 2/3; EST-08 not met, accepted

</details>

<details>
<summary>✅ v1.6 Hardening & Release — COMPLETED 2026-10-21 (plugin v2.14.0, v3.0.0, v3.1.0)</summary>

- [x] Objective 65: Release v1.5
- [x] Objective 66: Executor token stamp
- [x] Objective 67: Minutes recalibration
- [x] Objective 68: Milestone and objective verbs
- [x] Objective 69: Drafts, health and doctor
- [x] Objective 70: CLI defects and hook shape
- [x] Objective 71: Stack drafter and verify policy
- [x] Objective 72: Rename to AOForge and naming cleanup
- [x] Objective 73: Handoff gaps and result injection
- [x] Objective 74: Operations decisions
- [x] Objective 75: Prospective estimate retest and todo sweep
- [x] Objective 76: Model efficiency and stack-specific content
- [x] Objective 77: Stack packs: contract and extraction
- [x] Objective 78: Remove the rename shims
- [x] Objective 79: Reconcile and release 3.1.0
- [x] Objective 80: Adopt migrates legacy projects
- [x] Objective 81: Haiku eval and model-efficiency measurement
- [x] Objective 82: 3.1.0 follow-ups

Detail: `.aoforge/milestones/v1.6-ROADMAP.md`.

</details>

## v1.7 PR Review (in progress)

Spec: `docs/PROPOSAL-pr-review.md`. Requirements: `.aoforge/REQUIREMENTS.md` (64 IDs). Research: `.aoforge/research/SUMMARY.md`. Live steps (runner registration, App creation, secrets, enabling the workflow on real repos) run only after explicit per-action approval; AOForge never enters a secret value. Model servers use port 8091.

- [ ] **Objective 83: Shared work ledger: aoforge-claude integration** - (Mark, planned 2026-12-10, 12 TRDs) `aof-tools ledger` as a client of the core work ledger: claims, waits, approvals, merge/tag hooks, read views, release orchestration; independent of the PR review objectives below. Detail at the end of this file
- [x] **Objective 84: Review foundations** - guards, the `lib/review/` boundary, CI pack loading, pack contract 2, result schemas, vendored tree-sitter, `review.*` config (no behaviour) (completed 2026-12-22)
- [x] **Objective 85: Model gateway** - the only module that calls a model: role routing, flat-schema output, repair, health, per-host lock, cost accounting (fake-tested) (completed 2026-12-23)
- [x] **Objective 86: GitHub review posting** - one check run and one batched `COMMENT` review per head SHA, fallback, fingerprint de-dup (fake-tested) (completed 2026-12-23)
- [ ] **Objective 87: Diff-only review pipeline and workflow** - `plan`/`judge`/`report`/`run --local`, the reusable workflow, shadow mode, evidence gating, live smoke and precision measurement
- [ ] **Objective 88: Plan-aware review, incremental re-review and escalation** - TRD `must_haves` check, stale-thread resolve, since-last-SHA review, opt-in Claude escalation
- [ ] **Objective 89: Standup and sandbox** - nested-virt/gVisor spike, offline sandboxed builds, pack `standup`, ephemeral runners, provisioning scripts
- [ ] **Objective 90: Impact and test selection** - pack `impact` hook, `verify` in the web and Flutter packs, affected-tests-first, dynamic matrix, PR tests run inside the Objective 89 sandbox
- [ ] **Objective 91: Web and mobile UI review** - Playwright and Maestro replay, Android emulator, iOS Simulator, evidence bundles, advisory exploration
- [ ] **Objective 92: Desktop UI and hardening** - desktop targets, local-agent tool-call suite, loop stop, stuck-check watchdog
- [x] **Objective 93: Machine capacity, heavy-job limiter and agent limit** - (Mark, aoforge-claude#171, planned 2026-12-28, 9 TRDs) hourly light capacity check plus a daily full one, limits derived from readings and per-job usage, the plugin's own limiter on the `~/.cache/heavy-slots` locks, a PreToolUse(Bash) hook that routes heavy commands through it, and a per-session subagent limit; independent of the PR review objectives. Detail at the end of this file (completed 2026-12-28)
- [ ] **Objective 94: Session ownership: tags, cleanup, guards and doctor** - (Mark, aoforge-claude#171, planned 2026-12-28, 8 TRDs) session registry, `aoforge.session` labels from the CLI hook and a per-job Docker proxy, `aof-tools resources` per session, `reclaim`, guards against touching another live session's containers and processes, Docker disk headroom, Ryuk-off warning, doctor checks. Depends on 93. Detail at the end of this file

## Objective Details (v1.7)

### Objective 84: Review foundations
**Goal**: Every guard, contract and schema the review family needs is in place before any behaviour ships, so later objectives never trip a repo test or force a contract change under a published pack.
**Depends on**: Nothing (first objective of v1.7)
**Requirements**: FND-01, FND-02, FND-03, FND-04, FND-05, FND-06, FND-07, FND-08
**Success Criteria** (what must be TRUE):
  1. `aof-tools review plan|run|judge|report` dispatches, appears in `--help`, refuses unknown flags, and `dispatch-completeness`, `flag-spec` and PROBES stay green.
  2. A repo test fails when a module under `lib/review/` requires a hook, a skill, `compat.runtimeHome` or a `~/.claude/aoforge` path; the same test passes for the explicit allowlist of pure planning readers.
  3. With an empty `HOME` and no Claude Code installed, a test loads the web and Flutter packs from a checkout via `AOFORGE_STACKS_DIR` plus `sync-pack.cjs` and resolves a stack.
  4. A contract-2 pack declaring `impact`, `standup` or `ui.*` validates; a contract-1 core refuses it with a clear message; contract-1 packs still load on the new core.
  5. web-tree-sitter 0.27.1 and the grammar WASMs (including the self-built Dart one) load from `bin/vendor/`, a test recomputes the `VENDOR.json` sha256s, no npm dependency was added, and CLAUDE.md is still under the `context-budget` cap.
**TRDs:** 9 plans (3 waves)

TRDs:
- [x] 84-01-review-cli-skeleton-TRD.md — `review plan|run|judge|report` router, help, flag-spec and PROBES (FND-01)
- [x] 84-02-pack-contract-2-TRD.md — pack contract 2 (`impact`, `standup`, `ui.targets|replay|explore`) with old/new core compatibility tests (FND-04)
- [x] 84-03-result-schemas-and-status-rank-TRD.md — impact and standup result schemas, finding evidence/fingerprint, skipped and missing never rank as pass (FND-05)
- [x] 84-04-review-config-TRD.md — validated `review.*` config, endpoints and keys refused, W070 (FND-08)
- [x] 84-05-vendored-tree-sitter-TRD.md — web-tree-sitter 0.27.1 and official grammar WASMs vendored with VENDOR.json, loader (FND-06)
- [x] 84-06-self-built-grammar-and-neutral-paths-TRD.md — self-built Dart grammar WASM; stack-neutrality checks core file paths (FND-06)
- [x] 84-07-review-boundary-guard-TRD.md — `lib/review/` boundary repo test with the pure planning-reader allowlist (FND-02)
- [x] 84-08-ci-pack-loading-TRD.md — checkout packs mirrored through each `sync-pack.cjs`, empty-HOME proof (FND-03)
- [x] 84-09-docs-and-claude-md-budget-TRD.md — CLAUDE.md within its budget, reference docs, FLOOR, CHANGELOG, full suite (FND-07)
**Research flags**: none (mechanical; code already read). Stack-neutrality: grammar filenames and template examples must not name pack-owned stacks in core.

### Objective 85: Model gateway
**Goal**: A reviewer can ask a local model for a schema-valid judgment by role, and every failure mode (host down, malformed output, looping, contention) is explicit, never a silent pass.
**Depends on**: Objective 84 (runs in parallel with Objective 86)
**Requirements**: GW-01, GW-02, GW-03, GW-04, GW-05, GW-06
**Success Criteria** (what must be TRUE):
  1. All model calls go through the gateway behind an injectable transport; `npm test` makes no network connection.
  2. A role (triage, reviewer, refuter, ui-loop, grounding, escalation) resolves to its endpoint from env; a lint test rejects any review schema with nested `anyOf` or nested objects.
  3. Malformed JSON or tool output is repaired by the shim or retried once and then reported; a scripted looping model is stopped by call fingerprinting.
  4. An unreachable host fails its health check and marks that role's work `skipped` with the reason, never pass.
  5. Two concurrent calls to one GPU host serialise under a TTL lock, a multi-model PR does at most two model swaps per host, and the report states per-role wall time and token counts.
**TRDs:** 9 plans (4 waves)
TRDs:
- [x] 85-01-roles-and-transport-TRD.md — (W1) shared fixtures, role routing from env, the fetch transport (no network under node --test), network guard (GW-01)
- [x] 85-02-flat-schemas-TRD.md — (W1) flat-schema lint, response_format/tool helpers, `schemas/model/` refuter verdict, repo lint (GW-02)
- [x] 85-03-repair-shim-and-loop-guard-TRD.md — (W1) JSON and tool-call repair shim, loop fingerprinting with "already applied" (GW-03)
- [x] 85-04-host-lock-and-batching-TRD.md — (W1) per-host TTL lock file outside `.aoforge/`, batch planner bounding model swaps (GW-05)
- [x] 85-05-usage-ledger-TRD.md — (W1) per-role wall time and token ledger, per-host swaps and lock wait, report table (GW-06)
- [x] 85-06-gateway-core-TRD.md — (W2) `lib/model-gateway.cjs`: health before work, skipped roles, calls under the lock, schema-valid ask with one retry (GW-01..GW-06)
- [x] 85-07-tool-loop-session-TRD.md — (W3) tool-loop session: fingerprint stop, plain text never done, post-conditions (GW-03)
- [x] 85-08-batched-runs-and-swap-proof-TRD.md — (W3) `runBatch` per host and model under one lock hold; two-swap, contention and report proof (GW-05, GW-06)
- [x] 85-09-facade-scenarios-and-docs-TRD.md — (W4) `session`/`batch` on the facade, one scenario per success criterion, reference and CHANGELOG, full suite
**Research flags**: none (documented API shapes; fake-tested). The real-host behaviour is measured in Objective 87.

### Objective 86: GitHub review posting
**Goal**: Findings reach the PR as exactly one check run and at most one batched review per head SHA, advisory by default, without duplicates or silent degradation.
**Depends on**: Objective 84 (runs in parallel with Objective 85)
**Requirements**: POST-01, POST-02, POST-03, POST-04, POST-05, POST-06, QUAL-02
**Success Criteria** (what must be TRUE):
  1. `report` creates one "AOForge Review" check run per head SHA with annotations paged in 50s and capped summary/output; a clean PR gets the check run and no review comments.
  2. Findings post as one `event: COMMENT` review that never approves or requests changes; a finding outside the diff hunks lands in the review body and one bad line cannot fail the review.
  3. The check concludes neutral/success by default; `review.required: true` makes high-severity evidenced findings conclude `failure`; skipped or missing targets never conclude `success`.
  4. Posting works with the workflow `GITHUB_TOKEN` and with an App token; when check runs are unavailable the commit status plus sticky comment fallback is visible in the output.
  5. In a three-push fake-GitHub scenario, a re-push does not duplicate an existing finding comment (fingerprint marker, not line number), and a result whose pinned head SHA is no longer the PR head is discarded with a note.
**TRDs:** 6 plans (4 waves)

TRDs:
- [x] 86-01-fingerprint-and-diff-hunks-TRD.md — stable finding fingerprint, hidden markers and the diff-hunk mapper, plus report fixture builders (QUAL-02, POST-02)
- [x] 86-02-review-github-fake-TRD.md — stateful fake GitHub for check runs, reviews, statuses and comments with GitHub's limits and identity knobs (POST-01, POST-04, POST-06)
- [x] 86-03-report-compose-TRD.md — report input schema, conclusion rule, capped check-run, review, fallback and superseded payloads (POST-01, POST-02, POST-03, POST-05, QUAL-02)
- [x] 86-04-gh-review-posting-TRD.md — `lib/gh-review.cjs`: one check run per SHA with 50-annotation paging, COMMENT-only review with 422 fold, App/workflow identity, status and sticky comment (POST-01, POST-02, POST-04, QUAL-02)
- [x] 86-05-report-run-and-scenario-TRD.md — `runReport` with stale-head guard, visible fallback and dedupe; three-push scenario SC1-SC5 (POST-01 to POST-06, QUAL-02)
- [x] 86-06-report-cli-and-docs-TRD.md — `review report --input` wired, help, reference and CHANGELOG (POST-01 to POST-06, QUAL-02)
**Research flags**: none (fake-tested over `gh-client`'s `_setRunGh` seam). GITHUB_TOKEN check runs on EMU are confirmed in Objective 87's smoke.

### Objective 87: Diff-only review pipeline and workflow
**Goal**: A PR in an opted-in repo gets an evidence-gated, diff-only review from local models on self-hosted runners, starting in shadow mode, with the same pipeline runnable locally.
**Depends on**: Objectives 84, 85, 86
**Requirements**: PIPE-01, PIPE-02, PIPE-03, PIPE-04, PIPE-05, PIPE-06, PIPE-07, PIPE-08, QUAL-01, QUAL-05, QUAL-06, QUAL-07, QUAL-08
**Success Criteria** (what must be TRUE):
  1. Opening, pushing to or marking ready a PR (or a write-permission `/aoforge review` comment) runs plan, then matrix, then report on the `aoforge-review` label; drafts show `skipped: draft`; a new push cancels the in-flight run and the check names the head SHA it reviewed.
  2. The workflow checks out its own source via `job.workflow_sha` with a sparse list a repo test rebuilds; repo tests fail on an unpinned `uses:`, a missing `permissions:`, a `pull_request_target`/`workflow_run` trigger or inline `github.event` in `run:`; `gh setup` renders the caller template.
  3. Shadow mode writes the would-be check and review to an artifact without posting, and repos start in shadow mode; `review run --local` prints findings from the same endpoints without posting.
  4. A finding is posted only with evidence (deterministic check, or reviewer and refuter agreement across model families); the rest sit in an advisory lane; ignore globs, the finding cap, a base-branch steering file and large-diff chunking (stating what was not reviewed) are honoured.
  5. Measured on a real 3090: deterministic stages are byte-identical across runs, finding-fingerprint overlap across repeat runs meets the stated threshold, the seeded corpus reports catch rate and false-positive rate against a single-call baseline, and an injection corpus cannot change a verdict or posting behaviour.
**Plans**: TBD
**Research flags**: live smoke spikes first: GITHUB_TOKEN check-run creation on EMU, `job.workflow_sha` checkout of a private repo, empty-matrix and output-size behaviour. Needs owner approval for runner registration, secrets and enabling on a real repo. Extra care: this objective is the largest; split it at planning if the corpus and smoke work separate cleanly.

### Objective 88: Plan-aware review, incremental re-review and escalation
**Goal**: The review knows the plan a PR claims to implement, re-reviews only what changed, cleans up its own stale threads, and can hand shortlisted findings to Claude when the owner opts in.
**Depends on**: Objective 87 (runs in parallel with Objective 89)
**Requirements**: PLAN-01, PLAN-02, QUAL-03, QUAL-04, ESC-01, ESC-02
**Success Criteria** (what must be TRUE):
  1. A PR with a TRD marker in its body reports "plan linked" and checks the diff against the TRD's `must_haves` (mechanical items in code, prose items by the model); a PR without a marker reports "no plan linked"; neither ever concludes `failure`.
  2. The planning read path is shown to work in both local and store mode (spiked first), and the result is advisory only.
  3. A later push that no longer produces a finding resolves or marks outdated that finding's thread; a re-review covers only commits since the last reviewed SHA, and a force-push or unreachable base falls back to a full review and says so.
  4. With escalation enabled for a repo, only shortlisted findings and their bundles are sent to Claude via API, the report lists what went off-box, and the call uses an explicit tool allowlist and never `bypassPermissions`; with it disabled nothing leaves the box.
**Plans**: TBD
**Research flags**: plan-aware depends on a spike of the planning read path in CI (store mode: `.aoforge/` data may not be in the PR checkout); if unresolved, PLAN-01 is the first item deferred.

### Objective 89: Standup and sandbox
**Goal**: PR code builds and runs only inside a per-job sandbox with no LAN or model-endpoint reach, on ephemeral runners provisioned by script.
**Depends on**: Objective 87 (runs in parallel with Objective 88; Objective 90 runs PR tests inside this sandbox)
**Requirements**: SBX-01, SBX-02, SBX-03, SBX-04, SBX-05, SBX-06
**Success Criteria** (what must be TRUE):
  1. A spike records whether `/dev/kvm` is usable in the Hyper-V Linux VM and gVisor build timings on real Go, Flutter and web builds, and picks the sandbox tier (opens the objective).
  2. PR builds run in a per-job sandbox with dependencies fetched first and the build offline; only artifacts leave it.
  3. A canary PR whose build tries LAN egress and a model-endpoint call fails both, while the app still builds and its test report is produced.
  4. A pack `standup` hook brings the app up on ephemeral ports through a readiness chain and tears it down, leaving no job process or sandbox behind.
  5. Runners are ephemeral (JIT, one job each) with a test showing an empty workspace at job start; provisioning is documented and scripted for the Linux VM, Windows host and Mac Studio.
**Plans**: TBD
**Research flags**: SBX-01 spike first (nested virtualization, gVisor on a real Flutter/Gradle build). Needs owner approval for runner provisioning on real hosts.

### Objective 90: Impact and test selection
**Goal**: The review finds a change's blast radius without a model and runs the tests that matter first, so a backend-only PR starts no UI job and test evidence backs findings.
**Depends on**: Objectives 87, 89 (the sandbox)
**Requirements**: IMP-01, IMP-02, IMP-03, IMP-04, IMP-05, IMP-06
**Success Criteria** (what must be TRUE):
  1. A pack `impact` hook returns changed symbols, dependents, affected tests and affected routes/screens that validate against the impact schema; core merges pack results with the tree-sitter name-match fallback.
  2. `stack verify --changed` runs real steps for both the web and Flutter packs.
  3. Affected tests run first, then the full suite (configurable); the PR's tests execute inside the Objective 89 sandbox, never on the bare runner host; results appear in one normalised format; flaky tests are labelled and never retried to green.
  4. `plan` starts UI and platform jobs only for targets the impact result reaches; a backend-only PR yields an empty matrix.
  5. Replaying historical commits, selected tests catch every failure the full suite catches; the tree-sitter fallback loads on the Node versions and OSes of all three runner classes.
**Plans**: TBD
**Research flags**: `Language.load` on Node 22 across all three runner OSes (only Node 24 on macOS arm64 tested); quality of `name-match` dependents. Safety: IMP-03 executes PR code, so it runs only through the Objective 89 sandbox from its first live use.

### Objective 91: Web and mobile UI review
**Goal**: Affected UI is driven on web, Android and iOS, and a UI regression reaches the PR with screenshot evidence, while exploration only suggests.
**Depends on**: Objectives 89, 90
**Requirements**: UI-01, UI-02, UI-03, UI-04, UI-05, UI-06, UI-07
**Success Criteria** (what must be TRUE):
  1. Web targets replay committed Playwright flows for affected routes and gate on ARIA-snapshot diffs, console errors and failed network requests.
  2. Android targets boot a headless emulator under WHPX on `aoforge-win` and iOS targets boot a Simulator on `aoforge-mac`; each installs the sandbox-built artifact and replays Maestro flows.
  3. Each UI target uploads an evidence bundle (base and head screenshots, short video, logs) linked from the check run and reachable for private repos.
  4. A planted UI regression is caught with screenshot evidence on web, Android and iOS, and repeated replays show flake below the stated threshold.
  5. Agent exploration of a changed screen writes a new flow file as an advisory suggestion that never gates the PR; a Flutter review build enables semantics and a pack lint flags interactive widgets without `Semantics(identifier:)`.
**Plans**: TBD
**Research flags**: decide media hosting for private repos (signed R2 URLs) before UI-04; Android emulator under WHPX on the Windows host (AEHD sunset 2026-12-31).

### Objective 92: Desktop UI and hardening
**Goal**: Desktop apps are reviewed on macOS, Windows and Linux, and the local-model harness is proven not to loop, malform calls or leave a check pending.
**Depends on**: Objective 91
**Requirements**: DESK-01, DESK-02, DESK-03, DESK-04, DESK-05
**Success Criteria** (what must be TRUE):
  1. Spikes record LM Studio's token-auth behaviour (401 without key), Tart on macOS 27 TCC pre-grant, and Flutter macOS semantics exposure (opens the objective).
  2. macOS, Windows and Linux targets run in-process `integration_test` flows as the gate; accessibility-driver flows (Mac2/AX in a Tart guest, UIA in an autologon Windows guest, AT-SPI under Xvfb) are advisory.
  3. A recorded flow replays on macOS, Windows and Linux runners.
  4. A fixed tool-call suite shows zero malformed calls over the stated number of runs, and a scripted looping model is stopped within the stated step count.
  5. A review check that stalls past the timeout is marked error by the watchdog rather than left pending.
**Plans**: TBD
**Research flags**: DESK-01 spikes first (LM Studio 401, Tart/macOS 27 TCC, Flutter macOS semantics); UIA interactive-session behaviour on Windows.

## Progress

| Objective | Milestone | Plans | Status | Completed |
|---|---|---|---|---|
| 0–9, 6, 8, 24 (13 objectives) | v1.1 | 53/53 | Complete | 2026-05-06 |
| 10–23 (15 objectives) | v1.2 | 71/71 | Complete | 2026-05-25 |
| 25. Fleet audit fixes | v1.2 | 6/6 | Complete | 2026-07-22 |
| 27–41 (15 objectives) | v1.3 | 107/109 | Complete (27-03, 28-06 deferred) | 2026-09-28 |
| 42–54, 26 (13 objectives + 26 killed) | v1.4 | 158/158 | Complete | 2026-10-05 |
| 55–64 (10 objectives) | v1.5 | 81/81 | Complete (EST-08 not met, accepted) | 2026-10-08 |
| 65. Release v1.5 | v1.6 | 4/4 | Complete | 2026-10-08 |
| 66. Executor token stamp | v1.6 | 4/4 | Complete | 2026-10-08 |
| 67. Minutes recalibration | v1.6 | 9/9 | Complete | 2026-10-08 |
| 68. Milestone and objective verbs | v1.6 | 7/7 | Complete | 2026-10-08 |
| 69. Drafts, health and doctor | v1.6 | 6/6 | Complete | 2026-10-08 |
| 70. CLI defects and hook shape | v1.6 | 3/3 | Complete | 2026-10-08 |
| 71. Stack drafter and verify policy | v1.6 | 5/5 | Complete | 2026-10-08 |
| 72. Install and naming cleanup | v1.6 | 27/27 | Complete | 2026-10-09 |
| 73. Handoff gaps and result injection | v1.6 | 14/14 | Complete | 2026-10-10 |
| 74. Operations decisions | v1.6 | 9/9 | Complete | 2026-10-21 |
| 75. Prospective estimate retest and todo sweep | v1.6 | 5/5 | Complete | 2026-10-10 |
| 76. Model efficiency and stack-specific content | v1.6 | 8/8 | Complete (MEF-06 partial; the start-tier half is objective 82's) | 2026-10-17 |
| 77. Stack packs: contract and extraction | v1.6 | 5/5 | Complete (verified 2026-10-17, 77-VERIFICATION) | 2026-10-16 |
| 78. Remove the rename shims | v1.6 | 12/12 | Complete | 2026-10-17 |
| 79. Reconcile and release 3.1.0 | v1.6 | 10/10 | Complete | 2026-10-21 |
| 80. Adopt migrates legacy projects | v1.6 | 9/9 | Complete | 2026-10-17 |
| 81. Haiku eval and model-efficiency measurement | v1.6 | 19/19 | Complete | 2026-10-17 |
| 82. 3.1.0 follow-ups | v1.6 | 11/11 | Complete | 2026-10-18 |
| 83. Shared work ledger: aoforge-claude integration | v1.7 | 14/29 | In Progress | - |
| 84. Review foundations | v1.7 | 9/9 | Complete | 2026-12-22 |
| 85. Model gateway | v1.7 | 9/9 | Complete | 2026-12-23 |
| 86. GitHub review posting | v1.7 | 6/6 | Complete | 2026-12-23 |
| 87. Diff-only review pipeline and workflow | v1.7 | 0/0 | Not started | - |
| 88. Plan-aware review, incremental re-review and escalation | v1.7 | 0/0 | Not started | - |
| 89. Standup and sandbox | v1.7 | 0/0 | Not started | - |
| 90. Impact and test selection | v1.7 | 0/0 | Not started | - |
| 91. Web and mobile UI review | v1.7 | 0/0 | Not started | - |
| 92. Desktop UI and hardening | v1.7 | 0/0 | Not started | - |
| 93. Machine capacity, heavy-job limiter and agent limit | v1.7 | 9/9 | Complete | 2026-12-28 |
| 94. Session ownership: tags, cleanup, guards and doctor | v1.7 | 0/8 | Planned | - |

### Objective 83: Shared work ledger: aoforge-claude integration

**Goal:** aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge, the `aoforge-ledger` binary, contract 1.1 today), so Claude Code sessions create, claim, update, list and release shared items (task, batch, test-run) through `aof-tools ledger`, which calls core's CLI and never re-implements the contract. The plan covers: a merge hook that records `merged` on the session's items and a tag hook that links release tags, a Stop heartbeat and a SessionStart summary; read views (tui panel, awareness section, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a doctor check that runs the binary's own `setup`. Release orchestration (core `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`, Mark 2026-12-10): slice 1 wraps core 1.1's lane claims with a human operator, the lane heartbeat, `submit|withdraw|bump|pair|hold`, `decide accept|reject|remove|reorder`, `queue` and `footprint`; slice 2 wraps core objective 3's `aoforge-orchestrate` (`status|propose|batch|confirm|check|land|eject|yield`) and `landing-ok`. Revision 2 (2026-12-22, Mark's approved core re-plan R1-R10): the client never holds a token (the binary signs itself in; the person runs `aoforge-ledger setup`); the plugin installs the core release binary; the merge runbook's Stage A, B and C run in a plugin hook; waits and GitHub-verified approvals return on core objective 4.
**Requirements**: WLC-01, WLC-02, WLC-03, WLC-04, WLC-05, WLC-06, WLC-07, WLC-08, WLC-09, WLC-10, WLC-11, WLC-12, WLC-13, WLC-14, WLC-15, WLC-16 (in 83-CONTEXT.md; WLC-11 to WLC-13 added in "Revision 3" and WLC-14 to WLC-16 in "Revision 4", aoforge-claude#175; WLC-05 rewritten in "Revision 2": approvals shown from GitHub, never recorded by a session). `import --harvest` and tag-moves-state stay deferred (todo T2)
**Depends on:** core `aoforge-ledger` contract 1.1 (core objectives 1-2, built); core objective 1's 01-14, 01-15, 01-16 (heartbeat loop, release, `setup`) for 83-11 rows L12-L14, 83-15, 83-04; core objective 4 (04-01 to 04-04) for 83-07, 83-14, 83-17, 83-18; core objective 3 through 03-13 (with 03-24) for 83-12, 83-13; objective 82
**Success Criteria** (what must be TRUE):
  1. `aof-tools ledger new|claim|update|release|list|show|board|import` run `aoforge-ledger … --json` with the session's identity in the child env and render the result, passing exit codes 0-4 through. When two sessions claim the same item against the test ledger (`AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`), exactly one wins and the loser is told the owner.
  2. `aof-tools ledger install` installs the core release binary checked against SHA256SUMS; without the binary, with an incompatible contract, or not signed in, every `ledger` verb fails with a clear install, upgrade or "run `setup` in your own terminal" message, and `doctor` renders the binary's `setup --no-login --json` checks. The client never holds a token. Hooks never fail or block in that case.
  3. A successful `gh pr merge` sets the session's items linked to that PR to `merged`, and a release-tag push links the tag to the session's on-main items it contains, without blocking the tool call. The Stop hook renews the session's claims at most once every 15 minutes. Before a hand `gh pr merge`, the merge preflight denies on a stale base or BEHIND/DIRTY/BLOCKED and otherwise asks, showing Stage B (the ledger's on-main items, the PR's subsystems) and Stage C (verified approvals).
  4. The client never records, gives or passes on an approval: approvals are read from GitHub through core (`approvals`), a relayed yes becomes a `wait` on the approver, and prod without a verified approval is refused with the wait command.
  5. The tui shows a ledger panel, `awareness show` shows a ledger section, check-todos shows "Waiting on people", and SessionStart injects at most 8 lines. All of them still render, labeled degraded, when the ledger is unreachable, and an outage never renders as an empty list.
  6. The `aoforge:ledger` skill and the CLAUDE.md protocol block exist and are routed. The full suite passes.
  7. A lane claim without `--operator` is refused with the exact command to run once the human confirms; output shows core's canonical lane key; a lane held by another session names the holder; the lane heartbeat is the binary's own background loop, stopping with the session; `submit`, `queue` and `footprint` print core's request, queue and footprint (`gates-stale`/`gates-red` explained); a non-orchestrator's `decide` is refused naming the holder; stale items show under "Claimable now" (operator only for lane/train takeovers); overlaps print at claim time; an overdue CI run never reads as passed.
  8. (After core objective 3) `orchestrate status` says whether this session can orchestrate a lane; `orchestrate propose` prints every member and every warning core sent and nothing acts until `orchestrate confirm P-<n>`, which runs with no client timeout; a non-holder or a bot identity is refused; `orchestrate land` without a named human's landing OK is refused with the `landing-ok` command, and nothing is merged.
  9. (Revision 3) A session that stops for its person (AskUserQuestion, a permission dialog, an MCP elicitation, a turn ending on a question, or `aof-tools ledger wait --on me --artifact <url>`) records a wait on them after a 300 s grace without blocking; answering in that session closes it. `aof-tools ledger waiting` / `/aoforge:waiting`, from any session on any machine, lists who waits on you with the item, age and artifacts, and what every live session holds. AOForge asks for a name when a session starts, and SessionStart shows `N sessions waiting for you: /aoforge:waiting`.
  10. (Revision 4) "Waiting for you" is a to-do list with one JSON contract (`aoforge.todo/v1`, snapshot `todo.json`/`todo.md`) that the terminal, Wave and AODex Studio (through the AOCore Node, asks J1-J6) render. Every kind of wait is answered from the session showing it: the answer is taken from what the person typed and reaches the waiting session through its own hooks (an open dialog through PermissionRequest, an idle session through asyncRewake, else its next prompt); approvals only with Touch ID through core's `approve`; no session clicks another's dialog. In Wave the waiting blocks carry badges and names, and the list opens in a Wave block or widget.
**TRDs**: 29 plans (18 waves; 83-05 cut; Revision 3's 83-19 to 83-25, the rewritten 83-17 and Revision 4's 83-26 to 83-30 wait on no core TRD; the rest wait on named core TRDs, see 83-CONTEXT "Revision 2", "Revision 3" and "Revision 4"; the TRD count is waived in OBJECTIVE.md, so verify trd-pre's scope_sanity count check fails by design)

TRDs:
- [x] 83-01-work-ledger-fixtures-TRD.md — (W1) fake `aoforge-ledger` script + hand-built response/payload builders, sandbox env, real-binary e2e gate
- [x] 83-02-client-seam-and-render-TRD.md — (W2) `work-ledger-client.cjs` (two binaries: env variable, install dir, PATH; handshake; identity env, no token; exit codes 0-4; passthrough; snapshot) and `work-ledger-render.cjs`
- [x] 83-03-ledger-cli-slice-1-TRD.md — (W3) `aof-tools ledger new|claim|update|release|list|show|board|import` + help/flag-spec; claim race against the test ledger
- [ ] 83-04-doctor-check-and-cutover-runbook-TRD.md — (W6, waits on core 01-16) doctor check 18-work-ledger via `setup --no-login --json`, report-only; docs/work-ledger-migration.md
- [ ] ~~83-05-prompt-digest-recorder-TRD.md~~ — CUT (replaced by GitHub-verified approvals, R7)
- [x] 83-06-read-views-tui-awareness-check-todos-TRD.md — (W4) tui Ledger panel, awareness Work ledger section, honest degraded states
- [x] 83-07-waits-TRD.md — (W6, waits on core 04-01, 04-02) `wait`, `resolve`, `list --on`, wait rendering
- [x] 83-08-merge-and-tag-hooks-TRD.md — (W4) PostToolUse(Bash) merge trigger (`merged`) and tag trigger (tag link), never blocking
- [x] 83-09-stop-and-session-start-hooks-TRD.md — (W5) Stop heartbeat (15-minute throttle), SessionStart ≤ 8-line summary
- [ ] 83-10-skill-protocol-routing-docs-TRD.md — (W7) `/aoforge:ledger` skill (slice 1), CLAUDE.md protocol block (template v5), route-intent, help, docs, full suite
- [x] 83-11-lane-claims-and-queue-requests-TRD.md — (W4; rows L12-L14 wait on core 01-14) lane claims with operator, the binary's heartbeat in passthrough, `submit|withdraw|bump|pair|hold`, `decide accept|reject|remove|reorder`, `queue`, `footprint`
- [ ] 83-12-orchestrate-propose-and-prod-refusal-TRD.md — (W8, waits on core objective 3) `aof-tools ledger orchestrate status|propose|batch|confirm|check|land|eject|yield` over `aoforge-orchestrate`, `landing-ok`, the 1.2 refusals
- [ ] 83-13-slice-2-skill-and-docs-TRD.md — (W18, waits on core objective 3) skill lines and docs for the orchestrator
- [ ] 83-14-approvals-and-stage-c-TRD.md — (W7, waits on core 04-03, 04-04) `approvals`, the prod gate's refusals, Stage C in the merge preflight
- [x] 83-15-install-release-binaries-TRD.md — (W5, waits on core 01-15) `aof-tools ledger install [--orchestrator]` (release + SHA256SUMS) and `whoami`
- [x] 83-16-merge-preflight-hook-TRD.md — (W3) merge preflight: runbook Stage A (deny/ask) and Stage B before `gh pr merge`, replacing `merge-preflight.sh`
- [ ] 83-17-check-todos-waiting-on-people-TRD.md — (W11, rewritten in Revision 3) check-todos "Waiting on people" lane on the digest's model
- [ ] 83-18-slice-3-skill-and-docs-TRD.md — (W17, after 83-25; waits on core objective 4) skill, protocol lines 4 and 7 (template v6) and docs for waits and approvals
- [x] 83-19-session-names-TRD.md — (W6) readable session names (title, provisional derived `<repo>-<leaf>-<hex2>`), AOForge asks for a name at start, Wave and Node ids in the name file, the session's person, hook payload fixtures
- [x] 83-20-attention-waits-core-TRD.md — (W7) waits on you core: classify hook payloads, stable dialog keys, ops journal, 300 s grace, detached worker, artifacts
- [x] 83-21-explicit-waits-and-name-verb-TRD.md — (W9) `ledger wait --on me --kind --artifact`, explicit-wait bookkeeping, `ledger name`
- [x] 83-22-attention-hook-wiring-TRD.md — (W10) the attention hook: hooks.json entries, reminders, rename refresh, the chosen name as the session title, no permission waits for Node-run sessions
- [ ] 83-23-waiting-digest-TRD.md — (W10) the digest model and `aof-tools ledger waiting [open]` (the by-session view)
- [ ] 83-24-waiting-skill-and-session-start-line-TRD.md — (W15) `/aoforge:waiting` skill (answers by AskUserQuestion, Touch ID approvals, Wave view and jump); SessionStart count and protocol lines
- [ ] 83-25-waiting-routing-and-docs-TRD.md — (W16) routing, help, `docs/waiting-on-you.md`, `docs/todo-contract.md` (the Studio and Node contract), references, CLAUDE.md, CHANGELOG
- [ ] 83-26-todo-contract-TRD.md — (W11) the `aoforge.todo/v1` schema, the numbered to-do text and markdown, `waiting --json`, the snapshot files, the worker's refresh
- [ ] 83-27-answers-and-typed-evidence-TRD.md — (W12) typed evidence journal and capture, the answer inbox, `waiting answer <n>`, `waiting approved`
- [ ] 83-28-answer-wait-dialogs-TRD.md — (W13) spike on Claude Code 2.1.358, then `answer-wait.sh` (PermissionRequest): answers reach an open permission dialog or AskUserQuestion
- [ ] 83-29-answer-rewake-idle-TRD.md — (W14) `answer-rewake.sh` (Stop, asyncRewake), the next-prompt pickup, `ledger answers`
- [ ] 83-30-wave-surface-TRD.md — (W13) Wave: badges on waiting blocks, block titles, `waiting --view`, `--watch`, `jump`, the `aoforge-waiting` widget

### Objective 93: Machine capacity, heavy-job limiter and agent limit

**Goal:** AOForge takes over `~/.local/bin/heavy`'s job and enforces it in every session automatically. An hourly light capacity check (memory, swap, pressure, CPU, load, `docker ps`, a cheap Docker free-disk estimate; well under 1 s) and a daily full one (`docker system df`, worktree sizes) keep a history and set the current limits: heavy and light slots, the memory a job needs to be admitted, and subagents per session (more when idle, one when busy). A PreToolUse(Bash) hook classifies heavy commands and rewrites them with `updatedInput` to run through the plugin's limiter, which shares the `~/.cache/heavy-slots` locks with the old script, takes a ~20 ms memory reading at start, says why it waits, never waits forever, shows who holds and who waits, and records each job's peak RSS and duration. A PreToolUse(Agent) hook refuses a subagent above the session's limit. Mark, aoforge-claude#171, plan approved 2026-12-28.
**Requirements**: RES-01, RES-02, RES-03, RES-04, RES-05, RES-06, RES-07, RES-08, RES-09
**Depends on:** nothing (independent of the PR review objectives); objective 94 depends on this one
**Success Criteria**: in `93-machine-capacity-limiter-and-agent-limit/OBJECTIVE.md`
**TRDs**: 9 plans (6 waves; every TRD `type: tdd` against PATH shims, with wrong-session isolation cases)

TRDs:
- [x] 93-01-resource-fixtures-TRD.md — (W1) PATH shims for sysctl, vm_stat, docker, ps, du, launchctl; builders for readings, jobs, hook payloads and a fake home with slot dirs
- [x] 93-02-probe-readings-TRD.md — (W2) `lib/resources/paths.cjs` + `probe.cjs`: light, full, memory and process-tree readings (darwin, linux)
- [x] 93-03-heavy-command-classifier-TRD.md — (W2) `classify-command.cjs` on shell-words: heavy/light kinds, insertion offsets, already-limited, no-rewrite reasons
- [x] 93-04-capacity-limits-and-history-TRD.md — (W3) `capacity.cjs`, `history.cjs`, overrides, `aof-tools resources check|limits`
- [x] 93-05-slots-and-job-runner-TRD.md — (W4) heavy-compatible `slots.cjs` with a FIFO queue, `runner.cjs`, `bin/aof-slot.cjs`
- [x] 93-06-agent-limit-TRD.md — (W4) `agents.cjs`, `track-agents.js`, `gate-agents.js` (PreToolUse Agent)
- [x] 93-07-limiter-hook-TRD.md — (W5) `limit-heavy.js` via `pre-bash.js`, `updatedInput` merge and hook-runner model
- [x] 93-08-slots-view-and-schedule-TRD.md — (W5) `resources slots`, `resources schedule install|uninstall|status`, lazy refresh
- [x] 93-09-doctor-and-docs-TRD.md — (W6) doctor checks `40-resource-capacity` and `41-heavy-limiter`, `docs/RESOURCES.md`, CLAUDE.md, references, CHANGELOG, full suite

### Objective 94: Session ownership: tags, cleanup, guards and doctor

**Goal:** Every container, volume, network and background process a session starts is traceable to that session, so cleanup removes only your own leftovers and the orphans of ended sessions. A session registry records each session's Claude Code process and liveness; the Bash hook labels `docker run|create` and `docker volume|network create` with `aoforge.session=<id>`; a per-job Docker API proxy run by the limiter labels what test code creates (dockertest, testcontainers, compose); processes are traced by the `CLAUDE_CODE_SESSION_ID` Claude Code sets. `aof-tools resources` shows per session containers, volumes, processes, worktrees, disk and slots; `resources reclaim` previews, then removes only yours and orphans. A hook refuses `docker rm|stop|kill` and `kill|pkill|killall` aimed at another live session, checks Docker disk headroom before container work and warns when Ryuk is off; doctor checks cover all of it. Mark, aoforge-claude#171, plan steps 4-6.
**Requirements**: RES-10, RES-11, RES-12, RES-13, RES-14, RES-15, RES-16, RES-17
**Depends on:** Objective 93
**Success Criteria**: in `94-session-ownership-tags-cleanup-and-guards/OBJECTIVE.md`
**TRDs**: 8 plans (6 waves; every TRD `type: tdd` against a fake Docker Engine socket and PATH shims, with wrong-session isolation cases)

TRDs:
- [ ] 94-01-ownership-fixtures-TRD.md — (W1) fake Docker Engine on a unix socket, `ps -E` and docker CLI shim scenarios, session builders
- [ ] 94-02-session-registry-TRD.md — (W2) `sessions.cjs` registry and liveness, `register-session.js` (SessionStart + SessionEnd)
- [ ] 94-03-docker-label-proxy-TRD.md — (W2) `docker-proxy.cjs`: label injection on create, raw pipe after hijack, upstream discovery
- [ ] 94-04-tagging-wiring-TRD.md — (W3) runner proxies container-creating jobs; hook adds CLI labels and records worktrees
- [ ] 94-05-session-inventory-view-TRD.md — (W4) `inventory.cjs`, `aof-tools resources show` per session
- [ ] 94-06-reclaim-TRD.md — (W5) `reclaim.cjs`, `aof-tools resources reclaim [--apply]`
- [ ] 94-07-ownership-guards-TRD.md — (W5) `guard-ownership.js`: other-live-session refusals, Docker disk headroom, Ryuk-off warning
- [ ] 94-08-doctor-and-docs-TRD.md — (W6) doctor checks 42-44, `docs/RESOURCES.md` ownership sections, CLAUDE.md, CHANGELOG, full suite

### Objective 95: Resource stalemates and soak fixes

**Goal:** A heavy-job stalemate on a shared machine is visible and resolved in minutes, not hours: a stuck slot holder is detected and named with its session, waiters see limit changes and freed slots at once, old-script and new-limiter callers share one limit, the memory rule stops pinning the machine to one slot on sticky swap, and small jobs no longer wait in the heavy queue (issue aoforge-claude#177, Mark 2026-12-29).
**Requirements**: RES-20, RES-21, RES-22, RES-23, RES-24, RES-25, RES-26, RES-27
**Depends on:** Objective 93
**Success criteria:**
1. A holder whose process tree gains no CPU and writes no output for 15 min (configurable) shows as stuck in `resources slots` and in every waiter message, with its session and worktree; AOForge never kills another session's process.
2. A waiting caller re-reads the limit and the holders on every poll: a `limits --set` or a freed slot takes effect on the next poll.
3. `~/.local/bin/heavy` callers and `aof-slot` callers obey one limit (repo-owned script and install step; the live file is not edited by the build).
4. The heavy-slot memory rule uses pressure level and swap growth, not swap fullness.
5. Single-file and `-run`-scoped test commands are not heavy; `heavy --light` is honored; a command after a heredoc is routed.
6. The agents-per-session limit has a refusal test.
**TRDs**: 9 plans (9 waves, linear: one executor at a time; every feature TRD `type: tdd` on fake ps/vm_stat/lsof, process trees and slot files, with wrong-session isolation cases)

TRDs:
- [x] 95-01-stuck-holder-model-TRD.md — (W1) `stuck.cjs`: tree CPU, output idle, session attribution, progress store; fixtures
- [x] 95-02-stuck-marks-and-owner-notice-TRD.md — (W2) runner heartbeat and owner notice; STUCK marks in waiter lines and `resources slots`
- [x] 95-03-waiters-reread-limits-TRD.md — (W3) waiters re-read limits, override and holders every poll
- [x] 95-04-one-count-and-heavy-shim-TRD.md — (W4) every live holder counts; repo-owned `bin/heavy` shim; `aof-slot --status`
- [x] 95-05-install-heavy-TRD.md — (W5) `resources install-heavy [--apply|--restore]` with backup; doctor check 41
- [x] 95-06-memory-rule-TRD.md — (W6) swap-out counters; pressure plus swap growth over a window
- [x] 95-07-small-jobs-TRD.md — (W7) narrow runs light, `heavy --light` lane named, heredoc routing, labels
- [x] 95-08-agents-cap-refusal-TRD.md — (W8) agents-per-session refusal at the cap, end to end
- [x] 95-09-docs-TRD.md — (W9) `docs/RESOURCES.md`, CLAUDE.md, references, CHANGELOG, full suite

### Objective 96: Limits derived from the machine

**Goal:** Every resource limit comes from what this machine has and what jobs and agents measurably cost, never a fixed number: no built-in heavy cap, light slots from the remaining budget, one machine-wide agent budget shared across sessions in place of the per-session busy/normal/idle table, a measured per-agent cost, and an inline reading instead of fixed fallback limits (issue aoforge-claude#183, Mark 2026-12-29: "We shouldn't block to an arbitrary limit, we should accommodate the resources available on the machine").
**Requirements**: RES-30, RES-31, RES-32, RES-33, RES-34, RES-35, RES-36, RES-37
**Depends on:** Objective 95
**Success criteria:**
1. With no `max_heavy_slots` configured, heavy slots are the memory budget divided by the measured heavy-job footprint, bounded only by the CPU count; a configured cap is honored as an opt-in ceiling.
2. Light slots are worked out from the budget left after the heavy slots and the light-job footprint, bounded by the CPU count, at least 1.
3. Subagents are admitted against one machine-wide budget (free budget after running jobs divided by the measured per-agent cost), shared across every session, with at least 1 per session; the busy/normal/idle state is a label only.
4. The per-agent cost is learned from the session's process memory around agent starts and stops, with a stated default until it has samples.
5. With no capacity check, or one over 24 hours old, the limits come from a light reading taken on the spot (about 0.3 s), not from fixed numbers.
6. `resources limits` explains each limit as arithmetic on the readings, and the docs, CHANGELOG and CLAUDE.md describe the new rule.
**TRDs**: 6 plans (6 waves, linear: one executor at a time; every TRD `type: tdd` on fake readings, ps trees, registries and samples, with wrong-session isolation cases)

TRDs:
- [x] 96-01-machine-slots-TRD.md — (W1) heavy bounded by cpus, `max_heavy_slots` an opt-in ceiling; light from the budget left
- [x] 96-02-agent-cost-samples-TRD.md — (W2) per-agent cost from Claude-tree RSS samples at agent start/stop; `agents` history
- [x] 96-03-machine-agent-admission-TRD.md — (W3) the gate admits against the machine total across every session's registry
- [x] 96-04-machine-agent-budget-TRD.md — (W4) the check derives `agents_total` and the share; state a label; agents E2E
- [x] 96-05-inline-reading-TRD.md — (W5) a light reading on the spot instead of fixed fallback limits
- [x] 96-06-explanations-and-docs-TRD.md — (W6) `resources limits` arithmetic; docs, site guide, help, CHANGELOG, CLAUDE.md

### Objective 97: Cross-project links and program status

**Goal:** An objective can name what it needs in another project, and AOForge checks those links and shows what is ready, blocked or unknown across a program of projects; the silent failures that lose or hide work in a second repository are fixed first.
**Requirements**: PRG-01, PRG-02, PRG-03, PRG-04, PRG-05, PRG-06, PRG-07
**Depends on:** Objective 96
**TRDs**: 6 plans (3 waves and one gap closure; tests first for every library and CLI task, on throwaway repositories, a fake GitHub and fixture texts)

TRDs:
- [x] 97-01-commit-ownership-and-paths-TRD.md — (W1) `commit` refuses files of another checkout; the verify verbs resolve absolute paths
- [x] 97-02-project-registry-and-siblings-TRD.md — (W1) `projects add|list|remove`; sibling scanning uses the registry, then configured paths
- [x] 97-03-link-and-table-parsers-TRD.md — (W1) references, `needs:`, "Depends on" text, the program file and the step table as data
- [x] 97-04-graph-remote-reader-and-program-cli-TRD.md — (W2) the link graph, the read-only GitHub reader, `program check` and `program status`
- [x] 97-05-docs-suite-and-live-run-TRD.md — (W3) guide, reference, CLAUDE.md, CHANGELOG, full suite, recorded live run
- [x] 97-06-near-miss-needs-and-second-label-TRD.md — (W1, gap closure) a near miss of `needs:` and a second "Depends on" label are reported, never ready

### Objective 98: Agent backpressure

**Goal:** A new subagent is admitted while the machine keeps up with the work already running, and refused with a stated reason when work is piling up, instead of dividing free memory by a per-agent cost. A subagent runs inside its session's Claude process and adds a few MB (measured 12-30: 2.5 MB); its real load is the jobs it runs, which the heavy and light slots govern (issue aoforge-claude#187, Mark 2026-12-30: backpressure).
**Requirements**: RES-40, RES-41, RES-42, RES-43, RES-44, RES-45, RES-46
**Depends on:** Objective 96
**Success criteria:**
1. The agent gate admits a new subagent when every backpressure signal is clear: no backlog in the heavy queue (waiters not above the heavy slots), memory pressure not critical, no swap being written out over the window, and the 1-minute load under the core count. It refuses with the signal that failed and its numbers when one is not.
2. Every session can always run at least 1 subagent, and a configured or override ceiling (`agents_total`, `max_agents_per_session`) still caps it.
3. The admission uses the freshest readings: the queue and the slot holders read live at the gate, memory and load from a light reading no older than the gate's freshness window (taken on the spot when older).
4. Per-agent memory samples stay recorded as information only; no limit divides by them. `agents_total` in capacity.json reports what the backpressure rule would admit now, with its reasons, and the schema only gains fields.
5. `resources limits` and the gate's refusal explain the signals in plain words, and the docs, CHANGELOG and CLAUDE.md describe the rule.
**TRDs**: 4 plans (4 waves, linear: one executor at a time; every TRD `type: tdd` on fake readings, queue and slot states, registries and a fake exec, with wrong-session isolation cases)

TRDs:
- [x] 98-01-backpressure-signals-TRD.md — (W1) the four signals (pure), the pulse reading, the live queue and holders
- [x] 98-02-gate-admits-by-backpressure-TRD.md — (W2) the gate admits by backpressure: floor, ceilings, burst cap, freshness, lock, refusal; agents E2E
- [x] 98-03-capacity-reports-backpressure-TRD.md — (W3) `agents_total = running + room` in the check; the per-agent division removed
- [x] 98-04-explanations-and-docs-TRD.md — (W4) `resources limits` and doctor 40 explain the signals; docs, site, help, CHANGELOG, CLAUDE.md

### Objective 99: Overlap check and work bundles

**Goal:** AOForge finds work that overlaps before it conflicts, across claimed GitHub issues, open PRs and pushed branches, local worktrees and planned objectives, and finds opportunities in the planned work itself (plans that touch the same subsystems, duplicate or near-duplicate tasks, plans that should be sequenced or merged), and proposes bundles (one owner, one PR or one ledger batch) that Mark approves; it runs daily into the digest, on claim and submit, before planning, and on demand (issue aoforge-claude#193, Mark 2026-12-30).
**Requirements**: OVL-01, OVL-02, OVL-03, OVL-04, OVL-05
**Depends on:** Objective 98
**Success criteria:**
1. One footprint model (the core ledger's subsystem map rules) is computed for every source: claimed issues (claim comment or assignee, matched through linked PRs, branch names, labels and titles, with its confidence stated), open and draft PRs and pushed branches (real diffs), local worktrees (read only: status and diff, never a write), and TRD `files_modified` from every repo's .aoforge.
2. Overlaps are scored by what they share (files, subsystems, barriers such as migrations) and by source confidence. Planned work gets its own opportunity pass: plans in any repo that touch the same subsystems, duplicate or near-duplicate tasks (by title, requirement and files), and plans that should be merged, sequenced, or given one owner; these are shown as streamline opportunities with the saving stated, apart from conflicts in active work.
3. Each overlap comes with a proposed bundle (who owns it, which PR or ledger batch) and nothing is created until Mark approves; on approval the ledger batch is created (when a ledger is set up) and the sessions involved are told.
4. It runs as `aof-tools overlap` and a skill a session invokes now and then, before planning (plan-objective checks the new TRDs), on claim and submit, and in a daily sweep that lands in the waiting-on-Mark digest.
5. With no ledger set up it still reports from GitHub and local reads; every GitHub and git read is bounded in time and cost, and tests never read real repos or the network.
**TRDs**: 10 plans (10 waves in a straight line; tests first for every task, on temp repos and worktrees, recorded-shape GitHub cassettes and fake TRD trees)

TRDs:
- [x] 99-01-footprint-model-TRD.md — (W1) the core ledger's map rules ported (globs, default map, footprint.yml, compare); core's `footprint` when installed
- [x] 99-02-local-worktrees-and-branches-TRD.md — (W2) every known repo's worktrees and pushed branches, read only and bounded; owners from session name files
- [x] 99-03-github-claims-and-prs-TRD.md — (W3) claimed issues (comment, Owner line, assignee) and open/draft PRs with files, one GraphQL request per repo
- [x] 99-04-planned-work-and-streamline-TRD.md — (W4) planned TRDs across repos and the streamline pass (duplicate, merge, sequence, one owner, with savings)
- [x] 99-05-units-scoring-and-bundles-TRD.md — (W5) units of work, claim matching with confidence, scoring, conflicts apart from opportunities, bundle proposals
- [x] 99-06-overlap-command-and-report-TRD.md — (W6) `aof-tools overlap` (report, --for, --plan, show) and its wiring
- [x] 99-07-approve-and-inbox-TRD.md — (W7) `overlap approve <id> --yes`: the harness-neutral inbox (`overlap inbox`, docs/OVERLAP-INBOX.md), then the ledger item and at most 6 comments
- [x] 99-08-inbox-hook-and-claim-submit-check-TRD.md — (W8) the Claude Code inbox hook (SessionStart, UserPromptSubmit) and the check on claim and submit
- [x] 99-09-daily-sweep-and-digest-TRD.md — (W9) the daily sweep into the waiting-on-Mark digest and its LaunchAgent
- [x] 99-10-skill-plan-check-and-docs-TRD.md — (W10) /aoforge:overlap, plan-objective step 13.4, build, docs, full suite, read-only live run

### Objective 100: Heavy jobs follow live load

**Goal:** A heavy job gets a slot only while the machine keeps up, judged live at the moment it asks (load, swap being written out, memory pressure, the waiting queue) and not by an hourly memory number; large "light" jobs and the containers jobs start are counted; and sessions get an early warning before the machine locks up (issue aoforge-claude#195, the 2026-12-30 lock-up, Mark: "asap").
**Depends on:** Objective 98
**Success criteria:**
1. A heavy slot is granted only when the 98 backpressure signals are clear (load1 under the core count, swap not being written out, memory pressure not critical) on top of the memory budget, read live at admission: the reading if at most 120 s old, otherwise a pulse; a waiting job re-checks on every poll, so slots shrink within seconds of a spike and grow back when it passes. Heavy admission also waits while free swap is under `resources.swap_free_floor_gib` (3 GiB) and swap is being written out (Mark 12-30; ignored with no swap configured).
2. A job whose label has a measured size above the light budget runs in the heavy lane, whatever its command shape, with the reason in `resources slots`.
3. Containers a job starts (docker run, compose, testcontainers) are charged to that job's slot while they run, and the capacity reading counts running containers correctly.
4. When the signals stay bad (for example load over 2x cores or swap-out above the rule for a few minutes), every session gets one early-warning notice naming the top jobs, through the harness-neutral notice path, and `resources` shows it.
5. Nothing an operator already set is loosened: overrides, ceilings and the `heavy` shim keep working, and the docs, CHANGELOG and CLAUDE.md describe the rule.
6. Hung helper processes (old `git fsmonitor--daemon run`, self-matching and dead wait loops, stale shell loops, large idle same-shape groups, orphaned Dart/Flutter tools) are counted per owning session on each check and shown in `resources`, doctor and the early warning; each session's own hook stops its own (autoheal own), the hourly check stops orphans, a stalled session is reported, and AOForge never stops a process with another live session up its chain (Mark 12-30).
7. A heavy job marked high (by `AOFORGE_HEAVY_PRIORITY=high` or a configured priority path) takes the next heavy slot ahead of normal waiters without preempting anything, with a 30-minute starvation guard; heavy admission also holds while swap used is over 10 GiB or free memory is under 20%, the number in the reason (Mark 12-30).
**TRDs**: 7 plans (7 waves, linear: one executor at a time; every TRD `type: tdd` on fake readings, queue and slot states, docker output and a fake clock, with wrong-session isolation cases; CI runs the full suite)

TRDs:
- [x] 100-01-live-heavy-admission-TRD.md — (W1) heavy admission by four live job signals (free-swap floor included) every poll, the floor, the reason
- [x] 100-02-large-light-jobs-run-heavy-TRD.md — (W2) job_mem by asked lane, the light budget, `light_to_heavy`; the runner moves listed light jobs; `resources slots`
- [x] 100-03-containers-charged-TRD.md — (W3) a job's containers sampled with the docker CLI and charged to it; docker found under launchd
- [x] 100-04-early-warning-TRD.md — (W4) episodes, the notice file, observers in the runner; `resources` and `resources limits`
- [x] 100-05-hooks-compat-and-docs-TRD.md — (W5) the limiter's note and UserPromptSubmit deliver once per session; shim E2E; docs, CHANGELOG, CLAUDE.md
- [x] 100-06-hung-helpers-caught-TRD.md — (W6) hung helper processes caught and healed per session; `resources`, doctor, the notices; `reap --mine`
- [x] 100-07-priority-lane-and-memory-holds-TRD.md — (W7) a priority lane for heavy waiters (env or path, starvation guard, claim lock) and two memory holds (swap used, free memory)
