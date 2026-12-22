---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "01"
subsystem: work-ledger
tags: [node, test-fixtures, work-ledger]
requires: []
provides: ["fake aoforge-ledger executable (installFakeLedger) and hand-built builders for core contract 1.1 responses, records and Claude Code hook payloads, with CONTRACT_ASSUMPTIONS"]
affects: [83-02, 83-03, 83-04, 83-05, 83-06, 83-07, 83-08, 83-09, 83-11, 83-12]
tech-stack:
  added: []
  patterns: ["fake CLI serialized with Function#toString (as gh-shim.cjs)", "builders checked against CONTRACT_ASSUMPTIONS in one test"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
  modified: []
key-decisions:
  - "Fixtures follow the real core CLI (contract 1.1, installed 0.1.0+aab8199da30c), not the 2026-12-10 guesses: flat {ok, ...} JSON, exit 2 usage, refusals with session and core's stderr line"
  - "The sandbox env drops every AOFORGE_LEDGER_* and identity variable, GH_TOKEN, GITHUB_TOKEN and CLAUDE_CODE_SESSION_ID, and keeps any other aoforge-ledger off PATH, because the real binary is on PATH (~/.local/bin) on a dev machine"
  - "WLC-01 is not marked complete: this TRD only builds its fixtures; 83-02 builds the seam (WLC-01 is also not yet in REQUIREMENTS.md)"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 44min
completed: 2026-12-22
tokens_input: 32121644
tokens_output: 153612
tokens_cache_read: 31519139
tokens_cache_write: 602227
token_model: "claude-opus-5-5"
tokens_source: "live"
---

# Objective 83 TRD 01: Fake aoforge-ledger and fixture builders Summary

**A self-contained fake `aoforge-ledger` that replays canned answers per verb and logs identity-only calls, plus clock-free builders for every core contract 1.1 response, refusal reason and hook payload, checked against the real core CLI source and binary.**

## Performance

- Started: 2026-12-22T18:24:41Z
- Completed: 2026-12-22T19:08:52Z (44 min, about 10 of them waiting for the shared test slots)
- Tasks: 2 of 2
- Files: 2 created, 0 modified

## Progress
- [x] Task 1: Fake binary installer (rows 1-10) — 82850600 (test), e741ebb2 (feat)
- [x] Task 2: Response, item and payload builders; realBinaryEnv; CONTRACT_ASSUMPTIONS (rows 11-18) — e8173245 (test), 01e11eb7 (feat)

## Accomplishments

- `installFakeLedger({dir, scenario})` writes `bin/aoforge-ledger`: queue replay per verb (last entry repeats, a bare
  response is a one-entry queue), `hook <sub>` keying, core's global flags skipped, `delay_ms`, the real version answer
  by default (JSON with `--json`, core's text line without), loud failure on an unmatched verb, an empty queue or an
  unreadable scenario. It holds no ownership state and loads only `fs` and `path`.
- Every call is logged as `{argv, env}` with only `AOFORGE_HARNESS`, `AOFORGE_SESSION_ID`, `AOFORGE_SESSION_NAME` and
  `AOFORGE_HUMAN` (null when unset); tokens never reach the log.
- `env()` / `envWithoutBinary()`: HOME and TMPDIR under the root, the caller's ledger, identity and token variables
  dropped, and no `aoforge-ledger` reachable except the fake (or none at all).
- Builders: `session`, `item`, `claimView`, `batch`, `showEvent`, `prLink`, `fixedTime`, `waitItem` and `approval`
  (unconfirmed); `okItem`, `okClaim`, `okRelease`, `okUpdate`, `okList`, `okShow`, `okBoard`; `refusal` for all 13
  contract 1.1 reasons (plus the 3 reserved ones as generic); `offline`, `failure`, `usage`; `versionOk`,
  `versionTooNew`, `versionTooOld`; `slow`, `garbled`; `realBinaryEnv`; the four hook payload builders;
  `CONTRACT_ASSUMPTIONS` (29 entries, each with source and status), kept equal to the builders by test row 18.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fake binary installer (rows 1-10) | `heavy --light env TMPDIR=$SP/83-01/tmp HOME=$SP/83-01/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs` (10 tests) | 0 | PASS |
| 2: Builders, realBinaryEnv, CONTRACT_ASSUMPTIONS (rows 11-18) | same command, whole file (21 tests) | 0 | PASS |
| TRD verification | `grep -nE "Date\.now\|Math\.random\|randomUUID" plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs` | 1 (no match) | PASS |
| Doc-refs rule | `grep -rn "aoforge:ledger"` over both new files | 1 (no match) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 82850600 | test(83-01): fake aoforge-ledger installer |
| 1 GREEN | e741ebb2 | feat(83-01): fake aoforge-ledger installer |
| 2 RED | e8173245 | test(83-01): response, item and payload builders |
| 2 GREEN | 01e11eb7 | feat(83-01): response, item and payload builders |

No refactor commits: the tidying (moving the node-bin setup, the usage header) was done before each GREEN commit.

## TDD Evidence

One row at a time; each RED is the single-row run (`node --test --test-name-pattern "^<row>\. "`, or the whole
file for rows 1-10) before that row's code, each GREEN the same run after it.

| Row | RED exit | Why it failed | GREEN exit |
|---|---|---|---|
| 1 version default | 1 | module missing (MODULE_NOT_FOUND) | 0 |
| 2 queue replay | 1 | `no response for: claim LG-212 --json` | 0 |
| 3 setScenario | 1 | `setScenario is not a function` | 0 |
| 4 loud failures | 1 | unreadable scenario crashed with a stack trace instead of the named line | 0 |
| 5 hook keying, global flags | 1 | `--json claim ...` keyed as `--json`: empty stdout | 0 |
| 6 calls log | 1 | `readCalls is not a function` | 0 |
| 7 slow / timeout | 1 | `slow is not a function` | 0 |
| 8 garbled | 1 | `garbled is not a function` | 0 |
| 9 sandbox env | 1 | `envWithoutBinary is not a function` | 0 |
| 10 no network module | passed on first run | guard over row 1's script: no code needed | 0 |
| 11 item | 1 | `FIXED_NOW` undefined | 0 |
| 12 session | 1 | no session id for `7e` | 0 |
| 12b claimView, batch, showEvent, waitItem, approval | 1 | `build is not a function` | 0 |
| 12c ok responses | 1 | `okItem is not a function` | 0 |
| 13 refusal | 1 | `refusal is not a function` | 0 |
| 13b replay of builder output | passed on first run | integration guard over rows 2 and 13 | 0 |
| 14 offline, failure, usage | 1 | `offline is not a function` | 0 |
| 15 version builders | 1 | `versionOk is not a function` | 0 |
| 16 realBinaryEnv | 1 | `realBinaryEnv is not a function` | 0 |
| 17 hook payloads | 1 | `postBashPayload is not a function` | 0 |
| 18 CONTRACT_ASSUMPTIONS | 1 | not a frozen array (undefined) | 0 |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (task, scoped) | `node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs` | 0 | PASS |
| test (full suite) | `heavy env TMPDIR=$SP/83-01/tmp HOME=$SP/83-01/home npm --prefix <worktree> test` | 1 | FAIL (11 of 14969; none in the new file, all 21 of its tests pass) |

fish is not installed here, so `watcher-shell.test.cjs` was not excluded. Full suite: tests 14969, pass 14871, fail 11,
skipped 87, 309 s.

| Failing file | Failures | Cause |
|---|---|---|
| `plugins/aoforge/aoforge/bin/aoforge-watch.test.cjs` | 4 (daemon start: pid file not written within 3 s) | Predates this TRD: on base 9a5cf16b (worktree checked out detached, same command) the file fails 5 of the same daemon-start tests; on HEAD alone it fails 6. The failing subset varies run to run. |
| `plugins/aoforge/aoforge/bin/handoff-e2e.test.cjs` | 6 (done record / daemon pid file never appears) | Predates this TRD: on base 9a5cf16b all 6 fail the same way. |
| `plugins/aoforge/aoforge/bin/lib/roadmap-reconcile.test.cjs` E2E1 | 1 (ROADMAP drift: `83-01` has a SUMMARY but its ROADMAP line is unticked) | Caused by this run's mid-run state: the progress checkpoint SUMMARY exists before `trd finalize` updates the roadmap. Re-run after `trd finalize`; the result is in the executor's return. |

This TRD only adds two files that nothing else imports, plus this SUMMARY.

## Contract differences: TRD prescription vs the real core CLI

The TRD's shapes were 2026-12-10 guesses. Core now exists (AOCyberAI/aoforge `feat/workledger-obj1`, `workledger/`,
contract 1.1; installed binary `aoforge-ledger 0.1.0+aab8199da30c (contract 1.0 to 1.1)`). Checked read-only against
`contract/protocol.md`, `cmd/aoforge-ledger/{main,output,env,cmd_*}.go`, `service/{views,claim,update,errors,gate,
request,lane,decide}.go`, `contract/{types,contract}.go`, `transitions.json`, the refusal vectors, `scripts/install.sh`,
`scripts/ledger`, `docs/ledger/USING.md` and `aoforge-ledger version [--json]` (the only binary call made). The fixtures
follow core; every difference below feeds the later TRDs.

1. **Exit codes.** Core has five: 0 ok, 1 error, **2 usage**, 3 refused, 4 offline. The TRD and 83-CONTEXT decision 4
   name four. A write without `AOFORGE_SESSION_ID`, a bad flag, an invalid key or an unknown command is exit 2
   (`usage()` builder added). 83-02/83-03 must pass exit 2 through and render it.
2. **Success JSON is flat with `ok: true`.** Every success is the view's fields plus `"ok": true` in one object. The
   TRD's `{item}` / `{items}` / `{item, events}` / `{markdown}` had no `ok`.
3. **`claim` does not return an item.** Core: `{ok, key, claim: ClaimView, already_mine?, pinged?, overlaps?,
   warnings?}`. TRD: claim/update/release/new all `{item}`. Real: `new` `{ok, item}`; `release` `{ok, key, released,
   to}` (`to` a SessionRef or null); `update` `{ok, item, events, changes, unchanged}` (`events` are the kinds
   written; protocol.md §4 lists only `{ok, item, events}`, `service/update.go` adds `changes` and `unchanged`).
   Builders added: `okClaim`, `okRelease`, `okUpdate`, `claimView`.
4. **`list`, `show`, `board`.** `list` adds `resource_claims` (and `warnings?`); `show` is `{ok, item, events,
   dropped, info}` with events as ShowEvent `{seq, observed_at, author, event}` (`showEvent()` added); `board` is
   `{ok, markdown, published, issue}`.
5. **Item keys.** Core's ItemView is `{id, type, title, repo, state, owner, batch, links, lease_until, heartbeat_at,
   stale, v}` plus, only when set, `members_min_state` (batches), `lane`, `for`, `expected_end`, `overdue`, `run`,
   `mismatch`. The TRD's `approvals`, `waits` and `state_since` do not exist; `heartbeat_at` was missing.
   `lease_until` is the effective lease end: the task lease is 120 minutes (lane 30), so the default item's lease is
   FIXED_NOW-30m heartbeat + 120m = 18:30, not the TRD's next-day 17:00.
6. **Refusal shape.** Core: flat `{ok: false, reason, message, ...extras, session: {name, human, login?}}` on stdout
   (with `--json`) and always the stderr line `aoforge-ledger: refused (<reason>) [session <name|?>, human
   <human|?>[, login <login>]]: <message>`. TRD: nested `{refused: {reason, message, item?, owner?, from?, to?,
   contract?}}`. There is no `item` field: the subject is in the message (`LG-212 is held by b7`); `key` appears only
   for `invalid-reference`. `owner` is always present (null for nobody) on `already-owned`, `not-owner`, `not-stale`
   and `not-orchestrator`.
7. **Refusal reasons.** Contract 1.1 sends 13: `already-owned`, `not-owner`, `bad-transition` (`need`, and `requests`
   on a decide reject), `invalid-reference` (`key`), `not-stale` (`owner`, `lease_until`), `contract-too-new`,
   `human-token-in-session`, `operator-required`, `not-orchestrator` (`owner`), `gates-stale` (`head`, `gates_sha`),
   `gates-red` (`failed`), `barrier-not-alone` (`barriers`), `session-name-required`. The TRD list included
   `relay-refused`, which is reserved and never sent by 1.1 (as are `proposal-stale` and `prod-needs-approval`, which
   83-12 assumes); it lacked `invalid-reference`, `not-stale`, `session-name-required` and the 1.1 reasons. Core:
   "clients must treat a reason they do not know as a generic refusal".
8. **`human-token-in-session` carries `token_kind`, not `login`.** Core decides it from the token prefix alone, before
   any request, when `AOFORGE_HARNESS` is not `human`: only `ghs_` (the App's installation token) and `ghu_` (a
   developer's app sign-in) write; `gho_` (gh's OAuth), `ghp_`, `github_pat_` and anything else are refused with
   `token_kind` `oauth`, `classic-pat`, `fine-grained-pat` or `unknown`. It never looks the login up in `approvers`.
   The TRD gotcha ("raised when the token's login is an approver") and its row 13 (`{login: 'mark_aocyber'}`) are
   wrong; 83-02's rendering should name the token kind and say to use the bot token or `aoforge-ledger login`.
9. **`contract-too-new` extras** are `{manifest, min_writer, max}` (message `contract-too-new: the ledger is
   contract 1.2 (min_writer 1.2) but this writer supports at most 1.1; upgrade to write`), not `contract: {repo,
   writer_max}`.
10. **Offline** is `{ok: false, reason: "offline", spooled: false, error: "<text>"}` with stderr `aoforge-ledger:
    <text>`, not `{offline: {spooled, message}}`. Slice 1 has no spool, so `spooled` is always false today.
11. **Error** (exit 1, and exit 2) is `{ok: false, error: "<string>"}`, not `{error: {message}}`.
12. **Version.** `version --json` is exactly `{"binary":"0.1.0+aab8199da30c","contract":{"min":"1.0","max":"1.1"}}`
    with no `ok`. The TRD default was binary `0.1.0`, contract max `1.0`. The binary string carries SemVer build
    metadata (`+aab8199da30c`), so 83-02's parse must accept it. The text form is `aoforge-ledger <binary> (contract
    <min> to <max>)`.
13. **Global flags.** `aoforge-ledger [--json] [--ledger OWNER/NAME] [--session NAME] <command> [args]`: global flags
    come before the command; `--json` is also accepted after it; `--session` and `--ledger` are not, because each
    command's own flag set defines only `--json` and its flags (`claim LG-1 --session b7` is exit 2). The TRD keyed
    the fake on `argv[0]`; the fake now skips the global flags. 83-02 must put `--session` before the verb (or set
    `AOFORGE_SESSION_NAME`, which core reads directly).
14. **Identity env.** Core reads four identity variables: `AOFORGE_SESSION_ID`, `AOFORGE_SESSION_NAME`,
    `AOFORGE_HARNESS` (default `claude`; anything but claude, oc, term, aoforged, human is exit 2) and
    **`AOFORGE_HUMAN`** (`by.human`, and the refusal's `session.human`). The TRD named three; the fake logs four.
    Writes need a session id (else exit 2) and a name (else exit 3 `session-name-required`); reads need neither.
    Ledger settings: `AOFORGE_LEDGER_TOKEN`, `AOFORGE_LEDGER_APP_KEY`, `AOFORGE_LEDGER_APP_ID`,
    `AOFORGE_LEDGER_API_URL`, and `AOFORGE_LEDGER_REPO`, which **defaults to the production ledger
    `AOCyberAI/aoforge-ledger`**. Core reads `gh auth token` only when the harness is `human`.
15. **Commands that do not exist in contract 1.1.** Core registers help, version, init, new, claim, release, update,
    list, show, board, heartbeat, import, submit, withdraw, bump, pair, hold, queue, footprint, decide. There is no
    `hook`, `flush`, `wait`, `resolve`, `approve`, `preflight`, `orchestrate` or `doctor`; core answers each with exit
    2 `unknown command`. The fake still keys `hook merged|tagged` (UNCONFIRMED, core slice 4). `decide
    batch|eject|land|yield` are exit 2 in 1.1 (contract 1.2). `claim` takes `--operator`, `--takeover --reason` and
    `--touches/--map/--dir` only: no `--quote` and no `--operator-evidence`. `new --type` takes task, batch or
    test-run only (queue items come from `init`; there is no wait type).
16. **Binary location.** Core's `scripts/install.sh` installs to `~/.local/bin` by default. 83-CONTEXT's
    `~/.aoforge/bin/aoforge-ledger` fallback is not a core path (recorded UNCONFIRMED). Because `~/.local/bin` is on
    PATH on a dev machine, the sandbox `env()` filters any PATH entry holding another `aoforge-ledger`.
17. **Heartbeat.** `heartbeat` is `{ok, renewed, skipped, failed?, warnings?}`; `--every` prints JSON Lines; a
    partial failure is exit 4 (unreachable) or 1 with the view fields beside `error`. Core's `scripts/ledger` wrapper
    runs `--every` as its own loop with a fresh token per beat, because a token lasts an hour (relevant to 83-09 and
    83-11).
18. **Requests and decisions (83-11, 83-12).** `submit|withdraw|bump|pair|hold` return `{ok, lane, queue, request:
    {id, op, pr, by, head?, priority?, reason?, with?, until?}, orchestrator: {holder, operator, stale} | null,
    footprint?, overlaps?, warnings?}`; `decide` returns `{ok, lane, queue, decision, candidates, warnings?}`; `queue`
    returns `{ok, checked_at, lane_minutes, lanes, incomplete?, pr?, nothing_recorded?}` (protocol.md §4).
    `decide accept|reject|remove|reorder` already exists in 1.1; `orchestrate --propose/--confirm` does not.
19. **Wait items and approvals** (TRD builders `waitItem`, `approval`) have no core shape yet (slice 3, WL-09);
    built as asked and recorded UNCONFIRMED.

## CONTRACT_ASSUMPTIONS (reconcile with core protocol.md)

`confirmed` = checked against core contract 1.1 on 2026-12-22; `unconfirmed` = not in 1.1.

| Shape | Keys | Status |
|---|---|---|
| binary name | `aoforge-ledger` | confirmed (cmd/aoforge-ledger; install.sh → ~/.local/bin) |
| binary discovery fallback | `~/.aoforge/bin/aoforge-ledger` | unconfirmed |
| exit codes | 0 ok, 1 error, 2 usage, 3 refused, 4 offline | confirmed |
| global flags | `--json`, `--ledger`, `--session` | confirmed |
| version | binary, contract.min, contract.max | confirmed |
| SessionRef | name, session_id, harness, host, human | confirmed |
| item | id, type, title, repo, state, owner, batch, links, lease_until, heartbeat_at, stale, v | confirmed |
| claim view | key, owner, claimed_at, lease_until, heartbeat_at, stale | confirmed |
| show event | seq, observed_at, author, event | confirmed |
| new / claim / release / update / list / show / board | see difference 3-4 | confirmed |
| refusal | ok, reason, message, session (+ reason extras) | confirmed |
| refusal reasons | the 13 of difference 7 | confirmed |
| refusal human-token-in-session | token_kind | confirmed |
| refusal contract-too-new | manifest, min_writer, max | confirmed |
| reserved refusal reasons | relay-refused, proposal-stale, prod-needs-approval | unconfirmed |
| offline | ok, reason, spooled, error | confirmed |
| error | ok, error | confirmed |
| identity env | AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME, AOFORGE_HUMAN | confirmed |
| lane key | `lane:<owner>/<repo>@<base>` | confirmed |
| hook verbs | hook merged, hook tagged | unconfirmed |
| wait item | type wait, on, decision, options | unconfirmed |
| approval | approver, scope, channel, evidence, verified, recorded_by, at | unconfirmed |
| operator evidence flag | `--operator-evidence` | unconfirmed |

Each entry's `source` field in the module names the protocol.md section and Go file.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (queue/exit codes/delay: rows 2, 7, 13b; identity-only log: row 6; loud unmatched and no
  network: rows 4, 10; deterministic builders incl. owner refusals, human-token, offline, error, version too new/old:
  rows 11-15, plus the grep; sandbox and without-binary env: row 9; realBinaryEnv: row 16)
- Gate failures: full suite exit 1: 10 pre-existing daemon failures (aoforge-watch, handoff-e2e; they fail on base
  9a5cf16b too) and roadmap-reconcile E2E1 from the mid-run SUMMARY (see Validation Gate Results)

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs` (created): the fake, builders,
  `realBinaryEnv`, `CONTRACT_ASSUMPTIONS`.
- `plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs` (created): 21 tests (rows 1-18 plus 12b, 12c, 13b).

## Decisions Made

- Followed the real core CLI wherever the TRD disagreed (dispatch instruction); see "Contract differences".
- Kept every TRD export and added `fixedTime`, `claimView`, `showEvent`, `okClaim`, `okRelease`, `okUpdate`,
  `usage`, `REFUSAL_REASONS` and `RESERVED_REFUSAL_REASONS`, because core's real shapes need them.
- Did not mark WLC-01 complete (see key-decisions).

## Deviations from Plan

### Auto-fixed / adjusted

1. **[Rule 1 - Bug] Every TRD JSON shape that core contradicts** was built in core's shape instead (differences 1-15
   above). Commits e741ebb2, 01e11eb7.
2. **[Rule 2 - Critical] Sandbox env hardening.** `env()` also drops `AOFORGE_LEDGER_*` (token, App key, repo, API
   URL), `AOFORGE_HARNESS`, `AOFORGE_HUMAN`, `CLAUDE_CODE_SESSION_ID`, `GH_TOKEN` and `GITHUB_TOKEN` from the caller,
   and removes PATH entries holding another `aoforge-ledger`; both envs reach `node` through a private `node-bin/node`
   symlink instead of node's own directory, which may hold a real `aoforge-ledger`. Without this a test on this
   machine could reach the installed real binary, whose default ledger is production. Commit e741ebb2.
3. **Row 2 in Task 1 uses opaque wire responses** (`{code, json}`), not `okItem(item())` / `refusal(...)`, so Task 2's
   builder rows could still go RED; the TRD's builder scenario is row 13b. Rows 12b, 12c and 13b were added for the
   builders the TRD had no row for.
4. **Fake additions:** a bare response is a one-entry queue; an unreadable scenario fails loudly naming the file;
   `version` without `--json` prints core's text line; an unset identity variable is logged as null.
5. **`realBinaryEnv` requires `AOFORGE_LEDGER_E2E_OK=1`** exactly (any other value is no).
6. **`CONTRACT_ASSUMPTIONS` entries carry `status`** (`confirmed` | `unconfirmed`) beside `{shape, keys, source}`.
7. **Row 10 also refuses** `http2`, `dgram`, `child_process`, `fetch(` and dynamic `import(`.
8. **Preflight:** the dispatch named no `REPO_ROOT`, so `exec-context check` was not run (it would compare the
   worktree with itself). Repo is **UNPROVEN** by that check; recorded instead: toplevel
   `/Users/markemerson/Source/.df-worktrees/aoforge-claude/ledger-build`, common dir `devflow-claude/.git` (not
   touched), branch `feat/ledger-client-83`, HEAD = base 9a5cf16b (`merge-base --is-ancestor` exit 0), clean tree.
9. **Progress hash:** the Task 2 tick first recorded Task 1 as e8173245; corrected by hand in the draft to 82850600 /
   e741ebb2 before the Task 2 commit.

## Issues Encountered

- The shared light test slot was held by another session's 60-minute go test for part of the run; rows waited for it.
- Checking the base meant checking out 9a5cf16b detached in this worktree, then `feat/ledger-client-83` again (HEAD
  01e11eb7 afterwards; the tree was clean before and after). Nothing in `devflow-claude` or the core worktree was
  touched.

## User Setup Required

None.

## Next Objective Readiness

- 83-02 can build the seam against this fake. Before it does, correct 83-02's TRD for differences 1-14 (flat JSON,
  exit 2, `claim` without an item, refusal and offline shapes, `token_kind`, `--session` placement, `AOFORGE_HUMAN`,
  version build metadata, contract max 1.1).
- 83-04 (doctor): core has no `doctor` command in 1.1. 83-07: no `wait`, `resolve`, `approve`, `flush`, `preflight`.
  83-08: no `hook`; core answers exit 2, which the hook must treat as "nothing to do". 83-12: no `orchestrate`;
  `proposal-stale` and `prod-needs-approval` are reserved only.
- The real-binary e2e (83-03) must set `AOFORGE_LEDGER_REPO` to a test ledger: core's default is production.

## Self-Check: PASSED

- FOUND: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
- FOUND: plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
- FOUND commits: 82850600, e741ebb2, e8173245, 01e11eb7 (`git log --oneline -5` on feat/ledger-client-83)
