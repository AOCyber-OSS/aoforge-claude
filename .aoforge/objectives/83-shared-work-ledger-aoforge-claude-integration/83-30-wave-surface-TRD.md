---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "30"
type: tdd
wave: 13
depends_on: ["83-26", "83-27"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/wave.cjs
  - plugins/aoforge/aoforge/bin/lib/wave.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs
  - plugins/aoforge/hooks/work-ledger-attention.js
  - plugins/aoforge/hooks/work-ledger-attention.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.wave.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-16, WLC-13]
must_haves:
  truths:
    - "In Wave, a session that starts waiting on Mark gets a badge on its own block and tab header at once (a question mark for questions, votes and reviews, a bell for permission dialogs, a stamp for approvals; priority 20; no beep), cleared when its waits close"
    - "A session's Wave block is titled with its session name once Mark has named it (or it was started with `claude -n` / renamed)"
    - "`aof-tools ledger waiting --view` shows the rendered to-do list (83-26's todo.md) in one Wave preview block that later runs reuse; `--watch` keeps a live to-do list in a terminal block; `waiting wave-widget` prints (and with `--install`, merges after a backup) a Wave widget `aoforge-waiting` that opens it from Wave's sidebar"
    - "`aof-tools ledger waiting jump <n|LG-n>` focuses the waiting session's Wave block when it is in the current tab, and otherwise says which tab, or how to reach a session outside Wave (resume command, or Studio's Jump to session)"
    - "Outside Wave nothing changes: no wsh call, the same text output; every wsh call is argv-only with a 2 s bound and never fails the caller"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/wave.cjs
      provides: "detect, badge, clearBadge, setTitle, openView, blockAlive, focus, widgetEntry, installWidget"
      exports: [detect, badge, clearBadge, setTitle, openView, blockAlive, focus, widgetEntry, installWidget, BADGES]
  key_links:
    - from: "work-ledger-attention.cjs runWorker"
      to: "wave.badge / wave.clearBadge on the session's own block (name file surfaces.wave)"
      via: "at once when a record opens (before the grace), cleared when the session has no open record"
      pattern: "clearBadge"
    - from: "work-ledger-waiting-cli.cjs waiting --view | jump"
      to: "wave.openView(todo.md) | wave.focus(block)"
      via: "83-26's snapshot and surfaces"
      pattern: "openView"
---

# TRD 83-30: Wave: badges, block titles, the list in a block, jump

<objective>
Make Wave, where Mark runs his sessions, a first surface for what waits on him: badges on the waiting sessions'
blocks, session names on the blocks, the rendered to-do list in a Wave block or widget, and a jump to the session that
asked.

Purpose: WLC-16 (83-CONTEXT "Revision 4", R4-7, R4-9; Mark 2026-12-28: "It should support both 'terminal' I use wave
and AODex studio"). aoforge-claude#175.
Output: `wave.cjs`, the worker's badges, the block title on a chosen name, `waiting --view|--watch|jump|wave-widget`.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── wave.cjs                          ← CREATE
├── wave.test.cjs                     ← CREATE
├── work-ledger-attention.cjs         ← MODIFY (badges)
├── work-ledger-waiting-cli.cjs       ← MODIFY (view, watch, jump, wave-widget)
└── work-ledger-cli.wave.test.cjs     ← CREATE
plugins/aoforge/hooks/
└── work-ledger-attention.js          ← MODIFY (block title)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 4": the Wave research, R4-7, R4-9, defaults)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-26-SUMMARY.md (snapshot paths, item.session surfaces, renderTodoText)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file `surfaces.wave`)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-22-SUMMARY.md (where sessionTitle is emitted)
@plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs (runWorker: where records open and close)
@plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs
Wave facts (0.14.5 on Mark's Mac; `wsh <cmd> --help` checked 2026-12-28): `wsh badge [icon] --color --priority
[--beep] [--clear] -b <block>`; `wsh view <file>` (markdown rendered); `wsh setmeta -b <block> key=value` (a file
block's `file` change shows at once); `wsh getmeta -b <block> [key]`; `wsh focusblock -b <block>` (current tab);
`wsh blocks list --json`; `wsh wavepath config`; widgets live in `<config>/widgets.json` (term block: `view: "term"`,
`controller: "cmd"`, `cmd`, `cmd:runonstart`, `cmd:clearonstart`).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-30): <desc>" --files <paths>`.
- Tests: a fake `wsh` script on PATH through AOFORGE_WSH (records argv, answers `blocks list --json` from a fixture);
  never the real wsh in unit and spawned tests; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-30/`.
- TDD cadence (LOCKED) for rows: one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open
  a PR.
- The one live check (Task 1) touches Mark's Wave: one block opened and deleted, nothing else, through
  `~/.local/bin/heavy --light`.
</context>

<embedded_context>

<codebase_examples>
Spawn without a shell, bounded, never throwing (work-ledger-client.cjs run): `spawnSync(bin, argv, {encoding:
'utf8', timeout: 2000, env})`, the result read, errors turned into `{ok: false, reason}`. A `_setRunner` seam for tests.
Wave's own Claude Code snippet uses `wsh badge bell-exclamation --color '#e0b956' --priority 20 --beep` and
`wsh badge message-question …`; AOForge uses the same icons and priority without `--beep`.
</codebase_examples>

<anti_patterns>
- Passing WAVETERM_JWT anywhere, or any id that is not UUID-shaped, to wsh.
- `--beep`, `wsh notify` or any desktop notification (Mark rejected notifications).
- Badging a block that is not the waiting session's own (the badge goes on `surfaces.wave.block` of that session).
- Editing Wave's widgets.json without `--install`, without a backup, or beyond the `aoforge-waiting` key.
- A wsh failure that changes an exit code or delays a hook (2 s bound; the worker, not the hook, sets badges).
</anti_patterns>

<error_recovery>
- `frame:title` is not the key Wave 0.14.5 shows as a block's title: read Wave's source for that tag
  (github.com/wavetermdev/waveterm, `pkg/waveobj/metaconsts.go`, read-only) and use the key it names; record it.
- `wsh view` of an updated file does not refresh: re-set `file=` on the remembered block with setmeta; if that does
  not refresh either, `--view` opens a new block and deletes the old one (`wsh deleteblock -b`).
- `focusblock` of a block in another tab does nothing: jump prints the tab and leaves the badge as the marker.
</error_recovery>

</embedded_context>

<gotchas>
- detect({env}): Wave when `TERM_PROGRAM === 'waveterm'` or `WAVETERM === '1'`; wsh = AOFORGE_WSH (tests), else
  `wsh` on PATH, else `~/Library/Application Support/waveterm/bin/wsh` on darwin when it exists; else not present.
  Block, tab and workspace from WAVETERM_BLOCKID, WAVETERM_TABID, WAVETERM_WORKSPACEID only when UUID-shaped.
- BADGES: question, vote, review, explicit, ask → `message-question` `#e0b956`; permission → `bell-exclamation`
  `#e0b956`; approval, request → `stamp` `#58a6ff`; all priority 20. badge(block, kind) → `wsh badge <icon> --color
  <c> --priority 20 -b <block>`; clearBadge(block) → `wsh badge --clear -b <block>`.
- Worker: on each loop, for this session's name file with `surfaces.wave` and `work_ledger.wave_badges` on
  (AOFORGE_WAVE_BADGES=off): a record that opened since the last loop → badge with its kind (the highest-priority open
  kind wins); no open record left → clearBadge once. State keeps `badge: {kind, at}` so a badge is set once, not per
  loop. Badges run before the grace; the ledger write still waits for it.
- Block title: when 83-22's UserPromptSubmit emits sessionTitle (a chosen name) or the name file changes source to
  `title`, and the payload's process has a Wave block (detect from the hook's env), call setTitle(block, name) after
  writing the output; bounded, silent.
- `waiting --view`: write the snapshot (83-26), then in Wave: the remembered block (`<stateDir>/waiting/wave-view.json`
  `{block}`) alive (blockAlive via `blocks list --json`) → `setmeta -b <block> file=<todo.md>`; else `wsh view
  <todo.md>` and remember the new block (parse its id from `blocks list --json`, the newest preview block with that
  file). Outside Wave: print the path and `open it in any markdown viewer`. Exit 0 even if wsh fails (stderr warning).
- `waiting --watch [--every <s>]` (default 30, minimum 10): loop: loadDigest → toTodo → writeSnapshot → `\x1b[H\x1b[2J`
  + renderTodoText + `updated HH:MM · Ctrl-C to stop`; sleep; SIGINT exits 0. An outage keeps the last list marked
  unavailable (83-26).
- `waiting jump <n|LG-n>`: the item from the snapshot; its session's `surfaces.wave.block`: same tab as the caller
  (blocks list --json) → focus and print `focused <session>`; another tab → `<session> is in Wave tab <tab id>; its
  block is badged`; no Wave block → `surfaces.node_session` → `<session> runs in AODex Studio: Jump to session there`;
  else the resume command (83-26 `resume`) or the other host.
- `waiting wave-widget [--install]`: widgetEntry({home}) = `{"aoforge-waiting": {"display:order": -1, "icon":
  "list-check", "label": "waiting", "description": "What is waiting for you (AOForge)", "blockdef": {"meta": {"view":
  "term", "controller": "cmd", "cmd": "node <home>/.claude/aoforge/bin/aof-tools.cjs ledger waiting --watch",
  "cmd:runonstart": true, "cmd:clearonstart": true}}}}`; print it. `--install`: config dir from `wsh wavepath config`;
  back up widgets.json to `<stateDir>/backups/widgets.json.<epoch>` when it exists; merge only `aoforge-waiting`; write
  tmp + rename; print `installed: wsh launch aoforge-waiting`.
</gotchas>

## Test list

wave.cjs (Task 1, `wave.test.cjs`, fake wsh):
1. detect: Wave env with UUIDs → present, ids; a non-UUID block → block null; no Wave env → not present; AOFORGE_WSH
   wins.
2. badge('permission') → argv `badge bell-exclamation --color #e0b956 --priority 20 -b <uuid>`; no `--beep` ever;
   clearBadge → `badge --clear -b <uuid>`; a block `x; rm` → no call.
3. setTitle → `setmeta -b <uuid> frame:title=<name>` (or the key Task 1's live check found); openView, blockAlive and
   focus argv; a wsh that hangs → `{ok: false, reason: 'timed out'}` within 2.5 s; a missing wsh → not present, no
   throw.
4. widgetEntry exact object; installWidget into a temp config dir: no file → created; an existing file with other
   widgets → kept, backup written, only `aoforge-waiting` added; malformed JSON → refused, file untouched.

Worker and hook (Task 2):
5. A1's name file has `surfaces.wave`; an ask opens → one `badge message-question` call at once (fake clock at t0, no
   ledger call yet); the wait written at t0+301 → no second badge call; resolved → one `badge --clear`.
6. A permission and a question open together → `bell-exclamation`… highest priority kept; closing the permission →
   badge re-set to `message-question`; AOFORGE_WAVE_BADGES=off → no wsh call.
7. (I) B7's worker never calls wsh with A1's block.
8. Hook: UserPromptSubmit that emits sessionTitle `release-coordinator` in a Wave env → one `setmeta … frame:title=
   release-coordinator`; outside Wave → no call; the hook's output unchanged.

CLI (Task 3, `work-ledger-cli.wave.test.cjs`, fake ledger answering 83-23's D1, fake wsh):
9. `waiting --view` in Wave with no remembered block → `view <stateDir>/waiting/todo.md`, block remembered; again →
   `setmeta -b <block> file=…`; the block gone → a new `view`; outside Wave → prints the path, no wsh call.
10. `waiting --watch --every 10` for two loops (an env that stops after N loops for tests) → two redraws with the
    clear sequence and the 83-26 text.
11. `waiting jump 3` (aodex-drive-7e, same tab) → `focusblock -b <its block>`; another tab → the tab line; b7
    (node_session) → the Studio line; release-coordinator (other host) → the host line.
12. `waiting wave-widget` prints the entry; `--install` with a temp config dir writes it and the backup.
13. `ledger --help` lists `--view`, `--watch`, `jump`, `wave-widget`; flag guard; dispatch-completeness.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: wave.cjs, with one live check of Wave's keys (rows 1-4)</name>
  <files>plugins/aoforge/aoforge/bin/lib/wave.cjs, plugins/aoforge/aoforge/bin/lib/wave.test.cjs</files>
  <action>
First the live check (5 minutes, read-mostly): confirm in Wave's source the meta key a block shows as its title;
with the real wsh, open one preview block of a temp markdown file, change the file and re-set `file=`, see whether
the block refreshes (`wsh getmeta`, `wsh blocks list --json`), try `focusblock` on it, then delete it
(`wsh deleteblock -b`). Record the findings in the SUMMARY. Then rows 1-4 one at a time against the fake wsh. Node
builtins only; every function returns `{ok, reason?}` and never throws.
  </action>
  <verify>mkdir -p $SP/83-30/tmp $SP/83-30/home && TMPDIR=$SP/83-30/tmp HOME=$SP/83-30/home node --test plugins/aoforge/aoforge/bin/lib/wave.test.cjs → RED per row before code, then exit 0; `wsh blocks list --json` after the live check lists no block the check opened</verify>
  <done>Rows 1-4 pass; live findings recorded; commits test/feat (83-30).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Badges from the worker, the block title from the hook (rows 5-8)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs, plugins/aoforge/hooks/work-ledger-attention.js, plugins/aoforge/hooks/work-ledger-attention.test.js</files>
  <action>
Worker rows first (in-process, fake clock, fake wsh), then the hook row (spawned). The worker reads the session's
name file for `surfaces.wave` once per loop; wave.cjs is required lazily and only when the session has a Wave block.
The hook calls setTitle only on the branch that already emits sessionTitle.

# CRITICAL: badges go only on the waiting session's own block; no beep, no notification.
  </action>
  <verify>mkdir -p $SP/83-30/tmp $SP/83-30/home && TMPDIR=$SP/83-30/tmp HOME=$SP/83-30/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs plugins/aoforge/hooks/work-ledger-attention.test.js plugins/aoforge/hooks/work-ledger-attention.cost.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 5-8 pass; 83-20, 83-22, 83-26 and 83-27 rows still green (the cost row too); commits test/feat (83-30).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `waiting --view`, `--watch`, `jump`, `wave-widget` (rows 9-13)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.wave.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Spawned rows one at a time. Registrations (help details, FLAG_SPEC `waiting` gains `--view`, `--watch`, `--every`,
`--install` and the `jump` and `wave-widget` forms) in row 9's commit. `--watch` exits on SIGINT with 0 and has a
test-only loop limit env.
  </action>
  <verify>mkdir -p $SP/83-30/tmp $SP/83-30/home && TMPDIR=$SP/83-30/tmp HOME=$SP/83-30/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.wave.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.todo.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.answer.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 9-13 pass; 83-26 and 83-27 CLI rows still green; commits test/feat (83-30).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-13 pass; the live check's findings are in the SUMMARY.
- `rg -n -e '--beep' -e 'notify' -e 'WAVETERM_JWT' plugins/aoforge/aoforge/bin/lib/wave.cjs` shows only the comment that says none is used.
- Full suite green.
</verification>

<success_criteria>
- In Wave, Mark sees a gold question mark on the tab of the session that asked him something, opens the `waiting`
  widget or `aof-tools ledger waiting --view` to read the rendered to-do list, and `waiting jump 3` takes him to the
  block that asked; the session blocks carry the names he gave them.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-30-SUMMARY.md`
(the live findings: title key, preview refresh, cross-tab focus)
</output>
