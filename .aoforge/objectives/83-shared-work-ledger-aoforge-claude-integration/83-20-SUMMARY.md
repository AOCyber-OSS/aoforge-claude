---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "20"
subsystem: work-ledger
tags: [node, work-ledger, waits, attention]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-19 name file, humanHandle, gitFacts and payload fixtures; 83-07 wait fixtures; 83-02 client run"
provides:
  - "work-ledger-attention.cjs: classify (every attention event), dialogKey, permissionTitle, extractQuestion, findArtifacts, filesNote, the per-session O_APPEND ops journal (appendOps), fold, plan, readState"
  - "the worker: graceMs (AOFORGE_WAIT_GRACE_S, work_ledger.wait_grace_seconds, 300 s), recordWait, linkArtifacts, runWorker with a per-session mkdir lock, startWorker (detached, never waited on)"
  - "__fixtures__/work-ledger-attention-fixtures.cjs: op builders, journalWith, stateWith, fakeClock, fakeSleep, listMine, okWaitFor"
affects: [83-21, 83-22, 83-23, 83-26, 83-28]
tech-stack:
  added: []
  patterns:
    - "hooks append ops to a per-session journal in one O_APPEND write; one detached worker per session folds it and is the only part that calls the ledger"
    - "records keyed by <dialog key>@<opened at>, the key a hash every hook computes from the payload alone"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-attention-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-fixtures.test.cjs
  modified: []
key-decisions:
  - "The worker writes `written` and `closed` ops to the journal itself, so state.json can always be rebuilt from the journal alone and a re-fold never writes a wait twice"
  - "A journal line is capped at 8 KB (questions dropped first, then files, links, options, then the title shortened) rather than 2 KB: an ask's questions (at most 4 KB) must reach 83-28's dialog answer"
  - "PostToolUse and PostToolUseFailure of any tool other than AskUserQuestion resolve an open permission record: the tool ran or failed, so the dialog was answered"
  - "A close the ledger refuses (another session's wait, a transition core will not make) drops the record into state.dropped {lg, reason, owner} once, never retried; offline and time-outs are retried 3 times, 30 s apart"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 20min
completed: 2026-12-28
---

# Objective 83 TRD 20: Waits on you, the core Summary

**A pure classifier turns each hook payload where the session stops for its person (AskUserQuestion, a permission dialog, an MCP elicitation, a turn ending on a question) into ops in a per-session journal; one detached worker per session, under a lock, turns a record still open after 5 minutes into core's `wait --on <the session's own person>` as that session, links its https artifacts and notes its local files, and resolves or withdraws it when the person answers; an answer inside the grace costs zero ledger calls.**

## Performance

- Duration: about 20 min (2026-12-28T21:39Z to 21:59Z, the full suite included).
- Tasks: 3 of 3.
- Files: 5 created.

## Progress
- [x] Task 1: Attention fixtures (A1) — 59d11619
- [x] Task 2: classify, journal, fold, plan, artifacts (rows 1-8) — 927d84da
- [x] Task 3: recordWait, the worker and its lock (rows 9-17) — 9db62ac1

## Accomplishments

- **classify(payload)**, pure, never throws, `[]` for anything else:

  | Hook event | Ops |
  |---|---|
  | PreToolUse(AskUserQuestion) | open ask, key dialogKey, title `asks: <first question>[ (+N more)]`; options when one question, no multiSelect, 2-10 distinct labels; the questions when their JSON is at most 4 KB; tool_use_id; links and files found in the questions and option descriptions |
  | PostToolUse(AskUserQuestion) | resolve that key, `answered in the session`, answer = the chosen option when it is one (from tool_response.answers, else tool_input.answers) |
  | PostToolUseFailure(AskUserQuestion) | resolve that key, `dismissed in the session` |
  | PermissionRequest(AskUserQuestion) | nothing (PreToolUse opened it) |
  | PermissionRequest(other tool) | open permission, key dialogKey, title permissionTitle |
  | PostToolUse / PostToolUseFailure (other tool) | resolve permission, answered (a deviation, see below) |
  | PermissionDenied | resolve permission, dismissed |
  | Notification permission_prompt | open permission, key `permission:notified` (dropped when a precise permission record is open; replaced by one) |
  | Notification elicitation_dialog | open elicitation, key `elicitation`, title `mcp: <message>` |
  | Notification idle_prompt, auth_* | nothing |
  | Stop (not stop_hook_active) | resolve permission (the turn ended); open question (key `question`) when the final paragraph asks something, with its artifacts |
  | UserPromptSubmit | resolve auto, answered |
  | Interrupt | resolve auto, dismissed |
  | SessionEnd | withdraw auto, `the session ended` |

- **dialogKey(payload)**: `ask:<12 hex>` of sha256 of the questions' canonical JSON (sorted keys), `permission:<12 hex>` of `<tool name>\n<canonical tool_input>`. PreToolUse, PermissionRequest and PostToolUse of one dialog give the same key (row 2a).
- **permissionTitle(tool, input)**: `permission: Bash <first three words>[…]` (a word of 24+ characters of `[A-Za-z0-9_+/=.-]`, or matching token|secret|passw|key=, is `<redacted>`; each word at most 32), Edit/Write/MultiEdit → the file's name, NotebookEdit → the notebook's name, WebFetch → the URL's host, anything else → the tool's name. Every title is one line, at most 140 characters.
- **extractQuestion(text)**: fenced code dropped; the final paragraph's last sentence ending in `?` that is not an offer ("want me to", "would you like me to", "shall I also", "should I also", "happy to"), else its last sentence when it asks for a decision (approve, sign-off, your call, which one/option, should I, do you want, vote).
- **findArtifacts(text)** → `{links, files}`: https URLs (parsed, with a host, trailing `.,;:!?)` dropped, deduped, at most 5); absolute paths of existing regular files with an html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt extension (at most 5). **filesNote(files)** → `artifacts on <host>: <p1>, <p2>` (at most 400).
- **The worker**: see "For 83-21 to 83-28" for its contract.

## For 83-21 to 83-28

**Paths** (`attentionPaths(sessionId, {env, home})`): `<stateDir>/attention/<id>.ops.jsonl` (the journal), `<id>.state.json` (the fold), `<id>.lock/owner.json` (the lock). stateDir is the client's rule (AOFORGE_WORK_LEDGER_DIR, else `<HOME>/.claude/aoforge/state/work-ledger`; `stateDirOf` equals `client.stateDir`, row 9b). Files 0600, dirs 0700. The id outside `[A-Za-z0-9._-]` becomes `_`.

**Journal ops** (one JSON object per line; `appendOps(sessionId, ops, {env, home, now})` stamps `at`, ISO with ms, when an op has none, writes all of them in one O_APPEND write, and returns `{ok, written}` or `{ok: false, error}`; never throws):

```
{op: "open", kind: "ask"|"permission"|"question"|"elicitation", key, title, options?, links?, files?, questions?, tool_use_id?, cwd, at}
{op: "resolve", match: "auto"|"permission"|<key>, reason, answer?, at}
{op: "withdraw", match: "auto", reason, at}
{op: "explicit", lg, title, options?, kind?, cwd?, at}        // 83-21 writes it after core's wait exits 0
{op: "explicit-done", lg, at}                                 // 83-21: after resolve / update withdrawn|expired
{op: "written", id, lg, at}                                   // the worker, after core's wait
{op: "closed", id, lg, outcome: "closed"|"dropped", at}       // the worker, after its update (or a refusal)
```

**State** (`readState(sessionId, {env, home})` folds the new journal bytes over state.json without writing; `fold(state, ops)` is pure):

```
{v: 1, session_id, offset, bad_lines, updated_at?,
 records: [{id: "<key>@<opened at>", key, kind, title, options?, links?, files?, questions?, tool_use_id?, cwd,
            opened_at, status: "open"|"written"|"failed"|"no-person", attempts, lg?, written_at?,
            close?: {state: "resolved"|"withdrawn", reason, answer?, at}, retry_at?, error?, link_retry?}],
 dropped: [{lg, reason, owner, at}]}                          // the last 20
```

An explicit record: `{id: "explicit:<lg>", key: "explicit:<lg>", kind: "explicit", title, lg, options?, explicit_kind?, status: "written"}`; a resolve or withdraw of `auto` never touches it, and the worker never acts on it.

- A newer open of the same key replaces the older (dropped when never written, closed `replaced by a newer one` when written). A resolve or withdraw of a record never written drops it: nothing reaches the ledger.
- A journal shorter than the saved offset was replaced: it is folded again from 0. A line that does not parse counts in `bad_lines`.
- `plan(state, now, grace)` → `{actions: [{type: "wait", id} | {type: "close", id, lg, state, reason, answer?}], nextWakeAt}`; grace in ms or a function of the record.

**KIND_PREFIX**: `{ask: "asks:", permission: "permission:", question: "question:", elicitation: "mcp:", vote: "vote:", review: "review:"}`. The digest (83-23) reads a wait's kind from its title on any machine. An explicit question has no prefix.

**Worker contract**:
- `runWorker({sessionId, env, home, now, sleep, once})` → `{ran: true}`, `{ran: false, locked: true}` or `{ran: false, reason}`.
- It takes the lock (mkdir). A lock whose pid is dead, or whose owner stamp is more than 15 minutes old, is taken over; a sleeping worker refreshes its stamp every minute.
- Each pass folds, writes what is due, closes what was answered, and saves the state. It sleeps until the next record comes due, looking at the journal every 2 s, and returns once nothing is left to do.
- Its calls use `flags: {sessionId}` with `home`, so the session's name file names them.
- `recordWait({on, title, options, links, files, cwd, sessionId, env, home, cache})`:
  - `list --mine` (8 s, once per run): exactly one non-wait item → `--for <it>`;
  - else `--repo` from the cwd's origin (83-19 gitFacts), else AOFORGE_LEDGER_REPO, else `AOCyberAI/aoforge-ledger`;
  - argv `--on <on> --title <title> [--for X|--repo R] [--option o]...` (15 s);
  - then linkArtifacts.
  - Returns `{code: 0, lg, linked?, noted?, note?, link_error?, link_retry?}` or `{code, transient, reason, message, owner}`. Never `--scope`.
- `linkArtifacts({lg, links, files, sessionId, env, home})`:
  - one `update <lg> [--link u]... [--note "<filesNote>"]`;
  - `{}` when there is nothing to link;
  - `{linked, noted, note}` when core took them;
  - `{link_error, link_retry: "aof-tools ledger update <lg> --link <u> --note \"<note>\""}` when not. The wait stands.
- The person is `humanHandle()` (83-19). With none, the record is `no-person` with an error naming AOFORGE_HUMAN, and nothing is written.
- `startWorker(sessionId, {env, home})` → `{started: true, pid}` (spawn `node work-ledger-attention.cjs --worker <id>`, detached, stdio ignored, unref'd), `{started: false, reason: "running"}` under a live lock, or `{started: false, error}`; never throws. `_setSpawn(fn)` is the test seam.
- `graceMs({env, cwd})`: AOFORGE_WAIT_GRACE_S (integer ≥ 0) s, else the nearest `.aoforge/config.json`'s `work_ledger.wait_grace_seconds`, else 300 s.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: fixtures | `heavy --light env TMPDIR=$SP/83-20/tmp HOME=$SP/83-20/home node --test work-ledger-attention-fixtures.test.cjs` | 0 | PASS |
| 2: pure | same env, `node --test work-ledger-attention.test.cjs` (10 tests) | 0 | PASS |
| 3: worker | same env, `node --test work-ledger-attention-worker.test.cjs work-ledger-attention.test.cjs work-ledger-client.test.cjs work-ledger-attention-fixtures.test.cjs` | 0 | PASS |
| Verification | `rg -n -e "'mark'" work-ledger-attention.cjs` | 1 (no match) | PASS |
| Verification | `rg -n -e "'--scope'" work-ledger-attention.cjs` | 1 (no match) | PASS |

$SP is `/private/tmp/aof-83-19-WRUtUo`; test paths are under `plugins/aoforge/aoforge/bin/lib/`.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 2aa8d411 | test (A1) |
| 1 GREEN | 59d11619 | feat (fixtures) |
| 2 RED | da1d0f26 | test (rows 1-8, 7b) |
| 2 GREEN | 927d84da | feat (the pure part) |
| 3 RED | 1119c7dd | test (rows 9-17) |
| 3 GREEN | 9db62ac1 | feat (the worker) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | the Task verify sets above, through `heavy --light` | 0 | PASS |
| test (full suite, on 9db62ac1) | `heavy env TMPDIR=$SP/83-20/tmp HOME=$SP/83-20/home npm --prefix <worktree> test` | 1 | FAIL (10 of 15280; none from this TRD's code) |

15280 tests: 15180 passed, 10 failed, 90 skipped (345 s). fish is not installed, so watcher-shell.test.cjs was not excluded.

| Failing file | Failures | Cause |
|---|---|---|
| `aoforge-watch.test.cjs` | 4 | Known on the base (dispatch). |
| `handoff-e2e.test.cjs` | 5 | Known on the base (dispatch). |
| `roadmap-reconcile.test.cjs` E2E1 | 1 | ROADMAP drift for 83-20 only: this run's progress checkpoint SUMMARY exists while its ROADMAP line is unticked. `trd finalize` ticks it. |

With HOME and TMPDIR under `/private/tmp`, the three environmental failures of 83-19's run (project-state 23 and 29, classify-session S3) passed.

## TDD Evidence

| Row | RED (before the code) | GREEN |
|---|---|---|
| A1 | `Cannot find module './__fixtures__/work-ledger-attention-fixtures.cjs'` | 0 |
| 1-8, 7b | `Cannot find module './work-ledger-attention.cjs'` | 0 (7b first failed on its own data, see Deviations) |
| 9-17 | `TypeError: attn.runWorker is not a function` (all nine) | 0 |

Wrong-person and wrong-session isolation:
- Row 14: with no person known, nothing is written and the record is `no-person`. The wait is on the worker's own env's person (AOFORGE_HUMAN=justin gives `--on justin`), never a handle from anywhere else.
- Row 15: B7's worker writes only B7's wait, as B7, never naming A1's LG-31; A1's state and journal are unchanged byte for byte. A not-owner answer to a close is one call, no retry, and leaves `dropped: [LG-31, not-owner, b7]`.
- Row 7b: a journal under B7's id is invisible to A1's readState.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6.
  - Every attention event classified: rows 1-6.
  - Zero ledger calls inside the grace: rows 9, 13.
  - Keys from the payload alone, the same in every hook: row 2a.
  - wait as the session, links and notes, resolve with the reason and the option: rows 9-12.
  - Isolation: rows 14, 15, 7b.
  - One worker per session, a dead lock taken over, startWorker never waits: row 16.
- Gate failures: see Validation Gate Results.

## Files Created/Modified

- `lib/work-ledger-attention.cjs` (new): everything above. Node builtins only at load; the client and the name module load on first use by the worker.
- `lib/__fixtures__/work-ledger-attention-fixtures.cjs` (new):
  - `T0`, `at(s)`;
  - `openOp`, `resolveOp`, `withdrawOp`, `explicitOp`, `explicitDoneOp`, `opLine`;
  - `journalWith(sessionId, ops, {dir})`, `stateWith(records)`;
  - `fakeClock`, `fakeSleep` (with `.calls`);
  - `listMine(items)`, `okWaitFor(id, o)`.
- Tests: `work-ledger-attention-fixtures.test.cjs` (A1), `work-ledger-attention.test.cjs` (rows 1-8, 2a, 7b), `work-ledger-attention-worker.test.cjs` (rows 9-17, with 9b in row 9).

## Decisions Made

See key-decisions. Also:
- **Record ids** are `<key>@<opened at>`, so a second dialog with the same questions is a new record, and folding the same op twice changes nothing.
- **`requirements-completed` is empty**: WLC-12 needs 83-21 to 83-23 (and the ID is not in REQUIREMENTS.md).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Row 7b's over-cap line fit the cap**
- **Found during:** Task 2 GREEN.
- **Issue:** The test's "line over the cap" op carried 2 x 3900 characters of questions, which fits the 8 KB line, so the row checked nothing.
- **Fix:** 2 x 4200 characters. The code was unchanged.
- **Files modified:** `work-ledger-attention.test.cjs`
- **Commit:** 927d84da

### Differences from the TRD text

- **The line cap is 8 KB, not 2 KB** (key-decisions): 2 KB cannot hold the 4 KB of questions 83-28 needs.
- **PostToolUse / PostToolUseFailure of another tool resolve permission** (key-decisions): the TRD's table did not say what closes a permission record when the person allowed it.
- **Journal ops added**: `written` and `closed` (key-decisions).
- **Exports added** beyond the TRD's list: `linkArtifacts` (83-21 reuses it, as its error_recovery expected), `filesNote`, `attentionPaths`, `stateDirOf`, `_setSpawn`. `openExplicit` (in the artifacts line) is not built: 83-21 appends the `explicit` op with appendOps after core's wait, so the record cannot exist before core said yes.
- **Row 9b added** (in row 9's file): `stateDirOf` equals `client.stateDir` for four envs, since the module keeps its own copy of the rule to avoid loading the client in hooks.
- **Commit CLI**: `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> commit`, per the dispatch. Preflight UNPROVEN, as for 83-19 (no REPO_ROOT or WAVE_BASE in the dispatch).

## Issues Encountered

None in the code. The heavy limiter's light slot was busy with another session's job on every run (10-20 s waits).

## User Setup Required

None. Nothing calls this yet: 83-22 wires the hooks. With no person known (no AOFORGE_HUMAN and nothing learned), the worker writes nothing.

## Next Objective Readiness

- **83-21**:
  - append `{op: "explicit", lg, title, options, kind}` after core's wait, and `{op: "explicit-done", lg}` after a resolve, withdraw or expire;
  - reuse linkArtifacts (it takes `{lg, links, files, sessionId, env, home}`);
  - KIND_PREFIX has vote and review.
- **83-22**: `classify(payload)` then `appendOps(sessionId, ops)` then `startWorker(sessionId)` in each hook, all three cheap and never throwing.
- **83-23 / 83-26**: kinds from KIND_PREFIX; local explicit records from `readState(id).records` with kind `explicit`.
- **83-28**: dialogKey of the PermissionRequest payload finds the open permission record; an ask record keeps its questions and tool_use_id.

## Self-Check: PASSED

- Created files exist: work-ledger-attention.cjs, work-ledger-attention.test.cjs, work-ledger-attention-worker.test.cjs, __fixtures__/work-ledger-attention-fixtures.cjs, work-ledger-attention-fixtures.test.cjs (FOUND).
- Commits exist on feat/ledger-client-83: 2aa8d411, 59d11619, da1d0f26, 927d84da, 1119c7dd, 9db62ac1 (FOUND).
