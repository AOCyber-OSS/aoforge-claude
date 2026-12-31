---
quick: 62
title: The work ledger's SessionStart status shows on screen
subsystem: work-ledger
tags: [hooks, work-ledger, session-start]
provides: ["SessionStart systemMessage with the ledger repo, session, counts and at most 5 entries"]
key-files:
  created: []
  modified:
    - plugins/aoforge/hooks/work-ledger-hook.js
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
    - plugins/aoforge/hooks/work-ledger-hook.names.test.js
    - docs/HOOKS-REFERENCE.md
    - docs/USER-GUIDE.md
    - scripts/gen-docs-data.cjs
    - site/data/aoforge.json
    - CHANGELOG.md
key-decisions:
  - "The screen copy is built from the same list --mine snapshot: no second ledger call"
  - "The ledger repo is AOFORGE_LEDGER_REPO, else core's production default AOCyberAI/aoforge-ledger (83-CONTEXT decision 13); the client still never sets it"
  - "A wait on you is a wait this session holds whose party is a person equal to its own person (core's owner ref, else AOFORGE_HUMAN or human.json); every other wait is on others"
  - "Waits on you are listed first; an unreadable ledger shows one unavailable line; no data label on screen"
verification:
  tdd_evidence: true
  test_pairing: true
completed: 2026-12-30
---

# Quick 62: The work ledger's SessionStart status shows on screen

**`work-ledger-hook.js` now sends the person a SessionStart `systemMessage`, `work ledger (<ledger repo>, session
<name>): 2 claims, 1 wait on you` with at most 5 entries and `+N more`, beside the unchanged `additionalContext`.**

## Accomplishments

- `renderSnapshotStatus(snapshot, {repo, human, max})` in `work-ledger-render.cjs`: the status line (claims = items
  that are not waits plus resource claims; waits on you; waits on others; each count only when non-zero), `no claims`,
  or `unavailable: <reason>`; then waits on you, claims, other waits, at most 5, then `+N more`.
- `ledgerRepo(env)` and `DEFAULT_LEDGER_REPO` in `work-ledger-client.cjs`.
- The hook's `emit` adds `systemMessage` for SessionStart. `additionalContext` is byte for byte as before, the
  name-ask line included; the name-ask line and the data label never reach the screen. Unconfigured, `AOFORGE_WORK_LEDGER=off`
  and `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1` stay silent.

Sample:

```
work ledger (AOCyberAI/aoforge-ledger-test, session source-00): 2 claims, 1 wait on you
  LG-31 [wait open] AOCyberAI/aodex — prod go → mark, for LG-12 (prod LG-12) (source-00)
  LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (source-00)
  staging:eden-biz (source-00) lease until 2026-12-10T18:30:00Z
```

## Task Commits

| Phase | Commit | Message |
|---|---|---|
| RED | cf7ed6dd | test(quick-62): failing tests for the work ledger's SessionStart status on screen |
| GREEN | eeb49d0c | feat(quick-62): the work ledger's SessionStart status shows on screen |
| Docs | 3b4b4083 | docs(quick-62): describe the work ledger's on-screen SessionStart status |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `heavy --light node --test work-ledger-hook.lifecycle.test.js work-ledger-hook.names.test.js` | 1 (21 of 35 fail: no `systemMessage`) | FAIL (correct) |
| GREEN | same | 0 (35 of 35 pass) | PASS (correct) |

Row 23 (silence when unconfigured or switched off) is a guard: it passes before and after.

## Task Evidence

| Check | Command | Exit Code | Status |
|---|---|---|---|
| Hook SessionStart and naming rows | `heavy --light node --test work-ledger-hook.lifecycle.test.js work-ledger-hook.names.test.js` | 0 (35/35) | PASS |
| Neighbours | `heavy --light node --test work-ledger-inert.test.js work-ledger-hook.test.js work-ledger-client*.test.cjs work-ledger-render*.test.cjs hook-coexistence.test.js` | 0 (480/480) | PASS |
| Repo guards | `heavy --light node --test doc-refs.repo.test.cjs rename-guard.repo.test.cjs runtime-path-reads.repo.test.cjs planning-writes.audit.test.js` | 0 (147/147) | PASS |
| Full suite | not run locally (scoped tests only, by instruction); CI on the draft PR runs it | — | see PR |

## Test list (done)

- [x] 17 status line with claims, a wait on you and the entries; additionalContext unchanged
- [x] 18 AOFORGE_LEDGER_REPO names the test ledger
- [x] 19 at most 5 entries then `+7 more`; additionalContext still 8 lines
- [x] 20 `no claims`; `unavailable: offline`
- [x] 21 waits on you first, waits on others last; AOFORGE_HUMAN fallback when core's owner ref has no human
- [x] 22 wrong-session isolation: a5's screen never shows b7's entries and the reverse; each list ran as itself
- [x] 23 unconfigured, off and skip: nothing on screen, nothing called
- [x] RF7 a hostile title is one cleaned line on screen too
- [x] names row 2: the screen carries no naming request

## Deviations from Plan

None. One process note: the playbook's one-test-at-a-time cycle was run as one RED commit of the whole test list and
one GREEN commit; the implementation is one renderer function and one emit change.

## Issues Encountered

- If core ever reads its ledger from somewhere other than `AOFORGE_LEDGER_REPO` (a config from `aoforge-ledger
  setup`), the line would name the default instead. 83-CONTEXT decision 13 says the variable and the default are the
  only sources today.

## User Setup Required

None.

## Self-Check: PASSED
