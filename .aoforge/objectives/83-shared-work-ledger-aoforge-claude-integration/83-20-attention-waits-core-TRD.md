---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "20"
type: tdd
wave: 7
depends_on: ["83-19", "83-07"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-attention-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs
autonomous: true
requirements: [WLC-12]
must_haves:
  truths:
    - "A hook payload where the session stops for its person (an AskUserQuestion, a permission dialog, an MCP elicitation, a turn that ends on a question or an approval request) becomes an open record; a later sign that the person answered resolves it; SessionEnd withdraws it"
    - "Nothing reaches the ledger before the grace delay (default 300 s, Mark 2026-12-28): a prompt answered inside it costs zero ledger calls"
    - "A permission dialog and an AskUserQuestion have keys every hook can compute from the payload alone (a hash of the tool and its input, of the questions), so 83-28's answer-wait finds the record the attention hook opened for the same dialog"
    - "Past the grace delay the worker runs core's `wait --on <the session's person>` as that session, then links https artifacts and notes local ones; when the person answers it resolves the wait with a reason (and the chosen option)"
    - "Isolation: a worker only reads and writes its own session's journal and waits; a wait is only on the session's own person; with no known person nothing is written"
    - "One worker per session (a lock); a dead worker's lock is taken over; hooks never wait on it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
      provides: "classify, the ops journal, fold, plan, recordWait, artifacts, extractQuestion, permissionTitle, runWorker, startWorker, readState, openExplicit"
      exports: [classify, appendOps, readState, fold, plan, recordWait, findArtifacts, extractQuestion, permissionTitle, dialogKey, runWorker, startWorker, graceMs, KIND_PREFIX]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs
      provides: "the worker against the 83-01 fake ledger with a fake clock"
  key_links:
    - from: "work-ledger-attention.runWorker"
      to: "client.run('wait', ['--on', humanHandle(), '--title', …])"
      via: "after grace; identity flags {sessionId} so the name file names it (83-19)"
      pattern: "'wait'"
    - from: "work-ledger-attention.runWorker resolve"
      to: "client.run('update', [lg, '--state', 'resolved'|'withdrawn', '--reason', R])"
      via: "only records of this session's journal"
      pattern: "'--state'"
---

# TRD 83-20: Waits on you, the core: classify, journal, worker

<objective>
Build what turns "this session stopped for its person" into a ledger wait without ever blocking a hook: a pure
classifier of hook payloads, an append-only per-session ops journal, a state fold and plan, and one detached worker per
session that writes `wait`, links artifacts and resolves, after a grace delay. 83-22 wires the hooks to it; 83-21 adds
explicit waits through the same `recordWait`.

Purpose: WLC-12 (83-CONTEXT "Revision 3", R3-3 to R3-5, with "Revision 4" R4-7: grace 300 s; aoforge-claude#175).
Output: attention fixtures, `work-ledger-attention.cjs`, pure and worker tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-attention-fixtures.cjs   ← CREATE
├── work-ledger-attention-fixtures.test.cjs           ← CREATE
├── work-ledger-attention.cjs                         ← CREATE
├── work-ledger-attention.test.cjs                    ← CREATE (pure rows)
└── work-ledger-attention-worker.test.cjs             ← CREATE (worker rows)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3": research list, R3-2 to R3-5, defaults)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file, humanHandle, gitFacts, the payload fixtures)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md (wait JSON: item is the full ItemView)
@plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs (run, stateDir, isConfigured, readSnapshot)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-wait-fixtures.cjs (okWait, waitView, waitSession)
@plugins/aoforge/hooks/awareness-cache-populate.js (lines 150-165: the detached, stdio ignore, unref spawn)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-20): <desc>" --files <paths>`.
- Tests: the 83-01 fake on AOFORGE_LEDGER_BIN; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-20/`; a fake clock and
  sleep (never a real 60 s wait); never the real `~/.claude`, GitHub, the real ledger or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- Hand-built fixtures only. Scoped `node --test <files>`; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
Detached child (awareness-cache-populate.js): `const child = spawn(process.execPath, [script, ...args], {detached: true,
stdio: 'ignore', env}); child.unref();`. startWorker does the same with `[__filename, '--worker', sessionId]`, behind
a `_setSpawn` seam for tests, and only after checking the lock.

The client never throws and returns `{code, json, message, identity}` (83-02). Core's exit 3 is a refusal with
`json.reason`; exit 4 offline; exit 1 with `message` (timed out, not found, not signed in).
</codebase_examples>

<anti_patterns>
- A hook or the worker deciding whether a wait may resolve: it only asks core; not-owner and approval-missing are
  core's answers (the attention worker never writes a scoped wait).
- Writing on another person's behalf: `--on` is always humanHandle() (83-19), never a constant `mark`.
- Holding the lock while sleeping is fine; holding it in a hook is not (hooks only append and start the worker).
- Rewriting the journal from a hook: hooks append one line (O_APPEND); only the lock holder writes state.json.
- Opening or executing an artifact here: this module only records links and paths.
- LLM-generated sample payloads or messages.
</anti_patterns>

<error_recovery>
- A journal line that does not parse is skipped and counted in state (`bad_lines`); never fatal.
- state.json unreadable: start from an empty state, re-fold the whole journal (ops are idempotent by key).
- The fake cannot express a two-call sequence: use installFakeLedger's per-verb answer queue (83-01); read it first.
</error_recovery>

</embedded_context>

<gotchas>
- Paths: `<stateDir>/attention/<id>.ops.jsonl` (append-only, one JSON object per line, ≤ 2 KB each) and
  `<id>.state.json` (tmp + rename) and `<id>.lock/` (mkdir; `owner.json` {pid, at}); dir mode 0700. `<id>` is the
  session id with `[^A-Za-z0-9._-]` replaced by `_`.
- Ops: `{op: "open", kind, key, title, options?, links?, files?, cwd, at}`, `{op: "resolve", match: "auto"|"permission"|
  key, reason, answer?, at}`, `{op: "withdraw", match: "auto", reason, at}`, `{op: "explicit", lg, title, at}` and
  `{op: "explicit-done", lg, at}` (83-21 writes these two). Kinds: ask, permission, question, elicitation, explicit;
  "auto" = every kind but explicit.
- dialogKey(payload): `ask:<h>` for AskUserQuestion where h = the first 12 hex characters of sha256 of the canonical
  JSON (keys sorted) of `tool_input.questions`; `permission:<h>` for any other tool where h = sha256 of `tool_name`, a
  newline and the canonical JSON of `tool_input`. Pure; the same payload gives the same key in every hook (PreToolUse,
  PermissionRequest and PostToolUse carry the same `tool_input`). The ask op also keeps `tool_use_id` when present.
- classify(payload): PreToolUse AskUserQuestion → open ask, key dialogKey, title `asks: <first question>`
  (`(+N more)` when several), options = the labels when there is one question, not multiSelect, 2-10 distinct
  non-blank labels, and `questions` (the array as given, ≤ 4 KB, for 83-28's updatedInput). PostToolUse
  AskUserQuestion → resolve that key, reason `answered in the session`, answer = the map's value for that question
  when it is one of the options (map from `tool_response.answers`, else `tool_input.answers`). PostToolUseFailure
  AskUserQuestion → resolve key, `dismissed in the session`. PermissionRequest for AskUserQuestion → [] (PreToolUse
  opened it). PermissionRequest for another tool → open permission, key dialogKey, title from permissionTitle.
  Notification permission_prompt → open permission with key `permission:notified` and title `permission: <message>`
  (83-22 drops it when a permission record is already open); elicitation_dialog →
  open elicitation, `mcp: <message>`; idle_prompt, auth_success → nothing. Stop (not stop_hook_active) → resolve
  `permission` (the turn ended) plus, when extractQuestion finds one, open question, key `question`. UserPromptSubmit
  and Interrupt → resolve auto (`answered in the session` / `dismissed in the session`). PermissionDenied → resolve
  permission, dismissed. PostToolUse of any other tool → resolve permission, answered. SessionEnd → withdraw auto,
  `the session ended`. Anything else → [].
- extractQuestion(text): drop fenced code blocks; the final paragraph (last run of non-blank lines); its last sentence
  ending in `?`, else the paragraph's last sentence when it matches `/\b(approve|approval|sign[- ]off|your call|which
  (one|option)|should i|do you want|vote)\b/i`; skip offers that start `Want me to`, `Would you like me to`, `Shall I
  also`, `Should I also`, `Happy to`. Title `question: <sentence>`. findArtifacts(text) scans the whole message.
- permissionTitle: Bash → first three whitespace tokens, each a token ≥ 24 chars of `[A-Za-z0-9_+/=.-]` or containing
  `token|secret|passw|key=` (any case) becomes `<redacted>`, each cut to 32, then `…`; Edit/Write/MultiEdit/NotebookEdit
  → basename of the path; WebFetch → the URL's host; else the tool name. `permission: <Tool> <summary>`.
- Titles: whitespace collapsed, control characters removed, ≤ 140 chars (cut with `…`). KIND_PREFIX maps kind →
  prefix (`asks:`, `permission:`, `question:`, `mcp:`, and for 83-21's explicit kinds `vote:`, `review:`), which
  83-23 and 83-26 read to know the kind of a wait on any machine.
- findArtifacts: https URLs (`URL` parses, has a host; trailing `.,;:!?)` stripped; deduped; ≤ 5); absolute paths with
  extension html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt that exist as regular files (≤ 5). Note text:
  `artifacts on <host>: <p1>, <p2>` (≤ 400 chars).
- Worker loop: lock → fold new journal bytes into state (offset kept in state) → plan(now, grace) → execute → persist →
  if nothing unwritten-open and nothing pending, release the lock and exit; else sleep until the next deadline,
  checking the journal size every 2 s (a resolve must be seen within seconds). Lock stale when its pid is gone or older
  than 15 min.
- recordWait({on, title, options, links, files, cwd, sessionId}): `list --mine --json` once per run (8 s bound) → the
  session's non-wait items; exactly one → `--for <it>`; else `--repo` from gitFacts(cwd).repo, else
  AOFORGE_LEDGER_REPO, else `AOCyberAI/aoforge-ledger`. Then `wait --on <on> --title <title> [--for|--repo]
  [--option o]...` (15 s); exit 0 → lg = `json.item.id`; then one `update <lg> [--link u]... [--note <files note>]`.
- Retries: exit 1 timed out or exit 4 offline → retry next loop, at most 3 attempts per record, then `failed` with the
  reason; exit 3 → `failed` at once with core's reason (no retry). A not-owner answer to a resolve drops the record
  with the owner named.
- graceMs({env, cwd}): AOFORGE_WAIT_GRACE_S (integer ≥ 0) → `.aoforge/config.json` `work_ledger.wait_grace_seconds` →
  300 s (83-CONTEXT R4-7; Revision 3 said 60 s).
- The worker sleeps up to the grace, so one worker per waiting session lives at least 5 minutes: keep it lean (node
  builtins, no client require until it writes; the 2 s journal check is one fstat).
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-attention-fixtures.test.cjs`):
- A1. `opLine(op)`, `journalWith(sessionId, ops)`, `stateWith(records)`, `fakeClock(start)` (now, advance) and
  `fakeSleep(clock)` (advances instead of waiting); `listMine(items)` composing 83-01's okList; `okWaitFor(id, o)`
  composing 83-07's okWait with that id; all deterministic.

Pure (Task 2, `work-ledger-attention.test.cjs`), outermost behavior first:
1. AskUserQuestion with one question (options a, b) → open ask `asks: Which copy?`, options [a, b], questions kept;
   two questions → `(+1 more)`, no options; multiSelect → no options; 11 labels → no options.
2. AskUserQuestion answered `b` → resolve `ask:<h>` answer b; answered `Other: x` → no answer.
2a. dialogKey: the PreToolUse, PermissionRequest and PostToolUse payloads of one AskUserQuestion give one `ask:<h>`;
   one Bash command gives one `permission:<h>` from PermissionRequest and PostToolUse; reordered input keys give the
   same key; a different command a different key; PermissionRequest(AskUserQuestion) classifies to [].
3. permissionTitle: `gh pr merge 1542 --squash` → `permission: Bash gh pr merge…`; a 36-char `ghp_…` token →
   `<redacted>`; Edit `/a/b/c.ts` → `permission: Edit c.ts`; WebFetch → host.
4. Notification permission_prompt → open permission; idle_prompt → []; elicitation_dialog → `mcp: …`.
5. Stop ending "Which of the two layouts should ship?" → open question (key `question`); "Want me to also add tests?" → only the
   permission resolve; "Waiting for your approval of the copy." → open question; stop_hook_active → []; a `?` inside a
   code fence is ignored.
6. UserPromptSubmit and Interrupt → resolve auto; PermissionDenied → resolve permission dismissed; PostToolUse(Read) →
   resolve permission; SessionEnd → withdraw auto.
7. fold/plan: open then resolve inside grace → nothing to write, the record dropped; open past grace → one wait action;
   written then resolved → one resolve action with reason and answer; a newer unwritten question replaces the older;
   resolve auto leaves explicit records; nextWakeAt = earliest open + grace.
8. findArtifacts: three URLs with trailing punctuation, one duplicate; a png that exists, a `.command` file and a
   missing path → one file; caps at 5.

Worker (Task 3, `work-ledger-attention-worker.test.cjs`, fake ledger, fake clock, grace 300, session A1, person mark):
9. Open ask at t0, run at t0+299 → no call; at t0+301 → exactly `wait --on mark --title asks: Which copy? --repo AOCyberAI/aoforge-claude
   --option a --option b --json` with A1's id and name file name in the child env; state lg LG-31.
10. `list --mine` holds only LG-12 → `--for LG-12`, no `--repo`; two items → `--repo` from git; a non-repo cwd →
    AOFORGE_LEDGER_REPO.
11. A question with an https URL and an existing png → `wait`, then `update LG-31 --link <url> --note artifacts on
    <host>: <path>`; the update offline → the wait kept, the record carries `aof-tools ledger update LG-31 --link <url>`.
12. Resolve after written → `update LG-31 --state resolved --reason answered in the session --answer b --json`;
    SessionEnd → `--state withdrawn --reason the session ended`.
13. Answered inside the grace → the fake's call log is empty.
14. (I) Wrong person: humanHandle null → no call, record `no-person`; AOFORGE_HUMAN=justin → `--on justin`.
15. (I) Wrong session: B7's worker reads only B7's journal and never names A1's LG ids; a not-owner refusal on resolve
    drops the record naming the owner, one call, no retry.
16. Lock: a second runWorker while a live lock is held returns at once with no call; a dead pid's lock is taken over;
    startWorker spawns nothing under a live lock (spawn seam) and one detached child otherwise.
17. Offline on `wait` → retried on the next loop, 3 attempts, then `failed: offline`; exit 3 → `failed` at once.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Attention fixtures (A1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-attention-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention-fixtures.test.cjs</files>
  <action>
Fixtures before behavior (habit 4): the builders in A1, RED then GREEN, composing 83-01, 83-07 and 83-19 builders.
Hand-write every value. Read installFakeLedger's answer-queue API before writing okWaitFor.
  </action>
  <verify>mkdir -p $SP/83-20/tmp $SP/83-20/home && TMPDIR=$SP/83-20/tmp HOME=$SP/83-20/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-attention-fixtures.test.cjs → RED before the builders, then exit 0</verify>
  <done>A1 passes; commits `test(83-20)`, `feat(83-20)`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: classify, journal, fold, plan, artifacts (rows 1-8)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs</files>
  <action>
One row at a time. Pure functions first (classify, extractQuestion, permissionTitle, findArtifacts, fold, plan), then
appendOps/readState on a temp state dir. Node builtins only (hooks load this module); appendOps never throws (returns
`{ok, error}`); classify of a malformed payload returns []. Header comment: what each hook event becomes (the table in
the gotchas) and that nothing here talks to the network.
  </action>
  <verify>mkdir -p $SP/83-20/tmp $SP/83-20/home && TMPDIR=$SP/83-20/tmp HOME=$SP/83-20/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-8 pass; `rg -n 'client\.run' plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs` shows calls only inside recordWait and runWorker; commits test/feat (83-20).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: recordWait, the worker and its lock (rows 9-17)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs</files>
  <action>
Worker rows one at a time against the fake ledger, runWorker in process with fakeClock/fakeSleep, startWorker through a
spawn seam. `node work-ledger-attention.cjs --worker <id>` is the detached entry (require.main), exit 0 always.
recordWait is exported for 83-21's explicit waits (same argv, same artifact handling).

# CRITICAL: `--on` is humanHandle() for this session (83-19); no person → write nothing.
# GOTCHA: the worker's identity is `flags: {sessionId}` from the journal's session, so the name file names it.
  </action>
  <verify>mkdir -p $SP/83-20/tmp $SP/83-20/home && TMPDIR=$SP/83-20/tmp HOME=$SP/83-20/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 9-17 pass (graceMs with no env and no config is 300000); no test waits on a real clock (each file under 20 s); commits test/feat (83-20).</done>
  <recovery>If the fake cannot answer `list --mine` then `wait` then `update` in one run, extend nothing in 83-01: queue per-verb answers through its existing API, or stub client.run with `_setRunner` for that row and say so in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- A1 and rows 1-17 pass.
- `rg -n -e "'mark'" plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs` prints nothing (no hard-coded person).
- `rg -n -e "'--scope'" plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs` prints nothing (never an approval wait).
- Full suite green.
</verification>

<success_criteria>
- A session that stops for its person for more than five minutes has an open wait on that person in the ledger, named
  for what it needs, with its artifacts; answering in the session closes it; an answer inside five minutes leaves no
  trace.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md`
(the ops and state shapes and KIND_PREFIX, for 83-21 to 83-23)
</output>
