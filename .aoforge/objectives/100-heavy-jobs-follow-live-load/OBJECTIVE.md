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
    swap_free        free swap >= swap_free_floor_gib (3, Mark 12-30); ignored when the swap total is 0;
                     a floor of 0 turns it off
    load             load1 < cpus
    unknown          clear, and named unknown (98 P-42)
    (98's heavy-queue signal is not used for jobs)
  freshness every poll: the capacity check's reading when at most 120 s old (no command), else a pulse (sysctl and
            vm_stat, 1 s each) whose memory also answers the memory rule for that poll;
            AOFORGE_RESOURCES_NO_REFRESH=1: no pulse (the check's reading with its age, or none: clear)
  reason    `machine busy: <failing signals> (<source>); <n> heavy running`, in the waiter line and the queue entry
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
  aoforge.session=<another session>), then one `docker stats --no-stream` of those ids; 3 s timeouts; a docker
  failure stops it for that job
  charged to the job: slot meta `containers {count, bytes, ids, sampled_at}`; job record `containers_peak_bytes`; a
  job's size in the statistics = peak_rss_bytes + containers_peak_bytes; the capacity reading's held memory counts
  each container once
  docker is found on PATH, else at its known install paths

early warning:
  bad       load1 > 2 x cpus, or swap written out >= swap_growth_gib_per_hour, or memory pressure critical
  episode   bad observations for >= 180 s with no clear one between and no gap over 150 s
  observers every heavy waiter (at most every 30 s, from the signals it already read) and every running job's
            heartbeat (60 s)
  notice    one per episode, at most one per 30 min: <stateDir>/early-warning.json, naming the top 3 jobs by memory
            with their sessions, the readings and the waiters
  delivery  once per session while at most 30 min old: UserPromptSubmit (route-results.js) and the limiter's routing
            note (limit-heavy.js), framed as information; `resources` and `resources limits` show it
```

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-50 | A heavy slot is granted only when the memory and slot rules allow and memory pressure is not critical, swap is not written out at `swap_growth_gib_per_hour`, free swap is at least `swap_free_floor_gib` (3 GiB; ignored with no swap configured), and load1 is under the core count, read on every poll (the check's reading at most 120 s old, else a pulse); unknown signals are clear; the refusal reason names the signal and its numbers in the waiter line and the queue entry. | 100-01, 100-04 |
| RES-51 | The floor: when no heavy job is running (any session, plugin, shim or old script), a heavy job may start whatever the signals; the light lane is not gated by the signals; a running job is never paused or signalled. | 100-01 |
| RES-52 | A job whose label's light-asked runs measure (p90, n >= 5, 14 days) above the light budget runs in the heavy lane whatever its command shape, with the reason in the capacity record, `resources slots`, the limiter's note and the waiting line; job records keep the asked lane so the measure goes on. | 100-02, 100-05 |
| RES-53 | Containers a container-creating job starts are sampled with the docker CLI and charged to the job (slot meta, job record, the job's measured size, the capacity reading's held memory, each container once); a container labelled for another session or created before the job is never charged; the light reading finds docker when launchd's PATH lacks it. | 100-03 |
| RES-54 | When the bad signals persist for 180 s, one early-warning notice per episode (at most one per 30 min) is written to a harness-neutral file naming the top jobs and their sessions; each session receives it once, as information, through UserPromptSubmit and the limiter's note; `resources` shows it. | 100-04, 100-05 |
| RES-55 | Nothing an operator set is loosened: an override `heavy_slots`, `max_heavy_slots`, the `heavy` shim, `AOFORGE_LIMIT=off`, `resources.enabled: false` and the agent gate behave as before; `capacity.json` stays schema 1 and only gains fields; docs, CHANGELOG and CLAUDE.md (no net growth) describe the rule. | 100-05 |
| RES-56 | Wrong-session isolation in every TRD (another session's holder counts for the floor, its waiters are never a signal, its slot meta and queue entries are never written, its containers are never charged, its notice marker never suppresses this session's); tests never read the real machine, `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; `forbidRealExec` stays; spawned hooks get `HOOK_ENV`; temp homes under `/private/tmp`. | 100-01..100-05 |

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
- **P-53 The floor.** "No heavy job running" means no live holder in the heavy slot dirs, whoever started it. Then a
  heavy job may start whatever the signals, so the machine never stalls on its own backpressure. The floor does not
  override the memory rule: a wait still ends at its deadline with exit 75. Alternative: the floor overrides memory too.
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
  and `/usr/bin`, which fixes the 0-container reading from launchd.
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
  (Mark 12-30). The one new setting is `resources.swap_free_floor_gib` (P-60). `capacity.json` stays schema 1 and gains
  `limits.light_to_heavy` and `inputs.light_budget`; job records gain `requested_kind`, `promoted` and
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
  swap, where free swap is a real reserve). As planned it is 3 GiB as asked, and the setting changes it without code.

## TRDs

5 TRDs, one wave each, in a straight line (one executor at a time; `runner.cjs` changes in four of them). Every TRD is
`type: tdd`, starts from a test list (happy, edge, failure), makes its fixture builders its own first task and carries
a wrong-session isolation case. Tests run on fake readings, fake queue and slot states, fake docker output and a fake
clock; HOME is a temp dir under `/private/tmp`. Each TRD ends green.

| Wave | TRD | Scope |
|---|---|---|
| 1 | 100-01 | live heavy admission: the four job signals (free-swap floor included) per poll, the floor, the reason; fixtures |
| 2 | 100-02 | large light jobs run heavy: job_mem by asked lane, the light budget, `light_to_heavy`, the runner and `resources slots` |
| 3 | 100-03 | containers charged to their job; the docker path fix in the light reading |
| 4 | 100-04 | the early warning: episodes, the notice file, `resources` and `resources limits` |
| 5 | 100-05 | the hooks deliver it and name the lane; compatibility end to end; docs, CHANGELOG, CLAUDE.md |

## Success criteria

1. A heavy slot is granted only when the 98 backpressure signals are clear (load1 under the core count, swap not being written out, memory pressure not critical) on top of the memory budget, read live at admission: the reading if at most 120 s old, otherwise a pulse; a waiting job re-checks on every poll, so slots shrink within seconds of a spike and grow back when it passes.
2. A job whose label has a measured size above the light budget runs in the heavy lane, whatever its command shape, with the reason in `resources slots`.
3. Containers a job starts (docker run, compose, testcontainers) are charged to that job's slot while they run, and the capacity reading counts running containers correctly.
4. When the signals stay bad (for example load over 2x cores or swap-out above the rule for a few minutes), every session gets one early-warning notice naming the top jobs, through the harness-neutral notice path, and `resources` shows it.
5. Nothing an operator already set is loosened: overrides, ceilings and the `heavy` shim keep working, and the docs, CHANGELOG and CLAUDE.md describe the rule.

---
*Created: 2026-12-30 (auto-scaffold); rule, requirements and design calls by the planner from aoforge-claude#195.*
