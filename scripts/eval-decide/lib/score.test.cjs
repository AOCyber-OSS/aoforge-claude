'use strict';

// Tests for lib/score.cjs (quick 48, TRD 48-01 task 1). Hand-built answers only: no fixture, no network.
// One `describe` per entry of the test list; the names say the behaviour.

const test = require('node:test');
const assert = require('node:assert/strict');
const { wilson } = require('../../eval81/lib/stats.cjs');
const metrics = require('./metrics.cjs');
const score = require('./score.cjs');

const { describe, it } = test;

const near = (actual, expected, eps = 1e-9) => {
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= eps, `expected ${expected}, got ${actual}`);
};

// answer builders in the systemone.parseResponse shape
const yn = (p) => ({ type: 'noul', p });
const ch = (probs, pred) => ({ type: 'choice', pred: pred || Object.keys(probs).reduce((a, b) => (probs[b] > probs[a] ? b : a)), probs, confidence: null });
const sc = (probs, score_) => ({ type: 'score', score: score_, pred: probs.indexOf(Math.max(...probs)), probs, confidence: null, legend: {} });

const NOUL_Q = [{ name: 'q', type: 'noul' }];
const CHOICE_Q = [{ name: 'q', type: 'choice', criteria: { a: 'A', b: 'B', c: 'C' } }];
const SCORE_Q = [{ name: 'q', type: 'score', criteria: ['l0', 'l1', 'l2', 'l3'] }];

describe('1. collapseRepeats, noul', () => {
  it('averages p over the answered repeats and predicts p > 0.5', () => {
    const out = score.collapseRepeats([{ q: yn(0.2) }, { q: yn(0.9) }, { q: yn(0.7) }], NOUL_Q);
    assert.equal(out.q.type, 'noul');
    near(out.q.p, 0.6);
    assert.equal(out.q.pred, true);
  });
  it('ignores a failed repeat (null)', () => {
    const out = score.collapseRepeats([{ q: yn(0.2) }, null, { q: yn(0.4) }], NOUL_Q);
    near(out.q.p, 0.3);
    assert.equal(out.q.pred, false);
  });
  it('returns null when every repeat failed', () => {
    assert.equal(score.collapseRepeats([null, null, null], NOUL_Q), null);
    assert.equal(score.collapseRepeats([], NOUL_Q), null);
  });
  it('predicts false at exactly 0.5 (strictly greater than 0.5 is true)', () => {
    assert.equal(score.collapseRepeats([{ q: yn(0.5) }], NOUL_Q).q.pred, false);
  });
});

describe('2. collapseRepeats, choice', () => {
  it('averages probabilities per option and takes the argmax of the mean', () => {
    const out = score.collapseRepeats([{ q: ch({ a: 0.5, b: 0.3, c: 0.2 }) }, { q: ch({ a: 0.1, b: 0.5, c: 0.4 }) }], CHOICE_Q);
    near(out.q.probs.a, 0.3);
    near(out.q.probs.b, 0.4);
    near(out.q.probs.c, 0.3);
    assert.equal(out.q.pred, 'b');
    assert.equal(out.q.type, 'choice');
  });
  it('gives a tie to the first criteria key, whatever order the probabilities were written in', () => {
    const out = score.collapseRepeats([{ q: ch({ b: 0.4, a: 0.4, c: 0.2 }, 'b') }], CHOICE_Q);
    assert.equal(out.q.pred, 'a');
  });
  it('treats an option missing from probs as 0 and skips a failed repeat', () => {
    const out = score.collapseRepeats([null, { q: ch({ c: 1 }) }], CHOICE_Q);
    assert.equal(out.q.pred, 'c');
    near(out.q.probs.a, 0);
  });
});

describe('3. collapseRepeats, score', () => {
  it('averages per-level probabilities, takes the argmax level and the mean of the reported scores', () => {
    const out = score.collapseRepeats([
      { q: sc([0.1, 0.2, 0.6, 0.1], 1.8) },
      { q: sc([0.0, 0.3, 0.3, 0.4], 2.1) },
    ], SCORE_Q);
    assert.equal(out.q.type, 'score');
    assert.deepEqual(out.q.probs.map((x) => Math.round(x * 1e6) / 1e6), [0.05, 0.25, 0.45, 0.25]);
    assert.equal(out.q.pred, 2);
    near(out.q.score, 1.95);
  });
});

describe('4. flips', () => {
  const two = (a, b) => [{ q: a }, { q: b }];
  it('counts a case whose argmax answer differs between answered repeats', () => {
    const byCase = new Map([
      ['same', two(ch({ a: 1 }), ch({ a: 0.9, b: 0.1 }))],
      ['moved', two(ch({ a: 1 }), ch({ b: 1 }))],
    ]);
    assert.deepEqual(score.flips(byCase), { flipped: 1, of: 2 });
  });
  it('does not count a case with fewer than 2 answered repeats in `of`', () => {
    const byCase = new Map([
      ['one-failed', [{ q: ch({ a: 1 }) }, null]],
      ['single', [{ q: ch({ a: 1 }) }]],
      ['none', [null, null]],
      ['two', two(ch({ a: 1 }), ch({ b: 1 }))],
    ]);
    assert.deepEqual(score.flips(byCase), { flipped: 1, of: 1 });
  });
  it('compares a noul answer by p > 0.5, not by p', () => {
    const byCase = new Map([
      ['steady', two(yn(0.6), yn(0.9))],
      ['crossed', two(yn(0.4), yn(0.6))],
    ]);
    assert.deepEqual(score.flips(byCase), { flipped: 1, of: 2 });
  });
  it('flips when any one of several questions differs', () => {
    const byCase = new Map([
      ['multi', [{ x: yn(0.9), y: ch({ a: 1 }) }, { x: yn(0.9), y: ch({ b: 1 }) }]],
    ]);
    assert.deepEqual(score.flips(byCase), { flipped: 1, of: 1 });
  });
});

describe('5. hybridAnswers', () => {
  const qs = [
    { name: 'fired', type: 'noul' },
    { name: 'quiet', type: 'noul' },
    { name: 'none', type: 'noul' },
  ];
  const model = { fired: yn(0.1), quiet: yn(0.8), none: yn(0.7) };
  it('keeps a fired baseline answer, replaces an abstaining one and fills a null baseline from the model', () => {
    const base = { fired: yn(1), quiet: { ...yn(0), abstain: true }, none: null };
    const out = score.hybridAnswers(base, model, qs);
    assert.equal(out.fired.p, 1);
    assert.equal(out.fired.source, 'baseline');
    assert.equal(out.quiet.p, 0.8);
    assert.equal(out.quiet.source, 'model');
    assert.equal(out.none.p, 0.7);
    assert.equal(out.none.source, 'model');
  });
  it('does not carry the abstain flag onto the model answer', () => {
    const base = { fired: yn(1), quiet: { ...yn(0), abstain: true }, none: null };
    assert.equal(score.hybridAnswers(base, model, qs).quiet.abstain, undefined);
  });
  it('keeps an abstaining baseline default and leaves a null baseline null when the model failed', () => {
    const base = { fired: yn(1), quiet: { ...yn(0), abstain: true }, none: null };
    const out = score.hybridAnswers(base, null, qs);
    assert.equal(out.fired.source, 'baseline');
    assert.equal(out.quiet.p, 0);
    assert.equal(out.quiet.source, 'baseline');
    assert.equal(out.none, null);
  });
  it('does not mutate its inputs', () => {
    const base = { fired: yn(1), quiet: { ...yn(0), abstain: true }, none: null };
    const snapshot = JSON.stringify([base, model]);
    score.hybridAnswers(base, model, qs);
    assert.equal(JSON.stringify([base, model]), snapshot);
  });
});

describe('6. scoreGroup, noul', () => {
  const q = { name: 'q', type: 'noul' };
  const items = [
    { gold: true, answer: yn(0.9) }, // true positive
    { gold: true, answer: yn(0.3) }, // false negative
    { gold: false, answer: yn(0.8) }, // false positive
    { gold: false, answer: yn(0.1) }, // true negative
    { gold: false, answer: null }, // failed: wrong
    { gold: undefined, answer: yn(0.9) }, // no gold for this question: not scored
  ];
  const g = score.scoreGroup(items, q);
  it('does not count an item whose gold lacks the question', () => {
    assert.equal(g.n, 5);
  });
  it('counts a failed item as wrong and reports it in failures', () => {
    assert.equal(g.acc.k, 2);
    assert.equal(g.acc.n, 5);
    assert.equal(g.failures, 1);
    assert.deepEqual({ k: g.acc.k, n: g.acc.n }, { k: 2, n: 5 });
    near(g.acc.low, wilson(2, 5).low);
    near(g.acc.high, wilson(2, 5).high);
  });
  it('reports fpRate over answered gold-false items and fnRate over answered gold-true items', () => {
    near(g.fpRate, 0.5);
    near(g.fnRate, 0.5);
  });
  it('computes Brier and ECE over the answered items only', () => {
    near(g.brier, (0.01 + 0.49 + 0.64 + 0.01) / 4);
    near(g.ece, 0.425);
  });
  it('gives null rates when the denominator is empty', () => {
    const only = score.scoreGroup([{ gold: true, answer: yn(0.9) }], q);
    assert.equal(only.fpRate, null);
    near(only.fnRate, 0);
  });
});

describe('7. scoreGroup, choice', () => {
  const q = CHOICE_Q[0];
  const a = (pred) => (pred === null ? null : ch({ a: 0, b: 0, c: 0, [pred]: 1 }, pred));
  const items = [['a', 'a'], ['a', 'b'], ['b', 'b'], ['b', 'b'], ['c', 'c'], ['c', 'a'], ['c', null]]
    .map(([gold, pred]) => ({ gold, answer: a(pred) }));
  const g = score.scoreGroup(items, q);
  it('reports accuracy over all items, a failed one wrong', () => {
    assert.equal(g.acc.k, 4);
    assert.equal(g.acc.n, 7);
    assert.equal(g.failures, 1);
  });
  it('reports macro-F1 and per-class recall over the criteria keys, via metrics.cjs', () => {
    const pairs = items.map((it) => ({ gold: it.gold, pred: it.answer ? it.answer.pred : null }));
    near(g.f1, metrics.macroF1(pairs, ['a', 'b', 'c']));
    near(g.f1, 0.6);
    assert.deepEqual(g.perClass, metrics.perClassRecall(pairs, ['a', 'b', 'c']));
    near(g.perClass.c.rate, 1 / 3);
  });
  it('has no fp or fn rate for a choice question', () => {
    assert.equal(g.fpRate, null);
    assert.equal(g.fnRate, null);
  });
  it('reports a multiclass Brier over the answered items', () => {
    const answered = items.filter((it) => it.answer);
    const want = answered.reduce((s, it) => s + metrics.brierMulti(it.answer.probs, it.gold, ['a', 'b', 'c']), 0) / answered.length;
    near(g.brier, want);
  });
});

describe('8. scoreGroup, score', () => {
  const q = SCORE_Q[0];
  const item = (gold, pred, s) => ({ gold, answer: sc([0, 1, 2, 3].map((i) => (i === pred ? 1 : 0)), s) });
  const g = score.scoreGroup([item(0, 0, 0.2), item(1, 2, 1.8), item(2, 2, 2.1), item(3, 1, 1.2)], q);
  it('reports exact accuracy and accuracy within one level', () => {
    assert.equal(g.acc.k, 2);
    assert.equal(g.acc.n, 4);
    assert.equal(g.pm1.k, 3);
    assert.equal(g.pm1.n, 4);
  });
  it('reports the MAE of the expected score against the gold level', () => {
    near(g.mae, (0.2 + 0.8 + 0.1 + 1.8) / 4);
  });
  it('counts a failed item as wrong for exact and within-one accuracy and leaves it out of MAE', () => {
    const withFail = score.scoreGroup([item(0, 0, 0.2), { gold: 1, answer: null }], q);
    assert.equal(withFail.acc.k, 1);
    assert.equal(withFail.acc.n, 2);
    assert.equal(withFail.pm1.k, 1);
    near(withFail.mae, 0.2);
    assert.equal(withFail.failures, 1);
  });
});

describe('9. scoreUseCase', () => {
  // three yes/no questions; x and y are the PRIMARY groups, z is not
  const fixture = {
    QUESTIONS: [{ name: 'x', type: 'noul' }, { name: 'y', type: 'noul' }, { name: 'z', type: 'noul' }],
    PRIMARY: ['x', 'y'],
    SUBSETS: { odd: (c) => c.id === 'c1' || c.id === 'c3' },
  };
  const cases = [
    { id: 'c1', hard: true, src: 'real', gold: { x: true, y: true, z: true } },
    { id: 'c2', hard: false, gold: { x: false, y: false, z: false } },
    { id: 'c3', hard: true, gold: { x: true, y: false, z: false } },
    { id: 'c4', hard: false, gold: { x: false, y: true, z: true } },
  ];
  // c3.y is wrong, c4.x is wrong, everything else right
  const answersById = new Map([
    ['c1', { x: yn(1), y: yn(1), z: yn(0) }],
    ['c2', { x: yn(0), y: yn(0), z: yn(0) }],
    ['c3', { x: yn(1), y: yn(1), z: yn(0) }],
    ['c4', { x: yn(1), y: yn(1), z: yn(1) }],
  ]);
  const res = score.scoreUseCase({ fixture, cases, answersById });

  it('scores each group by question.group || question.name', () => {
    assert.deepEqual(Object.keys(res.groups).sort(), ['x', 'y', 'z']);
    assert.equal(res.groups.x.acc.k, 3);
    assert.equal(res.groups.y.acc.k, 3);
    assert.equal(res.groups.z.acc.k, 3);
  });
  it('pools only the groups named by an array PRIMARY', () => {
    assert.equal(res.primary.acc.n, 8);
    assert.equal(res.primary.acc.k, 6);
  });
  it("pools every group for PRIMARY 'pooled'", () => {
    const pooled = score.scoreUseCase({ fixture: { ...fixture, PRIMARY: 'pooled' }, cases, answersById });
    assert.equal(pooled.primary.acc.n, 12);
    assert.equal(pooled.primary.acc.k, 9);
  });
  it('uses one group for a string PRIMARY', () => {
    const one = score.scoreUseCase({ fixture: { ...fixture, PRIMARY: 'z' }, cases, answersById });
    assert.equal(one.primary.acc.n, 4);
    assert.equal(one.primary.acc.k, 3);
  });
  it('puts Wilson intervals over items, not over repeat records', () => {
    near(res.primary.acc.low, wilson(6, 8).low);
    near(res.primary.acc.high, wilson(6, 8).high);
  });
  it('reports hard as the pooled PRIMARY over hard cases only', () => {
    assert.equal(res.hard.acc.n, 4); // c1 and c3, two PRIMARY questions each
    assert.equal(res.hard.acc.k, 3);
  });
  it('reports real and the fixture SUBSETS over their cases', () => {
    assert.equal(res.real.acc.n, 2);
    assert.equal(res.real.acc.k, 2);
    assert.equal(res.subsets.odd.acc.n, 4);
    assert.equal(res.subsets.odd.acc.k, 3);
  });
  it('accepts a plain object for answersById and counts a missing case as failed', () => {
    const plain = { c1: answersById.get('c1'), c2: answersById.get('c2'), c3: answersById.get('c3') };
    const out = score.scoreUseCase({ fixture, cases, answersById: plain });
    assert.equal(out.primary.n, 8);
    assert.equal(out.primary.failures, 2);
    assert.equal(out.primary.acc.k, 5);
  });
  it('reads per-case questions from questionsFor and groups them by their shared group', () => {
    const perCase = {
      PRIMARY: 'crit',
      questionsFor: (c) => c.names.map((n) => ({ name: n, type: 'noul', group: 'crit' })),
    };
    const pc = [
      { id: 'p1', gold: { a1: true, a2: false } },
      { id: 'p2', gold: { b1: true } },
    ];
    const ans = new Map([
      ['p1', { a1: yn(1), a2: yn(1) }],
      ['p2', { b1: yn(1) }],
    ]);
    pc[0].names = ['a1', 'a2'];
    pc[1].names = ['b1'];
    const out = score.scoreUseCase({ fixture: perCase, cases: pc, answersById: ans });
    assert.deepEqual(Object.keys(out.groups), ['crit']);
    assert.equal(out.primary.acc.n, 3);
    assert.equal(out.primary.acc.k, 2);
  });
  it('rejects a PRIMARY that names no group', () => {
    assert.throws(() => score.scoreUseCase({ fixture: { ...fixture, PRIMARY: 'nope' }, cases, answersById }), /nope/);
  });
  it('counts the gold values of every slice, so a slice that holds one class can be seen (quick 48-11)', () => {
    // PRIMARY x and y over c1..c4: gold x = T F T F, y = T F F T
    assert.deepEqual(res.primary.golds, { true: 4, false: 4 });
    assert.deepEqual(res.hard.golds, { true: 3, false: 1 }); // c1 and c3
    assert.deepEqual(res.real.golds, { true: 2 }); // c1 only: x and y both true
    assert.deepEqual(res.subsets.odd.golds, { true: 3, false: 1 });
    assert.deepEqual(res.groups.x.golds, { true: 2, false: 2 });
  });
  it('counts gold values even when every request failed, and as {} for an empty slice', () => {
    const none = score.scoreUseCase({ fixture, cases, answersById: new Map() });
    assert.deepEqual(none.real.golds, { true: 2 });
    const empty = score.scoreUseCase({ fixture: { ...fixture, SUBSETS: { never: () => false } }, cases, answersById });
    assert.equal(empty.subsets.never.n, 0);
    assert.deepEqual(empty.subsets.never.golds, {});
  });
  it('passes ctx as the second argument of a SUBSETS predicate (quick 48-11)', () => {
    const seen = [];
    const withCtx = { ...fixture, SUBSETS: { viaCtx: (c, ctx) => { seen.push(ctx); return ctx.keep.includes(c.id); } } };
    const ctx = { keep: ['c2', 'c4'] };
    const out = score.scoreUseCase({ fixture: withCtx, cases, answersById, ctx });
    assert.equal(out.subsets.viaCtx.acc.n, 4); // c2 and c4, two PRIMARY questions each
    assert.ok(seen.length > 0 && seen.every((x) => x === ctx));
    assert.doesNotThrow(() => score.scoreUseCase({ fixture: { ...fixture, SUBSETS: { alone: (c) => c.id === 'c1' } }, cases, answersById }), 'ctx stays optional');
  });
});

describe('RULE', () => {
  it('is frozen and carries the pre-registered numbers', () => {
    assert.ok(Object.isFrozen(score.RULE));
    assert.deepEqual({ ...score.RULE }, {
      version: 1, margin: 0.05, errSlack: 0.02, lowSlack: 0.1, maxFailRate: 0.02, maxFlipRate: 0.05, defaultAccept: 0.85,
    });
  });
});

// rows for decide(): acc is a Wilson object over n = 100 items
const row = (label, kind, model, k, extra = {}) => ({
  label, kind, model, acc: wilson(k, 100), errRate: null, failRate: 0, flipRate: 0, p95: 100, ...extra,
});
const baseRow = (k, extra) => row('baseline:x', 'baseline', null, k, { p95: null, ...extra });
const verdictOf = (args) => score.decide({ hasBaseline: true, cost: 'symmetric', accept: 0.85, latencyBudgetMs: 1000, ...args });

describe('10. decide, with an AOForge baseline', () => {
  it('keeps the heuristic when no eligible row beats it by the margin', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 84), row('hybrid:clef', 'hybrid', 'clef', 84)] });
    assert.equal(out.verdict, 'keep-heuristic');
    assert.equal(out.winner.label, 'baseline:x');
    assert.ok(out.reasons.length > 0);
  });
  it('counts a row exactly at the margin as beating the baseline (floating-point noise does not move the boundary)', () => {
    const out = verdictOf({ rows: [baseRow(80), row('hybrid:clef', 'hybrid', 'clef', 85)] });
    assert.equal(out.verdict, 'hybrid:clef');
  });
  it('picks hybrid:<m> when the hybrid beats the baseline and the model does not beat the hybrid by the margin', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 91), row('hybrid:clef', 'hybrid', 'clef', 88)] });
    assert.equal(out.verdict, 'hybrid:clef');
    assert.equal(out.winner.label, 'hybrid:clef');
  });
  it('adopts <m> only when the pure model also beats the hybrid by the margin', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 96), row('hybrid:clef', 'hybrid', 'clef', 88)] });
    assert.equal(out.verdict, 'adopt:clef');
    assert.equal(out.winner.label, 'clef');
  });
  it('adopts a model that beats the baseline when no hybrid row exists', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 90)] });
    assert.equal(out.verdict, 'adopt:clef');
  });
  it('requires, for COST fn, the hybrid error rate to stay within errSlack of the baseline', () => {
    const base = baseRow(80, { errRate: 0.1 });
    const within = verdictOf({ cost: 'fn', rows: [base, row('hybrid:clef', 'hybrid', 'clef', 90, { errRate: 0.12 })] });
    assert.equal(within.verdict, 'hybrid:clef');
    const over = verdictOf({ cost: 'fn', rows: [base, row('hybrid:clef', 'hybrid', 'clef', 90, { errRate: 0.13 })] });
    assert.equal(over.verdict, 'keep-heuristic');
    assert.ok(over.reasons.some((r) => /err/i.test(r)));
  });
  it('applies the same error test for COST fp, and no error test for COST symmetric', () => {
    const base = baseRow(80, { errRate: 0.1 });
    const bad = row('hybrid:clef', 'hybrid', 'clef', 90, { errRate: 0.3 });
    assert.equal(verdictOf({ cost: 'fp', rows: [base, bad] }).verdict, 'keep-heuristic');
    assert.equal(verdictOf({ cost: 'symmetric', rows: [base, bad] }).verdict, 'hybrid:clef');
  });
  it('holds the pure model to the same error test as the hybrid', () => {
    const base = baseRow(80, { errRate: 0.1 });
    const out = verdictOf({
      cost: 'fn',
      rows: [base, row('clef', 'model', 'clef', 97, { errRate: 0.3 }), row('hybrid:clef', 'hybrid', 'clef', 88, { errRate: 0.1 })],
    });
    assert.equal(out.verdict, 'hybrid:clef');
  });
  it('rules out a row over the latency budget', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 97, { p95: 1500 })] });
    assert.equal(out.verdict, 'keep-heuristic');
    assert.ok(out.reasons.some((r) => /budget/i.test(r)));
  });
  it('rules out a row over maxFailRate and over maxFlipRate, but not one at the limit', () => {
    const failing = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 97, { failRate: 0.03 })] });
    assert.equal(failing.verdict, 'keep-heuristic');
    const flipping = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 97, { flipRate: 0.06 })] });
    assert.equal(flipping.verdict, 'keep-heuristic');
    const atLimit = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 97, { failRate: 0.02, flipRate: 0.05 })] });
    assert.equal(atLimit.verdict, 'adopt:clef');
  });
  it('treats an unmeasured flip rate (a single repeat) as no flips', () => {
    const out = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 97, { flipRate: null })] });
    assert.equal(out.verdict, 'adopt:clef');
  });
  it('breaks a tie to hybrid before model, then to the lower p95', () => {
    const hybridFirst = verdictOf({ rows: [baseRow(80), row('clef', 'model', 'clef', 90, { p95: 50 }), row('hybrid:tev1', 'hybrid', 'tev1', 90, { p95: 400 })] });
    assert.equal(hybridFirst.verdict, 'hybrid:tev1');
    const lowerP95 = verdictOf({ rows: [baseRow(80), row('hybrid:a', 'hybrid', 'a', 90, { p95: 400 }), row('hybrid:b', 'hybrid', 'b', 90, { p95: 200 })] });
    assert.equal(lowerP95.verdict, 'hybrid:b');
    const modelsTie = verdictOf({ rows: [baseRow(80), row('a', 'model', 'a', 95, { p95: 400 }), row('b', 'model', 'b', 95, { p95: 200 })] });
    assert.equal(modelsTie.verdict, 'adopt:b');
  });
  it('treats a hybrid row as having its model\'s p95 (the caller passes it) and checks it against the budget', () => {
    const out = verdictOf({ rows: [baseRow(80), row('hybrid:clef', 'hybrid', 'clef', 95, { p95: 2000 })] });
    assert.equal(out.verdict, 'keep-heuristic');
  });
});

describe('11. decide, with no AOForge baseline', () => {
  const noBase = (rows, extra) => score.decide({ hasBaseline: false, cost: 'symmetric', accept: 0.85, latencyBudgetMs: 15000, rows, ...extra });
  it('adopts <m> when accuracy is at least ACCEPT and the Wilson low bound is at least ACCEPT minus lowSlack', () => {
    const out = noBase([row('clef', 'model', 'clef', 90)]);
    assert.equal(out.verdict, 'adopt:clef');
    assert.ok(wilson(90, 100).low >= 0.75);
  });
  it('does not use a model below ACCEPT', () => {
    const out = noBase([row('clef', 'model', 'clef', 84)]);
    assert.equal(out.verdict, 'do-not-use');
  });
  it('does not use a model whose Wilson low bound is under ACCEPT minus lowSlack', () => {
    const small = { ...row('clef', 'model', 'clef', 17), acc: wilson(17, 20) }; // 85% but low bound about 0.64
    assert.equal(noBase([small]).verdict, 'do-not-use');
  });
  it('treats a non-AOForge reference baseline as a reference only, never as a candidate', () => {
    const out = noBase([baseRow(99), row('clef', 'model', 'clef', 90)]);
    assert.equal(out.verdict, 'adopt:clef');
    const none = noBase([baseRow(99), row('clef', 'model', 'clef', 70)]);
    assert.equal(none.verdict, 'do-not-use');
  });
  it('rules out a model that is over budget, too flaky or failing', () => {
    assert.equal(noBase([row('clef', 'model', 'clef', 95, { p95: 20000 })]).verdict, 'do-not-use');
    assert.equal(noBase([row('clef', 'model', 'clef', 95, { flipRate: 0.2 })]).verdict, 'do-not-use');
    assert.equal(noBase([row('clef', 'model', 'clef', 95, { failRate: 0.1 })]).verdict, 'do-not-use');
  });
  it('picks the most accurate acceptable model, ties to the lower p95', () => {
    const out = noBase([row('a', 'model', 'a', 92, { p95: 900 }), row('b', 'model', 'b', 95, { p95: 5000 }), row('c', 'model', 'c', 95, { p95: 3000 })]);
    assert.equal(out.verdict, 'adopt:c');
  });
  it('uses RULE.defaultAccept when accept is not given', () => {
    const out = score.decide({ hasBaseline: false, cost: 'symmetric', latencyBudgetMs: 1000, rows: [row('clef', 'model', 'clef', 86)] });
    assert.equal(out.verdict, 'adopt:clef');
    const low = score.decide({ hasBaseline: false, cost: 'symmetric', latencyBudgetMs: 1000, rows: [row('clef', 'model', 'clef', 84)] });
    assert.equal(low.verdict, 'do-not-use');
  });
});

describe('12. decide reports separable', () => {
  it('is false when the winner\'s 95% interval overlaps the runner-up\'s', () => {
    const out = verdictOf({ rows: [baseRow(60), row('a', 'model', 'a', 90), row('b', 'model', 'b', 86)] });
    assert.equal(out.verdict, 'adopt:a');
    assert.equal(out.runnerUp.label, 'b');
    assert.equal(out.separable, false);
  });
  it('is true when the intervals are disjoint', () => {
    const out = verdictOf({ rows: [baseRow(50), row('a', 'model', 'a', 99), row('b', 'model', 'b', 70)] });
    assert.equal(out.verdict, 'adopt:a');
    assert.equal(out.separable, true);
  });
  it('compares the winner with the baseline too, and a kept baseline with its best challenger', () => {
    const close = verdictOf({ rows: [baseRow(80), row('a', 'model', 'a', 86)] });
    assert.equal(close.verdict, 'adopt:a');
    assert.equal(close.separable, false);
    const kept = verdictOf({ rows: [baseRow(80), row('a', 'model', 'a', 82)] });
    assert.equal(kept.verdict, 'keep-heuristic');
    assert.equal(kept.runnerUp.label, 'a');
    assert.equal(kept.separable, false);
  });
  it('ignores a row that is ineligible when picking the runner-up', () => {
    const out = verdictOf({ rows: [baseRow(50), row('a', 'model', 'a', 99), row('slow', 'model', 'slow', 98, { p95: 9000 })] });
    assert.equal(out.runnerUp.label, 'baseline:x');
    assert.equal(out.separable, true);
  });
});
