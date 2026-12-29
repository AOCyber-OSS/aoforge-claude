---
objective: 95-resource-stalemates-and-soak-fixes
job: "09"
subsystem: docs
tags: [docs]
requires:
  - objective: 95-01..95-08
    provides: "the built behavior the docs describe"
provides:
  - "docs/RESOURCES.md: Waiting, Stuck holders, The old script and the shim; the 95-06 memory rule with the 12-29 example; the settings list; the light-lane rules, lane note, heredocs and one count; the agents refusal text; check 41 and STUCK troubleshooting"
  - "CLAUDE.md names install-heavy (19995 characters)"
  - "AOF-TOOLS-REFERENCE and HOOKS-REFERENCE entries for objective 95; CHANGELOG Unreleased Added, Changed and Fixed"
affects: []
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - docs/RESOURCES.md
    - CLAUDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/HOOKS-REFERENCE.md
    - CHANGELOG.md
key-decisions:
  - "The settings had no list in RESOURCES.md; one paragraph under Limits now lists every resources key the doc uses, with its default"
  - "The doctor-checks README row 40-49 already said what the TRD asks (95-05 updated it), so it was left unchanged"
requirements-completed: [RES-27, RES-20, RES-21, RES-22, RES-23, RES-24, RES-25, RES-26]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: false
  test_pairing: true
duration: 11min
completed: 2026-12-29
---

# Objective 95 TRD 09: Docs for stalemates and soak fixes Summary

**`docs/RESOURCES.md` now explains what objective 95 built, from what the SUMMARYs show. It covers stuck holders (what stuck means, where the mark shows, whose job it is, and that AOForge never stops another session's job), waiting jobs re-reading the limits, one count for every holder, the `heavy` shim and `resources install-heavy`, the new memory rule with the 12-29 example (heavy 2, not 1), and the light-lane rules. CLAUDE.md, the two references and the CHANGELOG follow. The full suite fails only on the known base failures.**

## Performance

- Started: 2026-12-29T20:03Z
- Completed: 2026-12-29T20:14Z
- Duration: 11min
- Tasks: 3/3
- Files modified: 5

## Progress
- [x] Task 1: docs/RESOURCES.md — ac354e65
- [x] Task 2: CLAUDE.md, the references, the doctor README and CHANGELOG — 8eeeb07b
- [x] Task 3: The whole objective, once more — (this commit)

## Accomplishments

### docs/RESOURCES.md

The 93 sections keep their structure. Three sections are new; the rest are revised.

- **What it does:** the light lane includes `node --test` files.
- **Limits:**
  - The derivation block now has the window (10 min to 3 h), `swap_rate`, `swapping` and `warn_counts`, the penalty, and the busy and idle states as built.
  - A paragraph says why a bare `warn` is ignored, quoting the reasons for each case.
  - The 2026-12-28 example says "warn with swap growing".
  - The 12-29 reading is given, with its heavy and agents reason lines.
  - A settings paragraph lists the keys with their defaults: `pressure_free_pct` 25, `swap_growth_gib_per_hour` 1, `stuck_minutes` 15, and the 93 keys.
- **Commands:**
  - The `--set` and `--clear` rows say waiting jobs apply the change.
  - `slots` shows `STUCK`.
  - New rows for `install-heavy` and `aof-slot --status`.
- **The limiter:**
  - The lane note, with two examples.
  - The narrow-run list: `-run`, `-count` up to 3, Dart, and `node --test` of 1-5 named JS/TS files.
  - What is always heavy, `heavy --light`, the skipped prefixes, heredocs (including the unterminated note) and one count (`slots: 2/1 held by ...`).
  - The old script's callers now count against everyone.
- **New, Waiting:** the 2 s re-read and the three status lines from 95-03, plus the read-failure and gave-up lines.
- **New, Stuck holders:**
  - The definition: 0.5 s of CPU, no output for `stuck_minutes` (default 15), first sight, `lsof` or `/proc`, and CPU alone when no output can be seen.
  - The four places the mark shows, with the 95-02 texts.
  - Whose job it is: the slot meta, else the Claude process up the tree.
  - Two isolation sentences: a mark never names the reader unless the reader owns the job, and AOForge never stops another session's live job (ask the owner, or Mark).
- **New, The old script and the shim:**
  - `plugins/aoforge/aoforge/bin/heavy`: the marker, the old command line, `HEAVY_WAIT`, exit 75 and the fallback.
  - `install-heavy`: the dry run with the schedule line, `--apply` and its backup path, `--restore`, `--force`, and the symlink refusal.
  - Installing it is the user's step.
- **Agents per session:** the 95-08 deny text; only the session's own agents count; a subagent's own call is not limited; the override names its setter.
- **Troubleshooting:** check 41's findings as built (old script at any count with the `--apply` command, the shim's ok line, the info line for unknown content), a STUCK line (whom to ask), and the schedule hint from the dry run.

### Task 2

- **CLAUDE.md:** `resources check|limits|slots|schedule|install-heavy` (+14 characters). Paid for with `routes heavy jobs to` in the `limit-heavy.js` bullet (-9 characters). Total 19990 -> 19995.
- **AOF-TOOLS-REFERENCE Resources entry:** `install-heavy [--apply|--restore] [--force] [--json]`, stuck marks in `resources slots`, the 2 s re-read, `aof-slot --status` and the `bin/heavy` shim.
- **HOOKS-REFERENCE `limit-heavy.js`:** the per-lane note text, the narrow runs, `heavy --light`, prefixes, heredoc routing through `originalOffset`, and the unterminated note.
- **CHANGELOG Unreleased:**
  - Added: stuck-holder marks, and the shim with `install-heavy`.
  - Changed: the memory rule, waiters re-reading limits, one count, and the light lane.
  - Fixed: heredoc routing, the `heavy --light` note, prefixes, and the agents-cap E2E.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: RESOURCES.md | `~/.local/bin/heavy --light node --test .../doc-refs.repo.test.cjs` | 0 (17/17) | PASS |
| 1: keywords | `rg -n -e 'install-heavy' -e 'stuck_minutes' -e 'pressure_free_pct' docs/RESOURCES.md` | 0 (each found) | PASS |
| 2: four doc guards | `~/.local/bin/heavy --light node --test context-budget.repo.test.cjs doc-refs.repo.test.cjs hook-inventory.test.cjs dispatch-completeness.test.cjs` | 0 (35/35) | PASS |
| 2: CLAUDE.md size | `node -e "...readFileSync('CLAUDE.md','utf8').length"` | 0 (19995) | PASS |
| 3: full suite | `~/.local/bin/heavy npm test` | 1 (16516 tests, 16419 pass, 11 fail) | PASS (known base failures only) |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | ac354e65 | docs |
| 2 | 8eeeb07b | docs |
| 3 | the final docs commit | docs (Task 3 changed no file: no doc error found; its results are this SUMMARY) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| doc guards | `~/.local/bin/heavy --light node --test context-budget.repo.test.cjs doc-refs.repo.test.cjs` (with hook-inventory and dispatch-completeness) | 0 (35/35) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16516 tests, 16419 pass, 11 fail) | PASS (known base failures only) |

Full-suite failures (11, all known base): aoforge-watch.test.cjs 5 ("foreground daemon writes PID file, status reports running, stop kills it" 212; "start refuses when daemon already running" 244; "start cleans up stale PID file and starts fresh" 258; "1. start --foreground keeps its pid file and log in the watch state directory and never creates <home>/.aoforge" 321; "C-1 start --project /p1,/p2 writes watching:[/p1, /p2]" 591), handoff-e2e.test.cjs 6 ("write pending → daemon executes → route-results emits result with stdout" 260; "disallowed command produces rejected done record + Do NOT retry guidance" 277; "idempotency: route-results emits once, silence on second invocation" 291; "multi-record: 3 queued commands appear in a single injection" 304; "LK-1: teardown reaps the daemon" 333; "LK-2: SIGTERM kills the daemon within its deadline even with a dispatch in flight" 350), all without node-pty. roadmap-reconcile E2E1 passed this run.

## Success criteria and the tests that prove them

| # | Criterion (OBJECTIVE.md) | Proving tests |
|---|---|---|
| 1 | A holder with no CPU and no output for 15 min (configurable) shows as stuck in `resources slots` and in every waiter message, with its session and worktree; AOForge never kills another session's process | `stuck.test.cjs` 4 (the 12-29 stall stuck at first sight), 5, 8, 9, 11 (attribution), 12 (isolation), 13 (`stuck_minutes` sets the window, default 15), 14 (observe never signals); `runner.test.cjs` 95-02 6 (waiter names STUCK with B's session, worktree, pid), 7, 8 (gave up: who to ask, nothing signals), 3 (owner notice); `slots-view.test.cjs` 95-02 10 (stuck row), 11 (isolation) |
| 2 | A waiting caller re-reads the limit and the holders every poll | `runner.test.cjs` 95-03 1 (B's `limits --set` mid-wait claimed on the next poll), 2 (a freed slot within 2 s), 3 (cleared override), 4 (a finished check), 5 (admission size), 8 (isolation), 10 (one read per poll, 2000 ms) |
| 3 | `heavy` callers and `aof-slot` callers obey one limit; repo-owned script and install step; the live file not edited | `slots.test.cjs` 95-04 1, 2, 4 (claim lock); `runner.test.cjs` 95-04 7 (`2/1 held`); `heavy-shim.test.cjs` 95-04 9-17 (11: one limit through the shim, 12: `HEAVY_SLOTS=4` does not raise it, 16: isolation); `install-heavy.test.cjs` 95-05 1-12; the live file's sha256 checks below |
| 4 | The heavy-slot memory rule uses pressure level and swap growth, not fullness | `capacity.test.cjs` 95-06 5 (the 12-29 reading gives heavy 2, 93 gave 1), 6, 7, 8, 9, 10, 11, 12, 13, 16 (isolation) |
| 5 | Single-file and `-run`-scoped tests are not heavy; `heavy --light` honored; a command after a heredoc routed | `heavy-command-cases.cjs` rows 16a, 18a-18d, 19a-19b, 20a-20g, 21a-21c, 22a-22f, run by `classify-command.test.cjs` and `limit-heavy.test.js`; `limit-heavy.test.js` 95-07 3 (the lane note), 4 (isolation); `shell-words.test.cjs` 95-07 5-6 |
| 6 | The agents-per-session limit has a refusal test | `hooks/agents-cap.e2e.test.js` 95-08 1-9 (1: the fourth call denied at the idle cap of 3; 5: isolation) |

## Live files never touched

- `shasum -a 256 ~/.local/bin/heavy` is `51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb` both during and after the suite, the same value as at the 95-04 and 95-05 checks.
- `~/.claude/aoforge/backups/heavy`: does not exist, during or after the suite.
- `~/.claude/aoforge/state/resources/progress.json`: does not exist, during or after the suite. The installed runtime mirror does not have 95's stuck code yet, so no real waiter writes it.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Doc checks 1-6: all hold.
  1. Stuck is defined with the default 15 and the key, plus where the mark shows.
  2. The isolation sentences are there.
  3. The new rule and the 12-29 example (heavy 2, not 1) are there.
  4. `install-heavy` is documented (dry run, `--apply`, `--restore`, backup path) with the shim's old command line.
  5. CLAUDE.md names `install-heavy` at 19995 characters.
  6. The CHANGELOG has Added, Changed and Fixed entries.
- `rg -n "install-heavy" CLAUDE.md docs/RESOURCES.md docs/AOF-TOOLS-REFERENCE.md CHANGELOG.md` finds every file.
- `rg -n "heavy-job limiter" docs/HOOKS-REFERENCE.md` finds nothing, so no light job is described as heavy.
- Gate failures: none beyond the known base failures

## TDD Exceptions

- The whole TRD (`<!-- TDD-EXCEPTION: documentation only -->`). The doc guards and the full suite are the checks.

## Files Created/Modified

- `docs/RESOURCES.md`, `CLAUDE.md`, `docs/AOF-TOOLS-REFERENCE.md`, `docs/HOOKS-REFERENCE.md`, `CHANGELOG.md`.
- `plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md` was not changed: 95-05 already gave row `40-49` the old-script finding with `resources install-heavy --apply` (report-only) and the shim.

## Decisions Made

See key-decisions.

## Deviations from Plan

- **The doctor README was left unchanged:** see Files. The TRD's wording was already true there.
- **Settings:** the TRD says to add the new keys "where the settings are listed". RESOURCES.md had no such list, so one settings paragraph was added under Limits.
- **The 12-29 example's wording:**
  - With no window reading, the code prints `memory pressure warn ignored (no reading 10 min to 3 h old; 43% free)`. With one, it prints `(swap not growing: 0.0 GiB/h over 62m; ...)`. Both are quoted.
  - The agents line in the example (`state normal (2 waiting)`) is the 95-06 test's two waiting jobs.
- **Where the SUMMARYs won over the plan text:**
  - The shim lives at `plugins/aoforge/aoforge/bin/heavy`. My first draft said `plugins/aoforge/bin/heavy`, and I fixed it before the commit.
  - The `node --test` file rule is any JavaScript or TypeScript extension (`js|cjs|mjs|ts|cts|mts|jsx|tsx`).
- **No code defect was found in Task 3.**

## Issues Encountered

None.

## User Setup Required

The two user steps after release (Mark; never run by the build):

1. `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy` (dry run), then `... resources install-heavy --apply`. It backs up the old `~/.local/bin/heavy` under `~/.claude/aoforge/backups/heavy/` and installs the shim; undo it with `--restore`.
2. `node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install` (macOS hourly and daily capacity check).

## Next Objective Readiness

Objective 95 is complete on `feat/resource-stalemates`. Push, PR and merge are not done (outside this run).

## Self-Check: PASSED

- All five modified docs exist; commits ac354e65 and 8eeeb07b found; the tree was clean before the final commit.
- Doc guards 35/35; full suite only known base failures; live heavy sha unchanged; no real backups/heavy or progress.json.
