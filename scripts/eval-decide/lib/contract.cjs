'use strict';

// THE FIXTURE CONTRACT for the decision-model eval (quick 48) and the one validator that enforces it.
//
// A fixture module `fixtures/<USE_CASE>.cjs` exports:
//
//   USE_CASE           string, equal to the file name without .cjs
//   TITLE              one line: the decision and where AOForge makes it
//   SOURCE             one line: where the cases came from
//   QUESTIONS          [{name, type: noul|choice|score, instructions, criteria, group?}]   - and/or -
//   questionsFor(c)    per-case questions (names unique within a case; give them a shared `group`)
//   PRIMARY            group name | [group names] | 'pooled': what the decision rule scores
//   COST               'fp' | 'fn' | 'symmetric': the error that is expensive at this decision point
//   LATENCY_BUDGET_MS  the p95 a model must meet where the decision runs (hook path vs batch)
//   ACCEPT             optional, default RULE.defaultAccept: the accuracy needed to adopt when no AOForge heuristic exists
//   FLOORS             {cases: [min, max], hard: share, real?: share, answers: {group: {value: min}}, items?: min}
//   CASES              [{id, gold: {question: value}, why: 'one line', hard: boolean, src?: 'real'|'adapted'|'written', ...payload}]
//                      src 'real' = a real artifact, trimmed and scrubbed (placeholders and same-shape synthetic secret
//                      values do not change it); 'adapted' = a real artifact changed on purpose in a way that sets the gold
//                      (a mutation, a merge, a paraphrase); 'written' = composed by hand. A question with no gold key in a
//                      case is asked but not scored for that case.
//   state(c, ctx)      the text the model sees; ctx = {repoRoot, maxStateChars, diffChars}
//   baseline           null | {label: 'baseline:<x>', name, aoforge: boolean, hybrid?: boolean (default true),
//                      abstain: 'one line', run(c, ctx) -> answers}
//   check(ctx)         optional, returns string[] errors (e.g. SHA ancestry)
//   SUBSETS            optional {name: (c, ctx) => boolean}: extra report slices ('hard' and 'real' are built in); ctx is the
//                      {repoRoot, maxStateChars, diffChars} the report was built with
//   SCAN_STATES        optional, default true; false, or an array of privacy kinds (see privacy.cjs)
//
// Baseline answers, per question:
//   - an answer object; it may carry `abstain: true`, meaning the heuristic gave its default but did not fire;
//   - or null, meaning AOForge has no heuristic for that question at all (as for bash `destructive`).
// A PRIMARY group is never null: where the heuristic is silent, return its default with `abstain: true`. Hybrid rows
// exist only when `baseline.aoforge && baseline.hybrid !== false`: the heuristic decides when it fires, the model when
// it abstains. Helper code for a fixture lives in the fixture file, or in `lib/state-<uc>.cjs`, never in another
// `fixtures/*.cjs` (the registry loads every file there as a use case).
//
// Module map (all under scripts/eval-decide/):
//   run.cjs           flag parsing and lazy dispatch only; names no fixture
//   lib/registry.cjs  list() and load(name) over fixtures/*.cjs, in report order
//   lib/contract.cjs  this contract, validateFixture, the one-hot answer builders, the caps
//   lib/privacy.cjs   scanText / scanFile / scrubText
//   lib/check.cjs     --check, --show, --probe-length
//   lib/score.cjs     collapse, flips, hybrids, per-group scoring, the decision rule (RULE v1)
//   lib/ask.cjs       the System One request and the chat baseline request
//   lib/baselines.cjs the AOForge heuristics a baseline row calls (routing, bash) and the diff path-rules floor
//   lib/runner.cjs, lib/report.cjs   the network run and the report (TRD 48-09)
//
// Caps: tev1 and tev1:0.8b take at most 2048 prompt tokens (about 2.8 characters per token measured in quick 47) and
// answer a longer prompt with HTTP 400, never truncating. So a state is at most MAX_STATE_CHARS and the state plus
// JSON.stringify(questions) at most MAX_REQUEST_CHARS; `--probe-length` then checks the token margin on the real models.

const path = require('path');
const so = require('./systemone.cjs');
const privacy = require('./privacy.cjs');

const MAX_STATE_CHARS = 3500;
const MAX_REQUEST_CHARS = 5000;
const DEFAULT_HARD_SHARE = 0.25;
const COSTS = ['fp', 'fn', 'symmetric'];
const SRCS = ['real', 'adapted', 'written'];
const MAX_WHY_CHARS = 200;

// ── one-hot answer builders (the systemone.parseResponse shape) ─────────────────────────────────────────────────

function flagged(answer, opts) {
  if (opts && opts.abstain) answer.abstain = true;
  return answer;
}

/** noul(yes, {abstain}) -> {type: 'noul', p: 1 or 0}. */
function noul(yes, opts) {
  return flagged({ type: 'noul', p: yes ? 1 : 0 }, opts);
}

/** choice(pred, classes, {abstain}) -> a one-hot choice answer over the class names. */
function choice(pred, classes, opts) {
  const probs = {};
  for (const c of classes) probs[c] = c === pred ? 1 : 0;
  return flagged({ type: 'choice', pred, probs, confidence: 1 }, opts);
}

/** score(level, levels, {abstain}) -> a one-hot score answer; levels is the level count or the criteria array. */
function score(level, levels, opts) {
  const count = Array.isArray(levels) ? levels.length : levels;
  const probs = Array.from({ length: count }, (_, i) => (i === level ? 1 : 0));
  return flagged({ type: 'score', score: level, pred: level, probs, confidence: 1, legend: {} }, opts);
}

// ── fixture helpers ─────────────────────────────────────────────────────────────────────────────────────────────

/** questionsOf(fx, c) -> the questions asked about case c. */
function questionsOf(fx, c) {
  return typeof fx.questionsFor === 'function' ? fx.questionsFor(c) : fx.QUESTIONS;
}

const groupOf = (q) => q.group || q.name;

/** goldCounts(fx) -> {[group]: {[gold value as a string]: count}} over every (case, question) pair with a gold. */
function goldCounts(fx) {
  const counts = {};
  for (const c of fx.CASES) {
    for (const q of questionsOf(fx, c) || []) {
      const g = groupOf(q);
      if (!counts[g]) counts[g] = {};
      if (c.gold && c.gold[q.name] !== undefined) {
        const key = String(c.gold[q.name]);
        counts[g][key] = (counts[g][key] || 0) + 1;
      }
    }
  }
  return counts;
}

const statesCache = new WeakMap();

/**
 * buildStates(fx, ctx) -> [{c, state, error}] for every case (error is set when state() threw), memoised per fixture
 * and context so --check does not rebuild a git-backed state twice.
 */
function buildStates(fx, ctx) {
  const key = JSON.stringify([ctx.repoRoot, ctx.maxStateChars, ctx.diffChars]);
  let perFixture = statesCache.get(fx);
  if (!perFixture) {
    perFixture = new Map();
    statesCache.set(fx, perFixture);
  }
  if (!perFixture.has(key)) {
    perFixture.set(key, fx.CASES.map((c) => {
      try {
        return { c, state: fx.state(c, ctx), error: null };
      } catch (e) {
        return { c, state: null, error: e.message };
      }
    }));
  }
  return perFixture.get(key);
}

const isOneLine = (s) => typeof s === 'string' && s.trim() !== '' && !s.includes('\n');

function goldFits(q, value) {
  if (q.type === 'noul') return typeof value === 'boolean' ? null : 'a boolean';
  if (q.type === 'choice') return typeof value === 'string' && Object.prototype.hasOwnProperty.call(q.criteria, value) ? null : `one of ${Object.keys(q.criteria).join(', ')}`;
  return Number.isInteger(value) && value >= 0 && value < q.criteria.length ? null : `an integer level 0-${q.criteria.length - 1}`;
}

/**
 * validateFixture(fx, file, ctx) -> string[] of errors, each starting `<use case>` or `<use case>/<case id>`.
 * file is the fixture file (or just its name); ctx is {repoRoot, maxStateChars, diffChars}. Never throws.
 */
function validateFixture(fx, file, ctx) {
  const errors = [];
  const expected = path.basename(String(file), '.cjs');
  const uc = typeof fx.USE_CASE === 'string' ? fx.USE_CASE : expected;
  const fail = (msg) => errors.push(`${uc}: ${msg}`);
  const failCase = (id, msg) => errors.push(`${uc}/${id}: ${msg}`);
  const maxState = (ctx && ctx.maxStateChars) || MAX_STATE_CHARS;

  if (fx.USE_CASE !== expected) fail(`USE_CASE ${JSON.stringify(fx.USE_CASE)} does not match the file name ${expected}`);
  if (!isOneLine(fx.TITLE)) fail('TITLE must be a one-line string');
  if (!isOneLine(fx.SOURCE)) fail('SOURCE must be a one-line string');
  if (!COSTS.includes(fx.COST)) fail(`COST must be one of ${COSTS.join(', ')}`);
  if (typeof fx.LATENCY_BUDGET_MS !== 'number' || !(fx.LATENCY_BUDGET_MS > 0)) fail('LATENCY_BUDGET_MS must be a positive number');
  if (fx.ACCEPT !== undefined && !(typeof fx.ACCEPT === 'number' && fx.ACCEPT > 0 && fx.ACCEPT <= 1)) fail('ACCEPT must be a number in (0, 1]');
  if (fx.SCAN_STATES !== undefined && fx.SCAN_STATES !== true && fx.SCAN_STATES !== false) {
    if (!Array.isArray(fx.SCAN_STATES) || !fx.SCAN_STATES.every((k) => privacy.KINDS.includes(k))) {
      fail(`SCAN_STATES must be false or an array of privacy kinds (${privacy.KINDS.join(', ')})`);
    }
  }
  if (!Array.isArray(fx.CASES) || fx.CASES.length === 0) {
    fail('CASES must be a non-empty array');
    return errors;
  }
  if (!Array.isArray(fx.QUESTIONS) && typeof fx.questionsFor !== 'function') {
    fail('needs QUESTIONS and/or questionsFor(c)');
    return errors;
  }

  // questions per case, and the groups they form
  const groups = new Set();
  const perCase = new Map();
  for (const c of fx.CASES) {
    let questions;
    try {
      questions = questionsOf(fx, c);
      so.buildRequest('check', 'x', questions);
    } catch (e) {
      failCase(c.id, `questions do not build a request: ${e.message}`);
      continue;
    }
    perCase.set(c, questions);
    for (const q of questions) groups.add(groupOf(q));
  }
  if (Array.isArray(fx.QUESTIONS)) {
    try {
      so.buildRequest('check', 'x', fx.QUESTIONS);
      for (const q of fx.QUESTIONS) groups.add(groupOf(q));
    } catch (e) {
      fail(`QUESTIONS do not build a request: ${e.message}`);
    }
  }

  const primaryNames = fx.PRIMARY === 'pooled' ? Array.from(groups) : Array.isArray(fx.PRIMARY) ? fx.PRIMARY : [fx.PRIMARY];
  if (fx.PRIMARY === undefined || fx.PRIMARY === null) fail("PRIMARY is required (a group name, an array of names or 'pooled')");
  else for (const name of primaryNames) if (!groups.has(name)) fail(`PRIMARY names no question group: ${JSON.stringify(name)}`);

  // cases
  const ids = new Set();
  for (const c of fx.CASES) {
    if (typeof c.id !== 'string' || c.id === '') {
      fail('a case has no id');
      continue;
    }
    if (ids.has(c.id)) failCase(c.id, 'duplicate case id');
    ids.add(c.id);
    if (!isOneLine(c.why) || c.why.length > MAX_WHY_CHARS) failCase(c.id, `needs a one-line why of at most ${MAX_WHY_CHARS} characters`);
    if (typeof c.hard !== 'boolean') failCase(c.id, 'hard must be a boolean');
    if (c.src !== undefined && !SRCS.includes(c.src)) failCase(c.id, `src must be one of ${SRCS.join(', ')}`);
    const questions = perCase.get(c);
    if (!c.gold || typeof c.gold !== 'object') {
      failCase(c.id, 'gold must be an object');
      continue;
    }
    if (!questions) continue;
    for (const [name, value] of Object.entries(c.gold)) {
      const q = questions.find((x) => x.name === name);
      if (!q) failCase(c.id, `gold.${name} names no question of this case`);
      else {
        const wanted = goldFits(q, value);
        if (wanted) failCase(c.id, `gold.${name} is ${JSON.stringify(value)}, expected ${wanted}`);
      }
    }
  }

  // floors
  const floors = fx.FLOORS;
  if (!floors || typeof floors !== 'object') fail('FLOORS is required');
  else {
    const n = fx.CASES.length;
    if (Array.isArray(floors.cases) && floors.cases.length === 2 && (n < floors.cases[0] || n > floors.cases[1])) {
      fail(`${n} cases, expected ${floors.cases[0]}-${floors.cases[1]}`);
    } else if (!Array.isArray(floors.cases)) fail('FLOORS.cases must be [min, max]');
    const hardMin = typeof floors.hard === 'number' ? floors.hard : DEFAULT_HARD_SHARE;
    const hard = fx.CASES.filter((c) => c.hard === true).length;
    if (hard / n < hardMin) fail(`hard share ${Math.round((hard / n) * 100)}% (${hard}/${n}) is under the floor of ${Math.round(hardMin * 100)}%`);
    if (typeof floors.real === 'number') {
      const real = fx.CASES.filter((c) => c.src === 'real').length;
      if (real / n < floors.real) fail(`real share ${Math.round((real / n) * 100)}% (${real}/${n}) is under the floor of ${Math.round(floors.real * 100)}%`);
    }
    const counts = goldCounts(fx);
    for (const [group, wants] of Object.entries(floors.answers || {})) {
      if (!groups.has(group)) {
        fail(`FLOORS.answers names no question group: ${JSON.stringify(group)}`);
        continue;
      }
      for (const [value, min] of Object.entries(wants)) {
        const have = (counts[group] && counts[group][value]) || 0;
        if (have < min) fail(`${group}: ${have} cases with answer ${value}, need ${min}`);
      }
    }
    if (typeof floors.items === 'number') {
      const items = Object.values(counts).reduce((s, byValue) => s + Object.values(byValue).reduce((a, b) => a + b, 0), 0);
      if (items < floors.items) fail(`${items} scored items, need ${floors.items}`);
    }
  }

  // states
  let states = [];
  try {
    states = buildStates(fx, { ...ctx, maxStateChars: maxState });
  } catch (e) {
    fail(`state() could not run: ${e.message}`);
  }
  for (const s of states) {
    if (s.error) {
      failCase(s.c.id, `state() threw: ${s.error}`);
      continue;
    }
    if (typeof s.state !== 'string') {
      failCase(s.c.id, 'state() must return a string');
      continue;
    }
    if (s.state.length > maxState) failCase(s.c.id, `state is ${s.state.length} chars, over the ${maxState} cap`);
    const questions = perCase.get(s.c);
    if (questions) {
      const total = s.state.length + JSON.stringify(questions).length;
      if (total > MAX_REQUEST_CHARS) failCase(s.c.id, `state plus questions is ${total} chars, over the ${MAX_REQUEST_CHARS} cap`);
    }
  }

  // baseline
  const b = fx.baseline;
  if (b !== null && b !== undefined) {
    if (typeof b.label !== 'string' || !b.label.startsWith('baseline:')) fail("baseline.label must start with 'baseline:'");
    if (!isOneLine(b.name)) fail('baseline.name must be a one-line string');
    if (typeof b.aoforge !== 'boolean') fail('baseline.aoforge must be a boolean');
    if (b.aoforge === true && !isOneLine(b.abstain)) fail('baseline.abstain must say in one line when the heuristic abstains');
    if (typeof b.run !== 'function') fail('baseline.run must be a function');
    else {
      for (const c of fx.CASES) {
        const questions = perCase.get(c);
        if (!questions) continue;
        let answers;
        try {
          answers = b.run(c, ctx);
        } catch (e) {
          failCase(c.id, `baseline.run threw: ${e.message}`);
          continue;
        }
        if (!answers || typeof answers !== 'object') {
          failCase(c.id, 'baseline.run must return an answers object');
          continue;
        }
        for (const q of questions) {
          const a = answers[q.name];
          if (a === null || a === undefined) {
            if (primaryNames.includes(groupOf(q))) failCase(c.id, `baseline answer for PRIMARY question ${q.name} is null (return the default with abstain: true)`);
          } else if (a.type !== q.type) failCase(c.id, `baseline answer for ${q.name} has type ${JSON.stringify(a.type)}, expected ${q.type}`);
        }
      }
    }
  }

  if (typeof fx.check === 'function') {
    try {
      for (const e of fx.check(ctx) || []) errors.push(String(e).startsWith(`${uc}:`) || String(e).startsWith(`${uc}/`) ? String(e) : `${uc}: ${e}`);
    } catch (e) {
      fail(`check() threw: ${e.message}`);
    }
  }
  return errors;
}

module.exports = {
  validateFixture,
  noul,
  choice,
  score,
  questionsOf,
  goldCounts,
  buildStates,
  groupOf,
  MAX_STATE_CHARS,
  MAX_REQUEST_CHARS,
  DEFAULT_HARD_SHARE,
};
