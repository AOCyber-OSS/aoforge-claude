---
objective: 98-agent-backpressure
trd: "03"
type: tdd
wave: 3
depends_on: ["98-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
autonomous: true
requirements: [RES-44, RES-46]
must_haves:
  truths:
    - "The capacity check no longer divides any memory by a per-agent cost: agents_total = agents and reservations running at the reading + 1 when every backpressure signal is clear at the reading, else + 0"
    - "The agents_total reason and inputs.backpressure carry every signal's text, the failing ones named first after `held back:`"
    - "An override agents_total caps agents_total (min), never raises it; agents_per_session keeps its share formula and its ceilings"
    - "Per-agent samples stay recorded and reported as information: limits.agent_bytes, inputs.agent_cost, inputs.jobs and inputs.free_for_agents are still written, and changing them never changes agents_total"
    - "capacity.json stays schema 1 and only gains fields: every top-level, limits and inputs key of a 96 record is in a 98 record"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "agents_total from backpressure, inputs.backpressure, the agents_total override as a ceiling"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "backpressureCapacityFile (the 98 shape); machineCapacityFile stays the 96 shape"
  key_links:
    - from: "capacity.cjs deriveLimits"
      to: "backpressure.cjs evaluate"
      via: "the reading's queue, holders, pressure, swap window and load1"
      pattern: "evaluate\\("
    - from: "capacity.cjs applyOverride"
      to: "override.agents_total"
      via: "Math.min, a ceiling"
      pattern: "agents_total"
---

# TRD 98-03: The capacity check reports backpressure; the per-agent division goes

<objective>
Make `capacity.json` say what the backpressure rule would admit at the reading, and remove the 96 per-agent
arithmetic. `deriveLimits` evaluates the four signals on its own reading (98-01 `evaluate`), and `agents_total`
becomes the agents running at the reading plus 1 when every signal is clear (plus 0 when one fails), capped by an
override. The signals go into the reason and `inputs.backpressure`. The per-agent cost, the running jobs and the free
memory stay in the record as information, so the schema only gains fields. The tests that pinned the division change
as named, expected changes.

Purpose: RES-44 (success criterion 4), RES-46. The gate stopped reading `agents_total` in 98-02, so this changes no
admission; it changes what the record reports, `resources check` and `resources limits` print, and what the AOCore
Node would read.
Output: the new agents arithmetic in `capacity.cjs`, the 98 record fixture, the named test changes.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Today, at the end of `deriveLimits` (capacity.cjs, after the state label):
```js
const cost = agentCost(agentStats, cfg);
const jobs = Math.max(held, atAdmit);                       // running jobs at their admit size
const freeForAgents = budget - heldBack - jobs;
const rawMore = Math.floor(freeForAgents / cost.bytes + FLOOR_EPSILON);
const more = pressure === 'critical' ? Math.min(rawMore, 0) : rawMore;
const agentsTotal = Math.max(0, running + more);
let share = Math.max(1, Math.floor(agentsTotal / sessions + FLOOR_EPSILON));   // then min(share, max_agents_per_session)
reasons.push(totalReason);  // `agents_total <n>: free <f> GiB (...) / <c> per agent (...) = <more> more + <running> running`
```
`applyOverride(limits, reasons, override, config, nowMs)` replaces each `LIMIT_KEYS` value an unexpired override sets
(heavy clamped to `max_heavy_slots`) and pushes `override by <who> until HH:MM: <reason>`; `readCapacity` re-applies
the live override on `derived_limits`. `sw = swapWindow(reading, previous, cfg)` already exists in `deriveLimits`
(98-01 moved its definition to backpressure.cjs). Holders: `reading.slots.heavy|light[]` with `alive`.

98-01 `evaluate({queue, held, heavySlots, pressure, swap: {rate, minutes, ignoredWhy}, load1, cpus, config})` ->
`{clear, failed, signals, light, text, failed_text}`.
</codebase_examples>

<anti_patterns>
- No division by `cost.bytes` anywhere in `deriveLimits`; the cost is computed only for `agent_bytes` and
  `inputs.agent_cost`.
- Do not drop or rename a key of the 96 record (`limits.agent_bytes`, `inputs.jobs`, `inputs.free_for_agents`,
  `inputs.agents`, `inputs.agent_cost` stay); add `inputs.backpressure`.
- Do not let an override raise `agents_total`: it is a ceiling now (P-43), so `min(derived, override)`.
- Keep `fx.machineCapacityFile()` as the 96 shape (a 96 record is still a valid input for the gate, the CLI and
  doctor 40); add the 98 shape as a new builder.
</anti_patterns>

<error_recovery>
- A `resources-cli.test.cjs` or doctor 40 case that breaks on an agent number is a named change only when that
  number came from the division (listed in Task 3); anything else means the reasons array order changed. Keep the
  reasons in the order heavy, light, agents_total, agents_per_session, state.
- If `inputs.backpressure.text` and the reason disagree, both must come from the one `evaluate()` result.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/98-agent-backpressure/OBJECTIVE.md (capacity.json block, P-48..P-50)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs (from 98-01)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
</context>

<gotchas>
- `held` for `evaluate` is the count of live holders per kind (`reading.slots.heavy.filter(h => h.alive !== false)`),
  not `held_rss_bytes`; the sticky fixture has `held_rss_bytes` with empty lists, so its held count is 0.
- `heavySlots` for `evaluate` is the heavy slots in force: an unexpired override's `heavy_slots` (clamped to a
  configured `max_heavy_slots`, as `applyOverride` does), else the derived `heavy`.
- `cpus` for the load signal is `reading.cpu.count` as read (null makes the signal unknown), not the `|| 1` default
  the slot arithmetic uses.
- `queue` is `reading.queue` (93-style fixtures without it count as `{heavy: 0, light: 0}`).
- In `runCheck` the queue is read by `probe.readQueue` with the real liveness check, so a test that needs live
  waiters writes them for `process.pid` and `process.ppid` (alive in any process), as the 98-02 E2E does.
- A null-memory reading keeps the fixed fallback: no `agents_total` key and no `inputs.backpressure`.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture: the 98 capacity record</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Test list case F5 first. `backpressureCapacityFile(overrides)`: `machineCapacityFile()`'s keys and literal heavy and
light reasons, with `limits.agents_total` 1, `limits.agents_per_session` 1, the agents_total and share reasons of
case 1 below, `inputs.backpressure` (`{clear: true, room: 1, failed: [], signals: [...4 literal signal objects],
light: {...}, text, failed_text: ''}`), `reading: STICKY_SWAP_READING` and `reading_at` its `at`. Export it. Leave
`machineCapacityFile()` and `capacityFile()` as they are.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F5 passes with RED evidence; the 96-04 F1 case still passes unchanged.</done>
  <recovery>If a literal reason disagrees with Task 2's output, the Task 2 case 1 text is the source; update the literal and F5 together.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: agents_total from backpressure in deriveLimits; the override as a ceiling</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Test list cases 1-8, one at a time.
```
bp     = evaluate({queue: reading.queue || {heavy: 0, light: 0}, held: {heavy: live heavy holders, light: live light holders},
                   heavySlots: heavy in force, pressure, swap: {rate: sw.rate, minutes: sw.minutes, ignoredWhy: sw.ignoredWhy},
                   load1: reading.cpu.load1, cpus: reading.cpu.count, config: cfg})
room   = bp.clear ? 1 : 0
agents_total = running + room                      running = reading.agents.running || 0 (unchanged)
share  = unchanged formula and ceiling
```
Reason (exact): clear `agents_total <t>: <running> running + 1 more (every signal clear: <bp.text>)`; closed
`agents_total <t>: <running> running + 0 more (held back: <bp.failed_text>; signals: <bp.text>)`. Remove `rawMore`,
`more` and the old reason; keep `cost`, `jobs` and `freeForAgents` for `limits.agent_bytes`, `inputs.agent_cost`,
`inputs.jobs` and `inputs.free_for_agents` (information; the `default_agent_mem_gib ignored` text stays in
`inputs.agent_cost.ignored`). `inputs` gains `backpressure: {clear, room, failed, signals, light, text,
failed_text}`. `applyOverride`: for `agents_total`, `out.agents_total = Number.isFinite(limits.agents_total) ?
Math.min(limits.agents_total, override.agents_total) : override.agents_total`. Update the header comment and the
96-04 comment block to the 98 rule.
`capacity.test.cjs` has no real-exec guard today: add `const guard = fx.forbidRealExec()` at the top and a closing
test asserting `guard.calls` is empty (every runCheck and inline case already passes `fakeExec` or `fx.machineSeams`;
a case that trips the guard gets a fake `exec` and is named in the SUMMARY).
Named expected changes in capacity.test.cjs (rewrite each, keep its title's subject, note the change in a comment):
case 6 (idle: `agents_per_session` 17 becomes 1, share of 1); case 7 (swap grew 1.5 GiB in 60 min: the share 13
becomes 1, because the swap signal fails at 1.5 GiB/h, total 0); 95-06 5 (share 8 becomes 1); 95-06 7 (share 5 becomes
1: the swap signal fails, total 0); 96-04 1-8 and 4b (the old free/cost reasons and totals 0, 8, 20, 25, 17, 2 become
the cases below); 96-04 9 (override `agents_total=5` on the idle reading: limits 1, derived 1; `agents_per_session=2`:
`[2, 1]`); 96-04 10 (runCheck: `running + room`); 96-05 1 (`[heavy, agents_total]` `[4, 1]`). Where a case compared
`deriveLimits` with `fx.machineCapacityFile()`, compare with `fx.backpressureCapacityFile()` instead.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>Cases 1-8 pass with RED evidence; `rg -n "rawMore|/ cost\.bytes" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing.</done>
  <recovery>If a 95-06 or 96-01 heavy or light case changes, the edit reached the slot arithmetic: only the agents block and applyOverride may change.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: runCheck schema and isolation; the CLI tests' numbers; samples marked information</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs</files>
  <action>
Test list cases 9-11. Then the named expected changes in `resources-cli.test.cjs`, whose fake machines now give
`agents_total` 1: case 15 (the share line becomes `agents per session 1  agents_per_session 1: share of 1 across 1
session(s) (at least 1)`); 96-06 1 (line 3 `/^agents \(machine\) 1 {2}agents_total 1: 0 running \+ 1 more \(every
signal clear: /`, line 4 the share of 1); 96-06 6 (`limits.agents_total` 1); 96-06 7 (after `--set agents_total=6`,
`agents (machine) 1 (override)`: an override is a ceiling). The CLI's own lines change in 98-04.
Comments only: `agent-cost.cjs` header and `agentCost` doc say the cost is information (objective 98: no limit
divides by it); `paths.cjs` `default_agent_mem_gib` comment says the same.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs plugins/aoforge/hooks/gate-agents.test.js` exits 0; then, when the 5-minute load in `uptime` is under 10, `~/.local/bin/heavy npm test` (run_in_background, once)</verify>
  <done>Cases 9-11 pass with RED evidence; the CLI changes above are the only ones in resources-cli.test.cjs; doctor 40 and gate-agents tests pass unchanged; the full suite fails only on the known base failures.</done>
  <recovery>If doctor 40's ok line breaks, it read a runCheck record rather than `fx.machineCapacityFile()`: name the change in the SUMMARY (98-04 rewrites that line).</recovery>
</task>

</tasks>

## Test list

`deriveLimits` with `config()` unless named; numbers as printed.

- F5. `backpressureCapacityFile()` is schema 1 with every top-level, `limits` and `inputs` key of `machineCapacityFile()` plus `inputs.backpressure` and `reading`; its five reasons are heavy, light, agents_total, agents_per_session, state; it equals the `deriveLimits` output of case 1 for those fields.

1. The sticky 12-29 reading with `STICKY_STATS`: `agents_total 1: 0 running + 1 more (every signal clear: heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); swap rate unknown (no reading 10 min to 3 h old); load1 3.18 under 10 cpus; light queue 0 waiting (not a signal))`; `agents_per_session 1: share of 1 across 1 session(s) (at least 1)`; `inputs.backpressure` `{clear: true, room: 1, failed: []}`; heavy 2, light 2 as before.
2. The 12-28 two-holder reading with swap written out 2.0 GiB/h over 60m: `agents_total 0: 0 running + 0 more (held back: swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); signals: heavy queue 0 waiting for 2 slot(s) (2 held); memory pressure warn (not critical); swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); load1 5.75 under 10 cpus; light queue 0 waiting (not a signal))`; share 1.
3. Running agents: `IDLE_32_READING` with `agents {running: 3, sessions: 4}`: total 4, share 1 (`share of 4 across 4 session(s)`); the same with load1 12: total 3.
4. Backlog at the reading: `IDLE_32_READING` (heavy 4) with `queue.heavy` 5: `held back: heavy queue 5 waiting for 4 slot(s) (0 held), more than the slots`; with 2 waiting and a live override `heavy_slots=1`: held back (the slots in force), though the derived heavy 4 would be clear.
5. Critical pressure: `memory pressure critical` held back, total = running, heavy 1; load1 10.00 on 10 cpus: `load1 10.00 at or above 10 cpus` held back.
6. The division is gone: `IDLE_32_READING` with 8 samples from `AGENT_SAMPLES_A` + `_B` (p90 702 MiB), with none, with `default_agent_mem_gib: 0`, and with 10 heavy holders of 3 GiB rss each: `agents_total` 1 in every case; `limits.agent_bytes` 702 MiB with the samples and 1 GiB without; `inputs.agent_cost.ignored` names the bad default; `inputs.jobs` and `inputs.free_for_agents` are numbers.
7. Overrides: `agents_total=5` with every signal clear and 2 running: `limits.agents_total` 3 (min of 3 and 5), `derived.agents_total` 3; `agents_total=1` with 2 running: 1; `agents_per_session=2` replaces the share; `max_agents_per_session: 2` with 4 running in 1 session caps the share at 2 with `; ceiling 2 (max_agents_per_session)`.
8. Null memory: limits exactly `{heavy_slots: 2, light_slots: 1, agents_per_session: 1}` plus `admit_bytes`, no `agents_total` key and no `inputs.backpressure`; `LIMIT_KEYS` and `DEFAULT_LIMITS` unchanged.
9. Schema, `runCheck` on the idle fake Mac: the record is schema 1 and has every key of `fx.capacityFile()` (3.4.0) and of `fx.machineCapacityFile()` (96) at the top level, in `limits` and in `inputs`, plus `inputs.backpressure`.
10. Isolation, `runCheck` on the idle fake Mac (heavy 4): A's 2 and B's 3 agents (`fx.sessionsWithAgents`), B's 2 live heavy waiters (`process.pid`, `process.ppid`), 8 samples (5 from A, 3 from B): `inputs.agents.running` 5, `agents_total` 6, `inputs.backpressure.signals[0].text` `heavy queue 2 waiting for 4 slot(s) (0 held)`; the same record whichever session id is in `env.CLAUDE_CODE_SESSION_ID`; `inputs.agent_cost.n` 8 and no effect on the total; A's and B's registries byte-identical. A dead session C (registry with `claude_pid` = `fx.deadPid()`, 3 agents, and a queue entry for a dead pid) adds nothing: `running` stays 5, the heavy queue stays 2, C is listed in `inputs.agents.dead`, and C's files are byte-identical.
11. Guard: capacity.test.cjs's `forbidRealExec` (new in this TRD) recorded no call.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty; roadmap-reconcile
  E2E1 before `trd finalize`).
- `rg -n "rawMore|/ cost\.bytes|per agent \(" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing.
- Every runCheck case uses a temp home from `fx.makeResourceHome()`, `fakeExec` and `platform: 'darwin'`; the real
  `~/.claude/aoforge/state/resources/` is unchanged by the tests (`ls -lT` before and after).
</verification>

<success_criteria>
- RES-44: cases 1-9: `agents_total = running + room` with its signals, the division gone, samples information only,
  the override a ceiling, schema 1 with added fields only.
- RES-46: cases 10 and 11: every session's agents and waiters counted machine-wide, the record the same whichever session
  runs the check, no registry written.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/98-agent-backpressure/98-03-SUMMARY.md` via `aof-tools summary post`,
with cases 1 and 2's `agents_total` reasons as printed and every named expected test change. Executors: scoped tests
through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under the load rule; no
subagents.
</output>
