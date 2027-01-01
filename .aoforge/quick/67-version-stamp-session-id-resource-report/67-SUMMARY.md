---
quick: 67
title: "3.7.1 fixes: version stamp (#206), session id (#209), resource reports (#211), swap hold"
subsystem: resources, upgrade, work-ledger
tags: [aof-tools, resources, upgrade, work-ledger, hooks]
provides:
  - "An older engine never lowers a newer project's version stamp (#206)"
  - "A --session-id or AOFORGE_SESSION_ID that is not a UUID is refused with exit 2, never replaced (#209)"
  - "Stuck helpers re-checked against live processes before they are shown (#211 A)"
  - "The agents_total count says it is the check's; bare resources shows agents now (#211 B)"
  - "The early warning names a top job's session only while its slot still holds it (#211 C)"
  - "The heavy-job swap hold needs swap written out in the last 5 min"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/upgrade.cjs
    - plugins/aoforge/aoforge/bin/lib/upgrade-cli.cjs
    - plugins/aoforge/hooks/upgrade-project.js
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/hung.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/strain.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs
    - plugins/aoforge/hooks/route-results.js
    - plugins/aoforge/hooks/limit-heavy.js
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
    - CHANGELOG.md
    - docs/RESOURCES.md
    - docs/HOOKS-REFERENCE.md
key-decisions:
  - "#206: the stamp comparison is numeric per part (3.10.0 > 3.9.0); a newer project is reported as newer_project and nothing runs, not even the backup"
  - "#209: only the chosen sources (flag, AOFORGE_SESSION_ID) are refused; a non-UUID CLAUDE_CODE_SESSION_ID stays a warning"
  - "#211 B: the smallest truthful change is a label on the check's count ('0 running at the check 47m ago') plus the existing live 'agents now:' line in bare resources; agents_total itself stays the reading's sum"
  - "#211 C: a top job is kept only while its slot has a live holder with the same runner pid and session; a pre-3.7.1 notice (no slot or pid) is shown as written"
  - "Swap: a short-window reading (newest pulse 5 to 15 min older) with no growth clears the swap signal, the free-swap floor and the swap-used ceiling; no short reading keeps today's behaviour; the agent gate keeps the hourly window"
verification:
  tdd_evidence: true
  test_pairing: true
completed: 2027-01-01
---

# Quick 67: 3.7.1 fixes: version stamp, session id, resource reports, swap hold

**An older engine leaves a newer project alone (#206); a bad session id is refused, never replaced (#209); `resources`
and the early warning show stuck helpers, agents and top jobs as they are now (#211); and heavy jobs are held on swap
only while swap is still being written out.**

## Progress

- [x] Task 1: #206 version stamp — 89de1a9e (RED), 3b821000 (GREEN)
- [x] Task 2: #209 session id — 6a71b86d (RED), b1ba8b55 (GREEN)
- [x] Task 3: #211 part A, stuck helpers re-checked — a854c447 (RED), afb16808 (GREEN)
- [x] Task 4: #211 part B, agents count — 69777387 (RED), 215d2ff1 (GREEN)
- [x] Task 5: #211 part C, top job sessions — 52ff383e (RED), 5b2bfa8e (GREEN)
- [x] Task 6: swap hold needs recent evidence — 42df91cc (RED), bddd5601 (GREEN); resources limits: dcde0ca2 (RED), 937e7a3f (GREEN)
- [x] Task 7: CHANGELOG and docs — cac04d3c

## Accomplishments

- **#206.** `upgrade.cjs` gains `newerProject(stamp, engine)` (numeric per part). `check()` and `apply()` set
  `report.newer_project` and return before anything is considered, written or backed up. `upgrade-project.js` calls
  it after the fast path and sends one info notice (`upgrade-newer-project`): "AOForge did not upgrade this project:
  project is newer than this engine (X > Y); left as is. This session runs an older AOForge; restart it to load the
  current one." `aof-tools upgrade --raw` prints the same message.
- **#209.** `resolveIdentity` returns `refused: {source, value, message}` and no session for a non-UUID `--session-id`
  or `AOFORGE_SESSION_ID`, with no fallback to `CLAUDE_CODE_SESSION_ID`. `runUnguarded` returns exit 2 before any
  spawn; the CLI prints `error: --session-id="abc" refused: not a session UUID. Nothing was run; ...` and exits 2
  (`name` too). Identity warnings, which the CLI dropped, now go to stderr.
- **#211 A.** `hung.recheck(record, {procs, nowMs})` keeps only pids that are the same process now (present, started
  before the reading with 120 s slack, of the group's shape for its count), drops empty groups, sessions and stalled
  entries, and counts sessions by distinct session id. `hung.liveSummary` runs one `ps` (the existing HUNG_PS_ARGV,
  3 s timeout) through the exec seam and returns the re-checked summary, or null. `machineSummary` labels a reading
  older than the hourly check `(from a reading N min old)` and an unchecked one `(..., not re-checked)`.
  `resources` (bare, limits) use it; `takeNotice` re-checks at delivery (no `ps` under
  `AOFORGE_RESOURCES_NO_REFRESH=1` in either hook); bare `resources` renders the early warning without its stored
  count.
- **#211 B.** The `agents (machine)` line says `R running at the check Nm ago` (`at this reading` for an inline
  reading, `at this check` for `resources check`), and bare `resources` prints `agents now: N running across M
  session(s)[, K in this session]`, the agent gate's live count (`agents.machineCount`, read only), as `limits`
  already did.
- **#211 C.** `strain.topJobs` records each job's `slot` and runner `pid`. `strain.liveTopJobs(notice)` keeps a job
  only while its slot has a live holder with the same pid and session; the rest are counted, `(1 ended since the
  warning)` or `none still running (...)`. `takeNotice` and bare `resources` use it.
- **Swap hold.** `backpressure.cjs`: `pulse.json` keeps `recent`, the swap counters of the pulses of the last 20 min
  (at most 30; `{at, swapouts_bytes, used_bytes}`, no session). `recentSwap` compares the reading with the newest entry
  5 to 15 min older (swap-out counter, else used bytes). `swapRateSignal` is clear when the long-window rate is over
  the limit but the short window shows no growth: `swap written out earlier (1.1 GiB/h over 59m) but not in the last
  6m`. The free-swap floor follows the swap signal, and `swapUsedSignal` does not hold with no recent growth. No short
  reading: as before. `strain.judge` skips swap the same way. `resources limits` passes pulse.json's history read
  only (`history`), so `heavy jobs now` matches the runner.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: #206 | `heavy --light node --test upgrade.test.cjs hooks/upgrade-project.test.js upgrade-cli.test.cjs` | 0 | PASS (39 + 45 + 20) |
| 2: #209 | `heavy --light node --test work-ledger-client.test.cjs work-ledger-cli.test.cjs` (+ names, views, waits, explicit, hook, lifecycle, e2e) | 0 | PASS (43; 91 + 1 skipped real-binary e2e) |
| 3: #211 A | `heavy --light node --test hung.test.cjs resources-cli.test.cjs strain.test.cjs` + route-results, limit-heavy, doctor 45 | 0 | PASS (88; 69) |
| 4: #211 B | `heavy --light node --test resources-cli.test.cjs` | 0 | PASS (41) |
| 5: #211 C | `heavy --light node --test strain.test.cjs resources-cli.test.cjs route-results.test.js limit-heavy.test.js` | 0 | PASS (110) |
| 6: swap | `heavy --light node --test backpressure.test.cjs strain.test.cjs`; then resources-cli, runner, capacity; fixtures, paths, gate-agents, agents-cap e2e, hung | 0 | PASS (46; 188; 131) |
| 7: docs | `heavy --light node --test doc-refs.repo.test.cjs rename-guard.repo.test.cjs changelog.test.cjs hook-inventory.test.cjs` | 0 | PASS (51; 5) |
| merged tree | the 206/209 suites, state-digest, context-budget; the resource suites and hooks | 0 | PASS (166; 180) |

Every run used `~/.local/bin/heavy --light env HOME=/private/tmp/aof371-home TMPDIR=/private/tmp/aof371-tmp node
--test <files>`: fake ps, slot, agent and pulse fixtures, a temp HOME under /private/tmp, no full local suite.

## TDD Evidence

| Fix | RED (expected failure) | GREEN |
|---|---|---|
| #206 | 23b/23c and the hook case fail: the 3.5.0 stamp is rewritten to 3.4.0 | pass |
| #209 | 13, 13b, 7b, 7c fail: the bad flag falls back to CLAUDE_CODE_SESSION_ID and spawns | pass |
| #211 A | A1-A8 `hung.recheck is not a function`; A9-A11 show 3 sessions/9 and "115"; A12 renders the stored "13 sessions held 115" | pass |
| #211 B | B1: `agents_total 1: 0 running + 1 more` with no "at the check 47m ago" | pass (3 named changes: 6, 96-06 1, 96-06 8) |
| #211 C | C1 slot/pid undefined; C2 `liveTopJobs is not a function`; C3 names session aaaaaaaa for B's slot; test 6 missing slot/pid | pass |
| swap | swap 1, 2, 4, 5, 6 and 100-01 5 fail (no `recent`, no `readPulseCache` export, judge flags swap); swap 3 passes (today's behaviour) | pass |
| swap (limits) | swap 7: `held back ... swap written out at 1.1 GiB/h over 59m` | pass |

Wrong-session isolation tests: #209 13b (a bad flag beside a real CLAUDE_CODE_SESSION_ID writes nothing under
either), #211 A7 (B's gone helpers never change A's count; one id under two Claude pids is one session), A9 (B sees
none of its own), B1 (each session sees its own count), C1/C3 (A is never named for B's job in A's old slot), swap 4
(A's pulse and B's cache read give the same verdict; pulse.json names no session).

## Findings from the live machine (read only)

- **Part C root cause.** The real early-warning.json at 19:54:07Z named a `go test` of session ccb99104 "Aoforge
  session (2)". jobs-2027-01.jsonl shows that job (ccb99104, claude_pid 20420) ended at 19:54:13Z, six seconds later.
  Slot 1 was then held by pid 40001, session 2c0694bb (a `go test` in aodex, started 20:11:40Z). The notice's top jobs
  were a snapshot rendered for up to 30 minutes as if current. It was not an attribution bug: `topJobs` and
  `slots-view` both read `meta.session_id`.
- **"13 sessions held 115 stuck helpers" was stale, not doubled.** hung.json at 20:08:14Z had 3 sessions and 32 helpers
  (16, 12, 4), one row per session id. The notice's count came from an older reading (most likely the 19:08 check,
  about 46 minutes old when written). `count` counts flagged processes only; wrappers go in `pids`, so nothing was
  counted twice. Sessions are keyed by Claude pid, so the re-check now counts distinct session ids.

## Deviations from Plan

- **[Rule 2] NO_REFRESH in the delivering hooks.** `takeNotice` now runs one `ps`; `route-results.js` and
  `limit-heavy.js` pass `noRefresh` under `AOFORGE_RESOURCES_NO_REFRESH=1` (no `ps`; the summary says "not re-checked").
  Added to keep the spawned hook tests and the 100-06 19 promise (no ps under NO_REFRESH).
- **[Rule 2] `resources limits` reads the swap history.** Not asked for; without it `heavy jobs now` would say "held"
  while the runner admits. Read only (test swap 7 checks pulse.json's bytes are unchanged). Committed as its own
  RED/GREEN pair.
- **[Rule 2] The early warning's judge.** `strain.judge` skips the swap part with no recent growth, so the warning does
  not claim "swap written out" on the evidence the hold now rejects.
- **Part B choice.** The label plus the existing `agents now:` line, not a change to `agents_total` (the hourly sum
  stays as recorded; changing it would change the gate's ceiling arithmetic).
- **Legacy notice.** A notice written before this change (no slot or pid in its top jobs) is shown as written. It is
  at most 30 minutes old; dropping it would have needed churn in five hook tests for one half hour after the upgrade.
- **Not changed (off limits).** `lib/overlap/overlap-cli.cjs` and `owners.cjs` call `resolveIdentity({env, home})`;
  with a bad `AOFORGE_SESSION_ID` they now get no session instead of CLAUDE_CODE_SESSION_ID's. They belong to the
  aoforge-test session, so they were left alone; their tests were not run here.
- **The agent gate** (`evaluate`, gate-agents) keeps the hourly swap window; it passes no history. Left for a
  follow-up if wanted.
- **Merge of main.** aocyberai/main gained quick 65 (#207) during the run; merged into the branch (dc94b103, one
  CHANGELOG conflict resolved by keeping both entries) before the STATE row, and the suites re-run on the merged tree.
- **Quick number.** 67, as the coordinator said (65 and 66 are the aoforge-test session's).

## Issues Encountered

- The first `skill-active --start quick` landed in /Users/markemerson/Source/.aoforge (the session's directory); both
  markers are ended at the finish.
- A test redeclared `exec` in one scope (SyntaxError); renamed the new one `live`.

## User Setup Required

None.

## Self-Check: PASSED

The 15 task commits and the merge commit exist (`git rev-list --count --first-parent 99cd58fc..HEAD` is 16 before
the docs commit); every key file listed above is present.
