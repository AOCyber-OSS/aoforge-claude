---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "22"
type: tdd
wave: 10
depends_on: ["83-20"]
files_modified:
  - plugins/aoforge/hooks/work-ledger-attention.js
  - plugins/aoforge/hooks/work-ledger-attention.test.js
  - plugins/aoforge/hooks/work-ledger-attention.cost.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-12, WLC-11]
must_haves:
  truths:
    - "An AskUserQuestion, a permission dialog, an MCP elicitation or a turn that ends on a question records an open wait on the session's person through 83-20, without the hook waiting on anything but one local append"
    - "Typing in the session, answering the dialog, a denial, an interrupt or a later tool call resolves the session's automatic waits; ending the session withdraws them"
    - "On the person's next prompt the session is reminded of its own open explicit waits with the exact `aof-tools ledger resolve` command, and told once about a wait that could not be recorded"
    - "A `/rename` mid-session (UserPromptSubmit `session_title`) renames the session in the ledger from its next call; a name the person chose when asked (`aof-tools ledger name`, source set) becomes the Claude session title at the next prompt (UserPromptSubmit `sessionTitle`); a provisional derived name never does"
    - "A session the AOCore Node runs (AOCORE_NODE_SESSION_ID set) records no permission waits: the Node's own approvals board, shown in Studio, already holds them"
    - "A tool call with no open permission record costs one stat and no module load; a machine without the ledger is silent"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-attention.js
      provides: "the hook for PreToolUse/PostToolUse/PostToolUseFailure(AskUserQuestion and any tool), PermissionRequest, PermissionDenied, Notification, Stop, UserPromptSubmit, Interrupt, SessionEnd"
    - path: plugins/aoforge/hooks/hooks.json
      provides: "the entries, each with a 5 s timeout"
      contains: "work-ledger-attention.js"
  key_links:
    - from: "work-ledger-attention.js"
      to: "work-ledger-attention.cjs classify → appendOps → startWorker"
      via: "one append per event, then the detached worker"
      pattern: "startWorker"
    - from: "work-ledger-attention.js UserPromptSubmit"
      to: "work-ledger-session-name.writeNameFile"
      via: "session_title differs from the name file's title"
      pattern: "writeNameFile"
---

# TRD 83-22: The attention hook and its hooks.json entries

<objective>
Wire Claude Code's hook events to 83-20's attention core: one small hook script that classifies the payload, appends
the ops to the session's journal, starts the detached worker, reminds the session of its explicit waits, and keeps the
session's name in step with `/rename`.

Purpose: WLC-12 (83-CONTEXT "Revision 3", R3-3 to R3-5) and the rename part of WLC-11, with "Revision 4" R4-5 (3)
and R4-8. aoforge-claude#175. This hook never decides a dialog; 83-28's answer-wait is the only AOForge hook that does.
Output: `hooks/work-ledger-attention.js`, its tests, the hooks.json entries.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3": research list, R3-3 to R3-5)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (ops, state, KIND_PREFIX, startWorker)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file, payload fixtures)
@plugins/aoforge/hooks/work-ledger-hook.js (escapes, the cheap pre-checks before any require, emit shapes)
@plugins/aoforge/hooks/hooks.json
@plugins/aoforge/hooks/__fixtures__/hook-runner.js, hook-output-schema.js
@plugins/aoforge/hooks/hook-coexistence.test.js (what it pins about hooks.json)
@plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs (every registered hook script needs a CLAUDE.md `### Hooks` bullet)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-22): <desc>" --files <paths>`.
- Tests: spawned through hook-runner with 83-19's payload builders; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under
  `$SP/83-22/`; the worker spawn is observed through 83-20's `_setSpawn` seam in-process tests or an env
  `AOFORGE_ATTENTION_NO_WORKER=1` in spawned tests (the hook then appends only); never the real ledger.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. Scoped `node --test <files>`; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
work-ledger-hook.js keeps its cheap path free of requires: escapes from env, `readStdin()`, a regex pre-check, then
`parsePayload`, then `require(path.join(LIB, 'work-ledger-client.cjs'))` only when needed. Copy that shape.
Exit 0 on every path, `try { main(); } catch {}` at the bottom, no decision keys in any output.

UserPromptSubmit output: `{hookSpecificOutput: {hookEventName: 'UserPromptSubmit', additionalContext: '<lines>'}}`
(hook-coexistence.test.js merges two of them). Stop output, when any: `{systemMessage}`.
</codebase_examples>

<anti_patterns>
- A network call, a lock or a sleep in the hook: append and start the worker, nothing else.
- Loading work-ledger-attention.cjs on a PostToolUse whose session has no open permission record.
- Treating a cross-session message as the person's answer: only UserPromptSubmit (the person typed) and the dialogs'
  own events resolve; this hook never sees a peer message as a prompt.
- Blocking, denying or rewriting the AskUserQuestion or the permission dialog (no decision, no updatedInput).
- Resolving explicit waits automatically: the session decides; the hook only reminds.
</anti_patterns>

<error_recovery>
- hook-coexistence.test.js pins the entry list: add the new entries to its expectations in the commit that adds them.
- A Claude Code that lacks an event (older version): the entry is inert; nothing else depends on it (Notification
  permission_prompt is the fallback for PermissionRequest).
</error_recovery>

</embedded_context>

<gotchas>
- Entries (hooks.json), each `node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-attention.js`, timeout 5: PreToolUse
  matcher `AskUserQuestion`; PostToolUse matcher `*`; PostToolUseFailure matcher `*`; PermissionRequest matcher `*`;
  PermissionDenied matcher `*`; Notification matcher `permission_prompt|elicitation_dialog`; Stop; UserPromptSubmit;
  Interrupt; SessionEnd. Existing entries keep their order; the new ones go last in each event.
- Cheap path: escapes (AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off) → read stdin → for PostToolUse and
  PostToolUseFailure of a tool other than AskUserQuestion: find `session_id` with a regex, stat
  `<stateDir>/attention/<id>.perm`; absent → exit with no require. The marker is created when this hook appends an
  open permission op and removed when it appends a permission or auto resolve.
- Then: client.isConfigured({env, home}) false → exit silently. classify(payload) (83-20) → [] → exit. Notification
  permission_prompt while `.perm` exists → drop (PermissionRequest already opened it). AOCORE_NODE_SESSION_ID set →
  drop every open permission op (the Node's board has it; R4-5). appendOps → startWorker (skipped under
  AOFORGE_ATTENTION_NO_WORKER=1).
- UserPromptSubmit, besides resolve auto: (a) `session_title` present and different from the name file's `title` →
  writeNameFile source title (83-19); (a2) no (a), the name file's source is `set` and its name differs from the
  payload's `session_title` (absent counts as different) → output `hookSpecificOutput.sessionTitle = <name>` beside
  any additionalContext (once: Claude Code then sends that title back as `session_title`); provisional names never; (b) readState: explicit records still open (no `explicit-done`), at most 3 →
  additionalContext `work ledger: open waits on <person> from this session: LG-31 "<title>" (+N more). If this message
  answers one, close it: aof-tools ledger resolve LG-31 --reason "<person> answered in the session" [--answer <one of:
  a, b>]`; (c) records `failed` or `no-person` not yet surfaced → one line each (`work ledger: a wait on you was not
  recorded: <reason>; set AOFORGE_HUMAN=<your handle>` for no-person), then append `{op: "surfaced", key}`. Titles in
  these lines through text-escape `untrustedText`.
- SessionEnd: append the withdraw op and start the worker (a detached child outlives the 1.5 s SessionEnd budget).
- Subagents: payloads with `agent_id` are the same session (same session_id); a subagent's Stop is SubagentStop and is
  not registered.
</gotchas>

## Test list

Spawned (Task 1, `work-ledger-attention.test.js`, AOFORGE_ATTENTION_NO_WORKER=1, journal read back), outermost first:
1. PreToolUse(AskUserQuestion) → one `open ask` line in A1's journal; stdout empty; exit 0; the `.perm` marker absent.
2. PermissionRequest(Bash `gh pr merge 1542`) → open permission line and `.perm`; a following Notification
   permission_prompt → no second line; PostToolUse(Bash) → a resolve-permission line and `.perm` removed.
3. Notification elicitation_dialog → open elicitation; idle_prompt → nothing.
4. Stop with "Which of the two layouts should ship? https://claude.ai/… " → resolve-permission and open question
   (links in the op); Stop "Done." → resolve-permission only.
5. UserPromptSubmit → resolve auto; with state holding explicit LG-31 (title "vote on the Save to… copy", options a, b)
   → additionalContext names LG-31 and the exact resolve command with `--answer <one of: a, b>`; with LG-31 done → no
   reminder line.
6. UserPromptSubmit with `session_title: "drive picker"` while the name file says `aoforge-claude-ledger-build-a1` →
   name file `{name: "drive-picker", source: "title"}`; the next `aof-tools ledger list --mine` (spawned, fake) runs as
   drive-picker.
6a. Name file `{source: "set", name: "release-coordinator"}` (the person answered the name ask) and no
   `session_title` → stdout `hookSpecificOutput.sessionTitle` is `release-coordinator` and hook-output-schema accepts
   it; with `session_title: "release-coordinator"` → no sessionTitle; a provisional derived name → no sessionTitle.
6b. AOCORE_NODE_SESSION_ID set: PermissionRequest(Bash) → no journal line and no `.perm`; AskUserQuestion still opens.
7. A failed record (`offline`) and a `no-person` record → one line each on the next UserPromptSubmit, then never again.
8. SessionEnd → withdraw line; Interrupt and PermissionDenied → resolve lines.
9. (I) B7's UserPromptSubmit and SessionEnd write only B7's journal; A1's journal and `.perm` untouched; A1's explicit
   waits never appear in B7's reminder.
10. Unconfigured machine → no journal dir, no output, for every event; AOFORGE_WORK_LEDGER=off the same.
11. Every stdout passes hook-output-schema's checks for its event (no decision keys).

Cost (Task 2, `work-ledger-attention.cost.test.js`) and registration:
12. PostToolUse(Read) for a session with no `.perm`: the hook loads neither work-ledger-attention.cjs nor
    work-ledger-client.cjs (checked through `NODE_DEBUG=module` output or a require hook in-process) and exits 0.
13. hooks.json holds the ten entries with timeout 5 and the matchers above; existing entries unchanged in order;
    hook-coexistence rows pass; hook-inventory passes with a CLAUDE.md bullet for work-ledger-attention.js (Observability
    list: "PreToolUse/PostToolUse(AskUserQuestion, any tool) + PermissionRequest + Notification + Stop + UserPromptSubmit +
    Interrupt + SessionEnd; records and resolves waits on the session's person through a detached worker; never blocks.
    Escape `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`.").
14. With the worker enabled (spawn seam in-process): one startWorker per appended batch.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The hook (rows 1-11)</name>
  <files>plugins/aoforge/hooks/work-ledger-attention.js, plugins/aoforge/hooks/work-ledger-attention.test.js</files>
  <action>
Spawned rows one at a time. Structure: header comment (events, what each becomes, never blocks, escapes, cost),
cheap path, then the per-event branch calling 83-20 (classify, appendOps, readState, startWorker) and 83-19
(readNameFile, writeNameFile, humanHandle for the reminder's person). Output only for UserPromptSubmit
(additionalContext and, per gotcha (a2), sessionTitle), nothing for the other events. 83-27 adds the typed-evidence
capture to this same hook later; leave the UserPromptSubmit branch a small function it can extend.
  </action>
  <verify>mkdir -p $SP/83-22/tmp $SP/83-22/home && TMPDIR=$SP/83-22/tmp HOME=$SP/83-22/home node --test plugins/aoforge/hooks/work-ledger-attention.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-11 pass; commits test/feat (83-22).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Registration and the cost row (rows 12-14)</name>
  <files>plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/work-ledger-attention.cost.test.js, CLAUDE.md</files>
  <action>
Row 12 first (the cheap path), then hooks.json (row 13; update hook-coexistence expectations only where it pins the
entry list, and add the CLAUDE.md hook bullet hook-inventory needs), then row 14. Do not touch the existing
work-ledger-hook.js entries.
  </action>
  <verify>mkdir -p $SP/83-22/tmp $SP/83-22/home && TMPDIR=$SP/83-22/tmp HOME=$SP/83-22/home node --test plugins/aoforge/hooks/work-ledger-attention.cost.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/work-ledger-attention.test.js plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 12-14 pass; existing hook suites green; commits test/feat (83-22).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-14 pass.
- `rg -n -e 'permissionDecision' -e '"decision"' -e 'updatedInput' plugins/aoforge/hooks/work-ledger-attention.js` prints nothing (decisions are 83-28's answer-wait only).
- `rg -n 'work-ledger-attention.js' plugins/aoforge/hooks/hooks.json` shows ten entries.
- Full suite green.
</verification>

<success_criteria>
- Mark leaves a session at an AskUserQuestion or a permission dialog for five minutes and the ledger shows that
  session waiting on him; he answers and the wait closes; a session's `/rename`, or the name he gave when asked, shows
  in the ledger and in its title from its next call.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-22-SUMMARY.md`
</output>
