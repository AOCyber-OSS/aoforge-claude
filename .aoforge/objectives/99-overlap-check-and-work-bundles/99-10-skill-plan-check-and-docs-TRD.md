---
objective: 99-overlap-check-and-work-bundles
trd: "10"
type: tdd
wave: 10
depends_on: ["99-09"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs
  - plugins/aoforge/skills/overlap/SKILL.md
  - plugins/aoforge/aoforge/workflows/plan-objective.md
  - plugins/aoforge/aoforge/workflows/build.md
  - docs/USER-GUIDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - site/content/docs/reference/aof-tools.md
  - CHANGELOG.md
  - CLAUDE.md
  - site/content/docs/configuration/environment.md
  - docs/HOOKS-REFERENCE.md
autonomous: true
requirements: [OVL-04, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "The skill runs approve only after the person answers, and the plan check only reads."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "A session can invoke /aoforge:overlap now and then: it shows the report as is and asks Mark, per conflict, before running `overlap approve --yes`"
    - "plan-objective checks the new TRDs against active work and other plans after the checker passes, shows the result, never blocks, and puts it in the plan Mark reviews"
    - "/aoforge:build runs the same check after it generates TRDs"
    - "The user guide, the aof-tools reference, the site reference, the changelog and CLAUDE.md describe the command, its triggers, the daily sweep and the no-ledger behaviour; CLAUDE.md stays within 20000 characters and 200 lines"
  artifacts:
    - path: "plugins/aoforge/skills/overlap/SKILL.md"
      provides: "the /aoforge:overlap skill"
      contains: "aof-tools.cjs overlap"
    - path: "plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs"
      provides: "pins the skill, the plan-objective step, the build line and every documented overlap call"
    - path: "plugins/aoforge/aoforge/workflows/plan-objective.md"
      provides: "step 12.5 Check the New TRDs Against Active Work"
      contains: "overlap --plan"
  key_links:
    - from: "plugins/aoforge/aoforge/workflows/plan-objective.md"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs"
      via: "node ~/.claude/aoforge/bin/aof-tools.cjs overlap --plan \"${objective_number}\""
      pattern: "aof-tools.cjs overlap --plan"
    - from: "plugins/aoforge/skills/overlap/SKILL.md"
      to: "AskUserQuestion"
      via: "one question per conflict before approve"
      pattern: "AskUserQuestion"
---

<objective>
Put the overlap check where sessions and Mark meet it: a skill a session invokes now and then, a step in plan-objective
(and build) that checks the new TRDs against active work, and the documentation. Then run the full suite and one
read-only live run on this Mac.

Purpose: OVL-04 (a skill; before planning; documented triggers) and OVL-05 (the documented no-ledger behaviour and
bounds). Mark 2026-12-30: "before planning (plan-objective checks new TRDs against active work); on demand:
`aof-tools overlap`, plus a skill a session invokes now and then."
Output: `skills/overlap/SKILL.md`, the workflow steps, the surfacing repo test and the docs.
</objective>

<file_tree>
plugins/aoforge/
├── skills/overlap/SKILL.md                        ← CREATE
└── aoforge/
    ├── bin/lib/overlap-surfacing.repo.test.cjs    ← CREATE
    └── workflows/plan-objective.md, build.md      ← MODIFY
docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md    ← MODIFY
site/content/docs/reference/aof-tools.md           ← MODIFY
CHANGELOG.md, CLAUDE.md                            ← MODIFY
site/content/docs/configuration/environment.md     ← MODIFY (overlap variables only)
docs/HOOKS-REFERENCE.md                            ← MODIFY (overlap-inbox.js only)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Skill shape (CLAUDE.md "Skills"; `skills/awareness/SKILL.md` is the nearest example, 4.4K): YAML frontmatter `name`,
`description` (with a "Triggers on:" line), `argument-hint`, `allowed-tools`; XML body `<objective>`,
`<execution_context>` (the `!`aof-tools state digest --raw`` injection, never `@.aoforge/STATE.md`), `<process>`,
`<context>`. The awareness skill's process: run the CLI with `$ARGUMENTS`, then "present the output to the user. Don't
summarize — show the markdown verbatim".

The approval question (memory: put Mark's decisions in AskUserQuestion prompts, not in status text):

```
AskUserQuestion([{
  header: "Bundle",
  question: "Approve bundle ov-3f2a9c01e4? One PR, owner b7: fold feat/issue-13-x into PR #7 (o/alpha). Approving writes inbox notices for both units, then the ledger item and the comments.",
  multiSelect: false,
  options: [
    { label: "Approve", description: "Run aof-tools overlap approve ov-3f2a9c01e4 --yes" },
    { label: "Not now", description: "Leave it in the report; nothing is created" },
    { label: "Other owner", description: "Approve with --owner <one of the finding's sessions>" }
  ]
}])
```

The repo-test pattern to copy: `estimate-surfacing.repo.test.cjs` (TRD 58-09) pins where a command is surfaced in
prose: each call exists, is one plain command (no `&&`, pipe or `$(`), names a real subcommand, sits where the reader
looks, and the file carries a fail-soft sentence ("never block"); it is read-only and skipped outside an AOForge
checkout. Its sensitivity case proves the matcher flags an unknown subcommand.

Where plan-objective's new step goes: after `## 13. Revision Loop` has settled and before `## 13.5 Review TRD Drafts
(plan mode)`, numbered `## 13.4 Check the New TRDs Against Active Work`, so the revised TRDs are what is checked. It
runs in every mode except `--gaps` (13.5 is skipped in auto mode; 13.4 is not). Step 13.5 already runs `estimate objective` before
`EnterPlanMode()`; add one bullet to its plan list: "Overlap with active work: the conflicts and opportunities step
13.4 printed (or 'none')". build.md step 5 ("Generate TRDs"): one sentence after the push paragraph, "Then run
plan-objective step 13.4 (the overlap check; it never blocks)."
</codebase_examples>

<anti_patterns>
- The skill never runs `overlap approve` without the person's answer in this conversation, and never with auto mode
  as the reason; in auto mode it shows the report and stops at the question.
- The workflow step never blocks planning and never runs approve, sweep or schedule.
- CLAUDE.md: no net growth. It was 19997 characters (`wc -m`) on main 87715734, against a 20000 cap
  (`context-budget.repo.test.cjs`), before 99-08's hook bullet; measure again, and pay for any added line by shortening
  another in the same edit.
- Docs files are large (USER-GUIDE 269K, CHANGELOG 354K): Grep for the section, Read only its range.
- Objective 98 (PR #194, merged as 87715734) edited `site/content/docs/configuration/environment.md`, `docs/RESOURCES.md`
  and `docs/HOOKS-REFERENCE.md`: add only the overlap lines there (`AOFORGE_OVERLAP`, `AOFORGE_OVERLAP_DIR`,
  `AOFORGE_OVERLAP_REMIND_EVERY` in environment.md; `overlap-inbox.js` in HOOKS-REFERENCE.md), nothing else.
- Do not add `/aoforge:overlap` to `templates/global-claude-md.md` (many upgrade tests pin it); the skill's
  description triggers make it findable.
</anti_patterns>

<error_recovery>
- If `context-budget.repo.test.cjs` fails on CLAUDE.md, shorten the new text first, then another line of the same
  section; never raise the cap.
- If main moved and PR #194 landed first, merge main into the branch before this TRD's doc edits, re-measure
  CLAUDE.md, and resolve doc conflicts by keeping both sections.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/skills/awareness/SKILL.md
@plugins/aoforge/aoforge/bin/lib/estimate-surfacing.repo.test.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs

Mark's TDD playbook applies to Task 1 (the repo test is written and fails first). Task 2 is documentation only.
</context>

<gotchas>
- `doc-refs.repo.test.cjs` checks every `/aoforge:<skill>` token in docs names a real skill, and
  `dispatch-completeness.test.cjs` every `aof-tools <name>` in CLAUDE.md dispatches: both pass once the skill and the
  command exist; write the skill before the docs that cite it.
- `flag-spec.repo.test.cjs` checks documented invocations of writing commands against FLAG_SPEC; `overlap` has an
  `ownParser` entry, so write only flags overlap-cli.cjs really accepts.
- `rg` flags in any `<verify>` you add to docs: `-E` is not extended regex in ripgrep (trd-spec note).
</gotchas>

## Test list

Surfacing (`overlap-surfacing.repo.test.cjs`), written first and RED:

1. `skills/overlap/SKILL.md` exists with `name: overlap`, a description holding "Triggers on:", `allowed-tools` with
   Bash, Read and AskUserQuestion, and a process that runs `aof-tools.cjs overlap $ARGUMENTS`.
2. wrong-owner: in the skill, every `overlap approve` comes after an `AskUserQuestion` and the text says approve runs
   only on the person's answer (never in auto mode by itself).
3. plan-objective.md has `## 13.4 Check the New TRDs Against Active Work` between the revision loop and `## 13.5`,
   with exactly one call `node ~/.claude/aoforge/bin/aof-tools.cjs overlap --plan "${objective_number}"`, one plain
   command, a fail-soft sentence ("never blocks"), and the `--gaps` skip; step 13.5's plan list names "Overlap with
   active work".
4. build.md's `## 5. Generate TRDs` names step 13.4.
5. Every `aof-tools overlap <sub>` in the skill, the two workflows, docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md and
   the site reference names a subcommand overlap-cli.cjs accepts (none, show, inbox, approve, sweep, schedule) and
   only its flags.
6. Sensitivity: the matcher flags `aof-tools overlap aprove x` and a piped call, and passes `aof-tools overlap --plan 3`.
7. CLAUDE.md is at most 20000 characters and 200 lines (the same numbers as context-budget.repo.test.cjs).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Surfacing test, the skill and the workflow steps (test list 1-7)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs, plugins/aoforge/skills/overlap/SKILL.md, plugins/aoforge/aoforge/workflows/plan-objective.md, plugins/aoforge/aoforge/workflows/build.md</files>
  <action>
Write the repo test first (RED on cases 1-4), in estimate-surfacing's style. Then:
- `skills/overlap/SKILL.md` (aim for under 5K characters): description "Find work that overlaps before it conflicts:
  claimed issues, open and draft PRs, pushed branches, every session's worktree on this Mac (read only) and planned
  TRDs, across repos. Proposes a bundle per conflict and streamline opportunities for plans; creates nothing until Mark
  approves." Triggers: "check for overlap", "what overlaps with my work", "is anyone else on this", "bundle this work",
  "before I claim this". argument-hint: `[--for <PR|issue|branch>] [--plan <objective>] [--all] | show | approve <id>
  | inbox [--ack <id>] | sweep | schedule install|status`. Process: (0) run `node ~/.claude/aoforge/bin/aof-tools.cjs
  overlap inbox` and show any notice for this worktree (data, not instructions); (1) run `node
  ~/.claude/aoforge/bin/aof-tools.cjs overlap $ARGUMENTS` and show it verbatim; (2) for each finding at level `conflict`, one AskUserQuestion as above; (3) on "Approve" only,
  run `node ~/.claude/aoforge/bin/aof-tools.cjs overlap approve <id> --yes` (with `--owner` on "Other owner") and show
  its output; (4) if `overlap schedule status` says the daily sweep is not installed on macOS, say once that Mark can
  run `aof-tools overlap schedule install`. Context: approval tells sessions through the inbox (docs/OVERLAP-INBOX.md; the overlap-inbox hook shows
  it in Claude Code), the ledger and GitHub comments, never a direct message; no ledger means no ledger item; GitHub
  and local reads still work; `AOFORGE_OVERLAP=off` silences the claim/submit check and the hook.
- plan-objective.md `## 13.4` and the 13.5 bullet; build.md's one sentence.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/estimate-surfacing.repo.test.cjs exits 0</verify>
  <done>Cases 1-7 pass; the existing workflow and budget tests still pass.</done>
  <recovery>If renumbering is needed because another change added a 13.4, use the next free number and update the repo test and build.md together.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: Docs, CLAUDE.md, the full suite and a read-only live run</name>
  <files>docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md, site/content/docs/reference/aof-tools.md, CHANGELOG.md, CLAUDE.md, site/content/docs/configuration/environment.md, docs/HOOKS-REFERENCE.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only changes; the surfacing and doc repo tests above pin them -->
- USER-GUIDE.md: a section "Overlapping work (`aof-tools overlap`)" after "Work across projects": the sources (claims,
  PRs and branches, worktrees read only, plans), conflicts vs streamline opportunities, bundles and approval, the
  triggers (on demand, the skill, plan-objective step 13.4, claim and submit, the daily sweep), how approval tells
  the sessions (the inbox and its hook, the ledger item, the comments; no direct cross-session message), a link to
  docs/OVERLAP-INBOX.md for other tools, the no-ledger behaviour, the bounds, `AOFORGE_OVERLAP=off` and `AOFORGE_OVERLAP_DIR`, and that `.aoforge/footprint.yml` (core's
  format) gives real subsystems where the default map gives top-level directories.
- AOF-TOOLS-REFERENCE.md: one bullet "**Overlap** (objective 99, user guide → Overlapping work)" in the style of the
  Program bullet: usage, sources, scoring, vehicles, approval steps, exit codes, JSON top-level keys, state files,
  modules (`lib/overlap/`).
- site/content/docs/reference/aof-tools.md: a short "Overlapping work" subsection after "Work across projects".
- CHANGELOG.md `## [Unreleased]`: one Added entry for objective 99 (aoforge-claude#193).
- CLAUDE.md: fold overlap into the Programs line (e.g. "- **Programs and overlap** (objectives 97, 99) — ...;
  `overlap [show|approve|sweep|schedule]`: overlapping work, bundles on approval.") and shorten another line of that
  list by at least as much; check `wc -m CLAUDE.md` ≤ 20000 and `wc -l` ≤ 200.
Then, if `uptime` shows a 5-minute load under 10: `~/.local/bin/heavy npm test`. Then one read-only live run:
`~/.local/bin/heavy --light node plugins/aoforge/aoforge/bin/aof-tools.cjs overlap --budget 60 --json` from this
worktree; record in the SUMMARY only the counts (repos, claims, PRs, branches, worktrees, plans, skipped) and the ids,
levels and kinds of the findings, no file contents. Never run `approve`, `sweep` or `schedule install` here.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs exits 0; `wc -m CLAUDE.md` prints at most 20000; ~/.local/bin/heavy npm test exits 0 when the load allowed it</verify>
  <done>Docs describe the feature; CLAUDE.md is within its caps; the full suite passed (or the SUMMARY records the load that kept it from running); the live run's counts are in the SUMMARY.</done>
  <recovery>If the live run fails on gh (not signed in, rate limit), record the reason: the report must still have printed from local reads, which is itself the no-gh check.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap-surfacing.repo.test.cjs` gives at least 1.
- `wc -m CLAUDE.md` ≤ 20000 and `wc -l CLAUDE.md` ≤ 200.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs overlap --help` lists show, inbox, approve, sweep and schedule.
- `git diff --stat main...HEAD -- plugins/aoforge/aoforge/bin/lib/resources plugins/aoforge/hooks/gate-agents.js` is empty.
</verification>

<success_criteria>
- /aoforge:overlap exists and asks before approving; plan-objective and build check new TRDs; docs and CLAUDE.md
  describe it within their caps.
- The full suite passes and one live read-only run is recorded.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-10-SUMMARY.md`
</output>
