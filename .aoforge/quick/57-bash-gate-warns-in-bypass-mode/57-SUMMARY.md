---
objective: quick-57
job: "57"
subsystem: hooks
tags: [edit-gate, permissions]
requires:
  - objective: "60"
    provides: "gate-bash-writes.js and bash-write-gate.cjs"
provides: ["Under permission_mode bypassPermissions, a warn-severity Bash write gets a notice to Claude and no permission prompt"]
affects: [gate-bash-writes, bash-write-gate]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/hooks/gate-bash-writes.js
    - plugins/aoforge/aoforge/bin/lib/bash-write-gate.cjs
    - plugins/aoforge/hooks/gate-bash-writes.test.js
    - plugins/aoforge/hooks/pre-bash.test.js
    - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
    - plugins/aoforge/aoforge/bin/lib/bash-write-gate.test.cjs
    - plugins/aoforge/aoforge/bin/lib/session-audit.test.cjs
    - docs/USER-GUIDE.md
    - docs/HOOKS-REFERENCE.md
    - CHANGELOG.md
    - scripts/gen-docs-data.cjs
key-decisions: ["In bypass mode a warn-severity Bash write returns additionalContext with no permissionDecision, decided before the override marker is consumed; strict still denies"]
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 10min
completed: 2026-12-28
---

# Quick 57: Bash edit gate in bypass mode Summary

**Under `bypassPermissions`, the Bash edit gate at `warn` severity no longer asks: the command runs and Claude gets a two-sentence notice naming the files and the tracked route.**

## Performance

- Duration: about 10 minutes
- Started: 2026-12-28T14:59:58Z
- Completed: 2026-12-28T15:09:44Z
- Tasks: 3/3
- Files modified: 11

## Progress

- [x] Task 1: Failing tests — a3124789
- [x] Task 2: The gate — 5148710b
- [x] Task 3: Docs and the full suite — 7defd777

## Accomplishments

- `run()` returns only `hookEventName` and `additionalContext` when the effective mode is `warn` and `permission_mode` is `bypassPermissions`. This happens before `consumeEditOverrideMarker`, so the override is not spent.
- `strict` still denies in bypass mode, `off` still allows, and `warn` still asks in default, acceptEdits, auto, plan, dontAsk and with no `permission_mode`.
- Added `bashGateNotice` beside `bashGateReason`. For `src/a.js` it reads (180 characters): "AOForge edit gate allowed a command that writes tracked source (src/a.js) because permissions are bypassed. The tracked route is an AOForge skill: /aoforge:quick or /aoforge:micro."
- session-audit does not count the notice: it matches neither `BASH_GATE_CLASSIFIER` nor any other gate rule (test 10d). telemetry reads session-audit's report and has no classifier of its own.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Failing tests | `node --test` on gate-bash-writes, pre-bash, pre-bash-equivalence, session-audit and bash-write-gate tests | 1 | PASS (new tests fail for the missing behaviour) |
| 2: The gate | same files plus hook-coexistence and nested-worktree | 0 | PASS (669 tests, no failures) |
| 3: Docs | `node --test` on hook-inventory, doc-refs, context-budget | 0 | PASS (41 tests) |
| 3: Full suite | `npm test` | 1 | 16118 tests, 16066 pass, 2 fail, 50 skipped, 234 s |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | a3124789 | test (RED) |
| 2 | 5148710b | fix (GREEN) |
| 3 | 7defd777 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | 1 | FAIL (2 failures, both listed in the job as known at base) |

The two failures:

- `stack-drafter-fleet` "trades": the draft says `npm test` and that repository's committed STACK.md says `npx vitest --run`. This change touches no stack drafter code. I did not re-run it at the base commit; I rely on the job's statement that it fails there.
- `watcher-shell` W-3 (fish): it hung. I ended fish PID 19476 after about 96 s; it was a child of `watcher-shell.test.cjs` under my own runner (PID 31354). No other process was ended.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test` on the five gate and audit test files | 1 | FAIL (correct): the gate returned `ask`, and `bashGateNotice` was not a function |
| GREEN | `node --test` on those files plus two more | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: all behaviours in the job's Task 1 list have a test
- Gate failures: the two full-suite failures above
- Not exercised: a live Claude Code session in bypass mode. That Claude Code honours a hook's ask there, and shows `additionalContext` to Claude, is taken from the job and the hooks contract.

## Files Created/Modified

See `key-files`. No new files.

## Decisions Made

- The notice says "allowed" on behalf of the edit gate only. When another hook denies the same command, the notice travels beside that deny, and it must not read as "the command ran".
- `bashGateReason` and `bashGateNotice` share one path-listing helper, `listedPaths`. The reason text is unchanged.

## Deviations from Plan

The job's files, names and values matched the code.

1. **[Rule 2 - docs accuracy]** Also updated `scripts/gen-docs-data.cjs`, the source of the published hook table, which still said only "`warn` ask". I did not commit a regenerated `site/data/aoforge.json`: it is already stale at the base (version 3.1.0 against package 3.2.2, 72 insertions and 7 deletions of unrelated drift), and `.github/workflows/docs.yml` regenerates it before building. Commit 7defd777.
2. **[Test scope]** Besides the job's two test locations, added a notice unit test (`bash-write-gate.test.cjs`), the audit check (`session-audit.test.cjs`) and three equivalence cases (`__fixtures__/bash-corpus.js`). Commit a3124789.

CLAUDE.md is unchanged: its `gate-bash-writes.js` line is still correct.

## Issues Encountered

Observations, not changed (the job excludes other hooks):

- `gate-edits.js` with `gates.editGate: warn` still asks on Edit and Write in bypass mode.
- `guard-no-progress.js` still asks on the fifth identical call in bypass mode.
- In bypass mode, a prompt with "just edit" or "skip aoforge" still gets the notice, because the job places the bypass decision before the override marker is read.

## User Setup Required

None. The change takes effect once an installed plugin carries it (needs a release; none was made).

## Next Objective Readiness

Ready for review. Nothing pushed, no PR, no tag. ROADMAP.md and STATE.md untouched. `57-JOB.md` in the worktree is left untracked for the orchestrator.

## Self-Check: PASSED

The three commits a3124789, 5148710b and 7defd777 are on `fix/bash-gate-no-prompt-in-bypass` above a4d21f07, with the files listed above.

## Review after execution
- Replayed the 44 recorded prompts through the new gate with their real working folders: bypassPermissions gives 44 notices and 0 prompts; default gives 44 asks. Not yet tried in a live bypass session.
