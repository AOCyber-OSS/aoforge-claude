---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "28"
type: tdd
wave: 13
depends_on: ["83-27"]
files_modified:
  - plugins/aoforge/hooks/answer-wait.sh
  - plugins/aoforge/hooks/answer-wait.js
  - plugins/aoforge/hooks/answer-wait.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo.test.cjs
  - CLAUDE.md
autonomous: true
requirements: [WLC-15]
must_haves:
  truths:
    - "The spike's findings on Claude Code 2.1.358 are recorded before any hook is built: whether the permission dialog shows while a PermissionRequest hook runs, whether the hook's later decision closes it, what happens to the hook when the person answers first, whether PermissionRequest fires for AskUserQuestion and takes updatedInput answers, whether a timeout above 600 s is honored, and whether an asyncRewake Stop hook wakes an idle session (83-29 reads this)"
    - "With the dialog shown during the hook (the expected finding): a session left at a permission dialog gets Mark's 'allow once' or 'deny, <reason>' from the list and continues; one left at an AskUserQuestion gets his chosen option or typed answer; the dialog stays usable and whichever answers first wins"
    - "Never a remote 'always allow': the hook's output has no updatedPermissions; only `allow` or `deny` with a message that names who decided"
    - "The hook waits in a /bin/sh loop (no node process sleeping), checks only its own session's inbox, validates each record (83-27 validateAnswer) and ends silently when the dialog was answered in the session, the session's record is closed, `work_ledger.remote_dialogs` is off, the session is run by the AOCore Node, or its deadline passes"
    - "If the spike finds the dialog hidden while the hook runs, the hook ships off by default and the list says 'answer in that session' for dialogs"
  artifacts:
    - path: plugins/aoforge/hooks/answer-wait.sh
      provides: "the PermissionRequest hook command: prepare, poll, deliver"
    - path: plugins/aoforge/hooks/answer-wait.js
      provides: "prepare (key, session, settings), check (find, validate, decide, mark delivered, append the resolve op)"
  key_links:
    - from: "hooks.json PermissionRequest"
      to: "answer-wait.sh (timeout 7200)"
      via: "one entry beside 83-22's attention entry"
      pattern: "answer-wait.sh"
    - from: "answer-wait.js check"
      to: "work-ledger-answers.validateAnswer + markDelivered; work-ledger-attention.appendOps resolve"
      via: "the record whose key is this dialog's dialogKey (83-20) and whose lg has an answer file"
      pattern: "validateAnswer"
---

# TRD 83-28: Answers reach an open dialog (spike first)

<objective>
Find out on the installed Claude Code exactly how a PermissionRequest hook and the dialog share the person's answer,
then build the hook that lets an answer from the list reach a waiting session's open permission dialog or
AskUserQuestion: the waiting session's own hook returns the decision, so no session ever clicks another's dialog.

Purpose: WLC-15 (83-CONTEXT "Revision 4", R4-5 (1), R4-6; safety line (b)). aoforge-claude#175.
Output: spike findings in the SUMMARY, `answer-wait.sh` and `answer-wait.js`, their tests, the hooks.json entry.
</objective>

<file_tree>
plugins/aoforge/hooks/
├── answer-wait.sh          ← CREATE
├── answer-wait.js          ← CREATE
├── answer-wait.test.js     ← CREATE
├── hooks.json              ← MODIFY
└── hook-coexistence.test.js ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": research on hooks, R4-5, R4-6, defaults)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-27-SUMMARY.md (answer record, validateAnswer, inbox paths, `.ready`)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (dialogKey, state.json records: key, lg, questions)
@plugins/aoforge/hooks/work-ledger-attention.js (escapes and the cheap path to copy)
@plugins/aoforge/hooks/hooks.json, hook-coexistence.test.js, __fixtures__/hook-output-schema.js
@plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs (CLAUDE.md bullet per hook script)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-28): <desc>" --files <paths>`.
- Tests: spawned through hook-runner with 83-19's payload builders and 83-27's answer fixtures; a short deadline env
  (AOFORGE_ANSWER_WAIT_DEADLINE_S, AOFORGE_ANSWER_WAIT_POLL_MS) so no test waits more than 5 s; HOME, TMPDIR,
  AOFORGE_WORK_LEDGER_DIR under `$SP/83-28/`; never the real ledger or `~/.claude`.
- TDD cadence (LOCKED) for Tasks 2-3: one row at a time, RED then GREEN. Never push, tag or open a PR.
- The machine is under memory pressure: the spike runs one Claude Code process at a time through `~/.local/bin/heavy`;
  scoped `node --test <files>`; the full suite once at the end through heavy.
</context>

<embedded_context>

<codebase_examples>
PermissionRequest output (hooks reference): `{"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision":
{"behavior": "allow"}}}`; deny: `{"behavior": "deny", "message": "…"}`; AskUserQuestion: `{"behavior": "allow",
"updatedInput": {"questions": [...as asked...], "answers": {"<question text>": "<label or text>"}}}`. Exit 2 is not a
decision on this event. A hook that prints nothing and exits 0 leaves the dialog to the person.
</codebase_examples>

<anti_patterns>
- `updatedPermissions` in any output (a remote "always allow").
- A node process that sleeps: node runs only to prepare and when a `.ready` marker exists or every 30 s to check the
  record is still open.
- Deciding from anything but a validated inbox record of this session (no env flag, no file the hook did not check).
- Reading another session's inbox or journal.
- Blocking the dialog when the person is at the session: the hook never prints until it has an answer.
</anti_patterns>

<error_recovery>
- `claude` refuses to start inside a Claude session: run the spike with `env -u CLAUDECODE` (the nested-session
  guard), and never against the person's own settings (`--setting-sources ""`, a probe `--settings` file).
- The spike cannot drive the TUI with `expect`: fall back to `checkpoint:human-verify` for that one question only,
  with the probe already prepared (one command to paste), and record it as not run if nobody runs it.
- Finding "hidden" (the dialog does not show while the hook runs): build Tasks 2-3 the same, default
  `work_ledger.remote_dialogs` to off, and change 83-26's `deliver.via` for ask/permission to `in_session` when the
  setting is off (work-ledger-todo.cjs, one row in its test); write a todo for Mark naming the finding.
</error_recovery>

</embedded_context>

<gotchas>
- Spike probe (in `$SP/83-28/probe/`, never in the repo): `settings.json` with a PermissionRequest hook `sh
  probe-perm.sh` (timeout 900) that logs `start <tool_name> <epoch>` to `perm.log`, sleeps 20 s, then prints allow
  (or, for AskUserQuestion, allow with `answers: {"Pick one": "Blue"}`) and logs `end`; a Stop hook with `"asyncRewake":
  true`, timeout 120, that sleeps 25 s, writes `PING-REWAKE` to stderr and exits 2. Drive `env -u CLAUDECODE claude
  --model haiku --setting-sources "" --settings <probe>/settings.json` in a temp cwd with `/usr/bin/expect`, logging
  the PTY to `screen.log`. Cases: P1 `touch <probe>/out1` (dialog visible before the 20 s mark? out1 after it? the
  dialog closed?); P2 `touch <probe>/out2` with expect answering the dialog at 5 s (out2 exists; did the hook get
  SIGTERM, keep running, or have its later output ignored?); P3 ask the model to use AskUserQuestion "Pick one" with
  Red and Blue (does perm.log show AskUserQuestion; does the model act on Blue?); P4 idle after a turn: does
  PING-REWAKE make the session respond on its own within 40 s?; P5 a PermissionRequest hook sleeping 660 s with
  timeout 900 (is the decision applied after 600 s?). Record each as yes/no with the log lines; total under 20 min.
- answer-wait.sh: `set -u`; read stdin into a mktemp file under `$TMPDIR`; `PREP=$(node "$DIR/answer-wait.js" prepare
  "$TMP")`; empty → remove the temp file, exit 0. PREP = `<session dir> <key> <deadline epoch> <poll ms>`. Loop: sleep
  (poll, default 2 s); when any `<session dir>/*.ready` exists, or every 15th turn, run `node answer-wait.js check
  "$TMP" "$KEY"`: exit 0 with JSON on stdout → print it, clean up, exit 0; exit 3 (record closed, dialog answered or
  session ended) → clean up, exit 0 silent; exit 1 → keep waiting. Past the deadline → clean up, exit 0 silent. A
  trap removes the temp file on TERM and INT.
- prepare: escapes (AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off), not configured, AOCORE_NODE_SESSION_ID
  set, `work_ledger.remote_dialogs` false (config, AOFORGE_REMOTE_DIALOGS=off), a tool other than AskUserQuestion when
  the payload has no `tool_input`, or an AskUserQuestion with more than one question → print nothing. Else the session
  answers dir, dialogKey(payload) (83-20), deadline = now + 7150 s (AOFORGE_ANSWER_WAIT_DEADLINE_S for tests).
- check: state.json of this session → the record with this key: none yet → 1 (still in grace or not written); closed
  (resolved, withdrawn) → 3; written with lg → read `<lg>.json`: absent → 1; validateAnswer fails → move the file to
  `<lg>.rejected.json` with the reason, 1; ok → decision JSON (permission: allow_once → allow, deny → deny with
  message `<person> denied this from the waiting list (in <session>): <message>`; ask: allow with updatedInput from the
  record's `questions` and `answers: {<the one question>: <choice or text>}`), then markDelivered and appendOps
  `{op: "resolve", match: <key>, reason: "answered from the waiting list by <person> in <session>", answer}`, exit 0.
- hooks.json: PermissionRequest matcher `*`, `sh ${CLAUDE_PLUGIN_ROOT}/hooks/answer-wait.sh`, timeout 7200 (or the
  spike's finding when it shows a lower cap; record it), after 83-22's attention entry.
</gotchas>

## Test list

Spike (Task 1): P1-P5 recorded in the SUMMARY's findings table; the branch (shown or hidden) stated.

Hook (Task 2, `answer-wait.test.js`, spawned, deadline 4 s, poll 100 ms), outermost first:
1. PermissionRequest(Bash `gh pr merge 1542 --squash`) for A1 with state holding that key as LG-420 and an inbox
   record `{decision: allow_once}` by mark → stdout is exactly the allow JSON; hook-output-schema accepts it; the
   record has `delivered_at`; A1's journal ends with the resolve op naming the person and the session.
2. The same with `{decision: deny, message: "use the release script"}` → deny JSON whose message names mark, the
   answering session and the reason.
3. AskUserQuestion (one question, options A and B) with an inbox record `{choice: "B"}` → allow with updatedInput:
   the same questions and `answers: {"Which copy?": "B"}`; typed text `ship both` → that text as the answer.
4. No answer before the deadline → no stdout, exit 0, the temp file removed; the record still open.
5. The person answers in the dialog (a resolve op for the key appended while waiting) → exit 0 silent within one check.
6. (I) Wrong person: the record's `by.person` is justin while A1's person is mark → no decision; the file moved to
   `.rejected.json` naming the reason. (I) Wrong session: a record in B7's inbox for A1's key → never read.
7. Off: AOFORGE_REMOTE_DIALOGS=off, `remote_dialogs: false`, AOCORE_NODE_SESSION_ID set, unconfigured machine, a
   two-question AskUserQuestion → prepare prints nothing; the hook exits within 500 ms.
8. `rg -n updatedPermissions plugins/aoforge/hooks/answer-wait.js` prints nothing (repo row).

Registration (Task 3):
9. hooks.json has the PermissionRequest entry with timeout 7200 (or the spike's cap) after the attention entry;
   hook-coexistence rows pass; hook-inventory passes with a CLAUDE.md bullet: "`answer-wait.sh` — PermissionRequest;
   waits in a shell loop for the person's answer from the waiting list (83-27's inbox) and returns allow once or deny,
   or the AskUserQuestion answer; the dialog stays usable and the first answer wins; never `always`. Escapes
   `AOFORGE_REMOTE_DIALOGS=off`, `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`."
10. While waiting, the hook's process tree holds no node process between checks (ps of the hook's children in a
    spawned test with poll 100 ms and no `.ready`).

<tasks>

<task type="auto" tdd="false">
  <name>Task 1: Spike: PermissionRequest, AskUserQuestion and asyncRewake on Claude Code 2.1.358 (P1-P5)</name>
  <files>(none in the repo: probe files under $SP/83-28/probe/; findings go in 83-28-SUMMARY.md)</files>
  <action>
Build the probe per the gotchas and run P1-P5 one at a time through `~/.local/bin/heavy` (one Claude process at a
time, `--model haiku`). Record each finding with the log lines that prove it. Decide the branch: "shown" (the dialog
is visible while the hook runs and the hook's decision applies) or "hidden". Delete the probe's output files after
copying the evidence lines into the SUMMARY; never commit them.
<!-- TDD-EXCEPTION: a spike that measures the host's behavior; its findings decide Tasks 2-3 and 83-29 -->
  </action>
  <verify>`cat $SP/83-28/probe/perm.log` shows a start and an end line per case P1-P3 and P5; `screen.log` shows the dialog text and the outcome per case; the SUMMARY draft has a P1-P5 table with yes/no and evidence</verify>
  <done>Findings P1-P5 recorded; the branch named; no repo file changed.</done>
  <recovery>expect cannot drive the TUI → mark the TUI cases as a `checkpoint:human-verify` request in the SUMMARY with the prepared command, take the "hidden" branch until someone runs it, and go on.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: answer-wait.sh and answer-wait.js (rows 1-8)</name>
  <files>plugins/aoforge/hooks/answer-wait.sh, plugins/aoforge/hooks/answer-wait.js, plugins/aoforge/hooks/answer-wait.test.js, plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-todo.test.cjs</files>
  <action>
Spawned rows one at a time (run the .sh as Claude Code would, payload on stdin). answer-wait.js has two entry modes
(`prepare <file>`, `check <file> <key>`), node builtins plus 83-20/83-27 modules loaded lazily, exit codes as in the
gotchas, never throws. Header comments in both files: the race with the dialog, what ends the wait, the spike's
finding. Touch work-ledger-todo.cjs only on the "hidden" branch (error_recovery).

# CRITICAL: only a validated record from this session's own inbox decides; nothing else prints a decision.
  </action>
  <verify>mkdir -p $SP/83-28/tmp $SP/83-28/home && TMPDIR=$SP/83-28/tmp HOME=$SP/83-28/home node --test plugins/aoforge/hooks/answer-wait.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-8 pass, each test file under 30 s; commits test/feat (83-28).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Registration, inventory and the no-sleeping-node row (rows 9-10)</name>
  <files>plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/answer-wait.test.js, CLAUDE.md</files>
  <action>
Row 10 first, then hooks.json (row 9; hook-coexistence expectations only where they pin the entry list; the CLAUDE.md
bullet under Observability, following 83-22's). Do not touch other entries.
  </action>
  <verify>mkdir -p $SP/83-28/tmp $SP/83-28/home && TMPDIR=$SP/83-28/tmp HOME=$SP/83-28/home node --test plugins/aoforge/hooks/answer-wait.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/work-ledger-attention.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 9-10 pass; existing hook suites green; commits test/feat (83-28).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- P1-P5 recorded; rows 1-10 pass.
- `rg -n -e 'updatedPermissions' -e "'always'" plugins/aoforge/hooks/answer-wait.js plugins/aoforge/hooks/answer-wait.sh` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Mark leaves a session at "Allow Bash: gh pr merge 1542?" and later, in another session, answers "deny, use the
  release script" from the list; the waiting session's dialog closes, Claude reads why, and the ledger wait closes
  with his answer. The same works for an AskUserQuestion; at the waiting session itself the dialog still answers as
  before.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-28-SUMMARY.md`
(the P1-P5 findings table with evidence, the branch taken, the hook timeout used: 83-29 depends on P4 and P5)
</output>
