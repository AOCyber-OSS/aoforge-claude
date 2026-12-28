---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "08"
subsystem: resources
tags: [node, cli, launchd, tdd]
requires:
  - objective: 93-04
    provides: "readCapacity, runCheck, resources CLI"
  - objective: 93-05
    provides: "slot dirs, queue, runJob"
provides: ["resources slots and the bare resources overview", "resources schedule install|uninstall|status (two LaunchAgents)", "lazy capacity refresh from the runner"]
affects: [93-09]
tech-stack:
  added: []
  patterns: ["launchctl behind a recording exec seam", "detached best-effort refresh with a machine-wide lock"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/schedule.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/aof-slot.test.cjs
    - plugins/aoforge/hooks/limit-heavy.test.js
key-decisions:
  - "The refresh child carries AOFORGE_RESOURCES_REFRESH=<runner pid>; resources check removes the lock only when that pid wrote it, or when the lock is over 10 minutes old"
  - "AOFORGE_RESOURCES_NO_REFRESH=1 turns the lazy refresh off; every test that runs the real runner sets it"
  - "Bare resources prints the limits summary (status line plus one line per limit) and the slots view; resources --json stays limits --json"
requirements-completed: [RES-02, RES-08, RES-09]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 30min
completed: 2026-12-28
---

# Objective 93 TRD 08: Slots view, schedule and lazy refresh Summary

**`resources slots` shows the holders and waiters for each slot with your session marked. `resources schedule install|uninstall|status` manages the hourly and 03:45 daily LaunchAgents (tested only against a temp home and a recorded launchctl). A stale capacity check starts one detached `resources check` from the runner.**

## Performance

- Duration: about 30 min
- Started: 2026-12-28
- Completed: 2026-12-28
- Tasks: 3 of 3
- Files modified: 14

## Progress
- [x] Task 1: resources slots and the bare resources view — c1848541
- [x] Task 2: schedule install, uninstall and status — 710af60a
- [x] Task 3: Lazy refresh from the runner — a019dfbd

## Accomplishments

- `slots-view.cjs`: `slotsView({home, env, now, fs, isAlive})` returns, per kind, the limit, the holders (plugin or old script), the slots above the limit, the live waiters in queue order with their positions, and a dead count.
- `formatSlotsView` cuts a command to 60 characters and the cwd to its last two parts. A dead owner shows as `dead (reclaimable)`.
- On this machine today (read-only), the view shows the old script's two holders:
  ```
  Heavy slots: 2 of 2 held (limit 2; no capacity check yet)
    slot1  old script  go test -p 1 go.aocyber.ai/eden-biz/go/test/fixtures -count…  2m  pid 60206  .../eden-biz-usagefix/go
    slot2  old script  go test -p 1 ./internal/handler/ -run TestAskUserAccess_A[7…  0m  pid 62654  .../aodex-1965/go
  Light slots: 0 of 1 held
  ```
- `schedule.cjs`: `renderPlists`, `installSchedule`, `uninstallSchedule`, `scheduleStatus`, `_setRunExec`.
  - The plists use the absolute node from `process.execPath` (no `/usr/bin/env`) and `~/.claude/aoforge/bin/aof-tools.cjs`.
  - Hourly: `StartInterval` 3600 and `RunAtLoad`. Daily: 03:45 with `--full`.
  - Both run with `LowPriorityIO`, `Nice` 10, and log to `<state>/resources/logs/schedule.log`.
  - Install writes the plists atomically, then runs `bootout` (failure ignored) and `bootstrap gui/<uid> <plist>` (failure reported) per label. On a non-darwin platform it writes nothing and gives the macOS-only message.
- `refresh.cjs`: `maybeRefresh` starts one detached `node aof-tools.cjs resources check` when `capacity.json` is missing or stale. It writes `check.lock` and holds off for 10 minutes. `releaseCheckLock` runs at the end of `resources check`, success or failure.
- `runJob` calls `maybeRefresh` once before it waits for a slot. It never awaits the refresh and ignores its errors.
- CLI:
  - `resources slots [--json]`
  - bare `resources` (the limits summary, a blank line, then the slots view)
  - `resources schedule install|uninstall|status [--json]`
  - A bad action exits 1 with usage. Help usage and summary are updated.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: slots view | `heavy --light node --test lib/resources/slots-view.test.cjs lib/resources/resources-cli.test.cjs lib/help.test.cjs lib/resources/runner.test.cjs` | 0 | PASS |
| 2: schedule | `heavy --light node --test lib/resources/schedule.test.cjs lib/resources/resources-cli.test.cjs lib/help.test.cjs` | 0 | PASS |
| 3: lazy refresh | `heavy --light node --test lib/resources/refresh.test.cjs lib/resources/runner.test.cjs lib/resources/resources-cli.test.cjs bin/aof-slot.test.cjs hooks/limit-heavy.test.js` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 22b92902 | test |
| 1 GREEN | c1848541 | feat |
| 2 RED | 645599cf | test |
| 2 GREEN | 710af60a | feat |
| 3 RED | 7305d678 | test |
| 3 GREEN | a019dfbd | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped tests | `heavy --light node --test` slots-view, schedule, refresh, runner, resources-cli | 0 | PASS |
| full suite | `heavy npm test` | 1 | PASS apart from known failures: 16313 tests, 16214 pass, 13 fail, 86 skipped. The failures are aoforge-watch 5, handoff-e2e 6 and org-awareness-cli CLI1 (all base), plus roadmap-reconcile E2E1 (mid-TRD SUMMARY before finalize) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 1 | `node --test slots-view.test.cjs` (empty module); `resources-cli.test.cjs` | 1 | FAIL: `unknown subcommand "slots"`, SUBCOMMANDS |
| GREEN 1 | same | 0 | PASS |
| RED 2 | `node --test schedule.test.cjs` (empty module); `resources-cli.test.cjs` case 11 | 1 | FAIL: `renderPlists is not a function`, `unknown subcommand "schedule"` |
| GREEN 2 | same | 0 | PASS |
| RED 3 | `node --test refresh.test.cjs runner.test.cjs` | 1 | FAIL: `maybeRefresh is not a function`; runner refreshes 0 !== 1 |
| GREEN 3 | same | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 3/3
- `rg -n "/usr/bin/env" plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs` is empty.
- `ls ~/Library/LaunchAgents | rg aoforge-resources` is empty: nothing was installed on this machine. Only the read-only `resources schedule status` and `resources slots` were run against the real home.

## Files Created/Modified

See key-files. Also `.aoforge/.../93-08-SUMMARY.md`.

## Decisions Made

- Lock ownership uses an environment variable instead of "the lock's pid is the check's parent". A detached check outlives a runner that has already exited; its parent then becomes pid 1, so a parent test would leave the lock for 10 minutes.
- Tests that run the real runner (`aof-slot.test.cjs`, limit-heavy e2e case 15) set `AOFORGE_RESOURCES_NO_REFRESH=1`. Unit runner tests inject a recording `spawnDetached`. No test starts a real check.

## Deviations from Plan

- **[Rule 2 - Missing critical] `AOFORGE_RESOURCES_NO_REFRESH=1`** (refresh case 14c): without it, the real-runner tests would each start a detached `resources check` against their temp home. That check could rewrite the limits in the middle of a test and outlive the temp home.
- **Lock release by env pid**, not parent pid (see Decisions). Case 14b covers it.
- **Bare `resources --json`** stays equal to `limits --json`. Only an empty argv gives the overview. The old 93-04 assertion "bare = limits" now checks `--json`.
- The runner exports `ageText` and `holderAgeMs` for the slots view.

## Issues Encountered

- The slots-view tests first failed on minute rounding: helpers used `Date.now()` while the view used the setup clock. They now share one `now`.

## User Setup Required

- To turn on the schedule (Mark's call, not done here): `node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install`.
- Check it with `resources schedule status`, and undo it with `resources schedule uninstall`.

## Next Objective Readiness

93-09 adds doctor checks 40 and 41 (the schedule status and the slot reclaim rule) and the docs.

## Self-Check: PASSED

- FOUND: slots-view.cjs, schedule.cjs, refresh.cjs and their tests
- FOUND commits: 22b92902, c1848541, 645599cf, 710af60a, 7305d678, a019dfbd
