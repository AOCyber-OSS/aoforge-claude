'use strict';

// work-ledger-client.harness.test.cjs (TRD 99-07) — run's harness option.
//
// Test list:
//  16. run(..., {harness: 'term'}) puts AOFORGE_HARNESS=term in the child env; no option is claude; oc and aoforged
//      pass; harness: 'human' (it changes core's token rule) and an unknown harness are code 1 before any spawn.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const client = require('./work-ledger-client.cjs');
const wl = require('./__fixtures__/work-ledger-fixtures.cjs');

const A5 = 'aaaaaaaa-1111-4111-8111-111111111111';
const fakes = [];
after(() => fakes.forEach((f) => f.cleanup()));

function fake() {
  const f = wl.installFakeLedger({ scenario: { new: wl.okItem(wl.batch()) } });
  fakes.push(f);
  return f;
}

const harnessOf = (f) => f.readCalls().filter((c) => c.argv[0] === 'new').map((c) => c.env.AOFORGE_HARNESS);

describe('work-ledger client harness option', () => {
  test('16. term, oc and aoforged reach the child env; no option is claude', () => {
    const f = fake();
    const opts = { env: f.env(), home: f.home, flags: { sessionId: A5 }, needsIdentity: true };
    assert.equal(client.run('new', ['--type', 'batch'], { ...opts, harness: 'term' }).code, 0);
    assert.equal(client.run('new', ['--type', 'batch'], opts).code, 0);
    assert.equal(client.run('new', ['--type', 'batch'], { ...opts, harness: 'oc' }).code, 0);
    assert.equal(client.run('new', ['--type', 'batch'], { ...opts, harness: 'aoforged' }).code, 0);
    assert.deepEqual(harnessOf(f), ['term', 'claude', 'oc', 'aoforged']);
  });

  test('16. human and an unknown harness are refused before any spawn', () => {
    const f = fake();
    const opts = { env: f.env(), home: f.home, flags: { sessionId: A5 }, needsIdentity: true };
    for (const harness of ['human', 'codex', '']) {
      const r = client.run('new', ['--type', 'batch'], { ...opts, harness });
      assert.equal(r.code, 1, harness);
      assert.match(r.message, /harness/);
    }
    assert.deepEqual(f.readCalls(), [], 'not even the version handshake ran');
    assert.deepEqual([...client.HARNESSES], ['claude', 'oc', 'term', 'aoforged']);
  });
});
