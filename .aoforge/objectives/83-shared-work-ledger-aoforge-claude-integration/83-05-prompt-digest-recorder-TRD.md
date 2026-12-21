---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "05"
type: tdd
wave: 4
depends_on: ["83-02", "83-03", "83-04"]
files_modified:
  - .aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-PROMPT-SOURCES.md
  - plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs
  - plugins/aoforge/hooks/work-ledger-prompt.js
  - plugins/aoforge/hooks/work-ledger-prompt.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/hooks/planning-writes.audit.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-05]
must_haves:
  truths:
    - "83-PROMPT-SOURCES.md records, with citations, which non-human turns arrive as UserPromptSubmit (cross-session messages, background subagent reports, scheduled tasks, others) and whether each carries a reliable marker in `prompt`"
    - "For each human-typed prompt the UserPromptSubmit hook appends {session_id, at, digests} to ~/.claude/aoforge/state/work-ledger/prompts/<session>.jsonl; the prompt text is never written; entries older than 24 h are pruned"
    - "Prompts that are not human-typed (a marker match, or a payload with agent_id) are not recorded; when the research finds a source that cannot be told apart, nothing is recorded and every later lookup says harness-cannot-distinguish"
    - "findApproval matches a quote only against digests recorded in the SAME session within 24 h, at whole-sentence/clause granularity, after normalization; another session's prompt never verifies"
    - "The hook prints nothing, never blocks, writes nothing when no aoforge-ledger binary is present, and writes the session pointer for CLAUDE_CODE_MESSAGING_SOCKET"
  artifacts:
    - path: .aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-PROMPT-SOURCES.md
      provides: "research: UserPromptSubmit sources and markers, the HARNESS_CAN_DISTINGUISH verdict"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.cjs
      provides: "normalize, clause runs, record, prune, findApproval, classifyPromptSource"
      exports: [normalize, clauseRuns, recordPrompt, findApproval, pruneStore, classifyPromptSource, HARNESS_CAN_DISTINGUISH, MARKERS, WINDOW_MS]
    - path: plugins/aoforge/hooks/work-ledger-prompt.js
      provides: "UserPromptSubmit digest recorder"
      exports: [main]
  key_links:
    - from: "hooks/hooks.json UserPromptSubmit"
      to: "hooks/work-ledger-prompt.js"
      via: "new command entry, timeout 5"
      pattern: "work-ledger-prompt.js"
    - from: "work-ledger-prompt.js main()"
      to: "work-ledger-prompts.recordPrompt + work-ledger-client.writeSessionPointer"
      via: "require('../aoforge/bin/lib/…')"
      pattern: "recordPrompt"
    - from: "work-ledger-prompts.classifyPromptSource"
      to: "MARKERS from 83-PROMPT-SOURCES.md"
      via: "regex list with a citation comment per marker"
      pattern: "MARKERS"
---

# TRD 83-05: Prompt-digest recorder for session-direct approvals (with the prompt-source research)

<objective>
Find out which turns reach UserPromptSubmit without a human typing them, then record digests of human-typed prompts
out of tree, so that `ledger approve --channel session-direct` (83-07) can attach supporting evidence. Prompt text is
never stored. Under D-WL-2 (Mark, 2026-12-10), the evidence never makes an approval verified: only an approver's
own `/approve` comment does (Mark or Justin, the 12-10 approver list), through the core reducer. 83-12 reuses
`findApproval` to attach the same evidence to a lane claim's operator confirmation.

Purpose: WLC-05, slice 3 (waits and approvals; slice 2 before the orchestration plan renumbered the
slices). Core rule (plan §3.4): approvals are recorded at the channel that received them and never
inferred; a relayed approval becomes a wait. Claude Code's docs say UserPromptSubmit also fires for cross-session
messages, background subagent reports and scheduled tasks, so the research decides only how the evidence is
labeled (Decision 7, revised for D-WL-2).
Output: research note, `work-ledger-prompts.cjs` + tests, the hook + tests, its registration and harness entries.
</objective>

<file_tree>
.aoforge/objectives/83-…/83-PROMPT-SOURCES.md            ← CREATE (research)
plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.cjs   ← CREATE
plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs ← CREATE
plugins/aoforge/hooks/work-ledger-prompt.js               ← CREATE
plugins/aoforge/hooks/work-ledger-prompt.test.js          ← CREATE
plugins/aoforge/hooks/hooks.json                          ← MODIFY
plugins/aoforge/hooks/hook-coexistence.test.js            ← MODIFY (RUNS entry)
plugins/aoforge/hooks/planning-writes.audit.test.js       ← MODIFY (RUNS entry)
CLAUDE.md                                                 ← MODIFY (### Hooks bullet; hook-inventory.test)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 7, 10)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (stateDir, discoverBinary, writeSessionPointer)
@plugins/aoforge/hooks/gh-flush.js (never-blocking hook shape: readStdin, parsePayload, require.main guard)
@plugins/aoforge/hooks/route-intent.js (lines 1-60: an existing UserPromptSubmit hook and its require paths)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS ~line 493; 'route-results.js@UserPromptSubmit' entry)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS ~line 485; the 'gh-flush.js' entry)
@plugins/aoforge/hooks/verify-commits.js (line ~194: sanitizing an external id into a file name)
Core plan §3.4 (approval rules, session-direct evidence): /Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md

Cross-repo dependency: the recorder needs nothing from core; the approval it enables needs core WL-09 (83-07).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-05): <desc>" --files <paths>`.
- Tests: HOME/TMPDIR under `$SP/83-05/`, the 83-01 fake binary for "binary present", `envWithoutBinary()` for absent;
  never the real `~/.claude`. Hook tests spawn the script with a real payload on stdin first, then call `main()`.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs).
- Never edit Claude Code settings or install a probe hook in a live session; research reads docs and, read-only,
  local transcripts for envelope SHAPES only.
</context>

<research_context>
Found while planning (code.claude.com/docs/en/hooks, checked 2026-12-10), to start the research from:
- "UserPromptSubmit hooks don't fire only on prompts you type. Claude Code also runs them on: a session-scoped
  scheduled task firing, including a /loop iteration; a background subagent reporting back to the session that
  started it; a message another session sends to your main conversation; before v2.1.328, Code Mode output."
- The input has `prompt` plus common fields (`session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`,
  `hook_event_name`, optional `session_title`). No `source`/`origin` field; `prompt` text is the only distinguishing
  content. `agent_id`/`agent_type` appear when a hook fires inside a subagent.
- cross-session-messaging.md: "Claude Code tells B's Claude that the message came from another session, not from
  you"; the conversation shows `› Message from @<name>: …`; "a message from another session never counts as your
  consent". Claude Code exports `CLAUDE_CODE_MESSAGING_SOCKET` to hooks and Bash commands (per session).
- Claude Code exports no session-id variable to Bash commands (env-vars page).
</research_context>

<embedded_context>

<codebase_examples>
Never-blocking hook skeleton (gh-flush.js):

```js
function main() {
  if (process.env.AOFORGE_SKIP_GH_FLUSH_HOOK === '1') return;
  const payload = parsePayload(readStdin());
  if (!payload) return;
  ...
}
if (require.main === module) {
  try { main(); } catch { /* fail open: a hook must never block the developer */ }
  process.exitCode = 0;
}
```
Sanitizing an external id (verify-commits.js): `String(id || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_')`.
</codebase_examples>

<anti_patterns>
- Writing the prompt, a clause, or any substring of it to disk or stderr.
- Printing anything on stdout: UserPromptSubmit stdout becomes Claude's context.
- Recording when no binary is installed (aoforge-claude is public; users without the ledger get no state dir).
- Using `isConfigured` as the gate (a state dir would make itself permanent): gate on `discoverBinary().found`.
- Matching a quote against substrings of a digest (impossible) or against other sessions' files.
</anti_patterns>

<error_recovery>
- Unwritable state dir: the hook returns silently (stderr one line); the approval later says "no recorded prompt".
- A research source with conflicting evidence (docs vs transcript): treat it as indistinguishable (the safe side);
  the verdict is false and the SUMMARY explains why.
</error_recovery>

</embedded_context>

<gotchas>
- "Contains the quote" with no stored text is implemented at clause granularity: the normalized prompt is split into
  clauses at `.`/`!`/`?` followed by whitespace or end, `;`, newlines, `, ` and ` - `/`—`; each clause is trimmed of
  surrounding punctuation and quotes; every run of 1-4 consecutive clauses is joined with one space and digested. A
  quote is normalized and split the same way, re-joined, and must equal one run (or the whole prompt). A quote that
  is part of a clause does not match; the message says "quote whole sentence(s) of what was typed". Record this
  interpretation in the SUMMARY (it follows from Decision 7's "never the prompt text").
- Normalization: NFKC, curly quotes → straight, en/em dashes → `-`, lowercase, whitespace runs → one space, trim.
  Version strings stay intact (`v1.0.34.` splits only at the final `.`).
- Digests: whole prompt = sha256 hex of the normalized prompt (this is the evidence passed to core, verifiable from
  the transcript). Clause runs = HMAC-SHA256 with a per-machine key at `<stateDir>/prompts/.key` (32 random bytes,
  mode 0600, created on first use; tests inject `opts.key`), truncated to 32 hex, so short phrases are not
  dictionary-reversible from the state dir.
- Caps: clauses longer than 300 chars are skipped for runs; at most the first 40 and last 40 clauses; runs of length
  1-4 (≤ 320 digests per prompt).
- Record line: `{v: 1, session_id, at, sha256, runs: [...]}`; file `<stateDir>/prompts/<sanitized session_id>.jsonl`;
  prune on each write (drop lines older than WINDOW_MS = 24 h; delete other sessions' files whose mtime is older
  than 24 h).
- Registration: add `{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-prompt.js',
  timeout: 5}` to the existing UserPromptSubmit hooks list. Both harness tests require a RUNS entry for every
  registration (`expect: 'silent'`); if a harness run can see a real binary on PATH, set the run's env
  `AOFORGE_WORK_LEDGER=off` where the harness allows it, else rely on `AOFORGE_LEDGER_BIN` being absent and state
  landing only under the harness's fake HOME (`writesState` if it does).
- Escape hatch env: `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1` (shared by 83-08/83-09) and the 83-02 kill switch.
</gotchas>

## Test list

`work-ledger-prompts.test.cjs` (pure + store, injected `{env, home, now, key}`):
1. `normalize('  Yes — MERGE “1626”.\n')` → `yes - merge "1626".`; NFKC folds fullwidth digits.
2. `clauseRuns('Looks good. Yes, merge 1626 and tag v1.0.34.')` → runs include `yes merge 1626 and tag v1.0.34`,
   `yes`, `looks good`, `looks good yes`; no run splits `v1.0.34`.
3. `recordPrompt({sessionId: A5, prompt})` appends one line with `sha256` and `runs`; the file bytes contain neither
   the prompt nor any clause text (assert with `includes` on each clause).
4. `findApproval({sessionId: A5, quote: 'yes, merge 1626 and tag v1.0.34'})` → `{matched: true, sha, at}` equal to
   the recorded whole-prompt sha and time.
5. Case/whitespace/curly-quote/dash differences still match; a partial clause (`merge 1626`) → `{matched: false,
   reason: /whole sentence/}`.
6. Wrong-session isolation: the same prompt recorded for B7 → `findApproval` for A5 → `{matched: false}`; A5's file
   is the only one read.
7. Window: a record 25 h old → no match and pruned on the next write; another session's file with mtime 25 h old is
   deleted by `pruneStore`.
8. `HARNESS_CAN_DISTINGUISH === false` (injected) → `recordPrompt` writes nothing, `findApproval` →
   `{matched: false, reason: 'harness-cannot-distinguish'}`.
9. `classifyPromptSource(text)` → `'typed'` for plain text; each MARKERS kind for its documented envelope sample
   (samples are hand-written from 83-PROMPT-SOURCES.md shapes, no real content).
10. Key file created 0600 on first use and reused; corrupt lines in a store file are skipped, not fatal.

`work-ledger-prompt.test.js` (spawn `node hooks/work-ledger-prompt.js` with `promptPayload(...)` on stdin, then
`main()` in-process):
11. Typed prompt, fake binary present → exit 0, stdout `''`, one store line for the payload's session.
12. Payload with `agent_id` → nothing recorded.
13. Each marker kind → nothing recorded.
14. No binary (`envWithoutBinary`) → nothing recorded and the state dir is not created.
15. `CLAUDE_CODE_MESSAGING_SOCKET` set → the session pointer resolves to the payload's session id (83-02
    `readSessionPointer`).
16. Malformed stdin, empty prompt, `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`, `AOFORGE_WORK_LEDGER=off` → exit 0, silent, no
    write.
17. Unwritable state dir → exit 0, stdout `''`, one stderr line.
18. hooks.json registers the script under UserPromptSubmit with timeout 5; the coexistence and audit suites pass with
    their new RUNS entries.

<tasks>

<task type="auto" tdd="false">
  <name>Task 1: Research which UserPromptSubmit turns are not human-typed → 83-PROMPT-SOURCES.md</name>
  <files>.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-PROMPT-SOURCES.md</files>
  <action>
<!-- TDD-EXCEPTION: research note (documentation); its verdict becomes test data in Task 2 -->
1. Read (WebFetch) code.claude.com/docs/en/hooks (UserPromptSubmit section), cross-session-messaging,
   sub-agents (background subagents reporting back), scheduled-tasks, channels and agent-teams. For each source,
   record: does it fire UserPromptSubmit; what text/envelope `prompt` carries; any payload field that differs.
2. If the docs do not show an envelope exactly, look read-only at the newest Claude Code transcripts on this machine
   (`~/.claude/projects/*/*.jsonl`) for user entries that are cross-session messages, task notifications or
   scheduled firings. Copy ONLY the structural marker (tag name, prefix pattern, JSON key), never message content,
   never a whole line, never file paths of other projects.
3. Also answer: does UserPromptSubmit fire inside a subagent's own turns (and with `agent_id`)? Does a turn Claude
   Code starts on its own lack `prompt_id`?
4. Write `83-PROMPT-SOURCES.md`: a table (source | fires UPS | marker regex | evidence (URL or "local transcript
   shape") | confidence), the verdict `HARNESS_CAN_DISTINGUISH: true|false` (true only if every non-human source has
   a marker that typed text would not plausibly start with), the MARKERS list to encode, and the residual risk (a
   human could paste a marker-looking text; an undocumented future source).
  </action>
  <verify>test -f .aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-PROMPT-SOURCES.md && grep -n "HARNESS_CAN_DISTINGUISH" that file prints the verdict line; every table row has an evidence URL or "local transcript shape"</verify>
  <done>The note exists with a cited row per source and one verdict; no prompt content copied; commit `docs(83-05): UserPromptSubmit prompt-source research`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: work-ledger-prompts.cjs (rows 1-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs</files>
  <action>
Rows 1-10 one at a time. Node builtins only (crypto, fs, path, os); state dir from work-ledger-client `stateDir`.
`HARNESS_CAN_DISTINGUISH` and `MARKERS` come from Task 1's verdict, each marker with a comment citing its evidence;
every function also accepts `opts.canDistinguish` / `opts.markers` so tests cover both verdicts. `recordPrompt`
returns `{recorded: boolean, reason?}` and never throws; `findApproval({sessionId, quote, env, home, now})` returns
`{matched: true, sha, at}` or `{matched: false, reason}` with reasons `no-session-id`, `no-recorded-prompt`,
`not-whole-sentence` (wording: "quote whole sentence(s) of what was typed"), `harness-cannot-distinguish`.

# CRITICAL: no prompt text, clause text or substring ever reaches disk, stdout or stderr.
  </action>
  <verify>mkdir -p $SP/83-05/tmp $SP/83-05/home && TMPDIR=$SP/83-05/tmp HOME=$SP/83-05/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-prompts.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-10 pass including wrong-session isolation and both verdicts; commits test/feat (83-05).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: work-ledger-prompt.js hook and its registration (rows 11-18)</name>
  <files>plugins/aoforge/hooks/work-ledger-prompt.js, plugins/aoforge/hooks/work-ledger-prompt.test.js, plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, CLAUDE.md</files>
  <action>
Rows 11-18 one at a time. `main()`: skip env/kill switch → return; parse payload; require `hook_event_name ===
'UserPromptSubmit'`, a string `prompt` and `session_id`; `agent_id` present → return; `discoverBinary({env, home})`
not found → return (no write); `classifyPromptSource(prompt) !== 'typed'` → return; `recordPrompt(...)`;
`writeSessionPointer({socket: env.CLAUDE_CODE_MESSAGING_SOCKET, sessionId})` when the socket is set. Requires lazily
after the cheap checks (`require('../aoforge/bin/lib/work-ledger-client.cjs')`, `…/work-ledger-prompts.cjs`). Header
comment states: never prints, never blocks, writes only under the work-ledger state dir. Then the hooks.json entry, the
two RUNS entries, and one CLAUDE.md `### Hooks` bullet under **Session:** (hook-inventory.test.cjs pins that list to
hooks.json): "`work-ledger-prompt.js` — UserPromptSubmit; records digests (never text) of human-typed prompts under
`~/.claude/aoforge/state/work-ledger/prompts/` for session-direct approvals; silent; only when `aoforge-ledger` is
installed. Escape `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`." One line: context-budget.repo.test caps CLAUDE.md.
  </action>
  <verify>mkdir -p $SP/83-05/tmp $SP/83-05/home && TMPDIR=$SP/83-05/tmp HOME=$SP/83-05/home node --test plugins/aoforge/hooks/work-ledger-prompt.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 11-18 pass; coexistence and audit suites green with the new registration; commits test/feat (83-05).</done>
  <recovery>If the coexistence matrix flags the hook as slow, check that requires happen after the binary check and that no PATH scan repeats; do not raise the 5 s timeout.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- After a spawned typed-prompt run, `grep -rF "<the prompt text>" <stateDir>` finds nothing.
- `node --test` on the two new test files and both harness suites exits 0; full suite green.
</verification>

<success_criteria>
- Success criterion 4 (recorder half): a human-typed prompt in this session leaves a digest a later approval can match;
  relayed or injected turns leave none; nothing readable of the prompt is stored.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-SUMMARY.md`
(state the HARNESS_CAN_DISTINGUISH verdict and the clause-granularity interpretation up front)
</output>
