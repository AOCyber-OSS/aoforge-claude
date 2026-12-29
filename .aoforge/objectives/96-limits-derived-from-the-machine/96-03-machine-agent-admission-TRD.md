---
objective: 96-limits-derived-from-the-machine
trd: "03"
type: tdd
wave: 3
depends_on: ["96-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  - plugins/aoforge/hooks/gate-agents.js
  - plugins/aoforge/hooks/gate-agents.test.js
autonomous: true
requirements: [RES-33, RES-37]
must_haves:
  truths:
    - "machineCount sums the live agents and reservations of every session's registry, reading other sessions' files only, and skips a registry whose recorded Claude pid is gone"
    - "The light reading carries `agents: {running, by_session, sessions, dead}`: the machine count and the number of live Claude sessions, so the check knows what runs when it measures"
    - "With a capacity file that has agents_total, the gate allows an Agent call when the session runs none, or when the machine count is under agents_total and the session is under any override ceiling; otherwise it denies"
    - "The machine refusal names the machine count, the number of sessions, this session's count, agents_total and the capacity reason; a session with none running is never refused"
    - "The count and the reservation happen under one machine-wide lock, so two sessions cannot both take the last place"
    - "A capacity file without agents_total (3.4.0, or the fixed fallback) is gated per session exactly as before"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
      provides: "machineCount (read-only across sessions), admit with machineLimit and ceiling under agents/machine.lock"
    - path: plugins/aoforge/hooks/gate-agents.js
      provides: "machine-wide admission, the machine and ceiling refusal texts"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "sessionsWithAgents: several sessions' registries, one of them dead"
  key_links:
    - from: "hooks/gate-agents.js"
      to: "agents.cjs admit({machineLimit, ceiling})"
      via: "machineLimit = rc.limits.agents_total when finite"
      pattern: "agents_total"
    - from: "agents.cjs admit"
      to: "agents.cjs machineCount"
      via: "under agents/machine.lock, then the session lock"
      pattern: "machine\\.lock"
---

# TRD 96-03: The agent gate admits against the machine, not the session

<objective>
Replace the per-session agent limit with one machine-wide count. The gate adds up the running subagents and
reservations of every live session's registry and admits a new subagent while that total is under the machine's
`agents_total`; every session keeps at least one. Another session's registry is read, never written, and a session
whose Claude process has gone counts nothing.

Purpose: RES-33 (success criterion 3, the gate half), RES-37. 96-04 makes the capacity check derive `agents_total`;
until then only a capacity file that carries it (hand-built in these tests) uses the machine rule, and every real file
keeps today's per-session rule.
Output: `machineCount`, `liveSessionCount` and a machine-wide `admit` in `agents.cjs`; `reading.agents` in the light
reading (`probe.cjs`); the new admission and refusal in `gate-agents.js`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`agents.cjs` `admit(o)` today (one session lock, one file):
```js
update(o, (reg) => {
  // prune stale (transcript mtime > staleMinutes), too old (> 24 h) and finished agents; reservations > 120 s
  out.count = out.agents.length + out.pending;
  if (out.count < o.limit) { out.allowed = true; reg.pending.push({ tool_use_id: o.toolUseId || null, at }); }
});
```
`withLock(s, sessionId, fn)` takes `agents/<id>.lock` with mkdir, removes one older than `LOCK_STALE_MS` (5 s), and
throws `agent registry is locked (...)` after `LOCK_GIVE_UP_MS` (500 ms). The gate (`gate-agents.js` `run`) reads
`readCapacity`, takes `limit = rc.limits.agents_per_session` (1 when missing), calls `agents.admit`, and on deny
returns `{hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason}}`;
any error fails open with `[aoforge] gate-agents skipped: <message>`. `capacityLine(rc)` picks the reason that starts
with `agents_per_session`. 96-02 added `reg.claude_pid` and `fx.agentRegistry` / `fx.writeAgentRegistry`;
`slot-dirs.isAlive(pid)` is the liveness check (EPERM counts as alive); `fx.deadPid()` gives an exited pid.
</codebase_examples>

<anti_patterns>
- Never write another session's registry: `machineCount` applies the liveness rules in memory only. The pruning of
  your own file stays as it is.
- No new per-session number: the only ceiling in this TRD is an unexpired override `agents_per_session`
  (96-04 adds a configured `max_agents_per_session`). Do not read `config.max_agents_per_session` here: its default
  is still 3 until 96-04.
- A corrupt or unreadable registry of another session never stops admission: skip it and report it.
- Do not change any limit `deriveLimits` produces: `reading.agents` is recorded here and first used in 96-04.
</anti_patterns>

<error_recovery>
- If an existing gate-agents.test.js or agents-cap.e2e.test.js case changes outcome, the per-session path regressed
  (those capacity files have no `agents_total`): fix the code, never the test.
- Lock order is always machine lock, then session lock; track-agents takes only the session lock, so there is no
  cycle. If a test deadlocks, a path took them the other way round.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (P-36, P-37, P-39)
@plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
@plugins/aoforge/hooks/gate-agents.js
@plugins/aoforge/hooks/gate-agents.test.js
@plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs (case 7 is the per-session isolation case)
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (readLight steps, withDefaults)
</context>

<gotchas>
- Count = live agents + live reservations, in every registry (a reservation is an Agent call let through whose agent
  has not started yet). The session's own count is taken after its own pruning, as today.
- `agents/` holds `<id>.json` files and `<id>.lock` dirs, plus `machine.lock` now: read only `*.json` whose name passes
  the session-id pattern.
- A registry with no `claude_pid` (written before 96-02) counts as live; only a recorded pid that `isAlive` says is gone
  makes it dead.
- `agents_total` can be 0 (a full machine): every session still gets its first agent.
- `agents.test.cjs` case 7 ("A counts none of B's") stays true for `liveCount`; it gains one line: B's file is read by
  `machineCount` and stays byte-identical. Name that as the expected change.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builder for several sessions' registries</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs</files>
  <action>
`sessionsWithAgents(stateDir, specs, {now})`: for each spec `{sessionId, claudePid, agents: <n>, pending: <n>,
stale: <n>}` write a registry with `fx.writeAgentRegistry`: `n` agents started 5 minutes before `now`, `pending`
reservations 30 s old, `stale` agents started 25 h ago (pruned by the 24 h rule), and `claude_pid`. Returns
`{files: {<sessionId>: path}}`. Literal session ids: `SESSION_A`, `SESSION_B`, and a new frozen
`SESSION_C = {id: 'cccccccc-0000-4000-8000-00000000000c'}` whose pid each test takes from `fx.deadPid()`.
Add `agents: {running: 0, by_session: {}, sessions: 0, dead: []}` to the reading shape comment and to
`READING_DEFAULT` (the light reading gains this key in Task 2).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>The builder writes registries that `agents.liveCount` reads with the expected counts (asserted in Task 2's case 1).</done>
  <recovery>If a fixture registry fails `readRegistry`'s shape check, match `emptyRegistry`'s keys exactly.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: machineCount across every session, read only, and the reading's agent count</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agents.cjs, plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs</files>
  <action>
Test list cases 1-4 and 13-14, one at a time.
```
machineCount({paths, fs, now, isAlive, staleMinutes, skipSession}) ->
  {total, by_session: {<id>: n}, sessions: <ids with n >= 1>, dead: [<id>], unreadable: [<file name>]}
for each agents/<id>.json (id passes SESSION_RE, id !== skipSession):
  parse; bad -> unreadable, skip
  claude_pid integer and !isAlive(claude_pid) -> dead, skip
  n = agents not stale/too old/finished (same predicate as liveCount, applied in memory) + reservations <= 120 s
```
Factor the predicate out of `liveCount`/`admit` into one function both and `machineCount` use. Update the module
header: a function writes only the file of the session it is given; `machineCount` reads the others.
`liveSessionCount({paths, fs, isAlive})`: the `<home>/.claude/sessions/<pid>.json` files whose `pid` field equals the
name (`stuck.readClaudeSession`, exported in 96-02) and whose pid is alive; a missing dir is 0.
`probe.cjs` `readLight`: an `agents` step (after `queue`, inside `step()` so a failure is one `errors` entry) sets
`reading.agents = {running: total, by_session, sessions: liveSessionCount, dead}`; `withDefaults` gains an
`isAlive` seam (default `slot-dirs` `isAlive`). `readMemory` and `readFull`'s extra steps are unchanged.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0</verify>
  <done>Cases 1-4 and 13-14 pass with RED evidence; existing agents cases 1-8 pass, case 7 with its one added assertion; probe case 13 (the complete light reading) gains only the `agents` key.</done>
  <recovery>If the factored predicate changes a liveCount result, revert the factoring and duplicate the predicate; behaviour first.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Machine-wide admit and the gate's refusal</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agents.cjs, plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs, plugins/aoforge/hooks/gate-agents.js, plugins/aoforge/hooks/gate-agents.test.js</files>
  <action>
Test list cases 5-12, one at a time.
- `admit(o)` gains `machineLimit` (a finite number >= 0 switches to the machine rule), `ceiling` (integer >= 1 or
  null), `claudePid`, `isAlive`. Machine rule, under `agents/machine.lock` (same mkdir, 5 s stale, 500 ms give-up
  semantics as `withLock`) and then the session lock:
  ```
  own     = this session's live agents + reservations (after its own pruning, as today)
  machine = own + machineCount({..., skipSession: own session}).total
  allowed = own === 0 || (machine < machineLimit && (ceiling === null || own < ceiling))
  why     = own === 0 ? 'first' : allowed ? 'room' : ceiling !== null && own >= ceiling ? 'ceiling' : 'machine'
  ```
  On allow, write the reservation (and `claude_pid` when given). Return `{allowed, count: own, machine, sessions,
  machineLimit, ceiling, why}`. Without `machineLimit` the old `count < limit` path runs unchanged.
- `gate-agents.js`: `machineLimit = rc.limits.agents_total` when it is a finite number, else none (per session as
  before). `ceiling` = the unexpired override's `agents_per_session` when it is an integer, else null.
  `claudePid` from `env.CLAUDE_PID`. Deny texts (exact):
  - machine: `AOForge agent limit: the machine already runs <machine> subagent(s) across <sessions> session(s), <own>
    of them in this session; the machine limit is <agents_total> (<capacityLine>). Every session keeps at least 1.
    Wait for one to finish (you are notified when it does), or do this work in this session. See why: <SEE_WHY>`
  - ceiling: `AOForge agent limit: this session already runs <own> subagent(s); the per-session ceiling is <n>
    (override by <set_by> until HH:MM: <reason>). Wait for one ... See why: <SEE_WHY>`
  - per session (no `agents_total`): today's text, unchanged.
  `capacityLine` in the machine rule takes the reason starting with `agents_total`, else `no reason recorded`.
  Update the header's decision order.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/track-agents.test.js` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>Cases 5-12 pass with RED evidence; every existing gate-agents and agents-cap E2E case passes unchanged; the full suite fails only on the known base failures.</done>
  <recovery>If the machine lock makes an existing test slow (each admit waits), check that the lock is released in a `finally`, as `withLock` does.</recovery>
</task>

</tasks>

## Test list

1. `machineCount` over `sessionsWithAgents`: A (live pid) 2 agents, B (live pid) 3 agents + 1 reservation + 2 stale, C (dead pid) 4 agents -> `total 6, by_session {A: 2, B: 4}, sessions [A, B], dead [C]`.
2. Isolation: after case 1, B's and C's files are byte-identical with unchanged mtimes (B's stale agents are not pruned by anyone but B); `skipSession: A` gives total 4.
3. Edge: a registry without `claude_pid` counts as live; a reservation 130 s old and an agent whose meta says finished do not count; an empty `agents/` dir or none at all gives total 0.
4. Failure: B's file is `{bad` -> `unreadable: ['<B>.json']`, A and C handled as in case 1; a stray `notes.json` with a bad name is ignored.
5. `admit` machine rule, machineLimit 6, machine 6 (case 1's homes): A (2 running) denied, `why: 'machine'`, `machine 6`; session D with no registry allowed, `why: 'first'`, and the machine count becomes 7.
6. Room: machineLimit 8, A at 2 -> allowed `why: 'room'`, A's reservation written with `claude_pid`, B's file untouched; the next admit by B sees machine 7 + its own.
7. Ceiling: an override `agents_per_session=2` (as `ceiling: 2`) with machineLimit 20: A at 2 denied `why: 'ceiling'`; A at 1 allowed.
8. Edge: machineLimit 0 -> every session's first Agent call is allowed and its second denied.
9. Lock: a fresh `agents/machine.lock` dir makes `admit` throw `agent registry is locked` after 500 ms of injected sleep; one older than 5 s is removed and admission goes ahead; the lock is gone after every admit.
10. Gate, machine rule (capacity file `fx.capacityFile({checked_at: now - 30 min, limits: {agents_total: 3, agents_per_session: 1}, reasons: [..., 'agents_total 3: free 3.2 GiB (budget 3.2 - 0.0 running jobs) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 3 more + 0 running']})`), B running 2 and A running 1: A's call is denied with exactly `AOForge agent limit: the machine already runs 3 subagent(s) across 2 session(s), 1 of them in this session; the machine limit is 3 (capacity check at <HH:MM>: busy, agents_total 3: free 3.2 GiB ...). Every session keeps at least 1. ...`; session D's first call is allowed.
11. Gate, the ceiling text with an override by session B (`override by bbbbbbbb-... until HH:MM: soak`); the per-session path: a capacity file without `agents_total` keeps today's texts (existing cases 9-14 unchanged).
12. Isolation, gate: B's 3 running agents make A's machine count 3 + A's own, but A's refusal says `<own> of them in this session` with A's count only; B's registry bytes never change during A's calls; a dead session C's 4 agents never appear in any count.
13. `liveSessionCount`: session files for A's pid (alive), B's pid (alive), a dead pid, and one whose `pid` field differs from its name -> 2; no sessions dir -> 0.
14. `readLight` on a temp home holding case 1's registries and case 13's session files, with `fakeExec` for the machine: `reading.agents` = `{running: 6, by_session: {A: 2, B: 4}, sessions: 2, dead: [C]}`; with `agents/` unreadable (a file in its place) the reading completes with `agents: {running: 0, ...}` and one `errors` entry `{source: 'agents', ...}`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/track-agents.test.js</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty).
- Every case runs on temp homes from `fx.makeResourceHome()`; no case reads the real `~/.claude/aoforge/state` or the
  real `~/.claude/sessions`.
- `rg -n "machine\\.lock" plugins/aoforge/aoforge/bin/lib/resources/agents.cjs` finds the lock; `git diff --stat`
  touches only the seven listed files.
</verification>

<success_criteria>
- RES-33: one machine-wide count across every live session's registry, at least 1 per session, one lock.
- RES-37: cases 2 and 12: other sessions' registries are read and never written; a session's refusal counts only its
  own agents as its own, while the machine total sums all of them; a dead session counts nothing.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-03-SUMMARY.md` via
`aof-tools summary post`, with the machine refusal text from case 10 as printed. Executors: scoped tests through
`~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under the load rule; no subagents.
</output>
