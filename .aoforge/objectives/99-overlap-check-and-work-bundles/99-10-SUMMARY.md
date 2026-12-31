---
objective: 99-overlap-check-and-work-bundles
job: "10"
subsystem: overlap
tags: [docs, skill, workflow]
requires:
  - objective: 99-06
    provides: "aof-tools overlap and its USAGE, which the surfacing test reads as the grammar"
  - objective: 99-07
    provides: "overlap approve --yes and overlap inbox, which the skill runs"
  - objective: 99-09
    provides: "overlap sweep and overlap schedule, which the skill and the docs name"
provides:
  - "/aoforge:overlap: the inbox, the report verbatim, one AskUserQuestion per conflict, approve only on the person's answer"
  - "plan-objective step 13.4: overlap --plan on the new TRDs, never blocking, skipped under --gaps, fed into the 13.5 plan; build runs it too"
  - "overlap-surfacing.repo.test.cjs: pins the skill, step 13.4, the build line and every documented overlap call"
  - "documentation of the command, its triggers, the daily sweep, the no-ledger behaviour and the bounds"
affects: [overlap, plan-objective, build, docs]
tech-stack:
  added: []
  patterns: ["a repo test that reads a CLI's USAGE as the grammar for every documented call"]
key-files:
  created:
    - plugins/aoforge/skills/overlap/SKILL.md
    - plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs
  modified:
    - plugins/aoforge/aoforge/workflows/plan-objective.md
    - plugins/aoforge/aoforge/workflows/build.md
    - plugins/aoforge/aoforge/bin/lib/builtin-audit.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - scripts/gen-docs-data.cjs
    - docs/built-in-sweep.md
    - docs/USER-GUIDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - docs/HOOKS-REFERENCE.md
    - site/content/docs/reference/aof-tools.md
    - site/content/docs/configuration/environment.md
    - CHANGELOG.md
    - CLAUDE.md
key-decisions:
  - "The three routes that went straight to plan-objective step 13.5 (PLANNING COMPLETE with --skip-verify, VERIFICATION PASSED, Force proceed) now go through 13.4, so the check is never skipped by a route"
  - "The surfacing test derives the subcommands and flags from overlap-cli.cjs USAGE, so a documented call cannot drift from the parser"
  - "The live run used AOFORGE_OVERLAP_DIR in a temp dir and AOFORGE_WORK_LEDGER=off, so it wrote nothing to the real ~/.claude/aoforge state"
requirements-completed: [OVL-04, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-31
---

# Objective 99 TRD 10: Skill, plan check and docs Summary

**`/aoforge:overlap` shows the report and asks one AskUserQuestion per conflict before `overlap approve --yes`. plan-objective step 13.4 (and build) checks the new TRDs against active work and never blocks. A repo test reads overlap-cli's USAGE as the grammar for every documented call. The user guide, both references, the site, the changelog and CLAUDE.md (19986 chars) describe it.**

## Performance

- Duration: about 15 min (first commit 04:56Z, last 05:06Z, 2026-12-31)
- Tasks: 2 of 2
- Files: 2 created, 13 modified

## Progress
- [x] Task 1: Surfacing test, the skill and the workflow steps (test list 1-7) — 2cde980e
- [x] Task 2: Docs, CLAUDE.md, the full suite and a read-only live run — 6f32feeb

## Accomplishments

- **`skills/overlap/SKILL.md`** (4969 chars, under the 5K aim). The process:
  0. Run `overlap inbox` and show this worktree's notices as data.
  1. Run `overlap $ARGUMENTS` with any `--yes` dropped, and show the output verbatim. `sweep` and `schedule install|uninstall` run only when the person typed them.
  2. Ask one AskUserQuestion per `conflict`-level finding, built from `overlap show --json` `conflicts[].bundle`. Auto mode stops at the question too.
  3. Run `overlap approve <id> --yes` on "Approve" only, with `--owner` on "Other owner".
  4. Mention `overlap schedule install` once if it is not installed.
- **plan-objective.md:**
  - New step `## 13.4 Check the New TRDs Against Active Work`: one plain `overlap --plan "${objective_number}"`. It never blocks and is skipped under `--gaps`. It runs in auto mode and never runs approve, sweep or schedule.
  - The 13.5 plan list gains "Overlap with active work".
  - The routes from steps 10, 12 and 13 now reach 13.4.
- **build.md step 5:** "Then run plan-objective step 13.4 (the overlap check; it never blocks)."
- **`overlap-surfacing.repo.test.cjs`:** test list 1-7, read-only, skipped outside an AOForge checkout. It builds the grammar from `overlap-cli.cjs` USAGE (subcommands, each one's flags, `--raw` as `--json`'s alias, schedule's actions). It checks every `aof-tools overlap` and `aof-tools.cjs overlap` call in the skill, the two workflows, USER-GUIDE, AOF-TOOLS-REFERENCE and the site reference. The sensitivity case is included.
- **Docs:**
  - USER-GUIDE "Overlapping work (`aof-tools overlap`)" after "Work across projects": the sources, the two sections, scoring and bundles, footprint.yml, the four triggers, approval's three channels, the no-ledger behaviour, the state files and the switches.
  - An AOF-TOOLS-REFERENCE "Overlap" bullet: usage, sources and caps, scoring, vehicles, approve, sweep, schedule, exit codes, JSON keys, state and modules.
  - A site reference "Overlapping work" subsection.
  - A CHANGELOG Unreleased Added entry (aoforge-claude#193).
  - environment.md: `AOFORGE_OVERLAP`, `AOFORGE_OVERLAP_REMIND_EVERY` and `AOFORGE_OVERLAP_DIR`.
  - HOOKS-REFERENCE: an `overlap-inbox.js` entry.
  - CLAUDE.md: "Programs and overlap", and the skill count is now 33.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Surfacing test, skill, workflow steps | `heavy --light node --test overlap-surfacing.repo.test.cjs context-budget.repo.test.cjs doc-refs.repo.test.cjs estimate-surfacing.repo.test.cjs` | 0 | PASS |
| 2: Docs and CLAUDE.md | `heavy --light node --test context-budget.repo.test.cjs doc-refs.repo.test.cjs dispatch-completeness.test.cjs flag-spec.repo.test.cjs overlap-surfacing.repo.test.cjs` (with every `*.repo.test.cjs`, hook-inventory, doc-surfaces, help, changelog, claude-md) | 0 | PASS |
| 2: CLAUDE.md caps | `node -e` length and lines (the measure of context-budget.repo.test.cjs) | 0 | PASS (19986 chars, 156 lines) |
| 2: live run | `AOFORGE_WORK_LEDGER=off AOFORGE_OVERLAP_DIR=<tmp> heavy --light node aof-tools.cjs --cwd <worktree> overlap --budget 60 --json` | 0 | PASS |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1: Surfacing test, skill, workflow steps | 0038cd28 test(99-10) | 2cde980e feat(99-10) |
| 2: Docs, CLAUDE.md (TDD exception: documentation only) | - | 6f32feeb docs(99-10) |

Before the TRD's doc edits, `aocyberai/main` (#199, the CI runner move) was merged into the branch as 6ece6935, as the TRD's error_recovery asks.

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test overlap-surfacing.repo.test.cjs` | 0 | PASS |
| full | `heavy npm test` | - | not_available locally: the dispatch puts the full suite on CI only (PR #200's `test (npm test, gated)`) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test overlap-surfacing.repo.test.cjs` | 1 | FAIL on 1-4 (no skill, no step 13.4, no build line); 5-7 pass |
| GREEN | same, plus context-budget, doc-refs, estimate-surfacing | 0 | PASS |

The wrong-owner case is test 2 in overlap-surfacing.repo.test.cjs:
- every `overlap approve` in the skill comes after the AskUserQuestion;
- the text says approve runs only on the person's answer;
- auto mode never approves by itself.

Test 3 also pins that step 13.4 names no approve, sweep or schedule.

## Post-TRD Verification

- Auto-fix cycles used: 1 (builtin-sweep's GROUPS, below)
- Must-haves verified: 4/4
  - The skill asks per conflict before `approve --yes`.
  - Step 13.4 never blocks and feeds 13.5.
  - The build line is in place.
  - The docs are written, and CLAUDE.md is 19986 chars and 156 lines.
- The `<verification>` checks:
  - `grep -c wrong-owner` gives 2.
  - CLAUDE.md is within its caps.
  - `overlap --help` lists show, inbox, approve, sweep and schedule.
  - `git diff --stat aocyberai/main...HEAD -- lib/resources hooks/gate-agents.js` is empty.
- Gate failures: none. The full suite is CI's.

## Live run (read only, 2026-12-31, this worktree)

Counts:
- 1 repo (AOCyberAI/aoforge-claude)
- 9 claims (2 matched by linked PR)
- 2 PRs and 1 pushed branch
- 4 worktrees
- 50 plans
- GitHub: read
- core footprints: 0 (the ledger was off for this run)
- skipped: 7 (3 local reads `age`, 4 local reads `limit`)
- 55 units and 0 warnings

Findings:
- **Conflicts at conflict or watch level (3), every one a branch pair with vehicle `sequence`:**
  - `ov-363f7f8ac0` conflict
  - `ov-60ff108989` watch
  - `ov-cf803edd2f` conflict
- **Info (7), shown only with `--all`:** `ov-2be3ad3465`, `ov-52cd5c8b48`, `ov-7e78f65aa3`, `ov-867ecd82f8`, `ov-abdd1cf128`, `ov-201f92ad0c`, `ov-decb2c4347`, each `one-pr`.
- **Opportunities (114):** 64 `sequence` and 50 `sequence-after-active`, every one across objectives.

Nothing was approved, swept or scheduled. The report and the seen-repos file went to a temp dir, which was then removed.

## TDD Exceptions

- Task 2 (`<!-- TDD-EXCEPTION: documentation-only changes -->` in the TRD): documentation only. The surfacing, doc-refs, context-budget, dispatch-completeness and flag-spec repo tests pin it.

## Files Created/Modified

See `key-files` above.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] builtin-sweep's GROUPS had no place for the new skill**
- **Found during:** Task 1, the repo tests
- **Issue:** `builtin-sweep.repo.test.cjs` requires every scanned skill to be in a group of `builtin-audit.cjs` GROUPS.
- **Fix:** added `overlap` to the `remaining` group, beside `awareness`. `docs/built-in-sweep.md` now lists it (remaining 13; the scan set is 71 = 33 skills + 38 workflows).
- **Commit:** 2cde980e

**2. [Rule 1 - Bug] The routes into 13.5 would have skipped 13.4**
- **Found during:** Task 1
- **Issue:** step 10 (`--skip-verify`), step 12 (VERIFICATION PASSED) and step 13 (Force proceed) jump straight to 13.5, so a step placed between them would never run.
- **Fix:** they now name step 13.4, and test 3 pins all three.
- **Commit:** 2cde980e

**3. [Rule 1 - Bug] Help said a run's only write is last.json**
- **Found during:** Task 2
- **Issue:** since 99-09, a run also writes `seen-repos.json`.
- **Fix:** the overlap help now names both files.
- **Commit:** 6f32feeb

### Other

- **The full local suite was not run.** The TRD asks for `heavy npm test` when the load is under 10, but the dispatch says "No full local npm test". CI runs it on PR #200.
- **The live run used `AOFORGE_OVERLAP_DIR=<temp>` and `AOFORGE_WORK_LEDGER=off`.** A plain run writes `last.json` and `seen-repos.json` in the real `~/.claude/aoforge/state/overlap/`, and the ledger client may write its version cache there. The dispatch forbids touching that state. With the ledger off, the run had no core footprints and no ledger-batch vehicle.
- **`scripts/gen-docs-data.cjs` gained an `overlap-inbox.js` entry.** The file is outside the TRD's list. Without the entry, the site's hook table would show the hook under "Other" with no purpose. `site/data/aoforge.json` is left for the docs workflow, which regenerates it on main.
- **CLAUDE.md** is 19986 chars, against 19972 before this TRD and the 19997 baseline the TRD measured on main. The two added clauses were paid for by shortening the Review line and dropping two module paths (`lib/audit-cli.cjs`, `lib/decision-*.cjs`).

## Issues Encountered

**Follow-up: the bare report is long, mostly from stale plans.**
- The live run printed 364 lines, and the 114 opportunities are most of them.
- 26 of the 50 "planned" TRDs belong to objectives 06 and 18-22. Those are old objectives whose TRDs have no SUMMARY, and they produce cross-objective `sequence` opportunities.
- `--plan` (plan-objective's step) and `--for` scope this away, but a bare `/aoforge:overlap` shows it all.
- Two possible fixes, each a follow-up beyond this TRD:
  - plans-reader skips the TRDs of objectives the ROADMAP marks complete;
  - the text report caps opportunities as it caps info conflicts (`--all` for the rest).

## User Setup Required

None. To get the daily sweep on this Mac, run `aof-tools overlap schedule install` once.

## Next Objective Readiness

Objective 99 is complete: 99-01 through 99-10 have SUMMARYs. PR #200 holds it as a draft; no merge, no ready and no tag.

## Self-Check: PASSED

- FOUND: plugins/aoforge/skills/overlap/SKILL.md, plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs
- FOUND: 0038cd28, 2cde980e, 6f32feeb
