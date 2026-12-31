---
objective: 100-heavy-jobs-follow-live-load
job: "01"
subsystem: resources
tags: [node, resources, limiter]
requires:
  - objective: 98
    provides: "backpressure.machineSignals, the pulse (probe.readPulse) and the 95-06 swap rule"
provides:
  - "backpressure.jobSignals: memory_pressure, swap, swap_free (Mark's option 1) and load for heavy admission"
  - "machineSignals pulseCache: <stateDir>/pulse.json shared machine-wide, O_EXCL lock, atomic write"
  - "slots.claimSlot requireNoHeavyHolder/stuckKeys: the floor re-checked under the claim lock"
  - "runner.waitForSlot readMachine seam and the machine-busy reason; runJob wiring for heavy jobs"
  - "fixtures machineSequence, pulseSequence, pulseCacheFile"
affects: [resources, runner, slots, backpressure]
tech-stack:
  added: []
  patterns: ["shared pulse cache behind an O_EXCL lock with a token, stale after 10 s"]
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
key-decisions:
  - "machineSignals adds swap_free_bytes/swap_total_bytes only when a pulseCache is passed (the runner), so the agent gate's and resources limits' result stays the 98-01 shape key for key and every 98-01 deepEqual case passes unchanged"
  - "A floor or clear-signal claim that comes back null is reported as 'machine busy: another heavy job is starting; <n> heavy running' (n re-counted after the claim); the next poll reads the signals"
  - "The pulse lock holds a token (pid, time, random) and is removed only while it still holds ours, so a reader whose lock was taken over never deletes another's"
  - "swap_free is unknown (and clear) when the swap rate is unknown: it cannot be judged without the rate"
requirements-completed: [RES-50, RES-51, RES-56]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 13min
completed: 2026-12-31
---

# Objective 100 TRD 01: Heavy jobs are admitted by live load Summary

**A heavy waiter now re-reads load, swap-out, free swap (Mark's option 1) and memory pressure on every 2 s poll through a machine-wide shared pulse cache, and waits on `machine busy` unless no non-stuck heavy job runs, with the floor re-checked under the claim lock.**

## Performance

- Duration: 13 min
- Started: 2026-12-31T00:07:45Z
- Completed: 2026-12-31T00:20:56Z
- Tasks: 3 (TDD, RED then GREEN commits each)
- Files modified: 10

## Progress
- [x] Task 1: Fixtures: a machine that changes per poll, a pulse sequence and a pulse cache file — 3f9e1d5a
- [x] Task 2: jobSignals with Mark's free-swap rule, and the shared pulse cache in machineSignals — 23dfa934
- [x] Task 3: The gate in waitForSlot, the floor under the claim lock, and runJob's wiring — 7f85703b

## Accomplishments

- `backpressure.jobSignals` (four signals, no heavy-queue signal); `evaluate` factored over the same three per-signal builders, its output byte-identical (98-01 cases 1-17 and gate-agents pass unchanged).
- `machineSignals({pulseCache})`: fresh record, else NO_REFRESH, else the shared cache at most 120 s old (`pulse at HH:MM, 40 s old (shared)`), else one pulse by the O_EXCL lock's winner (atomic `pulse.json.<pid>.tmp` + rename), a lost lock is `no new reading: another reader is taking a new one`. Case 7: four waiters every 2 s and two heartbeats a minute over 300 s take exactly 3 pulses (t 0, 122, 244).
- `paths`: `swap_free_floor_gib: 3`, `pulseFile`, `pulseLockFile`.
- `slots.claimSlot({requireNoHeavyHolder, stuckKeys})` refuses under the claim lock while a live non-stuck heavy holder exists. Case 17: three real node processes polling together with no heavy job running admit exactly one; the other two give up on `machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running`.
- `runner.waitForSlot` gate (heavy + readMachine only) and `runJob` wiring (record re-read each poll by readLimits, shared cache, the pulse's memory answers the memory rule on the poll that took it).

Case 10's waiting line, as printed:

```
[aoforge] waiting for a heavy slot: machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s
```

Case 15's reason, as printed:

```
machine busy: load1 40.00 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running, 1 stuck not counted
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` | 0 (46/46) | PASS |
| 2: jobSignals and the pulse cache | `~/.local/bin/heavy --light node --test .../backpressure.test.cjs .../paths.test.cjs plugins/aoforge/hooks/gate-agents.test.js` | 0 (56/56) | PASS |
| 3: The gate and runJob | `~/.local/bin/heavy --light node --test .../runner.test.cjs .../slots.test.cjs .../backpressure.test.cjs .../resource-fixtures.test.cjs` | 0 | PASS |

`rg -n "swap_free|pulseCache" plugins/aoforge/hooks/gate-agents.js` prints nothing; `rg -n "evaluate\(" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` prints nothing.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 1f31cab8 | test |
| 1 GREEN | 3f9e1d5a | feat |
| 2 RED | f8998a84 | test |
| 2 GREEN | 23dfa934 | feat |
| 3 RED | 7c4d8ab7 | test |
| 3 GREEN | 7f85703b | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test runner, slots, backpressure, paths, resource-fixtures, gate-agents` | 0 (175/175) | PASS |
| test (adjacent) | `~/.local/bin/heavy --light node --test heavy-shim, aof-slot, limit-heavy, doctor 41` | 0 (36/36) | PASS |
| test (full suite) | CI `test (npm test, gated)` on AOCyberAI/aoforge-claude#196 after the push | pending at post time | see the objective's final report |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test resource-fixtures.test.cjs` (F1-F3: `fx.machineSequence is not a function`) | 1 | FAIL (correct) |
| GREEN (Task 1) | same | 0 | PASS (correct) |
| RED (Task 2) | `node --test backpressure.test.cjs paths.test.cjs` (9 new cases fail: jobSignals missing) | 1 | FAIL (correct) |
| GREEN (Task 2) | same plus gate-agents.test.js | 0 | PASS (correct) |
| RED (Task 3) | `node --test runner.test.cjs slots.test.cjs` (16 of 19 new cases fail) | 1 | FAIL (correct) |
| GREEN (Task 3) | same | 0 | PASS (correct) |

Cases 14, 19 and 24 passed at RED: they assert an absence (no signal read with only a stuck holder, a light job never consults readMachine, a fresh record takes no pulse) that the pre-gate code also had. They pin that behaviour against the new gate.

## Post-TRD Verification

- Auto-fix cycles used: 1 (case 26 read the job history at real time; the record is stamped by the fake clock, so the case reads it at that time)
- Must-haves verified: 7/7
- Gate failures: None locally; full suite on CI

## Pinned tests and their fixture changes

| Test | Change |
|---|---|
| runner `96-05 9.` | none: the inline reading is fresh, so no pulse; one sysctl for the whole wait still holds |
| runner `96-05 13.` | none: no heavy holder, so the floor skips the signals and markStuck; B makes zero exec calls |
| runner `95-03 1.` to `95-03 10.` | `capacityAt` also writes a calm `fx.pulseCacheFile(h, {now: T0})`; their polls read the cache and take no pulse; `95-03 10.` still counts one readCapacity per poll |
| runner `15 (93-08).` | none: it holds no heavy holder (the floor) |
| runner `95-02 6.`, `7.`, `13c.` | none: `waitOpts` passes no readMachine, so today's poll runs |
| runner `95-02 8.` | none: the stuck holder alone is the floor; markStuck runs once, before the claim |
| runner `95-02 1.` to `4b.` | untouched |

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs` — machineSequence, pulseSequence (pulseSeams refactored over pulseSeamsWith), pulseCacheFile
- `plugins/aoforge/aoforge/bin/lib/resources/paths.cjs` — swap_free_floor_gib, pulseFile, pulseLockFile
- `plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs` — jobSignals, swapFreeSignal, the shared builders, the pulse cache and lock
- `plugins/aoforge/aoforge/bin/lib/resources/slots.cjs` — requireNoHeavyHolder under the claim lock
- `plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` — the gate, the busy reason, runJob's readMachine, header paragraph
- tests beside each; `slots.test.cjs` now takes the forbidRealExec guard and ends with its case

## Decisions Made

- `swap_free_bytes`/`swap_total_bytes` are returned only with a `pulseCache`: the TRD asks both for the fields and for every 98-01 machineSignals case (which deepEqual the whole result) to pass unchanged; gating them on the runner's option meets both, and the agent gate never sees free swap.
- The null-claim reason is `machine busy: another heavy job is starting; <n> heavy running`: the TRD gives no text for a claim refused with the signals unread (floor) or clear.
- On a gated poll a change of what holds the job back (memory, slots, machine busy) prints at once; the ungated poll is unchanged.
- A pulse-lock error other than EEXIST (an unwritable state dir) takes no pulse: `no new reading: pulse cache unavailable (<code>)`, so the bound of one pulse per 120 s holds even then.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Case 26 read the job history at real time**
- **Found during:** Task 3
- **Issue:** the job record is stamped by the case's fake clock (2026-12-28), outside the helper's one-hour window at real time
- **Fix:** the case reads the history with the fake clock
- **Files modified:** runner.test.cjs
- **Commit:** 7f85703b

### Interpretations

- machineSignals' two swap fields only with pulseCache (see Decisions).
- runJob's `readMemory` now passes `platform`, `procRoot` and `cpus` to `probe.readMemory` (undefined in production, so the same defaults); without it a Linux CI runner would read `/proc` in cases 24-27 instead of the fake sysctl.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

100-02 can build on `runner.waitForSlot`'s gate (a promoted light job waits in the heavy lane and gets these signals) and on `fx.machineSequence`.

## Self-Check: PASSED

All six commits found; every modified file present.
