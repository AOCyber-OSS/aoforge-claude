---
objective: 86-github-review-posting
job: "01"
subsystem: review
tags: [review, fingerprint, diff-hunks, github-posting]
requires:
  - objective: 84-review-foundations
    provides: "the lib/review/ boundary guard and the review-results fixture style"
provides:
  - "fingerprint(): a line-independent 16-hex finding fingerprint (file, symbol or anchor, rule, normalised claim)"
  - "findingMarker/parseFindingMarkers, annotationTag/parseAnnotationTag, STICKY_MARKER/isStickyBody: the hidden markers, one module owning writer and reader"
  - "parsePatch/buildDiffMap/locate: which head lines of a PR accept an inline review comment, with the hunk heading and a reason"
  - "review-report-fixtures.cjs: hand-built sha, patch, prFile, finding, advisoryFinding, target, reportInput builders"
affects: [86-03, 86-04, 86-05]
tech-stack:
  added: []
  patterns:
    - "hash input is an array joined with \\u001f, never JSON.stringify of an object"
    - "diff walked line by line and counted from each @@ header, not matched by a regex over the whole patch"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/review-report-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs
    - plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/diff-hunks.cjs
    - plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs
  modified: []
key-decisions:
  - "Trailing punctuation is stripped together with surrounding whitespace in normaliseClaim, so 'at line 10.' and 'at line 44' share a fingerprint (the TRD's literal chain left a trailing space)"
  - "locate() judges a missing or invalid line before the file, so a file-level finding is always 'no-line'"
  - "A blank line inside a hunk is context only while the @@ header still promises lines, so a patch ending in a newline invents no phantom line"
  - "A patch that is an empty string is treated as no-patch, the same as a missing one"
requirements-completed: [QUAL-02, POST-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 5min
completed: 2026-12-23
tokens_input: 3884871
tokens_output: 49429
tokens_cache_read: 3747947
tokens_cache_write: 136846
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 01: Finding fingerprints and the diff-hunk mapper Summary

**A line-independent finding fingerprint with its hidden markers, and a patch parser that says exactly which head lines GitHub will take a review comment on, so a batched review cannot fail on one bad line.**

## Performance

- **Duration:** 5 min
- **Started:** 2026-12-23T15:15:29Z
- **Completed:** 2026-12-23T15:20:00Z
- **Tasks:** 3 of 3
- **Files created:** 5 (no existing file modified)

## Progress

- [x] Task 1: Hand-built report fixture builders — 81f1d4ad
- [x] Task 2: fingerprint.cjs: stable fingerprint and hidden markers — 4d44683b
- [x] Task 3: diff-hunks.cjs: which head lines accept a review comment — a12fcf9c

## Accomplishments

- `fingerprint.cjs` (QUAL-02 groundwork): `fingerprint({file, symbol, anchor, rule, message})` is 16 lowercase hex from the normalised file, the symbol (else the hunk anchor), the lowercased rule (default `general`) and the normalised claim. `line` is not an input. The claim loses line references (`line 10`, `lines 10-12`, `line 10:4`, `L10`, `L10-L12`, `src/a.js:10:4`) and nothing else, so `timeout 30s` and `timeout 60s` stay different. A golden vector pins the algorithm, computed outside the module with `shasum`, because posted fingerprints outlive a release.
- The same module owns every marker string: the hidden finding marker, the check-run annotation tag and the sticky summary marker with its first-line reader, so the writer (86-03/86-04) and the reader (the dedupe in 86-04) cannot drift.
- `diff-hunks.cjs` (POST-02 groundwork): `parsePatch` walks a `pulls/{n}/files` patch line by line, counting from each `@@ -a,b +c,d @@` header. `buildDiffMap` keys files by their new name and keeps an entry with `noPatch` for a binary, oversized, renamed-only or unparseable file. `locate` answers `commentable` plus the hunk heading, with a reason (`in-hunk`, `outside-hunk`, `file-not-in-diff`, `no-patch`, `no-line`) that 86-03 can print when a finding moves to the review body.
- `review-report-fixtures.cjs`: seven hand-built builders inside the report-input shape 86-03 will validate, reused by 86-03 and 86-05.
- The tests are the contract: 26 fingerprint cases and 26 diff-hunk cases, including a hand-typed two-hunk patch and a hand-typed CRLF patch so the `patch()` builder is not the only oracle.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixture builders | `node -e "...patch(...) startsWith '@@ -8,3 +8,4 @@ function add(a, b) {' ... sha('a').length === 40 ... console.log('ok')"` | 0 (printed `ok`) | PASS |
| 2: fingerprint | `node --test plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs` and `.../boundary.repo.test.cjs` | 0 (26 pass; 89 with the boundary guard) | PASS |
| 3: diff-hunks | `node --test plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs` and `.../boundary.repo.test.cjs` | 0 (26 pass) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 81f1d4ad | test: hand-built report fixture builders (carries the first checkpoint) |
| 2 | f35e2a5e (RED), 4d44683b (GREEN) | test, feat |
| 3 | 7a96086c (RED), a12fcf9c (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test .../review/fingerprint.test.cjs .../review/diff-hunks.test.cjs .../review/boundary.repo.test.cjs` | 0 (115 tests, 0 fail) | PASS |
| repo guards | `node --test .../stack-neutrality.repo.test.cjs .../rename-guard.repo.test.cjs .../regex-escape.repo.test.cjs` | 0 (40 tests, 0 fail) | PASS |
| test (full `npm test`) | `npm test` | not run | not_available: the dispatch forbade it in this worktree (no node_modules, no node-pty); the orchestrator runs the full suite on the merged branch |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 2) | `node --test plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs` | 1 (`Cannot find module './fingerprint.cjs'`) | FAIL (correct) |
| GREEN (Task 2) | `node --test plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs` | 0 (25 pass; 26 after the regression test added in the same commit) | PASS (correct) |
| RED (Task 3) | `node --test plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs` | 1 (`Cannot find module './diff-hunks.cjs'`) | FAIL (correct) |
| GREEN (Task 3) | `node --test plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs` | 0 (26 pass) | PASS (correct) |

Each RED was committed before its implementation (f35e2a5e before 4d44683b, 7a96086c before a12fcf9c). Task 1 is a builder module with no test of its own, as the TRD says; Tasks 2 and 3 exercise it.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (stable line-independent fingerprint; line references in a claim ignored while a different file, symbol, rule or claim differs; marker writer and reader agree; the mapper reports commentable lines with a heading and everything else with a reason)
- Gate failures: None. The full `npm test` was not run in this worktree (see above).
- Hygiene scans: no stack names, emails, home paths, tokens or private hosts in the five new files; `line` is never a hash part (it appears in `fingerprint.cjs` only in comments and the line-reference regex).

## Files Created/Modified

Created (all under `plugins/aoforge/aoforge/bin/lib/`): `__fixtures__/review-report-fixtures.cjs`, `review/fingerprint.cjs`, `review/fingerprint.test.cjs`, `review/diff-hunks.cjs`, `review/diff-hunks.test.cjs`. Nothing existing was modified.

## Decisions Made

- `normaliseClaim` finishes with `.trim().replace(/[\s.!;:,]+$/, '')` where the TRD wrote `.trim().replace(/[.!;:,]+$/, '')`. See the deviation below.
- `locate` checks the line first. A finding with no line has nothing to place, so its reason is `no-line` whatever the file is; the other four reasons follow the diff's shape.
- Only a blank line consults the header's remaining counts. An explicit ` `, `+` or `-` line is read as written, as the TRD's algorithm says; a blank line counts as context only while the hunk still owes both old and new lines.
- `locate` accepts `./src/a.js` and `src\a.js` for a file GitHub lists as `src/a.js`, after trying the name as given.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] normaliseClaim left a trailing space before trailing punctuation**
- **Found during:** Task 2, after GREEN, while checking the trailing-period requirement of case 4 against a claim whose line reference sits just before the period
- **Issue:** The TRD's chain trims, then strips trailing punctuation. For `returns NaN at line 10.` the reference is replaced by a space, so after the trim the claim ends `at .` and the strip leaves `returns nan at ` with a trailing space. `returns NaN at line 10.` and `returns NaN at line 44` then hash differently, which defeats the purpose of removing line references.
- **Fix:** strip whitespace together with the punctuation (`/[\s.!;:,]+$/`). A regression test (`a trailing period after a removed reference does not leave a trailing space`) pins it. The literal chain was run once to confirm it produced `"returns nan at "` versus `"returns nan at"`.
- **Files modified:** `review/fingerprint.cjs`, `review/fingerprint.test.cjs`
- **Commit:** 4d44683b

### Interpretation notes (not deviations)

- Test case 3 lists several claim forms with "(each pair equal)". The normaliser cannot make `at line 10` equal `(L44)`, because the surrounding words differ, so each form is tested against its own variants (line N, lines N-M, line N:C, `(L44)` against `(L12)`, `path:line` against `path:line:col`).
- Beyond the 23 listed cases the test files add a golden fingerprint vector, a field-boundary case, the trailing-newline case, a malformed-header case, path-normalisation in `locate` and a non-Map guard. None changes a TRD requirement.

## Issues Encountered

None. The preflight needed a `WAVE_BASE` the dispatch did not name; the objective branch tip `plan/86-github-review-posting` (1054340d) was used and the check passed (`base_visible: true`).

## Discovered commands

None. The stack profile (`general`) names `npm test` with scoped `node --test {files}`, which is what ran.

## User Setup Required

None.

## Next Objective Readiness

86-03 (composition) can import `fingerprint`, `findingMarker`, `STICKY_MARKER`, `locate` and `buildDiffMap` and the report builders. 86-04 (posting) reads `parseFindingMarkers`, `parseAnnotationTag` and `isStickyBody` back out of posted bodies and annotations. 86-05 reuses `reportInput`, `prFile` and `patch`. `QUAL-02` and `POST-02` are groundwork here: the posting, dedupe and body-fallback behaviour they describe land in 86-03 to 86-05.

## Self-Check: PASSED

- FOUND: all five created files (`ls` of each path).
- FOUND: commits 81f1d4ad, f35e2a5e, 4d44683b, 7a96086c, a12fcf9c on `df/exec-86-01-fingerprint-and-diff-hunks`.
- Working tree clean after the last task commit.
