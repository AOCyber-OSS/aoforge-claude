---
objective: 100-heavy-jobs-follow-live-load
job: "05"
subsystem: resources
tags: [node, hooks, docs]
requires:
  - objective: 100-02
    provides: "capacity.lightToHeavy and the runner's light-to-heavy move"
  - objective: 100-04
    provides: "strain.takeNotice and renderNotice"
provides:
  - "limit-heavy notes a moved light job as '<label> -> heavy lane (moved from light: ...)' and appends the early warning once"
  - "route-results hands the payload's session the early warning once at UserPromptSubmit"
  - "end-to-end compatibility cases through the real shim and runner"
  - "docs, CHANGELOG and CLAUDE.md describe the live rule"
affects: [hooks, docs, resources]
tech-stack:
  added: []
  patterns: ["one delivery per session and episode shared by two hooks (O_EXCL marker)"]
key-files:
  created: []
  modified:
    - plugins/aoforge/hooks/limit-heavy.js
    - plugins/aoforge/hooks/route-results.js
    - plugins/aoforge/hooks/limit-heavy.test.js
    - plugins/aoforge/hooks/route-results.test.js
    - plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
    - docs/RESOURCES.md
    - docs/HOOKS-REFERENCE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/USER-GUIDE.md
    - site/content/docs/guides/machine-resources.md
    - CHANGELOG.md
    - CLAUDE.md
key-decisions:
  - "limit-heavy reads the capacity record only (readCapacity, never inline) for the moved-lane text; the command keeps --kind light and the runner moves the job"
  - "route-results reads stdin only when it is not a TTY, and validates the session id before any marker is written"
requirements-completed: [RES-52, RES-54, RES-55, RES-56]
verification:
  gates_defined: 3
  gates_passed: 3
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-30
---

# Objective 100 TRD 05: The hooks tell sessions; compatibility end to end; the docs Summary

**The limiter's note names a light job moved to the heavy lane and carries the machine early warning once per session, shared with route-results at the next prompt; the live rule is proven end to end through the real shim and runner, and the docs describe it at no CLAUDE.md growth.**

## Performance

- Duration: 12 min
- Started: 2026-12-30 20:01 local
- Completed: 2026-12-30 20:13 local
- Tasks: 3
- Files modified: 12

## Progress
- [x] Task 1: The limiter's note names the moved lane; both hooks hand over the early warning once — b29f5822
- [x] Task 2: Compatibility end to end through the shim and the runner — c9d39a16
- [x] Task 3: The docs, CHANGELOG and CLAUDE.md describe the rule — 0dbbc934

## Accomplishments

- `limit-heavy.buildRewrite`: when a routed job is light, it reads the capacity record (`capacity.readCapacity`, not
  inline, errors give none) and asks `capacity.lightToHeavy(rc.limits, label)`. Then, when it routes or notes a job,
  it appends `strain.takeNotice` for the payload's session after a blank line (the not-routed note path too). Errors
  in either leave today's note. A command with no heavy job returns nothing and takes nothing.
- `route-results.js`: reads the payload's `session_id` from stdin when stdin is not a TTY, and validates it
  (`^[A-Za-z0-9_-]{1,64}$`). `collectEarlyWarning` adds the notice as one more part. `AOFORGE_SKIP_NOTICES=1` leaves
  it unconsumed.
- Case 1's note, as printed:

```
[aoforge] limiter: go test -> heavy lane (moved from light: measures 2.3 GiB, over the 2.1 GiB light budget). Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots
```

- Case 8's exit-75 line, as printed (through `/bin/sh bin/heavy` and a real `aof-slot.cjs`, behind B's heavy job at
  load1 30 on 10 cpus):

```
[aoforge] gave up after 0m04s waiting for a heavy slot (machine busy: load1 30.00 at or above 10 cpus (reading at 20:07, 14 s old); 1 heavy running). Re-run with run_in_background: true or a longer timeout; see: node ~/.claude/aoforge/bin/aof-tools.cjs resources slots
```

- Case 9 (Mark's call, P-60), as printed:

```
[aoforge] gave up after 0m04s waiting for a heavy slot (machine busy: swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); free swap 1.6 GiB under the 3 GiB floor and swap is being written out (reading at 20:07, 14 s old); 1 heavy running). Re-run with run_in_background: true or a longer timeout; see: node ~/.claude/aoforge/bin/aof-tools.cjs resources slots
```

  With 1.6 GiB free and swap written out at only 0.2 GiB/h, the job is admitted. With `swap_free_floor_gib: 0` the
  swap rate still holds the job back and the reason has no free-swap part.
- CLAUDE.md: 19997 characters before and 19997 after (`wc -m`), with exactly the two replacements the TRD gives.
- `bin/heavy` and `hooks/hooks.json` are byte-identical to the base (`git diff --quiet 87715734 -- ...` exits 0). No
  new hook file and no new registration.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: moved lane and warning in both hooks | `~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/route-results.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs` | 0 (128 pass) | PASS |
| 2: shim and runner end to end | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/heavy-shim.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs` | 0 (18 pass) | PASS |
| 3: docs | `wc -m CLAUDE.md` (19997) and `~/.local/bin/heavy --light node --test` of doc-refs, context-budget, hook-inventory, rg-flag-guard, dispatch-completeness | 0 (51 pass) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 2f582052 | test |
| 1 GREEN | b29f5822 | feat |
| 2 | c9d39a16 | test (no production change; RED against the base bin tree) |
| 3 | 0dbbc934 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| hooks | limit-heavy, route-results, pre-bash-equivalence, hook-inventory | 0 | PASS |
| hooks (adjacent) | `~/.local/bin/heavy --light node --test plugins/aoforge/hooks/pre-bash.test.js plugins/aoforge/hooks/inject-handoff-results.test.js` | 0 (52 pass) | PASS |
| doc guards | doc-refs, context-budget, hook-inventory, rg-flag-guard, dispatch-completeness | 0 | PASS |
| doc readers | rename-guard, runtime-path-reads, live-change-checkpoint, flag-spec, changelog | 0 (81 pass) | PASS |
| full suite | CI `test (npm test, gated)` on #196 (P-61) | pending at post | see the objective's final report |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (cases 1-6) | `~/.local/bin/heavy --light node --test hooks/limit-heavy.test.js hooks/route-results.test.js` | 1 (6 fail, 46 pass) | FAIL (correct) |
| GREEN (cases 1-6) | same plus pre-bash-equivalence and hook-inventory | 0 (128 pass) | PASS (correct) |
| RED (cases 7-9) | `--test-name-pattern="^100-05 (7\|8\|9)\."` on a /private/tmp copy of the base commit's bin tree with this test file and fixtures | 1 (3 fail) | FAIL (correct) |
| GREEN (cases 7-11) | `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/heavy-shim.test.cjs` | 0 | PASS (correct) |

RED failures against the base bin tree: case 7 `ENOENT ... heavy-slots/slot1/meta.json` (the job ran light); cases 8
and 9 `actual: 0, expected: 75` (the job started behind B on a busy machine).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (RES-52 cases 1 and 7; RES-54 cases 2-5; RES-55 cases 8-10, the shim and hooks.json unchanged, CLAUDE.md 19997; RES-56 cases 6 and 11)
- Gate failures: None

## TDD Exceptions

- Task 3 (`<!-- TDD-EXCEPTION: documentation only -->` in the TRD): docs, CHANGELOG and CLAUDE.md only.

## Files Created/Modified

- `plugins/aoforge/hooks/limit-heavy.js`: `recordLimits`, `movedText`, `earlyWarning`, the lane text, `opts.now`, the header paragraph.
- `plugins/aoforge/hooks/route-results.js`: `readSessionId`, `collectEarlyWarning`, one more part, the header.
- `plugins/aoforge/hooks/limit-heavy.test.js`: cases 1, 2, 4, 6 (spawned route-results runs in an empty cwd under the temp home with HOOK_ENV).
- `plugins/aoforge/hooks/route-results.test.js`: cases 3 and 5.
- `plugins/aoforge/aoforge/bin/heavy-shim.test.cjs`: cases 7-11.
- `docs/RESOURCES.md`, `docs/HOOKS-REFERENCE.md`, `docs/AOF-TOOLS-REFERENCE.md`, `docs/USER-GUIDE.md`, `site/content/docs/guides/machine-resources.md`, `CHANGELOG.md`, `CLAUDE.md`.

## Decisions Made

- The moved-lane text is built only when a routed job is light, so a heavy-only command reads no record and its note stays byte-identical.
- Every spawned route-results in the tests runs in an empty directory under the temp home, so it never consumes this project's own `.aoforge` notices or handoff results.

## Deviations from Plan

1. **[Rule 3 - Blocking] RED source and the `main` diff check used the base commit.** The worktree's local `main`
   ref is stale (6c0e9b5e, objective 34, before `plugins/aoforge/aoforge/bin` existed), so `git archive main ...`
   failed with "pathspec did not match". The RED copy was taken from 87715734 (`aocyberai/main`, the objective's base),
   and the shim check ran as `git diff --quiet 87715734 -- plugins/aoforge/aoforge/bin/heavy` (exit 0). The RED copy
   was removed afterwards.
2. **Name pattern.** The case names carry the `100-05 ` prefix used across this objective, so the RED pattern was
   `^100-05 (7|8|9)\.` in place of `^(7|8|9)\.`.
3. **One RED commit for cases 1-6.** The six hook cases went in one RED commit (each confirmed failing) before the two
   hook changes, rather than six separate RED/GREEN rounds.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

TRD 100-06 (hung helpers) can start; it does not depend on the hook changes.

## Self-Check: PASSED

- FOUND: plugins/aoforge/hooks/limit-heavy.js, plugins/aoforge/hooks/route-results.js, plugins/aoforge/aoforge/bin/heavy-shim.test.cjs, docs/RESOURCES.md
- FOUND commits: 2f582052, b29f5822, c9d39a16, 0dbbc934
