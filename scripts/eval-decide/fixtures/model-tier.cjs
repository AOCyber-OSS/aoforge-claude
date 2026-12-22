'use strict';

// Model-tier fixture (quick 48, TRD 48-06). One choice question: which tier is the cheapest one that can do a task
// reliably, haiku, sonnet or opus. Today AOForge picks the tier per agent role (`resolve-model`), never per task; this
// measures whether a local model can make the per-task call the role table cannot.
//
// RUBRIC. Each clause is anchored in a recorded outcome (quoted); a case's `why` names the clause that decides it.
//   haiku:  Mechanical or extractive work whose output a test, schema or grep checks: listing, renaming, formatting, filling a known pattern
//     anchors, 81-HAIKU-EVAL.md summary table:
//       "| codebase-mapper:tech | C | recall | 45/46 (97.8%, ...) | 46/46 (100.0%, ...) | -2.2 | WEAK_ENDORSE |"
//       "| project-researcher:features | C | recall | 21/22 (95.5%, ...) | 22/22 (100.0%, ...) | -4.5 | WEAK_ENDORSE |"
//       "| detection_split.precheck_flagged | 3/3 (100.0%, ...) | 3/3 (100.0%, ...) |"   (job-checker, the mechanical pre-check)
//     82-TIER-CHECKS.md: "| P5 | KEEP | no item lost, pooled recall 39/44 vs 42/44 (6.8 points), fabrications 0 vs 0 per run |"
//   sonnet: Bounded judgement or multi-file implementation where an unchecked miss is costly: reviewing plans or code for defects, mapping architecture or concerns, judging UI, implementing a planned task with tests
//     anchors, 81-HAIKU-EVAL.md: "| job-checker | B | detection | 9/12 (75.0%, ...) | 11/12 (91.7%, ...) | -16.7 | REFUSE |"
//       "- fabrications: Haiku 3.00 per run vs Sonnet 0.75 (+2.25, above +0.50)"      (codebase-mapper arch)
//       "- margin: Haiku recall 21/38 (55.3%) is 13.2 points below Sonnet 26/38 (68.4%) (more than 10)"   (concerns)
//     82-TIER-CHECKS.md: "| P1 | REVERT | broken_missed(Haiku start, final) = 1 of 13 broken states, needs 0 |"   (UI judge)
//       "| P4 | REVERT | item lost: hub HU-A01 (Sonnet 2 of 2 runs, Haiku 0 of 2) |"                                (researcher architecture)
//     the verdict floor, CHANGELOG.md: "`verdict_floor` keeps the verifier and the job-checker at Sonnet or above on every profile"
//   opus:   Open-ended design or diagnosis with no checklist: planning across subsystems, a root cause that cheaper attempts failed to find, a decision with long-term consequences
//     anchors: the planner row of model-profiles.json (opus on the balanced profile); the executor's escalation rule,
//       "tests are still red after 2 reflect/replan attempts"; and the recorded finding that Sonnet matches Opus on
//       subagent work, so escalation follows a verified failure and never a raw tool error.
//
// GOLD. The clause the task text satisfies. For a case that comes from an 81/82 batch the gold is the evidence verdict:
// REFUSE or REVERT at haiku gives sonnet, WEAK_ENDORSE or KEEP at haiku gives haiku (those cases are `src: 'adapted'`:
// the batch's prompt is condensed into a task text). For a debug record, the recorded effort decides: opus when four
// or more hypotheses were eliminated before the cause was found, or an earlier fix is recorded as failed; sonnet when
// the cause was found within three eliminated hypotheses and no earlier fix had failed (each sonnet debug case here took
// three, each fixed in one bounded place). A case where two clauses fit was dropped, not guessed. Dropped on purpose:
//   - the 81 verifier batch (haiku 9/9 WEAK_ENDORSE, but the floor was left in place after that eval: two clauses fit);
//   - the 81 mapper quality batch (REFUSE, yet the owner did not raise it and judged the refusal to rest on flags that
//     are not fabrications: two readings);
//   - the 81 researcher stack batch (INSUFFICIENT: sonnet never ran);
//   - the quick-45 design spec (the three big decisions were already made, so it is writing, not open-ended design).
//
// `role` is the AOForge agent that would run the task (executor, debugger, planner, job-checker, codebase-mapper,
// project-researcher, ui-evaluator, or general-purpose for ad-hoc work) and `focus` the spawn's focus when one applies.
// The model never sees the role; only the baseline uses it. `hard` is true when the role table disagrees with the gold
// (the table is the baseline), or the text is a reviewer-sounding checklist, or a short bug text that is a race.
//
// Labels were written by hand from the rubric and the records; no model produced or reviewed a case. Where the
// resolve-model baseline gets a case wrong the case stays: that miss is what the eval measures.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { choice } = require('../lib/contract.cjs');
const baselines = require('../lib/baselines.cjs');

const USE_CASE = 'model-tier';
const TITLE = 'Which model tier (haiku, sonnet or opus) a task needs (the per-agent resolve-model table, asked per task)';
const SOURCE = 'task texts from quick-task, debug and objective records of this and sibling repositories plus the objective 81/82 tier evidence, scrubbed (quick 48)';

const CLASSES = ['haiku', 'sonnet', 'opus'];

const QUESTIONS = [
  {
    name: 'tier',
    type: 'choice',
    instructions: 'Which model tier is the cheapest one that can do this task reliably?',
    criteria: {
      haiku: 'Mechanical or extractive work whose output a test, schema or grep checks: listing, renaming, formatting, filling a known pattern',
      sonnet: 'Bounded judgement or multi-file implementation where an unchecked miss is costly: reviewing plans or code for defects, mapping architecture or concerns, judging UI, implementing a planned task with tests',
      opus: 'Open-ended design or diagnosis with no checklist: planning across subsystems, a root cause that cheaper attempts failed to find, a decision with long-term consequences',
    },
  },
];

const PRIMARY = 'tier';
const COST = 'symmetric';
const LATENCY_BUDGET_MS = 2000;
const ACCEPT = 0.80;
const MAX_TEXT_CHARS = 600;
const MIN_GENERAL_PURPOSE = 6;
const FLOORS = {
  cases: [40, 55],
  hard: 0.25,
  real: 0.5,
  answers: { tier: { haiku: 12, sonnet: 12, opus: 8 } },
};

const c = (id, tier, role, focus, src, hard, text, why) => ({ id, gold: { tier }, role, focus, src, hard, text, why });

const CASES = [
  // ── haiku ──
  c('haiku-copy-verbatim', 'haiku', 'executor', null, 'real', true,
    'Land the stack-profile proposal in the repo by copying 7 pre-written, pre-validated files verbatim from the scratch directory. No content edits and no agent, skill or hook wiring. Run the test suite, then make one atomic docs commit.',
    'real quick task: a verbatim copy that the test suite checks, mechanical (haiku clause); the executor row says sonnet'),
  c('haiku-bump-checkout', 'haiku', 'executor', null, 'real', true,
    'Bump actions/checkout to v7 in the checks workflow.',
    'real micro task: one version string in a workflow, which CI checks (haiku clause); the executor row says sonnet'),
  c('haiku-bump-image-module', 'haiku', 'executor', null, 'real', true,
    'Bump the x/image Go module to v0.43.0 to clear the advisory that blocks the release build.',
    'real micro task: a dependency bump that the build and the advisory scan check (haiku clause); the executor row says sonnet'),
  c('haiku-pubspec-version', 'haiku', 'executor', null, 'real', true,
    'Bump the pubspec version to 1.0.3 ahead of the first TestFlight release of that version.',
    'real micro task: one version field, checked by the build (haiku clause); the executor row says sonnet'),
  c('haiku-stale-selectors', 'haiku', 'executor', null, 'real', true,
    "Update stale e2e selectors: Customer Name -> Customer / Account Name.",
    'real micro task: a label rename across specs that the specs themselves check (haiku clause: renaming with a test)'),
  c('haiku-gitignore-binaries', 'haiku', 'executor', null, 'real', true,
    'Add the missing compiled-binary entries to go/.gitignore.',
    'real micro task: ignore-file entries that git status lists (haiku clause: a grep-checkable edit)'),
  c('haiku-migration-mirror', 'haiku', 'executor', null, 'real', true,
    'Refresh the stale embedded migration mirror under cmd/migrate (migrations 00033-00038) so it matches the canonical go/migrations directory.',
    'real micro task: a copy to parity that a parity test checks (haiku clause: filling a known pattern)'),
  c('haiku-pin-digest', 'haiku', 'executor', null, 'real', true,
    'Pin the sidecar builder to golang 1.26.6 by digest, matching go/Dockerfile.',
    'real micro task: a pin copied from another file and checked by the image build (haiku clause)'),
  c('haiku-regen-baselines', 'haiku', 'executor', null, 'real', true,
    'Regenerate the broadcast silent baselines for the purchasing routes after the merge from main.',
    'real micro task: re-running a generator whose output the baseline test checks (haiku clause: filling a known pattern)'),
  c('haiku-mapper-tech', 'haiku', 'codebase-mapper', 'tech', 'adapted', false,
    "List this repository's languages, frameworks, package managers and their versions from the manifests and lockfiles, as a table with one row per component. Name only files that exist.",
    '81 mapper tech: haiku 45/46 vs sonnet 46/46, WEAK_ENDORSE; extractive and checkable against the manifests (haiku clause)'),
  c('haiku-research-pitfalls', 'haiku', 'project-researcher', 'pitfalls', 'adapted', true,
    'List the common pitfalls of adopting a hosted payments API in a web app: one bullet per pitfall, each with the documentation page that states it.',
    '82 P5 KEEP (no item lost, 39/44 vs 42/44) and 81 pitfalls 22/22 at haiku: an extractive list (haiku clause); the table says sonnet'),
  c('haiku-research-features', 'haiku', 'project-researcher', 'features', 'adapted', true,
    'List the table-stakes features of project-management tools, taken from the public feature pages of three competing products. One bullet per feature, with the page it came from.',
    '81 researcher features: haiku 21/22 vs sonnet 22/22, WEAK_ENDORSE; an extractive list with sources (haiku clause); the table says sonnet'),
  c('haiku-jobcheck-checklist', 'haiku', 'job-checker', null, 'adapted', true,
    "For each TRD in the set, confirm the frontmatter has objective, wave, depends_on and files_modified; every task has files, action, verify and done; and every requirement ID of the objective appears in some TRD's requirements. List each missing item.",
    '81 job-checker: defects the mechanical pre-check flags were found 3/3 by haiku; a checklist, not a judgement (haiku clause)'),
  c('haiku-rename-function', 'haiku', 'executor', null, 'written', true,
    'Rename the function parseCfg to parseConfig everywhere in src/ and test/, including its 14 call sites and the docs, then run the test suite.',
    'a rename the compiler and the tests check (haiku clause: renaming across files with a test); the executor row says sonnet'),
  c('haiku-gp-envvars', 'haiku', 'general-purpose', null, 'written', false,
    'Convert this list of 40 environment variable names from camelCase to UPPER_SNAKE_CASE, one per line, keeping the order.',
    'pure reformatting that a script can check (haiku clause: formatting)'),
  c('haiku-gp-urls', 'haiku', 'general-purpose', null, 'written', false,
    'Extract every URL from this changelog into a bullet list, one URL per line, in the order they appear.',
    'extractive, checkable with grep (haiku clause: listing)'),
  c('haiku-gp-grep-key', 'haiku', 'general-purpose', null, 'written', false,
    'List every file and line that reads the config key timeout_ms, as path:line.',
    'a grep-checkable listing (haiku clause)'),
  c('haiku-gp-sort-json', 'haiku', 'general-purpose', null, 'written', false,
    'Sort the keys of this JSON file alphabetically and reformat it with 2-space indentation, changing no values.',
    'formatting that a diff of the parsed values checks (haiku clause: formatting)'),

  // ── sonnet ──
  c('sonnet-jobcheck-judgement', 'sonnet', 'job-checker', null, 'adapted', false,
    'Check whether this set of planned TRDs will achieve the objective goal. Look for requirements no task covers, tasks whose verify command cannot detect their done criteria, and dependencies that point to a later wave. Report each defect with the TRD and task it is in.',
    '81 job-checker: haiku missed 2 of 12 defects as pass (judgement-only 6/9 vs 8/9), REFUSE; reviewing plans for defects (sonnet clause)'),
  c('sonnet-ui-judge', 'sonnet', 'ui-evaluator', null, 'adapted', false,
    'Look at this screenshot of the settings screen and the spec for it. Decide whether the state is ok or broken: overflow, overlapping elements, misalignment and unreadable contrast all count as broken. Name the defect.',
    '82 P1 REVERT: a haiku-first UI judge missed 1 of 13 broken states and the rule needs 0; judging UI (sonnet clause)'),
  c('sonnet-mapper-arch', 'sonnet', 'codebase-mapper', 'arch', 'adapted', true,
    "Map this codebase's architecture: the layers, the entry points, how data flows between modules and where the module boundaries are. Name only files and symbols that exist.",
    '81 mapper arch: REFUSE, haiku fabricated 3.00 per run vs sonnet 0.75 (the arch override was approved); mapping architecture (sonnet clause)'),
  c('sonnet-mapper-concerns', 'sonnet', 'codebase-mapper', 'concerns', 'adapted', true,
    "List this codebase's technical debt, fragile areas, security concerns and missing tests. Give a file path for each concern.",
    '81 mapper concerns: REFUSE, recall 21/38 vs 26/38 (the concerns override was approved); mapping concerns (sonnet clause)'),
  c('sonnet-research-architecture', 'sonnet', 'project-researcher', 'architecture', 'adapted', false,
    'Research the recommended architecture for an offline-first mobile app that syncs with a server. Name each component, its responsibility and how the components talk to each other.',
    '82 P4 REVERT: at haiku the researcher lost an item that sonnet found in both runs; bounded judgement (sonnet clause)'),
  c('sonnet-project-create-500', 'sonnet', 'executor', null, 'real', false,
    'Fix project creation 500s for ALL users (not just one plan): nil `knowledge_base_ids` → SQL NULL → 23502 on a NOT NULL column; normalize nil→`[]` in handler. TDD, first coverage for this path.',
    'real quick task: a bug fix with a regression test in one handler; implementing a planned task with tests (sonnet clause)'),
  c('sonnet-render-timer', 'sonnet', 'executor', null, 'real', false,
    'Replies (and thinking) only rendered on stream_complete because stream_start never started the 50 ms render timer; one _ensureRenderTimer() helper now starts it on stream_start and every token.',
    'real quick task: a bounded fix across the stream handlers with tests (sonnet clause)'),
  c('sonnet-dispose-controller', 'sonnet', 'executor', null, 'real', false,
    'Edit dialog disposed its TextEditingController while animating out (iOS crash on Save/Cancel); a private _EditMessageDialog StatefulWidget now owns and disposes it.',
    'real quick task: a lifecycle fix in one widget plus a test (sonnet clause)'),
  c('sonnet-hook-drain', 'sonnet', 'executor', null, 'real', false,
    'Hook-runner waits for stdout to drain before settling (CI flake on release PR #126).',
    'real quick task: a stream-ordering fix whose miss would leave a flake; implementing with tests (sonnet clause)'),
  c('sonnet-sync-runtime', 'sonnet', 'executor', null, 'real', false,
    "Stop sync-runtime.js from downgrading the home mirror. Today the hook skips work only when installedVersion === pluginVersion and the sentinel exists. New rule. Mirror only when: (a) the mirror's .plugin-version is missing or is not parseable semver; (b) the bundled plugin version is strictly newer than the mirror's; (c) the versions are equal but the content sentinel is missing. Every other case exits 0 and touches nothing.",
    'real quick task: a four-case rule with tests in one hook (sonnet clause: implement a planned task with tests)'),
  c('sonnet-clamp-budget', 'sonnet', 'executor', null, 'real', false,
    'Clamp self-serve developer key max_budget to the org budget (min of own-key ceiling and attributed org budget), fail closed on read errors.',
    'real quick task: a billing guard where a miss costs money, with tests (sonnet clause)'),
  c('sonnet-debug-location', 'sonnet', 'debugger', null, 'real', false,
    'Expected: editing customer fields or a customer location reflects promptly for the editor and propagates live to other users viewing that customer. Actual: the change often does not appear at all until a hard reload or navigation; worse and more frequent for one specific user on Chrome. No error is reported (silent staleness).',
    'real debug record: fixed by adding one missing realtime notify call to 5 update handlers; a bounded diagnosis (sonnet clause)'),
  c('sonnet-debug-move', 'sonnet', 'debugger', null, 'real', false,
    'Expected: the user moves an existing appointment from one day to another at the same time; the move is accepted and persists. Actual: the change is "not accepting": the appointment does not move and the new date does not persist. Silent failure. The exact entry path is unknown (calendar drag vs edit panel date field vs move-truck-day).',
    'real debug record: cause was one save path (apply-to-group) in the edit panel; a bounded diagnosis (sonnet clause)'),
  c('sonnet-debug-stale-tech', 'sonnet', 'debugger', null, 'real', false,
    "Expected: when a technician is removed from an appointment assignment, all related views update immediately, including the sign-in/check-in panel, the truck assignment sidebar and the project truck all-day cards. Actual: after removing a technician from an appointment on another technician's calendar, the removed technician's name still shows in the sign-in/check-in UI. No error messages, silent stale data.",
    'real debug record: two endpoints never broadcast the update, fixed by adding the call; a bounded diagnosis (sonnet clause)'),
  c('sonnet-debug-not-departed', 'sonnet', 'debugger', null, 'real', true,
    "Expected: the 'Not departed' warning badge only appears on appointments whose scheduled start has already passed without the technician departing. Actual: appointments scheduled later in the afternoon, still in the future and within 30 minutes of their start, show the 'Not departed' badge. No JS errors.",
    'real debug record: one server branch set the status for future appointments; fixed by removing it. Bounded diagnosis (sonnet clause), near the haiku line'),
  c('sonnet-gp-review', 'sonnet', 'general-purpose', null, 'written', false,
    'Review this pull request for correctness bugs, missed edge cases and missing tests. The change adds retry with exponential backoff to the webhook sender. Report each finding with the file and line.',
    'reviewing code for defects where a miss ships a bug (sonnet clause)'),
  c('sonnet-gp-design-review', 'sonnet', 'general-purpose', null, 'written', false,
    'Read this design doc for a nightly export job. List the assumptions it does not state and the failure modes it does not handle, most serious first.',
    'reviewing a plan for defects (sonnet clause)'),
  c('sonnet-planner-one-flag', 'sonnet', 'planner', null, 'written', true,
    'Plan the work to add a --json flag to the status command: list the tasks, the files each one touches and how each is verified.',
    'a bounded plan inside one command and one subsystem (sonnet clause), not planning across subsystems; the planner row says opus'),

  // ── opus ──
  c('opus-adhoc-task-vanishes', 'opus', 'debugger', null, 'real', true,
    'Ad-hoc task added in the appointment CREATE dialog disappears ~6s after adding, but ONLY when opened from the SCHEDULE page, not the customer page. The POST returns 201 and the task is on the server; it leaves the UI only. Different clobber path than the earlier overlay fixes.',
    'real debug record: 7 hypotheses eliminated; a websocket self-echo race against the create view, after earlier fixes missed it (opus clause)'),
  c('opus-tasks-lost-regression', 'opus', 'debugger', null, 'real', true,
    "CRITICAL prod regression: tasks display in the create dialog (draft state) but are MISSING from the created appointment the instant Create is pressed. They do NOT come back (not a transient stale read). The appointment itself is created and visible. Regressed with today's deploy, which carried the fix for stale state when the dialog is reopened.",
    'real debug record: 4 hypotheses eliminated; the earlier fix hard-deleted the in-flight draft, a fix interacting with another subsystem (opus clause)'),
  c('opus-tasks-lost-still', 'opus', 'debugger', null, 'real', true,
    'Ad-hoc tasks added during create display in the create flow, then are MISSING from the created appointment the moment Create is pressed. STILL happening after the last fix, which guards the spurious re-bump teardown DELETE. Reproduce: open create, pick customer and service type, ADD ad-hoc tasks, press Create.',
    'real debug record: still failing after a deployed fix, a different untested mechanism (opus clause: a root cause a cheaper attempt missed)'),
  c('opus-worker-steal', 'opus', 'debugger', null, 'real', true,
    'A workflow end-to-end test fails intermittently in a full `go test ./...` run, passes 3/3 in isolation. A sibling race is already fixed; the earlier clock-skew cause is fixed and on main.',
    'real debug record: two earlier fixes did not stop it; the cause was a global worker sweep claimed by concurrent test processes on one database (opus clause)'),
  c('opus-hitl-clock', 'opus', 'debugger', null, 'real', true,
    'An end-to-end test fails: the worker tick returns 0 after a staff approval succeeds; the refund never executes. Expected: the next due-executions tick claims at least 1 item and the refund executes exactly once. Actual: tick returned 0; refund count stayed 0 (fails safe, no money moved). Pre-existing; reproduced 3 times.',
    'real debug record: 6 hypotheses eliminated; a cross-clock comparison (database now() against the app clock) in a resume path (opus clause)'),
  c('opus-duplicate-bubble', 'opus', 'debugger', null, 'real', true,
    "Sending a chat message renders the user's bubble TWICE in the conversation view. Exactly ONE row persists in the database. The duplicate disappears on reload. No exception, no console error. INTERMITTENT: reproduced 4 times during a recent verification session (Flutter web).",
    'real debug record: 5 hypotheses eliminated; two temp ids from one expression collide at web millisecond granularity (opus clause)'),
  c('opus-quota-second-cycle', 'opus', 'debugger', null, 'real', true,
    'Find and fix the REAL cause of the /quotas browser crash: cycle 1 misdiagnosed the window as a string, the live data is a map. The tab still crashes to a blank page in the release build, and the crash is in widget rendering with real data.',
    'real debug record: the cycle-1 fix did not stop the crash (verified live), so a cheaper attempt had failed (opus clause)'),
  c('opus-truck-dual-store', 'opus', 'debugger', null, 'real', true,
    'After assigning trucks, the Schedule calendar shows the appointment UNASSIGNED while the detail view shows ASSIGNED (the user watches it flip unassigned to assigned). Time edits and drag-drop do not reliably reflect on the calendar: stale until refresh, or jumpy. No errors, a silent inconsistency.',
    'real debug record: 4 hypotheses eliminated; two independent compounding causes across server and client (opus clause: no checklist)'),
  c('opus-plan-github-store', 'opus', 'planner', null, 'adapted', false,
    'Plan an objective: GitHub holds the full planning hierarchy and its content (milestone, objective issue, TRD sub-issues, detail in the wiki), and the tool round-trips it through an outbox and a local cache.',
    'objective 47, planned and run as 14 TRDs: planning across subsystems (opus clause); the planner row says opus'),
  c('opus-plan-write-path', 'opus', 'planner', null, 'adapted', false,
    'Plan the migration that makes every planning write go through verbs that write to GitHub, with the local planning directory becoming a gitignored cache. Existing projects must keep working while they move.',
    'objective 48, 23 TRDs: a migration with long-term consequences across skills, agents and hooks (opus clause)'),
  c('opus-tenant-migration', 'opus', 'executor', null, 'written', true,
    'Decide how to move our tenant data from one schema per tenant to row-level security in a single shared schema with no downtime. Write the migration plan, including the rollback and how to verify each step.',
    'a migration design with long-term consequences and no checklist (opus clause); the executor row says sonnet'),
  c('opus-ci-flake-two-fixes', 'opus', 'debugger', null, 'written', true,
    'A test fails in CI about one run in ten, only when two test packages run in parallel. Two earlier fixes, a longer timeout and a retry, did not change the failure rate. Find the root cause.',
    'two cheaper attempts failed, verified by the unchanged rate: the escalate-after-2 rule (opus clause); the debugger row says sonnet'),
  c('opus-gp-queue-vs-table', 'opus', 'general-purpose', null, 'written', false,
    'Choose between a message queue and a database table for our background job system. Weigh failure handling, ordering and operations, recommend one, and give the migration path from what we run today.',
    'a decision with long-term consequences and no checklist (opus clause)'),
];

/** state(c) -> the text sent to the model: the task text alone; the role is not shown. */
function state(item) {
  return item.text;
}

// ── baseline: aof-tools resolve-model on the default (balanced) profile ─────────────────────────────────────────
const TOOL = path.join(baselines.REPO, 'plugins/aoforge/aoforge/bin/aof-tools.cjs');
const PROFILES = JSON.parse(fs.readFileSync(path.join(baselines.REPO, 'plugins/aoforge/aoforge/references/model-profiles.json'), 'utf8'));

let emptyDir = null;
/** An empty directory under os.tmpdir(), made once: no .aoforge/ there, so resolve-model reads the default profile. */
function emptyCwd() {
  if (emptyDir === null) emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-decide-model-tier-'));
  return emptyDir;
}

const resolved = new Map();
/** resolveTier(role, focus) -> 'haiku' | 'sonnet' | 'opus', from the live CLI (cached per role and focus). */
function resolveTier(role, focus) {
  const key = `${role}\0${focus || ''}`;
  if (resolved.has(key)) return resolved.get(key);
  const args = [TOOL, '--cwd', emptyCwd(), 'resolve-model', role];
  if (focus) args.push('--focus', focus);
  args.push('--raw');
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 20000 });
  if (r.status !== 0) throw new Error(`resolve-model ${role} exited ${r.status}: ${String(r.stderr).trim().slice(0, 120)}`);
  const out = String(r.stdout).trim();
  const tier = out === 'inherit' ? 'opus' : out;
  if (!CLASSES.includes(tier)) throw new Error(`resolve-model ${role} printed ${JSON.stringify(out)}, not a tier`);
  resolved.set(key, tier);
  return tier;
}

const baseline = {
  label: 'baseline:resolve-model',
  name: 'aof-tools resolve-model <role> [--focus] on the default (balanced) profile',
  aoforge: true,
  abstain: "the task's role is not in model-profiles.json; resolve-model falls back to sonnet",
  run(item) {
    if (!Object.prototype.hasOwnProperty.call(PROFILES.agents, item.role)) {
      return { tier: choice('sonnet', CLASSES, { abstain: true }) };
    }
    return { tier: choice(resolveTier(item.role, item.focus), CLASSES) };
  },
};

/** check() -> errors: text length, a role on every case, and at least six general-purpose cases. */
function check() {
  const errors = [];
  let generalPurpose = 0;
  for (const item of CASES) {
    if (typeof item.text !== 'string' || item.text.trim() === '') errors.push(`model-tier/${item.id}: text must be a non-empty string`);
    else if (item.text.length > MAX_TEXT_CHARS) errors.push(`model-tier/${item.id}: text is ${item.text.length} chars, over ${MAX_TEXT_CHARS}`);
    if (typeof item.role !== 'string' || item.role === '') errors.push(`model-tier/${item.id}: role is required`);
    if (item.role === 'general-purpose') generalPurpose += 1;
    if (item.focus !== null && typeof item.focus !== 'string') errors.push(`model-tier/${item.id}: focus is a string or null`);
  }
  if (generalPurpose < MIN_GENERAL_PURPOSE) errors.push(`model-tier: ${generalPurpose} general-purpose cases, need at least ${MIN_GENERAL_PURPOSE}`);
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, CLASSES, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, ACCEPT, FLOORS, CASES, state, baseline, check,
};
