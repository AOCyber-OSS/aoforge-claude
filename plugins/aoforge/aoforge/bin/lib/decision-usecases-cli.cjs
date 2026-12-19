'use strict';

// Adapters for the use cases asked from aof-tools commands (quick 49, TRD 49-04): model-tier, change-size,
// summary-evidence, todo-dedupe and secret-vs-fixture. Each adapter follows the contract in 49-JOB.md:
//
//   {name, questions(input), state(input), fromAnswers(answers, input) -> {value, p}, agree(heuristic, value),
//    logExcerpt(input), shouldAsk(input), prepare?, deferPrepare?, chunks?}
//
// Question wording is copied verbatim from scripts/eval-decide/fixtures/<use case>.cjs (quick 48) and the tests prove
// it against those files; the runtime mirror ships without scripts/, so these are copies, not requires. The state of
// each adapter is the eval fixture's state() for the same input. The modules are pure apart from reading a file for
// the secret and todo inputs: no network, no config, no client (decision-client.cjs composes them). Node builtins and
// ./decision-excerpt.cjs only.
//
// fromAnswers receives `answers` as parseResponse returns it (decision-systemone.cjs), keyed by question name, and
// returns null when they do not hold the question: the client treats that as a malformed response.

const excerptMod = require('./decision-excerpt.cjs');

/** The most criteria one summary-evidence request carries; the eval measured 3-4 inside the input-token cap. */
const MAX_CRITERIA = 4;
const TIER_RANK = Object.freeze({ haiku: 0, sonnet: 1, opus: 2 });

const TIER_TEXT_MAX = 1500; // eval texts are at most 428 chars; a longer TRD objective would dilute the question
const SIZE_TEXT_MAX = 1000;
const LOG_MAX = 120;
const MIN_BUDGET = 200; // budgetFor(k) goes to zero past 11 criteria; a request never carries that many
const BODY_FALLBACK_MAX = 1500;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const clip = (s) => String(s).replace(/\s+/g, ' ').trim();
const asText = (v) => (typeof v === 'string' ? v : '');
const probOf = (v) => (Number.isFinite(v) ? v : null);

/** The class a choice answer picked and its probability, or null when the answer is not usable. */
function choiceOf(answers, name) {
  const a = answers && answers[name];
  if (!a || typeof a.pred !== 'string') return null;
  const p = a.probs && Number.isFinite(a.probs[a.pred]) ? a.probs[a.pred] : null;
  return p === null ? null : { value: a.pred, p };
}

// ── model-tier ──────────────────────────────────────────────────────────────────────────────────────────────────────

const tierQuestions = () => [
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

/** model-tier: input {text, agent}; the role is not shown to the model (the eval state is the task text alone). */
const modelTier = {
  name: 'model-tier',
  questions: tierQuestions,
  state: (input) => asText(input && input.text).slice(0, TIER_TEXT_MAX),
  fromAnswers: (answers) => choiceOf(answers, 'tier'),
  agree: (heuristic, value) => heuristic === value,
  logExcerpt: (input) => clip(asText(input && input.text)).slice(0, LOG_MAX),
  shouldAsk: (input) => Boolean(input) && isText(input.text),
};

// ── change-size ─────────────────────────────────────────────────────────────────────────────────────────────────────

const sizeQuestions = () => [
  {
    name: 'size',
    type: 'choice',
    instructions: 'A developer described a change to make. How big is the work once it is done?',
    criteria: {
      micro: 'A trivial edit of one or two lines: a value, a name, a typo, one import',
      quick: 'A small self-contained task done in one sitting with atomic commits: a script, a bug fix, a flag, an experiment',
      build: 'A feature or objective that needs planning before code: several parts, a new subsystem, a migration',
    },
  },
];

/** change-size: input {description}. */
const changeSize = {
  name: 'change-size',
  questions: sizeQuestions,
  state: (input) => asText(input && input.description).slice(0, SIZE_TEXT_MAX),
  fromAnswers: (answers) => choiceOf(answers, 'size'),
  agree: (heuristic, value) => heuristic === value,
  logExcerpt: (input) => clip(asText(input && input.description)).slice(0, LOG_MAX),
  shouldAsk: (input) => Boolean(input) && isText(input.description),
};

// ── summary-evidence ────────────────────────────────────────────────────────────────────────────────────────────────

const EVIDENCE_NO = 'No: absent, or only claimed';
const EVIDENCE_YES = 'Yes: a command result, test, commit or file shows it';

// `group` is a field of the eval fixture's question; buildRequest ignores it. It stays so the questions deep-equal.
const evidenceQuestion = (name, criterion) => ({
  name,
  type: 'noul',
  group: 'evidence',
  instructions: `Does the SUMMARY show evidence that: ${criterion}`,
  criteria: { false: EVIDENCE_NO, true: EVIDENCE_YES },
});

const PRIMARY_SECTIONS = ['Accomplishments', 'Task Evidence'];
const FALLBACK_SECTIONS = ['Accomplishments', 'Task Evidence', 'Validation Gate Results', 'What shipped', 'Tests'];

const truthsOf = (input) => (input && Array.isArray(input.truths) ? input.truths.map(String) : []);

/** The SUMMARY sections to read: those of the primary pair it has, else the first two it has of the fallback list. */
function sectionsFor(text) {
  const primary = excerptMod.presentSections(text, PRIMARY_SECTIONS);
  return primary.length > 0 ? primary : excerptMod.presentSections(text, FALLBACK_SECTIONS).slice(0, 2);
}

/** A SUMMARY with none of the known sections: the H1, then the start of the body, cut to the request's budget. */
function bodyExcerpt(text, budget) {
  const stripped = text.replace(FRONTMATTER, '');
  const lines = stripped.split('\n');
  const h1 = lines.findIndex((l) => l.startsWith('# '));
  const head = excerptMod.headline(text);
  const body = (h1 >= 0 ? lines.slice(h1 + 1).join('\n') : stripped).replace(/^\s+/, '');
  const room = Math.min(BODY_FALLBACK_MAX, budget - (head ? head.length + 1 : 0));
  const cut = body.slice(0, Math.max(0, room));
  return head ? `${head}\n${cut}` : cut;
}

/** summary-evidence: input {summaryText, truths}; at most MAX_CRITERIA truths per request (see chunks). */
const summaryEvidence = {
  name: 'summary-evidence',
  /** chunks(input) -> inputs of at most MAX_CRITERIA truths each, carrying `offset`, the index of their first truth. */
  chunks(input) {
    const truths = input && Array.isArray(input.truths) ? input.truths : [];
    const base = (input && Number.isInteger(input.offset) ? input.offset : 0);
    const out = [];
    for (let i = 0; i < truths.length; i += MAX_CRITERIA) {
      out.push({ ...input, truths: truths.slice(i, i + MAX_CRITERIA), offset: base + i });
    }
    return out;
  },
  questions: (input) => truthsOf(input).map((truth, i) => evidenceQuestion(`c${i + 1}`, truth)),
  state(input) {
    const text = asText(input && input.summaryText);
    const truths = truthsOf(input);
    const budget = Math.max(MIN_BUDGET, excerptMod.budgetFor(Math.max(1, truths.length)));
    const sections = sectionsFor(text);
    if (sections.length === 0) return bodyExcerpt(text, budget);
    try {
      return excerptMod.pickExcerpt(text, sections, truths, budget);
    } catch {
      return excerptMod.excerpt(text, sections, budget);
    }
  },
  fromAnswers(answers, input) {
    if (!answers) return null;
    const asked = truthsOf(input).length;
    const count = asked > 0 ? asked : Object.keys(answers).filter((k) => /^c\d+$/.test(k)).length;
    const value = [];
    const p = [];
    for (let i = 1; i <= count; i += 1) {
      const a = answers[`c${i}`];
      const prob = a ? probOf(a.p) : null;
      if (prob === null) return null;
      value.push(prob > 0.5);
      p.push(prob);
    }
    return count > 0 ? { value, p } : null;
  },
  agree: (heuristic, value) => Array.isArray(heuristic) && Array.isArray(value) && heuristic.length === value.length
    && heuristic.every((h, i) => Boolean(h) === Boolean(value[i])),
  logExcerpt: (input) => excerptMod.headline(asText(input && input.summaryText)).slice(0, LOG_MAX),
  shouldAsk(input) {
    const truths = input && Array.isArray(input.truths) ? input.truths : [];
    return Boolean(input) && isText(input.summaryText) && truths.length >= 1 && truths.length <= MAX_CRITERIA && truths.every(isText);
  },
};

const ADAPTERS = Object.freeze({
  'model-tier': modelTier,
  'change-size': changeSize,
  'summary-evidence': summaryEvidence,
});

module.exports = { ADAPTERS, TIER_RANK, MAX_CRITERIA };
