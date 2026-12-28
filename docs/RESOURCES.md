# Machine resources

## What it does

Many Claude Code sessions on one Mac can start test suites and builds at the same time. Together they run the
machine out of memory and into swap. AOForge measures the machine, sets three limits from that reading, and holds
heavy commands back until a slot is free:

- **heavy slots**: how many heavy jobs (full test suites, builds) run at once, across every session;
- **light slots**: how many narrow test runs (one Go package, one or two Dart test files) run at once;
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
penalty  = 1 when memory pressure is warn, or swap grew by 1 GiB or more since the last reading
heavy    = clamp(heavy_raw - penalty, 1, min(max_heavy_slots, max(1, floor(cpus / 2))))
           (memory pressure critical forces heavy to 1)
light    = heavy >= 3 ? 2 : 1
state    = busy (pressure not normal, swap growing, or load15 >= 1.5 x cpus),
           idle (pressure normal, load15 < 0.5 x cpus, swap not growing, nobody waiting), else normal
agents   = busy 1, normal 2, idle max_agents_per_session (default 3)
```

A worked example, from a 32 GiB Mac with two jobs running and holding 6 GiB: budget 14.0 GiB (32.0 total - 13.2
baseline - 4.8 reserve), minus 1.5 for a light job leaves 12.5; 12.5 / 4.0 per heavy job = 3; memory pressure warn
takes one off, so heavy is 2. With no jobs running, the same reading gives a budget of 8.0 GiB and heavy 1.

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
| `resources limits --set heavy_slots=1 --reason <text> [--hours N]` | a machine-wide override that expires (default 4 hours) |
| `resources limits --clear` | remove the override |
| `resources slots [--json]` | who holds each slot and who waits, with your own session marked `(you)` |
| `resources schedule install`, `uninstall`, `status [--json]` | the hourly and daily check on macOS |

## The limiter

The Bash hook `limit-heavy.js` (run by `pre-bash.js`) finds the heavy program in a command and puts the runner in
front of it. The model sees, for example:

```
go test ./...
node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...
```

The rest of the command (`cd`, pipes, redirects) stays as it was, and the shell still runs it.

- **What is heavy:** full test runs and builds, for example `go test`, `go build`, `go vet`, `npm test`, `pnpm test`,
  `yarn test`, `dart test`, `swift test`, `docker compose build` and `docker buildx build`. Long-running commands
  (`go run`, dev servers, `docker compose up` without `-d`) are never routed: they would hold a slot for hours.
- **Light or heavy:** a narrow run (one Go package without `-race`, or one or two Dart test files) takes a light slot.
  Everything else takes a heavy slot.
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
  runner. Callers of the old script are not in the queue, and they count slots up to their own `HEAVY_SLOTS`.
- **Stale checks:** when the capacity check is over 90 minutes old, a starting job starts one check in the
  background (at most once per 10 minutes on the machine) and runs on the limits it has.

## Agents per session

The hook `gate-agents.js` counts the subagents a session runs (fed by `track-agents.js` on SubagentStart,
SubagentStop, the Agent tool's result and Stop). When a session already runs its limit, the next Agent call is
refused with the count, the limit and the reason. Wait for one to finish (you are notified when it does), or do the
work in the session itself. The limit covers the Agent tool only.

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
- **41 heavy-limiter:** the old `~/.local/bin/heavy` allows more heavy slots than the limit; slot directories held by
  a process that has exited (`doctor --fix --global` removes them); a permission setup in which routed commands
  would ask.

A command that keeps exiting 75 means the machine is full: look at `resources slots`, wait, or run it in the
background.
