---
objective: 96-limits-derived-from-the-machine
job: "06"
subsystem: resources
tags: [node, resources, cli, docs]
requires:
  - objective: 96-05
    provides: "readCapacity({inline: true}) and the inline result object"
provides: ["resources limits explains every limit and the agents now", "the docs describe the machine-derived rule"]
affects: [resources, docs]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - docs/RESOURCES.md
    - docs/HOOKS-REFERENCE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - site/content/docs/guides/machine-resources.md
    - site/content/docs/configuration/gates.md
    - CHANGELOG.md
    - CLAUDE.md
key-decisions:
  - "resources limits prints the record's reasons as they are and adds only what it counts now (agents now, agent samples); the agents now line is read at view time and marks the caller's own count"
requirements-completed: [RES-36, RES-35, RES-37]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-29
---

# Objective 96 TRD 06: resources limits shows the arithmetic; the docs describe the new rule Summary

## Progress
- [x] Task 1: `resources limits` explains every limit — 2928769c
- [x] Task 2: Docs, site guide, references, CHANGELOG and CLAUDE.md — 6350acd4

**`resources limits` and bare `resources` read like the limiter (a light reading when there is no usable check), print heavy, light, the machine's agents, the per-session share and the state each with the record's own arithmetic, then the agents running now, the per-agent cost and the 14-day agent samples; the docs, site guide, references, help, CHANGELOG and CLAUDE.md describe the machine-derived rule.**

## Performance
- Started 20:17, completed about 20:30 (local); 2 tasks; 11 files changed.

## Accomplishments
- `runLimitsCommand` and `runOverview` call `readCapacity({...ctx, inline: true})`. The first line says `no capacity check (or one over 24 h old); took a light reading now (<n> ms)`, or `no capacity check and no reading (<why>); fixed fallback heavy 2, light 1, 1 agent per session`, or today's `checked ... ago` line.
- `limitLines` prints five lines for a record with `agents_total` (heavy, light, `agents (machine)`, agents per session, `state`), each with its reason and ` (override)` where an override sets it; a 3.4.0 record keeps its three lines. `check` drops its separate `state` line when the state limit line is there.
- New lines: `agents now: <n> running across <s> session(s)[, <own> in this session]` (`agents.machineCount` with the ctx liveness seam), `agent cost: ...` (from `inputs.agent_cost`), `Agent samples, 14 days: ...` (`agentCostStats` over the agents history). `--json` gains `agents_now`, `agent_cost`, `agent_samples` and `inline`.
- `help.cjs`: `Without a check under 24 h old, the limiter takes a light reading on the spot.`, and the `--set` keys including `agents_total`.
- Docs: RESOURCES.md (What it does; Limits and how they are derived with OBJECTIVE.md's rule block, the CPU bound, light after heavy, the held-back memory, the agent budget, the share, the state as a label, the 12-28 and 12-29 worked examples as `deriveLimits` prints them, the settings, the inline reading; Other readers of capacity.json; Agents; doctor 40 and `AOFORGE_RESOURCES_NO_REFRESH` in Troubleshooting), the site guide, HOOKS-REFERENCE (gate-agents, track-agents), AOF-TOOLS-REFERENCE (the resources line), CHANGELOG `[Unreleased]` (Changed, Added), CLAUDE.md (the two hook lines).

Case 1, the full `resources limits` output on the test file's fake machine (32 GiB, 40 % free, warn, 10 cpus, no check), as printed:

```
no capacity check (or one over 24 h old); took a light reading now (0 ms)
heavy slots 1  heavy_slots 1: budget 8.0 GiB (32.0 total - 19.2 baseline - 4.8 reserve) - 1.5 light = 6.5 / 4.0 per heavy job = 1; memory pressure warn ignored (no reading 10 min to 3 h old; 40% free); at most 10 cpus
light slots 2  light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 / 1.5 per light job = 2; at most 9 (10 cpus - 1 heavy)
agents (machine) 8  agents_total 8: free 8.0 GiB (budget 8.0 - 0.0 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running
agents per session 8  agents_per_session 8: share of 8 across 1 session(s) (at least 1)
state normal  state normal: load15 8.06 (a label; no limit depends on it)
agents now: 0 running across 0 session(s)
agent cost: 1.0 GiB per agent (default 1 GiB; 0 of 5 samples)
admit: *heavy 5.0 GiB, *light 2.5 GiB
override: none
Last 24 h: 1 checks; available 12.8-12.8 GiB; pressure normal 0, warn 1, critical 0; swap used 11.7-11.7 GiB; heavy slots 1-1
Jobs, 14 days: none recorded
Agent samples, 14 days: none recorded
```

CLAUDE.md character count: 19995 before, **19996** after the two replacements (the cap is 20000; the planner measured 19996).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: resources limits | `heavy --light node --test resources-cli.test.cjs help.test.cjs` (33 tests) | 0 | PASS |
| 2: docs | `heavy --light node --test context-budget.repo.test.cjs doc-refs.repo.test.cjs rename-guard.repo.test.cjs` (48 tests) | 0 | PASS |

## Task Commits

| Task | Commits | Type |
|---|---|---|
| 1 | c90491a5 (RED), 2928769c (GREEN) | test, feat |
| 2 | 6350acd4 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test resources-cli.test.cjs context-budget.repo.test.cjs doc-refs.repo.test.cjs rename-guard.repo.test.cjs` | 0 | PASS |
| full suite | `heavy npm test` (load5 4.76 at start; 16638 tests, 16538 pass, 14 fail, 86 skipped): aoforge-watch 8 and handoff-e2e 4 (node-pty missing), the org-awareness CLI1 flake (10 s timeout, exit null) and roadmap-reconcile E2E1 (fully ticked SUMMARY before finalize); E2E1 and CLI1 rerun alone after finalize | 1 | PASS (known base failures only) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `resources-cli.test.cjs` 96-06 cases 1, 2, 3, 4, 6, 7, 8 (old first line, no agents lines, no machine line) | 1 | FAIL (7 of 9, correct) |
| guard | cases 5 and 9 (a 3.4.0 record keeps its line; a stale check is never re-read) | 0 | PASS before and after: they pin behavior that must not change |
| GREEN | `resources-cli.test.cjs help.test.cjs` | 0 | PASS |

## TDD Exceptions
- Task 2 (documentation only), marked `TDD-EXCEPTION` in the TRD; the doc guards are its checks.

## Post-TRD Verification
- Auto-fix cycles used: 0.
- Done checks: `rg -n -e "heavy 2, light 1, agents 1" -e "cap 4" -e "1 on a busy machine"` over RESOURCES.md, AOF-TOOLS-REFERENCE.md, the site guide and help.cjs prints nothing (also over the rest of docs/, site/, skills, agents, references, workflows and README.md); `rg -n -e "informational share" -e "no longer capped at 4" docs/RESOURCES.md` finds both sentences (lines 116-117); `agents_total` is in RESOURCES.md (16), CHANGELOG.md (5), AOF-TOOLS-REFERENCE.md (1) and the site guide (2).
- `resources-cli.test.cjs` keeps its `forbidRealExec` check, and it passes.
- Real state: `ls -lT ~/.claude/aoforge/state/resources/` before and after the suite (see Issues Encountered).

## Files Created/Modified
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs`, `resources-cli.test.cjs`, `plugins/aoforge/aoforge/bin/lib/help.cjs`.
- `docs/RESOURCES.md`, `docs/HOOKS-REFERENCE.md`, `docs/AOF-TOOLS-REFERENCE.md`, `site/content/docs/guides/machine-resources.md`, `site/content/docs/configuration/gates.md`, `CHANGELOG.md`, `CLAUDE.md`.

## Decisions Made
- See key-decisions. `agents now` and `agent cost` come right after the limit lines; `Agent samples, 14 days` comes after `Jobs, 14 days`. A record without `inputs.agent_cost` (3.4.0, fallback) prints no `agent cost` line; `agents now` is always printed.
- RESOURCES.md's agent refusal example is the 96-04 E2E text with `HH:MM` kept as a placeholder.

## Deviations from Plan

**1. [Rule 1 - Docs] site/content/docs/configuration/gates.md**
- **Found during:** Task 2 (searching every doc for the old per-session wording)
- **Issue:** the gates table said gate-agents denies "a subagent over the session's limit"; the file is not in the TRD's list.
- **Fix:** one cell: "a subagent over the machine limit (every session keeps at least 1)".
- **Commit:** 6350acd4

**2. Named test changes (as the TRD lists):** case 16's first `limits` matches the took-a-reading line and checks that `capacity.json` was written; case 6 (93-08) bare `resources`: line 0 is the took-a-reading line, lines 1-5 the five limit lines, and the slots view is compared with a `slots` run taken after the reading (`Heavy slots: 1 of <the reading's heavy> held`), since the one before it showed the 2 of the fallback. Case 15 kept its patterns.

## Issues Encountered
- None in the code. The real state dir gained `progress.json` at 20:20:30, before this suite, written by the installed 3.4.0 runner (`~/.local/bin/heavy`) while one of my scoped runs waited for a light slot held by another session's old-script `go test`; it is the real limiter's stored ps sample, not a test. During the suite, at 20:25:36, the real `capacity.json` was rewritten (7026 to 5277 bytes, `checked_at` 2026-12-30T01:25:36Z). The new record has no `agents_total` and its light reason is the pre-96 `light_slots 2: heavy 3 >= 3`, so it came from the installed runtime (3.3.0 in `~/.claude/aoforge`), not from this branch: the installed runner behind `~/.local/bin/heavy npm test` started its own background refresh of the 10.6 h old check. No test wrote the real home; `resources-cli.test.cjs` case 19, which compares the real file's mtime around its own spawn, passed.

## User Setup Required
None.

## Next Objective Readiness
Objective 96 is complete (96-01..96-06). After merge, the next capacity check writes `agents_total`, and the agent gate becomes machine-wide from then on.

## Self-Check: PASSED
