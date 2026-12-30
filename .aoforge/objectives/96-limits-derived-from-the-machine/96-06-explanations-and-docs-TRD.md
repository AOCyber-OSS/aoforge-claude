---
objective: 96-limits-derived-from-the-machine
trd: "06"
type: tdd
wave: 6
depends_on: ["96-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - docs/RESOURCES.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - site/content/docs/guides/machine-resources.md
  - CHANGELOG.md
  - CLAUDE.md
autonomous: true
requirements: [RES-36, RES-35, RES-37]
must_haves:
  truths:
    - "`resources limits` prints one line per limit (heavy, light, agents for the machine, agents per session) and the state, each with the reason that shows its arithmetic on the reading, then the agents running now, the per-agent cost and the 14-day agent samples"
    - "`resources limits` and bare `resources` take the light reading on the spot when there is no check or it is over 24 h old, and say so on the first line; a switched-off or failed reading says fixed fallback and why"
    - "`agents now` counts every live session's agents and marks how many are the caller's own; a dead session counts nothing"
    - "docs/RESOURCES.md, the site guide, the hook and tool references, help and CHANGELOG (Unreleased) describe the machine-derived rule; no doc says heavy 2, light 1, agents 1 without a check, a cap of 4, or busy 1 / normal 2 / idle 3"
    - "CLAUDE.md names the machine-wide agent limit and stays at or under 20000 characters"
    - "docs/RESOURCES.md tells other readers of capacity.json that agents_per_session is now an informational share and heavy_slots may exceed 4, so an enforcing reader (the AOCore Node draft N2) must admit against agents_total"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
      provides: "inline read for limits and the overview; the per-limit lines; agents now, agent cost, agent samples"
    - path: docs/RESOURCES.md
      provides: "the new rule, worked examples as the code prints them, the agent section, settings"
    - path: CHANGELOG.md
      provides: "the Unreleased entry for objective 96"
  key_links:
    - from: "resources-cli.cjs runLimitsCommand + runOverview"
      to: "capacity.readCapacity({inline: true})"
      via: "the ctx seams (exec, platform, cpus, isAlive)"
      pattern: "inline: true"
    - from: "resources-cli.cjs"
      to: "agents.cjs machineCount + agent-cost.cjs agentCostStats"
      via: "agents now and agent samples lines"
      pattern: "machineCount|agentCostStats"
---

# TRD 96-06: `resources limits` shows the arithmetic; the docs describe the new rule

<objective>
Make every limit explain itself as arithmetic on the reading, and make the docs say what 96-01..96-05 built.
`resources limits` (and bare `resources`) read inline like the limiter does, print heavy, light, the machine's
agents and the per-session share with their reasons, the state as a label, the agents running now, the per-agent
cost and its samples. Then the docs, the site guide, the references, help, CHANGELOG and CLAUDE.md follow.

Purpose: RES-36 (success criterion 6), RES-35 (the CLI half), RES-37.
Output: the CLI lines and their tests; the doc edits; one full suite at the end of the objective.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`resources-cli.cjs` today: `limitLines(limits, reasons, override)` prints three lines, `heavy slots N`, `light
slots N`, `agents per session N`, each followed by two spaces and `reasonFor(reasons, '<key>')`, with ` (override)`
when the override sets it. `summaryLines(rc)` prints `no capacity check yet; using defaults heavy 2, light 1, agents 1`
(or `... over 24 h old ...`) when `rc.missing`, else `checked <ago> ago (<kind> reading), state <state>` then the
limit lines. `runLimitsCommand` adds `admit:`, the override line, `Last 24 h:` and `Jobs, 14 days:`; `--json`
prints `{checked_at, age_ms, stale, missing, limits, state, reasons, override, last_24h, stats}`. `runCheckCommand`
prints the limit lines, `state <state>`, override reasons, `took N ms`, errors. The ctx already carries `exec`,
`platform`, `procRoot`, `cpus`, `isAlive`. The test helper `run(h, argv, more)` passes `fakeExec(scenario())`
(default `sysctlText()`: 32 GiB, 40 % free, warn, 10 cpus), `platform: 'darwin'`, `cpus: () => 10`, `NOW`.
After 96-01..96-05 the reasons are: `heavy_slots ...; at most 10 cpus`, `light_slots ...`, `agents_total ...`,
`agents_per_session N: share of ...`, `state <s>: <why> (a label; no limit depends on it)`;
`readCapacity({inline: true})` returns `inline {taken, why, took_ms?}`; `agents.machineCount`;
`agent-cost.agentCostStats`; `capacity.inputs.agent_cost {bytes, source, n, needed}`.
</codebase_examples>

<anti_patterns>
- Do not recompute any limit in the CLI: print the record's reasons; the CLI only adds counts it reads now (agents
  running, samples).
- Doc examples are what the code prints: run the fixture readings through `deriveLimits` (or copy from the 96-01 and
  96-04 SUMMARYs) and paste the output; never retype numbers from this TRD.
- CLAUDE.md is capped at 20000 characters and is at 19995: change only the two hook lines below, nothing else.
- No new doc file: everything goes in the files listed.
</anti_patterns>

<error_recovery>
- If `context-budget.repo.test.cjs` fails on CLAUDE.md, shorten your new wording; never cut other text to make room.
- If `doc-refs.repo.test.cjs` flags a reference, fix the reference in the doc you edited.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (the rule, P-30..P-39)
@.aoforge/objectives/96-limits-derived-from-the-machine/96-01-SUMMARY.md (reason lines as printed)
@.aoforge/objectives/96-limits-derived-from-the-machine/96-04-SUMMARY.md (agents reasons and the E2E refusal)
@.aoforge/objectives/96-limits-derived-from-the-machine/96-05-SUMMARY.md (inline result, doctor texts)
@plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
@docs/RESOURCES.md
@site/content/docs/guides/machine-resources.md
</context>

<gotchas>
- The `run` helper's default machine (40 % free, warn, no window) now gives heavy 1, light 2 and `agents_total` 8 from
  an inline reading: that is why several old expectations change (named in Task 1).
- A 3.4.0 capacity file (`fx.capacityFile`) has no `agents_total`: print its `agents per session` line as today and
  no machine line.
- `agents now` is read at view time, so it can differ from the `running` the check saw; label it `now`.
- The `CLAUDE_CODE_SESSION_ID` in `ctx.env` marks the caller's own count; with none, print the machine count only.
- No new fixture builder: this TRD reuses, unchanged, `fx.makeResourceHome`, `fx.capacityFile` (the 3.4.0 shape),
  `fx.SESSION_A` / `SESSION_B` and `fx.deadPid` (93-95); `fx.agentSampleLines`, `fx.AGENT_SAMPLES_A` / `_B` and
  `fx.writeAgentRegistry` (96-02); `fx.sessionsWithAgents` and `fx.SESSION_C` (96-03); `fx.machineCapacityFile`
  (96-04). The test file's own `run` helper and `scenario()` stay the fake machine. If a case needs a shape none of
  them builds, add the builder to `resource-fixtures.cjs` as a named change, never inline literals in the test.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: `resources limits` explains every limit</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Test list cases 1-9, one at a time, with the builders named in the gotchas: case 3 `fx.sessionsWithAgents(<temp
state>, [{sessionId: SESSION_A.id, agents: 2}, {sessionId: SESSION_B.id, agents: 3, pending: 1}, {sessionId:
SESSION_C.id, claudePid: fx.deadPid(), agents: 4}])`; case 4 `history.appendHistory('agents', line, {paths})` for
each line of `fx.agentSampleLines(SESSION_A.id, fx.AGENT_SAMPLES_A)` and `(SESSION_B.id, fx.AGENT_SAMPLES_B)` (3
samples: B's alone); case 5 `fx.capacityFile()`; cases 7 and 9 `fx.machineCapacityFile({checked_at: ...})`.
- `runLimitsCommand` and `runOverview` call `capacity.readCapacity({...ctx, inline: true})`.
- `summaryLines(rc)` first line: a taken reading -> `no capacity check (or one over 24 h old); took a light reading
  now (<took_ms> ms)`; a fallback -> `no capacity check and no reading (<why>); fixed fallback heavy 2, light 1, 1
  agent per session`; otherwise today's `checked ... ago` line.
- `limitLines` for a record with `agents_total`: `heavy slots N`, `light slots N`, `agents (machine) N`, `agents
  per session N`, `state <state>`, each with two spaces and its reason (`reasonFor` on `heavy_slots`, `light_slots`,
  `agents_total`, `agents_per_session`, `state`), ` (override)` where the override sets it. A record without
  `agents_total` keeps today's three lines. `runCheckCommand` drops its separate `state <state>` line when the state
  line is printed.
- `runLimitsCommand` adds, after the limit lines: `agents now: <n> running across <s> session(s)[, <own> in this
  session]` (`agents.machineCount` with `ctx.isAlive`); `agent cost: <c> GiB per agent (<p90 of N samples |
  default 1 GiB; N of 5 samples>)` from `inputs.agent_cost`; after `Jobs, 14 days`: `Agent samples, 14 days: n <n>
  (<s> sessions), p50 <x> GiB, p90 <y> GiB` or `Agent samples, 14 days: none recorded`. `--json` gains
  `agents_now: {running, by_session}`, `agent_cost`, `agent_samples` and `inline`.
- `help.cjs` (the resources entry): replace `Without a check under 24 h old the limits are heavy 2, light 1, agents
  1.` with `Without a check under 24 h old, the limiter takes a light reading on the spot.` and name
  `agents_total` among the `--set` keys.
Named expected changes in `resources-cli.test.cjs`: case 16's first `limits` (no check) now matches the
took-a-reading line and writes `capacity.json`; case 6 (93-08) bare `resources` line 0 is the took-a-reading line,
lines 1-5 are the five limit lines, and the slots view shows the heavy count from the reading. Case 15 (light 2 since
96-01, the share 8 since 96-04) keeps its patterns: `^state normal` now matches the state limit line.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` exits 0</verify>
  <done>Cases 1-9 pass with RED evidence; the file's `forbidRealExec` check still passes.</done>
  <recovery>If a line is too long to read, keep the reason text whole and move nothing else: the reason is the explanation.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: Docs, site guide, references, CHANGELOG and CLAUDE.md</name>
  <files>docs/RESOURCES.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, site/content/docs/guides/machine-resources.md, CHANGELOG.md, CLAUDE.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only changes; the doc guards below are the checks -->
- `docs/RESOURCES.md`: "What it does" (the third limit is the machine's agents, shared by every session, at least
  one each); "Limits and how they are derived": replace the formula block with OBJECTIVE.md's "The rule after this
  objective" block, explain the CPU bound (a heavy job keeps at least one core busy), light after heavy, the memory
  held back under pressure, the agent budget (free budget after running jobs / measured cost + agents running), the
  share, the state as a label; worked examples as the code prints them (the 12-28 and 12-29 readings: heavy, light,
  agents_total); the settings list (`max_heavy_slots` and `max_agents_per_session` unset, opt-in ceilings;
  `default_agent_mem_gib` 1); replace "Without a check ... heavy 2, light 1, agents 1" with the inline reading and
  the fixed fallback only for a failed reading; "Agents per session" becomes "Agents": the machine count over every
  live session's registry, at least one per session, a dead session counts nothing, the per-agent cost from samples
  at agent start and stop (CLAUDE_PID, slot holders left out, p90 of 14 days at 5 samples, 1 GiB default), the
  refusal text from the 96-04 SUMMARY, overrides `agents_total` and `agents_per_session` (a ceiling); an "Other
  readers of capacity.json" paragraph that says plainly: schema 1, fields only added; `agents_per_session` changes
  from an enforced per-session limit to an informational share (`max(1, floor(agents_total / live sessions))`), and
  `heavy_slots` is no longer capped at 4 (it can reach the CPU count). A reader that enforces limits (the AOCore Node
  draft N2 among them) must admit against `agents_total` across every session, using the share only to display or
  to split, and must not assume `heavy_slots <= 4`; a record without `agents_total` (3.4.0, or the fixed fallback)
  keeps the old per-session meaning;
  Troubleshooting: `AOFORGE_RESOURCES_NO_REFRESH=1` turns off the refresh and the inline reading.
- `site/content/docs/guides/machine-resources.md`: "Set it up" no longer says the limits are cautious without a
  check; the table's agents row describes the machine-wide budget; the change table names `agents_total`.
- `docs/HOOKS-REFERENCE.md`: gate-agents (machine-wide count, at least 1 per session, the lazy refresh) and
  track-agents (memory samples at SubagentStart/Stop with CLAUDE_PID). `docs/AOF-TOOLS-REFERENCE.md`: the resources
  line's last sentence and the `limits` description.
- `CHANGELOG.md` under `## [Unreleased]`: `### Changed` entries for heavy without a cap, light from the budget left,
  the machine-wide agent budget and its cost samples, the inline reading; `### Added` for `agents_total`, the agents
  history, the new `resources limits` lines.
- `CLAUDE.md`, two lines only: `track-agents.js` `counts each session's running subagents for gate-agents` ->
  `tracks each session's subagents and memory for gate-agents`; `gate-agents.js` `denies a subagent over the
  session's limit` -> `denies a subagent over the machine limit`. Then count: `node -e "console.log([...require('fs').readFileSync('CLAUDE.md','utf8')].length)"`
  must print 20000 or less (the planner measured 19996 with exactly these two replacements).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>`rg -n -e "heavy 2, light 1, agents 1" -e "cap 4" -e "1 on a busy machine" docs/RESOURCES.md docs/AOF-TOOLS-REFERENCE.md site/content/docs/guides/machine-resources.md plugins/aoforge/aoforge/bin/lib/help.cjs` prints nothing; `rg -n -e "informational share" -e "no longer capped at 4" docs/RESOURCES.md` finds both sentences of "Other readers of capacity.json"; CLAUDE.md is at or under 20000 characters; the full suite fails only on the known base failures.</done>
  <recovery>If the CLAUDE.md count is over 20000, use a shorter wording on the same two lines.</recovery>
</task>

</tasks>

## Test list

1. `limits` with no check (the `run` helper's machine): line 0 `no capacity check (or one over 24 h old); took a light reading now (<n> ms)`; then `heavy slots 1  heavy_slots 1: budget 8.0 GiB ...; at most 10 cpus`, `light slots 2  light_slots 2: ...`, `agents (machine) 8  agents_total 8: ...`, `agents per session 8  agents_per_session 8: share of 8 across 1 session(s) (at least 1)`, `state <s>  state <s>: ... (a label; no limit depends on it)`; `capacity.json` now exists.
2. `limits` with `env.AOFORGE_RESOURCES_NO_REFRESH: '1'` and no check: `no capacity check and no reading (off); fixed fallback heavy 2, light 1, 1 agent per session`, no `sysctl` call.
3. `agents now`, isolation: registries for A (2 agents) and B (3 agents, 1 reservation) and a dead session C (4 agents), `env.CLAUDE_CODE_SESSION_ID` = A: `agents now: 6 running across 2 session(s), 2 in this session`; with B's id: `..., 4 in this session`; with no session id: `agents now: 6 running across 2 session(s)`; C's file unchanged.
4. Agent cost and samples: with 8 sample lines (5 A, 3 B) in the temp home's history: `agent cost: 0.7 GiB per agent (p90 of 8 samples)` and `Agent samples, 14 days: n 8 (2 sessions), p50 0.4 GiB, p90 0.7 GiB`; with 3: `agent cost: 1.0 GiB per agent (default 1 GiB; 3 of 5 samples)`; with none: `Agent samples, 14 days: none recorded`.
5. A 3.4.0 record (`fx.capacityFile`, fresh): `agents per session 1  agents_per_session 1: state busy (memory pressure warn)` as today; no `agents (machine)` line and no `state` limit line.
6. `limits --json` has `limits.agents_total`, `agents_now {running, by_session}`, `agent_cost`, `agent_samples`, `inline`; `resources --json` equals `limits --json`.
7. `check` prints the five limit lines once each and no separate `state <s>` line; `limits --set agents_total=6 --reason test` writes the override, and the next `limits` prints `agents (machine) 6 (override)`.
8. Bare `resources` with no check: the took-a-reading line, the five limit lines, a blank line, then the slots view with `Heavy slots: 0 of 1 held` (the reading's heavy count).
9. Edge: a stale 96 record (2 h): `checked 2h ago (light reading), state <s>; stale (checked 2h ago)` and zero `sysctl` calls (no inline read for a stale check).

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty).
- `rg -n "agents_total" docs/RESOURCES.md CHANGELOG.md docs/AOF-TOOLS-REFERENCE.md site/content/docs/guides/machine-resources.md`
  finds each file; CLAUDE.md's character count is in the SUMMARY.
- No test read the real machine or the real `~/.claude`: resources-cli.test.cjs keeps its `forbidRealExec` check.
</verification>

<success_criteria>
- RES-36: every limit printed with its arithmetic; the docs, site guide, references, help, CHANGELOG and CLAUDE.md
  describe the machine-derived rule.
- RES-35: `resources limits` and bare `resources` take the reading on the spot like the limiter.
- RES-37: case 3: the caller's own agents are marked as its own; the machine count sums every live session's.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-06-SUMMARY.md` via
`aof-tools summary post`, with the full `resources limits` output of case 1 and the CLAUDE.md character count.
Executors: scoped tests through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under
the load rule; no subagents.
</output>
