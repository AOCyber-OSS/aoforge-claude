---
quick: 65
title: Skills load outside a project: state digest --raw exits 0 (#207)
source: brief
---

# Quick 65: Skills load outside a project: state digest --raw exits 0 (#207)

Claude Code refuses a whole skill when one of its load-time `!` commands exits non-zero. 14 skills run
`state digest --raw`, which exits 1 with no `.aoforge/STATE.md`, so none of them loads outside a project.

Limits: do not touch `lib/resources/`, `lib/work-ledger*`, `lib/ledger*`, the upgrade-project hook or any SKILL.md.
Run tests only as `~/.local/bin/heavy --light node --test <file>`; no full suite. Commit with `aof-tools commit`. No push, no PR, no merge.

## Task 1: Failing tests (commit `test(quick-65): ...`)
- **files:** plugins/aoforge/aoforge/bin/lib/state-digest.test.cjs, plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs
- **action:**
  - state-digest.test.cjs, case 12 in `describe('state-digest: CLI')` plus its line in the header test list. In a temp folder with no project, using the file's `run` helper: `state digest --raw` exits 0 and its trimmed stdout is exactly `No AOForge project here (no .aoforge/STATE.md)`; `state digest` exits 1 and stderr matches `/STATE\.md not found/`.
  - context-budget.repo.test.cjs, case 7 in the existing describe plus its header line: "every load-time command exits 0 in a folder with no project". Collect each distinct command matching `/^!`([^`]+)`/gm` over `skillFiles()` with the skills that use it; assert at least one is found; replace `~/.claude/aoforge/` with this checkout's `RUNTIME` path so an installed copy is never run; run each with `spawnSync('sh', ['-c', cmd])`, cwd and HOME set to a temp folder; assert none fails, naming the command and its skills. Remove the temp folder in a `finally`. Leave case 6 and BUDGET unchanged.
- **verify:** both files run; exactly case 12 and case 7 fail, for the reason above. Quote the output.
- **done:** the failing tests are committed.

## Task 2: The fix (commit `fix(quick-65): ...`)
- **files:** plugins/aoforge/aoforge/bin/lib/state.cjs, CHANGELOG.md
- **action:** in `cmdStateDigest`, when STATE.md does not exist (ENOENT) and `raw` is set, print `No AOForge project here (no .aoforge/STATE.md)` and exit 0. The plain form and any other read error keep the current error and exit 1. Update the function's doc comment. Add a `### Fixed` entry under `## [Unreleased]` in the style of the released entries, naming #207.
- **verify:** both test files pass in full, plus `doc-refs.repo.test.cjs` and `rename-guard.repo.test.cjs` in the same folder. Quote the output.
- **done:** the fix is committed and every named test passes.
