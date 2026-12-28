---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "05"
subsystem: resources
tags: [node, limiter, slots, runner, tdd]
requires:
  - objective: 93-02
    provides: "readMemory, treeRss, PS_TREE_ARGV, listHolders, listWaiters, resourcePaths"
  - objective: 93-03
    provides: "classifyArgv for the job label"
  - objective: 93-04
    provides: "readCapacity (slot counts, admit_bytes), appendHistory"
provides:
  - "slots.cjs: claimSlot, releaseSlot, freeSlots, enqueue, updateQueue, dequeue, pruneDeadWaiters, liveWaiters, queuePosition, ownerLine"
  - "runner.cjs: waitForSlot, runJob, formatHolders, waitedText"
  - "bin/aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>"
affects: [93-07, 93-08, 93-09]
tech-stack:
  added: []
  patterns: ["slot dirs shared with ~/.local/bin/heavy: mkdir lock plus the old script's owner line, meta.json beside it"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/aof-slot.cjs
    - plugins/aoforge/aoforge/bin/aof-slot.test.cjs
  modified: []
key-decisions:
  - "waited_ms is 0 when the slot was claimed on the first try; the wait is timed only once the runner has queued"
  - "An old-script holder's age is read from its local HH:MM; a holder with an empty owner line shows as `slotN starting`"
requirements-completed: [RES-04, RES-05, RES-08, RES-09]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 14min
completed: 2026-12-28
---

# Objective 93 TRD 05: Slots and the job runner Summary

**A runner that shares `~/.cache/heavy-slots` with `~/.local/bin/heavy`, admits by one memory reading less the last 60 s of admissions, waits first come first served with a reason and a deadline (exit 75 without running), forwards signals, records peak tree RSS per job, and fails open.**

## Performance

- Duration: about 14 min (13:48 to 14:01 local, 2026-12-28)
- Tasks: 3 of 3
- Files: 6 created

## Progress
- [x] Task 1: slots.cjs (claim, release, reclaim, queue) — d4aed169
- [x] Task 2: runner admission, FIFO wait and deadline — 4d47da47
- [x] Task 3: runJob, peak RSS, job record and the aof-slot.cjs entrypoint — 4d47da47

## Accomplishments

- Claim: `mkdir <dir>/slotN` (no recursive), owner line `pid <pid> HH:MM <cwd> :: <command cut to 300>`, plus `meta.json` `{schema 1, pid, session_id, agent_id, claude_pid, kind, label, started_at, admit_bytes, cwd}`. A dead owner, or an owner line empty for over 60 s, is reclaimed. Release removes the dir only when the owner pid matches.
- Queue: `queue/<kind>/<pid>.json`; position among live waiters by `since` then pid; `dequeue` never removes another live pid's entry; dead waiters are pruned.
- Wait lines (stderr, on the first wait and every 60 s):
  - `[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 session aaaaaaaa go test 12m; 0 ahead; waited 0m00s`
  - `[aoforge] waiting for a heavy slot: memory: 3.0 GiB free (after 0.0 GiB just admitted), this job needs 5.0 GiB; 0 ahead; waited 0m00s`
  - `[aoforge] got heavy slot 1 after 0m02s`
- Give up (exit 75, the job never ran): `[aoforge] gave up after 0m00s waiting for a heavy slot (slots: 2/2 held by ...). Re-run with run_in_background: true or a longer timeout; see: node ~/.claude/aoforge/bin/aof-tools.cjs resources slots`
- Job record (`history/jobs-YYYY-MM.jsonl`): `{schema, at, label, kind, peak_rss_bytes, duration_ms, waited_ms, exit, signal, session_id, agent_id, claude_pid, cwd}`.
- Exit codes: the job's own; 128 + signal; 127 not found; 75 gave up; 2 usage. A nested runner (`AOFORGE_SLOT` set) runs straight through with no claim and no record. A limiter error before the job starts prints `[aoforge] limiter error (<msg>); running without a slot` and runs it.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `heavy --light node --test resources/slots.test.cjs` | 0 | PASS 7/7 |
| 2-3 | `heavy --light node --test resources/runner.test.cjs bin/aof-slot.test.cjs` | 0 | PASS 18/18 |
| verify | `rg "shell: *true\|execSync\(\|require\(.*aof-tools" runner.cjs aof-slot.cjs` | 1 | no matches |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | 4fb0400e test | d4aed169 feat |
| 2-3 | 6cf7e082 test | 4d47da47 feat |
| fix | | 8af83535 fix (stack-neutral comment, waited_ms 0) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | slots + runner + aof-slot tests | 0 | PASS 25/25 |
| test (full) | `~/.local/bin/heavy npm test` | 1 | 16193 tests, 16095 pass, 12 fail, 86 skipped. 11 are known base failures (aoforge-watch 4, handoff-e2e 6, org-awareness-cli CLI1 timeout). 1 was mine: stack-neutrality flagged a comment in runner.cjs naming a pack-owned tool; reworded (8af83535), re-run green |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | slots.test.cjs against an empty module | 1 | FAIL 7/7 (`claimSlot is not a function`) |
| GREEN | slots.test.cjs | 0 | PASS 7/7 |
| RED | runner + aof-slot tests against an empty runner and no entrypoint | 1 | FAIL 18/18 (`waitForSlot is not a function`, `Cannot find module aof-slot.cjs`) |
| GREEN | runner + aof-slot tests | 0 | PASS 18/18 |

## Post-TRD Verification

- Auto-fix cycles used: 1
- Must-haves verified: all (old-script interop, dead-owner reclaim, admission with recent starts, FIFO, deadline 75, nested, fail open, signals)
- Isolation: test 4 (another session's live slot is never released), test 6 (another live waiter's entry is never dequeued), test 12 (a newer waiter never jumps an older one)
- No test touched the real `~/.cache/heavy-slots`: every test uses a fake HOME; the real dirs only ever held the heavy wrapper's own slots during the runs

## Files Created/Modified

- `lib/resources/slots.cjs`, `lib/resources/runner.cjs`, `bin/aof-slot.cjs` (mode 755) and their tests

## Decisions Made

- `waitForSlot` takes `selfPid` so a test can model two processes; it defaults to the runner's pid.
- The runner takes seams for spawn, signals, exec, readMemory, now, sleep and stderr, so the unit tests run with a fake clock and no real sleeps; three CLI tests spawn the real entrypoint against a fake HOME.
- `aof-slot.cjs` default wait is `resources.max_wait_minutes * 60` (3600 s); the hook (93-07) passes `--wait` explicitly.

## Deviations from Plan

- [Rule 1 - Bug] waited_ms reported 1 ms on a first-try claim in a scoped run; now 0 unless the runner queued (8af83535).
- [Rule 3 - Blocking] stack-neutrality guard flagged a comment example; reworded (8af83535).
- Cases written per task, not one test per RED/GREEN cycle; tasks 2 and 3 share one RED and one GREEN commit.
- Extra cases beyond the list: 19b (command not found, 127), 19c (gave up, 75, never ran), 20b (real-process SIGTERM).

## Issues Encountered

- A scoped run waited about 3 min for the shared light slot held by another session; no effect on results.

## User Setup Required

None.

## Next Objective Readiness

93-07's hook rewrites a heavy segment to `node ~/.claude/aoforge/bin/aof-slot.cjs --kind <k> --wait <s> -- <segment>`; 93-08's `resources slots` reads the same slot dirs and queue.

## Self-Check: PASSED

- FOUND: slots.cjs, runner.cjs, aof-slot.cjs and the three test files
- FOUND: 4fb0400e, d4aed169, 6cf7e082, 4d47da47, 8af83535
