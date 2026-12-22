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

const fs = require('fs');
const path = require('path');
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

// ── todo-dedupe ─────────────────────────────────────────────────────────────────────────────────────────────────────

const dedupeQuestions = () => [
  {
    name: 'duplicate',
    type: 'noul',
    instructions: 'Is todo B the same piece of work as todo A, so that adding B would duplicate A?',
    criteria: {
      false: 'No: different work, even if the area, files or wording overlap (siblings, follow-ups, or the next step of the same effort)',
      true: "Yes: doing one would complete the other; B restates A's problem and outcome",
    },
  },
];

const TODO_PROBLEM_MAX = 900; // eval problems are at most 337 characters; two sides plus labels stay under 2,000
const PREFILTER_MAX = 5;
const PREFILTER_MIN_SCORE = 2;
const LOG_PAIR_MAX = 200;

const fieldText = (v) => (v === undefined || v === null ? '' : String(v));

/** The same comparison key as todo-sync.cjs normalizeTitle (one pair of quotes dropped, lowercased, spaces collapsed); keep in step. */
function normalizeTitle(title) {
  return String(title).trim().replace(/^(['"])(.*)\1$/, '$2').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The text of the `## Problem` section (up to the next `## ` heading), trimmed; null when the body has none. */
function problemSection(body) {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => /^##\s+Problem\s*$/i.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^##\s/.test(lines[end])) end += 1;
  return lines.slice(start + 1, end).join('\n').trim();
}

/**
 * parseTodo(text) -> {title, area, problem} from a todo file (workflows/add-todo.md): `title:` and `area:` in the
 * frontmatter, the `## Problem` section as the problem. A file without frontmatter takes its title from the first
 * heading or line and its problem from the rest of the body; a missing field is ''.
 */
function parseTodo(text) {
  const raw = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '';
  const fm = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(raw);
  const head = fm ? fm[1] : '';
  const body = fm ? raw.slice(fm[0].length) : raw;
  const field = (name) => {
    const m = new RegExp(`^${name}:[ \\t]*(.*)$`, 'm').exec(head);
    return m ? m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim() : '';
  };
  let title = field('title');
  const section = problemSection(body);
  let problem = section;
  if (!title) {
    const lines = body.split('\n');
    const at = lines.findIndex((l) => l.trim() !== '');
    if (at >= 0 && !/^##\s+Problem\s*$/i.test(lines[at])) {
      title = lines[at].replace(/^#+\s*/, '').trim();
      if (section === null) problem = lines.slice(at + 1).join('\n').trim();
    }
  }
  if (problem === null) problem = body.trim();
  return { title, area: field('area'), problem };
}

const areaKey = (area) => fieldText(area).trim().toLowerCase();
const stemKey = (todo) => fieldText(todo.stem !== undefined && todo.stem !== null ? todo.stem : todo.title);

/**
 * prefilterTodos(newTodo, pending, {max = 5}) -> the pending todos worth asking about, at most max. A pending todo scores
 * the `wordSet` words its title and problem share with the new todo's, plus 2 for the same non-empty area; a score
 * under 2 is dropped. Order: an equal normalized title first, then by score, then by stem. The objects are returned as
 * given. Each pending todo is {stem?, title, area, problem}.
 */
function prefilterTodos(newTodo, pending, opts) {
  if (!newTodo || !Array.isArray(pending)) return [];
  const max = opts && Number.isInteger(opts.max) && opts.max >= 0 ? opts.max : PREFILTER_MAX;
  const wordsOf = (t) => excerptMod.wordSet(`${fieldText(t.title)} ${fieldText(t.problem)}`);
  const mine = wordsOf(newTodo);
  const mineTitle = normalizeTitle(fieldText(newTodo.title));
  const mineArea = areaKey(newTodo.area);
  const scored = [];
  for (const todo of pending) {
    if (!todo || typeof todo !== 'object') continue;
    let score = 0;
    for (const w of wordsOf(todo)) if (mine.has(w)) score += 1;
    if (mineArea !== '' && areaKey(todo.area) === mineArea) score += 2;
    const equal = mineTitle !== '' && normalizeTitle(fieldText(todo.title)) === mineTitle;
    if (equal || score >= PREFILTER_MIN_SCORE) scored.push({ todo, score, equal, key: stemKey(todo) });
  }
  scored.sort((a, b) => (b.equal - a.equal) || (b.score - a.score) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return scored.slice(0, max).map((x) => x.todo);
}

const todoSide = (label, todo) => {
  const t = todo && typeof todo === 'object' ? todo : {};
  return `Todo ${label}\nTitle: ${fieldText(t.title)}\nArea: ${fieldText(t.area)}\n${clip(fieldText(t.problem)).slice(0, TODO_PROBLEM_MAX)}`;
};
const todoTitle = (todo) => (todo && typeof todo === 'object' ? clip(fieldText(todo.title)) : '');

/** A noul answer as {value: p > 0.5, p}, or null when it is not usable. */
function noulOf(answers, name) {
  const a = answers && answers[name];
  const p = a ? probOf(a.p) : null;
  return p === null ? null : { value: p > 0.5, p };
}

/** todo-dedupe: input {a, b}; a is the existing todo and b the new one ("adding B would duplicate A"), each {title, area, problem}. */
const todoDedupe = {
  name: 'todo-dedupe',
  questions: dedupeQuestions,
  state: (input) => `${todoSide('A', input && input.a)}\n\n${todoSide('B', input && input.b)}`,
  fromAnswers: (answers) => noulOf(answers, 'duplicate'),
  agree: (heuristic, value) => Boolean(heuristic) === Boolean(value),
  logExcerpt: (input) => `${todoTitle(input && input.a)} | ${todoTitle(input && input.b)}`.slice(0, LOG_PAIR_MAX),
  shouldAsk: (input) => Boolean(input) && isText(todoTitle(input.a)) && isText(todoTitle(input.b)),
};

// ── secret-vs-fixture ───────────────────────────────────────────────────────────────────────────────────────────────

const secretQuestions = () => [
  {
    name: 'real',
    type: 'noul',
    instructions: 'A secret-detection pattern matched this line. Is the matched value a real, usable credential written into the file?',
    criteria: {
      false: 'No: a placeholder, an example, a test fixture value, a redaction marker, an environment or secret-store lookup, or a non-secret value the pattern matched by accident',
      true: 'Yes: a literal secret value (key, token, password, private key) that would grant access if leaked',
    },
  },
];

const SECRET_FILE_MAX_BYTES = 1024 * 1024;
const SECRET_LINE_MAX_CHARS = 300;
const SECRET_CONTEXT_LINES = 2;

const isInside = (root, target) => {
  const rel = path.relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/**
 * readSecretContext(root, file, line, {before = 2, after = 2}) -> {path: file, text} | null. Reads the file itself (never
 * the sweep's redacted text): the 1-based `line` with its neighbours, each cut to 300 characters, joined by "\n". null
 * for a file that is missing, not a regular file, over 1 MiB, binary, outside `root` (also through a symlink), or has no
 * such line.
 */
function readSecretContext(root, file, line, opts) {
  try {
    if (!isText(root) || !isText(file) || !Number.isInteger(line) || line < 1) return null;
    const count = (v) => (Number.isInteger(v) && v >= 0 ? v : SECRET_CONTEXT_LINES);
    const before = count(opts && opts.before);
    const after = count(opts && opts.after);
    const base = path.resolve(root);
    const target = path.resolve(base, file);
    if (!isInside(base, target)) return null;
    if (!isInside(fs.realpathSync(base), fs.realpathSync(target))) return null;
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > SECRET_FILE_MAX_BYTES) return null;
    const data = fs.readFileSync(target);
    if (data.includes(0)) return null;
    const lines = data.toString('utf8').split(/\r?\n/);
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    if (line > lines.length) return null;
    const text = lines.slice(Math.max(0, line - 1 - before), line + after).map((l) => l.slice(0, SECRET_LINE_MAX_CHARS)).join('\n');
    return { path: file, text };
  } catch {
    return null;
  }
}

/** A locator names the hit: {root, file, line}. A prepared input holds the text: {path, line?, text}. */
const isLocator = (i) => Boolean(i) && typeof i === 'object' && isText(i.root) && isText(i.file) && Number.isInteger(i.line) && i.line >= 1;
const isPrepared = (i) => Boolean(i) && typeof i === 'object' && isText(i.path) && isText(i.text);

/** The prepared form of either input shape, or null (a locator is read from disk on the spot). */
function secretContext(input) {
  if (isPrepared(input)) return input;
  return isLocator(input) ? secretAdapter.prepare(input) : null;
}

/**
 * secret-vs-fixture: input {root, file, line}, the locator of a Secrets-category sweep hit. deferPrepare: the raw line
 * is read in the worker, so a job file and a shadow record hold only the locator. prepare returns {path, line, text}
 * (line is added so logExcerpt can name the place); a missing or unreadable file prepares to null, which is never asked.
 * logExcerpt is `file:line` and never the line, its context or the root.
 */
const secretAdapter = {
  name: 'secret-vs-fixture',
  deferPrepare: true,
  questions: secretQuestions,
  prepare(input) {
    if (!isLocator(input)) return null;
    const ctx = readSecretContext(input.root, input.file, input.line);
    return ctx ? { path: ctx.path, line: input.line, text: ctx.text } : null;
  },
  state(input) {
    const ctx = secretContext(input);
    return ctx ? `File: ${ctx.path}\n${ctx.text}` : '';
  },
  fromAnswers: (answers) => noulOf(answers, 'real'),
  agree: (heuristic, value) => Boolean(heuristic) === Boolean(value),
  logExcerpt(input) {
    if (!input || typeof input !== 'object') return '';
    const file = clip(asText(input.file) || asText(input.path));
    if (file === '') return '';
    return Number.isInteger(input.line) ? `${file}:${input.line}` : file;
  },
  shouldAsk: (input) => isLocator(input) || isPrepared(input),
};

const ADAPTERS = Object.freeze({
  'model-tier': modelTier,
  'change-size': changeSize,
  'summary-evidence': summaryEvidence,
  'todo-dedupe': todoDedupe,
  'secret-vs-fixture': secretAdapter,
});

module.exports = { ADAPTERS, parseTodo, prefilterTodos, readSecretContext, TIER_RANK, MAX_CRITERIA };
