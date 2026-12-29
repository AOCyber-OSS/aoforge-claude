---
objective: 96-limits-derived-from-the-machine
trd: "04"
type: tdd
wave: 4
depends_on: ["96-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/hooks/gate-agents.js
  - plugins/aoforge/hooks/gate-agents.test.js
  - plugins/aoforge/hooks/agents-cap.e2e.test.js
autonomous: true
requirements: [RES-34, RES-37]
must_haves:
  truths:
    - "The capacity check derives agents_total = max(0, agents running at the reading + floor((budget - memory held back - running jobs at their admit size) / per-agent cost)), the cost from 96-02's samples or the 1 GiB default"
    - "agents_per_session in capacity.json is the share max(1, floor(agents_total / live sessions)), an integer >= 1, and the file keeps schema 1 with only added fields"
    - "busy, normal and idle no longer set any limit: the state has its own reason line that says it is a label"
    - "max_agents_per_session is unset by default; when configured it is a per-session ceiling the gate enforces and the share respects; agents_total is a valid override key"
    - "With no memory reading the limits carry no agents_total (absent, not 0), so the gate admits per session, 1 each"
    - "End to end through the real hook processes, a fake machine whose budget holds 3 agents refuses the fourth across two sessions, still lets a third session start its first, and never counts a dead session's agents"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "agents_total, agent_bytes, the share, the state label, an explicit LIMIT_KEYS (DEFAULT_LIMITS keeps no agents_total), runCheck reads the agents history"
    - path: plugins/aoforge/hooks/agents-cap.e2e.test.js
      provides: "the machine-wide refusal, end to end through track-agents.js and gate-agents.js"
    - path: plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
      provides: "tightMachineScenario (agents_total 3)"
  key_links:
    - from: "capacity.cjs runCheck"
      to: "agent-cost.cjs agentCostStats + agentCost"
      via: "readHistory('agents', 14 days)"
      pattern: "readHistory\\('agents'"
    - from: "capacity.cjs deriveLimits"
      to: "reading.agents.running and reading.agents.sessions"
      via: "agents_total and the share"
      pattern: "reading\\.agents"
    - from: "hooks/gate-agents.js"
      to: "config.max_agents_per_session"
      via: "the ceiling when no override sets one"
      pattern: "max_agents_per_session"
---

# TRD 96-04: The machine's agent budget, derived by the capacity check

<objective>
Replace the busy/normal/idle agent table with arithmetic. The capacity check takes the budget it already computes,
holds back the memory the 95-06 pressure rule holds back, subtracts the jobs running now at their admit size,
divides by the per-agent cost 96-02 learns, and adds the agents already running (they are inside the baseline). That
is `agents_total`, the machine-wide number 96-03's gate admits against. `agents_per_session` stays in
`capacity.json` as each live session's share, for compatibility. The state stays, as a label only.

Purpose: RES-34 (success criterion 3, the budget half), RES-37. This TRD connects the rule to the gate, so it also
rewrites the 95-08 end-to-end test for the machine-wide limit.
Output: the agent arithmetic in `capacity.cjs`, `max_agents_per_session` as an opt-in ceiling, the rewritten E2E.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Today, after the state is worked out in `deriveLimits`:
```js
const agents = state === 'busy' ? 1 : state === 'normal' ? 2 : cfg.max_agents_per_session;
reasons.push(`agents_per_session ${agents}: state ${state} (${why})`);
const derived = { heavy_slots: heavy, light_slots: light, agents_per_session: agents, admit_bytes: admit };
```
After 96-01: `budget`, `penalty`, `heldBack = penalty * jobMem.heavy`, `cpus` and `inputs.held_back` exist. After
96-02: `agent-cost.cjs` `agentCostStats(records, {now})` and `agentCost(stats, config)` -> `{bytes, source, n,
needed}`; `readHistory('agents', ...)`. After 96-03: `reading.agents = {running, by_session, sessions, dead}`; the
gate uses `rc.limits.agents_total` when finite and an override `agents_per_session` as a ceiling. Holders in a
reading: `reading.slots.heavy|light[]` with `alive`, `rss_bytes`, `admit_bytes` (plugin meta, null for an old-script
holder) and `kind`; `admit['*heavy'|'*light']` is the kind's admission size. 95-08's E2E builds the limit with
`hp.capacityFromScenario(home, scenario)` (`runCheck` on `fakeExec`, `platform: 'darwin'`, `cpus: () => 10`,
real clock) and spawns the hooks with `hp.runHookProcess`.
</codebase_examples>

<anti_patterns>
- No table and no constant: the agent numbers come only from budget, jobs, cost and the reading's counts.
- Do not double count running agents: they are inside `baseline`, so they are added to `more`, never subtracted from
  `free` (P-34).
- Do not subtract the heavy slots' memory from the agent budget, only the running jobs (P-33).
- Keep `capacity.json` schema 1: add fields, never rename or drop one (`agents_per_session` stays an integer >= 1).
- In the E2E, every registry entry comes from a spawned hook, except the one dead session's registry (case 9), which
  is written with `fx.writeAgentRegistry` because a spawned hook cannot carry a dead Claude pid; say so in the test.
</anti_patterns>

<error_recovery>
- `fx.capacityFile` stays the 3.4.0 shape (no `agents_total`) on purpose: it is the per-session fallback path, and
  every gate-agents.test.js case that uses it must still pass unchanged. Add the new shape as a separate builder.
- If the E2E's tight machine derives a state other than `idle`, read the state reason before changing the scenario's
  load; the expected text is built from the record either way.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (the rule, P-32..P-36, P-39)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
@plugins/aoforge/hooks/gate-agents.js
@plugins/aoforge/hooks/agents-cap.e2e.test.js
@plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
</context>

<gotchas>
- `jobs = max(held, sum over live holders of max(rss_bytes, admit_bytes or admit['*' + kind]))`: a reading can carry
  `held_rss_bytes` with empty holder lists (the sticky fixture), and an old-script holder has no `admit_bytes`.
- `more` may be negative (free below zero): `agents_total = max(0, running + more)`. Critical pressure:
  `more = min(more, 0)`.
- `sessions = max(1, reading.agents.sessions || 0)`; a reading without `agents` (93-style fixtures) means running 0,
  sessions 1.
- The fallback carries no machine total: `DEFAULT_LIMITS` stays `{heavy_slots: 2, light_slots: 1,
  agents_per_session: 1}` with no `agents_total` key (absent, not 0), so the null-memory branch and 96-05's fixed
  fallback are gated per session (1 each, 96-03's per-session path). `LIMIT_KEYS` stops being derived from
  `DEFAULT_LIMITS` and becomes the explicit list `['heavy_slots', 'light_slots', 'agents_per_session',
  'agents_total']`, so `agents_total` is a valid override key.
- `agentCost(...).ignored` (96-02: a `default_agent_mem_gib` that is not a number > 0) is appended to the
  `agents_total` reason as `; default_agent_mem_gib ignored (<the ignored text>)`.
- The idle E2E machine now derives `agents_total` 17 (budget 17.6 / 1 GiB): the E2E fills a tight machine instead.
- gate-agents.js `capacityLine` appends the override text when the override sets `agents_per_session`; make it do the
  same for `agents_total`.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures: the new capacity file shape and a tight machine</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js</files>
  <action>
- `machineCapacityFile(overrides)`: the 96 shape, literal defaults for the sticky 12-29 reading: `limits:
  {heavy_slots: 2, light_slots: 2, agents_total: 8, agents_per_session: 8, agent_bytes: 1073741824, admit_bytes:
  {...}}`, `state: 'normal'`, reasons in the exact formats of Task 2 (heavy, light, agents_total, agents_per_session,
  state), `inputs.agents`, `inputs.agent_cost`. Keep `capacityFile()` as it is (the 3.4.0 shape).
- `tightMachineScenario()` in resource-hook-fixtures.js: `machineScenario(rfx.sysctlText({levelPct: 25, pressure: 1,
  load: [1.0, 1.2, 1.5], swapUsedMiB: 2048}))`: 8.0 GiB free on 32, budget 3.2, so `agents_total` 3 with the 1 GiB
  default. Export it.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0 (nothing uses the new builders yet)</verify>
  <done>Both builders exist and are exported; existing tests pass unchanged.</done>
  <recovery>If the sticky numbers in `machineCapacityFile` disagree with Task 2's derivation, take them from `deriveLimits` output in Task 2 and update the literal.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: agents_total, the share and the state label in deriveLimits and runCheck</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</files>
  <action>
Test list cases 1-10 and 4b, one at a time.
```
jobs     = max(held, sum over live holders of max(rss_bytes, admit_bytes || admit['*' + kind]))
cost     = agentCost(agentStats, cfg)                           (deriveLimits gains an agentStats input)
free     = budget - heldBack - jobs
more     = floor(free / cost.bytes + FLOOR_EPSILON); critical: min(more, 0)
running  = reading.agents.running || 0;  sessions = max(1, reading.agents.sessions || 0)
agents_total = max(0, running + more)
share    = max(1, floor(agents_total / sessions)); a configured max_agents_per_session ceiling -> min(share, ceiling)
```
Reasons (exact shapes):
- `agents_total <n>: free <f> GiB (budget <b>[ - <h> held back for memory pressure] - <j> running jobs at admit size)
  / <c> per agent (<default 1 GiB; <n> of 5 samples | p90 of <n> samples>) = <more> more + <running> running`
  [`; default_agent_mem_gib ignored (...)`]; critical: `... = <raw> more; critical memory pressure allows 0 more +
  <running> running`.
- `agents_per_session <s>: share of <total> across <sessions> session(s) (at least 1)[; ceiling <c>
  (max_agents_per_session)]`.
- `state <state>: <why> (a label; no limit depends on it)` with today's `why` text.
`limits` gains `agents_total` and `agent_bytes`; `inputs` gains `jobs`, `free_for_agents`, `agents` (the reading's)
and `agent_cost`. `DEFAULT_LIMITS` is unchanged (no `agents_total`); `LIMIT_KEYS` is the explicit four-key list.
`runCheck` passes `agentStats = agentCostStats(readHistory('agents', {sinceMs: 14 days}))`. `paths.cjs`:
`max_agents_per_session: null` (an opt-in per-session ceiling).
Named expected changes in `capacity.test.cjs`: every `agents_per_session` expectation becomes the share (case 5:
1 and no `busy` in the agents reason; case 6 idle: 17; case 7 swap growth: the share from its budget); 95-06 cases
use a new `stateOf(d)` for the state text where `agentsOf(d)` asserted it; case 12's `DEFAULT_LIMITS` assertion is
unchanged. `paths.test.cjs`: `max_agents_per_session` is `null` by default and 3 when the file sets 3.
`resources-cli.test.cjs` case 15 (line 60, the default sysctl shim: budget 8.0, no penalty, 1 session): the agents
line becomes `/^agents per session 8 {2}agents_per_session 8: share of 8 across 1 session\(s\) \(at least 1\)/m`
(was `agents per session 2 {2}agents_per_session 2`); its `^state normal` line still matches (96-06 rewrites the
CLI's lines).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` exits 0</verify>
  <done>Cases 1-10 and 4b pass with RED evidence; `rg -n "state === 'busy' \? 1" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing.</done>
  <recovery>If another resources-cli.test.cjs or a doctor 40 case breaks on the agents line, update it as a named change in the SUMMARY (96-06 rewrites the CLI lines; 96-05 the doctor text).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The configured ceiling and the end-to-end machine refusal</name>
  <files>plugins/aoforge/hooks/gate-agents.js, plugins/aoforge/hooks/gate-agents.test.js, plugins/aoforge/hooks/agents-cap.e2e.test.js</files>
  <action>
Test list cases 11-20.
- `gate-agents.js`: when no override sets `agents_per_session`, a configured `max_agents_per_session` (integer >= 1)
  is the ceiling; its refusal reads `... the per-session ceiling is <n> (max_agents_per_session in
  ~/.claude/aoforge/global-config.json). ...`. `capacityLine` also names an override that sets `agents_total`.
- `agents-cap.e2e.test.js`: rewrite for the machine rule, keeping the file's helpers (`machine`, `session`,
  `assertAllowed`). Named expected changes, by 95-08 case: 1 (idle, 3 per session) becomes the tight machine's 3
  machine-wide across two sessions; 4 (override `agents_per_session=2`) is now a per-session ceiling; 5 (isolation)
  now says B's agents count toward the machine total but never as A's own; 7 (busy, 1 per session) becomes
  `agents_total` 0 with every session's first allowed. Cases 2, 3, 6, 8 and 9 keep their meaning on the tight machine.
  Build every expected substring from the record (`checked_at` as local HH:MM, the `agents_total` reason).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>Cases 11-20 pass with RED evidence (for E2E cases whose behaviour 96-03 already built, the broken-gate RED of 95-08: flip `machine < machineLimit` to `<=` in a scratch edit, capture the failure, revert); the full suite fails only on the known base failures.</done>
  <recovery>If 20+ spawned hooks make the E2E slow (over 30 s), share one temp home per case group rather than dropping cases.</recovery>
</task>

</tasks>

## Test list

`deriveLimits` with `config()` unless named; default cost 1 GiB; numbers as printed.

1. The 12-28 reading with two holders (rss 3.0, admit 5.0 each) and swap growing: `agents_total 0: free 0.0 GiB (budget 14.0 - 4.0 held back for memory pressure - 10.0 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 0 more + 0 running`; share 1; state reason `state busy: memory pressure warn with swap growing 2.0 GiB/h (a label; no limit depends on it)`.
2. The sticky 12-29 reading: `agents_total 8: free 9.0 GiB (budget 9.3 - 0.4 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running`; `agents_per_session 8: share of 8 across 1 session(s) (at least 1)`; state `normal` with `2 waiting`.
3. `IDLE_32_READING` with `agents: {running: 3, sessions: 4}`: total 20 (17 more + 3 running), share 5.
4. With agent stats from `AGENT_SAMPLES_A` + `_B` (p90 702 MiB): `IDLE_32_READING` gives 25 more, reason `/ 0.7 per agent (p90 of 8 samples)`; `limits.agent_bytes` 702 MiB.
4b. Bad setting: `default_agent_mem_gib: 0` (and `-1`, `"1"`) on `IDLE_32_READING` with no samples: the 1 GiB default is used (17 more) and the `agents_total` reason ends `; default_agent_mem_gib ignored (default_agent_mem_gib 0 is not a number > 0)`.
5. Edge: an old-script holder (no `admit_bytes`) of 2.0 GiB rss counts at `admit['*heavy']` 5.0; a holder with rss above its admit counts at its rss.
6. Critical pressure on `IDLE_32_READING` with 2 running: `... = 17 more; critical memory pressure allows 0 more + 2 running`, total 2.
7. Free below zero (the 12-28 reading plus 2 more holders): `more` negative, total `max(0, ...)` = 0 with 0 running, share 1.
8. `max_agents_per_session: 2` configured: share 2 with `; ceiling 2 (max_agents_per_session)`; unset: no ceiling text.
9. Overrides: `agents_total=5` replaces the total and adds the override reason; `writeOverride` accepts `agents_total`; `agents_per_session=2` replaces the share. Null memory: exactly `{heavy_slots: 2, light_slots: 1, agents_per_session: 1}` with no `agents_total` key (`'agents_total' in limits` is false), so the gate takes the per-session path; `LIMIT_KEYS` deep-equals `['heavy_slots', 'light_slots', 'agents_per_session', 'agents_total']`.
10. Isolation, `runCheck` on a temp home with A's and B's registries (2 and 3 agents) and 8 samples in `history/agents-*.jsonl` (5 from A, 3 from B): `inputs.agents.by_session {A: 2, B: 3}`, `running 5` added to the total, `agent_cost.n 8`; the same record whichever session's id is in `env`; the capacity file stays schema 1 and still has every 3.4.0 key.
11. Gate ceiling from config: `max_agents_per_session: 1` in the temp home's global-config, machine room left: A at 1 denied with `the per-session ceiling is 1 (max_agents_per_session in ~/.claude/aoforge/global-config.json)`; an override `agents_per_session=3` wins over it.
12. Gate: an override `agents_total=4` set by session B: `capacityLine` ends `; override by bbbbbbbb-... until HH:MM: soak`.
13. E2E tight machine: `capacityFromScenario(tightMachineScenario())` gives `agents_total` 3, state idle; A launches 2 and B launches 1 (each Agent call allowed, then SubagentStart); A's next call is denied: exit 0, a deny with `the machine already runs 3 subagent(s) across 2 session(s), 2 of them in this session; the machine limit is 3 (capacity check at <HH:MM>: idle, agents_total 3: free 3.2 GiB`.
14. E2E: session C, with none running, is allowed its first at 3 of 3 (machine 4); its second is denied.
15. E2E: after one SubagentStop of A's, with C stopped too, the next call by A is allowed (machine back under 3).
16. E2E: two Agent calls in one message from A at machine 2 of 3: the first is allowed and its reservation counts, the second is denied.
17. E2E: an override `agents_per_session=1` set by B: A at 1 running is denied with the ceiling text naming B; B, at 0, is allowed its first.
18. E2E busy machine (`busyMachineScenario`): `agents_total` 0; A's and B's first calls allowed, each second denied with `the machine limit is 0`.
19. E2E: a dead session's registry (written with `fx.writeAgentRegistry`, `claude_pid` = `fx.deadPid()`, 3 agents) never counts: on the tight machine A still launches 3.
20. E2E isolation and escapes: A's spawned gate and tracker calls leave B's registry byte-identical; a subagent's own Agent call (`agent_id` set) is never gated; `AOFORGE_SKIP_AGENT_GATE=1` and `resources.enabled: false` allow and write nothing; a Stop listing one running subagent trims the registry.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/agents-cap.e2e.test.js</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty).
- The E2E runs `runCheck` with `fakeExec` and `platform: 'darwin'`; the spawned hooks get HOME = the temp home and no
  `CLAUDE_PID`, so no process reads the real machine or the real `~/.claude`.
- Every 3.4.0 key of `capacity.json` is still present in a 96 record (case 10).
</verification>

<success_criteria>
- RES-34: `agents_total` from the free budget after running jobs and the measured cost, the share kept for
  compatibility, the state a label, `max_agents_per_session` opt-in.
- RES-37: cases 10, 13 and 20: the machine total sums every session's agents; a refusal names only the session's own
  as its own; no session's registry is written by another's hooks.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-04-SUMMARY.md` via
`aof-tools summary post`, with the `agents_total` reason from cases 1 and 2 and the E2E refusal from case 13 as
printed, and every named expected test change. Executors: scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end under the load rule; no subagents.
</output>
