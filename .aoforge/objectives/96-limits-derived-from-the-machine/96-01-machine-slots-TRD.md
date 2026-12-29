---
objective: 96-limits-derived-from-the-machine
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
autonomous: true
requirements: [RES-30, RES-31, RES-37]
must_haves:
  truths:
    - "With no max_heavy_slots configured, heavy slots = floor((budget - light job) / heavy job) minus the 95-06 penalty, at least 1, at most the CPU count: an idle 128 GiB 16-cpu box gets 16, not 4"
    - "A configured max_heavy_slots (an integer >= 1) is an opt-in ceiling named in the heavy reason; an override above it is clamped to it; with none configured an override is not clamped"
    - "Light slots = floor(left / light job), where left = budget - memory held back for pressure - heavy x heavy job, at most cpus - heavy, at least 1; critical pressure forces heavy 1 and light 1"
    - "Each reason line is arithmetic on the reading: heavy ends `at most <cpus> cpus` (and `ceiling <n> (max_heavy_slots)` when set); light shows budget, held back, heavy memory, left, per light job and the core bound"
    - "The limits never depend on which session runs the check; another session's running jobs lower the budget for every session alike"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "deriveLimits heavy and light from the machine; applyOverride clamps only to a configured ceiling"
    - path: plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
      provides: "RESOURCE_DEFAULTS max_heavy_slots null, default_agent_mem_gib 1"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "machineReading builder and IDLE_32_READING, BIG_BOX_READING, SMALL_MAC_READING literals"
  key_links:
    - from: "capacity.cjs deriveLimits"
      to: "reading.cpu.count"
      via: "the heavy bound and the light bound"
      pattern: "cpus - heavy|at most"
    - from: "capacity.cjs applyOverride"
      to: "config.max_heavy_slots"
      via: "clamp only when it is an integer >= 1"
      pattern: "max_heavy_slots"
---

# TRD 96-01: Heavy and light slots from the machine

<objective>
Take the two fixed numbers out of the slot rule. Heavy slots are what the memory budget holds, divided by the measured
heavy-job footprint, bounded by the CPU count; `max_heavy_slots` stops being a built-in cap (4) and becomes an opt-in
ceiling, unset by default. Light slots are what the budget holds after the heavy slots, divided by the light-job
footprint, bounded by the cores left after the heavy slots, at least 1, replacing `heavy >= 3 ? 2 : 1`.

Purpose: RES-30, RES-31 (success criteria 1 and 2), RES-37. Mark 12-29: "We shouldn't block to an arbitrary limit."
Output: the new heavy and light arithmetic and reason lines in `capacity.cjs`, the new defaults, fixture readings.
The agent rule (busy/normal/idle) is untouched here: 96-03 and 96-04 replace it.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The current slot arithmetic in `capacity.cjs` `deriveLimits` (lines ~168-208):
```js
const budget = total - baseline - reserve;
const heavyRaw = Math.floor((budget - jobMem.light) / jobMem.heavy + FLOOR_EPSILON);
...
const penalty = warnCounts || swapping ? 1 : 0;
const cap = Math.min(cfg.max_heavy_slots, Math.max(1, Math.floor(cpus / 2)));
let heavy = clamp(heavyRaw - penalty, 1, cap);
if (pressure === 'critical') heavy = 1;
...
heavyParts.push(`cap ${cap}`);
const light = heavy >= 3 ? 2 : 1;
reasons.push(`light_slots ${light}: heavy ${heavy} ${heavy >= 3 ? '>=' : '<'} 3`);
```
`applyOverride` clamps `heavy_slots` to `config.max_heavy_slots` with the reason
`override heavy_slots 9 clamped to 4 (max_heavy_slots)`. `gib(bytes)` formats one decimal; `FLOOR_EPSILON` (1e-9)
guards floors against float noise. Fixtures: `fx.reading(overrides)` deep-merges over the 2026-12-28 reading
(32 GiB, 40 % free, warn, 10 cpus); `fx.holder`, `fx.STICKY_SWAP_READING`, `fx.STICKY_STATS`, `fx.capacityFile`.
`capacity.test.cjs` derives through `derive(reading, more)` with `config()` = `resourceConfig({home:
'/nonexistent-home'})` merged with `over`.
</codebase_examples>

<anti_patterns>
- No new fixed number in place of the old ones: the only bounds are the reading's CPU count and a ceiling the user
  configured. The heavy bound is `cpus`, not `floor(cpus / 2)` (design call P-30 in OBJECTIVE.md).
- Do not compute `left` from `heavy_mem` before the penalty: under a counted warn the memory of one heavy job is held
  back (P-32), so light must not grow when heavy loses a slot.
- No generated readings: every new reading is a literal or `machineReading` with literal arguments.
- Do not touch the `agents_per_session` derivation, `state`, or `max_agents_per_session` (96-03/96-04 own them).
</anti_patterns>

<error_recovery>
- A 95-06 expectation that breaks only on the trailing `; cap 4` is an expected change: replace it with
  `; at most 10 cpus` (10 cpus in every 95-06 reading). Any other change to a 95-06 string is a defect in this TRD.
- If a test elsewhere in the suite pins `light_slots 1: heavy 2 < 3` or `cap 4`, update it as a named expected change
  and list it in the SUMMARY; never loosen it to a regex that would accept the old text.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (the rule, P-30..P-32)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (reading, holder, capacityFile, STICKY_*)
</context>

<gotchas>
- `cpus` is `(reading.cpu && reading.cpu.count) || 1`, as today. A reading with `cpu.count` 1 gives heavy 1, light 1.
- The heavy reason keeps its 95-06 shape up to the bound: `heavy_slots N: budget ... = <heavy_mem>; <penalty or warn
  text>; [at least 1 | critical memory pressure forces 1;] at most <cpus> cpus[; ceiling <n> (max_heavy_slots)]`.
  Only the old `cap N` part changes.
- `max_heavy_slots` from global-config can be anything: only an integer >= 1 counts. Anything else is ignored, and the
  heavy reason says `ceiling ignored (max_heavy_slots <JSON value> is not an integer >= 1)`.
- An override is a human's explicit choice: with no ceiling configured it is applied as given, even above the CPU
  count.
- The `memory reading unavailable; defaults` branch keeps `DEFAULT_LIMITS` here (96-05 replaces the fallback).
- Reason numbers are rounded to one decimal, so `9.3 - 2 x 3.3` may print `= 2.8`: the code formats each value with
  `gib()`, never recomputes from rounded values.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture readings for machines of several sizes</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Hand-built builders, every default a literal:
- `machineReading({totalGib, freePct, cpus, heldGib = 0, holders = [], pressure = 'normal', load = [1, 1, 2], at =
  '2026-12-28T12:00:00.000Z', swap})` -> `fx.reading(...)` with `memory.total_bytes = totalGib * GIB`,
  `available_bytes = Math.round(total * freePct / 100)`, `available_pct = freePct`, `cpu = {count: cpus, load1,
  load5, load15}`, `slots = {heavy: holders, light: [], held_rss_bytes: heldGib * GIB}`. `swap` defaults to
  `{total_bytes: 8 * GIB, used_bytes: 2 * GIB}`.
- Frozen literals: `IDLE_32_READING` (32 GiB, 70 %, 10 cpus, normal, load15 2), `BIG_BOX_READING` (128 GiB, 80 %,
  16 cpus, normal, load15 4), `SMALL_MAC_READING` (16 GiB, 60 %, 8 cpus, normal, load15 2).
- `capacityFile()` default reasons: replace the heavy line's `; -1 memory pressure warn; cap 4` with
  `; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus`, and the light line with
  `light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)`.
  Leave the agents line and every limit value as they are.
Add one case to `resource-fixtures.test.cjs`: `machineReading` gives the byte values above, and the three literals
are frozen.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0 (the fixture case new, capacity unchanged so far)</verify>
  <done>The builder and the three readings exist; the new fixture case passed RED (missing export) then GREEN.</done>
  <recovery>If the capacityFile reason change breaks a test outside this TRD, revert that line and list the test for Task 3's named changes.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Heavy slots bounded by the CPU count; max_heavy_slots an opt-in ceiling</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Test list cases 1-7 and 14, one at a time (RED, then GREEN).
- `paths.cjs` `RESOURCE_DEFAULTS`: `max_heavy_slots: null` (with a comment: an opt-in ceiling, TRD 96-01) and
  `default_agent_mem_gib: 1` (the stated per-agent default 96-02 and 96-04 use). `max_agents_per_session` stays 3.
- `capacity.cjs`: a `ceilingOf(cfg)` -> `{value: n}` for an integer >= 1, `{ignored: <JSON text>}` for any other
  non-null value, `{}` for null/undefined. In `deriveLimits`:
  ```
  heavy_mem = floor((budget - jobMem.light) / jobMem.heavy + FLOOR_EPSILON)
  heavy     = clamp(heavy_mem - penalty, 1, cpus); critical -> 1; ceiling -> min(heavy, ceiling)
  ```
  Heavy reason: the existing text up to the penalty/warn/critical/`at least 1` parts, then `at most <cpus> cpus`,
  then `ceiling <n> (max_heavy_slots)` or `ceiling ignored (...)` when configured. Drop `cap`.
- `applyOverride`: clamp `heavy_slots` only when the ceiling has a value (reason unchanged:
  `override heavy_slots 9 clamped to 4 (max_heavy_slots)`); otherwise apply it as given.
Named expected changes in `paths.test.cjs` case 2: `RESOURCE_DEFAULTS.max_heavy_slots` is `null`, `bad` and
`notObject` give `null`; `default_agent_mem_gib` is 1. In `capacity.test.cjs`: case 5's heavy reason ends
`; at most 10 cpus`; case 6 (idle) heavy 4 now comes from memory (`= 4; at most 10 cpus`), its `cpu: {count: 4}` line
becomes heavy 4 (was 2) and a new `count: 2` gives heavy 2; case 9's override 9 is 9 with no ceiling and is clamped
to 4 only with `config({max_heavy_slots: 4})`; 95-06 cases 5 and 7 end `; at most 10 cpus`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs` exits 0</verify>
  <done>Cases 1-7 and 14 pass, each with a recorded RED run; no `max_heavy_slots` default of 4 and no `floor(cpus / 2)` remain in `capacity.cjs` or `paths.cjs` (`rg -n "cpus / 2|max_heavy_slots: 4" plugins/aoforge/aoforge/bin/lib/resources/` prints nothing).</done>
  <recovery>If an unrelated test assumed `max_heavy_slots` 4 (for example a doctor check), stop and list it; do not restore the default.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Light slots from the budget left after the heavy slots</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</files>
  <action>
Test list cases 8-13, one at a time.
```
heldBack = penalty * jobMem.heavy                      (0 without a counted warn or swapping)
left     = budget - heldBack - heavy * jobMem.heavy    (heavy = the final value, after bound and ceiling)
lightRaw = floor(left / jobMem.light + FLOOR_EPSILON)  (may be negative)
bound    = max(1, cpus - heavy)
light    = critical ? 1 : clamp(lightRaw, 1, bound)
```
Reason: `light_slots <light>: budget <b> GiB[ - <h> held back for memory pressure] - <heavy> x <h> per heavy job =
<left> / <l> per light job = <lightRaw>[; at least 1]; at most <bound> (<cpus> cpus - <heavy> heavy)`; critical:
`...= <lightRaw>; critical memory pressure forces 1`. Add `left` and `held_back` to `inputs` (additive).
Named expected changes in `capacity.test.cjs`: case 5 light 1 with the reason in fixture `capacityFile`; case 5's
`empty` reading gets light 2; case 6 idle light 1 (was 2); case 8 (`go test` p90 6 GiB) light 3 (was 1).
In `resources-cli.test.cjs` case 15 (line 57, the default sysctl shim: budget 8.0, heavy 1): the light line becomes
`/^light slots 2 {2}light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 \/ 1.5 per light job = 2/m` (was
`light slots 1`); its heavy, agents and state lines are unchanged here.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>Cases 8-13 pass with RED evidence; `rg -n ">= 3 \? 2 : 1" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing; the full suite fails only on the known base failures.</done>
  <recovery>If the full suite shows a pinned light or heavy value elsewhere (resources-cli, doctor 40, slots view), update it as a named change with the new arithmetic in the SUMMARY.</recovery>
</task>

</tasks>

## Test list

All cases are `deriveLimits` unless named; numbers are GiB, rounded as printed.

1. The 12-28 reading with two holders (6.0 held) and swap growing 2.0 GiB/h (case 5's setup): heavy 2, reason `heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus`.
2. `IDLE_32_READING`: heavy 4, `... - 1.5 light = 16.1 / 4.0 per heavy job = 4; at most 10 cpus` (no cap: memory sets 4).
3. `BIG_BOX_READING` (budget 83.2): heavy_mem 20, heavy 16, reason ends `= 20; at most 16 cpus` (the CPU bound binds, nothing else).
4. `BIG_BOX_READING` with `max_heavy_slots: 6`: heavy 6, reason ends `at most 16 cpus; ceiling 6 (max_heavy_slots)`.
5. `max_heavy_slots` 0, `"four"` or 2.5: ignored; heavy 16 on the big box; reason ends `ceiling ignored (max_heavy_slots "four" is not an integer >= 1)` (the JSON text of the value).
6. Edge: `IDLE_32_READING` with `cpu.count` 2: heavy 2 (`= 4; at most 2 cpus`); with `count` 1: heavy 1.
7. Override `heavy_slots=9` with no ceiling: 9, `override by mark until HH:MM: sim run`; with `max_heavy_slots: 4`: 4 and `override heavy_slots 9 clamped to 4 (max_heavy_slots)`; an expired override changes nothing.
8. Light, the 12-28 case-1 reading: light 1, `light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)`.
9. Light, the same reading with no holders and no swap window (budget 8.0, warn ignored): heavy 1, light 2, `light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 / 1.5 per light job = 2; at most 9 (10 cpus - 1 heavy)`.
10. Light, `IDLE_32_READING`: light 1 (`= 1.6 / 1.5 per light job = 1; at most 6 (10 cpus - 4 heavy)`); with heavy p90 6 GiB (n 10): heavy 2, light 3 (`= 5.6 / 1.5 per light job = 3; at most 8`); `BIG_BOX_READING` with ceiling 6: light 10 (`= 59.2 / 1.5 per light job = 39; at most 10 (16 cpus - 6 heavy)`).
11. Light, the sticky reading (`STICKY_SWAP_READING`, `STICKY_STATS`): heavy 2, light 2, `light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)`.
12. Edge: `SMALL_MAC_READING` (budget 5.6): heavy 1, light 1; `machineReading({totalGib: 10, freePct: 50, cpus: 4})` (budget 1.0, below one heavy job): heavy 1 (`= -1; at least 1`), left -3.0, light 1 with `= -2; at least 1; at most 3 (4 cpus - 1 heavy)`.
13. Failure / critical: `IDLE_32_READING` with pressure `critical`: heavy 1 and light 1, both reasons say `critical memory pressure forces 1`; `inputs.left` and `inputs.held_back` are present.
14. Isolation: `runCheck` on one temp home with the same fake machine, once with `env.CLAUDE_CODE_SESSION_ID` = session A and once = session B, gives identical `limits` and reasons; with a holder of session B holding 6 GiB in the reading, the budget and light slots drop the same whichever session runs the check; an override `heavy_slots=12` set by B applies to the check A runs and names B.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`. If the 5-minute load is 10 or more, wait 5 minutes and read it again (up to 6
  times). If it never drops under 10, do not run it: record the readings in the SUMMARY and say the full suite was
  not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty); list them.
- No test read the real machine, `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`: every case uses injected
  readings or `fakeExec` with `platform: 'darwin'` and `cpus: () => <n>`, and homes from `fx.makeResourceHome()`.
- `git diff --stat` touches only the seven listed files (plus named expected changes, each in the SUMMARY).
</verification>

<success_criteria>
- RES-30: no built-in heavy cap; the CPU count bounds heavy; `max_heavy_slots` is an opt-in ceiling.
- RES-31: light slots come from the budget left after the heavy slots, bounded by the cores left, at least 1.
- RES-37: case 14 shows the limits are the machine's, whichever session runs the check.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-01-SUMMARY.md` via
`aof-tools summary post`, with the four example reason lines (cases 1, 3, 8, 11) as the code prints them and every
named expected test change. Executors: scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end under the load rule; no subagents.
</output>
