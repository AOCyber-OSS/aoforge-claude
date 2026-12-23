---
objective: 84-review-foundations
job: "08"
subsystem: review-ci
tags: [review, packs, ci, empty-home, tdd, fnd-03]
requires:
  - objective: 84-review-foundations
    provides: "84-01 review CLI skeleton (`review plan` exits 2 with status not_implemented)"
provides:
  - "lib/review/packs.cjs: checkoutPackRoots(checkoutRoot) and mirrorCheckoutPacks({ checkoutRoot, stacksDir, coreLib, home, timeoutMs })"
  - "ci-pack-loading.repo.test.cjs: the empty-HOME, no-Claude-Code proof over the real web and flutter packs"
affects: [84-09, 87-review-workflow]
tech-stack:
  added: []
  patterns:
    - "packs found by manifest (plugins/*/aoforge-stack.json + hooks/sync-pack.cjs), never by name"
    - "a fail-open sync script is judged by its stderr marker and the mirrored manifest, never by its exit code alone"
    - "child environment built from scratch (PATH, HOME, CLAUDE_PLUGIN_ROOT, AOFORGE_STACKS_DIR), never spread from process.env"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/packs.cjs
    - plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs
  modified: []
key-decisions:
  - "mirrorCheckoutPacks runs each pack's own hooks/sync-pack.cjs (the path the workflow will use), not core's pack-mirror.cjs in place of it."
  - "A pack is `mirrored` only when its manifest is at <stacksDir>/<name>/ AND the script wrote no 'stack pack mirror skipped' line: pack-mirror fails open (exit 0), so an old copy at the destination must not count as success."
  - "A plugin dir with a manifest but no hooks/sync-pack.cjs is reported as an error entry, not silently dropped (checkoutPackRoots still lists only dirs with both files)."
  - "The result env carries AOFORGE_CORE_LIB (default: this checkout's bin/lib) because a mirrored pack's lib/core.cjs finds core nowhere else under an empty HOME; a control test proves it."
requirements-completed: [FND-03]
verification:
  gates_defined: 1
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 16min
completed: 2026-12-22
tokens_input: 5223955
tokens_output: 43307
tokens_cache_read: 5099461
tokens_cache_write: 124404
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 84 TRD 08: CI pack loading from a checkout Summary

**The web and Flutter packs load from an AOForge checkout through each pack's own `sync-pack.cjs` plus `AOFORGE_STACKS_DIR`, and a test with an empty HOME and no Claude Code discovers them, resolves a Flutter-extending project from the pack tier, runs `review plan` (exit 2) and leaves the HOME completely empty.**

## Performance

- Duration: 16 min (about 10 of them the full suite, held up by an environmental 600 s watcher test)
- Tasks: 2 of 2
- Commits: 3 task commits (RED, GREEN, proof) plus the final docs commit
- Files: 3 created, 0 modified

## Progress
- [x] Task 1: lib/review/packs.cjs (find and mirror checkout packs) — 98ed9596
- [x] Task 2: the empty-HOME proof over the real packs — ee0da7b5

## Accomplishments

- `lib/review/packs.cjs` (fs, path, child_process only; no pack name; no `.claude` literal):
  - `checkoutPackRoots(checkoutRoot)`: sorted absolute plugin dirs that hold `aoforge-stack.json` and `hooks/sync-pack.cjs`; core's own plugin dir (no manifest) is not listed; no `plugins/` dir gives `[]`.
  - `mirrorCheckoutPacks({ checkoutRoot, stacksDir, coreLib, home, timeoutMs })` returns `{ stacksDir, env: { AOFORGE_STACKS_DIR, AOFORGE_CORE_LIB }, packs: [{ name, root, status: 'mirrored' | 'error', detail }] }`. `stacksDir` is resolved to an absolute path, so the returned env is valid from any cwd.
  - One bad pack never stops the others: an unreadable manifest, a manifest with no valid name, a missing sync script, a script that fails open (stale mirror included), a non-zero exit, a kill and a timeout are each an `error` with the script's first stderr line (or the exit code).
- `packs.test.cjs`: 14 tests (the TRD's cases 1-5 plus the failure-reporting cases and a relative-`stacksDir` case) over hand-built synthetic checkouts.
- `ci-pack-loading.repo.test.cjs`: 7 tests over the real checkout, guarded by `IS_AOFORGE_CHECKOUT`. The spawned `aof-tools` is the checkout's own (`__dirname`), with an env of exactly `PATH`, `HOME` and the mirror's env.

### CI recipe (for objective 87's workflow and 84-09's reference docs)

Order of steps on a runner with no Claude Code and no `~/.claude/aoforge`:

1. Check out AOForge (the tag or branch the repo pins) next to or inside the runner workspace: `<checkout>`.
2. In Node, call `mirrorCheckoutPacks({ checkoutRoot: <checkout>, stacksDir: <runner temp>/stacks })` from `<checkout>/plugins/aoforge/aoforge/bin/lib/review/packs.cjs`. Fail the job when any `packs[*].status` is `error` (print `name` and `detail`).
3. Run `node <checkout>/plugins/aoforge/aoforge/bin/aof-tools.cjs ...` with the returned `env` merged into the step's environment:

| Variable | Value | Why |
|---|---|---|
| `AOFORGE_STACKS_DIR` | the `stacksDir` of step 2 | pack discovery reads it; with it set every mirrored pack counts as enabled, so no `installed_plugins.json` is needed |
| `AOFORGE_CORE_LIB` | `<checkout>/plugins/aoforge/aoforge/bin/lib` | a mirrored pack's `lib/core.cjs` finds core nowhere else under an empty HOME (control test 6b) |
| `HOME` | anything; may be empty | nothing on the review path reads or creates a `.claude` directory under it |

4. Which packs are active is still decided per project (config `stacks.enabled`, the profile `extends` chain, `select.runtime`, `soft_depends`). A repo that selects none gets none, and the plan job must say so.

The sync script itself runs with only `PATH`, `HOME`, `CLAUDE_PLUGIN_ROOT` (the pack root, not `hooks/`) and `AOFORGE_STACKS_DIR`: a runner's secrets never reach it.

### Did the empty HOME stay empty?

Yes, completely. After mirroring both real packs, `stack discover`, `stack resolve`, `review plan --pr 1` and the control run, `fs.readdirSync(home)` is `[]`: no `.claude`, no dotfile, nothing. Test 10 asserts the `.claude` absence first and then the whole listing. No writer was found, so no finding for objective 87.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: lib/review/packs.cjs | `node --test plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs` | 0 (14 pass) | PASS |
| 2: empty-HOME proof | `node --test plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-packs.test.cjs plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs` | 0 (67 pass, 0 fail) | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 1f299e64 | test(84-08): failing tests for checkout pack mirroring |
| 1 GREEN | 98ed9596 | feat(84-08): mirror checkout packs through each pack's own sync script |
| 2 | ee0da7b5 | test(84-08): the review path loads checkout packs with an empty HOME |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (task, scoped) | `node --test <changed test files>` | 0 | PASS |
| test (objective, full) | `npm test` | 1 | 16 failures, none in review/ or the stack layer; see Issues Encountered |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | `node --test plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs` | 1 (Cannot find module './packs.cjs') | FAIL (correct) |
| GREEN (Task 1) | `node --test plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs` | 0 (14 pass) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (see the repo test; each truth maps to cases 6-10 and 1-5)
- Gate failures: the 16 `npm test` failures below, all outside this TRD's files
- `lib/review/boundary.repo.test.cjs` (84-07) was not in this tree when I finished. Checked by hand instead: `packs.cjs` requires only `fs`, `path`, `child_process` and holds no `.claude` literal (`rg` over the file); it names no pack.

## TDD Exceptions

Task 2 (`<!-- TDD-EXCEPTION -->` in the TRD): an integration proof over behaviour that already existed (packs.cjs from Task 1, the stack layer, 84-01's entry point). It adds no production code, and all seven cases passed first time. A control test (discovery without `AOFORGE_STACKS_DIR` finds nothing, and a mirrored pack's `core.cjs` fails without `AOFORGE_CORE_LIB`) shows the positive results are not an accident of the environment.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/review/packs.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/review/packs.test.cjs` (new)
- `plugins/aoforge/aoforge/bin/lib/review/ci-pack-loading.repo.test.cjs` (new)
- `.aoforge/objectives/84-review-foundations/84-08-SUMMARY.md`, STATE.md, ROADMAP.md, REQUIREMENTS.md (records)

## Decisions Made

See `key-decisions`. In short: use each pack's own sync script, judge it by stderr marker plus manifest (it fails open), report a pack missing its script, and hand the caller `AOFORGE_CORE_LIB` along with `AOFORGE_STACKS_DIR`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] A pack with a manifest but no sync script would have been invisible**
- **Found during:** Task 1 design (the TRD's goal says "reports a pack that failed to mirror instead of hiding it")
- **Issue:** `checkoutPackRoots` lists only dirs with both files, so `mirrorCheckoutPacks` built on it alone would drop a pack that lost its script.
- **Fix:** `mirrorCheckoutPacks` iterates every plugin dir that has a manifest and reports one without `hooks/sync-pack.cjs` as an `error`. `checkoutPackRoots` keeps the TRD's contract.
- **Files modified:** `review/packs.cjs`, `review/packs.test.cjs` (test 3c)
- **Commit:** 98ed9596

**2. [Rule 2 - Missing critical functionality] A fail-open script over an old mirror reported success**
- **Found during:** Task 1 design
- **Issue:** the TRD's check (manifest exists at the destination) passes when a stale copy sits there and the script skipped.
- **Fix:** the `stack pack mirror skipped` stderr line makes the pack an `error` even when a destination manifest exists (test 3e). Also added a `timeoutMs` option (default 60 s, as the TRD says) so the timeout path is testable (test 3g).
- **Files modified:** `review/packs.cjs`, `review/packs.test.cjs`
- **Commit:** 98ed9596

Otherwise the TRD was executed as written. Extra tests beyond the TRD's list: 6b (core found only through `AOFORGE_CORE_LIB`) and the discovery control.

## Issues Encountered

`npm test` in this worktree: 15171 tests, 15054 pass, 16 fail, 101 skipped, exit 1. Every failure is outside this TRD's files and none touches `lib/review/` or the stack layer:

- 14 failures in `aoforge-watch.test.cjs` (7), the handoff end-to-end suite (6) and `watcher-shell.test.cjs` (W-3, a 600 s timeout): the worktree has no `node_modules`, so `node-pty` is missing and the daemon never starts (LM-4 and LM-5 report "node-pty unavailable"). Environmental.
- 1 failure in `stack-drafter-fleet.test.cjs` ("trades" draft versus its committed STACK.md): reads real projects on this machine. Unrelated.
- 1 failure, `roadmap-reconcile.test.cjs` E2E1: the ROADMAP line for this TRD was still `[ ]` while its SUMMARY existed. It is the drift `trd finalize` / `roadmap update-job-progress` repairs; re-run after finalize (see below).

## User Setup Required

None

## Next Objective Readiness

Objective 87's workflow can call `mirrorCheckoutPacks` as step 2 of the recipe above, and `review run --local` can do the same with a temp `stacksDir`. 84-09's reference docs can quote the recipe table. The proof is for the checkout's own `plugins/aoforge-stack-*` packs; a repo that wants other packs on a runner needs them mirrored the same way (their own `sync-pack.cjs`), which is outside this TRD.

## Self-Check: PASSED

All three created files exist and the three task commits (1f299e64, 98ed9596, ee0da7b5) are in the history.
