---
objective: 98-agent-backpressure
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
autonomous: true
requirements: [RES-40, RES-42, RES-46]
must_haves:
  truths:
    - "evaluate() judges four signals in a fixed order (heavy_queue, memory_pressure, swap, load) and is clear only when none fails: heavy waiters above the heavy slots, critical pressure, swap written out at or above swap_growth_gib_per_hour, or load1 at or above the cpu count"
    - "Light waiters and unknown signals never fail; each is named in the text (`light queue N waiting (not a signal)`, `memory pressure unknown`, `swap rate unknown (...)`, `load1 unknown`)"
    - "machineSignals() takes memory, swap and load from the capacity record's reading when it is at most 120 s old and runs no command; otherwise it takes one pulse, unless AOFORGE_RESOURCES_NO_REFRESH=1, and names its source and age"
    - "readPulse() runs sysctl and vm_stat only on darwin (no docker, ps or du), each with a 1000 ms timeout, reads /proc only on linux, and never throws"
    - "readLiveSlots() counts live waiters and live holders per kind from the queue and slot dirs, every session's alike, reading files only and writing nothing"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
      provides: "evaluate, machineSignals, readLiveSlots, swapWindow (moved from capacity.cjs), FRESH_MS, the signal texts"
    - path: plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
      provides: "readPulse and PULSE_TIMEOUT_MS"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "writeWaiters, writeHolders, aliveOnly, pulseSeams, signalsCapacityFile"
  key_links:
    - from: "capacity.cjs deriveLimits"
      to: "backpressure.cjs swapWindow"
      via: "require('./backpressure.cjs')"
      pattern: "swapWindow.*require\\('./backpressure.cjs'\\)|require\\('./backpressure.cjs'\\)"
    - from: "backpressure.cjs readLiveSlots"
      to: "slot-dirs.cjs listWaiters and listHolders"
      via: "paths.queueDir(kind) and paths.slotsDir(kind)"
      pattern: "listWaiters|listHolders"
---

# TRD 98-01: The backpressure signals, the pulse and the live slots

<objective>
Build the pieces the agent gate (98-02), the capacity check (98-03) and `resources limits` (98-04) share: a pure
`evaluate()` that turns the queue, the slot holders and a reading into four signals with plain-words texts; a
`machineSignals()` that picks the freshest reading (the capacity check's when it is at most 120 s old, else a pulse);
`probe.readPulse()`, the cheapest reading that answers memory pressure, swap and load; and `readLiveSlots()`, the
queue and holders read from their files. Nothing calls them yet.

Purpose: RES-40 (the signals), RES-42 (freshness and the time budget's building blocks), RES-46 (isolation and test
hygiene). OBJECTIVE.md P-40 to P-45 fix the thresholds and texts.
Output: `resources/backpressure.cjs` and its tests, `readPulse` in `probe.cjs`, `swapWindow` moved out of
`capacity.cjs`, fixture builders.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/resource-fixtures.cjs   ← MODIFY (writeWaiters, writeHolders, aliveOnly, pulseSeams, signalsCapacityFile)
├── resource-fixtures.test.cjs           ← MODIFY (98-01 F1-F3)
└── resources/
    ├── backpressure.cjs                 ← CREATE
    ├── backpressure.test.cjs            ← CREATE
    ├── capacity.cjs                     ← MODIFY (swapWindow and its two window constants come from backpressure.cjs)
    ├── probe.cjs                        ← MODIFY (readPulse, an optional timeoutMs seam)
    └── probe.test.cjs                   ← MODIFY (98-01 cases 13-15)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`capacity.cjs` today holds the 95-06 window rule, used by `deriveLimits` (heavy penalty) and `runCheck` (window pick):
```js
const PREVIOUS_WINDOW_MS = 3 * HOUR_MS;
const WINDOW_MIN_MS = 10 * 60000;
function swapWindow(reading, previous, cfg) { ... return out; }   // {usedDelta, rate (bytes/h), minutes, swapping, text, ignoredWhy}
```
`ignoredWhy` texts: `no reading 10 min to 3 h old`, `no swap reading in the <m>m window`, `swap not growing: 0.0 GiB/h
over <m>m`, `swap growing <r> GiB/h over <m>m, under <L> GiB/h`. It uses `gib()` (one decimal, `-0.0` printed `0.0`).

`probe.cjs`: `withDefaults(opts)` builds `{exec, fs, platform, procRoot, home, env, now, cpus, isAlive, config,
pageSize}`; `exec` is looked up at call time as `module.exports.realExec`, so `fx.forbidRealExec()` covers it.
`readMemory(opts)` -> `{memory, swap, cpu, errors, took_ms}` (darwin: one `sysctl` with `SYSCTL_ARGV`, timeout
`SYSCTL_TIMEOUT_MS` 2000; linux: `<procRoot>/meminfo`, `loadavg`, `pressure/memory`). `readSwapCounters(o, errors)`
-> `{swapouts_bytes, swapins_bytes}` (darwin: one `vm_stat`, `VM_STAT_TIMEOUT_MS` 2000; linux: `<procRoot>/vmstat`).
`execFailure(cmd, res, timeout)` gives `sysctl timed out after <timeout> ms` for `res.timedOut`.

`slot-dirs.cjs`: `listWaiters(queueDir, {fs, isAlive})` -> `[{pid, session_id, label, since, alive, file}]`;
`listHolders(dir, {fs, isAlive})` -> `[{slot, pid, alive, session_id, kind, ...}]` (an empty owner counts as alive).
Paths: `resourcePaths({home, env})` gives `queueDir(kind)` and `slotsDir(kind)`.

Fixtures already there: `fx.makeResourceHome()` (temp home under `/private/tmp` with both slot dirs, `queue/heavy`,
`queue/light`, `agents/`), `fx.writeQueueEntry(stateDir, kind, {pid, session_id, label, since, reason})`,
`fx.writeSlotDir(dir, n, {pid, meta})`, `fx.pluginMeta({...})`, `fx.sysctlText({levelPct, pressure, load, cpus,
swapUsedMiB})`, `fx.vmStatText({swapouts})`, `fx.machineReading({...})`, `fx.STICKY_SWAP_READING`,
`fx.SESSION_A|B|C`, `fx.deadPid()`, `fx.forbidRealExec()`, `makeScenario`/`fakeExec` from `resource-shims.cjs`.
`fx.machineSeams()` (96-05) is the model for `pulseSeams`: it wraps `fakeExec` and records each call.
</codebase_examples>

<anti_patterns>
- No number that is not in OBJECTIVE.md: backlog is `waiting > heavySlots`, swap is `rate >= swap_growth_gib_per_hour
  * GIB`, load is `load1 >= cpus`, freshness is 120 s, the pulse timeout 1000 ms.
- `evaluate` and `machineSignals` are pure apart from the injected `pulse` function: no `process.env`, no
  `os.homedir()`, no clock read except `nowMs` passed in.
- The pulse never runs `docker`, `ps`, `du` or the full light reading, and nothing here writes a file.
- Do not filter the queue by session: the backlog is the machine's. Sessions appear only in `waiting_by_session`.
- Fixtures are literal values typed here (no generated or randomised data, no property-based library).
</anti_patterns>

<error_recovery>
- Moving `swapWindow` must leave every 95-06 case in `capacity.test.cjs` passing unchanged: they are the guard for the
  move. If one fails, compare the moved body with `git show HEAD:plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs`.
- If `probe.test.cjs` case 13 (light reading keys) fails after `readPulse` lands, `readLight` was changed by mistake:
  the pulse is a separate function and the light reading's shape does not change.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/98-agent-backpressure/OBJECTIVE.md (the rule, P-40..P-46)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs (swapWindow, lines 63-97)
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (withDefaults, readDarwin, readSwapCounters, readMemory)
@plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (machineSeams, writeQueueEntry, writeSlotDir)
</context>

<gotchas>
- Circular requires: `capacity.cjs` will require `backpressure.cjs`, so `backpressure.cjs` must not require
  `capacity.cjs`, `probe.cjs` or `agents.cjs` at the top. It needs only `slot-dirs.cjs` (and a local `gib`).
- `swapWindow` needs `reading.at` and `previous.at`; the pulse carries `at` (its start time from the fake clock).
- The record's own swap rate is `record.inputs.swap_rate` (bytes per hour) with `record.inputs.window_minutes`; a
  3.4.0 record has neither, and a record without `reading` (the 3.4.0 `fx.capacityFile` shape) counts as no reading.
- HH:MM in texts is local time, as `gate-agents.js` `hhmm()` prints it; tests build the expected HH:MM the same way.
- Linux `cpus` come from the `cpus` seam; darwin from `hw.ncpu` in the sysctl text. A null `cpu.count` makes the load
  signal unknown.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures: queue and slot states for several sessions, pulse seams, a signals record</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Test list cases F1-F3 first, then the builders (export each):
- `writeWaiters(stateDir, kind, list)`: one `writeQueueEntry` per `{pid, session_id, since}` in `list`; returns the
  files. `writeHolders(h, kind, list)`: `writeSlotDir(kind === 'light' ? h.lightDir : h.heavyDir, i + 1, {pid, meta:
  pluginMeta({pid, session_id, kind, started_at: '2026-12-30T12:00:00.000Z'})})` per entry (use the dir names the
  temp home really has: read `makeResourceHome`'s return value). `aliveOnly(pids)`: an `isAlive` seam that answers
  true only for those pids.
- `pulseSeams({levelPct = 70, pressure = 1, load = [1.0, 1.2, 1.5], cpus = 10, swapouts = 190277902, stepMs = 0,
  start = Date.parse('2026-12-30T12:00:00.000Z'), sysctl = 'ok', vmStat = 'ok'} = {})` ->
  `{exec, platform: 'darwin', cpus: () => cpus, procRoot: '/nonexistent-proc', now, calls}`. `exec(cmd, args, opts)`
  pushes `{cmd: basename, args, timeout: opts.timeout}`, advances the clock by `stepMs`, answers `sysctl` from
  `sysctlText({levelPct, pressure, load, cpus, swapUsedMiB: 2048})` and `vm_stat` from `vmStatText({swapouts})`;
  `'timeout'` answers `{status: null, stdout: '', stderr: '', timedOut: true}`, `'fail'` exits 1; any other command
  throws `unexpected command in a pulse: <cmd>`.
- `signalsCapacityFile({now, ageSec = 40, heavySlots = 2, queue = {heavy: 0, light: 0}, pressure = 'normal', load1 =
  2, cpus = 10, swapoutsBytes = 190277902 * 16384, swapRateGibH = null, windowMinutes = null} = {})`: a schema-1
  capacity record whose `checked_at`, `reading_at` and `reading.at` are `now - ageSec * 1000`, `limits` `{heavy_slots:
  heavySlots, light_slots: 1, agents_per_session: 1, admit_bytes}`, `reading` from `machineReading` (32 GiB, 70 %
  free) with that pressure, `cpu {count: cpus, load1}`, `swap.swapouts_bytes`, `queue`, and `inputs {swap_rate:
  swapRateGibH === null ? null : swapRateGibH * GIB, window_minutes: windowMinutes}`. Literal values only.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F3 pass with RED evidence (a missing builder fails first); every existing fixture case still passes.</done>
  <recovery>If a builder's literal disagrees with what Task 2 needs, change the literal and its F case together; never derive one from the code under test.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: evaluate and machineSignals in backpressure.cjs; swapWindow moved</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs</files>
  <action>
Test list cases 1-12, one at a time (RED, then GREEN). The test file starts with `const guard = fx.forbidRealExec()`
and ends with a test that asserts `guard.calls` is empty.
- Move `swapWindow`, `WINDOW_MIN_MS` and `PREVIOUS_WINDOW_MS` from `capacity.cjs` to `backpressure.cjs` unchanged
  (with a local `gib`); `capacity.cjs` requires them from there. Export `swapWindow`, both constants and
  `FRESH_MS = 120000`.
- `evaluate({queue, held, heavySlots, pressure, swap, load1, cpus, config})` -> `{clear, failed, signals, light,
  text, failed_text}`. `signals` in this order, each `{id, ok, unknown, text}` plus its numbers:
  ```
  heavy_queue      ok = queue.heavy <= heavySlots
    `heavy queue <w> waiting for <s> slot(s) (<h> held)`            fail adds `, more than the slots`
  memory_pressure  ok = pressure !== 'critical'
    `memory pressure normal` | `memory pressure warn (not critical)` | `memory pressure critical` | `memory pressure unknown`
  swap             ok = rate === null || rate < config.swap_growth_gib_per_hour * GIB
    `swap written out at <r> GiB/h over <m>m, under <L> GiB/h`        fail `swap written out at <r> GiB/h over <m>m (limit <L> GiB/h)`
    unknown (rate null) `swap rate unknown (<swap.ignoredWhy>)`
  load             ok = load1 === null || cpus === null || load1 < cpus
    `load1 <x.xx> under <c> cpus` | fail `load1 <x.xx> at or above <c> cpus` | unknown `load1 unknown`
  light (not a signal)  `light queue <n> waiting (not a signal)`
  ```
  `<r>` is `(rate / GIB).toFixed(1)`, `<x.xx>` is `load1.toFixed(2)`, `<L>` the configured number as written.
  `text` joins the four signal texts and the light text with `; `; `failed_text` joins only the failing texts with `; `
  (empty when clear); `failed` lists the failing ids in signal order.
- `machineSignals({record, nowMs, env = {}, config, pulse})` -> `{source, at, age_ms, took_ms, why, pressure, load1,
  cpus, swap: {rate, minutes, ignoredWhy}, errors, source_text}`:
  ```
  reading = record && record.reading (an object with `at`), else none
  fresh   = reading && nowMs - Date.parse(reading.at) <= FRESH_MS        -> source 'record', from the reading, no pulse
  off     = env.AOFORGE_RESOURCES_NO_REFRESH === '1'                      -> source 'record' (why 'off') or 'none'
  else    p = pulse() (a throw -> as off with why 'failed')               -> source 'pulse'
  record swap: inputs.swap_rate finite -> {rate, minutes: inputs.window_minutes}, else {rate: null,
               ignoredWhy: 'no reading 10 min to 3 h old'}
  pulse swap:  sw = swapWindow(p, reading, config); sw.rate === null and the record swap has a rate -> the record swap
  ```
  `source_text`: `reading at HH:MM, <age> old` (fresh or with why: append ` (no new reading: <why>)`), `reading taken
  now in <took_ms> ms`, or `no reading (<why>)`. `<age>`: under 120 s `<n> s`, under 120 min `<n> min`, else `<n> h`
  (floor). A pulse whose memory or cpu is null leaves those signals unknown; its `errors` are carried through.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0</verify>
  <done>Cases 1-12 pass with RED evidence; every 95-06 case in capacity.test.cjs passes unchanged; `rg -n "^function swapWindow" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` prints nothing.</done>
  <recovery>If the move breaks a 95-06 case, restore capacity.cjs from HEAD, move only the function body first, then the constants, and rerun capacity.test.cjs after each step.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: probe.readPulse and backpressure.readLiveSlots</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs</files>
  <action>
Test list cases 13-18.
- `probe.test.cjs` has no real-exec guard today: add `const guard = fx.forbidRealExec()` at the top and a closing
  test asserting `guard.calls` is empty, so neither the new pulse cases nor any existing case can reach a real
  `sysctl`, `vm_stat`, `docker` or `ps`. If an existing case trips it, that case was reading the machine: give it a
  fake `exec` and name it in the SUMMARY.
- `probe.cjs`: `withDefaults` gains `timeoutMs` (undefined by default, so every existing reading keeps its 2000 ms
  constants); `readDarwin` and `readSwapCounters` use `o.timeoutMs || <their constant>` for the exec timeout and the
  failure text. `readPulse(opts)` -> `{schema: 1, at, kind: 'pulse', platform, took_ms, memory, swap, cpu, errors}`:
  `readMemory` then the swap counters (as `readLight`'s `swap-counters` step merges them), with `timeoutMs` defaulting
  to `PULSE_TIMEOUT_MS = 1000`. Never throws. Export `readPulse` and `PULSE_TIMEOUT_MS`.
- `backpressure.cjs` `readLiveSlots({paths, fs, isAlive})` -> `{queue: {heavy, light}, held: {heavy, light},
  waiting_by_session: {heavy: {<id>: n}, light: {<id>: n}}}`: live waiters from `listWaiters(paths.queueDir(kind))`,
  live holders from `listHolders(paths.slotsDir(kind))`. Files only: no exec, no write. A missing dir is 0.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0; then, when the 5-minute load in `uptime` is under 10, `~/.local/bin/heavy npm test` (run_in_background, once)</verify>
  <done>Cases 13-18 pass with RED evidence; both test files end with their `forbidRealExec` check passing; the full suite fails only on the known base failures.</done>
  <recovery>If an existing probe case changes its exec timeout, `timeoutMs` leaked into `withDefaults` with a default: it must stay undefined unless a caller passes it.</recovery>
</task>

</tasks>

## Test list

Fixtures (resource-fixtures.test.cjs):

- F1. `writeWaiters` writes `queue/heavy/<pid>.json` with the literal `{pid, session_id, label, since, reason}`; `writeHolders` writes `slot1/owner` and `slot1/meta.json` with the session id; `aliveOnly([7001])` is true for 7001 and false for 7002.
- F2. `pulseSeams()` answers sysctl and vm_stat byte for byte from `sysctlText`/`vmStatText`, records `{cmd, args, timeout}` per call, advances `now` by `stepMs`, answers `'timeout'` with `timedOut: true`, and throws `unexpected command in a pulse: docker` for docker.
- F3. `signalsCapacityFile({now, ageSec: 40})` has schema 1, `reading.at` 40 s before `now`, `limits.heavy_slots` 2 and `inputs.swap_rate` null; `swapRateGibH: 2.1` gives `2.1 * GIB`.

evaluate (backpressure.test.cjs; `config()` = defaults, `swap_growth_gib_per_hour` 1):

1. All clear: heavy 2 waiting for 2 slots with 2 held, light 0, normal, rate 0 over 62m, load1 3.18 on 10 cpus: `clear` true, `failed` [], `text` exactly `heavy queue 2 waiting for 2 slot(s) (2 held); memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)`.
2. Backlog: heavy 3 waiting for 2 slots: `failed` ['heavy_queue'], `failed_text` `heavy queue 3 waiting for 2 slot(s) (2 held), more than the slots`.
3. Edge: 2 waiting for 2 is clear; 0 waiting, 0 held is clear; 2 waiting for 1 slot fails.
4. Memory: `critical` fails (`memory pressure critical`); `warn` is clear (`memory pressure warn (not critical)`); null is clear and unknown (`memory pressure unknown`).
5. Swap: 2.1 GiB/h over 60m fails (`swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h)`); exactly 1.0 fails; 0.4 is clear; with `swap_growth_gib_per_hour: 3`, 2.1 is clear; rate null is clear and unknown (`swap rate unknown (no reading 10 min to 3 h old)`).
6. Load: 10.00 on 10 cpus fails (`load1 10.00 at or above 10 cpus`); 9.99 is clear; load1 null or cpus null is clear and unknown (`load1 unknown`).
7. Several at once: backlog, critical and load: `failed` ['heavy_queue', 'memory_pressure', 'load'] in that order, `failed_text` joins the three with `; `.
8. Light never fails: 9 light waiting is clear and the text ends `light queue 9 waiting (not a signal)`.

machineSignals (pulse = a function over `fx.pulseSeams`):

9. A record whose reading is 40 s old: source 'record', zero pulse calls, pressure and load from the reading, swap from `inputs.swap_rate`; `source_text` `reading at <HH:MM>, 40 s old`.
10. A record 3 min old: one pulse (calls `sysctl`, `vm_stat`), source 'pulse', `source_text` `reading taken now in 800 ms` with `stepMs: 400`. The record's own rate (2.1 GiB/h, 60m) is used because the pulse is under 10 min after it; with a record 30 min old whose swap-outs are 2 GiB below the pulse's, the rate comes from the window (4.0 GiB/h over 30m).
11. `AOFORGE_RESOURCES_NO_REFRESH=1` with a 3 min old record: zero calls, source 'record', `source_text` `reading at <HH:MM>, 3 min old (no new reading: off)`; with no record: source 'none', every signal unknown, `no reading (off)`.
12. Failure: sysctl times out in the pulse: pressure and load unknown, swap still from vm_stat, `errors` names `sysctl timed out after 1000 ms`; a pulse function that throws gives the record's reading with `(no new reading: failed)`; a 3.4.0 record (no `reading`) takes a pulse.

readPulse and readLiveSlots:

13. Darwin pulse (probe.test.cjs): exactly two calls, `sysctl` with `SYSCTL_ARGV` and `vm_stat`, each `timeout` 1000; no docker, ps or du; memory, cpu and `swap.swapouts_bytes` filled; `took_ms` 800 with `stepMs: 400`. Every existing probe case keeps its 2000 ms timeouts.
14. Linux pulse: `procFiles` under a temp `procRoot` gives memory, pressure, load and pswpout with zero exec calls.
15. Failure: sysctl `'timeout'` and vm_stat `'fail'`: memory and load null, two `errors`, no throw.
16. Isolation, several sessions: heavy waiters A 7001, B 7002 and 7003, C 7004 (dead by `aliveOnly`); heavy holders A 7101, B 7102 and a dead 7103; light waiter B 7201: `queue {heavy: 3, light: 1}`, `held {heavy: 2, light: 0}`, `waiting_by_session.heavy` `{A: 1, B: 2}`; every file byte-identical afterwards and no file added; the result is the same with `CLAUDE_CODE_SESSION_ID` set to A or B in `process.env` (nothing reads it).
17. Edge: a home with no queue or slot dirs gives zeros.
18. Guard: the `forbidRealExec` of backpressure.test.cjs and of probe.test.cjs (new in this TRD) each recorded no call.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- Before the full suite, read `uptime`; at a 5-minute load of 10 or more, wait 5 minutes and read it again (up to 6
  times); if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty; roadmap-reconcile
  E2E1 before `trd finalize`).
- `rg -n "process.env|os.homedir" plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs` prints nothing.
- Every new case uses `fx.makeResourceHome()` or no home at all; nothing reads the real `~/.claude`,
  `~/.cache/heavy-slots` or `~/.local/bin`.
</verification>

<success_criteria>
- RES-40: the four signals and their texts, light and unknown signals named but never failing (cases 1-8).
- RES-42: the freshness pick and the pulse with its 1000 ms timeouts and recorded calls (cases 9-15).
- RES-46: case 16, several sessions counted machine-wide and read only; case 18, no real exec.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/98-agent-backpressure/98-01-SUMMARY.md` via `aof-tools summary post`,
quoting case 1's `text` and case 10's `source_text` as printed. Executors: scoped tests through
`~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under the load rule; no subagents.
</output>
