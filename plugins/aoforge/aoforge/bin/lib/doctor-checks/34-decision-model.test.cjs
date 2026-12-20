'use strict';

// Tests for doctor check 34-decision-model (quick 49 TRD 49-12, reworked by quick 50 TRD 50-04).
//
// no_llm_test_data: every project, config and machine shape is a literal built by hand. Projects and homes live under
// the OS temp dir. The machine facts come from the readiness fixture builders (measured shapes), injected through
// runWith's `collect` or, for the cheap-mode proof, through a fake host and a fake request given to the real collectFacts.
// Nothing here reaches the real machine: no exec, no request, no real ~/.claude. A run through the real doctor loader
// relies on the test-context guard (probes_disabled) and a spy on child_process proves it.

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const check = require('./34-decision-model.cjs');
const doctor = require('../doctor.cjs');
const store = require('../decision-store.cjs');
const fx = require('../__fixtures__/decision-fixtures.cjs');
const rfx = require('../__fixtures__/decision-readiness-fixtures.cjs');

const NOW = new Date('2026-12-19T12:00:00.000Z');
const MIN = 60 * 1000;
const BASE = 'http://127.0.0.1:11434';
const GIB = rfx.GIB;
const SETUP = 'aof-tools decision setup';
const HINT = 'aof-tools decision setup shows the full report';
const OFF = 'decision model off (decision.enabled false)';

const made = [];
after(() => fx.cleanup(...made));

function world({ decision, config } = {}) {
  const { root } = fx.makeProject({ decision, config });
  const home = fx.makeHome();
  made.push(root, home);
  return { root, home, stateDir: fx.stateDirIn(home) };
}

function ctxFor(w, env = {}) {
  return doctor.buildContext({ projectRoot: w.root, userHome: w.home, env, now: NOW, pluginVersion: '0.0.0-test' });
}

function putHealth(w, status, { agoMs = 3 * MIN, model = 'clef', baseUrl = BASE, error = null } = {}) {
  const ok = store.writeHealth(w.stateDir, {
    status,
    base_url: baseUrl,
    model,
    checked_at: new Date(NOW.getTime() - agoMs).toISOString(),
    ms: 12,
    error,
  });
  assert.equal(ok, true, 'the fixture health record must land');
}

/** A `collect` that records what it was asked and answers with a copy of `facts`. */
function stub(facts) {
  const calls = [];
  const collect = (opts, deps) => {
    calls.push({ opts, deps });
    return JSON.parse(JSON.stringify(facts));
  };
  collect.calls = calls;
  return collect;
}

function onWorld(decision) {
  return world({ decision: fx.enabledDecision(decision) });
}

const ready = () => rfx.shapes['mac-apple-silicon-ready']();

/** The base Mac host, with the models dir of the world's fake HOME present (the check passes ctx.userHome as home). */
function macHostFor(w) {
  const modelsDir = path.join(w.home, '.ollama', 'models');
  const spec = rfx.macHostSpec();
  spec.exists.push(modelsDir);
  spec.statfs[modelsDir] = { bavail: 100000000, bsize: 4096 };
  return rfx.fakeHost(spec);
}

/** Run the check with decision on and `facts` as the collected machine. */
function runOn(facts, { env, decision } = {}) {
  const w = onWorld(decision);
  const collect = stub(facts);
  const result = check.runWith(ctxFor(w, env), { collect });
  return { w, collect, result };
}

describe('check 34 decision-model: decision off, skipped and config errors', () => {
  test('1. a project without config is ok and the finding names off', () => {
    const w = world({ config: null });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off \(decision\.enabled false\)/);
    assert.equal(r.fixable, false);
    assert.equal(r.fix_command, undefined);
  });

  test('1. (loader, no injection) the test-context guard makes the off finding say readiness was not checked', () => {
    const w = world({ config: null });
    const r = check.run(ctxFor(w));
    assert.equal(r.finding, `${OFF}; readiness not checked (host probes disabled under node --test)`);
  });

  test('1b. decision.enabled false in the config is ok and off', () => {
    const w = world({ decision: { enabled: false } });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off/);
  });

  test('1b. decision off with cheap Mac facts is ok, names the verdict as not fully checked, and has no fix_command', () => {
    const w = world({ decision: { enabled: false } });
    const collect = stub(rfx.cheapFacts(ready()));
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, `${OFF}; this machine: ready, not fully checked; decision is off`);
    assert.equal(r.fixable, false);
    assert.equal(r.fix_command, undefined);
    assert.equal(collect.calls.length, 1);
    assert.equal(collect.calls[0].opts.cheap, true, 'decision off collects cheap facts only');
  });

  test('1b. decision off with a machine that is not ready stays ok, adds the first reason, and has no fix_command', () => {
    const w = world({ decision: { enabled: false } });
    const collect = stub(rfx.cheapFacts(rfx.shapes['mac-intel-insufficient']()));
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'ok', 'a feature the user has not turned on never degrades doctor');
    assert.match(r.finding, new RegExp(`^${OFF.replace(/[().]/g, '\\$&')}; this machine: insufficient, not fully checked; decision is off: This Mac has an Intel processor`));
    assert.equal(r.fix_command, undefined);
    assert.equal(r.details.verdict, 'insufficient');
  });

  test('1b. decision off with facts whose probes were disabled says readiness was not checked, and stays ok', () => {
    const w = world({ decision: { enabled: false } });
    const collect = stub(rfx.facts({ probes_disabled: 'host probes disabled under node --test' }));
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, `${OFF}; readiness not checked (host probes disabled under node --test)`);
  });

  test('1b. decision off and the collector throws is still ok and says readiness was not checked', () => {
    const w = world({ decision: { enabled: false } });
    const collect = () => {
      throw new Error('boom\nsecond line');
    };
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, `${OFF}; readiness not checked (boom)`);
    assert.equal(r.fix_command, undefined);
  });

  test('1c. AOFORGE_SKIP_DECISION=1 with decision enabled is ok and names the variable', () => {
    const w = onWorld();
    const r = check.run(ctxFor(w, { AOFORGE_SKIP_DECISION: '1' }));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off \(AOFORGE_SKIP_DECISION=1\)/);
  });

  test('1d. a null project root is off, not a crash', () => {
    const w = world({ config: null });
    const ctx = ctxFor(w);
    ctx.projectRoot = null;
    const r = check.run(ctx);
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off/);
  });

  test('1e. decision off through the real collectFacts with a fake host and a fake request: zero exec, zero HTTP', () => {
    const w = world({ decision: { enabled: false } });
    const host = macHostFor(w);
    const http = rfx.fakeHttp(rfx.macRoutes());
    const deps = { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request };
    const r = check.runWith(ctxFor(w), { deps });
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, `${OFF}; this machine: ready, not fully checked; decision is off`);
    assert.equal(host.calls.exec.length, 0, 'cheap mode runs no command');
    assert.equal(http.calls.length, 0, 'cheap mode makes no request');
    assert.ok(host.calls.which.length > 0, 'cheap mode still looks for the installed tools');
    const used = new Set(host.calls.fs.map((c) => c.fn));
    assert.ok(used.has('statfsSync'), 'the disk is measured');
    for (const fn of used) assert.ok(['existsSync', 'accessSync', 'realpathSync', 'statfsSync'].includes(fn), `unexpected fs call ${fn}`);
  });

  test('5. a refused baseUrl is a warn that lists the error', () => {
    const w = world({ decision: fx.enabledDecision({ baseUrl: 'http://example.com:11434' }) });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /decision\.baseUrl/);
    assert.equal(r.details.errors.length, 1);
    assert.match(r.details.errors[0], /decision\.baseUrl/);
    assert.equal(r.fixable, false);
  });

  test('5b. a config error is listed even while decision is off', () => {
    const w = world({ decision: { enabled: false, timeoutMs: 3 } });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /decision\.timeoutMs/);
  });

  test('5c. an unreadable config.json is a warn that lists the error', () => {
    const w = world({ config: '{"decision": ' });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /config\.json/);
  });

  test('9. AOFORGE_SKIP_DECISION=1 collects nothing, with decision on or off', () => {
    for (const decision of [fx.enabledDecision(), { enabled: false }]) {
      const w = world({ decision });
      const collect = stub(ready());
      const r = check.runWith(ctxFor(w, { AOFORGE_SKIP_DECISION: '1' }), { collect });
      assert.equal(r.severity, 'ok');
      assert.match(r.finding, /AOFORGE_SKIP_DECISION=1/);
      assert.equal(collect.calls.length, 0, 'the skip variable means no probe at all');
      assert.equal(r.fix_command, undefined);
    }
  });

  test('9. a config error (a refused baseUrl) collects nothing', () => {
    const w = world({ decision: fx.enabledDecision({ baseUrl: 'http://example.com:11434' }) });
    const collect = stub(ready());
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'warn');
    assert.equal(r.fix_command, 'aof-tools decision status');
    assert.equal(collect.calls.length, 0, 'a refused baseUrl is never probed');
  });

  test('7b. while decision is off every effective mode is off', () => {
    const w = world({ decision: { enabled: false } });
    const r = check.run(ctxFor(w));
    assert.ok(Object.values(r.details.modes).every((m) => m === 'off'));
  });
});

describe('check 34 decision-model: decision on, the readiness verdict', () => {
  test('2. ready: ok, naming the model, the address and the server version', () => {
    const { result: r } = runOn(ready());
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, 'clef ready at 127.0.0.1:11434 (Ollama 0.40.24)');
    assert.equal(r.fixable, false);
    assert.equal(r.fix_command, undefined);
    assert.equal(r.details.verdict, 'ready');
    assert.deepEqual(r.details.reasons, []);
    assert.deepEqual(r.details.advice, []);
    assert.equal(r.details.alternative, null);
  });

  test('2b. ready on a server whose version is unknown still reads as ready', () => {
    const { result: r } = runOn(rfx.facts({ server: { version: null } }));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /^clef ready at 127\.0\.0\.1:11434 \(Ollama version unknown\)/);
  });

  test('3. ready with advice (client/server version mismatch) is ok, counts the advice and keeps its command', () => {
    const { result: r } = runOn(rfx.shapes['version-mismatch']());
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, 'clef ready at 127.0.0.1:11434 (Ollama 0.40.21); 1 advice');
    assert.equal(r.details.advice.length, 1);
    assert.equal(r.details.advice[0].code, 'version-mismatch');
    assert.equal(r.details.advice[0].command, 'brew services restart ollama');
    assert.match(r.details.advice[0].text, /0\.40\.24/);
    assert.equal(r.fix_command, undefined, 'advice is not an install: no fix_command');
  });

  test('4. ollama down is installable: a warn naming the server-down reason, with decision setup as the next step', () => {
    const { result: r } = runOn(rfx.shapes['ollama-down']());
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /^clef is not ready: No Ollama server answers at http:\/\/127\.0\.0\.1:11434/);
    assert.equal(r.fix_command, SETUP);
    assert.equal(r.fixable, false);
    assert.equal(r.details.verdict, 'installable');
    assert.ok(r.details.reasons.some((x) => x.code === 'server-down' && x.blocking === false));
  });

  test('4b. several reasons are joined with semicolons, each without its closing full stop', () => {
    const { result: r } = runOn(rfx.facts({ server: { version: '0.34.0' }, systemone: { supported: false, via: 'endpoint' }, model: rfx.MODEL_ABSENT }));
    assert.equal(r.severity, 'warn');
    assert.equal(r.fix_command, SETUP);
    assert.equal(
      r.finding,
      'clef is not ready: The Ollama server (version 0.34.0) has no System One endpoint; clef needs Ollama 0.40.0 or later; clef is not pulled on the Ollama server at http://127.0.0.1:11434',
    );
    assert.equal(r.details.reasons.length, 2);
  });

  test('4c. Ollama not installed is installable and names the missing install', () => {
    const { result: r } = runOn(rfx.shapes['no-brew-direct-download']());
    assert.equal(r.severity, 'warn');
    assert.equal(r.fix_command, SETUP);
    assert.equal(r.finding, 'clef is not ready: Ollama is not installed on this machine');
  });

  test('5. insufficient (15 GB free, clef not pulled): a warn with the reasons, the hint, and no fix_command', () => {
    const { result: r } = runOn(rfx.shapes['clef-missing-low-disk']());
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /^this machine cannot run clef: Pulling clef needs 22\.3 GB free/);
    assert.ok(r.finding.endsWith(`; ${HINT}`), r.finding);
    assert.equal(r.fix_command, undefined, 'setup cannot fix the hardware, so the doctor skill must not list it as a fix');
    assert.equal(r.fixable, false);
    assert.equal(r.details.verdict, 'insufficient');
  });

  test('5. insufficient lists only the blocking reasons in the finding, and all of them in details', () => {
    const { result: r } = runOn(rfx.shapes['clef-missing-low-disk']());
    assert.ok(!/is not pulled/.test(r.finding), 'model-missing is not blocking, so it stays out of the finding');
    assert.ok(r.details.reasons.some((x) => x.code === 'model-missing'));
    assert.ok(r.details.reasons.some((x) => x.code === 'disk-low' && x.blocking === true));
  });

  test('5b. clef missing with 40 GB free is installable: a warn with decision setup as the next step', () => {
    const { result: r } = runOn(rfx.facts({ model: rfx.MODEL_ABSENT, disk: { freeBytes: 40000000000 } }));
    assert.equal(r.severity, 'warn');
    assert.equal(r.fix_command, SETUP);
    assert.match(r.finding, /^clef is not ready: clef is not pulled on the Ollama server/);
    assert.equal(r.details.verdict, 'installable');
  });

  test('6. a 24 GiB Apple Silicon Mac: the clef-flash alternative is in the finding and details, and there is no fix_command', () => {
    const { result: r } = runOn(rfx.facts({ os: { totalMemBytes: 24 * GIB } }));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /^this machine cannot run clef: clef needs at least 32 GiB of unified memory; this Mac has 24 GiB/);
    assert.match(r.finding, /\(clef-flash \(9\.5B, a smaller model that answers more roughly\) needs 24 GiB of unified memory/);
    assert.ok(r.finding.endsWith(`); ${HINT}`), r.finding);
    assert.equal(r.fix_command, undefined);
    assert.equal(r.details.alternative.model, 'clef-flash');
    assert.equal(r.details.alternative.command, 'aof-tools config-set decision.model clef-flash');
  });

  test('7. facts whose probes were disabled are insufficient and name the disabled probes', () => {
    const { result: r } = runOn(rfx.facts({ probes_disabled: 'host probes disabled under node --test' }));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /^this machine cannot run clef: Host checks did not run \(host probes disabled under node --test\)/);
    assert.ok(r.finding.endsWith(`; ${HINT}`), r.finding);
    assert.equal(r.fix_command, undefined);
  });

  test('7. through the real loader under node --test, with no injection, the same: and no child process starts', () => {
    const names = ['spawnSync', 'spawn', 'execFileSync', 'execSync', 'execFile', 'exec', 'fork'];
    const originals = {};
    let spawned = 0;
    for (const name of names) {
      originals[name] = childProcess[name];
      childProcess[name] = () => {
        spawned += 1;
        throw new Error(`child_process.${name} must not run under node --test`);
      };
    }
    let r;
    try {
      const entry = doctor.loadChecks().find((c) => c.file === '34-decision-model.cjs');
      assert.ok(entry && entry.invalid === undefined);
      r = entry.mod.run(ctxFor(onWorld()));
    } finally {
      for (const name of names) childProcess[name] = originals[name];
    }
    assert.equal(spawned, 0, 'the guard disables every host probe, so nothing is spawned');
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /^this machine cannot run clef: Host checks did not run \(host probes disabled under node --test\)/);
    assert.equal(r.fix_command, undefined);
    assert.equal(r.fixable, false);
  });

  test('7c. an insufficient verdict through runDoctor stays unfixable and carries no fix_command', () => {
    const w = onWorld();
    const entry = { file: '34-decision-model.cjs', id: check.id, mod: { ...check, run: (ctx) => check.runWith(ctx, { collect: stub(rfx.shapes['mac-intel-insufficient']()) }) } };
    const out = doctor.runDoctor({ projectRoot: w.root, userHome: w.home, env: {}, now: NOW, pluginVersion: '0.0.0-test', checks: [entry] });
    const mine = out.checks.find((c) => c.id === 'decision-model');
    assert.equal(mine.severity, 'warn');
    assert.equal(mine.fixable, false);
    assert.equal(mine.fix_command, undefined);
  });

  test('7d. an installable verdict through runDoctor names decision setup but is never reported fixable', () => {
    const w = onWorld();
    const entry = { file: '34-decision-model.cjs', id: check.id, mod: { ...check, run: (ctx) => check.runWith(ctx, { collect: stub(rfx.shapes['ollama-down']()) }) } };
    const out = doctor.runDoctor({ projectRoot: w.root, userHome: w.home, env: {}, now: NOW, pluginVersion: '0.0.0-test', checks: [entry] });
    const mine = out.checks.find((c) => c.id === 'decision-model');
    assert.equal(mine.severity, 'warn');
    assert.equal(mine.fixable, false, 'doctor --fix never installs, starts or pulls');
    assert.equal(mine.fix_command, SETUP);
  });

  test('8. the collector receives the doctor timeouts, stopWhenDown, the model, the address and the env', () => {
    const cases = [[5000, 1500], [200, 100], [2000, 1000], [30000, 1500]];
    for (const [timeoutMs, httpMs] of cases) {
      const w = onWorld({ timeoutMs });
      const ctx = ctxFor(w);
      const collect = stub(ready());
      check.runWith(ctx, { collect });
      assert.equal(collect.calls.length, 1, `timeoutMs ${timeoutMs}`);
      const { opts } = collect.calls[0];
      assert.deepEqual(opts.timeouts, { httpMs, execMs: 2000, nvidiaMs: 3000 }, `timeoutMs ${timeoutMs}`);
      assert.equal(opts.stopWhenDown, true);
      assert.equal(opts.cheap, false);
      assert.equal(opts.model, 'clef');
      assert.equal(opts.baseUrl, BASE);
      assert.equal(opts.env, ctx.env);
      assert.equal(opts.home, w.home);
    }
  });

  test('8. AOFORGE_DECISION_MODEL in ctx.env is the model that is checked, and is named in the finding', () => {
    const { collect, result: r } = runOn(rfx.facts({ modelName: 'clef-flash' }), { env: { AOFORGE_DECISION_MODEL: 'clef-flash' } });
    assert.equal(collect.calls[0].opts.model, 'clef-flash');
    assert.match(r.finding, /^clef-flash ready at /);
  });

  test('8. through the real collectFacts the doctor timeouts reach exec and HTTP, and it stops after a failed /api/version', () => {
    const w = onWorld();
    const host = macHostFor(w);
    const http = rfx.fakeHttp(rfx.macRoutes({ 'GET /api/version': { error: 'connect ECONNREFUSED 127.0.0.1:11434' } }));
    const deps = { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request };
    const r = check.runWith(ctxFor(w), { deps });
    assert.equal(r.severity, 'warn');
    assert.equal(r.fix_command, SETUP);
    assert.match(r.finding, /^clef is not ready: No Ollama server answers at http:\/\/127\.0\.0\.1:11434/);
    assert.equal(http.calls.length, 1, 'one failed /api/version and no further request');
    assert.equal(http.calls[0].timeoutMs, 1500);
    const version = host.calls.exec.find((c) => c.key === '/opt/homebrew/bin/ollama --version');
    assert.ok(version, 'ollama --version ran');
    assert.equal(version.timeoutMs, 2000);
  });

  test('8. through the real collectFacts a healthy Mac is ready', () => {
    const w = onWorld();
    const host = macHostFor(w);
    const http = rfx.fakeHttp(rfx.macRoutes());
    const deps = { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request };
    const r = check.runWith(ctxFor(w), { deps });
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, 'clef ready at 127.0.0.1:11434 (Ollama 0.40.24)');
  });

  test('10. nothing is written: no state dir, no health file, nothing in the project or the home', () => {
    const w = onWorld();
    const projectBefore = fs.readdirSync(path.join(w.root, '.aoforge')).sort();
    const configBefore = fs.readFileSync(path.join(w.root, '.aoforge', 'config.json'), 'utf8');
    check.runWith(ctxFor(w), { collect: stub(ready()) });
    check.runWith(ctxFor(w), { collect: stub(rfx.shapes['ollama-down']()) });
    assert.equal(fs.existsSync(w.stateDir), false, 'a run must not create the state dir');
    assert.deepEqual(fs.readdirSync(w.home), [], 'the fake home stays empty');
    assert.deepEqual(fs.readdirSync(path.join(w.root, '.aoforge')).sort(), projectBefore);
    assert.equal(fs.readFileSync(path.join(w.root, '.aoforge', 'config.json'), 'utf8'), configBefore);
  });

  test('10. an existing health.json is read for details and left alone', () => {
    const w = onWorld();
    putHealth(w, 'down');
    const before = fs.readFileSync(path.join(w.stateDir, 'health.json'), 'utf8');
    check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(fs.readFileSync(path.join(w.stateDir, 'health.json'), 'utf8'), before, 'health.json is left alone');
  });

  test('11. a collector that throws is a warn with the failure and the hint, no crash, no fix_command', () => {
    const w = onWorld();
    const collect = () => {
      throw new Error('kaboom\nmore detail');
    };
    const r = check.runWith(ctxFor(w), { collect });
    assert.equal(r.severity, 'warn');
    assert.equal(r.finding, `readiness check failed: kaboom; ${HINT}`);
    assert.equal(r.fixable, false);
    assert.equal(r.fix_command, undefined);
  });

  test('11. a collector that returns nothing, or reports an unexpected error, is the same warn', () => {
    const w = onWorld();
    const none = check.runWith(ctxFor(w), { collect: () => null });
    assert.equal(none.severity, 'warn');
    assert.match(none.finding, /^readiness check failed: .+; aof-tools decision setup shows the full report$/);
    const errored = check.runWith(ctxFor(w), { collect: () => ({ ...ready(), error: 'unexpected exception' }) });
    assert.equal(errored.severity, 'warn');
    assert.equal(errored.finding, `readiness check failed: unexpected exception; ${HINT}`);
    assert.equal(errored.fix_command, undefined);
  });
});

describe('check 34 decision-model: details', () => {
  test('7. details carry the effective modes, the cached health, the errors, the verdict and a small facts summary', () => {
    const w = onWorld({ useCases: { routing: 'on', 'todo-dedupe': 'off' } });
    putHealth(w, 'up');
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.deepEqual(
      Object.keys(r.details).sort(),
      ['advice', 'alternative', 'errors', 'facts_summary', 'health', 'modes', 'ms', 'reasons', 'verdict'],
    );
    assert.equal(r.details.modes.routing, 'on');
    assert.equal(r.details.modes['todo-dedupe'], 'off');
    assert.equal(r.details.modes['model-tier'], 'shadow');
    assert.equal(Object.keys(r.details.modes).length, 10);
    assert.deepEqual(r.details.errors, []);
    assert.equal(r.details.verdict, 'ready');
    assert.equal(typeof r.details.ms, 'number');
    assert.ok(r.details.ms >= 0);
  });

  test('7. facts_summary is small and holds os, Apple Silicon, memory, gpu, ollama, server and model', () => {
    const { result: r } = runOn(ready());
    assert.deepEqual(r.details.facts_summary, {
      os: 'darwin/arm64',
      appleSilicon: true,
      memGiB: 128,
      gpu: { smi: 'absent', devices: [] },
      ollama: { client: '0.40.24', channel: 'brew-formula' },
      server: { reachable: true, version: '0.40.24' },
      model: { present: true, quantization: 'nvfp4', runner: 'mlx' },
    });
    assert.ok(JSON.stringify(r.details.facts_summary).length < 400, 'the summary is not the whole facts');
  });

  test('7. facts_summary names the NVIDIA devices of a Linux box', () => {
    const { result: r } = runOn(rfx.linuxFacts());
    assert.deepEqual(r.details.facts_summary.gpu, { smi: 'ok', devices: ['NVIDIA GeForce RTX 4090'] });
    assert.equal(r.details.facts_summary.os, 'linux/x64');
    assert.equal(r.details.facts_summary.memGiB, 64);
  });

  test('7. a decision-off run carries the verdict and the summary too, and no cached health', () => {
    const w = world({ decision: { enabled: false } });
    const r = check.runWith(ctxFor(w), { collect: stub(rfx.cheapFacts(ready())) });
    assert.equal(r.details.verdict, 'ready');
    assert.equal(r.details.health, null);
    assert.equal(r.details.facts_summary.os, 'darwin/arm64');
    assert.ok(r.details.advice.some((a) => a.code === 'not-fully-checked'));
  });

  test('7. a failed run carries the failure and no verdict', () => {
    const w = onWorld();
    const r = check.runWith(ctxFor(w), { collect: () => { throw new Error('nope'); } });
    assert.equal(r.details.verdict, null);
    assert.equal(r.details.error, 'nope');
    assert.deepEqual(Object.keys(r.details.modes).length, 10);
  });

  test('2. the cached health record is still read, read-only, into details.health with its age and freshness', () => {
    const w = onWorld();
    putHealth(w, 'up', { agoMs: 3 * MIN });
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.details.health.status, 'up');
    assert.equal(r.details.health.age_ms, 3 * MIN);
    assert.equal(r.details.health.fresh, true);
    assert.equal(r.details.health.age, '3 min');
  });

  test('2b. a cached record past its TTL reads as not fresh and does not change the verdict', () => {
    const w = onWorld();
    putHealth(w, 'up', { agoMs: 2 * 24 * 60 * MIN });
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.severity, 'ok');
    assert.equal(r.details.health.fresh, false);
    assert.equal(r.details.health.age, '2 days');
  });

  test('2c. the age reads in seconds, minutes, hours and days, and a clock set back reads as 0 s', () => {
    assert.equal(check.ago(20 * 1000), '20 s');
    assert.equal(check.ago(90 * MIN), '1 h');
    assert.equal(check.ago(3 * MIN), '3 min');
    assert.equal(check.ago(2 * 24 * 60 * MIN), '2 days');
    assert.equal(check.ago(-5000), '0 s');
  });

  test('3. enabled with no health file is no longer "never probed": the verdict decides, and health is null', () => {
    const w = onWorld();
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.severity, 'ok');
    assert.doesNotMatch(r.finding, /never probed/);
    assert.equal(r.details.health, null);
    assert.equal(r.fix_command, undefined);
  });

  test('3b. a health record for another model or address does not count', () => {
    const w = onWorld();
    putHealth(w, 'up', { model: 'other' });
    putHealth(w, 'up', { baseUrl: 'http://127.0.0.1:11435' });
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.details.health, null);
  });

  test('3c. a malformed health.json reads as no record', () => {
    const w = onWorld();
    fs.mkdirSync(w.stateDir, { recursive: true });
    fs.writeFileSync(path.join(w.stateDir, 'health.json'), '{"schema": 1, "entries": {"http://127.');
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.severity, 'ok');
    assert.equal(r.details.health, null);
  });

  test('4. a cached down record does not decide: the machine verdict does', () => {
    const w = onWorld();
    putHealth(w, 'down', { error: 'ECONNREFUSED' });
    const r = check.runWith(ctxFor(w), { collect: stub(ready()) });
    assert.equal(r.severity, 'ok');
    assert.equal(r.details.health.status, 'down');
  });

  test('8b. AOFORGE_DECISION_STATE_DIR in ctx.env moves the state dir the cached health is read from', () => {
    const w = onWorld();
    const other = path.join(w.home, 'elsewhere');
    store.writeHealth(other, { status: 'up', base_url: BASE, model: 'clef', checked_at: new Date(NOW.getTime() - MIN).toISOString(), ms: 9, error: null });
    const r = check.runWith(ctxFor(w, { AOFORGE_DECISION_STATE_DIR: other }), { collect: stub(ready()) });
    assert.equal(r.severity, 'ok');
    assert.equal(r.details.health.status, 'up');
    assert.equal(r.details.health.age_ms, MIN);
  });
});

describe('check 34 decision-model: module contract', () => {
  test('12. the check loads through the doctor loader without a contract violation, and has no fix', () => {
    const entry = doctor.loadChecks().find((c) => c.file === '34-decision-model.cjs');
    assert.ok(entry, '34-decision-model.cjs must be picked up by the loader');
    assert.equal(entry.invalid, undefined, String(entry.invalid));
    assert.equal(entry.mod.id, 'decision-model');
    assert.equal(entry.mod.scope, 'project');
    assert.equal(typeof entry.mod.title, 'string');
    assert.equal(entry.mod.fix, undefined);
    assert.equal(typeof entry.mod.runWith, 'function');
  });

  test('12. runDoctor reports it for a project, never as fixable, and not under --global', () => {
    const w = world({ decision: { enabled: false } });
    const checks = doctor.loadChecks().filter((c) => c.file === '34-decision-model.cjs');
    assert.equal(checks.length, 1);
    const base = { userHome: w.home, env: {}, now: NOW, pluginVersion: '0.0.0-test', checks };
    const project = doctor.runDoctor({ ...base, projectRoot: w.root });
    const mine = project.checks.find((c) => c.id === 'decision-model');
    assert.ok(mine, 'the project report lists decision-model');
    assert.equal(mine.severity, 'ok');
    assert.equal(mine.fixable, false);
    const global = doctor.runDoctor({ ...base, projectRoot: w.root, scope: 'global' });
    assert.ok(!global.checks.some((c) => c.id === 'decision-model'), 'a project check never runs under --global');
    const noProject = doctor.runDoctor({ ...base, projectRoot: null });
    assert.ok(!noProject.checks.some((c) => c.id === 'decision-model'), 'no project, no project check');
  });

  test('12. run is runWith with nothing injected', () => {
    const w = world({ decision: { enabled: false } });
    const a = check.run(ctxFor(w));
    const b = check.runWith(ctxFor(w), {});
    assert.equal(a.severity, b.severity);
    assert.equal(a.finding, b.finding);
    assert.equal(a.fixable, b.fixable);
  });

  test('12. loading the check does not load the transport or the readiness module (they load lazily)', () => {
    const script = [
      "require(process.argv[1]);",
      "const loaded = Object.keys(require.cache).map((f) => require('path').basename(f));",
      "const bad = ['decision-transport.cjs', 'decision-readiness.cjs', 'decision-client.cjs'].filter((n) => loaded.includes(n));",
      "process.stdout.write(JSON.stringify(bad));",
    ].join('\n');
    const out = childProcess.spawnSync(process.execPath, ['-e', script, require.resolve('./34-decision-model.cjs')], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), []);
  });

  test('9. id, scope, title and no fix export', () => {
    assert.equal(check.id, 'decision-model');
    assert.equal(check.scope, 'project');
    assert.ok(check.title.length > 0);
    assert.equal(check.fix, undefined);
  });
});
