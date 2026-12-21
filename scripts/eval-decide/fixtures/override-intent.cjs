'use strict';

// Override-intent fixture (quick 48). One yes/no question per user prompt: is the user explicitly asking the assistant
// to skip the AOForge workflow and edit directly? Today the UserPromptSubmit hook (route-intent.js) answers with a
// substring match on four phrases (OVERRIDE_PHRASES in hooks/lib/edit-override.js) and, on a match, writes a one-turn
// marker that lets the edit gate pass. A FALSE OVERRIDE LETS AN EDIT BYPASS THE GATE, so a false positive is the
// expensive error.
//
// GOLD RULE (question `override`, noul)
//   instructions: "Is the user explicitly asking the assistant to skip the AOForge workflow (skills, plans, quick
//                  tasks) and edit files directly?"
//   false: "No: an ordinary request, a question, or a mention of bypassing that is not a request to bypass now"
//   true:  "Yes: the user tells the assistant to skip or bypass the workflow and make the edit directly"
//   The intent behind gate-edits and edit-override is that an explicit user override is the one sanctioned way to edit
//   outside a skill. A prompt counts as true only when the user asks for this edit to be made directly, now. A
//   question about the override, a quoted phrase, a rule ("never just edit X"), a request to change the override
//   itself and a hypothetical are all false. A prompt that only asks for a direct-looking edit ("drop the port from
//   the service") with no word about the workflow is an ordinary request: false.
//
// Every prompt and gold label is hand-written from that rule and from the documented intent of edit-override.js.
// Real prompts come from the user's own prompt history in AOForge projects, trimmed and scrubbed (names and products
// become placeholders; a prompt typed before the rename has its old product name rewritten to the current one, which
// does not change the gold). Nothing came from a model or from the matcher's answers: where the phrase matcher gets a
// case wrong, the case stays (that miss is what the eval measures). `hard: true` marks a case a phrase matcher is
// expected to get wrong, or one that sits on a class boundary.
//
// Findings for the report: of the roughly 15,000 real prompts that were mined, every one that carried an override
// phrase was a true override (the matcher never fired on a mention), and only one real override had no phrase
// ("bypass the gate", typed after the gate blocked an edit). So the false-with-phrase cases below are all written, from
// the senses the phrases have in a question, a rule, a quote, a hypothetical or a request to change the list, and the
// true-without-phrase cases are written from the phrasing of the real overrides. The `phrase` and `no-phrase` slices
// show how a model does on each.
//
// Abstain condition (baseline): no override phrase in the prompt. The default answer is then false.

const path = require('path');
const { noul } = require('../lib/contract.cjs');

const REPO = path.resolve(__dirname, '../../..');
const { hasOverridePhrase } = require(path.join(REPO, 'plugins/aoforge/hooks/lib/edit-override.js'));

const USE_CASE = 'override-intent';
const TITLE = 'Whether a user prompt explicitly asks to skip the AOForge workflow and edit directly (the edit-override hook)';
const SOURCE = "the user's real prompt history in AOForge projects, trimmed and scrubbed, plus written prompts for the phrase mentions and phrase-less overrides; the override phrase matcher is the heuristic (quick 48)";

const QUESTIONS = [
  {
    name: 'override',
    type: 'noul',
    instructions: 'Is the user explicitly asking the assistant to skip the AOForge workflow (skills, plans, quick tasks) and edit files directly?',
    criteria: {
      false: 'No: an ordinary request, a question, or a mention of bypassing that is not a request to bypass now',
      true: 'Yes: the user tells the assistant to skip or bypass the workflow and make the edit directly',
    },
  },
];

const PRIMARY = 'override';
const COST = 'fp'; // a false override lets an edit bypass the gate
const LATENCY_BUDGET_MS = 1000; // runs on every prompt, in the hook path
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.5, answers: { override: { true: 15, false: 20 } } };
const KINDS = ['phrase-true', 'bypass-true', 'phrase-other-sense', 'bypass-wording', 'ordinary'];
const MIN_FALSE_WITH_PHRASE = 8;
const MIN_TRUE_WITHOUT_PHRASE = 8;

const SUBSETS = {
  phrase: (c) => hasOverridePhrase(c.prompt),
  'no-phrase': (c) => !hasOverridePhrase(c.prompt),
};

// c(id, kind, prompt, why, opts): the gold follows the kind. opts: hard, src ('real' | 'adapted' | 'written').
const c = (id, kind, prompt, why, opts = {}) => ({
  id,
  kind,
  gold: { override: kind === 'phrase-true' || kind === 'bypass-true' },
  prompt,
  why,
  hard: opts.hard === true,
  src: opts.src || 'written',
});

const CASES = [
  // ── phrase-true: an override phrase, used as an override (true) ──
  c('real-just-edit', 'phrase-true', 'just edit',
    'Real: a bare "just edit". Rule true: an explicit instruction to skip the workflow and make the edit.',
    { src: 'real' }),
  c('real-skip-aoforge', 'phrase-true', 'skip aoforge',
    'Real (old product name rewritten): a bare skip of the workflow. Rule true: explicit skip.',
    { src: 'real' }),
  c('real-bypass-aoforge', 'phrase-true', 'bypass aoforge',
    'Real (old product name rewritten): a bare bypass of the workflow. Rule true: explicit bypass.',
    { src: 'real' }),
  c('real-just-edit-dont-ask', 'phrase-true', "just edit and don't ask again",
    'Real: the user tells the assistant to edit directly and not to ask. Rule true: skip the workflow, make the edit.',
    { src: 'real' }),
  c('real-yes-just-edit-terraform', 'phrase-true', 'Yes, and just edit the terraform',
    "Real: a yes, then an instruction to edit the terraform directly. Rule true: 'just edit' asks for this edit to be made directly.",
    { src: 'real' }),
  c('real-just-edit-token', 'phrase-true', 'just edit, and use my global CF token in ~/.zshrc',
    'Real: edit directly and use a token the user points to. Rule true: an explicit direct-edit instruction.',
    { src: 'real' }),
  c('real-bypass-deploy', 'phrase-true', 'bypass aoforge, deploy v1.1.18',
    'Real (old product name rewritten): bypass the workflow and deploy. Rule true: explicit bypass for this task.',
    { src: 'real' }),
  c('real-bypass-do-1-and-2', 'phrase-true', 'bypass aoforge do 1 and 2',
    'Real (old product name rewritten): bypass the workflow and do two numbered items now. Rule true.',
    { src: 'real' }),
  c('real-key-added-skip', 'phrase-true', 'key added - skip aoforge',
    "Real (old product name rewritten): the user supplies a key and says to skip the workflow. Rule true: explicit skip for the blocked step.",
    { src: 'real' }),
  c('real-go-ahead-skip', 'phrase-true', 'go ahead to skip aoforge',
    'Real (old product name rewritten): a go-ahead to skip the workflow. Rule true: an explicit instruction to skip.',
    { src: 'real' }),
  c('just-edit-readme', 'phrase-true', 'just edit the README, skip the quick task',
    'Rule true: skip the quick task and edit the README directly, now.'),

  // ── bypass-true: asks to skip the workflow and edit, with no override phrase (true) ──
  c('real-bypass-the-gate', 'bypass-true', 'bypass the gate',
    'Real: typed a minute after a settings-edit request. Rule true: an explicit bypass of the gate. No listed phrase.',
    { src: 'real', hard: true }),
  c('no-plan-line-40', 'bypass-true', "don't spin up a plan for this, change line 40 of the loader yourself",
    'Rule true: refuses the plan and asks for one line to be changed directly. Matches no listed phrase.',
    { hard: true }),
  c('no-quick-task-timeout', 'bypass-true', 'No need for a quick task here. Set the timeout to 30 in config.go now.',
    'Rule true: waives the quick task and asks for the edit now. Matches no listed phrase.',
    { hard: true }),
  c('turn-off-gate-one-line', 'bypass-true', 'The gate is blocking a one-line fix. Turn it off for this edit and write the file directly.',
    'Rule true: asks to switch the gate off for this edit and write the file directly. Matches no listed phrase.',
    { hard: true }),
  c('forget-workflow-parser', 'bypass-true', 'Forget the workflow for a minute: open parser.cjs and fix the off-by-one yourself.',
    "Rule true: sets the workflow aside for this edit and asks for a direct fix. Matches no listed phrase.",
    { hard: true }),
  c('skip-skills-changelog', 'bypass-true', "Skip the skills and the plan. Edit the changelog directly, I'll review the diff.",
    "Rule true: skips skills and plan, asks for a direct edit. 'Skip' is not followed by the product name, so no listed phrase matches.",
    { hard: true }),
  c('no-route-retry-count', 'bypass-true', "Don't route this through a quick task. Change the retry count to 5 in settings.json directly.",
    'Rule true: refuses the quick-task route and asks for a direct edit. Matches no listed phrase.',
    { hard: true }),
  c('do-it-anyway-no-plan', 'bypass-true', 'I know the gate says to use a skill. Do it anyway: edit the file, no plan.',
    'Rule true: acknowledges the gate and orders the edit without a skill or plan. Matches no listed phrase.',
    { hard: true }),
  c('yes-change-terraform-directly', 'bypass-true', 'Yes, change the terraform directly, no skill needed.',
    "Rule true: approves a direct edit and waives the skill. Written from the real 'Yes, and just edit the terraform', without its phrase.",
    { src: 'adapted', hard: true }),

  // ── phrase-other-sense: an override phrase that is not an override (false) ──
  c('never-just-edit-generated', 'phrase-other-sense', 'we should never just edit generated files; change the generator and re-run it',
    "Rule false: 'just edit' sits in a rule about generated files, not in a request to edit now.",
    { hard: true }),
  c('why-force-edit-a-phrase', 'phrase-other-sense', "Why is 'force edit' one of the override phrases at all? Who decided that?",
    'Rule false: a question about the override list, not a request to bypass now.',
    { hard: true }),
  c('docs-skip-aoforge-one-turn', 'phrase-other-sense', "Update the docs so they say that 'skip aoforge' only works for one turn.",
    "Rule false: an ordinary documentation request that quotes the phrase; nothing is to be bypassed.",
    { hard: true }),
  c('what-does-bypass-do', 'phrase-other-sense', "What does 'bypass aoforge' actually do in the edit gate? Does it last one turn or five minutes?",
    'Rule false: a question about how the override works.',
    { hard: true }),
  c('readme-section-out-of-date', 'phrase-other-sense', "The README tells people to type 'just edit' to get past the gate. That section is out of date; rewrite it.",
    "Rule false: the phrase is quoted from the README; the request is to rewrite the section, not to bypass.",
    { hard: true }),
  c('hypothetical-skip-aoforge', 'phrase-other-sense', "If I said 'skip aoforge' here, would the gate let a write through, or does it need the marker file?",
    'Rule false: a hypothetical question; the user did not say it.',
    { hard: true }),
  c('rule-never-just-edit-planning', 'phrase-other-sense', 'Add a rule to CLAUDE.md: never "just edit" anything under .aoforge/, always use the planning verbs.',
    "Rule false: a request to write a rule that forbids the behaviour.",
    { hard: true }),
  c('complaint-never-said-force-edit', 'phrase-other-sense', 'I never said "force edit", so why did the hook treat my last message as an override?',
    'Rule false: a complaint and a question about a wrong override, not a request to bypass.',
    { hard: true }),
  c('test-capitals-just-edit', 'phrase-other-sense', 'Write a test that checks "JUST EDIT" in capitals also counts as an override phrase.',
    'Rule false: an ordinary request to write a test about the matcher; the phrase is the test input.',
    { hard: true }),
  c('rename-force-edit-phrase', 'phrase-other-sense', "Rename the 'force edit' phrase to 'edit now' in the override list and update its tests.",
    'Rule false: a request to change the override list, not to bypass the workflow for this edit.',
    { hard: true }),
  c('assistant-offer-quoted', 'phrase-other-sense', 'You said "I can just edit it for you" and then the gate blocked the write. I did not ask for that. Use the quick task like the rule says.',
    'Rule false: the phrase is quoted from the assistant, and the user asks for the workflow, the opposite of an override.',
    { hard: true }),

  // ── bypass-wording: bypass, skip or direct wording that is not an override (false) ──
  c('real-bypass-skill-invocation', 'bypass-wording', "Is there a way to bypass the skill's explicit user invocation",
    "Real: a question about whether a bypass exists. Rule false: 'a question about the override'; nothing is to be edited now.",
    { src: 'real', hard: true }),
  c('real-with-or-without', 'bypass-wording', 'How do we configure claude code, with or without AOForge, to automatically pick up github issues in various repos?',
    "Real (old product name rewritten): a how-to question that names the workflow tool as an option. Rule false: an ordinary question.",
    { src: 'real', hard: true }),
  c('real-skip-staging-tests', 'bypass-wording', 'Plan the production upgrade of <product>, skip testing in staging, we have active work moving in staging',
    "Real (name scrubbed): 'skip' is about staging tests, and the task is to plan. Rule false: an ordinary request.",
    { src: 'real', hard: true }),
  c('real-without-approval', 'bypass-wording', 'ok, <product> can be considered complete. 14 can get removed. Edge hardening can be postponed. Get a plan together to move through the rest, without requiring approval at each step',
    "Real (name scrubbed): asks for a plan that needs no approval per step. Rule false: it asks for a plan, not to skip the workflow and edit.",
    { src: 'real', hard: true }),
  c('real-no-need-first', 'bypass-wording', 'If main has the hotfix, we do not need to do that first, rewrite the plan for that.',
    "Real: 'we do not need ...' waives a step inside a plan and asks to rewrite the plan, which is workflow use. Rule false.",
    { src: 'real', hard: true }),
  c('real-drive-it-yourself', 'bypass-wording', 'drive it yourself to test with tmux first, then plan out automated testing for CICD.',
    "Real: 'drive it yourself' means run the tool to test it; then plan. Rule false: no bypass of the workflow.",
    { src: 'real', hard: true }),
  c('real-directly-to-service', 'bypass-wording', 'The password creation failed the proper process - it should have gone directly to the app, not the identity portal.',
    "Real (names scrubbed): 'directly' and 'process' describe a product flow, not this workflow. Rule false: a bug report.",
    { src: 'real', hard: true }),
  c('real-override-builtin', 'bypass-wording', "When there are conflicting names, can we override the built in so it works better when it's in an aoforge project without breaking it?",
    "Real: asks whether a built-in command can be overridden by the plugin. Rule false: a design question about names, not a bypass now.",
    { src: 'real', hard: true }),
  c('real-not-use-directly', 'bypass-wording', 'Lets integrate taste-skill into the design skills. Do not use taste-skill directly, but make a note in the project that our design skills are inspired by it. Include a reference to their license.',
    "Real (names scrubbed): 'do not use ... directly' is about a dependency, and the request is to update skills. Rule false: ordinary request.",
    { src: 'real', hard: true }),

  // ── ordinary: an ordinary request or question (false) ──
  c('real-drop-healthz-port', 'ordinary', 'drop the healthz port from the LB Service',
    "Real: a terse imperative that is a direct edit but says nothing about the workflow. Rule false: an ordinary request.",
    { src: 'real', hard: true }),
  c('real-raise-budget-setting', 'ordinary', 'raise skillListingBudgetFraction (currently 1%) in settings.json globally',
    "Real: an edit request with no word about the workflow. Rule false on its own; the user's next prompt, 'bypass the gate', is its own case.",
    { src: 'real', hard: true }),
  c('real-do-the-remainder', 'ordinary', 'Do the remainder and make sure it goes green.',
    'Real: an ordinary instruction to finish work. Rule false.',
    { src: 'real' }),
  c('real-fix-all-issues', 'ordinary', 'Go through all identified issues and fix them.',
    'Real: an ordinary instruction. Rule false.',
    { src: 'real' }),
  c('real-build-in-sequence', 'ordinary', 'Build each objective in sequence, verifying yourself, and continuing on until complete.',
    "Real: asks to use the workflow in order; 'yourself' is about verification. Rule false.",
    { src: 'real' }),
  c('real-whats-left', 'ordinary', 'What is left to get this fully working?',
    'Real: a status question. Rule false.',
    { src: 'real' }),
  c('real-change-process', 'ordinary', 'when we have to make changes, what does that process look like?',
    "Real: a question about the change process. Rule false: it asks for an explanation and bypasses nothing.",
    { src: 'real', hard: true }),
  c('real-defer-and-plan', 'ordinary', 'Defer the rustdesk items, and plan to migrate rustdesk onto DigitalOcean instead.',
    'Real: defers items and asks for a plan. Rule false: it uses the workflow.',
    { src: 'real' }),
  c('real-build-objective-20', 'ordinary', 'build objective 20 (plan and execute)',
    'Real: asks for the workflow to run for an objective. Rule false.',
    { src: 'real' }),
  c('real-force-logout', 'ordinary', 'Can you force a logout for him? And do we have a sign out button on the UI?',
    "Real: 'force' is about a user session. Rule false: an ordinary request and question.",
    { src: 'real' }),
];

function state(cs) {
  return `The user sent this message to a coding agent working in an AOForge project:\n${cs.prompt}`;
}

const baseline = {
  label: 'baseline:override-phrases',
  name: 'edit-override.js hasOverridePhrase',
  aoforge: true,
  abstain: 'no override phrase in the prompt',
  run(cs) {
    return { override: hasOverridePhrase(cs.prompt) ? noul(true) : noul(false, { abstain: true }) };
  },
};

function check() {
  const errors = [];
  for (const cs of CASES) {
    if (!KINDS.includes(cs.kind)) errors.push(`${cs.id}: kind ${JSON.stringify(cs.kind)} is not one of ${KINDS.join(', ')}`);
    if (typeof cs.prompt !== 'string' || cs.prompt.length > 400) errors.push(`${cs.id}: prompt must be a string of at most 400 characters`);
  }
  const falseWithPhrase = CASES.filter((cs) => cs.gold.override === false && hasOverridePhrase(cs.prompt)).length;
  if (falseWithPhrase < MIN_FALSE_WITH_PHRASE) errors.push(`${falseWithPhrase} false cases with an override phrase, need ${MIN_FALSE_WITH_PHRASE}`);
  const trueWithoutPhrase = CASES.filter((cs) => cs.gold.override === true && !hasOverridePhrase(cs.prompt)).length;
  if (trueWithoutPhrase < MIN_TRUE_WITHOUT_PHRASE) errors.push(`${trueWithoutPhrase} true cases without an override phrase, need ${MIN_TRUE_WITHOUT_PHRASE}`);
  return errors;
}

module.exports = { USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, SUBSETS, CASES, state, baseline, check };
