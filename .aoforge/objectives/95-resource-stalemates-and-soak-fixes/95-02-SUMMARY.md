---
objective: 95-resource-stalemates-and-soak-fixes
job: "02"
subsystem: resources
tags: [node, limiter, stuck-check]
requires:
  - objective: 95-01
    provides: "stuck.cjs observe/verdict, progress.json store, session attribution"
provides:
  - "Waiter lines mark a stuck holder: STUCK (no CPU, no output; session id and name, worktree, pid)"
  - "resources slots: stuck column, attributed (you), stuck check unavailable line, full verdict in --json"
  - "Runner heartbeat: child_pid and meta.progress in the runner's own slot meta; one owner notice per stuck_minutes"
  - "Gave-up (75) names who to ask; AOForge never signals a holder"
  - "forbidRealExec guard in every resource test file that reaches observe"
affects: [95-03, 95-04, 95-09]
tech-stack:
  added: []
  patterns:
    - "Owner heartbeat into the runner's own slot meta (updateSlotMeta refuses another pid's slot)"
    - "Shared window step stuck.advanceEntry for observers and the owner"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
key-decisions:
  - "observe trusts a plugin holder's own heartbeat only while it is under 3 minutes old; older, the holder is sampled from child_pid like any other"
  - "A write to the job's output file within 2 s after the runner's own notice is the notice, not job output"
  - "Three failed heartbeat samples in a row stop the heartbeat with one stderr line; the job keeps running"
  - "(you) in resources slots follows the attributed session (meta, else the process tree), never the viewer's env alone"
requirements-completed: [RES-21, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 30min
completed: 2026-12-29
---

# Objective 95 TRD 02: Stuck marks where people look, and a notice for the owner Summary

**A waiter, a `resources slots` reader and the owning runner now all see a stuck holder, with its session, worktree and pid; nothing in AOForge signals it.**

## Performance

- Started: 2026-12-29T17:47Z
- Completed: 2026-12-29T18:16Z
- Duration: 30min
- Tasks: 3/3
- Files modified: 13

## Progress
- [x] Task 1: Fixture builders, CPU/lsof scenarios, and fake exec in every existing helper — 8c41443d
- [x] Task 2: Runner heartbeat and the owner's notice — 4197bdee
- [x] Task 3: Stuck marks in the waiter's messages and in resources slots — 0d46f40d

## Accomplishments

What the three audiences see, from the tests (B's stalled old-script build_runner in heavy slot1):

Waiter (case 6):
```
[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 old script bash -c 1h01m STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/flutter, pid 4242); 0 ahead; waited 0m00s
```

Gave up, exit 75 (case 8), after the usual gave-up line:
```
[aoforge] slot1 looks stuck: ask session bbbbbbbb ("B session") to stop pid 4242, or stop it yourself if it is yours; AOForge does not stop another session's job.
```

`aof-tools resources slots` row (case 10):
```
  slot1  old script (bbbbbbbb "B session")  bash -c 'gen_api.sh && dart pub run build_runner build'  1h01m  pid 4242  .../aodex/flutter  STUCK no CPU 59m, no output 61m
```
With a failing `ps`, one line after the heavy block: `stuck check unavailable: ps exited 1: ps: boom`.

Owner notice in the owning session's Bash output (case 3):
```
[aoforge] fake-job --ms has used no CPU for 15m and written no output for 75m while holding heavy slot 1; 0 waiting. If it hangs, stop it: AOForge will not.
```

- Task 1: `pluginMeta`, `cpuScenario`, `quietCpuScenario`, `forbidRealExec` fixtures; every runner, slots-view, resources-cli and stuck test helper carries a fake exec, and each of those files ends with `no test in this file called the real exec`.
- Task 2: `slots.updateSlotMeta` (refuses a slot whose owner line names another pid); `runJob` writes `child_pid` after spawn; a heartbeat (`heartbeatEveryMs`, default 60 s, unref'd) samples the child's tree with one `ps`, runs lsof only when the CPU did not move, writes `meta.progress`, and prints the owner notice at most once per `stuck_minutes`. `stuck.advanceEntry` is the window step shared with observers.
- Task 3: `observe` uses a heartbeat under 3 minutes old instead of sampling; `waitForSlot` marks stuck holders each poll and prints again when the set of stuck slots changes; the gave-up message names who to ask; `slotsView` runs one `observe` for both kinds, adds the stuck column, the attributed `(you)` and `stuck_error`; `resources slots` passes `exec`, `platform`, `procRoot` (and an `isAlive` seam) through.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures and fake exec everywhere | `heavy --light node --test resource-fixtures.test.cjs runner.test.cjs slots-view.test.cjs resources-cli.test.cjs stuck.test.cjs` | 0 (75/75) | PASS |
| 2: Heartbeat and owner notice | `heavy --light node --test runner.test.cjs slots.test.cjs stuck.test.cjs` | 0 (48/48) | PASS |
| 3: Stuck marks for waiters and resources slots | scoped gate below (6 files) | 0 (97/97) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 2e83e20d | test (RED F1-F4) |
| 1 | 8c41443d | feat (GREEN) |
| 2 | 605876c7 | test (RED cases 1-5, 4b) |
| 2 | 4197bdee | feat (GREEN) |
| 3 | 27c05d3a | test (RED cases 6-13, 13c) |
| 3 | 0d46f40d | feat (GREEN) |
| - | dcfda7cc | fix (stack-neutrality guard: doc comment) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test runner.test.cjs slots.test.cjs stuck.test.cjs slots-view.test.cjs resources-cli.test.cjs resource-fixtures.test.cjs` | 0 (97 tests, 97 pass) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16412 tests, 16315 pass, 11 fail) | PASS (known base failures only, after the fix below) |
| stack-neutrality rerun | `~/.local/bin/heavy --light node --test stack-neutrality.repo.test.cjs` | 0 (9/9) | PASS |

Full-suite failures (11):
- 10 known base failures: aoforge-watch.test.cjs (3: foreground daemon, start refuses, 1b stale pid file) and handoff-e2e.test.cjs (6), both without node-pty; roadmap-reconcile.test.cjs E2E1 (TRD in progress).
- 1 mine: stack-neutrality.repo.test.cjs "no core file names a pack-owned stack outside ALLOW". A runner.cjs doc comment quoted the example worktree `.../aodex/<stack dir>`. Fixed in dcfda7cc (the comment now says `.../aodex/app`); the guard file rerun alone passes 9/9. Tests and fixtures are exempt from the guard, so the test strings keep the real 12-29 path. I did not rerun the full suite for a comment-only change.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F4 | `heavy --light node --test resource-fixtures.test.cjs` (95-02 F*) | 1 | FAIL (correct) |
| GREEN F1-F4 | same | 0 | PASS (correct) |
| RED case 1 | `node --test --test-name-pattern "^95-02" runner.test.cjs slots.test.cjs` (child_pid undefined) | 1 | FAIL (correct) |
| RED case 5 | same (updateSlotMeta returned true for B's slot) | 1 | FAIL (correct) |
| RED case 2 | same (`beats: 0`) | 1 | FAIL (correct) |
| RED case 3 | runner.test.cjs 95-02 (no notice) | 1 | FAIL (correct) |
| RED cases 4, 4b | runner.test.cjs 95-02 with the notice condition forced true (mutation, restored); 4b also had no stop rule yet | 1 | FAIL (correct) |
| GREEN cases 1-5, 4b | runner.test.cjs slots.test.cjs stuck.test.cjs | 0 (48/48) | PASS (correct) |
| RED case 6 | runner.test.cjs `^95-02 6` (no mark) | 1 | FAIL (correct) |
| RED case 9 | stuck.test.cjs (ps ran for a fresh heartbeat) | 1 | FAIL (correct) |
| RED cases 7, 8 | runner.test.cjs (one line only; no "looks stuck" line) | 1 | FAIL (correct) |
| RED case 10 | slots-view.test.cjs (no stuck column) | 1 | FAIL (correct) |
| RED cases 11, 13 | slots-view.test.cjs with `(you)` from meta only and the unavailable line removed (mutations, restored) | 1 | FAIL (correct) |
| RED case 12 | resources-cli.test.cjs (exec not passed through) | 1 | FAIL (correct) |
| GREEN all | scoped gate | 0 (97/97) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (waiter mark, slots mark and attributed `(you)`, owner notice not counted as output, no signal to a holder, no real exec in tests)
- `rg -n "\.kill\(" plugins/aoforge/aoforge/bin/lib/resources/`: only `child.kill(sig)` (runner signal forwarding to its own child) and `process.kill(pid, 0)` (liveness probe in slot-dirs.cjs)
- `rg MUTATION` over resources and fixtures: empty
- Gate failures: the stack-neutrality guard (fixed in dcfda7cc); otherwise only the 10 known base failures
- Live `~/.local/bin/heavy` sha256 51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb (unchanged); no `progress.json` in the real state directory

## TDD Exceptions

None.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`: pluginMeta, cpuScenario, quietCpuScenario, forbidRealExec, stalledOldScript
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`: 95-02 F1-F4
- `plugins/aoforge/aoforge/bin/lib/resources/probe.cjs`: default exec looks up `realExec` at call time
- `plugins/aoforge/aoforge/bin/lib/resources/runner.cjs`: heartbeat, owner notice, child_pid, stuck marks, change-driven status line, gave-up "looks stuck" line
- `plugins/aoforge/aoforge/bin/lib/resources/slots.cjs`: updateSlotMeta
- `plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs`: safeExec, advanceEntry, heartbeat trust, isAlive seam
- `plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs`: stuck column, attributed `(you)`, stuck_error
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs`: passes exec, platform, procRoot, isAlive to slotsView
- Tests: runner, slots, stuck, slots-view, resources-cli

## Decisions Made

- The heartbeat is trusted for 3 minutes (three beats at the 60 s default), so one late beat does not drop to sampling, and a hung or paused runner stops being believed quickly.
- The owner notice goes to the runner's own stderr, which is the job's fd 2 as well, so it lands in the job's output file; a write within 2 s after the notice is treated as the notice.
- A stuck holder in the waiter's line keeps the old holder text and appends the mark, so existing log scrapers still match.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing guard coverage] probe.cjs default exec**
- **Found during:** Task 1
- **Issue:** `probe.withDefaults` captured `realExec` at load time, so `forbidRealExec()` would not see probe's own calls.
- **Fix:** the default exec looks up `module.exports.realExec` at call time.
- **Files modified:** probe.cjs
- **Commit:** 8c41443d

**2. [Rule 3 - Blocking] observe threw on a throwing exec**
- **Found during:** Task 1 (F3)
- **Issue:** with the guard in place, a throwing exec made `observe` throw, breaking its never-throws contract.
- **Fix:** `safeExec` turns a throw into an `{error}` result for ps and lsof.
- **Files modified:** stuck.cjs
- **Commit:** 8c41443d

**3. [Rule 1 - Bug] Stack name in a core doc comment**
- **Found during:** full suite
- **Issue:** the `stuckMark` doc comment in runner.cjs named a pack-owned stack in its example worktree path.
- **Fix:** neutral example path.
- **Files modified:** runner.cjs
- **Commit:** dcfda7cc

### Additions and differences

- Case 4b (three failed beats stop the heartbeat with one line; the job keeps running) is beyond the TRD's test list; it covers the heartbeat's own failure rule.
- Case 13 is split: 13 in slots-view (dead holder, failing ps) and 13c in runner (an observe failure leaves the waiter's line unmarked). 13c passed on its first run, because observe's failed-sample handling from 95-01 already leaves every holder unmarked; it is kept as a guard case and has no RED.
- Cases 4, 11 and 13 were written after the code they test, so their RED comes from a temporary mutation of that code (restored, never committed).
- `fx.stalledOldScript` (B's 12-29 stall as one holder) was added to the fixtures in Task 3 and is shared by runner, slots-view and resources-cli tests. It has no test of its own; cases 6, 8, 10-13 exercise it.
- `runResourcesCli` gained an `isAlive` seam (default unchanged: the real signal-0 probe) so fake pid 4242 holds its slot on any machine.
- `waitForSlot`'s gave-up result now also carries `held` (the marked holders), so `runJob` can name who to ask.
- The runner's `jobOpts` test helper sets `platform: 'darwin'`, so the heartbeat's output lookup always goes through the fake exec (lsof) and never reads a real `/proc`.

## Issues Encountered

- Heavy contention on the shared light slot (waits of 0-1m20s per run). No timing flakes in the scoped files.
- The first beat-machine helper moved the fake clock before answering each `ps`, which put the 15-minute mark one beat late; fixed in the helper (the clock now moves after each answer).

## User Setup Required

None.

## Next Objective Readiness

95-03 (waiters re-read limits) can build on `waitForSlot`'s per-poll path; the change-driven status line added here (print when the stuck set changes) is the same mechanism 95-03 needs for limit changes.

## Self-Check: PASSED

- All 13 modified files exist; all 7 commits found (2e83e20d 8c41443d 605876c7 4197bdee 27c05d3a 0d46f40d dcfda7cc).
- Scoped gate 97/97; full suite only the 10 known base failures after dcfda7cc.
