---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "11"
type: tdd
wave: 4
depends_on: ["83-03"]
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
    - "`aof-tools ledger claim lane:<repo> --operator <human>` forwards both to core and prints the key, the operator and the lease; core's `operator-required` refusal (no operator) exits 3 and prints the exact claim command to run once the human confirms"
    - "A claim on a lane another session holds exits 3 naming the holder and the operator; withdrawing or pairing another session's PR exits 3 naming its owner and says nothing was written"
    - "`aof-tools ledger submit|withdraw|bump|pair` forward one request each to core and print the request id and who decides it: the lane orchestrator and operator, or that no orchestrator holds the lane yet"
    - "Overlap events core returns on `claim --touches` or `submit` print the other item, its owner, the shared subsystems and who was notified"
    - "`aof-tools ledger queue <lane>` prints holder and operator, candidates in core's order, open batches and unanswered requests; `footprint <PR>` prints subsystems, barriers (rides alone), risk classes, signals, size and blast; neither computes anything"
    - "Stale items print first under `Claimable now` with holder, operator, last heartbeat and the exact takeover command; a CI run core marks overdue prints OVERDUE and never as passed; staleness is read from core, never computed from lease_until"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "orchestration builders (lane claims, overlaps, requests, queue, candidates, footprints, CI runs) and their CONTRACT_ASSUMPTIONS entries"
      exports: [laneClaim, overlap, okClaimWithOverlaps, requestAck, okRequest, candidate, queueView, okQueue, footprintOf, okFootprint, ciRun]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "queue, footprint, overlap, Claimable now and request rendering; CI suffixes; operator-required and gates-missing refusals"
      exports: [renderQueue, renderFootprint, renderOverlaps, renderClaimable, renderRequest]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs
      provides: "spawned aof-tools CLI tests for lane claims, requests, queue, footprint and Claimable now"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs
      provides: "pure render units for the new shapes"
  key_links:
    - from: "work-ledger-cli VERBS rows claim (extended), submit, withdraw, bump, pair, queue, footprint"
      to: "work-ledger-client.run → aoforge-ledger <verb> … --json"
      via: "the 83-03 route (cmdLedgerRoute); no new spawn site"
      pattern: "submit"
    - from: "work-ledger-render.renderResult"
      to: "renderRequest / renderQueue / renderFootprint / renderOverlaps / renderClaimable"
      via: "per-verb dispatch on code 0; renderRefusal for operator-required and gates-missing"
      pattern: "Claimable now"
    - from: "help.cjs COMMANDS.ledger details"
      to: "flag-spec.cjs FLAG_SPEC.ledger.subcommands + flag-guard-fixtures PROBES"
      via: "flag-guard-cli.test / flag-spec.repo.test parity"
      pattern: "'ledger submit'"
---

# TRD 83-11: Orchestration client, slice 1: lane claims, queue requests, queue and footprint reads

<objective>
Wrap core's slice-1 orchestration verbs (core WL-15 to WL-18): `claim lane:<repo> --operator <human>` and
`claim … --touches`, the requests `submit`, `withdraw`, `bump`, `pair`, and the reads `queue` and `footprint`. Render
what core decides: the operator-required refusal, the "Claimable now" section, overlap events, footprint risk classes
and CI running or overdue.

Purpose: WLC-09. The orchestration plan puts WL-15 to WL-18 in slice 1, so with 83-01 to 83-04 this TRD completes
the slice-1 client. Mark's rule (D-RO-2): no session takes the orchestrator role on its own; a human operator is
recorded on the claim. Thin client (D-WL-1, Decision 11): no footprint, overlap, lease, staleness or CI math here.
Output: fixture builders, VERBS rows, render functions, registrations, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (orchestration builders)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY (rows F1-F7)
├── work-ledger-cli.cjs                     ← MODIFY (VERBS rows)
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1, 4, 10, 11; D-RO-2, D-RO-7)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (builders, CONTRACT_ASSUMPTIONS)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (renderResult, renderRefusal, renderList)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md (VERBS shape, cmdLedgerRoute)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
Core orchestration plan (§3 roles, operator, leases, Claimable now; §4.1-4.3 queue, requests, footprint; §5 overlap
at claim and submit; §9 WL-15 to WL-18):
/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/RELEASE-ORCHESTRATION-PLAN.md

Cross-repo dependency: core WL-15 (lane keys, operator, leases), WL-16 (queue, requests), WL-17 (footprint), WL-18
(overlap). Until then every row runs against the 83-01 fake. Before Task 1, check for core's
`workledger/contract/protocol.md` in the core checkout; if it exists and names other verbs, flags or keys, follow
core and list each difference in the SUMMARY.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-11): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-11/` ($SP = your session
  scratchpad); never the real `~/.claude`, real GitHub or a real binary. Responses come from builders, never literal
  JSON.
- TDD cadence (LOCKED, playbook habit 3): one Test-list row at a time: write it, run it, record the failing exit
  code, write the least code that passes, re-run, next row. `test(83-11)` then `feat(83-11)` per task,
  `refactor(83-11)` only if something changed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs); messages name `aof-tools ledger …`.
- No LLM-generated test data: every value in the builders is written by hand below.
</context>

<embedded_context>

<codebase_examples>
VERBS row shape (83-03), one per verb:

```js
claim: { positional: 1, forwardValues: ['--reason'], forwardBools: ['--takeover'], mutating: true, needsIdentity: true },
```
FLAG_SPEC per-subcommand shape (flag-spec.cjs) and the PROBES label convention (`command subcommand` → shortest
realistic argv), e.g. `'ledger claim': ['ledger', 'claim', 'LG-1']`. A new verb adds its VERBS row, FLAG_SPEC entry,
PROBES row and help `details` line in the same commit (flag-guard-cli.test parity).

Builders follow 83-01: one overrides object, plain objects, `FIXED_NOW = '2026-12-10T17:00:00Z'`, `session(name)`
with fixed UUIDs, responses `{code, json}`.
</codebase_examples>

<anti_patterns>
- Pre-checking `lane:` claims for `--operator` in the client: core enforces D-RO-2 and the client would drift from it.
  The client renders core's refusal.
- Computing claimability from `lease_until`, CI overdue from `expected_end`, overlap from `--touches`, or blast from
  a footprint. Core sends `stale`, `ci.state`, `overlaps` and `blast`; the client prints them.
- Opening or validating the `--gates` file, or building gate evidence: forward the path; core checks it against the
  PR head.
- Splitting `--touches billing,dashboard` into two flags, or rewriting a key (`lane:eden-biz` vs
  `lane:AOCyberAI/eden-biz`): forward exactly what was typed.
- Listing `--auto` anywhere (D-RO-5; not a client flag).
- `process.exit(code)` after a write (truncates piped output): set `process.exitCode` and return.
</anti_patterns>

<error_recovery>
- 83-03's `work-ledger-cli.test.cjs` help row asserts an exact verb count: change it to "includes each 83-03 verb" in
  the same commit and name the file in the SUMMARY.
- Moving stale items into a `Claimable now` section changes `renderList` output: if an 83-02 or 83-03 row expects a
  stale item in the flat order, move that expectation into the section and record it in the SUMMARY. Live items keep
  their 83-02 line format exactly.
- help.test.cjs, flag-guard-cli.test.cjs or flag-spec.repo.test.cjs fails on parity: the VERBS row, FLAG_SPEC entry,
  PROBES row and help line for a verb land in one commit.
</error_recovery>

</embedded_context>

<gotchas>
- **Assumed core shapes** (orchestration plan §3-§5; core WL-15 to WL-18 write the real ones). Add one
  CONTRACT_ASSUMPTIONS entry per row, `source` naming the plan section:

  | Shape | Keys |
  |---|---|
  | lane claim reply | `{item, previous?}`; item = 83-01 item with `id: 'lane:<owner/repo>'`, `type: 'resource'`, `state: null`, plus `operator` (human handle or null), `last_heartbeat`, `ci` (below or null). `previous` (SessionRef) only on a takeover |
  | claim with intent footprint | `{item, overlaps: [Overlap]}`; `overlaps` may be absent (older core) |
  | Overlap | `{item, owner: SessionRef, pr: url or null, subsystems: [name], notified: [name]}` |
  | request reply (submit, withdraw, bump, pair) | `{request: {id, kind, pr, lane, by: SessionRef, at, priority?, with?, pair_kind?}, queue: {key, lane, owner: SessionRef or null, operator}, overlaps: [Overlap]}` |
  | queue | `{queue: {key, lane, owner, operator, lease_until, last_heartbeat, stale, candidates: [Candidate], batches: [id], requests: [{id, kind, pr, by, at, unanswered}]}}` |
  | Candidate | §4.1: `{ref, head, footprint, gates: {sha, commands, exit, at}, priority, depends_on, submitted_by}` |
  | footprint | `{footprint: {pr, map: {source: 'repo' or 'default', path?}, subsystems, barriers: [{name, paths}], risk: [{class, paths}], signals: [{kind, match}], cross_repo: [url], size: {files, lines}, blast}}` |
  | CI on an item | `ci: {run, state: 'running' or 'overdue', expected_end}` |
  | refusals | `operator-required` `{reason, message, key}`; `gates-missing` `{reason, message, pr, head}`; `already-owned` and `not-owner` may carry `operator` |
- **Verb table** (client flags `--session`, `--session-id`, `--json` on every verb, as in 83-03):

  | verb | positional | forwarded values | forwarded bools | mutating | needs identity |
  |---|---|---|---|---|---|
  | claim (extend the 83-03 row) | `<LG-n or key>` | --reason --operator --touches | --takeover | yes | yes |
  | submit | `<PR URL>` | --gates --priority --depends-on (repeatable) | – | yes | yes |
  | withdraw | `<PR URL>` | --reason | – | yes | yes |
  | bump | `<PR URL>` | --priority --reason | – | yes | yes |
  | pair | `<PR URL>` | --with --kind | – | yes | yes |
  | queue | `<lane>` (e.g. `AOCyberAI/eden-biz`) | – | – | no | no |
  | footprint | `<PR URL>` | – | – | no | no |
- **Exact strings** (`<pr>` = a GitHub PR URL shortened for display to `owner/repo#N`; any other ref prints as given):
  - lane claim ok: `claimed <key> (operator <op>; lease until <lease_until>)`; takeover:
    `took over <key> from <previous.name> (operator <op>; lease until <lease_until>)`.
  - operator-required: `refused (operator-required): <key> needs a human operator. Ask the human to confirm in this
    session, then run: aof-tools ledger claim <key> --operator <human>` then `Nothing was written.`
  - already-owned with operator: 83-02's line plus `, operator <op>`; its takeover hint gains `--operator <human>`.
  - gates-missing: `refused (gates-missing): <pr> has no local full-gate evidence for head <head>. Run the repo's full
    gates on that head, then submit with --gates <file>.` then `Nothing was written.`
  - overlap: `overlap: <item> (<owner.name>, <pr>) also touches <subsystems joined ", ">; notified <notified joined ", ">`
    (`<pr>` part omitted when null).
  - requests: `submitted <pr> to <lane> as <id>`, `withdrawal of <pr> requested as <id>`, `bump of <pr> to <priority>
    requested as <id>`, `pairing <pr> with <with> (<pair_kind>) requested as <id>`; each then `; orchestrator <name>
    (operator <op>) decides` or, when `queue.owner` is null, `; no orchestrator holds <lane>, so the request waits. A
    human operator can claim it: aof-tools ledger claim <queue.key> --operator <human>`.
  - Claimable now: header `Claimable now (<n>):`, then per stale item `<id> — holder <owner.name>[, operator <op>],
    last heartbeat <last_heartbeat>` and `  take over: aof-tools ledger claim <id> --takeover --reason "<why>"
    --operator <human>`. Every takeover hint names an operator (orchestration plan §3: takeover needs one).
  - CI: item line suffix ` · CI running` or ` · CI OVERDUE`; show line `ci: running, expected end <t> (<run>)` or
    `ci: OVERDUE: expected end <t> passed with no result (not passed)`.
- The client shows the footprint core computed in core's working directory: core reads the product repo's diff and
  `.aoforge/footprint.yml` from its cwd, which is aof-tools' cwd (global `--cwd` chdirs before dispatch,
  aof-tools.cjs ~line 327). The client adds no cwd logic.
- An older core (contract 1.0) answers an orchestration verb with its own error (exit 1): render `error: <message>`;
  no per-verb version gate in the client.
</gotchas>

## Test list

Outermost first. A5/B7/7E/3F/C1 = the 83-01 session UUIDs; PR URLs are hand-written
`https://github.com/AOCyberAI/eden-biz/pull/1402` (and 1405, 1410, 1411).

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- F1. `laneClaim()` → `id 'lane:AOCyberAI/eden-biz'`, `type 'resource'`, `state null`, owner `session('a5')`, operator
  `'mark'`, `lease_until '2026-12-10T17:30:00Z'`, `last_heartbeat FIXED_NOW`, `ci null`; twice → deepEqual.
- F2. `overlap()` → `{item: 'LG-405', owner: session('3f'), pr: <1405>, subsystems: ['dashboard'], notified: ['3f',
  'a5']}`; `okClaimWithOverlaps(item, [overlap()])` → `{code: 0, json: {item, overlaps}}`.
- F3. `requestAck()` → `{id: 'R-17', kind: 'submit', pr: <1402>, lane: 'AOCyberAI/eden-biz', by: session('7e'), at:
  FIXED_NOW}`; `okRequest(req, {owner: session('a5'), operator: 'mark'})` and `okRequest(req, {owner: null})` carry
  `queue.key 'lane:AOCyberAI/eden-biz'`.
- F4. `candidate()` and `queueView()` per the gotchas (candidate head and gates sha `a1b2c3d`, priority `normal`);
  overrides replace one key.
- F5. `footprintOf()` → subsystems `['billing', 'dashboard']`, no barriers or risk, size `{files: 7, lines: 212}`,
  blast 2, map source `repo`; `ciRun()` → state `running`, expected_end `2026-12-10T18:10:00Z`; `ciRun({state:
  'overdue'})`.
- F6. `refusal('operator-required', {key})`, `refusal('gates-missing', {pr, head})` and `refusal('already-owned',
  {owner: session('a5'), operator: 'mark'})` → code 3 with those keys.
- F7. CONTRACT_ASSUMPTIONS holds one entry per gotchas row, each with a `source`; the module still has no
  `Date.now`, `Math.random` or `randomUUID`.

Spawned CLI (`work-ledger-cli.lanes.test.cjs`). Lane claims and requests (Task 2):
- L1. `ledger claim lane:AOCyberAI/eden-biz --operator mark --session-id A5` (okItem(laneClaim())) → exit 0, stdout
  `claimed lane:AOCyberAI/eden-biz (operator mark; lease until 2026-12-10T17:30:00Z)`; log `claim
  lane:AOCyberAI/eden-biz --operator mark --json --session a5`.
- L2. Failure: same without `--operator`, answered `operator-required` → exit 3 with the exact claim command and
  `Nothing was written.`; the log holds that one claim and its argv has no `--operator` (the client invents none).
- L3. Wrong owner: B7 claims the lane, answered `already-owned` (owner a5, operator mark) → exit 3, stdout names `a5`
  and `operator mark`, hint has `--operator <human>`; one claim in the log.
- L4. Takeover: `claim lane:AOCyberAI/eden-biz --takeover --reason "a5 silent 40 min" --operator justind_aocyber
  --session-id B7` (reply with `previous: session('a5')`) → flags forwarded in typed order; `took over
  lane:AOCyberAI/eden-biz from a5 (operator justind_aocyber; …)`.
- L5. Intent footprint: `claim LG-402 --touches billing,dashboard --session-id 7E` with one overlap → exit 0; line 2
  is the overlap line (`… also touches dashboard; notified 3f, a5`); argv carries `--touches billing,dashboard` as one
  value.
- L6. Edge: overlaps `[]`, and a reply with no `overlaps` key → no overlap line either way.
- L7. `submit <1402> --gates $SP/83-11/gates.json --priority normal --session-id 7E` (okRequest, owner a5) → exit 0,
  `submitted AOCyberAI/eden-biz#1402 to AOCyberAI/eden-biz as R-17; orchestrator a5 (operator mark) decides`; the gates
  path is forwarded verbatim although the file does not exist (the client never opens it).
- L8. Edge: submit answered with `queue.owner: null` → the "no orchestrator holds" line with `aof-tools ledger claim
  lane:AOCyberAI/eden-biz --operator <human>`.
- L9. Submit answered with an overlap on `dashboard, billing` → the overlap line follows the submitted line.
- L10. Failure: submit answered `gates-missing` (head a1b2c3d) → exit 3, exact line + `Nothing was written.`
- L11. Failure: submit answered `offline({spooled: true})` → exit 4, `queued in the spool`.
- L12. `withdraw <1402> --reason "superseded by #1410" --session-id 7E` → `withdrawal of AOCyberAI/eden-biz#1402
  requested as R-18; …`. Wrong owner: B7 withdraws 7e's PR, answered `not-owner` (owner 7e) → exit 3 naming `7e` and
  `Nothing was written.`; one withdraw call.
- L13. `bump <1402> --priority blocker --reason "prod blocker" --session-id 7E` → `bump of AOCyberAI/eden-biz#1402 to
  blocker requested as R-19; …`.
- L14. `pair <1402> --with <1405> --kind like --session-id 7E` → `pairing AOCyberAI/eden-biz#1402 with
  AOCyberAI/eden-biz#1405 (like) requested as R-20; …`. Wrong owner: B7 pairs 7e's PR → exit 3 naming `7e`; one call.
- L15. Failure: each of submit, withdraw, bump, pair with no identity → exit 1 `no session identity`, fake log empty.
- L16. `submit <1402> --auto --session-id 7E` → exit 1 naming `--auto`, log empty.

Reads, Claimable now, CI (Task 3):
- L17. `queue AOCyberAI/eden-biz` (no identity) with three candidates in core's order (#1402 blocker 7e billing and
  dashboard; #1410 normal 7e barrier migrations; #1405 normal 3f dashboard), batches `['LG-301']`, one unanswered
  request (R-21 submit #1411 by c1) → exit 0; in order: `AOCyberAI/eden-biz: orchestrator a5 (operator mark), lease
  until …`, `Candidates (3):` with `1. AOCyberAI/eden-biz#1402 [blocker] 7e — billing, dashboard`, `2. … [normal] 7e
  — barrier: migrations (rides alone)`, `3. …`, `Open batches: LG-301`, `Unanswered requests (1):` and `R-21 submit
  AOCyberAI/eden-biz#1411 by c1 at 2026-12-10T17:00:00Z (no answer within one lease)`.
- L18. Edge: empty queue → `Candidates: none.`, `Open batches: none.`, `Unanswered requests: none.` (explicit, exit 0).
- L19. Edge: `owner: null` → header `AOCyberAI/eden-biz: no orchestrator holds this lane. A human operator can claim
  it: aof-tools ledger claim lane:AOCyberAI/eden-biz --operator <human>`.
- L20. Queue with `stale: true` → `Claimable now (1):` first, with holder a5, operator mark, last heartbeat and the
  take-over line; then the header and the rest.
- L21. `footprint <1402>` with barriers migrations, risk user (`migrations/**`) and security (`internal/auth/**`),
  signals `[{kind: 'writers', match: 'status'}]`, size 12/340, blast 6 → exit 0, lines: `footprint of
  AOCyberAI/eden-biz#1402 (map .aoforge/footprint.yml)`, `subsystems: billing, dashboard`, `barriers: migrations
  (rides alone)`, `risk: user (migrations/**); security (internal/auth/**)`, `signals: writers: status`, `cross-repo:
  none`, `size: 12 files, 340 lines; blast 6`.
- L22. Edge: default map → header `(default map: no .aoforge/footprint.yml)`; no risk → `risk: none`. Failure: core
  exit 1 `failure('not a checkout of AOCyberAI/eden-biz')` → exit 1 `error: not a checkout of AOCyberAI/eden-biz`.
- L23. `list --stale --session-id A5` with a stale task (LG-198, holder 7e, no operator, last heartbeat
  `2026-12-10T14:02:00Z`) and a stale lane claim → `Claimable now (2):`, one entry each; both take-over lines name
  `--operator <human>`; the task entry has no `operator` part.
- L24. `list --mine --session-id A5` with one stale and one live item → the Claimable section first, then the live
  item in its 83-02 line format.
- L25. `show LG-402` with `ci: ciRun()` → `ci: running, expected end 2026-12-10T18:10:00Z (<run url>)`; with
  `ciRun({state: 'overdue'})` → the OVERDUE line; stdout never contains `CI passed`.
- L26. Thin client: an item with `lease_until` before FIXED_NOW but `stale: false` (a running CI extended it in core)
  → no Claimable entry.
- L27. `ledger --help` lists submit, withdraw, bump, pair, queue and footprint, and the claim line names `--operator`
  and `--touches`; log empty.

Render units (`work-ledger-render.lanes.test.cjs`, pure, written after the CLI row that needs them):
- R1. `renderOverlaps([])` → `[]`; an ESC byte in a subsystem name prints as `?`.
- R2. `renderRefusal` for operator-required, gates-missing and already-owned with operator → the exact strings; an
  unknown orchestration reason (`lane-not-configured`) keeps 83-02's `refused (<reason>): <message>`.
- R3. `renderClaimable([])` → `[]`; `renderFootprint` with `signals` and `cross_repo` absent → `none` lines, no throw.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Orchestration fixture builders (rows F1-F7)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (playbook habit 4). Rows F1-F7 one at a time in `work-ledger-fixtures.test.cjs` (append; keep
83-01's rows). Add the builders listed in the artifacts with the default values in the Test list, all hand-written.
`laneClaim(o)` and the others compose 83-01's `item()`, `session()` and `prLink()`; they never compute times (write
`lease_until` and `expected_end` as literals). Extend CONTRACT_ASSUMPTIONS with one entry per gotchas shape row.
Do not change 83-01 defaults (`item()` gains no `operator` or `ci` key) so earlier rows stay green.
  </action>
  <verify>TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with 83-01's rows and F1-F7 passing</verify>
  <done>F1-F7 pass, 83-01 rows unchanged; commits `test(83-11): orchestration fixture builders` and `feat(83-11): orchestration fixture builders`.</done>
  <recovery>If a builder default collides with an 83-01 export name, prefix it (`orchLaneClaim`) and update the artifact list in the SUMMARY; never edit an 83-01 builder's defaults.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Lane claims with an operator, and the request verbs (rows L1-L16, R1-R2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: the spawned CLI row first (RED), then any render unit it needs (R1, R2), then the code.

1. `work-ledger-cli.cjs`: extend the `claim` VERBS row with `--operator` and `--touches`; add rows for submit,
   withdraw, bump and pair per the verb table. No new route logic: `cmdLedgerRoute` already runs, renders and sets
   the exit code.
2. `work-ledger-render.cjs`: `renderRequest(verb, json)` and `renderOverlaps(overlaps)` per the exact strings;
   `renderResult` dispatches claim (operator and takeover forms, then overlap lines) and the four request verbs;
   `renderRefusal` gains operator-required and gates-missing, and adds `, operator <op>` plus `--operator <human>` to
   already-owned when `refused.operator` is set. Sanitize every string from JSON with the existing helper.
3. Registrations in one commit with the first row that needs them: help.cjs usage and one `details` line per verb;
   FLAG_SPEC entries (forwarded flags plus `--session`, `--session-id`, `--json`); PROBES `'ledger submit': ['ledger',
   'submit', 'https://github.com/o/r/pull/1']` and the same shape for withdraw, bump (`--priority`, `blocker`) and
   pair (`--with`, a second URL).

# CRITICAL: the client never adds, removes or validates `--operator`; core decides (D-RO-2).
  </action>
  <verify>TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>L1-L16, R1 and R2 pass; 83-02 and 83-03 rows still green; help, flag-guard, flag-spec and dispatch-completeness suites green; commits test/feat (83-11).</done>
  <recovery>If the flag guard rejects a `lane:` positional, check the verb's FLAG_SPEC entry and `positional` count rather than loosening the guard; never add `anyFlags: true`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: queue and footprint reads, Claimable now, CI running/overdue (rows L17-L27, R3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time.

1. VERBS rows for queue and footprint (read-only, no identity) with their help line, FLAG_SPEC entry and PROBES row
   (`'ledger queue': ['ledger', 'queue', 'o/r']`, `'ledger footprint': ['ledger', 'footprint',
   'https://github.com/o/r/pull/1']`).
2. `renderQueue(json)`: Claimable section first when `queue.stale`, then header (or the no-orchestrator header),
   candidates numbered in core's order (`[priority]`, submitter, subsystems, `barrier: <name> (rides alone)` for each
   barrier), open batches, unanswered requests (only `unanswered: true` entries); each empty list prints `none.`
3. `renderFootprint(json)`: the seven lines; default-map header; `none` for empty or absent arrays.
4. `renderClaimable(items)`: entries for `stale === true` only, per the exact strings. `renderList` prints it first,
   then the other items exactly as 83-02 does.
5. CI: `renderItemLine` appends the suffix when `item.ci` is set; `renderShow` adds the `ci:` line. Read
   `ci.state` only; never compare times.

# CRITICAL: no Date or clock use in work-ledger-render.cjs; stale and ci.state come from core.
  </action>
  <verify>TMPDIR=$SP/83-11/tmp HOME=$SP/83-11/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>L17-L27 and R3 pass; earlier rows green; commits test/feat (83-11), `refactor(83-11)` only if something changed.</done>
  <recovery>If L24 breaks an 83-02 renderList row, apply the error_recovery rule (move only the stale expectation) and record it; never change the live-item line format.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows F1-F7, L1-L27 and R1-R3 pass; the 83-01, 83-02 and 83-03 rows still pass.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `rg -n -e "'--auto'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs ledger --help` lists the six new verbs and the claim flags.
- Full suite green (doc-refs, rename-guard, flag-spec, dispatch-completeness included).
</verification>

<success_criteria>
- Slice-1 orchestration exit test, client side (orchestration plan §9): a claim without `--operator` is refused with
  the exact next command; a lane held by another session names holder and operator; a worker's `submit` prints the
  request and who decides it; two tasks touching `dashboard` print an overlap at claim time; a long CI run never
  reads as claimable or passed.
- Every value shown comes from core's JSON; the SUMMARY lists the CONTRACT_ASSUMPTIONS added and any delta from core's
  protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md`
(include the render functions' signatures and the new VERBS rows; 83-12 and 83-10 reference them)
</output>
