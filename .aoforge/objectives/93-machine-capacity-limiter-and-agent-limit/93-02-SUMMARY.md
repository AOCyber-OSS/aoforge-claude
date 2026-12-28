---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "02"
subsystem: resources
tags: [node, probe, tdd, sysctl, docker]
requires:
  - objective: 93-01
    provides: "fakeExec, text builders and the schema-1 reading"
provides:
  - "paths.cjs: resourcePaths({home, env}), RESOURCE_DEFAULTS, resourceConfig({home, fs})"
  - "slot-dirs.cjs: isAlive, parseOwnerLine, listHolders, listWaiters (read-only)"
  - "probe.cjs: readMemory, readLight, readFull, treeRss, dockerDiskEstimate, realExec"
affects: [93-04, 93-05, 93-06, 93-08, 93-09]
tech-stack:
  added: []
  patterns: ["every reading injects exec/fs/platform/home/now; failures become errors[] entries, never throws"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  modified: []
key-decisions:
  - "The docker system df argv lives inside readFull only, so the light reading cannot reach it"
  - "A worktree is a depth-1/2 directory with a .git FILE; a directory with a .git directory (main checkout) is neither measured nor descended"
requirements-completed: [RES-01, RES-02]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 8min
completed: 2026-12-28
---

# Objective 93 TRD 02: Probe readings Summary

**The light reading (one sysctl, one docker ps, one ps only when a slot is held), the daily full reading (docker system df + du of worktrees), the one-call memory reading, a Docker free-disk estimate from the sparse image, and a read-only slot-dir reader that matches ~/.local/bin/heavy's owner line.**

## Performance

- Duration: 8 min (worked while 93-01's full suite ran; 2026-12-28T18:27Z to 18:35Z)
- Tasks: 3 of 3
- Files: 6 created

## Progress
- [x] Task 1: paths.cjs and slot-dirs.cjs — ea769af9
- [x] Task 2: readMemory, treeRss and the Docker disk estimate — 88cc34cc
- [x] Task 3: readLight and readFull — 88cc34cc

## Accomplishments

- `resourcePaths` builds every state path from an injected home (`AOFORGE_RESOURCES_DIR` moves the state dir only); slot dirs stay at `<home>/.cache/heavy-slots` and `heavy-light-slots`.
- `RESOURCE_DEFAULTS` (deep-frozen) holds the 93-CONTEXT keys plus `docker_disk_image: null`; `resourceConfig` merges global-config's `resources` object, keeps unknown keys, and returns defaults plus `warning` on bad JSON or a non-object.
- `listHolders` reads `slotN/owner` (empty owner = held and alive) and an optional `meta.json` (malformed = old-script slot), sorted by the slot number; `listWaiters` sorts by `since` and marks dead waiters. Neither deletes anything.
- `readMemory`: darwin = one `sysctl` with `SYSCTL_ARGV` (2 s timeout); linux = `/proc/meminfo`, `loadavg`, PSI `some avg60` (>= 40 critical, >= 10 warn), else available % (< 10 critical, < 20 warn).
- `dockerDiskEstimate`: darwin `min(size - blocks*512, statfs(image dir) bavail*bsize)`, source `docker-desktop-image`; linux statfs of the Docker root, source `statfs`.
- `readLight`: memory, `docker ps` (3 s; ENOENT or failure = `available: false` and one error), Docker VM memory from `settings-store.json`, disk estimate, holders with tree RSS (one `ps -axo pid=,ppid=,rss=` only when a live holder exists), live waiter counts.
- `readFull`: adds `docker system df` (60 s) and `du -sk` (5 min, batches of 200) of worktrees under `worktree_roots` or `<home>/Source/.df-worktrees`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `heavy --light node --test resources/paths.test.cjs resources/slot-dirs.test.cjs` | 0 | PASS (6/6) |
| 2 | `heavy --light node --test resources/probe.test.cjs` | 0 | PASS (cases 7-12) |
| 3 | same | 0 | PASS (13/13, cases 7-19) |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | 7b4c1111 test | ea769af9 feat |
| 2 + 3 | 8b43492b test | 88cc34cc feat |
| guard fix | | 37b8a530 fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `heavy --light node --test paths/slot-dirs/probe tests` | 0 | PASS (19/19) |
| test (full) | `~/.local/bin/heavy npm test` | 1 | 16096 tests, 15999 pass, 11 fail, 86 skipped. 10 are the known base files (aoforge-watch 4, handoff-e2e 6). 1 was mine: gh-project.test.cjs X2 "no lib/ module outside tests reads __fixtures__" caught probe.cjs's header comment naming the fixtures dir; fixed in 37b8a530 and the guard re-run passes |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | paths + slot-dirs tests against empty modules | 1 | FAIL 6/6 (`resourcePaths is not a function`, ...) |
| GREEN (Task 1) | same | 0 | PASS 6/6 |
| RED (Tasks 2-3) | probe tests against an empty module | 1 | FAIL 13/13 |
| GREEN (Tasks 2-3) | same | 0 | PASS 13/13 |

## Post-TRD Verification

- Auto-fix cycles used: 1 (the X2 guard)
- Must-haves verified: 5/5 (light reading's exec log has at most 3 calls and no `system df`/`du`/`vm_stat`; one sysctl per memory reading; disk estimate without Docker; full reading adds df and du; holders read as the old script writes them)
- `rg "os\.homedir\(|process\.env"` over paths/probe/slot-dirs: only a comment line
- Gate failures: none left

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/{paths,slot-dirs,probe}.cjs` and their `.test.cjs` files (created)

## Decisions Made

- `listWaiters` entries carry their `file` path so 93-05 can prune its own entry without rebuilding the path.
- A full reading skips `docker system df` without a second error when `docker ps` already said Docker is unavailable.

## Deviations from Plan

- [Rule 1 - Bug] probe.cjs's header named the fixtures directory, which the existing gh-project X2 guard forbids in lib/ modules; reworded (37b8a530).
- Tasks 2 and 3 share one GREEN commit (88cc34cc): the module was written in one pass after both tasks' cases were seen failing.

## Issues Encountered

None beyond the guard.

## User Setup Required

None.

## Next Objective Readiness

93-04 (capacity) can consume `readLight`/`readFull`; 93-05 can use `listHolders`, `listWaiters` and `readMemory`.

## Self-Check: PASSED

- FOUND: the six files
- FOUND: 7b4c1111, ea769af9, 8b43492b, 88cc34cc, 37b8a530
