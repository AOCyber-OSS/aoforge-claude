# Requirements: v1.7 PR Review

**Defined:** 2026-10-21
**Coverage:** 0/64 complete

Scope: a PR in an AOForge-managed repo triggers a review on self-hosted GitHub Actions runners that finds the change's blast radius without a model, runs affected tests, stands the app up in a sandbox, drives affected UI, judges with local models, and posts one advisory check run plus one batched review whose every finding carries evidence. Spec: `docs/PROPOSAL-pr-review.md`. Research: `.aoforge/research/SUMMARY.md` (and STACK, FEATURES, ARCHITECTURE, PITFALLS). Owner decisions (2026-10-21): self-hosted runners; local models first; code in AOForge core + packs; pack contract bumped to 2; non-secret config in `.aoforge/config.json` `review.*`. Live steps (runner registration, App creation, secrets, enabling the workflow on real repos) run only after explicit per-action approval; AOForge never enters a secret value. Model servers use port 8091.

## v1.7 Requirements

### Foundations (FND)

- [x] **FND-01**: `aof-tools review <plan|run|judge|report>` dispatches and passes `help.cjs` COMMANDS, `flag-spec`/flag-guard PROBES and `dispatch-completeness`; unknown flags are refused.
- [x] **FND-02**: A repo test fails if any module under `lib/review/` requires hooks, skills, `compat.runtimeHome` or builds a `~/.claude/aoforge` path; only the CLI framework, `gh-client`, the stack layer, `json-schema-lite`, Node built-ins and an explicit allowlist of pure planning readers are permitted.
- [x] **FND-03**: The review path runs with an empty `HOME` and no Claude Code installed: packs load from a checkout via `AOFORGE_STACKS_DIR` plus each pack's `sync-pack.cjs`, proven by a test.
- [x] **FND-04**: The pack contract is version 2 (`CONTRACT_VERSIONS=[1,2]`); `stack-pack.schema.json` accepts `impact`, `standup` and `ui.targets|replay|explore`; a contract-1 core refuses a contract-2 pack with a clear message, and contract-1 packs keep loading on the new core (old/new compat tests).
- [x] **FND-05**: Result schemas exist for `impact` and `standup`; findings may carry `evidence` and `fingerprint`; `skipped` and `missing` are modelled so they can never rank as pass.
- [x] **FND-06**: web-tree-sitter 0.27.1 and official grammar WASMs (plus a self-built Dart WASM) are vendored under `bin/vendor/` with provenance and sha256 in `VENDOR.json`; a repo test recomputes the hashes; no npm dependency is added; filenames pass `stack-neutrality`.
- [x] **FND-07**: CLAUDE.md stays under the `context-budget` cap after the `review` family is documented (detail lives in `docs/AOF-TOOLS-REFERENCE.md`).
- [x] **FND-08**: `review.*` keys in `.aoforge/config.json` (enabled, required, ignore globs, finding cap, model roles, targets, escalation) are validated; endpoints and keys come only from runner env or Actions secrets.

### Model gateway (GW)

- [x] **GW-01**: The gateway is the only module that calls a model; it routes by role (triage, reviewer, refuter, ui-loop, grounding, escalation) to OpenAI-compatible endpoints from env, behind an injectable transport, and `npm test` never touches a network.
- [x] **GW-02**: Requests use `response_format` `json_schema` with flat schemas; a lint test rejects nested `anyOf`/objects in any review schema; responses are validated with `json-schema-lite`.
- [x] **GW-03**: Malformed tool or JSON output is repaired by a shim or retried once, then reported; repeated identical calls are fingerprinted and stopped.
- [x] **GW-04**: A health check (`GET /v1/models`) runs before work; an unreachable host marks its role's work `skipped` with the reason, never pass.
- [x] **GW-05**: A per-host lock with a TTL serialises calls to one GPU host, and calls are batched by model so a PR causes at most two model swaps per host.
- [x] **GW-06**: Each report states per-role wall time and token counts.

### GitHub posting (POST)

- [x] **POST-01**: `report` posts exactly one "AOForge Review" check run per head SHA, with annotations paged in 50s and summary/output sizes capped.
- [x] **POST-02**: `report` posts at most one batched review per run with `event: COMMENT`; it never approves or requests changes; findings outside diff hunks go in the review body so one bad line cannot fail the review.
- [x] **POST-03**: The check is advisory (neutral/success) by default; `review.required: true` makes high-severity evidenced findings conclude `failure`; skipped or missing targets never conclude `success`.
- [x] **POST-04**: Posting works with the workflow `GITHUB_TOKEN` (`checks: write`, `pull-requests: write`); an App token is used when configured; when check runs are unavailable the fallback (commit status plus sticky comment) is visible, never silent.
- [x] **POST-05**: A clean PR gets a check run and no review comments.
- [x] **POST-06**: Before posting, `report` confirms the pinned head SHA is still the PR head; stale results are discarded with a note.

### Pipeline and workflow (PIPE)

- [ ] **PIPE-01**: A reusable `aoforge-review.yml` plus a stack-neutral caller template run on `pull_request` (opened, synchronize, ready_for_review) and on `/aoforge review` comments from users with write permission; drafts show `skipped: draft`.
- [ ] **PIPE-02**: `plan` emits `plan.json` and a matrix of targets with runner labels (`aoforge-review`, `aoforge-win`, `aoforge-mac`); matrix jobs are skipped when the matrix is empty; `report` always runs and treats cancelled or failed jobs as error.
- [ ] **PIPE-03**: A new push cancels the in-flight run for the same PR (concurrency group) and the check names the head SHA it reviewed.
- [ ] **PIPE-04**: The workflow checks out its own AOForge source via `job.workflow_repository`/`job.workflow_sha`, with a sparse list covering bin, schemas, references, stack-profiles, templates and the packs; a repo test rebuilds the list.
- [ ] **PIPE-05**: Every `uses:` is pinned to a 40-hex SHA, every job declares `permissions:`, no `pull_request_target`/`workflow_run` trigger and no inline `github.event` in `run:` — enforced by repo tests.
- [ ] **PIPE-06**: `review run --local` runs the same pipeline on a working tree against the same endpoints and prints findings without posting; `/aoforge:review` wraps it.
- [ ] **PIPE-07**: `gh setup` renders the caller template and the pin logic covers both workflows.
- [ ] **PIPE-08**: Shadow mode runs the full pipeline and writes the would-be check and review to an artifact without posting; repos start in shadow mode.

### Review quality (QUAL)

- [ ] **QUAL-01**: A finding is posted only with evidence: a failing test, a failing replayed flow, a deterministic check, or agreement between reviewer and refuter from different model families; otherwise it is dropped or shown in an advisory lane that never changes the conclusion.
- [x] **QUAL-02**: Each finding has a stable fingerprint (file, symbol or hunk anchor, rule class, normalised claim — not line number) carried as a hidden marker; a re-push does not duplicate an existing comment.
- [ ] **QUAL-03**: Threads whose finding is absent on a later push are resolved (or marked outdated) by the tool.
- [ ] **QUAL-04**: Re-review covers only commits since the last reviewed SHA; on force-push or an unreachable base it falls back to a full review and says so.
- [ ] **QUAL-05**: Ignore globs, a per-PR finding cap and a repo steering file read from the base branch are honoured; large diffs are chunked and the review states what was not reviewed.
- [ ] **QUAL-06**: Judgments are cached by hunk hash, model fingerprint and prompt version; across repeated runs of the same PR the finding-fingerprint overlap meets a stated threshold, and deterministic stages (plan, bundles, report formatting) are byte-identical.
- [ ] **QUAL-07**: Precision is measured on a seeded corpus of planted defects with a stated catch rate and false-positive ceiling, compared against a single-call diff-only baseline.
- [ ] **QUAL-08**: PR text, code comments and commit messages are treated as data; an injection corpus in tests shows they cannot change verdicts or posting behaviour.

### Plan-aware review (PLAN)

- [ ] **PLAN-01**: When a PR links to an objective/TRD (PR-body marker), the review reports "plan linked" and checks the diff against the TRD's `must_haves`: mechanical items (file, symbol, test exists) in code, prose items by the model; with no link it says "no plan linked".
- [ ] **PLAN-02**: Plan-aware results are advisory and never conclude `failure`; the planning read path works in local and store mode (spiked first).

### Escalation (ESC)

- [ ] **ESC-01**: With escalation enabled per repo, only shortlisted findings (high severity, reviewer/refuter disagreement, failed post-condition, security-sensitive path) and their bundles go to Claude via API; the report states what was sent off-box.
- [ ] **ESC-02**: The escalation call uses an explicit tool allowlist and never `--permission-mode bypassPermissions`; the builder lives in `lib/review/`.

### Impact and tests (IMP)

- [ ] **IMP-01**: A pack `impact` hook takes changed files and returns changed symbols, dependents, affected tests and affected routes/screens validated against the impact schema; core merges pack results with a tree-sitter name-match fallback.
- [ ] **IMP-02**: The web and Flutter packs declare `verify`, so `stack verify --changed` runs real steps for both.
- [ ] **IMP-03**: Affected tests run first, then the full suite (configurable), with PR code executing only inside the SBX-02 sandbox; results are normalised to one format and flaky tests are labelled, never retried to green.
- [ ] **IMP-04**: `plan` starts UI and platform jobs only for targets the impact result reaches; a backend-only PR starts no UI job.
- [ ] **IMP-05**: Replaying a set of historical commits, selected tests catch every failure the full suite catches.
- [ ] **IMP-06**: The tree-sitter fallback loads on the Node versions and OSes of all three runner classes.

### Standup and sandbox (SBX)

- [ ] **SBX-01**: A spike records whether `/dev/kvm` is usable in the Hyper-V Linux VM and gVisor build timings on a real Go, Flutter and web build, and picks the sandbox tier.
- [ ] **SBX-02**: PR builds run in a per-job sandbox (gVisor first) with dependencies fetched first and the build itself offline; only artifacts leave the sandbox.
- [ ] **SBX-03**: A canary PR whose build tries LAN egress and a model-endpoint call fails both, while the app still builds and its test report is produced.
- [ ] **SBX-04**: A pack `standup` hook brings the app up on ephemeral ports with a readiness chain (health, TCP, HTTP, log match) and tears it down; no job process or sandbox remains afterwards.
- [ ] **SBX-05**: Runners are ephemeral (JIT, one job each) and a repo or runner test shows the workspace is empty at job start.
- [ ] **SBX-06**: Runner provisioning is documented and scripted for the Linux VM, the Windows host and the Mac Studio (gh, Node 24, runner version, labels, firewall scope for model hosts).

### Web and mobile UI (UI)

- [ ] **UI-01**: Web targets replay committed Playwright flows for affected routes and gate on ARIA-snapshot diffs, console errors and failed network requests.
- [ ] **UI-02**: Android targets boot a headless emulator under WHPX on `aoforge-win`, install the sandbox-built artifact and replay Maestro flows.
- [ ] **UI-03**: iOS targets boot a Simulator on `aoforge-mac`, install the simulator build and replay Maestro flows.
- [ ] **UI-04**: Each UI target uploads an evidence bundle (base and head screenshots, short video, logs) linked from the check run, hosted in a way that works for private repos.
- [ ] **UI-05**: Agent exploration of a changed screen through the accessibility tree writes a new flow file as an advisory suggestion and never gates the PR.
- [ ] **UI-06**: Replays show flake under a stated threshold over repeated reruns; a planted UI regression is caught with screenshot evidence on web, Android and iOS.
- [ ] **UI-07**: A Flutter review build enables semantics and a pack lint reports interactive widgets without `Semantics(identifier:)`.

### Desktop UI and hardening (DESK)

- [ ] **DESK-01**: Spikes record LM Studio's behaviour with token auth (401 without key), Tart on macOS 27 TCC pre-grant, and Flutter macOS semantics exposure.
- [ ] **DESK-02**: macOS, Windows and Linux targets run in-process `integration_test` flows as the gate; accessibility-driver flows (Mac2/AX in a Tart guest, UIA in an autologon Windows guest, AT-SPI under Xvfb) are advisory.
- [ ] **DESK-03**: A recorded flow replays on macOS, Windows and Linux runners.
- [ ] **DESK-04**: A fixed tool-call suite shows zero malformed calls over a stated number of runs, and loop fingerprinting stops a scripted looping model within a stated step count.
- [ ] **DESK-05**: A watchdog marks a stuck review check as error after a timeout rather than leaving it pending.

### Cross-project links and program status (PRG)

- [x] **PRG-01**: `aof-tools commit` given a file that lives in another checkout exits 1 with nothing staged, names that checkout, says whether it is another repository or another checkout of this one, and prints the command to use, for the nested-ignored, the sibling and the linked-worktree layout
- [x] **PRG-02**: `verify artifacts`, `verify key-links` and `verify objective-evidence` resolve absolute paths; relative paths behave as before
- [x] **PRG-03**: Sibling scanning uses the per-machine registry, then configured paths; with neither it says so and does not assume `~/Source`
- [x] **PRG-04**: `program check <file>` reports missing objectives, cycles, malformed references, and links that differ between `needs:` and "Depends on" text, and between a hand-written step table and the links
- [x] **PRG-05**: `program status <file>` lists done, ready, blocked (by what) and unknown, the longest chain and the age of what it read, with the same data as `--json`; it reads remote `main` and writes nothing to any member
- [x] **PRG-06**: On the reference program it finds, without being told, that `beta:36` needs `alpha:72` although both are in step 3, and that the step table omits `epsilon-app:2` for `delta:5`; the hermetic test uses fixtures with invented names and the live run on a real program is recorded separately, as counts and pass or fail
- [x] **PRG-07**: A project with no `needs:` and no registry behaves as before, and the full test suite passes

### Overlap check and work bundles (OVL)

- [x] **OVL-01**: One footprint model (the core ledger's subsystem map rules) is computed for every source: claimed issues (claim comment or assignee, matched through linked PRs, branch names, labels and titles, with its confidence stated), open and draft PRs and pushed branches (real diffs), local worktrees (read only), and TRD `files_modified` from every repo's `.aoforge`
- [x] **OVL-02**: Overlaps are scored by what they share (files, subsystems, barriers) and by source confidence; planned work gets its own pass (same subsystems, duplicate or near-duplicate tasks, plans to merge, sequence or give one owner), shown as streamline opportunities with the saving stated, apart from conflicts in active work
- [x] **OVL-03**: Each overlap comes with a proposed bundle (owner, PR or ledger batch); nothing is created until Mark approves; on approval the ledger batch is created (when a ledger is set up) and the sessions involved are told
- [x] **OVL-04**: It runs as `aof-tools overlap` and a skill, before planning (plan-objective checks the new TRDs), on claim and submit, and in a daily sweep that lands in the waiting-on-Mark digest
- [x] **OVL-05**: With no ledger it still reports from GitHub and local reads; every GitHub and git read is bounded in time and cost; tests never read real repos or the network

## Future Requirements

- GitHub App as trigger plane with a polling daemon, `requested_action` buttons and JIT scale sets via `actions/scaleset` (proposal Phase 6).
- Learning from dismissed findings beyond explicit per-fingerprint suppression.
- Promoting model-judged plan coverage from advisory to gating.
- Go and Hugo impact engines shipped as their own packs (contract specified here).

## Out of Scope

- GitHub-hosted runners: not used; Tailscale or Cloudflare Access is the path if ever needed.
- `pull_request_target` and `workflow_run` triggers: privilege confusion; disabled by default on public repos from 2026-11-02.
- Auto-approve, request-changes, auto-fix commits, style nitpicks, per-PR walkthroughs and numeric confidence scores: noise and trust anti-features from the research.
- Running PR code on a runner host outside a sandbox.
- The M4 Max laptop in the PR path.

## Traceability

| Requirement | Objective | Status |
|-------------|-----------|--------|
| FND-01 | Objective 84 | Complete |
| FND-02 | Objective 84 | Complete |
| FND-03 | Objective 84 | Complete |
| FND-04 | Objective 84 | Complete |
| FND-05 | Objective 84 | Complete |
| FND-06 | Objective 84 | Complete |
| FND-07 | Objective 84 | Complete |
| FND-08 | Objective 84 | Complete |
| GW-01 | Objective 85 | Complete |
| GW-02 | Objective 85 | Complete |
| GW-03 | Objective 85 | Complete |
| GW-04 | Objective 85 | Complete |
| GW-05 | Objective 85 | Complete |
| GW-06 | Objective 85 | Complete |
| POST-01 | Objective 86 | Complete |
| POST-02 | Objective 86 | Complete |
| POST-03 | Objective 86 | Complete |
| POST-04 | Objective 86 | Complete |
| POST-05 | Objective 86 | Complete |
| POST-06 | Objective 86 | Complete |
| PIPE-01 | Objective 87 | Pending |
| PIPE-02 | Objective 87 | Pending |
| PIPE-03 | Objective 87 | Pending |
| PIPE-04 | Objective 87 | Pending |
| PIPE-05 | Objective 87 | Pending |
| PIPE-06 | Objective 87 | Pending |
| PIPE-07 | Objective 87 | Pending |
| PIPE-08 | Objective 87 | Pending |
| QUAL-01 | Objective 87 | Pending |
| QUAL-02 | Objective 86 | Complete |
| QUAL-03 | Objective 88 | Pending |
| QUAL-04 | Objective 88 | Pending |
| QUAL-05 | Objective 87 | Pending |
| QUAL-06 | Objective 87 | Pending |
| QUAL-07 | Objective 87 | Pending |
| QUAL-08 | Objective 87 | Pending |
| PLAN-01 | Objective 88 | Pending |
| PLAN-02 | Objective 88 | Pending |
| ESC-01 | Objective 88 | Pending |
| ESC-02 | Objective 88 | Pending |
| IMP-01 | Objective 90 | Pending |
| IMP-02 | Objective 90 | Pending |
| IMP-03 | Objective 90 | Pending |
| IMP-04 | Objective 90 | Pending |
| IMP-05 | Objective 90 | Pending |
| IMP-06 | Objective 90 | Pending |
| SBX-01 | Objective 89 | Pending |
| SBX-02 | Objective 89 | Pending |
| SBX-03 | Objective 89 | Pending |
| SBX-04 | Objective 89 | Pending |
| SBX-05 | Objective 89 | Pending |
| SBX-06 | Objective 89 | Pending |
| UI-01 | Objective 91 | Pending |
| UI-02 | Objective 91 | Pending |
| UI-03 | Objective 91 | Pending |
| UI-04 | Objective 91 | Pending |
| UI-05 | Objective 91 | Pending |
| UI-06 | Objective 91 | Pending |
| UI-07 | Objective 91 | Pending |
| DESK-01 | Objective 92 | Pending |
| DESK-02 | Objective 92 | Pending |
| DESK-03 | Objective 92 | Pending |
| DESK-04 | Objective 92 | Pending |
| DESK-05 | Objective 92 | Pending |
| PRG-01 | Objective 97 | Complete |
| PRG-02 | Objective 97 | Complete |
| PRG-03 | Objective 97 | Complete |
| PRG-04 | Objective 97 | Complete |
| PRG-05 | Objective 97 | Complete |
| PRG-06 | Objective 97 | Complete |
| PRG-07 | Objective 97 | Complete |
| OVL-01 | Objective 99 | Complete |
| OVL-02 | Objective 99 | Complete |
| OVL-03 | Objective 99 | Complete |
| OVL-04 | Objective 99 | Complete |
| OVL-05 | Objective 99 | Complete |
