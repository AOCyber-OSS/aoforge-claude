---
quick: 66
title: Overlap treats stacked work as one stack and runs in an old-layout checkout (#208)
source: brief
---

# Quick 66: Overlap treats stacked work as one stack and runs in an old-layout checkout (#208)

On AOCyberAI/aodex, overlap reports 257 conflict and 196 watch entries. PRs 2147 <- 2153 <- 2157 <- 2158 are one stack by
base branch, yet every pair is its own conflict. And overlap exits 1 in a checkout that has only the old planning
directory, although it writes nothing there.

Paths below are under `plugins/aoforge/aoforge/bin/lib/`. Limits: do not touch `resources/`, `work-ledger*`, `ledger*`, the
upgrade-project hook or any SKILL.md. Run tests only as `~/.local/bin/heavy --light node --test <file>`; no full suite.
Commit with `aof-tools commit`. No push, no PR, no merge. Fixtures are hand-built in the existing fixture files' style.

## Task 1: Stacks (commits `test(quick-66): ...`, then `feat(quick-66): ...`)
- **files:** overlap/assemble.cjs, overlap/local-reader.cjs, overlap/score.cjs, overlap/run.cjs, overlap/report.cjs, their tests; a new overlap/stacks.cjs with its test if that keeps the logic pure and small; fixtures only as needed
- **action:** two active units of one repo are a stack, not a conflict, when either holds:
  1. **PR base.** One PR's base branch is the other unit's branch, in the same repo, followed down the chain (A <- B <- C makes A and C a stack). `github-reader` already returns `base`; `assemble` drops it. Keep it on the unit's `pr`.
  2. **Ancestry.** One unit's head commit is contained in the other's, or both heads are the same commit. Local units already carry `head`; keep it on the assembled unit. Read ancestry with at most one bounded, read-only `git rev-list --parents <heads> --not <base>` per repo and compute containment in memory; add `rev-list` to READ_ONLY. Do not spawn git per pair. On a timeout, a spent budget or any error, add a warning and use rule 1 alone.
  - **Guard:** a head already reachable from the base branch stacks with nothing. A worktree parked on an old main commit with only uncommitted changes must not become part of every branch's stack.
  - Siblings (two branches from the same parent branch, neither containing the other) stay a conflict.
  - Stacked pairs leave `conflicts` and go to a new `stacks` list in the report and the JSON: `{units: [lower, upper], via: 'pr-base' | 'ancestor'}`, sorted, no duplicates. `--for <subject>` filters it like conflicts. Keep the report version at 1 (an added field).
  - The text report gets one section after the conflicts, only when there are stacks: `Stacks, not conflicts (<n> pairs)`, one line per chain with its members lowest first, using `unitLabel`. Plans and the sequence-after-active pass are unchanged.
- **cases to test:** direct PR base; chain of three; same base name in another repo does not stack; ancestry with no PR; equal heads; siblings stay a conflict; parked-on-main worktree stays a conflict; a base cycle terminates; rev-list failure warns and falls back; the report section, its absence with no stacks, and the JSON field; `--for`.
- **verify:** each new case fails first, then every `overlap/*.test.cjs` passes. Quote the counts.

## Task 2: Old-layout checkout (commits `test(quick-66): ...`, then `fix(quick-66): ...`)
- **files:** legacy-layout-guard.cjs, legacy-layout-guard.legacy.test.cjs, overlap/run.cjs, overlap/run.test.cjs
- **action:** first confirm by reading the code that no overlap subcommand (show, inbox, approve, sweep and schedule included) writes a planning tree. If one does, stop and report it. Otherwise add `overlap` to EXEMPT_COMMANDS with the reason and evidence, in the style of its neighbours. When the cwd is in such a checkout, overlap adds one warning naming the root and `/aoforge:adopt`, and goes on. Make the warning visible in the text report if warnings are not already shown there.
- **verify:** new cases fail first, then both test files pass; `overlap --no-github` in a scratch old-layout git repo exits 0, prints the warning and creates no `.aoforge/`.

## Task 3: Docs (commit `docs(quick-66): ...`)
- **files:** docs/USER-GUIDE.md (the overlap part), CHANGELOG.md (`## [Unreleased]`: both changes, naming #208)
- **verify:** doc-refs, rename-guard, context-budget, overlap-surfacing and dispatch-completeness tests pass.
