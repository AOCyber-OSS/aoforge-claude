---
work: feature
---

# Heavy jobs follow live load

## Goal

A heavy job gets a slot only while the machine keeps up, judged live at the moment it asks (load, swap being written out, memory pressure, the waiting queue) and not by an hourly memory number; large "light" jobs and the containers jobs start are counted; and sessions get an early warning before the machine locks up (issue aoforge-claude#195, the 2026-12-30 lock-up, Mark: "asap").

Builds on objective 98 (main 87715734). Branch `feat/heavy-follows-load`. Objective 99 (overlap inbox) is not merged and
is not used.

## What the 12-30 records show (read-only, this Mac, 10 cores, 32 GiB)

- The 17:31 capacity check: load1 32.63 on 10 cpus, swap 13.5 of 14 GiB used, pressure warn, `heavy_slots 3`. The
  limit came from memory alone and held for the hour; load never lowered it.
- Every hourly check (launchd) has `docker-ps: docker is not installed (ENOENT)`: launchd's PATH is
  `/usr/bin:/bin:/usr/sbin:/sbin` and Docker Desktop's CLI is `/usr/local/bin/docker`. So the reading counted 0
  containers while testcontainers ran.
- 14 days of job history: light `go test` 178 runs, p90 2.26 GiB, three runs at 5.7-6.0 GiB (one package in
  eden-biz `go`); light `flutter test` 102 runs, p90 2.14 GiB; light `node --test` p90 0.35 GiB. `job_mem.light`
  (the p90 of light jobs) is 2.08 GiB.
- A job's peak is its process tree only: testcontainers Postgres runs in the Docker VM and is charged to nobody.
- Free swap (`vm.swapusage` total - used) at every hourly check on 12-30 was 0.7 to 1.6 GiB, at load1 2.5 (11:46) as
  at load1 32.6 (17:31), while the total moved between 8 and 14 GiB: macOS adds 1 GiB swap files as it needs them.
  At the lock-up free swap was 1.6 GiB and the swap-out rate swung between 1 and 6 GiB/h (Mark).

## The rule after this objective

```
heavy job admission (runner waitForSlot, every poll, 2 s), first match blocks:
  memory    the 93/95 rule, unchanged: free memory after jobs admitted in the last 60 s >= the label's admit size
  slots     the 95 rule, unchanged: a free heavy slot, every live holder counts, first come first served
  signals   new, heavy only; every one clear, unless no heavy job is running (the floor):
    memory_pressure  not critical
    swap             written out < swap_growth_gib_per_hour (1) over the 95-06 window
    swap_free        fails only when free swap < swap_free_floor_gib (3) AND swap is written out at the swap rule
                     (Mark 12-30); low free swap alone is clear and says so; ignored when the swap total is 0;
                     a floor of 0 turns it off
    load             load1 < cpus
    swap_used        (100-07, Mark 12-30) holds when swap used > swap_used_ceiling_gib (10): `swap used 10.4 GiB > 10`
    mem_free         (100-07) holds when free memory < mem_free_floor_pct (20): vm_stat free + inactive + speculative
                     over the total (Linux MemAvailable), from the same reading or pulse: `free memory 14% < 20%`
    unknown          clear, and named unknown (98 P-42)
    (98's heavy-queue signal is not used for jobs)
  priority  (100-07, Mark 12-30) a heavy waiter is high by its own env (AOFORGE_HEAVY_PRIORITY=high) or its own cwd under
            resources.priority_paths (default none); high and starved (a normal waiting priority_starve_minutes, 30)
            go first, first come first served within each class; a normal yields while a high waits, re-checked
            under the claim lock; nothing is preempted; the slot counts stay derived
  floor     "a heavy job running" = a live heavy holder not marked stuck (95-02), any session, plugin, shim or old
            script; with none, the signals are not read at all; the claim re-checks it under the slot lock
            (claimSlot predicate requireNoHeavyHolder), so waiters polling together admit exactly one
  freshness every poll: the capacity check's reading when at most 120 s old (no command), else the shared pulse cache
            <stateDir>/pulse.json when at most 120 s old, else one pulse (sysctl and vm_stat, 1 s each) by whoever
            wins the cache lock (O_EXCL), written atomically; a lost lock means no pulse (the cache or the record);
            the pulse's memory also answers the memory rule for that poll
            AOFORGE_RESOURCES_NO_REFRESH=1: no pulse (the check's reading with its age, or none: clear)
  reason    `machine busy: <failing signals> (<source>); <n> heavy running[, <m> stuck not counted]`, in the waiter line
            and the queue entry
  running jobs are never paused or signalled
light lane: memory and slots as before; no signals

light to heavy (worked out by the capacity check, applied by the runner at job start):
  job_mem      counts a job by the lane it asked for (requested_kind, else kind), so moving a label changes nothing
  light budget = max(job_mem.light, default_job_mem_gib.light)
  a label runs heavy when the p90 peak of its light-asked runs in 14 days (n >= 5) is above the light budget
  any light request moves: the hook's route, `heavy --light`, `aof-slot --kind light`; it keeps its lane while waiting
  shown in: the capacity reason `light_to_heavy ...`, resources slots, the limiter's note, the waiting line
  job record: kind = the lane it ran in, requested_kind, promoted

containers (jobs the classifier marks creates_containers: go test, npm|pnpm|yarn test, compose up -d):
  every 30 s while the job runs: one `docker ps` (containers created since the job started and not labelled
  aoforge.session=<another session>), then one `docker stats --no-stream` of those ids; async exec with 3 s timeouts
  (never spawnSync in the runner, so signal forwarding and the heartbeat are never held up); a docker failure stops
  it for that job
  charged to the job: slot meta `containers {count, bytes, ids, sampled_at}`; job record `containers_peak_bytes`; a
  job's size in the statistics = peak_rss_bytes + containers_peak_bytes; the capacity reading's held memory counts
  each container once
  docker is found on PATH, else at its known install paths (the dockerPaths seam: [] in tests)

early warning:
  bad       load1 > 2 x cpus, or swap written out >= swap_growth_gib_per_hour, or memory pressure critical
  episode   bad observations for >= 180 s with no clear one between and no gap over 150 s
  observers every heavy waiter (at most every 30 s, from the signals it already read) and every running job's
            heartbeat (60 s, the record or the shared pulse cache)
  notice    one per episode, at most one per 30 min: <stateDir>/early-warning.json, naming the top 3 jobs by memory
            with their sessions, the readings and the waiters
  delivery  once per session while at most 30 min old: UserPromptSubmit (route-results.js) and the limiter's routing
            note (limit-heavy.js), framed as information; `resources` and `resources limits` show it

hung helper processes (own helpers and orphans heal; another live session's are never touched; Mark 12-30):
  read      the hourly light check: one `ps -axww -o pid=,ppid=,etime=,time=,rss=,command=`, parse bounded (20000
            lines, 512 chars a command); not on the pulse refresh, never on an inline reading
  flagged   fsmonitor  `git ... fsmonitor--daemon run` older than hung_age_minutes (60), age only (long-lived by
                       design); its `/bin/sh -c exec 3<&0; "$@" & watcher=...` wrapper folds into it
            self_wait  sh, zsh or bash older than 60 min whose command holds `pgrep -f <pattern>` and no process
                       outside its own chain matches the pattern (`waits on itself: pgrep -f matches its own command`)
            dead_wait  sh, zsh or bash `while`/`until` loop older than 60 min polling a Claude task output file
                       (`.../tasks/<id>.output`) or a scratchpad file unchanged for 60 min (`waits for output from a
                       job that already ended`)
            shell      sh, zsh or bash older than hung_shell_age_hours (24), with a `sleep` child or no CPU growth
                       in its subtree since the previous check, and no agent in the session's registry that started
                       before it: polling loops left by finished background agents, a hung `cat` under its shell
            repeat     more than hung_same_shape_min (10) processes of one shape in one session's subtree, each
                       older than 60 min, no CPU growth (< 0.5 s) since the previous check (reported, never healed)
            orphan     the fsmonitor, self_wait, dead_wait and shell shapes and the Dart/Flutter tools
                       (build_runner, flutter_tester, dartaotruntime, 60 min) with no live session up the chain, whose
                       chain root (the child of pid 1) is a Claude Code command (the fsmonitor wrapper or a
                       `.claude/shell-snapshots/` shell) or, for a Dart/Flutter tool, the tool reparented to pid 1
  owner     the Claude pid up the ppid chain that has a session file (~/.claude/sessions/<pid>.json), as 95-02 does
  healed    own: each session's UserPromptSubmit hook (route-results) stops that session's own fsmonitor,
            self_wait, dead_wait and shell helpers, at most once per 10 min per session, from a fresh `ps`, only
            processes whose owner is its own Claude pid (CLAUDE_PID ancestry; the session file's id must be the
            payload's), never one under 60 min old; TERM, KILL after 5 s; one line `stopped N hung helpers of this
            session (...)`. orphans: the hourly check (not inline) stops them, TERM then KILL after 5 s.
            `resources.autoheal`: own (default) | off (nothing is stopped automatically; reports only)
  stalled   a Claude session (busy in its session file, or pegged) with no transcript write and flat (< 0.5 s) or
            pegged (>= 90 % of a core) CPU for 30 min since the previous check, while no tool runs (no agent or
            pending entry, no Claude Code shell child); a terminal app (Terminal, iTerm2, Ghostty, WezTerm,
            Alacritty, kitty, Warp) pegged for 30 min: detected, never stopped
  written   reading.hung in capacity.json (additive) and <stateDir>/hung.json (with the CPU baseline)
  told      self-aware, no storm (Mark 12-30): the hourly check writes hung.json and one inbox per live session
            with findings, `<stateDir>/notices/<session_id>.json` (that session's own findings only, harness-neutral,
            as 99's overlap inbox); it sends nothing itself. Each session's UserPromptSubmit hook reads only its own
            inbox and tells its own Claude what it healed (`stopped 3 hung helpers: 2 git file-watchers over 60 min,
            1 loop waiting on itself`) and what still needs it (`your loop 18151 (2 d) waits for output from a job
            that already ended; stop it if not needed`). A finding's fingerprint (session, shape, pid) is announced
            once (a stalled session again after 6 h); at most one notice per session per 30 min, every new finding
            in one batch; healed items are announced once, then dropped. No session reads or announces another's.
  shown     `resources`, `resources check`, doctor check 45 hung-helpers (report only) and the early warning carry
            one machine-wide summary (`3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: <name>`);
            `resources reap --mine` stays for manual use
  reap      `resources reap --mine` (opt-in): the calling session's own flagged processes only, read fresh; TERM,
            then KILL after 5 s; --dry-run lists them; never another session's, never an orphan
```

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-50 | A heavy slot is granted only when the memory and slot rules allow and memory pressure is not critical, swap is not written out at `swap_growth_gib_per_hour`, free swap is not under `swap_free_floor_gib` (3 GiB) while swap is written out (ignored with no swap configured), and load1 is under the core count, read on every poll (the check's reading at most 120 s old, else the shared pulse cache at most 120 s old, else one pulse by the cache lock's winner; at most one pulse per 120 s machine-wide); unknown signals are clear; the refusal reason names the signal and its numbers in the waiter line and the queue entry. | 100-01, 100-04 |
| RES-51 | The floor: when no heavy job is running (a live heavy holder not marked stuck, any session, plugin, shim or old script), a heavy job may start whatever the signals, re-checked under the slot lock so exactly one of several waiters starts; with no heavy job running the signals are not read; the light lane is not gated by the signals; a running job is never paused or signalled. | 100-01 |
| RES-52 | A job whose label's light-asked runs measure (p90, n >= 5, 14 days) above the light budget runs in the heavy lane whatever its command shape, with the reason in the capacity record, `resources slots`, the limiter's note and the waiting line; job records keep the asked lane so the measure goes on. | 100-02, 100-05 |
| RES-53 | Containers a container-creating job starts are sampled with the docker CLI and charged to the job (slot meta, job record, the job's measured size, the capacity reading's held memory, each container once) by async exec that never holds up the runner's event loop; a container labelled for another session or created before the job is never charged; the light reading finds docker when launchd's PATH lacks it. | 100-03 |
| RES-54 | When the bad signals persist for 180 s, one early-warning notice per episode (at most one per 30 min) is written to a harness-neutral file naming the top jobs and their sessions; each session receives it once, as information, through UserPromptSubmit and the limiter's note; `resources` shows it. | 100-04, 100-05 |
| RES-57 | Hung helper processes are caught on the hourly check from one `ps` read: `git fsmonitor--daemon run` older than 60 min (with its wrapper), self-matching `pgrep -f` wait loops and loops waiting on a finished job's output older than 60 min, more than 10 same-shape processes older than 60 min with no CPU growth in one session's subtree, shells over 24 h old with a `sleep` child or a flat subtree whose launching agent has left the registry, and orphans of those shapes and of build_runner, flutter_tester or dartaotruntime whose session is gone; each is attributed to its owning Claude session and written additively in the reading. With `resources.autoheal` own (default), each session's own hook stops that session's own fsmonitor, wait-loop and shell helpers (at most once per 10 min, TERM then KILL after 5 s, never under 60 min old, never outside its own tree) and the hourly check stops the orphans; `off` stops nothing. Stalled Claude sessions and pegged terminal apps are detected and reported, never stopped. Shown in `resources`, doctor and the early warning; `resources reap --mine` stays; a process with a live session ancestor is never touched by another session or the check; healthy trees, young watchers and dev servers are spared. | 100-06 |
| RES-58 | A priority lane for heavy waiters (Mark 12-30): a waiter is high when its own environment has `AOFORGE_HEAVY_PRIORITY=high` or its own working directory is under a path in `resources.priority_paths` (default none); high waiters are admitted ahead of normal ones, first come first served within each class, re-checked under the claim lock; a normal waiter yields while any high waiter waits; a normal waiter that has waited `priority_starve_minutes` (30) is high from then on, once; nothing is preempted or signalled and no slot count changes; `resources slots` marks a high waiter and why. | 100-07 |
| RES-59 | Two holds on heavy admission while a heavy job runs, beside the 100-01 signals (Mark 12-30): swap used over `swap_used_ceiling_gib` (10) and free memory (vm_stat free + inactive + speculative over the total; Linux MemAvailable) under `mem_free_floor_pct` (20), read from the same reading or shared pulse; unknown is clear; 0 turns a hold off; the floor of one job still applies; the reason names the number (`machine busy: swap used 10.4 GiB > 10`). | 100-07 |
| RES-55 | Nothing an operator set is loosened: an override `heavy_slots`, `max_heavy_slots`, the `heavy` shim, `AOFORGE_LIMIT=off`, `resources.enabled: false` and the agent gate behave as before; `capacity.json` stays schema 1 and only gains fields; docs, CHANGELOG and CLAUDE.md (no net growth) describe the rule. | 100-05 |
| RES-56 | Wrong-session isolation in every TRD (another session's holder counts for the floor, its waiters are never a signal, its slot meta and queue entries are never written, its containers are never charged, its notice marker never suppresses this session's); tests never read the real machine, `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; `forbidRealExec` stays; spawned hooks get `HOOK_ENV`; temp homes under `/private/tmp`; the full suite runs in CI (`test (npm test, gated)`), never locally. | 100-01..100-06 |

## Planner design calls (Mark may overrule)

- **P-51 Four signals for jobs: 98's three machine signals and free swap.** Heavy admission uses 98's memory pressure
  (critical), swap (the 95-06 rate rule) and load (`load1 < cpus`), plus Mark's free-swap floor (P-60). 98's
  heavy-queue signal is left out: a job waiting in that queue would count against itself and hold the queue shut. The light lane keeps memory and slots only: its jobs are narrow runs, and the large
  ones now move to heavy (P-55). Load at the core count means one busy `go test ./...` can hold the next heavy job
  back until it ends; that is the intent on a machine that locked up at load 50-90. Alternative: `load1 < 1.5 x cpus`
  for jobs, or load5 (steadier, slower).
- **P-52 Freshness on every poll.** Each poll calls 98's `machineSignals` with the capacity record: no command when its
  reading is at most 120 s old, else a pulse (`sysctl` and `vm_stat`, 1 s timeout each). The pulse's memory also
  answers the memory rule for that poll, so a waiter runs one more command per poll than today (`vm_stat`). A spike
  closes admission within one poll (2 s) and a calm reopens it the same way. Alternative: one shared pulse file per
  10 s for every waiter on the machine.
  **Revised (review):** one pulse per waiter per poll was too many with several waiters, so the pulse is shared: the
  winner of an O_EXCL lock (`<stateDir>/pulse.lock`, stale after 10 s) runs it and writes `<stateDir>/pulse.json`
  atomically (tmp + rename); every waiter and heartbeat uses that file while it is at most 120 s old; a lost lock means
  no pulse (the cache, else the record). At most one pulse per 120 s on the machine, whatever the number of waiters.
  With no live non-stuck heavy holder the signals are not read at all (the floor admits anyway).
- **P-53 The floor.** "No heavy job running" means no live holder in the heavy slot dirs, whoever started it. Then a
  heavy job may start whatever the signals, so the machine never stalls on its own backpressure. The floor does not
  override the memory rule: a wait still ends at its deadline with exit 75. Alternative: the floor overrides memory too.
  **Revised (review):** a holder marked stuck (95-02 `stuck.json`) is not "a heavy job running", so heavy work never
  starves behind a hung job; the reason names it (`1 heavy running, 1 stuck not counted`). The floor is re-checked
  under the slot lock: `claimSlot(kind, {requireNoHeavyHolder: true})` when the signals are not clear, and
  `claimUnderLock` returns null when a live non-stuck heavy holder exists, so waiters polling together cannot all see
  "none running" and all claim.
- **P-54 A running job is never paused.** Recommended: no. SIGSTOP frees CPU but keeps every byte of memory, so it does
  not help swap; it breaks test timeouts, testcontainers health checks and open connections; and it would act on
  another session's process, which AOForge never does (95 P-20). Admission is the only lever.
- **P-55 The light budget.** `max(job_mem.light, default_job_mem_gib.light)`: the memory each light slot is sized by,
  never below the configured 1.5 GiB. `job_mem` now counts a job by the lane it asked for, so moving a label to heavy
  does not shrink the budget and pull the next label over. A label moves when the p90 of its light-asked runs (n >= 5,
  14 days) is above it. Worked out hourly by the capacity check; applied at job start. On this Mac's 14 days the budget
  is 2.1 GiB and it moves narrow `go test` (p90 2.3 GiB) and `flutter test` (2.1 GiB) runs; `node --test`,
  `go vet` and `go build` narrow runs stay light. Alternatives: a fixed `default_job_mem_gib.light` (also moves
  `dart analyze` at 1.8 GiB), or the light admit size `job_mem.light + admit_margin_gib` (3.1 GiB: moves nothing
  today); a per-package label is a follow-up.
- **P-56 Containers: the docker CLI, by creation time.** For a container-creating job, every 30 s: one `docker ps`
  for the containers created since the job started (not labelled `aoforge.session` for another session), then one
  `docker stats --no-stream` of those ids; 3 s timeouts; none for jobs that start no containers; a docker failure stops
  it for that job. Not Docker VM growth: on macOS the VM keeps pages resident after containers stop and reuses them, so
  growth under-counts a warm VM and cannot tell two jobs apart. Not a name match: testcontainers names are random.
  Two container-creating jobs that overlap both get a container made after both started in their job records (over,
  never under); the capacity reading's held memory counts it once. Docker is found on PATH, else at
  `/usr/local/bin`, `/opt/homebrew/bin`, `~/.docker/bin`, Docker.app's `Contents/Resources/bin`, `~/.orbstack/bin`
  and `/usr/bin`, which fixes the 0-container reading from launchd. `dockerPaths` is a seam of the probe, the runner and
  the capacity check; it defaults to `[]` in the runner's `jobOpts` and the CLI test helpers, so no test finds a real
  docker. The sampler uses async `execFile` (never spawnSync) so SIGTERM forwarding and the heartbeat are never held
  up by a slow docker.
- **P-57 Early-warning rule.** Bad = load1 over 2 x cpus, or swap written out at or above `swap_growth_gib_per_hour`, or
  critical pressure. An episode starts at the first bad observation and ends at a clear one or a gap over 150 s; the
  notice is written when it has lasted 180 s. Observers are the heavy waiters (at most every 30 s, from the signals
  they read anyway) and each running job's heartbeat (60 s, the record or one pulse). One notice per episode, at most
  one per 30 min. Free swap under the floor is not part of it: on this Mac it is under 3 GiB at every check (P-60),
  so it would warn all day. Alternative: `resources check` and the agent gate observe too.
- **P-58 Delivery.** The notice is a plain JSON file, `<stateDir>/early-warning.json`, that any harness or tool can
  read. In Claude Code it is shown once per session while at most 30 min old (an O_EXCL marker per session and
  episode): by `route-results.js` at UserPromptSubmit (it already delivers queued notices) and by the limiter's routing
  note, because autonomous sessions see few prompts but run the heavy jobs. The text is framed as information from the
  limiter, not an instruction, and other sessions' names and labels are quoted and cut. No new hook process and no
  CLAUDE.md hook bullet. `resources` and `resources limits` show it. Alternative: its own UserPromptSubmit hook (one
  more node process per prompt; a CLAUDE.md line to offset).
- **P-59 Nothing loosened; one new setting.** An override `heavy_slots` still sets the slot count; the signals and the
  floor apply on top and can only hold a job back. `max_heavy_slots`, `AOFORGE_LIMIT=off`, `resources.enabled: false`,
  and the agent gate are unchanged. The `heavy` shim (`bin/heavy`, installed as `~/.local/bin/heavy`) stays the
  AOForge shim, unchanged: every rule lives in the runner it calls, and no rule is ever written into the shim by hand
  (Mark 12-30). The new settings are `resources.swap_free_floor_gib` (P-60), `resources.hung_age_minutes` (60),
  `resources.hung_same_shape_min` (10), `resources.hung_shell_age_hours` (24), `resources.autoheal` (own) (P-62),
  `resources.priority_paths` ([]), `resources.priority_starve_minutes` (30), `resources.swap_used_ceiling_gib` (10) and
  `resources.mem_free_floor_pct` (20) (P-64). `capacity.json` stays schema 1 and gains `limits.light_to_heavy`,
  `inputs.light_budget` and `reading.hung`; job records gain `requested_kind`, `promoted` and
  `containers_peak_bytes`; slot meta gains `promoted`, `requested_kind`, `rss_sample_bytes` and `containers`.
- **P-60 The free-swap floor (Mark 12-30), heavy jobs only.** A heavy job also waits while free swap (`vm.swapusage`
  total - used; Linux `SwapFree`) is under `resources.swap_free_floor_gib` (default 3), text `free swap 1.6 GiB under
  the 3 GiB floor`; a swap total of 0 (no swap configured) ignores it, and a floor of 0 turns it off. It is a signal
  beside the swap-out rate, read with the others on every poll, and the floor (P-53) still lets one heavy job start
  when none runs. **Agents: recommended no** (heavy only): an agent adds a few MB, and on this Mac free swap is under
  3 GiB at every check of 12-30, so the agent gate would refuse every session's second agent all day. **The same data
  bears on heavy jobs:** free swap read 0.7 to 1.6 GiB at every hourly check, calm or not, because macOS keeps about
  one 1 GiB swap file free and adds more on demand; with a 3 GiB floor this Mac runs one heavy job at a time (the
  floor) until swap is released, usually at a reboot. Alternatives for Mark: a floor of 1 GiB (fails at 0.7-1.0,
  calm hours included), the floor only when swap is also being written out, or the floor on Linux only (fixed-size
  swap, where free swap is a real reserve).
  **Mark's call (12-30): the floor only when swap is also being written out.** `swap_free` fails only when free swap
  is under the floor AND swap is written out at the 95 swap rule (`swap_growth_gib_per_hour`); low free swap alone is
  clear and says so (`free swap 1.6 GiB under the 3 GiB floor, swap not being written out`). Heavy only, never agents.
  Note: as worded it holds back no job the `swap` signal does not already hold back; it adds the free-swap number to
  the reason. A stricter variant (under the floor with any swap written out, rate > 0) is one comparison away.

- **P-61 The full suite runs in CI only (review).** No TRD runs a full local `npm test`: the executor pushes the
  branch and updates the draft PR, and CI's `test (npm test, gated)` is the full-suite gate. Scoped
  `~/.local/bin/heavy --light node --test <files>` runs stay the local gates.
- **P-62 Hung helpers: own helpers and orphans heal, another live session's are never touched (Mark 12-30).** Evidence: 204 `git fsmonitor--daemon run`
  processes machine-wide (about 430 MB), one per repo or worktree a session touched, each under Claude Code's
  `/bin/sh -c exec 3<&0; "$@" & watcher=...` wrapper, never cleaned up; their `-c core.alternateRefsCommand=...` prefix
  holds the text `for-each-ref`, which is how they were first misread. A second cleanup found 8 shells 11-15 days old in
  one session: `while ... sleep` / `until ... sleep` polling loops left by background agents that had finished, and one
  hung `cat`. The fsmonitor rule is age only (they idle by design); the repeat rule needs no CPU growth between two
  hourly readings; orphans are the Dart/Flutter shapes with no owning session; the shell rule needs 24 h, a `sleep`
  child or a flat subtree, and no registered agent that started before the shell. `ps` cannot name the agent that
  started a shell (Bash gets `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID`, no agent id; checked 12-30), so "its agent has
  finished" is read as "no agent in the session's registry started at or before the shell"; an unreadable registry
  flags nothing. A dev server or watcher the user started in a terminal is outside every session's tree; one a session
  started keeps growing CPU in its subtree and has no `sleep` child, so neither is flagged. Owner = the Claude pid up the ppid chain with a session file (95-02's walk). `reap --mine` is
  opt-in, reads ps fresh, and stops only processes whose owner is the caller's own Claude pid (TERM, then KILL after
  5 s); it refuses when it cannot tell its own session. Orphans are reported with their pids for the user, never
  stopped. Alternative: also reap on `doctor --fix` (rejected: doctor runs for every session).
  **Scope change (Mark 12-30, chosen first-hand): auto-heal own helpers and orphans.** (1) Each session's own hook
  (route-results at UserPromptSubmit, at most once per 10 min per session) stops that session's own fsmonitor
  wrappers over 60 min, wait loops (self_wait, dead_wait) and stale shell loops (the 24 h rule): TERM, then KILL after
  5 s, one line `stopped N hung helpers of this session (...)` in that prompt's context, never a process outside the
  calling session's own tree (CLAUDE_PID ancestry, checked against the payload's session id) and never one under 60
  min old; `resources.autoheal`: own|off, default own (any other value is off). (2) The hourly light check stops
  orphans of the same shapes and the Dart/Flutter tools whose owning session is gone. Executor's tightening: an
  orphan's chain root must be a Claude Code command (the fsmonitor wrapper, a `.claude/shell-snapshots/` shell) or the
  Dart/Flutter tool reparented to pid 1, because "no live claude ancestor" alone also matches a user's terminal jobs
  and LaunchAgents. (3) A stalled session or terminal is detected, never killed: written into hung.json, doctor and
  the early warning, and one notice machine-wide per stalled session per 6 h naming it and the safe step (restart it).
  "Unresponsive" is not readable from `ps`; only "pegged" is detected for terminal apps. (4) `reap --mine` stays for
  manual use. Live findings (12-30): `while pgrep -f "<pattern>"; do sleep N; done` matches its own `zsh -c` command
  line and never ends (self_wait, `waits on itself: pgrep -f matches its own command`); `until grep -E '^(ok|FAIL)'
  .../tasks/<id>.output` waits on a job that exited without the line (dead_wait, `waits for output from a job that
  already ended`). The heal runs in the UserPromptSubmit hook, so a helper that ignores TERM costs that prompt up to
  5 s, once per 10 min at most; under `AOFORGE_RESOURCES_NO_REFRESH=1` (tests) the heal takes no `ps`.
  **Owning sessions are told (Mark 12-30: "Ideally sessions would be self-aware and we don't want a communication
  storm but we do need awareness").** Self-aware first: a session's own hooks read only its own findings and tell its
  own Claude; a session that is not prompting finds them in its inbox `<stateDir>/notices/<session_id>.json` at its
  next hook (AOForge never writes into another program's message socket). No storm: fingerprints (session, shape, pid)
  announced once, a new finding only when it differs; one notice per session per 30 min with every new finding; the
  hourly check only writes hung.json and the inboxes; healed items once, then dropped. Awareness for Mark: one
  machine-wide summary in `resources`, doctor and the early warning; a hung session hears of it through its own inbox
  at most once per 6 h, and sessions never message each other. Executor's reading: the hooks are UserPromptSubmit
  (route-results); SessionStart and Stop are not wired, because a session's first prompt reads the inbox anyway.
- **P-63 Hung read on the hourly check only.** The pulse cache refresh (P-52) does not run the hung `ps`: a full
  command-line `ps` over ~1500 processes is 30-60 ms and about 0.5 MB, and processes judged by hours gain nothing from
  a 120 s cadence. One `ps` per check, separate from `readSlots`' `ps -axo pid=,ppid=,rss=` (sharing it would change
  the input of the pinned probe slot cases). Alternative: also on the pulse refresh, at most every 10 min.
- **P-64 A priority lane and two memory holds (Mark 12-30, relayed by a5 first-hand: "let's get this working a bit
  heavier with a priority on aodex updates, aoforge").** The limiter keeps its derived slots (5 heavy, 2 light on this
  machine); no override. A heavy waiter's class comes from its own process only (its env, its cwd), so one session
  cannot raise another's waiter. Starved is keyed by the moment it turned high (since + 30 min), so a starved normal
  passes highs that queued after that moment and never the ones already waiting. The holds add to the four job signals
  (option 1) and replace nothing; they are read only while a heavy job runs, like the others, so the floor still starts
  one job on an idle machine. Executor's reading: `priority_paths` is a config setting (`resources limits --set` takes
  only the four slot keys); the light lane has no priority.

## TRDs

7 TRDs, one wave each, in a straight line (one executor at a time; `runner.cjs` changes in four of them). Every TRD is
`type: tdd`, starts from a test list (happy, edge, failure), makes its fixture builders its own first task and carries
a wrong-session isolation case. Tests run on fake readings, fake queue and slot states, fake docker output and a fake
clock; HOME is a temp dir under `/private/tmp`. Each TRD ends green locally on its scoped tests and in CI on the full suite.

| Wave | TRD | Scope |
|---|---|---|
| 1 | 100-01 | live heavy admission: the four job signals (free-swap floor included) per poll, the floor, the reason; fixtures |
| 2 | 100-02 | large light jobs run heavy: job_mem by asked lane, the light budget, `light_to_heavy`, the runner and `resources slots` |
| 3 | 100-03 | containers charged to their job; the docker path fix in the light reading |
| 4 | 100-04 | the early warning: episodes, the notice file, `resources` and `resources limits` |
| 5 | 100-05 | the hooks deliver it and name the lane; compatibility end to end; docs, CHANGELOG, CLAUDE.md |
| 6 | 100-06 | hung helper processes are caught and healed: the detector, own-session heal, orphan stop, stalled sessions, the reading, `resources`, doctor, the notices, `reap --mine` |
| 7 | 100-07 | a priority lane for heavy waiters (env or path, starvation guard, the claim lock, `resources slots`) and two memory holds (swap used, free memory) on heavy admission |

## Success criteria

1. A heavy slot is granted only when the 98 backpressure signals are clear (load1 under the core count, swap not being written out, memory pressure not critical) on top of the memory budget, read live at admission: the reading if at most 120 s old, otherwise a pulse; a waiting job re-checks on every poll, so slots shrink within seconds of a spike and grow back when it passes.
2. A job whose label has a measured size above the light budget runs in the heavy lane, whatever its command shape, with the reason in `resources slots`.
3. Containers a job starts (docker run, compose, testcontainers) are charged to that job's slot while they run, and the capacity reading counts running containers correctly.
4. When the signals stay bad (for example load over 2x cores or swap-out above the rule for a few minutes), every session gets one early-warning notice naming the top jobs, through the harness-neutral notice path, and `resources` shows it.
5. Nothing an operator already set is loosened: overrides, ceilings and the `heavy` shim keep working, and the docs, CHANGELOG and CLAUDE.md describe the rule.
6. Hung helper processes (old `git fsmonitor--daemon run`, self-matching and dead wait loops, stale shell loops, large idle same-shape groups, orphaned Dart/Flutter tools) are counted per owning session on each check and shown in `resources`, doctor and the early warning; each session's own hook stops its own (autoheal own, the default), the hourly check stops orphans, and a stalled session or terminal is reported with the safe step; AOForge never stops a process that has another live session up its chain.
7. A heavy job marked high (by `AOFORGE_HEAVY_PRIORITY=high` or a configured priority path) takes the next heavy slot ahead of normal waiters without preempting anything, and no normal waiter waits more than 30 minutes behind highs; heavy admission holds while swap used is over 10 GiB or free memory under 20%, with the number in the reason; the derived slot counts are unchanged.

---
*Created: 2026-12-30 (auto-scaffold); rule, requirements and design calls by the planner from aoforge-claude#195.*
