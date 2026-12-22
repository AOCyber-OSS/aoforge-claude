'use strict';

// Tests for __fixtures__/decision-fixtures.cjs (quick 49, TRD 49-01 task 1). The builders are test infrastructure for
// every decision test, so each one is pinned here: a wrong fixture would make a later TRD's tests pass for the wrong
// reason. All inputs are hand-written. Temp dirs only; no network.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fx = require('./__fixtures__/decision-fixtures.cjs');

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});
const track = (dir) => {
  made.push(dir);
  return dir;
};

describe('decision fixtures: projects, homes and state dirs', () => {
  test('makeProject writes config.json with the decision section and extra keys, and an empty ROADMAP.md', () => {
    const p = fx.makeProject({ decision: { enabled: true }, extra: { mode: 'yolo' } });
    track(p.root);
    assert.equal(p.planningDir, path.join(p.root, '.aoforge'));
    const cfg = JSON.parse(fs.readFileSync(path.join(p.planningDir, 'config.json'), 'utf8'));
    assert.deepEqual(cfg, { mode: 'yolo', decision: { enabled: true } });
    assert.equal(fs.readFileSync(path.join(p.planningDir, 'ROADMAP.md'), 'utf8'), '');
  });

  test('makeProject without a decision argument writes no decision key', () => {
    const p = fx.makeProject({ extra: { mode: 'yolo' } });
    track(p.root);
    const cfg = JSON.parse(fs.readFileSync(path.join(p.planningDir, 'config.json'), 'utf8'));
    assert.deepEqual(cfg, { mode: 'yolo' });
    const bare = fx.makeProject();
    track(bare.root);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(bare.planningDir, 'config.json'), 'utf8')), {});
  });

  test('makeProject writes a raw config text verbatim, and writes no config.json for config: null', () => {
    const raw = fx.makeProject({ config: '{ "decision": ' });
    track(raw.root);
    assert.equal(fs.readFileSync(path.join(raw.planningDir, 'config.json'), 'utf8'), '{ "decision": ');
    const none = fx.makeProject({ config: null });
    track(none.root);
    assert.equal(fs.existsSync(path.join(none.planningDir, 'config.json')), false);
    assert.equal(fs.existsSync(path.join(none.planningDir, 'ROADMAP.md')), true);
  });

  test('makeHome returns a fresh empty dir under the OS temp dir and stateDirIn names the decision state dir', () => {
    const a = track(fx.makeHome());
    const b = track(fx.makeHome());
    assert.notEqual(a, b);
    assert.ok(a.startsWith(os.tmpdir()) || fs.realpathSync(a).startsWith(fs.realpathSync(os.tmpdir())));
    assert.deepEqual(fs.readdirSync(a), []);
    assert.equal(fx.stateDirIn(a), path.join(a, '.claude', 'aoforge', 'state', 'decision'));
    assert.equal(fs.existsSync(fx.stateDirIn(a)), false, 'stateDirIn never creates the directory');
  });

  test('makeTempDir returns distinct existing directories', () => {
    const a = track(fx.makeTempDir('decision-x-'));
    const b = track(fx.makeTempDir('decision-x-'));
    assert.notEqual(a, b);
    assert.equal(fs.statSync(a).isDirectory(), true);
  });

  test('cleanup removes directories given singly, as an array or as a project, and ignores a missing path', () => {
    const one = fx.makeTempDir('decision-c1-');
    const two = fx.makeTempDir('decision-c2-');
    const proj = fx.makeProject();
    fx.cleanup(one, [two], proj, path.join(os.tmpdir(), 'decision-does-not-exist-xyz'), null, undefined);
    assert.equal(fs.existsSync(one), false);
    assert.equal(fs.existsSync(two), false);
    assert.equal(fs.existsSync(proj.root), false);
  });
});

describe('decision fixtures: enabledDecision', () => {
  test('returns an enabled section with every one of the ten use cases in shadow', () => {
    const d = fx.enabledDecision();
    assert.equal(d.enabled, true);
    assert.equal(d.model, 'clef');
    assert.equal(d.baseUrl, 'http://127.0.0.1:11434');
    assert.equal(d.timeoutMs, 5000);
    assert.deepEqual(Object.keys(d.useCases), [
      'routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback',
      'model-tier', 'change-size', 'summary-evidence', 'todo-dedupe', 'secret-vs-fixture',
    ]);
    assert.ok(Object.values(d.useCases).every((m) => m === 'shadow'));
  });

  test('merges useCases overrides into the map and other overrides into the section; a call never leaks into the next', () => {
    const d = fx.enabledDecision({ useCases: { routing: 'on' }, model: 'other', timeoutMs: 900 });
    assert.equal(d.useCases.routing, 'on');
    assert.equal(d.useCases['override-intent'], 'shadow');
    assert.equal(d.model, 'other');
    assert.equal(d.timeoutMs, 900);
    assert.equal(fx.enabledDecision().useCases.routing, 'shadow');
    assert.equal(fx.enabledDecision().model, 'clef');
  });
});

describe('decision fixtures: System One response builders', () => {
  test('nounAnswer, choiceAnswer and scoreAnswer match the live shapes', () => {
    assert.deepEqual(fx.nounAnswer(0.9678), { type: 'noul', noul: 0.9678 });
    const c = fx.choiceAnswer('bug', { billing: 0.25, bug: 0.5, other: 0.25 });
    assert.equal(c.type, 'choice');
    assert.equal(c.choice, 'bug');
    assert.deepEqual(c.probabilities, { billing: 0.25, bug: 0.5, other: 0.25 });
    assert.equal(c.confidence, 0.25);
    const s = fx.scoreAnswer(1.5, [0.1, 0.2, 0.7]);
    assert.equal(s.type, 'score');
    assert.equal(s.score, 1.5);
    assert.deepEqual(s.probabilities, { 0: 0.1, 1: 0.2, 2: 0.7 });
    assert.deepEqual(Object.keys(s.probabilities), ['0', '1', '2']);
    assert.ok(Number.isFinite(s.confidence));
    assert.deepEqual(Object.keys(s.legend), ['0', '1', '2']);
  });

  test('choiceAnswer with a single probability has confidence equal to it', () => {
    assert.equal(fx.choiceAnswer('a', { a: 0.75 }).confidence, 0.75);
  });

  test('systemOneJson wraps answers with a default usage and takes a custom usage', () => {
    const body = fx.systemOneJson({ refund: fx.nounAnswer(0.5) });
    assert.deepEqual(body.answers, { refund: { type: 'noul', noul: 0.5 } });
    assert.deepEqual(body.usage, { input_tokens: 300, output_tokens: 0 });
    assert.equal(typeof body.model, 'string');
    const custom = fx.systemOneJson({ a: fx.nounAnswer(0.1) }, { input_tokens: 7, output_tokens: 1 });
    assert.deepEqual(custom.usage, { input_tokens: 7, output_tokens: 1 });
  });

  test('tagsJson and psJson list model names', () => {
    assert.deepEqual(fx.tagsJson(['clef:latest', 'tev1:0.8b']), { models: [{ name: 'clef:latest' }, { name: 'tev1:0.8b' }] });
    assert.deepEqual(fx.psJson([]), { models: [] });
    assert.deepEqual(fx.psJson(['clef:latest']), { models: [{ name: 'clef:latest' }] });
  });
});

describe('decision fixtures: fakeTransport', () => {
  test('an object route returns the transport result shape and records the call', () => {
    const t = fx.fakeTransport({ 'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) } });
    const r = t.request({ method: 'GET', url: 'http://127.0.0.1:11434/api/tags', timeoutMs: 800 });
    assert.deepEqual(Object.keys(r).sort(), ['error', 'json', 'ms', 'ok', 'status', 'timedOut']);
    assert.equal(r.ok, true);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { models: [{ name: 'clef:latest' }] });
    assert.equal(r.error, null);
    assert.equal(r.timedOut, false);
    assert.equal(typeof r.ms, 'number');
    assert.equal(t.calls.length, 1);
    assert.deepEqual(t.calls[0], { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', body: undefined, timeoutMs: 800 });
  });

  test('the method defaults to GET, matches case-insensitively and a query string does not change the route', () => {
    const t = fx.fakeTransport({ 'GET /api/ps': { status: 200, json: fx.psJson([]) } });
    assert.equal(t.request({ url: 'http://127.0.0.1:11434/api/ps?x=1' }).ok, true);
    assert.equal(t.request({ method: 'get', url: 'http://127.0.0.1:11434/api/ps' }).ok, true);
  });

  test('a function route receives the request and may return any route form', () => {
    const t = fx.fakeTransport({
      'POST /v1/systemone': (req) => ({ status: 200, json: { echoed: req.body.state } }),
      'GET /api/ps': () => ({ timedOut: true }),
    });
    const r = t.request({ method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', body: { state: 'hello' }, timeoutMs: 100 });
    assert.deepEqual(r.json, { echoed: 'hello' });
    assert.equal(r.ok, true);
    assert.equal(t.request({ method: 'GET', url: 'http://127.0.0.1:11434/api/ps', timeoutMs: 100 }).timedOut, true);
    assert.deepEqual(t.calls[0].body, { state: 'hello' });
  });

  test('a timedOut route gives ok false, status 0 and the timeout flag', () => {
    const t = fx.fakeTransport({ 'GET /api/tags': { timedOut: true } });
    const r = t.request({ method: 'GET', url: 'http://127.0.0.1:11434/api/tags', timeoutMs: 250 });
    assert.equal(r.ok, false);
    assert.equal(r.status, 0);
    assert.equal(r.json, null);
    assert.equal(r.timedOut, true);
    assert.match(r.error, /timeout/);
  });

  test('an error route gives ok false, status 0 and the error text', () => {
    const t = fx.fakeTransport({ 'GET /api/tags': { error: 'ECONNREFUSED' } });
    const r = t.request({ method: 'GET', url: 'http://127.0.0.1:11499/api/tags' });
    assert.equal(r.ok, false);
    assert.equal(r.status, 0);
    assert.equal(r.error, 'ECONNREFUSED');
    assert.equal(r.timedOut, false);
  });

  test('a non-2xx status gives ok false and an HTTP error that carries the body error text', () => {
    const t = fx.fakeTransport({ 'POST /v1/systemone': { status: 404, json: { error: 'model "clef" not found' } } });
    const r = t.request({ method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', body: {} });
    assert.equal(r.ok, false);
    assert.equal(r.status, 404);
    assert.equal(r.error, 'HTTP 404: model "clef" not found');
  });

  test('an unknown route gives ok false with "no fake route" and is still recorded', () => {
    const t = fx.fakeTransport({});
    const r = t.request({ method: 'GET', url: 'http://127.0.0.1:11434/api/version' });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'no fake route');
    assert.equal(t.calls.length, 1);
  });
});

describe('decision fixtures: writeFakeResponses', () => {
  test('writes the routes as a JSON file the env variable can point at, and returns its path', () => {
    const dir = track(fx.makeTempDir('decision-fake-'));
    const routes = { 'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) }, 'GET /api/ps': { status: 200, json: fx.psJson([]) } };
    const file = fx.writeFakeResponses(dir, routes);
    assert.ok(path.isAbsolute(file));
    assert.equal(path.dirname(file), dir);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), routes);
  });

  test('refuses a function route: the file holds plain data only', () => {
    const dir = track(fx.makeTempDir('decision-fake-'));
    assert.throws(() => fx.writeFakeResponses(dir, { 'GET /api/tags': () => ({ status: 200 }) }), TypeError);
  });
});
