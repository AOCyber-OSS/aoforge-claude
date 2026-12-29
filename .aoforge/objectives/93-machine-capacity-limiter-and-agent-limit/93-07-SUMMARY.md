---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "07"
subsystem: resources
tags: [node, hooks, limiter, tdd]
requires:
  - objective: 93-03
    provides: "classifyCommand, applyRewrites"
  - objective: 93-05
    provides: "bin/aof-slot.cjs"
provides: ["limit-heavy.js: heavy Bash commands rewritten through aof-slot.cjs with updatedInput", "pre-bash.js carries one updatedInput through the merge", "hook-runner models updatedInput"]
affects: [93-09]
tech-stack:
  added: []
  patterns: ["PreToolUse updatedInput rewrite with no permissionDecision", "fail open with one stderr line"]
key-files:
  created:
    - plugins/aoforge/hooks/limit-heavy.js
    - plugins/aoforge/hooks/limit-heavy.test.js
  modified:
    - plugins/aoforge/hooks/pre-bash.js
    - plugins/aoforge/hooks/pre-bash.test.js
    - plugins/aoforge/hooks/pre-bash-equivalence.test.js
    - plugins/aoforge/hooks/__fixtures__/hook-runner.js
    - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
    - plugins/aoforge/hooks/hook-coexistence.test.js
    - plugins/aoforge/hooks/guard-no-progress-decision.test.js
    - CLAUDE.md
key-decisions:
  - "limit-heavy.js returns updatedInput and never a permissionDecision, so the user's permission rules still decide the rewritten command"
  - "pre-bash.js drops a rewrite when the merged decision is deny, and drops every rewrite (with a stderr note) when two hooks rewrite"
  - "The runner path is ~/.claude/aoforge/bin/aof-slot.cjs when the mirror has it, else the plugin's absolute path"
requirements-completed: [RES-06, RES-09]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 24min
completed: 2026-12-28
---

# Objective 93 TRD 07: The limiter hook Summary

**PreToolUse(Bash) hook limit-heavy.js, dispatched by pre-bash.js, rewrites heavy commands through bin/aof-slot.cjs with updatedInput and no permissionDecision; pre-bash merges exactly one rewrite.**

## Performance

- Duration: about 24 min of work (spread across the 93-08 start while the suite ran)
- Started: 2026-12-28
- Completed: 2026-12-28
- Tasks: 3 of 3
- Files modified: 10

## Progress
- [x] Task 1: limit-heavy.js — 7615eb5c
- [x] Task 2: updatedInput in pre-bash.js and the hook-runner model — 25bc9c49
- [x] Task 3: End-to-end through a real shell, and CLAUDE.md — c33af469

## Accomplishments

- `hooks/limit-heavy.js` (header `DISPATCHED-BY: pre-bash.js`): `buildRewrite(payload, opts)` classifies the command (93-03) and returns `updatedInput` with every other tool_input field kept. The wait is the call's timeout minus 20 s for a foreground call (default timeout 120 s gives 100) and `max_wait_minutes * 60` for a background call. There is one context line: `[aoforge] go test routed through the heavy-job limiter (exit 75 = gave up waiting; node ~/.claude/aoforge/bin/aof-tools.cjs resources slots)`. A labelled heavy command that is not rewritten gets one `[aoforge] limiter: ...` note. Any error fails open, with the stderr line `[aoforge] limit-heavy skipped: <msg>`.
- Before and after, as the model sees it: `go test ./...` becomes `node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...`.
- There is no rewrite for: non-Bash tools, Monitor, already-limited commands, an `AOFORGE_LIMIT=off` prefix, `resources.enabled` false, or Windows.
- `hooks/pre-bash.js` dispatches six hooks. A single rewrite passes through as `updatedInput`. A deny drops the rewrite and that hook's context line. Two rewrites are both dropped, with the note `[aoforge] <files> each rewrote the command; running it as written`.
- `hooks/__fixtures__/hook-runner.js` `composeEvent` models `updatedInput` (single producer, not blocked).
- End to end (case 15): pre-bash, then `/bin/sh` with a `go` shim on PATH, runs the job through the real runner. The job record's label is `go test`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: limit-heavy.js | `heavy --light node --test hooks/limit-heavy.test.js` | 0 | PASS |
| 2: updatedInput in pre-bash | `heavy --light node --test hooks/pre-bash.test.js hooks/pre-bash-equivalence.test.js` | 0 | PASS (90 tests) |
| 3: e2e and CLAUDE.md | `heavy --light node --test hooks/limit-heavy.test.js lib/hook-inventory.test.cjs lib/context-budget.repo.test.cjs lib/doc-refs.repo.test.cjs` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 9b47c09e | test |
| 1 GREEN | 7615eb5c | feat |
| 2 RED | b4ea41e0 | test |
| 2 GREEN | 25bc9c49 | feat |
| 3 | c33af469 | docs |
| fix | 7837489f | fix (no-progress decision test 10) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped tests | `heavy --light node --test hooks/limit-heavy.test.js hooks/pre-bash.test.js hooks/pre-bash-equivalence.test.js` | 0 | PASS |
| full suite | `heavy npm test` | 1 | PASS apart from known failures: 16300 tests, 16201 pass, 13 fail, 86 skipped |

Full-suite failures:
- aoforge-watch (5) and handoff-e2e (6): the known base failures.
- roadmap-reconcile E2E1: the mid-TRD SUMMARY that exists before `trd finalize`. It passes after finalize, as in 93-06.
- guard-no-progress-decision 10: caused by this TRD. `go test` now gets an `updatedInput` through pre-bash. Fixed in 7837489f: the case asserts no `permissionDecision`, which is what its name says. Re-run green: 31 tests.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `heavy --light node --test hooks/limit-heavy.test.js` | 1 | FAIL: module missing |
| GREEN (Task 1) | same | 0 | PASS |
| RED (Task 2) | `heavy --light node --test hooks/pre-bash.test.js hooks/pre-bash-equivalence.test.js` | 1 | FAIL: no updatedInput in the merge |
| GREEN (Task 2) | same | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 1 (the no-progress decision case)
- Must-haves verified: 5/5. `rg permissionDecision hooks/limit-heavy.js` is empty.
- Gate failures: none beyond the known base failures

## Files Created/Modified

- `plugins/aoforge/hooks/limit-heavy.js`, `limit-heavy.test.js` (new)
- `plugins/aoforge/hooks/pre-bash.js`, `pre-bash.test.js`, `pre-bash-equivalence.test.js`
- `plugins/aoforge/hooks/__fixtures__/hook-runner.js`, `__fixtures__/bash-corpus.js`
- `plugins/aoforge/hooks/hook-coexistence.test.js` (a comment: five → six)
- `plugins/aoforge/hooks/guard-no-progress-decision.test.js` (case 10)
- `CLAUDE.md`

## Decisions Made

- The hook gives no permission decision. A rewritten heavy command is subject to the user's own permission rules, and doctor check 41 (93-09) reports a setup where that would prompt.
- The runner path prefers the runtime mirror (`~/.claude/aoforge/bin/aof-slot.cjs`), so the command the model sees is short and stable across plugin versions.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] guard-no-progress-decision case 10 expected empty pre-bash output for `go test`**
- **Found during:** the full suite
- **Issue:** `go test ./...` is a heavy command, so pre-bash now carries limit-heavy's `updatedInput`.
- **Fix:** the case asserts that no output carries `permissionDecision` (its stated purpose).
- **Files modified:** plugins/aoforge/hooks/guard-no-progress-decision.test.js
- **Commit:** 7837489f

**2. [Rule 3 - Blocking] CLAUDE.md over the 20000-character cap after the new bullet**
- **Found during:** Task 3
- **Fix:** three reference-pointer sentences were shortened (the old-layout repair note and the decision-model, review and estimation "detail in reference" pointers). The cap was not raised. CLAUDE.md is now 19937 characters.
- **Commit:** c33af469

**3. Test-side changes outside the listed files**
- `pre-bash-equivalence.test.js` `observe()` records `updatedInput`.
- Comments in `hook-coexistence.test.js` say six hooks.

## Issues Encountered

- One full-suite run takes about 6 min through `heavy`, and the light slot is shared with other sessions, so scoped runs sometimes waited.

## User Setup Required

None until the plugin release ships the hook. After that, permissions decide whether a rewritten heavy command prompts; see 93-09 and docs/RESOURCES.md.

## Next Objective Readiness

93-08 (slots view, schedule, lazy refresh) and 93-09 (doctor and docs) build on this.

## Self-Check: PASSED

- FOUND: plugins/aoforge/hooks/limit-heavy.js, limit-heavy.test.js
- FOUND commits: 9b47c09e, 7615eb5c, b4ea41e0, 25bc9c49, c33af469, 7837489f
