---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "17"
type: tdd
wave: 11
depends_on: ["83-23"]
core_depends_on: ["AOCyberAI/aoforge 04-02 (`list --type wait --state open`; built)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/check-todos.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs
autonomous: true
requirements: [WLC-13, WLC-06]
must_haves:
  truths:
    - "`aof-tools check-todos` has a 'Waiting on people' lane: the open waits in the ledger grouped by the party waited on, the current person's group first and marked '(you)' with how many sessions wait on them and `aof-tools ledger waiting` for the full digest, each line naming the wait, what it is for and who asked"
    - "When the ledger is configured but unavailable the lane says 'work ledger unavailable: <reason>' and never shows an empty lane as if nobody were waiting"
    - "On a machine that never configured the ledger check-todos looks exactly as before (no lane), its export surface stays 20 keys, LANE_NAMES is unchanged, and `aggregate()` without a loader spawns nothing"
    - "The lane reads only (`list --type wait --state open`); it never resolves, answers or creates a wait"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/check-todos.cjs
      provides: "waiting_on_people in aggregate (injected loader) and the lane in the formatter, grouped by 83-23's groupByParty"
    - path: plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs
      provides: "spawned and pure tests for the lane"
  key_links:
    - from: "check-todos-cli"
      to: "check-todos.aggregate({workLedger})"
      via: "a loader that calls client.run('list', ['--type', 'wait', '--state', 'open'], {timeoutMs: 8000}) only when client.isConfigured()"
      pattern: "workLedger"
    - from: "check-todos formatter lane"
      to: "work-ledger-waiting.groupByParty and work-ledger-render.renderWaitLine"
      via: "one module for grouping, one renderer for the lines (the digest uses the same)"
      pattern: "groupByParty"
---

# TRD 83-17: check-todos "Waiting on people" lane, on the digest's model

<objective>
Add a "Waiting on people" lane to `aof-tools check-todos`: the open waits in the work ledger grouped by who they wait
on, the current person first with a count of the sessions waiting on them and a pointer to the full digest
(`aof-tools ledger waiting`, 83-23). It is where Mark sees, among his todos, what is blocked on him (R5).

Purpose: WLC-06's check-todos part, folded into WLC-13 by Revision 3 (83-CONTEXT "Revision 3", R3-8): the lane and the
digest share one grouping module and one line renderer instead of two. Rewritten 2026-12-28 from the Revision 2 plan
(same lane, same isolation and outage rules; it now depends on 83-23 and takes "you" from 83-19's humanHandle).
Output: an injected loader in check-todos, the lane in its formatter, one new test file, an env line in the existing
spawned check-todos tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 8; "Revision 3", R3-2, R3-8)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-23-SUMMARY.md (groupByParty, digestCounts)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md (renderWaitLine, the wait item fields)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client.run, isConfigured)
@plugins/aoforge/aoforge/bin/lib/check-todos.cjs (aggregate and formatter; the LOCKED exports near the end)
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs (spawned tests with the real environment)
@plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs (EX1: the 20-key export lock; `_setRunFs`/`_setRunGh`/`_setRunPeer` seams)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-17): <desc>" --files <paths>`.
- Tests: the 83-01 fake answering with 83-07's `okWaitList`/`waitView` and 83-23's digest fixtures; HOME/TMPDIR under
  `$SP/83-17/`; never the real `~/.claude`, GitHub or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` or `/aoforge:waiting` token in code (doc-refs: 83-24 creates the skill). No LLM-generated test
  data. Scoped tests; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
check-todos.cjs exports are LOCKED (20 entries, EX1 deepStrictEqual on Object.keys). This TRD adds NO export: the lane
renderer stays internal and the loader is injected (`aggregate({projectRoot, refresh, workLedger})`).
`LANE_NAMES = ['blocked', 'now', 'soon', 'ideas']` drives `--lane` filtering; the new lane is not a `--lane` value.
</codebase_examples>

<anti_patterns>
- Defaulting `aggregate()` to the real loader (existing unit tests would spawn a binary on a dev machine).
- Caching the ledger lane in the check-todos cache (it is always live, 8 s bound).
- Rendering `available: false` as an empty lane.
- A second grouping or line format beside 83-23's and 83-07's.
</anti_patterns>

<error_recovery>
- An existing check-todos-cli test changes output on a machine with the binary installed: Task 2 sets
  `AOFORGE_WORK_LEDGER: 'off'` in those spawned envs.
- The cache layer serializes the aggregate: strip `waiting_on_people` before writing the cache and add it after reading.
</error_recovery>

</embedded_context>

<gotchas>
- `aggregate({projectRoot, refresh, workLedger})`: when `workLedger` is a function, call it in try/catch; result
  `waiting_on_people = {available: true, me, groups: [{party, you, sessions, items}]}` or `{available: false, reason}`;
  no loader → no key. Groups from 83-23's groupByParty(items, me): party = `item.on.human || item.on.name` (a roles
  party by its roles text), `you` first (party === me), then by party name; items in core's order; `sessions` = distinct
  owner sessions in the group.
- me = humanHandle({env, home}) (83-19: AOFORGE_HUMAN, else the learned handle); unknown → no group marked.
- Loader (check-todos-cli): only when `client.isConfigured({env, home})`; `client.run('list', ['--type', 'wait',
  '--state', 'open'], {timeoutMs: 8000})`; exit 0 → items; any other → `{available: false, reason}` from 83-02's reason
  text (offline, not signed in, timed out, missing binary).
- Formatter: `## Waiting on people` before the blocked lane when the key exists; the you group `### <me> (you): <n>
  session(s) waiting on you; the digest: aof-tools ledger waiting`, others `### <party>`; then ≤ 5 `-
  <renderWaitLine(item)>` lines and `- … +N more: aof-tools ledger list --type wait --on <party>`; unavailable → `work
  ledger unavailable: <reason>`; available and no waits → `nobody is waited on`. `opts.lane` set → the lane is omitted.
  `--raw` includes `waiting_on_people`.
</gotchas>

## Test list

`check-todos-waits.test.cjs`, outermost first (spawned `aof-tools check-todos`, then `aggregate`, then the formatter).

Spawned:
1. Fake env, AOFORGE_HUMAN=mark, list answered `okWaitList([waitView() (on mark, asked by a1), waitView({id: 'LG-32',
   on: {human: 'justin'}, owner: session('b7')}), waitView({id: 'LG-33', on: {name: 'b7'}})])` → output has `## Waiting
   on people` above the blocked lane, `### mark (you): 1 session waiting on you; the digest: aof-tools ledger waiting`
   first, then `### b7`, `### justin`; each wait line from renderWaitLine; the call argv is `list --type wait --state
   open --json`.
2. `--raw` → `waiting_on_people.groups[0]` = `{party: 'mark', you: true, sessions: 1, items: [LG-31]}`.
3. Wrong-person isolation: AOFORGE_HUMAN=justin → `### justin (you)` first and `mark` not marked; AOFORGE_HUMAN unset
   and no learned handle → no group marked; a learned handle `mark` (human.json) → mark marked; the call carries no
   session-scoping flag (the lane is everyone's waits).
4. list answered `offline()` → `work ledger unavailable: offline`; the sign-in failure → `… not signed in`; never
   `nobody is waited on`.
5. `okWaitList([])` → `nobody is waited on`.
6. Unconfigured (`envWithoutBinary()`, no state dir) → output byte-identical to the same run before this TRD (compared
   with `AOFORGE_WORK_LEDGER=off`), no spawn; `--lane now` with the ledger configured → no lane.

Pure:
7. `aggregate({projectRoot, workLedger: () => ({available: true, items})})` with other sources stubbed → groups as row 1
   (from groupByParty); a throwing loader → `{available: false, reason: <message>}`; no loader → no key, and nothing
   spawned.
8. Seven waits on mark from three sessions → `3 sessions waiting on you`, 5 lines + `… +2 more: aof-tools ledger list
   --type wait --on mark`.
9. `Object.keys(require('./check-todos.cjs')).length === 20`; LANE_NAMES unchanged; the cache file after a run holds no
   `waiting_on_people`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: aggregate and formatter (rows 7-9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/check-todos.cjs, plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs, plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs</files>
  <action>
Pure rows first (the loader is injected, so nothing spawns): RED, then the `workLedger` branch in `aggregate`, the
grouping through 83-23's groupByParty, the lane in `formatCheckTodosMarkdown`, and the cache strip.
work-ledger-waiting.cjs, work-ledger-render.cjs and work-ledger-session-name.cjs are required lazily inside the lane
branch. No new export; LANE_NAMES untouched. check-todos.test.cjs changes only if a row there pins the aggregate's key
list (add the optional key with a comment naming 83-17).
  </action>
  <verify>mkdir -p $SP/83-17/tmp $SP/83-17/home && TMPDIR=$SP/83-17/tmp HOME=$SP/83-17/home node --test plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 7-9 pass; EX1 still 20 keys; commits test/feat (83-17).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The CLI loader and the spawned rows (rows 1-6)</name>
  <files>plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs, plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs</files>
  <action>
Spawned rows one at a time. check-todos-cli passes `workLedger` only when the client says configured (lazy-require
the client after that check). Add `AOFORGE_WORK_LEDGER: 'off'` to every spawned env in check-todos-cli.test.cjs so
those tests never see a developer's real binary (one line per spawn helper).
  </action>
  <verify>mkdir -p $SP/83-17/tmp $SP/83-17/home && TMPDIR=$SP/83-17/tmp HOME=$SP/83-17/home node --test plugins/aoforge/aoforge/bin/lib/check-todos-waits.test.cjs plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-6 pass; the existing check-todos suites green; commits test/feat (83-17).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-9 pass.
- `rg -n -e "'resolve'" -e "'wait'," -e "'update'" plugins/aoforge/aoforge/bin/lib/check-todos.cjs plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs` prints nothing (read-only).
- Full suite green.
</verification>

<success_criteria>
- Mark (or Justin) opens check-todos and sees, first, how many sessions are waiting on him and on what, with the
  command for the full digest; an outage says so; machines without the ledger see no change.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-17-SUMMARY.md`
</output>
