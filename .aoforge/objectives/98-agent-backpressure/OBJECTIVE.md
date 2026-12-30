---
work: feature
---

# Agent backpressure

## Goal

A new subagent is admitted while the machine keeps up with the work already running, and refused with a stated reason when work is piling up, instead of dividing free memory by a per-agent cost. A subagent runs inside its session's Claude process and adds a few MB (measured 12-30: 2.5 MB); its real load is the jobs it runs, which the heavy and light slots govern (issue aoforge-claude#187, Mark 2026-12-30: backpressure).

Builds on objective 96 (3.5.0; main 245c5bc9, 3.6.0). Branch `feat/agent-backpressure`. Without this change, 96's
rule becomes effectively unlimited once 5 samples exist: `agents_total` comes out as free memory / 2.5 MB.

## What this replaces (objective 96)

```
cost      = p90 of per-agent samples in 14 days (n >= 5), else default_agent_mem_gib (1)
more      = floor((budget - penalty * job_mem.heavy - jobs) / cost);  critical pressure: min(more, 0)
agents_total = max(0, running agents at the reading + more)
gate      : allow when the session runs 0, or machine count < agents_total (and under a per-session ceiling, if any)
```

## The rule after this objective

```
signals (every one must be clear to admit a session's second or later agent):
  heavy_queue      live heavy waiters <= heavy slots in force             (backlog: waiters > slots)
  memory_pressure  pressure is not critical                                (warn and normal are clear)
  swap             swap written out < swap_growth_gib_per_hour over a 10 min to 3 h window (the 95-06 rule)
  load             load1 < cpu count
  light queue      reported, not a signal
  unknown signal   clear, and named as unknown

gate (PreToolUse Agent), first match:
  own == 0                                         -> allow (every session keeps at least 1)
  own >= per-session ceiling                       -> deny  (override agents_per_session, else max_agents_per_session)
  machine >= machine ceiling                       -> deny  (override agents_total)
  recent admissions >= core count                  -> deny  (burst cap: live reservations + agents started, each
                                                             at most 120 s old, every live session; gate cpus seam)
  a signal fails                                   -> deny, naming the signal and its numbers
  otherwise                                        -> allow, one reservation
  machine lock busy 500 ms                         -> allow with this session's reservation, one stderr line (96);
                                                      the ceilings and the burst cap are skipped (fail open)
  no check and no reading (off or failed)          -> 1 per session (96-05 fixed fallback, unchanged)

freshness:
  queue and holders  read live from the queue and slot dirs on every call (files only)
  memory, swap, load from the capacity check's reading when it is at most 120 s old, else a pulse taken on the spot:
                     sysctl and vm_stat only (Linux: /proc files), 1 s timeout each, never written
  swap rate          the pulse against the check's reading (10 min to 3 h older), else the check's own window

capacity.json:
  room          = 1 when every signal is clear at the reading, else 0
  agents_total  = running agents and reservations at the reading + room;  an override agents_total caps it (min)
  agents_per_session = max(1, floor(agents_total / live sessions))       share, compatibility (unchanged formula)
  inputs.backpressure = {clear, room, failed, signals, light, text}       added
  agent_bytes, inputs.agent_cost, inputs.jobs, inputs.free_for_agents      kept, information only
```

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-40 | Backpressure signals: heavy-queue backlog (live waiters above the heavy slots in force), critical memory pressure, swap written out at `swap_growth_gib_per_hour` over the 95-06 window, and the 1-minute load at or above the core count; any one failing refuses a session's second or later subagent; light waiters and unknown signals never refuse and are named. | 98-01, 98-02 |
| RES-41 | Every session can always start its first subagent; an override `agents_per_session` or a configured `max_agents_per_session` caps a session, an override `agents_total` caps the machine, and a burst is capped: a session's second or later subagent is refused while the machine's recent admissions (reservations and agent starts at most 120 s old, every live session) reach the core count. | 98-02, 98-04 |
| RES-42 | The gate reads the queue and the slot holders live, and memory, swap and load from a reading at most 120 s old, taking a pulse (sysctl and vm_stat only, 1 s timeout each) when the check is older; with a fresh check it runs no command. The budget is stated and tested with fakes. | 98-01, 98-02 |
| RES-43 | The 96 owned machine lock and its fail-open-with-reason path stay; the signals are evaluated before the lock is taken. | 98-02 |
| RES-44 | The capacity check no longer divides by a per-agent cost: `agents_total` is the running agents plus 1 when every signal is clear (else 0), capped by an override, with its signals in its reason and in `inputs.backpressure`; samples stay recorded as information only; `capacity.json` keeps schema 1 and only gains fields. | 98-03 |
| RES-45 | The gate's refusal and `resources limits` explain the signals in plain words with their numbers; `docs/RESOURCES.md` (with the exact meaning of `agents_total` for other readers), the references, user guide, README, site, help, CHANGELOG and CLAUDE.md describe the rule. | 98-02, 98-04 |
| RES-46 | Wrong-session isolation in every TRD (another session's waiters count toward the machine backlog but never as this session's agents; another session's registry is never written; a dead session counts nothing); tests never read the real machine, `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`; `forbidRealExec` stays; temp homes under `/private/tmp`. | 98-01, 98-02, 98-03, 98-04 |

## Planner design calls (Mark may overrule)

- **P-40 The four signals and their thresholds.** Backlog is live heavy waiters above the heavy slots in force (Mark's
  measure): slots that turn over once still leave jobs waiting. Memory pressure refuses only at `critical`; a `warn`
  on macOS follows swap fullness (95-06) and is covered by the swap signal. Swap uses the 95-06 rule and its setting
  (`swap_growth_gib_per_hour`, 1). Load refuses at `load1 >= cpus`. Alternatives: backlog by the oldest waiter's age
  (for example over 5 minutes), or load5 in place of load1 (slower to react, steadier).
- **P-41 Light waiters do not count.** They are shown (`light queue 3 waiting (not a signal)`). Light jobs are single-
  file test runs that finish in seconds to minutes, and the 32 GiB Mac usually has 1 light slot, so two executors
  testing one file each would close the gate for every session. Alternative: count light waiters above the light
  slots as a fifth signal.
- **P-42 An unknown signal is clear.** A failed or timed-out `sysctl`, no load, or no swap window (`swap rate unknown
  (no reading 10 min to 3 h old)`) never refuses; the text names it as unknown. The floor keeps each session's first
  agent anyway. Alternative: unknown memory pressure counts as critical (93's busy label does this).
- **P-43 Floor and ceilings.** A session running none is admitted whatever the signals or ceilings (96 rule). An
  override `agents_total` is now a machine ceiling, not a target; an override `agents_per_session` and a configured
  `max_agents_per_session` are per-session ceilings (96-04). No new config key for a machine ceiling. Alternative:
  `max_agents_total` in the global config.
- **P-44 Freshness: a pulse, not a capacity check.** The queue and the holders are files, read on every call. Memory,
  swap and load come from the check's reading when it is at most 120 s old (a constant, not a setting); otherwise
  the gate takes a pulse: `sysctl` and `vm_stat` only (Linux reads /proc), each with a 1 s timeout, not written
  anywhere. Each call that finds the check older takes its own pulse (two commands, tens of ms). The swap rate is
  the pulse against the check's reading when that is 10 min to 3 h older, else the check's own window rate.
  Alternative: run the light capacity check every 2 minutes from the gate; rejected because it runs Docker and `ps`
  on the gate's path and adds a history line every 2 minutes.
- **P-45 Time budget.** With a check at most 120 s old the gate runs no command: files and one lock. A pulse is at
  most 2 commands at 1 s each (2 s worst case; tens of ms normally); a command that fails or times out leaves its
  signals unknown. The signals are evaluated before the machine lock, so the lock is held only for the count.
  Tests use a fake exec that records each command and its timeout and a fake clock that advances per command.
- **P-46 One rule whenever there is a reading.** The gate applies backpressure with any usable reading: a fresh
  check, a pulse, or (pulse off or failed) the check's own reading with its age named, whatever the record's shape
  (3.4.0, 96 or 98). The per-session path remains only for the fixed fallback (no check and no reading: 1 per
  session). `AOFORGE_RESOURCES_NO_REFRESH=1` also turns the pulse off (the test switch for spawned hooks).
- **P-47 Bursts are capped (Mark overruled the planner's "admit the burst", 2026-12-30).** The signals lag a burst:
  several Agent calls in one message all see a clear queue. So, under the machine lock, after the machine ceiling and
  before the signals, a session's second or later agent is refused (`why 'burst'`) while the machine's recent
  admissions reach the core count. Recent admissions = reservations at most 120 s old + agents whose `started_at` is
  at most 120 s old, across every live session (dead sessions count nothing). Both count because a reservation lasts
  only until its SubagentStart, which replaces it with the agent, so pending alone would not hold a burst back. The
  cap is the gate's `cpus` seam (`opts.cpus ? opts.cpus() : os.cpus().length`), not the reading's cpu count.
  `machineCount` keeps its shape and gains an opt-in `withRecent` (`recent_total`). A busy machine lock skips the cap
  (fail open). `resources limits` prints `recent admissions: <p> of <c>`.
- **P-48 What `agents_total` reports.** `agents_total = running + room`, `room` 1 when every signal is clear at the
  reading, else 0, capped by an override `agents_total` (min). So `agents_total - running` is how many more the
  gate admits before it re-reads the signals: 1 or 0, and every session that runs none may still start its first.
  The signals are in the reason and in `inputs.backpressure`. A reader that enforces (the AOCore Node draft) should
  apply the signals live or read `backpressure_now` from `aof-tools resources limits --json`, not admit against the
  hourly record's number. Alternative: no number when clear (rejected: 96 told readers to admit against a finite
  `agents_total`).
- **P-49 Samples stay, information only.** `track-agents.js` keeps sampling into `history/agents-*.jsonl`;
  `limits.agent_bytes`, `inputs.agent_cost`, `inputs.jobs` and `inputs.free_for_agents` stay in the record as
  information; `default_agent_mem_gib` stays a setting for that line. The division by the cost goes, and the tests
  that pin it change as named, expected changes (98-03).
- **P-50 Compatibility.** `capacity.json` stays schema 1: every top-level, `limits` and `inputs` key of a 96 record is
  still written. `agents_per_session` keeps its formula. The busy/normal/idle state stays a label.

## TRDs

4 TRDs, one wave each, in a straight line (one executor at a time). Every TRD is `type: tdd`, starts from a test list
(happy, edge, failure), makes its fixture builders its own first task and carries a wrong-session isolation case.
Tests run on fake readings, fake queue and slot states, fake registries and a fake exec only; HOME is a temp dir under
`/private/tmp`. The gate changes before the capacity check, so every TRD ends green.

| Wave | TRD | Scope |
|---|---|---|
| 1 | 98-01 | the signals (pure), the pulse reading, the live queue and holders; fixtures |
| 2 | 98-02 | the gate admits by backpressure: floor, ceilings, burst cap, freshness, lock, refusal text; agents E2E |
| 3 | 98-03 | the capacity check reports backpressure; the per-agent division removed; named test changes |
| 4 | 98-04 | `resources limits` and doctor 40 explain the signals; docs, site, help, CHANGELOG, CLAUDE.md |

## Success criteria

1. The agent gate admits a new subagent when every backpressure signal is clear: no backlog in the heavy queue (waiters not above the heavy slots), memory pressure not critical, no swap being written out over the window, and the 1-minute load under the core count. It refuses with the signal that failed and its numbers when one is not.
2. Every session can always run at least 1 subagent, and a configured or override ceiling (`agents_total`, `max_agents_per_session`) still caps it.
3. The admission uses the freshest readings: the queue and the slot holders read live at the gate, memory and load from a light reading no older than the gate's freshness window (taken on the spot when older).
4. Per-agent memory samples stay recorded as information only; no limit divides by them. `agents_total` in capacity.json reports what the backpressure rule would admit now, with its reasons, and the schema only gains fields.
5. `resources limits` and the gate's refusal explain the signals in plain words, and the docs, CHANGELOG and CLAUDE.md describe the rule.

---
*Created: 2026-12-30 (auto-scaffold); rule, requirements and design calls by the planner from aoforge-claude#187 and Mark's 12-30 decision.*
