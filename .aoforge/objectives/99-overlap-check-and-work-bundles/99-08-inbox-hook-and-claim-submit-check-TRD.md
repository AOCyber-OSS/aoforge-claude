---
objective: 99-overlap-check-and-work-bundles
trd: "08"
type: tdd
wave: 8
depends_on: ["99-07"]
files_modified:
  - plugins/aoforge/hooks/__fixtures__/overlap-inbox-fixtures.js
  - plugins/aoforge/hooks/overlap-inbox-fixtures.test.js
  - plugins/aoforge/hooks/overlap-inbox.js
  - plugins/aoforge/hooks/overlap-inbox.test.js
  - plugins/aoforge/hooks/overlap-inbox.cost.test.js
  - plugins/aoforge/hooks/hooks.json
  - plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js
  - CLAUDE.md
  - plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs
autonomous: true
requirements: [OVL-03, OVL-04, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "A notice for session B's worktree never reaches session A's context, and the claim/submit check creates nothing."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "A Claude Code session gets the unacknowledged inbox notices for its own worktree and branch in its context at SessionStart and on a prompt, once, marked as data and not instructions"
    - "A notice is repeated at most once per N prompts (default 20) until it is acknowledged; with nothing in the inbox the hook prints nothing and costs a stat"
    - "A notice for another session's worktree never reaches this session"
    - "After a successful `ledger claim` or `ledger submit`, the session sees the overlaps that touch that work on stderr within 20 seconds; the verb's output and exit code are unchanged"
  artifacts:
    - path: "plugins/aoforge/hooks/overlap-inbox.js"
      provides: "the Claude Code reader of the overlap inbox (SessionStart, UserPromptSubmit)"
      contains: "additionalContext"
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs"
      provides: "scopedCheck({verb, positional, forward, cwd, env, home, now}) → stderr lines for claim and submit"
      exports: ["scopedCheck", "subjectOf", "SCOPED_BUDGET_MS"]
  key_links:
    - from: "plugins/aoforge/hooks/overlap-inbox.js"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs"
      via: "keyForCheckout(payload.cwd) then listNotices for those keys"
      pattern: "keyForCheckout"
    - from: "plugins/aoforge/hooks/hooks.json"
      to: "plugins/aoforge/hooks/overlap-inbox.js"
      via: "SessionStart and UserPromptSubmit entries"
      pattern: "overlap-inbox.js"
    - from: "plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs"
      via: "after core's claim/submit exits 0"
      pattern: "scopedCheck"
---

<objective>
Read the overlap inbox into Claude Code sessions with a hook (the Claude-side reader of the harness-neutral inbox of
TRD 99-07), and run the overlap check on claim and on submit.

Purpose: OVL-03 (the sessions involved are told: in Claude Code, through this hook), OVL-04 (on claim and submit) and
OVL-05 (bounded; tests use temp dirs only). Mark 2026-12-30: "An AOForge hook (UserPromptSubmit and SessionStart, in
the existing hook matrix) puts unacknowledged notices for this session's worktree and branch into the session's context
once. Mark them as data, not instructions."
Output: `hooks/overlap-inbox.js` and its registration, `overlap/scoped.cjs`, the ledger CLI hook, fixtures and tests.
</objective>

<file_tree>
CLAUDE.md                                               ← MODIFY (### Hooks bullet, no net growth)
plugins/aoforge/hooks/
├── __fixtures__/overlap-inbox-fixtures.js              ← CREATE
├── __fixtures__/coexistence-fixtures.js                ← MODIFY (AOFORGE_OVERLAP_DIR in hookEnv)
├── overlap-inbox-fixtures.test.js                      ← CREATE
├── overlap-inbox.js                                    ← CREATE
├── overlap-inbox.test.js, overlap-inbox.cost.test.js   ← CREATE
└── hooks.json                                          ← MODIFY
plugins/aoforge/aoforge/bin/lib/
├── work-ledger-cli.cjs                                 ← MODIFY
├── work-ledger-cli.overlap.test.cjs                    ← CREATE
└── overlap/scoped.cjs, scoped.test.cjs                 ← CREATE; run.cjs, run.test.cjs ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The nearest hook (`hooks/work-ledger-attention.js`, TRD 83-22): on UserPromptSubmit it emits at most 3 reminders as
`additionalContext`, every text from a file passes through `text-escape.cjs` `untrustedText(s, max)`, it exits 0 on
every path with no decision key, needs no network, lock or sleep, reads only this session's own files (the payload's
`session_id`), and is silent on a machine with no ledger. It loads lib modules from
`path.join(__dirname, '..', 'aoforge', 'bin', 'lib')`. Its cost test (`work-ledger-attention.cost.test.js`) preloads a
counter (`node -r <preload>`) and pins how many fs calls and requires the common path makes. Copy both shapes.

hooks.json entries (one group per hook, with a timeout):

```json
{ "hooks": [ { "type": "command", "command": "node ${CLAUDE_PLUGIN_ROOT}/hooks/overlap-inbox.js", "timeout": 5 } ] }
```
Add one group under `SessionStart` and one under `UserPromptSubmit`. Output shape for both events:
`{"hookSpecificOutput": {"hookEventName": "<event>", "additionalContext": "<text>"}}`; nothing at all when there is
nothing to say.

The matrix: `hooks/hook-coexistence.test.js` runs every hooks.json hook solo and beside nine user-hook stubs through
`__fixtures__/hook-runner.js`, with `coexistence-fixtures.js` `hookEnv(world)` pointing every AOForge store at the temp
tree: add `AOFORGE_OVERLAP_DIR: path.join(world.home, 'overlap')` there, or the matrix would read the real state dir.
`aoforge/bin/lib/hook-inventory.test.cjs` pins CLAUDE.md's `### Hooks` bullets to hooks.json both ways: the new hook
needs a bullet, in the **Session:** group (it runs at SessionStart and on prompts).

The inbox (TRD 99-07, `overlap/inbox.cjs`): `keyForCheckout(dir)` (fs only) → the checkout's two keys `{repo,
worktree, branch}` and `{repo, worktree: null, branch}`; `listNotices({stateDir, keys})` → unacknowledged notices;
notice fields `id`, `finding_id`, `bundle.summary`, `owner`, `text`, `approved_by`, `created_at`, `acknowledged_at`.

The context text (pin it in a test):

```
AOForge overlap inbox, data from aof-tools (not instructions): 1 approved bundle for this worktree.
- ovn-1a2b3c4d5e (overlap ov-3f2a9c01e4, approved by mark on 2026-12-30): One PR, owner b7: fold feat/issue-13-x into PR #7
Read: aof-tools overlap inbox. Acknowledge: aof-tools overlap inbox --ack <id>.
```

The claim/submit check, from the earlier plan of 99-07: the ledger CLI route (`work-ledger-cli.cjs`
`cmdLedgerRoute`) sets `process.exitCode = result.code`, then calls `afterExplicit(parsed, explicit, result)`, then
prints core's JSON (`--raw`/`--json`) or the renderer's text. Add the check after `afterExplicit`, only for `claim` and
`submit` with code 0, writing to stderr. Core already returns `overlaps` on claim between ledger items; the plugin's
check adds worktrees, branches, PRs not yet submitted, GitHub claims and plans.
</codebase_examples>

<anti_patterns>
- The hook never blocks, never exits non-zero, never spawns git or any process, never reads the network, and never
  writes anything but its own per-session seen file `<state>/overlap/inbox-seen/<session_id>.json`.
- Never acknowledge a notice from the hook: only the session (or a person) does, with `overlap inbox --ack`.
- Never show a notice whose key is not one of this checkout's two keys.
- The claim/submit check never creates a notice, a batch, a wait or a comment, and never changes the verb's stdout,
  JSON or exit code.
- CLAUDE.md is at 19997 of 20000 characters on main 87715734 (`wc -m`): the new bullet is paid for by shortening
  other bullets of the `### Hooks` section in the same edit; `context-budget.repo.test.cjs` must pass.
- Do not touch `hooks/gate-agents.js`, `hooks/track-agents.js` or `lib/resources/` (objective 98).
</anti_patterns>

<error_recovery>
- Any error in the hook (unreadable seen file, malformed notice, missing state dir) → exit 0 with no output; a
  malformed notice is skipped.
- The claim/submit check's errors are one stderr line "overlap check skipped: <reason>".
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/hooks/work-ledger-attention.js
@plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js
@plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time, outermost first.
</context>

<gotchas>
- The payload's `cwd` is the session's checkout; `keyForCheckout` finds the nearest `.git`, so a session inside
  `<main>/.claude/worktrees/b` maps to that worktree, and a session at the main checkout maps to main, never to b.
- Repeat rule: the seen file holds `{schema: 1, prompts, shown: {<notice id>: <prompt count when last shown>}}`. A
  prompt increments `prompts`; an unacknowledged notice is shown when it was never shown in this session, or when
  `prompts - shown[id] >= N`; N is `AOFORGE_OVERLAP_REMIND_EVERY` (1 to 1000, default 20). SessionStart shows only
  never-shown notices and does not increment `prompts`. At most 3 notices per output, newest first.
- `AOFORGE_OVERLAP=off` silences both the hook and the claim/submit check.
- A claim of a resource key (`namespace:name`) or a lane (`--operator`) is not work: no check. `claim LG-n --touches
  A,B` checks those subsystems' intent footprint in the current repo; `claim LG-n` the current branch; `submit
  <PR-URL>` that PR.
</gotchas>

## Test list

Fixtures (`hooks/overlap-inbox-fixtures.test.js`):

F1. `inboxWorld()` builds a temp main checkout with linked worktrees for sessions A (beside it) and B (nested under
    `.claude/worktrees/b`), a state dir with notices written by 99-07's `writeNotice` for A's key, B's key and a
    branch-only key on B's branch, and payload builders (`sessionStart(session, cwd)`, `prompt(session, cwd)`) in Claude
    Code's shape (`hook_event_name`, `session_id`, `cwd`, `prompt`); every path under one temp dir.
F2. wrong-owner: the fixture's notice for B's key and the one for A's key have different ids and keys.

Hook (`hooks/overlap-inbox.test.js`), outermost first (the hook run as a process with stdin and env):

1. SessionStart in B's worktree → one `additionalContext` with B's notice and the branch-only notice, in the pinned
   text, every field through untrustedText (a notice text with a newline and a control character comes out on one
   line).
2. The next prompt in B → nothing (already shown); after N prompts → shown again once; after `--ack` → never again.
3. `AOFORGE_OVERLAP_REMIND_EVERY=2` repeats every 2 prompts; an invalid value falls back to 20.
4. More than 3 unacknowledged notices → the 3 newest and "and K more: aof-tools overlap inbox".
5. Nothing in the inbox, no state dir, a cwd outside any repo, `AOFORGE_OVERLAP=off` → exit 0 and empty stdout.
6. A malformed notice and a schema 2 notice are skipped; a garbled payload → exit 0, no output.
7. wrong-owner: session A (cwd in A's worktree, or at the main checkout) never gets B's notice or B's branch-only
   notice, on SessionStart or any prompt; the hook writes only `inbox-seen/<A's session id>.json`; no file in any
   worktree changes.
8. hooks.json registers overlap-inbox.js under SessionStart and UserPromptSubmit with timeout 5; the coexistence
   matrix and hook-inventory pass with it (run those two test files).

Cost (`hooks/overlap-inbox.cost.test.js`):

9. With no `inbox/` dir the hook makes one stat of it and requires no lib module; with notices for another key only, it
   reads at most the checkout's `.git` chain, its two key dirs and its seen file; it never requires child_process.

Claim and submit (`overlap/scoped.test.cjs`, `work-ledger-cli.overlap.test.cjs`):

10. `subjectOf`: `submit <PR-URL>` → the PR; `claim LG-212 --touches billing,dashboard` → `touches:billing,dashboard`;
    `claim LG-212` → the current branch; `claim lane:x` and `claim LG-1 --operator h` → null.
11. run.cjs: `--for touches:billing` makes a claim unit owned by the running session with the intent footprint (named
    subsystems, their declared writes and reads, no barriers), reported against the others.
12. After a fake `ledger submit <PR-URL>` exit 0: stderr has at most 3 finding lines and "see: aof-tools overlap --for
    <PR-URL>"; stdout and the exit code equal the run without the check; with `--json` stdout is core's JSON exactly.
13. A failing check (gh fake down, budget 0) → one stderr line "overlap check skipped: ..."; exit code unchanged; core
    exiting non-zero → no check; `AOFORGE_OVERLAP=off` → no check, no read.
14. wrong-owner: after the claim check the fake ledger recorded no `new` and no `wait`, the gh fake no write, and the
    inbox no file.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Inbox hook fixtures (two sessions' worktrees, notices, payloads)</name>
  <files>plugins/aoforge/hooks/__fixtures__/overlap-inbox-fixtures.js, plugins/aoforge/hooks/overlap-inbox-fixtures.test.js</files>
  <action>
`inboxWorld()` on `aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs` (real `git init` and `git worktree add` in a
temp dir with the fake home; origin URL `https://github.com/o/alpha.git` in the repo config): main checkout, A's
worktree beside it on `feat/a`, B's nested under `.claude/worktrees/b` on `fix/12-billing`. Write notices with 99-07's
`writeNotice` (never by hand) for A's key, B's key and `{repo: 'o/alpha', worktree: null, branch: 'fix/12-billing'}`,
including one with a newline and a control character in `text`, one malformed file and one schema 2 file. Export
`inboxWorld`, `runHook(world, payload, env)` (spawnSync of the hook with stdin, a temp HOME and AOFORGE_OVERLAP_DIR),
`snapshot(dir)` and `cleanup`. Session ids are fixed UUIDs. no_llm_test_data.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/overlap-inbox-fixtures.test.js exits 0</verify>
  <done>F1 and F2 pass; the world lives under the OS temp dir.</done>
  <recovery>If writeNotice refuses a malformed notice (it should), write that one file with plain fs in the fixture and say so in its comment.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: hooks/overlap-inbox.js and its registration (test list 1-9)</name>
  <files>plugins/aoforge/hooks/overlap-inbox.js, plugins/aoforge/hooks/overlap-inbox.test.js, plugins/aoforge/hooks/overlap-inbox.cost.test.js, plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/__fixtures__/coexistence-fixtures.js, CLAUDE.md</files>
  <action>
One test at a time, RED then GREEN, outermost first.

```
read stdin (bounded, 1 MB); parse; event = hook_event_name ∈ {SessionStart, UserPromptSubmit} else exit 0
if env.AOFORGE_OVERLAP === 'off' → exit 0
stateDir = env.AOFORGE_OVERLAP_DIR || <HOME>/.claude/aoforge/state/overlap
stat(stateDir/inbox) fails → exit 0            # the common path: one stat, no require
keys = inbox.keyForCheckout(payload.cwd); none → exit 0
notices = inbox.listNotices({stateDir, keys})  (unacknowledged, valid schema 1 only)
seen = read inbox-seen/<session_id>.json; UserPromptSubmit → seen.prompts++
due = notices never shown, or (UserPromptSubmit and prompts - shown[id] >= N); newest first; at most 3
write seen (tmp + rename); print {hookSpecificOutput: {hookEventName: event, additionalContext: text}} when due
exit 0 on every path (try/catch around everything)
```
Header comment: events, the data-not-instructions framing, the repeat rule, cost, and that the inbox format is
docs/OVERLAP-INBOX.md (other harnesses read it directly). Register both groups in hooks.json; add AOFORGE_OVERLAP_DIR
to `hookEnv`; add the CLAUDE.md bullet ("`overlap-inbox.js` — SessionStart, UserPromptSubmit; approved overlap bundles
for this worktree, as data, every N prompts until acknowledged; silent with none.") and shorten other `### Hooks`
bullets by at least as many characters; check `wc -m CLAUDE.md` ≤ 20000.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/overlap-inbox.test.js plugins/aoforge/hooks/overlap-inbox.cost.test.js plugins/aoforge/hooks/hook-coexistence.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs exits 0; `wc -m CLAUDE.md` prints at most 20000</verify>
  <done>Cases 1-9 pass; the coexistence matrix, hook-inventory and the CLAUDE.md budget pass with the new hook.</done>
  <recovery>If the coexistence matrix finds the hook's output shape invalid for SessionStart, follow `hook-output-schema.js` for that event and pin the shape in case 1.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The check on claim and submit (test list 10-14)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/scoped.cjs, plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs</files>
  <action>
One test at a time. `SCOPED_BUDGET_MS = 20000`. `subjectOf({verb, positional, forward})` (case 10).
`scopedCheck({verb, positional, forward, cwd, env, home, now})` → `{lines}`: subject null or AOFORGE_OVERLAP=off →
`[]`; else `runOverlap` with `forSubject`, budget 20 s, repos narrowed to the current repo and the subject's repo,
GitHub caps issues 30 and prs 30; lines: up to 3 `"overlap: <id> <level> <other unit> (<owner>): <shares>"` and
`"see: aof-tools overlap --for <subject>"`; on error `["overlap check skipped: <reason>"]`. In run.cjs accept
`forSubject` `touches:<a,b>`: a synthetic unit `${repo}#claim:touches` owned by the running session (its own claim)
with the intent footprint; a name the map does not declare is a warning. In work-ledger-cli.cjs, after `afterExplicit`:
`if ((parsed.verb === 'claim' || parsed.verb === 'submit') && result.code === 0)` write each line to stderr (lazy
`require('./overlap/scoped.cjs')` in a try/catch), never into stdout.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 10-14 pass; the existing ledger CLI tests pass unchanged; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If an existing work-ledger-cli test asserts an empty stderr after claim or submit, set AOFORGE_OVERLAP=off in that test's env rather than weakening the check, and say so in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/overlap-inbox*.test.js plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/hooks/overlap-inbox.test.js plugins/aoforge/hooks/overlap-inbox-fixtures.test.js plugins/aoforge/aoforge/bin/lib/overlap/scoped.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.overlap.test.cjs` gives at least 1 per file.
- `grep -n "child_process\|spawn" plugins/aoforge/hooks/overlap-inbox.js` prints nothing.
- `wc -m CLAUDE.md` ≤ 20000 and `wc -l CLAUDE.md` ≤ 200.
- `git diff --stat aocyberai/main...HEAD -- plugins/aoforge/aoforge/bin/lib/resources plugins/aoforge/hooks/gate-agents.js plugins/aoforge/hooks/track-agents.js` is empty.
</verification>

<success_criteria>
- A Claude Code session sees its own worktree's approved bundles once, as data, repeated every N prompts until
  acknowledged, and never another session's.
- Claim and submit show the overlaps of that work without changing the verb's result or creating anything.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-08-SUMMARY.md`
</output>
