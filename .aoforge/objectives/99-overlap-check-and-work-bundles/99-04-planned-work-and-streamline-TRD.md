---
objective: 99-overlap-check-and-work-bundles
trd: "04"
type: tdd
wave: 4
depends_on: ["99-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-plan-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs
autonomous: true
requirements: [OVL-01, OVL-02]
verification_commands:
  - id: wrong_owner_assertion
    description: "A plan in one session's worktree is attributed to that session only, and reading plans writes nothing."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Every planned TRD (no SUMMARY in any copy) in every known repo's .aoforge, on main or in a worktree, is read with its files_modified, requirements and task names"
    - "A plan found in a session's worktree belongs to that session; a TRD already executed on a branch is active work, not a plan"
    - "Plans that do the same or nearly the same task, that should merge, that should be sequenced because they share files, or that should have one owner are listed as streamline opportunities, each with its saving stated"
    - "Reading plans writes nothing in any checkout"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs"
      provides: "readPlans({repos, limits}) → planned TRDs with tasks, files, requirements, where and owner"
      exports: ["readPlans", "parseTrd", "PLAN_LIMITS"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs"
      provides: "streamline(plans, {maps}) → duplicate, merge, sequence and one-owner opportunities with savings"
      exports: ["streamline", "titleTokens", "similarity", "THRESHOLDS"]
    - path: "plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-plan-fixtures.cjs"
      provides: "trdText builder and a two-repo fake TRD tree with a worktree copy"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs"
      via: "compute(map, {repo, paths: files_modified}) for each plan, compare for pairs"
      pattern: "compute\\("
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/frontmatter.cjs"
      via: "extractFrontmatter for each planned TRD"
      pattern: "extractFrontmatter"
---

<objective>
Read the planned work of every known repo (TRDs with no SUMMARY yet, on main and in session worktrees) and run the
planned-work opportunity pass: tasks that duplicate or nearly duplicate each other, plans that should merge, plans
that should be sequenced because they share files, and plans in one subsystem that should have one owner, each with
the saving stated.

Purpose: OVL-01 (planned objectives' TRD files_modified across every repo's .aoforge) and OVL-02 (the opportunity pass,
kept apart from conflicts). Mark 2026-12-30: "Planned work gets its own opportunity pass ... Each is reported as a
streamline opportunity with the saving stated, kept apart from conflicts in active work."
Output: `lib/overlap/plans-reader.cjs`, `lib/overlap/opportunities.cjs`, the plan fixtures and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-plan-fixtures.cjs   ← CREATE
└── overlap/
    ├── plan-fixtures.test.cjs               ← CREATE
    ├── plans-reader.cjs                     ← CREATE
    ├── plans-reader.test.cjs                ← CREATE
    ├── opportunities.cjs                    ← CREATE
    └── opportunities.test.cjs               ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Prior art to reuse:
- `lib/org-awareness.cjs` `scanSiblingTrds` (TRD 97-02) walks `<planningRoot(sibling)>/objectives/<dir>/*-TRD.md` with
  an injectable fs (`_setRunFs`) and `extractFrontmatter` (`lib/frontmatter.cjs`), sorted file order, a warning per
  unreadable file. Copy its walk and error handling; it only matches one objective number, so do not call it.
- `lib/compat.cjs` `planningRoot(root)` gives `<root>/.aoforge`.
- File names: TRD `<obj>-<nn>-<slug>-TRD.md`, SUMMARY `<obj>-<nn>-SUMMARY.md`, verification `<obj>-VERIFICATION.md`
  with frontmatter `status: passed`; objective ids may be decimal (`72.1`). The key of a TRD is the leading
  `^(\d+(?:\.\d+)?-\d+)` of its file name.
- `lib/dup-detect.cjs` (objective 04) already scores peer branches lexically (hard/strong/weak: issue ref, ≥2 shared
  files, ≥3 keyword overlap) for plan-objective step 6.5. Do not change it; this pass works on planned TRDs across
  repos, which dup-detect never reads.
- TRD task XML: a task element (`task` with `type` and optional `tdd` attributes) holding a `name` element ("Task 2: ...")
  and a `files` element ("a, b").

This repo alone has 707 TRD files and 683 SUMMARYs: decide "planned" from directory listings first, and read only the
TRDs with no SUMMARY.

Scoring words (THRESHOLDS, exported and tested at the edges):

```
titleTokens(name): drop a leading "Task N:", lowercase, split on [^a-z0-9]+, drop STOPWORDS
  (the a an and or of to in on for with from by at is it its as be that this into per via add adds make new one each every),
  drop a trailing "s" from words longer than 3 that do not end in "ss"
similarity(a, b) = |A ∩ B| / |A ∪ B| (0 when either is empty)
duplicate      : equal token sets, at least 2 tokens
near-duplicate : same repo and similarity >= 0.6 with a shared task file or a shared requirement id, or similarity >= 0.8
                 cross-repo: similarity >= 0.8 only (requirement ids are per repo)
```
</codebase_examples>

<anti_patterns>
- Never call `init`, `bootstrapObjectiveMd`, `planning draft` or any aof-tools verb on another checkout: init wrote an
  OBJECTIVE.md during this very planning run. Plain `fs.readdirSync`/`readFileSync` only.
- Do not compare two TRDs of the same objective in the same repo: one planner already ordered them by `depends_on`.
- Do not treat a shared subsystem under the default map as a one-owner opportunity by itself: in a monorepo every plan
  shares the top-level directory (aoforge-claude: `plugins/`). It needs a shared file or a declared footprint.yml map.
- No LLM-scored similarity: lexical only, deterministic, as dup-detect decided.
</anti_patterns>

<error_recovery>
- An unreadable file, bad frontmatter or a TRD over PLAN_LIMITS.maxBytes (60000) is a warning; the walk goes on.
- More planned TRDs than PLAN_LIMITS.maxTrds (400) → the rest skipped with reason `limit`, newest objectives first.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/org-awareness.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/footprint.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time.
</context>

<gotchas>
- A worktree has its own `.aoforge/` (tracked). The same TRD may exist on main and in several worktrees: a TRD is
  planned only when no copy anywhere has its SUMMARY; when several copies exist, keep the worktree copy with the
  latest mtime (its owner is that worktree's owner), else main's (owner null: "planned on main").
- `files_modified` in older TRDs may be a comma string or hold globs; split strings on commas and keep globs as
  paths (`compute` matches exact paths only, so a glob simply shares nothing unless identical).
</gotchas>

## Test list

Fixtures (`overlap/plan-fixtures.test.cjs`):

F1. `trdText({...})` gives a TRD whose frontmatter `extractFrontmatter` reads back (objective, trd, files_modified,
    requirements, wave) and whose tasks hold the given names and files.
F2. `planWorld()` builds alpha (main + worktree of session b7) and beta under a temp dir with the cases below;
    wrong-owner: the worktree copy and the main copy of 42-01 are distinct files, only the worktree's is newer.

Plans reader (`overlap/plans-reader.test.cjs`), in order:

1. A TRD with a SUMMARY is not a plan; one without is, with objective, trd, files_modified, requirements, wave,
   depends_on and tasks `[{name, files}]`.
2. An objective whose VERIFICATION says `status: passed` is skipped without reading its TRDs.
3. A TRD executed on a branch (SUMMARY only in the worktree copy) is not a plan anywhere.
4. The same TRD on main and in b7's worktree → one plan, the worktree copy, `owner` b7, `where: {kind: 'worktree',
   root, branch}`; a TRD only on main → `owner: null`, `where.kind: 'main'`.
5. Decimal ids (`72.1-03`), comma-string files_modified and an unreadable file (warning) are handled.
6. Bounds: maxTrds cuts the list (skipped `limit`); a TRD over maxBytes is a warning.
7. wrong-owner: reading the whole world changes no directory listing and no mtime under either repo (no OBJECTIVE.md,
   no drafts dir), and a plan in b7's worktree is never given the owner of the main checkout's session.

Opportunities (`overlap/opportunities.test.cjs`):

8. titleTokens and similarity: "Task 2: Add CSV export for invoices" vs "Task 1: Invoice CSV export" → equal token
   sets {csv, export, invoice} → duplicate; edges at 0.6 and 0.8 exactly.
9. duplicate and near-duplicate task pairs across two TRDs of different objectives → one opportunity per TRD pair,
   listing the task pairs and similarity; same-objective pairs never appear.
10. merge: two or more duplicate/near-duplicate pairs between two TRDs → `kind: 'merge'`, saving "saves N tasks: one
    TRD instead of two".
11. sequence: same-repo plans sharing files → `kind: 'sequence'`, order (worktree-owned plan first, else the lower
    objective number), saving "avoids a conflict on K shared file(s)"; a shared barrier class (migrations) also
    sequences.
12. one-owner: same-repo plans sharing a subsystem of a footprint.yml map, different owners → `kind: 'one-owner'`,
    saving "one session instead of 2 in <subsystem>"; under the default map with no shared file → nothing.
13. cross-repo: equal token sets in alpha 41-02 and beta 7-01 → duplicate; a cross-repo pair at similarity 0.8 but
    not equal → near-duplicate, at 0.75 → nothing; a shared requirement id across repos alone → nothing (add the
    two extra beta task titles these edges need to the fixture).
14. ids: `op-` + 10 hex of sha256(kind + sorted member keys); the same input gives the same ids in any order.
15. wrong-owner: every opportunity's `owners` lists only the owners of its own member plans; a proposal never names a
    session that owns neither plan.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Plan fixtures (TRD builder and a fake two-repo tree)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-plan-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs</files>
  <action>
`trdText({objective, trd, slug, files = [], requirements = [], wave = 1, depends_on = [], tasks = []})` writes a TRD in
the trd-spec shape (frontmatter, an objective block, and a tasks block with one auto task element per entry). `planWorld()` makes
plain directories under a temp dir (no git needed: the reader takes roots):
- alpha main `.aoforge/objectives/41-billing-export/`: 41-01 with a SUMMARY (delivered); 41-02 planned, task
  "Task 2: Add CSV export for invoices", files `internal/billing/export.go`, `internal/billing/sub.go`, requirement
  BIL-02.
- alpha main `42-dashboard-tiles/42-01` planned, files `internal/billing/sub.go`, `internal/dashboard/tile.go`.
- alpha worktree (owner `b7`, branch `feat/tiles`): a newer copy of 42-01 and a new `43-invoice-tools/43-01` with
  "Task 1: Invoice CSV export", requirement BIL-02; and `44-done-on-branch/44-01` with its SUMMARY in the worktree only.
- alpha main `40-old/` with `40-VERIFICATION.md` `status: passed` and TRDs with no SUMMARY.
- beta main `7-exports/7-01` with "Task 1: CSV export for invoices" and requirement BIL-02.
- alpha `.aoforge/footprint.yml` declaring `billing` and `dashboard` (for case 12).
Export `planWorld`, `trdText`, `cleanup`, and `snapshot(dir)` (every path with its mtime, for case 7). no_llm_test_data.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs exits 0</verify>
  <done>F1 and F2 pass; the world is plain files under the OS temp dir.</done>
  <recovery>If extractFrontmatter does not read a list the builder wrote, write lists in the block form other TRDs use.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: plans-reader.cjs, planned TRDs across repos (test list 1-7)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs, plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs</files>
  <action>
One test at a time, RED then GREEN. `readPlans({repos: [{repo, root, worktrees: [{root, branch, owner}]}], limits =
PLAN_LIMITS, fs})` → `{plans: [{key: repo + '#plan:' + trdKey, repo, objective, objective_dir, trd, path, title,
files_modified, requirements, wave, depends_on, tasks, where: {kind, root, branch}, owner, mtime}], skipped,
warnings}`. `parseTrd(text)` is the pure part (frontmatter + task names and files), tested directly.

```
for repo: copies = [main root, ...worktree roots]
  for each copy: for each objective dir: list files (one readdir)
    verified passed → skip dir; record TRD keys and SUMMARY keys per copy
executed = union of SUMMARY keys over all copies of the repo
planned  = TRD keys not in executed; choose the copy: newest worktree copy, else main
read and parse only the chosen file (cap maxTrds, newest objective numbers first)
# CRITICAL: fs reads only; no write, no mkdir, no aof-tools verb
```
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs exits 0</verify>
  <done>Cases 1-7 pass; the snapshot before and after a read is identical.</done>
  <recovery>If a real TRD shape breaks parseTrd, add its shape to the fixtures as a hand-written case, never a copied real TRD.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: opportunities.cjs, the planned-work streamline pass (test list 8-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs, plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs</files>
  <action>
One test at a time. `streamline(plans, {maps})` (maps: repo → map from footprint.cjs `loadMap`) →
`[{id, kind: 'duplicate'|'near-duplicate'|'merge'|'sequence'|'one-owner', members: [plan keys], owners, shares:
{files, subsystems, barriers, requirements, tasks: [{a, b, similarity}]}, order?: [first key, then key], saving,
proposal}]`, sorted by kind in that order, then by id.
- footprints: `compute(maps[plan.repo] || defaultMap(), {repo: plan.repo, paths: plan.files_modified})`.
- pairs: every two plans of different (repo, objective); same-repo pairs use footprint `compare` plus task
  similarity; cross-repo pairs use task similarity only.
- one opportunity per plan pair, of the strongest kind found (merge > duplicate > near-duplicate > sequence >
  one-owner); `proposal` says what to do in one sentence ("Merge 43-01 into 41-02 (alpha): ...", "Plan 42-01 after
  41-02 ...", "Give alpha/billing one owner: b7").
- saving strings exactly as in the test list (pin them in tests).
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 8-15 pass; every opportunity states its saving; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If one plan pair matches several kinds and the tests disagree about which wins, keep the order above and list the weaker kinds in `also`.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/opportunities.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/plan-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "writeFileSync\|mkdirSync\|bootstrap\|child_process" plugins/aoforge/aoforge/bin/lib/overlap/plans-reader.cjs plugins/aoforge/aoforge/bin/lib/overlap/opportunities.cjs` prints nothing.
</verification>

<success_criteria>
- Planned TRDs of every known repo are read once each, from listings first, with their owner when a session's
  worktree holds them.
- Duplicate, merge, sequence and one-owner opportunities come with a stated saving, deterministic ids and owners from
  their own members only.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-04-SUMMARY.md`
</output>
