---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "02"
type: tdd
wave: 2
depends_on: ["94-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/sessions.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/sessions.test.cjs
  - plugins/aoforge/hooks/register-session.js
  - plugins/aoforge/hooks/register-session.test.js
  - plugins/aoforge/hooks/hooks.json
  - CLAUDE.md
autonomous: true
requirements: [RES-10, RES-17]
must_haves:
  truths:
    - "Every session that starts (or resumes) has a registry record with its session id, Claude Code pid and that process's start time, project dir and first/last seen; SessionEnd stamps ended_at"
    - "liveness() answers live, superseded (the same live process after /clear), ended (SessionEnd, dead pid, or a reused pid whose start time differs) or unknown (no record)"
    - "resolveOwnership(labelSession, mySession) answers yours (same id, or same live owner process), other-live, ended or unknown, and never calls another live session's resource yours"
    - "Recording is cheap: one `ps -o lstart=` call when a pid is first seen, last_seen written at most once a minute; the hooks never block and never print"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/sessions.cjs
      provides: "recordSession, markEnded, recordWorktree, readSession, listSessions, liveness, resolveOwnership, ownerKey"
      min_lines: 150
    - path: plugins/aoforge/hooks/register-session.js
      provides: "SessionStart + SessionEnd hook; exports main()"
  key_links:
    - from: "hooks.json SessionStart and SessionEnd"
      to: "register-session.js"
      via: "registration"
      pattern: "register-session.js"
    - from: "sessions.cjs liveness"
      to: "slot-dirs.cjs isAlive + ps -o lstart="
      via: "pid alive and start time equal"
      pattern: "lstart"
---

# TRD 94-02: Session registry and liveness

<objective>
Record which Claude Code process owns each session and answer, for any session id found on a resource, whether that
session is yours, another live session's, ended, or unknown. A small hook records the session at SessionStart and
stamps it at SessionEnd; the registry is also written lazily by 94-04's hook when a session started before the
plugin update.

Purpose: RES-10, and the foundation every isolation rule in 94 stands on (RES-17). 94-CONTEXT P-17 defines the states.
Output: `lib/resources/sessions.cjs`, `hooks/register-session.js`, tests, hooks.json, CLAUDE.md.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Registry location: `resourcePaths({home}).sessionsDir` (93-02) -> `<state>/sessions/<session_id>.json`, written
atomically (tmp + rename). Identity sources in a hook: `payload.session_id`, `process.env.CLAUDE_PID` (Claude Code's
pid in every hook and Bash child, 93-RESEARCH section 1), `payload.cwd` or `process.env.CLAUDE_PROJECT_DIR`.
Start time: `ps -o lstart= -p <pid>` (one call; 94-RESEARCH "Liveness facts"). `isAlive(pid)` from `slot-dirs.cjs`.
SessionEnd hooks share a 1.5 s budget: write one file, nothing else.

Fixtures: 94-01 `sessionRecord`, `writeSessionRecord`, `lstartText`, `SESSION_C`, `SESSION_D`; 93-01 `SESSION_A`,
`SESSION_B`, `makeResourceHome`, `fakeExec`.
</codebase_examples>

<anti_patterns>
- A missing record never means "ended": it means unknown (94-CONTEXT decision 2).
- Never trust a pid alone: a pid alive with a different start time is a different process (ended).
- The hook prints nothing on stdout (SessionStart plain stdout would be injected as context) and always exits 0.
</anti_patterns>

<error_recovery>
- If `ps -o lstart=` fails (Linux without procps), fall back to `/proc/<pid>/stat` field 22 (start ticks) as the
  start key, recorded with `start_source: 'proc'`; compare like with like.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-17, P-19)
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-RESEARCH.md (Liveness facts)
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, slot-dirs.cjs (93-02)
@plugins/aoforge/hooks/classify-session.js (a SessionStart hook's shape)
@plugins/aoforge/hooks/hooks.json
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: sessions.cjs records and liveness</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/sessions.cjs, plugins/aoforge/aoforge/bin/lib/resources/sessions.test.cjs</files>
  <action>
Cases 1-8 one at a time. All functions take `{paths, fs, exec, now, isAlive}`.
- `recordSession({sessionId, claudePid, projectDir})`: no record, or a different `claude_pid` -> new start time via
  one `exec('ps', ['-o', 'lstart=', '-p', String(pid)])`, `first_seen` (kept when the pid is unchanged), `ended_at:
  null` (a resume revives it); otherwise update `last_seen` only when older than 60 s. Returns the record.
- `markEnded({sessionId})` stamps `ended_at`. `recordWorktree({sessionId, path})` adds an absolute path once.
- `readSession(id)`, `listSessions()` (corrupt files skipped).
- `ownerKey(record)` = `<claude_pid>@<claude_started>`.
- `liveness(sessionId, {sessions, lstartOf})` -> `'unknown'` (no record) | `'ended'` (ended_at set, pid dead, or
  `lstartOf(pid) !== claude_started`) | `'superseded'` (alive and another record with the same owner key has a later
  `first_seen`) | `'live'`. `lstartOf` is memoised per call batch.
- `resolveOwnership(labelSession, mySession, ctx)` -> `'yours'` when equal, or when both records share an owner key
  and that owner is alive; else the label session's liveness mapped `live|superseded -> 'other-live'`, `ended ->
  'ended'`, `unknown -> 'unknown'`; a missing label -> `'unknown'`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/sessions.test.cjs` exits 0</verify>
  <done>Cases 1-8 pass after an observed RED.</done>
  <recovery>If superseded and yours disagree, re-read P-17: D is superseded by A's process, so a D-labeled resource is yours when asked from A and other-live when asked from B.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: register-session.js</name>
  <files>plugins/aoforge/hooks/register-session.js, plugins/aoforge/hooks/register-session.test.js</files>
  <action>
Cases 9-11 (RED, GREEN). `main()`: parse stdin; `hook_event_name` SessionStart -> `recordSession({sessionId:
payload.session_id, claudePid: Number(process.env.CLAUDE_PID), projectDir: payload.cwd || process.env.CLAUDE_PROJECT_DIR})`;
SessionEnd -> `markEnded`. No `CLAUDE_PID` -> record with `claude_pid: null` (liveness then `unknown`-like: treat as
`ended` only via SessionEnd). Escape `AOFORGE_SKIP_SESSION_REGISTRY=1`. Always exit 0, empty stdout; errors to stderr.
Tests spawn the hook with `HOME` at a fake home and `CLAUDE_PID` set.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/register-session.test.js` exits 0</verify>
  <done>Cases 9-11 pass after an observed RED.</done>
  <recovery>If the spawned hook's `ps` is the real one, pass the 93-01 shim PATH in the child env.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Register and document</name>
  <files>plugins/aoforge/hooks/hooks.json, CLAUDE.md, plugins/aoforge/hooks/register-session.test.js</files>
  <action>
Case 12 (RED, GREEN). hooks.json: append `{hooks: [register-session.js]}` to `SessionStart` (last) and add
`SessionEnd: [{hooks: [{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/register-session.js', timeout: 2}]}]`.
CLAUDE.md `**Session:**` bullet: `- register-session.js — SessionStart/SessionEnd; records the session's Claude Code
process for ownership (objective 94). Escape AOFORGE_SKIP_SESSION_REGISTRY=1.` Run hook-inventory and context-budget tests.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/register-session.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` exits 0</verify>
  <done>Case 12 passes; guards green.</done>
  <recovery>If context-budget fails, shorten the bullet.</recovery>
</task>

</tasks>

## Test list

1. `recordSession` for A creates a record with A's pid, the shim's lstart and `first_seen`; a second call within 60 s writes nothing; after 61 s updates `last_seen` only.
2. A new pid for the same session id (a resume in a new process) records the new pid and start time and clears `ended_at`.
3. `liveness`: A live; C (dead pid) ended; a record whose pid is alive but whose recorded start time differs -> ended; no record -> unknown.
4. `markEnded` makes a live-pid session ended; `recordSession` after it revives it.
5. Superseded: D and A share pid and start time, D first seen earlier -> D `superseded`, A `live`.
6. `resolveOwnership` from A: A's label yours; D's label yours (same live owner); B's other-live; C's ended; an unregistered id unknown; no label unknown.
7. Isolation: from B, A's and D's labels are other-live, never yours.
8. `recordWorktree` adds a path once; `listSessions` skips a corrupt file.
9. Hook SessionStart writes the record with `CLAUDE_PID` and `payload.cwd`; stdout empty; exit 0.
10. Hook SessionEnd stamps `ended_at` within the budget (no exec call).
11. Hook with `AOFORGE_SKIP_SESSION_REGISTRY=1` or a malformed payload writes nothing and exits 0.
12. hooks.json registers register-session.js on SessionStart (appended) and SessionEnd with timeout 2; existing entries unchanged.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/sessions.test.cjs plugins/aoforge/hooks/register-session.test.js</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `git diff plugins/aoforge/hooks/hooks.json` shows only additions.
- `rg -n "process\\.stdout" plugins/aoforge/hooks/register-session.js` is empty.
</verification>

<success_criteria>
- RES-10: every session's owner and liveness are known without guessing from labels or connections.
- RES-17: ownership answers never confuse a live other session with yours.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-02-SUMMARY.md` via
`aof-tools summary post`. Executors: scoped tests through the limiter; no real `ps` against other users; no subagents.
</output>
