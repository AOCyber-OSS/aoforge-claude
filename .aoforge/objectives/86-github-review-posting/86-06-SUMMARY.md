---
objective: 86-github-review-posting
job: "06"
subsystem: review
tags: [review, github-posting, cli, report, docs, changelog]
requires:
  - objective: 86-github-review-posting
    provides: "86-05 runReport and its result record; 86-04 poster; 86-02 gh shim and fake GitHub; 86-01 report fixtures"
provides:
  - "`aof-tools review report --input <file> [--out <dir>]` posts for real (no longer exit 2): exit 0 posted or superseded, 1 usage, input or posting error"
  - "reportSettings({ cwd, env, input }): repo from the input or GITHUB_REPOSITORY, review.required from the project config, config problems as notes"
  - "POST-04 visible in every output form: Warning lines on stderr (also with --raw), mode status-fallback in the JSON, `; FALLBACK` in the raw line"
  - "docs/AOF-TOOLS-REFERENCE.md Report paragraph and a CHANGELOG Unreleased entry for objective 86; CLAUDE.md untouched"
affects: [87]
tech-stack:
  added: []
  patterns:
    - "the CLI only parses, reads the input file, resolves settings and prints the record; every GitHub call stays in runReport"
    - "settings that the pull request must not influence (review.required, the App token) come from config and the environment, never from the input document"
    - "stderr lines carry a fixed prefix (Warning:, Error:, Note:) so a runner never reads them as workflow commands, with control characters removed"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/review/cli.cjs
    - plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
key-decisions:
  - "The App token comes from AOFORGE_REVIEW_APP_TOKEN (read by gh-review, never printed or recorded); a fallback exits 0 with a visible stderr Warning, and a failed fallback write is an error with exit 1 (user-confirmed, per 86-05)"
  - "review.required is read from the project's .aoforge/config.json only; the input schema rejects unknown top-level keys, so a `required` in the document would be refused as invalid anyway"
  - "stderr also carries Error: and Note: lines (the TRD named only Warning:), so a failing or superseded run explains itself with --raw, where the JSON is not printed"
  - "A JSON parse failure reports the file and the position only: the parser's own message quotes the first characters of the document, which is PR-influenced"
  - "A --out that cannot be written is exit 1 with the record still printed and its status unchanged: what was posted stays posted, and the failure is in errors"
  - "A config problem is the note `review config: <message>`; the TRD's `; using the default` suffix was dropped because the config messages already say what value is used"
requirements-completed: [POST-01, POST-02, POST-03, POST-04, POST-05, POST-06, QUAL-02]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 22min
completed: 2026-12-23
tokens_input: 12459174
tokens_output: 74636
tokens_cache_read: 12055693
tokens_cache_write: 403327
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 86 TRD 06: review report on the command line, reference and changelog Summary

**`aof-tools review report --input <file>` now reads the review result document, resolves the repository and `review.required`, calls `runReport` and prints the record with a `Warning:` line on stderr for any fallback; the reference and CHANGELOG describe objective 86 and CLAUDE.md is unchanged.**

## Performance

- **Duration:** 22 min (12 of them the full suite)
- **Started:** 2026-12-23T15:59:13Z
- **Completed:** 2026-12-23T16:21:20Z
- **Tasks:** 2 of 2
- **Files modified:** 7 (`cli.cjs`, `cli.test.cjs` from 37 to 63 tests, `flag-spec.cjs`, `help.cjs`, `aof-tools.cjs` comments, the reference, the CHANGELOG); none created

## Progress

- [x] Task 1: Wire `review report --input` to runReport — 43765b7d
- [x] Task 2: Help text, usage comment, reference and changelog — ba43acb3

## Accomplishments

- `review report` is real. `parseReviewArgs` takes `--input <file>` (resolved against `--cwd`; empty or missing is an error; `report` without it says `report needs --input <file> (the review result document)`), `SUBCOMMANDS.report` and `FLAG_SPEC.review.subcommands.report` both list `--input` and `--out`, and `plan`, `run` and `judge` still exit 2.
- `reportSettings({ cwd, env, input })` is exported: `repo` is the input's `repo` when a string, else `GITHUB_REPOSITORY` (empty counts as unset), else undefined; `required` is `readReviewConfig(planningRoot(cwd)).required`, never read from the input; each config error becomes the note `review config: <message>`. No repository is a usage error naming both sources.
- `cmdReviewReport` reads and parses the input (an unreadable file, invalid JSON or a non-object exits 1 naming the file, with no gh call), calls `runReport({ input, repo, required, env: process.env })`, appends the settings notes, writes `<out>/report.json` when `--out` is given (byte-identical to the printed record), writes `Warning:`, `Error:` and `Note:` lines to stderr, and prints the record with `record.exit_code`. `--raw` prints one line, `review report: posted status-fallback success on aaaaaaa; no review; FALLBACK`.
- `help.cjs`, the `aof-tools.cjs` usage comment and `case 'review'` comment now describe report as built; the reference's Review bullet no longer says every subcommand exits 2 or that nothing returns 0, and gains a **Report** paragraph (input, order, conclusion, fingerprint, identities, fallback, superseded, record, exit codes, modules, limits); the CHANGELOG has a bold-led Unreleased entry.
- Mutation pass over `cli.cjs` against `cli.test.cjs` (10 mutants): 8 killed at once, 1 survived and was killed by a test added for it (a parse error that quotes the document), 1 is equivalent (reading `required` from the input: the schema refuses an unknown top-level key, so it cannot be reached through the CLI; `reportSettings` itself is tested to ignore it).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: wire report | `node --test .../review/cli.test.cjs .../flag-guard-cli.test.cjs .../flag-spec.repo.test.cjs .../review/boundary.repo.test.cjs .../dispatch-completeness.test.cjs` | 0 (162 pass) | PASS |
| 2: help, reference, changelog | `node --test .../doc-refs.repo.test.cjs .../help.test.cjs .../review/cli.test.cjs .../help-delegation.test.cjs` | 0 (114 pass); `git diff --stat -- CLAUDE.md package.json scripts/eval81 scripts/eval82` empty | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | e9a84fd0 (RED, carries the first checkpoint), 43765b7d (GREEN) | test, feat |
| 2 | ba43acb3 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (targeted) | `node --test` over cli, flag-guard-cli, flag-spec.repo, help, doc-refs, dispatch-completeness, boundary.repo, stack-neutrality, rename-guard, regex-escape, gh-seam, reconcile-guard, planning-writes, context-budget, hook-inventory | 0 (296 tests, 0 fail) | PASS |
| test (full `npm test`) | `npm test` (one run, 729 s) | 1: 15,488 tests, 15,438 pass, 3 fail, 47 skipped (26 more tests than 86-05's run, all from `cli.test.cjs`) | PASS apart from the failures below |

The three failures: `stack-drafter-fleet` "trades" and `watcher-shell` W-3 fish (the two known pre-existing failures; W-3 waited its full 600 s), and `roadmap-reconcile` E2E1 "zero drift in this repo's ROADMAP", which is the expected state before `trd finalize` ticks the 86-06 checkbox. None is in a file this TRD touched. E2E1 is re-run after finalize (below).

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test .../review/cli.test.cjs` | 1 (31 of 61 failing: no `reportSettings`, `--input` an unknown flag, the contract test's require list) | FAIL (correct) |
| GREEN (Task 1) | `node --test .../review/cli.test.cjs` | 0 (61 of 61 on the first run; 63 after the cases added by the mutation pass and Task 2) | PASS (correct) |
| Mutation | 10 mutants of `cli.cjs` against `cli.test.cjs` | 9 killed (one after a test was added), 1 equivalent | tests can fail |

RED was committed before any implementation (e9a84fd0 before 43765b7d). The directive "one failing test at a time" was followed per function, as in 86-05: the whole test file was committed RED, then `cli.cjs` was written in the TRD's step order. Task 2 is `type="auto"`, with its one new test (`--help`) committed with the help text it covers.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (report posts for real with exit 0 or 1; a fallback is visible in JSON, stderr and `--raw`; `review.required` from config and the repository from the input or `GITHUB_REPOSITORY`, a usage error naming both; FLAG_SPEC, SUBCOMMANDS and the parser agree; reference and CHANGELOG updated, CLAUDE.md unchanged)
- Gate failures: the full suite's three (two known, one expected before finalize); none in this TRD's files
- `review report --help` prints the usage with `--input <file>`. `git diff --stat -- CLAUDE.md package.json scripts/eval81 scripts/eval82` is empty. The added lines contain no home path, host, token or address; the repository named in the new tests and text is `example-org/example-repo`. The untracked `amp` file was never staged.

## Files Created/Modified

Modified: `plugins/aoforge/aoforge/bin/lib/review/cli.cjs`, `cli.test.cjs`, `plugins/aoforge/aoforge/bin/lib/flag-spec.cjs`, `help.cjs`, `plugins/aoforge/aoforge/bin/aof-tools.cjs` (comments only), `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md`. The PROBES list in `__fixtures__/flag-guard-fixtures.cjs` needed no change (the guard appends an unknown flag and the dispatcher refuses it before `--input` is read), so it is not in the diff.

## Decisions Made

- See `key-decisions` above.
- `cli.cjs` requires `./report.cjs` and `./config.cjs` at the top level (the TRD's key link); the dispatcher loads `cli.cjs` lazily, so no other command pays for it. The module-contract test now pins its require list: `fs`, `path`, `../helpers.cjs`, `../compat.cjs`, `./config.cjs`, `./report.cjs`.
- `--input` and `--out` both resolve against `--cwd`, so a relative `--input` is relative to the project, as `--out` already was.

## Deviations from Plan

### Auto-fixed Issues

None.

### Additions inside the TRD's intent

- **[Rule 2 - missing critical output]** The TRD asked for a `Warning:` line per warning. `Error:` and `Note:` lines are also written to stderr: with `--raw` the JSON is not printed, so a failed run (exit 1) or a superseded one would otherwise say nothing about why. Each line has a fixed prefix and control characters removed, so a runner never reads one as a workflow command. Tests R7b, R9 and the config-note test cover them.
- **[Rule 2 - security]** A JSON parse failure prints the file and the position only; Node's own message quotes the first characters of the document (killed mutant, test R9).
- A `--out` that cannot be written is exit 1 with the record still printed (test R8b); the TRD did not say.
- The config note reads `review config: <message>` without `; using the default`, because the config messages already end `; using <value>` and a second clause read badly.
- Tests beyond the ten listed: R7b (a fallback whose own write fails), R8b, R11 (App token never printed), R12 (`review.required` from config gives `failure`, the default `neutral`, and the raw line), the config-note case, the `--help` case, `--input` given twice or to another subcommand.
- The `--help` test was written with Task 2 rather than the RED commit, so Task 1's verify command stays green.

## Issues Encountered

None. The preflight passed first time (`base_visible: true`, claim recorded for 86-06). One mistake in my own first tests: the schema-failure case had no `repo`, so the repository error came before the schema error; the TRD's order (settings, then runReport) is right, so the test input was given a repo.

## Discovered commands

None. The stack profile (`general`) names `npm test` with scoped `node --test {files}`, which is what ran.

## User Setup Required

None. A workflow that calls `review report` sets `AOFORGE_REVIEW_APP_TOKEN` to use an App identity and otherwise gives the job `checks: write` and `pull-requests: write` (objective 87 wires that).

## Next Objective Readiness

Objective 87's workflow can call `aof-tools review report --input <file> --out <dir>` and read the exit code (0 posted or superseded, 1 anything else) and `<dir>/report.json`. It still decides where `review.required` is read from in a CI run (the project's `.aoforge/config.json` in the checkout). Known quirk, documented in the reference: a superseded result leaves no trace on GitHub when the older check run had already completed.

## Self-Check: PASSED

- FOUND: `plugins/aoforge/aoforge/bin/lib/review/cli.cjs`, `cli.test.cjs`, `plugins/aoforge/aoforge/bin/lib/flag-spec.cjs`, `help.cjs`, `plugins/aoforge/aoforge/bin/aof-tools.cjs`, `docs/AOF-TOOLS-REFERENCE.md`, `CHANGELOG.md` (all modified, `git status` shows them committed).
- FOUND commits: e9a84fd0, 43765b7d, ba43acb3 (`git log --oneline`).
- Working tree clean apart from the untracked `amp` file, which is not this TRD's and was never staged.
