---
objective: 98-agent-backpressure
job: "04"
subsystem: resources
tags: [node, resources, backpressure, docs]
requires:
  - objective: 98-01
    provides: "backpressure.cjs readLiveSlots, machineSignals, evaluate; probe.readPulse"
  - objective: 98-02
    provides: "the gate's refusal texts as printed (cases 7 and 16b); agents.machineCount withRecent"
  - objective: 98-03
    provides: "capacity.json agents_total = running + room, inputs.backpressure; backpressureCapacityFile"
provides:
  - "`resources limits` prints recent admissions against the burst cap and whether a new subagent is admitted now, signal by signal, with the gate's own three calls"
  - "`resources limits --json` adds backpressure_now (null for the fixed fallback) and recent_admissions; every 96 key kept"
  - "`agent memory: ... (information only, no limit uses it)` in place of `agent cost:`"
  - "doctor 40's ok line names agents by backpressure for a 96 or 98 record"
  - "docs: the rule, the signals, freshness, the burst cap, the refusals as printed and what agents_total means for other readers"
affects: [resources-cli, doctor-40, docs, site, CLAUDE.md]
tech-stack:
  added: []
  patterns: ["the CLI computes the verdict with the gate's own readLiveSlots, machineSignals and evaluate, through its own seams"]
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/hooks/track-agents.js
    - docs/RESOURCES.md
    - docs/HOOKS-REFERENCE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/USER-GUIDE.md
    - README.md
    - CHANGELOG.md
    - CLAUDE.md
    - site/content/docs/guides/machine-resources.md
    - site/content/docs/configuration/gates.md
    - site/content/docs/configuration/environment.md
    - site/content/docs/concepts/waves.md
key-decisions:
  - "resources limits takes the gate's pulse for a record over 120 s old or with no reading of its own (a 96 record), so 96-06 9's 'no sysctl call' became 'sysctl and vm_stat only, capacity.json byte-identical'"
  - "The swap signal's line keeps evaluate()'s own text, `swap rate unknown (no reading 10 min to 3 h old): clear (unknown)`, rather than a shorter label"
requirements-completed: [RES-41, RES-45, RES-46]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 24min
completed: 2026-12-30
---

# Objective 98 TRD 04: resources limits explains the signals; the docs describe backpressure Summary

**`resources limits` now says whether a new subagent would be admitted now and why, signal by signal, computed with the gate's own readLiveSlots, machineSignals and evaluate; `--json` carries it as backpressure_now; the docs, site and CLAUDE.md describe backpressure and the burst cap.**

## Performance

- Duration: 24 min (started 20:43 UTC, completed 21:07 UTC; 7 min of it waiting for the 5-minute load to fall under 10: 14.20 at 15:52 local, 9.05 at 15:59)
- Tasks: 3 of 3
- Files modified: 17

## Progress
- [x] Task 1: resources limits says whether a new agent is admitted now; doctor 40 names backpressure — c3cf5ee5
- [x] Task 2: RESOURCES.md, the references, the user guide, README, help and CHANGELOG — 2511efd8
- [x] Task 3: Site pages, CLAUDE.md and the full suite — 541908c3

## Accomplishments

- `resources limits` prints, right after `agents now:`, `recent admissions: <p> of <c>` (machineCount withRecent, every live session, cap = the CLI's core count), then `new agents now: admitted (...)` or `held back (...)`, one line per signal (`clear`, `clear (unknown)`, `holds back`), the light queue line and the ceilings line. The fixed fallback prints the recent-admissions line and the one line `new agents now: 1 per session (no capacity check and no reading (<why>))`.
- The verdict uses the same three calls as gate-agents.js: `readLiveSlots` (queue and holders read live), `machineSignals` (the record's reading at most 120 s old, else one pulse through `probe.readPulse` with the CLI's exec, platform, procRoot, cpus and clock; none with `AOFORGE_RESOURCES_NO_REFRESH=1`) and `evaluate` (heavy slots in force from the record's limits).
- `--json` adds `backpressure_now: {clear, failed, failed_text, signals, light, source, source_text}` (null for the fixed fallback) and `recent_admissions: {recent, cap}`; `agent_cost` and every other 96 key stay.
- `agent cost:` is now `agent memory: <x> GiB per agent (<how>; information only, no limit uses it)`.
- Doctor 40: a 98 record reads `heavy 2, light 2, agents by backpressure: every signal clear at the check (normal, checked HH:MM)` or `... held back at the check (swap) (...)`; a 96 record `heavy 2, light 2, agents by backpressure (...)`; a 3.4.0 record keeps `heavy 2, light 1, agents 1 (busy, ...)`.
- RESOURCES.md: the rule block (signals, room, agents_total, the gate's first-match order with the burst line between the machine ceiling and the signals), the Agents bullet, both worked examples with the 98-03 case 1 and 2 reasons as printed, "Other readers" (running + room, `agents_total - running` is 1 or 0, inputs.backpressure, apply the signals live or read backpressure_now), "## Agents" (each signal, unknown is clear, freshness and the pulse, the 98-02 case 7 refusal, the burst cap with the 98-02 case 16b refusal, ceilings, the busy lock's stderr line, agent memory as information), Troubleshooting (NO_REFRESH turns the pulse off; the doctor 40 ok line).
- HOOKS-REFERENCE, AOF-TOOLS-REFERENCE, USER-GUIDE, README, help.cjs, CHANGELOG `[Unreleased]` (`**Subagents are admitted by backpressure** (objective 98, #187).`), the site guide (agents row, "When an Agent call is refused"), gates.md, environment.md, waves.md, CLAUDE.md (the two exact replacements) and the track-agents.js header.

Case 1's block as printed (a record 10 s old, no waiters, `cpus: () => 10`):

```
agents now: 0 running across 0 session(s)
recent admissions: 0 of 10
new agents now: admitted (every signal clear; queue read now; reading at 06:59, 10 s old)
  heavy queue 0 waiting for 2 slot(s) (0 held): clear
  memory pressure normal: clear
  swap rate unknown (no reading 10 min to 3 h old): clear (unknown)
  load1 2.00 under 10 cpus: clear
  light queue 0 waiting (not a signal)
  every session can always start 1; ceilings: none
```

The real CLI against an empty temp HOME (`/private/tmp/aof-98-04-home`) with `AOFORGE_RESOURCES_NO_REFRESH=1` and no `CLAUDE_PID` printed the fallback block (`recent admissions: 0 of 10`, `new agents now: 1 per session (no capacity check and no reading (off))`) and wrote no file.

CLAUDE.md: 19992 characters before, 19997 after (cap 20000).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: resources limits and doctor 40 | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs` | 0 | PASS (33/33) |
| 2: RESOURCES.md, references, guide, README, help, CHANGELOG | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` | 0 | PASS (57/57) |
| 3: site, CLAUDE.md, track-agents header | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/hooks/track-agents.test.js` | 0 | PASS (57/57) |

Task 2 done checks: `rg -n -e "per agent \(default" -e "free memory / " -e "price one more" docs README.md` prints nothing; `rg -n "backpressure" docs/RESOURCES.md` finds the rule block (39), the Agents bullet (66), Other readers (137-141) and ## Agents (299); `rg -n "burst" docs/RESOURCES.md CHANGELOG.md` finds the cap in both.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 (RED) | b83c25f9 | test |
| 1 (GREEN) | c3cf5ee5 | feat |
| 2 | 2511efd8 | docs |
| 3 | 541908c3 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| task verify (3 sets) | the three commands above | 0 | PASS |
| test (full) | `~/.local/bin/heavy npm test` | 1 | PASS with the known base failures only: 17936 tests, 17831 pass, 11 fail (aoforge-watch 4 and handoff-e2e 6 without node-pty; roadmap-reconcile E2E1 before trd finalize), 94 skipped, 419 s |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (case 1) | `heavy --light node --test --test-name-pattern="98-04 1\." resources-cli.test.cjs` against the committed CLI | 1 | FAIL (correct): the block was empty |
| RED (cases 1-8 and the named changes) | `heavy --light node --test --test-name-pattern="98-04\|96-06 9\|96-05 12" resources-cli.test.cjs 40-resource-capacity.test.cjs` with HEAD's resources-cli.cjs and doctor 40 in place | 1 | FAIL (correct): 10 of 10 fail |
| GREEN | `heavy --light node --test resources-cli.test.cjs 40-resource-capacity.test.cjs` | 0 | PASS (correct): 33/33 |
| REFACTOR (config loaded once) | the same command | 0 | PASS (correct): 33/33 |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (the `new agents now` block read the way the gate reads: cases 1-3, 7; `--json` backpressure_now and recent_admissions with every 96 key, agent memory: cases 5-6; doctor 40: case 8 and 96-05 12; RESOURCES.md: the done checks; the other docs and CLAUDE.md at 19997)
- Gate failures: none beyond the known base ones (aoforge-watch x4: 212, 244, 561, 591, the daemon never starts without node-pty; handoff-e2e x6; E2E1 before trd finalize)

## TDD Exceptions

- Task 2 (`<!-- TDD-EXCEPTION: documentation and help text only; the doc guards are the checks -->`).
- Task 3 (`<!-- TDD-EXCEPTION: documentation and comments only; the doc guards and the full suite are the checks -->`).

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs`: `backpressureNow`, `ceilingsText`, `backpressureLines`; `agentsNow` asks `withRecent`; `agentCostLine` prints `agent memory`; `--json` adds two keys.
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs`: 98-04 cases 1, 2, 3, 4, 6, 7; 96-06 4 is case 5; 96-06 9 renamed.
- `plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs` and its test: the backpressure ok line; 96-05 12 renamed; case 8.
- Docs, site, help, CHANGELOG, CLAUDE.md, the track-agents.js header (Task 2 and 3).

## Decisions Made

- `resources limits` runs the gate's pulse for a record over 120 s old (or a 96 record, which has no reading of its own). It writes nothing; capacity.json stays byte-identical.
- The swap signal line keeps evaluate()'s text. The test list's "the swap line `: clear (unknown)` with no window" is read as that line ending `: clear (unknown)`, its text naming the missing window.

## Deviations from Plan

### Named changes beyond the TRD's list

**1. 96-06 9 (resources-cli.test.cjs)**: it asserted no `sysctl` call for a stale (2 h) 96 record. The `new agents now` verdict now reads the machine as the gate does, and a 96 record has no reading, so one pulse runs. The case now asserts exactly `['sysctl', 'vm_stat']` and that capacity.json is byte-identical (never re-read as a check). Renamed `... never re-read; the verdict takes one pulse`.

### Auto-fixed Issues

**1. [Rule 1 - Bug] site/content/docs/concepts/waves.md (not in the TRD's file list)**
- **Found during:** Task 3's final sweep
- **Issue:** it still said "each session also has a subagent limit of 1 to 3, taken from a capacity check, and 1 until you run that check", wording older than objective 96.
- **Fix:** each session can always run one subagent, and the next starts only while the machine keeps up (the four signals).
- **Commit:** 541908c3

### Line positions

No older case indexes `limits` lines after `agents now:`; `6 (93-08)` and `95-03 hint` pass unchanged (they print no `limits` tail). Every other CLI and doctor case passes unchanged apart from the named ones (96-06 4, 96-06 9, 96-05 12).

## Issues Encountered

- A Bash call issued in the same message as the RED test run got "auto mode classifier gave no verdict"; it was reissued alone and restored the new resources-cli.cjs (checked by `rg -c backpressureNow`).
- The full suite's aoforge-watch failures were 212, 244, 561 and 591 this time (98-03: 212, 244, 420, 561): the same daemon-start failure without node-pty (`ENOENT ... aoforge-watch.pid`), a different subset each run.

## User Setup Required

None.

## Next Objective Readiness

Objective 98's four TRDs are done. The AOCore Node draft can read `backpressure_now` from `aof-tools resources limits --json` (RESOURCES.md, Other readers).

## Self-Check: PASSED
- FOUND: the 17 modified files in key-files (git diff --stat fb5e0601..HEAD lists them plus this SUMMARY)
- FOUND: commits b83c25f9, c3cf5ee5, 2511efd8, 541908c3
