---
objective: 99-overlap-check-and-work-bundles
trd: "05"
type: tdd
wave: 5
depends_on: ["99-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-unit-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/unit-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/assemble.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/score.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/score.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs
autonomous: true
requirements: [OVL-01, OVL-02, OVL-03]
verification_commands:
  - id: wrong_owner_assertion
    description: "Units, findings and bundles name only their own owners; a claim never silently replaces the session working in a worktree."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "A PR, its pushed branch and the worktree on that branch are one unit of work, never three overlaps with themselves"
    - "A claimed issue gets a footprint through its linked PR (high), a branch name with its number (medium), a label or a title naming a subsystem (medium, low), with that confidence stated; a claim with none is listed, not scored"
    - "Overlaps between units in one repo are scored by shared barriers, data values, files and subsystems times the lower source confidence, and split into conflicts (active work) and opportunities (any plan involved)"
    - "Every conflict comes with one proposed bundle: who owns it and whether it is one PR, one ledger batch (only with a ledger) or a sequence, and the steps an approval would take"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs"
      provides: "assemble(sources) → units with owner, stage, footprint, confidence and links"
      exports: ["assemble", "CONFIDENCE"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/score.cjs"
      provides: "findings(units, {opportunities}) → {conflicts, opportunities}"
      exports: ["findings", "WEIGHTS", "LEVELS"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs"
      provides: "propose(finding, {ledger}) → {id, owner, vehicle, steps, reason}"
      exports: ["propose", "findingId", "STAGE_RANK"]
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/score.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs"
      via: "compare(a.footprint, b.footprint)"
      pattern: "compare\\("
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/score.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs"
      via: "each conflict carries propose(...)"
      pattern: "propose\\("
---

<objective>
Join the sources of TRDs 99-02 to 99-04 into units of work, match each claimed issue to its footprint with a stated
confidence, score the overlaps, keep conflicts in active work apart from opportunities in planned work, and propose a
bundle for each conflict.

Purpose: OVL-01 (claims matched through linked PRs, branch names, labels and titles, with confidence), OVL-02 (scored
by files, subsystems and barriers and by source confidence, conflicts kept apart from streamline opportunities) and
OVL-03 (each overlap comes with a proposed bundle: owner, PR or ledger batch). Pure logic: no fs, git or gh.
Output: `lib/overlap/assemble.cjs`, `score.cjs`, `bundle.cjs`, the unit fixtures and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-unit-fixtures.cjs   ← CREATE
└── overlap/
    ├── unit-fixtures.test.cjs               ← CREATE
    ├── assemble.cjs / assemble.test.cjs     ← CREATE
    ├── score.cjs / score.test.cjs           ← CREATE
    └── bundle.cjs / bundle.test.cjs         ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
What the earlier TRDs return (read their modules for the exact fields):
- 99-01 `footprint.cjs`: `compute(map, {repo, paths, lines})` → `{repo, subsystems, barriers, risk, writes, reads, files,
  map, value_map, engine}`; `compare(a, b)` → `{subsystems, values, barriers, files, overlap}` (empty across repos);
  `defaultMap()`; `core-footprint.cjs` gives `engine: 'core'` footprints for PRs.
- 99-02 `local-reader.cjs`: units `{kind: 'worktree'|'branch', repo, root, branch, base, files, lines?, updated_at}`
  and `roots`; `owners.cjs` `ownerOf(root, sessions, roots)` → `{session, name, source, confidence, also}`.
- 99-03 `github-reader.cjs`: prs `{repo, number, url, draft, head, base, author, files, files_truncated,
  linked_issues}`; `claims.cjs` claims `{repo, number, url, title, labels, active, claimant: {kind, text,
  session_hint, person, at}, previous, assignees}`.
- 99-04 `plans-reader.cjs` plans `{key, repo, objective, trd, files_modified, requirements, tasks, where, owner}`;
  `opportunities.cjs` `streamline(plans, {maps})` → opportunities with `id`, `kind`, `members`, `owners`, `saving`,
  `proposal`.

Core rules the bundle must respect (`workledger/footprint/FORMAT.md`, `workledger/compose`): a change that matches a
barrier class rides in a batch ALONE, so two units sharing a barrier are sequenced, never batched. A batch belongs to
one repo (`aoforge-ledger new --type batch --repo OWNER/NAME --title TEXT [--link URL]...`); an item joins a batch
only by its owner's `update LG-n --batch LG-b` ("change an item you own"), so the other sessions must be told, not
moved. A wait is `wait --on HANDLE|SESSION --title TEXT [--for LG-n|PR-URL]` (83-07). How sessions are told is the
inbox (TRD 99-07); the ledger item and the comments are records.

Weights and levels (export them; tests pin them):

```
WEIGHTS    = {barrier: 4, value: 3, file: 2 (at most 5 files counted), subsystem: 1, subsystemDefaultMap: 0.25}
CONFIDENCE = {high: 1.0, medium: 0.6, low: 0.3}
score      = raw × min(confidence of the two units)      (plans: × 0.5 more, "weighted lightly")
LEVELS     = conflict ≥ 4, watch ≥ 2, info below 2 (kept; the report hides info unless --all)
STAGE_RANK = {pr: 5, draft: 4, branch: 3, worktree: 2, claim: 1, plan: 0}
```
</codebase_examples>

<anti_patterns>
- Never merge units from different repos, even with the same branch name.
- Never let a claim override the owner a session name file gives a worktree: record both as `owner_conflict`.
- Never make the session running the check an owner of anything it does not own.
- Never propose `ledger-batch` when the ledger is not set up, for units in different repos, or when they share a
  barrier.
- No fs, git, gh or clock reads in these modules: `now` and every input come from the caller.
</anti_patterns>

<error_recovery>
- A source missing from the input (GitHub skipped, no plans) is fine: assemble works with what it has and records
  `sources_missing` for the report.
- A PR footprint marked `files_truncated` lowers that unit to `medium` confidence, never drops it.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time.
</context>

<gotchas>
- A branch name contains an issue number when the number is a whole token: `(^|[/_-])193([/_-]|$)` matches
  `fix/193-dashboard` and `feat/issue-193`, not `feat/1930-x` and not `release/v1.193` (a dot is not a separator).
- A claim's `session_hint` may be a session name (`a5`) or a hex session-id prefix (`9ca576b1`): match a local
  session by name, or by `sessionId.startsWith(hint)` when the hint is hex of length ≥ 6; else keep it as text.
- A unit with an empty footprint (claim with no match) never overlaps: list it under `unmatched_claims`.
- The same session owning both units is still a finding (its own two branches collide) but is capped at `watch`.
</gotchas>

## Test list

Fixtures (`overlap/unit-fixtures.test.cjs`):

F1. `sources()` returns hand-built inputs in the exact shapes of 99-02..99-04 for `o/alpha` and `o/beta`, and
    `expected` names the units and findings below; every record validates against those modules' output fields.
F2. wrong-owner: the fixture has a PR authored by person `pat` on branch `fix/12-billing` that is checked out in b7's
    worktree, and a claim by `a5` on issue 12.

Assemble (`overlap/assemble.test.cjs`), in order:

1. PR 7 (head `fix/12-billing`), the pushed branch `fix/12-billing` and b7's worktree on it → one unit, stage `pr`,
   files the union, kinds [pr, branch, worktree], links [PR url].
2. A claim whose issue a PR closes → joins that unit, `claim_match: {via: 'linked-pr', confidence: 'high'}`.
3. A claim with no linked PR but a unit on `feat/issue-13-x` → joins it, `via: 'branch-name'`, medium.
4. A claim with label `billing` (a subsystem of alpha's footprint.yml) → a claim unit with an intent footprint
   (subsystems [billing]), `via: 'label'`, medium; a claim whose title names `dashboard` → `via: 'title'`, low.
5. A claim with none of these → `unmatched_claims`, not a unit.
6. Owner: worktree session file wins (b7, its confidence); else claim session (`a5`, high when the hint names a local
   session, else text with medium); else the PR author as a person with no session (low).
7. A PR with `files_truncated` → unit confidence medium; a core footprint when given replaces the plugin one
   (`engine: 'core'`), with files from the PR.
8. wrong-owner: the unit of F2 has owner b7 and `owner_conflict: {claim: 'a5', worktree: 'b7'}`; owner is never the
   caller's `self` session.
9. wrong-owner: `feat/x` in alpha and `feat/x` in beta are two units.

Score (`overlap/score.test.cjs`):

10. Two alpha units sharing `internal/billing/sub.go` and subsystem billing, both high → raw 2 + 1 = 3 → watch; with a
    shared `migrations` barrier added → conflict; the same pair at medium → 3 × 0.6 = 1.8 → info.
11. Under the default map a shared top-level subsystem alone scores 0.25 → info.
12. Units in different repos never pair; a unit never pairs with itself.
13. Active-vs-active pairs are `conflicts`; a plan vs an active unit sharing files is an `opportunities` entry of kind
    `sequence-after-active` (× 0.5) with saving "avoids a conflict on K shared file(s)"; plan-vs-plan entries come
    from `streamline` unchanged.
14. Two units owned by the same session → level at most `watch`, `same_owner: true`.

Bundle (`overlap/bundle.test.cjs`):

15. Owner: the unit with the higher STAGE_RANK; a tie goes to the earlier claim time, then the lower PR number.
16. Vehicle: a shared barrier → `sequence` (owner lands first); two PRs in one repo with the ledger set up →
    `ledger-batch`; a claim or a unit of ≤ 5 files → `one-pr` into the owner's branch; else `sequence`; two PRs with no
    ledger → `sequence` with the note "a ledger batch needs the ledger (not set up)".
17. Steps, in channel order (Mark 2026-12-30): one `inbox` step per member unit (repo, worktree path or null,
    branch), always; with a ledger, one `ledger-new-batch` step for a `ledger-batch` bundle, else one `ledger-wait-owner`
    step (a wait on the owner); a `comment` step per GitHub issue or PR of the members, at most 6. No step depends on a
    Claude-only channel.
18. `findingId` is `ov-` + 10 hex of sha256('conflict\n' + sorted unit keys), stable across input order.
19. wrong-owner: the proposed owner is always the owner of one of the finding's own units (or `unknown`); inbox
    steps target only the finding's own units (never the caller's worktree unless it is a member), and the ledger
    wait goes only to the owner.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Unit fixtures (sources in the shapes of 99-02 to 99-04)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-unit-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/unit-fixtures.test.cjs</files>
  <action>
Hand-build `sources({ledger = false} = {})` → `{maps, local: {units, roots, sessions}, github: {prs, claims}, plans,
opportunities, self, now}` covering every case of the test list: alpha with a footprint.yml map (parse the text with
99-01's `parseMap`), beta with the default map; PR 7 on `fix/12-billing` (b7's worktree), draft PR 8 with a migration,
the issue-13 branch unit, label and title claims, an unmatched claim, a same-session pair, a plan sharing a file with
PR 7, and `feat/x` in both repos. Build records with small functions (`prRecord`, `worktreeUnit`, `claimRecord`,
`planRecord`) so every case is one line. Export `expected` (unit keys, owners, levels) for the tests. F1 checks the
records carry the fields the real modules emit (compare key sets with one record built by each real parser from a
tiny hand-written input).
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/unit-fixtures.test.cjs exits 0</verify>
  <done>F1 and F2 pass; the fixtures need no fs, git or network.</done>
  <recovery>If a real module's output fields differ from what this TRD lists, follow the module and note it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: assemble.cjs, units of work and claim matching (test list 1-9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs, plugins/aoforge/aoforge/bin/lib/overlap/assemble.test.cjs</files>
  <action>
One test at a time, RED then GREEN. `assemble({maps, local, github, plans, coreFootprints = {}, self})` →
`{units: [{key, repo, branch, kinds, stage, title, links, files, footprint, confidence, owner: {session, name, person,
source, confidence}, owner_conflict?, claim?, claim_match?, plan?}], unmatched_claims, sources_missing, warnings}`.

```
units by key `${repo}#branch:${branch}`: worktree units, then branch units, then PRs (head) merge into one
stage = PR ready 'pr' > draft 'draft' > 'branch' > 'worktree'
owner = worktree session-file owner, else claim session, else PR author person
claims: linked-pr → branch-name token → label = subsystem → title word = subsystem → unmatched
  label/title (non-default map only) → claim unit `${repo}#issue:${n}` with footprint {subsystems: [names]}
plans → units `${plan.key}`, stage 'plan', owner plan.owner, footprint compute(map, files_modified)
footprint = coreFootprints[pr.url] || compute(maps[repo] || defaultMap(), {repo, paths: files, lines})
# CRITICAL: never assign self as owner; owner_conflict when claim session ≠ session-file owner
```
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/assemble.test.cjs exits 0</verify>
  <done>Cases 1-9 pass, including both wrong-owner cases.</done>
  <recovery>If a source shape forces a special case, add a fixture case for it before the code.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: score.cjs and bundle.cjs (test list 10-19)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/score.cjs, plugins/aoforge/aoforge/bin/lib/overlap/score.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs, plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs</files>
  <action>
One test at a time; finish score.cjs (10-14) before bundle.cjs (15-19).
- `findings(units, {opportunities = [], ledger = {configured: false}, self})` → `{conflicts: [{id, level, score,
  units: [keyA, keyB], shares, same_owner, bundle}], opportunities: [...streamline entries, ...sequence-after-active
  entries]}`, conflicts sorted by score desc then id; each conflict's `bundle` is `propose(conflict, {units, ledger,
  self})`.
- `propose(finding, {units, ledger, self})` → `{id, owner: {key, session, name, person}, vehicle, steps: [{do:
  'inbox'|'ledger-new-batch'|'ledger-wait-owner'|'comment', target, text}], reason, note?}`; an inbox target is
  `{repo, worktree, branch, unit}`.
Keep the step texts short and literal (they become inbox notices, ledger titles and GitHub comments in TRD 99-07): e.g. "Overlap
ov-3f2a9c01e4: alpha PR #7 and feat/issue-13-x share internal/billing/sub.go. Proposed: one PR, owner b7. Approved by
Mark." The words "Approved by Mark" are added only by approve (99-07), not here; here the text says "Proposed".
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/score.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 10-19 pass; every conflict has exactly one bundle; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If the weights put a fixture pair in an unexpected level, keep the weights (they are the decision) and fix the fixture's expectation only when the arithmetic in the test list says so.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/assemble.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/bundle.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/unit-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "require('fs')\|child_process\|gh-client\|Date.now()" plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs plugins/aoforge/aoforge/bin/lib/overlap/score.cjs plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs` prints nothing.
</verification>

<success_criteria>
- One unit per piece of work; claims matched with stated confidence; conflicts and opportunities kept apart.
- Every conflict has one bundle whose owner is one of its own members and whose vehicle respects the barrier and
  ledger rules.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-05-SUMMARY.md`
</output>
