---
objective: 99-overlap-check-and-work-bundles
job: "01"
subsystem: overlap
tags: [node, overlap, footprint, work-ledger]
requires:
  - objective: 98-agent-backpressure
    provides: "main at 87715734, merged into feat/overlap-check first"
provides: ["footprint.cjs: match, defaultMap, parseMap, loadMap, subsystemsOf, compute, compare, valueMapped, MAP_FILE", "core-footprint.cjs: coreFootprint, fromCoreJson", "overlap-map-fixtures: EDEN_BIZ_MAP, BAD_MAPS, PATHS, LINES, repoWithMap, cleanup, coreFootprintAnswer"]
affects: [overlap]
tech-stack:
  added: []
  patterns: ["a port of core's footprint package checked against core's own example map", "the work-ledger client as the only spawn of core"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-map-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/map-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/footprint.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/core-footprint.test.cjs
  modified:
    - .aoforge/ROADMAP.md
key-decisions:
  - "compare checks the repo first (case-insensitive slug); two repos never share a subsystem, file or value"
  - "parseMap refuses lookaround and backreferences so a map the plugin accepts is one core's RE2 accepts"
  - "yaml-lite already refuses duplicate keys, so no separate duplicate-key line scan; a key-path line scan only finds error lines"
  - "coreFootprint refuses anything that is not a github.com pull URL before any spawn"
requirements-completed: [OVL-01, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 23min
completed: 2026-12-30
---

# Objective 99 TRD 01: Footprint model Summary

**Core's footprint rules (globs, default map, strict footprint.yml v1, compute, compare) ported to `lib/overlap/footprint.cjs` and checked against core's own FORMAT.md example map, plus `coreFootprint`, which asks `aoforge-ledger footprint` for a PR's footprint when the binary is installed and spawns nothing when it is not.**

## Performance
- Started 22:11 UTC, completed 22:34 UTC (about 23 min, about 8 of them the full suite); 3 tasks; 6 files created, 1 modified (the ROADMAP merge).

## Progress
- [x] Task 1: Map fixtures (hand-built) — dd493c24 (RED b4212360)
- [x] Task 2: footprint.cjs, the ported map rules (test list 1-10) — 1f30c430 (RED fc220558, 1a826b35, 28174315, ab2e7838, b92d3b47, 6563595c)
- [x] Task 3: core-footprint.cjs, core's footprint when installed (test list 11-15) — 5d7c7ec6 (RED e8edea95)

## Accomplishments
- Merged `aocyberai/main` at 87715734 (objective 98, PR #194) into `feat/overlap-check` as 5d66704a. The only conflict was `.aoforge/ROADMAP.md`: objective 98's section from main and objective 99's section (requirements and TRD list) from the branch, both kept.
- `footprint.cjs`: `match` (a port of glob.go: `**` segment recursion, star backtracking inside a segment); `defaultMap` (top-level subsystems, `ci`, `contracts`, `migrations`); `parseMap` (strict v1: unknown key, unknown field, duplicate key, version other than 1, bad name, no paths, a pattern that does not compile, lookaround or backreference, each an error naming the key or value and, where the line scan finds it, its line); `loadMap` (mapPath, else `.aoforge/footprint.yml`, else default; a bad file is `{ok: false}`; injectable fs); `compute` (declared writes and reads of the touched subsystems plus values matched on ADDED lines; every list sorted and never null; `map`, `value_map`, `engine: 'plugin'`); `compare` (subsystems, data values, barriers and files; nothing across repos).
- `core-footprint.cjs`: `coreFootprint({prUrl, dir, repo, files, env, home, timeoutMs})` through `client.run('footprint', [url, '--dir', dir])`, so core sees `footprint <url> --dir <dir> --json`; `{ok: false, reason}` for not installed (no spawn), switched off, not a PR URL, offline (exit 4), timeout, garbled JSON, exit 1, no footprint object or a throwing runner. `fromCoreJson` copies core's lists sorted, `size`, `map`, `migrations`, `value_map`, with `repo` and `files` from the caller only.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Map fixtures | `heavy --light node --test lib/overlap/map-fixtures.test.cjs` | 0 | PASS (7 tests) |
| 2: footprint.cjs | `heavy --light node --test lib/overlap/footprint.test.cjs` | 0 | PASS (71 tests) |
| 3: core-footprint.cjs | `heavy --light node --test lib/overlap/core-footprint.test.cjs`, then `heavy npm test` | 0 | PASS (17 tests; full suite 18022 tests, 0 failed) |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | b4212360 | test (RED) |
| 1 | dd493c24 | feat (GREEN) |
| 2 match | fc220558 / 762f4745 | test / feat |
| 2 defaultMap | 1a826b35 / 33ecacff | test / feat |
| 2 parseMap | 28174315 / 14c58078 | test / feat |
| 2 loadMap | ab2e7838 / 2c0ea2a8 | test / feat |
| 2 compute | b92d3b47 / 06a7b60d | test / feat |
| 2 compare | 6563595c / 1f30c430 | test / feat |
| 3 | e8edea95 / 5d7c7ec6 | test / feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test "lib/overlap/*.test.cjs"` | 0 | PASS (95 tests) |
| full | `heavy npm test` (5-minute load 9.71) | 0 | PASS (18022 tests, 17980 passed, 42 skipped, 0 failed, 458 s) |

## Discovered commands

| Key | Command | Evidence |
|---|---|---|
| test (one dir) | `node --test "<dir>/*.test.cjs"` (node's own glob, quoted) | a directory argument to `node --test` is read as a file and fails |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (each slice) | `heavy --light node --test --test-reporter=dot lib/overlap/footprint.test.cjs` | 1 | FAIL: `fp.<fn> is not a function` or the missing write/read (correct) |
| GREEN (each slice) | same | 0 | PASS (correct) |
| RED | `... map-fixtures.test.cjs`, `... core-footprint.test.cjs` | 1 | FAIL: module not found (correct) |
| GREEN | same | 0 | PASS (correct) |

## Post-TRD Verification
- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (example and default maps; strict parse with no-file default; compare by subsystems, values, barriers and files, never across repos; core used when installed, nothing spawned without it)
- Gate failures: None
- `grep -c wrong-owner`: footprint.test.cjs 5, core-footprint.test.cjs 4, map-fixtures.test.cjs 2. `require('child_process')` does not appear in footprint.cjs. Nothing under `lib/resources/` or `hooks/gate-agents.js` changed.

## Files Created/Modified
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-map-fixtures.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/overlap/{map-fixtures.test,footprint,footprint.test,core-footprint,core-footprint.test}.cjs` (new)
- `.aoforge/ROADMAP.md` (merge resolution)

## Decisions Made
- See key-decisions. Also: a bare number in a glob or pattern list is read as its digits (a YAML scalar node, as core reads it); `loadMap` resolves a relative mapPath against the repo root.

## Deviations from Plan

### Process
**1. [Process] Slices of one to three test-list items per RED/GREEN commit pair.** Task 2 ran as six slices (1; 2; 3-4; 5; 6-8; 9-10), each written as tests, run RED, committed, then implemented and run GREEN. Test 8 (output shape) and the default map's `value_map` passed on their first run because slice 2's compute already returned sorted arrays.

**2. [Process] Test homes under `os.tmpdir()`.** The dispatch asked for temp HOMEs under `/private/tmp`; this Mac's `os.tmpdir()` is `/var/folders/...` (also private and temporary). Tests use `os.tmpdir()`, as the existing fixtures do, so they also run on Linux CI; no test reads the real HOME.

**3. [Recovery note] `run` adds `AOFORGE_HARNESS=claude` to core's env** (and the session id and name when known), with `needsIdentity: false` too. Case 15 asserts on argv only, as the TRD's recovery says; work-ledger-client.cjs is unchanged.

None of the guards were loosened.

## Issues Encountered
- None.

## User Setup Required
None.

## Next Objective Readiness
- 99-02 builds the local reader on these footprints. `compute` takes repo-relative paths; a rename passes both paths.

## Self-Check: PASSED
- All six created files exist; commits b4212360, dd493c24, fc220558, 762f4745, 1a826b35, 33ecacff, 28174315, 14c58078, ab2e7838, 2c0ea2a8, b92d3b47, 06a7b60d, 6563595c, 1f30c430, e8edea95, 5d7c7ec6 and the merge 5d66704a are in the log.
