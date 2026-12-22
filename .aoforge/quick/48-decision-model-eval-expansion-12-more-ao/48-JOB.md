---
objective: quick-48
trd: "00"
type: standard
wave: 1
depends_on: []
files_modified:
  - scripts/eval-decide/run.cjs
  - scripts/eval-decide/README.md
  - scripts/eval-decide/REPORT.md
  - scripts/eval-decide/lib/score.cjs
  - scripts/eval-decide/lib/score.test.cjs
  - scripts/eval-decide/lib/contract.cjs
  - scripts/eval-decide/lib/registry.cjs
  - scripts/eval-decide/lib/privacy.cjs
  - scripts/eval-decide/lib/check.cjs
  - scripts/eval-decide/lib/ask.cjs
  - scripts/eval-decide/lib/runner.cjs
  - scripts/eval-decide/lib/report.cjs
  - scripts/eval-decide/lib/baselines.cjs
  - scripts/eval-decide/lib/state-summary-evidence.cjs
  - scripts/eval-decide/lib/state-trd-quality.cjs
  - scripts/eval-decide/fixtures/routing.cjs
  - scripts/eval-decide/fixtures/bash.cjs
  - scripts/eval-decide/fixtures/diff.cjs
  - scripts/eval-decide/fixtures/auto-continue.cjs
  - scripts/eval-decide/fixtures/override-intent.cjs
  - scripts/eval-decide/fixtures/no-progress.cjs
  - scripts/eval-decide/fixtures/context-relevance.cjs
  - scripts/eval-decide/fixtures/summary-evidence.cjs
  - scripts/eval-decide/fixtures/trd-quality.cjs
  - scripts/eval-decide/fixtures/model-tier.cjs
  - scripts/eval-decide/fixtures/change-size.cjs
  - scripts/eval-decide/fixtures/review-triage.cjs
  - scripts/eval-decide/fixtures/secret-vs-fixture.cjs
  - scripts/eval-decide/fixtures/interactive-fallback.cjs
  - scripts/eval-decide/fixtures/todo-dedupe.cjs
autonomous: true
requirements: [Q48-01, Q48-02, Q48-03, Q48-04, Q48-05]
must_haves:
  truths:
    - "`node scripts/eval-decide/run.cjs --check` validates 15 use cases (routing, bash, diff and 12 new ones) with zero network calls and exits 0. Each new use case has 40-55 hand-labelled cases, meets the class floors its fixture declares, has at least 25% hard cases and a one-line why per case"
    - "Every use case with an AOForge heuristic has a baseline row that calls today's code from this checkout, and a hybrid:<model> row whose abstain condition is written in the fixture and in REPORT.md"
    - "scripts/eval-decide/REPORT.md (committed) holds the tables for all 15 use cases from one real run of clef-flash, clef, tev1, tev1:0.8b and nimble at --repeat 3 (accuracy with Wilson CI, FP/FN, Brier, ECE, p50/p95 warm latency, failures, flips) and a recommendation per use case (adopt <model> / hybrid / keep the heuristic / do not use) with its reason and the CI caveat"
    - "No fixture holds an email address outside example domains, the git user's name, a home-directory path, a pre-rename name, a token-shaped literal, a private IP or host outside the allowlist, or a private repository or org name, and every real excerpt was read once for privacy before the freeze; no gold label came from a model; labels were frozen by a blind audit before any model saw a new case"
    - "`node --test 'scripts/eval-decide/lib/*.test.cjs'` passes with no network; the rename and reconcile repo guards pass; nothing under scripts/eval81 or scripts/eval82 changes; package.json is unchanged"
  artifacts:
    - path: scripts/eval-decide/REPORT.md
      provides: "per-use-case tables and recommendations for 15 decision points"
    - path: scripts/eval-decide/lib/score.cjs
      provides: "repeat collapse, per-group scoring, hybrid combination, flips, the pre-registered decision rule"
    - path: scripts/eval-decide/fixtures/
      provides: "15 fixture modules under one contract (lib/contract.cjs)"
  key_links:
    - from: scripts/eval-decide/run.cjs
      to: scripts/eval-decide/fixtures/
      via: "lib/registry.cjs discovers fixtures/*.cjs; run.cjs names no fixture"
      pattern: "registry"
    - from: scripts/eval-decide/REPORT.md
      to: scripts/eval-decide/results/q48-final/
      via: "run.cjs --report <run dir> --write REPORT.md renders the gitignored run records"
      pattern: "--report"
---

# Quick 48: decision-model eval expansion (12 more AOForge decision points)

This file is the INDEX of quick 48 and has no tasks of its own. Execute the eleven TRD files beside it, by wave. Each TRD
is self-contained (contract, rules, verify commands), and each writes its own `48-NN-SUMMARY.md` draft. 48-10, the
last, also writes the roll-up, which is saved as the quick task's summary.

## Resolved configuration

```
Planning quick-48
  Kind: plugin (from PROJECT.md)
  Work: feature  <- INHERITED from PROJECT.md default_work; run as a spike per the orchestrator's constraint
                    (unit tests only for new pure math; no test needs Ollama; npm test stays fast)
  Defaults (from defaults-table): tdd=strict, depth=comprehensive, model=quality
    security_isolation=n/a, outside_in=false, test_list_first=required, fixture_strategy=generators
    back_compat=none, tdd_default=strict
  Constraints honoured: no_llm_test_data (gold by hand from source and outcome, never from a model; blind audit
    before the run), no_property_based_default, no_gherkin_layer
```

## Waves

| Wave | TRD | Work | Files it owns |
|---|---|---|---|
| 1 | [48-01](48-01-TRD.md) | Foundation: score.cjs (test-first: collapse, flips, hybrid, per-group scoring, RULE v1), fixture contract, lazy registry, privacy scan, `--check`/`--show [--blind]`/`--probe-length`, dispatcher run.cjs, the 3 quick 47 fixtures on the contract | run.cjs, lib/{score,score.test,contract,registry,privacy,check,ask,baselines}.cjs, fixtures/{routing,bash,diff}.cjs |
| 2 | [48-09](48-09-TRD.md) | Runner (resumable, chunked, pinned to a commit) and report (hybrid rows, flips, RULE verdict, metrics.json, generated region); README | lib/runner.cjs, lib/report.cjs, README.md |
| 2 | [48-02](48-02-TRD.md) | auto-continue, override-intent (message text from transcripts) | fixtures/auto-continue.cjs, fixtures/override-intent.cjs |
| 2 | [48-03](48-03-TRD.md) | no-progress, context-relevance (tool-call sequences from transcripts) | fixtures/no-progress.cjs, fixtures/context-relevance.cjs |
| 2 | [48-04](48-04-TRD.md) | summary-evidence (SUMMARY excerpts rebuilt from git; several criteria per request) | fixtures/summary-evidence.cjs, lib/state-summary-evidence.cjs |
| 2 | [48-05](48-05-TRD.md) | trd-quality (TRD digests rebuilt from git, incl. versions job-checker sent back) | fixtures/trd-quality.cjs, lib/state-trd-quality.cjs |
| 2 | [48-06](48-06-TRD.md) | model-tier, change-size (choice; gold from recorded outcomes) | fixtures/model-tier.cjs, fixtures/change-size.cjs |
| 2 | [48-07](48-07-TRD.md) | review-triage, secret-vs-fixture | fixtures/review-triage.cjs, fixtures/secret-vs-fixture.cjs |
| 2 | [48-08](48-08-TRD.md) | interactive-fallback, todo-dedupe | fixtures/interactive-fallback.cjs, fixtures/todo-dedupe.cjs |
| 3 | [48-11](48-11-TRD.md) | Harness fixes: the `for 48-11` items from the wave-2 SUMMARYs, unit tests, `--check` over all 15; a no-op with a SUMMARY when nothing is reported | run.cjs, lib/ (the 48-01 and 48-09 modules), README.md |
| 4 | [48-10](48-10-TRD.md) | Fixture-only preflight, one privacy read of every real excerpt, blind label audit (6 per use case, 8 for auto-continue and override-intent) and freeze, the real run (5 models x --repeat 3 x 15 use cases, chunked), REPORT.md with recommendations | REPORT.md (+ audit fixes to the 12 new fixtures) |

Wave 2 has eight TRDs and runs at most three executors at a time (`max_concurrent_agents` 3). Batches: 48-09, 48-02
and 48-03; then 48-04, 48-05 and 48-06; then 48-07 and 48-08. 48-09 goes first so its smoke run can surface any
foundation bug early. Every wave-2 executor lists harness defects under `for 48-11` in its SUMMARY; 48-11 (wave 3)
fixes them, then 48-10 (wave 4) runs on a harness with no known defect and edits fixtures only. Splitting the 12 use cases
into one or two per TRD keeps each executor near 40% context; four per executor would not.

48-10 runs for 3.5 to 4.5 hours (about 10,500 requests) in foreground chunks of 7 minutes, each under `caffeinate -i`.
If its executor stops part-way, re-spawn 48-10. It skips Task 1 when `results/q48-final/audit.json` exists, and the
runner resumes from the records on disk.

48-10 can return a checkpoint in two places:
- a harness defect found in its preflight: re-run 48-11 on it, then re-spawn 48-10;
- after chunk 5, when the projected total wall time is over 8 hours: decide whether to continue, then re-spawn 48-10
  with "projection approved" in its prompt.

This quick task has 11 TRDs. `verify trd-pre`'s limit of 10 TRDs applies to objectives; it does not run on quick
drafts.

## Parallel execution on one checkout (wave 2)

The executors share ONE git index on branch `docs/pr-review-proposal`, with no worktrees. So:
- Run `exec-context check --repo <REPO_ROOT> --base <BASE>` WITHOUT `--id`. With `--id` and `--base`, it claims the
  checkout and refuses a sibling on a shared index (SHARED INDEX, issue #98).
- Commit only your own files: `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`. Never run
  `git add -A`, `git add .` or `git commit -a`. Never stage `amp`, which is untracked in the repo root and not ours.
- If a commit fails on `index.lock`, wait 5 s and retry, at most 5 times. Never delete the lock.
- Always pass `--cases <yours>` to `run.cjs --check`, `--show` and `--probe-length`. A sibling's half-written fixture
  must not fail your check.
- Never edit run.cjs or the 48-01 lib modules, or another TRD's files. If the contract blocks you, write it in your
  SUMMARY under `for 48-11`, and work around it inside your own files.
- Write and commit your gold labels before you run `--show` with `--with-baseline`. Plain `--show` hides the
  baseline so the heuristic's answer cannot steer a label.
- Probe both small models (`--probe-length --models tev1,tev1:0.8b --cases <yours>`) and shorten every case it lists
  (1,900 tokens or more) until it exits 0.

Use-case names are fixed; they are file names and the registry's report order: `auto-continue`, `override-intent`,
`no-progress`, `context-relevance`, `summary-evidence`, `trd-quality`, `model-tier`, `change-size`, `review-triage`,
`todo-dedupe`, `interactive-fallback`, `secret-vs-fixture`.

## Hybrid rows and the decision rule

A baseline answer per question carries `abstain: true` when the heuristic gave its default without firing. The
`hybrid:<model>` row keeps every fired answer and takes the model's answer where the heuristic abstained. Each
fixture states its abstain condition in one line, and REPORT.md prints it.

The verdict per use case comes from RULE v1 (lib/score.cjs), fixed in wave 1 before any run:
- margin 0.05; errSlack 0.02 on the error the use case's COST names; lowSlack 0.10;
- maxFailRate 0.02; maxFlipRate 0.05; the p95 latency budget per use case; defaultAccept 0.85 where AOForge has no
  heuristic.
REPORT.md may deviate from a verdict only by saying so, with the number behind it.

## Requirements (quick-local)

- Q48-01: one runner for any number of use cases: repeats, hybrids, flips, privacy check, chunked resumable runs, REPORT generator (48-01, 48-09)
- Q48-02: 12 new hand-labelled use cases, each with a baseline where AOForge has a heuristic (48-02 .. 48-08)
- Q48-03: real data first (transcripts, SUMMARYs, VERIFICATIONs, TRDs, todos, git history), trimmed and scrubbed (48-02 .. 48-08)
- Q48-04: one real run of all five models at --repeat 3 over 15 use cases (48-10)
- Q48-05: REPORT.md with a recommendation and CI caveat per use case (48-10)

## Rules every TRD repeats

- Gold labels come from the documented intent of the code and from the real outcome. The executor writes them by hand
  from source and records. No model ever writes, labels or paraphrases a case, and no model is run on a new case
  before the 48-10 audit freezes the labels (wave 2 may use only `--check`, `--show` and `--probe-length`, which
  prints token counts only). Drop a case the rule does not settle. The labels are agent-written from rules and recorded
  outcomes, and REPORT.md says so: there is no independent human review.
- This repository is mirrored publicly (`.github/workflows/oss-mirror.yml`). Excerpts are trimmed to the minimum and
  carry no emails, personal names, home paths or secrets. Names of other repositories, clients, products and hosts
  become placeholders. `--check` scans every fixture's source and cases for emails, the user name, home paths, tokens,
  pre-rename names, hosts outside its allowlist, private IP ranges and private names (the other ~/dev repository
  names and the org slug, built at scan time). Token-shaped values are synthesised with the original's shape and assembled at run time.
- A commit SHA a new fixture pins must be an ancestor of `main` (`git merge-base --is-ancestor <sha> main`).
- tev1 and tev1:0.8b take at most 2048 prompt tokens. A state is at most 3,500 characters, and state plus questions
  is at most 5,000; `--check` enforces both. Every case stays under 1,900 tokens on both tev1 models, a margin
  `--probe-length` checks.
- Port 8080 is never used. No Ollama model is pulled or removed. Nothing under scripts/eval81 or scripts/eval82,
  package.json or package-lock.json is edited.
