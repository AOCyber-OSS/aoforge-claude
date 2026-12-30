---
objective: quick-59
job: "59"
subsystem: program, watcher-shell, stack-drafter
tags: [program-links, fish, stack-init, ci-sharding]
requires:
  - objective: "97"
    provides: "program check and status, needs: parsing (program/refs, facts, graph, program-cli)"
provides: ["program check and status say that depends_on: is not read", "fish runs dispatched commands in pipe mode", "stack init drafts a sharded CI test step as the whole test command"]
affects: [program, watcher-shell, stack-init]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/program/refs.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
    - plugins/aoforge/aoforge/bin/lib/program/graph.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/wrappers/fish.cjs
    - plugins/aoforge/aoforge/bin/lib/stack-draft.cjs
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/USER-GUIDE.md
    - docs/handoff-watcher-guide.md
    - CHANGELOG.md
key-decisions: ["The finding code and the item field are both ignored_depends_on; null and ~ count as an empty value", "fish sets the replayed status to 127 before the command, so a command that cannot be parsed never reports the status of the one before", "Only CI-sourced evidence loses its --shard flag"]
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-30
---

# Quick 59: Ignored depends_on, fish in pipe mode, sharded CI test steps Summary

**`program check` and `status` now say that `depends_on:` is not read, fish runs dispatched commands without a terminal, and `stack init` drafts a sharded CI test step as the whole test command.**

## Performance

- Duration: about 12 minutes
- Started: 2026-12-30T14:13:32Z
- Completed: 2026-12-30T14:25:52Z
- Tasks: 3/3
- Files modified: 18 (10 sources and docs, 8 test files)

## Progress

- [x] Task 1: say that depends_on: is not read — d918b02e (tests), 8d123867 (fix)
- [x] Task 2: fish works without a terminal — 39afe714 (tests), 757dbda1 (fix)
- [x] Task 3: a sharded CI test step gives the whole test command — a382894a (tests), 79aff501 (fix)

## Accomplishments

- A non-empty top-level `depends_on:` without `needs:` gives one notice (`ignored_depends_on`) in `program check` and one line beside the item in `program status`, in text and `--json`. States and exit codes do not change.
- Pipe-mode fish is `fish -c` with a `read -z` loop, and `lineSep` is NUL. `lineSep` is used in pipe mode only (checked in `watcher-shell.cjs`). W-3 passes in about 50 ms.
- A CI step whose only `${{ }}` expression is the `--shard` value is drafted without the flag. The fleet test passes with no new ACCEPTED or OPEN entry and no change to any other repository.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `node --test program/*.test.cjs` (457 pass, 0 fail) | 0 | PASS |
| 2 | `node --test wrappers/fish.test.cjs` (16 pass); `node --test watcher-shell.test.cjs wrappers/{bash,powershell,index}.test.cjs` (120 pass, 3 pwsh skips) | 0 | PASS |
| 3 | `node --test stack-draft.test.cjs stack-drafter-{e2e,fleet,golden,realshape}.test.cjs` (273 pass, 0 fail, 20 fleet skips) | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | d918b02e | test (RED) |
| 1 | 8d123867 | fix (GREEN) |
| 2 | 39afe714 | test (RED) |
| 2 | 757dbda1 | fix (GREEN) |
| 3 | a382894a | test (RED) |
| 3 | 79aff501 | fix (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test` on the 35 `*.repo.test.cjs` guards and the related test files (1582 tests, 1559 pass, 23 skipped) | 0 | PASS |

The full suite was not run here; the orchestrator runs it.

## TDD Evidence

| Task | Phase | Result | Expected |
|---|---|---|---|
| 1 | RED | 44 of 296 failed | FAIL (correct) |
| 1 | GREEN | 457 of 457 passed | PASS |
| 2 | RED | 8 of 16 fish tests failed, W-3 failed at its 10 s limit | FAIL (correct) |
| 2 | GREEN | 16 of 16 and W-3 passed | PASS |
| 3 | RED | 8 of 212 failed; the fleet test failed on one repository's `test` conflict | FAIL (correct) |
| 3 | GREEN | 273 passed, 0 failed, fleet test included | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Gate failures: None
- No fish process was left behind (`pgrep -x fish` found none)

## Files Created/Modified

See `key-files`. Tests: `program/{refs,facts,graph,program-cli}.test.cjs`, `wrappers/fish.test.cjs`, `watcher-shell.test.cjs`, `stack-draft.test.cjs`, `stack-drafter-e2e.test.cjs`.

Existing tests changed:

- **FW-3** required `set __DFW_RC $status` as its own line. It now checks that the line is in the same piece as the command.
- **FW-6** pinned `shellArgs(false)` as `[]`. It now expects the read loop.
- **W-3** got `timeout_ms: 10000`. Its assertions are unchanged.

## Decisions Made

- The new e2e drafter case builds its own temp repository, so the behaviour stays covered where the fleet test skips.
- The shard rule also covers `--shard=<expr>` with no `/N`, `/<expr>` as the total, and a quoted value. It drops a `--` that is left passing nothing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] A fish command that cannot be parsed reported the previous command's status**
- **Found during:** Task 2
- **Issue:** fish runs nothing of a piece it cannot parse, so the replayed `$__DFW_RC` was stale (a probe printed 0 after a syntax error).
- **Fix:** `set __DFW_RC 127` before the command. New case FW-15.
- **Commit:** 757dbda1

**2. PTY input differs slightly.** `wrapCommand` serves both transports, so PTY mode also gets the extra `set` and the status line in the command's element. `shellArgs(true)` and the init lines are unchanged. Old and new wrappers gave the same status, exit code and output for six commands under a PTY (fish's terminal query turned off for that probe).

**3. Docs.** Four lines in `docs/handoff-watcher-guide.md`, which the job did not list.

## Issues Encountered

Found and left as they are:

- **fish in PTY mode does not work with fish 4.10, before and after this change.** The session's PTY answers none of fish's terminal queries; fish waits 10 s for one, and the readiness limit is 10 s. With `fish_features=no-query-term` it starts, but stdout carries fish's editor and escape output. `aoforge-watch.cjs` creates its session with `interactive: true`, so the daemon uses this mode; no caller in this repository uses pipe mode outside tests. This needs its own job.
- A trailing `# comment` on the last line of a fish command swallows the closing `end`. It now reports 127 at once (before: it waited for the limit). The message goes to fish's own stderr, so the result's stderr is empty.
- A command that reads stdin in pipe mode can consume the lines that follow it, as with bash.

## User Setup Required

None

## Next Objective Readiness

Ready for the full suite run.

## Self-Check: PASSED
