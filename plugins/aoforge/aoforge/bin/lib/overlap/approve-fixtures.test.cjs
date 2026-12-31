'use strict';

// approve-fixtures.test.cjs (TRD 99-07) — the world overlap approve runs in.
//
// Test list:
//  F1. approveWorld({ledger}) builds 99-06's cliWorld with two more alpha PRs (b7's worktree branch, and a PR from a
//      checkout not on this Mac claimed by c1), saves last.json with one conflict per vehicle (ledger-batch, one-pr,
//      sequence) and an opportunity, an empty inbox, the fake ledger (new, wait) and a gh fake that records comment
//      writes, strict otherwise.
//  F2. wrong-owner: ov-batch's members are b7's and c1's units; a5 owns none of them.

const fs = require('node:fs');
const path = require('node:path');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const af = require('../__fixtures__/overlap-approve-fixtures.cjs');

after(() => af.cleanup());

const conflict = (w, id) => w.report.conflicts.find((c) => c.id === id);

describe('overlap approve world', () => {
  test('F1. last.json holds one conflict per vehicle and an opportunity; the inbox is empty; the fakes are ready', () => {
    const w = af.approveWorld();
    const saved = JSON.parse(fs.readFileSync(path.join(w.overlapDir, 'last.json'), 'utf8'));
    assert.equal(saved.version, 1);
    assert.equal(saved.ledger.configured, true);
    assert.equal(conflict(w, w.ids.batch).bundle.vehicle, 'ledger-batch');
    assert.equal(conflict(w, w.ids.onePr).bundle.vehicle, 'one-pr');
    assert.equal(conflict(w, w.ids.sequence).bundle.vehicle, 'sequence');
    assert.ok(w.report.opportunities.some((o) => o.id === w.ids.opportunity));
    assert.ok(conflict(w, w.ids.onePr).units.includes('o/alpha#branch:fix/12-billing'), 'the one-pr conflict has a PR from elsewhere');
    assert.equal(w.report.units.find((u) => u.key === 'o/alpha#branch:feat/c1-tiles').root, null, 'PR 11 has no checkout here');
    assert.deepEqual(fs.readdirSync(w.inboxDir), []);
    assert.deepEqual(af.noticeFiles(w), []);
    assert.equal(w.fake.gh.calls.length, 0, 'building the world leaves no recorded call');
    assert.deepEqual(w.fake.ledger.readCalls(), []);

    const ok = w.fake.gh.run(['issue', 'comment', '12', '-R', 'o/alpha', '--body', 'x']);
    assert.equal(ok.ok, true);
    assert.deepEqual(w.fake.gh.writes, [{ kind: 'issue', number: 12, repo: 'o/alpha', body: 'x' }]);
    assert.equal(w.fake.gh.run(['issue', 'edit', '12', '-R', 'o/alpha', '--title', 'x']).ok, false, 'strict');
    w.fake.gh.setWrites((t) => t.number === 7);
    assert.equal(w.fake.gh.run(['pr', 'comment', '7', '-R', 'o/alpha', '--body', 'x']).ok, false);
    assert.equal(w.fake.gh.run(['pr', 'comment', '8', '-R', 'o/alpha', '--body', 'x']).ok, true);

    const plain = af.approveWorld({ ledger: false });
    assert.equal(plain.report.ledger.configured, false);
    assert.equal(plain.fake.ledger, null);
  });

  test('F2. wrong-owner: ov-batch belongs to b7 and c1, never a5', () => {
    const w = af.approveWorld();
    const c = conflict(w, w.ids.batch);
    const owners = c.units.map((k) => w.report.units.find((u) => u.key === k).owner.name).sort();
    assert.deepEqual(owners, ['b7', 'c1']);
    assert.ok(!c.units.some((k) => w.report.units.find((u) => u.key === k).you));
    assert.equal(w.report.self.name, 'a5');
  });
});
