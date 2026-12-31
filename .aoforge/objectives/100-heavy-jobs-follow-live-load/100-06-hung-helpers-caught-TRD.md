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
  - plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs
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
  - docs/HOOKS-REFERENCE.md
  - CHANGELOG.md
autonomous: true
requirements: [RES-57, RES-56]
must_haves:
  truths:
    - "The capacity check (light and full, never an inline reading) reads processes with one `ps -axww -o pid=,ppid=,etime=,time=,rss=,command=`, parsed bounded (20000 lines, 512 chars a command)"
    - "Flagged: `git ... fsmonitor--daemon run` older than 60 min with its wrapper folded in; self-matching `pgrep -f` wait loops and loops polling a finished job's output older than 60 min; shells older than 24 h with a `sleep` child or a flat subtree and no agent in the registry that started before them; more than 10 idle same-shape processes older than 60 min in one session's tree; orphans of those shapes and of the Dart/Flutter tools whose session is gone"
    - "Each flagged process is attributed to its owning Claude session; the check writes `reading.hung`, `<stateDir>/hung.json` (with the CPU baseline) and one inbox per session with findings, `<stateDir>/notices/<session_id>.json`, and sends nothing itself"
    - "With `resources.autoheal` own (default), route-results stops the prompting session's own fsmonitor, wait-loop and shell helpers at most once per 10 min (TERM, KILL after 5 s); the hourly check stops the orphans; `off` stops nothing and still notifies"
    - "No stop ever reaches a process under 60 min old, one outside the caller's own tree (heal, reap) or one with a live session up its chain (the check)"
    - "Each session hears only its own findings: what was healed and what still needs it, each fingerprint (session, shape, pid) once, at most one notice per 30 min with every new finding; a stalled session hears of it from its own inbox at most once per 6 h"
    - "One machine-wide summary (`3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: <name>`) in `resources`, doctor and the early warning"
    - "A busy healthy tree, distinct idle MCP servers, a young watcher and a dev server (the user's or a session's own, growing CPU) are never flagged"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
      provides: "parse, attribute, detect, record, inboxes, plans, stopPids, autoHeal, takeOwnNotice, machineSummary, realKill"
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs
      provides: "report-only doctor check over hung.json"
    - path: plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
      provides: "the hung helpers line, --json hung, `reap --mine [--dry-run]`"
  key_links:
    - from: "capacity.cjs check"
      to: "probe hung step, hung.json, the inboxes and the orphan stop"
      via: "baseline in, detect, writeRecord, writeInboxes, planOrphans + stopPids"
      pattern: "hungBaseline|writeInboxes|planOrphans"
    - from: "route-results.js"
      to: "hung.autoHeal and hung.takeOwnNotice"
      via: "the stdin session_id; only that session's own tree and inbox"
      pattern: "autoHeal|takeOwnNotice"
---

# TRD 100-06: Hung helper processes are caught, healed and told to their own session

<objective>
Count the long-lived helper processes nobody cleans up, per owning Claude session, on every capacity check; let each
session's own hook stop its own and the hourly check stop the orphans (Mark 12-30, `resources.autoheal` own|off); tell
each session only its own findings, without a storm; detect stalled sessions and pegged terminals and report them,
never stop them; give Mark one machine-wide summary. Never touch a process that has another live session up its chain.

Purpose: RES-57 and RES-56. Evidence (Mark 12-30): 204 `git fsmonitor--daemon run` processes machine-wide (about 430
MB), each under Claude Code's `/bin/sh -c exec 3<&0; "$@" & watcher=...` wrapper, some needing SIGKILL; 8 shells 11-15
days old in one session (loops left by finished background agents, one hung `cat`); `while pgrep -f "<pattern>"; do
sleep N; done` loops matching their own command line; `until grep ... .../tasks/<id>.output` loops waiting on a job that
exited without the line. OBJECTIVE.md P-62 (with its 12-30 scope changes) and P-63 fix the rules.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`stuck.cjs` (95-02): `parseElapsed`, `parseCpuTime`, `readClaudeSession(fs, dir, pid)` (`~/.claude/sessions/<pid>.json`
`{pid, sessionId, name, cwd, status, ...}`; live files carry `status` busy or idle), `MAX_HOPS` 64 (exported by this
TRD), `CPU_EPSILON_S` 0.5. Reuse these.

`agents.cjs`: one registry per session `<stateDir>/agents/<session_id>.json` `{schema: 1, session_id, transcript_dir,
agents, pending, claude_pid}`; read it read-only (missing = empty, invalid = unreadable). The transcript is
`<transcript_dir>/<session_id>.jsonl`, else `<home>/.claude/projects/<cwd, every non-alphanumeric as ->/<id>.jsonl`.

`capacity.cjs` runCheck: `readCapacity({inline: true})` calls it for an inline reading; only a call without `inline`
takes the hung step. `probe.readFull` calls `readLight(o)` with the withDefaults object, so new probe options go into
`withDefaults`. Claude Code runs a Bash command as `/bin/zsh -c source ~/.claude/shell-snapshots/snapshot-zsh-<id>.sh
2>/dev/null || true && ... eval '<command>' ...` (checked 12-30).

`strain.cjs` (100-04) writes `<stateDir>/early-warning.json`; `renderNotice` builds the text. `route-results.js`
(100-05) reads the stdin `session_id`. `resources-cli.cjs`: `SUBCOMMANDS` (pinned by its test case at line 72),
`runOverview`, `UsageError`. Doctor checks: `NN-<id>.cjs` `{id, title, scope: 'global', run(ctx)}`; 45 is free.
</codebase_examples>

<anti_patterns>
- The only `process.kill` is `hung.realKill`, looked up when a stop runs; `fx.forbidRealExec()` replaces it with one
  that records and throws, so a test that reaches a real kill fails.
- A stop plan never holds a pid under 60 min old, the caller's own Claude pid, a pid whose owner is another live
  session, or (for the check) any pid with a live session up its chain.
- A session's notice is built from its own inbox and its own heal only; nothing reads another session's inbox.
- Do not tokenise git's `-c key=value` pairs; match ` fsmonitor--daemon run` as words when argv0's basename is `git`.
- No CPU rule for fsmonitor (it idles by design): age only. An unreadable registry flags no shell.
- One `ps` per check, never on the pulse refresh (P-63), never on an inline reading; the heal takes its own `ps` at
  most once per 10 min per session, none under `AOFORGE_RESOURCES_NO_REFRESH=1`.
- Fixtures are literal `ps` lines; no generated data. No CLAUDE.md change. No full local `npm test` (P-61).
</anti_patterns>

<error_recovery>
- **Pinned tests (name each in the SUMMARY):** resources-cli.test.cjs case at line 72 (`SUBCOMMANDS`: add `reap`);
  doctor.e2e.test.cjs `GLOBAL_IDS` (add `hung-helpers`); capacity and resources-cli `check` cases that compare exec
  calls or `errors: []` get a `HUNG_PS_ARGV` answer (`fx.procTable([])`), each named; probe cases are unchanged (the
  step runs only with `hung: true`); 96-05 inline cases are unchanged; 100-04's notice literal is unchanged without
  hung.json.
</error_recovery>

</embedded_context>

<gotchas>
- Settings: `hung_age_minutes: 60`, `hung_same_shape_min: 10`, `hung_shell_age_hours: 24`, `autoheal: 'own'` (only
  `own` turns stopping on). Paths: `hungFile`, `noticesDir` (`<stateDir>/notices`), `hungHealDir`.
- Shape: `git fsmonitor--daemon run`; otherwise argv0 basename plus its first argument's basename. Same process across
  checks: pid equal and start within 120 s of the baseline's. Flat: CPU growth under 0.5 s (a shell: its subtree).
- self_wait: `pgrep` with a flag holding `f`, then the pattern; a regex (a bad one as text) over every command, not
  counting the shell's own chain or `pgrep` itself. dead_wait: a `while`/`until` loop naming a path that ends in
  `/tasks/<id>.output` or holds `/scratchpad/`, every such path existing and unchanged for 60 min.
- Orphan: no session file up to pid 1, and the chain root is Claude Code's (`/bin/sh -c exec 3<&0;` or
  `/.claude/shell-snapshots/`), or the Dart/Flutter tool itself under pid 1.
- Stalled: needs a baseline at least 30 min old; flat (busy in its session file) or pegged (>= 90 % of a core), no
  transcript write for 30 min, no agent or pending entry, no Claude Code shell child. Terminal apps: pegged only.
- `hung.json`: `{schema: 1, at, sessions, orphaned, stalled, total, truncated, orphans_stopped, baseline}`, atomic;
  `reading.hung` is the same without `baseline`; at most 20 pids per group, 5000 baseline entries.
- Inbox `notices/<sid>.json` (check-written): `{schema: 1, session_id, at, findings: [{fp, rule, shape, pid, age_s,
  reason, rss_bytes, healable}]}`; `notices/<sid>.seen.json` (hook-written): `{announced: {<fp>: at}, last_notice_at,
  pending_healed: [...]}`. Throttles: heal 10 min (`hung-heal/<sid>`), notice 30 min, stalled fingerprint 6 h.
- Stops are synchronous: seams `kill`, `isAlive`, `sleepSync`, `now`, `exec`; TERM all, poll every 250 ms up to 5 s,
  KILL the rest; ESRCH gone, EPERM reported. Own session: walk the fresh `ps` from the caller's pid to a pid with a
  session file; refuse when `CLAUDE_PID` differs, or (the heal) when that file's id is not the payload's.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures, settings and hung.cjs: parse, attribute, the rules, the plans, the stop and the texts</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/stuck.cjs, plugins/aoforge/aoforge/bin/lib/resources/hung.cjs, plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs</files>
  <action>
Fixture cases F1-F3 first, then test list cases 1-14. hung.test.cjs starts with `fx.forbidRealExec()` and ends with
its guard case (no real exec, no real kill). `hung.cjs` reads no environment, home directory or clock.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/hung.test.cjs` and the same for resource-fixtures.test.cjs exit 0</verify>
  <done>F1-F3 and cases 1-14 pass with RED evidence; `rg -n "process.env|os.homedir|Date.now" hung.cjs` prints nothing and `process.kill` appears only in `realKill`.</done>
  <recovery>If a rule flags a healthy case, tighten that rule; never loosen a healthy case's fixture.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The check records, writes the inboxes and stops orphans; route-results heals and tells; the early warning</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/strain.cjs, plugins/aoforge/aoforge/bin/lib/resources/strain.test.cjs, plugins/aoforge/hooks/route-results.js, plugins/aoforge/hooks/route-results.test.js</files>
  <action>
Test list cases 15-19. probe: a `hung` step only with `hung: true` (one `ps`, timeout 3000; `reading.hung`; the full
result through `onHung`; a failure is `{source: 'ps-hung'}` and `hung` null). capacity.runCheck without `inline`:
baseline in, `hung.json` and the inboxes out, the orphans stopped (autoheal own) and recorded in `orphans_stopped`.
strain: the machine summary in a notice written with a fresh `hung.json`. route-results: `autoHeal` (own, not
NO_REFRESH), then `takeOwnNotice`; any failure prints nothing.
  </action>
  <verify>`~/.local/bin/heavy --light node --test <file>` exits 0 for each of probe.test.cjs, capacity.test.cjs, strain.test.cjs and route-results.test.js</verify>
  <done>Cases 15-19 pass with RED evidence; every pinned case passes with its named fixture change; every other case passes unchanged.</done>
  <recovery>If a 96-05 inline case runs a ps, the inline path passed `hung: true`: only the scheduled or CLI check does.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `resources` shows it, `resources reap --mine`, doctor check 45 and the docs</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/45-hung-helpers.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md, plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs, docs/RESOURCES.md, docs/AOF-TOOLS-REFERENCE.md, docs/HOOKS-REFERENCE.md, CHANGELOG.md</files>
  <action>
Test list cases 20-23. `resources` and `resources check`: `hung helpers: <machine summary>` plus `(this session: <n>;
stop them: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine)`; `resources --json` adds `hung`. `reap
--mine [--dry-run]` in `SUBCOMMANDS`; without `--mine` the UsageError `reap needs --mine: AOForge never stops another
session's processes`. Doctor 45: global, report-only, the machine summary, `fix_command` `each session: node
~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine; a stalled session: restart it`. Docs and CHANGELOG.
  </action>
  <verify>`~/.local/bin/heavy --light node --test <file>` exits 0 for each of resources-cli.test.cjs, 45-hung-helpers.test.cjs, doctor.e2e.test.cjs, doc-refs.repo.test.cjs, dispatch-completeness.test.cjs and context-budget.repo.test.cjs</verify>
  <done>Cases 20-23 pass with RED evidence; no commit of this TRD touches CLAUDE.md or `bin/heavy`; then push and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate.</done>
  <recovery>If doc-refs flags the new subcommand, document it in AOF-TOOLS-REFERENCE.md as `resources limits` is.</recovery>
</task>

</tasks>

## Test list

Fixtures (resource-fixtures.test.cjs):

- F1. `procTable([{pid: 501, ppid: 7001, elapsedS: 93600, cpuS: 1.25, rssKiB: 2048, command: 'git fsmonitor--daemon run'}])` is ` 501  7001 1-02:00:00   0:01.25   2048 git fsmonitor--daemon run\n`.
- F2. `fsmonitorRows({claudePid: 7001, n: 2, firstPid: 500, ageMin: 90})` gives wrappers 500 and 502 under 7001, git 501 under 500 and 503 under 502.
- F3. `loopShellRows({claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep'})` gives `zsh -c while true; do ...; sleep 30; done` (600) and `sleep 30` (601); the settings and the paths.

The detector (hung.test.cjs; session files and registries in a temp home; A = Claude 7001, B = 7002):

1. fsmonitor: A's 21 pairs aged 61 to 1560 min and one 59 min old: one group of 21, rss of 42 processes x 2 MiB, `oldest_s` 93600; the 59 min pair is not counted; the wrappers are in `pids`, not in `count`.
2. Misread guard: no shape is `git for-each-ref`; a real `git for-each-ref --format=x` child of A 2 min old is not flagged.
3. Repeat: 12 `node /w/worker.js` in B, 2 h old, 3.10 s CPU now and 3.00 s in the baseline: one group in B; no baseline: none, the 12 enter the new baseline; 10 of them: none.
4. Healthy: 30 busy `compile` processes in A (40 s more CPU each) and 6 distinct idle MCP servers: none.
5. Pid reuse: a baseline entry for pid 777 whose start differs by 300 s is not compared.
6. Orphans: a Claude Code fsmonitor wrapper under pid 1 with its git child, a shell-snapshot loop under pid 1, `flutter_tester` and `dart /x/build_runner.dart.snapshot watch` under pid 1: orphaned; not: a `flutter_tester` under A, git's own `fsmonitor--daemon run` under pid 1, a `flutter_tester` under a terminal `-zsh`, a user's LaunchAgent `bash -c while ...; sleep 60` under pid 1, one 20 min old.
7. Shells, flagged: A's 12-day loop with a `sleep 30` child and its 11-day `bash -c cat /tmp/fifo` (flat): in A only.
8. Shells, healthy: A's growing dev server, a terminal's dev server, an agent from 13 days ago, a loop 20 h old, an invalid registry: none.
9. Bounded: 25000 lines parse 20000 (`truncated`); a 5000-char command is cut to 512; a 4-field line is skipped.
10. self_wait: A's Claude Code `zsh -c ... while pgrep -f "vite --port 5173"; do sleep 5; done` 2 h old: flagged, reason `waits on itself: pgrep -f matches its own command`; with a `vite --port 5173` process running: not; 40 min old: not (a young watcher is spared).
11. dead_wait: A's `until grep -E '^(ok|FAIL)' /private/tmp/claude-501/x/tasks/b3k9.output; do sleep 10; done` 2 h old, the file last written 3 h ago: flagged, reason `waits for output from a job that already ended`; written 5 min ago: not; the loop 30 min old: not; a scratchpad log unchanged 2 h: flagged.
12. Stalled: baseline 60 min old; A busy, transcript 45 min old, CPU flat, no agent, no Claude Code shell child: stalled; B pegged (3550 s in 3600 s), transcript 50 min old: stalled; idle A: not; A with a Claude Code shell child: not; transcript 5 min old: not; baseline 20 min old: none; iTerm2 pegged: a stalled terminal; Terminal flat: not.
13. Isolation and the plans: `planReap(d, 7001)` holds A's pids only (never B's, an orphan's or 7001); `planHeal(d, 7001)` the same without A's repeat group; `planOrphans(d)` holds no pid with a live session up its chain; `planReap(d, null)` is `{refused: 'no session'}`.
14. stopPids and texts: fake kill, isAlive and sleepSync: TERM every pid, two alive after 5 s get KILL, counted by flagged process, ESRCH gone, EPERM reported; `healLine` is `stopped 3 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself`; `machineSummary` of the 4-session fixture is `3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"`.

The check, the heal and the notices (Task 2):

15. probe `readLight({hung: true})`: one `ps` with `HUNG_PS_ARGV`, timeout 3000; `reading.hung`, `onHung`; without `hung` no call; `ps` exiting 1: `errors` `[{source: 'ps-hung', ...}]`, `hung` null.
16. capacity check: a baseline from an hour ago flags case 3's group; `hung.json` (atomic, no `.tmp`) and the inboxes `notices/<A>.json` and `notices/<B>.json`, each with only its own findings; no notice is printed or delivered by the check; case 6's orphans get TERM and KILL through the fake kill; no pid with a live session up its chain is in the kill calls; `autoheal: off` kills nothing; an inline reading takes no hung `ps`, writes no inbox and kills nothing.
17. strain: a notice written with a `hung.json` 30 min old renders ` Stuck helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API".` before ` See:`; 3 h old or missing: the 100-04 literal is unchanged.
18. autoHeal and takeOwnNotice (in-process): A's own fsmonitor pairs, self_wait and dead_wait loops and stale shells get TERM, KILL after 5 s; B's 3-day-old fsmonitor is never in the kill calls; A's 40 min watcher and its growing dev server are spared; `autoheal: off` kills nothing and still notifies; a second heal within 10 min takes no `ps`; `CLAUDE_PID` 7002, or a session file whose id is not the payload's: refused, no kill. Notices: A's never shows B's findings (wrong-session isolation); the same finding over 3 checks gives 1 notice (de-duplication); 5 findings arriving in 10 min give 1 batched notice (the 30 min throttle); healed items once, then dropped; the stalled finding again only after 6 h.
19. route-results (spawned, `HOOK_ENV`, temp HOME): a hung session's inbox is read when it next prompts (its stalled finding and helpers, its own only); B's prompt gets only B's; no `hung.json` and no inbox: byte-identical output; under NO_REFRESH no `ps` and no kill.

`resources`, reap and doctor (Task 3):

20. Overview: `hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: 3; stop them: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine)` for A; nothing when none; `--json` `hung`.
21. `reap --mine` for A (fake kill, isAlive, sleepSync, clock): `stopped 23 of 23 helper processes of this session (21 on TERM, 2 on KILL)`; one fresh `ps`; `--dry-run` lists and calls no kill; B's pids never in the kill calls; EPERM reported as `not permitted`.
22. Refusals: `reap` without `--mine`; no session file up the chain: exit 1 `cannot tell which Claude session runs this command; nothing stopped`; `CLAUDE_PID` 7002 while the walk finds 7001: refused; no kill in any refusal.
23. Doctor 45: warn with the machine summary and `fix_command`; ok with none; ok with no or a 3 h old `hung.json`; `fixable` false, no `fix` export; doctor.e2e lists `hung-helpers`. Guards: no real exec and no real kill in hung, probe, capacity, strain, resources-cli and doctor 45 tests.

<validation_gates>
<test>~/.local/bin/heavy --light node --test <file>, one file at a time (Mark 12-30: the machine is loaded), for hung, resource-fixtures, probe, capacity, strain, route-results, resources-cli, doctor 45 and doctor.e2e</test>
<test>full suite: push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`)</test>
</validation_gates>

<verification>
- Post the SUMMARY and run `trd finalize 100-06`, then push and update the draft PR; record CI's result (known base
  failures only: aoforge-watch and handoff-e2e without node-pty).
- `rg -n "process.kill|\.kill\(" plugins/aoforge/aoforge/bin/lib/resources plugins/aoforge/hooks` finds new kill calls
  only in `hung.realKill`.
- Nothing reads the real `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; every `ps` answer is a fixture literal;
  every kill is a fake; temp homes under `/private/tmp`. CLAUDE.md and `bin/heavy` are unchanged by this TRD.
</verification>

<success_criteria>
- RES-57: cases 1-12, 15-16 (the rules, the single `ps`, the reading, the inboxes, the orphan stop), 17-20 (early
  warning, heal, own notices, `resources`), 21-23 (reap, refusals, doctor).
- RES-56: cases 13, 16, 18, 19, 21 (B's processes never in A's heal, reap or notice; the check never stops a process
  with a live session up its chain); 4, 8, 10, 11, 18 (healthy trees, young watchers and dev servers spared); guards.
</success_criteria>

<output>
After completion, post `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-06-SUMMARY.md` with `aof-tools summary
post`, quoting case 14's heal line and machine summary, case 18's notice and case 21's output as printed, and naming
every pinned test change and the plan changes (Mark 12-30: auto-heal, owning sessions told, self_wait, dead_wait).
Executors: `~/.local/bin/heavy --light`, one file at a time; no full local `npm test`; no subagents.
</output>
