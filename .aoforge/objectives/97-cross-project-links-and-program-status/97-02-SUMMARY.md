---
objective: 97-cross-project-links-and-program-status
job: "02"
subsystem: org-awareness
tags: [node, cli, registry, sibling-scan]
requires: []
provides: ["a per-machine project registry and the projects command", "sibling scanning from the registry, then the configured paths"]
affects: [org-awareness, planning]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/project-registry.cjs
    - plugins/aoforge/aoforge/bin/lib/project-registry.test.cjs
    - plugins/aoforge/aoforge/bin/lib/projects-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/projects-cli.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/org-awareness.cjs
    - plugins/aoforge/aoforge/bin/lib/org-awareness.test.cjs
    - plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/org-awareness-cli.test.cjs
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
key-decisions:
  - "The registry stores the main checkout; a repository whose git directory is not <checkout>/.git (a submodule) stores its own checkout, because no main checkout can be derived"
  - "A registry that is not exactly version 1 with absolute paths is refused as a whole by list, add and remove, and is only a warning during a scan"
  - "The current project is excluded by real path of both cwd and its main checkout, so a linked worktree and a symlink are covered"
requirements-completed: [PRG-03, PRG-07]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 12min
completed: 2026-12-29
tokens_input: 5963705
tokens_output: 65888
tokens_cache_read: 5732966
tokens_cache_write: 230667
token_model: "claude-opus-5-6"
tokens_source: "live"
---

# Objective 97 TRD 02: A per-machine project registry that sibling scanning uses Summary

**`aof-tools projects` keeps a per-machine name-to-path list, and sibling scans read it first, then `awareness.sibling_repos`; with neither they say so and name the command, instead of walking `~/Source`.**

## Performance

- Duration: about 12 min (2026-12-30 03:33Z to 03:45Z)
- Tasks: 3 of 3; files: 4 created, 8 modified

## Progress
- [x] Task 1: The registry file — 754195d6
- [x] Task 2: The projects command — 4535968c
- [x] Task 3: Sibling scanning uses the registry, then configured paths, or says it has neither — b19d5636

## Accomplishments

- `projects list [--json]`, `projects add [<name>] <path>` and `projects remove <name>` over
  `~/.claude/aoforge/projects.json` (`AOFORGE_PROJECTS_FILE` moves it). Written through a temp file beside the target;
  unknown keys survive; a file that cannot be parsed is never overwritten.
- `scan-siblings`, `considerations` and `planning sibling-trd-scan` take registered projects first, then configured paths,
  each project once by real path. The current project is never listed, also from a subdirectory or a linked worktree.
- With neither source: `configured: false`, one warning that names both ways to add a project, and a line in the
  considerations section that says so.
- The library scan takes its config key, then a registered project named like the default path's last segment. It still
  falls back to its old default path when nothing names another.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: The registry file | `node --test project-registry.test.cjs` | 0 | PASS (32 of 32) |
| 2: The projects command | `node --test projects-cli.test.cjs` | 0 | PASS (11 of 11) |
| 2: Command guards | `node --test flag-spec.repo.test.cjs dispatch-completeness.test.cjs` | 0 | PASS (21 of 21) |
| 2: Every test file naming the command tables | `node --test $(rg -l "FLAG_SPEC\|flag-guard-fixtures\|COMMANDS" ...)` | 0 | PASS (700 of 700) |
| 3: Sibling scanning | `node --test org-awareness.test.cjs org-awareness-cli.test.cjs projects-cli.test.cjs` | 0 | PASS (165 tests: 159 pass, 0 fail, 6 skipped) |

Per file: org-awareness 134 pass and 6 skipped (gated on `FS_INTEGRATION` or `GH_INTEGRATION`), org-awareness-cli 14 pass.
With `FS_INTEGRATION=1`, org-awareness is 138 pass, 0 fail, 2 skipped.

## Task Commits

| Task | RED (test) | GREEN (feat) |
|---|---|---|
| 1: The registry file | 3a6b5585 | 754195d6 |
| 2: The projects command | 55fe7a5d | 4535968c |
| 3: Sibling scanning | f1949344 | b19d5636, then c9a0cec0 (test isolation) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| full suite | `npm test` | - | not run here: the plan runs it once, in 97-05 |
| scoped and neighbours | `node --test` over the four files of this TRD, dup-detect, project-hygiene, exec-context, initiatives-cli, help, flag guards, dispatch, compat-entry, reconcile, rename, doc-refs, regex-escape, stack-neutrality, planning-writes, context-budget, legacy-layout-guard and the Flutter pack's awareness test | 0 | PASS (665 tests: 658 pass, 0 fail, 7 skipped) |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| T1 RED | `node --test project-registry.test.cjs` | 1 | FAIL: module not found (the file failed as a whole) |
| T1 GREEN | same | 0 | PASS (32) |
| T2 RED | `node --test projects-cli.test.cjs` | 1 | FAIL: 11 of 11, `Unknown command: projects` |
| T2 GREEN | same | 0 | PASS (11) |
| T3 RED | `node --test org-awareness.test.cjs org-awareness-cli.test.cjs` | 1 | FAIL: 20 of 154, all new or named in the plan |
| T3 GREEN | same plus projects-cli | 0 | PASS (159, 6 skipped) |

- Test 11 (configured paths only, the whole result spelled out) passed before the scan code changed and after it: that is
  the evidence for PRG-07's half in this TRD.
- Removing `self_root` from the exclusion makes tests 14 and SR3 fail, so the linked-worktree case is really tested.

## Older tests that changed, and why

All in `org-awareness.test.cjs`, all named in the plan; every other older test passes unchanged.

| Test | Change |
|---|---|
| D1 | was the default directory walk; now the same `.git` and `.aoforge/` checks on registered projects |
| S3 | was "the default root is missing"; now "neither source": empty, `configured: false`, the exact warning |
| ST1 | the warning text got longer; it still starts with `no sibling repos configured` |
| I1 (two tests, behind `FS_INTEGRATION`) | were real walks of the default directory; now assert that nothing is walked |
| EX1 | 23 exports became 22: the unused `DEFAULT_SIBLING_GLOB` is deleted |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4 of 4
- Gate failures: none in what was run; the full suite is open until 97-05
- By hand with a scratch home: `projects add`, `projects list`, `considerations 97`, `projects remove`, `considerations 97`
  again. The last one prints `_(no sibling projects configured: aof-tools projects add <path>)_`.
- No test reads or creates this machine's own registry. The older org-awareness tests spawn the CLI with the caller's
  HOME, so both test files now point `AOFORGE_PROJECTS_FILE` at a path that does not exist. Checked with an unreadable
  registry in the caller's home: same counts.

## Files Created/Modified

- `project-registry.cjs`: `registryFile`, `readRegistry`, `addProject`, `removeProject`, `mainCheckout`
- `projects-cli.cjs`: `runProjectsCli`; arguments are checked before the registry is read
- `org-awareness.cjs`: `_discoverSiblings` over the two sources, `configured`, the renderer line, the library path
- `org-awareness-cli.cjs`: `siblingSources` and `siblingTrdScan`; source warnings go in front of the scan's own
- `aof-tools.cjs`: `case 'projects'`; `planning sibling-trd-scan` no longer reads the config by hand
- `help.cjs`, `flag-spec.cjs`, `flag-guard-fixtures.cjs`: one entry each

## Decisions Made

See `key-decisions`. Also: names keep the spelling they were first stored with, and an update by another spelling changes
only the path.

## Deviations from Plan

Three small additions inside the listed files, no change of behaviour the plan describes:

1. `project-registry.cjs` also exports `mainCheckout(dir)`, and `siblingSources` uses it for `self_root` instead of
   `repoIdentity(cwd)?.mainRoot`. The two are equal except for a submodule, where `mainRoot` is a directory inside the
   parent's `.git`. Test 2e covers it.
2. `planning sibling-trd-scan` calls `siblingTrdScan(cwd, id)` in `org-awareness-cli.cjs`, which calls `siblingSources(cwd)`
   and adds its warnings, so the merge of warnings is written once.
3. One line at the top of the two org-awareness test files sets `AOFORGE_PROJECTS_FILE` (see Post-TRD Verification). No
   older test body changed for it.

## Issues Encountered

The missing test isolation above was found after the SUMMARY was first posted, so it was posted a second time with the
corrected statement.

## User Setup Required

None. A machine that relied on the old directory walk registers its projects once: `aof-tools projects add <path>`.

## Next Objective Readiness

- 97-05 documents the command: `docs/AOF-TOOLS-REFERENCE.md`, `CLAUDE.md`, the user guide, the changelog and the site data.
  No guard failed for the missing text.
- `projects` counts as a writing command, so in a project that has only the pre-rename planning directory it is refused
  with the usual message, `list` included. It is not on the exemption list, which this TRD does not own.
- PRG-07 also names the full suite, which 97-05 runs; this TRD delivers only its no-registry half.

## Self-Check: PASSED

The four created files exist, the seven task commits are on the branch, and the worktree was clean after each commit.
