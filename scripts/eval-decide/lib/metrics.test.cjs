'use strict';
// Tests for lib/metrics.cjs: every expected number is worked out by hand in the comment above it.

const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('./metrics.cjs');

function close(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${msg || 'value'}: expected ${expected}, got ${actual}`);
}

// M1
test('accuracy counts matching pairs and reports k, n and the rate', () => {
  const pairs = [
    { pred: 'a', gold: 'a' }, { pred: 'b', gold: 'b' }, { pred: 'c', gold: 'c' }, { pred: 'a', gold: 'b' },
  ];
  assert.deepEqual(m.accuracy(pairs), { k: 3, n: 4, rate: 0.75 });
});

test('accuracy of an empty list has a null rate, never 0', () => {
  assert.deepEqual(m.accuracy([]), { k: 0, n: 0, rate: null });
});

// M2. Pairs (gold/pred): a/a, a/b, b/b, b/b, c/a. Classes a, b, c, and d which never appears.
//   a: TP 1, FP 1 (the c/a pair), FN 1 (the a/b pair): P 1/2, R 1/2, F1 0.5
//   b: TP 2, FP 1 (the a/b pair), FN 0:                P 2/3, R 1,   F1 2*(2/3)*1/(2/3+1) = 4/5 = 0.8
//   c: TP 0, FP 0, FN 1 (never predicted):             F1 0
//   d: absent from gold and pred: excluded from the mean
//   macro-F1 = (0.5 + 0.8 + 0) / 3 = 0.43333...
const M2_PAIRS = [
  { gold: 'a', pred: 'a' }, { gold: 'a', pred: 'b' }, { gold: 'b', pred: 'b' }, { gold: 'b', pred: 'b' },
  { gold: 'c', pred: 'a' },
];
const M2_CLASSES = ['a', 'b', 'c', 'd'];

test('macroF1 averages per-class F1, scores a never-predicted gold class 0 and skips an absent class', () => {
  close(m.macroF1(M2_PAIRS, M2_CLASSES), 1.3 / 3, 'macroF1');
});

test('macroF1 with no pairs is null', () => {
  assert.equal(m.macroF1([], ['a', 'b']), null);
});

test('perClassRecall reports k of n per gold class and a null rate for an absent class', () => {
  const r = m.perClassRecall(M2_PAIRS, M2_CLASSES);
  assert.deepEqual(r.a, { k: 1, n: 2, rate: 0.5 });
  assert.deepEqual(r.b, { k: 2, n: 2, rate: 1 });
  assert.deepEqual(r.c, { k: 0, n: 1, rate: 0 });
  assert.deepEqual(r.d, { k: 0, n: 0, rate: null });
});

// M3
test('brierMulti is 0 for a correct one-hot answer', () => {
  close(m.brierMulti({ a: 1, b: 0 }, 'a', ['a', 'b']), 0, 'one-hot');
});

test('brierMulti of an even split is 0.5 (0.25 + 0.25)', () => {
  close(m.brierMulti({ a: 0.5, b: 0.5 }, 'a', ['a', 'b']), 0.5, 'even split');
});

test('brierMulti counts a class missing from probs as probability 0', () => {
  // {a: 1} over [a, b] with gold b: (1-0)^2 + (0-1)^2 = 2
  close(m.brierMulti({ a: 1 }, 'b', ['a', 'b']), 2, 'missing class');
});

// M4
test('brierBinary is the mean squared error of p against the 0/1 outcome', () => {
  close(m.brierBinary([{ p: 0.8, y: true }]), 0.04, 'single');
  // (0.2^2 + 0.3^2) / 2 = (0.04 + 0.09) / 2 = 0.065
  close(m.brierBinary([{ p: 0.8, y: true }, { p: 0.3, y: false }]), 0.065, 'pair');
});

test('brierBinary of an empty list is null', () => {
  assert.equal(m.brierBinary([]), null);
});

// M5
test('ece is 0 when every answer is fully confident and correct', () => {
  assert.equal(m.ece([{ conf: 1, correct: true }, { conf: 1, correct: true }], 10), 0);
});

test('ece of two 0.9-confident answers with one right is |0.5 - 0.9| = 0.4', () => {
  close(m.ece([{ conf: 0.9, correct: true }, { conf: 0.9, correct: false }], 10), 0.4, 'ece');
});

test('ece puts conf exactly 1.0 in the last bin and conf 0 in the first', () => {
  // conf 1.0 wrong, in the last bin: |0 - 1| * (1/2); conf 0 right, in the first bin: |1 - 0| * (1/2). Sum 1.0.
  close(m.ece([{ conf: 1, correct: false }, { conf: 0, correct: true }], 10), 1, 'edge bins');
  // conf 1.0 alone in the last bin must not index past it (bin 10 does not exist): correct => 0.
  assert.equal(m.ece([{ conf: 1, correct: true }], 10), 0);
});

test('ece of an empty list is null', () => {
  assert.equal(m.ece([], 10), null);
});

// M6
test('percentile is nearest-rank and leaves the input unchanged', () => {
  const v = [40, 10, 30, 20];
  assert.equal(m.percentile(v, 50), 20); // ceil(0.5 * 4) = 2nd smallest
  assert.equal(m.percentile(v, 95), 40); // ceil(0.95 * 4) = 4th smallest
  assert.deepEqual(v, [40, 10, 30, 20]);
});

test('percentile of one value is that value for any p, and of none is null', () => {
  assert.equal(m.percentile([5], 0), 5);
  assert.equal(m.percentile([5], 50), 5);
  assert.equal(m.percentile([5], 100), 5);
  assert.equal(m.percentile([], 50), null);
});

// M7
test('mae is the mean absolute error', () => {
  // (|2.5 - 3| + |0 - 1|) / 2 = (0.5 + 1) / 2 = 0.75
  close(m.mae([{ pred: 2.5, gold: 3 }, { pred: 0, gold: 1 }]), 0.75, 'mae');
  assert.equal(m.mae([]), null);
});

// M8
test('argmax returns the first key of a tie in an object, and the index in an array', () => {
  assert.equal(m.argmax({ a: 0.4, b: 0.4, c: 0.2 }), 'a');
  assert.equal(m.argmax([0.1, 0.7, 0.2]), 1);
  assert.equal(m.argmax([0.3, 0.3]), 0);
});
