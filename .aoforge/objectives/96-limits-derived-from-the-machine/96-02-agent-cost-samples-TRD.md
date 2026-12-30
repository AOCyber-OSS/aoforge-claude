---
objective: 96-limits-derived-from-the-machine
trd: "02"
type: tdd
wave: 2
depends_on: ["96-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
  - plugins/aoforge/hooks/track-agents.js
  - plugins/aoforge/hooks/track-agents.test.js
autonomous: true
requirements: [RES-32, RES-37]
must_haves:
  truths:
    - "At SubagentStart and SubagentStop, with CLAUDE_PID set, track-agents samples the RSS of that Claude process tree with one ps call, leaving out every live slot holder's subtree"
    - "A stop sample's per-agent cost is (tree RSS now - the session's tree RSS when its first running agent started) / agents running, and is appended to history/agents-YYYY-MM.jsonl"
    - "The cost is the p90 of stop samples from the last 14 days once there are 5, else default_agent_mem_gib (1 GiB), and says which; a default_agent_mem_gib that is not a number > 0 is ignored with a reason"
    - "Without CLAUDE_PID, or when the pid's session file names another session, or when ps fails, nothing is sampled and the registry still updates as before"
    - "One session's base and samples are never used for another session; the cost pools every session's samples"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs
      provides: "sessionTreeRss, takeSample, perAgentBytes, agentCostStats, agentCost"
    - path: plugins/aoforge/hooks/track-agents.js
      provides: "samples around SubagentStart and SubagentStop, one agents history line each"
    - path: plugins/aoforge/aoforge/bin/lib/resources/history.cjs
      provides: "the agents stream"
  key_links:
    - from: "hooks/track-agents.js"
      to: "agent-cost.cjs takeSample + agents.cjs onStart/onStop"
      via: "sample first, then the registry update under the session lock, then appendHistory('agents', ...)"
      pattern: "takeSample|appendHistory\\('agents'"
    - from: "agents.cjs onStart"
      to: "registry rss_base"
      via: "set only when a new agent joins a registry with no running agents"
      pattern: "rss_base"
---

# TRD 96-02: The per-agent cost, measured from the session's own memory

<objective>
Learn what one subagent costs on this machine instead of assuming it. Each time a subagent starts or stops, the
tracker hook samples the RSS of its Claude process tree (one `ps`, about 25 ms), keeps the session's memory with no
agents running as a base in the session's registry, and records a per-agent sample when an agent stops. The cost is
the p90 of the last 14 days' samples once there are 5, stored and summarised like the jobs' `admit_bytes`, with a
stated default of 1 GiB until then.

Purpose: RES-32 (success criterion 4), RES-37. 96-04 divides the free budget by this cost.
Output: `agent-cost.cjs`, the `agents` history stream, the registry's `claude_pid` and `rss_base`, sampling in
`track-agents.js`. Nothing reads the cost yet.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/resources/
├── agent-cost.cjs        ← CREATE
├── agent-cost.test.cjs   ← CREATE
├── agents.cjs            ← MODIFY (claude_pid, rss_base, onStop result)
├── history.cjs           ← MODIFY (agents stream)
└── stuck.cjs             ← MODIFY (export readClaudeSession)
plugins/aoforge/hooks/track-agents.js   ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`probe.treeRss(psText, rootPid)` walks `ps -axo pid=,ppid=,rss=` text (`probe.PS_TREE_ARGV`, RSS in KiB) from a root
and sums the tree; copy its parsing, adding a set of pids whose subtrees are skipped. Slot holders:
`listHolders(dir, {fs, isAlive})` from `slot-dirs.cjs` on `paths.heavySlotsDir` and `paths.lightSlotsDir`
(`{pid, alive, ...}`). `stuck.cjs` has `readClaudeSession(fs, dir, pid)` (the session file only when its `pid`
field equals the pid in its name); export it and reuse it. The job history line the runner appends is the model for
a sample line: `appendHistory('jobs', {schema: 1, at, label, kind, peak_rss_bytes, ...}, {paths, fs, now})`.
`history.jobStats` uses `percentile(sorted, p)` (nearest rank) and `minSamples` 5; reuse `percentile`.
`agents.cjs` `update(o, change)` returns `change`'s result when it is not `undefined`, so an `onStop` change can
return an object. track-agents.js today:
```js
case 'SubagentStart':
  return agents.onStart({ ...base, agentId: input.agent_id, agentType: input.agent_type, transcriptPath: input.transcript_path });
case 'SubagentStop':
  return agents.onStop({ ...base, agentId: input.agent_id });
```
93-RESEARCH: Claude Code sets `CLAUDE_PID` ("its own process ID") in Bash children and hook commands (2.1.214+);
subagents run inside the Claude process, so their memory shows in its tree.
</codebase_examples>

<anti_patterns>
- No `ps` call without `CLAUDE_PID`: a spawned hook in a test (no CLAUDE_PID) must never read the real process table.
  No walk up from `process.ppid` either.
- No sample from another session: the base lives in the session's own registry; a session file naming another session
  skips the sample.
- No sampling inside the registry lock: take the sample first, then update the registry, then append the history line.
- No generated samples: `AGENT_SAMPLES_A`/`_B` are literal MiB lists.
- The sample never blocks or fails the hook: every sampling problem is a skip with a reason; only a history write
  error prints the hook's one stderr line.
- No captured exec: `agent-cost.cjs` and `track-agents.js` default `exec` to
  `(cmd, args, o) => require('<lib>/probe.cjs').realExec(cmd, args, o)`, looked up when a sample runs (as
  `probe.withDefaults` does), so `fx.forbidRealExec()` covers them.
- No test leans on `process.env`: a suite started from a Claude Code Bash carries a real `CLAUDE_PID` and
  `CLAUDE_CODE_SESSION_ID`. Every in-process `run(...)` passes `env` explicitly, and every spawned hook gets an env
  built from literals (PATH and HOME), never `{...process.env}`.
</anti_patterns>

<error_recovery>
- If a SubagentStop payload in a test has no matching SubagentStart (an agent started before this change), there is
  no `rss_base`: the stop line has `per_agent_bytes: null`, which is expected, not a defect.
- If track-agents.test.js case 16 (spawned, no CLAUDE_PID) starts writing an agents history file, the hook is
  sampling without CLAUDE_PID: fix the guard, never the test.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (P-35)
@plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
@plugins/aoforge/hooks/track-agents.js
@plugins/aoforge/aoforge/bin/lib/resources/history.cjs
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (treeRss, PS_TREE_ARGV)
@plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs (readClaudeSession)
</context>

<gotchas>
- `SubagentStart` also fires for a resumed agent and for each message an in-process teammate handles; only an
  `onStart` that adds a new agent to a registry with no agents sets the base. Pending reservations do not count as
  agents.
- `SubagentStop` fires for internal agents (empty type) and for ids never seen; `onStop` returns false for them and
  nothing is sampled.
- `fx.SESSION_A.claudePid` is `process.pid` and `fx.SESSION_B.claudePid` is `process.ppid`: real, live pids, so
  isAlive checks pass; their fake ps rows come from the fixture, never from the real `ps`.
- The base ages with the session (its own context grows while agents run); accept that drift (P-35) and do not add a
  base expiry.
- Units: samples are bytes in history; the fixtures speak MiB (`* 1048576`).
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders: Claude process trees, sample lines, registries</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Hand-built, literal defaults:
- `claudeTreePs({claudePid, claudeMiB = 450, rows = []})` -> `psText` text: the Claude row (ppid 1) plus `rows`
  (`{pid, ppid, mib}`), plus two unrelated rows (pid 900, 901 under ppid 1, 5000 MiB each) that must never count.
- `SAMPLE_TREE_A` (frozen): Claude `SESSION_A.claudePid` 450 MiB; mcp 50 MiB and two tools 60 + 40 MiB under it; a
  slot holder (aof-slot pid 7101, 30 MiB) under a tool, with its job pid 7102 at 2048 MiB.
- `agentSample(overrides)` -> one agents history line: `{schema: 1, at: '2026-12-28T12:40:00.000Z', event: 'stop',
  session_id: SESSION_A.id, agent_id: 'a1', agent_type: 'general-purpose', claude_pid: SESSION_A.claudePid,
  tree_rss_bytes: 1300 MiB, excluded_rss_bytes: 0, running: 2, base_bytes: 500 MiB, per_agent_bytes: 400 MiB}`.
- `AGENT_SAMPLES_A` = per-agent MiB `[317, 430, 563, 389, 625]`, `AGENT_SAMPLES_B` = `[702, 455, 288]`;
  `agentSampleLines(sessionId, mibList, {at})` -> stop lines from such a list.
- `agentRegistry({sessionId, agents = {}, pending = [], claude_pid = null, rss_base = null, transcript_dir = null})`
  and `writeAgentRegistry(stateDir, reg)` (writes `agents/<id>.json`). 96-03 reuses both.
Add a case to `resource-fixtures.test.cjs`: `SAMPLE_TREE_A` parses with `probe.treeRss` to 2678 MiB from the Claude
pid (everything, holder included), and the unrelated rows are outside it.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs` exits 0</verify>
  <done>The builders exist; the fixture case went RED (missing export) then GREEN.</done>
  <recovery>If `probe.treeRss` disagrees with 2678 MiB, fix the fixture rows (ppid links), not treeRss.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: agent-cost.cjs and the agents history stream</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agent-cost.cjs, plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs</files>
  <action>
Test list cases 1-8 and 8b, one at a time.
- `history.cjs`: `STREAMS` gains `agents`; `FILE_RE` becomes `/^(capacity|jobs|agents)-(\d{4})-(\d{2})\.jsonl$/`;
  the error text lists the three streams.
- `stuck.cjs`: add `readClaudeSession` to `module.exports` (no other change).
- `agent-cost.cjs` (header comment naming TRD 96-02 and P-35), all seams injected:
  ```
  sessionTreeRss(psText, claudePid, excludePids)  -> {tree_rss_bytes, excluded_rss_bytes} | null
  takeSample({env, sessionId, home, fs, exec, isAlive, now, paths})
      claudePid = integer CLAUDE_PID > 1, else {skipped: 'no CLAUDE_PID'}            (no exec call)
      session file for claudePid exists and names another session
          -> {skipped: 'CLAUDE_PID belongs to session <first 8 of its id>'}           (no exec call)
      exec('ps', PS_TREE_ARGV, {timeout: 2000}); failure -> {skipped: 'ps failed: <reason>'}
      exclude = live holder pids of both slot dirs; tree null -> {skipped: 'claude pid not running'}
      -> {claude_pid, tree_rss_bytes, excluded_rss_bytes, at: ISO(now)}
  perAgentBytes({tree_rss_bytes, base_bytes, running}) -> max(0, tree - base) / running | null
  agentCostStats(records, {days = 14, minSamples = 5, now}) -> {n, p50, p90, sessions: {<id>: n}}
      (stop lines with finite per_agent_bytes >= 0 only; p50/p90 null under minSamples)
  agentCost(stats, config) -> {bytes, source: 'samples' | 'default', n, needed: 5, ignored?}
      default: config.default_agent_mem_gib * GiB (1 GiB from 96-01's RESOURCE_DEFAULTS)
      a value that is not a finite number > 0 (0, -1, "1", null) is ignored like 96-01's ceilingOf:
      RESOURCE_DEFAULTS.default_agent_mem_gib is used and
      ignored = 'default_agent_mem_gib <JSON value> is not a number > 0'
  ```
  `exec` defaults to the run-time `probe.realExec` lookup (anti-patterns).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` exits 0</verify>
  <done>Cases 1-8 and 8b pass with RED evidence; agent-cost.test.cjs installs `fx.forbidRealExec()` at the top and ends with a case asserting no case called the real exec.</done>
  <recovery>If listHolders on a temp home's empty slot dirs throws, treat a missing dir as no holders (as probe.readSlots does).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The registry's base and the tracker's samples</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agents.cjs, plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs, plugins/aoforge/hooks/track-agents.js, plugins/aoforge/hooks/track-agents.test.js</files>
  <action>
Test list cases 9-14, one at a time.
- `agents.cjs`: `onStart(o)` and `onStop(o)` accept optional `claudePid` (integer, stored as `reg.claude_pid`) and
  `sample` (`{tree_rss_bytes, at}`). `onStart` sets `reg.rss_base = {bytes, at}` only when it adds a new agent to a
  registry whose `agents` was empty. `onStop` of a known agent returns `{removed: true, running: <agents before the
  removal>, rss_base: reg.rss_base || null}`. The registry schema stays 1; the header comment lists the new fields.
- `track-agents.js` `run(input, opts)`: new seams `opts.exec`, `opts.isAlive`, `opts.now`. For SubagentStart and
  SubagentStop: `sample = takeSample(...)` first (skips are silent), then the registry call with `claudePid` and
  `sample`, then, when a sample was taken and the registry changed, one `appendHistory('agents', line)`: start lines
  carry `running` (agents after the add) and the base; stop lines carry `running`, `base_bytes` and
  `per_agent_bytes = perAgentBytes(...)` (null without a base). `opts.exec` defaults to the run-time
  `probe.realExec` lookup. The header comment says what is sampled and when.
- `track-agents.test.js`: `const realExecGuard = fx.forbidRealExec();` at the top and a last case `no test in this
  file called the real exec` (`assert.deepEqual(realExecGuard.calls, [])`), as resources-cli.test.cjs does. Every
  in-process `run(...)` passes `env` (cases 11-14 a literal `{CLAUDE_PID: String(fx.SESSION_A.claudePid)}` or `{}`);
  the spawned cases keep their literal `{PATH, HOME}` env.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/track-agents.test.js plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>Cases 9-14 pass with RED evidence; existing agents, track-agents, gate-agents and agents-cap E2E cases pass unchanged; the full suite fails only on the known base failures.</done>
  <recovery>If an existing test asserts `onStop(...) === true`, change it to a truthy check and name it in the SUMMARY.</recovery>
</task>

</tasks>

## Test list

1. `sessionTreeRss(SAMPLE_TREE_A, A pid, {7101})`: tree 600 MiB (450 + 50 + 60 + 40), excluded 2078 MiB (7101 and 7102); with an empty exclude set 2678 MiB; an unknown pid gives null; the two unrelated 5000 MiB rows never count.
2. `takeSample` with `env.CLAUDE_PID` = A's pid, no session file, a live holder 7101 in the temp home's heavy slot dir (isAlive fake true for 7101) and `fakeExec` answering ps with `SAMPLE_TREE_A`: one ps call with `PS_TREE_ARGV`; result `{claude_pid, tree_rss_bytes: 600 MiB, excluded_rss_bytes: 2078 MiB, at}`.
3. Edge: no `CLAUDE_PID`, `'abc'` or `'1'`: `{skipped: 'no CLAUDE_PID'}` and zero exec calls; ps exits 1: `{skipped: 'ps failed: ...'}`; pid absent from the table: `{skipped: 'claude pid not running'}`.
4. Isolation: `CLAUDE_PID` = A's pid while `<home>/.claude/sessions/<that pid>.json` names session B, payload session A: `{skipped: 'CLAUDE_PID belongs to session bbbbbbbb'}`, zero exec calls; the same file naming A samples normally.
5. `perAgentBytes`: 1300 / base 500 / running 2 -> 400 MiB; tree 400 below base 500 -> 0; base null -> null; running 0 -> null.
6. History: `appendHistory('agents', agentSample())` writes `agents-2026-12.jsonl`; `readHistory('agents')` returns it; `pruneHistory` removes an `agents-2026-08.jsonl` (ended over 90 days before 2026-12-28) and keeps `agents-2026-11.jsonl`; `readHistory('nope')` throws naming capacity, jobs and agents.
7. `agentCostStats` over `agentSampleLines(A, AGENT_SAMPLES_A)` + `agentSampleLines(B, AGENT_SAMPLES_B)`: n 8, p50 430 MiB, p90 702 MiB, sessions `{A: 5, B: 3}`; a start line, a stop line with `per_agent_bytes: null` and a sample 15 days old are left out.
8. `agentCost`: the 8 samples -> `{bytes: 702 MiB, source: 'samples', n: 8, needed: 5}`; A's 4 newest only -> `{bytes: 1 GiB, source: 'default', n: 4, needed: 5}`; `default_agent_mem_gib: 2` -> 2 GiB.
8b. Bad setting: `default_agent_mem_gib` 0, -1, `"1"` or null -> 1 GiB (the RESOURCE_DEFAULTS value) with `ignored: 'default_agent_mem_gib -1 is not a number > 0'` (the JSON text of each value); with 5 or more samples the setting is not consulted and nothing is ignored.
9. Registry: `onStart` (agent a1, sample 500 MiB, claudePid A) on a registry holding only a pending reservation sets `rss_base {bytes: 500 MiB, at}` and `claude_pid`; a second agent's onStart (sample 900 MiB) keeps the 500 base; a resumed a1 changes nothing.
10. `onStop` of a1 with two running returns `{removed: true, running: 2, rss_base: {bytes: 500 MiB, ...}}`; an unknown id returns false and leaves the file byte-identical.
11. Tracker in process (`run(payload, {home, env: {CLAUDE_PID: A pid}, exec, isAlive})`, exec returning 500, 900, then 1300 MiB trees): Start a1, Start a2, Stop a1 -> three agents history lines; the stop line has `running 2`, `base_bytes` 500 MiB, `per_agent_bytes` 400 MiB.
12. No `CLAUDE_PID`: Start and Stop update the registry exactly as before, zero exec calls, no `agents-*.jsonl`; the spawned hook (track-agents.test.js case 16, env PATH and HOME only) still prints nothing and writes no agents history.
13. Failure: ps exiting 1 -> registry updated, no sample line, no stderr; history dir replaced by a file -> registry updated and exactly one stderr line `[aoforge] track-agents: ...`.
14. Isolation: B's registry has base 300 MiB and B's own claude pid; A's Stop computes from A's 500 base only; B's hook calls never change A's registry (bytes and mtime); the two sessions' stop lines carry their own `session_id` and `claude_pid`, and `agentCostStats` counts them per session while pooling the cost.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agent-cost.test.cjs plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/track-agents.test.js</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty).
- No test called the real `ps`: agent-cost.test.cjs and track-agents.test.js both end with the `forbidRealExec`
  check, no in-process call reads `process.env`, and the spawned hook cases run without `CLAUDE_PID`. No file under the real `~/.claude/aoforge/state/resources/` changed (compare `ls -l`
  before and after; read only).
</verification>

<success_criteria>
- RES-32: per-agent samples from the session's own Claude tree, p90 of 14 days at n >= 5, a stated 1 GiB default.
- RES-37: cases 4 and 14: one session's base, pid and samples are never another's; the cost pools all of them.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-02-SUMMARY.md` via
`aof-tools summary post`, with one start and one stop history line from case 11 as written. Executors: scoped tests
through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under the load rule; no
subagents.
</output>
