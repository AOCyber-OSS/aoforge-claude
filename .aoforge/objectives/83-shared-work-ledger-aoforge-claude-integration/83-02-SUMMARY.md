---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "02"
subsystem: work-ledger
tags: [node, work-ledger, client-seam, renderer]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake aoforge-ledger (installFakeLedger) and the hand-built contract 1.1 builders"
provides: ["work-ledger-client.cjs: the one seam that spawns aoforge-ledger and aoforge-orchestrate (discovery env/install dir/PATH, per-session per-build contract handshake, identity env with no token code, exit codes 0-4 passed through, passthrough mode, readSnapshot)", "work-ledger-render.cjs: pure text for core's flat JSON, refusals, offline/unavailable states, snapshot lines and toClientCommand"]
affects: [83-03, 83-06, 83-08, 83-09, 83-11, 83-12, 83-14, 83-15, 83-16]
tech-stack:
  added: []
  patterns: ["runner seam _setRunner/_resetClient as gh-client _setRunGh", "out-of-tree version cache with tmp + rename (awareness-store)", "tui _sanitize ESC/newline guard on every JSON string"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs
  modified: []
key-decisions:
  - "The client holds no token code at all (R9): the child env is the caller's env plus AOFORGE_HARNESS, AOFORGE_SESSION_ID and AOFORGE_SESSION_NAME; the one removal is a caller's AOFORGE_SESSION_ID that is not a UUID when no valid id resolves, so a literal ${CLAUDE_SESSION_ID} never reaches core as a session id"
  - "signInHint takes (bin, source): a pure function cannot tell a PATH binary from a full path, so run results carry source ('env'|'install'|'path') beside bin"
  - "human-token-in-session renders the client's own line naming the token kind and the person's own sign-in, not core 1.1's message, which names the App's installation token"
  - "toClientCommand rewrites core's instructions (messages, errors, warnings, repair and change lines), never ids, titles or names"
  - "WLC-01 is not marked complete by this TRD: Revision 2 maps it to 83-02, 83-03 and 83-15, and it is not in REQUIREMENTS.md"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 37min
completed: 2026-12-22
---

# Objective 83 TRD 02: Work-ledger client seam and renderer Summary

**`work-ledger-client.cjs` is the only spawn site for the two core binaries: it finds them (env variable, install dir, PATH), checks the contract once per session per build, passes this session's identity in the child env and core's exit codes through, and holds no token code; `work-ledger-render.cjs` turns core's flat JSON into text that names refusal owners, fixes and what was not written, and never renders an outage as an empty list.**

## Performance

- Started: 2026-12-22T21:51:35Z
- Completed: 2026-12-22T22:28:56Z (37 min, about 8 of them the full suite)
- Tasks: 2 of 2
- Files: 4 created, 0 modified

## Progress
- [x] Task 1: work-ledger-client.cjs (rows 1-17), test 9b5c6199 — be04ac02
- [x] Task 2: work-ledger-render.cjs (rows 18-27), test 56564849 — 07f8c4d6

## Accomplishments

- `run(verb, args, opts)`: kill switch, identity, discovery, handshake, then `<bin> <verb> ... --json` through the
  runner seam; exit codes 0-4 unchanged; any other exit, a timeout (`timed out after 0.3 s`), a failed spawn, empty or
  unreadable JSON become exit 1 with the reason. Passthrough mode for the binary's own loop (stdio inherited, no
  `--json`, no timeout). Never throws (a top-level guard plus a guarded runner call).
- Discovery: `AOFORGE_LEDGER_BIN` / `AOFORGE_ORCHESTRATE_BIN`, then `<stateDir>/bin/<name>`, then PATH; a set variable
  that names no executable is an error naming its value, never a fallback. Install hints name `aof-tools ledger
  install` (`--orchestrator` for the orchestrator).
- Handshake: `version --json` once per session per binary build (realpath, mtime, size), cached in
  `<stateDir>/version.json` per binary name and in-process; build metadata accepted; too new → update the plugin, too
  old → `aof-tools ledger install`; only compatible answers are cached.
- Identity: `--session-id`, `AOFORGE_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`; non-UUIDs ignored with a warning; name from
  `--session`, `AOFORGE_SESSION_NAME` or the id's first two hex; `needsIdentity` refuses before any spawn.
- `readSnapshot`: one `list --mine` (8 s), or the reason it is unavailable (offline, timed out after 8 s, not signed
  in, no session identity, not found, core's error); `{configured: false}` when the ledger is not set up here.
- Renderer: per-verb success lines, `usage:`, refusals (reason, core's message, owner, fix, "Nothing was written." /
  "Your change was not written."), offline ("unknown, not empty; ... run it again later"), `error:` plus the sign-in
  hint, list/show/board, unavailable and snapshot lines, toClientCommand, the ESC/newline guard everywhere.

## Exported API (for 83-03 and later TRDs)

`lib/work-ledger-client.cjs`:

| Export | Signature | Returns |
|---|---|---|
| `BINARIES` | `{'aoforge-ledger': {env: 'AOFORGE_LEDGER_BIN'}, 'aoforge-orchestrate': {env: 'AOFORGE_ORCHESTRATE_BIN'}}` | frozen |
| `SUPPORTED_CONTRACT_MAJOR` | `1` | |
| `stateDir({env, home})` | `AOFORGE_WORK_LEDGER_DIR`, else `<home or env.HOME>/.claude/aoforge/state/work-ledger` | path or null |
| `installDir({env, home})` | `<stateDir>/bin` | path or null |
| `discoverBinary({env, home, name = 'aoforge-ledger'})` | env variable, install dir, PATH | `{found, path, source: 'env'\|'install'\|'path'\|null, looked, reason?}` (`reason` only for a wrong env variable) |
| `isConfigured({env, home})` | not `AOFORGE_WORK_LEDGER=off` and (aoforge-ledger found, or `AOFORGE_LEDGER_BIN` set, or the state dir exists) | boolean |
| `resolveIdentity({flags, env})` | `flags.sessionId`, `AOFORGE_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`; name `flags.session`, `AOFORGE_SESSION_NAME`, first two hex | `{sessionId, name, warnings}` |
| `handshake({bin, name, env, home, sessionId, timeoutMs})` | cached `version --json` and contract check | `{ok: true, version, cached, cache_error?}` or `{ok: false, message}` |
| `run(verb, args = [], opts)` | opts `{env, home, flags, needsIdentity, binary, timeoutMs, passthrough}`; `verb` may be two words | `{code, json, stdout, stderr, status, message, identity, bin, source, signin}`; on a client-side failure `code: 1` with `message` and one of `disabled`, `no_identity`, `missing` (+ `looked`, `misconfigured`), `timed_out` (+ `timeoutMs`); passthrough → `{code, identity, bin, source}` (+ `message` on failure) |
| `readSnapshot({env, home, flags, timeoutMs = 8000, binary})` | one `list --mine` | `{configured: false}` / `{configured: true, available: true, session, items, claims, warnings}` / `{configured: true, available: false, session, reason}` |
| `isSignInError(result)` | exit 1 and `/no ledger token\|aoforge-ledger login/` in `json.error` or stderr | boolean |
| `installHint(name, looked)` | the install message for `aoforge-ledger` or `aoforge-orchestrate` | string |
| `signInHint(bin, source)` | `` not signed in to the work ledger: run `<cmd> setup` in your own terminal (...) ``; `<cmd>` is the basename for `source === 'path'` or no bin, else the full path | string |
| `_setRunner(fn)` / `_resetClient()` | runner `(bin, argv, options) → {status, signal, stdout, stderr, error: {code, message} \| null}`; `_setRunner(null)` restores the default; `_resetClient()` restores it and clears the in-process handshake memo | |

`lib/work-ledger-render.cjs` (pure; every function returns a string unless noted):

| Export | Signature | Output |
|---|---|---|
| `renderResult(verb, result, opts)` | opts `{subject, session, verbs}` | by `result.code`: 0 per verb (claim, update, release, new; list/show/board via their renderers; other verbs the item line or `<verb>: ok`) plus `warning:` lines; 2 `usage: <error>`; 3 `renderRefusal`; 4 `renderOffline`; else `error: <message>` and `signInHint(result.bin, result.source)` when `result.signin` |
| `renderItemLine(item)` | | `<id> [<type> <state>] <repo> — <title> (<owner>[, stale] \| unclaimed)[ · record behind: <holder> holds it \| nobody holds it]` |
| `renderList(json, {verbs})` | | item lines, `claims:` with `  <key> (<owner>[, stale]) lease until <t>`, `warning:` lines; `no items match.` when both are empty |
| `renderShow(json, {verbs})` | | item line, `owner: <name> (<harness>, <human>)` or `none`, `lease until <t>[, stale]`, `record behind: ...; repair: <cmd>`, `links:`, `events (N):` with `#<seq> <observed_at> <author> <kind>[ <from> → <to>][ by <name>]`, `dropped: N` (+ reports), `info: N` when any |
| `renderBoard(json)` | | core's `markdown` verbatim, ESC replaced, line breaks kept |
| `renderRefusal(json, {verb, subject, session, verbs})` | | `refused (<reason>): <message>`, `held by <owner>` when the message does not name it, the fix line, then `Nothing was written.` (`Your change was not written.` for `update`) |
| `renderOffline(json, {verbs})` | | `work ledger offline: <error>. The ledger is unknown, not empty; nothing was written; run it again later.` |
| `renderUnavailable(reason)` | | `work ledger unavailable: <reason>` |
| `renderSnapshotLines(snapshot, {max = 8})` | | array: `[]` not configured; one unavailable line; `Work ledger (session <s>): no claims`; else the header and at most `max` lines under it, the last `  … +N more: aof-tools ledger list --mine` on overflow |
| `toClientCommand(text, verbs)` | | `aoforge-ledger <verb>` → `aof-tools ledger <verb>` for verbs in `verbs` only |

Refusal fixes: already-owned → `take it over only once it is stale: aof-tools ledger claim <key> --takeover
[--operator <human> for lane:/train: keys] --reason "<why>"`; not-owner → `this session is <s>.`; bad-transition with
`need: reason` → `this change needs a reason: add --reason "<why>"`; contract-too-new → `upgrade aoforge-ledger to
write (reads still work): aof-tools ledger install`; session-name-required → `set AOFORGE_SESSION_NAME ...`;
human-token-in-session → the client's own line (kind, unset AOFORGE_LEDGER_TOKEN, run `aoforge-ledger setup` in your
own terminal); every other reason (the lane reasons, reserved and unknown ones) → core's message only.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: work-ledger-client.cjs (rows 1-17) | `heavy --light env TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs` (17 tests) | 0 | PASS |
| 2: work-ledger-render.cjs (rows 18-27) | same, `work-ledger-render.test.cjs` (10 tests) | 0 | PASS |
| Verification: no spawn in the renderer | `rg -n -e 'spawnSync' -e 'spawn\(' work-ledger-render.cjs` | 1 (no match) | PASS |
| Verification: no token code, no session/ledger argv, no client-side stale | `rg` for `AOFORGE_LEDGER_TOKEN`, `APP_KEY`, `aoforge-ledger-token`, `find-generic-password`, `auth token`, `config/aoforge-ledger`, `'--session'`, `'--ledger'`, `lease_until\s*<`, `Date\.now\(\) >` in work-ledger-client.cjs | 1 (no match) | PASS |
| Doc-refs rule | `rg -n 'aoforge:ledger'` over both modules | 1 (no match) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 9b5c6199 | test(83-02): work-ledger client seam |
| 1 GREEN | be04ac02 | feat(83-02): work-ledger client seam |
| 2 RED | 56564849 | test(83-02): work-ledger renderer |
| 2 GREEN | 07f8c4d6 | feat(83-02): work-ledger renderer |

No refactor commits: tidying (the never-throw guards, the module headers, threading `verbs`) was done before each GREEN
commit, with the rows green before and after.

## TDD Evidence

One row at a time: each RED is that row's run (`--test-name-pattern "^<row>\. "`, or the whole file for rows 1 and
18) before its code, each GREEN the whole file after it. Guard rows that passed on first run were checked by a
temporary mutation of the code they guard, which turned them red, then reverted.

| Row | RED exit | Why it failed | GREEN exit |
|---|---|---|---|
| 1 spawned claim | 1 | MODULE_NOT_FOUND | 0 |
| 2 exit passthrough | 1 | exit 7 passed through (`7 !== 1`) | 0 |
| 3 wrong-owner isolation | 1 | no version.json (state dir ENOENT) | 0 |
| 4 timeout | 1 | no timeout applied (`0 !== 1`) | 0 |
| 5 garbled JSON | 1 | JSON.parse threw out of run | 0 |
| 6 handshake cache | 1 | two handshakes for one session (`2 !== 1`) | 0 |
| 7 incompatible | 1 | no contract check (`0 !== 1`) | 0 |
| 8 passthrough | 1 | stdout empty: output was captured | 0 |
| 9 env passthrough | passed on first run | guard over row 1's child env; mutation (drop GH_TOKEN, set AOFORGE_HUMAN) → exit 1, reverted | 0 |
| 10 no token code | passed on first run | same guard and mutation → exit 1, reverted | 0 |
| 11 discovery order | 1 | install dir not searched | 0 |
| 12 install hint | 1 | `missing` undefined: no hint | 0 |
| 13 identity | 1 | AOFORGE_SESSION_ID not read | 0 |
| 14 sign-in | 1 | `isSignInError is not a function` | 0 |
| 15 isConfigured | 1 | `isConfigured is not a function`, then `readSnapshot is not a function` (its off-switch line) | 0 |
| 16 readSnapshot | 1 | `readSnapshot is not a function` | 0 |
| 17 runner seam, memo, never-throw | 1 | memo missing (`1 !== 0`); then TypeError from `path.join(42)` thrown out of run | 0 |
| 18 item line | 1 | MODULE_NOT_FOUND | 0 |
| 19 per-verb success | 1 | `renderResult is not a function` | 0 |
| 20 refusals | 1 | `renderRefusal is not a function` | 0 |
| 21 human-token-in-session | 1 | core's message printed (names the installation token) | 0 |
| 22 unknown reasons, nested values | passed on first run | guard over rows 18-20; mutation (`text()` → `String(v)`) → exit 1 `[object Object]`, reverted | 0 |
| 23 offline, usage, error | 1 | offline rendered as `claimed ` (no code dispatch) | 0 |
| 24 list, board, show | 1 | `renderList is not a function` | 0 |
| 25 unavailable, snapshot | 1 | `renderUnavailable is not a function` | 0 |
| 26 toClientCommand | 1 | `toClientCommand is not a function` | 0 |
| 27 ESC and newlines | passed on first run | guard over row 18's sanitize; mutation (no ESC replacement) → exit 1, reverted | 0 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (task, scoped) | `heavy --light env TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test work-ledger-client.test.cjs work-ledger-render.test.cjs` | 0 | PASS (27/27) |
| test (full suite) | `heavy env TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home npm --prefix <worktree> test` | 1 | FAIL (11 of 14996; none in this TRD's files, all 27 new tests pass) |

fish is not installed here, so `watcher-shell.test.cjs` was not excluded. Full suite: tests 14996, pass 14898, fail 11,
skipped 87, 423 s. `git diff --stat 94a0e7e3..HEAD` touches only this TRD's four files and this SUMMARY.

| Failing file | Failures | Cause |
|---|---|---|
| `plugins/aoforge/aoforge/bin/aoforge-watch.test.cjs` | 3 (foreground daemon: pid file not written within 3 s; C-2 start) | Known on the base (dispatch; 83-01 recorded it on 9a5cf16b). |
| `plugins/aoforge/aoforge/bin/handoff-e2e.test.cjs` | 6 (daemon pid file / done record never appears) | Known on the base (dispatch; 83-01 recorded all 6 on 9a5cf16b). |
| `plugins/aoforge/aoforge/bin/lib/roadmap-reconcile.test.cjs` E2E1 | 1 (`trd_summary_exists`: 83-02 has a SUMMARY, its ROADMAP line is unticked) | This run's mid-run state: the progress-checkpoint SUMMARY is committed before `trd finalize` ticks the roadmap. Re-run after finalize: see the executor's return. |
| `plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs` row 7 | 1 (the fake logged no call) | 83-01's test, not changed here: a 200 ms caller timeout races node's start-up under full-suite load, so the fake is killed before it logs. It passes alone (21/21); see Issues Encountered. |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 7/7 (discovery order and no fallback: rows 11, 12; install and contract messages, build
  metadata: rows 6, 7, 12; handshake once per session per binary build: row 6; exit codes 0-4 and the rest: rows 2-5;
  no token code and the identity env only: rows 1, 9, 10, 13; sign-in hint: rows 14, 23; refusals and outage
  rendering: rows 20-25)
- Gate failures: full suite exit 1: 9 known daemon failures (aoforge-watch, handoff-e2e), roadmap-reconcile E2E1 from
  the mid-run SUMMARY, and 83-01's timing-sensitive fixtures row 7 under load (see Validation Gate Results)

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` (created): the seam.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs` (created): rows 1-17.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` (created): the renderer.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs` (created): rows 18-27.

## Decisions Made

- `signInHint(bin, source)` and a `source` field on run results (see key-decisions).
- An in-process handshake memo beside the cache file, keyed by binary name, build and session; `_resetClient()` clears
  it with the runner (the TRD's "`_resetClient()` clears both").
- The handshake runs under the verb's timeout (60 s when the verb has none); an unwritable state dir does not fail the
  verb (`cache_error`).
- Too old for `aoforge-orchestrate` names `aof-tools ledger install --orchestrator`.
- `renderSnapshotLines`'s `max` caps the lines under the header, the overflow line included.
- An already-owned refusal on a `lane:` or `train:` key adds `--operator <human>` to the takeover hint (orchestration
  §12.4); a refusal whose message does not name the owner gets `held by <owner>`.
- `renderShow` adds core's repair command for a record behind, the dropped and info reports, and `by <session>` on
  each event.

## Deviations from Plan

### Auto-fixed / adjusted

1. **[Rule 2 - Correctness] A caller's non-UUID AOFORGE_SESSION_ID is not passed on.** The TRD says nothing else is
   added or removed from the child env. When neither the flag, AOFORGE_SESSION_ID nor CLAUDE_CODE_SESSION_ID is a UUID,
   the child env drops the caller's bogus AOFORGE_SESSION_ID (it stays inside the three identity keys the client
   owns); otherwise core would record a literal `${CLAUDE_SESSION_ID}` as the session id, or answer `list --mine` with
   nothing, which reads as nothing held. Row 13 covers it. Commit be04ac02.
2. **Row 2 adds exit 7 → exit 1** (the truth "any other exit becomes exit 1"), so the row could go RED; the 0-4 cases
   alone passed with row 1's code.
3. **`signInHint(bin, source)`** instead of `signInHint(bin)`; **run results carry `source`, `status`** and the
   client-side failure flags listed in the API table.
4. **human-token-in-session replaces core's message** with the client's line (row 21 forbids "installation token",
   which core 1.1's message contains).
5. **toClientCommand is applied to core's instructions only** (messages, errors, warnings, repair and change lines),
   not to ids, titles or names: rewriting a title would change the person's data.
6. **Never-throw coverage added to row 17** (a throwing runner, a non-string home, null args and flags), with a
   top-level guard in `run`, `handshake` and `readSnapshot`.
7. **Commit CLI:** the dispatch's `node ~/.claude/aoforge/bin/aof-tools.cjs commit` was used, not the repo path the TRD
   names; both are the same verb.
8. **Preflight:** the dispatch named the worktree and branch but no `REPO_ROOT` or `WAVE_BASE`. `exec-context check`
   ran with the worktree as `--repo` and base 94a0e7e3 (HEAD, the Revision 2 commit), without `--id`, so no claim was
   written into the main repository's git dir: exit 0, `base_visible: true`, checkout the worktree, branch
   `feat/ledger-client-83`, clean tree. The repository comparison is the worktree against itself, so the repo is
   UNPROVEN by that check (common dir `/Users/markemerson/Source/devflow-claude/.git`, not touched otherwise).
9. **Stale draft:** a stale 83-02 draft SUMMARY in the draft dir was deleted unread and this one written fresh.

## Issues Encountered

- `work-ledger-fixtures.test.cjs` row 7 (83-01) failed once when the three ledger test files ran in one `node --test`
  call: its 200 ms caller timeout killed the fake before it logged the call (node startup under load). It passed alone
  right after (21/21). It failed the same way in the full suite. Not changed here (not this TRD's file); a follow-up
  should raise that caller timeout (for example 1000 ms against a 5000 ms delay), since the new spawn-heavy test files
  add to the load it races.

## User Setup Required

None.

## Next Objective Readiness

- 83-03 builds `aof-tools ledger` on `run` and `renderResult` (pass the CLI's VERBS keys as `verbs`, the forwarded key
  as `subject`, and `needsIdentity` for writes; `import` with `timeoutMs: 0`).
- 83-06 and 83-09 use `readSnapshot` and `renderSnapshotLines` / `renderUnavailable` (timeouts 8000 and 4000).
- 83-11 adds the lane renderers (operator-required, not-orchestrator, gates, overlaps, queue) and runs `heartbeat
  --every` with `passthrough: true`; 83-12 passes `binary: 'aoforge-orchestrate'`; 83-15 installs into `installDir()`.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, work-ledger-client.test.cjs, work-ledger-render.cjs,
  work-ledger-render.test.cjs
- FOUND commits: 9b5c6199, be04ac02, 56564849, 07f8c4d6 (`git log --oneline 94a0e7e3..HEAD` on feat/ledger-client-83)
- Working tree clean before the SUMMARY post.
