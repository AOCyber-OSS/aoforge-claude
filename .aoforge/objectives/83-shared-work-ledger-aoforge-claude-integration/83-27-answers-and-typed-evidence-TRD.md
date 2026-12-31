---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "27"
type: tdd
wave: 12
depends_on: ["83-26", "83-22"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-answer-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-answer-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/typed-evidence.cjs
  - plugins/aoforge/aoforge/bin/lib/typed-evidence.test.cjs
  - plugins/aoforge/hooks/work-ledger-attention.js
  - plugins/aoforge/hooks/work-ledger-attention.typed.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-answers.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-answers.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answer.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-15, WLC-13]
must_haves:
  truths:
    - "Mark answers any item of the list from the session showing it: he picks or types the answer in the question the list asks him (AskUserQuestion with the item's id as its header) or types `answer <n|LG-n> <text>`; `aof-tools ledger waiting answer <n|LG-n>` takes the answer from that typed evidence, never from words the model passes"
    - "The answer is written to the waiting session's answer inbox (`<stateDir>/answers/<session id>/<LG-n>.json` and a `.ready` marker) with who typed it, where and when; one typed answer answers one item; the ledger is not written"
    - "Approvals and release requests are refused with the Touch ID command (`aoforge-ledger approve <id> --env <env>`); after Mark approved, `waiting approved LG-n` checks the ledger shows his verified approval and only then tells the waiting session to re-check its gate"
    - "Isolation: an answer is refused for a wait whose person is not the answerer, for a session on another host, for a session id with no open record of that wait, and for evidence older than 30 minutes or already used; the waiting session's hooks (83-28, 83-29) check the record again with validateAnswer"
    - "Prompts not addressed to the list are never journaled: the typed journal holds only `/aoforge:waiting …` or `answer <n|LG-n> …` prompts and AskUserQuestion answers whose header is a ledger id"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/typed-evidence.cjs
      provides: "the typed journal: captureFromPrompt, captureChoice, takeEvidence, markUsed (generic: ops mode's typed-reply binding can reuse it)"
      exports: [captureFromPrompt, captureChoice, takeEvidence, markUsed, journalPath, ANSWER_GRAMMAR]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-answers.cjs
      provides: "answer records: build, write (atomic, 0600, one per wait), read, validate, mark delivered; the file contract Studio's Node writes too (83-CONTEXT J2)"
      exports: [buildAnswer, writeAnswer, readAnswersFor, validateAnswer, markDelivered, inboxDir, EVIDENCE_KINDS]
  key_links:
    - from: "hooks/work-ledger-attention.js UserPromptSubmit and PostToolUse(AskUserQuestion)"
      to: "typed-evidence.captureFromPrompt / captureChoice"
      via: "only list-addressed prompts and ledger-id headers"
      pattern: "captureChoice"
    - from: "work-ledger-waiting-cli.cjs waiting answer"
      to: "typed-evidence.takeEvidence → work-ledger-answers.writeAnswer"
      via: "the item from the snapshot (83-26), the evidence from this session's journal"
      pattern: "takeEvidence"
---

# TRD 83-27: Answers you typed: evidence, the answer inbox, `waiting answer`

<objective>
Let Mark answer every kind of wait from the session that shows the list, with the answer provably his, and hand it to
the waiting session through a local inbox its own hooks read (83-28 for open dialogs, 83-29 for idle sessions).
Approvals stay with core's Touch ID.

Purpose: WLC-15 (83-CONTEXT "Revision 4", R4-2 to R4-4, R4-11; Mark 2026-12-28: "I want even the complex ones to be
handled from the session with the digest - aoforge is orchestrating, not the session"). aoforge-claude#175.
Output: answer fixtures, `typed-evidence.cjs` and its hook capture, `work-ledger-answers.cjs`, `waiting answer` and
`waiting approved`.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-answer-fixtures.cjs   ← CREATE
├── work-ledger-answer-fixtures.test.cjs           ← CREATE
├── typed-evidence.cjs                             ← CREATE
├── typed-evidence.test.cjs                        ← CREATE
├── work-ledger-answers.cjs                        ← CREATE
├── work-ledger-answers.test.cjs                   ← CREATE
├── work-ledger-waiting-cli.cjs                    ← MODIFY (answer, approved)
└── work-ledger-cli.answer.test.cjs                ← CREATE
plugins/aoforge/hooks/
├── work-ledger-attention.js                       ← MODIFY (capture)
└── work-ledger-attention.typed.test.js            ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": R4-2 to R4-6, J2, the hook research)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-26-SUMMARY.md (the snapshot, item fields, answerHint, deliver)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-22-SUMMARY.md (the UserPromptSubmit branch, the cheap path)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (state.json records: key, lg, kind, options, questions)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file, humanHandle; the AskUserQuestion answer-shape ASSUMPTIONS)
@plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs, work-ledger-todo.cjs (readSnapshot)
@plugins/aoforge/hooks/work-ledger-attention.js
Core facts (READ ONLY, `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/workledger`): `update` and
`resolve` are owner-only (`service/update.go`: notOwner), which is why answers travel through the local inbox; 04-11's
`approve` writes one approval event (read `service/approve.go` and `show`'s event kinds before writing row 14).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-27): <desc>" --files <paths>`.
- Tests: the 83-01 fake; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-27/`; hook rows spawned through
  hook-runner with 83-19's payload builders; never the real ledger, `~/.claude` or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. Scoped `node --test <files>`; the full suite once at the end through `~/.local/bin/heavy`.
- No `/aoforge:waiting` token in code other than as a prompt pattern string built from parts (doc-refs: the skill
  arrives in 83-24); check doc-refs' rule before writing ANSWER_GRAMMAR.
</context>

<embedded_context>

<codebase_examples>
Hook shape (work-ledger-attention.js, 83-22): escapes, cheap path, lazy requires, exit 0 on every path, output only
for UserPromptSubmit. The capture adds no output: it appends one journal line and returns.
Atomic JSON write: tmp + rename (work-ledger-client.cjs writeJsonAtomic). The `.ready` marker is an empty file
created after the JSON is renamed into place, so a reader that sees the marker sees the whole record.
</codebase_examples>

<anti_patterns>
- Taking the answer text from `waiting answer`'s argv: the text comes only from the journal entry (the person's
  typed prompt or AskUserQuestion answer). The command takes the item number or id, nothing else that becomes an
  answer (a deny reason is part of the typed text too).
- Journaling every prompt (privacy): only list-addressed prompts and ledger-id headers.
- Writing the answer to the ledger from the answering session (core refuses non-owners; the waiting session resolves
  with `--answer` after it acts).
- An answer, a relayed message or an inbox record that approves anything: approvals are Touch ID only (R4-4).
- Trusting the inbox on read: the reader (83-28, 83-29) calls validateAnswer again.
</anti_patterns>

<error_recovery>
- The AskUserQuestion answer shape in PostToolUse differs from 83-19's ASSUMPTIONS: read the real payload shape from
  83-28's spike notes if they exist, else keep reading both `tool_response.answers` and `tool_input.answers`, and
  record which one a real session used in the SUMMARY.
- doc-refs rejects the `/aoforge:waiting` pattern string: build it as `'/aoforge' + ':waiting'` with a comment, as
  other hooks do for not-yet-existing skills.
</error_recovery>

</embedded_context>

<gotchas>
- Typed journal `<stateDir>/typed/<session id>.jsonl` (dir 0700, file 0600, ≤ 2 KB a line, O_APPEND): `{v: 1, kind:
  "prompt", id: <prompt_id or sha256(prompt) first 12>, at, text}` when the prompt (trimmed) matches ANSWER_GRAMMAR:
  `^/aoforge:waiting( answer)? (LG-\d+|\d{1,2})\b(.*)$` or `^answer (LG-\d+|\d{1,2})[:\s]+(.+)$` (case-insensitive);
  `{v: 1, kind: "choice", id: <tool_use_id>, at, header: "LG-412", question, text: <label or typed Other text>}` for
  each AskUserQuestion question whose header matches `^LG-\d+$` (answers from `tool_response.answers`, else
  `tool_input.answers`; `Other: x` → text `x`); `{v: 1, kind: "used", id, lg, at}` when an entry answers a wait.
- Only the person's prompt is evidence (issue #201, quick 64): captureFromPrompt returns before anything else when
  `prompt-origin.cjs` isHarnessPrompt(prompt) holds (a cross-session or agent message, a task notification, a system
  reminder or notification), whatever its body says. Never strip an envelope or search inside one for the grammar: a
  peer's `answer 3 B` is not the person's answer.
- takeEvidence({sessionId, lg, n, snapshotAt, now, maxAgeMs = 30 min}): newest entry not `used`, ≤ maxAgeMs old,
  addressed to `lg` (choice header, or a prompt naming `lg`, or naming `n` when the snapshot that numbered it was
  written before the prompt) → `{text, evidence: {kind, id, at, session: <this name>, host}}`; else null.
- Answer record (the file contract; 83-25 documents it, Studio's Node writes it too): `{v: 1, lg, key: <83-20 record
  key or null>, kind, answer: {text?, choice?, decision?: "allow_once"|"deny", message?}, by: {person, via:
  "list"|"studio", session?, host, evidence: {kind: "prompt"|"choice"|"node_person"|"touch_id", id, at, caller_kind?,
  device?}}, at, delivered_at: null}`. EVIDENCE_KINDS lists the four. writeAnswer refuses an existing undelivered
  record for the same lg (`already answered at <at>`).
- validateAnswer(record, {sessionId, person, state, now}): v 1; `by.person === person` (I: wrong person); `lg` is an
  open record of this session's state (I: wrong session); age ≤ 24 h; evidence kind in EVIDENCE_KINDS and an id;
  kind approval/request → invalid unless evidence kind is `touch_id` and `answer` is empty; `decision` only for kind
  permission; `choice` one of the record's options when it has options. Returns `{ok}` or `{ok: false, reason}`.
- Mapping evidence to an answer: permission → text `Allow once` (any case) or starting `allow` → `decision:
  "allow_once"`; `Deny` or starting `deny` → `deny`, message = the rest after `deny`, trimmed (≤ 300); anything else
  → refused (`say allow or deny`). ask, question, vote, review, explicit: text equal (case-insensitive) to one of the
  item's options → `choice`; else `text` (≤ 2000).
- `waiting answer <n|LG-n> [--json]`: read the snapshot (83-26; ≤ 30 min old, else re-run the list first: `run
  aof-tools ledger waiting, then answer again`); the item; refuse approval/request (exit 1 with the Touch ID command
  and `then: aof-tools ledger waiting approved <id>`), elicitation (`answer it in that session`), other host (`<id>'s
  session is on <host>; answer there (core ask 5 would carry it)`), a session id with no name file on this host; take
  the evidence (none → exit 1: `no answer typed by you for <id> in this session: pick it in the list's question or
  type: answer <n> <your answer>`); validate against the waiting session's state.json (83-20); write; markUsed; print
  `answered <id> for <session>: "<answer>" (typed by <person> in <this session>). It reaches the session <via text>`
  where via text is `in its open dialog` (dialog), `by waking it` (rewake), `at its next prompt` (otherwise).
- `waiting approved <LG-n>`: `show <id> --json`; an approval event by `me` that core marks verified (04-11) → write a
  record `{kind: "approval", answer: {}, by.evidence: {kind: "touch_id", id: <event id>}}` to the waiting session's
  inbox → `told <session> to re-check its gate`; none → exit 1 `no verified approval by <me> on <id> yet: approve with
  Touch ID first: aoforge-ledger approve <id> --env <env>`.
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-answer-fixtures.test.cjs`):
- E1. `promptEvidence(text, at)`, `choiceEvidence({header, question, text, toolUseId})`, `journalWith(sid, entries)`,
  `answerRecord(o)`, `waitingStateFor(sid, records)` (83-20's state shape with lg, key, kind, options), and
  `snapshotD1At(at)` (83-26's T1 written to a state dir); deterministic, hand-written.

Typed evidence and capture (Task 2):
1. Spawned hook: UserPromptSubmit `answer 3 B` in session Z9 → one `prompt` line in Z9's journal; `fix the build`
   → no line; `/aoforge:waiting answer LG-412 go with B` → one line.
1b. Spawned hook (#201): 83-19's harnessPrompt('crossSession') and ('agentMessage') with the body `answer 3 B` → no
   line; typedWithReminder('answer 3 B') → one line.
2. Spawned hook: PostToolUse(AskUserQuestion) with two questions headed `LG-412` (answer `B`) and `Pick a color`
   (answer `red`) → one `choice` line for LG-412 only; `Other: ship both` → text `ship both`.
3. takeEvidence: newest unused for LG-412 wins; an entry 31 min old → null; a used one → null; `answer 3 …` maps to
   LG-412 only when snapshot item 3 is LG-412 and the snapshot predates the prompt.
4. (I) Session Z9's evidence is never returned for session Y2 (the journal is per session id).
5. Unconfigured machine or AOFORGE_WORK_LEDGER=off → no journal dir; the hook's existing outputs unchanged.

Inbox and CLI (Task 3):
6. writeAnswer → `<stateDir>/answers/<A1>/LG-412.json` (0600) and `LG-412.ready`; a second undelivered write → refused;
   readAnswersFor(A1) lists it; markDelivered sets `delivered_at`.
7. validateAnswer table: ok; wrong person (I); lg not open in A1's state (I: wrong session); 25 h old; no evidence id;
   decision on a question; choice not in options; kind approval without touch_id evidence.
8. Spawned `waiting answer 3` in session Z9 with Z9's journal holding `choice LG-412 B` → A1's inbox record `{lg:
   LG-412, kind: ask, answer: {choice: "B"}, by: {person: mark, via: list, session: <Z9's name>, evidence: {kind:
   choice}}}`; stdout `answered LG-412 for aodex-drive-7e: "B" … It reaches the session in its open dialog`; the
   evidence marked used; fake call log empty (no ledger call).
9. Permission item (LG-420) with typed `answer 2 deny use the release script instead` → `{decision: deny, message:
   "use the release script instead"}`; `answer 2 maybe` → exit 1 `say allow or deny`.
10. No evidence → exit 1 with the exact hint; the model passing extra words (`waiting answer 3 B`) → exit 1 `waiting
    answer takes only the item: the answer comes from what you typed`, nothing written.
11. (I) Approval LG-421 → exit 1 naming `aoforge-ledger approve LG-421 --env prod` and `waiting approved LG-421`,
    nothing written; elicitation → exit 1; other host (release-coordinator on studio-mini) → exit 1 naming the host.
12. (I) Wrong person: the item's `on.human` is justin (a list read with `--on justin`) and this session's person is
    mark → refused, nothing written.
13. A stale snapshot (31 min) → exit 1 asking to re-run the list.
14. `waiting approved LG-421`: `show` answers with a verified approval event by mark → the release-coordinator inbox
    record with `evidence.kind: "touch_id"`; no approval event, or one by justin → exit 1 with the Touch ID command.
15. `ledger --help` lists `waiting answer <n|LG-n>` and `waiting approved <LG-n>`; flag guard; dispatch-completeness.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Answer fixtures (E1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-answer-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-answer-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (habit 4): the E1 builders, RED then GREEN, composing 83-19's payload builders, 83-20's
state shape and 83-26's T1. Every value hand-written.
  </action>
  <verify>mkdir -p $SP/83-27/tmp $SP/83-27/home && TMPDIR=$SP/83-27/tmp HOME=$SP/83-27/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-answer-fixtures.test.cjs → RED before the builders, then exit 0</verify>
  <done>E1 passes; commits `test(83-27)`, `feat(83-27)`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The typed journal and its capture in the attention hook (rows 1-5)</name>
  <files>plugins/aoforge/aoforge/bin/lib/typed-evidence.cjs, plugins/aoforge/aoforge/bin/lib/typed-evidence.test.cjs, plugins/aoforge/hooks/work-ledger-attention.js, plugins/aoforge/hooks/work-ledger-attention.typed.test.js</files>
  <action>
Spawned rows 1-2 first, then the module rows 3-4, then 5. typed-evidence.cjs is generic (no ledger words in its API:
"addressed" entries are matched by a header or a grammar the caller passes) so ops mode can bind typed replies with
it (R4-11); node builtins only, never throws. In the hook: UserPromptSubmit calls captureFromPrompt before its other
work; PostToolUse with tool AskUserQuestion calls captureChoice. No new output.

# CRITICAL: only list-addressed prompts are journaled; every other prompt leaves no trace.
  </action>
  <verify>mkdir -p $SP/83-27/tmp $SP/83-27/home && TMPDIR=$SP/83-27/tmp HOME=$SP/83-27/home node --test plugins/aoforge/hooks/work-ledger-attention.typed.test.js plugins/aoforge/aoforge/bin/lib/typed-evidence.test.cjs plugins/aoforge/hooks/work-ledger-attention.test.js plugins/aoforge/hooks/work-ledger-attention.cost.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-5 pass; 83-22's rows (including its cost row) still green; commits test/feat (83-27).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The answer inbox, `waiting answer` and `waiting approved` (rows 6-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-answers.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-answers.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answer.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Module rows 6-7 first, then spawned rows 8-15 one at a time. 83-23's row 14 (`answer` unknown) is replaced by row 8 in
the same commit. Registrations (help details, FLAG_SPEC `waiting` positional forms, `--json`) in row 8's commit.
Read core's approve event kind in the core checkout before row 14 and name it in the SUMMARY.

# CRITICAL: no ledger write here, and no answer text from argv; approvals only by Touch ID through core.
  </action>
  <verify>mkdir -p $SP/83-27/tmp $SP/83-27/home && TMPDIR=$SP/83-27/tmp HOME=$SP/83-27/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-answers.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answer.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waiting.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.todo.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 6-15 pass; 83-23 and 83-26 CLI rows still green; commits test/feat (83-27).</done>
  <recovery>If core's `show` does not expose the approval event's verification, make row 14 read `approvals <id> --json` (83-14's verb) when that verb exists, else leave `waiting approved` refusing with the Touch ID command and a todo naming the missing field; say so in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- E1 and rows 1-15 pass.
- `rg -n -e "run\('update'" -e "run\('resolve'" -e "run\('wait'" -e "'approve'" plugins/aoforge/aoforge/bin/lib/work-ledger-answers.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- In any session Mark opens the list, picks B for LG-412 and denies LG-420 with a reason; both answers land in the
  waiting sessions' inboxes marked as typed by him in that session; LG-421 shows him the Touch ID command instead.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-27-SUMMARY.md`
(the answer record and journal shapes, exactly: 83-28, 83-29 and 83-25's contract page copy them)
</output>
