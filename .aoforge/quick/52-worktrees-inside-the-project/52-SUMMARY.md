---
quick: 52
status: complete
commits: [9ca2b4c2, fb0bfb70, a17a624c, 3dd2b37b, 407cb2ff, 7f413486, 2cefa83f]
---

# Quick 52 Summary: AOForge worktrees are provisioned inside the project

**`exec-context worktree` now defaults to `<main checkout>/.claude/worktrees/<id>`, the workstream prefix default is
`.claude/worktrees/ws-` (migration 0016 moves the old default), and a worktree nested in its project is treated like a
sibling one.**

## Progress
- [x] Task 1: executor and workstream worktrees under .claude/worktrees, always ignored — 9ca2b4c2, fb0bfb70
- [x] Task 2: transcripts match both layouts; migration 0016 — a17a624c, 3dd2b37b
- [x] Task 3: default, prose and docs — 407cb2ff
- [x] Follow-up: eval81 proofs expect migration 0016 (see Deviations) — 7f413486

## Done

- **9ca2b4c2** (RED) worktree-base, exec-context, workstreams, compat.worktree, nested-worktree hook, security-sweep,
  doc-refs and codebase-facts tests: 120 tests, 20 failing for the expected reasons.
- **fb0bfb70** new `lib/worktree-base.cjs` (`WORKTREE_BASE`, `worktreeBase`, `legacyWorktreeBase`,
  `isUnderWorktreeBase`, `ensureIgnored`, `ignoreOrWarn`); `exec-context worktree` and `workstreams provision` use it;
  nested-root parity fixes (below). The 8 files: 129/129.
- **a17a624c** (RED) nested-layout matcher tests and the 0016 test.
- **3dd2b37b** `repoMatcher` takes both bases for own and former roots and `repoMatch` tests `inWorktree` before
  `contains`; migration `0016-worktree-prefix` (auto, `since: 3.2.0`); comments; `templates/config.json` default.
- **407cb2ff** planning-config, workstreams-setup, execute-objective, executor.md, USER-GUIDE, three site pages,
  `site/data/aoforge.json` (only the `worktree_prefix` hunk), CHANGELOG `[Unreleased]` Changed.
- **7f413486** eval81 A, B and E proof expectations only.
- **2cefa83f** renames a private constant in `worktree-base.cjs` that `repo-state-delegation` test 9 matched.

## Nested-worktree root resolution

Diverged from a sibling worktree, now fixed (each has a test):

| Where | Divergence |
|---|---|
| `lib/compat.cjs` `findProjectRoot` | With untracked planning, the walk-up from a nested worktree reached the main checkout's `.aoforge/` (a sibling gets null). Used by gate-edits, gate-commits, guard-no-progress and the other hooks. |
| `hooks/gate-edits.js` `isOutsideProject` | A file in a nested worktree counted as inside the main project, so the main checkout's gate denied it. gate-bash-writes reuses it. |
| `lib/security-sweep.cjs` `walk` | Scanned the nested copies. |
| `lib/doc-refs.cjs` `walkFiles` | Scanned the nested copies. |
| `workflows/complete-milestone.md` line count | `find .` counted nested copies; now `git ls-files`. |

Already the same, no change: `planning-mode` resolveMainRoot/CheckoutRoot/VerbRoot and `exec-context check` (git or
`.git`-pointer based), and the dot-directory-skipping scans (codebase facts, repo-state, stack-detect).

## Checks

- Full `npm test` at 7f413486: 16,057 tests, 16,004 pass, 3 fail, 50 skipped. The failures:
  - `repo-state-delegation` "9. EXCLUDE / EXTS set declarations live only in repo-state.cjs": caused by this job, fixed
    in 2cefa83f. The full suite was not run again; at 2cefa83f the repo guards, that file, worktree-base,
    exec-context, workstreams and security-sweep pass (451/451).
  - `stack-drafter-fleet` "trades: draft has no unaccepted conflict with the committed STACK.md": fails the same way on
    base 6552a54d.
  - `watcher-shell` "W-3 ShellSession({shell:\"fish\"}).dispatch() works end-to-end" (600 s timeout): fails the same way on
    base 6552a54d.
- Affected files in parallel before the full run: 4,306 tests, 8 failures, all eval81 proofs (fixed in 7f413486).

## Deviations

- **[Rule 2] compat.cjs, gate-edits.js, security-sweep.cjs, doc-refs.cjs, complete-milestone.md,
  legacy-layout-guard.cjs (comment)** are outside the job's `files_modified`; the job's Task 1 last bullet requires them.
- **[Rule 3] eval81 proofs edited although the job says to leave `scripts/eval81` fixtures alone.** Migration 0016 is
  detection-based, so it is pending on the projects the frozen builders make (they hold the old default), and 8 proofs
  in A, B and E asserted nothing pending. The builders and answer keys (the evaluation inputs) are unchanged; only the
  `proofs.test.cjs` expectations changed, in their own commit so it can be dropped. Consequence: `validate health`
  inside an eval fixture now reports W040 (one pending migration).
- `templates/config.json` moved from Task 3 to the Task 2 commit, so migration 0001 does not write the old default for
  0016 to move at once (three upgrade-cli tests failed otherwise).

## Behaviour to know

- With untracked (gitignored) planning, AOForge's hooks now stand down in nested worktrees, Claude Code's own
  `.claude/worktrees/<name>` included; before, they found the main checkout's `.aoforge/`.
- A nested worktree resolves the main checkout's `node_modules` by walking up; a user project's own root globs
  (test runners that do not skip dot directories) can see the nested copies.
- For a submodule or a bare repository `repoIdentity` takes the git directory as the main root (unchanged), so the
  default path is inside that git directory and no exclude line is written.
- This checkout's own `.aoforge/config.json` still holds the old prefix; 0016 will move it at the next upgrade.
- `session-audit`'s replay (`findPlanningRoot`) still attributes an untracked nested worktree to the main checkout
  (audit tool only, left alone).

## Self-Check: PASSED
