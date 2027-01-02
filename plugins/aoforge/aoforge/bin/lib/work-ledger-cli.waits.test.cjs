'use strict';

/**
 * Tests for `aof-tools ledger wait`, `resolve` and the wait reads (TRD 83-07, WLC-02), spawned against 83-01's fake
 * aoforge-ledger answering with 83-07's wait fixtures (core 04-02 shapes). The session is a1 (AOFORGE_SESSION_ID A1)
 * unless a row says otherwise. Core decides every refusal; the client forwards, prints and passes the exit code on.
 *
 * Since quick 68 (#204) ending a wait on a person needs a prompt the person typed since it opened: the rows that end
 * LG-31 record one first (`typedSince`); the refusals themselves are work-ledger-cli.person-wait.test.cjs.
 *
 * Test list (spawned):
 *  1. `wait --on mark --for LG-12 --scope 'prod LG-12' --title 'prod go'` → argv `wait --on mark --for LG-12 --scope
 *     prod LG-12 --title prod go --json` (scope and title one value each), identity a1; stdout `LG-31 waits on mark for
 *     LG-12 (prod LG-12), owned by a1 (mark)`; exit 0.
 *  2. `--option a --option b` and `--repo AOCyberAI/aoid` forwarded in order; `; answers: a, b`; no `--title` → the call
 *     is made and core's usage (exit 2) is shown, not a client check.
 *  3. `wait --on nobody --title x` → invalid-reference: exit 3, core's message, `Nothing was written.`
 *  4. `resolve LG-31 --reason 'Mark said go in person' --answer b` → argv `update LG-31 --state resolved --reason Mark
 *     said go in person --answer b --json`; core's change line; exit 0.
 *  5. A scoped wait: resolve answered approval-missing → exit 3, core's message, what core looked at, `Nothing was
 *     written.`; one call.
 *  6. Wrong-session isolation: b7 resolving a1's wait → not-owner naming a1, `this session is b7.`, `Nothing was
 *     written.`; exactly one update call, with b7's identity; no retry.
 *  7. `--answer c` → bad-transition, core's message; a missing reason → core's bad-transition with the reason hint (the
 *     client never checks --reason itself).
 *  8. `update LG-31 --state withdrawn --reason 'no longer needed'` forwarded unchanged; `update --answer` forwarded too
 *     (core's update flag).
 *  9. `list --type wait --on mark --state open` → argv `list --type wait --on mark --state open --json`; two wait lines;
 *     no identity needed.
 * 10. `show LG-31` of a resolved wait → on, for, scope, options, answer and evidence lines.
 * 11. `board` with core's `## Waiting on people` → printed verbatim.
 * 12. A binary without waits (no `wait` command, no `--answer`) → core's usage, exit 2, and `this aoforge-ledger has
 *     no waits (contract 1.3): aof-tools ledger install`; a ledger below 1.3 → contract-too-old, core's message, exit 3.
 * 13. `ledger --help` lists wait and resolve; `wait --bogus` → exit 1, nothing spawned.
 *
 * Hermetic: every fake lives under os.tmpdir() (TMPDIR points at a scratch dir), HOME is the fake's, the caller's
 * ledger and session variables are dropped; no real aoforge-ledger, no GitHub.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');
const afx = require('./__fixtures__/work-ledger-attention-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const A1 = wx.waitSession('a1').session_id;
const B7 = fx.session('b7').session_id;

let fakes = [];
const install = (scenario) => {
  const fake = fx.installFakeLedger({ scenario });
  fakes.push(fake);
  return fake;
};
afterEach(() => {
  for (const f of fakes) f.cleanup();
  fakes = [];
});

/** Runs `aof-tools ledger <args>` as session `id` (default a1; null for none). */
function ledger(fake, args, { id = A1, env } = {}) {
  const e = env || fake.env(id ? { AOFORGE_SESSION_ID: id } : {});
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], { cwd: fake.root, encoding: 'utf8', env: e, timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** Session `id` opened wait LG-31 on its person at t0, and the person has typed since (#204). */
const typedSince = (fake, id = A1) => afx.journalWith(id, [afx.explicitOp({ on: 'person' }), afx.personPromptOp()],
  { dir: path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger') });

const argvs = (fake) => fake.readCalls().map((c) => c.argv);
const verbCalls = (fake) => fake.readCalls().filter((c) => c.argv[0] !== 'version');

describe('aof-tools ledger wait and resolve: spawned against the fake aoforge-ledger', () => {
  it('1. wait creates and claims the wait in one call and says who it waits on and who owns it', () => {
    const fake = install({ wait: wx.okWait() });
    const r = ledger(fake, ['wait', '--on', 'mark', '--for', 'LG-12', '--scope', 'prod LG-12', '--title', 'prod go']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'LG-31 waits on mark for LG-12 (prod LG-12), owned by a1 (mark)\n');
    const calls = verbCalls(fake);
    assert.deepEqual(calls.map((c) => c.argv), [['wait', '--on', 'mark', '--for', 'LG-12', '--scope', 'prod LG-12', '--title', 'prod go', '--json']]);
    assert.equal(calls[0].env.AOFORGE_SESSION_ID, A1);
    assert.equal(calls[0].env.AOFORGE_SESSION_NAME, 'a1');
  });

  it('2. options and repo are forwarded in order; a missing title is core\'s usage error, not the client\'s', () => {
    const view = wx.waitView({ scope: undefined, for: undefined, repo: 'AOCyberAI/aoid', options: ['a', 'b'] });
    const fake = install({ wait: [wx.okWait(view), fx.usage('wait: --title is required: what you wait for')] });
    const r = ledger(fake, ['wait', '--on', 'mark', '--title', 'pick one', '--option', 'a', '--option', 'b', '--repo', 'AOCyberAI/aoid']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'LG-31 waits on mark, owned by a1 (mark); answers: a, b\n');
    const noTitle = ledger(fake, ['wait', '--on', 'mark']);
    assert.equal(noTitle.status, 2);
    assert.equal(noTitle.stderr, 'usage: wait: --title is required: what you wait for\n');
    assert.deepEqual(verbCalls(fake).map((c) => c.argv), [
      ['wait', '--on', 'mark', '--title', 'pick one', '--option', 'a', '--option', 'b', '--repo', 'AOCyberAI/aoid', '--json'],
      ['wait', '--on', 'mark', '--json'],
    ]);
  });

  it('3. a wait on someone the ledger does not know is refused, and nothing is written', () => {
    const fake = install({ wait: wx.invalidReference('nobody') });
    const r = ledger(fake, ['wait', '--on', 'nobody', '--title', 'x']);
    assert.equal(r.status, 3);
    const lines = r.stdout.trimEnd().split('\n');
    assert.match(lines[0], /^refused \(invalid-reference\): nobody is not a handle in the manifest's humans/);
    assert.equal(lines.at(-1), 'Nothing was written.');
  });

  it('4. resolve is core\'s update to resolved, with the reason and the answer as typed', () => {
    const fake = install({ update: wx.okResolve(wx.waitView({ scope: undefined, options: ['a', 'b'] }), 'b') });
    typedSince(fake);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', 'Mark said go in person', '--answer', 'b']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'LG-31: open → resolved (answer b)\n');
    assert.deepEqual(verbCalls(fake).map((c) => c.argv),
      [['update', 'LG-31', '--state', 'resolved', '--reason', 'Mark said go in person', '--answer', 'b', '--json']]);
  });

  it('5. a scoped wait is not resolved by hand: core\'s approval-missing, what it looked at, nothing written', () => {
    const url = 'https://github.com/AOCyberAI/aoforge-ledger/issues/12#issuecomment-1';
    const fake = install({ update: wx.approvalMissing({ found: [{ url, login: 'dev-one', why: 'not-approver' }] }) });
    typedSince(fake);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', 'Mark said yes']);
    assert.equal(r.status, 3);
    const lines = r.stdout.trimEnd().split('\n');
    assert.match(lines[0], /^refused \(approval-missing\): LG-31 waits for the approval of "prod LG-12"/);
    assert.deepEqual(lines.slice(1), [
      'no verified approval of "prod LG-12" on GitHub; looked at:',
      `  ${url} (dev-one): not-approver`,
      'Nothing was written.',
    ]);
    assert.equal(verbCalls(fake).length, 1);
  });

  it('6. another session cannot resolve a1\'s wait: refused once, naming a1, nothing written', () => {
    const fake = install({ update: fx.refusal('not-owner', { key: 'LG-31', owner: wx.waitSession('a1'), caller: fx.session('b7') }) });
    typedSince(fake, B7);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', 'done'], { id: B7 });
    assert.equal(r.status, 3);
    const lines = r.stdout.trimEnd().split('\n');
    assert.equal(lines[0], 'refused (not-owner): LG-31 is held by a1');
    assert.ok(lines.includes('this session is b7.'), r.stdout);
    assert.equal(lines.at(-1), 'Nothing was written.');
    const calls = verbCalls(fake);
    assert.equal(calls.length, 1, 'no retry');
    assert.equal(calls[0].env.AOFORGE_SESSION_ID, B7);
    assert.equal(calls[0].env.AOFORGE_SESSION_NAME, 'b7');
  });

  it('7. an answer outside the options and a missing reason are core\'s bad-transition', () => {
    const fake = install({
      update: [
        fx.refusal('bad-transition', { key: 'LG-31', caller: wx.waitSession('a1'), need: undefined, message: 'LG-31: answer "c" is not one of the wait\'s options (a, b)' }),
        fx.refusal('bad-transition', { key: 'LG-31', caller: wx.waitSession('a1'), need: 'reason', message: 'LG-31: open → resolved needs a reason' }),
      ],
    });
    typedSince(fake);
    const c = ledger(fake, ['resolve', 'LG-31', '--reason', 'x', '--answer', 'c']);
    assert.equal(c.status, 3);
    assert.match(c.stdout, /^refused \(bad-transition\): LG-31: answer "c" is not one of the wait's options \(a, b\)\n/);
    const noReason = ledger(fake, ['resolve', 'LG-31']);
    assert.equal(noReason.status, 3);
    assert.match(noReason.stdout, /this change needs a reason: add --reason "<why>"/);
    assert.deepEqual(verbCalls(fake).map((x) => x.argv), [
      ['update', 'LG-31', '--state', 'resolved', '--reason', 'x', '--answer', 'c', '--json'],
      ['update', 'LG-31', '--state', 'resolved', '--json'],
    ]);
  });

  it('8. withdrawing or expiring a wait is a plain update, forwarded unchanged', () => {
    const withdrawn = { code: 0, json: { ok: true, item: wx.waitView({ state: 'withdrawn' }), events: ['state'], changes: ['LG-31: open → withdrawn'], unchanged: [] } };
    const fake = install({ update: [withdrawn, wx.okResolve(wx.waitView({ scope: undefined, options: ['a', 'b'] }), 'a')] });
    typedSince(fake);
    const r = ledger(fake, ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'no longer needed']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'LG-31: open → withdrawn\n');
    typedSince(fake);
    const a = ledger(fake, ['update', 'LG-31', '--state', 'resolved', '--reason', 'r', '--answer', 'a']);
    assert.equal(a.status, 0, a.stderr);
    assert.deepEqual(verbCalls(fake).map((x) => x.argv), [
      ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'no longer needed', '--json'],
      ['update', 'LG-31', '--state', 'resolved', '--reason', 'r', '--answer', 'a', '--json'],
    ]);
  });

  it('9. list --type wait --on mark reads every open wait on mark with no session identity', () => {
    const fake = install({ list: wx.okWaitList([wx.waitView(), wx.waitView({ id: 'LG-32', title: 'pick a date', scope: undefined, owner: fx.session('b7') })]) });
    const r = ledger(fake, ['list', '--type', 'wait', '--on', 'mark', '--state', 'open'], { id: null });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, [
      'LG-31 [wait open] AOCyberAI/aodex — prod go → mark, for LG-12 (prod LG-12) (a1)',
      'LG-32 [wait open] AOCyberAI/aodex — pick a date → mark, for LG-12 (b7)',
      '',
    ].join('\n'));
    assert.deepEqual(argvs(fake), [['version', '--json'], ['list', '--type', 'wait', '--on', 'mark', '--state', 'open', '--json']]);
  });

  it('10. show of a resolved wait prints its party, what it is for, its scope, options, answer and evidence', () => {
    const evidence = { channel: 'github-comment', url: 'https://github.com/AOCyberAI/aoforge-ledger/issues/12#issuecomment-9', approver: 'mark', login: 'mark-aocyber' };
    const it = wx.okResolve(wx.waitView({ options: ['a', 'b'], evidence }), 'b').json.item;
    const fake = install({ show: fx.okShow(it, []) });
    const r = ledger(fake, ['show', 'LG-31'], { id: null });
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trimEnd().split('\n');
    for (const line of [
      'on: mark',
      'for: LG-12',
      'scope: prod LG-12',
      'options: a, b',
      'answer: b',
      `evidence: ${evidence.url} (github-comment, mark as mark-aocyber)`,
    ]) assert.ok(lines.includes(line), `${line}\n---\n${r.stdout}`);
  });

  it('11. the board\'s Waiting on people section is core\'s markdown, printed as it is', () => {
    const markdown = [
      '# Work board',
      '',
      '## Waiting on people',
      '',
      '1 open wait on 1 party, the longest waiting first (checked 2026-12-10T17:00:00Z). Only a wait\'s owner ends it, with a reason.',
      '',
      '### mark',
      '',
      '| ID | For | Scope | Owner | Waiting since | Title |',
      '|---|---|---|---|---|---|',
      '| LG-31 | LG-12 | prod LG-12 | a1 (mark) | 2h 5m ago (2026-12-10T14:55:00Z) | prod go |',
    ].join('\n');
    const fake = install({ board: fx.okBoard(markdown) });
    const r = ledger(fake, ['board'], { id: null });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `${markdown}\n`);
  });

  it('12. a binary without waits points at install; a ledger below 1.3 is core\'s contract-too-old', () => {
    const old = install({
      version: fx.versionOk(),
      wait: fx.usage('unknown command "wait" (run aoforge-ledger help)'),
      update: fx.usage('update: flag provided but not defined: -answer'),
    });
    const w = ledger(old, ['wait', '--on', 'mark', '--title', 'x']);
    assert.equal(w.status, 2);
    assert.equal(w.stderr, 'usage: unknown command "wait" (run aoforge-ledger help)\nthis aoforge-ledger has no waits (contract 1.3): aof-tools ledger install\n');
    typedSince(old);
    const res = ledger(old, ['resolve', 'LG-31', '--reason', 'r', '--answer', 'a']);
    assert.equal(res.status, 2);
    assert.match(res.stderr, /\nthis aoforge-ledger has no waits \(contract 1\.3\): aof-tools ledger install\n$/);

    const below = install({ wait: wx.contractTooOld() });
    const r = ledger(below, ['wait', '--on', 'mark', '--title', 'x']);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^refused \(contract-too-old\): the ledger is contract 1\.2 and a wait needs 1\.3/);
    assert.match(r.stdout, /\nNothing was written\.\n$/);
  });

  it('13. help lists wait and resolve; an unknown flag spawns nothing', () => {
    const fake = install({});
    const help = ledger(fake, ['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /^ {2}ledger wait --on HANDLE\|SESSION --title T/m);
    assert.match(help.stdout, /^ {2}ledger resolve <LG-n> --reason T \[--answer A\]/m);
    const bogus = ledger(fake, ['wait', '--on', 'mark', '--title', 't', '--bogus']);
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /unknown flag --bogus for `ledger wait`/);
    assert.deepEqual(argvs(fake), []);
  });
});
