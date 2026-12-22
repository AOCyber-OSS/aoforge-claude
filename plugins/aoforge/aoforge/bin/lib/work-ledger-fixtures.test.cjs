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
 *  7. slow(resp, 1000) under spawnSync timeout 200: the child is killed (ETIMEDOUT) and the call is logged.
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
 * 13. refusal(reason, o) is {code: 3, json: {ok: false, reason, message, session, ...extras}, stderr} with the
 *     real stderr line; every contract 1.1 reason builds with its extras; a reserved reason builds as a
 *     generic refusal; human-token-in-session carries token_kind.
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

    const fake = install({ scenario: { list: [delayed], show: [fx.slow(answer, 50)] } });
    const r = run(fake, ['list', '--json'], { timeout: 200 });
    assert.equal(r.error && r.error.code, 'ETIMEDOUT');
    assert.deepEqual(fake.readCalls().map((c) => c.argv), [['list', '--json']]);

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
