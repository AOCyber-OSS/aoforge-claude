---
objective: 96-limits-derived-from-the-machine
job: "05"
subsystem: resources
tags: [node, resources, capacity, hooks, doctor]
requires:
  - objective: 96-04
    provides: "agents_total in the capacity record; DEFAULT_LIMITS with no agents_total"
provides: ["readCapacity({inline}) takes a light reading when there is no usable check", "the runner and the agent gate read inline; the gate refreshes a stale check"]
affects: [resources, gate-agents, doctor]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
    - plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js
    - plugins/aoforge/hooks/planning-writes.audit.test.js
key-decisions:
  - "An inline reading is taken only when there is no usable check (missing, corrupt or over 24 h); a 90 min to 24 h old check stays stale and the gate starts one detached refresh, never re-read inline"
  - "Spawned-hook test matrices set AOFORGE_RESOURCES_NO_REFRESH=1 in their shared env so no spawned gate reads the real machine"
requirements-completed: [RES-35, RES-37]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 20min
completed: 2026-12-29
---

# Objective 96 TRD 05: A light reading on the spot instead of fixed fallback limits Summary

## Progress
- [x] Task 1: Fixture seams for a fake machine to read inline — 48fe67ea
- [x] Task 2: readCapacity reads inline when there is no usable check — a6290070
- [x] Task 3: The runner, the agent gate and doctor check 40 — 8018398d

**With no usable capacity check, readCapacity({inline: true}) takes one light reading on the spot and writes it as the machine's check; the runner and the agent gate use it, the gate refreshes a stale check in the background, and doctor 40 no longer promises fixed defaults.**

## Performance
- Started 19:59, completed 20:20 (local), about 20 min; 3 tasks; 9 files changed (7 code and test files in the TRD, plus the two hook-matrix env fixes).

## Accomplishments
- `fx.machineSeams()` / `fx.failingMachineSeams()`: a fake Mac (exec, platform, cpus, procRoot) that records every call.
- `readCapacity`: `inline: true` with no file, a corrupt file or one over 24 h runs `runCheck({kind: 'light'})` with the caller's seams and returns its limits plus `inline {taken, why, took_ms}`; a 30 min or 2 h old file is never re-read; `AOFORGE_RESOURCES_NO_REFRESH=1` gives `{taken: false, why: 'off'}`; a throwing check gives `{taken: false, why: 'failed', error}` and the fixed fallback, never a throw. `writeJsonAtomic` writes through `capacity.json.<pid>.tmp` and removes it in a finally. The null-memory reason names the fixed numbers.
- Runner: both reads pass `inline: true` and the machine seams; the limits line says `fixed fallback (<why>)` in place of `defaults`.
- Agent gate: `inline: true` with seams `exec`, `platform`, `procRoot`, `cpus`, `isAlive`; a stale check starts one `refresh.maybeRefresh` in its own try/catch; the fallback line is `no capacity check and no reading (<why>): 1 per session`.
- Doctor 40: new warn texts and the machine-wide ok line.

Case 1 `inline` object, as printed (idle fake Mac): `{"taken":true,"why":"no capacity check","took_ms":2}`, limits heavy 4, light 1, agents_total 17, share 17; exec calls `sysctl`, `vm_stat`, `docker` (the container count; no `du`, no `docker system df`).

Case 12 doctor texts, as printed:
- missing: `no capacity check yet; the next heavy job or Agent call takes a light reading`
- 26 h old: `capacity check is 26h old; the next heavy job or Agent call takes a light reading`
- 96 record: `heavy 2, light 2, agents 8 machine-wide (8 per session) (normal, checked 09:00)`
- 3.4.0 record: `heavy 2, light 1, agents 1 (busy, checked 09:00)`

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixture seams | `heavy --light node --test capacity.test.cjs resource-fixtures.test.cjs` | 0 | PASS |
| 2: readCapacity inline | `heavy --light node --test capacity.test.cjs refresh.test.cjs slots-view.test.cjs` (67 tests) | 0 | PASS |
| 3: runner, gate, doctor 40 | `heavy --light node --test runner.test.cjs gate-agents.test.js 40-resource-capacity.test.cjs agents-cap.e2e.test.js aof-slot.test.cjs` (75 tests) | 0 | PASS |
| fix: hook matrices | `heavy --light node --test hook-coexistence.test.js planning-writes.audit.test.js` (348 tests) | 0 | PASS |

## Task Commits

| Task | Commits | Type |
|---|---|---|
| 1 | 84211366 (RED), 48fe67ea (GREEN) | test, feat |
| 2 | 527019f6 (RED), a6290070 (GREEN) | test, feat |
| 3 | 7362a448 (RED), 8018398d (GREEN) | test, feat |
| fix | b58e056f | test |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test capacity.test.cjs runner.test.cjs gate-agents.test.js 40-resource-capacity.test.cjs` | 0 | PASS |
| full suite | `heavy npm test` (load5 6.82 at start; 16629 tests, 16532 pass, 11 fail, 86 skipped) | 1 | PASS (known base failures only, after the fix below) |

Full-suite failures: aoforge-watch 5 and handoff-e2e 4 (node-pty missing), roadmap-reconcile E2E1 (fully ticked SUMMARY before finalize; rerun after finalize), and one new: `hook-coexistence.test.js` "11. the composed result keeps both sides and never lifts a decision" (gate-agents expected a deny). That one is fixed in b58e056f and passed on its own rerun (348 of 348); the full suite was not run a second time (one full run per TRD).

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED case 1 | `capacity.test.cjs` 96-05 1 (0 sysctl calls) | 1 | FAIL (correct) |
| RED cases 2-8 | the same cases against the committed capacity.cjs (`git checkout HEAD --`, then restored) | 1 | FAIL (7 of 7, correct) |
| GREEN cases 1-8, 9, 10 | `capacity.test.cjs` | 0 | PASS |
| RED case 9 | `runner.test.cjs` 96-05 9 (0 sysctl calls) | 1 | FAIL (correct) |
| RED cases 10, 11, 14 | `gate-agents.test.js` (allowed vs deny; 0 spawns) | 1 | FAIL (correct) |
| RED cases 1, 2, 12 | `40-resource-capacity.test.cjs` (old texts) | 1 | FAIL (correct) |
| RED case 13 | `runner.test.cjs` 96-05 13 against the committed gate and runner (A took no reading) | 1 | FAIL (correct) |
| GREEN cases 9-13 | the Task 3 verify set | 0 | PASS |

## Post-TRD Verification
- Auto-fix cycles used: 1 (the hook-matrix env).
- Must-haves verified: `rg -n "inline: true"` finds runner.cjs:473 and gate-agents.js:129; `rg -n "inline"` finds nothing in doctor 40, slots-view.cjs or refresh.cjs. runner.test.cjs and gate-agents.test.js end with their `forbidRealExec` check passing.
- Real state: `ls -lT ~/.claude/aoforge/state/resources/` before and after: `capacity.json` and `overrides.json` unchanged (09:47); `agents/` changed at 20:13:41 only in `ccb99104-….json`, this session's own registry (the real track-agents hook), not a test.
- Gate failures: the coexistence case above, fixed.

## Files Created/Modified
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs` and `resource-fixtures.test.cjs`: the machine seams.
- `plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` and `capacity.test.cjs`: the inline read, the per-pid temp file, the fallback reason; `runCheck` passes `isAlive` through to the probe.
- `plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` and `runner.test.cjs`.
- `plugins/aoforge/hooks/gate-agents.js` and `gate-agents.test.js`.
- `plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs` and its test.
- `plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js`, `hook-coexistence.test.js`, `planning-writes.audit.test.js`: the reading switched off for spawned hooks.

## Decisions Made
- See key-decisions. The case 9 check line is the waiter's `heavy slots now 1 (was 2; capacity check HH:MM)` line (an override is cleared mid-wait so the runner prints it); three looks = the first plus one after each of two sleeps.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] runCheck passes the caller's isAlive to the probe**
- **Found during:** Task 3
- **Issue:** the runner and the gate pass `isAlive` to `readCapacity`, but `runCheck` did not hand it to the probe's agents step, so an inline reading would count agents with the real liveness check.
- **Fix:** one line in `runCheck`'s probe options (capacity.cjs is outside Task 3's file list).
- **Commit:** 8018398d

**2. [Rule 1 - Bug] spawned hooks in the test matrices read the real machine**
- **Found during:** the full suite
- **Issue:** `hook-coexistence.test.js` and `planning-writes.audit.test.js` spawn the real `gate-agents.js` with a temp HOME, the real PATH and no capacity file. After this TRD that gate takes a light reading of this machine (sysctl, vm_stat, ps; read-only commands, written only into the temp home). The coexistence case then saw room and allowed a call it expected to deny; the audit case passed silently.
- **Fix:** `AOFORGE_RESOURCES_NO_REFRESH: '1'` in both shared `hookEnv` builders, with a comment; the coexistence label says "no reading". The TRD's recovery named only aof-slot and heavy-shim; those already set it (`aof-slot.test.cjs` env, `fx.shimEnv`, `limit-heavy.test.js`), as do the agents E2E (every home has a fresh check).
- **Files modified:** coexistence-fixtures.js, hook-coexistence.test.js, planning-writes.audit.test.js
- **Commit:** b58e056f

**3. Named test changes (as the TRD lists):** capacity.test.cjs case 9 (the null-memory reason) and case 10 (no `capacity.json*.tmp` left); gate-agents.test.js case 14 (no file: machineSeams and two calls allowed; with NO_REFRESH `no capacity check and no reading (off): 1 per session`); runner.test.cjs `jobOpts` gains `cpus: () => 10`; doctor 40 cases 1 and 2 assert the whole new texts. Not named in the TRD: runner.test.cjs case 17 (peak RSS) sets NO_REFRESH, because its exec answers only ps and an inline reading would spend its answers on sysctl and vm_stat; gate-agents.test.js gains a `forbidRealExec` guard and its final check.

## Issues Encountered
- During the one full suite, before the fix, the two spawned-hook matrix cases each ran a real light reading of this machine (read-only commands, output written into their temp homes). Nothing under the real `~/.claude/aoforge/state/resources/` changed.

## User Setup Required
None.

## Next Objective Readiness
96-06 (explanations and docs) can describe the inline reading, the `fixed fallback (<why>)` and `no capacity check and no reading (<why>)` texts, and the new doctor 40 lines as printed above.

## Self-Check: PASSED
