---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "09"
type: tdd
wave: 6
depends_on: ["83-08"]
files_modified:
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/hooks/planning-writes.audit.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-04, WLC-06]
must_haves:
  truths:
    - "At Stop the hook runs `aoforge-ledger flush` and `heartbeat`, at most once every 15 minutes per session, through an out-of-tree stamp file"
    - "At SessionStart the hook injects at most 8 lines: your claims, your stale claims and waits on you, or one explicit 'no claims' line"
    - "When the ledger is configured but unreachable, missing or slow, SessionStart injects one line 'work ledger unavailable: <reason>'; on a machine that never configured it, SessionStart is silent"
    - "Neither event ever blocks or fails: exit 0, no decision key, bounded waits (Stop 20 s flush + 10 s heartbeat, SessionStart 4 s)"
    - "Both events write the session pointer for CLAUDE_CODE_MESSAGING_SOCKET so `aof-tools ledger` in Bash knows the session"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-hook.js
      provides: "Stop (flush + heartbeat, throttled) and SessionStart (≤ 8-line injection) branches"
      exports: [main, parseMerge, parseTagPush, globToRegExp, shouldRunStop]
    - path: plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
      provides: "spawned Stop and SessionStart tests"
  key_links:
    - from: "hooks/hooks.json Stop and SessionStart"
      to: "hooks/work-ledger-hook.js"
      via: "Stop: after gh-flush.js; SessionStart: its own entry"
      pattern: "work-ledger-hook.js"
    - from: "SessionStart branch"
      to: "work-ledger-client.readSnapshot + work-ledger-render.renderSnapshotLines(max 8)"
      via: "timeoutMs 4000"
      pattern: "renderSnapshotLines"
    - from: "Stop branch"
      to: "<stateDir>/stop-<session>.json"
      via: "15-minute throttle stamp, written before the calls"
      pattern: "stop-"
---

# TRD 83-09: Stop flush and heartbeat, and the SessionStart ledger summary

<objective>
Extend `hooks/work-ledger-hook.js` with two events: Stop drains core's spool and renews this session's leases,
throttled to once per 15 minutes; SessionStart tells the new session, in at most 8 lines, what it owns, what is stale
and what waits on it. Both degrade honestly and never block.

Purpose: WLC-04 (Stop flush/heartbeat) and WLC-06 (SessionStart injection). Core slice 4 (orchestration plan §12.6:
spool, hooks, heartbeat injection, doctor) groups these with the merge/tag hooks of 83-08.
Output: the two branches, a lifecycle test file, Stop and SessionStart registrations, harness RUNS entries.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 8)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-08-SUMMARY.md (hook structure, emit)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (readSnapshot, renderSnapshotLines, stateDir)
@plugins/aoforge/hooks/work-ledger-hook.js
@plugins/aoforge/hooks/gh-flush.js (Stop reports through `systemMessage`; never a decision key)
@plugins/aoforge/hooks/classify-session.js (SessionStart output shape: hookSpecificOutput.additionalContext)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS for '@Stop' and '@SessionStart' entries)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS)
Core plan §3.5 (leases, heartbeat), §7 (session start mapping: `list --mine --stale` + `list --waiting-on <me>`).

Cross-repo dependency: `heartbeat` is core WL-05, `flush` WL-10, waits WL-09. Until they exist a real binary answers
usage errors; Stop then reports one line and the stamp still throttles the next attempt.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-09): <desc>" --files <paths>`.
- Tests: spawn the hook with `stopPayload()` / `sessionStartPayload({source})` and `fake.env()`; HOME/TMPDIR under
  `$SP/83-09/`; throttle tested by writing an old stamp, not by sleeping; never the real `~/.claude`, GitHub or binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs).
</context>

<embedded_context>

<codebase_examples>
Stop output (gh-flush.js `emit`): `{ systemMessage: text }` for Stop; PostToolUse uses
`{ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }`. SessionStart (classify-session.js):
`{ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }`. auto-continue.js owns Stop's only
block; this hook never emits `decision`.
</codebase_examples>

<anti_patterns>
- Running flush/heartbeat on every Stop (rate limits with six sessions; core plan risk 2).
- Writing the stamp after the calls (two quick Stops would both run): write it first.
- Injecting more than 8 lines, or an empty string as if nothing were in flight.
- A SessionStart network call with no bound, or one on a machine that never configured the ledger.
</anti_patterns>

<error_recovery>
- Stamp unreadable → treat as expired, overwrite atomically.
- A slow binary at SessionStart: the 4 s bound returns `unavailable: timed out after 4 s`; do not raise the bound to
  make a test pass.
</error_recovery>

</embedded_context>

<gotchas>
- Throttle: `shouldRunStop({stampFile, now, minutes: 15})` pure; stamp `<stateDir>/stop-<sanitized session name>.json`
  `{at}`. Gate order: escape hatches → payload → binary found (else silent, no stamp) → throttle → write stamp → `flush`
  (20 s) → `heartbeat` (10 s, `--session <name>`).
- Stop output: silent on success; `systemMessage` lines only for problems: `work ledger: N updates still spooled
  (offline)` (flush exit 4 or pending > 0), `work ledger: heartbeat refused: <reason>` (exit 3), `work ledger: flush
  failed: <reason>` (1/timeout).
- SessionStart: run for every `source` (startup, resume, clear, compact). Not configured → silent. Configured →
  `readSnapshot({timeoutMs: 4000, flags: {sessionId: payload.session_id}})` → `renderSnapshotLines(snapshot, {max: 8})`
  (header `Work ledger (session a5):`, item lines, overflow `… +N more: aof-tools ledger list --mine`) → one
  additionalContext. Unavailable → `work ledger unavailable: <reason>`.
- The Stop heartbeat renews task leases (2 h). It is not the lane heartbeat: a lane claim (30 min) stays live through
  the background `aof-tools ledger heartbeat --every 5m --keys 'lane:*'` the claiming session starts (83-11;
  orchestration plan §12.3). This hook never starts or stops that process.
- Timeouts: `Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS)` when set (tests set ~300), else flush 20 s, heartbeat 10 s,
  SessionStart 4 s. The env value wins over the hook's default so tests stay fast.
- Both events call `writeSessionPointer` when `CLAUDE_CODE_MESSAGING_SOCKET` is set (cheap, no binary needed beyond
  the "binary found" gate).
- Registrations: add the command to the Stop hooks list after gh-flush.js; add a new SessionStart block
  `{hooks: [{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-hook.js', timeout: 10}]}`. RUNS:
  `work-ledger-hook.js@Stop` and `work-ledger-hook.js@SessionStart`, expect `silent` (no binary in the harness world).
</gotchas>

## Test list

`work-ledger-hook.lifecycle.test.js`, outermost first (spawned hook, then `main()`, then `shouldRunStop`).

Stop:
1. First Stop (fake: flush ok, heartbeat ok) → calls `flush --json` then `heartbeat --json --session a5`; stamp
   exists; stdout empty; exit 0; no `decision` key anywhere.
2. Second Stop with a stamp 5 min old → no fake calls.
3. Stamp 16 min old → calls again and refreshes the stamp.
4. flush answered `offline({spooled: true})` → `systemMessage` `work ledger: … still spooled (offline)`; heartbeat
   still attempted.
5. heartbeat answered `refusal('not-owner', {owner: session('b7')})` → `systemMessage` names the reason and owner;
   nothing else sent.
6. `slow(…, 30000)` on flush → exit 0 within the bound (20 s + margin; use `AOFORGE_WORK_LEDGER_TIMEOUT_MS` to keep
   the test short), `flush failed: timed out …`.
7. No binary → silent, no stamp, no state dir.
8. Two different sessions → separate stamps; one's throttle does not suppress the other.

SessionStart:
9. `sessionStartPayload({source: 'startup'})` with mine 2 (one stale) and waiting 1 → one additionalContext,
   ≤ 8 lines, header names `a5`, stale marked, the wait listed.
10. 12 items → exactly 8 lines, the last `… +N more: aof-tools ledger list --mine`.
11. Available and empty → one line `Work ledger (session a5): no claims; nothing waiting on you`.
12. list answered `offline()` → `work ledger unavailable: offline`; `slow()` beyond 4 s → `unavailable: timed out
    after 4 s` and exit 0 within ~5 s.
13. Not configured (`envWithoutBinary()`, no state dir) → stdout empty; configured but missing (state dir exists) →
    `work ledger unavailable: aoforge-ledger not found …`.
14. `source: 'compact'` and `'resume'` → injects as for startup.
15. `CLAUDE_CODE_MESSAGING_SOCKET` set → after SessionStart (and after Stop) `readSessionPointer` resolves to the
    payload's session id.

Units and registration:
16. `shouldRunStop`: missing stamp → true; 14:59 old → false; 15:00 → true; corrupt → true.
17. hooks.json: Stop list and a SessionStart block name the script; coexistence and audit suites pass with the two new
    RUNS entries; 83-08's merge/tag tests still pass.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Stop branch with the 15-minute throttle (rows 1-8, 16)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js</files>
  <action>
Rows one at a time. Add the Stop branch to `main()` following the gate order in the gotchas; `shouldRunStop` exported
and pure; stamp written with tmp + rename; the two runs through `client.run` with their timeouts; `systemMessage`
only for problems.
  </action>
  <verify>mkdir -p $SP/83-09/tmp $SP/83-09/home && TMPDIR=$SP/83-09/tmp HOME=$SP/83-09/home node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then exit 0</verify>
  <done>Stop rows pass; 83-08 rows still pass; commits test/feat (83-09).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: SessionStart injection and both registrations (rows 9-15, 17)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js, plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, CLAUDE.md</files>
  <action>
Rows one at a time. Add the SessionStart branch (configured check, `readSnapshot` with 4 s, `renderSnapshotLines`
max 8, one additionalContext or silence). Write the session pointer in both branches. Then the hooks.json Stop entry,
the SessionStart block, the two RUNS entries per harness, and the CLAUDE.md `### Hooks` bullet for
`work-ledger-hook.js` updated to "PostToolUse(Bash) + Stop + SessionStart; … Stop runs flush and heartbeat at most
every 15 minutes; SessionStart injects at most 8 lines" (still one line).
  </action>
  <verify>mkdir -p $SP/83-09/tmp $SP/83-09/home && TMPDIR=$SP/83-09/tmp HOME=$SP/83-09/home node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs → RED per row before code, then exit 0</verify>
  <done>All 17 rows pass; harness suites green; commits test/feat (83-09).</done>
  <recovery>If the coexistence harness measures SessionStart latency and fails with the 4 s bound, confirm the world has no binary (the branch must return before any spawn when not configured).</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- 17 rows pass; 83-08's tests pass; hooks.json registers the script on PostToolUse(Bash), Stop and SessionStart.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 3 (Stop half): flush and lease renewal at most once per 15 minutes, never blocking.
- Success criterion 5 (SessionStart half): ≤ 8 lines, degraded with a reason, silent when never configured.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-09-SUMMARY.md`
</output>
