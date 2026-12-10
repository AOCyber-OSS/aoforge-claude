---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "11"
type: tdd
wave: 4
depends_on: ["83-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs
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
    - "`aof-tools ledger claim lane:<k> --operator <human>` forwards the key as typed (short forms too) and prints core's canonical key `lane:<owner>/<repo>@<base>`, the operator, the lease and a hint to run the lane heartbeat in the background; core's `operator-required` refusal exits 3 with the exact claim command"
    - "A claim on a lane another session holds exits 3 naming holder and operator; withdraw, bump or pair of another session's PR, and submit of a PR another session holds, exit 3 naming the owner and say nothing was written"
    - "`submit <PR> --gates <file> [--priority P --reason T]`, `withdraw <PR>`, `bump <PR> --priority P --reason T` and `pair <PR> <PR> --reason T` forward one request each and print the request id and who decides it; `gates-stale` and `gates-red` name the sha, head or failing commands; the client never opens the gates file"
    - "Overlap events core returns on `claim --touches` or `submit` print the other item, its owner, the shared subsystems and who was notified"
    - "`queue [--lane K]` prints each lane's holder, operator, candidates in core's order, open batches and unanswered requests; `footprint <PR> [--map path]` prints subsystems, barriers, risk classes, signals, size and blast; neither computes anything"
    - "Stale items print first under `Claimable now`; the takeover hint names `--operator <human>` only for `lane:` and `train:` keys, and tasks and resource claims get `--takeover --reason` only; CI overdue never reads as passed; staleness comes from core"
    - "`heartbeat [--every D] [--keys K]` runs core's long-lived heartbeat through `client.runStream`: no timeout, each beat printed as it arrives, core's exit code passed through, SIGINT/SIGTERM forwarded to the child"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "orchestration builders (lane claims, overlaps, requests, queues, footprints, CI runs, gates file, stream lines) and their CONTRACT_ASSUMPTIONS entries"
      exports: [laneClaim, overlap, okClaimWithOverlaps, requestAck, okRequest, candidate, queueView, okQueues, footprintOf, okFootprint, ciRun, gatesFile, beat, streamLines]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
      provides: "runStream: the long-lived, streamed spawn (no timeout) beside run"
      exports: [runStream, _setStreamRunner]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "queue, footprint, overlap, Claimable now, request and heartbeat-beat rendering; CI suffixes; orchestration refusals"
      exports: [renderQueue, renderFootprint, renderOverlaps, renderClaimable, renderRequest, renderBeat]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs
      provides: "spawned aof-tools CLI tests for lane claims, heartbeat, requests, queue, footprint and Claimable now"
  key_links:
    - from: "work-ledger-cli VERBS rows claim (extended), submit, withdraw, bump, pair, queue, footprint"
      to: "work-ledger-client.run → aoforge-ledger <verb> … --json"
      via: "the 83-03 route (cmdLedgerRoute); no new spawn site"
      pattern: "submit"
    - from: "work-ledger-cli heartbeat"
      to: "work-ledger-client.runStream (child_process.spawn, no timeout)"
      via: "onLine → render.renderBeat; process.exitCode from the child's exit"
      pattern: "runStream"
    - from: "help.cjs COMMANDS.ledger details"
      to: "flag-spec.cjs FLAG_SPEC.ledger.subcommands + flag-guard-fixtures PROBES"
      via: "flag-guard-cli.test / flag-spec.repo.test parity"
      pattern: "'ledger submit'"
---

# TRD 83-11: Orchestration client, slice 1: lane claims, heartbeat, queue requests, queue and footprint reads

<objective>
Wrap core's slice-1 orchestration verbs (WL-15 to WL-18) in the v1.1 shapes core fixed in orchestration plan §12.2:
`claim lane:<k> --operator <human>` and `claim … --touches`, the long-lived `heartbeat --every --keys`, the requests
`submit`, `withdraw`, `bump`, `pair`, and the reads `queue` and `footprint`. Render what core decides: canonical lane
keys, the operator-required refusal, "Claimable now", overlaps, gates-stale/gates-red, footprint risk and CI overdue.

Purpose: WLC-09, Mark's slice-1 priority. D-RO-2: a human operator is recorded on a lane claim. §12.3: the session that
claims a lane keeps it live with a background heartbeat; when the session dies the lane goes stale 30 min later. Thin
client (D-WL-1, Decision 11): no footprint, overlap, lease, staleness or CI math here.
Output: fixture builders, `client.runStream`, VERBS rows, render functions, registrations, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (orchestration builders)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY (rows F1-F8)
├── work-ledger-client.cjs                  ← MODIFY (runStream)
├── work-ledger-client.test.cjs             ← MODIFY (rows C1-C3)
├── work-ledger-cli.cjs                     ← MODIFY (VERBS rows, streamed route)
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1, 4, 5, 10, 11; D-RO-2, D-RO-7)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (builders, CONTRACT_ASSUMPTIONS)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (run, runner seam, child env rules, renderResult)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md (VERBS shape, cmdLedgerRoute)
@plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
@plugins/aoforge/aoforge/bin/aof-tools.cjs (main's tail after the switch: a streamed verb must keep the process alive)
Core orchestration plan §3 (roles, operator, leases), §4.1-4.3, §5, §12.1-12.4 (canonical keys, v1.1 shapes, heartbeat,
which takeovers need an operator):
/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/RELEASE-ORCHESTRATION-PLAN.md

Cross-repo dependency: core WL-15 to WL-18. Until then every row runs against the 83-01 fake. Before Task 1, check for
core's `workledger/contract/protocol.md`; if it names other flags, keys or reply shapes, follow core and list each
difference in the SUMMARY.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-11): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-11/` ($SP = your session
  scratchpad); never the real `~/.claude`, real GitHub or a real binary. Responses come from builders, never literal
  JSON.
- TDD cadence (LOCKED, playbook habit 3): one row at a time: write it, run it, record the failing exit code, write the
  least code that passes, re-run, next row. `test(83-11)` then `feat(83-11)` per task, `refactor(83-11)` only if
  something changed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
VERBS row shape (83-03): `claim: { positional: 1, forwardValues: ['--reason'], forwardBools: ['--takeover'], mutating:
true, needsIdentity: true }`. FLAG_SPEC per-subcommand entries and PROBES (`'ledger claim': ['ledger', 'claim',
'LG-1']`); a new verb adds its VERBS row, FLAG_SPEC entry, PROBES row and help `details` line in one commit.

83-02's runner seam, which `runStream` mirrors with its own swappable default:

```js
let runnerImpl = defaultRunner;          // spawnSync, timeout from opts
function _setRunner(fn) { runnerImpl = fn != null ? fn : defaultRunner; }
// here: let streamRunnerImpl = defaultStreamRunner;  // spawn, no timeout, line callback
```
</codebase_examples>

<anti_patterns>
- Pre-checking `lane:` claims for `--operator`, or normalizing a short lane key: core does both (§12.1, D-RO-2).
- Computing claimability from `lease_until`, overdue from `expected_end`, overlap from `--touches`, or blast.
- Opening, parsing or validating the `--gates` file: forward the path; core compares it with the PR head.
- A timeout on `heartbeat` (or reusing `run` for it): it is a long-lived process (§12.3) and must use `runStream`.
- `--operator` in a task or resource-key takeover hint (§12.4), or listing `--auto` anywhere (D-RO-5).
- `process.exit(code)` after a write: set `process.exitCode` and return.
</anti_patterns>

<error_recovery>
- 83-03's help row asserts an exact verb count: change it to inclusion in the same commit; name it in the SUMMARY.
- `renderList` now prints stale items first: an 83-02/83-03 row expecting a stale item in flat order moves into the
  section; live items keep their 83-02 line format exactly.
- aof-tools main calls `process.exit` after the switch: return the route's promise from the `ledger` case and await
  it before main exits, setting `process.exitCode` in the child's close handler.
</error_recovery>

</embedded_context>

<gotchas>
- **Assumed core shapes** (orchestration plan §4, §5, §12.2). One CONTRACT_ASSUMPTIONS entry per row, `source` naming
  the section:

  | Shape | Keys |
  |---|---|
  | lane claim reply | `{item, previous?}`; item = 83-01 item with `id` = the canonical key (`lane:AOCyberAI/eden-biz@main`), `type: 'resource'`, `state: null`, plus `operator`, `last_heartbeat`, `ci`; `previous` (SessionRef) only on a takeover |
  | claim with intent footprint | `{item, overlaps: [Overlap]}`; `overlaps` may be absent |
  | Overlap | `{item, owner: SessionRef, pr: url or null, subsystems: [name], notified: [name]}` |
  | request reply | `{request: {id, kind, pr, lane: canonical key, by, at, priority?, with?}, queue: {key, owner: SessionRef or null, operator}, overlaps: [Overlap]}` |
  | queue reply | `queue [--lane K]` → `{queues: [{key, owner, operator, lease_until, last_heartbeat, stale, candidates: [Candidate], batches: [id], requests: [{id, kind, pr, by, at, unanswered}]}]}`; without `--lane`, every lane in core's order |
  | Candidate | §4.1 `{ref, head, footprint, gates, priority, depends_on, submitted_by}` |
  | footprint | `footprint <PR> [--map path]` → `{footprint: {pr, map: {source: 'repo' or 'default' or 'flag', path?}, subsystems, barriers: [{name, paths}], risk: [{class, paths}], signals: [{kind, match}], cross_repo, size: {files, lines}, blast}}` |
  | gates file | §12.2 `{sha, commands: [{cmd, exit, seconds}], at}`; written by the session, forwarded by path, never read by the client |
  | CI on an item | `ci: {run, state: 'running' or 'overdue', expected_end}` |
  | heartbeat stream | one JSON line per beat `{beat: {at, renewed: [{key, lease_until}]}}`; a refusal or offline line as in 83-01 before a non-zero exit |
  | refusals | `operator-required` `{key}`; `gates-stale` `{pr, sha, head}`; `gates-red` `{pr, sha, failed: [{cmd, exit}]}`; `already-owned` / `not-owner` may carry `operator` |
- **Verb table** (client flags `--session`, `--session-id`, `--json` on every verb):

  | verb | positional | forwarded values | forwarded bools | mutating | needs identity |
  |---|---|---|---|---|---|
  | claim (extend 83-03) | `<LG-n or key>` | --reason --operator --touches | --takeover | yes | yes |
  | heartbeat (streamed) | – | --every --keys | – | yes | yes |
  | submit | `<PR URL>` | --gates --priority --reason --depends-on (repeatable) | – | yes | yes |
  | withdraw | `<PR URL>` | – | – | yes | yes |
  | bump | `<PR URL>` | --priority --reason | – | yes | yes |
  | pair | `<PR URL> <PR URL>` | --reason | – | yes | yes |
  | queue | – | --lane | – | no | no |
  | footprint | `<PR URL>` | --map | – | no | no |
- **Exact strings** (`<pr>` = a GitHub PR URL shown as `owner/repo#N`; keys always as core printed them):
  - lane claim: `claimed <item.id> (operator <op>; lease until <lease_until>)`; takeover: `took over <item.id> from
    <previous.name> (operator <op>; lease until <lease_until>)`; for `lane:`/`train:` ids add `keep the lane live: run
    in the background: aof-tools ledger heartbeat --every 5m --keys 'lane:*'`.
  - operator-required: `refused (operator-required): <key> needs a human operator. Ask the human to confirm in this
    session, then run: aof-tools ledger claim <key> --operator <human>` then `Nothing was written.`
  - already-owned: 83-02's line plus `, operator <op>` when set. Takeover hints (here and in Claimable now): `lane:` or
    `train:` key → `aof-tools ledger claim <id> --takeover --reason "<why>" --operator <human>`; any other key or LG-n →
    `aof-tools ledger claim <id> --takeover --reason "<why>"`.
  - gates-stale: `refused (gates-stale): gate evidence is for <sha>, but <pr> is at <head>. Re-run the full gates on
    <head>, then submit again.`; gates-red: `refused (gates-red): <pr> has failing gates: <cmd> (exit <n>); … Fix them,
    re-run, then submit.`; both then `Nothing was written.`
  - overlap: `overlap: <item> (<owner.name>, <pr>) also touches <subsystems ", ">; notified <notified ", ">`.
  - requests: `submitted <pr> to <queue.key> as <id> (priority <priority>)`, `withdrawal of <pr> requested as <id>`,
    `bump of <pr> to <priority> requested as <id>`, `pairing <pr> with <with> requested as <id>`; then `; orchestrator
    <name> (operator <op>) decides`, or with `queue.owner` null `; no orchestrator holds <queue.key>, so the request
    waits. A human operator can claim it: aof-tools ledger claim <queue.key> --operator <human>`.
  - Claimable now: `Claimable now (<n>):`, per stale item `<id> — holder <owner.name>[, operator <op>], last heartbeat
    <t>` and `  take over: <hint>`.
  - queue block: `<key>: orchestrator <name> (operator <op>), lease until <t>` (or `<key>: no orchestrator holds this
    lane. A human operator can claim it: aof-tools ledger claim <key> --operator <human>`), `Candidates (<n>):` with
    `<i>. <pr> [<priority>] <submitter> — <subsystems>` and `barrier: <name> (rides alone)`, `Open batches: <ids>`,
    `Unanswered requests (<n>):` with `<id> <kind> <pr> by <name> at <at> (no answer within one lease)`; empty lists
    print `none.`
  - CI: item suffix ` · CI running` / ` · CI OVERDUE`; show `ci: running, expected end <t> (<run>)` / `ci: OVERDUE:
    expected end <t> passed with no result (not passed)`.
  - beat: `heartbeat <at>: renewed <key> until <lease_until>[, …]`; empty → `heartbeat <at>: nothing to renew`; a
    non-JSON line prints as received (sanitized).
- **runStream** (`work-ledger-client.cjs`): `runStream(verb, args, {env, home, flags, needsIdentity, onLine})` returns
  a Promise of `{code, json, message}` and never rejects. Same identity, discovery, handshake and child-env rules as
  `run` (83-02 row 16: AOFORGE_LEDGER_TOKEN kept, GH_TOKEN/GITHUB_TOKEN removed). Default runner:
  `child_process.spawn(bin, argv, {env, stdio: ['ignore', 'pipe', 'inherit']})`, readline over stdout, `onLine` per
  line, **no timeout option**; exit mapping as `run` ({0,1,3,4} pass, other → 1, ENOENT → INSTALL_HINT); `json` = the
  last line that parsed. The CLI route forwards SIGINT/SIGTERM to the child and sets `process.exitCode` on close.
</gotchas>

## Test list

Outermost first. A5/B7/7E/3F = 83-01 session UUIDs; PR URLs hand-written (`https://github.com/AOCyberAI/eden-biz/pull/1402`,
1405, 1411).

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- F1. `laneClaim()` → id `lane:AOCyberAI/eden-biz@main`, type `resource`, state null, owner a5, operator `mark`,
  `lease_until '2026-12-10T17:30:00Z'`, `last_heartbeat FIXED_NOW`, ci null; twice → deepEqual.
- F2. `overlap()` → `{item: 'LG-405', owner: session('3f'), pr: <1405>, subsystems: ['dashboard'], notified: ['3f',
  'a5']}`; `okClaimWithOverlaps(item, [overlap()])`.
- F3. `requestAck()` → `{id: 'R-17', kind: 'submit', pr: <1402>, lane: 'lane:AOCyberAI/eden-biz@main', by: session('7e'),
  at: FIXED_NOW, priority: 'normal'}`; `okRequest(req, {owner: session('a5'), operator: 'mark'})` and `{owner: null}`
  carry `queue.key 'lane:AOCyberAI/eden-biz@main'`.
- F4. `candidate()`, `queueView()` (key canonical), `okQueues([q1, q2])` → `{queues: [q1, q2]}`.
- F5. `footprintOf()` (subsystems billing, dashboard; size 7/212; blast 2; map source repo); `ciRun()` running,
  expected_end `2026-12-10T18:10:00Z`; `ciRun({state: 'overdue'})`.
- F6. `gatesFile(dir)` writes `<dir>/gates.json` = `{sha: 'a1b2c3d', commands: [{cmd: 'go test ./...', exit: 0, seconds:
  412}, {cmd: 'flutter test', exit: 0, seconds: 655}], at: FIXED_NOW}` and returns the path.
- F7. `refusal('operator-required', {key})`, `refusal('gates-stale', {pr, sha: 'a1b2c3d', head: 'f9e8d7c'})`,
  `refusal('gates-red', {pr, sha: 'a1b2c3d', failed: [{cmd: 'go test ./...', exit: 1}]})`, `refusal('already-owned',
  {owner: session('a5'), operator: 'mark'})` → code 3 with those keys.
- F8. `beat()` → `{beat: {at: FIXED_NOW, renewed: [{key: 'lane:AOCyberAI/eden-biz@main', lease_until:
  '2026-12-10T17:30:00Z'}]}}`; `streamLines([a, b])` → `{code: 0, stdout: <a JSON>\n<b JSON>\n}`; CONTRACT_ASSUMPTIONS
  has one entry per gotchas shape row; no `Date.now`, `Math.random` or `randomUUID`.

Lane claims, Claimable now, CI, heartbeat (Task 2; `work-ledger-cli.lanes.test.cjs` unless noted):
- L1. `claim lane:AOCyberAI/eden-biz@main --operator mark --session-id A5` → exit 0; `claimed lane:AOCyberAI/eden-biz@main
  (operator mark; lease until 2026-12-10T17:30:00Z)` then the heartbeat hint; log `claim lane:AOCyberAI/eden-biz@main
  --operator mark --json --session a5`.
- L2. Short key: `claim lane:eden-biz --operator mark --session-id A5` → argv carries `lane:eden-biz` as typed; stdout
  shows `lane:AOCyberAI/eden-biz@main`.
- L3. Failure: no `--operator`, answered `operator-required` (canonical key) → exit 3, the exact claim command,
  `Nothing was written.`; argv has no `--operator`.
- L4. Wrong owner: B7 claims the lane, `already-owned` (a5, operator mark) → exit 3 naming `a5` and `operator mark`;
  hint ends `--operator <human>`; one claim in the log.
- L5. Takeover: `claim lane:AOCyberAI/eden-biz@main --takeover --reason "a5 silent 40 min" --operator justind_aocyber
  --session-id B7` (`previous: session('a5')`) → `took over … from a5 (operator justind_aocyber; …)` and the hint.
- L6. Task hint: B7 `claim LG-212` answered `already-owned` (owner 7e) → hint `aof-tools ledger claim LG-212 --takeover
  --reason "<why>"`; stdout contains no `--operator`.
- L7. `list --stale --session-id A5` with a stale task LG-198 (holder 7e, last heartbeat `2026-12-10T14:02:00Z`) and a
  stale lane claim → `Claimable now (2):`; the lane entry names operator mark and its hint ends `--operator <human>`;
  the task entry and its hint contain no `--operator` (§12.4).
- L8. Edge: a stale resource claim `eden-biz:migration:0412` → hint without `--operator`.
- L9. `list --mine` with one stale and one live item → the Claimable section first, then the live item in its 83-02
  format.
- L10. `show LG-402` with `ciRun()` → the running line; with `ciRun({state: 'overdue'})` → the OVERDUE line; stdout never
  contains `CI passed`.
- L11. Thin client: `lease_until` before FIXED_NOW but `stale: false` → no Claimable entry.
- L12. `heartbeat --every 5m --keys 'lane:*' --session-id A5` answered `streamLines([beat(), beat({at:
  '2026-12-10T17:05:00Z', …lease_until '2026-12-10T17:35:00Z'})])` → exit 0, two beat lines in order; argv `heartbeat
  --every 5m --keys lane:* --json --session a5`.
- L13. No timeout: the same answered `slow(…, 2000)` with `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` → exit 0 with both lines.
- L14. Edges and failures: a non-JSON line prints as received; empty `renewed` → `nothing to renew`; an offline line
  with exit 4 → exit 4 rendered offline; a `not-owner` line with exit 3 → exit 3 naming the owner; no identity → exit 1,
  nothing spawned; no binary → exit 1 with the install message.
- L15. Signals: spawn `aof-tools ledger heartbeat --every 5m` (fake `slow(…, 5000)`), send SIGTERM after 300 ms →
  aof-tools exits within 2 s; the fake log has one `heartbeat` call.
- L16. `ledger --help` lists heartbeat, submit, withdraw, bump, pair, queue, footprint; the claim line names `--operator`
  and `--touches`; the heartbeat line says it is long-running and meant for the background.
- C1. (`work-ledger-client.test.cjs`) `runStream('heartbeat', ['--every', '5m'], {env: fake.env(), home: fake.home,
  flags: {sessionId: A5}, onLine})` against the spawned fake → `onLine` once per line, in order; resolves `{code: 0}`;
  the fake log shows AOFORGE_HARNESS=claude.
- C2. `_setStreamRunner(capture)`: the options handed to the runner carry no `timeout` and the 83-02 child-env rules
  (token kept, GH_TOKEN/GITHUB_TOKEN absent); `_setStreamRunner(null)` and `_resetClient()` restore the default.
- C3. Exit 2 → code 1 `unexpected exit 2`; ENOENT → INSTALL_HINT; the promise never rejects.
- R1. (`work-ledger-render.lanes.test.cjs`) `renderBeat` for a beat, an empty beat and a non-JSON line; ESC → `?`.
- R2. `renderRefusal` for operator-required and already-owned with operator; lane vs task hint rule; an unknown reason
  keeps 83-02's `refused (<reason>): <message>`.

Requests, overlaps, queue, footprint (Task 3):
- L17. `claim LG-402 --touches billing,dashboard --session-id 7E` with one overlap → line 2 is the overlap line;
  `--touches billing,dashboard` forwarded as one value. Edge: overlaps `[]` or absent → no overlap line.
- L18. `submit <1402> --gates <gatesFile path> --priority blocker --reason "prod blocker" --session-id 7E` (owner a5)
  → `submitted AOCyberAI/eden-biz#1402 to lane:AOCyberAI/eden-biz@main as R-17 (priority blocker); orchestrator a5
  (operator mark) decides`; flags forwarded in typed order. A gates path that does not exist is forwarded too (the
  client never opens it).
- L19. Edge: `queue.owner: null` → the "no orchestrator holds lane:AOCyberAI/eden-biz@main" line with its claim
  command. Submit with an overlap → the overlap line follows.
- L20. Failures: `gates-stale` → the exact stale line; `gates-red` → `… failing gates: go test ./... (exit 1). …`;
  offline `{spooled: true}` → exit 4 `queued in the spool`.
- L21. Wrong owner: B7 submits #1402, which 7e's LG-402 holds → `not-owner` (owner 7e) → exit 3 naming `7e`, `Nothing
  was written.`; one call.
- L22. `withdraw <1402> --session-id 7E` → `withdrawal of AOCyberAI/eden-biz#1402 requested as R-18; …`; `withdraw
  <1402> --reason x` → exit 1 naming `--reason`, log empty. Wrong owner: B7 → exit 3 naming `7e`; one call.
- L23. `bump <1402> --priority blocker --reason "prod blocker" --session-id 7E` → `bump of … to blocker requested as
  R-19; …`. Wrong owner: B7 bumps 7e's PR → exit 3 naming `7e`; one call.
- L24. `pair <1402> <1405> --reason "both touch dashboard" --session-id 7E` → argv has both URLs in order and
  `--reason`; `pairing AOCyberAI/eden-biz#1402 with AOCyberAI/eden-biz#1405 requested as R-20; …`. `pair <1402> --with
  <1405>` → exit 1 naming `--with`. Wrong owner: B7 → exit 3 naming `7e`.
- L25. Failures: submit, withdraw, bump, pair with no identity → exit 1, log empty; `submit <1402> --auto` → exit 1.
- L26. `queue --lane eden-biz` (no identity) with one queue (three candidates: #1402 blocker 7e billing, dashboard;
  #1410 normal 7e barrier migrations; #1405 normal 3f dashboard; batches LG-301; R-21 unanswered by c1) → argv
  `queue --lane eden-biz --json`; the block's lines in the gotchas order under `lane:AOCyberAI/eden-biz@main:
  orchestrator a5 (operator mark), lease until …`.
- L27. `queue` without `--lane`, two queues (eden-biz, aodex) → two blocks in core's order, each with its canonical key.
- L28. Edges: empty queue → three `none.` lines; owner null → the no-orchestrator header; `stale: true` → Claimable
  first.
- L29. `footprint <1402>` (barrier migrations, risk user and security, signals writers: status, 12/340, blast 6) →
  `footprint of AOCyberAI/eden-biz#1402 (map .aoforge/footprint.yml)`, `subsystems: billing, dashboard`, `barriers:
  migrations (rides alone)`, `risk: user (migrations/**); security (internal/auth/**)`, `signals: writers: status`,
  `cross-repo: none`, `size: 12 files, 340 lines; blast 6`.
- L30. `footprint <1402> --map ../maps/eden-biz.yml` → argv has `--map ../maps/eden-biz.yml`; the header shows core's
  `map.path`. Default map → `(default map: no .aoforge/footprint.yml)`, `risk: none`. Core exit 1 → `error: <message>`.
- R3. `renderRefusal` for gates-stale and gates-red (two failed commands joined `; `); `renderOverlaps([])` → `[]`.
- R4. `renderClaimable([])` → `[]`; `renderFootprint` with `signals` and `cross_repo` absent → `none`, no throw;
  `renderQueue({queues: []})` → `no laned repos.`

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Orchestration fixture builders (rows F1-F8)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (playbook habit 4). Rows F1-F8 one at a time, appended to `work-ledger-fixtures.test.cjs`
(83-01's rows stay). Builders compose 83-01's `item()`, `session()`, `prLink()`; every value is written by hand,
times included. `gatesFile(dir)` is the only builder that writes a file (the sandbox path a test forwards). Extend
CONTRACT_ASSUMPTIONS with one entry per gotchas shape row. Do not change 83-01 defaults.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with 83-01's rows and F1-F8 passing</verify>
  <done>F1-F8 pass, 83-01 rows unchanged; commits `test(83-11): orchestration fixture builders` and `feat(83-11): orchestration fixture builders`.</done>
  <recovery>If a builder name collides with an 83-01 export, prefix it (`orchLaneClaim`) and list the rename in the SUMMARY; never edit an 83-01 builder's defaults.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Lane claims, takeover hints, Claimable now, CI, and the streamed heartbeat (rows L1-L16, C1-C3, R1-R2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: the spawned CLI row (RED), then the seam row (C) or render unit (R) it needs, then code.

1. `claim` VERBS row gains `--operator` and `--touches`. Render: lane claim and takeover lines, the heartbeat hint for
   `lane:`/`train:` ids, operator-required, already-owned with operator, the takeover-hint rule.
2. `renderClaimable(items)` (stale only) printed first by `renderList`; CI suffix in `renderItemLine`, `ci:` line in
   `renderShow`; read `stale` and `ci.state` only.
3. `client.runStream` and `_setStreamRunner` per the gotchas; `heartbeat` VERBS row marked `stream: true`;
   `cmdLedgerRoute` runs stream verbs through `runStream` with `onLine` → `render.renderBeat` (or the refusal/offline
   render for a final JSON line by exit code), forwards SIGINT/SIGTERM to the child, sets `process.exitCode` on close.
4. Registrations with the first row that needs them: help usage and `details` for claim's new flags and heartbeat;
   FLAG_SPEC `heartbeat: {values: ['--every', '--keys', '--session', '--session-id'], bools: ['--json']}`; PROBES
   `'ledger heartbeat': ['ledger', 'heartbeat', '--every', '5m']`.

# CRITICAL: no timeout on the heartbeat spawn; no `Date` or clock use in work-ledger-render.cjs.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>L1-L16, C1-C3, R1 and R2 pass; 83-02 and 83-03 rows still green; commits test/feat (83-11).</done>
  <recovery>If L15 is flaky on a loaded machine, raise the exit bound to 5 s rather than dropping the row; if the flag guard rejects a `lane:` positional, check the FLAG_SPEC entry, never add `anyFlags: true`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Requests, gates refusals, overlaps, queue and footprint (rows L17-L30, R3-R4)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time.

1. VERBS rows for submit, withdraw, bump, pair, queue and footprint per the verb table (withdraw forwards no flags;
   pair takes two positionals; queue takes none).
2. Render: `renderOverlaps` after claim and submit lines; `renderRequest(verb, json)`; gates-stale and gates-red in
   `renderRefusal`; `renderQueue` over `json.queues` (one block per lane, Claimable section first when `stale`);
   `renderFootprint`.
3. Registrations: help `details` per verb; FLAG_SPEC entries; PROBES `'ledger submit': ['ledger', 'submit',
   'https://github.com/o/r/pull/1', '--gates', 'g.json']`, `'ledger withdraw': ['ledger', 'withdraw',
   'https://github.com/o/r/pull/1']`, `'ledger bump': [... '--priority', 'blocker', '--reason', 'r']`, `'ledger pair':
   ['ledger', 'pair', 'https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2', '--reason', 'r']`, `'ledger
   queue': ['ledger', 'queue']`, `'ledger footprint': ['ledger', 'footprint', 'https://github.com/o/r/pull/1']`.

# CRITICAL: the client never opens the gates file and never computes overlap, blast or grouping.
  </action>
  <verify>mkdir -p $SP/83-11/tmp $SP/83-11/home && TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>L17-L30, R3 and R4 pass; earlier rows green; commits test/feat (83-11), `refactor(83-11)` only if something changed.</done>
  <recovery>If L9 or L28 breaks an 83-02 renderList row, move only the stale expectation into the section and record it; never change the live-item format.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows F1-F8, L1-L30, C1-C3 and R1-R4 pass; the 83-01, 83-02 and 83-03 rows still pass.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `rg -n -e "'--auto'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n "readFileSync" plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` shows no read of the gates path.
- Full suite green (doc-refs, rename-guard, flag-spec, dispatch-completeness included).
</verification>

<success_criteria>
- Slice-1 orchestration exit test, client side (orchestration plan §9): a claim without `--operator` is refused with the
  exact next command; a lane held by another session names holder and operator; a 70-min CI run never reads as
  claimable or passed; a worker's `submit` prints the request and who decides it; two tasks touching `dashboard` print
  an overlap at claim time; the lane heartbeat runs without a timeout.
- The SUMMARY lists the CONTRACT_ASSUMPTIONS added and any delta from core's protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md`
(include runStream's signature, the render functions and the new VERBS rows; 83-12 and 83-10 reference them)
</output>
