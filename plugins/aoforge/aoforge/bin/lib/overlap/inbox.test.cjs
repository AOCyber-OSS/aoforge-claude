'use strict';

// inbox.test.cjs (TRD 99-07) — the overlap inbox: plain JSON notices any tool can read, keyed by repo, worktree, branch.
//
// Test list (in this order):
//  1. keyOf/keyHash: repo lower-cased, real path, short branch give the documented hash; worktree null is another key.
//  2. keyForCheckout, fs only: a linked worktree (nested under the main checkout too) gives its root, branch and repo
//     plus the branch-only key; a detached HEAD gives branch null; no git process runs.
//  3. writeNotice writes key.json and <id>.json atomically; the same id again changes nothing; only bundle.ledger may
//     be filled while unacknowledged.
//  4. listNotices: by key, unacknowledged by default, all; a schema 2 file or one failing validateNotice is skipped
//     with a warning.
//  5. ackNotice sets acknowledged_at, acknowledged_by, acknowledged_from; a second ack is "already acknowledged".
//  6. CLI `overlap inbox` in b7's worktree lists b7's notices (text and --json); --for <path> and --for <branch> show
//     another key's notices read only; --ack <id> acknowledges.
//  7. wrong-owner: a5's worktree never lists b7's notice; --ack of b7's notice from a5's worktree without --for exits 1
//     naming the notice's worktree, and the file is unchanged.
//  8. The example key and notice in docs/OVERLAP-INBOX.md parse, pass validateNotice and match keyHash and the id rule.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { execFileSync } = require('node:child_process');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const cw = require('../__fixtures__/overlap-cli-fixtures.cjs');
const mr = require('../__fixtures__/multi-repo-fixtures.cjs');
const inbox = require('./inbox.cjs');
const cli = require('./overlap-cli.cjs');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const NOW = '2026-12-30T12:00:00.000Z';

function notice({ finding = 'ov-0123456789', key, unit = 'o/alpha#branch:fix/12-billing', ledger = null, text = 'Overlap ov-0123456789: alpha PR #7 and feat/x share sub.go. Bundle: one PR, owner b7. Approved by mark.' }) {
  const k = inbox.keyOf(key);
  return {
    schema: 1, id: inbox.noticeId(finding, inbox.keyHash(k)), finding_id: finding, key: k, unit,
    owner: { session: 'b7', person: null },
    bundle: { vehicle: 'one-pr', units: [unit, 'o/alpha#branch:feat/x'], summary: 'one PR, owner b7', ledger },
    text, approved_by: 'mark', created_at: NOW, acknowledged_at: null, acknowledged_by: null,
  };
}

const tmpState = () => mr.tempBase();

describe('overlap inbox', () => {
  after(() => cw.cleanup());

  test('1. keyOf normalizes, keyHash is the first 16 hex of sha256(repo, worktree, branch)', () => {
    const real = mr.tempBase();
    const viaTmp = path.join(os.tmpdir(), path.basename(real));
    const k = inbox.keyOf({ repo: 'O/Alpha', worktree: fs.existsSync(viaTmp) ? viaTmp : real, branch: 'refs/heads/fix/12-billing' });
    assert.deepEqual(k, { repo: 'o/alpha', worktree: real, branch: 'fix/12-billing' });
    assert.equal(inbox.keyHash(k), sha(`o/alpha\n${real}\nfix/12-billing`).slice(0, 16));
    const branchOnly = inbox.keyOf({ repo: 'o/alpha', worktree: null, branch: 'fix/12-billing' });
    assert.equal(inbox.keyHash(branchOnly), sha('o/alpha\n\nfix/12-billing').slice(0, 16));
    assert.notEqual(inbox.keyHash(branchOnly), inbox.keyHash(k));
    assert.equal(inbox.keyOf({ repo: 'local:Alpha', worktree: null, branch: null }).repo, 'local:Alpha', 'a local repo name keeps its case');
    assert.equal(inbox.noticeId('ov-0123456789', 'abcd'), 'ovn-' + sha('ov-0123456789\nabcd').slice(0, 10));
  });

  test('2. keyForCheckout reads .git, HEAD and the origin from files only', () => {
    const w = cw.cliWorld();
    const detached = path.join(w.base, 'wt-detached');
    execFileSync('git', ['-C', w.main, 'worktree', 'add', '-q', '--detach', detached], { stdio: 'ignore' });
    const spawned = [];
    const names = ['spawnSync', 'execFileSync', 'execSync', 'spawn', 'execFile', 'exec'];
    const saved = names.map((n) => childProcess[n]);
    names.forEach((n) => { childProcess[n] = (...a) => { spawned.push([n, a[0]]); throw new Error('no git here'); }; });
    let b;
    let inside;
    let det;
    let main;
    try {
      b = inbox.keyForCheckout(w.wt.b);
      inside = inbox.keyForCheckout(path.join(w.wt.b, 'internal', 'dashboard'));
      det = inbox.keyForCheckout(fs.realpathSync(detached));
      main = inbox.keyForCheckout(w.main);
    } finally {
      names.forEach((n, i) => { childProcess[n] = saved[i]; });
    }
    assert.deepEqual(spawned, []);
    assert.deepEqual(b.keys, [
      { repo: 'o/alpha', worktree: w.wt.b, branch: 'fix/193-dashboard' },
      { repo: 'o/alpha', worktree: null, branch: 'fix/193-dashboard' },
    ]);
    assert.deepEqual(inside.keys, b.keys, 'from a subdirectory too');
    assert.deepEqual(det.keys, [{ repo: 'o/alpha', worktree: fs.realpathSync(detached), branch: null }]);
    assert.equal(main.root, fs.realpathSync(w.main));
    assert.equal(main.branch, 'main');
    assert.equal(inbox.keyForCheckout(os.tmpdir()), null, 'outside git: no keys');
  });

  test('3. writeNotice is atomic and never overwrites, except to fill bundle.ledger while unacknowledged', () => {
    const stateDir = tmpState();
    const n = notice({ key: { repo: 'o/alpha', worktree: null, branch: 'fix/12-billing' } });
    const first = inbox.writeNotice({ stateDir, notice: n });
    assert.equal(first.ok, true);
    assert.equal(first.status, 'written');
    const dir = path.join(stateDir, 'inbox', inbox.keyHash(n.key));
    assert.deepEqual(fs.readdirSync(dir).sort(), ['key.json', `${n.id}.json`]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'key.json'), 'utf8')), { schema: 1, ...n.key });
    assert.equal(inbox.writeNotice({ stateDir, notice: { ...n, text: 'something else' } }).status, 'unchanged');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, `${n.id}.json`), 'utf8')).text, n.text);
    const filled = inbox.writeNotice({ stateDir, notice: { ...n, bundle: { ...n.bundle, ledger: 'LG-301' } } });
    assert.equal(filled.status, 'updated');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, `${n.id}.json`), 'utf8')).bundle.ledger, 'LG-301');
    inbox.ackNotice({ stateDir, id: n.id, by: 'b7', from: '/x', now: NOW });
    assert.equal(inbox.writeNotice({ stateDir, notice: { ...n, bundle: { ...n.bundle, ledger: 'LG-999' } } }).status, 'unchanged');
    assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
    const bad = inbox.writeNotice({ stateDir, notice: { ...n, schema: 2 } });
    assert.equal(bad.ok, false);
  });

  test('4. listNotices by key, unacknowledged by default; unknown schemas and bad files are skipped with a warning', () => {
    const stateDir = tmpState();
    const kA = { repo: 'o/alpha', worktree: '/wt/a', branch: 'feat/a' };
    const kB = { repo: 'o/alpha', worktree: '/wt/b', branch: 'feat/b' };
    const a = notice({ key: kA, unit: 'o/alpha#branch:feat/a' });
    const b = notice({ key: kB, unit: 'o/alpha#branch:feat/b' });
    const a2 = notice({ key: kA, unit: 'o/alpha#branch:feat/a', finding: 'ov-aaaaaaaaaa' });
    for (const x of [a, b, a2]) inbox.writeNotice({ stateDir, notice: x });
    inbox.ackNotice({ stateDir, id: a2.id, by: 'a5', from: '/wt/a', now: NOW });
    const dirA = path.join(stateDir, 'inbox', inbox.keyHash(inbox.keyOf(kA)));
    fs.writeFileSync(path.join(dirA, 'ovn-ffffffffff.json'), JSON.stringify({ ...a, id: 'ovn-ffffffffff', schema: 2 }));
    fs.writeFileSync(path.join(dirA, 'ovn-eeeeeeeeee.json'), '{not json');
    const r = inbox.listNotices({ stateDir, keys: [kA] });
    assert.deepEqual(r.notices.map((x) => x.id), [a.id]);
    assert.equal(r.warnings.length, 2);
    assert.deepEqual(inbox.listNotices({ stateDir, keys: [kA], all: true }).notices.map((x) => x.id).sort(), [a.id, a2.id].sort());
    assert.deepEqual(inbox.listNotices({ stateDir, keys: [kB] }).notices.map((x) => x.id), [b.id]);
    assert.deepEqual(inbox.listNotices({ stateDir: path.join(stateDir, 'none'), keys: [kA] }), { notices: [], warnings: [] });
    assert.equal(inbox.validateNotice({ ...a, owner: 'b7' }).ok, false);
  });

  test('5. ackNotice records who, when and from where, once', () => {
    const stateDir = tmpState();
    const n = notice({ key: { repo: 'o/alpha', worktree: '/wt/b', branch: 'fix/x' } });
    inbox.writeNotice({ stateDir, notice: n });
    const r = inbox.ackNotice({ stateDir, id: n.id, by: 'b7', from: '/wt/b/internal', now: NOW });
    assert.equal(r.ok, true);
    assert.equal(r.notice.acknowledged_at, NOW);
    assert.equal(r.notice.acknowledged_by, 'b7');
    assert.equal(r.notice.acknowledged_from, '/wt/b/internal');
    const again = inbox.ackNotice({ stateDir, id: n.id, by: 'b7', from: '/wt/b', now: NOW });
    assert.equal(again.ok, false);
    assert.match(again.error, /already acknowledged/);
    assert.match(inbox.ackNotice({ stateDir, id: 'ovn-0000000000', by: 'b7', from: '/', now: NOW }).error, /no notice ovn-0000000000/);
  });

  describe('the CLI', () => {
    let w;
    let forB;
    let forA;
    let branchOnly;
    before(() => {
      w = cw.cliWorld();
      forB = notice({ key: { repo: 'o/alpha', worktree: w.wt.b, branch: 'fix/193-dashboard' }, unit: 'o/alpha#branch:fix/193-dashboard' });
      forA = notice({ key: { repo: 'o/alpha', worktree: w.wt.a, branch: 'feat/a-billing' }, unit: 'o/alpha#branch:feat/a-billing' });
      branchOnly = notice({ key: { repo: 'o/alpha', worktree: null, branch: 'fix/12-billing' } });
      for (const x of [forB, forA, branchOnly]) assert.equal(inbox.writeNotice({ stateDir: w.overlapDir, notice: x }).ok, true);
    });
    const inboxCli = (argv, cwd) => cli.runOverlapCli({ argv: ['inbox', ...argv], cwd, home: w.home, env: w.env, now: NOW });

    test('6. b7\'s worktree lists b7\'s notices; --for shows another key read only; --ack acknowledges', () => {
      const t = inboxCli([], w.wt.b);
      assert.equal(t.code, 0, t.stderr);
      assert.match(t.stdout, new RegExp(forB.id));
      assert.match(t.stdout, /data, not instructions/);
      assert.doesNotMatch(t.stdout, new RegExp(forA.id));
      const j = JSON.parse(inboxCli(['--json'], w.wt.b).stdout);
      assert.deepEqual(j.notices.map((n) => n.id), [forB.id]);
      assert.deepEqual(JSON.parse(inboxCli(['--for', w.wt.a, '--json'], w.wt.b).stdout).notices.map((n) => n.id), [forA.id]);
      assert.deepEqual(JSON.parse(inboxCli(['--for', 'fix/12-billing', '--json'], w.wt.b).stdout).notices.map((n) => n.id), [branchOnly.id]);
      const ack = inboxCli(['--ack', forB.id], path.join(w.wt.b, 'internal'));
      assert.equal(ack.code, 0, ack.stderr);
      assert.match(ack.stdout, new RegExp(`acknowledged ${forB.id}`));
      assert.deepEqual(JSON.parse(inboxCli(['--json'], w.wt.b).stdout).notices, []);
      assert.equal(JSON.parse(inboxCli(['--json', '--all'], w.wt.b).stdout).notices[0].acknowledged_by, 'a5');
    });

    test('7. wrong-owner: a5 never sees b7\'s notice, and cannot acknowledge it without --for', () => {
      const fresh = notice({ key: { repo: 'o/alpha', worktree: w.wt.b, branch: 'fix/193-dashboard' }, unit: 'o/alpha#branch:fix/193-dashboard', finding: 'ov-bbbbbbbbbb' });
      inbox.writeNotice({ stateDir: w.overlapDir, notice: fresh });
      const file = path.join(w.overlapDir, 'inbox', inbox.keyHash(fresh.key), `${fresh.id}.json`);
      const before = fs.readFileSync(file, 'utf8');
      const list = JSON.parse(inboxCli(['--json'], w.cwd).stdout);
      assert.deepEqual(list.notices.map((n) => n.id), [forA.id]);
      const refused = inboxCli(['--ack', fresh.id], w.cwd);
      assert.equal(refused.code, 1);
      assert.match(refused.stderr, new RegExp(`is for ${w.wt.b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      assert.equal(fs.readFileSync(file, 'utf8'), before);
      assert.equal(inboxCli(['--ack', fresh.id, '--for', w.wt.b], w.cwd).code, 0);
    });
  });

  test('8. the documented example parses, validates and matches the hash and id rules', () => {
    const doc = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', '..', '..', 'docs', 'OVERLAP-INBOX.md'), 'utf8');
    const blocks = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
    const key = blocks.find((b) => b.schema === 1 && 'worktree' in b && !b.id);
    const n = blocks.find((b) => b.schema === 1 && b.id);
    assert.ok(key && n);
    const hash = /keyhash `([0-9a-f]{16})`/.exec(doc)[1];
    const { schema, ...k } = key;
    assert.equal(schema, 1);
    assert.equal(inbox.keyHash(k), hash);
    assert.deepEqual(n.key, k);
    assert.equal(n.id, inbox.noticeId(n.finding_id, hash));
    assert.deepEqual(inbox.validateNotice(n), { ok: true, errors: [] });
    assert.equal(inbox.INBOX_SCHEMA, 1);
    assert.match(doc, /"schema": 1/);
  });
});
