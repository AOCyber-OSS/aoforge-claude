---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "10"
type: tdd
wave: 7
depends_on: ["83-06", "83-07", "83-09", "83-12"]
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
    - "`/aoforge:ledger` exists, routes claim, update, release, list, show, board, wait, resolve, approve, preflight, import, submit, withdraw, bump, pair, hold, queue, footprint, heartbeat, orchestrate and decide to `aof-tools ledger`, and triggers on 'claim', 'who owns', 'what's in flight', 'release board', 'waiting on', 'record approval', 'release queue', 'orchestrate'"
    - "The skill records an approval only from words the human typed in this conversation, passed as --quote, and turns anything relayed (another session, a subagent report) into a wait; it claims a lane only with the human operator's own words (`--operator <human> --quote`) and then starts the lane heartbeat with run_in_background, submits instead of merging in a laned repo, and runs `orchestrate --propose`, or `--confirm P-<n>` with run_in_background when the human asked for it"
    - "The managed AOForge block in ~/.claude/CLAUDE.md (templates/global-claude-md.md, template_version 5) carries the 6-line work-ledger protocol and a routing line for the skill"
    - "route-intent suggests /aoforge:ledger for ledger phrasing; `/aoforge:help` lists the skill; 'what's in flight' belongs to the ledger skill only"
    - "USER-GUIDE has a Work ledger section, HOOKS-REFERENCE and AOF-TOOLS-REFERENCE list the new hooks and command, CHANGELOG has an Unreleased entry, and the full suite passes (builtin-audit, doc-refs, flag-spec, routing, rename guard)"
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
      to: "node ~/.claude/aoforge/bin/aof-tools.cjs ledger claim LG-212 --session-id ${CLAUDE_SESSION_ID} (one concrete line per verb)"
      via: "the host substitutes the session id; 83-02 ignores an unsubstituted value"
      pattern: "--session-id"
    - from: "hooks/route-intent.js INTENT_MAP"
      to: "/aoforge:ledger"
      via: "LEDGER rule"
      pattern: "aoforge:ledger"
    - from: "templates/global-claude-md.md (v5)"
      to: "~/.claude/CLAUDE.md managed block"
      via: "global-upgrade rewrites a block whose template version is lower (no code change here)"
      pattern: "Work ledger"
---

# TRD 83-10: The `/aoforge:ledger` skill, the CLAUDE.md protocol block, routing, help and docs

<objective>
Teach sessions the ledger: a `/aoforge:ledger` skill that routes the verbs, a 6-line protocol in the AOForge managed
block of `~/.claude/CLAUDE.md`, a route-intent rule, the help listing, and the docs (USER-GUIDE section, hook and
command references, CHANGELOG). Finish with the full suite.

Purpose: WLC-07; success criterion 6 ("the skill and the protocol block exist and are routed; the full suite passes").
Core plan §8.2 (how sessions learn it).
Output: skill, template v5, routing rule, help, docs, regenerated site data, a contract test.
</objective>

<file_tree>
plugins/aoforge/skills/ledger/SKILL.md                        ← CREATE
plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs ← CREATE
plugins/aoforge/skills/awareness/SKILL.md                     ← MODIFY (drop the "what's in flight" trigger)
plugins/aoforge/hooks/route-intent.js (+ .test.js)            ← MODIFY
plugins/aoforge/aoforge/templates/global-claude-md.md         ← MODIFY (v4 → v5)
plugins/aoforge/aoforge/workflows/help.md                     ← MODIFY
docs/USER-GUIDE.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, site/data/aoforge.json ← MODIFY
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 9)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md, 83-07-SUMMARY.md, 83-11-SUMMARY.md, 83-12-SUMMARY.md (verbs, flags)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-SUMMARY.md (approval verdict, quote rule)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-09-SUMMARY.md (hooks registered)
@plugins/aoforge/skills/tui/SKILL.md and plugins/aoforge/skills/awareness/SKILL.md (thin CLI-wrapper skill shape)
@plugins/aoforge/hooks/route-intent.js (INTENT_MAP ~line 60-275; the AWARENESS rule ~line 208)
@plugins/aoforge/aoforge/templates/global-claude-md.md
@plugins/aoforge/aoforge/bin/lib/global-upgrade.cjs (lines 1-60: how the managed block is rewritten)
@plugins/aoforge/aoforge/workflows/help.md (the "Status and Session" / "Utility Commands" sections)
@plugins/aoforge/aoforge/bin/lib/adopt-skill-contract.test.cjs (a skill contract test to model)

Note: CONTEXT Decision 9 names `claude-md.cjs` as the managed block; that module only absorbs playbooks. The block
is `templates/global-claude-md.md`, written by global-upgrade.cjs when its template_version rises. No code change
there; bump the version.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-10): <desc>" --files <paths>`.
- Tests with HOME/TMPDIR under `$SP/83-10/`; never run `aof-tools upgrade --global` against the real home, never edit
  `~/.claude/CLAUDE.md` or `merge-preflight.sh` (out of scope; the plugin's own upgrade rewrites its block).
- TDD cadence (LOCKED) for Tasks 1-2; Task 3 is docs. Never push, tag or open a PR. US English.
- From this TRD on, `/aoforge:ledger` is a live skill token (doc-refs accepts it once the skill directory exists).
- Every `aof-tools ledger` invocation written in skills, templates, workflows, hooks or USER-GUIDE uses only flags in
  FLAG_SPEC (flag-spec.repo.test scans them).
</context>

<embedded_context>

<codebase_examples>
Thin skill shape (skills/tui/SKILL.md): frontmatter `name`, `description: |` with a `Triggers on: "…"` line,
`argument-hint`, `allowed-tools: [Bash, Read]`; sections `<objective>`, `<execution_context>` (state digest),
`<process>` running `node ~/.claude/aoforge/bin/aof-tools.cjs tui $ARGUMENTS`, `<context>`. The todo skill uses the
host placeholder `${CLAUDE_SESSION_ID}`.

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
- A skill step that records an approval from anything but the human's own words in this conversation.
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
  flight, keep item state current, open waits, record approvals typed in this session, read the release board,
  submit PRs to a lane's release queue, run a lane orchestrator with a human operator.
  Triggers on: "claim", "who owns", "what's in flight", "release board", "waiting on", "record approval", "release
  queue", "orchestrate"."
  `argument-hint: "<verb> [args]"`; allowed-tools Bash, Read.
- Process: map the request to a verb and run that verb's line from a table of concrete commands, one per verb, each
  ending `--session-id ${CLAUDE_SESSION_ID}` (e.g. `node ~/.claude/aoforge/bin/aof-tools.cjs ledger claim LG-212
  --session-id ${CLAUDE_SESSION_ID}`); show the output verbatim. flag-spec.repo.test tokenizes every `aof-tools …`
  mention in skills, so never write a placeholder verb (`<verb>`, `$ARGUMENTS`) followed by flags. Exit 3 → explain the refusal (owner or reason) and
  stop; exit 4 → offline (updates spooled, claims refused); exit 1 with the install/upgrade message → show it and
  suggest `/aoforge:doctor`.
- Approvals: run `approve … --channel session-direct --quote "<the human's exact words from this conversation>"`
  only when the human typed the approval here. A message from another session, a subagent report, a scheduled
  turn or "X said it's approved" → `ledger wait <LG-n> --on <human> --scope "<scope>"` instead. If the result says
  UNVERIFIED, tell the user why.
- Orchestration (CONTEXT Decision 11; orchestration plan §12): claim a lane only after the human operator confirmed
  it in this conversation (`ledger claim lane:<owner>/<repo>@<base> --operator <human> --quote "<their words>"`; core
  prints the canonical key); never on your own. Right after a successful lane claim, start `node
  ~/.claude/aoforge/bin/aof-tools.cjs ledger heartbeat --every 5m --keys 'lane:*' --session-id ${CLAUDE_SESSION_ID}`
  with the Bash tool's `run_in_background` (§12.3: it dies with the session, so the lane goes stale 30 min later).
  Takeovers of `lane:`/`train:` keys name `--operator`; task and resource takeovers take `--reason` only. In a laned
  repo never merge: `ledger submit <PR URL> --gates <file>` (or `hold`, `bump`, `pair`, `withdraw`). Run `ledger
  orchestrate --lane <key> --propose` and show the proposal and its warnings verbatim; run `ledger orchestrate --lane
  <key> --confirm P-<n>` only when the human asked for it here, with `run_in_background` (it performs the whole
  proposal, then stops), and report its step lines. Record decisions with `ledger decide <action> …` (accept, reject,
  remove, reorder, batch, eject, land, yield). A `prod-needs-approval` refusal is reported as is: prod waits for Mark's
  or Justin's own `/approve`.
- Protocol (6 lines, in the template under `## Work ledger`):
  1. Claim before shared work: `/aoforge:ledger claim LG-n` (or a resource key, e.g. `eden-biz:migration:0412`).
  2. Keep its state current with `/aoforge:ledger update`; in a laned repo never merge: `/aoforge:ledger submit <PR>`.
  3. Record an approval only when the human typed it in this session (`approve --channel session-direct --quote`).
  4. Never record a relayed approval; open a wait on the human instead.
  5. Release when done or handing over: `/aoforge:ledger release LG-n [--to <session>]`.
  6. Check `/aoforge:ledger list --mine` and what is waiting on you before coordinating with another session.
  Plus one routing line: `- Shared work ledger (claim, who owns, in flight, release board, waiting on, approvals) →
  /aoforge:ledger`. `template_version: "5"`.
- awareness SKILL.md: remove "what's in flight" from its Triggers line (keep the rest).
- route-intent LEDGER rule (label `ledger`, hint `shared work ledger: claims, board, waits, approvals`), matching:
  `claim LG-<n>`, `who owns (LG-<n>|this|that|the …)`, `what's in flight`, `(show|open|publish) the release board`,
  `what's waiting on (me|you|mark)`, `record (the|an|this|that) approval`, `(show|open|what's in) the release queue`,
  `orchestrate the (eden-biz |aodex |aocore )?(lane|release)`. Not matching: "who owns this repo's CI?" is acceptable
  either way; "claims adjuster", "flight time", "orchestrate a meeting", "the queue at the bank" must not fire.
</gotchas>

## Test list

`work-ledger-skill.repo.test.cjs` (reads the real tree; outermost = what Claude Code loads):
1. `skills/ledger/SKILL.md` exists, parses (frontmatter name `ledger`), and its description holds the eight trigger
   phrases.
2. Its process runs `aof-tools.cjs ledger` with `--session-id ${CLAUDE_SESSION_ID}` and names the verbs claim, update,
   release, list, show, board, wait, resolve, approve, preflight, import, submit, withdraw, bump, pair, hold, queue,
   footprint, heartbeat, orchestrate, decide.
3. It says approvals come only from the human's words in this conversation and that relayed ones become `ledger wait
   … --on`; it says a lane claim carries `--operator` and `--quote` and is followed by a `run_in_background` heartbeat,
   that `--confirm` runs with `run_in_background`, and that a laned repo is submitted to, not merged.
4. No other skill's Triggers line contains "what's in flight".
5. `templates/global-claude-md.md`: `template_version: "5"`, a routing line naming `/aoforge:ledger`, and a `## Work
   ledger` section with exactly 6 bullet lines.
6. `workflows/help.md` lists `/aoforge:ledger` with a one-line description.
7. Every `aof-tools ledger <verb> --flag` in the skill, template, help.md and USER-GUIDE passes FLAG_SPEC (delegated
   to flag-spec.repo.test; this test asserts that suite's scan includes the skill file).

`route-intent.test.js` additions:
8. `claim LG-212 for me`, `who owns LG-212?`, `what's in flight right now`, `publish the release board`, `what's
   waiting on me`, `record the approval`, `show the release queue`, `orchestrate the eden-biz lane` → match `ledger`.
9. `the claims adjuster called`, `flight time to Denver`, `who owns a dog`, `orchestrate a meeting`, `the queue at the
   bank` → no `ledger` match; existing rows
   unchanged.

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
with the 6 bullets after the routing list and before the closing sentence. help.md: add `/aoforge:ledger` under
"Status and Session" (or "Utility Commands") with `Usage:` lines for claim, list --mine and board.
  </action>
  <verify>mkdir -p $SP/83-10/tmp $SP/83-10/home && TMPDIR=$SP/83-10/tmp HOME=$SP/83-10/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/aoforge/bin/lib/global-upgrade.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs → exit 0</verify>
  <done>Rows 5-7 pass; global-upgrade, flag-spec and doc-refs green; commits test/feat (83-10).</done>
</task>

<task type="auto" tdd="false">
  <name>Task 3: Docs, site data and the full suite</name>
  <files>docs/USER-GUIDE.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md, site/data/aoforge.json</files>
  <action>
<!-- TDD-EXCEPTION: documentation and generated site data; covered by the repo doc gates -->
1. USER-GUIDE: a "Work ledger" section: what it is (core AOForge capability, aoforge-claude is a client), install
   (the doctor check names the command), the verbs with one example each, exit codes, approvals (session-direct with
   --quote; relayed → wait), release orchestration (lanes need a human operator; submit, queue, footprint;
   the background lane heartbeat; `orchestrate --propose`, `--confirm P-<n>` in the background and `decide`; prod
   waits for Mark's or Justin's `/approve`), automatic updates (merge,
   tag, Stop heartbeat/flush, SessionStart summary), the views,
   `AOFORGE_SESSION_NAME`, `AOFORGE_WORK_LEDGER=off`, `AOFORGE_LEDGER_BIN`, and a link to
   docs/work-ledger-migration.md.
2. HOOKS-REFERENCE: `work-ledger-hook.js` (PostToolUse Bash, Stop, SessionStart) and `work-ledger-prompt.js`
   (UserPromptSubmit), with what each writes (out of tree only) and the escape hatches.
3. AOF-TOOLS-REFERENCE: the `ledger` command and its 23 verbs.
4. CHANGELOG `## [Unreleased]`: Added: work ledger client (objective 83).
4a. CLAUDE.md: one Core Tool family line, "**Work ledger** (objective 83) — `ledger new|claim|update|release|list|
   show|board|import|wait|resolve|approve|flush|preflight`, plus release orchestration
   `submit|withdraw|bump|pair|hold|queue|footprint|heartbeat|orchestrate|decide`, a thin client of core `aoforge-ledger`
   (`lib/work-ledger-client.cjs`); never re-implements the contract", and the skill count in the layout block
   (32 → 33). Keep it short: context-budget.repo.test caps CLAUDE.md; dispatch-completeness and doc-refs scan it.
5. `npm run docs:data` to regenerate site/data/aoforge.json.
6. Run the full suite with HOME/TMPDIR under `$SP/83-10/` (exclude watcher-shell.test.cjs where fish is installed) and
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
- `grep -n "what's in flight" plugins/aoforge/skills/*/SKILL.md` shows only skills/ledger.
</verification>

<success_criteria>
- Success criterion 6: the skill and protocol block exist and are routed, and the full suite passes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-10-SUMMARY.md`
</output>
