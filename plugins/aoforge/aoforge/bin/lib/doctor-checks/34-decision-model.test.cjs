'use strict';

// Tests for doctor check 34-decision-model (quick 49, TRD 49-12 task 1).
//
// no_llm_test_data: every project, config and health record is a literal built by hand under the OS temp dir, with a
// fake HOME. The check reads <planning dir>/config.json and the cached health.json of the fake home's state dir and
// nothing else: no probe, no request, no real ~/.claude (decision-store.probe and decision-transport are never loaded,
// test 8).

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const check = require('./34-decision-model.cjs');
const doctor = require('../doctor.cjs');
const store = require('../decision-store.cjs');
const fx = require('../__fixtures__/decision-fixtures.cjs');

const NOW = new Date('2026-12-19T12:00:00.000Z');
const MIN = 60 * 1000;
const BASE = 'http://127.0.0.1:11434';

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

describe('check 34 decision-model', () => {
  test('1. a project without config is ok and the finding names off', () => {
    const w = world({ config: null });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off \(decision\.enabled false\)/);
    assert.equal(r.fixable, false);
  });

  test('1b. decision.enabled false in the config is ok and off', () => {
    const w = world({ decision: { enabled: false } });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /decision model off/);
  });

  test('1c. AOFORGE_SKIP_DECISION=1 with decision enabled is ok and names the variable', () => {
    const w = world({ decision: fx.enabledDecision() });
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

  test('2. enabled with health up 3 min old is ok and names the model, the address and the age', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'up', { agoMs: 3 * MIN });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.equal(r.finding, 'clef up at 127.0.0.1:11434 (checked 3 min ago)');
    assert.equal(r.fixable, false);
    assert.equal(r.details.health.status, 'up');
    assert.equal(r.details.health.age_ms, 3 * MIN);
    assert.equal(r.details.health.fresh, true);
    assert.deepEqual(r.details.errors, []);
  });

  test('2b. up past its TTL is still ok but says the record has expired', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'up', { agoMs: 2 * 24 * 60 * MIN });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /clef last seen up at 127\.0\.0\.1:11434 \(checked 2 days ago, cached record expired\)/);
    assert.equal(r.details.health.fresh, false);
  });

  test('2c. the age reads in seconds, minutes and hours', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'up', { agoMs: 20 * 1000 });
    assert.match(check.run(ctxFor(w)).finding, /checked 20 s ago/);
    putHealth(w, 'down', { agoMs: 90 * MIN });
    assert.match(check.run(ctxFor(w)).finding, /checked 1 h ago/);
  });

  test('3. enabled with no health file is a warn that was never probed, with the probe command', () => {
    const w = world({ decision: fx.enabledDecision() });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.equal(r.finding, 'decision is on but clef was never probed');
    assert.equal(r.fix_command, 'aof-tools decision probe');
    assert.equal(r.fixable, false);
    assert.equal(r.details.health, null);
  });

  test('3b. a health record for another model or address does not count', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'up', { model: 'other' });
    putHealth(w, 'up', { baseUrl: 'http://127.0.0.1:11435' });
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /never probed/);
  });

  test('3c. a malformed health.json reads as never probed', () => {
    const w = world({ decision: fx.enabledDecision() });
    fs.mkdirSync(w.stateDir, { recursive: true });
    fs.writeFileSync(path.join(w.stateDir, 'health.json'), '{"schema": 1, "entries": {"http://127.');
    const r = check.run(ctxFor(w));
    assert.equal(r.severity, 'warn');
    assert.match(r.finding, /never probed/);
  });

  test('4. health down, cold or missing is a warn that names the status and the age', () => {
    for (const status of ['down', 'cold', 'missing']) {
      const w = world({ decision: fx.enabledDecision() });
      putHealth(w, status, { agoMs: 2 * MIN, error: `${status} detail` });
      const r = check.run(ctxFor(w));
      assert.equal(r.severity, 'warn', status);
      assert.match(r.finding, new RegExp(`clef is ${status} at 127\\.0\\.0\\.1:11434 \\(checked 2 min ago\\)`), status);
      assert.equal(r.fix_command, 'aof-tools decision probe', status);
      assert.equal(r.fixable, false, status);
      assert.equal(r.details.health.status, status);
    }
  });

  test('4b. the probe error of a down record is shown', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'down', { error: 'ECONNREFUSED' });
    assert.match(check.run(ctxFor(w)).finding, /ECONNREFUSED/);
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

  test('6. the check loads through the doctor loader without a contract violation', () => {
    const entry = doctor.loadChecks().find((c) => c.file === '34-decision-model.cjs');
    assert.ok(entry, '34-decision-model.cjs must be picked up by the loader');
    assert.equal(entry.invalid, undefined, String(entry.invalid));
    assert.equal(entry.mod.id, 'decision-model');
    assert.equal(entry.mod.scope, 'project');
    assert.equal(typeof entry.mod.title, 'string');
    assert.equal(entry.mod.fix, undefined);
  });

  test('6b. runDoctor reports it for a project, never as fixable, and not under --global', () => {
    const w = world({ decision: fx.enabledDecision() });
    putHealth(w, 'up');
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

  test('7. details carry the effective modes, the health and the errors', () => {
    const w = world({ decision: fx.enabledDecision({ useCases: { routing: 'on', 'todo-dedupe': 'off' } }) });
    putHealth(w, 'up');
    const r = check.run(ctxFor(w));
    assert.deepEqual(Object.keys(r.details).sort(), ['errors', 'health', 'modes']);
    assert.equal(r.details.modes.routing, 'on');
    assert.equal(r.details.modes['todo-dedupe'], 'off');
    assert.equal(r.details.modes['model-tier'], 'shadow');
    assert.equal(Object.keys(r.details.modes).length, 10);
  });

  test('7b. while decision is off every effective mode is off', () => {
    const w = world({ decision: { enabled: false } });
    const r = check.run(ctxFor(w));
    assert.ok(Object.values(r.details.modes).every((m) => m === 'off'));
  });

  test('8. the check reads cached files only: it creates no state, and loads neither the transport nor a probe', () => {
    const w = world({ decision: fx.enabledDecision() });
    check.run(ctxFor(w));
    assert.equal(fs.existsSync(w.stateDir), false, 'a run must not create the state dir');
    putHealth(w, 'down');
    const before = fs.readFileSync(path.join(w.stateDir, 'health.json'), 'utf8');
    check.run(ctxFor(w));
    assert.equal(fs.readFileSync(path.join(w.stateDir, 'health.json'), 'utf8'), before, 'health.json is left alone');
    const loaded = Object.keys(require.cache).map((f) => path.basename(f));
    assert.ok(!loaded.includes('decision-transport.cjs'), 'the transport must not be loaded');
    assert.ok(!loaded.includes('decision-client.cjs'), 'the client must not be loaded');
  });

  test('8b. AOFORGE_DECISION_STATE_DIR in ctx.env moves the state dir', () => {
    const w = world({ decision: fx.enabledDecision() });
    const other = path.join(w.home, 'elsewhere');
    store.writeHealth(other, { status: 'up', base_url: BASE, model: 'clef', checked_at: new Date(NOW.getTime() - MIN).toISOString(), ms: 9, error: null });
    const r = check.run(ctxFor(w, { AOFORGE_DECISION_STATE_DIR: other }));
    assert.equal(r.severity, 'ok');
    assert.match(r.finding, /checked 1 min ago/);
  });

  test('9. id, scope, title and no fix export', () => {
    assert.equal(check.id, 'decision-model');
    assert.equal(check.scope, 'project');
    assert.ok(check.title.length > 0);
    assert.equal(check.fix, undefined);
  });
});
