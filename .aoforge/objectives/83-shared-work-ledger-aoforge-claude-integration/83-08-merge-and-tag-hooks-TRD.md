---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "08"
type: tdd
wave: 4
depends_on: ["83-02", "83-03"]
files_modified:
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/hooks/planning-writes.audit.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-04]
must_haves:
  truths:
    - "After a successful `gh pr merge <n>` (PostToolUse, Bash) the hook asks core for this session's items linked to that PR (`list --mine --link <PR URL>`) and moves each one not already merged with `update <LG-n> --state merged`, at most 3, with R from --repo/-R, the PR URL, a `cd` dir's origin, or the session cwd's origin"
    - "`--auto` merges, ambiguous compound commands (`;`, `||`, `|` after the merge), quoted mentions and merges without a PR number call nothing"
    - "The hook never blocks and never fails the tool call: exit 0 on every path, no decision key; a missing or incompatible binary or no ledger access means one stderr line; a refusal or an outage is one additionalContext line naming the owner or reason and the command that finishes it"
    - "Only this session's items are touched: the list carries --mine and this session's identity, and a refusal from core is reported, never retried; claims are never made from hooks"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-hook.js
      provides: "PostToolUse(Bash) merge trigger for the work ledger (Stop and SessionStart added in 83-09)"
      exports: [main, parseMerge]
    - path: plugins/aoforge/hooks/work-ledger-hook.test.js
      provides: "spawned-hook and parser tests"
  key_links:
    - from: "hooks/hooks.json PostToolUse matcher Bash"
      to: "hooks/work-ledger-hook.js"
      via: "second command beside gh-flush.js"
      pattern: "work-ledger-hook.js"
    - from: "work-ledger-hook.js"
      to: "work-ledger-client.run('list' --mine --link, then 'update' --state merged)"
      via: "timeoutMs 10000 per call, session from payload.session_id"
      pattern: "'merged'"
    - from: "work-ledger-hook.js parseMerge"
      to: "shell-words.parseCommand"
      via: "quoted text and heredocs are data, not invocations"
      pattern: "parseCommand"
---

# TRD 83-08: The merge hook moves this session's ledger items to merged

<objective>
Create `hooks/work-ledger-hook.js` and register it on PostToolUse(Bash): after a successful `gh pr merge`, it finds
this session's ledger items linked to that pull request and moves each to `merged` through the client seam. It never
blocks or fails the tool call.

Purpose: WLC-04 (the merge trigger; Stop heartbeat and SessionStart are 83-09 in the same script). Revised 2026-12-22
against the real CLI: core 1.1 has no `hook merged|tagged` verb and no spool (core slice 4, not planned yet), so the
client does the merge update itself from two verbs core has (`list --link`, `update --state`); core still checks the
owner and the transition. The release-tag trigger is cut: 1.1 has no release item to update (83-CONTEXT "Revision
2026-12-22", todo T2).
Output: the hook, its tests, the registration, harness RUNS entries, the CLAUDE.md hook line.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 6, 10; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client.run, discoverBinary, resolveIdentity)
@plugins/aoforge/hooks/gh-flush.js (the PostToolUse(Bash) never-blocking pattern this mirrors: cheap pre-check, emit())
@plugins/aoforge/aoforge/bin/lib/shell-words.cjs (lines 295-400: splitBounds, parseCommand segments and offsets)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS: 'gh-flush.js@PostToolUse' ~line 610)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS: 'gh-flush.js' ~line 491)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/git-remote.cjs (temp repos with remotes, if it fits)
Core, READ ONLY: `workledger/contract/transitions.json` (task: `in-ci → merged`; core refuses other edges with
`bad-transition`), `workledger/contract/protocol.md` §4 (`list --link URL`, NormalizeLink).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-08): <desc>" --files <paths>`.
- Tests: spawn `node hooks/work-ledger-hook.js` with `postBashPayload(...)` on stdin and `fake.env()`; temp git repos
  with configured (never contacted) remotes; HOME/TMPDIR under `$SP/83-08/`; never the real `~/.claude`, GitHub or
  binary; never run `git push` or `gh` for real. A real-binary run, if any, sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs); every `aof-tools ledger` command named in hook messages uses only
  flags in FLAG_SPEC (flag-spec.repo.test scans hooks/*.js).
</context>

<research_context>
code.claude.com/docs/en/hooks (2026-12-10): "PostToolUse: After a tool call succeeds"; "PostToolUseFailure: After a
tool call fails". Bash `tool_response` shape: `stdout`, `stderr`, `interrupted`, `isImage`; no exit code field. So:
register on PostToolUse only, treat `interrupted: true` as not successful, and rely on command shape for compound lines.
</research_context>

<embedded_context>

<codebase_examples>
gh-flush's cheap pre-check before any require:

```js
const COMMIT_RE = /aof-tools(?:\.cjs)?["']?\s+(?:--cwd\s+\S+\s+)?commit(?=\s|$)/;
if (event === 'PostToolUse') {
  if (payload.tool_name !== undefined && payload.tool_name !== 'Bash') return;
  if (!isDfToolsCommit(input && input.command)) return;
}
```
Here the pre-check is `/\bgh\b[^\n]*\bmerge\b/` on the raw command; only then require shell-words and the client.

`parseCommand(cmd)` → `{ok, text, segments: [{start, end, words: [{masked, raw}]}]}`; the separator between two
segments is `text.slice(seg.end, next.start).trim()` (`&&`, `||`, `;`, `|`, newline).
</codebase_examples>

<anti_patterns>
- Calling `gh` from the hook to find a PR number (slow, network): no number in the command → skip with a diagnostic.
- Treating `gh pr merge --auto` as merged (it only queues; the merge happens later, outside this session).
- Reporting merged when the merge segment is followed by `;`, `||` or `|`.
- Filtering items by state beyond skipping those already `merged` (core owns the transitions), or retrying a refusal.
- A `decision`/`permissionDecision` key, a non-zero exit, a wait past the bound, or a `claim` from a hook.
</anti_patterns>

<error_recovery>
- `git remote get-url` fails (no origin): skip with a stderr diagnostic naming the dir; never guess a repo.
- The coexistence matrix flags extra latency on every Bash call: confirm the pre-check returns before any require for
  commands without `gh … merge`.
</error_recovery>

</embedded_context>

<gotchas>
- Process cost: one node start per Bash call (like gh-flush). A `post-bash.js` dispatcher that folds gh-flush and this
  hook into one process is a follow-up, not this TRD. Note it in the SUMMARY.
- Merge parsing (`parseMerge(command, {cwd})`): find a segment whose words are `gh pr merge …`. Number: first
  positional that is digits, or a `https://github.com/<o>/<r>/pull/<n>` URL (gives the repo too). Repo: `--repo`/`-R`
  value, else the URL, else the dir from a preceding `cd <dir> &&` segment, else `payload.cwd`, via `git -C <dir>
  remote get-url origin` (2 s bound) parsed from `git@github.com:o/r(.git)`, `https://github.com/o/r(.git)` or
  `ssh://git@github.com/o/r`. Skip: `--auto`; a separator after the merge segment other than `&&`/end; no number.
  Result: `{repo, pr, url: 'https://github.com/<repo>/pull/<n>'}` or `{skip: reason}`.
- Calls, in order, each through `client.run` with `{env, home, flags: {sessionId: payload.session_id}, needsIdentity:
  true, timeoutMs}`: `list --mine --link <url>`; then for each listed item whose `state` is not `merged`, at most 3,
  `update <id> --state merged`. A refusal or failure of one update is reported and the next item still runs.
- Output: one PostToolUse `additionalContext`, lines prefixed `work ledger:`: ok → `LG-212 → merged
  (AOCyberAI/aodex#1626)`; nothing listed → silence; exit 3 → the 83-02 refusal line (owner named) plus `aof-tools
  ledger show LG-n` to look; exit 4 → `could not record <repo>#<n> as merged (offline; the ledger is unknown): run
  aof-tools ledger update LG-n --state merged later` (for a list failure: `aof-tools ledger list --mine --link <url>`
  first); 1/timeout → the same with the reason; `no ledger token` → stderr TOKEN_HINT line only. Missing or
  incompatible binary, not configured, or no `session_id` → stdout empty, one stderr line (none when not configured).
- Registration: add `{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-hook.js', timeout: 45}`
  after gh-flush.js in the PostToolUse `Bash` block. RUNS entries (`work-ledger-hook.js@PostToolUse`, expect `silent`,
  a `gh pr merge 12` payload, no binary in the world) in both harness tests.
- Timeout: `Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS)` when set (tests set ~300), else 10 s per call (≤ 40 s total).
- Escape hatches: `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`, `AOFORGE_WORK_LEDGER=off`.
</gotchas>

## Test list

`work-ledger-hook.test.js`, outermost first (spawned script with stdin payload and the fake; then `main()`; then the
pure parser). Temp repo E = origin `git@github.com:AOCyberAI/eden-biz.git`. A5 = 83-01 session id (the payload's).

Spawned:
1. `gh pr merge 1626 --squash --repo AOCyberAI/aodex`, list answered `okList([item()])` (LG-212, in-ci), update
   `okUpdate(item({state: 'merged'}))` → calls `list --mine --link https://github.com/AOCyberAI/aodex/pull/1626 --json`
   then `update LG-212 --state merged --json`, with AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5,
   AOFORGE_HARNESS=claude; stdout = additionalContext `work ledger: LG-212 → merged (AOCyberAI/aodex#1626)`; exit 0.
2. `gh pr merge https://github.com/AOCyberAI/aodex/pull/1626 --merge` → same url.
3. `gh pr merge 12` with cwd E → url `https://github.com/AOCyberAI/eden-biz/pull/12` (ssh origin); https origin too.
4. `gh pr merge 12 -R AOCyberAI/aoid` → `-R` honored; `cd <E> && gh pr merge 12` from another cwd → repo from E.
5. `gh pr merge 12 && git pull` → called; `gh pr merge 12; echo ok`, `gh pr merge 12 || true`, `gh pr merge 12 | tee
   x` → not called, one stderr line `merge outcome ambiguous`.
6. `gh pr merge 12 --auto` → not called (stderr says auto-merge only queues).
7. `echo "gh pr merge 12"`, a heredoc body containing it, `gh pr view 12`, `gh pr merge` (no number) → not called.
8. `tool_response.interrupted: true`, `hook_event_name: 'PostToolUseFailure'`, `tool_name: 'Read'` → not called.
9. List answered `okList([])` → one `list` call, no update, stdout empty.
10. Items `[LG-212 in-ci, LG-213 merged, LG-214 in-ci, LG-215 in-ci, LG-216 in-ci]` → updates for LG-212, LG-214,
    LG-215 only (LG-213 already merged; cap 3); one line each.
11. Wrong-owner isolation: update answered `refusal('not-owner', {owner: session('b7')})` → exit 0, additionalContext
    names `b7`; exactly one `update` for that item, none repeated, and no other verb; a second listed item still gets
    its update.
12. Transition refused: update answered `refusal('bad-transition', {message: 'LG-212: no edge from building to merged'})`
    → line shows core's message and `aof-tools ledger show LG-212`.
13. List answered `offline()` → exit 0, `could not record AOCyberAI/aodex#1626 as merged (offline …)` naming the list
    command; update answered `offline()` → the line names `aof-tools ledger update LG-212 --state merged`.
14. Core `failure('boom')` and `slow(…, 15000)` → exit 0 within the bound, the `could not record` line with the reason;
    `failure('no ledger token')` → stdout empty, one stderr line with the token hint.
15. No binary (`envWithoutBinary()`) → exit 0, stdout empty, no state dir created; `versionTooNew()` → no `list` call,
    stdout empty, one stderr line; no origin remote in the cwd → not called, stderr names the dir; payload without
    `session_id` → not called.

Units:
16. `parseMerge` returns `{skip: reason}` for each skip case above and `{repo, pr, url}` for each called case.
17. Registration: hooks.json has the command (timeout 45) in the PostToolUse Bash block; coexistence and audit suites
    pass with the new RUNS entries; `rg -n "'claim'" hooks/work-ledger-hook.js` prints nothing.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Merge trigger (rows 1-16)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.test.js</files>
  <action>
Rows one at a time. Script skeleton per gh-flush (readStdin, parsePayload, `require.main` guard with fail-open and
`process.exitCode = 0`), with a `// Events: PostToolUse(Bash) (83-08); Stop, SessionStart (83-09)` header. `main()`:
escape hatches → return; PostToolUse + Bash + not interrupted; raw pre-check regex; lazy-require shell-words and the
client; `parseMerge`; `client.isConfigured` false → return; the calls per the gotchas; collect lines; `emit()` one
additionalContext. Missing or incompatible binary (`result.missing` or a handshake failure) → one stderr line, no
stdout.
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then rows 1-16 pass (exit 0)</verify>
  <done>Merge rows pass; the hook exits 0 on every path and touches only this session's listed items; commits test/feat (83-08).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Registration, harness entries and the CLAUDE.md line (row 17)</name>
  <files>plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, CLAUDE.md, plugins/aoforge/hooks/work-ledger-hook.test.js</files>
  <action>
Row 17 (RED: the registration assertion before hooks.json changes). Then the hooks.json command, the two RUNS entries,
and one CLAUDE.md `### Hooks` bullet under **Observability (warn-only):** (hook-inventory.test.cjs pins the list to
hooks.json): "`work-ledger-hook.js` — PostToolUse(Bash); after a successful `gh pr merge`, moves this session's
ledger items linked to that PR to merged through `aoforge-ledger`; never blocks. Escape
`AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`." One line (context-budget caps CLAUDE.md).
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED before the change, then exit 0</verify>
  <done>All 17 rows pass; harness suites green; commits test/feat (83-08).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- 17 rows pass; `rg -n "decision" plugins/aoforge/hooks/work-ledger-hook.js` shows no decision output key.
- `rg -n -e "'hook'" -e "'flush'" plugins/aoforge/hooks/work-ledger-hook.js` prints nothing (no verbs core 1.1 lacks).
- Full suite green.
</verification>

<success_criteria>
- Success criterion 3 (merge half, revised): a successful merge moves this session's linked items to merged without
  blocking; a refusal or an outage is one line with the command that finishes it; missing binary → nothing and one
  diagnostic. The tag trigger follows with core's release items.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-08-SUMMARY.md`
</output>
