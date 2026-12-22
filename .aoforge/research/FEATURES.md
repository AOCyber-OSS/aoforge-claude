# Feature Research

**Domain:** Local-first AI PR review (self-hosted runners, local models) added to AOForge
**Researched:** 2026-10-21
**Confidence:** MEDIUM. Competitor behaviour is HIGH-to-MEDIUM (prior survey, much of it vendor-written); GitHub API behaviours are from the spec and training knowledge and are flagged for phase-time verification; local-model cost/latency is LOW (no 3090 measurements exist, spec §9).

Scope: the prior competitor survey (`competitors.md`, 2026-10-21) and `docs/PROPOSAL-pr-review.md` (§5 decided, §14 phases) are taken as given. This file sorts capabilities into table stakes, differentiators and anti-features and phrases each as a testable behaviour for REQ-IDs. Phase numbers refer to spec §14.

## How a PR review capability typically works (baseline users carry in)

1. An event (PR opened/updated, or a comment command) starts a run.
2. The tool gathers context (diff only for PR-Agent/villesau; code graph for CodeRabbit/Greptile; plus test runs for Kramlipi).
3. A model produces findings; better tools run a verifier pass.
4. Output lands as a summary plus inline comments (a check run, if a GitHub App is used).
5. Re-pushes update the same output rather than adding a second copy.

Expectations users already hold, from the survey: stay quiet when nothing is wrong (HN 46766961, 2026-01: "doesn't always leave a comment" is praise); findings must not change randomly on each push (same thread); a `/command` re-run exists (PR-Agent `/review`, `@codex review`); a repo-level rules file steers the reviewer (REVIEW.md, `.kody/rules/`, AGENTS.md `## Code Review Rules`); dismissed suggestions do not return (Ellipsis, LaReview "Learning Patterns").

## Feature Landscape

### Table Stakes (Users Expect These)

| # | Feature (testable behaviour) | Why Expected | Complexity | Dependencies / Notes |
|---|---|---|---|---|
| TS-1 | Opening a PR (non-draft) in an opted-in repo starts a review with no human action; `ready_for_review` starts one for a former draft | Every competitor auto-reviews on open | LOW | Caller template `aoforge-review.yml` (new) beside `aoforge.yml` template; `aof-tools gh setup` writes it (spec §7) |
| TS-2 | Comment `/aoforge review` by a user with write permission re-runs the review; a comment from a non-writer does nothing and says why | PR-Agent, Codex, CodeRabbit all have a comment command | MEDIUM | `issue_comment` loads workflow from default branch; `plan` checks permission (spec §6.1). Security-sensitive: test the non-writer path |
| TS-3 | A new push (`synchronize`) supersedes any in-flight run for that PR (concurrency group cancels the stale run); the posted result always names the head SHA it reviewed | Stale results on old SHAs are confusing | LOW | Actions `concurrency` per PR number; report job refuses to post if head SHA moved |
| TS-4 | Draft PRs are skipped by default with a visible "skipped: draft" status, not silently | Cost control; every tool does this | LOW | Event payload `draft` flag; skipped must not read as pass (see TS-18) |
| TS-5 | Per-repo opt-in: nothing runs in a repo that has not installed the caller template/enabled config | Private-org rollout, privacy positioning | LOW | `gh setup` step; config key (see TS-22) |
| TS-6 | One check run per head SHA ("AOForge Review") with conclusion, counts by severity, list of skipped targets, and link to artifacts | Check run is the host-native place for a verdict; spec goal | MEDIUM | `lib/gh-review.cjs` (new); check runs need App token (spec §6.6); gh-client reuse |
| TS-7 | No-App degrade: without `app-client-id`, the same verdict appears as a commit status plus the existing sticky comment, and the batched review under GITHUB_TOKEN | aoforge-checks.yml already works this way; many repos will not have the App | LOW | Reuse `gh-check-cli.cjs`; annotations/buttons/images lost, nothing else |
| TS-8 | Findings appear as inline comments on the exact changed line in one batched PR review (not N separate comments) | Notification spam is a known complaint; batch is the norm in Copilot/CodeRabbit | MEDIUM | Single `POST pulls/{n}/reviews` with `comments[]`; comments must anchor to lines in the diff (LEFT/RIGHT, position vs line) — findings outside the diff must fall back to summary text, not error |
| TS-9 | Each finding has: severity, file:line, one-sentence claim, and the evidence that qualified it | Codex posts only P0/P1; Claude Code Review ranks; unlabeled findings get ignored | LOW | Extend `verify-result` finding with optional `evidence`/`confidence` keys (spec §6.4) |
| TS-10 | Zero surviving findings: passing check run, no review comment, no "LGTM" noise | Core silent-by-default goal (spec §13); HN praise for silence | LOW | `review report` branch; testable on a clean PR |
| TS-11 | Re-review of the same PR does not duplicate a finding already posted at the same location (stable finding id = hash of file, symbol/hunk anchor, rule, claim) | "False positives keep changing with each push" (HN 46766961) | MEDIUM | Needs finding-identity scheme and a way to read prior review comments back (`gh` API list comments; marker in comment body) |
| TS-12 | A finding whose code was changed/removed by a later push is marked resolved/outdated, not left dangling | Stale comments are noise | MEDIUM | Resolve via GraphQL `resolveReviewThread` or, if token cannot, edit comment to "resolved in <sha>". Permission needs verifying (LOW confidence on App vs GITHUB_TOKEN rights) |
| TS-13 | Ignore paths: generated code, lockfiles, vendored dirs, `*.g.dart`, `public/` are never sent to a model or commented on | Universal config in every tool; also saves local GPU time | LOW | Config glob list plus built-in defaults; interacts with `impact.widen` (a lockfile change widens tests but is not reviewed as prose) |
| TS-14 | Findings capped per review (default small, e.g. 10) with overflow summarized in the check run, ranked by severity | Alert fatigue; 50 annotations/call API ceiling | LOW | Check run annotations max 50 per request (spec §6.6); batch beyond with paging |
| TS-15 | Repo steering file: a repo-owned Markdown file (rules/focus/ignore) is read and applied | REVIEW.md, `.kody/rules/`, AGENTS.md all do this | MEDIUM | Reuse CLAUDE.md/AGENTS.md convention; prompt injection risk: read from base branch, not PR head, for fork/untrusted PRs |
| TS-16 | Local pre-push run: `aof-tools review run --local` (and `/aoforge:review`) prints findings as Markdown in the terminal, posts nothing | CodeRabbit CLI, LaReview, Kramlipi local binary | MEDIUM | Same pipeline as CI (spec goal 5); parity test: same diff, temp 0, fixed seed gives same findings JSON |
| TS-17 | Model host health check before a job: host down means the target reads `skipped` and the check run says so | Stated spec rule; false green is the worst failure for a gate | LOW | `GET /v1/models` in `model-gateway.cjs` (new); extends `verify` worst-first (`missing`/`skipped` never `pass`) |
| TS-18 | Skip/fail semantics are explicit: `skipped` (draft, host down, path-filtered, no engine), `neutral` (nothing to review), `success` (reviewed, no findings), `failure` only for evidence-backed findings or a broken pipeline | Users infer safety from green | LOW | Define mapping once in `review report`; branch protection should not be satisfied by a skipped run unless the repo opts in. Needs a decision: is review a required check? Recommend advisory by default |
| TS-19 | Diff-only path executes no PR code and is safe on any PR, including forks | Security baseline; no `pull_request_target` (spec §4, §11) | LOW (design), MEDIUM (verify) | Fork PRs need approval gate; action SHAs pinned (repo test proposed) |
| TS-20 | Diff-size handling: oversized PRs are chunked per hunk/file with a stated limit, never silently truncated; the summary says what was not reviewed | PR-Agent drops files to names only, by design; users distrust silent truncation | MEDIUM | Per-hunk bundles with graph/tree-sitter context (spec Phase 1); 32K context ceiling on 3090 reviewer |
| TS-21 | Review of a PR never writes to the branch or approves/requests-changes | Spec non-goal: no auto-fix commits, no approval | LOW | Review event is always `COMMENT`; test asserts it |
| TS-22 | Config surface under one namespace: enable, trigger set, severity floor, finding cap, ignore globs, model role endpoints, escalation policy, stack targets | Every tool has a config file; AOForge users expect `.aoforge/config.json` keys | MEDIUM | `config-get <key>` exists; new keys need template `config.json`, validation (`validate`), docs; endpoints themselves stay in runner env/Actions variables (secrets not in repo) |

### Differentiators (Competitive Advantage)

| # | Feature | Value Proposition | Complexity | Dependencies / Notes |
|---|---|---|---|---|
| D-1 | Evidence-gated posting: a finding is posted only with a failing test/replayed flow/console-network gate, or when reviewer and refuter (different model families) both keep it | Directly attacks the #1 complaint (noise); Kramlipi-style but open and local | HIGH | `review judge` + gateway; refuter on gpt-oss-120b with `--n-cpu-moe`; spec §13. Precision exit metric: >=12/20 caught, <=4 FP (proposed) |
| D-2 | Plan-aware review: when the PR links to an AOForge objective/TRD, the review checks the diff against that TRD's `must_haves` and requirement IDs and reports "delivered / not evidenced / out of scope change" per item | No competitor knows the plan; answers "does this PR deliver what it promised". Natural fit for AOForge's planning data | MEDIUM-HIGH | Depends on linked-issue mapping from `aoforge/linked-issue` check, `roadmap get-objective`, TRD frontmatter `must_haves`; `lib/review/` may depend only on CLI framework, gh-client, stack layer and packs (boundary rule), so plan reading needs a thin planning-read adapter; store mode vs local mode `.aoforge/` reads differ. Output as a separate "Plan coverage" section in the check run summary; must never fail a PR on model opinion alone (see D-2 rules below) |
| D-3 | Deterministic blast radius with no model: changed symbols, dependents, affected tests, affected routes/screens, with an explicit reason for each excluded target | CodeRabbit paywalls it ($72/dev/mo Advanced); no local tool offers it | HIGH | Core web-tree-sitter fallback (Phase 1/2) + pack `impact` hook (Phase 2); `name-match` dependents labelled as recall candidates; full-suite fallback via `widen` |
| D-4 | Dynamic matrix: a target the change cannot affect never starts (backend-only PR starts no UI job) | Saves scarce GPU/emulator time on a 2-box fleet | MEDIUM | `plan` job emits matrix from pack `ui.targets`; no stack names in template (stack-neutrality guard) |
| D-5 | Affected tests run first, then full suite; flaky failures classified (fail-then-pass on same SHA labelled flaky, never converted to pass) | Kramlipi pattern; trust in the gate | MEDIUM-HIGH | Pack `verify --changed` (Phase 2); JUnit normalisation; `verify-result` artifacts `junit` |
| D-6 | UI evidence bundle: base-vs-head screenshots, video, logs linked from the check run for a failing flow | Reviewer sees the regression without checking out the branch; Meticulous-style | HIGH | Phases 3-4; media hosting is unresolved (no REST attachment endpoint; signed R2 URL decided in Phase 4); `output.images[]` needs App token |
| D-7 | Record once, replay cheap: exploration emits a committed Playwright spec/Maestro flow; CI replays with no model | Deterministic gate; avoids the "agent decides assertions at merge time" irreproducibility called out in survey | HIGH | Packs `ui.replay`/`ui.explore`; agentic exploration is advisory only |
| D-8 | Advisory lane: exploratory/agentic findings shown in the check summary only, never as annotations and never changing the conclusion | Lets weak signals exist without noise | LOW | Severity/lane field on finding; reporter routes by lane |
| D-9 | Incremental re-review: on `synchronize`, review only hunks changed since the last reviewed SHA, carrying forward unchanged findings by stable id | Cuts local-GPU latency (see cost table) and matches user expectation "don't re-litigate what I did not touch" | MEDIUM-HIGH | Needs last-reviewed-SHA stored in the check run output or a hidden marker in the review body; force-push breaks `before..after` ancestry, so fall back to merge-base diff plus id matching (see force-push below). Incremental still re-runs affected tests since dependents can change |
| D-10 | Force-push handling: if `before` is not an ancestor of new head, treat as a full re-review keyed by finding id; findings whose anchors still match stay, others are resolved | Rebase-heavy workflows are common; naive incremental breaks | MEDIUM | Depends on D-9 and TS-11/TS-12; `git merge-base --is-ancestor` check in `plan` |
| D-11 | Config-less learning from dismissals: a finding marked resolved/"won't fix" by a human (thread resolution or a `/aoforge ignore` reply) is suppressed on later pushes, and optionally written to a repo-local suppression file | Ellipsis, LaReview do it; strongest anti-noise lever after precision | MEDIUM (suppression by id/rule) to HIGH (generalising) | Start with explicit suppress list keyed by finding id/rule+path (deterministic). Do not fine-tune or auto-write rules in v1. Needs reading thread state (GraphQL) |
| D-12 | Escalation policy: Claude (or AOSentry) consulted only on four triggers, only on the shortlisted hunk, off by default per repo | Keeps source local while allowing a safety valve | MEDIUM | Spec §9; `claude -p` builder with `--permission-mode` parameterised, explicit `--tools` allowlist; a privacy-moving setting, so config must be explicit and logged in the check run ("escalated N hunks") |
| D-13 | Parity of local and CI output (same findings JSON) | Developers trust local run predicts CI | MEDIUM | Needs deterministic settings; phase-1 exit |
| D-14 | Runs entirely without Claude Code in CI (plain `aof-tools`); packs/runtime loaded from a checkout path | Required for runners; no per-seat or per-review fee | MEDIUM | `--packs-dir`/`AOFORGE_PACKS_DIR` (verify `stack-packs.cjs` today); SessionStart hooks do not run in CI |
| D-15 | Cost transparency: check run reports wall time per role/model, hunks reviewed, hunks skipped, escalations | Flat-cost local pitch needs visible proof; answers cost anxiety (Greptile $30 to $500+) | LOW | Gateway already sees calls; print in summary |
| D-16 | Stack-pack extensibility: a new pack adds impact/standup/ui engines without core change | Core stays language-neutral | HIGH (initial contract) | Spec §6.4 schema change lands in core first |

#### Plan-aware review rules (D-2)

- Input: linked objective/TRD ids, each `must_haves` truth/artifact/key-link, requirement IDs.
- Output per item: `evidenced` (a test, file or symbol in the diff matches), `not evidenced`, or `unclear`. Never `failed` from a model alone.
- A must_have with a mechanical check (file exists, symbol exported, grep pattern) is checked by code, not a model; model only covers prose truths. This reuses the philosophy of `verify objective-evidence`.
- Scope creep: files changed that no TRD `files_modified` mentions are listed as "outside plan" informational, not as findings.
- No link found: say "no plan linked" in the summary; do not guess a plan.
- Plan coverage is advisory (summary lane) in v1; promote to gating only after precision is measured.

### Anti-Features (Commonly Requested, Often Problematic)

| Feature | Why Requested | Why Problematic | Alternative |
|---------|---------------|-----------------|-------------|
| Auto-approve / request-changes / block merge from model opinion | "Save reviewer time" | Models reach about 50% F1 at best (spec §2); false blocks destroy trust; spec non-goal | Always `COMMENT` event; check run advisory by default; a failing test is the only thing that may mark `failure` |
| Auto-fix commits pushed to the branch | Codex, Bugbot, Kramlipi offer it | Spec non-goal; writes to author's branch; widens attack surface | Suggestion blocks inside the batched review that the author applies |
| Posting every model guess, with a "nitpick" label to soften | More coverage looks thorough | The #1 complaint (1 in 10-20 comments useful, HN 46348957) | Evidence gate (D-1); small cap (TS-14) |
| Style/lint nitpicks from the LLM | Familiar from CodeRabbit | Duplicates formatters/analyzers already in `stack verify`; floods PR | Let existing linters/gates own style; model reviews behaviour |
| PR summaries/walkthrough/poem/diagram on every PR | Competitor parity (CodeRabbit, PR-Agent `/describe`) | Not the stated problem; consumes scarce GPU time; adds noise | Optional later; the check-run summary is the only prose by default |
| Several overlapping AI reviewers/commenters per PR | Coverage | Noise multiplies (pyor.review, CodeAnt) | One check run, one review; re-run edits in place |
| Re-running a failed test until green | Flake hygiene | Hides real failures | Classify flaky (spec §13); never convert to pass |
| `pull_request_target` or running PR code on the host runners | Needed for secrets on fork PRs / simplicity | Known compromise class; AI review bots explicitly affected from 2026-11-02 default change | `pull_request` and comment trigger; sandboxes for builds |
| GitHub-hosted runners / cloud-only models in v1 | Lower setup | Violates privacy positioning; adds data egress | Self-hosted; Tailscale/Access later if needed (non-goal) |
| Agentic UI assertions that decide pass/fail at merge time | "AI QA" | Irreproducible results (survey, totalshiftleft) | Record once, replay; agent exploration advisory |
| Maestro `assertWithAI` family | Easy assertions | Routes via Maestro Cloud; breaks local promise | Accessibility-tree / deterministic assertions |
| Screenshot-first UI driving | Looks natural | Costlier than accessibility tree and unreliable in small models | Tree-first; screenshot fallback |
| Learning that silently rewrites rules or fine-tunes on dismissals | "It gets smarter" | Opaque, hard to audit, drifts | Explicit, reviewable suppression entries (D-11) |
| Per-review pricing/usage meter | Industry trend | Contradicts flat local cost | Wall-time/call counts only (D-15) |
| Posting secrets or PR content into prompts as instructions | Convenience | Prompt injection from PR text | PR content is data; steering file read from base branch |
| Review of every file including generated/lockfile | Completeness | Wasted GPU, noise | Ignore globs (TS-13) |
| Inline confidence percentages | Seems honest | Local model self-reported confidence is uncalibrated; users anchor on numbers | Show evidence kind (`test`, `flow`, `two-model`) and lane (gating/advisory) instead of a score |

## Category detail by requested topic

### Trigger UX

| Behaviour | Class | Complexity | Notes |
|---|---|---|---|
| Auto on opened/synchronize/ready_for_review | Table stakes | LOW | spec D1 |
| `/aoforge review`, `/aoforge review ui` | Table stakes | MEDIUM | write-permission check; comment acknowledged with a reaction or a brief reply so users know it started |
| Label trigger (`labeled`, e.g. `aoforge-review-ui`) | Table stakes-lite (spec lists `labeled`) | LOW | Use as force-UI or opt-in-per-PR; name the labels in config. Never attach runner labels to public repos |
| Re-run button on check run | Differentiator (needs App) | MEDIUM | check-run `actions` up to 3 buttons; handled via `check_run.requested_action` event; no-App users use the comment command or GitHub's own "Re-run" |
| Draft handling | Table stakes | LOW | skip with visible status; `/aoforge review` on a draft runs anyway (explicit intent) |
| Force-push | Differentiator | MEDIUM | D-10 |
| Incremental re-review only of new commits | Differentiator | MEDIUM-HIGH | D-9; a `/aoforge review full` variant forces a full pass |
| Concurrency/cancel superseded run | Table stakes | LOW | TS-3 |

### Review output

| Behaviour | Class | Complexity | Notes |
|---|---|---|---|
| Check run summary | Table stakes | MEDIUM | TS-6 |
| Inline check-run annotations (max 50 per request) | Table stakes with App; absent without | MEDIUM | Annotations are not PR conversation comments and cannot be replied to or resolved; therefore the batched review is the actionable surface and annotations a second view. Avoid doubling every finding in both places at full verbosity |
| Batched review with suggestion blocks | Table stakes | MEDIUM | Suggestion only when the fix is a contiguous single-hunk replacement; multi-line suggestions need start_line/line range |
| De-duplication across pushes | Table stakes | MEDIUM | TS-11 |
| Resolving stale comments | Table stakes (expected), Differentiator (done well) | MEDIUM | TS-12 |
| Severity | Table stakes | LOW | Small closed set (e.g. high/medium/low) mapped to annotation levels (failure/warning/notice); floor configurable |
| Evidence links | Differentiator | MEDIUM | Links to artifact (test log, junit, replay video); private-repo media storage is open |
| Screenshots/video | Differentiator | HIGH | D-6; fall back to textual evidence when no storage configured |
| Confidence | Anti-feature as number; keep as evidence kind | LOW | see anti-features |

### Noise control

| Behaviour | Class | Complexity | Notes |
|---|---|---|---|
| Precision-first gate | Differentiator (core value) | HIGH | D-1 |
| Severity floor, finding cap | Table stakes | LOW | TS-14, TS-22 |
| Ignore paths | Table stakes | LOW | TS-13 |
| Per-repo rules/suppression file | Table stakes | MEDIUM | TS-15; suppression list D-11 |
| Learning from dismissals | Differentiator | MEDIUM-HIGH | D-11 explicit suppression first |
| Silent when clean | Table stakes | LOW | TS-10 |

### Test and UI evidence presentation

- Failing test: test name, failure message, JUnit link, and why the test is related (from `impact`: "selected because it covers `X`"). Table stakes for a tool that runs tests. MEDIUM.
- Passing/skipped matrix in the check summary: which targets ran, which were skipped and why. Table stakes. LOW.
- UI: base/head screenshot pair, short video, ARIA snapshot diff, console/network gate output. Differentiator. HIGH, depends on standup (Phase 3) and sandboxed builds.
- Link, do not inline, large media; inline only small images through `output.images[]` (App only).

### Plan-aware review

See D-2 and rules above. Complexity MEDIUM-HIGH; value high for AOForge users specifically; depends on linked-issue mapping, planning reads in both local and store mode, and TRD `must_haves` schema.

### Local pre-push parity

- Same pipeline and findings JSON (D-13), Markdown to terminal, nothing posted. Table stakes for this product since spec goal 5. Parity limits: local run may lack the sandboxes and mobile/desktop runners; it must label targets it could not run as `skipped`, not omit them.
- Local run uses the developer's endpoint variables; the M4 Max laptop is never in the PR path but may call the LAN endpoints.
- Uncommitted vs committed: default to the diff against merge-base including the working tree; flag if staged vs unstaged matters (open design point).
- `/aoforge:review` is a thin wrapper; CLI is the source of truth (context-budget guard).

### Config surface (per-repo opt-in)

Recommended keys (names indicative; final in requirements): `review.enabled`, `review.triggers` (pull_request/comment/label), `review.draft`, `review.severity_floor`, `review.max_findings`, `review.ignore[]`, `review.rules_file`, `review.targets` (allow/deny list from plan), `review.advisory` (lane behaviours), `review.required` (whether skip counts as pass for branch protection), `review.escalation.{enabled,triggers}`. Endpoint URLs and API keys live in runner env/Actions variables/secrets, never in the repo. Complexity MEDIUM: new keys require template, validation, docs and `dispatch-completeness`/`doc-refs` guard updates. Unknown keys must be rejected, in keeping with the flag-guard approach.

### Failure and skip semantics

| Situation | Required behaviour |
|---|---|
| Review host down | target `skipped`, check run states which and why; never `success` for that target |
| Engine/pack missing | `missing`, same worst-first merge as `verify` |
| Model returns malformed output after repair | job error, reported; not a clean pass |
| Posting fails (rate limit/permission) | retry via gh-client backoff, then fail the report job loudly; never silently drop findings |
| Runner offline / queued forever | GitHub shows pending; document that a required check would block, so review is advisory by default |
| Timeout | `timed_out`/`skipped`, partial results listed |
| Flaky test | labelled flaky; does not turn the check green |

Complexity LOW-MEDIUM; high leverage on trust.

### Cost and latency expectations on local models

Expectations are for planning and should be measured in Phase 1 (LOW confidence; spec §9 notes the 3090 figures are estimates scaled from 4090 data).

| Item | Expectation | Source / confidence |
|---|---|---|
| Hosted peers | Bugbot 90% of runs under 3 minutes (vendor claim, 2026-06); Claude Code Review about 20 minutes, $15-25 per review (2026-03, secondary); PR-Agent single call about 30 seconds | competitors.md; MEDIUM |
| Local diff-only review, small PR | Minutes, scaling with hunk count (one reviewer call per hunk plus one refuter call per finding); a per-host lock serialises calls | Spec §6.5; LOW |
| Model swap cost | llama-swap reload between reviewer and refuter adds seconds to tens of seconds per swap; batch all reviewer calls, then all refuter calls | Spec §9; LOW, measure |
| Large PRs | Cap hunks reviewed; report the rest as not reviewed (TS-20) | design |
| Tests/UI | Dominated by build/emulator time, not the model; tests run in parallel with review where hardware differs | spec §6.1 |
| Marginal cost | Zero per review (electricity); queueing is the real cost, since one GPU serves all repos | Differentiator over per-review pricing |
| Latency target | Set a user-facing budget (propose: diff-only result in under 10 minutes for a typical PR) and a timeout; verify in Phase 1 | proposed |

## Feature Dependencies

```
Model gateway (health, schema output, repair)
    └──requires──> Role endpoints configured (runner env)
        └──enables──> Reviewer pass ──> Refuter pass ──> Finding policy (D-1)

Diff + per-hunk bundles (tree-sitter changed symbols)
    └──requires──> Runtime/packs loadable from checkout in CI (D-14)

Finding identity (stable id)
    ├──enables──> De-dup across pushes (TS-11)
    ├──enables──> Resolve stale (TS-12)
    ├──enables──> Incremental re-review (D-9) ──> Force-push fallback (D-10)
    └──enables──> Dismissal suppression (D-11)

Batched review + check run posting (gh-review.cjs)
    ├──requires──> gh-client
    ├──requires──> App token (annotations, images, buttons) / else status+sticky fallback
    └──enhances──> Evidence links (D-6)

Pack impact hook ──enables──> Dynamic matrix (D-4) ──enables──> affected tests (D-5) ──enables──> evidence-gated findings (D-1)
Pack standup + sandbox ──enables──> UI replay (D-7) ──enables──> screenshots/video (D-6)

Plan-aware review (D-2)
    └──requires──> linked-issue mapping + TRD must_haves reader
    └──enhances──> check run summary (advisory lane D-8)

Local pre-push (TS-16) ──requires──> same pipeline as CI (D-13)

Label/auto/draft triggers ──independent──> comment trigger (needs permission check)
Required-check status ──conflicts──> skip-as-pass (must be resolved by TS-18 policy)
Incremental review ──conflicts──> naive full-run tests (tests must still run on dependents)
```

### Dependency Notes

- **De-dup, resolve, incremental and suppression all need one finding-identity scheme.** Design it in Phase 1 even though only de-dup ships first; retrofitting changes posted comment markers.
- **Annotations/images/buttons require the App token**; the table-stakes core (batched review, status, sticky comment) must work without it.
- **Plan-aware review reads `.aoforge/` planning data** that, in store mode, lives in GitHub issues/wiki or a cache; CI checkout may not contain it. Confirm the read path in a research spike; this is the main unknown for D-2.
- **Tree-sitter fallback quality bounds D-3** before packs exist; `name-match` dependents must be labelled and full-suite fallback honoured.
- **Rerun/re-review depends on the concurrency design** (TS-3); two overlapping runs would double-post.

## MVP Definition

### Launch With (v1: spec Phase 1, diff-only)

- [ ] TS-1, TS-2, TS-3, TS-4, TS-5 triggers, permission check, concurrency, draft skip, opt-in
- [ ] TS-6 to TS-10 check run, no-App fallback, batched review with severity/evidence, silent when clean
- [ ] TS-11 stable finding id and de-dup (design the id; ship de-dup)
- [ ] TS-13, TS-14, TS-15, TS-20, TS-22 ignore paths, cap, steering file, large-diff handling, config keys
- [ ] TS-16 local run with parity
- [ ] TS-17, TS-18, TS-19, TS-21 skip semantics, fork safety, no approvals
- [ ] D-1 (two-model agreement path only), D-8 advisory lane, D-13, D-14, D-15 summary of cost
- [ ] D-2 plan-aware review in a minimal advisory form (mechanical must_have checks plus a "plan linked / not linked" line), if the planning read path is confirmed; otherwise first item of v1.x

### Add After Validation (v1.x)

- [ ] TS-12 resolve stale threads, once finding ids are proven stable
- [ ] D-9/D-10 incremental and force-push, after Phase 1 latency is measured
- [ ] D-11 dismissal suppression
- [ ] D-3/D-4/D-5 impact, dynamic matrix, affected tests (Phase 2)
- [ ] Re-run button (needs App), D-12 escalation policy

### Future Consideration (v2+)

- [ ] D-6/D-7 UI evidence, replay, exploration (Phases 3-5); media hosting decision
- [ ] D-2 model-judged prose must_haves promoted to gating
- [ ] App + daemon (Phase 6), generalised learning from dismissals

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---------|------------|---------------------|----------|
| Auto/comment trigger, concurrency, draft skip | HIGH | LOW-MEDIUM | P1 |
| Check run + batched review + no-App fallback | HIGH | MEDIUM | P1 |
| Silent-when-clean, cap, severity, ignore paths | HIGH | LOW | P1 |
| Skip/host-down semantics | HIGH | LOW | P1 |
| Stable finding id + de-dup | HIGH | MEDIUM | P1 |
| Two-model agreement gate | HIGH | HIGH | P1 |
| Local pre-push parity | HIGH | MEDIUM | P1 |
| Config keys / per-repo opt-in | MEDIUM | MEDIUM | P1 |
| Plan-aware review (advisory) | HIGH (AOForge-specific) | MEDIUM-HIGH | P1/P2 (depends on planning read spike) |
| Resolve stale comments | MEDIUM-HIGH | MEDIUM | P2 |
| Incremental + force-push | MEDIUM-HIGH | MEDIUM-HIGH | P2 |
| Dismissal suppression | MEDIUM | MEDIUM | P2 |
| Blast radius + dynamic matrix + affected tests | HIGH | HIGH | P2 |
| Escalation policy | MEDIUM | MEDIUM | P2 |
| UI evidence bundles | HIGH | HIGH | P2/P3 |
| Re-run button | LOW-MEDIUM | MEDIUM | P3 |
| Learning/generalisation | LOW | HIGH | P3 |

## Competitor Feature Analysis

| Feature | CodeRabbit | PR-Agent / Kodus (OSS) | Claude Code Review / Codex | Kramlipi / LaReview | Our Approach |
|---------|-----------|------------------------|---------------------------|---------------------|--------------|
| Trigger | auto + comment commands | Action/webhook, `/review` | App, `@codex review` | Action; local app | Action on self-hosted runners + `/aoforge review` + local CLI |
| Output | summary, inline, walkthrough | single comment/inline | ranked comments; P0/P1 only (Codex) | receipt/inline | one check run + one batched review, silent when clean |
| Noise control | config, learnings | Kody rules, AST context | verifier agents (<1% incorrect, vendor claim); REVIEW.md | Learning Patterns (LaReview) | evidence/two-model gate, caps, suppression |
| Blast radius | Advanced tier | none | partial (agents) | none | deterministic `impact` hook |
| Runs tests/app | no | no | no (Greptile TREX beta) | tests (Kramlipi) | tests, standup, UI replay |
| Plan awareness | no | no | no | no | TRD must_haves / requirement IDs |
| Local/private | SaaS | self-host | SaaS | local | local models, LAN only |
| Cost model | per seat | free + tokens | $15-25 per review / credits | free local tier | flat, no per-review fee |

## Sources

- `/Users/justin/dev/pr-review-research/research_notes/Local AI PR review tool/competitors.md` (2026-10-21): CodeRabbit, Greptile, Claude Code Review, Copilot, Bugbot, Codex, Kodus, Ellipsis, PR-Agent, LaReview, Kramlipi; HN threads 46766961 (2026-01), 46348957, 50059523 (2026-10); pyor.review, CodeAnt (noise); vendor-written, treat benchmarks as biased.
- `/Users/justin/dev/aoforge-claude/docs/PROPOSAL-pr-review.md` (2026-10-21): §5 decisions, §6 architecture, §13 finding policy, §14 phases.
- Milestone brief `MILESTONE-CONTEXT.consumed.md` (2026-10-21): plan-aware review, review path without Claude Code, CI pack-loading gap.
- GitHub API behaviours (50 annotations per request, check-run actions, review comments with suggestion blocks, `resolveReviewThread`, check-run write for Apps): taken from the spec (§6.6) and training knowledge; not re-verified this session. MEDIUM/LOW; verify in the posting objective against GitHub docs.
- Not verified: thread-resolution permissions for GITHUB_TOKEN vs App; whether `.aoforge/` planning data is present in a CI checkout in store mode; local-model latency on the 3090 (spec: estimates only).

---
*Feature research for: local-first AI PR review in AOForge*
*Researched: 2026-10-21*
