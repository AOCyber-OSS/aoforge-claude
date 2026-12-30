---
objective: 98-agent-backpressure
trd: "04"
type: tdd
wave: 4
depends_on: ["98-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/hooks/track-agents.js
  - docs/RESOURCES.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - docs/USER-GUIDE.md
  - README.md
  - site/content/docs/guides/machine-resources.md
  - site/content/docs/configuration/gates.md
  - site/content/docs/configuration/environment.md
  - CHANGELOG.md
  - CLAUDE.md
autonomous: true
requirements: [RES-41, RES-45, RES-46]
must_haves:
  truths:
    - "`resources limits` prints, after the agents running now, whether a new subagent is admitted now and each signal in plain words with its numbers, read the way the gate reads them (the queue live, the reading at most 120 s old or a pulse)"
    - "`resources limits --json` gains backpressure_now and recent_admissions and keeps every 96 key; the text prints `recent admissions: <p> of <c>` (the 98-02 burst count and cap); the per-agent cost is shown as `agent memory`, information only"
    - "doctor 40's ok line names agents by backpressure for a 96 or 98 record and keeps the 3.4.0 line"
    - "docs/RESOURCES.md states the backpressure rule, the signals, the freshness window and time budget, the refusal as printed, and exactly what agents_total in capacity.json means for other readers"
    - "The hooks and tools references, user guide, README, site pages, help, CHANGELOG (Unreleased) and CLAUDE.md describe the rule; CLAUDE.md stays at or under 20000 characters"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
      provides: "the `new agents now` block, backpressure_now in --json, the agent memory line"
    - path: docs/RESOURCES.md
      provides: "the backpressure rule and the meaning of agents_total for other readers"
  key_links:
    - from: "resources-cli.cjs runLimitsCommand"
      to: "backpressure.cjs readLiveSlots, machineSignals, evaluate"
      via: "the same calls as gate-agents.js, with the CLI's seams"
      pattern: "machineSignals"
---

# TRD 98-04: resources limits explains the signals; the docs describe backpressure

<objective>
Explain the rule where people look. `resources limits` says whether a new subagent would be admitted now and why,
signal by signal, computed the way the gate computes it; `--json` carries it as `backpressure_now` for other readers
(the AOCore Node draft). The per-agent cost line is renamed `agent memory` and marked information only. Doctor 40's ok
line names backpressure. Then the docs: RESOURCES.md (the rule, the signals, freshness, the refusal and the exact
meaning of `agents_total`), the references, user guide, README, site pages, help, CHANGELOG and CLAUDE.md.

Purpose: RES-45 (success criterion 5), RES-46. Ends the objective with one full suite.
Output: the CLI and doctor changes with tests, the docs.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`resources-cli.cjs runLimitsCommand` today (after `--set`/`--clear`):
```js
const rc = capacity.readCapacity({ ...ctx, inline: true });
const now = agentsNow(ctx, paths);                    // machineCount, view time
const agentCost = rc.capacity && !rc.missing && rc.capacity.inputs ? rc.capacity.inputs.agent_cost || null : null;
...
const lines = summaryLines(rc);                       // first line + limitLines (heavy, light, agents (machine), share, state)
lines.push(agentsNowLine(now, env.CLAUDE_CODE_SESSION_ID));
const costLine = agentCostLine(agentCost);            // `agent cost: <x> GiB per agent (<p90 of n samples | default ...>)`
```
`--json` keys today: `checked_at, age_ms, stale, missing, limits, state, reasons, override, last_24h, stats,
agents_now, agent_cost, agent_samples, inline`. The ctx carries `exec`, `platform`, `procRoot`, `cpus`, `isAlive`,
`now`, `fs`, `home`, `env` (tests pass fakes; the file ends with a `forbidRealExec` check).

Doctor 40 (`doctor-checks/40-resource-capacity.cjs`) builds its ok line as
`heavy <h>, light <l>, <agentsText> (<state>, checked HH:MM)` with `agents <total> machine-wide (<share> per session)`
for a record with `agents_total`, else `agents <share>`.

The 98-02 gate refusal as printed (case 7) is the example for RESOURCES.md; the 98-03 cases 1 and 2 reasons are the
worked examples. Take both from those SUMMARYs, not from memory.
</codebase_examples>

<anti_patterns>
- The CLI computes the verdict with the same three calls as the gate (`readLiveSlots`, `machineSignals`, `evaluate`);
  never a second implementation of a signal.
- Do not delete a `--json` key; add `backpressure_now`. Keep `agent_cost` in the JSON (the renamed line is text only).
- Docs: plain words, short sentences, no new numbers that the code does not use. Never call a limit "per-agent
  memory budget" again.
- CLAUDE.md: change only the two hook lines below, with the exact replacements; do not trim other people's text.
</anti_patterns>

<error_recovery>
- If `context-budget.repo.test.cjs` reports CLAUDE.md over 20000 characters, shorten only the two replaced lines.
- If `doc-refs.repo.test.cjs` or `rename-guard.repo.test.cjs` fails, the message names the file and line; fix the
  reference rather than the guard.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/98-agent-backpressure/OBJECTIVE.md (the rule, P-40..P-50)
@.aoforge/objectives/98-agent-backpressure/98-02-SUMMARY.md (the refusal texts as printed)
@.aoforge/objectives/98-agent-backpressure/98-03-SUMMARY.md (the agents_total reasons as printed)
@plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
@plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
@docs/RESOURCES.md
</context>

<gotchas>
- CLAUDE.md is 19992 characters on main 245c5bc9 (cap 20000, `context-budget.repo.test.cjs` measures `md.length`).
  Exact replacements: in the `gate-agents.js` line, `denies a subagent over the machine limit` becomes `denies a
  subagent while work piles up` (-3); in the `track-agents.js` line, `tracks each session's subagents and memory for
  gate-agents.` becomes `tracks each session's subagents for gate-agents and samples memory.` (+8). Measure with
  `node -e "console.log(require('fs').readFileSync('CLAUDE.md','utf8').length)"` before and after.
- `resources limits` with a record older than 120 s takes a pulse, as the gate does; tests pass `fx.pulseSeams` or
  build the record with `now` so no pulse is needed.
- The fixed fallback (`rc.missing`) has no signals: the block is the one line `new agents now: 1 per session (no
  capacity check and no reading (<why>))`.
- Stale wording to replace, found on main: docs/USER-GUIDE.md around lines 1161 and 1517-1518; README.md lines 45 and
  702-703; site/content/docs/configuration/environment.md line 23 (`per-session subagent limit`); the site guide's
  agents row; docs/HOOKS-REFERENCE.md's `gate-agents.js` and `track-agents.js` entries (`price one more agent`).
  Search again with `rg -n -e "agents_total" -e "per agent" -e "subagent limit" -e "price one more" docs site README.md
  plugins/aoforge/aoforge/references` before finishing.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: resources limits says whether a new agent is admitted now; doctor 40 names backpressure</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs</files>
  <action>
Test list cases 1-8, one at a time.
- After the `agents now:` line, `runLimitsCommand` prints (exact):
  ```
  recent admissions: <p> of <c>
  new agents now: admitted (every signal clear; queue read now; <source_text>)
  new agents now: held back (<failed_text>; queue read now; <source_text>)        when a signal fails
    <signal text>: clear | clear (unknown) | holds back                          one line per signal, in order
    <light text>
    every session can always start 1; ceilings: <none | list>
  ```
  The ceilings list names an override `agents_total` (`agents_total <n> (override)`), an override
  `agents_per_session` (`agents_per_session <n> (override)`) and a configured `max_agents_per_session`
  (`max_agents_per_session <n>`), joined with `, `. The fixed fallback prints the one line in the gotchas.
  `recent admissions`: `<p>` is `agents.machineCount({..., withRecent: true}).recent_total` with no `skipSession`
  (every live session, the 98-02 burst count: reservations and starts at most 120 s old), `<c>` the burst cap, the
  CLI's core count `ctx.cpus ? ctx.cpus() : os.cpus().length` (tests pass `cpus: () => 10`). The line is printed for
  the fixed fallback too.
- `agent cost: ...` becomes `agent memory: <x> GiB per agent (<p90 of n samples | default <d> GiB; n of 5 samples>;
  information only, no limit uses it)`, the default taken from `inputs.agent_cost.bytes` as today.
- `--json` adds `backpressure_now: {clear, failed, failed_text, signals, light, source, source_text}` (null for the
  fixed fallback) and `recent_admissions: {recent, cap}`.
- Doctor 40: a record with `inputs.backpressure`: `heavy <h>, light <l>, agents by backpressure: every signal clear
  at the check (<state>, checked HH:MM)` or `... agents by backpressure: held back at the check (<failed ids joined
  ', '>) (...)`; a 96 record (`agents_total`, no `inputs.backpressure`): `heavy <h>, light <l>, agents by backpressure
  (<state>, checked HH:MM)`; a 3.4.0 record keeps today's line.
Named expected changes: resources-cli.test.cjs 96-06 4 (the `agent cost:` lines become `agent memory:` lines); doctor
40 case 96-05 12 (the 96 record's ok line). Line positions: the new lines come only in `limits` output, after
`agents now:`. Check `6 (93-08)` (bare `resources`: line 0 and the five limit lines, then the slots view) and `95-03
hint` (the `--set` and `--clear` output) by running them before and after: both are expected to pass unchanged,
because neither prints the `limits` tail. Any case that indexes `limits` lines after `agents now:` (by `lines[i]` or a
fixed slice) is named in the SUMMARY with its old and new positions.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs` exits 0</verify>
  <done>Cases 1-8 pass with RED evidence; `6 (93-08)` and `95-03 hint` pass, unchanged or named; resources-cli.test.cjs ends with its `forbidRealExec` check passing.</done>
  <recovery>If an older CLI case breaks on line positions, the new block went before `agents now:`; it goes right after it.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: RESOURCES.md, the references, the user guide, README, help and CHANGELOG</name>
  <files>docs/RESOURCES.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, docs/USER-GUIDE.md, README.md, plugins/aoforge/aoforge/bin/lib/help.cjs, CHANGELOG.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation and help text only; the doc guards are the checks -->
- RESOURCES.md "Limits and how they are derived": in the rule block replace the `jobs`, `cost`, `more`,
  `agents_total` and `gate` lines with the OBJECTIVE.md signals, `room`, `agents_total = running + room` and the gate
  lines; the Agents bullet says agents are admitted by backpressure (the four signals), not by memory; the two worked
  examples print the 98-03 cases 1 and 2 `agents_total` reasons, and the 12-28 sentence says the swap being written
  out holds new agents back; `default_agent_mem_gib` is described as information only.
- "Other readers of capacity.json": `agents_total` means `running + room` at the reading (room 1 when every signal is
  clear, else 0; an override caps it), so `agents_total - running` is 1 or 0 and every session that runs none may
  still start its first; `inputs.backpressure` carries the signals; a reader that enforces should apply the signals
  live or read `backpressure_now` from `aof-tools resources limits --json`, not admit against the hourly number.
- "## Agents": the gate rule, each signal in one sentence with its threshold, light waiters not a signal, unknown
  signals clear, the freshness window (120 s) and the pulse (sysctl and vm_stat, 1 s timeout each, never written),
  the refusal example (98-02 case 7 as printed, `HH:MM` kept as a placeholder), the ceilings, the lock's fail-open
  line, and that samples are recorded as information (`agent memory: ...`). The burst cap gets its own paragraph:
  reservations and agent starts at most 120 s old, counted over every live session, may not reach the core count
  for a session's second or later agent (a reservation lasts only until its agent starts, so both are counted); its
  refusal (98-02 case 16b as printed) and the `recent admissions: <p> of <c>` line of `resources limits`; a busy lock
  skips it. The rule block in "Limits and how they are derived" gains the burst line between the machine ceiling and
  the signals. Troubleshooting: `AOFORGE_RESOURCES_NO_REFRESH=1` also turns the pulse off.
- CHANGELOG `[Unreleased]` `### Changed`: one entry, `**Subagents are admitted by backpressure** (objective 98,
  #187).`, then three or four sentences: the four signals, the floor and ceilings, the burst cap (recent admissions
  machine-wide up to the core count), `agents_total`'s new meaning, the samples kept as information.
- HOOKS-REFERENCE: the `gate-agents.js` entry (backpressure, floor, ceilings, burst cap, freshness, fallback) and the
  `track-agents.js` entry (samples are information; drop "price one more agent"). AOF-TOOLS-REFERENCE: the
  resources line (`new agents now`, `backpressure_now`, `agent memory`). USER-GUIDE and README: the stale sentences in
  the gotchas, in plain words. help.cjs: the `resources` summary says `check` derives heavy and light slots and
  whether new subagents are admitted (backpressure), and `limits` shows the signals now.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` exits 0</verify>
  <done>`rg -n -e "per agent \(default" -e "free memory / " -e "price one more" docs README.md` prints nothing; `rg -n "backpressure" docs/RESOURCES.md` finds the rule, Agents and Other readers sections; `rg -n "burst" docs/RESOURCES.md CHANGELOG.md` finds the cap in both.</done>
  <recovery>If a doc guard flags a moved heading anchor, keep the old heading text and add the new sentences under it.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 3: Site pages, CLAUDE.md and the full suite</name>
  <files>site/content/docs/guides/machine-resources.md, site/content/docs/configuration/gates.md, site/content/docs/configuration/environment.md, CLAUDE.md, plugins/aoforge/hooks/track-agents.js</files>
  <action>
<!-- TDD-EXCEPTION: documentation and comments only; the doc guards and the full suite are the checks -->
- Site guide: the agents row (`subagents are admitted while the machine keeps up: no heavy backlog, memory pressure
  not critical, swap not being written out, load under the cores; each session keeps at least 1`), and a short
  "When an Agent call is refused" section with the refusal's shape and `aof-tools resources limits`. gates.md: the
  gate-agents cell (`a new subagent while work piles up (every session keeps at least 1)`). environment.md:
  `AOFORGE_SKIP_AGENT_GATE=1` disables the subagent limit (not "per-session").
- CLAUDE.md: the two exact replacements in the gotchas; nothing else.
- track-agents.js header: the sample is recorded as information (objective 98), no limit uses it.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/hooks/track-agents.test.js` exits 0; then, when the 5-minute load in `uptime` is under 10, `~/.local/bin/heavy npm test` (run_in_background, once)</verify>
  <done>CLAUDE.md is at most 20000 characters (both counts in the SUMMARY); the final `rg` sweep in the gotchas finds no 96 wording that says agents are limited by memory; the full suite fails only on the known base failures.</done>
  <recovery>If the site build check (if any runs in the suite) flags a heading, mirror the existing headings' style in that page.</recovery>
</task>

</tasks>

## Test list

`resources-cli.test.cjs` and `40-resource-capacity.test.cjs`, fake homes, fake exec, `fx.signalsCapacityFile` / `fx.backpressureCapacityFile`:

1. Clear: a record 10 s old, no waiters, `cpus: () => 10`: after `agents now:`, `recent admissions: 0 of 10`, then `new agents now: admitted (every signal clear; queue read now; reading at <HH:MM>, 10 s old)`, then four signal lines ending `: clear` (the swap line `: clear (unknown)` with no window), the light line, and `  every session can always start 1; ceilings: none`.
2. Held back: 3 live heavy waiters for 2 slots: `new agents now: held back (heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots; queue read now; ...)` and that signal's line ends `: holds back`.
3. Freshness: a record 3 min old with `fx.pulseSeams()`: exactly `sysctl` and `vm_stat` run, and the first line says `reading taken now in <n> ms`; with `AOFORGE_RESOURCES_NO_REFRESH=1`: no exec call and `(no new reading: off)`; with no record and the reading off: the one fallback line.
4. Ceilings: an override `agents_total=4` set by B and a configured `max_agents_per_session: 2`: `ceilings: agents_total 4 (override), max_agents_per_session 2`.
5. Agent memory: 8 samples from A and B: `agent memory: 0.7 GiB per agent (p90 of 8 samples; information only, no limit uses it)`; B's 3 alone: `agent memory: 1.0 GiB per agent (default 1 GiB; 3 of 5 samples; information only, no limit uses it)`.
6. `--json`: `backpressure_now` has `clear`, `failed`, `failed_text`, `signals` (4), `light`, `source` and `source_text`; every 96 key is still present; null for the fixed fallback.
7. Isolation: B's 2 live waiters show in A's `heavy queue 2 waiting ...` line and in B's; B's 2 reservations made just now and A's 1 agent started 30 s ago give `recent admissions: 3 of 10` for A and for B; `agents now` marks only the caller's own (`, 1 in this session` for A); the verdict is the same whichever `CLAUDE_CODE_SESSION_ID` asks. A dead session C (registry with `claude_pid` = `fx.deadPid()`, 3 agents started just now and 2 fresh reservations, plus a queue entry for a dead pid) counts nothing in `agents now`, `recent admissions` or the heavy queue line, and C's files are byte-identical.
8. Doctor 40: `fx.backpressureCapacityFile()` checked an hour ago: `heavy 2, light 2, agents by backpressure: every signal clear at the check (normal, checked <HH:MM>)`; the same with `inputs.backpressure.failed` ['swap']: `... held back at the check (swap) (...)`; `fx.machineCapacityFile()` (96): `heavy 2, light 2, agents by backpressure (normal, checked <HH:MM>)`; a 3.4.0 record keeps `heavy 2, light 1, agents 1 (busy, checked <HH:MM>)`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty; roadmap-reconcile
  E2E1 before `trd finalize`; the org-awareness CLI1 flake).
- `aof-tools resources limits` against a temp HOME with `AOFORGE_RESOURCES_NO_REFRESH=1` prints the fallback line;
  the SUMMARY quotes case 1's block as printed.
- CLAUDE.md character count before and after, both in the SUMMARY.
</verification>

<success_criteria>
- RES-45: `resources limits` and doctor 40 explain backpressure in plain words; RESOURCES.md, the references, user
  guide, README, site, help, CHANGELOG and CLAUDE.md describe it; `agents_total`'s meaning is documented for readers.
- RES-46: case 7, other sessions' waiters shown machine-wide and the caller's own agents marked as its own.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/98-agent-backpressure/98-04-SUMMARY.md` via `aof-tools summary post`,
with case 1's block as printed and the CLAUDE.md counts. Executors: scoped tests through `~/.local/bin/heavy
--light`; one full `~/.local/bin/heavy npm test` at the end under the load rule; no subagents.
</output>
