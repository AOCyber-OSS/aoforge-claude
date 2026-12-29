---
objective: 95-resource-stalemates-and-soak-fixes
trd: "02"
type: tdd
wave: 2
depends_on: ["95-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
autonomous: true
requirements: [RES-21, RES-27]
must_haves:
  truths:
    - "Every waiter message that names a stuck holder says STUCK with the idle minutes, the owning session (id and name) or `session unknown`, the worktree and the pid"
    - "`aof-tools resources slots` marks a stuck holder in the text and carries the full verdict in `--json`; `(you)` follows the attributed session, never the viewer's guess"
    - "The runner that owns a stuck job prints one notice into its own output (the owner session's Bash output) and does not count its own notice as job output"
    - "No AOForge code sends a signal to a slot holder; the gave-up message tells the waiter who to ask"
    - "No test reaches the real `ps` or `lsof`: every helper that reaches `observe` carries a fake exec, and a `forbidRealExec` guard in each such test file proves it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "heartbeat (child_pid, meta.progress every 60 s), owner notice, stuck marks in formatHolders and the wait loop"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
      provides: "updateSlotMeta({dir, pid, patch}) for the caller's own slot only"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
      provides: "stuck column and `stuck` object per holder"
  key_links:
    - from: "runner.cjs waitForSlot"
      to: "stuck.cjs observe"
      via: "called each poll; samples at most every 60 s machine-wide"
      pattern: "stuck\\.observe\\(|observe\\("
    - from: "runner.cjs runJob heartbeat"
      to: "slot meta.json progress"
      via: "slots.updateSlotMeta on the runner's own slot"
      pattern: "updateSlotMeta\\("
    - from: "slots-view.cjs kindView"
      to: "stuck.cjs observe"
      via: "annotates holders before formatting"
      pattern: "observe\\("
---

# TRD 95-02: Stuck marks where people look, and a notice for the owner

<objective>
Put 95-01's verdict in front of everyone who is stuck behind it. Waiters print STUCK with the session and worktree
that own the holder, `resources slots` marks it, and the owner's own runner writes one notice into the owner's job
output, so the session that can stop the job hears about it. Nothing signals another session's process.

Purpose: RES-21 (Mark 12-29: "a stuck holder is detected and named with its session"; the issue: "the owner session
is told. Reclaim needs the owner or Mark; the limiter never kills another session's process"), RES-27.
Output: runner heartbeat and notice, `updateSlotMeta`, stuck marks in `formatHolders`, the wait loop and the slots view.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Today's waiter line (runner.cjs `waitForSlot`), printed at most every 60 s:
```js
reason = `slots: ${heldNow.length}/${o.count} held by ${formatHolders(heldNow, s.now()) || 'nobody (another waiter is ahead)'}`;
...
s.stderr(`[aoforge] waiting for a ${o.kind} slot: ${reason}; ${Math.max(0, position)} ahead; waited ${waitedText(waitedMs)}\n`);
```
`formatHolders` -> `slot1 session aaaaaaaa go test 12m, slot2 old script npm test 3m`. The live 12-29 line was
`slots: 1/1 held by slot1 old script bash -c 1h01m` and gave up at 60m00s.

The runner already samples on a timer while the child runs (`spawnJob(o, s, env, sample)`, `sampleFirstMs` 1000,
`sampleEveryMs` 5000, timers `unref()`ed); add the heartbeat beside it with its own seam `heartbeatEveryMs`
(default 60000). `o.onSpawn(child)` is the hook point for writing `child_pid`.

Slot meta is written once by `claimSlot` (`schema, pid, session_id, agent_id, claude_pid, kind, label, started_at,
admit_bytes, cwd`); the `owner` line beside it is the old script's format and must not change.

slots-view `who(h)`: `dead (reclaimable)` | `starting` | `old script` | `<8-char session>(you)`.
</codebase_examples>

<anti_patterns>
- Never `process.kill(pid, <signal>)` or `child.kill` on anything but the runner's own child (signal forwarding stays).
- Never write another runner's slot dir: `updateSlotMeta` re-reads the owner line and refuses a different pid.
- Do not rewrite the `owner` file in a heartbeat; only `meta.json` changes (atomic tmp + rename in the slot dir).
- Do not mark `(you)` from the viewer's env alone: only when the attributed session equals the viewer's.
- No test writes the real home or reads the real `ps`; heartbeat tests run on `fakeExec` scenarios and a fake clock.
- Wiring `observe` into `waitForSlot` and `slotsView` reaches every existing test that passes no exec: runner.test.cjs
  `waitOpts` (only `readMemory`) and `runJob` options, slots-view.test.cjs `setup().view` (`slotsView({home, env, now,
  fs})`) and resources-cli.test.cjs `run`. Each of those helpers gets a fake exec in Task 1, before any wiring, and
  each of those files gets the `forbidRealExec` guard, so a forgotten seam fails a test instead of running `ps`/`lsof`.
</anti_patterns>

<error_recovery>
- A heartbeat that cannot sample (ps fails) skips that beat; three failed beats in a row stop the heartbeat for the
  job with one stderr line, never the job.
- `updateSlotMeta` failing (slot removed under us by the old script's `rm -rf`) is ignored: the release path already
  tolerates a missing dir.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-20, P-22, RES-21)
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-01-SUMMARY.md (the observe/verdict API as built)
@plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
@plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
@plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
</context>

<gotchas>
- The owner's notice goes to the runner's stderr, which is the same file as the job's fd 2 in a background Bash call:
  printing it touches the file the observers watch. Record `notice_at` in the heartbeat and treat an output mtime
  within 2 s after `notice_at` as the runner's own write, not job output.
- slots-view imports `ageText`/`holderAgeMs` from runner.cjs; runner.cjs will import stuck.cjs. stuck.cjs must not
  import runner.cjs or slots-view.cjs (no cycle).
- A heartbeat older than 3 minutes is not trusted (the runner may be hung or paused): observers sample that holder
  themselves from `child_pid`.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders, CPU/lsof scenarios, and fake exec in every existing helper</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs</files>
  <action>
Hand-built builders. Cases F1-F4, RED then GREEN.
- `forbidRealExec()`: replaces `require('../resources/probe.cjs').realExec` with a recorder that records
  `{cmd, args}` and throws `real exec called in a test: <cmd>`; returns `{calls, reset, restore}`. It works because
  stuck.cjs and runner.cjs look up `probe.realExec` at call time (95-01; check it and change any destructured import).
- `quietCpuScenario()`: `ps PS_CPU_ARGV` and `ps PS_TREE_ARGV` answering an empty table, `lsof` exiting 1: no holder
  gets a verdict, nothing reaches a real tool.
- Existing helpers, before Tasks 2-3 wire anything: runner.test.cjs `waitOpts` and every `runJob` options object add
  `exec: fx.fakeExec(fx.quietCpuScenario())` (a case that needs trees overrides it); slots-view.test.cjs `setup().view`
  passes `exec` and `platform: 'darwin'`; resources-cli.test.cjs `run` merges `quietCpuScenario()` answers into its
  scenario. runner.test.cjs, slots-view.test.cjs, resources-cli.test.cjs and stuck.test.cjs call `forbidRealExec()`
  at the top and end with a case `no test in this file called the real exec` (`calls` empty). CLI tests that spawn
  `aof-slot`/`aof-tools` run on PATH shims, where an unanswered `ps` or `lsof` fails loudly and nothing real is on
  PATH; give their scenarios `cpuScenario` or `quietCpuScenario` answers wherever a holder exists.
- `pluginMeta({pid, session_id, claude_pid, child_pid = null, label = 'go test', kind = 'heavy', started_at, progress = null, cwd})`
  -> the meta.json object `claimSlot` writes, plus `child_pid` and `progress` when given.
- `cpuScenario({trees: [{root, children}], lsof: [{pid, fd, name}] | null, lsofCode = 0})` -> `makeScenario` entries:
  `ps` with `PS_CPU_ARGV` answering `psCpuText` of the trees, `ps` with `PS_TREE_ARGV` answering a matching
  `psText` (RSS 102400 KiB per process), and `lsof` (`prefix: true` on `['-a', '-b', '-w', '-p']`) answering
  `lsofText` or exiting `lsofCode`. A second call of `cpuScenario` describes a later sample; tests swap scenarios
  between samples.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` exits 0</verify>
  <done>F1-F4 pass after an observed RED; the four guarded files pass with their `no test in this file called the real exec` case, before any wiring.</done>
  <recovery>If `fakeExec` cannot switch answers between samples, give the scenario a per-call array index rather than a global mutable. If the guard catches a call, add the missing `exec` to that case's options; never loosen the guard.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Runner heartbeat and the owner's notice</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs</files>
  <action>
Cases 1-5, one at a time.
- slots.cjs `updateSlotMeta({dir, pid, patch, fs})`: read the owner line; when its pid is not `pid`, return false and
  write nothing; else merge `patch` into meta.json and write it atomically (`meta.json.<pid>.tmp` + rename).
- stuck.cjs: export the window step used by `observe` as `advanceEntry(entry, sample, nowMs, stuckMs)` (sample =
  `{cpu_s, pids, min_elapsed_s, output_mtime_ms, output_visible}`), so the runner and observers share one rule.
- runner.cjs `runJob`: in `onSpawn`, `updateSlotMeta({dir: claimed.dir, pid, patch: {child_pid: child.pid}})`. Every
  `heartbeatEveryMs` (seam, default 60000; `unref()`ed; cleared on exit): one `exec('ps', PS_CPU_ARGV)`, `treeOf` on
  the child, `outputFiles` for the child's tree only when its CPU did not move, `advanceEntry`, then
  `updateSlotMeta(... {progress: {...entry, sampled_at, notice_at}})`.
- Owner notice: when the runner's own verdict turns stuck, one stderr line:
  `[aoforge] <label> has used no CPU for <m>m and <written no output for <m>m|its output is not visible> while holding
  <kind> slot <n>; <w> waiting. If it hangs, stop it: AOForge will not.` At most once per `stuck_minutes` while it
  stays stuck. Set `notice_at`; an output mtime within 2 s after `notice_at` is ignored.
- Three failed beats in a row: one stderr line and no more beats; the job keeps running.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` exits 0</verify>
  <done>Cases 1-5 pass after an observed RED; the existing runner and slots cases still pass.</done>
  <recovery>If a real-process runner test (SIGTERM case) leaves a heartbeat timer running, the timer was not cleared in `finish`; clear it there with the sample timers.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Stuck marks in the waiter's messages and in resources slots</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</files>
  <action>
Cases 6-13, one at a time.
- stuck.cjs `observe`: for a plugin holder whose `meta.progress.sampled_at` is under 3 minutes old, use the heartbeat
  entry (no sample of that holder); otherwise sample it from `child_pid`.
- runner.cjs: `waitForSlot` calls `stuck.observe` on the live holders each poll (seams `exec`, `platform`,
  `procRoot`, `home`, `env` from `runJob`). `formatHolders` appends, for a stuck holder:
  ` STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/flutter, pid 4242)`; with
  output not visible: `no CPU 59m, output not visible`; unattributed: `session unknown`. An `observe` error leaves
  the waiter's lines unmarked and adds nothing (only the slots view reports it). The status line prints on the
  first wait, every 60 s, and whenever the set of stuck slots changes. The gave-up message adds:
  `slot1 looks stuck: ask session bbbbbbbb ("B session") to stop pid 4242, or stop it yourself if it is yours;
  AOForge does not stop another session's job.`
- slots-view.cjs `slotsView(opts)` passes `exec`, `platform`, `procRoot` through to `observe`; each holder gets
  `stuck` (the 95-01 object). Text row: who = `old script (bbbbbbbb "B session")` when attributed, plus a last column
  `STUCK no CPU 59m, no output 61m`; `you` = attributed session equals `env.CLAUDE_CODE_SESSION_ID`. A failed
  `observe` adds one line `stuck check unavailable: <error>` after the heavy block.
- resources-cli `runSlotsCommand` passes `ctx.exec`, `ctx.platform`, `ctx.procRoot`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` exits 0</verify>
  <done>Cases 6-13 pass after an observed RED; the existing slots-view cases still pass (stuck columns only appear on stuck rows).</done>
  <recovery>If column alignment breaks with the new column, pad only the columns that existed and append the stuck text unpadded at the end of the row.</recovery>
</task>

</tasks>

## Test list

Fixtures (Task 1):
- F1. `pluginMeta` equals the object `claimSlot` writes for the same inputs, plus `child_pid`/`progress` when given.
- F2. `cpuScenario` answers `ps PS_CPU_ARGV`, `ps PS_TREE_ARGV` and `lsof -a -b -w -p ...`; with `lsofCode: 1` lsof exits 1.
- F3. `forbidRealExec()`: `stuck.observe` called with no `exec` reaches the recorder (it records `ps` and the call returns an error result, never throws); `restore()` puts `probe.realExec` back; `reset()` empties `calls`.
- F4. Each guarded file (runner, slots-view, resources-cli, stuck tests) ends with `no test in this file called the real exec`, and it passes with the helpers' fake exec in place.

Owner side (Task 2):
1. `runJob` writes `child_pid` into its own slot's meta.json right after spawn; the `owner` line is byte-identical before and after.
2. With `heartbeatEveryMs` small and a fake clock, the heartbeat samples the child's tree (the runner's own pid is not in `pids`) and writes `meta.progress` with `sampled_at`, `cpu_s`, `cpu_mark_at`.
3. A child whose CPU stays flat and whose output file is untouched past `stuck_minutes` gets exactly one owner notice naming the label, the slot, the idle minutes and the waiter count; no second notice inside the next `stuck_minutes`; an output mtime 1 s after `notice_at` keeps it stuck, one 10 s after makes it active.
4. A child whose CPU grows every beat never gets a notice.
5. Isolation: `updateSlotMeta` on a slot whose owner pid is session B's runner returns false and leaves B's meta.json byte-identical.

Observers (Task 3):
6. A waiter behind B's stuck old-script holder (`STALLED_BUILD_RUNNER`, Claude pid 7002 with `sessions/7002.json` for B) prints `slots: 1/1 held by slot1 old script bash -c 1h01m STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/flutter, pid 4242)`.
7. A holder that turns stuck between polls makes the waiter print again within the same minute.
8. The gave-up message (exit 75) carries the mark and the "ask session ... AOForge does not stop another session's job" line; a `process.kill` spy records no signal other than 0 for any holder pid.
9. A plugin holder with a heartbeat sampled 30 s ago is judged from it (the exec recorder shows no `ps` for it beyond the shared sample); a heartbeat 5 min old is ignored and the holder is sampled from `child_pid`.
10. `resources slots` text: the stuck row shows `old script (bbbbbbbb "B session")` and `STUCK no CPU 59m, no output 61m`; `--json` carries `stuck` with `cpu_idle_ms`, `output_idle_ms`, `output`, `session_id`, `session_name`, `source`, `worktree`.
11. Isolation: viewed as A, B's stuck holder is marked B and never `(you)`; viewed as B it is `(you)`; a holder with no session is never `(you)`.
12. Two `resources slots` runs 10 s apart on the fake exec run `ps PS_CPU_ARGV` once.
13. A dead holder shows `dead (reclaimable)` and no stuck mark; `ps` exiting 1 leaves rows unmarked plus `stuck check unavailable: ps exited 1`; a waiter whose `observe` fails prints its usual line with no mark and no error text.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `rg -n "\.kill\(" plugins/aoforge/aoforge/bin/lib/resources/` shows only the runner's signal forwarding to its own child.
- Full-suite failures are only the known base ones (about 10: aoforge-watch, handoff-e2e without node-pty,
  roadmap-reconcile E2E1); list them in the SUMMARY.
</verification>

<success_criteria>
- RES-21: a waiter, a `resources slots` reader and the owner all learn that a holder is stuck and who owns it.
- RES-27: marks and `(you)` follow the attributed session only.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-02-SUMMARY.md` via
`aof-tools summary post`, with one sample of the new waiter line and slots row. Executors: scoped tests through
`~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end; no subagents.
</output>
