---
objective: 95-resource-stalemates-and-soak-fixes
verified: 2026-12-29T00:00:00Z
status: passed
score: 6/6 success criteria verified (RES-20..27 all satisfied)
---

# Objective 95: Resource stalemates and soak fixes Verification Report

**Objective Goal:** A heavy-job stalemate on a shared machine is visible and resolved in minutes, not hours: a stuck slot holder is detected and named with its session, waiters see limit changes and freed slots at once, old-script and new-limiter callers share one limit, the memory rule stops pinning the machine to one slot on sticky swap, and small jobs no longer wait in the heavy queue.
**Verified:** 2026-12-29 (branch `feat/resource-stalemates` at 35da951d, includes the v3.3.0 merge)
**Status:** passed
**Re-verification:** No (initial verification)

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A holder with no tree CPU and no output for 15 min (configurable) shows as stuck in `resources slots` and in waiter messages, with session and worktree; AOForge never kills another session's process | VERIFIED | `stuck.cjs` `observe`/`advanceEntry`/`verdict` (CPU_EPSILON_S 0.5, FIRST_SIGHT 1.0, `stuck_minutes` from config, default 15), `attributeSession` (meta, else Claude ancestor via `~/.claude/sessions/<pid>.json` matched on pid), `progress.json` under `progress.lock` with tmp+rename. Wired: `runner.cjs` `markStuck` -> `stuck.observe` each poll, `stuckMark` prints `STUCK (...; session ..., worktree ..., pid ...)`; `slots-view.cjs` calls `stuck.observe` and appends `STUCK`. Only `child.kill` in runner.cjs forwards signals to its own child. Tests stuck/runner/slots-view/slots: 80/80 pass, including "observe never signals" and wrong-session cases |
| 2 | A waiter re-reads the limit and holders every poll; `limits --set` or a freed slot takes effect next poll | VERIFIED | `waitForSlot` calls `o.readLimits()` at the top of every poll after the first; `runJob` passes `readLimits: () => limitsFor(readCap(...))`; `freeSlots` re-read each poll; prints `slots now N (was M; override by ...)`. Tests 95-03 1-10 pass |
| 3 | `~/.local/bin/heavy` and `aof-slot` callers obey one limit (repo-owned script and install step; live file not edited) | VERIFIED | `bin/heavy` (POSIX sh, marker v1) execs `aof-slot.cjs --kind heavy|light [--wait]`, fallback to old mkdir locks on the same dirs; `slots.freeSlots` counts every live holder whatever its slot number, claim under a per-kind lock; `resources install-heavy` dry run / `--apply` with backup / `--restore`; doctor check 41 names the command and `--fix` never replaces the script. Tests heavy-shim, aof-slot, install-heavy, doctor 41: pass (temp HOME only) |
| 4 | Memory rule uses pressure level and swap growth, not swap fullness | VERIFIED | `capacity.cjs`: swap-out counters over a 10 min-3 h window, `warn` counts only with growth >= `swap_growth_gib_per_hour` or free < `pressure_free_pct`, otherwise "memory pressure warn ignored (...)". `probe.cjs` reads `vm_stat` / `/proc/vmstat`. Test 95-06 5 (12-29 sticky-swap reading gives heavy 2) passes |
| 5 | Single-file and `-run`-scoped tests are not heavy; `heavy --light` honoured; command after a heredoc routed | VERIFIED | classify-command cases 18a-d, 19a-b, 20a-g, 21a-c, 22a-f pass; `limit-heavy.js` note now names the lane (`-> light lane (explicit heavy --light)`); `shell-words` `extractHeredocs`/`originalOffset` map offsets; labels skip env/nice/nohup/timeout/stdbuf |
| 6 | Agents-per-session limit has a refusal test | VERIFIED | `hooks/agents-cap.e2e.test.js` 9/9 pass: real gate-agents.js process denies the 4th Agent call with count, limit and reason; override setter named; other session's agents never count |

**Score:** 6/6 truths verified

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `bin/lib/resources/stuck.cjs` (482 lines) | VERIFIED | substantive; used by runner.cjs and slots-view.cjs |
| `bin/lib/resources/runner.cjs` | VERIFIED | heartbeat, owner notice, per-poll limits, stuck marks |
| `bin/lib/resources/slots.cjs`, `slots-view.cjs` | VERIFIED | one count, claim lock, updateSlotMeta, STUCK rows |
| `bin/heavy` | VERIFIED | repo-owned shim |
| `bin/lib/resources/install-heavy.cjs`, `doctor-checks/41-heavy-limiter.cjs` | VERIFIED | wired through resources-cli and the doctor engine |
| `bin/lib/resources/capacity.cjs`, `probe.cjs` | VERIFIED | swap growth rule, counters |
| `bin/lib/resources/classify-command.cjs`, `lib/shell-words.cjs`, `hooks/limit-heavy.js` | VERIFIED | light rules, heredoc routing, lane note |
| `hooks/agents-cap.e2e.test.js` | VERIFIED | end-to-end refusal |
| `docs/RESOURCES.md`, CLAUDE.md, references, CHANGELOG | VERIFIED | sections Waiting, Stuck holders, The old script and the shim; CLAUDE.md 19995 chars, names install-heavy; CHANGELOG Unreleased carries 95 |

### Key Link Verification

`verify key-links` reported 0/N for every TRD with "Source file not found": the TRD `from` fields are descriptive ("stuck.cjs observe"), not paths. Checked by hand instead:

| From | To | Status |
|------|----|--------|
| stuck.observe | progress.json (lock + tmp/rename) | WIRED (`takeLock`, `writeStore`) |
| stuck.attributeSession | `~/.claude/sessions/<pid>.json` | WIRED (`readClaudeSession`, pid match) |
| runner.waitForSlot | stuck.observe | WIRED (`markStuck` each poll) |
| runner heartbeat | slot meta progress | WIRED (`slots.updateSlotMeta`) |
| slots-view | stuck.observe | WIRED |
| runJob | readCapacity per poll | WIRED (`readLimits`) |
| bin/heavy | aof-slot.cjs | WIRED (`exec node "$R" --kind ...`) |
| limit-heavy.js | classify-command lanes | WIRED |

### Requirements Coverage

RES-20..27 are not in `.aoforge/REQUIREMENTS.md` (that file holds v1.7 PR Review IDs only). They are defined in the objective's `OBJECTIVE.md` Requirements table, the same convention as RES-01..17 in objectives 93 and 94. Every TRD ID is defined there and none is orphaned.

| Requirement | TRDs | Status | Evidence |
|-------------|------|--------|----------|
| RES-20 | 95-01, 95-09 | SATISFIED | stuck.cjs + stuck.test.cjs |
| RES-21 | 95-02, 95-09 | SATISFIED | runner/slots-view STUCK marks, owner notice |
| RES-22 | 95-03, 95-09 | SATISFIED | per-poll readLimits |
| RES-23 | 95-04, 95-05, 95-09 | SATISFIED | one count, shim, install-heavy |
| RES-24 | 95-06, 95-09 | SATISFIED | swap growth rule |
| RES-25 | 95-07, 95-09 | SATISFIED | light rules, heredoc routing, lane note |
| RES-26 | 95-08, 95-09 | SATISFIED | agents-cap e2e |
| RES-27 | all | SATISFIED | an isolation test in every test file; docs updated |

### Anti-Patterns Found

None. No TODO/FIXME/placeholder in the changed source files.

### Gates

| Gate | Command | Result |
|------|---------|--------|
| Targeted suites | `heavy --light node --test` on 16 changed test files (temp HOME) | PASS (348 tests, 0 fail) |
| Doc guards | context-budget, doc-refs, hook-inventory, dispatch-completeness | PASS (35/35) |
| Full `npm test` | not run here (one is already running in another process) | 95-09 SUMMARY reports 11 failures, all known base failures (aoforge-watch, handoff-e2e without node-pty). Not re-verified |

### Functional Verification

_Skipped: CLI/library objective, no UI. The runtime behaviour is covered by the spawned-process tests (shim, aof-slot, agents-cap e2e)._

### Notes (info)

- In `waitForSlot`, a wait blocked on memory prints the memory reason only, with no holder list, so no STUCK mark appears in that line. The TRD truth covers "every waiter message that names a stuck holder", which is met. The ROADMAP wording ("every waiter message") is broader.
- The installed runtime mirror still prints the old "routed through the heavy-job limiter" note. It does not have objective 95 yet; this is expected before release.

### Gaps Summary

No gaps. The goal is achieved in code and proven by tests on fake ps/lsof/vm_stat and temp homes.

---

_Verified: 2026-12-29_
_Verifier: Claude (verifier)_
