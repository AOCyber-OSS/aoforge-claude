'use strict';

/**
 * Tests for __fixtures__/work-ledger-wait-fixtures.cjs (TRD 83-07): hand-built contract 1.3 wait answers, in the shapes
 * core 04-02 prints (service/wait.go WaitView, service/views.go ItemView, service/update.go, protocol.md §4 and §5).
 * 83-01's guessed `waitItem` and `approval` builders are superseded here, not edited.
 *
 * Test list:
 * F1. waitView() is core's ItemView of a wait: LG-31 `prod go` in AOCyberAI/aodex, open, owned by a1 (mark), on
 *     `{human: 'mark'}`, for LG-12, scope `prod LG-12`; no `options` key when there are none (core omits it) and no
 *     `created_at` (core's item view has none); overrides merge and an override set to undefined removes the key.
 *     okWait() is `{code: 0, json: {ok, item: <the item view>, on, for, scope, owner}}`, options only when the wait has
 *     them. Two calls give the same bytes.
 * F2. okWaitList(items) is 83-01's list shape; okResolve(view, 'b') is core's update answer with the change line
 *     `LG-31: open → resolved (answer b)` and the item resolved with its answer; versionWithWaits() is contract 1.0 to
 *     1.3.
 * F3. approvalMissing({scope, found}), invalidReference('nobody') and contractTooOld() are exit-3 refusals built through
 *     83-01's refusal(), with core's fields (key, scope, found; key; manifest, need) and core's messages;
 *     WAIT_ASSUMPTIONS names each shape with its core source.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');

describe('wait fixtures (contract 1.3, core 04-02)', () => {
  it('F1. waitView and okWait are core\'s wait item and wait answer', () => {
    const a1 = wx.waitSession('a1');
    assert.equal(a1.name, 'a1');
    assert.match(a1.session_id, /^a1[0-9a-f]{6}-/);
    assert.equal(a1.human, 'mark');
    assert.deepEqual(wx.waitView(), {
      id: 'LG-31',
      type: 'wait',
      title: 'prod go',
      repo: 'AOCyberAI/aodex',
      state: 'open',
      owner: a1,
      batch: null,
      links: [],
      lease_until: fx.fixedTime(90),
      heartbeat_at: fx.fixedTime(0),
      stale: false,
      v: 1,
      for: 'LG-12',
      on: { human: 'mark' },
      scope: 'prod LG-12',
    });
    const b = wx.waitView({ id: 'LG-32', on: { name: 'b2' }, scope: undefined, options: ['a', 'b'] });
    assert.equal(b.id, 'LG-32');
    assert.deepEqual(b.on, { name: 'b2' });
    assert.equal('scope' in b, false);
    assert.deepEqual(b.options, ['a', 'b']);
    assert.equal('options' in wx.waitView(), false);
    assert.equal('created_at' in wx.waitView(), false);

    const ok = wx.okWait();
    assert.deepEqual(ok, {
      code: 0,
      json: { ok: true, item: wx.waitView(), on: { human: 'mark' }, for: 'LG-12', scope: 'prod LG-12', owner: a1 },
    });
    const withOptions = wx.okWait(wx.waitView({ options: ['a', 'b'], scope: undefined }));
    assert.deepEqual(withOptions.json.options, ['a', 'b']);
    assert.equal('scope' in withOptions.json, false);
    assert.equal(JSON.stringify(wx.okWait()), JSON.stringify(wx.okWait()));
  });

  it('F2. okWaitList, okResolve and versionWithWaits', () => {
    const items = [wx.waitView(), wx.waitView({ id: 'LG-32', on: { name: 'b2' }, scope: undefined })];
    assert.deepEqual(wx.okWaitList(items), fx.okList(items));
    const resolved = wx.okResolve(wx.waitView({ options: ['a', 'b'], scope: undefined }), 'b');
    assert.equal(resolved.code, 0);
    assert.deepEqual(resolved.json.changes, ['LG-31: open → resolved (answer b)']);
    assert.deepEqual(resolved.json.events, ['state']);
    assert.deepEqual(resolved.json.unchanged, []);
    assert.equal(resolved.json.item.state, 'resolved');
    assert.equal(resolved.json.item.answer, 'b');
    const plain = wx.okResolve(wx.waitView({ scope: undefined }));
    assert.deepEqual(plain.json.changes, ['LG-31: open → resolved']);
    assert.equal('answer' in plain.json.item, false);
    assert.deepEqual(wx.versionWithWaits(), { code: 0, json: { binary: 'v0.2.0', contract: { min: '1.0', max: '1.3' } } });
  });

  it('F3. approvalMissing, invalidReference and contractTooOld are core\'s refusals; WAIT_ASSUMPTIONS names each source', () => {
    const url = 'https://github.com/AOCyberAI/aoforge-ledger/issues/12#issuecomment-1';
    const am = wx.approvalMissing({ scope: 'prod LG-12', found: [{ url, login: 'dev-one', why: 'not-approver' }] });
    assert.equal(am.code, 3);
    assert.equal(am.json.ok, false);
    assert.equal(am.json.reason, 'approval-missing');
    assert.equal(am.json.key, 'LG-31');
    assert.equal(am.json.scope, 'prod LG-12');
    assert.deepEqual(am.json.found, [{ url, login: 'dev-one', why: 'not-approver' }]);
    assert.match(am.json.message, /^LG-31 waits for the approval of "prod LG-12", and GitHub does not show it/);
    assert.deepEqual(wx.approvalMissing().json.found, []);
    assert.match(am.stderr, /^aoforge-ledger: refused \(approval-missing\) \[session a1, human mark\]: /);

    const ir = wx.invalidReference('nobody');
    assert.equal(ir.code, 3);
    assert.equal(ir.json.reason, 'invalid-reference');
    assert.equal(ir.json.key, 'nobody');
    assert.match(ir.json.message, /^nobody is not a handle in the manifest's humans, and no session of that name holds a claim/);

    const old = wx.contractTooOld();
    assert.equal(old.code, 3);
    assert.equal(old.json.reason, 'contract-too-old');
    assert.equal(old.json.manifest, '1.2');
    assert.equal(old.json.need, '1.3');
    assert.match(old.json.message, /^the ledger is contract 1\.2 and a wait needs 1\.3/);

    const shapes = wx.WAIT_ASSUMPTIONS.map((a) => a.shape);
    for (const s of ['wait', 'wait item', 'update on a wait', 'list --on', 'approval-missing', 'invalid-reference on --on', 'contract-too-old', 'party', 'evidence']) {
      assert.ok(shapes.includes(s), s);
    }
    for (const a of wx.WAIT_ASSUMPTIONS) {
      assert.ok(a.source && a.keys.length && ['confirmed', 'unconfirmed'].includes(a.status), a.shape);
      assert.ok(Object.isFrozen(a));
    }
  });
});
