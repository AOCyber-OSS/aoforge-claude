---
objective: 99-overlap-check-and-work-bundles
job: "04"
subsystem: overlap
tags: [node, overlap, planning]
requires:
  - objective: 99-overlap-check-and-work-bundles
    provides: "99-01 footprint compute/compare and loadMap"
provides: ["plans-reader.cjs: planned TRDs (no SUMMARY in any copy) of every known repo, main and worktree copies, read only", "opportunities.cjs: the streamline pass over planned work (merge, duplicate, near-duplicate, sequence, one-owner) with stated savings", "overlap-plan-fixtures.cjs: a hand-written two-repo plan world"]
affects: [overlap]
tech-stack:
  added: []
  patterns: ["decide planned from directory listings, read only the chosen copy", "lexical Jaccard similarity on title tokens, deterministic ids from sha256"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-plan-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs
  modified: []
key-decisions: ["A merge opportunity is same-repo only: across repos two matched task pairs stay a duplicate, as test 13 requires", "A sequence on a shared barrier with no shared file says 'avoids a conflict on the <barrier> barrier' rather than '0 shared file(s)'"]
requirements-completed: [OVL-01, OVL-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 25min
completed: 2026-12-30
---

# Objective 99 TRD 04: Planned work and streamline Summary

**Planned TRDs of every known repo, found from directory listings and read only, and a deterministic lexical streamline pass. The pass proposes merge, duplicate, near-duplicate, sequence or one-owner for each pair of plans, with the saving stated.**

## Performance

- Duration: about 25 min
- Completed: 2026-12-30
- Tasks: 3/3
- Files created: 6

## Progress
- [x] Task 1: Plan fixtures (TRD builder and a fake two-repo tree) — 8f000529
- [x] Task 2: plans-reader.cjs, planned TRDs across repos (test list 1-7) — 20d2673c
- [x] Task 3: opportunities.cjs, the planned-work streamline pass (test list 8-15) — a3fa5de0

## Accomplishments

- **`trdText` and `planWorld`.** `trdText` writes a TRD in the trd-spec shape. `planWorld` is a plain-file world:
  - alpha main: 41-01 delivered, 41-02 and 42-01 planned, 40-old verified passed, and a footprint.yml map;
  - b7's worktree on feat/tiles: a newer 42-01, the new 43-01, and 44-01, which has its SUMMARY only on the branch;
  - beta: 7-01, with three task titles for the edge cases.
- **`readPlans`.** One readdir per objective directory decides what is planned:
  - a SUMMARY in any copy means the TRD is executed;
  - an objective whose VERIFICATION says `status: passed` is skipped without its TRDs being read.

  It then reads only the chosen copy: the newest worktree copy, which takes the worktree owner, else main's copy, which has owner null. It caps at 400 TRDs, newest objectives first, and gives a warning for anything over 60000 bytes or unreadable. It handles decimal ids and comma-string `files_modified`.
- **`streamline`.**
  - Title tokens drop "Task N:", the stop words and a plural "s", and similarity is the Jaccard index on those tokens.
  - Duplicate means equal token sets of at least two tokens. Near-duplicate means a similarity of 0.6 or more with a shared file or requirement in the same repo, or 0.8 or more anywhere; across repos only 0.8 or more counts.
  - Each plan pair gets one opportunity, of the strongest kind, with the weaker kinds listed in `also`.
  - Each opportunity's id is `op-` plus 10 hex characters of sha256 over the kind and the sorted members, and each states its saving and its proposal.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Plan fixtures | `heavy --light node --test lib/overlap/plan-fixtures.test.cjs` | 0 | PASS (4 tests) |
| 2: plans-reader.cjs | `heavy --light node --test lib/overlap/plans-reader.test.cjs` | 0 | PASS (8 tests) |
| 3: opportunities.cjs | `heavy --light node --test lib/overlap/opportunities.test.cjs` | 0 | PASS (12 tests) |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | dc9bbaf7 test(99-04) | 8f000529 feat(99-04) |
| 2 | 91c4c5c1 test(99-04) | 20d2673c feat(99-04) |
| 3 | 9e84a07c test(99-04) | a3fa5de0 feat(99-04) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test` on the three 99-04 test files | 0 | PASS |
| full | `heavy npm test` | not run | NOT RUN. The coordinator's resource alert (load 90, swap 12.7/14 GB) was followed by a pause for objective 100. The 5-minute load was 11.69 at 18:04, and the TRD allows recording the load instead. |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 1 | `node --test lib/overlap/plan-fixtures.test.cjs` (fixture moved aside) | 1 | FAIL (correct) |
| GREEN 1 | same | 0 | PASS (correct) |
| RED 2 | `node --test lib/overlap/plans-reader.test.cjs` | 1 | FAIL (correct) |
| GREEN 2 | same | 0 | PASS (correct) |
| RED 3 | `node --test lib/overlap/opportunities.test.cjs` | 1 | FAIL (correct) |
| GREEN 3 | same | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 1. `earlierFirst` had an operator-precedence bug, which I caught on the GREEN run.
- wrong-owner counts: plans-reader.test 2, opportunities.test 3, plan-fixtures.test 2.
- `grep -n "writeFileSync\|mkdirSync\|bootstrap\|child_process"` on plans-reader.cjs and opportunities.cjs prints nothing.
- Gate failures: none.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-plan-fixtures.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs` (created)

## Decisions Made

- **Merge stays within one repo.** Test 13 requires alpha 41-02 and beta 7-01 to come out as a duplicate, yet they have two matched task pairs. So `merge` applies only to same-repo pairs, and across repos the pair stays a duplicate.
- **Barrier-only sequence text.** A sequence caused only by a shared barrier class says "avoids a conflict on the migrations barrier". The TRD pins the file-count string only for shared files, and "0 shared file(s)" would read as nothing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Operator precedence in earlierFirst**
- **Found during:** Task 3 GREEN.
- **Issue:** `a - b || cmp < 0 ? x : y` parsed as `(a - b || cmp < 0) ? x : y`.
- **Fix:** compute the difference first, then choose. Committed in a3fa5de0.

### Other differences

- **Extra field on task pairs.** Each opportunity's `shares.tasks` entries carry `kind` (duplicate or near-duplicate) alongside the TRD's `{a, b, similarity}`.
- **Proposal wording.** Proposals name the repo slug in full (`(o/alpha)`, `o/alpha/billing`), not the short repo name in the TRD's examples.
- **Wrong-owner setup in test 7.** The test feeds the main checkout a session owner (`c1`) and checks that no plan takes it.
- **TDD order.** I wrote the plan fixture before its RED. The RED was captured with the module moved aside, and the RED commit holds only the test.
- **Full suite.** It was not run; see Validation Gate Results.

## Issues Encountered

None beyond the above.

## User Setup Required

None.

## Next Objective Readiness

99-05 consumes plans `{key, repo, objective, objective_dir, trd, path, title, files_modified, requirements, wave, depends_on, tasks, where, owner, mtime}` and `streamline(plans, {maps})`.

## Self-Check: PASSED

- All six created files exist.
- All six commits are present: dc9bbaf7, 8f000529, 91c4c5c1, 20d2673c, 9e84a07c, a3fa5de0.
