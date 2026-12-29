---
objective: 95-resource-stalemates-and-soak-fixes
trd: "08"
type: tdd
wave: 8
depends_on: ["95-07"]
files_modified:
  - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
  - plugins/aoforge/hooks/agents-cap.e2e.test.js
autonomous: true
requirements: [RES-26, RES-27]
must_haves:
  truths:
    - "With an idle machine (agents_per_session 3, derived by the real capacity rule), a session running three subagents is refused a fourth by the real gate-agents.js process, and the refusal names the count, the limit and the capacity reason"
    - "After one SubagentStop the next Agent call is allowed; an override `agents_per_session=2` refuses the third and names the override's setter"
    - "Another session's subagents never count, and a subagent's own Agent call is never gated"
    - "The refusal is a valid PreToolUse deny on stdout with exit code 0"
  artifacts:
    - path: plugins/aoforge/hooks/agents-cap.e2e.test.js
      provides: "the agents-per-session refusal, end to end through track-agents.js and gate-agents.js processes"
    - path: plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
      provides: "runHookProcess, idleMachineScenario, busyMachineScenario, capacityFromScenario"
  key_links:
    - from: "agents-cap.e2e.test.js"
      to: "hooks/gate-agents.js + hooks/track-agents.js"
      via: "spawned as Claude Code runs them: JSON payload on stdin, HOME = temp home"
      pattern: "gate-agents\\.js|track-agents\\.js"
    - from: "agents-cap.e2e.test.js"
      to: "capacity.cjs runCheck"
      via: "the capacity file comes from the real rule on a fake machine, not a hand-written limit"
      pattern: "runCheck\\("
---

# TRD 95-08: The agents-per-session refusal, proven end to end

<objective>
Exercise the one part of objective 93 the soak never reached: the refusal of a subagent above the session's limit.
93's unit tests build the registry directly; this TRD drives the real hook processes in the order Claude Code runs
them (PreToolUse(Agent) -> SubagentStart -> ... -> SubagentStop), with the limit derived by the real capacity rule on
a fake idle machine, until the gate says no at the cap.

Purpose: RES-26 (soak finding 7: "Not yet exercised: the agents-per-session refusal"; Mark 12-29: "A refusal test for
gate-agents at the cap"), RES-27.
Output: one E2E test file and its fixture helpers. No production change is expected.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
gate-agents.js decision order: not Agent/Task or `agent_id` set -> allow; `AOFORGE_SKIP_AGENT_GATE=1` or
`resources.enabled` false -> allow; `count >= limit` -> deny; else allow with one reservation. The deny:
```js
{ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: `AOForge agent limit: this session already runs ${count} subagent(s); the limit is ${limit} (${capacityLine(rc)}). ...` } }
```
gate-agents.test.js spawns the hook like this (HOME is the temp home, PATH kept for node):
```js
spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env: { PATH: process.env.PATH, HOME: h.home }, encoding: 'utf-8', timeout: 20000 })
```
Payload builders in `hooks/__fixtures__/resource-hook-fixtures.js`: `agentPayload`, `postAgentPayload`,
`subagentStartPayload`, `subagentStopPayload`, `stopPayload`, `writeTranscriptLayout(projectsDir, sessionId, agents)`.
`capacity.runCheck({home, env, exec, platform, cpus, now})` takes a reading through the injected exec and writes
capacity.json; `max_agents_per_session` defaults to 3.
</codebase_examples>

<anti_patterns>
- No hand-written `agents_per_session` in a capacity file for the cap cases: the limit must come from `runCheck` on the
  fake machine, so the test covers the rule and the gate together.
- No real `sysctl`/`ps`/`vm_stat`: `runCheck` runs in the test process with `fakeExec` and `platform: 'darwin'` (the
  same on a Linux CI runner, which has no such tools).
- No registry written by hand: every entry comes from a spawned track-agents.js or gate-agents.js.
</anti_patterns>

<error_recovery>
- If the E2E finds a real defect (for example, a reservation never converted by SubagentStart, so the count is off by
  one), stop, write a focused RED unit case in the owning test file (`agents.test.cjs`, `gate-agents.test.js` or
  `track-agents.test.js`), fix it in the owning module, and record it as a Rule 1 deviation with the files touched.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (RES-26)
@plugins/aoforge/hooks/gate-agents.js
@plugins/aoforge/hooks/track-agents.js
@plugins/aoforge/hooks/gate-agents.test.js
@plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
@plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
</context>

<gotchas>
- The behaviour exists, so a new case may pass at once. TDD evidence for each case: run it once against a deliberately
  broken gate (for example `count >= limit` changed to `count > limit` in a scratch edit), capture the failure, revert,
  then run it green. Record both runs (command, exit code) in the SUMMARY; never commit the broken edit.
- Subagent liveness is the transcript mtime (`stale_agent_minutes`): lay out fresh transcripts with
  `writeTranscriptLayout` under the temp home's `.claude/projects`, or the registry prunes the agents as stale.
- After 95-06 the busy case needs a counted warn (low free memory or swap growing), not a bare `warn`.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture helpers for spawned hooks and fake machines</name>
  <files>plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js</files>
  <action>
Hand-built helpers (literal readings, no generated data), each with a direct use in Task 2:
- `runHookProcess(hookFile, payload, {home, env = {}})` -> `{status, stdout, stderr, json}` (`json` = parsed stdout or
  null), spawned as in gate-agents.test.js.
- `idleMachineScenario()` -> `makeScenario` answers for an idle Mac: `sysctlText({levelPct: 70, pressure: 1, load:
  [1.0, 1.2, 1.5], swapUsedMiB: 2048})`, `vmStatText()`, `docker` exiting 1 (`Cannot connect to the Docker daemon`),
  `ps` answering an empty table. `busyMachineScenario()` -> `levelPct: 18, pressure: 2` (a counted warn).
- `capacityFromScenario(home, scenario)` -> `capacity.runCheck({home, env: {}, exec: fakeExec(scenario),
  platform: 'darwin', cpus: () => 10, now: () => Date.now()})`, returning the record. The real clock on purpose: the
  spawned gate-agents.js ages capacity.json with `Date.now()`, and a fixed past time would read as over 24 h old and
  fall back to the default limit of 1. `runCheck` is called without `kind`, so it takes the light reading: it never
  runs `du` or `docker system df`, which is why the scenarios answer neither.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js` exits 0 (the helpers break nothing that imports the fixture)</verify>
  <done>The helpers exist; `capacityFromScenario` on `idleMachineScenario()` gives `agents_per_session` 3 and state idle, on `busyMachineScenario()` 1 and busy (asserted as the first lines of case 1 and case 7).</done>
  <recovery>If the idle scenario derives state `normal` (load or waiters), lower the load literal; do not loosen the rule.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The refusal at the cap, end to end</name>
  <files>plugins/aoforge/hooks/agents-cap.e2e.test.js</files>
  <action>
Cases 1-9, one at a time, each with the broken-gate RED evidence from the gotchas. Each case: a temp home
(`makeResourceHome`), `capacityFromScenario`, transcripts laid out with `writeTranscriptLayout`, then for each agent
the realistic order: `runHookProcess(gate-agents.js, agentPayload({sessionId, toolUseId}))` (must allow),
`runHookProcess(track-agents.js, subagentStartPayload({sessionId, agentId}))`; the refusal is the next
`gate-agents.js` call. Assert the deny's exact shape and that the reason contains `already runs 3 subagent(s)`,
`the limit is 3` and the text gate-agents.js `capacityLine` really prints: `(capacity check at <HH:MM>: idle,
agents_per_session 3: state idle (` where `<HH:MM>` is the record's `checked_at` in local time, formatted as
gate-agents.js does. Build the expected substring from the record; never hard-code a time.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js` exits 0</verify>
  <done>Cases 1-9 pass; the SUMMARY records, per case, the broken-gate RED run and the green run.</done>
  <recovery>If spawning 20+ hook processes makes the file slow (over 30 s), share one temp home per case group rather than cutting cases.</recovery>
</task>

</tasks>

## Test list

1. Idle machine: `capacityFromScenario` gives agents 3 (state idle); session A's Agent calls 1-3 are allowed and each followed by a SubagentStart; the 4th Agent call is denied: exit 0, stdout `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",...}}`, reason with `already runs 3 subagent(s)`, `the limit is 3` and `capacity check at <HH:MM>: idle, agents_per_session 3: state idle (`.
2. After a SubagentStop of one agent (track-agents.js), the next Agent call is allowed.
3. Two Agent calls in one message at 2 of 3 (two PreToolUse calls before any SubagentStart): the first is allowed (its reservation counts), the second is denied.
4. Override: `capacity.writeOverride` `agents_per_session=2` by session B's id with 3 running in A -> A's next call is denied with `the limit is 2` and `override by bbbbbbbb-...`; the setter is B, the refused session is A.
5. Isolation: with A at its cap, session B (no agents) is allowed; B's three running agents never count against A (A at 2 of 3 is still allowed once more).
6. A subagent's own Agent call (`agent_id` set) at A's cap is allowed and writes nothing to A's registry.
7. Busy machine (`busyMachineScenario`, a counted warn under 95-06's rule): agents 1; the second Agent call is denied with `the limit is 1` and `capacity check at <HH:MM>: busy, agents_per_session 1: state busy (`.
8. Stop hook: with 3 registry entries but `background_tasks` listing one running subagent, a Stop payload trims the registry, and the next Agent call is allowed.
9. The escape: with `AOFORGE_SKIP_AGENT_GATE=1` in the hook's env the 4th call is allowed and nothing is written; with `resources.enabled: false` in the temp home's global-config the same.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `git diff --stat` for this TRD touches only the two listed files (plus any Rule 1 fix, named in the SUMMARY).
- No file under the real `~/.claude/aoforge/state/resources/agents/` changed during the suite (compare `ls -l` before and after; read only).
- Full-suite failures are only the known base ones (about 10); list them in the SUMMARY.
</verification>

<success_criteria>
- RES-26: the refusal at the cap is proven through the real hooks and the real capacity rule.
- RES-27: one session's agents and another session's override are attributed to their own session only.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-08-SUMMARY.md` via
`aof-tools summary post`, with the deny text from case 1. Executors: scoped tests through `~/.local/bin/heavy --light`;
one full `~/.local/bin/heavy npm test` at the end; no subagents.
</output>
