'use strict';

// sweep.test.cjs (TRD 99-09) — the daily sweep: every repo this Mac knows, one saved report, and the waiting-on-Mark
// digest reached through one review wait on Mark (a ledger) or a to-do file (none).
//
// Test list (in order):
//   1. With no cwd the sweep reads the registry's repos, seen-repos.json's and live sessions' cwds; it saves
//      sweep.json, sweep.md and last.json under the state dir.
//   2. Ledger, findings, no previous wait: one `wait --on <person> --title 'review: Overlap: N conflicts, M
//      opportunities (aof-tools overlap show)'` under the sweep's own identity (session overlap-sweep, a UUID kept in
//      sweep-session.json, harness term), then `update <LG> --link <sweep.md>`; digest-wait.json {fingerprint, lg, at}.
//   3. The same fingerprint with the wait still recorded: no ledger call.
//   4. A changed fingerprint: a new wait, and the previous one withdrawn: `update <old> --state withdrawn --reason
//      'replaced by <new>'`.
//   5. No findings and a previous wait: that wait withdrawn ('no overlaps left'), digest-wait.json cleared.
//   6. No ledger: digest.json {version: 1, generated_at, items: [{id, kind: 'overlap', title, needs: 'a bundle
//      decision', command: 'aof-tools overlap show', artifact}]}, no ledger call.
//   7. No person known: no wait, digest.json written, the log says "no person known: set AOFORGE_HUMAN".
//   8. A ledger failure: digest.json written too, digest-wait.json unchanged.
//   9. A live lock: exit 0 "a sweep is already running (pid N)"; a stale lock is taken over.
//  10. wrong-owner: across 2-5 the fake ledger never saw LG-777 in any argv; no `new`, no wait on a session, no gh
//      write, no inbox notice; no file in any fixture repo changed.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const sx = require('../__fixtures__/overlap-sweep-fixtures.cjs');
const wl = require('../__fixtures__/work-ledger-fixtures.cjs');
const ghClient = require('../gh-client.cjs');
const owners = require('./owners.cjs');
const sweep = require('./sweep.cjs');

const NOW = sx.FIXED_NOW;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TITLE = /^review: Overlap: \d+ conflicts?, \d+ opportunit(y|ies) \(aof-tools overlap show\)$/;

const file = (w, name) => path.join(w.overlapDir, name);
const readJson = (w, name) => (fs.existsSync(file(w, name)) ? JSON.parse(fs.readFileSync(file(w, name), 'utf8')) : null);
const verbs = (w) => w.fake.ledger.readCalls().filter((c) => !['version', 'footprint'].includes(c.argv[0]));
const run = (w, extra = {}) => sweep.runSweep({ home: w.home, env: w.env, now: NOW, ...extra });

/** A report the runner would return with no findings: what a quiet day looks like. */
const quiet = () => ({ conflicts: [], opportunities: [] });

describe('the daily sweep', () => {
  before(() => {
    owners._setPidCheck(() => true);
    ghClient._setSleep(() => {});
  });
  after(() => {
    owners._setPidCheck(null);
    ghClient._resetClient();
    sx.cleanup();
  });

  test('constants', () => {
    assert.equal(sweep.SWEEP_SESSION_NAME, 'overlap-sweep');
    assert.equal(sweep.SWEEP_BUDGET_MS, 300000);
  });

  test('1. no cwd: the registry, seen repos and live sessions\' cwds; the report saved outside every repo', () => {
    const w = sx.sweepWorld({ ledger: false });
    ghClient._setRunGh(w.fake.gh.run);
    const r = run(w);
    assert.equal(r.code, 0, r.stderr);
    const saved = readJson(w, 'sweep.json');
    assert.equal(saved.cwd, null);
    assert.deepEqual(saved.repos.map((x) => x.slug || x.name).sort(), ['gamma', 'o/alpha', 'o/beta']);
    assert.deepEqual(readJson(w, 'last.json'), saved);
    assert.match(fs.readFileSync(file(w, 'sweep.md'), 'utf8'), /^Overlap check, /);
  });

  test('2. a ledger and findings: one review wait on the person under the sweep\'s own identity, then its link', () => {
    const w = sx.sweepWorld();
    ghClient._setRunGh(w.fake.gh.run);
    const r = run(w);
    assert.equal(r.code, 0, r.stderr);
    const calls = verbs(w);
    assert.deepEqual(calls.map((c) => c.argv[0]), ['wait', 'update']);
    const [wait, link] = calls;
    assert.deepEqual(wait.argv.slice(0, 3), ['wait', '--on', 'mark-fixture']);
    assert.equal(wait.argv[3], '--title');
    assert.match(wait.argv[4], TITLE);
    assert.deepEqual(link.argv.slice(0, 4), ['update', 'LG-401', '--link', file(w, 'sweep.md')]);
    const id = readJson(w, 'sweep-session.json').session_id;
    assert.match(id, UUID);
    for (const c of calls) {
      assert.equal(c.env.AOFORGE_SESSION_NAME, 'overlap-sweep');
      assert.equal(c.env.AOFORGE_SESSION_ID, id);
      assert.equal(c.env.AOFORGE_HARNESS, 'term');
    }
    const dw = readJson(w, 'digest-wait.json');
    assert.deepEqual(Object.keys(dw).sort(), ['at', 'fingerprint', 'lg']);
    assert.equal(dw.lg, 'LG-401');
    assert.equal(dw.fingerprint, sweep.fingerprint(readJson(w, 'sweep.json')));
    assert.equal(readJson(w, 'digest.json'), null, 'the ledger reached: no to-do file');
  });

  test('3. the same fingerprint, the wait still recorded: no ledger call', () => {
    const w = sx.sweepWorld();
    ghClient._setRunGh(w.fake.gh.run);
    run(w);
    const before = verbs(w).length;
    const r = run(w);
    assert.equal(r.code, 0);
    assert.equal(verbs(w).length, before);
    assert.equal(readJson(w, 'sweep-session.json').session_id, verbs(w)[0].env.AOFORGE_SESSION_ID, 'one identity, kept');
  });

  test('4. a changed fingerprint: a new wait, the old one withdrawn as replaced', () => {
    const w = sx.sweepWorld();
    ghClient._setRunGh(w.fake.gh.run);
    run(w);
    const dw = readJson(w, 'digest-wait.json');
    fs.writeFileSync(file(w, 'digest-wait.json'), JSON.stringify({ ...dw, fingerprint: '0'.repeat(64) }));
    run(w);
    const calls = verbs(w).slice(2).map((c) => c.argv);
    assert.equal(calls[0][0], 'wait');
    assert.deepEqual(calls[1].slice(0, 4), ['update', 'LG-402', '--link', file(w, 'sweep.md')]);
    assert.deepEqual(calls[2].slice(0, 6), ['update', 'LG-401', '--state', 'withdrawn', '--reason', 'replaced by LG-402']);
    assert.equal(readJson(w, 'digest-wait.json').lg, 'LG-402');
  });

  test('5. nothing left: the previous wait withdrawn and digest-wait.json cleared', () => {
    const w = sx.sweepWorld();
    ghClient._setRunGh(w.fake.gh.run);
    run(w);
    const r = run(w, { deps: { findings: quiet } });
    assert.equal(r.code, 0, r.stderr);
    const last = verbs(w).at(-1).argv;
    assert.deepEqual(last.slice(0, 6), ['update', 'LG-401', '--state', 'withdrawn', '--reason', 'no overlaps left']);
    assert.equal(verbs(w).filter((c) => c.argv[0] === 'wait').length, 1, 'no new wait for nothing');
    assert.equal(readJson(w, 'digest-wait.json'), null);
  });

  test('6. no ledger: the to-do file the digest can read, and no ledger call', () => {
    const w = sx.sweepWorld({ ledger: false });
    ghClient._setRunGh(w.fake.gh.run);
    const r = run(w);
    assert.equal(r.code, 0);
    const d = readJson(w, 'digest.json');
    assert.equal(d.version, 1);
    assert.equal(d.generated_at, readJson(w, 'sweep.json').generated_at);
    assert.ok(d.items.length > 0);
    for (const it of d.items) {
      assert.deepEqual(Object.keys(it).sort(), ['artifact', 'command', 'id', 'kind', 'needs', 'title']);
      assert.match(it.id, /^o[vp]-[0-9a-f]{10}$/);
      assert.equal(it.kind, 'overlap');
      assert.equal(it.needs, 'a bundle decision');
      assert.equal(it.command, 'aof-tools overlap show');
      assert.equal(it.artifact, file(w, 'sweep.md'));
    }
    assert.equal(readJson(w, 'digest-wait.json'), null);
  });

  test('7. no person known: no wait, the to-do file, and the log says why', () => {
    const w = sx.sweepWorld({ human: null });
    ghClient._setRunGh(w.fake.gh.run);
    const r = run(w);
    assert.equal(r.code, 0);
    assert.deepEqual(verbs(w), []);
    assert.ok(readJson(w, 'digest.json').items.length > 0);
    assert.match(fs.readFileSync(path.join(w.overlapDir, 'logs', 'sweep.log'), 'utf8'), /no person known: set AOFORGE_HUMAN/);
  });

  test('8. a ledger failure keeps the findings: digest.json written, digest-wait.json unchanged', () => {
    const w = sx.sweepWorld({ waitAnswers: [wl.offline()] });
    ghClient._setRunGh(w.fake.gh.run);
    const r = run(w);
    assert.equal(r.code, 0);
    assert.ok(readJson(w, 'digest.json').items.length > 0);
    assert.equal(readJson(w, 'digest-wait.json'), null);
    assert.match(fs.readFileSync(path.join(w.overlapDir, 'logs', 'sweep.log'), 'utf8'), /ledger/);
  });

  test('9. one sweep at a time: a live lock is respected, a stale one taken over', () => {
    const w = sx.sweepWorld({ ledger: false });
    ghClient._setRunGh(w.fake.gh.run);
    fs.mkdirSync(w.overlapDir, { recursive: true });
    fs.writeFileSync(file(w, 'sweep.lock'), `${process.pid}\n`);
    const busy = run(w);
    assert.equal(busy.code, 0);
    assert.equal(busy.stdout.trim(), `a sweep is already running (pid ${process.pid})`);
    assert.equal(readJson(w, 'sweep.json'), null);

    const gone = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
    fs.writeFileSync(file(w, 'sweep.lock'), `${gone.stdout}\n`);
    const r = run(w);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(readJson(w, 'sweep.json'), 'the stale lock was taken over');
    assert.equal(fs.existsSync(file(w, 'sweep.lock')), false, 'released');
  });

  test('10. wrong-owner: never LG-777, no new item, no wait on a session, no gh write, no notice, no repo file', () => {
    const w = sx.sweepWorld();
    ghClient._setRunGh(w.fake.gh.run);
    const before = w.snapshotAll();
    run(w);
    run(w);
    const dw = readJson(w, 'digest-wait.json');
    fs.writeFileSync(file(w, 'digest-wait.json'), JSON.stringify({ ...dw, fingerprint: '0'.repeat(64) }));
    run(w);
    run(w, { deps: { findings: quiet } });
    const all = w.fake.ledger.readCalls();
    assert.ok(all.length > 0);
    assert.ok(all.every((c) => !c.argv.includes(sx.OTHER_WAIT)), 'LG-777 is b7\'s, never touched');
    assert.ok(!all.some((c) => c.argv[0] === 'new'));
    for (const c of all.filter((x) => x.argv[0] === 'wait')) assert.equal(c.argv[c.argv.indexOf('--on') + 1], 'mark-fixture');
    assert.equal(w.fake.gh.writes.length, 0);
    assert.equal(fs.existsSync(path.join(w.overlapDir, 'inbox')), false);
    assert.deepEqual(w.changedSince(before), []);
  });
});
