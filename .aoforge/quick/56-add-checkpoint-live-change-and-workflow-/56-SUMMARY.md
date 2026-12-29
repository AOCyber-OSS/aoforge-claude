---
quick: 56
status: complete
commit: d1660d82
---

# Quick 56 Summary: checkpoint:live-change and workflow.auto_decisions

## Progress
- [x] Task 1: Failing tests (2176ae64)
- [x] Task 2: The checkpoint and the setting (60fc7372)
- [x] Task 3: Docs and the full suite (11cb30b5)

## What changed
- **`checkpoint:live-change`:** defined in `references/checkpoints.md`. It waits for the user in interactive, yolo and autonomous runs. `executor.md`, all three branches of `execute-objective.md`, planner, job-prompt, trd-spec, auto-behaviors and unattended-operation carry it.
- **`workflow.auto_decisions`** (default true): when false, the executor and Branch 2 stop at `checkpoint:decision`. Added to config.cjs, the template and the 0001 flat-to-nested map.
- **Code sites:** no change needed. Estimate, calibration, trd-pre-check and verify job-structure match `checkpoint` by prefix; decision-queue does not enumerate types. Test 15 pins `classifyTask` and job-structure.
- **Docs:** CHANGELOG `[Unreleased]`, USER-GUIDE.

## Test results
- **Targeted:** 231 pass, 0 fail (new test, config, 0001, context-budget, stack-neutrality, build-cell-reads, executor-token-stamp, doc-refs, builtin-audit, ui-spec-skill-contract).
- **Full `npm test`:** 16113 tests, 16061 pass, 2 fail, 50 skipped.
  - `stack-drafter-fleet` "trades": `test: committed npx vitest --run vs draft npm test`. Same conflict at base.
  - `watcher-shell` W-3 (fish): the `fish` child hung (fish 4.10.0) until I ended it, so the run would report. At base it times out at 30 s with the same child still alive.
  - Base check: `git archive a4d21f07 plugins` into the session scratchpad, then both test files run there. No worktree created.
- **Context budget:** execute-objective footprint 84,844 of 90,000; executor 54,501 and planner 55,860 of 65,000.
- **Not verified:** the behaviour is prompt text and the tests check wording. No live run was done to watch an executor stop at a live-change.

## Deviations from the job
1. Reference examples contradicted the new type (deploys as `type="auto"`, a cloud database created with no checkpoint). Fixed; Example 1 is now a local database.
2. `settings.md` showed a `workflow` object that would drop `auto_decisions: false` on rewrite. It now keeps unasked keys. Settings skill Yolo label updated.
3. Added: stop-hook, retry and resume messages are not approval; in Branch 2 any unlisted checkpoint type goes to the user.
4. "42 KB" size notes updated to 49 KB.
5. Two test regexes loosened during GREEN (markdown bold, capitalisation).
6. `new-project.md` config blocks left as they are: an absent key means true.

## Found, not fixed (outside this job)
1. **`executor.md` auto mode reads `workflow.auto_advance` and never `mode`.** With `mode: autonomous` and the template's `auto_advance: true`, it approves human-verify and takes a decision's first option itself, so Branch 1 never delegates or parks. live-change is not affected.
2. `execute-objective.md` Branches 1 and 2 do not except a look-lock; only `executor.md` and `checkpoints.md` do.
3. `verify-commits.js` (autonomous) does not recognise `CHECKPOINT REACHED`, so it can send "retry once" to an executor waiting at a checkpoint.
4. Existing TRDs with a live step in an `auto` task or behind human-verify are not caught. `auto_decisions` covers decision checkpoints only.

## Self-Check: PASSED
Commits 2176ae64, 60fc7372 and 11cb30b5 are on `fix/live-change-checkpoint`; the tree is clean apart from the quick task's own `.aoforge/quick/56-*` directory. Nothing pushed.

## Review after execution
- d1660d82: checkpoints.md said "Running the rollback after a failure is included", which could be read as pre-approved. It now says the rollback needs its own approval. The provider-account example carries the live-change note. Targeted repo tests rerun; the full suite was not rerun after this wording fix.
