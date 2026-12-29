---
objective: 95-resource-stalemates-and-soak-fixes
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
autonomous: true
requirements: [RES-20, RES-27]
must_haves:
  truths:
    - "A holder whose process tree has gained at most 0.5 s of CPU over `stuck_minutes` (default 15) and whose output files were last written that long ago is stuck; the verdict says how long each has been idle"
    - "An old-script holder known only by its pid in the slot's owner line is sampled like a plugin holder"
    - "A holder seen for the first time whose live processes have all run for at least `stuck_minutes` with at most 1.0 s CPU in total is stuck at once (the 12-29 build_runner case)"
    - "Observers run at most one `ps` per 60 s on the machine; `lsof` runs only for a tree whose CPU did not move since the last sample"
    - "A stuck holder is attributed to the session in its meta, else to the Claude process found up its process tree; never to the session looking at it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
      provides: "PS_CPU_ARGV, parseCpuTime, parseElapsed, parsePsCpu, treeOf, outputFiles, attributeSession, verdict, observe"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "psCpuText, processTree, writeClaudeSession, lsofText, tmpBase; makeResourceHome under /private/tmp"
  key_links:
    - from: "stuck.cjs observe"
      to: "<stateDir>/progress.json"
      via: "single-flight sample under progress.lock, atomic tmp + rename"
      pattern: "progress\\.json|progressFile"
    - from: "stuck.cjs attributeSession"
      to: "<home>/.claude/sessions/<pid>.json"
      via: "ancestor walk on the ps ppid map, matched on the file's pid field"
      pattern: "claudeSessionsDir"
---

# TRD 95-01: The stuck-holder model

<objective>
Give the limiter a cheap, honest answer to "is the job holding this slot doing anything?". A new pure-ish module,
`lib/resources/stuck.cjs`, samples the CPU of each holder's process tree with one `ps` call, finds when its output
files were last written, remembers observations across processes in `progress.json`, names the owning session and
returns a verdict. Nothing here prints, waits or signals: 95-02 wires it into the runner, the waiter and
`resources slots`.

Purpose: RES-20 (Mark 12-29: a `dart pub run build_runner` used 0.07 s of CPU in 60+ minutes, held slot 1 under the
old script and nobody could see it), RES-27 (wrong-session isolation).
Output: `stuck.cjs` + tests, new fixture builders, `stuck_minutes` and the new paths.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/resource-fixtures.cjs   ← MODIFY (builders, tmp base)
├── __fixtures__/resource-shims.cjs      ← MODIFY (lsof tool)
├── resource-fixtures.test.cjs           ← MODIFY
└── resources/
    ├── stuck.cjs                        ← CREATE
    ├── stuck.test.cjs                   ← CREATE
    ├── paths.cjs                        ← MODIFY (stuck_minutes, progressFile, progressLock, claudeSessionsDir)
    ├── paths.test.cjs                   ← MODIFY
    ├── slot-dirs.cjs                    ← MODIFY (listHolders reads claude_pid, child_pid, progress)
    ├── slot-dirs.test.cjs               ← MODIFY
    └── probe.cjs                        ← MODIFY (export execFailure)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Seams, as in every 93 module (`probe.cjs` `withDefaults`): `{exec, fs, platform, procRoot, home, env, now}`, real by
default, injected by tests. `probe.realExec(cmd, args, {timeout})` returns `{status, stdout, stderr, error, timedOut}`;
`execFailure(cmd, res, timeout)` turns a bad result into a message. Reuse them (export `execFailure` from probe.cjs if
it is not exported; it is not today).

`probe.treeRss(psText, rootPid)` is the tree walk to mirror (pid -> children map, stack, seen set):
```js
for (const line of String(psText || '').split('\n')) {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 3) continue;
  const [pid, ppid, kib] = parts.map(Number);
```
`slot-dirs.listHolders(dir)` gives `{slot, pid, alive, owner_line, cwd, command, plugin, session_id, agent_id, started_at}`
per slot; `meta.json` carries `claude_pid` too (read it in `listHolders` as `claude_pid`, plus `child_pid` and
`progress` when present; both are written by 95-02).

Real formats, measured on this Mac 2026-12-29 (`ps -axo pid=,ppid=,etime=,time=`, 1115 processes, 10 ms):
```
 1063     1 29-23:27:04 683:43.10
  531     1 29-23:27:24  10:08.90
```
macOS `time` is `mmm:ss.cc` (minutes run past 60); `etime` is `[[dd-]hh:]mm:ss`. Linux procps `time` is
`[dd-]hh:mm:ss`. `lsof -a -b -w -p <pid,pid> -d 1,2 -Fpfn` (10 ms) prints:
```
p70932
f1
n/private/tmp/claude-501/-Users-markemerson-Source/<session>/tasks/bk735ctir.output
f2
n/private/tmp/claude-501/-Users-markemerson-Source/<session>/tasks/bk735ctir.output
```
Claude Code 2.1.348 writes `~/.claude/sessions/<pid>.json` with `pid`, `sessionId`, `cwd`, `name`, `startedAt`,
`status` (e.g. `{"pid":12445,"sessionId":"b981cec5-...","cwd":"/Users/markemerson/Source","name":"..."}`).
</codebase_examples>

<anti_patterns>
- No test reads the real machine: every `ps`/`lsof` answer comes from `fakeExec(makeScenario(...))`, every home is a
  temp dir from `makeResourceHome()`, every Claude session file is written by `writeClaudeSession` into it.
- No generated test data: process tables are typed rows, built with `processTree`/`psCpuText`.
- Do not sample on every 2-second waiter poll: the 60 s gate and the lock are the point of "cheap".
- Do not call `lsof` for every holder: only for a tree whose CPU did not move.
- Do not fall back to the viewer's session (`CLAUDE_CODE_SESSION_ID`) when attribution fails: unknown is the answer.
- No `kill`, no signal other than the existing `isAlive` probe (signal 0) anywhere in stuck.cjs.
- Do not change `PS_TREE_ARGV` or `treeRss`: 93's scenarios match that argv exactly. `PS_CPU_ARGV` is a new constant.
</anti_patterns>

<error_recovery>
- `ps` fails or times out (2 s) -> return the holders with `stuck: null` and `error: 'ps ...'`; never throw.
- `lsof` missing, exits non-zero or times out -> that holder's output is `not visible`; CPU still decides.
- `progress.json` unreadable or of another schema -> start empty; a write failure is reported in the result, not thrown.
- A `progress.lock` older than 10 s is stale (a crashed sampler): remove it and take it.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-20..P-23, RES-20)
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (realExec, execFailure, treeRss, readSlots)
@plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs (listHolders, isAlive)
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs (resourcePaths, RESOURCE_DEFAULTS)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
</context>

<gotchas>
- macOS `/tmp` is a symlink to `/private/tmp`; build temp homes from `/private/tmp` directly so paths compare equal.
  CI runs Linux, where `/private/tmp` does not exist: `tmpBase()` falls back to `os.tmpdir()`.
- `ps time` counts live processes only: an exited child's CPU leaves the sum. A drop is activity, not idleness.
- A plugin holder's root pid is the runner, which spends CPU on its own `ps` samples. Sample the job's tree
  (`child_pid` from meta, written by 95-02); until then, the owner pid's tree minus the owner pid itself.
- `~/.claude/sessions/<pid>.json` is Claude Code's file, not ours: read only, tolerate missing fields, and use it only
  when its `pid` field equals the pid in its name (a reused pid keeps an old file).
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders for process trees, CPU times, lsof, Claude session files and /private/tmp homes</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Hand-built builders only (no generated data). Cases F1-F6 of the test list, one at a time (RED, then GREEN).

- `tmpBase()`: `os.tmpdir()` when it already starts with `/private/tmp`, else `/private/tmp` on darwin when it
  exists, else `os.tmpdir()`. `makeResourceHome()` uses `fs.mkdtempSync(path.join(tmpBase(), 'aof-res-'))`.
- `psCpuText(rows)`: `ps -axo pid=,ppid=,etime=,time=` text, `rows = [{pid, ppid, etime, time}]` with the literal
  strings, right-aligned like `psText`. `cpuTime(seconds, platform = 'darwin')` and `elapsed(seconds)` format numbers
  into the real shapes (`0:00.07`, `909:49.57`; Linux `00:00:00`; etime `01:01:00`, `29-23:27:04`).
- `processTree({root: {pid, ppid = 1, elapsedS, cpuS}, children: [{pid, ppid, elapsedS, cpuS}], platform})` -> rows
  for `psCpuText`, plus `STALLED_BUILD_RUNNER`: the 12-29 shape as a literal: zsh 4242 (old script, 61 min, 0.01 s) ->
  bash 4243 (61 min, 0.02 s) -> dart 4250 (59 min, 0.07 s).
- `lsofText([{pid, fd, name}])` -> `-Fpfn` lines (`p<pid>`, then `f<fd>` and `n<name>` per entry).
- `writeClaudeSession(home, {pid, sessionId, name = 'test session', cwd = '/tmp/wt', fields = {}})` writes
  `<home>/.claude/sessions/<pid>.json` with the 2.1.348 field names (`pid`, `sessionId`, `cwd`, `name`, `startedAt`,
  `status`), and returns its path.
- resource-shims: add `'lsof'` to `TOOLS` (header comment too). The shim has no inline tool list to update beyond
  TOOLS; check `shimSource`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F6 pass after an observed RED; the 93 resource tests still pass with homes under /private/tmp (`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0).</done>
  <recovery>If a 93 test compares a path built from `os.tmpdir()` with one from the fake home, compare `fs.realpathSync` of both instead of moving the home back.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Tree CPU sampling, the progress store and the CPU window</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.cjs</files>
  <action>
Cases 1-7, 10, 13 and 16, one at a time.

paths.cjs: `RESOURCE_DEFAULTS.stuck_minutes = 15`; `resourcePaths` adds `progressFile` (`<stateDir>/progress.json`),
`progressLock` (`<stateDir>/progress.lock`) and `claudeSessionsDir` (`<home>/.claude/sessions`, the Claude Code dir,
not the runtime home). slot-dirs `listHolders` also reads `claude_pid`, `child_pid` and `progress` from meta (null when
absent).

stuck.cjs:
```
PS_CPU_ARGV = ['-axo', 'pid=,ppid=,etime=,time=']
SAMPLE_EVERY_MS = 60000; LOCK_STALE_MS = 10000; CPU_EPSILON_S = 0.5; FIRST_SIGHT_CPU_S = 1.0
parseCpuTime(t)  [dd-][[hh:]mm:]ss[.ff] -> seconds | null      parseElapsed(t) same grammar, integer seconds
parsePsCpu(text) -> Map pid -> {pid, ppid, elapsed_s, cpu_s}   (bad lines skipped)
treeOf(map, rootPid, {excludeRoot}) -> {pids (sorted), cpu_s, min_elapsed_s} | null when rootPid is absent
observe({home, env, fs, exec, now, platform, procRoot, holders, config}) -> {holders: [annotated], sampled, error}
```
The default exec is looked up when `observe` runs, as `probe.realExec` (`const probe = require('./probe.cjs')`, then
`o.exec || probe.realExec`), never destructured at require time: 95-02's `forbidRealExec` test guard replaces that
property, so a test that forgets its exec seam is caught instead of running the real `ps`. Every stuck.test.cjs case
passes `exec: fakeExec(...)`.
`observe` approach:
1. Read `progress.json` (`{schema: 1, sampled_at, holders: {"<kind>/slot<N>": entry}}`); unreadable -> empty.
2. If `now - sampled_at < SAMPLE_EVERY_MS`, or `progress.lock` is held and younger than 10 s: annotate from the
   stored entries only (no exec). Otherwise `mkdir` the lock (EEXIST -> stored entries), run
   `exec('ps', PS_CPU_ARGV)` once (timeout 2000), update every live holder, write the file atomically
   (`<file>.<pid>.tmp` + rename), remove the lock in `finally`.
3. Entry per holder: `{pid, owner_line, root_pid, first_seen_at, sampled_at, cpu_s, pids, cpu_mark_s, cpu_mark_at,
   output_mtime_ms, output_visible}`. A different pid or owner line resets the entry. Root: a plugin holder's
   `child_pid` when alive, else its owner pid with `excludeRoot`; an old-script holder's owner pid.
4. CPU window: on a new entry, `cpu_mark_at = now - min_elapsed_s * 1000` when `min_elapsed_s * 1000 >= stuckMs` and
   `cpu_s <= FIRST_SIGHT_CPU_S` (P-21), else `now`. Later: when `cpu_s - cpu_mark_s > CPU_EPSILON_S`, `cpu_s <
   cpu_mark_s` (a process left) or the pid set changed, set `cpu_mark_s = cpu_s, cpu_mark_at = now`.
5. `verdict(entry, nowMs, stuckMs)` -> `{stuck, cpu_idle_ms, output_idle_ms, output: 'idle'|'active'|'not visible'}`;
   in this task output is always `not visible` (Task 3 adds it). `stuckMs = config.stuck_minutes * 60000`.
Dead holders and holders with `pid === null` (starting) get `stuck: null` and no entry. Never throw: a `ps` failure
returns the holders with `stuck: null` and the error text.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs` exits 0</verify>
  <done>Cases 1-7, 10, 13 and 16 pass after an observed RED; an exec recorder proves one `ps` per 60 s and none while the lock is held.</done>
  <recovery>If the first-sight rule marks a healthy tree in a case, check that `min_elapsed_s` is the minimum over the live tree, not the root's elapsed time.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Output idle time and session attribution</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs</files>
  <action>
Cases 8, 9, 11, 12, 14 and 15, one at a time.

- `outputFiles({pids, platform, exec, fs, procRoot})` -> `{files: [{path, mtime_ms, size}], visible}`. darwin: one
  `exec('lsof', ['-a', '-b', '-w', '-p', pids.join(','), '-d', '1,2', '-Fpfn'], {timeout: 2000})`; linux:
  `fs.readlinkSync(<procRoot>/<pid>/fd/1|2)`. Keep only paths that `fs.statSync(p).isFile()`; `visible` is false when
  none is left or the lookup failed. In `observe`, call it only for entries whose CPU did not move in this sample
  (`cpu_mark_at` unchanged), once for all such trees together; store the newest mtime as `output_mtime_ms`.
- `verdict` gains output: `output_idle_ms = now - output_mtime_ms`; `active` when under `stuckMs`; stuck =
  `cpu_idle_ms >= stuckMs && output !== 'active'` (P-22).
- `attributeSession({holder, map, home, fs})` -> `{session_id, session_name, source: 'meta'|'process-tree'|null,
  claude_pid}`: a plugin holder's `session_id` wins (source `meta`), its name from
  `claudeSessionsDir/<claude_pid>.json` only when that file's `sessionId` equals it; otherwise walk `ppid` up from the
  owner pid (at most 64 hops, stop at pid 1) and take the first ancestor whose `<pid>.json` exists with `pid` equal
  to that pid (source `process-tree`). Nothing found -> all null. Never read `env.CLAUDE_CODE_SESSION_ID` here.
- Each annotated holder carries `stuck: {stuck, cpu_idle_ms, output_idle_ms, output, session_id, session_name,
  source, worktree: holder.cwd}`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` exits 0; `rg -n "kill" plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs` prints nothing</verify>
  <done>Cases 8, 9, 11, 12, 14 and 15 pass after an observed RED; the full list 1-16 passes.</done>
  <recovery>If lsof argv matching is brittle in the scenario, use a `prefix: true` entry for `['-a', '-b', '-w', '-p']` rather than loosening the argv the module sends.</recovery>
</task>

</tasks>

## Test list

Fixtures (Task 1):
- F1. `psCpuText` rows are right-aligned per column and end with a newline; `cpuTime(0.07)` is `0:00.07`, `cpuTime(54589.57)` is `909:49.57`, Linux `cpuTime(62, 'linux')` is `00:01:02`.
- F2. `elapsed(2590024)` is `29-23:27:04`; `processTree` puts children under the root's pid; `STALLED_BUILD_RUNNER` has three rows summing to 0.10 s.
- F3. `writeClaudeSession` writes `<home>/.claude/sessions/<pid>.json` with `pid`, `sessionId`, `cwd`, `name`, `startedAt`, `status`, inside the temp home.
- F4. `lsofText` emits `p`, `f`, `n` lines in order for two pids.
- F5. `makeResourceHome().home` is under `/private/tmp` on darwin (`os.tmpdir()` on linux) and never under `os.homedir()`.
- F6. `makeScenario({lsof: [...]})` is accepted; an unmatched lsof call fails with `[resource-shim] no match`.

Model (Tasks 2-3):
1. `parseCpuTime`: `0:00.07` -> 0.07, `909:49.57` -> 54589.57, `00:01:02` -> 62, `1-02:03:04` -> 93784; `abc` and `` -> null.
2. `parseElapsed`: `05:12` -> 312, `1:02:03` -> 3723, `29-23:27:04` -> 2590024; junk -> null.
3. `treeOf` sums the root and every descendant, reports the minimum elapsed and the sorted pid set; `excludeRoot` leaves the root's CPU out; an absent root -> null.
4. First sight of `STALLED_BUILD_RUNNER` (61 min, 0.10 s) with `stuck_minutes` 15 -> stuck at once, `cpu_idle_ms` 59 min (the youngest process).
5. First sight of a busy tree (12 s CPU) -> not stuck; 16 min later with +0.3 s -> stuck; with +2.0 s -> not stuck and the window restarts.
6. Between samples a child exits (pid set changes, CPU sum drops) -> progress, window restarts.
7. The same slot re-claimed by another pid (or another owner line) gets a fresh entry: no idle time is inherited.
8. Old-script holder, CPU idle 20 min, fd 1 a regular file last written 40 min ago -> stuck (`output: 'idle'`); written 2 min ago -> not stuck (`output: 'active'`).
9. lsof answers only a pipe, or exits 1 -> `output: 'not visible'`, verdict on CPU alone (stuck after 15 idle minutes).
10. Cheap: two `observe` calls 30 s apart run `ps` once (exec recorder); a `progress.lock` 3 s old means no `ps`; a lock 11 s old is taken over; lsof runs only for trees whose CPU did not move.
11. Attribution: a plugin holder -> its meta session and the name from `sessions/<claude_pid>.json`; an old-script holder whose grandparent is Claude pid 7001 with `sessions/7001.json` -> that session, source `process-tree`; no Claude ancestor -> `session unknown` (all null).
12. Isolation (viewer A via `CLAUDE_CODE_SESSION_ID`): B's plugin holder -> B; an old-script holder under B's Claude pid -> B, never A; a holder with no Claude ancestor -> null, never A; a sessions file whose `pid` field differs from its file name (reused pid) is ignored.
13. `resources.stuck_minutes: 5` in the fake home's global-config makes 6 idle minutes stuck; the default is 15.
14. `observe` never signals: the exec recorder sees only `ps` and `lsof`, and stuck.cjs contains no `kill`.
15. Linux: `/proc/<pid>/fd/1` symlinks in a fake proc root give the output files; the Linux `time` format parses.
16. `ps` exits 1 -> every holder has `stuck: null`, the result carries the error, nothing throws; a corrupt `progress.json` starts empty.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- The full suite's failures are only the known base ones (about 10: `aoforge-watch` and `handoff-e2e` without
  node-pty, `roadmap-reconcile` E2E1 for an in-progress TRD); list every failing test name in the SUMMARY.
- `rg -n "os.homedir|/Users/" plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` prints nothing.
- `ls ~/.claude/aoforge/state/resources/progress.json` does not exist after the suite (no test wrote the real home).
</verification>

<success_criteria>
- RES-20: a stuck verdict exists for plugin and old-script holders, costs one `ps` per minute, and names its session
  and worktree.
- RES-27: attribution never borrows the viewer's session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-01-SUMMARY.md` via
`aof-tools summary post`. Executors: scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end; no subagents; never touch `~/.cache/heavy-slots` or `~/.local/bin`.
</output>
