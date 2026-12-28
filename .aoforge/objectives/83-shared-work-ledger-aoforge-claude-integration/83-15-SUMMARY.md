---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "15"
subsystem: work-ledger
tags: [node, work-ledger, install, release]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-02 installDir, discoverBinary, the contract rule, installHint and signInHint; 83-03/83-11 VERBS and cmdLedgerRoute; 83-01 installFakeLedger, failure, fixedTime"
provides:
  - "aof-tools ledger install [--orchestrator] [--version vX.Y.Z] [--force]: core's release downloaded with the person's own gh, checked against SHA256SUMS, installed into <stateDir>/bin/<v>/<name> with the link <stateDir>/bin/<name> that 83-02's discovery finds first"
  - "aof-tools ledger whoami: core's whoami --json in one line, or the sign-in hint"
  - "work-ledger-install.cjs: PINNED_VERSION v0.2.0, RELEASE_REPO, archiveName, platformTarget, normalizeVersion, verifyChecksum, installRelease, _setRunner"
  - "install fixtures: buildRelease (hand-written ustar + gzip), installFakeRelease (fake gh release download), tamper, okWhoami, whoamiSignedOut"
affects: [83-04, 83-07, 83-10]
tech-stack:
  added: []
  patterns:
    - "fake release archives written in node (ustar header + zlib gzip, owner 0, fixed mtime): identical bytes on every machine, no xattr entries"
    - "a fake gh that logs token variables only as digests, so a test proves a token reached gh without the value touching disk"
    - "check in the temp dir, then place: a binary is placed and linked only after its sum, its one-file archive, its version and its contract pass"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-install-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-install-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-install.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-install.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.install.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-install-e2e.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
key-decisions:
  - "Built against the fake release, not BLOCKED (Mark, 2026-12-28: speed): core 01-15 is not built (no release.sh, install.sh still present), so no workledger/v* release exists; the live check is E1, gated on AOFORGE_LEDGER_INSTALL_E2E=1"
  - "PINNED_VERSION is v0.2.0: core 01-15's GO-LIVE step 1 names workledger/v0.2.0 as the first tag, and 01-15 depends on 01-16 (setup), so that release carries setup and login"
  - "Everything is checked in a temp dir under TMPDIR (sum, one-file archive, version, contract) before anything is placed; a failed install creates no install dir, so isConfigured stays false and the views stay silent"
  - "The install temp dir is under TMPDIR, not <stateDir>/tmp: the sandbox HOME then changes only under the install dir (I10), and a failure leaves no state dir behind"
  - "The client exports checkContract (its handshake rule) for the install check; install does not call handshake, which would write version.json outside the install dir"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 27min
completed: 2026-12-28
---

# Objective 83 TRD 15: Install the core release binaries, and whoami Summary

**`aof-tools ledger install` fetches core's `workledger/v0.2.0` release with the person's own gh, checks each archive against SHA256SUMS, checks the one binary inside answers that version and a 1.x contract, and only then places it in `<stateDir>/bin/v0.2.0/` and swaps the `<stateDir>/bin/aoforge-ledger` link; `aof-tools ledger whoami` shows who core says the binary is signed in as. Built and tested against a fake release; the live download waits on core 01-15.**

## Performance

- Started: 2026-12-28T14:50:36Z
- Completed: 2026-12-28T15:17:04Z (27 min, about 8 of them the full suite)
- Tasks: 3 of 3
- Files: 6 created, 5 modified

## Progress
- [x] Task 1: Precondition, then the install and whoami fixtures (rows F1-F4) — c9f65ab4
- [x] Task 2: work-ledger-install.cjs (rows U1-U3, then I1-I11 driven through installRelease) — 8e45b975
- [x] Task 3: The install and whoami verbs, registrations and the gated e2e (rows I1-I12 spawned, W1-W2, E1) — 314f0fac

## Accomplishments

- **Install.** `installRelease({env, home, names, version, force, platform, arch})`:
  1. target `darwin|linux` × `arm64|amd64` (else the error naming AOFORGE_LEDGER_BIN); version `v?X.Y.Z` (a
     prerelease suffix kept), else exit 2;
  2. a binary already answering that version at `<installDir>/<name>` is left alone unless `--force`;
  3. one `gh release download workledger/<v> --repo AOCyberAI/aoforge --pattern <archive>... --pattern SHA256SUMS
     --dir <tmp> --clobber` (120 s, the caller's env unchanged);
  4. every requested archive checked against SHA256SUMS (two lines that disagree fail too);
  5. each archive extracted with `tar -xzf <archive> -C <dir>` and must hold exactly one regular file, `<name>`;
  6. that file must answer `version --json` with `<v>` (leading v and build metadata ignored) and pass the client's
     contract rule;
  7. then copied to `<installDir>/<v>.tmp-<pid>/`, renamed to `<installDir>/<v>/<name>`, and the link
     `<installDir>/<name>` → `<v>/<name>` swapped in with a rename.
  The temp dir is always removed; older version dirs stay as the rollback.
- **Messages.** `checksum mismatch for <archive>: nothing installed`; `SHA256SUMS has no line for <archive>: nothing
  installed`; `install needs gh signed in to an AOCyberAI member account: gh auth login`; `release workledger/<v> not
  found in AOCyberAI/aoforge (core publishes it: 01-15)`; `skipped: aoforge-orchestrate (not in this release: core
  03-24)` (exit 1); the contract message naming `/plugin update aoforge@aocyber`; `the aoforge-ledger in
  workledger/<v> answers version <b>, not <v>`.
- **Output.** Text: `installed aoforge-ledger <v> (checked against SHA256SUMS): <path>` per binary, or `<name> <v> is
  already installed: <path>`, then `next: run \`<path> setup\` in your own terminal (GitHub sign-in in the browser)`;
  skipped and errors on stderr. `--raw`/`--json`: `{ok, installed, already, skipped, verified: 'SHA256SUMS', next,
  error?}`. Exit 0 ok, 1 failed or partly done, 2 usage.
- **whoami.** `aof-tools ledger whoami` runs core's `whoami --json` through the client (no identity): `signed in as
  <login> (<kind>, <source>)[; expires <t>, renewal <refresh|none>]`, or `signed in as the AOForge Ledger app (app,
  <source>)`;
  not signed in → core's error and 83-02's `run \`<path> setup\` in your own terminal`; no binary → the install hint.

## Install layout (for 83-04 and 83-10)

| What | Where |
|---|---|
| State dir | `AOFORGE_WORK_LEDGER_DIR`, else `~/.claude/aoforge/state/work-ledger` (83-02 `stateDir`) |
| Install dir | `<stateDir>/bin` (83-02 `installDir`) |
| A version | `<installDir>/<v>/aoforge-ledger` (and `aoforge-orchestrate` with `--orchestrator`), mode 755 |
| Current | `<installDir>/aoforge-ledger` → `<v>/aoforge-ledger` (relative symlink); 83-02 discovery step `install` |
| Temp | a `mkdtemp` under `TMPDIR`, removed on every path; `<installDir>/<v>.tmp-<pid>` and `.<name>.link-<pid>` only during the swap |
| Pinned | `PINNED_VERSION = 'v0.2.0'` in work-ledger-install.cjs |
| Release | tag `workledger/<v>` in `AOCyberAI/aoforge`; archives `aoforge-ledger_<v>_<os>_<arch>.tar.gz` and `aoforge-orchestrate_<v>_<os>_<arch>.tar.gz`, os `darwin`/`linux`, arch `arm64`/`amd64`; `SHA256SUMS` (core 01-15; orchestrate from 03-24's `BINARIES="aoforge-ledger aoforge-orchestrate"`) |

PINNED_VERSION source: core TRD 01-15 (read-only, `ledger-plan` worktree), GO-LIVE step 1 "push tag
`workledger/v0.2.0`", tag scheme `workledger/vX.Y.Z`, archives `aoforge-ledger_vX.Y.Z_<os>_<arch>.tar.gz` holding
only `aoforge-ledger`. 01-15 has no SUMMARY yet; when it lands and differs, its SUMMARY wins.

## Live check pending core 01-15 release

E1 (`work-ledger-install-e2e.test.cjs`) is the live check: with `AOFORGE_LEDGER_INSTALL_E2E=1` the person's own gh
downloads `workledger/v0.2.0` (read-only) into a temp `AOFORGE_WORK_LEDGER_DIR` and the binary must answer its
version. It is skipped in the suite (`# SKIP AOFORGE_LEDGER_INSTALL_E2E is not 1 ...`) and was not run: no release is
published (core 01-15 is not built: `workledger/scripts/` holds `install.sh` and `rehearse.sh`, no `release.sh`). Run
it once core publishes v0.2.0. It uses `AOFORGE_WORK_LEDGER_DIR` instead of a temp HOME so gh keeps its own sign-in.

## aoforge-sign (core 04-08)

Core 04-08 adds `aoforge-sign`, a universal macOS helper found first through `AOFORGE_SIGNER`, then beside
`os.Executable()` of `aoforge-ledger`, then PATH. Install will need to place it beside the binary: with this layout
that means `<installDir>/<v>/aoforge-sign` (beside the real file) and, since Go's `os.Executable()` on macOS may
return the link path, also `<installDir>/aoforge-sign` (a link like the ledger's). Not built here: 83-15 covers
`--orchestrator` only, and core has not named the helper's release asset (01-15 has no release.sh yet). `names`
in installRelease is a list, so a later TRD can add it once the asset name is known.

## Differences from the TRD

1. **Not BLOCKED** (the dispatch changed the precondition): built against the fake release; `gh release view` was not
   run (no real GitHub).
2. **Archives written in node, not with `tar -czf`.** macOS bsdtar adds an AppleDouble `._<name>` entry for a file with
   extended attributes, which would break "exactly one entry"; a hand-written ustar header and zlib gzip give the
   same bytes on every machine. Install itself only extracts, with `tar -xzf <archive> -C <dir>`.
3. **The fake gh follows the real gh** on patterns: it fails `no assets match the file pattern` only when no asset
   matches any pattern (cli/cli download.go). A release without the orchestrate archive therefore downloads the
   ledger archive and SHA256SUMS, and install reports the orchestrator skipped (I6).
4. **Temp dir under TMPDIR**, not `<stateDir>/tmp` (see key-decisions); the check runs on the extracted file in the
   temp dir, before anything is placed, so the link never points at an unchecked binary and a failed check leaves
   the previous install byte for byte (I3, I8 compare snapshots).
5. **okWhoami and the whoami line follow core.** Core's `whoami --json` is `{ok, kind, source, login}` (01-14), and
   core 01-10 landed `expires_at?` and `renewal?` during this run (cmd_whoami.go changed at 15:1x UTC): `renewal` is
   `refresh` or `none`, not the TRD's `refresh token`. The line follows core's text order (`; expires <t>, renewal
   <r>`) instead of the TRD's `; token renews: refresh token` (fix f6908317 → 42a1f199). Core's App sources are
   `app-key` and `app-login`, not `op`, and an App's login is `aoforge-ledger[bot]`, so `okWhoami({kind: 'app'})`
   defaults to that. whoamiSignedOut is core's real message (`no ledger token: run aoforge-ledger login, or
   aoforge-ledger login --app ...`).
6. **whoami takes no `--session`/`--session-id`** (FLAG_SPEC as the TRD gives it); W1's wrong-session check uses
   AOFORGE_SESSION_ID in the env.
7. **`normalizeVersion` keeps a prerelease suffix** (`v0.3.0-rc.1`), as core's release.sh version rule allows.
8. **`checkContract` exported** from work-ledger-client.cjs (one line), not in the TRD's file list.

## Differences from the real core CLI (built from `ledger-plan` at e38fa94, `help --json`)

- `whoami` exists (`{ok, kind, source, login}`); `login` is `--app` only ("a person's sign-in arrives with TRD
  01-10"); there is **no `setup` command yet** (01-16 not built). The install's next step and 83-02's sign-in hint
  name `<path> setup`, which works once 01-16 ships.
- `version --json` of a local build is `{"binary":"dev","contract":{"min":"1.0","max":"1.3"}}`; a release build
  prints `vX.Y.Z` (01-15). aoforge-orchestrate answers the same shape.
- New verbs since 83-11 that the client does not route yet: `approvals`, `gate`, `landing-ok`, `release-id`, `roles`,
  `signing-key`, `wait` (83-07), `init`, `login`, `logout`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures F1-F4 | `heavy --light env TMPDIR=$SP/83-15/tmp HOME=$SP/83-15/home node --test work-ledger-install-fixtures.test.cjs` (4 tests) | 0 | PASS |
| 2: install module U1-U3, I1-I11 | same env, `node --test work-ledger-install.test.cjs work-ledger-client.test.cjs work-ledger-install-fixtures.test.cjs` (35 tests) | 0 | PASS |
| 2: mutation checks | 8 mutations of work-ledger-install.cjs (checksum ignored, contract or version unchecked, archive entries unchecked, temp under the install dir, never already current, missing orchestrator fatal, GH_TOKEN stripped): each turned its rows red, file restored | 1 each | PASS |
| 3: verbs I1-I12, W1-W2, E1 | same env, the TRD's verify set (`work-ledger-cli.install`, `-install-e2e`, `-cli`, `-cli.lanes`, `help`, `flag-guard-cli`, `flag-spec.repo`, `dispatch-completeness`): 114 tests | 0 | PASS (E1 `# SKIP`) |
| Verification grep | `rg -n -e 'local/bin' -e 'AOFORGE_LEDGER_TOKEN' -e "'setup'" -e "'login'" work-ledger-install.cjs` | 1 (no match) | PASS |

$SP is `/private/tmp/claude-501/s/405991953903/scratchpad`; test paths are under `plugins/aoforge/aoforge/bin/lib/`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 8f437e9a | test(83-15): install fixtures (F1-F4) |
| 1 GREEN | c9f65ab4 | feat(83-15): install fixtures |
| 2 RED | a476742d | test(83-15): work-ledger-install U1-U3, I1-I11 |
| 2 GREEN | 8e45b975 | feat(83-15): work-ledger-install.cjs (+ client exports checkContract) |
| 3 RED | 383b632b | test(83-15): spawned install/whoami rows and the gated e2e |
| 3 GREEN | 314f0fac | feat(83-15): install and whoami verbs, registrations |
| follow-up RED | f6908317 | test(83-15): whoami follows core 01-10 (renewal refresh\|none, expires_at) |
| follow-up GREEN | 42a1f199 | fix(83-15): whoami line in core's order; okWhoami renewal refresh |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED F1-F4 | `node --test work-ledger-install-fixtures.test.cjs` | 1 (MODULE_NOT_FOUND) | FAIL (correct) |
| GREEN F1, then RED F2-F4 | same | 1 (`installFakeRelease`, `tamper`, `okWhoami` not functions) | F1 PASS, rest FAIL (correct) |
| GREEN F2, F3, F4 | `--test-name-pattern "^F2\. "`, `"^F3\. "`, then the file | 0 | PASS (correct) |
| RED U1-U3, I1-I11 | `node --test work-ledger-install.test.cjs` | 1 (MODULE_NOT_FOUND) | FAIL (correct) |
| GREEN U1-U3, I1-I11 | same | 0 (14 tests) | PASS (correct) |
| RED I1-I12, W1-W2 | `node --test work-ledger-cli.install.test.cjs` | 1 (14 fail: `Unknown ledger verb: install`/`whoami`) | FAIL (correct) |
| GREEN I1-I12, RED W1-W2 | same, after the install verb | 1 (W1, W2: `whoami: ok` printed) | FAIL (correct) |
| GREEN W1-W2 | same, after renderWhoami | 0 (14 tests) | PASS (correct) |
| RED F4, W1 (core 01-10 fields) | `--test-name-pattern "^(F4\|W1)\. "` on both files | 1 (`renewal: 'refresh token'`, `token renews:` line) | FAIL (correct) |
| GREEN F4, W1 | both files whole | 0 (18 tests) | PASS (correct) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (task, scoped) | the three verify sets above | 0 | PASS |
| test (full suite) | `heavy env TMPDIR=$SP/83-15/tmp HOME=$SP/83-15/home npm --prefix <worktree> test` at 314f0fac | 1 | FAIL (11, all explained; none in 83-15's files) |

Full suite at 314f0fac: tests 15223, pass 15123, fail 11, skipped 89 (E1 among them), 442 s. fish is not installed, so
`watcher-shell.test.cjs` was not excluded.

| Failing file | Failures | Cause |
|---|---|---|
| `aoforge-watch.test.cjs` | 5 (foreground daemon, start refuses, stale PID, C-1, C-2) | Known base failure (dispatch) |
| `handoff-e2e.test.cjs` | 5 (daemon done record never appears; LK-2) | Known base failure (dispatch) |
| `roadmap-reconcile.test.cjs` E2E1 | 1 (`trd_summary_exists` 83-15: the checkpoint SUMMARY exists, its ROADMAP line is unticked) | This run's mid-run state; `trd finalize` ticks it |

The follow-up 42a1f199 (whoami) touched only the whoami line and its fixture; its two files (18 tests) pass, and the
next full run (83-07's) covers it.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (download, SHA256SUMS and install: I1, I3, I4, U3; pinned version, --version, --force:
  I2, I9; --orchestrator and the skip: I6; post-install version and contract check, previous link kept: I8; no
  token, writes only under the install dir, next step setup: I10, I1, grep; whoami: W1, W2)
- Gate failures: full suite exit 1: 10 known daemon failures (aoforge-watch, handoff-e2e) and roadmap-reconcile E2E1
  from the mid-run SUMMARY (see Validation Gate Results)

## Files Created/Modified

- `__fixtures__/work-ledger-install-fixtures.cjs` (created): buildRelease, installFakeRelease, tamper, okWhoami,
  whoamiSignedOut, RELEASE_TARGETS, DEFAULT_CONTRACT, TOKEN_VARS, BOT_LOGIN.
- `work-ledger-install-fixtures.test.cjs` (created): F1-F4.
- `work-ledger-install.cjs` (created): the install module.
- `work-ledger-install.test.cjs` (created): U1-U3, I1-I11 in process.
- `work-ledger-cli.install.test.cjs` (created): I1-I12, W1-W2 spawned.
- `work-ledger-install-e2e.test.cjs` (created): E1, gated.
- `work-ledger-cli.cjs`: VERBS `install` (`local: true`) and `whoami`; `cmdInstall`, `renderInstall`, `renderWhoami`.
- `work-ledger-client.cjs`: exports `checkContract`.
- `help.cjs`, `flag-spec.cjs`, `__fixtures__/flag-guard-fixtures.cjs`: install and whoami rows.

## Decisions Made

See key-decisions. Also: skipped binaries and errors print on stderr, what was installed on stdout; the JSON result
always carries `already` (empty when none) beside the TRD's keys.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The preflight claim was written into the shared git dir, then removed**
- **Found during:** preflight
- **Issue:** `exec-context check --id 83-15` writes its claim under the common git dir
  (`/Users/markemerson/Source/devflow-claude/.git/aoforge-exec-claims/`), which the dispatch says never to write.
- **Fix:** `exec-context release --id 83-15` removed this run's claim at once; the other claim file there (2026-12-22)
  was left alone. Later preflights in this run were not repeated with `--id`.

**2. TDD cadence in Task 2.** RED was the whole file (MODULE_NOT_FOUND), then the module was written in one step, not
row by row. To show each guard can fail, 8 mutations were run (Task Evidence); each turned its rows red.

## Issues Encountered

None beyond the above.

## User Setup Required

None now. Once core publishes `workledger/v0.2.0`: `AOFORGE_LEDGER_INSTALL_E2E=1 node --test
plugins/aoforge/aoforge/bin/lib/work-ledger-install-e2e.test.cjs` with your own gh signed in.

## Next Objective Readiness

- 83-07 can tell a 1.1 binary to update with `aof-tools ledger install`.
- 83-04 (doctor) can report the install layout above and PINNED_VERSION; 83-10 can document `install` and `whoami`.
- aoforge-sign needs a TRD once core names its release asset (see above).

## Self-Check: PASSED

- FOUND: the six created files (`ls`), and the five modified ones in `git log 5a24115f..HEAD`.
- FOUND commits: 8f437e9a, c9f65ab4, a476742d, 8e45b975, 383b632b, 314f0fac, f6908317, 42a1f199
  (`git log --oneline 5a24115f..HEAD` on feat/ledger-client-83).
