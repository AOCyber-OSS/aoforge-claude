'use strict';
// Tests for decision-systemone.cjs (quick 49, TRD 49-01 task 3): request building, response parsing and tag matching.
// The first 15 tests are the eval's own tests (scripts/eval-decide/lib/systemone.test.cjs, quick 48) with the require
// path renamed: the production copy must behave byte for byte like the eval's. Then the additions for the production
// module. No network.

const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('./decision-systemone.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

// Hand-built question builders (no generated data).
const q = {
  noul: (name, criteria) => ({ name, type: 'noul', instructions: `Is ${name} true?`, ...(criteria ? { criteria } : {}) }),
  choice: (name, opts) => ({ name, type: 'choice', instructions: `Which ${name}?`, criteria: opts }),
  score: (name, levels) => ({ name, type: 'score', instructions: `How ${name}?`, criteria: levels }),
};
const ans = {
  noul: (p) => ({ type: 'noul', noul: p }),
  choice: (pred, probs, confidence) => ({ type: 'choice', choice: pred, probabilities: probs, confidence }),
  score: (score, probs, confidence, legend) => ({ type: 'score', score, probabilities: probs, confidence, legend: legend || {} }),
};
const OPTS3 = { billing: 'Payments and refunds', bug: 'Software errors', other: 'Anything else' };
const LEVELS3 = ['Routine: no pressure', 'Soon: within days', 'Immediate: right now'];

// P1
test('buildRequest keeps question order and shapes each type', () => {
  const body = s.buildRequest('nimble', 'some state', [
    q.score('urgency', LEVELS3),
    q.noul('plain'),
    q.noul('refund', { false: 'No refund', true: 'A refund is asked for' }),
    q.choice('label', OPTS3),
  ]);
  assert.equal(body.model, 'nimble');
  assert.equal(body.state, 'some state');
  assert.equal(body.keep_alive, '5m');
  assert.deepEqual(Object.keys(body.questions), ['urgency', 'plain', 'refund', 'label']);
  assert.equal(Array.isArray(body.questions), false);
  assert.deepEqual(body.questions.urgency.criteria, LEVELS3);
  assert.equal('criteria' in body.questions.plain, false);
  assert.deepEqual(body.questions.refund.criteria, { false: 'No refund', true: 'A refund is asked for' });
  assert.deepEqual(body.questions.label.criteria, OPTS3);
  assert.equal(body.questions.label.type, 'choice');
  assert.equal(body.questions.label.instructions, 'Which label?');
});

test('buildRequest honours keepAlive', () => {
  const body = s.buildRequest('nimble', 'x', [q.noul('a')], { keepAlive: '30m' });
  assert.equal(body.keep_alive, '30m');
});

// P2
test('buildRequest rejects choices outside 2-26 options and empty descriptions', () => {
  const opts = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`o${i}`, `option ${i}`]));
  assert.throws(() => s.buildRequest('m', 'x', [q.choice('c', opts(1))]), RangeError);
  assert.throws(() => s.buildRequest('m', 'x', [q.choice('c', opts(27))]), RangeError);
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.choice('c', opts(2))]));
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.choice('c', opts(26))]));
  assert.throws(() => s.buildRequest('m', 'x', [q.choice('c', { a: 'fine', b: '' })]), RangeError);
});

test('buildRequest rejects scores outside 2-10 levels', () => {
  const levels = (n) => Array.from({ length: n }, (_, i) => `level ${i}`);
  assert.throws(() => s.buildRequest('m', 'x', [q.score('s', levels(1))]), RangeError);
  assert.throws(() => s.buildRequest('m', 'x', [q.score('s', levels(11))]), RangeError);
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.score('s', levels(2))]));
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.score('s', levels(10))]));
});

test('buildRequest rejects a bad question name and a bad question count', () => {
  assert.throws(() => s.buildRequest('m', 'x', [q.noul('has space')]), RangeError);
  assert.throws(() => s.buildRequest('m', 'x', [q.noul('a'.repeat(101))]), RangeError);
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.noul('a'.repeat(100))]));
  assert.doesNotThrow(() => s.buildRequest('m', 'x', [q.noul('ok_name.v-1')]));
  assert.throws(() => s.buildRequest('m', 'x', []), RangeError);
  const many = (n) => Array.from({ length: n }, (_, i) => q.noul(`q${i}`));
  assert.throws(() => s.buildRequest('m', 'x', many(65)), RangeError);
  assert.doesNotThrow(() => s.buildRequest('m', 'x', many(64)));
});

// P3
test('parseResponse reads a noul probability and rejects one outside [0, 1] or NaN', () => {
  const qs = [q.noul('refund')];
  const ok = s.parseResponse({ answers: { refund: ans.noul(0.998) } }, qs);
  assert.deepEqual(ok.answers.refund, { type: 'noul', p: 0.998 });
  assert.throws(() => s.parseResponse({ answers: { refund: ans.noul(1.2) } }, qs), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { refund: ans.noul(-0.1) } }, qs), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { refund: ans.noul(NaN) } }, qs), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { refund: { type: 'noul' } } }, qs), s.ParseError);
});

// P4
test('parseResponse reads a choice and rejects a prediction outside the criteria', () => {
  const qs = [q.choice('label', OPTS3)];
  const probs = { billing: 0.2, bug: 0.7, other: 0.1 };
  const ok = s.parseResponse({ answers: { label: ans.choice('bug', probs, 0.5) } }, qs);
  assert.deepEqual(ok.answers.label, { type: 'choice', pred: 'bug', probs, confidence: 0.5 });
  assert.throws(() => s.parseResponse({ answers: { label: ans.choice('refund', probs, 0.5) } }, qs), s.ParseError);
});

test('parseResponse fills a choice option missing from probabilities with 0', () => {
  const qs = [q.choice('label', OPTS3)];
  const r = s.parseResponse({ answers: { label: ans.choice('bug', { bug: 0.9 }, 0.4) } }, qs);
  assert.deepEqual(r.answers.label.probs, { billing: 0, bug: 0.9, other: 0 });
});

// P5
test('parseResponse reads score probabilities given as an object or an array to the same result', () => {
  const qs = [q.score('urgency', LEVELS3)];
  const asObject = s.parseResponse({ answers: { urgency: ans.score(1.5, { 0: 0.1, 1: 0.2, 2: 0.7 }, 0.6) } }, qs);
  const asArray = s.parseResponse({ answers: { urgency: ans.score(1.5, [0.1, 0.2, 0.7], 0.6) } }, qs);
  assert.deepEqual(asObject.answers.urgency.probs, [0.1, 0.2, 0.7]);
  assert.deepEqual(asObject.answers.urgency.probs, asArray.answers.urgency.probs);
  assert.equal(asObject.answers.urgency.pred, 2);
  assert.equal(asObject.answers.urgency.score, 1.5);
  assert.equal(asObject.answers.urgency.confidence, 0.6);
});

test('parseResponse rejects score probabilities whose count differs from the level count', () => {
  const qs = [q.score('urgency', LEVELS3)];
  assert.throws(() => s.parseResponse({ answers: { urgency: ans.score(1, { 0: 0.5, 1: 0.5 }, 0.5) } }, qs), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { urgency: ans.score(1, [0.5, 0.25, 0.125, 0.125], 0.5) } }, qs), s.ParseError);
});

// P6: the exact response clef-flash returned from the live probe on 2026-12-18.
test('parseResponse accepts the response the live endpoint returned', () => {
  const live = {
    model: 'clef-flash',
    answers: {
      refund: { type: 'noul', noul: 0.9677777030339422 },
      label: {
        type: 'choice', choice: 'bug',
        probabilities: { billing: 0.3062275045581982, bug: 0.5811176921936065, other: 0.11265480324819527 },
        confidence: 0.15911803869262575,
      },
      urgency: {
        type: 'score', score: 1.8638702464771546,
        legend: { 0: 'Routine: no time pressure', 1: 'Soon: within days', 2: 'Immediate: right now' },
        probabilities: { 0: 0.029633348267252804, 1: 0.07686305698833967, 2: 0.8935035947444074 },
        confidence: 0.6339944450548088,
      },
    },
    usage: { input_tokens: 323, output_tokens: 0 },
    prompt_eval_cached_count: 0,
  };
  const r = s.parseResponse(live, [q.noul('refund'), q.choice('label', OPTS3), q.score('urgency', LEVELS3)]);
  assert.equal(r.answers.refund.p, 0.9677777030339422);
  assert.equal(r.answers.label.pred, 'bug');
  assert.equal(r.answers.urgency.pred, 2);
  assert.equal(r.answers.urgency.probs.length, 3);
  assert.deepEqual(r.usage, { input_tokens: 323, output_tokens: 0, cached_tokens: 0 });
});

// P7
test('parseResponse names a missing answer, a wrong type and a server error', () => {
  const qs = [q.noul('refund'), q.noul('later')];
  assert.throws(() => s.parseResponse({ answers: { refund: ans.noul(0.5) } }, qs), (e) => e instanceof s.ParseError && /later/.test(e.message));
  assert.throws(() => s.parseResponse({ answers: { refund: { type: 'choice', choice: 'a' }, later: ans.noul(0.5) } }, qs), s.ParseError);
  assert.throws(() => s.parseResponse({ error: 'model "x" not found' }, qs), (e) => e instanceof s.ParseError && /model "x" not found/.test(e.message));
  assert.throws(() => s.parseResponse(null, qs), s.ParseError);
});

test('parseResponse defaults a missing usage to zero tokens', () => {
  const r = s.parseResponse({ answers: { refund: ans.noul(0.5) } }, [q.noul('refund')]);
  assert.deepEqual(r.usage, { input_tokens: 0, output_tokens: 0, cached_tokens: null });
});

test('parseResponse passes prompt_eval_cached_count through as usage.cached_tokens, null when absent or not a count', () => {
  const body = (extra) => ({ answers: { refund: ans.noul(0.5) }, usage: { input_tokens: 341, output_tokens: 0 }, ...extra });
  const qs = [q.noul('refund')];
  assert.equal(s.parseResponse(body({ prompt_eval_cached_count: 341 }), qs).usage.cached_tokens, 341);
  assert.equal(s.parseResponse(body({ prompt_eval_cached_count: 0 }), qs).usage.cached_tokens, 0);
  assert.equal(s.parseResponse(body({}), qs).usage.cached_tokens, null);
  assert.equal(s.parseResponse(body({ prompt_eval_cached_count: 'many' }), qs).usage.cached_tokens, null);
  assert.equal(s.parseResponse(body({ prompt_eval_cached_count: -3 }), qs).usage.cached_tokens, null);
});

// P8
test('hasModel matches a bare name against its :latest tag and a tagged name exactly', () => {
  const tags = ['clef-flash:latest', 'tev1:0.8b'];
  assert.equal(s.hasModel(tags, 'clef-flash'), true);
  assert.equal(s.hasModel(tags, 'clef-flash:latest'), true);
  assert.equal(s.hasModel(tags, 'tev1'), false);
  assert.equal(s.hasModel(tags, 'tev1:0.8b'), true);
  assert.equal(s.hasModel(tags, 'nimble'), false);
});

// ---- additions for the production module ----

// Routing's eight classes, in the eval fixture's order (a deliberately non-alphabetical order).
const ROUTING_CLASSES = ['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none'];
const ROUTING_OPTS = Object.fromEntries(ROUTING_CLASSES.map((k) => [k, `the ${k} workflow`]));

// 18
test('buildRequest sets keep_alive from the keepAlive option and defaults to 5m', () => {
  const qs = [q.noul('a')];
  assert.equal(s.buildRequest('clef', 'state', qs, { keepAlive: '30m' }).keep_alive, '30m');
  assert.equal(s.buildRequest('clef', 'state', qs).keep_alive, '5m');
  assert.equal(s.buildRequest('clef', 'state', qs, {}).keep_alive, '5m');
  assert.equal(s.buildRequest('clef', 'state', qs, { keepAlive: undefined }).keep_alive, '5m');
  assert.equal(s.buildRequest('clef', 'state', qs).model, 'clef');
});

// 19
test('the questions object keeps insertion order for 8 choice options, also through JSON', () => {
  const body = s.buildRequest('clef', 'x', [q.choice('skill', ROUTING_OPTS), q.noul('later')]);
  assert.deepEqual(Object.keys(body.questions.skill.criteria), ROUTING_CLASSES);
  const wire = JSON.parse(JSON.stringify(body));
  assert.deepEqual(Object.keys(wire.questions), ['skill', 'later']);
  assert.deepEqual(Object.keys(wire.questions.skill.criteria), ROUTING_CLASSES);
});

test('choice probabilities come back keyed in the question option order, whatever order the server sent', () => {
  const qs = [q.choice('skill', ROUTING_OPTS)];
  const sent = { none: 0.4, status: 0.05, verify: 0.05, plan: 0.1, debug: 0.1, build: 0.1, quick: 0.1, micro: 0.1 };
  const r = s.parseResponse({ answers: { skill: ans.choice('none', sent, 0.3) } }, qs);
  assert.deepEqual(Object.keys(r.answers.skill.probs), ROUTING_CLASSES);
  assert.equal(r.answers.skill.pred, 'none');
});

test('score probabilities keep level order for the ten-level maximum, as an object or an array', () => {
  const levels = Array.from({ length: 10 }, (_, i) => `level ${i}`);
  const values = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.14, 0.5];
  const asObject = Object.fromEntries(values.map((v, i) => [String(i), v]));
  const qs = [q.score('s', levels)];
  const fromObject = s.parseResponse({ answers: { s: ans.score(8.5, asObject, 0.4) } }, qs);
  const fromArray = s.parseResponse({ answers: { s: ans.score(8.5, values, 0.4) } }, qs);
  assert.deepEqual(fromObject.answers.s.probs, values);
  assert.deepEqual(fromArray.answers.s.probs, values);
  assert.equal(fromObject.answers.s.pred, 9);
  // A tie goes to the lowest level.
  const tie = s.parseResponse({ answers: { s: ans.score(0.5, [0.4, 0.4, 0.2], 0.1) } }, [q.score('s', LEVELS3)]);
  assert.equal(tie.answers.s.pred, 0);
});

test('parseResponse rejects a non-finite probability in a choice and in a score', () => {
  const choice = [q.choice('label', OPTS3)];
  assert.throws(() => s.parseResponse({ answers: { label: ans.choice('bug', { bug: 'high' }, 0.5) } }, choice), s.ParseError);
  const score = [q.score('urgency', LEVELS3)];
  assert.throws(() => s.parseResponse({ answers: { urgency: ans.score(1, [0.1, null, 0.7], 0.5) } }, score), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { urgency: ans.score('1', [0.1, 0.2, 0.7], 0.5) } }, score), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: { urgency: { type: 'score', score: 1 } } }, score), s.ParseError);
  assert.throws(() => s.parseResponse({ answers: 'none' }, score), s.ParseError);
  assert.throws(() => s.parseResponse({}, score), s.ParseError);
});

test('validateQuestion is exported: it accepts a good question and throws RangeError on an unknown type or empty instructions', () => {
  assert.doesNotThrow(() => s.validateQuestion(q.noul('a')));
  assert.doesNotThrow(() => s.validateQuestion(q.choice('c', OPTS3)));
  assert.doesNotThrow(() => s.validateQuestion(q.score('s', LEVELS3)));
  assert.throws(() => s.validateQuestion({ name: 'a', type: 'rank', instructions: 'x', criteria: [] }), RangeError);
  assert.throws(() => s.validateQuestion({ name: 'a', type: 'noul', instructions: '  ' }), RangeError);
  assert.throws(() => s.validateQuestion({ name: 'a', type: 'noul', instructions: 'x', criteria: { false: 'no' } }), RangeError);
  assert.equal(s.MAX_QUESTIONS, 64);
  assert.ok(s.NAME_RE.test('ok_name.v-1'));
  assert.equal(s.NAME_RE.test('has space'), false);
});

test('the module is pure: it exposes no network function and requires only node builtins', () => {
  assert.equal(s.post, undefined);
  assert.equal(s.getJson, undefined);
  assert.deepEqual(Object.keys(s).sort(), ['MAX_QUESTIONS', 'NAME_RE', 'ParseError', 'buildRequest', 'hasModel', 'parseResponse', 'validateQuestion']);
  const text = require('fs').readFileSync(require.resolve('./decision-systemone.cjs'), 'utf8');
  assert.deepEqual(text.match(/require\(['"][^'"]+['"]\)/g) || [], []);
  assert.doesNotMatch(text, /\bfetch\b/);
});

test('the fixture response builders parse into the normalized answers (fixtures and the port agree)', () => {
  const qs = [q.noul('refund'), q.choice('label', OPTS3), q.score('urgency', LEVELS3)];
  const body = fx.systemOneJson({
    refund: fx.nounAnswer(0.75),
    label: fx.choiceAnswer('bug', { billing: 0.2, bug: 0.7, other: 0.1 }),
    urgency: fx.scoreAnswer(1.5, [0.1, 0.2, 0.7]),
  });
  const r = s.parseResponse(body, qs);
  assert.deepEqual(r.answers.refund, { type: 'noul', p: 0.75 });
  assert.equal(r.answers.label.pred, 'bug');
  assert.deepEqual(r.answers.label.probs, { billing: 0.2, bug: 0.7, other: 0.1 });
  assert.equal(r.answers.urgency.pred, 2);
  assert.deepEqual(r.answers.urgency.probs, [0.1, 0.2, 0.7]);
  assert.deepEqual(Object.keys(r.answers.urgency.legend), ['0', '1', '2']);
  assert.deepEqual(r.usage, { input_tokens: 300, output_tokens: 0, cached_tokens: 0 });
});
