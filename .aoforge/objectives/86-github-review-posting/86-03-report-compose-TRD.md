---
objective: 86-github-review-posting
trd: "03"
type: standard
wave: 2
depends_on: ["86-01"]
files_modified:
  - plugins/aoforge/aoforge/schemas/review-report-input.schema.json
  - plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs
  - plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs
autonomous: true
requirements: [POST-01, POST-02, POST-03, POST-05, QUAL-02]
must_haves:
  truths:
    - "The check concludes success only when no posted finding remains and every target passed; any posted finding makes it neutral; `required: true` plus an evidenced error-severity finding makes it failure; a skipped, missing, failed or errored target never concludes success"
    - "Only evidenced findings are posted; a finding without evidence and every advisory finding appear in the check summary only, never as an annotation or review comment, and never change the conclusion"
    - "The check-run payload is named AOForge Review, names the full head SHA it reviewed, carries one annotation per posted finding with a line, and keeps title, summary and text inside GitHub's limits"
    - "The review payload never carries an event (the poster adds COMMENT), puts commentable findings inline with their fingerprint marker and every other posted finding in the body with its marker, skips findings already posted, and is null for a clean PR"
    - "Composition is deterministic: the same input builds byte-identical payloads"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs
      provides: "validateReportInput, classify, conclude, buildCheckRun, buildReview, buildFallback, buildSuperseded, capText and the limit constants"
      exports: ["validateReportInput", "classify", "conclude", "buildCheckRun", "buildReview", "buildFallback", "buildSuperseded", "capText", "CHECK_NAME", "EXTERNAL_ID", "STATUS_CONTEXT", "TEXT_MAX", "COMMENT_MAX"]
    - path: plugins/aoforge/aoforge/schemas/review-report-input.schema.json
      provides: "the review report input document v1"
      contains: "\"schema_version\""
  key_links:
    - from: "report-compose.cjs classify()"
      to: "review/fingerprint.cjs fingerprint() and review/diff-hunks.cjs locate()"
      via: "require('./fingerprint.cjs'), require('./diff-hunks.cjs')"
      pattern: "require\\('\\./fingerprint\\.cjs'\\)"
    - from: "report-compose.cjs validateReportInput()"
      to: "schemas/review-report-input.schema.json"
      via: "json-schema-lite validate"
      pattern: "json-schema-lite"
---

# TRD 86-03: Composing the check run, the review and the fallback

<objective>
Turn a review result (the report input document) into exactly what `review report` posts, with no GitHub access: the
conclusion (POST-03), the "AOForge Review" check-run payload with capped title, summary, text and annotations (POST-01),
the single batched review payload with inline and body findings and their fingerprint markers (POST-02, QUAL-02), nothing
for a clean PR (POST-05), the commit-status plus sticky-comment fallback, and the "superseded" note.

Purpose: keeping composition pure makes every policy rule testable without a fake, gives objective 87's shadow mode
the would-be check and review for free (it writes these payloads instead of posting them), and lets 86-04 stay a thin
poster.
Output: `schemas/review-report-input.schema.json`, `lib/review/report-compose.cjs`, `report-compose.test.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Loading and validating a schema in lib/review (result-schemas.cjs, 84-03), copy the shape:

```js
const fs = require('fs');
const path = require('path');
const { validate } = require('../json-schema-lite.cjs');
const SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas');
// validateResult(kind, value) -> [{ path, msg }]; an empty array means the document is valid.
```

Schema house style (verify-result.schema.json): `"$schema": "https://json-schema.org/draft/2020-12/schema"`,
`"$id": "https://aoforge.aocyber.ai/schemas/<name>/v1"`, `"schema_version": 1`, `title`, `description`, flat
`properties`. json-schema-lite enforces: `$ref, type, const, enum, pattern, minLength, minimum, required, properties,
additionalProperties (false | schema), items, uniqueItems, anyOf, oneOf`; it IGNORES `minItems`, `maxLength`, `maximum`.

Clip helper in gh-check-cli.cjs (status description limit is 140):

```js
function clip(text, max) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 3))}...`;
}
```

From 86-01 (`lib/review/fingerprint.cjs`, `lib/review/diff-hunks.cjs`):
`fingerprint({ file, symbol, anchor, rule, message })` → 16 hex; `findingMarker(fp)`; `annotationTag(fp)`;
`STICKY_MARKER = '<!-- aoforge:review -->'`; `buildDiffMap(files)`; `locate(map, file, line)` →
`{ commentable, heading, reason }`. Fixture builders: `__fixtures__/review-report-fixtures.cjs` (`sha`, `patch`,
`prFile`, `finding`, `advisoryFinding`, `target`, `reportInput`).
</codebase_examples>

<anti_patterns>
- Never put `event` in the review payload: the poster (86-04) adds `COMMENT` and refuses a payload that carries one.
- Never let an advisory or evidence-less finding reach annotations, the review, or the conclusion (proposal §13).
- Never conclude `success` with a non-pass target ("a skipped target is not a pass").
- No timestamps, random ids or `Date.now()` in payloads: QUAL-06 (objective 87) needs byte-identical formatting.
- Do not truncate by slicing UTF-16 code units: an emoji at the boundary becomes a lone surrogate; slice by code points.
- Do not page annotations here: paging in 50s is the poster's job; compose returns them all.
</anti_patterns>

<error_recovery>
- If json-schema-lite rejects the schema's own keywords, check it uses only the supported subset (a test in
  result-schemas.test.cjs walks schemas for ignored keywords; mirror that check for the new schema in this TRD's test).
- If the boundary guard fails, the module may require only `fs`, `path`, `node:crypto`, `./fingerprint.cjs`,
  `./diff-hunks.cjs` and `../json-schema-lite.cjs`.
</error_recovery>

</embedded_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.6, §13)
@plugins/aoforge/aoforge/schemas/verify-result.schema.json
@plugins/aoforge/aoforge/bin/lib/review/result-schemas.cjs
@.aoforge/objectives/86-github-review-posting/86-01-SUMMARY.md (exports of fingerprint.cjs and diff-hunks.cjs as built)

Directive (user playbook, execution-time): one failing test at a time.
</context>

<research_context>
GitHub limits (`.aoforge/research/PITFALLS.md` Pitfall 11 and GitHub REST docs): check-run `output.summary` and
`output.text` at most 65,535 characters each; at most 50 annotations per create/update call; an annotation `title` at
most 255 characters, `message` and `raw_details` at most 64 KB; annotation levels `notice|warning|failure`; a commit
status `description` at most 140 characters; a comment or review body at most 65,536 characters. A long evidence list
otherwise "truncates silently or fails the whole call, losing the conclusion": keep the head of the summary (conclusion,
SHA, targets) and truncate the tail with a pointer to the run artifact.
</research_context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Input schema, classification and the conclusion</name>
  <files>plugins/aoforge/aoforge/schemas/review-report-input.schema.json, plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs, plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs</files>
  <action>
RED first: test-list cases 1-4, one at a time. Then:

1. `schemas/review-report-input.schema.json` (v1, `$id` `https://aoforge.aocyber.ai/schemas/review-report-input/v1`):
   top level `additionalProperties: false`; required `schema_version` (const 1), `pr` (integer, minimum 1), `head_sha`
   (pattern `^[0-9a-f]{40}$`), `findings` (array of `#/$defs/finding`); optional `repo` (pattern
   `^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`), `advisory` (array of finding), `targets` (array of `{ id: string minLength 1,
   status: enum pass|fail|skipped|missing|error, reason?: string }`, `additionalProperties: false`), `summary` (string).
   `finding`: required `severity` (enum error|warning|info) and `message` (minLength 1); optional `file`, `line` (integer,
   minimum 1), `symbol`, `rule`, `tool`, `id` (strings), `evidence` (array of `{ kind: enum test|flow|check|agreement,
   artifact?, detail? }`), `fingerprint` (string), `confidence` (number, minimum 0); unknown finding keys allowed. The
   description says the review computes `fingerprint` itself and ignores a supplied one.
2. `validateReportInput(doc)` → `[{ path, msg }]` (json-schema-lite).
3. `classify(input, diffMap)` → `{ posted: [{ finding, fingerprint, placement: 'inline'|'body', anchor, reason }],
   advisory: [{ finding, fingerprint, why: 'advisory'|'no evidence' }] }`, input order kept:
   - evidenced (`Array.isArray(f.evidence) && f.evidence.length > 0`) → posted; else → advisory with why 'no evidence';
     every `input.advisory` entry → advisory with why 'advisory'.
   - `loc = locate(diffMap, f.file, f.line)`; `placement = loc.commentable ? 'inline' : 'body'`; `reason = loc.reason`.
   - `anchor = f.symbol || loc.heading || ''`; `fingerprint = fingerprint({ file: f.file, symbol: f.symbol, anchor:
     loc.heading, rule: f.rule || f.tool, message: f.message })`; a supplied `f.fingerprint` is ignored.
4. `conclude({ posted, targets = [], required = false })` → `{ conclusion, reasons: string[], incomplete: boolean }`:
   ```
   incomplete = targets.some(t => t.status !== 'pass')
   if required && posted.some(p => p.finding.severity === 'error') -> 'failure'   (posted implies evidenced)
   else if incomplete || posted.length > 0                         -> 'neutral'
   else                                                            -> 'success'
   reasons: one line per non-pass target ("unit: skipped (review host down)"), "N findings (advisory)" or
            "required: N evidenced error findings"
   ```
Header comment: objective 86, TRD 86-03, POST-01/02/03/05, QUAL-02; pure (no GitHub, no clock); allowed requires.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>Cases 1-4 pass; `validateReportInput(reportInput())` is empty; the conclusion table holds for every row; RED observed first.</done>
  <recovery>If 86-01's builders produce an input the schema refuses, fix the schema to the shape written in 86-01's Task 1 (that text is the agreed contract), not the builder.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Check-run, review, fallback and superseded payloads with caps</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs, plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs</files>
  <action>
RED first: test-list cases 5-10. Constants (exported): `CHECK_NAME = 'AOForge Review'`, `EXTERNAL_ID = 'aoforge-review'`,
`STATUS_CONTEXT = 'aoforge/review'`, `TEXT_MAX = 65535`, `COMMENT_MAX = 65536`, `STATUS_DESCRIPTION_MAX = 140`,
`ANNOTATION_TITLE_MAX = 255`, `ANNOTATION_MESSAGE_MAX = 4000` (our choice, well under GitHub's 64 KB).

- `capText(text, max, note = '\n\n... truncated: the full list is in the run artifact')` → unchanged when it fits; else
  the first `max - note.length` CODE POINTS (`Array.from`) plus `note`; result length (in UTF-16 units) is at most `max`.
- `buildCheckRun({ input, classified, verdict, identity })` → `{ name: CHECK_NAME, head_sha, external_id: EXTERNAL_ID,
  status: 'completed', conclusion: verdict.conclusion, output: { title, summary, text }, annotations }` where
  - `title`: `AOForge Review: <conclusion>` plus counts (`2 findings`, `no findings`, `incomplete: 1 target skipped`),
    capped at 255.
  - `summary` (Markdown, capped at TEXT_MAX), in this order so truncation never loses the verdict: the reviewed head
    SHA in full, `Posted as: <identity.describe>`, `input.summary` if any, the `verdict.reasons`, a targets table (id,
    status, reason) when targets exist, counts by severity, then the advisory lane (why and message per item).
  - `text` (capped at TEXT_MAX): every posted finding with file, line, rule, message and evidence (kind, artifact, detail).
  - `annotations`: one per posted finding that has `file` and `line` (inline or body placement alike): `{ path,
    start_line: line, end_line: line, annotation_level: { error: 'failure', warning: 'warning', info: 'notice' }[sev],
    title: capped rule or tool, message: capped message, raw_details: annotationTag(fingerprint) }`; none for advisory.
- `buildReview({ input, classified, alreadyPosted = new Set() })` → `{ payload, counts: { inline, body, skipped } }`:
  posted findings whose fingerprint is in `alreadyPosted` are skipped (counted). No remaining posted finding →
  `payload: null`. Otherwise `payload = { commit_id: input.head_sha, body, comments }` with NO `event` key:
  - inline comment `{ path: file, line, side: 'RIGHT', body: '**<severity>** <message>\n\nEvidence: <kind (artifact)>...\n\n' + findingMarker(fp) }`.
  - `body` (capped at COMMENT_MAX): a header line (`AOForge Review of <short sha>: <n> new findings`) then, under
    "Findings outside the diff", one bullet per body-placed finding (`file:line` when known, severity, message) each
    followed by its `findingMarker(fp)`; when there are none, just the header.
- `buildFallback({ input, classified, verdict, identity, reason, httpStatus })` → `{ status: { context: STATUS_CONTEXT,
  state, description }, comment: { body } }`:
  - state: success → 'success'; failure → 'failure'; neutral and `verdict.incomplete` → 'error'; neutral otherwise
    (advisory findings) → 'success'.
  - description: clipped to 140, names the conclusion, the count, the short SHA and the word "fallback".
  - comment body (capped at COMMENT_MAX): first line `STICKY_MARKER`, then `**AOForge Review**: <conclusion> on
    <full sha>`, then `Posted via fallback: check runs are unavailable to this token (HTTP <status>: <reason>).
    Annotations are not shown; the findings are listed below.`, then the same summary sections as the check run.
- `buildSuperseded({ staleSha, currentSha })` → `{ status: 'completed', conclusion: 'neutral', output: { title:
  'Superseded: head moved to <short current>', summary: 'This review was for <stale full sha>; the pull request head is
  now <current full sha>. The result was discarded and nothing was posted for it.' } }`.

Short SHA = first 7 characters.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` exits 0</verify>
  <done>Cases 1-10 pass; payloads respect every cap with oversized input; no payload contains `event`, a timestamp or a token; RED observed first.</done>
  <recovery>If a cap test fails by a few characters, the note was not subtracted before slicing, or the result was measured in code points instead of UTF-16 units; GitHub counts characters, keep the margin.</recovery>
</task>

</tasks>

## Test list

Task 1:
1. `validateReportInput(reportInput())` → `[]`; dropping `pr`, `head_sha`, `findings` or `schema_version` each yields an error naming it; `head_sha: 'abc'` → error; an unknown top-level key (`extra: 1`) → error; a finding with `severity: 'high'` → error; a finding with an unknown key (`fix_available: true`) is accepted; the schema uses only keywords json-schema-lite enforces (walk it, as result-schemas.test.cjs does).
2. `classify`: an evidenced finding on an in-hunk line → posted inline; evidenced but outside the hunk, in a file not in the diff, or without a line → posted body (reason kept); `evidence` absent or `[]` → advisory 'no evidence'; `input.advisory[0]` → advisory 'advisory'; a supplied `fingerprint: 'f'.repeat(16)` is replaced by the computed one.
3. Anchor: symbol present → used; symbol absent and in a hunk with heading `function add(a, b) {` → heading used; outside → ''. The same finding moved down 4 lines in a second diff (`patch()` with 4 added lines above) keeps its fingerprint.
4. `conclude`: no posted, targets all pass → success; no targets at all → success; one posted warning → neutral; posted error with `required: false` → neutral; posted error with `required: true` → failure; posted warning with `required: true` → neutral; no findings with a target `skipped` (and separately `missing`, `error`, `fail`) → neutral with a reason naming the target id; advisory-only (posted empty) → success; `required: true` + posted error + a skipped target → failure.

Task 2:
5. `buildCheckRun`: name 'AOForge Review', `external_id` 'aoforge-review', status completed, conclusion from the verdict; summary contains the full 40-character head SHA, the identity description, each non-pass target with its reason, and each advisory item; annotation levels error→failure, warning→warning, info→notice; `start_line === end_line === line`; `raw_details === annotationTag(fp)`; no annotation for an advisory finding or one without a line; 120 posted findings with lines → 120 annotations.
6. Caps: with 2,000 findings and one 200,000-character message, `summary.length` and `text.length` are each at most 65,535 and the summary still begins with the head SHA line; truncated text ends with the artifact note; `capText` on a string with an emoji straddling the cut never leaves a lone surrogate (`/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/` does not match); annotation title at most 255 and message at most 4,000.
7. `buildReview`: a clean input (no posted findings) → `payload: null`; every posted fingerprint in `alreadyPosted` → `payload: null` and `counts.skipped` equals the posted count; otherwise the payload has no `event` key, `commit_id === head_sha`, one inline comment per inline finding with `side: 'RIGHT'` and its marker, and the body lists each body-placed finding with its marker; `parseFindingMarkers(body + all comment bodies)` returns exactly the new fingerprints.
8. `buildFallback`: status context 'aoforge/review'; state mapping for success, failure, neutral-incomplete (error) and neutral-advisory (success); description at most 140 characters containing "fallback"; comment body starts with `STICKY_MARKER`, names the HTTP status and reason, says annotations are not shown, contains the full head SHA; body at most 65,536 with oversized input.
9. `buildSuperseded(sha('a'), sha('b'))` → conclusion neutral, title names `bbbbbbb`, summary names both full SHAs and "discarded"; no annotations key.
10. Determinism: building every payload twice from the same input gives identical `JSON.stringify` output.

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/report-compose.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/result-schemas.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades", watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- Tests and the boundary guard exit 0.
- `rg -n "event" plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs` shows no review payload `event` key.
- `rg -n -e 'Date.now' -e 'new Date' -e 'Math.random' plugins/aoforge/aoforge/bin/lib/review/report-compose.cjs` is empty.
- The schema names no stack and has the house `$id` form.
</verification>

<success_criteria>
- The conclusion rule (POST-03), the capped check-run payload (POST-01), the review payload with inline/body split and
  markers (POST-02, QUAL-02) and the null review for a clean PR (POST-05) are pure and tested.
- The fallback and superseded payloads exist for 86-05 to post.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-03-SUMMARY.md` (via `aof-tools summary post`)
with the exact exported signatures for 86-05. Executors: hand-built fixtures only; no network; never port 8080; never run
`aoforge-watch` by hand; never kill a process you did not start.
</output>
