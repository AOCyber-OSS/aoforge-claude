'use strict';

/**
 * Tests for work-ledger-client.cjs (TRD 83-02): the one seam that spawns a core binary
 * (`aoforge-ledger`, `aoforge-orchestrate`). Every spawn goes to the 83-01 fake; nothing here runs a
 * real core binary, reads a keychain or reaches GitHub.
 *
 * Test list, outermost first (the default runner spawning the fake, then the injected runner, then
 * the pure helpers). A5 = session('a5').session_id.
 *
 * Spawned fake (default runner):
 *  1. run('claim', ['LG-212'], {needsIdentity, flags: {sessionId: A5}}) answered okClaim() → code 0, json.claim.key;
 *     the log shows `version --json` then `claim LG-212 --json` with AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID=A5,
 *     AOFORGE_SESSION_NAME=a5, AOFORGE_HUMAN null; no argv entry is --session or --ledger.
 *  2. Exit passthrough: already-owned → 3 (owner b7); offline → 4 (spooled false); failure → 1; usage → 2.
 *  3. Wrong-owner isolation: update answered not-owner → 3; exactly one update call; the state dir gained only
 *     version.json.
 *  4. Timeout: slow 2000 ms under timeoutMs 300 → code 1, timed_out, message names 0.3 s; timeoutMs 0 → no timeout.
 *  5. Garbled stdout on exit 0 → code 1, `unreadable JSON from aoforge-ledger claim`.
 *  6. Handshake once per session per binary: same session → one version call; another session → a second; a new
 *     binary mtime → a third; build metadata accepted; aoforge-orchestrate (a copy, AOFORGE_ORCHESTRATE_BIN) gets its
 *     own cache entry.
 *  7. Incompatible: too new → "update the plugin", too old → "aof-tools ledger install", garbled version →
 *     unreadable; the verb is never called.
 *  8. Passthrough: a child script runs heartbeat --every 1s with passthrough; the fake's line reaches the child's
 *     own stdout, argv has no --json, code 0.
 *
 * Env, discovery, identity (injected env/home; _setRunner(capture) where a spawn is checked):
 *  9. Env passthrough: the caller's ledger repo, token, GH_TOKEN and AOFORGE_HUMAN reach the child unchanged, and
 *     are absent when absent; the only added keys are AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME.
 * 10. No token code: a token helper on PATH is never run; a human file is never read; only the binary is spawned.
 * 11. Discovery order: env variable, install dir, PATH; none → looked list; a wrong env variable is an error naming
 *     the value, never a fallback; aoforge-orchestrate reads AOFORGE_ORCHESTRATE_BIN.
 * 12. No binary → code 1, the install hint (`aof-tools ledger install`; `--orchestrator` for the orchestrator);
 *     nothing spawned.
 * 13. Identity: flag > AOFORGE_SESSION_ID > CLAUDE_CODE_SESSION_ID; name rule; a flag or AOFORGE_SESSION_ID that is
 *     not a UUID refused (#209: code 2, nothing spawned, no fall back); a harness id that is not one warned;
 *     needsIdentity with no id → code 1 and nothing spawned.
 * 13b. #209 wrong-session isolation: a bad --session-id beside a real CLAUDE_CODE_SESSION_ID spawns nothing.
 * 14. Sign-in: `no ledger token … aoforge-ledger login` → isSignInError; other errors are not; signInHint wording.
 * 15. isConfigured: off switch, nothing found, state dir, AOFORGE_LEDGER_BIN set.
 * 16. readSnapshot: items and claims; offline; timed out after 8 s; not signed in; no session identity; not
 *     configured; one list call.
 * 16b. readSnapshot leaves out waits in an ended state (resolved, withdrawn, expired, abandoned, done; any case), keeps
 *     open waits and every item that is not a wait, whatever its state (#201).
 * 17. _setRunner(fn) used by run; _setRunner(null) restores the default; _resetClient() clears runner and memo.
 *
 * Hermetic: fakes live under os.tmpdir() (TMPDIR points at a scratch dir) with HOME inside the fake root.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const client = require('./work-ledger-client.cjs');
const {
  installFakeLedger, session, item, claimView, okClaim, okItem, okList, versionOk, versionTooNew, versionTooOld, refusal, offline, failure, usage, slow, garbled,
} = require('./__fixtures__/work-ledger-fixtures.cjs');
const { waitView } = require('./__fixtures__/work-ledger-wait-fixtures.cjs');

const A5 = session('a5').session_id;

const fakes = [];
function newFake(scenario = {}) {
  const fake = installFakeLedger({ scenario });
  fakes.push(fake);
  return fake;
}

afterEach(() => {
  client._resetClient();
  while (fakes.length) fakes.pop().cleanup();
});

describe('work-ledger-client: spawned fake (default runner)', () => {
  it('1. run claim: version handshake, then the verb with --json and the identity env only', () => {
    const fake = newFake({ claim: okClaim() });
    const r = client.run('claim', ['LG-212'], {
      env: fake.env(), home: fake.home, flags: { sessionId: A5 }, needsIdentity: true,
    });
    assert.equal(r.code, 0);
    assert.equal(r.json.claim.key, 'LG-212');
    const calls = fake.readCalls();
    assert.deepEqual(calls.map((c) => c.argv), [['version', '--json'], ['claim', 'LG-212', '--json']]);
    assert.deepEqual(calls[1].env, {
      AOFORGE_HARNESS: 'claude', AOFORGE_SESSION_ID: A5, AOFORGE_SESSION_NAME: 'a5', AOFORGE_HUMAN: null,
    });
    for (const c of calls) {
      assert.ok(!c.argv.includes('--session') && !c.argv.includes('--ledger'), `argv ${c.argv.join(' ')}`);
    }
  });

  it('2. exit codes 1, 2, 3 and 4 pass through with core\'s JSON', () => {
    const fake = newFake({
      claim: [
        refusal('already-owned', { owner: session('b7') }),
        offline(),
        failure('repo not found'),
        usage(),
        { ...failure('panic'), code: 7 },
      ],
    });
    const opts = { env: fake.env(), home: fake.home, flags: { sessionId: A5 }, needsIdentity: true };

    const owned = client.run('claim', ['LG-212'], opts);
    assert.equal(owned.code, 3);
    assert.equal(owned.json.reason, 'already-owned');
    assert.equal(owned.json.owner.name, 'b7');

    const off = client.run('claim', ['LG-212'], opts);
    assert.equal(off.code, 4);
    assert.equal(off.json.spooled, false);

    const failed = client.run('claim', ['LG-212'], opts);
    assert.equal(failed.code, 1);
    assert.equal(failed.message, 'repo not found');

    const bad = client.run('claim', ['LG-212'], opts);
    assert.equal(bad.code, 2);
    assert.equal(bad.json.error, 'AOFORGE_SESSION_ID is required to write');

    // Any exit outside 0-4 is not core's contract: exit 1 with the reason.
    const odd = client.run('claim', ['LG-212'], opts);
    assert.equal(odd.code, 1);
    assert.match(odd.message, /unexpected exit 7 from aoforge-ledger claim/);
  });

  it('3. wrong-owner isolation: not-owner is exit 3, one call, nothing written but the version cache', () => {
    const fake = newFake({ update: refusal('not-owner', { owner: session('b7') }) });
    const env = fake.env();
    const r = client.run('update', ['LG-212', '--state', 'in-ci'], {
      env, home: fake.home, flags: { sessionId: A5 }, needsIdentity: true,
    });
    assert.equal(r.code, 3);
    assert.equal(r.json.reason, 'not-owner');
    assert.equal(r.json.owner.name, 'b7');
    assert.equal(fake.readCalls().filter((c) => c.argv[0] === 'update').length, 1);
    assert.deepEqual(fs.readdirSync(client.stateDir({ env, home: fake.home })), ['version.json']);
  });

  it('4. timeout: a slow answer past timeoutMs is exit 1 naming the seconds; timeoutMs 0 waits', () => {
    const fake = newFake({ new: [okItem(), slow(okItem(), 2000), slow(okItem(), 500)] });
    const opts = { env: fake.env(), home: fake.home, flags: { sessionId: A5 }, needsIdentity: true };
    // Warm the handshake under the default timeout, so only the verb runs under 300 ms.
    assert.equal(client.run('new', ['--type', 'task'], opts).code, 0);

    const slowRun = client.run('new', ['--type', 'task'], { ...opts, timeoutMs: 300 });
    assert.equal(slowRun.code, 1);
    assert.equal(slowRun.timed_out, true);
    assert.match(slowRun.message, /aoforge-ledger new timed out after 0\.3 s/);

    const patient = client.run('new', ['--type', 'task'], { ...opts, timeoutMs: 0 });
    assert.equal(patient.code, 0);
    assert.equal(patient.json.item.id, 'LG-212');
  });

  it('5. garbled stdout on exit 0 is exit 1, unreadable JSON; an empty stdout names core\'s stderr', () => {
    const fake = newFake({ claim: [garbled(), { code: 1, stderr: 'aoforge-ledger: boom\n' }] });
    const opts = { env: fake.env(), home: fake.home, flags: { sessionId: A5 }, needsIdentity: true };

    const garbledRun = client.run('claim', ['LG-212'], opts);
    assert.equal(garbledRun.code, 1);
    assert.equal(garbledRun.message, 'unreadable JSON from aoforge-ledger claim');
    assert.equal(garbledRun.json, undefined);

    const empty = client.run('claim', ['LG-212'], opts);
    assert.equal(empty.code, 1);
    assert.equal(empty.message, 'no JSON from aoforge-ledger claim (exit 1): aoforge-ledger: boom');
  });

  it('6. handshake once per session per binary build, cached in version.json; each binary has its own entry', () => {
    const fake = newFake({ list: okList([]), status: okList([]) });
    const env = fake.env();
    const B7 = session('b7').session_id;
    const versionCalls = () => fake.readCalls().filter((c) => c.argv[0] === 'version').length;
    // _resetClient between runs: only the cache file may spare a handshake, as across processes.
    const runAs = (sessionId, o = {}) => {
      client._resetClient();
      return client.run(o.verb || 'list', o.args || ['--mine'], {
        env: o.env || env, home: fake.home, flags: { sessionId }, binary: o.binary,
      });
    };

    assert.equal(runAs(A5).code, 0);
    assert.equal(runAs(A5).code, 0);
    assert.equal(versionCalls(), 1, 'one session: one handshake');

    assert.equal(runAs(B7).code, 0);
    assert.equal(versionCalls(), 2, 'another session: a second handshake');

    const later = new Date(fs.statSync(fake.binPath).mtimeMs + 10000);
    fs.utimesSync(fake.binPath, later, later);
    assert.equal(runAs(B7).code, 0);
    assert.equal(versionCalls(), 3, 'a new binary build: a third handshake');

    const cacheFile = path.join(client.stateDir({ env, home: fake.home }), 'version.json');
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.equal(cache['aoforge-ledger'].version.binary, versionOk().json.binary, 'build metadata accepted');
    assert.equal(cache['aoforge-ledger'].session_id, B7);
    assert.equal(cache['aoforge-ledger'].realpath, fs.realpathSync(fake.binPath));

    // A second core binary: a copy of the fake named aoforge-orchestrate, found through its own variable.
    const orchDir = path.join(fake.root, 'orch');
    fs.mkdirSync(orchDir);
    fs.writeFileSync(path.join(orchDir, 'package.json'), '{"type":"commonjs"}\n');
    const orchPath = path.join(orchDir, 'aoforge-orchestrate');
    fs.copyFileSync(fake.binPath, orchPath);
    fs.chmodSync(orchPath, 0o755);
    const orchEnv = { ...env, AOFORGE_ORCHESTRATE_BIN: orchPath };
    const orch = { env: orchEnv, binary: 'aoforge-orchestrate', verb: 'status', args: [] };
    assert.equal(runAs(B7, orch).code, 0);
    assert.equal(runAs(B7, orch).code, 0);
    assert.equal(versionCalls(), 4, 'the orchestrator binary has its own handshake, once');
    assert.deepEqual(fake.readCalls().at(-1).argv, ['status', '--json']);

    const both = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.deepEqual(Object.keys(both).sort(), ['aoforge-ledger', 'aoforge-orchestrate']);
    assert.equal(both['aoforge-orchestrate'].realpath, fs.realpathSync(orchPath));
    assert.deepEqual(both['aoforge-ledger'], cache['aoforge-ledger']);
  });

  it('7. an incompatible or unreadable version is exit 1 naming which side to upgrade; the verb never runs', () => {
    const fake = newFake({ version: versionTooNew(), claim: okClaim() });
    const env = fake.env();
    const opts = { env, home: fake.home, flags: { sessionId: A5 }, needsIdentity: true };
    const verbCalls = () => fake.readCalls().filter((c) => c.argv[0] !== 'version').length;

    const tooNew = client.run('claim', ['LG-212'], opts);
    assert.equal(tooNew.code, 1);
    assert.match(tooNew.message, /aoforge-ledger 2\.0\.0 speaks contract 2\.0 to 2\.0/);
    assert.match(tooNew.message, /this aoforge-claude speaks contract 1\.x: update the plugin \(`\/plugin update aoforge@aocyber`\)/);

    fake.setScenario({ version: versionTooOld(), claim: okClaim() });
    const tooOld = client.run('claim', ['LG-212'], opts);
    assert.equal(tooOld.code, 1);
    assert.match(tooOld.message, /upgrade the binary: aof-tools ledger install$/);

    fake.setScenario({ version: garbled(), claim: okClaim() });
    const unreadable = client.run('claim', ['LG-212'], opts);
    assert.equal(unreadable.code, 1);
    assert.match(unreadable.message, /^unreadable version JSON from aoforge-ledger/);

    fake.setScenario({ version: { code: 2, json: { ok: false, error: 'unknown command' } }, claim: okClaim() });
    const failedVersion = client.run('claim', ['LG-212'], opts);
    assert.equal(failedVersion.code, 1);
    assert.match(failedVersion.message, /aoforge-ledger version --json failed \(exit 2\)/);

    assert.equal(verbCalls(), 0, 'the verb is never run against an incompatible binary');
    assert.equal(fs.existsSync(path.join(client.stateDir({ env, home: fake.home }), 'version.json')), false,
      'nothing incompatible is cached');
  });

  it('8. passthrough: the binary\'s own lines reach the caller\'s stdout as printed; no --json; core\'s exit code', () => {
    const fake = newFake({ heartbeat: { code: 0, stdout: 'beat 1\n' } });
    // A child process stands in for the CLI: its stdout is what the session would see. It runs with
    // the defaults (process.env, HOME), which fake.env() points at the fake.
    const child = path.join(fake.root, 'passthrough-child.cjs');
    fs.writeFileSync(child, [
      "'use strict';",
      `const client = require(${JSON.stringify(require.resolve('./work-ledger-client.cjs'))});`,
      `const r = client.run('heartbeat', ['--every', '1s'], { passthrough: true, needsIdentity: true, flags: { sessionId: ${JSON.stringify(A5)} } });`,
      "process.stderr.write('RESULT ' + JSON.stringify(r) + '\\n');",
      '',
    ].join('\n'));
    const out = spawnSync(process.execPath, [child], { env: fake.env(), encoding: 'utf8', timeout: 20000 });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, 'beat 1\n');
    const line = out.stderr.split('\n').find((l) => l.startsWith('RESULT '));
    const result = JSON.parse(line.slice('RESULT '.length));
    assert.equal(result.code, 0);
    assert.equal(result.json, undefined, 'passthrough parses nothing');
    const beat = fake.readCalls().find((c) => c.argv[0] === 'heartbeat');
    assert.deepEqual(beat.argv, ['heartbeat', '--every', '1s']);
    assert.equal(beat.env.AOFORGE_SESSION_NAME, 'a5');
  });
});

/** What the default runner returns for one of the fake's builder responses. */
function wire(resp) {
  const stdout = resp.json !== undefined ? JSON.stringify(resp.json) + '\n' : (resp.stdout || '');
  return { status: resp.code, signal: null, stdout, stderr: resp.stderr || '', error: null };
}

/**
 * A runner for _setRunner that records each call `{bin, argv, options}` and answers from `answers`
 * (verb → builder response, or a function of (argv, options) returning a runner result). `version`
 * answers versionOk() unless `answers` names it.
 */
function captureRunner(answers = {}) {
  const calls = [];
  const runner = (bin, argv, options) => {
    calls.push({ bin, argv, options });
    const verb = argv[0];
    if (Object.prototype.hasOwnProperty.call(answers, verb)) {
      const a = answers[verb];
      return typeof a === 'function' ? a(argv, options) : wire(a);
    }
    if (verb === 'version') return wire(versionOk());
    return wire(failure(`capture runner: no answer for ${verb}`));
  };
  return { runner, calls };
}

/** A minimal hand-built caller env: the fake binary through AOFORGE_LEDGER_BIN, HOME in the fake root. */
function bareEnv(fake, extra = {}) {
  return { PATH: '/usr/bin:/bin', HOME: fake.home, AOFORGE_LEDGER_BIN: fake.binPath, ...extra };
}

describe('work-ledger-client: env, discovery, identity', () => {
  it('9. env passthrough: the caller\'s variables reach the child unchanged; only the three identity keys are added', () => {
    const fake = newFake();
    const passed = {
      AOFORGE_LEDGER_REPO: 'AOCyberAI/aoforge-ledger-test',
      AOFORGE_LEDGER_TOKEN: 'x',
      GH_TOKEN: 'y',
      AOFORGE_HUMAN: 'mark',
    };
    const added = ['AOFORGE_HARNESS', 'AOFORGE_SESSION_ID', 'AOFORGE_SESSION_NAME'];

    const withVars = bareEnv(fake, passed);
    const cap = captureRunner({ list: okList() });
    client._setRunner(cap.runner);
    assert.equal(client.run('list', ['--mine'], { env: withVars, home: fake.home, flags: { sessionId: A5 } }).code, 0);
    const child = cap.calls.find((c) => c.argv[0] === 'list').options.env;
    for (const [k, v] of Object.entries(withVars)) assert.equal(child[k], v, `${k} passes through unchanged`);
    assert.deepEqual(Object.keys(child).filter((k) => !(k in withVars)).sort(), added);
    assert.equal(child.AOFORGE_HARNESS, 'claude');
    assert.equal(child.AOFORGE_SESSION_ID, A5);
    assert.equal(child.AOFORGE_SESSION_NAME, 'a5');

    client._resetClient();
    const without = bareEnv(fake);
    const cap2 = captureRunner({ list: okList() });
    client._setRunner(cap2.runner);
    assert.equal(client.run('list', ['--mine'], { env: without, home: fake.home, flags: { sessionId: A5 } }).code, 0);
    for (const c of cap2.calls) {
      for (const k of Object.keys(passed)) assert.equal(k in c.options.env, false, `${k} is never added (${c.argv[0]})`);
    }
    const child2 = cap2.calls.find((c) => c.argv[0] === 'list').options.env;
    assert.deepEqual(Object.keys(child2).filter((k) => !(k in without)).sort(), added);
  });

  it('10. no token code: a token helper on PATH is never run, a human file never read, only the binary spawned', () => {
    const fake = newFake();
    const helperDir = path.join(fake.root, 'helper');
    const marker = path.join(fake.root, 'token-helper-ran');
    fs.mkdirSync(helperDir);
    const helper = path.join(helperDir, 'aoforge-ledger-token');
    fs.writeFileSync(helper, `#!/bin/sh\ntouch '${marker}'\necho not-a-token\n`);
    fs.chmodSync(helper, 0o755);
    const humanFile = path.join(fake.home, '.config', 'aoforge-ledger', 'human');
    fs.mkdirSync(path.dirname(humanFile), { recursive: true });
    fs.writeFileSync(humanFile, 'mark\n');

    const env = bareEnv(fake, { PATH: [helperDir, '/usr/bin', '/bin'].join(path.delimiter) });
    const cap = captureRunner({ list: okList() });
    client._setRunner(cap.runner);
    const r = client.run('list', ['--mine'], { env, home: fake.home, flags: { sessionId: A5 } });
    assert.equal(r.code, 0);
    assert.equal(fs.existsSync(marker), false, 'the token helper was never run');
    assert.ok(cap.calls.length > 0);
    for (const c of cap.calls) {
      assert.equal(c.bin, fake.binPath, 'only the core binary is spawned (no security, no gh, no helper)');
      assert.equal('AOFORGE_HUMAN' in c.options.env, false, 'the human file is never read into the env');
    }
  });

  it('11. discovery: the env variable, then the install dir, then PATH; a wrong env variable never falls back', () => {
    const fake = newFake();
    const home = fake.home;
    const exe = (file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(fake.binPath, file);
      fs.chmodSync(file, 0o755);
      return file;
    };
    const pathDir = path.join(fake.root, 'on-path');
    const emptyDir = path.join(fake.root, 'empty');
    fs.mkdirSync(emptyDir);
    const onPath = exe(path.join(pathDir, 'aoforge-ledger'));
    const installed = exe(path.join(client.installDir({ env: {}, home }), 'aoforge-ledger'));
    assert.equal(client.installDir({ env: {}, home }), path.join(home, '.claude', 'aoforge', 'state', 'work-ledger', 'bin'));

    const viaEnv = client.discoverBinary({ env: { AOFORGE_LEDGER_BIN: fake.binPath, PATH: pathDir }, home });
    assert.deepEqual([viaEnv.found, viaEnv.source, viaEnv.path], [true, 'env', fake.binPath]);

    const viaInstall = client.discoverBinary({ env: { PATH: pathDir }, home });
    assert.deepEqual([viaInstall.found, viaInstall.source, viaInstall.path], [true, 'install', installed]);

    // Not executable in the install dir: skipped, not run.
    fs.chmodSync(installed, 0o644);
    const viaPath = client.discoverBinary({ env: { PATH: ['', emptyDir, pathDir].join(path.delimiter) }, home });
    assert.deepEqual([viaPath.found, viaPath.source, viaPath.path], [true, 'path', onPath]);

    const none = client.discoverBinary({ env: { PATH: emptyDir }, home });
    assert.equal(none.found, false);
    assert.deepEqual(none.looked, ['$AOFORGE_LEDGER_BIN', client.installDir({ env: {}, home }), 'PATH']);

    fs.chmodSync(installed, 0o755);
    const wrong = client.discoverBinary({ env: { AOFORGE_LEDGER_BIN: '/nonexistent/aoforge-ledger', PATH: pathDir }, home });
    assert.equal(wrong.found, false, 'a wrong AOFORGE_LEDGER_BIN never falls back to the install dir or PATH');
    assert.match(wrong.reason, /AOFORGE_LEDGER_BIN=\/nonexistent\/aoforge-ledger/);

    // AOFORGE_WORK_LEDGER_DIR moves the state dir, and the install dir with it.
    const moved = path.join(fake.root, 'state');
    assert.equal(client.installDir({ env: { AOFORGE_WORK_LEDGER_DIR: moved }, home }), path.join(moved, 'bin'));

    // aoforge-orchestrate reads its own variable, never the ledger's.
    const orchPath = exe(path.join(fake.root, 'orch', 'aoforge-orchestrate'));
    const orch = client.discoverBinary({
      env: { AOFORGE_ORCHESTRATE_BIN: orchPath, AOFORGE_LEDGER_BIN: fake.binPath, PATH: emptyDir }, home, name: 'aoforge-orchestrate',
    });
    assert.deepEqual([orch.found, orch.source, orch.path], [true, 'env', orchPath]);
    const noOrch = client.discoverBinary({ env: { AOFORGE_LEDGER_BIN: fake.binPath, PATH: emptyDir }, home, name: 'aoforge-orchestrate' });
    assert.equal(noOrch.found, false);
    assert.deepEqual(noOrch.looked, ['$AOFORGE_ORCHESTRATE_BIN', client.installDir({ env: {}, home }), 'PATH']);
  });

  it('12. no binary: exit 1 with the install hint, and nothing is spawned', () => {
    const fake = newFake();
    const env = fake.envWithoutBinary();
    const looked = ['$AOFORGE_LEDGER_BIN', client.installDir({ env, home: fake.home }), 'PATH'];
    const cap = captureRunner();
    client._setRunner(cap.runner);

    const r = client.run('list', ['--mine'], { env, home: fake.home, flags: { sessionId: A5 } });
    assert.equal(r.code, 1);
    assert.equal(r.missing, true);
    assert.equal(r.message, client.installHint('aoforge-ledger', looked));
    assert.equal(r.message,
      `aoforge-ledger not found (looked in: $AOFORGE_LEDGER_BIN, ${looked[1]}, PATH). Install the release this plugin ` +
      'needs: aof-tools ledger install (from AOCyberAI/aoforge, checked against SHA256SUMS), or point AOFORGE_LEDGER_BIN at a build.');

    const orch = client.run('status', [], { env, home: fake.home, flags: { sessionId: A5 }, binary: 'aoforge-orchestrate' });
    assert.equal(orch.code, 1);
    assert.equal(orch.message,
      `aoforge-orchestrate not found (looked in: $AOFORGE_ORCHESTRATE_BIN, ${looked[1]}, PATH). Only the session ` +
      'holding a lane needs it: aof-tools ledger install --orchestrator, or point AOFORGE_ORCHESTRATE_BIN at a build.');

    const wrong = client.run('list', ['--mine'], {
      env: { ...env, AOFORGE_LEDGER_BIN: '/nonexistent/aoforge-ledger' }, home: fake.home, flags: { sessionId: A5 },
    });
    assert.equal(wrong.code, 1);
    assert.equal(wrong.missing, true);
    assert.match(wrong.message, /^AOFORGE_LEDGER_BIN=\/nonexistent\/aoforge-ledger is not an executable file/);

    assert.deepEqual(cap.calls, [], 'nothing spawned, not even version');
  });

  it('13. identity: --session-id, then AOFORGE_SESSION_ID, then CLAUDE_CODE_SESSION_ID; a chosen non-UUID refused, a harness one warned', () => {
    const B7 = session('b7').session_id;
    const C1 = session('c1').session_id;
    const pick = (o) => {
      const id = client.resolveIdentity(o);
      return [id.sessionId, id.name];
    };
    assert.deepEqual(pick({ flags: { sessionId: A5 }, env: { AOFORGE_SESSION_ID: B7, CLAUDE_CODE_SESSION_ID: C1 } }), [A5, 'a5']);
    assert.deepEqual(pick({ env: { AOFORGE_SESSION_ID: B7, CLAUDE_CODE_SESSION_ID: C1 } }), [B7, 'b7']);
    assert.deepEqual(pick({ env: { CLAUDE_CODE_SESSION_ID: C1 } }), [C1, 'c1']);
    assert.deepEqual(pick({ env: { CLAUDE_CODE_SESSION_ID: C1, AOFORGE_SESSION_NAME: 'mark-main' } }), [C1, 'mark-main']);
    assert.deepEqual(pick({ flags: { session: 'zz' }, env: { CLAUDE_CODE_SESSION_ID: C1, AOFORGE_SESSION_NAME: 'mark-main' } }), [C1, 'zz']);
    assert.deepEqual(pick({ env: { CLAUDE_CODE_SESSION_ID: A5.toUpperCase() } }), [A5.toUpperCase(), 'a5'], 'the name is lowercased');
    assert.deepEqual(client.resolveIdentity({ env: {} }), { sessionId: null, name: null, warnings: [] });

    // #209 (named change, was "ignored with a warning" and a fall back to CLAUDE_CODE_SESSION_ID): a --session-id or
    // AOFORGE_SESSION_ID that is not a UUID is refused, naming its source, and never replaced by the harness's id.
    const literal = client.resolveIdentity({ env: { AOFORGE_SESSION_ID: '${CLAUDE_SESSION_ID}', CLAUDE_CODE_SESSION_ID: C1 } });
    assert.deepEqual([literal.sessionId, literal.name], [null, null]);
    assert.deepEqual(literal.refused, {
      source: 'AOFORGE_SESSION_ID',
      value: '${CLAUDE_SESSION_ID}',
      message: 'AOFORGE_SESSION_ID="${CLAUDE_SESSION_ID}" refused: not a session UUID. Nothing was run; the work ledger never uses CLAUDE_CODE_SESSION_ID in its place.',
    });

    const badFlag = client.resolveIdentity({ flags: { sessionId: 'abc' }, env: { CLAUDE_CODE_SESSION_ID: C1 } });
    assert.deepEqual([badFlag.sessionId, badFlag.name], [null, null]);
    assert.equal(badFlag.refused.source, '--session-id');
    assert.match(badFlag.refused.message, /^--session-id="abc" refused: not a session UUID\./);

    // A valid UUID is unchanged, and a harness id that is not one is still only a warning (no --session-id given).
    assert.equal(client.resolveIdentity({ flags: { sessionId: A5 }, env: { AOFORGE_SESSION_ID: 'junk' } }).refused, undefined);
    const harness = client.resolveIdentity({ env: { CLAUDE_CODE_SESSION_ID: 'junk' } });
    assert.deepEqual([harness.sessionId, harness.refused, harness.warnings], [null, undefined, ['CLAUDE_CODE_SESSION_ID="junk" ignored: not a session UUID']]);

    // A write needs an identity: refused before anything is spawned, not even version.
    const fake = newFake();
    const cap = captureRunner({ list: okList() });
    client._setRunner(cap.runner);
    const refused = client.run('claim', ['LG-212'], { env: bareEnv(fake), home: fake.home, needsIdentity: true });
    assert.equal(refused.code, 1);
    assert.equal(refused.message, 'no session identity: run through the work-ledger skill or set AOFORGE_SESSION_ID');
    assert.deepEqual(cap.calls, []);

    // #209 (named change, was a read with the bad id dropped): a caller's AOFORGE_SESSION_ID that is not a UUID is
    // refused with exit 2 before anything is spawned, a read too.
    const read = client.run('list', [], { env: bareEnv(fake, { AOFORGE_SESSION_ID: '${CLAUDE_SESSION_ID}' }), home: fake.home });
    assert.equal(read.code, 2);
    assert.equal(read.refused, true);
    assert.match(read.message, /^AOFORGE_SESSION_ID="\$\{CLAUDE_SESSION_ID\}" refused: not a session UUID\./);
    assert.deepEqual(cap.calls, []);
  });

  it('13b. #209 wrong-session isolation: a bad --session-id beside a real CLAUDE_CODE_SESSION_ID writes nothing, under either', () => {
    const B7 = session('b7').session_id;
    const fake = newFake();
    const cap = captureRunner({ claim: okClaim(claimView({ owner: session('b7') })) });
    client._setRunner(cap.runner);
    const env = bareEnv(fake, { CLAUDE_CODE_SESSION_ID: B7 });
    const r = client.run('claim', ['LG-285'], { env, home: fake.home, flags: { sessionId: 'LG-285-waiter' }, needsIdentity: true });
    assert.equal(r.code, 2);
    assert.match(r.message, /^--session-id="LG-285-waiter" refused: not a session UUID\./);
    assert.deepEqual(cap.calls, [], 'no version, no claim: nothing is recorded under b7 or anyone');

    const ok = client.run('claim', ['LG-285'], { env, home: fake.home, flags: { sessionId: A5 }, needsIdentity: true });
    assert.equal(ok.code, 0, ok.message);
    const claim = cap.calls.find((c) => c.argv[0] === 'claim');
    assert.equal(claim.options.env.AOFORGE_SESSION_ID, A5, 'a valid --session-id is used as given');
  });

  it('14. sign-in: a binary that is not signed in is recognized; the hint names the command to run', () => {
    const notSignedIn = 'no ledger token: set AOFORGE_LEDGER_TOKEN or run `aoforge-ledger login`';
    const fake = newFake({ list: [failure(notSignedIn), failure('repo not found')] });
    const opts = { env: fake.env(), home: fake.home, flags: { sessionId: A5 } };

    const r = client.run('list', ['--mine'], opts);
    assert.equal(r.code, 1);
    assert.equal(client.isSignInError(r), true);
    assert.equal(r.signin, true);
    assert.equal(r.message, notSignedIn, 'the result keeps core\'s message');

    const other = client.run('list', ['--mine'], opts);
    assert.equal(client.isSignInError(other), false);
    assert.equal(other.signin, false);
    assert.equal(client.isSignInError({ code: 1, stderr: 'aoforge-ledger: sign-in expired: run `aoforge-ledger login`\n' }), true);
    assert.equal(client.isSignInError({ code: 3, json: { error: 'no ledger token' } }), false, 'exit 1 only');
    assert.equal(client.isSignInError(null), false);

    assert.equal(client.signInHint('/x/bin/aoforge-ledger'),
      'not signed in to the work ledger: run `/x/bin/aoforge-ledger setup` in your own terminal (GitHub sign-in in the ' +
      'browser; AOForge never handles the token).');
    assert.match(client.signInHint('/usr/local/bin/aoforge-ledger', 'path'), /run `aoforge-ledger setup` in your own terminal/);
    assert.match(client.signInHint(null), /run `aoforge-ledger setup`/);
  });

  it('15. isConfigured: off switch, nothing found, a state dir, AOFORGE_LEDGER_BIN set; run honors the off switch', () => {
    const fake = newFake();
    const home = fake.home;
    const nothing = fake.envWithoutBinary();
    assert.equal(client.isConfigured({ env: { ...fake.env(), AOFORGE_WORK_LEDGER: 'off' }, home }), false, 'off beats a found binary');
    assert.equal(client.isConfigured({ env: nothing, home }), false, 'nothing found, no state dir');
    assert.equal(client.isConfigured({ env: fake.env(), home }), true, 'the binary is found');
    assert.equal(client.isConfigured({ env: { ...nothing, AOFORGE_LEDGER_BIN: '/nonexistent/aoforge-ledger' }, home }), true,
      'a set AOFORGE_LEDGER_BIN is a configuration, even a wrong one: the views say why it is unavailable');
    fs.mkdirSync(client.stateDir({ env: nothing, home }), { recursive: true });
    assert.equal(client.isConfigured({ env: nothing, home }), true, 'the state dir exists');

    const cap = captureRunner({ list: okList() });
    client._setRunner(cap.runner);
    const off = client.run('list', ['--mine'], { env: { ...fake.env(), AOFORGE_WORK_LEDGER: 'off' }, home, flags: { sessionId: A5 } });
    assert.equal(off.code, 1);
    assert.equal(off.message, 'work ledger disabled (AOFORGE_WORK_LEDGER=off)');
    assert.deepEqual(cap.calls, []);
    assert.deepEqual(client.readSnapshot({ env: { ...fake.env(), AOFORGE_WORK_LEDGER: 'off' }, home }), { configured: false });
  });

  it('16. readSnapshot: one list --mine call; items and claims, or the reason the ledger is unavailable', () => {
    const fake = newFake();
    const home = fake.home;
    const env = bareEnv(fake, { CLAUDE_CODE_SESSION_ID: A5 });
    const snapshotWith = (answer, e = env) => {
      client._resetClient();
      const cap = captureRunner({ list: answer });
      client._setRunner(cap.runner);
      return { snap: client.readSnapshot({ env: e, home }), cap };
    };

    const { snap, cap } = snapshotWith(okList(
      [item(), item({ id: 'LG-198', stale: true })],
      { resource_claims: [claimView({ key: 'eden-biz:migration:0412' })] },
    ));
    assert.equal(snap.configured, true);
    assert.equal(snap.available, true);
    assert.equal(snap.session, 'a5');
    assert.deepEqual(snap.items.map((i) => i.id), ['LG-212', 'LG-198']);
    assert.equal(snap.items[1].stale, true, 'stale comes from core, never computed here');
    assert.deepEqual(snap.claims.map((c) => c.key), ['eden-biz:migration:0412']);
    const lists = cap.calls.filter((c) => c.argv[0] === 'list');
    assert.equal(lists.length, 1);
    assert.deepEqual(lists[0].argv, ['list', '--mine', '--json']);
    assert.equal(lists[0].options.timeout, 8000, 'views use 8 s unless told otherwise');

    assert.deepEqual(pickSnap(snapshotWith(offline()).snap), { configured: true, available: false, reason: 'offline' });
    assert.deepEqual(pickSnap(snapshotWith(() => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } })).snap),
      { configured: true, available: false, reason: 'timed out after 8 s' });
    assert.deepEqual(pickSnap(snapshotWith(failure('no ledger token: set AOFORGE_LEDGER_TOKEN or run `aoforge-ledger login`')).snap),
      { configured: true, available: false, reason: 'not signed in' });
    assert.deepEqual(pickSnap(snapshotWith(failure('repo not found')).snap),
      { configured: true, available: false, reason: 'repo not found' });

    const noId = snapshotWith(okList(), bareEnv(fake));
    assert.deepEqual(pickSnap(noId.snap), { configured: true, available: false, reason: 'no session identity' });
    assert.deepEqual(noId.cap.calls, [], 'no identity: nothing spawned');

    const missing = snapshotWith(okList(), { ...fake.envWithoutBinary(), CLAUDE_CODE_SESSION_ID: A5, AOFORGE_LEDGER_BIN: path.join(fake.root, 'gone') });
    assert.equal(missing.snap.available, false);
    assert.match(missing.snap.reason, /^AOFORGE_LEDGER_BIN=.* is not an executable file/);

    const fresh = installFakeLedger();
    fakes.push(fresh);
    assert.deepEqual(client.readSnapshot({ env: fresh.envWithoutBinary({ CLAUDE_CODE_SESSION_ID: A5 }), home: fresh.home }),
      { configured: false });
  });

  it('16b. readSnapshot leaves out the waits that ended; open waits and every other item stay (#201)', () => {
    const fake = newFake();
    client._setRunner(captureRunner({
      list: okList([
        waitView({ id: 'LG-281', state: 'resolved' }),
        waitView({ id: 'LG-31' }),
        waitView({ id: 'LG-33', state: 'withdrawn' }),
        waitView({ id: 'LG-34', state: 'Expired' }),
        waitView({ id: 'LG-35', state: 'abandoned' }),
        waitView({ id: 'LG-36', state: 'done' }),
        item({ id: 'LG-212' }),
        item({ id: 'LG-213', state: 'done' }),
      ]),
    }).runner);
    const snap = client.readSnapshot({ env: bareEnv(fake, { CLAUDE_CODE_SESSION_ID: A5 }), home: fake.home });
    assert.deepEqual(snap.items.map((i) => i.id), ['LG-31', 'LG-212', 'LG-213'], 'a task\'s state is not a wait\'s');

    assert.deepEqual([...client.CLOSED_WAIT_STATES].sort(), ['abandoned', 'done', 'expired', 'resolved', 'withdrawn']);
    for (const bad of [null, undefined, 'x', {}, { type: 'wait' }, { type: 'wait', state: 'open' }, { type: 'task', state: 'resolved' }]) {
      assert.equal(client.isClosedWait(bad), false, JSON.stringify(bad));
    }
  });

  it('17. _setRunner(fn) is the seam run uses; _setRunner(null) restores the default; _resetClient() clears runner and memo', () => {
    const fake = newFake({ list: okList() });
    const env = fake.env();
    const opts = { env, home: fake.home, flags: { sessionId: A5 } };
    const cacheFile = path.join(client.stateDir({ env, home: fake.home }), 'version.json');
    const versions = (calls) => calls.filter((c) => c.argv[0] === 'version').length;

    const cap = captureRunner({ list: okList() });
    client._setRunner(cap.runner);
    assert.equal(client.run('list', [], opts).code, 0);
    assert.deepEqual(cap.calls.map((c) => c.argv[0]), ['version', 'list']);
    assert.equal(fake.readCalls().length, 0, 'the injected runner replaced the spawn');

    client._setRunner(null);
    assert.equal(client.run('list', [], opts).code, 0);
    assert.deepEqual(fake.readCalls().map((c) => c.argv[0]), ['list'], 'the default runner spawns the binary again');

    // In one process a checked binary is not checked again, even with the cache file gone.
    fs.rmSync(cacheFile);
    const cap2 = captureRunner({ list: okList() });
    client._setRunner(cap2.runner);
    assert.equal(client.run('list', [], opts).code, 0);
    assert.equal(versions(cap2.calls), 0, 'the in-process memo spared the handshake');

    client._resetClient();
    assert.equal(client.run('list', [], opts).code, 0);
    assert.equal(cap2.calls.length, 1, '_resetClient restored the default runner');
    assert.equal(versions(fake.readCalls()), 1, '_resetClient cleared the memo: the handshake ran again');

    // run, handshake and readSnapshot never throw: hooks rely on it.
    client._setRunner(() => { throw new Error('runner exploded'); });
    const exploded = client.run('list', [], opts);
    assert.equal(exploded.code, 1);
    assert.match(exploded.message, /aoforge-ledger list could not run: runner exploded/);
    const nonsense = { env: { AOFORGE_LEDGER_BIN: fake.binPath, PATH: '/usr/bin' }, home: 42 };
    assert.equal(client.run('list', [], nonsense).code, 1);
    assert.equal(client.handshake({ bin: fake.binPath, ...nonsense }).ok, false);
    assert.equal(client.readSnapshot({ ...nonsense, flags: { sessionId: A5 } }).available, false);
    // Null args and flags are tolerated (the throwing runner is still installed: nothing can spawn).
    const nulls = client.run('list', null, { env: { AOFORGE_LEDGER_BIN: fake.binPath }, home: fake.home, flags: null });
    assert.equal(nulls.code, 1);
    assert.match(nulls.message, /could not run: runner exploded/);
  });
});

/** The fields every degraded snapshot shares. */
function pickSnap(s) {
  return { configured: s.configured, available: s.available, reason: s.reason };
}
