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
    - "`aof-tools ledger orchestrate --lane <repo> --propose` forwards to core and prints each proposed batch with its lane, members, why they are grouped and every warning core sent (more than 5 PRs; security, UX, user risk), then the exact confirm command; nothing acts until `--confirm <proposal>`"
    - "The client prints only the warnings core sent: a 6-PR batch with no size warning from core gets none added, and a warning of an unknown kind still prints"
    - "A non-orchestrator's `orchestrate`, `batch`, `reorder` or `eject` exits 3 naming the lane holder and operator; one call reaches core and nothing else is sent"
    - "A prod promotion core refuses for lack of a verified approval (`update <LG-n> --state prod`, or `orchestrate --confirm`) exits 3 saying it needs a verified /approve from the approvers core names (Mark or Justin), that nothing was promoted, lists the release's risk warnings next to the ask and prints the wait commands; no client flag can skip it and the client sends nothing more"
    - "`claim lane:<repo> --operator <human> --quote \"<words>\"` forwards `--operator-evidence prompt-digest:<sha>@<at>` when this session recorded those words, else `prompt-digest:none`, never the quote, and prints that the operator is recorded unverified"
    - "`orchestrate` without exactly one of `--propose` or `--confirm` exits 1 before anything is spawned (the acting loop is core's process, never a Bash-tool call), and `--auto` is refused by the flag guard"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "proposal, warning, confirmation and approval-required builders"
      exports: [warning, proposedBatch, sixPrBatch, proposal, okProposal, okConfirmed]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "proposal and warning rendering, the approval-required refusal, lane-holder not-owner wording"
      exports: [renderProposal, renderWarnings]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "orchestrate, batch, reorder, eject rows; the orchestrate mode check; operator evidence for lane claims"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs, buildOperatorEvidence]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs
      provides: "spawned aof-tools CLI tests for proposals, decisions, wrong-owner refusals, prod refusal, operator evidence"
  key_links:
    - from: "work-ledger-cli claim pre-step (with --quote)"
      to: "work-ledger-prompts.findApproval (83-05)"
      via: "buildOperatorEvidence({quote, identity, env, home, now}) → --operator-evidence prompt-digest:<sha>@<at> | prompt-digest:none"
      pattern: "operator-evidence"
    - from: "work-ledger-render.renderResult('orchestrate')"
      to: "renderProposal + renderWarnings"
      via: "code 0 with json.proposal or json.confirmed"
      pattern: "renderProposal"
    - from: "work-ledger-render.renderRefusal"
      to: "refused.approvers + refused.warnings"
      via: "approval-required branch"
      pattern: "approval-required"
---

# TRD 83-12: Orchestration client, slice 2: `orchestrate --propose`, decisions, prod-promotion refusal

<objective>
Wrap core's slice-2 orchestration (core WL-19 to WL-22): `orchestrate --lane <repo> --propose` and `--confirm
<proposal>`, plus the orchestrator's decisions `batch`, `reorder` and `eject`. Render a batch proposal with every
warning core attaches (more than 5 PRs; security, UX and high-user-risk changes), the lane holder on a
non-orchestrator's refusal, and core's prod-promotion refusal. Attach prompt-digest evidence to a lane claim's
operator confirmation.

Purpose: WLC-10. Mark's rules: the orchestrator proposes and a human disposes (D-RO-5, `--propose` until slice 2 is
proven); it never promotes to prod without a verified `/approve` from Mark or Justin; batch size is a warning, never
a cap (D-RO-4). The client shows those decisions; core makes them (D-WL-1, Decision 11).
Output: fixture builders, VERBS rows, render functions, the operator-evidence pre-step, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (proposal builders)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY (rows G1-G5)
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md (VERBS rows, renderQueue, renderRefusal changes, builders)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-SUMMARY.md (recordPrompt, findApproval API and verdict)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
Core orchestration plan (§4.4 batch policy and risk warnings; §5 grouping; §6 the local orchestrator, propose, never
prod without a human; §9 WL-19 to WL-22; §11):
/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/RELEASE-ORCHESTRATION-PLAN.md

Cross-repo dependency: core WL-19 (composer and warnings), WL-20 (`orchestrate --propose`), WL-21/WL-22 (base delta,
merge queue; core-side only). Until then every row runs against the 83-01 fake. Before Task 1, check core's
`workledger/contract/protocol.md`; if it names other verbs or flags (for example a different confirm mechanism),
follow core and list each difference in the SUMMARY.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-12): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-12/`; prompt digests seeded
  with 83-05 `recordPrompt` into the sandbox state dir; never the real `~/.claude`, real GitHub or a real binary.
  Responses come from builders, never literal JSON.
- TDD cadence (LOCKED, playbook habit 3): one Test-list row at a time, RED (exit code recorded) then GREEN;
  `test(83-12)` then `feat(83-12)` per task, `refactor(83-12)` only if something changed. Never push, tag or open a
  PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
83-07's approve pre-step is the model for the claim pre-step: validate client-only flags in `cmdLedgerRoute` before
`client.run`, strip them, add the derived flag, and keep the pure builder exported for unit rows:

```js
// 83-07: buildApproveArgs({forward, quote, identity, canDistinguish}) → forwarded args, never '--verified'
// here:  buildOperatorEvidence({quote, identity, env, home, now}) → ['--operator-evidence', 'prompt-digest:<sha>@<at>' | 'prompt-digest:none']
```
`findApproval({sessionId, quote, env, home, now})` (83-05) returns `{matched: true, sha, at}` or `{matched: false,
reason}`; reasons `no-session-id`, `no-recorded-prompt`, `not-whole-sentence`, `harness-cannot-distinguish`. The
route passes the real clock as `now` (as 83-07's preflight does); render stays clock-free.
</codebase_examples>

<anti_patterns>
- Computing a warning (counting members against 5, matching paths against risk globs) or regrouping core's batches.
  Print `batch.warnings` as sent; the header's PR count is display only.
- Running core's acting loop through the client: `orchestrate` without `--propose` or `--confirm` would block the Bash
  tool for an hour of gates and CI. The client refuses it with a usage message.
- Opening a wait, retrying, or sending any other verb after an `approval-required` refusal: print the ask; the
  orchestrator or human decides.
- Any client flag that marks a promotion approved (`--approved`, `--verified`, `--force`): none is listed, so the
  flag guard refuses them.
- Forwarding the `--quote` text to core or writing it anywhere.
</anti_patterns>

<error_recovery>
- 83-11's help row asserts an exact verb count: change it to inclusion in the same commit and name it in the SUMMARY.
- 83-05's `findApproval` signature differs from the one above: adapt `buildOperatorEvidence` only; the forwarded flag
  and the rendered labels stay as listed.
- A not-owner refusal without `key` or `operator` (task items) must keep 83-02's exact wording: add the lane wording
  only when `refused.key` starts with `lane:`.
</error_recovery>

</embedded_context>

<gotchas>
- **Assumed core shapes** (orchestration plan §4.4-§6; core WL-19/WL-20 write the real ones). One
  CONTRACT_ASSUMPTIONS entry per row:

  | Shape | Keys |
  |---|---|
  | proposal | `{proposal: {id, lanes: [repo], mode: 'propose', batches: [ProposedBatch], unanswered: [request id]}}` |
  | ProposedBatch | `{lane, grouping: 'same-subsystem' or 'barrier' or 'disjoint', subsystems: [name], barrier: name or null, members: [{pr, owner: SessionRef or null, head}], warnings: [Warning]}` |
  | Warning | `{kind: 'size' or 'security' or 'ux' or 'user' (others possible), message, paths: [glob]}` |
  | confirm | `orchestrate --lane <repo> --confirm <id>` → `{confirmed: {proposal, batches: [LG-n], next}}`; returns after recording; core's acting loop runs as its own process |
  | decisions | `batch --lane <repo> <pr>…` → `{item}` (a batch item whose `links` are the members); `reorder --lane <repo> <pr> --to <n>` → `{queue}` (83-11 shape); `eject <batch LG-n> <pr> --reason T` → `{item}` |
  | lane-holder refusal | `not-owner` `{reason, message, key: 'lane:<repo>', owner: SessionRef, operator}` |
  | approval-required | exit 3 `{refused: {reason, message, item, scope, approvers: [handle], warnings: [Warning]}}` |
  | operator evidence | claim flag `--operator-evidence prompt-digest:<sha>@<at>` or `prompt-digest:none` (recorded unverified, like session-direct) |
- **Verb table** (client flags `--session`, `--session-id`, `--json` on every verb):

  | verb | positional | forwarded values | forwarded bools | mutating | needs identity |
  |---|---|---|---|---|---|
  | orchestrate | – | --lane (repeatable) --confirm | --propose | yes | yes |
  | batch | `<PR URL>…` (one or more) | --lane | – | yes | yes |
  | reorder | `<PR URL>` | --lane --to | – | yes | yes |
  | eject | `<batch LG-n> <PR URL>` | --reason | – | yes | yes |
  | claim (extend) | as 83-11 | as 83-11, plus client-only `--quote` | as 83-11 | yes | yes |
- **orchestrate mode check** (client-side, before identity and discovery): exactly one of `--propose` and
  `--confirm`; else exit 1 `orchestrate needs --propose or --confirm <proposal>; the acting loop is core's: run
  aoforge-ledger orchestrate yourself`, nothing spawned. `--lane` is not checked (core refuses a missing lane).
- **Exact strings** (`<pr>` shortened to `owner/repo#N` as in 83-11):
  - Proposal header: `proposal <id> for <lanes joined ", "> (propose: nothing acts until you confirm)`.
  - Batch line: `batch <n>[ (<lane>) when more than one lane]: <grouping>, <k> PR(s)` where grouping is `same
    subsystem (<subsystems joined ", ">)`, `barrier <barrier>, rides alone` or `disjoint`; then `  <pr> <owner.name or
    (unclaimed)>` per member; then `  WARNING <label>: <message>` per warning, label `size`, `security`, `UX`, `user
    risk`, or the raw kind for any other.
  - Trailer: `unanswered requests: <ids>` when any, then `confirm: aof-tools ledger orchestrate --lane <lane>
    [--lane …] --confirm <id>`.
  - Empty proposal: `proposal <id> for <lanes>: nothing to batch.` (exit 0).
  - Confirmed: `confirmed <proposal>: batches <ids joined ", ">; <next>`.
  - Decisions: `cut batch <id>: <member prs joined ", ">`, `reorder recorded` + the 83-11 queue render, `ejected <pr>
    from <batch>`.
  - Lane-holder not-owner: `refused (not-owner): <lane> is orchestrated by <owner.name> (<harness>, <human>), operator
    <op>; this session is <me>. Send a request instead (aof-tools ledger submit|withdraw|bump|pair).` then `Nothing was
    written.`
  - approval-required: `refused (approval-required): prod for <item> needs a verified /approve from <approvers joined
    " or ">, posted from their own GitHub login on the ledger issue. Nothing was promoted.`; then `risk warnings for
    this release: <label> (<message>); …` or `risk warnings for this release: none recorded`; then one line per
    approver `ask: aof-tools ledger wait <item> --on <approver> --scope '<scope>'`. No approvers in the JSON → `an
    approver (see approvers in ledger.json)` and a single `--on <approver>` line.
  - Operator evidence: after the claim line, `operator confirmation recorded UNVERIFIED (prompt digest from this
    session)` when matched, else `operator confirmation recorded UNVERIFIED: <reason>`. Without `--quote` the 83-11
    output is unchanged and nothing is added to the argv.
- `--quote` without `--operator` → exit 1 `--quote records the operator's confirmation; it needs --operator <human>`,
  nothing spawned.
</gotchas>

## Test list

Outermost first. A5/B7/7E = 83-01 session UUIDs; PR URLs hand-written (`…/eden-biz/pull/1402`, 1405, 1410, and 1420
to 1425 for the six-PR batch).

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- G1. `warning('size')` → `{kind: 'size', message: '6 PRs in one batch (warn above 5)', paths: []}`; `warning('security')`
  → message `internal/auth/**`; `warning('ux')` → `web/**`; `warning('user')` → `migrations/**`.
- G2. `proposedBatch()` → same-subsystem `dashboard`, members #1402 (7e) and #1405 (3f), no warnings;
  `sixPrBatch()` → disjoint, six literal members #1420 to #1425 (owners 7e, 3f, c1, 7e, 3f, c1), warnings `[]`.
- G3. `proposal()` → `{id: 'P-7', lanes: ['AOCyberAI/eden-biz'], mode: 'propose', batches: [proposedBatch()],
  unanswered: []}`; `okProposal(p)`; `okConfirmed()` → `{confirmed: {proposal: 'P-7', batches: ['LG-301', 'LG-302'],
  next: 'cutting batch branches; gates run through heavy'}}`.
- G4. `refusal('approval-required', {item: 'LG-301', scope: 'prod LG-301', approvers: ['mark', 'justind_aocyber'],
  warnings: [warning('security'), warning('user')]})` and `refusal('not-owner', {key: 'lane:AOCyberAI/eden-biz',
  owner: session('a5'), operator: 'mark'})` → code 3 with those keys.
- G5. CONTRACT_ASSUMPTIONS gains one entry per gotchas row; builders twice → deepEqual; no clock or random calls.

Spawned CLI (`work-ledger-cli.orchestrate.test.cjs`). Proposals and decisions (Task 2):
- O1. `orchestrate --lane AOCyberAI/eden-biz --propose --session-id A5`, proposal with batch 1 (same subsystem
  dashboard, two PRs) and batch 2 (barrier migrations, #1410, warning user) → exit 0; exact lines in order, ending
  `confirm: aof-tools ledger orchestrate --lane AOCyberAI/eden-biz --confirm P-7`; log `orchestrate --lane
  AOCyberAI/eden-biz --propose --json --session a5`.
- O2. A six-PR disjoint batch carrying `warning('size')` and `warning('security')` → both WARNING lines under that
  batch; exit 0 (warnings never block).
- O3. Edge: `warning('ux')` prints `WARNING UX: web/**`; a warning of kind `perf` prints `WARNING perf: <message>`.
- O4. Thin client: `sixPrBatch()` with `warnings: []` → `6 PRs` in the header and no WARNING line.
- O5. Multi-lane (D-RO-1): `--lane AOCyberAI/eden-biz --lane AOCyberAI/aodex --lane AOCyberAI/aocore` forwarded in that
  order; header lists the three lanes; each batch line names its lane; the confirm line repeats the three `--lane`s.
- O6. Edge: proposal with no batches → `proposal P-8 for AOCyberAI/eden-biz: nothing to batch.`, exit 0.
- O7. `orchestrate --lane AOCyberAI/eden-biz --confirm P-7 --session-id A5` (okConfirmed) → `confirmed P-7: batches
  LG-301, LG-302; cutting batch branches; gates run through heavy`.
- O8. Failure: `orchestrate --lane AOCyberAI/eden-biz` with neither mode, and with both `--propose` and `--confirm P-7`
  → exit 1 with the mode message; fake log empty (no `version` either).
- O9. Wrong owner: B7 `orchestrate --lane AOCyberAI/eden-biz --propose`, answered the lane-holder `not-owner` → exit 3,
  stdout names `a5`, `operator mark`, `this session is b7` and `Nothing was written.`; one call.
- O10. Wrong owner: B7 `batch --lane AOCyberAI/eden-biz <1402> <1405>`, B7 `reorder --lane AOCyberAI/eden-biz <1405>
  --to 1` and B7 `eject LG-301 <1402> --reason "red on billing"` → each exit 3 naming `a5` and `operator mark`; one call
  each.
- O11. Holder: A5 `batch …` → `cut batch LG-303: AOCyberAI/eden-biz#1402, AOCyberAI/eden-biz#1405` (from the item's
  links); A5 `reorder …` → `reorder recorded` then the queue render; A5 `eject …` → `ejected AOCyberAI/eden-biz#1402
  from LG-301`.
- O12. Failure: orchestrate answered `offline({spooled: false})` → exit 4 with 83-02's not-spooled line.
- O13. Failure: orchestrate, batch, reorder, eject with no identity → exit 1 `no session identity`, log empty.
- O14. `ledger --help` lists orchestrate, batch, reorder and eject; `orchestrate --lane AOCyberAI/eden-biz --auto` →
  exit 1 naming `--auto`, log empty.

Prod refusal and operator evidence (Task 3):
- O15. A5 `update LG-301 --state prod --session-id A5`, answered approval-required (two approvers, security and user
  warnings) → exit 3; stdout: the refusal line naming `mark or justind_aocyber` and `Nothing was promoted.`, `risk
  warnings for this release: security (internal/auth/**); user risk (migrations/**)`, two `ask:` lines (one per
  approver); the log holds exactly one `update` call (no wait opened, no retry).
- O16. `orchestrate --lane AOCyberAI/eden-biz --confirm P-7` answered approval-required with `warnings: []` → exit 3,
  `risk warnings for this release: none recorded`.
- O17. No bypass: `update LG-301 --state prod --approved` and `update LG-301 --state prod --verified` → exit 1 naming
  the flag, log empty.
- O18. Operator evidence, matched: seed `recordPrompt({sessionId: A5, prompt: 'Yes. You run the eden-biz lane
  today.'})`; `claim lane:AOCyberAI/eden-biz --operator mark --quote "You run the eden-biz lane today." --session-id
  A5` → core argv has `--operator mark` and `--operator-evidence prompt-digest:<sha>@<at>` and never the quote text;
  stdout adds `operator confirmation recorded UNVERIFIED (prompt digest from this session)`.
- O19. Wrong session: the same prompt recorded only for B7 → `--operator-evidence prompt-digest:none`; stdout ends
  `operator confirmation recorded UNVERIFIED: no-recorded-prompt`.
- O20. Failure: `claim lane:AOCyberAI/eden-biz --quote "x" --session-id A5` (no `--operator`) → exit 1 with the quote
  message, log empty; and `claim lane:AOCyberAI/eden-biz --operator mark --session-id A5` (no quote) → argv exactly as
  83-11 row L1.

Render units (`work-ledger-render.orchestrate.test.cjs`, pure):
- U1. `renderProposal`: each grouping label; a member with `owner: null` → `(unclaimed)`; ESC bytes → `?`.
- U2. `renderWarnings([])` → `[]`; label map for the four kinds; unknown kind passes through.
- U3. approval-required: one approver → `from mark`; no approvers → `an approver (see approvers in ledger.json)`.
- U4. not-owner with `key: 'lane:…'` → the lane wording; without `key` → 83-02's wording, unchanged.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Proposal, warning, confirmation and refusal builders (rows G1-G5)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Fixtures before behavior. Rows G1-G5 one at a time, appended to `work-ledger-fixtures.test.cjs`. Builders compose
83-01's `session()`/`item()`/`batch()` and 83-11's builders; `sixPrBatch()` lists its six members as literals (no
generated ids). Extend CONTRACT_ASSUMPTIONS with one entry per gotchas row, `source` naming the plan section.
  </action>
  <verify>TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with all earlier rows and G1-G5 passing</verify>
  <done>G1-G5 pass; earlier fixture rows unchanged; commits `test(83-12): proposal builders` and `feat(83-12): proposal builders`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: orchestrate --propose/--confirm, decisions, wrong-owner refusals (rows O1-O14, U1, U2, U4)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: the spawned row (RED), then the render unit it needs, then code.

1. VERBS rows for orchestrate, batch, reorder and eject per the verb table; the orchestrate mode check in
   `cmdLedgerRoute` before identity and discovery.
2. `renderProposal(json)` and `renderWarnings(warnings)` per the exact strings; `renderResult('orchestrate')` handles
   `proposal` and `confirmed`; `batch`, `reorder` (reuse 83-11's `renderQueue`) and `eject` success lines.
3. `renderRefusal('not-owner')`: the lane wording when `refused.key` starts with `lane:`, else unchanged.
4. Registrations with the first row that needs them: help usage + one `details` line per verb (orchestrate's line
   says "--propose or --confirm; the acting loop is core's"); FLAG_SPEC entries (no `--auto`); PROBES
   `'ledger orchestrate': ['ledger', 'orchestrate', '--lane', 'o/r', '--propose']`, `'ledger batch': ['ledger',
   'batch', '--lane', 'o/r', 'https://github.com/o/r/pull/1']`, and the same shape for reorder and eject.

# CRITICAL: print core's warnings and groupings as sent; never compute or drop one.
  </action>
  <verify>TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>O1-O14, U1, U2 and U4 pass; 83-03 and 83-11 rows still green; commits test/feat (83-12).</done>
  <recovery>If 83-03's parser enforces a positional count per VERBS row, mark `batch` as one-or-more in its row rather than fixing a count; the flag guard checks only `--flags`, so never add `anyFlags: true` to make positionals pass.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Prod-promotion refusal and operator-confirmation evidence (rows O15-O20, U3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs</files>
  <action>
One row at a time.

1. `renderRefusal('approval-required')` per the exact strings (approvers and warnings from `refused`; labels via
   `renderWarnings`' label map). Exit code stays core's 3; the route sends nothing after it.
2. Claim pre-step in `cmdLedgerRoute`, before `client.run`: when `--quote` is present, require `--operator` (else
   the usage exit); resolve identity; `buildOperatorEvidence({quote, identity, env, home, now: new Date()})` calls
   83-05 `findApproval` and returns `['--operator-evidence', 'prompt-digest:<sha>@<at>']` or `['--operator-evidence',
   'prompt-digest:none']` plus the label; strip `--quote`; append the evidence; after core answers 0, print the
   label line. Export `buildOperatorEvidence` for unit use.
3. FLAG_SPEC: add `--quote` to `ledger claim` only (`--operator-evidence` is client-derived, never a user flag); help
   `details` for claim mentions `--quote`.

Approach for the claim pre-step:
1. no `--quote` → unchanged 83-11 path (argv identical to row L1)
2. `--quote` and no `--operator` → usage, exit 1, nothing spawned
3. identity missing → the 83-02 identity error
4. findApproval → evidence flag; the quote never reaches argv, logs or files

# CRITICAL: evidence never makes anything verified; core records it unverified (D-WL-2).
  </action>
  <verify>TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>O15-O20 and U3 pass; 83-11 row L1 unchanged; commits test/feat (83-12), `refactor(83-12)` only if something changed.</done>
  <recovery>If 83-05's verdict is HARNESS_CAN_DISTINGUISH false, row O18 seeds nothing: assert `prompt-digest:none` with reason `harness-cannot-distinguish` instead, and record the verdict in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows G1-G5, O1-O20 and U1-U4 pass; 83-01, 83-02, 83-03 and 83-11 rows still pass.
- `rg -n -e "'--auto'" -e "'--approved'" -e "'--verified'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs ledger orchestrate --lane o/r` exits 1 with the mode message.
- Full suite green.
</verification>

<success_criteria>
- Slice-2 orchestration, client side: a proposal shows every batch, member, grouping and warning core sent, and the
  exact confirm command; a non-orchestrator's batch or reorder is refused naming the lane holder and operator; a prod
  promotion without a verified `/approve` from Mark or Justin is refused, nothing is promoted, and the warnings sit
  next to the ask.
- The SUMMARY lists the CONTRACT_ASSUMPTIONS added and any delta from core's protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md`
(include the new verbs, render functions and buildOperatorEvidence signature; 83-07 and 83-10 reference them)
</output>
