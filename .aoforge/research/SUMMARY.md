# Project Research Summary

**Project:** AOForge milestone v1.7, PR Review (local-first AI PR review)
**Domain:** Self-hosted, local-model PR review and evidence gating, built on a Node CJS CLI, stack packs and GitHub Actions self-hosted runners
**Researched:** 2026-10-21
**Confidence:** MEDIUM (integration points and tooling are HIGH; Actions behaviour, sandboxing inside Hyper-V and local-model cost and latency are MEDIUM to LOW until measured)

Spec: `docs/PROPOSAL-pr-review.md`. Detail: `STACK.md`, `FEATURES.md`, `ARCHITECTURE.md`, `PITFALLS.md` in this directory.

## Executive Summary

This is a CI-hosted review pipeline with a local twin. A caller workflow starts a `plan` job, then matrix jobs, then a `report` job on self-hosted runners. Each stage is a pure `aof-tools review` subcommand that hands files to the next. A model gateway calls local OpenAI-compatible hosts (llama-server on a 3090, LM Studio on a Mac Studio). A `gh-review` library posts one check run and one batched `COMMENT` review. Stack packs supply impact, test and UI engines through an argv-plus-result-schema contract, as `verify` already does. Experts build this precision-first. Nothing is posted without evidence (a failing test, a replayed flow, or two model families agreeing). The reviewer stays silent when clean. Findings need stable identities so re-pushes do not duplicate or flap.

The recommended approach is to ship the diff-only pipeline first. That is proposal Phase 1, with no PR code executed. Build the hard-to-retrofit foundations before any behaviour: guard registration, a mechanically tested `lib/review/` boundary, CI pack loading, schema and contract changes that land in core before packs, and a finding-fingerprint scheme. Treat the check as advisory by default, with a `review.required` opt-in. Treat skipped and missing as never-pass. Use plain `aof-tools` in CI, never Claude Code, the `~/.claude/aoforge` mirror or `bypassPermissions`.

The main risks are:
- **Phase 1 is overloaded.** It carries the gateway, posting, workflow, template, skill, tree-sitter, runner setup, guards and shadow-mode quality work. Splitting it is mandatory.
- **Persistent-runner state, token and trigger confusion, unpinned actions, and unverified Actions limits** can break security or the first live run. All are P1 concerns with repo-test mitigations.
- **Single-GPU contention and model non-determinism** cause flapping findings and noise.
- **Hardware-dependent sandboxing and UI driving** (nested virtualization, gVisor build speed, Tart on macOS 27 TCC, Flutter macOS semantics) are unknowns. Run spikes before designing Phases 3-5, not during them.

## Key Findings

### Recommended Stack

No new npm dependency. `package.json` keeps `node-pty` as its only dependency. Everything new is vendored under `plugins/aoforge/aoforge/bin/vendor/` (already inside the mirror allowlist and content digest) or uses Node built-ins. Do not name the directory `node_modules`.

**Core technologies:**
- **web-tree-sitter 0.27.1, vendored** (two files, about 378 KB): changed-symbol fallback and name-match dependents with no native build.
- **Grammar `.wasm`** from official tarballs, not `tree-sitter-wasms`: Go 0.25.0, JS 0.25.0, Python 0.25.0, TypeScript 0.23.2 (TSX optional). `tree-sitter-wasms` 0.1.13 fails to load in 0.27.1 (old dylink format).
- **Self-built Dart wasm:** UserNobody14/tree-sitter-dart @ `0038280b`, built with tree-sitter-cli 0.27.1. The repo's committed wasm also fails to load. Record provenance and sha256 in `VENDOR.json`, with a repo test that recomputes the hashes. Total added size is about 4.1 MB.
- **`node:http(s)` model gateway** behind a `_setTransport` seam. It avoids undici's default 300 s timeouts on long non-streamed 27B/120B calls. Use OpenAI-shape `response_format: {type:"json_schema", json_schema:{name, strict:true, schema}}`, which works on both llama-server and LM Studio. Keep schemas flat (llama.cpp grammar bug on nested `anyOf`). Validate with the in-repo `json-schema-lite.cjs`.
- **`gh api` via `gh-client.cjs`** for all GitHub posting. No Octokit or `github-script`. Annotations go in chunks of 50. Send one batched review with `event: COMMENT`, and move findings outside diff hunks into the review body (a bad line 422s the whole review).
- **GITHUB_TOKEN with `checks: write` creates check runs.** This corrects proposal §6.6. The App stays optional and only buys a branded identity and `requested_action` buttons (Phase 6). Confirm on an EMU repo in the Phase 1 smoke.
- **`job.workflow_repository` / `job.workflow_sha`** let the reusable workflow check out its own source. This removes `aoforge-ref` drift.
- **Actions pinned by 40-hex SHA** (checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, download-artifact v8.0.2, create-github-app-token v3.3.0), enforced by a repo test.
- **Runtime requirements:** Node 22+ for `review` commands (check `process.version`, do not touch `engines`; CI uses Node 24). Each runner image must bake in `gh`, Node 24 and runner >= 2.327.1 (current 2.338.0; JIT runners do not auto-update).
- **Sandbox tiers (Phases 3+):** gVisor `runsc` (systrap, no KVM needed) first. Firecracker only if the nested-virt spike passes and gVisor cannot run a toolchain. Tart 2.41.1 for macOS guests (one Studio is within the free tier). Playwright 1.64.1 and Maestro cli-2.11.0 are invoked by packs, not AOForge dependencies.

### Expected Features

**Must have (table stakes, Phase 1 diff-only):**
- Auto-review on open and `ready_for_review`, `/aoforge review` with a write-permission check, supersede-on-push with the head SHA named, draft skip shown as `skipped`, per-repo opt-in (TS-1 to TS-5).
- One "AOForge Review" check run per head SHA, a no-App fallback (status plus sticky comment), a batched inline review with severity and evidence, and silence when clean (TS-6 to TS-10).
- Stable finding id and de-dup across pushes (TS-11). Ignore globs, finding cap, repo steering file read from the base branch, large-diff chunking that states what was skipped, and `review.*` config (TS-13, 14, 15, 20, 22).
- Local `review run --local` (TS-16). Explicit skip/neutral/success/failure semantics and a model-host health check. Never approve or request changes. No PR code execution on the diff-only path (TS-17 to TS-21).

**Should have (differentiators):**
- D-1 evidence-gated posting (reviewer plus refuter from different model families), D-8 advisory lane, D-13 local/CI parity, D-14 plain `aof-tools` in CI, D-15 cost transparency.
- D-2 plan-aware review in minimal advisory form: mechanical `must_haves` checks plus a "plan linked / not linked" line. Never fail a PR on model opinion. It depends on a confirmed planning read path in CI (a spike).
- D-3, D-4, D-5 (Phase 2): deterministic blast radius, dynamic matrix, affected-tests-first with flake labelling.
- v1.x: TS-12 resolve stale threads, D-9/D-10 incremental and force-push, D-11 explicit dismissal suppression, D-12 escalation.

**Defer (v2+):**
- D-6/D-7 UI evidence bundle, replay and exploration (Phases 3-5). Media hosting is unresolved.
- Promoting model-judged plan coverage to gating.
- App plus daemon (Phase 6) and generalised learning from dismissals.

**Anti-features:** auto-approve or merge blocking from model opinion, auto-fix commits, nitpicks and walkthroughs, `pull_request_target`, confidence percentages, re-running tests until green, agentic assertions that decide pass/fail at merge time, and `assertWithAI`.

### Architecture Approach

Stages are pure and communicate through files and artifacts: `plan` emits `plan.json` and a small matrix, `run` emits `result-<id>.json`, `judge` emits `findings.json`, and `report` posts. All code under `lib/review/` may require only the CLI framework, `gh-client`, the stack layer, `json-schema-lite` and Node built-ins. A repo test enforces this, in the style of `gh-seam.repo.test.cjs`, and it forbids `hooks/`, `skills/`, `compat.runtimeHome` and `~/.claude/aoforge`. Every external effect (git, gh, exec, model transport) sits behind an injectable seam. The `review` command must satisfy `help.cjs`, `flag-spec`, the flag-guard PROBES fixtures and dispatch-completeness.

The planning-reader exception needs an explicit allowlist, because plan-aware review reads TRD frontmatter. Pack loading in CI needs no new code. Set `AOFORGE_STACKS_DIR` and run each pack's `sync-pack.cjs` to build the `<dir>/<name>/aoforge-stack.json` layout. The sparse-checkout list must grow beyond `aoforge-checks.yml`'s (`bin`, `references`) to include `schemas`, `stack-profiles`, `templates` and `plugins/aoforge-stack-*`, with a rebuild-and-run repo test.

**Major components:**
1. `review-cli.cjs` and `lib/review/{plan,run,judge,report,policy,plan-aware,bundle,fallback-impact}.cjs`: the stage pipeline, with `fallback-impact` using vendored tree-sitter.
2. `model-gateway.cjs`: the only module that calls a model. It provides health, flat-schema output, a repair shim, post-condition checks, fingerprinting and a per-host lock.
3. `gh-review.cjs`: check run with annotation paging, a batched review, the status and sticky fallback, and marker idempotency. Extract shared logic from `gh-check-cli.cjs` instead of requiring it, and do not use `requireEnabled` or store-mode config.
4. `stack-packs.cjs` plus schemas (`impact-result`, `standup-result`, extra finding keys `evidence`/`confidence`, `ui.targets|replay|explore`): contract changes land in core before any pack declares new keys.
5. `aoforge-review.yml` (reusable) plus a stack-neutral caller template, `gh setup` rendering, and `/aoforge:review` as a local wrapper.

### Critical Pitfalls

1. **Persistent runner state and secrets across PRs (P1, P4).** Use ephemeral JIT runners, empty-workspace tests, and no `secrets: inherit`. Run PR code only in the sandbox (Phase 3+).
2. **`issue_comment` and `workflow_run` privilege confusion, plus unpinned actions (P2, P5).** Use `pull_request` plus `issue_comment` with a permission check in `plan`. Add repo tests that grep for forbidden triggers, inline `github.event` in `run:`, missing `permissions:`, and any `uses:` not pinned by SHA. Write these tests first, not last.
3. **Token scope and silent degradation (P3).** Test both identities (GITHUB_TOKEN and App) with contract tests. A degrade must be visible in the check summary, not silent.
4. **Single-GPU contention, model swaps and schema-constrained crashes (P13, P14).** Serialise per host with a gateway lock and batch by model, with at most 2 swaps per PR. Add a flat-schema lint test and a repair shim.
5. **Non-determinism, noise and duplicate or stale comments (P15, P16, P17).** Use fingerprint overlap rather than byte equality, evidence gating, caps and shadow mode. Test with a three-push fake-GitHub scenario.
6. **AOForge integration traps (P19-P21).** Run with an empty HOME, so there is no sync-runtime in CI. Trip the repo guards early, keep `npm test` offline, and check the Node version.
7. **Endpoint exposure and prompt injection (P22).** LAN-scan the model hosts from a non-allowed machine, treat PR text as data, and keep an injection corpus in tests.

## Implications for Roadmap

Proposal Phase 1 is overloaded (see Executive Summary), so split it into three objectives. Phases 3-5 are gated by hardware spikes.

### Objective 1: Foundations (no behaviour)
**Rationale:** Every later objective trips these guards, and contract changes must land in core before packs. A late fix costs more than an early one.
**Delivers:**
- `review` skeleton registered in `help.cjs`, `flag-spec`, PROBES and dispatch.
- `lib/review/` boundary repo test with a planning-reader allowlist for plan-aware review.
- CI pack loading via `AOFORGE_STACKS_DIR` plus `sync-pack`, with a test.
- Sparse-checkout and SHA-pin repo tests for the new workflow, including forbidden triggers and `permissions:` checks.
- Schema and contract work landing before any pack: `impact`, `standup`, `ui.*`, `impact-result`, `standup-result`, finding `evidence`/`confidence`, and skipped/missing modelling in `STATUS_RANK`.
- Stable finding fingerprint design (hash of file, symbol or hunk anchor, rule and normalised claim). Retrofitting changes posted comment markers.
- Vendored web-tree-sitter 0.27.1 with official grammars and a self-built Dart wasm, plus `VENDOR.json` and the hash test.
- CLAUDE.md budget trim.

**Addresses:** TS-22 groundwork, TS-11 design, D-14, D-16.
**Avoids:** Pitfalls 5, 19, 20, 21.

### Objective 2: Model gateway (parallel with Objective 3, fake-tested)
**Rationale:** `judge` needs it, and it has no dependency on `gh-review`.
**Delivers:**
- Injectable `node:http` transport, health check, flat schemas with a lint test, and a repair shim.
- Fingerprinting, post-conditions and a per-host lock.
- GPU batching and swap discipline.
- Wall-time accounting (D-15).

**Uses:** the OpenAI `json_schema` request shape and `json-schema-lite`.
**Avoids:** Pitfalls 13, 14, 15, 22.

### Objective 3: gh-review library (parallel with Objective 2, fake-tested)
**Rationale:** `report` needs it, and it is independent of the gateway.
**Delivers:**
- Check run with annotation paging, one batched `COMMENT` review, and line-in-diff intersection.
- No-App status plus sticky fallback, marker idempotency and 64 KB / summary-length caps.
- Advisory-by-default conclusions, with `review.required` as the opt-in.
- A three-push fake-GitHub test for de-dup and stale handling.

**Implements:** `gh-review.cjs` over `gh-client`'s `_setRunGh` seam.
**Addresses:** TS-6 to TS-10, TS-12 groundwork, TS-14, TS-18, TS-21.
**Avoids:** Pitfalls 3, 11, 17.

### Objective 4: Diff-only pipeline, workflow and live smoke (Phase 1 proper)
**Rationale:** It needs Objectives 1-3.
**Delivers:**
- `plan`, `judge`, `report` and `run --local`.
- `aoforge-review.yml`, the caller template and the `gh setup` step. The pin logic in `checks-pin.cjs` must cover both workflows.
- The `/aoforge:review` skill and runner provisioning notes.
- Shadow mode as a gate before real-repo posting.
- A seeded-corpus precision measurement and 3090 latency measurement.
- The smoke test confirms a GITHUB_TOKEN check run on EMU, `job.workflow_sha` checkout of a private repo, and empty-matrix and output-size behaviour.

**Addresses:** TS-1 to TS-5, TS-13, TS-15, TS-16, TS-19, TS-20, D-1 (two-model path), D-2 minimal advisory, D-8, D-13.
**Avoids:** Pitfalls 1, 2, 4, 12, 15, 16.

**Exit criterion change:** replace "CI and local produce identical output" with:
- finding-fingerprint overlap above a threshold across repeat runs;
- byte identity only for deterministic stages (plan, bundles, report formatting);
- a judgment cache keyed on the bundle plus model fingerprint;
- shadow-mode comparison before posting.

### Objective 5: Impact and test selection (Phase 2)
**Rationale:** Pack changes ship as separate plugin releases after the core contract from Objective 1.
**Delivers:**
- Hook runner generalisation and pack `impact` engines.
- Packs declare `verify`, since neither web nor flutter does today.
- JUnit normalisation, flake classification and the dependents layer.
- Dynamic matrix.

**Addresses:** D-3, D-4, D-5, D-9/D-10 if latency allows.
**Avoids:** Pitfalls 15, 20.

### Objective 6: Standup and sandbox (Phase 3)
**Delivers:** gVisor tier-1 builds with fetch-then-no-network, a canary PR egress test, ephemeral JIT supervisor, and nftables defence in depth.
**Avoids:** Pitfalls 1, 7, 12.

### Objective 7: UI web and mobile (Phase 4)
**Delivers:** Playwright and Maestro replay, Android emulator on WHPX, Tart-based macOS, evidence bundles and the media-hosting decision.
**Avoids:** Pitfalls 6, 9, 10, 18.

### Objective 8: Desktop and hardening (Phase 5; Phase 6 App stays optional)
**Delivers:** Windows UIA and macOS desktop driving, tool-call suite, injection corpus, stuck-check watchdog.

### Objective Ordering Rationale

- Guards, pack loading and schema changes gate everything, so they come first. The gateway and `gh-review` are independent and can run in parallel against fakes. The pipeline and workflow need both. Doing fake-backed library work before the runner shrinks the cost of live-smoke failures.
- Fingerprints are designed in Objective 1 because de-dup, resolve, incremental review and suppression all depend on one identity scheme.
- Plan-aware review ships in Objective 4 in minimal advisory form. It stays advisory until Objective 5 supplies test evidence.
- Cross-cutting quality gates (shadow mode, seeded corpus, GPU measurement) live in Objective 4 rather than later.

### Research Flags

Objectives needing deeper research or a spike during planning:
- **Objective 4:** `GITHUB_TOKEN` check-run creation on EMU, `job.workflow_sha` checkout of a private repo, empty-matrix and 256-job and output-size behaviour, and the planning read path in CI (store mode) for plan-aware review.
- **Objective 5:** `Language.load` on Node 22 across all three runner OSes (only Node 24 on macOS arm64 tested), and quality of `name-match` dependents.
- **Objective 6:** spikes on nested virtualization (`/dev/kvm` in the Hyper-V Linux VM) and gVisor timing on a real Flutter/Gradle build.
- **Objective 7:** spikes on LM Studio behaviour with token auth enabled (the 401 case), Tart on macOS 27 TCC pre-grant, and Flutter macOS semantics. Also decide media hosting (signed R2 URLs).
- **Objective 8:** UIA interactive-session behaviour on Windows and the tool-call suite.

Objectives with standard patterns (skip research-objective):
- **Objective 2** and **Objective 3:** well-documented API shapes and existing seam patterns (`gh-fake`, `_setRunGh`). Test against fakes.
- **Objective 1:** guards and vendoring are mechanical, with the code already read. Only the contract decision below needs the owner.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | MEDIUM-HIGH | Versions and the tree-sitter load tests were verified directly. The `GITHUB_TOKEN` check-run claim, undici timeouts, matrix caps and sandboxing inside Hyper-V are MEDIUM or LOW. |
| Features | MEDIUM | Competitor behaviour came from vendor-heavy sources. GitHub API behaviours are flagged for verification. Local-model cost and latency are LOW (no 3090 measurements). |
| Architecture | HIGH / MEDIUM | HIGH for code integration points (read from source). MEDIUM for Actions behaviour (not run). LOW for anything about the model hosts. |
| Pitfalls | MEDIUM-HIGH | Broad and well-mapped to objectives. Hardware and OS-specific items (Defender, TCC, Tart caps) depend on the owner's fleet. |

**Overall confidence:** MEDIUM

### Gaps to Address

- **Owner decisions still open:**
  - Pack contract version 2 or additive-on-1. This decides whether older packs keep loading. Add old/new compat tests either way.
  - Where `review.*` config lives: `.aoforge/config.json` or Actions variables only. Endpoints and secrets stay in runner env regardless.
  - CLAUDE.md has about 67 characters of headroom under the `context-budget` cap. Trimming is a hard prerequisite to adding any new command text.
- **GITHUB_TOKEN check runs on EMU:** confirm in the Objective 4 smoke. The design degrades to status plus sticky if it fails.
- **Planning read path in CI (store mode):** the `.aoforge/` data may not be in the PR checkout. Spike before committing D-2 to Objective 4. If unresolved, D-2 becomes the first v1.x item.
- **3090 numbers:** every cost assumption is scaled from 4090 data. Measure in Objective 4.
- **Check-run summary limit** (65,535 chars) and **undici timeout** claims are unverified. Cap defensively.
- **Hardware spikes** (nested virt, gVisor timing, LM Studio 401, Tart/macOS 27 TCC, Flutter macOS) are open and gate Objectives 6-8.
- **Dart grammar maintenance:** there is no maintained prebuilt, so the repo owns the build script. Pin the CLI version in `VENDOR.json`.
- **Stack-neutrality:** grammar filenames and template examples must not name pack-owned stacks in core. Check this against `stack-neutrality.repo.test.cjs`.

## Sources

### Primary (HIGH confidence)
- npm registry queries (web-tree-sitter 0.27.1, official grammars, tree-sitter-cli 0.27.1, playwright 1.64.1) and local load tests on Node 24, macOS arm64.
- tree-sitter issue #5171 and the web-tree-sitter README (old wasm incompatible).
- llama.cpp `server-common.cpp` and the server README (`response_format.json_schema.schema`, `--api-key`, `/health`).
- LM Studio structured-output and authentication docs.
- GitHub REST docs for check runs and PR reviews; workflow syntax and contexts docs.
- GitHub release and tag queries for pinned actions, runner 2.338.0, Tart, gVisor, Firecracker and Maestro.
- Repo source: `stack-packs.cjs`, `pack-mirror.cjs`, `gh-client.cjs`, `runtime-digest.cjs`, `json-schema-lite.cjs`, `aoforge-checks.yml`, `docs/PROPOSAL-pr-review.md`.

### Secondary (MEDIUM confidence)
- GitHub Docs on `GITHUB_TOKEN` `checks: write`, plus third-party actions that do the same.
- JIT runner docs and community discussion #60513 (idle-runner gap).
- Android emulator docs (AEHD sunset 2026-12-31, WHPX), Tart licensing.
- Competitor survey (`competitors.md`, 2026-10-21) and the HN threads cited in FEATURES.md.

### Tertiary (LOW confidence)
- Firecracker issues #668 and #751 on nested virtualization (conflicting).
- Check-run summary length cap and undici default timeouts (from prior knowledge, unverified).
- Local-model latency and cost (scaled from 4090 numbers).

---
*Research completed: 2026-10-21*
*Ready for roadmap: yes*
