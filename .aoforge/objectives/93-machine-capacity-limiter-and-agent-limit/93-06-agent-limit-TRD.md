---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "06"
type: tdd
wave: 4
depends_on: ["93-01", "93-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
  - plugins/aoforge/hooks/track-agents.js
  - plugins/aoforge/hooks/track-agents.test.js
  - plugins/aoforge/hooks/gate-agents.js
  - plugins/aoforge/hooks/gate-agents.test.js
  - plugins/aoforge/hooks/hooks.json
  - CLAUDE.md
autonomous: true
requirements: [RES-07, RES-09]
must_haves:
  truths:
    - "A PreToolUse hook on the Agent tool denies a new subagent from the main conversation when the session already runs as many subagents as `agents_per_session` allows, naming the count, the limit, the capacity check's time and reason"
    - "Running subagents are counted per session from SubagentStart (add), SubagentStop and a `completed` PostToolUse(Agent) (remove), with a reservation at PreToolUse so two Agent calls in one message cannot both pass"
    - "Entries are pruned when the subagent's transcript has not been written for `stale_agent_minutes`, when its meta says finished, after 24 h, and down to the number of running `subagent` background tasks a Stop hook reports"
    - "Another session's agents never count against this session's limit, and a subagent's own Agent call (agent_id set) is never gated"
    - "With `resources.enabled: false`, an unreadable registry or no capacity file, the gate fails open or uses Mark's default of 1 as 93-CONTEXT says"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
      provides: "reserve, onStart, onStop, onPostAgent, reconcile, liveCount (per-session registry under state/resources/agents/)"
      min_lines: 140
    - path: plugins/aoforge/hooks/gate-agents.js
      provides: "PreToolUse(Agent|Task) gate; exports main()"
    - path: plugins/aoforge/hooks/track-agents.js
      provides: "SubagentStart, SubagentStop, PostToolUse(Agent|Task), Stop tracker; exports main(); never blocks"
  key_links:
    - from: "hooks.json"
      to: "gate-agents.js and track-agents.js"
      via: "PreToolUse matcher ^(Agent|Task)$; SubagentStart; SubagentStop; PostToolUse ^(Agent|Task)$; Stop"
      pattern: "gate-agents.js"
    - from: "gate-agents.js"
      to: "capacity.readCapacity limits.agents_per_session"
      via: "the limit the hourly check derived"
      pattern: "agents_per_session"
---

# TRD 93-06: Agents per session

<objective>
Enforce the capacity check's subagent limit per session. `agents.cjs` keeps each session's running subagents;
`track-agents.js` feeds it from SubagentStart, SubagentStop, PostToolUse(Agent) and Stop; `gate-agents.js` denies an
Agent call from the main conversation once the session is at its limit.

Purpose: RES-07 (Mark: "Agent per session should be similar", more when idle, one when busy) and RES-09 isolation.
Mark's interim rule of 12-28 is one background subagent per session; the check now sets the number.
Output: `lib/resources/agents.cjs`, `hooks/track-agents.js`, `hooks/gate-agents.js`, tests, hooks.json and CLAUDE.md.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
A standalone hook with an exported `main()` and fail-open shape, as `hooks/gate-skill-requires.js` and
`hooks/verify-commits.js` do: read stdin with `fs.readFileSync(0, 'utf8')`, parse JSON in a try, `process.exit(0)` on
anything unexpected, write one JSON object to stdout for a decision:
```js
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
```
A hook requires runtime code by relative path: `require(path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources', 'agents.cjs'))`
(see how `hooks/gate-interactive.js` requires `interactive-commands.cjs`).

hooks.json shape (copy an existing entry; every command is `node ${CLAUDE_PLUGIN_ROOT}/hooks/<file>.js`):
```json
{ "matcher": "^(Agent|Task)$", "hooks": [ { "type": "command", "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/gate-agents.js" } ] }
```
SubagentStart is a new event key in hooks.json. Existing SubagentStop, Stop and PostToolUse arrays gain one entry
each (append; do not reorder the existing ones).
</codebase_examples>

<anti_patterns>
- `track-agents.js` must never print a decision or exit 2: SubagentStop/Stop decisions belong to other hooks
  (verify-commits, gate-executor-stop, auto-continue). Exit 0, no stdout.
- Do not read `agent-<id>.meta.json` as the only liveness signal (6 of 43 lack `finished` after ending,
  93-RESEARCH section 1); transcript mtime is the primary staleness signal, `finished: true` only a fast prune.
- Do not suggest in the deny text that the model raise its own limit; name `aof-tools resources limits` (to see why).
- No reads of another session's registry file in the gate.
</anti_patterns>

<error_recovery>
- Parallel hook processes write the same registry: guard read-modify-write with a mkdir lock
  `agents/<session_id>.lock` (retry 25 ms, give up after 500 ms and fail open; remove a lock older than 5 s).
- If `hook-inventory.test.cjs` fails, add the two CLAUDE.md bullets (Task 3).
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (P-11, D-RES-11)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (section 1: Agent tool, SubagentStart/Stop, Stop background_tasks, transcript layout)
@plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js (93-01)
@plugins/aoforge/hooks/gate-skill-requires.js (PreToolUse hook house style)
@plugins/aoforge/hooks/hooks.json
@plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs (what CLAUDE.md must list)
</context>

<research_context>
- In interactive sessions every Agent call from the main conversation starts in the background (fork mode on by
  default), so "running subagents" is the right count; PostToolUse(Agent) reports `async_launched` or `completed`.
- SubagentStart cannot block; it fires on resume and for teammates too: adding an id twice is a no-op.
- SubagentStop also fires for internal agents (empty `agent_type`): removing an unknown id is a no-op.
- Stop's `background_tasks` is absent when the registry is unreachable: no reconciliation then. Ids may not equal
  agent ids: reconcile by count, dropping the least recently active entries.
- Subagent transcript: `<dirname(transcript_path)>/<session_id>/subagents/agent-<agent_id>.jsonl`.
</research_context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: agents.cjs registry</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agents.cjs, plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs</files>
  <action>
Fixtures: 93-01 `makeResourceHome`, `writeTranscriptLayout`, `SESSION_A`, `SESSION_B`. Cases 1-8 one at a time.

Registry file `agents/<session_id>.json`: `{schema: 1, session_id, transcript_dir, agents: {<id>: {type, started_at,
last_event_at}}, pending: [{tool_use_id, at}]}`. All functions take `{paths, fs, now}` and a session id; each write is
lock-guarded (error_recovery) and atomic (tmp + rename).
- `reserve({sessionId, toolUseId, transcriptPath})` -> appends a pending entry (records `transcript_dir` =
  `dirname(transcriptPath)` when given).
- `onStart({sessionId, agentId, agentType, transcriptPath})` -> adds or refreshes the agent; removes the OLDEST pending
  entry.
- `onStop({sessionId, agentId})` -> removes the agent (unknown id: no-op).
- `onPostAgent({sessionId, status, agentId})` -> `completed` removes; `async_launched` adds when absent.
- `reconcile({sessionId, backgroundTasks})` -> when `backgroundTasks` is an array: `running` = entries with
  `type === 'subagent'` and `status` not in `completed|failed|killed|stopped|cancelled|done`; drop agents with the
  oldest activity (transcript mtime, else `last_event_at`) until the count equals `running`; clear `pending`.
- `liveCount({sessionId, staleMinutes = 180})` -> prunes (and saves) agents whose transcript file exists with mtime
  older than `staleMinutes`, whose `agent-<id>.meta.json` has `finished: true`, or that started over 24 h ago, and
  pending entries older than 120 s; returns `{count: agents + pending, agents: [...], pending: n}`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs` exits 0</verify>
  <done>Cases 1-8 pass after an observed RED.</done>
  <recovery>If the lock test is flaky, the stale-lock age is compared with real time; inject `now` into the lock helper.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: gate-agents.js and track-agents.js</name>
  <files>plugins/aoforge/hooks/gate-agents.js, plugins/aoforge/hooks/gate-agents.test.js, plugins/aoforge/hooks/track-agents.js, plugins/aoforge/hooks/track-agents.test.js</files>
  <action>
Cases 9-16 (RED, GREEN). Tests spawn each hook with a payload from `resource-hook-fixtures.js` on stdin and
`HOME` (and `AOFORGE_RESOURCES_DIR`) pointing at a fake home; they also call `main()` in-process where faster.

`gate-agents.js` (header comment: purpose, escape, fail-open rule):
- Not `tool_name` Agent/Task, or `agent_id` present (a subagent's own call), or `resources.enabled === false`
  (`resourceConfig`) -> exit 0, no output.
- `limit = readCapacity().limits.agents_per_session` (defaults to 1 when missing); `count = liveCount(session)`.
- `count >= limit` -> deny: `AOForge agent limit: this session already runs <count> subagent(s); the limit is <limit>
  (<capacity line>). Wait for one to finish (you are notified when it does), or do this work in this session. See why:
  node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`, where `<capacity line>` is `capacity check at HH:MM:
  <state>, <first reason of agents_per_session>` or `no capacity check yet: default 1`.
- Else `reserve({tool_use_id})`, exit 0 silently.
- Any thrown error -> exit 0 silently (fail open), one stderr line `[aoforge] gate-agents skipped: <message>`.

`track-agents.js`: by `hook_event_name`: SubagentStart -> `onStart`; SubagentStop -> `onStop`; PostToolUse ->
`onPostAgent({status: tool_response.status, agentId: tool_response.agentId})`; Stop -> `reconcile` with
`background_tasks`. Always exit 0, no stdout; errors to stderr only.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js` exits 0</verify>
  <done>Cases 9-16 pass after an observed RED.</done>
  <recovery>If a spawned hook reads the real home, `HOME` was not set in the child env; every spawn passes the fake home.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Register the hooks and document them</name>
  <files>plugins/aoforge/hooks/hooks.json, CLAUDE.md, plugins/aoforge/hooks/gate-agents.test.js</files>
  <action>
Case 17 first (RED: hooks.json lacks the registrations), then:
- hooks.json: PreToolUse `{matcher: "^(Agent|Task)$", hooks: [gate-agents.js]}` (insert after the `Skill` entry);
  new `SubagentStart: [{hooks: [track-agents.js]}]`; append track-agents.js to the existing SubagentStop hooks list,
  to the Stop hooks list (after todo-sync.js, before inject-handoff-results.js), and a PostToolUse entry
  `{matcher: "^(Agent|Task)$", hooks: [track-agents.js]}`.
- CLAUDE.md `### Hooks`: under **Enforcement** one bullet
  `- gate-agents.js — PreToolUse(Agent); denies a subagent above the session's capacity-derived limit (objective 93). Off with resources.enabled false.`
  and under **Observability** one bullet
  `- track-agents.js — SubagentStart/SubagentStop/PostToolUse(Agent)/Stop; counts each session's running subagents for gate-agents.`
  Keep each to one line (context-budget cap).
Then run `hook-inventory.test.cjs`, `context-budget.repo.test.cjs` and doctor check 12's test.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` exits 0</verify>
  <done>Case 17 passes; inventory and context-budget tests green.</done>
  <recovery>If context-budget fails, shorten the two bullets rather than removing other text.</recovery>
</task>

</tasks>

## Test list

1. `onStart` adds agent `a1` for SESSION_A and consumes one pending reservation; a second `onStart` for `a1` keeps one entry.
2. `onStop` removes `a1`; `onStop` of an unknown id and of an empty-type internal agent changes nothing.
3. `onPostAgent` with `completed` removes; with `async_launched` for an unseen id adds it.
4. `liveCount` prunes an agent whose transcript mtime is 200 minutes old and keeps one written 5 minutes ago; an agent with `finished: true` meta is pruned.
5. `liveCount` counts pending reservations younger than 120 s and drops older ones.
6. `reconcile` with two registry agents and one running `subagent` background task drops the least recently active; with `background_tasks` absent nothing changes; `shell` tasks are not counted.
7. Isolation: SESSION_B's three agents live in B's file; `liveCount(A)` is 0 and A's writes never touch B's file.
8. Lock: a lock dir older than 5 s is removed and the write proceeds; a fresh lock held past 500 ms makes the call give up without corrupting the file.
9. Gate, limit 1, no agents -> exit 0, no output, one pending reservation written.
10. Gate, limit 1, one running agent -> deny JSON whose reason has `already runs 1 subagent`, `the limit is 1` and the capacity check's time.
11. Two gate runs for the same session before any SubagentStart (one message, two Agent calls) with limit 1 -> the first passes, the second is denied.
12. Gate with `agent_id` in the payload (a subagent calling Agent) -> exit 0, nothing written.
13. Isolation: session B at its limit does not stop session A's Agent call; A's deny names A's count only.
14. Gate with no capacity file uses the default 1; with an idle capacity of 3 allows a third agent; `resources.enabled: false` never denies.
15. Gate fails open on a corrupt registry file (exit 0, stderr `gate-agents skipped`).
16. track-agents: SubagentStart -> registry has the agent; SubagentStop -> removed; Stop with `background_tasks: []` -> registry emptied; every run exits 0 with empty stdout.
17. hooks.json registers gate-agents.js on `^(Agent|Task)$` and track-agents.js on SubagentStart, SubagentStop, PostToolUse `^(Agent|Task)$` and Stop; every existing entry is unchanged and in its old order.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `node -e "const h=require('./plugins/aoforge/hooks/hooks.json').hooks; console.log(Object.keys(h).join(','))"` lists SubagentStart.
- `git diff plugins/aoforge/hooks/hooks.json` shows only additions.
</verification>

<success_criteria>
- RES-07: the session's subagent count is held at the capacity-derived limit at the only point that can refuse one.
- RES-09: per-session registries; one session's agents never limit another.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-06-SUMMARY.md` via
`aof-tools summary post`, quoting the deny text. Executors: scoped tests through `~/.local/bin/heavy --light`; tests
never read the real `~/.claude/projects`; no subagents.
</output>
