---
objective: 96-limits-derived-from-the-machine
job: "04"
subsystem: resources
tags: [node, resources, agents, capacity, hooks]
requires:
  - objective: 96-03
    provides: "reading.agents, machineCount, the gate's machine rule on rc.limits.agents_total"
provides: ["agents_total derived from the free budget after running jobs and the per-agent cost", "agents_per_session as each session's share", "max_agents_per_session as an opt-in ceiling"]
affects: [resources, gate-agents, capacity]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/hooks/agents-cap.e2e.test.js
key-decisions:
  - "agents_total = max(0, running + floor((budget - held back - running jobs at admit size) / per-agent cost)); running agents are added, never subtracted (P-34); the heavy slots' memory is not subtracted (P-33)"
  - "agents_per_session stays in capacity.json as the share max(1, floor(agents_total / live sessions)); the state is a label with its own reason line"
  - "max_agents_per_session is unset by default (was 3); configured, it is a per-session ceiling for the gate and the share"
requirements-completed: [RES-34, RES-37]
verification:
  gates_defined: 2
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 20min
completed: 2026-12-29
---

# Objective 96 TRD 04: The machine's agent budget, derived by the capacity check Summary

## Progress
- [x] Task 1: Fixtures: the new capacity file shape and a tight machine — 0606a16d
- [x] Task 2: agents_total, the share and the state label in deriveLimits and runCheck — af84422f
- [x] Task 3: The configured ceiling and the end-to-end machine refusal — b7692085

**The capacity check now derives `agents_total = max(0, running + floor((budget - held back - running jobs at admit size) / per-agent cost))`, keeps `agents_per_session` as each live session's share, makes the busy/normal/idle state a label only, and the gate's machine rule works end to end through the real hook processes.**

## Performance

- Duration: 20 min (19:39 to 19:59, of which the full suite took 4.5 min)
- Tasks: 3/3, 6 task commits
- Files modified: 12

## Accomplishments

- `capacity.cjs` `deriveLimits` (new `agentStats` input): `jobs = max(held, sum over live holders of max(rss, admit_bytes || admit['*' + kind]))`; `free = budget - heldBack - jobs`; `more = floor(free / cost)` (critical: `min(more, 0)`); `agents_total = max(0, running + more)`; `share = max(1, floor(agents_total / sessions))`, capped by a configured `max_agents_per_session`. The busy/normal/idle table is gone (`rg "state === 'busy' \? 1"` prints nothing). Three reasons in the TRD's exact shapes (`agents_total`, `agents_per_session`, `state ... (a label; no limit depends on it)`). `limits` gains `agents_total` and `agent_bytes`; `inputs` gains `jobs`, `free_for_agents`, `agents`, `agent_cost`. `LIMIT_KEYS` is the explicit four-key list; `DEFAULT_LIMITS` unchanged (no `agents_total`, so the null-memory fallback is gated per session).
- `runCheck` passes `agentCostStats(readHistory('agents', 14 days))`.
- `paths.cjs`: `max_agents_per_session: null` (opt-in ceiling; was 3, the idle row of the table).
- `gate-agents.js`: with no override ceiling, a configured `max_agents_per_session` is the ceiling, refused as `the per-session ceiling is <n> (max_agents_per_session in ~/.claude/aoforge/global-config.json)`; an override `agents_total` is named in the machine refusal's capacity line (96-03's `capacityLine(rc, key)` already did this).
- `agents-cap.e2e.test.js` rewritten for the machine rule on a tight machine (`agents_total` 3).
- Fixtures: `machineCapacityFile()` (the 96 shape, the sticky 12-29 numbers, checked against `deriveLimits` in case 2), `tightMachineScenario()`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `~/.local/bin/heavy --light node --test agents-cap.e2e.test.js gate-agents.test.js resource-fixtures.test.cjs` (59 tests) | 0 | PASS |
| 2: agents_total in deriveLimits and runCheck | `~/.local/bin/heavy --light node --test capacity.test.cjs paths.test.cjs agent-cost.test.cjs resources-cli.test.cjs` (69 tests) | 0 | PASS |
| 3: Ceiling and E2E | `~/.local/bin/heavy --light node --test agents-cap.e2e.test.js gate-agents.test.js track-agents.test.js agents.test.cjs` (+ capacity, paths: 96 tests) | 0 | PASS |

## Task Commits

| Task | Commits | Type |
|---|---|---|
| 1 | 964d4a32 (RED), 0606a16d (GREEN) | test, feat |
| 2 | da5e4523 (RED), af84422f (GREEN) | test, feat |
| 3 | b858e1a6 (RED), b7692085 (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (focused) | `~/.local/bin/heavy --light node --test capacity.test.cjs paths.test.cjs gate-agents.test.js agents-cap.e2e.test.js` | 0 | PASS |
| test (full) | `~/.local/bin/heavy npm test` (5-min load 5.02 at the start; 16614 tests, 16515 pass, 13 fail, 86 skipped) | 1 | PASS (known base failures only) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1 | `resource-fixtures.test.cjs --test-name-pattern=96-04`: `machineCapacityFile is not a function` | 1 | FAIL (correct) |
| GREEN F1 | same, with the builders | 0 | PASS (correct) |
| RED 1 | `capacity.test.cjs --test-name-pattern=96-04`: no `agents_total` reason | 1 | FAIL (correct) |
| GREEN 1 | after the arithmetic (and the `-0.0` fix, below) | 0 | PASS (correct) |
| RED 2-8, 4b | run against the committed (old) capacity.cjs, put back from HEAD and then restored: all 8 failed (no `agents_total`, no `agent_bytes`, the state-table agents reason) | 1 | FAIL (correct) |
| GREEN 2-8, 4b | new capacity.cjs | 0 | PASS (correct) |
| RED 9, 10 | 9 passed on first run (LIMIT_KEYS and the override were already in the case 1 change); 10 failed: `agent_cost.n` 0, runCheck read no agents history | 1 | FAIL (correct, 10) |
| GREEN 10 | after runCheck reads `agents` history | 0 | PASS (correct) |
| RED gate 11 | `gate-agents.test.js --test-name-pattern=96-04`: no decision (no config ceiling) | 1 | FAIL (correct) |
| GREEN gate 11, 12 | after the config ceiling; 12 passed on first run (96-03 code) | 0 | PASS (correct) |
| RED E2E 13, 15, 16, 19, 20 | broken gate (scratch: `machine < machineLimit` flipped to `<=`), reverted | 1 | FAIL (correct) |
| RED E2E 14, 17, 18 | second scratch break (no first-agent rule, `own <= ceiling`), reverted; `git status` clean for agents.cjs after | 1 | FAIL (correct) |
| GREEN E2E 13-20 | real gate | 0 | PASS (correct) |

Case 1 reason (exact): `agents_total 0: free 0.0 GiB (budget 14.0 - 4.0 held back for memory pressure - 10.0 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 0 more + 0 running`

Case 2 reason (exact): `agents_total 8: free 9.0 GiB (budget 9.3 - 0.4 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running`

Case 13 E2E refusal (as printed; `HH:MM` local): `AOForge agent limit: the machine already runs 3 subagent(s) across 2 session(s), 2 of them in this session; the machine limit is 3 (capacity check at HH:MM: idle, agents_total 3: free 3.2 GiB (budget 3.2 - 0.0 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 3 more + 0 running). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`

## Named expected test changes

- `capacity.test.cjs` case 5: the agents reason is now `agents_per_session 1: share of 0 across 1 session(s) (at least 1)`, with no `busy` in it (was `startsWith('agents_per_session 1') && includes('busy')`).
- case 6: `agents_per_session` 17 (was 3, the idle row); its title says agents 17.
- case 7: the swap-growth reading's share is 13 (was 1 for busy).
- 95-06 case 5: share 8, the agents reason is the share text, the state text moved to `stateOf(d)`: `state normal: 2 waiting (a label; no limit depends on it)`.
- 95-06 case 7: share 5 (was 1); the state text is `stateOf(d)`; the title says share 5.
- 95-06 case 9: the state text is `stateOf(d)` (`state busy: swap growing 1.5 GiB/h (a label; ...)`).
- case 12's `DEFAULT_LIMITS` assertion unchanged.
- `paths.test.cjs` case 2: `max_agents_per_session` is null by default (was 3), twice; new case `96-04.` for 3 from the file.
- `resources-cli.test.cjs` case 15: `/^agents per session 8 {2}agents_per_session 8: share of 8 across 1 session\(s\) \(at least 1\)/m` (was `agents per session 2  agents_per_session 2`).
- `agents-cap.e2e.test.js`: rewritten as planned. 95-08 1 is now the tight machine's 3 machine-wide across two sessions (case 13); 95-08 4's override is a per-session ceiling (17); 95-08 5 says B's agents count toward the machine total but never as A's own (20); 95-08 7 is `agents_total` 0 with every session's first allowed (18); 95-08 2, 3, 6, 8, 9 keep their meaning (15, 16, 20). New: 14 (a third session's first) and 19 (a dead session never counts).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (the agents_total formula; the share and schema 1 with added fields; the state as a label; max_agents_per_session opt-in and agents_total an override key; null memory with no agents_total; the E2E refusal across two sessions, a third session's first, dead sessions never counted)
- Every 3.4.0 key of `capacity.json` and of its `limits` is present in a 96 record (case 10)
- The E2E runs `runCheck` with `fakeExec` and `platform: 'darwin'`; the spawned hooks get HOME = the temp home and no `CLAUDE_PID`
- Gate failures: the known base ones only. aoforge-watch 6 and handoff-e2e 6 (the daemon never writes its pid file without node-pty), and roadmap-reconcile E2E1, which fails while this TRD's SUMMARY has every item ticked and ROADMAP.md does not yet; rerun alone after `trd finalize`.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/paths.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`
- `plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js`
- `plugins/aoforge/hooks/gate-agents.js`
- `plugins/aoforge/hooks/gate-agents.test.js`
- `plugins/aoforge/hooks/agents-cap.e2e.test.js`

## Decisions Made

- A holder counts as running when `alive !== false`; a light-dir holder with no `admit_bytes` counts at `admit['*light']`, any other at `admit['*heavy']`.
- Under critical pressure the reason prints `allows <min(raw, 0)> more`, which is `0` whenever memory alone would allow more (the tested case), and the negative number otherwise, so the arithmetic in the line always adds up.
- The share uses the same float guard as the other floors.
- An override of `agents_total` replaces the total in `limits` only; `derived` keeps the machine's own number (as for the other keys).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `-0.0 GiB` in a reason.** 14.0 - 4.0 - 10.0 came out a hair below zero, and `gib()` printed `free -0.0 GiB`. `gib()` now prints `0.0` for that one case. Files: capacity.cjs. Commit: af84422f.

### Notes

**1. [Note] The 95-08 E2E was red between Task 2 and Task 3.** Task 2 changed the agent numbers, so the old E2E (agents 3 per session on the idle machine) failed until Task 3 rewrote it, as planned.

**2. [Note] RED for cases written after the code.** The arithmetic written for case 1 already covered cases 2-8 and 4b; their RED was taken against the committed capacity.cjs (put back from HEAD, then the new file restored). Case 9 and gate case 12 passed on first run, from the case 1 change and from 96-03.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

Real capacity records now carry `agents_total`, so the gate takes the machine rule on real machines from the next capacity check on. 96-05 adds the inline reading; 96-06 rewrites the CLI lines (`resources check` still prints `agents per session <share>` and `state <state>`).

## Self-Check: PASSED

- FOUND: every modified file listed above
- FOUND: 964d4a32, 0606a16d, da5e4523, af84422f, b858e1a6, b7692085
