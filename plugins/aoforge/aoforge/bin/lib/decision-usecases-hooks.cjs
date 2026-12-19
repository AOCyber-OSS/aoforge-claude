'use strict';

/**
 * decision-usecases-hooks.cjs — the adapters for the use cases that run inside hooks (quick 49, TRD 49-03; the
 * interface contract is in .aoforge/quick/49-local-decision-model-clef-with-rule-fall/49-JOB.md).
 *
 * Quick 48 is the source of every question below: the wording is copied verbatim from the eval fixtures, and the
 * test compares it with scripts/eval-decide/fixtures. The accuracy numbers quick 48 measured belong to that exact
 * wording and to the state text each adapter builds, so neither is reworded, shortened or "improved" here. The runtime
 * is mirrored without scripts/, so this module requires nothing from there.
 *
 * An adapter is pure: it builds the questions, builds the state text the model reads, and maps the parsed answers
 * back to the hook's own decision type. There is no network, no config and no client in this file; the client
 * (decision-client.cjs) composes it.
 *
 *   ADAPTERS[name] = {
 *     name,
 *     questions(input)            the System One questions (a fresh copy per call)
 *     state(input)                the text the model reads, equal to the eval fixture's state()
 *     fromAnswers(answers, input) -> {value, p}, or null when the answer is missing or of the wrong type
 *     shouldAsk?(input)           false when asking is pointless
 *     logExcerpt(input)           at most 200 characters for the shadow log
 *     agree(heuristic, value)     strict equality
 *   }
 */

const LOG_EXCERPT_MAX = 200;
const PROMPT_EXCERPT_MAX = 120;

function text(value) {
  return typeof value === 'string' ? value : '';
}

/** A deep copy, so a caller that edits a question cannot change the next request. */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function strictAgree(heuristic, value) {
  return heuristic === value;
}

/** The yes/no probability of answer `name`, or null when it is missing, not a noul answer or not finite. */
function noulP(answers, name) {
  const a = answers && typeof answers === 'object' ? answers[name] : null;
  if (!a || a.type !== 'noul' || typeof a.p !== 'number' || !Number.isFinite(a.p)) return null;
  return a.p;
}

/** fromAnswers for a yes/no question: value = threshold(p), p kept for the log. */
function fromNoul(name, threshold) {
  return (answers) => {
    const p = noulP(answers, name);
    return p === null ? null : { value: threshold(p), p };
  };
}

// ── routing (route-intent, UserPromptSubmit) ─────────────────────────────────────────────────────────────────────

const ROUTING_CLASSES = Object.freeze(['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none']);

// The skill a class suggests; `none` suggests nothing.
const SKILL_FOR_CLASS = Object.freeze({
  micro: '/aoforge:micro',
  quick: '/aoforge:quick',
  build: '/aoforge:build',
  debug: '/aoforge:debug',
  plan: '/aoforge:plan-objective',
  verify: '/aoforge:verify-work',
  status: '/aoforge:status',
  none: null,
});

const ROUTING_QUESTIONS = Object.freeze([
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
]);

const routing = {
  name: 'routing',
  // input: {prompt, skillActive}
  questions: () => clone(ROUTING_QUESTIONS),
  state: (input) => text(input && input.prompt),
  fromAnswers(answers) {
    const a = answers && typeof answers === 'object' ? answers.skill : null;
    if (!a || a.type !== 'choice' || !ROUTING_CLASSES.includes(a.pred)) return null;
    const p = a.probs && typeof a.probs[a.pred] === 'number' && Number.isFinite(a.probs[a.pred]) ? a.probs[a.pred] : 0;
    return { value: a.pred, p };
  },
  // A slash command, an empty prompt and a prompt typed while a skill is live are never asked.
  shouldAsk(input) {
    if (!input || typeof input.prompt !== 'string') return false;
    const prompt = input.prompt.trim();
    if (prompt === '' || prompt.startsWith('/')) return false;
    return !input.skillActive;
  },
  logExcerpt: (input) => text(input && input.prompt).slice(0, PROMPT_EXCERPT_MAX),
  agree: strictAgree,
};

// ── override-intent (route-intent, before arming the edit override) ──────────────────────────────────────────────

const OVERRIDE_QUESTIONS = Object.freeze([
  {
    name: 'override',
    type: 'noul',
    instructions: 'Is the user explicitly asking the assistant to skip the AOForge workflow (skills, plans, quick tasks) and edit files directly?',
    criteria: {
      false: 'No: an ordinary request, a question, or a mention of bypassing that is not a request to bypass now',
      true: 'Yes: the user tells the assistant to skip or bypass the workflow and make the edit directly',
    },
  },
]);

const overrideIntent = {
  name: 'override-intent',
  // input: {prompt}
  questions: () => clone(OVERRIDE_QUESTIONS),
  state: (input) => `The user sent this message to a coding agent working in an AOForge project:\n${text(input && input.prompt)}`,
  fromAnswers: fromNoul('override', (p) => p > 0.5),
  logExcerpt: (input) => text(input && input.prompt).slice(0, PROMPT_EXCERPT_MAX),
  agree: strictAgree,
};

// ── interactive-fallback (gate-interactive, on a pattern hit) ────────────────────────────────────────────────────

const INTERACTIVE_QUESTIONS = Object.freeze([
  {
    name: 'interactive',
    type: 'noul',
    instructions: "Does this command need an interactive terminal (a password or browser login prompt, an editor, or a change to the calling shell's environment) to finish?",
    criteria: {
      false: 'The command runs to completion with no prompt, editor or shell-environment change',
      true: "The command waits for a password, a browser login or an editor, or changes the calling shell's environment",
    },
  },
]);

const interactiveFallback = {
  name: 'interactive-fallback',
  // input: {command}
  questions: () => clone(INTERACTIVE_QUESTIONS),
  state: (input) => `Command: ${text(input && input.command)}`,
  // value true = "interactive: divert". The command runs only on a strong "not interactive" (p below 0.2).
  fromAnswers: fromNoul('interactive', (p) => p >= 0.2),
  logExcerpt: (input) => text(input && input.command).slice(0, LOG_EXCERPT_MAX),
  agree: strictAgree,
};

const ADAPTERS = Object.freeze({
  [routing.name]: Object.freeze(routing),
  [overrideIntent.name]: Object.freeze(overrideIntent),
  [interactiveFallback.name]: Object.freeze(interactiveFallback),
});

module.exports = { ADAPTERS, ROUTING_CLASSES, SKILL_FOR_CLASS };
