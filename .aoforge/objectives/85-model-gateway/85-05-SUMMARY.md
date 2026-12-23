---
objective: 85-model-gateway
job: "05"
subsystem: review-gateway
tags: [usage-ledger, model-gateway, telemetry, markdown-report]
requires: []
provides:
  - "createLedger: a clock-injected ledger of per-role calls, outcomes, wall time and tokens, and per-host health, model swaps, models used and lock wait"
  - "formatReport: the Markdown table a check-run summary embeds (wall time in seconds, token counts, n/a where a server reported none)"
affects: [85-06, 85-08, 85-09, 86, 87]
tech-stack:
  added: []
  patterns: ["clock-injected pure module", "null (never 0) for an unreported count", "Map-backed accumulators turned into plain objects by Object.fromEntries"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs
  modified:
    - .aoforge/ROADMAP.md
key-decisions:
  - "A call reports usage only when prompt_tokens and completion_tokens are both non-negative integers; total_tokens falls back to prompt + completion. Anything else is not reported, so the role reads partial or none, never 0"
  - "finish accepts only status ok or error and throws a TypeError for anything else (pass included), so no status in a report can be pass"
  - "Host health defaults to up; a skip never creates a host entry, and a later ok call never undoes a hostStatus down"
  - "calls counts finished calls only; a call started and never finished is not in the report"
  - "formatReport escapes locally (backslash, pipe, newline) with the lib/text-escape mdCell rule, because text-escape is outside the review boundary allowlist"
requirements-completed: [GW-06]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 23min
completed: 2026-12-22
tokens_input: 5600918
tokens_output: 59392
tokens_cache_read: 5466185
tokens_cache_write: 134635
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 05: The usage ledger Summary

**A clock-injected usage ledger with per-role wall time and tokens (null, never 0, when a server omits usage), per-host swaps and lock wait, and a Markdown `formatReport` for the check-run summary.**

## Performance

- Duration: 23 min (about 19 of them the full suite, run under heavy load from sibling executors)
- Started: 2026-12-23T03:45Z, completed: 2026-12-23T04:08Z (UTC)
- Tasks: 2 of 2, 5 commits (fixtures, then RED and GREEN for each task)
- Files: 3 created (367 + 604 + 68 lines), `.aoforge/ROADMAP.md` ticked by `roadmap update-job-progress`

## Progress
- [x] Task 1: Fixtures and the ledger accounting — 06052a50
- [x] Task 2: formatReport (the Markdown the check run embeds) — ab6d85d0

## Accomplishments

- `createLedger({ now })` records `start` / `finish` / `skip` / `lockWait` / `hostStatus` and reads back `lastModel(host)` and `report()`. Wall time comes from the injected clock; `Date.now` appears in code only as the default of that parameter.
- Tokens: sums cover only the calls that reported usage. `tokens_reported` is `'all'`, `'partial'` or `'none'`, and the token fields are `null` when none reported. Totals follow the same rule.
- Swaps are counted when a call starts (a model other than the host's last one; the first call on a host counts), per host. Lock wait is per host and never folded into a role's wall time.
- A skipped role with no calls still appears, with its deduplicated reasons. No status in any report is `pass`.
- `formatReport(report)` renders the TRD's table (header, one row per role in `triage, reviewer, refuter, ui-loop, grounding, escalation` order, other roles after them alphabetically), then one line per host (sorted), then one line per skipped role with its reasons. `|` is escaped, newlines become spaces, a reason over 300 characters is cut with `...`. An empty report is `No model calls were made.`

Example (the `prSequence` fixture):

```
| Role | Calls | OK | Skipped | Errors | Wall time | Prompt tokens | Completion tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| triage | 1 | 1 | 0 | 0 | 1.0 s | 300 | 50 |
| reviewer | 4 | 4 | 0 | 0 | 16.0 s | 4600 | 860 |
| refuter | 2 | 2 | 0 | 0 | 4.0 s | 500 (partial) | 100 (partial) |
| grounding | 0 | 0 | 1 | 0 | 0.0 s | n/a | n/a |

- review: up, 2 model swaps, lock wait 0.0 s
- ui: up, 1 model swap, lock wait 0.0 s

- grounding skipped: host ui (AOFORGE_LLM_UI_URL): unreachable (ECONNREFUSED)
```

## Ledger API (for 85-06 and 85-08)

```
createLedger({ now = Date.now }) -> {
  start(role, host, model) -> token            // opaque frozen object; swap when model !== lastModel(host)
  finish(token, { status: 'ok'|'error', kind, usage, retry, repaired }) -> { wall_ms }
  skip(role, host, reason)                     // host may be null
  lockWait(host, ms)
  hostStatus(host, { status: 'up'|'down', reason })
  lastModel(host) -> string | null
  report() -> a fresh plain object
}
formatReport(report) -> string
```

Misuse is a `TypeError`: an unknown or already-finished token, a status other than `ok` / `error`, an empty role, host, model or reason, a negative or non-numeric lock wait, a `now` that is not a function. A `kind` missing on an error reads `unknown`.

## Report keys (for 85-06, 85-08 and objective 86's check-run summary)

```
roles:  { <role>:  { calls, ok, errors, skipped, retries, repaired, wall_ms,
                     prompt_tokens, completion_tokens, total_tokens,        // null when tokens_reported is 'none'
                     tokens_reported,                                       // 'all' | 'partial' | 'none'
                     skip_reasons,                                          // string[], deduplicated, first-seen order
                     error_kinds } }                                        // { <kind>: count }
hosts:  { <host>:  { health, reason, models_used, swaps, lock_wait_ms, calls } }   // health 'up' | 'down'
totals: { calls, wall_ms, prompt_tokens, completion_tokens, total_tokens }          // tokens null when no role reported
```

Notes for the consumers: `totals` has no `tokens_reported` key, so a total over a partial role is a sum of the reported calls only (derive "partial" from `roles`, as `formatReport` does). A down host's line in `formatReport` shows its health and reason only, not its swaps or lock wait; those stay in `hosts`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures and the ledger accounting | `node --test plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs` | 0 (39 ledger tests + 63 boundary) | PASS |
| 2: formatReport | `node --test plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs` | 0 (53 tests) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 | ec055998 | test: ledger fixtures |
| 1 | 1a24d34e | test (RED): failing tests for the usage ledger |
| 1 | 06052a50 | feat (GREEN): usage ledger with per-role wall time and tokens |
| 2 | a0a73a49 | test (RED): failing tests for the usage report text |
| 2 | ab6d85d0 | feat (GREEN): usage report table |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test .../review/gateway-ledger.test.cjs .../review/boundary.repo.test.cjs` | 0 (53 + 63 tests) | PASS |
| test (full) | `npm test` | 1 (15293 tests, 15175 pass, 17 fail, 101 skipped) | 17 failures, none in files this TRD touched; see Post-TRD Verification |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (task 1) | `node --test .../review/gateway-ledger.test.cjs` | 1 (`Cannot find module './gateway-ledger.cjs'`) | FAIL (correct) |
| GREEN (task 1) | `node --test .../review/gateway-ledger.test.cjs .../review/boundary.repo.test.cjs` | 0 (102 tests) | PASS (correct) |
| RED (task 2) | `node --test .../review/gateway-ledger.test.cjs` | 1 (13 of 14 new tests fail, `formatReport is not a function`; 40 earlier tests pass) | FAIL (correct) |
| GREEN (task 2) | `node --test .../review/gateway-ledger.test.cjs` | 0 (53 tests) | PASS (correct) |

One RED test passed for the wrong reason: "a report that is not an object is a TypeError", because calling the missing `formatReport` also throws a TypeError. It exercises the real check from GREEN on.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 truths (per-role and per-host fields; unreported tokens `n/a` or partial, never 0; skip reasons carried and no `pass`; Markdown table with seconds and token counts; no URL or key in the output)
- `rg -n "Date\.now" gateway-ledger.cjs`: the default parameter and the header comment only
- Full `npm test` failures (17), none in `lib/review/` or this TRD's files:
  - E2E1 (`roadmap-reconcile.test.cjs`, 1): ROADMAP box for 85-05 unticked while its SUMMARY existed. Fixed by `roadmap update-job-progress 85`; the file then passed 82 of 82. This one was this TRD's.
  - `aoforge-watch` foreground/multi-project daemon tests, handoff pipeline end to end, watcher-shell (LK-1, LK-2, W-3 with fish), 13 in total: the daemon never wrote its PID file, `node-pty` is unavailable in this worktree (the suite reports "node-pty unavailable"), and the machine was heavily loaded by sibling executors' own full suites. Environmental.
  - `pre-bash equivalence` corpus, 1: the dispatcher process was killed with SIGKILL after 48 s under that load. Environmental.
  - `stack-drafter-fleet` "trades", 1: compares a draft against another repository's committed STACK.md on this machine. Unrelated to this TRD.

## Files Created/Modified

- Created: `plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs`, `plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs`, `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs`
- Modified: `.aoforge/ROADMAP.md` (85-05 ticked), plus the state files `trd finalize` records

## Decisions Made

See `key-decisions`. Two additions beyond the TRD's wording: `finish` returns `{ wall_ms }` (so the gateway can report one call's duration without a second clock read), and tokens are opaque frozen objects rather than integers, so a token from another ledger instance is unknown rather than silently matching.

## Deviations from Plan

None - TRD executed exactly as written. Additions beyond the numbered test list (all inside the TRD's `error_recovery` and `anti_patterns` text): tests for invalid usage fields, an invalid `total_tokens`, error-call tokens, report freshness, host health, lock wait validation, misuse of `start` / `skip`, role ordering, singular "swap", pipe and newline escaping, the 300-character cut, and the empty-report and non-object cases.

## Issues Encountered

- `lib/text-escape.cjs` (`mdCell`) is the repo's table-cell escape, but it is not on the review boundary allowlist, so `gateway-ledger.cjs` carries its own copy of the rule. If the allowlist later gains it, the local copy can go.
- The full suite took about 19 minutes because several sibling executors ran theirs at the same time.

## Discovered commands

None. The stack profile is `general`; `npm test` and `node --test {files}` were read from `package.json` and the stack slice.

## User Setup Required

None.

## Next Objective Readiness

85-06 (gateway core) can call `start` / `finish` / `skip` / `lockWait` / `hostStatus` and read `lastModel`; 85-08 (batched runs) can read `hosts[<host>].swaps`; objective 86 can embed `formatReport(report)` in its check-run summary. The report keys above are fixed.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/review/gateway-ledger.test.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/ledger-fixtures.cjs
- FOUND commits: ec055998, 1a24d34e, 06052a50, a0a73a49, ab6d85d0
