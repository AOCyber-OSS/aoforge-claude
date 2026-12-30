---
objective: 98-agent-backpressure
trd: "02"
type: tdd
wave: 2
depends_on: ["98-01"]
files_modified:
  - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
  - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs
  - plugins/aoforge/hooks/gate-agents.js
  - plugins/aoforge/hooks/gate-agents.test.js
  - plugins/aoforge/hooks/agents-cap.e2e.test.js
autonomous: true
requirements: [RES-40, RES-41, RES-42, RES-43, RES-45, RES-46]
must_haves:
  truths:
    - "With any usable reading, the gate admits a session's second or later subagent only while every backpressure signal is clear, and refuses with the failing signal's words and numbers, the queue read now and the reading's source and age"
    - "A session that runs none is always admitted its first; an override agents_per_session or a configured max_agents_per_session caps a session; an override agents_total caps the machine"
    - "A burst is capped: under the machine lock, a session's second or later agent is refused while the machine's recent admissions (live reservations and agents started, each at most 120 s old, every live session) reach the core count; a busy lock skips the cap"
    - "The gate reads the heavy queue and the slot holders from their files on every call; with a capacity check whose reading is at most 120 s old it runs no command, otherwise it takes one pulse (sysctl and vm_stat, 1000 ms timeout each)"
    - "The signals are evaluated before the 96 owned machine lock is taken; a lock busy for 500 ms still admits with this session's reservation and one stderr line"
    - "With no check and no reading (off or failed) the gate keeps the 96-05 fixed fallback: 1 per session, unchanged text, no machine lock"
    - "End to end through the real hook processes, another session's live waiters close a session's second agent but never its first, and a dead session's agents never count"
  artifacts:
    - path: plugins/aoforge/hooks/gate-agents.js
      provides: "the backpressure decision, the backpressure and machine-ceiling refusals, the now seam"
    - path: plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
      provides: "admit({backpressure, machineCeiling, ceiling}) under the machine lock; machineLimit removed"
    - path: plugins/aoforge/hooks/agents-cap.e2e.test.js
      provides: "the backpressure refusal end to end through track-agents.js and gate-agents.js"
  key_links:
    - from: "hooks/gate-agents.js"
      to: "backpressure.cjs readLiveSlots, machineSignals, evaluate"
      via: "require(path.join(LIB, 'backpressure.cjs'))"
      pattern: "backpressure\\.cjs"
    - from: "hooks/gate-agents.js"
      to: "probe.cjs readPulse"
      via: "the pulse function passed to machineSignals"
      pattern: "readPulse"
    - from: "agents.cjs admit"
      to: "admitMachine"
      via: "o.backpressure, under agents/machine.lock"
      pattern: "o\\.backpressure"
    - from: "agents.cjs admitMachine"
      to: "machineCount({withRecent: true}).recent_total"
      via: "the burst cap o.burstCap"
      pattern: "withRecent"
---

# TRD 98-02: The agent gate admits by backpressure

<objective>
Change the agent gate from "machine count below a memory-derived `agents_total`" to backpressure. Before taking the
machine lock, the gate reads the queue and the slot holders from their files, picks the freshest reading (98-01
`machineSignals`: the check's when at most 120 s old, else a pulse) and evaluates the four signals. Under the lock,
`agents.admit` keeps every session's first agent, applies the per-session and machine ceilings, caps a burst (recent
admissions machine-wide at the core count; Mark overruled P-47), and refuses when a signal fails. The refusal says
which rule or signal, with its numbers. The 96 owned lock, its fail-open path and the 96-05
fixed fallback stay as they are. The gate no longer reads `limits.agents_total` from the record.

Purpose: RES-40 (the gate half), RES-41, RES-42, RES-43, RES-45 (the refusal), RES-46. This goes before the capacity
check change (98-03) so the record's old `agents_total` is simply ignored and every TRD ends green.
Output: the new decision in `gate-agents.js` and `agents.cjs`, the rewritten gate and E2E tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Today in `gate-agents.js run()`:
```js
const rc = readCapacity({ home, env, inline: true, exec: opts.exec, platform: opts.platform, procRoot: opts.procRoot, cpus: opts.cpus, isAlive: opts.isAlive });
if (rc.stale && !rc.missing) { /* one detached maybeRefresh, never awaited */ }
const machineLimit = Number.isFinite(rc.limits.agents_total) ? rc.limits.agents_total : undefined;
...
r = agents.admit(machineLimit === undefined ? request : { ...request, machineLimit, ceiling, claudePid, isAlive: opts.isAlive });
// LockTimeout -> agents.reserve(request) + `[aoforge] gate-agents: the machine agent lock is busy (held by pid N for M ms); admitted without the machine count`
const reason = machineLimit === undefined ? denyText(...) : r.why === 'ceiling' ? ceilingDenyText(r, rc, ceilingFrom) : machineDenyText(r, rc);
```
`agents.admitMachine(o)` holds `agents/machine.lock` (owned-lock `acquire`), then the session lock; it prunes its own
registry, counts `own`, adds `machineCount({skipSession})`, sets `out.sessions = others.sessions.length + (own > 0 ?
1 : 0)`, and reserves when allowed. `admit(o)` dispatches on `Number.isFinite(o.machineLimit)`.

From 98-01: `bp.readLiveSlots({paths, fs, isAlive})`, `bp.machineSignals({record, nowMs, env, config, pulse})` ->
`{source, source_text, pressure, load1, cpus, swap, ...}`, `bp.evaluate({...})` -> `{clear, failed, failed_text,
text, ...}`, `probe.readPulse({exec, platform, procRoot, cpus, now, fs})`, and the fixtures `fx.writeWaiters`,
`fx.writeHolders`, `fx.aliveOnly`, `fx.pulseSeams`, `fx.signalsCapacityFile`.

The E2E (`hooks/agents-cap.e2e.test.js`) spawns the real hooks with `hp.runHookProcess(file, payload, {home, env})`
and builds the record with `hp.capacityFromScenario(home, scenario)` (real `runCheck` on `fakeExec`, real clock).
</codebase_examples>

<anti_patterns>
- Never take the pulse inside the machine lock: evaluate first, then `admit`. The lock's 500 ms give-up is for the
  count only.
- Do not use `rc.limits.agents_total` for any decision; the machine ceiling is only `rc.override.agents_total`.
- No spawned gate in any test may take a pulse of the real machine: every spawned gate gets
  `AOFORGE_RESOURCES_NO_REFRESH=1` in its env and a fresh record, and no `CLAUDE_PID`.
- Do not count light waiters, and do not filter waiters by session (P-41; the backlog is the machine's).
- Do not change `ceilingDenyText` or the fallback `denyText`: their texts are pinned and stay.
</anti_patterns>

<error_recovery>
- `hooks/hook-coexistence.test.js` and `hooks/planning-writes.audit.test.js` spawn the real gate with no capacity file
  and `AOFORGE_RESOURCES_NO_REFRESH=1`: they must still see the fixed fallback (1 per session). If either changes,
  the fallback path was touched; run both after Task 2.
- If an E2E spawned gate prints `gate-agents skipped:`, read the stderr line: a require of `backpressure.cjs` or
  `probe.cjs` with a wrong relative path fails open silently otherwise.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/98-agent-backpressure/OBJECTIVE.md (the gate rule, P-42..P-47)
@plugins/aoforge/hooks/gate-agents.js
@plugins/aoforge/aoforge/bin/lib/resources/agents.cjs (admitMachine, admit, machineCount)
@plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs (from 98-01)
@plugins/aoforge/hooks/agents-cap.e2e.test.js
@plugins/aoforge/hooks/gate-agents.test.js
</context>

<gotchas>
- Decision rule under the lock, first match: `own === 0` -> allow (`why 'first'`); `ceiling !== null && own >=
  ceiling` -> `'ceiling'`; `machineCeiling !== null && machine >= machineCeiling` -> `'machine_ceiling'`;
  `burstCap` an integer >= 1 and `recent >= burstCap` -> `'burst'`; `!backpressure.clear` -> `'backpressure'`; else
  allow (`'room'`). `admit(o)` takes this path when `o.backpressure` is an object, else the per-session path;
  `machineLimit` goes.
- Recent admissions (the burst count): live reservations (at most 120 s old, `pendingLive`) plus agents not gone whose
  `started_at` is at most 120 s old, summed over this session's pruned registry and `machineCount({..., withRecent:
  true}).recent_total` for the others. Both count because a reservation lasts only until its SubagentStart, which
  drops it (`dropOldestPending`) and adds the agent: a used reservation is counted once, as the started agent. Dead
  sessions are skipped as `machineCount` skips them. `machineCount` keeps its shape; `recent_total` is present only
  with `withRecent`.
- The cap is the core count from the gate's own seam, `opts.cpus ? opts.cpus() : os.cpus().length`, never
  `sig.cpus`. `setup().run` in gate-agents.test.js passes `cpus: () => 16` so no in-process case depends on this
  machine's cores; case 16b passes 4. Spawned hooks use the real core count: every E2E case keeps at most 3
  admissions within 120 s before a call that must be allowed (CI runs on 4-core `ubuntu-latest`), and the E2E header
  says so.
- Which rule: `rc.missing` (no check and no reading) -> the per-session path, as now. Any other record (3.4.0, 96 or
  98 shape) -> backpressure, with `heavySlots = rc.limits.heavy_slots` (the live override already applied).
- The gate gains a `now` seam (default `Date.now`) for `readCapacity`, `machineSignals` and `readPulse`; the
  registry keeps its own clock. In-process tests that use `fx.pulseSeams` pass its `now` and build the record with
  `now: m.now()`.
- The old `~/.local/bin/heavy` script queues by spinning on `mkdir`, not in `queue/heavy`, so its waiters are not
  seen; the 95-05 shim sends them through the runner, whose waiters are.
- Ages and HH:MM in the expected texts are built from the record the test wrote, as `machineSignals` prints them.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures: loaded and critical machines, live waiters for spawned hooks, a swap window line</name>
  <files>plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js</files>
  <action>
Test list case F4 (in agents-cap.e2e.test.js's first test, or a small block in gate-agents.test.js), then export:
- `loadedMachineScenario()`: `machineScenario(rfx.sysctlText({levelPct: 70, pressure: 1, load: [12.4, 9.0, 8.0],
  swapUsedMiB: 2048}))` (load1 12.40 on 10 cpus).
- `criticalMachineScenario()`: the same at `pressure: 4`.
- `liveWaiters(stateDir, kind, sessionId, n)`: `n` (1 or 2) queue entries for pids that are alive in any spawned
  process, `process.pid` then `process.ppid`, through `rfx.writeWaiters`; returns the files so a case can remove them.
- `HOOK_ENV = {AOFORGE_RESOURCES_NO_REFRESH: '1'}` with a comment: spawned gates must never take a pulse of the real
  machine.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js` exits 0 (nothing else uses the builders yet)</verify>
  <done>The builders are exported and F4 passes with RED evidence; existing cases unchanged.</done>
  <recovery>If `process.ppid` is 1 in CI, it is still alive for `kill(pid, 0)` (EPERM counts as alive); keep it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: admit takes backpressure and ceilings; the gate evaluates the signals and words the refusal</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/agents.cjs, plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs, plugins/aoforge/hooks/gate-agents.js, plugins/aoforge/hooks/gate-agents.test.js</files>
  <action>
Test list cases 1-16 with 6b and 16b, one at a time.
- `agents.cjs`: `admitMachine(o)` takes `o.backpressure` (`{clear, failed}`), `o.machineCeiling` (integer >= 1 or
  null), `o.burstCap` (integer >= 1, else no cap) and `o.ceiling`, applies the rule in the gotchas, and returns
  `{allowed, count, machine, sessions, recent, burstCap, ceiling, machineCeiling, why, failed, agents, pending}`.
  `machineCount(o)` gains an opt-in `withRecent: true` that adds `recent_total` (the gotchas' definition) to its
  result; without it the result is exactly today's shape. Lock order and the reservation are unchanged.
- `gate-agents.js`, after the stale-refresh block, when `!rc.missing`:
  ```
  live = bp.readLiveSlots({paths, fs, isAlive})
  sig  = bp.machineSignals({record: rc.capacity, nowMs: now(), env, config,
                            pulse: () => probe.readPulse({exec, platform, procRoot, cpus, now, fs})})
  ev   = bp.evaluate({queue: live.queue, held: live.held, heavySlots: rc.limits.heavy_slots,
                      pressure: sig.pressure, swap: sig.swap, load1: sig.load1, cpus: sig.cpus, config})
  machineCeiling = Number.isInteger(rc.override && rc.override.agents_total) ? rc.override.agents_total : null
  burstCap = opts.cpus ? opts.cpus() : os.cpus().length
  r = agents.admit({...request, backpressure: ev, machineCeiling, burstCap, ceiling, claudePid, isAlive})
  ```
  Refusals (exact):
  - burst: `AOForge agent limit: <r.recent> subagent(s) were admitted on this machine in the last 2 minutes, at the
    burst cap of <r.burstCap> (the core count), so no new subagent now. This session runs <r.count> subagent(s); the
    machine runs <r.machine> across <r.sessions> session(s). Every session keeps at least 1. Wait a minute or two for
    them to start their work, or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs
    resources limits`
  - backpressure: `AOForge agent limit: work is piling up on this machine, so no new subagent now: <ev.failed_text>
    (queue read now; <sig.source_text>). This session runs <r.count> subagent(s); the machine runs <r.machine> across
    <r.sessions> session(s). Every session keeps at least 1. Wait for one to finish (you are notified when it does),
    or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`
  - machine ceiling: `AOForge agent limit: the machine already runs <machine> subagent(s) across <sessions>
    session(s), <count> of them in this session; the machine ceiling is <c> (override by <set_by> until HH:MM:
    <reason>). Every session keeps at least 1. Wait for one ...` (the same closing sentences).
  - `ceilingDenyText` and the fallback `denyText` unchanged; `machineDenyText` is removed with its export.
  Update the header's decision order to the rule in OBJECTIVE.md. A LockTimeout keeps today's path and stderr line,
  and skips the burst cap with everything else under the lock (the fail-open path).
  `gate-agents.test.js` `setup()`: `run` passes `cpus: () => 16` and `now` when the case gives one; `spawn` builds its
  env as `{PATH: process.env.PATH, HOME: h.home, ...hp.HOOK_ENV}`, so no spawned gate takes a pulse.
  Named expected changes in `gate-agents.test.js` (keep each case's meaning, write the new expectation in its comment):
  93-06 9, 11, 12, 15 use `fx.signalsCapacityFile({now: Date.now(), load1: 12})` in place of the 3.4.0
  `fresh({agents_per_session: 1})` (every second call is refused by load, so "limit 1" still holds); 93-06 10 asserts
  the exact backpressure refusal (load) in place of the per-session text; 93-06 13 asserts B's 3 agents never count as
  A's (`This session runs 1 subagent(s); the machine runs 4 across 2 session(s)`); 93-06 14's "idle capacity of 3
  allows a third" becomes "an idle signals record allows a third and a fourth"; 96-03 10 and 12 assert the
  backpressure text; 96-03 11's "without agents_total" half becomes "the fixed fallback keeps the per-session text and
  leaves no machine.lock"; 96-04 11 (the configured `max_agents_per_session: 1` ceiling with room left) keeps its
  meaning but its record becomes `fx.signalsCapacityFile({now: Date.now()})` (every signal clear), or, where it
  needs no record, no file with `AOFORGE_RESOURCES_NO_REFRESH=1`; 96-04 12's override agents_total=4 is now the
  machine-ceiling text; 96-05 10 (no file:
  the inline reading, then every call clear; with B's live backlog A's second is refused naming the queue); 96-05 11
  (2 h old check: one refresh plus one pulse, calls `sysctl` and `vm_stat` only). `agents.test.cjs` 96-03 5-8 move
  from `machineLimit` to `machineCeiling` and `backpressure` (5: ceiling 6 with 6 running; 6: room while clear; 7:
  per-session ceiling; 8: backpressure closed lets every first through and refuses each second).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js` exits 0</verify>
  <done>Cases 1-16, 6b and 16b pass with RED evidence; gate-agents.test.js ends with its `forbidRealExec` check passing; `rg -n "machineLimit|agents_total" plugins/aoforge/hooks/gate-agents.js` shows only the override ceiling; `rg -n "withRecent" plugins/aoforge/aoforge/bin/lib/resources/agents.cjs` finds the option.</done>
  <recovery>If a case written after the code passes on first run, take its RED against the committed gate (put back from HEAD, run, restore), as 96-03 did, and say so in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The backpressure refusal end to end</name>
  <files>plugins/aoforge/hooks/agents-cap.e2e.test.js</files>
  <action>
Test list cases 17-21. Rewrite the file for backpressure, keeping its helpers (`machine`, `session`, `assertAllowed`,
`assertDenied`); `session().gate` passes `env: {...hp.HOOK_ENV, ...env}`. Replace `capacityText` with a matcher for
the backpressure text: every fixed part exact, the HH:MM from the record's `reading.at`, and the age matched with a
regex (`reading at <HH:MM>, \d+ s old`), since the spawned gate's clock is the real one. The header comment also says
that spawned gates cap bursts at the real core count, so each case keeps at most 3 admissions within 120 s before a
call that must be allowed. Update the header comment: the named changes
from 96-04 are cases 13, 16 and 18 (a machine limit of 3 or 0 becomes backpressure: a live backlog, a load over the
cores); 14, 15, 17, 19 and 20 keep their meaning as cases 18-21 below.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/track-agents.test.js` exits 0; then, when the 5-minute load in `uptime` is under 10, `~/.local/bin/heavy npm test` (run_in_background, once)</verify>
  <done>Cases 17-21 pass with RED evidence (for cases whose behaviour Task 2 built, a scratch break of the gate, for example `!backpressure.clear` read as `false`, captured and reverted); the full suite fails only on the known base failures.</done>
  <recovery>If the E2E runs over 30 s, share one temp home per case group rather than dropping cases.</recovery>
</task>

</tasks>

## Test list

Fixture:

- F4. `loadedMachineScenario` gives a record with `cpu.load1` 12.4 and `cpu.count` 10; `criticalMachineScenario` gives pressure `critical`; `liveWaiters(stateDir, 'heavy', B, 2)` writes two files whose pids are alive (`process.kill(pid, 0)` does not throw ESRCH).

`agents.admit` (agents.test.cjs, fake homes, `isAlive` seam):

1. Clear, no ceilings: A at 5 running is allowed (`why 'room'`); the reservation carries `claude_pid`.
2. Closed (`{clear: false, failed: ['load']}`): A at 1 is refused (`why 'backpressure'`, `failed` ['load']); session C with none is allowed (`why 'first'`); the machine count is then 2.
3. Machine ceiling 6 with 6 running: A at 2 is refused (`why 'machine_ceiling'`); a session with none is allowed.
4. Order, ceiling > burst > backpressure: A at 2 with per-session ceiling 2, `burstCap` 2 reached and the signals closed: `why 'ceiling'`; A at 1 with no ceiling, the burst cap reached and the signals closed: `why 'burst'`; A at 1 under the burst cap with the signals closed: `why 'backpressure'`.
5. Isolation: B's registry is byte-identical after A's admits; B's agents count in `machine` and never in A's `count`; a dead session's registry counts nothing.
6. Lock busy: a live holder's fresh `machine.lock` makes `admit` throw `LockTimeout` on the backpressure path too.
6b. Recent admissions (`now` seam): B holds 2 reservations 30 s old and 1 agent started 60 s old, A 1 agent started 10 s old: `recent` 4, so with `burstCap` 4 A's next is refused (`why 'burst'`) and with 5 it is allowed; a reservation or a start 121 s old does not count and one 120 s old does; a dead session's 3 fresh reservations count nothing; `reserve` then `onStart` for the same call counts 1 (the used reservation is gone, the agent counts once); `machineCount({withRecent: true})` gives `recent_total` 3 for B and `machineCount()` has no `recent_total` key; B's file is byte-identical before and after.

Gate in process (gate-agents.test.js; `fx.signalsCapacityFile({now})`, waiters by `fx.writeWaiters` with `fx.aliveOnly`):

7. Backlog, exact text: with a fixed `now` seam passed to the gate (`now: () => NOW`) and the record built with `fx.signalsCapacityFile({now: NOW, ageSec: 40})`, 2 heavy slots, B's 3 live heavy waiters, A running 1: deny, reason exactly `AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now; reading at <HH:MM>, 40 s old). This session runs 1 subagent(s); the machine runs 1 across 1 session(s). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`.
8. Live, not the record: the record says `queue.heavy` 5 but the queue dir is empty: allowed; the record says 0 but the dir holds 3 live waiters: refused.
9. Each signal in its words: `memory pressure critical`; `swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h)` (record `swapRateGibH: 2.1, windowMinutes: 60`); `load1 12.00 at or above 10 cpus`; `warn` and `light queue 9 waiting` alone never refuse.
10. Freshness and the time budget (`fx.pulseSeams`): a record 40 s old: zero exec calls; a record 3 min old: exactly `sysctl` then `vm_stat`, each with `timeout` 1000, and with a backlog the reason says `reading taken now in 800 ms` (`stepMs: 400`, under the 2000 ms budget); `AOFORGE_RESOURCES_NO_REFRESH=1` with a 3 min record: zero calls and `reading at <HH:MM>, 3 min old (no new reading: off)`.
11. Fail open on a reading: sysctl `'timeout'` in the pulse (`stepMs: 1000`): pressure and load unknown, the call is allowed; with a backlog too, the refusal names only the queue; exit 0 and no throw either way.
12. Floor: every signal failing (critical, load 12, backlog): A's, B's and C's first calls are allowed, each second refused.
13. Ceilings: an override `agents_per_session=1` set by B refuses A at 1 with today's ceiling text naming B; a configured `max_agents_per_session: 1` gives the config ceiling text; an override `agents_total=2` set by B with 2 running and every signal clear refuses A at 1 with `the machine ceiling is 2 (override by bbbbbbbb-... until <HH:MM>: soak)`; A's first is never refused.
14. Fallback: no file and `AOFORGE_RESOURCES_NO_REFRESH=1`: the first call allowed, the second refused with `the limit is 1 (no capacity check and no reading (off): 1 per session)`; no `agents/machine.lock` file at any point.
15. Lock busy (96-03 15 kept): a live process holds a fresh `machine.lock`; the call is admitted with A's reservation and exactly one stderr line, and the pulse calls (record 3 min old) were made before the lock attempt. A busy lock skips the burst cap too: with `cpus: () => 1` and B's 3 fresh reservations the call is still admitted on this path.
16. Isolation: B's live waiters refuse A's second call; B's registry and B's queue files are byte-identical afterwards; A's refusal counts only A's own as `This session runs`; dead session C's 3 agents (`fx.deadPid()`) and C's dead waiter count nothing.
16b. Burst, exact text: `cpus: () => 4`, a fresh record with every signal clear, B's 3 reservations made just now (`agents.reserve`), A's 1 agent started 30 s ago: A's call is refused with exactly `AOForge agent limit: 4 subagent(s) were admitted on this machine in the last 2 minutes, at the burst cap of 4 (the core count), so no new subagent now. This session runs 1 subagent(s); the machine runs 4 across 2 session(s). Every session keeps at least 1. Wait a minute or two for them to start their work, or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`; session C's first is allowed; with `cpus: () => 5` A's call is allowed.

E2E (agents-cap.e2e.test.js; spawned hooks with `hp.HOOK_ENV`, no `CLAUDE_PID`):

17. Clear idle machine (`idleMachineScenario`): A launches 3 and B launches 1, every Agent call allowed (at most 3 admissions before the last call, under the 4-core CI runner's burst cap); no memory number caps them.
18. Live backlog on the tight machine (heavy 1): after the check, `liveWaiters(stateDir, 'heavy', B, 2)`; A launches 1, A's second is refused naming `heavy queue 2 waiting for 1 slot(s)`, B's first is allowed; after the waiter files are removed, A's second is allowed.
19. Loaded machine (`loadedMachineScenario`): A's and B's first calls are allowed and each second is refused naming `load1 12.40 at or above 10 cpus`.
20. Ceilings: an override `agents_total=2` set by B: A launches 2 on the idle machine, A's third is refused with the machine-ceiling text naming B; C's first is allowed. An override `agents_per_session=1` set by B: A at 1 is refused with the ceiling text; B at 0 is allowed.
21. Dead session, isolation and escapes (96-04 19 and 20 kept): a dead session's 3 agents (`fx.writeAgentRegistry`, `claude_pid` = `fx.deadPid()`) never appear in the machine count; A's hooks leave B's registry byte-identical; a subagent's own Agent call is never gated; `AOFORGE_SKIP_AGENT_GATE=1` and `resources.enabled: false` allow and write nothing; a Stop listing one running subagent trims the registry.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/hooks/track-agents.test.js</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty; roadmap-reconcile
  E2E1 before `trd finalize`).
- `ls -lT ~/.claude/aoforge/state/resources/` before and after the focused runs: `capacity.json` and the queue dirs
  unchanged by any test (the real tracker may touch this session's own registry).
- Every spawned gate in the E2E got `AOFORGE_RESOURCES_NO_REFRESH=1` and HOME = a temp home.
</verification>

<success_criteria>
- RES-40, RES-45: cases 7, 9 and 18-19 refuse with the failing signal's words and numbers.
- RES-41: cases 12, 13 and 20, the floor and the three ceilings; cases 4, 6b and 16b, the burst cap.
- RES-42: cases 8, 10 and 11, live queue, the 120 s window, the pulse budget.
- RES-43: cases 6 and 15, the owned lock and its fail-open path.
- RES-46: cases 5, 16 and 21.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/98-agent-backpressure/98-02-SUMMARY.md` via `aof-tools summary post`,
with case 7's refusal and the E2E case 18 refusal as printed, and every named expected test change. Executors:
scoped tests through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under the load
rule; no subagents.
</output>
