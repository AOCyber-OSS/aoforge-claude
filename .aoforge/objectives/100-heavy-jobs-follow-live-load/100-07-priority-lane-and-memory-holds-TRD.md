---
objective: 100-heavy-jobs-follow-live-load
trd: "07"
type: tdd
wave: 7
depends_on: ["100-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/priority.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/priority.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - docs/RESOURCES.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - site/content/docs/guides/machine-resources.md
autonomous: true
requirements: [RES-58, RES-59, RES-56]
must_haves:
  truths:
    - "A heavy waiter is high when its own environment has AOFORGE_HEAVY_PRIORITY=high or its own working directory is under a path in resources.priority_paths (default none); every other waiter is normal"
    - "High waiters are admitted ahead of normal ones, first come first served within each class; a normal waiter yields while any high waiter waits, re-checked under the claim lock"
    - "A normal waiter that has waited priority_starve_minutes (30) is treated as high from that moment (ordered by when it turned high), once"
    - "Priority never preempts, pauses or signals a running job, and changes no slot count (the derived 5 heavy and 2 light stay)"
    - "`resources slots` marks a high waiter `high (env)`, `high (path)` or `high (waited 30 min)`"
    - "Heavy admission while a heavy job runs also holds when swap used is over swap_used_ceiling_gib (10) or free memory (vm_stat free + inactive + speculative over the total; Linux MemAvailable) is under mem_free_floor_pct (20); unknown is clear; 0 turns a hold off; the floor of one job with no heavy job running still applies"
    - "The hold's reason names the number: `machine busy: swap used 10.4 GiB > 10 ...`, `machine busy: free memory 14% < 20% ...`"
    - "One session's environment never raises another session's waiter; a priority path matches only the job's own cwd"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/priority.cjs
      provides: "priorityOf, effectiveOf, orderWaiters, highWaiting"
    - path: plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
      provides: "jobSignals holds (swap_used, mem_free), memHoldsOf"
  key_links:
    - from: "runner.runJob"
      to: "priority.priorityOf and waitForSlot"
      via: "the job's own env and cwd; the queue entry's priority"
      pattern: "priorityOf|priority_why"
    - from: "slots.claimUnderLock"
      to: "priority.highWaiting"
      via: "yieldToHigh: a normal claimer refuses while a high waiter waits"
      pattern: "yieldToHigh"
    - from: "runner liveReaders"
      to: "backpressure.jobSignals holds"
      via: "machineSignals with the pulse cache: swap used and free memory of the same reading"
      pattern: "memHoldsOf"
---

<objective>
Mark 12-30 (relayed by a5, first-hand): "let's get this working a bit heavier with a priority on aodex updates,
aoforge". The limiter keeps its derived slots (5 heavy, 2 light on this machine); nothing is overridden. Two additions:
a priority lane for heavy waiters, and two memory holds on heavy admission that add to option 1 (the job signals of
100-01) and replace nothing.

Purpose: AODex and AOForge work gets the next heavy slot without starving everyone else, and the machine stops taking
heavy jobs before swap or free memory gets to the 12-30 lock-up levels.
Output: `resources/priority.cjs`, the priority in the queue entry, the claim and the slots view; two job-signal holds
read from the same reading or shared pulse; docs and CHANGELOG.
</objective>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md
@.aoforge/objectives/100-heavy-jobs-follow-live-load/100-01-live-heavy-admission-TRD.md
@.aoforge/objectives/100-heavy-jobs-follow-live-load/100-06-SUMMARY.md
</context>

## The rule

```
heavy waiter class (runJob, decided once at job start, from the job's own process):
  high     AOFORGE_HEAVY_PRIORITY=high (case-insensitive) in the job's env         why: env
           else the job's cwd equals or is under one of resources.priority_paths   why: path
           (absolute or ~/ paths, real paths compared, a path boundary; default [])
  normal   everything else; a light job is always normal
  starved  a normal waiter whose `since` is priority_starve_minutes (30) old is high from since + 30 min
           (ordered by that time, never earlier), once: it does not climb further

order (every poll and the slots view): high and starved by their key (since, or since + 30 min), then normal by since;
  ties by pid. A waiter claims when memory, slots and the job signals allow and its place in that order is under the
  free slots. A normal (not starved) waiter also yields while any other live high or starved waiter is queued, and the
  claim re-checks that under the claim lock (claimSlot `yieldToHigh`), so a normal never takes a slot a high is
  waiting for. Nothing is preempted, paused or signalled.

heavy job signals (100-01's four, plus two holds, only while a heavy job runs; the floor is unchanged):
  swap_used   holds when swap used > swap_used_ceiling_gib (10)    `swap used 10.4 GiB > 10`
  mem_free    holds when free memory < mem_free_floor_pct (20)     `free memory 14% < 20%`
              darwin: (Pages free + inactive + speculative) x page size / hw.memsize, from the vm_stat the pulse
              and the light reading already run; linux: MemAvailable / MemTotal (available_pct)
  unknown (no number) is clear; a ceiling or floor of 0 turns its hold off. Both come from the same reading as the
  other signals (the check's reading at most 120 s old, else the shared pulse cache, else one pulse).
```

Settings, under `"resources"` in `~/.claude/aoforge/global-config.json`: `priority_paths` ([]), `priority_starve_minutes`
(30), `swap_used_ceiling_gib` (10), `mem_free_floor_pct` (20). Shipped with no priority path: Mark's machine gets the
AODex and AOForge repos and worktrees after release.

## Test list (write before any code; one behavior at a time)

Fixtures (Task 1, first):
- F1 `writeQueueEntry` takes `priority` and `priority_why` (absent: the entry has neither key, as before).
- F2 `vmStatText` takes `inactive` and `speculative` (absent: the lines are not printed, so every pinned vm_stat answer
  is byte-identical).
- F3 `stateSignals` takes `holds: {swapUsedGib, memFreePct, ceilingGib = 10, floorPct = 20}`; without `holds` its result
  is byte-identical (four signals).
- F4 RESOURCE_DEFAULTS has `priority_paths: []`, `priority_starve_minutes: 30`, `swap_used_ceiling_gib: 10`,
  `mem_free_floor_pct: 20`.

priority.cjs (Task 1):
1. priorityOf: env `AOFORGE_HEAVY_PRIORITY=high` -> `{class: 'high', why: 'env'}`; `HIGH` too; `low`, empty, absent
   -> normal; a light kind is normal whatever the env.
2. priorityOf path: cwd `/w/aodex/flutter` under `/w/aodex` -> `{class: 'high', why: 'path', path: '/w/aodex'}`;
   `/w/aodex-old` is not under `/w/aodex` (boundary); `~/src/aoforge` expands with the given home; a symlinked cwd
   matches its real path; a non-string or relative entry is ignored; the default `[]` matches nothing.
3. effectiveOf / orderWaiters: [N1 since 0, H1 since 5 min, N2 since 6 min, H2 since 7 min] at 10 min -> H1, H2, N1, N2;
   at 31 min N1 is starved (key 30 min) and goes after H1 and H2 (keys 5 and 7 min) but before a high queued at
   32 min; N2 starves at 36 min; ties by pid.
4. highWaiting: true for a live high or starved waiter other than `exceptPid`; false for normals only, for the caller
   itself, for a dead waiter.

slots.cjs (Task 2):
5. claimSlot `yieldToHigh: {starveMs, nowMs}`: a normal claimer gets null while a live high waiter of another pid is
   queued (nothing written), a slot once that waiter leaves; a high claimer ignores it; without the option the claim
   is the 100-01 one.

runner.cjs (Task 2):
6. Ordering: two heavy slots held, B normal (queued first) and A high (env) wait; one slot frees: A claims, B waits with
   the reason `priority: 1 high-priority job waiting`; the next free slot goes to B. FIFO within high: H1 before H2.
7. A normal yields with a slot free while a high waiter is held on memory or machine busy; the queue entry carries
   `priority` and `priority_why`.
8. Starvation: B normal waits 30 min behind a stream of highs; at 30 min it is high (waited 30 min) and claims before a
   high that queued after that moment; it never becomes "higher" than high.
9. runJob: `AOFORGE_HEAVY_PRIORITY=high` in the job's env, or its cwd under a configured priority path, writes
   `priority: 'high'` with `priority_why` env or path into its own queue entry; with neither, `normal`.
10. Wrong-session isolation: A's env high and A's cwd under the priority path never change B's entry (B stays normal,
    its file byte-identical); B's cwd outside the path stays normal while A's inside is high; B's yield is to A's entry
    only through the queue, never by writing it.
11. Never preempts: a running normal holder in slot1 is never signalled or released when a high waiter queues; the
    slot count stays 5 (derived), no override written.

Holds (Task 3):
12. probe: vm_stat with free 10000, inactive 50000, speculative 2000 pages of 16384 on 32 GiB gives
    `memory.vm_free_bytes` and `memory.vm_free_pct` 3.0 in the pulse and the light reading; a vm_stat without the
    inactive or speculative line adds neither key (pinned readings unchanged).
13. jobSignals with `holds`: swap used 10.4 GiB fails `swap used 10.4 GiB > 10`; 9.9 GiB is clear
    `swap used 9.9 GiB, at or under the 10 GiB ceiling`; free 14% fails `free memory 14% < 20%`; 20% is clear; unknown is
    clear; ceiling 0 and floor 0 turn them off; without `holds` the result is the 100-01 one (four signals).
14. machineSignals with the pulse cache carries `holds` from the same source (record, cache or pulse); without the cache
    (the agent gate, `resources limits` backpressure) the result keeps its 98-01 keys.
15. Runner: B holds slot1, the reading says swap used 10.4 GiB: A waits `machine busy: swap used 10.4 GiB > 10 (...);
    1 heavy running`; free memory 14%: `machine busy: free memory 14% < 20% (...)`; no heavy holder: A starts at once
    (the floor) and the holds are not read.
16. `resources limits` `heavy jobs now:` names a failing hold; `resources slots` shows `high (env)`, `high (path)` and
    `high (waited 30 min)` on waiter rows; a normal row has no mark.
17. Guard: no test in priority, slots, runner, probe, backpressure, slots-view or resources-cli called the real exec.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures, settings and priority.cjs</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/priority.cjs, plugins/aoforge/aoforge/bin/lib/resources/priority.test.cjs</files>
  <action>
F1-F4, then cases 1-4. priority.cjs reads no environment, home directory or clock of its own: `env`, `home`, `nowMs`
and a `realpath` seam are passed in.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/priority.test.cjs` and the same for resource-fixtures.test.cjs exit 0</verify>
  <done>F1-F4 and cases 1-4 pass with RED evidence; pinned fixture outputs unchanged.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The priority lane in the queue, the claim and the runner</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Cases 5-11. The queue entry gains `priority` and `priority_why` (and `priority_path`); waitForSlot orders the live
waiters with orderWaiters, a normal yields while highWaiting, and the claim passes `yieldToHigh`. runJob decides the
class once, from its own env and cwd, heavy only.
  </action>
  <verify>`~/.local/bin/heavy --light node --test <file>` exits 0 for slots.test.cjs and runner.test.cjs</verify>
  <done>Cases 5-11 pass with RED evidence; every 93-100 runner case passes unchanged (no waiter in them has a priority, and none waits 30 min behind a younger high).</done>
  <recovery>If a pinned case's waiter reads as starved, its `since` is over 30 min before the scripted clock: the starved class only moves it ahead of highs, so the pinned order of normal-only queues is unchanged.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Two memory holds, the slots view, the docs</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs, plugins/aoforge/aoforge/bin/lib/resources/backpressure.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, docs/RESOURCES.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, site/content/docs/guides/machine-resources.md</files>
  <action>
Cases 12-17. vm_stat's free, inactive and speculative pages into `memory.vm_free_bytes` and `vm_free_pct` (only when
all three lines are there); `backpressure.memHoldsOf(src)`; `jobSignals({..., holds})` appends `swap_used` and
`mem_free` after the four; the runner's liveReaders and `resources limits` pass `holds` from the same source. The
slots view orders heavy waiters by orderWaiters and marks a high one. Docs (the rule, the settings, the marks) and the
CHANGELOG entry.
  </action>
  <verify>`~/.local/bin/heavy --light node --test <file>` exits 0 for each of probe, backpressure, runner, slots-view, resources-cli tests and doc-refs, dispatch-completeness, context-budget</verify>
  <done>Cases 12-17 pass with RED evidence; no commit of this TRD touches CLAUDE.md or `bin/heavy`; then finalize, push and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate.</done>
</task>

</tasks>

<verification>
- Every case 1-17 passes; the 93-100 cases pass unchanged except the named fixture parameters (F1-F3 are additive).
- `rg -n "process.env|os.homedir|Date.now" plugins/aoforge/aoforge/bin/lib/resources/priority.cjs` prints nothing.
- The shim (`bin/heavy`) and `hooks.json` are byte-identical to the 100-06 tip.
</verification>

<success_criteria>
A heavy job from AODex or AOForge work (by env or configured path) takes the next heavy slot ahead of normal waiters,
without preempting anything and without starving a normal waiter past 30 minutes; heavy admission holds while swap
used is over 10 GiB or free memory under 20%, with the number in the reason; no slot count or operator setting changes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-07-SUMMARY.md`.
</output>
