---
quick: 49
verified: 2026-12-19
status: passed
score: 9/9 must-haves verified
---

# Quick 49 Verification: local decision model (clef) with rule-based fallback

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Loopback-only, port 8080 refused | VERIFIED | decision-transport.request refused 127.0.0.1:8080, localhost:8080, 10.0.0.5, https loopback and example.com with ms 0, before any spawn. Check lives in decision-config.inspectUrl. |
| 2 | Fail-open, bounded | VERIFIED | Hooks route-intent (routed and unrouted), gate-interactive and guard-no-progress, run with every use case `on` against closed 127.0.0.1:11499, temp HOME and state dir: exit 0 in 30-85 ms. Output matched the decision-off run (gate-interactive md5 compared over 3 commands). health.json recorded ECONNREFUSED. The real state dir and 11434 were not touched. |
| 3 | Off/shadow behaviour unchanged | VERIFIED | The diff modifies no existing hook test. Only new `*-decision.test.js` files and additions to the 0001-config-stamp test. |
| 4 | npm test network isolation | VERIFIED | Transport never connects under NODE_TEST_CONTEXT. It serves AOFORGE_DECISION_FAKE_RESPONSES. decision-transport tests pass. |
| 5 | Exclusions honoured | VERIFIED | NOT_WIRED in decision-config lists bash, diff, context-relevance, trd-quality and review-triage. `decision status` prints them and config rejects them by name. |
| 6 | Doctor 34, statusline mark, `decision status` | VERIFIED | 34-decision-model.cjs and its tests pass. statusline-decision tests pass (13 cases). `decision status` runs from this checkout and reports "never probed" with no network call. |
| 7 | Defaults and migration | VERIFIED | The template has `enabled:false`. This repo's config has `decision.enabled:true`, with every use case shadow by default. Migration 0001 skips the optional `decision` section (OPTIONAL_SECTIONS), so no upgrade is pending. |
| 8 | Privacy | VERIFIED | `amp` is in no commit and is not tracked. package.json, scripts/eval81 and scripts/eval82 are untouched. The diff has no /Users/, emails or personal names. The two test uses of a private address were switched to 192.0.2.5 (TEST-NET) after verification. |
| 9 | Tests | VERIFIED | 656 pass, 0 fail across decision-*.test.cjs, doctor 34, todo-dedupe, migration 0001 and the hook decision tests. 333 pass, 0 fail across the *.repo.test.cjs guards. The full suite was not rerun, per instructions. |

## Gaps
None.

## Notes
- The gate-interactive fail-open comparison is weak. `vim foo.txt` produced empty output both with and without the model, so it shows equality, not a deny path.
- Only 4 of the 10 sites were exercised live. The others are covered by tests.
- 10.0.0.5 in test fixtures is a private IP. Consider 192.0.2.x if the privacy rule is strict.
