# PROPOSAL: PR review — local-first AI review on self-hosted runners

| | |
|---|---|
| **Status** | in progress as milestone v1.7: objectives 84 to 86 (foundations, model gateway, GitHub posting) are built, 87 to 92 are open |
| **Date** | 2026-10-21 |
| **Owner** | Justin Donnaruma |
| **Reviewed against** | `main` @ `0517fc3f` (3.1.0, milestone v1.6 complete) |
| **Relates to** | [PROPOSAL-stack-packs.md](PROPOSAL-stack-packs.md) (the pack contract this extends) · [PROPOSAL-github-system-of-record.md](PROPOSAL-github-system-of-record.md) (gh client, checks workflow, App token) |
| **Sources** | report `/Users/justin/dev/pr-review-research/reports/Local AI PR review tool.md`; notes in `/Users/justin/dev/pr-review-research/research_notes/Local AI PR review tool/` (`github_runners.md`, `local_model_requirements.md`, `code_intelligence.md`, `app_standup_tests.md`, `mobile_ui.md`, `desktop_ui.md`, `web_agentic_ui.md`, `competitors.md`) |
| **Next step** | objective 87, the diff-only review pipeline (`.aoforge/ROADMAP.md`) |

## 1. Summary

AOForge gains a PR-review capability that runs on the owner's own hardware. A pull request, or a `/aoforge review` comment, starts a reusable GitHub Actions workflow on self-hosted runners.
A `plan` job works out what the change touches without any model: changed symbols, dependents, affected tests, affected routes or screens.
It emits a dynamic matrix, so a target the change cannot affect never starts.
Test and UI jobs execute PR code only inside per-job sandboxes.
Local models, served over OpenAI-compatible endpoints from the Windows box (RTX 3090) and the Mac Studio, answer narrow, schema-constrained questions: is this hunk a bug, which flow matters, which element comes next.
A finding reaches GitHub only with test or flow evidence, or when two independent local models agree. The `report` job posts one check run and one batched PR review.
The code lives in AOForge core (Node, language-neutral) plus stack packs.
Core owns the `aof-tools review` family, the model gateway and the GitHub posting. Packs own the stack-specific engines behind three new contract hooks: `impact`, `standup` and `ui`.
Phase 1 ships first: a diff-only reviewer with posting, the gateway and the workflow template. It executes no PR code, so it is safe on every PR.

## 2. Problem

- **No review capability exists.** AOForge checks a PR for planning hygiene only (`aoforge/linked-issue`, `aoforge/planning-consistency`, through `aoforge-checks.yml`). Nothing reads the change itself. [gh-check-cli.cjs](../plugins/aoforge/aoforge/bin/lib/gh-check-cli.cjs) posts commit statuses and a sticky comment; no check-run or PR-review code exists.
- **The strong reviewers are cloud-only.** CodeRabbit, Greptile and Claude Code Review use code graphs, sandboxes and verifier agents but run as SaaS. Blast-radius analysis is a paid tier (CodeRabbit Advanced, $72 per developer per month). The local and open-source tools (PR-Agent, LaReview) review the diff alone and never run the code (report, "Nobody local combines graph context with running the code").
- **Noise is the number-one complaint.** The best open-weight models reach about 50% F1 on Qodo's real-bug benchmark, and SWR-Bench's best configuration reached 19.38% F1. A reviewer that posts every guess is unusable; precision has to be designed in.
- **Code must not leave the box by default.** AO Cyber's positioning is privacy-first and data sovereignty. A reviewer for AO repos cannot send source to a third party as its normal path.
- **The gap is the combination.** Graph context plus actually running the code, plus a verification gate on what is posted, plus local models. Kramlipi gates its output on real test runs but is closed source; it is a pattern to copy, not a dependency.

## 3. Goals

1. **Precision first, silent by default.** Zero surviving findings posts a passing check run and no review comment (§13).
2. **Local first.** Source code stays on the owner's machines unless a per-repo escalation policy says otherwise (§9).
3. **Graphs choose the context, models judge, execution decides what is true.** The planner is deterministic code; models fill narrowly typed slots; a test result or a replayed flow outranks any model opinion.
4. **A stack-neutral core.** Every stack-specific mechanism lives in a named pack, existing or future (§6.4).
5. **One pipeline for CI and the laptop.** `aof-tools review run --local` produces the same findings JSON as the workflow for the same diff.
6. **Safe on fork and untrusted PRs.** Diff-only review executes nothing; building and driving the app happens only in throwaway sandboxes (§11).
7. **Shippable in slices.** Phase 1 is useful on its own and every later phase has a measurable exit (§14).

## 4. Non-goals

- **GitHub-hosted runners in v1.** If ever needed, the path is Tailscale or Cloudflare Access to the model hosts, not opening them to the internet.
- **`pull_request_target`.** GitHub disables it by default on public repos from 2026-11-02, and AI review bots built on it are explicitly affected. It is never used.
- **A GitHub App as the trigger plane in v1.** The App plus a local daemon is phase 6, optional (Q6).
- **The M4 Max laptop in the PR path.** It sleeps, travels and holds the owner's credentials. It runs the local CLI and skill only.
- **Replacing human review.** The output is a filtered set of findings and evidence for a reviewer, never an approval or a merge decision.
- **Auto-fix commits.** The review proposes suggested changes inside the batched review; it never pushes to a branch.
- **Stack-specific logic in core.** Core names the contract; a pack implements it.
- **A general autonomous coding agent.** The harness is a pipeline with narrow model calls, not an agent loop with write access.

## 5. Decisions (2026-10-21)

The owner made these before this document was written. They are stated as decided; alternatives appear only in §4 and §15.

| Area | Decision |
|---|---|
| **D1: Trigger and execution** | GitHub Actions on **self-hosted runners** is the primary path. The reusable workflow `.github/workflows/aoforge-review.yml` (new) is a `workflow_call` workflow beside [aoforge-checks.yml](../.github/workflows/aoforge-checks.yml) and reuses its optional GitHub App token pattern (`actions/create-github-app-token`). The per-repo caller template `plugins/aoforge/aoforge/templates/github/aoforge-review.yml` (new) triggers on `pull_request` (`opened`, `synchronize`, `ready_for_review`, `labeled`) and `issue_comment` (`/aoforge review`, `/aoforge review ui`). Jobs: `plan`, then `tests` and the `ui-*` targets, then `report`. `plan` emits a dynamic matrix. Ephemeral or JIT runners are preferred. A GitHub App with a local daemon is a later optional phase, not v1. GitHub-hosted runners are not used in v1. |
| **D2: Models** | **Local first.** Roles resolve to OpenAI-compatible endpoints configured per repo or org (runner `.env` or Actions variables, for example `AOFORGE_LLM_REVIEW_URL` and `AOFORGE_LLM_UI_URL`; the API key in an Actions secret). Windows box: llama-server (CUDA) on `0.0.0.0:8091` with `--api-key`; reviewer Qwen3.6-27B Q5_K_M on the GPU; refuter gpt-oss-120b with `--n-cpu-moe` expert offload; llama-swap swaps them. Mac Studio: LM Studio on 8091 for triage, the accessibility-tree UI loop and MAI-UI-8B grounding. Claude only on configured escalation triggers, via an API key or AOSentry, as a per-repo policy. |
| **D3: Code home** | AOForge core (Node, CommonJS, language-neutral) plus packs. A new `aof-tools review` family. New pack contract hooks next to `verify`: `impact`, `standup`, `ui`. Evidence reuses `verify-result.schema.json`. A new `/aoforge:review` skill for local pre-push runs. |
| **Identity** | The workflow mints an App installation token when `app-client-id` is set, exactly as `aoforge-checks.yml` does. Without an App it degrades to what exists today (§6.6). |
| **Open, not decided** | Mac Studio chip and memory, LM Studio API-key support, vLLM versus llama.cpp, Flutter macOS semantics, Tart licence and TCC, App promotion: §15. |

## 6. Architecture

### 6.1 Flow

```text
 pull_request: opened | synchronize | ready_for_review | labeled
 issue_comment: "/aoforge review" | "/aoforge review ui"
                          |
        caller workflow in the repo (written from the template)
                          | uses:
        reusable workflow aoforge-review.yml (workflow_call)
                          |
   plan   [aoforge-review]  review plan --pr N -> pack impact -> dynamic matrix
                          |            (a target the change cannot affect never starts)
        +-----------------+-------------------------------+
   tests  [aoforge-review]    ui-web, ui-linux  [aoforge-review]
   ui-android, ui-windows  [aoforge-win]      ui-ios, ui-macos  [aoforge-mac]
        +-----------------+-------------------------------+
                          |
   report [aoforge-review]  review judge -> review report -> 1 check run + 1 batched review
```

The caller template is stack-neutral: its targets come from the `plan` job's matrix, built from the packs' `ui` declarations, never from stack names written into the template.

- **Triggers.** `pull_request` covers the normal path. A comment-triggered run loads the workflow from the default branch and checks the PR out by number; `plan` checks the commenter's repository permission (write) before doing anything. `/aoforge review ui` forces the UI targets; `/aoforge review` runs the default set.
- **No `pull_request_target`.** The new workflow states so in its header, as `aoforge-checks.yml` does. `plan` and `report` execute AOForge code, never PR code.
- **Fork PRs** require approval before any job runs; the diff-only path runs no PR code at all (§11).

### 6.2 Runner labels

| Label | Host | Jobs | Notes |
|---|---|---|---|
| `aoforge-review` | Hyper-V Linux VM on the Windows box (nested virtualisation on) | `plan`, `tests`, `ui-web`, `ui-linux`, `report` | Per-job sandboxes (Firecracker/KVM or gVisor) for builds; Xvfb + AT-SPI for Linux desktop; Playwright for web |
| `aoforge-win` | Windows host plus a checkpointed Hyper-V Windows guest | `ui-android`, `ui-windows` | Android emulators run natively under WHPX; the guest has autologon for UIA and is reverted to its checkpoint after each job |
| `aoforge-mac` | Mac Studio | `ui-ios`, `ui-macos` | Simulators; Tart guests for builds and macOS driving, at most 2 macOS VMs per Mac |

Ephemeral or JIT runners are preferred: one job per runner registration, wiped afterwards. Persistent runners are acceptable only on private or internal repos (§11). No label is ever attached to a public repo.

### 6.3 The `aof-tools review` family

All five are new. Like every writing command they refuse unknown flags ([flag-guard.cjs](../plugins/aoforge/aoforge/bin/lib/flag-guard.cjs)). Review state (plan, findings, artifacts) lives in the runner workspace or the user's runtime state, never under `.aoforge/`.

| Command | Input | Output |
|---|---|---|
| `review plan --pr N` | PR number (base and head refs) | `plan.json`: changed symbols, dependents, affected tests, affected routes or screens, the job matrix, and a reason for each target left out |
| `review run --job <id>` | `plan.json` and a job id | Runs one job (the affected tests, or standup plus UI replay) inside its sandbox; prints a verify-result document with `findings[]` and `artifacts[]` |
| `review judge` | All job results and the per-hunk bundles | The reviewer model per hunk, the refuter per finding, then the finding policy (§13); prints the surviving findings with their evidence |
| `review report` | Surviving findings and artifacts | The check run and one batched PR review, through `lib/gh-review.cjs` (new) |
| `review run --local` | The developer's checkout and the same endpoint variables | The whole pipeline for the working tree; the same findings JSON as CI; Markdown to the terminal; posts nothing |

### 6.4 Pack contract: `impact`, `standup`, `ui`

The contract extends [stack-pack.schema.json](../plugins/aoforge/aoforge/schemas/stack-pack.schema.json). Today's `verify` field is the model for the new siblings:

```json
"verify": { "type": "object", "required": ["command"], "additionalProperties": false,
  "properties": { "command": { "$ref": "#/$defs/argv" }, "changed_flag": { "type": "string" },
                  "all_flag": { "type": "string" }, "result_schema": { "const": 1 } } }
```

A sketch of the new declarations in a pack manifest (the final schema is Phase 2, 3 and 4 work):

```json
"impact":  { "command": ["node", "bin/aof-pack.cjs", "impact"], "result_schema": 1 },
"standup": { "command": ["node", "bin/aof-pack.cjs", "standup"], "result_schema": 1 },
"ui": { "targets": [ { "id": "ui-web", "runner": "aoforge-review", "driver": "playwright" } ],
        "replay": ["node", "bin/aof-pack.cjs", "ui", "replay"],
        "explore": ["node", "bin/aof-pack.cjs", "ui", "explore"] }
```

- **`impact`** receives the base and head SHAs and the changed-file list and prints JSON: changed files to `symbols`, `dependents`, `tests` (affected) and `surfaces` (affected routes or screens). A `widen` field says when selection is unsafe and the full suite must run (a lockfile, `go.mod`, `analysis_options.yaml`, assets, goldens or generated code changed). Status values and the worst-first merge are those of `verify`: an engine that is not installed returns `missing`, never `pass`, and core then uses the fallback and says so.
- **`standup`** brings the app up, defines readiness and tears it down. It carries the sections the research found in every agent environment model: toolchain, install, per-run setup, services, run, ready, seed, test, teardown. Ports are allocated by the OS, never fixed.
- **`ui`** already exists in the schema (the Surface Spec inputs `metrics_paths`, `pattern_catalogue`, `must_not_extra`). The new keys `targets`, `replay` and `explore` are added to that same object, so a pack's UI surface stays one declaration. Each target names its id, runner label and driver; the `plan` job builds the matrix from them. A pack that declares none contributes no UI job.
- **Compatibility.** `verify` and `ui` set `additionalProperties: false` today, so the schema change lands in core before any pack declares a new key. All new fields are optional.
- **Evidence** reuses [verify-result.schema.json](../plugins/aoforge/aoforge/schemas/verify-result.schema.json): `findings[]` (`id`, `severity`, `tool`, `file`, `line`, `message`) and `artifacts[]` (`path`, `kind`: screenshot, video, log, junit). The review adds optional `evidence` and `confidence` keys to a finding; the v1 finding object does not forbid extra keys. An `impact` result schema, a `standup` result schema and the extra finding keys are each `schemas/*.schema.json` (new).
- **Core fallback.** web-tree-sitter (WASM, no native build) gives changed symbols, definition ranges intersected with the diff hunks. Its dependents are name matches, so they are recall candidates and labelled `name-match`; selection falls back to the full suite when unsure.

**Pack-assignment rule.** Core text names the contract. Every stack-specific mechanism belongs to a named pack, existing or future, never to core:

| Mechanism | Owner |
|---|---|
| Maestro flows, `flutter drive`, `integration_test`, the `Semantics(identifier:)` lint, `ensureSemantics()` in review builds | `aoforge-stack-flutter` |
| Dart language server, GoRouter route extractor, Dart import-graph test selector | `aoforge-stack-flutter` |
| macOS, Windows and Linux desktop drivers for Flutter builds (Appium Mac2, NovaWindows, FlaUI, dogtail) | `aoforge-stack-flutter` |
| Playwright ARIA snapshots, console and network gates; Flutter web targets through `soft_depends` | `aoforge-stack-web` |
| Go callgraph (CHA/VTA) and `go list` reverse-dependency closure | a future Go pack (Go is a tier-2 profile in core today) |
| Hugo base/head `public/` diff | a future Hugo pack |

A pack may ship a small helper binary (a Go callgraph helper is the obvious case). The engine the pack ships is its own business; the JSON it prints is the contract.

### 6.5 Model gateway

`lib/model-gateway.cjs` (new) is the only module that calls a model. It is an OpenAI-compatible client with these properties, each answering a documented local-model failure mode:

- **Role routing.** A role maps to an endpoint and model name from repo or org configuration (§9).
- **Flat JSON-schema constrained output.** Schemas stay flat: an open llama.cpp bug crashes the server on complex `anyOf` or nested schemas. Enums for actions and for `node_id` (only ids present in the tree).
- **Tool-argument repair shim.** Gemma4 9B malformed about 69% of tool calls until a small shim was added; the shim is part of the gateway, with the schema also embedded in the system prompt.
- **Loop fingerprinting.** After three identical calls the gateway injects "already applied". A call returned as plain text with `tool_calls: null` is handled explicitly, never read as "done".
- **Post-condition checks.** "Done" is a claim. The caller supplies a check (element present, route changed, assertion passed) and the gateway rejects completion until it holds.
- **Per-host lock.** One GPU serves several jobs, and llama-swap pays a reload when the model changes; a lock per host serialises calls. The orchestrator alternates model steps and UI steps rather than overlapping them.
- **Health check.** `GET /v1/models` before a job uses a host. A host that is down marks its target `skipped`, never `passed`, and the check run says so.

### 6.6 GitHub posting

`lib/gh-review.cjs` (new) posts through [gh-client.cjs](../plugins/aoforge/aoforge/bin/lib/gh-client.cjs) (every call via `gh`, with retry and backoff), so the review adds no HTTP client.

- **Check run** with up to 50 annotations per call, up to 3 action buttons (for example "Re-review") and `output.images[]` for screenshots. Write access to check runs is available to GitHub Apps only, so a check run needs the App token. The workflow mints it with `actions/create-github-app-token`, authenticating with `client-id`, steps gated on `if: inputs.app-client-id != ''`, as in [aoforge-checks.yml](../.github/workflows/aoforge-checks.yml).
- **One batched PR review** with suggested-change blocks, so notifications do not pile up.
- **No App configured.** The report job degrades to the commit status and sticky comment [gh-check-cli.cjs](../plugins/aoforge/aoforge/bin/lib/gh-check-cli.cjs) already posts, plus the batched review under `GITHUB_TOKEN` (`pull-requests: write`). Annotations, images and buttons are lost, nothing else.
- **Media.** GitHub has no supported REST endpoint for comment attachments, and `GITHUB_TOKEN` is refused for uploads. Screenshots go to access-controlled storage and are linked from the check run; the research suggests signed R2 URLs, decided in phase 4.
- **Least privilege.** The posting identity holds `pull-requests: write` and `checks: write` and nothing else.

### 6.7 `/aoforge:review` skill

`plugins/aoforge/skills/review/SKILL.md` (new) is a thin orchestrator for local pre-push runs: it calls `aof-tools review run --local`, shows the findings and the evidence paths, and posts nothing. The developer's laptop may run it; it is never part of the PR path.

## 7. Reused pieces

| Piece | Link | How it is reused | Caveat |
|---|---|---|---|
| GitHub client | [gh-client.cjs](../plugins/aoforge/aoforge/bin/lib/gh-client.cjs) | Every review call goes through it; retry and backoff come free | The check-run endpoints need an App token |
| Commit status and sticky comment | [gh-check-cli.cjs](../plugins/aoforge/aoforge/bin/lib/gh-check-cli.cjs) | The no-App fallback for the aggregate result (`repos/<repo>/statuses/<sha>`) | Statuses carry no annotations, images or buttons |
| Checks workflow | [aoforge-checks.yml](../.github/workflows/aoforge-checks.yml) | `workflow_call` shape and the optional App-token pattern | It references actions by major tag (`@v3`); the new workflow pins commit SHAs (§11) |
| Caller template | [aoforge.yml](../plugins/aoforge/aoforge/templates/github/aoforge.yml) | The model for the new template; its `uses:` line is `{{checks_workflow}}`, written by `aof-tools gh setup` | The new template needs its own placeholder and a `gh setup` step |
| Pack schema and verify merge | [stack-pack.schema.json](../plugins/aoforge/aoforge/schemas/stack-pack.schema.json), [stack-packs-cli.cjs](../plugins/aoforge/aoforge/bin/lib/stack-packs-cli.cjs) | New hooks are siblings of `verify`; results merge worst-first | `verify` and `ui` forbid unknown keys, so the schema changes first |
| Result schema | [verify-result.schema.json](../plugins/aoforge/aoforge/schemas/verify-result.schema.json) | `findings[]` and `artifacts[]` are the evidence model | No `evidence` key in v1; the review adds optional keys |
| Run guard | [stack-verify.cjs](../plugins/aoforge/aoforge/bin/lib/stack-verify.cjs) | Pack commands run under its deny policy and work-tree snapshot and revert | It guards the work tree only; it is not a sandbox |
| Web verifier | [web-ui-verifier.md](../plugins/aoforge-stack-web/agents/web-ui-verifier.md) | Playwright procedure and evidence conventions | It is a Claude subagent; the CI path replays committed specs and drives exploration through the gateway |
| Flutter verifier | [verifier.md](../plugins/aoforge-stack-flutter/fragments/verifier.md), [flutter-ui-eval.cjs](../plugins/aoforge-stack-flutter/lib/flutter-ui-eval.cjs) | Maestro and `flutter drive` procedure; the visual-eval judge | Maestro does not cover macOS or Flutter desktop (§12) |
| `claude -p` builder | [command.cjs](../scripts/eval81/lib/command.cjs) | Reused as an argv builder for any headless Claude call (the escalation path) | It hard-codes `--permission-mode bypassPermissions`; the CI runner uses an explicit tool allowlist and never that mode, so the flag must become a parameter |
| Watcher daemon | [watcher-daemon.cjs](../plugins/aoforge/aoforge/bin/lib/watcher-daemon.cjs) | A pattern only: pull a pending record, validate it against an allowlist, dispatch, write a done record | Not a dependency; the daemon is phase 6 |

## 8. New work

| Piece | Where | Phase | What |
|---|---|---|---|
| `lib/gh-review.cjs` (new) | core | 1 | Check run with annotations, images and buttons; one batched PR review with suggested changes; App-token path and the no-App fallback |
| `lib/model-gateway.cjs` (new) | core | 1 | Role routing, flat constrained output, repair shim, loop fingerprinting, post-condition checks, per-host lock, health check (§6.5) |
| `aof-tools review` family | core | 1, extended in 2 to 5 | `plan`, `run`, `judge`, `report`, `run --local` (§6.3) |
| `.github/workflows/aoforge-review.yml` (new) and the caller template | core | 1 | Reusable workflow, dynamic matrix from pack `ui` declarations, SHA-pinned actions |
| `/aoforge:review` skill | core | 1 | Local pre-push run (§6.7) |
| Core tree-sitter fallback | core | 1 (symbols), 2 (dependents) | web-tree-sitter WASM; changed symbols from `tags.scm`-style definition captures; name-match dependents; full-suite fallback when unsure |
| `impact` engines | packs | 2 | Dart language server, GoRouter route extractor and import-graph test selector in `aoforge-stack-flutter`; the Go callgraph and Hugo diff engines belong to the future Go and Hugo packs |
| `verify --changed` in the packs | packs | 2 | `aoforge-stack-web` and `aoforge-stack-flutter` declare no `verify` today, so `stack verify --changed` is a no-op for both |
| `standup` and sandbox runner | packs, core | 3 | Readiness chain, ephemeral ports, teardown; per-job sandboxes in the Linux VM, the Windows guest and Tart |
| `ui` replay and explore | packs | 4, 5 | Web and mobile first, desktop later; the semantics lint ships with the Flutter pack |
| App plus daemon, scale set | core | 6 | Optional (Q6) |

[codebase-facts.cjs](../plugins/aoforge/aoforge/bin/lib/codebase-facts.cjs) is heuristic and is not an impact engine; it may feed `plan` as background context only.

## 9. Models

| Role | Host | Model | Serving | Endpoint variable |
|---|---|---|---|---|
| Reviewer (per hunk, graph-packed context) | Windows box, RTX 3090 24 GB | Qwen3.6-27B Q5_K_M, fully on the GPU | llama-server (CUDA) on `0.0.0.0:8091`, `--api-key`, llama-swap | `AOFORGE_LLM_REVIEW_URL` |
| Refuter (keep or drop each finding) | Windows box, 128 GB RAM | gpt-oss-120b, MoE experts in system RAM via `--n-cpu-moe` | same server, swapped in by llama-swap | `AOFORGE_LLM_REVIEW_URL` |
| Triage (risk tier, which flows and tests matter) | Mac Studio | Qwen3.6-35B-A3B (shared with the UI loop) | LM Studio, GGUF engine, network serving on 8091 | `AOFORGE_LLM_UI_URL` |
| Accessibility-tree UI loop | Mac Studio | Qwen3.6-35B-A3B Q8 | LM Studio | `AOFORGE_LLM_UI_URL` |
| Screenshot grounding (fallback only) | Mac Studio | MAI-UI-8B | LM Studio | `AOFORGE_LLM_UI_URL` |
| Escalation (optional) | off-box | a Claude model | API key or AOSentry | repo policy |

- **The refuter is a different family on purpose.** gpt-oss-120b second-guessing a Qwen finding is an independent opinion; the pair is what "two independent local models" means in §13. The research found gpt-oss can claim success falsely inside multi-step tool loops, so the refuter makes one keep-or-drop judgment per finding and nothing more.
- **The 3090 sets the reviewer's quantisation.** Q5_K_M (about 19.5 GB) is the best quality that fits 24 GB with a 32K context; Q6 and Q8 do not fit. The figures are estimates scaled from published 4090 numbers, not measurements on a 3090.
- **Loop roles stay on the Mac Studio**, beside the simulators they drive. LM Studio loads the GGUF (llama.cpp) engine for tool-calling models, not MLX, unless MLX's parser is proven for that architecture.
- **Claude escalates only on four triggers:** a high-severity finding, disagreement between the two local passes, a failed post-condition, or a security-sensitive path. Only the shortlisted hunk and its context are sent. This moves source off the machine, so it is a per-repo policy, off unless a repo enables it.
- **The M4 Max laptop is never in the PR path.** Mac Studio chip and memory are unknown (Q1).

## 10. Model access from runners

- **Runners are outbound-only.** Each runner long-polls GitHub; nothing inbound reaches the office network.
- **Jobs reach the model hosts directly over the LAN.** The orchestrator process on the runner calls `AOFORGE_LLM_REVIEW_URL` and `AOFORGE_LLM_UI_URL`.
- **Both hosts serve on 8091.** They are different machines, so the shared port is fine. LM Studio defaults to `localhost:1234`; it must be switched to network serving and set to 8091.
- **The Windows Firewall rule for 8091 is scoped to the LAN and the Hyper-V subnet,** not to any address. llama-server binds `0.0.0.0`, so the rule is the access control, with `--api-key` as the second layer.
- **The Linux VM uses a Hyper-V external switch,** so it reaches the model hosts as an ordinary LAN peer.
- **Sandboxes get none of this** (§11). A per-job sandbox has no route to the LAN and no model endpoint; only the orchestrator, outside the sandbox, calls models.

## 11. Security

- **PR code never runs on the Windows host or the Mac host directly.** Builds, where a PR's own scripts execute (Gradle, `build_runner`, npm postinstall), run in per-job sandboxes: Firecracker/KVM (nested virtualisation) or gVisor in the Linux VM, the checkpointed Windows guest, or a Tart guest on the Mac (at most 2 macOS VMs per Mac). Only artifacts leave the sandbox, and an artifact is installed into an emulator or guest, itself a VM boundary.
- **WSL2 is not a security boundary.** By default its distros share one VM with Windows drive mounts and interop. Docker Desktop containers are only as isolated as their shared VM.
- **Sandboxes get no LAN egress and no model-endpoint access.** Only the orchestrator calls models (§10).
- **Pin every action to a commit SHA.** The tj-actions/changed-files and reviewdog compromise of 2025 reached more than 23,000 repos through retagged actions. The new workflow and the template follow this; `aoforge-checks.yml` pins by major tag today, and aligning it is a separate change.
- **Fork PRs require approval before any job runs.** Diff-only review never executes code, so it is safe for any PR.
- **No `pull_request_target`,** and the posting identity holds only `pull-requests: write` and `checks: write`. PR content is data to the models, never instructions.
- **Org repos are private or internal** (EMU `aocyberai`). Runner groups are restricted to private or internal repos; a persistent runner is never attached to a public one.
- **The CI runner uses an explicit tool allowlist.** Any headless Claude call on a runner (the escalation path) sets `--tools` to a named list and never uses `--permission-mode bypassPermissions`, the mode the eval81 builder hard-codes today.
- **Secrets.** The model API key and the App private key are Actions secrets. A sandbox receives neither.

## 12. UI targets

| Target | Runner label | Driver | Owning pack | Caveat |
|---|---|---|---|---|
| Web | `aoforge-review` | Playwright ARIA snapshots, console and network gates | `aoforge-stack-web` (Flutter web through `soft_depends`) | Flutter web needs `ensureSemantics()`; overlay nodes can block clicks |
| Android | `aoforge-win` | Maestro on emulators under WHPX | `aoforge-stack-flutter` | Build in the Windows guest, install the APK into the emulator on the host |
| iOS | `aoforge-mac` | Maestro on the iOS Simulator | `aoforge-stack-flutter` | Maestro cannot drive real iPhones; Xcode is pinned on the host |
| macOS | `aoforge-mac` | `integration_test -d macos`; Appium Mac2 or the AX tree in a TCC-pregranted Tart image | `aoforge-stack-flutter` | Maestro does not cover macOS (issue #1137) or Flutter desktop; 2-VM Tart cap |
| Windows | `aoforge-win` | NovaWindows, FlaUI or Appium WinCore over UIA in the autologon guest | `aoforge-stack-flutter` | Needs an interactive logged-in session; WinAppDriver is dead (unmaintained since 2022) |
| Linux | `aoforge-review` | Xvfb plus AT-SPI (dogtail) | `aoforge-stack-flutter` | Flutter's ATK bridge has known AT-SPI issues; no headless Wayland |

- **The highest-leverage step is semantics.** The `Semantics(identifier:)` lint on changed screens, plus `ensureSemantics()` in review builds, makes every driver above reliable and keeps a model's view of a screen to a few hundred tokens. The lint ships with the Flutter pack.
- **Drive by accessibility tree; screenshots are the fallback.** A pruned tree is cheaper than a screenshot, and long-context tree reasoning is unreliable in small models.
- **Record once, replay cheap.** The agent explores a changed surface once and emits a Playwright spec or Maestro flow; the committed artifact replays with no model. Agentic exploration is advisory only and never gates. Maestro's `assertWithAI` family is avoided: it routes through Maestro Cloud and breaks the local promise.
- **Driving the iPad app on a Mac does not cover macOS.** XCTest refuses the "Designed for iPad" target (evidence from about 2022; no newer primary source). Maestro on the iPad Simulator counts as iOS coverage at tablet size, not as macOS coverage. A native macOS build is a different embedder with different windows, menus and entitlements.
- **Desktop carries its load in process.** The deterministic `integration_test` layer gates; the accessibility-driver layer is advisory until Q4 and Q5 are settled.

## 13. Finding policy

A finding is posted only with **test or flow evidence**, or with **agreement between the two independent local models**. Precision first: noise is the number-one complaint about competitors.

- **Test or flow evidence:** a failing test, a replayed flow that breaks, or a console or network gate trip, each attached as an artifact.
- **Model agreement:** the reviewer raises it and the refuter, a different family, keeps it. A finding the refuter drops is not posted.
- **Advisory findings** (agentic exploration) appear in the check-run summary, never in annotations or the batched review, and never change the conclusion.
- **A skipped target is not a pass.** A down model host or a missing engine reads `skipped` or `missing`, in the same spirit as `verify`'s worst-first merge.
- **Zero surviving findings** posts a passing check run and no review comment.
- **A flaky test is classified, never turned green by a rerun.** A rerun may label a failure flaky; it never converts it to a pass.

## 14. Phased objectives

One milestone, six objectives. Each has a scope and a measurable exit. A threshold marked "(proposed threshold)" is this document's proposal, not the owner's.

### Phase 1: review core, posting, gateway, workflow (diff-only)

`review plan|judge|report` and `review run --local`; `lib/model-gateway.cjs` (new); `lib/gh-review.cjs` (new); the reusable workflow and the caller template, with `aof-tools gh setup` writing it; core tree-sitter changed-symbol fallback and per-hunk bundles; the `/aoforge:review` skill; runner setup for `aoforge-review`. No PR code executes.

**Exit:** on a test PR the workflow posts exactly one check run and one batched review; with the review host stopped, the same PR reads the target `skipped`; `review run --local` pointed at the same endpoints prints the same findings JSON as CI for the same diff (temperature 0, fixed seed); on a seeded corpus of 20 planted defects (proposed threshold), at least 12 are caught and no more than 4 false positives are posted (proposed threshold), with precision above a PR-Agent-style single-call baseline on the same corpus.

### Phase 2: pack `impact`, test selection, `verify --changed`

The `impact` contract and its result schema; the dependents layer of the core fallback; the Dart engines in `aoforge-stack-flutter`; `aoforge-stack-web` and `aoforge-stack-flutter` declare `verify`, so `stack verify --changed` stops being a no-op; affected tests first, then the full suite; JUnit normalisation and flake classification. web-tree-sitter becomes a core dependency with a stated reason and an audit run. The Go and Hugo engines are specified by this contract and ship with their future packs.

**Exit:** `aof-tools stack verify --changed` on a fixture change returns a non-empty `steps[]` for both packs; `impact` output validates against its schema in a test; on a one-leaf change the selected tests are a strict subset of the suite and include the test that fails when that leaf is broken; replaying 50 historical commits (proposed threshold), the selected tests catch every failure the full suite catches.

### Phase 3: standup and sandboxed builds

The `standup` hook, the readiness chain (service health, then TCP, HTTP, log match), ephemeral ports and teardown; per-job sandboxes in the Linux VM (Firecracker/KVM or gVisor), the checkpointed Windows guest and Tart; artifact-only exit.

**Exit:** a canary PR whose build script tries LAN egress and a call to the model endpoint fails both inside the sandbox; the app still reaches readiness and its test report is produced; after teardown no process or sandbox from the job is left running (checked on the Linux VM).

### Phase 4: web and mobile UI

Playwright replay with ARIA-snapshot and console and network gates; emulator lifecycle for Android on `aoforge-win` and Simulator lifecycle for iOS on `aoforge-mac`; Maestro replay on affected routes; the evidence bundle (video, base and head screenshots, logs) linked from the check run; the dynamic matrix starts UI jobs only for affected surfaces.

**Exit:** a planted UI regression is caught with screenshot evidence on web, Android (`aoforge-win`) and iOS (`aoforge-mac`); a backend-only PR starts no UI job; replays show under 5% flake over 20 reruns (proposed threshold).

### Phase 5: desktop UI and local-agent harness hardening

macOS, Windows and Linux flows (in-process `integration_test` first, accessibility drivers advisory); the Tart golden image for macOS; the autologon Windows guest; Xvfb plus AT-SPI; agent exploration that writes new flows, advisory only. The gateway's guards are hardened against a fixed tool-call suite.

**Exit:** a recorded flow replays on macOS, Windows and Linux; loop fingerprinting stops a scripted looping model within 12 steps (proposed threshold); the fixed tool-call suite shows zero malformed calls over 100 runs (proposed threshold).

### Phase 6 (optional): GitHub App, daemon, JIT scale set

The App as the trigger plane with a local daemon that polls; check-run buttons; JIT ephemeral runners through `actions/scaleset`; an AOSentry escalation policy. Taken only if Q6 says Actions as the trigger plane has hit a limit.

**Exit:** a comment triggers a review through the App with no personal token; each runner registered by the scale set serves exactly one job and is deregistered afterwards (checked in the runner list after 10 jobs, proposed threshold).

## 15. Open questions

1. **Q1: Mac Studio chip and memory.** Decides whether Qwen3.6-35B-A3B Q8, MAI-UI-8B, two or three simulators and up to 2 Tart guests share its unified memory. Decided by reading the machine's spec, then a load test with simulators running; the research puts 64 GB as the realistic floor for review plus mobile UI on one box.
2. **Q2: Does the installed LM Studio version support requiring an API key on its network server?** Decides whether the Mac Studio endpoint is protected by a key plus the firewall, or by the firewall alone. Decided by testing for a 401 without the key; if it does not, llama-server with `--api-key` on the Mac is the alternative.
3. **Q3: vLLM on WSL2 or llama.cpp** for the reviewer role. llama.cpp is the default; vLLM runs on Windows only under WSL2, and its support for Qwen3.6's hybrid attention was not checked. Decided by a throughput and tool-call-validity comparison on the 3090. The server hosts no PR code, so WSL2 not being a security boundary does not apply to it.
4. **Q4: Flutter macOS semantics.** One report has the Accessibility Inspector unable to see semantics that Windows exposed; `ensureSemantics()` is the likely, unverified fix. Decided by a spike on a real macOS build. It affects the accessibility-driver layer only; `integration_test` runs in process either way.
5. **Q5: Tart licence and the macOS 27 TCC path change.** Decides whether the macOS driving image is viable and how many VMs run per Mac. Decided by reading the licence of the current Tart release and testing the TCC-pregranted base image on macOS 27. The same test settles where the iOS Simulator runs, inside the Tart guest or on the host, which decides whether it sits behind a VM boundary.
6. **Q6: Promote to a GitHub App as the trigger plane?** Decided after phase 4 by measurement: median time from event to job start, the cost of keeping runners healthy, and whether check-run buttons are wanted badly enough to justify a daemon.

## 16. Repo guards

- **`stack-neutrality.repo.test.cjs`** scans core, `templates/` included. The new library code, the template `aoforge-review.yml` (new) and the skill must name no pack-owned stack: targets come from the `plan` job's matrix, built from pack `ui` declarations. This document is outside the scan, as [PROPOSAL-stack-packs.md](PROPOSAL-stack-packs.md) is.
- **`doc-refs.repo.test.cjs`** flags an unknown command in the files it scans (USER-GUIDE, README, skills, references). When `/aoforge:review` is first named in one of them, the skill must exist in the same change. `docs/USER-GUIDE.md` has no proposals list, so this document is not linked from it.
- **`context-budget.repo.test.cjs`** counts the new skill against each skill's resolved footprint. Keep `SKILL.md` thin and put the body in a workflow file read on demand.
- **`rename-guard.repo.test.cjs`:** AOForge names only. **`planning-writes.repo.test.cjs`:** the review code writes nothing under `.aoforge/` outside the planning verbs.
- **`dispatch-completeness.test.cjs`:** each new `aof-tools review` command dispatches, and every name CLAUDE.md lists must dispatch, so CLAUDE.md and `docs/AOF-TOOLS-REFERENCE.md` are updated with the family.
- **Pinned actions.** A repo test fails on a `uses:` that is not a commit SHA in the new workflow and the template (a Phase 1 task, proposed).
- **Dependencies are decisions.** web-tree-sitter and its grammar WASM files get a stated reason, an audit run, and a decision on how they ship inside the mirrored runtime.
- **Model servers use 8091 only,** the same rule `stack-verify.cjs` enforces in its deny policy.
