---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "22"
subsystem: work-ledger
tags: [node, work-ledger, hooks, waits]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-20 classify, appendOps, readState, plan, startWorker; 83-19 name file, humanHandle; 83-21 explicit ops and ledger name"
provides:
  - "hooks/work-ledger-attention.js: the attention hook on ten events (journals waits, never blocks, never decides)"
  - "the `surfaced` op, folded by 83-20's applyOp"
  - "userPromptSubmitProblems and USER_PROMPT_SUBMIT_FIELDS in hooks/__fixtures__/hook-output-schema.js"
affects: [83-23, 83-24, 83-25, 83-27, 83-28]
tech-stack:
  added: []
  patterns: ["cheap path: one existsSync before any parse or require", "seen_title bookkeeping in the name file"]
key-files:
  created:
    - plugins/aoforge/hooks/work-ledger-attention.js
    - plugins/aoforge/hooks/work-ledger-attention.test.js
    - plugins/aoforge/hooks/work-ledger-attention.cost.test.js
  modified:
    - plugins/aoforge/hooks/hooks.json
    - plugins/aoforge/hooks/__fixtures__/hook-output-schema.js
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
    - plugins/aoforge/hooks/hook-coexistence.test.js
    - plugins/aoforge/hooks/planning-writes.audit.test.js
    - plugins/aoforge/aoforge/bin/lib/builtin-status.repo.test.cjs
    - docs/built-in-integration-status.md
    - CLAUDE.md
key-decisions:
  - "A session_title is copied into the name file only when it differs from the title the hook last saw (seen_title), so a later `ledger name` choice is never undone by an old `claude -n` title"
  - "The worker starts only when the appended batch leaves it work (plan has actions or a wake time), not after every batch"
  - "A tool call with no open dialog costs one existsSync on the .perm marker, before any JSON parse or require"
  - "Interrupt (present in Claude Code 2.1.358) is registered and pinned in the built-in status events (now 34)"
requirements-completed: [WLC-12, WLC-11]
verification:
  gates_defined: 1
  gates_passed: 0
  # npm test exit 1: 10 failures, none from this TRD's code (see Validation Gate Results)
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 110min
completed: 2026-12-29
---

# Objective 83 TRD 22: The attention hook and its hooks.json entries Summary

**One hook process per dialog event journals waits on the session's person for 83-20's detached worker; it never blocks, never decides, and costs a tool call one stat when no dialog is open.**

## Performance

- Started: 2026-12-29 08:20 EST (estimated; the run spans a context compaction)
- Completed: 2026-12-29 10:10 EST (about 110 min, an hour of it waiting for the heavy slot)
- Tasks: 2 (TDD: 2 RED commits, 2 GREEN commits)
- Files created: 3; modified: 8

## Progress
- [x] Task 1: The hook (rows 1-11) — 7c64e00a
- [x] Task 2: Registration and the cost row (rows 12-14) — de65355f

## Accomplishments

- `plugins/aoforge/hooks/work-ledger-attention.js` on PreToolUse (AskUserQuestion), PostToolUse and PostToolUseFailure (`*`), PermissionRequest and PermissionDenied (`*`), Notification (`permission_prompt|elicitation_dialog`), Stop, UserPromptSubmit, Interrupt and SessionEnd. Each entry has timeout 5 and is the last in its event. It classifies with 83-20's `classify`, does one `appendOps`, keeps the `.perm` marker for an open permission dialog, and starts the worker only when the batch leaves it work.
- On a prompt (UserPromptSubmit):
  - (a) the name file follows a new `session_title`;
  - (a2) a chosen name goes out as `sessionTitle`;
  - (b) open explicit waits get the exact `aof-tools ledger resolve LG-n --reason ... --answer <...>` line;
  - (c) a wait that could not be recorded (offline, no person) is told once, and is then marked `surfaced`.
- Node sessions (`AOCORE_NODE_SESSION_ID`) record no permission waits, because the Node's board has them. A Notification for a dialog the marker already covers is dropped.
- The cost test (row 12) proves the cheap path: when no dialog is open, a tool call loads only builtins and stats only the marker.
- Registration is reflected everywhere it has to be: the coexistence matrix, the planning-writes audit, the built-in status table (six events newly adopted, Interrupt added) and the CLAUDE.md hook list.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: The hook (rows 1-11) | `heavy --light env TMPDIR=$SP/83-22/tmp HOME=$SP/83-22/home node --test plugins/aoforge/hooks/work-ledger-attention.test.js` | 0 | PASS (14/14) |
| 1: 83-20/83-21 rows still green | `node --test work-ledger-attention.test.cjs work-ledger-attention-worker.test.cjs work-ledger-cli.explicit.test.cjs` | 0 | PASS (31/31) |
| 2: Registration and cost (rows 12-14) | `node --test work-ledger-attention.cost.test.js work-ledger-attention.test.js hook-inventory.test.js builtin-status.repo.test.cjs context-budget.repo.test.cjs pre-bash-equivalence.test.js pre-bash.test.js` | 0 | PASS (126/126) |
| 2: coexistence matrix | `node --test plugins/aoforge/hooks/hook-coexistence.test.js` | 0 | PASS (353/353) |
| 2: planning-writes audit, lifecycle | `node --test plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js` | 0 | PASS (95/95) |
| 2: other hook/doc guards | `node --test doc-refs.repo.test.cjs dispatch-completeness.test.cjs doctor-checks/11-12-install.test.cjs classify-session.test.js compat-entry.repo.test.cjs` | 0 | PASS (97/97) |
| 2: no decision keys | `rg -n -e permissionDecision -e '"decision"' -e updatedInput plugins/aoforge/hooks/work-ledger-attention.js` | 1 (no match) | PASS |
| 2: ten entries | `rg -c work-ledger-attention.js plugins/aoforge/hooks/hooks.json` | 0 (10) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | d05d4cb2 | test |
| 1 GREEN | 7c64e00a | feat |
| 2 RED | 1075f02c | test |
| 2 GREEN | de65355f | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (full suite, on de65355f) | `~/.local/bin/heavy env TMPDIR=$SP/83-22/tmp HOME=$SP/83-22/home npm --prefix <worktree> test` | 1 | FAIL (10 of 15415; none from this TRD's code) |

15415 tests: 15315 passed, 10 failed, 90 skipped. The suite itself ran in 532 s, but it started about an hour late: it queued at 09:07 and waited roughly 55 minutes for the one heavy slot, which another session's Flutter build_runner had held since 08:54. It was not rerun (resource management comes first, per the coordinator).

| Failing file | Tests | Cause |
|---|---|---|
| `aoforge-watch.test.cjs` | 4 | `node-pty` is not installed in this worktree (`Cannot find module 'node-pty'`), so the daemon never writes its pid file. Known on the base; 83-21 saw 3. |
| `handoff-e2e.test.cjs` | 5 | The same missing `node-pty`: the daemon cannot spawn its shell, so no done record appears. Known on the base; 83-21 saw 6. |
| `roadmap-reconcile.test.cjs` E2E1 | 1 | ROADMAP drift for 83-22 alone: the progress checkpoint SUMMARY exists while its roadmap box is unticked. `trd finalize` ticks it. |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (rows 1-11) | `node --test plugins/aoforge/hooks/work-ledger-attention.test.js` | 1 | FAIL (correct: Cannot find module, 14/14 failing) |
| GREEN (rows 1-11) | same | 0 | PASS (14/14) |
| RED (rows 12-14) | `node --test work-ledger-attention.cost.test.js builtin-status.repo.test.cjs hook-coexistence.test.js planning-writes.audit.test.js` | 1 | FAIL (correct: modules loaded on the cheap path, no hooks.json entries, a spawn on an empty Stop, no Interrupt row, stale RUNS, audited but not registered) |
| GREEN (rows 12-14) | same | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: rows 1-14 and the TRD's two verification greps
- Gate failures: the full suite's 10 (see Validation Gate Results). Nine are the base `node-pty` failures; one is this TRD's unticked roadmap box, which finalize ticks.

## Files Created/Modified

- `plugins/aoforge/hooks/work-ledger-attention.js` (new): the hook.
- `plugins/aoforge/hooks/work-ledger-attention.test.js` (new): rows 1-11, spawned against the fake ledger.
- `plugins/aoforge/hooks/work-ledger-attention.cost.test.js` (new): rows 12-14.
- `plugins/aoforge/hooks/hooks.json`: ten groups.
- `plugins/aoforge/hooks/__fixtures__/hook-output-schema.js`: the UserPromptSubmit output check.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs`: `applyOp` folds `surfaced`.
- `plugins/aoforge/hooks/hook-coexistence.test.js`: ten RUNS entries; the Notification matcher is tested against `notification_type`.
- `plugins/aoforge/hooks/planning-writes.audit.test.js`: a RUNS entry.
- `plugins/aoforge/aoforge/bin/lib/builtin-status.repo.test.cjs`: Interrupt pinned (34 events).
- `docs/built-in-integration-status.md`: rows for the new events.
- `CLAUDE.md`: the hook bullet.

## Decisions Made

See key-decisions. In short:
- `seen_title` keeps a person's `ledger name` choice from being undone.
- The worker starts only when there is work for it.
- A tool call with no open dialog costs one stat.
- Interrupt is a registered event.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Rule (a) as written would undo a `ledger name` choice**
- **Found during:** Task 1
- **Issue:** Copying any `session_title` that differs from the name file would rename the session back to its old `claude -n` title after `ledger name`.
- **Fix:** The name file keeps `seen_title`, and a title is applied only when it changed since last seen. Row 6c covers this.
- **Files modified:** plugins/aoforge/hooks/work-ledger-attention.js
- **Commit:** 7c64e00a

**2. [Rule 3 - Blocking] 83-20's fold counted the new `surfaced` op as a bad line**
- **Fix:** `applyOp` gained `case 'surfaced'` (by id, else by key).
- **Files modified:** plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
- **Commit:** 7c64e00a

**3. [Rule 3 - Blocking] No checker for UserPromptSubmit output, and coexistence test 10 matched Notification on tool_name**
- **Fix:** Added `userPromptSubmitProblems` to hook-output-schema.js, and `matchedValue` (notification_type for Notification) to the coexistence test.
- **Commits:** d05d4cb2, 1075f02c

**4. [Rule 3 - Blocking] The planning-writes audit and the built-in status test also need every new registration**
- **Fix:** Added a RUNS entry to the audit, pinned Interrupt in REQUIRED_EVENTS (34 events), and added rows to `docs/built-in-integration-status.md`.
- **Commits:** 1075f02c, de65355f

### Other differences from the TRD

- **The worker starts only when there is work.** The TRD said "one startWorker per appended batch"; the worker now starts only when `plan` leaves actions or a wake time (row 14). Otherwise an empty Stop would spawn a process for nothing.
- **`surfaced` carries `{id, key}`.**
- **A payload with no session_id takes the cheap, quiet path.**
- **CLAUDE.md is at 19997 of its 20000 characters.** To fit the new bullet, I shortened three bullets I did not write: work-ledger-hook, sync-runtime ("No runtime-state migration since 3.1.0." removed) and merge-preflight ("; replaces merge-preflight.sh" removed; that file no longer exists). I also shortened the hook-markers line. 83-25's docs will need room.
- **The commit CLI is the dispatch's.** I committed with `~/.claude/aoforge/bin/aof-tools.cjs`, as the dispatch said, not the TRD's repo path.
- **The SessionEnd timeout of 5 has no effect.** Plugin hooks cannot raise SessionEnd's 1.5 s.
- **docs/HOOKS-REFERENCE.md is not updated.** That is left to 83-25.
- **Preflight UNPROVEN.** The dispatch named no REPO_ROOT or WAVE_BASE. I recorded the checkout as `git rev-parse --show-toplevel` = this worktree, branch feat/ledger-client-83, HEAD 0be25920 at start.

## Issues Encountered

- CLAUDE.md went over its context-budget cap three times while I added the bullet (20203, then 20084, then 20014 characters). I trimmed it as listed above.
- The full suite waited about 55 minutes for the one heavy slot, which another session's Flutter build_runner held. The coordinator then narrowed this run to 83-22 only, so resource use comes first.

## User Setup Required

None. The hook is quiet on a machine without the work ledger set up.

## Next Objective Readiness

- 83-23 (digest) and 83-24 (skill) can read the journal and the name file as before.
- 83-27 and 83-28 build on the marker and the `surfaced` op.
- 83-25 must update docs/HOOKS-REFERENCE.md, and has only 3 characters of CLAUDE.md room left.

## Self-Check: PASSED

- FOUND: plugins/aoforge/hooks/work-ledger-attention.js, work-ledger-attention.test.js, work-ledger-attention.cost.test.js
- FOUND: d05d4cb2, 7c64e00a, 1075f02c, de65355f
- Every row of this TRD passed in its scoped runs; the full suite failed only on the base node-pty tests and on this TRD's own roadmap box, which finalize ticks.
