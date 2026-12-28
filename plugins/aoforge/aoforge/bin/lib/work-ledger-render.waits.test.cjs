'use strict';

/**
 * Render units for waits (TRD 83-07): renderWait, renderWaitLine (83-17's line), the wait fields in renderItemLine and
 * renderShow, and the approval-missing refusal. Pure: no spawn, no clock. Shapes from 83-07's wait fixtures (core 04-02).
 *
 * R1. renderWait: core's text, `LG-31 waits on mark for LG-12 (prod LG-12), owned by a1 (mark)`, `; answers: a, b` with
 *     options, a session party as `b2 (justin)`, approvers as `approvers (admins, qa)`, no `for`; renderItemLine for an
 *     open wait (`... — prod go → mark, for LG-12 (prod LG-12) (a1)`) and a resolved one (`, answer b`); an ESC byte in a
 *     title prints `?`; a task's line is unchanged.
 * R2. renderWaitLine: `LG-31 prod go: for LG-12 (prod LG-12), asked by a1`; ` since <created_at>` only when core sends
 *     it (its item view has none today); no Date in the module (static scan).
 * R3. renderRefusal approval-missing: core's message, the scope line, `  none found` or one line per candidate
 *     (`<url> (<login>): <why>`) in core's order under `no verified approval of "<scope>" on GitHub; looked at:`, the
 *     gate's count when core sends `need`, then `Nothing was written.`
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');
const render = require('./work-ledger-render.cjs');

describe('work-ledger-render: waits', () => {
  it('R1. renderWait and the wait item line say who is waited on, for what, and who owns it', () => {
    assert.equal(render.renderWait(wx.okWait().json), 'LG-31 waits on mark for LG-12 (prod LG-12), owned by a1 (mark)');
    const onSession = wx.waitView({ on: wx.waitSession('b2'), scope: undefined, for: undefined, options: ['a', 'b'] });
    assert.equal(render.renderWait(wx.okWait(onSession).json), 'LG-31 waits on b2 (justin), owned by a1 (mark); answers: a, b');
    const onRoles = wx.waitView({ on: { roles: ['admins', 'qa'] } });
    assert.equal(render.renderWait(wx.okWait(onRoles).json), 'LG-31 waits on approvers (admins, qa) for LG-12 (prod LG-12), owned by a1 (mark)');

    assert.equal(render.renderItemLine(wx.waitView()), 'LG-31 [wait open] AOCyberAI/aodex — prod go → mark, for LG-12 (prod LG-12) (a1)');
    const resolved = wx.okResolve(wx.waitView({ options: ['a', 'b'] }), 'b').json.item;
    assert.equal(render.renderItemLine(resolved), 'LG-31 [wait resolved] AOCyberAI/aodex — prod go → mark, for LG-12 (prod LG-12), answer b (a1)');
    assert.equal(render.renderItemLine(wx.waitView({ title: 'evil \u001b[31mred', on: { human: 'm\u001bark' } })),
      'LG-31 [wait open] AOCyberAI/aodex — evil ?[31mred → m?ark, for LG-12 (prod LG-12) (a1)');
    assert.equal(render.renderItemLine(fx.item()), 'LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (b7)');
  });

  it('R2. renderWaitLine is the line check-todos prints, from core\'s fields only', () => {
    assert.equal(render.renderWaitLine(wx.waitView()), 'LG-31 prod go: for LG-12 (prod LG-12), asked by a1');
    assert.equal(render.renderWaitLine(wx.waitView({ for: undefined, scope: undefined })), 'LG-31 prod go: asked by a1');
    assert.equal(render.renderWaitLine(wx.waitView({ created_at: fx.fixedTime(-125) })),
      `LG-31 prod go: for LG-12 (prod LG-12), asked by a1 since ${fx.fixedTime(-125)}`);
    assert.equal(render.renderWaitLine(wx.waitView({ owner: null })), 'LG-31 prod go: for LG-12 (prod LG-12), asked by nobody (unclaimed)');
    const src = fs.readFileSync(path.join(__dirname, 'work-ledger-render.cjs'), 'utf8');
    assert.doesNotMatch(src, /Date\.now|new Date\(/);
  });

  it('R3. approval-missing lists what core looked at and why each did not count, and says nothing was written', () => {
    const none = render.renderRefusal(wx.approvalMissing().json, { verb: 'resolve', subject: 'LG-31' }).split('\n');
    assert.match(none[0], /^refused \(approval-missing\): LG-31 waits for the approval of "prod LG-12", and GitHub does not show it/);
    assert.deepEqual(none.slice(1), ['no verified approval of "prod LG-12" on GitHub; looked at:', '  none found', 'Nothing was written.']);

    const url = (n) => `https://github.com/AOCyberAI/aoforge-ledger/issues/12#issuecomment-${n}`;
    const one = render.renderRefusal(wx.approvalMissing({ found: [{ url: url(1), login: 'dev-one', why: 'not-approver' }] }).json, { verb: 'resolve' });
    assert.deepEqual(one.split('\n').slice(1), [
      'no verified approval of "prod LG-12" on GitHub; looked at:',
      `  ${url(1)} (dev-one): not-approver`,
      'Nothing was written.',
    ]);

    const three = wx.approvalMissing({
      found: [
        { url: url(1), login: 'dev-one', why: 'edited' },
        { url: url(2), login: 'aoforge-ledger[bot]', why: 'bot' },
        { url: url(3), why: 'wrong-target' },
      ],
    }).json;
    three.need = { required: 2, have: 0, missing_roles: ['qa'] };
    assert.deepEqual(render.renderRefusal(three, { verb: 'resolve' }).split('\n').slice(1), [
      'no verified approval of "prod LG-12" on GitHub; looked at:',
      `  ${url(1)} (dev-one): edited`,
      `  ${url(2)} (aoforge-ledger[bot]): bot`,
      `  ${url(3)}: wrong-target`,
      'counted 0 of 2 approvals; missing roles: qa',
      'Nothing was written.',
    ]);
  });
});
