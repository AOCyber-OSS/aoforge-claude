---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "08"
type: tdd
wave: 5
depends_on: ["83-05"]
files_modified:
  - plugins/aoforge/hooks/work-ledger-hook.js
  - plugins/aoforge/hooks/work-ledger-hook.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/hook-coexistence.test.js
  - plugins/aoforge/hooks/planning-writes.audit.test.js
  - plugins/aoforge/aoforge/templates/config.json
  - CLAUDE.md
autonomous: true
requirements: [WLC-04]
must_haves:
  truths:
    - "After a successful `gh pr merge <n>` (PostToolUse, Bash) the hook calls `aoforge-ledger hook merged --repo R --pr N --json`, with R from --repo/-R, the PR URL, a `cd`/`git -C` dir's origin, or the session cwd's origin"
    - "After a successful `git push` of a tag matching `work_ledger.release_tag_patterns` (default v*, ios-v*) the hook calls `aoforge-ledger hook tagged --repo R --tag T --json` once per tag"
    - "`--auto` merges, ambiguous compound commands (`;`, `||`, `|` after the merge), quoted mentions, branch pushes and tag deletions call nothing"
    - "The hook never blocks and never fails the tool call: exit 0 on every path, no decision key; a missing or incompatible binary means nothing is called and one stderr line; a spooled (offline) update and a core refusal are reported as one additionalContext line naming the owner or reason"
    - "Claims are never made from hooks"
  artifacts:
    - path: plugins/aoforge/hooks/work-ledger-hook.js
      provides: "PostToolUse(Bash) merge/tag trigger for the work ledger (Stop and SessionStart added in 83-09)"
      exports: [main, parseMerge, parseTagPush, globToRegExp]
    - path: plugins/aoforge/hooks/work-ledger-hook.test.js
      provides: "spawned-hook and parser tests"
    - path: plugins/aoforge/aoforge/templates/config.json
      provides: "work_ledger.release_tag_patterns default"
      contains: "release_tag_patterns"
  key_links:
    - from: "hooks/hooks.json PostToolUse matcher Bash"
      to: "hooks/work-ledger-hook.js"
      via: "second command beside gh-flush.js"
      pattern: "work-ledger-hook.js"
    - from: "work-ledger-hook.js"
      to: "work-ledger-client.run('hook merged' | 'hook tagged')"
      via: "timeoutMs 10000, session from payload.session_id"
      pattern: "hook merged"
    - from: "work-ledger-hook.js parseMerge / parseTagPush"
      to: "shell-words.parseCommand"
      via: "quoted text and heredocs are data, not invocations"
      pattern: "parseCommand"
---

# TRD 83-08: Merge and tag hooks update the work ledger automatically

<objective>
Create `hooks/work-ledger-hook.js` and register it on PostToolUse(Bash): a successful `gh pr merge` and a pushed
release tag each send one `aoforge-ledger hook …` call through the client seam. Core spools when offline, so the
hook never waits on the network beyond a short bound and never blocks or fails the tool call.

Purpose: WLC-04 (merge and tag triggers; Stop flush/heartbeat and SessionStart are 83-09 in the same script).
Output: the hook, its tests, the registration, harness RUNS entries, the config default.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 5, 6, 10)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client.run, discoverBinary, writeSessionPointer)
@plugins/aoforge/hooks/gh-flush.js (the PostToolUse(Bash) never-blocking pattern this mirrors: cheap pre-check, emit())
@plugins/aoforge/aoforge/bin/lib/shell-words.cjs (lines 295-400: splitBounds, parseCommand segments and offsets)
@plugins/aoforge/hooks/changelog-on-tag.js (lines 1-80: tag-command parsing conventions, VALUE_FLAGS)
@plugins/aoforge/hooks/hook-coexistence.test.js (RUNS: 'gh-flush.js@PostToolUse' ~line 610)
@plugins/aoforge/hooks/planning-writes.audit.test.js (RUNS: 'gh-flush.js' ~line 491)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/git-remote.cjs (temp repos with remotes, if it fits)
Core plan §7 (trigger table): /Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md

Cross-repo dependency: `hook merged` / `hook tagged` and the spool are core WL-10. Until it ships, a real binary
answers these with a usage error; the hook reports that as one additionalContext line and carries on.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-08): <desc>" --files <paths>`.
- Tests: spawn `node hooks/work-ledger-hook.js` with `postBashPayload(...)` on stdin and `fake.env()`; temp git repos
  with configured (never contacted) remotes; HOME/TMPDIR under `$SP/83-08/`; never the real `~/.claude`, GitHub or
  binary; never run `git push` or `gh` for real.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs); flags named in hook messages must exist in FLAG_SPEC
  (flag-spec.repo.test scans hooks/*.js).
</context>

<research_context>
code.claude.com/docs/en/hooks (2026-12-10): "PostToolUse: After a tool call succeeds"; "PostToolUseFailure: After a
tool call fails". Bash `tool_response` shape seen in the docs: `stdout`, `stderr`, `interrupted`, `isImage`; no exit
code field. So: register on PostToolUse only, treat `interrupted: true` as not successful, and rely on command shape
for compound lines.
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
Here the pre-check is `/\bgh\b[^\n]*\bmerge\b|\bgit\b[^\n]*\bpush\b/` on the raw command; only then require
shell-words and the client.

`parseCommand(cmd)` → `{ok, text, segments: [{start, end, words: [{masked, raw}]}]}`; the separator between two
segments is `text.slice(seg.end, next.start).trim()` (`&&`, `||`, `;`, `|`, newline).
</codebase_examples>

<anti_patterns>
- Calling `gh` from the hook to find a PR number (slow, network): no number in the command → skip with a diagnostic.
- Treating `gh pr merge --auto` as merged (it only queues; the merge happens later, outside this session).
- Reporting merged when the merge segment is followed by `;`, `||` or `|` (exit 0 then proves nothing about the merge).
- A `decision`/`permissionDecision` key, a non-zero exit, or a wait longer than the bound.
- Creating or claiming items from a hook.
</anti_patterns>

<error_recovery>
- `git remote get-url` fails (no origin): skip with a stderr diagnostic naming the dir; never guess a repo.
- The coexistence matrix flags extra latency on every Bash call: confirm the pre-check returns before any require for
  commands without `gh … merge` / `git … push`.
</error_recovery>

</embedded_context>

<gotchas>
- Process cost: this adds one node start per Bash call (like gh-flush). A `post-bash.js` dispatcher that folds
  gh-flush and this hook into one process, mirroring pre-bash.js, is a follow-up, not this TRD (gh-flush stays
  untouched). Note it in the SUMMARY.
- Merge parsing (`parseMerge(command, {cwd})`): find a segment whose words are `gh pr merge …`. Number: first
  positional that is digits, or a `https://github.com/<o>/<r>/pull/<n>` URL (gives repo too). Repo: `--repo`/`-R`
  value, else the URL, else the dir from a preceding `cd <dir> &&` segment, else `payload.cwd`, via `git -C <dir>
  remote get-url origin` (2 s bound) parsed from `git@github.com:o/r(.git)`, `https://github.com/o/r(.git)` or
  `ssh://git@github.com/o/r`. Skip: `--auto`; a separator after the merge segment other than `&&`/end; no number.
- Tag parsing (`parseTagPush(command, {cwd, patterns})`): `git [-C dir] push [flags] [remote] [refspecs…]`. Value
  flags `-o`/`--push-option`/`--repo`/`--receive-pack`/`--exec`; `--delete`/`-d` → nothing. Refspec: strip leading
  `+`; `:x` → nothing (delete); `src:refs/tags/T` → T; `refs/tags/T` → T; a bare name matching a pattern counts only
  if `git -C dir show-ref --verify --quiet refs/tags/<name>` succeeds (a branch named `v2-work` is not a tag).
  `--tags`/`--follow-tags` → `git -C dir tag --points-at HEAD` filtered by the patterns. Repo from `git remote
  get-url <remote or origin>`.
- Patterns: `.aoforge/config.json` `work_ledger.release_tag_patterns` of the repo dir's project (compat
  `findProjectRoot`), else `["v*", "ios-v*"]`; `globToRegExp` supports `*` only, anchored.
- Identity: name from AOFORGE_SESSION_NAME or `payload.session_id`'s first two hex; pass `flags: {sessionId:
  payload.session_id}` to the client. Also call `writeSessionPointer` when `CLAUDE_CODE_MESSAGING_SOCKET` is set.
- Output: one PostToolUse `additionalContext`, lines prefixed `work ledger:`: ok → `R#N recorded as merged (LG-…)` /
  `tag T recorded (LG-…)`; 4 → `… spooled (offline); aoforge-ledger flush sends it`; 3 → the 83-02 refusal render
  (owner named); 1/timeout → `could not record …: <reason>; record it with aof-tools ledger update`. Missing or
  incompatible binary → stdout empty, one stderr line.
- Registration: add `{type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-hook.js'}` after
  gh-flush.js in the PostToolUse `Bash` block. RUNS entries (`work-ledger-hook.js@PostToolUse`, expect `silent`, a
  `gh pr merge 12` payload, no binary in the world) in both harness tests.
- Timeout: `Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS)` when set (row 12 sets ~300), else 10 s per `hook` call.
- Escape hatches: `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`, `AOFORGE_WORK_LEDGER=off`.
</gotchas>

## Test list

`work-ledger-hook.test.js`, outermost first (spawned script with stdin payload and the fake; then `main()`; then
the pure parsers). Temp repo E = origin `git@github.com:AOCyberAI/eden-biz.git`, tags `v1.2.3`, `ios-v3.12.0`,
branch `v2-work`.

Merge (spawned):
1. `gh pr merge 1626 --squash --repo AOCyberAI/aodex` → one fake call `hook merged --repo AOCyberAI/aodex --pr 1626
   --json --session a5` with AOFORGE_HARNESS=claude; stdout = PostToolUse additionalContext `work ledger:
   AOCyberAI/aodex#1626 recorded as merged …`; exit 0.
2. `gh pr merge https://github.com/AOCyberAI/aodex/pull/1626 --merge` → same repo/pr.
3. `gh pr merge 12` with cwd E → repo `AOCyberAI/eden-biz` (ssh origin); https origin form too.
4. `gh pr merge 12 -R AOCyberAI/aoid` → `-R` honoured.
5. `cd <E> && gh pr merge 12` from another cwd → repo from E.
6. `gh pr merge 12 && git pull` → called; `gh pr merge 12; echo ok`, `gh pr merge 12 || true`, `gh pr merge 12 |
   tee x` → not called, one stderr line `merge outcome ambiguous`.
7. `gh pr merge 12 --auto` → not called (stderr says auto-merge only queues).
8. `echo "gh pr merge 12"`, a heredoc body containing it, `gh pr view 12`, `gh pr merge` (no number) → not called.
9. `tool_response.interrupted: true`, `hook_event_name: 'PostToolUseFailure'`, `tool_name: 'Read'` → not called.
10. Core answers `offline({spooled: true})` → exit 0, additionalContext `… spooled (offline) …`.
11. Wrong-owner: core answers `refusal('not-owner', {owner: session('b7')})` → exit 0, additionalContext names `b7`;
    exactly one `hook merged` call and no other verb.
12. Core `failure('boom')` and `slow(…, 15000)` → exit 0 within the bound, additionalContext `could not record …`.
13. No binary (`envWithoutBinary()`) → exit 0, stdout empty, one stderr line, no state dir created.
14. `versionTooNew()` → no `hook` call, stdout empty, one stderr line.
15. No origin remote in the cwd → not called, stderr names the dir.

Tag (spawned):
16. `git push origin v1.2.3` in E → `hook tagged --repo AOCyberAI/eden-biz --tag v1.2.3 --json --session a5`.
17. `git push origin refs/tags/ios-v3.12.0` and `git push origin HEAD:refs/tags/ios-v3.12.0` → tag `ios-v3.12.0`.
18. `git push origin main`, `git push origin v2-work` (branch) → not called.
19. `git push --tags` / `git push --follow-tags origin main` with HEAD tagged `v1.2.3` → one call; HEAD untagged → none.
20. `git push origin :refs/tags/v1.2.3`, `git push --delete origin v1.2.3` → not called.
21. `git -C <E> push origin v1.2.3` from another cwd → repo from E.
22. E's `.aoforge/config.json` `{"work_ledger": {"release_tag_patterns": ["release-*"]}}` → `v1.2.3` ignored,
    `release-7` (tag) called.
23. Two tags in one push → two calls, one additionalContext with two lines.

Units:
24. `globToRegExp('ios-v*')` matches `ios-v3.12.0`, not `xios-v3`; `parseMerge`/`parseTagPush` return `null` or
    `{skip: reason}` for each skip case above.
25. Registration: hooks.json has the command in the PostToolUse Bash block; coexistence and audit suites pass with the
    new RUNS entries; `templates/config.json` carries `work_ledger.release_tag_patterns: ["v*", "ios-v*"]`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Merge trigger (rows 1-15, 24 merge part)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.test.js</files>
  <action>
Rows one at a time. Script skeleton per gh-flush (readStdin, parsePayload, `require.main` guard with fail-open and
`process.exitCode = 0`), with a `// Events: PostToolUse(Bash) (83-08); Stop, SessionStart (83-09)` header. `main()`:
escape hatches → return; PostToolUse + Bash + not interrupted; raw pre-check regex; lazy-require shell-words and the
client; `parseMerge`; `client.run('hook merged', ['--repo', R, '--pr', String(N)], {env, home, flags: {sessionId},
timeoutMs: 10000})`; collect lines; `emit()` one additionalContext. Missing/incompatible (`result.missing` or a
handshake failure) → one stderr line, no stdout.
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js → RED per row before code, then merge rows pass (exit 0)</verify>
  <done>Merge rows pass; the hook exits 0 on every path; commits test/feat (83-08).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Tag trigger, config default and registration (rows 16-25)</name>
  <files>plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/work-ledger-hook.test.js, plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/hook-coexistence.test.js, plugins/aoforge/hooks/planning-writes.audit.test.js, plugins/aoforge/aoforge/templates/config.json, CLAUDE.md</files>
  <action>
Rows one at a time. Add `parseTagPush`, `globToRegExp`, the pattern lookup, and one `hook tagged` run per tag (same
output rules). Then the config default, the hooks.json command, the two RUNS entries, and one CLAUDE.md `### Hooks` bullet
under **Observability (warn-only):** (hook-inventory.test.cjs pins the list to hooks.json): "`work-ledger-hook.js` —
PostToolUse(Bash); a successful `gh pr merge` or release-tag push calls `aoforge-ledger hook merged|tagged`; never
blocks. Escape `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`." One line (context-budget caps CLAUDE.md).
  </action>
  <verify>mkdir -p $SP/83-08/tmp $SP/83-08/home && TMPDIR=$SP/83-08/tmp HOME=$SP/83-08/home node --test plugins/aoforge/hooks/work-ledger-hook.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/hooks/planning-writes.audit.test.js plugins/aoforge/aoforge/bin/lib/config.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>All 25 rows pass; harness and config suites green; commits test/feat (83-08).</done>
  <recovery>If a config test pins templates/config.json keys against a documented list, add `work_ledger.release_tag_patterns` to that list in the same commit and name the file in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- 25 rows pass; `grep -n "decision" plugins/aoforge/hooks/work-ledger-hook.js` shows no decision output key.
- `grep -n "'claim'" plugins/aoforge/hooks/work-ledger-hook.js` prints nothing (no claims from hooks).
- Full suite green.
</verification>

<success_criteria>
- Success criterion 3 (triggers half): a merge and a release tag each reach core through `aoforge-ledger hook …`
  without blocking; missing binary → nothing and one diagnostic.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-08-SUMMARY.md`
</output>
