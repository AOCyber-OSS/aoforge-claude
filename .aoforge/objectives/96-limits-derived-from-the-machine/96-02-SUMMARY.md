---
objective: 96-limits-derived-from-the-machine
job: "02"
subsystem: resources
tags: [node, resources, agents, hooks]
requires:
  - objective: 96-01
    provides: "RESOURCE_DEFAULTS.default_agent_mem_gib 1"
provides: ["per-agent cost samples at SubagentStart and SubagentStop", "the agents history stream and its p90 cost"]
affects: [resources, track-agents]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
    - plugins/aoforge/hooks/track-agents.js
    - plugins/aoforge/hooks/track-agents.test.js
key-decisions:
  - "The tracker samples only from CLAUDE_PID and only when the pid's session file, if any, names the same session (P-35)"
  - "claude_pid is recorded in the registry only from a successful sample, so another session's pid is never stored"
  - "A stop is sampled only for an agent the registry knows (agents.hasAgent, read only), so internal and unseen agents cost no ps"
requirements-completed: [RES-32, RES-37]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-29
---

# Objective 96 TRD 02: The per-agent cost, measured from the session's own memory Summary

**track-agents now samples the RSS of the session's own Claude tree (slot holders left out) at each subagent start and stop, keeps the no-agent base in the registry, and logs per-agent costs to `history/agents-YYYY-MM.jsonl`; the cost is their 14-day p90 at 5 samples, else 1 GiB.**

## Performance

- Duration: about 12 min of work (23:26Z to 23:38Z), the full suite apart
- Tasks: 3 of 3
- Files: 2 created, 8 modified (the eleven listed in the TRD, `history.test.cjs` aside; see Deviations)

## Progress
- [x] Task 1: Fixture builders: Claude process trees, sample lines, registries — 9b83d092
- [x] Task 2: agent-cost.cjs and the agents history stream — f42d0f8c
- [x] Task 3: The registry's base and the tracker's samples — 242c3201

## Accomplishments

- `agent-cost.cjs`: `sessionTreeRss`, `takeSample` (CLAUDE_PID only, the session-file check, one `ps`, live holders
  excluded, every problem a `{skipped}`), `perAgentBytes`, `agentCostStats` (stop lines, 14 days, pooled, per-session
  counts), `agentCost` (p90 at n >= 5, else `default_agent_mem_gib`, a bad setting ignored with a reason). `exec`
  defaults to a run-time `probe.realExec` lookup.
- `history.cjs`: the `agents` stream (STREAMS, FILE_RE, the error text).
- `stuck.cjs`: exports `readClaudeSession`.
- `agents.cjs`: `onStart` takes `claudePid` and `sample`, sets `rss_base` when the first agent joins an empty
  registry, returns `{added, running, rss_base}`; `onStop` returns `{removed, running, rss_base}`; new read-only
  `hasAgent`. Header lists the new fields; schema stays 1.
- `track-agents.js`: sample, then registry, then one history line; seams `exec`, `isAlive`, `now`, `stderr`.

Case 11's history lines as written (`<A pid>` is the test runner's `process.pid`):

```
{"schema":1,"at":"2026-12-28T12:40:00.000Z","event":"start","session_id":"aaaaaaaa-0000-4000-8000-00000000000a","agent_id":"a1","agent_type":"general-purpose","claude_pid":<A pid>,"tree_rss_bytes":524288000,"excluded_rss_bytes":0,"running":1,"base_bytes":524288000}
{"schema":1,"at":"2026-12-28T12:40:00.000Z","event":"stop","session_id":"aaaaaaaa-0000-4000-8000-00000000000a","agent_id":"a1","agent_type":"general-purpose","claude_pid":<A pid>,"tree_rss_bytes":1363148800,"excluded_rss_bytes":0,"running":2,"base_bytes":524288000,"per_agent_bytes":419430400}
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture builders | `heavy --light node --test resource-fixtures.test.cjs agents.test.cjs` | 0 | PASS (44/44) |
| 2: agent-cost and the agents stream | `heavy --light node --test agent-cost.test.cjs history.test.cjs stuck.test.cjs` | 0 | PASS (33/33) |
| 3: Registry base and tracker samples | `heavy --light node --test agents.test.cjs track-agents.test.js agents-cap.e2e.test.js gate-agents.test.js` (+ agent-cost, history) | 0 | PASS (48/48) |

## Task Commits

| Task | RED (test) | GREEN (feat) |
|---|---|---|
| 1 | e3f8cec7 | 9b83d092 |
| 2 | 912f28c1 | f42d0f8c |
| 3 | 109cbf64 | 242c3201 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped tests | `~/.local/bin/heavy --light node --test agent-cost.test.cjs history.test.cjs agents.test.cjs track-agents.test.js` (+ agents-cap E2E, gate-agents) | 0 | PASS (48/48) |
| full suite | `~/.local/bin/heavy npm test` (started 18:39 local at 5-min load 9.13, after 14.46 and 11.29) | 1 | 16578 tests, 16480 pass, 12 fail, 86 skipped: known base failures only |

Full-suite failures: aoforge-watch 5 and handoff-e2e 4 (node-pty missing; LK-1 passed this run), org-awareness CLI1
(10 s timeout), roadmap-reconcile E2E1 (this TRD's SUMMARY ticked before `trd finalize` ticks ROADMAP.md, as in
96-01; it passes after finalize).

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| T1 RED | `--test-name-pattern="96-02" resource-fixtures.test.cjs` | 1 | FAIL: `0 !== 2808086528` (no SAMPLE_TREE_A) |
| T1 GREEN | resource-fixtures + agents tests | 0 | PASS |
| T2 case 1 RED | `agent-cost.test.cjs` | 1 | FAIL: `Cannot find module './agent-cost.cjs'` |
| T2 case 2 | written with sessionTreeRss's GREEN | 0 | its RED run was not recorded (takeSample did not exist yet) |
| T2 case 3 RED | `"^3\."` | 1 | FAIL: `Cannot read properties of null (reading 'tree_rss_bytes')` |
| T2 case 4 RED | `"^[34]\."` | 1 | FAIL: sampled where it must skip (`CLAUDE_PID belongs to session bbbbbbbb`) |
| T2 case 5 RED | `"^[45]\."` | 1 | FAIL: `cost.perAgentBytes is not a function` |
| T2 case 6 RED | `"^[56]\."` | 1 | FAIL: `history: unknown stream "agents"` |
| T2 case 7 RED | `"^[67]\."` | 1 | FAIL: `cost.agentCostStats is not a function` |
| T2 case 8 RED | `"^[78]\."` | 1 | FAIL: `cost.agentCost is not a function` |
| T2 case 8b RED | `"^8"` | 1 | FAIL: `bytes: 0` for a setting of 0, no `ignored` |
| T3 case 9 RED | `"96-02 9"` agents.test.cjs | 1 | FAIL: `rss_base` undefined |
| T3 case 10 RED | `"96-02"` agents.test.cjs | 1 | FAIL: onStop returned `true` |
| T3 case 11 RED | track-agents.test.js | 1 | FAIL: `0 !== 3` ps calls |
| T3 cases 12-14 | track-agents.test.js | 0 | passed at once: guards on paths case 11's implementation built (no-CLAUDE_PID, the history-write stderr line, per-session bases) |
| GREEN | the TRD's gate files | 0 | PASS (48/48) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5
- No test called the real `ps`: agent-cost.test.cjs and track-agents.test.js take `fx.forbidRealExec()` at the top
  and end with `no test in this file called the real exec`; every in-process `run` passes `env`; the spawned hooks
  (track-agents case 16, agents-cap E2E via `runHookProcess`) get `{PATH, HOME}` only.
- The real `~/.claude/aoforge/state/resources/history/` holds no `agents-*.jsonl` (read-only `ls -la`; its
  `jobs-2026-12.jsonl` changes only from the real heavy limiter running these test commands).

## Files Created/Modified

- `resources/agent-cost.cjs` (new), `resources/agent-cost.test.cjs` (new, cases 1-8b and the guard case)
- `resources/history.cjs` — the agents stream; `resources/stuck.cjs` — exports readClaudeSession
- `resources/agents.cjs` — claude_pid, rss_base, onStart/onStop results, hasAgent; `resources/agents.test.cjs` — cases 9-10
- `hooks/track-agents.js` — sampling; `hooks/track-agents.test.js` — the guard, cases 11-14, case 16's extra assertion
- `__fixtures__/resource-fixtures.cjs` — claudeTreePs, SAMPLE_TREE_A, agentSample(Lines), AGENT_SAMPLES_A/B, agentRegistry, writeAgentRegistry; `resource-fixtures.test.cjs` — 96-02 F1

## Decisions Made

- Start lines carry `running` (after the add) and `base_bytes`; they have no `per_agent_bytes`.
- A resumed agent's SubagentStart (not added) writes no history line; its ps still runs (onStart is what tells).
- `agentCost` treats a missing `default_agent_mem_gib` (undefined) as unset, with no `ignored` text.

## Deviations from Plan

- Test case 6 (the agents stream) lives in `agent-cost.test.cjs` with the other cost cases, not in
  `history.test.cjs`, which is unchanged.
- `agents.hasAgent` (read only, no lock) is new: the TRD says an unknown or internal SubagentStop is not sampled,
  and the tracker needs to know that before its ps.
- `track-agents.run` gained an `opts.stderr` seam so case 13 can count the one stderr line in process (the spawned
  hook cannot be given a fake ps).
- `onStart` returns `{added, running, rss_base}` in place of `true`; no caller compared it to `true`.

## Issues Encountered

None beyond the machine load.

## User Setup Required

None.

## Next Objective Readiness

96-03 can use `agentRegistry`/`writeAgentRegistry`, `reg.claude_pid` and `stuck.readClaudeSession`; 96-04 can call
`agentCost(agentCostStats(readHistory('agents')), config)`.

## Self-Check: PASSED

- `agent-cost.cjs` and `agent-cost.test.cjs` exist; the ten other files are in `git diff --stat 9b1695f1 HEAD`.
- Commits e3f8cec7, 9b83d092, 912f28c1, f42d0f8c, 109cbf64, 242c3201 are in `git log`.
