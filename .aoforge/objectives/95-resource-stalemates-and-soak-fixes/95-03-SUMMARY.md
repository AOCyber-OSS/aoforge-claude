---
objective: 95-resource-stalemates-and-soak-fixes
job: "03"
subsystem: resources
tags: [node, limiter]
requires:
  - objective: 95-02
    provides: "waitForSlot per-poll stuck marks and change-driven status line"
provides:
  - "waitForSlot re-reads the limits every poll through a readLimits seam; runJob passes limitsFor(readCapacity(...))"
  - "A count change prints `<kind> slots now N (was M; override by <8> until HH:MM: <reason> | capacity check HH:MM | defaults)`"
  - "Status lines print on the first wait, on a count, held-set or stuck-set change, otherwise once a minute"
  - "limits --set and limits --clear say jobs already waiting apply it on their next poll"
  - "scriptedClock fixture for multi-poll waits"
affects: [95-04]
tech-stack:
  added: []
  patterns:
    - "Per-poll re-read of small state files instead of a value frozen at start"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
key-decisions:
  - "runJob's own first readCapacity is poll 1's read; readLimits runs at the top of polls 2..n, so readCapacity runs exactly once per poll"
  - "A failed limits read prints once per distinct error and keeps the previous limits until a read succeeds"
  - "The count-change line names the override only when the override sets this kind's slots; otherwise the capacity check time, or defaults"
requirements-completed: [RES-22, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-29
---

# Objective 95 TRD 03: Waiters re-read limits and holders on every poll Summary

**A job already waiting now sees `limits --set`, a cleared override, a finished capacity check or a new admission size on its next 2-second poll, and says what changed and who set it.**

## Performance

- Started: 2026-12-29T18:17Z
- Completed: 2026-12-29T18:32Z
- Duration: 15min
- Tasks: 2/2
- Files modified: 6

## Progress
- [x] Task 1: A scripted fake clock for multi-poll waits — fee031ff
- [x] Task 2: readLimits each poll and change-driven status lines — 019d73e0

## Accomplishments

From the tests (A waiting at 1/1 behind B in heavy slot1):

```
[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 session bbbbbbbb go test 5m; 0 ahead; waited 0m00s
[aoforge] heavy slots now 2 (was 1; override by bbbbbbbb until 08:30: soak)
[aoforge] got heavy slot 2 after 0m02s
```
(The HH:MM is local time; the tests compute it the same way.)

- `limitsFor(rc, kind, label)` -> `{count, admitBytes, override, checked_at}` (exported), moved out of `runJob`.
- `waitForSlot` keeps working with fixed `count`/`admitBytes` (every pre-95-03 caller and test); with `readLimits` it re-reads at the top of each poll after the first. A throw or a count below 1 keeps the previous limits with one `could not re-read the limits (<message>); keeping heavy slots N` line.
- `runJob` takes a `readCapacity` seam (default `capacity.readCapacity`), used for the first read and inside `readLimits`.
- The `slots: <held>/<count>` text, the claim's count and the admission size all use this poll's limits, so the gave-up message carries the last poll's count and reason.
- `resources limits --set` and `--clear` (when an override was removed) end with ` (jobs already waiting apply it on their next poll)`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: scriptedClock | `heavy --light node --test resource-fixtures.test.cjs` | 0 (27/27) | PASS |
| 2: readLimits and status lines | `heavy --light node --test runner.test.cjs resources-cli.test.cjs` (in the scoped gate) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 98562f16 | test (RED F1) |
| 1 | fee031ff | feat (GREEN) |
| 2 | 8ac445f6 | test (cases 1-10, hint) |
| 2 | 019d73e0 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test runner.test.cjs resources-cli.test.cjs resource-fixtures.test.cjs` | 0 (73 tests, 73 pass) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16424 tests, 16326 pass, 12 fail) | PASS (known base failures plus one timing flake) |
| flake rerun | `~/.local/bin/heavy --light node --test org-awareness-cli.test.cjs aoforge-watch.test.cjs` | 1 (40 tests, 32 pass, 4 fail: aoforge-watch only) | CLI1 PASS alone |

Full-suite failures (12):
- Known base: aoforge-watch.test.cjs (4 this run: foreground daemon, start refuses, `1. start --foreground keeps its pid file`, `C-1 start --project`; the set varies between 3 and 4 from run to run, and the same 4 fail with the file run alone), handoff-e2e.test.cjs (6), both without node-pty; roadmap-reconcile.test.cjs E2E1 (TRD in progress).
- Timing flake: org-awareness-cli.test.cjs CLI1 (`expected exit 0, got null` at its 10 s timeout under load). Run 1: failed in the full suite. Run 2 (file alone): passed in 5.8 s. Seen the same way in 95-01.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1 | `heavy --light node --test --test-name-pattern "^95-03" resource-fixtures.test.cjs` (`fx.scriptedClock is not a function`) | 1 | FAIL (correct) |
| GREEN F1 | `heavy --light node --test resource-fixtures.test.cjs` | 0 (27/27) | PASS (correct) |
| RED case 1 | runner.test.cjs `^95-03` (A stayed at 1/1 and gave up) | 1 | FAIL (correct) |
| GREEN case 1 | runner.test.cjs | 0 (27/27) | PASS (correct) |
| RED cases 3-8, 10 | runner.test.cjs `^95-03` against the committed pre-95-03 runner.cjs (working copy saved to scratch, restored after) | 1 (8 of 10 fail: 1, 3, 4, 5, 6, 7, 8, 10) | FAIL (correct) |
| RED case 9 | runner.test.cjs `^95-03 9` with every poll treated as news (mutation, restored) | 1 | FAIL (correct) |
| RED hint | resources-cli.test.cjs `^95-03` | 1 | FAIL (correct) |
| GREEN all | scoped gate | 0 (73/73) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (re-read every poll; `--set heavy_slots=2` reaches a waiter at 1/1 on its next poll and names who set it; a freed slot is claimed on the next poll and the gave-up message uses the last poll's limit; lines on change, otherwise once a minute)
- `rg -n "readLimits" runner.cjs`: the seam in `waitForSlot` (lines 168-181) and the closure in `runJob` (line 479)
- `rg MUTATION` over runner.cjs and resources-cli.cjs: empty
- Gate failures: none beyond the known base failures and the CLI1 timing flake

## TDD Exceptions

None.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`: `scriptedClock`
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`: 95-03 F1
- `plugins/aoforge/aoforge/bin/lib/resources/runner.cjs`: `limitsFor`, `limitsWhy`, `readLimits` per poll, `readCapacity` seam, status-line triggers
- `plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs`: 95-03 cases 1-10
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs`: the waiters hint
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs`: the hint case

## Decisions Made

- The first poll uses the values `runJob` just read; re-reading at poll 1 would double the reads (case 10 holds it to one per poll).
- A persistent read failure prints once, not every 2 s; a new error text prints again.
- When `readLimits` is given without an initial `count`, a failed first read throws, so `runJob`'s fail-open path ("limiter error; running without a slot") applies. `runJob` always passes the initial count, so this only matters to direct callers.

## Deviations from Plan

### Auto-fixed Issues

None.

### Additions and differences

- Cases 2 and 9 pass on the pre-95-03 runner too: re-listing holders every poll and the once-a-minute line already existed (the TRD says so for holders). Both stay as guards; case 9 has RED evidence from a mutation, case 2 has none.
- RED for cases 3-8 and 10 came from running the new cases against the committed pre-95-03 runner.cjs, because the code written for case 1 already covered them. Case 1 and the hint had an ordinary RED.
- The hint also follows `limits --clear` when an override was removed: clearing reaches waiting jobs the same way (case 3).
- `limitsFor` also returns `checked_at`, which the count-change line needs for `capacity check HH:MM`.
- `runJob` gained a `readCapacity` seam for case 10's counting.

## Issues Encountered

- One debugging step printed the whole committed runner.cjs into the transcript; it changed nothing on disk.

## User Setup Required

None.

## Next Objective Readiness

95-04 changes `freeSlots` to count every live holder; 95-03's case 3 (B in slot1, C in slot2, limit back to 1) will then read `slots: 2/1 held` instead of `1/1`, as the 95-04 TRD expects.

## Self-Check: PASSED

- All 6 modified files exist; commits 98562f16 fee031ff 8ac445f6 019d73e0 found.
- Scoped gate 73/73; full suite only known base failures plus the CLI1 flake (passes alone).
