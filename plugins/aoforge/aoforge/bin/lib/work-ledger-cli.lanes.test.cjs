'use strict';

/**
 * Tests for the orchestration verbs of work-ledger-cli.cjs (TRD 83-11, WLC-09): lane claims, Claimable now, CI, overlaps,
 * the heartbeat and its passthrough, then (Task 3) requests, decisions, the queue and footprints. Each row spawns
 * `aof-tools ledger ...` as a session runs it, against 83-01's fake aoforge-ledger; every response comes from a builder.
 * A5, B7, 7E and 3F are the 83-01 fixed session UUIDs. LANE is core's canonical `lane:AOCyberAI/eden-biz@main`.
 *
 * Test list, outermost first:
 * L1. claim LANE --operator mark → `claimed LANE (operator mark; lease until 17:30)` and the background heartbeat hint;
 *     argv `claim LANE --operator mark --json`.
 * L2. claim lane:eden-biz (short) → forwarded as typed; stdout shows core's canonical key.
 * L3. no --operator, core refuses operator-required → exit 3, the exact claim command, `Nothing was written.`; no
 *     --operator added.
 * L4. wrong owner: b7 claims a5's lane → exit 3 naming a5, the `queue --lane` pointer, a takeover hint with
 *     `--operator <human>`; one claim call.
 * L5. takeover with pinged → `took over LANE from a5 (operator justin; ...)`, `pinged mark_aocyber`, the hint; flags
 *     forwarded in typed order.
 * L6. task takeover hint (LG-212 held by 7e) has no --operator anywhere.
 * L7. list --stale: a stale task and a stale lane claim → `Claimable now (2):`, the lane entry names operator mark and
 *     its hint `--operator <human>`; the task's has none; a stale resource claim (migration) has none.
 * L8. list --mine: Claimable first, then the live item in 83-02's format; a past lease with stale: false is not
 *     claimable (core decides).
 * L9. show with a running CI → the `ci:` running line; overdue → OVERDUE, never passed; the item line's CI suffix.
 * L10. claim --touches billing,dashboard with overlaps → line 2 is the overlap line; --touches forwarded as one value;
 *      no overlaps, no overlap line.
 * L11. heartbeat (one shot) → `heartbeat: renewed LANE until 17:30`; argv `heartbeat --json`.
 * L12. heartbeat --every 5m --keys 'lane:*' → one passthrough call, no --json, A5's identity, the binary's lines as
 *      printed, exit 0; a 2 s binary under AOFORGE_WORK_LEDGER_TIMEOUT_MS=300 still exits 0 (no client timeout).
 * L13. --while-pid 4242 is forwarded as typed; the client adds no --while-pid; the child env keeps CLAUDE_PID.
 * L14. edges: core's exit 2 (bad duration) with its stderr; exit 4; a lost skip; no identity → exit 1, nothing spawned.
 * L15. ledger --help lists heartbeat as long-running and meant for the background.
 *
 * Hermetic: every fake lives under os.tmpdir(); no real aoforge-ledger, no GitHub, no real ~/.claude.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const A5 = fx.session('a5').session_id;
const B7 = fx.session('b7').session_id;
const E7 = fx.session('7e').session_id;
const LANE = 'lane:AOCyberAI/eden-biz@main';
const HINT = "keep the lane live: run in the background: aof-tools ledger heartbeat --every 5m --keys 'lane:*'";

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

/** Runs `aof-tools ledger <args>` in the fake's root with the fake's sandbox env plus `extra`. */
function ledger(fake, args, { env, extra } = {}) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], {
    cwd: fake.root,
    encoding: 'utf8',
    env: env || fake.env(extra),
    timeout: 60000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** The argv of every call the fake logged, the handshake left out. */
const calls = (fake) => fake.readCalls().map((c) => c.argv).filter((a) => a[0] !== 'version');
const lines = (s) => s.trimEnd().split('\n');

describe('aof-tools ledger: lane claims and takeover hints (TRD 83-11)', () => {
  it('L1. a lane claim with an operator prints core\'s key, the operator, the lease and the heartbeat hint', () => {
    const fake = install({ claim: fx.okClaim(fx.laneClaimView()) });
    const r = ledger(fake, ['claim', LANE, '--operator', 'mark', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [`claimed ${LANE} (operator mark; lease until 2026-12-10T17:30:00Z)`, HINT]);
    assert.deepEqual(calls(fake), [['claim', LANE, '--operator', 'mark', '--json']]);
  });

  it('L2. a short lane key is forwarded as typed and the canonical key is core\'s', () => {
    const fake = install({ claim: fx.okClaim(fx.laneClaimView()) });
    const r = ledger(fake, ['claim', 'lane:eden-biz', '--operator', 'mark', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls(fake), [['claim', 'lane:eden-biz', '--operator', 'mark', '--json']]);
    assert.equal(lines(r.stdout)[0], `claimed ${LANE} (operator mark; lease until 2026-12-10T17:30:00Z)`);
  });

  it('L3. core\'s operator-required refusal is exit 3 with the exact claim command; the client adds no --operator', () => {
    const fake = install({ claim: fx.refusal('operator-required', { key: LANE }) });
    const r = ledger(fake, ['claim', LANE, '--session-id', A5]);
    assert.equal(r.status, 3, r.stderr);
    assert.deepEqual(lines(r.stdout), [
      `refused (operator-required): claiming ${LANE} needs --operator HUMAN: the human (a handle in ledger.json humans) who puts this session in the role`,
      `Ask the human to confirm in this session, then run: aof-tools ledger claim ${LANE} --operator <human>`,
      'Nothing was written.',
    ]);
    assert.deepEqual(calls(fake), [['claim', LANE, '--json']]);
  });

  it('L4. wrong owner: b7 claiming a5\'s lane is exit 3 naming a5, with the queue pointer and the operator hint', () => {
    const fake = install({ claim: fx.refusal('already-owned', { key: LANE, owner: fx.session('a5'), caller: fx.session('b7') }) });
    const r = ledger(fake, ['claim', LANE, '--operator', 'justin', '--session-id', B7]);
    assert.equal(r.status, 3, r.stderr);
    const out = lines(r.stdout);
    assert.equal(out[0], `refused (already-owned): ${LANE} is claimed by a5`);
    assert.ok(out.includes(`take it over only once it is stale: aof-tools ledger claim ${LANE} --takeover --operator <human> --reason "<why>"`), r.stdout);
    assert.ok(out.includes(`see who operates it: aof-tools ledger queue --lane ${LANE}`), r.stdout);
    assert.equal(out[out.length - 1], 'Nothing was written.');
    assert.deepEqual(calls(fake), [['claim', LANE, '--operator', 'justin', '--json']], 'one claim, never retried');
    assert.equal(fake.readCalls().find((c) => c.argv[0] === 'claim').env.AOFORGE_SESSION_ID, B7);
  });

  it('L5. a lane takeover names who it took over from, the operator, who was pinged and the heartbeat hint', () => {
    const won = fx.laneClaimView({
      owner: fx.session('b7'),
      operator: fx.operator({ human: 'justin' }),
      takeover: { reason: 'a5 silent 40 min', previous: fx.session('a5') },
    });
    const fake = install({ claim: fx.okClaim(won, { pinged: ['mark_aocyber'] }) });
    const argv = ['claim', LANE, '--takeover', '--reason', 'a5 silent 40 min', '--operator', 'justin'];
    const r = ledger(fake, [...argv, '--session-id', B7]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [
      `took over ${LANE} from a5 (operator justin; lease until 2026-12-10T17:30:00Z)`,
      'pinged mark_aocyber',
      HINT,
    ]);
    assert.deepEqual(calls(fake), [[...argv, '--json']]);
  });

  it('L6. a task takeover hint never names an operator', () => {
    const fake = install({ claim: fx.refusal('already-owned', { owner: fx.session('7e'), caller: fx.session('b7') }) });
    const r = ledger(fake, ['claim', 'LG-212', '--session-id', B7]);
    assert.equal(r.status, 3);
    assert.ok(lines(r.stdout).includes('take it over only once it is stale: aof-tools ledger claim LG-212 --takeover --reason "<why>"'), r.stdout);
    assert.ok(!r.stdout.includes('--operator'), r.stdout);
    assert.ok(!r.stdout.includes('queue --lane'), 'the queue pointer is for lanes only');
  });
});

describe('aof-tools ledger: Claimable now, CI and overlaps (TRD 83-11)', () => {
  const staleTask = fx.item({
    id: 'LG-198', title: 'eden-biz#1400 tax table', repo: 'AOCyberAI/eden-biz', owner: fx.session('7e'),
    heartbeat_at: '2026-12-10T14:02:00Z', lease_until: '2026-12-10T16:02:00Z', stale: true,
  });
  const staleLane = fx.laneClaimView({ heartbeat_at: '2026-12-10T16:20:00Z', lease_until: '2026-12-10T16:50:00Z', stale: true });

  it('L7. list --stale prints Claimable now: the lane entry names its operator and its hint --operator; the task\'s does not', () => {
    const fake = install({ list: fx.okList([staleTask], { resource_claims: [staleLane] }) });
    const r = ledger(fake, ['list', '--stale', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [
      'Claimable now (2):',
      'LG-198 — holder 7e, last heartbeat 2026-12-10T14:02:00Z',
      '  take over: aof-tools ledger claim LG-198 --takeover --reason "<why>"',
      `${LANE} — holder a5, operator mark, last heartbeat 2026-12-10T16:20:00Z`,
      `  take over: aof-tools ledger claim ${LANE} --takeover --operator <human> --reason "<why>"`,
    ]);
    assert.deepEqual(calls(fake), [['list', '--stale', '--json']]);

    const migration = fx.claimView({ key: 'eden-biz:migration:0412', owner: fx.session('3f'), stale: true });
    fake.setScenario({ list: fx.okList([], { resource_claims: [migration] }) });
    const m = ledger(fake, ['list', '--stale', '--session-id', A5]);
    assert.deepEqual(lines(m.stdout), [
      'Claimable now (1):',
      'eden-biz:migration:0412 — holder 3f, last heartbeat 2026-12-10T16:30:00Z',
      '  take over: aof-tools ledger claim eden-biz:migration:0412 --takeover --reason "<why>"',
    ]);
  });

  it('L8. list --mine: Claimable first, then the live item unchanged; a past lease core calls live is not claimable', () => {
    const live = fx.item({ owner: fx.session('a5') });
    const pastButLive = fx.item({ id: 'LG-220', owner: fx.session('a5'), lease_until: fx.fixedTime(-5), stale: false });
    const fake = install({ list: fx.okList([live, staleTask, pastButLive]) });
    const r = ledger(fake, ['list', '--mine', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [
      'Claimable now (1):',
      'LG-198 — holder 7e, last heartbeat 2026-12-10T14:02:00Z',
      '  take over: aof-tools ledger claim LG-198 --takeover --reason "<why>"',
      'LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (a5)',
      'LG-220 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (a5)',
    ]);
  });

  it('L9. a running CI shows its expected end; an overdue one reads OVERDUE and never passed', () => {
    const running = fx.item({ id: 'LG-402', owner: fx.session('7e'), run: fx.runView() });
    const fake = install({ show: fx.okShow(running, []) });
    const r = ledger(fake, ['show', 'LG-402']);
    assert.equal(r.status, 0, r.stderr);
    const out = lines(r.stdout);
    assert.match(out[0], / · CI running until 2026-12-10T18:10:00Z$/);
    assert.ok(out.includes('ci: LG-410 running, expected end 2026-12-10T18:10:00Z'), r.stdout);

    fake.setScenario({ show: fx.okShow(fx.item({ id: 'LG-402', owner: fx.session('7e'), run: fx.runView({ overdue: true }) }), []) });
    const late = ledger(fake, ['show', 'LG-402']);
    const lateOut = lines(late.stdout);
    assert.match(lateOut[0], / · CI OVERDUE: no result by 2026-12-10T18:10:00Z \(not passed\)$/);
    assert.ok(lateOut.includes('ci: LG-410 OVERDUE: expected end 2026-12-10T18:10:00Z passed with no result (not passed)'), late.stdout);
    for (const s of [r.stdout, late.stdout]) assert.ok(!/CI passed/i.test(s), s);

    fake.setScenario({ list: fx.okList([running]) });
    const listed = ledger(fake, ['list', '--repo', 'AOCyberAI/aodex']);
    assert.match(lines(listed.stdout)[0], / · CI running until 2026-12-10T18:10:00Z$/);
  });

  it('L10. a claim that touches what another item touches prints the overlap on line 2', () => {
    const claim = fx.claimView({ key: 'LG-402', owner: fx.session('7e') });
    const fake = install({ claim: [fx.okClaim(claim, { overlaps: [fx.overlapView()] }), fx.okClaim(claim)] });
    const r = ledger(fake, ['claim', 'LG-402', '--touches', 'billing,dashboard', '--session-id', E7]);
    assert.equal(r.status, 0, r.stderr);
    const out = lines(r.stdout);
    assert.equal(out[0], 'claimed LG-402 (lease until 2026-12-10T18:30:00Z)');
    assert.equal(out[1], 'overlap: LG-405 (3f, building) also touches dashboard: talk to them before building');
    assert.deepEqual(calls(fake), [['claim', 'LG-402', '--touches', 'billing,dashboard', '--json']]);

    const quiet = ledger(fake, ['claim', 'LG-402', '--touches', 'billing,dashboard', '--session-id', E7]);
    assert.deepEqual(lines(quiet.stdout), ['claimed LG-402 (lease until 2026-12-10T18:30:00Z)'], 'no overlaps, no overlap line');
  });
});

describe('aof-tools ledger heartbeat: one beat, or the binary\'s own loop (TRD 83-11)', () => {
  const BEATS = 'beat 1\nbeat 2\nthe session that started this heartbeat has ended; stopping\n';

  it('L11. heartbeat without --every is one beat the client renders', () => {
    const fake = install({ heartbeat: fx.okHeartbeat([fx.laneClaimView()]) });
    const r = ledger(fake, ['heartbeat', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `heartbeat: renewed ${LANE} until 2026-12-10T17:30:00Z\n`);
    assert.deepEqual(calls(fake), [['heartbeat', '--json']]);
  });

  it('L12. heartbeat --every runs the binary once in passthrough: its lines as printed, no --json, no client timeout', () => {
    const fake = install({ heartbeat: { code: 0, stdout: BEATS } });
    const r = ledger(fake, ['heartbeat', '--every', '5m', '--keys', 'lane:*', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, BEATS, 'the binary\'s own lines, untouched');
    const beats = fake.readCalls().filter((c) => c.argv[0] === 'heartbeat');
    assert.equal(beats.length, 1, 'exactly one heartbeat process: the client never loops');
    assert.deepEqual(beats[0].argv, ['heartbeat', '--every', '5m', '--keys', 'lane:*']);
    assert.equal(beats[0].env.AOFORGE_SESSION_ID, A5);
    assert.equal(beats[0].env.AOFORGE_HARNESS, 'claude');

    fake.setScenario({ heartbeat: fx.slow({ code: 0, stdout: BEATS }, 2000) });
    const slow = ledger(fake, ['heartbeat', '--every', '5m', '--session-id', A5], { extra: { AOFORGE_WORK_LEDGER_TIMEOUT_MS: '300' } });
    assert.equal(slow.status, 0, slow.stderr);
    assert.equal(slow.stdout, BEATS);
    assert.equal(fake.readCalls().filter((c) => c.argv[0] === 'version').length, 1, 'one handshake for the session');
  });

  it('L13. --while-pid is forwarded as typed; the client adds none of its own, and the child env keeps CLAUDE_PID', () => {
    const fake = install({ heartbeat: { code: 0, stdout: BEATS } });
    ledger(fake, ['heartbeat', '--every', '5m', '--keys', 'lane:*', '--while-pid', '4242', '--session-id', A5]);
    ledger(fake, ['heartbeat', '--every', '5m', '--session-id', A5], { extra: { CLAUDE_PID: '777' } });
    assert.deepEqual(calls(fake), [
      ['heartbeat', '--every', '5m', '--keys', 'lane:*', '--while-pid', '4242'],
      ['heartbeat', '--every', '5m'],
    ]);

    const client = require('./work-ledger-client.cjs');
    const seen = [];
    client._resetClient();
    client._setRunner((bin, argv, options) => {
      seen.push({ argv, env: options.env, stdio: options.stdio, timeout: options.timeout });
      if (argv[0] === 'version') return { status: 0, stdout: JSON.stringify(fx.versionOk().json), stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    });
    try {
      const res = client.run('heartbeat', ['--every', '5m'], {
        env: fake.env({ CLAUDE_PID: '777' }), home: fake.home, flags: { sessionId: A5 }, needsIdentity: true, passthrough: true,
      });
      assert.equal(res.code, 0, res.message);
    } finally {
      client._resetClient();
    }
    const beat = seen.find((s) => s.argv[0] === 'heartbeat');
    assert.equal(beat.env.CLAUDE_PID, '777', 'the binary stops with the session it reads from CLAUDE_PID');
    assert.equal(beat.timeout, undefined, 'no client timeout');
    assert.deepEqual(beat.stdio, ['ignore', 'inherit', 'inherit']);
  });

  it('L14. core\'s usage and offline exits pass through; a lost claim is said; no identity spawns nothing', () => {
    const bad = install({ heartbeat: { code: 2, stderr: 'aoforge-ledger: --every 5x is not a positive duration (e.g. 5m)\n' } });
    const r2 = ledger(bad, ['heartbeat', '--every', '5x', '--session-id', A5]);
    assert.equal(r2.status, 2);
    assert.ok(r2.stderr.includes('aoforge-ledger: --every 5x is not a positive duration (e.g. 5m)'), r2.stderr);

    bad.setScenario({ heartbeat: { code: 4, stderr: 'aoforge-ledger: offline\n' } });
    assert.equal(ledger(bad, ['heartbeat', '--every', '5m', '--session-id', A5]).status, 4);

    const lost = install({ heartbeat: fx.okHeartbeat([], { skipped: [{ key: LANE, reason: 'lost', owner: fx.session('b7') }] }) });
    const r = ledger(lost, ['heartbeat', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `heartbeat: ${LANE} is no longer yours (now b7)\n`);

    const none = install({ heartbeat: { code: 0, stdout: BEATS } });
    const n = ledger(none, ['heartbeat', '--every', '5m']);
    assert.equal(n.status, 1);
    assert.match(n.stderr, /no session identity/);
    assert.deepEqual(none.readCalls(), [], 'nothing spawned');
  });

  it('L15. ledger --help lists heartbeat as long-running, for the background, stopping with the session', () => {
    const fake = install({});
    const r = ledger(fake, ['--help']);
    assert.equal(r.status, 0, r.stderr);
    const line = lines(r.stdout).find((l) => /^ {2}ledger heartbeat\b/.test(l));
    assert.ok(line, r.stdout);
    assert.match(line, /--every D/);
    assert.match(line, /long-running/);
    assert.match(line, /background/);
    assert.match(line, /stops with the session/);
    assert.deepEqual(fake.readCalls(), []);
  });
});
