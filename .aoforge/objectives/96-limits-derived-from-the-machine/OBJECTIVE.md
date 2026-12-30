---
work: feature
---

# Limits derived from the machine

## Goal

Every resource limit comes from what this machine has and what jobs and agents measurably cost, never a fixed number: no built-in heavy cap, light slots from the remaining budget, one machine-wide agent budget shared across sessions in place of the per-session busy/normal/idle table, a measured per-agent cost, and an inline reading instead of fixed fallback limits (issue aoforge-claude#183, Mark 2026-12-29: "We shouldn't block to an arbitrary limit, we should accommodate the resources available on the machine").

Builds on objectives 93 and 95 (3.4.0, main 6620c022). Branch `feat/machine-derived-limits`. Replaces the interim
"one background subagent per session" working rule once it ships.

## The fixed numbers this replaces (3.4.0)

- `max_heavy_slots` 4 and `floor(cpus / 2)`: a cap on heavy slots whatever the memory budget allows.
- `light = heavy >= 3 ? 2 : 1`: a rule of thumb.
- Agents per session by a table: busy 1, normal 2, idle `max_agents_per_session` 3. Per session, so 6 sessions x 3
  agents is never checked against memory.
- No check, or one over 24 h old: heavy 2, light 1, agents 1.

## The rule after this objective

```
GiB = 2^30; total, avail, cpus from the reading
held      = RSS of the slot holders' process trees
job_mem   = {heavy, light}: p90 peak RSS of that kind in 14 days (n >= 5), else default_job_mem_gib (4, 1.5)
baseline  = max(0, total - avail - held);  reserve = max(reserve_fraction * total, reserve_min_gib)
budget    = total - baseline - reserve
penalty   = 1 when the 95-06 memory rule counts (warn with swap growing or free memory low, or swapping), else 0
heavy_mem = floor((budget - job_mem.light) / job_mem.heavy)
heavy     = clamp(heavy_mem - penalty, 1, cpus); min(heavy, max_heavy_slots) when that is set; critical pressure: 1
left      = budget - penalty * job_mem.heavy - heavy * job_mem.heavy
light     = clamp(floor(left / job_mem.light), 1, max(1, cpus - heavy)); critical pressure: 1
jobs      = max(held, sum over live holders of max(rss, admit))         running jobs at their admit size
cost      = p90 of per-agent samples in 14 days (n >= 5), else default_agent_mem_gib (1)
more      = floor((budget - penalty * job_mem.heavy - jobs) / cost);  critical pressure: min(more, 0)
agents_total = max(0, running agents at the reading + more)             machine-wide, every session's registry
agents_per_session = max(1, floor(agents_total / live sessions))        this session's share (compatibility)
gate      : allow when the session runs 0, or machine count < agents_total (and under a per-session ceiling, if any)
state     : busy / normal / idle, a label only
```

No check, or one over 24 h old: the runner, the agent gate and `resources limits` take the light reading on the spot
(the 93 probe, about 0.3 s) and write it as the capacity check. Fixed limits (heavy 2, light 1, 1 agent per session)
only when that reading fails or `AOFORGE_RESOURCES_NO_REFRESH=1` turns it off; they carry no `agents_total`, so the
gate admits per session, 1 each.

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-30 | Heavy slots are the memory budget divided by the measured heavy-job footprint, bounded by the CPU count; `max_heavy_slots` is an opt-in ceiling, unset by default; an override is clamped only to a configured ceiling. | 96-01 |
| RES-31 | Light slots come from the budget left after the heavy slots (and the memory held back under pressure) divided by the light-job footprint, bounded by the cores left after the heavy slots, at least 1. | 96-01 |
| RES-32 | The per-agent cost is learned from RSS samples of the session's Claude process tree (slot holders excluded) at SubagentStart and SubagentStop, kept in `history/agents-YYYY-MM.jsonl`, the p90 of 14 days once there are 5 samples, else `default_agent_mem_gib` (1 GiB). | 96-02 |
| RES-33 | The agent gate admits a subagent against one machine-wide total summed over every live session's registry (a registry whose Claude process is gone counts 0), every session keeps at least 1, under one machine lock that only its owner (pid + token) releases and that fails open on contention; the refusal names the machine count, this session's count, the limit and its reason. | 96-03 |
| RES-34 | The capacity check derives `agents_total` from the free budget after running jobs and the per-agent cost, plus the agents running at the reading; `agents_per_session` stays as the per-session share (additive schema); the busy/normal/idle state is a label only; `max_agents_per_session` is an opt-in per-session ceiling. | 96-04 |
| RES-35 | With no capacity check, or one over 24 h old, the runner, the agent gate and `resources limits` take a light reading on the spot; fixed limits only when it fails or is switched off; the gate starts the lazy refresh when the check is stale. | 96-05, 96-06 |
| RES-36 | `resources limits` explains every limit as arithmetic on the readings; `docs/RESOURCES.md`, the site guide, the references, help, CHANGELOG (Unreleased) and CLAUDE.md describe the new rule. | 96-06 |
| RES-37 | Wrong-session isolation in every TRD (one session's agents or samples never count as another's; the machine total sums all of them); tests never read the real machine, `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`. | 96-01..96-06 |

## Planner design calls (Mark may overrule)

- **P-30 CPU bound is the core count.** A heavy job keeps at least one core busy, so more heavy jobs than cores can
  only time-share: heavy <= cpus. 93's `floor(cpus / 2)` assumed two cores per job without measuring it, so it goes.
  Alternative: measure a job's cores (CPU time / wall time in the job record) and bound by cpus / measured cores, a
  follow-up.
- **P-31 Light comes after heavy.** Per success criterion 2, light gets the budget left after the heavy slots and the
  cores left after them (at least 1). On the 32 GiB Mac light is usually 1 now (93 gave 2 when heavy >= 3).
  Alternative: set aside two light jobs before the heavy slots.
- **P-32 Pressure holds back memory, not just a slot.** When the 95-06 rule counts, one heavy job's memory is taken
  off the budget, so light and agents do not grow when heavy loses its slot. Critical pressure: heavy 1, light 1, no
  agent beyond each session's first.
- **P-33 Agents subtract running jobs, not heavy slots.** Mark's direction ("free memory budget, after running jobs"):
  agents and jobs draw on one budget; a machine full of agents makes a heavy job wait at its memory admission rather
  than refusing agents. Alternative: subtract the heavy slots' memory too (fewer agents).
- **P-34 Running agents are inside the baseline.** `agents_total = running at the reading + floor(free / cost)`, so
  agents that end free room for new ones and the total does not double count them.
- **P-35 Per-agent cost sample.** `(tree RSS at SubagentStop - the session's tree RSS when its first running agent
  started) / agents running`, slot-holder subtrees excluded (job memory is counted in `held`). Taken only when
  Claude Code sets `CLAUDE_PID` in the hook (2.1.214+) and `~/.claude/sessions/<pid>.json`, when present, names the
  same session. Default 1 GiB until 5 samples: Claude session trees measured 300-500 MiB on 12-29, so one agent
  costs less and 1 GiB is cautious.
- **P-36 `agents_per_session` is a share, not a gate.** `max(1, floor(agents_total / live sessions))` in
  `capacity.json` for compatibility (the AOCore Node's draft N1-N6 may read it); the gate never holds a session to
  it. An override `agents_per_session=N` and a configured `max_agents_per_session` are per-session ceilings; a new
  override key `agents_total` sets the machine total.
- **P-37 Dead sessions count 0.** A registry whose recorded Claude pid is gone is skipped machine-wide (never
  written), or a crashed session would hold the machine total for the 180-minute transcript-staleness window.
- **P-38 The inline reading is a light check.** `runCheck` light, written to `capacity.json` and history, so the next
  caller finds it fresh. Doctor and `resources slots` only read. `AOFORGE_RESOURCES_NO_REFRESH=1` (the test switch
  for the lazy refresh) turns it off too.
- **P-39 Compatibility.** `capacity.json` stays schema 1 and only gains fields (`limits.agents_total`,
  `limits.agent_bytes`, `inputs.agents`, `inputs.agent_cost`, `reading.agents`). A 3.4.0 file without `agents_total`
  is gated per session as before until the next check rewrites it.

## TRDs

6 TRDs, one wave each (one executor at a time, the machine limit). Every TRD is `type: tdd`, starts from a test list
(happy, edge, failure), makes its fixture builders its own first task and carries a wrong-session isolation case.
Tests run on fake readings, fake `ps` trees, fake registries and fake samples only; HOME is a temp dir under
`/private/tmp`.

| Wave | TRD | Scope |
|---|---|---|
| 1 | 96-01 | heavy without a cap (cpus bound, opt-in ceiling), light from the budget left |
| 2 | 96-02 | per-agent cost: RSS samples at agent start and stop, `agents` history, p90 or default |
| 3 | 96-03 | the gate admits against the machine total across every session's registry |
| 4 | 96-04 | the check derives `agents_total` and the share; state a label; agents E2E |
| 5 | 96-05 | an inline light reading in place of fixed fallback limits |
| 6 | 96-06 | `resources limits` arithmetic; docs, site guide, help, CHANGELOG, CLAUDE.md, full suite |

## Success criteria

1. With no `max_heavy_slots` configured, heavy slots are the memory budget divided by the measured heavy-job footprint, bounded only by the CPU count; a configured cap is honored as an opt-in ceiling.
2. Light slots are worked out from the budget left after the heavy slots and the light-job footprint, bounded by the CPU count, at least 1.
3. Subagents are admitted against one machine-wide budget (free budget after running jobs divided by the measured per-agent cost), shared across every session, with at least 1 per session; the busy/normal/idle state is a label only.
4. The per-agent cost is learned from the session's process memory around agent starts and stops, with a stated default until it has samples.
5. With no capacity check, or one over 24 hours old, the limits come from a light reading taken on the spot (about 0.3 s), not from fixed numbers.
6. `resources limits` explains each limit as arithmetic on the readings, and the docs, CHANGELOG and CLAUDE.md describe the new rule.

---
*Created: 2026-12-29 (auto-scaffold); requirements, rule and design calls by the planner from aoforge-claude#183.*
