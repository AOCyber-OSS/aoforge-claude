---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "07"
type: tdd
wave: 6
depends_on: ["83-03", "83-05", "83-12"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-02, WLC-05]
must_haves:
  truths:
    - "`aof-tools ledger wait|resolve|flush` pass through to core with core's exit codes and rendered results; `--on` takes a handle or a login and is forwarded unchanged (`heartbeat` is 83-11's long-lived verb)"
    - "The client never passes `--verified` (D-WL-2, widened 2026-12-10: only an approver, Mark or Justin, posting as themselves is verified, set by the core reducer). `ledger approve --channel session-direct --quote \"<text>\"` records UNVERIFIED with `--evidence prompt-digest:<sha>@<at>` when a prompt in THIS session within 24 h contains the quote as whole sentence(s), else `prompt-digest:none`, then opens `wait --on <approver> --scope <scope>` (the `--approver` value) asking that approver to `/approve` on the ledger issue and prints that link"
    - "`ledger approve --channel relay` exits 3 (relay-refused) before reaching core and prints the `ledger wait … --on <approver>` alternative"
    - "`ledger preflight --repo R --pr N [--json]` returns the ledger items linked to that PR, their verified and unverified approvals for `merge R#N`, and the 48 h window of repo items that reached merged or later; an unreachable ledger is reported as unavailable, never as 'no approvals'"
    - "Every mutating verb's refusal from core (not-owner, already-owned) is rendered with the owner and nothing else is sent"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "slice-2 verbs in VERBS, approve evidence lookup, preflight composition"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs, buildApproveArgs, buildPreflight]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs
      provides: "spawned CLI tests for wait, resolve, approve, flush, preflight"
  key_links:
    - from: "work-ledger-cli approve (session-direct)"
      to: "work-ledger-prompts.findApproval"
      via: "session id from client.resolveIdentity; evidence prompt-digest:<sha>@<at>"
      pattern: "findApproval"
    - from: "work-ledger-cli preflight"
      to: "client.run('list') + client.run('show')"
      via: "read-only composition, no core write"
      pattern: "buildPreflight"
---

# TRD 83-07: Waits, approvals and preflight: the later `aof-tools ledger` verbs

<objective>
Add the remaining WLC-02 verbs: `wait`, `resolve` and `flush` as passthroughs, `approve` with
session-direct verification against the 83-05 digests (relay refused before core), and `preflight`, a read-only
answer for a merge gate: the ledger items for a PR, their approvals and the recent same-repo merge window.

Purpose: WLC-02 (later verbs) and WLC-05 (verification half). Slice 3 (waits and approvals; slice 2 before the
orchestration plan renumbered the slices) needs core WL-09; the flush passthrough needs core WL-10. The
`heartbeat` verb is 83-11's long-lived, streamed verb (orchestration plan §12.3), not a passthrough here.
This TRD runs after 83-12 because both edit `work-ledger-cli.cjs`, help, flag-spec and PROBES.
Output: verb additions in `work-ledger-cli.cjs`, help/flag-spec/probe entries, a new spawned test file.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 4, 6, 7)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md (VERBS shape, cmdLedgerRoute)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-SUMMARY.md (findApproval API, verdict)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md (VERBS after 83-11/83-12; the claim pre-step and buildOperatorEvidence, the same shape as the approve pre-step)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs (spawned-test helpers to reuse)
Core plan §3.3 (wait), §3.4 (approval rules), §5.2 (wait/resolve/approve/flush flags), §7 (merge preflight), §12.2 Q3
(approver logins `mark_aocyber`, `justind_aocyber`; `ledger.json` `humans` maps `mark`, `justin`; `--on` accepts either).

Cross-repo dependency: wait/resolve/approve need core WL-09; flush WL-10. The merge-preflight hook
that will call `preflight` is Mark's user-level `merge-preflight.sh`, outside this repo and not on disk on 2026-12-10:
never edit it; `preflight` is the interface it (or anything) can call.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-07): <desc>" --files <paths>`.
- Tests: spawned `aof-tools ledger …` with `fake.env()`; HOME/TMPDIR under `$SP/83-07/`; prompt digests seeded with
  83-05 `recordPrompt` into the sandbox state dir; never the real `~/.claude`, GitHub or binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs).
</context>

<embedded_context>

<codebase_examples>
VERBS rows follow 83-03's table (`{forwardValues, forwardBools, positional, mutating, needsIdentity}`); FLAG_SPEC and
PROBES get one entry per new verb in the same commit (flag-guard-cli.test parity). The approve handler is the only
place this client adds a flag core receives (`--evidence`, from the digest lookup). `--verified` is never sent (D-WL-2).
</codebase_examples>

<anti_patterns>
- Accepting `--verified` or `--evidence` from the user for session-direct (the client derives them).
- Passing `--verified` on any channel. Only core's reducer sets verified, for an approver's own `/approve` comment
  (Mark or Justin; D-WL-2).
- Sending `--channel relay` to core, or treating any unknown channel as relay (unknown → exit 1 usage).
- Preflight computing subsystem overlap from file paths (the ledger has no paths; that is the caller's job) or
  treating a failed list as an empty window.
</anti_patterns>

<error_recovery>
- 83-05's verdict (HARNESS_CAN_DISTINGUISH true or false) only changes the evidence label (`harness-cannot-distinguish`).
  A session-direct approval is unverified either way (D-WL-2).
- Core's approve JSON differs from the 83-01 assumption once WL-09 lands: change the builder and renderer in one
  place, not the tests' expectations.
</error_recovery>

</embedded_context>

<gotchas>
- New VERBS (client flags `--session`, `--session-id`, `--json` as in 83-03):

  | verb | positional | forwarded values | forwarded bools | needs identity |
  |---|---|---|---|---|
  | wait | `<LG-n>` | --on --decision --option (repeatable) --scope | – | yes |
  | resolve | `<wait LG-n>` | --option --approval-evidence | – | yes |
  | approve | `<LG-n>` | --approver --scope --channel --evidence (github-comment / other-recorded only); client-only `--quote` | – | yes |
  | flush | – | – | – | no |
  | preflight | – | client-only `--repo` `--pr` | – | no |
- approve, session-direct: requires `--quote` (else exit 1 usage). `findApproval({sessionId, quote})`: matched →
  forward `--channel session-direct --evidence prompt-digest:<sha>@<at>`; not matched → forward
  `--channel session-direct --evidence prompt-digest:none`. Never `--verified` (D-WL-2). Then call core
  `wait <LG-n> --on <approver> --scope <scope>` (the `--approver` value), and print `recorded UNVERIFIED (verified
  only by the approver's own /approve):
  <reason or evidence>` plus the wait id and the ledger issue link, after core's result (reasons from 83-05: no-session-id, no-recorded-prompt, not-whole-sentence,
  harness-cannot-distinguish). The quote text is never forwarded or stored.
- approve, relay: exit 3, stdout `refused: relayed approvals are not recorded (relay-refused). Open a wait instead:
  aof-tools ledger wait <LG-n> --on <approver> --scope '<scope>'`; nothing spawned (no `version` either).
- preflight composition (all read-only, one `list` + N `show`):
  1. `list --repo R` → items; `linked` = items with a `pr` link whose URL ends `/<owner>/<name>/pull/<N>`
     (case-insensitive owner/name).
  2. `show` each linked item → approvals whose normalized scope is `merge R#N` or `merge https://github.com/R/pull/N`
     → `verified` (verified === true) and `unverified`.
  3. `window`: from step 1's items, those in state merged, staging, verified or prod with `state_since` within 48 h of
     now → `{available: true, hours: 48, items}`; if any such item lacks `state_since` → `{available: false, reason:
     'aoforge-ledger list JSON carries no state_since'}`.
  4. JSON: `{available: true, repo, pr, items: [ids], approvals: {verified, unverified}, window, generated_at}`; a
     failed list/show → `{available: false, reason}` with core's exit code (4 or 1). Text render: one line each for
     items, `verified approval: <approver> (<at>)` or `no verified approval recorded for merge R#N`, and the window.
  The route passes the real clock as `now`; `buildPreflight(listJson, showJsons, {repo, pr, now})` is pure and
  exported for unit rows. Spawned rows set `state_since` relative to the test's own clock (no clock env knob).
</gotchas>

## Test list

`work-ledger-cli.slice2.test.cjs`, outermost first (spawned CLI, then `buildPreflight` units).

1. `ledger wait LG-212 --on mark --decision "prod go?" --option yes --option no --scope "prod LG-212" --session-id
   A5` → forwarded in order, exit 0, rendered wait id; refused `not-owner` → exit 3 naming the owner, one call only.
   `ledger wait LG-212 --on justin --scope "prod LG-212" --session-id A5` → the argv carries `--on justin` unchanged
   (the client maps no handle to a login; core does, through `humans`).
2. `ledger resolve LG-230 --option yes` → forwarded, exit 0; `bad-transition` refusal → exit 3 with from/to.
3. `ledger flush` → exit 0 renders flushed/pending counts; flush answered offline → exit 4.
4. approve session-direct, matched: seed `recordPrompt({sessionId: A5, prompt: 'Looks good. Yes, merge 1626.'})`;
   `ledger approve LG-212 --approver mark --scope "merge AOCyberAI/aodex#1626" --channel session-direct --quote
   "yes, merge 1626" --session-id A5` → core approve argv contains `--evidence prompt-digest:<sha>@<at>`, never
   `--verified` and never the quote; then a core `wait LG-212 --on mark --scope "merge AOCyberAI/aodex#1626"` call;
   stdout says UNVERIFIED and gives the wait id; exit 0. With `--approver justind_aocyber` the wait call is
   `--on justind_aocyber`.
5. approve session-direct, digest recorded only for B7 → forwarded without `--verified`, evidence
   `prompt-digest:none`, stdout ends `recorded UNVERIFIED: no-recorded-prompt`.
6. approve with a partial-clause quote → unverified, reason `not-whole-sentence`.
7. In-process: `buildApproveArgs` with every combination of matched or unmatched and canDistinguish true or false →
   args never contain `--verified`. With canDistinguish false, the label is `harness-cannot-distinguish`.
8. approve `--channel relay` → exit 3 `relay-refused` + the wait alternative; fake log empty.
9. approve `--channel session-direct` without `--quote` → exit 1 usage; unknown channel → exit 1; `--verified` as a
   user flag → exit 1 unknown flag (flag guard).
10. approve `--channel github-comment --evidence <url>` → forwarded as given, no `--verified`.
11. approve refused `not-owner` by core → exit 3 naming the owner; one approve call; the prompt store unchanged.
12. `ledger preflight --repo AOCyberAI/aodex --pr 1626 --json` (list: LG-212 linked + LG-213 merged 3 h ago + LG-150
    merged 60 h ago; show LG-212: one verified, one unverified approval) → JSON per the gotchas: items [LG-212],
    verified 1, unverified 1, window items [LG-213]; text mode prints the three lines.
13. preflight with list offline → exit 4, JSON `{available: false, reason: 'offline'}`; never `approvals: {verified:
    []}`.
14. preflight without `--repo` or `--pr` → exit 1 usage, nothing spawned.

Units:
15. `buildPreflight`: PR URL matching ignores case and a trailing slash; scope matching accepts both forms; an item in
    the window without `state_since` → window unavailable with the reason.
16. help: `aof-tools ledger --help` lists every verb in VERBS (8 from 83-03; 7 from 83-11: submit, withdraw, bump,
    pair, queue, footprint, heartbeat; 3 from 83-12: orchestrate, decide, hold; and these 5: wait, resolve, approve,
    flush, preflight: 23); flag-guard and flag-spec suites green with the new entries.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: wait, resolve, flush and approve (rows 1-11, 16)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Rows one at a time. Add the three passthrough rows to VERBS. Add an `approve` pre-step in `cmdLedgerRoute` that runs
before `client.run`: validate channel (`session-direct`, `github-comment`, `other-recorded`; `relay` → the refusal
with exitCode 3 and return; anything else → usage, exit 1); for session-direct require `--quote`, resolve identity,
build the forwarded args with a pure, exported `buildApproveArgs({forward, quote, identity, canDistinguish})` that
calls `findApproval` (strip `--quote`). After core answers 0 on an
unmatched approval, append the UNVERIFIED line. help.cjs: extend usage/details with the new verbs; flag-spec and
PROBES: one entry per new verb, `--quote` listed for approve, `--verified` NOT listed.
  </action>
  <verify>mkdir -p $SP/83-07/tmp $SP/83-07/home && TMPDIR=$SP/83-07/tmp HOME=$SP/83-07/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-11 and 16 pass; slice-1 tests still green; commits test/feat (83-07).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: preflight (rows 12-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs</files>
  <action>
Rows 12-15 one at a time. Implement `buildPreflight` (pure) and the `preflight` route: usage check, `client.run('list',
['--repo', repo])`, then `client.run('show', [id])` per linked item (stop at the first failure and report it as
unavailable with that code), then `buildPreflight`; `--json`/`--raw` print the JSON, else the three text lines;
exitCode 0 when available.

# CRITICAL: preflight writes nothing (no core write verbs, no local state).
  </action>
  <verify>mkdir -p $SP/83-07/tmp $SP/83-07/home && TMPDIR=$SP/83-07/tmp HOME=$SP/83-07/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.slice2.test.cjs → rows 12-15 pass (exit 0)</verify>
  <done>preflight returns items, approvals and the window, and reports an unreachable ledger as unavailable; commits test/feat (83-07).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-16 pass; slice-1 rows from 83-03 still pass.
- `grep -n "'--verified'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 4 (revised for D-WL-2): the client never sets verified. A session-direct approval is recorded
  unverified, with digest evidence and a wait on the approver (Mark or Justin). A relayed approval is refused and turned into a wait
  suggestion.
- A merge gate can call `aof-tools ledger preflight --repo R --pr N --json` and tell "no approval" from "ledger down".
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md`
</output>
