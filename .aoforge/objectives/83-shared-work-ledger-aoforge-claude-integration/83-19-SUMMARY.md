---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "19"
subsystem: work-ledger
tags: [node, work-ledger, hooks, session-names]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake and payload builders; 83-02 client run/resolveIdentity/stateDir; 83-07 wait sessions (a1); 83-09 SessionStart branch and deadlines"
provides:
  - "work-ledger-session-name.cjs: slug, deriveName, suggestNames, bounded gitFacts, the 0600 name file (nameFilePath, readNameFile, writeNameFile, nameRecord, refreshRecord), surfacesFromEnv, askNameLine, humanHandle, learnHuman"
  - "work-ledger-client resolveIdentity: --session > AOFORGE_SESSION_NAME > this session's name file > the id's first two hex characters; run learns the session's person from its own owner ref"
  - "work-ledger-hook.js SessionStart: writes the name file (title, kept, or provisional derived) before the snapshot, and puts the name-ask line first on startup"
  - "__fixtures__/work-ledger-session-fixtures.cjs: A1, B7, the attention hook payloads, gitRepoDir, plainDir, nameFileFor, seedNameFile, waveEnv, ASSUMPTIONS"
affects: [83-20, 83-21, 83-22, 83-23, 83-26, 83-30]
tech-stack:
  added: []
  patterns:
    - "a per-session file keyed by the session id under the state dir, 0600, tmp + rename"
    - "a git shim first on PATH counts a spawned hook's git calls"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.names.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-session-fixtures.test.cjs
    - plugins/aoforge/hooks/work-ledger-hook.names.test.js
  modified:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/hooks/work-ledger-hook.js
    - plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
key-decisions:
  - "gitFacts makes two git calls that work on an unborn branch and in a linked worktree: rev-parse --show-toplevel --git-path HEAD (HEAD's file names the branch) and remote get-url origin; rev-parse --abbrev-ref HEAD fails on a repo with no commit, which is what the fixture repos are"
  - "83-09's SessionStart rows 9-14 and RF7 give a5 and b7 name files with their handles: SessionStart now names an unnamed session from the payload's cwd, so without a name file those rows would see a derived name that depends on where the repo is checked out"
  - "With AOFORGE_SESSION_NAME set, SessionStart still writes the name file (derived, provisional) for its Wave and Node ids, and never asks; every ledger call of that session uses the env name, which wins over the file"
  - "source dir is used whenever git gave no repo (outside a repo, or git out of time), source derived when it did"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 23min
completed: 2026-12-28
---

# Objective 83 TRD 19: Readable session names and the session's person Summary

**A session's ledger name is now the person's own title, or the name they chose when asked, or a provisional `<repo>[-<worktree or branch leaf>]-<hex2>` derived at SessionStart (aoforge-claude-ledger-build-9c), stored in a 0600 name file with where the session runs (Wave block, tab and workspace; the Node session); every `aof-tools ledger` call and hook of that session writes as it; a new interactive session is asked for a name first; and the client learns the session's person only from core's answers about this session.**

## Performance

- Duration: about 23 min (2026-12-28T21:14Z to 21:37Z), plus the full suite (326 s).
- Tasks: 3 of 3.
- Files: 6 created, 4 modified.

## Progress
- [x] Task 1: Hook payload and git fixtures (F1-F3) — 15d445e3
- [x] Task 2: The name module, the client's name file and the person (rows 8-13) — 3bbff92e
- [x] Task 3: SessionStart writes the name file and asks for a name (rows 1-8) — 1c2b0902

## Accomplishments

- **Names.** `resolveIdentity({flags, env, home})`: `--session`, else AOFORGE_SESSION_NAME, else the name in `<stateDir>/sessions/<session id>.json` (read only when `home` is given), else the two hex characters. A garbled file, or one that names another session, is one warning and the two hex characters. No git and no network in the client.
- **SessionStart, before the snapshot** (configured machines only):
  1. the payload's `session_title` → the name as typed, slugged to 40 (`Drive picker` → `drive-picker`), source title;
  2. else an existing name file → kept (resume, clear and compact keep their name; git is not run), with only `pid`, `socket` and `surfaces` refreshed;
  3. else two bounded git calls → the derived name, provisional (source dir when git gave no repo).
  The snapshot then runs as that name. On source startup, with a provisional name, no AOFORGE_SESSION_NAME and the setting on, the first context line is the name-ask line; it counts toward the 8 lines.
- **The ask line** (exact): `This session has no name yet. Before anything else, ask your person to name it with AskUserQuestion (header "Session name"; options "<s1>" and "<s2>"; they can type another), then run: node ~/.claude/aoforge/bin/aof-tools.cjs ledger name "<their answer>"`. The two suggestions are the derived name and `<repo>-<branch leaf>` (else `<repo>-<cwd leaf>` for a subdirectory, else the name without the two characters): `aoforge-claude-ledger-build-a1` and `aoforge-claude-ledger-client-83` in this worktree.
- **Never a session title from SessionStart.** Where it would go, for 83-22: `hookSpecificOutput.sessionTitle` (SESSION_START_FIELDS in `hooks/__fixtures__/hook-output-schema.js`; the same field name on UserPromptSubmit per the 2.1.358 research). `rg -n sessionTitle plugins/aoforge/hooks/work-ledger-hook.js` prints nothing.
- **The person.** `humanHandle({env, home})`: AOFORGE_HUMAN, else `<stateDir>/human.json`'s handle, else null. `learnHuman` runs after every successful `client.run` with JSON, only when AOFORGE_HUMAN is unset: the first of `owner`, `item.owner`, `claim.owner`, `items[].owner` whose `session_id` is this session's and whose `human` matches `^[a-z0-9][a-z0-9._-]{0,38}$` is written `{v: 1, handle, learned_from: <verb>, at}` (0600; not rewritten when it already holds that handle). It never enters the child env (83-02 row 9 still pins exactly three added keys).
- **Settings.** `work_ledger.ask_session_name` in the repo's `.aoforge/config.json` (default true) and `AOFORGE_ASK_SESSION_NAME=off`. `work_ledger.session_title` is not built.

## The name file (for 83-20 to 83-30)

`<stateDir>/sessions/<session id>.json`, mode 0600, dir 0700, written by tmp + rename:

```
{
  "v": 1,
  "session_id": "<uuid>",
  "name": "aoforge-claude-ledger-build-a1",          // slug words, at most 64 characters
  "source": "title" | "set" | "derived" | "dir",
  "provisional": true,                               // true only for derived and dir
  "title": "Drive picker",                           // only for source title
  "suggestions": ["<derived>", "<second>"],          // only for derived and dir
  "cwd": "/abs/path" | null,
  "host": "<os.hostname()>",
  "pid": <CLAUDE_PID as a number> | null,
  "socket": "<CLAUDE_CODE_MESSAGING_SOCKET>" | null,
  "surfaces": {
    "wave": {"block": "<uuid>", "tab": "<uuid>", "workspace": "<uuid>"} | null,   // all three UUID-shaped, else null
    "node_session": "<AOCORE_NODE_SESSION_ID>" | null                              // ^[A-Za-z0-9._-]{1,64}$
  },
  "set_at": "<ISO time>"
}
```

- `readNameFile({sessionId, env, home})` → `{path, file}` (file null when none) plus `warning` when one cannot be used; never throws.
- `writeNameFile(record, {env, home})` validates the record (v 1, a UUID session id, a slug name, a known source) and throws on an invalid record or an I/O error: the caller says so.
- `nameRecord({sessionId, name, source, title?, suggestions?, cwd, env, now?})` builds a fresh record from where the session runs; `refreshRecord(record, env)` refreshes only `pid`, `socket` and `surfaces`. 83-21's `ledger name` should build its record with `{...existing, name, source: 'set', provisional: false}` (or `nameRecord` when there is none) and drop `suggestions`.
- WAVETERM_JWT is never read (only the three Wave ids and AOCORE_NODE_SESSION_ID).

## Exported API

`lib/work-ledger-session-name.cjs` (node builtins only; loads the client lazily for `stateDir`):
`slug, deriveName, suggestNames, gitFacts, nameFilePath, readNameFile, writeNameFile, nameRecord, refreshRecord, surfacesFromEnv, askNameLine, humanHandle, learnHuman, SOURCES, TITLE_MAX, GIT_TIMEOUT_MS, _setGitRunner`.

- `gitFacts(dir, {env, timeoutMs})` → `{top, repo: '<owner>/<name>' | null, branch | null}`, `{top: null}` outside a repo, `{top: null, timedOut: true}` when git ran out of time; `timeoutMs` is the budget of both calls (each at most 2 s). SessionStart gives it `min(2000, what the 9 s deadline leaves minus the snapshot's 4 s)`.

`lib/__fixtures__/work-ledger-session-fixtures.cjs`: `A1, B7, SESSION_IDS, QUESTION, NOTIFICATION_MESSAGES, askPayload, askAnsweredPayload, permissionPayload, permissionDeniedPayload, notificationPayload, stopWithMessage, promptWithTitle, sessionStartWithTitle, sessionEndPayload, interruptPayload, postToolPayload, gitRepoDir, plainDir, WAVE_IDS, waveEnv, nameFileFor, seedNameFile, ASSUMPTIONS`. Every payload defaults to A1. `askAnsweredPayload` puts the answer map in both `tool_input.answers` and `tool_response.answers` (undocumented; ASSUMPTIONS says so). `gitRepoDir` repos have no commit.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures | `heavy --light env TMPDIR=$SP/83-19/tmp HOME=$SP/83-19/home node --test work-ledger-session-fixtures.test.cjs work-ledger-fixtures.test.cjs` (30 tests) | 0 | PASS |
| 2: name module, client | same env, `node --test work-ledger-session-name.test.cjs work-ledger-client.names.test.cjs work-ledger-client.test.cjs work-ledger-cli.test.cjs` (45 tests) | 0 | PASS |
| 3: SessionStart | same env, `node --test hooks/work-ledger-hook.names.test.js work-ledger-hook.test.js work-ledger-hook.lifecycle.test.js hook-coexistence.test.js` | 0 | PASS |
| Verification | `rg -n sessionTitle hooks/work-ledger-hook.js` | 1 (no match) | PASS |
| Verification | `rg -n 'slice\(0, 2\)' work-ledger-client.cjs` → line 224, after the name file | 0 | PASS |
| Verification | `rg -n -e 'spawnSync\(.git' -e "'git'" work-ledger-client.cjs` | 1 (no match) | PASS |
| Verification | `rg -n WAVETERM_JWT work-ledger-session-name.cjs` → the header comment only ("never read") | 0 | PASS |

$SP is `/tmp/aof-83-19-WRUtUo`; test paths are under `plugins/aoforge/aoforge/bin/lib/` and `plugins/aoforge/hooks/`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | c84d2ae4 | test (F1-F3) |
| 1 GREEN | 15d445e3 | feat (fixtures; 83-01 exports hookEnvelope) |
| 2 RED | e19d9366 | test (rows 8-13) |
| 2 GREEN | 3bbff92e | feat (name module, client) |
| 3 RED | b52021b3 | test (rows 1-8) |
| 3 GREEN | 1c2b0902 | feat (SessionStart; 83-09 rows named) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | the Task verify sets above, through `heavy --light` | 0 | PASS |
| test (full suite, on 1c2b0902) | `heavy env TMPDIR=$SP/83-19/tmp HOME=$SP/83-19/home npm --prefix <worktree> test` | 1 | FAIL (14 of 15260; none from this TRD's code) |

15260 tests: 15156 passed, 14 failed, 90 skipped (326 s). fish is not installed, so watcher-shell.test.cjs was not excluded.

| Failing file | Failures | Cause |
|---|---|---|
| `aoforge-watch.test.cjs` | 5 | Known on the base (dispatch). |
| `handoff-e2e.test.cjs` | 5 | Known on the base (dispatch). |
| `project-state.test.cjs` cases 23, 29; `hooks/classify-session.test.js` S3 | 3 | This run's HOME: the brownfield fixtures live under `os.homedir()/.aoforge-test-fixtures`, and a HOME under the literal `/tmp/` prefix is a scratch dir to project-state (it checks the path as given). Rerun with `HOME=/private/tmp/...`: both files pass. Not a code failure; later runs use `/private/tmp`. |
| `roadmap-reconcile.test.cjs` E2E1 | 1 | ROADMAP drift: 83-19 (this run's progress checkpoint; `trd finalize` ticks it) and 83-07 (on the base: 83-07's SUMMARY is a progress checkpoint with no Self-Check, so its line stays unticked; not this TRD's). |

## TDD Evidence

Each task's rows were written against the test list and run before the code; each was then made green one function at a time.

| Row | RED (before the code) | GREEN |
|---|---|---|
| F1-F3 | `Cannot find module './__fixtures__/work-ledger-session-fixtures.cjs'` | 0 |
| 8-13 | `Cannot find module './work-ledger-session-name.cjs'` | 0 |
| 11-13, 10 | after the module: green; rows 8 and 9 still red: name `a1` where `release-coordinator` was expected (the client did not read the name file), human.json ENOENT (nothing learned) | 0 |
| 8, 9 | green after resolveIdentity and run changed | 0 |
| 1-6, 8 | name file ENOENT (SessionStart wrote none); row 5: the Wave block not refreshed | 0 |
| 7 | guard, passed before the code: an unconfigured machine was already silent | 0 |
| 83-09 rows 9-14, RF7 | red after the hook change (a derived name and the ask line); green after each row's sessions got name files | 0 |

Wrong-person and wrong-session isolation:
- Row 6: B7's SessionStart in the same worktree writes B7's file; A1's file is unchanged byte for byte; B7 lists as B7 even with A1's id in CLAUDE_CODE_SESSION_ID.
- Row 8 (client): B7 has no file and is `b7`; a file at B7's path that names A1 is ignored with a warning.
- Row 9 (client): an owner ref with B7's id and human justin teaches A1 nothing; AOFORGE_HUMAN set teaches nothing; an unsafe handle and a refusal teach nothing.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6.
  - Readable name, never the bare two characters once SessionStart ran: rows 1-3, 6.
  - Every call writes as the name, flag and env still win: client row 8 (spawned list), hook rows 1, 2, 4.
  - Asked at startup, never sessionTitle, a title never overwritten: rows 1, 2, 4, 5.
  - Wave and Node ids in the name file: rows 5, 8; module row 12.
  - The person from this session's own owner ref: client rows 9, 10.
  - An unconfigured machine sees nothing: row 7.
- Gate failures: see Validation Gate Results.

## Files Created/Modified

- `lib/work-ledger-session-name.cjs` (new): names, gitFacts, the name file, surfaces, the ask line, the person.
- `lib/work-ledger-client.cjs`: resolveIdentity reads the name file (with `home`); run passes `home` and calls learnHuman after a success; header comment.
- `hooks/work-ledger-hook.js`: `askSessionName`, `nameSession`, sessionStartEvent's naming step and the ask line, stderr lines for a name file it could not read or write; header comment.
- `hooks/work-ledger-hook.lifecycle.test.js`: `nameSessions`, `namedSandbox` for rows 9-14 and RF7.
- `lib/__fixtures__/work-ledger-fixtures.cjs`: exports `hookEnvelope`.
- Tests and fixtures: listed in key-files.

## Decisions Made

See key-decisions. Also:
- **`requirements-completed` is empty.** WLC-11 is done here except `aof-tools ledger name` (83-21); WLC-12 needs 83-20 to 83-22. Neither ID is in REQUIREMENTS.md.
- **Slug of an empty title is `s`**, as the gotchas say (`---` → `s`).
- **Leaf-starts-with-repo** is checked as the whole word (`aodex-drive` under `aodex`), so `aodexfoo` is a leaf like any other (`aodex-aodexfoo-a1`).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] 83-09's SessionStart rows pinned `a5`/`b7` and would now see derived names**
- **Found during:** Task 3.
- **Issue:** The TRD's recovery note covers rows that share a state dir; these rows run SessionStart itself, which now names an unnamed session from the payload's cwd (the checkout running the tests) and adds the ask line.
- **Fix:** Each of those rows gives a5 and b7 name files with their handles (source set) before it runs; every expected name and line is unchanged.
- **Files modified:** `hooks/work-ledger-hook.lifecycle.test.js`
- **Commit:** 1c2b0902

**2. [Rule 3 - Blocking] gitFacts' calls**
- **Issue:** `rev-parse --show-toplevel --abbrev-ref HEAD` exits 128 on a repo with no commit (the fixture repos, and any new repo).
- **Fix:** `rev-parse --show-toplevel --git-path HEAD`, then HEAD's file read for the branch; still two git calls.
- **Commit:** 3bbff92e

### Differences from the TRD text

- **83-01's fixtures export `hookEnvelope`** (one line, not in the TRD's file list): the TRD asks the new builders to compose 83-01's base payload, which was not exported.
- **Exports added** beyond the TRD's list: `nameRecord`, `refreshRecord`, `SOURCES`, `TITLE_MAX`, `GIT_TIMEOUT_MS`, `_setGitRunner` (the seam), and fixture helpers `seedNameFile`, `waveEnv`, `WAVE_IDS`, `QUESTION`, `NOTIFICATION_MESSAGES`, `SESSION_IDS`.
- **Row 5's git counter** is a `git` shim first on PATH that logs each call, not an in-process seam: the hook runs as its own process. Row 2 uses the same shim as the positive control (exactly two calls).
- **Rows added:** row 2 also checks that with twelve items the ask line counts toward the 8 lines; client row 9 also covers `items[].owner`, `item.owner` and a refusal; module row 13 also covers a repo with no origin.
- **SessionStart writes a stderr line** when the name file cannot be read (it is derived again) or written (the session writes as the in-memory name for now).
- **Commit CLI:** `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> commit`, per the dispatch.
- **Preflight:** the dispatch named the worktree and branch, no `REPO_ROOT` or `WAVE_BASE`, so `exec-context check` was not run: the repository is UNPROVEN by the dispatch. Recorded instead: `git rev-parse --show-toplevel` = the worktree, branch `feat/ledger-client-83`, HEAD c2a917ce at start, common dir `/Users/markemerson/Source/devflow-claude/.git` (not touched; commits went through `aof-tools commit` from the worktree).

## Issues Encountered

- The full suite's HOME under the literal `/tmp/` prefix made three brownfield-fixture tests see a scratch dir (see Validation Gate Results). Explained and proven by a rerun; not a code change.
- No real `aoforge-ledger`, GitHub, keychain, `op`, `~/.claude` or `~/.local/bin` write. Every spawned row used 83-01's fake with HOME and TMPDIR under the scratchpad.

## User Setup Required

None. Nothing changes on a machine that never configured the ledger.

## Next Objective Readiness

- **83-20:** `humanHandle({env, home})` is the person; `flags: {sessionId}` with `home` makes the name file name the worker's calls; the payload builders cover every attention event; `gitFacts(cwd).repo` gives `--repo`.
- **83-21:** `ledger name` writes through `writeNameFile` (see "The name file"); its print form can read `readNameFile(...).file.source` and `provisional`.
- **83-22:** the chosen name goes to `hookSpecificOutput.sessionTitle` on UserPromptSubmit; a `session_title` in a later payload should rewrite the file as source title.
- **For Mark:** nothing blocks. One note: 83-07's SUMMARY on the branch is still a progress checkpoint (no Self-Check), which keeps roadmap-reconcile's E2E1 red until 83-07 is finalized.

## Self-Check: PASSED

- Created files exist: work-ledger-session-name.cjs, its test, work-ledger-client.names.test.cjs, work-ledger-session-fixtures.cjs, its test, work-ledger-hook.names.test.js (FOUND).
- Commits exist on feat/ledger-client-83: c84d2ae4, 15d445e3, e19d9366, 3bbff92e, b52021b3, 1c2b0902 (FOUND).
