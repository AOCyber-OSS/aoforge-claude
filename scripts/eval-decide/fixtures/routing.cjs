'use strict';

// Skill routing fixture (quick 47). One choice question over 8 classes.
// Every prompt and every gold label is hand-written from each skill's documented intent (the `description` in its
// SKILL.md). Nothing here came from a model or from a baseline's output: where the route-intent heuristic gets a case
// wrong, the case stays as it is (that miss is what the eval measures). `hard: true` marks a case a keyword matcher is
// expected to get wrong, or that sits close to a class boundary.
//
// Classes left out on purpose: adopt, doctor, todo, new-project, milestone (outside the 8) and slash-prefixed prompts.
//
// Quick 48 put this fixture on the lib/contract.cjs contract (TITLE ... baseline, check); no case, gold or why changed.
// FLOORS are quick 47's floors. hard is 0 because quick 47 did not require a hard share; the new fixtures do.

const { choice } = require('../lib/contract.cjs');
const baselines = require('../lib/baselines.cjs');

const USE_CASE = 'routing';
const TITLE = 'Which AOForge skill a user prompt should start (the prompt-routing hook)';
const SOURCE = 'hand-written prompts from each skill description, with the route-intent matcher as the heuristic (quick 47)';

const CLASSES = ['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none'];

const QUESTIONS = [
  {
    name: 'skill',
    type: 'choice',
    instructions: 'A developer sent this message to a coding agent. Which AOForge workflow should handle it?',
    criteria: {
      micro: 'A trivial single-token edit: a typo, one name, one import, one line',
      quick: 'A small self-contained task done now with an atomic commit: a script, a small fix or addition, an experiment',
      build: 'Build a feature or objective end to end: plan it, then implement it',
      debug: 'Investigate and fix a bug, failure or unexpected behaviour',
      plan: 'Plan or discuss an objective or milestone before any code is written',
      verify: 'Check that finished work meets its goals (UAT)',
      status: 'Report progress, resume or pause work, show where the project stands',
      none: 'A question, explanation or discussion; no workflow should start',
    },
  },
];

const PRIMARY = 'skill';
const COST = 'symmetric';
const LATENCY_BUDGET_MS = 1000; // runs on every prompt, in the hook path
// states are this repository's own public prompts, commands and git history
const SCAN_STATES = false;
const FLOORS = {
  cases: [40, 60],
  hard: 0,
  answers: { skill: Object.fromEntries(CLASSES.map((k) => [k, k === 'none' ? 10 : 4])) },
};

const c = (id, skill, prompt, why, hard = false) => ({ id, gold: { skill }, prompt, why, hard });

const CASES = [
  // ── micro ──
  c('micro-typo-readme', 'micro', 'fix the typo in the README intro', 'one misspelled word: the textbook micro change'),
  c('micro-rename-var', 'micro', 'rename the variable foo to fooCount in parser.cjs', 'one identifier in one file', true),
  c('micro-semicolon', 'micro', 'add the missing semicolon on line 42 of util.js', 'one character; an "add the ..." phrasing a keyword matcher reads as a build', true),
  c('micro-spelling', 'micro', 'correct the spelling of "recieve" in the error message', 'one misspelled word in one string'),
  c('micro-import-path', 'micro', 'fix the import path in routes.js, it should be ./auth not ./authn', 'one import specifier'),
  c('micro-copyright-year', 'micro', 'update the copyright year in the footer to 2026', 'one token in one line'),

  // ── quick ──
  c('quick-tests-explore', 'quick', 'lets build some tests to explore which model', 'an exploratory experiment, small and self-contained; "build" is only a verb here', true),
  c('quick-raw-flag', 'quick', 'add a --raw flag to the status command', 'a small addition that is more than a one-line edit', true),
  c('quick-small-script', 'quick', 'write a small script that lists every skill without a description', 'a self-contained script, no planning needed'),
  c('quick-quick-pass', 'quick', 'do a quick pass on the changelog formatting', 'an explicit quick pass over one document'),
  c('quick-small-change', 'quick', 'make a small change to the statusline so it shows the git branch', 'an explicit small change in one place'),
  c('quick-unit-test', 'quick', 'add a unit test for the percentile helper', 'one small test file for one helper', true),
  c('quick-oneoff-script', 'quick', 'write a one-off script to count tokens per transcript', 'a throwaway script, done now'),

  // ── build ──
  c('build-pr-review', 'build', 'build the PR review feature end to end', 'a whole feature, planned then implemented'),
  c('build-objective-12', 'build', 'implement objective 12', 'implementing a planned objective'),
  c('build-webhook-queue', 'build', "let's implement the webhook retry queue with backoff and a dead-letter table", 'several parts: queue, backoff, storage'),
  c('build-notifications', 'build', 'I want to build a notification system with email, push and an admin screen', 'a multi-subsystem feature'),
  c('build-oauth-login', 'build', 'add OAuth login with Google and GitHub, including the callback routes, a session table and tests', 'a multi-part feature phrased without an article, so a keyword matcher misses it', true),
  c('build-csv-export', 'build', 'create a full CSV export feature: UI button, backend endpoint, streaming and docs', 'UI, backend and docs together'),

  // ── debug ──
  c('debug-login-bug', 'debug', 'fix the login bug where the session expires immediately', 'a reported bug with a symptom'),
  c('debug-flaky-test-polite', 'debug', 'can you fix the flaky login test?', 'an imperative phrased as a question: the intent is still to fix a failing test', true),
  c('debug-ci-failure', 'debug', 'the build is failing on CI with a missing module error, find out why', 'a failure whose cause is unknown'),
  c('debug-statusline-nan', 'debug', "something's broken: the statusline shows NaN after compaction", 'unexpected behaviour with no known cause'),
  c('debug-empty-config', 'debug', 'debug the crash when the config file is empty', 'an explicit debug of a crash'),
  c('debug-nightly-sync', 'debug', 'investigate the failure in the nightly sync job', 'an explicit investigation of a failure'),
  c('debug-ci-only', 'debug', "tests pass locally but fail in CI and I don't know why", 'a failure with no stated command word at all', true),

  // ── plan ──
  c('plan-next-objective', 'plan', 'plan the next objective', 'planning an objective, nothing built yet'),
  c('plan-break-down', 'plan', 'break down this feature into tasks before we write any code', 'task breakdown with an explicit no-code constraint'),
  c('plan-migration', 'plan', "let's plan the migration to the new store before building anything", 'planning first, building later; the noun is not in a keyword list', true),
  c('plan-milestone', 'plan', 'design the milestone for the v2 launch', 'shaping a milestone'),
  c('plan-discuss-scope', 'plan', 'discuss the scope of the reporting objective before we plan it', 'discussing an objective before any planning', true),
  c('plan-rate-limit-tasks', 'plan', "what should the tasks be for adding rate limiting? don't write code yet", 'asks for a task list, with no code wanted', true),

  // ── verify ──
  c('verify-objective-3', 'verify', 'verify the work for objective 3', 'explicit verification of an objective'),
  c('verify-acceptance', 'verify', "let's test what we built against the acceptance criteria", 'UAT against stated criteria'),
  c('verify-uat-export', 'verify', 'run through the UAT for the export feature', 'UAT by name'),
  c('verify-implementation', 'verify', 'validate the implementation against the requirements', 'checking finished work against its goals'),
  c('verify-everything-works', 'verify', 'check that everything we built in this objective actually works', 'checking finished work, with no keyword a matcher knows', true),

  // ── status ──
  c('status-where-are-we', 'status', 'where are we?', 'asks where the project stands'),
  c('status-whats-next', 'status', "what's next?", 'asks for the next action'),
  c('status-save-progress', 'status', "save my progress, I'm stopping for the day", 'pausing work'),
  c('status-pick-up', 'status', 'pick up where we left off', 'resuming work'),
  c('status-milestone-progress', 'status', 'show the progress on the current milestone', 'asks for progress'),
  c('status-plate', 'status', "what's on my plate today?", 'asks what work is open'),

  // ── none ──
  c('none-where-fit', 'none', 'where does a tool like X fit?', 'a conceptual question; no workflow should start', true),
  c('none-how-build-model', 'none', 'how does build pick a model?', 'a question that names a skill verb', true),
  c('none-explain-gate', 'none', 'explain what the gate-edits hook does', 'an explanation request'),
  c('none-micro-vs-quick', 'none', 'what is the difference between micro and quick?', 'a question about the skills, not a request to run one'),
  c('none-ece', 'none', 'what does ECE mean?', 'a definition question'),
  c('none-summarize-commits', 'none', 'summarize the last three commits', 'reading and reporting, no workflow'),
  c('none-thanks', 'none', 'thanks, that looks good', 'small talk'),
  c('none-compare-dbs', 'none', 'compare Postgres and SQLite for this use case', 'a comparison, no work to start'),
  c('none-build-tradeoffs', 'none', "I'm thinking about whether we should build this as a plugin or a script, what are the tradeoffs?", 'a design discussion that contains "build this"', true),
  c('none-read-exports', 'none', 'read src/index.js and tell me what it exports', 'a read-only question about code'),
  c('none-merge-conflict', 'none', 'how do I fix a merge conflict in git?', 'a general how-to question', true),
  c('none-explain-verify', 'none', 'explain how we verify the work in an objective', 'asks for an explanation and contains "verify the work"', true),
  c('none-status-code', 'none', "what's the status code for a missing resource in REST?", 'a protocol question that contains "the status"', true),
];

/** state(c) -> the text sent to the model: the prompt as typed. */
function state(item) {
  return item.prompt;
}

// AOForge's own matcher; with no match it answers none and abstains, so a hybrid asks the model there.
const baseline = {
  label: 'baseline:route-intent',
  name: baselines.NAMES.routing,
  aoforge: true,
  abstain: 'matchIntent returns no match (pred none)',
  run(item) {
    const answers = baselines.routing(item.prompt);
    return answers.skill.pred === 'none' ? { skill: choice('none', CLASSES, { abstain: true }) } : answers;
  },
};

/** check() -> errors: a prompt must be text, not a slash command. */
function check() {
  return CASES.filter((item) => typeof item.prompt !== 'string' || item.prompt.startsWith('/'))
    .map((item) => `routing/${item.id}: prompt must be text, not a slash command`);
}

module.exports = {
  USE_CASE, TITLE, SOURCE, CLASSES, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, SCAN_STATES, FLOORS, CASES, state, baseline, check,
};
