---
objective: 95-resource-stalemates-and-soak-fixes
job: "01"
subsystem: resources
tags: [node, limiter, stuck-detection]
requires:
  - objective: 93
    provides: "slot dirs, probe seams (realExec, treeRss), resource fixtures and PATH shims"
provides:
  - "lib/resources/stuck.cjs: PS_CPU_ARGV, parseCpuTime, parseElapsed, parsePsCpu, treeOf, outputFiles, attributeSession, verdict, observe"
  - "progress.json store under progress.lock, sampled at most once per 60 s machine-wide"
  - "resources.stuck_minutes (default 15); resourcePaths progressFile, progressLock, claudeSessionsDir"
  - "listHolders reads claude_pid, child_pid and progress from meta"
  - "fixtures: tmpBase, psCpuText, cpuTime, elapsed, processTree, STALLED_BUILD_RUNNER, lsofText, writeClaudeSession; lsof PATH shim"
affects: [95-02, 95-03, 95-04]
tech-stack:
  added: []
  patterns: ["shared observation store with single-flight lock (mkdir lock, stale after 10 s, atomic tmp + rename)"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
key-decisions:
  - "observe takes the full holder set (default both slot dirs, each tagged with its kind) and prunes progress entries not in it, so a partial list would drop other entries: callers pass all holders or none"
  - "A failed ps keeps the previous entries and is remembered for 60 s, so a failing ps still runs at most once a minute and a transient failure does not restart every CPU window"
  - "Session attribution is computed at sample time and stored per entry; observers between samples answer from progress.json without ps"
  - "outputFiles accepts lsof's stdout when it exits 1 with output (a pid that left since ps); exit 1 with no output is not visible"
  - "lsof runs for entries whose CPU mark is not this sample (cpu_mark_at !== now), which includes a first-sight back-dated mark"
requirements-completed: [RES-20, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 97min
completed: 2026-12-29
---

# Objective 95 TRD 01: The stuck-holder model Summary

**`stuck.cjs` judges every slot holder (plugin or old script) from one `ps` per minute machine-wide, `lsof` only for quiet trees, a shared `progress.json`, and names the owning session from meta or the Claude process up the tree, never the viewer's.**

## Performance

- Duration: 97 min (16:08 to 17:45 UTC); about 60 min of it was the full suite waiting for a heavy slot (both held by old-script callers, one for 1h16m)
- Tasks: 3 of 3
- Files: 2 created, 8 modified

## Progress
- [x] Task 1: Fixture builders for process trees, CPU times, lsof, Claude session files and /private/tmp homes — d512be0d (test), 8db765d7 (feat)
- [x] Task 2: Tree CPU sampling, the progress store and the CPU window — 1b52583b (test), 329cba32 (feat)
- [x] Task 3: Output idle time and session attribution — de10f0f1 (test), e238d0e9 (feat)

## Accomplishments

- `observe({home, env, fs, exec, now, platform, procRoot, holders, config})` returns `{holders, sampled, error}`; each live holder carries `stuck: {stuck, cpu_idle_ms, output_idle_ms, output, session_id, session_name, source, worktree}`, dead and starting holders `stuck: null`.
- CPU window per P-21: a first-seen tree whose live processes all ran `stuck_minutes` with at most 1.0 s CPU is back-dated to its youngest process (the 12-29 build_runner case reads stuck at 59 min); otherwise the window starts at the first sample and restarts on +0.5 s, a CPU drop or a changed pid set.
- Output per P-22: darwin `lsof -a -b -w -p <pids> -d 1,2 -Fpfn`, linux `<procRoot>/<pid>/fd/1|2`; only regular files count; none visible means CPU alone decides.
- Attribution per P-23: plugin meta `session_id` (name only when `sessions/<claude_pid>.json` names the same session), else the first ancestor with a `sessions/<pid>.json` whose `pid` field equals its name; else all null.
- `probe.realExec` is looked up at call time (`o.exec || probe.realExec`), ready for 95-02's `forbidRealExec`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture builders | `~/.local/bin/heavy --light node --test resource-fixtures.test.cjs slots.test.cjs runner.test.cjs` | 0 (45/45) | PASS |
| 2: CPU sampling, store, window | `~/.local/bin/heavy --light node --test stuck.test.cjs paths.test.cjs slot-dirs.test.cjs` | 0 (16/16) | PASS |
| 3: Output and attribution | `~/.local/bin/heavy --light node --test stuck.test.cjs resource-fixtures.test.cjs paths.test.cjs slot-dirs.test.cjs`; `rg -n "kill" stuck.cjs` empty | 0 (45/45) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | d512be0d | test (RED: F1-F6) |
| 1 | 8db765d7 | feat (GREEN) |
| 2 | 1b52583b | test (RED: 1-7, 10, 13, 16, paths, slot-dirs) |
| 2 | 329cba32 | feat (GREEN) |
| 3 | de10f0f1 | test (RED: 8, 9, 10b, 11, 12, 14, 15) |
| 3 | e238d0e9 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test stuck.test.cjs resource-fixtures.test.cjs paths.test.cjs slot-dirs.test.cjs` | 0 (45 pass) | PASS |
| test (full) | `~/.local/bin/heavy npm test` | 1 (16389 tests, 16292 pass, 11 fail) | PASS (only known base failures plus one timing flake, see below) |

Full-suite failures:
- `aoforge-watch.test.cjs`: foreground daemon writes PID file...; start refuses when daemon already running; C-1 start --project (node-pty missing, known)
- `handoff-e2e.test.cjs`: write pending -> daemon executes...; disallowed command...; idempotency...; multi-record...; LK-1; LK-2 (node-pty missing, known)
- `roadmap-reconcile.test.cjs` E2E1 SELF-TEST (in-progress TRD, known)
- `org-awareness-cli.test.cjs` CLI1 (timed out at 10.0 s under full-suite load); rerun alone: `~/.local/bin/heavy --light node --test org-awareness-cli.test.cjs` exit 0, 5/5, CLI1 4.7 s. Timing flake.

## TDD Evidence

One case at a time in the working tree; each RED run below was observed before the code it needed. Where the code already existed when the case was written (the observe flow was written whole for case 4), RED was shown with a temporary mutation of that code, then reverted (never committed).

| Phase | Case | Exit Code | Expected |
|---|---|---|---|
| RED | F1 (`fx.psCpuText is not a function`), F2, F3, F4, F5 (+ test 11 updated), F6 (`unknown tool "lsof"`) | 1 | FAIL (correct) |
| GREEN | F1-F6 with 93's fixtures, slots and runner tests | 0 | PASS |
| RED | 1-3 (`Cannot find module './stuck.cjs'`), 4 (`observe is not a function`), paths 1, slot-dirs 4 | 1 | FAIL |
| RED | 5 (+2.0 s did not restart the window), 6 (pid set change), 7 (strengthened: same pid set and CPU under a new owner line) | 1 | FAIL |
| RED (mutation) | 10 (60 s gate removed), 13 (config ignored), 16 (ps failure ignored) | 1 | FAIL |
| GREEN | 1-7, 10, 13, 16, paths, slot-dirs | 0 | PASS (16/16) |
| RED | 8 (`not visible` != `idle`), 11 (no attribution), 12 (A borrowed via reused-pid file), 15 (lsof on linux) | 1 | FAIL |
| RED (mutation) | 9 (isFile filter removed), 10b (lsof for every tree), 14 (an exec `kill` call) | 1 | FAIL |
| GREEN | all 17 stuck cases + fixtures, paths, slot-dirs | 0 | PASS (45/45) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (idle tree stuck with idle times; old-script holder by pid; first-sight shortcut; one ps per 60 s and lsof only for quiet trees; attribution meta -> process tree, never the viewer)
- `rg -n "os.homedir|/Users/" stuck.test.cjs` prints nothing; `rg -n "kill" stuck.cjs` prints nothing
- `~/.claude/aoforge/state/resources/progress.json` does not exist after the suite
- Gate failures: none beyond the known base and the CLI1 timing flake

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs` (new): the model
- `plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` (new): cases 1-16 and 10b
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`: tmpBase (homes under /private/tmp), psCpuText, cpuTime, elapsed, processTree, STALLED_BUILD_RUNNER, lsofText, writeClaudeSession
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs`: `lsof` in TOOLS
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`: F1-F6; test 11's temp-root assertion now uses `tmpBase()`
- `plugins/aoforge/aoforge/bin/lib/resources/paths.cjs` (+test): `stuck_minutes: 15`, progressFile, progressLock, claudeSessionsDir
- `plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs` (+test): claude_pid, child_pid, progress from meta
- `plugins/aoforge/aoforge/bin/lib/resources/probe.cjs`: exports `execFailure`

## Decisions Made

See key-decisions. The holder set and the store's pruning matter for 95-02: the waiter and `resources slots` should call `observe` without `holders` (both slot dirs) or with every holder of both kinds, then filter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Test 11 of resource-fixtures asserted the home sat under `os.tmpdir()`**
- **Found during:** Task 1 (F5)
- **Issue:** moving homes to `/private/tmp` made 93's test 11 false by design
- **Fix:** it now asserts the home is under `fx.tmpBase()`
- **Files modified:** resource-fixtures.test.cjs
- **Commit:** d512be0d

**2. [Rule 2 - Robustness] lsof exit 1 with output**
- **Found during:** Task 3
- **Issue:** lsof exits 1 when one requested pid has gone; treating that as "not visible" would hide the other trees' files
- **Fix:** stdout is parsed when present; exit 1 with no output (the case-9 shape) stays `not visible`
- **Commit:** e238d0e9

Other differences from the TRD text:
- Case 10's lsof part is its own case `10b` (it needs Task 3's output lookup).
- Two test fixtures were changed before their first green run so no test stats the real `/dev` (a directory in the temp home stands for "not a regular file").
- Commits are two per task (test, then feat) so each test commit is the RED state in history.

## Issues Encountered

- The light lane (1 slot) was held by other sessions' old-script jobs for up to 10 min at a time; one scoped run gave up (exit 75) and was re-queued. Three queued runs of my own were stopped (SIGTERM to my own aof-slot process) to correct a test before it ran.
- The full suite waited 55 min for a heavy slot: both were held by old-script callers (one for 1h16m), and a new old-script `go test` took a freed slot ahead of the queued waiter. That is RES-23's starvation, live.

## User Setup Required

None.

## Next Objective Readiness

95-02 can wire `observe` into `waitForSlot`, the slots view and the runner heartbeat. It must wrap exec calls so a throwing `forbidRealExec` recorder yields an error result (F3 of 95-02), and should export the window step as `advanceEntry` (today `updateEntry`, internal).

## Self-Check: PASSED
