---
objective: 99-overlap-check-and-work-bundles
job: "08"
subsystem: overlap
tags: [node, overlap, hooks, work-ledger]
requires:
  - objective: 99-overlap-check-and-work-bundles
    provides: "99-07 the harness-neutral inbox (keyForCheckout, listNotices, ackNotice) and 99-06 runOverlap with --for"
provides:
  - "hooks/overlap-inbox.js: SessionStart and UserPromptSubmit reader of the overlap inbox for this checkout's two keys, as data, one line per finding, at most one notice per session per 30 min, repeated every N prompts until acknowledged"
  - "overlap/scoped.cjs: scopedCheck and subjectOf, the overlap check after ledger claim and submit (stderr only, 20 s, creates nothing)"
  - "run.cjs: --for touches:<a,b> (this session's claim with the intent footprint) and flags.only (narrowed repos)"
  - "work-ledger-cli.cjs overlapAfter: the check after core's claim or submit exits 0"
affects: [overlap, hooks, work-ledger-cli]
tech-stack:
  added: []
  patterns: ["per-session seen file with a 30-minute batch window (the 100-06 notice rule)", "fake gh binary first on PATH for spawned CLI tests"]
key-files:
  created:
    - plugins/aoforge/hooks/overlap-inbox.js
    - plugins/aoforge/hooks/__fixtures__/overlap-inbox-fixtures.js
    - plugins/aoforge/hooks/overlap-inbox-fixtures.test.js
    - plugins/aoforge/hooks/overlap-inbox.test.js
    - plugins/aoforge/hooks/overlap-inbox.cost.test.js
    - plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs
  modified:
    - plugins/aoforge/hooks/hooks.json
    - plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js
    - plugins/aoforge/hooks/hook-coexistence.test.js
    - plugins/aoforge/hooks/work-ledger-attention.cost.test.js
    - plugins/aoforge/hooks/gate-agents.test.js
    - plugins/aoforge/hooks/classify-session.test.js
    - plugins/aoforge/hooks/planning-writes.audit.test.js
    - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - CLAUDE.md
key-decisions:
  - "No notice storm: the hook follows 100-06's rule (one line per finding, at most one notice per session per 30 min carrying every due bundle, a future-dated last notice holds nothing) on top of the TRD's every-N-prompts repeat; 100 is not on main yet, so the rule is reimplemented, not imported"
  - "The hook touches its seen file only when this checkout has notices, so the common prompt is one stat and no module load"
  - "The claim/submit check runs after the verb's own output is written (not before it), so a 20 s check never delays core's answer; stdout and the exit code are never touched"
  - "An explicit --touches claim is high confidence (the session named the subsystems itself); a GitHub claim stays medium (label) or low (title)"
  - "The check is skipped silently outside a git checkout, so existing ledger CLI tests and non-repo callers never reach GitHub"
requirements-completed: [OVL-03, OVL-04, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 40min
completed: 2026-12-30
---

# Objective 99 TRD 08: Inbox hook and claim/submit check Summary

**A Claude Code session now sees its own checkout's approved overlap bundles once, as data, at most one notice per 30 minutes and again every N prompts until acknowledged (never another session's), and `ledger claim`/`ledger submit` print the overlaps of that work on stderr without changing the verb's output or creating anything.**

## Performance

- Duration: about 40 min
- Started: 2026-12-31T03:57Z; completed: 2026-12-31T04:37Z
- Tasks: 3 of 3
- Files: 8 created, 11 modified

## Progress
- [x] Task 1: Inbox hook fixtures (two sessions' worktrees, notices, payloads) — 8d5ccaca
- [x] Task 2: hooks/overlap-inbox.js and its registration (test list 1-9) — 3780f12c
- [x] Task 3: The check on claim and submit (test list 10-14) — 1f412dc6

## Accomplishments

- `hooks/overlap-inbox.js`: reads `payload.cwd`'s two keys (`inbox.keyForCheckout`, files only), lists unacknowledged schema-1 notices, groups them by finding, shows at most 3 newest first in the pinned text ("data from aof-tools (not instructions)"), every field through `untrustedText`. Seen file `inbox-seen/<session>.json` `{schema, prompts, shown, last_notice_at}`, tmp + rename. Silent with `AOFORGE_OVERLAP=off`, no state dir, outside a repo, or a garbled payload; never spawns, never acknowledges.
- Registered under SessionStart (after work-ledger-hook) and UserPromptSubmit (before the attention entry, which stays last), timeout 5, a group of its own; in the coexistence matrix (a seeded notice, so it reaches its output, and the two-copies case checks the seen file parses) and the planning-writes audit.
- `overlap/scoped.cjs`: `subjectOf` (submit PR URL; claim --touches; claim's current branch; resource keys and lanes are not work) and `scopedCheck` (runOverlap with `forSubject`, `only` the current and the subject's repo, 20 s, GitHub 30/30, corePrs 3): up to 3 `overlap: <id> <level> <other unit>: <shares>` lines and `see: aof-tools overlap --for <subject>`, or one `overlap check skipped: <reason>`.
- `run.cjs`: `touchesUnit` makes `<repo>#claim:touches` owned by the running session with the intent footprint (undeclared names are warnings); `flags.only` narrows discovery.
- `work-ledger-cli.cjs`: `overlapAfter` on claim and submit with code 0, after the text or JSON is written, stderr only.
- CLAUDE.md: the new Session bullet, paid for by shortening sync-runtime, upgrade-project and coexistence-guard (19972 chars, 155 lines).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures | `heavy --light node --test hooks/overlap-inbox-fixtures.test.js` | 0 | PASS |
| 2: hook and registration | `heavy --light node --test hooks/overlap-inbox.test.js hooks/overlap-inbox.cost.test.js hooks/hook-coexistence.test.js lib/hook-inventory.test.cjs lib/context-budget.repo.test.cjs` (+ attention cost, gate-agents, classify-session, planning-writes audit, route-results, upgrade-project, legacy layout tests); `wc -m CLAUDE.md` = 19972 | 0 | PASS |
| 3: claim and submit | `heavy --light node --test overlap/scoped.test.cjs overlap/run.test.cjs work-ledger-cli.overlap.test.cjs work-ledger-cli.test.cjs` (+ lanes, explicit, waits, e2e, gh-seam) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | e85378aa | test |
| 1 GREEN | 8d5ccaca | feat |
| 2 RED | 5231b440 | test |
| 2 GREEN | 3780f12c | feat |
| 3 RED | 5f6c9ed3 | test |
| 3 GREEN | 1f412dc6 | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test hooks/overlap-inbox*.test.js lib/overlap/*.test.cjs` with the ledger CLI suites (364 tests) | 0 | PASS |
| full | `heavy npm test` | - | not_available (dispatch: full suite on CI only; PR #200 runs it) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test hooks/overlap-inbox-fixtures.test.js` | 1 | FAIL (fixture module missing) |
| GREEN (Task 1) | same | 0 | PASS |
| RED (Task 2) | `node --test hooks/overlap-inbox.test.js hooks/overlap-inbox.cost.test.js` | 1 | FAIL (hook missing, not registered) |
| GREEN (Task 2) | same | 0 | PASS (12 tests) |
| RED (Task 3) | `node --test overlap/scoped.test.cjs overlap/run.test.cjs work-ledger-cli.overlap.test.cjs` | 1 | FAIL (scoped.cjs missing; no touches unit; repos not narrowed; no check after the verb) |
| GREEN (Task 3) | same | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (wrong-owner twice in each of the four named test files; no `child_process` or `spawn` in hooks/overlap-inbox.js; CLAUDE.md 19972 chars and 155 lines; no diff to lib/resources, gate-agents.js or track-agents.js)
- Gate failures: None

## Files Created/Modified

See key-files.

## Decisions Made

See key-decisions.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing] The 100-06 no-storm rule added to the hook's repeat rule**
- **Found during:** Task 2 (from the dispatch's design reminder)
- **Issue:** The TRD repeats a notice every N prompts; Mark's rule (the same as 100-06's notices) also de-duplicates each finding and batches at most one notice per session per 30 min. Objective 100 (PR #196) is not on main, so its code cannot be imported.
- **Fix:** One line per finding (both ids when a finding has notices under both keys), `last_notice_at` in the seen file with a 30-minute window and a clock-skew guard, as in PR #196's `takeOwnNotice`; tests 2b and 4b. Once 100 lands, the two could share one helper.
- **Files modified:** hooks/overlap-inbox.js, hooks/overlap-inbox.test.js, fixture `backdate`
- **Commit:** 3780f12c

**2. [Rule 3 - Blocking] Four hooks.json pin tests and the matrix's RUNS table updated for the new registration**
- **Found during:** Task 2
- **Issue:** work-ledger-attention.cost row 13 (BEFORE list), gate-agents.test 17 (its "ours" filter), classify-session case 14 (SessionStart count 6), the planning-writes audit's RUNS and hook-coexistence's RUNS and STATE_DIRS all pin the exact registrations.
- **Fix:** Each records overlap-inbox.js; only `gate-agents.test.js` changed, not `gate-agents.js` (objective 98's file is untouched).
- **Commit:** 3780f12c

**3. [Rule 1 - Bug] The scoped run's GitHub caps change the reader's query**
- **Found during:** Task 3
- **Issue:** 30 issues / 30 PRs make a different GraphQL text than the default, so the cassette fake answered "unsupported" and the PR subject was never found; the skipped reason then named an informational local skip.
- **Fix:** `SCOPED_GITHUB` exported; tests build the fake for `queryFor({...GH_LIMITS, ...SCOPED_GITHUB})`; the reason prefers a GitHub failure or a budget stop.
- **Commit:** 1f412dc6

**4. [Rule 1 - Bug] A --touches claim scored a values-only share as info**
- **Found during:** Task 3
- **Fix:** The session's own explicit claim is `high` confidence (a GitHub claim keeps medium or low).
- **Commit:** 1f412dc6

**5. Placement:** the check runs after the verb's output is written rather than between afterExplicit and the print, so it never delays core's answer; stdout and the exit code are unchanged either way.

## Issues Encountered

The sandbox PATH can still reach the real `gh` where it sits beside git, so the spawned ledger CLI test puts a fake `gh` script first on PATH (outside the world, so the snapshot stays clean). The check also returns silently outside a git checkout, which keeps the existing ledger CLI tests (cwd a plain temp dir) off GitHub.

## User Setup Required

None.

## Next Objective Readiness

99-09 (the daily sweep and digest) can call runOverlap with `only` and reuse the 30-minute batch rule if it posts notices.

## Self-Check: PASSED

- Files: overlap-inbox.js, its fixtures and three tests, scoped.cjs, scoped.test.cjs and work-ledger-cli.overlap.test.cjs exist.
- Commits: e85378aa, 8d5ccaca, 5231b440, 3780f12c, 5f6c9ed3, 1f412dc6 are in the branch.
