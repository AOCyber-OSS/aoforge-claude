---
objective: 84-review-foundations
trd: "05"
subsystem: review
tags: [tree-sitter, wasm, vendoring, integrity, provenance]
requires: []
provides:
  - "bin/vendor/tree-sitter/: web-tree-sitter 0.27.1 (.cjs + .wasm) and the official go, javascript, python, typescript and tsx grammar WASMs with their tags queries and licences, content-addressed and pinned by sha256 in VENDOR.json"
  - "lib/review/vendor.cjs: VENDOR_DIR, MANIFEST, sha256, contentName, readVendor, verifyVendor, localPathHits, listFiles"
  - "lib/review/tree-sitter.cjs: grammarForPath, loadParser, languageFor, parseFile, tagsQuery over the vendored runtime"
  - "scripts/vendor-tree-sitter.cjs: SOURCES, planCommands, tarballName, integrityOf, stringifyVendor, main (the re-vendoring procedure and provenance)"
  - "lib/review/vendor.repo.test.cjs: the CI guard that recomputes every vendored sha256 and pins package.json to one dependency"
affects: [84-06, 84-07, 84-09, 87, 90]
tech-stack:
  added: ["web-tree-sitter 0.27.1 (vendored file, not an npm dependency)", "tree-sitter-go 0.25.0, tree-sitter-javascript 0.25.0, tree-sitter-python 0.25.0, tree-sitter-typescript 0.23.2 grammar WASMs (vendored files)"]
  patterns:
    - "Content-addressed vendored data: grammars/, queries/ and licenses/ files are named <first 16 hex of sha256>.<ext>, so no file name names a language and identical licences collapse into one file"
    - "A collapsed file lists every source it came from: source, integrity and from become parallel arrays"
    - "Stage, verify, then sync: the script builds <work>/out, runs verifyVendor on it, then rewrites the vendor dir from it and verifies again"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/vendor.cjs
    - plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/tree-sitter.cjs
    - plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/web-tree-sitter.cjs
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/web-tree-sitter.wasm
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/grammars/ (5 files)
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/queries/ (4 files)
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/licenses/ (4 files)
    - scripts/vendor-tree-sitter.cjs
    - scripts/vendor-tree-sitter.test.cjs
  modified: []
key-decisions:
  - "A licence text shared by several packages (tree-sitter-go and tree-sitter-javascript ship the same LICENSE) is one content-addressed file whose source, integrity and from are parallel arrays; verifyVendor checks the arrays line up"
  - "verifyVendor checks a content-addressed name against the LISTED sha256 and the bytes against it separately, so a one-byte change is exactly one problem (sha mismatch), not two; it also requires npm sources to be pinned to x.y.z and to carry integrity and from"
  - "The script loads grammars and compiles tags queries with the web-tree-sitter COPY in <work>/out (a directory it creates and fills), never from inside an extracted tarball, and checks each tarball's sha512 against npm view dist.integrity and its package.json name, version and licence"
  - "The typescript package's own tags query compiles standalone for both typescript and tsx, so both carry tags with a tags_note: upstream pairs it with tree-sitter-javascript's tags query (vendored as the javascript grammar's tags); concatenating them would create a file that is in no tarball"
  - "main() is async (Parser.init is), so the script test awaits it; the CLI entry sets process.exitCode from the resolved code"
# FND-06's first half (runtime and official grammars); 84-06 adds the self-built grammar
requirements-completed: [FND-06]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 24min
completed: 2026-12-22
tokens_input: 19929725
tokens_output: 104799
tokens_cache_read: 19683008
tokens_cache_write: 246469
token_model: "claude-opus-5-5"
tokens_source: "live"
---

# Objective 84 TRD 05: Vendored web-tree-sitter runtime and official grammars Summary

**web-tree-sitter 0.27.1 and five official grammar WASMs vendored byte for byte under bin/vendor/tree-sitter/ with content-addressed names, sha256 and npm provenance in VENDOR.json, a CI guard that recomputes every hash, a reproducible re-vendoring script, and a language-neutral loader that parses every sample without an error node**

## Performance

- Duration: about 24 min (2026-12-22T18:09:30Z to 18:33Z; the full suite took 8.4 min of it)
- Tasks: 3/3, 6 commits (RED + GREEN per task)
- Files: 23 created (16 under bin/vendor/tree-sitter: VENDOR.json, the runtime pair, 5 grammars, 4 queries, 4 licences; 5 modules/tests under lib/review; the script and its test), 0 modified
- Vendored size: `du -sh plugins/aoforge/aoforge/bin/vendor` = 4.2M (4,333,532 bytes in 15 files)

## Progress
- [x] Task 1: vendor integrity rules (lib/review/vendor.cjs) — 16dd1161
- [x] Task 2: the re-vendoring script, then vendor the runtime and official grammars — 936984d4
- [x] Task 3: the loader (lib/review/tree-sitter.cjs) — 5dd21f4e

## Accomplishments

- `bin/vendor/tree-sitter/` holds the runtime pair, 5 grammars, 4 tags queries (typescript and tsx share one) and 4 licences (go and javascript share one): 15 files, each listed with sha256, role, source, tarball integrity, in-tarball path, licence and licence file. Every file was cross-checked against an independent `npm pack` download (identical sha256).
- `verifyVendor` (repo test case 8) recomputes every hash and fails on an unlisted, missing or altered file, a wrong content name, a missing source/licence/licence file, an unpinned npm source, an extension claimed twice, a bad tags reference, or a local home path in VENDOR.json or a `built: true` file.
- Re-running the script into a second scratch vendor dir reproduced the committed directory byte for byte (`diff -r` empty), the property 84-06 relies on.
- The loader resolves the runtime .wasm next to the vendored module; a copy of `bin/lib/review/` + `bin/vendor/` in an unrelated directory (the mirror layout) parsed a sample and verified clean.

### VENDOR.json shape

```json
{
  "schema": 1,
  "about": "...",
  "files": {
    "<posix path relative to bin/vendor/tree-sitter>": {
      "sha256": "<64 hex>",
      "role": "runtime | grammar | query | license",
      "source": "npm:<name>@<x.y.z>  (or a list, for a collapsed licence)",
      "integrity": "sha512-...  (npm sources; parallel list when source is a list)",
      "from": "package/<path inside the tarball>  (npm sources; parallel list when source is a list)",
      "license": "MIT",
      "license_file": "licenses/<sha16>.txt",
      "language": "grammar only: lowercase token",
      "extensions": ["grammar only: .ext, one grammar per extension"],
      "tags": "grammar only: queries/<sha16>.scm or null",
      "tags_note": "optional",
      "built": "optional true (84-06's self-built grammar)",
      "build": "optional build record"
    }
  }
}
```

Keys are sorted at every depth, two-space indent, trailing newline (`stringifyVendor`).

### SOURCES table (scripts/vendor-tree-sitter.cjs)

| Spec | Licence (in tarball) | Files taken | Language: extensions | Tags |
|---|---|---|---|---|
| web-tree-sitter@0.27.1 | MIT (package/LICENSE) | package/web-tree-sitter.cjs, package/web-tree-sitter.wasm | runtime | - |
| tree-sitter-go@0.25.0 | MIT (package/LICENSE) | package/tree-sitter-go.wasm | go: .go | package/queries/tags.scm |
| tree-sitter-javascript@0.25.0 | MIT (package/LICENSE) | package/tree-sitter-javascript.wasm | javascript: .js .mjs .cjs .jsx | package/queries/tags.scm |
| tree-sitter-python@0.25.0 | MIT (package/LICENSE) | package/tree-sitter-python.wasm | python: .py | package/queries/tags.scm |
| tree-sitter-typescript@0.23.2 | MIT (package/LICENSE) | package/tree-sitter-typescript.wasm, package/tree-sitter-tsx.wasm | typescript: .ts .mts .cts; tsx: .tsx | package/queries/tags.scm (both, with tags_note) |

Every in-tarball path was confirmed with `tar -tzf` on the pinned tarball before it went into SOURCES.

### tags_note

All five tags queries compile standalone; no grammar has `tags: null`. typescript and tsx carry this note: "upstream's tree-sitter.json pairs this query with tree-sitter-javascript's queries/tags.scm (the javascript grammar's tags here); on its own it captures signatures, abstract classes, interfaces and modules". Objective 87 should run the javascript tags query as well on typescript/tsx files if it needs function and class declarations from the tags query.

### Re-vendoring command (for 84-06 and 84-09)

```bash
node scripts/vendor-tree-sitter.cjs --dry-run                       # print the plan, no network
node scripts/vendor-tree-sitter.cjs --work "$(mktemp -d)/vendor-work"
git status plugins/aoforge/aoforge/bin/vendor/tree-sitter/
```

`--vendor-dir <dir>` writes elsewhere (used here to prove reproducibility: `diff -r` against the committed dir was empty). `--work` must be new or empty. The script exits 1 on any verifyVendor problem.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: vendor integrity rules | `node --test plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs` | 0 (15/15) | PASS |
| 2: script + vendoring | `node --test scripts/vendor-tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/reconcile-guard.repo.test.cjs`; `git diff --exit-code package.json` | 0 (74/74); 0 | PASS |
| 3: loader | `node --test plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs` | 0 (17/17) | PASS |

rename-guard and reconcile-guard were re-run after the Task 2 commit, when the vendored files were tracked (the rename guard scans tracked files only): 55/55.

## Task Commits

| Task | Phase | Hash | Message |
|---|---|---|---|
| 1 | RED | cf09225b | test(84-05): failing tests for vendor integrity rules |
| 1 | GREEN | 16dd1161 | feat(84-05): vendor integrity rules |
| 2 | RED | 84eb6f2a | test(84-05): failing vendor repo guard and script plan test |
| 2 | GREEN | 936984d4 | feat(84-05): vendor web-tree-sitter 0.27.1 and official grammar WASMs |
| 3 | RED | 8746af11 | test(84-05): failing loader tests over the vendored grammars |
| 3 | GREEN | 5dd21f4e | feat(84-05): tree-sitter loader over the vendored runtime |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs scripts/vendor-tree-sitter.test.cjs` | 0 | PASS |
| test (full) | `npm test` (run as `npm --prefix <worktree> test`) | 1 (15018 tests: 14903 pass, 14 fail, 101 skipped) | FAIL, none in this TRD's files (see below) |

The 14 full-suite failures, each checked:

| File | Failures | Cause | Evidence |
|---|---|---|---|
| bin/aoforge-watch.test.cjs | 5 | environment: this worktree has no node_modules, so node-pty is missing and the foreground daemon never writes its pid file | `NODE_PATH=<main checkout>/node_modules node --test .../aoforge-watch.test.cjs` on this tree: 35/35 pass |
| bin/handoff-e2e.test.cjs | 6 | same (daemon pipeline needs node-pty) | same NODE_PATH run on this tree: 13/13 pass |
| bin/lib/watcher-shell.test.cjs | 1 (W-3, fish) | environment: the spawned `fish` shell hung (the runner has no test timeout); I killed the hung `fish`, and W-3 then failed | unrelated to any file here; a parallel session was investigating the same W-3 hang |
| bin/lib/stack-drafter-fleet.test.cjs | 1 (trades) | environment: reads another repository on this machine (its committed STACK.md says `npx vitest --run`, the draft says `npm test`) | unrelated to any file here |
| bin/lib/roadmap-reconcile.test.cjs | 1 (E2E1) | this TRD in flight: the 84-05 SUMMARY checkpoint existed while the ROADMAP line was still `[ ]` | `trd finalize` (roadmap update-job-progress) ticks the 84-05 line after this SUMMARY is posted; E2E1 is re-run then and its result goes in the executor's return |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| T1 RED | `node --test plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs` | 1 (Cannot find module './vendor.cjs') | FAIL (correct) |
| T1 GREEN | same | 0 (15 pass) | PASS (correct) |
| T2 RED | `node --test scripts/vendor-tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs` | 1 (no script; no vendor dir: cases 8, 9, 11 fail, 10 passes as the unchanged invariant) | FAIL (correct) |
| T2 GREEN | Task 2 verify command | 0 (74 pass) | PASS (correct) |
| T3 RED | `node --test plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs` | 1 (Cannot find module './tree-sitter.cjs') | FAIL (correct) |
| T3 GREEN | Task 3 verify command | 0 (17 pass) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 1 (the first script run stopped on a missing `queries/` directory in the staging dir; fixed, re-run into a fresh work dir)
- Must-haves verified: 6/6 (vendored byte for byte from pinned tarballs; VENDOR.json provenance and the hash-recomputing repo test; content-addressed names; package.json unchanged with one dependency; every grammar loads and parses its sample without an error node and every tags query captures a definition; the script rebuilds the directory reproducibly)
- `git diff --exit-code package.json`: exit 0
- `rg -n '/Users/|/var/folders' .../VENDOR.json`: no output
- Gate failures: the full `npm test` exits 1 on 14 tests outside this TRD's files, all environmental or this TRD's own in-flight ROADMAP state (table under Validation Gate Results). Every test this TRD added passes in the full run (vendor 15, vendor.repo 5, tree-sitter 10, script 7).

## TDD Exceptions

- Task 2, `main()`'s network orchestration (the TRD's own `TDD-EXCEPTION` marker): a one-off vendoring procedure; its rules are vendor.cjs (Task 1, tested), its plan is case 7, and its output is checked by vendor.repo.test.cjs, written first. Its pure parts (planCommands, tarballName, integrityOf, stringifyVendor, the --dry-run and refusal paths) are tested.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/review/vendor.cjs` — the integrity rules (fs, path, crypto only)
- `plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs` — cases 1-6 plus collapsed-licence, pinned-source and unreadable-manifest cases, on hand-built fixtures
- `plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs` — cases 8-11 plus a coverage check
- `plugins/aoforge/aoforge/bin/lib/review/tree-sitter.cjs` — the loader (path, fs, ./vendor.cjs, the vendored runtime; names no language)
- `plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs` — cases 12-16 plus the require/no-language check
- `plugins/aoforge/aoforge/bin/vendor/tree-sitter/` — VENDOR.json, web-tree-sitter.cjs, web-tree-sitter.wasm, grammars/ (5), queries/ (4), licenses/ (4)
- `scripts/vendor-tree-sitter.cjs`, `scripts/vendor-tree-sitter.test.cjs` — the re-vendoring procedure and its plan test

## Decisions Made

See key-decisions in the frontmatter. In short: collapsed licences list every source; content names are checked against the listed hash; the script runs only its own staged copy of the runtime; typescript/tsx keep their own (standalone-compiling) tags query with a note about upstream's pairing.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Staging dir lacked queries/ on the first script run**
- **Found during:** Task 2
- **Issue:** `compileTags` wrote the first compiled query to `<work>/out/queries/` before the directory existed (ENOENT); nothing had been written to the vendor dir yet (the script stages and verifies first).
- **Fix:** write the query through `writeOut`, which creates parent directories; re-ran into a new empty work dir.
- **Files modified:** scripts/vendor-tree-sitter.cjs
- **Commit:** 936984d4

**2. [Rule 3 - Blocking] main() is async**
- **Found during:** Task 2
- **Issue:** `Parser.init` and `Language.load` are async, so `main` resolves to the exit code; the two RED script tests called it synchronously.
- **Fix:** the two tests `await main(...)`; their assertions are unchanged.
- **Files modified:** scripts/vendor-tree-sitter.test.cjs
- **Commit:** 936984d4

### Additions beyond the test list (no behaviour removed)

- `verifyVendor` also checks role-to-directory placement, pinned npm specs, and that npm sources carry integrity and from; `vendor.cjs` also exports `MANIFEST` and `listFiles` (the script reuses the walk).
- The script checks each tarball's sha512 against `npm view dist.integrity` and its package.json name, version and licence, and has a `--vendor-dir` option (used for the reproducibility check).

No guard exemption was needed: no vendored file trips stack-neutrality, rename-guard or reconcile-guard, so `stack-neutrality.repo.test.cjs` is unchanged (left to 84-06).

## Issues Encountered

- The full suite stalled on watcher-shell.test.cjs W-3: a `fish` shell it spawns hung, and the runner has no test timeout. While finding the stalled process I first killed a hung `fish` that belonged to ANOTHER session's `npm test` (a parallel run of the same command; I mistook its process tree for mine). That `fish` had been hung for 8 minutes, so the effect on that run was W-3 failing instead of hanging. I then killed the `fish` under my own run, and the suite finished.
- This worktree has no node_modules (no `npm install`, by design), so node-pty-backed daemon tests fail here and pass with the main checkout's node_modules on NODE_PATH. A worktree-based full run will always show these 11 failures.

## User Setup Required

None.

## Next Objective Readiness

- 84-06 adds the self-built grammar as a new SOURCES kind (`git-build`): its entry needs `built: true`, a `build` record, a licence file, and no `/Users/<name>` or `/home/<name>` in the WASM or VENDOR.json (verifyVendor enforces it). It must add a SAMPLES entry to tree-sitter.test.cjs (case 12 fails otherwise). vendor.repo.test.cjs asserts at least five grammars, not exactly five, so it needs no change.
- 84-07's boundary guard can see the literal `require('../../vendor/tree-sitter/web-tree-sitter.cjs')` in tree-sitter.cjs; both review modules require only built-ins, ./vendor.cjs and the vendored runtime.
- Objective 87: for typescript/tsx, consider also running the javascript tags query (see tags_note).

## Self-Check: PASSED

- FOUND: vendor.cjs, vendor.test.cjs, vendor.repo.test.cjs, tree-sitter.cjs, tree-sitter.test.cjs (bin/lib/review/); VENDOR.json, web-tree-sitter.cjs, web-tree-sitter.wasm and the 13 content-named files (bin/vendor/tree-sitter/, verifyVendor clean); scripts/vendor-tree-sitter.cjs and its test
- FOUND commits: cf09225b, 16dd1161, 84eb6f2a, 936984d4, 8746af11, 5dd21f4e (`git log --oneline 8e2dda45..HEAD`)
- package.json unchanged (`git diff --exit-code package.json` exit 0)
