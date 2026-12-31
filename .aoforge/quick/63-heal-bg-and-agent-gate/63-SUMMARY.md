---
quick: 63
title: Self-heal reaches a background session's own helpers; agent gate counts a reservation once and prunes stopped agents; slots text ends with a newline
subsystem: resources
tags: [resources, hung-helpers, agent-gate, node]
provides:
  - "planFor guard: the nearest session at or above a pid must be the caller's Claude (background sessions heal)"
  - "one reservation per tool_use_id; a refused call keeps none (#197)"
  - "agent liveness: transcript, else task output file, else last registry event (#197)"
  - "resources slots text ends with a newline"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/hooks/track-agents.js
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - docs/RESOURCES.md
    - CHANGELOG.md
key-decisions:
  - "planFor allows a pid only when chain[0] (its nearest session at or above it) is the caller's Claude; planOrphans keeps chain.length === 0"
  - "the reservation is keyed by tool_use_id: a call never counts its own, a second admit keeps one, a refusal drops it"
  - "agentGone reads activity from the transcript, else output_file (recorded from async_launched outputFile), else last_event_at, against staleMinutes"
verification:
  tdd_evidence: true
  test_pairing: true
completed: 2026-12-31
---

# Quick 63: background heal, agent-gate fixes (#197), slots newline

**The heal and `reap --mine` now take a `claude --bg` session's own helpers (the launcher above it no longer guards them); the agent gate keeps one reservation per `tool_use_id` and drops it on refusal, so a second gate instance no longer leaks 120 s reservations; agents with no transcript leave the count by their task output file or last event; `resources slots` ends with a newline.**

## Performance

- Started 2026-12-31T21:30Z, finished 2026-12-31T21:50Z; 3 tasks, 13 commits.

## Progress

- [x] Task 1: the self-heal refuses a background session's own helpers — f6be7721, 72021024
- [x] Task 2: agent-gate bugs (#197) — 9f62782c, 41d9755a, b2b1b975, 7e11b2ab, b108ed22, e4b4081a, acd39887, 38ba0f09
- [x] Task 3: `resources slots` text ends with a newline — 89f46e3a, 0e5d7560
- [x] Docs — b0312aab

## Accomplishments

1. **Background heal.** `planFor`'s guard was `chain.every((x) => x === claudePid)` over every Claude process up the
   chain, so the launcher `claude --bg-pt` above a `claude --bg` session refused every helper. It is now
   `pid !== claudePid && chain[0] === claudePid`: only a session between the pid and the caller's Claude counts, and a
   pid with no caller's Claude up its chain is refused (stricter than before). `planOrphans` is unchanged
   (`chain.length === 0`). The descendant walk already met only sessions below the flagged process; its comment now
   says so.
2. **#197 (a) one reservation per call.** `splitOwn` sets the call's own reservations aside before the session count
   and its burst admissions; `reserveIn` writes one per `tool_use_id` (also `reserve()` on the lock-busy path); a refusal
   sets `reg.pending = rest`, dropping a reservation another gate instance wrote for the same call.
3. **#197 (b) stopped agents.** `activityOf`: transcript mtime, else the `output_file` that `track-agents` now records
   from the `async_launched` result's `outputFile` (validated `/.../tasks/<id>.output`, only stat'ed), else
   `last_event_at`. `agentGone` and `reconcile`'s ordering use it.
4. **Slots newline.** `runSlotsCommand` ends its text with `\n`; bare `resources` inherits it.

## Root cause of #197 (a): yes, two gate instances, of two plugin versions

Read-only evidence from session ccb99104 (started 12-24, long-running) on this machine:
- The refused call `toolu_01WYJzVSCnRv9VovTbR2by4d` has its own reservation in the registry stamped `01:06:24.412Z`;
  the refusal tool_result is `01:06:24.420Z`, 8 ms later, saying "already runs 3" with 2 agents registered (3 = 2 +
  that reservation). A gate run reserves only when it allows, so one run cannot do both: two evaluations ran.
- At `21:18:25Z` on 12-31 a refusal read "the limit is 1 (capacity check at 15:54: idle, agents_per_session 1: share
  of 1 across 18 session(s) ...)". The current gate cannot produce that text with a usable record (it gates by
  backpressure whenever `!rc.missing`). The 3.6.0 cache (the 87715734 build, updated in place at 01:06:42Z) is the only
  cached copy with backpressure; the 3.3.0, 3.4.0 and 3.5.0 copies have this per-session text. So the session ran the
  gate from an older plugin copy beside the current one.
- Only one aoforge plugin is enabled (`aoforge@aocyber`, installPath `.../cache/aocyber/aoforge/3.6.0`), and there are
  no user-level hooks: the second instance is the old copy's hook kept by the running session.

The fix makes the current gate idempotent per `tool_use_id`. It cannot change an older copy still loaded in a running
session: that one still counts the reservation and refuses. Such a session needs a restart after the plugin updates
(documented in RESOURCES.md and the CHANGELOG).

## Finding on #197 (b)

The stopped agent of 12-31 (`a082d069bc9b78a42`, TaskStop at 21:17:53Z) had a known transcript, and it was not idle.
It was written until 21:17:35Z, and the stop itself appended `[Request interrupted by user]` at 21:17:53Z. Its
`.output` file is a symlink to that transcript. So the existing rule held it for `stale_agent_minutes` (180) after the
stop. The brief's no-transcript fallbacks would not have shortened that case. A faster prune would need the interrupt
marker as the transcript's last entry (an undocumented Claude Code detail) or a shorter stale window. Not done here;
left for a decision.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `heavy --light node --test hung.test.cjs resources-cli.test.cjs` | 0 | PASS (63 tests) |
| 1 | `heavy --light node --test doctor-checks/45-hung-helpers.test.cjs` | 0 | PASS |
| 2 | `heavy --light node --test agents.test.cjs gate-agents.test.js track-agents.test.js` | 0 | PASS (63 tests) |
| 2 | `heavy --light node --test probe.test.cjs capacity.test.cjs resource-fixtures.test.cjs agents-cap.e2e.test.js` | 0 | PASS (152 tests) |
| 3 | `heavy --light node --test resources-cli.test.cjs slots-view.test.cjs` | 0 | PASS (50 tests) |
| docs | `heavy --light node --test doc-refs rename-guard runtime-path-reads rg-flag-guard changelog` | 0 | PASS (85 tests) |

## TDD Evidence

| Phase | Test | Exit Code | Expected |
|---|---|---|---|
| RED | quick 63 1a (reap --mine in the bg tree): pids [], guarded the 6 pairs, as live | 1 | FAIL (correct) |
| RED | quick 63 1b (planHeal/planReap in the bg tree) | 1 | FAIL (correct) |
| GREEN | hung.test.cjs, resources-cli.test.cjs | 0 | PASS |
| mutation | guard loosened to `chain.includes(claudePid)`: 100-06 26, quick 63 1c and 1d fail; restored | 1 | FAIL (correct) |
| RED | quick 63 2a (same tool_use_id twice): second refused at 'ceiling', count 3 | 1 | FAIL (correct) |
| GREEN | agents.test.cjs (+ 96-03 8 named change) | 0 | PASS |
| RED | quick 63 2b (refusal leaves no reservation) | 1 | FAIL (correct) |
| GREEN | agents.test.cjs, gate-agents.test.js | 0 | PASS |
| RED | quick 63 2d (stopped agent, no transcript, 200 min) | 1 | FAIL (correct) |
| GREEN | agents, gate, tracker tests | 0 | PASS |
| RED | quick 63 2e (async_launched records outputFile) | 1 | FAIL (correct) |
| GREEN | agents, gate, tracker tests | 0 | PASS |
| RED | quick 63 3 (slots text ends with a newline) | 1 | FAIL (correct) |
| GREEN | resources-cli.test.cjs, slots-view.test.cjs | 0 | PASS |

Tests written after GREEN (seam or safety tests, passing on first run): 1c (B's Claude under A's shell in a bg session),
1d (a launcher is never the caller's), 1e (orphan rule), 1f (autoHeal in a bg session), 1g (reap --mine isolation in
a bg session), 2c (two gate runs on one call at the hook seam). The mutation run shows 1c and 1d catch a loosened guard.

## Deviations from Plan

**1. [Rule 1 - Bug] 96-03 8 reused one tool_use_id for two different calls.** Under the new rule the same id is the
same call, so the test's second call now has its own id (named change in the test). Commit 41d9755a.

**2. [Rule 2 - Missing] the gate's lock-busy path.** `reserve()` is now idempotent per `tool_use_id` too, so a gate
that cannot take the machine lock never adds a second reservation for the same call. Commit 41d9755a.

## Issues Encountered

- An older plugin copy loaded in a running session still double-counts (see Root cause). Not fixable from this code.
- A TaskStop-ed agent with a known transcript still counts up to `stale_agent_minutes` after the stop (see Finding).

## User Setup Required

Restart long-running sessions after the plugin updates, so that only one gate copy runs.

## Self-Check: PASSED

All 13 commits exist on `fix/heal-bg-and-agent-gate`; every file in key-files exists.
