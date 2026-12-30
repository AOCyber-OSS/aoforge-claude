---
objective: 99-overlap-check-and-work-bundles
trd: "07"
type: tdd
wave: 7
depends_on: ["99-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-approve-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs
autonomous: true
requirements: [OVL-03, OVL-04, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "Approval tells only the finding's other sessions, refuses an owner who is not a member, and never writes in a worktree or another session's ledger item."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Nothing is created until `aof-tools overlap approve <id> --yes` is run after Mark says yes; every other path only reports"
    - "On approval with a ledger set up, a ledger-batch bundle creates the batch and each other session gets a wait naming the bundle; with no ledger, each other unit's GitHub issue or PR gets one comment and units with no GitHub item are listed to tell by hand"
    - "A second approve of the same id does nothing, and a partly failed approve retries only the failed steps"
    - "After a successful `ledger claim` or `ledger submit`, the session sees the overlaps that touch that work on stderr, within 20 seconds, and the verb's output and exit code are unchanged"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs"
      provides: "approve({id, yes, owner, cwd, home, env, now}) and the approvals journal"
      exports: ["approve", "MAX_COMMENTS", "REPORT_MAX_AGE_MS"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs"
      provides: "scopedCheck({verb, positional, forward, cwd, env, home, now}) → note lines for claim and submit"
      exports: ["scopedCheck", "subjectOf", "SCOPED_BUDGET_MS"]
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs"
      via: "client.run('new', ['--type', 'batch', ...]) and client.run('wait', ['--on', ...])"
      pattern: "run\\('new'"
    - from: "plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs"
      via: "after core's claim/submit exits 0"
      pattern: "scopedCheck"
---

<objective>
Make a proposed bundle real only on Mark's yes (`overlap approve <id> --yes`): create the ledger batch when a ledger is
set up and tell the sessions involved; and run the overlap check on claim and on submit.

Purpose: OVL-03 (nothing created until Mark approves; on approval the batch is created and the sessions told), OVL-04
(on claim and submit) and OVL-05 (no ledger: report only, no batch; bounded reads). Mark 2026-12-30: "propose a bundle
(owner, PR or ledger batch); nothing is created until Mark approves. On approval, create the ledger batch (when a
ledger is set up) and tell the sessions involved."
Output: `overlap/approve.cjs`, `overlap/scoped.cjs`, the `approve` subcommand, the ledger CLI hook and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-approve-fixtures.cjs   ← CREATE
├── __fixtures__/overlap-gh-fake.cjs             ← MODIFY (comment writes)
├── help.cjs, gh-seam.repo.test.cjs              ← MODIFY
├── work-ledger-cli.cjs                          ← MODIFY
├── work-ledger-cli.overlap.test.cjs             ← CREATE
└── overlap/
    ├── approve-fixtures.test.cjs                ← CREATE
    ├── approve.cjs / approve.test.cjs           ← CREATE
    ├── scoped.cjs / scoped.test.cjs             ← CREATE
    ├── overlap-cli.cjs / overlap-cli.test.cjs   ← MODIFY (approve)
    └── run.cjs / run.test.cjs                   ← MODIFY (a touches: subject)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Ledger verbs approve uses (core contract 1.x, plugin `work-ledger-cli.cjs` VERBS):

```
new  --type task|batch|test-run --repo OWNER/NAME --title TEXT [--batch LG-n] [--for KEY] [--link URL]...
     → {ok: true, item: {id: 'LG-230', type: 'batch', ...}}          (fixtures: okItem(batch()))
wait --on HANDLE|SESSION --title TEXT [--for LG-n|PR-URL] [--scope ...] [--option ...] [--repo OWNER/NAME]
     → okItem(waitItem())
update LG-n [--batch LG-n|none]   — "change an item you own": approve never runs it on another session's item
```
Call core only through `client.run(verb, args, {env, home, needsIdentity: true})` (it appends `--json`, sets the
session identity, never throws; exit 3 refused, 4 offline). Tests: `installFakeLedger({scenario: {new: okItem(batch()),
wait: [okItem(waitItem()), offline()]}})`, `fake.readCalls()`.

GitHub comments go through `gh-client.ghWrite(['issue', 'comment', String(n), '-R', slug, '--body', text])` (and
`['pr', 'comment', ...]` for a PR): budgeted, paced, retried. Tests install the overlap gh fake from 99-03 extended to
record these two write shapes (strict: anything else is unsupported).

The ledger CLI route (`work-ledger-cli.cjs` `cmdLedgerRoute`, around line 345): core runs, `process.exitCode =
result.code`, then `afterExplicit(parsed, explicit, result)` (83-21), then `--raw`/`--json` prints core's JSON exactly,
else the renderer's text. Add the overlap check after `afterExplicit`, only for `claim` and `submit` with code 0,
writing its lines to stderr so stdout stays core's.

Core already returns `overlaps` on claim (okClaim's `overlaps?`) between ledger items. The plugin's check adds what the
ledger does not hold: worktrees, branches, PRs not yet submitted, GitHub claims and plans.

Who approves: `work-ledger-session-name.humanHandle({env, home})` (AOFORGE_HUMAN, else the cached human.json), written
into the approval record and the texts as "Approved by <handle>." (else "Approved by the operator.").
</codebase_examples>

<anti_patterns>
- No automatic path (report, show, --for, --plan, the claim/submit check, the sweep in 99-08) may call `approve` or
  create a batch, a wait or a comment.
- Never `ledger update` another session's item and never write in any worktree.
- Never post more than MAX_COMMENTS (6) comments for one approval, and never on an issue or PR outside the finding.
- Do not change the ledger verbs' stdout, JSON or exit codes.
- Do not import `lib/resources/` or touch `hooks/gate-agents.js` (objective 98).
</anti_patterns>

<error_recovery>
- A step that fails (refused, offline, gh error) is recorded with its reason; the others still run when they do not
  depend on it (the waits of a ledger-batch bundle depend on the batch: without the batch id they are skipped).
  Exit 1; running the same approve again runs only the steps not yet ok.
- The claim/submit check never fails the verb: any error is one stderr line "overlap check skipped: <reason>".
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time, outermost first.
</context>

<gotchas>
- `approve` reads the finding from `<state>/overlap/last.json`, never recomputes it: what Mark approved is what he
  saw. A report older than REPORT_MAX_AGE_MS (24 h) is refused: "run aof-tools overlap again".
- The approvals journal `<state>/overlap/approvals.jsonl` is append-only; the latest line for an id wins.
- A claim of a resource key (`namespace:name`) or a lane (`--operator`) is not work: no check. `claim LG-n --touches
  A,B` checks the intent footprint of those subsystems in the current repo; `claim LG-n` alone checks the current
  branch; `submit <PR-URL>` checks that PR.
- `AOFORGE_OVERLAP=off` turns the claim/submit check off (documented in 99-08).
</gotchas>

## Test list

Fixtures (`overlap/approve-fixtures.test.cjs`):

F1. `approveWorld({ledger})` builds 99-06's cliWorld, runs `overlap --json` once to write `last.json`, and returns the
    fixture's conflict ids (ledger-batch, one-pr, sequence) and an opportunity id; the gh fake records `issue
    comment` and `pr comment` writes; the ledger fake answers `new` and `wait`.
F2. wrong-owner: the world's conflict ov-batch has members owned by b7 and c1; the running session is a5.

Approve, outermost first (`overlap/approve.test.cjs` and `overlap/overlap-cli.test.cjs`):

1. `overlap approve <id>` without `--yes` → exit 1 "run it only after Mark says yes", and the fakes record no call.
2. Unknown id → exit 1; a `last.json` 25 h old → exit 1 "run aof-tools overlap again"; no saved report → exit 1.
3. Ledger set up, ledger-batch bundle: `new --type batch --repo o/alpha --title <text> --link <PR urls>`, then one
   `wait --on <session> --for LG-230 --title <text>` per other session; output lists each step; exit 0; the texts say
   "Approved by <handle>."
4. Ledger set up, one-pr or sequence bundle: no batch; one wait per other session `--for <owner's PR url>`.
5. No ledger: one comment per other unit with a GitHub item (`issue comment` or `pr comment` on that repo), at most 6;
   a worktree-only unit → "tell <session> by hand: <text>" line; output says "no ledger: no batch created".
6. Partial failure: the second wait answers offline → exit 1 with the reason; approving again runs only that wait.
7. Approving again after success → exit 0 "already approved", no call.
8. An opportunity id: waits (ledger) or tell-by-hand lines for the member plans' owners; never a batch.
9. wrong-owner: `--owner a5` on ov-batch (a5 owns no member) → exit 1 and no call; waits never go to the approving
   session or to a session outside the finding; no file under any fixture worktree changes.

Claim and submit (`overlap/scoped.test.cjs`, `work-ledger-cli.overlap.test.cjs`):

10. `subjectOf`: `submit <PR-URL>` → the PR; `claim LG-212 --touches billing,dashboard` → `touches:billing,dashboard`;
    `claim LG-212` → the current branch; `claim lane:x` and `claim LG-1 --operator h` → null.
11. run.cjs: `--for touches:billing` makes a claim unit owned by the running session with the intent footprint
    (99-01 Intent rule: named subsystems, no barriers), reported against the others.
12. After a fake `ledger submit <PR-URL>` exit 0: stderr has at most 3 finding lines and "aof-tools overlap --for
    <PR-URL>"; stdout and the exit code equal the run without the check; with `--json` stdout is core's JSON exactly.
13. A failing check (gh fake down, budget 0) → one stderr line "overlap check skipped: ..."; exit code unchanged.
14. `AOFORGE_OVERLAP=off` → no check, no read.
15. Core exits non-zero → no check.
16. wrong-owner: after the claim check the ledger fake recorded no `new` and no `wait`, and the gh fake no write.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Approve fixtures (ledger and GitHub write fakes)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-approve-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs</files>
  <action>
`approveWorld({ledger = true, waitAnswers})`: build `cliWorld({ledger})` (99-06), make sure it holds three conflicts
whose bundles are ledger-batch (two PRs in o/alpha, owners b7 and c1), one-pr and sequence, plus one opportunity
(extend the world's inputs if needed, through the earlier fixtures' options); run `runOverlapCli({argv: ['--json']})`
to write `last.json`; return the ids. Ledger scenario: `new: okItem(batch())`, `wait: waitAnswers || okItem(waitItem())`.
Extend `__fixtures__/overlap-gh-fake.cjs`'s recognized argv with `issue comment <n> -R <slug> --body <text>` and `pr
comment ...` (record them in `writes`), only if 99-03's fake does not have them; keep it strict. no_llm_test_data.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs exits 0</verify>
  <done>F1 and F2 pass; the world has one finding of each vehicle.</done>
  <recovery>If 99-03's fake already records comment writes, leave overlap-gh-fake.cjs unchanged and say so in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: approve.cjs and `overlap approve` (test list 1-9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs, plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</files>
  <action>
One test at a time, outermost (the CLI) first.

```
approve({id, yes, owner, cwd, home, env, now}):
  refuse unless yes
  report = read last.json (refuse missing / older than 24 h); f = find id in conflicts or opportunities
  prior = latest journal line for id; if every step ok → "already approved"
  if owner: refuse unless owner is a member unit's owner session; else owner = f.bundle.owner
  steps = f.bundle.steps with "Proposed" → "Approved by <handle>." in the texts
  ledger = client.isConfigured(): ledger-new-batch → run('new', ['--type','batch','--repo',slug,'--title',t, ...links])
           ledger-wait → run('wait', ['--on', session, '--title', t, '--for', batchId || ownerPrUrl])
  no ledger: comment steps via ghWrite (≤ MAX_COMMENTS), tell-by-hand printed; never a batch
  append {id, at, by, owner, vehicle, steps: [{do, target, ok, ref, error}]} to approvals.jsonl
  exit 0 when all ok, else 1
# CRITICAL: skip steps already ok in the latest journal line
```
Add `approve <id> --yes [--owner <session>]` to the CLI, the help usage and details ("creates the batch or tells the
sessions; run it only after Mark says yes"), and `overlap/approve.cjs` to gh-seam's GUARDED list (it writes through
ghWrite, never a spawn).
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs exits 0</verify>
  <done>Cases 1-9 pass; without --yes nothing is called; with no ledger no batch is ever requested.</done>
  <recovery>If core refuses `wait --on <session>` for a session it does not know, record the refusal as the step's error, print "tell <session> by hand", and note it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The check on claim and submit (test list 10-16)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs, plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs</files>
  <action>
One test at a time. `SCOPED_BUDGET_MS = 20000`. `subjectOf({verb, positional, forward})` (case 10). `scopedCheck({verb,
positional, forward, cwd, env, home, now})` → `{lines}`: subject null or `AOFORGE_OVERLAP=off` → `[]`; else
`runOverlap` with `forSubject`, budget 20 s, repos narrowed to the current repo and the subject's repo, GitHub caps
issues 30 and prs 30; lines: up to 3 `"overlap: <id> <level> <other unit> (<owner>): <shares>"` and `"see: aof-tools
overlap --for <subject>"`; on error `["overlap check skipped: <reason>"]`.
In run.cjs accept `forSubject` `touches:<a,b>`: a synthetic unit `${repo}#claim:touches` owned by the running session
with the Intent footprint (named subsystems, their declared writes/reads, no barriers); a name the map does not declare
is a warning, not an error.
In work-ledger-cli.cjs, after `afterExplicit`: `if ((parsed.verb === 'claim' || parsed.verb === 'submit') &&
result.code === 0)` write each line to stderr (lazy `require('./overlap/scoped.cjs')`, wrapped in try/catch), before
stdout is printed or after, but never into stdout.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 10-16 pass; the existing ledger CLI tests still pass unchanged; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If an existing work-ledger-cli test asserts an empty stderr after claim or submit, set AOFORGE_OVERLAP=off in that test's env rather than weakening the new check, and say so in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "approve(" plugins/aoforge/aoforge/bin/lib/overlap/run.cjs plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` prints nothing.
- `git diff --stat` shows nothing under `plugins/aoforge/aoforge/bin/lib/resources/` or `plugins/aoforge/hooks/gate-agents.js`.
</verification>

<success_criteria>
- Approval is the only path that creates anything, needs --yes, is idempotent, and tells only the finding's sessions.
- No ledger: no batch, comments and by-hand lines instead.
- Claim and submit show the overlaps of that work without changing the verb's result.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-07-SUMMARY.md`
</output>
