---
work: feature
---

# Resource stalemates and soak fixes

## Goal

A heavy-job stalemate on a shared machine is visible and resolved in minutes, not hours: a stuck slot holder is detected and named with its session, waiters see limit changes and freed slots at once, old-script and new-limiter callers share one limit, the memory rule stops pinning the machine to one slot on sticky swap, and small jobs no longer wait in the heavy queue (issue aoforge-claude#177, Mark 2026-12-29).

Builds on objective 93 (PR #176, merged 4813748e). Objective 94 (ownership tags, cleanup, guards) is separate; its
TRDs touch `runner.cjs`, `capacity.cjs`, `classify-command.cjs`, `resources-cli.cjs`, `limit-heavy.js` and
`docs/RESOURCES.md` too and must be re-read against this objective's changes before 94 executes.

## Live evidence (2026-12-29, read-only checks of this machine)

- Heavy slot 1 held 1h+ by an old-script `bash -c 'gen_api.sh && dart pub run build_runner build'`; the dart child
  had 0.07 s of CPU and no output since 08:55. Waiters gave up after 60 min (exit 75); nothing named it.
- A waiter computed its limit once: after `limits --set heavy_slots=2` it still said `1/1` (`runJob` reads
  `readCapacity` once, before `waitForSlot`).
- `capacity.json` 14:47 UTC: pressure `warn` (`kern.memorystatus_vm_pressure_level` 2), 43 % free, swap 14.5/16 GiB,
  load15 4.52 on 10 CPUs: `heavy_slots 1: ... = 2; -1 memory pressure warn`. A later read gave level 1 at 51 % free:
  the level follows swap fullness, not need. `vm_stat` Swapouts grew 0 pages in 90 s.
- `~/.local/bin/heavy --light make daemon` was rewritten to `aof-slot.cjs --kind light`: the kind was honoured, but
  the hook's note said "routed through the heavy-job limiter", which read as the heavy queue.
- The "one-file go test" that waited 4m40s was `go test -p 1 ./...` (recursive, so heavy).
- `flutter test` after a heredoc got "after a heredoc; not routed": `parseCommand` offsets index the text with
  heredoc bodies removed, so 93-03 refused to rewrite past the first heredoc.
- Job labels like `env TMPDIR=/private/tmp/aof-83-19-WRUtUo/83-20/tmp` pollute `admit_bytes`: `classifyArgv` does not
  skip `env VAR=x`.

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-20 | A stuck-holder model: a holder whose process tree gains no CPU (at most 0.5 s over the window) and whose output files are not written for `resources.stuck_minutes` (default 15) is stuck. Covers old-script holders known only by pid. Cheap: at most one `ps` per minute machine-wide for observers, `lsof` only for a tree whose CPU has not moved. | 95-01 |
| RES-21 | `resources slots` and every waiter message show a stuck holder with its session (meta, else the Claude process found up its process tree) and worktree. The owner's own runner prints the notice into its own output. AOForge never signals another session's process. | 95-02 |
| RES-22 | A waiter re-reads limits, the override and the holders on every poll; a `limits --set` or a freed slot takes effect on the next poll and the message shows the new numbers. | 95-03 |
| RES-23 | One limit for old and new callers: every live holder counts against the limit whatever its slot number; a repo-owned `heavy` shim keeps the old CLI (`<cmd>`, `--light`, `--status`) and the shared slot dirs; `resources install-heavy` installs it with a backup, proven on a temp copy only. | 95-04, 95-05 |
| RES-24 | The heavy-slot memory rule uses the pressure level and swap growth over a window (swap-out counters), not swap fullness: a `warn` with swap not growing and memory free costs nothing. | 95-06 |
| RES-25 | Small jobs: one-package `go test -run`, one-file `flutter test`/`dart test` and `node --test` with explicit files are light; an explicit `heavy --light` is honoured and the note names the lane; a command after a heredoc is routed; labels skip `env` prefixes. | 95-07 |
| RES-26 | The agents-per-session limit has an end-to-end refusal test at the cap through the real hook processes. | 95-08 |
| RES-27 | Wrong-session isolation in every TRD (one session's holder, override or stuck mark is never attributed to another); `docs/RESOURCES.md`, CLAUDE.md, the references and CHANGELOG describe the result. | 95-01..95-09 |

## Planner design calls (Mark may overrule)

- **P-20 Stuck is a mark, never an action.** A stuck holder still counts against the limit. Alternative for Mark:
  `resources.stuck_counts: false` would let waiters admit past a stuck holder (memory admission still applies).
- **P-21 First-sight shortcut.** A holder seen for the first time is stuck at once when every live process in its
  tree has run for at least `stuck_minutes` and the tree's total CPU is at most 1.0 s (the 12-29 case: 0.07 s in
  60+ min). Otherwise the CPU window starts at the first observation.
- **P-22 Output unknown is not progress.** When no output file can be seen (a pipe, a TTY, `lsof` missing), the
  verdict uses CPU alone and says `output not visible`.
- **P-23 Session names come from Claude Code's `~/.claude/sessions/<pid>.json`** (undocumented; `pid`, `sessionId`,
  `name`, `cwd`). Read-only, best effort, matched on `pid`; missing or changed means `session unknown`.
- **P-24 The shim waits like the runner.** `heavy <cmd>` through the shim gives up after `resources.max_wait_minutes`
  (exit 75) instead of waiting forever; `HEAVY_WAIT=<s>` overrides. `HEAVY_SLOTS`/`HEAVY_LIGHT_SLOTS` are ignored
  while the runner is reachable and used only by the shim's fallback (no node or no runtime mirror).
- **P-25 Install is explicit.** `resources install-heavy` is a dry run; `--apply` backs up and installs;
  `--restore` puts the newest backup back. Doctor check 41 reports and names the command; `doctor --fix` never
  replaces the user's script. Nothing in this build edits the live `~/.local/bin/heavy`.
- **P-26 `node --test` joins the table.** One to five explicit test files is light; no file, a glob, a directory or
  more than five files is heavy (the same run as `npm test`). One Go package with `-run` is light even with `-race`
  or `-count`; `-bench` stays heavy; `./...` stays heavy (the classifier does not read the disk).
- **P-27 Memory rule thresholds.** `warn` counts only with swap growing at `resources.swap_growth_gib_per_hour`
  (default 1) or free memory below `resources.pressure_free_pct` (default 25). The window is the newest history
  reading 10 min to 3 h old. `memory_pressure` is not called: `kern.memorystatus_level` is the same number.

## TRDs

9 TRDs, one wave each (one executor at a time, the machine limit). Every TRD is `type: tdd`, starts from a test
list (happy, edge, failure), makes fixture builders its own first task and carries a wrong-session isolation case.
Tests run on fake `ps`, `vm_stat`, `lsof`, process trees, slot files and Claude session files only; HOME and cache
dirs are temp dirs under `/private/tmp`; no test reads the real machine, `~/.cache/heavy-slots`, `~/.claude` or
`~/.local/bin`.

| Wave | TRD | Scope |
|---|---|---|
| 1 | 95-01 | `stuck.cjs`: tree CPU, output idle, session attribution, progress store; fixtures |
| 2 | 95-02 | runner heartbeat and owner notice; stuck marks in waiter messages and `resources slots` |
| 3 | 95-03 | waiters re-read limits, override and holders each poll |
| 4 | 95-04 | every live holder counts; repo-owned `bin/heavy` shim; `aof-slot --status` |
| 5 | 95-05 | `resources install-heavy [--apply|--restore]` with backup; doctor check 41 |
| 6 | 95-06 | swap-out counters in the reading; pressure plus swap growth over a window |
| 7 | 95-07 | small jobs light, `heavy --light` lane named, heredoc routing, labels |
| 8 | 95-08 | agents-per-session refusal at the cap, end to end |
| 9 | 95-09 | `docs/RESOURCES.md`, CLAUDE.md, references, CHANGELOG, full suite |

## Success criteria

1. A holder whose process tree gains no CPU and writes no output for 15 min (configurable) shows as stuck in `resources slots` and in every waiter message, with its session and worktree; AOForge never kills another session's process.
2. A waiting caller re-reads the limit and the holders on every poll: a `limits --set` or a freed slot takes effect on the next poll.
3. `~/.local/bin/heavy` callers and `aof-slot` callers obey one limit (repo-owned script and install step; the live file is not edited by the build).
4. The heavy-slot memory rule uses pressure level and swap growth, not swap fullness.
5. Single-file and `-run`-scoped test commands are not heavy; `heavy --light` is honored; a command after a heredoc is routed.
6. The agents-per-session limit has a refusal test.

## User steps after release (never run by the build)

- `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy` (dry run), then `--apply`.
- `node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install` (the 18 h stale check in the soak).

---
*Created: 2026-12-29 by the planner from aoforge-claude#177 and the a5 brief.*
