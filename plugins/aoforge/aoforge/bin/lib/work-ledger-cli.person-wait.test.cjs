'use strict';

/**
 * Tests for quick 68 (#204): a session never ends its own wait on a person. `aof-tools ledger resolve <LG-n>` and
 * `ledger update <LG-n> --state resolved|withdrawn|expired` are refused when the item is a wait on a person, unless a
 * prompt the person typed has been recorded in this session since the wait opened (the attention hook's `person-prompt`
 * op). Spawned against 83-01's fake aoforge-ledger; the session is A1 unless a row says otherwise.
 *
 * Test list (spawned):
 *  1. This session's own wait, no prompt since: every spelling of both verbs is exit 3, says what is missing and that
 *     the person can answer in the session, and nothing at all is spawned; `--force` does not get past it.
 *  2. A harness-delivered prompt since is not the person's: still refused.
 *  3. A prompt from before the wait opened does not count.
 *  4. A prompt the person typed since: both verbs are sent to core as typed.
 *  5. A wait this session did not open is looked up with core's `show`: refused, then sent once a prompt is later than
 *     the wait's first event; a wait on another person is the same rule.
 *  6. A wait on a session is sent with no prompt, from the journal or from `show`; approver roles are people.
 *  7. An item that is not a wait is sent with no prompt; a state that ends no wait is not even looked up.
 *  8. A lookup that fails (offline, unknown item) exits with core's code and sends nothing.
 *  9. A wait whose opening cannot be dated, or that `show` describes without a party, stays open.
 * 10. An explicit record written by 3.7.0 (no party) is looked up; an automatic wait in the journal is on the person.
 * 11. Every key core could read out of the argv is checked (`-reason LG-99 LG-31` hands core LG-99 as the key).
 * 12. (I) another session's typed prompt does not count for this one.
 * 13. `--json` refuses with core's shape.
 * 14. `ledger wait` records whom it waits on, and the reminder the hook prints on the person's next prompt is a command
 *     that is allowed.
 *
 * Hermetic: every fake lives under os.tmpdir(), HOME is the fake's, the caller's ledger, session and person variables
 * are dropped; no real aoforge-ledger, no GitHub.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('./__fixtures__/work-ledger-attention-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const HOOK = path.join(__dirname, '..', '..', '..', 'hooks', 'work-ledger-attention.js');
const { A1, B7 } = sfx;

let fakes = [];
afterEach(() => {
  for (const f of fakes) f.cleanup();
  fakes = [];
});

function install(scenario = {}) {
  const fake = fx.installFakeLedger({ scenario });
  fakes.push(fake);
  fake.stateDir = path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
  return fake;
}

/** Runs `aof-tools ledger <args>` as session `id` (default A1). */
function ledger(fake, args, { id = A1 } = {}) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args],
    { cwd: fake.root, encoding: 'utf8', env: fake.env({ AOFORGE_SESSION_ID: id }), timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** Runs the attention hook on `payload` and returns the additionalContext it printed, or ''. */
function hook(fake, payload) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload), cwd: os.tmpdir(), encoding: 'utf8', timeout: 60000,
    env: fake.env({ AOFORGE_ATTENTION_NO_WORKER: '1', AOFORGE_HUMAN: 'mark' }),
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext || '' : '';
}

const argvs = (fake) => fake.readCalls().filter((c) => c.argv[0] !== 'version').map((c) => c.argv);
const journalFile = (fake, id = A1) => path.join(fake.stateDir, 'attention', `${id}.ops.jsonl`);
const seed = (fake, ops, id = A1) => afx.journalWith(id, ops, { dir: fake.stateDir });
/** This session's own wait LG-31 on a person (or `on`), opened at t0. */
const own = (o = {}) => afx.explicitOp({ on: 'person', ...o });
/** The person typed a prompt `seconds` after t0. */
const typed = (seconds = 60) => afx.personPromptOp({ at: afx.at(seconds) });

/** `show` of a wait whose first event core saw 30 minutes before t0. */
const shown = (o = {}, events = [fx.showEvent({ event: { item: 'LG-31', to: 'open' } })]) => fx.okShow(wx.waitView(o), events);
const OPENED = fx.fixedTime(-30);

const closed = () => wx.okResolve(wx.waitView({ scope: undefined }));

function assertRefused(r, key = 'LG-31') {
  assert.equal(r.status, 3, `${r.stdout}${r.stderr}`);
  const lines = r.stdout.trimEnd().split('\n');
  assert.match(lines[0], new RegExp(`^refused \\(person-wait\\): ${key} is a wait on `));
  assert.match(r.stdout, /no prompt (the person typed|typed by the person)/);
  assert.match(r.stdout, /the person can answer in this session/i);
  assert.equal(lines.at(-1), 'Nothing was written.');
}

const SPELLINGS = Object.freeze([
  ['resolve', 'LG-31', '--reason', 'r'],
  ['resolve', 'LG-31', '--reason=r', '--answer', 'a'],
  ['resolve', '--reason', 'r', 'LG-31'],
  ['resolve', 'LG-31'],
  ['resolve', 'LG-31', '-force', '--reason', 'r'],
  ['resolve', 'lg-31', '--reason', 'r'],
  ['update', 'LG-31', '--state', 'resolved', '--reason', 'r'],
  ['update', 'LG-31', '--state=resolved', '--reason=r'],
  ['update', '--state=withdrawn', 'LG-31', '--reason', 'r'],
  ['update', '--reason', 'r', '--state', 'expired', 'LG-31'],
  ['update', 'LG-31', '--state=expired'],
  ['update', 'LG-31', '-state', 'resolved'],
  ['update', 'LG-31', '-state=withdrawn'],
  ['update', 'LG-31', '--state', 'Resolved'],
  ['update', 'LG-31', '--state', 'in-ci', '--state', 'withdrawn'],
  ['update', 'LG-31', '--note', 'n', '--state', 'withdrawn'],
]);

describe('aof-tools ledger: a session does not end its own wait on a person (#204)', () => {
  it('1. no prompt since the wait opened: every spelling of both verbs is refused and nothing is spawned', () => {
    const fake = install({});
    const journal = seed(fake, [own()]);
    for (const args of SPELLINGS) {
      const r = ledger(fake, args);
      assertRefused(r, args.includes('lg-31') ? 'lg-31' : 'LG-31');
    }
    assert.match(ledger(fake, ['resolve', 'LG-31']).stdout, /since it opened \(2026-12-10T17:00:00/, 'says since when');
    const forced = ledger(fake, ['resolve', 'LG-31', '--force']);
    assert.equal(forced.status, 1);
    assert.match(forced.stderr, /unknown flag --force/);
    assert.deepEqual(fake.readCalls(), [], 'nothing sent to core, not even its version');
    assert.equal(fs.readFileSync(journalFile(fake), 'utf8'), journal.text, 'the session still waits');
  });

  it('2. a prompt the harness delivered is not the person answering', () => {
    const fake = install({});
    seed(fake, [own()]);
    for (const kind of Object.keys(sfx.HARNESS_PROMPTS)) hook(fake, sfx.harnessPrompt(kind));
    assertRefused(ledger(fake, ['resolve', 'LG-31', '--reason', 'a peer said yes']));
    assert.deepEqual(argvs(fake), []);
  });

  it('3. a prompt from before the wait opened does not count', () => {
    const fake = install({});
    seed(fake, [typed(-60), own()]);
    assertRefused(ledger(fake, ['resolve', 'LG-31', '--reason', 'r']));
    assert.deepEqual(argvs(fake), []);
  });

  it('4. a prompt the person typed since: both verbs reach core as typed', () => {
    const fake = install({ update: [closed(), closed()] });
    seed(fake, [own(), typed()]);
    assert.equal(ledger(fake, ['resolve', 'LG-31', '--reason', 'mark answered']).status, 0);
    seed(fake, [own(), typed()]);
    assert.equal(ledger(fake, ['update', 'LG-31', '--state=withdrawn', '--reason', 'mark dropped it']).status, 0);
    assert.deepEqual(argvs(fake), [
      ['update', 'LG-31', '--state', 'resolved', '--reason', 'mark answered', '--json'],
      ['update', 'LG-31', '--state=withdrawn', '--reason', 'mark dropped it', '--json'],
    ]);
  });

  it('5. a wait this session did not open is looked up; another person\'s wait follows the same rule', () => {
    const fake = install({ show: shown() });
    assertRefused(ledger(fake, ['resolve', 'LG-31', '--reason', 'r']));
    assert.deepEqual(argvs(fake), [['show', 'LG-31', '--json']]);

    seed(fake, [typed(-3600)]);
    const early = ledger(fake, ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'r']);
    assertRefused(early);
    assert.match(early.stdout, new RegExp(`since it opened \\(${OPENED.slice(0, 16)}`));

    const later = install({ show: shown(), update: closed() });
    seed(later, [typed(-60)]);
    assert.equal(ledger(later, ['resolve', 'LG-31', '--reason', 'r']).status, 0, 'typed after core saw the wait open');
    assert.deepEqual(argvs(later).map((a) => a[0]), ['show', 'update']);

    const justins = install({ show: shown({ on: { human: 'justin' }, owner: wx.waitSession('b2') }) });
    const r = ledger(justins, ['resolve', 'LG-31', '--reason', 'r']);
    assertRefused(r);
    assert.match(r.stdout, /a wait on justin/);
    assert.deepEqual(argvs(justins).map((a) => a[0]), ['show']);
  });

  it('6. a wait on a session is sent with no prompt; a wait on approver roles is a wait on people', () => {
    const known = install({ update: closed() });
    seed(known, [own({ on: 'session' })]);
    assert.equal(ledger(known, ['resolve', 'LG-31', '--reason', 'b2 is done']).status, 0);
    assert.deepEqual(argvs(known).map((a) => a[0]), ['update'], 'the journal says it: no lookup');

    const session = install({ show: shown({ on: wx.waitSession('b2') }), update: closed() });
    assert.equal(ledger(session, ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'r']).status, 0);
    assert.deepEqual(argvs(session).map((a) => a[0]), ['show', 'update']);

    const roles = install({ show: shown({ on: { roles: ['release'] } }) });
    assertRefused(ledger(roles, ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'r']));
    assert.deepEqual(argvs(roles).map((a) => a[0]), ['show']);
  });

  it('7. an item that is not a wait is sent; a state that ends no wait is not looked up', () => {
    const fake = install({
      show: fx.okShow(fx.item({ id: 'LG-212' })),
      update: [fx.okUpdate(fx.item({ id: 'LG-212' })), fx.okUpdate(fx.item({ id: 'LG-212' })), fx.okUpdate(fx.item({ id: 'LG-212' }))],
    });
    assert.equal(ledger(fake, ['update', 'LG-212', '--state', 'withdrawn', '--reason', 'r']).status, 0);
    assert.equal(ledger(fake, ['update', 'LG-212', '--state', 'in-ci']).status, 0);
    assert.equal(ledger(fake, ['update', 'LG-212', '--note', '--state resolved']).status, 0);
    assert.deepEqual(argvs(fake), [
      ['show', 'LG-212', '--json'],
      ['update', 'LG-212', '--state', 'withdrawn', '--reason', 'r', '--json'],
      ['update', 'LG-212', '--state', 'in-ci', '--json'],
      ['update', 'LG-212', '--note', '--state resolved', '--json'],
    ]);
  });

  it('8. a lookup that fails exits with core\'s code and sends nothing', () => {
    const off = install({ show: fx.offline(), update: closed() });
    const r = ledger(off, ['resolve', 'LG-31', '--reason', 'r']);
    assert.equal(r.status, 4, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /LG-31 could not be looked up, so nothing was sent/);
    assert.deepEqual(argvs(off).map((a) => a[0]), ['show']);

    const gone = install({ show: fx.failure('LG-99: no such item'), update: closed() });
    const g = ledger(gone, ['update', 'LG-99', '--state', 'resolved', '--reason', 'r']);
    assert.equal(g.status, 1);
    assert.match(g.stderr, /LG-99: no such item/);
    assert.deepEqual(argvs(gone).map((a) => a[0]), ['show']);
  });

  it('9. when it cannot be told, the wait stays open', () => {
    const undated = install({ show: shown({}, []) });
    seed(undated, [typed()]);
    const r = ledger(undated, ['resolve', 'LG-31', '--reason', 'r']);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^refused \(person-wait\): LG-31 is a wait on mark, and when it opened cannot be told/);
    assert.deepEqual(argvs(undated).map((a) => a[0]), ['show']);

    const partyless = install({ show: shown({ on: undefined }) });
    assertRefused(ledger(partyless, ['resolve', 'LG-31', '--reason', 'r']));

    const typeless = install({ show: fx.okShow({ id: 'LG-31' }, []) });
    seed(typeless, [typed()]);
    assert.equal(ledger(typeless, ['resolve', 'LG-31', '--reason', 'r']).status, 3);
    assert.deepEqual(argvs(typeless).map((a) => a[0]), ['show']);
  });

  it('10. a record 3.7.0 wrote (no party) is looked up; an automatic wait is on the person', () => {
    const old = install({ show: shown() });
    seed(old, [afx.explicitOp()]);
    assertRefused(ledger(old, ['resolve', 'LG-31', '--reason', 'r']));
    assert.deepEqual(argvs(old).map((a) => a[0]), ['show']);

    const auto = install({});
    const open = afx.openOp({ kind: 'question', key: 'question', title: 'question: A?', options: undefined });
    seed(auto, [typed(-60), open, { op: 'written', id: `question@${open.at}`, lg: 'LG-31', at: afx.at(301) }]);
    assertRefused(ledger(auto, ['update', 'LG-31', '--state', 'withdrawn', '--reason', 'r']));
    assert.deepEqual(auto.readCalls(), []);
  });

  it('11. every key core could read is checked', () => {
    const fake = install({ show: fx.okShow(fx.item({ id: 'LG-99' })), update: closed() });
    seed(fake, [own()]);
    assertRefused(ledger(fake, ['resolve', '-reason', 'LG-99', 'LG-31']));
    assert.deepEqual(argvs(fake).map((a) => a[0]), ['show'], 'LG-99 is a task; LG-31 is this session\'s wait');

    const swapped = install({ update: closed() });
    seed(swapped, [own({ lg: 'LG-99' })]);
    assertRefused(ledger(swapped, ['resolve', '-reason', 'LG-99', 'LG-31']), 'LG-99');
    assert.deepEqual(argvs(swapped), []);
  });

  it('12. (I) another session\'s typed prompt does not count', () => {
    const fake = install({});
    seed(fake, [own()]);
    seed(fake, [typed()], B7);
    assertRefused(ledger(fake, ['resolve', 'LG-31', '--reason', 'r']));
    assert.deepEqual(argvs(fake), []);
  });

  it('13. --json refuses in core\'s shape', () => {
    const fake = install({});
    seed(fake, [own()]);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', 'r', '--json']);
    assert.equal(r.status, 3);
    const json = JSON.parse(r.stdout);
    assert.deepEqual([json.ok, json.reason, json.key], [false, 'person-wait', 'LG-31']);
    assert.match(json.message, /LG-31 is a wait on a person/);
  });

  it('14. wait records its party; the reminder on the person\'s next prompt is a command that is allowed', () => {
    const b2 = wx.waitSession('b2');
    const fake = install({
      wait: [wx.okWait(wx.waitView({ scope: undefined })), wx.okWait(wx.waitView({ id: 'LG-32', on: b2, scope: undefined }))],
      update: [wx.okResolve(wx.waitView({ id: 'LG-32', on: b2, scope: undefined })), closed()],
    });
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--title', 'prod go']).status, 0);
    assert.equal(ledger(fake, ['wait', '--on', 'b2', '--title', 'your branch']).status, 0);
    const ops = fs.readFileSync(journalFile(fake), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepEqual(ops.map((o) => [o.lg, o.on]), [['LG-31', 'person'], ['LG-32', 'session']]);

    assert.equal(ledger(fake, ['resolve', 'LG-32', '--reason', 'b2 answered']).status, 0, 'a wait on a session');
    assertRefused(ledger(fake, ['resolve', 'LG-31', '--reason', 'r']));

    const said = hook(fake, sfx.promptWithTitle({ prompt: 'go ahead' }));
    const command = /aof-tools ledger (resolve LG-31 --reason "([^"]+)")/.exec(said);
    assert.ok(command, said);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', command[2]]);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.deepEqual(argvs(fake).at(-1), ['update', 'LG-31', '--state', 'resolved', '--reason', 'mark answered in the session', '--json']);
  });
});
