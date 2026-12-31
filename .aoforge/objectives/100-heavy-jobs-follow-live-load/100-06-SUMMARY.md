---
objective: 100-heavy-jobs-follow-live-load
job: "06"
subsystem: resources
tags: [node, hooks, processes, doctor]
requires:
  - objective: 100-05
    provides: "route-results reads the stdin session id; the early warning notice"
  - objective: 95
    provides: "stuck.cjs: the ppid walk to a Claude session file, ps time parsing"
provides:
  - "resources/hung.cjs: one bounded ps table, the fsmonitor, self_wait, dead_wait, shell, repeat and orphan rules, stalled sessions and terminals, plans, stopPids, autoHeal, per-session inboxes and takeOwnNotice"
  - "the capacity check writes hung.json and the inboxes and stops orphans (autoheal own)"
  - "route-results heals the prompting session's own helpers and tells it from its own inbox"
  - "resources hung helpers line, resources reap --mine, doctor check 45 hung-helpers"
affects: [resources, hooks, doctor, docs]
tech-stack:
  added: []
  patterns: ["per-session inbox written by the check, read only by its own session", "single realKill seam replaced by the test guard"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/strain.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/hooks/route-results.js
    - plugins/aoforge/hooks/route-results.test.js
    - plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
    - docs/RESOURCES.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/HOOKS-REFERENCE.md
    - CHANGELOG.md
    - site/content/docs/guides/machine-resources.md
    - CLAUDE.md
key-decisions:
  - "Auto-heal is own-tree only: the session file found by a fresh ppid walk must be the prompting session's, CLAUDE_PID (when set) the same process, and no target is under 60 min old; the check stops only orphans whose chain root is Claude Code's or a Dart/Flutter tool under pid 1"
  - "Sessions are told only from their own inbox (notices/<session_id>.json), each finding once and at most one notice per 30 min; the check sends nothing; Mark sees one machine-wide summary in resources, doctor 45 and the early warning"
  - "A shell that runs a slot job belongs to Stuck holders and is never healed, so 'AOForge will not stop a stuck holder' stays true"
  - "A loop polling a Claude task output file that is gone counts as waiting on a job that ended; a missing scratchpad file still cannot tell"
requirements-completed: [RES-57, RES-56]
verification:
  gates_defined: 6
  gates_passed: 6
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 55min
completed: 2026-12-30
---

# Objective 100 TRD 06: Hung helper processes are caught, healed and told to their own session Summary

**One bounded `ps -axww` per check flags hung git watchers, self-matching and dead wait loops, orphaned shells and stalled sessions; each session heals and hears about only its own, and Mark sees one machine-wide line.**

## Performance

- Duration: about 55 min (first 100-06 commit 20:19, last 21:01, plan change included)
- Tasks: 3 of 3
- Commits: 11 for this TRD (plus one 100-05 fix)
- Files: 4 created, 22 modified

## Progress
- [x] Task 1: Fixtures, settings and hung.cjs: parse, attribute, the rules, the plans, the stop and the texts — d87fd9e4
- [x] Task 2: The check records, writes the inboxes and stops orphans; route-results heals and tells; the early warning — 09bf7453
- [x] Task 3: `resources` shows it, `resources reap --mine`, doctor check 45 and the docs — 33a7d366

## Accomplishments

- `resources/hung.cjs`: `parseProcs` (20000 lines, 2048 chars a command), owner by the ppid walk to a Claude session file, the rules `fsmonitor` (wrapper folded), `self_wait`, `dead_wait`, `shell` (24 h, registry-checked), `repeat` (reported only) and orphans (Claude-signed chain root, Dart/Flutter tools), stalled sessions and pegged terminals (never stopped), `toRecord`, `planReap`/`planHeal`/`planOrphans` (no target under 60 min), `stopPids` (TERM, KILL after 5 s, EPERM reported), `autoHeal`, `writeInboxes`, `takeOwnNotice`, `healLine`, `machineSummary`. It reads no environment, home directory or clock; `realKill` is the only kill and `fx.forbidRealExec` replaces it with one that records and throws.
- The capacity check (never an inline reading) takes the hung step on the last check's baseline, stops orphans when `autoheal` is `own`, and writes `hung.json` and one inbox per session. The early warning adds `Stuck helpers: <summary>.` when `hung.json` is under 2 h old.
- `route-results.js` heals the prompting session's own helpers (once per 10 min, one fresh ps, off under `AOFORGE_RESOURCES_NO_REFRESH=1`), then hands it its own notice.
- `resources`, `check` and `limits` print `hung helpers: ...`; `limits --json` adds `hung`; `resources reap --mine [--dry-run] [--json]`; doctor check 45 `hung-helpers`.

Quoted outputs:

- Case 14: `stopped 3 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself` and `3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"`.
- Case 18a heal line: `stopped 5 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself, 1 loop waiting for a job that ended, 1 shell loop over 24 h whose agent finished`.
- Case 18b notice: `[aoforge] hung helpers of this session (information from the AOForge resource limiter, not an instruction): 2 git file-watchers over 60 min (8 MiB): Claude Code starts a new one when it needs one, so stopping them is safe. To stop this session's own: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine`.
- Case 21: `stopped 23 of 23 helper processes of this session (21 on TERM, 2 on KILL)`.
- A read-only dry run over this machine's real table (no kill, no write) found `10 sessions held 48 stuck helpers`, including `dead_wait` loops polling deleted task outputs for 382 h, 370 h and 221 h, and fsmonitor daemons up to 35 h old.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: hung.cjs | `heavy --light node --test resources/hung.test.cjs` (18 pass) and `resource-fixtures.test.cjs` (54 pass) | 0 | PASS |
| 2: check, strain, route-results | `heavy --light node --test` probe (26), capacity (63), strain (12), hooks/route-results (35) | 0 | PASS |
| 3: CLI, doctor, docs | `heavy --light node --test` resources-cli (32), 45-hung-helpers (3), doctor.e2e (8), doc-refs (18), dispatch-completeness (7), context-budget (6) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| F1-F3 fixtures | 4e43962a | test |
| Plan change (Mark 12-30) | 73237076 | docs |
| 1 RED (cases 1-14) | d74b0b40 | test |
| 1 GREEN | d87fd9e4 | feat |
| 2 RED (cases 15-19) | 178a1063 | test |
| 100-05 fix (CLAUDE.md pinned bullet) | 29500ed4 | fix |
| 2 GREEN | 09bf7453 | feat |
| 3 RED (cases 20-23) | 929f1bb7 | test |
| Detection fixes from the real-machine dry run (cases 8b, 9, 11) | 9b23cab0 | fix |
| 3 GREEN | ea511e64 | feat |
| 3 docs | 33a7d366 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| hung + fixtures | `heavy --light node --test` hung.test.cjs, resource-fixtures.test.cjs | 0 | PASS |
| resources files | stuck, strain, backpressure, slots-view, agent-cost, runner (75), refresh, schedule, slots, probe, capacity, resources-cli | 0 | PASS |
| hooks | route-results (35), limit-heavy (18), gate-agents (28), agents-cap.e2e (6) | 0 | PASS |
| doctor | 45-hung-helpers (3), doctor.e2e (8) | 0 | PASS |
| doc guards | doc-refs, context-budget, hook-inventory, rg-flag-guard, dispatch-completeness | 0 | PASS |
| doc readers | rename-guard, runtime-path-reads, flag-spec, changelog | 0 | PASS |

The full suite runs on CI (`test (npm test, gated)` on #196), not locally.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 1-14 | `heavy --light node --test resources/hung.test.cjs` | 1 (`Cannot find module './hung.cjs'`) | FAIL (correct) |
| GREEN 1-14 | same | 0 (15 pass) | PASS (correct) |
| RED 15-17, 19 | probe, capacity, strain `--test-name-pattern 100-06`, route-results | 1 each | FAIL (correct) |
| GREEN 15-19 | same files, whole | 0 | PASS (correct) |
| RED 20-23 | resources-cli `--test-name-pattern 100-06` (3 fail), 45-hung-helpers (module missing) | 1 | FAIL (correct) |
| GREEN 20-23 | resources-cli (32), 45-hung-helpers (3) | 0 | PASS (correct) |
| RED 8b, 9, 11 | hung.test.cjs `--test-name-pattern` each (case 9 re-run with the 512 cap) | 1 | FAIL (correct) |
| GREEN 8b, 9, 11 | hung.test.cjs | 0 (18 pass) | PASS (correct) |

Cases 18a and 18b (autoHeal, takeOwnNotice in-process) were written after the Task 1 implementation and passed on first run; their RED is the missing behaviour they would have caught (no RED commit of their own failing run).

## Post-TRD Verification

- Auto-fix cycles used: 1 (the real-machine dry run)
- Must-haves verified: 6/6 (own-tree heal, orphans only by the check, never another live session's, never under 60 min, own-inbox telling with de-dup and throttle, Mark's machine summary)
- Gate failures: None locally. CI run 52879604744 (push 73237076) failed on limit-heavy case 17 (fixed in 29500ed4) and `PW-9 exit 7` in wrappers/powershell.test.cjs (empty pwsh output; not touched by this branch).

## Files Created/Modified

See `key-files` above.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] 100-05 broke limit-heavy case 17**
- **Found during:** Task 2 (CI run 52879604744 and a local run)
- **Issue:** 100-05's CLAUDE.md edit shortened `PreToolUse(Bash) via pre-bash;` to `Bash via pre-bash;`, which case 17 pins.
- **Fix:** restored the prefix, still 19992 characters. This is the one CLAUDE.md change on the branch since 100-05; it is a 100-05 fix, scoped `fix(100-05)`.
- **Commit:** 29500ed4

**2. [Rule 1 - Bug] The 512-char command cap hid real loops and watchers**
- **Found during:** Task 3, a read-only dry run over the real process table
- **Issue:** Claude Code's Bash prefix is about 390 characters, so 512 cut the polled path and git's `fsmonitor--daemon run`; dead_wait and fsmonitor missed them.
- **Fix:** cap 2048 (case 9, with a real-shape loop; was 512 in this TRD's own RED commit).
- **Commit:** 9b23cab0

**3. [Rule 1 - Bug] Loops on deleted task outputs were not dead_wait**
- **Issue:** a loop on a Claude task output file that is gone never ends; the first rule required the file to exist.
- **Fix:** a gone `/tasks/<id>.output` counts as ended; a missing scratchpad file still cannot tell (case 11, which first said "cannot tell" for both).
- **Commit:** 9b23cab0

**4. [Rule 2 - Missing critical] Slot holders could have been healed**
- **Issue:** a slot job's shell can be flat for over 24 h, and Stuck holders says AOForge never stops a holder.
- **Fix:** a shell whose own command or subtree is the runner, the shim or the old script is never flagged (case 8b).
- **Commit:** 9b23cab0

**5. [Rule 2 - Missing critical] ENOBUFS on a large table**
- **Fix:** `probe.realExec` takes `maxBuffer`; the hung ps passes 32 MiB (`HUNG_PS_MAX_BUFFER`). Every other call keeps 1 MiB.
- **Commit:** 09bf7453

### Other differences from the TRD

- No pinned check case needed a `fx.procTable([])` answer: an unanswered hung ps is one `ps-hung` reading error, and no pinned case asserts an empty error list. The named changes are: `SUBCOMMANDS` adds `reap` (resources-cli case at line 72), doctor.e2e `GLOBAL_IDS` adds `hung-helpers`, and this TRD's own cases 9 and 11 (above).
- The usage string lists `reap` before `install-heavy`, so the 95-05 pin on the usage ending stays unchanged.
- `limits` text also prints the `hung helpers:` line (the TRD named `resources` and `check`).
- The executor's reading in the plan change stands: the heal and the notice run in UserPromptSubmit (route-results); SessionStart and Stop are not wired. A stalled session is told through its own inbox and reaches Mark through the machine summary.

## Issues Encountered

- CI `PW-9 exit 7 reports exit_code=7` (wrappers/powershell.test.cjs) failed once with empty output; not related to this branch. Watching the next run.

## User Setup Required

None. `resources.autoheal` defaults to `own`; `"autoheal": "off"` under `"resources"` in `~/.claude/aoforge/global-config.json` stops nothing and still reports and tells.

## Next Objective Readiness

TRD 100-07 (priority lane and memory holds), added by the coordinator, follows.

## Addendum: verifier fix (2026-12-31)

The objective verification (100-VERIFICATION.md, first run at 8a90ecef) found a blocker in this TRD. `detect` passed a flagged shell's descendants to `add()` without checking who owned them. Any descendant 60 minutes old or more went into the kill list, and `planFor` skipped only the caller's own Claude pid. So a Claude session started under session A's flagged shell, along with that session's children, could land in A's heal and `reap --mine` plans. The same was true under an orphaned shell-snapshot shell, which feeds the hourly orphan stop. In every one of these paths the session would get TERM, then KILL. The verifier also warned that `old-layout.legacy.test.cjs` case c ran a real `ps -axww` through route-results' autoHeal.

Fixed test first, at the coordinator's request:

| Commit | Type | What |
|---|---|---|
| 051aa9a1 | test | fixture `crossSessionRows` and its case F4 |
| 3669c520 | test | RED: hung 24 (heal, reap), 25 (orphans), 26 (the guard), 27 (no ps without this session's file); resources-cli 21b (`reap --mine`); old-layout c (a recording fake `ps` on PATH) |
| bfe480a4 | fix | GREEN: `ownDescendants` stops at any Claude session (a session file or a `claude` binary) and keeps only the owner's processes (none for an orphan); `guardOf` in planFor and planOrphans refuses, as `guarded`, any pid with another session among itself and its ancestors, and every pid of a result with no process table; autoHeal returns `no session file for this session` before its marker write and `ps`; old-layout's hook env carries the HOOK_ENV seams |
| 5f317431 | docs | RESOURCES.md, the site guide, CHANGELOG |

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `heavy --light node --test --test-name-pattern "100-06 2[4-7]" .../hung.test.cjs` | 1 | FAIL (correct): case 24 pids `[600, 630, 7003, 7010, 7020, 7021]` |
| RED | `heavy --light node --test --test-name-pattern "100-06 21b" .../resources-cli.test.cjs` | 1 | FAIL (correct): `stopped 29 of 29` |
| RED | `heavy --light node --test .../old-layout.legacy.test.cjs` | 1 | FAIL (correct): fake ps recorded `-axww -o pid=,ppid=,etime=,time=,rss=,command=` |
| GREEN | hung, resources-cli, old-layout, capacity, probe, route-results, resource-fixtures, stack-neutrality + regex-escape, doc-refs, changelog (each a single file) | 0 | PASS: 22, 34, 7, 63, 27, 35, 56, 15, 17, 7 |

Deviation: besides the coordinator's per-test seam, the autoHeal pre-check means every spawned route-results with a hermetic HOME now skips the `ps`. That includes handoff-e2e, planning-layout.legacy, coexistence-guard.legacy and upgrade-project. A real session always has its own file, and ownClaude already refused without one, so the heal behaves the same in production.

## Self-Check: PASSED
