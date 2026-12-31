---
objective: 100-heavy-jobs-follow-live-load
job: "07"
subsystem: resources
tags: [node, limiter, priority]
requires:
  - objective: 100-01
    provides: "the four job signals, the floor, the claim lock, the shared pulse"
provides:
  - "resources/priority.cjs: priorityOf (env or path, from the job's own process), effectiveOf, orderWaiters, highWaiting, markOf"
  - "the priority lane: queue entry priority, the runner's order and yield, claimSlot yieldToHigh under the claim lock"
  - "two holds on heavy admission: swap_used (10 GiB) and mem_free (20%), from the same reading or shared pulse"
  - "resources slots marks a high waiter; resources limits names a failing hold"
affects: [resources, docs]
tech-stack:
  added: []
  patterns: ["a class decided once by the job's own process, carried in its own queue entry"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/priority.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/priority.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
    - plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
    - plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
    - docs/RESOURCES.md
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
    - site/content/docs/guides/machine-resources.md
key-decisions:
  - "A heavy waiter's class comes only from its own process (its env, its cwd), decided once at job start, so one session can never raise another's waiter"
  - "A starved normal is keyed by the moment it turned high (since + 30 min): it passes highs that queued later, never ones already waiting"
  - "The two holds sit before load in the signal list (load stays last, so every pinned reason and line still ends with it) and appear only in the runner's path and resources limits' heavy jobs now; the agent gate's result keeps its 98-01 keys"
  - "priority_paths is a config setting only; resources limits --set keeps its four slot keys"
requirements-completed: [RES-58, RES-59, RES-56]
verification:
  gates_defined: 3
  gates_passed: 3
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 25min
completed: 2026-12-30
---

# Objective 100 TRD 07: Priority lane and memory holds Summary

**AODex and AOForge heavy jobs (by `AOFORGE_HEAVY_PRIORITY=high` or a configured priority path) take the next heavy slot ahead of normal waiters with a 30-minute starvation guard and no preemption; heavy admission also holds while swap used is over 10 GiB or free memory under 20%, the number in the reason.**

## Performance

- Duration: about 25 min (plan 21:10, last code commit 21:26, the CI fix after)
- Tasks: 3 of 3
- Files: 2 created, 21 modified

## Progress
- [x] Task 1: Fixtures, settings and priority.cjs — 417f3f63
- [x] Task 2: The priority lane in the queue, the claim and the runner — 6d8461db
- [x] Task 3: Two memory holds, the slots view, the docs — e850d026

## Accomplishments

- `resources/priority.cjs`: a heavy job is high by its own `AOFORGE_HEAVY_PRIORITY=high` (any case) or its own cwd under `resources.priority_paths` (absolute or `~/`, a path boundary, real paths; none by default); light jobs are normal. Order: high and starved by key, then normal by since, ties by pid. No environment, home or clock of its own.
- The runner decides the class once at job start and writes `priority`, `priority_why`, `priority_path` into its own queue entry; heavy waiters are ordered by priority (their `N ahead` follows it); a normal waiter yields while any other high or starved waiter is queued (`priority: 1 high-priority job waiting`), and `claimSlot({yieldToHigh})` re-checks that under the claim lock. Nothing is preempted, the slot counts are unchanged.
- Holds: `vm_stat` free + inactive + speculative pages give `memory.vm_free_bytes` and `vm_free_pct` (Linux: MemAvailable over MemTotal); `jobSignals({holds})` adds `swap_used` (`swap used 10.4 GiB > 10`) and `mem_free` (`free memory 14% < 20%`) before load; unknown is clear and 0 turns a hold off; the floor still starts one job with no heavy job running.
- `resources slots` lists heavy waiters in admission order with `high (env)`, `high (path)` or `high (waited 30 min)`; `resources limits` names a failing hold in `heavy jobs now:`.

Read-only check on this machine at 21:30: swap used 5.7 of 7.0 GiB, free memory 27.3%, so neither hold binds right now (load1 11.74 on 10 cores does).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures, priority.cjs | `heavy --light node --test` resources/priority.test.cjs (5), resource-fixtures.test.cjs (55) | 0 | PASS |
| 2: queue, claim, runner | `heavy --light node --test` slots.test.cjs (16), runner.test.cjs (82) | 0 | PASS |
| 3: holds, view, docs | `heavy --light node --test` probe (27), backpressure (25), runner (82), slots-view (13), resources-cli (33), doc-refs (18), dispatch-completeness (7), context-budget (6) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| Plan (TRD, OBJECTIVE, ROADMAP) | 30719111 | docs |
| F1-F4 fixtures and defaults | d0ff9e1e | test |
| 1 RED (cases 1-4) | 32c7b9a6 | test |
| 1 GREEN | 417f3f63 | feat |
| 2 RED (cases 5-11) | 984708a3 | test |
| 2 GREEN | 6d8461db | feat |
| 3 RED (cases 12-16) | 554d0041 | test |
| 3 GREEN | 3c850e4b | feat |
| 3 docs | e850d026 | docs |
| CI fix for 100-06 (stack-neutrality ALLOW) | f3e0a490 | fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| resources | priority, slots, runner, slots-view, probe, backpressure, resources-cli, capacity, strain, hung, install-heavy, classify-command | 0 | PASS |
| bin and hooks | heavy-shim (14), aof-slot (4), hooks/gate-agents (28), hooks/limit-heavy (18), doctor 41 (9) | 0 | PASS |
| repo guards | doc-refs, dispatch-completeness, context-budget, hook-inventory, rename-guard, changelog, runtime-path-reads, stack-neutrality, regex-escape, reconcile-guard, planning-writes, requirements-agreement, state-archive-commit, prompt-raw-commit, gh-seam, builtin-sweep | 0 | PASS |

The full suite runs on CI (`test (npm test, gated)` on #196).

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F4 | resource-fixtures.test.cjs `--test-name-pattern 100-07` | 1 | FAIL (correct) |
| GREEN F1-F4 | resource-fixtures.test.cjs | 0 | PASS (correct) |
| RED 1-4 | priority.test.cjs (`Cannot find module './priority.cjs'`) | 1 | FAIL (correct) |
| GREEN 1-4 | priority.test.cjs | 0 | PASS (correct) |
| RED 5-11 | slots.test.cjs and runner.test.cjs `--test-name-pattern 100-07` (slots 5 and runner 6-10 fail) | 1 | FAIL (correct) |
| GREEN 5-11 | slots.test.cjs, runner.test.cjs | 0 | PASS (correct) |
| RED 12-16 | probe, backpressure, runner, slots-view, resources-cli `--test-name-pattern 100-07` | 1 each | FAIL (correct) |
| GREEN 12-16 | the same files, whole | 0 | PASS (correct) |

Case 11 (never preempts) passed before the implementation: it guards behaviour the runner already had.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 8/8
- Gate failures: None locally. CI run 52883516358 (the merge push 9f58d87f) failed on stack-neutrality for 100-06's hung.cjs (fixed in f3e0a490) and the listed known failure PW-9.

## Files Created/Modified

See `key-files` above.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A `$'` in a replacement string corrupted probe.cjs during an edit**
- **Found during:** Task 3 (probe.cjs would not load)
- **Fix:** restored the file from git and redid the edit with a split/join replacement; nothing of it was committed.

**2. [Rule 3 - Blocking] Test-side fixes before GREEN**
- runner cases 9 and 10 needed their cwd directories created (a missing cwd exits 127); case 8's queue read needed its kind; slots-view 16a needed `isAlive` and a 30.2 min starved waiter (31 min tied with a high on key).
- **Commit:** 6d8461db, 554d0041

**3. [Rule 1 - Bug] 100-06's hung.cjs failed CI's stack-neutrality guard**
- **Issue:** hung.cjs names build_runner, flutter_tester and dartaotruntime (Mark's orphaned Dart/Flutter tools).
- **Fix:** a data ALLOW entry with its reason, like classify-command.cjs's heavy-job table.
- **Commit:** f3e0a490

### Other differences from the TRD

- The holds come before load in the signal list (the TRD said "after the four"): load stays last, so 100-04 16's pinned `heavy jobs now: admitted (...; load1 3.00 under 10 cpus; ...)` and every reason keep their ending.
- `parseVmStat` adds `free_pages` only when all three lines are there, so 95-06 case 1's pinned parse is unchanged; Linux readings gain `memory.vm_free_pct` (MemAvailable over MemTotal) so the shared pulse cache, whose keys are pinned, carries it.
- machineSignals carries no `holds` when there is no reading at all (100-01 case 6's four unknown signals unchanged).
- Named change: heavy-shim case 9's "low free swap alone admits" now runs with `swap_used_ceiling_gib: 0`, and asserts that the same 12.4-of-14 GiB reading is held by the new ceiling with the default.
- A normal waiter's yield reason (`priority: ...`) comes after memory and before slots and machine busy.

## Issues Encountered

- With the default 10 GiB ceiling, a machine that keeps more than 10 GiB swapped runs one heavy job at a time (the floor) until swap used drops. On 12-29/12-30 this machine read 11-12.4 GiB used; at 21:30 it read 5.7 of 7.0 GiB. Mark may want `swap_used_ceiling_gib` higher, or 0, if it holds too often.

## User Setup Required

After release, set `"priority_paths"` under `"resources"` in `~/.claude/aoforge/global-config.json` to the AODex and AOForge repositories and worktrees (the coordinator said it will).

## Next Objective Readiness

Objective 100 has 7 of 7 TRDs; ready for verification. Not merged, not marked ready.

## Self-Check: PASSED
