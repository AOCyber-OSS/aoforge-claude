---
objective: 84-review-foundations
job: "06"
subsystem: review
tags: [tree-sitter, wasm, vendoring, dart, stack-neutrality, provenance]
requires:
  - objective: 84-review-foundations
    provides: "84-05: the vendored runtime, official grammars, VENDOR.json shape, verifyVendor and the vendoring script"
provides:
  - "bin/vendor/tree-sitter/grammars/8b032514cf8faf5c.wasm: a Dart grammar built from UserNobody14/tree-sitter-dart at commit 0038280b774b65c1b89ba7fec50624d8baed9fe1 with tree-sitter-cli 0.27.1 (wasi-sdk 34.0), with its tags query and licence, built: true in VENDOR.json"
  - "scripts/vendor-tree-sitter.cjs: a git-build source kind (clone, checkout, rev-parse check, generate, build under a neutral HOME and an env allowlist), refusing any local home path in the built bytes"
  - "stack-neutrality.repo.test.cjs: pathOffenders and a path rule over every scanned core file path, plus two data ALLOW entries for the vendored Dart grammar"
affects: [84-07, 84-09, 87, 90]
tech-stack:
  added: ["a self-built tree-sitter Dart grammar WASM (vendored file, not an npm dependency); tree-sitter-cli 0.27.1 is fetched by npx at build time only"]
  patterns:
    - "A build record in VENDOR.json holds relative commands, the tool pin, the platform and the wasi-sdk version, never a machine path"
    - "A git-build runs under HOME=<work>/home with an env of PATH, HOME, npm_config_cache and GIT_TERMINAL_PROMPT only, with the toolchain cache copied in"
    - "Stack neutrality scans file paths as well as contents: vendored data is content-addressed, so no core file name names a stack"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/grammars/8b032514cf8faf5c.wasm
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/queries/8fe038cc09d04289.scm
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/licenses/d270cb3a4985d750.txt
  modified:
    - scripts/vendor-tree-sitter.cjs
    - scripts/vendor-tree-sitter.test.cjs
    - plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json
    - plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs
    - plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
key-decisions:
  - "Only the WASM carries built: true and the build record; the licence and tags query are verbatim copies from the same commit (source git:<repo>@<commit>, from the path in the repo), so the 84-05 meaning of built (a file built here, scanned for local paths) stays true"
  - "The git-build env is an allowlist (PATH, HOME, npm_config_cache, GIT_TERMINAL_PROMPT=0), not the real environment minus a few keys, so nothing about the build machine can reach the bytes by an unlisted variable"
  - "An extra `git rev-parse HEAD` step after checkout makes the pin an explicit check (the plan has clone, checkout, rev-parse, generate, build)"
  - "The upstream LICENSE text is the MIT licence while its package.json declares ISC: VENDOR.json records license MIT (the text) with a license_note on every entry from that source"
  - "The neutrality path rule exempts nothing wholesale: two ALLOW entries (VENDOR.json and the one WASM whose bytes embed the language name), each a data reason the stale-entry test keeps honest; the tags query and licence do not match and have no entry"
requirements-completed: [FND-06]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 22min
completed: 2026-12-22
tokens_input: 8894567
tokens_output: 60879
tokens_cache_read: 8739347
tokens_cache_write: 155090
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 06: Self-built Dart grammar WASM and neutral vendored paths Summary

**A Dart grammar WASM built from source at a pinned commit with tree-sitter-cli 0.27.1 under a neutral HOME is vendored beside the official grammars (sha256 8b032514..., 1,200,037 bytes, byte-reproducible at another work path), loads in the vendored runtime and parses a Dart sample without an error node, and stack neutrality now scans file paths as well as contents**

## Performance

- Duration: about 22 min (2026-12-22T18:39Z to 19:01Z; the full suite took 14 min of it, held to that length by W-3's 600 s limit)
- Tasks: 2/2, 4 commits (RED + GREEN per task)
- Files: 3 created (the Dart WASM, its tags query, its licence), 5 modified (the script and its test, VENDOR.json, the loader test, the neutrality guard)
- Vendored size after: 18 files, 5,536,588 bytes (84-05: 15 files, 4,333,532 bytes)

## Progress
- [x] Task 1: build and vendor the Dart grammar through the script — b2dacfcb
- [x] Task 2: the neutrality path rule and the vendored-data ALLOW entries — 4116ad8d

## Accomplishments

- The vendoring script has a `git-build` source: clone `--no-checkout`, `checkout` the 40-hex commit, check `rev-parse HEAD` equals it, then `npx --yes --package=tree-sitter-cli@0.27.1 -- tree-sitter generate` and `... build --wasm -o out.wasm`, all in `<work>/06/src` with `HOME=<work>/home`. The real `~/.cache/tree-sitter` (wasi-sdk and binaryen) is copied, never moved, into the neutral HOME; it was removed with the work dir afterwards.
- One run of the script produced all 18 files; `git status` showed only 3 new files and a modified VENDOR.json: every 84-05 file is unchanged.
- A second run at a different work path (`/tmp/aof-vendor-repro` against the first `/tmp/aof-vendor-build`) into a scratch vendor dir was identical to the committed directory under `diff -r`: the WASM does not depend on the work path or the run.
- The built bytes hold no path: `strings` finds only the compiler producer string (`clang_23.1.0-wasi-sdk`); `localPathHits` is empty and VENDOR.json has no `/Users/` or `/home/`.
- Dart sample (a class with a method and a top-level function) parses with `hasError === false` and a `function_signature`; the repo's `queries/tags.scm` compiles standalone and captures `definition.function` for `makeSquare` (loader tests 12, 13 and 14).
- stack-neutrality has `pathOffenders(rels)` and a path test over `files`, a sensitivity test (`grammars/dart.wasm` flagged, `grammars/0123456789abcdef.wasm` not, an ALLOW path not), and a header that says paths are scanned.

### The built grammar

| Field | Value |
|---|---|
| File | `bin/vendor/tree-sitter/grammars/8b032514cf8faf5c.wasm` |
| sha256 | `8b032514cf8faf5c9b7902ca2b085cb28f249aa0a568a482be4c60f2ea36f750` |
| Size | 1,200,037 bytes |
| Source | `git:https://github.com/UserNobody14/tree-sitter-dart@0038280b774b65c1b89ba7fec50624d8baed9fe1` |
| Build | tool `npm:tree-sitter-cli@0.27.1`; commands `tree-sitter generate`, `tree-sitter build --wasm -o out.wasm`; platform `darwin-arm64`; home `neutral temp HOME`; wasi_sdk `34.0` |
| Extensions | `.dart` |
| Tags query | vendored: `queries/8fe038cc09d04289.scm` (the repo's `queries/tags.scm`, byte for byte, compiles standalone) |
| Licence | `licenses/d270cb3a4985d750.txt` (the repo's `LICENSE`, MIT text, "Copyright (c) 2020-2023 UserNobody14 and others"); upstream package.json says ISC: `license_note` records it |

### ALLOW entries added (stack-neutrality.repo.test.cjs)

- `aoforge/bin/vendor/tree-sitter/VENDOR.json`: data: provenance and extension index of the vendored grammars, one language per row beside Go, JavaScript, Python and TypeScript
- `aoforge/bin/vendor/tree-sitter/grammars/8b032514cf8faf5c.wasm`: data: a compiled grammar binary (its embedded language name); bytes pinned by VENDOR.json sha256

The tags query and the licence do not match the pattern and have no entry. A rebuilt grammar with a different sha256 changes the key, and the stale-entry test then names the old one.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: build and vendor the Dart grammar | `node --test plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs scripts/vendor-tree-sitter.test.cjs`; `git diff --exit-code package.json` | 0 (41/41); 0 | PASS |
| 2: neutrality path rule and ALLOW entries | `node --test plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs` | 0 (9/9) | PASS |

Run with absolute paths under the worktree (see Issues Encountered).

## Task Commits

| Task | Phase | Hash | Message |
|---|---|---|---|
| 1 | RED | bba932ba | test(84-06): failing tests for the self-built Dart grammar |
| 1 | GREEN | b2dacfcb | feat(84-06): vendor a self-built Dart grammar WASM with provenance |
| 2 | RED | fb36a033 | test(84-06): failing neutrality path rule and vendored data matches |
| 2 | GREEN | 4116ad8d | test(84-06): stack neutrality checks core file paths; vendored grammar data allowed as data |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test .../review/tree-sitter.test.cjs .../review/vendor.test.cjs .../review/vendor.repo.test.cjs scripts/vendor-tree-sitter.test.cjs .../stack-neutrality.repo.test.cjs` | 0 | PASS |
| test (full) | `npm --prefix <worktree> test` | 1 (15156 tests: 15039 pass, 16 fail, 101 skipped) | FAIL, none in this TRD's files (below) |

The 16 full-suite failures, each checked; none is in a file this TRD touches, and every test it added or changed passes in the full run (loader 11, vendor 15, vendor.repo 5, script 10, neutrality 9):

| File | Failures | Cause | Evidence |
|---|---|---|---|
| bin/aoforge-watch.test.cjs | 7 | environment: this worktree has no node_modules, so node-pty is missing and the foreground daemon never writes its pid file | `NODE_PATH=<main checkout>/node_modules node --test` on this tree: 35/35 pass |
| bin/handoff-e2e.test.cjs | 6 | same (the daemon pipeline needs node-pty) | same NODE_PATH run: 13/13 pass (48/48 together) |
| bin/lib/watcher-shell.test.cjs | 1 (W-3, fish) | environment: the spawned `fish` hung for the test's 600 s limit, as in 84-05 | unrelated to any file here; the hung `fish` and its test process exited by themselves when the run ended |
| bin/lib/stack-drafter-fleet.test.cjs | 1 (trades) | environment: reads another repository on this machine | unrelated to any file here; same failure as 84-05 |
| bin/lib/roadmap-reconcile.test.cjs | 1 (E2E1) | this TRD in flight: its SUMMARY checkpoint existed while the ROADMAP line was still `[ ]` | `trd finalize` ticks the line after this SUMMARY is posted; E2E1 is re-run then and the result is in the executor's return |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| T1 RED | `node --test .../review/tree-sitter.test.cjs scripts/vendor-tree-sitter.test.cjs` | 1 (6 fail: the sample has no grammar (12, 13 dart); no git-build source in SOURCES, the pin, plan and dry-run tests) | FAIL (correct) |
| T1 GREEN | the Task 1 verify command | 0 (41 pass) | PASS (correct) |
| T2 RED | `node --test .../stack-neutrality.repo.test.cjs` | 1 (3 fail: the content test on VENDOR.json and the WASM; `pathOffenders` is not defined, twice) | FAIL (correct) |
| T2 GREEN | the Task 2 verify command | 0 (9 pass) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (the WASM built from the pinned commit with the pinned CLI and recorded in VENDOR.json `built: true`; no home path in the WASM or VENDOR.json (`rg -n -e '/Users/' -e '/home/' VENDOR.json` empty); the grammar loads and parses a Dart sample without an error node; the path rule and the content matches are covered by ALLOW entries with data reasons; the rerun reproduces every 84-05 file and the Dart files byte for byte)
- `git diff --exit-code package.json`: exit 0
- Gate failures: the full `npm test` exits 1 on 16 tests outside this TRD's files (table under Validation Gate Results)

## TDD Exceptions

- Task 1, `main()`'s git-build orchestration (clone, build and file collection): a one-off vendoring procedure, the same exception 84-05 recorded for its network run. Its rules are `vendor.cjs` (84-05, tested), its plan is case 5 and the SOURCES pin test, and its output is checked by `vendor.repo.test.cjs` (verifyVendor on the committed directory) and the loader tests, written first. Its refusal of a built file holding a local path uses `localPathHits`, covered by `vendor.test.cjs` 6a and 6b.

## Files Created/Modified

- `scripts/vendor-tree-sitter.cjs` — the `git-build` source, `neutralEnv`, `planGitBuild`, `fetchGitBuild`, `seedToolchainCache`, `refuseLocalPaths`; SOURCES gains the Dart entry; ABOUT mentions built grammars
- `scripts/vendor-tree-sitter.test.cjs` — case 5, the Dart pin test, the no-env-on-npm-steps test; the 84-05 plan, pin and dry-run tests now filter npm sources
- `plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs` — the `dart` SAMPLES entry
- `plugins/aoforge/aoforge/bin/vendor/tree-sitter/` — VENDOR.json (the ABOUT text and three entries), `grammars/8b032514cf8faf5c.wasm`, `queries/8fe038cc09d04289.scm`, `licenses/d270cb3a4985d750.txt`
- `plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs` — `pathOffenders`, two path tests, header text, two ALLOW entries

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

None. Additions beyond the TRD's text, none removing behaviour:

- **`git rev-parse HEAD` step** after the checkout (the plan is five steps, not four): a full-SHA checkout already names one commit, and the check makes the pin explicit in the run.
- **`built: true` only on the WASM**, not on the licence and the tags query (the TRD says "entries from this source"): the other two are verbatim copies, not built files, and `built` is what `verifyVendor` scans for local paths.
- **`license_note`** on the three entries of this source, and **`wasi_sdk`** in the build record (read from the CLI's own VERSION file in the neutral HOME), neither required by the TRD.
- **The 84-05 script tests were adapted**: they assumed every SOURCES entry is an npm source (`planCommands(SOURCES)` has three steps per source; the pin list was the five npm specs). They now filter by kind, and a new assertion pins the list of kinds.

## Issues Encountered

- My first GREEN run of the four Task 1 test files used relative paths, and the Bash call started in the main checkout, so it ran the main checkout's old files and passed 37/37. The output had no dart test and none of the new script tests, which gave it away; I re-ran with absolute worktree paths (41/41). Nothing was written to the main checkout: the script run, the edits and every git call used absolute or `-C` paths.
- The upstream package.json says ISC and the LICENSE file is the MIT text; both are permissive and the file text is what ships, so VENDOR.json says MIT and carries the note.
- The full suite again ran W-3 (`fish`) to its 600 s limit; the hung `fish` was my own run's and ended with it (no other session's process was touched).

## User Setup Required

None. Re-vendoring needs network access and either `~/.cache/tree-sitter` (copied in) or a download of wasi-sdk and binaryen by the CLI.

## Next Objective Readiness

- 84-07's boundary guard sees no change in `tree-sitter.cjs` or `vendor.cjs`; the new data sits under bin/vendor/ as before.
- Objective 87: the Dart tags query captures classes, methods, functions, enums, mixins, extensions and type aliases as `definition.*`, and some `reference.*`; it ships with queries that are broader than other grammars' (for example a bare `(method_signature) @definition.method` without a name), so name extraction should take the `@name` capture and skip matches without one.
- A grammar version change is a reviewed change to `SOURCES` (the commit) and a rebuild: the ALLOW entry for the WASM names its sha256, and the stale-entry test names the old key.

## Self-Check: PASSED

- FOUND: grammars/8b032514cf8faf5c.wasm (sha256 recomputed: 8b032514...f750), queries/8fe038cc09d04289.scm, licenses/d270cb3a4985d750.txt, VENDOR.json, scripts/vendor-tree-sitter.cjs and its test, the loader test and the neutrality guard
- FOUND commits: bba932ba, b2dacfcb, fb36a033, 4116ad8d (`git log --oneline --all`)
- Working tree clean after the commits; package.json unchanged (`git diff --exit-code package.json` exit 0)
