---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "13"
type: tdd
wave: 8
depends_on: ["83-10", "83-12"]
core_depends_on: ["AOCyberAI/aoforge objective 3 through 03-13 (via 83-12)"]
files_modified:
  - plugins/aoforge/skills/ledger/SKILL.md
  - plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
  - docs/USER-GUIDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - CLAUDE.md
  - site/data/aoforge.json
autonomous: true
requirements: [WLC-07, WLC-10]
must_haves:
  truths:
    - "`/aoforge:ledger` routes `orchestrate --propose|--confirm|--check`, `landing-ok` and `decide batch|eject|land|yield|unhold|unpair` to `aof-tools ledger`"
    - "The skill runs `orchestrate --confirm P-<n>` only when the human asked for it in this conversation, with run_in_background, and shows the proposal and its warnings verbatim before that"
    - "The skill records a landing OK (`landing-ok … --human <h>`) only when that human typed the OK in this conversation; an OK relayed from another session or a subagent is never recorded, and the skill says the OK is recorded unverified"
    - "USER-GUIDE, AOF-TOOLS-REFERENCE, CLAUDE.md and CHANGELOG describe the release orchestrator verbs; the full suite passes"
  artifacts:
    - path: plugins/aoforge/skills/ledger/SKILL.md
      provides: "the slice-2 lines of the /aoforge:ledger skill"
      contains: "landing-ok"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
      provides: "contract rows for the slice-2 verbs and rules"
  key_links:
    - from: "skills/ledger/SKILL.md process"
      to: "node ~/.claude/aoforge/bin/aof-tools.cjs ledger orchestrate --lane lane:eden-biz --propose"
      via: "one concrete line per verb; flag-spec.repo.test scans it"
      pattern: "orchestrate --lane"
---

# TRD 83-13: The `/aoforge:ledger` skill and docs for the release orchestrator (slice 2)

<objective>
Extend the `/aoforge:ledger` skill and the docs with the contract 1.2 orchestrator verbs that 83-12 wrapped:
`orchestrate --propose|--confirm|--check`, `landing-ok` and `decide batch|eject|land|yield|unhold|unpair`, with the
human-in-the-loop rules that go with them. Finish with the full suite.

Purpose: WLC-07 and WLC-10 for slice 2. Added 2026-12-22 (83-CONTEXT "Revision 2026-12-22"): 83-12 waits on core
objective 3, so its skill and doc lines are split out of 83-10 and land here, after 83-12; 83-10 ships the slice-1
skill now.
Output: skill lines, contract rows, docs, regenerated site data.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 9, 11; D-RO-4, D-RO-5; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-12-SUMMARY.md (verbs, flags, refusal strings)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-10-SUMMARY.md (skill layout, contract test)
@plugins/aoforge/skills/ledger/SKILL.md
@plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
Core, READ ONLY: `workledger/contract/protocol.md` (contract 1.2 §4: orchestrate, landing-ok, decide), core objective 3
`OBJECTIVE.md` ("Decisions from Mark": landing needs Mark's OK per batch; the OK is recorded `verified: false`).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-13): <desc>" --files <paths>`.
- Tests with HOME/TMPDIR under `$SP/83-13/`; never a real `aoforge-ledger` against the production ledger (a real run
  sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`); never land anything on a product repo.
- TDD cadence (LOCKED) for Task 1; Task 2 is docs. Never push, tag or open a PR. US English.
- Every `aof-tools ledger` invocation written in the skill and USER-GUIDE uses only verbs and flags in FLAG_SPEC.
</context>

<embedded_context>

<codebase_examples>
83-10's skill: a table of concrete commands, one per verb, `node ~/.claude/aoforge/bin/aof-tools.cjs ledger <verb> …`;
exit 3 → explain and stop. Add rows the same way; keep the skill short (context-budget caps each skill's footprint).
</codebase_examples>

<anti_patterns>
- Running `--confirm` or `decide land` on the session's own initiative, or with a client timeout.
- Recording a landing OK for a human who did not type it here, or calling it an approval (it is an OK, unverified
  until core slice 3).
- Listing `--auto` or any flag that skips the OK.
</anti_patterns>

<error_recovery>
- builtin-sweep or context-budget flags the skill after the additions: shorten the slice-1 prose first; never add an
  allow marker without a ≥ 20-char reason.
</error_recovery>

</embedded_context>

<gotchas>
- Skill lines (concrete, one per verb): `ledger orchestrate --lane <key> --propose` (show the proposal, its warnings
  and core's confirm command verbatim); `ledger orchestrate --lane <key> --confirm P-<n>` only when the human asked for
  it here, with `run_in_background` (it builds, runs the gates and opens the batch PR, then stops; report its lines);
  `ledger orchestrate --lane <key> --check` (CI state and the next command); `ledger landing-ok <LG-n> --human <h>
  --head <sha>` only when `<h>` typed the OK in this conversation and is this session's own human (core refuses any
  other: `relay-refused`); `ledger decide land <LG-n>` after the OK, only when the human asked; `ledger decide
  batch|eject|yield|unhold|unpair …` as core's help gives them. A `landing-ok-required` refusal is reported as is: the
  named human gives the OK from their own session.
- USER-GUIDE: extend the Work ledger section's lane part with the propose → confirm → check → OK → land path, the
  warnings (more than 5 PRs; security, UX, user risk) printed as core sent them, and "never prod without a human" (prod
  promotion is core slice 3).
</gotchas>

## Test list

`work-ledger-skill.repo.test.cjs` additions:
1. The skill names orchestrate (with `--propose`, `--confirm`, `--check`), landing-ok, and decide batch, eject, land,
   yield, unhold, unpair.
2. It says `--confirm` runs only on the human's request and with `run_in_background`.
3. It says a landing OK is recorded only from the named human's own words in this conversation, never relayed, and is
   unverified.
4. It names no `--auto`, `--approved`, `--verified` or `--force`.
5. Every `aof-tools ledger` line in the skill passes FLAG_SPEC (the 83-10 delegation still covers the skill file).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Slice-2 skill lines (rows 1-5)</name>
  <files>plugins/aoforge/skills/ledger/SKILL.md, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs</files>
  <action>
Rows 1-5 one at a time (contract row RED, then the skill line). Keep the slice-1 lines unchanged except where the new
lines need a heading.
  </action>
  <verify>mkdir -p $SP/83-13/tmp $SP/83-13/home && TMPDIR=$SP/83-13/tmp HOME=$SP/83-13/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/builtin-sweep.repo.test.cjs → RED per row before the change, then exit 0</verify>
  <done>Rows 1-5 pass; flag-spec, doc-refs and builtin-sweep green; commits test/feat (83-13).</done>
</task>

<task type="auto" tdd="false">
  <name>Task 2: Docs, site data and the full suite</name>
  <files>docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md, site/data/aoforge.json</files>
  <action>
<!-- TDD-EXCEPTION: documentation and generated site data; covered by the repo doc gates -->
1. USER-GUIDE per the gotchas. 2. AOF-TOOLS-REFERENCE: `orchestrate`, `landing-ok` and the 1.2 decide ops. 3.
CHANGELOG `## [Unreleased]`: Added: work ledger client, slice 2 (release orchestrator). 4. CLAUDE.md: the Work ledger
family line gains `orchestrate|landing-ok` (same line). 5. `npm run docs:data`. 6. The full suite with HOME/TMPDIR
under `$SP/83-13/`; record pass/skip counts; the real-binary e2e shows as skipped with its reason.
  </action>
  <verify>npm run docs:data exits 0; mkdir -p $SP/83-13/tmp $SP/83-13/home && TMPDIR=$SP/83-13/tmp HOME=$SP/83-13/home npm test exits 0 with the e2e reported as `# skip`</verify>
  <done>Docs updated, site data regenerated, the full suite green; commit `docs(83-13): release orchestrator in the work ledger guide`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-5 pass; the full suite exits 0.
- `rg -n -e '--auto' -e '--force' plugins/aoforge/skills/ledger/SKILL.md` prints nothing.
</verification>

<success_criteria>
- Success criterion 8 (revised): sessions can run the release orchestrator through `/aoforge:ledger` with a human
  confirming each batch and giving each landing OK in their own session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-13-SUMMARY.md`
</output>
