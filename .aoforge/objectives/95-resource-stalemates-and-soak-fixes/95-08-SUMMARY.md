---
objective: 95-resource-stalemates-and-soak-fixes
job: "08"
subsystem: resources
tags: [node, hooks, e2e]
requires:
  - objective: 93
    provides: "gate-agents.js, track-agents.js, agents.cjs, capacity.runCheck"
  - objective: 95-06
    provides: "the counted-warn memory rule the busy machine relies on"
provides:
  - "agents-cap.e2e.test.js: the agents-per-session refusal through spawned gate-agents.js and track-agents.js, with the limit from capacity.runCheck on a fake machine"
  - "resource-hook-fixtures.js: runHookProcess, idleMachineScenario, busyMachineScenario, capacityFromScenario"
affects: [95-09]
tech-stack:
  added: []
  patterns:
    - "Broken-gate RED evidence for a test of existing behavior: scratch mutations, run, revert with git checkout, never committed"
key-files:
  created:
    - plugins/aoforge/hooks/agents-cap.e2e.test.js
  modified:
    - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
key-decisions:
  - "The broken-gate mutation went into agents.cjs admit (count < limit to count <= limit), where the comparison really lives; gate-agents.js only passes the limit"
  - "A second mutation set (M2) covered the cases M1 cannot reach: the agent_id and escape skips, the override, SubagentStop and the Stop trim"
requirements-completed: [RES-26, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 13min
completed: 2026-12-29
---

# Objective 95 TRD 08: The agents-per-session refusal, end to end Summary

**The real gate-agents.js and track-agents.js processes now prove the agents-per-session refusal. They run in Claude Code's order: Agent, then SubagentStart, then SubagentStop or Stop. The limit comes from the real capacity rule on a fake idle or busy Mac. With three agents running, the fourth Agent call is denied, and the reason names the count, the limit and the capacity check. No production code changed and no defect was found.**

## Performance

- Started: 2026-12-29T19:49Z
- Completed: 2026-12-29T20:02Z
- Duration: 13min
- Tasks: 2/2
- Files modified: 2 (1 created)

## Progress
- [x] Task 1: Fixture helpers for spawned hooks and fake machines — e19d826d
- [x] Task 2: The refusal at the cap, end to end — 61c37156

## Accomplishments

- **`runHookProcess(hookFile, payload, {home, env})`** spawns `node <hook>` with the payload on stdin, `HOME` set to the temp home and `PATH` kept, the same way gate-agents.test.js does. It returns `{status, stdout, stderr, json}`.
- **The two fake machines** answer `sysctl`, `vm_stat`, `docker` (exit 1, "Cannot connect to the Docker daemon") and `ps` (an empty table).
  - `idleMachineScenario()`: 70% free, pressure normal, load 1.0 / 1.2 / 1.5 on 10 cpus, 2 GiB of swap. The real rule gives `idle, agents_per_session 3`.
  - `busyMachineScenario()`: 18% free, pressure warn. That is a counted warn under 95-06, so the rule gives `busy, agents_per_session 1` with the reason `state busy (memory pressure warn with 18% free)`.
- **`capacityFromScenario(home, scenario)`** runs `capacity.runCheck` in the test process with `fakeExec`, `platform: 'darwin'`, 10 cpus and the real clock, and no `kind`, so it takes the light reading.
- **`agents-cap.e2e.test.js`** has cases 1-9. Every registry entry comes from a spawned hook, and every case uses its own temp home.

The deny from case 1, replayed in a temp home:

```
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"AOForge agent limit: this session already runs 3 subagent(s); the limit is 3 (capacity check at 14:54: idle, agents_per_session 3: state idle (pressure normal, load15 1.5 < 0.5 x 10 cpus, swap not growing, nobody waiting)). Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits"}}
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture helpers | `~/.local/bin/heavy --light node --test hooks/gate-agents.test.js hooks/track-agents.test.js` | 0 (10/10) | PASS |
| 1: done check | the two scenarios through `capacityFromScenario` in a temp home | 0 (`idle 3`, `busy 1`) | PASS |
| 2: The refusal at the cap | `~/.local/bin/heavy --light node --test hooks/agents-cap.e2e.test.js hooks/gate-agents.test.js hooks/track-agents.test.js` | 0 (19/19, 6.6 s) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | e19d826d | test (fixture helpers) |
| 2 | 61c37156 | test (E2E cases 1-9) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test agents-cap.e2e.test.js gate-agents.test.js track-agents.test.js` | 0 (19/19) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16516 tests, 16417 pass, 13 fail) | PASS (known base failures and the CLI1 timing flake only) |

Full-suite failures (13): aoforge-watch.test.cjs 5 (212, 244, 258, 321, 591; daemon start without node-pty), handoff-e2e.test.cjs 6 (260, 277, 291, 304, 333, 350; node-pty), roadmap-reconcile.test.cjs E2E1 (TRD in progress), org-awareness-cli.test.cjs CLI1 (timed out at 10.0 s in the full suite: "expected exit 0, got null"; rerun alone: 5/5 pass, CLI1 in 6.0 s).

## TDD Evidence

The behavior already existed, so as the TRD's gotcha says, each case was first run against a deliberately broken gate. Two scratch mutation sets were used. Each was run, then reverted, and neither was ever committed.

- **M1:** in `agents.cjs` `admit`, `out.count < o.limit` became `out.count <= o.limit`, so the gate lets one more through. Reverted by hand.
- **M2:** these edits were reverted with `git checkout --` on the two hook files. Afterwards `git status` showed only the new test file, and `rg MUTATION` found nothing.
  - In `gate-agents.js`: the `agent_id` skip, the `AOFORGE_SKIP_AGENT_GATE` skip and the `resources.enabled: false` skip were removed, and the limit was read from the capacity record alone, ignoring the override.
  - In `track-agents.js`: `SubagentStop` and `Stop` were ignored.

| Phase | Command | Exit Code | Result |
|---|---|---|---|
| RED (M1) | `heavy --light node --test hooks/agents-cap.e2e.test.js` | 1 | 6 fail: cases 1, 2, 3, 5, 7, 8; cases 4, 6, 9 pass (M1 does not touch the override, the agent_id skip or the escapes) |
| RED (M2) | same | 1 | 6 fail: cases 2, 4, 5, 6, 8, 9; cases 1, 3, 7 pass (M2 keeps the comparison) |
| GREEN | `heavy --light node --test agents-cap.e2e.test.js gate-agents.test.js track-agents.test.js` | 0 | 19/19 |

Every case failed under at least one broken gate:

| Case | M1 | M2 | Green |
|---|---|---|---|
| 1. idle: 4th call denied, reason text | FAIL | pass | PASS |
| 2. SubagentStop frees a place | FAIL | FAIL | PASS |
| 3. two calls in one message at 2 of 3 | FAIL | pass | PASS |
| 4. B's override 2 refuses A, names B | pass | FAIL | PASS |
| 5. isolation A / B | FAIL | FAIL | PASS |
| 6. a subagent's own Agent call | pass | FAIL | PASS |
| 7. busy: 2nd call denied, busy reason | FAIL | pass | PASS |
| 8. the Stop trim | FAIL | FAIL | PASS |
| 9. the escapes write nothing | pass | FAIL | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4.
  - Case 1: the refusal at the idle cap, naming the count, the limit and the reason.
  - Cases 2 and 4: SubagentStop, and the override with its setter.
  - Cases 5 and 6: isolation, and a subagent's own call.
  - Case 1's `assertDenied`: a deny on stdout with exit 0.
- `git diff --stat` for this TRD: only the two listed files.
- The real `~/.claude/aoforge/state/resources/agents/` (read only, `ls -l`) had the same two files, sizes and times after the suite as before: `9ca576b1-...json` 171 bytes, Dec 28 16:06, and `ccb99104-...json` 301 bytes, Dec 29 11:07.
- Gate failures: none beyond the known base failures and the CLI1 timing flake

## Files Created/Modified

- `plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js`: the four helpers, plus the `child_process`, resource-fixtures and resource-shims requires.
- `plugins/aoforge/hooks/agents-cap.e2e.test.js`: new, cases 1-9.

## Decisions Made

- **The expected capacity text is built from the record:** `hhmm(checked_at)`, the record's state and its `agents_per_session` reason up to the `(`. No time is hard-coded. Case 1 also checks that this matches the TRD's literal shape `capacity check at <HH:MM>: idle, agents_per_session 3: state idle (`.
- **Case 4 also checks the override's text:** `override by <B id> until <HH:MM>: B load test`. It asserts that B has no registry file, so only A was refused.
- **Case 3 checks the reservation:** after the deny, A's registry holds exactly one pending reservation.

## Deviations from Plan

- **Where the mutation went:** the TRD suggests changing `count >= limit` to `count > limit` in the gate. The comparison actually lives in `agents.cjs` `admit` (`out.count < o.limit`), so M1 changed it there to the same effect.
- **A second mutation set:** M1 cannot make cases 4, 6 and 9 fail, so M2 was added to give every case a recorded broken-gate failure.
- **No Rule 1 fix:** the E2E found no defect. A reservation turns into its agent on SubagentStart, as `addAgent` drops the oldest pending entry.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

95-09 (docs) can cite case 1's deny text and cases 1-9.

## Self-Check: PASSED

- Created plugins/aoforge/hooks/agents-cap.e2e.test.js and modified hooks/__fixtures__/resource-hook-fixtures.js both exist; commits e19d826d and 61c37156 found.
- No mutation left in the tree (rg MUTATION empty, git status clean before the commit); the real agents registry was unchanged.
