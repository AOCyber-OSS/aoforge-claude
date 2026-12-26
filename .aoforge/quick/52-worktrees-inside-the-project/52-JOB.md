---
quick: 52
type: quick
work: feature
files_modified:
  - plugins/aoforge/aoforge/bin/lib/worktree-base.cjs
  - plugins/aoforge/aoforge/bin/lib/worktree-base.test.cjs
  - plugins/aoforge/aoforge/bin/lib/exec-context.cjs
  - plugins/aoforge/aoforge/bin/lib/exec-context.test.cjs
  - plugins/aoforge/aoforge/bin/lib/workstreams.cjs
  - plugins/aoforge/aoforge/bin/lib/token-usage.cjs
  - plugins/aoforge/aoforge/bin/lib/token-usage.test.cjs
  - plugins/aoforge/aoforge/bin/lib/agent-overhead.cjs
  - plugins/aoforge/aoforge/bin/lib/calibrate-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/commit-trailer.cjs
  - plugins/aoforge/aoforge/bin/lib/migrations/0016-worktree-prefix.cjs
  - plugins/aoforge/aoforge/bin/lib/migrations/0016-worktree-prefix.test.cjs
  - plugins/aoforge/aoforge/templates/config.json
  - plugins/aoforge/aoforge/references/planning-config.md
  - plugins/aoforge/aoforge/workflows/workstreams-setup.md
  - plugins/aoforge/aoforge/workflows/execute-objective.md
  - plugins/aoforge/agents/executor.md
  - docs/USER-GUIDE.md
  - site/content/docs/commands/advanced-execution.md
  - site/content/docs/configuration/config-json.md
  - site/content/docs/guides/workstreams.md
  - site/data/aoforge.json
  - CHANGELOG.md
---

# Quick 52: provision AOForge worktrees inside the project

**Why:** executors land in `<parent>/.df-worktrees/<repo>/<id>` and workstreams in `../{project}-ws-<slug>`, which
clutters the folder holding the projects. The user wants every worktree inside its project. Claude Code's own
worktrees already use `<repo>/.claude/worktrees/`; use the same base.

Failing test first for every behaviour change. Never move or delete an existing worktree.

## Task 1: executor and workstream worktrees go under .claude/worktrees, always ignored

- New `lib/worktree-base.cjs`: `WORKTREE_BASE` (`.claude/worktrees`), `worktreeBase(root)`, `legacyWorktreeBase(root)`
  (`<dirname>/.df-worktrees/<basename>`), and `ensureIgnored(mainRoot, commonDir)`. The last asks `git check-ignore`
  about a path under the base in the MAIN checkout; when not ignored it appends `.claude/worktrees/` once to
  `<git common dir>/info/exclude` (create `info/` if absent; keep existing bytes; add a newline first if the last line
  lacks one). It never edits a tracked `.gitignore`. Failure returns a reason, and the caller warns on stderr and goes on.
- `exec-context worktree`: default path `<mainRoot>/.claude/worktrees/<id>`; `--path` unchanged. Call `ensureIgnored`
  before `git worktree add` when the target is under the base. Replace the "Outside the repository on purpose" comment.
- `workstreams provision`: call `ensureIgnored` too when the worktree is under the base. stdout JSON stays parseable.
- Tests: default path; run from a linked worktree still lands under the MAIN checkout; a repo with no ignore rule has an
  empty `git status --porcelain` after provisioning; a repo that already ignores it gets no exclude change; running
  twice adds one line; an exclude file with no trailing newline is preserved; `--path` outside the base writes no exclude.
- Check nested-worktree root resolution and add a test for anything not already covered: from
  `<main>/.claude/worktrees/x`, planning root, `exec-context check` and the hooks' project-root lookups (`gate-edits`,
  `gate-bash-writes`, `gate-commits`, `guard-no-progress`) must behave as they do for a sibling worktree. Watch for
  code that treats "path is inside mainRoot" as "path is in the main checkout", and for recursive scans of the project
  that would now walk into `.claude/worktrees` (scans should use git ls-files or skip it).

## Task 2: transcripts match both layouts; old default prefix migrates

- `token-usage.cjs` repoMatcher: worktree bases are the new and the legacy one, for own and former roots. `repoMatch`
  tests `inWorktree` before `contains`, so a nested cwd reports `worktree`. Keep every legacy test; add new-layout ones
  (own root, former root, prefix sibling, foreign REPO_ROOT still decides). Update the comments that name
  `.df-worktrees` in token-usage, agent-overhead, calibrate-cli and commit-trailer.
- Migration `0016-worktree-prefix.cjs`, `safety: 'auto'`, shaped like 0015: rewrite `workstreams.worktree_prefix` only when
  it is exactly `../{project}-ws-`, to `.claude/worktrees/ws-`. Any other value is the user's and stays. Change only that
  value's text so key order and formatting survive; dry run writes nothing; second run does not apply. Test all of it,
  including a missing key, a customised value and malformed JSON. Use `since:` the next unreleased version the way the
  repo does it (do not bump any version).

## Task 3: default, prose and docs

- `workstreams.worktree_prefix` default is `.claude/worktrees/ws-`: template config, planning-config.md, workstreams-setup.md
  (relative to the project root; path = prefix + slug; `{project}` still interpolates), USER-GUIDE, the three site pages;
  regenerate `site/data/aoforge.json` with `npm run docs:data` and keep only the hunks this change causes.
- workstreams-setup must have the folder ignored: `workstreams provision` runs after `git worktree add`, which is fine.
- executor.md and execute-objective.md name the new path. The point there (write to `checkout`, not `repo_root`) matters
  MORE now that the worktree sits inside `repo_root`; say so briefly.
- Leave `scripts/eval81` fixtures alone (frozen evaluation inputs). CHANGELOG `[Unreleased]` entry under Changed. CLAUDE.md
  only if a guard test requires it, within budget. No version bump, no tag, no push, no PR.

## Done when

- The affected test files pass, run in parallel; then one full `npm test` passes (about 6.5 min; run it in the background).
  Compare any failure against the base commit before calling it pre-existing.
- `git grep df-worktrees` finds only legacy-matching code, its tests, and history.
