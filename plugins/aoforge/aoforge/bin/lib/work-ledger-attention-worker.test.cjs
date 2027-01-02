'use strict';

/**
 * Tests for work-ledger-attention.cjs, the worker (TRD 83-20, rows 9-17): past the grace delay it writes core's `wait`
 * on the session's person as that session, links artifacts, and resolves or withdraws the wait once the person answers.
 * runWorker runs in process against 83-01's fake ledger with a fake clock and a fake sleep (no real wait anywhere);
 * startWorker goes through its spawn seam. Session A1, person mark (learned into human.json), grace 300 s.
 *
 * Test list:
 *  9. An ask opened at t0: a pass at t0+299 calls nothing; at t0+301 exactly `wait --on mark --title asks: Which copy?
 *     --repo AOCyberAI/aoforge-claude --option a --option b --json` as A1 with its name file's name; the record holds
 *     LG-31; the full loop sleeps through the grace on its own and exits once written; graceMs is 300 s by default.
 * 10. Where the wait belongs: one item held → --for LG-12; two → --repo from git; a non-repo cwd → AOFORGE_LEDGER_REPO,
 *     else AOCyberAI/aoforge-ledger; a wait held is not an item to wait for.
 * 11. A question with an https URL and an existing png → wait, then `update LG-31 --link <url> --note artifacts on
 *     <host>: <path>`; that update offline → the wait kept and the record carries the exact update to run.
 * 12. Answered after written → `update LG-31 --state resolved --reason answered in the session --answer b --json` and
 *     the record is gone; SessionEnd → `--state withdrawn --reason the session ended`.
 * 13. Answered inside the grace → the fake's call log is empty.
 * 14. (I) Wrong person: no person known → no call, record no-person; AOFORGE_HUMAN=justin → --on justin.
 * 15. (I) Wrong session: B7's worker reads only B7's journal and never names A1's LG ids; a not-owner refusal on
 *     resolve drops the record naming the owner, one call, no retry.
 * 16. Lock: a live lock → runWorker returns at once with no call; a dead pid's or a 15-minute-old lock is taken
 *     over; startWorker spawns nothing under a live lock and one detached child otherwise; the --worker entry exits 0.
 * 17. Offline on wait → retried on the next loop, 3 attempts, then `failed: offline`; exit 3 → failed at once.
 * 19. quick 68 (#204): a permission dialog's own call closes its written wait as withdrawn, "the dialog closed"; inside
 *     the grace it writes nothing.
 * 18. quick 68 (#204): when the person last typed survives the worker's state save; the worker still closes the wait
 *     their answer ends (through the client, which asks for no typed prompt).
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const attn = require('./work-ledger-attention.cjs');
const client = require('./work-ledger-client.cjs');
const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const wfx = require('./__fixtures__/work-ledger-wait-fixtures.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('./__fixtures__/work-ledger-attention-fixtures.cjs');

const ATTN = path.join(__dirname, 'work-ledger-attention.cjs');
const { A1, B7 } = sfx;
const GRACE = 300000;

let cleanups = [];
afterEach(() => {
  client._resetClient();
  attn._setSpawn(null);
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

const COPY = { question: 'Which copy?', header: 'Copy', options: [{ label: 'a', description: 'short' }, { label: 'b', description: 'long' }], multiSelect: false };

/**
 * A1's world: the fake ledger answering `scenario`, A1's name file, mark learned as the person, a repo with origin
 * AOCyberAI/aoforge-claude as the cwd, and a fake clock at t0.
 */
function world(scenario = {}, { person = 'mark', named = true } = {}) {
  const fake = fx.installFakeLedger({ scenario: { list: afx.listMine([]), wait: afx.okWaitFor('LG-31'), ...scenario } });
  cleanups.push(() => fake.cleanup());
  const repo = sfx.gitRepoDir({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
  cleanups.push(repo.cleanup);
  const dir = path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
  if (named) {
    sfx.seedNameFile(dir, sfx.nameFileFor(A1));
    sfx.seedNameFile(dir, sfx.nameFileFor(B7));
  }
  if (person) fs.writeFileSync(path.join(dir, 'human.json'), JSON.stringify({ v: 1, handle: person, learned_from: 'claim', at: fx.FIXED_NOW }));
  const clock = afx.fakeClock();
  const sleep = afx.fakeSleep(clock);
  const env = (extra = {}) => fake.env(extra);
  const append = (sessionId, payload, e = env()) => attn.appendOps(sessionId, attn.classify(payload), { env: e, home: fake.home, now: clock.now });
  const work = (sessionId, o = {}) => attn.runWorker({ sessionId, env: env(), home: fake.home, now: clock.now, sleep, ...o });
  const calls = (verb) => fake.readCalls().filter((c) => !verb || c.argv[0] === verb);
  const argvs = (verb) => calls(verb).map((c) => c.argv);
  return { fake, repo, dir, clock, sleep, env, append, work, calls, argvs };
}

const askAt = (w, sessionId = A1) => w.append(sessionId, sfx.askPayload({ questions: [COPY], cwd: w.repo.dir, session_id: sessionId }));
const recordsOf = (w, sessionId = A1) => attn.readState(sessionId, { env: w.env(), home: w.fake.home }).records;

describe('work-ledger-attention: the worker writes a wait after the grace (in process, fake ledger, fake clock)', () => {
  it('9. nothing before the grace; exactly one wait on the person after it, as this session', () => {
    const w = world();
    askAt(w);
    w.clock.set(afx.T0 + 299000);
    w.work(A1, { once: true });
    assert.deepEqual(w.calls(), [], 'inside the grace: no call at all');

    w.clock.set(afx.T0 + 301000);
    w.work(A1, { once: true });
    assert.deepEqual(w.argvs('wait'), [[
      'wait', '--on', 'mark', '--title', 'asks: Which copy?', '--repo', 'AOCyberAI/aoforge-claude', '--option', 'a', '--option', 'b', '--json',
    ]]);
    const [call] = w.calls('wait');
    assert.equal(call.env.AOFORGE_SESSION_ID, A1);
    assert.equal(call.env.AOFORGE_SESSION_NAME, 'aoforge-claude-ledger-build-a1', 'the name file names it');
    const [rec] = recordsOf(w);
    assert.deepEqual([rec.lg, rec.status], ['LG-31', 'written']);

    const loop = world();
    askAt(loop);
    const r = loop.work(A1);
    assert.equal(r.ran, true);
    assert.equal(loop.argvs('wait').length, 1);
    assert.ok(loop.clock.now() >= afx.T0 + GRACE, 'it slept through the grace on its own');
    assert.ok(loop.sleep.calls.every((ms) => ms <= 2000), 'the journal is checked every 2 s');
    assert.equal(fs.existsSync(path.join(loop.dir, 'attention', `${A1}.lock`)), false, 'the lock is released');

    assert.equal(attn.graceMs({ env: {}, cwd: w.repo.dir }), GRACE);
    assert.equal(attn.graceMs({ env: { AOFORGE_WAIT_GRACE_S: '0' }, cwd: w.repo.dir }), 0);
    assert.equal(attn.graceMs({ env: { AOFORGE_WAIT_GRACE_S: 'soon' }, cwd: w.repo.dir }), GRACE, 'junk is the default');
    fs.mkdirSync(path.join(w.repo.dir, '.aoforge'));
    fs.writeFileSync(path.join(w.repo.dir, '.aoforge', 'config.json'), JSON.stringify({ work_ledger: { wait_grace_seconds: 120 } }));
    fs.mkdirSync(path.join(w.repo.dir, 'flutter'));
    assert.equal(attn.graceMs({ env: {}, cwd: path.join(w.repo.dir, 'flutter') }), 120000, 'the repo\'s setting, from a subdirectory');
    assert.equal(attn.graceMs({ env: { AOFORGE_WAIT_GRACE_S: '45' }, cwd: w.repo.dir }), 45000, 'the env wins');

    for (const o of [{ env: { HOME: '/h' } }, { env: {}, home: '/x' }, { env: { AOFORGE_WORK_LEDGER_DIR: '/d', HOME: '/h' } }, { env: {} }]) {
      assert.equal(attn.stateDirOf(o), client.stateDir(o), `the client's state dir rule (${JSON.stringify(o)})`);
    }
  });

  it('10. the wait is for the one item held, else on the repo', () => {
    const one = world({ list: afx.listMine([fx.item({ id: 'LG-12', owner: wfx.waitSession('a1') }), wfx.waitView({ id: 'LG-30' })]) });
    askAt(one);
    one.clock.set(afx.T0 + 301000);
    one.work(A1, { once: true });
    const [argv] = one.argvs('wait');
    assert.deepEqual(argv.slice(5, 7), ['--for', 'LG-12']);
    assert.equal(argv.includes('--repo'), false);
    assert.deepEqual(one.argvs('list'), [['list', '--mine', '--json']]);

    const two = world({ list: afx.listMine([fx.item({ id: 'LG-12' }), fx.item({ id: 'LG-13' })]) });
    askAt(two);
    two.clock.set(afx.T0 + 301000);
    two.work(A1, { once: true });
    assert.deepEqual(two.argvs('wait')[0].slice(5, 7), ['--repo', 'AOCyberAI/aoforge-claude']);

    const plain = sfx.plainDir('Source');
    cleanups.push(plain.cleanup);
    const noRepo = world();
    const env = noRepo.env({ AOFORGE_LEDGER_REPO: 'AOCyberAI/aoforge-ledger-test', GIT_CEILING_DIRECTORIES: plain.root });
    noRepo.append(A1, sfx.askPayload({ questions: [COPY], cwd: plain.dir }), env);
    noRepo.clock.set(afx.T0 + 301000);
    attn.runWorker({ sessionId: A1, env, home: noRepo.fake.home, now: noRepo.clock.now, sleep: noRepo.sleep, once: true });
    assert.deepEqual(noRepo.argvs('wait')[0].slice(5, 7), ['--repo', 'AOCyberAI/aoforge-ledger-test']);

    const fallback = world();
    const env2 = fallback.env({ GIT_CEILING_DIRECTORIES: plain.root });
    fallback.append(A1, sfx.askPayload({ questions: [COPY], cwd: plain.dir }), env2);
    fallback.clock.set(afx.T0 + 301000);
    attn.runWorker({ sessionId: A1, env: env2, home: fallback.fake.home, now: fallback.clock.now, sleep: fallback.sleep, once: true });
    assert.deepEqual(fallback.argvs('wait')[0].slice(5, 7), ['--repo', 'AOCyberAI/aoforge-ledger']);
  });

  it('11. artifacts: https links and a local file noted after the wait; a failed link keeps the wait and says how to retry', () => {
    const w = world({ update: fx.okUpdate(wfx.waitView({ id: 'LG-31' }), { events: ['link', 'note'], changes: [] }) });
    const png = path.join(w.repo.dir, 'save-to.png');
    fs.writeFileSync(png, 'png');
    const url = 'https://claude.ai/public/artifacts/abc';
    w.append(A1, sfx.stopWithMessage(`Two mockups: ${url} and ${png}.\n\nWhich one should ship?`, { cwd: w.repo.dir }));
    w.clock.set(afx.T0 + 301000);
    w.work(A1, { once: true });
    const note = `artifacts on ${os.hostname()}: ${png}`;
    assert.deepEqual(w.argvs().filter((a) => a[0] !== 'version' && a[0] !== 'list').map((a) => a.slice(0, 2)), [['wait', '--on'], ['update', 'LG-31']]);
    assert.equal(w.argvs('wait')[0][4], 'question: Which one should ship?');
    assert.deepEqual(w.argvs('update'), [['update', 'LG-31', '--link', url, '--note', note, '--json']]);
    const [rec] = recordsOf(w);
    assert.equal(rec.lg, 'LG-31');
    assert.equal('link_retry' in rec, false);

    const off = world({ update: fx.offline() });
    const png2 = path.join(off.repo.dir, 'save-to.png');
    fs.writeFileSync(png2, 'png');
    off.append(A1, sfx.stopWithMessage(`See ${url} and ${png2}. Which one should ship?`, { cwd: off.repo.dir }));
    off.clock.set(afx.T0 + 301000);
    off.work(A1, { once: true });
    const [kept] = recordsOf(off);
    assert.deepEqual([kept.lg, kept.status], ['LG-31', 'written'], 'the wait stands');
    assert.equal(kept.link_retry, `aof-tools ledger update LG-31 --link ${url} --note "artifacts on ${os.hostname()}: ${png2}"`);
    assert.equal(off.argvs('update').length, 1, 'tried once, not retried by the worker');
  });

  it('12. answered after written: resolved with the reason and the option; the session ending withdraws', () => {
    const w = world({ update: wfx.okResolve(wfx.waitView({ id: 'LG-31' }), 'b') });
    askAt(w);
    w.clock.set(afx.T0 + 301000);
    w.work(A1, { once: true });
    w.clock.set(afx.T0 + 400000);
    w.append(A1, sfx.askAnsweredPayload({ questions: [COPY], answers: { 'Which copy?': 'b' } }));
    w.work(A1, { once: true });
    assert.deepEqual(w.argvs('update'), [['update', 'LG-31', '--state', 'resolved', '--reason', 'answered in the session', '--answer', 'b', '--json']]);
    assert.deepEqual(recordsOf(w), [], 'closed in the ledger: gone');

    const end = world({ update: fx.okUpdate(wfx.waitView({ id: 'LG-31', state: 'withdrawn' })) });
    askAt(end);
    end.clock.set(afx.T0 + 301000);
    end.work(A1, { once: true });
    end.append(A1, sfx.sessionEndPayload('logout'));
    end.work(A1);
    assert.deepEqual(end.argvs('update'), [['update', 'LG-31', '--state', 'withdrawn', '--reason', 'the session ended', '--json']]);
  });

  it('13. answered inside the grace: not one ledger call', () => {
    const w = world();
    askAt(w);
    w.clock.set(afx.T0 + 60000);
    w.append(A1, sfx.promptWithTitle({ prompt: 'b' }));
    const r = w.work(A1);
    assert.equal(r.ran, true);
    assert.deepEqual(w.calls(), []);
    assert.deepEqual(recordsOf(w), []);
  });

  it('14. (I) the wait is only ever on this session\'s own person', () => {
    const nobody = world({}, { person: null });
    askAt(nobody);
    nobody.clock.set(afx.T0 + 301000);
    nobody.work(A1);
    assert.deepEqual(nobody.calls(), [], 'no person: nothing written');
    const [rec] = recordsOf(nobody);
    assert.equal(rec.status, 'no-person');

    const justin = world();
    askAt(justin);
    justin.clock.set(afx.T0 + 301000);
    attn.runWorker({ sessionId: A1, env: justin.env({ AOFORGE_HUMAN: 'justin' }), home: justin.fake.home, now: justin.clock.now, sleep: justin.sleep, once: true });
    assert.deepEqual(justin.argvs('wait')[0].slice(1, 3), ['--on', 'justin']);
  });

  it('15. (I) each worker is its own session\'s; a not-owner answer drops the record naming the owner, once', () => {
    const w = world({ wait: afx.okWaitFor('LG-44', { owner: wfx.waitSession('b7', { session_id: B7 }) }) });
    const a1State = path.join(w.dir, 'attention', `${A1}.state.json`);
    const a1Journal = path.join(w.dir, 'attention', `${A1}.ops.jsonl`);
    askAt(w, A1);
    fs.writeFileSync(a1State, JSON.stringify(afx.stateWith([{ id: 'ask:x@t', key: 'ask:x', kind: 'ask', title: 'asks: x', lg: 'LG-31', status: 'written', opened_at: fx.FIXED_NOW, cwd: w.repo.dir, attempts: 0 }])));
    const before = [fs.readFileSync(a1State), fs.readFileSync(a1Journal)];
    askAt(w, B7);
    w.clock.set(afx.T0 + 301000);
    w.work(B7, { once: true });
    assert.equal(w.argvs('wait').length, 1, 'B7 wrote its own wait only');
    assert.equal(w.calls('wait')[0].env.AOFORGE_SESSION_ID, B7);
    assert.ok(w.argvs().every((a) => !a.includes('LG-31')), 'never A1\'s ids');
    assert.ok(fs.readFileSync(a1State).equals(before[0]) && fs.readFileSync(a1Journal).equals(before[1]), 'A1 untouched');

    const refused = world({ update: fx.refusal('not-owner', { owner: fx.session('b7') }) });
    askAt(refused);
    refused.clock.set(afx.T0 + 301000);
    refused.work(A1, { once: true });
    refused.append(A1, sfx.promptWithTitle({ prompt: 'b' }));
    refused.work(A1);
    refused.work(A1);
    assert.equal(refused.argvs('update').length, 1, 'one call, no retry');
    const state = attn.readState(A1, { env: refused.env(), home: refused.fake.home });
    assert.deepEqual(state.records, []);
    assert.deepEqual(state.dropped.map((d) => [d.lg, d.reason, d.owner]), [['LG-31', 'not-owner', 'b7']]);
  });
});

describe('work-ledger-attention: one worker per session', () => {
  /** Writes a lock for A1 owned by `pid` at `at`. */
  function lockWith(w, pid, at) {
    const lock = path.join(w.dir, 'attention', `${A1}.lock`);
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid, at }));
    return lock;
  }

  it('16. a live lock is left alone; a dead or old one is taken over; startWorker spawns only when none runs', () => {
    const w = world();
    askAt(w);
    w.clock.set(afx.T0 + 301000);
    lockWith(w, process.pid, new Date(afx.T0 + 300000).toISOString());
    assert.deepEqual(w.work(A1, { once: true }), { ran: false, locked: true });
    assert.deepEqual(w.calls(), []);

    const spawned = [];
    attn._setSpawn((cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      return { pid: 4242, unref() {} };
    });
    assert.deepEqual(attn.startWorker(A1, { env: w.env(), home: w.fake.home, now: w.clock.now }), { started: false, reason: 'running' });
    assert.deepEqual(spawned, []);

    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    lockWith(w, dead, new Date(afx.T0 + 300000).toISOString());
    assert.equal(w.work(A1, { once: true }).ran, true, 'a dead pid\'s lock is taken over');
    assert.equal(w.argvs('wait').length, 1);

    const old = world();
    askAt(old);
    old.clock.set(afx.T0 + 301000);
    lockWith(old, process.pid, new Date(afx.T0 + 301000 - 16 * 60000).toISOString());
    assert.equal(old.work(A1, { once: true }).ran, true, 'a lock older than 15 minutes is taken over');

    const fresh = world();
    askAt(fresh);
    const started = attn.startWorker(A1, { env: fresh.env(), home: fresh.fake.home, now: fresh.clock.now });
    assert.deepEqual(started, { started: true, pid: 4242 });
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].cmd, process.execPath);
    assert.deepEqual(spawned[0].args, [ATTN, '--worker', A1]);
    assert.equal(spawned[0].opts.detached, true);
    assert.equal(spawned[0].opts.stdio, 'ignore');

    attn._setSpawn(null);
    const entry = world();
    entry.append(A1, sfx.askPayload({ questions: [COPY], cwd: entry.repo.dir }));
    entry.append(A1, sfx.promptWithTitle({ prompt: 'a' }));
    const r = spawnSync(process.execPath, [ATTN, '--worker', A1], { env: entry.env(), encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(entry.calls(), [], 'nothing pending: the detached entry exits with no call');
  });

  it('17. offline is retried on the next loop, three times, then failed; a refusal fails at once', () => {
    const off = world({ wait: fx.offline() });
    askAt(off);
    off.work(A1);
    assert.equal(off.argvs('wait').length, 3, 'three attempts');
    const [rec] = recordsOf(off);
    assert.deepEqual([rec.status, rec.error], ['failed', 'failed: offline']);
    assert.equal(off.work(A1).ran, true);
    assert.equal(off.argvs('wait').length, 3, 'a failed record is not retried again');

    const refused = world({ wait: wfx.invalidReference('mark') });
    askAt(refused);
    refused.clock.set(afx.T0 + 301000);
    refused.work(A1);
    assert.equal(refused.argvs('wait').length, 1, 'no retry after a refusal');
    const [failed] = recordsOf(refused);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /invalid-reference/);
  });
});

describe('work-ledger-attention: when the person last typed, across the worker (#204)', () => {
  it('18. the time is kept in the saved state, and the worker closes the answered wait as before', () => {
    const w = world({ update: wfx.okResolve(wfx.waitView({ scope: undefined })) });
    askAt(w);
    w.clock.set(afx.T0 + 301000);
    w.work(A1, { once: true });
    assert.equal(w.argvs('wait').length, 1);

    w.clock.set(afx.T0 + 400000);
    w.append(A1, sfx.promptWithTitle({ prompt: 'a' }));
    w.work(A1, { once: true });
    assert.deepEqual(w.argvs('update').map((a) => a.slice(0, 4)), [['update', 'LG-31', '--state', 'resolved']]);

    const saved = JSON.parse(fs.readFileSync(path.join(w.dir, 'attention', `${A1}.state.json`), 'utf8'));
    assert.equal(saved.last_person_prompt_at, new Date(afx.T0 + 400000).toISOString());
    assert.equal(attn.readState(A1, { env: w.env(), home: w.fake.home }).last_person_prompt_at, saved.last_person_prompt_at);
    assert.deepEqual(recordsOf(w), [], 'closed and dropped');
  });
});

describe('work-ledger-attention: a permission wait and its dialog, through the worker (#204)', () => {
  const INPUT = { command: 'gh pr merge 1626 --squash' };
  const asks = (w) => w.append(A1, sfx.permissionPayload({ toolInput: INPUT, cwd: w.repo.dir }));
  const runs = (w) => w.append(A1, sfx.postToolPayload('Bash', { toolInput: INPUT, cwd: w.repo.dir }));

  it('19. after the grace the wait is withdrawn when its call ran; inside it nothing is written', () => {
    const w = world({ update: wfx.okResolve(wfx.waitView({ scope: undefined })) });
    asks(w);
    w.clock.set(afx.T0 + 301000);
    w.work(A1, { once: true });
    assert.equal(w.argvs('wait').length, 1);
    w.clock.set(afx.T0 + 400000);
    runs(w);
    w.work(A1, { once: true });
    assert.deepEqual(w.argvs('update'), [['update', 'LG-31', '--state', 'withdrawn', '--reason', 'the dialog closed', '--json']]);
    assert.deepEqual(recordsOf(w), []);

    const quick = world();
    asks(quick);
    quick.clock.set(afx.T0 + 10000);
    runs(quick);
    quick.clock.set(afx.T0 + 400000);
    quick.work(A1, { once: true });
    assert.deepEqual(quick.calls(), [], 'answered inside the grace: not one ledger call');
  });
});
