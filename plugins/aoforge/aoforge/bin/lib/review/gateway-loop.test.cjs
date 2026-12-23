'use strict';

// Objective 85, TRD 85-03 (GW-03): fingerprints and the loop guard, against scripted looping models.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { canonicalJson, fingerprint, createLoopGuard, alreadyAppliedMessage } = require('./gateway-loop.cjs');

const CLICK = { name: 'click', args: { node_id: 'n7' } };
const TYPE = { name: 'type_text', args: { node_id: 'n8', text: 'hello' } };

function run(guard, steps) {
  return steps.map(([action, state]) => guard.observe(action, state));
}

// ---- canonicalJson and fingerprint (13, 14) ----

test('13. canonicalJson sorts keys at every depth and keeps array order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  assert.equal(canonicalJson([{ b: 1, a: 2 }]), '[{"a":2,"b":1}]');
});

test('13b. canonicalJson drops undefined members, writes scalars like JSON, and refuses a cycle', () => {
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson([undefined, 1]), '[null,1]');
  assert.equal(canonicalJson(null), 'null');
  assert.equal(canonicalJson('a"b'), '"a\\"b"');
  assert.equal(canonicalJson(undefined), 'null');
  const loop = {};
  loop.self = loop;
  assert.throws(() => canonicalJson(loop), TypeError);
});

test('14. fingerprint is 16 lower-case hex characters', () => {
  assert.match(fingerprint(CLICK, 'screen-1'), /^[0-9a-f]{16}$/);
});

test('14b. fingerprint follows the key order of neither the action nor its arguments', () => {
  const a = { name: 'type_text', args: { node_id: 'n8', text: 'hello' } };
  const b = { args: { text: 'hello', node_id: 'n8' }, name: 'type_text' };
  assert.equal(fingerprint(a, 's'), fingerprint(b, 's'));
});

test('14c. fingerprint differs for a different state or a different action', () => {
  const base = fingerprint(CLICK, 'screen-1');
  assert.notEqual(base, fingerprint(CLICK, 'screen-2'));
  assert.notEqual(base, fingerprint(TYPE, 'screen-1'));
  assert.notEqual(base, fingerprint({ name: 'click', args: { node_id: 'n9' } }, 'screen-1'));
});

test('14d. fingerprint is the documented hash, and a missing state reads as the empty string', () => {
  const digest = crypto.createHash('sha256').update('screen-1').digest('hex');
  const expected = crypto
    .createHash('sha256')
    .update(`${canonicalJson(CLICK)}\n${digest}`)
    .digest('hex')
    .slice(0, 16);
  assert.equal(fingerprint(CLICK, 'screen-1'), expected);
  assert.equal(fingerprint(CLICK, undefined), fingerprint(CLICK, ''));
  assert.equal(fingerprint(CLICK, null), fingerprint(CLICK, ''));
});

// ---- the loop guard (15-18) ----

test('15. the same action on the same state: ok, ok, inject, stop', () => {
  const guard = createLoopGuard();
  const out = run(guard, [
    [CLICK, 'screen-1'],
    [CLICK, 'screen-1'],
    [CLICK, 'screen-1'],
    [CLICK, 'screen-1'],
  ]);
  assert.deepEqual(
    out.map((o) => o.verdict),
    ['ok', 'ok', 'inject', 'stop'],
  );
  assert.deepEqual(
    out.map((o) => o.step),
    [1, 2, 3, 4],
  );
  assert.deepEqual(
    out.map((o) => o.count),
    [1, 2, 3, 4],
  );
  assert.equal(out[2].reason, alreadyAppliedMessage(2));
  assert.match(out[3].reason, /repeated/);
  assert.match(out[3].reason, /already applied/);
  assert.equal(out[0].reason, undefined);
  assert.equal(out[1].reason, undefined);
  // One fingerprint all the way through.
  assert.equal(new Set(out.map((o) => o.fingerprint)).size, 1);
  assert.equal(out[0].fingerprint, fingerprint(CLICK, 'screen-1'));
});

test('15b. alreadyAppliedMessage says how many times and what to do instead', () => {
  assert.equal(
    alreadyAppliedMessage(2),
    'Already applied: this exact action was taken 2 times on this same screen or state and changed nothing. ' +
      'Choose a different action, or finish if the goal is met.',
  );
});

test('15c. verdicts are frozen', () => {
  const v = createLoopGuard().observe(CLICK, 's');
  assert.ok(Object.isFrozen(v));
});

test('16. alternating A and B on constant states: ok x4, inject, inject, stop by step 7', () => {
  const guard = createLoopGuard();
  const out = run(guard, [
    [CLICK, 's'],
    [TYPE, 's'],
    [CLICK, 's'],
    [TYPE, 's'],
    [CLICK, 's'],
    [TYPE, 's'],
    [CLICK, 's'],
  ]);
  assert.deepEqual(
    out.map((o) => o.verdict),
    ['ok', 'ok', 'ok', 'ok', 'inject', 'inject', 'stop'],
  );
  assert.ok(out[6].step <= 12);
});

test('17. the same action on a changing state is progress, until maxSteps', () => {
  const guard = createLoopGuard({ maxSteps: 12 });
  const out = [];
  for (let i = 1; i <= 20; i += 1) out.push(guard.observe({ name: 'scroll', args: { dy: 400 } }, `screen-${i}`));
  assert.ok(out.slice(0, 12).every((o) => o.verdict === 'ok'));
  assert.equal(out.filter((o) => o.verdict === 'inject').length, 0);
  assert.equal(out[12].verdict, 'stop');
  assert.equal(out[12].step, 13);
  assert.equal(out[12].reason, 'max steps 12 reached');
  assert.ok(out.slice(12).every((o) => o.verdict === 'stop'));
});

test('17b. maxSteps beats a loop verdict on the same step', () => {
  const guard = createLoopGuard({ maxSteps: 2, repeatLimit: 2 });
  const out = run(guard, [
    [CLICK, 's'],
    [CLICK, 's'],
    [CLICK, 's'],
  ]);
  assert.deepEqual(
    out.map((o) => o.verdict),
    ['ok', 'inject', 'stop'],
  );
  assert.equal(out[2].reason, 'max steps 2 reached');
});

test('17c. a custom repeatLimit moves the inject and the stop with it', () => {
  const guard = createLoopGuard({ repeatLimit: 2 });
  const out = run(guard, [
    [CLICK, 's'],
    [CLICK, 's'],
    [CLICK, 's'],
  ]);
  assert.deepEqual(
    out.map((o) => o.verdict),
    ['ok', 'inject', 'stop'],
  );
  assert.equal(out[1].reason, alreadyAppliedMessage(1));
});

test('17d. the step counter is readable and a guard shares nothing with another', () => {
  const a = createLoopGuard();
  const b = createLoopGuard();
  assert.equal(a.step, 0);
  a.observe(CLICK, 's');
  a.observe(CLICK, 's');
  a.observe(CLICK, 's');
  assert.equal(a.step, 3);
  assert.equal(b.step, 0);
  assert.equal(b.observe(CLICK, 's').verdict, 'ok');
  assert.equal(b.observe(CLICK, 's').count, 2);
});

test('18. options are validated; the defaults are 3 and 12', () => {
  assert.throws(() => createLoopGuard({ repeatLimit: 1 }), TypeError);
  assert.throws(() => createLoopGuard({ repeatLimit: 0 }), TypeError);
  assert.throws(() => createLoopGuard({ repeatLimit: 2.5 }), TypeError);
  assert.throws(() => createLoopGuard({ repeatLimit: '3' }), TypeError);
  assert.throws(() => createLoopGuard({ maxSteps: 0 }), TypeError);
  assert.throws(() => createLoopGuard({ maxSteps: -4 }), TypeError);
  assert.throws(() => createLoopGuard({ maxSteps: 1.5 }), TypeError);
  assert.doesNotThrow(() => createLoopGuard({ repeatLimit: 2, maxSteps: 1 }));
  assert.doesNotThrow(() => createLoopGuard());

  // Defaults: a third identical call injects, a thirteenth step stops.
  const guard = createLoopGuard();
  const out = [];
  for (let i = 0; i < 3; i += 1) out.push(guard.observe(CLICK, 's'));
  assert.equal(out[2].verdict, 'inject');
  const fresh = createLoopGuard();
  let last;
  for (let i = 1; i <= 13; i += 1) last = fresh.observe(CLICK, `s${i}`);
  assert.equal(last.verdict, 'stop');
  assert.equal(last.reason, 'max steps 12 reached');
});
