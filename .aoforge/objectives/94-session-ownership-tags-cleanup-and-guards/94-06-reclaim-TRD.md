---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "06"
type: tdd
wave: 5
depends_on: ["94-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
autonomous: true
requirements: [RES-14, RES-17]
must_haves:
  truths:
    - "`aof-tools resources reclaim` prints the plan (what it would remove, what it skips and why) and changes nothing"
    - "`--apply` re-collects the inventory, drops every planned item whose owner is now another live session or unknown, then removes the rest in order: containers, volumes, networks, processes, stale slot and queue entries, agent registries of ended sessions"
    - "Removed: own stopped containers (and with --include-running own running ones), own or ended-session volumes and networks not in use, ended sessions' containers, ended sessions' orphaned processes (TERM, then KILL after 10 s, env re-checked before each signal), dead-pid slot and queue entries"
    - "Never removed: anything of a live other session, anything unlabeled or of unknown owner, any worktree, the caller's own processes"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs
      provides: "planReclaim(inv, {includeRunning}) -> {remove, skip}; applyReclaim(plan, ctx) -> {done, dropped, failed}; formatPlan, formatResult"
      min_lines: 150
  key_links:
    - from: "applyReclaim"
      to: "collectInventory + resolveOwnership"
      via: "liveness re-check immediately before acting"
      pattern: "collectInventory\\("
    - from: "applyReclaim"
      to: "dockerRequest DELETE"
      via: "/containers/<id>?v=1[&force=1], /volumes/<name>, /networks/<id>"
      pattern: "DELETE"
---

# TRD 94-06: `aof-tools resources reclaim`: plan first, then remove only what is yours or orphaned

<objective>
Clean up safely. `planReclaim` turns the inventory (94-05) into a plan of exactly the P-20 set and a list of what it
skips and why; `resources reclaim` prints that plan and stops. `--apply` re-checks every item's owner right before
acting, drops anything that became live or unknown, and removes the rest through the Engine API and signals.

Purpose: RES-14 (Mark D-RES-12: reclaim own leftovers and ended-session orphans, dry run first) and RES-17 (session A
never reclaims B's live resources).
Output: `reclaim.cjs`, CLI wiring, tests on the fake engine and fake processes.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Plan output:
```
Reclaim plan for aaaaaaaa (this session). Nothing has been changed.
Would remove (5):
  container  pg-test-1      yours, exited          docker rm -v
  container  tc-redis-9     ended cccccccc         docker rm -fv
  volume     cccc-data      ended cccccccc, unused
  process    pid 41230      ended cccccccc         TERM, then KILL after 10 s
  slot       heavy slot2    dead pid 66802
Skipped (4):
  container  api-dev        yours, running         --include-running to remove
  container  web-1          other live session bbbbbbbb
  volume     pgdata         unknown owner (no aoforge.session label)
  worktree   .../wt-old     the 03:30 worktree sweep owns worktrees
Run `node ~/.claude/aoforge/bin/aof-tools.cjs resources reclaim --apply` to do this.
```
Sources: `collectInventory` (94-05), `resolveOwnership`, `liveness` (94-02), `dockerRequest` (94-03), `listSessionProcesses`
(94-05), 93-05's dead-holder and dead-waiter removal helpers in `slots.cjs`, 93-06's agents registry path.
Fixtures: 94-01 fake engine and session builders, 93-01 slot/queue writers, a `kill` seam recording `(pid, signal)`.
</codebase_examples>

<anti_patterns>
- Never act on the dry run's data: `--apply` always re-collects; an item missing from the new inventory is dropped, not retried.
- Never `docker volume prune`, `docker system prune` or any bulk call: one DELETE per planned item.
- Never signal a pid without re-reading its environment first (pid reuse), and never signal the caller's own processes.
- Never touch worktrees, images or build cache.
</anti_patterns>

<error_recovery>
- A DELETE answering 409 (in use or running) -> record as failed with the message and continue; the next run plans it again.
- A process that ignores TERM and KILL (uninterruptible) -> failed with `still alive after KILL`.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-17, P-20; Mark decisions 2 and 3)
@plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs (94-05)
@plugins/aoforge/aoforge/bin/lib/resources/slots.cjs (93-05), agents.cjs (93-06)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: planReclaim</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs, plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs</files>
  <action>
Cases 1-7 one at a time. `planReclaim(inv, {includeRunning = false})` -> `{remove: [item], skip: [{item, reason}]}`
where an item is `{type, id, name, owner, session, action, reason}`:
- containers: yours and not running -> `rm -v`; yours running -> remove only with `includeRunning` (`rm -fv`), else
  skip; ended -> `rm -fv`; other-live, unknown -> skip with the reason.
- volumes and networks: yours or ended and not in use -> remove (a volume used only by a container that is itself in
  `remove` counts as unused); else skip.
- processes: ended -> `TERM then KILL`; yours -> skip `your running process; stop it yourself (kill <pid>)`;
  other-live, unknown -> skip.
- slots and queue entries whose pid is dead -> remove; agents registries of ended sessions -> remove.
- worktrees -> always skip with the sweep reason.
`formatPlan(plan, inv)` per codebase_examples.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs` exits 0 (cases 1-7)</verify>
  <done>Cases 1-7 pass after an observed RED.</done>
  <recovery>If a volume used by a removable container is skipped as in use, compute `in_use` against containers not in `remove`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: applyReclaim with the re-check</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs, plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs</files>
  <action>
Cases 8-14 (RED, GREEN). `applyReclaim(plan, {collect, docker, kill, sleep, now, includeRunning})`:
1. `fresh = collect()`; re-plan with `planReclaim(fresh, {includeRunning})`; act only on items present in both the
   given plan and the fresh plan with the same owner state; the rest -> `dropped` with `owner changed to <state>` or
   `gone`.
2. Order: containers (`DELETE /containers/<id>?v=1`, plus `&force=1` for `rm -fv`), volumes, networks, processes,
   slot and queue entries, agent registries.
3. Processes: before TERM, re-read that pid's session (a fresh `listSessionProcesses`) and require the same ended
   session; `kill(pid, 'SIGTERM')`; `sleep(10000)` (seam); if alive, re-read again and only then `SIGKILL`.
Result `{done, dropped, failed}`; `formatResult`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs` exits 0 (cases 1-14)</verify>
  <done>Cases 8-14 pass after an observed RED; no test signals a real process other than one it spawned itself.</done>
  <recovery>If the process tests are flaky, the `sleep` seam is not injected (tests must not wait 10 s).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The reclaim CLI</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Cases 15-17 (RED, GREEN). `resources reclaim [--apply] [--include-running] [--json]`: without `--apply` print
`formatPlan` and exit 0; with `--apply` print `formatResult` and exit 0 when nothing failed, 1 otherwise; Docker down
-> plan without Docker items and a `Docker: not running` line. `--include-running` without `--apply` changes the plan
shown. Add `reclaim` to `SUBCOMMANDS` and help.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` exits 0</verify>
  <done>Cases 15-17 pass after an observed RED.</done>
  <recovery>If the CLI test touches real Docker, the socket path was not taken from the fake home's discovery: set `DOCKER_HOST=unix://<fake engine>` in the child env.</recovery>
</task>

</tasks>

## Test list

1. A's exited container -> remove `rm -v`; A's running container -> skipped with the `--include-running` reason; with `includeRunning` -> remove `rm -fv`.
2. C's (ended) containers, running or not -> remove `rm -fv`.
3. Isolation: B's containers, volumes, networks and processes -> all skipped `other live session bbbbbbbb`; none in remove.
4. Unknown-owner and unlabeled items -> skipped, never removed (Mark decision 2 default).
5. Volumes: C's unused volume removed; A's volume mounted by A's running container skipped as in use; a volume used only by a container in the remove list counts as unused.
6. Processes: C's orphan -> TERM then KILL; A's own background process -> skipped with the `kill <pid>` hint.
7. Dead-pid slot and queue entries and C's agents registry -> remove; every worktree -> skipped with the sweep reason.
8. `applyReclaim` removes the planned containers through DELETE with the right query (`v=1`, `force=1` only for `rm -fv`), then volumes, then networks (request order checked on the fake engine).
9. C resumes (its record gets a live pid) between plan and apply -> C's items dropped `owner changed to other-live`.
10. A planned container already removed by someone else -> dropped `gone`; a DELETE answering 409 -> failed, the run continues.
11. Process re-check: the pid now carries B's session (pid reuse) -> not signalled, dropped.
12. Process that exits after TERM -> no KILL; one that stays alive -> KILL after the (seamed) 10 s, env re-checked first.
13. Isolation end to end: an apply run as A with B live leaves every B item in the fake engine untouched (engine state compared before and after).
14. Slot and queue entries of a pid that came back alive (reused) between plan and apply are kept.
15. `resources reclaim` prints the plan, ends with the `--apply` line and leaves the fake engine's state unchanged.
16. `resources reclaim --apply` prints the result and exits 0; with one failure exits 1.
17. Docker down -> the plan still covers processes, slots and registries, with `Docker: not running`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/reclaim.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "prune" plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs` is empty.
- `rg -n "worktree remove|rmSync\\(.*worktree" plugins/aoforge/aoforge/bin/lib/resources/reclaim.cjs` is empty.
</verification>

<success_criteria>
- RES-14: reclaim previews, then removes exactly the P-20 set after re-checking ownership.
- RES-17: another live session's resources and unknown-owner resources survive every reclaim.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-06-SUMMARY.md` via
`aof-tools summary post`, with a sample plan. Executors: never run `reclaim --apply` on the real machine; fakes only;
signal only processes the test itself spawned; no subagents.
</output>
