---
objective: 86-github-review-posting
job: "03"
subsystem: review
tags: [review, github-posting, check-run, report-compose, fingerprint]
requires:
  - objective: 86-github-review-posting
    provides: "86-01 fingerprint(), the hidden markers, buildDiffMap/locate and the report fixture builders"
provides:
  - "review-report-input.schema.json: the report input document v1 (what `review report` reads)"
  - "validateReportInput, classify, conclude: which findings are posted and where, and the check conclusion (POST-03)"
  - "buildCheckRun: the capped AOForge Review check-run payload with annotations (POST-01)"
  - "buildReview: the single batched review payload with inline and body findings, markers, dedupe and null for a clean PR (POST-02, POST-05, QUAL-02)"
  - "buildFallback and buildSuperseded: the commit-status plus sticky-comment fallback and the superseded check update"
  - "capText: code-point-safe truncation to a UTF-16 unit budget"
affects: [86-04, 86-05, 87]
tech-stack:
  added: []
  patterns:
    - "composition is pure: no GitHub, clock, randomness or environment, so shadow mode can write the payloads instead of posting them"
    - "a cap cuts the tail and never the verdict, the head SHA, a finding marker or the sticky marker"
    - "finding text is untrusted: a comment opener is written as an entity so text cannot forge a marker"
key-files:
  created:
    - plugins/aoforge/aoforge/schemas/review-report-input.schema.json
    - plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs
    - plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs
    - plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs
key-decisions:
  - "capText measures its budget in UTF-16 units but cuts only on a code point: the TRD's 'first max-note code points' can exceed max when the text is astral, and GitHub counts characters"
  - "A body that cannot hold every outside-the-diff bullet keeps whole bullets from the front and reduces the rest to their 45-character markers behind a pointer to the check run, so a later run still dedupes them"
  - "buildSuperseded accepts both the TRD action's object form and the test list's two positional arguments"
  - "Finding text, evidence and fallback reasons go through md(): a literal comment opener becomes an entity, so a finding cannot forge a finding marker or the sticky marker"
  - "A report's own summary line is clipped to 2,000 characters so it cannot push the verdict out of the capped check summary"
requirements-completed: [POST-01, POST-02, POST-03, POST-05, QUAL-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 10min
completed: 2026-12-23
tokens_input: 7091034
tokens_output: 86277
tokens_cache_read: 6883584
tokens_cache_write: 207358
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 03: Composing the check run, the review and the fallback Summary

**Pure composition of everything `review report` posts: the conclusion rule, a capped AOForge Review check run with annotations, one batched review with fingerprint markers and a null review for a clean PR, plus the fallback and superseded payloads.**

## Performance

- **Duration:** 10 min
- **Started:** 2026-12-23T15:26:33Z
- **Completed:** 2026-12-23T15:36:13Z
- **Tasks:** 2 of 2
- **Files created:** 3; **modified:** 2 (86-01's fingerprint module and its test, for one bug fix)

## Progress

- [x] Task 1: Input schema, classification and the conclusion — adc8704b
- [x] Task 2: Check-run, review, fallback and superseded payloads with caps — 4f01edad

## Accomplishments

- `review-report-input.schema.json` (v1, house `$id` form): top level closed (`additionalProperties: false`), a finding open to unknown keys, a target closed. It uses only keywords json-schema-lite enforces, and a test walks it the way `result-schemas.test.cjs` walks the result schemas.
- `classify` decides posted versus advisory (evidence is the only gate), inline versus body (`locate` against the diff map), the anchor and the fingerprint. A supplied fingerprint is ignored. The same finding moved four lines down in a second diff keeps its fingerprint.
- `conclude` is the POST-03 table: success only with nothing posted and every target `pass`; any posted finding or any non-pass target is neutral; `required` plus a posted error is failure, even beside a skipped target. Advisory findings never reach it.
- `buildCheckRun`: name `AOForge Review`, `external_id` `aoforge-review`, the full head SHA on the first summary line, then identity, report summary, verdict reasons, targets table, severity counts and the advisory lane. One annotation per posted finding with a file and a line (inline or body placement alike), levelled failure/warning/notice, tagged `aoforge-fp=<fp>` in `raw_details`. All annotations are returned; paging is the poster's.
- `buildReview`: no `event` key (the poster adds COMMENT), `commit_id` the head SHA, an inline comment per in-diff finding ending in its marker, outside-the-diff findings as bullets under "Findings outside the diff", already-posted fingerprints skipped and counted, `payload: null` for a clean PR or when nothing is new.
- `buildFallback` (commit status `aoforge/review` with state mapping, description at most 140, sticky comment starting with `STICKY_MARKER`) and `buildSuperseded` (neutral, both full SHAs, no annotations).
- Caps: summary and text at 65,535, comment bodies at 65,536, annotation title 255 and message 4,000, title 255. Verified with 2,000 findings, a 200,000-character message and 3,000 advisories; the head SHA line, the verdict and every finding marker survive.
- 97 tests in `report-compose.test.cjs` (all ten TRD cases plus hardening cases), 241 across the five review test files that ran, all green.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: schema, classify, conclude | `node --test .../review/report-compose.test.cjs .../review/boundary.repo.test.cjs` | 0 (52 report-compose tests; the boundary guard and result-schemas tests, 91 together, also pass) | PASS |
| 2: payloads and caps | `node --test .../review/report-compose.test.cjs .../review/boundary.repo.test.cjs` | 0 (97 report-compose tests; 241 with the other four review test files) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | f4f50fc0 (RED), adc8704b (GREEN, carries the first checkpoint) | test, feat |
| (deviation) | fb240a83 | fix: `normaliseClaim` linear time, with its regression test |
| 2 | 7cee67a7 (RED), 4f01edad (GREEN) | test, feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test .../review/report-compose.test.cjs .../review/boundary.repo.test.cjs .../review/result-schemas.test.cjs .../review/fingerprint.test.cjs .../review/diff-hunks.test.cjs` | 0 (241 tests, 0 fail) | PASS |
| repo guards | `node --test .../stack-neutrality.repo.test.cjs .../rename-guard.repo.test.cjs .../regex-escape.repo.test.cjs .../gh-seam.repo.test.cjs .../reconcile-guard.repo.test.cjs .../flag-spec.repo.test.cjs` | 0 (95 tests, 0 fail) | PASS |
| test (full `npm test`) | `npm test` | not run | not_available: the dispatch forbade it in this worktree (no node_modules, no node-pty); the orchestrator runs the full suite on the merged branch |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test .../review/report-compose.test.cjs` | 1 (`Cannot find module './report-compose.cjs'`) | FAIL (correct) |
| GREEN (Task 1) | `node --test .../review/report-compose.test.cjs` | 0 (52 pass) | PASS (correct) |
| RED (fix) | `node --test --test-name-pattern="linear time" .../review/fingerprint.test.cjs` | 1 (`took 24875 ms`) | FAIL (correct) |
| GREEN (fix) | `node --test .../review/fingerprint.test.cjs` | 0 (27 pass; the new case takes 0.3 ms) | PASS (correct) |
| RED (Task 2) | `node --test .../review/report-compose.test.cjs` | 1 (`buildCheckRun is not a function` and the other four builders; Task 1's 52 still pass) | FAIL (correct) |
| GREEN (Task 2) | `node --test .../review/report-compose.test.cjs` | 0 (97 pass, after two test-side fixes below) | PASS (correct) |

Each RED was committed before its implementation. The Task 2 GREEN run first showed two failures that were test mistakes, not code faults: an advisory list too short to force a summary truncation (raised to 3,000 entries), and a marker-order assertion that read the body before the inline comments (now compared as sets).

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (conclusion table; evidenced-only posting with an advisory lane that never changes the conclusion; check run named, SHA-bearing, annotated and capped; review with no `event`, inline/body split, markers, dedupe and null for a clean PR; byte-identical composition)
- Gate failures: None. The full `npm test` was not run in this worktree (see above).
- Verification greps: `rg -i event` and `rg -e Date.now -e "new Date" -e Math.random` on `report-compose.cjs` are both empty. The schema names no stack and has the house `$id`.
- Hygiene: no emails, home paths, private hosts or tokens in the new files; fixtures use `example-org/example-repo`.

## Files Created/Modified

Created: `plugins/aoforge/aoforge/schemas/review-report-input.schema.json`, `plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs`, `plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs`.
Modified: `plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs` (one regex), `plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs` (one regression test).

## Decisions Made

- `capText(text, max, note)` fills a budget of `max - note.length` UTF-16 units and stops at a code point boundary. The TRD says "the first `max - note.length` code points", which is longer than `max` for astral text; the recovery note in the same TRD says GitHub counts characters and to keep the margin, so the bound wins.
- The title reads `AOForge Review: <conclusion> - <counts>`, for example `AOForge Review: neutral - no findings, incomplete: 1 target skipped`; when the unfinished targets share one status the label names it (`1 target skipped`), otherwise `2 targets not passed`.
- The "(advisory)" suffix on the findings reason (`2 findings (advisory)`) follows the TRD text and means the check is not blocking.
- Findings are not deduplicated inside one batch: two findings with one fingerprint on two lines both get a comment, and the next run skips both.
- The review-body packing and the `md()` defang are described under deviations.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `normaliseClaim` took quadratic time on one long token (86-01's module)**
- **Found during:** Task 2 RED, when a 200,000-character message (TRD test case 6) made one test take 24.6 seconds
- **Issue:** `/([\w./-]+):\d+(?::\d+)?\b/g` rescanned a long run of word characters from every start. 40,000 characters took 1 s; 200,000 took about 25 s. A pack's message is untrusted input, so a single oversized token could stall `review report`.
- **Fix:** `/(?<=[\w./-]):\d+(?::\d+)?\b/g` with an empty replacement (a one-character lookbehind, same matches, same result). The golden fingerprint vector is unchanged. A regression test (200,000 characters, under 3 seconds, `path:line` still dropped) failed at 24,875 ms before the fix and takes 0.3 ms after.
- **Files modified:** `review/fingerprint.cjs`, `review/fingerprint.test.cjs`
- **Commit:** fb240a83

**2. [Rule 2 - Security] Finding text could forge a marker**
- **Found during:** Task 2 design, against QUAL-02
- **Issue:** a finding message, an evidence detail or a fallback reason containing `<!-- aoforge:finding fp=... -->` would be read back by `parseFindingMarkers` as a posted finding (suppressing a real one), and a stray `<!--` would hide the real marker after it. The sticky marker could be repeated the same way.
- **Fix:** every piece of finding text that reaches a Markdown body goes through `md()`, which writes `<!--` as `&lt;!--` (it still renders as `<!--`). Tests cover a forged finding marker in a message and in evidence, and a forged finding and sticky marker in the fallback reason. Annotations are plain text and are left as is.
- **Files modified:** `review/report-compose.cjs`, `review/report-compose.test.cjs`
- **Commit:** 4f01edad

### Interpretation notes (not deviations)

- The TRD's action gives `buildSuperseded({ staleSha, currentSha })` and its test list calls `buildSuperseded(sha('a'), sha('b'))`. Both are accepted and equal.
- Beyond the ten listed cases the test file adds: schema-text checks, input immutability, the title wording, table-cell escaping, the huge-summary case, the thousand-finding body, forged markers, and the unspaced-token timing. None changes a TRD requirement.
- `STATUS_DESCRIPTION_MAX`, `ANNOTATION_TITLE_MAX` and `ANNOTATION_MESSAGE_MAX` are exported too, beyond the TRD's required list.
- Test-first discipline: each task's whole test set was committed RED before its implementation, rather than one failing test at a time; within a task the implementation was written function by function and the whole file run after each step.

## Issues Encountered

None beyond the deviation above. The preflight passed on the first run (`base_visible: true`, claim recorded for 86-03).

## Discovered commands

None. The stack profile (`general`) names `npm test` with scoped `node --test {files}`, which is what ran.

## User Setup Required

None.

## Next Objective Readiness

Exact exports of `lib/review/report-compose.cjs` for 86-05 (and the shadow mode of objective 87). Every builder is pure and deterministic.

```
validateReportInput(doc) -> [{ path, msg }]                       // [] when valid
classify(input, diffMap) -> { posted: [{ finding, fingerprint, placement: 'inline'|'body', anchor, reason }],
                              advisory: [{ finding, fingerprint, why: 'advisory'|'no evidence' }] }
conclude({ posted, targets = [], required = false }) -> { conclusion: 'success'|'neutral'|'failure', reasons: string[], incomplete: boolean }
buildCheckRun({ input, classified, verdict, identity }) -> { name, head_sha, external_id, status: 'completed', conclusion,
                              output: { title, summary, text }, annotations: [{ path, start_line, end_line, annotation_level, title, message, raw_details }] }
buildReview({ input, classified, alreadyPosted = new Set() }) -> { payload: { commit_id, body, comments: [{ path, line, side: 'RIGHT', body }] } | null,
                              counts: { inline, body, skipped } }     // no event key; alreadyPosted may be a Set or an array
buildFallback({ input, classified, verdict, identity, reason, httpStatus }) -> { status: { context: 'aoforge/review', state, description }, comment: { body } }
buildSuperseded({ staleSha, currentSha }) | buildSuperseded(staleSha, currentSha) -> { status: 'completed', conclusion: 'neutral', output: { title, summary } }
capText(text, max, note?) -> string
CHECK_NAME 'AOForge Review', EXTERNAL_ID 'aoforge-review', STATUS_CONTEXT 'aoforge/review', TEXT_MAX 65535, COMMENT_MAX 65536,
STATUS_DESCRIPTION_MAX 140, ANNOTATION_TITLE_MAX 255, ANNOTATION_MESSAGE_MAX 4000
```

- `identity` is `{ describe: string }`; the summary line `Posted as: <describe>` is omitted when it is absent.
- 86-05 builds `diffMap` with `buildDiffMap(prFiles)` from 86-01, validates the input with `validateReportInput`, passes `targets` through `conclude`, and `required` from its own config.
- 86-04 pages `annotations` in 50s, adds `event: 'COMMENT'` to the review payload, and takes `alreadyPosted` from `parseFindingMarkers` over existing review and comment bodies.
- A review body lists at most about 1,450 outside-the-diff findings with markers; beyond that the surplus appears in the check run only.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/schemas/review-report-input.schema.json`, `plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs`, `plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs` (`ls -l` of each path).
- FOUND: commits f4f50fc0, adc8704b, fb240a83, 7cee67a7, 4f01edad on `df/exec-86-03-report-compose` (`git log --all --grep 86-03`).
- Working tree clean after the last task commit.
