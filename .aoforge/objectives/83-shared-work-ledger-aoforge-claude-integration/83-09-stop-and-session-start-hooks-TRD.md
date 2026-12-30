---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "09"
type: tdd
wave: 5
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
    - "At Stop the hook runs `aoforge-ledger heartbeat` for this session, at most once every 15 minutes per session, through an out-of-tree stamp file"
    - "A claim the heartbeat could not renew or found in another session's hands is reported in one systemMessage naming the key and the new owner; a clean heartbeat is silent"
    - "At SessionStart the hook injects at most 8 lines: this session's items and claims (stale marked), or one explicit 'no claims' line"
    - "When the ledger is configured but unreachable, missing, slow or not signed in, SessionStart injects one line 'work ledger unavailable: <reason>'; on a machine that never configured it, both events are silent"
    - "Neither event ever blocks or fails: exit 0, no decision key, bounded waits (Stop 10 s heartbeat, SessionStart 4 s)"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-hook.js
      provides: "Stop (heartbeat, throttled) and SessionStart (≤ 8-line injection) branches"
      exports: [main, parseMerge, shouldRunStop]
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
      via: "15-minute throttle stamp, written before the call"
      pattern: "stop-"
---

# TRD 83-09: Stop heartbeat, and the SessionStart ledger summary

<objective>
Extend `hooks/work-ledger-hook.js` with two events: Stop renews this session's leases, throttled to once per 15
minutes, and says when a claim was lost; SessionStart tells the new session, in at most 8 lines, what it holds and what
is stale. Both degrade honestly and never block.

Purpose: WLC-04 (Stop heartbeat) and WLC-06 (SessionStart injection). There is no spool and no `flush` (R9: on exit 4
the next Stop is the retry). `heartbeat` exists in 1.1: `{ok, renewed, skipped, failed?, warnings?}`, exit 4 or 1 with
those fields beside `error` when a claim was not renewed. The Stop call is one run of the binary's own `heartbeat`,
which signs itself in with a fresh token each time (R2, R3, 01-14); the client adds no token and no loop.
SessionStart lists `list --mine`: a wait this session owns is one of its items (83-07 renders its fields).
Output: the two branches, a lifecycle test file, Stop and SessionStart registrations, harness RUNS entries.

Revision 2 (2026-12-22, R9): buildable now; only the not-signed-in rows change (6, 12).
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 8; "Revision 2026-12-22", then "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-08-SUMMARY.md (hook structure, emit)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (readSnapshot, renderSnapshotLines, stateDir)
@plugins/aoforge/hooks/work-ledger-hook.js
@plugins/aoforge/hooks/gh-flush.js (Stop reports through `systemMessage`; never a decision key)
@plugins/aoforge/hooks/classify-session.js (SessionStart output shape: hookSpecificOutput.additionalContext)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS for '@Stop' and '@SessionStart' entries)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS)
Core, READ ONLY: `workledger/contract/protocol.md` §4 "Heartbeat" (failed, skipped reason `lost`, exit 4 or 1);
`docs/ledger/USING.md` (a claim goes stale after 2 hours of silence; a lane after 30 minutes).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-09): <desc>" --files <paths>`.
- Tests: spawn the hook with `stopPayload()` / `sessionStartPayload({source})` and `fake.env()`; HOME/TMPDIR under
  `$SP/83-09/`; throttle tested by writing an old stamp, not by sleeping; never the real `~/.claude`, GitHub or binary
  (a real-binary run, if any, sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`).
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs).
</context>

<embedded_context>

<codebase_examples>
Stop output (gh-flush.js `emit`): `{ systemMessage: text }` for Stop; SessionStart (classify-session.js):
`{ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }`. auto-continue.js owns Stop's only
block; this hook never emits `decision`.
</codebase_examples>

<anti_patterns>
- Running the heartbeat on every Stop (rate limits with six sessions; core storage.md: no more often than every 5
  minutes).
- Writing the stamp after the call (two quick Stops would both run): write it first.
- Injecting more than 8 lines, or an empty string as if nothing were in flight.
- A SessionStart network call with no bound, or one on a machine that never configured the ledger.
- Starting or stopping the background lane heartbeat (83-11) from a hook.
</anti_patterns>

<error_recovery>
- Stamp unreadable → treat as expired, overwrite atomically.
- A slow binary at SessionStart: the 4 s bound returns `unavailable: timed out after 4 s`; do not raise the bound to
  make a test pass.
</error_recovery>

</embedded_context>

<gotchas>
- Throttle: `shouldRunStop({stampFile, now, minutes: 15})` pure; stamp `<stateDir>/stop-<sanitized session name>.json`
  `{at}`. Gate order: escape hatches → payload (`session_id` required) → configured and binary found (else silent, no
  stamp) → throttle → write stamp → `client.run('heartbeat', [], {flags: {sessionId: payload.session_id},
  needsIdentity: true, timeoutMs})`.
- Stop output: silent on exit 0 with empty `failed` and no `lost` skips. Otherwise one `systemMessage`, lines prefixed
  `work ledger:`: each `skipped` entry with reason `lost` → `<key> is no longer yours (now <owner.name or nobody>)`;
  each `failed` entry → `could not renew <key>: <error>`; exit 4 with no fields → `heartbeat could not reach GitHub
  (offline); the next Stop tries again`; exit 3 → the 83-02 refusal line; not signed in (83-02 `isSignInError`) →
  stderr sign-in hint only; other 1/timeout → `heartbeat failed: <reason>`.
- The Stop heartbeat renews every lease this session holds (tasks 2 h). It is not the lane heartbeat: a lane claim
  (30 min) stays live through the binary's own `heartbeat --every 5m --keys 'lane:*'` loop, which the claiming session
  starts in the background through `aof-tools ledger heartbeat --every 5m --keys 'lane:*'` and which stops when
  CLAUDE_PID ends (83-11, core 01-14). No hook starts or stops it.
- SessionStart: run for every `source` (startup, resume, clear, compact). Not configured → silent. Configured →
  `readSnapshot({timeoutMs: 4000, flags: {sessionId: payload.session_id}})` → `renderSnapshotLines(snapshot, {max:
  8})` → one additionalContext. Unavailable → `work ledger unavailable: <reason>`.
- Timeouts: `Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS)` when set (tests set ~300), else heartbeat 10 s, SessionStart
  4 s.
- Registrations: add the command to the Stop hooks list after gh-flush.js; add a new SessionStart block `{hooks:
  [{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-hook.js', timeout: 10}]}`. RUNS:
  `work-ledger-hook.js@Stop` and `work-ledger-hook.js@SessionStart`, expect `silent` (no binary in the harness world).
</gotchas>

## Test list

`work-ledger-hook.lifecycle.test.js`, outermost first (spawned hook, then `main()`, then `shouldRunStop`). A5/B7 = 83-01
session ids; heartbeat responses are built in the test from the protocol.md §4 shape with 83-01's `claimView()` and
`session()`.

Stop:
1. First Stop (heartbeat ok: `{ok, renewed: [claimView()], skipped: []}`) → one call `heartbeat --json` with
   AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5; stamp exists; stdout empty; exit 0; no `decision` key anywhere.
2. Second Stop with a stamp 5 min old → no fake calls.
3. Stamp 16 min old → calls again and refreshes the stamp.
4. Wrong-session isolation: heartbeat answered `skipped: [{key: 'LG-212', reason: 'lost', owner: session('b7')}]` →
   systemMessage `work ledger: LG-212 is no longer yours (now b7)`; nothing else sent; Stop for B7's payload uses B7's
   identity (the fake log), never A5's.
5. Exit 4 with `failed: [{key: 'LG-212', error: 'offline'}]` → `could not renew LG-212: offline`; exit 4 bare
   (`offline()`) → `heartbeat could not reach GitHub (offline) …`.
6. `slow(…, 30000)` → exit 0 within the bound (use `AOFORGE_WORK_LEDGER_TIMEOUT_MS`), `heartbeat failed: timed out …`;
   `failure('no ledger token: run \`aoforge-ledger login\`')` → stdout empty, one stderr line with the sign-in hint.
7. No binary → silent, no stamp, no state dir.
8. Two different sessions → separate stamps; one's throttle does not suppress the other.

SessionStart:
9. `sessionStartPayload({source: 'startup'})` with `list --mine` = 2 items (one stale) and 1 resource claim → one
   additionalContext, ≤ 8 lines, header `Work ledger (session a5):`, stale marked, the claim listed; the call carries
   `--mine` and a5's identity.
10. 12 items → exactly 8 lines, the last `… +N more: aof-tools ledger list --mine`.
11. Available and empty → one line `Work ledger (session a5): no claims`.
12. list answered `offline()` → `work ledger unavailable: offline`; `slow()` beyond 4 s → `unavailable: timed out
    after 4 s` and exit 0 within ~5 s; the sign-in failure → `work ledger unavailable: not signed in`.
13. Not configured (`envWithoutBinary()`, no state dir) → stdout empty; configured but missing (state dir exists) →
    `work ledger unavailable: aoforge-ledger not found …`.
14. `source: 'compact'` and `'resume'` → injects as for startup.

Units and registration:
15. `shouldRunStop`: missing stamp → true; 14:59 old → false; 15:00 → true; corrupt → true.
16. hooks.json: Stop list and a SessionStart block name the script; coexistence and audit suites pass with the two new
    RUNS entries; 83-08's merge tests still pass.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Stop branch with the 15-minute throttle (rows 1-8, 15)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js</files>
  <action>
Rows one at a time. Add the Stop branch to `main()` following the gate order in the gotchas; `shouldRunStop` exported
and pure; stamp written with tmp + rename; the heartbeat through `client.run` with its timeout; `systemMessage` only
for problems and lost claims.
  </action>
  <verify>mkdir -p $SP/83-09/tmp $SP/83-09/home && TMPDIR=$SP/83-09/tmp HOME=$SP/83-09/home node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then exit 0</verify>
  <done>Stop rows pass; 83-08 rows still pass; commits test/feat (83-09).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: SessionStart injection and both registrations (rows 9-14, 16)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js, plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, CLAUDE.md</files>
  <action>
Rows one at a time. Add the SessionStart branch (configured check, `readSnapshot` with 4 s, `renderSnapshotLines` max
8, one additionalContext or silence). Then the hooks.json Stop entry, the SessionStart block, the two RUNS entries per
harness, and the CLAUDE.md `### Hooks` bullet for `work-ledger-hook.js` updated to "PostToolUse(Bash) + Stop +
SessionStart; … Stop renews this session's leases at most every 15 minutes; SessionStart injects at most 8 lines"
(still one line).
  </action>
  <verify>mkdir -p $SP/83-09/tmp $SP/83-09/home && TMPDIR=$SP/83-09/tmp HOME=$SP/83-09/home node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs → RED per row before code, then exit 0</verify>
  <done>All 16 rows pass; harness suites green; commits test/feat (83-09).</done>
  <recovery>If the coexistence harness measures SessionStart latency and fails with the 4 s bound, confirm the world has no binary (the branch must return before any spawn when not configured).</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- 16 rows pass; 83-08's tests pass; hooks.json registers the script on PostToolUse(Bash), Stop and SessionStart.
- `rg -n "'flush'" plugins/aoforge/hooks/work-ledger-hook.js` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 3 (Stop half, revised): lease renewal at most once per 15 minutes, never blocking, and a lost
  claim is said out loud.
- Success criterion 5 (SessionStart half): ≤ 8 lines, degraded with a reason, silent when never configured.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-09-SUMMARY.md`
</output>
