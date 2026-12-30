---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "26"
type: tdd
wave: 11
depends_on: ["83-23"]
files_modified:
  - plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-todo-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-todo.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.todo.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-14, WLC-13]
must_haves:
  truths:
    - "`aof-tools ledger waiting` shows a numbered to-do list of what waits on the person ('Waiting for you'), most urgent first: each item's ledger id, kind, age, session, what it needs, how to answer it, and its links"
    - "`aof-tools ledger waiting --json` prints one `aoforge.todo/v1` object that validates against `references/aoforge-todo-v1.schema.json`; Wave, Studio and a claude.ai page render this object and compute nothing of their own"
    - "Every `waiting` run, and the attention worker after each wait it writes or closes, rewrites `<stateDir>/waiting/todo.json` and `todo.md` atomically (0600); on an outage the snapshot keeps the last good items and says `available: false` with the reason, never an empty list"
    - "The kind of each item (ask, permission, question, elicitation, vote, review, approval, request, explicit) comes from core's fields and the title prefix, so a list read on any machine shows the same kinds; approvals and release requests say 'approve with Touch ID' and never offer a typed answer"
    - "The by-session view of 83-23 stays available as `waiting --by-session`"
  artifacts:
    - path: plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json
      provides: "the JSON Schema (draft 2020-12) of the list: the contract with AODex Studio and the AOCore Node"
      contains: "aoforge.todo/v1"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs
      provides: "toTodo, validateTodo, renderTodoText, renderTodoMarkdown, writeSnapshot, readSnapshot, refreshSnapshot, kindOf, answerHint"
      exports: [toTodo, validateTodo, renderTodoText, renderTodoMarkdown, writeSnapshot, readSnapshot, refreshSnapshot, kindOf, answerHint, SCHEMA_ID]
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-todo-fixtures.cjs
      provides: "the D1 digest as a to-do object, name files with Wave and Node surfaces, an outage pair"
  key_links:
    - from: "work-ledger-waiting-cli.cjs waiting"
      to: "work-ledger-todo.toTodo(loadDigest(...)) → renderTodoText | JSON | writeSnapshot"
      via: "one model (83-23), one contract (this TRD), three renderings"
      pattern: "toTodo"
    - from: "work-ledger-attention.cjs runWorker"
      to: "work-ledger-todo.refreshSnapshot"
      via: "after a wait is written or closed, lazy require, bounded, never throws"
      pattern: "refreshSnapshot"
---

# TRD 83-26: The to-do list contract (`aoforge.todo/v1`)

<objective>
Make "what is waiting for you" a to-do list with one structured form that every surface renders: the terminal, Wave
(83-30), AODex Studio (through the Node: 83-CONTEXT asks J1-J6) and a claude.ai page. AOForge alone builds the list;
the surfaces only draw it.

Purpose: WLC-14 and the list part of WLC-13 (83-CONTEXT "Revision 4", R4-1; Mark 2026-12-28: "Digest should start as
essentially a to-do list that can be rendered in a visual way"; "Our work with AOForge should complement and leverage
AODex Studio"). aoforge-claude#175.
Output: the schema, fixtures, `work-ledger-todo.cjs`, `waiting` printing the to-do text, `--json`, `--by-session`,
the snapshot files and the worker's refresh.
</objective>

<file_tree>
plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json   ← CREATE
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-todo-fixtures.cjs                  ← CREATE
├── work-ledger-todo-fixtures.test.cjs                          ← CREATE
├── work-ledger-todo.cjs                                        ← CREATE
├── work-ledger-todo.test.cjs                                   ← CREATE
├── work-ledger-waiting-cli.cjs                                 ← MODIFY (83-23's handler)
├── work-ledger-cli.todo.test.cjs                               ← CREATE
├── work-ledger-attention.cjs                                   ← MODIFY (worker refresh)
└── work-ledger-attention-worker.test.cjs                       ← MODIFY (one row)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": R4-1, R4-6, R4-9, R4-10, asks J1-J6)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-23-SUMMARY.md (loadDigest's object, renderDigest text, the handler file)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file: host, pid, cwd, surfaces)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (KIND_PREFIX, runWorker's write and resolve points)
@plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs, work-ledger-waiting-cli.cjs (83-23)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs (sanitize, partyText)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-waiting-fixtures.cjs (D1)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-26): <desc>" --files <paths>`.
- Tests: the 83-01 fake; an injected `now`; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-26/`; never the real
  ledger, `~/.claude` or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. No new dependency (no JSON Schema library: validateTodo is a hand-written check of the
  same rules, and a repo row proves the two agree on the fixtures). Scoped `node --test <files>`; the full suite once
  at the end through `~/.local/bin/heavy`.
- No `/aoforge:waiting` token in code (doc-refs: 83-24 creates the skill).
</context>

<embedded_context>

<codebase_examples>
83-23's handler: `waiting [open LG-n]` in work-ledger-waiting-cli.cjs; loadDigest takes every input injected
(`{env, home, me, run, now, budgetMs, hostname, nameFiles, isAlive}`) and returns `{available, reason?, me, read_at,
sessions: [{ref, host, stale, waits, holds, claims}], others, warnings}`. toTodo maps that object; it does not call
the ledger itself.

Atomic write (work-ledger-client.cjs writeJsonAtomic): tmp file in the same dir, then rename. writeSnapshot writes
todo.json, then todo.md, each that way, dir 0700, files 0600.
</codebase_examples>

<anti_patterns>
- A second list model: toTodo reads 83-23's loadDigest object; it never re-queries or re-groups the ledger.
- Putting a credential, WAVETERM_JWT, a session's transcript path or a prompt into the JSON.
- An empty `items` with `available: false` when a previous snapshot had items (the surfaces would show "nothing").
- A `Date` call inside render functions (now is injected).
- Answer instructions that relay an approval: approval and request items carry only the Touch ID command.
</anti_patterns>

<error_recovery>
- 83-23's object lacks a field this TRD needs (e.g. a wait's `scope` or `on.roles`): read it from the raw item 83-23
  keeps on each wait; if it does not keep it, add it in work-ledger-waiting.cjs with a row there and say so in the
  SUMMARY.
- A schema keyword the hand validator does not implement: keep the schema to the keywords it implements (type,
  required, enum, const, pattern, maxLength, items, additionalProperties false at the top level and on items).
</error_recovery>

</embedded_context>

<gotchas>
- `aoforge.todo/v1` (top level, additionalProperties false): `schema` const `"aoforge.todo/v1"`; `generated_at` (ISO);
  `person` (handle); `host`; `ledger` `{repo, available, reason (null|string), read_at (ISO|null), last_good_at
  (ISO|null)}`; `counts` `{items, sessions}`; `items` []; `sessions` []; `warnings` [] (strings). Item:
  `{n (1-based), id (^LG-[0-9]+$), kind, title (≤ 140), need (≤ 200), since (ISO|null), age_s (int|null), priority,
  session (name), session_id, host, stale (bool), lease_until (ISO|null), work ({id, title}|null), options ([] ≤ 10),
  artifacts ([{url}|{path, host}] ≤ 10), answer {mode, options?, free_text?, decisions?, command?, how}, deliver
  {same_host, via}}`. Session: `{name, id, host, live, waiting (int), holds ([{id, title, state}] ≤ 8), claims
  ([string] ≤ 8), more (int), surfaces {wave: {block, tab, workspace}|null, node_session: string|null, resume:
  string|null}}`. `kind` enum: ask, permission, question, elicitation, vote, review, explicit, approval, request,
  change (reserved for ops mode, never produced here).
- kindOf(wait): `scope` set → approval; `on.roles` set → request; else by title prefix (KIND_PREFIX): `asks:` ask,
  `permission:` permission, `question:` question, `mcp:` elicitation, `vote:` vote, `review:` review; else explicit.
  The prefix is cut from `title`.
- priority: approval and request 30; permission and ask 20; question, vote, review, explicit 15; elicitation 10.
  Items order: priority desc, then `since` asc (null last), then LG number asc; `n` is the position.
- answerHint(item): approval/request → `{mode: "touch_id", command: "aoforge-ledger approve <id> --env <env from the
  scope, else prod>", how: "approve with Touch ID in a session on your Mac"}`; permission → `{mode: "decision",
  decisions: ["allow_once", "deny"], free_text: true (the reason for a deny), how}`; ask, question, vote, review,
  explicit → `{mode: options.length ? "choice" : "text", options, free_text: true, how}`; elicitation, and an ask
  whose title carries `(+N more)` (several questions: 83-28 answers one-question dialogs only) → `{mode: "in_session",
  how: "answer it in that session"}` with deliver.via `in_session`. need = the title for questions; `Allow or deny: <tool summary>` for
  permissions; `Vote: <title>`, `Review: <title>`; `Approve: <title>` for approvals.
- deliver: `same_host` = item.host === this host; via: ask/permission → `dialog`, question/vote/review/explicit →
  `rewake`, approval/request → `touch_id`, elicitation → `in_session`; not same host and not touch_id → `other_host`.
- Surfaces from this host's name files only (`<stateDir>/sessions/*.json`, 83-19); `resume` = `cd <cwd> && claude
  --resume <session_id>` when the pid is gone; a session on another host has `surfaces` all null.
- renderTodoText(todo, {width = 100}): header `Waiting for you (<person>): <N> to do from <S> session(s). Read <HH:MM>
  from <repo>.`; per item `[ ] <n>  <id>  <kind>  <age>  <session>[ (<host>) when not this host][ · Wave][ · Studio]`,
  then the need on its own indented line, then options (`options: A | B (or type an answer)`), the Touch ID command,
  or `allow once | deny`, then each link; footer `Answer: aof-tools ledger waiting answer <n> · Open: aof-tools ledger
  waiting open <id>`, then `Also working: <session> (<holds>)…`. None → `Nothing is waiting for you (<person>).`;
  unavailable → `work ledger unavailable: <reason>` plus `last good list <HH:MM>:` and the snapshot's items marked
  `(stale)`. Every string through sanitize.
- renderTodoMarkdown(todo): `# Waiting for you (<person>)`, one line of counts and the read time, `- [ ] **<id> ·
  <kind>** · <session> · <age>` with the need and links as indented lines (`[<label or host>](<url>)`), the Touch ID
  command in backticks, a `## Sessions` table (Session, Waiting, Holds). Markdown-escape `\`, `*`, `_`, `[`, `]`,
  `(`, `)`, `<`, `>`, `|` in every text from the ledger; links only `https:`.
- CLI: `waiting` → to-do text and writes the snapshot when the ledger answered; `--json` → the object (and the
  snapshot); `--by-session` → 83-23's renderDigest; `--no-write` → no snapshot; `--quiet` → writes the snapshot, prints
  `waiting for you: <N> (snapshot <path>)`. The snapshot is written after the output, and a write failure is one
  stderr warning (exit stays 0).
- refreshSnapshot({env, home, now}): loadDigest → toTodo → writeSnapshot within 15 s total; returns `{ok, reason}`,
  never throws. The worker calls it once after a loop that wrote or resolved any wait (lazy require); not under
  AOFORGE_TODO_SNAPSHOT=off.
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-todo-fixtures.test.cjs`):
- T1. `todoFromD1(now)`: the exact `aoforge.todo/v1` object for 83-23's D1 at 20:14 UTC on host `marks-mbp`, written by
  hand; `nameFilesD1()`: aodex-drive-7e with Wave surfaces (hand-written UUIDs), release-coordinator on studio-mini
  (no file on this host), eden-biz-trades-co-b7 with `node_session: "s-7"`; `outagePair()`: a good snapshot and an
  offline digest. Deterministic.
- T2. Every fixture object passes validateTodo once it exists (RED until Task 2).

Model and renderers (Task 2, `work-ledger-todo.test.cjs`), outermost behavior first:
1. renderTodoText(toTodo(D1)) → the exact text: LG-421 approval first with the Touch ID command and `(studio-mini)`,
   then LG-420 permission `allow once | deny`, then LG-412 `options: A | B (or type an answer)`, then LG-415 vote with
   its link; footer; Also working with b7's claim. (LG-430 on justin never appears: 83-23 dropped it.)
2. toTodo(D1) deepEquals `todoFromD1`; `n` follows the priority order; kinds from prefixes and scope/roles; titles
   have no prefix.
3. answerHint and deliver tables: one row per kind; another host → `other_host` except approval (`touch_id`).
4. Surfaces: aodex-drive-7e carries `wave`; b7 `node_session: "s-7"`; release-coordinator all null; a dead pid →
   `resume` with its cwd.
5. renderTodoMarkdown(D1) → exact markdown; a title `[x](javascript:…)` is escaped, a non-https link is dropped.
6. validateTodo: the fixture passes; a missing `ledger`, a kind `chore`, an id `412`, an extra top-level key, 11
   artifacts → each one error naming the path; the schema file parses and lists the same required keys and enums
   (repo row: read the JSON file and compare to validateTodo's tables).
7. Outage: writeSnapshot(good) then a digest offline → the written snapshot has `available: false`, the reason, the
   good items and `last_good_at`; renderTodoText says unavailable and lists them `(stale)`; never `Nothing is waiting`.
8. (I) Wrong person: toTodo never lists a wait whose `on.human` is another handle (defence in depth over 83-23), and
   `person` is the digest's `me`.

CLI and worker (Task 3, `work-ledger-cli.todo.test.cjs`, fake ledger answering D1; worker row in the worker test):
9. `waiting` → row 1's text; `<stateDir>/waiting/todo.json` validates and `todo.md` equals renderTodoMarkdown; both
   0600, dir 0700.
10. `waiting --json` → stdout parses, validates, `schema` is `aoforge.todo/v1`; `--by-session` → 83-23's text;
    `--no-write` → no files; `--quiet` → one line and the files.
11. Offline after a good run → exit 1, the unavailable text, the snapshot keeps the good items.
12. Worker: after it writes LG-31 (83-20 row 9), the snapshot is refreshed once (fake calls: the wait, then list
    reads); AOFORGE_TODO_SNAPSHOT=off → no refresh; a refresh that times out → the worker's state is unchanged.
13. `ledger --help` names `--json`, `--by-session`, `--quiet`, `--no-write` under waiting; flag guard accepts them;
    dispatch-completeness green.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: To-do fixtures (T1-T2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-todo-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-todo-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (habit 4). Compose 83-23's D1 and 83-19's name-file builder; hand-write the expected
`aoforge.todo/v1` object field by field (this object is the contract's worked example, and 83-25 copies it into
docs/todo-contract.md). T2 is RED until Task 2 exports validateTodo; mark it with a `todo` pointing at Task 2 only if
node:test needs it, else commit T1 green and add T2 with Task 2's first commit.
  </action>
  <verify>mkdir -p $SP/83-26/tmp $SP/83-26/home && TMPDIR=$SP/83-26/tmp HOME=$SP/83-26/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-todo-fixtures.test.cjs → RED before the builders, then exit 0</verify>
  <done>T1 passes (T2 with Task 2); commits `test(83-26)`, `feat(83-26)`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Schema, toTodo, validate and the two renderings (rows 1-8)</name>
  <files>plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json, plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-todo.test.cjs</files>
  <action>
One row at a time, outermost first (the text Mark reads), then the object, hints, surfaces, markdown, validation,
outage, isolation. Node builtins only; pure functions take `now` and `hostname`; writeSnapshot/readSnapshot take the
dir. The schema file is draft 2020-12 with `$id` `https://aocyber.ai/schemas/aoforge-todo-v1.json` and a top
`description` saying who renders it (terminal, Wave, AODex Studio through AOCore Node, claude.ai) and that consumers
must show `available: false` as unavailable, never as an empty list. Header comment of work-ledger-todo.cjs: the
contract, its consumers, and that nothing here talks to the network.
  </action>
  <verify>mkdir -p $SP/83-26/tmp $SP/83-26/home && TMPDIR=$SP/83-26/tmp HOME=$SP/83-26/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-todo.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-todo-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-8 and T2 pass; `node -e "JSON.parse(require('fs').readFileSync('plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json','utf8'))"` exits 0; commits test/feat (83-26).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `waiting` prints the list, `--json`, the snapshot, the worker refresh (rows 9-13)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.todo.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Spawned rows one at a time. The handler's default view becomes the to-do text; 83-23's view moves behind
`--by-session` (83-23's spawned rows keep passing with that flag added in their argv: change only their argv, never
their expected text). Registrations (help details, FLAG_SPEC `waiting.bools` gains `--json`, `--by-session`,
`--no-write`, `--quiet`) in row 10's commit. Worker: one lazy `refreshSnapshot` call after a loop that wrote or
resolved a wait (row 12), bounded and silent.

# CRITICAL: the ledger is still read-only here; the snapshot is a local file under the state dir.
  </action>
  <verify>mkdir -p $SP/83-26/tmp $SP/83-26/home && TMPDIR=$SP/83-26/tmp HOME=$SP/83-26/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.todo.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waiting.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 9-13 pass; 83-20, 83-21 and 83-23 rows still green; commits test/feat (83-26).</done>
  <recovery>If 83-23's handler still lives in work-ledger-cli.cjs (its SUMMARY says why), move it to work-ledger-waiting-cli.cjs in this task's first commit as a pure move (its tests unchanged and green), then add the rows.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- T1-T2 and rows 1-13 pass.
- `rg -n -e "run\('wait'" -e "'resolve'" -e "'update'" plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs` prints nothing.
- `rg -n -e 'WAVETERM_JWT' -e 'transcript_path' plugins/aoforge/aoforge/bin/lib/work-ledger-todo.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Mark runs `aof-tools ledger waiting` in any session and reads a numbered to-do list, most urgent first; the same
  list sits in `~/.claude/aoforge/state/work-ledger/waiting/todo.json` and `todo.md` for Wave and Studio to draw.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-26-SUMMARY.md`
(the exact to-do text for D1, the schema's required keys and enums, the snapshot paths: 83-27, 83-30, 83-24 and 83-25
copy them)
</output>
