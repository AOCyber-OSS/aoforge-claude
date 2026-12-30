---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "29"
type: tdd
wave: 14
depends_on: ["83-28"]
files_modified:
  - plugins/aoforge/hooks/answer-rewake.sh
  - plugins/aoforge/hooks/answer-rewake.js
  - plugins/aoforge/hooks/answer-rewake.test.js
  - plugins/aoforge/hooks/work-ledger-attention.js
  - plugins/aoforge/hooks/work-ledger-attention.pickup.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answers.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs
  - CLAUDE.md
autonomous: true
requirements: [WLC-15]
must_haves:
  truths:
    - "A session that ended its turn on a question, a vote, a review or an approval wait and sits idle is woken the moment Mark's answer from the list arrives (an asyncRewake Stop hook exits 2), and continues with the answer, who typed it and the exact command that closes the wait"
    - "An approval Mark gave with Touch ID (then `waiting approved`, 83-27) wakes the waiting session with 'approved, re-check the gate'; it never carries a yes of its own"
    - "When the wake window has passed, the answer is delivered at the session's next prompt (UserPromptSubmit context) or by `aof-tools ledger answers`, exactly once"
    - "Automatic question waits close in the ledger after delivery (a resolve op the worker writes as the owner); explicit waits are closed by the session itself with the command the message carries"
    - "One waiter per session, waiting in /bin/sh; it ends silently when the session has no open wait left or its deadline passes; it only reads its own session's inbox and checks each record with validateAnswer"
  artifacts:
    - path: plugins/aoforge/hooks/answer-rewake.sh
      provides: "the Stop hook command (asyncRewake): prepare, poll, wake"
    - path: plugins/aoforge/hooks/answer-rewake.js
      provides: "prepare (open records, the waiter lock), check (validate, format, mark delivered, resolve op), formatDelivery (shared with the pickup and `ledger answers`)"
      exports: [formatDelivery]
  key_links:
    - from: "hooks.json Stop"
      to: "answer-rewake.sh with asyncRewake true"
      via: "exit 2 with the delivery text on stderr wakes the idle session (83-28 P4)"
      pattern: "asyncRewake"
    - from: "work-ledger-attention.js UserPromptSubmit"
      to: "answer-rewake.formatDelivery for undelivered records"
      via: "additionalContext, then markDelivered"
      pattern: "formatDelivery"
---

# TRD 83-29: Answers reach an idle session

<objective>
Deliver Mark's answers from the list to sessions that are not at a dialog but idle after asking (a question in their
last message, a mockup vote, a review, an approval wait): wake them at once with Claude Code's `asyncRewake`, and
otherwise hand the answer over at their next prompt or on request.

Purpose: WLC-15 (83-CONTEXT "Revision 4", R4-2, R4-6). aoforge-claude#175.
Output: `answer-rewake.sh` and `.js`, the next-prompt pickup, `aof-tools ledger answers`, the Stop entry.
</objective>

<file_tree>
plugins/aoforge/hooks/
├── answer-rewake.sh                     ← CREATE
├── answer-rewake.js                     ← CREATE
├── answer-rewake.test.js                ← CREATE
├── work-ledger-attention.js             ← MODIFY (pickup)
└── work-ledger-attention.pickup.test.js ← CREATE
plugins/aoforge/aoforge/bin/lib/
├── work-ledger-waiting-cli.cjs          ← MODIFY (`ledger answers` handler)
└── work-ledger-cli.answers.test.cjs     ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": hook research, R4-6)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-28-SUMMARY.md (P4: does asyncRewake wake an idle session; P5: the timeout cap; the answer-wait shell loop to copy)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-27-SUMMARY.md (answer record, validateAnswer, markDelivered, `waiting approved`)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md and 83-21-SUMMARY.md (records: auto kinds vs explicit, appendOps)
@plugins/aoforge/hooks/answer-wait.sh, answer-wait.js (83-28)
@plugins/aoforge/hooks/work-ledger-attention.js (the UserPromptSubmit branch: reminders, typed capture)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-29): <desc>" --files <paths>`.
- Tests: spawned hooks with 83-19 payloads and 83-27 answer fixtures; short deadline and poll env (as 83-28); HOME,
  TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-29/`; never the real ledger or `~/.claude`.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. Scoped `node --test <files>`; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
83-28's answer-wait.sh: prepare once in node, poll in sh, node only on a `.ready` marker or every 15th turn, a trap
cleans the temp file. answer-rewake.sh is the same loop with a different end: stderr text and exit 2.
Hooks reference: "An asyncRewake hook that exits with code 2 wakes an idle session immediately"; its stderr reaches
Claude as a system reminder; its timeout is enforced.
</codebase_examples>

<anti_patterns>
- More than one waiter per session (each Stop would add a sleeping process).
- Waking for ask or permission records: an open dialog is 83-28's.
- A delivery text that approves anything, or an approval notice without 83-27's touch_id evidence.
- Delivering one answer twice (rewake and pickup both): markDelivered first, then print.
- Writing the ledger from a hook (the worker resolves automatic waits as the owner; the session resolves explicit ones).
</anti_patterns>

<error_recovery>
- 83-28 P4 says asyncRewake does not wake an idle session: keep the waiter registered but have it deliver nothing
  (prepare prints nothing unless AOFORGE_REWAKE=on), rely on the pickup and `ledger answers`, and change 83-26's
  deliver.via `rewake` to `next_prompt` (work-ledger-todo.cjs, in Task 1 with one row in its test; record the finding;
  Mark is told in the SUMMARY).
- P5 shows a timeout cap below 7200: use the cap in hooks.json and say in the docs how long the wake window is.
</error_recovery>

</embedded_context>

<gotchas>
- prepare: escapes; not configured → nothing; state.json of this session has no open record of kind question, vote,
  review or explicit (explicit includes approval waits the session recorded through `ledger wait`) → nothing; a live
  waiter (`<answers dir>/.waiter/owner.json` with a live pid, mkdir lock) → nothing. Else take the lock (the sh pid) and
  print `<answers dir> <deadline> <poll ms>`; deadline = now + 7150 s (or P5's cap − 50 s).
- check: undelivered records in this session's inbox, oldest first; each validated (83-27); invalid → `.rejected.json`;
  ask/permission kinds skipped (83-28's); the first valid one → markDelivered, for an automatic record append
  `{op: "resolve", match: <key>, reason: "answered from the waiting list by <person> in <session>", answer}` and start
  the worker; print formatDelivery(record) to stdout for the sh, exit 0; none → 1; no open record left → 3.
- formatDelivery(record, item): question/vote/review/explicit → `<person> answered <lg> ("<title>") from the waiting
  list, typed in <session> at <HH:MM>: <answer>.` then, for explicit records, ` When you have acted on it, close the
  wait: node ~/.claude/aoforge/bin/aof-tools.cjs ledger resolve <lg> --reason "<person> answered from the waiting list
  in <session>"[ --answer <choice>]`; approval → `<lg>: <person> approved it with Touch ID (verified in the ledger).
  Re-check the gate before you continue; this message is not an approval.` Every ledger string through text-escape
  untrustedText.
- answer-rewake.sh: on check exit 0 → write the text to stderr, release the lock, exit 2; exit 3 or the deadline →
  release the lock, exit 0 silent. TERM/INT trap releases the lock.
- Pickup (attention hook, UserPromptSubmit, after the typed capture): undelivered valid records (not ask/permission) →
  one additionalContext line each, ≤ 3, then markDelivered (and the resolve op for automatic records).
- `aof-tools ledger answers [--json]`: local verb; this session's undelivered valid records → the formatDelivery lines
  (or JSON), marked delivered; none → `no answers waiting for this session`. Registered like 83-21's `name`.
</gotchas>

## Test list

Waiter (Task 1, `answer-rewake.test.js`, spawned, deadline 4 s, poll 100 ms), outermost first:
1. Stop for A1 with an open explicit `vote:` record LG-415 and an inbox record `{text: "4 better, 2 worse: screens 3
   and 5"}` by mark from Z9 → exit 2; stderr is formatDelivery's exact text with the resolve command; the record
   delivered.
2. An automatic question record (key `question`, LG-412) answered `B` → exit 2 with the text without a resolve
   command; A1's journal ends with the resolve op naming mark and Z9.
3. An approval notice (83-27 `waiting approved`, touch_id evidence) for A1's scoped wait LG-421 → exit 2 with the
   approval text; an approval record without touch_id evidence → rejected, no exit 2.
4. No answer before the deadline → exit 0 silent, the lock released; no open record left (resolved meanwhile) → exit
   0 silent within one check.
5. One waiter: a second Stop while the first waits → prepare prints nothing (exit 0 at once); after the first ends, a
   Stop starts a new one; a dead pid's lock is taken over.
6. (I) Wrong person (record by justin, A1's person mark) → `.rejected.json`, no exit 2. (I) B7's inbox is never read
   by A1's waiter.
7. Only ask/permission records open → prepare prints nothing (83-28's).

Pickup and `ledger answers` (Task 2):
8. UserPromptSubmit for A1 with an undelivered valid record → additionalContext holds formatDelivery's line; the record
   delivered; a second prompt → no line.
9. A record delivered by the waiter → no pickup line (delivered once).
10. `aof-tools ledger answers` in A1 → the lines, then `no answers waiting for this session` on a second run; `--json`
    → an array of records; (I) run as B7 → B7's only.
11. `ledger --help` lists `answers`; flag guard; dispatch-completeness.

Registration (Task 3):
12. hooks.json Stop entry `sh ${CLAUDE_PLUGIN_ROOT}/hooks/answer-rewake.sh` with `"asyncRewake": true` and timeout 7200
    (or P5's cap); hook-coexistence; hook-inventory with a CLAUDE.md bullet ("`answer-rewake.sh` — Stop, asyncRewake;
    waits in a shell loop while the session has an open question, vote, review or approval wait, and wakes it with
    the person's answer from the waiting list (exit 2); never approves. Escape `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`.").
13. Between checks the waiter's process tree holds no node process.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The waiter: answer-rewake.sh and answer-rewake.js (rows 1-7)</name>
  <files>plugins/aoforge/hooks/answer-rewake.sh, plugins/aoforge/hooks/answer-rewake.js, plugins/aoforge/hooks/answer-rewake.test.js</files>
  <action>
Read 83-28's SUMMARY first (P4, P5) and follow error_recovery if P4 is "no". Spawned rows one at a time; copy
answer-wait's shell loop shape; formatDelivery is exported for the pickup and `ledger answers`. Header comments: why
asyncRewake, what ends the wait, one waiter per session.

# CRITICAL: markDelivered before printing; a delivery is never an approval.
  </action>
  <verify>mkdir -p $SP/83-29/tmp $SP/83-29/home && TMPDIR=$SP/83-29/tmp HOME=$SP/83-29/home node --test plugins/aoforge/hooks/answer-rewake.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-7 pass, the file under 30 s; commits test/feat (83-29).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The next-prompt pickup and `aof-tools ledger answers` (rows 8-11)</name>
  <files>plugins/aoforge/hooks/work-ledger-attention.js, plugins/aoforge/hooks/work-ledger-attention.pickup.test.js, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answers.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Spawned rows one at a time. The pickup goes after 83-27's capture in the UserPromptSubmit branch and shares the ≤ 3
line budget with 83-22's reminders (answers first). `answers` is a local verb (VERBS row, handler in
work-ledger-waiting-cli.cjs, help, FLAG_SPEC `answers: {bools: ['--json']}`, PROBES) in row 10's commit.
  </action>
  <verify>mkdir -p $SP/83-29/tmp $SP/83-29/home && TMPDIR=$SP/83-29/tmp HOME=$SP/83-29/home node --test plugins/aoforge/hooks/work-ledger-attention.pickup.test.js plugins/aoforge/hooks/work-ledger-attention.test.js plugins/aoforge/hooks/work-ledger-attention.typed.test.js plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answers.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 8-11 pass; 83-22 and 83-27 hook rows still green; commits test/feat (83-29).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Registration and the no-sleeping-node row (rows 12-13)</name>
  <files>plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/answer-rewake.test.js, CLAUDE.md</files>
  <action>
Row 13 first, then the Stop entry (row 12) after the existing Stop entries; hook-coexistence expectations only where
they pin the entry list; the CLAUDE.md bullet next to 83-28's.
  </action>
  <verify>mkdir -p $SP/83-29/tmp $SP/83-29/home && TMPDIR=$SP/83-29/tmp HOME=$SP/83-29/home node --test plugins/aoforge/hooks/answer-rewake.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 12-13 pass; existing hook suites green; commits test/feat (83-29).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-13 pass.
- `rg -n -e "run\('update'" -e "run\('resolve'" plugins/aoforge/hooks/answer-rewake.js` prints nothing (the worker writes the ledger).
- Full suite green.
</verification>

<success_criteria>
- A session asks Mark to vote on six mockup screens and goes idle; twenty minutes later he votes from the list in
  another session; the asking session wakes within seconds, acts on the votes and closes its wait.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-29-SUMMARY.md`
</output>
