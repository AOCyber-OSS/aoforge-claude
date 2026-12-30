---
objective: 100-heavy-jobs-follow-live-load
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
autonomous: true
requirements: [RES-50, RES-51, RES-56]
must_haves:
  truths:
    - "A heavy waiter is admitted only when the memory rule, a free slot and the four job signals (memory pressure not critical, swap written out under swap_growth_gib_per_hour, free swap at least swap_free_floor_gib, load1 under the cpus) all allow; an unknown signal is clear"
    - "Free swap under the floor holds a heavy job back with `free swap 1.6 GiB under the 3 GiB floor`; a swap total of 0 ignores it and a floor of 0 turns it off; the agent gate and evaluate() never see it"
    - "With no live heavy holder (any session, plugin or old script), a heavy job is admitted whatever the signals (the floor); the memory rule still applies"
    - "Every poll re-reads the signals: a spike closes admission on the next poll and a calm opens it on the next poll (2 s each)"
    - "The waiter line and its queue entry say `machine busy: <failing signals> (<source>); <n> heavy running` while the signals hold it back"
    - "runJob reads the signals from the capacity record when its reading is at most 120 s old (no command), else one pulse per poll whose memory answers the memory rule; AOFORGE_RESOURCES_NO_REFRESH=1 takes no pulse"
    - "Light waiters are never held back by the signals, and nothing here pauses or signals a running job"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
      provides: "jobSignals: 98's three machine signals with their texts plus swap_free; machineSignals also returns swap_free_bytes and swap_total_bytes; evaluate unchanged"
    - path: plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
      provides: "RESOURCE_DEFAULTS.swap_free_floor_gib 3"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "waitForSlot readMachine seam, the signals gate with the floor, the busy reason; runJob wiring through machineSignals and readPulse"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "machineSequence, pulseSequence"
  key_links:
    - from: "runner.cjs runJob"
      to: "backpressure.cjs machineSignals and jobSignals"
      via: "readMachine built per poll over the capacity record re-read by readLimits"
      pattern: "machineSignals|jobSignals"
    - from: "runner.cjs waitForSlot"
      to: "slots.freeSlots(...).held"
      via: "the floor: no live heavy holder admits whatever the signals"
      pattern: "held\\.length"
---

# TRD 100-01: Heavy jobs are admitted by live load

<objective>
Make a heavy slot follow the machine as it is now. A heavy waiter already re-reads its limits and the holders every
2 s poll (95-03); from this TRD it also reads four job signals on every poll (98's memory pressure, swap written out
and load1 against the cores, plus Mark's free-swap floor) and waits while one fails, unless no heavy job is running
at all (the floor). The waiter line and the queue entry say why. `runJob` feeds the signals from the capacity record
when it is at most 120 s old, else from a pulse whose memory also answers the memory rule.

Purpose: RES-50 (live admission, freshness, the reason), RES-51 (the floor, light lane ungated, no pausing), RES-56
(isolation, test hygiene). OBJECTIVE.md P-51 to P-54 and P-60 fix the signals, the freshness and the floors.
Output: `backpressure.jobSignals`, free swap in `machineSignals`, `swap_free_floor_gib`, the gate in
`runner.waitForSlot`, the wiring in `runner.runJob`, two fixtures.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`runner.waitForSlot(o)` today, per poll (lines 175-266): re-reads limits through `o.readLimits` after the first poll;
`const reading = s.readMemory()`; `memOk = !known || (effective >= limits.admitBytes && !critical)` with `effective =
available - recentAdmissions`; `free = slots.freeSlots({...base, kind, count})` (`free.held` is every live holder of
that kind, plugin or old script); FIFO `ahead`; claim when `memOk && ahead < free.free`. Otherwise `reason` is the
memory text (`memory: 3.0 GiB free (after 0.0 GiB just admitted), this job needs 5.0 GiB`) or `slots: 1/1 held by
...`; `slots.enqueue` / `slots.updateQueue` store it; the status line prints first, then once a minute, or at once on
`news` (count change, stuck set change, holder set change). `waitS` gives up with `{gaveUp, reason, held}`.

`backpressure.cjs` (98-01): `evaluate({queue, held, heavySlots, pressure, swap, load1, cpus, config})` builds four
signals in order heavy_queue, memory_pressure, swap, load, each `{id, ok, unknown, text, ...numbers}`; texts
`memory pressure critical`, `memory pressure warn (not critical)`, `swap written out at 2.1 GiB/h over 60m (limit 1
GiB/h)`, `swap rate unknown (no reading 10 min to 3 h old)`, `load1 32.10 at or above 10 cpus`, `load1 unknown`.
`machineSignals({record, nowMs, env, config, pulse})` -> `{source, pressure, load1, cpus, swap, errors, source_text}`:
the record's reading when at most `FRESH_MS` (120 s) old (no command), `pulse()` otherwise, none under
`AOFORGE_RESOURCES_NO_REFRESH=1`. `source_text`: `reading at 12:00, 40 s old`, `reading taken now in 30 ms`,
`reading at 12:00, 3 min old (no new reading: off)`, `no reading (off)`. Its internal `fieldsOf(reading)` reads
`memory.pressure`, `cpu.load1` and `cpu.count`; the reading's (and the pulse's) `swap` is `{total_bytes, used_bytes,
swapouts_bytes, ...}` from `vm.swapusage` (Linux: `SwapTotal`/`SwapFree`), and is not returned today.

`paths.RESOURCE_DEFAULTS` holds the `resources` settings (`swap_growth_gib_per_hour: 1`, `pressure_free_pct: 25`,
...); `resourceConfig` merges global-config.json over them. `paths.test.cjs` compares a merged config with
`{...RESOURCE_DEFAULTS, ...}`, so a new key needs no change there beyond its own case.

`probe.readPulse({exec, platform, procRoot, cpus, now, fs})` -> `{at, memory, swap, cpu, errors, took_ms}` (sysctl then
vm_stat, 1000 ms each). `gate-agents.js` and `resources-cli.cjs backpressureNow` call these three exactly so; copy
that call shape.

`runJob` (lines 456-500): `rc = readCap(capOpts)` once, then `waitForSlot({... readLimits: () => limitsFor(readCap(capOpts),
kind, label), readMemory: o.readMemory || (() => probe.readMemory({home, env, exec}))})`.

Tests (`runner.test.cjs`): `clock()` gives `{now, sleep, advance}` (sleep advances at once); `waitOpts(h, c, more)`
builds the options with `readMemory: () => mem(16)`, `exec: fx.fakeExec(fx.quietCpuScenario())`; `fx.makeResourceHome()`,
`fx.writeSlotDir`, `fx.writeHolders(h, kind, list)`, `fx.writeQueueEntry`, `fx.aliveOnly`, `fx.signalsCapacityFile`,
`fx.pulseSeams` exist; the file starts with `const realExecGuard = fx.forbidRealExec()` and ends with `no test in
this file called the real exec`.
</codebase_examples>

<anti_patterns>
- Do not use `evaluate()` for jobs: its heavy-queue signal counts the waiter's own queue and would hold the queue
  shut (P-51). `jobSignals` evaluates memory pressure, swap, free swap and load, and `evaluate`'s output stays
  byte-identical: the free-swap floor is heavy only (P-60), so the agent gate and the capacity check never see it.
- No other new number: load fails at `load1 >= cpus`, swap at `rate >= swap_growth_gib_per_hour * GIB`, free swap at
  `free < swap_free_floor_gib * GIB`, pressure at `critical`; freshness is 98's `FRESH_MS`; the poll stays 2000 ms.
- Nothing goes into the `heavy` shim (`plugins/aoforge/aoforge/bin/heavy`): the rule lives in the runner (P-59).
- The floor counts every live heavy holder (`free.held`), not only plugin holders and not only this session's.
- Never pause, stop or signal a holder; there is no code path that does.
- Fixtures are literal values typed here; no generated or randomised data, no property-based library.
</anti_patterns>

<error_recovery>
- Existing `waitForSlot` cases pass no `readMachine`: with none, the gate is off and every 93-05/95-xx case must pass
  unchanged. If one fails, the default path read signals it should not have.
- Existing `runJob` cases whose capacity file is over 120 s old (or missing) now take a pulse per poll through their
  fake `exec`. A case that asserts its exec calls changes as a named expected change (list each in the SUMMARY with
  the new calls); a case whose fake answers no `sysctl` gets unknown signals, which are clear.
- If the `forbidRealExec` guard trips, a pulse reached `probe.realExec`: pass `exec` (and `platform`, `procRoot`,
  `cpus`) through to `readPulse` exactly as `runJob` receives them.
- `fx.reading()` and `fx.sysctlText()` default to the 12-29 sticky swap (about 1.3 GiB free of 13 GiB), under the
  3 GiB floor; `fx.machineReading()` (8 GiB, 2 used) and `fx.pulseSeams()` (2 GiB used) are over it. A runJob case
  with a live heavy holder on the sticky defaults now waits on free swap: give that case `swap_free_floor_gib: 0` in
  its temp global config, or name it as an expected change. Never change the fixture defaults.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (the rule, P-51..P-54, P-60)
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs (RESOURCE_DEFAULTS)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (waitForSlot 158-267, runJob 456-500)
@plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs (evaluate 91-155, machineSignals 204-263)
@plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs (backpressureNow 209-236: the call shape)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (pulseSeams, signalsCapacityFile, writeHolders)
</context>

<gotchas>
- `memOk` already refuses on critical pressure (93 rule). Keep it: the job signals repeat it for the reason text,
  and the memory reason wins when both fail.
- Reason order when the job cannot claim: memory first (`!memOk`), then slots (no free slot for us), then
  `machine busy` (a slot is free but a signal fails and a heavy job runs). A change of which of the three holds the
  job back is news: print the status line at once.
- The pulse's memory replaces `readMemory` for that poll only when the test did not pass `o.readMemory`; a fresh
  record takes no pulse, so that poll still calls `readMemory` (one `sysctl`).
- `readMachine` that throws: keep waiting on memory and slots alone for that poll and print one line
  `[aoforge] could not read the machine signals (<message>); admitting on memory and slots` once (not every poll).
- HH:MM in `source_text` is local time; build expected texts the way 98-01's tests do.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures: a machine that changes per poll, and a pulse sequence</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Test list cases F1-F2 first (RED: the builder is missing), then the builders (export each):
- `machineSequence(states, {availGiB = 16} = {})` -> a `readMachine` seam for `waitForSlot`. Each call returns the
  next state (the last repeats): `{memory: {memory: {total_bytes: 32 GiB, available_bytes: availGiB GiB,
  available_pct: null, pressure}, swap: null, cpu: {}, errors: []}, signals: jobSignals-shaped {clear, failed,
  signals, text, failed_text, source_text}}` built from `{load1, cpus = 10, pressure = 'normal', swapRateGibH = 0,
  minutes = 62, swapFreeGib = 6, swapTotalGib = 8, floorGib = 3, sourceText = 'reading taken now in 0 ms'}` with the
  same texts `jobSignals` prints (write them as literals here, not by calling `jobSignals`). `seq.calls` counts calls. A state `'throw'` throws `machine read
  failed`.
- `pulseSequence(loads, opts)` -> `pulseSeams`-shaped seams whose `sysctl` answer uses `loads[i]` as load1 on the
  i-th sysctl call (the last repeats); everything else as `pulseSeams` (records `{cmd, args, timeout}`, `stepMs`).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F2 pass with RED evidence; every existing fixture case still passes.</done>
  <recovery>If a literal disagrees with what Task 2 prints, change the literal and its F case together; never derive one from the code under test.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: jobSignals with the free-swap floor, and the signals gate with the floor in waitForSlot</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Test list cases 1-14 (with 3b and 13b), one at a time (RED, then GREEN).
- `paths.RESOURCE_DEFAULTS` gains `swap_free_floor_gib: 3` with a comment (TRD 100-01, Mark 12-30: heavy jobs wait
  while free swap is under it; 0 turns it off).
- `machineSignals` also returns `swap_free_bytes` and `swap_total_bytes` (`total_bytes - used_bytes` and
  `total_bytes` of the reading or the pulse it used; null when either is not a number). Additive only: every 98-01
  case and the agent gate's use of it are unchanged.
- `backpressure.jobSignals({pressure, swap, swap_free_bytes, swap_total_bytes, load1, cpus, config, source_text})` ->
  `{clear, failed, signals, text, failed_text, source_text}` with the signals in this order: memory_pressure, swap,
  swap_free, load. The first, second and fourth are built by the same per-signal code `evaluate` uses (factor the
  three builders out; `evaluate`'s result is unchanged and every 98-01 case passes as it is). `swap_free`:
  ```
  floor = config.swap_free_floor_gib (a number; 0 or not a number -> off)
  total === 0                -> ok, unknown false, `no swap configured (free swap ignored)`
  off                        -> ok, `free swap floor off`
  free or total unknown      -> ok, unknown, `free swap unknown`
  free >= floor * GIB        -> ok, `free swap <f> GiB, at or over the <floor> GiB floor`
  else                       -> fails, `free swap <f> GiB under the <floor> GiB floor`
  ```
  `<f>` is one decimal (`gib()`), `<floor>` the configured number as written. Export `jobSignals`.
- `waitForSlot`: a new optional seam `o.readMachine()` -> `{memory, signals}`. Absent: `{memory: s.readMemory(),
  signals: null}` (no gate). Per poll:
  ```
  machine = readMachine()   (a throw: {memory: s.readMemory(), signals: null}, one stderr line once)
  memOk   = as today, from machine.memory
  free    = slots.freeSlots(kind, count);  heavyRunning = free.held.length (kind heavy)
  busy    = o.kind === 'heavy' && machine.signals && !machine.signals.clear && heavyRunning > 0
  claim when memOk && !busy && ahead < free.free
  reason  = !memOk -> the memory text | ahead >= free.free -> the slots text |
            busy -> `machine busy: <signals.failed_text> (<signals.source_text>); <heavyRunning> heavy running`
  news    also when the reason's kind (memory | slots | busy) changes
  ```
  The light lane never reads `signals`. The claim, the queue entry, the deadline and the exit-75 message are unchanged
  except that they carry the new reason.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/hooks/gate-agents.test.js` exits 0</verify>
  <done>Cases 1-14, 3b and 13b pass with RED evidence; every 98-01 case, every gate-agents case and every existing runner case passes unchanged; `rg -n "evaluate\(" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` and `rg -n "swap_free" plugins/aoforge/hooks/gate-agents.js` print nothing.</done>
  <recovery>If factoring the builders changes an `evaluate` text, restore backpressure.cjs from HEAD and duplicate the three builders into jobSignals instead; byte-identical 98 texts matter more than sharing.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: runJob reads the signals from the record or a pulse every poll</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Test list cases 15-19.
- In `runJob`, keep the latest readCapacity result (`rcNow`, set by the first read and by every `readLimits` call) and
  build `readMachine` for heavy jobs only:
  ```
  let pulsed = null
  sig = bp.machineSignals({record: rcNow.capacity, nowMs: ss.now(), env, config,
          pulse: () => (pulsed = probe.readPulse({exec: o.exec, platform: o.platform, procRoot: o.procRoot,
                                                  cpus: o.cpus, now: ss.now, fs: ss.fs}))})
  memory = o.readMemory ? o.readMemory()
         : pulsed ? {memory: pulsed.memory, swap: pulsed.swap, cpu: pulsed.cpu, errors: pulsed.errors}
         : probe.readMemory({home, env, exec: o.exec})
  return {memory, signals: bp.jobSignals({...sig, config, source_text: sig.source_text})}
  ```
  `config` is `resourceConfig({home, fs, env})`, read once. A light job gets no `readMachine` (its polls run exactly
  as before). `readMachine` is built after `rc` so a missing record (`rc.capacity` null) takes a pulse unless
  `AOFORGE_RESOURCES_NO_REFRESH=1`.
- Header comment of runner.cjs: one paragraph for TRD 100-01 (the three signals, the floor, freshness).
- Close with one full suite (see verification).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0; then the full suite under the load rule</verify>
  <done>Cases 15-19 pass with RED evidence; runner.test.cjs ends with its `forbidRealExec` case passing; the full suite fails only on the known base failures.</done>
  <recovery>If an existing runJob case now waits forever, its record is stale and its fake sysctl reports a high load with a live heavy holder: give the case a fresh `fx.signalsCapacityFile({now})` or name the change.</recovery>
</task>

</tasks>

## Test list

Fixtures (resource-fixtures.test.cjs):

- F1. `machineSequence([{load1: 32.1}, {load1: 4}])`: the first call's `signals.clear` is false, `failed` ['load'], `failed_text` `load1 32.10 at or above 10 cpus`; the second and third are clear; `calls` 3; a `'throw'` state throws `machine read failed`.
- F2. `pulseSequence([30, 3])`: the first sysctl answer carries load1 30, the second and later 3; vm_stat as `pulseSeams`; calls recorded with timeout 1000 when called through `probe.readPulse`.

jobSignals (backpressure.test.cjs):

1. Clear: normal, swap 0 over 62m, 6.0 of 8.0 GiB swap free, load1 3.18 on 10: `clear` true, `text` exactly `memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; free swap 6.0 GiB, at or over the 3 GiB floor; load1 3.18 under 10 cpus`; `source_text` passed through.
2. Load: 10.00 on 10 fails (`failed` ['load']); 9.99 is clear.
3. Swap 2.1 GiB/h over 60m fails; critical fails; warn is clear; pressure, swap, free swap and load all unknown is clear with `memory pressure unknown; swap rate unknown (no reading 10 min to 3 h old); free swap unknown; load1 unknown`.
3b. The free-swap floor (Mark 12-30): 1.6 GiB free of 14 fails with `free swap 1.6 GiB under the 3 GiB floor` (`failed` ['swap_free']); exactly 3.0 GiB is clear; swap total 0 is clear with `no swap configured (free swap ignored)`; `swap_free_floor_gib: 0` is clear with `free swap floor off`; `swap_free_floor_gib: 1` makes 1.6 GiB clear. Free swap and load failing together: `failed` ['swap_free', 'load'] in that order.
4. `evaluate` is unchanged: case 1 of 98-01 gives its exact `text` (a guard on the refactor); `machineSignals` on a record whose reading has `swap {total_bytes: 14 GiB, used_bytes: 12.4 GiB}` returns `swap_free_bytes` 1.6 GiB and `swap_total_bytes` 14 GiB, and every other field as before; `resourceConfig` with no file has `swap_free_floor_gib` 3 (paths.test.cjs).

The gate (runner.test.cjs, `waitOpts` with `count: 2`, fake clock):

5. Spike then calm: B holds heavy slot1 (alive); A's `readMachine` is `machineSequence([{load1: 32.1}, {load1: 32.1}, {load1: 4}])`: A waits two polls, the line says `waiting for a heavy slot: machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s`, A's queue entry `reason` is the same text, and A claims slot2 on the third poll after 4 s of fake time.
6. Tightens mid-wait: both slots held, poll 2 frees slot2 while load1 is 25: the reason changes from slots to machine busy and the line prints at once (not a minute later); poll 3 at load1 5 claims.
7. Floor: no heavy holder, load1 50 and swap 3 GiB/h: claimed on the first poll, nothing printed.
8. Floor edge: only light holders and an empty heavy dir: claimed on the first poll; an old-script heavy holder (owner line, no meta) is a heavy job running: A waits on machine busy.
9. Memory first: load1 40 with 1 GiB free and a heavy holder: the memory reason is shown; with memory back to 16 GiB the reason becomes machine busy.
10. Light lane: a light waiter with `readMachine` at load1 50 and a heavy holder claims a free light slot at once.
11. Unknown is clear: signals all unknown (`clear` true) with a heavy holder: claimed on the first poll.
12. A `readMachine` that throws on every call: one `could not read the machine signals (machine read failed); admitting on memory and slots` line in all, and the job claims on memory and slots.
13. Deadline: load1 30 for the whole wait with `waitS` 6: gives up with `reason` `machine busy: load1 30.00 at or above 10 cpus (...); 1 heavy running` and the 75 message names it.
13b. Free swap holds a heavy job back and never a first one: B's heavy holder and `machineSequence([{swapFreeGib: 1.6, swapTotalGib: 14}])`: A waits with `machine busy: free swap 1.6 GiB under the 3 GiB floor (reading taken now in 0 ms); 1 heavy running`; with no heavy holder A claims at once (the floor); a light waiter claims at once.
14. Isolation: B holds slot1 and has 6 live heavy queue entries younger than A's (98's backlog: more waiters than the 2 slots); with load1 4, A (ahead 0) claims slot2 at once: the queue is never a job signal. Run again with load1 30: A waits on `machine busy ...; 1 heavy running` (B's holder is the heavy job running); B's slot dir, meta and six queue entries are byte-identical afterwards and only A's entry carries A's reason.

runJob wiring (temp home, fake spawn, `fx.pulseSequence`):

15. A record whose reading is 40 s old (`fx.signalsCapacityFile({now, ageSec: 40, load1: 3})`): no pulse; each poll calls `sysctl` once (readMemory) and no `vm_stat`.
16. A record 3 min old: each poll takes one pulse (`sysctl`, `vm_stat`, timeout 1000) and no separate readMemory; the pulse's `available_bytes` decides the memory rule.
17. Live end to end: B holds heavy slot1; pulse loads [30, 30, 3]: the job waits two polls (4 s fake), then runs; the job record has `waited_ms` 4000 and exit 0; slot released.
18. `AOFORGE_RESOURCES_NO_REFRESH=1` with a 3 min old record at load1 30 and B's holder: no pulse; the record's reading holds A back with `(reading at <HH:MM>, 3 min old (no new reading: off))`; with no record at all the signals are unknown and A claims.
19. Guard: `no test in this file called the real exec` passes (and the same in backpressure.test.cjs).

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/hooks/gate-agents.test.js</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background)</test>
</validation_gates>

<verification>
- Post the SUMMARY (`aof-tools summary post`), run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd finalize
  100-01`, then the full suite, then post the SUMMARY again with the full-suite line. `trd finalize` first keeps the
  roadmap-reconcile E2E1 self-check green.
- Full suite: read `uptime` first; at a 5-minute load of 10 or more wait 5 minutes and read it again (up to 6 times).
  There is no run-anyway fallback: if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty).
- Every new case uses `fx.makeResourceHome()` (temp home under `/private/tmp`) or no home; nothing reads the real
  `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`.
</verification>

<success_criteria>
- RES-50: cases 1-6, 3b, 9, 13, 13b and 15-18 (the four job signals per poll, the free-swap floor and its two off
  switches, freshness, the reason in the line and the entry); case 4 (the agent gate's `evaluate` unchanged).
- RES-51: cases 7, 8, 10, 11 and 13b (the floor, light ungated, unknown clear); no code signals a holder.
- RES-56: case 14 (B's holder counts for the floor, B's queue is no signal, B's files unchanged); case 19.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-01-SUMMARY.md` via `aof-tools summary
post`, quoting case 5's waiting line and case 18's reason as printed, and listing every named expected test change.
Executors: scoped tests through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end under
the load rule; no subagents.
</output>
