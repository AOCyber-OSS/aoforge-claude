---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "16"
type: tdd
wave: 3
depends_on: ["83-02"]
files_modified:
  - plugins/aoforge/hooks/__fixtures__/merge-preflight-fixtures.js
  - plugins/aoforge/hooks/lib/merge-command.js
  - plugins/aoforge/hooks/lib/merge-command.test.js
  - plugins/aoforge/hooks/merge-preflight.js
  - plugins/aoforge/hooks/merge-preflight.test.js
  - plugins/aoforge/hooks/pre-bash.js
  - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
  - plugins/aoforge/hooks/pre-bash-equivalence.test.js
  - CLAUDE.md
autonomous: true
requirements: [WLC-04]
must_haves:
  truths:
    - "Before `gh pr merge`, the PreToolUse(Bash) merge preflight runs the merge runbook's Stage A: it denies when the PR's baseRefOid is not the base branch's current tip, or mergeStateStatus is BEHIND, DIRTY or BLOCKED, naming the remedy; UNSTABLE or UNKNOWN asks as not safe"
    - "When the facts cannot be read (no gh, offline, no PR number, gh error) it asks with the reason; it never silently allows"
    - "When Stage A passes it asks, showing Stage B: the PR's subsystems from core's `footprint` and the work ledger's items in that repo that are on main and not yet in prod (merged, staging, verified), with the two composition questions; with no ledger it says so and still asks"
    - "`MERGE_PREFLIGHT_ACK` in the command or AOFORGE_SKIP_MERGE_PREFLIGHT=1 skips it; quoted mentions, heredoc bodies and `gh pr view` are not merges; the hook writes nothing to the ledger"
    - "It runs inside pre-bash.js (one process per Bash call), synchronously, and returns before any require or spawn for a command without `gh … pr … merge`; the pre-bash equivalence test covers it"
  artifacts:
    - path: plugins/aoforge/hooks/merge-preflight.js
      provides: "Stage A (deny/ask) and Stage B (ask) for a hand merge; Stage C is added by 83-14"
      exports: [main, decide]
    - path: plugins/aoforge/hooks/lib/merge-command.js
      provides: "the one `gh pr merge` parser, shared with 83-08's PostToolUse hook"
      exports: [parseMergeCommand, originRepo]
    - path: plugins/aoforge/hooks/__fixtures__/merge-preflight-fixtures.js
      provides: "hand-built PR facts and gh-shim tables for every Stage A state"
      exports: [prFacts, ghTable]
  key_links:
    - from: "hooks/pre-bash.js DISPATCHED_HOOKS"
      to: "hooks/merge-preflight.js"
      via: "sixth dispatched hook, `DISPATCHED-BY: pre-bash.js` header"
      pattern: "merge-preflight.js"
    - from: "merge-preflight.js Stage B"
      to: "work-ledger-client.run('footprint' …) and run('list', ['--repo', R])"
      via: "spawnSync seam (83-02), 8 s each, only when the ledger is configured"
      pattern: "'footprint'"
---

# TRD 83-16: The merge preflight: runbook Stage A and Stage B for a hand merge (R8)

<objective>
Create `hooks/merge-preflight.js`, dispatched by `pre-bash.js` before every Bash call that runs `gh pr merge`: it runs
Mark's merge runbook Stage A (deny when the base is stale or the PR is BEHIND, DIRTY or BLOCKED) and shows Stage B (the
ledger's recent merges in the same repository, and the PR's subsystems), then asks. It replaces the missing
`merge-preflight.sh` (R8). 83-14 adds Stage C (verified approvals from `approvals --pr`).

Purpose: WLC-04 (the merge hook). R8: "for a hand merge, the AOForge plugin's merge hook runs the runbook's Stage A
(base current, mergeable) and shows the ledger's recent merges in the same areas for Stage B". The orchestrator's
`land` (core 03-22) does the same for its batches inside its own process.
Output: the shared merge-command parser, the preflight hook, fixtures, the dispatch entry, corpus cases, the CLAUDE.md lines.

Buildable now: Stage A uses only `gh`; Stage B uses core 1.1's `footprint` and `list` (built).
</objective>

<file_tree>
plugins/aoforge/hooks/
├── merge-preflight.js (+ .test.js)               ← CREATE
├── lib/merge-command.js (+ .test.js)             ← CREATE
├── __fixtures__/merge-preflight-fixtures.js      ← CREATE
├── __fixtures__/bash-corpus.js                   ← MODIFY (gh pr merge cases)
├── pre-bash.js, pre-bash-equivalence.test.js     ← MODIFY
CLAUDE.md                                         ← MODIFY (hook lines)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 2: against the re-plan of 2026-12-22", the merge runbook summary)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client.run, isConfigured, renderItemLine)
@plugins/aoforge/hooks/pre-bash.js (DISPATCHED_HOOKS, runHook: main() is called synchronously and its stdout captured)
@plugins/aoforge/hooks/gate-commits.js (lines 370-450: a dispatched hook's main() and its deny output)
@plugins/aoforge/hooks/pre-bash-equivalence.test.js and hooks/__fixtures__/bash-corpus.js (per-case env, `<H>` home)
@plugins/aoforge/aoforge/bin/lib/shell-words.cjs (lines 295-400: parseCommand segments and offsets)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-shim.cjs (installGhShim: table keyed by argv, loud on no match)
The runbook (the user's global CLAUDE.md, "Merge Runbook"; read only, never edited): Stage A denies when `baseRefOid`
is not the current `origin/<base>` tip or `mergeStateStatus` is BEHIND, DIRTY or BLOCKED; the remedy is always merge
the base in, re-run the gates locally on the merged tree, push, let CI re-run, then merge; UNSTABLE/UNKNOWN is not
safe; inability to read the facts asks, never allows. Stage B: same-subsystem window, ownership transfer, last writer
(checks 2 and 3 pay most). Escape: `MERGE_PREFLIGHT_ACK` in the command.
Core, READ ONLY: `workledger/contract/protocol.md` §4 (`footprint <PR-URL> [--map] [--dir]` → `{ok, pr, head, base,
footprint: {subsystems, …}, value_map}`, no ledger access; `list --repo R`); `docs/plan/LEDGER-REPLAN-2026-12-22.md`
R8, R10 (no footprint map: core still answers, less precisely).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-16): <desc>" --files <paths>`.
- Tests: spawn `node hooks/merge-preflight.js` with a PreToolUse payload on stdin; the gh shim first on PATH and the
  83-01 fake ledger (`fake.env()`); temp git repos with configured, never contacted remotes; HOME/TMPDIR under
  `$SP/83-16/`; never the real `gh`, GitHub, `~/.claude` or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). Hook messages name no `aof-tools ledger` command (FLAG_SPEC for
  `ledger` lands in 83-03, the same wave).
</context>

<embedded_context>

<codebase_examples>
A dispatched hook's deny (gate-commits.js):

```js
process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
}));
```
pre-bash merges every hook's decision (deny > ask) and keeps every reason. `runHook` calls `mod.main()` and reads what
it wrote before returning, so `main()` must finish synchronously: `spawnSync` only, no promises.
</codebase_examples>

<anti_patterns>
- Async work in `main()` (pre-bash would capture nothing) or any work before the cheap pre-check matches.
- An `allow` decision: the hook denies, asks or says nothing; it never approves a merge.
- Computing overlap: matching the PR's subsystems against other items' is core's job; show both lists as core gave them.
- Writing to the ledger (no claim, update or wait) or calling `gh pr merge` / `gh api -X` (read-only gh only).
- Editing the user's `~/.claude/CLAUDE.md` or settings, or installing a `merge-preflight.sh`.
</anti_patterns>

<error_recovery>
- pre-bash-equivalence fails on a new corpus case: both sides must see the same gh shim; put the shim dir in that
  case's `env.PATH` (with `<H>`), never rely on a real gh.
- A corpus case without `gh pr merge` slows down: the pre-check must return before any `require`.
</error_recovery>

</embedded_context>

<gotchas>
- `parseMergeCommand(command, {cwd})` → `{repo, pr, url, dir, auto, admin, after}` or `{skip: reason}`: a segment whose
  words are `gh pr merge …` (shell-words: quoted text and heredocs are data). Number: first digits positional, or a
  `https://github.com/<o>/<r>/pull/<n>` URL (gives the repo). Repo: `--repo`/`-R`, else the URL, else the dir of a
  preceding `cd <dir> &&`, else `cwd`, via `originRepo(dir)` = `git -C <dir> remote get-url origin` (2 s) parsed from
  `git@github.com:o/r(.git)`, `https://github.com/o/r(.git)`, `ssh://git@github.com/o/r`. `after` = the separator after
  the merge segment (`&&`, `;`, `||`, `|`, end). The preflight treats every parsed merge the same; 83-08 skips `auto` and
  any `after` other than `&&`/end.
- Facts: `gh pr view <n> --repo <R> --json number,url,state,isDraft,baseRefName,baseRefOid,headRefOid,mergeStateStatus`
  and `gh api repos/<R>/git/ref/heads/<base> --jq .object.sha`, each `spawnSync` with an 8 s bound
  (`AOFORGE_MERGE_PREFLIGHT_TIMEOUT_MS` for tests).
- `decide(facts, ledger)` (pure) → `{decision: 'deny'|'ask', reason}`:
  - facts missing (no gh, gh exit ≠ 0, timeout, unparseable, no PR number) → ask `merge preflight could not check
    Stage A: <why>. Check it by hand before merging.`
  - `state` not OPEN → ask naming it.
  - `baseRefOid` ≠ tip → deny `merge preflight (runbook Stage A) refused <R>#<n>: the PR's base <12> is not <base>'s
    tip <12>, so CI ran against an old base. Merge <base> into the branch, re-run the gates locally on the merged tree,
    push, let CI re-run, then merge. Nothing was merged.`
  - mergeStateStatus BEHIND, DIRTY or BLOCKED → deny with the same remedy naming the status; with `--auto` → ask
    instead, adding `auto-merge fires on required checks only`.
  - UNSTABLE or UNKNOWN → ask `checks pending or failing (<status>): not safe`.
  - otherwise → ask with `Stage A passed (base current at <12>, <status>)`.
- Stage B lines (only for ask, only when `client.isConfigured`): `footprint <url> --dir <dir>` → `this PR touches:
  <subsystems ", ">` (+ ` (no footprint map: core's default map)` when `value_map` is false); a failure → `footprint
  unknown: <core error>`. `list --repo <R>` → `on main, not yet in prod (work ledger): ` then ≤ 8 `renderItemLine`
  lines for items whose state is merged, staging or verified, `… +N more` past 8, `none` when empty; unavailable →
  `work ledger unavailable: <reason>`. Not configured → `no work ledger on this machine: no Stage B window`. Then
  always: `Stage B: does this PR change who writes a value someone else reads (ownership transfer), or remove the last
  path that sets a field (last writer)? Justify against the composed behavior.` and `Stage C: ask before merging unless
  durably authorized for this run.`
- Last line of every ask and deny: `After walking the runbook by hand, add MERGE_PREFLIGHT_ACK to the command to skip
  this check.`
- Escape hatches: `MERGE_PREFLIGHT_ACK` anywhere in the raw command; `AOFORGE_SKIP_MERGE_PREFLIGHT=1`. Pre-check
  regex on the raw command: `/\bgh\b[^\n]*\bpr\b[^\n]*\bmerge\b/`.
</gotchas>

## Test list

Fixtures and parser (Task 1):
- F1. `prFacts()` → `{number: 1429, url: 'https://github.com/AOCyberAI/eden-biz/pull/1429', state: 'OPEN', isDraft:
  false, baseRefName: 'main', baseRefOid: <40 hex A>, headRefOid: <40 hex B>, mergeStateStatus: 'CLEAN'}`; overrides
  merge in; `ghTable({facts, tip})` → gh-shim entries for the two gh reads; deterministic.
- P1. `parseMergeCommand('gh pr merge 1429 --squash --repo AOCyberAI/eden-biz')` → repo, pr 1429, url; a PR URL gives
  the repo; `-R`; `cd <E> && gh pr merge 12` → repo from E's origin (ssh and https forms); `--auto` → `auto: true`;
  `--admin` → `admin: true`; `gh pr merge 12; echo` → `after: ';'`.
- P2. `echo "gh pr merge 12"`, a heredoc body holding it, `gh pr view 12`, `gh pr merge` (no number), no origin remote
  → `{skip: reason}` naming why.

Hook (Task 2, `merge-preflight.test.js`, spawned with stdin payload; then `decide` units):
1. `gh pr merge 1429 --squash --repo AOCyberAI/eden-biz`, facts CLEAN, tip = baseRefOid, ledger configured with
   `footprint` answered (subsystems billing, dashboard) and `list` answered `okList([item({id: 'LG-212', state:
   'merged', repo: 'AOCyberAI/eden-biz'}), item({id: 'LG-213', state: 'in-ci'})])` → exit 0, permissionDecision `ask`;
   the reason holds `Stage A passed`, `this PR touches: billing, dashboard`, the LG-212 line and not LG-213, the Stage B
   question, the Stage C line and the ACK line.
2. baseRefOid ≠ tip → `deny`, the reason names both shas (12 chars) and the remedy; no ledger call made.
3. mergeStateStatus BEHIND, DIRTY, BLOCKED → `deny` each; with `--auto`, BLOCKED → `ask` naming auto-merge.
4. UNSTABLE, UNKNOWN → `ask` `not safe`.
5. No gh on PATH; gh exit 1; gh slower than the bound → `ask` `could not check Stage A: …`; never `allow`, never silent.
6. Ledger not configured (`envWithoutBinary()`, no state dir) → `ask` with `no work ledger on this machine`; ledger
   offline → `work ledger unavailable: offline`; footprint exit 1 → `footprint unknown: <error>`; still `ask`.
7. Read-only: across rows 1-6 the fake ledger log holds only `version`, `footprint` and `list` calls (no claim,
   update, wait); the gh log holds only the two reads.
8. `MERGE_PREFLIGHT_ACK=1 gh pr merge 1429` and `AOFORGE_SKIP_MERGE_PREFLIGHT=1` → stdout empty, no gh call.
9. Not merges (P2's commands), `tool_name: 'Read'`, a PostToolUse payload → stdout empty, no gh call, no require of
   the client (asserted with a payload and a poisoned `AOFORGE_LEDGER_BIN` that would fail loudly if spawned).
10. `decide` units: every row of the gotchas list, pure, no I/O.

Dispatch (Task 3):
11. `pre-bash.js` DISPATCHED_HOOKS ends with `merge-preflight.js`; the file carries `DISPATCHED-BY: pre-bash.js`;
    `node hooks/pre-bash.js` with row 2's payload and env → the merged output is `deny` with this hook's reason.
12. Corpus: cases `gh pr merge` deny (stale base), ask (clean), ACK (silent), each with the gh shim on the case's PATH;
    pre-bash-equivalence passes for every case, the existing cases unchanged.
13. CLAUDE.md: the pre-bash bullet says six hooks; an Enforcement bullet for `merge-preflight.js`; hook-inventory and
    context-budget green.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures and the shared merge-command parser (rows F1, P1-P2)</name>
  <files>plugins/aoforge/hooks/__fixtures__/merge-preflight-fixtures.js, plugins/aoforge/hooks/lib/merge-command.js, plugins/aoforge/hooks/lib/merge-command.test.js</files>
  <action>
Fixtures first (playbook habit 4): F1 as a test in merge-command.test.js, then the builders (hand-written shas, no
clock). Then P1-P2 one at a time; `parseMergeCommand` lazy-requires shell-words (`../../aoforge/bin/lib/shell-words.cjs`);
`originRepo` runs git with a 2 s bound and never throws.
  </action>
  <verify>mkdir -p $SP/83-16/tmp $SP/83-16/home && TMPDIR=$SP/83-16/tmp HOME=$SP/83-16/home node --test plugins/aoforge/hooks/lib/merge-command.test.js → RED per row before code, then exit 0</verify>
  <done>F1, P1, P2 pass; commits `test(83-16): merge-command parser and fixtures`, `feat(83-16): merge-command parser and fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: merge-preflight.js: Stage A and Stage B (rows 1-10)</name>
  <files>plugins/aoforge/hooks/merge-preflight.js, plugins/aoforge/hooks/merge-preflight.test.js</files>
  <action>
Rows one at a time, spawned rows first. Skeleton like gate-commits (header `// DISPATCHED-BY: pre-bash.js — …`,
`main()` exported, `require.main` guard, fail open on a throw: no output). `main()`: escape hatches → payload
(PreToolUse, Bash) → pre-check → `parseMergeCommand` → gh facts → `decide` → for ask, Stage B through the 83-02 client
(`isConfigured`, then `run('footprint', [url, '--dir', dir], {timeoutMs})` and `run('list', ['--repo', repo],
{timeoutMs})`) → one `hookSpecificOutput`. Everything synchronous.

# CRITICAL: never `allow`; never a write; deny only on the three Stage A facts.
  </action>
  <verify>mkdir -p $SP/83-16/tmp $SP/83-16/home && TMPDIR=$SP/83-16/tmp HOME=$SP/83-16/home node --test plugins/aoforge/hooks/merge-preflight.test.js plugins/aoforge/hooks/lib/merge-command.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-10 pass; commits test/feat (83-16).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Dispatch through pre-bash, corpus cases, CLAUDE.md (rows 11-13)</name>
  <files>plugins/aoforge/hooks/pre-bash.js, plugins/aoforge/hooks/__fixtures__/bash-corpus.js, plugins/aoforge/hooks/pre-bash-equivalence.test.js, CLAUDE.md</files>
  <action>
Row 11 RED, then add `'merge-preflight.js'` last in DISPATCHED_HOOKS and update pre-bash's header comment (six
hooks). Row 12: corpus cases with the gh shim dir on the case PATH; update the equivalence test's "five" wording only
where it is asserted. Row 13: CLAUDE.md `### Hooks`: the pre-bash bullet says "six Bash hooks"; under **Enforcement**
one bullet: "`merge-preflight.js` — PreToolUse(Bash) via pre-bash; before `gh pr merge`, the merge runbook's Stage A
(deny on a stale base or BEHIND/DIRTY/BLOCKED) and Stage B (the work ledger's on-main items and the PR's subsystems),
then asks; replaces `merge-preflight.sh`. Escape `MERGE_PREFLIGHT_ACK` in the command, `AOFORGE_SKIP_MERGE_PREFLIGHT=1`."
(one line; context-budget caps CLAUDE.md).
  </action>
  <verify>mkdir -p $SP/83-16/tmp $SP/83-16/home && TMPDIR=$SP/83-16/tmp HOME=$SP/83-16/home node --test plugins/aoforge/hooks/merge-preflight.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js plugins/aoforge/hooks/pre-bash.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → RED before the change, then exit 0</verify>
  <done>Rows 11-13 pass; the equivalence test passes for old and new cases; commits test/feat (83-16).</done>
  <recovery>If `pre-bash.test.js` does not exist under that name, run the tests that require pre-bash.js (`rg -l "pre-bash" plugins/aoforge/hooks/*.test.js`) instead and name them in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows F1, P1-P2, 1-13 pass.
- `rg -n -e "permissionDecision: 'allow'" -e "'allow'" plugins/aoforge/hooks/merge-preflight.js` prints nothing.
- `rg -n -e "'claim'" -e "'update'" -e "'wait'" -e "pr', 'merge'" plugins/aoforge/hooks/merge-preflight.js` prints nothing (read-only).
- Full suite green.
</verification>

<success_criteria>
- A hand `gh pr merge` on a stale or unmergeable PR is denied with the runbook's remedy; any other merge asks with the
  ledger's composition window in front of the person; nothing is ever silently allowed; the missing
  `merge-preflight.sh` is replaced inside the plugin.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-16-SUMMARY.md`
(the parser's API for 83-08; the decide table and the exact reason lines for 83-14)
</output>
