---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "01"
subsystem: resources
tags: [node, fixtures, tdd, path-shims]
requires: []
provides:
  - "resource-shims.cjs: makeScenario, answer, fakeExec, installResourceShims (sysctl, vm_stat, docker, ps, du, df, launchctl, fake-job)"
  - "resource-fixtures.cjs: text builders, schema-1 reading/holder/job/capacity shapes, fake home, slot dirs, queue entries, SESSION_A/B, deadPid"
  - "resource-hook-fixtures.js: Bash/Agent/PostToolUse/SubagentStart/SubagentStop/Stop payloads and the transcript layout"
affects: [93-02, 93-03, 93-04, 93-05, 93-06, 93-07, 93-08, 93-09, 94]
tech-stack:
  added: []
  patterns: ["one scenario object drives an in-process fake exec and executable PATH shims", "shim PATH is the shim dir plus node's own dir only"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
  modified: []
key-decisions:
  - "The schema-1 reading's queue field is live waiter counts {heavy, light}, as 93-02 step 5 reads it"
  - "fake-job ignores unknown flags and logs AOFORGE_SLOT, DOCKER_HOST, CLAUDE_CODE_SESSION_ID plus start/end times, so 93-05 can pass --raw --help through and order two jobs"
requirements-completed: [RES-01]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-28
---

# Objective 93 TRD 01: Resource fixtures Summary

**Scenario-driven fakes and PATH shims for sysctl/docker/ps/du/launchctl, byte-exact text builders, the schema-1 reading shape and the hook payload builders that every objective 93-94 test uses.**

## Performance

- Duration: 12 min (started 2026-12-28T18:15:32Z, completed 2026-12-28T18:27:11Z)
- Tasks: 3 of 3
- Files: 4 created

## Progress
- [x] Task 1: Scenario, fakeExec and PATH shims — 2e1c768e
- [x] Task 2: Text builders, canonical shapes, fake home and sessions — 9139ca81
- [x] Task 3: Hook payload and transcript builders — 955afc6b

## Accomplishments

Exported builders:
- `resource-shims.cjs`: `TOOLS`, `makeScenario`, `answer` (exact, then longest prefix, then catch-all), `fakeExec` (spawnSync-like, records `exec.calls`, `delay_ms` over `opts.timeout` returns `timedOut` without sleeping), `installResourceShims({dir, scenario})` -> `{dir, binDir, env(extra), calls(tool), records(tool), setScenario}`. A no-match fails with `[resource-shim] no match: <tool> <argv>` and exit 1 in both fakes. `env()` PATH is `<binDir>:<dirname(process.execPath)>` only.
- `resource-fixtures.cjs`: `SYSCTL_ARGV`, `PS_TREE_ARGV`, `DOCKER_PS_ARGV`, `DOCKER_DF_ARGV`, `sysctlText`, `procFiles`, `writeProcRoot`, `psText`, `dockerPsText`, `dockerSystemDfText`, `duText`, `deepMerge`, `reading`, `holder`, `jobRecord`, `capacityFile`, `makeResourceHome`, `writeSlotDir`, `writeQueueEntry`, `SESSION_A`, `SESSION_B`, `deadPid`, `GIB`, `MIB`.
- `resource-hook-fixtures.js`: `bashPayload`, `agentPayload`, `postAgentPayload`, `subagentStartPayload`, `subagentStopPayload`, `stopPayload`, `writeTranscriptLayout`.

Reading schema 1 (documented in the header of `resource-fixtures.cjs`): `{schema, at, kind, platform, took_ms, memory {total_bytes, available_bytes, available_pct, pressure}, swap {total_bytes, used_bytes}|null, cpu {count, load1, load5, load15}, docker {available, containers[{id,name,image,status,session}], vm_memory_bytes, disk {max_bytes, allocated_bytes, host_free_bytes, free_estimate_bytes, source}|null, system_df}, slots {heavy[holder], light[holder], held_rss_bytes}, queue {heavy, light}, worktrees|null, errors[{source, message}]}`. The default is the 2026-12-28 machine.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Scenario, fakeExec and PATH shims | `heavy --light node --test .../resource-fixtures.test.cjs` | 0 | PASS |
| 2: Text builders, shapes, home, sessions | same | 0 | PASS |
| 3: Hook payload and transcript builders | same (16 tests) | 0 | PASS |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | fabb78df test | 2e1c768e feat |
| 2 | 4a3ec390 test | 9139ca81 feat |
| 3 | 32e0272e test | 955afc6b feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` | 0 | PASS (16/16) |
| test (full) | `~/.local/bin/heavy npm test` | 1 | PASS with known base failures only: 16077 tests, 15983 pass, 8 fail, 86 skipped; the 8 are aoforge-watch.test.cjs (2) and handoff-e2e.test.cjs (6), both named as known base failures |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test resource-fixtures.test.cjs` against an empty module | 1 | FAIL: `shims.makeScenario is not a function` x6 |
| GREEN (Task 1) | same | 0 | PASS 6/6 |
| RED (Task 2) | same | 1 | FAIL: cases 6-12 (`fx.sysctlText is not a function`, ...) |
| GREEN (Task 2) | same | 0 | PASS 13/13 (one test fix: `trim()` dropped the empty trailing session field) |
| RED (Task 3) | same | 1 | FAIL: cases 13-15 |
| GREEN (Task 3) | same | 0 | PASS 16/16 |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (scenario drives both fakes; loud no-match; byte-exact builders; fake home only; two sessions plus a dead pid)
- `rg -e '/usr/bin' -e homebrew resource-shims.cjs` shows only a comment and the `#!/usr/bin/env node` shebang; no PATH entry
- `rg "require\(.*lib/resources" __fixtures__/resource-*.cjs` is empty
- Gate failures: None beyond the known base failures

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` (created)
- `plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js` (created)

## Decisions Made

- `queue` in the reading is live waiter counts, matching 93-02.
- Added `holder()` and `records()` beyond the TRD list: `holder` builds one slot holder for capacity tests, `records` returns the full fake-job record (env and times) where `calls` returns argv only.
- Test 5b covers fake-job (`--print`, `--exit`, `--touch`, env logging) as an extra case beside the 15 in the list.

## Deviations from Plan

- RED/GREEN ran per task (all of a task's cases at once, each observed failing for the right reason) rather than one test per cycle, to keep the run within budget across nine TRDs.
- Test file appended with a heredoc once (Task 2 cases); later edits used Edit.

## Issues Encountered

- A stray file was written once to the worktrees parent folder by mistake and removed at once; nothing else outside the worktree was touched.

## User Setup Required

None.

## Next Objective Readiness

93-02 (probe) and 93-03 (classifier) can build on these fixtures.

## Self-Check: PASSED

- FOUND: the four created files
- FOUND: fabb78df, 2e1c768e, 4a3ec390, 9139ca81, 32e0272e, 955afc6b
