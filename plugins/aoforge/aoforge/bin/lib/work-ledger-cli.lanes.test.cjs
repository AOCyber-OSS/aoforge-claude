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

// ─── Task 3: requests, decisions, gates refusals, queue and footprint (rows L15b, L16-L26) ───────────────────────────
//
// L15b. --help lists submit, withdraw, bump, pair, hold, decide, queue and footprint, and never --auto.
// L16. submit #1402 --gates <file> --priority blocker --reason ... → the request line with who decides; flags in typed
//      order; a gates path that does not exist is forwarded too (the client never opens it).
// L17. no orchestrator → the request waits, with the claim command; a stale one says so; overlaps and warnings follow.
// L18. gates-stale (the re-run line), gates-red (failing: ...), offline (exit 4), core's usage (exit 2).
// L19. wrong owner: b7 submits 7e's #1402 → exit 3 naming 7e, no takeover hint; one call.
// L20. withdraw → the withdrawal line; withdraw --reason → exit 1 naming the flag, nothing spawned; b7 → not-owner 7e.
// L21. bump, pair (both URLs in order), hold → their lines; b7 on each → exit 3 naming 7e, one call each;
//      barrier-not-alone → barriers line.
// L22. decide accept / reorder --to / reject --reason --request → the decision lines, typed order; an op core lacks is
//      core's exit 2 in core's words.
// L23. wrong orchestrator: b7 decides on a5's lane → exit 3 naming a5, the request hint, `Your change was not written.`
// L24. queue --lane eden-biz (no identity) → one lane block in the gotchas order.
// L25. two lanes in core's order; overdue and unclaimed name core's command; incomplete first, never empty; --pr with
//      nothing recorded.
// L26. footprint #1402 → the footprint lines; --map and --dir forwarded; core's exit 1 is an error line.

const pull = (n) => `https://github.com/AOCyberAI/eden-biz/pull/${n}`;
const PR = pull(1402);
const DECIDES = '; orchestrator a5 (operator mark) decides';
const only = (o, ...drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));

describe('aof-tools ledger: requests, decisions, queue and footprint (TRD 83-11)', () => {
  it('L15b. ledger --help lists the request, decision and read verbs, and never --auto', () => {
    const fake = install({});
    const r = ledger(fake, ['--help']);
    assert.equal(r.status, 0, r.stderr);
    for (const verb of ['submit', 'withdraw', 'bump', 'pair', 'hold', 'decide', 'queue', 'footprint']) {
      assert.match(r.stdout, new RegExp(`^ {2}ledger ${verb}\\b`, 'm'), verb);
    }
    assert.match(r.stdout, /ledger decide accept\|reject\|remove\|reorder <PR-URL>/);
    assert.ok(!r.stdout.includes('--auto'), 'D-RO-5: no --auto anywhere');
  });

  it('L16. submit forwards one request in typed order and says who decides; the gates file is never opened', () => {
    const fake = install({ submit: fx.okRequest(fx.request({ priority: 'blocker', reason: 'prod blocker' })) });
    const gates = fx.gatesFile(fake.root);
    const argv = ['submit', PR, '--gates', gates, '--priority', 'blocker', '--reason', 'prod blocker'];
    const r = ledger(fake, [...argv, '--session-id', E7]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [`submitted AOCyberAI/eden-biz#1402 to ${LANE} as R-17 (priority blocker)${DECIDES}`]);
    assert.deepEqual(calls(fake), [[...argv, '--json']]);

    const missing = path.join(fake.root, 'nowhere', 'gates.json');
    const m = ledger(fake, ['submit', PR, '--gates', missing, '--session-id', E7]);
    assert.equal(m.status, 0, m.stderr);
    assert.deepEqual(calls(fake)[1], ['submit', PR, '--gates', missing, '--json'], 'forwarded, not checked');
  });

  it('L17. with no orchestrator the request waits; a stale one is said; overlaps and warnings follow', () => {
    const fake = install({
      submit: [
        fx.okRequest(fx.request(), { orchestrator: null }),
        fx.okRequest(fx.request(), {
          orchestrator: { holder: fx.session('a5'), operator: fx.operator(), stale: true },
          overlaps: [fx.overlapView()],
          warnings: ['the footprint map has no subsystem for go/cmd/tool'],
        }),
      ],
    });
    const waits = ledger(fake, ['submit', PR, '--gates', 'g.json', '--session-id', E7]);
    assert.deepEqual(lines(waits.stdout), [
      `submitted AOCyberAI/eden-biz#1402 to ${LANE} as R-17 (priority normal); no orchestrator holds ${LANE}, so the request waits. ` +
        `A human operator can claim it: aof-tools ledger claim ${LANE} --operator <human>`,
    ]);
    const stale = ledger(fake, ['submit', PR, '--gates', 'g.json', '--session-id', E7]);
    assert.deepEqual(lines(stale.stdout), [
      `submitted AOCyberAI/eden-biz#1402 to ${LANE} as R-17 (priority normal)${DECIDES}, but its lane claim is stale`,
      'overlap: LG-405 (3f, building) also touches dashboard: talk to them before building',
      'warning: the footprint map has no subsystem for go/cmd/tool',
    ]);
  });

  it('L18. gates-stale and gates-red show core\'s message and the fix; offline and usage keep core\'s exit codes', () => {
    const fake = install({
      submit: [
        fx.refusal('gates-stale', { key: PR, caller: fx.session('7e') }),
        fx.refusal('gates-red', { key: PR, caller: fx.session('7e'), failed: ['go test ./...'] }),
        fx.offline(),
        fx.usage('submit: --gates needs a gates file run on the head'),
      ],
    });
    const submit = () => ledger(fake, ['submit', PR, '--gates', 'g.json', '--session-id', E7]);
    const staleGates = submit();
    assert.equal(staleGates.status, 3);
    assert.deepEqual(lines(staleGates.stdout).slice(1), [
      'Re-run the full gates on 4f1c2a9e7b3d5f6a8c0e2b4d6f8a1c3e5b7d9f02, write the gates file with that sha, then submit again.',
      'Nothing was written.',
    ]);
    assert.match(lines(staleGates.stdout)[0], /^refused \(gates-stale\): the gates ran on 9a8b7c6d/);
    const red = submit();
    assert.equal(red.status, 3);
    assert.deepEqual(lines(red.stdout).slice(1), ['failing: go test ./...', 'Nothing was written.']);
    assert.equal(submit().status, 4);
    const usage = submit();
    assert.equal(usage.status, 2);
    assert.equal(usage.stderr, 'usage: submit: --gates needs a gates file run on the head\n');
  });

  it('L19. wrong owner: b7 submitting the PR 7e submitted is exit 3 naming 7e, once, with no takeover hint', () => {
    const fake = install({ submit: fx.refusal('already-owned', { key: PR, owner: fx.session('7e'), caller: fx.session('b7') }) });
    const r = ledger(fake, ['submit', PR, '--gates', 'g.json', '--session-id', B7]);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /\b7e\b/);
    assert.ok(!r.stdout.includes('--takeover'), r.stdout);
    assert.equal(lines(r.stdout).pop(), 'Nothing was written.');
    assert.equal(calls(fake).length, 1);
  });

  it('L20. withdraw forwards no flags; --reason is refused before core; another session\'s PR is not-owner', () => {
    const withdrawal = only(fx.request({ id: 'R-18', op: 'withdraw' }), 'head', 'priority');
    const fake = install({ withdraw: fx.okRequest(withdrawal) });
    const r = ledger(fake, ['withdraw', PR, '--session-id', E7]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [`withdrawal of AOCyberAI/eden-biz#1402 requested as R-18${DECIDES}`]);
    assert.deepEqual(calls(fake), [['withdraw', PR, '--json']]);

    const extra = install({ withdraw: fx.okRequest(withdrawal) });
    const bad = ledger(extra, ['withdraw', PR, '--reason', 'x', '--session-id', E7]);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /unknown flag --reason for `ledger withdraw`/);
    assert.deepEqual(extra.readCalls(), []);

    const other = install({ withdraw: fx.refusal('not-owner', { key: PR, owner: fx.session('7e'), caller: fx.session('b7') }) });
    const o = ledger(other, ['withdraw', PR, '--session-id', B7]);
    assert.equal(o.status, 3);
    assert.match(o.stdout, /held by 7e/);
    assert.equal(calls(other).length, 1);
  });

  it('L21. bump, pair and hold print their request lines; another session is refused once each; a barrier rides alone', () => {
    const bump = only(fx.request({ id: 'R-19', op: 'bump', priority: 'blocker', reason: 'prod blocker' }), 'head');
    const pair = only(fx.request({ id: 'R-20', op: 'pair', with: pull(1405), reason: 'both touch dashboard' }), 'head', 'priority');
    const hold = only(fx.request({ id: 'R-22', op: 'hold', until: 'after #1381 lands' }), 'head', 'priority');
    const fake = install({ bump: fx.okRequest(bump), pair: fx.okRequest(pair), hold: fx.okRequest(hold) });
    const asks = {
      bump: [['bump', PR, '--priority', 'blocker', '--reason', 'prod blocker'], `bump of AOCyberAI/eden-biz#1402 to blocker requested as R-19${DECIDES}`],
      pair: [['pair', PR, pull(1405), '--reason', 'both touch dashboard'],
        `pairing AOCyberAI/eden-biz#1402 with AOCyberAI/eden-biz#1405 requested as R-20${DECIDES}`],
      hold: [['hold', PR, '--until', 'after #1381 lands'], `hold of AOCyberAI/eden-biz#1402 until after #1381 lands requested as R-22${DECIDES}`],
    };
    for (const [verb, [argv, line]] of Object.entries(asks)) {
      const r = ledger(fake, [...argv, '--session-id', E7]);
      assert.equal(r.status, 0, `${verb}: ${r.stderr}`);
      assert.deepEqual(lines(r.stdout), [line], verb);
    }
    assert.deepEqual(calls(fake), Object.values(asks).map(([argv]) => [...argv, '--json']));

    const notMine = fx.refusal('not-owner', { key: PR, owner: fx.session('7e'), caller: fx.session('b7') });
    const other = install({ bump: notMine, pair: notMine, hold: notMine });
    for (const [verb, [argv]] of Object.entries(asks)) {
      const r = ledger(other, [...argv, '--session-id', B7]);
      assert.equal(r.status, 3, verb);
      assert.match(r.stdout, /held by 7e/, verb);
    }
    assert.equal(calls(other).length, 3, 'one call each, never retried');

    const barrier = install({ pair: fx.refusal('barrier-not-alone', { key: PR, caller: fx.session('7e'), barriers: ['migration'] }) });
    const b = ledger(barrier, [...asks.pair[0], '--session-id', E7]);
    assert.equal(b.status, 3);
    assert.match(lines(b.stdout)[0], /^refused \(barrier-not-alone\): .*a barrier lands alone \(migration\)$/);
    assert.deepEqual(lines(b.stdout).slice(1), ['barriers: migration', 'Nothing was written.']);
  });

  it('L22. decide prints the decision; flags are forwarded as typed; an op core lacks is core\'s exit 2', () => {
    const fake = install({
      decide: [
        fx.okDecide(),
        fx.okDecide({ decision: { id: 'D-32', op: 'reorder', pr: pull(1405), position: 1 } }),
        fx.okDecide({ decision: { id: 'D-33', op: 'reject', pr: pull(1411), reason: 'no gate evidence', answers: ['R-21'] } }),
        fx.usage('decide: batch names contract 1.2'),
      ],
    });
    const accept = ledger(fake, ['decide', 'accept', PR, '--session-id', A5]);
    assert.equal(accept.status, 0, accept.stderr);
    assert.deepEqual(lines(accept.stdout), ['decided accept AOCyberAI/eden-biz#1402 (D-31), answering R-17']);
    const reorder = ledger(fake, ['decide', 'reorder', pull(1405), '--to', '1', '--session-id', A5]);
    assert.deepEqual(lines(reorder.stdout), ['decided reorder AOCyberAI/eden-biz#1405 (D-32), position 1']);
    const reject = ledger(fake, ['decide', 'reject', pull(1411), '--reason', 'no gate evidence', '--request', 'R-21', '--session-id', A5]);
    assert.deepEqual(lines(reject.stdout), ['decided reject AOCyberAI/eden-biz#1411 (D-33), answering R-21']);
    const batch = ledger(fake, ['decide', 'batch', PR, '--session-id', A5]);
    assert.equal(batch.status, 2);
    assert.equal(batch.stderr, 'usage: decide: batch names contract 1.2\n');
    assert.deepEqual(calls(fake), [
      ['decide', 'accept', PR, '--json'],
      ['decide', 'reorder', pull(1405), '--to', '1', '--json'],
      ['decide', 'reject', pull(1411), '--reason', 'no gate evidence', '--request', 'R-21', '--json'],
      ['decide', 'batch', PR, '--json'],
    ]);
  });

  it('L23. wrong orchestrator: b7 deciding on a5\'s lane is exit 3 naming a5, with the request hint, once', () => {
    const fake = install({ decide: fx.refusal('not-orchestrator', { key: LANE, owner: fx.session('a5'), caller: fx.session('b7') }) });
    const r = ledger(fake, ['decide', 'accept', PR, '--session-id', B7]);
    assert.equal(r.status, 3);
    assert.deepEqual(lines(r.stdout), [
      `refused (not-orchestrator): ${LANE} is held by a5: only the lane's orchestrator decides on its queue`,
      'Send a request instead: aof-tools ledger submit|withdraw|bump|pair|hold',
      `see the lane: aof-tools ledger queue --pr ${PR}`,
      'Your change was not written.',
    ]);
    assert.equal(calls(fake).length, 1);

    const lane = ledger(fake, ['decide', 'accept', PR, '--lane', 'lane:eden-biz', '--session-id', B7]);
    assert.ok(lines(lane.stdout).includes('see the lane: aof-tools ledger queue --lane lane:eden-biz'), lane.stdout);
  });

  const withdrawalMark = { id: 'R-20', by: fx.session('3f'), at: fx.fixedTime(-12), age: '12m' };
  const r21 = { id: 'R-21', op: 'bump', pr: pull(1405), by: fx.session('c1'), at: fx.fixedTime(-45), age: '45m', priority: 'blocker', reason: 'tax day' };
  const edenLane = fx.queueLane({
    candidates: [
      fx.candidate({ priority: 'blocker' }),
      fx.candidate({ position: 2, pr: pull(1410), footprint: { subsystems: ['billing'], barriers: ['migration'], risk: [], tests: [], full: false, blast: 4 } }),
      fx.candidate({
        position: 3, pr: pull(1405), submitted_by: fx.session('3f'),
        footprint: { subsystems: ['dashboard'], barriers: [], risk: [], tests: [], full: false, blast: 1 },
        withdrawal_requested: withdrawalMark,
      }),
    ],
    batches: [fx.batch({ id: 'LG-301' })],
    pending: [r21],
    unanswered: [r21],
    withdrawals: [{ id: 'R-20', pr: pull(1405), by: fx.session('3f'), at: fx.fixedTime(-12), age: '12m', paired: [] }],
  });
  const EDEN_BLOCK = [
    `${LANE}: orchestrator a5 (operator mark), lease until 2026-12-10T17:30:00Z`,
    'Candidates (3):',
    '  1. AOCyberAI/eden-biz#1402 [blocker] 7e — billing, dashboard',
    '  2. AOCyberAI/eden-biz#1410 [normal] 7e — billing; barrier migration (rides alone)',
    '  3. AOCyberAI/eden-biz#1405 [normal] 3f — dashboard; WITHDRAWAL REQUESTED by 3f, 12m ago',
    'Open batches: LG-301',
    'Pending (1):',
    '  R-21 bump AOCyberAI/eden-biz#1405 by c1, 45m ago',
    'Unanswered for over one lease (1):',
    '  R-21 bump AOCyberAI/eden-biz#1405 by c1, 45m ago',
    'Withdrawals (1):',
    '  R-20 AOCyberAI/eden-biz#1405 by 3f, 12m ago: waiting',
  ];

  it('L24. queue --lane needs no identity and prints core\'s lane block in order', () => {
    const fake = install({ queue: fx.okQueue([edenLane]) });
    const r = ledger(fake, ['queue', '--lane', 'eden-biz']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), EDEN_BLOCK);
    assert.deepEqual(calls(fake), [['queue', '--lane', 'eden-biz', '--json']]);
  });

  it('L25. every lane in core\'s order; overdue and unclaimed name core\'s command; incomplete is never empty', () => {
    const aodex = 'lane:AOCyberAI/aodex@main';
    const aoid = 'lane:AOCyberAI/aoid@main';
    const overdue = fx.queueLane({
      lane: aodex, queue: 'LG-310', candidates: [],
      orchestrator: fx.laneRow({
        status: 'overdue', lease_until: fx.fixedTime(-15),
        takeover: `aoforge-ledger claim ${aodex} --takeover --operator <human> --reason "<why>"`,
      }),
    });
    const unclaimed = fx.queueLane({
      lane: aoid, queue: '', candidates: [],
      orchestrator: fx.laneRow({
        holder: null, operator: null, lease_until: null, heartbeat_at: null, status: 'unclaimed', queue_owner: null,
        takeover: `aoforge-ledger claim ${aoid} --operator <human>`,
      }),
    });
    const fake = install({
      queue: [
        fx.okQueue([edenLane, overdue, unclaimed]),
        fx.okQueue([], { incomplete: [{ id: 'LG-300', error: 'boom' }] }),
        fx.okQueue([], { pr: PR, nothing_recorded: true }),
        fx.okQueue([]),
      ],
    });
    const all = lines(ledger(fake, ['queue']).stdout);
    assert.deepEqual(all.slice(0, EDEN_BLOCK.length), EDEN_BLOCK);
    const overdueAt = all.indexOf(`${aodex}: orchestrator a5 OVERDUE since 2026-12-10T16:45:00Z; take over: aof-tools ledger claim ${aodex} --takeover --operator <human> --reason "<why>"`);
    const unclaimedAt = all.indexOf(`${aoid}: no orchestrator. A human operator can claim it: aof-tools ledger claim ${aoid} --operator <human>`);
    assert.ok(overdueAt > EDEN_BLOCK.length && unclaimedAt > overdueAt, all.join('\n'));
    assert.equal(all[overdueAt + 1], 'Candidates (0): none.');

    const incomplete = lines(ledger(fake, ['queue']).stdout);
    assert.equal(incomplete[0], 'INCOMPLETE: could not read LG-300: boom');
    assert.ok(!incomplete.includes('none.') && !incomplete.includes('no laned repos.'), incomplete.join('\n'));

    assert.deepEqual(lines(ledger(fake, ['queue', '--pr', PR]).stdout), ['nothing recorded for AOCyberAI/eden-biz#1402']);
    assert.deepEqual(lines(ledger(fake, ['queue']).stdout), ['no laned repos.']);
  });

  it('L26. footprint prints core\'s footprint; --map and --dir are forwarded; core\'s error is an error line', () => {
    const fake = install({ footprint: [fx.okFootprint(), fx.failure('gh: could not resolve to a PullRequest')] });
    const r = ledger(fake, ['footprint', PR, '--map', '../maps/eden-biz.yml', '--dir', '../eden-biz']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(lines(r.stdout), [
      'footprint of AOCyberAI/eden-biz#1402 at 1402c0ffee5b (map .aoforge/footprint.yml)',
      'subsystems: billing, dashboard',
      'barriers: none',
      'risk: none',
      'writes: none',
      'reads: none',
      'tests: none',
      'cross-repo: none',
      'size: 7 files, +180 -32; blast 2',
    ]);
    assert.deepEqual(calls(fake), [['footprint', PR, '--map', '../maps/eden-biz.yml', '--dir', '../eden-biz', '--json']]);
    const err = ledger(fake, ['footprint', PR]);
    assert.equal(err.status, 1);
    assert.equal(err.stderr, 'error: gh: could not resolve to a PullRequest\n');
  });
});
