---
objective: 99-overlap-check-and-work-bundles
trd: "06"
type: tdd
wave: 6
depends_on: ["99-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cli-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/cli-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/report.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/report.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [OVL-02, OVL-04, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "The report marks only the running session's own units as (you), and running it writes nothing outside the overlap state dir."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "`aof-tools overlap` reads every source within one time budget and prints conflicts in active work and streamline opportunities in planned work as two separate sections, each with its proposed bundle or saving"
    - "`--for <PR|issue|branch>` limits the report to what overlaps that work; `--plan <objective>` checks that objective's TRDs against active work and other plans"
    - "With no ledger, no gh or no core binary it still reports from what it could read and says what it could not"
    - "`overlap show` prints the last report with its age; the report is saved outside every repo"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/run.cjs"
      provides: "runOverlap({cwd, home, env, flags, now}) — the whole pipeline, shared by the CLI, the claim/submit check and the sweep"
      exports: ["runOverlap", "RUN_LIMITS"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/report.cjs"
      provides: "renderText(report), toJson(report)"
      exports: ["renderText", "toJson", "REPORT_VERSION"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs"
      provides: "runOverlapCli({argv, cwd, home, env, now}) → {code, stdout, stderr}"
      exports: ["runOverlapCli", "statePaths"]
  key_links:
    - from: "plugins/aoforge/aoforge/bin/aof-tools.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs"
      via: "case 'overlap'"
      pattern: "case 'overlap'"
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/run.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/score.cjs"
      via: "readers → assemble → findings"
      pattern: "findings\\("
---

<objective>
Ship `aof-tools overlap`: one bounded pipeline from every source to the report, the report itself (conflicts and
opportunities apart), `--for` and `--plan` scoping, `overlap show`, and the command's wiring.

Purpose: OVL-02 (conflicts and streamline opportunities shown apart, savings stated), OVL-04 (`aof-tools overlap` on
demand; `--plan` is what plan-objective will call in TRD 99-10) and OVL-05 (works with no ledger, gh or core; every
read bounded). Approve and the inbox (99-07), the inbox hook and the claim/submit check (99-08) and the sweep (99-09)
come later and reuse `runOverlap`.
Output: `lib/overlap/run.cjs`, `report.cjs`, `overlap-cli.cjs`, the hermetic CLI world, tests, the dispatch and help.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/
├── aof-tools.cjs                               ← MODIFY (case 'overlap')
└── lib/
    ├── help.cjs, flag-spec.cjs                 ← MODIFY
    ├── __fixtures__/flag-guard-fixtures.cjs    ← MODIFY (PROBES)
    ├── __fixtures__/overlap-cli-fixtures.cjs   ← CREATE
    └── overlap/
        ├── cli-fixtures.test.cjs               ← CREATE
        ├── run.cjs / run.test.cjs              ← CREATE
        ├── report.cjs / report.test.cjs        ← CREATE
        └── overlap-cli.cjs / overlap-cli.test.cjs ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The CLI module shape to copy (97-02 `lib/projects-cli.cjs`, 97-04 `lib/program/program-cli.cjs`): a pure
`run*Cli({argv, cwd, home, env})` returning `{code, stdout, stderr}`, its own flag parser that rejects an unknown flag
or subcommand before reading anything. Dispatch in `bin/aof-tools.cjs`:

```js
    case 'projects': {
      // aof-tools projects [list | add | remove] — TRD 97-02. ...
      const os = require('os');
      const { runProjectsCli } = require('./lib/projects-cli.cjs');
      const r = runProjectsCli({ argv: args.slice(1), cwd, home: os.homedir(), env: process.env });
      if (r.stdout) process.stdout.write(r.stdout);
      if (r.stderr) process.stderr.write(r.stderr);
      process.exitCode = r.code;
      break;
    }
```

help.cjs COMMANDS entry (`usage`, `summary`, `mutates`, `details`), as `program` has. Mark `overlap` `mutates: true`
now (approve, inbox --ack, sweep and schedule write; TRDs 99-07 to 99-09), so flag-spec.cjs needs an entry: `overlap: { ownParser: true,
reason: 'overlap-cli.cjs rejects an unknown flag or subcommand before it reads or writes anything' }`, and
`__fixtures__/flag-guard-fixtures.cjs` PROBES `'overlap': ['overlap', 'show']`. flag-spec.repo.test.cjs and
help.test.cjs check these against each other and against the dispatcher; dispatch-completeness.test.cjs checks every
COMMANDS key dispatches.

Sources and their modules (TRDs 99-01..05): `local-reader.discoverRepos/readLocal`, `owners.readSessions/ownerOf/
selfSession`, `github-reader.readGitHub`, `footprint.loadMap`, `core-footprint.coreFootprint`, `plans-reader.readPlans`,
`opportunities.streamline`, `assemble.assemble`, `score.findings`. Config: `awareness.sibling_repos` from
`.aoforge/config.json` (read with the config helper the awareness CLI uses); the ledger state from
`work-ledger-client.isConfigured({env, home})`.

State outside every repo: `<runtimeHome(home)>/state/overlap/` (`compat.cjs` `runtimeHome`), moved by
`AOFORGE_OVERLAP_DIR`, as awareness and resources keep theirs (`state/awareness/`, `state/resources/`). Write
`last.json` by tmp + rename (work-ledger-client `writeJsonAtomic` pattern).

The report text, as Mark will read it (pin the shape in report.test.cjs; ids and names from the fixtures):

```
Overlap check, 2026-12-30 21:40 UTC: 3 repos, ledger not set up
Conflicts in active work (1)
  ov-3f2a9c01e4  conflict  o/alpha: PR #7 fix/12-billing (b7) and branch feat/issue-13-x (a5)
    share   files internal/billing/sub.go; subsystems billing; barriers -
    bundle  one PR, owner b7: fold feat/issue-13-x into PR #7
    approve aof-tools overlap approve ov-3f2a9c01e4 --yes   (only after Mark says yes)
Streamline opportunities in planned work (2)
  op-91c0d2aa7e  duplicate  o/alpha 41-02 task 2 and o/beta 7-01 task 1: "CSV export for invoices"
    saving  saves 1 task: do it once and depend on it
Claims with no footprint (1): o/alpha#15
Sources: 2 claims (1 by label, medium), 2 PRs, 1 branch (as of last fetch 2 h ago), 3 worktrees, 4 plans
Skipped: o/gamma (gh: not signed in); 12 worktrees (limit 40)
No ledger: a bundle can be one PR or a sequence, not a ledger batch.
```
</codebase_examples>

<anti_patterns>
- `aof-tools overlap` (the report), `show`, `--for` and `--plan` never create a batch, a wait, a comment or a file in
  any repo: the only write is `<state>/overlap/last.json`. Creating anything is `approve` (TRD 99-07), after Mark.
- Do not fetch, pull or touch another session's worktree (99-02's runner already refuses).
- Do not re-implement scoring or matching in the CLI: call the 99-05 modules.
- Do not import `lib/resources/` (objective 98).
</anti_patterns>

<error_recovery>
- Each reader's failure is a `skipped` entry in the report, never an exit 1. Exit 1 only for a usage error or an
  unwritable state dir (the report is still printed; the error says the save failed).
- `--budget <seconds>` (default 120): each reader gets what is left; a source cut short says so in Skipped.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/projects-cli.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/score.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/assemble.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time. Outermost layer first within each
task (the CLI's observable output before internals).
</context>

<gotchas>
- In-process CLI tests install the gh fake with `client._setRunGh(fake.run)`; the one child-process test (dispatch)
  runs `aof-tools.cjs overlap --no-github --json` with HOME, AOFORGE_PROJECTS_FILE, AOFORGE_WORK_LEDGER_DIR and
  AOFORGE_OVERLAP_DIR pointed at the fixture world, and a PATH with no `gh`.
- `--plan <objective>` reads that objective's TRDs from the CURRENT checkout (the planner just wrote them there,
  possibly unpushed); their owner is the current session's own worktree owner, which is correct here and only here.
- The report must say when it is partial: no gh → "GitHub not read"; no core → nothing (the plugin model is the
  default, not a degradation); ledger not set up → the last line above.
</gotchas>

## Test list

Fixtures (`overlap/cli-fixtures.test.cjs`):

F1. `cliWorld({ledger, gh})` composes 99-02's git world, 99-03's cassettes (repos renamed to the world's origins),
    99-04's plan trees and, with `ledger: true`, `installFakeLedger`; it returns `{cwd, home, env, fake, cleanup}` with
    every path under one temp dir.
F2. wrong-owner: the world's env names session a5 as the running session; b7 and c1 own other worktrees.

CLI, outermost first (`overlap/overlap-cli.test.cjs`):

1. `overlap` prints the two sections in order with the fixture's conflict and opportunities, exit 0, and writes
   `<state>/overlap/last.json` only.
2. `overlap --json` prints the report JSON (`version: 1`, `conflicts`, `opportunities`, `sources`, `ledger`); `--raw`
   is the same.
3. `--for https://github.com/o/alpha/pull/7` keeps only findings with PR 7's unit; `--for fix/12-billing` (a branch of
   the current repo) the same; an unknown subject → exit 1 naming it.
4. `--plan 43` lists the opportunities and sequence-after-active entries of objective 43's TRDs only, exit 0.
5. `--no-github` → no gh call (the fake records none) and "GitHub not read" in Sources; gh failing → Skipped line,
   exit 0.
6. `show` prints the saved report with its age; no saved report → exit 1 "no report yet: run aof-tools overlap".
7. Unknown flag or subcommand → exit 1 before any read (the fakes record no call).
8. Dispatch: `node aof-tools.cjs overlap --no-github --json` in the world exits 0 with JSON; `aof-tools overlap --help`
   prints the usage.
9. wrong-owner: units owned by a5 are labelled `(you)`; b7's and c1's never are; after the run no file in any fixture
   repo or worktree changed (snapshot before and after).

Pipeline (`overlap/run.test.cjs`):

10. `runOverlap` calls the readers in order local → GitHub → plans → core footprints → assemble → findings, with
    limits from RUN_LIMITS overridden by flags.
11. Budget: a reader that uses up the budget leaves the later ones skipped with reason `budget`; the report is still
    built.
12. Core: with the fake ledger installed and a local checkout, PR footprints come from core (`engine: 'core'`), at
    most RUN_LIMITS.corePrs (10); with none, the plugin's.
13. No ledger, no gh, no core: a report from local reads and plans only, exit 0.

Report (`overlap/report.test.cjs`):

14. renderText pins the text above for the fixture report: header, both sections, Claims with no footprint, Sources,
    Skipped and the ledger line; info-level findings hidden unless `all`.
15. toJson: every list an array, ids stable, `generated_at` from `now`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The hermetic CLI world</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cli-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/cli-fixtures.test.cjs</files>
  <action>
Compose, do not copy: `cliWorld({ledger = false, gh = 'ok'})` builds 99-02's `world()`, writes a projects registry
(AOFORGE_PROJECTS_FILE) naming its repos, rewrites 99-03's cassettes to the world's origin slugs (`o/alpha`), copies
99-04's plan trees into the world's main checkout and b7's worktree, and with `ledger: true` installs the fake ledger
(`AOFORGE_LEDGER_BIN`). Env: HOME, AOFORGE_PROJECTS_FILE, AOFORGE_WORK_LEDGER_DIR, AOFORGE_OVERLAP_DIR, AOFORGE_SESSION_ID
(a5's UUID), PATH without gh. Export `cliWorld`, `snapshotAll(world)` and `cleanup`. no_llm_test_data; temp dirs only.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/cli-fixtures.test.cjs exits 0</verify>
  <done>F1 and F2 pass; nothing outside the temp dir is read or written.</done>
  <recovery>If composing the earlier fixtures needs a new option on one of them, add it there with a fixture-test case, in this task's commit.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: run.cjs and report.cjs (test list 10-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/run.cjs, plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/report.cjs, plugins/aoforge/aoforge/bin/lib/overlap/report.test.cjs</files>
  <action>
One test at a time, RED then GREEN. `RUN_LIMITS = {budgetMs: 120000, corePrs: 10, coreMs: 15000}` plus the readers'
own limits. `runOverlap({cwd, home, env, now, flags: {repos, forSubject, plan, all, github: true, local: true,
budgetMs}})` → the report object:

```
deadline = now + budgetMs
repos  = discoverRepos(cwd, registry, config sibling_repos) + flags.repos (slugs with no checkout: GitHub only)
local  = readLocal(repos, limits, budget left); sessions = readSessions(); owner of each worktree via ownerOf
maps   = loadMap(repo.root) per repo (a map that does not parse → warning, default map)
github = readGitHub(slugs) unless --no-github (budget left)
plans  = readPlans(repos with their worktrees and owners); opps = streamline(plans, {maps})
core   = coreFootprint for up to corePrs PRs with a local checkout, while budget lasts
units  = assemble(...); result = findings(units.units, {opportunities: opps, ledger, self})
scope  = forSubject → keep findings with that unit; plan → keep entries with plans of that objective
```
report.cjs renders it (text pinned in case 14; JSON in case 15).
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/run.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/report.test.cjs exits 0</verify>
  <done>Cases 10-15 pass; the pipeline degrades source by source and always returns a report.</done>
  <recovery>If the text format needs a field the report lacks, add it to the report object (and its JSON), not a second computation in the renderer.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: overlap-cli.cjs and the command wiring (test list 1-9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
One test at a time, outermost first. `runOverlapCli({argv, cwd, home, env, now})`:
- no subcommand: flags `--repo OWNER/NAME` (repeatable), `--for <subject>`, `--plan <objective>`, `--all`, `--json`,
  `--raw` (same as --json), `--no-github`, `--no-local`, `--budget <seconds>`; run, print, save `last.json`.
- `show [--json]`: print the saved report and its age.
- anything else → exit 1 with the usage, before reading.
Do not add placeholder subcommands for `approve`, `inbox`, `sweep` or `schedule`: TRDs 99-07 to 99-09 add them
with their tests.
Wire `case 'overlap'` in aof-tools.cjs as `projects` is (comment naming TRD 99-06), the help.cjs entry
(`usage: 'aof-tools overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json]
[--no-github] [--no-local] [--budget <s>] | overlap show [--json]'`, a one-line summary and details saying what it
reads, that it writes only its state file and that approving is separate), the flag-spec entry and the PROBE.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 1-9 pass; help, flag-spec and dispatch tests pass with the new command; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If a help/flag-spec repo test needs the command documented in docs to pass, add only the minimal line it requires and leave the docs proper to TRD 99-10.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/cli-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "ghWrite\|'new'\|'wait'" plugins/aoforge/aoforge/bin/lib/overlap/run.cjs plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs` prints nothing (no writes in this TRD).
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs overlap --help` prints the usage line (there is no `help` command).
</verification>

<success_criteria>
- `aof-tools overlap` gives the two-section report from every source within its budget, with `--for` and `--plan`.
- It runs with no ledger, gh or core binary and says what it skipped.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-06-SUMMARY.md`
</output>
