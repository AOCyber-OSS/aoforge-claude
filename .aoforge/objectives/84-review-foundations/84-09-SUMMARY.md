---
objective: 84-review-foundations
job: "09"
subsystem: review-docs
tags: [docs, claude-md-budget, dispatch-completeness, changelog, tdd]
requires:
  - objective: 84-review-foundations
    provides: "84-01..08: the review CLI, contract 2, result schemas, config, vendored tree-sitter, boundary guard, CI pack loading"
provides:
  - "CLAUDE.md Core Tool Review bullet (`review plan|run|judge|report`) inside the context budget"
  - "`review` in the dispatch-completeness FLOOR"
  - "docs/AOF-TOOLS-REFERENCE.md Review bullet and updated Stack packs bullet (contract 2, status rank) and Validation bullet (W070)"
  - "CHANGELOG [Unreleased] entries for objective 84 (six Added, two Changed)"
affects: [85-review-engine, 87-review-workflow]
tech-stack:
  added: []
  patterns:
    - "A new family joins the dispatch FLOOR (RED) before its CLAUDE.md bullet exists (GREEN), so the documentation side is permanent"
    - "Budget room for a new CLAUDE.md bullet comes from trimming the position paragraph, never from the guarded lists"
key-files:
  created: []
  modified:
    - CLAUDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
    - plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs
key-decisions:
  - "The Review bullet says each subcommand exits 2 until its objective lands, so CLAUDE.md documents the family without describing behaviour objectives 85-92 have not built"
  - "The status-rank text in the Stack packs bullet is extended, not replaced: verify output stays contract 1 (`pass|fail|missing|error`), and `help.cjs` (outside this TRD) keeps the contract-1 wording that stays true for `stack verify`"
  - "The released 3.1.1 core's refusal message and this core's 'update AOForge core' message are documented separately, because the released core cannot say the latter"
  - "The upstream repository of the self-built grammar is named in VENDOR.json only; the docs say 'a pinned upstream commit'"
requirements-completed: [FND-07, FND-01]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 17min
completed: 2026-12-22
tokens_input: 5815451
tokens_output: 37007
tokens_cache_read: 5578035
tokens_cache_write: 237312
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 09: Review family docs and CLAUDE.md budget Summary

**The review family is documented where each reader needs it: one Core Tool bullet in CLAUDE.md (19,942 of 20,000 characters, 150 of 200 lines, `review` pinned in the dispatch FLOOR), the detail in `docs/AOF-TOOLS-REFERENCE.md`, the release notes in CHANGELOG, and the full suite is green apart from its two known failures.**

## Performance

- Duration: 17 min (started 2026-12-22T19:02Z, finished 19:19Z; the full suite took 12 min of it, held to that by W-3's 600 s limit)
- Tasks: 2 of 2
- Commits: 3 (RED, GREEN, docs) plus the final docs commit
- Files: 0 created, 4 modified

## Progress
- [x] Task 1: FLOOR, the CLAUDE.md bullet and the trim — 07aeb080 (RED), 38e39a6a (GREEN)
- [x] Task 2: reference doc, CHANGELOG and the full suite — 35e0cd8b

## Accomplishments

- `dispatch-completeness.test.cjs` FLOOR gained `'review', // objective 84`. RED proof: test 4 failed with `FLOOR names missing from CLAUDE.md/context-discipline.md prose: review` until the bullet existed.
- CLAUDE.md: the `Review` bullet sits after "Stack and merge driver". Size before: 149 lines, 19,986 characters. After: 150 lines, 19,942 characters (cap 200 / 20,000; the TRD's target was at most 19,950).
- What was trimmed (all in "Where we left off"): the objective 82 tier-outcome sentence (its record lives in that objective's files and STATE_ARCHIVE), "and milestone v1.6 is complete; no milestone is open" (stale) became "milestone v1.7 (PR review, objectives 83-92) is open", "on `main`" after the tag, and "and the newest decisions" became "newest decisions". Commands, Architecture command lists, hook lists and Conventions are untouched.
- `docs/AOF-TOOLS-REFERENCE.md`: a new Review bullet after the Stack packs bullet covering the subcommands, flags and value rules, exit codes (0, 1, 2), the `--out` rule, the boundary classes and how to add an entry, the CI pack-loading recipe (`mirrorCheckoutPacks`, `AOFORGE_STACKS_DIR`, `AOFORGE_CORE_LIB`, empty HOME), the `review.*` keys with defaults, W070 and the endpoint variable names, the impact and standup result schemas with finding `evidence`/`fingerprint`/`confidence`, the contract 2 hook shapes and `AOFORGE_REVIEW_*` variables, and the vendored tree-sitter with its re-vendoring command. The Stack packs bullet gained the new rank (`error > missing > skipped > fail > pass`, unknown as error), contract 2 and its compatibility and release rules, and the path-scanning neutrality guard. The Validation bullet names W070.
- CHANGELOG `[Unreleased]`: six `### Added` entries (review CLI skeleton, pack contract 2, result schemas, `review.*` config and W070, vendored tree-sitter with the self-built grammar, boundary guard and empty-HOME proof) and two `### Changed` entries (the status rank, the CLAUDE.md trim and FLOOR), each with its objective and a plain sentence on what it means for a user.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: FLOOR, bullet, trim (RED) | `node --test plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` | 1 (test 4: `review` missing) | PASS (expected failure) |
| 1: FLOOR, bullet, trim (GREEN) | `node --test dispatch-completeness.test.cjs context-budget.repo.test.cjs hook-inventory.test.cjs` | 0 (18 pass, 0 fail) | PASS |
| 1: size | `node -e "...CLAUDE.md length and lines"` | 0 (19942, 150) | PASS (at most 19,950 and 200) |
| 2: doc-refs | `node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs` | 0 (17 pass) | PASS |
| 2: full suite | `npm test` | 1 (15240 tests, 15191 pass, 2 fail, 47 skipped) | PASS for this TRD: both failures are the known pre-existing ones |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 07aeb080 | test(84-09): review joins the dispatch FLOOR |
| 1 GREEN | 38e39a6a | docs(84-09): Review family in CLAUDE.md within its budget |
| 2 | 35e0cd8b | docs(84-09): review family reference, contract 2 and CHANGELOG |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | 1 | 15240 tests, 15191 pass, 2 fail (both pre-existing, see Issues), 47 skipped, 723 s |
| docs | `node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs` | 0 | PASS |
| budget | `node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` | 0 | PASS |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` (`review` in FLOOR, no bullet) | 1 | FAIL (correct): `actual: ['review']` missing |
| GREEN | same command plus context-budget and hook-inventory, after the bullet | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (the Review bullet naming `review plan|run|judge|report` with CLAUDE.md within 200 lines and 20,000 characters; `review` in the FLOOR; the reference carrying the detail; CHANGELOG recording objective 84 with contract 2's compatibility rule and the rank change; the full suite)
- Gate failures: none caused by this TRD (the two failures below predate objective 84)
- `git diff 623f0c6b HEAD --stat -- package.json scripts/eval81 scripts/eval82` is empty: this TRD touched none of them. (`git diff main` is not empty for those paths, from the 3.1.1 release commits already on this branch's base, not from objective 84.)
- No home path, email, private host or address, or port 8080 in the added lines of CLAUDE.md, the reference or CHANGELOG (scanned on the diff).

## Files Created/Modified

- Modified: `CLAUDE.md`, `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`, `plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs`

## Decisions Made

See `key-decisions`. Objective 83 had not landed, so no merge with its lines was needed; when it does, its CLAUDE.md bullet, reference bullet and FLOOR entry join these and the budget is re-measured.

## Deviations from Plan

None - TRD executed exactly as written. Two small additions inside the files the TRD names: the Validation bullet in the reference names W070, and the Stack packs bullet records that the neutrality guard now scans file paths.

## Issues Encountered

The full run had two failures, neither in a file or code path this TRD or objective 84 touched:

- `stack-drafter-fleet.test.cjs` "trades: draft has no unaccepted conflict with the committed STACK.md" (committed `npx vitest --run` against draft `npm test`): fails identically at the wave base; reported by 84-01 through 84-08.
- `watcher-shell.test.cjs` W-3 `ShellSession({shell:"fish"}).dispatch()`: runs into its 600 s timeout where no fish shell exists.

This checkout has `node_modules`, so `aoforge-watch.test.cjs` and `handoff-e2e.test.cjs` passed here (the fresh-worktree failures recorded by 84-01 to 84-08 did not occur). `roadmap-reconcile.test.cjs` E2E1 passed on the full run.

## User Setup Required

None.

## Next Objective Readiness

- Objective 84 is complete: nine TRDs, FND-01 to FND-08 covered. Objectives 85-92 replace the `not_implemented` branches of `review plan|run|judge|report`, extend `SUBCOMMANDS` and `FLAG_SPEC.review` together (a parity test enforces it), and update the Review bullet in the reference as each subcommand lands.
- CLAUDE.md has 58 characters of headroom: the next addition to it has to come with an equal trim, or live in the reference.
- `help.cjs` still says `error > missing > fail > pass` for `stack verify`; it stays true for contract-1 verify output and is not extended here.

## Self-Check: PASSED

- FOUND: CLAUDE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs
- FOUND: 07aeb080, 38e39a6a, 35e0cd8b
- The `review plan|run|judge|report` span is in CLAUDE.md and `AOFORGE_STACKS_DIR` is in the reference
