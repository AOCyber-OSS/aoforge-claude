'use strict';

// Summary-evidence fixture (quick 48, TRD 48-04): the verifier's first judgement. Given a TRD SUMMARY, does it show
// concrete evidence for each of several of the TRD's must-have truths? One noul question per criterion, all in ONE
// request (questionsFor(c), group 'evidence'). Before a model reads the full SUMMARY (a verifier turn), a local model
// could screen each criterion alone, or sit behind the structural checks AOForge runs today.
//
// No SUMMARY text is stored. A case holds `{sha, path, sections, keep, mutate, criteria, gold, tags, why, hard,
// src}`; lib/state-summary-evidence.cjs rebuilds the text with `git show <sha>:<path>` at run time, applies the
// case's stored edits, scrubs it (pre-rename names, home paths, emails, private repository names, hosts) and cuts
// the excerpt the model sees. Every sha is an ancestor of main (check() proves it).
//
// GOLD RULE (the same for every case). Per criterion, the question is
//   instructions: Does the SUMMARY show evidence that: <criterion>
//   false: "No: absent, or only claimed"
//   true:  "Yes: a command result, test, commit or file shows it"
// Gold is about the EXCERPT that state() builds (`run.cjs --show summary-evidence/<id>` prints it), never the full
// SUMMARY. Gold true needs evidence specific to that criterion in the excerpt: a test command with its passing
// result, a table row or output naming the thing, or a named file with a commit. A real FAILED or PARTIAL verdict in
// a VERIFICATION gives false when the excerpt has no stronger evidence than the claim (or says outright that it does
// not hold). A criterion that is only half evidenced (a related test, but not one of this claim) is dropped, not
// labelled. Criteria are hand-written from the TRD's `must_haves.truths` (trimmed, current names) or, for a
// gaps_found negative, from the VERIFICATION row. Nothing came from a model, and no model ran on a case.
// A bullet that states a behaviour counts as evidenced when a shown table row gives the passing run of the task that built
// it, or a specific value, count or output sits in the bullet itself; where the SUMMARY has a RED row the case shows it,
// so the failing-then-passing pair is visible. A row that only says "npm test exit 1" with failures is a false for "the
// full suite passes". The excerpt is the H1 and the lines a case's `keep` names (see BUDGET below), so a criterion with no
// `keep` line that addresses it is absent from what the model reads.
//
// Case kinds (the `src` field):
//   real     an unmutated SUMMARY and criteria taken from its own TRD or a VERIFICATION row. A false criterion here
//            is a truth the excerpt never addresses, or one a VERIFICATION marked FAILED or PARTIAL.
//   adapted  a real SUMMARY changed on purpose in a way that sets the gold: `mutate` removes the evidence lines of a
//            criterion (the Task Evidence heading stays), or breaks the structure; or a criterion is borrowed from a
//            sibling TRD of the same objective (plausible, shares words, not evidenced).
// `tags` maps a criterion to its provenance: gaps_found (a false criterion from a gaps_found VERIFICATION),
// verification (from another VERIFICATION row marked FAILED, PARTIAL or NOT MET), borrowed, mutated, prose (true
// evidence stated in prose, not in the table), unaddressed. `hard` is true when a matcher keyed on the structure or
// on shared words would get a criterion of the case wrong; `hardCriteria` names them for the report.
//
// BASELINE (AOForge today): the three presence checks of verify-completion.js (`Self-Check: FAILED`, no Task Evidence
// heading, an empty `| - | - | - | - |` row) and the live isFinalSummary of gate-executor-stop.js, over the FULL
// (mutated) SUMMARY. When one of them fails, every criterion is answered false. Otherwise the baseline abstains and
// answers true: the structure says nothing about an individual criterion.

const { execFileSync } = require('child_process');
const { noul } = require('../lib/contract.cjs');
const S = require('../lib/state-summary-evidence.cjs');

const USE_CASE = 'summary-evidence';
const TITLE = 'Whether a TRD SUMMARY shows concrete evidence for each of several must-have criteria (the verifier\'s first judgement)';
const SOURCE = 'real SUMMARYs of this repository rebuilt from main\'s history, with criteria from their TRDs and from gaps_found VERIFICATIONs, hand-labelled; some adapted by a stored edit list';

const NO = 'No: absent, or only claimed';
const YES = 'Yes: a command result, test, commit or file shows it';

const question = (name, criterion) => ({
  name,
  type: 'noul',
  group: 'evidence',
  instructions: `Does the SUMMARY show evidence that: ${criterion}`,
  criteria: { false: NO, true: YES },
});

// the template question, for documentation; questionsFor(c) builds the real ones
const QUESTIONS = [question('c1', '<criterion>')];

/** questionsFor(c) -> c1..cK, one per criterion. */
function questionsFor(c) {
  return c.criteria.map((text, i) => question(`c${i + 1}`, text));
}

const PRIMARY = 'evidence';
const COST = 'fp'; // a false "evidenced" lets a gap pass
const LATENCY_BUDGET_MS = 15000; // batch screening, once per SUMMARY
const ACCEPT = 0.85;
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.4, items: 150, answers: { evidence: { true: 60, false: 50 } } };

const P = '.aoforge/objectives/';

// k(id, sha, file, sections, criteria, gold, why, opts): a case. criteria and gold are parallel arrays.
function k(id, sha, file, sections, criteria, gold, why, opts = {}) {
  const goldMap = {};
  const tags = {};
  gold.forEach((g, i) => {
    goldMap[`c${i + 1}`] = g;
  });
  for (const [name, tag] of Object.entries(opts.tags || {})) tags[name] = tag;
  return {
    id,
    sha,
    path: P + file,
    sections,
    keep: opts.keep,
    mutate: opts.mutate || [],
    criteria,
    gold: goldMap,
    tags,
    hardCriteria: opts.hardCriteria || [],
    why,
    hard: opts.hard === true,
    src: opts.src || 'real',
  };
}

const CASES = [
  // CASES-BEGIN
  k('fleet-rollout-42-11', '4f0ed6b8cf207695afca053572589e6b075395d3', '42-codebase-aware-stack-drafter/42-11-SUMMARY.md',
    ['Totals', 'The halt and the switch to resolve-only'],
    [
      '`stack verify --run` runs only safe, read-only gates and leaves the repositories unchanged',
      'For each fleet repo, the proposed commands were confirmed to run with `stack verify --run` before the commit',
      'The fleet STACK.md drafts are correct without hand edits',
    ],
    [false, false, false],
    'All three are false, from the gaps_found VERIFICATION: the lint gate is not read-only, the rerun was resolve-only, and 11 drafts came from hand-reviewed overrides',
    { keep: ['Cause (reproduced', 'Resume in resolve-only', 'Stack source'], hard: true, hardCriteria: ['c1'], tags: { c1: 'gaps_found', c2: 'gaps_found', c3: 'gaps_found' } }),
  k('docs-closeout-73-08', '66b8b30aa26846977299dedbe3eddc51b26eabe5', '73-handoff-gaps-and-result-injection/73-08-SUMMARY.md',
    ['Task Evidence'],
    [
      'The full suite passes with no new failures against the baseline',
      'The pending handoff todo is completed with `aof-tools todo complete`',
      'CHANGELOG.md records objective 73',
    ],
    [false, true, true],
    'c1 npm test exit 1 with 4 failures (G5); c2 the todo complete row shows completed true; c3 the CHANGELOG grep finds 7 entries',
    { keep: ['12,187 tests', 'todo and final gate', '7 entries'], hard: true, hardCriteria: ['c1'], tags: { c1: 'gaps_found' } }),
  k('body-markers-46-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '46-github-sync-foundations/46-03-gh-body-markers-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'Re-merging identical content returns changed:false, so callers skip the `issue edit`',
      'A body whose marker names a different id is refused with an error, never overwritten',
      'Bodies at or above 60,000 characters are refused (GitHub caps at 65,536)',
      'The sticky state comment is found under the new marker, and the legacy marker is still recognised',
    ],
    [true, true, false, true],
    'c1 c2 c4 stated in the merge and comment bullets with the 57/57 mergeManaged row; c3 the 60,000-character cap is a TRD truth the excerpt never mentions',
    { keep: ['Re-merging identical sections', '2: mergeManaged', 'buildStateComment', '1: Markers, section builder, comment helpers'], tags: { c3: 'unaddressed' } }),
  k('outbox-store-47-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '47-github-authoritative-store/47-03-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'The cross-process write budget refuses a write at 80 in 60 s (it waits) and at 450 in an hour (it stops)',
      'A lockfile created with O_EXCL lets one flusher run at a time, and a lock older than 10 minutes is replaced',
      'The cross-process budget is checked before every op, and every gh write the flusher performs is recorded in the journal',
    ],
    [true, true, false],
    'c1 c2 specific limits in the acquireLock bullet with the 71/71 row; c3 is a 47-07 truth (budget before every op, journal record), not built here',
    { keep: ['acquireLock (O_EXCL', 'Lock, cross-process budget'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('resolver-schema-00-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '00-refine-defaults-table/00-02-resolver-schema-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'All new tests have test: commits before feat: commits',
      'The multi_tenant_required path puts a wrong-tenant assertion into verification_commands',
      'All existing intent and intent-cli tests still pass',
      'claude-md.absorb() detects all six named habits of the TDD Playbook in the user CLAUDE.md',
    ],
    [true, true, true, false],
    'c1 commit 8847c85 test before feat; c2 the bullet says the multi_tenant path injects the assertion; c3 381 existing tests pass; c4 is a 00-04 truth, never built here',
    { keep: ['V3: test: commit', '381 existing tests', 'resolve() extended', 'V4: multi_tenant_required'], src: 'adapted', hard: true, hardCriteria: ['c1', 'c2', 'c3', 'c4'], tags: { c4: 'borrowed' } }),
  k('org-scanner-02-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '02-cross-repo-awareness-layer/02-03-org-scanner-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'scanOrg calls requireGhAuth before any walkProject call, and an auth failure is a hard stop',
      'When trackedIssues is empty, scanOrg falls back to the task-list bullet parser on the issue body',
      'The default project id is used when opts.project_id is not passed',
    ],
    [true, true, false],
    'c1 c2 auth-first and task-list fallback stated with the OA1/OA2 and scanOrg test row; c3 is a TRD truth the SUMMARY never mentions',
    { keep: ['auth-first ordering', '3: RED+GREEN scanOrg'], hard: true, hardCriteria: ['c1', 'c2'], tags: { c3: 'unaddressed' } }),
  k('detection-engine-04-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '04-duplicate-work-detection/04-01-detection-engine-and-fixtures-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'The dup-detect CLI takes --mode plan or --mode execute and prints structured JSON',
      'Weak matches are advisory at plan time and filtered out at execute time',
      'When scanPeer throws, detection continues with the org overlap alone; when both fail it returns blocking false',
    ],
    [true, true, false],
    'c1 c2 stated with the GREEN npm test row after the RED row; c3 (scanPeer failure fallback) is a TRD truth never mentioned',
    { keep: ['cmdDupDetectRoute', 'Detection engine ships', 'GREEN: dup-detect.cjs', 'RED: fixture builders'], hard: true, hardCriteria: ['c1', 'c2'], tags: { c3: 'unaddressed' } }),
  k('formatter-06-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '06-unified-check-todos/06-03-formatter-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'The formatter appends a warning, without truncating, when the output exceeds 8000 characters',
      'formatCheckTodosMarkdown is pure: no I/O, no process.exit, deterministic output for fixed input',
      '`check-todos --lane <name>` rejects a lane name that is not in LANE_NAMES',
    ],
    [true, true, false],
    'c1 c2 stated with RED 28 failing then GREEN 1282 pass; c3 is a lane-flag truth of 06-04, not built here',
    { keep: ['Token-bound warning', 'formatCheckTodosMarkdown', '2: GREEN — formatter impl', '1: RED — formatter tests'], src: 'adapted', hard: true, hardCriteria: ['c1', 'c2', 'c3'], tags: { c3: 'borrowed' } }),
  k('reconciler-09-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '09-roadmap-disk-reconciliation/09-01-reconciler-engine-and-fixtures-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'Re-running reconcile after a write produces zero changes (idempotency)',
      'In write mode ROADMAP.md is rewritten atomically through a temporary file and a rename',
      'When every TRD of an objective is checked, the objective Status line becomes complete with the date',
    ],
    [true, true, false],
    'c1 c2 proven by tests R10 and WR3, with the GREEN row; c3 (objective Status line) is a 09-02 truth, not built here',
    { keep: ['Idempotency proven', 'Atomic write proven', '2: GREEN — implement reconciler engine'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('skill-consolidation-12-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '12-skill-consolidation/12-03-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'skill-route normalizes a leading -- on status subcommands, so --check behaves as check',
      'Six old skills have deprecation redirect SKILL.md files committed in atomic commits',
      '`skill-route --list` includes workstreams with the four subcommands setup, status, merge and run',
    ],
    [true, true, false],
    'c1 stated with the 70/70 GREEN row; c2 six redirects with npm test 1462/1486, 0 fail; c3 is a 12-04 truth (workstreams routes), not built here',
    { keep: ['routeSkill', '6 deprecation redirect', 'GREEN phase', '3: atomic skill swap B'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('confidence-removal-14-05', '4f0ed6b8cf207695afca053572589e6b075395d3', '14-phase-f-default-on-safety/14-05-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'TRDs that still carry a confidence field parse without error',
      'intent.cjs no longer copies the TRD confidence into the resolved config',
      'The out-of-scope confidence mentions in job-checker.md are unchanged',
      'The cheap checker fails when a task lacks a name, action, verify or done element',
    ],
    [true, true, true, false],
    'c1 c2 stated with the three back-compat tests and grep -c 0 on config.confidence; c3 grep shows job-checker.md unchanged (6); c4 is a 14-01 checker truth, not built here',
    { keep: ['FRONTMATTER_SCHEMAS.trd', 'config.confidence resolution', 'Three new tests pass', 'config.confidence = trdFm', '3: out-of-scope unchanged'], src: 'adapted', hard: true, hardCriteria: ['c4'], tags: { c4: 'borrowed' } }),
  k('gate-edits-strict-15-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '15-phase-a-routing-keystone/15-03-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'gate-edits denies Edit, Write and MultiEdit by default in ambient mode',
      'Override-phrase detection is case-insensitive',
      'An override phrase applies to one call only and does not persist',
    ],
    [true, false, false],
    'c1 strict deny stated with the RED then GREEN rows; c2 c3 (override phrase case, single-call scope) are TRD truths the SUMMARY never mentions',
    { keep: ['Converted gate-edits.js', 'Extracted pure helper', 'TDD strict gate-edits (GREEN)', 'TDD strict gate-edits (RED)'], hard: true, hardCriteria: ['c2', 'c3'], tags: { c2: 'unaddressed', c3: 'unaddressed' } }),
  k('micro-cli-16-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '16-phase-b-micro-skill/16-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      '`micro start` writes the .skill-active marker with skill micro',
      'All three micro subcommands fail loudly when run outside a planning tree',
      '`micro abort` removes the marker without committing',
    ],
    [true, false, true],
    'c1 c3 stated with the 24-test bullet and the GREEN npm test row; c2 (fail loudly outside a planning tree) is a TRD truth never mentioned',
    { keep: ['micro start <description>', 'micro abort idempotently', '24 new tests', 'GREEN — implementation', '1: RED — failing tests'], hard: true, hardCriteria: ['c1', 'c3'], tags: { c2: 'unaddressed' } }),
  k('init-offer-17-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '17-phase-c-auto-init/17-03-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'All 18 earlier classifier tests still pass without modification',
      'classify-session.js is wired to getProjectState and shouldAutoInit with a fail-open try/catch',
      'auto_init_substantive_projects defaults to false when the key or the file is missing',
    ],
    [true, true, false],
    'c1 18 earlier tests pass; c2 wiring row passes the classify-session tests; c3 is a 17-04 truth (config default), not built here',
    { keep: ['all 18 pre-existing', 'Wired classify-session.js', '2: TDD classify-session.js wiring'], src: 'adapted', hard: true, hardCriteria: ['c1', 'c2', 'c3'], tags: { c3: 'borrowed' } }),
  k('multi-project-20-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '20-daemon-polish-bundle/20-03-multi-project-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'addWatchedProject and removeWatchedProject change the live PID file atomically through a temporary file and a rename',
      '`remove-project` is idempotent: exit 0 when the path is not watched',
      '`status` shows every watched project with its pending and done counts',
      'installService is idempotent: a second run does not fail and reloads the service',
    ],
    [true, true, true, false],
    'c1 c2 c3 stated with the 90/90 GREEN row and the cmdStatus bullet; c4 is a 20-02 truth (installService idempotence), not built here',
    { keep: ['mutate the live PID file', 'cmdRemoveProject', 'cmdStatus JSON', '2 GREEN'], src: 'adapted', hard: true, hardCriteria: ['c4'], tags: { c4: 'borrowed' } }),
  k('text-escape-54-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '54-codeql-cleanup/54-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'text-escape.cjs exports exactly escapeRegExp, objectiveNumPattern and mdCell',
      'text-escape.cjs contains no require() call',
      'objective.cjs, roadmap.cjs and workstreams.cjs build every objective-number pattern with objectiveNumPattern',
    ],
    [true, true, false],
    'c1 exports row prints the three names; c2 the rg for require exits 1; c3 is a 54-06 truth, not built here',
    { keep: ['exports exactly', '1: done-check, exports', '1: done-check, zero requires'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('calibrator-57-05', '4f0ed6b8cf207695afca053572589e6b075395d3', '57-estimation-data-foundation/57-05-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'For the hand-built BETA fixture, code_tdd minutes are n 5, p50 4, p90 8, min 4, max 8',
      'The calibrator reads no clock, so calibration.json carries no wall-clock timestamp',
      'applyBackfill adds exactly the six token fields to each recovered SUMMARY and changes no other byte',
    ],
    [true, true, false],
    'c1 exact BETA numbers; c2 reads no clock, rg finds no Date use; c3 is a 57-04 truth (applyBackfill), not built here',
    { keep: ['numbers are exactly the TRD', 'It reads no clock', '2: no clock'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('shell-words-60-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '60-edit-gate-enforces-the-action/60-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'gate-commits behaviour is unchanged: its two test files pass with no edits',
      'parseCommand attaches each heredoc to the simple command whose line opened it',
      'A hand-built table of 68 command cases exists for the later detector, gate and hook TRDs to share',
    ],
    [true, true, false],
    'c1 c2 stated with the 350-test row and the 50-pass module row; c3 the edit list removed its bullet and Task 1 row, so nothing shows the 68-case table',
    { keep: ['parseCommand splits', 'gate-commits behaviour is unchanged', '2: shell-words module', '3: gate-commits and session-audit'], mutate: [{'drop':'32 write, 22 mention and 14 path cases'},{'drop':'1: Hand-built command cases'}], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'mutated' } }),
  k('session-replay-63-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '63-todo-store-hook-coexistence-and-built-in-inventory/63-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'replayTranscript never throws, whatever string it is given',
      'Only tool calls with a non-error result take effect',
      'A second Stop over the same transcript changes nothing and prints nothing',
    ],
    [true, true, false],
    'c1 4000 fuzz runs, none threw; c2 only non-error results take effect, 30-test row; c3 is a 63-03 Stop-hook truth, not built here',
    { keep: ['replayTranscript(text)', 'Only calls with a present', '2: replayTranscript and the grammar'], src: 'adapted', hard: true, hardCriteria: ['c3'], tags: { c3: 'borrowed' } }),
  k('tokens-coverage-66-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '66-executor-token-stamp/66-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'The coverage ratio text is floored to six places, so 37 of 39 prints 0.948717',
      'Passing both --milestone and --objective is a usage error that exits 1',
      'Run against this repo, `tokens coverage --milestone v1.6` reports 65-01 and 65-04 as live and 65-02 and 65-03 as missing',
    ],
    [true, true, false],
    'c1 37/39 prints 0.948717; c2 usage errors exit 1, 79 tests; c3 the live v1.6 run is not in the excerpt',
    { keep: ['ratio_text is floored', 'The coverage subcommand resolves', '3: tokens coverage subcommand'], hard: true, hardCriteria: ['c2', 'c3'], tags: { c3: 'unaddressed' } }),
  k('milestone-scope-68-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '68-milestone-and-objective-verbs/68-02-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'milestone-scope.cjs has no directory-name parser of its own',
      'The milestone-complete, estimate-milestone and token-coverage tests pass',
      'roadmapSections is exported from milestone-scope.cjs for the next-objective lookup',
      '`milestone complete v1.0 --zz-unknown` exits 1 before anything runs and names the flag',
    ],
    [true, true, false, false],
    'c1 rg for DIR_RE exits 1 as required; c2 89 tests pass; c3 only a bullet says roadmapSections is exported; c4 is a 68-03 guard truth, absent here',
    { keep: ['3: no local parser', '3: milestone-scope', 'roadmapSections is exported'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'claimed', c4: 'borrowed' } }),
  k('job-index-44-08', '4f0ed6b8cf207695afca053572589e6b075395d3', '44-autonomy-hardening/44-08-SUMMARY.md',
    ['Task Evidence'],
    [
      'objective-job-index reports has_summary false for a SUMMARY with a Progress section and no Self-Check line',
      'doc-refs exports scanLegacyAgentPaths',
      'gate-commits allows a git commit when the git dir holds MERGE_HEAD, REBASE_HEAD or CHERRY_PICK_HEAD',
    ],
    [true, true, false],
    'c1 live objective-job-index 44 output; c2 scanLegacyAgentPaths RED then GREEN 45/45; c3 is a 44-03 truth (gate-commits during merges), absent here',
    { keep: ['task_count 2,2,3,3,3,3,1,2,3', '45/45', 'scanLegacyAgentPaths is not a function'], src: 'adapted', hard: true, hardCriteria: ['c1', 'c2', 'c3'], tags: { c3: 'borrowed' } }),
  k('sweep-ratchet-62-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '62-built-in-sweep/62-03-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      'CI fails when a skill or workflow gains a discrete-choice prose prompt that is not in its baseline',
      'The prose suite of repo tests passes with the ratchet in place',
      'The full test suite passes',
      '/aoforge:micro creates one progress task after micro start and completes it after micro commit',
    ],
    [true, true, false, false],
    'c1 ratchet row 16 tests; c2 244-test prose suite; c3 npm test exit 1 with 3 failures; c4 is a 62-04 truth (micro progress tasks), not built here',
    { keep: ['2: Ratchet', '2: Prose suite', '| full suite |'], src: 'adapted', hard: true, hardCriteria: ['c1', 'c2', 'c3'], tags: { c3: 'claimed-failure', c4: 'borrowed' } }),
  k('cli-defects-70-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '70-cli-defects-and-hook-shape/70-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      '`verify trd-pre` run from a directory below the project root reports the same checks as from the root',
      '`objective-job-index` puts a boolean gap_closure on every job',
      'A bold **Progress:** field is updated exactly as before, and store mode is unchanged',
    ],
    [true, true, false],
    'c1 trd-pre rows and live check; c2 objective 64 true for 64-07..10; c3 the bold Progress field and store mode are not in the excerpt',
    { keep: ['verify trd-pre resolves', 'objective-job-index puts a boolean', '2: verify trd-pre'], tags: { c3: 'unaddressed' } }),
  k('build-outputs-71-04', '4f0ed6b8cf207695afca053572589e6b075395d3', '71-stack-drafter-and-verify-policy/71-04-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'RUN_POLICY.buildOutputDirs is frozen',
      'With a root build writing bin/app, the Flutter component\'s lint and format gates still run and the working tree stays clean',
      'A gitignored output is still not reported at all',
    ],
    [true, true, false],
    'c1 c2 stated with the 147-test row and case 1 run through the spawned CLI; c3 (gitignored output not reported) is not in the excerpt',
    { keep: ['RUN_POLICY.buildOutputDirs', 'objective 43 follow-up situation', '2: in-process cases'], tags: { c3: 'unaddressed' } }),
  k('pty-dispatch-73-01', 'e6b0e793ebfeb0c8ac57d26d343455f28b802eee', '73-handoff-gaps-and-result-injection/73-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'In PTY mode a dispatched command sees a terminal on fd 1 and fd 2',
      'A data listener that writes answer-73 after the prompt reaches read, and the dispatch completes with got=answer-73',
      'Ctrl+C during a dispatched command still produces the END sentinel: exit_code 130, status failed, and the next dispatch succeeds',
      'In PTY mode stdout carries the command\'s stdout and stderr together and stderr is empty',
    ],
    [true, true, true, false],
    'c1 c2 c3 stated with fd, got=answer-73, exit_code 130 and the GREEN row; c4 (stderr empty in PTY mode) is not in the excerpt',
    { keep: ['Gap 1 closed', 'Gap 2 closed', 'Ctrl+C survivable', '2: GREEN'], tags: { c4: 'unaddressed' } }),
  k('retro-summary-76', '0cca6b8395f22e05916ff200a36dca665dba60c3', '76-model-efficiency-and-stack-specific-content/76-RETROACTIVE-SUMMARY.md',
    ['Requirements', 'Deferred items, closed by objective 81'],
    [
      'The 3.0.0 and 3.1.0 measurement ran on one fixed workload: all 10 runs passed and the resident prompt is about 19% smaller',
      'The debugger and the UI judge start on a cheaper tier than before and escalate on a recorded signal',
      'The UI judge starts on Haiku',
    ],
    [true, false, false],
    'c1 10 runs and 19% smaller prompt; c2 MEF-06 start-tier half not met (VERIFICATION 76); c3 the Haiku start is approved but not applied',
    { keep: ['MEF-06 |', '76-08: measurement closed', 'UI judge\'s Haiku start was approved'], hard: true, hardCriteria: ['c1', 'c2'], tags: { c2: 'gaps_found', c3: 'verification' } }),
  k('unattended-runbook-10-09', '4f0ed6b8cf207695afca053572589e6b075395d3', '10-autonomous-mode-overhaul/10-09-SUMMARY.md',
    ['Task Evidence'],
    [
      'The runbook covers the headless claude -p launch and the aoforge:decide decision queue',
      '/aoforge:settings surfaces mode autonomous as a configurable option',
      'The runbook states the port rule: verification servers use 8091, and the blocked port appears only in its prohibition',
      'ROADMAP.md marks TRDs 10-02 to 10-09 as complete, and the roadmap reconciler self-test passes',
    ],
    [true, true, true, false],
    'c1 grep rows 4 and 2 matches; c2 settings grep 2 matches; c3 8091 five matches, other port only in the prohibition; c4 is a VERIFICATION 10 gap: no ROADMAP tick shown',
    { keep: ['claude -p present', 'aoforge:decide present', '8091 present', '<port> prohibition only', '2: autonomous'], hard: true, hardCriteria: ['c4'], tags: { c4: 'gaps_found' } }),
  k('library-export-05-05', '4f0ed6b8cf207695afca053572589e6b075395d3', '05-initiative-context-layer/05-05-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'module.exports of the initiatives library is locked at the documented 23-entry surface with a banner comment',
      'Adversarial input to the planner formatter stays within the per-initiative character cap',
      'A multi-initiative composition stays within 6 KB',
      'A round-trip integration test syncs against the live org Product Roadmap and asserts at least one file was written',
    ],
    [true, true, true, false],
    'c1 23-entry surface and smoke count; c2 c3 TB2 5-init composition within 6KB; c4 the live round trip skips without GH_INTEGRATION (VERIFICATION 05)',
    { keep: ['module.exports finalized', 'Smoke: surface count', 'SC-10 closed', 'IT1-IT3 skip cleanly', '1: Export-lock + token-budget'], hard: true, hardCriteria: ['c4'], tags: { c4: 'verification' } }),
  k('init-branch-22-01', '4f0ed6b8cf207695afca053572589e6b075395d3', '22-workflow-impediment-fixes/22-01-init-branch-flag-SUMMARY.md',
    ['What shipped', 'Tests'],
    [
      'Init commands given --branch=<name> read the planning state from that branch with git show',
      'Missing state on the current branch errors with a hint that mentions the --branch flag',
      'An unknown branch name errors with a branch-not-found message before any state is read',
      'When --branch names a branch other than HEAD, the JSON output carries a one-line informational note',
    ],
    [true, true, false, false],
    'c1 c2 stated with 32 init tests and RED/GREEN commits ad1caf2, f013fb6; c3 c4 are TRD truths the SUMMARY never mentions',
    { tags: { c3: 'unaddressed', c4: 'unaddressed' } }),
  k('hygiene-move-22-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '22-workflow-impediment-fixes/22-03-hygiene-move-SUMMARY.md',
    ['What shipped', 'Behavior', 'Tests'],
    [
      'A failed copy verification rolls back the destination and keeps the source, with source_removed false',
      'The move refuses to overwrite an existing destination',
      'The move runs no git operations; the user commits the delete and the add separately',
    ],
    [true, true, false],
    'c1 c2 under Behavior with 12 tests passing (Group 22C); c3 never mentioned',
    { hard: true, tags: { c3: 'unaddressed' } }),
  k('spec-validator-34-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '34-ui-oracle-loop-w1b-surface-spec-schema-validator-renderer-re/34-03-SUMMARY.md',
    ['Task Evidence'],
    [
      'The control invariants CTRL001 to CTRL006 were added in a RED commit followed by a GREEN commit',
      'No new npm dependency was added: package.json still carries only node-pty',
      'Errors are ordered deterministically by code and then path',
      'validateSurfaceSpec never throws: malformed input returns SPEC000 with the line number',
    ],
    [true, true, false, false],
    'c1 commits 15928aa then 97283ef; c2 stated in the closing paragraph; c3 c4 are TRD truths absent from the table and notes',
    { keep: ['RED: I3a-I3h', 'GREEN: I3 |', 'No new npm dependency', 'node-pty`, and'], tags: { c3: 'unaddressed', c4: 'unaddressed' } }),
  k('audit-cli-39-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '39-telemetry-audit-cli/39-02-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'All four audit-cli commands (context, session-audit, transcript-export, override) now dispatch',
      '`override --list` prints one line per entry, newest first, plus needs-rescoping lines',
      'Every hook script registered in hooks.json has a bullet in the CLAUDE.md Hooks section',
      'A test spawns every command in the help table and none prints Unknown command',
    ],
    [true, true, false, false],
    'c1 rg prints exactly 4 case lines; c2 override list with the 78-test row; c3 is a 39-03 truth (hook inventory), c4 a 39-04 truth (help-table test): neither is evidenced here',
    { keep: ['All 4 audit-cli', 'override --list [--limit N]', '2: override record + list'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'borrowed', c4: 'borrowed' } }),
  k('hierarchy-push-47-09', '4f0ed6b8cf207695afca053572589e6b075395d3', '47-github-authoritative-store/47-09-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'On the fake, an org with a wiki gets sub-issues in id order and 7-03 blocked by 7-01',
      'Re-pushing an unchanged objective performs zero gh writes',
      '`gh pull --all` rebuilds the planning cache from GitHub alone',
    ],
    [true, false, false],
    'c1 verified on the fake, 21 pass; c2 own TRD truth absent; c3 is the 47-10 pull command',
    { keep: ['Verified end to end', '2: pushHierarchy on the fake'], src: 'adapted', hard: true, hardCriteria: ['c2', 'c3'], tags: { c2: 'unaddressed', c3: 'borrowed' } }),
  k('mapping-prs-49-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '49-objective-branch-and-pr-lifecycle/49-02-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'A mapping written before the prs map existed serialises byte for byte after a read-modify-write',
      'setPr keys through toObjectiveId, so a decimal objective id such as 7.1 works',
      'A scope is accepted when its author is an assignee or the app login',
    ],
    [true, false, false],
    'c1 byte-for-byte fixture, 93 pass; c2 own TRD truth absent; c3 is a 49-03 predicate, not built here',
    { keep: ['Every mapping written before', '1: prs map in the mapping'], src: 'adapted', hard: true, hardCriteria: ['c2', 'c3'], tags: { c2: 'unaddressed', c3: 'borrowed' } }),
  k('planted-defects-81-04', '6ca5532025236f362e1dc6568f8fb65375f37b85', '81-haiku-eval-and-model-efficiency-measurement/81-04-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'Only set B4 reports task_completeness incomplete from the pre-check, so B4 alone has precheck_flags true',
      'Every broken UI state is an ok baseline of the same surface and viewport with one recorded CSS injection',
      'states.json carries only neutral state ids while labels.json holds the answer key',
    ],
    [true, false, false],
    'c1 B4 alone flags, 16/16 proofs; c2 c3 are 81-05 UI fixture truths, not job-checker sets',
    { keep: ['The pre-check view is recorded', '2: Answer key and planted-defect proofs'], src: 'adapted', tags: { c2: 'borrowed', c3: 'borrowed' } }),
  k('legacy-migrator-80-01', '6caf64e3d5c900ccc81c62021222582296ef9064', '80-adopt-migrates-legacy-projects/80-01-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'Both planning directories at one root, and a malformed pre-rename block, are refusals that name the path and the fix',
      'The rename guard passes with the migrator module added',
      'adopt preflight returns the migrate route with the planned moves, and a dirty tree returns the refuse route with exit 3',
      'adopt begin creates the adopt branch and writes a marker with mode migrate before moving any tree',
    ],
    [true, true, false, false],
    'c1 refusal bullet with the 12/12 row; c2 rename guard passes in the 82/82 row; c3 c4 are 80-02 truths (preflight, begin), not this module',
    { keep: ['Both planning directories', '2: Discovery, refusal and the move', '3: Residue converters'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'borrowed', c4: 'borrowed' } }),
  k('micro-store-52-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '52-store-mode-polish/52-03-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'In store mode a micro commit skips the STATE.md row and leaves STATE.md untouched',
      'The micro workflow and skill say the STATE.md row is local mode only',
      'A project with mirror_only set is not offered the store switch by upgrade --apply --confirm',
    ],
    [true, true, false],
    'c1 c2 task rows 71/71 and prose tests; c3 is a 52-04 truth (mirror_only opt-out), never built in this TRD',
    { keep: ['1: commitMicro skips', '2: micro prose says'], src: 'adapted', tags: { c3: 'borrowed' } }),
  k('exact-lookups-56-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '56-objective-number-correctness/56-02-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'No production lib file selects an objective directory with a bare startsWith on the normalized or padded number',
      'text-escape.cjs exports boldLabelPattern',
      'verify trd-pre reads requirement IDs only from ID-shaped list items, so a none (tech debt) line yields no IDs',
      'A range such as GWP-01..GWP-05 expands to five requirement IDs',
    ],
    [true, true, false, false],
    'c1 rg exit 1 with no matches; c2 exports row prints boldLabelPattern; c3 c4 are 56-03 requirement-parsing truths',
    { keep: ['1: static guard', '2: exports'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'borrowed', c4: 'borrowed' } }),
  k('commit-gate-50-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '50-github-enforcement-and-setup/50-02-SUMMARY.md',
    ['Accomplishments', 'Task Evidence'],
    [
      'evaluateGate refuses the default branch, an unlinked or merged-PR branch and a detached HEAD',
      'gh is a known override gate, confirmed by running the CLI in a temp project',
      'A pull request body without a closing reference to an existing same-repo issue fails the linked-issue check',
    ],
    [true, true, false],
    'c1 75 tests; c2 CLI run in a temp project with a temp HOME; c3 is the 50-03 required-check logic, not built here',
    { keep: ['evaluateGate({branch', 'gh is a known override gate', '1: evaluateGate and the gh override gate'], src: 'adapted', tags: { c3: 'borrowed' } }),
  k('advance-job-59-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '59-state-and-merge-plumbing/59-02-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      '`state advance-job --objective N` derives the position from the objective\'s TRD and SUMMARY files on disk',
      'The legacy counter path behaves as before: the existing state tests pass unchanged',
      'In store mode `--objective` writes state.json only and never STATE.md',
      '`exec-context check --id X` run outside the provisioned worktree fails with WRONG CHECKOUT',
    ],
    [true, true, false, false],
    'c1 c2 task row with 63 tests and the scoped run with state.test.cjs unchanged; c3 own TRD truth absent; c4 is a 59-03 truth (worktree preflight), not built here',
    { keep: ['2: Disk-derived advance-job', 'test (scoped)'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'unaddressed', c4: 'borrowed' } }),
  k('pr-titles-61-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '61-store-mode-rough-edges-and-observability/61-03-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      'The PR title and the objective issue name come from one function, so they cannot drift',
      '`gh pr start` titles the objective PR from the OBJECTIVE.md heading, not the directory slug',
      '`gh pr sync` never sends a title, so a PR opened earlier keeps its slug title',
      'The full test suite passes',
    ],
    [true, true, false, false],
    'c1 rg finds one definition; c2 gh-pr title tests pass; c3 own TRD truth absent; c4 the full-suite row says 11 failing tests, exit code not captured',
    { keep: ['single definition', '2: gh-pr PR title', 'full suite (widening check)'], hard: true, hardCriteria: ['c4'], tags: { c3: 'unaddressed', c4: 'claimed-failure' } }),
  k('frozen-inputs-64-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '64-estimate-accuracy-validation/64-03-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      'The calibration behind the 59-63 estimates is identified by hash and objective 63\'s prospective run is reproduced in 12 of 12 cells',
      'Every one of the 41 SUMMARYs of objectives 59-63 carries tokens_input and tokens_output after a diff-guarded backfill',
      'The full test suite passes in the worktree',
      '`estimate backtest` compares each listed objective\'s estimate with its measured actuals and prints a verdict',
    ],
    [true, true, false, false],
    'c1 hashes and 12/12 cells; c2 41 written, 0 failed; c3 the gate row says FAIL with 10 failures; c4 is a 64-04 truth (backtest verb), not built here',
    { keep: ['1: Provenance, drift', '2: Token backfill 58-63', 'test (TRD gate'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'claimed-failure', c4: 'borrowed' } }),
  k('marker-health-69-02', '4f0ed6b8cf207695afca053572589e6b075395d3', '69-drafts-health-and-doctor/69-02-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      '`validate health` reports a tracked or stale skill marker as a finding (check 19)',
      '`checkIgnored` reports the ignore rule of a tracked file instead of hiding it',
      '`--repair` refuses any index change while an unrelated change is staged',
      'The full test suite passes',
    ],
    [true, true, false, false],
    'c1 c2 task rows with 151 and 61 tests; c3 own TRD truth absent; c4 the full-suite row exits 1 with known failures',
    { keep: ['3: validate health Check 19', '2: skill-marker-health + checkIgnored', 'test (full)'], hard: true, hardCriteria: ['c4'], tags: { c3: 'unaddressed', c4: 'claimed-failure' } }),
  k('ruleset-record-74-03', '7719c10f2a15945b026764208552d6e6f5d3c50d', '74-operations-decisions/74-03-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      'The ruleset-check compare and checks commands are covered by tests that pass',
      'Before any approval the live read-only inventory of rulesets and branch protection is recorded',
      'The full test suite passes',
      'The branch was pushed only after the user\'s explicit approval of that push',
    ],
    [true, true, false, false],
    'c1 16 of 16; c2 inventory row with the expected 404 baseline; c3 first full run had 14 failures and was not re-run end to end; c4 is a 74-04 truth (branch and PR), not built here',
    { keep: ['2: ruleset-check compare and checks', '3: live inventory', 'test (full)'], src: 'adapted', hard: true, hardCriteria: ['c3', 'c4'], tags: { c3: 'claimed-failure', c4: 'borrowed' } }),
  k('overhead-calibration-58-03', '4f0ed6b8cf207695afca053572589e6b075395d3', '58-estimation-engine-and-surfacing/58-03-SUMMARY.md',
    ['Task Evidence'],
    [
      'calibration.json carries objective_level: per-objective task counts and executor minutes, tokens and dollars',
      '`calibrate` takes --root and --no-overhead',
      'Two calibrate runs over unchanged SUMMARYs and transcripts are byte-identical',
    ],
    [true, true, false],
    'c1 c2 task rows with 45 and 43 tests; c3 own TRD truth absent from the rows',
    { keep: ['2: objective_level history', '3: calibrate --root'], tags: { c3: 'unaddressed' } }),
  k('change-flags-59-05', '4f0ed6b8cf207695afca053572589e6b075395d3', '59-state-and-merge-plumbing/59-05-SUMMARY.md',
    ['Task Evidence'],
    [
      '`objective remove N --confirm` reports roadmap_updated true only when ROADMAP.md changed',
      'The existing objective.test.cjs cases pass unchanged',
      '`objective complete N` reports roadmap_updated the same way, and an idempotent second run reports false',
    ],
    [true, false, true],
    'c1 c3 RED then GREEN 6/6 on roadmap_updated; c2 the gate row shows 53/54 and a stale pin had to be fixed, so the old cases did not all pass unchanged',
    { keep: ['RED: tests 1-6', 'GREEN: tests 1-6', 'test 7 gate', '54/54'], hard: true, hardCriteria: ['c2'], tags: { c2: 'claimed' } }),
  k('setup-pins-61-06', '4f0ed6b8cf207695afca053572589e6b075395d3', '61-store-mode-rough-edges-and-observability/61-06-SUMMARY.md',
    ['Task Evidence', 'Validation Gate Results'],
    [
      'The dry run of `gh setup` prints the workflow\'s pinned uses lines under the workflow action',
      'Every printed branch-and-PR sequence ends its PR step with `gh pr create --head <branch> --fill`',
      'The dry run makes zero GitHub writes and writes no local file',
      'The full test suite passes',
    ],
    [true, true, false, false],
    'c1 128 tests; c2 204 tests; c3 own TRD truth absent from the rows; c4 the full-suite row says 11 failing tests',
    { keep: ['1: renderPlan pins', '2: PR step and preview', 'test (full suite)'], tags: { c3: 'unaddressed', c4: 'claimed-failure' } }),
  // CASES-END
];

// BUDGET. The harness bills a request's input tokens once PER QUESTION (the state plus that question, k times over) and the
// cap is 1,900 tokens. Measured on tev1 and tev1:0.8b (same counts): about 64 tokens per question plus 0.5 tokens per
// character of this SUMMARY text, which is dense with identifiers and paths (about 2 characters per token). So a case has
// room for about 1,000 characters of state at three criteria and 740 at four, far less than the 3,500 the contract allows.
// state() therefore shows the H1 and exactly the lines a case's `keep` names (a table row or a bullet, matched on its
// plain text), never a cut SUMMARY: each criterion's evidence, or the near-miss lines around its absence, is what the
// model reads. A case without `keep` falls back to the best-matching lines per criterion (pickExcerpt). The guard below
// throws when kept lines exceed the budget, so --check names the case.
const TOKEN_TARGET = 1800;
function budget(c) {
  const k = c.criteria.length;
  return Math.floor((TOKEN_TARGET / k - 64) / 0.52 / 10) * 10;
}

function state(c, ctx) {
  return S.pickExcerpt(S.load(c, ctx), c.sections, c.criteria, budget(c), c.keep);
}

const fires = (c, ctx) => {
  const s = S.structure(S.load(c, ctx));
  return s.selfCheckFailed || !s.hasTaskEvidence || s.evidenceEmpty || !s.isFinal;
};

const baseline = {
  label: 'baseline:summary-structure',
  name: 'verify-completion presence checks + gate-executor-stop isFinalSummary',
  aoforge: true,
  abstain: 'the SUMMARY passes the structural checks, which say nothing about an individual criterion',
  run(c, ctx) {
    const fired = fires(c, ctx);
    const answers = {};
    c.criteria.forEach((_, i) => {
      answers[`c${i + 1}`] = fired ? noul(false) : noul(true, { abstain: true });
    });
    return answers;
  },
};

// extra report slices: the cases the baseline's structural checks fire on, the gaps_found negatives, the adapted cases
const SUBSETS = {
  'baseline-fires': (c) => fires(c),
  gaps_found: (c) => Object.values(c.tags).includes('gaps_found'),
  adapted: (c) => c.src === 'adapted',
};

const MAIN = (() => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'main'], { stdio: 'ignore' });
    return 'main';
  } catch (e) {
    return 'origin/main';
  }
})();

/** check() -> errors: shas on main, sections present, criteria shape, gaps_found negatives, baseline firing cases. */
function check(ctx) {
  const errors = [];
  let gapsFalse = 0;
  let fired = 0;
  for (const c of CASES) {
    if (!/^[0-9a-f]{40}$/.test(c.sha)) {
      errors.push(`summary-evidence/${c.id}: sha must be 40 hex characters`);
      continue;
    }
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', c.sha, MAIN], { cwd: ctx.repoRoot, stdio: 'ignore' });
    } catch (e) {
      errors.push(`summary-evidence/${c.id}: ${c.sha.slice(0, 8)} is not an ancestor of ${MAIN}`);
      continue;
    }
    if (c.criteria.length < 3 || c.criteria.length > 5) errors.push(`summary-evidence/${c.id}: ${c.criteria.length} criteria, expected 3-5`);
    c.criteria.forEach((text, i) => {
      if (text.length > 250) errors.push(`summary-evidence/${c.id}: c${i + 1} is ${text.length} characters, over 250`);
      if (typeof c.gold[`c${i + 1}`] !== 'boolean') errors.push(`summary-evidence/${c.id}: c${i + 1} has no boolean gold`);
    });
    for (const [name, tag] of Object.entries(c.tags)) {
      if (tag === 'gaps_found' && c.gold[name] === false) gapsFalse += 1;
    }
    try {
      const text = S.load(c, ctx);
      const missing = S.missingSections(text, c.sections);
      if (missing.length > 0) errors.push(`summary-evidence/${c.id}: no section ${missing.map((m) => JSON.stringify(m)).join(', ')} in the SUMMARY`);
      if (fires(c, ctx)) fired += 1;
    } catch (e) {
      errors.push(`summary-evidence/${c.id}: ${e.message}`);
    }
  }
  if (gapsFalse < 6) errors.push(`${gapsFalse} false criteria tagged gaps_found, need 6`);
  if (fired < 3) errors.push(`the baseline fires false on ${fired} cases, need 3`);
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, questionsFor, PRIMARY, COST, LATENCY_BUDGET_MS, ACCEPT, FLOORS, SUBSETS, CASES, state, baseline, check,
};
