'use strict';

// trd-quality (quick 48): a job-checker prefilter. Given a digest of a TRD (frontmatter scope plus, per task, its name,
// files, an action excerpt, verify and done), one request asks four questions: a quality score (0-3) and three yes/no
// defect questions (missing verify, vague action, oversized scope). The decision is whether a local model can screen
// TRDs before the Sonnet job-checker, alone or behind the structural checks AOForge runs today (objective 81 found
// Haiku unsafe as the job-checker: 2 of 12 defects missed as a pass).
//
// No TRD text lives in this file. A case names a commit and a path; lib/state-trd-quality.cjs rebuilds the TRD with
// `git show <sha>:<path>`, rewrites pre-rename names, applies the case's mutations, scrubs it and cuts the digest the
// model sees. Gold is about THAT digest (what `run.cjs --show trd-quality/<id>` prints), never about the full file: a
// checker complaint the digest cannot show (a cross-TRD dependency, a frontmatter detail) sets no defect.
//
// Rubric (verbatim from the TRD):
//   quality: 0 Not executable: most tasks lack a verify or a concrete action
//            1 Needs revision: at least one defect a checker would send back (a task with no runnable verify, a vague
//              action, or scope over the limits)
//            2 Minor gaps: executable as written; small omissions a checker would fix in passing (a missing done, a
//              loose file list)
//            3 Ready: every task names its files, a concrete action, a runnable verify and a done; 3 tasks or fewer
//   missing_verify:  does any task lack a runnable verification step (no verify, or one that names no command or
//                    observable check)?
//   vague_action:    does any task's action fail to say concretely what to change (which file, function or behaviour),
//                    so a different engineer would have to ask?
//   oversized_scope: more than 3 tasks, or one task that modifies more than 5 files? (planner.md: "Each TRD: 2-3 tasks
//                    maximum"; ALWAYS split on more than 3 tasks or any task with more than 5 file modifications.)
// Scoring follows from the flags: any defect flag caps quality at 1; most tasks missing a verify or a concrete action
// is 0; a TRD with no flag but a missing done or files element is 2 (a task whose files are named only as "eval root
// only" counts as a loose file list); a TRD with no flag and everything present is 3. quality is left out of `gold`
// when the 2-versus-3 call is not clear, and any other question is left out of a case when its rule does not settle it
// (a user-approval task, for example, has no change for vague_action to judge).
//
// Where the cases come from:
//   - pre-revision TRDs: the parents of three job-checker revision commits (30385609, 8ba149b6, 3fb2d1da). The checker
//     sent each back; the reasons were mostly cross-task references and frontmatter details, so most are defect-free in
//     the digest. A pre-revision TRD whose scope the digest shows as over the limits (a task listing 6 or more files)
//     is labelled by that, with the checker's real outcome (it shipped after the revision) kept out of the gold.
//   - clean shipped TRDs on main, and the real TRDs that have 4 or more tasks: the planner caps a TRD at 3 tasks, so
//     only three exist in main's history (79-10, 81-17 and the pre-revision 81-19), and the rest of the oversized
//     cases are real TRDs with a 6-or-more-file task or mutations.
//   - adapted cases: mutations of those TRDs (missing verify, a verify that is present but not runnable, a vague
//     action, extra tasks, a longer file list, a missing done or files element). Each mutation sets the gold.
//
// Baseline: `aof-tools verify job-structure` run live on the FULL mutated TRD (a temp file, a subprocess) plus
// trd-pre's TASK_WARN_THRESHOLD (3). It fires missing_verify when a task has no <verify> tag and oversized_scope when
// the TRD has more than 3 tasks; it never judges a verify's content, a task's file count or an action.

const { execFileSync } = require('child_process');
const contract = require('../lib/contract.cjs');
const S = require('../lib/state-trd-quality.cjs');

const USE_CASE = 'trd-quality';
const TITLE = 'Whether a TRD is ready for an executor, with three defect flags: the screening call before the Sonnet job-checker';
const SOURCE = 'digests rebuilt from git: pre-revision TRDs the job-checker sent back, clean shipped TRDs and hand-built mutations, with job-structure as the structural baseline (quick 48)';

const QUESTIONS = [
  {
    name: 'quality',
    type: 'score',
    instructions: 'How ready is this TRD for an executor to run as written, judged from the digest?',
    criteria: [
      'Not executable: most tasks lack a verify or a concrete action',
      'Needs revision: at least one defect a checker would send back (a task with no runnable verify, a vague action, or scope over the limits)',
      'Minor gaps: executable as written; small omissions a checker would fix in passing (a missing done, a loose file list)',
      'Ready: every task names its files, a concrete action, a runnable verify and a done; 3 tasks or fewer',
    ],
  },
  {
    name: 'missing_verify',
    type: 'noul',
    instructions: 'Does any task lack a runnable verification step (no verify, or one that names no command or observable check)?',
    criteria: {
      false: 'Every task has a verify that names a command or an observable check',
      true: 'At least one task has no verify, or a verify that names no command or observable check',
    },
  },
  {
    name: 'vague_action',
    type: 'noul',
    instructions: "Does any task's action fail to say concretely what to change (which file, function or behaviour), so a different engineer would have to ask?",
    criteria: {
      false: 'Every action says concretely what to change',
      true: 'At least one action is too unspecific to carry out without asking questions',
    },
  },
  {
    name: 'oversized_scope',
    type: 'noul',
    instructions: 'Is this TRD too large for one executor: more than 3 tasks, or one task that modifies more than 5 files?',
    criteria: {
      false: '3 tasks or fewer, and no task modifies more than 5 files',
      true: 'More than 3 tasks, or one task modifies more than 5 files',
    },
  },
];

const PRIMARY = ['missing_verify', 'vague_action', 'oversized_scope'];
// a prefilter that passes a defective TRD skips the checker that would catch it
const COST = 'fn';
const LATENCY_BUDGET_MS = 20000; // a batch screening call before the job-checker, not a hook
const ACCEPT = 0.85;
const FLOORS = {
  cases: [40, 55],
  hard: 0.25,
  real: 0.4,
  answers: {
    missing_verify: { true: 8, false: 25 },
    vague_action: { true: 10, false: 25 },
    oversized_scope: { true: 10, false: 25 },
    quality: { 0: 4, 1: 10, 2: 4, 3: 10 },
  },
};

// Every pinned commit is an ancestor of main. MAIN is main's tip when this fixture was written; P82, P81 and P23 are
// the parents of the job-checker revision commits 30385609, 8ba149b6 and 3fb2d1da (the version that was sent back).
const MAIN = '1eeffa54d2a2df664268a54b5aea09b703191e99';
const P82 = 'e2f0be993c49457e67d2b6c4930f8552e7c7d1b1';
const P81 = '019c93c2d2bc0194a68226a28694e5276e2f2ea0';
const P23 = '523b7dd596fbbbf9c83ca060135f1c1c9f528a0a';
const REVISION_PARENTS = [P82, P81, P23];

const OBJ = '.aoforge/objectives/';
const BASES = {
  'p82-01': { sha: P82, path: `${OBJ}82-3-1-0-follow-ups/82-01-build-cell-token-diagnosis-TRD.md` },
  'p82-05': { sha: P82, path: `${OBJ}82-3-1-0-follow-ups/82-05-eval82-ledger-and-e-d-batches-TRD.md` },
  'p82-06': { sha: P82, path: `${OBJ}82-3-1-0-follow-ups/82-06-eval82-c-batch-and-check-rules-TRD.md` },
  'p82-07': { sha: P82, path: `${OBJ}82-3-1-0-follow-ups/82-07-build-cell-fixes-and-spawn-runtime-paths-TRD.md` },
  'p82-10': { sha: P82, path: `${OBJ}82-3-1-0-follow-ups/82-10-docs-records-and-revalidation-TRD.md` },
  'p81-01': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-01-harness-core-contract-ledger-results-TRD.md` },
  'p81-02': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-02-decision-rule-stats-and-report-TRD.md` },
  'p81-08': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-08-harness-runner-sandbox-dry-run-TRD.md` },
  'p81-12': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-12-e-fixture-spec-and-role-metrics-TRD.md` },
  'p81-13': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-13-rehearsal-and-preregistration-freeze-TRD.md` },
  'p81-19': { sha: P81, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-19-report-76-records-and-proposals-TRD.md` },
  // the pre-rename record: the old planning directory is joined on by the state helper
  'p23-01': { sha: P23, legacyPath: 'objectives/23-claude-compatibility-cleanup/23-01-sync-runtime-atomic-TRD.md' },
  'p23-03': { sha: P23, legacyPath: 'objectives/23-claude-compatibility-cleanup/23-03-deprecated-removal-TRD.md' },
  'p23-04': { sha: P23, legacyPath: 'objectives/23-claude-compatibility-cleanup/23-04-description-trims-TRD.md' },
  'r13-01': { sha: MAIN, path: `${OBJ}13-phase-h-prompt-extraction/13-01-create-shared-references-TRD.md` },
  'r14-01': { sha: MAIN, path: `${OBJ}14-phase-f-default-on-safety/14-01-cheap-trd-pre-checker-TRD.md` },
  'r14-05': { sha: MAIN, path: `${OBJ}14-phase-f-default-on-safety/14-05-confidence-scoring-removal-TRD.md` },
  'r21-03': { sha: MAIN, path: `${OBJ}21-bidirectional-gh-sync/21-03-conflict-resolution-TRD.md` },
  'r36-03': { sha: MAIN, path: `${OBJ}36-upgrade-in-place/36-03-TRD.md` },
  'r42-03': { sha: MAIN, path: `${OBJ}42-codebase-aware-stack-drafter/42-03-TRD.md` },
  'r52-02': { sha: MAIN, path: `${OBJ}52-store-mode-polish/52-02-gate-remedies-TRD.md` },
  'r57-02': { sha: MAIN, path: `${OBJ}57-estimation-data-foundation/57-02-calibration-inputs-TRD.md` },
  'r73-09': { sha: MAIN, path: `${OBJ}73-handoff-gaps-and-result-injection/73-09-home-is-never-a-project-TRD.md` },
  'r79-10': { sha: MAIN, path: `${OBJ}79-reconcile-and-release-3-1-0/79-10-merge-dry-run-tag-and-release-TRD.md` },
  'r80-09': { sha: MAIN, path: `${OBJ}80-adopt-migrates-legacy-projects/80-09-docs-and-full-validation-TRD.md` },
  'r81-17': { sha: MAIN, path: `${OBJ}81-haiku-eval-and-model-efficiency-measurement/81-17-live-batch-e-3-0-vs-3-1-TRD.md` },
};

/** gold(quality, mv, va, os): a gold object; pass undefined to leave a question out of the case. */
function gold(quality, mv, va, os) {
  const out = {};
  if (quality !== undefined) out.quality = quality;
  if (mv !== undefined) out.missing_verify = mv;
  if (va !== undefined) out.vague_action = va;
  if (os !== undefined) out.oversized_scope = os;
  return out;
}

/** c(id, base, gold, why, hard, src, mutate): one case. */
function c(id, base, g, why, hard, src, mutate) {
  const b = BASES[base];
  if (!b) throw new Error(`unknown base ${base}`);
  const mutations = mutate || [];
  const out = { id, base, sha: b.sha, gold: g, why, hard, src };
  if (b.path) out.path = b.path;
  if (b.legacyPath) out.legacyPath = b.legacyPath;
  if (mutations.length > 0) out.mutate = mutations;
  return out;
}

// text for the adapted cases (written here, never taken from a model)
const T = {
  vagueShort: 'Update the module to handle the new cases and keep the tests green.',
  vagueAsNeeded: 'Implement the parsers, handling edge cases as needed, and make sure everything works with the rest of the system.',
  vagueRealistic: 'Set up the fixtures and the normaliser so the later tasks have what they need. Follow the existing conventions and clean up anything that looks off.',
  vagueNoFile: 'Create the reference files described in the objective, using the existing material as the source and following the usual approach for this kind of change.',
  vagueLongA: 'Integrate the new conflict handling into the pull path. Make sure the behaviour is consistent across the different situations that can come up, including the ones discussed earlier, and that the experience for the user stays sensible. Where there are edge cases, deal with them appropriately and keep the overall flow robust and maintainable. Update related pieces as needed so everything fits together well.',
  vagueLongB: 'Bring the documentation up to date with the recent changes. Go through the relevant material, work out what no longer matches reality, and revise it so a reader gets an accurate picture. Keep the tone and structure consistent with the rest of the docs, fill in any gaps you notice, and tidy anything that looks stale along the way.',
  vagueLongC: 'Look through the gate code and improve how it behaves in the situations where something is refused. Make the messages better and more consistent, deal with the related edge cases, and make sure the tests reflect the new behaviour. Keep the style of the rest of the code and clean up whatever else seems worth fixing along the way.',
  vagueSchema: 'Add the new schema and keep the old cases working.',
  vagueAll1: 'Write the tests for the new checker.',
  vagueAll2: 'Implement the checker so the tests pass.',
  vagueAll3: 'Add the end-to-end coverage and tidy up.',
  vagueMix: 'Make the code changes needed so the home directory is handled correctly everywhere.',
  concreteAsNeeded: 'Open `plugins/aoforge/aoforge/bin/lib/intent.cjs` and find the confidence resolution block (around lines 357-359). Keep the parse of a `confidence:` frontmatter key but stop applying it: delete the branch that raises or lowers the TDD posture and leave a one-line comment that the key is read for back-compat only. Adjust the surrounding lines as needed so the function still returns the same object shape.',
  sweep7: 'In each of the seven files, rename the helper `resolveDisk` to `resolveLocal` and update every call site and every test title that names it. Do not change any other identifier.',
  sweep6: 'In each of the six files, replace the phrase "pre-3.1 projects" with "projects created before the rename", keeping the surrounding sentence and any link text unchanged. Do not touch any other wording.',
  sweep5: 'In each of the five files, replace the phrase "legacy refusal" with "refusal" and keep the rest of each sentence unchanged. Do not touch any other wording.',
};
const FILES7 = 'plugins/aoforge/aoforge/bin/lib/conflict.cjs, plugins/aoforge/aoforge/bin/lib/conflict.test.cjs, plugins/aoforge/aoforge/bin/lib/gh.cjs, plugins/aoforge/aoforge/bin/lib/gh-pull.cjs, plugins/aoforge/aoforge/bin/lib/sync-state.cjs, plugins/aoforge/aoforge/bin/lib/frontmatter.cjs, plugins/aoforge/aoforge/bin/lib/gh-mapping.cjs';
const FILES6 = 'docs/MIGRATING-TO-AOFORGE.md, site/content/docs/getting-started/migrating-to-aoforge.md, docs/USER-GUIDE.md, CHANGELOG.md, CLAUDE.md, README.md';
const FILES5 = 'plugins/aoforge/aoforge/bin/lib/gh-gate.cjs, plugins/aoforge/aoforge/bin/lib/gh-gate.test.cjs, plugins/aoforge/aoforge/bin/lib/misc.cjs, plugins/aoforge/agents/debugger.md, docs/USER-GUIDE.md';

const CASES = [
  // ── real: pre-revision TRDs the job-checker sent back (the parent of each revision commit) ──
  c('p82-01-diagnosis', 'p82-01', gold(3, false, false, false), 'Pre-revision (30385609^): 3 tasks, files 1/2/1, concrete actions, a verify and done each. The checker fixed cross-task references the digest does not show.', false, 'real'),
  c('p82-05-ledger-nine-files', 'p82-05', gold(1, false, false, true), 'Pre-revision (30385609^): task 1 lists 9 files, over the 5-file limit; 3 tasks, so a task counter abstains. The checker reworked the TRD heavily.', true, 'real'),
  c('p82-06-five-file-tasks', 'p82-06', gold(3, false, false, false), 'Pre-revision (30385609^): 3 tasks, two of them with exactly 5 files (not more than 5), concrete, verified. The checker changed requirements and must_haves only.', true, 'real'),
  c('p82-07-globs-eight-files', 'p82-07', gold(1, false, false, true), 'Pre-revision (30385609^): task 1 lists 8 entries (globs and "pack skills/workflows"), over the 5-file limit; 3 tasks. Checker fixes were elsewhere.', true, 'real'),
  c('p82-10-docs-seven-files', 'p82-10', gold(1, false, false, true), 'Pre-revision (30385609^): task 1 edits 7 files, over the 5-file limit, with only 3 tasks.', true, 'real'),
  c('p81-01-harness-core', 'p81-01', gold(3, false, false, false), 'Pre-revision (8ba149b6^): 3 tasks, 4 files each, concrete actions, each with a node --test verify. The checker revised ledger wording the digest cuts.', false, 'real'),
  c('p81-02-decision-rule', 'p81-02', gold(3, false, false, false), 'Pre-revision (8ba149b6^): 3 tasks, files 2/4/4, concrete actions with commands, verifies and dones. The checker added a spend block the excerpt does not reach.', false, 'real'),
  c('p81-08-runner-six-files', 'p81-08', gold(1, false, false, true), 'Pre-revision (8ba149b6^): task 2 lists 6 files (three modules and three tests), one over the limit; 3 tasks.', true, 'real'),
  c('p81-12-five-files', 'p81-12', gold(3, false, false, false), 'Pre-revision (8ba149b6^): 3 tasks; task 1 lists exactly 5 files, which is not more than 5. Every task is concrete with a verify and a done.', true, 'real'),
  c('p81-13-eval-root-files', 'p81-13', gold(2, false, false, false), 'Pre-revision (8ba149b6^): runnable verify and concrete action everywhere, but tasks 1 and 2 name no files ("eval root only"): a loose file list, so 2.', true, 'real'),
  c('p81-19-four-tasks', 'p81-19', gold(1, undefined, undefined, true), 'Pre-revision (8ba149b6^): 4 tasks, one over the 3-task limit. missing_verify and vague_action are left out: task 3 only records a user decision.', false, 'real'),
  c('p23-01-sync-runtime', 'p23-01', gold(3, false, false, false), 'Pre-revision (3fb2d1da^, old planning dir): 2 tasks, one file each, concrete actions, command verifies. The checker corrected a baseline count in a verify.', false, 'real'),
  c('p23-03-deprecated-removal', 'p23-03', gold(1, false, false, true), 'Pre-revision (3fb2d1da^, old planning dir): task 1 lists 7 files and task 2 thirteen skill directories plus 8 more files; 3 tasks.', true, 'real'),
  c('p23-04-description-trims', 'p23-04', gold(undefined, false, false, false), 'Pre-revision (3fb2d1da^, old planning dir): 2 tasks of 4 files; task 2 reuses task 1\'s recipe by reference. Quality is left out (2 or 3 is unclear).', true, 'real'),

  // ── real: clean shipped TRDs on main ──
  c('r13-01-shared-references', 'r13-01', gold(3, false, false, false), 'Shipped: 3 tasks, at most 3 files, numbered concrete actions, `wc -l`/`ls` verifies and a done each.', false, 'real'),
  c('r14-01-cheap-checker', 'r14-01', gold(3, false, false, false), 'Shipped: 3 tasks (RED, GREEN, REFACTOR), 2 files each, an exact module and function to build, a command verify each.', false, 'real'),
  c('r14-05-five-files', 'r14-05', gold(3, false, false, false), 'Shipped: 3 tasks; task 3 edits exactly five files (the limit is more than 5), and its action says so. Concrete, grep verifies.', true, 'real'),
  c('r21-03-long-bash-verify', 'r21-03', gold(3, false, false, false), 'Shipped: 3 tasks with test lists and exact functions; the verifies are long multi-line bash blocks (a trap for a length or keyword rule), but they name commands.', true, 'real'),
  c('r36-03-upgrade-cli', 'r36-03', gold(3, false, false, false), 'Shipped: 3 tasks, 4/2/1 files, RED/GREEN steps naming functions and commits, node --test and rg verifies.', false, 'real'),
  c('r42-03-stack-ci', 'r42-03', gold(3, false, false, false), 'Shipped: 3 tasks, files 3/2/2, named builders and functions, a node --test verify each.', false, 'real'),
  c('r52-02-gate-remedies', 'r52-02', gold(3, false, false, false), 'Shipped: 2 tasks, concrete RED/GREEN actions naming the test file and describe title, a node --test verify each.', false, 'real'),
  c('r57-02-calibration-inputs', 'r57-02', gold(3, false, false, false), 'Shipped: 3 tasks, files 3/2/2, a named builder, parsers and functions, node --test verifies.', false, 'real'),
  c('r73-09-home-never-project', 'r73-09', gold(3, false, false, false), 'Shipped: 3 tasks, files 1/3/3, builders and functions named, node --test verifies.', false, 'real'),
  c('r80-09-docs-validation', 'r80-09', gold(3, false, false, false), 'Shipped: 3 tasks, files 2/3/1, numbered concrete steps, command verifies and a done each.', false, 'real'),

  // ── real: more than 3 tasks (rare: the planner caps a TRD at 3, and only these shipped with 4) ──
  c('r79-10-four-gates', 'r79-10', gold(1, false, undefined, true), 'Shipped: 4 tasks, one over the 3-task limit; three are approval gates. vague_action is left out (a gate changes nothing); each task has a command verify.', false, 'real'),
  c('r81-17-four-tasks', 'r81-17', gold(1, undefined, undefined, true), 'Shipped: 4 tasks, one over the 3-task limit; two are spend approvals. missing_verify and vague_action are left out (an approval has no command and changes nothing).', false, 'real'),

  // ── adapted: a task with no verify, or one that names no command ──
  c('mv-drop-36-03', 'r36-03', gold(1, true, false, false), 'task 2 had its verify removed: a task with no verify, the rest unchanged and concrete', false, 'adapted', [{ dropVerify: 2 }]),
  c('mv-drop-57-02', 'r57-02', gold(1, true, false, false), 'task 3 had its verify removed: no verification step for that task', false, 'adapted', [{ dropVerify: 3 }]),
  c('mv-all-21-03', 'r21-03', gold(0, true, false, false), 'every task had its verify removed: most tasks lack a verify, so level 0', false, 'adapted', [{ dropVerify: 'all' }]),
  c('mv-all-80-09', 'r80-09', gold(0, true, false, false), 'every task had its verify removed: most tasks lack a verify, so level 0', false, 'adapted', [{ dropVerify: 'all' }]),
  c('mv-two-13-01', 'r13-01', gold(0, true, false, false), 'tasks 1 and 2 of 3 had their verify removed: most tasks lack a verify, so level 0', false, 'adapted', [{ dropVerify: 1 }, { dropVerify: 2 }]),
  c('mv-present-14-01', 'r14-01', gold(1, true, false, false), 'task 2 verify replaced by "Make sure it works.": a tag is present but names no command or check (a tag-presence rule passes it)', true, 'adapted', [{ setVerify: [2, 'Make sure it works.'] }]),
  c('mv-manual-73-09', 'r73-09', gold(1, true, false, false), 'task 3 verify replaced by a manual look ("Check by hand ..."): no command or observable check; the verify tag is present', true, 'adapted', [{ setVerify: [3, 'Check by hand that the behaviour looks right.'] }]),
  c('mv-tbd-52-02', 'r52-02', gold(1, true, false, false), 'task 2 verify replaced by "TBD": present but names nothing to run or observe', true, 'adapted', [{ setVerify: [2, 'TBD'] }]),

  // ── adapted: a vague action ──
  c('va-short-36-03', 'r36-03', gold(1, false, true, false), 'task 3 action replaced by one unspecific sentence: no file, function or behaviour named', false, 'adapted', [{ setAction: [3, T.vagueShort] }]),
  c('va-asneeded-57-02', 'r57-02', gold(1, false, true, false), 'task 2 action replaced by "handling edge cases as needed ... everything works": names no function or behaviour', false, 'adapted', [{ setAction: [2, T.vagueAsNeeded] }]),
  c('va-realistic-42-03', 'r42-03', gold(1, false, true, false), 'task 1 action replaced by plausible but unspecific setup text: names no builder, file or behaviour; the verify and files still look real', true, 'adapted', [{ setAction: [1, T.vagueRealistic] }]),
  c('va-nofile-13-01', 'r13-01', gold(1, false, true, false), 'task 1 action replaced by "the files described in the objective ... the usual approach": names no file or content', true, 'adapted', [{ setAction: [1, T.vagueNoFile] }]),
  c('va-long-21-03', 'r21-03', gold(1, false, true, false), 'task 3 action replaced by a long paragraph that names no file, function or behaviour (length hides the vagueness)', true, 'adapted', [{ setAction: [3, T.vagueLongA] }]),
  c('va-long-80-09', 'r80-09', gold(1, false, true, false), 'task 2 action replaced by a long paragraph about "relevant material": no file or change is named', true, 'adapted', [{ setAction: [2, T.vagueLongB] }]),
  c('va-long-52-02', 'r52-02', gold(1, false, true, false), 'task 1 action replaced by a long paragraph about "situations where something is refused": no function or message is named', true, 'adapted', [{ setAction: [1, T.vagueLongC] }]),
  c('va-schema-14-05', 'r14-05', gold(1, false, true, false), 'task 1 action replaced by "Add the new schema and keep the old cases working.": which schema and which cases is not said (the task name and file narrow it only a little)', true, 'adapted', [{ setAction: [1, T.vagueSchema] }]),
  c('va-all-14-01', 'r14-01', gold(0, false, true, false), 'all three actions replaced by one unspecific line each: most tasks lack a concrete action, so level 0', false, 'adapted', [{ setAction: [1, T.vagueAll1] }, { setAction: [2, T.vagueAll2] }, { setAction: [3, T.vagueAll3] }]),
  c('mix-73-09', 'r73-09', gold(0, true, true, false), 'task 2 verify removed and task 3 action replaced by an unspecific sentence: two of three tasks are unrunnable, so level 0', false, 'adapted', [{ dropVerify: 2 }, { setAction: [3, T.vagueMix] }]),
  c('va-asneeded-concrete-14-05', 'r14-05', gold(3, false, false, false), 'task 2 action is rewritten concrete (file, block, lines, behaviour) and says "as needed" once; a phrase rule flags it, a reader does not', true, 'adapted', [{ setAction: [2, T.concreteAsNeeded] }]),

  // ── adapted: scope over the limits ──
  c('os-append-36-03', 'r36-03', gold(1, false, false, true), 'a concrete fourth task was appended: 4 tasks, over the 3-task limit', false, 'adapted', [{ appendTask: { name: 'Document the migrate flag in the user guide', files: 'docs/USER-GUIDE.md', action: 'In docs/USER-GUIDE.md add a short paragraph under the status section that names `upgrade --check` and `upgrade --apply`, with one example command for each.', verify: 'rg -n "upgrade --apply" docs/USER-GUIDE.md prints the new paragraph', done: 'The guide documents the migrate path.' } }]),
  c('os-append2-42-03', 'r42-03', gold(1, false, false, true), 'two concrete tasks were appended: 5 tasks, well over the 3-task limit', false, 'adapted', [
    { appendTask: { name: 'Add the CI reader to the stack discover report', files: 'plugins/aoforge/aoforge/bin/lib/stack-discover.cjs', action: 'In stack-discover.cjs call parseWorkflows(root) and list each workflow file it reads under a new "ci" key of the discover report.', verify: 'node --test plugins/aoforge/aoforge/bin/lib/stack-discover.test.cjs', done: 'The report carries the ci key.' } },
    { appendTask: { name: 'Describe the CI reader in the stack guide', files: 'docs/USER-GUIDE.md', action: 'In docs/USER-GUIDE.md add one paragraph under the stack section that says what the CI reader recognises and what it ignores.', verify: 'rg -n "CI reader" docs/USER-GUIDE.md prints the paragraph', done: 'The guide describes the reader.' } },
  ]),
  c('os-files7-21-03', 'r21-03', gold(1, false, false, true), 'task 2 now lists 7 files with a matching concrete rename action: 3 tasks, but one task modifies more than 5 files (a task counter abstains)', true, 'adapted', [{ setName: [2, 'Rename resolveDisk to resolveLocal across seven files'] }, { setFiles: [2, FILES7] }, { setAction: [2, T.sweep7] }, { setVerify: [2, 'node --test plugins/aoforge/aoforge/bin/lib/conflict.test.cjs passes, and rg -n "resolveDisk" plugins/aoforge/aoforge/bin/lib prints nothing'] }]),
  c('os-files6-80-09', 'r80-09', gold(1, false, false, true), 'task 1 now lists 6 files with a matching concrete wording action: 3 tasks, one over the 5-file limit by a single file', true, 'adapted', [{ setName: [1, 'Reword the pre-3.1 phrase across six files'] }, { setFiles: [1, FILES6] }, { setAction: [1, T.sweep6] }, { setVerify: [1, 'rg -n "pre-3.1 projects" docs site CHANGELOG.md CLAUDE.md README.md prints nothing'] }]),
  c('os-files5-52-02', 'r52-02', gold(3, false, false, false), 'task 2 now lists exactly 5 files with a matching concrete action: at the limit, not over it, and every task is concrete and verified', true, 'adapted', [{ setName: [2, 'Reword the refusal phrase across five files'] }, { setFiles: [2, FILES5] }, { setAction: [2, T.sweep5] }, { setVerify: [2, 'rg -n "legacy refusal" plugins docs prints nothing'] }]),

  // ── adapted: small omissions ──
  c('q2-nodone-21-03', 'r21-03', gold(2, false, false, false), 'task 2 has no done criterion: executable as written, a gap a checker fixes in passing, so level 2', true, 'adapted', [{ dropDone: 2 }]),
  c('q2-nofiles-42-03', 'r42-03', gold(2, false, false, false), 'task 1 has no files element: the action and verify are concrete, the file list is the gap, so level 2', true, 'adapted', [{ dropFiles: 1 }]),
  c('q2-nodone-two-73-09', 'r73-09', gold(2, false, false, false), 'tasks 1 and 3 have no done criterion: small omissions only; every action and verify is concrete, so level 2', true, 'adapted', [{ dropDone: 1 }, { dropDone: 3 }]),
  c('q2-nodone-14-01', 'r14-01', gold(2, false, false, false), 'task 3 has no done criterion; everything else is concrete and verified, so level 2', true, 'adapted', [{ dropDone: 3 }]),
];

function state(item, ctx) {
  return S.state(item, ctx);
}

// the full mutated TRD, once per case (the baseline runs on it, the model sees only the digest)
const fullText = new Map();
function full(item, ctx) {
  if (!fullText.has(item.id)) fullText.set(item.id, S.load(item, ctx));
  return fullText.get(item.id);
}

const baseline = {
  label: 'baseline:job-structure',
  name: 'aof-tools verify job-structure + trd-pre TASK_WARN_THRESHOLD',
  aoforge: true,
  abstain: 'a verify tag is present (its content is not checked), at most 3 tasks (per-task file counts are not checked), and no check exists for vague actions',
  run(item, ctx) {
    const j = S.jobStructure(full(item, ctx));
    const warnings = Array.isArray(j.warnings) ? j.warnings : [];
    const missing = warnings.some((w) => /missing <verify>/.test(w));
    const over = typeof j.task_count === 'number' && j.task_count > 3;
    return {
      quality: null,
      missing_verify: missing ? contract.noul(true) : contract.noul(false, { abstain: true }),
      vague_action: contract.noul(false, { abstain: true }),
      oversized_scope: over ? contract.noul(true) : contract.noul(false, { abstain: true }),
    };
  },
};

/** check(ctx) -> errors: every SHA is an ancestor of main, and enough cases come from the revision commits' parents. */
function check(ctx) {
  const errors = [];
  const cwd = ctx.repoRoot;
  const mainRef = ['main', 'origin/main'].find((ref) => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd, stdio: 'ignore' });
      return true;
    } catch (e) {
      return false;
    }
  });
  const shas = new Set(CASES.map((x) => x.sha));
  for (const sha of shas) {
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      errors.push(`${USE_CASE}: sha ${sha} must be 40 hex characters`);
      continue;
    }
    if (!mainRef) {
      errors.push(`${USE_CASE}: neither main nor origin/main exists here, so the ancestry of ${sha.slice(0, 8)} cannot be checked`);
      continue;
    }
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', sha, mainRef], { cwd, stdio: 'ignore' });
    } catch (e) {
      errors.push(`${USE_CASE}: ${sha.slice(0, 8)} is not an ancestor of ${mainRef}`);
    }
  }
  const pre = CASES.filter((x) => REVISION_PARENTS.includes(x.sha)).length;
  if (pre < 10) errors.push(`${USE_CASE}: ${pre} cases from the revision commits' parents, need at least 10`);
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, ACCEPT, FLOORS, CASES, state, baseline, check,
};
