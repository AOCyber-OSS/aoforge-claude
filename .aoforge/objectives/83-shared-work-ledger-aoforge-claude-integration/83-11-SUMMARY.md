---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "11"
subsystem: work-ledger
tags: [node, cli, work-ledger]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake and builders; 83-02 client run (passthrough) and renderers; 83-03 VERBS and cmdLedgerRoute"
provides:
  - "VERBS rows heartbeat (passthroughWhen --every), submit, withdraw, bump, pair, hold, decide (subjectAt 1), queue, footprint"
  - "renderClaimable, renderOverlaps, renderBeat, renderRequest, renderDecision, renderQueue, renderFootprint; CI suffix and ci: line; lane claim, takeover, pinged and heartbeat-hint lines; operator-required, not-orchestrator, gates-stale, gates-red, barrier-not-alone fixes"
  - "fixture builders operator, laneClaimView, runView, overlapView, okHeartbeat, request, okRequest, okDecide, candidate, laneRow, queueLane, okQueue, footprintObj, okFootprint, gatesFile, with 18 CONTRACT_ASSUMPTIONS entries"
affects: [83-10, 83-12, 83-13]
tech-stack:
  added: []
  patterns:
    - "a long-running binary loop runs through the client's passthrough mode: flags as typed, no --json, stdio inherited, no client timeout; the exit code is the binary's"
    - "Claimable now is what core calls stale, printed first; the client computes no staleness, overdue, overlap or order"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs
key-decisions:
  - "Takeover hints keep core's word order (--takeover --operator <human> --reason \"<why>\", service/board.go takeoverCommand), not the TRD's operator-last order, so the client's hint and core's queue takeover command read the same"
  - "heartbeat --every is the binary's own loop through 83-02's passthrough; the client never loops, sleeps, times out or handles signals (core 01-14 built: --every D, --while-pid N defaulting to CLAUDE_PID, --keys GLOB)"
  - "A not-orchestrator refusal points at queue --lane <K> when --lane was typed, else queue --pr <PR>: core's refusal carries no lane key"
requirements-completed: [WLC-09]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 35min
completed: 2026-12-22
---

# Objective 83 TRD 11: lane claims and queue requests Summary

**`aof-tools ledger` now covers core contract 1.1's lane verbs. That means lane claims with a human operator, Claimable now, CI running or OVERDUE, and overlaps at claim time. It also means the lane heartbeat, which runs as the binary's own `--every` loop in passthrough; queue requests (submit, withdraw, bump, pair, hold); the orchestrator's `decide`; and the `queue` and `footprint` reads. All of it is printed as core decided it.**

## Performance

- Duration: about 35 min (19:13 to 19:48 local, 2026-12-22)
- Tasks: 3 of 3
- Files: 2 created, 9 modified

## Progress
- [x] Task 1: Orchestration fixture builders in core 1.1's shapes (rows F1-F6) — 2409a0cc
- [x] Task 2: Lane claims, takeover hints, Claimable now, CI, and the heartbeat passthrough (rows L1-L15, R1-R2) — 87d3844e
- [x] Task 3: Requests, decisions, gates refusals, queue and footprint (rows L16-L26, R3) — f048f1af

## Accomplishments

- **Lane claims.**
  - A won lane claim prints `claimed <core's key> (operator <h>; lease until <t>)`. For a `lane:` or `train:` key it adds `keep the lane live: run in the background: aof-tools ledger heartbeat --every 5m --keys 'lane:*'`.
  - A takeover prints `took over <key> from <previous> (operator ...; ...)`, then the `pinged` line.
  - Overlaps print after the claim line.
  - `operator-required` gives the exact claim command. `already-owned` on a lane adds `see who operates it: aof-tools ledger queue --lane <key>`.
  - The client never adds `--operator` and never rewrites a short key.
- **Claimable now.** `renderList` prints core's stale items and stale resource claims first, each with its holder, the operator (lanes) and the last heartbeat. Each gets a takeover command, and only `lane:` and `train:` keys name `--operator <human>`. Live items keep 83-02's line format exactly.
- **CI.** An item's `run` (or a test-run's own `expected_end` and `overdue`) adds ` · CI running until <t>` or ` · CI OVERDUE: no result by <t> (not passed)`. `show` adds a `ci:` line. Overdue is core's flag, and a run is never shown as passed.
- **Heartbeat.**
  - Without `--every`, one beat goes through `renderBeat`: renewed keys, lost claims (`no longer yours (now <owner or nobody>)`) and failed renewals.
  - With `--every`, the client makes one `run('heartbeat', forward, {passthrough: true, needsIdentity: true})` call:
    - `--every`, `--keys` and `--while-pid` are forwarded as typed;
    - no `--json`, stdio inherited, no client timeout;
    - the exit code is the binary's.
  - Only a failure of the client itself (no identity, no binary, the handshake) prints anything more.
- **Requests.**
  - `submit` (the gates path is forwarded and never opened), `withdraw` (no flags), `bump`, `pair` (two PRs in order) and `hold` print the request line and who decides it:
    - `; orchestrator <h> (operator <o>) decides`;
    - `, but its lane claim is stale`;
    - or that no orchestrator holds the lane, with the claim command.
  - Then core's overlaps and warnings.
  - `gates-stale` gives the re-run line, `gates-red` gives `failing: ...`, and `barrier-not-alone` gives `barriers: ...`.
  - A request verb's `already-owned` gives no takeover hint.
- **Decisions.**
  - `decide <op> <PR>...` forwards the op unchecked, and core's exit 2 names the ops it has.
  - It prints `decided <op> <pr> (<id>)[, position N][, answering ...]`.
  - `not-orchestrator` gives the request hint, the queue pointer and `Your change was not written.`
- **Reads.**
  - `queue` prints, in order:
    - `INCOMPLETE: could not read ...` first, if any;
    - `nothing recorded for <pr>`, if so;
    - one block per lane in core's order. Each starts with a header by core's status (live, overdue with core's takeover command, unclaimed with core's claim command, unknown). Then come the candidates, open batches, pending, unanswered and withdrawals, with `none.` for an empty list;
    - `no laned repos.` only when there is nothing else to show.
  - `footprint` prints core's footprint lines, with `none` for an empty list.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixture builders | `node --test work-ledger-fixtures.test.cjs` (HOME/TMPDIR under the scratchpad) | 0 | PASS (83-01's rows plus F1-F6) |
| 2: Lane claims, heartbeat | `node --test work-ledger-cli.lanes.test.cjs work-ledger-render.lanes.test.cjs work-ledger-cli.test.cjs work-ledger-render.test.cjs help.test.cjs flag-guard-cli.test.cjs flag-spec.repo.test.cjs dispatch-completeness.test.cjs` (plus views, client, tui) | 0 | PASS |
| 3: Requests, decisions, reads | the same set plus work-ledger-fixtures.test.cjs | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 46ff1d69 | test (F1-F6) |
| 1 GREEN | 2409a0cc | feat |
| 2 RED | 5d7cfa3a | test (L1-L15, R1-R2) |
| 2 GREEN | 87d3844e | feat |
| 3 RED | c83ff0f3 | test (L15b, L16-L26, R3) |
| 3 GREEN | f048f1af | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | the Task 2 and Task 3 verify sets above, each through `heavy --light`; the full `npm test` result is in the wave report | 0 | PASS (affected suites) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (F1-F6) | `node --test work-ledger-fixtures.test.cjs` | 1 (`fx.laneClaimView is not a function`, one per row) | FAIL (correct) |
| GREEN (F1-F6) | same | 0 | PASS (correct) |
| RED (L1-L15, R1-R2) | `node --test work-ledger-cli.lanes.test.cjs work-ledger-render.lanes.test.cjs` | 1 (every row but L6) | FAIL (correct) |
| GREEN (L1-L15, R1-R2) | the Task 2 set | 0 | PASS (correct) |
| RED (L15b, L16-L26, R3) | the two lanes files | 1 (13 rows) | FAIL (correct) |
| GREEN (L15b, L16-L26, R3) | the Task 3 set | 0 | PASS (correct) |

L6 (a task takeover hint names no operator) passed at RED. It holds behavior that 83-02 already had and that this TRD's lane change must not break.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6 of 6:
  - lane claim and operator-required: L1-L3;
  - wrong holder and owner, one call each: L4, L19-L21, L23;
  - requests and gates refusals: L16-L18, L21;
  - decide unchecked; queue and footprint printed as given; incomplete never empty: L22, L24-L26;
  - Claimable first, the operator hint only for lane and train, OVERDUE never passed: L7-L9;
  - heartbeat passthrough with no client loop or timeout: L11-L14.
- `rg -n -e 'Date\.now' -e 'new Date\(' work-ledger-render.cjs` finds nothing.
- `rg -n -e "'--auto'" -e "'--operator-evidence'" -e "'--quote'" flag-spec.cjs` finds nothing.
- `rg -n "readFileSync|setTimeout|setInterval|process\.on\(" work-ledger-cli.cjs` finds nothing.
- Gate failures: None.

## CONTRACT_ASSUMPTIONS added (all `confirmed`, against core `feat/workledger-obj1` on 2026-12-22)

lane claim view, operator, run view, overlap view, heartbeat, request, request event, decide, candidate, queue, queue lane, lane row, pending, withdrawal, footprint, footprint object, gates file, refusal orchestration extras (18 entries). Each names its protocol.md section or Go file.

**Differences from the TRD's gotchas table (core wins):**
1. Core's footprint has an optional `migrations` list (03-02), absent when empty. The builder leaves it out, and the renderer does not print it.
2. Core's own lane takeover command is `aoforge-ledger claim <key> --takeover --operator <human> --reason "<why>"`. The client's hints use the same order, not the gotchas' operator-last order. L4 and L7 assert that `--operator <human>` is in the hint, not that it ends the hint.
3. The `not-orchestrator` refusal carries `owner`, not the lane key. The queue pointer is `queue --lane <typed --lane>`, else `queue --pr <PR>`.
4. Core's heartbeat skip reason is only ever `lost` today. Any other reason prints `skipped (<reason>)`.

## Files Created/Modified

- `__fixtures__/work-ledger-fixtures.cjs`: 15 builders and 18 CONTRACT_ASSUMPTIONS entries. 83-01's builders are unchanged.
- `work-ledger-fixtures.test.cjs`: rows F1-F6.
- `work-ledger-cli.cjs`: 9 VERBS rows; `passthroughWhen` (heartbeat) and `subjectAt` (decide); `positionals`, `valueOf` and `hasValue`; the passthrough branch; the refusal subject and `--lane` passed to the renderer.
- `work-ledger-render.cjs`: the renderers listed under provides, `ciOf`, `takeoverCommand`, `prShort` and `REQUEST_VERBS`.
- `help.cjs`, `flag-spec.cjs`, `__fixtures__/flag-guard-fixtures.cjs`: 9 verbs each.
- `work-ledger-cli.lanes.test.cjs` (new): L1-L26 with L15b. `work-ledger-render.lanes.test.cjs` (new): R1-R3.
- `work-ledger-cli.test.cjs` (83-03 row 18) and `work-ledger-render.test.cjs` (83-02 row 24): see Deviations.

## Decisions Made

See key-decisions. Also:
- Empty queue sections print on one line (`Pending (0): none.`).
- Lane blocks are separated by one blank line.
- Request lines show a PR URL as `owner/repo#N`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] 83-03 row 18 pinned the exact verb list**
- **Found during:** Task 2
- **Fix:** As the TRD's error_recovery says, the `Available:` and `Usage:` assertions now check that the slice-1 verbs come first, in order, and allow more after them. Row 19 was already an inclusion check.
- **Commit:** 87d3844e

**2. [Rule 3 - Blocking] 83-02 row 24's stale item and claim moved into Claimable now**
- **Found during:** Task 2
- **Fix:** As the recovery note says, only the stale expectations moved into the section. The live item and claim lines are unchanged.
- **Commit:** 87d3844e

**3. [Rule 1] A request verb's already-owned refusal gave a claim takeover hint for a PR URL**
- **Found during:** Task 3 (L19)
- **Fix:** Request verbs get no takeover hint, because the PR's requests belong to whoever submitted it.
- **Commit:** f048f1af

**4. The takeover hint word order follows core, not the TRD.** See key-decisions and difference 2.

## Issues Encountered

- Core 01-14's SUMMARY is present (`--every D`, `--while-pid N`, default CLAUDE_PID, `--keys GLOB`), and core's `cmd_heartbeat.go` Usage confirms it. So rows L12-L14 were built against it, not left BLOCKED.
- The wave 4 full `npm test` ran once, through `heavy`, after the Task 3 commit. Exit 1: 15121 tests, 15021 passed, 12 failed, 88 skipped. The 12 failures:
  - 5 in aoforge-watch and 5 in handoff-e2e (the known base failures);
  - roadmap-reconcile E2E1, which is the 83-11 roadmap row before `trd finalize`, cleared by finalize;
  - `regex-escape.repo.test.cjs` row 1, on 83-08's `globToRegExp`. That was fixed as bf82fd82 and recorded in an addendum to 83-08-SUMMARY. After the fix, the guard, work-ledger-hook.test.js and the planning-writes audit pass (exit 0).
  - None of the 12 is in an 83-11 file.

## User Setup Required

None.

## Next Objective Readiness

- **83-10 and 83-13 (skill protocol and docs)** can name, from `aof-tools ledger --help`:
  - the heartbeat hint `aof-tools ledger heartbeat --every 5m --keys 'lane:*'`, run in the background;
  - the request verbs.
- **83-12 (orchestrate propose)** can reuse `renderQueue`, `renderDecision` and `renderRequest`, and the `queueLane`, `candidate` and `laneRow` builders. `REQUEST_VERBS` is internal to work-ledger-render.cjs.
- Real-binary runs of the new verbs were not made, as the rules say. The first real `heartbeat --every` run from a Claude Code Bash call is the check that CLAUDE_PID reaches the binary.

## Self-Check: PASSED

- Created files exist: `plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs` and `work-ledger-render.lanes.test.cjs` (FOUND).
- Commits exist: 46ff1d69, 2409a0cc, 5d7cfa3a, 87d3844e, c83ff0f3, f048f1af (FOUND, `git log`).
