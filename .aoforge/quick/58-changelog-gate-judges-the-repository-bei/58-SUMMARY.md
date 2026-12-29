---
objective: quick-58
job: "58"
subsystem: hooks
tags: [changelog-gate, release, bash-parsing]
requires:
  - objective: "44"
    provides: "gate-commits.js invocation parsing (gitInvocations, invocationDir, inline prefix)"
provides: ["The tag gate judges the repository a command tags, honours an inline bypass, judges every tag invocation and leaves pre-release tags alone"]
affects: [changelog-on-tag, gate-commits]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
    - plugins/aoforge/hooks/changelog-on-tag.js
    - plugins/aoforge/hooks/gate-commits.js
    - plugins/aoforge/hooks/changelog-on-tag.test.js
    - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
    - docs/HOOKS-REFERENCE.md
    - docs/USER-GUIDE.md
    - CHANGELOG.md
key-decisions: ["The tagged repository is read from the command: session directory, literal cd operands, then -C; anything unresolvable falls back to the session directory", "A cd in a pipeline, background job, closed subshell or after || is not applied, so it cannot move the judgement away from the real repository"]
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 46min
completed: 2026-12-29
---

# Quick 58: Changelog gate judges the repository being tagged Summary

**The tag gate now reads the CHANGELOG of the repository the command tags (`cd` and `git -C` included), accepts the inline `AOFORGE_SKIP_CHANGELOG_GATE=1` prefix it recommends, judges every tag invocation and skips pre-release tags.**

## Performance

- Duration: about 46 minutes, much of it test runs on a machine with a load average of 16 to 25
- Started: 2026-12-29T18:48:20Z
- Completed: 2026-12-29T19:34:00Z
- Tasks: 2/2
- Files modified: 7

## Progress

- [x] Task 1: Judge the tagged repository, honour the inline bypass — 87d8ee43, 028b4fe8, 9e2d7aff (tests), ce9244fa, 80b777e1 (fixes)
- [x] Task 2: Docs — 638fee5f

## Accomplishments

- The repository comes from the command: the session directory, each literal `cd` before the tag, then `-C` operands or `--git-dir=<repo>/.git`. A commit-ish is read from that repository.
- `git -C <repo> tag` is now judged, as are `git --no-pager tag`, `git -c k=v tag` and a backslash continuation.
- Every tag invocation in a command is judged, not only the first.
- The inline prefix on the tag's own simple command (optionally after `env`) skips that invocation only.
- `vX.Y.Z-<suffix>` passes, for plain, `aoforge--` and pack tags.
- The deny message names the repository judged, its `changelog update` command carries `--cwd <repo>` (quoted when the path needs it), and the escape hint shows the inline form.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `node --test` on changelog-on-tag, gate-commits, gate-commits-merge-sequence, pre-bash, pre-bash-equivalence, hook-coexistence, transcript-names.legacy and the four docs files below, on 80b777e1 | 0 (617/617) | PASS |
| 2 | `node --test` on hook-inventory, doc-refs, context-budget, rename-guard | 0 (53/53) | PASS |
| 2 | `npm test`, on 638fee5f | 1 (16,428 tests: 16,376 pass, 2 fail, 50 skipped) | 2 known failures, see Issues |
| 2 | source-scanning guards (planning-writes.audit, regex-escape, stack-neutrality, compat-entry, reconcile-guard, file-identities, old-layout), on 80b777e1's tree | 0 (179/179) | PASS |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | `node --test plugins/aoforge/hooks/changelog-on-tag.test.js` | 1 (39 pass, 22 fail) | FAIL (correct) |
| RED (two edge cases) | same file | 1 (61 pass, 2 fail) | FAIL (correct) |
| RED (substituted `-m` value) | same file, `--test-name-pattern "command substitution"` | 1 (0 pass, 1 fail) | FAIL (correct) |
| GREEN | targeted files above | 0 (617/617) | PASS (correct) |

Each cause had a test that failed before the fix:

- Cause 1 (repository from `process.cwd()`): "cd into a repository without a CHANGELOG" was denied, and "cd into a gated repository" passed.
- Cause 2 (`git -C` not matched): "a gated repository named by -C is denied" passed.
- Cause 3 (inline prefix ignored): "the assignment prefix on the tag command itself skips it" was denied.
- Cause 4 (`-rc.1` read as a release): "vX.Y.Z-<suffix> passes" was denied.

## Files Created/Modified

- `plugins/aoforge/hooks/changelog-on-tag.js`: per-invocation judging, repository resolution, new messages. An unreadable CHANGELOG no longer throws.
- `plugins/aoforge/hooks/gate-commits.js`: `gitInvocations` gains `args`, `cds` and an optional `isGit`; `prefixAllows` takes a variable name; three exports. Commit gate behaviour unchanged.
- `plugins/aoforge/hooks/changelog-on-tag.test.js`: new cases for quick 58.
- `plugins/aoforge/hooks/__fixtures__/bash-corpus.js`: one comment that became false.
- `docs/HOOKS-REFERENCE.md`, `docs/USER-GUIDE.md`, `CHANGELOG.md`.

## Decisions Made

- `cd` operands are tracked inside the gate-commits parser rather than by a second parser.
- A `cd` that may not reach the tag is ignored (pipeline, background, closed `( )`, after `||`).
- `/usr/bin/git`, `\git` and backtick forms are still recognised, because the old regex caught them.

## Deviations from Plan

- [Rule 1] Also handled, beyond the four causes: `cd` after `||` and a relative `-C` operand named `git`, both found while reviewing the fix, each with a failing test first.
- [Rule 1] The first version of the fix parsed long commands in quadratic time (1.7 s for 20,000 words, on a hook that runs on every Bash call). Fixed before it was committed (3 ms).
- [Rule 1] `git tag -m $(cmd) vX.Y.Z` stopped being judged with the new parser. Restored in 80b777e1, after the full suite; the affected test files and the source guards were rerun on the final code, the full suite was not.
- The existing byte-for-byte test of the deny message was updated, because the brief asks for a new message.
- One comment in `__fixtures__/bash-corpus.js` was corrected (not in the listed files).
- CLAUDE.md was left alone: its line is still true.

## Issues Encountered

The full suite had two failures. Both were reproduced on an extract of origin/main (19f0a643) in the session scratchpad, with `--test-name-pattern "W-3|trades"` (0 pass, 2 fail), so they are not from this change:

- `stack-drafter-fleet.test.cjs` "trades": the draft says `npm test` where the committed STACK.md of `~/dev/trades` says `npx vitest --run`. It reads that repository on this machine.
- `watcher-shell.test.cjs` "W-3" (fish): no result before the 600 s timeout.

## Known limits

- A `cd` inside a multi-line `if`, loop or function body on its own line is applied, although it may not run.
- `pushd` is not followed, and `GIT_DIR=` or `--work-tree` are not read: such a tag is judged in the session or `cd` directory.
- A directory written with backslash-escaped spaces (`cd my\ repo`) falls back to the session directory; quoted paths work.
- A `--git-dir` that is not named `.git` (bare repository, linked worktree git dir) is ignored.
- Unchanged from before: a quoted tag name and tag commands with `-s`, `-f`, `-am`, `-F` or `--annotate` before the name are not judged.
- A `$( )` used as the `-m` value that itself contains quotes or parentheses, unquoted, hides the tag name (`git tag -m $(cat "f") v1.2.3`).

## User Setup Required

None. The installed plugin carries the old hook until the next release.

## Next Objective Readiness

Ready. `site/content/docs/troubleshooting.md` says the tag gate does not strip quoted text or heredocs; that was already false before this task and was not changed.

## Self-Check: PASSED

The seven modified files exist, the six code and docs commits are on the branch, and the main checkout was not changed.
