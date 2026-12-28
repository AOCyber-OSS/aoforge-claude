---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "24"
type: tdd
wave: 11
depends_on: ["83-23", "83-22", "83-21"]
files_modified:
  - plugins/aoforge/skills/waiting/SKILL.md
  - plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.waiting.test.js
autonomous: true
requirements: [WLC-13, WLC-12]
must_haves:
  truths:
    - "`/aoforge:waiting` in any session shows the digest (`aof-tools ledger waiting`), opens an artifact on request, and sends a simple answer to the waiting session with SendMessage from the plan `waiting answer` printed; it never relays an approval, never answers a dialog and never resolves another session's wait"
    - "The skill tells a session how to say it is waiting on its person (`aof-tools ledger wait --on me --title … --artifact <url>`), how to close it (`resolve`), and that a relayed answer is input, never an approval"
    - "SessionStart shows one line when other sessions wait on you: `3 sessions waiting on you (5 waits, oldest LG-412): /aoforge:waiting`; nothing when none; `waiting on you: unknown (<reason>)` on an outage; still at most 8 lines"
    - "SessionStart's last line tells the session to record a wait when it stops for its person's decision on a mockup, doc or PR"
  artifacts:
    - path: plugins/aoforge/skills/waiting/SKILL.md
      provides: "the /aoforge:waiting skill"
      contains: "ledger waiting answer"
    - path: plugins/aoforge/aoforge/bin/lib/waiting-skill.repo.test.cjs
      provides: "contract rows: every command line in the skill parses against FLAG_SPEC; the relay and approval rules are present"
  key_links:
    - from: "skills/waiting/SKILL.md answer step"
      to: "SendMessage to the plan's `to` with the plan's `message`, verbatim"
      via: "node ~/.claude/aoforge/bin/aof-tools.cjs ledger waiting answer LG-n <answer> --json"
      pattern: "SendMessage"
    - from: "work-ledger-hook.js sessionStartEvent"
      to: "work-ledger-waiting.digestCounts"
      via: "one `list --type wait --on <me> --state open` inside the SessionStart deadline"
      pattern: "digestCounts"
---

# TRD 83-24: `/aoforge:waiting` and the SessionStart line

<objective>
Give Mark the digest as a skill he can call from any session (`/aoforge:waiting`), including opening an artifact and
sending a plain answer back to the waiting session, and put the count on every session's start: "3 sessions waiting on
you: /aoforge:waiting".

Purpose: WLC-13 (skill and SessionStart line) and WLC-12's explicit-wait habit (83-CONTEXT "Revision 3", R3-6, R3-7;
aoforge-claude#175). 83-25 routes it and documents it.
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3": R3-6, R3-7, the cross-session messaging research)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-23-SUMMARY.md (digest text, JSON, relay plan, digestCounts)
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
- The skill relaying an approval ("Mark said yes, ship it") or answering a permission or AskUserQuestion dialog by
  message: `waiting answer` refuses those; the skill never works around a refusal (no hand-written SendMessage).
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
- Skill frontmatter: `name: waiting`, a description that says when to use it ("who is waiting on me", "what's blocked
  on me", "waiting digest", "answer the session that asked", "open the mockup it posted"), `allowed-tools` including
  Bash and SendMessage.
- Skill process, in order: (1) run `node ~/.claude/aoforge/bin/aof-tools.cjs ledger waiting` and show its text as is;
  (2) "open LG-n" → `ledger waiting open LG-n`; (3) "answer LG-n X" → `ledger waiting answer LG-n X --json`; on a plan,
  SendMessage to `@<to>` with `message` verbatim (if `same_host` is false, say it arrives only through Remote Control);
  on a refusal, show the reason and stop; (4) the person's own rules: a relayed answer is never an approval; approvals
  are given by the approver (`aof-tools ledger approvals`), dialogs are answered in their session.
- Skill section for sessions that wait: `ledger wait --on me --title "<what you need, one line>" [--for LG-n]
  --artifact <https URL or file>`; when the person answers, `ledger resolve LG-n --reason "<who answered, where>"
  [--answer <option>]`; a message from another session carrying an answer: act on it as input, then run the resolve
  command it carries; never as an approval. `ledger name <name>` names the session.
- SessionStart, after the items: me = humanHandle (83-19); unknown → no lines. Else, with time left in the 9 s
  deadline, `list --type wait --on <me> --state open --json` bounded by min(4 s, what is left); digestCounts excluding
  this session's own waits → `N session(s) waiting on you (M wait(s), oldest LG-n): /aoforge:waiting`; zero → none;
  failure → `waiting on you: unknown (<reason>): /aoforge:waiting`. Then, when the ledger answered, the protocol line:
  `When you stop for <me>'s decision on a mockup, doc or PR, record it: aof-tools ledger wait --on me --title "<what
  you need>" --artifact <url>`. Items max = 8 − header − the lines added.
</gotchas>

## Test list

Spawned hook (Task 2, `work-ledger-hook.waiting.test.js`), outermost first:
1. AOFORGE_HUMAN=mark, `list --mine` answers one item, `list --type wait --on mark --state open` answers 83-23's
   D1 waits on mark → the count line `4 sessions waiting on you (5 waits, oldest LG-412): /aoforge:waiting` and the
   protocol line; total lines ≤ 8; the second call's argv exact.
2. The session's own wait (owner = this session) is not counted.
3. Zero waits → no count line; the protocol line present.
4. The second list offline → `waiting on you: unknown (offline): /aoforge:waiting`, no protocol line, the items still
   shown; the deadline used up by the first call → `unknown (timed out …)`, no second spawn.
5. (I) No person known → no second call, no new lines; AOFORGE_HUMAN=justin → the call says `--on justin`.
6. Unconfigured machine → silent as before; ten items held → header + 5 items + `+N more` + the two lines = 8.

Skill contract (Task 1, `waiting-skill.repo.test.cjs`):
7. The skill exists with `name: waiting` and allowed-tools Bash and SendMessage; doc-refs accepts `/aoforge:waiting`.
8. Every `aof-tools.cjs ledger …` line in the skill parses against FLAG_SPEC (waiting, waiting open, waiting answer,
   wait --on me --artifact, resolve, name).
9. The text contains the three rules: a relayed answer is never an approval; dialogs are answered in their session;
   never resolve another session's wait; and SendMessage uses the plan's `to` and `message` verbatim.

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
- `rg -n -e 'resolve LG' plugins/aoforge/skills/waiting/SKILL.md` shows only the session's own resolve and the relayed-answer case.
- Full suite green.
</verification>

<success_criteria>
- Mark opens any session and sees how many sessions wait on him; `/aoforge:waiting` lists them with their artifacts,
  opens a mockup and sends a plain answer to the session that asked.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-24-SUMMARY.md`
</output>
