---
objective: 96-limits-derived-from-the-machine
verified: 2026-12-29T00:00:00Z
status: passed
score: 6/6 must-haves verified
---

# Objective 96: Limits derived from the machine Verification Report

**Objective Goal:** Every resource limit comes from what this machine has and what jobs and agents measurably cost, never a fixed number: no built-in heavy cap, light slots from the remaining budget, one machine-wide agent budget shared across sessions, a measured per-agent cost, and an inline reading instead of fixed fallback limits.
**Verified:** 2026-12-29
**Status:** passed
**Re-verification:** No, this is the first verification.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | Heavy = memory budget / heavy footprint, bounded only by cpus; `max_heavy_slots` an opt-in ceiling | VERIFIED | `paths.cjs:28` `max_heavy_slots: null` (was 4); `capacity.cjs:196-216` `clamp(heavyRaw - penalty, 1, cpus)`, and `min(heavy, ceiling)` only for an integer >= 1 (`ceilingOf`, :121). `applyOverride` clamps only to a configured ceiling (:132-147). The `floor(cpus/2)` and 4 caps are gone. |
| 2 | Light comes from the budget left after heavy and the light footprint, bounded by cpus, at least 1 | VERIFIED | `capacity.cjs:234-249`: `left = budget - heldBack - heavy*heavyMem`, `clamp(floor(left/light), 1, max(1, cpus-heavy))`. The old `heavy >= 3 ? 2 : 1` rule is gone. |
| 3 | One machine-wide agent budget across sessions, at least 1 per session; the state is a label only | VERIFIED | `capacity.cjs:276-317` sets agents_total = running + floor((budget - heldBack - jobs at admit size)/agent cost). The share is `max(1, floor(total/sessions))` and nothing reads the state. `agents.cjs admitMachine` (:363-403) admits when `own === 0 \|\| (machine < machineLimit && own < ceiling)` under `agents/machine.lock`. `machineCount` (:439-483) is read-only, sums every registry and counts a registry with a dead `claude_pid` as 0. `gate-agents.js:150-158` wires it. |
| 4 | Per-agent cost comes from session process memory at agent start/stop, with a stated default | VERIFIED | `track-agents.js` samples the CLAUDE_PID tree with `agent-cost.takeSample` (slot holders excluded, the other session's pid rejected) and writes the `agents` history. `perAgentBytes = (tree - rss_base)/running`. `agentCost` uses the p90 of 14 days once n >= 5, else `default_agent_mem_gib: 1`. `runCheck` feeds `agentCostStats` into `deriveLimits` (`capacity.cjs:482-486`). |
| 5 | No check, or one over 24 h old, means a light reading on the spot instead of fixed numbers | VERIFIED | `readCapacity({inline:true})` (`capacity.cjs:525-548`) runs `runCheck({kind:'light'})` and writes it. Callers: the runner (`runner.cjs` capOpts), the gate (`gate-agents.js:126`), `resources limits` and bare `resources`. The fixed fallback applies only when the reading is off or fails, and the reason is shown. Live run against a temp HOME: "took a light reading now (97 ms)". With `AOFORGE_RESOURCES_NO_REFRESH=1`: "no capacity check and no reading (off); fixed fallback...". |
| 6 | `resources limits` shows the arithmetic; docs, CHANGELOG and CLAUDE.md describe the rule | VERIFIED | Live output: `heavy_slots 2: budget 10.6 GiB (32.0 total - 16.6 baseline - 4.8 reserve) - 1.5 light = 9.1 / 4.0 per heavy job = 2; at most 10 cpus`, then the light, agents_total, agents_per_session and state lines with their arithmetic, plus agents now, agent cost and samples. These describe the new rule: CHANGELOG [Unreleased], CLAUDE.md hook lines, docs/RESOURCES.md, HOOKS/AOF-TOOLS references, help.cjs, and the site guide and gates page. |

**Score:** 6/6 truths verified

### Focus checks requested

| Check | Result | Evidence |
|---|---|---|
| No fixed number left where a machine-derived one is required | PASS | grep finds no `max_heavy_slots: 4`, `max_agents_per_session: 3` or busy/normal/idle table in non-test code. The only fixed numbers left are stated defaults: `DEFAULT_LIMITS` (2/1/1), used only when the reading is off or fails; `default_job_mem_gib` and `default_agent_mem_gib`, used until there are 5 samples; and the install-heavy shim's `HEAVY_SLOTS:-2` fallback. |
| Owned machine lock: exclusive create, token-checked takeover and release | PASS | `owned-lock.cjs`: `writeFileSync(file, body, {flag:'wx'})`. A takeover happens only for a dead pid, or for the same identity seen twice and older than 60 s. `moveAside` renames to a unique aside file, re-checks the token, and puts back a lock that is not its own with `linkSync`. `release` checks the token before and after the move. Tests 9a-9g pass, including a race between two real processes over 10 rounds with no overlap. The one remaining gap (a third waiter) is documented in the code, with an impact of one extra agent. |
| Gate fails open on lock contention, with a reason | PASS | `gate-agents.js:159-171`: on `LockTimeout` the gate keeps this session's reservation and allows the call. The stderr line `[aoforge] gate-agents: the machine agent lock is busy (held by pid N for M ms); admitted without the machine count` gives the reason. Any other error also fails open, with `gate-agents skipped: <msg>`. |
| Inline reading when no check exists | PASS | Covered by truth 5. The runner, the gate and the CLI all pass `inline: true`. Doctor 40 and the slots view do not take a reading, by design. |
| `resources limits` shows the arithmetic | PASS | Covered by truth 6 (live output). |

### Required Artifacts

| Artifact | Status | Details |
|---|---|---|
| `resources/capacity.cjs` | VERIFIED | deriveLimits, applyOverride, readCapacity inline, runCheck agentStats |
| `resources/paths.cjs` | VERIFIED | null ceilings, default_agent_mem_gib 1 |
| `resources/owned-lock.cjs` | VERIFIED | new, used by agents.admitMachine |
| `resources/agents.cjs` | VERIFIED | admitMachine, machineCount, liveSessionCount, claude_pid, rss_base |
| `resources/agent-cost.cjs` | VERIFIED | takeSample, perAgentBytes, agentCostStats, agentCost; used by track-agents, capacity and the CLI |
| `resources/probe.cjs` | VERIFIED | reading.agents from machineCount and liveSessionCount |
| `resources/runner.cjs` | VERIFIED | inline readCapacity, `fixed fallback (<why>)` |
| `resources/resources-cli.cjs` | VERIFIED | limit lines with reasons, agents now, cost, samples, inline |
| `hooks/gate-agents.js` | VERIFIED | machine rule, ceilings, lock-busy fail-open, inline reading, lazy refresh when stale |
| `hooks/track-agents.js` | VERIFIED | samples at start and stop, history `agents` stream |
| `history.cjs` | VERIFIED | `agents` stream added |

### Key Link Verification

The TRD key_links are written as prose, so `verify key-links` reported "Source file not found". Each one was checked by hand:

| From | To | Status |
|---|---|---|
| deriveLimits | reading.cpu.count (heavy and light bounds) | WIRED (:201, :216, :237) |
| applyOverride | config.max_heavy_slots | WIRED (ceilingOf) |
| track-agents | agent-cost.takeSample, agents.onStart/onStop, appendHistory('agents') | WIRED |
| agents.onStart | registry rss_base | WIRED |
| gate-agents | agents.admit, then admitMachine, then owned-lock.acquire | WIRED |
| probe readLight | agents.machineCount, giving reading.agents | WIRED |
| runCheck | agentCostStats(readHistory('agents')), then deriveLimits | WIRED |
| runner, gate and CLI | readCapacity({inline:true}) | WIRED |

### Requirements Coverage

| Requirement | Status | Evidence |
|---|---|---|
| RES-30 | SATISFIED | truth 1 |
| RES-31 | SATISFIED | truth 2 |
| RES-32 | SATISFIED | truth 4 |
| RES-33 | SATISFIED | truth 3, lock and fail-open checks |
| RES-34 | SATISFIED | truth 3; additive schema (`agents_total`, `agent_bytes`); `max_agents_per_session` is an opt-in ceiling in the gate and the share |
| RES-35 | SATISFIED | truth 5 |
| RES-36 | SATISFIED | truth 6 |
| RES-37 | SATISFIED | The tests use injected seams and a temp HOME. The wrong-session cases (another session's CLAUDE_PID is rejected, other registries are read only and summed) pass. |

No requirement is orphaned.

### Tests run

Each file ran under `heavy --light`, with HOME set to `/private/tmp/v96home` and `AOFORGE_RESOURCES_NO_REFRESH=1`:
- owned-lock, capacity, agents, agent-cost: 88/88 pass
- gate-agents, track-agents, agents-cap.e2e, resources-cli, runner, probe, doctor 40, paths, resource-fixtures: 158/158 pass

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| resources-cli.cjs | agentCostLine | Hard-codes `default 1 GiB` in the text, although the bytes value is correct and comes from config | Info | Wrong label only when `default_agent_mem_gib` is configured to another value. capacity.cjs's own reason prints the right value. |
| hooks/gate-agents.js | 12 | Header comment still says the per-session rule gives "1 when the machine is busy, more when it is idle" | Info | Stale comment. The state no longer drives the limit. |

No TODO, FIXME or placeholder markers in the changed source files.

### Functional Verification

`aof-tools resources limits` was run against a temp HOME (the temp home's state, the real machine's readings), with the inline reading both on and off. Both outputs are quoted above. No UI is involved.

### Human Verification Required

None.

### Gaps Summary

There are no gaps. Two info-level wording issues are noted above: the CLI's hard-coded "default 1 GiB" label and a stale header comment in gate-agents.js. Neither affects behavior.

---

_Verified: 2026-12-29_
_Verifier: Claude (verifier)_
