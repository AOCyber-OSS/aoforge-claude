---
objective: 99-overlap-check-and-work-bundles
trd: "02"
type: tdd
wave: 2
depends_on: ["99-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-git-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/git-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/local-reader.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/owners.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/owners.test.cjs
autonomous: true
requirements: [OVL-01, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "One session's worktree is never attributed to another session, and no read writes to another session's worktree."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Every repo on this Mac that AOForge knows (this checkout, the project registry, awareness.sibling_repos) is found, each by its main checkout"
    - "Every recent worktree of those repos gives its changed files (committed on the branch, staged, unstaged, untracked) using only git status and diff, never a write"
    - "Recent pushed branches give their files against the base branch from the local remote-tracking refs, with no fetch"
    - "A worktree is attributed to the session whose name file says it runs there (deepest worktree wins), else to nobody, never to the session running the check"
    - "Every git call has a timeout, every list a cap, the whole read a budget, and the result says what was skipped and why"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs"
      provides: "discoverRepos, readLocal (worktree and branch units), the git runner seam with its read-only whitelist"
      exports: ["discoverRepos", "readLocal", "_setGitRunner", "LIMITS"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/owners.cjs"
      provides: "readSessions, ownerOf, selfSession"
      exports: ["readSessions", "ownerOf", "selfSession"]
    - path: "plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-git-fixtures.cjs"
      provides: "a temp origin, main checkout, three session worktrees, pushed and stale branches, session name files"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs"
      to: "git"
      via: "one runner function with GIT_OPTIONAL_LOCKS=0 and a subcommand whitelist"
      pattern: "GIT_OPTIONAL_LOCKS"
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/owners.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs"
      via: "readNameFile for each <stateDir>/sessions/<uuid>.json"
      pattern: "readNameFile"
---

<objective>
Read the active work on this Mac: every recent worktree of every known repo (uncommitted and unpushed changes) and the
recent pushed branches, read only, and say which session each worktree belongs to.

Purpose: OVL-01 (local worktrees, read only; pushed branches with real diffs) and OVL-05 (every git read bounded in
time and count; tests use temp repos only). Mark 2026-12-30: "every session's local worktree on this Mac, read only
(git status and diff, never a write)".
Output: `lib/overlap/local-reader.cjs`, `lib/overlap/owners.cjs`, the git fixtures and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-git-fixtures.cjs   ← CREATE
└── overlap/
    ├── git-fixtures.test.cjs               ← CREATE
    ├── local-reader.cjs                    ← CREATE
    ├── local-reader.test.cjs               ← CREATE
    ├── owners.cjs                          ← CREATE
    └── owners.test.cjs                     ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Repo discovery to reuse, not copy:
- `lib/project-registry.cjs`: `readRegistry({home, env})` → `{ok, projects: [{name, path}], error}` (file
  `<home>/.claude/aoforge/projects.json`, moved by `AOFORGE_PROJECTS_FILE`); `mainCheckout(dir)`.
- `lib/org-awareness.cjs` `_discoverSiblings({cwd, self_root, registry_paths, config_paths})` → `{paths, warnings}`
  (registry, then `awareness.sibling_repos`, current project excluded by real path). Call it with the registry paths
  and the configured paths, then put this checkout's main checkout first.

Session name files (`lib/work-ledger-session-name.cjs`, TRD 83-19): `<stateDir>/sessions/<session id>.json`, shape
`{v: 1, session_id, name, source, provisional, cwd, host, pid, socket, surfaces, set_at}`; `stateDir({env, home})` is
in `lib/work-ledger-client.cjs` (`AOFORGE_WORK_LEDGER_DIR`, else `~/.claude/aoforge/state/work-ledger`);
`readNameFile({sessionId, env, home})` → `{path, file, warning?}`; `nameFilePath` refuses a non-UUID id. Today this
Mac has no name files (SessionStart writes them once 83-19 is installed), so "unknown" must be a normal answer.
`client.resolveIdentity({env, home})` → `{sessionId, name}` is this session (for labels only).

Git runner seam to copy (work-ledger-session-name.cjs): `let gitRunner = defaultGitRunner; function
_setGitRunner(fn) { gitRunner = fn != null ? fn : defaultGitRunner; }`; the default wraps `spawnSync('git', argv,
{encoding: 'utf8', timeout, maxBuffer, env})` and returns `{status, stdout, stderr, error}` without throwing.

Fixture helpers to reuse (`__fixtures__/multi-repo-fixtures.cjs`, TRD 97-01): `tempBase()`, `home()`, `git(dir,
...args)`, `head(dir)`, `write(dir, rel, content)`, `repoAt(dir, files)`, `worktreeOf(repo, name, {inside})` (branch
`wt/<name>`; for other branch names run `git(repo, 'worktree', 'add', '-q', '-b', <branch>, <dir>)`),
`indexState(repo)` → `{bytes, entries, staged}` (hash the index bytes BEFORE running git, as its comment says),
`cleanup()`. Every repo there is a disposable `git init` with a local identity and upgrade-fixtures' gitEnv.

Git commands (read only; `-C <dir>` first, `--no-optional-locks` on status):

```
git -C <main> rev-parse --path-format=absolute --git-common-dir
git -C <main> remote get-url origin
git -C <main> worktree list --porcelain             # worktree/HEAD/branch/bare/detached/locked/prunable lines
git -C <main> symbolic-ref --quiet --short refs/remotes/origin/HEAD   # else origin/main, origin/master, main
git -C <wt> --no-optional-locks status --porcelain=v1 -z --untracked-files=normal
git -C <wt> diff --name-status -z -M <base>...HEAD  # committed on the branch
git -C <main> for-each-ref --sort=-committerdate --count=<n> --format=%(refname)%00%(committerdate:iso-strict) refs/remotes/origin
git -C <wt> diff --no-color --unified=0 -M <base>...HEAD   # lines, only when asked, capped
```
</codebase_examples>

<anti_patterns>
- Never `git fetch`, `pull`, `gc`, `worktree prune|add|remove`, `stash`, `checkout`, `update-index`, `add` or any
  command that writes, in any worktree (another session owns it). The runner refuses every subcommand outside
  `rev-parse, remote get-url, worktree list, symbolic-ref, status, diff, for-each-ref, merge-base` without spawning.
- Plain `git status` refreshes the index's stat cache and may WRITE `.git/index` (or the worktree's index). Always
  `--no-optional-locks` and `GIT_OPTIONAL_LOCKS=0` in the child env.
- Do not read Claude Code transcripts (`~/.claude/projects/`) to guess an owner: private and heavy.
- Do not call `init`, `bootstrapObjectiveMd` or any aof-tools verb on another checkout: some write on read.
- Do not import `lib/resources/` (objective 98's).
</anti_patterns>

<error_recovery>
- A repo that is not a git repo, a worktree whose directory is gone, a timeout or a non-zero exit is one entry in
  `skipped: [{repo, what, reason}]`; the rest of the read continues. Nothing throws out of `readLocal`.
- `git diff <base>...HEAD` fails when the base ref is missing (a repo never fetched): fall back to the uncommitted
  changes only and set `base: null` with a warning.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs

Mark's TDD playbook applies: test list first, fixture builders first, one test at a time.
</context>

<gotchas>
- A worktree under `<main>/.claude/worktrees/<name>` lies inside the main checkout's path. A session whose cwd is the
  main checkout must not own it: map each session's cwd to the DEEPEST known worktree root that contains it.
- Compare real paths (`fs.realpathSync`): on macOS `/var` is `/private/var`, and temp dirs differ that way.
- `status -z` puts a rename as `R  new\0old\0`: read two paths for R and C entries.
- Order worktrees by the mtime of their index file (`<common>/worktrees/<name>/index`, the main worktree's
  `<common>/index`), using `fs.statSync` (read only), before any git call, so the caps keep the recent ones. This Mac
  has hundreds of worktrees.
- `process.kill(pid, 0)` checks a pid without signalling it; wrap it (EPERM means alive) and make it a seam.
</gotchas>

## Test list

Fixtures (`overlap/git-fixtures.test.cjs`):

F1. `world()` builds a bare origin, a main checkout `alpha` pushed to it, worktrees `wt-a` (beside the repo, branch
    `feat/a-billing`), `wt-b` (inside `.claude/worktrees/b`, branch `fix/193-dashboard`), `wt-orphan` (branch
    `chore/x`), pushed branches `feat/pushed-only` (recent) and `feat/stale` (committer date 60 days back), session
    name files for A (cwd inside wt-a), B (cwd wt-b) and C (cwd the main checkout); it names what each unit must hold.
F2. wrong-owner: the fixture's own session files name three distinct worktrees, and wt-orphan has none.

Local reader (`overlap/local-reader.test.cjs`), in order:

1. discoverRepos: this checkout's main checkout first, then registry projects, then configured paths; a linked
   worktree as cwd resolves to its main checkout; duplicates by real path dropped; a non-repo path is a warning;
   `slug` parsed from `https://github.com/o/r.git`, `git@github.com:o/r.git`, or null with no origin.
2. worktrees: main and linked worktrees from `worktree list --porcelain`; a worktree whose directory is gone is skipped
   with a reason.
3. a worktree unit holds committed-on-branch files (vs the base merge base), staged, unstaged and untracked files with
   their status; a rename holds both paths.
4. a clean worktree with no commits ahead gives no unit.
5. pushed branches: recent remote branches with their files vs the base; `origin/HEAD` and the base excluded;
   `feat/stale` skipped as older than maxAgeDays and counted.
6. bounds: maxWorktrees and maxBranches give `skipped` with reason `limit`; a runner that times out on one worktree
   skips it (`timeout`) and reads the others; an exceeded budget skips the rest (`budget`).
7. lines: with `wantLines`, added and removed lines per path; past maxDiffBytes the unit has `lines_truncated: true`.
8. `refs_as_of` is the FETCH_HEAD mtime; no runner call is a fetch.
9. wrong-owner no-write: after `readLocal` over the whole world, `indexState` of every worktree and the main checkout
   is unchanged, no file under any worktree or `.git` changed mtime, and the runner log holds only whitelisted
   subcommands; asking the runner for `fetch` returns a refusal and spawns nothing.

Owners (`overlap/owners.test.cjs`):

10. a session whose cwd is inside a worktree owns it: pid alive → `confidence: 'high'`, pid gone → `'medium'`.
11. wrong-owner: session C (cwd = main checkout) owns the main worktree only, never wt-b inside it; B owns wt-b.
12. wrong-owner: wt-orphan (no name file) → `{session: null, source: 'none', confidence: 'low'}`, even when the
    caller's env says the current session is A.
13. a session whose cwd is outside every known worktree owns nothing.
14. two sessions in one worktree: the alive one; both alive → the latest `set_at`, the other in `also`.
15. a malformed or non-UUID name file is a warning and is skipped.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Git world fixtures (temp repos, worktrees, session files)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-git-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/git-fixtures.test.cjs</files>
  <action>
Build `world({wantStale = true} = {})` on multi-repo-fixtures' helpers (read that file first; reuse its home and git
env so no real ~/.gitconfig or ~/.claude is read). Steps: bare `origin.git`; clone or init `alpha` with
`internal/billing/sub.go`, `internal/dashboard/tile.go`, `web/app.js`, push `main`, set `origin/HEAD` with `git
remote set-head origin main`. Worktrees as in F1: wt-a commits a change to `internal/billing/sub.go` (not pushed) and
leaves an unstaged edit to `web/app.js`; wt-b leaves an untracked `internal/dashboard/new.go` and a staged rename of
`internal/dashboard/tile.go` to `internal/dashboard/tiles.go`; wt-orphan is clean with no commits ahead. Push
`feat/pushed-only` (adds `migrations/0002_add.sql`) and `feat/stale` (GIT_COMMITTER_DATE 60 days before FIXED_NOW)
from a temp clone, then fetch them into alpha (the fixture may write its own repos). After `git add`, touch the
tracked files' mtimes so a refreshing `git status` would rewrite the index (that makes test 9 meaningful).
Session files: write `<state>/sessions/<uuid>.json` in the documented shape for A, B, C (fixed UUIDs, hand-written
names `a5`, `b7`, `c1`), with `pid` values the test controls through owners' pid seam; return `env` with
`AOFORGE_WORK_LEDGER_DIR=<state>` and `HOME=<fake home>`. Export `world`, `FIXED_NOW`, `SESSIONS`, `recordingRunner(real)`
(wraps a runner and logs argv), `cleanup`. Header: no_llm_test_data, temp dirs only, no network.
Write `overlap/git-fixtures.test.cjs` for F1 and F2.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/git-fixtures.test.cjs exits 0</verify>
  <done>The world builds under the OS temp dir in a few seconds, F1 and F2 pass, and cleanup leaves nothing behind.</done>
  <recovery>If `remote set-head` is unavailable, write `refs/remotes/origin/HEAD` with `git symbolic-ref` in the fixture repo.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: local-reader.cjs, repos, worktrees and pushed branches (test list 1-9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs, plugins/aoforge/aoforge/bin/lib/overlap/local-reader.test.cjs</files>
  <action>
One test at a time, RED then GREEN. Exports:
- `LIMITS = {maxRepos: 12, maxWorktrees: 40, maxBranches: 30, maxAgeDays: 30, perCallMs: 5000, budgetMs: 60000,
  maxDiffBytes: 200000}` (frozen; callers pass overrides).
- `discoverRepos({cwd, home, env, configPaths = []})` → `{repos: [{root, name, slug}], warnings}`.
- `readLocal({repos, env, home, now = Date.now(), limits, wantLines = () => false})` →
  `{units: [{kind: 'worktree'|'branch', repo: slug || 'local:' + name, repo_root, root, branch, base, head,
  files: [{path, status, old_path?}], lines?, lines_truncated?, dirty, updated_at}], roots: [every listed worktree
  root, clean ones too, for owners.cjs's deepest-root rule], skipped, warnings, refs_as_of: {<repo>: iso|null}}`. Units carry no owner here: owners.cjs adds it (TRD 99-05 joins them).
- `_setGitRunner(fn)`.

```
deadline = now + budgetMs
for repo in repos (cap maxRepos):
  common = rev-parse --git-common-dir
  base = symbolic-ref origin/HEAD || origin/main || origin/master || main
  wts = parse(worktree list --porcelain) minus bare/prunable/missing dirs
  sort wts by index mtime desc; drop older than maxAgeDays; cap maxWorktrees (rest → skipped 'limit')
  for wt: if Date.now() > deadline → skipped 'budget'
          committed = diff --name-status -z -M base...HEAD ; dirty = status --porcelain=v1 -z
          unit only if committed or dirty is non-empty
  branches = for-each-ref ... refs/remotes/origin (skip HEAD and base; age; cap) → diff base...<ref>
# CRITICAL: env = {...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C'}
# CRITICAL: the runner refuses non-whitelisted subcommands before spawning
# GOTCHA: -z output; split on \0, the last field is empty
```
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/local-reader.test.cjs exits 0</verify>
  <done>Cases 1-9 pass against the temp world; the no-write case shows identical index state before and after.</done>
  <recovery>If `--path-format=absolute` is not supported by the installed git, resolve the relative `--git-common-dir` against the repo root as exec-context.cjs `repoIdentity` does.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: owners.cjs, which session a worktree belongs to (test list 10-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/owners.cjs, plugins/aoforge/aoforge/bin/lib/overlap/owners.test.cjs</files>
  <action>
One test at a time. Exports:
- `readSessions({env, home})` → `{sessions: [{sessionId, name, cwd, pid, alive, set_at}], warnings}`: list
  `<stateDir>/sessions/` (stateDir from work-ledger-client), keep `<uuid>.json` names, read each with `readNameFile`;
  `alive` through a pid seam `_setPidCheck(fn)` (default: `process.kill(pid, 0)`, EPERM counts as alive).
- `ownerOf(root, sessions, allRoots)` → `{session, name, source: 'session-file'|'none', confidence, also: []}`:
  each session's cwd (real path) maps to the deepest root in `allRoots` that contains it (`root === cwd` or cwd starts
  with `root + path.sep`); a root's candidates are the sessions mapped to it; alive first, then latest `set_at`.
- `selfSession({env, home})` → `{sessionId, name}` from `client.resolveIdentity`, used only to label "you" in the
  report. It never makes the current session the owner of anything.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/owners.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 10-15 pass, including both wrong-owner cases; the full suite passes or the SUMMARY records the load that kept it from running.</done>
  <recovery>If readNameFile refuses files the fixture wrote, build them with the module's own `writeNameFile` and record the shape difference in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/local-reader.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/owners.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/git-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "fetch\|'gc'\|stash\|update-index" plugins/aoforge/aoforge/bin/lib/overlap/local-reader.cjs` shows them only in the refusal path or comments.
- The tests set HOME and AOFORGE_WORK_LEDGER_DIR to temp dirs: `grep -n "os.homedir()" plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs` prints nothing.
</verification>

<success_criteria>
- Worktrees and pushed branches of every known repo become units with their files, read only and bounded.
- Owners come from session name files only; unknown stays unknown.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-02-SUMMARY.md`
</output>
