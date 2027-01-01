'use strict';

/**
 * Tests for `aof-tools ledger wait --artifact/--kind/--on me` and the session's explicit waits (TRD 83-21, WLC-12), and
 * for `aof-tools ledger name` (WLC-11). Spawned against 83-01's fake aoforge-ledger answering with 83-07's wait
 * builders; the session is A1 unless a row says otherwise, and the cwd is a temp dir holding mockups/save-to.html.
 *
 * Test list (spawned, outermost first):
 *  1. `wait --on mark --title 'vote on the Save to… copy' --for LG-12 --option a --option b --artifact <https> --artifact
 *     mockups/save-to.html` → `wait ... --json` (no --artifact), then `update LG-31 --link <https> --note artifacts on
 *     <host>: <abs> --json`; stdout the wait line, `linked <url>`, `noted 1 local file on <host>`; exit 0; A1's journal
 *     ends with the explicit op (lg, title, options, kind question).
 *  1a. `--kind vote` prefixes `vote: ` (core never sees --kind; the op carries the kind); `--kind review` → `review: `;
 *     a title already carrying the prefix is not doubled; `--kind poll` → exit 1, zero calls.
 *  2. `--on me`: AOFORGE_HUMAN → that handle; else human.json's handle; neither → exit 1 with the message, zero calls.
 *  3. `--artifact ftp://x`, `http://x`, `missing.png`, `run.command` (exists), `mockups` (a dir) → exit 1 naming it,
 *     zero calls; eleven artifacts → exit 1, zero calls.
 *  4. The link update offline → exit 0, stderr names LG-31 and the exact retry command; the explicit op is written.
 *  5. `wait` refused invalid-reference → exit 3, core's lines, no update call, no journal op.
 *  6. `resolve LG-31 ... --answer b` exit 0 → `explicit-done LG-31` (and the record is gone from readState); `update LG-31
 *     --state withdrawn` on a wait → the same; a refused resolve and an update of a task → no op.
 *  7. (I) B7 resolving A1's wait → not-owner naming a1, exit 3; no B7 journal; A1's journal unchanged byte for byte.
 *  8. `name` → `<name> (derived, provisional)` from A1's name file, `a1 (fallback)` with none, the env name with
 *     `(AOFORGE_SESSION_NAME)`; `name 'Release Coordinator'` → file release-coordinator, source set, not provisional,
 *     surfaces kept, suggestions gone; the next `list --mine` writes as it; `name '!!!'` → exit 1, file unchanged; no
 *     session id → exit 1 with the client's no-identity message; never a core call.
 *  9. (I) A1's `name x` leaves B7's name file unchanged byte for byte.
 * 10. `ledger --help` lists name and --artifact; `name --bogus` → exit 1, nothing spawned; `wait --artifact` and
 *     `--kind` pass the flag guard.
 *
 * Hermetic: every fake lives under os.tmpdir() (TMPDIR points at a scratch dir), HOME is the fake's, the caller's
 * ledger, session and person variables are dropped; no real aoforge-ledger, no GitHub.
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
const attn = require('./work-ledger-attention.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const { A1, B7 } = sfx;
const HOST = os.hostname();
const LINK = 'https://claude.ai/public/artifacts/abc';
const TITLE = 'vote on the Save to… copy';

let fakes = [];
afterEach(() => {
  for (const f of fakes) f.cleanup();
  fakes = [];
});

/** A fake ledger and its work dir: `mockups/save-to.html` and an executable-type `run.command`. */
function install(scenario) {
  const fake = fx.installFakeLedger({ scenario });
  fakes.push(fake);
  const work = path.join(fake.root, 'work');
  fs.mkdirSync(path.join(work, 'mockups'), { recursive: true });
  fs.writeFileSync(path.join(work, 'mockups', 'save-to.html'), '<p>Save to…</p>\n');
  fs.writeFileSync(path.join(work, 'run.command'), '#!/bin/sh\n');
  fake.work = fs.realpathSync(work);
  fake.stateDir = path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
  return fake;
}

/** Runs `aof-tools ledger <args>` as session `id` (default A1; null for none) in the fake's work dir. */
function ledger(fake, args, { id = A1, extra = {}, env } = {}) {
  const e = env || fake.env(id ? { AOFORGE_SESSION_ID: id, ...extra } : extra);
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], { cwd: fake.work, encoding: 'utf8', env: e, timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const verbCalls = (fake) => fake.readCalls().filter((c) => c.argv[0] !== 'version');
const journalPath = (fake, id) => path.join(fake.stateDir, 'attention', `${id}.ops.jsonl`);
const journal = (fake, id = A1) => {
  const p = journalPath(fake, id);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
/** The person types a prompt in session `id` now, as the attention hook records it (#204). */
const typed = (fake, id = A1) => attn.appendOps(id, [{ op: 'person-prompt' }], { env: { HOME: fake.home } });
/** `show` of a wait the journal does not know. */
const shown = (o = {}) => fx.okShow(wx.waitView(o), [fx.showEvent({ event: { item: o.id || 'LG-31', to: 'open' } })]);
/** An op without its time, for comparison. */
const bare = ({ at, ...rest }) => rest;
const vote = (o = {}) => wx.okWait(wx.waitView({ title: TITLE, scope: undefined, options: ['a', 'b'], ...o }));

describe('aof-tools ledger wait: explicit waits with artifacts (spawned, fake ledger)', () => {
  it('1. a wait on the person with a link and a local file: core gets the wait, then one update; the session tracks it', () => {
    const fake = install({ wait: vote(), update: fx.okUpdate(wx.waitView()) });
    const r = ledger(fake, ['wait', '--on', 'mark', '--title', TITLE, '--for', 'LG-12', '--option', 'a', '--option', 'b',
      '--artifact', LINK, '--artifact', 'mockups/save-to.html']);
    assert.equal(r.status, 0, r.stderr);
    const abs = path.join(fake.work, 'mockups', 'save-to.html');
    const calls = verbCalls(fake);
    assert.deepEqual(calls.map((c) => c.argv), [
      ['wait', '--on', 'mark', '--title', TITLE, '--for', 'LG-12', '--option', 'a', '--option', 'b', '--json'],
      ['update', 'LG-31', '--link', LINK, '--note', `artifacts on ${HOST}: ${abs}`, '--json'],
    ]);
    for (const c of calls) assert.equal(c.env.AOFORGE_SESSION_ID, A1);
    const lines = r.stdout.trimEnd().split('\n');
    assert.match(lines[0], /^LG-31 waits on mark for LG-12/);
    assert.deepEqual(lines.slice(1), [`linked ${LINK}`, `noted 1 local file on ${HOST}`]);
    const ops = journal(fake);
    assert.equal(ops.length, 1);
    assert.deepEqual(bare(ops[0]), { op: 'explicit', lg: 'LG-31', title: TITLE, options: ['a', 'b'], kind: 'question', on: 'person' });
    assert.match(ops[0].at, /^\d{4}-\d\d-\d\dT/);
    const state = attn.readState(A1, { env: { HOME: fake.home } });
    assert.deepEqual(state.records.map((x) => [x.kind, x.lg]), [['explicit', 'LG-31']], 'the session knows it waits');
  });

  it('1a. --kind vote and review prefix the title (never forwarded), not twice; any other kind is refused', () => {
    const fake = install({ wait: [wx.okWait(), wx.okWait(), wx.okWait()] });
    const family = 'Family browser screens, better or worse per screen';
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--kind', 'vote', '--title', family]).status, 0);
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--title', 'the Drive picker', '--kind', 'review']).status, 0);
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--kind', 'vote', '--title', 'vote: dark mode']).status, 0);
    assert.deepEqual(verbCalls(fake).map((c) => c.argv), [
      ['wait', '--on', 'mark', '--title', `vote: ${family}`, '--json'],
      ['wait', '--on', 'mark', '--title', 'review: the Drive picker', '--json'],
      ['wait', '--on', 'mark', '--title', 'vote: dark mode', '--json'],
    ]);
    assert.deepEqual(journal(fake).map((o) => [o.kind, o.title]), [
      ['vote', `vote: ${family}`], ['review', 'review: the Drive picker'], ['vote', 'vote: dark mode'],
    ]);
    const before = fake.readCalls().length;
    const poll = ledger(fake, ['wait', '--on', 'mark', '--kind', 'poll', '--title', 'x']);
    assert.equal(poll.status, 1);
    assert.equal(poll.stderr, '--kind poll: use question, vote or review\n');
    assert.equal(fake.readCalls().length, before, 'nothing spawned');
  });

  it('2. --on me is the session\'s own person: AOFORGE_HUMAN, else the learned handle; nobody known is refused', () => {
    const env = install({ wait: wx.okWait() });
    assert.equal(ledger(env, ['wait', '--on', 'me', '--title', 't'], { extra: { AOFORGE_HUMAN: 'mark' } }).status, 0);
    assert.deepEqual(verbCalls(env)[0].argv, ['wait', '--on', 'mark', '--title', 't', '--json']);

    const learned = install({ wait: wx.okWait() });
    fs.mkdirSync(learned.stateDir, { recursive: true });
    fs.writeFileSync(path.join(learned.stateDir, 'human.json'), JSON.stringify({ v: 1, handle: 'justin', learned_from: 'list', at: fx.fixedTime(0) }));
    assert.equal(ledger(learned, ['wait', '--title', 't', '--on', 'me']).status, 0);
    assert.deepEqual(verbCalls(learned)[0].argv, ['wait', '--title', 't', '--on', 'justin', '--json']);

    const nobody = install({ wait: wx.okWait() });
    const r = ledger(nobody, ['wait', '--on', 'me', '--title', 't']);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, 'who is "me"? set AOFORGE_HUMAN to your handle in the ledger\'s humans, or name the person: --on <handle>\n');
    assert.deepEqual(nobody.readCalls(), [], 'nothing spawned');
  });

  it('3. a bad artifact is refused before anything runs: not https, missing, an executable type, a directory, eleven', () => {
    const fake = install({ wait: wx.okWait() });
    for (const bad of ['ftp://x', 'http://example.com/a.png', 'missing.png', 'run.command', 'mockups']) {
      const r = ledger(fake, ['wait', '--on', 'mark', '--title', 't', '--artifact', bad]);
      assert.equal(r.status, 1, bad);
      assert.equal(r.stderr, `--artifact ${bad}: not an https URL or an existing html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt file\n`);
    }
    const eleven = Array.from({ length: 11 }, (_, i) => ['--artifact', `https://example.com/${i}`]).flat();
    const r = ledger(fake, ['wait', '--on', 'mark', '--title', 't', ...eleven]);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, 'at most 10 --artifact values (got 11)\n');
    assert.deepEqual(fake.readCalls(), [], 'nothing spawned');
    assert.deepEqual(journal(fake), []);
  });

  it('4. a link that fails after the wait is a warning with the exact retry; the wait stands and is tracked', () => {
    const fake = install({ wait: vote(), update: fx.offline() });
    const r = ledger(fake, ['wait', '--on', 'mark', '--title', TITLE, '--artifact', LINK, '--artifact', 'mockups/save-to.html']);
    assert.equal(r.status, 0, 'never a failed wait: the session would record it twice');
    const abs = path.join(fake.work, 'mockups', 'save-to.html');
    assert.equal(r.stderr, `LG-31 was recorded; its artifacts were not linked (offline): aof-tools ledger update LG-31 --link ${LINK} --note "artifacts on ${HOST}: ${abs}"\n`);
    assert.match(r.stdout, /^LG-31 waits on mark/);
    assert.doesNotMatch(r.stdout, /linked|noted/);
    assert.equal(verbCalls(fake).length, 2, 'one wait, one update, no retry');
    assert.deepEqual(journal(fake).map((o) => [o.op, o.lg]), [['explicit', 'LG-31']]);
  });

  it('5. a refused wait records nothing: core\'s lines, exit 3, no link, no journal op', () => {
    const fake = install({ wait: wx.invalidReference('nobody'), update: fx.okUpdate() });
    const r = ledger(fake, ['wait', '--on', 'nobody', '--title', 't', '--artifact', LINK]);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^refused \(invalid-reference\)/);
    assert.equal(r.stdout.trimEnd().split('\n').at(-1), 'Nothing was written.');
    assert.deepEqual(verbCalls(fake).map((c) => c.argv[0]), ['wait']);
    assert.equal(fs.existsSync(journalPath(fake, A1)), false);
  });

  it('6. resolving, withdrawing or expiring the session\'s wait drops it here; a refusal or another item changes nothing', () => {
    const fake = install({
      wait: [vote(), vote()],
      show: [shown({ id: 'LG-32' }), shown(), fx.okShow(fx.item({ id: 'LG-12' }))],
      update: [
        wx.okResolve(wx.waitView({ options: ['a', 'b'] }), 'b'),
        fx.okUpdate(wx.waitView({ id: 'LG-32', state: 'withdrawn' })),
        fx.refusal('bad-transition', { key: 'LG-31', caller: wx.waitSession('a1') }),
        fx.okUpdate(fx.item({ id: 'LG-12' })),
      ],
    });
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--title', TITLE]).status, 0);
    typed(fake);
    assert.equal(ledger(fake, ['resolve', 'LG-31', '--reason', 'mark picked b', '--answer', 'b']).status, 0);
    assert.deepEqual(bare(journal(fake).at(-1)), { op: 'explicit-done', lg: 'LG-31' });
    assert.deepEqual(attn.readState(A1, { env: { HOME: fake.home } }).records, [], 'nothing left to remind');

    fs.rmSync(journalPath(fake, A1));
    typed(fake);
    const r2 = ledger(fake, ['update', 'LG-32', '--state', 'withdrawn', '--reason', 'not needed']);
    assert.equal(r2.status, 0, r2.stderr);
    const ops = () => journal(fake).filter((o) => o.op !== 'person-prompt').map(bare);
    assert.deepEqual(ops(), [{ op: 'explicit-done', lg: 'LG-32' }]);

    assert.equal(ledger(fake, ['resolve', 'LG-31', '--reason', 'again']).status, 3);
    assert.equal(ledger(fake, ['update', 'LG-12', '--state', 'withdrawn', '--reason', 'r']).status, 0);
    assert.equal(ops().length, 1, 'no op for a refusal, none for an item that is not a wait');
  });

  it('7. (I) another session resolving A1\'s wait is refused; neither session\'s journal changes', () => {
    const fake = install({
      wait: vote(),
      show: shown(),
      update: fx.refusal('not-owner', { key: 'LG-31', owner: wx.waitSession('a1'), caller: fx.session('b7', { session_id: B7 }) }),
    });
    assert.equal(ledger(fake, ['wait', '--on', 'mark', '--title', TITLE]).status, 0);
    const a1Before = fs.readFileSync(journalPath(fake, A1));
    typed(fake, B7);
    const r = ledger(fake, ['resolve', 'LG-31', '--reason', 'done'], { id: B7 });
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^refused \(not-owner\): LG-31 is held by a1/);
    assert.equal(verbCalls(fake).at(-1).env.AOFORGE_SESSION_ID, B7);
    assert.deepEqual(attn.readState(B7, { env: { HOME: fake.home } }).records, [], 'B7 tracks nothing');
    assert.deepEqual(fs.readFileSync(journalPath(fake, A1)), a1Before, 'A1\'s journal unchanged byte for byte');
  });
});

describe('aof-tools ledger name: this session\'s name in the work ledger (local, spawned)', () => {
  const nameFile = (fake, id) => path.join(fake.stateDir, 'sessions', `${id}.json`);
  const readName = (fake, id) => JSON.parse(fs.readFileSync(nameFile(fake, id), 'utf8'));

  it('8. name shows the name and where it comes from; name <new> sets it for every later call; bad input is refused', () => {
    const fake = install({ list: fx.okList([]) });
    const none = ledger(fake, ['name']);
    assert.equal(none.status, 0, none.stderr);
    assert.equal(none.stdout, 'a1 (fallback)\n', 'no name file yet');

    sfx.seedNameFile(fake.stateDir, sfx.nameFileFor(A1, { surfaces: { wave: sfx.WAVE_IDS, node_session: 'node-7' } }));
    const shown = ledger(fake, ['name']);
    assert.equal(shown.stdout, 'aoforge-claude-ledger-build-a1 (derived, provisional)\n');
    const env = ledger(fake, ['name'], { extra: { AOFORGE_SESSION_NAME: 'coord' } });
    assert.equal(env.stdout, 'coord (AOFORGE_SESSION_NAME)\n');

    const set = ledger(fake, ['name', 'Release Coordinator']);
    assert.equal(set.status, 0, set.stderr);
    assert.equal(set.stdout, 'this session is release-coordinator in the work ledger from its next call; its title follows at your next message\n');
    const file = readName(fake, A1);
    assert.equal(file.name, 'release-coordinator');
    assert.equal(file.source, 'set');
    assert.equal(file.provisional, false);
    assert.deepEqual(file.surfaces, { wave: sfx.WAVE_IDS, node_session: 'node-7' }, 'where the session runs is kept');
    assert.equal(file.cwd, '/work/aoforge-claude/ledger-build');
    assert.equal('suggestions' in file, false);
    assert.equal(fs.statSync(nameFile(fake, A1)).mode & 0o777, 0o600);
    assert.equal(ledger(fake, ['name']).stdout, 'release-coordinator (set)\n');

    assert.equal(ledger(fake, ['list', '--mine']).status, 0);
    const calls = verbCalls(fake);
    assert.equal(calls.length, 1, 'name never calls core');
    assert.equal(calls[0].env.AOFORGE_SESSION_NAME, 'release-coordinator');

    const before = fs.readFileSync(nameFile(fake, A1));
    const bad = ledger(fake, ['name', '!!!']);
    assert.equal(bad.status, 1);
    assert.equal(bad.stderr, 'a session name needs a letter or a digit: "!!!"\n');
    assert.deepEqual(fs.readFileSync(nameFile(fake, A1)), before, 'the file is unchanged');

    const anon = ledger(fake, ['name', 'x'], { id: null });
    assert.equal(anon.status, 1);
    assert.equal(anon.stderr, 'error: no session identity: run through the work-ledger skill or set AOFORGE_SESSION_ID\n');
    const two = ledger(fake, ['name', 'a', 'b']);
    assert.equal(two.status, 1);
    assert.match(two.stderr, /^usage: name \[<new name>\]/);
    assert.equal(verbCalls(fake).length, 1);
  });

  it('8a. a name set with no name file writes a fresh one; --json shows the same facts', () => {
    const fake = install({});
    assert.equal(ledger(fake, ['name', 'Drive Picker', '--json']).stdout, `${JSON.stringify({ ok: true, session_id: A1, name: 'drive-picker', source: 'set', provisional: false })}\n`);
    const file = readName(fake, A1);
    assert.deepEqual([file.v, file.session_id, file.name, file.source, file.provisional, file.host], [1, A1, 'drive-picker', 'set', false, os.hostname()]);
    assert.equal(file.cwd, fake.work);
    assert.equal(ledger(fake, ['name', '--json']).stdout, `${JSON.stringify({ ok: true, session_id: A1, name: 'drive-picker', source: 'set', provisional: false })}\n`);
    assert.deepEqual(fake.readCalls(), [], 'never a core call');
  });

  it('9. (I) A1 naming itself leaves B7\'s name file unchanged byte for byte', () => {
    const fake = install({});
    sfx.seedNameFile(fake.stateDir, sfx.nameFileFor(A1));
    sfx.seedNameFile(fake.stateDir, sfx.nameFileFor(B7, { name: 'b7-own-name', source: 'set' }));
    const before = fs.readFileSync(nameFile(fake, B7));
    assert.equal(ledger(fake, ['name', 'x']).status, 0);
    assert.equal(readName(fake, A1).name, 'x');
    assert.deepEqual(fs.readFileSync(nameFile(fake, B7)), before);
    assert.equal(ledger(fake, ['name'], { id: B7 }).stdout, 'b7-own-name (set)\n');
  });

  it('10. help lists name and --artifact; the guard refuses an unknown flag and passes wait\'s own', () => {
    const fake = install({});
    const help = ledger(fake, ['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /^ {2}ledger name \[<new name>\]/m);
    assert.match(help.stdout, /^ {2}ledger wait --on HANDLE\|SESSION --title T .*\[--kind question\|vote\|review\] \[--artifact URL\|PATH\]\.\.\./m);
    const bogus = ledger(fake, ['name', '--bogus']);
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /unknown flag --bogus for `ledger name`/);
    const own = ledger(fake, ['wait', '--on', 'mark', '--title', 't', '--kind', 'vote', '--artifact', 'ftp://x']);
    assert.equal(own.status, 1);
    assert.doesNotMatch(own.stderr, /unknown flag/);
    assert.match(own.stderr, /^--artifact ftp:\/\/x: not an https URL/);
    assert.deepEqual(fake.readCalls(), [], 'nothing spawned');
  });
});
