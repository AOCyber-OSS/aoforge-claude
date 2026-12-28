---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "19"
type: tdd
wave: 6
depends_on: ["83-02", "83-09"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-session-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.names.test.cjs
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.names.test.js
autonomous: true
requirements: [WLC-11, WLC-12]
must_haves:
  truths:
    - "A session's ledger name is readable: the person's own title (`claude -n`, `/rename`) or the name they chose when asked, slugged, else the provisional `<repo>[-<worktree or branch leaf>]-<hex2>` (aoforge-claude-ledger-build-9c), never the bare two hex characters when SessionStart ran"
    - "Every `aof-tools ledger` call and every ledger hook of that session writes as that name (by.name), read from the session's name file; `--session` and AOFORGE_SESSION_NAME still win"
    - "A new interactive session with no custom title and no chosen name is asked for one: SessionStart's context tells Claude to ask the person first (AskUserQuestion, two suggestions, Other to type) and to run `aof-tools ledger name <answer>`; SessionStart never sets sessionTitle by itself (Mark 2026-12-28: no silent auto-name); a person's title is never overwritten"
    - "The name file records where the session runs: Wave block, tab and workspace ids when WAVETERM_* are set, the Node session id when AOCORE_NODE_SESSION_ID is set (83-30, 83-26 read them)"
    - "The client knows the session's person: AOFORGE_HUMAN, else the handle core reported for this session's own owner ref; never another session's"
    - "A machine that never configured the ledger sees no change: no name file, no title, no output"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs
      provides: "slug, deriveName, suggestions, gitFacts, the name file, surfacesFromEnv, askNameLine, humanHandle, learnHuman"
      exports: [slug, deriveName, suggestNames, gitFacts, nameFilePath, readNameFile, writeNameFile, surfacesFromEnv, askNameLine, humanHandle, learnHuman]
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs
      provides: "hand-built hook payloads for every attention event, git dirs, name files (used by 83-20 to 83-24)"
  key_links:
    - from: "work-ledger-client.resolveIdentity"
      to: "work-ledger-session-name.readNameFile"
      via: "flag > AOFORGE_SESSION_NAME > name file for this session id > hex2"
      pattern: "readNameFile"
    - from: "work-ledger-hook.js sessionStartEvent"
      to: "additionalContext name-ask line (askNameLine)"
      via: "only on source startup, no payload session_title, no chosen name, no AOFORGE_SESSION_NAME, ask_session_name on"
      pattern: "askNameLine"
---

# TRD 83-19: Readable session names and the session's person

<objective>
Fix session naming (a live smoke test on 2026-12-28 found sessions named by the first two hex characters of their id)
and give the client the session's person, the two identity facts the waits-on-you work (83-20 to 83-24) needs.

Purpose: WLC-11 and the identity part of WLC-12 (83-CONTEXT "Revision 3", R3-1 and R3-2, as changed by "Revision 4"
R4-8 and R4-9; aoforge-claude#175). Mark, 2026-12-28: "I do need sessions to be named; aoforge should ask when we
start a new session."
Output: hook-payload fixtures for 83-19 to 83-30, a session-name module, the client reading the name file and learning
the person, SessionStart writing the name file (provisional when derived, with the Wave and Node ids) and the
name-ask line. Applying a chosen name to the Claude title is 83-22's (UserPromptSubmit `sessionTitle`).
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-session-fixtures.cjs   ← CREATE
├── work-ledger-session-fixtures.test.cjs           ← CREATE
├── work-ledger-session-name.cjs                    ← CREATE
├── work-ledger-session-name.test.cjs               ← CREATE
├── work-ledger-client.cjs                          ← MODIFY (resolveIdentity, run learns the person)
└── work-ledger-client.names.test.cjs               ← CREATE
plugins/aoforge/hooks/
├── work-ledger-hook.js                             ← MODIFY (SessionStart only)
└── work-ledger-hook.names.test.js                  ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3", R3-1, R3-2, the research list)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-09-SUMMARY.md (SessionStart deadlines, the stamp keyed by id)
@plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs (resolveIdentity lines 180-210, childEnv, run, stateDir)
@plugins/aoforge/hooks/work-ledger-hook.js (sessionStartEvent, emit, DEADLINES, GIT_TIMEOUT_MS, releasePatterns' config read)
@plugins/aoforge/hooks/__fixtures__/hook-output-schema.js (SESSION_START_FIELDS, sessionStartProblems)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs (83-01: installFakeLedger, session, okList, sessionStartPayload, stopPayload, promptPayload)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-19): <desc>" --files <paths>`.
- Tests: the 83-01 fake on AOFORGE_LEDGER_BIN; HOME, TMPDIR and AOFORGE_WORK_LEDGER_DIR under `$SP/83-19/`; never the
  real `~/.claude`, GitHub, the real ledger or a real core binary. Every test sets AOFORGE_LEDGER_BIN or
  `AOFORGE_WORK_LEDGER=off` (Mark's machine has aoforge-ledger on PATH).
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only (no LLM-generated data). The machine is under memory pressure: scoped `node --test <files>`
  only; the full suite once, at the end, through `~/.local/bin/heavy` when present.
</context>

<embedded_context>

<codebase_examples>
Today's name rule (work-ledger-client.cjs, CONTEXT decision 10, replaced here):
`const name = f.session || e.AOFORGE_SESSION_NAME || (sessionId ? sessionId.slice(0, 2).toLowerCase() : null);`
The new order keeps flag and env first and inserts the name file before the hex fallback; resolveIdentity gains an
optional `home` (stateDir needs it) and stays free of git and the network.

Config read pattern (work-ledger-hook.js releasePatterns): read `<dir>/.aoforge/config.json` with try/catch, a missing
or malformed file is the default. Use the same for `work_ledger.ask_session_name` (default true), with
`AOFORGE_ASK_SESSION_NAME=off` as an env escape. (`work_ledger.session_title` from Revision 3 is not built.)

Atomic write pattern (work-ledger-client.cjs writeJsonAtomic, around line 307): tmp file then rename. Reuse it (export it
or copy the 6 lines) for the name file and human.json.
</codebase_examples>

<anti_patterns>
- Running git from resolveIdentity or the client: git runs only in the SessionStart hook (bounded), and its result is
  stored in the name file.
- A PWD-based fallback in resolveIdentity: every spawned test inherits PWD, so it would rename `a1` in dozens of
  existing rows. The fallback with no name file stays the two hex characters.
- Overwriting a person's title: payload `session_title` present means no ask line and no sessionTitle.
- Emitting sessionTitle from SessionStart: the derived name is a suggestion until the person picks it (R4-8).
- Asking in a session no person drives: AOFORGE_SESSION_NAME set (the Node's Forge runs, scripts) or a source other
  than startup → no ask line.
- Reading WAVETERM_JWT or any other WAVETERM_* value than the three ids into the name file (the JWT is a credential).
- Learning the person from any owner in core's JSON: only a SessionRef whose session_id is this session's.
- Writing anything on a machine that never configured the ledger.
</anti_patterns>

<error_recovery>
- An existing client or hook test pins the two-hex name and now sees a name file: it was writing under a shared state
  dir; give it its own AOFORGE_WORK_LEDGER_DIR, never change the expected name.
- hook-output-schema.js does not accept sessionTitle where you put it: follow SESSION_START_FIELDS (it is the checked
  reading of the hooks reference); record where it goes in the SUMMARY.
- `git` slow under load: each git call is bounded by GIT_TIMEOUT_MS and by what the SessionStart deadline leaves; on
  timeout derive from the directory name and say so in the name file (`source: "dir"`).
</error_recovery>

</embedded_context>

<gotchas>
- slug(s, max): NFKD, drop combining marks, lowercase, runs of anything outside `[a-z0-9]` become one `-`, trim `-`,
  cut to `max` at the last `-` at or before `max` when there is one, else hard cut; empty → `s`.
- deriveName({git, cwd, sessionId}): hex2 = first two characters of the id, lowercased. With git.top: repo = the
  origin's `<owner>/<name>` name part, else basename(top); leaf = basename(top) when it differs from repo (a worktree
  dir), else the branch's last `/` segment when the branch is not main, master or HEAD; base = leaf ? (leaf starts
  with repo ? leaf : `${repo}-${leaf}`) : repo. Without git: base = basename(cwd). Name = `${slug(base, 28)}-${hex2}`.
  A title: `slug(title, 40)`, no suffix.
- Name file `<stateDir>/sessions/<session id>.json`, mode 0600, written by tmp + rename: `{v: 1, session_id, name,
  source: "title"|"set"|"derived"|"dir", provisional, title?, suggestions?, cwd, host, pid, socket, surfaces: {wave:
  {block, tab, workspace} | null, node_session: string | null}, set_at}` (`pid` = CLAUDE_PID, `socket` =
  CLAUDE_CODE_MESSAGING_SOCKET, either null; `provisional` true only for derived/dir; `suggestions` = two names, the
  derived one and `<repo>-<branch leaf>` when it differs, else `<repo>-<cwd leaf>`; `wave` from WAVETERM_BLOCKID,
  WAVETERM_TABID, WAVETERM_WORKSPACEID only when all three are UUID-shaped; `node_session` from AOCORE_NODE_SESSION_ID
  when `^[A-Za-z0-9._-]{1,64}$`). 83-21's `ledger name` writes `source: "set"`, provisional false; 83-22 applies it
  to the Claude title and refreshes it from a UserPromptSubmit `session_title`; 83-23, 83-26 and 83-30 read host, pid,
  socket, cwd and surfaces.
- SessionStart order: never configured → return (as today). Payload `session_title` → name from it, source title, not
  provisional, no ask. Else a name file for this id → keep its name and source (stable across resume, clear and
  compact; git is not run again), refresh only `surfaces`, `pid` and `socket` (a resumed session may be in another Wave
  block). Else gitFacts (two calls, each bounded) → derived, provisional. Write the file, then the snapshot runs with
  that name (it is read back through resolveIdentity, so the child env carries it). Then, only when source is startup,
  the name is provisional, AOFORGE_SESSION_NAME is unset and the setting is on: one context line from
  `askNameLine({suggestions})`: `This session has no name yet. Before anything else, ask your person to name it with
  AskUserQuestion (header "Session name"; options "<s1>" and "<s2>"; they can type another), then run: node
  ~/.claude/aoforge/bin/aof-tools.cjs ledger name "<their answer>"`. It counts toward the 8-line cap and comes first.
  Never sessionTitle from SessionStart.
- humanHandle({env, home}) → AOFORGE_HUMAN, else `<stateDir>/human.json` handle, else null. learnHuman: in client.run
  after exit 0 with JSON, only when AOFORGE_HUMAN is unset; walk `owner`, `item.owner`, `claim.owner`, `items[].owner`;
  the first ref with session_id === this session's id and a non-empty human that matches `^[a-z0-9][a-z0-9._-]{0,38}$`
  is written `{v: 1, handle, learned_from: <verb>, at}`. Never throws (run must not).
</gotchas>

## Test list

Outermost first: the spawned SessionStart hook, then the client, then the module. Isolation rows are marked (I).

Fixtures (Task 1, `work-ledger-session-fixtures.test.cjs`):
- F1. Session ids A1 (`a1c3e5f7-…`, 83-07's) and B7 (`b7e2…`, hand-written UUID); payload builders, each composing
  83-01's base payload (session_id, cwd, transcript_path): `askPayload({questions, toolUseId})`,
  `askAnsweredPayload({answers})`, `permissionPayload({toolName, toolInput})`, `permissionDeniedPayload`,
  `notificationPayload(type, message)`, `stopWithMessage(text)`, `promptWithTitle({prompt, sessionTitle})`,
  `sessionStartWithTitle({source, sessionTitle})`, `sessionEndPayload(reason)`, `interruptPayload`,
  `postToolPayload(toolName)`; each sets `hook_event_name` and the fields from 83-CONTEXT's research list only.
- F2. `gitRepoDir({remote, branch, worktreeDir})` makes a mkdtemp repo (`git init -b <branch>`, `git remote add origin
  https://github.com/<remote>.git`) in a dir named `worktreeDir`; `plainDir(name)`; deterministic.
- F3. `nameFileFor(sessionId, o)` builds the name-file object; `ASSUMPTIONS` lists each payload field with its doc source.

Spawned hook (Task 3, `work-ledger-hook.names.test.js`, fake ledger answering `okList([])`):
1. SessionStart with `session_title: "Drive picker"` → name file `{name: "drive-picker", source: "title", provisional:
   false}`; the header line names `drive-picker`; the `list --mine` child env carries AOFORGE_SESSION_NAME=drive-picker;
   output has no sessionTitle and no ask line.
2. No title, source startup, cwd = gitRepoDir({remote: 'AOCyberAI/aoforge-claude', worktreeDir: 'ledger-build'}),
   session A1 → name file `aoforge-claude-ledger-build-a1`, provisional true; additionalContext's first line is the
   ask line naming both suggestions and the exact `ledger name` command; output has NO sessionTitle;
   `sessionStartProblems(output)` is `[]`.
3. Branch `feat/drive-1288` in a dir named `aodex` with origin AOCyberAI/aodex → `aodex-drive-1288-a1`; branch main →
   `aodex-a1`; plainDir('Source') → `source-a1`.
4. `.aoforge/config.json` `{"work_ledger": {"ask_session_name": false}}`, AOFORGE_ASK_SESSION_NAME=off,
   AOFORGE_SESSION_NAME=forge-run-1 (a tool-started session) or source `resume`/`clear`/`compact` → file written (or
   kept), no ask line.
5. Resume (source resume) with a name file `{source: "set", name: "release-coordinator"}` and no title → kept, git not
   run (gitFacts call counter seam), no ask line, no sessionTitle; `surfaces.wave` refreshed from the new
   WAVETERM_BLOCKID.
6. (I) B7's SessionStart in the same worktree → `…-b7` in B7's file; A1's file unchanged byte for byte.
7. Unconfigured machine (`envWithoutBinary()`, no state dir) → no sessions dir, stdout empty, as before this TRD.
8. Wave and Node ids: WAVETERM_BLOCKID/TABID/WORKSPACEID set (hand-written UUIDs) → `surfaces.wave` holds the three;
   one not UUID-shaped → `wave: null`; WAVETERM_JWT set → its value appears nowhere in the file; AOCORE_NODE_SESSION_ID
   `s-42` → `node_session: "s-42"`, `s 42; rm` → null.

Client (Task 2, `work-ledger-client.names.test.cjs`):
8. resolveIdentity: `--session x` > AOFORGE_SESSION_NAME > name file > hex2; (I) a name file for another id is not read;
   a garbled file → hex2 plus one warning; no `home` → the old behavior exactly.
9. run `claim LG-12` (fake answers okClaim with owner session('a1', {human: 'mark', session_id: A1})) with no
   AOFORGE_HUMAN → human.json `{handle: 'mark'}`; (I) an owner with B7's id and human 'justin' → nothing written; with
   AOFORGE_HUMAN=mark nothing written; a human like `mark; rm` is not written.
10. humanHandle: env > file > null.

Module (Task 2, `work-ledger-session-name.test.cjs`):
11. slug table: `Drive picker` → `drive-picker`; `Ünïcode  Title!!` → `unicode-title`; 60 dashed chars cut at a dash ≤ 40;
    `---` → `s`.
12. deriveName table (rows 2-3 plus: origin missing → repo = basename(top); detached HEAD → no leaf; leaf starting with
    the repo name not doubled); suggestNames gives two distinct names (the derived one first); surfacesFromEnv table
    (row 8's cases, pure); askNameLine({suggestions}) exact text with two quoted options.
13. gitFacts on a non-repo → `{top: null}`; on gitRepoDir → `{top, repo: 'AOCyberAI/aoforge-claude', branch}`; a git
    that exceeds its bound → `{top: null, timedOut: true}` (runner seam).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Hook payload and git fixtures (F1-F3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-session-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (playbook habit 4). F1-F3 one at a time, RED then GREEN. Compose 83-01's builders; every
value hand-written; payload fields only from 83-CONTEXT "Revision 3" research (AskUserQuestion `tool_input.questions[]`
with `question`, `header`, `options[{label, description}]`, `multiSelect`; PermissionRequest `tool_name`, `tool_input`;
Notification `notification_type`, `message`; Stop `last_assistant_message`; UserPromptSubmit `prompt`, `session_title`;
SessionEnd `reason`). The AskUserQuestion answer shape is undocumented: the builder puts the map in both
`tool_input.answers` and `tool_response.answers` and ASSUMPTIONS says so.
  </action>
  <verify>mkdir -p $SP/83-19/tmp $SP/83-19/home && TMPDIR=$SP/83-19/tmp HOME=$SP/83-19/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-session-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED per row before its builder, then exit 0</verify>
  <done>F1-F3 pass; 83-01's rows unchanged; commits `test(83-19)`, `feat(83-19)`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The name module, the client's name file and the person (rows 8-13)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.names.test.cjs</files>
  <action>
Module rows 11-13 first (pure, plus gitFacts behind a runner seam like the client's `_setRunner`), then client rows
8-10. work-ledger-session-name.cjs uses node builtins only (hooks load it) and never throws from readNameFile,
humanHandle or learnHuman. resolveIdentity({flags, env, home}) per the gotchas; run passes `home`; learnHuman runs
after a successful run. Update the client's header comment and resolveIdentity's doc to the new order (keep docs
true). Change no existing client test.
  </action>
  <verify>mkdir -p $SP/83-19/tmp $SP/83-19/home && TMPDIR=$SP/83-19/tmp HOME=$SP/83-19/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.names.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 8-13 pass; every existing client and CLI row still green with its two-hex names; commits test/feat (83-19).</done>
  <recovery>If an existing row fails because it shares a state dir with a name file, isolate its AOFORGE_WORK_LEDGER_DIR; never edit its expected name.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: SessionStart writes the name file and asks for a name (rows 1-8)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.names.test.js</files>
  <action>
Spawned rows one at a time through hooks/__fixtures__/hook-runner.js. In sessionStartEvent, before the snapshot: the
naming step per the gotchas (configured check first, so an unconfigured machine is untouched), bounded git through
gitFacts with min(GIT_TIMEOUT_MS, what the 9 s deadline leaves minus the snapshot's 4 s), then the name file, then the
snapshot with `home`, then the ask line (askNameLine, exported from work-ledger-session-name.cjs) first in the
context lines. Update the hook's header comment (Events line and the SessionStart paragraph).

# CRITICAL: SessionStart never emits sessionTitle. The person names the session; 83-22 applies the chosen name.
  </action>
  <verify>mkdir -p $SP/83-19/tmp $SP/83-19/home && TMPDIR=$SP/83-19/tmp HOME=$SP/83-19/home node --test plugins/aoforge/hooks/work-ledger-hook.names.test.js plugins/aoforge/hooks/work-ledger-hook.test.js plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/hook-coexistence.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-8 pass; 83-08 and 83-09 hook rows still green; `rg -n sessionTitle plugins/aoforge/hooks/work-ledger-hook.js` prints nothing; commits test/feat (83-19).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows F1-F3 and 1-13 pass.
- `rg -n 'WAVETERM_JWT' plugins/aoforge/aoforge/bin/lib/work-ledger-session-name.cjs` shows it only in the comment
  that says it is never read.
- `rg -n 'slice\(0, 2\)' plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` shows the fallback only after the name file.
- `rg -n -e 'spawnSync\(.git' -e "'git'" plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- A new session in `~/Source/.df-worktrees/aoforge-claude/ledger-build` first asks Mark what to call it, offering
  `aoforge-claude-ledger-build-9c`; until he answers the ledger shows that provisional name; one Mark started with
  `claude -n drive-picker` or renamed with `/rename drive-picker` is never asked and appears as `drive-picker`; the
  client knows the session's person and its Wave block for the waits that follow.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md`
(where sessionTitle goes in the output, and the name file's exact shape for 83-20 to 83-23)
</output>
