---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "06"
subsystem: resources
tags: [node, hooks, agents, tdd]
requires:
  - objective: 93-04
    provides: "readCapacity agents_per_session, resourceConfig"
provides:
  - "agents.cjs: reserve, onStart, onStop, onPostAgent, reconcile, liveCount, admit (per-session registry, lock-guarded)"
  - "hooks/gate-agents.js: PreToolUse(Agent|Task) deny above the session limit; exports run(), main()"
  - "hooks/track-agents.js: SubagentStart, SubagentStop, PostToolUse(Agent|Task), Stop tracker; exports run(), main()"
affects: [93-09]
tech-stack:
  added: []
  patterns: ["per-session registry file plus a mkdir lock; the gate counts and reserves under one lock"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/hooks/gate-agents.test.js
    - plugins/aoforge/hooks/track-agents.js
    - plugins/aoforge/hooks/track-agents.test.js
  modified:
    - plugins/aoforge/hooks/hooks.json
    - CLAUDE.md
    - plugins/aoforge/hooks/hook-coexistence.test.js
    - plugins/aoforge/hooks/planning-writes.audit.test.js
    - docs/built-in-integration-status.md
key-decisions:
  - "The gate counts and reserves under one registry lock (agents.admit), so two Agent calls in one message cannot both pass even when their hooks run at the same time"
  - "Every Agent call is worth exactly one: a reservation until its agent first appears (SubagentStart or async_launched), then the agent until it ends; a resumed agent consumes nothing"
  - "An internal agent (empty agent_type) is never counted"
requirements-completed: [RES-07, RES-09]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 2
  tdd_evidence: true
  test_pairing: true
duration: 22min
completed: 2026-12-28
---

# Objective 93 TRD 06: Agents per session Summary

**A per-session subagent registry fed by SubagentStart, SubagentStop, PostToolUse(Agent) and Stop, and a PreToolUse(Agent|Task) gate that denies a new subagent from the main conversation once the session runs as many as the capacity check allows (default 1).**

## Performance

- Duration: about 22 min (14:00 to 14:22 local, plus the suite)
- Tasks: 3 of 3
- Files: 6 created, 5 modified

## Progress
- [x] Task 1: agents.cjs registry — 6699d65a
- [x] Task 2: gate-agents.js and track-agents.js — c9d1d0c7
- [x] Task 3: Register the hooks and document them — e7247525

## Accomplishments

The deny text (test 10):

> AOForge agent limit: this session already runs 1 subagent(s); the limit is 1 (capacity check at 13:35: busy, agents_per_session 1: state busy (memory pressure warn)). Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits

With no capacity file the parenthesis reads `no capacity check yet: default 1`; with a live override it adds `; override by <who> until HH:MM: <reason>`.

- Registry `<state>/resources/agents/<session_id>.json`: `{schema 1, session_id, transcript_dir, agents: {<id>: {type, started_at, last_event_at}}, pending: [{tool_use_id, at}]}`. Writes are atomic and guarded by `agents/<session_id>.lock` (retry 25 ms, give up after 500 ms and throw, remove a lock older than 5 s). A session id that is not `[A-Za-z0-9_-]` is refused, so no path can escape the dir.
- Pruning: transcript idle over `stale_agent_minutes` (180), meta `finished: true`, started over 24 h ago, reservations over 120 s. Stop trims to the count of running `subagent` background tasks (least recent activity dropped first); an absent list changes nothing.
- hooks.json (additions only): PreToolUse `^(Agent|Task)$` gate-agents.js after the Skill entry; new SubagentStart; track-agents.js appended to SubagentStop, Stop (after todo-sync.js), and a PostToolUse `^(Agent|Task)$` entry at the end.
- Escapes: `resources.enabled: false` in global config (both hooks), `AOFORGE_SKIP_AGENT_GATE=1` (gate only).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `heavy --light node --test resources/agents.test.cjs` | 0 | PASS 8/8 |
| 2 | `heavy --light node --test hooks/gate-agents.test.js hooks/track-agents.test.js` | 0 | PASS 9/9 |
| 3 | `heavy --light node --test hooks/gate-agents.test.js lib/hook-inventory.test.cjs lib/context-budget.repo.test.cjs` plus doc-refs, dispatch-completeness, rename-guard, doctor 11-12, doctor e2e | 0 | PASS |
| verify | `git diff plugins/aoforge/hooks/hooks.json` | 0 | 36 insertions, 0 deletions |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | 5223028b test | 6699d65a feat |
| 2 | 2098b663 test | c9d1d0c7 feat |
| 3 | dc719e49 test | e7247525 feat |
| guards | | 5b9647eb fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | agents + gate-agents + track-agents + hook-inventory | 0 | PASS |
| test (full) | `~/.local/bin/heavy npm test` | 1 | 16213 tests, 16109 pass, 18 fail, 86 skipped. 12 known base failures (aoforge-watch 6, handoff-e2e 6). 4 were 93-06 gaps, fixed in 5b9647eb and re-run green: hook-coexistence 9 (two cases: the new registrations need RUNS entries), planning-writes.audit 10a (same), builtin-status.repo 7 (SubagentStart row). 2 came from work outside this TRD: hook-inventory 1 named `limit-heavy.js`, the untracked 93-07 file in the tree at the time (93-07 documents it); roadmap-reconcile E2E1 saw this TRD's mid-run SUMMARY before `trd finalize` ticked the roadmap |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | agents.test.cjs against an empty module | 1 | FAIL 8/8 (`reserve is not a function`) |
| GREEN | agents.test.cjs | 0 | PASS 8/8 |
| RED | gate/track tests with no hook files | 1 | FAIL (`Cannot find module .../track-agents.js`) |
| GREEN | gate/track tests | 0 | PASS 9/9 |
| RED | case 17 before the registrations | 1 | FAIL (`[] !== ['^(Agent|Task)$ gate-agents.js']`) |
| GREEN | case 17 | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 2 (CLAUDE.md cap; the three hook suites)
- Must-haves verified: 5/5
- Isolation: agents test 7 (B's file never read or touched by A's calls), gate test 13 (B at its limit never stops A), track test 16 (A's Stop leaves B's registry alone)
- No test touched the real `~/.claude`: every hook spawn sets HOME to a temp dir; transcripts are fake paths

## Files Created/Modified

- Created: `lib/resources/agents.cjs`, `hooks/gate-agents.js`, `hooks/track-agents.js` and their tests
- Modified: `hooks/hooks.json`, `CLAUDE.md`, `hooks/hook-coexistence.test.js`, `hooks/planning-writes.audit.test.js`, `docs/built-in-integration-status.md`

## Decisions Made

- `agents.admit` added beside the TRD's functions: the gate's count and reservation in one lock.
- `onPostAgent('completed')` for an agent never seen drops the oldest reservation (a foreground agent that ended before its SubagentStart); `async_launched` for a new id takes a reservation's place.

## Deviations from Plan

- [Rule 3 - Blocking] CLAUDE.md was at 19,992 of its 20,000-character cap, so the two bullets could not fit by shortening them alone. Three sentences whose detail already lives in `docs/AOF-TOOLS-REFERENCE.md` were shortened: the retired migrations 0012-0014, the `--focus`/`verdict_floor` pointer, the legacy-names export list (e7247525). CLAUDE.md is now 19,979 characters. 93-07 and 93-09 add lines too and will need the same.
- [Rule 3 - Blocking] hook-coexistence and planning-writes.audit require every registered hook to have a RUNS entry, and builtin-status requires adopted events to be marked; added (5b9647eb). The TRD did not list these files.
- Cases were written per task rather than one test per RED/GREEN cycle.

## Issues Encountered

None beyond the above.

## User Setup Required

None. The hooks ship with the plugin; nothing was installed on this machine.

## Next Objective Readiness

93-09's doctor checks can read the registry dir; HOOKS-REFERENCE needs entries for both hooks.

## Self-Check: PASSED

- FOUND: agents.cjs, gate-agents.js, track-agents.js and the three test files
- FOUND: 5223028b, 6699d65a, 2098b663, c9d1d0c7, dc719e49, e7247525, 5b9647eb
