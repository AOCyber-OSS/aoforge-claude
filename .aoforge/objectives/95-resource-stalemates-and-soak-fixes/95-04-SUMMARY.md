---
objective: 95-resource-stalemates-and-soak-fixes
job: "04"
subsystem: resources
tags: [node, limiter, posix-sh]
requires:
  - objective: 95-03
    provides: "waiters re-read limits and holders each poll"
provides:
  - "freeSlots counts every live holder of a kind, whatever its slot number"
  - "claimSlot runs under a per-kind claim lock <stateDir>/claim-<kind>.lock (5 s stale takeover)"
  - "bin/heavy: POSIX sh shim (marker `# aoforge-heavy-shim v1`) that runs heavy, heavy --light and heavy --status through aof-slot, with the old script's rules as fallback"
  - "aof-slot.cjs --status: the old script's status lines"
  - "Fixtures: REPO_SLOT_RUNNER, REPO_HEAVY_SHIM, shimRun, shimTools, shimEnv, shimScenario, freshCapacity"
affects: [95-05, 95-09]
tech-stack:
  added: []
  patterns:
    - "A claim lock in the state dir serializes plugin claimers; the slot dirs stay the old script's format"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/heavy
    - plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/aoforge/bin/aof-slot.cjs
    - plugins/aoforge/aoforge/bin/aof-slot.test.cjs
key-decisions:
  - "An empty owner older than the 60 s grace is free in freeSlots too, matching the rule claimSlot reclaims by; otherwise the new free-place check would refuse a slot claimSlot could take over"
  - "The stale claim lock is re-checked (same mtime) just before it is removed, like the slot reclaim"
  - "The shim's fallback keeps HEAVY_SLOTS; with the runner reachable HEAVY_SLOTS changes nothing"
requirements-completed: [RES-23, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 23min
completed: 2026-12-29
---

# Objective 95 TRD 04: One count for old and new callers, and a repo-owned heavy Summary

**Every live holder now counts against its kind's limit, plugin claims are serialized by a claim lock, and the repo ships a `heavy` shim that sends old-CLI callers through the same queue (installed by 95-05).**

## Performance

- Started: 2026-12-29T18:32Z
- Completed: 2026-12-29T18:55Z
- Duration: 23min
- Tasks: 3/3
- Files modified: 11

## Progress
- [x] Task 1: Fixture builders for shim runs — 4794a0b4
- [x] Task 2: Every live holder counts — d7582be3
- [x] Task 3: The heavy shim and aof-slot --status — b2144fd2

## Accomplishments

- `freeSlots`: `held` = every live holder of the kind; `free = max(0, count - held.length)`. With limit 1 and an old-script job in slot2, a plugin job waits (`slots: 2/1 held by slot1 session aaaaaaaa go test 3m, slot2 old script npm test 9m`).
- `claimSlot`: takes `<stateDir>/claim-<kind>.lock` (mkdir; a lock older than 5 s is stale and taken over; a fresh one means null, try again next poll), checks `freeSlots`, then tries `slot1..slot<count>` as before, and releases the lock in `finally`. The mkdir range is unchanged.
- `resources slots` header counts every live holder (`Heavy slots: 2 of 1 held`); above-limit rows stay under "Over the limit".
- `bin/heavy` (mode 100755, `sh -n` clean, no bashisms): `heavy <cmd>`, `heavy --light <cmd>`, `heavy --status`, `HEAVY_WAIT=<s>` go through `node "$R"` (R = `AOFORGE_SLOT_RUNNER`, default `~/.claude/aoforge/bin/aof-slot.cjs`). Without node or the runner file it runs the old script's rules in POSIX sh on the same dirs: `HEAVY_SLOTS`/`HEAVY_LIGHT_SLOTS`, `mkdir -p` for both kinds, the same owner line, dead-owner reclaim with `kill -0`, `sleep 15` rounds, EXIT/INT/TERM traps (`exit 130`/`143`).
- `aof-slot.cjs --status` prints `<kind> slot<N>: <owner line>` for every slot dir, heavy then light, in slot-number order.

`heavy --status` (case 8/13):
```
heavy slot1: pid 4242 08:55 /tmp/wt :: go test ./...
light slot1: 
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Shim-run fixtures | `heavy --light node --test resource-fixtures.test.cjs` | 0 (29/29) | PASS |
| 2: Every live holder counts | `heavy --light node --test slots.test.cjs slots-view.test.cjs runner.test.cjs` | 0 (60/60) | PASS |
| 3: Shim and --status | `heavy --light node --test heavy-shim.test.cjs aof-slot.test.cjs` (9/9 and 4/4); `sh -n bin/heavy` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 1dcf7348 | test (RED F1-F2) |
| 1 | 4794a0b4 | feat (GREEN) |
| 2 | 4f5b0ee4 | test (cases 1-7) |
| 2 | d7582be3 | feat (GREEN) |
| 3 | 3e1a87ec | test (cases 8-17) |
| 3 | b2144fd2 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test heavy-shim.test.cjs aof-slot.test.cjs slots.test.cjs slots-view.test.cjs runner.test.cjs resource-fixtures.test.cjs` | 0 (102 tests, 102 pass) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16443 tests, 16344 pass, 13 fail) | PASS (known base failures plus one timing flake) |
| flake rerun | `~/.local/bin/heavy --light node --test org-awareness-cli.test.cjs aoforge-watch.test.cjs` | 1 (40 tests, 30 pass, 6 fail: aoforge-watch only) | CLI1 PASS alone |

Full-suite failures (13):
- Known base: aoforge-watch.test.cjs (5 this run; 6 with the file run alone; every one is a daemon start that never writes its pid file, "PID file should be created", without node-pty; aoforge-watch has no link to the resources code), handoff-e2e.test.cjs (6, node-pty), roadmap-reconcile.test.cjs E2E1 (TRD in progress).
- Timing flake: org-awareness-cli.test.cjs CLI1 (10 s timeout under load). Run 1: failed in the full suite. Run 2 (alone): passed in 5.6 s.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F2 | resource-fixtures.test.cjs `^95-04` (no exports) | 1 | FAIL (correct) |
| GREEN F1-F2 | resource-fixtures.test.cjs | 0 (29/29) | PASS (correct) |
| RED case 1 | slots.test.cjs `^95-04` (slot3 ignored) | 1 | FAIL (correct) |
| RED case 2 | slots.test.cjs (claimSlot took slot1 past an above-limit holder) | 1 | FAIL (correct) |
| RED case 4 | slots.test.cjs (a claim went through a fresh lock) | 1 | FAIL (correct) |
| RED case 5 | slots.test.cjs `^95-04 5` with dead holders counted (mutation, restored) | 1 | FAIL (correct) |
| RED case 6 | slots-view.test.cjs (header said 1 of 1) | 1 | FAIL (correct) |
| RED case 7 | runner.test.cjs `^95-04 7` with the old slot-number filter put back (mutation, restored) | 1 | FAIL (correct) |
| GREEN cases 1-7 | slots, slots-view, runner tests | 0 (60/60) | PASS (correct) |
| RED case 8 | aof-slot.test.cjs `^95-04` (`--status` was a usage error) | 1 | FAIL (correct) |
| RED cases 9-17 | heavy-shim.test.cjs before bin/heavy existed | 1 (9/9 fail) | FAIL (correct) |
| GREEN cases 8-17 | heavy-shim.test.cjs, aof-slot.test.cjs | 0 (9/9, 4/4) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (every live holder counts; claims serialized by the claim lock; the shim runs heavy, --light and --status through aof-slot; the fallback without node or the runner still claims, runs and frees a slot)
- `git ls-files -s plugins/aoforge/aoforge/bin/heavy`: mode 100755
- Live `~/.local/bin/heavy` sha256 at the start and the end: 51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb (unchanged; read only)
- `ls ~/.cache/heavy-slots`: slot1 and slot2, both other sessions' jobs (an aodex test run and an aodex build script); no slot from a test
- `rg MUTATION` over resources: empty
- Gate failures: none beyond the known base failures and the CLI1 timing flake

## TDD Exceptions

None.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/heavy` (new): the shim
- `plugins/aoforge/aoforge/bin/heavy-shim.test.cjs` (new): cases 9-17
- `plugins/aoforge/aoforge/bin/aof-slot.cjs`: `--status`
- `plugins/aoforge/aoforge/bin/aof-slot.test.cjs`: case 8
- `plugins/aoforge/aoforge/bin/lib/resources/slots.cjs`: one count, claim lock, stale empty owners free
- `plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs`: header counts every live holder
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`: shim-run fixtures
- Tests: resource-fixtures (F1-F2), slots (1-5), slots-view (6), runner (7)

## Decisions Made

- The claim lock lives in the resources state dir, never in `~/.cache/heavy-slots` (the old script and `--status` read that dir).
- `--status` with no slot dirs prints nothing and exits 0, as the old script did.
- The shim's fallback lists `--status` slots with `ls | sed | sort -n`, so slot10 follows slot2.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] An empty owner past its grace blocked claims and waiters**
- **Found during:** Task 2 (the existing slots case 3 failed once claimSlot checked freeSlots)
- **Issue:** `freeSlots` counted an empty owner as held at any age, while `claimSlot` reclaims it after 60 s. With the new free-place check, a claim refused a slot it could take over. Waiters had the same gap before 95-04: they only call claimSlot when `free > 0`.
- **Fix:** `freeSlots` treats an empty owner older than the grace as free (the `reclaimable` rule).
- **Files modified:** slots.cjs
- **Commit:** d7582be3

### Expected changes to existing cases (RES-23, each with a one-line comment)

- slots.test.cjs case 5: a live slot3 above count 2 now counts (free 0, held [2, 3]; was free 1, held [2]).
- slots-view.test.cjs case 4: the header reads `Heavy slots: 2 of 2 held` (was `1 of 2`).
- runner.test.cjs 95-03 case 3: after the limit drops back to 1 the line reads `slots: 2/1 held by slot1 ..., slot2 ...` (was `1/1`).

### Additions and differences

- Case 3 passes on the old code: an old script in slot1 already sent the claim to slot2 (the 93 case 2 covers the same shape). Kept as a guard; no RED.
- Cases 5 and 7 were written after the change they test; their RED comes from mutations (restored, never committed).
- Case 4's first draft claimed as pid 4242, which is dead on this machine, so the second claimer reclaimed it; the case now claims as this live process.
- `shimTools` and `shimEnv` were added beside `shimRun` so cases 14, 16 and 17 can spawn the shim without waiting, under the same environment rule.
- Case 11 checks for a `[aoforge] gave up` line, not the first line: the waiter prints its waiting line before it gives up.
- Case 17 (SIGTERM) runs the runner path; the runner forwards the signal to its child. In the fallback the POSIX sh traps run only after the foreground command ends, as in the old script.
- The shim accepts `HEAVY_WAIT` as the TRD's action text gives it; aof-slot rejects a non-numeric value with its usage line (exit 2).

## Issues Encountered

- The light lane waits ran 8 s to 58 s per scoped run.

## User Setup Required

None. The shim is in the repo only; installing it over `~/.local/bin/heavy` is 95-05's `install-heavy --apply`, which Mark runs.

## Next Objective Readiness

95-05 can install `bin/heavy` as it is: the marker on line 2 is `# aoforge-heavy-shim v1`.

## Self-Check: PASSED

- bin/heavy and heavy-shim.test.cjs exist; all 9 modified files exist; commits 1dcf7348 4794a0b4 4f5b0ee4 d7582be3 3e1a87ec b2144fd2 found.
- Scoped gate 102/102; full suite only known base failures plus the CLI1 flake (passes alone); live heavy sha256 unchanged.
