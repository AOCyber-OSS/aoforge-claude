'use strict';

// Tests for the pure parts of lib/check.cjs (quick 48-11): the token statistics and the per-question comparison of
// --probe-length. No network, no fixture.

const test = require('node:test');
const assert = require('node:assert/strict');
const check = require('./check.cjs');

const { describe, it } = test;

describe('stats', () => {
  it('returns max, mean and median of the values, with the median of an even count the mean of the middle two', () => {
    assert.deepEqual(check.stats([3, 1, 2]), { n: 3, min: 1, max: 3, mean: 2, median: 2 });
    assert.deepEqual(check.stats([4, 1, 3, 2]), { n: 4, min: 1, max: 4, mean: 2.5, median: 2.5 });
    assert.deepEqual(check.stats([7]), { n: 1, min: 7, max: 7, mean: 7, median: 7 });
  });
  it('is null for no values', () => {
    assert.equal(check.stats([]), null);
  });
});

describe('probeRow', () => {
  it('divides the summed input tokens by the number of questions: the limit is per question prompt', () => {
    const row = check.probeRow('uc', 'case-1', 4, 4679);
    assert.equal(row.perQuestion, 4679 / 4);
    assert.equal(row.total, 4679);
    assert.equal(row.k, 4);
  });
  it('keeps a one-question request as it is', () => {
    assert.equal(check.probeRow('uc', 'a', 1, 1745).perQuestion, 1745);
  });
});

describe('overLimit', () => {
  it('flags a request whose per-question figure is at or above the margin, not one whose sum is', () => {
    assert.equal(check.overLimit(check.probeRow('uc', 'a', 4, 4679)), false, 'the trd-quality case: sum 4679, 1170 per question');
    assert.equal(check.overLimit(check.probeRow('uc', 'a', 1, 1899)), false);
    assert.equal(check.overLimit(check.probeRow('uc', 'a', 1, 1900)), true);
    assert.equal(check.overLimit(check.probeRow('uc', 'a', 2, 3900)), true);
  });
});

describe('summarizeProbe', () => {
  const rows = [
    check.probeRow('one', 'a', 1, 100),
    check.probeRow('one', 'b', 1, 300),
    check.probeRow('four', 'c', 4, 2000),
    check.probeRow('four', 'd', 4, 4000),
    check.probeRow('mixed', 'e', 1, 600),
    check.probeRow('mixed', 'f', 3, 3300),
  ];
  const s = check.summarizeProbe(rows);
  it('summarises every request: the total and per question figures, with the case that holds each maximum', () => {
    assert.equal(s.all.n, 6);
    assert.equal(s.all.total.max, 4000);
    assert.equal(s.all.totalMaxId, 'four/d');
    assert.equal(s.all.perQuestion.max, 1100);
    assert.equal(s.all.perQuestionMaxId, 'mixed/f');
  });
  it('summarises per use case, in first-seen order, with the number of questions per request', () => {
    assert.deepEqual(s.byUseCase.map((u) => u.uc), ['one', 'four', 'mixed']);
    const four = s.byUseCase[1];
    assert.equal(four.questions, '4');
    assert.equal(four.perQuestion.max, 1000);
    assert.equal(four.perQuestion.median, 750);
    assert.equal(four.total.mean, 3000);
    assert.equal(s.byUseCase[2].questions, '1-3');
    assert.equal(s.byUseCase[0].questions, '1');
  });
  it('is empty for no rows', () => {
    const none = check.summarizeProbe([]);
    assert.equal(none.all, null);
    assert.deepEqual(none.byUseCase, []);
  });
});

describe('formatProbe', () => {
  it('prints the max, mean and median per question and per request, and a row per use case', () => {
    const rows = [check.probeRow('one', 'a', 1, 100), check.probeRow('four', 'd', 4, 4000)];
    const text = check.formatProbe('tev1', check.summarizeProbe(rows)).join('\n');
    assert.match(text, /per question.*max 1000 \(four\/d\).*mean 550.*median 550/);
    assert.match(text, /per request.*max 4000 \(four\/d\).*mean 2050.*median 2050/);
    assert.match(text, /^\s*one\s+1\s+1\s+\|\s+100\b/m);
    assert.match(text, /^\s*four\s+1\s+4\s+\|\s+1000\b/m);
  });
});
