---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "09"
subsystem: resources
tags: [node, doctor, docs, tdd]
requires:
  - objective: 93-08
    provides: "scheduleStatus, slots view"
  - objective: 93-05
    provides: "slot reclaim rule"
provides: ["doctor check 40 resource-capacity", "doctor check 41 heavy-limiter with a dead-slot fix", "docs/RESOURCES.md", "reference, CLAUDE.md and CHANGELOG entries for objective 93"]
affects: []
tech-stack:
  added: []
  patterns: ["doctor checks reuse the runner's reclaim rule (slots.isReclaimable)"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs
    - docs/RESOURCES.md
  modified:
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/HOOKS-REFERENCE.md
    - CLAUDE.md
    - CHANGELOG.md
key-decisions:
  - "Check 41's fix removes a slot dir only by the runner's own rule (slots.isReclaimable: dead owner pid, or an owner file empty for over 60 s), re-evaluated at fix time"
  - "Check 40 and 41 are report-only for the schedule, the old script and permissions; doctor never installs the schedule or edits settings.json or ~/.local/bin/heavy"
  - "The doctor e2e sets AOFORGE_PLATFORM=linux so check 40 never asks the real launchctl; its converged state now lists the two new report-only warns"
requirements-completed: [RES-09]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 25min
completed: 2026-12-28
---

# Objective 93 TRD 09: Doctor checks 40-41 and the objective-93 docs Summary

**Doctor checks `resource-capacity` (a missing or day-old capacity check; on macOS the schedule) and `heavy-limiter` (the old script's slot count, dead-owner slot dirs that `--fix` removes, and a permission setup that would prompt), plus `docs/RESOURCES.md` and the reference, CLAUDE.md and CHANGELOG entries. The full suite shows only the known base failures.**

## Performance

- Duration: about 25 min
- Started: 2026-12-28
- Completed: 2026-12-28
- Tasks: 2 of 2
- Files modified: 12

## Progress
- [x] Task 1: Doctor checks 40-resource-capacity and 41-heavy-limiter — 40b93436
- [x] Task 2: docs/RESOURCES.md, references, CLAUDE.md, CHANGELOG and the full suite — bbfac3bb

## Accomplishments

- **40-resource-capacity** (global, report-only):
  - No check: warn `no capacity check yet; limits are the defaults (heavy 2, light 1, agents 1)`.
  - A check over 24 h old: warn with its age. Both name `node ~/.claude/aoforge/bin/aof-tools.cjs resources check`.
  - Otherwise ok: `heavy N, light N, agents N (<state>, checked HH:MM)`.
  - On darwin (`AOFORGE_PLATFORM` or `process.platform`): a schedule that is not installed, not loaded, or on an old node or aof-tools path warns with `resources schedule install`.
- **41-heavy-limiter** (global):
  - The old `~/.local/bin/heavy` `SLOTS=${HEAVY_SLOTS:-N}` above the capacity limit (report-only).
  - Slot dirs whose owner exited, or whose owner file stayed empty over 60 s. Fixable: the fix removes exactly those still reclaimable at fix time and notes `removed heavy slot1 (pid N)`.
  - A permission setup with no quiet mode and no `Bash(node...)` allow rule (report-only). It never suggests a rule for the runner alone.
- `slots.cjs` exports `isReclaimable(dir, seams)`, the runner's own rule, so the doctor and the runner cannot disagree.
- `docs/RESOURCES.md` (153 lines): what it does, the limits and the formula with the worked example, the commands, the limiter (what is routed, light vs heavy, the queue, the wait, exit 75, fail open, nested jobs, the old script, stale checks), agents per session, escapes, permissions (P-4, stated plainly), the schedule, and troubleshooting.
- Other docs:
  - `docs/HOOKS-REFERENCE.md`: entries for `limit-heavy.js`, `gate-agents.js` and `track-agents.js`. The pre-bash paragraph now names six hooks and the `updatedInput` merge.
  - `docs/AOF-TOOLS-REFERENCE.md`: a Resources bullet and the 40-49 doctor range.
  - The doctor-checks README: a 40-49 row.
  - `CLAUDE.md`: a Resources line.
  - `CHANGELOG.md`: `[Unreleased]` `### Added`.

Doctor output on a fake home (old script with 3 slots, a dead-owner slot1, no settings, `AOFORGE_PLATFORM=linux`), read-only:

```
resource-capacity  warn  no capacity check yet; limits are the defaults (heavy 2, light 1, agents 1)
                         fix_command: node ~/.claude/aoforge/bin/aof-tools.cjs resources check
heavy-limiter      warn  the old heavy script allows 3 heavy slots, the capacity limit is 2: sessions on the old
                         script can exceed it; 1 slot dir held by a dead process: heavy slot1 (pid 999999);
                         rewritten heavy commands (node ~/.claude/aoforge/bin/aof-slot.cjs -- ...) will ask for
                         permission; allow node commands, accept the prompts, or set resources.enabled false
                         fixable: true
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: doctor checks | `heavy --light node --test doctor-checks/40-resource-capacity.test.cjs doctor-checks/41-heavy-limiter.test.cjs doctor.test.cjs doctor-cli.test.cjs doctor.e2e.test.cjs resources/slots.test.cjs` | 0 | PASS after the e2e update |
| 2: docs | `heavy --light node --test doc-refs.repo.test.cjs context-budget.repo.test.cjs hook-inventory.test.cjs dispatch-completeness.test.cjs builtin-status.repo.test.cjs rename-guard.repo.test.cjs hooks/limit-heavy.test.js` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 3619510c | test |
| 1 GREEN | 40b93436 | feat |
| 2 | bbfac3bb | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| doctor tests | `heavy --light node --test doctor-checks/40-resource-capacity.test.cjs doctor-checks/41-heavy-limiter.test.cjs` | 0 | PASS (10 tests) |
| full suite | `heavy npm test` | 1 | PASS apart from known failures: 16323 tests, 16227 pass, 10 fail (aoforge-watch 5, handoff-e2e 5: both base), 86 skipped |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `heavy --light node --test doctor-checks/40-resource-capacity.test.cjs doctor-checks/41-heavy-limiter.test.cjs` (modules absent) | 1 | FAIL (correct) |
| GREEN | same | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 1 (the doctor e2e expectations)
- Must-haves verified: 4/4
- `doctor --global --json` on a fake home lists `resource-capacity` and `heavy-limiter`.
- `rg -n "aof-slot.cjs:\*" docs/RESOURCES.md` is empty.
- No `doctor --fix` and no `schedule install` was run on the real machine.

## TDD Exceptions

- Task 2 is documentation only (`<!-- TDD-EXCEPTION -->` in the TRD). The repo doc guards are its tests.

## Files Created/Modified

See key-files.

## Decisions Made

- One reclaim rule for the runner and the doctor (`slots.isReclaimable`) rather than a copy in the check.
- One `fix_command` per result: the capacity check comes first (it sets the limits). The schedule command goes in `details.also` when both apply.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] doctor e2e expected only the plugin-cache warn after `--fix`, and a fixed list of global check ids**
- **Found during:** Task 1
- **Fix:** the global id list adds `resource-capacity` and `heavy-limiter`. The converged state now allows their report-only warns: no capacity check in the fake home, and no settings.json, so routed commands would ask. The spawned doctor gets `AOFORGE_PLATFORM=linux`, so it never asks the real launchctl.
- **Files modified:** plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs
- **Commit:** 40b93436

**2. [Rule 3 - Blocking] CLAUDE.md character cap**
- **Fix:** the Resources line is shorter than the TRD's text: `` `resources check|limits|slots|schedule`; `docs/RESOURCES.md` ``. The limit-heavy and gate-agents bullets were tightened by 40 characters. The cap was not raised; CLAUDE.md is 19990 characters.
- **Commit:** bbfac3bb

**3. `slots.cjs` gains the `isReclaimable` export.** This is a 93-05 file and is not in the TRD's file list.

### Other tests that call the real launchctl

Other doctor tests that run the whole registry on a fake home on macOS (`doctor.test.cjs`, `doctor-cli.test.cjs`) let check 40 run `launchctl print gui/<uid>/ai.aocyber.aoforge-resources-*`. That is a read and changes nothing. Setting `AOFORGE_PLATFORM` in those tests too would remove it.

## Issues Encountered

None beyond the above.

## User Setup Required

None for the code. Turning it on for real is Mark's call; see `docs/RESOURCES.md` → Schedule and Permissions.

## Next Objective Readiness

Objective 93 is complete and ready for verification. Objective 94 was not started, as instructed.

## Self-Check: PASSED

- FOUND: 40-resource-capacity.cjs, 41-heavy-limiter.cjs, their tests, docs/RESOURCES.md
- FOUND commits: 3619510c, 40b93436, bbfac3bb
