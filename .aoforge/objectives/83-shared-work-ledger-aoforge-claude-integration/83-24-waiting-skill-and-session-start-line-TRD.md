---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "24"
type: tdd
wave: 15
depends_on: ["83-29", "83-30", "83-26", "83-21"]
files_modified:
  - plugins/aoforge/skills/waiting/SKILL.md
  - plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.waiting.test.js
autonomous: true
requirements: [WLC-13, WLC-12, WLC-15, WLC-16]
must_haves:
  truths:
    - "`/aoforge:waiting` in any session shows the to-do list (`aof-tools ledger waiting`), then asks Mark about up to four items at a time with AskUserQuestion (each question headed by the item's ledger id; the item's options, Allow once / Deny for a permission, Skip; Other to type), and for each answered item runs only `aof-tools ledger waiting answer <id>`: the answer comes from what he picked or typed, never from the skill's words"
    - "For an approval item the skill offers 'Approve with Touch ID'; when Mark picks it, it runs core's `aoforge-ledger approve <id> --env <env>` (Touch ID is the human step, core 04-11) and then `aof-tools ledger waiting approved <id>`; it never approves by message or answer"
    - "After an answer whose delivery is 'at its next prompt', the skill may send the waiting session a SendMessage pointer (`<id> was answered from the waiting list; read it: aof-tools ledger answers`), never the answer itself"
    - "In Wave the skill can show the list in a Wave block (`waiting --view`) and jump to the session that asked (`waiting jump <n>`)"
    - "The skill tells a session how to say it is waiting on its person (`aof-tools ledger wait --on me --kind vote|review|question --title … --artifact <url>`) and how to close it (`resolve`)"
    - "SessionStart shows one line when other sessions wait on you: `3 sessions waiting for you (5 items, oldest LG-412): /aoforge:waiting`; nothing when none; `waiting for you: unknown (<reason>)` on an outage; the name-ask line (83-19) first; still at most 8 lines"
    - "SessionStart's last line tells the session to record a wait when it stops for its person's decision on a mockup, doc or PR"
  artifacts:
    - path: plugins/aoforge/skills/waiting/SKILL.md
      provides: "the /aoforge:waiting skill"
      contains: "ledger waiting answer"
    - path: plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs
      provides: "contract rows: every command line in the skill parses against FLAG_SPEC; the typed-answer, Touch ID and pointer-only rules are present"
  key_links:
    - from: "skills/waiting/SKILL.md answer step"
      to: "AskUserQuestion (header = the item's LG id) → node ~/.claude/aoforge/bin/aof-tools.cjs ledger waiting answer <id>"
      via: "83-27's typed capture reads the person's pick; the command takes only the id"
      pattern: "waiting answer"
    - from: "work-ledger-hook.js sessionStartEvent"
      to: "work-ledger-waiting.digestCounts"
      via: "one `list --type wait --on <me> --state open` inside the SessionStart deadline"
      pattern: "digestCounts"
---

# TRD 83-24: `/aoforge:waiting` and the SessionStart line

<objective>
Give Mark the list as a skill he can call from any session (`/aoforge:waiting`): read the to-do list, open an
artifact, answer any item (AOForge carries the answer to the waiting session), approve with Touch ID, show it in a
Wave block, jump to the session; and put the count on every session's start: "3 sessions waiting for you:
/aoforge:waiting".

Purpose: WLC-13 (skill and SessionStart line), WLC-15 and WLC-16's skill steps, and WLC-12's explicit-wait habit
(83-CONTEXT "Revision 4", R4-2 to R4-6, R4-9; Mark 2026-12-28: "aoforge is orchestrating, not the session").
aoforge-claude#175. 83-25 routes it and documents it.
Output: the skill, its contract test, the SessionStart count and protocol lines.
</objective>

<file_tree>
plugins/aoforge/skills/waiting/SKILL.md                    ← CREATE
plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs ← CREATE
plugins/aoforge/hooks/work-ledger-hook.js                   ← MODIFY (SessionStart lines)
plugins/aoforge/hooks/work-ledger-hook.waiting.test.js      ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": R4-2 to R4-9; "Revision 3": the cross-session messaging research)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-23-SUMMARY.md (digestCounts)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-26-SUMMARY.md (the to-do text, item fields, answer hints)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-27-SUMMARY.md (`waiting answer`, `waiting approved`, the typed capture's header rule)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-29-SUMMARY.md and 83-30-SUMMARY.md (`ledger answers`, `--view`, `jump`)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (SessionStart naming step, humanHandle)
@plugins/aoforge/hooks/work-ledger-hook.js (sessionStartEvent, SESSION_START_LINES, deadlines)
@plugins/aoforge/skills/todo/SKILL.md (a skill's frontmatter and process shape to copy)
@plugins/aoforge/aoforge/bin/lib/flag-spec.cjs (FLAG_SPEC.ledger, which the contract test parses skill lines against)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-24): <desc>" --files <paths>`.
- Tests: the 83-01 fake; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-24/`; never the real ledger.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. Scoped tests; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
Skills call the mirror: `node ~/.claude/aoforge/bin/aof-tools.cjs <verb>` (every skill does). A skill's command lines
are checked by repo tests against FLAG_SPEC (flag-spec.repo.test.cjs scans skill prose); write each command once,
exactly, in a fenced block.
SessionStart today: `render.renderSnapshotLines(snapshot, {max: SESSION_START_LINES - 1, label})` then emit. The new
lines go after the items; the items' max shrinks by the lines added so the total stays ≤ 8.
</codebase_examples>

<anti_patterns>
- The skill composing an answer ("Mark said yes, ship it"), passing answer words to `waiting answer`, or sending an
  answer by SendMessage: the answer travels only as 83-27's record of what Mark picked or typed; SendMessage carries a
  pointer at most. The skill never works around a refusal.
- Running `aoforge-ledger approve` without Mark picking "Approve with Touch ID" for that item in this session.
- The skill resolving, updating or withdrawing another session's wait.
- A second ledger read at SessionStart when the person is unknown, or after the deadline.
- Showing `0 sessions waiting on you` (silence means none) or an outage as zero.
</anti_patterns>

<error_recovery>
- A skills inventory test fails (site data, a skills count, the help workflow list): regenerate with the script that
  test names and add the file to this TRD's commit; if it is help.md or route-intent, leave it to 83-25 and mark the
  row `todo` with that reason only if the suite allows, else do the one-line registration here and record it.
- The SessionStart deadline is too short for two reads under load: the count line says `waiting on you: unknown (timed
  out)`; never drop the items' line to make room for it.
</error_recovery>

</embedded_context>

<gotchas>
- Skill frontmatter: `name: waiting`, a description that says when to use it ("what is waiting for me", "who is
  waiting on me", "what's blocked on me", "waiting list", "answer the session that asked", "open the mockup it posted",
  "approve the release"), `allowed-tools` Bash, AskUserQuestion and SendMessage.
- Skill process, in order: (1) run `node ~/.claude/aoforge/bin/aof-tools.cjs ledger waiting` and show its text as is
  (in Wave, offer `ledger waiting --view`); (2) "open <n|LG-n>" → `ledger waiting open <id>`; "jump <n>" → `ledger
  waiting jump <n>`; (3) answering: one AskUserQuestion with up to four questions, one per item Mark wants to answer,
  each `header` exactly the item's id (`LG-412`), the question the item's need, options: the item's options plus
  `Skip` (choice), `Allow once`, `Deny`, `Skip` (permission; a deny reason by Other: `deny <reason>`), `Skip` and `Open
  it first` (text items; the answer by Other), `Approve with Touch ID` and `Skip` (approval); then per non-skipped
  item: approval → `aoforge-ledger approve <id> --env <env from the item>` then `ledger waiting approved <id>`; else
  `ledger waiting answer <id> --json`; show what it printed; on a refusal show it and go on to the next item;
  (4) when the answer's delivery is `next_prompt` and the session is live on this host, SendMessage `@<session>` with
  exactly `<id> was answered from the waiting list; read it: node ~/.claude/aoforge/bin/aof-tools.cjs ledger answers`;
  (5) the rules: the skill never writes an answer itself; approvals only by Touch ID through core; a session's open
  dialog is answered by that session's own hook (83-28), not by a message; elicitations are answered in their session.
- Mark may also type `answer <n> <text>` as his message; the skill then runs only `ledger waiting answer <n>`.
- Skill section for sessions that wait: `ledger wait --on me --kind vote|review|question --title "<what you need, one
  line>" [--for LG-n] --artifact <https URL or file>`; the answer arrives by itself (a wake-up or the next prompt) with
  the resolve command to run after acting on it; `ledger answers` reads any waiting answer; a SendMessage from
  another session is a pointer, never an answer or an approval. `ledger name <name>` names the session.
- SessionStart, after the items: me = humanHandle (83-19); unknown → no lines. Else, with time left in the 9 s
  deadline, `list --type wait --on <me> --state open --json` bounded by min(4 s, what is left); digestCounts excluding
  this session's own waits → `N session(s) waiting for you (M item(s), oldest LG-n): /aoforge:waiting`; zero → none;
  failure → `waiting for you: unknown (<reason>): /aoforge:waiting`. Then, when the ledger answered, the protocol line:
  `When you stop for <me>'s decision on a mockup, doc or PR, record it: aof-tools ledger wait --on me --kind vote
  --title "<what you need>" --artifact <url>`. 83-19's name-ask line stays first. Items max = 8 − header − the lines
  added.
</gotchas>

## Test list

Spawned hook (Task 2, `work-ledger-hook.waiting.test.js`), outermost first:
1. AOFORGE_HUMAN=mark, `list --mine` answers one item, `list --type wait --on mark --state open` answers 83-23's
   D1 waits on mark → the count line `4 sessions waiting for you (5 items, oldest LG-412): /aoforge:waiting` and the
   protocol line; total lines ≤ 8; the second call's argv exact. With 83-19's ask line present (a new unnamed
   session) it is the first line and the total is still ≤ 8.
2. The session's own wait (owner = this session) is not counted.
3. Zero waits → no count line; the protocol line present.
4. The second list offline → `waiting for you: unknown (offline): /aoforge:waiting`, no protocol line, the items still
   shown; the deadline used up by the first call → `unknown (timed out …)`, no second spawn.
5. (I) No person known → no second call, no new lines; AOFORGE_HUMAN=justin → the call says `--on justin`.
6. Unconfigured machine → silent as before; ten items held → header + 5 items + `+N more` + the two lines = 8.

Skill contract (Task 1, `waiting-skill.repo.test.cjs`):
7. The skill exists with `name: waiting` and allowed-tools Bash, AskUserQuestion and SendMessage; doc-refs accepts
   `/aoforge:waiting`.
8. Every `aof-tools.cjs ledger …` line in the skill parses against FLAG_SPEC (waiting, `--view`, open, jump, answer,
   approved, answers, wait --on me --kind --artifact, resolve, name); every `waiting answer` line has the id and no
   other word.
9. The text contains the rules: the skill never writes an answer itself; the AskUserQuestion header is the item's id;
   approvals only through `aoforge-ledger approve` after Mark picks "Approve with Touch ID"; SendMessage carries only
   the pointer sentence; never resolve another session's wait.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The /aoforge:waiting skill (rows 7-9)</name>
  <files>plugins/aoforge/skills/waiting/SKILL.md, plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs</files>
  <action>
Contract rows first (RED with no skill), then the skill per the gotchas, short and imperative like skills/todo. One
fenced command per step, the exact flags 83-21 and 83-23 registered.
  </action>
  <verify>mkdir -p $SP/83-24/tmp $SP/83-24/home && TMPDIR=$SP/83-24/tmp HOME=$SP/83-24/home node --test plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED before the skill, then exit 0</verify>
  <done>Rows 7-9 pass; doc-refs and flag-spec repo tests green; commits test/feat (83-24).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The SessionStart count and protocol lines (rows 1-6)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.waiting.test.js</files>
  <action>
Spawned rows one at a time. After the snapshot, the second read per the gotchas through work-ledger-waiting.cjs
digestCounts (lazy require), bounded by the remaining deadline; then the two lines. Update the hook header's
SessionStart paragraph (two reads, the line cap).
  </action>
  <verify>mkdir -p $SP/83-24/tmp $SP/83-24/home && TMPDIR=$SP/83-24/tmp HOME=$SP/83-24/home node --test plugins/aoforge/hooks/work-ledger-hook.waiting.test.js plugins/aoforge/hooks/work-ledger-hook.names.test.js plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-6 pass; 83-09 and 83-19 SessionStart rows still green; commits test/feat (83-24).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-9 pass.
- `rg -n -e 'resolve LG' plugins/aoforge/skills/waiting/SKILL.md` shows only the waiting session's own resolve.
- `rg -n -e 'waiting answer [^<]' plugins/aoforge/skills/waiting/SKILL.md` shows only `waiting answer <id>` forms (no answer words).
- Full suite green.
</verification>

<success_criteria>
- Mark opens any session (in Wave or a terminal) and sees how many sessions wait for him; `/aoforge:waiting` shows
  the to-do list, opens a mockup, asks him the open items, carries each pick to the session that asked (which
  continues on its own), and runs the Touch ID approval for a release he chooses to approve.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-24-SUMMARY.md`
</output>
