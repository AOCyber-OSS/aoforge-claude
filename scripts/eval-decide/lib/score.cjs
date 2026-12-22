'use strict';

// Scoring and the decision rule for the decision-model eval (quick 48). Pure functions: no I/O, no network.
// Quick 47's lib/metrics.cjs stays the home of the single metrics (accuracy, macroF1, Brier, ECE, MAE, percentile);
// this file composes them per question group, collapses repeats, builds hybrid rows and applies the rule.
//
// ANSWERS use the systemone.parseResponse shape, one object per case keyed by question name:
//   noul    {type: 'noul', p}
//   choice  {type: 'choice', pred, probs: {[option]: p}, confidence}
//   score   {type: 'score', score, pred, probs: [p per level], confidence}
// A baseline answer may also carry `abstain: true` (the heuristic gave its default without firing). A case that
// failed has answers null; a question the baseline cannot answer has answer null inside the answers object.
//
// collapseRepeats(answersList, questions)  one case's repeats (null = failed request) -> one answers object, or null
//                  when every repeat failed. noul: p is the mean of p, pred is p > 0.5. choice: probs averaged per
//                  option, pred the argmax with a tie going to the first criteria key (when every probability is 0
//                  the repeats' reported choices vote instead). score: probs averaged per level, pred the argmax
//                  level, score the mean of the reported expected scores. confidence is the mean probability of pred.
// flips(byCase)    a case flipped when its argmax answer to any question differs between its answered repeats; `of`
//                  counts the cases with at least 2 answered repeats. byCase is a Map (or object) of id -> answers[].
// hybridAnswers(baselineAnswers, modelAnswers, questions)  per question: a fired baseline answer is kept, an
//                  abstaining one is replaced by the model's, a null baseline takes the model's. If the model failed an
//                  abstaining baseline keeps its default and a null baseline stays null (a failure when scored).
//                  Every output answer carries source: 'baseline' | 'model'.
// scoreGroup(items, question)  items are {gold, answer}: gold is that question's gold value (undefined or null means
//                  the case has no gold for it: not scored, not in n) and answer is one answer, or null for a failed
//                  request. A failed item counts as wrong. Returns
//                  {type, n, answered, failures, acc: {k, n, rate, low, high}, golds, fpRate, fnRate, brier, ece}
//                  plus f1 and perClass (choice) or pm1 and mae (score). acc is exact accuracy with a Wilson interval
//                  over ITEMS, never over repeat records. fpRate = predicted true among answered gold-false items and
//                  fnRate = predicted false among answered gold-true items (noul only, else null; null with no such
//                  items). Brier, ECE and MAE use answered items only. A group pooled across question types has only
//                  acc, n and failures.
// scoreUseCase({fixture, cases, answersById})  groups the (case, question) pairs by question.group || question.name,
//                  with the questions of fixture.questionsFor(c) when present, else fixture.QUESTIONS. answersById is a
//                  Map or object of case id -> answers (collapsed over repeats), missing = failed. Returns
//                  {groups, primary, hard, real, subsets}: primary pools fixture.PRIMARY (a group name, an array of
//                  names, or 'pooled' for every group; absent = pooled); hard, real (cases with src 'real') and each
//                  fixture.SUBSETS predicate re-score that same pool over the cases they select. A SUBSETS predicate is
//                  called (case, ctx) with the optional `ctx` given to scoreUseCase (the repoRoot a baseline-fires slice
//                  needs). Every summary also carries `golds`, {[String(gold)]: count} over its scored items: a slice
//                  whose golds has one key holds a single class, and its accuracy is the rate of that class.
// RULE             the decision rule, fixed before any model ran. Its numbers are printed by the report. Never change
//                  them after seeing results; a different rule is a new version.
// decide({hasBaseline, cost, accept, latencyBudgetMs, rows})  see the block above it.

const { wilson } = require('../../eval81/lib/stats.cjs');
const metrics = require('./metrics.cjs');

const RULE = Object.freeze({
  version: 1,
  margin: 0.05, // a row must beat the baseline (and a model the hybrid) by at least this much accuracy
  errSlack: 0.02, // on the error the use case's COST names, a row may exceed the baseline's rate by at most this
  lowSlack: 0.1, // with no AOForge heuristic: the Wilson low bound must be at least ACCEPT minus this
  maxFailRate: 0.02, // a row with more failed requests than this is ineligible
  maxFlipRate: 0.05, // a row whose answer flips between repeats in more cases than this is ineligible
  defaultAccept: 0.85, // ACCEPT when a fixture does not set one
});

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────

const ROUND = 1e9;
/** r9(x) -> x rounded to 1e-9, so floating-point noise never moves a boundary (0.85 - 0.80 is 0.04999999999999993). */
const r9 = (x) => Math.round(x * ROUND) / ROUND;

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (xs) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);
const num = (x) => (isNum(x) ? x : 0);

function ciOf(k, n) {
  const w = wilson(k, n);
  return { k, n, rate: w.rate, low: w.low, high: w.high };
}

/** predOf(answer) -> the argmax answer: p > 0.5 for noul, the chosen option or level otherwise. */
function predOf(answer) {
  if (answer.type === 'noul') return answer.p > 0.5;
  return answer.pred;
}

/** confOf(answer) -> the probability of the predicted answer (noul: max(p, 1 - p)); 1 when it is not reported. */
function confOf(answer) {
  if (answer.type === 'noul') return Math.max(answer.p, 1 - answer.p);
  const p = answer.probs ? answer.probs[answer.pred] : undefined;
  return isNum(p) ? p : 1;
}

// ── repeats, flips, hybrids ─────────────────────────────────────────────────────────────────────────────────────

function collapseNoul(list) {
  const p = mean(list.map((a) => num(a.p)));
  return { type: 'noul', p, pred: p > 0.5 };
}

function collapseChoice(question, list) {
  const keys = Object.keys(question.criteria);
  const probs = {};
  for (const k of keys) probs[k] = mean(list.map((a) => num(a.probs && a.probs[k])));
  let pred = keys[0];
  let best = -Infinity;
  for (const k of keys) {
    if (probs[k] > best) {
      best = probs[k];
      pred = k;
    }
  }
  if (best <= 0) {
    // no probabilities reported at all: let the reported choices vote, a tie going to the first criteria key
    const votes = {};
    for (const a of list) if (keys.includes(a.pred)) votes[a.pred] = (votes[a.pred] || 0) + 1;
    let top = 0;
    for (const k of keys) {
      if ((votes[k] || 0) > top) {
        top = votes[k];
        pred = k;
      }
    }
  }
  return { type: 'choice', pred, probs, confidence: probs[pred] };
}

function collapseScore(question, list) {
  const levels = question.criteria.length;
  const probs = [];
  for (let i = 0; i < levels; i += 1) probs.push(mean(list.map((a) => num(a.probs && a.probs[i]))));
  let pred = 0;
  for (let i = 1; i < levels; i += 1) if (probs[i] > probs[pred]) pred = i;
  const scores = list.map((a) => a.score).filter(isNum);
  return { type: 'score', score: scores.length === 0 ? null : mean(scores), pred, probs, confidence: probs[pred], legend: {} };
}

function collapseRepeats(answersList, questions) {
  const answered = answersList.filter((a) => a);
  if (answered.length === 0) return null;
  const out = {};
  for (const q of questions) {
    const list = answered.map((a) => a[q.name]).filter(Boolean);
    if (list.length === 0) out[q.name] = null;
    else if (q.type === 'noul') out[q.name] = collapseNoul(list);
    else if (q.type === 'choice') out[q.name] = collapseChoice(q, list);
    else out[q.name] = collapseScore(q, list);
  }
  return out;
}

function entriesOf(byCase) {
  return byCase instanceof Map ? Array.from(byCase.entries()) : Object.entries(byCase);
}

function signature(answers) {
  return Object.keys(answers).map((name) => `${name}=${answers[name] ? String(predOf(answers[name])) : '-'}`).join('|');
}

function flips(byCase) {
  let flipped = 0;
  let of = 0;
  for (const [, repeats] of entriesOf(byCase)) {
    const sigs = repeats.filter((a) => a).map(signature);
    if (sigs.length < 2) continue;
    of += 1;
    if (new Set(sigs).size > 1) flipped += 1;
  }
  return { flipped, of };
}

function hybridAnswers(baselineAnswers, modelAnswers, questions) {
  const out = {};
  for (const q of questions) {
    const b = baselineAnswers ? baselineAnswers[q.name] : null;
    const m = modelAnswers ? modelAnswers[q.name] : null;
    if (b && !b.abstain) out[q.name] = { ...b, source: 'baseline' };
    else if (m) out[q.name] = { ...m, source: 'model' };
    else if (b) out[q.name] = { ...b, source: 'baseline' };
    else out[q.name] = null;
  }
  return out;
}

// ── scoring ─────────────────────────────────────────────────────────────────────────────────────────────────────

const isExact = (row) => Boolean(row.answer) && predOf(row.answer) === row.gold;

/** goldCounts(rows) -> {[String(gold)]: how many scored items hold it}; {} for no items. A one-key object is a one-class slice. */
function goldCounts(rows) {
  const out = {};
  for (const r of rows) out[String(r.gold)] = (out[String(r.gold)] || 0) + 1;
  return out;
}

// rows are {gold, answer|null, question}, already restricted to the scored items
function summarizeRows(rows) {
  const n = rows.length;
  const answeredRows = rows.filter((r) => r.answer);
  const out = {
    type: null,
    n,
    answered: answeredRows.length,
    failures: n - answeredRows.length,
    acc: ciOf(rows.filter(isExact).length, n),
    golds: goldCounts(rows),
    fpRate: null,
    fnRate: null,
    brier: null,
    ece: null,
  };
  const types = new Set(rows.map((r) => r.question.type));
  out.type = types.size === 0 ? null : types.size === 1 ? Array.from(types)[0] : 'mixed';
  if (types.size !== 1) return out;

  if (out.type === 'noul') {
    const neg = answeredRows.filter((r) => r.gold === false);
    const pos = answeredRows.filter((r) => r.gold === true);
    out.fpRate = neg.length === 0 ? null : neg.filter((r) => r.answer.p > 0.5).length / neg.length;
    out.fnRate = pos.length === 0 ? null : pos.filter((r) => !(r.answer.p > 0.5)).length / pos.length;
    out.brier = metrics.brierBinary(answeredRows.map((r) => ({ p: r.answer.p, y: r.gold })));
    out.ece = metrics.ece(answeredRows.map((r) => ({ conf: confOf(r.answer), correct: isExact(r) })), 10);
  } else if (out.type === 'choice') {
    const classes = Object.keys(rows[0].question.criteria);
    const pairs = rows.map((r) => ({ gold: r.gold, pred: r.answer ? r.answer.pred : null }));
    out.f1 = metrics.macroF1(pairs, classes);
    out.perClass = metrics.perClassRecall(pairs, classes);
    const briers = answeredRows.map((r) => metrics.brierMulti(r.answer.probs, r.gold, classes));
    out.brier = mean(briers);
    out.ece = metrics.ece(answeredRows.map((r) => ({ conf: confOf(r.answer), correct: isExact(r) })), 10);
  } else {
    const levels = rows[0].question.criteria.map((_, i) => i);
    out.pm1 = ciOf(rows.filter((r) => r.answer && Math.abs(r.answer.pred - r.gold) <= 1).length, n);
    out.mae = metrics.mae(answeredRows.filter((r) => isNum(r.answer.score)).map((r) => ({ pred: r.answer.score, gold: r.gold })));
    out.brier = mean(answeredRows.map((r) => metrics.brierMulti(r.answer.probs, r.gold, levels)));
    out.ece = metrics.ece(answeredRows.map((r) => ({ conf: confOf(r.answer), correct: isExact(r) })), 10);
  }
  return out;
}

function scoreGroup(items, question) {
  const rows = items
    .filter((it) => it.gold !== undefined && it.gold !== null)
    .map((it) => ({ gold: it.gold, answer: it.answer || null, question }));
  return summarizeRows(rows);
}

function questionsOfCase(fixture, c) {
  return typeof fixture.questionsFor === 'function' ? fixture.questionsFor(c) : fixture.QUESTIONS;
}

function resolvePrimary(primary, groupNames) {
  if (primary === undefined || primary === null || primary === 'pooled') return groupNames.slice();
  const names = Array.isArray(primary) ? primary : [primary];
  for (const name of names) {
    if (!groupNames.includes(name)) throw new Error(`PRIMARY names no question group: ${JSON.stringify(name)} (groups: ${groupNames.join(', ')})`);
  }
  return names;
}

function scoreUseCase({ fixture, cases, answersById, ctx }) {
  const lookup = (id) => {
    const found = answersById instanceof Map ? answersById.get(id) : answersById[id];
    return found || null;
  };
  const groupQuestion = new Map(); // group name -> its first question
  if (Array.isArray(fixture.QUESTIONS)) {
    for (const q of fixture.QUESTIONS) if (!groupQuestion.has(q.group || q.name)) groupQuestion.set(q.group || q.name, q);
  }
  const entries = [];
  for (const c of cases) {
    const answers = lookup(c.id);
    for (const q of questionsOfCase(fixture, c) || []) {
      const group = q.group || q.name;
      if (!groupQuestion.has(group)) groupQuestion.set(group, q);
      entries.push({ group, c, question: q, gold: c.gold ? c.gold[q.name] : undefined, answer: answers ? answers[q.name] || null : null });
    }
  }
  const toRows = (list) => list
    .filter((e) => e.gold !== undefined && e.gold !== null)
    .map((e) => ({ gold: e.gold, answer: e.answer, question: e.question }));

  const groupNames = Array.from(groupQuestion.keys());
  const groups = {};
  for (const name of groupNames) {
    groups[name] = summarizeRows(toRows(entries.filter((e) => e.group === name)));
  }
  const primaryNames = resolvePrimary(fixture.PRIMARY, groupNames);
  const pool = entries.filter((e) => primaryNames.includes(e.group));
  const over = (predicate) => summarizeRows(toRows(pool.filter((e) => predicate(e.c, ctx))));
  const subsets = {};
  for (const [name, predicate] of Object.entries(fixture.SUBSETS || {})) subsets[name] = over(predicate);
  return {
    groups,
    primary: summarizeRows(toRows(pool)),
    hard: over((c) => c.hard === true),
    real: over((c) => c.src === 'real'),
    subsets,
  };
}

// ── the decision rule ───────────────────────────────────────────────────────────────────────────────────────────
//
// decide({hasBaseline, cost, accept, latencyBudgetMs, rows}) applies RULE to one use case.
//   rows  {label, kind: 'baseline' | 'model' | 'hybrid', model, acc, errRate, failRate, flipRate, p95}
//         acc is the Wilson object {k, n, rate, low, high} over PRIMARY items; errRate is the PRIMARY false-positive
//         rate for cost 'fp', the false-negative rate for 'fn' and null for 'symmetric'; failRate is failed requests
//         over requests; flipRate is flipped over `of` (null with a single repeat: treated as no flips); a hybrid
//         row's p95 is its model's p95; a baseline row needs no p95.
//   hasBaseline  Boolean(fixture.baseline && fixture.baseline.aoforge). With false, a baseline row (a path-rules floor
//         that is not an AOForge heuristic) is a reference only and hybrid rows are ignored.
//   accept  ACCEPT, the accuracy needed to adopt when there is no AOForge heuristic (default RULE.defaultAccept).
//   latencyBudgetMs  the p95 a model must meet where the decision runs; a model row with no p95 is ineligible.
//
// A model or hybrid row is ELIGIBLE when failRate <= maxFailRate, flipRate <= maxFlipRate and p95 <= the budget.
// With an AOForge baseline, an eligible row is ACCEPTABLE when its accuracy beats the baseline's by at least `margin`
// and, for cost 'fp' or 'fn', its errRate is at most the baseline's plus `errSlack`.
//   - no acceptable row: 'keep-heuristic' (the winner is the baseline).
//   - otherwise the best acceptable row wins (accuracy, then hybrid before model, then lower p95), except that a pure
//     model needs to beat the best acceptable hybrid by at least `margin` too, or that hybrid wins.
//   - 'hybrid:<model>' when a hybrid wins, 'adopt:<model>' when a pure model does.
// With no AOForge baseline an eligible model row is acceptable when its accuracy is at least ACCEPT and its Wilson low
// bound at least ACCEPT - lowSlack: the best one is 'adopt:<model>', otherwise 'do-not-use' (the winner is then the
// best eligible model, or null).
// `runnerUp` is the best other row among the eligible rows and the baseline; `separable` is false when the winner's
// 95% interval overlaps the runner-up's or the baseline's.

const KIND_ORDER = { hybrid: 0, model: 1, baseline: 2 };

function better(a, b) {
  const da = r9(b.acc.rate) - r9(a.acc.rate);
  if (da !== 0) return da;
  if (KIND_ORDER[a.kind] !== KIND_ORDER[b.kind]) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  const pa = isNum(a.p95) ? a.p95 : Infinity;
  const pb = isNum(b.p95) ? b.p95 : Infinity;
  if (pa === pb) return 0;
  return pa < pb ? -1 : 1;
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const points = (x) => (x * 100).toFixed(1);

function assertRow(row) {
  const a = row && row.acc;
  if (!a || typeof a !== 'object' || !('rate' in a) || !isNum(a.low) || !isNum(a.high)) {
    throw new TypeError(`decide: row ${row && row.label} needs acc as a Wilson object {k, n, rate, low, high}`);
  }
}

function eligibility(row, latencyBudgetMs) {
  const why = [];
  if (row.acc.rate === null) why.push(`${row.label}: no scored items`);
  if (isNum(row.failRate) && r9(row.failRate) > r9(RULE.maxFailRate)) {
    why.push(`${row.label}: fail rate ${pct(row.failRate)} is over ${pct(RULE.maxFailRate)}`);
  }
  if (isNum(row.flipRate) && r9(row.flipRate) > r9(RULE.maxFlipRate)) {
    why.push(`${row.label}: flip rate ${pct(row.flipRate)} is over ${pct(RULE.maxFlipRate)}`);
  }
  if (isNum(latencyBudgetMs)) {
    if (!isNum(row.p95)) why.push(`${row.label}: no latency measured against the ${latencyBudgetMs} ms budget`);
    else if (row.p95 > latencyBudgetMs) why.push(`${row.label}: p95 ${Math.round(row.p95)} ms is over the ${latencyBudgetMs} ms budget`);
  }
  return why;
}

function overlaps(a, b) {
  return !(a.acc.low > b.acc.high || b.acc.low > a.acc.high);
}

function decide({ hasBaseline, cost, accept, latencyBudgetMs, rows }) {
  for (const r of rows) assertRow(r);
  const baseline = rows.find((r) => r.kind === 'baseline') || null;
  const reasons = [];
  const eligible = [];
  for (const r of rows) {
    if (r.kind === 'baseline') continue;
    if (!hasBaseline && r.kind === 'hybrid') continue;
    const why = eligibility(r, latencyBudgetMs);
    if (why.length === 0) eligible.push(r);
    else reasons.push(...why);
  }

  let winner = null;
  let verdict;
  if (hasBaseline) {
    if (!baseline) throw new Error('decide: hasBaseline is true but rows hold no baseline row');
    const acceptable = [];
    for (const r of eligible) {
      const gain = r9(r.acc.rate - baseline.acc.rate);
      if (gain < r9(RULE.margin)) {
        reasons.push(`${r.label}: ${pct(r.acc.rate)} does not beat the baseline's ${pct(baseline.acc.rate)} by ${points(RULE.margin)} points`);
        continue;
      }
      const checksErr = (cost === 'fp' || cost === 'fn') && isNum(r.errRate) && isNum(baseline.errRate);
      if (checksErr && r9(r.errRate) > r9(baseline.errRate + RULE.errSlack)) {
        reasons.push(`${r.label}: ${cost === 'fp' ? 'false-positive' : 'false-negative'} error rate ${pct(r.errRate)} is over the baseline's ${pct(baseline.errRate)} plus ${points(RULE.errSlack)} points`);
        continue;
      }
      acceptable.push(r);
    }
    if (acceptable.length === 0) {
      winner = baseline;
      verdict = 'keep-heuristic';
      reasons.push(`no eligible row beats the baseline by ${points(RULE.margin)} points: keep the heuristic`);
    } else {
      const sorted = acceptable.slice().sort(better);
      winner = sorted[0];
      if (winner.kind === 'model') {
        const bestHybrid = sorted.find((r) => r.kind === 'hybrid');
        if (bestHybrid && r9(winner.acc.rate - bestHybrid.acc.rate) < r9(RULE.margin)) {
          reasons.push(`${winner.label}: ${pct(winner.acc.rate)} does not beat ${bestHybrid.label}'s ${pct(bestHybrid.acc.rate)} by ${points(RULE.margin)} points`);
          winner = bestHybrid;
        } else if (bestHybrid) {
          reasons.push(`${winner.label} beats ${bestHybrid.label} by ${points(winner.acc.rate - bestHybrid.acc.rate)} points`);
        }
      }
      reasons.push(`${winner.label} beats the baseline by ${points(winner.acc.rate - baseline.acc.rate)} points (margin ${points(RULE.margin)})`);
      verdict = winner.kind === 'hybrid' ? `hybrid:${winner.model}` : `adopt:${winner.model}`;
    }
  } else {
    const accepted = isNum(accept) ? accept : RULE.defaultAccept;
    const models = eligible.filter((r) => r.kind === 'model');
    const acceptable = [];
    for (const r of models) {
      if (r9(r.acc.rate) < r9(accepted)) reasons.push(`${r.label}: ${pct(r.acc.rate)} is under ACCEPT ${pct(accepted)}`);
      else if (r9(r.acc.low) < r9(accepted - RULE.lowSlack)) {
        reasons.push(`${r.label}: Wilson low bound ${pct(r.acc.low)} is under ACCEPT ${pct(accepted)} minus ${points(RULE.lowSlack)} points`);
      } else acceptable.push(r);
    }
    if (acceptable.length > 0) {
      winner = acceptable.slice().sort(better)[0];
      verdict = `adopt:${winner.model}`;
      reasons.push(`${winner.label}: ${pct(winner.acc.rate)} (low bound ${pct(winner.acc.low)}) meets ACCEPT ${pct(accepted)}`);
    } else {
      winner = models.length === 0 ? null : models.slice().sort(better)[0];
      verdict = 'do-not-use';
      reasons.push(`no eligible model meets ACCEPT ${pct(accepted)} with a low bound of ${pct(accepted - RULE.lowSlack)}: do not use`);
    }
  }

  const others = [...(baseline ? [baseline] : []), ...eligible].filter((r) => r !== winner).sort(better);
  const runnerUp = others.length > 0 ? others[0] : null;
  let separable = true;
  if (winner && runnerUp && overlaps(winner, runnerUp)) separable = false;
  if (winner && baseline && baseline !== winner && baseline !== runnerUp && overlaps(winner, baseline)) separable = false;
  return { verdict, winner, runnerUp, separable, reasons };
}

module.exports = { collapseRepeats, flips, hybridAnswers, scoreGroup, scoreUseCase, decide, RULE };
