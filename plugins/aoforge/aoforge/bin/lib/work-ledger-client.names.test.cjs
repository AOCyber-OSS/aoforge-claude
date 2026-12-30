'use strict';

/**
 * Tests for the client's session name and person (TRD 83-19, rows 8-10): resolveIdentity reads this session's name
 * file, run learns this session's person from core's own answers, and humanHandle says who "you" is. Every spawn goes
 * to 83-01's fake; HOME is a temp dir.
 *
 * Test list:
 *  8. resolveIdentity: --session > AOFORGE_SESSION_NAME > the name file for this session id > the id's first two hex
 *     characters; (I) a name file for another id, or one at this id's path that names another session, is not read; a
 *     garbled file → the two hex characters and one warning; no `home` → exactly the old behavior; a spawned `list
 *     --mine` carries the name file's name.
 *  9. run learns the person: a claim whose owner is this session (human mark) writes human.json {handle: mark};
 *     list's items[].owner and new's item.owner too; (I) an owner with B7's id and human justin writes nothing; with
 *     AOFORGE_HUMAN set nothing is written; a human like `mark; rm` is never written; a refusal writes nothing.
 * 10. humanHandle: AOFORGE_HUMAN, else human.json's handle, else null; a garbled or unsafe file is null.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const client = require('./work-ledger-client.cjs');
const names = require('./work-ledger-session-name.cjs');
const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');

const { A1, B7 } = sfx;

let cleanups = [];
afterEach(() => {
  client._resetClient();
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

/** A temp HOME with no state dir yet. */
function tempHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'names-home-'));
  cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

/** A fake ledger answering `scenario`, cleaned up after the test. */
function fake(scenario = {}) {
  const f = fx.installFakeLedger({ scenario });
  cleanups.push(() => f.cleanup());
  return f;
}

const stateOf = (home) => path.join(home, '.claude', 'aoforge', 'state', 'work-ledger');
const humanFile = (home) => path.join(stateOf(home), 'human.json');
const a1 = (o = {}) => fx.session('a1', { session_id: A1, human: 'mark', ...o });

describe('work-ledger-client: the session name file', () => {
  it('8. flag > env > name file > hex2; another id\'s file is never read; garbled is hex2 and one warning', () => {
    const home = tempHome();
    sfx.seedNameFile(stateOf(home), sfx.nameFileFor(A1, { name: 'release-coordinator', source: 'set' }));
    const pick = (o) => {
      const id = client.resolveIdentity(o);
      return [id.sessionId, id.name, id.warnings.length];
    };
    assert.deepEqual(pick({ flags: { sessionId: A1, session: 'x' }, env: { AOFORGE_SESSION_NAME: 'forge-run-1' }, home }), [A1, 'x', 0]);
    assert.deepEqual(pick({ flags: { sessionId: A1 }, env: { AOFORGE_SESSION_NAME: 'forge-run-1' }, home }), [A1, 'forge-run-1', 0]);
    assert.deepEqual(pick({ flags: { sessionId: A1 }, env: {}, home }), [A1, 'release-coordinator', 0]);
    assert.deepEqual(pick({ env: { CLAUDE_CODE_SESSION_ID: A1 }, home }), [A1, 'release-coordinator', 0], 'the id from the env');

    // (I) Wrong session: B7 has no file of its own, so A1's is not its name.
    assert.deepEqual(pick({ flags: { sessionId: B7 }, env: {}, home }), [B7, 'b7', 0]);
    // A file at B7's path that names A1 is not B7's.
    fs.copyFileSync(path.join(stateOf(home), 'sessions', `${A1}.json`), path.join(stateOf(home), 'sessions', `${B7}.json`));
    const crossed = client.resolveIdentity({ flags: { sessionId: B7 }, env: {}, home });
    assert.deepEqual([crossed.name, crossed.warnings.length], ['b7', 1]);
    assert.match(crossed.warnings[0], /name file .*b7e2c4a6.* ignored/);

    const garbledHome = tempHome();
    fs.mkdirSync(path.join(stateOf(garbledHome), 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(stateOf(garbledHome), 'sessions', `${A1}.json`), '{"v": 1, "na');
    const garbled = client.resolveIdentity({ flags: { sessionId: A1 }, env: {}, home: garbledHome });
    assert.equal(garbled.name, 'a1');
    assert.equal(garbled.warnings.length, 1);
    assert.match(garbled.warnings[0], /name file .* unreadable: ignored/);

    // No `home`: the old behavior exactly, even with HOME holding a good name file.
    assert.deepEqual(client.resolveIdentity({ flags: { sessionId: A1 }, env: { HOME: home } }), { sessionId: A1, name: 'a1', warnings: [] });
    assert.deepEqual(client.resolveIdentity({ env: {} }), { sessionId: null, name: null, warnings: [] });

    // AOFORGE_WORK_LEDGER_DIR is the state dir, as for every other client file.
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'names-dir-'));
    cleanups.push(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
    sfx.seedNameFile(elsewhere, sfx.nameFileFor(A1, { name: 'drive-picker', source: 'title', title: 'Drive picker' }));
    assert.equal(client.resolveIdentity({ flags: { sessionId: A1 }, env: { AOFORGE_WORK_LEDGER_DIR: elsewhere }, home }).name, 'drive-picker');

    // Spawned: every ledger call of the session writes as the name file's name.
    const f = fake({ list: fx.okList([]) });
    sfx.seedNameFile(stateOf(f.home), sfx.nameFileFor(A1, { name: 'release-coordinator', source: 'set' }));
    assert.equal(client.run('list', ['--mine'], { env: f.env(), home: f.home, flags: { sessionId: A1 } }).code, 0);
    const [call] = f.readCalls().filter((c) => c.argv[0] === 'list');
    assert.equal(call.env.AOFORGE_SESSION_ID, A1);
    assert.equal(call.env.AOFORGE_SESSION_NAME, 'release-coordinator');
  });
});

describe('work-ledger-client: the session\'s person', () => {
  it('9. learned only from this session\'s own owner ref, only without AOFORGE_HUMAN, only a safe handle', () => {
    const claimLG12 = (owner) => fx.okClaim(fx.claimView({ key: 'LG-12', owner }));
    const runClaim = (f, extra = {}) => client.run('claim', ['LG-12'], {
      env: f.env(extra), home: f.home, flags: { sessionId: A1 }, needsIdentity: true,
    });

    const mine = fake({ claim: claimLG12(a1()) });
    assert.equal(runClaim(mine).code, 0);
    const learned = JSON.parse(fs.readFileSync(humanFile(mine.home), 'utf8'));
    assert.deepEqual({ v: learned.v, handle: learned.handle, learned_from: learned.learned_from }, { v: 1, handle: 'mark', learned_from: 'claim' });
    assert.match(learned.at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(fs.statSync(humanFile(mine.home)).mode & 0o777, 0o600);

    const listed = fake({ list: fx.okList([fx.item({ id: 'LG-12', owner: a1() })]) });
    client._resetClient();
    assert.equal(client.run('list', ['--mine'], { env: listed.env(), home: listed.home, flags: { sessionId: A1 } }).code, 0);
    assert.equal(JSON.parse(fs.readFileSync(humanFile(listed.home), 'utf8')).learned_from, 'list', 'items[].owner');

    const created = fake({ new: fx.okItem(fx.item({ id: 'LG-12', owner: a1() })) });
    client._resetClient();
    assert.equal(client.run('new', ['--title', 'x'], { env: created.env(), home: created.home, flags: { sessionId: A1 } }).code, 0);
    assert.equal(JSON.parse(fs.readFileSync(humanFile(created.home), 'utf8')).handle, 'mark', 'item.owner');

    // (I) Wrong session: another session's owner ref says nothing about this session's person.
    const theirs = fake({ claim: claimLG12(fx.session('b7', { session_id: B7, human: 'justin' })) });
    client._resetClient();
    assert.equal(runClaim(theirs).code, 0);
    assert.equal(fs.existsSync(humanFile(theirs.home)), false, 'B7\'s justin is not A1\'s person');

    const told = fake({ claim: claimLG12(a1()) });
    client._resetClient();
    assert.equal(runClaim(told, { AOFORGE_HUMAN: 'mark' }).code, 0);
    assert.equal(fs.existsSync(humanFile(told.home)), false, 'AOFORGE_HUMAN set: nothing learned');

    const unsafe = fake({ claim: claimLG12(a1({ human: 'mark; rm' })) });
    client._resetClient();
    assert.equal(runClaim(unsafe).code, 0);
    assert.equal(fs.existsSync(humanFile(unsafe.home)), false, 'an unsafe handle is never written');

    const refused = fake({ claim: fx.refusal('already-owned', { owner: a1() }) });
    client._resetClient();
    assert.equal(runClaim(refused).code, 3);
    assert.equal(fs.existsSync(humanFile(refused.home)), false, 'only a successful answer teaches');
  });

  it('10. humanHandle: AOFORGE_HUMAN, else human.json, else null', () => {
    const home = tempHome();
    assert.equal(names.humanHandle({ env: {}, home }), null, 'nothing known');
    fs.mkdirSync(stateOf(home), { recursive: true });
    fs.writeFileSync(humanFile(home), JSON.stringify({ v: 1, handle: 'mark', learned_from: 'claim', at: fx.FIXED_NOW }));
    assert.equal(names.humanHandle({ env: {}, home }), 'mark');
    assert.equal(names.humanHandle({ env: { AOFORGE_HUMAN: 'justin' }, home }), 'justin', 'the env wins');
    assert.equal(names.humanHandle({ env: { AOFORGE_HUMAN: '  ' }, home }), 'mark', 'a blank env is not a handle');

    fs.writeFileSync(humanFile(home), '{"v": 1, "han');
    assert.equal(names.humanHandle({ env: {}, home }), null, 'garbled');
    fs.writeFileSync(humanFile(home), JSON.stringify({ v: 1, handle: 'mark; rm' }));
    assert.equal(names.humanHandle({ env: {}, home }), null, 'unsafe');
  });
});
