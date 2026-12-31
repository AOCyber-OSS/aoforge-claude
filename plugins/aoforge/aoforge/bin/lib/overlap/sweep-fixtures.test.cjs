'use strict';

// sweep-fixtures.test.cjs (TRD 99-09) — the daily sweep's world.
//
// Test list:
//  F1. sweepWorld({ledger, human}) builds the CLI world with no session of its own: the registry names beta only,
//      seen-repos.json names alpha, a live session d4 works in gamma (a repo nothing else names); the fake ledger
//      answers wait, update and footprint; AOFORGE_HUMAN is set or not; an exec recorder stands in for launchctl.
//  F2. wrong-owner: the fake ledger's list also holds LG-777, a wait session b7 opened on Mark, which the sweep must
//      never touch.

const fs = require('node:fs');
const path = require('node:path');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const sx = require('../__fixtures__/overlap-sweep-fixtures.cjs');

after(() => sx.cleanup());

const scenarioOf = (w) => JSON.parse(fs.readFileSync(w.fake.ledger.scenarioFile, 'utf8'));

describe('the sweep fixtures', () => {
  test('F1. three ways to find a repo, a fake ledger, a person or none, an exec recorder', () => {
    const w = sx.sweepWorld();
    assert.equal(w.env.AOFORGE_SESSION_ID, undefined, 'launchd runs the sweep with no session');
    assert.equal(w.env.CLAUDE_CODE_SESSION_ID, undefined);
    assert.equal(w.env.AOFORGE_HUMAN, 'mark-fixture');
    const reg = JSON.parse(fs.readFileSync(w.env.AOFORGE_PROJECTS_FILE, 'utf8'));
    assert.deepEqual(Object.keys(reg.projects), ['beta']);
    const seen = JSON.parse(fs.readFileSync(path.join(w.overlapDir, 'seen-repos.json'), 'utf8'));
    assert.equal(seen.version, 1);
    assert.deepEqual(seen.repos.map((r) => r.root), [w.main]);
    const d4 = JSON.parse(fs.readFileSync(path.join(w.state, 'sessions', `${sx.D4.sessionId}.json`), 'utf8'));
    assert.equal(d4.cwd, w.gamma);
    assert.ok(fs.existsSync(path.join(w.gamma, '.git')));
    assert.ok(w.env.AOFORGE_LEDGER_BIN, 'the fake ledger is installed');
    const scenario = scenarioOf(w);
    for (const verb of ['wait', 'update', 'footprint', 'list']) assert.ok(scenario[verb], verb);

    const r = w.exec.run('launchctl', ['print', 'gui/501/x'], {});
    assert.deepEqual(r, { status: 0, stdout: '', stderr: '' });
    w.exec.answer('bootstrap', { status: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' });
    assert.equal(w.exec.run('launchctl', ['bootstrap', 'gui/501', '/x.plist'], {}).status, 5);
    assert.deepEqual(w.exec.calls.map((c) => c.args[0]), ['print', 'bootstrap']);

    const none = sx.sweepWorld({ ledger: false, human: null });
    assert.equal(none.env.AOFORGE_HUMAN, undefined);
    assert.equal(none.env.AOFORGE_LEDGER_BIN, undefined);
    assert.equal(none.fake.ledger, null);
  });

  test('F2. wrong-owner: LG-777 is b7\'s wait on Mark, in the list views only', () => {
    const w = sx.sweepWorld();
    const list = scenarioOf(w).list;
    const items = (Array.isArray(list) ? list[0] : list).json.items;
    const other = items.find((i) => i.id === sx.OTHER_WAIT);
    assert.equal(sx.OTHER_WAIT, 'LG-777');
    assert.equal(other.type, 'wait');
    assert.equal(other.owner.name, 'b7');
    const waits = scenarioOf(w).wait;
    assert.ok(waits.every((a) => a.json.item.id !== sx.OTHER_WAIT), 'the sweep\'s own waits are other ids');
  });
});
