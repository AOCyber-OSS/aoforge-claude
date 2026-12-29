# Machine resources

## What it does

Many Claude Code sessions on one Mac can start test suites and builds at the same time. Together they run the
machine out of memory and into swap. AOForge measures the machine, sets three limits from that reading, and holds
heavy commands back until a slot is free:

- **heavy slots**: how many heavy jobs (full test suites, builds) run at once, across every session;
- **light slots**: how many narrow test runs (one Go package, one or two Dart test files, one to five
  `node --test` files) run at once;
- **agents per session**: how many subagents one session may run at once.

The limits come from a capacity check. A Bash hook routes heavy commands through a small runner that waits for a
slot. A second hook refuses a subagent above the session's limit. Nothing here stops work because of its own error:
when the limiter cannot read its state, the command runs as written.

## Limits and how they are derived

`aof-tools resources check` reads memory, swap, memory pressure, load and Docker, and writes
`~/.claude/aoforge/state/resources/capacity.json` plus one line of history. The idea: take total memory, subtract
what the system and apps use and a safety reserve, and divide the rest by what one heavy job needs. The memory a job
needs is learned from the last 14 days of jobs (the 90th percentile of peak memory, once a label has 5 runs), with a
default of 4 GiB for a heavy job and 1.5 GiB for a light one.

```
GiB = 2^30; total = memory.total; avail = memory.available
held     = memory of the processes that hold a slot right now
job_mem  = {heavy: p90 peak of heavy jobs in 14 days (n >= 5) else 4 GiB, light: same, else 1.5 GiB}
baseline = max(0, total - avail - held)                    OS, apps, sessions, Docker VM
reserve  = max(reserve_fraction * total, reserve_min_gib)  defaults 0.15 and 4 GiB
budget   = total - baseline - reserve
heavy_raw = floor((budget - job_mem.light) / job_mem.heavy)
window   = the newest earlier reading 10 min to 3 h before this one (none: no swap rate)
swap_rate = swap written out since the window reading, in GiB per hour (without a swap-out counter, or after a
           reboot: the growth of used swap, never below 0)
swapping = swap_rate >= swap_growth_gib_per_hour                 default 1 GiB/h
warn_counts = memory pressure warn and (swapping or free memory < pressure_free_pct)   default 25 %
penalty  = 1 when warn_counts or swapping, else 0
heavy    = clamp(heavy_raw - penalty, 1, min(max_heavy_slots, max(1, floor(cpus / 2))))
           (memory pressure critical forces heavy to 1)
light    = heavy >= 3 ? 2 : 1
state    = busy (pressure critical or unknown, warn_counts, swapping, or load15 >= 1.5 x cpus),
           idle (load15 < 0.5 x cpus, swap_rate not above 0, nobody waiting, and nothing busy), else normal
agents   = busy 1, normal 2, idle max_agents_per_session (default 3)
```

macOS raises memory pressure `warn` when swap is nearly full, even with half the memory free and nothing being
swapped out. So a `warn` on its own costs nothing. It takes a heavy slot off and makes the machine busy only when swap
is being written out over the window, or free memory is under `pressure_free_pct`. When it does not count, the heavy
reason says so and why, for example `memory pressure warn ignored (swap not growing: 0.0 GiB/h over 62m; 43% free)`
or `memory pressure warn ignored (no reading 10 min to 3 h old; 43% free)`. When it counts, the reason reads
`-1 memory pressure warn with swap growing 2.1 GiB/h` or `-1 memory pressure warn with 18% free`.

A worked example, from a 32 GiB Mac with two jobs running and holding 6 GiB: budget 14.0 GiB (32.0 total - 13.2
baseline - 4.8 reserve), minus 1.5 for a light job leaves 12.5; 12.5 / 4.0 per heavy job = 3; memory pressure warn
with swap growing takes one off, so heavy is 2. With no jobs running, the same reading gives a budget of 8.0 GiB and
heavy 1.

The 12-29 reading, from the same Mac: memory pressure warn, 43 % free, swap 14.5 of 16 GiB used and nothing being
swapped out. The rule before objective 95 took a slot off for the bare warn and gave heavy 1. Now:

```
heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); cap 4
agents_per_session 2: state normal (2 waiting)
```

The settings live under `"resources"` in `~/.claude/aoforge/global-config.json`. The ones used here are
`max_heavy_slots` (4), `max_agents_per_session` (3), `reserve_fraction` (0.15), `reserve_min_gib` (4),
`default_job_mem_gib` (heavy 4, light 1.5), `admit_margin_gib` (1), `pressure_free_pct` (25),
`swap_growth_gib_per_hour` (1), `stuck_minutes` (15, see Stuck holders), `max_wait_minutes` (60) and
`stale_agent_minutes` (180).

Each limit is printed with a reason line that shows these numbers. Without a check, or with one over 24 hours old,
the limits are heavy 2, light 1, agents 1.

A job starts only when free memory covers what it needs: the 90th percentile of its label's peak memory (or its
kind's default) plus a 1 GiB margin. Jobs that started in the last minute have their share taken off first, so two
jobs cannot both count the same free memory.

## Commands

All of them are `node ~/.claude/aoforge/bin/aof-tools.cjs resources ...`:

| Command | What it does |
|---|---|
| `resources` | the limits, then who holds and who waits for each slot |
| `resources check [--full] [--json]` | measure now and write the limits (`--full` adds Docker disk use and worktree sizes) |
| `resources limits [--json]` | each limit with its arithmetic, the override, the last 24 hours and per-label job statistics |
| `resources limits --set heavy_slots=1 --reason <text> [--hours N]` | a machine-wide override that expires (default 4 hours); jobs already waiting apply it on their next poll |
| `resources limits --clear` | remove the override (waiting jobs apply that on their next poll too) |
| `resources slots [--json]` | who holds each slot and who waits, with your own session marked `(you)` and stuck holders marked `STUCK` |
| `resources schedule install`, `uninstall`, `status [--json]` | the hourly and daily check on macOS |
| `resources install-heavy [--apply \| --restore] [--force] [--json]` | what `~/.local/bin/heavy` is, and replace it with the AOForge shim (see The old script and the shim) |

`node ~/.claude/aoforge/bin/aof-slot.cjs --status` (also `heavy --status`) prints one `<kind> slot<N>: <owner line>`
per slot directory, heavy then light, like the old script's `--status`.

## The limiter

The Bash hook `limit-heavy.js` (run by `pre-bash.js`) finds the heavy program in a command and puts the runner in
front of it. The model sees, for example:

```
go test ./...
node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...
```

The rest of the command (`cd`, pipes, redirects) stays as it was, and the shell still runs it. The hook tells the
model which lane each job took, for example:

```
[aoforge] limiter: go test -> light lane. Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots
[aoforge] limiter: make daemon -> light lane (explicit heavy --light); go test -> heavy lane. Exit 75 = gave up waiting; see ...
```

- **What is heavy:** full test runs and builds, for example `go test`, `go build`, `go vet`, `npm test`, `pnpm test`,
  `yarn test`, `dart test`, `swift test`, `node --test`, `docker compose build` and `docker buildx build`.
  Long-running commands (`go run`, dev servers, `docker compose up` without `-d`) are never routed: they would hold a
  slot for hours.
- **Light or heavy:** a narrow run takes a light slot. Everything else takes a heavy slot. A narrow run is:
  - `go test` of one package with `-run`, even with `-race` or `-count`;
  - `go test` of one package without `-race` and with `-count` of at most 3;
  - one or two Dart test files;
  - `node --test` of one to five test files named one by one (a JavaScript or TypeScript file, no `*`, `?`,
    `[` or `{`).

  `-bench`, a `./...` pattern or more than one package is always heavy, and so is `node --test` with no file, a
  directory, a glob or more than five files.
- **`heavy --light`:** a command written with the old script's `--light` keeps the light lane, and the note says
  `(explicit heavy --light)`.
- **Prefixes:** labels skip `env`, `nice`, `nohup`, `timeout` and `stdbuf`, so `env X=1 go test ./pkg` is `go test`.
- **Heredocs:** a heavy command after a heredoc (`cat <<EOF ... EOF` then `go test ./...`) is routed. The heredoc's
  body is never changed. A command after a heredoc that is never closed is left alone, with the note
  `<label> after an unterminated heredoc; not routed`, since to the shell it is part of the body.
- **One count:** every live holder of a slot counts against the limit, whatever its slot number and whoever started
  it: a job from the plugin, from the shim or from the old script. With a limit of 1 and an old-script build in
  slot 2, a new job waits (`slots: 2/1 held by ...`). Claims are taken one at a time under a short lock in the state
  directory.
- **The queue:** waiting jobs are served first come, first served. `resources slots` shows the queue and why each
  job waits (no free slot, or not enough free memory).
- **The wait:** a foreground call waits up to its Bash timeout minus 20 seconds (100 seconds by default). A
  `run_in_background` call waits up to `resources.max_wait_minutes` (60).
- **Exit 75:** when the wait runs out, the runner exits 75 without running the job and prints who holds the slots.
  Run the command again with `run_in_background: true` or a longer timeout, or look at `resources slots`.
- **Fail open:** if the hook or the runner hits its own error, the command runs as written, with one stderr line.
- **Nested jobs:** a heavy command started inside a job that already holds a slot runs straight through.
- **The old script:** `~/.local/bin/heavy` keeps working and uses the same slot directories
  (`~/.cache/heavy-slots`, `~/.cache/heavy-light-slots`). The hook turns `heavy <cmd>` from a session into the
  runner. Callers of the old script itself (a terminal, a script, another tool) are not in the queue and count slots
  up to their own `HEAVY_SLOTS`, but their jobs now count against everyone else's limit. The shim puts them in the
  queue too: see The old script and the shim.
- **Stale checks:** when the capacity check is over 90 minutes old, a starting job starts one check in the
  background (at most once per 10 minutes on the machine) and runs on the limits it has.

## Waiting

A waiting job re-reads the limits, the override and the slot holders at the start of every poll (every 2 seconds).
A `resources limits --set`, a `--clear`, a finished capacity check or a new admission size reaches a job that is
already waiting, without a restart. The waiter prints:

```
[aoforge] waiting for a heavy slot: slots: 1/1 held by slot1 session bbbbbbbb go test 5m; 0 ahead; waited 0m00s
[aoforge] heavy slots now 2 (was 1; override by bbbbbbbb until 08:30: soak)
[aoforge] got heavy slot 2 after 0m02s
```

- The `waiting` line comes first, then again about once a minute, and again when the set of stuck holders changes.
- A `heavy slots now N (was M; ...)` line comes when the count changes, naming who set the override and why, or the
  capacity check's time.
- When the limits cannot be read, the waiter keeps the last ones and says so once:
  `could not re-read the limits (<message>); keeping heavy slots N`.
- When the wait runs out it exits 75 with `[aoforge] gave up ...`, naming the last poll's count and the holders.

## Stuck holders

A job that holds a slot and does nothing keeps everyone else waiting. AOForge marks such a holder as stuck and
shows the mark where people look. It never acts on the mark.

- **What stuck means:** the job's process tree gained at most 0.5 s of CPU, and wrote nothing to its output files,
  for `stuck_minutes` (default 15, under `"resources"` in `~/.claude/aoforge/global-config.json`).
  - One `ps` a minute, shared by every session through `~/.claude/aoforge/state/resources/progress.json`, gives the
    CPU of each tree.
  - The CPU window restarts when the tree gains more than 0.5 s, its CPU drops, or its set of processes changes.
  - On first sight, a tree whose processes have all run `stuck_minutes` with at most 1 s of CPU between them is
    judged from the start of its youngest process, so a build that stalled an hour ago reads stuck at once.
  - Output is the job's stdout and stderr when they are regular files (`lsof` on macOS, `/proc` on Linux, only for a
    tree whose CPU did not move). When no output can be seen, CPU alone decides.
- **Where it shows:**
  - In a waiting job's line:
    `slot1 old script bash -c 1h01m STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/flutter, pid 4242)`.
  - In the `resources slots` row: `STUCK no CPU 59m, no output 61m`. When `ps` fails there is one line,
    `stuck check unavailable: ...`.
  - In the gave-up message:
    `[aoforge] slot1 looks stuck: ask session bbbbbbbb ("B session") to stop pid 4242, or stop it yourself if it is yours; AOForge does not stop another session's job.`
  - In the owner's own job output, at most once per `stuck_minutes`:
    `[aoforge] fake-job --ms has used no CPU for 15m and written no output for 75m while holding heavy slot 1; 0 waiting. If it hangs, stop it: AOForge will not.`
- **Whose job it is:** a job started through the runner names its session in the slot's meta file. For any other
  holder (the old script, the shim's fallback), AOForge walks up the process tree to the first Claude process with a
  session file. When neither is found, the mark names no session, only the pid and worktree.
- **Isolation:** a mark names the session that owns the job, never the session looking at it, unless that session
  owns the job; then `resources slots` shows `(you)`. AOForge never stops, signals or reclaims a live holder of
  another session. Ask the owner to stop it, or ask Mark.

## The old script and the shim

`~/.local/bin/heavy` was a bash script with its own slot count (`HEAVY_SLOTS`). Its callers skipped the capacity
limit and the queue. The repo now ships a replacement, `plugins/aoforge/aoforge/bin/heavy`, a POSIX `sh` shim (marker
`# aoforge-heavy-shim v1`) with the old command line:

- `heavy <cmd>`, `heavy --light <cmd>`, `heavy --status` and `HEAVY_WAIT=<seconds>` go through
  `node ~/.claude/aoforge/bin/aof-slot.cjs`, so the job waits in the same queue, under the same limits, as every
  session's jobs. Exit 75 still means it gave up waiting.
- Without node or the runner file, it falls back to the old script's own rules on the same slot directories
  (`HEAVY_SLOTS`, `HEAVY_LIGHT_SLOTS`, the same owner line, dead owners reclaimed, 15-second rounds).

`resources install-heavy` installs it:

- With no flag it is a dry run. It says what the file is (not there yet, the old script with its own count, an older
  or current shim, something else, or a symlink) and what `--apply` would do. On macOS it also says whether the
  capacity schedule is installed.
- `--apply` copies the old file to `~/.claude/aoforge/backups/heavy/heavy-YYYYMMDD-HHMMSS` (UTC, mode kept) first.
  Then it writes the shim beside the target and renames it into place. It prints
  `installed the AOForge shim (v1) at ~/.local/bin/heavy; the old file is at ~/.claude/aoforge/backups/heavy/...`.
- `--restore` puts the newest backup back.
- `--force` (with `--apply`) replaces content that is neither the old script nor the shim, after backing it up.
  Without it such a file is refused.
- A symlink is always refused: replace it by hand.

Installing it is a user step: nothing in AOForge runs `--apply` for you. Doctor check 41 names the command when the
old script is still there.

## Agents per session

The hook `gate-agents.js` counts the subagents a session runs (fed by `track-agents.js` on SubagentStart,
SubagentStop, the Agent tool's result and Stop). When a session already runs its limit, the next Agent call is
refused with the count, the limit and the reason. Wait for one to finish (you are notified when it does), or do the
work in the session itself. The limit covers the Agent tool only. On an idle machine the fourth call reads:

```
AOForge agent limit: this session already runs 3 subagent(s); the limit is 3 (capacity check at 14:54: idle, agents_per_session 3: state idle (pressure normal, load15 1.5 < 0.5 x 10 cpus, swap not growing, nobody waiting)). Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

Only the session's own subagents count; another session's never do. A subagent's own Agent call is not limited.
An override set by another session applies to everyone, and the refusal names who set it
(`override by <session> until HH:MM: <reason>`).

## Escapes

- `AOFORGE_LIMIT=off` at the start of a command leaves that one command unrouted.
- `"resources": {"enabled": false}` in `~/.claude/aoforge/global-config.json` turns off both the rewrite and the
  agent limit.
- `resources limits --set ... --reason <text>` overrides a limit for a few hours, for everyone on the machine.
- `AOFORGE_SKIP_AGENT_GATE=1` in the environment turns off the agent limit only.

## Permissions

Claude Code checks permission rules against the rewritten command. A routed `go test ./...` is now a `node` command,
so:

- in `auto`, `bypassPermissions` or `dontAsk` mode, or with an allow rule for `Bash(node:*)`, nothing changes;
- otherwise every routed heavy command asks for permission;
- an ask or deny rule written for `go test` no longer matches the routed form.

Do not add a rule for the runner alone: the runner runs whatever follows `--`, so such a rule would allow any command
written through it. Allow node commands, accept the prompts, or set `resources.enabled` to false. Doctor check 41
reports a setup in which routed commands would ask.

## Schedule

On macOS, install the check once:

```
node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install
```

It writes two LaunchAgents to `~/Library/LaunchAgents/`: `ai.aocyber.aoforge-resources-hourly` runs `resources
check` every hour, and `ai.aocyber.aoforge-resources-daily` runs `resources check --full` at 03:45, after the 03:30
worktree sweep. Both use the absolute path of the node that installed them, run at low priority, and log to
`~/.claude/aoforge/state/resources/logs/schedule.log`. Run `install` again after node moves (for example a Homebrew
upgrade); `resources schedule status` and doctor check 40 tell you when. `uninstall` removes both.

On Linux there is no schedule: the runner's background check keeps the limits fresh.

## Troubleshooting

`node ~/.claude/aoforge/bin/aof-tools.cjs doctor --global` runs two checks for this:

- **40 resource-capacity:** no check yet, or a check over a day old (run `resources check`); on macOS, a schedule
  that is not installed, not loaded or uses an old node path (run `resources schedule install`).
- **41 heavy-limiter:**
  - `~/.local/bin/heavy` is the old script, at any count. Its callers skip the capacity limit and the queue. The
    check names `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply`; it never replaces the
    file itself.
  - When the shim is installed, the check's ok line says `heavy shim v1 installed`.
  - Content that is neither gets one line that sends you to the `resources install-heavy` dry run.
  - Slot directories held by a process that has exited: `doctor --fix --global` removes them.
  - A permission setup in which routed commands would ask.

A command that keeps exiting 75 means the machine is full: look at `resources slots`, wait, or run it in the
background.

A `STUCK` line names the job's owner. When the owner is another session, ask that session to stop the pid, or ask
Mark; AOForge does not stop it. When it is your own job (`(you)` in `resources slots`), stop it yourself if it hangs.
A mark with no session means AOForge could not tell whose it is: look at the pid and worktree.

On macOS, the `resources install-heavy` dry run also says `schedule: not installed (... resources schedule install)`
when the capacity check has no schedule, so the limits go stale between jobs.
