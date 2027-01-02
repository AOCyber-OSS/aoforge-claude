# Machine resources

## What it does

Many Claude Code sessions on one Mac can start test suites and builds at the same time. Together they run the
machine out of memory and into swap. AOForge measures the machine, sets three limits from that reading, and holds
heavy commands back until a slot is free:

- **heavy slots**: how many heavy jobs (full test suites, builds) run at once, across every session;
- **light slots**: how many narrow test runs (one Go package, one or two Dart test files, one to five
  `node --test` files) run at once;
- **agents**: how many subagents run at once on the whole machine, shared by every session, with at least one for
  each session.

The limits come from a capacity check. A Bash hook routes heavy commands through a small runner that waits for a
slot. A second hook refuses a subagent when the machine already runs its limit. Nothing here stops work because of
its own error: when the limiter cannot read its state, the command runs as written.

## Limits and how they are derived

`aof-tools resources check` reads memory, swap, memory pressure, load and Docker, and writes
`~/.claude/aoforge/state/resources/capacity.json` plus one line of history. The idea: take total memory, subtract
what the system and apps use and a safety reserve, and divide the rest by what one job needs. The memory a job needs
is learned from the last 14 days of jobs (the 90th percentile of peak memory, once a label has 5 runs), with a
default of 4 GiB for a heavy job and 1.5 GiB for a light one. Every limit comes from that reading; none is a fixed
number.

```
GiB = 2^30; total, avail, cpus from the reading
held      = RSS of the slot holders' process trees + their fresh container samples (each container once)
job_mem   = {heavy, light}: p90 peak size (tree + containers) of the lane each job asked for, 14 days (n >= 5),
            else default_job_mem_gib (4, 1.5)
baseline  = max(0, total - avail - held);  reserve = max(reserve_fraction * total, reserve_min_gib)
budget    = total - baseline - reserve
penalty   = 1 when the memory rule below counts (warn with swap growing or free memory low, or swapping), else 0
heavy_mem = floor((budget - job_mem.light) / job_mem.heavy)
heavy     = clamp(heavy_mem - penalty, 1, cpus); min(heavy, max_heavy_slots) when that is set; critical pressure: 1
left      = budget - penalty * job_mem.heavy - heavy * job_mem.heavy
light     = clamp(floor(left / job_mem.light), 1, max(1, cpus - heavy)); critical pressure: 1
light_to_heavy = labels whose light-asked runs have p90 (n >= 5) over the light budget
            max(job_mem.light, default_job_mem_gib.light); such a light request runs in the heavy lane
heavy job admitted, on every poll:
  memory    free memory - recent admissions >= the job's admit size, and pressure not critical
  slots     a free heavy slot, no earlier waiter for it in the priority order (high first, then normal)
  priority  a normal waiter yields while a high one waits (high: AOFORGE_HEAVY_PRIORITY=high or a priority path;
            a normal one waiting priority_starve_minutes (30) is high from then on)
  job signals, read only while another heavy job runs (none running: the next one starts, the floor):
    memory pressure  not critical
    swap             written out < swap_growth_gib_per_hour (1), or no growth in the last 5 min (3.7.1)
    swap_free        fails only when free swap < swap_free_floor_gib (3) AND swap is written out at the swap rule
    swap_used        swap used <= swap_used_ceiling_gib (10), or no growth in the last 5 min (3.7.1)
    mem_free         free memory (vm_stat free + inactive + speculative over the total) >= mem_free_floor_pct (20)
    load             load1 < cpus
  freshness: the check's reading at most 120 s old, else the shared pulse at most 120 s old, else one pulse
early warning: load1 > 2 x cpus, or swap written out >= swap_growth_gib_per_hour, or pressure critical, for 180 s
signals   : every one must be clear to admit a session's second or later subagent (backpressure)
  heavy queue      live heavy waiters <= heavy slots in force             (a backlog is more waiters than slots)
  memory pressure  not critical                                           (warn and normal are clear)
  swap             written out < swap_growth_gib_per_hour (1) over a 10 min to 3 h window
  load             load1 < cpus
  light queue      reported, not a signal;  a signal that cannot be read is clear and named unknown
room      = 1 when every signal is clear at the reading, else 0
agents_total = running agents and reservations at the reading + room;  an override agents_total caps it (min)
agents_per_session = max(1, floor(agents_total / live sessions))        this session's share (compatibility)
gate, first match:
  the session runs 0                         -> allow (every session keeps at least 1)
  own >= per-session ceiling                 -> deny  (override agents_per_session, else max_agents_per_session)
  machine >= override agents_total           -> deny  (the machine ceiling)
  recent admissions >= cores                 -> deny  (the burst cap: reservations and starts at most 120 s old)
  a signal fails                             -> deny, naming the signal and its numbers
  otherwise                                  -> allow, one reservation
state     : busy / normal / idle, a label only
```

How each line reads:

- **Heavy** is what the memory allows, bounded by the CPU count: a heavy job keeps at least one core busy, so more
  heavy jobs than cores only queue inside the machine. There is no other cap. `max_heavy_slots` is an opt-in
  ceiling, unset by default; a value that is not a whole number of at least 1 is ignored, and the reason says so.
- **Light** comes after heavy, from the budget the heavy slots leave, bounded by the cores the heavy jobs leave.
- **Heavy admission** (objective 100) follows the machine live, not the hourly number. A heavy job that has memory
  and a slot still waits while another heavy job runs and a job signal fails: memory pressure critical, swap being
  written out, or load1 at or above the cores. Free swap under `swap_free_floor_gib` fails only while swap is also
  being written out, so on its own it holds nothing back; it adds the number to the reason. Two more holds (Mark
  12-30): swap used over `swap_used_ceiling_gib` (10 GiB), and free memory under `mem_free_floor_pct` (20%), free
  memory being vm_stat's free, inactive and speculative pages over the total (MemAvailable on Linux); each reason
  names its number, `machine busy: swap used 10.4 GiB > 10` or `free memory 14% < 20%`, and 0 turns it off. With
  no heavy job running, the next one always starts. That check is repeated under the claim lock, so two jobs cannot both start as
  "the first". The heavy queue is not a signal for heavy jobs: a waiter would count against itself.
- **Memory pressure.** When the memory rule counts, one heavy job's memory is held back: heavy loses a slot, and
  light is counted from what is left after that held-back memory.
- **Agents** are admitted by backpressure, not by memory. A session's second or later subagent starts only while the
  machine keeps up: no heavy backlog, memory pressure not critical, swap not being written out, load under the cores.
  `agents_total` records what the reading said: the agents running then, plus 1 when every signal was clear, else
  plus 0. The per-agent memory samples and `default_agent_mem_gib` are information only; no limit uses them.
- **The share** (`agents_per_session`) is `agents_total` split across the live sessions, at least 1. It is shown for
  information and for older readers; the gate does not use it.
- **State** (busy, normal, idle) is a label for people. No limit depends on it.

macOS raises memory pressure `warn` when swap is nearly full, even with half the memory free and nothing being
swapped out. So a `warn` on its own costs nothing. It takes a heavy slot off and makes the machine busy only when swap
is being written out over the window (the newest earlier reading 10 min to 3 h before this one), or free memory is
under `pressure_free_pct`. When it does not count, the heavy reason says so and why, for example `memory pressure warn
ignored (swap not growing: 0.0 GiB/h over 62m; 43% free)` or `memory pressure warn ignored (no reading 10 min to 3 h
old; 43% free)`. When it counts, the reason reads `-1 memory pressure warn with swap growing 2.1 GiB/h` or `-1 memory
pressure warn with 18% free`.

Two worked examples, as `resources check` prints them. The 12-28 reading, from a 32 GiB, 10-core Mac with two jobs
running and holding 6 GiB and swap being written out at 2 GiB an hour:

```
heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus
light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)
agents_total 0: 0 running + 0 more (held back: swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); signals: heavy queue 0 waiting for 2 slot(s) (2 held); memory pressure warn (not critical); swap written out at 2.0 GiB/h over 60m (limit 1 GiB/h); load1 5.75 under 10 cpus; light queue 0 waiting (not a signal))
agents_per_session 1: share of 0 across 1 session(s) (at least 1)
state busy: memory pressure warn with swap growing 2.0 GiB/h (a label; no limit depends on it)
```

Swap is being written out, so new agents are held back: each session keeps only its one until the swap rate falls
under 1 GiB an hour. The 12-29 reading, from the same Mac: memory pressure warn, 43 % free, swap 14.5 of 16 GiB used
and nothing being swapped out, with the job sizes measured over 14 days:

```
heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); at most 10 cpus
light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)
agents_total 1: 0 running + 1 more (every signal clear: heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); swap rate unknown (no reading 10 min to 3 h old); load1 3.18 under 10 cpus; light queue 0 waiting (not a signal))
agents_per_session 1: share of 1 across 1 session(s) (at least 1)
state normal: 2 waiting (a label; no limit depends on it)
```

Every signal is clear, so the next subagent is admitted. The gate reads the signals again at each Agent call, so
agents start one at a time while the machine keeps up.

The settings live under `"resources"` in `~/.claude/aoforge/global-config.json`. The ones used here are
`max_heavy_slots` and `max_agents_per_session` (both unset: opt-in ceilings), `default_agent_mem_gib` (1,
information only: the `agent memory` line shows it until there are 5 samples),
`reserve_fraction` (0.15), `reserve_min_gib` (4), `default_job_mem_gib` (heavy 4, light 1.5), `admit_margin_gib` (1),
`pressure_free_pct` (25), `swap_growth_gib_per_hour` (1), `swap_free_floor_gib` (3; 0 turns the free-swap signal
off; a machine with no swap configured ignores it), `stuck_minutes` (15, see Stuck holders),
`max_wait_minutes` (60), `stale_agent_minutes` (180), `swap_used_ceiling_gib` (10) and `mem_free_floor_pct` (20)
(heavy admission holds), `priority_paths` ([]) and `priority_starve_minutes` (30) (see Priority), and for Hung helper processes `autoheal` (`own`, or `off`),
`hung_age_minutes` (60), `hung_shell_age_hours` (24) and `hung_same_shape_min` (10).

Each limit is printed with a reason line that shows these numbers. Without a check, or with one over 24 hours old,
the runner, the agent gate and `resources limits` take the light reading on the spot (about 0.3 s) and write it as the
capacity check. A check 90 minutes to 24 hours old is used as it is, and one background check refreshes it. Fixed
limits (heavy 2, light 1 and 1 agent per session) apply only when that reading fails or is turned off; they carry no
`agents_total`, so the agent gate then admits 1 per session. Each says so and why: the runner `fixed fallback
(off)`, the gate `no capacity check and no reading (off): 1 per session`, `resources limits` `no capacity check and
no reading (off); fixed fallback heavy 2, light 1, 1 agent per session`.

A job starts only when free memory covers what it needs: the 90th percentile of its label's peak memory (or its
kind's default) plus a 1 GiB margin. Jobs that started in the last minute have their share taken off first, so two
jobs cannot both count the same free memory.

### Other readers of capacity.json

`capacity.json` keeps schema 1; fields are only added. Two meanings changed in objective 96. `agents_per_session`
changes from an enforced per-session limit to an informational share (`max(1, floor(agents_total / live
sessions))`). `heavy_slots` is no longer capped at 4: it can reach the CPU count. A reader that enforces limits (the
AOCore Node draft N2 among them) must count agents across every session, using the share only to display or to
split, and must not assume `heavy_slots <= 4`. A record without `agents_total` (3.4.0, or the fixed fallback) keeps
the old per-session meaning.

Objective 98 changed `agents_total` once more: it is now `running + room` at the reading, where `room` is 1 when every
backpressure signal was clear and 0 otherwise, and an override `agents_total` caps it. So `agents_total - running` is
1 or 0. It is not a count of agents the machine has room for, and a session that runs none may still start its first.
`inputs.backpressure` carries the signals behind it (`clear`, `room`, `failed`, `signals`, `light`, `text`,
`failed_text`). The record is written hourly, while the signals change by the minute: a reader that enforces should
apply the signals live, as `gate-agents.js` does, or read `backpressure_now` from `aof-tools resources limits --json`,
and never admit against the hourly number. `agent_bytes`, `inputs.agent_cost`, `inputs.jobs` and
`inputs.free_for_agents` are still written, as information only.

Objective 100 adds `limits.light_to_heavy` (`{<label>: {p90_rss, n, budget_bytes}}`, written only when a label
moves) and `inputs.light_budget` (`{bytes, job_mem_light, default_bytes}`). A job record in the `jobs` history gains
`requested_kind` (the lane it asked for), `promoted` (true when it ran heavy because of `light_to_heavy`) and
`containers_peak_bytes` (null when its containers were never sampled). The job's size is `peak_rss_bytes +
containers_peak_bytes`, and `job_mem` counts each job in the lane it asked for. The record stays schema 1.

## Hung helper processes

Helpers a session leaves behind pile up: git's file-watcher daemons, wait loops that will never end, shell loops whose
agent finished. The capacity check (hourly, and after a lazy refresh) takes one `ps -axww` and flags, per Claude
session (the first process up the ppid chain with a `~/.claude/sessions/<pid>.json`):

| Rule | What is flagged |
|---|---|
| `fsmonitor` | `git ... fsmonitor--daemon run` over `hung_age_minutes` (60); Claude Code's `/bin/sh -c exec 3<&0; ...` wrapper goes with it |
| `self_wait` | a shell over 60 min whose `pgrep -f <pattern>` matches nothing outside its own chain: `waits on itself: pgrep -f matches its own command` |
| `dead_wait` | a `while`/`until` loop over 60 min polling a Claude task output file (`.../tasks/<id>.output`) or a scratchpad file unchanged for 60 min: `waits for output from a job that already ended` |
| `shell` | a shell over `hung_shell_age_hours` (24) with a `sleep` child or a flat subtree, and no agent of its session that started before it |
| `repeat` | more than `hung_same_shape_min` (10) idle processes of one shape in one session's tree (reported, never healed) |
| orphans | those shapes, and the Dart/Flutter tools, with no live session up the chain and a chain root that is Claude Code's (the wrapper, a shell-snapshot shell) or the Dart/Flutter tool itself under pid 1 |

A shell that runs a slot job (the runner, the shim or the old script) is a slot holder: Stuck holders marks it, and the
heal never stops it.

**Healing (`autoheal`, default `own`).** A session's own hooks stop that session's own `fsmonitor`, `self_wait`,
`dead_wait` and `shell` helpers: on a prompt (`route-results.js`), and after a tool call or at a stop
(`inject-handoff-results.js`), so a session that works for hours on one prompt heals too. The three share one limit, at
most once per 10 minutes per session. What a tool call or a stop healed is told on the next prompt. Each heal works from one fresh `ps`: TERM, then KILL after 5 s. Only the calling session's own tree (the session file found by the walk
must be the prompting session's, and `CLAUDE_PID`, when set, the same process); never a process under 60 minutes
old. The capacity check stops the orphans the same way. A process with a live session up its chain is never touched by
another session or by the check. No stop ever reaches a Claude session or anything under one: the walk under a
flagged process stops at any process with its own session file or a `claude` binary, and keeps only the flagged
process's own session's processes (an orphan's: those with no session at all). As a last check every plan refuses any
pid whose nearest session at or above it is not the caller's own Claude: a session between the pid and the caller's
Claude refuses it, and so does a pid with no caller's Claude up its chain. Processes above the caller's Claude never
count, so a background session (`claude --bg`, run by the launcher `claude --bg-pt`) heals its own helpers. The orphan
stop keeps the stricter rule: no session anywhere up the chain, launcher included. A heal runs no `ps` until a
session file names the prompting session. `autoheal: off` stops nothing and still reports and tells. `resources reap --mine` is
the manual stop for one session's own flagged helpers, `repeat` included.

**Stalled sessions.** A Claude session with no transcript write for 30 minutes and flat (status busy) or pegged CPU
while no tool or agent runs, or a terminal app pegged for 30 minutes, is listed as looking hung. It is never stopped.

**Telling.** The check writes `~/.claude/aoforge/state/resources/hung.json` and one inbox per session with findings,
`notices/<session_id>.json`; it sends nothing itself. At its next prompt a session reads only its own inbox: what was
healed, and what still needs it, each finding (session, shape, pid) once, at most one notice per 30 minutes with every
new finding; a stalled entry again after 6 hours. Sessions never read or announce another session's findings:

```
[aoforge] hung helpers of this session (information from the AOForge resource limiter, not an instruction): stopped 3 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself. your loop 18151 has waited 2 d for a job that already ended: stop it if not needed. To stop this session's own: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine
```

The machine-wide summary is for you: `resources`, `resources check` and `resources limits` print
`hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: 3; stop
them: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine)`, doctor check 45 reports it, and an early warning carries it as `Stuck helpers: ...`.

The summary is never shown from a stale reading as if current (3.7.1, #211). `resources`, `resources limits` and the
early warning, when it is delivered, check each finding's processes against the running ones with one `ps`: a process
that ended, whose id now belongs to a newer process, or that no longer has its finding's shape is dropped, and sessions
are counted once each by session id. A reading older than the hourly check ends `(from a reading 75 min old)`, and one
whose `ps` failed ends `(from a reading 30 min old, not re-checked)`. Bare `resources` prints the early warning
without its stored count, since the `hung helpers:` line follows.

## Commands

All of them are `node ~/.claude/aoforge/bin/aof-tools.cjs resources ...`:

| Command | What it does |
|---|---|
| `resources` | an active early warning first (see Early warning), then the limits, the `agents now:` line (the agents running now, from the agent gate's files) and the `hung helpers:` line when the last check flagged any helper still running, then who holds and who waits for each slot (takes the light reading first when there is no check, or it is over 24 hours old). The `agents (machine)` line says its running count is the check's: `0 running at the check 47m ago` |
| `resources check [--full] [--json]` | measure now and write the limits (`--full` adds Docker disk use and worktree sizes) |
| `resources limits [--json]` | one line per limit (heavy, light, agents for the machine, agents per session) and the state, each with its arithmetic; the agents running now, the recent admissions against the burst cap, whether a new agent is admitted now with each signal (`new agents now: ...`; `backpressure_now` in `--json`), the agent memory (information only), the override, then `heavy jobs now: ...` (whether a heavy job would start now, by the job signals), `light to heavy: ...` and `early warning: ...` (`heavy_jobs_now`, `light_to_heavy`, `light_budget` and `early_warning` in `--json`), the last 24 hours, per-label job statistics and the 14-day agent samples. Takes the light reading first when there is no check, or it is over 24 hours old, and says so on the first line |
| `resources limits --set heavy_slots=1 --reason <text> [--hours N]` | a machine-wide override that expires (default 4 hours); the keys are `heavy_slots`, `light_slots`, `agents_total` and `agents_per_session`; jobs already waiting apply it on their next poll |
| `resources limits --clear` | remove the override (waiting jobs apply that on their next poll too) |
| `resources slots [--json]` | who holds each slot and who waits (heavy waiters in priority order, a high one marked `high (env)`, `high (path)` or `high (waited 30 min)`), with your own session marked `(you)`, stuck holders marked `STUCK`, a holder's containers (`+2 containers 3.0 GiB`) and a job moved from light (`(light -> heavy: ...)`) |
| `resources schedule install`, `uninstall`, `status [--json]` | the hourly and daily check on macOS |
| `resources reap --mine [--dry-run] [--json]` | stop this session's own flagged helpers (see Hung helper processes) from one fresh `ps`: TERM, then KILL after 5 s; `--dry-run` lists them; without `--mine` it refuses, and it refuses when it cannot tell which Claude session runs it |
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
  `(explicit heavy --light)`, unless the check moved its label (see Large light jobs).
- **Moved from light:** a light job whose label the check lists in `light_to_heavy` keeps `--kind light` in the
  command; the runner moves it, and the note says why:
  `[aoforge] limiter: go test -> heavy lane (moved from light: measures 2.3 GiB, over the 2.1 GiB light budget). Exit 75 = gave up waiting; see ...`
- **Early warning:** when the hook routes or notes a job, an active early warning the session has not had yet follows
  the note after a blank line (see Early warning).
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

A heavy job that has a slot but finds the machine busy while another heavy job runs prints the failing signal, its
numbers and the reading it used:

```
[aoforge] waiting for a heavy slot: machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s
[aoforge] gave up after 0m04s waiting for a heavy slot (machine busy: load1 30.00 at or above 10 cpus (reading at 20:07, 14 s old); 1 heavy running). Re-run with run_in_background: true or a longer timeout; see: node ~/.claude/aoforge/bin/aof-tools.cjs resources slots
```

A stuck holder is not counted as running (`1 heavy running, 1 stuck not counted`). A light job moved to heavy says so:
`waiting for a heavy slot (moved from light: go test measures 2.3 GiB, over the 2.1 GiB light budget): ...`.

- The `waiting` line comes first, then again about once a minute, and again when the set of stuck holders changes.
- A `heavy slots now N (was M; ...)` line comes when the count changes, naming who set the override and why, or the
  capacity check's time.
- When the limits cannot be read, the waiter keeps the last ones and says so once:
  `could not re-read the limits (<message>); keeping heavy slots N`.
- When the wait runs out it exits 75 with `[aoforge] gave up ...`, naming the last poll's count and the holders.
- A change of what holds the job back (memory, slots, machine busy) prints at once.
- The signals come from the check's reading when it is at most 120 s old, else from the pulse every waiter and
  heartbeat on the machine shares (`~/.claude/aoforge/state/resources/pulse.json`, at most 120 s old), else one new
  pulse (`sysctl` and `vm_stat`, 1 s each) by whichever reader wins the pulse lock: at most one pulse per 120 s on
  the machine.

## Priority

A heavy job is **high** priority when its own environment has `AOFORGE_HEAVY_PRIORITY=high`, or its own working
directory is (under) one of `priority_paths` (absolute or `~/` paths, under `"resources"` in
`~/.claude/aoforge/global-config.json`; none by default). Every other heavy job, and every light job, is normal. The
class comes from the job's own process, so one session's setting never raises another session's job.

- High waiters take the next heavy slot ahead of normal ones, first come first served within each class.
- A normal waiter yields while any high waiter waits, and the claim checks that again under the claim lock.
- A normal waiter that has waited `priority_starve_minutes` (30) counts as high from that moment: it goes after the
  high waiters that were already waiting and before any that queue later.
- Nothing is preempted, paused or stopped, and the slot counts do not change.

```
AOFORGE_HEAVY_PRIORITY=high go test ./...
```

`resources slots` ends a high waiter's row with `high (env)`, `high (path)` or `high (waited 30 min)`, lists heavy
waiters in the order they are admitted, and a normal waiter says `priority: 1 high-priority job waiting`.

## Large light jobs

The capacity check measures each label's light-asked runs against the light budget, the larger of `job_mem.light`
and `default_job_mem_gib.light` (1.5 GiB). A label whose p90 (5 runs or more) is over it is listed in
`limits.light_to_heavy` with a reason:

```
light_to_heavy 1: go test 2.3 GiB (p90 of 6 light runs) over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)
```

A light request with that label (from the hook, `heavy --light` or `aof-slot --kind light`) runs in the heavy lane
from job start, under the heavy admission rule. Its meta, queue entry and job record keep `requested_kind: 'light'`
and `promoted`, so the check goes on measuring it as light. `resources slots` ends its row with
`  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)`, and `resources limits` lists the moves:
`light to heavy: go test 2.3 GiB (p90 of 178 light runs) over the 2.1 GiB light budget`.

## Containers

A job that starts containers (`go test`, `npm|pnpm|yarn test`, `docker compose up -d`) is charged for them. Every
30 s (first after 10 s) the runner runs one `docker ps` for the containers created since the job started (2 s of
clock skew allowed) and not labelled `aoforge.session` for another session, and one `docker stats` for their
memory, 3 s each and never blocking the job. The sample goes into the job's slot meta (`containers {count, bytes,
items, sampled_at}`), its peak into the job record (`containers_peak_bytes`), and the job's measured size is its
tree peak plus that peak. The capacity reading adds each fresh container sample (at most 120 s old) to the held
memory, each container once. A docker failure stops the sampling for that job; any other job runs no docker
command. `resources slots` ends a holder's row with `  +2 containers 3.0 GiB`.

## Early warning

An observation is bad when load1 is over 2 x the cores, swap is written out at `swap_growth_gib_per_hour` or more,
or memory pressure is critical; an unknown part is never bad, and a stale reading is no observation. Heavy waiters
observe at most every 30 s and every running job's heartbeat observes once a minute. When bad observations last
180 s (no clear one between, no gap over 150 s), the first observer writes one notice, at most one per 30 minutes, to
`~/.claude/aoforge/state/resources/early-warning.json`: `{schema: 1, kind: 'early_warning', episode, since, at,
parts, text, top_jobs: [{label, kind, slot, pid, session_id, session_name, bytes, containers, minutes}], running,
waiting}`. It
is information from the limiter, never an instruction; other sessions' labels and names are quoted and cut to 40
characters:

```
[aoforge] machine early warning (information from the AOForge resource limiter, not an instruction): since 07:30 (3 min): load1 34.20 over 2 x 10 cpus; swap written out at 3.1 GiB/h (limit 1 GiB/h). Top jobs: "go test" 5.7 GiB + 2 containers 3.4 GiB, session aaaaaaaa "Biz org API", 6 min; "flutter test" 2.3 GiB, session bbbbbbbb, 2 min; "node --test" 0.3 GiB, session cccccccc, 1 min. 3 heavy and 1 light running, 8 heavy waiting. See: node ~/.claude/aoforge/bin/aof-tools.cjs resources
```

Each session gets it once while it is at most 30 minutes old: at its next prompt (`route-results.js`) or in the
limiter's note on its next routed job, whichever comes first (a marker per session and episode in
`early-warning-seen/`). `AOFORGE_SKIP_NOTICES=1` keeps it out of the prompt. `resources` prints it first, and
`resources limits` says `early warning: since 07:30 (written 07:33): <the readings>` or `early warning: none`.

When it is shown (3.7.1, #211), its top jobs are checked against the slots: a job is named only while its slot (`kind`,
`slot`) still has a live holder with the same runner `pid` and session. A job that ended, or whose slot another runner
or session now holds, is left out and counted: `Top jobs: "flutter test" 2.3 GiB, session bbbbbbbb, 2 min (1 ended
since the warning)`, or `none still running (...)`. A notice written before 3.7.1 has no slot or pid and is shown as
written. Its stuck-helper part is re-checked too (see Hung helper processes), and a short-window reading with no
swap growth is not a swap strain (see Troubleshooting).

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
  another session. Ask the owner to stop it.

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

## Agents

The hook `gate-agents.js` admits subagents by backpressure: a session's second or later subagent starts only while
the machine keeps up. It counts the subagents running on the whole machine from every live session's registry under
`~/.claude/aoforge/state/resources/agents/` (fed by `track-agents.js` on SubagentStart, SubagentStop, the Agent tool's
result and Stop). A session whose Claude process has exited counts nothing, and its file is never written by another
session. Every session keeps at least one: a session that runs none is always allowed its first. The limit covers
the Agent tool only, and a subagent's own Agent call is not limited.

The signals, each read at the Agent call:

- **Heavy queue:** the live heavy waiters may not outnumber the heavy slots in force. More waiters than slots is a
  backlog, and a new agent would only add to it.
- **Memory pressure:** not critical. `warn` and `normal` are clear.
- **Swap:** written out at less than `swap_growth_gib_per_hour` (1 GiB an hour) over a window 10 minutes to 3 hours
  long, the same rule the heavy slots use.
- **Load:** the 1-minute load average under the core count.

The light queue is shown but is not a signal. A signal that cannot be read (no earlier reading for the swap window,
say) counts as clear and is named unknown.

The queue and the slot holders are read from their files on every call. Memory, swap and load come from the capacity
check's reading when it is at most 120 seconds old; otherwise the gate takes a pulse on the spot: `sysctl` and
`vm_stat` only (on Linux the `/proc` files), with a 1-second timeout each. The pulse is never written to
`capacity.json`. When a signal fails, the Agent call is refused with the signal's words and numbers. On a machine with
a heavy backlog the refusal reads:

```
AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now; reading at HH:MM, 40 s old). This session runs 1 subagent(s); the machine runs 1 across 1 session(s). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

Wait for one to finish (you are notified when it does), or do the work in the session itself.

**The burst cap.** The signals lag a burst: several Agent calls in one message all see a clear queue. So before
the signals, a session's second or later subagent is refused while the machine's recent admissions reach the core
count. Recent admissions are the reservations and the agent starts of the last 120 seconds, counted over every live
session. A reservation lasts only until its agent starts, so both are counted. The refusal reads:

```
AOForge agent limit: 4 subagent(s) were admitted on this machine in the last 2 minutes, at the burst cap of 4 (the core count), so no new subagent now. This session runs 1 subagent(s); the machine runs 4 across 2 session(s). Every session keeps at least 1. Wait a minute or two for them to start their work, or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

`resources limits` prints the count against the cap, `recent admissions: <p> of <c>`, and then whether a new agent is
admitted now and why, one line per signal (`new agents now: admitted (every signal clear; ...)` or `new agents now:
held back (<the failed signals>; ...)`).

Ceilings come before the burst cap and the signals. An override `agents_total` caps the machine; an override
`agents_per_session` caps each session, as does `max_agents_per_session` in the global config (unset by default). An
override set by another session applies to everyone, and the refusal names who set it (`override by <session> until
HH:MM: <reason>`).

The machine lock guards the count. When it stays busy for 500 ms, the call is let through with this session's
reservation and one stderr line, `[aoforge] gate-agents: the machine agent lock is busy (held by <holder> for <n> ms);
admitted without the machine count`; the ceilings and the burst cap are skipped then. With no check and no reading
(off or failed), each session gets 1.

**One reservation per call.** A session that loaded hooks from two plugin copies (seen after a plugin update in a
running session) runs the gate twice on one Agent call. A reservation is kept per `tool_use_id`: a call never counts
its own reservation, a second admit keeps the one reservation, and a refused call keeps none, even one the other gate
wrote for it. Before this, the second gate counted the first's reservation and refused the call, and each refusal left
a 120-second reservation behind, so retries refused themselves. A gate from a plugin copy older than this fix still
behaves the old way, so restart a long-running session after the plugin updates.

**A stopped agent stops counting.** An agent's activity is its transcript's last write; with no transcript found, the
task output file of a background launch (`output_file`, from the Agent tool's result), else its last registry event.
Idle over `stale_agent_minutes` (180), it is pruned. An agent stopped with TaskStop gets no SubagentStop, so this is
how it leaves the count. The stop itself writes to the transcript, so a stopped agent counts for up to
`stale_agent_minutes` after the stop.

Agent memory is recorded as information. At each SubagentStart and SubagentStop, `track-agents.js` samples the memory
of the session's Claude process tree (`CLAUDE_PID`), leaves out the trees of slot holders (their jobs count as jobs),
and records the growth per running agent in the `agents` history stream. No limit uses it. `resources limits` prints
`agent memory: 0.7 GiB per agent (p90 of 8 samples; information only, no limit uses it)` and the samples, `Agent
samples, 14 days: n 8 (2 sessions), p50 0.4 GiB, p90 0.7 GiB`.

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

`node ~/.claude/aoforge/bin/aof-tools.cjs doctor --global` runs three checks for this:

- **40 resource-capacity:** no check yet, or a check over a day old (the next heavy job or Agent call takes a light
  reading; `resources check` takes one now); on macOS, a schedule that is not installed, not loaded or uses an old
  node path (run `resources schedule install`). The ok line says agents are admitted by backpressure and whether
  every signal was clear at the check, for example `heavy 2, light 2, agents by backpressure: every signal clear at
  the check (normal, checked 09:00)` or `... held back at the check (swap) (...)`.
- **41 heavy-limiter:**
  - `~/.local/bin/heavy` is the old script, at any count. Its callers skip the capacity limit and the queue. The
    check names `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply`; it never replaces the
    file itself.
  - When the shim is installed, the check's ok line says `heavy shim v1 installed`.
  - Content that is neither gets one line that sends you to the `resources install-heavy` dry run.
  - Slot directories held by a process that has exited: `doctor --fix --global` removes them.
  - A permission setup in which routed commands would ask.
- **45 hung-helpers:** the last check's machine-wide summary (see Hung helper processes), report-only: each
  session stops its own with `resources reap --mine`; a stalled session is restarted by hand.

A command that keeps exiting 75 means the machine is full: look at `resources slots`, wait, or run it in the
background. `resources limits` says whether a heavy job would start now (`heavy jobs now: held back while 1 heavy
job(s) run (load1 32.10 at or above 10 cpus; reading at 06:59, 40 s old)`).

Heavy jobs run one at a time while swap is being written out: the swap signal holds the second back, and the reason
also names free swap when it is under the floor. macOS keeps about 1 GiB of swap free and adds more on demand, so free
swap under 3 GiB on its own is not a signal (Mark's call, P-60): it reads `free swap 1.6 GiB under the 3 GiB floor,
swap not being written out` and admits. Swap used over 10 GiB is a hold of its own (Mark 12-30): a machine that keeps
more than 10 GiB swapped runs one heavy job at a time until it drops; raise `swap_used_ceiling_gib`, or set it to 0,
if that is too strict for your machine.

"Swap is being written out" needs recent evidence (3.7.1). The swap rate is measured against the hourly check's
reading, so it is an average over about an hour, and one burst kept heavy jobs held long after swapping stopped. The
shared pulse (`pulse.json`) now keeps the swap counters of the pulses of the last 20 minutes, with no session in them.
The swap signal, the free-swap floor and the swap-used ceiling hold only when the swap-out counter (vm_stat swapouts,
or swap used where there is no counter) also grew against the newest pulse 5 to 15 minutes older. With no growth the
signal is clear and says `swap written out earlier (1.1 GiB/h over 59m) but not in the last 6m`, and the floor and
ceiling say `... swap not written out in the last 6m` and `swap used 11.0 GiB > 10, not growing in the last 6m`.
With no pulse that old yet, the hourly window alone decides, as before. The early warning and `resources limits`
(which reads `pulse.json` and never writes it) judge swap the same way; the agent gate keeps the hourly window.

Under launchd the hourly check found no `docker` on its PATH and recorded `docker is not installed (ENOENT)`. The
reading now tries the known install paths (`/usr/local/bin/docker`, `/opt/homebrew/bin/docker`,
`~/.docker/bin/docker`, Docker.app's and OrbStack's) after that ENOENT, and records the one that ran.

`AOFORGE_RESOURCES_NO_REFRESH=1` in the environment turns off the background refresh, the light reading on the spot
and the agent gate's pulse (the signals then come from the check's reading, however old, and say `no new reading:
off`). With no usable check, the limits are then the fixed fallback, and `resources limits` says `no capacity
check and no reading (off)`. Tests that run the real runner or hooks set it.

`AOFORGE_RESOURCES_CPUS=<n>` (a positive integer) stands in for the core count in the agent gate's burst cap. Tests that
spawn the real gate set it, so a CI runner with 2 cores behaves like the fakes; any other value is ignored.

A `STUCK` line names the job's owner. When the owner is another session, ask that session to stop the pid, or ask
Mark; AOForge does not stop it. When it is your own job (`(you)` in `resources slots`), stop it yourself if it hangs.
A mark with no session means AOForge could not tell whose it is: look at the pid and worktree.

On macOS, the `resources install-heavy` dry run also says `schedule: not installed (... resources schedule install)`
when the capacity check has no schedule, so the limits go stale between jobs.
