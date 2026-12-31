---
objective: 99-overlap-check-and-work-bundles
job: "05"
subsystem: overlap
tags: [node, overlap, scoring]
requires:
  - objective: 99-01
    provides: "footprint.cjs compute, compare, intentFootprint, parseMap, defaultMap"
  - objective: 99-02
    provides: "local-reader units and owners.ownerOf"
  - objective: 99-03
    provides: "github-reader PRs and claims.cjs claims"
  - objective: 99-04
    provides: "plans-reader plans and opportunities.cjs streamline"
provides:
  - "assemble(sources): units of work (a PR, its branch and worktree are one unit), claims matched with a stated confidence, unmatched_claims, sources_missing"
  - "findings(units, {opportunities, ledger, self}): scored conflicts (active work) apart from opportunities (a plan involved)"
  - "propose(finding, {units, ledger}): one bundle per conflict with owner, vehicle and inbox, ledger and comment steps"
affects: [overlap]
tech-stack:
  added: []
  patterns: ["pure scoring modules: every input from the caller, no fs, git, gh or clock"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-unit-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/unit-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/assemble.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/score.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/score.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs
key-decisions:
  - "Every active pair with any overlap is a conflicts entry at its level (info kept; the report hides it unless --all), and each carries one bundle"
  - "A plan beside active work is a sequence-after-active opportunity only when they share files or a barrier; a shared subsystem alone is not"
  - "A bundle owner with no session, name or person is 'unknown' and gets no ledger wait (recorded as a note), since a wait needs someone to wait on"
  - "Comment steps include a PR's linked issues as well as the PR and the claimed issue, capped at 6"
requirements-completed: [OVL-01, OVL-02, OVL-03]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 45min
completed: 2026-12-30
---

# Objective 99 TRD 05: Units, scoring and bundles Summary

**Units of work joined from worktrees, branches, PRs, claims and plans; overlaps scored by barriers, values, files and subsystems times source confidence; one proposed bundle (owner, one-pr / ledger-batch / sequence, inbox-first steps) per conflict**

## Performance

- Duration: about 45 min over two runs (paused after Task 1 and the intentFootprint helper; resumed at Task 2)
- Started: 2026-12-30 (first run); resumed 2026-12-30 22:15 local
- Completed: 2026-12-30
- Tasks: 3/3
- Files: 8 created, 2 modified

## Progress
- [x] Task 1: Unit fixtures (sources in the shapes of 99-02 to 99-04) — e9f687bc
- [x] Task 2: assemble.cjs, units of work and claim matching (test list 1-9) — 30d37fd0
- [x] Task 3: score.cjs and bundle.cjs (test list 10-19) — 8110dc79

## Accomplishments

- `assemble.cjs`: worktree, pushed-branch and PR records on one `${repo}#branch:${branch}` key are one unit (kinds pr, branch, worktree; files the union); claims join by linked PR (high), whole-token branch number (medium), else become claim units by a label (medium) or title word (low) naming a declared subsystem, else `unmatched_claims`. Owner: session file, else the claim's session (hex prefix or name), else the PR author. A different claimant is `owner_conflict`, never the owner.
- `score.cjs`: `WEIGHTS`, `FILE_CAP` 5, `PLAN_FACTOR` 0.5 and `LEVELS` exported and pinned; pairs only within one repo; same owner capped at watch; plan-vs-active as `sequence-after-active`; streamline entries pass through unchanged.
- `bundle.cjs`: `STAGE_RANK`, `findingId`, `labelOf`, `propose`. The owner is always a member's owner; barriers sequence; two PRs batch only with a ledger (else sequence with the TRD's note); steps are inbox per member, one ledger step with a ledger, then at most 6 comments. Texts say "Proposed".

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Unit fixtures | `heavy --light node --test .../overlap/unit-fixtures.test.cjs` | 0 | PASS |
| 2: assemble.cjs | `heavy --light node --test .../overlap/assemble.test.cjs` (10 tests) | 0 | PASS |
| 3: score.cjs and bundle.cjs | `heavy --light node --test .../overlap/score.test.cjs .../overlap/bundle.test.cjs` (13 tests) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | ab574366 | test (RED) |
| 1 | e9f687bc | feat (GREEN) |
| 2 | 11880981 | test (RED, intentFootprint shared with 99-08) |
| 2 | 5c17325c | feat (GREEN, intentFootprint) |
| 2 | 287124c2 | test (RED, assemble) |
| 2 | 30d37fd0 | feat (GREEN, assemble) |
| 3 | 1baa39e5 | test (RED, score) |
| 3 | 43fa5f03 | feat (GREEN, score) |
| 3 | b3b51477 | test (RED, bundle) |
| 3 | 8110dc79 | feat (GREEN, bundle) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs` (189 tests) | 0 | PASS |
| full | `heavy npm test` | - | not_available locally: the dispatch puts the full suite on CI only (load 7.3); CI runs it on the PR |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test overlap/assemble.test.cjs` (Cannot find module ./assemble.cjs) | 1 | FAIL (correct) |
| GREEN | `node --test overlap/assemble.test.cjs` | 0 | PASS (correct) |
| RED | `node --test overlap/score.test.cjs` (Cannot find module ./score.cjs) | 1 | FAIL (correct) |
| GREEN | `node --test overlap/score.test.cjs` | 0 | PASS (correct) |
| RED | `node --test overlap/bundle.test.cjs` (15, 16, 17, 19 fail: no bundle on a conflict) | 1 | FAIL (correct) |
| GREEN | `node --test overlap/bundle.test.cjs overlap/score.test.cjs` | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (one unit per piece of work; claim footprints with confidence; scored and split; one bundle per conflict)
- `grep "require('fs')|child_process|gh-client|Date.now()"` over assemble, score and bundle: nothing
- `grep -c wrong-owner`: assemble.test 4, bundle.test 2, unit-fixtures.test 2
- Gate failures: None

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-unit-fixtures.cjs`, `overlap/unit-fixtures.test.cjs` (Task 1)
- `overlap/footprint.cjs`, `overlap/footprint.test.cjs`: `intentFootprint` (Task 2, shared with 99-08)
- `overlap/assemble.cjs`, `overlap/assemble.test.cjs` (Task 2)
- `overlap/score.cjs`, `overlap/score.test.cjs`, `overlap/bundle.cjs`, `overlap/bundle.test.cjs` (Task 3)

## Decisions Made

- `WEIGHTS` holds exactly the five keys of the TRD; the file cap and the plan factor are separate exports (`FILE_CAP`, `PLAN_FACTOR`).
- `findingId` and `labelOf` live in bundle.cjs (the TRD's export list); score.cjs requires bundle.cjs, never the reverse.
- An owner with no session, name or person is labelled `unknown`; no ledger wait is proposed for it (`note: no ledger wait: the owner is unknown`).
- Comment steps also cover a PR's linked issues, so the cap of 6 matters.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Resumed from the saved draft, checked against the TRD**
- **Found during:** Task 2
- **Issue:** the paused run left `assemble.test.cjs` (RED, uncommitted) and an untested `assemble.cjs` outside the repo.
- **Fix:** compared both with test list 1-9 and the anti-patterns, re-ran RED in the worktree, committed the test, then the implementation (10/10 on first run). Only the "UNTESTED DRAFT" header was dropped.
- **Files modified:** assemble.cjs, assemble.test.cjs
- **Commit:** 287124c2, 30d37fd0

**2. [Rule 1 - Test bug] Expected conflict key order in score test 13**
- **Found during:** Task 3 GREEN
- **Issue:** the test expected `[pr.key, wt.key]`, but a conflict's units are its sorted keys (`feat/b` sorts before `fix/12-billing`).
- **Fix:** the expectation, not the code.
- **Commit:** 43fa5f03

Also: the 99-05 run merged `aocyberai/main` (PR #198, quick 62) into the branch first (STATE.md conflict, both sides kept; merge f802e501).

## Issues Encountered

None beyond the deviations above.

## User Setup Required

None.

## Next Objective Readiness

99-06 can call `assemble`, `findings` and `propose` from the `overlap check` command; every conflict already carries its bundle and the step texts 99-07 turns into notices.

## Self-Check: PASSED

- Files: assemble.cjs, score.cjs, bundle.cjs, their tests and the unit fixtures exist.
- Commits: ab574366, e9f687bc, 11880981, 5c17325c, 287124c2, 30d37fd0, 1baa39e5, 43fa5f03, b3b51477, 8110dc79 are in `git log`.
