---
objective: 96-limits-derived-from-the-machine
job: "03"
subsystem: resources
tags: [node, resources, agents, hooks, locking]
requires:
  - objective: 96-02
    provides: "registry claude_pid, agentRegistry/writeAgentRegistry fixtures, stuck.readClaudeSession"
provides: ["machine-wide agent admission across every live session's registry", "an owned lock with pid and token"]
affects: [resources, gate-agents]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/owned-lock.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/owned-lock.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/resources/agents.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
    - plugins/aoforge/hooks/gate-agents.js
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
key-decisions:
  - "The machine rule is chosen by the capacity record alone: agents_total finite gives the machine rule; without it the per-session path runs and never takes the machine lock"
  - "agents/machine.lock is an owned lock (pid + token, wx create): a dead owner is taken over at once, a live one only after 60 s with the same token on two reads; removals move aside and check the token"
  - "A busy machine lock (500 ms) admits the call with the session's own reservation and one stderr line: one more fail-open path"
requirements-completed: [RES-33, RES-37]
verification:
  gates_defined: 2
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 33min
completed: 2026-12-29
---

# Objective 96 TRD 03: The agent gate admits against the machine, not the session Summary

## Progress
- [x] Task 1: Fixtures: several sessions' registries, lock files, a lock race — 137a8719
- [x] Task 2: An owned lock: pid and token, safe takeover, release by token — bfc8c10e
- [x] Task 3: machineCount across every session, read only, and the reading's agent count — cc6946f3
- [x] Task 4: Machine-wide admit, the gate's refusals and the lock-busy path — 978b9e0e

**With a capacity record that carries `agents_total`, the agent gate counts every live session's agents and reservations (other sessions' registries read only, under an owned pid-and-token `agents/machine.lock`), keeps every session's first agent, and treats an override `agents_per_session` as a ceiling; without `agents_total` it gates per session exactly as before.**

## Performance

- Duration: 33 min (18:45 to 19:18, of which the full suite took 21.5 min)
- Tasks: 4/4, 8 task commits
- Files modified: 10 (2 new)

## Accomplishments

- `resources/owned-lock.cjs` (new): `acquire(file, {pid, token, isAlive, now, sleepSync, fs, liveStaleMs, retryMs, giveUpMs})` creates `{"pid","token","at"}` with `wx`; a dead owner's lock is taken over at once, a live one only when the same token was read twice in one call and the lock is over 60 s old; every removal moves the file aside under a unique name and removes it only when it still carries the judged token, else puts it back with a hard link; `release()` checks the token first. `LockTimeout {holder, waitedMs}` after 500 ms. The header states the guarantees and the one remaining gap (a third waiter between a mistaken move and its restore).
- `agents.cjs`: the liveness rule factored into `agentGone` / `pendingLive` (used by `liveCount`, `admit` and the new counter); `machineCount({paths, fs, now, isAlive, staleMinutes, skipSession})` -> `{total, by_session, sessions, dead, unreadable}`, read only; `liveSessionCount({paths, fs, isAlive})`; `admit` with a finite `machineLimit` takes the machine lock, then the session lock, and returns `{allowed, count, machine, sessions, machineLimit, ceiling, why}`. Without `machineLimit` the old path runs, with no machine lock.
- `probe.cjs`: `readLight` gains an `agents` step after the queue (`{running, by_session, sessions, dead}`); a failure is one `errors` entry and the reading completes. New `isAlive` seam in `withDefaults`.
- `gate-agents.js`: `machineLimit = rc.limits.agents_total` when finite, the ceiling from an unexpired override, `claudePid` from `env.CLAUDE_PID`, seams `isAlive` and `sleepSync`; the machine and ceiling refusals; on `LockTimeout` the call is admitted with this session's reservation and one stderr line. Header decision order updated.
- Fixtures: `SESSION_C`, `sessionsWithAgents`, `lockFile`, `lockRaceScript`, `reading().agents`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures | `~/.local/bin/heavy --light node --test .../resource-fixtures.test.cjs .../agents.test.cjs` | 0 | PASS |
| 2: Owned lock | `~/.local/bin/heavy --light node --test .../owned-lock.test.cjs` (7 tests) | 0 | PASS |
| 3: machineCount and the reading | `~/.local/bin/heavy --light node --test .../agents.test.cjs .../probe.test.cjs .../capacity.test.cjs` (65 tests) | 0 | PASS |
| 4: Machine admit and the gate | `~/.local/bin/heavy --light node --test agents.test.cjs gate-agents.test.js agents-cap.e2e.test.js track-agents.test.js owned-lock.test.cjs probe.test.cjs` (71 tests) | 0 | PASS |

## Task Commits

| Task | Commits | Type |
|---|---|---|
| 1 | d873bd08 (RED), 137a8719 (GREEN) | test, feat |
| 2 | 563de67c (RED), bfc8c10e (GREEN) | test, feat |
| 3 | 21eba673 (RED), cc6946f3 (GREEN) | test, feat |
| 4 | 4cad1ce0 (RED), 978b9e0e (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (focused) | `~/.local/bin/heavy --light node --test owned-lock agents probe gate-agents agents-cap.e2e` (and track-agents) | 0 | PASS |
| test (full) | `~/.local/bin/heavy npm test` (5-min load 4.94 at the start; 16600 tests, 16500 pass, 14 fail, 86 skipped, 21.5 min) | 1 | PASS (known base failures only) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 96-03 F1 | `node --test resource-fixtures.test.cjs` (no `sessionsWithAgents`) | 1 | FAIL (correct) |
| RED 9a | `node --test owned-lock.test.cjs` (module missing) | 1 | FAIL (correct) |
| RED 9b | same file: LockTimeout instead of a takeover of a dead holder | 1 | FAIL (correct) |
| GREEN 9a-9d | same file, after the dead-owner takeover | 0 | PASS (correct) |
| RED 9e | `--test-name-pattern=9e`: LockTimeout on a hung holder | 1 | FAIL (correct) |
| GREEN 9a-9e | same file, after the two-reads rule | 0 | PASS (correct) |
| GREEN 9f, 9g | passed on first run (guards of the move-aside design written for 9b-9e) | 0 | PASS |
| RED 1 | `agents.test.cjs --test-name-pattern=96-03`: `machineCount is not a function` | 1 | FAIL (correct) |
| GREEN 1 (+ old 1-8) | `agents.test.cjs` | 0 | PASS (correct) |
| GREEN 2-4 | passed on first run (guards: read only, edges, unreadable) | 0 | PASS |
| RED 13 | `liveSessionCount is not a function` | 1 | FAIL (correct) |
| RED probe 13, 14 | `reading.agents` undefined | 1 | FAIL (correct) |
| GREEN 13, 14 | agents + probe + capacity (65 tests) | 0 | PASS (correct) |
| RED 5 | `admit` returns no `machine`/`why` | 1 | FAIL (correct) |
| GREEN 5-8 | `agents.test.cjs` (19 tests) | 0 | PASS (correct) |
| RED gate 10 | per-session text instead of the machine text | 1 | FAIL (correct) |
| GREEN gate 10 | `gate-agents.test.js` (9 tests) | 0 | PASS (correct) |
| RED gate 11, 12, 15 | run against the committed (old) gate-agents.js: per-session text, per-session text, no stderr line | 1 | FAIL (correct) |
| GREEN gate 10-12, 15 | new gate-agents.js | 0 | PASS (correct) |

Case 9g: 10 rounds, 4 log lines each (enter/exit per child), never two `enter` lines without an `exit` between, each child held once per round, no lock or `*.aside` left.

Case 10 refusal (exact, `HH:MM` local): `AOForge agent limit: the machine already runs 3 subagent(s) across 2 session(s), 1 of them in this session; the machine limit is 3 (capacity check at HH:MM: busy, agents_total 3: free 3.2 GiB (budget 3.2 - 0.0 running jobs) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 3 more + 0 running). Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this session. See why: node ~/.claude/aoforge/bin/aof-tools.cjs resources limits`

Case 15 stderr (exact): `[aoforge] gate-agents: the machine agent lock is busy (held by pid <B's claude pid> for 500 ms); admitted without the machine count`

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 8/8 (machine count read only and skipping dead sessions; the reading's `agents`; the owned lock's takeover and release rules; machine-wide admit with first-agent and ceiling; the machine, ceiling and lock-busy texts; the per-session path unchanged without `agents_total`)
- `rg -n "rmdirSync|rmSync|unlinkSync" owned-lock.cjs`: three `unlinkSync(aside)` lines only, all on the moved-aside file
- No `machine.lock*` file is left after any agents or gate case (asserted); the lock-busy case leaves only the holder's own lock, bytes unchanged
- Every case runs on temp homes from `fx.makeResourceHome()`; in-process gate calls pass `env: {}`; the 9g children get `env {PATH}` only
- Gate failures: the known base ones only. aoforge-watch 7 (the daemon never writes its pid file without node-pty: foreground, start-refuses, stale-pid, 1, 1b, C-1, C-2), handoff-e2e 6 (same cause), and roadmap-reconcile E2E1, which fails while this TRD's SUMMARY has every item ticked and ROADMAP.md does not yet; rerun alone after `trd finalize` (see below). CLI1 did not fail this time.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/owned-lock.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/resources/owned-lock.test.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/resources/agents.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/agents.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/probe.cjs`
- `plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs`
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs`
- `plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs`
- `plugins/aoforge/hooks/gate-agents.js`
- `plugins/aoforge/hooks/gate-agents.test.js`

## Decisions Made

- The machine rule is chosen by the capacity record alone: `agents_total` finite -> machine rule; absent (3.4.0 records, the 24 h default) -> per-session path with no machine lock.
- A registry with no `claude_pid` counts as live (written before 96-02); an unparsable one is named in `unreadable` and skipped; a `*.json` whose `session_id` differs from its name is not a registry and is ignored.
- `liveSessionCount` and `readAgents` require `stuck.cjs`/`agents.cjs` lazily to avoid the `agents -> stuck -> probe -> agents` require cycle.
- `capacityLine(rc, key)` quotes the reason of the rule's own limit and appends an override only for that limit, so the per-session text is byte for byte as before.
- In the machine refusal, `sessions` counts the other live sessions with agents plus this session when it runs any.

## Deviations from Plan

### Notes

**1. [Note] Probe case 13 was red between Task 1 and Task 3.** Task 1 added `agents` to `fx.reading()`, so probe case 13 (light reading keys equal the canonical keys) failed until Task 3 added the agents step. It went GREEN in cc6946f3, as the TRD planned.

**2. [Note] Gate cases 11, 12 and 15 were written after the gate code.** The gate change for case 10 already carried the ceiling and lock-busy paths. To keep RED evidence, the three cases were run against the committed gate-agents.js (put back from HEAD, then the new file restored): all three failed, then passed on the new file.

**3. [Note] Cases 9f, 9g and 2-4 passed on their first run.** They guard properties of code written for the cases before them (the move-aside takeover, read-only counting); no code was added for them.

## Issues Encountered

- The full-suite script under `/private/tmp` was not executable (exit 126 on the first launch); it was run with `bash` instead.

## User Setup Required

None.

## Next Objective Readiness

96-04 derives `agents_total` in the capacity check (from `reading.agents` and 96-02's per-agent cost); until then no real capacity record carries it, so the gate stays on the per-session path on real machines.

## Self-Check: PASSED

- FOUND: owned-lock.cjs, owned-lock.test.cjs
- FOUND: d873bd08, 137a8719, 563de67c, bfc8c10e, 21eba673, cc6946f3, 4cad1ce0, 978b9e0e
