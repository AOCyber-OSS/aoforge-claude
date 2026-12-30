---
objective: 97-cross-project-links-and-program-status
job: "01"
subsystem: cli
tags: [node, git, commit, verify]
requires: []
provides:
  - "aof-tools commit refuses the whole call when a named file lives in another checkout"
  - "repo-ownership.cjs: foreignFiles(cwd, files) and ownershipRefusal(...)"
  - "verify artifacts, key-links, objective-evidence, references and verify-summary resolve absolute paths"
  - "multi-repo-fixtures.cjs: nested, sibling, submodule and linked-worktree layouts for tests"
affects: [commit, micro, verify, 97-04, 97-05]
tech-stack:
  added: []
  patterns: ["the top level of the working tree decides who owns a file; repository identity only picks the wording"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/repo-ownership.cjs
    - plugins/aoforge/aoforge/bin/lib/repo-ownership.test.cjs
    - plugins/aoforge/aoforge/bin/lib/misc-commit-foreign.test.cjs
    - plugins/aoforge/aoforge/bin/lib/verify-absolute-paths.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/misc.cjs
    - plugins/aoforge/aoforge/bin/lib/micro.test.cjs
    - plugins/aoforge/aoforge/bin/lib/helpers.cjs
    - plugins/aoforge/aoforge/bin/lib/verify.cjs
    - plugins/aoforge/aoforge/bin/lib/objective-evidence.cjs
key-decisions:
  - "The ownership check uses the native realpath: it returns the letter case on disk, as git does, so another spelling of the same directory is not taken for another checkout"
  - "A path in no repository is listed in `checkouts` with root and command null: the JSON result then accounts for every named file"
requirements-completed: [PRG-01, PRG-02]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 14min
completed: 2026-12-29
tokens_input: 4711892
tokens_output: 68560
tokens_cache_read: 4504012
tokens_cache_write: 207822
token_model: "claude-opus-5-6"
tokens_source: "live"
---

# Objective 97 TRD 01: Refuse files of another checkout; resolve absolute paths Summary

**`aof-tools commit` now exits 1 with nothing staged when any named file lives in another checkout, names that checkout and prints the `--cwd` command that commits it there; the verify verbs find files named by an absolute path.**

## Performance
- Started 2026-12-30T03:33Z, about 14 minutes; 3 tasks, 6 code and test commits, 10 code and test files.

## Progress
- [x] Task 1: Multi-repository fixture builders and the ownership module — 29fee54d (RED), b669bf7b
- [x] Task 2: The commit command refuses before it stages — d46f026e (RED), 14a9c466
- [x] Task 3: Absolute paths in the verify verbs — c28dc879 (RED), 3dab5795

## Accomplishments
- `foreignFiles(cwd, files)` finds the checkout that holds each named file (nearest `.git` above its real path) and reports `other_repository`, `other_checkout` or `outside_repository`. When every file is this checkout's it starts no git process.
- A submodule's own directory stays an ordinary commit (a pointer update); a file inside it, or a nested repository's directory with no gitlink, is refused.
- `cmdCommit` runs the check right after the requested list is known: before the ignore filter, the store gate and any `git add`, and for `--amend --files` too. JSON result: `reason`, `checkouts` (root, kind, files, command), `own_files`, `error`. With `--raw` the reason code goes to stdout and the message to stderr.
- The printed command holds real paths, one single-quoted shell word per argument, keeps `--amend`, and leaves the message out when none was given. The tests run it as printed for a sibling, a worktree inside and outside main's directory, a bare amend and a path through a symlinked directory.
- `micro commit` needed no code change: it exits 1 with the same message and keeps its marker.
- `resolveFrom(cwd, p)` in `helpers.cjs` replaces `path.join(cwd, p)` at the seven supplied-path joins in `verify.cjs` and the one in `objective-evidence.cjs`. Reported paths stay as written.

The refusal, for a nested ignored file named beside a tracked one:

```
Nothing was staged or committed: a commit takes only files of the checkout it runs in.
  ui/w.txt is in another repository: <workspace>/app/ui
Commit them where they live:
  node ~/.claude/aoforge/bin/aof-tools.cjs --cwd '<workspace>/app/ui' commit 'feat: x' --files 'w.txt'
This checkout's own files need their own call: pkg/p
```

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures and ownership module | `node --test repo-ownership.test.cjs` (35 pass, 0 fail, 0 skipped) | 0 | PASS |
| 2: Commit refuses before it stages | `node --test misc-commit-foreign.test.cjs misc-commit.test.cjs misc-commit-gate.test.cjs micro.test.cjs` (26 + 29 + 31 + 57 = 143 pass, 0 fail, 0 skipped) | 0 | PASS |
| 3: Absolute paths | `node --test verify-absolute-paths.test.cjs mechanical-verbs.test.cjs decision-sites-evidence-secrets.test.cjs` (11 + 27 + 27 = 65 pass, 0 fail, 0 skipped) | 0 | PASS |
| 3: No supplied-path join left | the TRD's `rg` over `verify.cjs` and `objective-evidence.cjs` prints nothing | 1 (no match) | PASS |

Test paths are under `plugins/aoforge/aoforge/bin/lib/`.

## Task Commits

| Task | Commits |
|---|---|
| 1 | 29fee54d `test(97-01)` (RED), b669bf7b `feat(97-01)` (GREEN) |
| 2 | d46f026e `test(97-01)` (RED), 14a9c466 `feat(97-01)` (GREEN) |
| 3 | c28dc879 `test(97-01)` (RED), 3dab5795 `feat(97-01)` (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | - | not_available: the full suite was not run here; the plan runs it once in 97-05 and at the objective gate |
| repo guards | `node --test regex-escape.repo.test.cjs rename-guard.repo.test.cjs` (6 + 25 pass) | 0 | PASS |

Neighbours, also green: 282 tests in 16 files that commit named files or use `exec-context` (run after task 2, before the `resolveFrom` change); 189 in the helper tests and repository guards; 329 in `aof-tools.test.cjs`, the adopt migration tests and `estimate-cli.test.cjs`.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 1 | `node --test repo-ownership.test.cjs` (module not found) | 1 | FAIL (correct) |
| GREEN 1 | same, 35 pass | 0 | PASS (correct) |
| RED 2 | `node --test misc-commit-foreign.test.cjs micro.test.cjs` (22 of 83 fail: every refusal; the "unchanged" cases 10, 13, 15 and 20 pass) | 1 | FAIL (correct) |
| GREEN 2 | the four commit files, 143 pass | 0 | PASS (correct) |
| RED 3 | `node --test verify-absolute-paths.test.cjs` (22, 23, 24 and both 27 fail; 25 and 26 pass on the old code) | 1 | FAIL (correct) |
| GREEN 3 | the three verify files, 65 pass | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 truths, by the spawned tests and by hand
- By hand, in throwaway repositories: the nested ignored file alone and beside a tracked file, the sibling beside `main.go`, and a worktree's file from main alone and beside a tracked file. All exit 1; `git diff --cached --name-only` is empty and no commit was added.
- Gate failures: None (the full suite is still to run, see above)

## Files Created/Modified
- `repo-ownership.cjs`: which named files live in another checkout, and the refusal result
- `misc.cjs`: the check in `cmdCommit`, nothing else
- `helpers.cjs`: `resolveFrom`, exported
- `verify.cjs`, `objective-evidence.cjs`: `resolveFrom` at the supplied-path joins
- `__fixtures__/multi-repo-fixtures.cjs` and three new test files; one new test (R-6) in `micro.test.cjs`

## Decisions Made
- Native realpath in the ownership check, because the plain one keeps the letter case as typed and git reports the case on disk. On a case-insensitive disk that would refuse a submodule's directory named with another case in its parent path.
- A named path in no repository appears in `checkouts` with `root` and `command` null.
- A file whose name starts with a dash is printed as `./-name`, so the command does not read it as a flag.

## Deviations from Plan
- **Tests beyond the list:** `verify-summary` and `verify references` (labelled 27) use the same join and are in the TRD's site list, but had no numbered test. Also added: submodule edge cases, a broken `.git`, a subdirectory `cwd` and letter case.
- **PRG-07 left open.** `trd finalize` would tick every requirement the TRD names, and PRG-07 also needs the full suite, which runs in 97-05. State was recorded with the single `state`, `roadmap` and `requirements` verbs instead, ticking PRG-01 and PRG-02 only.
- **No existing test changed.** None named another checkout's file; `micro.test.cjs` only gained R-6.
- No file outside `files_modified` was touched, apart from planning files.

## Issues Encountered
- The first literal for test 26 lacked the `unchecked: 0` key that `verify key-links` already prints. It was corrected against the unchanged code before the RED commit.

## User Setup Required
None

## Next Objective Readiness
- 97-05 documents the refusal and the absolute paths. The built-in help for `commit` (`help.cjs`, 97-02's file) does not mention the refusal yet.
- The installed runtime does not have this change until the next release.

## Self-Check: PASSED
- All 5 created files and the 6 commits exist on the branch; the listed test files pass on the final code.
