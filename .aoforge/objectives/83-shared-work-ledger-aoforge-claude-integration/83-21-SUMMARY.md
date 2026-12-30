---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "21"
subsystem: work-ledger
tags: [node, work-ledger, waits, cli]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-20 appendOps, linkArtifacts, KIND_PREFIX; 83-19 name file, humanHandle, slug; 83-07 wait and resolve verbs"
provides:
  - "aof-tools ledger wait --artifact URL|PATH (repeatable, at most 10), --kind question|vote|review, --on me: checked before core, never forwarded; artifacts linked after core's wait; the session's explicit and explicit-done journal ops"
  - "aof-tools ledger name [<new name>]: shows or sets this session's name file (local, no core call)"
affects: [83-22, 83-23, 83-24, 83-26]
tech-stack:
  added: []
  patterns:
    - "a verb's own client flags in VERBS (clientValues, clientRepeat), parsed out like --session and never forwarded"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
key-decisions:
  - "--artifact and --kind are wait's own client flags (VERBS.wait.clientValues, --artifact repeatable), taken out by parseLedgerArgs like --session, so core never sees them; the flag guard accepts them because FLAG_SPEC lists them as values (repeats are never refused)"
  - "An explicit question keeps its title as typed: KIND_PREFIX.question is the automatic Stop question's prefix (83-20), so only vote and review are prefixed"
  - "explicit-done is written for a resolve that exits 0, and for an update to withdrawn or expired that exits 0 when core's item is a wait; the explicit op only after core's wait exits 0 with an item id"
  - "ledger name keeps the existing name file's cwd, host, pid, socket and surfaces, drops suggestions and title, and sets source set, provisional false; with no file it builds one from where the command runs"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 75min
completed: 2026-12-28
---

# Objective 83 TRD 21: Explicit waits with artifacts, and ledger name Summary

**`aof-tools ledger wait --on me --kind vote --title … --artifact <https link> --artifact mockups/save-to.html` records a wait on the session's own person with a `vote:` title, links the URL and notes the file with this host, and the session's journal tracks the wait until a resolve, withdraw or expire. A bad artifact, an unknown kind or an unknown "me" is refused before core runs, and a failed link is a warning with the exact retry. `aof-tools ledger name [<new name>]` shows or sets the session's ledger name in its name file, with no core call.**

## Performance

- Duration: about 75 min (2026-12-28T22:00Z to 23:15Z). About 25 min was the work; the rest was the full suite waiting for the heavy slot, running on a loaded machine, and the reruns.
- Tasks: 2 of 2.
- Files: 1 created, 6 modified.

## Progress
- [x] Task 1: Explicit waits with artifacts and their journal ops (rows 1-7) — 43db0560
- [x] Task 2: ledger name (rows 8-10) — 4a2a33c0

## Accomplishments

### `ledger wait` checks, all before anything runs (exit 1, nothing spawned)

- **`--kind`**: `question` (the default; the title is unchanged), `vote` (title `vote: T`) or `review` (title `review: T`). A title that already starts with the prefix is not doubled. Any other kind fails with `--kind <v>: use question, vote or review`.
- **`--on me`** (and `--on=me`) becomes `humanHandle()` (83-19): AOFORGE_HUMAN, else the learned handle in `human.json`. With neither, it fails with `who is "me"? set AOFORGE_HUMAN to your handle in the ledger's humans, or name the person: --on <handle>`. Any other value goes to core as typed: core decides who may be waited on.
- **`--artifact`** sorts each value:
  - an `https:` URL that parses with a host is a link;
  - any other scheme is refused;
  - a path (relative to the cwd) that is an existing regular file with an html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt extension is a file (absolute in the note);
  - anything else fails with `--artifact <v>: not an https URL or an existing html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt file`.
  - More than 10 fails with `at most 10 --artifact values (got N)`.

### After core's `wait` exits 0

- **Linking:** `linkArtifacts` (83-20) runs one `update <lg> [--link u]... [--note "artifacts on <host>: <abs>, ..."]`, as the same session (the CLI's identity flags go through).
- **Output:** the 83-07 wait line, then `linked <url>` per link and `noted <n> local file(s) on <host>`.
- **A failed link** is exit 0, and stderr gets `<lg> was recorded; its artifacts were not linked (<reason>): aof-tools ledger update <lg> --link <u> --note "<note>"`.
- **The journal** gets `{op: "explicit", lg, title (as core got it), kind, options?}` for this session. With `--json`, core's JSON is printed as before, and the link warning still goes to stderr.

### After a resolve, or an update to withdrawn or expired

When a resolve, or an update of a wait to withdrawn or expired, exits 0, the session's journal gets `{op: "explicit-done", lg}`. 83-20's fold then drops the explicit record. A refusal or failure writes nothing, and so does an update of an item that is not a wait.

### `ledger name`

- **With no argument**, it prints `<name> (<source>)`. The source is one of:
  - `set`, `title`, `derived, provisional` or `dir, provisional`, from the name file;
  - `AOFORGE_SESSION_NAME`, when that env var wins;
  - `fallback`, when there is no file (the two hex characters).
- **`--json`** prints `{ok, session_id, name, source, provisional}`.
- **With one argument**, it slugs the name to 40 characters and writes `{...the existing file, name, source: "set", provisional: false, set_at}` with suggestions and title removed, or a fresh nameRecord when there is no file. It prints `this session is <name> in the work ledger from its next call; its title follows at your next message`. When AOFORGE_SESSION_NAME is set, a note on stderr says it still wins.
- **Refusals (exit 1):**
  - no session id: `error: no session identity: run through the work-ledger skill or set AOFORGE_SESSION_ID`;
  - no letter or digit: `a session name needs a letter or a digit: "<v>"`;
  - two arguments: a usage line.
- **Registrations:**
  - help lists `ledger name [<new name>]`, and its wait line now has `[--kind question|vote|review] [--artifact URL|PATH]...` and the `--on me` note;
  - the usage line adds `name`;
  - FLAG_SPEC: `wait.values` gains `--artifact` and `--kind`, plus `name: {values: ['--session-id'], bools: ['--json']}`;
  - PROBES: `'ledger name'`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: explicit waits | `heavy --light env TMPDIR=$SP/83-21/tmp HOME=$SP/83-21/home node --test work-ledger-cli.explicit.test.cjs work-ledger-cli.waits.test.cjs work-ledger-attention.test.cjs work-ledger-attention-worker.test.cjs flag-guard-cli.test.cjs flag-spec.repo.test.cjs` | 0 | PASS |
| 1: no regressions | same env, `node --test work-ledger-cli.test.cjs work-ledger-install.test.cjs` | 0 | PASS |
| 2: name | same env, `node --test work-ledger-cli.explicit.test.cjs` (12 tests), then `work-ledger-cli.test.cjs help.test.cjs flag-guard-cli.test.cjs flag-spec.repo.test.cjs dispatch-completeness.test.cjs work-ledger-cli.waits.test.cjs work-ledger-client.test.cjs work-ledger-client.names.test.cjs` | 0 | PASS |
| Verification | `rg -n "'--artifact'" work-ledger-cli.cjs` → lines 202-203, `clientValues` and `clientRepeat` only, never a forwardValues list | 0 | PASS |

$SP is `/private/tmp/aof-83-19-WRUtUo`; test paths are under `plugins/aoforge/aoforge/bin/lib/`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | b25e2f52 | test (rows 1-7) |
| 1 GREEN | 43db0560 | feat (explicit waits) |
| 2 RED | 8f9dd009 | test (rows 8-10) |
| 2 GREEN | 4a2a33c0 | feat (ledger name) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | the Task verify sets above, through `heavy --light` | 0 | PASS |
| test (full suite, on 4a2a33c0) | `heavy env TMPDIR=$SP/83-21/tmp HOME=$SP/83-21/home npm --prefix <worktree> test` | 1 | FAIL (19 of 15292; none from this TRD's code) |
| test (rerun of the load failures) | `heavy --light ... node --test hooks/work-ledger-hook.names.test.js hooks/work-ledger-hook.lifecycle.test.js hooks/work-ledger-hook.test.js`, then `hooks/merge-preflight.test.js hooks/pre-bash-equivalence.test.js` (88 tests) | 0 | PASS |

15292 tests: 15183 passed, 19 failed, 90 skipped. The run took 1429 s (83-20's took 345 s): it waited over 10 minutes for the one heavy slot behind another session's `go test`, then ran on a loaded machine where single tests took up to 915 s.

| Failing file | Failures | Cause |
|---|---|---|
| `aoforge-watch.test.cjs` | 3 | Known on the base (dispatch). |
| `handoff-e2e.test.cjs` | 6 | Known on the base (dispatch). |
| `roadmap-reconcile.test.cjs` E2E1 | 1 | ROADMAP drift for 83-21 only (the progress checkpoint); `trd finalize` ticks it. |
| `hooks/merge-preflight.test.js` 12, RF1, RF4; `hooks/pre-bash-equivalence.test.js` 5; `hooks/work-ledger-hook.test.js` 2, 9, 12; `hooks/work-ledger-hook.lifecycle.test.js` 12b; `hooks/work-ledger-hook.names.test.js` 8 | 9 | Machine load. Each is a wall-clock bound or a spawned hook killed by its spawn timeout (status null), and each ran 30 s to 915 s. None of these files loads a file this TRD changed (the CLI, help, FLAG_SPEC; the client changed by one export). All 5 files passed when rerun one after another in a light slot (exit 0). |

## TDD Evidence

| Row | RED (before the code) | GREEN |
|---|---|---|
| 1-7 | the flag guard: `unknown flag --artifact for ledger wait` (rows 1, 3, 4, 5); `--on me` forwarded as `me` (row 2); `--kind` refused (1a); no journal ops (6, 7) | 0 after one fix (see Deviations) |
| 8-10 | `Unknown ledger verb: name` (8, 8a, 9); help has no `ledger name` line (10) | 0 |

Wrong-person and wrong-session isolation:
- Row 7: B7 resolving A1's LG-31 gets core's not-owner naming a1 (exit 3, one call with B7's id). B7 has no journal, and A1's journal is unchanged byte for byte.
- Row 9: A1's `name x` leaves B7's name file unchanged byte for byte, and B7 still shows its own name.
- Row 2: `--on me` is only this session's own person (env or learned); nobody known means nothing runs.

## Post-TRD Verification

- Auto-fix cycles used: 1 (the question prefix).
- Must-haves verified: 5/5.
  - Artifacts as links and a host note; vote and review prefixes: rows 1, 1a.
  - `--on me`: row 2.
  - Bad artifacts refused before core; a failed link is a warning and the wait stands: rows 3, 4.
  - Explicit waits tracked locally and dropped on resolve, withdraw or expire; another session changes nothing: rows 1, 5, 6, 7.
  - `ledger name` prints or sets the name, and the next call writes as it: rows 8, 8a, 9.
- Gate failures: see Validation Gate Results.

## Files Created/Modified

- `lib/work-ledger-cli.cjs`:
  - `parseLedgerArgs` takes each verb's `clientValues` and `clientRepeat`;
  - `prepareWait` handles kind, me and artifacts;
  - `afterExplicit` links artifacts and writes the journal ops;
  - `cmdName` is new;
  - the VERBS rows `wait` (client flags) and `name` (local);
  - the header comment is updated.
- `lib/work-ledger-attention.cjs`: `linkArtifacts` takes `flags` (the CLI's identity flags) and exports `ARTIFACT_EXT`.
- `lib/work-ledger-client.cjs`: exports `NO_IDENTITY`.
- `lib/help.cjs`, `lib/flag-spec.cjs`, `lib/__fixtures__/flag-guard-fixtures.cjs`: the registrations above.
- `lib/work-ledger-cli.explicit.test.cjs` (new): rows 1-10, plus 1a and 8a.

## Decisions Made

See key-decisions. Also:
- **`requirements-completed` is empty.** WLC-12 needs 83-22 and 83-23; WLC-11 needs 83-22 (the title); WLC-02's verb table is extended here. None of the three IDs is in REQUIREMENTS.md.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] `--kind question` prefixed the title with `question:`**
- **Found during:** Task 1 GREEN (rows 1 and 2).
- **Issue:** KIND_PREFIX (83-20) has `question: "question:"` for the Stop-hook questions, and withKind used it for every kind. The TRD says an explicit question's title is unchanged.
- **Fix:** Only vote and review are prefixed.
- **Files modified:** `work-ledger-cli.cjs`
- **Commit:** 43db0560

### Differences from the TRD text

- **Three files outside the TRD's list:**
  - `work-ledger-client.cjs`: one export, `NO_IDENTITY`, so `name` prints the client's own message;
  - `work-ledger-attention.cjs`: `linkArtifacts` takes `flags`, so a `--session-id` given to the CLI also names the link update; it also exports `ARTIFACT_EXT`, so the CLI checks the same extensions findArtifacts does.
- **Repeat handling:** the error_recovery note did not apply. The flag guard never refuses a repeated flag, so `--artifact` is a plain FLAG_SPEC value (like `--option`).
- **Rows added:**
  - 1a: the already-prefixed title;
  - 3: `http://` and a directory;
  - 6: a non-wait update, and the record gone from readState;
  - 8: the env name and the two-argument usage;
  - 8a: no name file, and `--json`.
- **`name`'s source text** is `derived, provisional` for a provisional file (row 8), `AOFORGE_SESSION_NAME` when the env wins, and `fallback` with no file.
- **The explicit op's title** is the one core got (with any prefix), and its `kind` is always written (`question` by default).
- **Commit CLI:** `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> commit`, per the dispatch. The preflight is UNPROVEN, as for 83-19.

## Issues Encountered

- To keep Task 1's commit free of the `name` verb, the Task 2 code was staged in the scratchpad and applied after rows 8-10 ran red.

## User Setup Required

None. `--on me` needs AOFORGE_HUMAN, or a handle learned from an earlier call of this session (83-19).

## Next Objective Readiness

- **83-22:**
  - UserPromptSubmit reminds the session of its explicit waits: `readState(id).records` with kind `explicit` gives `lg`, `title` and `explicit_kind`;
  - the chosen name reaches `hookSpecificOutput.sessionTitle` when the name file's source is `set` (or `title`).
- **83-23 / 83-26:** a wait's kind on any machine comes from its title prefix (`vote:`, `review:`, plus 83-20's automatic ones).
- **For Mark:** nothing blocks.

## Self-Check: PASSED

- Created file exists: work-ledger-cli.explicit.test.cjs (FOUND).
- Commits exist on feat/ledger-client-83: b25e2f52, 43db0560, 8f9dd009, 4a2a33c0 (FOUND).
