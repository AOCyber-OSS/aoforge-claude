---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "03"
subsystem: work-ledger
tags: [node, work-ledger, cli]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake aoforge-ledger and builders; 83-02 work-ledger-client run/handshake/identity and work-ledger-render renderResult"
provides: ["aof-tools ledger new|claim|update|release|list|show|board|import: core's slice-1 verbs through the client seam, rendered or core's JSON with --raw/--json, core's exit codes 0-4", "work-ledger-cli.cjs exports cmdLedgerRoute (async), VERBS, parseLedgerArgs", "help, FLAG_SPEC and PROBES entries for ledger", "work-ledger-e2e.test.cjs: the real-binary claim race on AOCyberAI/aoforge-ledger-test, skipped with a reason unless enabled"]
affects: [83-06, 83-08, 83-10, 83-11, 83-15]
tech-stack:
  added: []
  patterns: ["verb table from core's cmd_<verb>.go Usage mirrored in FLAG_SPEC (client flags --session, --session-id, --json on every verb)", "needsIdentity as a function of the forwarded argv (list --mine, board --publish)", "core's answers (0, 3, 4) on stdout; errors and usage (1, 2) on stderr"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
key-decisions:
  - "Core's answers (exit 0, 3 refused, 4 offline) print on stdout; errors and usage (exit 1, 2), the client's own included, on stderr"
  - "The import counts and the board --publish line are rendered in work-ledger-render.cjs (renderImport, publishedLine): the renderer had only a generic line for import and printed no publish result"
  - "A refusal's subject is the verb's positional key only (claim LG-212), never a flag (new --type ...)"
  - "ledger is not in legacy-layout-guard EXEMPT_COMMANDS: in a legacy-only project it is refused with the one legacy message (safe default, TRD gotcha)"
  - "83-01's fixtures row 7 now uses a 5 s caller timeout against a 120 s delay, with explicit checks that the timeout ended the child, so node's start-up under load cannot race it"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 18min
completed: 2026-12-22
---

# Objective 83 TRD 03: `aof-tools ledger` slice-1 verbs Summary

**`aof-tools ledger new|claim|update|release|list|show|board|import` runs core's `aoforge-ledger` once per verb through the 83-02 seam with only the flags core 1.1 defines, prints the rendered answer (refusals name the owner and what was not written) or core's JSON with `--raw`/`--json`, and exits with core's code; a gated real-binary e2e races two claims on the test ledger.**

## Performance

- Started: 2026-12-22T22:36:44Z
- Completed: 2026-12-22T22:54:55Z (18 min)
- Tasks: 2 of 2 (plus the fixtures row 7 fix the dispatch asked for first)
- Files: 3 created, 6 modified

## Progress
- [x] Task 1: ledger dispatcher, handler and registrations (rows 1-22) — test 85f29dbc, feat caebc00c
- [x] Task 2: real-binary e2e for the claim race on the test ledger (rows 23-24) — 1b43f58a

## Accomplishments

- `work-ledger-cli.cjs`: `VERBS` (positional, forwarded value and bool flags, `needsIdentity`, `timeoutMs`) from core's
  `cmd_<verb>.go` Usage; `parseLedgerArgs` takes `--session`, `--session-id` (also `=value`) and `--json` out and
  forwards the rest in order, keeping a forwarded flag's value even when it looks like a flag; `cmdLedgerRoute` runs
  `client.run` once, prints core's stdout verbatim with `--raw`/`--json`, else `renderResult`, and sets
  `process.exitCode` to core's code (never `process.exit`).
- Identity before discovery: `new`, `claim`, `update`, `release`, `import`, `list --mine` and `board --publish` need a
  session id and spawn nothing without one; `list`, `show` and a plain `board` do not.
- `import` runs with no client timeout (core paces its writes; its stderr reaches the person) and renders counts.
- Dispatcher `case 'ledger'` awaits the route (lazy require); `help.cjs` entry with one line per verb and the exit-code
  line; `FLAG_SPEC.ledger` per verb; one PROBES row per FLAG_SPEC entry (the `ledger` default included).
- 83-01's fixtures row 7 made robust (see Deviations, item 1).

## CLI API (for 83-06, 83-11, 83-15 and later)

| Export | Shape |
|---|---|
| `VERBS` | frozen `{new, claim, update, release, list, show, board, import}` (this key order is the help and error order); each `{positional, forwardValues, forwardBools, needsIdentity: boolean \| (forward) => boolean, timeoutMs: undefined \| 0}` |
| `parseLedgerArgs(args)` | `{verb, forward, flags: {session?, sessionId?}, json}`; `verb` null when argv is empty or starts with a flag |
| `async cmdLedgerRoute(cwd, args, raw)` | usage on stderr (exit 1) with no verb; `Unknown ledger verb: x. Available: ...` (exit 1); else one `client.run(verb, forward, {flags, needsIdentity, timeoutMs?})` |

Adding a verb (83-11, 83-15, 83-07, 83-14, 83-12) is one VERBS entry, the FLAG_SPEC subcommand, a PROBES row and a
help `details` line, in the same commit. `hasBool(forward, name, values)` (module-private) decides identity for a verb
that only writes with one flag.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| Fix: fixtures row 7 | `heavy --light env TMPDIR=$SP/83-03/tmp HOME=$SP/83-03/home node --test work-ledger-fixtures.test.cjs` (21 tests) | 0 | PASS |
| 1: ledger dispatcher, handler and registrations (rows 1-22) | `heavy --light env TMPDIR=$SP/83-03/tmp HOME=$SP/83-03/home node --test work-ledger-cli.test.cjs help.test.cjs flag-guard-cli.test.cjs flag-spec.repo.test.cjs dispatch-completeness.test.cjs work-ledger-render.test.cjs work-ledger-client.test.cjs` (99 tests) | 0 | PASS |
| 1: neighbouring guards | same env, `doc-refs.repo.test.cjs legacy-layout-guard.legacy.test.cjs rename-guard.repo.test.cjs aof-tools-deprecations.repo.test.cjs` (72 tests) | 0 | PASS |
| 2: e2e skipped with its reason | same env, `node --test --test-reporter tap work-ledger-e2e.test.cjs` → `# SKIP AOFORGE_LEDGER_BIN not set: ...`, `# skipped 1`, `# pass 0` | 0 | PASS |
| 2: forced test ledger | `rg -n "aoforge-ledger-test" work-ledger-e2e.test.cjs` → `const TEST_LEDGER = 'AOCyberAI/aoforge-ledger-test'` | 0 | PASS |
| Verification: no flag outside core 1.1 | `rg -n -e "'--harvest'" -e "'--waiting-on'" -e "'--quote'" -e "'--operator-evidence'" -e "'--verified'" flag-spec.cjs work-ledger-cli.cjs` | 1 (no match) | PASS |
| Verification: doc-refs rule | `rg -n "aoforge:ledger"` over the new and changed files | 1 (no match) | PASS |

$SP is the session scratchpad (`/private/tmp/claude-501/s/405991953903/scratchpad`); test paths are under
`plugins/aoforge/aoforge/bin/lib/`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| Fixtures row 7 (dispatch's small fix) | 95845b32 | fix(83-03) |
| 1 RED | 85f29dbc | test(83-03): aof-tools ledger slice-1 verbs (rows 1-22) |
| 1 GREEN | caebc00c | feat(83-03): aof-tools ledger slice-1 verbs |
| 2 | 1b43f58a | test(83-03): real-binary claim race (TDD-EXCEPTION: test-only file) |

## TDD Evidence

One row at a time, `--test-name-pattern "^<row>\. "` before its code, then GREEN. Rows that passed on their first run
guard behavior the 83-02 seam already has; for the ones marked, a temporary mutation of this TRD's code turned them red,
then it was reverted.

| Row | RED exit | Why it failed | GREEN exit |
|---|---|---|---|
| 1 claim | 1 | `Error: Unknown command: ledger` | 0 |
| 2 claim race, wrong-session isolation | passed on first run | exit passthrough; mutation (`exitCode = code ? 1 : 0`) → exit 1 (`1 !== 3`), reverted | 0 |
| 3 update, links in order | 1 | `update` not a verb (TypeError) | 0 |
| 4 wrong-owner update | passed on first run | 83-02 refusal rendering with the identity's name | 0 |
| 5 release, wrong-owner release | 1 | `release` not a verb | 0 |
| 6 new: batch, refused, `--for` | 1 | `new` not a verb | 0 |
| 7 list identity rules | 1 | `list` not a verb | 0 |
| 8 empty list, `--link` | passed on first run | 83-02 renderList | 0 |
| 9 show, stale | 1 | `show` not a verb | 0 |
| 10 board, `--publish`, refused | 1 | `board` not a verb; then the publish line was missing | 0 |
| 11 import: counts, identity, `--harvest`, no timeout | 1 | `import` not a verb | 0 |
| 12 `--raw` / `--json` | 1 | rendered text printed (`Unexpected token 'c'`) | 0 |
| 13 offline | passed on first run | 83-02 renderOffline | 0 |
| 14 usage passthrough | passed on first run | mutation (everything on stdout) → exit 1 (stderr empty), reverted | 0 |
| 15 no binary, wrong AOFORGE_LEDGER_BIN | passed on first run | same mutation → exit 1, reverted | 0 |
| 16 incompatible binary | passed on first run | 83-02 handshake | 0 |
| 17 handshake reuse | passed on first run | 83-02 version cache | 0 |
| 18 `--bogus`, unknown verb, no verb | 1 | unknown verb crashed (TypeError); `--bogus` part already refused by the flag guard | 0 |
| 19 `--help` | passed on first run | the help entry landed with row 11 (needed for `--harvest`) | 0 |
| 20 sign-in error | passed on first run | 83-02 renderer and signInHint | 0 |
| 21 ESC, command rewrite | passed on first run | mutation (`verbs: []`) → exit 1 (`aoforge-ledger claim` not rewritten), reverted | 0 |
| 22 parseLedgerArgs | passed on first run | written with row 1; mutation (forwarded value not kept) → exit 1, reverted | 0 |
| 23 e2e gate | — | TDD-EXCEPTION; RED evidence: `AOFORGE_LEDGER_BIN=/nonexistent AOFORGE_LEDGER_E2E_OK=1` → `# SKIP AOFORGE_LEDGER_BIN=/nonexistent does not exist` | 0 (skip) |
| 24 e2e race | not_available | not run against a real binary (not asked for in this run) | — |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (task, scoped) | the Task 1 and Task 2 commands above | 0 | PASS |
| test (full suite) | `heavy env ... npm test`, once for the wave at the end of 83-16 (dispatch: one full run at the end) | — | deferred: result in 83-16-SUMMARY.md |
| real-binary e2e (row 24) | `AOFORGE_LEDGER_BIN=<core build> AOFORGE_LEDGER_E2E_OK=1 node --test work-ledger-e2e.test.cjs` | — | not_available (never a pass) |

The enabled branch of the e2e was dry-run once against 83-01's fake (AOFORGE_LEDGER_BIN = the fake,
AOFORGE_LEDGER_E2E_OK=1, from a scratch script): it passed and the fake logged `new`, two concurrent `claim`s as e2e-a
and e2e-b, then the winner's `update --state done` and `release`. That proves the code path runs, not the race.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (verbs through the seam with core 1.1 flags only, rendered or raw: rows 1, 3, 5, 6, 8-12;
  exit codes and owner-naming refusals: rows 2, 4-6, 10, 12-14; no binary and incompatible: rows 15, 16; import
  passthrough with no timeout: row 11; flag guard and help: rows 11, 18, 19; e2e skipped with its reason, forcing the
  test ledger: rows 23, 24 as written)
- Gate failures: none in the scoped runs; the full suite runs once at the end of the wave

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` (created): VERBS, parseLedgerArgs, cmdLedgerRoute.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs` (created): rows 1-22.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs` (created): rows 23-24.
- `plugins/aoforge/aoforge/bin/aof-tools.cjs`: lazy require and `case 'ledger'`.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs`: `renderImport` (exported), `publishedLine`, wired into
  `renderResult`.
- `plugins/aoforge/aoforge/bin/lib/help.cjs`: the `ledger` entry.
- `plugins/aoforge/aoforge/bin/lib/flag-spec.cjs`: `LEDGER_CLIENT` and `ledger`.
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs`: nine `ledger` PROBES rows.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs`: row 7.

## Decisions Made

See key-decisions. Also: the usage text for `ledger` alone comes from `help.cjs` `COMMANDS.ledger.usage` (one source);
`board --publish` prints core's markdown, then `published the Work board to issue #<n>` (core's own text-mode line).

## Deviations from Plan

### Auto-fixed / adjusted

1. **Fixtures row 7 (the dispatch's small fix, its own commit 95845b32).** 83-01's row 7 used a 200 ms caller timeout;
   under full-suite load node's start-up took longer, so the fake was killed before it logged the call (83-02's full
   run hit it). Now: caller timeout 5 s against a 120 s delay, and explicit checks that the timeout is what ended the
   child (`ETIMEDOUT`, `SIGTERM`, no exit status, empty stdout, killed between 5 s and 120 s) and that the call was
   logged before the wait. What it proves is unchanged; it now costs about 5 s.
2. **[Rule 2 - Correctness] The renderer gains `renderImport` and the publish line** (`work-ledger-render.cjs`, not in
   this TRD's files_modified, but in 83-03's wave-3 ownership of the client CLI files per CONTEXT "Waves and file
   ownership (Revision 2)"). Row 11 needs rendered import counts and row 10 the publish result; 83-02's renderer printed
   `import: ok` and the markdown only.
3. **The help entry, FLAG_SPEC and PROBES landed at row 11, not 18-19:** row 11's `import --harvest` needs the flag
   guard, and the guard runs only for a command with a help `mutates: true` entry and a FLAG_SPEC entry.
4. **A PROBES row for the bare `ledger`** (the `default: {}` rule), as `state` has: flag-guard-cli 15b requires one per
   spec entry.
5. **Streams:** the TRD names stdout for refusals; errors and usage go to stderr (key-decisions).
6. **Commit CLI:** the dispatch's `node ~/.claude/aoforge/bin/aof-tools.cjs commit` with `--cwd <worktree>`, the same
   verb as the repo path the TRD names.
7. **Preflight:** the dispatch gave the worktree and no REPO_ROOT. `exec-context check` ran with the worktree as
   `--repo`, base 94a0e7e3, no `--id` (nothing written into the main repository's git dir): exit 0, `base_visible: true`,
   checkout the worktree, branch `feat/ledger-client-83`. The repository is UNPROVEN by that check (it compares the
   worktree with itself); `repo_root` reported `/Users/markemerson/Source/devflow-claude`, which was not touched.

## Issues Encountered

None beyond the deviations. Nothing in `devflow-claude` or the core worktree was touched; no real binary, `gh` or
GitHub was used.

## User Setup Required

None. To run the real-binary race: build core, run `aoforge-ledger setup` once in your own terminal, then
`AOFORGE_LEDGER_BIN=<build> AOFORGE_LEDGER_E2E_OK=1 node --test plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs`
(it writes only to AOCyberAI/aoforge-ledger-test).

## Next Objective Readiness

- 83-11 adds the lane and queue verbs as VERBS entries (claim's lane rendering, `release lane:… --to … --operator …`,
  `heartbeat --every` with `passthrough: true`), each with its FLAG_SPEC subcommand, PROBES row and help line.
- 83-15 adds `install` and `whoami`; 83-06 can read `aof-tools ledger list --mine` output or call `readSnapshot`.
- 83-10 documents the verbs; `flag-spec.repo.test` will check every documented `aof-tools ledger ...` invocation
  against FLAG_SPEC.ledger.
- WLC-01, WLC-02 and WLC-08 are not marked complete here: Revision 2 maps each to later TRDs too (83-15; 83-07, 83-14;
  83-04), and none is in REQUIREMENTS.md.

## Self-Check: PASSED

- FOUND: work-ledger-cli.cjs, work-ledger-cli.test.cjs, work-ledger-e2e.test.cjs (plugins/aoforge/aoforge/bin/lib/)
- FOUND commits: 95845b32, 85f29dbc, caebc00c, 1b43f58a (`git log --oneline 87c63cd3..HEAD` on feat/ledger-client-83)
- Working tree clean before the SUMMARY post.
