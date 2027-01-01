'use strict';

// approve.test.cjs (TRD 99-07) — `aof-tools overlap approve <id> --yes`: the inbox first, then the ledger, then the
// comments, only after Mark says yes.
//
// Test list (outermost first):
//   9. Without --yes: exit 1 "run it only after Mark says yes"; no notice, no ledger or gh call.
//  10. An unknown id, no saved report, a report 25 h old: exit 1 each, nothing written.
//  11. The one-pr conflict with no ledger: one notice per member unit under its own key (the PR from elsewhere with
//      worktree null), then one comment per member issue or PR (at most 6); the output lists each channel and "no
//      ledger: no ledger item"; exit 0.
//  12. With a ledger: ledger-batch -> new --type batch --repo o/alpha --title <text> --link <PR urls>; one-pr ->
//      wait --on <owner> --title <text> --for <owner PR url>; the fake ledger saw AOFORGE_HARNESS=term; the notices get
//      bundle.ledger.
//  13. The inbox cannot be written: exit 1, no ledger or gh call.
//  14. A comment fails: exit 1; approving again posts only that comment; the notices are unchanged.
//  15. Already approved: exit 0 "already approved", no call. An opportunity: notices for its plans' units, no ledger
//      item, no comment.
//  17. wrong-owner: --owner a5 on ov-batch exits 1 and writes nothing; ov-batch's notices are only under b7's and c1's
//      keys, none under a5's; the ledger wait goes only to the owner; no file in any fixture worktree changes.
//  18 (quick 66). A stacked pair with the same uncommitted file: a notice to each unit, one ledger wait on the lower
//      unit's owner (no batch), no comment without a PR or issue, and the text says what is uncommitted.

const fs = require('node:fs');
const path = require('node:path');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const af = require('../__fixtures__/overlap-approve-fixtures.cjs');
const ghClient = require('../gh-client.cjs');
const inbox = require('./inbox.cjs');
const cli = require('./overlap-cli.cjs');
const approve = require('./approve.cjs');
const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const sc = require('./score.cjs');
const rp = require('./report.cjs');

const NOW = af.FIXED_NOW;
const HOUR = 3600000;

function approveCli(w, argv, o = {}) {
  ghClient._setRunGh(w.fake.gh.run);
  return cli.runOverlapCli({ argv: ['approve', ...argv], cwd: w.cwd, home: w.home, env: o.env || w.env, now: o.now || NOW });
}
const ledgerVerbs = (w) => (w.fake.ledger ? w.fake.ledger.readCalls().filter((c) => c.argv[0] !== 'version') : []);
const journal = (w) => {
  const f = path.join(w.overlapDir, 'approvals.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const notices = (w) => af.noticeFiles(w).filter((f) => f.rel.endsWith('.json') && !f.rel.endsWith('key.json')).map((f) => f.json);
const unitOf = (w, key) => w.report.units.find((u) => u.key === key);

describe('aof-tools overlap approve', () => {
  before(() => ghClient._setSleep(() => {}));
  after(() => {
    ghClient._resetClient();
    af.cleanup();
  });

  test('constants', () => {
    assert.deepEqual([...approve.CHANNELS], ['inbox', 'ledger', 'comments']);
    assert.equal(approve.MAX_COMMENTS, 6);
    assert.equal(approve.REPORT_MAX_AGE_MS, 24 * HOUR);
  });

  test('9. without --yes nothing is created', () => {
    const w = af.approveWorld();
    const r = approveCli(w, [w.ids.onePr]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /run it only after Mark says yes/);
    assert.deepEqual(af.noticeFiles(w), []);
    assert.equal(w.fake.gh.calls.length, 0);
    assert.deepEqual(ledgerVerbs(w), []);
    assert.deepEqual(journal(w), []);
  });

  test('10. an unknown id, no saved report or a stale one: exit 1, nothing written', () => {
    const w = af.approveWorld();
    const unknown = approveCli(w, ['ov-0000000000', '--yes']);
    assert.equal(unknown.code, 1);
    assert.match(unknown.stderr, /no finding ov-0000000000 in the saved report/);
    const none = approveCli(w, [w.ids.onePr, '--yes'], { env: { ...w.env, AOFORGE_OVERLAP_DIR: path.join(w.base, 'overlap-empty') } });
    assert.equal(none.code, 1);
    assert.match(none.stderr, /no saved report: run aof-tools overlap/);
    const stale = approveCli(w, [w.ids.onePr, '--yes'], { now: new Date(Date.parse(NOW) + 25 * HOUR).toISOString() });
    assert.equal(stale.code, 1);
    assert.match(stale.stderr, /25 h old: run aof-tools overlap again/);
    assert.deepEqual(af.noticeFiles(w), []);
    assert.equal(w.fake.gh.calls.length, 0);
    assert.deepEqual(journal(w), []);
  });

  test('11. one-pr with no ledger: notices per member unit, then the comments', () => {
    const w = af.approveWorld({ ledger: false });
    const c = w.report.conflicts.find((x) => x.id === w.ids.onePr);
    const r = approveCli(w, [w.ids.onePr, '--yes']);
    assert.equal(r.code, 0, r.stderr);
    const ns = notices(w);
    assert.deepEqual(ns.map((n) => n.unit).sort(), [...c.units].sort());
    const wtA = ns.find((n) => n.unit === 'o/alpha#branch:feat/a-billing');
    assert.deepEqual(wtA.key, { repo: 'o/alpha', worktree: w.wt.a, branch: 'feat/a-billing' });
    const pr7 = ns.find((n) => n.unit === 'o/alpha#branch:fix/12-billing');
    assert.deepEqual(pr7.key, { repo: 'o/alpha', worktree: null, branch: 'fix/12-billing' }, 'PR 7 has no checkout here');
    for (const n of ns) {
      assert.deepEqual(inbox.validateNotice(n), { ok: true, errors: [] });
      assert.equal(n.bundle.vehicle, 'one-pr');
      assert.equal(n.bundle.ledger, null);
      assert.equal(n.owner.session, 'b7');
      assert.match(n.text, /Approved by the operator\.$/);
      assert.doesNotMatch(n.text, /Proposed/);
    }
    const posted = w.fake.gh.writes.map((x) => `${x.kind} ${x.number}`).sort();
    assert.deepEqual(posted, ['issue 12', 'pr 7']);
    assert.ok(w.fake.gh.writes.every((x) => x.repo === 'o/alpha' && /Approved by the operator\./.test(x.body)));
    assert.match(r.stdout, /^ {2}inbox +ok/m);
    assert.match(r.stdout, /no ledger: no ledger item/);
    assert.match(r.stdout, /^ {2}comments +ok +2 of 2 posted/m);
    assert.equal(journal(w).length, 1);
  });

  test('12. with a ledger: a batch for two PRs, a wait on the owner otherwise, written as harness term', () => {
    const w = af.approveWorld();
    const batch = approveCli(w, [w.ids.batch, '--yes']);
    assert.equal(batch.code, 0, batch.stderr);
    const one = approveCli(w, [w.ids.onePr, '--yes']);
    assert.equal(one.code, 0, one.stderr);
    const calls = ledgerVerbs(w);
    assert.deepEqual(calls.map((x) => x.argv[0]), ['new', 'wait']);
    const [nb, wait] = calls;
    const bText = notices(w).find((n) => n.finding_id === w.ids.batch).text;
    assert.deepEqual(nb.argv, ['new', '--type', 'batch', '--repo', 'o/alpha', '--title', bText,
      '--link', 'https://github.com/o/alpha/pull/10', '--link', 'https://github.com/o/alpha/pull/11', '--json']);
    const oText = notices(w).find((n) => n.finding_id === w.ids.onePr).text;
    assert.deepEqual(wait.argv, ['wait', '--on', 'b7', '--title', oText, '--for', 'https://github.com/o/alpha/pull/7', '--json']);
    assert.deepEqual(calls.map((x) => x.env.AOFORGE_HARNESS), ['term', 'term']);
    for (const n of notices(w)) assert.equal(n.bundle.ledger, n.finding_id === w.ids.batch ? 'LG-301' : 'LG-302');
    assert.match(one.stdout, /^ {2}ledger +ok +wait LG-302 on b7/m);
  });

  test('13. no inbox, no other channel', () => {
    const w = af.approveWorld();
    fs.rmSync(w.inboxDir, { recursive: true, force: true });
    fs.writeFileSync(w.inboxDir, 'not a directory\n');
    const r = approveCli(w, [w.ids.onePr, '--yes']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /inbox/);
    assert.equal(w.fake.gh.calls.length, 0);
    assert.deepEqual(w.fake.ledger.readCalls(), []);
  });

  test('14. a failed comment is retried alone on the next approve; the notices stay as they are', () => {
    const w = af.approveWorld({ ghWrites: (t) => t.kind === 'pr' && t.number === 7 });
    const first = approveCli(w, [w.ids.onePr, '--yes']);
    assert.equal(first.code, 1);
    assert.match(first.stdout, /^ {2}comments +failed +1 of 2: o\/alpha#7/m);
    const failed = journal(w)[0].steps.filter((s) => !s.ok);
    assert.deepEqual(failed.map((s) => [s.channel, s.target.number]), [['comments', 7]]);
    const before = JSON.stringify(af.noticeFiles(w));
    w.fake.gh.setWrites('ok');
    const second = approveCli(w, [w.ids.onePr, '--yes']);
    assert.equal(second.code, 0, second.stdout + second.stderr);
    assert.deepEqual(w.fake.gh.writes.map((x) => `${x.kind} ${x.number}`), ['issue 12', 'pr 7']);
    assert.equal(ledgerVerbs(w).filter((c) => c.argv[0] === 'wait').length, 1, 'the ledger step is not run twice');
    assert.equal(JSON.stringify(af.noticeFiles(w)), before);
  });

  test('15. already approved is a no-op; an opportunity tells its plans\' units', () => {
    const w = af.approveWorld();
    assert.equal(approveCli(w, [w.ids.sequence, '--yes']).code, 0);
    const gh = w.fake.gh.calls.length;
    const led = ledgerVerbs(w).length;
    const again = approveCli(w, [w.ids.sequence, '--yes']);
    assert.equal(again.code, 0);
    assert.match(again.stdout, /already approved/);
    assert.equal(w.fake.gh.calls.length, gh);
    assert.equal(ledgerVerbs(w).length, led);

    const o = w.report.opportunities.find((x) => x.id === w.ids.opportunity);
    const r = approveCli(w, [w.ids.opportunity, '--yes']);
    assert.equal(r.code, 0, r.stderr);
    const ns = notices(w).filter((n) => n.finding_id === o.id);
    assert.deepEqual(ns.map((n) => n.unit).sort(), [...o.members].sort());
    for (const n of ns) {
      const u = unitOf(w, n.unit);
      assert.deepEqual(n.key, inbox.keyOf({ repo: u.repo, worktree: u.root, branch: u.branch }));
      assert.equal(n.bundle.vehicle, 'plan');
    }
    assert.equal(ledgerVerbs(w).length, led, 'no ledger item for an opportunity');
    assert.equal(w.fake.gh.calls.length, gh, 'plans have no issue or PR to comment on');
  });

  test('17. wrong-owner: the owner must own a member; notices only under the members\' keys; the wait only to the owner', () => {
    const w = af.approveWorld();
    const before = w.snapshotAll();
    const refused = approveCli(w, [w.ids.batch, '--yes', '--owner', 'a5']);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /a5 owns none of .*'s units/);
    assert.deepEqual(af.noticeFiles(w), []);

    assert.equal(approveCli(w, [w.ids.batch, '--yes']).code, 0);
    const hashes = new Set(af.noticeFiles(w).map((f) => f.rel.split(path.sep)[0]));
    const b7 = inbox.keyHash(inbox.keyOf({ repo: 'o/alpha', worktree: w.wt.b, branch: 'fix/193-dashboard' }));
    const c1 = inbox.keyHash(inbox.keyOf({ repo: 'o/alpha', worktree: null, branch: 'feat/c1-tiles' }));
    assert.deepEqual([...hashes].sort(), [b7, c1].sort());
    for (const k of inbox.keyForCheckout(w.wt.a).keys) assert.ok(!hashes.has(inbox.keyHash(k)), 'nothing under a5\'s keys');

    assert.equal(approveCli(w, [w.ids.onePr, '--yes', '--owner', 'b7']).code, 0);
    const waits = ledgerVerbs(w).filter((c) => c.argv[0] === 'wait');
    assert.deepEqual(waits.map((c) => c.argv[c.argv.indexOf('--on') + 1]), ['b7']);
    assert.deepEqual(w.changedSince(before), [], 'no file in any repo or worktree changed');
  });

  test('18. a stacked pair with the same uncommitted file: notices to both, a wait on the lower one\'s owner', () => {
    const w = af.approveWorld();
    const H = { low: '1'.repeat(40), up: '2'.repeat(40) };
    const wt = (branch, root, head, name) => ux.unit({ branch, root, head, files: ['web/app.js'], dirty_files: ['web/app.js'], owner: { name } });
    const units = [wt('feat/stack-low', w.wt.b, H.low, 'b7'), wt('feat/stack-up', w.wt.a, H.up, 'a5')];
    const found = sc.findings(units, { ancestry: { 'o/alpha': { [H.low]: [H.low], [H.up]: [H.low, H.up] } }, ledger: { configured: true } });
    fs.writeFileSync(path.join(w.overlapDir, 'last.json'), rp.toJson({ ...w.report, generated_at: NOW, units, conflicts: found.conflicts, opportunities: [], stacks: found.stacks }));

    const r = approveCli(w, [found.conflicts[0].id, '--yes']);
    assert.equal(r.code, 0, r.stderr);
    const ns = notices(w);
    assert.deepEqual(ns.map((n) => n.unit).sort(), units.map((u) => u.key));
    for (const n of ns) {
      assert.deepEqual(inbox.validateNotice(n), { ok: true, errors: [] });
      assert.equal(n.bundle.vehicle, 'sequence');
      assert.match(n.text, /both have uncommitted changes to web\/app\.js\. Bundle: sequence, b7 lands first\. Approved by [^.]+\.$/);
    }
    const calls = ledgerVerbs(w);
    assert.deepEqual(calls.map((x) => x.argv[0]), ['wait']);
    assert.equal(calls[0].argv[calls[0].argv.indexOf('--on') + 1], 'b7');
    assert.deepEqual(w.fake.gh.writes, []);
    assert.match(r.stdout, /^ {2}comments +ok +none to post/m);
  });
});
