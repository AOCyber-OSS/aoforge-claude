---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "12"
type: tdd
wave: 7
depends_on: ["83-10", "83-11"]
core_depends_on: ["AOCyberAI/aoforge objective 3: 03-01, 03-08, 03-09, 03-10, 03-22, 03-11, 03-13"]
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
    - "This TRD starts only when core's contract 1.2 commands exist (core objective 3 through 03-13): its first step checks core protocol.md and the binary's `help --json`, and stops BLOCKED, writing nothing, when `orchestrate` or `landing-ok` is missing"
    - "`aof-tools ledger orchestrate --lane K --propose` forwards to core and prints the proposal: members, gates, migrations, every warning core sent, the waiting PRs and core's confirm command; nothing acts until `--confirm P-<n>`"
    - "The client prints only the warnings core sent and adds none; `orchestrate` modes (`--propose`, `--confirm`, `--check`) are checked by core, not the client"
    - "`orchestrate --confirm`, `--check`, `decide batch` and `decide land` run with no client timeout and core's progress on stderr; the final result renders by exit code"
    - "`landing-ok <LG-n> --human H --head SHA [--revoke --reason T]` forwards unchanged; core's `relay-refused` (an OK from another human's session) and `batch-not-ready` render with the fix"
    - "`decide batch|eject|land|yield|unhold|unpair` forward unchanged; a non-holder's orchestrate or decide exits 3 `not-orchestrator` naming the lane holder; `proposal-stale`, `lane-busy`, `withdrawal-pending`, `landing-ok-required`, `pr-changed` and `preflight-failed` show core's message and the next command; each sends one call"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "contract 1.2 builders (proposal, confirm, check, landing-ok, 1.2 decisions) and the 1.2 refusal reasons, copied from core protocol.md"
      exports: [proposalObj, okPropose, okConfirm, okCheck, okLandingOk, okDecideBatch]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "proposal, confirm, check, landing-ok and 1.2 decision rendering; the 1.2 refusals"
      exports: [renderProposal, renderConfirm, renderCheck, renderLandingOk]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "orchestrate and landing-ok rows; decide row made long-running and given its 1.2 flags"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs
      provides: "spawned aof-tools CLI tests for propose, confirm, check, landing-ok, 1.2 decisions and their refusals"
  key_links:
    - from: "work-ledger-cli orchestrate / decide / landing-ok"
      to: "work-ledger-client.run(…, {timeoutMs: 0}) → aoforge-ledger … --json"
      via: "the 83-03 route; long verbs inherit stderr"
      pattern: "orchestrate"
    - from: "work-ledger-render.renderRefusal"
      to: "1.2 reasons: proposal-stale, batch-not-ready, lane-busy, withdrawal-pending, landing-ok-required, relay-refused, pr-changed, preflight-failed"
      via: "core's message + the next command (toClientCommand)"
      pattern: "landing-ok-required"
---

# TRD 83-12: Orchestration client, slice 2: `orchestrate`, `landing-ok` and the contract 1.2 `decide` ops

<objective>
Wrap the release orchestrator that core objective 3 is building (contract 1.2): `orchestrate --lane K
--propose|--confirm P-<n>|--check`, `landing-ok`, and `decide batch|eject|land|yield|unhold|unpair`. Render proposals
with every warning core attaches, the confirm and check results, the landing OK, and the 1.2 refusals.

Purpose: WLC-10. Mark's rules: the orchestrator proposes and a human disposes (D-RO-5); landing needs a named human's
OK per batch, recorded session-direct and unverified (core objective 3, Mark 2026-12-12); batch size is a warning, never
a cap (D-RO-4). Core decides; the client shows it.

Revised 2026-12-22: this TRD waits on core (decision (b) in 83-CONTEXT "Revision 2026-12-22"): propose and `decide
batch|unhold|unpair` are core 03-08, confirm 03-09, check and `landing-ok` 03-10, land 03-22, eject and yield 03-11, the
1.2 shapes 03-01, the usable path end to end 03-13. Cut from the 2026-12-10 plan: `prod-needs-approval` (core slice 3:
"nothing in objective 3 performs or records a prod promotion"; 83-02 renders it as a generic refusal), operator
evidence (`--quote`, `--operator-evidence`: no core field) and client-side mode and action checks (core's exit 2). The
skill and docs for these verbs are 83-13.
Output: fixture builders, VERBS rows, render functions, registrations, two new test files.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← MODIFY (1.2 builders, 1.2 refusals)
├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
├── work-ledger-fixtures.test.cjs           ← MODIFY (rows G1-G4)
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 4, 11; D-RO-1, D-RO-4, D-RO-5; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md (VERBS rows, renderRequest, renderDecision, renderQueue, builders)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs (spawned-test helpers to reuse)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, or core main once objective 3 is
merged): `workledger/contract/protocol.md` (contract 1.2: §1 records, §2 batch rules, §4 orchestrate, landing-ok and
decide shapes, §5 reasons); `workledger/cmd/aoforge-ledger/cmd_{orchestrate,decide,landing_ok}.go` (Usage; file names
as core gives them); `.aoforge/objectives/03-release-orchestrator-slice-2/03-08-TRD.md` (propose output),
`03-09-TRD.md` (confirm refusals), `03-10-TRD.md` (check, landing-ok), `03-22-TRD.md` (land refusals), `03-11-TRD.md`
(eject, yield). Where protocol.md and these TRDs differ, protocol.md wins.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-12): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `env: fake.env({...})`; HOME/TMPDIR under `$SP/83-12/`; never the real
  `~/.claude`, real GitHub or a real binary (the precondition only runs `help --json` and `version --json`, which read
  no ledger). A real-binary run, if any, sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` and never lands
  anything on a product repo. Responses come from builders, never literal JSON.
- TDD cadence (LOCKED, playbook habit 3): one row at a time, RED (exit code recorded) then GREEN; `test(83-12)` then
  `feat(83-12)` per task, `refactor(83-12)` only if something changed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
83-11's VERBS rows and `renderRequest`/`renderDecision`/`renderQueue` are the model: forward as typed, render core's
fields, `toClientCommand` for every command core prints. A long verb is a VERBS row with `timeoutMs: 0` (83-02: no
client timeout, stderr inherited so core's progress lines show).

Core's planned synopsis (03-01 §4, to be confirmed against protocol.md):

```
orchestrate --lane K --propose [--dir D] [--map F]      orchestrate --lane K --confirm P-<n> [--dir D]
orchestrate --lane K --check [--dir D]                  landing-ok <LG-n> --human H --head SHA [--revoke --reason T]
decide batch <PR-URL>... [--dir D] [--map F]            decide eject <LG-n> <PR-URL> --reason T [--to queue|owner]
decide land <LG-n>                                      decide yield <LG-n> --reason T
decide unhold|unpair <PR-URL> [--reason T]
```
</codebase_examples>

<anti_patterns>
- Starting before core has the commands: the fake would pass every row while the client wraps nothing real.
- Computing or dropping a warning, regrouping members, or ordering the waiting list; the counts are display only.
- A client timeout on `--confirm`, `--check`, `decide batch` or `decide land` (gates, CI reads and merges run inside).
- Checking the `orchestrate` mode or the `decide` op client-side (core's exit 2 says which are valid in its contract).
- Any flag that marks a landing or promotion approved (`--approved`, `--verified`, `--force`) or `--auto`.
- Retrying, or sending any other verb, after a refusal; recording a landing OK for anyone but the human who typed it
  (a skill rule, 83-13: the client cannot tell).
</anti_patterns>

<error_recovery>
- 83-11's help row asserts an exact verb count: change it to inclusion in the same commit; name it in the SUMMARY.
- protocol.md 1.2 names a field these rows do not: build it as core writes it, change the row's expected text, list
  the difference in the SUMMARY.
- A long confirm outlives its token (a helper token can have as little as 5 minutes left): core stops at its next
  write and a rerun resumes (core 03-09). Print core's error and the rerun command; do not add token refresh here.
</error_recovery>

</embedded_context>

<gotchas>
- **Precondition (Task 1, step 1).** Read core protocol.md: its heading says contract 1.2 and §4 documents
  `orchestrate` and `landing-ok`; run `aoforge-ledger help --json` and `version --json` on the build AOFORGE_LEDGER_BIN
  or PATH names (both read nothing from a ledger): `commands` includes `orchestrate` and `landing-ok`, `contract.max` ≥
  1.2. Any miss → stop, write nothing, return BLOCKED naming the missing core TRD(s).
- **Shapes** (copy from protocol.md 1.2; the 03-0x TRDs plan them as below):
  - propose → `{ok, lane, queue, proposal: {number: 'P-<n>', id, base, members: [{pr, head, subsystems, migrations}],
    commands, tests, migrations, warnings: [string], next} or null, waiting: [{pr, reason, command?}], target, confirm,
    warnings?}` (03-08).
  - confirm, check, landing-ok, decide batch|eject|land|yield|unhold|unpair: as protocol.md §4 gives them (03-09,
    03-10, 03-22, 03-11, 03-08). Build one `ok<Verb>` per reply.
  - 1.2 refusals and extras: `proposal-stale {proposal, changed: [{what, was, now}]}`, `batch-not-ready {batch, state,
    need, left?, head?}`, `lane-busy {batch, state}`, `withdrawal-pending {pr, request, by}`, `landing-ok-required
    {head, stale_ok?, ok_by?, need?}`, `relay-refused {need: approver or own-human}`, `pr-changed {pr, was, now}`,
    `preflight-failed {check, value?, tested?, now?}`. They move from `RESERVED_REFUSAL_REASONS` into the 83-01 REFUSALS
    table; `prod-needs-approval` stays reserved.
- **Verb table** (client flags as before):

  | verb | positional | forwarded values | forwarded bools | needs identity | timeout |
  |---|---|---|---|---|---|
  | orchestrate | – | --lane --confirm --dir --map | --propose --check | yes | none |
  | landing-ok | `<LG-n>` | --human --head --reason | --revoke | yes | default |
  | decide (extend 83-11) | `<op> <args…>` | 83-11's plus --dir --map --with | – | yes | none |
- **Exact strings** (`<pr>` = `owner/repo#N`; commands through `toClientCommand`):
  - proposal: `proposal <number> for <lane> (nothing acts until you confirm)`, `base <base first 12>`, `members (<n>):`
    with `  <pr> at <head first 12> — <subsystems ", ">`, `migrations: <pr> <from> → <to>` per move, `gates: <commands
    "; ">`, `tests: <targets or full suite>`, `WARNING: <warning>` per proposal warning, `next: <groups>`, `waiting
    (<n>):` with `  <pr>: <reason>[ (<command>)]`, then `confirm: <confirm>`. `proposal: null` → `nothing to batch for
    <lane>` then the waiting list.
  - confirm, check, landing-ok, decisions: one line naming the batch, its state and core's next command, from the
    fields protocol.md gives (write the exact strings into the SUMMARY); a landing OK always says `not verified`.
  - Refusals: `refused (<reason>): <message>`, then: proposal-stale → each `changed: <what> <was> → <now>` and
    `re-propose: aof-tools ledger orchestrate --lane <lane> --propose`; withdrawal-pending → `answer it first: aof-tools
    ledger decide accept <pr> --request <request>` or `… reject …`; landing-ok-required → `the human gives the OK from
    their own session: aof-tools ledger landing-ok <batch> --human <human> --head <head>`; relay-refused → `an OK
    counts only from the named human's own session`; batch-not-ready → `needs: <need>`; others → message only. Then
    `Nothing was written.` (`decide`: `Your change was not written.`; `decide land`: `Nothing was merged.`).
</gotchas>

## Test list

Outermost first. A5/B7/7E = 83-01 session UUIDs; `LANE` = `lane:AOCyberAI/eden-biz@main`; PR URLs hand-written
(`…/eden-biz/pull/1402`, 1405, 1410, 1420-1425); batch `LG-301`; heads hand-written 40-hex strings.

Fixtures (`work-ledger-fixtures.test.cjs`, Task 1):
- G1. `proposalObj()` → P-7 on LANE, two members (#1402 billing, #1405 dashboard), gates `['go test ./...']`, warnings
  `[]`; `okPropose(proposalObj({warnings: ['6 PRs in one batch (warn above 5)', 'security: internal/auth/**']}))`;
  `okPropose(null, {waiting: [{pr: <1410>, reason: 'held until after #1381', command: 'aoforge-ledger decide unhold
  <1410>'}]})`.
- G2. `okConfirm()`, `okCheck()`, `okLandingOk()` and `okDecideBatch(op)` for batch, eject, land, yield, unhold, unpair,
  each as protocol.md 1.2 §4 gives it.
- G3. `refusal(reason, …)` for the eight 1.2 reasons with their extras; `RESERVED_REFUSAL_REASONS` is
  `['prod-needs-approval']` plus any reason core still reserves; CONTRACT_ASSUMPTIONS gains a `confirmed` entry per
  shape with its protocol.md section.
- G4. Builders twice → deepEqual; no clock or random calls; 83-01 and 83-11 rows unchanged.

Orchestrate and landing-ok (Task 2, `work-ledger-cli.orchestrate.test.cjs`):
- O1. `orchestrate --lane eden-biz --propose --session-id A5` → exit 0; the proposal lines ending `confirm: aof-tools
  ledger orchestrate --lane LANE --confirm P-7`; log `orchestrate --lane eden-biz --propose --json`.
- O2. Two warnings from core → two `WARNING:` lines verbatim; a 6-member proposal with `warnings: []` → `members (6):`
  and no WARNING line (thin client).
- O3. `proposal: null` with one waiting PR → `nothing to batch for LANE`, the waiting line with `aof-tools ledger
  decide unhold …`.
- O4. `orchestrate --lane eden-biz --confirm P-7 --session-id A5` answered `okConfirm()` → exit 0, the confirm line;
  `slow(okConfirm(), 2000)` with `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` → exit 0 (no client timeout).
- O5. `--confirm P-7` answered `proposal-stale` (changed: base moved) → exit 3, the changed line, the re-propose
  command, `Nothing was written.`; answered `withdrawal-pending` → the answer-it-first line; `lane-busy` and
  `batch-not-ready` → message and `needs:`.
- O6. Mode handling: `orchestrate --lane eden-biz` (no mode) answered `usage('orchestrate needs exactly one of
  --propose, --confirm, --check')` → exit 2 with core's words; the client sent it (no client-side mode list).
- O7. Wrong owner: B7 `--propose` answered `not-orchestrator` (owner a5) → exit 3 naming `a5`, the request hint; one
  call; unknown nested keys never print `[object Object]`.
- O8. `orchestrate --lane eden-biz --check` → the check line with core's next command (the landing-ok command when
  green).
- O9. `landing-ok LG-301 --human mark --head <sha> --session-id A5` → exit 0, says `not verified`; `--revoke --reason
  "wrong tree"` forwarded; answered `relay-refused` (need own-human) → exit 3 with the own-session line; answered
  `batch-not-ready` → `needs:`.
- O10. No bypass: `orchestrate --lane eden-biz --propose --auto`, `decide land LG-301 --force`, `landing-ok LG-301
  --verified` → exit 1 naming the flag; log empty. No identity → exit 1, log empty; offline → exit 4.
- U1. (`work-ledger-render.orchestrate.test.cjs`) `renderProposal`: null proposal, migrations, ESC → `?`; the
  confirm command rewritten to `aof-tools ledger`.

1.2 decide ops (Task 3):
- D1. Forwarding, one test per op (A5, answered `okDecideBatch(op)`): `decide batch <1402> <1405>`; `decide eject LG-301
  <1402> --reason "red on billing" --to owner`; `decide land LG-301`; `decide yield LG-301 --reason "main moved"`;
  `decide unhold <1410> --reason "1381 landed"`; `decide unpair <1402> --with <1405>` → each argv is `decide <op> <args
  in typed order> --json`; output per the SUMMARY's strings.
- D2. `decide land` answered `landing-ok-required` → exit 3, the landing-ok command for LG-301, `Nothing was merged.`;
  `pr-changed` and `preflight-failed` (check base) → message; `withdrawal-pending` → the answer-it-first line.
- D3. Wrong owner: B7 runs batch, eject, land and yield, answered `not-orchestrator` → each exit 3 naming `a5`; one call
  each.
- D4. `decide batch <1402> <1410>` answered `barrier-not-alone` → 83-11's rendering unchanged.
- D5. `slow(okDecideBatch('land'), 2000)` with the timeout env at 300 → exit 0 (decide has no client timeout).
- D6. `ledger --help` lists orchestrate and landing-ok; the decide line names its 1.2 ops as core's help gives them.
- U2. 1.2 refusal renders, one unit each, exact strings; `prod-needs-approval` still renders generically.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Core precondition, then contract 1.2 builders (rows G1-G4)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED → stop here, write nothing, return the missing core TRDs.
2. Fixtures before behavior. Rows G1-G4 one at a time, appended. Copy every shape from protocol.md 1.2 (not from this
   TRD when they differ); move the eight 1.2 reasons into REFUSALS with core's wording; extend CONTRACT_ASSUMPTIONS.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its builder, then exit 0 with all earlier rows and G1-G4 passing</verify>
  <done>Precondition met (or BLOCKED reported with nothing written); G1-G4 pass; commits `test(83-12): contract 1.2 builders` and `feat(83-12): contract 1.2 builders`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: orchestrate --propose|--confirm|--check and landing-ok (rows O1-O10, U1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: spawned row (RED), then the render unit, then code.

1. `orchestrate` VERBS row (`timeoutMs: 0`) and `landing-ok` row; `renderResult` cases for them.
2. `renderProposal`, `renderConfirm`, `renderCheck`, `renderLandingOk`.
3. `renderRefusal` gains the 1.2 reasons per the exact strings; unknown keys ignored.
4. Registrations: help usage and `details` (orchestrate: "--propose, --confirm P-<n> (performs that proposal, then
   stops; run it in the background), or --check"); FLAG_SPEC (no `--auto`); PROBES `'ledger orchestrate': ['ledger',
   'orchestrate', '--lane', 'o/r', '--propose']`, `'ledger landing-ok': ['ledger', 'landing-ok', 'LG-1', '--human', 'h',
   '--head', 'abc']`.

# CRITICAL: print core's warnings as sent; no client timeout on orchestrate.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>O1-O10 and U1 pass; 83-03 and 83-11 rows still green; commits test/feat (83-12).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: decide batch, eject, land, yield, unhold, unpair (rows D1-D6, U2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
One row at a time.

1. `decide` VERBS row: `timeoutMs: 0`, forwarded values plus `--dir`, `--map`, `--with`; everything after the op is
   forwarded in typed order.
2. `renderDecision` cases for the 1.2 ops (batch, eject, land, yield, unhold, unpair) from protocol.md's shapes; the
   land refusals.
3. Registrations: FLAG_SPEC `decide` values extended; help `details` for decide lists the ops as core's `help --json`
   gives them; PROBES unchanged in shape.

# CRITICAL: no client op list and no retry; core's exit 2 and exit 3 are the answer.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>D1-D6 and U2 pass; 83-11's decide rows unchanged; commits test/feat (83-12), `refactor(83-12)` only if something changed.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows G1-G4, O1-O10, D1-D6 and U1-U2 pass; 83-01, 83-02, 83-03 and 83-11 rows still pass.
- `rg -n -e "'--auto'" -e "'--approved'" -e "'--verified'" -e "'--force'" -e "'--quote'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Slice-2 orchestration, client side, against core contract 1.2 as built: a proposal shows every member, gate and
  warning core sent and the exact confirm command; confirm, check and land run without a client timeout; a
  non-orchestrator's orchestrate or decide is refused naming the lane holder; a landing without a named human's OK is
  refused with the landing-ok command, and nothing is merged.
- The SUMMARY lists the CONTRACT_ASSUMPTIONS added, the exact strings chosen, and any delta from core's protocol.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md`
(include the new verbs, render functions and the 1.2 refusal strings; 83-13 references them)
</output>
