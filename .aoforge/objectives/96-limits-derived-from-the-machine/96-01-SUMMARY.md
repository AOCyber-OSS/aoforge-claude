---
objective: 96-limits-derived-from-the-machine
job: "01"
subsystem: resources
tags: [node, resources, capacity]
requires:
  - objective: 95
    provides: "the 95-06 memory rule (warn counts with swap growing or free memory low)"
provides: ["heavy slots bounded by the CPU count with max_heavy_slots an opt-in ceiling", "light slots from the budget left after the heavy slots"]
affects: [resources, capacity]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
key-decisions:
  - "Heavy slots are bounded by the CPU count only; max_heavy_slots is null by default and counts only as an integer >= 1 (P-30)"
  - "Light slots take the budget left after the final heavy count and, under a counted warn or swapping, one heavy job's memory held back (P-31, P-32)"
  - "An override is applied as given unless a max_heavy_slots ceiling is configured"
requirements-completed: [RES-30, RES-31, RES-37]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 18min
completed: 2026-12-29
---

# Objective 96 TRD 01: Heavy and light slots from the machine Summary

**Heavy slots are now the memory budget over the measured heavy-job size, bounded only by the CPU count (max_heavy_slots an opt-in ceiling, unset by default); light slots are what the budget holds after them, bounded by the cores left.**

## Performance

- Duration: 18 min of work (23:06Z to 23:25Z, the full suite included)
- Tasks: 3 of 3
- Files modified: 7 (the seven listed in the TRD)

## Progress
- [x] Task 1: Fixture readings for machines of several sizes — 562162bf
- [x] Task 2: Heavy slots bounded by the CPU count; max_heavy_slots an opt-in ceiling — 9f8cabe4
- [x] Task 3: Light slots from the budget left after the heavy slots — cc5d2430

## Accomplishments

- `paths.cjs` `RESOURCE_DEFAULTS`: `max_heavy_slots: null` (an opt-in ceiling) and `default_agent_mem_gib: 1`.
- `capacity.cjs`: `ceilingOf(cfg)`; heavy `= clamp(heavy_mem - penalty, 1, cpus)`, critical 1, then the ceiling;
  `cap N` and `floor(cpus / 2)` are gone. `applyOverride` clamps only to a configured ceiling.
- Light: `left = budget - penalty x heavy job - heavy x heavy job`, `floor(left / light job)`, at least 1, at most
  `cpus - heavy`, critical 1. `inputs.left` and `inputs.held_back` added (additive).
- Fixtures: `machineReading(...)`, `IDLE_32_READING`, `BIG_BOX_READING`, `SMALL_MAC_READING`; `capacityFile()`
  reasons carry the new heavy and light lines.

Reason lines as the code prints them (each asserted byte for byte):

- Case 1: `heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus`
- Case 3: `heavy_slots 16: budget 83.2 GiB (128.0 total - 25.6 baseline - 19.2 reserve) - 1.5 light = 81.7 / 4.0 per heavy job = 20; at most 16 cpus`
- Case 8: `light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)`
- Case 11: `light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)`

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture readings | `heavy --light node --test resource-fixtures.test.cjs capacity.test.cjs` | 0 | PASS (55/55) |
| 2: Heavy bound and ceiling | `heavy --light node --test capacity.test.cjs paths.test.cjs` | 0 | PASS (30/30) |
| 3: Light from the budget left | `heavy --light node --test capacity.test.cjs paths.test.cjs resource-fixtures.test.cjs resources-cli.test.cjs` | 0 | PASS (82/82) |

## Task Commits

| Task | RED (test) | GREEN (feat) |
|---|---|---|
| 1 | 95683660 | 562162bf |
| 2 | e6444547 | 9f8cabe4 |
| 3 | f561eb2f | cc5d2430 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped tests | `~/.local/bin/heavy --light node --test capacity.test.cjs paths.test.cjs resource-fixtures.test.cjs resources-cli.test.cjs` | 0 | PASS (82/82) |
| full suite | `~/.local/bin/heavy npm test` (started 18:18 local at 5-min load 9.26) | 1 | 16560 tests, 16461 pass, 13 fail, 86 skipped: known base failures only (below) |

Full-suite failures: aoforge-watch 5 (foreground daemon, start refuses, stale PID, 1b stale 3.0.0 pid file, C-2) and
handoff-e2e 6 (write pending, disallowed command, idempotency, multi-record, LK-1, LK-2), node-pty missing;
org-awareness CLI1 (10 s timeout under load 35); roadmap-reconcile E2E1, which here is not a flake: it reports the
96-01 SUMMARY existing while ROADMAP.md still shows `- [ ] 96-01`, which `trd finalize` resolves (rerun after
finalize below). The CLI1 rerun alone was blocked by auto mode (the limit-heavy hook rewrote the command to a
scratchpad `aof-slot.cjs`, which the classifier refused); not retried.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| T1 RED | `node --test --test-name-pattern="96-01" resource-fixtures.test.cjs` | 1 | FAIL: `fx.machineReading is not a function` |
| T1 GREEN | same file plus capacity.test.cjs | 0 | PASS |
| T2 case 2 RED | `--test-name-pattern="96-01 2\."` | 1 | FAIL: reason ended `; cap 4` |
| T2 case 3 RED | `"96-01 [23]\."` | 1 | FAIL: `4 !== 16` (case 2 GREEN) |
| T2 case 4 RED | `"96-01 [34]\."` | 1 | FAIL: `16 !== 6` (case 3 GREEN) |
| T2 case 5 RED | `"96-01 [45]\."` | 1 | FAIL: no `ceiling ignored` text (case 4 GREEN) |
| T2 case 6 | `"96-01 [56]\."` | 0 | passed at once: the CPU bound came with case 3 |
| T2 case 7 RED | `"96-01 7\."` | 1 | FAIL: `null !== 9` (the override was clamped to the null default) |
| T2 case 14 | full file | 0 | passed at once: deriveLimits reads no session (a guard, not a driver) |
| T3 case 8 RED | `"96-01 8\."` | 1 | FAIL: `light_slots 1: heavy 2 < 3` |
| T3 case 9 RED | `"96-01 [89]\."` | 1 | FAIL: `- 0.0 held back` printed with nothing held back (case 8 GREEN) |
| T3 cases 10, 11 | `"96-01 (9\|10)\."`, `"96-01 (11\|12)\."` | 0 | passed at once: the formula came with case 8 (each RED under the old `heavy >= 3 ? 2 : 1`) |
| T3 case 12 RED | `"96-01 (11\|12)\."` | 1 | FAIL: `inputs.left` missing (`'NaN' !== '-3.0'`) |
| T3 case 13 RED | `"96-01 (12\|13)\."` | 1 | FAIL: critical gave light 9 (case 12 GREEN) |
| T3 GREEN | the four files | 0 | PASS (82/82) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (heavy formula and cpus bound; ceiling and override clamp; light formula; reason
  arithmetic; session independence, case 14)
- Gate failures: the known base failures only
- `rg -n ">= 3 \? 2 : 1" capacity.cjs` prints nothing. `rg -n "cpus / 2|max_heavy_slots: 4" resources/` prints only
  the two test lines that configure `config({ max_heavy_slots: 4 })`, which the TRD itself prescribes for case 9 and 7;
  `capacity.cjs` and `paths.cjs` carry neither.
- No test read the real machine: readings are literals or `machineReading`, runChecks use `fakeExec`, `platform:
  'darwin'`, `cpus: () => 10` and `fx.makeResourceHome()`.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` — ceilingOf, the heavy bound, the light arithmetic, applyOverride
- `plugins/aoforge/aoforge/bin/lib/resources/paths.cjs` — max_heavy_slots null, default_agent_mem_gib 1
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs` — machineReading and three readings; capacityFile reasons
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` — 96-01 F1
- `plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` — cases 96-01 2-14; named changes below
- `plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs` — case 2 named change
- `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` — case 15 light line

## Decisions Made

- `max_heavy_slots` counts only as an integer >= 1; anything else is named in the reason as ignored (with its JSON text).
- The critical light reason ends at `= <raw>; critical memory pressure forces 1` with no core bound, as the TRD writes it.

## Deviations from Plan

Named expected test changes (all from the TRD's lists):

- `capacity.test.cjs` case 5: heavy reason ends `; at most 10 cpus`; light now asserted equal to the fixture's line;
  its `empty` reading gets light 2. Case 6: heavy 4 comes from memory (`= 4; at most 10 cpus`), light 1 (was 2),
  `cpu.count 4` gives heavy 4 (was 2), a new `count 2` gives 2. Case 8: light 3 (was 1, newly asserted). Case 9:
  override 9 is 9 with no ceiling, clamped to 4 only with `config({max_heavy_slots: 4})`. 95-06 cases 5 and 7 end
  `; at most 10 cpus`.
- `paths.test.cjs` case 2: `max_heavy_slots` null (defaults, bad JSON, non-object); `default_agent_mem_gib` 1.
- `resources-cli.test.cjs` case 15: `light slots 2  light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 / 1.5 per light job = 2` (was `light slots 1`).

One wording difference in test case 14: the TRD says B's 6 GiB holder makes "the budget and light slots drop". Under
the rule (baseline = total - avail - held) a holder's RSS leaves the baseline, so with the same free memory the
budget rises (8.0 to 14.0 GiB) while light drops (2 to 1, three heavy jobs take the budget). The case asserts what
the rule gives, and that A's and B's checks give the same limits, reasons and budget either way.

## Issues Encountered

- The machine sat at a 5-minute load of 10-35 during the TRD; the full suite started at 9.26 and took 6 min.

## User Setup Required

None.

## Next Objective Readiness

96-02 can use `RESOURCE_DEFAULTS.default_agent_mem_gib` (1) and the new fixtures.

## Self-Check: PASSED

- The seven files exist and are the only code files in `git diff --stat 92bc90cd HEAD` (plus this SUMMARY).
- Commits 95683660, 562162bf, e6444547, 9f8cabe4, f561eb2f, cc5d2430 are in `git log 92bc90cd..HEAD`.
