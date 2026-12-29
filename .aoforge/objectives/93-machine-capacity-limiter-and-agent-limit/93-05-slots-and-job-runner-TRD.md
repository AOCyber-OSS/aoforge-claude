---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "05"
type: tdd
wave: 4
depends_on: ["93-02", "93-03", "93-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/aof-slot.cjs
  - plugins/aoforge/aoforge/bin/aof-slot.test.cjs
autonomous: true
requirements: [RES-04, RES-05, RES-08, RES-09]
must_haves:
  truths:
    - "The runner claims slot dirs in `~/.cache/heavy-slots` / `heavy-light-slots` exactly as `~/.local/bin/heavy` does (mkdir, owner line with the pid as field 2), so the two never hold more slot dirs than the larger slot count"
    - "A slot whose owner pid is dead is reclaimed; a live owner's slot, from any session or the old script, is never removed"
    - "Before claiming, the runner takes one memory reading and waits while effective available memory (minus jobs admitted in the last 60 s) is below the job's admission estimate or pressure is critical"
    - "Waiters are served first come, first served; a waiter prints why it waits (memory or slots, naming holders) at once and every 60 s, and at its deadline exits 75 without running the job"
    - "The job runs with the shell's argv and environment plus AOFORGE_SLOT; its exit code (or 128+signal) is returned; its peak process-tree RSS, duration, wait and exit are appended to the job history"
    - "A runner error before the job starts runs the job unlimited with a note (fail open); a nested runner (AOFORGE_SLOT set) runs straight through"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
      provides: "claimSlot, releaseSlot, freeSlots, enqueue, updateQueue, dequeue, queuePosition, pruneDeadWaiters"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "runJob(opts) -> Promise<exitCode>; waitForSlot(opts); formatHolders(holders)"
      min_lines: 200
    - path: plugins/aoforge/aoforge/bin/aof-slot.cjs
      provides: "entrypoint: aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>"
  key_links:
    - from: "aof-slot.cjs"
      to: "runner.cjs runJob"
      via: "flags parsed up to `--`, never past it"
      pattern: "runJob\\("
    - from: "runner.cjs"
      to: "capacity.cjs readCapacity + probe.cjs readMemory + history.cjs appendHistory"
      via: "limits in, one memory reading per admission attempt, job record out"
      pattern: "appendHistory\\('jobs'"
---

# TRD 93-05: Slots and the job runner (`bin/aof-slot.cjs`)

<objective>
Build the plugin's limiter: `slots.cjs` (claim, release and reclaim slot dirs compatible with the old script, plus
a FIFO waiting queue), `runner.cjs` (memory admission, waiting with a reason and a deadline, spawning the job,
measuring its peak process-tree RSS, recording it) and the small entrypoint `bin/aof-slot.cjs` the hook rewrites heavy
commands to.

Purpose: RES-05, RES-04 (job records), RES-08 (queue state), RES-09 (isolation). This is the piece that gives relief
once 93-07 routes commands to it.
Output: `slots.cjs`, `runner.cjs`, `bin/aof-slot.cjs` and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/
├── aof-slot.cjs                     ← CREATE
├── aof-slot.test.cjs                ← CREATE
└── lib/resources/
    ├── slots.cjs                    ← CREATE
    ├── slots.test.cjs               ← CREATE
    ├── runner.cjs                   ← CREATE
    └── runner.test.cjs              ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The old script's claim, which the plugin must stay compatible with (93-RESEARCH section 3):
```zsh
claim(){ for i in {1..$SLOTS}; do
  if mkdir $DIR/slot$i 2>/dev/null; then echo "pid $$ $(date +%H:%M) $PWD :: $*" > $DIR/slot$i/owner; SLOT=$DIR/slot$i; return 0; fi
  p=$(awk '{print $2}' $DIR/slot$i/owner 2>/dev/null); [[ -n $p ]] && ! kill -0 $p 2>/dev/null && rm -rf $DIR/slot$i
done; return 1; }
until claim "$@"; do sleep 15; done
trap 'rm -rf $SLOT' EXIT INT TERM
```
Read helpers from 93-02: `slot-dirs.listHolders`, `listWaiters`, `parseOwnerLine`, `isAlive`; `probe.readMemory`,
`treeRss`, `PS_TREE_ARGV`; 93-04: `capacity.readCapacity`, `history.appendHistory`; 93-03:
`classify-command.classifyArgv` (label).

Entrypoint shebang and style as `bin/aoforge-watch.cjs` (`#!/usr/bin/env node`, `'use strict'`, a `main()` that
`process.exit`s with the code).
</codebase_examples>

<anti_patterns>
- Never `rm -rf` a slot dir unless its owner pid is dead (or its owner file has been empty for over 60 s), and never
  one this runner does not own on release (compare the owner pid with `process.pid`).
- Never build a shell string for the job: spawn `argv[0]` with `argv.slice(1)`, `shell: false`, `stdio: 'inherit'`.
- Do not run the job through `aof-tools.cjs` (it strips `--raw` and reads `--cwd`/`--help` in argv; 93-CONTEXT P-2).
- No blocking `Atomics.wait` in the wait loop of the runner: it is async (`await sleep(ms)`), so signals are handled.
- Do not print on the happy path when the slot is free at once: the limiter is silent unless it waits or fails.
</anti_patterns>

<error_recovery>
- If two runner processes both claim slot1, the claim is not using `mkdirSync` without `recursive` (recursive never throws EEXIST).
- If the job's Ctrl-C leaves the slot held, the signal handler releases before re-raising; test it with SIGTERM.
- If a spawned job is not found (`ENOENT`), print `<cmd>: command not found` and exit 127 after releasing the slot.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (P-5, P-6, P-9, P-10; Shared state)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (section 3)
@plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs (fake-job)
</context>

<gotchas>
- The old script's owner line is written right after `mkdir`; an empty owner means "held" (93-02 `parseOwnerLine`).
- Exit 75 is also a possible job exit code; the stderr line `[aoforge] gave up` is what tells them apart.
- `process.kill(-pgid)` is not needed: forward signals to the child pid; the child's own children belong to it.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: slots.cjs (claim, release, reclaim, queue)</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs</files>
  <action>
Fixtures: 93-01 `makeResourceHome`, `writeSlotDir`, `writeQueueEntry`, `SESSION_A`, `SESSION_B`, `deadPid`.
Cases 1-7 one at a time.

All functions take `{paths, fs, isAlive, now}` (defaults real).
- `claimSlot({kind, count, pid, ownerLine, meta})` -> `{slot, dir} | null`: for i in 1..count: `fs.mkdirSync(dir)`
  (no recursive); on success write `owner` (`pid <pid> <HH:MM> <cwd> :: <command cut to 300 chars>`) then
  `meta.json` (`{schema: 1, pid, session_id, agent_id, claude_pid, kind, label, started_at, admit_bytes, cwd}`) and
  return. On EEXIST: parse the owner; dead pid, or an empty owner whose file mtime is older than 60 s -> `rmSync(dir,
  {recursive: true, force: true})` and try `mkdirSync` once more (losing that race is fine). Creates the parent dir.
- `releaseSlot({dir, pid})` -> removes the dir only when its owner pid equals `pid`; returns true/false.
- `freeSlots({kind, count})` -> `{free, held: [holder]}` among slot1..count (dead-owner slots count as free).
- Queue (`queue/<kind>/<pid>.json`): `enqueue({kind, pid, session_id, agent_id, label, cwd, reason})` (writes
  `since`), `updateQueue({kind, pid, reason})`, `dequeue({kind, pid})` (removes only its own file),
  `pruneDeadWaiters(kind)` (removes files of dead pids only), `queuePosition({kind, pid})` -> index among alive
  waiters sorted by `since` then pid (-1 when absent).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs` exits 0</verify>
  <done>Cases 1-7 pass after an observed RED.</done>
  <recovery>If `fs.mkdirSync` of slot1 succeeds while an old-script dir exists, the fixture wrote into a different `.cache` path: both must come from `resourcePaths({home})`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: runner admission, FIFO wait and deadline</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Cases 8-14 (RED, GREEN). Tests inject `now` and `sleep` (a fake clock that advances on each `await sleep(ms)`),
`readMemory` (a function returning literal readings in sequence), `stderr` (a collector) and `paths`.

`waitForSlot({kind, count, admitBytes, label, pid, session_id, agent_id, cwd, waitS, ...seams})` -> `{claimed:
{slot, dir}, waitedMs} | {gaveUp: true, reason, waitedMs}`. Loop:
1. `mem = readMemory()`; `recent` = sum of `admit_bytes` of plugin holders (both kinds, from `listHolders`) whose
   `started_at` is within the last 60 s; `memOk = mem.memory == null || (mem.memory.available_bytes - recent >=
   admitBytes && mem.memory.pressure !== 'critical')`.
2. `free = freeSlots({kind, count})`; `pruneDeadWaiters(kind)`; position = `queuePosition` (enqueue on the first
   pass that cannot claim). Claim only when `memOk` and (`position === -1` with no live waiter ahead, or `position <
   free.free`).
3. Not claimed: reason `memory: <x.x> GiB free (after <y.y> GiB just admitted), this job needs <z.z> GiB` or `slots:
   <n>/<count> held by <formatHolders>`; `updateQueue`; write `[aoforge] waiting for a <kind> slot: <reason>; <k>
   ahead; waited <m>m<s>s` to stderr on the first wait and every 60 s; `await sleep(2000)`.
4. `waitedMs >= waitS * 1000` -> `dequeue`, return `gaveUp`.
`formatHolders(holders)` -> `slot1 session aaaaaaaa go test 12m, slot2 old script flutter test 3m` (session id cut to 8
characters; label, else the owner command's first two words; age from `started_at` or the owner `HH:MM`).
`admitBytes` = capacity `admit_bytes[label]`, else `['*' + kind]`, else 5 GiB heavy / 2.5 GiB light.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0 (cases 8-14)</verify>
  <done>Cases 8-14 pass after an observed RED; no test sleeps for real in the wait loop.</done>
  <recovery>If the FIFO case flakes, the test is racing real time: drive both waiters with the same fake clock in one process.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: runJob, peak RSS, job record and the aof-slot.cjs entrypoint</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/aof-slot.cjs, plugins/aoforge/aoforge/bin/aof-slot.test.cjs</files>
  <action>
Cases 15-22 (RED, GREEN), then REFACTOR.

`runJob({argv, kind = 'heavy', waitS, agentId, env, cwd, home, ...seams, spawn = child_process.spawn, onSpawn})`
-> `Promise<number>`:
- `env.AOFORGE_SLOT` set -> spawn and return the child's code (nested; no claim, no record).
- Otherwise: limits from `readCapacity`; `count = limits[kind + '_slots']`; label from `classifyArgv(argv)` or the
  first two argv words; `waitForSlot`; gave up -> stderr `[aoforge] gave up after <t> waiting for a <kind> slot
  (<reason>). Re-run with run_in_background: true or a longer timeout; see: node ~/.claude/aoforge/bin/aof-tools.cjs
  resources slots` and return 75.
- Claimed: when waited, stderr `[aoforge] got <kind> slot <n> after <t>`. Spawn with `env: {...env, AOFORGE_SLOT:
  '<kind>:<n>'}`, `stdio: 'inherit'`, `cwd`; `onSpawn(child)` for tests. Forward SIGINT, SIGTERM, SIGHUP to the child.
  Sample the tree RSS (`exec('ps', PS_TREE_ARGV)` + `treeRss(child.pid)`) at 1 s and then every 5 s; keep the peak.
- On exit: stop sampling; `releaseSlot`; `appendHistory('jobs', {schema: 1, at, label, kind, peak_rss_bytes,
  duration_ms, waited_ms, exit, signal, session_id: env.CLAUDE_CODE_SESSION_ID || null, agent_id, claude_pid:
  env.CLAUDE_PID || null, cwd})`; return the code, or 128 + signal number. `ENOENT` -> 127 as error_recovery says.
- Any error thrown before spawning (unreadable state, a bug) -> stderr `[aoforge] limiter error (<message>); running
  without a slot` and spawn the job unlimited (fail open). Errors after the job (release, history) -> stderr note;
  the job's code stands.

`bin/aof-slot.cjs`: reads flags until the first `--`: `--kind heavy|light`, `--wait <seconds>` (default
`resourceConfig().max_wait_minutes * 60`), `--agent <id>`; anything else before `--`, or nothing after it -> exit 2
with `usage: aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>`. Never inspects argv after
`--`. Calls `runJob` with `process.env`, `process.cwd()`, `os.homedir()`; exits with the returned code.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs` exits 0</verify>
  <done>All 22 cases pass after an observed RED; the CLI cases spawn real `aof-slot.cjs` processes against a fake HOME and the `fake-job` shim only.</done>
  <recovery>If a CLI test leaves a slot dir behind, a runner exited without its release path: check the `exit` and signal handlers before the test.</recovery>
</task>

</tasks>

## Test list

1. `claimSlot` with count 2 and an empty dir takes slot1 and writes an owner line whose second field is the pid and a meta.json with session A.
2. Old-script interop: a live old-script owner in slot1 (`writeSlotDir`, pid = `process.pid`) -> the plugin takes slot2; with count 1 -> null.
3. A dead owner's slot1 (`deadPid()`) is reclaimed and taken; an empty owner younger than 60 s is not; older than 60 s is.
4. Isolation: `releaseSlot` on SESSION_B's live slot (owner pid B) returns false and the dir stays; the owner's own release removes it.
5. `freeSlots` counts a dead-owner slot as free and an old-script live slot as held; slots above `count` are ignored.
6. Queue: two `enqueue` calls -> positions 0 and 1 by `since`; `dequeue` by A never removes B's live entry; `pruneDeadWaiters` removes only the dead pid's file.
7. Two processes never hold the same slot: 20 sequential `claimSlot` attempts against count 2 yield exactly 2 claims until one is released.
8. `waitForSlot` with a free slot and enough memory claims immediately, `waitedMs` 0, no stderr.
9. Memory short (available 3 GiB, admit 5 GiB) -> waits with a `memory:` reason; the next reading has 8 GiB -> claims.
10. Pressure critical waits even with free memory; a null memory reading never blocks (fail open).
11. Recent admissions count: a plugin holder admitted 20 s ago with 5 GiB makes 8 GiB available read as 3 GiB effective -> wait; the same holder 2 min old -> no deduction.
12. FIFO: waiters W1 (older) and W2 with one free slot -> W1 claims; W2 waits with `1 ahead`.
13. Deadline: `waitS: 30` with slots always held -> `gaveUp` after 30 s of fake time, the queue file removed, the reason names the holders (`session aaaaaaaa go test`).
14. Status lines: printed on the first wait and again after 60 s of fake time, not on every poll.
15. `runJob` runs `fake-job --exit 3`, returns 3, releases the slot, appends a job record with label, kind, exit 3 and session A from `env.CLAUDE_CODE_SESSION_ID`.
16. The child sees `AOFORGE_SLOT=heavy:1` and the parent's `CLAUDE_CODE_SESSION_ID` (fake-job logs them).
17. Peak RSS: an injected `exec` whose `ps` answer grows from 100 MiB to 300 MiB and back yields `peak_rss_bytes` 300 MiB.
18. Nested: with `AOFORGE_SLOT` already set, no slot dir is created and no record is written.
19. Fail open: an unwritable state dir (a file where the dir should be) runs the job anyway, prints `limiter error`, returns the job's code.
20. SIGTERM to the runner reaches the child, the slot is released, the exit is 143.
21. `aof-slot.cjs --kind light --wait 5 -- fake-job --print hi` prints `hi`, uses `.cache/heavy-light-slots`, exits 0; `aof-slot.cjs --bogus -- x` and `aof-slot.cjs --kind heavy` exit 2 with usage; `aof-slot.cjs -- fake-job --raw --help` passes `--raw --help` to the job untouched.
22. Two concurrent `aof-slot.cjs` processes with a capacity file of heavy 1: the second starts its job only after the first job's end (fake-job touch timestamps), and its stderr has a `waiting for a heavy slot` line naming the first.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "shell: *true|execSync\\(" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs plugins/aoforge/aoforge/bin/aof-slot.cjs` is empty.
- `rg -n "aof-tools" plugins/aoforge/aoforge/bin/aof-slot.cjs` shows no require of aof-tools.cjs.
- After the suite, `ls ~/.cache/heavy-slots` is unchanged from before it (tests used fake homes).
</verification>

<success_criteria>
- RES-05: a memory-aware, FIFO, deadline-bounded limiter on the old script's slots, failing open on its own errors.
- RES-04: every job leaves a usage record. RES-08/RES-09: queue entries and slots of other sessions are never touched.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-05-SUMMARY.md` via
`aof-tools summary post`, with the exact stderr messages. Executors: scoped tests through `~/.local/bin/heavy --light`;
the CLI cases run only `fake-job`; no subagents; never kill a process you did not start.
</output>
