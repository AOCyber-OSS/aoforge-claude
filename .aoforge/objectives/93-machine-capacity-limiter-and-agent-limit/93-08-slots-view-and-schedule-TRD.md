---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "08"
type: tdd
wave: 5
depends_on: ["93-04", "93-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/schedule.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
autonomous: true
requirements: [RES-02, RES-08, RES-09]
must_haves:
  truths:
    - "`aof-tools resources slots` shows each kind's limit and every held slot (slot, session or old script, label, age, pid, cwd) and every plugin waiter in queue order with its reason; the caller's own session is marked `(you)`"
    - "`aof-tools resources schedule install` writes two LaunchAgents (hourly `resources check`, daily 03:45 `resources check --full`) with absolute node and runtime paths and loads them; `uninstall` removes them; `status` says what is installed, loaded and when each last ran"
    - "When capacity.json is missing or over 90 minutes old, a starting job launches one detached `resources check`, at most once per 10 minutes machine-wide, and never waits for it"
    - "Bare `aof-tools resources` prints the limits summary and the slots view"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
      provides: "slotsView({paths, env, now, fs}) -> {heavy, light, json}; formatSlotsView(view, {you})"
    - path: plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs
      provides: "renderPlists({home, nodePath, aofToolsPath, logPath}), installSchedule, uninstallSchedule, scheduleStatus; _setRunExec seam"
    - path: plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs
      provides: "maybeRefresh({paths, now, fs, spawnDetached}) -> {started, reason}"
  key_links:
    - from: "runner.cjs runJob"
      to: "refresh.cjs maybeRefresh"
      via: "called once before waitForSlot; never awaited for the check's result"
      pattern: "maybeRefresh\\("
    - from: "resources-cli.cjs"
      to: "slots-view.cjs + schedule.cjs"
      via: "subcommands slots and schedule"
      pattern: "'schedule'"
---

# TRD 93-08: Who holds, who waits; the hourly and daily schedule

<objective>
Make the queue visible and the cadence real. `aof-tools resources slots` lists holders and waiters per kind with
the caller's session marked; `aof-tools resources schedule install|uninstall|status` manages the two LaunchAgents
that run the light check hourly and the full check daily at 03:45 (after the 03:30 worktree sweep); a starting job
refreshes a stale capacity file in the background when no schedule ran it.

Purpose: RES-08 (Mark D-RES-9: who holds, who waits), RES-02 (the cadence: D-RES-3, D-RES-4), RES-09 (own vs other).
Output: `slots-view.cjs`, `schedule.cjs`, `refresh.cjs`, CLI wiring, the runner's refresh call.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`lib/service-installer.cjs` (TRD 20-02) is the launchd pattern to copy: `_xmlEscape`, atomic write (tmp + rename),
`_setRunExec(fn)` so tests never call real `launchctl`, idempotent install (unload, then load), uninstall tolerant of
a missing file. Its `renderLaunchdPlist` uses `/usr/bin/env node`, which fails under launchd's PATH: use
`process.execPath` here.

The existing personal sweep agent, for the house shape (93-RESEARCH section 3):
```xml
<key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer></dict>
<key>LowPriorityIO</key><true/><key>Nice</key><integer>10</integer>
```
Read-side helpers from 93-02/93-05: `listHolders`, `listWaiters`, `queuePosition`, `readCapacity`, `formatHolders`.
</codebase_examples>

<anti_patterns>
- Tests never run the real `launchctl` and never write the real `~/Library/LaunchAgents`: inject `_setRunExec` and a fake home.
- `schedule install` is a user step; no test, no executor and no doctor `--fix` runs it on the real machine.
- Do not block a job on a refresh: spawn detached, `unref()`, `stdio: 'ignore'`.
- Do not print a 9,000-character owner command: cut commands to 60 characters with an ellipsis.
</anti_patterns>

<error_recovery>
- `launchctl bootstrap` returns 5 ("Input/output error") when the label is already loaded: bootout first, ignore its
  failure, then bootstrap; report the second failure verbatim.
- If the refresh lock is never released (a crashed check), the 10-minute age rule lets the next job retry.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (P-12; D-RES-3, D-RES-4, D-RES-9)
@plugins/aoforge/aoforge/bin/lib/service-installer.cjs
@plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs (93-04)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (93-05)
@plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs (93-02)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: slots view</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Fixtures: 93-01 `makeResourceHome`, `writeSlotDir`, `writeQueueEntry`, `capacityFile`, `SESSION_A`, `SESSION_B`,
`deadPid`. Cases 1-6, one at a time.

`slotsView({paths, env, now, fs})` -> per kind `{limit, holders: [...listHolders with alive], over_limit: [holders in
slots above the limit], waiters: [live waiters in queue order with position], dead: n}`, plus `capacity: {checked_at,
state}` and `you: env.CLAUDE_CODE_SESSION_ID || null`. `formatSlotsView(view)`:
```
Heavy slots: 2 of 2 held (limit 2; capacity check 14:00, busy)
  slot1  aaaaaaaa (you)  go test         12m  pid 66802  .../edenfamily-failclosed
  slot2  old script      flutter test     3m  pid 98907  .../2015-shelltap-link-button/flutter
Waiting: 2 (old-script callers that wait are not listed)
  1. bbbbbbbb       go test         4m  slots: 2/2 held
  2. aaaaaaaa (you) flutter test    1m  memory: 3.1 GiB free, this job needs 5.0 GiB
Light slots: 0 of 1 held
```
(session ids cut to 8; cwd shows the last two path parts; a dead owner shows `dead (reclaimable)`.)
CLI: `resources slots [--json]`; bare `resources` prints the `limits` summary line per limit and then the slots view.
Add `slots` to `SUBCOMMANDS` and to the help entry's usage.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` exits 0</verify>
  <done>Cases 1-6 pass after an observed RED.</done>
  <recovery>If column alignment breaks on a long label, pad to the longest label in the view instead of a constant.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: schedule install, uninstall and status</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs, plugins/aoforge/aoforge/bin/lib/resources/schedule.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Cases 7-11 (RED, GREEN). Labels `ai.aocyber.aoforge-resources-hourly` and `ai.aocyber.aoforge-resources-daily`.

- `renderPlists({home, nodePath, aofToolsPath, logPath})` -> `{hourly, daily}` XML strings: ProgramArguments
  `[nodePath, aofToolsPath, 'resources', 'check']` (`'--full'` added for daily); hourly `StartInterval` 3600 and
  `RunAtLoad` true; daily `StartCalendarInterval` Hour 3 Minute 45; both `LowPriorityIO` true, `Nice` 10,
  `StandardOutPath`/`StandardErrorPath` = `logPath` (`<stateDir>/logs/schedule.log`); every value `_xmlEscape`d.
  `aofToolsPath` = `<home>/.claude/aoforge/bin/aof-tools.cjs`; `nodePath` = `process.execPath`.
- `installSchedule({home, uid, platform})`: non-darwin -> `{ok: false, message: 'the schedule is macOS-only; the
  limiter refreshes a stale capacity check by itself'}`; else write both plists to `<home>/Library/LaunchAgents/`
  atomically, then per label `launchctl bootout gui/<uid>/<label>` (failure ignored) and `launchctl bootstrap
  gui/<uid> <plist>` (failure reported).
- `uninstallSchedule` -> bootout both (ignored failures), remove both files.
- `scheduleStatus` -> per label `{installed, loaded (launchctl print gui/<uid>/<label> exit 0), program_matches
  (plist's node and aof-tools paths equal the current ones), last_run (newest capacity history record of that kind)}`.
CLI: `resources schedule install|uninstall|status [--json]`; add `schedule` to `SUBCOMMANDS` and help.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/schedule.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` exits 0</verify>
  <done>Cases 7-11 pass after an observed RED; no real launchctl call in any test (the exec seam records argv).</done>
  <recovery>If a plist fails `plutil -lint` style checks in review, compare with service-installer's rendered plist; the test asserts the XML structure, not a lint run.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Lazy refresh from the runner</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/refresh.cjs, plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs</files>
  <action>
Cases 12-15 (RED, GREEN).

`maybeRefresh({paths, now, fs, spawnDetached, readCapacity})` -> `{started: bool, reason}`: when capacity is missing or
`stale` (93-04: over 90 minutes): if `check.lock` exists and is younger than 10 minutes -> not started (`lock held`);
else write `check.lock` (`{pid, started_at}`) atomically and `spawnDetached(process.execPath, [<runtime>/bin/aof-tools.cjs,
'resources', 'check'])` (default: `child_process.spawn` with `detached: true`, `stdio: 'ignore'`, then `unref()`).
`resources check` removes `check.lock` when it finishes (success or failure; only if the lock's pid is its parent's or
the lock is older than 10 minutes). `runJob` calls `maybeRefresh` once before `waitForSlot`, ignoring its result and
any error.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0</verify>
  <done>Cases 12-15 pass after an observed RED; the runner's existing cases still pass.</done>
  <recovery>If a runner test now spawns a real check, its `spawnDetached` seam was not injected: default the seam in tests to a recorder.</recovery>
</task>

</tasks>

## Test list

1. `slotsView` with session A holding slot1 (plugin) and an old-script holder in slot2 -> both listed; A marked `(you)` when `CLAUDE_CODE_SESSION_ID` is A; the old script shows `old script`.
2. Isolation: the same view run as session B marks nothing of A as `(you)` and shows B's own waiter as `(you)`.
3. Waiters listed in queue order with their reasons; a dead waiter is counted in `dead`, not listed.
4. A slot above the limit held by the old script shows under `over_limit`; a dead owner shows `dead (reclaimable)`.
5. A 9,000-character owner command is cut to 60 characters in the text view and kept whole in `--json`.
6. `resources slots --json` parses; bare `resources` prints the limits summary followed by the slots view.
7. `renderPlists` uses the given absolute node path (never `/usr/bin/env`), the hourly StartInterval 3600 and the daily 03:45 calendar interval, LowPriorityIO and Nice 10.
8. `installSchedule` on darwin writes both plists under the fake home and calls `bootout` then `bootstrap gui/<uid> <plist>` for each label (recorded argv).
9. `installSchedule` on linux returns `ok: false` with the macOS-only message and writes nothing.
10. `scheduleStatus` reports installed and loaded from the exec seam; a plist whose node path differs reports `program_matches: false`; `last_run` comes from capacity history.
11. `uninstallSchedule` removes both files and tolerates a bootout failure; `resources schedule bogus` exits 1 with usage.
12. `maybeRefresh` with a fresh capacity file starts nothing.
13. With a 2-hour-old capacity file and no lock -> one detached spawn of `aof-tools.cjs resources check` and a lock file.
14. A lock 5 minutes old -> no spawn; a lock 11 minutes old -> spawn and a new lock.
15. `runJob` with a stale capacity file starts the refresh once and still runs the job at once (the refresh is never awaited).

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/schedule.test.cjs plugins/aoforge/aoforge/bin/lib/resources/refresh.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "/usr/bin/env" plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs` is empty.
- `ls ~/Library/LaunchAgents | rg aoforge-resources` is empty after the suite (nothing installed on the real machine).
</verification>

<success_criteria>
- RES-08: anyone can see who holds and who waits, with their own session marked.
- RES-02: the hourly and daily checks have a schedule to install, and a stale check refreshes itself without delaying work.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-08-SUMMARY.md` via
`aof-tools summary post`, with the install command for Mark: `node ~/.claude/aoforge/bin/aof-tools.cjs resources
schedule install`. Executors: never run `schedule install` on this machine; scoped tests through
`~/.local/bin/heavy --light`; no subagents.
</output>
