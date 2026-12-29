---
objective: 95-resource-stalemates-and-soak-fixes
trd: "03"
type: tdd
wave: 3
depends_on: ["95-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
autonomous: true
requirements: [RES-22, RES-27]
must_haves:
  truths:
    - "A waiting job re-reads the slot limit, the override and the label's admission memory on every poll (every 2 s)"
    - "`resources limits --set heavy_slots=2` lets a job waiting at 1/1 claim slot 2 on its next poll, and its next line shows the new count and who set it"
    - "A slot freed by another caller is claimed on the next poll; the gave-up message shows the limit in force at the end, not at the start"
    - "A waiter prints when the limit or the holders change, otherwise at most once a minute"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "waitForSlot readLimits seam called each poll; limitsFor(rc, kind, label); change-driven status lines"
  key_links:
    - from: "runner.cjs runJob"
      to: "capacity.cjs readCapacity"
      via: "readLimits closure passed to waitForSlot, called every poll"
      pattern: "readLimits"
---

# TRD 95-03: Waiters re-read limits and holders on every poll

<objective>
Make a limit change or a freed slot reach the jobs that are already waiting. Today `runJob` reads `readCapacity`
once and hands `waitForSlot` a fixed `count` and `admitBytes`; a waiter that started at 1/1 keeps saying `1/1` after
`limits --set heavy_slots=2` until it gives up. After this TRD the waiter reads the limits each poll, says when they
changed and by whom, and claims as soon as the new limit allows.

Purpose: RES-22 (Mark 12-29 live evidence: "a waiter kept saying `1/1` after `limits --set heavy_slots=2`"), RES-27.
Output: `readLimits` in `waitForSlot`, `limitsFor`, change-driven status lines, a hint in `limits --set` output.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The one-shot read to replace (runner.cjs `runJob`):
```js
const rc = readCapacity({ home: o.home, env, fs: ss.fs, now: ss.now });
...
const count = rc.limits[`${kind}_slots`];
label = labelOf(o.argv).label;
const admit = rc.limits.admit_bytes || {};
const admitBytes = Number.isFinite(admit[label]) ? admit[label] : Number.isFinite(admit[`*${kind}`]) ? admit[`*${kind}`] : DEFAULT_ADMIT[kind];
const w = await waitForSlot({ ...o, paths, kind, count, admitBytes, ... });
```
`waitForSlot` already re-lists holders (`slots.freeSlots`), prunes dead waiters and reads memory every poll
(`POLL_MS` 2000); only `o.count` and `o.admitBytes` are frozen. `readCapacity` never throws, reads three small files
(capacity.json, overrides.json, global-config.json) and applies the live override (`rc.override` has `set_by`,
`expires_at`, `reason`).

Test style (runner.test.cjs): a fake clock whose `sleep(ms)` advances time at once; `waitOpts(h, c, more)` builds the
options; holders are written with `fx.writeSlotDir(h.heavyDir, n, {pid, meta})`.
</codebase_examples>

<anti_patterns>
- Keep `o.count`/`o.admitBytes` working for callers and tests that pass fixed values without `readLimits`.
- Do not print a line every poll (2 s): only on change or once a minute.
- Do not cache limits across polls "for speed": the whole point is a fresh read; three small file reads per 2 s are cheap.
- No test touches the real `~/.claude/aoforge/state/resources`; overrides are written with `capacity.writeOverride` into the fake home.
- No test reaches the real `ps`/`lsof`: since 95-02 every poll calls `stuck.observe`. Build every new case's options
  with `waitOpts` (it carries `exec: fx.fakeExec(fx.quietCpuScenario())`, or a `cpuScenario` when the case needs
  trees) and pass `exec` to every `runJob` call; runner.test.cjs's `forbidRealExec` guard and its closing
  `no test in this file called the real exec` case must stay green.
</anti_patterns>

<error_recovery>
- `readLimits` throwing or returning a count below 1: keep the previous limits, print one line
  `[aoforge] could not re-read the limits (<message>); keeping heavy slots 1`, try again next poll.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (RES-22)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs (readCapacity, writeOverride, clearOverride)
@plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: A scripted fake clock for multi-poll waits</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Case F1, RED then GREEN. `scriptedClock({start, actions})` -> `{now, sleep, polls}`: `sleep(ms)` increments `polls`,
runs `actions[polls]` (a function) when present, then advances the clock by `ms`. Hand-written: actions are explicit
functions in each test (write an override, remove a slot dir, rewrite capacity.json), never generated.
`scriptedClock` replaces only `now`/`sleep` in `waitOpts`; the helper's fake `exec` stays in place.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1 passes after an observed RED.</done>
  <recovery>If an existing runner test's local `clock()` helper conflicts, leave it as it is; new cases use `scriptedClock`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: readLimits each poll and change-driven status lines</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</files>
  <action>
Cases 1-10, one at a time.
- `limitsFor(rc, kind, label)` -> `{count, admitBytes, override}` (the lines above, moved out of `runJob`; exported).
- `waitForSlot(o)`: when `o.readLimits` is given, call it at the top of every poll; otherwise use `o.count` and
  `o.admitBytes` as now. On a throw or a count below 1 keep the previous limits (error recovery above).
- `runJob` passes `readLimits: () => limitsFor(readCapacity({home, env, fs, now}), kind, label)` and the first
  result as the initial `count`/`admitBytes`.
- Status lines: print on the first wait, when the count changes (`[aoforge] heavy slots now 2 (was 1; override by
  bbbbbbbb until 18:47: <reason>)` or `(was 1; capacity check 14:47)`), when the held set (slot and pid) or the
  stuck set changes, and otherwise at most every 60 s. The `slots: <held>/<count>` text always uses this poll's count.
- The gave-up message uses the last poll's count and reason.
- resources-cli `limits --set` output gains ` (jobs already waiting apply it on their next poll)`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` exits 0</verify>
  <done>Cases 1-10 pass after an observed RED; the existing runner cases (fixed `count`) still pass.</done>
  <recovery>If a FIFO case breaks because a waiter claims as soon as the count rises while an older waiter is ahead, keep the queue rule (`ahead < free`): the count change frees a place for the head of the queue first.</recovery>
</task>

</tasks>

## Test list

- F1. `scriptedClock` runs `actions[1]` during the first `sleep`, before the second poll, and advances the clock by the slept ms.
1. A waits at 1/1 (B's plugin holder in slot1); during the first sleep B writes `heavy_slots=2` with `capacity.writeOverride` (`set_by` B) -> A claims slot2 on the next poll; stderr has `heavy slots now 2 (was 1; override by bbbbbbbb until HH:MM: soak)` and `got heavy slot 2 after 0m02s`.
2. A waits at 1/1; B's slot dir is removed during the first sleep -> A claims slot1 on the next poll (2 s, not 60 s).
3. Override 2 -> cleared mid-wait while B still holds slot1 and C holds slot2 -> A keeps waiting; its next line says `heavy slots now 1 (was 2; ...)` and `slots: 1/1 held` (95-04 makes slot2 count too).
4. capacity.json rewritten mid-wait with `heavy_slots: 2` (a capacity check finished) -> applied on the next poll, line says `(was 1; capacity check HH:MM)`.
5. Admission memory re-read: the label's `admit_bytes` falls from 6 GiB to 3 GiB with 4 GiB free -> admitted on the next poll.
6. `readLimits` throws once -> one `could not re-read the limits` line, the previous count is kept, the wait goes on and succeeds when the slot frees.
7. Gave up after the count rose to 2 and both slots stayed held -> the exit-75 message says `slots: 2/2 held by ...`.
8. Isolation: the override set by B is reported as `override by bbbbbbbb`, never as A's; across the whole wait B's slot dir, meta.json and queue entry are byte-identical (A re-reads, never rewrites them).
9. Nothing changes for 5 minutes of polls -> 6 status lines (first + one per minute), not 150.
10. `readCapacity` is called once per poll (counting seam) and the poll interval stays 2000 ms.
- `limits --set heavy_slots=2 --reason x` prints the `(jobs already waiting apply it on their next poll)` hint.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `rg -n "readLimits" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` shows the seam in `waitForSlot` and the closure in `runJob`.
- Full-suite failures are only the known base ones (about 10); list them in the SUMMARY.
</verification>

<success_criteria>
- RES-22: a limit change or a freed slot takes effect on the next poll, and the waiter says so.
- RES-27: another session's override is named as theirs; nothing of theirs is rewritten.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-03-SUMMARY.md` via
`aof-tools summary post`. Executors: scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end; no subagents.
</output>
