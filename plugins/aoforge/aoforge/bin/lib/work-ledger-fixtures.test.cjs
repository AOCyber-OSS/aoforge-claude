'use strict';

/**
 * Tests for __fixtures__/work-ledger-fixtures.cjs (TRD 83-01): the fake `aoforge-ledger` every later
 * objective-83 test drives, and the hand-built builders for its canned responses and hook payloads.
 * The shapes follow the real core CLI (AOCyberAI/aoforge workledger/, contract 1.1): protocol.md §4
 * and §5, cmd/aoforge-ledger/output.go and cmd_version.go.
 *
 * Test list, outermost first (the spawned fake, then the pure builders):
 *
 * Fake binary (spawned with spawnSync(binPath, args, {env: fake.env()})):
 *  1. installFakeLedger() writes an executable `aoforge-ledger` under <root>/bin; `version --json` with no
 *     scenario entry prints the default version JSON on stdout, exit 0; `version` alone prints the text line.
 *  2. Queue: a scenario `{claim: [ok, refused]}` answers in order (exit 0, then exit 3), a third call repeats
 *     the last entry; a bare response (not an array) is a one-entry queue.
 *  3. setScenario() replaces the scenario and resets the cursor.
 *  4. An unmatched verb: exit 1, stderr `[fake-ledger] no response for: <argv joined>`, stdout empty.
 *  5. `hook merged --repo R --pr 1` is keyed `hook merged`, `hook tagged` separately; global flags before the
 *     command (`--json`, `--ledger X`, `--session X`, `--flag=value`) do not change the verb.
 *  6. Calls log: each call appends {argv, env: {AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME,
 *     AOFORGE_HUMAN}}; a GH_TOKEN or AOFORGE_LEDGER_TOKEN in the child env is not in the log; readCalls()
 *     returns the calls in order.
 *  7. slow(resp, ms) under a spawnSync timeout far below ms (5 s against 120 s, so node's start-up under load cannot
 *     race it): the child is killed (ETIMEDOUT, SIGTERM, no stdout, before the delay ends) and the call is logged.
 *  8. garbled(): exit 0 with stdout that is not JSON.
 *  9. env(): HOME and TMPDIR inside the root, AOFORGE_LEDGER_BIN === binPath, PATH's first entry is binDir and
 *     no later entry holds an `aoforge-ledger`, the caller's ledger and session variables are dropped;
 *     envWithoutBinary(): no AOFORGE_LEDGER_BIN, and no PATH entry, <HOME>/.aoforge/bin or <HOME>/.local/bin
 *     holds an `aoforge-ledger`.
 * 10. The generated script requires no http, https, http2, net, tls or dgram module.
 *
 * Builders (pure):
 * 11. item() twice is deepEqual; item({state: 'staging'}) overrides one key; times derive from FIXED_NOW;
 *     the keys are core's ItemView keys.
 * 12. session('7e') is {name, session_id (fixed UUID starting 7e), harness: 'claude', host, human: 'mark'}.
 * 12b. claimView(), batch(), showEvent() are core's ClaimView, batch ItemView and ShowEvent; waitItem() and
 *     approval() are the slice-3 assumptions.
 * 12c. okItem (new), okClaim, okRelease, okUpdate, okList, okShow, okBoard: exit 0, ok: true, each
 *     command's real success shape.
 * 13. refusal(reason, o) is {code: 3, json: {ok: false, reason, message, session, ...extras}, stderr} with the
 *     real stderr line; every contract 1.1 reason builds with its extras; a reserved reason builds as a
 *     generic refusal; human-token-in-session carries token_kind.
 * 13b. The fake replays builder output: a won claim, then the race lost to b7 (row 2 with builders).
 * 14. offline() is code 4 {ok: false, reason: 'offline', spooled: false, error}; failure('boom') is code 1
 *     {ok: false, error: 'boom'}; usage(msg) is code 2.
 * 15. versionOk() is core's {binary, contract: {min: '1.0', max: '1.1'}} with no ok, and what the fake answers by
 *     default; versionTooNew() has major 2; versionTooOld() has max 0.9.
 * 16. realBinaryEnv(): run false with a reason until AOFORGE_LEDGER_BIN names an existing file and
 *     AOFORGE_LEDGER_E2E_OK=1; then {run: true, bin}.
 * 17. Hook payloads: postBashPayload, stopPayload, sessionStartPayload, promptPayload carry their fields.
 * 18. CONTRACT_ASSUMPTIONS has an entry for the binary name, canonical lane keys and human-token-in-session,
 *     each with its source and status.
 *
 * Hermetic: every fake lives under os.tmpdir() (point TMPDIR at a scratch dir); no network, no real
 * aoforge-ledger, no real ~/.claude.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');

let fakes = [];
const install = (opts) => {
  const fake = fx.installFakeLedger(opts);
  fakes.push(fake);
  return fake;
};
afterEach(() => {
  for (const f of fakes) f.cleanup();
  fakes = [];
});

/** Runs the fake with `args` and the fake's own env (plus `extra`). */
const run = (fake, args, { extra, timeout } = {}) =>
  spawnSync(fake.binPath, args, { env: fake.env(extra), encoding: 'utf8', timeout });

describe('installFakeLedger: the fake aoforge-ledger', () => {
  it('1. writes an executable aoforge-ledger and answers version from its built-in default', () => {
    const fake = install();
    assert.equal(fake.binPath, path.join(fake.root, 'bin', 'aoforge-ledger'));
    assert.equal(fake.binDir, path.join(fake.root, 'bin'));
    assert.ok(fs.statSync(fake.binPath).mode & 0o100, 'the fake is executable');

    const r = run(fake, ['version', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { binary: '0.1.0+aab8199da30c', contract: { min: '1.0', max: '1.1' } });
    assert.equal(r.stdout.endsWith('\n'), true, 'one JSON line, as core prints it');

    const text = run(fake, ['version']);
    assert.equal(text.status, 0, text.stderr);
    assert.equal(text.stdout, 'aoforge-ledger 0.1.0+aab8199da30c (contract 1.0 to 1.1)\n');
  });

  // The fake's own wire format ({code, json|stdout, stderr}) is opaque here; row 13b replays builder output.
  it('2. answers a verb from its queue in order and repeats the last entry; a bare response is a one-entry queue', () => {
    const won = { code: 0, json: { ok: true, key: 'LG-212' } };
    const lost = { code: 3, json: { ok: false, reason: 'already-owned', owner: { name: 'b7' } }, stderr: 'refused\n' };
    const fake = install({ scenario: { claim: [won, lost], list: { code: 0, json: { ok: true, items: [] } } } });

    const first = run(fake, ['claim', 'LG-212', '--json']);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(JSON.parse(first.stdout), won.json);

    const second = run(fake, ['claim', 'LG-212', '--json']);
    assert.equal(second.status, 3);
    assert.equal(JSON.parse(second.stdout).owner.name, 'b7');
    assert.equal(second.stderr, 'refused\n');

    const third = run(fake, ['claim', 'LG-212', '--json']);
    assert.equal(third.status, 3, 'past the end, the last entry answers again');
    assert.equal(JSON.parse(third.stdout).reason, 'already-owned');

    for (let i = 0; i < 2; i++) {
      const list = run(fake, ['list', '--json']);
      assert.equal(list.status, 0, list.stderr);
      assert.deepEqual(JSON.parse(list.stdout), { ok: true, items: [] });
    }
  });

  it('3. setScenario() replaces the scenario and resets the cursor', () => {
    const fake = install({ scenario: { claim: [{ code: 0, json: { n: 1 } }, { code: 0, json: { n: 2 } }] } });
    assert.deepEqual(JSON.parse(run(fake, ['claim', 'LG-1']).stdout), { n: 1 });

    fake.setScenario({ claim: [{ code: 0, json: { n: 10 } }, { code: 0, json: { n: 20 } }] });
    assert.deepEqual(JSON.parse(run(fake, ['claim', 'LG-1']).stdout), { n: 10 }, 'the new queue starts at its first entry');
    assert.deepEqual(JSON.parse(run(fake, ['claim', 'LG-1']).stdout), { n: 20 });

    fake.setScenario({});
    const gone = run(fake, ['claim', 'LG-1']);
    assert.equal(gone.status, 1, 'the old verb is no longer answered');
  });

  it('4. fails loudly on an unmatched verb, an empty queue or an unreadable scenario', () => {
    const fake = install({ scenario: { list: [] } });
    const r = run(fake, ['release', 'LG-212', '--json']);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, '[fake-ledger] no response for: release LG-212 --json\n');
    assert.equal(r.stdout, '');

    const empty = run(fake, ['list', '--json']);
    assert.equal(empty.status, 1, 'an empty queue answers nothing');
    assert.equal(empty.stderr, '[fake-ledger] no response for: list --json\n');

    fs.writeFileSync(fake.scenarioFile, '{not json');
    const bad = run(fake, ['list', '--json']);
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
    assert.match(bad.stderr, /^\[fake-ledger\] unreadable ledger-scenario\.json: /);
  });

  it('5. keys hook calls by their subcommand and skips core\'s global flags before the command', () => {
    const fake = install({
      scenario: {
        'hook merged': [{ code: 0, json: { hook: 'merged' } }],
        'hook tagged': [{ code: 0, json: { hook: 'tagged' } }],
        claim: [{ code: 0, json: { verb: 'claim' } }],
      },
    });
    assert.deepEqual(JSON.parse(run(fake, ['hook', 'merged', '--repo', 'AOCyberAI/aodex', '--pr', '1']).stdout), { hook: 'merged' });
    assert.deepEqual(JSON.parse(run(fake, ['hook', 'tagged', '--repo', 'AOCyberAI/aodex', '--tag', 'v1.2.3']).stdout), { hook: 'tagged' });
    const bare = run(fake, ['hook', 'flushed']);
    assert.equal(bare.status, 1, 'an unknown hook subcommand is unmatched');

    // Core's global flags (main.go: --json, --ledger OWNER/NAME, --session NAME) may precede the command.
    for (const args of [
      ['--json', 'claim', 'LG-212'],
      ['--session', 'b7', 'claim', 'LG-212'],
      ['--ledger', 'AOCyberAI/aoforge-ledger', '--json', 'claim', 'LG-212'],
      ['--session=b7', '-json', 'claim', 'LG-212'],
      ['--ledger=AOCyberAI/aoforge-ledger', '--json=true', 'claim', 'LG-212'],
    ]) {
      const r = run(fake, args);
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
      assert.deepEqual(JSON.parse(r.stdout), { verb: 'claim' });
    }
    const version = run(fake, ['--session', 'b7', 'version', '--json']);
    assert.equal(version.status, 0, version.stderr);
    assert.equal(JSON.parse(version.stdout).binary, '0.1.0+aab8199da30c');
  });

  it('6. logs every call with its argv and the four identity variables only, never a token', () => {
    const fake = install({ scenario: { claim: [{ code: 0, json: {} }] } });
    assert.deepEqual(fake.readCalls(), [], 'no call yet');
    const identity = {
      AOFORGE_HARNESS: 'claude',
      AOFORGE_SESSION_ID: 'b7e1d3c5-7f92-4c4b-8d6e-3f5a7b9c1d26',
      AOFORGE_SESSION_NAME: 'b7',
      AOFORGE_HUMAN: 'mark',
    };
    const secrets = {
      GH_TOKEN: 'gho_fixtureGhToken000000000000000000000',
      GITHUB_TOKEN: 'ghp_fixtureGithubToken0000000000000000',
      AOFORGE_LEDGER_TOKEN: 'ghs_fixtureLedgerToken00000000000000000',
    };
    run(fake, ['version', '--json'], { extra: identity });
    run(fake, ['claim', 'LG-212', '--json'], { extra: { ...identity, ...secrets } });
    run(fake, ['release', 'LG-212'], { extra: { AOFORGE_HARNESS: 'claude' } });

    const calls = fake.readCalls();
    assert.deepEqual(calls, [
      { argv: ['version', '--json'], env: identity },
      { argv: ['claim', 'LG-212', '--json'], env: identity },
      {
        argv: ['release', 'LG-212'],
        env: { AOFORGE_HARNESS: 'claude', AOFORGE_SESSION_ID: null, AOFORGE_SESSION_NAME: null, AOFORGE_HUMAN: null },
      },
    ], 'in order, unmatched calls too, an unset variable as null');
    const raw = fs.readFileSync(fake.callsFile, 'utf8');
    for (const [name, value] of Object.entries(secrets)) {
      assert.equal(raw.includes(value), false, `${name}'s value is not in the log`);
      assert.equal(raw.includes(name), false, `${name} is not in the log`);
    }
  });

  it('7. slow() delays the answer: a caller timeout kills the child, and the call is still logged', () => {
    const answer = { code: 0, json: { ok: true, items: [] } };
    const delayed = fx.slow(answer, 1000);
    assert.deepEqual(delayed, { ...answer, delay_ms: 1000 });
    assert.equal(answer.delay_ms, undefined, 'slow() does not change its argument');

    // The caller's timeout is generous (5 s), so node's start-up under a loaded full suite cannot race it: the fake
    // logs its call before it waits. The delay (120 s) is far past that timeout, and the checks below prove the
    // timeout is what ended the child: killed by SIGTERM, no answer on stdout, and well before the delay was over.
    const TIMEOUT_MS = 5000;
    const DELAY_MS = 120000;
    const fake = install({ scenario: { list: [fx.slow(answer, DELAY_MS)], show: [fx.slow(answer, 50)] } });
    const started = Date.now();
    const r = run(fake, ['list', '--json'], { timeout: TIMEOUT_MS });
    const elapsed = Date.now() - started;
    assert.equal(r.error && r.error.code, 'ETIMEDOUT');
    assert.equal(r.signal, 'SIGTERM', 'the caller timeout killed the child');
    assert.equal(r.status, null, 'the child never exited by itself');
    assert.equal(r.stdout, '', 'the delayed answer was never written');
    assert.ok(elapsed >= TIMEOUT_MS && elapsed < DELAY_MS, `killed at the timeout, not after the delay (${elapsed} ms)`);
    assert.deepEqual(fake.readCalls().map((c) => c.argv), [['list', '--json']],
      'the call is logged before the delay, so a killed call is still on record');

    const short = run(fake, ['show', 'LG-212', '--json']);
    assert.equal(short.status, 0, short.stderr);
    assert.deepEqual(JSON.parse(short.stdout), answer.json, 'a delay short of the timeout still answers');
  });

  it('8. garbled() answers exit 0 with stdout that is not JSON', () => {
    const resp = fx.garbled();
    assert.equal(resp.code, 0);
    assert.equal(resp.json, undefined);
    const fake = install({ scenario: { list: [resp] } });
    const r = run(fake, ['list', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.length > 0, 'something is printed');
    assert.throws(() => JSON.parse(r.stdout), SyntaxError);
  });

  it('9. env() sandboxes HOME and TMPDIR and points discovery at the fake; envWithoutBinary() reaches no aoforge-ledger', () => {
    const fake = install();
    // A PATH entry holding another aoforge-ledger (the real one lives in ~/.local/bin on a dev machine).
    const decoy = path.join(fake.root, 'decoy');
    fs.mkdirSync(decoy);
    fs.writeFileSync(path.join(decoy, 'aoforge-ledger'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const callerVars = {
      PATH: [decoy, process.env.PATH].join(path.delimiter),
      AOFORGE_LEDGER_BIN: path.join(decoy, 'aoforge-ledger'),
      AOFORGE_LEDGER_TOKEN: 'ghs_callerLedgerToken000000000000000000',
      AOFORGE_LEDGER_APP_KEY: path.join(decoy, 'app.pem'),
      AOFORGE_LEDGER_REPO: 'AOCyberAI/aoforge-ledger',
      AOFORGE_LEDGER_E2E_OK: '1',
      AOFORGE_SESSION_ID: 'a5f0c2d4-6e81-4b3a-9c7d-2e4f6a8b0c15',
      AOFORGE_SESSION_NAME: 'a5',
      AOFORGE_HARNESS: 'oc',
      AOFORGE_HUMAN: 'mark',
      AOFORGE_WORK_LEDGER_STATE_DIR: path.join(decoy, 'state'),
      CLAUDE_CODE_SESSION_ID: 'a5f0c2d4-6e81-4b3a-9c7d-2e4f6a8b0c15',
      GH_TOKEN: 'gho_callerGhToken00000000000000000000000',
      GITHUB_TOKEN: 'ghp_callerGithubToken000000000000000000',
    };
    const saved = {};
    for (const k of Object.keys(callerVars)) saved[k] = process.env[k];
    Object.assign(process.env, callerVars);
    let e;
    let bare;
    try {
      e = fake.env({ AOFORGE_SESSION_NAME: 'b7' });
      bare = fake.envWithoutBinary();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    assert.equal(e.HOME, fake.home);
    assert.equal(e.TMPDIR, fake.tmp);
    assert.ok(fake.home.startsWith(fake.root + path.sep) && fake.tmp.startsWith(fake.root + path.sep));
    assert.equal(e.AOFORGE_LEDGER_BIN, fake.binPath);
    assert.equal(e.AOFORGE_SESSION_NAME, 'b7', 'extra wins');
    const entries = e.PATH.split(path.delimiter);
    assert.equal(entries[0], fake.binDir);
    for (const dir of entries.slice(1)) {
      assert.equal(fs.existsSync(path.join(dir, 'aoforge-ledger')), false, `${dir} holds no other aoforge-ledger`);
    }
    for (const k of Object.keys(callerVars)) {
      if (k === 'PATH' || k === 'AOFORGE_LEDGER_BIN' || k === 'AOFORGE_SESSION_NAME') continue;
      assert.equal(e[k], undefined, `the caller's ${k} is dropped`);
    }
    assert.equal(spawnSync('node', ['--version'], { env: e }).status, 0, 'node is reachable');

    assert.equal(bare.AOFORGE_LEDGER_BIN, undefined);
    assert.equal(bare.HOME, fake.home);
    assert.equal(bare.TMPDIR, fake.tmp);
    for (const dir of bare.PATH.split(path.delimiter)) {
      assert.equal(fs.existsSync(path.join(dir, 'aoforge-ledger')), false, `${dir} holds no aoforge-ledger`);
    }
    for (const dir of [path.join(bare.HOME, '.aoforge', 'bin'), path.join(bare.HOME, '.local', 'bin')]) {
      assert.equal(fs.existsSync(path.join(dir, 'aoforge-ledger')), false, `${dir} holds no aoforge-ledger`);
    }
    for (const k of Object.keys(callerVars)) {
      if (k !== 'PATH') assert.equal(bare[k], undefined, `the caller's ${k} is dropped`);
    }
    assert.equal(spawnSync('node', ['--version'], { env: bare }).status, 0, 'node is reachable without the fake');
  });

  it('10. the generated script loads no network module, spawns nothing and calls no fetch', () => {
    const fake = install();
    const source = fs.readFileSync(fake.binPath, 'utf8');
    assert.ok(source.startsWith('#!/usr/bin/env node\n'));
    const required = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1].replace(/^node:/, ''));
    assert.deepEqual([...new Set(required)].sort(), ['fs', 'path'], 'only fs and path');
    for (const banned of ['http', 'https', 'http2', 'net', 'tls', 'dgram', 'child_process']) {
      assert.equal(required.includes(banned), false, banned);
    }
    assert.doesNotMatch(source, /\bfetch\s*\(/);
    assert.doesNotMatch(source, /\bimport\s*\(/);
  });
});

const ISO_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const minutes = (n) => n * 60 * 1000;

describe('item builders', () => {
  it('11. item() is deterministic, takes overrides, derives its times from FIXED_NOW and has core\'s ItemView keys', () => {
    assert.equal(fx.FIXED_NOW, '2026-12-10T17:00:00Z');
    assert.equal(fx.fixedTime(-30), '2026-12-10T16:30:00Z');
    assert.equal(fx.fixedTime(90), '2026-12-10T18:30:00Z');

    const a = fx.item();
    assert.deepEqual(a, fx.item(), 'two calls build equal items');
    assert.notEqual(a.links, fx.item().links, 'and never share an array');
    assert.deepEqual(Object.keys(a).sort(), [
      'batch', 'heartbeat_at', 'id', 'lease_until', 'links', 'owner', 'repo', 'stale', 'state', 'title', 'type', 'v',
    ], 'service/views.go ItemView, without its omitempty fields');
    assert.equal(a.id, 'LG-212');
    assert.equal(a.type, 'task');
    assert.equal(a.title, 'aodex#1626 paused UI');
    assert.equal(a.repo, 'AOCyberAI/aodex');
    assert.equal(a.state, 'in-ci');
    assert.equal(a.owner.name, 'b7');
    assert.equal(a.batch, null);
    assert.deepEqual(a.links, [{ kind: 'pr', url: 'https://github.com/AOCyberAI/aodex/pull/1626' }]);
    assert.deepEqual(fx.prLink('AOCyberAI/eden-biz', 1429), { kind: 'pr', url: 'https://github.com/AOCyberAI/eden-biz/pull/1429' });
    assert.equal(a.stale, false);
    assert.equal(a.v, 1);

    assert.match(a.heartbeat_at, ISO_SECONDS);
    assert.match(a.lease_until, ISO_SECONDS);
    assert.equal(Date.parse(a.heartbeat_at), Date.parse(fx.FIXED_NOW) - minutes(30));
    assert.equal(Date.parse(a.lease_until), Date.parse(a.heartbeat_at) + minutes(120), 'a task lease is 120 minutes');

    const staged = fx.item({ state: 'staging' });
    assert.equal(staged.state, 'staging');
    assert.deepEqual({ ...staged, state: a.state }, a, 'only the overridden key changes');
  });

  it('12. session(name) is a fixed SessionRef whose id starts with the handle', () => {
    assert.deepEqual(fx.session('7e'), {
      name: '7e',
      session_id: '7e2a4c6e-8b13-4d5c-9e7f-4a6b8c0d2e37',
      harness: 'claude',
      host: 'mark-mbp',
      human: 'mark',
    });
    const ids = new Set();
    for (const name of ['a5', 'b7', '7e', '3f', 'c1']) {
      const s = fx.session(name);
      assert.deepEqual(s, fx.session(name), `${name} is deterministic`);
      assert.match(s.session_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, `${name}: a v4-shaped UUID`);
      assert.equal(s.session_id.slice(0, 2), name, `${name}: the first two hex characters are the handle`);
      ids.add(s.session_id);
    }
    assert.equal(ids.size, 5, 'every handle has its own id');
    assert.equal(fx.session('b7', { harness: 'oc' }).harness, 'oc', 'overrides apply');
    assert.throws(() => fx.session('zz'), /no fixed session id for "zz"/);
    assert.equal(fx.session('zz', { session_id: '00000000-0000-4000-8000-000000000000' }).name, 'zz');
  });

  it('12b. claimView(), batch(), showEvent(), waitItem() and approval() are deterministic and shaped as core prints them', () => {
    for (const build of [fx.claimView, fx.batch, fx.showEvent, fx.waitItem, fx.approval]) {
      assert.deepEqual(build(), build(), `${build.name} is deterministic`);
    }

    const claim = fx.claimView();
    assert.deepEqual(claim, {
      key: 'LG-212',
      owner: fx.session('b7'),
      claimed_at: '2026-12-10T15:00:00Z',
      lease_until: '2026-12-10T18:30:00Z',
      heartbeat_at: '2026-12-10T16:30:00Z',
      stale: false,
    }, 'service/views.go ClaimView without its omitempty takeover, operator and run');
    assert.equal(fx.claimView({ key: 'eden-biz:migration:0412' }).key, 'eden-biz:migration:0412');

    const b = fx.batch();
    assert.equal(b.type, 'batch');
    assert.equal(b.title, 'eden-biz rc.146');
    assert.equal(b.repo, 'AOCyberAI/eden-biz');
    assert.equal(b.members_min_state, 'local-green', 'core adds members_min_state for batches');
    assert.deepEqual(Object.keys(b).sort(), [...Object.keys(fx.item()), 'members_min_state'].sort());
    assert.notEqual(b.id, fx.item().id);

    const ev = fx.showEvent();
    assert.deepEqual(Object.keys(ev).sort(), ['author', 'event', 'observed_at', 'seq'], 'service/views.go ShowEvent');
    assert.equal(ev.author, 'aoforge-ledger[bot]');
    assert.deepEqual(Object.keys(ev.event).sort(), ['at', 'by', 'from', 'id', 'item', 'kind', 'to', 'v'], 'a state event: envelope plus from, to');
    assert.match(ev.event.id, /^[0-9A-HJKMNP-TV-Z]{26}$/, 'a ULID');
    assert.equal(fx.showEvent({ seq: 2, event: { kind: 'note', text: 'x' } }).event.kind, 'note', 'event overrides merge into the default event');
    assert.equal(fx.showEvent({ event: { kind: 'note' } }).event.item, 'LG-212');

    const w = fx.waitItem();
    assert.equal(w.type, 'wait');
    assert.equal(w.on, 'mark');
    assert.equal(typeof w.decision, 'string');
    assert.ok(Array.isArray(w.options) && w.options.length > 0);

    assert.deepEqual(fx.approval(), {
      approver: 'mark',
      scope: 'AOCyberAI/eden-biz rc.146 prod',
      channel: 'session-direct',
      evidence: 'prompt-digest:none',
      verified: false,
      recorded_by: fx.session('a5'),
      at: fx.FIXED_NOW,
    });
  });
});

describe('response builders', () => {
  it('12c. success responses are exit 0 with ok: true and each command\'s real shape (protocol.md §4)', () => {
    const it212 = fx.item();
    assert.deepEqual(fx.okItem(), { code: 0, json: { ok: true, item: it212 } }, 'new: {ok, item}');
    assert.deepEqual(fx.okItem(fx.item({ id: 'LG-213' })).json.item.id, 'LG-213');

    assert.deepEqual(fx.okClaim(), { code: 0, json: { ok: true, key: 'LG-212', claim: fx.claimView() } }, 'claim: {ok, key, claim}');
    const mine = fx.okClaim(fx.claimView({ key: 'eden-biz:migration:0412' }), { already_mine: true });
    assert.equal(mine.json.key, 'eden-biz:migration:0412', 'key follows the claim');
    assert.equal(mine.json.already_mine, true, 'optional fields come through o');

    assert.deepEqual(fx.okRelease(), { code: 0, json: { ok: true, key: 'LG-212', released: true, to: null } }, 'release: {ok, key, released, to}');
    assert.deepEqual(fx.okRelease('LG-212', { to: fx.session('c1') }).json.to, fx.session('c1'));

    assert.deepEqual(fx.okUpdate(), {
      code: 0,
      json: { ok: true, item: it212, events: ['state'], changes: ['LG-212: local-green → in-ci'], unchanged: [] },
    }, 'update: {ok, item, events (kinds written), changes, unchanged}');

    assert.deepEqual(fx.okList(), { code: 0, json: { ok: true, items: [it212], resource_claims: [] } }, 'list: {ok, items, resource_claims}');
    assert.deepEqual(fx.okList([]).json.items, []);

    assert.deepEqual(fx.okShow(), {
      code: 0,
      json: { ok: true, item: it212, events: [fx.showEvent()], dropped: [], info: [] },
    }, 'show: {ok, item, events, dropped, info}');

    const board = fx.okBoard();
    assert.equal(board.code, 0);
    assert.deepEqual(Object.keys(board.json).sort(), ['issue', 'markdown', 'ok', 'published'], 'board: {ok, markdown, published, issue}');
    assert.equal(board.json.published, false);
    assert.equal(board.json.issue, null);
    assert.match(board.json.markdown, /LG-212/);
    assert.equal(fx.okBoard('# Board\n', { published: true, issue: 7 }).json.issue, 7);

    for (const resp of [fx.okItem(), fx.okClaim(), fx.okRelease(), fx.okUpdate(), fx.okList(), fx.okShow(), fx.okBoard()]) {
      assert.equal(resp.stderr, undefined, 'a success writes nothing on stderr');
    }
  });

  it('13. refusal() is core\'s exit-3 object and stderr line, for every contract 1.1 reason with its extras', () => {
    assert.deepEqual(fx.refusal('not-owner', { owner: fx.session('b7'), key: 'LG-212' }), {
      code: 3,
      json: {
        ok: false,
        reason: 'not-owner',
        message: 'LG-212 is held by b7',
        owner: fx.session('b7'),
        session: { name: 'a5', human: 'mark' },
      },
      stderr: 'aoforge-ledger: refused (not-owner) [session a5, human mark]: LG-212 is held by b7\n',
    }, 'output.go: flat fields, the caller\'s session, the refusal line on stderr');

    const nobody = fx.refusal('not-owner', { owner: null });
    assert.equal(nobody.json.owner, null, 'owner is present and null when nobody holds the key');
    assert.equal(nobody.json.message, 'nobody holds LG-212');
    const race = fx.refusal('already-owned', { owner: fx.session('b7') });
    assert.equal(race.json.owner.name, 'b7');
    assert.equal(race.json.message, 'LG-212 is claimed by b7');

    // protocol.md §5 and service/errors.go Fields(): the extra fields each reason carries.
    const extras = {
      'already-owned': ['owner'],
      'not-owner': ['owner'],
      'bad-transition': ['need'],
      'invalid-reference': ['key'],
      'not-stale': ['owner', 'lease_until'],
      'contract-too-new': ['manifest', 'min_writer', 'max'],
      'human-token-in-session': ['token_kind'],
      'operator-required': [],
      'not-orchestrator': ['owner'],
      'gates-stale': ['head', 'gates_sha'],
      'gates-red': ['failed'],
      'barrier-not-alone': ['barriers'],
      'session-name-required': [],
    };
    assert.deepEqual([...fx.REFUSAL_REASONS], Object.keys(extras));
    for (const reason of fx.REFUSAL_REASONS) {
      const r = fx.refusal(reason);
      assert.deepEqual(r, fx.refusal(reason), `${reason} is deterministic`);
      assert.equal(r.code, 3, reason);
      assert.deepEqual(Object.keys(r.json).sort(), ['message', 'ok', 'reason', 'session', ...extras[reason]].sort(), reason);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.reason, reason);
      assert.ok(r.json.message.length > 0, `${reason} has a message`);
      assert.equal(r.stderr, `aoforge-ledger: refused (${reason}) [session a5, human mark]: ${r.json.message}\n`);
    }
    assert.equal(fx.refusal('contract-too-new').json.message,
      'contract-too-new: the ledger is contract 1.2 (min_writer 1.2) but this writer supports at most 1.1; upgrade to write');
    assert.equal(fx.refusal('not-orchestrator').json.message,
      'lane:AOCyberAI/eden-biz@main is held by b7: only the lane\'s orchestrator decides on its queue', 'lane reasons default to a canonical lane key');

    const token = fx.refusal('human-token-in-session', { token_kind: 'classic-pat' });
    assert.equal(token.json.token_kind, 'classic-pat');
    assert.match(token.json.message, /^the classic-pat token was not issued through the aoforge-ledger app/);
    assert.equal(fx.refusal('human-token-in-session').json.token_kind, 'oauth', 'gh auth token is the usual culprit');
    assert.equal('login' in token.json, false, 'decided from the token prefix, not a login');

    const signedIn = fx.refusal('not-owner', { login: 'mark-aocyber' });
    assert.deepEqual(signedIn.json.session, { name: 'a5', human: 'mark', login: 'mark-aocyber' });
    assert.match(signedIn.stderr, /\[session a5, human mark, login mark-aocyber\]/);
    assert.deepEqual(fx.refusal('not-owner', { caller: { name: '', human: '' } }).json.session, { name: '', human: '' });
    assert.match(fx.refusal('not-owner', { caller: { name: '', human: '' } }).stderr, /\[session \?, human \?\]/);

    for (const reason of fx.RESERVED_REFUSAL_REASONS) {
      const r = fx.refusal(reason);
      assert.equal(r.code, 3, `${reason} (reserved) builds as a generic refusal`);
      assert.deepEqual(Object.keys(r.json).sort(), ['message', 'ok', 'reason', 'session']);
    }
    assert.deepEqual([...fx.RESERVED_REFUSAL_REASONS], ['relay-refused', 'proposal-stale', 'prod-needs-approval']);

    const withdrawal = fx.refusal('bad-transition', { need: 'edge', requests: [{ id: '01JEZ5K8Q3M7T2V9W4X6Y0A1B3', op: 'withdraw' }], message: 'say which' });
    assert.deepEqual(withdrawal.json.requests, [{ id: '01JEZ5K8Q3M7T2V9W4X6Y0A1B3', op: 'withdraw' }], 'other fields pass through');
    assert.equal(withdrawal.json.message, 'say which');
  });

  it('13b. the fake replays builder output: a won claim, then the race lost to b7 (TRD row 2 with builders)', () => {
    const lost = fx.refusal('already-owned', { owner: fx.session('b7') });
    const fake = install({ scenario: { claim: [fx.okClaim(fx.claimView({ owner: fx.session('a5') })), lost] } });

    const won = run(fake, ['claim', 'LG-212', '--json']);
    assert.equal(won.status, 0, won.stderr);
    assert.equal(JSON.parse(won.stdout).claim.owner.name, 'a5');
    assert.equal(won.stderr, '');

    for (let i = 0; i < 2; i++) {
      const r = run(fake, ['claim', 'LG-212', '--json']);
      assert.equal(r.status, 3);
      const json = JSON.parse(r.stdout);
      assert.equal(json.reason, 'already-owned');
      assert.equal(json.owner.name, 'b7');
      assert.equal(r.stderr, lost.stderr, 'core\'s refusal line reaches stderr');
    }
  });

  it('14. offline() is exit 4, failure() exit 1 and usage() exit 2, each with core\'s JSON and stderr line', () => {
    const off = fx.offline();
    assert.equal(off.code, 4);
    assert.deepEqual(Object.keys(off.json).sort(), ['error', 'ok', 'reason', 'spooled']);
    assert.equal(off.json.ok, false);
    assert.equal(off.json.reason, 'offline');
    assert.equal(off.json.spooled, false, 'slice 1 has no spool');
    assert.match(off.json.error, /: offline: /, 'store/github wraps store.ErrOffline');
    assert.equal(off.stderr, `aoforge-ledger: ${off.json.error}\n`);
    assert.equal(fx.offline({ spooled: true }).json.spooled, true);
    assert.equal(fx.offline({ spooled: true }).code, 4);
    assert.equal(fx.offline({ error: 'github: GET /x: offline: timeout' }).stderr, 'aoforge-ledger: github: GET /x: offline: timeout\n');

    assert.deepEqual(fx.failure('boom'), { code: 1, json: { ok: false, error: 'boom' }, stderr: 'aoforge-ledger: boom\n' });

    assert.deepEqual(fx.usage(), {
      code: 2,
      json: { ok: false, error: 'AOFORGE_SESSION_ID is required to write' },
      stderr: 'aoforge-ledger: AOFORGE_SESSION_ID is required to write\n',
    }, 'a write without a session id is a usage error');
    assert.equal(fx.usage('unknown command "hook" (run aoforge-ledger help)').json.error, 'unknown command "hook" (run aoforge-ledger help)');
  });

  it('15. versionOk() is core\'s exact version object and the fake\'s default; too-new and too-old leave 1.x', () => {
    const ok = fx.versionOk();
    assert.deepEqual(ok, { code: 0, json: { binary: '0.1.0+aab8199da30c', contract: { min: '1.0', max: '1.1' } } });
    assert.equal('ok' in ok.json, false, 'version --json has no ok field (cmd_version.go)');
    assert.notEqual(ok.json.contract, fx.versionOk().json.contract, 'a fresh object every call');

    const fake = install();
    assert.deepEqual(JSON.parse(run(fake, ['version', '--json']).stdout), ok.json, 'what the fake answers when the scenario has no version');
    fake.setScenario({ version: [fx.versionTooNew()] });
    assert.equal(JSON.parse(run(fake, ['version', '--json']).stdout).contract.max, '2.0', 'a scenario version wins');

    assert.deepEqual(fx.versionTooNew().json.contract, { min: '2.0', max: '2.0' });
    assert.equal(fx.versionTooNew().code, 0);
    assert.deepEqual(fx.versionTooOld().json.contract, { min: '0.9', max: '0.9' });
    assert.equal(fx.versionOk({ binary: '0.2.0' }).json.binary, '0.2.0');
  });
});

describe('realBinaryEnv, hook payloads and CONTRACT_ASSUMPTIONS', () => {
  it('16. realBinaryEnv() says whether the real-binary e2e may run, and why not', () => {
    const none = fx.realBinaryEnv({});
    assert.equal(none.run, false);
    assert.match(none.reason, /AOFORGE_LEDGER_BIN not set/);

    const fake = install();
    const missing = path.join(fake.root, 'no-such-aoforge-ledger');
    const gone = fx.realBinaryEnv({ AOFORGE_LEDGER_BIN: missing });
    assert.equal(gone.run, false);
    assert.match(gone.reason, /does not exist/);
    assert.ok(gone.reason.includes(missing), 'names the path');

    const unconfirmed = fx.realBinaryEnv({ AOFORGE_LEDGER_BIN: fake.binPath });
    assert.equal(unconfirmed.run, false);
    assert.match(unconfirmed.reason, /AOFORGE_LEDGER_E2E_OK/);
    assert.equal(fx.realBinaryEnv({ AOFORGE_LEDGER_BIN: fake.binPath, AOFORGE_LEDGER_E2E_OK: '0' }).run, false, 'only 1 opts in');

    assert.deepEqual(fx.realBinaryEnv({ AOFORGE_LEDGER_BIN: fake.binPath, AOFORGE_LEDGER_E2E_OK: '1' }), { run: true, bin: fake.binPath });
    assert.equal(typeof fx.realBinaryEnv().run, 'boolean', 'defaults to process.env');
  });

  it('17. hook payload builders carry the Claude Code envelope and their event fields', () => {
    const a5 = fx.session('a5').session_id;
    const envelope = (event, cwd) => ({
      session_id: a5,
      transcript_path: '/nonexistent/transcript.jsonl',
      cwd,
      permission_mode: 'default',
      hook_event_name: event,
    });
    const cwd = '/work/aodex';

    const merge = fx.postBashPayload({ command: 'gh pr merge 1626 --repo AOCyberAI/aodex --squash', cwd });
    assert.deepEqual(merge, {
      ...envelope('PostToolUse', cwd),
      tool_name: 'Bash',
      tool_input: { command: 'gh pr merge 1626 --repo AOCyberAI/aodex --squash' },
      tool_response: { stdout: '', stderr: '', interrupted: false },
    });
    assert.equal(fx.postBashPayload({ command: 'true' }).cwd, process.cwd(), 'cwd defaults to process.cwd()');
    const out = fx.postBashPayload({ command: 'git push --tags', cwd, stdout: 'ok', stderr: 'To github.com', agent_id: 'agent-1' });
    assert.deepEqual(out.tool_response, { stdout: 'ok', stderr: 'To github.com', interrupted: false });
    assert.equal(out.agent_id, 'agent-1', 'agent_id only inside a subagent');
    assert.equal('agent_id' in merge, false);

    assert.deepEqual(fx.stopPayload({ cwd }), {
      ...envelope('Stop', cwd),
      stop_hook_active: false,
      last_assistant_message: '',
      background_tasks: [],
      session_crons: [],
    });
    assert.equal(fx.stopPayload({ cwd, stop_hook_active: true }).stop_hook_active, true);

    assert.deepEqual(fx.sessionStartPayload({ cwd }), { ...envelope('SessionStart', cwd), source: 'startup' });
    assert.equal(fx.sessionStartPayload({ source: 'resume', cwd }).source, 'resume');

    assert.deepEqual(fx.promptPayload({ prompt: 'yes, promote rc.146', cwd }), {
      ...envelope('UserPromptSubmit', cwd),
      prompt: 'yes, promote rc.146',
    });
    assert.equal(fx.promptPayload({ prompt: 'x', cwd, agent_id: 'agent-2' }).agent_id, 'agent-2');
    assert.equal(fx.promptPayload({ prompt: 'x', cwd, session_id: fx.session('c1').session_id }).session_id, fx.session('c1').session_id);
  });

  it('18. CONTRACT_ASSUMPTIONS records every shape with its source and status, and matches the builders', () => {
    const list = fx.CONTRACT_ASSUMPTIONS;
    assert.ok(Array.isArray(list) && Object.isFrozen(list));
    const shapes = list.map((a) => a.shape);
    assert.equal(new Set(shapes).size, shapes.length, 'one entry per shape');
    for (const a of list) {
      assert.deepEqual(Object.keys(a).sort(), ['keys', 'shape', 'source', 'status'], a.shape);
      assert.ok(Array.isArray(a.keys) && a.keys.length > 0 && a.keys.every((k) => typeof k === 'string' && k), `${a.shape}: keys`);
      assert.ok(typeof a.source === 'string' && a.source.length > 0, `${a.shape}: source`);
      assert.ok(['confirmed', 'unconfirmed'].includes(a.status), `${a.shape}: status`);
    }
    const entry = (shape) => {
      const found = list.find((a) => a.shape === shape);
      assert.ok(found, `an entry for ${shape}`);
      return found;
    };

    assert.deepEqual(entry('binary name').keys, ['aoforge-ledger']);
    assert.equal(entry('binary name').status, 'confirmed');
    assert.deepEqual(entry('lane key').keys, ['lane:<owner>/<repo>@<base>']);
    assert.equal(entry('lane key').status, 'confirmed');
    assert.deepEqual(entry('refusal human-token-in-session').keys, ['token_kind']);
    assert.match(entry('refusal human-token-in-session').source, /protocol\.md §5/);
    for (const shape of ['hook verbs', 'wait item', 'approval', 'operator evidence flag', 'binary discovery fallback']) {
      assert.equal(entry(shape).status, 'unconfirmed', `${shape} is not in core contract 1.1`);
    }

    // The builders and the recorded keys cannot drift apart.
    const sorted = (keys) => [...keys].sort();
    assert.deepEqual(sorted(entry('item').keys), sorted(Object.keys(fx.item())));
    assert.deepEqual(sorted(entry('SessionRef').keys), sorted(Object.keys(fx.session('a5'))));
    assert.deepEqual(sorted(entry('claim view').keys), sorted(Object.keys(fx.claimView())));
    assert.deepEqual(sorted(entry('show event').keys), sorted(Object.keys(fx.showEvent())));
    assert.deepEqual(sorted(entry('approval').keys), sorted(Object.keys(fx.approval())));
    const responses = {
      new: fx.okItem(), claim: fx.okClaim(), release: fx.okRelease(), update: fx.okUpdate(),
      list: fx.okList(), show: fx.okShow(), board: fx.okBoard(), offline: fx.offline(), error: fx.failure('x'),
    };
    for (const [shape, resp] of Object.entries(responses)) {
      assert.deepEqual(sorted(entry(shape).keys), sorted(Object.keys(resp.json)), shape);
    }
    assert.deepEqual(sorted(entry('refusal').keys), sorted(Object.keys(fx.refusal('operator-required').json)));
    assert.deepEqual(entry('refusal reasons').keys, [...fx.REFUSAL_REASONS]);
    assert.deepEqual(entry('reserved refusal reasons').keys, [...fx.RESERVED_REFUSAL_REASONS]);
    assert.deepEqual(entry('refusal contract-too-new').keys, ['manifest', 'min_writer', 'max']);
    const v = fx.versionOk().json;
    assert.deepEqual(entry('version').keys, [...Object.keys(v).filter((k) => k !== 'contract'), ...Object.keys(v.contract).map((k) => `contract.${k}`)]);
    assert.deepEqual(entry('identity env').keys, ['AOFORGE_HARNESS', 'AOFORGE_SESSION_ID', 'AOFORGE_SESSION_NAME', 'AOFORGE_HUMAN']);
    assert.deepEqual(entry('exit codes').keys, ['0 ok', '1 error', '2 usage', '3 refused', '4 offline']);
  });
});

// ─── TRD 83-11: contract 1.1 orchestration builders (rows F1-F6) ─────────────
//
// F1. laneClaimView(): key LANE, owner a5, operator mark (session-direct, unverified, confirmed FIXED_NOW), lease until
//     17:30, heartbeat FIXED_NOW; runView() running until 18:10, not overdue; runView({overdue: true}); deterministic.
// F2. overlapView(): LG-405 held by 3f, building, touching dashboard; okClaim(laneClaimView(), {overlaps}) replays.
// F3. request(): R-17, 7e's submit of eden-biz#1402 at its head, priority normal; okRequest() with the orchestrator a5
//     (operator mark, live) or with none.
// F4. okDecide(): D-31 accepts #1402, answering R-17, with one candidate (7e's, billing and dashboard, blast 2).
// F5. queueLane() (a5 live, operator mark), okQueue([q1, q2]); footprintObj(), okFootprint(); okHeartbeat().
// F6. gatesFile(dir) writes the one gates file; CONTRACT_ASSUMPTIONS has a confirmed entry per orchestration shape;
//     the module uses no clock and no randomness.

const LANE = 'lane:AOCyberAI/eden-biz@main';
const pull = (n) => `https://github.com/AOCyberAI/eden-biz/pull/${n}`;
const HEX40 = /^[0-9a-f]{40}$/;

describe('orchestration builders (TRD 83-11)', () => {
  it('F1. laneClaimView() and runView() are core\'s lane ClaimView and RunView, deterministic', () => {
    const lane = fx.laneClaimView();
    assert.equal(lane.key, LANE);
    assert.deepEqual(lane.owner, fx.session('a5'));
    assert.deepEqual(lane.operator, { human: 'mark', channel: 'session-direct', verified: false, confirmed_at: fx.FIXED_NOW });
    assert.deepEqual(fx.operator(), lane.operator);
    assert.equal(lane.lease_until, '2026-12-10T17:30:00Z');
    assert.equal(lane.heartbeat_at, fx.FIXED_NOW);
    assert.equal(lane.stale, false);
    assert.deepEqual(fx.laneClaimView(), lane, 'deterministic');
    assert.equal(fx.laneClaimView({ stale: true }).stale, true);

    const run = fx.runView();
    assert.deepEqual(Object.keys(run), ['id', 'state', 'started_at', 'expected_end', 'overdue']);
    assert.equal(run.state, 'running');
    assert.equal(run.expected_end, '2026-12-10T18:10:00Z');
    assert.equal(run.overdue, false);
    assert.equal(fx.runView({ overdue: true }).overdue, true);
    assert.deepEqual(fx.runView(), run, 'deterministic');
  });

  it('F2. overlapView() is core\'s OverlapView, and a claim answering overlaps replays through the fake', () => {
    assert.deepEqual(fx.overlapView(), {
      with: 'LG-405', owner: fx.session('3f'), state: 'building', subsystems: ['dashboard'], values: [], barriers: [],
    });
    const fake = install({ scenario: { claim: fx.okClaim(fx.laneClaimView(), { overlaps: [fx.overlapView()] }) } });
    const r = run(fake, ['claim', LANE, '--json']);
    assert.equal(r.status, 0, r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(json.key, LANE);
    assert.deepEqual(json.overlaps, [fx.overlapView()]);
  });

  it('F3. request() and okRequest() are core\'s RequestView, with and without an orchestrator', () => {
    const req = fx.request();
    assert.equal(req.id, 'R-17');
    assert.equal(req.op, 'submit');
    assert.equal(req.pr, pull(1402));
    assert.deepEqual(req.by, fx.session('7e'));
    assert.match(req.head, HEX40);
    assert.equal(req.priority, 'normal');
    const ok = fx.okRequest(req);
    assert.equal(ok.code, 0);
    assert.deepEqual(ok.json, {
      ok: true, lane: LANE, queue: 'LG-300', request: req,
      orchestrator: { holder: fx.session('a5'), operator: fx.operator(), stale: false },
    });
    assert.equal(fx.okRequest(req, { orchestrator: null }).json.orchestrator, null);
    assert.deepEqual(fx.okRequest(), ok, 'request() is the default');
  });

  it('F4. okDecide() and candidate() are core\'s DecisionView and CandidateView', () => {
    const c = fx.candidate();
    assert.equal(c.position, 1);
    assert.equal(c.pr, pull(1402));
    assert.match(c.head, HEX40);
    assert.equal(c.priority, 'normal');
    assert.deepEqual(c.submitted_by, fx.session('7e'));
    assert.deepEqual(c.footprint, { subsystems: ['billing', 'dashboard'], barriers: [], risk: [], tests: [], full: false, blast: 2 });
    const d = fx.okDecide();
    assert.equal(d.code, 0);
    assert.deepEqual(d.json, {
      ok: true, lane: LANE, queue: 'LG-300',
      decision: { id: 'D-31', op: 'accept', pr: pull(1402), answers: ['R-17'] },
      candidates: [c],
    });
  });

  it('F5. queueLane(), okQueue(), footprintObj(), okFootprint() and okHeartbeat() are core\'s views', () => {
    const q = fx.queueLane();
    assert.equal(q.lane, LANE);
    assert.equal(q.orchestrator.status, 'live');
    assert.deepEqual(q.orchestrator.holder, fx.session('a5'));
    assert.equal(q.orchestrator.operator.human, 'mark');
    assert.deepEqual(Object.keys(q), ['lane', 'queue', 'orchestrator', 'candidates', 'batches', 'pending', 'unanswered', 'withdrawals']);
    assert.deepEqual(fx.laneRow(), q.orchestrator);
    const q2 = fx.queueLane({ lane: 'lane:AOCyberAI/aodex@main', queue: 'LG-310', candidates: [] });
    const all = fx.okQueue([q, q2]);
    assert.equal(all.code, 0);
    assert.equal(all.json.ok, true);
    assert.deepEqual(all.json.lanes, [q, q2]);
    assert.equal(all.json.checked_at, fx.FIXED_NOW);
    assert.ok(Number.isInteger(all.json.lane_minutes));

    const fp = fx.footprintObj();
    assert.deepEqual(fp.subsystems, ['billing', 'dashboard']);
    assert.deepEqual(fp.size, { files: 7, added: 180, deleted: 32 });
    assert.equal(fp.blast, 2);
    assert.equal(fp.map, '.aoforge/footprint.yml');
    const okFp = fx.okFootprint();
    assert.deepEqual(Object.keys(okFp.json), ['ok', 'pr', 'head', 'base', 'footprint', 'value_map']);
    assert.deepEqual(okFp.json.footprint, fp);

    const beat = fx.okHeartbeat([fx.laneClaimView()]);
    assert.deepEqual(beat, { code: 0, json: { ok: true, renewed: [fx.laneClaimView()], skipped: [] } });
  });

  it('F6. gatesFile() writes the one gates file; CONTRACT_ASSUMPTIONS confirms each orchestration shape; no clock', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gates-'));
    try {
      const file = fx.gatesFile(dir);
      assert.equal(file, path.join(dir, 'gates.json'));
      const gates = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.match(gates.sha, HEX40);
      assert.deepEqual(gates.commands, [{ cmd: 'go test ./...', exit: 0, seconds: 412 }]);
      assert.equal(gates.at, fx.FIXED_NOW);
      assert.deepEqual(fs.readdirSync(dir), ['gates.json']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    const entry = (shape) => fx.CONTRACT_ASSUMPTIONS.find((a) => a.shape === shape);
    const sorted = (keys) => [...keys].sort();
    const shapes = {
      'lane claim view': Object.keys(fx.laneClaimView()),
      'operator': Object.keys(fx.operator()),
      'run view': Object.keys(fx.runView()),
      'overlap view': Object.keys(fx.overlapView()),
      'heartbeat': Object.keys(fx.okHeartbeat().json),
      'request': Object.keys(fx.okRequest().json),
      'request event': Object.keys(fx.request()),
      'decide': Object.keys(fx.okDecide().json),
      'candidate': Object.keys(fx.candidate()),
      'queue': Object.keys(fx.okQueue().json),
      'queue lane': Object.keys(fx.queueLane()),
      'lane row': Object.keys(fx.laneRow()),
      'footprint': Object.keys(fx.okFootprint().json),
      'footprint object': Object.keys(fx.footprintObj()),
    };
    for (const [shape, keys] of Object.entries(shapes)) {
      const e = entry(shape);
      assert.ok(e, `an entry for ${shape}`);
      assert.equal(e.status, 'confirmed', shape);
      assert.match(e.source, /protocol\.md §4|\.go/, shape);
      assert.deepEqual(sorted(e.keys), sorted(keys), shape);
    }
    for (const shape of ['pending', 'withdrawal', 'gates file', 'refusal orchestration extras']) {
      assert.equal((entry(shape) || {}).status, 'confirmed', shape);
    }

    const source = fs.readFileSync(require.resolve('./__fixtures__/work-ledger-fixtures.cjs'), 'utf8');
    for (const banned of ['Date.now', 'Math.random', 'randomUUID']) assert.ok(!source.includes(banned), banned);
  });
});
