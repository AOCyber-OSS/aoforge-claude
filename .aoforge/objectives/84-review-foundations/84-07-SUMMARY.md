---
objective: 84-review-foundations
trd: "07"
subsystem: review
tags: [boundary-guard, repo-test, allowlist, lexer]
requires:
  - objective: 84-review-foundations
    provides: "84-01 review CLI, 84-03 result schemas, 84-04 config, 84-05 vendor and tree-sitter modules (the scan passes them as they stand)"
provides:
  - "lib/review/boundary.repo.test.cjs: checkModule(source, rel) -> [{ rule, detail, line }], the ALLOWED table (13 entries, five FND-02 classes), FORBIDDEN_NAMES, REVIEW_SIBLINGS, the real scan over lib/review/ and the sensitivity, stale-entry and coverage tests"
affects: [84-08, 84-09, 85, 86, 87, 88, 89, 90, 91, 92]
tech-stack:
  added: []
  patterns:
    - "A repo guard with its own small lexer: comments blanked and string/template/regex bodies masked with offsets kept, then regexes over the masked source; no parser dependency"
    - "Generated allowlist controls: every ALLOWED entry produces a passing source and, when name-restricted, a bare-require and an unlisted-name failing source, so a new entry is exercised without a new test"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs
  modified: []
key-decisions:
  - "home-builder is the one rule for compat's home-dir builders AND its Claude Code agent-identity helpers (isOwnAgentType, isOwnExecutor); helpers' pluginVersion, installedPlugin, marketplaceCheckout stay not-a-reader with a detail saying they read the Claude Code home, because the TRD pins control 9 to not-a-reader"
  - "compat.cjs is allowed seven pure exports (the four the TRD table lists plus PLANNING_DIR_NAMES, isPlanningDirName, planningDirLabel, which the codebase notes mark allowed): all are pure and the stale-entry test checks they are exported"
  - "createRequire() is a dynamic violation beside require(<non-literal>) and import(): it is the other way to load a module by a path the guard cannot resolve"
  - "A home-builder name is reported once, by the anywhere-scan (a .name member or a destructuring pattern), never twice through the name check"
  - "The guard lexes JavaScript with a 150-line state machine (strings, templates with nested ${ }, regex versus division, comments) instead of stripping comments with a regex, so a URL or a quote inside a regex cannot hide the next violation"
requirements-completed: [FND-02]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 19min
completed: 2026-12-22
tokens_input: 4889392
tokens_output: 66969
tokens_cache_read: 4770279
tokens_cache_write: 119025
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 07: lib/review boundary guard Summary

**A repo test that fails when any lib/review/ module requires a hook, a skill, a core module outside a 13-entry allowlist, a non-literal path, compat's home-dir builders or a .claude path, with a purpose-built lexer, per-rule sensitivity controls and stale-entry hygiene tests**

## Performance

- Duration: about 19 min (2026-12-22T18:41:45Z to 19:00:34Z; the full suite took about 10 min of it)
- Tasks: 2/2, 3 commits (Task 1 RED + GREEN, Task 2 one commit)
- Files: 1 created (`lib/review/boundary.repo.test.cjs`, 619 lines), 0 modified; no review module needed a fix

## Progress
- [x] Task 1: checkModule, the allowlist and the sensitivity controls — RED 29b99bc9, GREEN 87bf2acf
- [x] Task 2: the real scan, table hygiene and coverage — 0abdb5fc

## Accomplishments

- `checkModule(source, rel)` resolves each literal `require()` from the module's own directory and classifies it: built-in, anything under `lib/review/`, `bin/vendor/`, a REVIEW_SIBLING, an ALLOWED entry, else a violation. Rules: `hook`, `skill`, `home-builder`, `claude-path`, `not-allowed`, `not-a-reader`, `must-destructure`, `dynamic`.
- Name-restricted modules (`helpers`, `compat`, `frontmatter`, `gh-body`, `planning-mode`) pass only when the module destructures (`{ a, b: c }`) or takes a member (`require(..).a`) from the listed names. A writer such as `setFrontmatterField` fails `not-a-reader`; a bare `const fm = require('../frontmatter.cjs')` fails `must-destructure`; a rest element fails the same way.
- Any `.runtimeHome`, `.userDotFile`, `.watchStateDir`, `.userHomeDir`, `.isUserHome`, `.isOwnAgentType`, `.isOwnExecutor` member or destructured name is `home-builder`, from any module. A `.claude` segment in any string or template literal is `claude-path`; `.claude-plugin` and `CLAUDE_PLUGIN_ROOT` pass.
- The real scan covers every non-test `.cjs` under `bin/lib/review/` at any depth plus `model-gateway.cjs` and `gh-review.cjs` when they exist. It passes the five 84-0x modules as they stand. A further test appends `require('../state.cjs')` to each real file and requires it to be reported on the last line, which proves the lexer reaches the end of every scanned file.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: checkModule, allowlist, controls | `node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` | 0 (56/56; RED run was 16 pass / 40 fail) | PASS |
| 2: real scan, hygiene, coverage | `node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/*.test.cjs` | 0 (190/190 across the review suites) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 (RED) | 29b99bc9 | test: failing review boundary controls |
| 1 (GREEN) | 87bf2acf | test: review boundary checker and controls |
| 2 | 0abdb5fc | test: scan lib/review against the boundary; allowlist hygiene |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` | 0 | PASS |
| test (full) | `npm test` | 1 (15213 tests, 15099 pass, 13 fail, 101 skipped; none touches lib/review or the boundary test, see Issues Encountered) | NOT CLEAN, unrelated |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` (checkModule stubbed to return []) | 1 (40 fail, 16 pass: every forbidden control, hazard and line/detail check failed; the allowed controls passed trivially) | FAIL (correct) |
| GREEN | same command with the lexer and checkModule | 0 (56 pass) | PASS (correct) |
| Task 2 | same command with cases 12-15 added | 0 (63 pass) | PASS: the real tree already conforms, so there was no module to fix; the Task 1 controls are the evidence the rules bite |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (forbidden classes each fail with their rule; home-builder and `.claude` literals fail; name restriction enforced both ways; every allowlisted reader passes as a synthetic source; every entry exists, exports its names and has a class and a reason, and the scan lists the five real modules)
- Sensitivity spot check from the TRD: `checkModule` run through `node -e` on a scratch copy of `review/config.cjs` with `require('../state.cjs')` appended reports `not-allowed` on that line; the unmodified module reports `[]`.
- Gate failures: the full `npm test` reported 13 failures, all outside this TRD (listed under Issues Encountered); the scoped gate and all 190 review-suite tests pass

## Reference for 84-09: classes, ALLOWED table and how to add an entry

Classes (FND-02; a sixth is a requirements change, not a test edit): `cli`, `gh-client`, `stack`, `schema`, `planning-reader`.

| File (bin/lib/) | Class | Names |
|---|---|---|
| helpers.cjs | cli | output, error, localDate, safeReadFile |
| flag-guard.cjs, flag-spec.cjs | cli | whole module |
| gh-client.cjs | gh-client | whole module |
| stack-profile.cjs, stack-packs.cjs, stack-packs-cli.cjs, stack-verify.cjs | stack | whole module |
| json-schema-lite.cjs | schema | whole module |
| compat.cjs | planning-reader | planningDirName, planningRoot, planningRel, PLANNING_DIR_NAMES, isPlanningDirName, planningDirLabel, findProjectRoot |
| frontmatter.cjs | planning-reader | extractFrontmatter, parseMustHavesBlock |
| gh-body.cjs | planning-reader | extractPrMarker, extractMarker, extractSection, parseMeta, parseDirMarker |
| planning-mode.cjs | planning-reader | planningMode, isStoreMode |

Also allowed without an entry: Node built-ins (with or without `node:`), any `.cjs` under `bin/lib/review/`, files under `bin/vendor/`, and the review siblings `lib/model-gateway.cjs` and `lib/gh-review.cjs`.

To add an entry: put the file name in `ALLOWED` in `boundary.repo.test.cjs` with one of the five classes, a reason of at least 20 characters and `names` (a non-empty list; `null` only for a module that is wholly in its class, never for a planning-reader). Use `FORBIDDEN_NAMES` for exports that must stay out. The stale-entry test requires the file to exist and every name to be exported, and the generated allowlist controls cover the new entry. Do not add a module that reads `~/.claude`.

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs`

## Decisions Made

See `key-decisions`. In short: one `home-builder` rule for compat's home-dir and agent-identity helpers, helpers' `~/.claude` readers stay `not-a-reader`, seven pure compat exports allowed, `createRequire` counted as `dynamic`, and a real lexer instead of a comment-stripping regex.

## Deviations from Plan

None - TRD executed exactly as written, with three small additions inside the file's scope: the `createRequire` rule, the seven-name compat entry (the TRD's codebase notes list all seven as allowed), and the end-of-file lexer test.

## Issues Encountered

The first GREEN run passed all 56 controls, and the real scan found no violation, so no review module was changed.

The full `npm test` (run once at the end, as the TRD asks) had 13 failures; none is caused by this TRD, which adds one test file and a SUMMARY:

- E2E1 `roadmap-reconcile.test.cjs` (1): the ROADMAP still showed `84-07` unticked while its SUMMARY now exists. It is the expected mid-flight drift and is closed by `trd finalize` (roadmap update-job-progress); re-run after finalize, see below.
- `stack-drafter-fleet.test.cjs` "trades: draft has no unaccepted conflict" (1): committed `npx vitest --run` vs draft `npm test`. It fails identically on the main checkout at the wave base, so it predates this TRD.
- `aoforge-watch.test.cjs`, handoff pipeline end-to-end and multi-project CLI (10): the foreground daemon's PID file is not created when the test runs in this worktree. The same file passes 35/35 on the main checkout and fails in this worktree when run alone (the worktree has no `node_modules`; the cause was not investigated). A test-only change cannot reach that path.
- `watcher-shell.test.cjs` W-3 fish (1): `ShellSession({shell:"fish"})` runs to the 600 s timeout, a missing-shell environment failure.

## User Setup Required

None

## Next Objective Readiness

- 84-08 `lib/review/packs.cjs` and any `lib/model-gateway.cjs` / `lib/gh-review.cjs` are scanned automatically once they exist. If 84-08 lands after this TRD, 84-09's full `npm test` is the first run to check it; a violation there is fixed in the module, or recorded as a decision for the owner when it needs a core module outside the five classes.
- 84-09 can lift the "Reference for 84-09" section above into the review docs.
- Objective 88 (plan-aware review) already has its pure planning readers allowlisted.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs
- FOUND commits: 29b99bc9, 87bf2acf, 0abdb5fc
