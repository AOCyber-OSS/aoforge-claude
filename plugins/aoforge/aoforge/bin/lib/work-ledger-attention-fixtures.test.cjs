'use strict';

/**
 * Tests for __fixtures__/work-ledger-attention-fixtures.cjs (TRD 83-20, row A1): the journal, state, clock and ledger
 * answers the attention tests drive work-ledger-attention.cjs with.
 *
 * Test list:
 * A1. opLine is one JSON line; the op builders (openOp, resolveOp, withdrawOp, explicitOp, explicitDoneOp) carry the
 *     op shapes of 83-20 with fixed times; journalWith writes `<dir>/attention/<id>.ops.jsonl` (0600, dir 0700) and
 *     returns its text; stateWith is the state shape; fakeClock moves only when told; fakeSleep advances the clock
 *     and records each sleep; listMine is 83-01's okList; okWaitFor is 83-07's okWait with that id; all deterministic.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wfx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('./__fixtures__/work-ledger-attention-fixtures.cjs');

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

describe('work-ledger attention fixtures', () => {
  it('A1. ops, journal, state, clock, sleep and ledger answers', () => {
    assert.equal(afx.T0, Date.parse(fx.FIXED_NOW));
    assert.equal(afx.at(0), fx.FIXED_NOW);
    assert.equal(afx.at(301), '2026-12-10T17:05:01Z');

    const open = afx.openOp();
    assert.deepEqual(open, {
      op: 'open',
      kind: 'ask',
      key: 'ask:0c1d2e3f4a5b',
      title: 'asks: Which copy?',
      options: ['a', 'b'],
      cwd: '/work/aoforge-claude/ledger-build',
      at: fx.FIXED_NOW,
    });
    assert.equal(afx.openOp({ kind: 'question', key: 'question', title: 'question: Ship it?', options: undefined }).options, undefined);
    assert.equal('options' in afx.openOp({ options: undefined }), false, 'undefined fields are left out');
    assert.deepEqual(afx.resolveOp(), { op: 'resolve', match: 'auto', reason: 'answered in the session', at: afx.at(10) });
    assert.deepEqual(afx.resolveOp({ match: 'ask:0c1d2e3f4a5b', answer: 'b' }).answer, 'b');
    assert.deepEqual(afx.withdrawOp(), { op: 'withdraw', match: 'auto', reason: 'the session ended', at: afx.at(20) });
    assert.deepEqual(afx.explicitOp(), { op: 'explicit', lg: 'LG-31', title: 'vote on the Save to… copy', options: ['a', 'b'], at: fx.FIXED_NOW });
    assert.deepEqual(afx.explicitDoneOp(), { op: 'explicit-done', lg: 'LG-31', at: afx.at(30) });

    const line = afx.opLine(open);
    assert.ok(line.endsWith('\n'));
    assert.equal(line.split('\n').length, 2, 'one line');
    assert.deepEqual(JSON.parse(line), open);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attn-fx-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const j = afx.journalWith(sfx.A1, [open, afx.resolveOp()], { dir });
    assert.equal(j.path, path.join(dir, 'attention', `${sfx.A1}.ops.jsonl`));
    assert.equal(j.text, afx.opLine(open) + afx.opLine(afx.resolveOp()));
    assert.equal(fs.readFileSync(j.path, 'utf8'), j.text);
    assert.equal(fs.statSync(j.path).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(j.path)).mode & 0o777, 0o700);
    assert.equal(afx.journalWith(sfx.B7, [open]).path, null, 'no dir: the text only');

    const state = afx.stateWith([{ key: 'ask:0c1d2e3f4a5b' }]);
    assert.deepEqual(state, { v: 1, session_id: sfx.A1, offset: 0, bad_lines: 0, records: [{ key: 'ask:0c1d2e3f4a5b' }], dropped: [] });
    assert.equal(afx.stateWith([], { session_id: sfx.B7 }).session_id, sfx.B7);

    const clock = afx.fakeClock();
    assert.equal(clock.now(), afx.T0);
    assert.equal(clock.now(), afx.T0, 'never moves by itself');
    clock.advance(1500);
    assert.equal(clock.now(), afx.T0 + 1500);
    clock.set(afx.T0 + 299000);
    assert.equal(clock.iso(), '2026-12-10T17:04:59.000Z');
    const sleep = afx.fakeSleep(clock);
    sleep(2000);
    sleep(500);
    assert.equal(clock.now(), afx.T0 + 301500);
    assert.deepEqual(sleep.calls, [2000, 500]);

    assert.deepEqual(afx.listMine([fx.item({ id: 'LG-12' })]), fx.okList([fx.item({ id: 'LG-12' })]));
    assert.deepEqual(afx.okWaitFor('LG-31'), wfx.okWait(wfx.waitView({ id: 'LG-31' })));
    const plain = afx.okWaitFor('LG-44', { title: 'asks: Which copy?', scope: undefined, for: undefined });
    assert.equal(plain.json.item.id, 'LG-44');
    assert.equal(plain.json.item.title, 'asks: Which copy?');
    assert.equal('scope' in plain.json.item, false, 'an unscoped wait');
    assert.deepEqual(afx.okWaitFor('LG-44', { title: 'x' }), afx.okWaitFor('LG-44', { title: 'x' }), 'deterministic');
  });
});
