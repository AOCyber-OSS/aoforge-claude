---
objective: 84-review-foundations
job: "01"
subsystem: review-cli
tags: [cli, review, flag-guard, tdd]
requires: []
provides:
  - "aof-tools review plan|run|judge|report: registered, flag-validated skeleton (not_implemented, exit 2)"
  - "lib/review/cli.cjs: the first module under lib/review/ (SUBCOMMANDS, parseReviewArgs, cmdReviewRoute, NOT_IMPLEMENTED_EXIT)"
affects: [84-07, 84-09, 85-review-ledger]
tech-stack:
  added: []
  patterns:
    - "pure argv parser (parseReviewArgs) behind a thin exiting router (cmdReviewRoute)"
    - "one flag table kept in step in three places: cli.cjs SUBCOMMANDS, flag-spec.cjs FLAG_SPEC.review, PROBES (parity test)"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/cli.cjs
    - plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
key-decisions:
  - "A registered-but-unbuilt subcommand exits 2 with status not_implemented, never 0, so a workflow step cannot read success from a stub."
  - "--out is refused when it resolves equal to or inside <cwd>/.aoforge, compared case-insensitively (the default macOS volume is), and review state never goes under .aoforge/."
  - "SUBCOMMANDS is the single source of the flag table; a parity test fails when FLAG_SPEC.review drifts from it, so the dispatcher guard and the parser cannot disagree."
  - "review is mutates: true in help.cjs (report will post to GitHub, --out writes files), so the unknown-flag guard runs before any subcommand; legacyLayoutGuard needs no exemption because it only fires for a legacy-only project."
requirements-completed: [FND-01]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 32min
completed: 2026-12-22
tokens_input: 7453122
tokens_output: 47623
tokens_cache_read: 7290205
tokens_cache_write: 162793
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 01: `aof-tools review` skeleton Summary

**`aof-tools review plan|run|judge|report` now dispatches through a pure, tested argument parser: flags validated, unknown flags refused by the dispatcher guard, every subcommand reporting `not_implemented` with exit 2 and writing nothing.**

## Performance

- Duration: 32 min (most of it waiting on the full suite, which ran while sibling waves loaded the machine)
- Tasks: 2 of 2
- Commits: 4 (RED, GREEN per task) plus the final docs commit
- Files: 2 created, 4 modified

## Progress
- [x] Task 1: review router and argument parser (lib/review/cli.cjs) — bbd8e403
- [x] Task 2: register the family (dispatcher, help, FLAG_SPEC, PROBES) with spawned CLI tests — 91a01670

## Accomplishments

- `lib/review/cli.cjs`: `SUBCOMMANDS` (frozen table), `parseReviewArgs(sub, argv, { cwd })` (pure; `--flag value` and `--flag=value`; rejects positionals, unknown flags, duplicates, `--local=x`), `cmdReviewRoute(cwd, args, raw)`, `NOT_IMPLEMENTED_EXIT = 2`. Requires only `path`, `../helpers.cjs` (`output`, `error`) and `../compat.cjs` (`planningRoot`), and a test holds that.
- Dispatcher `case 'review'` with a lazy require, `COMMANDS.review` in help (`mutates: true`), `FLAG_SPEC.review`, four PROBES labels. `aof-tools --help` lists `review *`; `review --help` and `review plan --help` print the usage and exit 0 from the dispatcher's own help path.
- 37 tests in `cli.test.cjs`: 25 in-process (parser, exports, require allowlist) and 12 spawned against the real binary with a temp HOME and temp project dirs, including a byte-level tree snapshot proving nothing is written, with and without `.aoforge/`.

### Exit-code contract (for 84-09's docs)

| Exit | Meaning |
|---|---|
| 0 | done (no review subcommand returns it yet) |
| 1 | usage error: no or unknown subcommand, unknown flag, bad value, `run` without exactly one of `--job` / `--local`, `--out` inside `.aoforge/` |
| 2 | registered but not implemented: JSON `{ command, status: "not_implemented", options, message }`; with `--raw` one line `review <sub>: not implemented yet (exit 2); nothing was read or written` |

### Exact FLAG_SPEC entry (flag-spec.cjs)

```js
review: {
  subcommands: {
    plan: { values: ['--pr', '--out'] },
    run: { values: ['--job', '--out'], bools: ['--local'] },
    judge: { values: ['--out'] },
    report: { values: ['--out'] },
  },
},
```

No `default` key, so `review --x` is refused where the subcommand would go. Value rules: `--pr` matches `^[1-9][0-9]{0,9}$`; `--job` matches `^[a-z0-9][a-z0-9._-]{0,63}$`; `--out` resolves against `--cwd`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: review router and argument parser | `node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs` | 0 (25 pass) | PASS |
| 2: register the family | `node --test lib/review/cli.test.cjs lib/help.test.cjs lib/dispatch-completeness.test.cjs lib/flag-spec.repo.test.cjs lib/flag-guard-cli.test.cjs lib/help-delegation.test.cjs lib/stack-neutrality.repo.test.cjs` | 0 (115 pass) | PASS |

Manual check from the checkout: `node plugins/aoforge/aoforge/bin/aof-tools.cjs review plan --pr 1` prints the JSON and exits 2; `review plan --zz` exits 1 with `unknown flag --zz for \`review plan\`; nothing was written (accepted: --out, --pr)`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 61e5a29d | test: failing tests for the review argument parser |
| 1 GREEN | bbd8e403 | feat: review router and argument parser |
| 2 RED | 74d3607b | test: failing spawned tests for aof-tools review |
| 2 GREEN | 91a01670 | feat: register aof-tools review (help, flag-spec, probes, dispatch) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped, per task) | `node --test` on the files above | 0 | PASS |
| test (full) | `node --test` over every `*.test.cjs` / `*.test.js` the `npm test` glob names, except `watcher-shell.test.cjs` (see Issues) | 1 | PASS for this TRD: 14935 tests, 14859 pass, 15 fail, 61 skipped; none of the 15 touches review, help, FLAG_SPEC or the dispatcher (see Issues) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (parser) | `node --test lib/review/cli.test.cjs` | non-zero (`Cannot find module './cli.cjs'`) | FAIL (correct) |
| GREEN (parser) | `node --test lib/review/cli.test.cjs` | 0, 25 pass | PASS (correct) |
| RED (spawned) | same, after adding cases 1-10 and the parity test | non-zero, 11 failed with `Error: Unknown command: review` | FAIL (correct) |
| GREEN (spawned) | same | 0, 37 pass | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (dispatch and exit 2, no or unknown subcommand exits 1, unknown flag refused and probed, `run` / `--pr` / `--out` rules, help and the four registration guards green, `review plan` in a directory with no `.aoforge/`)
- Gate failures: none caused by this TRD

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/cli.cjs`, `plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs`
- Modified: `plugins/aoforge/aoforge/bin/aof-tools.cjs` (lazy require, `case 'review'`, a header usage block), `plugins/aoforge/aoforge/bin/lib/help.cjs`, `plugins/aoforge/aoforge/bin/lib/flag-spec.cjs`, `plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs`

Each review addition sits in its own contiguous block (after the `stack` arm, entry and PROBES lines), so a later merge with objective 83's edits to the same four files is mechanical.

## Decisions Made

See `key-decisions`. In short: exit 2 for not-implemented, `--out` never under `.aoforge/`, one flag table with a parity test, `mutates: true` with no legacy-layout exemption.

## Deviations from Plan

None - TRD executed exactly as written. Small additions inside the TRD's scope: a usage block for `review` in the `aof-tools.cjs` header comment (the file lists every command family there), and tests beyond the 15 listed cases (require allowlist, inherited property names such as `constructor` and `__proto__` are not subcommands, duplicate flags, `--local=x`, a differently-cased `.AOForge`, a `.aoforge-review` sibling accepted, and a HOME-and-tree-unchanged check across all four subcommands).

## Issues Encountered

The full run's 15 failures are all outside review and none was caused by this change:

- 13 tests in `aoforge-watch.test.cjs` and `handoff-e2e.test.cjs` (daemon start, PID file, handoff pipeline): the fresh worktree has no `node_modules`, so `node-pty` is missing and the daemon exits before writing its PID file (daemon log: `Cannot find module 'node-pty'`). With the main checkout's `node_modules` linked in temporarily, both files pass 48 of 48; the link was removed afterwards. `watcher-shell.test.cjs` W-3 (fish) was left out of the second full run because it waits out a 600 s timeout; it fails the same way in the main checkout at the wave base, independent of `node-pty`.
- `stack-drafter-fleet.test.cjs` "trades: draft has no unaccepted conflict with the committed STACK.md" (and its parent suite): fails identically in the main checkout at the wave base (committed `npx vitest --run` vs draft `npm test`).
- `roadmap-reconcile.test.cjs` E2E1 (zero drift against this repo's ROADMAP): the checkpoint SUMMARY exists while ROADMAP still shows 84-01 unticked. It is the same drift the roadmap update step clears; see Next Objective Readiness.

## User Setup Required

None.

## Next Objective Readiness

- 84-07 has a real file under `lib/review/` to scan; it requires only `path`, `../helpers.cjs` and `../compat.cjs`.
- 84-09 adds `review` to `dispatch-completeness.test.cjs` FLOOR in the same change that documents it in CLAUDE.md (not done here, by design). The exit-code contract and FLAG_SPEC entry above are the text for those docs.
- Later objectives replace the `not_implemented` branch of `cmdReviewRoute` per subcommand and extend `SUBCOMMANDS` and `FLAG_SPEC.review` together; the parity test enforces that.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/review/cli.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
- FOUND: 61e5a29d, bbd8e403, 74d3607b, 91a01670
