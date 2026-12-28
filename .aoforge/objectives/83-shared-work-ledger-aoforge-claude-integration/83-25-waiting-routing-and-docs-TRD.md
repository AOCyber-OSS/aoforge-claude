---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "25"
type: tdd
wave: 12
depends_on: ["83-24", "83-17", "83-22", "83-21"]
files_modified:
  - plugins/aoforge/hooks/route-intent.js
  - plugins/aoforge/hooks/route-intent.test.js
  - plugins/aoforge/aoforge/workflows/help.md
  - docs/waiting-on-you.md
  - docs/USER-GUIDE.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - CLAUDE.md
autonomous: true
requirements: [WLC-13, WLC-11, WLC-12]
must_haves:
  truths:
    - "'what's waiting on me', 'who is waiting on me', 'what is blocked on me', 'which session needs me' and 'waiting digest' route to /aoforge:waiting; 'wait for CI' and 'waiting on the build' do not"
    - "`/aoforge:help` lists /aoforge:waiting"
    - "docs/waiting-on-you.md explains, in plain words, what records a wait on you, what closes it, the grace delay, session names, the digest (with a sample), opening artifacts, relaying an answer and why a relayed answer is never an approval, the settings and the core asks"
    - "USER-GUIDE, HOOKS-REFERENCE, AOF-TOOLS-REFERENCE and CHANGELOG point to it and name the new hook entries and verbs; the full suite passes"
  artifacts:
    - path: docs/waiting-on-you.md
      provides: "the feature's one page"
      contains: "aof-tools ledger waiting"
    - path: plugins/aoforge/hooks/route-intent.js
      provides: "the waiting phrases"
      contains: "/aoforge:waiting"
  key_links:
    - from: "route-intent.js waiting rule"
      to: "/aoforge:waiting"
      via: "phrases about what or who is waiting on or blocked on the person"
      pattern: "aoforge:waiting"
---

# TRD 83-25: Routing, help and docs for waits on you

<objective>
Route the person's words to `/aoforge:waiting`, list it in help, and document the whole feature on one page with
pointers from the existing references, so Mark and every session know it exists and how it behaves.

Purpose: WLC-13 (routing, help, docs) and the documentation of WLC-11 and WLC-12 (83-CONTEXT "Revision 3";
aoforge-claude#175). The `/aoforge:ledger` skill and the CLAUDE.md protocol block stay 83-10's and 83-18's (83-18 adds
the explicit-wait line to template v6; see "Revision 3").
Output: one route rule, a help line, a new doc page, four pointers.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3": decisions, defaults, core asks)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md, 83-20-SUMMARY.md, 83-21-SUMMARY.md, 83-22-SUMMARY.md, 83-23-SUMMARY.md, 83-24-SUMMARY.md (what was built, exact texts)
@plugins/aoforge/hooks/route-intent.js (rule shape: phrases, negatives, `skill: '/aoforge:…'`) and route-intent.test.js
@plugins/aoforge/aoforge/workflows/help.md
@docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, docs/USER-GUIDE.md, CHANGELOG.md (their section shapes)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-25): <desc>" --files <paths>`.
- TDD cadence (LOCKED) for the routing rows: one row at a time, RED then GREEN. Never push, tag or open a PR.
- Docs describe what the SUMMARYs say was built, not this plan: where they differ, the SUMMARY wins.
- Scoped tests; the full suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
route-intent rules (route-intent.js): an object per skill with its phrases and `skill: '/aoforge:todo add'`; tests in
route-intent.test.js pair a positive prompt with the expected skill and negatives that must not route.
Docs voice: short sentences, plain words, no marketing; each reference entry names the file and the event or verb.
</codebase_examples>

<anti_patterns>
- Routing any "wait" or "waiting" word: CI, builds, deploys and "wait a minute" must not route.
- Documenting the CLAUDE.md protocol line here (83-18 owns template v6).
- Describing desktop notifications: Mark rejected them; the digest is pull-based.
- Writing the digest sample by hand from imagination: copy the exact text from 83-23's SUMMARY.
</anti_patterns>

<error_recovery>
- 83-10 or 83-18 already added a route rule that catches "waiting on" (their "waiting on" trigger for /aoforge:ledger):
  make the waiting phrases more specific than theirs and add a test that each phrase reaches the right skill.
- USER-GUIDE has no work-ledger section yet (83-10 unbuilt): add a short "Waiting on you" section of its own; 83-10
  moves it under its section when it lands.
</error_recovery>

</embedded_context>

<gotchas>
- Route phrases (case-insensitive): what's/what is waiting on me, who is waiting on me, what's blocked on me, which
  session(s) need(s) me, sessions waiting on me, waiting digest, what needs my approval. Negatives: wait for CI, waiting
  on the build, waiting for the deploy, wait a minute, waiting for tests.
- docs/waiting-on-you.md sections: What it is (Mark's words, no notifications); What records a wait on you (the four
  automatic kinds and the explicit command; idle sessions do not count); What closes it; The grace delay (60 s,
  `AOFORGE_WAIT_GRACE_S`, `work_ledger.wait_grace_seconds`); Session names (rules, `/rename`, `ledger name`,
  `work_ledger.session_title`); The digest (sample from 83-23, `--json`); Open an artifact (safe types, other hosts);
  Answer from the digest (what is refused and why: a relayed answer is never an approval); Who "you" is
  (AOFORGE_HUMAN); Settings; What core could add (the four asks); Troubleshooting (no person, outage, a session that
  ended without SessionEnd: its stale wait and the takeover hint).
- HOOKS-REFERENCE: the ten work-ledger-attention.js entries, what each does, never blocks, cost (one stat), escapes;
  the SessionStart additions (name file, sessionTitle, count and protocol lines).
- AOF-TOOLS-REFERENCE: `ledger waiting [open LG-n | answer LG-n <answer>] [--on H] [--json] [--print]`, `ledger name
  [<name>]`, `ledger wait … --on me --artifact`.
- CLAUDE.md: the skills count (`skills/<name>/SKILL.md # N user-invocable slash commands`) gains /aoforge:waiting, and
  the work-ledger-hook.js bullet names the SessionStart name file, title and count line (hook-inventory and
  context-budget repo tests stay green).
- CHANGELOG Unreleased: Added (waits on you, the digest, readable session names); Changed (session names no longer
  two hex characters).
</gotchas>

## Test list

Routing (Task 1, route-intent.test.js):
1. Each positive phrase → `/aoforge:waiting`.
2. Each negative → not `/aoforge:waiting`.
3. A /aoforge:ledger phrase from 83-10/83-18 (when present) still routes to /aoforge:ledger.

Docs (Task 2, existing repo checks):
4. doc-refs.repo.test accepts every `/aoforge:` token in the new and changed docs.
5. flag-spec.repo.test (or the AOF-TOOLS-REFERENCE check) parses every `aof-tools ledger` line in the docs.
6. help.md lists `/aoforge:waiting` with a one-line description (the help test, if one pins the list).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Route phrases and the help line (rows 1-3, 6)</name>
  <files>plugins/aoforge/hooks/route-intent.js, plugins/aoforge/hooks/route-intent.test.js, plugins/aoforge/aoforge/workflows/help.md</files>
  <action>
Rows one at a time: positives and negatives RED, then the rule; then the help line. Keep the rule's phrases specific
(see gotchas and error_recovery).
  </action>
  <verify>mkdir -p $SP/83-25/tmp $SP/83-25/home && TMPDIR=$SP/83-25/tmp HOME=$SP/83-25/home node --test plugins/aoforge/hooks/route-intent.test.js plugins/aoforge/hooks/route-intent-decision.test.js → RED per row before code, then exit 0</verify>
  <done>Rows 1-3 and 6 pass; commits test/feat (83-25).</done>
</task>

<task type="auto" tdd="false">
  <name>Task 2: The doc page and the pointers (rows 4-5)</name>
  <files>docs/waiting-on-you.md, docs/USER-GUIDE.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md, CLAUDE.md</files>
  <action>
Write docs/waiting-on-you.md per the gotchas from the SUMMARYs (exact texts copied from them), then the four pointers.
Run the repo checks; fix any token or flag they flag. One `docs(83-25)` commit.
  </action>
  <verify>mkdir -p $SP/83-25/tmp $SP/83-25/home && TMPDIR=$SP/83-25/tmp HOME=$SP/83-25/home node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs → exit 0; then the full suite through ~/.local/bin/heavy → exit 0</verify>
  <done>Rows 4-5 pass; the full suite passes; commit `docs(83-25)`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-6 pass; the full suite passes.
- `rg -n -i 'notification' docs/waiting-on-you.md` shows only the sentence saying the feature uses no desktop notifications.
</verification>

<success_criteria>
- Mark types "what's waiting on me" in any session and gets the digest; the doc page answers how it works without
  reading code.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-25-SUMMARY.md`
</output>
