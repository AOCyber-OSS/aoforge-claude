---
objective: 98-agent-backpressure
job: "01"
subsystem: resources
tags: [node, resources, backpressure, probe]
requires:
  - objective: 96-05
    provides: "readCapacity inline, machineSeams, the 95-06 swap window"
provides: ["backpressure.cjs evaluate, machineSignals, readLiveSlots, swapWindow, FRESH_MS", "probe.readPulse with 1000 ms timeouts", "fixtures writeWaiters, writeHolders, aliveOnly, pulseSeams, signalsCapacityFile"]
affects: [resources, gate-agents, capacity, resources-cli]
tech-stack:
  added: []
  patterns: ["pure signal evaluation with an injected pulse function"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
key-decisions:
  - "readPulse landed in Task 2, not Task 3: machineSignals cases 10 and 12 need a real pulse over fx.pulseSeams (the 1000 ms timeout text), so the pulse cases 13-15 ran before them"
  - "A heavy_queue with no finite slot count is unknown and clear (P-42), text `heavy queue <w> waiting (slots unknown)`; the gate always passes a number"
  - "A throwing pulse is recorded in machineSignals' errors as {source: 'pulse', message}, beside why 'failed'"
requirements-completed: [RES-40, RES-42, RES-46]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 29min
completed: 2026-12-30
---

# Objective 98 TRD 01: The backpressure signals, the pulse and the live slots Summary

**A pure `evaluate()` turns the live queue, the slot holders and a reading into four backpressure signals with plain-words texts; `machineSignals()` takes memory, swap and load from the capacity check when at most 120 s old, else one 2-command pulse; `readLiveSlots()` reads every session's waiters and holders from their files.**

## Performance
- Started 19:08 UTC, completed 19:37 UTC (about 29 min, 5 of them waiting for a heavy slot); 3 tasks; 7 files changed, 2 of them new.

## Progress
- [x] Task 1: Fixtures: queue and slot states for several sessions, pulse seams, a signals record — 2c2c96f7 (RED 202462fb)
- [x] Task 2: evaluate and machineSignals in backpressure.cjs; swapWindow moved — e1f097b4 (RED a34b612b)
- [x] Task 3: probe.readPulse and backpressure.readLiveSlots — 4de91056 (RED c7efa1a8)

## Accomplishments
- `backpressure.cjs` (new): `evaluate({queue, held, heavySlots, pressure, swap, load1, cpus, config})` -> `{clear, failed, signals, light, text, failed_text}`. Signals in order heavy_queue, memory_pressure, swap, load, each `{id, ok, unknown, text, ...numbers}`; `light` is `{waiting, text}` and never a signal.
- `machineSignals({record, nowMs, env, config, pulse})`: source `record` (reading at most 120 s old, no command), `pulse` (one call of the injected function), or, with `AOFORGE_RESOURCES_NO_REFRESH=1` or a throwing pulse, the record's reading with `(no new reading: off|failed)` or `none`. The swap rate is the pulse against the record's reading when that is 10 min to 3 h older, else the record's own `inputs.swap_rate`.
- `readLiveSlots({paths, fs, isAlive})`: live waiters and holders per kind, `waiting_by_session`, files only.
- `swapWindow`, `WINDOW_MIN_MS` and `PREVIOUS_WINDOW_MS` moved from `capacity.cjs` unchanged; `capacity.cjs` requires them. Every 95-06 case passed unchanged.
- `probe.readPulse(opts)` -> `{schema: 1, at, kind: 'pulse', platform, took_ms, memory, swap, cpu, errors}`: `sysctl` then `vm_stat` on darwin, each with `PULSE_TIMEOUT_MS` 1000; /proc on linux; never throws. `withDefaults` gained `timeoutMs` (undefined by default), so every other reading keeps its 2000 ms timeouts (case 13 asserts it).
- Fixtures: `writeWaiters`, `writeHolders`, `aliveOnly`, `pulseSeams`, `signalsCapacityFile`.

Case 1's `text`, as printed:
`heavy queue 2 waiting for 2 slot(s) (2 held); memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)`

Case 10's `source_text`, as printed: `reading taken now in 800 ms`

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` | 0 | PASS (42 tests) |
| 2: evaluate, machineSignals, swapWindow moved (and readPulse) | `~/.local/bin/heavy --light node --test .../backpressure.test.cjs .../capacity.test.cjs .../probe.test.cjs` | 0 | PASS (86 tests) |
| 3: readLiveSlots | `~/.local/bin/heavy --light node --test .../backpressure.test.cjs .../probe.test.cjs .../capacity.test.cjs .../resource-fixtures.test.cjs` | 0 | PASS (130 tests) |

## Task Commits

| Task | RED (test) | GREEN (feat) |
|---|---|---|
| 1 | 202462fb | 2c2c96f7 |
| 2 | a34b612b | e1f097b4 |
| 3 | c7efa1a8 | 4de91056 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test backpressure, probe, capacity, resource-fixtures tests` | 0 | PASS (130 of 130) |
| test (full) | `~/.local/bin/heavy npm test` | 1 | PASS with the known base failures only: 17914 tests, 17810 pass, 10 fail (aoforge-watch 3 and handoff-e2e 6 without node-pty; roadmap-reconcile E2E1 before trd finalize), 94 skipped, 598 s |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1 | `node --test --test-name-pattern="98-01 F1" resource-fixtures.test.cjs` | 1 (`fx.writeWaiters is not a function`) | FAIL (correct) |
| GREEN F1 | same | 0 | PASS |
| RED F2 / GREEN | `--test-name-pattern="98-01 F2"` | 1 (`fx.pulseSeams is not a function`) / 0 | correct |
| RED F3 / GREEN | `--test-name-pattern="98-01 F3"` | 1 (`fx.signalsCapacityFile is not a function`) / 0 | correct |
| RED 1 / GREEN | `backpressure.test.cjs` | 1 (`Cannot find module './backpressure.cjs'`) / 0 | correct |
| RED 2 / GREEN | `--test-name-pattern="98-01 2\."` | 1 (text lacked `, more than the slots`) / 0 | correct |
| RED 3 / GREEN | `--test-name-pattern="98-01 3\."` | 1 (null slots failed the signal) / 0 | correct |
| RED 4 / GREEN | `--test-name-pattern="98-01 4\."` | 1 (`memory pressure warn` without `(not critical)`) / 0 | correct |
| RED 5 / GREEN | `--test-name-pattern="98-01 5\."` | 1 (fail text said `, under 1 GiB/h`) / 0 | correct |
| RED 6 / GREEN | `--test-name-pattern="98-01 6\."` | 1 (`under` for 10.00 on 10 cpus) / 0 | correct |
| 7, 8 | `--test-name-pattern="98-01 [78]\."` | 0 on first run | characterisation of the order and join built for 1-6 |
| RED 13 / GREEN | `--test-name-pattern="98-01 13"` probe.test.cjs | 1 (`probe.readPulse is not a function`) / 0 | correct |
| 14, 15 | `--test-name-pattern="98-01 1[45]"` | 0 on first run | readPulse from case 13 already covered linux and the failures |
| RED 9 / GREEN | `--test-name-pattern="98-01 9\."` | 1 (`bp.machineSignals is not a function`) / 0 | correct |
| RED 10 / GREEN | `--test-name-pattern="98-01 10\."` | 1 (swap unknown instead of the record's 2.1 GiB/h) / 0 | correct |
| RED 11 / GREEN | `--test-name-pattern="98-01 11\."` | 1 (a pulse ran with the switch off) / 0 | correct |
| RED 12 / GREEN | `--test-name-pattern="98-01 12\."` | 1 (`Error: pulse blew up` thrown) / 0 | correct |
| RED 16 / GREEN | `--test-name-pattern="98-01 16\."` | 1 (`bp.readLiveSlots is not a function`) / 0 | correct |
| 17 | `--test-name-pattern="98-01 17\."` | 0 on first run | listWaiters/listHolders already give [] for a missing dir |

## Post-TRD Verification
- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (four signals in order; light and unknown named, never failing; freshness pick with no command when fresh; readPulse runs sysctl and vm_stat only at 1000 ms and never throws; readLiveSlots machine-wide, files only)
- `rg -n "^function swapWindow" capacity.cjs` prints nothing; `rg -n "process.env|os.homedir" backpressure.cjs` prints nothing.
- Gate failures: none beyond the known base ones (aoforge-watch x3, handoff-e2e x6, E2E1 before trd finalize)

## Files Created/Modified
- `plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs` (new), `backpressure.test.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/resources/probe.cjs`, `probe.test.cjs` (real-exec guard added; no existing case tripped it)
- `plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` (swapWindow and the two window constants come from backpressure.cjs; the orphaned jobMemory doc comment now sits on jobMemory)
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`, `resource-fixtures.test.cjs`

## Decisions Made
See key-decisions. The `light` field is an object `{waiting, text}` (98-03's fixture names it `light: {...}`). Each signal carries its numbers: heavy_queue `waiting, slots, held`; memory_pressure `pressure`; swap `rate, minutes, limit_gib_per_hour`; load `load1, cpus`. `took_ms` is 0 for a record or no reading.

## Deviations from Plan

**1. [Rule 3 - Blocking] readPulse and its cases 13-15 moved from Task 3 into Task 2**
- **Found during:** Task 2
- **Issue:** machineSignals cases 10 and 12 take "a pulse function over fx.pulseSeams" and assert `sysctl timed out after 1000 ms`, which only `probe.readPulse` produces; it was scheduled for Task 3.
- **Fix:** probe guard, readPulse and cases 13-15 were written and made green before cases 9-12, in Task 2's commits. Task 3 kept readLiveSlots (16-17) and the guard case 18.
- **Files modified:** probe.cjs, probe.test.cjs
- **Commit:** a34b612b, e1f097b4

**2. [Rule 2 - Missing critical] heavy_queue unknown when the slot count is not a number** (case 3 asserts it): otherwise `waiting <= undefined` would refuse on bad input, against P-42.

Every test-only change: the closing guard case keeps the 95-02 title `no test in this file called the real exec` (TRD case 18); the variable is `realExecGuard`, as in the other resource test files.

## Issues Encountered
- The full suite waited about 5 minutes for a heavy slot (other sessions' go and flutter test runs) before it started.
- One expectation of mine was wrong while writing case 9 (`120 s old`); the TRD's rule says under 120 s prints seconds, so 120 s prints `2 min`. The test was corrected, not the code.

## User Setup Required
None.

## Next Objective Readiness
98-02 can call `bp.readLiveSlots`, `bp.machineSignals` (pulse `() => probe.readPulse({exec, platform, procRoot, cpus, now, fs})`) and `bp.evaluate`, and build records with `fx.signalsCapacityFile({now, ageSec})`.

## Self-Check: PASSED
- FOUND: plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, backpressure.test.cjs
- FOUND: commits 202462fb, 2c2c96f7, a34b612b, e1f097b4, c7efa1a8, 4de91056
