---
objective: 99-overlap-check-and-work-bundles
trd: "09"
type: tdd
wave: 9
depends_on: ["99-08"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-sweep-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/sweep-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/sweep.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/sweep.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/schedule.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/schedule.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
autonomous: true
requirements: [OVL-04, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "The sweep withdraws only the wait it created itself, and never writes in a repo or worktree."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Once a day the sweep reads every repo this Mac knows (registry, the repos earlier runs saw, the cwds of live sessions) and saves the report outside every repo"
    - "With a ledger set up, the sweep's findings reach the waiting-on-Mark digest as one review wait on Mark, replaced when the findings change and withdrawn when none are left; with no ledger it writes a to-do file the digest can read"
    - "`aof-tools overlap schedule install` adds a 04:00 LaunchAgent after the 03:30 worktree sweep and the 03:45 capacity check; `status` and `uninstall` work; off macOS it says how to run the sweep instead"
    - "The sweep never approves, creates a batch or tells a session anything"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/sweep.cjs"
      provides: "runSweep({home, env, now}) → saved report, digest wait or digest file"
      exports: ["runSweep", "fingerprint", "SWEEP_SESSION_NAME"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/schedule.cjs"
      provides: "install, uninstall, status of ai.aocyber.aoforge-overlap-daily"
      exports: ["installSchedule", "uninstallSchedule", "scheduleStatus", "renderPlist", "LABEL", "_setRunExec"]
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/sweep.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs"
      via: "client.run('wait', ['--on', <person>, '--title', 'review: ...']) with the sweep's own session flags"
      pattern: "run\\('wait'"
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/schedule.cjs"
      to: "launchctl"
      via: "bootout then bootstrap gui/<uid> <plist>, through _setRunExec"
      pattern: "bootstrap"
---

<objective>
Run the overlap check once a day and land its result in the waiting-on-Mark digest: a review wait on Mark in the
ledger when one is set up, else a to-do file; and give the sweep its own LaunchAgent.

Purpose: OVL-04 ("a daily sweep that lands in the waiting-on-Mark digest") and OVL-05 (no ledger: still reports;
bounded reads). The digest (aoforge-claude#175, TRDs 83-23 to 83-26) is planned but not built: it reads the ledger's
waits on Mark, so a ledger wait is how the sweep reaches it, today in the ledger's own "waits on you" views and later
in the digest.
Output: `overlap/sweep.cjs`, `overlap/schedule.cjs`, `overlap sweep` and `overlap schedule install|uninstall|status`.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-sweep-fixtures.cjs     ← CREATE
├── help.cjs                                     ← MODIFY
└── overlap/
    ├── sweep-fixtures.test.cjs                  ← CREATE
    ├── sweep.cjs / sweep.test.cjs               ← CREATE
    ├── schedule.cjs / schedule.test.cjs         ← CREATE
    ├── run.cjs / run.test.cjs                   ← MODIFY (seen repos)
    └── overlap-cli.cjs / overlap-cli.test.cjs   ← MODIFY (sweep, schedule)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The nightly schedule to mirror, read only (`lib/resources/schedule.cjs`, TRD 93-08; objective 98 owns that file: do
not import or edit it): two user LaunchAgents, `ai.aocyber.aoforge-resources-hourly` (every 3600 s) and
`ai.aocyber.aoforge-resources-daily` (03:45, `aof-tools resources check --full`, after the 03:30 worktree sweep), run
with the absolute node path of the installing process (launchd's PATH has no Homebrew node), `LowPriorityIO`,
`Nice 10`, and a log under the state dir. Install = per label `launchctl bootout gui/<uid>/<label>` (failure ignored)
then `launchctl bootstrap gui/<uid> <plist>` (failure reported verbatim); status = plist present, `launchctl print
gui/<uid>/<label>` exits 0, and the plist's node and aof-tools paths match. Its plist body:

```xml
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>3</integer>
        <key>Minute</key>
        <integer>45</integer>
    </dict>
    <key>LowPriorityIO</key>
    <true/>
    <key>Nice</key>
    <integer>10</integer>
```
Tests replace every launchctl call through `_setRunExec(fn)` and write plists under a fake home.

Waits as the digest reads them (83-20/83-21): a wait's kind is its title prefix, `require('../work-ledger-attention.cjs')
.KIND_PREFIX.review`; an artifact is linked with one `update <LG> --link <url-or-path>` after the wait exists. The
person is `work-ledger-session-name.humanHandle({env, home})`. Withdrawing a wait you created: `update <LG> --state
withdrawn --reason TEXT` (core decides who may). The sweep runs under launchd with no Claude session, so it passes its
own identity and a neutral harness (99-07's client option): `client.run(verb, args, {env, home, needsIdentity: true,
harness: 'term', flags: {session: 'overlap-sweep', sessionId: <a UUID kept in <state>/overlap/sweep-session.json>}})`
(`resolveIdentity` takes `flags.session` and `flags.sessionId`).

Where repos come from when there is no cwd: the project registry (`project-registry.readRegistry`), the repos earlier
runs discovered (`<state>/overlap/seen-repos.json`, written by run.cjs: `{version: 1, repos: [{root, slug,
last_seen}]}`, at most 30, entries older than 30 days dropped), and the cwds of sessions whose pid is alive
(`owners.readSessions`). This Mac has no registry today, so the seen list is what makes the sweep useful.
</codebase_examples>

<anti_patterns>
- The sweep never calls `approve`, never writes an inbox notice (only approval does, TRD 99-07), never creates a
  batch, never waits on a session and never comments on GitHub.
- Never withdraw or update a wait the sweep did not create (its LG id is in `<state>/overlap/digest-wait.json`).
- Do not install the LaunchAgent on this Mac while executing: install is the person's step (as `resources schedule
  install` is). Tests use a fake home and the exec seam.
- Do not edit `lib/resources/schedule.cjs` or add the sweep to its plists (objective 98's code).
</anti_patterns>

<error_recovery>
- A ledger call that fails leaves the previous digest state as it was and writes the to-do file as well, so the
  findings are never lost; the next sweep tries again.
- No person known (no AOFORGE_HUMAN, no human.json): no wait; the to-do file is written and the log says
  "no person known: set AOFORGE_HUMAN".
- `launchctl bootstrap` failing is reported verbatim with exit 1; the plist stays for `status` to show.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/resources/schedule.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time.
</context>

<gotchas>
- The fingerprint is sha256 of the sorted ids of conflicts at level conflict or watch plus all opportunity ids: info
  findings do not churn the digest.
- Budget: the sweep runs with `budgetMs: 300000` (5 minutes) and the readers' normal caps; launchd kills nothing, but
  a sweep still running when the next starts must not overlap: take `<state>/overlap/sweep.lock` (O_EXCL, with the pid;
  a stale lock whose pid is gone is taken over).
- `seen-repos.json` stores absolute paths: it belongs to this machine and lives only in the state dir.
</gotchas>

## Test list

Fixtures (`overlap/sweep-fixtures.test.cjs`):

F1. `sweepWorld({ledger, human})` builds cliWorld (99-06) with no cwd, a seen-repos file naming its repos, the fake
    ledger answering `wait` (okItem(waitItem())) and `update`, AOFORGE_HUMAN set or not, and an exec recorder for
    launchctl under a fake home.
F2. wrong-owner: the fake ledger also holds a wait created by session b7 on Mark (LG-777), which the sweep must never
    touch.

Sweep (`overlap/sweep.test.cjs`), in order:

1. With no cwd, the sweep reads the repos of the registry, seen-repos.json and live sessions' cwds; it saves
   `sweep.json`, `sweep.md` and `last.json` under the state dir.
2. Ledger set up, findings present, no previous wait → one `wait --on <person> --title 'review: Overlap: N conflicts,
   M opportunities (aof-tools overlap show)'` with the sweep's session flags, then one `update <LG> --link <sweep.md>`;
   `digest-wait.json` holds `{fingerprint, lg, at}`.
3. Same fingerprint and the wait still recorded → no ledger call.
4. Changed fingerprint → a new wait, and the previous one withdrawn with `update <old LG> --state withdrawn --reason
   'replaced by <new LG>'`.
5. No findings and a previous wait → that wait withdrawn ('no overlaps left'), digest-wait.json cleared.
6. No ledger → `digest.json` `{version: 1, generated_at, items: [{id, kind: 'overlap', title, needs: 'a bundle
   decision', command: 'aof-tools overlap show', artifact}]}`, no ledger call.
7. No person known → no wait, digest.json written, the log line says so.
8. A ledger failure → digest.json written too, digest-wait.json unchanged.
9. A live lock → the second sweep exits 0 "a sweep is already running (pid N)"; a stale lock is taken over.
10. wrong-owner: across cases 2-5 the ledger fake never saw LG-777 in any argv; the sweep made no `new`, no `wait --on
    <session>`, no gh write and no inbox notice; no file in any fixture repo changed.

Seen repos (`overlap/run.test.cjs`):

11. A run records the repos it discovered in seen-repos.json (root, slug, last_seen), keeps at most 30, drops entries
    older than 30 days, and never writes it inside a repo.

Schedule (`overlap/schedule.test.cjs`, `overlap/overlap-cli.test.cjs`):

12. renderPlist: label `ai.aocyber.aoforge-overlap-daily`, ProgramArguments [node, aof-tools, overlap, sweep], Hour 4
    Minute 0, LowPriorityIO, Nice 10, the log path; every value XML-escaped.
13. install: writes the plist under `<home>/Library/LaunchAgents/`, then bootout (failure ignored) and bootstrap
    `gui/<uid>`; a failing bootstrap → exit 1 with its text.
14. status: installed, loaded (`launchctl print` exit 0), program_matches, last sweep time; uninstall: bootout and the
    plist removed; on linux (platform seam) all three exit 0 with "the daily sweep is macOS-only: run aof-tools overlap
    sweep from cron".
15. CLI: `overlap sweep [--json]`, `overlap schedule install|uninstall|status [--json]`; unknown schedule action →
    exit 1 before any call; help usage lists them.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Sweep fixtures</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-sweep-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/sweep-fixtures.test.cjs</files>
  <action>
`sweepWorld({ledger = true, human = 'mark-fixture', waitAnswers, updateAnswers})` composes 99-06's cliWorld (no cwd
needed: return `home` and `env` only), writes `<state>/overlap/seen-repos.json` naming the world's repos, sets
AOFORGE_HUMAN when `human` is given, installs the fake ledger with `wait` and `update` scenarios (okItem(waitItem()),
okUpdate()) plus a pre-existing wait LG-777 created by b7 that list views would show, and returns an exec recorder
(`calls`, `answer(cmd, args)`) for `_setRunExec`. Export `sweepWorld`, `cleanup`. no_llm_test_data; temp dirs only.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/sweep-fixtures.test.cjs exits 0</verify>
  <done>F1 and F2 pass.</done>
  <recovery>If the fake ledger cannot hold a pre-existing item, model LG-777 as a fixture constant the test checks for in argv only.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: sweep.cjs and seen repos (test list 1-11)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/sweep.cjs, plugins/aoforge/aoforge/bin/lib/overlap/sweep.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs</files>
  <action>
One test at a time, RED then GREEN.

```
runSweep({home, env, now}):
  lock <state>/overlap/sweep.lock (O_EXCL; stale pid → take over)
  report = runOverlap({cwd: null, home, env, now, flags: {budgetMs: 300000}})
  save sweep.json, sweep.md (renderText), last.json
  fp = fingerprint(report); prev = digest-wait.json
  if !client.isConfigured() → write digest.json; done
  person = humanHandle(); if !person → write digest.json, log; done
  if fp === prev.fingerprint && prev.lg → done
  if findings: lg = run('wait', ['--on', person, '--title', KIND_PREFIX.review + ' Overlap: ...']); run('update', [lg, '--link', sweep.md])
  if prev.lg: run('update', [prev.lg, '--state', 'withdrawn', '--reason', lg ? `replaced by ${lg}` : 'no overlaps left'])
  write digest-wait.json ({fingerprint, lg, at}) or clear it; on any ledger failure also write digest.json
  release the lock
# CRITICAL: identity flags {session: 'overlap-sweep', sessionId: <persisted UUID>} and harness 'term' on every ledger call
```
In run.cjs, after discovery, merge seen-repos.json into the repo list when `cwd` is null and write it back
(test 11); with a cwd, still record what was discovered.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/sweep.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs exits 0</verify>
  <done>Cases 1-11 pass, including the wrong-owner case.</done>
  <recovery>If core refuses `--state withdrawn` from the sweep's session, record it in digest-wait.json as `stale_lg` and let the next sweep retry; say so in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: schedule.cjs and the sweep/schedule subcommands (test list 12-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/schedule.cjs, plugins/aoforge/aoforge/bin/lib/overlap/schedule.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
One test at a time. schedule.cjs: `LABEL = 'ai.aocyber.aoforge-overlap-daily'`; `renderPlist({nodePath =
process.execPath, aofToolsPath = <home>/.claude/aoforge/bin/aof-tools.cjs, logPath = <state>/overlap/logs/sweep.log})`;
`installSchedule`, `uninstallSchedule`, `scheduleStatus` taking `{home, env, uid, platform}`; `_setRunExec(fn)` (default:
spawnSync with a 10 s timeout). Write the plist atomically (tmp + rename). Add `sweep [--json]` and `schedule
install|uninstall|status [--json]` to overlap-cli.cjs, and to help.cjs's usage and details ("the daily sweep lands in
the waiting-on-Mark digest as one review wait when a ledger is set up").
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/schedule.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 12-15 pass; no test touches the real ~/Library/LaunchAgents; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If a repo test flags `~/Library` in prose, phrase the help text as "a user LaunchAgent" without the path.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/sweep.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/sweep-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "approve\|'new'\|ghWrite" plugins/aoforge/aoforge/bin/lib/overlap/sweep.cjs` prints nothing.
- `ls ~/Library/LaunchAgents/ai.aocyber.aoforge-overlap-daily.plist` does not exist after the run (nothing installed).
</verification>

<success_criteria>
- The daily sweep reads every known repo, saves its report, and reaches Mark through one ledger wait or a to-do file.
- The LaunchAgent installs, reports and uninstalls through the seam; nothing is installed during execution.
- RED and GREEN commits per task; wrong-owner case passes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-09-SUMMARY.md`
</output>
