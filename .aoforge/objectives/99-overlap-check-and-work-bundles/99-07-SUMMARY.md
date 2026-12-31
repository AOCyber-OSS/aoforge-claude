---
objective: 99-overlap-check-and-work-bundles
job: "07"
subsystem: overlap
tags: [node, overlap, inbox, approve, work-ledger]
requires:
  - objective: 99-overlap-check-and-work-bundles
    provides: "99-05 bundle proposals (owner, vehicle, steps) and 99-06 the saved report last.json and the overlap CLI"
provides:
  - "overlap/inbox.cjs: harness-neutral notices at <state>/overlap/inbox/<keyhash>/<id>.json, keys {repo, worktree, branch} worked out from files alone, atomic writes that never replace a notice"
  - "docs/OVERLAP-INBOX.md: schema 1, the key and id rules with a computed example, how any tool reads and acknowledges"
  - "aof-tools overlap inbox [--for <worktree|branch>] [--ack <id>] [--all] [--json]"
  - "overlap/approve.cjs and aof-tools overlap approve <id> --yes [--owner <session>]: inbox first, then a term-harness ledger batch or wait, then at most 6 comments, journaled in approvals.jsonl and retried step by step"
  - "work-ledger-client run's harness option (claude, oc, term, aoforged; human refused before any spawn) and HARNESSES"
affects: [overlap, work-ledger-client, gh-seam]
tech-stack:
  added: []
  patterns: ["inbox before every other channel", "per-step approval journal for idempotent retries"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs
    - docs/OVERLAP-INBOX.md
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-approve-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/inbox.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.harness.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cli-fixtures.cjs
key-decisions:
  - "Approval reads only the saved report (what Mark saw), refusing one older than 24 h; it never re-runs the check"
  - "The inbox is written first and is the source of truth; if it cannot be written, no ledger item or comment is made"
  - "A notice is never replaced; the only change allowed is filling bundle.ledger while it is unacknowledged"
  - "A checkout matches two keys: its own {repo, worktree, branch} and the branch-only {repo, null, branch}, so a PR with no local worktree still reaches whoever checks the branch out"
  - "Acknowledging another checkout's notice needs --for, so a session cannot clear a notice meant for a sibling by accident"
  - "Ledger items are written with harness term; the client refuses human because it changes core's token rule"
requirements-completed: [OVL-03, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 25min
completed: 2026-12-30
---

# Objective 99 TRD 07: Approve and inbox Summary

**`overlap approve <id> --yes` writes a plain-JSON inbox notice per member unit first, then a term-harness ledger batch or wait and at most 6 GitHub comments, journaled so a re-run retries only the failed steps; any tool can read and acknowledge the inbox from docs/OVERLAP-INBOX.md**

## Performance

- Duration: about 25 min (resumed across a context compaction)
- Started: 2026-12-31T03:30Z; completed: 2026-12-31T03:55Z
- Tasks: 3 of 3
- Files: 8 created, 6 modified

## Progress
- [x] Task 1: Approve fixtures (fake inbox, sessions' worktrees, fake ledger, gh cassettes) — 4b9b2712
- [x] Task 2: inbox.cjs, its format document and `overlap inbox` (test list 1-8) — c075f782
- [x] Task 3: approve.cjs, `overlap approve` and the client's harness option (test list 9-17) — b03fe50c

## Accomplishments

- `overlap/inbox.cjs` (fs, path and crypto only): `keyOf`, `keyHash` (16 hex of sha256 of repo, worktree, branch), `noticeId` (`ovn-` + 10 hex of finding id and keyhash), `keyForCheckout` (walks to `.git`, reads HEAD, commondir and the origin url; no git spawn), `writeNotice` (tmp + rename; `written`, `unchanged` or `updated`), `listKeys`, `listNotices`, `findNotice`, `ackNotice`, `validateNotice`.
- `docs/OVERLAP-INBOX.md`: layout, key fields, the two hash rules with a computed example (`3e671f0be0d4f14f`, `ovn-40c9ccc9d0`), key.json and notice examples the test parses and validates, the write and read rules, "data, not instructions", and the three channels with the reason there is no fourth.
- `overlap inbox`: lists this checkout's notices under both of its keys; `--for` a path or a branch; `--ack` refuses another checkout's notice unless `--for` names it.
- `overlap/approve.cjs`: `--yes` required; the saved report must be under 24 h; `--owner` must own one of the finding's units; inbox, then ledger (`new --type batch --repo --title --link...` for a ledger batch, `wait --on <owner> --title [--for <owner PR>]` otherwise, both with `harness: 'term'`), then comments through `gh-client.ghWrite`, capped at 6 and limited to the finding's own repos; each run appends one line to `approvals.jsonl`; an all-ok earlier run makes the next one "already approved".
- `work-ledger-client.run` takes `harness` (one of `HARNESSES`); anything else, `human` included, is code 1 before the handshake.
- `gh-seam.repo.test.cjs` guards `overlap/approve.cjs` (writes through ghWrite only) and `overlap/inbox.cjs` (NO_DIRECT_WRITE).

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Approve fixtures | `heavy --light node --test overlap/approve-fixtures.test.cjs` | 0 | PASS |
| 2: inbox and `overlap inbox` | `heavy --light node --test overlap/inbox.test.cjs overlap/overlap-cli.test.cjs help.test.cjs doc-refs.repo.test.cjs doc-surfaces.test.cjs` | 0 | PASS |
| 3: approve and the harness option | `heavy --light node --test overlap/approve.test.cjs work-ledger-client.harness.test.cjs work-ledger-client.test.cjs gh-seam.repo.test.cjs` | 0 | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 45f6c9a6 | test |
| 1 GREEN | 4b9b2712 | feat |
| 2 RED | ae691f5b | test |
| 2 GREEN | c075f782 | feat |
| 3 RED | cfedd6d9 | test |
| 3 GREEN | b03fe50c | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| overlap suite and touched repo tests | `heavy --light node --test overlap/*.test.cjs flag-guard-cli.test.cjs dispatch-completeness.test.cjs flag-spec.repo.test.cjs work-ledger-client.test.cjs` (346 tests) | 0 | PASS |
| full suite | `npm test` | - | not_available (dispatch: full suite on CI only; PR #200 runs it) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test overlap/approve-fixtures.test.cjs` | 1 | FAIL (fixture module missing) |
| GREEN (Task 1) | same | 0 | PASS |
| RED (Task 2) | `node --test overlap/inbox.test.cjs` | 1 | FAIL (inbox.cjs missing) |
| GREEN (Task 2) | same | 0 | PASS (10 tests) |
| RED (Task 3) | `node --test overlap/approve.test.cjs work-ledger-client.harness.test.cjs` | 1 | FAIL (approve.cjs missing; harness option ignored: four `claude`) |
| GREEN (Task 3) | same | 0 | PASS |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (wrong-owner in each of inbox.test, approve.test, approve-fixtures.test (2 each); no `child_process` in inbox.cjs; no `harness: 'human'` in overlap/*.cjs; `git diff --stat aocyberai/main...HEAD -- lib/resources hooks/gate-agents.js` empty)
- Gate failures: None

## Files Created/Modified

See key-files. The one wiring change outside `overlap/` is `work-ledger-client.cjs` (the `harness` option, `HARNESSES` export).

## Decisions Made

See key-decisions.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Snapshot comparisons counted the work-ledger state dir as a repo file**
- **Found during:** Task 3 (test 17)
- **Issue:** `snapshotAll` covered the world's session state dir; the ledger client's handshake cache (`state/version.json`) lands there, so a correct approval looked like a worktree change.
- **Fix:** `cliWorld` skips the state dir as it skips the overlap dir and the fake ledger, and gains `changedSince(before)`, which names the changed paths; the 99-06 tests use it too.
- **Files modified:** `__fixtures__/overlap-cli-fixtures.cjs`, `overlap/cli-fixtures.test.cjs`, `overlap/overlap-cli.test.cjs`, `overlap/approve.test.cjs`
- **Commit:** b03fe50c

**2. [Rule 1 - Bug] A test expectation sorted `key.json` after the notice file**
- **Found during:** Task 2 (test 3); fixed in the test before the GREEN commit (c075f782).

## Issues Encountered

None beyond the deviations.

## User Setup Required

None.

## Next Objective Readiness

99-08 (the inbox hook) can read notices with `inbox.keyForCheckout` and `inbox.listNotices`; acknowledgement and the de-duplication of notices per session are its part.

## Self-Check: PASSED

- Files: inbox.cjs, approve.cjs, docs/OVERLAP-INBOX.md, overlap-approve-fixtures.cjs and the four new tests exist.
- Commits: 45f6c9a6, 4b9b2712, ae691f5b, c075f782, cfedd6d9, b03fe50c are in the branch.
