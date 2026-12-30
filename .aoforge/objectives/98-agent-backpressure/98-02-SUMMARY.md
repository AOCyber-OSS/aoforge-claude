---
objective: 98-agent-backpressure
job: "02"
subsystem: resources
tags: [node, resources, backpressure, hooks]
requires:
  - objective: 98-01
    provides: "backpressure.cjs evaluate, machineSignals, readLiveSlots; probe.readPulse; the 98-01 fixtures"
provides:
  - "gate-agents.js admits a session's second or later subagent by backpressure: the live heavy queue, memory pressure, swap rate and load, with the failing signals' words in the refusal"
  - "agents.admit({backpressure, machineCeiling, burstCap, ceiling}) under the owned machine lock, with why first|ceiling|machine_ceiling|burst|backpressure|room; machineLimit removed"
  - "machineCount({withRecent: true}).recent_total, the admissions of every live session in the last 120 s (the burst cap)"
  - "the burst, backpressure and machine-ceiling refusal texts; machineDenyText removed"
  - "the gate's now seam for the record, the reading's age and the pulse"
affects: [gate-agents, agents, resources, 98-03, 98-04]
tech-stack:
  added: []
  patterns:
    - "signals are read and evaluated before the machine lock; the lock's 500 ms give-up is for the count only"
    - "spawned hooks get hp.HOOK_ENV (AOFORGE_RESOURCES_NO_REFRESH=1) so no spawned gate takes a pulse of the real machine"
key-files:
  created: []
  modified:
    - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
    - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/hooks/gate-agents.test.js
    - plugins/aoforge/hooks/agents-cap.e2e.test.js
key-decisions:
  - "Recent admissions count live reservations plus agents started at most 120 s ago: SubagentStart drops the reservation it replaces, so a used reservation counts once, as the started agent"
  - "The gate's backpressure path runs for any usable record (3.4.0, 96 or 98 shape); only rc.missing keeps the per-session fixed fallback, so no old record can bring back a memory-derived number"
  - "A busy machine lock admits with this session's reservation and skips every rule under the lock, the burst cap included (the 96-03 fail-open path kept)"
requirements-completed: [RES-40, RES-41, RES-42, RES-43, RES-45, RES-46]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 44min
completed: 2026-12-30
---

# Objective 98 TRD 02: The agent gate admits by backpressure Summary

**The agent gate now lets a session's second or later subagent through only while the machine's live heavy queue, memory pressure, swap rate and load are all clear, under a per-session floor of 1, the override and config ceilings and a core-count burst cap; the refusal names the failing signal with its numbers.**

## Performance

- Started 19:39 UTC, completed 20:23 UTC (44 min in all, 18 of them waiting for the 5-minute load to fall under 10: 25.56 at 14:55 local, 9.93 at 15:13); 3 tasks; 6 files changed, none new.

## Progress
- [x] Task 1: Fixtures: loaded and critical machines, live waiters for spawned hooks, a swap window line — 39efedcc (RED f5a41579)
- [x] Task 2: admit takes backpressure and ceilings; the gate evaluates the signals and words the refusal — b26c07b1 (RED ae5a7d87)
- [x] Task 3: The backpressure refusal end to end — b3f80455

## Accomplishments

- `agents.admitMachine` takes `backpressure` (`{clear, failed}`), `machineCeiling`, `burstCap` and `ceiling` and applies the rule, first match: own 0 allows (`first`); own at the per-session ceiling refuses (`ceiling`); the machine at an override `agents_total` refuses (`machine_ceiling`); recent admissions at the burst cap refuse (`burst`); a failing signal refuses (`backpressure`); otherwise allow with one reservation (`room`). It returns `{allowed, count, machine, sessions, recent, burstCap, ceiling, machineCeiling, why, failed, agents, pending}`. `admit` takes this path when `o.backpressure` is an object; `machineLimit` is gone.
- `machineCount({withRecent: true})` adds `recent_total`; without the option its result is exactly the 96-03 shape.
- `gate-agents.js`, for any record that is not `rc.missing`, reads the live queue and holders (`readLiveSlots`), the signals (`machineSignals`, with `readPulse` as its pulse) and evaluates them (`evaluate`) before the lock; the machine ceiling is only `rc.override.agents_total`; the burst cap is `opts.cpus ? opts.cpus() : os.cpus().length`. A `now` seam feeds `readCapacity`, `maybeRefresh`, `machineSignals` and `readPulse`.
- New refusals: burst, backpressure and machine ceiling (exact texts below); `ceilingDenyText` and the fallback `denyText` unchanged; `machineDenyText` removed with its export. The header's decision order now has the ten steps of the objective's rule.
- The E2E file is rewritten for backpressure through the real `gate-agents.js` and `track-agents.js` processes, every spawned gate with `hp.HOOK_ENV`.

Case 7's refusal (in process, `now` 12:00 UTC, the record 40 s old; HH:MM is local time):

```
AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now; reading at 06:59, 40 s old). This session runs 1 subagent(s); the machine runs 1 across 1 session(s). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

E2E case 18's refusal, as the spawned gate printed it:

```
AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 2 waiting for 1 slot(s) (0 held), more than the slots (queue read now; reading at 14:54, 0 s old). This session runs 1 subagent(s); the machine runs 1 across 1 session(s). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

Case 16b's burst refusal:

```
AOForge agent limit: 4 subagent(s) were admitted on this machine in the last 2 minutes, at the burst cap of 4 (the core count), so no new subagent now. This session runs 1 subagent(s); the machine runs 4 across 2 session(s). Every session keeps at least 1. Wait a minute or two for them to start their work, or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js` (26 tests) | 0 | PASS |
| 2: admit and the gate | `~/.local/bin/heavy --light node --test agents.test.cjs gate-agents.test.js track-agents.test.js hook-coexistence.test.js planning-writes.audit.test.js` (545 tests) | 0 | PASS |
| 3: E2E | `~/.local/bin/heavy --light node --test agents.test.cjs gate-agents.test.js agents-cap.e2e.test.js track-agents.test.js` (63 tests) | 0 | PASS |

Task 2 done checks: `rg -n "machineLimit|agents_total" plugins/aoforge/hooks/gate-agents.js` finds only the header's machine-ceiling step, the capacityLine comment, the machine-ceiling text's comment and the `rc.override.agents_total` line; `rg -n "withRecent" agents.cjs` finds the option (4 lines). gate-agents.test.js ends with its `forbidRealExec` case passing.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | f5a41579 | test |
| 1 GREEN | 39efedcc | feat |
| 2 RED | ae5a7d87 | test |
| 2 GREEN | b26c07b1 | feat |
| 3 (RED taken against the pre-Task-2 code and a scratch break; no production change) | b3f80455 | test |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test agents.test.cjs gate-agents.test.js agents-cap.e2e.test.js track-agents.test.js` | 0 | PASS (63/63) |
| test (full) | `~/.local/bin/heavy npm test` | 1 | PASS with the known base failures only: 17926 tests, 17822 pass, 10 fail (aoforge-watch 4 and handoff-e2e 5 without node-pty; roadmap-reconcile E2E1 before trd finalize), 94 skipped, 396 s |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F4 | `heavy --light node --test --test-name-pattern="98-02 F4" agents-cap.e2e.test.js` (`hp.loadedMachineScenario is not a function`) | 1 | FAIL (correct) |
| GREEN F4 | Task 1 verify | 0 | PASS (correct) |
| RED agents 1-6b | the eight cases against the committed agents.cjs (put back from HEAD, run, restored): `why` undefined, no `machine`, no LockTimeout, no `recent` | 1 | FAIL (correct), 8 of 8 |
| GREEN agents 1-6b | `heavy --light node --test agents.test.cjs` (23 tests) | 0 | PASS (correct) |
| RED gate 7-16b and the named changes | `heavy --light node --test gate-agents.test.js` against the committed gate (agents.cjs new): 21 of 27 fail | 1 | FAIL (correct) |
| GREEN gate | `heavy --light node --test gate-agents.test.js` (27 tests) | 0 | PASS (correct) |
| RED gate 14 (passes on the old gate: the fallback is unchanged) | scratch break `if (!rc.missing)` read as `if (true)`, case 14 only ("expected a decision"); reverted | 1 | FAIL (correct) |
| RED E2E 18-21 | the new E2E against the pre-Task-2 gate and agents.cjs (39efedcc, put in place and restored): 18, 19 no deny; 20 says "machine limit is 2 (capacity check ...)"; 21 the old machine text | 1 | FAIL (correct), 4 of 6 |
| RED E2E 17 (passes on the old gate: idle agents_total 17) | scratch break `bp.clear !== true` read as `true` in agents.cjs, case 17 only (A's second refused); reverted | 1 | FAIL (correct) |
| GREEN E2E | `heavy --light node --test agents-cap.e2e.test.js` (6 tests) | 0 | PASS (correct) |

Cases 9, 12 and 15 of 93-06, case 17 (hooks.json) and the file's guard pass on the old gate too: their meaning did not change (9: the first call passes; 12: a subagent's own call; 15: a corrupt registry fails open).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 7/7 (backpressure refusal with the signal's words: cases 7, 9, 18, 19; the floor and three ceilings: 12, 13, 20; the burst cap: 4, 6b, 16b; live queue, freshness and the pulse budget: 8, 10, 11; signals before the lock and the busy lock: 6, 15; the fixed fallback: 14; end to end with a dead session: 18, 21)
- Gate failures: none beyond the known base ones (aoforge-watch x4, handoff-e2e x5, E2E1 before trd finalize; the node-pty split between the two files differs from 98-01 run to run)
- `ls -lT ~/.claude/aoforge/state/resources/` before and after the focused runs: `capacity.json` (14:31:26), `agents/` (14:51:53), `overrides.json` and `history/` unchanged. `progress.json` and the `queue/heavy` and `queue/light` directory times moved: that is the real heavy limiter recording this session's own `heavy --light` waits and other sessions' jobs (both queue dirs are empty), not a test.
- Every spawned gate in the E2E got `AOFORGE_RESOURCES_NO_REFRESH=1` (`session().gate` builds `{...hp.HOOK_ENV, ...env}`) and HOME = a temp home; no spawned hook gets CLAUDE_PID; gate-agents.test.js `spawn` builds `{PATH, HOME, ...hp.HOOK_ENV}`.

## Named expected test changes

gate-agents.test.js (each case's comment carries the new expectation):

- 93-06 9, 11, 12, 15: the 3.4.0 `fresh({agents_per_session: 1})` record became `fx.signalsCapacityFile({now: Date.now(), load1: 12})`, so every second call is refused by load ("limit 1" still holds).
- 93-06 10: the exact backpressure refusal (load) in place of the per-session text.
- 93-06 13: B's 3 agents never count as A's: `This session runs 1 subagent(s); the machine runs 4 across 2 session(s).`
- 93-06 14: "an idle capacity of 3 allows a third" became "an idle signals record allows a third and a fourth"; the inline-reading half now says the record is fresh after the reading, so no pulse follows.
- 96-03 10 and 12: the backpressure text; 12's "agents_total 5" half became every signal clear (A at 1 allowed), then the load back over the cores (A refused at 2 of its own, 5 on the machine).
- 96-03 11: "without agents_total" became "the fixed fallback keeps the per-session text and leaves no machine.lock" (no file, the reading off).
- 96-04 11: the record is `fx.signalsCapacityFile({now: Date.now()})` (every signal clear).
- 96-04 12: the override agents_total=4 is now the machine-ceiling text.
- 96-05 10: no file: the inline reading, then every call clear (four calls); with B's 2 live heavy waiters A's next is refused naming the queue; switched off, 1 per session.
- 96-05 11: a 2 h old check starts one refresh and one pulse, exactly `sysctl` and `vm_stat` (the 96-shape record has no `reading`, so its signals come from a pulse).
- 96-03 15 is kept as 98-02 15.

agents.test.cjs: 96-03 5-8 moved from `machineLimit` to `machineCeiling` and `backpressure` (5 is 98-02 3: ceiling 6 with 6 running; 6 is 98-02 1: room while clear; 7: the per-session ceiling with every signal clear; 8 is 98-02 2: closed signals let every first through and refuse each second).

agents-cap.e2e.test.js: 96-04 13, 16 and 18 became backpressure (17: the idle machine allows every call; 19: the loaded machine, keeping 16's two calls in one message; 18's busy-machine limit 0 is gone, its meaning now in 19); 96-04 14, 15, 17, 19 and 20 kept their meaning as 98-02 18 (a session with none is let through; the machine opens again), 20 (the override ceilings) and 21 (a dead session never counts; isolation and the escapes).

## Files Created/Modified

- `plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js`: `loadedMachineScenario`, `criticalMachineScenario`, `liveWaiters`, `HOOK_ENV`.
- `plugins/aoforge/aoforge/bin/lib/resources/agents.cjs`: `RECENT_MS`, `recentIn`, the backpressure rule in `admitMachine`, `admit`'s dispatch on `o.backpressure`, `machineCount({withRecent})`.
- `plugins/aoforge/hooks/gate-agents.js`: the backpressure path, the `now` seam, three refusal texts, the header.
- `plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs`, `plugins/aoforge/hooks/gate-agents.test.js`, `plugins/aoforge/hooks/agents-cap.e2e.test.js`: the cases above.

## Decisions Made

- Recent admissions: live reservations (`pendingLive`, at most 120 s) plus agents not gone whose `started_at` is at most 120 s old. A SubagentStart drops the reservation it replaces, so a used reservation counts once.
- Every record that is not `rc.missing` takes the backpressure path, including a 3.4.0 record with only `agents_per_session`: its `heavy_slots` feeds the queue signal and its number is no longer used.
- The busy-lock path skips the burst cap with everything else under the lock, as the TRD says.

## Deviations from Plan

### Auto-fixed Issues

None in production code.

### Test-shape choices

- **Case 16b's order.** The TRD lists "session C's first is allowed; with `cpus: () => 5` A's call is allowed". C's reservation would make the recent count 5, so the case runs A at 5 cores (4 admissions, allowed) before C's first.
- **Case 15's lock time.** The registry keeps its own (real) clock, so the busy lock is written at the real time, not at the pulse seam's 12:00 UTC (a lock seven hours old would be taken over as stale).
- **E2E `assertAllowed`** now also asserts an empty stderr, so a require with a wrong relative path, which fails open, cannot pass silently (the TRD's error_recovery).
- **E2E 21** adds a fresh reservation to dead C's registry and a fourth session's first call, so a dead session's reservations are shown not to count either.

## Issues Encountered

- `git show <rev>:<path> --output=<file>` truncated the target to 0 bytes in this setup (twice); the RED runs put the committed files back with a plain redirect instead, and the new files were restored from `/private/tmp` copies each time (checked with `git status --short`).
- The light slot was held by other sessions' `go test` and `flutter test` runs several times; each wait was under 70 s.

## User Setup Required

None.

## Next Objective Readiness

- 98-03 (capacity reports backpressure) can now report `agents_total = running + room` with the gate no longer reading any record limit but `heavy_slots` and the override.
- 98-04 has the exact refusal texts above for HOOKS-REFERENCE and RESOURCES.md; CLAUDE.md's gate-agents line ("denies a subagent over the machine limit") is one of its two replacements.

## Self-Check: PASSED
- FOUND: the six modified files (resource-hook-fixtures.js, agents.cjs, agents.test.cjs, gate-agents.js, gate-agents.test.js, agents-cap.e2e.test.js)
- FOUND: commits f5a41579, 39efedcc, ae5a7d87, b26c07b1, b3f80455
