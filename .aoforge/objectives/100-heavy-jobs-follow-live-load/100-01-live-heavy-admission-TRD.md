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
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
autonomous: true
requirements: [RES-50, RES-51, RES-56]
must_haves:
  truths:
    - "A heavy waiter is admitted only when the memory rule, a free slot and the four job signals (memory pressure not critical, swap written out under swap_growth_gib_per_hour, free swap not under swap_free_floor_gib while swap is written out, load1 under the cpus) all allow; an unknown signal is clear"
    - "Low free swap alone is clear and says so (`free swap 1.6 GiB under the 3 GiB floor, swap not being written out`); it fails only with swap written out at the swap rule (Mark 12-30); a swap total of 0 ignores it, a floor of 0 turns it off; the agent gate and evaluate() never see it"
    - "With no live, non-stuck heavy holder (any session, plugin or old script), a heavy job is admitted whatever the signals (the floor), the signals are not read, and the claim re-checks it under the slot lock so several waiters polling together admit exactly one; the memory rule still applies"
    - "A stuck holder (95-02) still holds its slot but is not a heavy job running; the reason names it (`1 stuck not counted`)"
    - "Every poll re-reads the signals: a spike closes admission on the next poll and a calm opens it on the next poll (2 s each)"
    - "Signals come from the capacity record when at most 120 s old, else the shared pulse cache <stateDir>/pulse.json when at most 120 s old, else one pulse by the winner of the cache lock; a lost lock takes no pulse; at most one pulse per 120 s on the machine; AOFORGE_RESOURCES_NO_REFRESH=1 takes none"
    - "Light waiters are never held back by the signals, and nothing here pauses or signals a running job"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
      provides: "jobSignals (four signals, swap_free per Mark's option 1); machineSignals returns swap_free_bytes/swap_total_bytes and reads/writes the shared pulse cache when given pulseCache; evaluate unchanged"
    - path: plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
      provides: "RESOURCE_DEFAULTS.swap_free_floor_gib 3; pulseFile, pulseLockFile"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
      provides: "claimSlot({requireNoHeavyHolder, stuckKeys}): claimUnderLock returns null while a live non-stuck heavy holder exists"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "waitForSlot readMachine({signals}) seam, the gate with the floor (stuck excluded, signals skipped with none running), the busy reason; runJob wiring through machineSignals and the pulse cache"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "machineSequence, pulseSequence, pulseCacheFile"
  key_links:
    - from: "runner.cjs runJob"
      to: "backpressure.cjs machineSignals and jobSignals"
      via: "readMachine built per poll over the capacity record re-read by readLimits, with pulseCache"
      pattern: "machineSignals|jobSignals|pulseCache"
    - from: "runner.cjs waitForSlot"
      to: "slots.claimSlot requireNoHeavyHolder"
      via: "the floor re-checked under the claim lock"
      pattern: "requireNoHeavyHolder"
---

# TRD 100-01: Heavy jobs are admitted by live load

<objective>
Make a heavy slot follow the machine as it is now. A heavy waiter already re-reads its limits and the holders every
2 s poll (95-03); from this TRD it also reads four job signals on every poll (98's memory pressure, swap written out
and load1 against the cores, plus Mark's free-swap floor) and waits while one fails, unless no heavy job is running
(the floor: no live holder that is not stuck). The floor is re-checked under the slot lock. The waiter line and the
queue entry say why. `runJob` feeds the signals from the capacity record when it is at most 120 s old, else from a
pulse shared by every waiter on the machine through `<stateDir>/pulse.json`.

Purpose: RES-50 (live admission, freshness, the reason), RES-51 (the floor, light lane ungated, no pausing), RES-56
(isolation, test hygiene). OBJECTIVE.md P-51 to P-54 and P-60 (Mark's option 1) fix the signals, the freshness, the
cache and the floor.
Output: `backpressure.jobSignals`, free swap and the pulse cache in `machineSignals`, `swap_free_floor_gib`, the claim
predicate in `slots.claimSlot`, the gate in `runner.waitForSlot`, the wiring in `runner.runJob`, three fixtures.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`runner.waitForSlot(o)` today, per poll (lines 175-266): re-reads limits through `o.readLimits` after the first poll;
`const reading = s.readMemory()`; `memOk = !known || (effective >= limits.admitBytes && !critical)`; `free =
slots.freeSlots({...base, kind, count})` (`free.held` is every live holder of that kind, plugin or old script); FIFO
`ahead`; claim when `memOk && ahead < free.free` via `slots.claimSlot({...base, kind, count, pid, cwd, command,
meta})`. After a failed claim, `heldNow = markStuck(o, s, freeSlots(...).held)` adds each holder's 95-02 verdict
(`h.stuck.stuck`) from `stuck.observe` (its ps sample is throttled to once a minute and shared through progress.json).
`reason` is the memory text or `slots: 1/1 held by ...`; `slots.enqueue` / `slots.updateQueue` store it; the status
line prints first, then once a minute, or at once on `news`.

`slots.claimSlot(o)` takes the per-kind claim lock (`takeClaimLock`, mkdir) and calls `claimUnderLock(o, s)`, which
walks slot1..count and writes the first free one (owner line, then meta.json field by field); it returns null when
none is free. `freeSlots` filters `listHolders` by `h.alive` and not reclaimable.

`backpressure.cjs` (98-01): `evaluate({queue, held, heavySlots, pressure, swap, load1, cpus, config})` builds four
signals heavy_queue, memory_pressure, swap, load, each `{id, ok, unknown, text, ...numbers}`; texts `memory pressure
critical`, `swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h)`, `swap rate unknown (no reading 10 min to 3 h
old)`, `load1 32.10 at or above 10 cpus`, `load1 unknown`. `machineSignals({record, nowMs, env, config, pulse})`
(lines 204-263): the record's reading when at most `FRESH_MS` (120 s) old (`fromRecord(null)`), `noNew('off')` under
`AOFORGE_RESOURCES_NO_REFRESH=1`, else `p = pulse()` (a throw: `noNew('failed')`) and `swapWindow(p, reading, cfg)`;
`source_text` `reading at 12:00, 40 s old`, `reading taken now in 30 ms`, `reading at 12:00, 3 min old (no new
reading: off)`, `no reading (off)`. The reading's and the pulse's `swap` is `{total_bytes, used_bytes,
swapouts_bytes}`, not returned today.

`probe.readPulse({exec, platform, procRoot, cpus, now, fs})` -> `{at, memory, swap, cpu, errors, took_ms}`. `paths`:
`stateDir = <runtime home>/state/resources` (or `AOFORGE_RESOURCES_DIR`), `RESOURCE_DEFAULTS` merged by
`resourceConfig`.

Tests (`runner.test.cjs`): `waitOpts(h, c, more)` and `jobOpts(h, more)` (readMemory 16 GiB, `fx.fakeExec(
fx.quietCpuScenario())`, platform darwin, cpus 10); `capacityAt(h, limits, checkedAt = T0 - 30 min)`;
`sessionHolder(h, n, {pid, session})`; `fx.stalledOldScript(h, {now})` (a stuck old-script holder in heavy slot1);
`fx.scriptedClock`; the file starts with `const realExecGuard = fx.forbidRealExec()` and ends with `no test in this
file called the real exec`.
</codebase_examples>

<anti_patterns>
- Do not use `evaluate()` for jobs: its heavy-queue signal counts the waiter's own queue and would hold the queue
  shut (P-51). `evaluate`'s output stays byte-identical; the free-swap signal is heavy only (P-60).
- No other new number: load fails at `load1 >= cpus`, swap at `rate >= swap_growth_gib_per_hour * GIB`, free swap at
  `free < swap_free_floor_gib * GIB` AND the swap signal failing; freshness is `FRESH_MS`; the pulse lock goes stale
  after 10 s; the poll stays 2000 ms.
- Nothing goes into the `heavy` shim (`plugins/aoforge/aoforge/bin/heavy`): the rule lives in the runner (P-59).
- The floor counts every live, non-stuck heavy holder, any session, plugin or old script. A stuck holder still holds
  its slot: the slots rule is unchanged.
- The pulse cache names no session and no job: `{schema: 1, at, took_ms, memory, swap, cpu, errors}` only.
- Never pause, stop or signal a holder; there is no code path that does.
- Fixtures are literal values typed here; no generated or randomised data, no property-based library.
- No full local `npm test`: CI's `test (npm test, gated)` is the full-suite gate (P-61).
</anti_patterns>

<error_recovery>
- Existing `waitForSlot` cases pass no `readMachine`: with none, the gate is off and the poll runs in today's order
  (memory, slots, claim, markStuck after a failed claim). Every 93-05/95-xx case must pass unchanged.
- **Pinned tests (name each in the SUMMARY; fix the fixture, never the assertion):** runner.test.cjs `96-05 9.`
  (one sysctl for the whole wait: the inline reading is fresh, so no pulse) and `96-05 13.` (B makes zero exec calls:
  no heavy holder, so the floor skips the signals and markStuck); `95-03 1.` to `95-03 10.`, whose `capacityAt`
  record is 30 min old: make `capacityAt` also write a calm `fx.pulseCacheFile(h, {now: T0})` so their polls read the
  cache and take no pulse, and `95-03 10.` still counts one readCapacity per poll; `15 (93-08).` (stale record, one
  refresh spawned: give it the same calm cache if it holds a heavy holder); the `95-02 6.`, `7.`, `8.` and `13c.`
  waiters behind stuck holders (markStuck now runs before the claim on gated heavy polls with holders: run it once per
  poll and reuse that `heldNow` for the reason); the 95-02 heartbeat cases (`95-02 1.` to `4b.`) are untouched here.
- If the `forbidRealExec` guard trips, a pulse reached `probe.realExec`: pass `exec`, `platform`, `procRoot` and
  `cpus` through to `readPulse` exactly as `runJob` receives them.
- `fx.reading()` and `fx.sysctlText()` default to the 12-29 sticky swap (about 1.3 GiB free of 13 GiB). Under Mark's
  option 1 that alone is clear, so no case changes for free swap unless it also writes swap out (then the `swap` signal
  already fails). Never change the fixture defaults.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (the rule, P-51..P-54, P-60, P-61)
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs (RESOURCE_DEFAULTS, resourcePaths)
@plugins/aoforge/aoforge/bin/lib/resources/slots.cjs (claimSlot 123-136, claimUnderLock 138-222, freeSlots 224-231)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (markStuck 112-126, waitForSlot 158-267, runJob 456-500)
@plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs (evaluate 91-155, machineSignals 204-263)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (pulseSeams, signalsCapacityFile, stalledOldScript)
</context>

<gotchas>
- `memOk` already refuses on critical pressure (93 rule). Keep it: the memory reason wins when both fail.
- Reason order when the job cannot claim: memory (`!memOk`), then slots (no free slot for us), then `machine busy` (a
  slot is free but a signal fails and a heavy job runs, or the locked re-check found one). A change of which of the
  three holds the job back is news: print the line at once.
- The pulse's memory replaces `readMemory` for that poll only when the caller did not pass `o.readMemory`; a fresh
  record or cache takes no pulse, so that poll still calls `readMemory`.
- `readMachine` that throws: wait on memory and slots alone for that poll and print one line
  `[aoforge] could not read the machine signals (<message>); admitting on memory and slots` once.
- Pulse cache writes are atomic: write `pulse.json.<pid>.tmp`, then rename. Take the lock with
  `fs.openSync(pulseLockFile, 'wx')`; on EEXIST take it over only when its mtime is over 10 s old; always remove it in
  `finally`. A cache file that does not parse is no cache.
- HH:MM in `source_text` is local time; build expected texts the way 98-01's tests do.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures: a machine that changes per poll, a pulse sequence and a pulse cache file</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Test list cases F1-F3 first (RED: the builder is missing), then the builders (export each):
- `machineSequence(states, {availGiB = 16} = {})` -> a `readMachine` seam for `waitForSlot`, called as
  `readMachine({signals})`. Each call returns the next state (the last repeats): `{memory: {memory: {total_bytes:
  32 GiB, available_bytes: availGiB GiB, available_pct: null, pressure}, swap: null, cpu: {}, errors: []}, signals}`;
  `signals` is null when called with `{signals: false}`, else jobSignals-shaped `{clear, failed, signals, text,
  failed_text, source_text}` built from `{load1, cpus = 10, pressure = 'normal', swapRateGibH = 0, minutes = 62,
  swapFreeGib = 6, swapTotalGib = 8, floorGib = 3, sourceText = 'reading taken now in 0 ms'}` with the texts
  `jobSignals` prints, written as literals here (never by calling `jobSignals`). `seq.calls` counts calls and
  `seq.signalCalls` those with `signals: true`. A state `'throw'` throws `machine read failed`.
- `pulseSequence(loads, opts)` -> `pulseSeams`-shaped seams whose `sysctl` answer uses `loads[i]` as load1 on the
  i-th sysctl call (the last repeats); everything else as `pulseSeams`.
- `pulseCacheFile(h, {now, ageSec = 0, load1 = 1.2, pressure = 1, swapUsedMiB = 2048})` writes a calm
  `<stateDir>/pulse.json` (`{schema: 1, at, took_ms: 30, memory, swap, cpu, errors: []}`) at `now - ageSec` and
  returns its path.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F3 pass with RED evidence; every existing fixture case still passes.</done>
  <recovery>If a literal disagrees with what Task 2 prints, change the literal and its F case together; never derive one from the code under test.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: jobSignals with Mark's free-swap rule, and the shared pulse cache in machineSignals</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs</files>
  <action>
Test list cases 1-8, one at a time (RED, then GREEN).
- `paths.RESOURCE_DEFAULTS` gains `swap_free_floor_gib: 3` (comment: TRD 100-01, Mark 12-30: with swap written out,
  heavy jobs wait while free swap is under it; 0 turns it off). `resourcePaths` gains `pulseFile`
  (`<stateDir>/pulse.json`) and `pulseLockFile` (`<stateDir>/pulse.lock`).
- `machineSignals` also returns `swap_free_bytes` and `swap_total_bytes` (from the reading, cache or pulse it used;
  null when either is not a number). New optional `pulseCache: {file, lockFile, fs}`. With it, after the fresh-record
  check and the NO_REFRESH check:
  ```
  cached = parse(file); if cached && nowMs - Date.parse(cached.at) <= FRESH_MS:
      use it as the pulse, source 'cache', source_text `pulse at <HH:MM>, <age> old (shared)`
  else if lock taken (wx; EEXIST and mtime > 10 s: unlink, retry once):
      p = pulse(); write file atomically; unlink lock (finally); source 'pulse', as today
  else (lost):  noNew('another reader is taking a new one')   -> record with its age, or none
  ```
  Without `pulseCache` it behaves exactly as today (the agent gate and `resources-cli backpressureNow` pass none).
- `backpressure.jobSignals({pressure, swap, swap_free_bytes, swap_total_bytes, load1, cpus, config, source_text})` ->
  `{clear, failed, signals, text, failed_text, source_text}` with the signals memory_pressure, swap, swap_free, load.
  Build the first, second and fourth with the per-signal code `evaluate` uses (factor the three builders out;
  `evaluate`'s result is unchanged). `swap_free` (Mark's option 1):
  ```
  floor = config.swap_free_floor_gib (0 or not a number -> off); writing = the swap signal failed (not unknown)
  total === 0             -> ok, `no swap configured (free swap ignored)`
  off                     -> ok, `free swap floor off`
  free or total unknown   -> ok, unknown, `free swap unknown`
  free >= floor * GIB     -> ok, `free swap <f> GiB, at or over the <floor> GiB floor`
  swap rate unknown       -> ok, `free swap <f> GiB under the <floor> GiB floor, swap rate unknown`
  !writing                -> ok, `free swap <f> GiB under the <floor> GiB floor, swap not being written out`
  else                    -> fails, `free swap <f> GiB under the <floor> GiB floor and swap is being written out`
  ```
  `<f>` one decimal (`gib()`), `<floor>` as configured. Export `jobSignals`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/hooks/gate-agents.test.js` exits 0</verify>
  <done>Cases 1-8 pass with RED evidence; every 98-01 case and every gate-agents case passes unchanged; `rg -n "swap_free|pulseCache" plugins/aoforge/hooks/gate-agents.js` prints nothing.</done>
  <recovery>If factoring the builders changes an `evaluate` text, restore backpressure.cjs from HEAD and duplicate the three builders into jobSignals instead; byte-identical 98 texts matter more than sharing.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The gate in waitForSlot, the floor under the claim lock, and runJob's wiring</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Test list cases 9-27, one at a time.
- `slots.claimSlot(o)`: new optional `o.requireNoHeavyHolder` (boolean) and `o.stuckKeys` (a Set of `slot:pid`). In
  `claimUnderLock`, before writing, when `requireNoHeavyHolder`: list the heavy dir's live holders (the `freeSlots`
  filter) and return null if any has a key not in `stuckKeys`. The claim lock already serialises claimers, so a
  holder another waiter wrote a moment ago is seen here.
- `waitForSlot`: new optional seam `o.readMachine({signals})` -> `{memory, signals}`. Absent: today's poll exactly.
  Present and `o.kind === 'heavy'`, per poll:
  ```
  free     = slots.freeSlots(kind, count); heldNow = free.held.length ? markStuck(o, s, free.held) : []
  running  = heldNow not stuck;  stuckN = heldNow stuck
  machine  = readMachine({signals: running.length > 0})   (a throw: {memory: s.readMemory(), signals: null}, one line once)
  memOk    = as today, from machine.memory
  busy     = running.length > 0 && machine.signals && !machine.signals.clear
  claim when memOk && !busy && ahead < free.free, with
           requireNoHeavyHolder: running.length === 0 (a floor admission: the signals were not read),
           stuckKeys: keys of stuckN; a claim made with clear signals passes no predicate
           (a null claim with a free slot is machine busy; the next poll reads the signals)
  reason   = !memOk -> memory | ahead >= free.free -> slots |
             busy or null claim -> `machine busy: <failed_text> (<source_text>); <n> heavy running[, <m> stuck not counted]`
  ```
  When the claim came back null because of the locked re-check, read the signals on the next poll as usual (a heavy
  job now runs). Reuse `heldNow` for the slots reason and the stuck news (one markStuck per poll). The light lane
  keeps today's poll. Claim, queue entry, deadline and exit-75 message are unchanged except for the reason.
- `runJob`, heavy jobs only: keep the latest readCapacity result (`rcNow`) and build
  ```
  readMachine({signals}):
    if !signals: return {memory: o.readMemory ? o.readMemory() : probe.readMemory({home, env, exec}), signals: null}
    let pulsed = null
    sig = bp.machineSignals({record: rcNow.capacity, nowMs: ss.now(), env, config,
            pulse: () => (pulsed = probe.readPulse({exec, platform, procRoot, cpus, now: ss.now, fs: ss.fs})),
            pulseCache: {file: paths.pulseFile, lockFile: paths.pulseLockFile, fs: ss.fs}})
    memory = o.readMemory ? o.readMemory() : pulsed ? pulsed-as-memory : probe.readMemory({home, env, exec})
    return {memory, signals: bp.jobSignals({...sig, config})}
  ```
  `config` is `resourceConfig({home, fs, env})`, read once. A light job gets no `readMachine`.
- Header comment of runner.cjs: one paragraph for TRD 100-01 (the four signals, the floor and its lock, the cache).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>Cases 9-27 pass with RED evidence; every pinned case named in error_recovery passes with its fixture change named; runner.test.cjs ends with its `forbidRealExec` case passing; `rg -n "evaluate\(" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` prints nothing.</done>
  <recovery>If an existing runJob case now waits forever, its record is stale and its fake reports a high load with a live heavy holder: give it `fx.pulseCacheFile(h, {now})` (calm) or name the change.</recovery>
</task>

</tasks>

## Test list

Fixtures (resource-fixtures.test.cjs):

- F1. `machineSequence([{load1: 32.1}, {load1: 4}])`: the first `readMachine({signals: true})` has `signals.clear` false, `failed` ['load'], `failed_text` `load1 32.10 at or above 10 cpus`; the second and third are clear; `readMachine({signals: false})` has `signals` null; `calls` 4, `signalCalls` 3; a `'throw'` state throws `machine read failed`.
- F2. `pulseSequence([30, 3])`: the first sysctl answer carries load1 30, the second and later 3; calls recorded with timeout 1000 through `probe.readPulse`.
- F3. `pulseCacheFile(h, {now, ageSec: 40})` writes a pulse.json under the temp home's state dir whose `at` is 40 s before `now`, with no session or job field.

jobSignals and machineSignals (backpressure.test.cjs, paths.test.cjs):

1. Clear: normal, swap 0 over 62m, 6.0 of 8.0 GiB free, load1 3.18 on 10: `text` exactly `memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; free swap 6.0 GiB, at or over the 3 GiB floor; load1 3.18 under 10 cpus`.
2. Load 10.00 on 10 fails (`failed` ['load']); 9.99 is clear. Swap 2.1 GiB/h fails; critical fails; warn is clear; all unknown is clear with `memory pressure unknown; swap rate unknown (no reading 10 min to 3 h old); free swap unknown; load1 unknown`.
3. Mark's option 1: 1.6 GiB free of 14 with swap at 0.2 GiB/h is clear with `free swap 1.6 GiB under the 3 GiB floor, swap not being written out`; with swap rate unknown, clear with `..., swap rate unknown`; with swap at 2.1 GiB/h, `failed` ['swap', 'swap_free'] and the swap_free text `free swap 1.6 GiB under the 3 GiB floor and swap is being written out`; exactly 3.0 GiB is clear; total 0 is clear with `no swap configured (free swap ignored)`; floor 0 is clear with `free swap floor off`.
4. `evaluate` is unchanged: 98-01 case 1's exact `text`; `machineSignals` on a record with `swap {total_bytes: 14 GiB, used_bytes: 12.4 GiB}` returns `swap_free_bytes` 1.6 GiB and `swap_total_bytes` 14 GiB; without `pulseCache` every 98-01 machineSignals case is unchanged; `resourceConfig` with no file has `swap_free_floor_gib` 3, and `resourcePaths` has `pulseFile` and `pulseLockFile` under the state dir.
5. Cache: a stale record and a pulse.json 40 s old: no pulse, `source_text` `pulse at <HH:MM>, 40 s old (shared)`; a pulse.json 130 s old: one pulse, the file rewritten atomically (no `.tmp` left) with the new `at`, the lock removed.
6. Lost lock: a fresh `pulse.lock` (mtime 3 s ago) and no fresh cache: no pulse; the record's reading with `(no new reading: another reader is taking a new one)`; with no record, `no reading (another reader is taking a new one)` and every signal unknown (clear). A lock 11 s old is taken over: one pulse.
7. Bounded pulses: one temp state dir, a 30 min old record, fake clock over 300 s: four waiters call machineSignals every 2 s and two heartbeats every 60 s, interleaved; the fake pulse runs at most 3 times (t 0, about 120, about 240).
8. Isolation: B's waiter (session B) and A's read the same cache and get the same signals; pulse.json has no session id, label or pid of either; A's lost lock never deletes the lock B holds.

The gate (runner.test.cjs, `waitOpts` with `count: 2`, fake clock; slots.test.cjs):

9. claimSlot: `requireNoHeavyHolder: true` with a live heavy holder in slot1: returns null and writes nothing; with that holder's key in `stuckKeys`: claims slot2; with no holder: claims slot1; without the flag: claims as today.
10. Spike then calm: B holds heavy slot1; A's `readMachine` is `machineSequence([{load1: 32.1}, {load1: 32.1}, {load1: 4}])`: A waits two polls with `waiting for a heavy slot: machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s`, its queue entry `reason` the same, and claims slot2 on the third poll after 4 s of fake time.
11. Tightens mid-wait: both slots held, poll 2 frees slot2 while load1 is 25: the reason changes from slots to machine busy and the line prints at once; poll 3 at load1 5 claims.
12. Floor: no heavy holder, load1 50 and swap 3 GiB/h: claimed on the first poll, nothing printed, `seq.signalCalls` 0 (the signals are not read).
13. Floor edge: only light holders: claimed at once; an old-script heavy holder (owner line, no meta) is a heavy job running: A waits on machine busy.
14. Stuck holder: `fx.stalledOldScript` in heavy slot1 (stuck, B's session), count 2, load1 40: A claims slot2 on the first poll (the floor: nothing runs), `signalCalls` 0; the stuck holder's slot dir is untouched.
15. Stuck plus running: stuck in slot1, C running in slot2, count 3, load1 40: A waits with `machine busy: load1 40.00 at or above 10 cpus (...); 1 heavy running, 1 stuck not counted`.
16. The locked re-check: no heavy holder at A's look; A's `readMachine` seam (called between the look and the claim) writes a live holder for pid 9001 in slot1 (another waiter claimed first): A's claim returns null, A does not claim, and A's line says `machine busy: ...; 1 heavy running` on the next poll.
17. Three waiters together: three node child processes (a driver script written under the temp home, real slot dirs, fake exec, bad `readMachine`, count 3, a start barrier file) poll at once: exactly one claims; the other two print `machine busy: load1 32.10 at or above 10 cpus (...); 1 heavy running` and give up at their deadline.
18. Memory first: load1 40 with 1 GiB free and a heavy holder: the memory reason; with 16 GiB back, machine busy.
19. Light lane: a light waiter with `readMachine` at load1 50 and a heavy holder claims a free light slot at once.
20. Unknown is clear: signals all unknown with a heavy holder: claimed on the first poll.
21. A `readMachine` that throws on every call: one `could not read the machine signals (machine read failed); admitting on memory and slots` line, and the job claims on memory and slots.
22. Deadline: load1 30 for the whole wait with `waitS` 6: gives up with `reason` `machine busy: load1 30.00 at or above 10 cpus (...); 1 heavy running` and the 75 message names it.
23. Isolation: B holds slot1 and has 6 live heavy queue entries younger than A's; load1 4: A (ahead 0) claims slot2 at once (the queue is never a job signal); load1 30: A waits on `...; 1 heavy running`; B's slot dir, meta and six entries are byte-identical afterwards.

runJob wiring (temp home, fake spawn, `fx.pulseSequence`):

24. A record 40 s old: no pulse; each poll with a holder calls `sysctl` once (readMemory) and no `vm_stat`.
25. A record 3 min old, no cache: the first gated poll takes one pulse and writes pulse.json; the next polls within 120 s read the cache (no `vm_stat`); the pulse's `available_bytes` decides the memory rule on the poll that took it.
26. Live end to end: B holds heavy slot1; pulse loads [30, 3] with the cache aged past 120 s by the fake clock between polls: the job waits, then runs; exit 0, slot released, `waited_ms` in the job record. With no heavy holder at all the job makes no sysctl or vm_stat call beyond readMemory (the floor).
27. `AOFORGE_RESOURCES_NO_REFRESH=1` with a 3 min old record at load1 30 and B's holder: no pulse, no cache write; A held back with `(reading at <HH:MM>, 3 min old (no new reading: off))`. Guard: `no test in this file called the real exec` passes in runner, slots and backpressure tests.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/hooks/gate-agents.test.js</test>
<test>full suite: push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`)</test>
</validation_gates>

<verification>
- Post the SUMMARY (`aof-tools summary post`) and run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd
  finalize 100-01`, then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite
  gate. Record its result in the SUMMARY when it reports; known base failures only (aoforge-watch and handoff-e2e
  without node-pty).
- Every new case uses `fx.makeResourceHome()` (temp home under `/private/tmp`) or no home; nothing reads the real
  `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; case 17's children get the temp home, the fake exec and
  `AOFORGE_RESOURCES_NO_REFRESH=1`.
</verification>

<success_criteria>
- RES-50: cases 1-7, 10, 11, 18, 22 and 24-27 (the four signals per poll, Mark's free-swap rule and its off
  switches, freshness through the shared cache with at most 3 pulses in 5 min, the reason).
- RES-51: cases 9 and 12-17, 19, 20 (the floor, stuck holders not counted, signals skipped, the locked re-check with
  exactly one of three waiters admitted, light ungated, unknown clear); no code signals a holder.
- RES-56: cases 8 and 23 (B's holder counts, B's queue is no signal, B's files unchanged, the cache names no one);
  case 27's guard.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-01-SUMMARY.md` via `aof-tools summary
post`, quoting case 10's waiting line and case 15's reason as printed, and listing every pinned test and its fixture
change. Executors: scoped tests through `~/.local/bin/heavy --light`; no full local `npm test` (CI runs it); no
subagents.
</output>
