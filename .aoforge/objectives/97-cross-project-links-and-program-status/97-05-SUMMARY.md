---
objective: 97-cross-project-links-and-program-status
job: "05"
subsystem: program-links
tags: [docs, cli, cross-project, live-run]
requires:
  - objective: 97-01
    provides: "the commit refusal and the absolute paths that the documents describe"
  - objective: 97-02
    provides: "the project registry and the projects command"
  - objective: 97-04
    provides: "aof-tools program check and status"
provides: ["the guide, reference, template, changelog and site text of objective 97", "the full-suite result", "the recorded live run", "a table under a Depends on value is reported, not dropped"]
affects: [docs, program-links, release]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - docs/USER-GUIDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - CLAUDE.md
    - CHANGELOG.md
    - plugins/aoforge/aoforge/templates/objective.md
    - site/content/docs/reference/aof-tools.md
    - site/content/docs/configuration/config-json.md
    - site/data/aoforge.json
    - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
    - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-file.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-file.test.cjs
key-decisions:
  - "A table under a Depends on value is reported as unread text (depends_table), with whatever hangs on it, so its item is never ready"
  - "A comment after a key that opens a block is dropped by the program-file reader only; yaml-lite is unchanged, because it reads a leading # as text for colours"
  - "PRG-07 is not marked complete: the full suite has two failures on this machine, both of which also occur on the base commit"
requirements-completed: [PRG-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 30min
completed: 2026-12-29
tokens_input: 22929771
tokens_output: 130478
tokens_cache_read: 22463063
tokens_cache_write: 466518
token_model: "claude-sonnet-5-6"
tokens_source: "live"
---

# Objective 97 TRD 05: Documentation, the full suite and the recorded live run

**The new behaviour is documented and one live run on a real program showed both kinds of finding that criterion 6 names; the full suite has two failures, both of which also occur on the base commit, so PRG-07 stays open.**

## Performance

- Duration: about 30 minutes, started 2026-12-30T04:11Z
- Tasks: 2 of 2, and the orchestrator's addition
- Files modified: 15

## Progress
- [x] Task 1: Guide, reference, template, CLAUDE.md, changelog and site data — 5082b667
- [x] Task 2: Full suite, the live run and the name check — (this commit)

## Accomplishments

- A user guide section "Work across projects": `needs:`, proposed links, every key of the program file, the four states and what "delivered" requires, the findings and exit codes, what the commands need and never do, and the project registry. The `commit` refusal is beside the other `commit` text.
- Reference lines for `projects` and `program`, the refusal and the absolute paths; `needs:` in the objective template; `CLAUDE.md` at 19,980 characters and 154 lines; Unreleased changelog entries; the site command reference, the `sibling_repos` row and the regenerated site data.
- Every example in the new guide section was taken from the file and run: the program file and step table parse with no problem, the `needs:` block gives 4 references and nothing malformed, the printed `status` output is the command's own output on that example against a GitHub stand-in, and the `projects` commands and the refusal message ran in throwaway directories.
- A table directly under a "Depends on" value was still dropped without a trace; it is shown now and keeps its item from being ready. `roadmap analyze --raw` on this repository is byte-identical before and after (11,094 bytes), and the reference program's findings and counts are unchanged.
- The program file shape shown in the module's own header was refused when a comment followed `external:` or `steps:`. It is read now.

## Full suite

`npm test` at 5082b667 with a clean tree: **17,209 tests, 17,157 pass, 2 fail, 50 skipped, 0 cancelled**, exit 1, 665 s. Nothing in code or tests changed after it.

Both failures also occur on the base commit 97759e06, run from an export of that commit:

| Failure | On this branch | On the base |
|---|---|---|
| The stack drafter fleet test, one case: it compares a fresh draft with the committed stack profile of a real sibling repository on this machine | fails, a new conflict on the `test` command | fails with the identical conflict (that file: 33 tests, 12 pass, 1 fail, 20 skipped) |
| `watcher-shell.test.cjs` W-3 (fish) | hung; I stopped the test's own `fish` child and it failed `-1 == 0` | hung the same way; same result after stopping the child (83 tests, 42 pass, 1 fail, 40 skipped) |

Neither test, nor the code it covers, was changed by this objective. The fleet test is written to skip where the sibling repositories are absent. Nothing was pushed, so the gated CI run has not happened.

## An existing project sees no change (PRG-07)

Identical copies of a throwaway project with no `needs:` and no registry were run with the installed 3.4.0 and with this branch: `roadmap analyze` (text and `--raw`), `intent resolve` for two objectives, `validate health`, and three commits (a gitignored path alone, the same beside a tracked file, and from a subdirectory). The outputs, the resulting trees and the status are identical. With `needs:` added to an OBJECTIVE.md (one entry of it malformed) both releases again give identical output, and `intent resolve` and `validate health` report nothing new.

## Live run

- Date: 2026-12-30 (UTC).
- Both commands ran. `program check`: 27.2 s as text, 26.1 s as `--json`. `program status`: 25.1 s as text, 56.7 s as `--json`.
- Members: 8 read, 0 unreadable.
- By state: done 0, ready 5, blocked 23, unknown 0.
- By finding kind: `table_order` 4, `table_omits` 7, `note` 10, `unparsed` 5, `outside_program` 3, `table_implied` 2, `table_unparsed` 1.
- Longest chain: 4.
- A same-step need: **pass**.
- A need the table omits: **pass**.
- Before and after comparison: **pass**, with one difference explained under Issues Encountered.
- Counts match the expected ones: yes.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| Addition: table under a value | `node --test` over the roadmap and program test files (459 pass) and a byte compare of `roadmap analyze --raw` | 0 | PASS |
| Comment after a block key | `node --test program/program-file.test.cjs program/program-cli.test.cjs` (58 pass) | 0 | PASS |
| 1: Documentation | the five guard tests of the TRD (66 pass), then those with six more repository guards (116 pass) | 0 | PASS |
| 1: CLAUDE.md size | `node -e` on its length: 19980 characters, 154 lines | 0 | PASS |
| 2: Full suite | `npm test` (17,157 pass, 2 fail, 50 skipped) | 1 | FAIL (2 failures older than this branch) |
| 2: Both findings | `node -e` over the saved `check --json` | 0 | PASS |
| 2: Name check | the four commands of the inputs file, on added lines, file names, untracked files and commit messages (0 matches each) | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| Addition: table under a value | e5ce559d | test (RED) |
| Addition: table under a value | a7dda89e | fix |
| Deviation: comment after a block key | 85e06acd | test (RED) |
| Deviation: comment after a block key | b6ef5e2c | fix |
| 1 | 5082b667 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | 1 | FAIL (2 failures, both also on the base commit) |

## TDD Evidence

| Change | Phase | Command | Exit Code | Expected |
|---|---|---|---|---|
| Table under a value | RED | `node --test roadmap-objectives.test.cjs program/facts.test.cjs program/program-cli.test.cjs` (22 of 140 fail, all new or extended) | 1 | FAIL (correct) |
| Table under a value | GREEN | the same, with the program and roadmap neighbours (459 pass) | 0 | PASS (correct) |
| Comment after a block key | RED | `node --test program/program-file.test.cjs` (1 of 29 fails) | 1 | FAIL (correct) |
| Comment after a block key | GREEN | the same, with program-cli (58 pass) | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/5. Not met: "The full test suite passes on the finished branch"
- Gate failures: `test`, two tests, both shown on the base commit
- No version, release or hook registration file changed since the branch base; nothing was written in another repository
- Name check: **pass** (19 names)

## Files Created/Modified

See `key-files`.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Asked for by the orchestrator

**1. A table directly under a "Depends on" value (D-97-05)** (e5ce559d, a7dda89e)
- `roadmapObjectives` has a new field `depends_table`: a table that follows the value, or the list of the value, with nothing between, with whatever hangs on it. `depends_text`, `depends_on` and `depends_list` are unchanged. A table under checkbox lines belongs to the plans and is left out. The item gets an `unresolved` entry and `check` shows it.
- The one existing test that expects whole objects names the new field now.

### Auto-fixed Issues

**2. [Rule 1 - Bug] A comment after a key that opens a block refused a program file** (85e06acd, b6ef5e2c)
- Found while running the guide's example. `yaml-lite` reads a `#` at the start of a value as text, so `steps:   # optional` became a value and the block under it "does not match any open block". The module header documented exactly that form, and the fixture has no comments, so no test saw it. The reader now drops such a comment; line numbers do not change. The header's example also named projects it did not list, which is corrected.

### Requirements and state

**3. PRG-07 left unticked, so `trd finalize` was not used**
- The TRD's check for task 2 accepts 0 failures, or only the documented W-3 hang. There is a second failure, older than this branch. PRG-07 asks for a passing suite, so it is not proven here. `trd finalize` would mark both requirements, so the state commands ran one by one and only PRG-06 was marked.

### Other

- The site data had not been regenerated since 3.1.0, so its diff also carries changes of earlier objectives (hooks, commands, config keys).
- `npm run docs:data` writes a timestamp, so a second run differs in that one line only.
- A second live round was run for the before and after comparison.

## Issues Encountered

- **Before and after comparison of the live run.** Of nine checkouts, eight had the same HEAD, branch, working tree status and ref list in both records. One had a different ref list and was otherwise the same. Only a hash of that list was kept in the first round, so the ref that moved is not identified. No command of the run writes or fetches there, and another session is the likely cause, which is not proven. A second round of `check` and `status`, with the full lists kept, left all nine identical and gave the same results.
- **The two suite failures** (see Full suite). W-3 needs a person to stop it wherever fish is installed, because the test has no time limit.
- The lede of the site's command reference page states a command count that was already out of date before this objective. It was not changed.

## User Setup Required

None. A live run needs `gh` signed in with access to every member.

## Next Objective Readiness

The code and documents of the objective are complete. One point is open: PRG-07. It can be marked with `aof-tools requirements mark-complete PRG-07` if two failures that predate the branch are acceptable, or after a suite run without them. The two failing tests are follow-up work of their own.

## Self-Check: PASSED

All 15 files under `key-files` exist and all five commits are on the branch. PASSED refers to the claims of this document; the test gate is recorded above as failed.
