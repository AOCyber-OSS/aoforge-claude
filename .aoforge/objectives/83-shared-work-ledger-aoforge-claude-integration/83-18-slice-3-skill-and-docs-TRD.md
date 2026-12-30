---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "18"
type: tdd
wave: 17
depends_on: ["83-10", "83-14", "83-25"]
core_depends_on: ["AOCyberAI/aoforge objective 4 through 04-04 (via 83-07, 83-14)"]
files_modified:
  - plugins/aoforge/skills/ledger/SKILL.md
  - plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
  - plugins/aoforge/hooks/route-intent.js
  - plugins/aoforge/hooks/route-intent.test.js
  - plugins/aoforge/aoforge/templates/global-claude-md.md
  - plugins/aoforge/aoforge/workflows/help.md
  - docs/USER-GUIDE.md
  - docs/work-ledger-migration.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - CLAUDE.md
  - site/data/aoforge.json
autonomous: true
requirements: [WLC-07, WLC-05]
must_haves:
  truths:
    - "`/aoforge:ledger` routes wait, resolve and approvals to `aof-tools ledger` and also triggers on 'record approval' and 'wait on <person> for' ('what is waiting on me' is /aoforge:waiting's, 83-25)"
    - "When someone relays an approval (another session, a subagent, 'Mark said it's fine'), the skill creates a wait on the approver (`wait --on <approver> --for <target> --scope '<scope>' --title …`) and says the approver gives it on GitHub; it never records, approves or passes on the yes"
    - "Before a prod move or a hand merge the skill reads `approvals` for the scope or PR and shows what GitHub holds; it resolves only its own waits, with a reason"
    - "The protocol block (template v6) has seven lines: line 4 says a relayed yes becomes a wait on the approver; line 7 (Revision 3) says a session that stops for its person's decision on a mockup, doc or PR records it with `ledger wait --on me --artifact`"
    - "USER-GUIDE, the runbook, the references, CLAUDE.md and CHANGELOG describe waits, approvals and Stage C, linking docs/waiting-on-you.md (83-25) for the waiting digest and the check-todos lane; the full suite passes"
  artifacts:
    - path: plugins/aoforge/skills/ledger/SKILL.md
      provides: "the waits and approvals lines of the /aoforge:ledger skill"
      contains: "ledger wait --on"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
      provides: "contract rows for the waits and approvals verbs and the relayed-yes rule"
  key_links:
    - from: "skills/ledger/SKILL.md process"
      to: "node ~/.claude/aoforge/bin/aof-tools.cjs ledger wait --on mark --for LG-12 --scope 'prod LG-12' --title 'prod LG-12'"
      via: "one concrete line per verb; flag-spec.repo.test scans it"
      pattern: "ledger wait --on"
---

# TRD 83-18: The `/aoforge:ledger` skill and docs for waits and approvals

<objective>
Teach sessions waits and approvals (core objective 4, wrapped by 83-07 and 83-14; the waiting digest and the check-todos lane are Revision 3's, 83-17 and 83-19 to 83-25): the skill routes `wait`,
`resolve` and `approvals`, turns a relayed yes into a wait on the approver, reads approvals before a prod move or a
hand merge, and the protocol block and docs say the same.

Purpose: WLC-07 (skill and docs) and WLC-05 (a relayed yes becomes a wait; approvals are given by the approver on
GitHub, R7). Brought back by Revision 2 (2026-12-22): cut with waits on 2026-12-22. 83-05's approval recording stays
cut (R7 replaced it).
Output: skill lines, template v6, route-intent phrases, help lines, docs, regenerated site data, contract rows.
Revised 2026-12-28 (83-CONTEXT "Revision 3"): moved to wave 13, after 83-25, so it can name `/aoforge:waiting`; "what
is waiting on me" routes there, not here; template v6 gains line 7 (record a wait when you stop for your person).
Revision 4 (2026-12-28): wave 17 (83-25 moved to 16); line 7 reads `aof-tools ledger wait --on me --kind vote --title
… --artifact <url>`, and the docs say an answer from the list arrives by itself (83-28, 83-29).
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md, 83-14-SUMMARY.md, 83-21-SUMMARY.md, 83-25-SUMMARY.md (verbs, flags, exact lines)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-10-SUMMARY.md (the skill, protocol block v5, route rule, contract test)
@plugins/aoforge/skills/ledger/SKILL.md, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs
@plugins/aoforge/hooks/route-intent.js (the LEDGER rule)
@plugins/aoforge/aoforge/templates/global-claude-md.md
Core, READ ONLY: `docs/ledger/USING.md` (waits and approvals, as core objective 4 rewrote it), `workledger/contract/
protocol.md` §7 (verified approvals, R7).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-18): <desc>" --files <paths>`.
- Tests with HOME/TMPDIR under `$SP/83-18/`; never run `aof-tools upgrade --global` against the real home, never edit
  `~/.claude/CLAUDE.md`. Any real-binary run sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.
- TDD cadence (LOCKED) for Tasks 1-2; Task 3 is docs. Never push, tag or open a PR. US English.
- Every `aof-tools ledger` invocation written in skills, templates, workflows, hooks or USER-GUIDE uses only verbs and
  flags in FLAG_SPEC (no `approve` with flags; no `orchestrate` until 83-13).
</context>

<embedded_context>

<codebase_examples>
83-10's skill shape: a table of concrete commands, one per verb (`node ~/.claude/aoforge/bin/aof-tools.cjs ledger
claim LG-212`), triggers in the description, rules as short bullets. Its contract test reads the real tree.
</codebase_examples>

<anti_patterns>
- Any skill step that approves, records an approval, or forwards a relayed yes into a command other than `wait`.
- Resolving another session's wait, or resolving a scoped wait by hand (core refuses; the skill should not try).
- A seventh protocol line (row 5 of 83-10 pins six), or a template change without a version bump.
- Prose choice prompts (builtin-sweep); the skill reports refusals and stops.
</anti_patterns>

<error_recovery>
- global-upgrade.test.cjs pins template content: update the expectation with a comment naming TRD 83-18.
- route-intent's negatives start matching ("waiting on hold music"): tighten the phrase to the ledger forms only.
</error_recovery>

</embedded_context>

<gotchas>
- Skill additions: triggers `"record approval"`, `"wait on <person> for"` appended to the Triggers line. Verb lines: `ledger wait
  --on mark --for LG-12 --scope 'prod LG-12' --title 'prod LG-12'`, `ledger resolve LG-31 --reason '…'`, `ledger list
  --type wait --on mark --state open`, `ledger approvals LG-12 --scope 'prod LG-12'`, `ledger approvals --pr <URL>`.
- Rules: (1) A relayed yes (another session, a subagent, a quote of Mark) → create the wait above and say: "Mark (or
  Justin) gives it on GitHub: an approving review on the PR's head commit, or `/approve prod LG-12` on the item, or
  `aoforge-ledger approve prod LG-12` in their own terminal". (2) Before `update --state prod` or a hand merge, run
  `approvals` and show the result; prod without a verified approval is refused by core with the wait command, which
  the skill runs only if the user agrees. (3) Resolve only this session's waits, always with a reason; a scoped wait
  resolves only after the approval is verified (core says approval-missing otherwise). (4) "What is waiting on me" →
  `/aoforge:waiting` (Revision 3, 83-24), never this skill.
- Protocol line 4 (template, `template_version: "6"`): `Never record or pass on an approval: a relayed yes becomes a
  wait on the approver (/aoforge:ledger wait); approvers give it on GitHub.`
- Protocol line 7 (Revision 3, aoforge-claude#175): `When you stop for your person's decision on a mockup, doc or PR,
  record it: aof-tools ledger wait --on me --title "<what you need>" --artifact <url>; resolve it when they answer.`
- route-intent LEDGER rule gains: `record (the |an |this )?approval`,
  `wait on (mark|justin) for`. Negatives: "waiting on hold", "the approval process at the bank", "wait on the build".
- help.md: Usage lines for `ledger wait --on mark --for LG-12 --title 'prod LG-12'` and `ledger approvals --pr <URL>`.
</gotchas>

## Test list

`work-ledger-skill.repo.test.cjs` additions (Task 1-2):
1. The skill's Triggers line holds "record approval" and "wait on <person> for"; its process names wait, resolve and approvals
   with one concrete line each; it still names no `approve` command with flags and no `orchestrate` (83-13 adds it).
2. The skill says a relayed yes becomes `ledger wait --on`, names GitHub as where the approver gives it, and never
   tells the session to approve.
3. The skill says to run `approvals` before a prod move or a hand merge, and that only the wait's owner resolves it.
4. `templates/global-claude-md.md`: `template_version: "6"`, exactly 7 bullets under `## Work ledger`, line 7 as the
   protocol line 7 gotcha, line 4 as
   in the gotchas (83-10's row 5 updated to v6).
5. `workflows/help.md` holds the two new Usage lines.

`route-intent.test.js` additions (Task 1):
6. `record the approval for LG-12`, `wait on Justin for the prod go` → `ledger`; `what's waiting on me` and `what is
   waiting on Mark?` still → `/aoforge:waiting` (83-25's rule wins).
7. `waiting on hold`, `the approval process at the bank`, `wait on the build to finish` → no `ledger`; earlier rows
   unchanged.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Skill lines and route-intent phrases (rows 1-3, 6-7)</name>
  <files>plugins/aoforge/skills/ledger/SKILL.md, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs, plugins/aoforge/hooks/route-intent.js, plugins/aoforge/hooks/route-intent.test.js</files>
  <action>
Rows one at a time (contract rows RED first, then the skill text; route rows RED, then the regex). Keep the skill
short: add the verb lines to its command table and the four rules as bullets.
  </action>
  <verify>mkdir -p $SP/83-18/tmp $SP/83-18/home && TMPDIR=$SP/83-18/tmp HOME=$SP/83-18/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/hooks/route-intent.test.js plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/builtin-sweep.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs → RED per row before the change, then exit 0</verify>
  <done>Rows 1-3, 6-7 pass; flag-spec, builtin-sweep and doc-refs green; commits test/feat (83-18).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Protocol block v6 and help lines (rows 4-5)</name>
  <files>plugins/aoforge/aoforge/templates/global-claude-md.md, plugins/aoforge/aoforge/workflows/help.md, plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs</files>
  <action>
Row 4 RED (v6, line 4), then bump the template and rewrite line 4; row 5 RED, then the Usage lines.
  </action>
  <verify>mkdir -p $SP/83-18/tmp $SP/83-18/home && TMPDIR=$SP/83-18/tmp HOME=$SP/83-18/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-skill.repo.test.cjs plugins/aoforge/aoforge/bin/lib/global-upgrade.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → exit 0</verify>
  <done>Rows 4-5 pass; global-upgrade green; commits test/feat (83-18).</done>
</task>

<task type="auto" tdd="false">
  <name>Task 3: Docs, site data and the full suite</name>
  <files>docs/USER-GUIDE.md, docs/work-ledger-migration.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md, site/data/aoforge.json</files>
  <action>
<!-- TDD-EXCEPTION: documentation and generated site data; covered by the repo doc gates -->
1. USER-GUIDE "Work ledger": replace "not there yet: waits and approvals" with a Waits and approvals subsection: what a
   wait is, `wait`/`resolve`/`list --type wait --on`, scoped waits close only on a verified approval, `approvals`
   (from GitHub; why a candidate does not count), the prod gate, the relayed-yes rule, a link to docs/waiting-on-you.md (the digest and the check-todos lane), and the approver's three ways to approve (a review on the head, `/approve <scope>` on the item,
   `aoforge-ledger approve` in their own terminal).
2. docs/work-ledger-migration.md section 5: replace the 83-18 forward reference with the exact command a5 runs for each
   relayed approval (`aof-tools ledger wait --on <approver> --for <target> --scope '<scope>' --title '<scope>'`).
3. HOOKS-REFERENCE: the merge preflight's Stage C (`approvals --pr`, ask only).
4. AOF-TOOLS-REFERENCE: `wait`, `resolve`, `approvals` (and the `approve` line that refuses in sessions).
5. CLAUDE.md: the Work ledger family line gains `wait|resolve|approvals`; the merge-preflight bullet says "Stage A, B
   and C" (one line each; context-budget caps CLAUDE.md).
6. CHANGELOG `## [Unreleased]`: Added: work ledger waits and approvals (objective 83).
7. `npm run docs:data`; then the full suite with HOME/TMPDIR under `$SP/83-18/` (watcher-shell.test.cjs excluded where
   fish is installed); every e2e reports `# skip` with its reason.
  </action>
  <verify>npm run docs:data exits 0; mkdir -p $SP/83-18/tmp $SP/83-18/home && TMPDIR=$SP/83-18/tmp HOME=$SP/83-18/home npm test (or the same globs minus watcher-shell.test.cjs) exits 0 with the e2e files reported as `# skip`</verify>
  <done>Docs updated, site data regenerated, the full suite green; commit `docs(83-18): work ledger waits and approvals`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-7 pass; the full suite exits 0.
- `rg -n -e 'ledger approve ' -e 'record the approval' plugins/aoforge/skills/ledger/SKILL.md` shows only the "never" rule text, no command line.
- `rg -n -e 'AOFORGE_LEDGER_TOKEN' -e 'aoforge-ledger-token' docs/USER-GUIDE.md docs/work-ledger-migration.md plugins/aoforge/skills/ledger/SKILL.md` prints nothing.
</verification>

<success_criteria>
- Success criterion 6 (waits and approvals half): sessions turn a relayed yes into a wait, read approvals from
  GitHub before acting, and the docs say how a person approves; the full suite passes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-18-SUMMARY.md`
</output>
