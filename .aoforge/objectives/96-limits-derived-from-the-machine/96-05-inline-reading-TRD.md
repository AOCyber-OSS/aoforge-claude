---
objective: 96-limits-derived-from-the-machine
trd: "05"
type: tdd
wave: 5
depends_on: ["96-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/hooks/gate-agents.js
  - plugins/aoforge/hooks/gate-agents.test.js
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs
autonomous: true
requirements: [RES-35, RES-37]
must_haves:
  truths:
    - "With no capacity.json, a corrupt one or one over 24 h old, readCapacity({inline: true}) takes the light reading on the spot, writes it as the capacity check and returns the limits derived from it"
    - "The fixed limits (heavy 2, light 1, 1 agent per session) are used only when that reading's memory source fails, runCheck throws, or AOFORGE_RESOURCES_NO_REFRESH=1 turns the reading off, and the result says which"
    - "The runner and the agent gate read with inline on; doctor, the slots view and the lazy refresh never take a reading"
    - "A stale check (90 min to 24 h) is not re-read inline: the runner and now the agent gate start one detached refresh and decide on the limits they have"
    - "The inline check is machine-wide: one session's reading is the next session's capacity check, with no extra reading"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "readCapacity inline option, the fallback reason, a per-pid temp file in writeJsonAtomic"
    - path: plugins/aoforge/hooks/gate-agents.js
      provides: "inline read, lazy refresh when stale, the fallback line"
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
      provides: "findings that no longer promise fixed defaults"
  key_links:
    - from: "capacity.cjs readCapacity"
      to: "capacity.cjs runCheck({kind: 'light'})"
      via: "inline: true and the file missing or over 24 h old"
      pattern: "inline"
    - from: "runner.cjs runJob + hooks/gate-agents.js"
      to: "readCapacity({inline: true, exec, platform, cpus})"
      via: "the injected machine seams"
      pattern: "inline: true"
---

# TRD 96-05: A light reading on the spot instead of fixed fallback limits

<objective>
When there is no capacity check, or the last one is over 24 hours old, the limiter and the agent gate stop falling
back to heavy 2, light 1, agents 1. They take the light reading right then (the 93 probe: memory, swap, CPU, load,
`docker ps`; about 0.3 s on this Mac), write it as the capacity check, and run on the limits it gives. Fixed numbers
remain only for a reading that fails.

Purpose: RES-35 (success criterion 5), RES-37. `resources limits` and bare `resources` switch to the inline read in
96-06, with their output lines.
Output: `readCapacity({inline})`, its use in `runner.cjs` and `gate-agents.js`, the gate's lazy refresh, and doctor
check 40's findings.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`readCapacity(opts)` today: reads `capacity.json`; `missing` = no usable file or over 24 h (`MISSING_MS`), `stale` =
missing or over 90 min; when missing, `limits = {...DEFAULT_LIMITS, admit_bytes: defaultAdmit(config)}`; the live
override is applied on top; never throws. `runCheck(opts)` takes `{home, env, fs, now, exec, platform, procRoot,
cpus, kind}`, writes `capacity.json` with `writeJsonAtomic` (temp name `${file}.tmp`, shared by every process) and
appends one history line. The runner (`runJob`) calls `readCap({home, env, fs, now})` once and again on every 2 s
poll through `readLimits`, then `refresh.maybeRefresh({..., readCapacity: () => rc})`; `limitsWhy` prints
`capacity check HH:MM`, the override, or `defaults`. `refresh.maybeRefresh` starts one detached `resources check`
when the file is stale or missing, at most once per 10 minutes (`check.lock`), unless
`AOFORGE_RESOURCES_NO_REFRESH=1`. Doctor check 40 reads `readCapacity` and says `limits are the defaults (heavy 2,
light 1, agents 1)` when missing. Test seams: `fx.fakeExec(makeScenario({...}))`, `fx.sysctlText`,
`fx.vmStatText`, `fx.forbidRealExec()`.
</codebase_examples>

<anti_patterns>
- No reading without the caller's seams in a test: every test that reaches `readCapacity({inline: true})` with no
  fresh file passes `exec` (a fake), `platform: 'darwin'` and `cpus`, or sets `AOFORGE_RESOURCES_NO_REFRESH=1`.
  On Linux a reading without `platform: 'darwin'` would read the real `/proc`.
- No inline reading in doctor, `resources slots` or `refresh.maybeRefresh`: they report and schedule, they do not
  measure.
- Do not read inline for a stale (under 24 h) file: that stays the detached refresh's job, so a poll never waits.
- Never let the inline path throw: a failure is the fixed fallback with its reason.
</anti_patterns>

<error_recovery>
- If spawned-process tests (aof-slot.test.cjs, heavy-shim.test.cjs, limit-heavy.test.js) start calling the real
  `sysctl`, they run without a capacity file and without `AOFORGE_RESOURCES_NO_REFRESH=1`: give that test the env (the
  fixture `shimEnv` already sets it) rather than weakening the inline rule.
- If the runner's waiter tests become slow, check that the inline write happened (a fresh file stops later polls
  from reading again).
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/96-limits-derived-from-the-machine/OBJECTIVE.md (P-38)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (runJob, limitsFor, limitsWhy)
@plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs
@plugins/aoforge/hooks/gate-agents.js
@plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
</context>

<gotchas>
- Concurrency: several sessions can find the file missing at once and each take a reading. That is allowed (atomic
  renames, a few extra history lines), but `writeJsonAtomic`'s shared `${file}.tmp` makes one writer's rename fail:
  name the temp file `${file}.${process.pid}.tmp`.
- `about 0.3 s` is 93's measurement on the real Mac; tests run on fakes, so never assert a duration.
- A reading whose memory source fails is still written (state busy, the fallback limits, its reason); the hourly or
  lazy check replaces it. Reword that reason to
  `memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session`.
- The gate's new lazy refresh spawns a real `aof-tools resources check` unless `spawnDetached` is injected or
  `AOFORGE_RESOURCES_NO_REFRESH=1` is set: spawned gate tests must use a fresh capacity file (they do today).
- `readCapacity` result gains `inline: {taken, why, took_ms?, error?}`; `missing` is false after a taken reading.
- No reading at all (NO_REFRESH, a failed inline reading, or a record whose memory reading failed) means limits with
  no `agents_total` key, so the gate takes 96-03's per-session path, 1 per session, with the texts of cases 6 and 10.
  Never add `agents_total: 0` to a fallback: 0 would be the machine rule on a full machine, a different promise.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture seams for a fake machine to read inline</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs</files>
  <action>
Hand-built, literal arguments only:
- `machineSeams({levelPct = 70, pressure = 1, load = [1.0, 1.2, 1.5], cpus = 10} = {})` -> `{exec, platform:
  'darwin', cpus: () => cpus, procRoot: '/nonexistent-proc', calls}`: `exec` is `fakeExec(makeScenario({sysctl:
  [{argv: SYSCTL_ARGV, stdout: sysctlText({levelPct, pressure, load, cpus, swapUsedMiB: 2048})}], vm_stat: [{argv:
  [], stdout: vmStatText()}], docker: [{argv: null, code: 1, stderr: 'Cannot connect to the Docker daemon ...'}],
  ps: [{argv: null, stdout: ''}]}))` wrapped to record each call in `calls` (`{cmd, args}`).
- `failingMachineSeams()` -> the same with `sysctl` exiting 1.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>Both builders exist; nothing else changed yet.</done>
  <recovery>If `makeScenario` cannot be required from the fixtures file without a cycle, require `./resource-shims.cjs` lazily inside the builder.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: readCapacity reads inline when there is no usable check</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Test list cases 1-8, one at a time.
```
readCapacity(opts):            opts.inline (default false), plus the runCheck seams
  read as today -> capacity, ageMs, missing, stale
  missing && inline:
    env.AOFORGE_RESOURCES_NO_REFRESH === '1' -> fallback, inline {taken: false, why: 'off'}
    try rec = runCheck({...opts, kind: 'light'})
        -> capacity = rec; ageMs = now - checked_at; missing = stale = false
           inline {taken: true, why: <'no capacity check' | 'capacity check <N>h old'>, took_ms: rec.reading.took_ms}
    catch err -> fallback, inline {taken: false, why: 'failed', error: <first line of err.message>}
  missing && !inline -> fallback as today, inline {taken: false, why: 'not asked'}
  fallback limits = {...DEFAULT_LIMITS, admit_bytes: defaultAdmit(config)}; the live override on top, always
```
`writeJsonAtomic`: temp file `${file}.${process.pid}.tmp`. The null-memory reason becomes
`memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session`. Update the header comment.
Named expected changes in `capacity.test.cjs`: case 9's `nullMemory` reason text; case 10's leftover-temp assertion
checks that no `capacity.json*.tmp` is left; case 12 passes no `inline`, so it keeps today's fallback values.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs` exits 0</verify>
  <done>Cases 1-8 pass with RED evidence; refresh and slots-view tests pass unchanged (they never pass `inline`).</done>
  <recovery>If a run-check failure leaves a temp file behind, remove it in a `finally` inside `writeJsonAtomic`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The runner, the agent gate and doctor check 40</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/hooks/gate-agents.js, plugins/aoforge/hooks/gate-agents.test.js, plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs</files>
  <action>
Test list cases 9-13.
- `runner.cjs` `runJob`: both `readCap` calls pass `inline: true, exec: o.exec, platform: o.platform, procRoot:
  o.procRoot, cpus: o.cpus, isAlive: o.isAlive`. `limitsWhy`: `defaults` becomes `fixed fallback (<inline.why>)`.
- `gate-agents.js` `run(input, opts)`: new seams `exec`, `platform`, `procRoot`, `cpus`, `isAlive`,
  `spawnDetached`; `readCapacity({home, env, inline: true, ...seams})`; when `rc.stale && !rc.missing`, one
  `refresh.maybeRefresh({home, env, spawnDetached, readCapacity: () => rc})` in its own try/catch (never awaited,
  never a reason to deny or to fail). `capacityLine` for a fallback: `no capacity check and no reading
  (<why>): 1 per session`; a taken inline reading prints the normal `capacity check at HH:MM: ...` line.
- Doctor check 40: missing -> warn `no capacity check yet; the next heavy job or Agent call takes a light reading`;
  over 24 h -> `capacity check is <age> old; the next heavy job or Agent call takes a light reading`; the ok line for
  a record with `agents_total`: `heavy <h>, light <l>, agents <total> machine-wide (<share> per session) (<state>,
  checked HH:MM)`; a 3.4.0 record keeps today's ok line. The header comment no longer promises fixed defaults.
Named expected changes: `gate-agents.test.js` case 14's no-file part now runs `gate.run` with
`fx.machineSeams()` and derives the limit (and a second part with `AOFORGE_RESOURCES_NO_REFRESH=1` expects
`no capacity check and no reading (off): 1 per session`); `runner.test.cjs` `jobOpts` gains `cpus: () => 10` so an
inline reading never asks the real machine for its CPU count; doctor 40 cases 1 and 2 get the new texts.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs plugins/aoforge/hooks/agents-cap.e2e.test.js plugins/aoforge/aoforge/bin/aof-slot.test.cjs` exits 0; then, when `uptime`'s 5-minute load is under 10, `~/.local/bin/heavy npm test` (run_in_background)</verify>
  <done>Cases 9-13 pass with RED evidence; runner.test.cjs and the new gate cases end with their `forbidRealExec` check passing; the full suite fails only on the known base failures.</done>
  <recovery>If an aof-slot or heavy-shim spawned case now reaches the real `sysctl`, add `AOFORGE_RESOURCES_NO_REFRESH: '1'` to that case's env and name it; do not drop `inline` from the runner.</recovery>
</task>

</tasks>

## Test list

1. No file, `readCapacity({inline: true, ...machineSeams()})`: one `sysctl` call with `SYSCTL_ARGV`, no `du` and no `docker system df`; `capacity.json` written (schema 1, kind `light`), one capacity history line; `missing` false, `stale` false, `inline {taken: true, why: 'no capacity check'}`; limits from the idle machine (heavy 4, `agents_total` 17).
2. A 26 h old file: a reading is taken (`why: 'capacity check 26h old'`) and replaces the file; a corrupt file reads as `no capacity check`.
3. Edge: a file 30 min or 2 h old: zero exec calls with `inline: true` (2 h stays `stale: true` for the lazy refresh).
4. Edge: no `inline` (as doctor, the slots view and the refresh read): a missing file gives the fixed fallback and zero exec calls.
5. `AOFORGE_RESOURCES_NO_REFRESH=1` with `inline: true`: zero exec calls, the fallback `{heavy_slots: 2, light_slots: 1, agents_per_session: 1}` plus `admit_bytes`, with no `agents_total` key (96-04's `DEFAULT_LIMITS`), `inline {taken: false, why: 'off'}`.
6. Failure: `failingMachineSeams()` -> the reading is written with the reason `memory reading unavailable; fixed fallback heavy 2, light 1, 1 agent per session` and the fallback limits; the state dir replaced by a file (runCheck throws) -> `inline {taken: false, why: 'failed', error: ...}`, fallback limits, no throw; in both parts `'agents_total' in rc.limits` is false.
7. `writeJsonAtomic` writes through `capacity.json.<pid>.tmp` (an fs wrapper records the rename source) and leaves no temp file.
8. Override: session B's live `heavy_slots=1` override is applied over an inline-derived limit and the result's `override.set_by` is B.
9. Runner: `runJob` with no capacity file and `machineSeams()` in its opts takes one reading for the whole wait (one `sysctl` call across three polls), the job runs, and a waiter line names `capacity check HH:MM`; with `AOFORGE_RESOURCES_NO_REFRESH=1` in the env the why is `fixed fallback (off)` and no `sysctl` is called.
10. Gate: no capacity file, `gate.run` with `machineSeams({levelPct: 25})` (`agents_total` 3): three calls from A and B allowed, the fourth denied by the machine rule with a `capacity check at HH:MM` line from the reading just taken; with `AOFORGE_RESOURCES_NO_REFRESH=1`: per session, `no capacity check and no reading (off): 1 per session`.
11. Gate lazy refresh: a 2 h old 96 capacity file -> one `spawnDetached` call (`resources check`), and the decision uses the file's limits; a fresh file -> none; a held `check.lock` -> none; a throwing `spawnDetached` never changes the decision.
12. Doctor 40: the two new warn texts; the ok line for `fx.machineCapacityFile({checked_at: 1 h ago})` reads `heavy 2, light 2, agents 8 machine-wide (8 per session) (normal, checked HH:MM)`; for `fx.capacityFile` (3.4.0 shape) `heavy 2, light 1, agents 1 (busy, checked HH:MM)` as today.
13. Isolation: session A's gate takes the inline reading; session B's runner then starts with zero exec calls and reads the same `checked_at`; the record names no session outside `reading.agents.by_session` and `override.set_by`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/hooks/gate-agents.test.js plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch 5, handoff-e2e 6, without node-pty).
- `rg -n "inline: true" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs plugins/aoforge/hooks/gate-agents.js`
  finds both callers; `rg -n "inline" plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
  plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs`
  finds no inline read.
- No file under the real `~/.claude/aoforge/state/resources/` changed during the suite (compare `ls -l` before and
  after; read only).
</verification>

<success_criteria>
- RES-35: no usable check means a reading on the spot; fixed limits only for a failed or switched-off reading; the
  gate refreshes a stale check in the background.
- RES-37: case 13: the inline check is the machine's, read by every session, with no per-session state.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/96-limits-derived-from-the-machine/96-05-SUMMARY.md` via
`aof-tools summary post`, with the `inline` result object from case 1 and the doctor texts from case 12 as printed.
Executors: scoped tests through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end
under the load rule; no subagents.
</output>
