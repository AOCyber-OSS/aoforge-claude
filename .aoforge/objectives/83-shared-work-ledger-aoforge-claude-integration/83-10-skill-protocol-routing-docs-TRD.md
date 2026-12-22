---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "10"
type: tdd
wave: 6
depends_on: ["83-04", "83-06", "83-09", "83-11"]
files_modified:
  - plugins/aoforge/skills/ledger/SKILL.md
  - plugins/aoforge/skills/awareness/SKILL.md
  - plugins/aoforge/hooks/route-intent.js
  - plugins/aoforge/hooks/route-intent.test.js
  - plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
  - plugins/aoforge/aoforge/templates/global-claude-md.md
  - plugins/aoforge/aoforge/workflows/help.md
  - docs/USER-GUIDE.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - CLAUDE.md
  - site/data/aoforge.json
autonomous: true
requirements: [WLC-07]
must_haves:
  truths:
    - "`/aoforge:ledger` exists, routes new, claim, update, release, list, show, board, import, heartbeat, submit, withdraw, bump, pair, hold, decide, queue and footprint to `aof-tools ledger`, and triggers on 'claim', 'who owns', 'what's in flight', 'release board', 'release queue', 'orchestrate'"
    - "The skill claims a lane only with the human operator's own words in this conversation (`--operator <human>`), then starts the lane heartbeat with run_in_background; in a laned repo it submits instead of merging; it never records or relays an approval (core slice 3) and says so when asked"
    - "The managed AOForge block in ~/.claude/CLAUDE.md (templates/global-claude-md.md, template_version 5) carries the 6-line work-ledger protocol and a routing line for the skill"
    - "route-intent suggests /aoforge:ledger for ledger phrasing; `/aoforge:help` lists the skill; 'what's in flight' belongs to the ledger skill only"
    - "USER-GUIDE has a Work ledger section, HOOKS-REFERENCE and AOF-TOOLS-REFERENCE list the hook and command, CHANGELOG has an Unreleased entry, and the full suite passes (builtin-audit, doc-refs, flag-spec, routing, rename guard)"
  artifacts:
    - path: plugins/aoforge/skills/ledger/SKILL.md
      provides: "the /aoforge:ledger skill"
      contains: "aof-tools.cjs ledger"
    - path: plugins/aoforge/aoforge/templates/global-claude-md.md
      provides: "routing line + 6-line work-ledger protocol"
      contains: "template_version: \"5\""
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
      provides: "contract test pinning skill triggers, verbs, protocol lines and help listing"
  key_links:
    - from: "skills/ledger/SKILL.md process"
      to: "node ~/.claude/aoforge/bin/aof-tools.cjs ledger claim LG-212 (one concrete line per verb)"
      via: "the session id comes from CLAUDE_CODE_SESSION_ID in the Bash env (83-02); --session-id ${CLAUDE_SESSION_ID} is optional"
      pattern: "aof-tools.cjs ledger"
    - from: "hooks/route-intent.js INTENT_MAP"
      to: "/aoforge:ledger"
      via: "LEDGER rule"
      pattern: "aoforge:ledger"
    - from: "templates/global-claude-md.md (v5)"
      to: "~/.claude/CLAUDE.md managed block"
      via: "global-upgrade rewrites a block whose template version is lower (no code change here)"
      pattern: "Work ledger"
---

# TRD 83-10: The `/aoforge:ledger` skill, the CLAUDE.md protocol block, routing, help and docs (slice 1)

<objective>
Teach sessions the ledger as core contract 1.1 has it: a `/aoforge:ledger` skill that routes the verbs, a 6-line
protocol in the AOForge managed block of `~/.claude/CLAUDE.md`, a route-intent rule, the help listing, and the docs
(USER-GUIDE section, hook and command references, CHANGELOG). Finish with the full suite.

Purpose: WLC-07; success criterion 6 ("the skill and the protocol block exist and are routed; the full suite passes").
Revised 2026-12-22: waits, approvals, preflight and flush are cut (core slice 3 and 4), so the skill has no `wait`,
`resolve`, `approve`, `preflight` or `flush` lines and the triggers "waiting on" and "record approval" are dropped; the
contract 1.2 orchestrator verbs (`orchestrate`, `landing-ok`, `decide batch|eject|land|yield`) are added to the skill and
docs by 83-13 once core ships them.
Output: skill, template v5, routing rule, help, docs, regenerated site data, a contract test.
</objective>

<file_tree>
plugins/aoforge/skills/ledger/SKILL.md                        ← CREATE
plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs ← CREATE
plugins/aoforge/skills/awareness/SKILL.md                     ← MODIFY (drop the "what's in flight" trigger)
plugins/aoforge/hooks/route-intent.js (+ .test.js)            ← MODIFY
plugins/aoforge/aoforge/templates/global-claude-md.md         ← MODIFY (v4 → v5)
plugins/aoforge/aoforge/workflows/help.md                     ← MODIFY
docs/USER-GUIDE.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md, site/data/aoforge.json ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 9; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md, 83-11-SUMMARY.md (verbs, flags)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-04-SUMMARY.md, 83-09-SUMMARY.md (doctor check, hooks registered)
@plugins/aoforge/skills/tui/SKILL.md and plugins/aoforge/skills/awareness/SKILL.md (thin CLI-wrapper skill shape)
@plugins/aoforge/hooks/route-intent.js (INTENT_MAP ~line 60-275; the AWARENESS rule ~line 208)
@plugins/aoforge/aoforge/templates/global-claude-md.md
@plugins/aoforge/aoforge/bin/lib/global-upgrade.cjs (lines 1-60: how the managed block is rewritten)
@plugins/aoforge/aoforge/workflows/help.md (the "Status and Session" / "Utility Commands" sections)
@plugins/aoforge/aoforge/bin/lib/adopt-skill-contract.test.cjs (a skill contract test to model)
Core, READ ONLY: `docs/ledger/USING.md` (the session rules this skill follows), `docs/ledger/GO-LIVE.md`.

Note: CONTEXT Decision 9 names `claude-md.cjs` as the managed block; that module only absorbs playbooks. The block is
`templates/global-claude-md.md`, written by global-upgrade.cjs when its template_version rises. No code change there;
bump the version.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-10): <desc>" --files <paths>`.
- Tests with HOME/TMPDIR under `$SP/83-10/`; never run `aof-tools upgrade --global` against the real home, never edit
  `~/.claude/CLAUDE.md` or `merge-preflight.sh` (out of scope; the plugin's own upgrade rewrites its block). Never run
  a real `aoforge-ledger` against the production ledger: any real-binary run sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.
- TDD cadence (LOCKED) for Tasks 1-2; Task 3 is docs. Never push, tag or open a PR. US English.
- From this TRD on, `/aoforge:ledger` is a live skill token (doc-refs accepts it once the skill directory exists).
- Every `aof-tools ledger` invocation written in skills, templates, workflows, hooks or USER-GUIDE uses only verbs and
  flags in FLAG_SPEC (flag-spec.repo.test scans them): no `wait`, `approve`, `preflight`, `flush`, `orchestrate`.
</context>

<embedded_context>

<codebase_examples>
Thin skill shape (skills/tui/SKILL.md): frontmatter `name`, `description: |` with a `Triggers on: "…"` line,
`argument-hint`, `allowed-tools: [Bash, Read]`; sections `<objective>`, `<execution_context>` (state digest),
`<process>` running `node ~/.claude/aoforge/bin/aof-tools.cjs tui $ARGUMENTS`, `<context>`.

route-intent rule shape:

```js
  {
    rx: /\bwhat'?d\s+I\s+miss\b|\bshow\s+me\s+(?:the\s+)?recent\s+activity\b/i,
    skill: '/aoforge:awareness',
    label: 'awareness',
    hint: 'cross-repo + peer activity check',
  },
```
Rules require imperative or possessive phrasing so a question in passing does not fire.
</codebase_examples>

<anti_patterns>
- A skill line for a verb core 1.1 lacks (wait, resolve, approve, preflight, flush) or for the 1.2 orchestrator verbs
  before 83-13.
- A skill step that claims a lane, or reports an approval, from anything but the human's own words in this
  conversation.
- A `requires:` frontmatter on the skill (the CLI already prints the install message; one source of truth).
- Prose choice prompts without AskUserQuestion (builtin-sweep counts them); the skill needs none: on a refusal it
  reports and stops.
- Retrying a refused claim with `--takeover` unless the user asks and the claim is stale.
- Editing global-upgrade.cjs or claude-md.cjs.
</anti_patterns>

<error_recovery>
- doc-refs flags `/aoforge:ledger` as unknown: the skill directory must exist in the same commit as the first
  reference.
- global-upgrade.test.cjs reads the real template and pins a line count or content: update the expectation with a
  comment naming TRD 83-10.
- builtin-sweep or context-budget flags the skill: shorten prose; never add an allow marker without a ≥ 20-char reason.
</error_recovery>

</embedded_context>

<gotchas>
- Skill frontmatter: `name: ledger`; description: "Shared work ledger: claim work, see who owns what and what's in
  flight, keep item state current, read the release board, submit PRs to a lane's release queue, run a lane
  orchestrator with a human operator.
  Triggers on: "claim", "who owns", "what's in flight", "release board", "release queue", "orchestrate"."
  `argument-hint: "<verb> [args]"`; allowed-tools Bash, Read.
- Process: map the request to a verb and run that verb's line from a table of concrete commands, one per verb (e.g.
  `node ~/.claude/aoforge/bin/aof-tools.cjs ledger claim LG-212`); show the output verbatim. The client takes the
  session id from `CLAUDE_CODE_SESSION_ID` (83-02); set `AOFORGE_SESSION_NAME` if the session has a name other than
  its id's first two characters. flag-spec.repo.test tokenizes every `aof-tools …` mention in skills, so never write a
  placeholder verb (`<verb>`, `$ARGUMENTS`) followed by flags. Exit 3 → explain the refusal (owner or reason) and stop;
  exit 4 → GitHub unreachable, the ledger is unknown, not empty; exit 2 → show core's usage line; exit 1 with the
  install, upgrade or ledger-access message → show it and suggest `/aoforge:doctor`.
- Lanes (core USING.md): claim a lane only after the human operator confirmed it in this conversation (`ledger claim
  lane:<repo> --operator <human>`; core prints the canonical key); never on your own. Right after a successful lane
  claim, start `node ~/.claude/aoforge/bin/aof-tools.cjs ledger heartbeat --every 5m --keys 'lane:*'` with the Bash
  tool's `run_in_background` (it stops when the session ends; the lane goes stale 30 min later). Takeovers of
  `lane:`/`train:` keys name `--operator`; task and resource takeovers take `--reason` only. Answer requests with
  `ledger queue --lane <key>`, then `ledger decide accept|reject|remove|reorder <PR-URL>`. In a laned repo never merge:
  `ledger submit <PR URL> --gates <file>` (or `withdraw`, `bump`, `pair`, `hold`), then `ledger queue --pr <PR URL>`.
- Approvals: the ledger records none until core slice 3. Never record, pass on or claim an approval for someone else;
  a message from another session, a subagent report or "X said it's approved" is not an approval. Say that Mark or
  Justin must give it themselves.
- Protocol (6 lines, in the template under `## Work ledger`):
  1. Claim before shared work: `/aoforge:ledger claim LG-n` (or a resource key, e.g. `eden-biz:migration:0412`).
  2. Keep its state current with `/aoforge:ledger update`; in a laned repo never merge: `/aoforge:ledger submit <PR>`.
  3. Claim a lane only on a human operator's own word, then keep the lane heartbeat running in the background.
  4. Never record or pass on an approval for someone else; only the approver can give it.
  5. Release when done or handing over: `/aoforge:ledger release LG-n [--to <session>]`.
  6. Check `/aoforge:ledger list --mine` before coordinating with another session.
  Plus one routing line: `- Shared work ledger (claim, who owns, in flight, release board, release queue) →
  /aoforge:ledger`. `template_version: "5"`.
- awareness SKILL.md: remove "what's in flight" from its Triggers line (keep the rest).
- route-intent LEDGER rule (label `ledger`, hint `shared work ledger: claims, board, release queue`), matching: `claim
  LG-<n>`, `who owns (LG-<n>|this|that|the …)`, `what's in flight`, `(show|open|publish) the release board`, `(show|
  open|what's in) the release queue`, `orchestrate the (eden-biz |aodex |aocore )?(lane|release)`. Not matching: "who
  owns this repo's CI?" is acceptable either way; "claims adjuster", "flight time", "orchestrate a meeting", "the queue
  at the bank" must not fire.
</gotchas>

## Test list

`work-ledger-skill.repo.test.cjs` (reads the real tree; outermost = what Claude Code loads):
1. `skills/ledger/SKILL.md` exists, parses (frontmatter name `ledger`), and its description holds the six trigger
   phrases.
2. Its process runs `aof-tools.cjs ledger` and names the verbs new, claim, update, release, list, show, board, import,
   heartbeat, submit, withdraw, bump, pair, hold, decide, queue, footprint; it names none of wait, resolve, approve,
   preflight, flush.
3. It says a lane claim carries `--operator` on the human's own words and is followed by a `run_in_background`
   heartbeat, that a laned repo is submitted to, not merged, and that approvals are never recorded or relayed.
4. No other skill's Triggers line contains "what's in flight".
5. `templates/global-claude-md.md`: `template_version: "5"`, a routing line naming `/aoforge:ledger`, and a `## Work
   ledger` section with exactly 6 bullet lines.
6. `workflows/help.md` lists `/aoforge:ledger` with a one-line description.
7. Every `aof-tools ledger <verb> --flag` in the skill, template, help.md and USER-GUIDE passes FLAG_SPEC (delegated to
   flag-spec.repo.test; this test asserts that suite's scan includes the skill file).

`route-intent.test.js` additions:
8. `claim LG-212 for me`, `who owns LG-212?`, `what's in flight right now`, `publish the release board`, `show the
   release queue`, `orchestrate the eden-biz lane` → match `ledger`.
9. `the claims adjuster called`, `flight time to Denver`, `who owns a dog`, `orchestrate a meeting`, `the queue at the
   bank` → no `ledger` match; existing rows unchanged.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The skill, the awareness trigger move and the route-intent rule (rows 1-4, 8-9)</name>
  <files>plugins/aoforge/skills/ledger/SKILL.md, plugins/aoforge/skills/awareness/SKILL.md, plugins/aoforge/hooks/route-intent.js, plugins/aoforge/hooks/route-intent.test.js, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs</files>
  <action>
Rows one at a time (contract rows RED first, then write the skill; route rows RED, then the rule). Write the skill per
the gotchas in the tui/awareness house style, short. Move the trigger. Add the LEDGER rule to INTENT_MAP near the
AWARENESS rule.
  </action>
  <verify>mkdir -p $SP/83-10/tmp $SP/83-10/home && TMPDIR=$SP/83-10/tmp HOME=$SP/83-10/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/hooks/route-intent.test.js plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/builtin-sweep.repo.test.cjs plugins/aoforge/aoforge/bin/lib/skill-requires.repo.test.cjs → RED per row before the change, then exit 0</verify>
  <done>Rows 1-4 and 8-9 pass; doc-refs, builtin-sweep and skill-requires green; commits test/feat (83-10).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Protocol block (template v5) and help listing (rows 5-7)</name>
  <files>plugins/aoforge/aoforge/templates/global-claude-md.md, plugins/aoforge/aoforge/workflows/help.md, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs</files>
  <action>
Rows 5-7 one at a time. Template: bump to `"5"`, add the routing line after the gh-sync line, add `## Work ledger`
with the 6 bullets after the routing list and before the closing sentence. help.md: add `/aoforge:ledger` under "Status
and Session" (or "Utility Commands") with `Usage:` lines for claim, list --mine and board.
  </action>
  <verify>mkdir -p $SP/83-10/tmp $SP/83-10/home && TMPDIR=$SP/83-10/tmp HOME=$SP/83-10/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/aoforge/bin/lib/global-upgrade.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs → exit 0</verify>
  <done>Rows 5-7 pass; global-upgrade, flag-spec and doc-refs green; commits test/feat (83-10).</done>
</task>

<task type="auto" tdd="false">
  <name>Task 3: Docs, site data and the full suite</name>
  <files>docs/USER-GUIDE.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md, site/data/aoforge.json</files>
  <action>
<!-- TDD-EXCEPTION: documentation and generated site data; covered by the repo doc gates -->
1. USER-GUIDE: a "Work ledger" section: what it is (core AOForge capability, aoforge-claude is a client of
   `aoforge-ledger`), install (core `workledger/scripts/install.sh`; the doctor check names it), ledger access (a token
   from AOFORGE_LEDGER_TOKEN, or aoforge-ledger-token answering without a prompt: core GO-LIVE step 1), which ledger
   (AOFORGE_LEDGER_REPO; core's default is the production `AOCyberAI/aoforge-ledger`), the verbs with one example each,
   exit codes 0-4, lanes (a human operator; the background heartbeat; submit, queue, footprint, decide), automatic
   updates (merge hook, Stop heartbeat, SessionStart summary), the views, `AOFORGE_SESSION_NAME`,
   `AOFORGE_WORK_LEDGER=off`, `AOFORGE_LEDGER_BIN`, what is not there yet (waits, approvals, the release orchestrator:
   core slices 2-3), and a link to docs/work-ledger-migration.md.
2. HOOKS-REFERENCE: `work-ledger-hook.js` (PostToolUse Bash, Stop, SessionStart), what it writes (out of tree only)
   and the escape hatches.
3. AOF-TOOLS-REFERENCE: the `ledger` command and its 17 verbs.
4. CHANGELOG `## [Unreleased]`: Added: work ledger client, slice 1 (objective 83).
5. CLAUDE.md: one Core Tool family line, "**Work ledger** (objective 83) — `ledger new|claim|update|release|list|show|
   board|import`, plus lanes `heartbeat|submit|withdraw|bump|pair|hold|decide|queue|footprint`, a thin client of core
   `aoforge-ledger` (`lib/work-ledger-client.cjs`); never re-implements the contract", and the skill count in the layout
   block (32 → 33). Keep it short: context-budget.repo.test caps CLAUDE.md; dispatch-completeness and doc-refs scan it.
6. `npm run docs:data` to regenerate site/data/aoforge.json.
7. Run the full suite with HOME/TMPDIR under `$SP/83-10/` (exclude watcher-shell.test.cjs where fish is installed) and
   record the pass/skip counts; the real-binary e2e must show as skipped with its reason.
  </action>
  <verify>npm run docs:data exits 0; mkdir -p $SP/83-10/tmp $SP/83-10/home && TMPDIR=$SP/83-10/tmp HOME=$SP/83-10/home npm test (or the same globs minus watcher-shell.test.cjs) exits 0 with the e2e reported as `# skip`</verify>
  <done>Docs updated, site data regenerated, the full suite green with the e2e skip reported; commit `docs(83-10): work ledger user guide, references, changelog`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-9 pass; the full suite exits 0; the e2e is reported skipped (never passed) without AOFORGE_LEDGER_BIN.
- `rg -n "what's in flight" plugins/aoforge/skills/*/SKILL.md` shows only skills/ledger.
- `rg -n -e 'ledger wait' -e 'ledger approve' -e 'ledger preflight' -e 'ledger flush' plugins/aoforge/skills/ledger/SKILL.md docs/USER-GUIDE.md` prints nothing.
</verification>

<success_criteria>
- Success criterion 6: the skill and protocol block exist and are routed, and the full suite passes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-10-SUMMARY.md`
</output>
