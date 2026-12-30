---
objective: 98-agent-backpressure
job: "03"
subsystem: resources
tags: [node, resources, backpressure, capacity]
requires:
  - objective: 98-02
    provides: "the gate no longer reads agents_total; the backpressure signals and evaluate() from 98-01"
provides:
  - "capacity.json agents_total = agents running at the reading + 1 when every backpressure signal is clear, else + 0; no division by a per-agent cost"
  - "inputs.backpressure {clear, room, failed, signals, light, text, failed_text}, the one evaluate() result the agents_total reason is built from"
  - "an override of agents_total is a ceiling, min(derived, override), in deriveLimits and in readCapacity"
  - "fx.backpressureCapacityFile(), the 98 record of the sticky 12-29 reading; machineCapacityFile() stays the 96 shape"
  - "capacity.test.cjs's forbidRealExec guard"
affects: [capacity, resources-cli, doctor-40, 98-04]
tech-stack:
  added: []
  patterns:
    - "the record's agents_total comes from the gate's own four signals, evaluated on the check's reading with the heavy slots in force"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
key-decisions:
  - "The heavy-queue signal in the record uses the heavy slots in force: an unexpired override's heavy_slots clamped to max_heavy_slots, else the derived heavy (heavyInForce)"
  - "applyOverride takes min(derived, override) for agents_total only when a derived agents_total exists; on the fixed fallback (no agents_total key) the override is the value, as before"
  - "The `default_agent_mem_gib ignored` text left the agents_total reason and stays only in inputs.agent_cost.ignored"
requirements-completed: [RES-44, RES-46]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 19min
completed: 2026-12-30
---

# Objective 98 TRD 03: The capacity check reports backpressure Summary

**capacity.json's agents_total is now the agents running at the reading plus 1 while every backpressure signal is clear (plus 0 when one fails), with the signals in its reason and in inputs.backpressure; the 96 per-agent division is gone and an agents_total override only caps it.**

## Performance

- Started 20:24 UTC, completed 20:43 UTC (19 min in all; 3 min of it waiting for the 5-minute load to fall under 10: 10.40 at 15:32 local, 8.13 at 15:35); 3 tasks; 7 files changed, none new.

## Progress
- [x] Task 1: Fixture: the 98 capacity record — a75f477c (RED 75f8f5df)
- [x] Task 2: agents_total from backpressure in deriveLimits; the override as a ceiling — e3dbdcdf (RED 099bfcd4)
- [x] Task 3: runCheck schema and isolation; the CLI tests' numbers; samples marked information — e69df91a

## Accomplishments

- `deriveLimits` evaluates backpressure.cjs `evaluate()` on its own reading: `queue` (`reading.queue`, else zeros), live holders per kind (`alive !== false`), the heavy slots in force, the pressure, the swap window (`sw.rate`, `sw.minutes`, `sw.ignoredWhy`), `load1` and `reading.cpu.count` as read. `agents_total = running + room`, `room = clear ? 1 : 0`; the share keeps its formula and ceiling.
- Reasons (exact): clear `agents_total <t>: <running> running + 1 more (every signal clear: <text>)`; closed `agents_total <t>: <running> running + 0 more (held back: <failed_text>; signals: <text>)`. `rawMore`, `more` and the old reason are gone; `cost`, `jobs` and `freeForAgents` stay for `limits.agent_bytes`, `inputs.agent_cost`, `inputs.jobs` and `inputs.free_for_agents`.
- `inputs.backpressure` added; the record is schema 1 and only gains fields (case 9 checks every top-level, `limits` and `inputs` key of the 3.4.0 and 96 records).
- `applyOverride`: `agents_total` is `min(derived, override)`; `readCapacity` re-applies the live override through the same function.
- `fx.backpressureCapacityFile()` and `fx.STICKY_BACKPRESSURE_TEXT`; `machineCapacityFile()` and `capacityFile()` unchanged.
- Comments: capacity.cjs header and the agents block; agent-cost.cjs header and `agentCost` doc; paths.cjs `default_agent_mem_gib` (and the `max_agents_per_session` line, which said agents_total sets the agents).

Case 1's agents_total reason (the sticky 12-29 reading):

```
agents_total 1: 0 running + 1 more (every signal clear: heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); swap rate unknown (no reading 10 min to 3 h old); load1 3.18 under 10 cpus; light queue 0 waiting (not a signal))
```

Case 2's (the 12-28 two-holder reading, 2.0 GiB/h written out over 60m):

```
agents_total 0: 0 running + 0 more (held back: swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); signals: heavy queue 0 waiting for 2 slot(s) (2 held); memory pressure warn (not critical); swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); load1 5.75 under 10 cpus; light queue 0 waiting (not a signal))
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` (43 tests; 96-04 F1 unchanged) | 0 | PASS |
| 2: deriveLimits | `~/.local/bin/heavy --light node --test capacity.test.cjs backpressure.test.cjs resource-fixtures.test.cjs` (110 tests) | 0 | PASS |
| 3: runCheck and the CLI | `~/.local/bin/heavy --light node --test capacity.test.cjs resources-cli.test.cjs agent-cost.test.cjs 40-resource-capacity.test.cjs gate-agents.test.js` plus resource-fixtures.test.cjs (160 tests) | 0 | PASS |

Task 2 done check: `rg -n "rawMore|/ cost\.bytes|per agent \(" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 75f8f5df | test |
| 1 GREEN | a75f477c | feat |
| 2 RED | 099bfcd4 | test |
| 2 GREEN | e3dbdcdf | feat |
| 3 (cases 9-10 RED against the pre-Task-2 capacity.cjs; CLI named changes; comments) | e69df91a | test |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test capacity.test.cjs resources-cli.test.cjs resource-fixtures.test.cjs` (inside the 160-test run above) | 0 | PASS |
| test (full) | `~/.local/bin/heavy npm test` | 1 | PASS with the known base failures only: 17929 tests, 17824 pass, 11 fail (aoforge-watch 4 and handoff-e2e 6 without node-pty; roadmap-reconcile E2E1 before trd finalize), 94 skipped, 401 s |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F5 | `heavy --light node --test --test-name-pattern="98-03 F5" resource-fixtures.test.cjs` (`fx.backpressureCapacityFile is not a function`) | 1 | FAIL (correct) |
| GREEN F5 | `heavy --light node --test resource-fixtures.test.cjs` (43) | 0 | PASS (correct) |
| RED cases 1-7 and the named changes | `heavy --light node --test capacity.test.cjs` against the committed capacity.cjs: 98-03 1-7, 6, 7, 95-06 5, 95-06 7, 96-04 9, 96-04 10, 96-05 1 fail (7 shows `[5, 19]` for the override ceiling; 96-05 1 `[4, 17]`) | 1 | FAIL (correct) |
| GREEN cases 1-8 | `heavy --light node --test capacity.test.cjs` (52) | 0 | PASS (correct) |
| RED cases 9-10 | the two cases against the pre-Task-2 capacity.cjs (a75f477c put in place, run, restored; `git status` clean after): 9 "inputs backpressure" missing; 10 `30 !== 6` | 1 | FAIL (correct) |
| GREEN cases 9-10 | `heavy --light node --test --test-name-pattern="98-03 (9|10)\." capacity.test.cjs` | 0 | PASS (correct) |
| case 11 | capacity.test.cjs's closing `no test in this file called the real exec` | 0 | PASS (no case tripped the guard) |

Case 8 (null memory) passes on the old code too: it pins behaviour this TRD must not change.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (running + room with the signals: cases 1-5; the reason and inputs.backpressure from one evaluate(): case 1 against the fixture; the override a ceiling: 7 and 96-04 9; samples information only: 6 and 10; schema 1 with only added fields: 9 and F5)
- Gate failures: none beyond the known base ones (aoforge-watch x4, handoff-e2e x6, E2E1 before trd finalize)
- Every runCheck case uses a temp home from `fx.makeResourceHome()`, `fakeExec` or `fx.machineSeams()` and `platform: 'darwin'`. `ls -lT ~/.claude/aoforge/state/resources/` before and after the focused runs: `capacity.json` read 14:31:26 at 98-02's check and 15:31:27 at this TRD's, exactly one hour apart: the real hourly scheduled check, not a test (every capacity test writes a temp home). `agents/`, `overrides.json`, `history/` and the queue dirs were not written by the tests.

## Named expected test changes

capacity.test.cjs (each with a comment):

- 6: `agents_per_session` 17 became 1 (share of 1); the title says agents 1.
- 7: the share 13 became 1 (the swap signal fails at 1.5 GiB/h, total 0).
- 95-06 5: the share 8 became 1.
- 95-06 7: the share 5 became 1 (swap fails at 2.1 GiB/h, total 0).
- 96-04 1-8 and 4b (totals 0, 8, 20, 25, 17, 2): replaced by 98-03 1-8 (1 is 96-04 2 and compares with `fx.backpressureCapacityFile()`; 2 is 96-04 1; 3 is 96-04 3; 5 is 96-04 6; 6 covers 96-04 4, 4b, 5 and 7; 7 covers 96-04 8).
- 96-04 9: an override `agents_total=5` on the idle reading gives limits 1, derived 1; `agents_per_session=2` gives `[2, 1]`.
- 96-04 10: `agents_total 6: 5 running + 1 more (every signal clear: ...)`, `5 + room`.
- 96-05 1: `[heavy, agents_total]` `[4, 1]`.

resources-cli.test.cjs:

- 15: `agents per session 1  agents_per_session 1: share of 1 across 1 session(s) (at least 1)`.
- 96-06 1: line 3 `agents (machine) 1  agents_total 1: 0 running + 1 more (every signal clear: `, line 4 the share of 1.
- 96-06 6: `limits.agents_total` 1.
- 96-06 7: after `--set agents_total=6`, `agents (machine) 1 (override)`: an override is a ceiling (the CLI still marks the line as the override's; 98-04 rewrites the CLI's lines).

Doctor 40 (`40-resource-capacity.test.cjs`) and gate-agents.test.js pass unchanged: doctor 40's ok line reads `fx.machineCapacityFile()`, not a runCheck record.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs`: `evaluate` import, `heavyInForce`, the agents block, `inputs.backpressure`, `applyOverride`'s ceiling, the header.
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`: `backpressureCapacityFile`, `STICKY_BACKPRESSURE_TEXT`.
- `plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs`, `paths.cjs`: comments only.
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`, `capacity.test.cjs`, `resources-cli.test.cjs`: the cases above.

## Decisions Made

- The heavy slots in force for the queue signal follow `applyOverride`'s own clamp (`heavyInForce`), so the record's `agents_total` agrees with the heavy slots the record reports.
- `applyOverride` applies the min only when a derived `agents_total` exists; on the fixed fallback the override is the value, as in 96-04.
- The ignored-default text lives only in `inputs.agent_cost.ignored`: the agents_total reason no longer mentions the cost.

## Deviations from Plan

### Test-shape choices

- **F5's equality half** ("it equals case 1's deriveLimits output") sits in capacity.test.cjs case 1, beside the rule it checks; resource-fixtures.test.cjs F5 pins the shape and literals. Both pass.
- **Case 10** is a new 98-03 case beside 96-04 10 (which keeps the 12-28 fake machine of `checkOpts`); case 10 runs on the idle fake Mac (`fx.machineSeams()`, heavy 4) as the test list says, and adds a second home with no samples to show the samples change no number.
- **paths.cjs**: the `max_agents_per_session` comment said "The machine's agents_total sets the agents"; it now says backpressure admits them (a comment beside the one the TRD names).

### Auto-fixed Issues

None.

## Issues Encountered

- None beyond waiting for the light slot (other sessions' `go test` runs, under a minute each).

## User Setup Required

None.

## Next Objective Readiness

- 98-04 rewrites the CLI's agent lines (`new agents now`, the signal lines, `recent admissions`) and doctor 40's ok line; the `(override)` mark on `agents (machine)` now shows on a line whose value the override did not lower, which 98-04's ceiling lines should word.

## Self-Check: PASSED
- FOUND: the seven modified files (resource-fixtures.cjs, resource-fixtures.test.cjs, capacity.cjs, capacity.test.cjs, resources-cli.test.cjs, agent-cost.cjs, paths.cjs)
- FOUND: commits 75f8f5df, a75f477c, 099bfcd4, e3dbdcdf, e69df91a
