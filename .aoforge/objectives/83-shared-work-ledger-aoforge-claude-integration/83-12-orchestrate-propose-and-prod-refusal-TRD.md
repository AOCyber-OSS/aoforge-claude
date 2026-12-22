---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "12"
type: tdd
wave: 5
depends_on: ["83-11", "83-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-10]
must_haves:
  truths:
    - "`aof-tools ledger orchestrate --lane K --propose` forwards to core and prints proposal P-<n>: each batch with its canonical lane, members, why they are grouped and every warning core sent (more than 5 PRs; security, UX, user risk), then the exact confirm command; nothing acts until `--confirm P-<n>`"
    - "The client prints only the warnings core sent: a 6-PR batch without a size warning gets none added; an unknown warning kind still prints"
    - "`orchestrate --lane K --confirm P-<n>` performs exactly that proposal and stops: it runs through `client.runStream` with no timeout, prints each step as it arrives and renders the final result by exit code; `proposal-stale` prints the exact re-propose command"
    - "`decide <action> <args…> [--reason T]` checks only that the action is one of accept, reject, remove, reorder, batch, eject, land, yield, and forwards the rest; a non-orchestrator's orchestrate or decide exits 3 `not-orchestrator` naming the lane holder and operator; `barrier-not-alone` names the barrier and the solo-batch command"
    - "`hold <PR> --until T` forwards a hold request; holding another session's PR exits 3 naming the owner and says nothing was written"
    - "A prod promotion core refuses (`prod-needs-approval`, from `update <LG-n> --state prod` or `--confirm`) exits 3 naming the approver logins core sends (Mark or Justin), says nothing was promoted, lists the risk warnings next to the ask and prints one wait command per approver; no client flag skips it and nothing more is sent"
    - "`claim lane:<k> --operator <human> --quote \"<words>\"` forwards `--operator-evidence prompt-digest:<sha>@<at>` when this session recorded those words, else `prompt-digest:none`, never the quote, and prints that the operator is recorded unverified; `orchestrate` without exactly one of `--propose`/`--confirm` exits 1 `orchestrate needs --propose or --confirm P-<n>`; `--auto` is refused by the flag guard"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "proposal, warning, confirm-stream, decision and v1.1 refusal builders"
      exports: [warning, proposedBatch, sixPrBatch, proposal, okProposal, confirmLines, decision, okDecision]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "proposal, warning, step, decision rendering; prod-needs-approval, not-orchestrator, proposal-stale, barrier-not-alone refusals"
      exports: [renderProposal, renderWarnings, renderStep, renderDecision]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "orchestrate, decide, hold rows; the orchestrate mode check; the decide action check; operator evidence for lane claims"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs, buildOperatorEvidence, DECIDE_ACTIONS]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs
      provides: "spawned aof-tools CLI tests for proposals, confirm, decide, hold, refusals and operator evidence"
  key_links:
    - from: "work-ledger-cli orchestrate --confirm"
      to: "work-ledger-client.runStream (83-11; no timeout)"
      via: "onLine → render.renderStep; final JSON by exit code"
      pattern: "runStream"
    - from: "work-ledger-cli claim pre-step (with --quote)"
      to: "work-ledger-prompts.findApproval (83-05)"
      via: "buildOperatorEvidence({quote, identity, env, home, now}) → --operator-evidence"
      pattern: "operator-evidence"
    - from: "work-ledger-render.renderRefusal"
      to: "refused.approvers + refused.warnings"
      via: "prod-needs-approval branch"
      pattern: "prod-needs-approval"
---

# TRD 83-12: Orchestration client, slice 2: `orchestrate --propose|--confirm`, `decide`, `hold`, prod refusal

<objective>
Wrap core's slice-2 orchestration (WL-19 to WL-22) in the v1.1 shapes of orchestration plan §12.2:
`orchestrate --lane K --propose`, `orchestrate --lane K --confirm P-<n>` (performs exactly that proposal, then stops),
`decide accept|reject|remove|reorder|batch|eject|land|yield …` and the `hold` request. Render proposals with every
warning core attaches, the v1.1 refusals (`not-orchestrator`, `proposal-stale`, `barrier-not-alone`,
`prod-needs-approval`) and attach prompt-digest evidence to a lane claim's operator confirmation.

Purpose: WLC-10. Mark's rules: the orchestrator proposes and a human disposes (D-RO-5); it never promotes to prod
without a verified `/approve` from Mark or Justin; batch size is a warning, never a cap (D-RO-4). Operator evidence is
session-direct, `verified: false`: enough to hold a role, never to approve (§12.5). Core decides; the client shows it.
Output: fixture builders, VERBS rows, render functions, the claim pre-step, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (rows G1-G6)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY
├── work-ledger-cli.cjs                     ← MODIFY
├── work-ledger-cli.orchestrate.test.cjs    ← CREATE
├── work-ledger-render.cjs                  ← MODIFY
├── work-ledger-render.orchestrate.test.cjs ← CREATE
├── help.cjs                                ← MODIFY
└── flag-spec.cjs                           ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 4, 7, 11; D-RO-1, D-RO-4, D-RO-5, D-RO-6)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md (runStream, renderQueue, renderRequest, builders, VERBS rows)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-SUMMARY.md (recordPrompt, findApproval API and verdict)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
Core orchestration plan §4.4, §5, §6, §9 (WL-19 to WL-22), §12.1-12.8:
/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/RELEASE-ORCHESTRATION-PLAN.md

Cross-repo dependency: core WL-19 (composer, warnings), WL-20 (propose and confirm), WL-21/WL-22 (core-side). Until
then every row runs against the 83-01 fake. Before Task 1, check core's `workledger/contract/protocol.md`; where it
differs, follow core and list each difference in the SUMMARY.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-12): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-12/`; prompt digests seeded
  with 83-05 `recordPrompt` into the sandbox; never the real `~/.claude`, real GitHub or a real binary. Responses come
  from builders, never literal JSON.
- TDD cadence (LOCKED, playbook habit 3): one row at a time, RED (exit code recorded) then GREEN; `test(83-12)` then
  `feat(83-12)` per task, `refactor(83-12)` only if something changed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
83-07's approve pre-step is the model for the claim and decide pre-steps: validate client-only input in
`cmdLedgerRoute` before `client.run`, then forward. `findApproval({sessionId, quote, env, home, now})` (83-05) returns
`{matched: true, sha, at}` or `{matched: false, reason}`; the route passes the real clock as `now`; render stays
clock-free. 83-11's streamed route (`stream: true` VERBS rows → `runStream` with `onLine`) is reused for `--confirm`.
</codebase_examples>

<anti_patterns>
- Computing or dropping a warning, or regrouping core's batches; the header's PR count is display only.
- A timeout on `--confirm` (it cuts branches, runs gates through heavy and watches CI before it stops).
- Validating `decide` arguments beyond the action word (core owns them).
- Opening a wait, retrying, or sending any other verb after `prod-needs-approval`.
- Any flag that marks a promotion approved (`--approved`, `--verified`, `--force`) or `--auto`: none is listed.
- Forwarding the `--quote` text or writing it anywhere.
</anti_patterns>

<error_recovery>
- 83-11's help row asserts an exact verb count: change it to inclusion in the same commit; name it in the SUMMARY.
- 83-05's `findApproval` signature differs: adapt `buildOperatorEvidence` only; the forwarded flag and labels stay.
- A plain `not-owner` refusal (tasks, `hold`) keeps 83-02's wording; the lane wording is for `not-orchestrator` only.
</error_recovery>

</embedded_context>

<gotchas>
- **Assumed core shapes** (orchestration plan §12.2; one CONTRACT_ASSUMPTIONS entry per row):

  | Shape | Keys |
  |---|---|
  | proposal | `{proposal: {id: 'P-<n>', lanes: [canonical key], mode: 'propose', batches: [ProposedBatch], unanswered: [id]}}` |
  | ProposedBatch | `{lane, grouping: 'same-subsystem' or 'barrier' or 'disjoint', subsystems, barrier: name or null, members: [{pr, owner: SessionRef or null, head}], warnings: [Warning]}` |
  | Warning | `{kind: 'size' or 'security' or 'ux' or 'user' (others possible), message, paths}` |
  | confirm stream | JSON lines `{step: {at, text}}`, then a final `{confirmed: {proposal, batches: [LG-n], summary}}` (exit 0) or a refusal line (exit 3) |
  | decide | `decide accept or reject or remove <PR-URL> [--reason T]`, `decide reorder <PR-URL> --to <n>`, `decide batch <PR-URL>...`, `decide eject <batch LG-n> <PR-URL> --reason T`, `decide land <batch LG-n>`, `decide yield <batch LG-n> --reason T` → `{decision: {id: 'D-<n>', action, refs: [ref], reason?}, item?}` (the coordinator's resolution; core adopts these argument shapes) |
  | hold | `hold <PR-URL> --until T` → 83-11's request reply with `kind: 'hold'`, `until` |
  | refusals | `not-orchestrator` `{key, owner: SessionRef, operator}`; `proposal-stale` `{proposal, lane, message}`; `barrier-not-alone` `{pr, barrier}`; `prod-needs-approval` `{item, scope, approvers: [login], warnings: [Warning]}` |
  | operator evidence | claim flag `--operator-evidence prompt-digest:<sha>@<at>` or `prompt-digest:none`: **UNCONFIRMED** (core has not named this flag; recorded with `status: 'UNCONFIRMED'`) |
- **Verb table** (client flags `--session`, `--session-id`, `--json` on every verb):

  | verb | positional | forwarded values | forwarded bools | mutating | needs identity |
  |---|---|---|---|---|---|
  | orchestrate | – | --lane (repeatable) --confirm | --propose | yes | yes |
  | decide | `<action> <args…>` | --reason --to | – | yes | yes |
  | hold | `<PR URL>` | --until | – | yes | yes |
  | claim (extend 83-11) | as 83-11 | as 83-11, plus client-only `--quote` | as 83-11 | yes | yes |
- **Client-side checks** (before identity and discovery; exit 1, nothing spawned): `orchestrate` needs exactly one of
  `--propose` and `--confirm` → `orchestrate needs --propose or --confirm P-<n>`; `decide` needs an action in
  `DECIDE_ACTIONS` → `decide needs one of: accept, reject, remove, reorder, batch, eject, land, yield`; `--quote`
  without `--operator` → `--quote records the operator's confirmation; it needs --operator <human>`. `--confirm` runs
  through `runStream`; `--propose` through `run`.
- **Exact strings** (`<pr>` = `owner/repo#N` for display; commands use the URL or key exactly as core sent it):
  - Proposal: `proposal <id> for <lanes ", "> (propose: nothing acts until you confirm)`; per batch `batch <n>[ (<lane>)
    when more than one lane]: <grouping>, <k> PR(s)` with grouping `same subsystem (<subsystems>)`, `barrier <barrier>,
    rides alone` or `disjoint`; `  <pr> <owner.name or (unclaimed)>` per member; `  WARNING <label>: <message>` per
    warning (labels `size`, `security`, `UX`, `user risk`, else the raw kind); then `unanswered requests: <ids>` when
    any; then `confirm: aof-tools ledger orchestrate --lane <lane> [--lane …] --confirm <id>`. Empty: `proposal <id>
    for <lanes>: nothing to batch.`
  - Confirm: `step <at>: <text>` per step; `confirmed <proposal>: batches <ids ", ">; <summary>`.
  - Decision: `decided <action> <refs ", "> (<id>)`, plus `: batch <item.id>` when an item comes back.
  - Hold: `hold of <pr> until <until> requested as <id>` then 83-11's "who decides" tail.
  - not-orchestrator: `refused (not-orchestrator): <key> is orchestrated by <owner.name> (<harness>, <human>), operator
    <op>; this session is <me>. Send a request instead (aof-tools ledger submit|withdraw|bump|pair|hold).`
  - proposal-stale: `refused (proposal-stale): <proposal> is out of date: <message>. Re-propose: aof-tools ledger
    orchestrate --lane <lane> --propose`
  - barrier-not-alone: `refused (barrier-not-alone): <pr> hits barrier <barrier> and rides alone. Cut it by itself:
    aof-tools ledger decide batch <pr URL>`
  - prod-needs-approval: `refused (prod-needs-approval): prod for <item> needs a verified /approve from <approvers "
    or ">, posted from their own GitHub login on the ledger issue. Nothing was promoted.`; then `risk warnings for this
    release: <label> (<message>); …` or `… none recorded`; then one `ask: aof-tools ledger wait <item> --on <approver>
    --scope '<scope>'` per approver (no approvers → `an approver (see approvers in ledger.json)` and one `--on
    <approver>` line).
  - Refusals other than prod-needs-approval end with `Nothing was written.`
  - Operator evidence: after the claim lines, `operator confirmation recorded UNVERIFIED (prompt digest from this
    session)` or `operator confirmation recorded UNVERIFIED: <reason>`. Without `--quote`, 83-11's argv and output are
    unchanged.
</gotchas>

## Test list

Outermost first. A5/B7/7E = 83-01 session UUIDs; PR URLs hand-written (`…/eden-biz/pull/1402`, 1405, 1410, 1411, 1420
to 1425).

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- G1. `warning('size')` → `{kind: 'size', message: '6 PRs in one batch (warn above 5)', paths: []}`; security →
  `internal/auth/**`; ux → `web/**`; user → `migrations/**`.
- G2. `proposedBatch()` → lane `lane:AOCyberAI/eden-biz@main`, same-subsystem dashboard, #1402 (7e), #1405 (3f), no
  warnings; `sixPrBatch()` → disjoint, six literal members #1420-#1425 (7e, 3f, c1, 7e, 3f, c1), warnings `[]`.
- G3. `proposal()` → `{id: 'P-7', lanes: ['lane:AOCyberAI/eden-biz@main'], mode: 'propose', batches:
  [proposedBatch()], unanswered: []}`; `confirmLines()` → 83-11 `streamLines` of two steps (`cut batch branch rc/P-7-1
  from origin/main` at FIXED_NOW; `full gates passed through heavy` at `2026-12-10T17:40:00Z`) and `{confirmed:
  {proposal: 'P-7', batches: ['LG-301', 'LG-302'], summary: 'LG-301 landed; LG-302 in CI'}}`.
- G4. `decision()` → `{id: 'D-31', action: 'accept', refs: [<1402>]}`; `okDecision(d, item?)`.
- G5. `refusal('prod-needs-approval', {item: 'LG-301', scope: 'prod LG-301', approvers: ['mark_aocyber',
  'justind_aocyber'], warnings: [warning('security'), warning('user')]})`; `refusal('not-orchestrator', {key:
  'lane:AOCyberAI/eden-biz@main', owner: session('a5'), operator: 'mark'})`; `refusal('proposal-stale', {proposal:
  'P-7', lane: 'lane:AOCyberAI/eden-biz@main', message: 'main moved: 3 files in billing'})`;
  `refusal('barrier-not-alone', {pr: <1410>, barrier: 'migrations'})`.
- G6. CONTRACT_ASSUMPTIONS gains one entry per gotchas row (the decide entry lists the eight argument shapes; the
  operator-evidence entry has `status: 'UNCONFIRMED'`); builders twice → deepEqual; no clock or random calls.

Orchestrate and prod refusal (Task 2, `work-ledger-cli.orchestrate.test.cjs`):
- O1. `orchestrate --lane eden-biz --propose --session-id A5`, two batches (same subsystem; barrier migrations #1410 with
  `warning('user')`) → exit 0; exact lines ending `confirm: aof-tools ledger orchestrate --lane
  lane:AOCyberAI/eden-biz@main --confirm P-7`; log `orchestrate --lane eden-biz --propose --json --session a5`.
- O2. A six-PR batch with `warning('size')` and `warning('security')` → both WARNING lines; exit 0.
- O3. Edge: ux → `WARNING UX: web/**`; kind `perf` → `WARNING perf: <message>`.
- O4. Thin client: `sixPrBatch()` with no warnings → `6 PRs` and no WARNING line.
- O5. Multi-lane (D-RO-1): three `--lane` flags forwarded in order; header, batch lanes and the confirm line use the
  canonical keys from `proposal.lanes`.
- O6. Edge: no batches → `proposal P-8 for lane:AOCyberAI/eden-biz@main: nothing to batch.`, exit 0.
- O7. `orchestrate --lane eden-biz --confirm P-7 --session-id A5` answered `confirmLines()` → exit 0; two `step` lines,
  then `confirmed P-7: batches LG-301, LG-302; LG-301 landed; LG-302 in CI`; one orchestrate call.
- O8. No timeout: `slow(confirmLines(), 2000)` with `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` → exit 0 with every line.
- O9. Failure: `--confirm P-7` answered `proposal-stale` → exit 3, `… Re-propose: aof-tools ledger orchestrate --lane
  lane:AOCyberAI/eden-biz@main --propose`, `Nothing was written.`
- O10. Failure: neither mode, and both `--propose` and `--confirm P-7` → exit 1 `orchestrate needs --propose or
  --confirm P-<n>`; fake log empty.
- O11. Wrong owner: B7 `--propose` answered `not-orchestrator` → exit 3 naming `a5`, `operator mark`, `this session is
  b7`, `Nothing was written.`; one call. The same refusal carrying unknown nested keys (`{extra: {a: [1]}}`) prints the
  same line and never `[object Object]`.
- O12. A5 `update LG-301 --state prod --session-id A5` answered `prod-needs-approval` → exit 3; `… from mark_aocyber or
  justind_aocyber, … Nothing was promoted.`, `risk warnings for this release: security (internal/auth/**); user risk
  (migrations/**)`, `ask: … --on mark_aocyber --scope 'prod LG-301'` and the same for `justind_aocyber`; the log holds
  exactly one `update` call (no wait, no retry).
- O13. `--confirm P-7` streaming a final `prod-needs-approval` line with `warnings: []` (exit 3) → `risk warnings for
  this release: none recorded`.
- O14. No bypass: `update LG-301 --state prod --approved`, `… --verified` and `orchestrate --lane eden-biz --propose
  --auto` → exit 1 naming the flag; log empty.
- O15. Failures: `--propose` answered `offline({spooled: false})` → exit 4; orchestrate with no identity → exit 1, log
  empty.
- U1. (`work-ledger-render.orchestrate.test.cjs`) `renderProposal`: each grouping label; `owner: null` → `(unclaimed)`;
  ESC → `?`. `renderWarnings([])` → `[]`; the four labels; unknown kind passes through.
- U2. `prod-needs-approval` with one approver → `from mark_aocyber`; none → `an approver (see approvers in
  ledger.json)`; `not-orchestrator` and `proposal-stale` exact strings; plain `not-owner` keeps 83-02's wording.

Decide, hold, barrier, operator evidence (Task 3):
- D1. Forwarding, one test per action (A5, answered `okDecision`): `decide accept <1402>`; `decide reject <1411>
  --reason "no gate evidence"`; `decide remove <1402>`; `decide reorder <1405> --to 1`; `decide batch <1402> <1405>`
  (reply item batch LG-303 → `… (D-34): batch LG-303`); `decide eject LG-301 <1402> --reason "red on billing"`; `decide
  land LG-301`; `decide yield LG-301 --reason "prod blocker #1381 first"` → each argv is `decide <action> <args in typed
  order> --json --session a5`; output `decided <action> <refs> (<id>)`.
- D2. Failure: `decide` alone and `decide approve <1402>` → exit 1 listing the eight actions, log empty; `decide reorder
  <1405> --position 1` → exit 1 naming `--position`.
- D3. Wrong owner: B7 runs each of the eight actions, answered `not-orchestrator` → each exit 3 naming `a5` and
  `operator mark`; one call each.
- D4. Failure: A5 `decide batch <1402> <1410>` answered `barrier-not-alone` → exit 3, `… AOCyberAI/eden-biz#1410 hits
  barrier migrations and rides alone. Cut it by itself: aof-tools ledger decide batch
  https://github.com/AOCyberAI/eden-biz/pull/1410`, `Nothing was written.`
- D5. `hold <1402> --until "after #1381 lands" --session-id 7E` → `hold of AOCyberAI/eden-biz#1402 until after #1381
  lands requested as R-22; orchestrator a5 (operator mark) decides`. Wrong owner: B7 holds 7e's PR, answered
  `not-owner` (owner 7e) → exit 3 naming `7e`, `Nothing was written.`; one call. No identity → exit 1, log empty.
- D6. Operator evidence, matched: seed `recordPrompt({sessionId: A5, prompt: 'Yes. You run the eden-biz lane
  today.'})`; `claim lane:eden-biz --operator mark --quote "You run the eden-biz lane today." --session-id A5` → argv
  has `--operator mark` and `--operator-evidence prompt-digest:<sha>@<at>`, never the quote; stdout adds `operator
  confirmation recorded UNVERIFIED (prompt digest from this session)`.
- D7. Wrong session: the prompt recorded only for B7 → `--operator-evidence prompt-digest:none`; stdout ends `…
  UNVERIFIED: no-recorded-prompt`.
- D8. Failure: `--quote` without `--operator` → exit 1, log empty; no `--quote` → argv exactly as 83-11 row L1.
- D9. `ledger --help` lists orchestrate, decide and hold; the decide line names the eight actions.
- U3. `renderDecision` with and without `item`; `barrier-not-alone` exact string.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Proposal, confirm-stream, decision and v1.1 refusal builders (rows G1-G6)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Fixtures before behavior. Rows G1-G6 one at a time, appended. Builders compose 83-01's and 83-11's builders;
`sixPrBatch()` lists its six members as literals; `confirmLines()` uses 83-11's `streamLines`. Extend
CONTRACT_ASSUMPTIONS per the gotchas table, the operator-evidence entry with `status: 'UNCONFIRMED'`.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with all earlier rows and G1-G6 passing</verify>
  <done>G1-G6 pass; earlier fixture rows unchanged; commits `test(83-12): proposal and decision builders` and `feat(83-12): proposal and decision builders`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: orchestrate --propose/--confirm, proposal warnings, not-orchestrator, proposal-stale, prod-needs-approval (rows O1-O15, U1-U2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: spawned row (RED), then the render unit, then code.

1. `orchestrate` VERBS row; the mode check in `cmdLedgerRoute`; `--propose` → `client.run`, `--confirm` →
   `client.runStream` with `onLine` → `renderStep` for step lines, the final line rendered by exit code.
2. `renderProposal`, `renderWarnings`, `renderStep`; `renderResult('orchestrate')` for `proposal` and `confirmed`.
3. `renderRefusal` gains not-orchestrator, proposal-stale and prod-needs-approval per the exact strings; unknown keys
   in any refusal are ignored.
4. Registrations: help usage and `details` (orchestrate: "--propose, or --confirm P-<n>: performs that proposal, then
   stops; run it in the background"); FLAG_SPEC (no `--auto`); PROBES `'ledger orchestrate': ['ledger', 'orchestrate',
   '--lane', 'o/r', '--propose']`.

# CRITICAL: print core's warnings and groupings as sent; no timeout on --confirm.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>O1-O15, U1 and U2 pass; 83-03 and 83-11 rows still green; commits test/feat (83-12).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: decide, hold, barrier-not-alone and operator-confirmation evidence (rows D1-D9, U3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
One row at a time.

1. `decide` VERBS row and the exported `DECIDE_ACTIONS`; the action check before identity; everything after the
   action is forwarded in typed order. `hold` VERBS row (83-11's `renderRequest` with kind `hold`).
2. `renderDecision`; `barrier-not-alone` in `renderRefusal`.
3. Claim pre-step: with `--quote`, require `--operator`; resolve identity; `buildOperatorEvidence({quote, identity,
   env, home, now: new Date()})` calls `findApproval` and returns `['--operator-evidence', 'prompt-digest:<sha>@<at>' or
   'prompt-digest:none']` plus the label; strip `--quote`; print the label after core answers 0.
4. Registrations: FLAG_SPEC `decide: {values: ['--reason', '--to', …client flags]}`, `hold: {values: ['--until', …]}`,
   `--quote` on `ledger claim` only; help lines; PROBES `'ledger decide': ['ledger', 'decide', 'accept',
   'https://github.com/o/r/pull/1']`, `'ledger hold': ['ledger', 'hold', 'https://github.com/o/r/pull/1', '--until',
   't']`.

# CRITICAL: the evidence never makes anything verified; core records it unverified (§12.5).
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>D1-D9 and U3 pass; 83-11 row L1 unchanged; commits test/feat (83-12), `refactor(83-12)` only if something changed.</done>
  <recovery>If 83-05's verdict is HARNESS_CAN_DISTINGUISH false, row D6 seeds nothing: assert `prompt-digest:none` with reason `harness-cannot-distinguish` and record the verdict in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows G1-G6, O1-O15, D1-D9 and U1-U3 pass; 83-01, 83-02, 83-03 and 83-11 rows still pass.
- `rg -n -e "'--auto'" -e "'--approved'" -e "'--verified'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs ledger orchestrate --lane o/r` exits 1 with the mode message.
- Full suite green.
</verification>

<success_criteria>
- Slice-2 orchestration, client side: a proposal shows every batch, member, grouping and warning core sent and the
  exact confirm command; `--confirm` runs to the end without a client timeout; a non-orchestrator's decide is refused
  naming the lane holder and operator; a prod promotion without a verified `/approve` from Mark or Justin is refused,
  nothing is promoted, and the warnings sit next to the ask.
- The SUMMARY lists the CONTRACT_ASSUMPTIONS added (decide argument shapes; UNCONFIRMED operator evidence) and any
  delta from core's protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md`
(include the new verbs, DECIDE_ACTIONS, render functions and buildOperatorEvidence; 83-07 and 83-10 reference them)
</output>
