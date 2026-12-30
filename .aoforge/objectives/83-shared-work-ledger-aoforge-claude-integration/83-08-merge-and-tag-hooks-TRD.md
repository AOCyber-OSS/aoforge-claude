---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "08"
type: tdd
wave: 4
depends_on: ["83-02", "83-03", "83-16"]
files_modified:
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.test.js
  - plugins/aoforge/aoforge/templates/config.json
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/hooks/planning-writes.audit.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-04]
must_haves:
  truths:
    - "After a successful `gh pr merge <n>` (PostToolUse, Bash) the hook asks core for this session's items linked to that PR (`list --mine --link <PR URL>`) and moves each one not already merged with `update <LG-n> --state merged`, at most 3"
    - "After a successful `git push` of tags matching `work_ledger.release_tag_patterns` (default v*, ios-v*), the hook links each pushed tag (`update <LG-n> --link https://github.com/<R>/releases/tag/<T>`) to this session's items in that repository that are on main and not yet in prod and whose PR merge commit the tag contains, at most 3 per tag, and says how to record where it runs"
    - "`--auto` merges, ambiguous compound commands, quoted mentions, branch pushes and tag deletions call nothing"
    - "The hook never blocks and never fails the tool call: exit 0 on every path, no decision key; a missing or incompatible binary, or no sign-in, means one stderr line; a refusal or an outage is one additionalContext line naming the owner or reason and the command to run later (R9: no spool)"
    - "Only this session's items are touched (`--mine`, this session's identity); a refusal from core is reported, never retried; claims are never made from hooks"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-hook.js
      provides: "PostToolUse(Bash) merge and tag triggers for the work ledger (Stop and SessionStart added in 83-09)"
      exports: [main, parseTagPush, globToRegExp]
    - path: plugins/aoforge/hooks/work-ledger-hook.test.js
      provides: "spawned-hook and parser tests"
  key_links:
    - from: "hooks/hooks.json PostToolUse matcher Bash"
      to: "hooks/work-ledger-hook.js"
      via: "second command beside gh-flush.js"
      pattern: "work-ledger-hook.js"
    - from: "work-ledger-hook.js merge trigger"
      to: "hooks/lib/merge-command.parseMergeCommand (83-16)"
      via: "one parser for the preflight and this hook; this hook skips auto and ambiguous separators"
      pattern: "parseMergeCommand"
    - from: "work-ledger-hook.js tag trigger"
      to: "work-ledger-client.run('list' --mine --repo, then 'update' --link <tag URL>)"
      via: "timeoutMs 10000 per call, session from payload.session_id"
      pattern: "releases/tag"
---

# TRD 83-08: Merge and tag hooks keep this session's ledger items current

<objective>
Create `hooks/work-ledger-hook.js` on PostToolUse(Bash): after a successful `gh pr merge` it moves this session's items
linked to that pull request to `merged`; after a successful push of release tags it links each tag to this session's
on-main items that the tag contains. Both go through the client seam, never block, and never fail the tool call.

Purpose: WLC-04 (merge and tag triggers; Stop heartbeat and SessionStart are 83-09 in the same script; the PreToolUse
merge preflight is 83-16). Revision 2 (2026-12-22, R9): the tag hook is back beside the merge hook. Core has no `hook`
verb, no spool and no release item, so both triggers use verbs core has (`list --mine --link|--repo`, `update --state`,
`update --link`); core still checks the owner and the transition. On exit 4 the session runs the printed command later.
The tag trigger records which release carried the work (a `tag` link); moving an item to staging or prod stays the
session's explicit `update` (prod needs a verified approval, core objective 4).
Output: the hook, its tests, the config default, the registration, harness RUNS entries, the CLAUDE.md hook line.
Buildable now: every core verb used is 1.1.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 6, 10; "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client.run, isConfigured, signInHint)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-16-SUMMARY.md (parseMergeCommand, originRepo)
@plugins/aoforge/hooks/gh-flush.js (the PostToolUse(Bash) never-blocking pattern this mirrors: cheap pre-check, emit())
@plugins/aoforge/hooks/changelog-on-tag.js (lines 1-80: tag-command parsing conventions, VALUE_FLAGS)
@plugins/aoforge/hooks/lib/merge-command.js (83-16)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS: 'gh-flush.js@PostToolUse' ~line 610)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS: 'gh-flush.js' ~line 491)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/git-remote.cjs (temp repos with remotes) and `__fixtures__/gh-shim.cjs`
Core, READ ONLY: `workledger/contract/transitions.json` (task: `in-ci → merged`; others refused `bad-transition`),
`workledger/contract/protocol.md` §1 (link kinds: `/releases/tag/<t>` → `tag`) and §4 (`list --link URL`, `list --repo`,
`update LG-n --link URL`).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-08): <desc>" --files <paths>`.
- Tests: spawn `node hooks/work-ledger-hook.js` with `postBashPayload(...)` on stdin and `fake.env()`; temp git repos
  with configured (never contacted) remotes and local tags; the gh shim first on PATH; HOME/TMPDIR under `$SP/83-08/`;
  never the real `~/.claude`, GitHub, gh or core binary; never run `git push` for real. A real-binary run, if any, sets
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
if (event === 'PostToolUse') {
  if (payload.tool_name !== undefined && payload.tool_name !== 'Bash') return;
  if (!isDfToolsCommit(input && input.command)) return;
}
```
Here two pre-checks on the raw command, `/\bgh\b[^\n]*\bmerge\b/` and `/\bgit\b[^\n]*\bpush\b/`; only then require the
parser, shell-words and the client.
</codebase_examples>

<anti_patterns>
- Calling `gh` to find a PR number (no number in the command → skip with a diagnostic). The tag trigger's one gh read
  per candidate (its merge commit) is bounded and capped.
- Treating `gh pr merge --auto` as merged (it only queues).
- Moving an item's state from a tag push (staging, prod): a tag is recorded as a link; the session records deployment.
- Filtering items by state beyond the documented sets, or retrying a refusal.
- A `decision`/`permissionDecision` key, a non-zero exit, a wait past the bound, or a `claim` from a hook.
</anti_patterns>

<error_recovery>
- `git remote get-url` fails (no origin): skip with a stderr diagnostic naming the dir; never guess a repo.
- The coexistence matrix flags extra latency on every Bash call: confirm both pre-checks return before any require for
  commands without `gh … merge` or `git … push`.
- A config test pins templates/config.json keys against a documented list: add `work_ledger.release_tag_patterns` to
  that list in the same commit and name the file in the SUMMARY.
</error_recovery>

</embedded_context>

<gotchas>
- Process cost: one node start per Bash call (like gh-flush). A `post-bash.js` dispatcher that folds gh-flush and this
  hook into one process is a follow-up, not this TRD. Note it in the SUMMARY.
- Merge: `parseMergeCommand(command, {cwd: payload.cwd})` (83-16); skip when `auto`, or `after` is `;`, `||` or `|`
  (`merge outcome ambiguous`). Calls through `client.run` with `{env, home, flags: {sessionId: payload.session_id},
  needsIdentity: true, timeoutMs}`: `list --mine --link <url>`; then for each listed item whose `state` is not `merged`,
  at most 3, `update <id> --state merged`. A refusal or failure of one update is reported and the next item still runs.
- Tag parsing (`parseTagPush(command, {cwd, patterns})`): `git [-C dir] push [flags] [remote] [refspecs…]`. Value flags
  as changelog-on-tag. A leading `+` is stripped; `:x` and `--delete` → nothing; `src:refs/tags/T` and `refs/tags/T` →
  T; a bare name matching a pattern counts only if `git -C dir show-ref --verify --quiet refs/tags/<name>` succeeds (a
  branch named `v2-work` is not a tag); `--tags`/`--follow-tags` → `git -C dir tag --points-at HEAD` filtered by the
  patterns. Repo from `git -C dir remote get-url <remote or origin>`. At most 3 tags.
- Patterns: `.aoforge/config.json` `work_ledger.release_tag_patterns` of the pushed repo's project dir, default
  `["v*", "ios-v*"]` (templates/config.json gains the default); `globToRegExp('ios-v*')` anchors both ends.
- Tag calls: one `list --mine --repo <R>`; candidates = items whose state is merged, staging or verified and that carry
  a `pr` link, at most 3; per candidate `gh pr view <url> --json mergeCommit --jq .mergeCommit.oid` (5 s) then `git -C
  dir merge-base --is-ancestor <oid> refs/tags/<T>` (2 s); contained → `update <id> --link
  https://github.com/<R>/releases/tag/<T>`. A gh failure → `could not tell whether <id> is in <T>: <why>`.
- Output: one PostToolUse `additionalContext`, lines prefixed `work ledger:`. Merge ok → `LG-212 → merged
  (AOCyberAI/aodex#1626)`. Tag ok → `LG-212 is in v1.2.3 (tag linked). Record where it runs with aof-tools ledger update
  LG-212 --state staging|verified|prod; prod needs a verified approval.` Nothing listed → silence. Exit 3 → the 83-02
  refusal line (owner named) plus `aof-tools ledger show LG-n`. Exit 4 → `could not record <what> (offline; the ledger
  is unknown): run <the exact aof-tools ledger command> later`. 1/timeout → the same with the reason. Not signed in →
  stderr sign-in hint only. Missing or incompatible binary, not configured, or no `session_id` → stdout empty, one stderr
  line (none when not configured).
- Timeout: `Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS)` when set (tests set ~300), else 10 s per ledger call.
- Escape hatches: `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`, `AOFORGE_WORK_LEDGER=off`.
</gotchas>

## Test list

`work-ledger-hook.test.js`, outermost first (spawned script with stdin payload and the fake; then `main()`; then the
pure parsers). Temp repo E = origin `git@github.com:AOCyberAI/eden-biz.git`, local tags `v1.2.3` and `ios-v3.12.0` on
HEAD, a branch `v2-work`. A5 = the 83-01 session id (the payload's).

Merge (spawned):
1. `gh pr merge 1626 --squash --repo AOCyberAI/aodex`, list answered `okList([item()])` (LG-212, in-ci), update
   `okUpdate(item({state: 'merged'}))` → calls `list --mine --link https://github.com/AOCyberAI/aodex/pull/1626 --json`
   then `update LG-212 --state merged --json`, with AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5,
   AOFORGE_HARNESS=claude; stdout = additionalContext `work ledger: LG-212 → merged (AOCyberAI/aodex#1626)`; exit 0.
2. PR URL form; `gh pr merge 12` with cwd E (ssh and https origins); `-R AOCyberAI/aoid`; `cd <E> && gh pr merge 12`.
3. `gh pr merge 12 && git pull` → called; `; echo ok`, `|| true`, `| tee x` → not called, stderr `merge outcome
   ambiguous`; `--auto` → not called (stderr says auto-merge only queues).
4. `echo "gh pr merge 12"`, a heredoc body, `gh pr view 12`, `gh pr merge` (no number); `interrupted: true`,
   `PostToolUseFailure`, `tool_name: 'Read'` → not called.
5. List `okList([])` → one `list` call, no update, stdout empty; five items `[in-ci, merged, in-ci, in-ci, in-ci]` →
   three updates (merged skipped; cap 3).
6. Wrong-owner isolation: update answered `refusal('not-owner', {owner: session('b7')})` → exit 0, additionalContext
   names `b7`; exactly one `update` for that item, none repeated, no other verb; a second listed item still updates.
7. `bad-transition` → core's message and `aof-tools ledger show LG-212`.
8. List `offline()` → `could not record AOCyberAI/aodex#1626 as merged (offline …)` naming `aof-tools ledger list
   --mine --link <url>`; update `offline()` → names `aof-tools ledger update LG-212 --state merged`.
9. `failure('boom')` and `slow(…, 15000)` → exit 0 within the bound with the reason; the sign-in failure → stdout
   empty, one stderr line with the sign-in hint.
10. No binary → exit 0, stdout empty, no state dir created; `versionTooNew()` → no `list` call, one stderr line; no
    origin remote → not called, stderr names the dir; payload without `session_id` → not called.

Tag (spawned):
11. `git push origin v1.2.3` in E; list (`list --mine --repo AOCyberAI/eden-biz --json`) answered LG-212 `merged` with
    PR link #1429; gh shim answers the merge commit = an ancestor of v1.2.3 → `update LG-212 --link
    https://github.com/AOCyberAI/eden-biz/releases/tag/v1.2.3 --json`; the additionalContext tag line.
12. `git push origin refs/tags/ios-v3.12.0`, `git push origin HEAD:refs/tags/ios-v3.12.0` → tag `ios-v3.12.0`;
    `git push --tags` / `git push --follow-tags origin main` with HEAD tagged → its tags; HEAD untagged → nothing.
13. `git push origin main`, `git push origin v2-work` (a branch), `git push origin :refs/tags/v1.2.3`, `git push --delete
    origin v1.2.3` → not called.
14. E's `.aoforge/config.json` `{"work_ledger": {"release_tag_patterns": ["release-*"]}}` → `v1.2.3` ignored; a
    `release-7` tag → called.
15. A merge commit not contained in the tag (a commit after it) → no update, no line; items in `in-ci` or `prod` →
    not candidates; an item without a `pr` link → not a candidate; gh failing → `could not tell whether LG-212 is in
    v1.2.3: …`, no update.
16. Wrong-owner isolation: the update refused `not-owner` (owner b7) → the line names b7; no retry; the list carried
    `--mine` and A5's identity.
17. Two tags in one push → one list call per tag, one additionalContext with both lines; offline → `run aof-tools
    ledger update LG-212 --link <tag URL> later`.

Units and registration:
18. `parseTagPush` and `globToRegExp` (`ios-v*` matches `ios-v3.12.0`, not `xios-v3`) return `{skip: reason}` or
    `{repo, dir, tags}` for each case above.
19. Registration: hooks.json has the command (timeout 45) in the PostToolUse Bash block; coexistence and audit suites
    pass with the new RUNS entries; `templates/config.json` carries `work_ledger.release_tag_patterns: ["v*",
    "ios-v*"]`; `rg -n "'claim'" hooks/work-ledger-hook.js` prints nothing.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Merge trigger (rows 1-10)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.test.js</files>
  <action>
Rows one at a time. Script skeleton per gh-flush (readStdin, parsePayload, `require.main` guard with fail-open and
`process.exitCode = 0`), with a `// Events: PostToolUse(Bash) (83-08); Stop, SessionStart (83-09)` header. `main()`:
escape hatches → return; PostToolUse + Bash + not interrupted; raw pre-checks; lazy-require the 83-16 parser and the
client; `client.isConfigured` false → return; the merge calls per the gotchas; collect lines; `emit()` one
additionalContext. Missing or incompatible binary (`result.missing` or a handshake failure) → one stderr line.
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then rows 1-10 pass (exit 0)</verify>
  <done>Merge rows pass; the hook exits 0 on every path and touches only this session's listed items; commits test/feat (83-08).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Tag trigger and its config default (rows 11-18)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.test.js, plugins/aoforge/aoforge/templates/config.json</files>
  <action>
Rows one at a time. Add `parseTagPush`, `globToRegExp`, the pattern lookup (the pushed repo's `.aoforge/config.json`,
else the default), and per tag the list, the containment check and the `update --link` per the gotchas. Add
`"work_ledger": {"release_tag_patterns": ["v*", "ios-v*"]}` to templates/config.json.

# CRITICAL: a tag never changes an item's state; at most 3 tags and 3 candidates per tag; every wait bounded.
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js plugins/aoforge/aoforge/bin/lib/config.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 11-18 pass; merge rows still pass; config tests green; commits test/feat (83-08).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Registration, harness entries and the CLAUDE.md line (row 19)</name>
  <files>plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, CLAUDE.md, plugins/aoforge/hooks/work-ledger-hook.test.js</files>
  <action>
Row 19 (RED: the registration assertion before hooks.json changes). Then add `{type: 'command', command: 'node
${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-hook.js', timeout: 45}` after gh-flush.js in the PostToolUse `Bash` block, the
RUNS entries (`work-ledger-hook.js@PostToolUse`, expect `silent`, a `gh pr merge 12` payload, no binary in the world)
in both harness tests, and one CLAUDE.md `### Hooks` bullet under **Observability (warn-only):** (hook-inventory pins
the list to hooks.json): "`work-ledger-hook.js` — PostToolUse(Bash); after a successful `gh pr merge` moves this
session's linked ledger items to merged, after a release-tag push links the tag to the items it contains, through
`aoforge-ledger`; never blocks. Escape `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`." One line.
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED before the change, then exit 0</verify>
  <done>All 19 rows pass; harness suites green; commits test/feat (83-08).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- 19 rows pass; `rg -n "decision" plugins/aoforge/hooks/work-ledger-hook.js` shows no decision output key.
- `rg -n -e "'hook'" -e "'flush'" -e "'--state', 'staging'" -e "'--state', 'prod'" plugins/aoforge/hooks/work-ledger-hook.js` prints nothing (no verbs core lacks; no state move from a tag).
- Full suite green.
</verification>

<success_criteria>
- Success criterion 3 (merge and tag half): a successful merge moves this session's linked items to merged, and a
  release-tag push links the tag to the items it carries, without blocking; a refusal or an outage is one line with
  the command to run later; a missing binary means nothing and one diagnostic.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-08-SUMMARY.md`
</output>
