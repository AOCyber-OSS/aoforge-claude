---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "07"
type: tdd
wave: 6
depends_on: ["83-02", "83-03", "83-15"]
core_depends_on: ["AOCyberAI/aoforge 04-01 (contract 1.3: the wait type, answer, evidence, the 1.3 refusal reasons)", "AOCyberAI/aoforge 04-02 (`wait`, resolving through `update`, `list --type wait --on`, the board's Waiting on people section)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-wait-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-wait-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waits.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.waits.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waits-e2e.test.cjs
autonomous: true
requirements: [WLC-02]
must_haves:
  truths:
    - "`aof-tools ledger wait --on <handle|session> --title T [--for LG-n|PR] [--scope '<verb> <target>'] [--option a]... [--repo R]` runs core's `wait`, which creates the wait and claims it for this session in one command, and prints who it waits on, for what, and who owns it"
    - "`aof-tools ledger resolve LG-w --reason R [--answer a]` runs `update LG-w --state resolved --reason R [--answer a]`; withdrawing or expiring a wait is `aof-tools ledger update LG-w --state withdrawn|expired --reason R`"
    - "A scoped wait cannot be resolved by hand: core's approval-missing refusal is shown with the scope, every candidate it found and why each failed, and how the approver gives the approval on GitHub; nothing is written"
    - "Only the wait's owner resolves it: another session's resolve is refused not-owner naming the owner, once, with nothing written; a wait on a handle not in humans is refused invalid-reference"
    - "`aof-tools ledger list --type wait --on mark [--state open]` lists waits on a person; item lines, `show` and the board render the wait fields (on, for, scope, options, answer, evidence) exactly as core sent them"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-wait-fixtures.cjs
      provides: "hand-built wait views and contract 1.3 answers for wait, list and the wait refusals"
      exports: [waitView, okWait, okWaitList, approvalMissing, invalidReference, versionWithWaits, WAIT_ASSUMPTIONS]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "renderWait, renderWaitLine (used by 83-17), wait fields in renderItemLine and renderShow, approval-missing"
      exports: [renderWait, renderWaitLine]
  key_links:
    - from: "work-ledger-cli VERBS wait / resolve"
      to: "aoforge-ledger wait … --json / update LG-w --state resolved … --json"
      via: "client.run with needsIdentity (83-02)"
      pattern: "'resolved'"
    - from: "work-ledger-render.renderRefusal approval-missing"
      to: "core's {scope, found: [{url, why}]}"
      via: "lines as sent, never re-judged"
      pattern: "approval-missing"
---

# TRD 83-07: Waits: `wait`, `resolve`, `list --on` and their rendering

<objective>
Give sessions core's waits (R5: a wait is an item with a party, an owner and a resolution): `aof-tools ledger wait`
creates and claims one, `resolve` closes it, `list --type wait --on <person>` reads them, and every view renders the
wait's fields. A relayed "yes" becomes a wait on the approver; a scoped wait closes only when the approval is verified
on GitHub (core decides).

Purpose: WLC-02 (the wait verbs) and the start of WLC-05's "relayed yes becomes a wait" (83-14, 83-18 finish it).
Brought back by Revision 2 (2026-12-22): cut on 2026-12-22 because core 1.1 had no waits; core objective 4 now
supplies them. **Waits on core 04-01 and 04-02.**
Output: wait fixtures, two VERBS rows and a `list` flag, wait rendering, registrations, a gated real-binary e2e.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-wait-fixtures.cjs   ← CREATE
├── work-ledger-wait-fixtures.test.cjs           ← CREATE
├── work-ledger-cli.waits.test.cjs               ← CREATE
├── work-ledger-render.waits.test.cjs            ← CREATE
├── work-ledger-waits-e2e.test.cjs               ← CREATE
├── work-ledger-cli.cjs, work-ledger-render.cjs  ← MODIFY
├── help.cjs, flag-spec.cjs                      ← MODIFY
└── __fixtures__/flag-guard-fixtures.cjs         ← MODIFY (PROBES)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md, 83-03-SUMMARY.md, 83-15-SUMMARY.md (client.run, VERBS rows, render, toClientCommand)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs (83-01: session, item, prLink, fixedTime, refusal, installFakeLedger, realBinaryEnv; its `waitItem` and `approval` builders were guesses and are superseded here, not edited)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, work-ledger-render.cjs
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, or core main once objective 4 is merged):
`.aoforge/objectives/04-waits-and-approvals/04-01-TRD.md`, `04-02-TRD.md` and their SUMMARYs (the shapes below come from
the TRDs; the SUMMARYs win), `workledger/contract/protocol.md` (Contract 1.3), `transitions.json` (wait: open →
resolved | expired | withdrawn, each needs a reason).

**Waits on core 04-01 and 04-02.** Task 1 starts with the precondition and stops BLOCKED, writing nothing, when
they are not done.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-07): <desc>" --files <paths>`.
- Tests: the 83-01 fake on AOFORGE_LEDGER_BIN answering from these builders; HOME/TMPDIR under `$SP/83-07/`; never the
  real `~/.claude`, GitHub or the production ledger. The real-binary e2e forces
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` itself.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
83-03 VERBS row shape: `update: {positional: 1, forwardValues: ['--state', '--reason', '--link', '--batch', '--note'],
needsIdentity: true}`. A client alias builds core's argv: `resolve: {positional: 1, core: 'update', prefix: ['--state',
'resolved'], forwardValues: ['--reason', '--answer'], needsIdentity: true}`. A new verb adds its VERBS row, FLAG_SPEC
entry, PROBES row and help `details` line in one commit.
</codebase_examples>

<anti_patterns>
- Deciding in the client whether a wait may resolve, whether an approval counts, or who may answer: core decides.
- Re-labelling a relayed approval as anything but a wait (the skill text in 83-18 depends on that).
- A `--answer` value the wait's options do not hold handled in the client: forward it; core refuses bad-transition.
- Editing 83-01's `waitItem`/`approval` builders (superseded; 83-01 rows stay green as built).
- A clock in render: ages come from core (the board), the lane prints `since <created_at>`.
</anti_patterns>

<error_recovery>
- Core's shapes differ from the gotchas (04-02 SUMMARY is the source): change the builders and expected lines, record
  each difference in WAIT_ASSUMPTIONS and the SUMMARY.
- The e2e cannot create a wait because the test ledger's humans lack a handle: wait on a session name (`--on a1`)
  instead and say so in the SUMMARY; never point the e2e at the production ledger.
</error_recovery>

</embedded_context>

<gotchas>
- Precondition (Task 1, step 1): core's 04-01 and 04-02 SUMMARYs exist; the binary the client discovers lists `wait`
  in `help --json` and its `version --json` contract max is ≥ 1.3. Else BLOCKED naming the missing core TRD.
- `wait --json` → `{ok, item, on: {human?, name?}, for?, scope?, options?, owner}` (04-02). Flags: `--on` (a handle or
  a session name), `--for`, `--scope` (one quoted value), `--option` (repeatable), `--title` (required), `--repo`
  (default: the `for` item's repo, else core asks for it: exit 2).
- Item view (type wait) gains `on`, `scope`, `options`, `answer`, `evidence`, `prod_approval`. `list --on X` matches
  `on.human` or `on.name`; `list --type wait` shows all states, `--state open` filters.
- Refusals: `approval-missing {scope, found: [{url, why}]}` (exit 3, nothing written; `why` ∈ not-approver, edited,
  other-app, bot, stale-head, not-latest, wrong-target); `invalid-reference` (exit 3); `not-owner {owner}`;
  `bad-transition` (an answer outside the options, or a reason missing).
- Render: `renderWait(json)` → `LG-31 waits on mark for LG-12 (prod LG-12); options a, b; owned by a1 (mark)`;
  `renderItemLine` for a wait → `LG-31 [wait open] AOCyberAI/aodex — prod go → mark, for LG-12 (prod LG-12) (a1)`,
  resolved adds `answer b`; `renderShow` adds `on:`, `for:`, `scope:`, `options:`, `answer:`, `evidence: <url>` lines
  when present; `renderWaitLine(item)` (for 83-17) → `LG-31 <title>: for LG-12 (prod LG-12), asked by a1 since
  <created_at>`. approval-missing → `refused (approval-missing): <message>`, `no verified approval for "<scope>" on
  GitHub` + one line per found `<url>: <why>` (or `none found`) + `the approver gives it: an approving review on the
  PR's head commit, or a comment \`/approve <scope>\` on the ledger item` + `Nothing was written.` All strings
  sanitized (83-02), commands through `toClientCommand`.
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-wait-fixtures.test.cjs`):
- F1. `waitView()` → `{id: 'LG-31', type: 'wait', state: 'open', repo: 'AOCyberAI/aodex', title: 'prod go', on: {human:
  'mark'}, for: 'LG-12', scope: 'prod LG-12', options: [], owner: session('a1'), created_at: fixedTime(0)}`; overrides
  merge; `okWait()` → `{code: 0, json: {ok: true, item: 'LG-31', on, for, scope, options, owner}}`; deterministic.
- F2. `okWaitList([waitView(), waitView({id: 'LG-32', on: {name: 'b7'}, scope: undefined})])` → list shape of 83-01's
  `okList`; `versionWithWaits()` → contract max 1.3.
- F3. `approvalMissing({scope: 'prod LG-12', found: [{url, why: 'not-approver'}]})` and `invalidReference('nobody')`
  build exit-3 refusals through 83-01's `refusal()`; WAIT_ASSUMPTIONS lists each shape with its core source.

Spawned CLI (Task 2, `work-ledger-cli.waits.test.cjs`, fake env, AOFORGE_SESSION_ID=A1, name a1):
1. `wait --on mark --for LG-12 --scope 'prod LG-12' --title 'prod go'` → argv `wait --on mark --for LG-12 --scope prod
   LG-12 --title prod go --json` (scope and title one value each), identity env a1; stdout `LG-31 waits on mark for
   LG-12 (prod LG-12); owned by a1 (mark)`; exit 0.
2. `--option a --option b` forwarded in order; `--repo AOCyberAI/aoid` forwarded; no `--title` → core's usage (exit 2)
   shown, not a client check.
3. `wait --on nobody --title x` → `invalidReference` → exit 3, core's message, `Nothing was written.`
4. `resolve LG-31 --reason 'Mark said go in person' --answer b` → argv `update LG-31 --state resolved --reason Mark said
   go in person --answer b --json`; the 83-03 update line; exit 0.
5. Scoped wait: resolve answered `approvalMissing({scope: 'prod LG-12', found: [{url: <comment URL>, why: 'not-approver'}]})`
   → exit 3, the approval-missing lines in order, one call.
6. Wrong-session isolation: B7 (`AOFORGE_SESSION_ID=B7`) resolves a1's wait → `refusal('not-owner', {owner:
   session('a1')})` → exit 3 naming `a1`, `Nothing was written.`; exactly one call, with B7's identity; no retry.
7. `--answer c` → `bad-transition` → core's message; `resolve LG-31` without `--reason` → core's exit 2 shown.
8. `update LG-31 --state withdrawn --reason 'no longer needed'` → forwarded unchanged (no new verb).
9. `list --type wait --on mark --state open` → argv `list --type wait --on mark --state open --json`; two wait lines;
   no identity needed (an unset session id still runs).
10. `show LG-31` with a resolved wait (answer b, evidence URL) → the on/for/scope/options/answer/evidence lines.
11. `board` with core's markdown holding `## Waiting on people` → printed verbatim (no client section logic).
12. Contract 1.1 binary (no `wait` in its help): core's usage error for an unknown verb is shown with exit 2 and the
    hint `this aoforge-ledger has no waits: aof-tools ledger install` (from 83-15).
13. `ledger --help` lists wait and resolve; flag guard: `wait --bogus` → exit 1, nothing spawned.

Render units (Task 2, `work-ledger-render.waits.test.cjs`):
- R1. `renderWait` with on.human, on.name, options, no for; `renderItemLine` open and resolved waits; ESC in a title → `?`.
- R2. `renderWaitLine` exactly as the gotchas; no `Date` use (static scan of the module).
- R3. `renderRefusal` approval-missing with zero, one and three candidates.

E2E (Task 3, `work-ledger-waits-e2e.test.cjs`):
- E1. Gate as 83-03's e2e (`AOFORGE_LEDGER_BIN` + `AOFORGE_LEDGER_E2E_OK=1`, else `skip` with that reason); it sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` itself and refuses to run if the env names another repo. Session
  a1 creates an unscoped wait on a test handle → resolves it; session b2 resolving a1's second wait → not-owner; a scoped
  wait → resolve refused approval-missing. Every item it creates is resolved or withdrawn before it ends.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Precondition, then the wait fixtures (rows F1-F3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-wait-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-wait-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED → stop, write nothing, return the missing core TRD.
2. Fixtures before behavior (playbook habit 4): F1-F3 one at a time; compose 83-01's `session()`, `fixedTime()`,
   `refusal()`, `okList()`; every value hand-written. Shapes from the 04-02 SUMMARY (core wins).
  </action>
  <verify>mkdir -p $SP/83-07/tmp $SP/83-07/home && TMPDIR=$SP/83-07/tmp HOME=$SP/83-07/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-wait-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED per row before its builder, then exit 0 (83-01 rows unchanged)</verify>
  <done>Precondition met (or BLOCKED with nothing written); F1-F3 pass; commits `test(83-07): wait fixtures`, `feat(83-07): wait fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: `wait`, `resolve`, `list --on` and wait rendering (rows 1-13, R1-R3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waits.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.waits.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time: spawned row RED, the render unit it needs, then code.
1. VERBS: `wait` (no positional; forwardValues `--on --for --scope --option --title --repo`, `--option` repeatable;
   needsIdentity), `resolve` (the alias per codebase_examples); `list` gains `--on`.
2. Render per the gotchas; approval-missing and invalid-reference in `renderRefusal`.
3. Row 12's hint: when core answers exit 2 with an unknown-verb message for `wait` or `resolve`, append the install hint.
4. Registrations in the first row's commit: help `details` ("wait: ask a person; the wait is yours to resolve",
   "resolve: close your wait with a reason"), FLAG_SPEC `wait: {values: ['--on', '--for', '--scope', '--option',
   '--title', '--repo', '--session', '--session-id'], bools: ['--json']}`, `resolve: {values: ['--reason', '--answer',
   '--session', '--session-id'], bools: ['--json']}`, list gains `--on`; PROBES `'ledger wait': ['ledger', 'wait',
   '--on', 'mark', '--title', 't']`, `'ledger resolve': ['ledger', 'resolve', 'LG-1', '--reason', 'r']`.

# CRITICAL: the client never decides whether a wait may resolve; every refusal is core's.
  </action>
  <verify>mkdir -p $SP/83-07/tmp $SP/83-07/home && TMPDIR=$SP/83-07/tmp HOME=$SP/83-07/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waits.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.waits.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-13 and R1-R3 pass; 83-02, 83-03, 83-11 and 83-15 rows still green; commits test/feat (83-07).</done>
  <recovery>If core names the list flag differently (`--waiting-on`), forward core's name and record it; never alias two names.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Gated real-binary e2e on the test ledger (E1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-waits-e2e.test.cjs</files>
  <action>
E1 per the test list, modeled on 83-03's e2e (realBinaryEnv from 83-01, two session identities, cleanup in `after`).
Run it once enabled on a machine signed in to the test ledger (`aoforge-ledger setup` with AOFORGE_LEDGER_REPO set),
record the result in the SUMMARY; in the suite it reports `# skip` with its reason.
  </action>
  <verify>mkdir -p $SP/83-07/tmp $SP/83-07/home && TMPDIR=$SP/83-07/tmp HOME=$SP/83-07/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-waits-e2e.test.cjs → exit 0 with `# skip` and the reason; when enabled against AOCyberAI/aoforge-ledger-test → exit 0 with E1 passing</verify>
  <done>E1 skips by default and passes when enabled against the test ledger; commits test/feat (83-07).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- F1-F3, rows 1-13, R1-R3 pass; E1 skipped unless enabled.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing.
- `rg -n "'approve'" plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` prints nothing (no approve verb: 83-14).
- Full suite green.
</verification>

<success_criteria>
- A session can ask a person through the ledger, see what it waits on, and close its own wait; a scoped wait stays
  open until the approval is verified on GitHub, and the session is told exactly why and what the approver must do.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md`
(renderWaitLine's exact format for 83-17; the shapes confirmed against 04-02)
</output>
