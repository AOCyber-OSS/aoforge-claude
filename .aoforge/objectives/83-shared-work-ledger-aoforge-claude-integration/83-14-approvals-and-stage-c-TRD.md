---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "14"
type: tdd
wave: 7
depends_on: ["83-07", "83-16"]
core_depends_on: ["AOCyberAI/aoforge 04-03 (`approvals LG-n [--scope S]`, `approvals --pr URL`: verified from GitHub)", "AOCyberAI/aoforge 04-04 (`approve` in the approver's own terminal; the prod gate prod-needs-approval; relay-refused, person-required, not-approver)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-approval-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-approval-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.approvals.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.approvals.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
  - plugins/aoforge/hooks/merge-preflight.js
  - plugins/aoforge/hooks/merge-preflight.test.js
autonomous: true
requirements: [WLC-05, WLC-02, WLC-04]
must_haves:
  truths:
    - "`aof-tools ledger approvals LG-n [--scope S]` and `aof-tools ledger approvals --pr <URL>` show every candidate approval core read from GitHub, verified or not, and why not; the client never decides what counts"
    - "There is no client `approve`: the client always runs as a session (AOFORGE_HARNESS=claude), and core refuses approve in sessions; the approver approves on GitHub or runs `aoforge-ledger approve <scope>` in their own terminal, and every message says so"
    - "`update LG-n --state prod` without a verified approval shows core's prod-needs-approval: the scope, each candidate and why it failed, and the wait command (rewritten to `aof-tools ledger wait …`); relay-refused, person-required and not-approver are rendered with their fields; nothing is written"
    - "The merge preflight's ask shows Stage C from `approvals --pr <URL>`: the verified approvals on the PR's head (approver, channel) or none with each candidate's why; a reviews error is shown as Stage C unknown; Stage C never denies and never allows"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-approval-fixtures.cjs
      provides: "hand-built approvals answers and the four approval refusals"
      exports: [approvalView, okApprovals, approvalsReviewsError, prodNeedsApproval, relayRefused, personRequired, notApprover, APPROVAL_ASSUMPTIONS]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "renderApprovals, renderStageC; prod-needs-approval, relay-refused, person-required, not-approver in renderRefusal"
      exports: [renderApprovals, renderStageC]
  key_links:
    - from: "work-ledger-cli VERBS approvals"
      to: "aoforge-ledger approvals … --json"
      via: "client.run, no identity needed (a read)"
      pattern: "'approvals'"
    - from: "hooks/merge-preflight.js Stage C"
      to: "client.run('approvals', ['--pr', url]) then renderStageC"
      via: "spawnSync seam, 8 s, only when the ledger is configured and Stage A did not deny"
      pattern: "renderStageC"
---

# TRD 83-14: Approvals from GitHub, the prod gate's refusals, and Stage C in the merge preflight

<objective>
Show approvals the way core now records them (R7): verified from GitHub, never written by a session. Add `aof-tools
ledger approvals`, render the four approval refusals (including the prod gate's), and complete the merge preflight
with the runbook's Stage C from `approvals --pr` (R8).

Purpose: WLC-05 (approvals displayed, never recorded by sessions; a relayed yes becomes a wait), WLC-02 (the prod
state's new refusal), WLC-04 (Stage C). Brought back by Revision 2 (2026-12-22): 83-05's prompt-digest approval
recording stays cut; R7 replaced it with approvals verified on GitHub. **Waits on core 04-03 and 04-04.**
Output: approval fixtures, the `approvals` verb, approval rendering, Stage C in `merge-preflight.js`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 2: against the re-plan of 2026-12-22", Decision 7 revised)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md (wait verbs, approval-missing render)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-16-SUMMARY.md (decide table, Stage B lines, the Stage C placeholder line)
@plugins/aoforge/hooks/merge-preflight.js and merge-preflight.test.js, hooks/__fixtures__/merge-preflight-fixtures.js (83-16)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, work-ledger-render.cjs
Core, READ ONLY (or core main once objective 4 is merged): `.aoforge/objectives/04-waits-and-approvals/04-03-TRD.md`,
`04-04-TRD.md` and their SUMMARYs (they win over the shapes below), `workledger/contract/protocol.md` §5 and §7.

**Waits on core 04-03 (Tasks 1-3) and 04-04 (the refusals in Task 2).** Task 1 starts with the precondition.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-14): <desc>" --files <paths>`.
- Tests: the 83-01 fake answering from these builders; the gh shim for the preflight; HOME/TMPDIR under `$SP/83-14/`;
  never real GitHub, gh or a real core binary (core's own e2e proves verification; the client renders).
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). No LLM-generated test data.
</context>

<embedded_context>

<codebase_examples>
Stage B lines in merge-preflight.js (83-16) are built from `client.run` results and joined into one ask reason; the
Stage C placeholder line `Stage C: ask before merging unless durably authorized for this run.` is replaced here by
`renderStageC(result)` followed by the same sentence.
</codebase_examples>

<anti_patterns>
- A client `approve` verb, or forwarding an approval from chat, a subagent or another session into any command.
- Counting, filtering or re-judging approvals (`verified` and `why` are core's, computed from GitHub).
- Stage C turning the ask into a deny or an allow, or running when Stage A denied.
- Showing a reviews error as "no approvals" (unknown is not none).
</anti_patterns>

<error_recovery>
- Core's approvals JSON differs (04-03 SUMMARY): change the builders and lines, record it in APPROVAL_ASSUMPTIONS.
- 83-16's tests pin the placeholder Stage C line: change those expectations in the same commit as row 12.
</error_recovery>

</embedded_context>

<gotchas>
- Precondition (Task 1, step 1): core's 04-03 SUMMARY exists and the discovered binary lists `approvals`; Task 2's
  refusal rows also need 04-04's SUMMARY (`approve` listed). Missing 04-04 only → build the rest, leave those rows
  BLOCKED in the SUMMARY.
- `approvals --json` → `{ok, scope?, target, target_item?, approvals: [{channel: 'comment'|'review', url, login,
  approver?, at, scope, commit?, verified, why?}], reviews_error?}`; exit 0 even when nothing verifies; gh signed out →
  exit 1 with comment approvals listed and `reviews_error`.
- Refusals (04-01/04-04): `prod-needs-approval {scope, found: [{url, why}], wait_command}`; `relay-refused {need:
  'own-terminal', wait_command}`; `person-required {kind, source}`; `not-approver {login}`.
- Render: `renderApprovals(json)` → header `approvals for <target> (<scope or "any scope">):`; verified → `✓ <approver>
  (<login>) <channel> <at> <url>`; not → `✗ <login> <channel> <at>: <why> <url>`; none → `none found`; reviews_error →
  `reviews unknown: <reviews_error>`; a closing line when none verified: `the approver gives it: an approving review on
  the PR's head commit, or a comment \`/approve <scope>\` on the ledger item`. Every string sanitized.
- prod-needs-approval → `refused (prod-needs-approval): <message>`, the candidates as above, `wait for it: <wait_command
  through toClientCommand>`, `Nothing was written.` relay-refused → `an approval is given by the approver in their own
  terminal or on GitHub, never from a session; to ask: <wait_command>`. person-required → `<kind> sign-ins cannot
  approve (source <source>)`. not-approver → `<login> is not an approver`.
- `renderStageC(result)`: ok with ≥ 1 verified on the head → `Stage C: approved on GitHub by <approver> (<channel>, head
  <12 of commit>)` (each, ≤ 3); ok, none verified → `Stage C: no verified approval on this PR's head` + `(<login> <why>)`
  per candidate, ≤ 3; exit 1 with reviews_error → `Stage C unknown: <reviews_error>`; other failures or unconfigured →
  `Stage C: no work ledger answer (<reason>)`. Then always `ask before merging unless durably authorized for this run.`
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-approval-fixtures.test.cjs`):
- F1. `approvalView()` → `{channel: 'review', url: 'https://github.com/AOCyberAI/eden-biz/pull/1429#pullrequestreview-1',
  login: 'mark_aocyber', approver: 'mark', at: fixedTime(1), scope: 'merge AOCyberAI/eden-biz#1429', commit: <40 hex B>,
  verified: true}`; `approvalView({verified: false, why: 'stale-head', login: 'justind_aocyber'})` drops `approver`.
- F2. `okApprovals({target, scope, approvals})` → code 0; `approvalsReviewsError()` → code 1 with `reviews_error: 'gh
  is not signed in: gh auth login'`; deterministic.
- F3. `prodNeedsApproval`, `relayRefused`, `personRequired`, `notApprover` through 83-01's `refusal()` with the fields
  above; `wait_command` = `aoforge-ledger wait --on mark --for LG-12 --scope 'prod LG-12' --title 'prod LG-12'`.

CLI (Task 2, `work-ledger-cli.approvals.test.cjs` and `work-ledger-render.approvals.test.cjs`):
1. `approvals LG-12 --scope 'prod LG-12'` → argv `approvals LG-12 --scope prod LG-12 --json`; one verified and one
   `not-approver` candidate → the ✓ and ✗ lines in core's order; exit 0; no identity needed.
2. `approvals --pr https://github.com/AOCyberAI/eden-biz/pull/1429` → argv `approvals --pr <url> --json`; a `stale-head`
   review → `✗ … stale-head`; none verified → the closing line.
3. `approvalsReviewsError()` → exit 1, comment candidates still printed, `reviews unknown: gh is not signed in: gh auth
   login`; never `none found` alone.
4. `update LG-12 --state prod` answered `prodNeedsApproval(…)` → exit 3, the candidates, `wait for it: aof-tools ledger
   wait --on mark --for LG-12 --scope 'prod LG-12' --title 'prod LG-12'`, `Nothing was written.`; one call.
5. relay-refused, person-required, not-approver → their lines (core reaches the client through any verb that returns
   them; tested through `update` with the fake).
6. Wrong-session isolation: B7's `update LG-12 --state prod` on a1's item → not-owner naming a1, one call; the
   approvals read for B7 shows the same candidates as for A1 (a read is not session-scoped; the log shows each
   identity unchanged).
7. `aof-tools ledger approve prod LG-12` → exit 1 before anything is spawned: `approvals are given by the approver on
   GitHub or with \`aoforge-ledger approve\` in their own terminal; a session never approves`. `ledger --help` lists
   approvals and that line.
8. Render units: `renderApprovals` for verified, unverified, none, reviews_error, ESC in a login; `renderStageC` for
   each case in the gotchas.

Stage C (Task 3, `hooks/merge-preflight.test.js` additions):
9. Stage A passes (83-16 row 1 setup) and `approvals --pr <url>` answers one verified review → the ask reason holds
   `Stage C: approved on GitHub by mark (review, head <12>)` and the ask-before-merging line; still `ask`.
10. None verified (two candidates, `not-approver`, `stale-head`) → `Stage C: no verified approval …` with both whys; `ask`.
11. reviews_error → `Stage C unknown: …`; approvals offline or ledger unconfigured → `Stage C: no work ledger answer
    (…)`; `ask` in every case; never `allow`.
12. Stage A deny (stale base) → no `approvals` call (the fake log); the deny reason unchanged from 83-16.
13. The fake log across rows 9-12 holds no write verb (`claim`, `update`, `wait`).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Precondition, then the approval fixtures (rows F1-F3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-approval-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-approval-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED on 04-03 → stop, write nothing.
2. Fixtures before behavior: F1-F3 one at a time, composing 83-01's `fixedTime()`, `refusal()`; every value
   hand-written; shapes from the 04-03/04-04 SUMMARYs (core wins; differences in APPROVAL_ASSUMPTIONS).
  </action>
  <verify>mkdir -p $SP/83-14/tmp $SP/83-14/home && TMPDIR=$SP/83-14/tmp HOME=$SP/83-14/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-approval-fixtures.test.cjs → RED per row before its builder, then exit 0</verify>
  <done>Precondition met (or BLOCKED with nothing written); F1-F3 pass; commits `test(83-14): approval fixtures`, `feat(83-14): approval fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: `approvals`, the approval refusals and the no-approve line (rows 1-8)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.approvals.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.approvals.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one row at a time. VERBS `approvals` (positional 0-1, forwardValues `--scope --pr`, no identity); a
client-only `approve` row that prints row 7's line and exits 1 without spawning (FLAG_SPEC `approve: {values: [],
bools: []}`: the guard checks only `--` tokens, so the scope words pass through to that message). Render per the gotchas; the four refusals in
`renderRefusal`. Registrations in the first row's commit: help `details` for approvals and the approve line; FLAG_SPEC
`approvals: {values: ['--scope', '--pr'], bools: ['--json']}`; PROBES `'ledger approvals': ['ledger', 'approvals',
'LG-1']`, `'ledger approve': ['ledger', 'approve', 'prod', 'LG-1']`.

# CRITICAL: nothing in the client sets or reads `verified`; it prints core's.
  </action>
  <verify>mkdir -p $SP/83-14/tmp $SP/83-14/home && TMPDIR=$SP/83-14/tmp HOME=$SP/83-14/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.approvals.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.approvals.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waits.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-8 pass (or the 04-04 rows BLOCKED and listed); earlier rows green; commits test/feat (83-14).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Stage C in the merge preflight (rows 9-13)</name>
  <files>plugins/aoforge/hooks/merge-preflight.js, plugins/aoforge/hooks/merge-preflight.test.js</files>
  <action>
Rows one at a time. In the ask path only, after Stage B: `client.run('approvals', ['--pr', url], {timeoutMs})` →
`renderStageC(result)` replaces 83-16's placeholder line. Unconfigured ledger → the `no work ledger answer` line
without a spawn. Synchronous (spawnSync) like the rest of the hook.
  </action>
  <verify>mkdir -p $SP/83-14/tmp $SP/83-14/home && TMPDIR=$SP/83-14/tmp HOME=$SP/83-14/home node --test plugins/aoforge/hooks/merge-preflight.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 9-13 pass; 83-16 rows green (placeholder expectations updated); commits test/feat (83-14).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- F1-F3 and rows 1-13 pass.
- `rg -n -e "verified *=" -e "verified: *true" plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs plugins/aoforge/hooks/merge-preflight.js` prints nothing (fixtures excepted).
- `rg -n "'allow'" plugins/aoforge/hooks/merge-preflight.js` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- A session sees exactly which approvals GitHub holds for a scope or a PR, and why the others do not count; prod
  without one is refused with the wait to create; no session can approve; a hand merge shows Stage C beside A and B.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-14-SUMMARY.md`
</output>
