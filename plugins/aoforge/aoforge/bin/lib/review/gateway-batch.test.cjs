'use strict';

/**
 * Tests for review/gateway-batch.cjs (objective 85, TRD 85-04, GW-05): ordering a PR's calls by model so each GPU host
 * makes at most one model swap per distinct model. The calls come from __fixtures__/host-lock-fixtures.cjs (the
 * configured layout: host `review` serves a reviewer model and a refuter model, host `ui` a ui model and a grounding
 * model); nothing here touches a clock, a file or the network.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const batch = require('./gateway-batch.cjs');
const fx = require('./__fixtures__/host-lock-fixtures.cjs');

const ids = (calls) => calls.map((call) => call.id);
const call = (id, host, model) => ({ id, host, model });

describe('countSwaps and planBatches on the multi-model PR', () => {
  test('12. in input order every alternation swaps: review 6, ui 3', () => {
    assert.deepEqual(batch.countSwaps(fx.multiModelPrCalls()), { review: 6, ui: 3 });
  });

  test('13. planned and flattened it is review 2, ui 2; every call once; input order kept inside a group; hosts in first-appearance order', () => {
    const calls = fx.multiModelPrCalls();
    const batches = batch.planBatches(calls);

    assert.deepEqual(
      batches.map((group) => [group.host, group.model, ids(group.calls)]),
      [
        ['review', 'reviewer-model', ['h1-review', 'h2-review', 'h3-review']],
        ['review', 'refuter-model', ['h1-refute', 'h2-refute', 'h3-refute']],
        ['ui', 'ui-model', ['t1', 'u1']],
        ['ui', 'grounding-model', ['g1']],
      ],
    );

    const flat = batch.flattenBatches(batches);
    assert.deepEqual(batch.countSwaps(flat), { review: 2, ui: 2 });
    assert.equal(flat.length, calls.length);
    assert.deepEqual(ids(flat).sort(), ids(calls).sort());
    for (const original of calls) assert.ok(flat.includes(original), `${original.id} was copied, not kept`);
  });

  test('13b. a host that appears first in the input is planned first, and its groups stay together', () => {
    const [reviewer, triage, refuter] = fx.multiModelPrCalls();
    const batches = batch.planBatches([triage, reviewer, refuter]);
    assert.deepEqual(
      batches.map((group) => [group.host, group.model]),
      [
        ['ui', 'ui-model'],
        ['review', 'reviewer-model'],
        ['review', 'refuter-model'],
      ],
    );
  });

  test('13c. planning reads the calls and changes none of them; the groups are frozen', () => {
    const calls = fx.multiModelPrCalls();
    const snapshot = JSON.stringify(calls);
    const batches = batch.planBatches(calls);
    assert.equal(JSON.stringify(calls), snapshot);
    assert.equal(Object.isFrozen(batches), true);
    for (const group of batches) {
      assert.equal(Object.isFrozen(group), true);
      assert.equal(Object.isFrozen(group.calls), true);
      for (const member of group.calls) assert.equal(Object.isFrozen(member), false, 'the calls are not ours to freeze');
    }
    assert.throws(() => batches[0].calls.push(call('x', 'review', 'm')), TypeError);
  });

  test('empty input plans to nothing', () => {
    assert.deepEqual(batch.planBatches([]), []);
    assert.deepEqual(batch.flattenBatches([]), []);
    assert.deepEqual(batch.countSwaps([]), {});
  });
});

describe('loaded models', () => {
  test('14. loaded: refuter-model puts the refuter group first and review costs one swap', () => {
    const loaded = { review: 'refuter-model' };
    const batches = batch.planBatches(fx.multiModelPrCalls(), { loaded });
    assert.deepEqual(
      batches.map((group) => [group.host, group.model]),
      [
        ['review', 'refuter-model'],
        ['review', 'reviewer-model'],
        ['ui', 'ui-model'],
        ['ui', 'grounding-model'],
      ],
    );
    assert.deepEqual(batch.countSwaps(batch.flattenBatches(batches), { loaded }), { review: 1, ui: 2 });
    assert.equal(batch.countSwaps(batch.flattenBatches(batches)).review, 2, 'without the loaded model it is a swap');
  });

  test('14b. a loaded model that leads already, or that no call uses, changes the order not at all', () => {
    const plain = batch.planBatches(fx.multiModelPrCalls());
    for (const loaded of [{ review: 'reviewer-model' }, { review: 'some-other-model' }, { gpu: 'x' }, { ui: 7 }]) {
      const planned = batch.planBatches(fx.multiModelPrCalls(), { loaded });
      assert.deepEqual(
        planned.map((group) => [group.host, group.model, ids(group.calls)]),
        plain.map((group) => [group.host, group.model, ids(group.calls)]),
      );
    }
    assert.deepEqual(
      batch.countSwaps(batch.flattenBatches(plain), { loaded: { review: 'reviewer-model' } }),
      { review: 1, ui: 2 },
    );
  });

  test('14c. a loaded model with a single call on it costs no swap', () => {
    assert.deepEqual(batch.countSwaps([call('a', 'ui', 'ui-model')], { loaded: { ui: 'ui-model' } }), { ui: 0 });
    assert.deepEqual(batch.countSwaps([call('a', 'ui', 'ui-model')], { loaded: {} }), { ui: 1 });
  });

  test('15. two phases (reviewers, then refuters planned with the model phase 1 left loaded) swap review twice in all', () => {
    const all = fx.multiModelPrCalls();
    const reviewers = all.filter((c) => c.role === 'reviewer');
    const refuters = all.filter((c) => c.role === 'refuter');

    const phase1 = batch.flattenBatches(batch.planBatches(reviewers));
    const loaded = { review: phase1[phase1.length - 1].model };
    const phase2 = batch.flattenBatches(batch.planBatches(refuters, { loaded }));

    assert.equal(batch.countSwaps(phase1).review, 1);
    assert.equal(batch.countSwaps(phase2, { loaded }).review, 1);
    assert.equal(batch.countSwaps([...phase1, ...phase2]).review, 2);
  });
});

describe('invalid calls', () => {
  test('16. a call without a host, or with a non-string model, is a TypeError that names the call id', () => {
    const bad = [
      call('no-host', undefined, 'm'),
      call('empty-host', '', 'm'),
      call('upper-host', 'Review', 'm'),
      call('numeric-host', 7, 'm'),
      call('no-model', 'review', undefined),
      call('null-model', 'review', null),
      call('number-model', 'review', 5),
    ];
    for (const entry of bad) {
      const input = [call('fine', 'review', 'm'), entry];
      assert.throws(() => batch.planBatches(input), (err) => err instanceof TypeError && err.message.includes(entry.id), entry.id);
      assert.throws(() => batch.countSwaps(input), (err) => err instanceof TypeError && err.message.includes(entry.id), entry.id);
    }
  });

  test('16b. a call that is not an object, and input that is not an array, are TypeErrors', () => {
    assert.throws(() => batch.planBatches([null]), TypeError);
    assert.throws(() => batch.planBatches(['review']), TypeError);
    assert.throws(() => batch.planBatches(undefined), TypeError);
    assert.throws(() => batch.planBatches({ length: 0 }), TypeError);
    assert.throws(() => batch.countSwaps('review'), TypeError);
    assert.throws(() => batch.flattenBatches(null), TypeError);
  });

  test('16c. model "" forms its own group, in first-appearance order, and can be the loaded one', () => {
    const calls = [call('a', 'review', 'm'), call('b', 'review', ''), call('c', 'review', 'm'), call('d', 'review', '')];
    const planned = batch.planBatches(calls);
    assert.deepEqual(
      planned.map((group) => [group.model, ids(group.calls)]),
      [
        ['m', ['a', 'c']],
        ['', ['b', 'd']],
      ],
    );
    assert.deepEqual(batch.countSwaps(batch.flattenBatches(planned)), { review: 2 });

    const loaded = { review: '' };
    const emptyFirst = batch.planBatches(calls, { loaded });
    assert.deepEqual(
      emptyFirst.map((group) => group.model),
      ['', 'm'],
    );
    assert.deepEqual(batch.countSwaps(batch.flattenBatches(emptyFirst), { loaded }), { review: 1 });
  });

  test('16d. a host named like an Object.prototype member is an ordinary host', () => {
    const calls = [call('a', 'constructor', 'm1'), call('b', 'constructor', 'm2'), call('c', 'constructor', 'm1')];
    assert.deepEqual(batch.countSwaps(calls), { constructor: 3 });
    const planned = batch.planBatches(calls);
    assert.deepEqual(
      planned.map((group) => [group.host, group.model, ids(group.calls)]),
      [
        ['constructor', 'm1', ['a', 'c']],
        ['constructor', 'm2', ['b']],
      ],
    );
    assert.deepEqual(batch.countSwaps(batch.flattenBatches(planned)), { constructor: 2 });
  });
});
