---
objective: quick-45
job: "01"
subsystem: docs
tags: [proposal, pr-review, self-hosted-runners, local-models]
requires: []
provides: ["docs/PROPOSAL-pr-review.md: design spec for the AOForge PR-review capability"]
affects: [next milestone (/aoforge:milestone new)]
tech-stack:
  added: []
  patterns: []
key-files:
  created: [docs/PROPOSAL-pr-review.md]
  modified: []
key-decisions:
  - "ui hook: the existing `ui` object in stack-pack.schema.json (Surface Spec inputs) gains targets/replay/explore keys instead of a second top-level key"
  - "Phase 1 context is changed symbols and per-hunk bundles (tree-sitter fallback); dependents, tests and surfaces start in phase 2"
  - "Go and Hugo impact engines are specified by the contract and ship with future Go and Hugo packs; this milestone delivers the Dart engines in aoforge-stack-flutter"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: false
  test_pairing: true
duration: 25min
completed: 2026-10-21
---

# Quick 45 TRD 01: PR review proposal Summary

**Design spec for a local-first AOForge PR-review capability: self-hosted-runner workflow, `aof-tools review` family, `impact`/`standup`/`ui` pack hooks, model gateway, six measurable phases.**

## Performance

- Duration: about 25 min
- Completed: 2026-10-21
- Tasks: 2 of 2
- Files modified: 1 (`docs/PROPOSAL-pr-review.md`, 340 lines)

## Progress
- [x] Task 1: Write docs/PROPOSAL-pr-review.md — 25c5bb1d
- [x] Task 2: Check paths, names and guards, then commit — 25c5bb1d

## Accomplishments

- Wrote `docs/PROPOSAL-pr-review.md` (340 lines, sections 1-16 in order, header Status `design, awaiting review`, Date 2026-10-21).
- The three owner decisions (trigger/execution, local-first models, code home) are stated as decided in section 5; alternatives appear only in Non-goals and Open questions.
- Every fact of the brief's SECURITY, MODEL ACCESS, UI TARGETS and FINDING POLICY sections is in the doc; all 18 spot-check tokens appear.
- Six phases, each with an `**Exit:**` line that is a command result, a count or an observable check-run state; proposed thresholds are marked.
- No `docs/USER-GUIDE.md` change: it has no proposals list.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Write the proposal | `wc -l` prints 340 (300-450); `rg -n '^#{1,3} '` lists sections 1-16 in order; `rg -c '\*\*Exit'` prints 6; `rg -n 8080` prints nothing; header matches | 0 | PASS |
| 2: Check, then commit | `node check-paths.cjs` prints `checked 38 path refs`; name check prints `no legacy names`; 18 brief tokens present; `aof-tools commit` returned `committed: true`; one commit since BASE touching one file | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 and 2 (the doc is one file; Task 2 is verification plus the single commit the plan specifies) | 25c5bb1d | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test` on stack-neutrality, rename-guard, doc-refs, planning-writes repo tests | 0 | PASS (60 pass, 0 fail, same as BASE) |

Run after the commit. The full `npm test` was not run, as the plan allows for a docs-only change.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (line count and header, section order, decisions as decided plus brief facts, path checker exit 0, no 8080 / legacy names / core-stack leakage, guards 60/60 and one doc-only commit)
- Gate failures: None
- Path check: 38 path refs checked, none missing without `(new)`. The cited report exists at `/Users/justin/dev/pr-review-research/reports/Local AI PR review tool.md`.

## Files Created/Modified

- Created: `docs/PROPOSAL-pr-review.md`

## Decisions Made

- The `ui` hook is added as new keys (`targets`, `replay`, `explore`) inside the existing `ui` object, because `ui` is already a schema field (see Deviations).
- Phase 1 includes the tree-sitter changed-symbol fallback and per-hunk bundles (the report puts it in its phase 1); dependents, tests and surfaces are phase 2.
- Without an App, the report job falls back to the commit status plus sticky comment (`gh-check-cli.cjs`) and the batched review under `GITHUB_TOKEN`; the check run needs the App token. This keeps phase 1 usable before an App exists.
- Claude escalation is off unless a repo enables it.

## Deviations from Plan

None - TRD executed as written. The items below are disagreements between the plan or brief and the repository, found while writing, and handled in the doc rather than silently.

**Brief versus repository (reported, not auto-fixed):**

1. **`ui` already exists.** `stack-pack.schema.json` has a `ui` field today (`metrics_paths`, `pattern_catalogue`, `must_not_extra`, the Surface Spec inputs), while the plan and brief describe `ui` as a new sibling of `verify`. The doc extends the existing object. Both `verify` and `ui` set `additionalProperties: false`, so the doc also states that the schema change lands in core before any pack uses a new key.
2. **`aoforge-checks.yml` does not pin SHAs.** It references `actions/create-github-app-token@v3` by major tag, while the brief says to pin all actions to SHAs. The doc says the new workflow pins SHAs and aligning the older file is a separate change.
3. **The eval81 builder hard-codes `--permission-mode bypassPermissions`** (`scripts/eval81/lib/command.cjs` line 50). The doc states the CI runner uses an explicit tool allowlist and that reuse means making the flag a parameter.
4. **`git status` is not only `?? amp`.** `.aoforge/quick/45-write-pr-review-proposal-doc/` is also untracked; that is the orchestrator's job directory, not part of the commit.

**Facts moved to Open questions or left to a later decision because the sources did not settle them:**

- Mac Studio chip and memory (Q1), LM Studio API-key support (Q2), vLLM versus llama.cpp (Q3), Flutter macOS semantics (Q4), Tart licence and macOS 27 TCC (Q5), App promotion (Q6): the brief's six.
- Added inside Q5: where the iOS Simulator runs (inside the Tart guest or on the host), which decides whether it sits behind a VM boundary. The sources do not say.
- Left to phase 4 design, noted in section 6.6: where review screenshots are hosted (the report suggests signed R2 URLs; the owner has not chosen).
- Left to phase 2, noted in section 16: how web-tree-sitter and its WASM grammars ship inside the mirrored runtime. Core has one dependency today (`node-pty`).
- The triage model is not named in the brief; the doc uses the report's Qwen3.6-35B-A3B (shared with the UI loop).

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

The six phases and their exits can go into `/aoforge:milestone new` as objectives without re-reading the research. Open: Q1-Q6 in section 15.

## Self-Check: PASSED

- FOUND: `/Users/justin/dev/aoforge-claude/docs/PROPOSAL-pr-review.md` (340 lines)
- FOUND: commit 25c5bb1d on `docs/pr-review-proposal`; `git log 0517fc3f..HEAD` shows exactly this one commit; `git show --stat` lists only the doc
- Guard tests: 60 pass, 0 fail
