---
objective: 95-resource-stalemates-and-soak-fixes
job: "06"
subsystem: resources
tags: [node, limiter, capacity, macos, linux]
requires:
  - objective: 93
    provides: "capacity check, readLight, deriveLimits"
provides:
  - "readLight carries swap.swapouts_bytes / swapins_bytes (vm_stat once on macOS, /proc/vmstat on Linux); readMemory unchanged"
  - "runCheck's window reading: the newest capacity history line 10 min to 3 h old"
  - "deriveLimits: a pressure warn counts only with swap growing at swap_growth_gib_per_hour or free memory under pressure_free_pct; inputs swap_rate, window_minutes, warn_counted"
  - "Fixtures vmStatText, procFiles().vmstat, STICKY_SWAP_READING, STICKY_STATS"
affects: [95-09]
tech-stack:
  added: []
  patterns:
    - "A rate over a minimum window (10 min) so a lazy refresh never divides by a tiny interval"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
key-decisions:
  - "Without a swap-out counter (93 readings, or a reboot) the rate uses the used-bytes growth and the reason keeps 93's words (swap grew X GiB in Nm (R GiB/h)), so 93's case 7 passes unchanged"
  - "Unknown pressure (null) still makes the machine busy, as in 93; only a warn needs corroboration now"
  - "The rate needs the window reading in deriveLimits too: a previous under 10 min old gives swap_growth but no rate"
requirements-completed: [RES-24, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 19min
completed: 2026-12-29
---

# Objective 95 TRD 06: The memory rule Summary

**A macOS pressure `warn` now costs a heavy slot only when swap is actually being written out (vm_stat's Swapouts over a 10 min to 3 h window) or free memory is under 25 %. The 12-29 sticky-swap reading gets heavy 2 instead of 1, and its reason line says why the warn was ignored.**

## Performance

- Started: 2026-12-29T19:12Z
- Completed: 2026-12-29T19:31Z
- Duration: 19min
- Tasks: 3/3
- Files modified: 9

## Progress
- [x] Task 1: Fixture builders for vm_stat, /proc/vmstat and the 12-29 readings — 85c6f00e
- [x] Task 2: Swap counters in the light reading — 51e28393
- [x] Task 3: The window and the rule — 6208d5b4

## Accomplishments

- `probe.cjs`: `VM_STAT_ARGV = []` and `parseVmStat(text)`. On darwin, readLight (and so readFull) runs `vm_stat` once (2 s timeout) and sets `swap.swapouts_bytes` and `swapins_bytes`. On linux it reads them from `<procRoot>/vmstat` (`pswpout`/`pswpin` × `pageSize`, default 4096). A failure gives null counters and one `{source: 'vm_stat'|'vmstat'}` error. `readMemory` still makes one `sysctl` call.
- `capacity.cjs`: `WINDOW_MIN_MS = 10 * 60000`. `runCheck` passes the newest history line 10 min to 3 h old. `swapWindow` computes the rate from swapped-out bytes per hour, falling back to used-bytes growth (never below 0). Then:
  - `warn_counts = warn && (swapping || free < pressure_free_pct)`;
  - `penalty = warn_counts || swapping`;
  - critical still forces 1;
  - busy = critical, unknown pressure, a counted warn, swapping, or high load;
  - idle needs no swap growth.
- New `inputs`: `swap_rate`, `window_minutes`, `warn_counted`. `swap_growth` stays the used-bytes delta.
- `paths.cjs`: `pressure_free_pct: 25`, `swap_growth_gib_per_hour: 1`.

### The 12-29 14:47 reading, before and after

Before (93's rule, as recorded in capacity.json):
```
heavy_slots 1: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; -1 memory pressure warn; cap 4
```
After (this TRD, from `STICKY_SWAP_READING` and `STICKY_STATS`, no window reading, which matches the real history: the previous line was 18 h older):
```
heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); cap 4
light_slots 1: heavy 2 < 3
agents_per_session 2: state normal (2 waiting)
```
With a window reading 62 minutes old and the same Swapouts, the note reads `memory pressure warn ignored (swap not growing: 0.0 GiB/h over 62m; 43% free)`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `heavy --light node --test resource-fixtures.test.cjs` | 0 (34/34) | PASS |
| 2: Swap counters | `heavy --light node --test probe.test.cjs` (with capacity, resources-cli, refresh, schedule, runner, agents: 92/92) | 0 | PASS |
| 3: The window and the rule | `heavy --light node --test capacity.test.cjs paths.test.cjs resources-cli.test.cjs` | 0 (34/34) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | e9e4a7b9 | test (RED F1-F3) |
| 1 | 85c6f00e | feat (GREEN) |
| 2 | 90c04645 | test (RED cases 1-4) |
| 2 | 51e28393 | feat (GREEN) |
| 3 | 8d9ab977 | test (RED cases 5-16) |
| 3 | 6208d5b4 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test probe.test.cjs capacity.test.cjs paths.test.cjs resources-cli.test.cjs resource-fixtures.test.cjs` | 0 (84 tests, 84 pass) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16479 tests, 16383 pass, 10 fail) | PASS (known base failures only) |

Full-suite failures (10, all known base): aoforge-watch.test.cjs 3 (212, 244, 591; daemon start, node-pty), handoff-e2e.test.cjs 6 (node-pty), roadmap-reconcile.test.cjs E2E1 (TRD in progress). The run first waited 2m04s for a heavy slot held by two other sessions' old-script jobs.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F3 | resource-fixtures.test.cjs `^95-06` (`fx.vmStatText is not a function`) | 1 (3 fail) | FAIL (correct) |
| GREEN F1-F3 | resource-fixtures.test.cjs | 0 (34/34) | PASS (correct) |
| RED 1-4 | probe.test.cjs (no vm_stat call, no counters) | 1 (4 fail, 12 pass) | FAIL (correct) |
| GREEN 1-4 | probe.test.cjs and the six other reading tests | 0 (92/92) | PASS (correct) |
| RED 5-16 | capacity, paths, resources-cli tests | 1 (12 fail; case 10 passed: critical already forced 1) | FAIL (correct) |
| GREEN 5-16 | capacity, paths, resources-cli tests | 0 (34/34) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (counters in the light reading with readMemory still one sysctl; the 10 min to 3 h window; the warn rule with its reason lines; the 12-29 reading gives heavy 2)
- `rg -n "vm_stat" probe.cjs`: only the light-reading constants, `parseVmStat`, `readSwapCounters` and the readLight step, never readMemory
- Gate failures: none beyond the known base failures

## TDD Exceptions

None.

## Files Created/Modified

- `bin/lib/resources/probe.cjs`: VM_STAT_ARGV, parseVmStat, readSwapCounters, the readLight step, the pageSize seam
- `bin/lib/resources/capacity.cjs`: WINDOW_MIN_MS, swapWindow, the warn rule and reasons, runCheck's window choice
- `bin/lib/resources/paths.cjs`: the two config keys
- `bin/lib/__fixtures__/resource-fixtures.cjs`: vmStatText, procFiles vmstat, STICKY_SWAP_READING, STICKY_STATS, header comment for the optional counters
- Tests: resource-fixtures (F1-F3), probe (1-4, case 14 revised), capacity (5-13, 16; case 5 is 14; case 9 line 145), paths (defaults), resources-cli (case 15)

## Decisions Made

- The ignored-warn note sits in the heavy_slots reason line, between the arithmetic and the cap.
- A counted warn with both causes reads `-1 memory pressure warn with swap growing R GiB/h and N% free`.
- When the rate is above 0 but under the limit, the note reads `swap growing R GiB/h over Nm, under L GiB/h` (from counters) or `swap grew X GiB in Nm (R GiB/h), under L GiB/h` (from used bytes).

## Deviations from Plan

### 93 expectations changed (each with a RES-24 comment)

- **`capacity.test.cjs` case 5 (now "5 / 95-06 14"), named by the TRD:** the reading gets a window reading 60 minutes earlier with 2.0 GiB less swapped out. It keeps heavy 2, busy and agents 1, and the reason now ends `-1 memory pressure warn with swap growing 2.0 GiB/h; cap 4`.
- **`resources-cli.test.cjs` case 15, named by the TRD:** now expects `agents per session 2` and `state normal`, plus the ignored-warn note at 40 % free. Heavy stays 1.
- **`probe.test.cjs` case 14 (now "14 / 95-06 4"), named by the TRD:** now expects one `vm_stat`, at most 4 calls, and readMemory making one `sysctl` call. `lightScenario` gains a `vm_stat` entry (the TRD's recovery note).
- **`capacity.test.cjs` case 9, line 145 (not named in the TRD; the recovery rule applied):** the expired-override check expected derived heavy 2 from the 12-28 reading. That number relied on a warn always costing a slot. As the recovery says, I gave it the swap growth its scenario implies (the same window as case 5) and kept the assertion.

### Additions and differences

- **Case 10 (critical forces 1) passed before the change.** 93 already did this; it stays as a guard.
- **Fallback reason text:** case 12 and 93's case 7 use the used-bytes fallback. Its reason is `-1 swap grew 1.5 GiB in 60m (1.5 GiB/h)`, not `swap growing`, so 93's case 7 (`includes('-1 swap grew 1.5 GiB')`) passes unchanged, as the TRD requires.
- **Case 7 typo:** my first draft of the case expected the `heavy_slots 2` prefix where the count is 1. I fixed the case's expected string before the GREEN commit; the code did not change for it.
- **`swapins_bytes`** is also on `STICKY_SWAP_READING` (181003761 × 16384), as a probe would produce it.
- **docs/RESOURCES.md** is not changed here; 95-09 is the docs TRD.

## Issues Encountered

- `node --test <dir>` does not run a directory's files (one failing pseudo-test). I reran with the files listed.

## User Setup Required

None. The new keys go in `~/.claude/aoforge/global-config.json` under `resources` only if Mark wants other values (defaults 25 % and 1 GiB/h).

## Next Objective Readiness

95-07 (small jobs) does not depend on the memory rule.

## Self-Check: PASSED

- All 9 modified files exist; commits e9e4a7b9 85c6f00e 90c04645 51e28393 8d9ab977 6208d5b4 found.
- Scoped gate 84/84; full suite only known base failures; vm_stat only in the light reading.
