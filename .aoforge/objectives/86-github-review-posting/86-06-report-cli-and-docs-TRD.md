---
objective: 86-github-review-posting
trd: "06"
type: standard
wave: 4
depends_on: ["86-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/cli.cjs
  - plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
autonomous: true
requirements: [POST-01, POST-02, POST-03, POST-04, POST-05, POST-06, QUAL-02]
must_haves:
  truths:
    - "`aof-tools review report --input <file>` posts the review result for real (it no longer exits 2): exit 0 when posted or superseded, 1 for a usage, input or posting error"
    - "A fallback is visible in every output form: the JSON says mode status-fallback with the reason, and a `Warning:` line goes to stderr even with --raw"
    - "`review.required` comes from the project's `.aoforge/config.json` review section (default false, advisory), and the repository from the input's `repo` or `GITHUB_REPOSITORY`; neither present is a usage error naming both"
    - "FLAG_SPEC.review and cli.cjs SUBCOMMANDS still agree (`report` takes `--input` and `--out`), so the dispatcher's unknown-flag guard and the parser cannot drift"
    - "The reference documents `review report` (input document, identities, fallback, stale-head rule, exit codes, limits) and CHANGELOG Unreleased records objective 86; CLAUDE.md is not changed"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/cli.cjs
      provides: "review report wired to runReport; reportSettings({ cwd, env, input })"
      contains: "runReport"
    - path: docs/AOF-TOOLS-REFERENCE.md
      provides: "review report reference text inside the Review bullet"
      contains: "review report --input"
    - path: CHANGELOG.md
      provides: "Unreleased entry for objective 86"
      contains: "objective 86"
  key_links:
    - from: "review/cli.cjs cmdReviewRoute (report)"
      to: "review/report.cjs runReport"
      via: "require('./report.cjs')"
      pattern: "require\\('\\./report\\.cjs'\\)"
    - from: "flag-spec.cjs FLAG_SPEC.review.subcommands.report"
      to: "review/cli.cjs SUBCOMMANDS.report"
      via: "cli.test.cjs parity assertion"
      pattern: "'--input'"
---

# TRD 86-06: `review report` on the command line, reference and changelog

<objective>
Replace the `not_implemented` branch of `aof-tools review report` with the real command: read the report input
document named by `--input`, resolve the repository and `review.required`, call `runReport` (86-05), print the result
record, make a fallback visible on stderr, and optionally write the record to `--out`. Then document the command in the
reference and record objective 86 in the changelog.

Purpose: the CLI is what objective 87's workflow calls; POST-04's "never silent" needs the warning in the job log, not
only in JSON. The other three subcommands keep exiting 2 until their objectives land.
Output: updated `review/cli.cjs` and its tests, `flag-spec.cjs`, PROBES, `help.cjs`, the `aof-tools.cjs` usage comment,
`docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Current skeleton (review/cli.cjs, 84-01): the flag table and router to extend.

```js
const SUBCOMMANDS = Object.freeze({
  plan: Object.freeze({ values: Object.freeze(['--pr', '--out']), bools: Object.freeze([]) }),
  run: Object.freeze({ values: Object.freeze(['--job', '--out']), bools: Object.freeze(['--local']) }),
  judge: Object.freeze({ values: Object.freeze(['--out']), bools: Object.freeze([]) }),
  report: Object.freeze({ values: Object.freeze(['--out']), bools: Object.freeze([]) }),
});
// cmdReviewRoute(cwd, args, raw): usage error -> error() exits 1; valid -> output({...status:'not_implemented'}, raw, line, 2)
```

flag-spec.cjs (must equal SUBCOMMANDS; `cli.test.cjs` "FLAG_SPEC parity" holds them together):

```js
review: { subcommands: { plan: { values: ['--pr', '--out'] }, run: { values: ['--job', '--out'], bools: ['--local'] },
  judge: { values: ['--out'] }, report: { values: ['--out'] } } },
```

PROBES (`__fixtures__/flag-guard-fixtures.cjs`): `'review report': ['review', 'report'],` (the guard appends
`--zz-unknown` and expects exit 1 before the command runs).

helpers `output(result, raw, rawValue, exitCode)` prints JSON (or `rawValue` with --raw) and exits; JSON over 50,000
characters goes to a temp file as `@file:<path>`, so keep the record small (no payload bodies). `error(msg)` prints
`Error: <msg>` and exits 1.

Config reader (review/config.cjs, 84-04): `readReviewConfig(planningDir)` → `{ enabled, required, ..., errors }`, never
throws, an absent file gives DEFAULTS (`required: false`). `planningRoot(cwd)` from `../compat.cjs` (allowed).

Result record from 86-05 `runReport({ input, repo, required, env })`: `{ command, status: posted|superseded|invalid|
error, exit_code, repo, pr, head_sha, current_head_sha, identity, mode, conclusion, check_run, fallback, review, counts,
warnings, notes, errors }`.

Spawned-CLI harness (cli.test.cjs): `run(args, { cwd, home })` spawns `aof-tools --cwd <cwd>` with a temp HOME. The gh
PATH shim (`__fixtures__/gh-shim.cjs`): `installGhShim({ dir, table, defaultCode })`, `shim.env()` puts the shim first
on PATH with temp HOME and cache dirs; the table maps `argv.join(' ')` (exact, else longest prefix) to
`{ code, stdout, stderr }`; calls land in `<dir>/gh-calls.jsonl`; an unmatched argv exits 1 loudly.
</codebase_examples>

<anti_patterns>
- Do not change CLAUDE.md: it is at 19,942 of 20,000 characters and its Review bullet ("each exits 2 (not implemented)
  until its objective lands") stays true. The detail goes in docs/AOF-TOOLS-REFERENCE.md.
- Do not edit package.json, scripts/eval81 or scripts/eval82.
- Do not read `review.required` from the input document: the pipeline that produces the input is PR-influenced; the
  setting comes from config (objective 87 decides where a CI run reads it from).
- Do not print the token or the input's finding bodies in the record or on stderr.
- No real repository names, emails, home paths (use /Users/example), hosts (use 192.0.2.x) or tokens in docs and tests:
  the repository is publicly mirrored. Use `example-org/example-repo`.
</anti_patterns>

<error_recovery>
- `flag-guard-cli.test.cjs` 15b or `flag-spec.repo.test.cjs` fails: FLAG_SPEC, SUBCOMMANDS and PROBES must name the same
  entries; update PROBES only if a test requires the argv to carry `--input`.
- `doc-refs.repo.test.cjs` fails: a path named in the reference does not exist; name only real files.
- `help.test.cjs` / `help-delegation.test.cjs` fail: keep the `review` COMMANDS entry and `--help` handling; only the
  `usage`, `summary` and `details` strings change.
- The spawned smoke test waits about 1 s per write (gh-client pacing is real in a child process); keep each spawned
  case to a few writes.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/review/cli.cjs and cli.test.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-shim.cjs
@.aoforge/objectives/86-github-review-posting/86-05-SUMMARY.md (result record and runReport as built)
@docs/AOF-TOOLS-REFERENCE.md (the `- **Review** (objective 84, ...)` bullet)
@CHANGELOG.md (`## [Unreleased]`)

Directive (user playbook, execution-time): one failing test at a time.
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Wire `review report --input` to runReport</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/cli.cjs, plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
RED first: the test list, one case at a time (update the existing cases 5 and the parity test as part of RED).

1. `SUBCOMMANDS.report = { values: ['--input', '--out'], bools: [] }` and the same in `FLAG_SPEC.review.subcommands.report`.
   `parseReviewArgs`: `--input <file>` resolves against `cwd` to an absolute path (`options.input`); an empty value is an
   error; after the loop, `report` without `--input` → `report needs --input <file> (the review result document)`.
   The `--out` rule is unchanged.
2. `reportSettings({ cwd, env, input })` (exported, pure apart from reading the config file) → `{ repo, required,
   notes }`: `repo` = `input.repo` if it is a string, else `env.GITHUB_REPOSITORY`; `required` =
   `readReviewConfig(planningRoot(cwd)).required`; each config error becomes a note (`review config: <msg>; using
   the default`), never a failure.
3. In `cmdReviewRoute`, for `report`: read and `JSON.parse` the input file (unreadable or not JSON → `error()` naming
   the path and the cause, no gh call); compute settings; no repo → `error('review report needs the repository: set
   "repo" in the input or GITHUB_REPOSITORY')`; call `runReport({ input, repo, required, env: process.env })`; merge
   settings notes into `record.notes`; when `--out` is given, `mkdirSync(out, { recursive: true })` and write
   `<out>/report.json` (`JSON.stringify(record, null, 2) + '\n'`); write `Warning: <text>\n` to stderr for each
   `record.warnings` entry; then `output(record, raw, rawLine, record.exit_code)` where `rawLine` is one line:
   `review report: <status> <mode or ''> <conclusion or ''> on <short sha>` plus `; review with <n> comments` or `; no
   review` and `; FALLBACK` when `mode === 'status-fallback'`, ending `\n`.
4. Keep `plan`, `run` and `judge` exactly as they are (exit 2). Update the module header: report is implemented
   (objective 86), it requires `./report.cjs` and `./config.cjs`, and exit codes for report are 0 posted or
   superseded, 1 usage, input or posting error.
5. PROBES: leave `'review report': ['review', 'report']` unless a flag-guard test needs `--input`; if it does, use
   `['review', 'report', '--input', 'report-input.json']`.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` exits 0</verify>
  <done>Every test-list case passes; `review judge` still exits 2; the parity test passes with `--input`; RED observed first.</done>
  <recovery>If the spawned shim case fails on an unmatched argv, read `<dir>/gh-calls.jsonl` for the exact argv gh-review sent and add that key to the table; do not loosen the shim's default exit code.</recovery>
</task>

<task type="auto">
  <name>Task 2: Help text, usage comment, reference and changelog</name>
  <files>plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md</files>
  <action>
1. `help.cjs` `review` entry: usage `... | report --input <file> [--out <dir>]> [--raw]`; summary "PR review family
   (plan, run, judge, report); report posts the check run and review (objective 86), the others exit 2 until built.";
   details: replace the `review report` line with `--input <file> is the review result document
   (schemas/review-report-input.schema.json); posts one AOForge Review check run per head SHA and at most one COMMENT
   review; exit 0 posted or superseded, 1 usage, input or posting error`, and state the exit codes per subcommand.
2. `aof-tools.cjs`: update the header usage block lines for review (report `--input <file> [--out <dir>]`, implemented)
   and the `case 'review'` comment.
3. `docs/AOF-TOOLS-REFERENCE.md`, inside the existing Review bullet: correct the sentences that say every subcommand
   exits 2 and that nothing returns 0, and add a **Report** paragraph (objective 86) covering: `review report --input
   <file> [--out <dir>]`; the input document v1 (`schema_version`, `pr`, `head_sha`, `findings`, optional `repo`,
   `advisory`, `targets`, `summary`; the finding keys; `fingerprint` recomputed); the order (stale-head check before any
   write and again before the review; diff from `pulls/{n}/files`; one check run named `AOForge Review` found by name and
   SHA and updated rather than created twice; annotations 50 per call, never duplicated on a re-run; summary and text
   capped at 65,535 characters; one review with `event: COMMENT` only, inline comments on commentable lines and every
   other posted finding in the body, a 422 retried once with the comments folded into the body; a clean PR gets the
   check run and no review); the conclusion rule (success only with no posted finding and every target passed;
   findings → neutral; `review.required: true` plus an evidenced error → failure; a non-pass target never success;
   evidence-less and advisory findings in the summary only); the fingerprint (file, symbol or hunk anchor, rule class,
   normalised claim, never a line number; marker `<!-- aoforge:finding fp=<16 hex> -->`; annotations carry
   `aoforge-fp=<fp>` in `raw_details`; only bot-authored markers count); identities (`AOFORGE_REVIEW_APP_TOKEN` → App
   token for every call, else the workflow `GH_TOKEN`/`GITHUB_TOKEN` with `checks: write` and `pull-requests: write`);
   the fallback (403/404 on check runs → `aoforge/review` commit status plus one sticky comment `<!-- aoforge:review -->`,
   result `mode: status-fallback`, a `Warning:` line on stderr); superseded (`status: superseded`, exit 0, an unfinished
   AOForge check run on the stale SHA closed as neutral, a completed one left alone); the result record fields; exit
   codes; modules (`lib/review/fingerprint.cjs`, `diff-hunks.cjs`, `report-compose.cjs`, `report.cjs`,
   `lib/gh-review.cjs`, GUARDED in `gh-seam.repo.test.cjs`).
4. `CHANGELOG.md` `## [Unreleased]` → `### Added`: one bold-led entry in the file's style, "**`review report` posts
   findings to the pull request** (objective 86, POST-01 to POST-06, QUAL-02)", summarising the behaviour above in
   plain prose (one check run per head SHA, advisory by default, COMMENT-only review, no duplicates across pushes,
   visible fallback, stale results discarded). No CLAUDE.md change.
  </action>
  <verify>`node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs` exits 0; `git diff --stat -- CLAUDE.md package.json scripts/eval81 scripts/eval82` is empty; then `npm test`</verify>
  <done>Help, usage comment, reference and changelog describe `review report` as built; CLAUDE.md and package.json untouched; the full suite is green apart from the known pre-existing failures.</done>
  <recovery>If doc-refs flags a path, check it against `git ls-files`; if context-budget fails, CLAUDE.md was touched: revert it.</recovery>
</task>

</tasks>

## Test list

Unit (cli.test.cjs, in-process):
1. `parseReviewArgs('report', ['--input', 'in.json'], { cwd })` → `options.input` is `path.resolve(cwd, 'in.json')`; `--input=in.json` the same; `--input=` → error; `report` with only `--out` → error naming `--input`.
2. Parity: `FLAG_SPEC.review.subcommands.report` equals `{ values: ['--input', '--out'] }` and SUBCOMMANDS (existing test, now with `--input`).
3. `reportSettings`: input `repo` wins over `GITHUB_REPOSITORY`; `GITHUB_REPOSITORY` used when the input has none; neither → `repo` undefined; a temp project with `.aoforge/config.json` `{ "review": { "required": true } }` → `required: true`; no config → `false`; an invalid `review.max_findings` → a note, `required` still read.

Spawned (temp project, temp HOME, gh PATH shim, `GITHUB_REPOSITORY` unset unless stated):
4. `review report` with no `--input` exits 1 naming `--input` (replaces the old "report exits 2" half of case 5; `review judge` still exits 2).
5. Clean PR (shim: PR head equals the input's `head_sha`, files list, no existing check run, POST check-runs returns `{"id":70001}`): exit 0; JSON `status: 'posted'`, `mode: 'check-run'`, `conclusion: 'success'`, `review: null`; `gh-calls.jsonl` has one `--method POST repos/example-org/example-repo/check-runs` call and no `pulls/7/reviews` call.
6. Stale head (shim answers a different head SHA and no check run for the stale SHA): exit 0; `status: 'superseded'`; no `--method` call in `gh-calls.jsonl`.
7. Fallback (shim answers 403 `Resource not accessible by integration` for the check-runs list and POST; statuses POST and issue-comment list/POST succeed): exit 0; stderr has a line starting `Warning:` that names the fallback; JSON `mode: 'status-fallback'`; with `--raw` the line ends `; FALLBACK` and the stderr warning is still there.
8. `--out <tmp>/rev` writes `report.json` deep-equal to the printed JSON; `--out .aoforge/review` is still refused with the tree unchanged (existing case 8).
9. An input file that is not JSON, and one that fails the schema, exit 1 naming the problem with no line in `gh-calls.jsonl`.
10. No `repo` in the input and no `GITHUB_REPOSITORY` → exit 1 naming both; with `GITHUB_REPOSITORY=example-org/example-repo` in the child env the clean case passes.

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs</test>
<test>npm test (full suite before the final commit; known pre-existing failures: stack-drafter-fleet "trades", watcher-shell W-3 where fish is absent or hangs; in a fresh worktree without node_modules also aoforge-watch.test.cjs and handoff-e2e.test.cjs)</test>
</validation_gates>

<verification>
- The listed tests exit 0 and the full suite shows only the known failures.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs review report --help` prints the usage with `--input <file>`.
- `git diff --stat -- CLAUDE.md package.json scripts/eval81 scripts/eval82` is empty.
- `rg -n -e '@' -e '/Users/' -e '192\.168\.' docs/AOF-TOOLS-REFERENCE.md` shows nothing new beyond existing lines; no real repository names in the new text.
</verification>

<success_criteria>
- `review report` is a working command whose output always shows the identity, the mode and any fallback.
- The reference and changelog describe objective 86's behaviour; CLAUDE.md is unchanged.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/86-github-review-posting/86-06-SUMMARY.md` (via `aof-tools summary post`).
Executors: no network; never port 8080; never run `aoforge-watch` by hand; never kill a process you did not start.
</output>
