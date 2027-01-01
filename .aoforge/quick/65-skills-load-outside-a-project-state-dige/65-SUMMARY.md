---
quick: 65
title: "Skills load outside a project: state digest --raw exits 0 (#207)"
subsystem: state
tags: [aof-tools, skills, state-digest]
provides: ["state digest --raw exits 0 with one line in a folder with no .aoforge/STATE.md", "guard: every skill load-time command exits 0 in a folder with no project"]
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/state.cjs
    - plugins/aoforge/aoforge/bin/lib/state-digest.test.cjs
    - plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs
    - CHANGELOG.md
key-decisions:
  - "Only --raw with ENOENT exits 0; the plain form and any other read error keep exit 1"
verification:
  tdd_evidence: true
  test_pairing: true
completed: 2027-01-01
---

# Quick 65: Skills load outside a project

**`aof-tools state digest --raw` now prints `No AOForge project here (no .aoforge/STATE.md)` and exits 0, so the 14
skills that run it at load time load in a folder with no project.**

## Progress

- [x] Task 1: Failing tests — 230bb4f4
- [x] Task 2: The fix — a4881b9a

## Accomplishments

- `cmdStateDigest` answers a missing STATE.md under `--raw` with one line and exit 0. Doc comment updated.
- `context-budget.repo.test.cjs` case 7 runs every distinct skill load-time command from this checkout in an empty
  folder and names any that fails, with its skills.
- `state-digest.test.cjs` case 12 pins both forms.
- CHANGELOG `### Fixed` entry under `## [Unreleased]`.

## Facts checked before editing

- 14 skills run `state digest --raw` (confirmed by search and by case 7's failure list): awareness, build,
  execute-objective, list-objective-assumptions, micro, milestone, objective, overlap, quick, status, todo, tui,
  verify-work, workstreams.
- The only other load-time command, `roadmap digest --raw`, already exits 0 with no project.

## Task Evidence

Every run was `~/.local/bin/heavy --light node --test <file>`.

| Task | File | Exit | tests / pass / fail | Status |
|---|---|---|---|---|
| 1 (before the fix) | state-digest.test.cjs | 1 | 12 / 11 / 1 (case 12) | RED as expected |
| 1 (before the fix) | context-budget.repo.test.cjs | 1 | 7 / 6 / 1 (case 7) | RED as expected |
| 2 (after the fix) | state-digest.test.cjs | 0 | 12 / 12 / 0 | PASS |
| 2 (after the fix) | context-budget.repo.test.cjs | 0 | 7 / 7 / 0 | PASS |
| 2 (after the fix) | doc-refs.repo.test.cjs | 0 | 17 / 17 / 0 | PASS |
| 2 (after the fix) | rename-guard.repo.test.cjs | 0 | 27 / 27 / 0 | PASS |

`doc-refs` and `rename-guard` were run after the fix only. The full suite was not run (CI runs it).

## TDD Evidence

Failure output before the fix.

```
✖ 12. no project: state digest --raw says so and exits 0, the plain form exits 1
  AssertionError [ERR_ASSERTION]: Error: STATE.md not found
  1 !== 0

✖ 7. every load-time command exits 0 in a folder with no project
  AssertionError [ERR_ASSERTION]: Claude Code refuses a whole skill when one of its load-time commands exits non-zero
  + 'node ~/.claude/aoforge/bin/aof-tools.cjs state digest --raw 2>/dev/null (exit 1; skills: awareness, build, execute-objective, list-objective-assumptions, micro, milestone, objective, overlap, quick, status, todo, tui, verify-work, workstreams)'
```

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | 230bb4f4 | test |
| 2 | a4881b9a | fix |

## Deviations from Plan

**1. Commit trailer.** The dispatch asked for `Co-Authored-By: Claude Opus 5.6`. Both commits carry
`Co-Authored-By: Claude Sonnet 5.6`: the executor was Sonnet 5.6 and the session's attribution rule names that line.
Nothing is pushed, so it can be amended.

Code and tests: as written in the job.

## Issues Encountered

**Not fixed, outside this job: a pre-rename project.** In a folder that has only `.planning/`, `state digest --raw`
still exits 1. The legacy-layout guard refuses it before dispatch, because `help.cjs` marks `state` (and `roadmap`)
`mutates: true`. Checked for `state digest --raw` in a scratch folder. So the skills that run either digest still do
not load there, and their `2>/dev/null` discards the message that names the fix. `/aoforge:adopt` runs no load-time
command, so it still loads.

## User Setup Required

None.

## Self-Check: PASSED

Both commits are in `git log` on `fix/207-digest-no-project` with the four listed files; the only untracked path is the
quick task's own folder.
