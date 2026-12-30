---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "12"
type: tdd
wave: 8
depends_on: ["83-11", "83-14", "83-15"]
core_depends_on: ["AOCyberAI/aoforge objective 3: 03-24 (aoforge-orchestrate: status, the person gate, the release), 03-08 (propose, batch), 03-09 (confirm), 03-10 (check, landing-ok), 03-22 (land), 03-11 (eject, yield), 03-12, 03-13 (the usable path end to end)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-orchestrate-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-e2e.test.cjs
autonomous: true
requirements: [WLC-10]
must_haves:
  truths:
    - "This TRD starts only when core objective 3 has shipped the usable path (through 03-13): its first step checks that `aoforge-orchestrate help --json` lists status, propose, batch, confirm, check, land, eject and yield and that `aoforge-ledger help --json` lists landing-ok; otherwise it stops BLOCKED, writing nothing"
    - "`aof-tools ledger orchestrate <status|propose|batch|confirm|check|land|eject|yield> …` runs `aoforge-orchestrate <sub> … --json` (the second core binary, R6) through the 83-02 seam and renders the result; a missing orchestrator names `aof-tools ledger install --orchestrator`"
    - "`orchestrate status --lane K` says who holds the lane, its operator, and whether this session can orchestrate it, and why not (not-held, held-by-other, stale) with the next command"
    - "A proposal shows every member, gate, migration and warning core sent and core's confirm command; nothing acts until `orchestrate confirm P-<n>`; confirm, check, batch, propose and land run with no client timeout and core's progress on stderr"
    - "`landing-ok`, `decide unhold` and `decide unpair` stay in aoforge-ledger (core 03-CONTEXT); the person gate (a bot identity → exit 2) and every 1.2 refusal are shown with core's message and the next command; a non-holder is refused naming the holder; each sends one call and never retries"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-orchestrate-fixtures.cjs
      provides: "a fake aoforge-orchestrate beside the fake aoforge-ledger, and hand-built status, proposal, confirm, check, land, eject, yield and landing-ok answers"
      exports: [installFakeOrchestrate, orchStatus, okStatus, proposalObj, okPropose, okBatch, okConfirm, okCheck, okLand, okEject, okYield, okLandingOk, personGateRefused, ORCH_ASSUMPTIONS]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "status, proposal, confirm, check, land, eject, yield and landing-ok rendering; the 1.2 refusals"
      exports: [renderStatus, renderProposal, renderConfirm, renderCheck, renderLandingOk]
  key_links:
    - from: "work-ledger-cli orchestrate <sub>"
      to: "work-ledger-client.run(sub, args, {binary: 'aoforge-orchestrate', timeoutMs})"
      via: "BINARIES in 83-02; AOFORGE_ORCHESTRATE_BIN, the install dir, then PATH"
      pattern: "'aoforge-orchestrate'"
    - from: "work-ledger-render.renderRefusal"
      to: "1.2 reasons: proposal-stale, batch-not-ready, lane-busy, withdrawal-pending, landing-ok-required, relay-refused, pr-changed, preflight-failed"
      via: "core's message + the next command (toClientCommand)"
      pattern: "landing-ok-required"
---

# TRD 83-12: Orchestrator client: `aof-tools ledger orchestrate …` over `aoforge-orchestrate`, and `landing-ok`

<objective>
Wrap the release orchestrator core objective 3 builds as its own binary, `aoforge-orchestrate` (R6): `status`,
`propose`, `batch`, `confirm`, `check`, `land`, `eject`, `yield`, under `aof-tools ledger orchestrate <sub>`; keep
`landing-ok` and `decide unhold|unpair` on `aoforge-ledger`. Render the lane status, proposals with every warning
core attaches, confirm, check and land results, the landing OK, the person gate and the 1.2 refusals.

Purpose: WLC-10. Mark's rules: the orchestrator proposes and a human disposes (D-RO-5); landing needs a named human's
OK per batch (core objective 3, Mark 2026-12-12); batch size is a warning, never a cap (D-RO-4). Core decides; the
client shows it.

Revision 2 (2026-12-22, R6): the target is the second binary, not `aoforge-ledger orchestrate --propose|--confirm|
--check` and `decide batch|eject|land|yield` (core 03-CONTEXT "Command names"). `status` is new (03-24). The approval
refusals (prod-needs-approval, relay-refused for approvals) are 83-14's; operator evidence and client-side mode checks
stay cut. **Waits on core objective 3 through 03-13.** The skill and docs for these commands are 83-13.
Output: an orchestrate fixture module with its own fake binary, VERBS rows, render functions, registrations, a gated
read-only e2e.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-orchestrate-fixtures.cjs ← CREATE
├── work-ledger-orchestrate-fixtures.test.cjs         ← CREATE
├── work-ledger-cli.orchestrate.test.cjs              ← CREATE
├── work-ledger-render.orchestrate.test.cjs           ← CREATE
├── work-ledger-orchestrate-e2e.test.cjs              ← CREATE
├── work-ledger-cli.cjs, work-ledger-render.cjs       ← MODIFY
├── help.cjs, flag-spec.cjs                           ← MODIFY
└── __fixtures__/flag-guard-fixtures.cjs              ← MODIFY (PROBES)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 4, 11; D-RO-1, D-RO-4, D-RO-5; "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (opts.binary, BINARIES, timeouts), 83-11-SUMMARY.md (decide row, renderRequest, renderDecision, renderQueue), 83-15-SUMMARY.md (install --orchestrator)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs (83-01: installFakeLedger, its fake script, refusal(), session())
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, work-ledger-render.cjs, work-ledger-cli.lanes.test.cjs
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, or core main once objective 3 is
merged): `.aoforge/objectives/03-release-orchestrator-slice-2/03-CONTEXT.md` (command names, auth), `03-24-TRD.md`
(status, person gate), `03-08`, `03-09`, `03-10`, `03-22`, `03-11` TRDs and SUMMARYs; `workledger/contract/
orchestrate.md` (the CLI contract of aoforge-orchestrate, one section per command) and `protocol.md` (contract 1.2
records, §5 reasons, `landing-ok`). Where orchestrate.md/protocol.md and these TRDs differ, the contract files win.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-12): <desc>" --files <paths>`.
- Tests: the fake aoforge-orchestrate (AOFORGE_ORCHESTRATE_BIN) and the 83-01 fake aoforge-ledger; HOME/TMPDIR under
  `$SP/83-12/`; never the real `~/.claude`, GitHub or a real binary except the gated e2e, which forces
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`, runs only `status` and never lands anything.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in these files (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
83-01's fake resolves its scenario, call log and cursor from `path.join(__dirname, '..')`, so a copy of the same script
written to `<dir>/orch/bin/aoforge-orchestrate` has its own `<dir>/orch/ledger-scenario.json` and log:
`installFakeOrchestrate({dir, scenario})` copies it there and returns `{bin, env(), calls()}` like `installFakeLedger`.
Both fakes in one test: `env: {...ledger.env(), AOFORGE_ORCHESTRATE_BIN: orch.bin}`.

Core's command map (03-CONTEXT, R6):

```
aoforge-orchestrate status --lane K             aoforge-orchestrate propose --lane K [--dir D] [--map F]
aoforge-orchestrate batch --lane K <PR>...      aoforge-orchestrate confirm [--lane K] P-<n> [--dir D]
aoforge-orchestrate check --lane K [--dir D]    aoforge-orchestrate land LG-n
aoforge-orchestrate eject LG-n <PR> --reason T  aoforge-orchestrate yield LG-n --reason T
aoforge-ledger landing-ok LG-n --human H --head SHA [--revoke --reason T]   aoforge-ledger decide unhold|unpair …
```
</codebase_examples>

<anti_patterns>
- Starting before core has the commands: the fake would pass every row while the client wraps nothing real.
- Sending orchestrator commands to aoforge-ledger, or `landing-ok`/`decide unhold|unpair` to aoforge-orchestrate.
- Computing or dropping a warning, regrouping members, ordering the waiting list, or checking a sub-command's flags
  beyond FLAG_SPEC (core's exit 2 says what is valid).
- A client timeout on propose, batch, confirm, check or land.
- Any flag that marks a landing approved (`--approved`, `--verified`, `--force`) or `--auto`; a retry after a refusal.
- Working around the person gate (passing an app key or another identity): the operator signs in as themselves.
</anti_patterns>

<error_recovery>
- 83-11's help row asserts an exact verb count: change it to inclusion in the same commit; name it in the SUMMARY.
- orchestrate.md names a field these rows do not: build it as core writes it, change the expected text, list it in
  ORCH_ASSUMPTIONS and the SUMMARY.
- A long confirm stops at a write after a network failure (core 03-09 resumes on rerun): print core's error and the
  rerun command; add no retry.
</error_recovery>

</embedded_context>

<gotchas>
- **Precondition (Task 1, step 1).** Core's 03-24 and 03-13 SUMMARYs exist; the discovered aoforge-orchestrate
  (install it with `aof-tools ledger install --orchestrator`, 83-15, into a temp HOME if needed) answers `help --json`
  listing the eight sub-commands and `version --json` with contract max ≥ 1.2; the discovered aoforge-ledger lists
  `landing-ok`. Any miss → BLOCKED naming the missing core TRD(s); write nothing.
- **Routing**: `aof-tools ledger orchestrate <sub> [args]` → `client.run(sub, forward, {binary: 'aoforge-orchestrate',
  needsIdentity: true, timeoutMs})`; `timeoutMs: 0` (no client timeout, stderr inherited) for propose, batch, confirm,
  check, land; default for status, eject, yield. Unknown `<sub>` → forwarded (core's exit 2). Missing binary → exit 1
  with 83-02's install hint naming `--orchestrator`. `landing-ok` is an aoforge-ledger VERBS row; 83-11's `decide` row
  keeps forwarding every op (`unhold`, `unpair`) unchanged and gains `--with`.
- **Shapes** (from 03-24/03-08..03-11/03-22; the contract files win): status `{ok, lane, holder?, operator?, lease_until?,
  you: {login, session}, can_orchestrate, why?}`; propose `{ok, lane, queue, proposal: {number: 'P-<n>', id, base,
  members: [{pr, head, subsystems, migrations}], commands, tests, migrations, warnings, next} | null, waiting: [{pr,
  reason, command?}], target, confirm, warnings?}`; confirm, check, land, eject, yield, batch and landing-ok as
  orchestrate.md/protocol.md give them (one `ok<Verb>` builder each). Person gate: exit 2, `{ok: false, reason:
  'usage', error: 'aoforge-orchestrate runs as a signed-in person: run `aoforge-ledger login` (the App key is for
  unattended jobs)'}`.
- **1.2 refusals** (through 83-01's generic `refusal()`, fields passed through): `proposal-stale {proposal, changed:
  [{what, was, now}]}`, `batch-not-ready {batch, state, need, left?, head?}`, `lane-busy {batch, state}`,
  `withdrawal-pending {pr, request, by}`, `landing-ok-required {head, stale_ok?, ok_by?, need?}`, `relay-refused {need:
  'approver'|'own-sign-in'}` (landing-ok), `pr-changed {pr, was, now}`, `preflight-failed {check, value?, tested?, now?}`.
- **Exact strings** (`<pr>` = `owner/repo#N`; commands through `toClientCommand`, which maps `aoforge-orchestrate
  <sub>` to `aof-tools ledger orchestrate <sub>` and `aoforge-ledger <verb>` to `aof-tools ledger <verb>`):
  - status: `lane <lane>: held by <holder.name> (operator <operator>) until <lease_until>` or `lane <lane>: not
    held`; then `you: <login> (session <session>): can orchestrate` or `cannot orchestrate (<why>)`; not-held or stale
    → `claim it with the operator's word: aof-tools ledger claim <lane> --operator <human>`; held-by-other → `ask
    <holder.name> or wait for the lease`.
  - proposal: `proposal <number> for <lane> (nothing acts until you confirm)`, `base <12>`, `members (<n>):` with `  <pr>
    at <head 12> — <subsystems ", ">`, `migrations: <pr> <from> → <to>`, `gates: <commands "; ">`, `tests: <targets or
    full suite>`, `WARNING: <warning>` each, `next: <groups>`, `waiting (<n>):` with `  <pr>: <reason>[ (<command>)]`,
    `confirm: <confirm>`; `proposal: null` → `nothing to batch for <lane>` then the waiting list.
  - confirm, check, land, eject, yield, batch, landing-ok: one line naming the batch, its state and core's next command
    from the fields orchestrate.md gives (write the exact strings into the SUMMARY); a landing OK says `recorded for head
    <12>` and core's next command.
  - Refusals: `refused (<reason>): <message>`; proposal-stale → each `changed: <what> <was> → <now>` and `re-propose:
    aof-tools ledger orchestrate propose --lane <lane>`; withdrawal-pending → `answer it first: aof-tools ledger decide
    accept|reject <pr> --request <request>`; landing-ok-required → `the named human records it signed in as
    themselves: aof-tools ledger landing-ok <batch> --human <human> --head <head>`; relay-refused (landing-ok) → `an OK
    counts only from the named human's own sign-in`; batch-not-ready → `needs: <need>`; others → message. Then `Nothing
    was written.` (`land`: `Nothing was merged.`). Person gate → core's message, then `sign in as yourself: run
    aoforge-ledger setup in your own terminal`.
</gotchas>

## Test list

Outermost first. A5/B7 = 83-01 session ids; `LANE` = `lane:AOCyberAI/eden-biz@main`; PR URLs hand-written
(`…/eden-biz/pull/1402`, 1405, 1410); batch `LG-301`; heads hand-written 40-hex strings.

Fixtures (Task 1, `work-ledger-orchestrate-fixtures.test.cjs`):
- G1. `installFakeOrchestrate({dir, scenario: {status: okStatus()}})` → `<dir>/orch/bin/aoforge-orchestrate` answers
  `status --lane eden-biz --json` from its own scenario and logs to its own file; the 83-01 fake in the same dir keeps
  its own log (two binaries, two logs).
- G2. `orchStatus()` → `{ok: true, lane: LANE, holder: session('a5'), operator: 'mark', lease_until: fixedTime(30),
  you: {login: 'mark_aocyber', session: 'a5'}, can_orchestrate: true}`; `orchStatus({can_orchestrate: false, why:
  'held-by-other', you: {login: 'justind_aocyber', session: 'b7'}})`.
- G3. `proposalObj()` → P-7 on LANE, two members (#1402 billing, #1405 dashboard), gates `['go test ./...']`, warnings
  `[]`; `okPropose(proposalObj({warnings: ['6 PRs in one batch (warn above 5)']}))`; `okPropose(null, {waiting: [{pr:
  <1410>, reason: 'held until after #1381', command: 'aoforge-ledger decide unhold <1410>'}]})`; `okBatch`, `okConfirm`,
  `okCheck`, `okLand`, `okEject`, `okYield`, `okLandingOk`; `personGateRefused()`; deterministic; ORCH_ASSUMPTIONS.

Orchestrate (Task 2, `work-ledger-cli.orchestrate.test.cjs`):
- O1. `orchestrate status --lane eden-biz --session-id A5` → argv to the orchestrate fake `status --lane eden-biz
  --json` with A5's identity; the ledger fake's log empty; the status lines, `can orchestrate`.
- O2. Wrong-session isolation: B7 → `cannot orchestrate (held-by-other)` naming a5 and the ask line; not-held →
  the claim command; stale → the claim command.
- O3. `orchestrate propose --lane eden-biz` → the proposal lines ending `confirm: aof-tools ledger orchestrate confirm
  P-7`; two core warnings → two `WARNING:` lines verbatim; a 6-member proposal with `warnings: []` → no WARNING line.
- O4. `proposal: null` → `nothing to batch for LANE` and the waiting line with `aof-tools ledger decide unhold …`.
- O5. `orchestrate confirm P-7` answered `okConfirm()` → its line; `slow(okConfirm(), 2000)` with
  `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` → exit 0 (no client timeout); the same for propose, batch, check, land.
- O6. Refusals: confirm answered `proposal-stale` → the changed line, the re-propose command, `Nothing was written.`;
  `withdrawal-pending` → the answer-it-first line; `lane-busy`, `batch-not-ready` → message and `needs:`.
- O7. A non-holder (B7) running propose, confirm, land, eject, yield answered `not-orchestrator` (owner a5) → each exit
  3 naming a5; one call each; no other verb sent.
- O8. Person gate: `personGateRefused()` → exit 2, core's message and the sign-in line; nothing else spawned.
- O9. Missing orchestrator (no AOFORGE_ORCHESTRATE_BIN, empty install dir, PATH without it) → exit 1 naming `aof-tools
  ledger install --orchestrator`; the ledger fake is never called in its place.
- O10. No bypass: `orchestrate propose --lane x --auto`, `orchestrate land LG-301 --force` → exit 1 naming the flag
  (flag guard), nothing spawned; no identity → exit 1, nothing spawned; offline → exit 4.
- U1. (`work-ledger-render.orchestrate.test.cjs`) renderStatus for each why; renderProposal null, migrations, ESC → `?`;
  `toClientCommand('aoforge-orchestrate confirm P-7')` → `aof-tools ledger orchestrate confirm P-7`.

Landing OK, land and eject (Task 3):
- L1. `landing-ok LG-301 --human mark --head <sha> --session-id A5` → argv to the **ledger** fake `landing-ok LG-301
  --human mark --head <sha> --json`; the line; `--revoke --reason "wrong tree"` forwarded; answered `relay-refused
  {need: 'own-sign-in'}` → the own-sign-in line; `batch-not-ready` → `needs:`.
- L2. `orchestrate land LG-301` answered `landing-ok-required` → exit 3, the landing-ok command for LG-301, `Nothing
  was merged.`; `pr-changed`, `preflight-failed` → message.
- L3. `orchestrate eject LG-301 <1402> --reason "red on billing" --to owner`, `orchestrate yield LG-301 --reason "main
  moved"`, `orchestrate batch --lane eden-biz <1402> <1405>` → argv in typed order; their lines.
- L4. `decide unhold <1410> --reason "1381 landed"` and `decide unpair <1402> --with <1405>` → still sent to the ledger
  fake (83-11 row), `--with` forwarded.
- L5. `ledger --help` lists `orchestrate status|propose|batch|confirm|check|land|eject|yield` and landing-ok.
- E1. (`work-ledger-orchestrate-e2e.test.cjs`) Gate as 83-03's plus a real aoforge-orchestrate: forces the test
  ledger, runs only `orchestrate status --lane <a test lane>` and checks `you.login` is the signed-in person; otherwise
  `skip` with its reason.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Core precondition, then the orchestrate fixtures (rows G1-G3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-orchestrate-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED → stop, write nothing, return the missing core TRDs.
2. Fixtures before behavior: G1-G3 one at a time. `installFakeOrchestrate` reuses 83-01's fake script by copying the
   file `installFakeLedger` writes (no change to 83-01's module or exports). Shapes from orchestrate.md/protocol.md
   (core wins; differences in ORCH_ASSUMPTIONS).
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED per row before its builder, then exit 0 (83-01 and 83-11 rows unchanged)</verify>
  <done>Precondition met (or BLOCKED with nothing written); G1-G3 pass; commits `test(83-12): orchestrate fixtures`, `feat(83-12): orchestrate fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: `orchestrate <sub>` over aoforge-orchestrate (rows O1-O10, U1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: spawned row RED, then the render unit, then code.
1. VERBS `orchestrate` (`binary: 'aoforge-orchestrate'`, the first positional is the sub-command, the rest forwarded
   in typed order; timeouts per the gotchas). `toClientCommand` learns the `aoforge-orchestrate <sub>` form.
2. renderStatus, renderProposal, renderConfirm, renderCheck and the land/eject/yield/batch lines; the 1.2 refusals and
   the person-gate line in renderRefusal/usage rendering.
3. Registrations: help `details` ("orchestrate status|propose|batch|confirm|check|land|eject|yield: the release
   orchestrator, aoforge-orchestrate; propose before confirm; confirm and land are long-running"); FLAG_SPEC
   `orchestrate: {values: ['--lane', '--dir', '--map', '--reason', '--to', '--session', '--session-id'], bools:
   ['--json']}` (no `--auto`, `--force`); PROBES `'ledger orchestrate': ['ledger', 'orchestrate', 'status', '--lane',
   'o/r']`.

# CRITICAL: orchestrator sub-commands go only to aoforge-orchestrate; print core's warnings as sent; no client timeout on the long ones.
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>O1-O10 and U1 pass; 83-03, 83-07, 83-11, 83-14 and 83-15 rows still green; commits test/feat (83-12).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: landing-ok, land/eject/yield/batch lines, decide --with, the gated e2e (rows L1-L5, E1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-e2e.test.cjs</files>
  <action>
One row at a time. `landing-ok` VERBS row on aoforge-ledger (`<LG-n>`, values `--human --head --reason`, bool
`--revoke`, identity); renderLandingOk; the remaining refusal lines; 83-11's decide row gains `--with`. Registrations:
help `details` for landing-ok ("the named human's OK for a batch's head, recorded with their own sign-in"); FLAG_SPEC
`landing-ok: {values: ['--human', '--head', '--reason', '--session', '--session-id'], bools: ['--revoke', '--json']}`
(no `--verified`); PROBES `'ledger landing-ok': ['ledger', 'landing-ok', 'LG-1', '--human', 'h', '--head', 'abc']`.
Then E1 (skip by default).
  </action>
  <verify>mkdir -p $SP/83-12/tmp $SP/83-12/home && TMPDIR=$SP/83-12/tmp HOME=$SP/83-12/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.orchestrate.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-orchestrate-e2e.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.lanes.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0 with E1 reported `# skip`</verify>
  <done>L1-L5 pass; E1 skips by default (passes when enabled against the test ledger); commits test/feat (83-12).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- G1-G3, O1-O10, U1, L1-L5 pass; E1 skipped unless enabled.
- `rg -n -e "'--auto'" -e "'--approved'" -e "'--verified'" -e "'--force'" -e "'--quote'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Against core objective 3 as built: the operator sees whether this session can orchestrate a lane and why not; a
  proposal shows every member, gate and warning core sent and the exact confirm command; confirm, check and land run
  without a client timeout; a non-holder or a bot identity is refused with the next step; a landing without the named
  human's OK is refused with the landing-ok command, and nothing is merged.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md`
(the sub-commands, render functions and refusal strings; 83-13 references them)
</output>
