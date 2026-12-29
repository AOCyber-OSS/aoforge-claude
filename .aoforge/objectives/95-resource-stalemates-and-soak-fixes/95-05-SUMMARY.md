---
objective: 95-resource-stalemates-and-soak-fixes
job: "05"
subsystem: resources
tags: [node, limiter, installer, doctor]
requires:
  - objective: 95-04
    provides: "bin/heavy shim with marker `# aoforge-heavy-shim v1`"
provides:
  - "install-heavy.cjs: classifyHeavy, planInstall, applyInstall, restoreHeavy"
  - "aof-tools resources install-heavy [--apply | --restore] [--force] [--json]: a dry run by default"
  - "Doctor check 41 reports the old script at any count with fix_command resources install-heavy --apply"
  - "Fixtures OLD_HEAVY_SCRIPT (the 2026-12-29 bytes, typed) and installOldHeavy(home)"
affects: [95-09]
tech-stack:
  added: []
  patterns:
    - "Atomic replace: <target>.aoforge-tmp, read back, rename; the backup is written first, with flag wx"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/install-heavy.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/install-heavy.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
key-decisions:
  - "Backup names use UTC (heavy-YYYYMMDD-HHMMSS), with -1, -2 when a name is taken, so a second backup in the same second never overwrites the first"
  - "Doctor has no info severity: an unknown ~/.local/bin/heavy is shown in the finding text with details.findings severity info, and the check stays ok"
  - "--restore refuses a symlink at the target too, the same rule as --apply"
requirements-completed: [RES-23, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-29
---

# Objective 95 TRD 05: resources install-heavy Summary

**One reviewed command, `resources install-heavy`, says what `~/.local/bin/heavy` is, and with `--apply` backs it up byte for byte and installs the 95-04 shim atomically; `--restore` undoes it; doctor check 41 names the command. Every test ran on a temp copy, and the live file is unchanged.**

## Performance

- Started: 2026-12-29T18:56Z
- Completed: 2026-12-29T19:11Z
- Duration: 15min
- Tasks: 3/3
- Files modified: 10

## Progress
- [x] Task 1: The old-script fixture — e9c07711
- [x] Task 2: install-heavy: classify, plan, apply, restore, and the CLI — 57ace98a
- [x] Task 3: Doctor check 41 knows the shim — 07627151

## Accomplishments

- `classifyHeavy(text)`: the shim marker `^# aoforge-heavy-shim v(\d+)$` first (the shim's fallback also says `HEAVY_SLOTS:-2`), then the old `SLOTS=${HEAVY_SLOTS:-N}` plus `heavy-slots`, else unknown; null text is missing.
- `planInstall`: missing -> install; old script -> install plus backup; same shim -> none (`already installed`); older shim -> update plus backup; unknown -> refuse unless `--force`; symlink (lstat) -> refuse always, never written through.
- `applyInstall`: the backup goes to `~/.claude/aoforge/backups/heavy/heavy-YYYYMMDD-HHMMSS` (mode kept, `wx` so nothing is overwritten); a backup failure aborts before the target is touched. Then `<target>.aoforge-tmp` with mode 755, a read-back, a rename; on failure the tmp file is removed and the target is unchanged.
- `restoreHeavy`: the newest backup goes back by the same atomic write, with the backup's mode.
- CLI `resources install-heavy [--apply | --restore] [--force] [--json]`: `--apply` with `--restore`, or `--force` without `--apply`, is a usage error (exit 1). The `--json` dry run prints the plan object. Added to `SUBCOMMANDS`, `USAGE` and the `resources` help entry.
- Doctor check 41 uses `classifyHeavy`. The old script warns at any count with `fix_command` `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply`. The shim shows `heavy shim v1 installed` in the ok text, and unknown content is an info line. `--fix` still only removes dead slot dirs. When both findings apply, `fix_command` is install-heavy and `details.also` names `doctor --fix` for the dead slots.

Dry run on a temp copy of the old script (case 2, darwin, schedule not installed):
```
~/.local/bin/heavy: the old script (its own count: 2 heavy slots); its callers skip the capacity limit and the queue
would back it up to ~/.claude/aoforge/backups/heavy/heavy-20261229-153000 and install the AOForge shim (v1)
run again with --apply to do it
schedule: not installed (node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install)
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: The old-script fixture | `heavy --light node --test resource-fixtures.test.cjs` | 0 (31/31) | PASS |
| 2: install-heavy and the CLI | `heavy --light node --test install-heavy.test.cjs resources-cli.test.cjs help.test.cjs` | 0 (36/36) | PASS |
| 3: Doctor check 41 | `heavy --light node --test 41-heavy-limiter.test.cjs doctor.e2e.test.cjs` | 0 (17/17) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 8744a345 | test (RED F1-F2) |
| 1 | e9c07711 | feat (GREEN) |
| 2 | e3c22496 | test (RED cases 1-12) |
| 2 | 57ace98a | feat (GREEN) |
| 3 | 790bab3e | test (RED cases 13-16, old case 5) |
| 3 | 07627151 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test install-heavy.test.cjs resources-cli.test.cjs 41-heavy-limiter.test.cjs resource-fixtures.test.cjs` | 0 (63 tests, 63 pass) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16462 tests, 16365 pass, 11 fail) | PASS (known base failures only) |

Full-suite failures (11, all known base): aoforge-watch.test.cjs 5 (212, 244, 258, 420, 591; daemon start, node-pty), handoff-e2e.test.cjs 5 (node-pty), roadmap-reconcile.test.cjs E2E1 (TRD in progress). org-awareness-cli CLI1 passed in this run.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F2 | resource-fixtures.test.cjs `^95-05` (`fx.OLD_HEAVY_SCRIPT` undefined, `installOldHeavy is not a function`) | 1 | FAIL (correct) |
| GREEN F1-F2 | resource-fixtures.test.cjs (sha256 matched on the first run) | 0 (31/31) | PASS (correct) |
| RED 1-12 | install-heavy.test.cjs (`Cannot find module './install-heavy.cjs'`) | 1 | FAIL (correct) |
| GREEN 1-12 | install-heavy.test.cjs | 0 (12/12) | PASS (correct) |
| RED 13-16 + case 5 | 41-heavy-limiter.test.cjs against the old check (old finding text, no fix_command) | 1 (5 fail, 4 pass) | FAIL (correct) |
| GREEN 13-16 | 41-heavy-limiter.test.cjs, doctor.e2e.test.cjs | 0 (17/17) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (a dry run that changes nothing; `--apply` with a byte-for-byte backup and mode 755, a second `--apply` doing nothing; `--restore`, with unknown content and symlinks refused; doctor 41 naming the command while `--fix` never replaces the script; every test on a temp home)
- Live `~/.local/bin/heavy` sha256 at the start (18:56Z) and the end: 51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb (unchanged) (read only)
- `ls ~/.claude/aoforge/backups/heavy` at the end: does not exist (`ls: No such file or directory`)
- `rg MUTATION` over resources and doctor-checks: empty
- Gate failures: none beyond the known base failures

## TDD Exceptions

None.

## Files Created/Modified

- `bin/lib/resources/install-heavy.cjs` (new): classify, plan, apply, restore
- `bin/lib/resources/install-heavy.test.cjs` (new): cases 1-12
- `bin/lib/resources/resources-cli.cjs`: the `install-heavy` subcommand, its flags and dry-run text
- `bin/lib/resources/resources-cli.test.cjs`: `SUBCOMMANDS` expectation plus a default-shim-path case
- `bin/lib/help.cjs`: the `resources` usage and summary
- `bin/lib/doctor-checks/41-heavy-limiter.cjs`, `README.md`: classifyHeavy, fix_command, the ok and info texts
- `bin/lib/doctor-checks/41-heavy-limiter.test.cjs`: cases 13-16, old case 5 revised
- `bin/lib/__fixtures__/resource-fixtures.cjs`, `bin/lib/resource-fixtures.test.cjs`: OLD_HEAVY_SCRIPT, installOldHeavy, F1-F2

## Decisions Made

- The CLI's `shimPath` seam defaults to the plugin's own `bin/heavy` (resolved from `install-heavy.cjs`), so the installed shim always matches the code that runs it. The extra resources-cli case proves the default.
- The dry run on darwin reads the schedule with `scheduleStatus` (`launchctl print` only). The line is `schedule: installed` when both LaunchAgents' plists exist, else the install command.

## Deviations from Plan

### Expected changes to existing cases

- `41-heavy-limiter.test.cjs` case 5 (93-09): the old script with count 2 and limit 2 now warns. The finding no longer compares the two numbers, because the old script skips the queue at any count (RES-23, the TRD's case 13). The comment cites RES-23.
- `resources-cli.test.cjs` line 64: `SUBCOMMANDS` gains `install-heavy` (comment cites RES-23).

### Additions and differences

- **No `info` severity in the doctor.** The TRD calls the unknown-content result an info finding, but the doctor result contract only has ok, warn and error (`doctor.cjs` `SEVERITIES`). The check therefore stays `ok`: the info text is the finding, and `details.findings[0].severity` is `info`.
- **`details.also`** lists the other findings' remedies: `doctor --fix` for dead slot dirs, and the permission advice.
- **`--restore --force`** is a usage error, because `--force` only goes with `--apply`.
- **The 93-09 ok text** dropped `, old script N`, since an old script is now always a warning.
- **Extra resources-cli case** (`95-05 CLI`): runs `install-heavy --json` with no `shimPath`, which proves the default is the plugin's own `bin/heavy`.
- **doctor-checks/README.md** (not in the TRD's file list): the check 41 line is updated to the new rule.
- **docs/AOF-TOOLS-REFERENCE.md and docs/RESOURCES.md are not changed here.** 95-09 is the docs TRD.

## Issues Encountered

- Light-lane waits ran 4 s to 1m22s per scoped run.
- The real `~/.cache/heavy-slots/slot2` changed hands during the TRD (another session's eden-biz test). Nothing here touched it.

## User Setup Required

Mark runs these two commands himself; no test or build step does:

```
node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy
node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply
```

The first is the dry run and changes nothing. The second backs the old script up under `~/.claude/aoforge/backups/heavy/` and installs the shim. To undo: `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --restore`.

## Next Objective Readiness

95-06 (memory rule) does not depend on this TRD's files beyond the fixtures module.

## Self-Check: PASSED

- install-heavy.cjs and install-heavy.test.cjs exist; all 8 modified files exist; commits 8744a345 e9c07711 e3c22496 57ace98a 790bab3e 07627151 found.
- Scoped gate 63/63; full suite only known base failures; live heavy sha256 unchanged; no real backups/heavy dir.
