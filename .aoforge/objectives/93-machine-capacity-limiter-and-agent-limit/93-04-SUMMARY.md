---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "04"
subsystem: resources
tags: [node, capacity, history, cli, tdd]
requires:
  - objective: 93-02
    provides: "readLight/readFull, resourcePaths, resourceConfig"
provides:
  - "history.cjs: appendHistory, readHistory, pruneHistory (90 days), jobStats (14 days, n >= 5, nearest rank)"
  - "capacity.cjs: deriveLimits (pure), runCheck, readCapacity, readOverride, writeOverride, clearOverride, applyOverride, DEFAULT_LIMITS"
  - "resources-cli.cjs + `aof-tools resources check [--full] [--json] | limits [--json] [--set k=v]... [--hours N] --reason <text> | limits --clear`"
affects: [93-05, 93-06, 93-08, 93-09]
tech-stack:
  added: []
  patterns: ["capacity.json keeps derived_limits beside limits so readCapacity applies the live override (or drops an expired one) without a new check"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
key-decisions:
  - "readCapacity applies the unexpired override on top of the stored derived limits, so limits --set takes effect at once and an expired override stops at once"
  - "A floor over the slot arithmetic adds 1e-9 to defeat float noise (13.999999999 GiB budget is 14); inputs are never rounded"
requirements-completed: [RES-03, RES-04]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 10min
completed: 2026-12-28
---

# Objective 93 TRD 04: Capacity limits and history Summary

**Heavy slots, light slots, agents per session and per-label admission memory derived from the reading, the previous reading and 14 days of job history, with the arithmetic in every reason line, an expiring machine-wide override, 90-day monthly history, and `aof-tools resources check|limits`.**

## Performance

- Duration: about 10 min (2026-12-28T18:40Z to 18:50Z)
- Tasks: 3 of 3
- Files: 6 created, 4 modified

## Progress
- [x] Task 1: history.cjs and deriveLimits — 209a1abf
- [x] Task 2: runCheck, readCapacity and overrides — 209a1abf
- [x] Task 3: `aof-tools resources check|limits` CLI — 649b39a8

## Accomplishments

The worked example (test 5): the 2026-12-28 reading (32 GiB, 40 % available, pressure warn, 10 cpus, defaults) with two running jobs holding 6 GiB gives
`heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn; cap 4`,
light 1, agents 1, state busy. With no jobs running: budget 8.0 GiB, heavy 1. Idle (normal, 70 % available, load15 2.0): heavy 4 (cap), light 2, agents 3. A p90 of 6 GiB for go test: heavy 2 on the idle machine and `admit_bytes['go test']` 7 GiB.

- `capacity.json`: `{schema: 1, checked_at, kind, limits, derived_limits, state, reasons, override, inputs, reading_at, reading}`, written via `.tmp` + rename.
- Capacity history line: `{schema, at, kind, memory, swap, cpu, docker: {containers: n, disk_free_estimate_bytes, system_df?}, worktrees_total_bytes?, held_rss_bytes, queue, limits, state}`.
- `readCapacity`: missing/corrupt/over 24 h -> heavy 2, light 1, agents 1 (`missing: true`); `stale` = missing or over 90 min.
- Overrides: only `heavy_slots`, `light_slots`, `agents_per_session`, integers >= 1, default 4 h; heavy clamped to `max_heavy_slots` with a reason line; reason `override by <set_by> until <HH:MM>: <reason>`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `heavy --light node --test resources/history.test.cjs resources/capacity.test.cjs` | 0 | PASS (cases 1-9) |
| 2 | same | 0 | PASS (14/14) |
| 3 | `heavy --light node --test resources/resources-cli.test.cjs lib/help.test.cjs lib/dispatch-completeness.test.cjs` | 0 | PASS (30/30) |
| verify | `node aof-tools.cjs resources --help` | 0 | names check and limits |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1-3 | b4e28a79 test (all 19 cases) | 209a1abf feat (tasks 1-2), 649b39a8 feat (task 3) |
| guard fix | | 6b195911 fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | history + capacity + resources-cli tests | 0 | PASS 19/19 |
| test (full) | `~/.local/bin/heavy npm test` | 1 | 16168 tests, 16070 pass, 12 fail, 86 skipped. 10 in the known base files (aoforge-watch 4, handoff-e2e 6). 2 were mine: flag-guard-cli 15b and flag-spec.repo 5 need a PROBES argv for every FLAG_SPEC entry; added `resources: ['resources', 'limits']` (6b195911); both re-run green |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | the three test files against empty modules | 1 | FAIL 19/19 (`deriveLimits is not a function`, `Unknown command: resources`, ...) |
| GREEN | history + capacity | 0 | PASS 14/14 |
| GREEN | resources-cli + help + dispatch-completeness | 0 | PASS 30/30 |

## Post-TRD Verification

- Auto-fix cycles used: 1 (flag-guard probe)
- Must-haves verified: 6/6
- `deriveLimits` takes no fs or exec (pure: reading, previous, stats, config, override, now)
- Gate failures: none left

## Files Created/Modified

- Created: `lib/resources/{history,capacity,resources-cli}.cjs` and their tests
- Modified: `aof-tools.cjs` (`case 'resources'`, exit through `process.exitCode`), `help.cjs` (entry, `mutates: true`), `flag-spec.cjs` (`ownParser`), `__fixtures__/flag-guard-fixtures.cjs` (probe)

## Decisions Made

- `resources` with no subcommand (or a first flag) is `limits`; `--hours`/`--reason` without `--set` is a usage error.
- `limits` prints `(override)` beside an overridden value and keeps the derived reason, so both numbers stay visible.

## Deviations from Plan

- [Rule 3 - Blocking] The existing flag guard needs a PROBES argv for every FLAG_SPEC entry (6b195911).
- One RED commit for all three tasks' cases; tasks 1 and 2 share a GREEN commit.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

93-05 reads `readCapacity().limits` (slots, admit_bytes); 93-06 reads `agents_per_session`; 93-08 adds subcommands to `SUBCOMMANDS`.

## Self-Check: PASSED

- FOUND: the six created files
- FOUND: b4e28a79, 209a1abf, 649b39a8, 6b195911
