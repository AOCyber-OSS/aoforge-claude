'use strict';

/**
 * Tests for work-ledger-cli.cjs (TRD 83-03, WLC-01, WLC-02, WLC-08): `aof-tools ledger <verb>` for core's slice-1 verbs,
 * spawned as a person or an agent runs it, against 83-01's fake aoforge-ledger (AOFORGE_LEDGER_BIN in `fake.env()`).
 * A5, B7 and 7E are the 83-01 fixed session UUIDs (`session(name).session_id`).
 *
 * Test list, outermost first (the spawned CLI, then parseLedgerArgs):
 *
 * Spawned CLI:
 *  1. `ledger claim LG-212 --session-id A5` → exit 0, `claimed LG-212 (lease until ...)`; the fake's log is `version
 *     --json`, `claim LG-212 --json`; the child env names a5 and harness claude; no `--session` in argv.
 *  2. Claim race, a5 then b7: a5 exit 0; b7 exit 3, `refused (already-owned): LG-212 is claimed by a5`, the takeover
 *     hint, `Nothing was written.`; one claim call per session and nothing after the refusal (wrong-session isolation).
 *  3. `ledger update LG-212 --state in-ci --link <u1> --link <u2> --session-id A5` → exit 0, core's change line; both
 *     links forwarded in order.
 *  4. Wrong-owner update (b7 holds it): exit 3 naming b7, `this session is a5.`, `Your change was not written.`; one
 *     update call only.
 *  5. `ledger release LG-212 --to b7` → `handed LG-212 to b7`; a wrong-owner release → exit 3 naming the owner,
 *     `Nothing was written.`
 *  6. `ledger new --type batch ...` → `created LG-230 [batch] ...`; `new --type task ... --batch LG-300` refused
 *     not-owner (7e) → exit 3 naming 7e; `new --type test-run ... --for lane:eden-biz` forwards `--for`.
 *  7. `ledger list --mine` with no identity → exit 1 `no session identity`, nothing spawned; `list --repo R` with no
 *     identity → exit 0; `list --mine` with only CLAUDE_CODE_SESSION_ID=A5 → identity a5.
 *  7b. #209: `--session-id LG-285-waiter` (CLAUDE_CODE_SESSION_ID=A5 set) → exit 2 naming --session-id, nothing
 *     spawned, so nothing recorded under a5; AOFORGE_SESSION_ID=b7-session → exit 2 naming it; `name` the same; a
 *     valid UUID unchanged.
 *  7c. #209: CLAUDE_CODE_SESSION_ID=junk → the warning on stderr, the list on stdout, exit 0.
 *  8. `ledger list --mine` answered `okList([])` → `no items match.`; `list --link <PR URL>` forwarded.
 *  9. `ledger show LG-212` → owner, state, lease, links, events; a stale item shows `stale`.
 * 10. `ledger board` → core's markdown verbatim; `board --publish` → `published` and the issue; refused not-owner →
 *     exit 3 naming the owner.
 * 11. `ledger import --from items.yaml --dry-run` → forwarded with --json, exit 0, rendered counts; without identity
 *     → exit 1, nothing spawned; `import --harvest` → exit 1 naming the flag, nothing spawned; a 2 s import under
 *     AOFORGE_WORK_LEDGER_TIMEOUT_MS=300 → exit 0 (import has no client timeout).
 * 12. `--raw` and `--json` print core's JSON unchanged; with a refusal the exit stays 3.
 * 13. Offline: exit 4, the ledger is unknown, not empty; nothing was written.
 * 14. Usage passthrough: core exit 2 → exit 2, `usage: ...`.
 * 15. No binary: each of the 8 verbs → exit 1 with the install message; AOFORGE_LEDGER_BIN at a missing file →
 *     exit 1 naming it.
 * 16. Incompatible binary (too new, too old): each verb exit 1 with its upgrade message; only `version` was called.
 * 17. Handshake reuse: two `ledger list` runs with one session id → one `version` call.
 * 18. `ledger claim LG-212 --bogus` → exit 1 naming `--bogus`, nothing spawned; `ledger frobnicate` → exit 1 listing
 *     the verbs; `ledger` alone → exit 1 usage.
 * 19. `ledger --help` → exit 0, the 8 verbs and the exit-code line, nothing spawned.
 * 20. Core's sign-in error (exit 1) → exit 1, core's error and the sign-in hint; no other spawn follows.
 * 21. A title with an ESC byte prints `?`; core's `aoforge-ledger claim ...` in a warning prints `aof-tools ledger
 *     claim ...`.
 *
 * Units:
 * 22. parseLedgerArgs(['claim', 'LG-1', '--session', 'zz', '--json']) → {verb, forward: ['LG-1'], flags: {session:
 *     'zz'}, json: true}.
 *
 * Hermetic: every fake lives under os.tmpdir() (TMPDIR points at a scratch dir), HOME is the fake's, the caller's
 * ledger and session variables are dropped; no real aoforge-ledger, no GitHub, no real ~/.claude.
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
const PR_URL = 'https://github.com/AOCyberAI/eden-biz/pull/1429';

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

/** Runs `aof-tools ledger <args>` in the fake's root with `env` (default: the fake's sandbox env plus `extra`). */
function ledger(fake, args, { env, extra } = {}) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], {
    cwd: fake.root,
    encoding: 'utf8',
    env: env || fake.env(extra),
    timeout: 60000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}

/** The argv of every call the fake logged. */
const argvs = (fake) => fake.readCalls().map((c) => c.argv);

/** One hand-written items.yaml entry in core's importer.Entry JSON shape (importer/importer.go). */
const entry = (ref, type, state, o = {}) => ({
  ref, type, repo: 'AOCyberAI/eden-biz', title: `${ref} title`, state, confidence: 'high', ...o,
});

/**
 * `import`'s answer (protocol.md §4, importer/FORMAT.md; service/import.go ImportView): `{ok, dry_run, plan: {create_batches,
 * create_tasks, repair, claims, skips, conflicts}, created, claimed, repaired, skipped, conflicts}`. The default is a dry
 * run of one batch and two tasks, two claims and one skip; `o` overrides top-level keys. Hand-written: 83-01's module
 * has no import builder and is not changed here.
 */
function okImport(o = {}) {
  const owner = fx.session('a5');
  return {
    code: 0,
    json: {
      ok: true,
      dry_run: true,
      plan: {
        create_batches: [entry('rc146', 'batch', 'local-green')],
        create_tasks: [entry('kpi-tile', 'task', 'in-ci', { batch: 'rc146' }), entry('webhook', 'task', 'queued')],
        repair: [],
        claims: [{ ref: 'rc146', owner }, { ref: 'kpi-tile', owner }],
        skips: [{ ref: 'old-task', key: 'LG-17', notes: ['already imported as LG-17'] }],
        conflicts: [],
      },
      created: [],
      claimed: [],
      repaired: [],
      skipped: [{ ref: 'old-task', key: 'LG-17', notes: ['already imported as LG-17'] }],
      conflicts: [],
      ...o,
    },
  };
}

describe('aof-tools ledger: spawned against the fake aoforge-ledger', () => {
  it('1. claim runs core with the identity in the child env and prints the claim', () => {
    const fake = install({ claim: fx.okClaim(fx.claimView({ owner: fx.session('a5') })) });
    const r = ledger(fake, ['claim', 'LG-212', '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'claimed LG-212 (lease until 2026-12-10T18:30:00Z)\n');
    const calls = fake.readCalls();
    assert.deepEqual(calls.map((c) => c.argv), [['version', '--json'], ['claim', 'LG-212', '--json']]);
    const claim = calls[1];
    assert.equal(claim.env.AOFORGE_SESSION_NAME, 'a5');
    assert.equal(claim.env.AOFORGE_SESSION_ID, A5);
    assert.equal(claim.env.AOFORGE_HARNESS, 'claude');
    for (const c of calls) assert.ok(!c.argv.includes('--session') && !c.argv.includes('--session-id'), c.argv.join(' '));
  });

  it('2. claim race: the second session is refused with the owner named, and nothing follows the refusal', () => {
    const fake = install({
      claim: [
        fx.okClaim(fx.claimView({ owner: fx.session('a5') })),
        fx.refusal('already-owned', { owner: fx.session('a5'), caller: fx.session('b7') }),
      ],
    });
    const a5 = ledger(fake, ['claim', 'LG-212', '--session-id', A5]);
    assert.equal(a5.status, 0, a5.stderr);
    const b7 = ledger(fake, ['claim', 'LG-212', '--session-id', B7]);
    assert.equal(b7.status, 3, b7.stderr);
    const lines = b7.stdout.trimEnd().split('\n');
    assert.equal(lines[0], 'refused (already-owned): LG-212 is claimed by a5');
    assert.match(b7.stdout, /take it over only once it is stale: aof-tools ledger claim LG-212 --takeover --reason "<why>"/);
    assert.equal(lines[lines.length - 1], 'Nothing was written.');

    // Wrong-session isolation: one claim per session, each under its own identity, and the refusal is the last call.
    const calls = fake.readCalls().filter((c) => c.argv[0] === 'claim');
    assert.deepEqual(calls.map((c) => c.env.AOFORGE_SESSION_NAME), ['a5', 'b7']);
    assert.deepEqual(calls.map((c) => c.env.AOFORGE_SESSION_ID), [A5, B7]);
    assert.deepEqual(argvs(fake).at(-1), ['claim', 'LG-212', '--json'], 'no call after the refusal');
  });

  it('3. update forwards --state and every --link in order and prints core\'s change line', () => {
    const fake = install({ update: fx.okUpdate(fx.item({ owner: fx.session('a5') })) });
    const url1 = 'https://github.com/AOCyberAI/aodex/pull/1626';
    const url2 = 'https://github.com/AOCyberAI/aodex/actions/runs/42';
    const r = ledger(fake, ['update', 'LG-212', '--state', 'in-ci', '--link', url1, '--link', url2, '--session-id', A5]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'LG-212: local-green → in-ci\n');
    assert.deepEqual(argvs(fake).at(-1), ['update', 'LG-212', '--state', 'in-ci', '--link', url1, '--link', url2, '--json']);
  });

  it('4. an update on another session\'s item names the owner and says the change was not written', () => {
    const fake = install({ update: fx.refusal('not-owner', { owner: fx.session('b7') }) });
    const r = ledger(fake, ['update', 'LG-212', '--state', 'in-ci', '--session-id', A5]);
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stdout, /^refused \(not-owner\): LG-212 is held by b7$/m);
    assert.match(r.stdout, /^this session is a5\.$/m);
    assert.match(r.stdout, /Your change was not written\.\n$/);
    assert.equal(argvs(fake).filter((a) => a[0] === 'update').length, 1, 'one update call only');
  });

  it('5. release hands an item over; a release of another session\'s item is refused naming the owner', () => {
    const fake = install({
      release: [
        fx.okRelease('LG-212', { to: fx.session('b7') }),
        fx.refusal('not-owner', { owner: fx.session('7e') }),
      ],
    });
    const handed = ledger(fake, ['release', 'LG-212', '--to', 'b7', '--session-id', A5]);
    assert.equal(handed.status, 0, handed.stderr);
    assert.equal(handed.stdout, 'handed LG-212 to b7\n');
    assert.deepEqual(argvs(fake).at(-1), ['release', 'LG-212', '--to', 'b7', '--json']);

    const refused = ledger(fake, ['release', 'LG-212', '--session-id', A5]);
    assert.equal(refused.status, 3, refused.stderr);
    assert.match(refused.stdout, /^refused \(not-owner\): LG-212 is held by 7e$/m);
    assert.match(refused.stdout, /Nothing was written\.\n$/);
  });

  it('6. new creates a batch, is refused on another session\'s batch, and forwards --for for a test run', () => {
    const run = fx.item({ id: 'LG-231', type: 'test-run', title: 'CI rc1', repo: 'AOCyberAI/eden-biz', state: 'running' });
    const fake = install({
      new: [
        fx.okItem(fx.batch()),
        fx.refusal('not-owner', { key: 'LG-300', owner: fx.session('7e') }),
        fx.okItem(run),
      ],
    });
    const created = ledger(fake, ['new', '--type', 'batch', '--repo', 'AOCyberAI/eden-biz', '--title', 'eden-biz rc.146',
      '--link', PR_URL, '--session-id', A5]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(created.stdout, 'created LG-230 [batch] AOCyberAI/eden-biz — eden-biz rc.146\n');
    assert.deepEqual(argvs(fake).at(-1),
      ['new', '--type', 'batch', '--repo', 'AOCyberAI/eden-biz', '--title', 'eden-biz rc.146', '--link', PR_URL, '--json']);

    const refused = ledger(fake, ['new', '--type', 'task', '--repo', 'AOCyberAI/eden-biz', '--title', 'fix the KPI tile',
      '--batch', 'LG-300', '--session-id', A5]);
    assert.equal(refused.status, 3, refused.stderr);
    assert.match(refused.stdout, /^refused \(not-owner\): LG-300 is held by 7e$/m);
    assert.match(refused.stdout, /Nothing was written\.\n$/);

    const testRun = ledger(fake, ['new', '--type', 'test-run', '--repo', 'AOCyberAI/eden-biz', '--title', 'CI rc1',
      '--for', 'lane:eden-biz', '--session-id', E7]);
    assert.equal(testRun.status, 0, testRun.stderr);
    assert.deepEqual(argvs(fake).at(-1),
      ['new', '--type', 'test-run', '--repo', 'AOCyberAI/eden-biz', '--title', 'CI rc1', '--for', 'lane:eden-biz', '--json']);
    assert.equal(fake.readCalls().at(-1).env.AOFORGE_SESSION_NAME, '7e');
  });

  it('7. list --mine needs an identity and spawns nothing without one; a plain list does not; CLAUDE_CODE_SESSION_ID counts', () => {
    const fake = install({ list: fx.okList([fx.item()]) });
    const mine = ledger(fake, ['list', '--mine']);
    assert.equal(mine.status, 1);
    assert.match(mine.stderr, /no session identity/);
    assert.equal(mine.stdout, '');
    assert.deepEqual(argvs(fake), [], 'nothing spawned, not even version');

    const all = ledger(fake, ['list', '--repo', 'AOCyberAI/aodex']);
    assert.equal(all.status, 0, all.stderr);
    assert.match(all.stdout, /^LG-212 \[task in-ci\] AOCyberAI\/aodex — aodex#1626 paused UI \(b7\)$/m);
    assert.deepEqual(argvs(fake).at(-1), ['list', '--repo', 'AOCyberAI/aodex', '--json']);

    const viaClaude = ledger(fake, ['list', '--mine'], { extra: { CLAUDE_CODE_SESSION_ID: A5 } });
    assert.equal(viaClaude.status, 0, viaClaude.stderr);
    const last = fake.readCalls().at(-1);
    assert.deepEqual(last.argv, ['list', '--mine', '--json']);
    assert.equal(last.env.AOFORGE_SESSION_NAME, 'a5');
    assert.equal(last.env.AOFORGE_SESSION_ID, A5);
  });

  it('7b. #209: a --session-id or AOFORGE_SESSION_ID that is not a UUID exits 2 naming its source; nothing is spawned or recorded under the real session', () => {
    const fake = install({ claim: fx.okClaim(fx.claimView({ owner: fx.session('a5') })), list: fx.okList([fx.item()]) });
    // The real session is a5 (CLAUDE_CODE_SESSION_ID); a test names a waiter that is not a UUID.
    const flag = ledger(fake, ['claim', 'LG-285', '--session-id', 'LG-285-waiter'], { extra: { CLAUDE_CODE_SESSION_ID: A5 } });
    assert.equal(flag.status, 2, flag.stderr);
    assert.equal(flag.stdout, '');
    assert.equal(flag.stderr, 'error: --session-id="LG-285-waiter" refused: not a session UUID. Nothing was run; the work ledger never uses CLAUDE_CODE_SESSION_ID in its place.\n');
    assert.deepEqual(argvs(fake), [], 'nothing spawned, not even version: no write under a5');

    const envBad = ledger(fake, ['list', '--repo', 'AOCyberAI/aodex'], { extra: { AOFORGE_SESSION_ID: 'b7-session', CLAUDE_CODE_SESSION_ID: A5 } });
    assert.equal(envBad.status, 2, envBad.stderr);
    assert.match(envBad.stderr, /^error: AOFORGE_SESSION_ID="b7-session" refused: not a session UUID\./);
    assert.deepEqual(argvs(fake), []);

    const named = ledger(fake, ['name', '--session-id', 'not-a-uuid'], { extra: { CLAUDE_CODE_SESSION_ID: A5 } });
    assert.equal(named.status, 2, named.stderr);
    assert.match(named.stderr, /^error: --session-id="not-a-uuid" refused/);

    // A valid UUID is unchanged.
    const ok = ledger(fake, ['claim', 'LG-285', '--session-id', A5]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(fake.readCalls().at(-1).env.AOFORGE_SESSION_ID, A5);
  });

  it('7c. #209: resolveIdentity\'s warnings reach stderr (a CLAUDE_CODE_SESSION_ID that is not a UUID); stdout is unchanged', () => {
    const fake = install({ list: fx.okList([fx.item()]) });
    const r = ledger(fake, ['list', '--repo', 'AOCyberAI/aodex'], { extra: { CLAUDE_CODE_SESSION_ID: 'junk' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^LG-212 /m);
    assert.equal(r.stderr, 'warning: CLAUDE_CODE_SESSION_ID="junk" ignored: not a session UUID\n');
  });

  it('8. an empty list says so; list --link forwards the URL', () => {
    const fake = install({ list: fx.okList([]) });
    const mine = ledger(fake, ['list', '--mine', '--session-id', A5]);
    assert.equal(mine.status, 0, mine.stderr);
    assert.equal(mine.stdout, 'no items match.\n');

    const linked = ledger(fake, ['list', '--link', PR_URL]);
    assert.equal(linked.status, 0, linked.stderr);
    assert.deepEqual(argvs(fake).at(-1), ['list', '--link', PR_URL, '--json']);
  });

  it('9. show prints the owner, state, lease, links and events; a stale item says stale', () => {
    const fake = install({
      show: [
        fx.okShow(),
        fx.okShow(fx.item({ stale: true, lease_until: fx.fixedTime(-10) })),
      ],
    });
    const r = ledger(fake, ['show', 'LG-212']);
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trimEnd().split('\n');
    assert.equal(lines[0], 'LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (b7)');
    assert.ok(lines.includes('owner: b7 (claude, mark)'), r.stdout);
    assert.ok(lines.includes('lease until 2026-12-10T18:30:00Z'), r.stdout);
    assert.ok(lines.includes('links:') && lines.includes('  pr https://github.com/AOCyberAI/aodex/pull/1626'), r.stdout);
    assert.ok(lines.includes('events (1):'), r.stdout);
    assert.match(r.stdout, /^ {2}#1 2026-12-10T16:30:00Z aoforge-ledger\[bot\] state local-green → in-ci/m);
    assert.deepEqual(argvs(fake).at(-1), ['show', 'LG-212', '--json']);

    const stale = ledger(fake, ['show', 'LG-212']);
    assert.equal(stale.status, 0, stale.stderr);
    assert.match(stale.stdout, /\(b7, stale\)/);
    assert.match(stale.stdout, /^lease until 2026-12-10T16:50:00Z, stale$/m);
  });

  it('10. board prints core\'s markdown verbatim; --publish names the issue; a refused publish names the owner', () => {
    const board = fx.okBoard();
    const fake = install({
      board: [
        board,
        fx.okBoard(undefined, { published: true, issue: 7 }),
        fx.refusal('not-owner', { key: 'LG-1', owner: fx.session('c1') }),
      ],
    });
    const plain = ledger(fake, ['board']);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stdout, `${board.json.markdown.replace(/\n$/, '')}\n`);
    assert.deepEqual(argvs(fake), [['version', '--json'], ['board', '--json']], 'a plain board needs no identity');

    const published = ledger(fake, ['board', '--publish', '--session-id', A5]);
    assert.equal(published.status, 0, published.stderr);
    assert.ok(published.stdout.startsWith('# Work ledger\n'), published.stdout);
    assert.match(published.stdout, /^published the Work board to issue #7$/m);
    assert.deepEqual(argvs(fake).at(-1), ['board', '--publish', '--json']);

    const refused = ledger(fake, ['board', '--publish', '--session-id', A5]);
    assert.equal(refused.status, 3, refused.stderr);
    assert.match(refused.stdout, /^refused \(not-owner\): LG-1 is held by c1$/m);

    const anonymous = ledger(fake, ['board', '--publish']);
    assert.equal(anonymous.status, 1);
    assert.match(anonymous.stderr, /no session identity/);
    assert.equal(argvs(fake).filter((a) => a[0] === 'board').length, 3, 'a publish without an identity spawns nothing');
  });

  it('11. import passes through to core with counts rendered, needs an identity, refuses --harvest and has no client timeout', () => {
    const fake = install({ import: okImport() });
    const dry = ledger(fake, ['import', '--from', 'items.yaml', '--dry-run', '--session-id', A5]);
    assert.equal(dry.status, 0, dry.stderr);
    assert.deepEqual(argvs(fake).at(-1), ['import', '--from', 'items.yaml', '--dry-run', '--json']);
    assert.equal(dry.stdout, [
      'dry run: nothing was written',
      'plan: create 1 batches and 2 tasks, repair 0, claim 2, skip 1, conflicts 0',
      '',
    ].join('\n'));

    const before = argvs(fake).length;
    const anonymous = ledger(fake, ['import', '--from', 'items.yaml', '--dry-run']);
    assert.equal(anonymous.status, 1);
    assert.match(anonymous.stderr, /no session identity/);
    const harvest = ledger(fake, ['import', '--harvest', '--session-id', A5]);
    assert.equal(harvest.status, 1);
    assert.match(harvest.stderr, /unknown flag --harvest for `ledger import`/);
    assert.equal(argvs(fake).length, before, 'neither spawned anything');

    // A real import paces its writes (about 4 minutes for 80 items): no client timeout applies.
    fake.setScenario({ import: fx.slow(okImport({ dry_run: false, created: [{ ref: 'rc146', id: 'LG-230', type: 'batch', state: 'local-green' }] }), 2000) });
    const slowRun = ledger(fake, ['import', '--from', 'items.yaml', '--session-id', A5],
      { extra: { AOFORGE_WORK_LEDGER_TIMEOUT_MS: '300' } });
    assert.equal(slowRun.status, 0, slowRun.stderr);
    assert.match(slowRun.stdout, /^wrote: created 1, repaired 0, claimed 0, skipped 1, conflicts 0$/m);
    assert.doesNotMatch(slowRun.stdout, /dry run/);
  });

  it('12. --raw and --json print core\'s JSON unchanged, and a refusal still exits 3', () => {
    const won = fx.okClaim(fx.claimView({ owner: fx.session('a5') }));
    const lost = fx.refusal('already-owned', { owner: fx.session('b7') });
    const fake = install({ claim: [won, won, lost] });
    for (const flag of ['--raw', '--json']) {
      const r = ledger(fake, ['claim', 'LG-212', '--session-id', A5, flag]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), won.json, `${flag}: core's JSON`);
      assert.deepEqual(argvs(fake).at(-1), ['claim', 'LG-212', '--json'], `${flag} is not forwarded twice`);
    }
    const refused = ledger(fake, ['claim', 'LG-212', '--session-id', A5, '--json']);
    assert.equal(refused.status, 3, refused.stderr);
    assert.deepEqual(JSON.parse(refused.stdout), lost.json);
  });

  it('13. offline is exit 4: the ledger is unknown, not empty, and nothing was written', () => {
    const fake = install({ update: fx.offline() });
    const r = ledger(fake, ['update', 'LG-212', '--state', 'in-ci', '--session-id', A5]);
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stdout, /^work ledger offline: .*no such host\. The ledger is unknown, not empty; nothing was written; run it again later\.\n$/);
  });

  it('14. core\'s usage error passes through as exit 2', () => {
    const fake = install({ claim: fx.usage('claim: flag provided but not defined: -x') });
    const r = ledger(fake, ['claim', 'LG-212', '--session-id', A5]);
    assert.equal(r.status, 2);
    assert.equal(r.stderr, 'usage: claim: flag provided but not defined: -x\n');
  });

  it('15. with no binary every verb exits 1 with the install message; a wrong AOFORGE_LEDGER_BIN is named', () => {
    const fake = install({});
    const argvFor = {
      new: ['new', '--type', 'task', '--repo', 'AOCyberAI/aodex', '--title', 'T'],
      claim: ['claim', 'LG-212'],
      update: ['update', 'LG-212', '--state', 'in-ci'],
      release: ['release', 'LG-212'],
      list: ['list'],
      show: ['show', 'LG-212'],
      board: ['board'],
      import: ['import', '--from', 'items.yaml'],
    };
    assert.deepEqual(Object.keys(argvFor), ['new', 'claim', 'update', 'release', 'list', 'show', 'board', 'import']);
    for (const [verb, argv] of Object.entries(argvFor)) {
      const r = ledger(fake, [...argv, '--session-id', A5], { env: fake.envWithoutBinary() });
      assert.equal(r.status, 1, `${verb}: ${r.stderr}`);
      assert.match(r.stderr, /^error: aoforge-ledger not found \(looked in: .*\)\. Install the release this plugin needs: aof-tools ledger install/, verb);
      assert.equal(r.stdout, '', verb);
    }
    const missing = `${fake.root}/nowhere/aoforge-ledger`;
    const wrong = ledger(fake, ['list'], { extra: { AOFORGE_LEDGER_BIN: missing } });
    assert.equal(wrong.status, 1);
    assert.ok(wrong.stderr.includes(`AOFORGE_LEDGER_BIN=${missing} is not an executable file`), wrong.stderr);
    assert.deepEqual(argvs(fake), [], 'the fake was never run');
  });

  it('16. an incompatible binary fails every verb with its upgrade message, and core only answers version', () => {
    for (const [version, message] of [
      [fx.versionTooNew(), /speaks contract 2\.0 to 2\.0; this aoforge-claude speaks contract 1\.x: update the plugin/],
      [fx.versionTooOld(), /speaks contract 0\.9 to 0\.9; this aoforge-claude needs contract 1\.x: upgrade the binary: aof-tools ledger install/],
    ]) {
      const fake = install({ version });
      for (const argv of [['claim', 'LG-212'], ['list'], ['show', 'LG-212'], ['import', '--from', 'items.yaml']]) {
        const r = ledger(fake, [...argv, '--session-id', A5]);
        assert.equal(r.status, 1, `${argv[0]}: ${r.stderr}`);
        assert.match(r.stderr, message, argv[0]);
      }
      assert.ok(argvs(fake).every((a) => a[0] === 'version'), JSON.stringify(argvs(fake)));
    }
  });

  it('17. one handshake per session: two list runs with one session id call version once', () => {
    const fake = install({ list: fx.okList([]) });
    for (let i = 0; i < 2; i++) {
      const r = ledger(fake, ['list', '--mine', '--session-id', A5]);
      assert.equal(r.status, 0, r.stderr);
    }
    assert.deepEqual(argvs(fake), [['version', '--json'], ['list', '--mine', '--json'], ['list', '--mine', '--json']]);
  });

  it('18. an unknown flag, an unknown verb or no verb exits 1 before anything is spawned', () => {
    const fake = install({ claim: fx.okClaim() });
    const bogus = ledger(fake, ['claim', 'LG-212', '--bogus', '--session-id', A5]);
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /unknown flag --bogus for `ledger claim`; nothing was written/);

    const unknown = ledger(fake, ['frobnicate', '--session-id', A5]);
    assert.equal(unknown.status, 1);
    // TRD 83-11 added verbs: the slice-1 item verbs are listed first, in order, and later TRDs may add more.
    assert.match(unknown.stderr, /^Unknown ledger verb: frobnicate\. Available: new, claim, update, release, list, show, board, import(, [a-z]+)*\n$/);

    const none = ledger(fake, []);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /^Usage: aof-tools ledger <new\|claim\|update\|release\|list\|show\|board\|import(\|[a-z]+)*>/);
    assert.deepEqual(argvs(fake), [], 'nothing was spawned');
  });

  it('19. ledger --help lists the 8 verbs and the five exit codes, and spawns nothing', () => {
    const fake = install({});
    const r = ledger(fake, ['--help']);
    assert.equal(r.status, 0, r.stderr);
    for (const verb of ['new', 'claim', 'update', 'release', 'list', 'show', 'board', 'import']) {
      assert.match(r.stdout, new RegExp(`^ {2}ledger ${verb}\\b`, 'm'), verb);
    }
    assert.match(r.stdout, /^Exit: 0 ok, 1 error, 2 usage, 3 refused \(owner or reason shown; nothing written\), 4 offline \(the ledger is unknown, not empty\)\.$/m);
    assert.deepEqual(argvs(fake), []);
  });

  it('20. core\'s sign-in error is exit 1 with core\'s error and the person\'s own sign-in hint, and nothing follows', () => {
    const fake = install({ claim: fx.failure('no ledger token: run `aoforge-ledger login`') });
    const r = ledger(fake, ['claim', 'LG-212', '--session-id', A5]);
    assert.equal(r.status, 1);
    const lines = r.stderr.trimEnd().split('\n');
    assert.equal(lines[0], 'error: no ledger token: run `aoforge-ledger login`');
    assert.match(lines[1], /^not signed in to the work ledger: run `.*aoforge-ledger setup` in your own terminal/);
    assert.deepEqual(argvs(fake), [['version', '--json'], ['claim', 'LG-212', '--json']], 'no other spawn follows');
  });

  it('21. ledger data cannot inject ESC bytes, and core\'s own command lines name the client command', () => {
    const fake = install({
      list: fx.okList([fx.item({ title: 'evil \u001b[31mred' })], {
        warnings: ['LG-212: b7 holds the claim but the events show a5; correct it with aoforge-ledger claim LG-212'],
      }),
    });
    const r = ledger(fake, ['list']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('\u001b'), 'no ESC byte reaches the terminal');
    assert.match(r.stdout, /— evil \?\[31mred \(b7\)$/m);
    assert.match(r.stdout, /^warning: LG-212: b7 holds the claim but the events show a5; correct it with aof-tools ledger claim LG-212$/m);
  });
});

describe('parseLedgerArgs', () => {
  const { parseLedgerArgs } = require('./work-ledger-cli.cjs');

  it('22. takes the client flags out and forwards the rest in order', () => {
    assert.deepEqual(parseLedgerArgs(['claim', 'LG-1', '--session', 'zz', '--json']),
      { verb: 'claim', forward: ['LG-1'], flags: { session: 'zz' }, json: true });
    assert.deepEqual(parseLedgerArgs(['update', 'LG-1', '--session-id=abc', '--note', '--json', '--link', 'u']),
      { verb: 'update', forward: ['LG-1', '--note', '--json', '--link', 'u'], flags: { sessionId: 'abc' }, json: false },
      'a forwarded value keeps its value even when it looks like a client flag');
    assert.deepEqual(parseLedgerArgs([]), { verb: null, forward: [], flags: {}, json: false });
  });
});
