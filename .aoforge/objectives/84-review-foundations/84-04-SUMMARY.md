---
objective: 84-review-foundations
job: "04"
subsystem: review-config
tags: [config, validation, review, secrets, health]
requires: []
provides:
  - "review.* config section: DEFAULTS, ROLES, ESCALATION_TRIGGERS, validateReviewSection, readReviewConfig, endpointEnv (lib/review/config.cjs)"
  - "templates/config.json review section equal to DEFAULTS, so config-get review.* answers defaults"
  - "validate health Check 24: W070 review-config (warning, not repairable)"
affects: [85-gateway-roles, 86-required-mode, 87-ignore-targets-finding-cap, 88-escalation, 84-09-docs]
tech-stack:
  added: []
  patterns:
    - "DEFAULTS deep-frozen and held equal to the template section by a test (as decision-config does)"
    - "secret rule applied first over the whole section; the refused value is never echoed or kept"
    - "optional template section (migration 0001 OPTIONAL_SECTIONS): off by default, no upgrade commit"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/config.cjs
    - plugins/aoforge/aoforge/bin/lib/review/config.test.cjs
    - plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs
  modified:
    - plugins/aoforge/aoforge/templates/config.json
    - plugins/aoforge/aoforge/bin/lib/validate.cjs
    - plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.cjs
    - plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.test.cjs
key-decisions:
  - "Endpoints and keys are refused anywhere under review (a secret-named key, camelCase split, or a URL-shaped string value); the error names AOFORGE_LLM_<HOST>_URL and AOFORGE_LLM_<HOST>_API_KEY and never repeats the value"
  - "config.cjs never reads the process environment; endpointEnv only names the two variables for a host"
  - "A refused value falls back to its default, so a bad section can never switch review on"
  - "review is an OPTIONAL_SECTIONS entry in migration 0001, like decision: existing projects get no upgrade commit and no W040"
  - "Error paths echo only plain-identifier keys; any other key reads as <invalid key>; JSON parse failures are never quoted"
requirements-completed: [FND-08]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 30min
completed: 2026-12-22
tokens_input: 13011602
tokens_output: 76171
tokens_cache_read: 12843505
tokens_cache_write: 167915
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 04: review.* configuration Summary

**Validated `review.*` section of .aoforge/config.json (defaults off, advisory, cap 10, escalation off) with endpoints and keys refused by name and never echoed, plus health Check 24 reporting each error as W070.**

## Performance

- Duration: 30 min (18:09 to about 18:39 UTC, including a full `npm test` run)
- Tasks: 2 of 2, plus one Rule 3 fix
- Files: 3 created, 4 modified

## Progress

- [x] Task 1: lib/review/config.cjs and the template section — ccc45a88
- [x] Task 2: validate health Check 24 (W070 review-config) — 57e7770e

## Accomplishments

- `lib/review/config.cjs` (Node built-ins only: fs, path): `DEFAULTS` (deep-frozen), `ROLES`, `ESCALATION_TRIGGERS`, pure `validateReviewSection(section)`, never-throwing `readReviewConfig(planningDir, {fsImpl})`, `endpointEnv(host)`.
- `templates/config.json` carries the `review` section, deep-equal to `DEFAULTS` (held by test 2), so `config-get review.max_findings` answers 10 for a project that never set it.
- validate health Check 24: one W070 warning per error, never repairable, silent for a valid, absent or unparseable config.json (Check 5 owns the last two).
- Migration 0001 treats `review` as an optional section, so the new template section does not make every existing project "behind" (see Deviations).

### Reference for 84-09 (final keys, defaults, ranges, variable names)

| Key | Default | Rule |
|---|---|---|
| `review.enabled` | `false` | boolean |
| `review.required` | `false` | boolean (advisory unless true; objective 86) |
| `review.ignore` | `[]` | array of non-empty glob strings, at most 256 characters, no NUL |
| `review.max_findings` | `10` | integer 1..100 |
| `review.models.<role>` | see below | roles: `triage`, `reviewer`, `refuter`, `ui-loop`, `grounding`; `{host, model}` |
| `review.models.<role>.host` | triage `ui`, reviewer `review`, refuter `review`, ui-loop `ui`, grounding `ui` | `^[a-z][a-z0-9-]{0,31}$` |
| `review.models.<role>.model` | `""` | empty or `^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$` |
| `review.targets.include` / `.exclude` | `[]` / `[]` | arrays of `^[a-z][a-z0-9-]*$` |
| `review.escalation.enabled` | `false` | boolean |
| `review.escalation.triggers` | all four | subset of `high-severity`, `disagreement`, `failed-postcondition`, `security-path` |
| `review.escalation.max_hunks` | `5` | integer 1..50 |

Endpoint variables (names only, read by the gateway from the runner environment or Actions secrets): `endpointEnv('review')` gives `AOFORGE_LLM_REVIEW_URL` and `AOFORGE_LLM_REVIEW_API_KEY`; `endpointEnv('ui')` gives `AOFORGE_LLM_UI_URL` and `AOFORGE_LLM_UI_API_KEY`; a host name is upper-cased with `-` mapped to `_`. A key matching `(url|uri|endpoint|api_key|key|token|secret|password|passwd|credential|authorization|bearer)` (also `host_url`, `base_url`, camelCase forms) or any string starting with `scheme://` anywhere under `review` is refused (W070). An unknown key is an error listing the known ones.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: config.cjs and template | `node --test review/config.test.cjs config.test.cjs decision-config.test.cjs migrations/0001-config-stamp.test.cjs aof-tools.test.cjs` | 0 (261 tests) | PASS |
| 1: config-get default | `aof-tools --cwd <tmp project with config.json> config-get review.max_findings` | 0 (prints 10) | PASS |
| 1: no env reads | `rg -n 'process\.env' review/config.cjs` | 1 (no match) | PASS |
| 2: Check 24 | `node --test validate-review-config.test.cjs validate.test.cjs review/config.test.cjs` | 0 (138 tests) | PASS |
| Fix: migration 0001 | `node --test migrations/ upgrade.test.cjs config.test.cjs review/config.test.cjs validate-review-config.test.cjs decision-config.test.cjs` | 0 (334 tests) | PASS |
| Fix: eval81 proofs | `node --test migrations/0001-config-stamp.test.cjs scripts/eval81/fixtures/{A,B,E}/proofs.test.cjs` | 0 (84 tests) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 471e8f0d | test(84-04): failing tests for review config |
| 1 GREEN | ccc45a88 | feat(84-04): review config section, validated; endpoints and keys refused |
| 2 RED | 273087c6 | test(84-04): failing W070 review-config health test |
| 2 GREEN | 57e7770e | feat(84-04): validate health reports review config errors (W070) |
| Rule 3 fix | 733708bf | fix(84-04): treat the review config section as optional in migration 0001 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test plugins/aoforge/aoforge/bin/lib/review/config.test.cjs plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs` | 0 | PASS |
| test (full) | `npm test` (15017 tests; run before the 0001 fix) | 1 | 20 failed, 8 caused by this TRD and fixed, 12 not owned by it (see Issues Encountered) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test review/config.test.cjs` | 1 | FAIL (module missing) |
| GREEN (task 1) | `node --test review/config.test.cjs` | 0 | PASS |
| RED (task 2) | `node --test validate-review-config.test.cjs` | 1 | FAIL (cases 14, 14b: no W070) |
| GREEN (task 2) | `node --test validate-review-config.test.cjs validate.test.cjs review/config.test.cjs` | 0 | PASS |
| RED (fix) | `node --test migrations/0001-config-stamp.test.cjs` | 1 | FAIL (new case 13: review not optional) |
| GREEN (fix) | `node --test migrations/0001-config-stamp.test.cjs scripts/eval81/fixtures/{A,B,E}/proofs.test.cjs` | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 1 (migration 0001, Rule 3)
- Must-haves verified: 6/6 (defaults with no section; per-key validation with key paths; endpoint/key refusal without echo; no environment reads; W070 in validate health; template equals DEFAULTS)
- Gate failures: none owned by this TRD after the fix; 12 failures in code this TRD does not touch (below)

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/config.cjs`, `plugins/aoforge/aoforge/bin/lib/review/config.test.cjs`, `plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs`
- Modified: `plugins/aoforge/aoforge/templates/config.json`, `plugins/aoforge/aoforge/bin/lib/validate.cjs`, `plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.cjs`, `plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.test.cjs`

## Decisions Made

- Unknown-key errors come before value errors within a section; every refused value keeps the default.
- `endpointEnv` throws a TypeError for anything that is not a host name, so a bogus variable name is never returned.
- Check 24 reads config.json itself only to decide whether to run (exists and parses); Check 5 keeps W003/E005.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The new template section made every existing project report W040 "project-behind"**
- **Found during:** full `npm test` after Task 2 (eval81 proofs A1-A6, B and E failed with an unexpected W040)
- **Issue:** migration 0001's detect compares a project's config against the template and listed `review` as a missing section, so `upgrade --check` reported 1 pending for every project that had not set it. The TRD states the section must be optional with no upgrade commit, but `0001-config-stamp.cjs` was not in `files_modified`, and the migration test only covered `decision`.
- **Fix:** added `review` to `OPTIONAL_SECTIONS` (the mechanism `decision` uses) and a test (case 13) that a config lacking only `review` is not pending, that `buildConfig(existing)` never adds it, that `buildConfig(null)` carries it and that a user section is left as written.
- **Files modified:** `plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.cjs`, `plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.test.cjs`
- **Commit:** 733708bf

### Other differences from the TRD text

- Task 1 verify: `config-get review.max_findings` against a bare `mktemp -d` exits 1 ("No config.json found"). It was run against a temp project holding a minimal `.aoforge/config.json` and printed 10.
- Test case 14 plants `sk-test-not-a-real-key` as the token value (instead of `'x'`) so the "no value echoed" assertion is meaningful.
- Beyond the listed cases, config.test.cjs also covers: result is a fresh copy and DEFAULTS is frozen, a key that is not a plain identifier is never echoed, a depth guard, `review: null`, a non-object or unreadable config.json, and the module source containing no environment reads.

## Issues Encountered

`npm test` (run in this worktree before the 0001 fix): 15017 tests, 20 failed.

- 8 were caused by this TRD (eval81 A1-A6, B, E: W040) and are fixed by 733708bf.
- 1 clears when the roadmap is updated: `roadmap-reconcile` E2E1 reports `84-04` as done on disk but unticked in ROADMAP.md until `roadmap update-job-progress` runs in `trd finalize`.
- 1 fails at the base commit too: `stack-drafter-fleet` "trades: draft has no unaccepted conflict".
- 10 are daemon and PTY tests (`aoforge-watch` 3, `handoff-e2e` 6, `watcher-shell` fish W-3 1): the worktree has no `node_modules`, so `node-pty` is missing and the foreground daemon exits before it writes its PID file (its log says "node-pty not installed"). The same `aoforge-watch.test.cjs` passes 35 of 35 in the main checkout at the base commit. None of these paths load config.json review or validate.

## User Setup Required

None. A repository opts in by adding a `review` section to `.aoforge/config.json`; endpoints and keys go in the runner environment or Actions secrets, never in the file.

## Next Objective Readiness

Objective 85 reads `review.models.<role>.{host,model}` and `endpointEnv(host)`; 86 reads `review.required`; 87 reads `ignore`, `max_findings` and `targets`; 88 reads `escalation`. Their key names, ranges and defaults are fixed here and in the table above. 84-07's boundary guard holds `lib/review/` to Node built-ins, which `config.cjs` meets. 84-09 can take the reference table verbatim.

## Self-Check: PASSED

Created files exist (config.cjs, config.test.cjs, validate-review-config.test.cjs); commits 471e8f0d, ccc45a88, 273087c6, 57e7770e and 733708bf exist on df/exec-84-04-review-config.
