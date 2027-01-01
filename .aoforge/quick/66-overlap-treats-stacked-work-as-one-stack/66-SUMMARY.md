---
quick: 66
title: Overlap treats stacked work as one stack and runs in an old-layout checkout (#208)
subsystem: overlap
tags: [node, cli, git, github]
provides: ["overlap lists stacked work as stacks, not conflicts", "a stack does not hide two worktrees editing the same uncommitted file", "overlap runs in an old-layout checkout and warns", "the text report shows warnings", "skills load in an old-layout checkout (#207)"]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/overlap/stacks.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/stacks.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/score.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/report.cjs
    - plugins/aoforge/aoforge/bin/lib/legacy-layout-guard.cjs
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - docs/USER-GUIDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/MIGRATING-TO-AOFORGE.md
    - CHANGELOG.md
key-decisions:
  - "Nothing is stacked on a trunk branch (main, master or the resolved base), under either rule"
  - "overlap is exempt from the legacy-layout guard: none of its modules writes a planning tree"
  - "The text report prints every warning (10 without --all), not only the layout one"
  - "A stacked pair with a shared uncommitted file gets a sequence bundle the lower unit owns: never one-pr or ledger-batch"
  - "state digest --raw and roadmap digest --raw report the old layout on stdout and exit 0; nothing else changes"
requirements-completed: []
verification:
  gates_defined: 5
  gates_passed: 5
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 38min
completed: 2027-01-01
---

# Quick 66: Overlap treats stacked work as one stack and runs in an old-layout checkout (#208)

**`aof-tools overlap` reports a chain of PRs or commits as one stack, still flags two worktrees editing one file inside it, and neither it nor any skill fails in a checkout that has only the old planning directory.**

## Progress

- [x] Task 1: Stacks. `519c04f3` (test), `e81b0abf` (feat)
- [x] Task 2: Old-layout checkout for overlap. `524644ac` (test), `25e944d2` (fix)
- [x] Task 3: Docs. `e970b414`
- [x] Task 4 (follow-up): A stack does not hide a live collision. `f4f6a906` (test), `5d31740c` (fix)
- [x] Task 5 (follow-up): Skills load in an old-layout checkout (#207). `c4808998` (test), `4674c337` (fix)

## Accomplishments

- New pure module `overlap/stacks.cjs`: PR-base chains and commit ancestry, with trunk and parked-on-base guards and cycle safety.
- At most one bounded, read-only `git rev-list` per repo; a failure warns and falls back to PR bases.
- Report and JSON gain `stacks` (version stays 1); `--for` filters it. The text heading is `Stacks (<n> pairs)`.
- Worktree units carry `dirty_files`; a stacked pair sharing one is also a conflict on exactly those files. `approve` handles it (inbox notices and a ledger wait on the lower unit's owner).
- `overlap` added to `EXEMPT_COMMANDS`; one layout warning, first in the list.
- The two load-time digest commands print the layout message and exit 0.
- Real aodex data, after task 1 (read-only, `--no-local --repo AOCyberAI/aodex`): all 6 pairs among PRs 2147, 2153, 2157, 2158 are stacks via `pr-base`, none is a conflict. The real chain is longer: 2118 <- 2137 <- 2147 <- 2153 <- 2157 <- 2158 <- 2164.

## Does overlap write a planning tree?

No, by reading every fs write in the overlap modules. They write the overlap state dir and, for `schedule install`, a LaunchAgent plist. No overlap module resolves the planning root; its `.aoforge` references are reads. Not checked: what the external `aoforge-ledger` binary writes.

## Task Evidence

Pass/fail per test file, before and after each fix.

| Task | File | Before | After |
|---|---|---|---|
| 1 | overlap/stacks.test.cjs | 0/1 (module not found) | 12/0 |
| 1 | overlap/assemble.test.cjs | 10/1 | 11/0 |
| 1 | overlap/score.test.cjs | 6/2 | 8/0 |
| 1 | overlap/local-reader.test.cjs | 18/3 | 21/0 |
| 1 | overlap/git-fixtures.test.cjs | 6/0 (fixture test) | passed in the full run |
| 1 | overlap/report.test.cjs | 5/1 | 6/0 |
| 1 | overlap/run.test.cjs | 9/3 | 12/0 |
| 2 | legacy-layout-guard.legacy.test.cjs | 25/2 | 27/0 |
| 2 | overlap/run.test.cjs | 12/1 | 13/0 |
| 2 | overlap/report.test.cjs | 6/1 | 7/0 |
| 4 | overlap/score.test.cjs | 8/1 | 9/0 |
| 4 | overlap/local-reader.test.cjs | 21/2 | 23/0 |
| 4 | overlap/assemble.test.cjs | 11/1 | 12/0 |
| 4 | overlap/report.test.cjs | 6/1 | 7/0 |
| 4 | overlap/run.test.cjs | 13/1 | 14/0 |
| 4 | overlap/approve.test.cjs (`AOFORGE_HUMAN` unset) | 9/1 | 10/0 |
| 4 | overlap/unit-fixtures.test.cjs | 1/1 | 2/0 |
| 5 | legacy-layout-guard.legacy.test.cjs | 31/3 | 34/0 |
| 5 | context-budget.repo.test.cjs | 6/1 | 7/0 |

Final runs on `4674c337`, `AOFORGE_HUMAN` unset:

- All `overlap/*.test.cjs`: 291/291.
- Every layout test file (legacy-layout-guard, legacy-layout-adopt-path, planning-layout, planning-layout-detect, doctor check 27, hooks planning-layout), context-budget, state-digest, doc-refs (repo and unit), rename-guard, overlap-surfacing, dispatch-completeness: 273/273.

## TDD Evidence

| Task | RED commit | GREEN commit |
|---|---|---|
| 1 | `519c04f3` | `e81b0abf` |
| 2 | `524644ac` | `25e944d2` |
| 4 | `f4f6a906` | `5d31740c` |
| 5 | `c4808998` | `4674c337` |

## Files Created/Modified

See the frontmatter; also the overlap fixture files and the existing overlap tests.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

Tasks 1 to 3:

- Trunk exclusion applies to both rules, stricter than the job's guard, so PRs based on `main` never stack onto a main checkout.
- The reachable-from-base guard applies to ancestry only; a declared PR base does not look at heads.
- Existing assertions changed for the new contract: score.test case 12 expects `stacks: []`; local-reader.test case 9 allows `rev-list`.
- report.test's fixture deps now stub `readSeen`/`recordSeen`: with warnings shown, its unwritable fake home added a line.
- `docs/AOF-TOOLS-REFERENCE.md` updated too (not in the job's file list): its JSON fields and module list would have been stale.

Tasks 4 and 5:

- `git ls-files` is added to the reader's read-only list. Status names a new directory only, so without it two different new files in one directory would collide, and a staged file would not match the same file untracked.
- The bundle for a stacked collision is always a sequence and the lower unit owns it. The old ranking could propose that the upper land first, or a batch of two PRs that are already stacked.
- `output()` calls `process.exit` straight after its write, so the report path writes stdout and returns instead, as the `overlap` arm does.
- One sentence each added to `docs/USER-GUIDE.md` and `docs/MIGRATING-TO-AOFORGE.md`, which said these commands always refuse.

General:

- Some test runs passed several files at once with `--test-concurrency=1`, and used `env -u AOFORGE_HUMAN`, still through `heavy --light`.
- Source edits were mostly made with scripts through Bash, so the edit gate was only exercised by a few doc edits (allowed).

## Limits

- A live collision needs uncommitted changes in two local worktrees. One side uncommitted and the other side committed to the same file is treated as normal stack work, as specified.
- A unit whose PR file list was cut off counts as medium confidence, so a one-file collision there is `info` (hidden without `--all`).
- The claim/submit check line says `files <paths>` without saying they are uncommitted.
- Ordinary conflicts still use `files`, where a new directory is one entry (`dir/`), so two unstacked worktrees adding different files to it are still reported as sharing it. Unchanged behaviour.
- All stacked pairs are listed, including ones that share nothing.
- With `--for`, chains are built from the filtered pairs, so a mid-chain subject can show as separate lines.
- Ancestry needs a local head; GitHub-only data uses PR bases.
- Only the PRs read can link a chain (aodex: 50 of 57 open PRs), so an unread middle PR would split it.
- A promotion PR (for example `staging` into `main`) is stacked with the PRs based on `staging`, unless `staging` is the repo's resolved base branch. Not tested.
- `help.cjs` text for `overlap` does not mention stacks.

## Issues Encountered

- `approve.test.cjs` case 11 is not hermetic: it inherits `AOFORGE_HUMAN` from the shell. Pre-existing, left for the coordinator.
- AOForge 3.7.0: `limit-heavy.js` rewrites `heavy --light node --test` after auto mode has reviewed the call, and auto mode then sometimes gives no verdict ("a hook changed this call's input after auto mode reviewed it"): 6 of 7 parallel test calls, and one single call later. Re-issuing exactly the rewritten input once worked each time.
- Slot waits of 0m04s to 0m38s while other sessions' Go jobs held the slots. One wait message reads "0/1 held by nobody (another waiter is ahead)".
- The overlap report said "as of last fetch 43 h ago" although `origin/main` held a merge made minutes earlier. Cause not investigated.
- After context compaction the SessionStart routing directive (route through `/aoforge:quick`, `/aoforge:micro`) appeared in this executor's context.
- `aof-tools tokens stamp quick-66` is refused (`invalid TRD id "quick-66" (expected <objective>-<NN>, for example 57-03)`), so this summary has no token fields.

## User Setup Required

None.

## Next Objective Readiness

- `fix/207-digest-no-project` was merged into `origin/main` (PR #212) during this run, so this branch is no longer stacked on unmerged work.
- Not verified: ancestry or live collisions on real aodex worktrees (real-git tests only); before/after conflict counts on the same aodex data (the job's 257/196 are not comparable with the GitHub-only run); a skill actually loading in Claude Code in an old-layout checkout (its load-time commands were run through `sh`); `overlap sweep`, `approve` and `schedule` against real services; the full `npm test`.

## Self-Check: PASSED
