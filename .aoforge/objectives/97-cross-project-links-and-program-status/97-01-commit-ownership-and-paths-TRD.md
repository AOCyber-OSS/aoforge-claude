---
objective: 97-cross-project-links-and-program-status
trd: "01"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs
  - plugins/aoforge/aoforge/bin/lib/repo-ownership.test.cjs
  - plugins/aoforge/aoforge/bin/lib/misc.cjs
  - plugins/aoforge/aoforge/bin/lib/misc-commit-foreign.test.cjs
  - plugins/aoforge/aoforge/bin/lib/micro.test.cjs
  - plugins/aoforge/aoforge/bin/lib/helpers.cjs
  - plugins/aoforge/aoforge/bin/lib/verify.cjs
  - plugins/aoforge/aoforge/bin/lib/objective-evidence.cjs
  - plugins/aoforge/aoforge/bin/lib/verify-absolute-paths.test.cjs
autonomous: true
requirements: [PRG-01, PRG-02, PRG-07]
must_haves:
  truths:
    - "Naming a file that lives in another checkout (another repository: nested and gitignored, nested, sibling, submodule; or a linked worktree of the same repository) in aof-tools commit exits 1, commits nothing and leaves the index byte-identical, even when the other named files are committable"
    - "The refusal says whether it is another repository or another checkout of this repository, names that checkout's root and prints an aof-tools --cwd command that, run as printed, commits the file there"
    - "A linked worktree commits its own files as today, and a file only gitignored in the same checkout still gives skipped_gitignored or skipped_ignored with exit 0"
    - "verify artifacts, verify key-links and verify objective-evidence find a file named by an absolute path; relative paths give the same result as before"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs
      provides: "foreignFiles(cwd, files) and ownershipRefusal(...): which named files live in another checkout, and the refusal result"
    - path: plugins/aoforge/aoforge/bin/lib/misc-commit-foreign.test.cjs
      provides: "spawned commit tests for every layout, index unchanged, printed command executed"
    - path: plugins/aoforge/aoforge/bin/lib/verify-absolute-paths.test.cjs
      provides: "absolute and relative path tests for the three verify verbs"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/misc.cjs
      to: plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs
      via: "cmdCommit checks ownership before the ignore filter and before any git add"
      pattern: "repo-ownership"
    - from: plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs
      to: plugins/aoforge/aoforge/bin/lib/exec-context.cjs
      via: "repoIdentity(dir).checkout decides whether to refuse; .commonDir only chooses the wording"
      pattern: "repoIdentity"
    - from: plugins/aoforge/aoforge/bin/lib/verify.cjs
      to: plugins/aoforge/aoforge/bin/lib/helpers.cjs
      via: "resolveFrom(cwd, p) replaces path.join(cwd, p) on supplied paths"
      pattern: "resolveFrom\\("
---

# TRD 97-01: Refuse files of another checkout; resolve absolute paths

<objective>
Fix the two silent failures that lose or hide work in a second repository. `aof-tools commit` refuses the whole call when
any named file lives in another checkout, whether that is another repository or a linked worktree of this one, and the
verify verbs find files named by an absolute path.

Purpose: PRG-01 and PRG-02 (success criteria 1 and 2, decision D-97-09), and the no-change half of PRG-07.
Output: `repo-ownership.cjs`, one check in `cmdCommit`, one path helper used at every join site, and their tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/multi-repo-fixtures.cjs   ← CREATE
├── repo-ownership.cjs                     ← CREATE
├── repo-ownership.test.cjs                ← CREATE
├── misc-commit-foreign.test.cjs           ← CREATE
├── verify-absolute-paths.test.cjs         ← CREATE
├── misc.cjs                               ← MODIFY (cmdCommit only)
├── micro.test.cjs                         ← MODIFY (one test)
├── helpers.cjs                            ← MODIFY (resolveFrom)
├── verify.cjs                             ← MODIFY (join sites)
└── objective-evidence.cjs                 ← MODIFY (key_files)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`cmdCommit` in `misc.cjs` (about line 626). The check goes between these two statements:
```js
const planningDir = planningRel(cwd);
const requested = files && files.length > 0 ? files : [`${planningDir}/`];
// <-- ownership check here, only when files were named; also runs with --amend --files
// ... then: commit_docs / gitignore filter, store gate (runGhGate), `git add` loop, pathspec commit
```
The refusal convention to copy, from `runGhGate` in the same file:
```js
const result = { committed: false, hash: null, reason: verdict.reason, branch: inputs.branch, error: verdict.message };
if (raw) process.stderr.write(`${verdict.message}\n`);   // raw mode prints only the reason code on stdout
output(result, raw, verdict.reason, 1);                   // output() exits the process with that code
```
Repository identity, `exec-context.cjs` (three git spawns, realpaths, so /tmp and /private/tmp agree):
```js
repoIdentity(dir) // -> { checkout, commonDir, mainRoot, isWorktree } or null when dir is not in a repository
```
The refusal compares `checkout`, the top level of the working tree. `commonDir` is equal for a main checkout and its linked
worktrees, so it only tells "another checkout of this repository" from "another repository" in the message.

Test helpers in `misc-commit.test.cjs`: `fx = require('./__fixtures__/upgrade-fixtures.cjs')` gives `makeFakeHome()`,
`gitEnv(home)` and `initGitFixture(root, home)`. The spawned form:
```js
spawnSync(process.execPath, [TOOLS_PATH, '--cwd', root, 'commit', message, '--files', ...files],
  { cwd: root, env: fx.gitEnv(home), encoding: 'utf-8' });
```
`micro commit` spawns `aof-tools commit` and already carries `json.error` into its own message
(`git commit failed: <error>`, exit 1, marker kept), so `micro.cjs` needs no change, only a test.

Join sites on caller-supplied paths in `verify.cjs`: `summaryPath` (line 15), mentioned files (57), `@` references (260,
the non-`~/` branch), backtick references (274), `artifact.path` (330), `link.from` (394), `link.to` (404).
In `objective-evidence.cjs`: `key_files` (line 120), `fs.existsSync(path.join(cwd, f))`.
Leave the joins on paths the code builds itself (`planningRoot(...)`, `obj.directory`).
</codebase_examples>

<anti_patterns>
- Do not decide by path prefix. A linked worktree and a nested ignored repository both live inside the main checkout's
  directory, and neither belongs to that checkout.
- Do not decide by repository identity. A linked worktree shares the repository, and its files still cannot be committed
  from the main checkout.
- Do not stage first and clean up afterwards. The check runs before the ignore filter, the store gate and any `git add`.
- Do not refuse a merely gitignored path of the same checkout: `skipped_gitignored`, `skipped_ignored` and
  `skipped_planning` keep their keys and exit 0.
- Do not add the new reasons to `GATE_REASONS` in `micro.cjs`: test G-5 holds that set to `gh-gate.cjs`'s codes.
- No generated test data: every repository in the tests is a disposable `git init` in the OS temp directory.
</anti_patterns>

<error_recovery>
- A `repoIdentity` that returns null for a directory whose `.git` was found (a broken or empty `.git`) is not a refusal:
  treat the path as today and let git report it.
- If an existing commit test fails because it names a path outside any repository, read what it pins before changing it,
  and record the change in the SUMMARY.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md (D-97-09, evidence, criteria 1, 2, 7)
@plugins/aoforge/aoforge/bin/lib/misc.cjs (cmdCommit)
@plugins/aoforge/aoforge/bin/lib/exec-context.cjs (repoIdentity)
@plugins/aoforge/aoforge/bin/lib/misc-commit.test.cjs (helpers)
@plugins/aoforge/aoforge/bin/lib/verify.cjs

Intent (resolved): plugin / feature, strict TDD, test list first, hand-built fixture builders. From the user's playbook:
write one failing test, make it pass, then the next. Never use port 8080. Never write to another
repository on this machine.
</context>

<gotchas>
- `git add` runs with `cwd` as its directory, so a relative path is relative to `cwd`, not to the repository root.
- A named file may not exist (a deletion). Judge it by the nearest existing parent directory.
- A symlink belongs to the repository that holds the link, not to its target: resolve the parent directory, not the link.
- `micro commit` with no `--files` names every modified tracked path, which can include a submodule directory. Naming a
  submodule's own directory is a pointer bump in the parent and must still commit. A file inside the submodule is foreign.
- Measured on 3.4.0: naming a nested repository's directory that is not a submodule commits an accidental gitlink with
  exit 0. That becomes a refusal.
- Measured on 3.4.0: naming a linked worktree's file from the main checkout gives `skipped_gitignored` alone, or
  `skipped_ignored` beside a tracked file, with exit 0. D-97-09 turns both into the refusal. Planning found no AOForge
  workflow, agent or hook that names another checkout's file in a commit; if an existing test does, report it.
- Naming a directory of this checkout that happens to contain other checkouts (`.claude/`, a parent of a nested
  repository) is this checkout's own path: today's behaviour, no scan of what is inside.
</gotchas>

## Test list

Commit (spawned `aof-tools commit`, outermost first). Each refusal case asserts exit 1, `committed: false`, HEAD of both
checkouts unchanged, and `git ls-files -s` plus `git diff --cached --name-only` identical before and after.
1. Nested repository that the parent gitignores, foreign file named alone: refused, reason `other_repository`.
2. The same file named beside a modified tracked file of the parent: the whole call is refused, the parent's file is not staged.
3. Sibling repository named by an absolute path beside `main.go`: refused, `main.go` not staged.
4. Sibling named by a relative path (`../lib/foo.go`): refused.
5. Running the printed command commits the file in the other repository. Use a message with a single quote and a file name
   with a space.
6. Two foreign repositories in one call: both listed, one command each.
7. Nested repository that is not gitignored: refused.
8. Submodule: a file inside it is refused; the submodule's own directory, with a moved pointer, commits.
9. A nested repository's own directory that is not a submodule: refused, no gitlink committed.
10. `--cwd <linked worktree>` with the worktree's own changed file: commits as today.
11. Linked worktree's file named from the main checkout, alone and beside a tracked file of main, with the worktree inside
    main's directory and outside it: refused, reason `other_checkout`, the message says "another checkout of this
    repository", and the printed `--cwd <worktree>` command commits it on the worktree's branch.
12. The reverse: the main checkout's file, and another worktree's file, named from inside a linked worktree: refused, same
    reason. Files of a second repository and of a worktree in one call: reason `other_repository`, each checkout listed
    with its own kind and command.
13. Gitignored file of the same checkout, alone and beside a tracked file: today's results, pinned.
14. A deleted file inside a nested repository: refused. A deleted tracked file of this repository: commits.
15. A symlink in this checkout that points into another one: commits (the link is this checkout's).
16. `--amend --files <foreign>`, with and without a message: refused, HEAD of both unchanged, and the printed command has
    `--amend`, the message only when one was given, and no placeholder. Run the bare one: the other checkout's last commit is
    amended and keeps its message.
17. A path in no repository at all: refused, reason `outside_repository`, no `--cwd` command, nothing staged.
18. Named through a symlinked directory (a link to the parent of the repositories, absolute path): the submodule's own
    directory still commits as a pointer update; a sibling's file is refused, and the printed command holds the real root and
    a plain relative path, with no `..`, and works when run.
19. `--raw`: stdout is the reason code, stderr carries the message, exit 1.
20. No `--files`: unchanged. A `cwd` that is not in a repository: unchanged.
21. `micro commit --files <foreign>`: exit 1, the message carries the `--cwd` command, the marker is kept.

Paths (spawned `aof-tools verify ...`):
22. `verify artifacts` with an absolute path to an existing file in the project and in a sibling: passes.
23. `verify key-links` with absolute `from` and `to`: verified.
24. `verify objective-evidence`: an absolute entry in a SUMMARY's `key_files` reads `exists: true`.
25. Absolute path to a missing file: "File not found", as before. A leading-slash path relative to the project root
    (`/src/a.js`) still resolves under `cwd` when no such absolute file exists.
26. Relative and `../` paths: same output as before (compare the whole JSON).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Multi-repository fixture builders and the ownership module</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs, plugins/aoforge/aoforge/bin/lib/repo-ownership.test.cjs</files>
  <action>
Fixtures first: hand-built factories on top of `upgrade-fixtures.cjs`, each returning realpaths and a shared fake home:
`nestedRepo({ ignored })`, `siblingRepos()`, `submoduleRepo()` (add it with
`git -c protocol.file.allow=always submodule add`), `worktreeOf(repo, name)`, plus `indexState(repo)` returning
`git ls-files -s` and the cached name list for before/after comparison, and a `cleanup()`.

Then `repo-ownership.cjs`, tests first:
```
realAbs(cwd, file):     // absolute, symlinks resolved in every parent, the last component left as named
  p = resolve(cwd, file); dir = dirname(p)
  while dir does not exist: dir = dirname(dir)
  return join(realpath(dir), relative(dir, p))

holderOf(p):            // the checkout directory that holds p; p comes from realAbs, so the result is a real path too
  dir = p if lstat(p) is a real directory, else dirname(p)
  while dir does not exist: dir = dirname(dir)
  walk up from dir until <dir>/.git exists (a file or a directory); return dir, or null at the filesystem root

foreignFiles(cwd, files) -> [{ file, abs, root, kind }]     // empty when every file is this checkout's
  home = holderOf(realpath(cwd)); if null return []
  for each file: abs = realAbs(cwd, file); h = holderOf(abs)
    h === home                                   -> ours (no spawn: the usual case costs nothing)
    h === null                                   -> { kind: 'outside_repository', root: null }
    abs itself is h (another checkout's root) and the parent lists it as a gitlink
      (`git ls-files -s -- <rel>` or `git ls-tree HEAD -- <rel>` starts with 160000)  -> ours
    repoIdentity(h) or repoIdentity(home) null   -> ours (git sees no checkout there: today's behaviour)
    same .checkout                               -> ours
    other .checkout, same .commonDir             -> { kind: 'other_checkout', root: h }
    otherwise                                    -> { kind: 'other_repository', root: h }
```
For the root-directory case, the parent holder is `holderOf(dirname(abs))`; test the gitlink there and only accept it when
that parent is `home`. `abs`, `h`, `home` and `root` are all real paths, so `abs === h` and `relative(root, abs)` are safe:
with an unresolved `abs`, a path through a symlinked directory misses the submodule case and prints `../../..` paths.
Cache holder and identity per directory within one call.

`ownershipRefusal({ message, amend, files, foreign })` returns
`{ committed: false, hash: null, reason, checkouts: [{ root, kind, files, command }], own_files, error }`.
`reason` is `other_repository` when any file has that kind, else `other_checkout`, else `outside_repository`. `command` is
`node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <root> commit [--amend] [<message>] --files <paths relative to root>`, each
argument single-quoted for a POSIX shell (`'` becomes `'\''`), `~` left unquoted. Print `--amend` when the refused call had
it, and leave the message out when none was given: `commit --amend --files ...` is valid. When the refused path is the other
checkout's own root, the relative path is empty: print `.`. For an amend, `error` adds that the command
rewrites the last commit of that other checkout.
`error` says, in this order: nothing was staged or committed; which files live in which checkout, as "another repository" or
"another checkout of this repository"; the command for each; which named files are this checkout's and need their own call.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/repo-ownership.test.cjs passes; the failing run before the module existed is recorded</verify>
  <done>Every layout in tests 1 to 18 has a unit case on `foreignFiles`, including /tmp against /private/tmp on macOS; the same-checkout case spawns no git</done>
  <recovery>If `submodule add` is refused by the local git, build the gitlink with `git update-index --add --cacheinfo 160000,<sha>,sub` and clone the child into `sub`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The commit command refuses before it stages</name>
  <files>plugins/aoforge/aoforge/bin/lib/misc-commit-foreign.test.cjs, plugins/aoforge/aoforge/bin/lib/misc.cjs, plugins/aoforge/aoforge/bin/lib/micro.test.cjs</files>
  <action>
Write tests 1 to 21 in `misc-commit-foreign.test.cjs` (21 in `micro.test.cjs`, beside the existing commit cases) and watch
the refusal cases fail against the current code. Then, in `cmdCommit`, right after `requested`:
```js
if (files && files.length > 0) {
  const { foreignFiles, ownershipRefusal } = require('./repo-ownership.cjs');
  const foreign = foreignFiles(cwd, files);
  if (foreign.length) { /* result; raw -> message on stderr; output(result, raw, result.reason, 1); return; */ }
}
```
Add a short comment naming D-97-09 and why it runs before the ignore filter (a nested gitignored repository or a worktree
under an ignored directory used to be dropped as "ignored" with exit 0). Touch nothing else in the function, and not `cmdCommitMerge`.
Tests 5, 11, 16 and 18 must run the printed command: replace the literal `node ~/.claude/aoforge/bin/aof-tools.cjs` with the test's
`process.execPath` and `TOOLS_PATH`, run it with `sh -c`, then assert the other checkout's HEAD holds the file.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/misc-commit-foreign.test.cjs plugins/aoforge/aoforge/bin/lib/misc-commit.test.cjs plugins/aoforge/aoforge/bin/lib/misc-commit-gate.test.cjs plugins/aoforge/aoforge/bin/lib/micro.test.cjs</verify>
  <done>All 21 cases pass, the existing commit and micro tests pass unchanged, and the index comparison proves nothing was staged in every refusal</done>
  <recovery>If a store-mode or merge test regresses, the check is in the wrong place: it must sit before the filter and return without touching `requested`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Absolute paths in the verify verbs</name>
  <files>plugins/aoforge/aoforge/bin/lib/verify-absolute-paths.test.cjs, plugins/aoforge/aoforge/bin/lib/helpers.cjs, plugins/aoforge/aoforge/bin/lib/verify.cjs, plugins/aoforge/aoforge/bin/lib/objective-evidence.cjs</files>
  <action>
Write tests 22 to 26. Capture the relative-path JSON of test 26 from the current code first, so "as before" is a fact.
Add to `helpers.cjs` and export:
```js
/** A caller-supplied path: an absolute path that exists is used as it is; anything else is joined onto cwd, as before. */
function resolveFrom(cwd, p) {
  return path.isAbsolute(p) && fs.existsSync(p) ? p : path.join(cwd, p);
}
```
Use it at the seven sites in `verify.cjs` and the one in `objective-evidence.cjs` listed above. Keep `link.from || ''`
guards. Reported paths stay as written in the TRD or SUMMARY: only the lookup changes.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/verify-absolute-paths.test.cjs plugins/aoforge/aoforge/bin/lib/mechanical-verbs.test.cjs plugins/aoforge/aoforge/bin/lib/decision-sites-evidence-secrets.test.cjs; rg -n "path\.join\(cwd, (artPath|link\.|summaryPath|file\)|cleanRef|f\))" plugins/aoforge/aoforge/bin/lib/verify.cjs plugins/aoforge/aoforge/bin/lib/objective-evidence.cjs prints nothing</verify>
  <done>Absolute paths resolve in the three verbs, relative output is identical, no supplied-path join is left</done>
  <recovery>If `helpers.cjs`'s export list is pinned by a test, add `resolveFrom` there as a named change.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
1. The four `node --test` commands above pass.
2. By hand in a throwaway pair of repositories in the scratchpad: the evidence cases of OBJECTIVE.md (nested ignored alone,
   nested ignored beside a tracked file, sibling beside `main.go`, a worktree's file from main) now exit 1 and `git status --short` shows nothing staged.
3. `node --test plugins/aoforge/aoforge/bin/lib/regex-escape.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs` passes.
The full suite runs in 97-05 and at the objective gate.
</verification>

<success_criteria>
- PRG-01: refusal with exit 1, nothing staged, checkout named, working `--cwd` command, for a nested-ignored repository, a
  sibling repository and a linked worktree.
- PRG-02: absolute paths resolve in `verify artifacts`, `verify key-links` and `verify objective-evidence`.
- PRG-07: ignored paths, a worktree's own files, submodule pointers and calls without `--files` behave as before.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-01-SUMMARY.md`. Name any existing
test that changed because it named another checkout's file.
</output>
