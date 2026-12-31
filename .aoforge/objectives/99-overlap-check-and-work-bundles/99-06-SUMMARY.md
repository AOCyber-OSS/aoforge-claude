---
objective: 99-overlap-check-and-work-bundles
job: "06"
subsystem: overlap
tags: [node, overlap, cli]
requires:
  - objective: 99-05
    provides: "assemble, findings and propose"
provides:
  - "runOverlap({cwd, home, env, now, flags}): every source within one budget to one report object, shared by the CLI, the claim/submit check and the sweep"
  - "renderText / toJson: the two-section report Mark reads, and its JSON (version 1)"
  - "aof-tools overlap [--for|--plan|--repo|--all|--json|--no-github|--no-local|--budget] and overlap show"
affects: [overlap, aof-tools]
tech-stack:
  added: []
  patterns: ["reader seams (deps) on the pipeline for order and budget tests; one hermetic composed world for CLI tests"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cli-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/cli-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/report.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/report.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs
key-decisions:
  - "The ledger counts as set up only when isConfigured and the aoforge-ledger binary is found: the state dir alone holds session name files on a machine with no ledger"
  - "Only info-level conflicts are hidden without --all; opportunities are always shown"
  - "A scoped report (--for, --plan) is saved as last.json too; its header names the scope"
  - "Bundles carry a summary ('one PR, owner b7') so the report renders, never recomputes, the vehicle words"
requirements-completed: [OVL-02, OVL-04, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 50min
completed: 2026-12-30
---

# Objective 99 TRD 06: Overlap command and report Summary

**`aof-tools overlap` reads worktrees, branches, GitHub claims and PRs, plans and core footprints within one budget and prints conflicts and streamline opportunities apart, each conflict with its bundle; `overlap show` prints the saved report, kept outside every repo**

## Performance

- Duration: about 50 min
- Tasks: 3/3
- Files: 8 created, 6 modified

## Progress
- [x] Task 1: The hermetic CLI world — 847b63c3
- [x] Task 2: run.cjs and report.cjs (test list 10-15) — dfe9ad6f
- [x] Task 3: overlap-cli.cjs and the command wiring (test list 1-9) — 7c7bd223

## Accomplishments

- `cliWorld({ledger, gh})` composes the 99-02 git world (origin renamed to github.com/o/alpha), the 99-04 plan trees (in main, b7's worktree and a beta checkout, `.aoforge/` excluded from git), a footprint.yml with a billing write and a dashboard read, a projects registry, the 99-03 gh fake and optionally the fake ledger; `snapshotAll` proves no repo file changes.
- `run.cjs` `runOverlap`: discover → local → sessions → maps → GitHub → plans (+ streamline) → core (≤ corePrs, while the budget lasts) → assemble → findings → scope. `RUN_LIMITS` holds the budget, core limits and each reader's limits; flags override them. A source cut short is `skipped` with reason `budget`.
- `report.cjs`: the header, both sections, the approve line "(only after Mark says yes)", the hidden-info count, unmatched claims, Sources (claims by match, PRs, branches with the last-fetch age, worktrees, plans), Skipped and the no-ledger line; `toJson` with every list an array.
- `overlap-cli.cjs`: its own parser, which refuses a bad argument before any read; `last.json` written with tmp and rename; `show` prints the report's age. Wired in aof-tools, help, flag-spec and PROBES.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: CLI world | `heavy --light node --test .../overlap/cli-fixtures.test.cjs` (3 tests) | 0 | PASS |
| 2: run and report | `heavy --light node --test .../overlap/run.test.cjs .../overlap/report.test.cjs` (6 + 4 tests) | 0 | PASS |
| 3: CLI and wiring | `heavy --light node --test .../overlap/overlap-cli.test.cjs lib/help.test.cjs lib/flag-spec.repo.test.cjs lib/flag-guard-cli.test.cjs lib/dispatch-completeness.test.cjs` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 8b7dfc30 | test (RED) |
| 1 | 847b63c3 | feat (GREEN) |
| 2 | a09a0d79 | test (RED, run) |
| 2 | 616ab5da | feat (GREEN, run) |
| 2 | 9576ada7 | test (RED, report and bundle summary) |
| 2 | dfe9ad6f | feat (GREEN, report) |
| 3 | 69b561bd | test (RED, CLI) |
| 3 | 7c7bd223 | feat (GREEN, CLI and wiring) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs` (238 tests) | 0 | PASS |
| repo checks | doc-surfaces, doc-refs, aof-tools-deprecations repo tests | 0 | PASS |
| full | `heavy npm test` | - | not_available locally: the dispatch puts the full suite on CI only; CI runs it on PR #200 |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test overlap/cli-fixtures.test.cjs` (no fixture module) | 1 | FAIL (correct) |
| GREEN | same | 0 | PASS (correct) |
| RED | `node --test overlap/run.test.cjs` (no run.cjs) | 1 | FAIL (correct) |
| GREEN | same | 0 | PASS (correct) |
| RED | `node --test overlap/report.test.cjs overlap/bundle.test.cjs` (no report.cjs; no bundle summary) | 1 | FAIL (correct) |
| GREEN | same | 0 | PASS (correct) |
| RED | `node --test overlap/overlap-cli.test.cjs` (no overlap-cli.cjs) | 1 | FAIL (correct) |
| GREEN | same | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (two-section report within a budget; --for and --plan; degrades with no ledger, gh or core; show with age, saved outside every repo)
- `grep "ghWrite|'new'|'wait'"` over run.cjs and overlap-cli.cjs: nothing
- `grep -c wrong-owner`: overlap-cli.test 2, cli-fixtures.test 2
- `node aof-tools.cjs overlap --help` prints the usage line
- Gate failures: None

## Files Created/Modified

- `__fixtures__/overlap-cli-fixtures.cjs`, `overlap/cli-fixtures.test.cjs` (Task 1)
- `overlap/run.cjs`, `overlap/run.test.cjs`, `overlap/report.cjs`, `overlap/report.test.cjs`, `overlap/bundle.cjs` (summary, shorter reasons), `overlap/bundle.test.cjs` (Task 2)
- `overlap/overlap-cli.cjs`, `overlap/overlap-cli.test.cjs`, `bin/aof-tools.cjs`, `lib/help.cjs`, `lib/flag-spec.cjs`, `__fixtures__/flag-guard-fixtures.cjs` (Task 3)

## Decisions Made

See key-decisions. In addition: `runOverlap` takes a `deps` seam (readers, clock) so tests 10 and 11 check order, limits and budget without git; `currentCheckout` uses the local reader's read-only runner (rev-parse only) to know the current repo for a bare branch subject and, with `--plan`, to read the current checkout's TRDs with its own owner.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] The ledger counts only with its binary**
- **Found during:** Task 2
- **Issue:** `isConfigured` is true whenever the work-ledger state dir exists, and that dir holds the session name files the overlap check reads, so every machine with sessions would claim a ledger and propose ledger batches it cannot create.
- **Fix:** `ledgerReady` = `isConfigured` and `discoverBinary().found`, as core-footprint.cjs already does.
- **Files modified:** run.cjs
- **Commit:** 616ab5da

**2. [Rule 1 - Test bug] Skipped-line order in report test 14**
- **Found during:** Task 2 GREEN
- **Issue:** the expected text put GitHub before local, but sources are read (and skipped) local first.
- **Fix:** the expectation.
- **Commit:** dfe9ad6f

**3. [Rule 3 - Blocking] The world's origin is a GitHub URL**
- **Found during:** Task 1
- **Issue:** the 99-02 world's origin is a bare repo path, so the local reader names it `local:alpha` and no cassette answers it.
- **Fix:** cliWorld sets alpha's origin URL to https://github.com/o/alpha.git after the world is built (nothing fetches), so the cassettes need no rewrite.
- **Commit:** 847b63c3

## Issues Encountered

- The docs site data (`scripts/gen-docs-data.cjs`) is not regenerated here; TRD 99-10 owns the docs.

## User Setup Required

None.

## Next Objective Readiness

99-07 adds `overlap approve <id> --yes` and `overlap inbox` to overlap-cli.cjs, reading `last.json` and each conflict's bundle steps.

## Self-Check: PASSED

- Files: run.cjs, report.cjs, overlap-cli.cjs, their tests and the CLI fixtures exist.
- Commits: 8b7dfc30, 847b63c3, a09a0d79, 616ab5da, 9576ada7, dfe9ad6f, 69b561bd, 7c7bd223 are in `git log`.
