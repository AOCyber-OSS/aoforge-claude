---
objective: 97-cross-project-links-and-program-status
job: "06"
subsystem: program
tags: [javascript, roadmap, frontmatter, d-97-05]
requires:
  - objective: 97-cross-project-links-and-program-status
    provides: "parseNeeds, roadmapObjectives and the program check/status commands of TRDs 03 and 04"
provides:
  - "A near miss of the needs: key is a malformed reference, so its item is never ready"
  - "Every other Depends on label of a roadmap section is unparsed text (depends_other)"
  - "A ## line inside a code block no longer ends an objective's section"
affects: [program check, program status, roadmapObjectives]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/program/refs.cjs
    - plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs
    - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
    - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
    - docs/USER-GUIDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
key-decisions:
  - "Unread frontmatter ends at a closing line wherever it stands, so an empty block does not pull the body into the search"
  - "A second Depends on label is reported on any line of the section, plan lines included: an over-report is preferred to a silent drop (D-97-05)"
  - "The section of an objective ends at a heading outside code blocks, reusing outsideFences of program/refs.cjs"
requirements-completed: [PRG-04, PRG-05]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 9min
completed: 2026-12-30
tokens_input: 9693155
tokens_output: 95044
tokens_cache_read: 9425586
tokens_cache_write: 267471
token_model: "claude-sonnet-5-6"
tokens_source: "live"
---

# Objective 97 TRD 06: Near misses of needs: and a second "Depends on" label Summary

**A mistyped `needs:` key and a second "Depends on" label are now reported, and their item reads `unknown` where it read `ready`.**

## Performance

- Duration: 9 min
- Started: 2026-12-30T04:57:11Z
- Completed: 2026-12-30T05:06:19Z
- Tasks: 2 of 2
- Files modified: 10

## Progress
- [x] Task 1: Near misses of needs: are malformed — c65bc028
- [x] Task 2: A second "Depends on" label is unparsed text, and the documents say so — 356a46ee

## Accomplishments

- `parseNeeds` reports `Needs:`, `need:`, `needs :`, quoted, indented, nested, list-item, braced and colon-less forms of the key, also in frontmatter that is not read.
- `roadmapObjectives` gives `depends_other`; `program check` and `status` show it as unparsed text.
- Every row of the table in 97-VERIFICATION.md was replayed through `program status` on the GitHub fake: each near miss and each second label gives `unknown` with a finding. The two controls give `blocked` (a correct `needs:`) and `ready` (nothing stated).
- The guide, the reference and the changelog each say it.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: near misses of needs: | `node --test` on refs, program-cli and facts tests (part of the final verify run) | 0 | PASS |
| 2: second label and documents | `node --test` on roadmap-objectives, roadmap, roadmap-progress, roadmap-reconcile, state-digest and program/*.test.cjs: 640 tests, 640 pass, 0 fail, 0 skipped | 0 | PASS |
| 2: repo guards | `node --test` on regex-escape, rename-guard, doc-refs, flag-spec and stack-neutrality: 71 tests, 71 pass, 0 fail, 0 skipped | 0 | PASS |
| 2: analyze output | `cmp` of `roadmap analyze`, with and without `--raw`, against the saved outputs | 0 | PASS |

The `cmp` calls printed nothing right after the code of Task 2. A later run differed only in the summary counts of this objective (this SUMMARY), and the wave-base `roadmap.cjs` and the new one give identical `analyzeRoadmap` output on the same files.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | bb6a00f0 | test (RED) |
| 1 | c65bc028 | fix (GREEN) |
| 2 | 4382e3b3 | test (RED) |
| 2 | 1229b534 | fix (GREEN) |
| 2 | 8ad0f3b1 | docs |
| 2 | b45cb768 | test (RED, deviation 2) |
| 2 | 356a46ee | fix (GREEN, deviation 2) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (TRD) | `node --test` on refs, program-cli, roadmap-objectives and facts tests: 281 tests, 281 pass, 0 fail, 0 skipped (192 before this TRD) | 0 | PASS |
| test (project, `npm test`) | not run, on the orchestrator's instruction | - | not_available |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED, task 1 | refs and program-cli tests: 25 of 136 failed, the positive cases only | non-zero (piped, not captured) | FAIL (correct) |
| GREEN, task 1 | refs, program-cli and facts tests: 192 of 192 pass | 0 (final run) | PASS (correct) |
| RED, task 2 | roadmap-objectives, facts and program-cli tests: 34 of 174 failed | non-zero (piped, not captured) | FAIL (correct) |
| GREEN, task 2 | the same and refs tests: 279 of 279 pass | 0 (final run) | PASS (correct) |
| RED, code blocks | roadmap-objectives tests: 2 of 84 failed | 1 | FAIL (correct) |
| GREEN, code blocks | roadmap-objectives tests: 84 of 84 pass | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5 of 5 truths
- `git diff ee5ceb9e` over the fixtures, `graph.cjs` and `depends.cjs` is empty; the diff of `program-cli.test.cjs` only adds lines.
- The added lines in `plugins/`, `docs/` and the changelog have no home-directory path and no personal name.
- Regex time on 50,000-character inputs: under 15 ms in every case tried.
- On this repository's own files: no malformed `needs:` entry in 96 OBJECTIVE.md files, and no value that was read before changed in 85 roadmap sections.
- Gate failures: none.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/program/refs.cjs`: `NEEDS_LIKE_RE`, `misspelledKeys`.
- `plugins/aoforge/aoforge/bin/lib/roadmap.cjs`: `DEPENDS_LIKE_RE`, `depends_other`, the section end.
- `plugins/aoforge/aoforge/bin/lib/program/facts.cjs`: `depends_other` becomes unparsed text.
- Four test files: refs, program-cli, facts, roadmap-objectives.
- `docs/USER-GUIDE.md`, `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`.

## Decisions Made

See `key-decisions` above.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The body was searched after an empty frontmatter block**
- **Found during:** Task 1
- **Issue:** The reference code split unread frontmatter at a newline followed by `---`. With `---` directly after `---`, the closing line was missed and `Needs: a designer.` in the body was reported.
- **Fix:** Split at a closing line wherever it stands (`/^(?:---|\.\.\.)/m`), with a negative test.
- **Commit:** c65bc028 (test in bb6a00f0)

**2. [Rule 1 - Bug] A `##` line inside a code block ended the objective's section**
- **Found during:** Post-task probing of Task 2
- **Issue:** A second label after such a block was dropped without a message, against the must-have on second labels. A first label after it was no longer read.
- **Fix:** Headings are looked for outside code blocks, with `outsideFences`; `roadmap.cjs` now requires `program/refs.cjs`. Test first.
- **Files modified:** `roadmap.cjs`, `roadmap-objectives.test.cjs`
- **Commits:** b45cb768, 356a46ee

### Other

- Tests beyond the TRD's list: a section whose only label is not read is not "states no dependencies"; `depends_other` is null on every fixture roadmap; the two fenced-block cases; the empty frontmatter block.
- The one existing expectation changed is the whole-object test: `depends_other: null` in both objects, and the field named in its title.
- Tests were written per task as a batch, as the TRD's RED steps say, and seen failing before any code, not one at a time.

## Issues Encountered

- **A label quoted in a plan line is reported.** 1 of 85 roadmap sections here: an archived v1.5 plan line that quotes `**Depends on**:` in backticks (objective 56). Such an item would read `unknown`. Rule 2 is implemented as the TRD states it, "every other line of the section". The TRD also lists checkbox lines as left alone; skipping them is a one-line filter, at the price that a need written on a plan line is no longer reported.
- **Not covered:** a near miss of `needs:` is not reported when something other than blank lines or a byte order mark stands before the first `---`, or when the first `---` carries a comment. An exact `needs:` there is still reported. The TRD treats a later `---` line as body.

## User Setup Required

None

## Next Objective Readiness

Objective 97 can be verified again for the D-97-05 gap. PRG-07 stays unticked: the two older suite failures were not part of this TRD, and the full suite was not run.

## Self-Check: PASSED

Commits bb6a00f0, c65bc028, 4382e3b3, 1229b534, 8ad0f3b1, b45cb768 and 356a46ee exist; `NEEDS_LIKE_RE` is in `refs.cjs` and `depends_other` in `roadmap.cjs` and `facts.cjs`. The TRD created no new source file.
