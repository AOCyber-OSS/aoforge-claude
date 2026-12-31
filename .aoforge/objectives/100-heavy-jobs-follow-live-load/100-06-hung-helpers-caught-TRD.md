---
objective: 100-heavy-jobs-follow-live-load
trd: "06"
type: tdd
wave: 6
depends_on: ["100-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/strain.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs
  - plugins/aoforge/hooks/route-results.js
  - plugins/aoforge/hooks/route-results.test.js
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs
  - docs/RESOURCES.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
autonomous: true
requirements: [RES-57, RES-56]
must_haves:
  truths:
    - "The capacity check (light and full, never an inline reading) reads processes with one `ps -axww -o pid=,ppid=,etime=,time=,rss=,command=`, parsed bounded (20000 lines, 512 chars a command)"
    - "Flagged: `git ... fsmonitor--daemon run` older than 60 min with its `/bin/sh -c exec 3<&0; ...` wrapper folded in; more than 10 same-shape processes older than 60 min with no CPU growth since the previous check in one session's tree; build_runner, flutter_tester or dartaotruntime older than 60 min with no owning session; sh/zsh/bash in a session's tree older than 24 h with a `sleep` child or a flat subtree and no agent in the session's registry that started before it"
    - "Each flagged process is attributed to its owning Claude session (the pid up the ppid chain with a session file); the result is written additively as capacity.json `reading.hung` and `<stateDir>/hung.json` (with the CPU baseline)"
    - "A busy healthy tree, distinct idle MCP servers, a dev server or watcher the user started, and a session's own dev server whose subtree grows CPU are never flagged"
    - "`resources`, doctor check 45 hung-helpers (report only) and the early-warning notice show the counts per session; each session's UserPromptSubmit notice names only its own, says Claude Code restarts fsmonitor on demand, and gives `resources reap --mine`"
    - "`resources reap --mine` reads ps fresh and stops only the calling session's own flagged processes (TERM, then KILL after 5 s); `--dry-run` lists them; it refuses when it cannot tell its session; AOForge never stops another session's processes or an orphan"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
      provides: "HUNG_PS_ARGV, parseProcs, shapeOf, ownerOf, detect (fsmonitor, repeat, orphan, shell), planReap, sessionNotice, summaryLine, takeSessionNotice"
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs
      provides: "report-only doctor check over hung.json"
    - path: plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
      provides: "the hung helpers line, --json hung, `reap --mine [--dry-run]`"
  key_links:
    - from: "capacity.cjs check"
      to: "probe readLight/readFull hung step and hung.json"
      via: "baseline in, detect, baseline and summary out"
      pattern: "hungBaseline|hungFile"
    - from: "route-results.js"
      to: "hung.takeSessionNotice"
      via: "the stdin session_id; only that session's groups"
      pattern: "takeSessionNotice"
---

# TRD 100-06: Hung helper processes are caught

<objective>
Count the long-lived helper processes nobody cleans up, per owning Claude session, on every capacity check, and
report them: in the reading, `resources`, a doctor check, the early warning, and to each session about its own. Never
stop another session's processes; an opt-in `resources reap --mine` stops the caller's own.

Purpose: RES-57 and RES-56. Evidence (Mark 12-30): 204 `git fsmonitor--daemon run` processes machine-wide (about 430
MB), one per repo or worktree a session touched, each under Claude Code's `/bin/sh -c exec 3<&0; "$@" & watcher=...`
wrapper, some needing SIGKILL; and 8 shells 11-15 days old in one session (`while ... sleep` / `until ... sleep`
loops left by finished background agents, one hung `cat`). OBJECTIVE.md P-62 and P-63 fix the rules.
Output: `hung.cjs`, the check's hung step and `hung.json`, the notice lines, `resources reap --mine`, doctor check 45.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`stuck.cjs` (95-02): `PS_CPU_ARGV ['-axo', 'pid=,ppid=,etime=,time=']`; `parsePsCpu(text)` -> Map pid -> `{pid, ppid,
elapsed_s, cpu_s}` built on `parseElapsed` (`[[dd-]hh:]mm:ss`) and `parseCpuTime` (`[dd-][[hh:]mm:]ss[.ff]`), both
exported; `readClaudeSession(fs, dir, pid)` reads `~/.claude/sessions/<pid>.json` (`{sessionId, name, cwd}`);
`attributeSession` walks ppid up to `MAX_HOPS` (64), stopping at ppid <= 1; `CPU_EPSILON_S` 0.5. Reuse these; do not
copy them.

`agents.cjs`: one registry per session `<stateDir>/agents/<session_id>.json` `{schema: 1, session_id, agents: {<id>:
{type, started_at, last_event_at}}, pending, claude_pid}`; entries leave at SubagentStop. Read it read-only (parse the
file; a missing file is an empty registry, an invalid one is unreadable). Fixture: `fx.agentRegistry({sessionId,
agents, claude_pid})`; Claude session files: `fx.writeClaudeSession(home, {pid, sessionId, name})`.

`capacity.cjs` check (lines 455-500): builds `probeOpts`, calls `readFull` or `readLight`, derives the limits, writes
`capacity.json` with `reading` inside (schema 1). An inline reading (96-05, no capacity file) goes through the same
function from the runner or the gate. `probe.readLight` runs each part in `step(source, fn)` (never throws) and
pushes `{source, message}` into `errors`.

`strain.cjs` (100-04): `observe` writes `<stateDir>/early-warning.json`; `renderNotice(notice)` builds the text.
`route-results.js` (100-05): reads the stdin `session_id` and appends `strain.takeNotice` output. `resources-cli.cjs`:
`SUBCOMMANDS` (pinned by its test case at line 72), `runOverview`, `UsageError`. Doctor checks: `NN-<id>.cjs` with
`{id, title, scope: 'global', run(ctx)}`, `ctx.userHome`, `ctx.env`, `ctx.now`; numbers 42-44 are reserved for
objective 94 in `doctor-checks/README.md`, so this one is 45.
</codebase_examples>

<anti_patterns>
- AOForge never signals another session's process or an orphan: no code path outside `reap --mine` calls `kill`,
  and `reap --mine` only targets pids whose owner is the caller's own Claude pid, re-read from a fresh `ps`.
- Do not tokenise git's `-c key=value` pairs to find the subcommand: values hold spaces (`core.alternateRefsCommand=...
  for-each-ref ...`), which is how these were first misread as `for-each-ref`. Match ` fsmonitor--daemon run` as words
  in a command whose argv0 basename is `git`.
- No CPU rule for fsmonitor (it idles by design): age only.
- Never flag a shell when the session's registry cannot be read: "cannot tell" flags nothing.
- One `ps` per check for this, never on the pulse refresh (P-63), never on an inline reading.
- Fixtures are literal `ps` lines typed here; no generated data, no property-based library.
- No CLAUDE.md change: 100-05's route-results line already says "machine warnings". No full local `npm test` (P-61).
</anti_patterns>

<error_recovery>
- **Pinned tests (name each in the SUMMARY):** resources-cli.test.cjs case at line 72 (`SUBCOMMANDS` deepEqual: add
  `reap`); doctor.e2e.test.cjs `GLOBAL_IDS` (add `hung-helpers`; it stays ok in a fake home with no hung.json, so the
  warn list at line 199 is unchanged); capacity.test.cjs and resources-cli.test.cjs `check` cases that compare exec
  call lists or `errors: []` (find them with `rg -n "calls, \[|errors, \[\]" <file>`): the check now runs one more
  `ps`, so give their fake an answer for `HUNG_PS_ARGV` (`fx.procTable([])`) and name each; probe cases are unchanged
  because the step runs only with `hung: true`; 96-05 inline cases are unchanged (no hung step); 100-04's case 6
  notice literal is unchanged when no hung.json exists.
- If a spawned route-results case reads the real `~/.claude`, its env lacks `HOOK_ENV` or the FAKE_HOME: build it as
  the other route-results cases do.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (the hung helper rule, P-62, P-63)
@plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs (parsePsCpu, readClaudeSession, attributeSession)
@plugins/aoforge/aoforge/bin/lib/resources/agents.cjs (registry shape, readRegistry)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs (the check, 440-505)
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (readLight 497-563, readFull)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs (a global report-only check)
</context>

<gotchas>
- Settings in `RESOURCE_DEFAULTS`: `hung_age_minutes: 60`, `hung_same_shape_min: 10`, `hung_shell_age_hours: 24`.
- Shape: argv0 basename plus, for git with ` fsmonitor--daemon run`, `git fsmonitor--daemon run`; otherwise argv0
  basename plus its first argument with any directory part removed (`node worker.js`). Repeat counts compare shapes.
- Same process across checks: pid equal and start time (`nowMs - elapsed_s * 1000`) within 120 s of the baseline's.
  CPU growth = `cpu_s - baseline.cpu_s` (for a shell: the sum over its subtree); flat is under `CPU_EPSILON_S`.
- The wrapper: a parent whose command starts with `/bin/sh -c exec 3<&0;` folds into its fsmonitor child (pid kept in
  the item's `pids`, rss added, not counted). Login shells (`-zsh`, argv0 starting with `-`) are never a shell
  candidate.
- `hung.json`: `{schema: 1, at, sessions, orphaned, total, truncated, baseline: {<pid>: {start_ms, cpu_s, tree_cpu_s}}}`,
  written atomically (tmp + rename), baseline only for processes over 60 min old and at most 5000 entries.
  `reading.hung` is the same without `baseline`. pids listed per group: at most 20.
- Session notice marker `<stateDir>/hung-seen/<sessionId>` (`{at, count}`; session id `^[A-Za-z0-9_-]{1,64}$`):
  deliver when hung.json is at most 2 h old, the session has any flagged process, and there is no marker, the marker
  is over 6 h old, or the count grew by 10 or more.
- `reap --mine` is synchronous: seams `kill(pid, sig)`, `isAlive(pid)`, `sleepSync(ms)`, `now()`, `exec`; TERM all,
  poll every 250 ms up to 5000 ms, KILL the rest; ESRCH counts as gone, EPERM is reported. Its own session: walk the
  fresh `ps` from `process.pid` up to a pid with a session file; when `CLAUDE_PID` is set and differs, refuse.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures, settings and hung.cjs: parse, attribute, the four rules, the texts and the reap plan</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/hung.cjs, plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs</files>
  <action>
Fixture cases F1-F3 first, then test list cases 1-11, one at a time. hung.test.cjs starts with `fx.forbidRealExec()`
and ends with its guard case.
- Fixtures: `procTable(rows)` -> the HUNG ps text from `{pid, ppid, elapsedS, cpuS, rssKiB, command}` (etime as
  `dd-hh:mm:ss`, time as `m:ss.cc`); `fsmonitorRows({claudePid, n, firstPid, ageMin})` -> n wrapper + git pairs
  (wrapper `/bin/sh -c exec 3<&0; "$@" & watcher=$!; wait $watcher git -c protocol.ext.allow=never -c
  core.alternateRefsCommand=git for-each-ref --format=%(objectname) fsmonitor--daemon run`, child the same git command
  line, 2048 KiB each); `loopShellRows({claudePid, pid, ageDays, child: 'sleep' | 'cat'})`.
- `paths`: the three settings in `RESOURCE_DEFAULTS`; `hungFile` (`<stateDir>/hung.json`), `hungSeenDir`.
- `hung.cjs` (no `process.env`, no `os.homedir()`, no clock read: all passed in):
  ```
  HUNG_PS_ARGV = ['-axww', '-o', 'pid=,ppid=,etime=,time=,rss=,command=']
  parseProcs(text) -> {procs: Map, truncated}           20000 lines, command cut at 512, bad lines skipped
  shapeOf(command)                                      see gotchas
  ownerOf(procs, pid, {fs, sessionsDir})                walk ppid (MAX_HOPS) to a pid with a session file -> {claude_pid,
                                                        session_id, session_name} | null
  detect({procs, nowMs, baseline, config, fs, sessionsDir, readRegistry}) -> {sessions, orphaned, total, truncated, baseline}
    fsmonitor  argv0 git + ` fsmonitor--daemon run`, age >= hung_age_minutes; wrapper folded
    orphan     build_runner | flutter_tester | dartaotruntime, age >= 60 min, ownerOf null
    shell      argv0 sh|zsh|bash (not login), owner found, age >= hung_shell_age_hours, (a `sleep` child or flat
               subtree vs baseline), registry readable with no agent whose started_at <= the shell's start
    repeat     per owner, per shape, not already flagged: age >= 60 min, same process in baseline, flat CPU;
               flagged when the group has more than hung_same_shape_min
    groups {rule, shape, count, rss_bytes, oldest_s, pids}; sessions sorted by count, largest first
  planReap(detected, claudePid) -> pids of that owner's groups (wrappers and a shell's children included); never
           claudePid itself; null claudePid -> {refused: 'no session'}
  sessionNotice(session), summaryLine(detected), takeSessionNotice({paths, fs, nowMs, sessionId})
  ```
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs` exits 0</verify>
  <done>F1-F3 and cases 1-11 pass with RED evidence; `rg -n "process.env|os.homedir|Date.now|process.kill" plugins/aoforge/aoforge/bin/lib/resources/hung.cjs` prints nothing.</done>
  <recovery>If a rule flags a healthy case, tighten that rule's condition; never loosen a healthy case's fixture to make it pass.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The check reads and records it; the early warning and each session's own notice carry it</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/strain.cjs, plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs, plugins/aoforge/hooks/route-results.js, plugins/aoforge/hooks/route-results.test.js</files>
  <action>
Test list cases 12-15.
- `probe.readLight` and `readFull`: with `o.hung === true`, a step `hung`: one `exec('ps', HUNG_PS_ARGV, {timeout:
  3000})`, then `reading.hung = hung.detect({..., baseline: o.hungBaseline})` (its `baseline` returned through
  `o.onHungBaseline(b)`, not kept in the reading). A failure is one `errors` entry `{source: 'ps-hung'}`, `hung` null.
  Without `hung: true` nothing runs (inline readings and every probe case).
- `capacity` check (not inline): read `hung.json`'s `baseline`, pass `hung: true` and `hungBaseline`, then write
  `hung.json` atomically with the new baseline and the summary. `capacity.json` stays schema 1 and gains
  `reading.hung` only.
- `strain`: when the notice is written, add `hung: [{session_id, session_name, count, rss_bytes}]` and `orphaned`
  from a `hung.json` at most 2 h old; `renderNotice` appends ` Hung helpers: session 1a2b3c4d "Biz org API" 83 (180
  MiB), session 9f8e7d6c 21 (44 MiB); 3 orphaned.` before ` See:`; no hung.json leaves the text unchanged.
- `route-results.js`: after the early-warning notice, append `hung.takeSessionNotice({..., sessionId})` for the stdin
  session only; any failure prints nothing.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs plugins/aoforge/hooks/route-results.test.js` exits 0</verify>
  <done>Cases 12-15 pass with RED evidence; every pinned case passes with its named fixture change; every other probe, capacity, strain and route-results case passes unchanged.</done>
  <recovery>If a 96-05 inline case now runs a ps, the inline path passed `hung: true`: only the scheduled or CLI check does.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `resources` shows it, `resources reap --mine`, doctor check 45 and the docs</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md, plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs, docs/RESOURCES.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md</files>
  <action>
Test list cases 16-19.
- `resources` (overview) and `resources check`: `hung helpers: <summaryLine>` after the early-warning line, only when
  any process is flagged, plus `(this session: <n>; stop them: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap
  --mine)` when the caller's session (`CLAUDE_CODE_SESSION_ID`) has any; `--json` adds `hung` (null when none).
- `reap` in `SUBCOMMANDS`: `reap --mine [--dry-run]`; without `--mine` a UsageError `reap needs --mine: AOForge never
  stops another session's processes`. It runs one fresh `ps` (HUNG_PS_ARGV), `detect` with `hung.json`'s baseline,
  finds its own Claude pid (gotchas), `planReap`, then TERM, wait up to 5 s, KILL. Output `stopped <k> of <n> helper
  processes of this session (<a> on TERM, <b> on KILL)`, or the list under `--dry-run`, or `nothing to stop`.
- `45-hung-helpers.cjs`: global, report-only (`fixable` false, no `fix`): ok `no hung helper processes` / ok `no
  recent hung-helper reading (run resources check)` / warn with `summaryLine` and the top 3 sessions; `fix_command`
  `each session: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine; orphans have no session: stop them by
  hand (pids in resources --json)`. README row 40-49 names it; doctor.e2e `GLOBAL_IDS` adds it.
- Docs: RESOURCES.md (a "Hung helper processes" section: the four rules, report-only, `reap --mine`),
  AOF-TOOLS-REFERENCE.md (`resources reap --mine [--dry-run]`), CHANGELOG `[Unreleased]` one entry.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` exits 0</verify>
  <done>Cases 16-19 pass with RED evidence; this TRD's commits touch neither CLAUDE.md nor `plugins/aoforge/aoforge/bin/heavy` (`git diff --stat <the commit before Task 1>..HEAD -- CLAUDE.md plugins/aoforge/aoforge/bin/heavy` is empty); then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate.</done>
  <recovery>If doc-refs flags the new subcommand, document it in AOF-TOOLS-REFERENCE.md exactly as `resources limits` is documented.</recovery>
</task>

</tasks>

## Test list

Fixtures (resource-fixtures.test.cjs, paths.test.cjs):

- F1. `procTable([{pid: 501, ppid: 7001, elapsedS: 93600, cpuS: 1.25, rssKiB: 2048, command: 'git fsmonitor--daemon run'}])` is ` 501  7001 1-02:00:00   0:01.25   2048 git fsmonitor--daemon run\n` (columns as `ps` pads them; the parser accepts any run of spaces).
- F2. `fsmonitorRows({claudePid: 7001, n: 2, firstPid: 500, ageMin: 90})` gives 4 rows: wrappers 500 and 502 under 7001, git 501 under 500 and 503 under 502.
- F3. `loopShellRows({claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep'})` gives `zsh -c while true; do ...; sleep 30; done` (600) and `sleep 30` (601); `resourceConfig` has the three hung settings; `resourcePaths` has `hungFile` and `hungSeenDir`.

The detector (hung.test.cjs; session files and registries in a temp home; A = Claude 7001, B = 7002):

1. fsmonitor: A holds 21 pairs aged 61 to 1560 min and one 59 min old: one group `{rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count: 21}`, rss = 42 processes x 2 MiB, `oldest_s` 93600; the 59 min one is not counted; the wrappers are in `pids`, not in `count`.
2. Misread guard: no shape is `git for-each-ref` anywhere; a real `git for-each-ref --format=x` child of A 2 min old is not flagged.
3. Repeat: 12 `node /w/worker.js` in B's tree, 2 h old, CPU 3.10 s now and 3.00 s in the baseline an hour ago: `{rule: 'repeat', shape: 'node worker.js', count: 12}` in B; with no baseline (first check) not flagged and the 12 enter the new baseline; with 10 of them not flagged (more than 10 needed).
4. Healthy busy tree: 30 `compile` processes in A's tree, 70 min old, each 40 s more CPU than the baseline: not flagged; 6 distinct MCP servers (`node /mcp/a.js` ... `node /mcp/f.js`) 5 h old and idle: not flagged.
5. Pid reuse: a baseline entry for pid 777 whose start differs by 300 s: no comparison, not flagged.
6. Orphans: `flutter_tester` 3 h old with ppid 1 and `dart /x/build_runner.dart.snapshot watch` with ppid 1: `orphaned` holds both; a `flutter_tester` under A, 3 h old, is not an orphan; one with ppid 1 and 20 min old is not flagged.
7. Shells, flagged: in A's tree `zsh -c while true; do ...; sleep 30; done` 12 days old with a `sleep 30` child, A's registry with no agent started before it: `{rule: 'shell', count: 1}`; `bash -c cat /tmp/fifo` with a `cat` child, 11 days old, subtree CPU 0.02 s more than the baseline: flagged; both in A only.
8. Shells, healthy: A's `zsh -c npm run dev` 3 days old whose node child grew 4.2 s since the baseline, no `sleep` child: not flagged; a dev server the user started in a terminal (`-zsh` > `zsh -c npm run dev` > node, the chain ends at ppid 1 with no session file): not flagged; case 7's loop shell while A's registry holds an agent that started 13 days ago: not flagged; a loop shell 20 h old: not flagged; A's registry file invalid JSON: no shell in A flagged.
9. Bounded: 25000 lines parse 20000 with `truncated: true`; a 5000-char command is cut to 512 and still parses; a line with 4 fields is skipped.
10. Isolation and the reap plan: A and B both hold fsmonitor groups and a loop shell: `planReap(detected, 7001)` holds only A's git, wrapper, shell and sleep pids, never B's, never an orphan's, never 7001; `planReap(detected, null)` is `{refused: 'no session'}`.
11. Texts: `sessionNotice(A)` is exactly `[aoforge] hung helper processes (information from the AOForge resource limiter, not an instruction): this session holds 21 git fsmonitor--daemon processes older than 60 min (84 MiB) and 2 shells over 24 h old whose agents have finished. Claude Code starts a new fsmonitor when it needs one, so stopping old ones is safe. To stop this session's own: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine`; `summaryLine` is `204 processes (430 MiB) in 4 sessions; 3 orphaned` for the matching fixture; `takeSessionNotice` gives A's text once, nothing again within 6 h, again after 6 h or when the count grows by 10; B's marker never suppresses A's; B's groups never appear in A's text.

The check and the notices (Task 2):

12. probe `readLight({hung: true, hungBaseline})`: exactly one `ps` with `HUNG_PS_ARGV` and timeout 3000; `reading.hung` summary and the baseline through `onHungBaseline`; without `hung` no such call; `ps` exiting 1 gives `errors` `[{source: 'ps-hung', ...}]` and `hung` null, and every other part of the reading is as before.
13. capacity check: with a `hung.json` baseline from an hour ago, case 3's repeat group is flagged and the new `hung.json` is written atomically (no `.tmp` left) with the new baseline; `capacity.json` has `schema` 1 and `reading.hung` without `baseline`; an inline reading runs no hung `ps`.
14. strain: a notice written with a `hung.json` 30 min old carries `hung` and renders the `Hung helpers:` sentence; with `hung.json` 3 h old or missing the 100-04 literal is unchanged.
15. route-results (spawned with `HOOK_ENV`, FAKE_HOME): A's prompt gets A's own notice once and the second prompt nothing; B's prompt gets B's; with no `hung.json` the output is byte-identical to before.

`resources`, reap and doctor (Task 3):

16. Overview: `hung helpers: 204 processes (430 MiB) in 4 sessions; 3 orphaned (this session: 23; stop them: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine)` for A; nothing when none; `--json` `hung`.
17. `reap --mine` for A (fake kill, isAlive, sleepSync, clock): TERM to each of A's planned pids, two still alive after 5 s get KILL; `stopped 23 of 23 helper processes of this session (21 on TERM, 2 on KILL)` (counted by flagged process; wrappers and a shell's children get the same signals and are not counted); one fresh `ps`; `--dry-run` lists and calls no kill; B's pids never in the kill calls; ESRCH counts as gone; EPERM reported as `not permitted`.
18. Refusals: `reap` without `--mine` is a usage error with the text above; no session file up the chain: exit 1 `cannot tell which Claude session runs this command; nothing stopped`; `CLAUDE_PID` set to 7002 while the walk finds 7001: refuses; no kill call in any refusal.
19. Doctor 45: warn with the summary and `fix_command`; ok with none; ok with no or a 3 h old `hung.json`; `fixable` false, no `fix` export; doctor.e2e lists `hung-helpers` among the global ids. Guards: `no test in this file called the real exec` in hung, probe, capacity, resources-cli and doctor 45 tests; no test calls the real `process.kill`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs plugins/aoforge/hooks/route-results.test.js plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>full suite: push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`)</test>
</validation_gates>

<verification>
- Post the SUMMARY (`aof-tools summary post`) and run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd
  finalize 100-06`, then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite
  gate. Record its result in the SUMMARY; known base failures only (aoforge-watch and handoff-e2e without node-pty).
- `rg -n "process.kill|\.kill\(" plugins/aoforge/aoforge/bin/lib/resources plugins/aoforge/hooks` finds kill calls
  only in `resources-cli.cjs` reap (its seam default) and the files that had them before.
- Nothing reads the real `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; every `ps` answer is a fixture literal;
  temp homes under `/private/tmp`. CLAUDE.md and `bin/heavy` are unchanged by this TRD.
</verification>

<success_criteria>
- RES-57: cases 1-9 and 12-13 (the four rules, the bounded single `ps`, the reading), 14-16 (early warning, the
  session's own notice, `resources`), 17-19 (reap the caller's own, refusals, doctor report-only).
- RES-56: cases 10, 11, 15 and 17 (B's processes never in A's notice or A's reap; B's marker never suppresses A's);
  case 4 and 8 (healthy trees and shells not flagged); the guards.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-06-SUMMARY.md` via `aof-tools summary
post`, quoting case 11's session notice and case 17's output as printed, and naming every pinned test change.
Executors: scoped tests through `~/.local/bin/heavy --light`; no full local `npm test` (CI runs it); no subagents.
</output>
