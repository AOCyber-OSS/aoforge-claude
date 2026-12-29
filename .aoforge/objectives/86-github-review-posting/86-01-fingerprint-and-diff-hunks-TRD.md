---
objective: 86-github-review-posting
trd: "01"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/review-report-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs
  - plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/diff-hunks.cjs
  - plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs
autonomous: true
requirements: [QUAL-02, POST-02]
must_haves:
  truths:
    - "A finding's fingerprint is 16 lowercase hex characters built from the file, the symbol or hunk anchor, the rule class and the normalised claim; the line number is not an input, so the same finding at a shifted line keeps its fingerprint"
    - "Line references inside a claim (`line 10`, `lines 10-12`, `L10`, `src/a.js:10:4`) do not change the fingerprint; a different file, symbol, rule or claim does"
    - "A hidden HTML marker carries the fingerprint (`<!-- aoforge:finding fp=<16 hex> -->`) and a parser reads every marker back out of a posted body, in order, without duplicates"
    - "The diff-hunk mapper says, for a file and a head line, whether GitHub will accept a review comment there (an added or context line inside a hunk) and gives the hunk heading; any other line is reported with a reason, never as commentable"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs
      provides: "normaliseClaim, fingerprint, findingMarker, parseFindingMarkers, annotationTag, parseAnnotationTag, STICKY_MARKER, isStickyBody"
      exports: ["normaliseClaim", "fingerprint", "findingMarker", "parseFindingMarkers", "annotationTag", "parseAnnotationTag", "STICKY_MARKER", "isStickyBody"]
    - path: plugins/aoforge/aoforge/bin/lib/review/diff-hunks.cjs
      provides: "parsePatch, buildDiffMap, locate"
      exports: ["parsePatch", "buildDiffMap", "locate"]
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/review-report-fixtures.cjs
      provides: "hand-built builders: sha, patch, prFile, finding, advisoryFinding, target, reportInput"
  key_links:
    - from: "fingerprint.cjs fingerprint()"
      to: "node:crypto sha256"
      via: "fields joined with \\u001f, hex digest sliced to 16"
      pattern: "createHash\\('sha256'\\)"
    - from: "diff-hunks.cjs locate()"
      to: "the RIGHT-side line set parsed from a pulls/{n}/files `patch`"
      via: "buildDiffMap keyed by filename"
      pattern: "commentable"
---

# TRD 86-01: Finding fingerprints and the diff-hunk mapper

<objective>
Build the two pure pieces every later posting step stands on: a stable finding fingerprint with the hidden markers that
carry it (QUAL-02), and a mapper from a PR's unified-diff patches to the lines GitHub accepts a review comment on
(POST-02: a finding outside the diff hunks goes to the review body, so one bad line cannot fail the review).

Purpose: dedupe across pushes is only as good as the fingerprint, and a batched review fails whole on a single line that
is not in the diff. Both are pure functions with no GitHub access, so they are cheap to test exhaustively here and are
consumed by 86-03 (composition), 86-04 (posting) and 86-05 (the run).
Output: `lib/review/fingerprint.cjs`, `lib/review/diff-hunks.cjs`, their tests, and the hand-built fixture builders
`__fixtures__/review-report-fixtures.cjs` that 86-03 and 86-05 reuse.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/review-report-fixtures.cjs   ← CREATE (Task 1)
└── review/
    ├── fingerprint.cjs                       ← CREATE (Task 2)
    ├── fingerprint.test.cjs                  ← CREATE (Task 2)
    ├── diff-hunks.cjs                        ← CREATE (Task 3)
    └── diff-hunks.test.cjs                   ← CREATE (Task 3)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Module header and style to copy (lib/review/config.cjs, objective 84): `'use strict';`, a doc comment naming the
objective/TRD and requirement, what the module may require, then the exported API listed as signatures:

```js
'use strict';

/**
 * review/config.cjs — objective 84, TRD 84-04 (FND-08)
 * ...
 * Node built-ins only (fs, path): it is held to that by the review boundary guard. ...
 *
 *   validateReviewSection(section) -> {config, errors}                     pure; `section` is the parsed value
 *   readReviewConfig(planningDir, {fsImpl}) -> {...config, errors}         never throws; an absent file is DEFAULTS
 */
const fs = require('fs');
```

Existing hand-built fixture builder style (`__fixtures__/review-results.cjs`, 84-03): neutral, stack-free values
(`src/a.js`, `test/a.test.js::adds`), each call returns a fresh object, `over` shallow-merged:

```js
function finding(over = {}) {
  return { id: 'F-1', severity: 'warning', tool: 'unit', file: 'src/a.js', line: 3,
    message: 'add returns a string for numeric input', fix_available: false, ...over };
}
```

The existing sticky-marker idiom (gh-check-cli.cjs, reconcile comment): the marker is the FIRST line of the body and is
matched after CRLF normalisation:

```js
const first = (c) => c.body.replace(/\r\n/g, '\n').split('\n', 1)[0];
```

Test style (node:test, beside the source): `const { test, describe } = require('node:test');`
`const assert = require('node:assert/strict');` Named, descriptive test cases; no property-based libraries.
</codebase_examples>

<anti_patterns>
- Never use the line number (or the message text verbatim) as identity: the research pitfall is "fingerprints change
  after whitespace edits / a typo fix" and duplicate comments on every push.
- Do not strip every digit from a claim: "timeout 30s" and "timeout 60s" are different claims. Strip line references only.
- Do not parse patches with a regex over the whole text; walk lines and count, as GitHub does (`@@ -a,b +c,d @@`).
- No `.feature` files, no property-based testing, no LLM-generated fixture data (resolver constraints).
- No stack names (`flutter`, `dart`, `maestro`, `playwright`, `pubspec`) in core files: stack-neutrality guard.
</anti_patterns>

<error_recovery>
- Boundary guard failure (`node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs`): both modules
  may require only Node built-ins (`node:crypto`); remove anything else.
- A CRLF patch yields different sets than LF: strip one trailing `\r` per line before classifying it.
- If a fingerprint test is flaky, something non-deterministic leaked in (Date, Math.random, object key order): the hash
  input is an array joined with `\u001f`, never `JSON.stringify` of an object.
</error_recovery>

</embedded_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.6 GitHub posting, §13 Finding policy)
@plugins/aoforge/aoforge/schemas/verify-result.schema.json (finding keys: severity, message, file, line, tool, evidence, fingerprint)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/review-results.cjs (builder style)
@plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (what lib/review/ may require)

Directive (user playbook, execution-time): write one failing test at a time, make it pass, then the next.
</context>

<research_context>
From `.aoforge/research/PITFALLS.md` (milestone research, Pitfalls 11, 16, 17):
- The batched `POST /pulls/{n}/reviews` fails whole if any comment `path`/`line` is not in the diff (422 "Pull request
  review thread line must be part of the diff"). Validate every position against the parsed diff BEFORE posting and move
  the rest to the body.
- Compute line positions from the head side of the parsed diff (`line` + `side: RIGHT`), never from checked-out text;
  add a CRLF fixture for hunk-to-line mapping.
- Stable identity: file path, enclosing symbol, hunk anchor, rule category; not line number, not raw message text.
</research_context>

<tasks>

<task type="auto">
  <name>Task 1: Hand-built report fixture builders</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/review-report-fixtures.cjs</files>
  <action>
Create a dependency-free (Node built-ins only), non-test fixture module with a header comment in the style of
`__fixtures__/review-results.cjs`. Every value is written by hand; neutral paths (`src/a.js`, `src/b.js`); repo slug
`example-org/example-repo`; no emails, names, hosts or tokens. Each builder returns a fresh object; `over` is
shallow-merged. Export:

- `sha(c)` → `String(c).repeat(40).slice(0, 40)` for a single hex char (`sha('a')` is 40 `a`s); throws on a non-hex char.
- `patch(hunks)` → a GitHub-style unified diff `patch` string (no `diff --git`/`---`/`+++` lines, exactly what
  `pulls/{n}/files` returns). `hunks` is `[{ oldStart, newStart, heading = '', lines: [' ctx', '+added', '-deleted'] }]`;
  the builder computes the old/new counts from the lines and writes `@@ -oldStart,oldCount +newStart,newCount @@ heading`
  (no trailing space when heading is empty). Lines joined with `\n`, no trailing newline.
- `prFile(over)` → `{ filename: 'src/a.js', status: 'modified', additions: 1, deletions: 0, patch: <a one-hunk patch
  adding line 11 after context lines 8-10 under heading 'function add(a, b) {'>, ...over }`.
- `finding(over)` → an evidenced finding ready to post: `{ severity: 'error', message: 'add returns NaN for an empty
  list', file: 'src/a.js', line: 11, symbol: 'add', rule: 'logic', tool: 'unit', evidence: [{ kind: 'test', artifact:
  'junit.xml', detail: 'test/a.test.js::adds failed' }], ...over }`.
- `advisoryFinding(over)` → `{ severity: 'info', message: 'consider naming the magic number', file: 'src/a.js', line: 9,
  rule: 'style', ...over }` (no evidence).
- `target(over)` → `{ id: 'unit', status: 'pass', ...over }`.
- `reportInput(over)` → `{ schema_version: 1, repo: 'example-org/example-repo', pr: 7, head_sha: sha('a'), findings:
  [finding()], advisory: [], targets: [target()], ...over }`.

The report-input shape (86-03 validates it with a JSON Schema; keep these builders inside it):
top level `schema_version` (const 1, required), `pr` (integer >= 1, required), `head_sha` (`^[0-9a-f]{40}$`, required),
`findings` (array, required), optional `repo` (`owner/name`), `advisory` (array), `targets` (array of `{ id, status:
pass|fail|skipped|missing|error, reason? }`), `summary` (string); no other top-level keys. A finding needs `severity`
(`error|warning|info`) and a non-empty `message`; optional `file`, `line` (integer >= 1), `symbol`, `rule`, `tool`, `id`,
`evidence[]` (`{ kind: test|flow|check|agreement, artifact?, detail? }`), `fingerprint`, `confidence`; unknown finding
keys are allowed.

This task has no test of its own: the builders are exercised by Tasks 2-3 here and by 86-03/86-05 (fixture-first,
per the resolved `fixture_strategy: generators`).
  </action>
  <verify>`node -e "const f=require('./plugins/aoforge/aoforge/bin/lib/__fixtures__/review-report-fixtures.cjs'); const p=f.patch([{oldStart:8,newStart:8,heading:'function add(a, b) {',lines:[' a',' b',' c','+d']}]); if(!p.startsWith('@@ -8,3 +8,4 @@ function add(a, b) {')) process.exit(1); if(f.sha('a').length!==40) process.exit(1); console.log('ok')"` prints `ok`</verify>
  <done>The module exports sha, patch, prFile, finding, advisoryFinding, target and reportInput; values are neutral and hand-written; patch() writes correct hunk counts.</done>
  <recovery>If the counts are off, count ' ' and '-' lines for the old side and ' ' and '+' lines for the new side; never count '\' lines.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: fingerprint.cjs: stable fingerprint and hidden markers</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs, plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs</files>
  <action>
RED first: write `fingerprint.test.cjs` from the test list (cases 1-13), one at a time, watching each fail for the right
reason before the code exists. Then implement `fingerprint.cjs` (requires `node:crypto` only):

```
normaliseClaim(message):
  s = String(message ?? '').normalize('NFC')
  s = s.replace(/\bL\d+(?:-L?\d+)?\b/g, ' ')                       # L10, L10-L12 (case-sensitive, before lowercasing)
  s = s.toLowerCase()
  s = s.replace(/\blines?\s+\d+(?:\s*(?:-|–|to|:)\s*\d+)?\b/g, ' ')  # line 10, lines 10-12, line 10:4
  s = s.replace(/([\w./-]+):\d+(?::\d+)?\b/g, '$1')                # src/a.js:10 and src/a.js:10:4 -> src/a.js
  s = s.replace(/`/g, '').replace(/\s+/g, ' ').trim().replace(/[.!;:,]+$/, '')
fingerprint({ file, symbol, anchor, rule, message }):
  parts = [ normPath(file), squash(symbol || anchor || ''), (rule || 'general').trim().toLowerCase(), normaliseClaim(message) ]
  return sha256(parts.join('\u001f')).hex.slice(0, 16)
normPath: backslashes -> '/', strip leading './' (repeatedly), '' when absent
squash: collapse whitespace, trim
```

Markers (all hidden in what the review posts; one module owns them so the writer and the reader cannot drift):
- `findingMarker(fp)` → `<!-- aoforge:finding fp=${fp} -->`; throws `TypeError` unless `fp` matches `^[0-9a-f]{16}$`.
- `parseFindingMarkers(text)` → array of fps in first-seen order, unique; regex
  `/<!--\s*aoforge:finding\s+fp=([0-9a-f]{16})\s*-->/g`; non-string → `[]`.
- `annotationTag(fp)` → `aoforge-fp=${fp}` (goes in a check-run annotation's `raw_details`); `parseAnnotationTag(raw)` →
  the fp or `null` (`/(?:^|\s)aoforge-fp=([0-9a-f]{16})(?:\s|$)/`).
- `STICKY_MARKER = '<!-- aoforge:review -->'`; `isStickyBody(body)` → true only when the first line of the body, after
  `\r\n` → `\n` and trimming, equals it (the gh-check-cli reconcile-comment idiom).

The line number is never an input to `fingerprint` (extra keys such as `line` are ignored). Header comment names
objective 86, TRD 86-01, QUAL-02, the boundary rule (Node built-ins only) and the API signatures.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs` exits 0; `node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>All 13 fingerprint/marker cases pass; RED was observed before GREEN (record the failing run in the SUMMARY); the boundary guard passes with the new module.</done>
  <recovery>If a normalisation regex over-strips (case 9 fails), narrow it rather than adding exceptions; the test list is the contract.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: diff-hunks.cjs: which head lines accept a review comment</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/diff-hunks.cjs, plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs</files>
  <action>
RED first: write `diff-hunks.test.cjs` from the test list (cases 14-23). Use `patch()` from Task 1 for most cases AND
at least two literal, hand-typed patch strings (one multi-hunk, one CRLF) so the builder is not the only oracle. Then
implement `diff-hunks.cjs` (no requires beyond Node built-ins; none are needed):

```
parsePatch(patch) -> { ok: true, hunks: [{ oldStart, oldLines, newStart, newLines, heading, right: number[] }],
                       right: Set<number>, left: Set<number> } | { ok: false, error }
  for each line (strip one trailing '\r'):
    '@@ -a(,b)? +c(,d)? @@ heading'  -> new hunk; omitted count = 1; oldLine = a, newLine = c; heading = text after the
                                        second '@@', trimmed
    before the first hunk             -> ignored
    ' ' or '' (blank context)         -> right.add(newLine), left.add(oldLine); both advance
    '+'                               -> right.add(newLine); newLine++
    '-'                               -> left.add(oldLine); oldLine++
    '\'                               -> ignored ("\ No newline at end of file")
    a '@@' line that does not parse   -> { ok: false, error: 'unparseable hunk header: <line>' }
buildDiffMap(files) -> Map<filename, { ok, right, hunks, noPatch?: true, problem?: string }>
  files are GitHub pulls/{n}/files entries; keyed by `filename` (a rename's new name); a missing or non-string `patch`
  (binary, too large) -> { noPatch: true, right: empty }; an unparseable patch -> { noPatch: true, problem }
locate(map, file, line) -> { commentable: boolean, heading: string|null, reason }
  reason: 'in-hunk' | 'outside-hunk' | 'file-not-in-diff' | 'no-patch' | 'no-line'
  in-hunk = line is in that file's RIGHT set; heading = the heading of the hunk whose new range holds the line ('' -> null)
```

GitHub accepts a review comment with `side: RIGHT` on added and context lines of a hunk; deleted lines are LEFT and the
review never comments on them (findings refer to head lines). Header comment names objective 86, TRD 86-01, POST-02,
and the research pitfall (one bad line fails the whole batched review).
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>All diff-hunk cases pass including CRLF, no-newline, new/deleted file, omitted counts, gap between hunks, rename and missing patch; RED observed first.</done>
  <recovery>If the gap case fails, check that a new hunk resets both counters from its header instead of continuing from the previous hunk.</recovery>
</task>

</tasks>

## Test list

fingerprint.cjs (Task 2):
1. `fingerprint(finding)` returns 16 lowercase hex characters; calling it twice (and after `delete require.cache[...]` and re-requiring) gives the same value.
2. Two findings that differ only in `line` (10 vs 14) have the same fingerprint.
3. Line references in the claim do not matter: "returns NaN at line 10" ≡ "returns NaN at line 44" ≡ "returns NaN at lines 10-12" ≡ "returns NaN at line 10:4" ≡ "returns NaN (L44)" ≡ "returns NaN in src/a.js:10:4" vs "... src/a.js:12" (each pair equal).
4. Case, backticks, surrounding and inner whitespace and a trailing period do not matter ("`add` returns NaN." ≡ "ADD   returns nan").
5. A different file, a different symbol, a different rule and a different claim each give a different fingerprint.
6. `symbol` wins over `anchor`; `anchor` is used when `symbol` is absent; with neither, the fingerprint is still stable.
7. `./src/a.js`, `src\a.js` and `src/a.js` give the same fingerprint.
8. Rule `Unit` ≡ `unit`; a missing rule ≡ `general`.
9. Digits that are not line references are kept: "timeout 30s" ≠ "timeout 60s".
10. `parseFindingMarkers` returns every `findingMarker(fp)` in a larger Markdown body in first-seen order, unique; it tolerates extra whitespace inside the comment and CRLF line ends; it ignores `fp=xyz`, 15-hex and uppercase-hex markers; non-string input → `[]`.
11. `findingMarker('nothex')` throws `TypeError`.
12. `parseAnnotationTag(annotationTag(fp))` === fp; `parseAnnotationTag('no tag')` === null; a tag among other words is found.
13. `STICKY_MARKER` is `<!-- aoforge:review -->`; `isStickyBody` is true for `"<!-- aoforge:review -->\r\nbody"`, false when the marker is on line 2 or absent.

diff-hunks.cjs (Task 3):
14. One hunk: context and added lines are in `right` with their head numbers; deleted lines are only in `left`.
15. Two hunks: a head line in the gap between them is not commentable (`outside-hunk`).
16. `@@ -1 +1 @@` (omitted counts) parses with counts of 1.
17. New file `@@ -0,0 +1,3 @@` → right {1,2,3}; deleted file `@@ -1,2 +0,0 @@` → right empty.
18. `\ No newline at end of file` does not advance either counter.
19. A CRLF patch gives the same sets as its LF twin.
20. Heading captured (`@@ -10,6 +10,7 @@ function add(a, b) {` → `function add(a, b) {`); no heading → `heading: null` from `locate`.
21. `buildDiffMap` keys a renamed file by its new `filename`; a file with no `patch` is `noPatch`; an unparseable header is `noPatch` with a `problem`.
22. `locate`: in-hunk → `{ commentable: true, heading, reason: 'in-hunk' }`; outside → `outside-hunk`; unknown file → `file-not-in-diff`; no patch → `no-patch`; line missing, 0 or non-integer → `no-line` (all with `commentable: false`).
23. A blank line inside a hunk (GitHub trims a context line's single space on some patches) is treated as context.

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/fingerprint.test.cjs plugins/aoforge/aoforge/bin/lib/review/diff-hunks.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades" and watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- `node --test` on the two new test files and the boundary guard exits 0.
- `rg -n "line" plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs` shows `line` is never part of the hash parts.
- `rg -n -e flutter -e dart -e playwright -e maestro plugins/aoforge/aoforge/bin/lib/review/fingerprint.cjs plugins/aoforge/aoforge/bin/lib/review/diff-hunks.cjs` is empty.
- No email, personal name, home path, private host or token in the new files.
</verification>

<success_criteria>
- QUAL-02 groundwork: a stable, line-independent fingerprint and a marker reader/writer pair, both tested.
- POST-02 groundwork: a tested mapper that tells commentable head lines from everything else, with reasons.
- Full suite green apart from the known pre-existing failures.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-01-SUMMARY.md` (via `aof-tools summary post`).
Rules for executors: tests use hand-built fixtures only; no network; never port 8080; never run `aoforge-watch` by hand;
never kill a process you did not start.
</output>
