---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "11"
type: tdd
wave: 4
depends_on: ["83-03"]
core_depends_on: ["AOCyberAI/aoforge 01-14 (`heartbeat --every D [--while-pid PID] [--keys GLOB]` inside the binary: a fresh token each beat, stops when CLAUDE_PID ends)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-09]
must_haves:
  truths:
    - "`aof-tools ledger claim lane:<k> --operator <human>` forwards the key as typed and prints core's canonical key, the operator, the lease and a hint to run the lane heartbeat in the background; core's `operator-required` refusal exits 3 with the exact claim command"
    - "A claim on a lane another session holds exits 3 naming the holder; withdraw, bump, pair or hold of another session's PR and a submit of a PR another session submitted exit 3 naming the owner; a non-holder's `decide` exits 3 `not-orchestrator` naming the holder; each says nothing was written and sends one call"
    - "`submit <PR> --gates <file>`, `withdraw`, `bump`, `pair`, `hold` forward one request each in core 1.1's flags and print the request id and who decides it; `gates-stale`, `gates-red` and `barrier-not-alone` show core's message and the fix; the client never opens the gates file"
    - "`decide accept|reject|remove|reorder <PR> …` forwards the op unchecked (core's exit 2 names the ops of its contract) and prints the decision; `queue [--lane K] [--pr URL]` and `footprint <PR>` print core's view without computing anything; an incomplete queue is never shown as empty"
    - "Stale items print first under `Claimable now`; the takeover hint names `--operator <human>` only for `lane:` and `train:` keys; a CI run past its expected end reads OVERDUE, never passed; staleness and overdue come from core"
    - "`heartbeat --every D [--keys K] [--while-pid P]` runs the binary's own loop through 83-02's passthrough mode (flags forwarded as typed, stdio inherited, no client loop, no client timeout): the binary renews with a fresh token each beat and stops when CLAUDE_PID (or --while-pid) ends (core 01-14); without `--every` it is one heartbeat rendered by the client"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "contract 1.1 orchestration builders (lane claim view, run, overlap, heartbeat, request, decision, candidate, queue lane, footprint, gates file) and their CONTRACT_ASSUMPTIONS entries"
      exports: [operator, laneClaimView, runView, overlapView, okHeartbeat, request, okRequest, okDecide, candidate, laneRow, queueLane, okQueue, footprintObj, okFootprint, gatesFile]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "VERBS rows for heartbeat, submit, withdraw, bump, pair, hold, queue, footprint, decide; heartbeat passthrough"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "lane claim, Claimable now, CI, overlap, request, decision, queue, footprint and beat rendering; 1.1 orchestration refusals"
      exports: [renderQueue, renderFootprint, renderOverlaps, renderClaimable, renderRequest, renderDecision, renderBeat]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs
      provides: "spawned aof-tools CLI tests for lane claims, heartbeat, requests, decisions, queue, footprint and Claimable now"
  key_links:
    - from: "work-ledger-cli VERBS rows submit, withdraw, bump, pair, hold, queue, footprint, decide"
      to: "work-ledger-client.run → aoforge-ledger <verb> … --json"
      via: "the 83-03 route (cmdLedgerRoute); no new spawn site"
      pattern: "submit"
    - from: "work-ledger-cli heartbeat --every"
      to: "work-ledger-client.run('heartbeat', ['--every', D, '--keys', K], {passthrough: true})"
      via: "one long-running binary process; its exit code becomes process.exitCode"
      pattern: "passthrough"
    - from: "help.cjs COMMANDS.ledger details"
      to: "flag-spec.cjs FLAG_SPEC.ledger.subcommands + flag-guard-fixtures PROBES"
      via: "flag-guard-cli.test / flag-spec.repo.test parity"
      pattern: "'ledger submit'"
---

# TRD 83-11: Orchestration client, slice 1: lane claims, heartbeat, requests, decisions, queue and footprint

<objective>
Wrap core contract 1.1's lane verbs as they exist on core's `feat/workledger-obj1`: lane claims with an operator, the
lane heartbeat, the requests `submit`, `withdraw`, `bump`, `pair`, `hold`, the orchestrator's `decide
accept|reject|remove|reorder`, and the reads `queue` and `footprint`. Render what core decides: canonical lane keys,
the operator-required refusal, "Claimable now", overlaps, gates refusals, CI running/overdue, the queue and footprints.

Purpose: WLC-09, Mark's slice-1 priority. D-RO-2: a human operator is recorded on a lane claim. A lane goes stale 30
min after its last heartbeat, so the claiming session runs the heartbeat in the background. Revised 2026-12-22 against
the real CLI: `hold` and the 1.1 `decide` ops exist today and move here from 83-12. Revision 2 (2026-12-22, R9): the
lane heartbeat is the binary's own `heartbeat --every` (core 01-14 moved the wrapper's loop and its fresh token per
beat into the binary), run in passthrough; the client loop is gone. **Waits on core 01-14** for that; every other verb
here is core 1.1, built.
Output: fixture builders, VERBS rows, the heartbeat passthrough, render functions, registrations, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (orchestration builders)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY (rows F1-F6)
├── work-ledger-cli.cjs                     ← MODIFY (VERBS rows, heartbeat passthrough)
├── work-ledger-cli.lanes.test.cjs          ← CREATE
├── work-ledger-render.cjs                  ← MODIFY
├── work-ledger-render.lanes.test.cjs       ← CREATE
├── help.cjs                                ← MODIFY
└── flag-spec.cjs                           ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1, 4, 5, 10, 11; D-RO-2, D-RO-7; "Revision 2026-12-22", then "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (builders, CONTRACT_ASSUMPTIONS, differences 17-18)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (run, child env, renderResult, toClientCommand)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md (VERBS shape, cmdLedgerRoute)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`): `workledger/contract/protocol.md`
§4 ("Contract 1.1 commands", "Queue requests", "Queue decisions", "Queue view", "Heartbeat") and §5;
`workledger/service/{views,request,decide,queueview,board,overlap,heartbeat}.go` (the view structs);
`workledger/cmd/aoforge-ledger/cmd_{claim,heartbeat,submit,request,decide,queue,footprint}.go` (Usage);
`.aoforge/objectives/01-work-ledger-core-slice-1/01-14-TRD.md` (`heartbeat --every`, `--while-pid`); `docs/ledger/USING.md`.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-11): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-11/` ($SP = your session
  scratchpad); never the real `~/.claude`, real GitHub or a real binary (a real-binary run, if any, sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`). Responses come from builders, never literal JSON.
- TDD cadence (LOCKED, playbook habit 3): one row at a time: write it, run it, record the failing exit code, write the
  least code that passes, re-run, next row. `test(83-11)` then `feat(83-11)` per task, `refactor(83-11)` only if
  something changed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
VERBS row shape (83-03): `claim: { positional: 1, forwardValues: ['--operator', '--reason', '--touches', '--map',
'--dir'], forwardBools: ['--takeover'], needsIdentity: true }`. A new verb adds its VERBS row, FLAG_SPEC entry, PROBES
row and help `details` line in one commit.

Core's heartbeat after 01-14: `aoforge-ledger heartbeat --every D [--while-pid N] [--keys GLOB]` beats with a fresh
token each time; `--while-pid` (default CLAUDE_PID, which Claude Code exports to Bash) is checked every 15 s and at
each beat; when the process is gone it prints "the session that started this heartbeat has ended; stopping" and exits
0. With `--json` it prints JSON Lines; through passthrough the client forwards no `--json`, so the binary's own lines
reach the background output as printed.
</codebase_examples>

<anti_patterns>
- Pre-checking `lane:` claims for `--operator`, normalizing a short lane key, or validating a `decide` op: core does
  all three (exit 3 `operator-required`, the canonical key in its reply, exit 2 for an op its contract lacks).
- Computing claimability from `lease_until`, overdue from `expected_end`, overlap from `--touches`, or blast.
- Opening, parsing or validating the `--gates` file: forward the path; core compares it with the PR head.
- A client loop around `heartbeat`, a client timeout on `--every`, or a client check of the duration (core's exit 2
  names a bad one): the binary loops, renews its token and stops with the session (01-14).
- `--operator` in a task or resource-key takeover hint, or listing `--auto` anywhere (D-RO-5).
- `process.exit(code)` after a write: set `process.exitCode` and return (the route is async from here on).
</anti_patterns>

<error_recovery>
- 83-03's help row asserts an exact verb count: change it to inclusion in the same commit; name it in the SUMMARY.
- `renderList` now prints stale items first: an 83-02/83-03 row expecting a stale item in flat order moves into the
  section; live items keep their 83-02 line format exactly.
- No test waits on a loop: the fake answers `heartbeat --every …` at once with canned lines; the real loop is core's to
  test (01-14).
</error_recovery>

</embedded_context>

<gotchas>
- **Core 1.1 shapes** (protocol.md §4 and the service structs; one `confirmed` CONTRACT_ASSUMPTIONS entry per row,
  `source` naming the section and Go file):

  | Shape | Keys |
  |---|---|
  | lane claim | `claim` → `{ok, key: canonical lane key, claim: ClaimView + operator {human, channel: 'session-direct', verified: false, confirmed_at} + takeover? {reason, previous} + run?, pinged?, overlaps?, warnings?}` |
  | RunView | `{id, state, started_at, expected_end, overdue}` on ClaimView/ItemView `run`; a test-run item has `expected_end`, `overdue` itself |
  | OverlapView | `{with, owner: SessionRef or null, state?, subsystems, values, barriers}` |
  | heartbeat | `{ok, renewed: [ClaimView], skipped: [{key, reason, owner}], failed?: [{key, error}], warnings?}`; exit 4 or 1 with these beside `error` |
  | request | `{ok, lane, queue, request: {id, op, pr, by, head?, priority?, reason?, with?, until?}, orchestrator: {holder, operator, stale} or null, footprint?, overlaps?, warnings?}` |
  | decide | `{ok, lane, queue, decision: {id, op, pr, reason?, position?, answers?}, candidates: [Candidate], warnings?}` |
  | Candidate | `{position, pr, head, priority, submitted_by, accepted_at, held_until?, paired_with?, footprint?: {subsystems, barriers, risk, tests, full, blast}, withdrawal_requested?: {id, by, at, age}}` |
  | queue | `{ok, checked_at, lane_minutes, lanes: [QueueLane], incomplete?: [{id, error}], pr?, nothing_recorded?}`; QueueLane `{lane, queue, orchestrator: {holder, operator, lease_until, heartbeat_at, status: live or overdue or unclaimed or unknown, run?, queue_owner, mismatch, takeover?}, candidates, batches: [ItemView], pending: [Pending], unanswered: [Pending], withdrawals: [Withdrawal], warnings?}` |
  | Pending / Withdrawal | `{id, op, pr, by, at, age, priority?, reason?, with?, until?}` / `{id, pr, by, at, age, paired: [{pr, submitted_by}], answer?: {id, outcome, reason?, by, at}}` |
  | footprint | `{ok, pr, head, base, footprint: {subsystems, barriers, risk: [class], writes, reads, tests, full, cross_repo, size: {files, added, deleted}, blast, map}, value_map}` |
  | gates file | `{sha: 40 hex, commands: [{cmd, exit, seconds}], at}`; written by the session, forwarded by path, never read by the client |
  | refusal extras | `operator-required` none; `not-orchestrator` `owner`; `gates-stale` `head`, `gates_sha`; `gates-red` `failed: [cmd]`; `barrier-not-alone` `barriers` (83-01 builds all of them) |
- **Verb table** (client flags `--session`, `--session-id`, `--json` on every verb; claim's flags are 83-03's):

  | verb | positional | forwarded values | needs identity |
  |---|---|---|---|
  | heartbeat | – | --keys --every --while-pid | yes |
  | submit | `<PR URL>` | --gates --priority --reason --depends-on (repeatable) --lane --map --dir | yes |
  | withdraw | `<PR URL>` | – | yes |
  | bump | `<PR URL>` | --priority --reason | yes |
  | pair | `<PR URL> <PR URL>` | --reason | yes |
  | hold | `<PR URL>` | --until | yes |
  | decide | `<op> <PR URL>…` | --reason --to --request (repeatable) --lane | yes |
  | queue | – | --lane --pr | no |
  | footprint | `<PR URL>` | --map --dir | no |
- **Heartbeat** (`work-ledger-cli.cjs`): without `--every`, one `run('heartbeat', forward)` rendered by `renderBeat`,
  and its exit code. With `--every`: `run('heartbeat', forward, {passthrough: true, needsIdentity: true})` (83-02):
  `--every`, `--keys` and `--while-pid` forwarded as typed, no `--json`, stdio inherited, no client timeout; the
  process exit code is the binary's. The binary checks the duration (exit 2), signs in afresh each beat and stops when
  CLAUDE_PID or `--while-pid` ends (01-14). The client never loops, sleeps or installs signal handlers.
- **Exact strings** (`<pr>` = a PR URL shown as `owner/repo#N`; keys as core printed them; commands through
  `toClientCommand`):
  - lane claim: `claimed <key> (operator <claim.operator.human>; lease until <claim.lease_until>)`; with
    `claim.takeover` → `took over <key> from <takeover.previous.name> (operator …; lease until …)`; `pinged` → `pinged
    <logins ", ">`; then for `lane:`/`train:` keys `keep the lane live: run in the background: aof-tools ledger
    heartbeat --every 5m --keys 'lane:*'`.
  - operator-required: `refused (operator-required): <message>` then `Ask the human to confirm in this session, then
    run: aof-tools ledger claim <key> --operator <human>` then `Nothing was written.`
  - already-owned on a lane key: 83-02's lines plus `see who operates it: aof-tools ledger queue --lane <key>`.
    Takeover hints (here and in Claimable now): `lane:` or `train:` → `aof-tools ledger claim <id> --takeover --reason
    "<why>" --operator <human>`; any other key or LG-n → `aof-tools ledger claim <id> --takeover --reason "<why>"`.
  - not-orchestrator: message, `Send a request instead: aof-tools ledger submit|withdraw|bump|pair|hold`, `see the
    lane: aof-tools ledger queue --lane <key>`, `Your change was not written.`
  - gates-stale: message, `Re-run the full gates on <head>, write the gates file with that sha, then submit again.`;
    gates-red: message, `failing: <failed "; ">`; barrier-not-alone: message, `barriers: <barriers ", ">`; then `Nothing
    was written.`
  - overlap: `overlap: <with> (<owner.name or unclaimed>[, <state>]) also touches <subsystems ", ">[; values <v>][;
    barriers <b>]: talk to them before building`.
  - requests: `submitted <pr> to <lane> as <id> (priority <priority or normal>)`, `withdrawal of <pr> requested as
    <id>`, `bump of <pr> to <priority> requested as <id>`, `pairing <pr> with <with> requested as <id>`, `hold of <pr>
    until <until> requested as <id>`; then `; orchestrator <holder.name> (operator <operator.human>) decides` (+ `, but
    its lane claim is stale` when `stale`), or with `orchestrator` null `; no orchestrator holds <lane>, so the request
    waits. A human operator can claim it: aof-tools ledger claim <lane> --operator <human>`; then overlap and
    `warning:` lines.
  - decision: `decided <op> <pr> (<id>)` + `, position <position>` + `, answering <answers ", ">`; `warning:` lines.
  - Claimable now: `Claimable now (<n>):`, per stale item or claim `<id> — holder <owner.name>[, operator <h>], last
    heartbeat <heartbeat_at>` and `  take over: <hint>`.
  - CI: item suffix ` · CI running until <expected_end>` / ` · CI OVERDUE: no result by <expected_end> (not passed)`;
    show `ci: <run.id> running, expected end <t>` / `ci: <run.id> OVERDUE: expected end <t> passed with no result (not
    passed)`.
  - queue, per lane: header by `orchestrator.status`: live `<lane>: orchestrator <holder> (operator <op>), lease until
    <t>`; overdue `<lane>: orchestrator <holder> OVERDUE since <lease_until>; take over: <takeover>`; unclaimed `<lane>:
    no orchestrator. A human operator can claim it: <takeover>`; unknown `<lane>: orchestrator unknown (its claim file
    cannot be read)`. Then `Candidates (<n>):` `<position>. <pr> [<priority>] <submitted_by.name> — <subsystems ", "
    or footprint unknown>[; barrier <b> (rides alone)][; held until <h>][; paired with <prs>][; WITHDRAWAL REQUESTED by
    <name>, <age> ago]`, `Open batches: <ids>`, `Pending (<n>):` and `Unanswered for over one lease (<n>):` lines `<id>
    <op> <pr> by <name>, <age> ago`, `Withdrawals (<n>):` `<id> <pr> by <name>, <age> ago: <answer.outcome or
    waiting>`, `warning:` lines; an empty list prints `none.`. `incomplete` entries print first as `INCOMPLETE: could
    not read <id>: <error>`; `nothing_recorded` → `nothing recorded for <pr>`; no lanes → `no laned repos.`
  - footprint: `footprint of <pr> at <head first 12> (map <map>)`, `subsystems: …`, `barriers: <b> (rides alone)`,
    `risk: …`, `writes: …`, `reads: …`, `tests: …` (+ ` (full suite)` when `full`), `cross-repo: …`, `size: <files>
    files, +<added> -<deleted>; blast <blast>`; an empty list prints `none`.
  - beat: `heartbeat: renewed <key> until <lease_until>[, …]`; empty → `heartbeat: nothing to renew`; a `lost` skip →
    `heartbeat: <key> is no longer yours (now <owner.name or nobody>)`; a failure → `heartbeat: could not renew <key>:
    <error>`; other codes → 83-02's renderResult line prefixed `heartbeat: `.
</gotchas>

## Test list

Outermost first. A5/B7/7E/3F = 83-01 session UUIDs; `LANE` = `lane:AOCyberAI/eden-biz@main`; PR URLs hand-written
(`https://github.com/AOCyberAI/eden-biz/pull/1402`, 1405, 1410).

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- F1. `laneClaimView()` → key LANE, owner a5, `operator: {human: 'mark', channel: 'session-direct', verified: false,
  confirmed_at: FIXED_NOW}`, lease_until `2026-12-10T17:30:00Z`, heartbeat_at FIXED_NOW; `runView()` running,
  expected_end `2026-12-10T18:10:00Z`, overdue false; `runView({overdue: true})`; twice → deepEqual.
- F2. `overlapView()` → `{with: 'LG-405', owner: session('3f'), state: 'building', subsystems: ['dashboard'], values:
  [], barriers: []}`; `okClaim(laneClaimView(), {overlaps: [overlapView()]})` replays through the fake.
- F3. `request()` → `{id: 'R-17', op: 'submit', pr: <1402>, by: session('7e'), head: <40 hex>, priority: 'normal'}`;
  `okRequest(req)` → `{ok, lane: LANE, queue: 'LG-300', request, orchestrator: {holder: session('a5'), operator:
  operator(), stale: false}}`; `okRequest(req, {orchestrator: null})`.
- F4. `okDecide()` → `{ok, lane: LANE, queue: 'LG-300', decision: {id: 'D-31', op: 'accept', pr: <1402>, answers:
  ['R-17']}, candidates: [candidate()]}`; `candidate()` position 1, priority normal, submitted_by 7e, footprint
  `{subsystems: ['billing', 'dashboard'], barriers: [], risk: [], tests: [], full: false, blast: 2}`.
- F5. `queueLane()` (orchestrator status live, holder a5, operator mark), `okQueue([q1, q2])`; `footprintObj()`
  (subsystems billing, dashboard; size 7 files +180 -32; blast 2; map `.aoforge/footprint.yml`), `okFootprint()`;
  `okHeartbeat([laneClaimView()])` → `{ok, renewed, skipped: []}`.
- F6. `gatesFile(dir)` writes `<dir>/gates.json` = `{sha: <40 hex>, commands: [{cmd: 'go test ./...', exit: 0, seconds:
  412}], at: FIXED_NOW}` and returns the path; CONTRACT_ASSUMPTIONS has one `confirmed` entry per gotchas shape row;
  no `Date.now`, `Math.random` or `randomUUID`.

Lane claims, Claimable now, CI, heartbeat (Task 2; `work-ledger-cli.lanes.test.cjs` unless noted):
- L1. `claim lane:AOCyberAI/eden-biz@main --operator mark --session-id A5` → exit 0; `claimed LANE (operator mark;
  lease until 2026-12-10T17:30:00Z)` then the heartbeat hint; log `claim lane:AOCyberAI/eden-biz@main --operator mark
  --json`.
- L2. Short key: `claim lane:eden-biz --operator mark --session-id A5` → argv carries `lane:eden-biz` as typed; stdout
  shows LANE (core's `key`).
- L3. No `--operator`, answered `refusal('operator-required', {key: LANE})` → exit 3, the exact claim command, `Nothing
  was written.`; argv has no `--operator`.
- L4. Wrong owner: B7 claims the lane, `already-owned` (owner a5) → exit 3 naming `a5`, the `queue --lane` pointer, a
  hint ending `--operator <human>`; one claim in the log.
- L5. Takeover: `claim LANE --takeover --reason "a5 silent 40 min" --operator justin --session-id B7` answered with
  `takeover: {reason, previous: session('a5')}` and `pinged: ['mark_aocyber']` → `took over LANE from a5 (operator
  justin; …)`, `pinged mark_aocyber`, the hint.
- L6. Task hint: B7 `claim LG-212` answered `already-owned` (owner 7e) → hint `aof-tools ledger claim LG-212 --takeover
  --reason "<why>"`; stdout contains no `--operator`.
- L7. `list --stale --session-id A5` with a stale task LG-198 (holder 7e, heartbeat_at `2026-12-10T14:02:00Z`) and a
  stale lane claim in `resource_claims` → `Claimable now (2):`; the lane entry names operator mark and its hint ends
  `--operator <human>`; the task entry and its hint have no `--operator`; a stale `eden-biz:migration:0412` claim →
  no `--operator`.
- L8. `list --mine` with one stale and one live item → the Claimable section first, then the live item in its 83-02
  format; `lease_until` before FIXED_NOW but `stale: false` → no Claimable entry (thin client).
- L9. `show LG-402` with `run: runView()` → the running line; `runView({overdue: true})` → the OVERDUE line; stdout
  never contains `CI passed`.
- L10. `claim LG-402 --touches billing,dashboard --session-id 7E` with `overlaps: [overlapView()]` → line 2 is the
  overlap line; `--touches billing,dashboard` forwarded as one value; overlaps absent → no overlap line.
- L11. `heartbeat --session-id A5` (no `--every`) answered `okHeartbeat([laneClaimView()])` → exit 0, `heartbeat:
  renewed LANE until 2026-12-10T17:30:00Z`; argv `heartbeat --json`.
- L12. Passthrough: `heartbeat --every 5m --keys 'lane:*' --session-id A5`, the fake answering `{code: 0, stdout:
  'beat 1\nbeat 2\nthe session that started this heartbeat has ended; stopping\n'}` → exactly one logged call, argv
  `heartbeat --every 5m --keys lane:*` (no `--json`) with A5's identity env; aof-tools' stdout holds the three lines as
  the fake printed them; exit 0. With `slow(…, 2000)` and `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` → still exit 0 (no
  client timeout).
- L13. `--while-pid 4242` is forwarded after the other flags as typed; the client adds nothing (no `--while-pid` of its
  own: the binary defaults to CLAUDE_PID, which Claude Code exports and the child env keeps).
- L14. Edges: the fake answering exit 2 (`--every 5x` rejected by core) → exit 2 with core's stderr shown; exit 4 →
  exit 4; one-shot `heartbeat` answered with a `lost` skip (owner b7) → `… is no longer yours (now b7)`; no identity →
  exit 1, nothing spawned.
- L15. `ledger --help` lists heartbeat, submit, withdraw, bump, pair, hold, decide, queue, footprint; the heartbeat line
  says it is long-running and meant for the background.
- R1. (`work-ledger-render.lanes.test.cjs`) `renderBeat` for renewed, empty, lost, failed; ESC → `?`.
- R2. `renderRefusal` for operator-required and already-owned on a lane vs a task (the hint rule); an unknown reason
  keeps 83-02's `refused (<reason>): <message>`.

Requests, decisions, queue, footprint (Task 3):
- L16. `submit <1402> --gates <gatesFile path> --priority blocker --reason "prod blocker" --session-id 7E` →
  `submitted AOCyberAI/eden-biz#1402 to LANE as R-17 (priority blocker); orchestrator a5 (operator mark) decides`;
  flags forwarded in typed order; a gates path that does not exist is forwarded too (never opened).
- L17. `orchestrator: null` → the "no orchestrator holds LANE" line with its claim command; overlaps → the overlap
  line follows; `warnings` → `warning:` lines.
- L18. Failures: `gates-stale` → message and the re-run line; `gates-red` (`failed: ['go test ./...']`) → `failing: go
  test ./...`; offline → exit 4; `usage('submit: --gates needs …')` → exit 2.
- L19. Wrong owner: B7 submits #1402, which 7e submitted → `already-owned` (owner 7e) → exit 3 naming `7e`, `Nothing
  was written.`; one call.
- L20. `withdraw <1402> --session-id 7E` → `withdrawal of AOCyberAI/eden-biz#1402 requested as R-18; …`; `withdraw <1402>
  --reason x` → exit 1 naming `--reason`, log empty; B7 withdraws 7e's PR → `not-owner` (owner 7e) → exit 3 naming
  `7e`; one call.
- L21. `bump <1402> --priority blocker --reason "prod blocker"`, `pair <1402> <1405> --reason "both touch dashboard"`,
  `hold <1402> --until "after #1381 lands"` (7E) → their request lines, both pair URLs in order; B7 on each → exit 3
  naming `7e`, one call each; a pair answered `refusal('barrier-not-alone', {barriers: ['migration']})` → message and
  `barriers: migration`.
- L22. `decide accept <1402> --session-id A5` → `decided accept AOCyberAI/eden-biz#1402 (D-31), answering R-17`;
  `decide reorder <1405> --to 1` → `, position 1`; `decide reject <1411> --reason "no gate evidence" --request R-21` →
  forwarded in typed order; `decide batch <1402>` answered `usage('decide: batch names contract 1.2')` → exit 2 with
  core's words (no client op list).
- L23. Wrong orchestrator: B7 `decide accept <1402>` answered `not-orchestrator` (owner a5) → exit 3 naming `a5`, the
  request hint, `Your change was not written.`; one call.
- L24. `queue --lane eden-biz` (no identity needed) with one lane (three candidates: #1402 blocker 7e billing,
  dashboard; #1410 normal 7e barrier migration; #1405 normal 3f dashboard, withdrawal requested; batches LG-301; R-21
  unanswered by c1) → argv `queue --lane eden-biz --json`; the block's lines in the gotchas order.
- L25. `queue` without `--lane`, two lanes → two blocks in core's order; status overdue → the takeover command from
  core (rewritten to `aof-tools ledger claim …`); unclaimed → the claim command; `incomplete: [{id: 'LG-300', error:
  'boom'}]` → `INCOMPLETE …` first and never `none.` alone; `queue --pr <1402>` with `nothing_recorded: true` →
  `nothing recorded for AOCyberAI/eden-biz#1402`.
- L26. `footprint <1402>` → the footprint lines; `--map ../maps/eden-biz.yml --dir ../eden-biz` forwarded; core exit 1
  → `error: <message>`.
- R3. `renderQueue({lanes: []})` → `no laned repos.`; `renderFootprint` with empty lists → `none`; `renderOverlaps([])`
  → `[]`; `renderClaimable([])` → `[]`; `renderDecision` with and without `position`/`answers`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Orchestration fixture builders in core 1.1's shapes (rows F1-F6)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (playbook habit 4). First re-read protocol.md §4 and the service structs listed in context;
where they differ from the gotchas table, core wins and the SUMMARY lists the difference. Rows F1-F6 one at a time,
appended to `work-ledger-fixtures.test.cjs` (83-01's rows stay). Builders compose 83-01's `session()`, `claimView()`,
`item()`, `prLink()`, `fixedTime()`; every value is written by hand. `gatesFile(dir)` is the only builder that writes a
file. Extend CONTRACT_ASSUMPTIONS with one `confirmed` entry per shape row. Do not change 83-01 defaults.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with 83-01's rows and F1-F6 passing</verify>
  <done>F1-F6 pass, 83-01 rows unchanged; commits `test(83-11): orchestration fixture builders` and `feat(83-11): orchestration fixture builders`.</done>
  <recovery>If a builder name collides with an 83-01 export, prefix it (`orchRequest`) and list the rename in the SUMMARY; never edit an 83-01 builder's defaults.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Lane claims, takeover hints, Claimable now, CI, and the heartbeat passthrough (rows L1-L15, R1-R2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: the spawned CLI row (RED), then the render unit (R) it needs, then code.

1. Render: lane claim and takeover lines, `pinged`, the heartbeat hint for `lane:`/`train:` keys, operator-required,
   already-owned on a lane, the takeover-hint rule.
2. `renderClaimable(entries)` (stale items and stale resource claims) printed first by `renderList`; CI suffix in
   `renderItemLine`, `ci:` line in `renderShow`; read `stale`, `run` and `overdue` only.
3. Overlap lines after a claim (`renderOverlaps`).
4. The `heartbeat` VERBS row (`passthroughWhen: '--every'`) per the gotchas: one-shot rendered, `--every` through
   83-02's passthrough mode. No sleep, no signal handlers, no clock.
5. Registrations with the first row that needs them: help usage and `details` for heartbeat (`--every` is
   long-running, meant for the background, and stops with the session); FLAG_SPEC `heartbeat: {values: ['--every',
   '--keys', '--while-pid', '--session', '--session-id'], bools: ['--json']}`; PROBES `'ledger heartbeat': ['ledger',
   'heartbeat', '--every', '5m']`.
6. Precondition for rows L12-L14 only: core's 01-14-SUMMARY exists (the binary loops itself). Without it, build every
   other row and leave L12-L14 BLOCKED naming core 01-14 in the SUMMARY; never add a client loop to fill the gap.

# CRITICAL: no client loop and no client timeout with `--every`; no `Date` or clock use in work-ledger-render.cjs.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>L1-L15, R1 and R2 pass; 83-02 and 83-03 rows still green; commits test/feat (83-11).</done>
  <recovery>If 83-02's passthrough mode drops the identity env, fix it there in this task's commit and name it in the SUMMARY (never add a client loop); if the flag guard rejects a `lane:` positional, check the FLAG_SPEC entry, never add `anyFlags: true`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Requests, decisions, gates refusals, queue and footprint (rows L16-L26, R3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time.

1. VERBS rows for submit, withdraw, bump, pair, hold, decide, queue and footprint per the verb table (withdraw
   forwards no flags; pair takes two positionals; decide forwards its op and every positional as typed).
2. Render: `renderRequest(op, json)` with the orchestrator tail, overlaps and warnings; `renderDecision`; gates-stale,
   gates-red, barrier-not-alone and not-orchestrator in `renderRefusal`; `renderQueue` (one block per lane, incomplete
   first); `renderFootprint`.
3. Registrations: help `details` per verb; FLAG_SPEC entries; PROBES `'ledger submit': ['ledger', 'submit',
   'https://github.com/o/r/pull/1', '--gates', 'g.json']`, `'ledger withdraw': ['ledger', 'withdraw',
   'https://github.com/o/r/pull/1']`, `'ledger bump': [... '--priority', 'blocker', '--reason', 'r']`, `'ledger pair':
   ['ledger', 'pair', 'https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2', '--reason', 'r']`, `'ledger
   hold': ['ledger', 'hold', 'https://github.com/o/r/pull/1', '--until', 't']`, `'ledger decide': ['ledger', 'decide',
   'accept', 'https://github.com/o/r/pull/1']`, `'ledger queue': ['ledger', 'queue']`, `'ledger footprint': ['ledger',
   'footprint', 'https://github.com/o/r/pull/1']`.

# CRITICAL: the client never opens the gates file and never computes overlap, blast, order or claimability.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>L16-L26 and R3 pass; earlier rows green; commits test/feat (83-11), `refactor(83-11)` only if something changed.</done>
  <recovery>If L8 or L25 breaks an 83-02 renderList row, move only the stale expectation into the section and record it; never change the live-item format.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows F1-F6, L1-L26 and R1-R3 pass; the 83-01, 83-02 and 83-03 rows still pass.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `rg -n -e "'--auto'" -e "'--operator-evidence'" -e "'--quote'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n "readFileSync" plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` shows no read of the gates path.
- Full suite green (doc-refs, rename-guard, flag-spec, dispatch-completeness included).
</verification>

<success_criteria>
- Slice-1 orchestration, client side, against core 1.1 as built: a lane claim without `--operator` is refused with the
  exact next command; a lane held by another session names the holder; an overdue CI run never reads as claimable or
  passed; a worker's `submit` prints the request and who decides it; the orchestrator's `decide` prints the decision; two
  tasks touching `dashboard` print an overlap at claim time; the lane heartbeat is the binary's own background loop (a fresh
  token per beat, stopping when the session ends); the client only starts it.
- The SUMMARY lists the CONTRACT_ASSUMPTIONS added and any delta from core's protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md`
(include the heartbeat passthrough, the render functions and the new VERBS rows; 83-12 and 83-10 reference them)
</output>
