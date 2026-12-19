'use strict';

// Tests for decision-client.cjs and decision-usecases.cjs (quick 49, TRD 49-05): the client every decision call site
// uses. The transport is the fake from __fixtures__/decision-fixtures.cjs (or, in the composition test, the real one in
// its test-context mode serving a fake-responses file), the store is the real one on a temp state dir, and the adapter
// is a small fake unless a test names the real one. No test opens a socket. Every state dir and HOME is a temp dir.

const { describe, test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const client = require('./decision-client.cjs');
const usecases = require('./decision-usecases.cjs');
const store = require('./decision-store.cjs');
const so = require('./decision-systemone.cjs');
const config = require('./decision-config.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const BASE = 'http://127.0.0.1:11434';

const made = [];
afterEach(() => {
  mock.restoreAll();
  fx.cleanup(...made.splice(0));
});

// ---- harness ----

const QUESTION = {
  name: 'q',
  type: 'noul',
  instructions: 'Is this a test?',
  criteria: { false: 'No', true: 'Yes' },
};

/** A small adapter: boolean value, p of the single noul question `q`. `over` replaces or adds fields. */
function fakeAdapter(over = {}) {
  return {
    name: 'fake',
    questions: () => [{ ...QUESTION, criteria: { ...QUESTION.criteria } }],
    state: (input) => `state:${input && input.text}`,
    fromAnswers: (answers) => (answers.q ? { value: answers.q.p > 0.5, p: answers.q.p } : null),
    agree: (heuristic, value) => heuristic === value,
    logExcerpt: (input) => String((input && input.text) || '').slice(0, 20),
    ...over,
  };
}

const upRoutes = (post) => ({
  'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
  'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
  ...(post === undefined ? {} : { 'POST /v1/systemone': post }),
});

const answerJson = (p) => ({ status: 200, json: fx.systemOneJson({ q: fx.nounAnswer(p) }) });

function healthRec(status, atMs, extra = {}) {
  return { status, base_url: BASE, model: 'clef', checked_at: new Date(atMs).toISOString(), ms: 4, error: null, ...extra };
}

/**
 * mk({decision, config, routes, env, adapter, deps}) -> a client on a fresh project, HOME and state dir, with a clock
 * you move (`h.clock.t`), the fake transport (`h.tr.calls`), spies for spawnWorker (`h.spawns`) and notify (`h.notes`).
 */
function mk(o = {}) {
  const project = o.config !== undefined ? fx.makeProject({ config: o.config }) : fx.makeProject({ decision: o.decision });
  const home = fx.makeHome();
  made.push(project, home);
  const dir = fx.stateDirIn(home);
  const clock = { t: o.t === undefined ? T0 : o.t };
  const tr = fx.fakeTransport(o.routes || {});
  const spawns = [];
  const notes = [];
  const env = { AOFORGE_DECISION_STATE_DIR: dir, ...(o.env || {}) };
  const adapter = o.adapter === undefined ? fakeAdapter() : o.adapter;
  const deps = {
    request: tr.request,
    lookup: () => adapter,
    spawnWorker: (d, e) => spawns.push({ dir: d, env: e }),
    ...(o.useDefaultNotify ? {} : { notify: (n) => notes.push(n) }),
    ...(o.deps || {}),
  };
  const c = client.createClient({
    planningDir: project.planningDir,
    env,
    home,
    now: () => clock.t,
    deps,
  });
  return { c, project, home, dir, clock, tr, spawns, notes, env, adapter };
}

const on = (extra = {}) => fx.enabledDecision({ useCases: { routing: 'on', ...extra } });
const shadow = (extra = {}) => fx.enabledDecision({ useCases: { routing: 'shadow', ...extra } });

function noticesAt(home) {
  const file = path.join(home, '.claude', 'aoforge', '.aoforge-notices.json');
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf8')).notices;
}

// ---- Task 1: off, shadow, guard, endpoint, decideOnce ----

describe('decide(): off', () => {
  test('1. a disabled config returns the heuristic with reason off and touches nothing', () => {
    for (const decision of [undefined, { enabled: false }]) {
      const h = mk({ decision });
      const r = h.c.decide('routing', { prompt: 'x' }, 'none');
      assert.equal(r.value, 'none');
      assert.equal(r.source, 'heuristic');
      assert.equal(r.mode, 'off');
      assert.equal(r.reason, 'off');
      assert.equal(r.p, null);
      assert.equal(typeof r.ms, 'number');
      assert.equal(h.tr.calls.length, 0);
      assert.equal(h.spawns.length, 0);
      assert.equal(fs.existsSync(h.dir), false, 'no state dir is created');
    }
  });

  test('1b. AOFORGE_SKIP_DECISION=1 turns an enabled config off', () => {
    const h = mk({ decision: on(), env: { AOFORGE_SKIP_DECISION: '1' } });
    const r = h.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(r.reason, 'off');
    assert.equal(h.tr.calls.length, 0);
    assert.equal(fs.existsSync(h.dir), false);
  });

  test('1c. a use case set to off, and an unknown use case, return the heuristic', () => {
    const h = mk({ decision: fx.enabledDecision({ useCases: { routing: 'off' } }) });
    assert.equal(h.c.decide('routing', { prompt: 'x' }, 'none').reason, 'off');
    assert.equal(h.c.decide('bash', { command: 'ls' }, false).reason, 'off');
    assert.equal(h.c.decide('constructor', {}, 7).value, 7);
    assert.equal(h.tr.calls.length, 0);
  });

  test('2. under NODE_TEST_CONTEXT with no AOFORGE_DECISION_STATE_DIR every use case is off', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: Object.fromEntries(config.USE_CASES.map((n) => [n, 'on'])) }) });
    const home = fx.makeHome();
    made.push(project, home);
    const c = client.createClient({ planningDir: project.planningDir, env: { NODE_TEST_CONTEXT: 'child-v8' }, home });
    assert.equal(config.USE_CASES.length, 10);
    for (const name of config.USE_CASES) {
      assert.equal(c.mode(name), 'off', name);
      const r = c.decide(name, {}, 'h');
      assert.equal(r.reason, 'off', name);
      assert.equal(r.value, 'h');
    }
  });

  test('2b. with a state dir set the guard lifts and the configured modes apply', () => {
    const project = fx.makeProject({ decision: on() });
    const home = fx.makeHome();
    made.push(project, home);
    const c = client.createClient({
      planningDir: project.planningDir,
      env: { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home) },
      home,
    });
    assert.equal(c.mode('routing'), 'on');
    assert.equal(c.mode('todo-dedupe'), 'shadow');
  });

  test('3. a refused baseUrl in the config turns every use case off and sends nothing', () => {
    assert.equal(mk({ decision: on() }).c.mode('routing'), 'on', 'the same config with a valid baseUrl is on');
    for (const baseUrl of ['http://192.0.2.5:11434', 'http://127.0.0.1:8080', 'https://127.0.0.1:11434']) {
      const g = mk({ decision: fx.enabledDecision({ baseUrl, useCases: { routing: 'on' } }) });
      assert.equal(g.c.mode('routing'), 'off', baseUrl);
      const r = g.c.decide('routing', { prompt: 'x' }, 'none');
      assert.equal(r.reason, 'off', baseUrl);
      assert.equal(g.tr.calls.length, 0);
      assert.equal(g.spawns.length, 0);
    }
  });
});

describe('decide(): shadow', () => {
  test('4. shadow with no health writes one job, spawns one worker, returns the heuristic and sends nothing', () => {
    const h = mk({ decision: shadow() });
    const input = { prompt: 'fix the typo', skillActive: false };
    const r = h.c.decide('routing', input, 'none');
    assert.deepEqual({ value: r.value, source: r.source, mode: r.mode, reason: r.reason, p: r.p }, {
      value: 'none', source: 'heuristic', mode: 'shadow', reason: 'shadow', p: null,
    });
    assert.equal(h.tr.calls.length, 0, 'a shadow call never waits for or probes the model');
    const jobs = store.listJobs(h.dir);
    assert.equal(jobs.length, 1);
    const job = JSON.parse(fs.readFileSync(jobs[0], 'utf8'));
    assert.equal(job.kind, 'shadow');
    assert.equal(job.use_case, 'routing');
    assert.deepEqual(job.input, input);
    assert.equal(job.heuristic, 'none');
    assert.equal(job.baseUrl, BASE);
    assert.equal(job.model, 'clef');
    assert.equal(job.keepAlive, '30m');
    assert.equal(job.timeoutMs, 5000);
    assert.equal(job.created_at, T0);
    assert.equal(h.spawns.length, 1);
    assert.equal(h.spawns[0].dir, h.dir);
    assert.equal(h.spawns[0].env, h.env);
  });

  test('4b. a shadow job holds the prepared input, and prepare runs at call time', () => {
    const prepared = { text: 'prepared' };
    const h = mk({ decision: shadow(), adapter: fakeAdapter({ prepare: (raw) => ({ text: `${raw.text}!` }) }) });
    h.c.decide('routing', { text: 'raw' }, false);
    const job = JSON.parse(fs.readFileSync(store.listJobs(h.dir)[0], 'utf8'));
    assert.deepEqual(job.input, { text: 'raw!' });
    assert.notDeepEqual(job.input, prepared);
  });

  test('5. shadow with fresh down or missing health queues nothing and reports unavailable', () => {
    for (const status of ['down', 'missing']) {
      const h = mk({ decision: shadow() });
      store.writeHealth(h.dir, healthRec(status, T0 - 10000));
      const r = h.c.decide('routing', { prompt: 'x' }, 'none');
      assert.equal(r.reason, `unavailable:${status}`);
      assert.equal(r.value, 'none');
      assert.equal(r.mode, 'shadow');
      assert.equal(store.listJobs(h.dir).length, 0);
      assert.equal(h.spawns.length, 0);
      assert.equal(h.tr.calls.length, 0);
    }
  });

  test('5b. an expired down record does not block a shadow job (the worker re-probes)', () => {
    const h = mk({ decision: shadow() });
    store.writeHealth(h.dir, healthRec('down', T0 - 120000));
    const r = h.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(r.reason, 'shadow');
    assert.equal(store.listJobs(h.dir).length, 1);
    assert.equal(h.spawns.length, 1);
  });

  test('5c. fresh up and cold health both queue a job', () => {
    for (const status of ['up', 'cold']) {
      const h = mk({ decision: shadow() });
      store.writeHealth(h.dir, healthRec(status, T0 - 1000));
      assert.equal(h.c.decide('routing', { prompt: 'x' }, 'none').reason, 'shadow', status);
      assert.equal(store.listJobs(h.dir).length, 1, status);
    }
  });

  test('6. with two workers running the job is written and no worker is spawned', () => {
    const h = mk({ decision: shadow() });
    store.markRunning(h.dir, process.pid, T0);
    store.markRunning(h.dir, process.ppid, T0);
    assert.equal(store.runningCount(h.dir, T0), 2, 'precondition: two live worker slots');
    const r = h.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(r.reason, 'shadow');
    assert.equal(store.listJobs(h.dir).length, 1);
    assert.equal(h.spawns.length, 0);
  });

  test('6b. with one worker running a second one is spawned', () => {
    const h = mk({ decision: shadow() });
    store.markRunning(h.dir, process.pid, T0);
    h.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(h.spawns.length, 1);
  });

  test('6c. when the job cannot be written no worker is spawned and the reason is error', () => {
    const h = mk({ decision: shadow() });
    fs.mkdirSync(path.dirname(h.dir), { recursive: true });
    fs.writeFileSync(h.dir, 'a file where the state dir should be', 'utf8');
    const r = h.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(r.reason, 'error');
    assert.equal(r.value, 'none');
    assert.equal(h.spawns.length, 0);
  });

  test('16. shouldAsk false is not-asked: no request, no job, no spawn, no record', () => {
    for (const modeName of ['shadow', 'on']) {
      const h = mk({ decision: fx.enabledDecision({ useCases: { routing: modeName } }), adapter: fakeAdapter({ shouldAsk: () => false }), routes: upRoutes(answerJson(0.9)) });
      const r = h.c.decide('routing', { text: 'x' }, false);
      assert.equal(r.reason, 'not-asked', modeName);
      assert.equal(r.value, false);
      assert.equal(h.tr.calls.length, 0);
      assert.equal(h.spawns.length, 0);
      assert.equal(fs.existsSync(h.dir), false, `${modeName}: nothing is written`);
    }
  });

  test('16b. a prepare that returns null is not-asked', () => {
    const h = mk({ decision: shadow(), adapter: fakeAdapter({ prepare: () => null }) });
    assert.equal(h.c.decide('routing', { text: 'x' }, false).reason, 'not-asked');
    assert.equal(store.listJobs(h.dir).length, 0);
  });

  test('18. a deferPrepare adapter queues the raw input and prepare is not called in shadow', () => {
    let prepared = 0;
    let asked = 0;
    const adapter = fakeAdapter({
      deferPrepare: true,
      prepare: () => { prepared += 1; return { text: 'read from disk' }; },
      shouldAsk: () => { asked += 1; return true; },
    });
    const h = mk({ decision: fx.enabledDecision({ useCases: { 'secret-vs-fixture': 'shadow' } }), adapter });
    const locator = { root: '/some/root', file: 'a.js', line: 3 };
    const r = h.c.decide('secret-vs-fixture', locator, true);
    assert.equal(r.reason, 'shadow');
    assert.equal(prepared, 0);
    assert.equal(asked, 0);
    const job = JSON.parse(fs.readFileSync(store.listJobs(h.dir)[0], 'utf8'));
    assert.deepEqual(job.input, locator);
    assert.equal(job.use_case, 'secret-vs-fixture');
  });

  test('a chunked adapter asks shouldAsk per chunk and queues the whole prepared input', () => {
    const seen = [];
    const adapter = fakeAdapter({
      chunks: (input) => [{ n: input.n.slice(0, 2) }, { n: input.n.slice(2) }],
      shouldAsk: (chunk) => { seen.push(chunk.n.length); return chunk.n.length <= 2; },
    });
    const h = mk({ decision: shadow(), adapter });
    assert.equal(h.c.decide('routing', { n: [1, 2, 3, 4] }, [false]).reason, 'shadow');
    assert.deepEqual(seen, [2, 2]);
    const job = JSON.parse(fs.readFileSync(store.listJobs(h.dir)[0], 'utf8'));
    assert.deepEqual(job.input, { n: [1, 2, 3, 4] });
  });

  test('a chunked adapter with a chunk that is not asked is not-asked', () => {
    const adapter = fakeAdapter({ chunks: (input) => [input, input], shouldAsk: () => false });
    const h = mk({ decision: shadow(), adapter });
    assert.equal(h.c.decide('routing', { n: [1] }, [false]).reason, 'not-asked');
    assert.equal(store.listJobs(h.dir).length, 0);
  });
});

describe('decideOnce and never throwing', () => {
  test('19. a lookup that throws, a store that throws and a malformed config all give the heuristic', () => {
    // lookup throws
    const a = mk({ decision: shadow(), deps: { lookup: () => { throw new Error('boom'); } } });
    const ra = a.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(ra.reason, 'error');
    assert.equal(ra.value, 'none');

    // store throws
    const thrower = new Proxy({}, { get() { throw new Error('store is broken'); } });
    const b = mk({ decision: shadow(), deps: { store: thrower } });
    const rb = b.c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(rb.reason, 'error');
    assert.equal(rb.value, 'none');
    assert.equal(rb.source, 'heuristic');

    // a malformed config file: decision is off
    const c = mk({ config: '{ this is not json' });
    const rc = c.c.decide('routing', { prompt: 'x' }, 'none');
    assert.ok(['off', 'error'].includes(rc.reason));
    assert.equal(rc.value, 'none');
  });

  test('19b. decideOnce never throws, for a bad planning dir, bad options or a throwing clock', () => {
    const project = fx.makeProject({ decision: shadow() });
    const home = fx.makeHome();
    made.push(project, home);
    const env = { AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home) };
    const calls = [
      () => client.decideOnce(null, 'routing', { prompt: 'x' }, 'none'),
      () => client.decideOnce(undefined, 'routing', { prompt: 'x' }, 'none', null),
      () => client.decideOnce('/no/such/dir', 'routing', { prompt: 'x' }, 'none', { env }),
      () => client.decideOnce(project.planningDir, 'routing', { prompt: 'x' }, 'none', {
        env, home, deps: { spawnWorker: () => {}, lookup: () => { throw new Error('x'); } },
      }),
      () => client.decideOnce(project.planningDir, 'routing', { prompt: 'x' }, 'none', {
        env, home, now: () => { throw new Error('clock'); }, deps: { spawnWorker: () => {} },
      }),
      () => client.decideOnce(project.planningDir, 42, undefined, undefined, { env: null }),
    ];
    for (const call of calls) {
      let r;
      assert.doesNotThrow(() => { r = call(); });
      assert.equal(r.source, 'heuristic');
      assert.ok(client.REASONS.includes(r.reason), `reason ${r.reason}`);
    }
  });

  test('19c. decideOnce passes coldWaitMs to decide and returns the contract shape', () => {
    const project = fx.makeProject({ decision: shadow() });
    const home = fx.makeHome();
    made.push(project, home);
    const env = { AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home) };
    const r = client.decideOnce(project.planningDir, 'routing', { prompt: 'x' }, 'none', {
      env, home, coldWaitMs: 1000, deps: { spawnWorker: () => {}, lookup: () => fakeAdapter() },
    });
    assert.deepEqual(Object.keys(r).sort(), ['mode', 'ms', 'p', 'reason', 'source', 'value']);
    assert.equal(r.reason, 'shadow');
  });
});

describe('resolveEndpoint', () => {
  test('20. the decision role resolves to the systemone endpoint of the config', () => {
    const cfg = config.readDecisionConfig(null, { env: {} });
    assert.deepEqual(client.resolveEndpoint('decision', cfg), {
      role: 'decision', kind: 'systemone', baseUrl: BASE, model: 'clef', keepAlive: '30m', timeoutMs: 5000,
    });
  });

  test('20b. another role is an error and nothing is thrown for a bad config', () => {
    const cfg = config.readDecisionConfig(null, { env: {} });
    const r = client.resolveEndpoint('triage', cfg);
    assert.equal(typeof r.error, 'string');
    assert.equal(r.baseUrl, undefined);
    assert.equal(typeof client.resolveEndpoint('decision', null, {}).baseUrl, 'string', 'no config reads the defaults');
    assert.equal(typeof client.resolveEndpoint('decision', { baseUrl: 'http://192.0.2.5:11434', model: 'clef' }).error, 'string');
    assert.equal(typeof client.resolveEndpoint('decision', { baseUrl: BASE, model: null }).error, 'string');
  });

  test('20c. it reflects AOFORGE_DECISION_BASE_URL and AOFORGE_DECISION_MODEL through readDecisionConfig', () => {
    const env = { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499', AOFORGE_DECISION_MODEL: 'other' };
    const cfg = config.readDecisionConfig(null, { env });
    const ep = client.resolveEndpoint('decision', cfg, env);
    assert.equal(ep.baseUrl, 'http://127.0.0.1:11499');
    assert.equal(ep.model, 'other');
    // with no cfg, the env alone decides
    assert.equal(client.resolveEndpoint('decision', undefined, env).baseUrl, 'http://127.0.0.1:11499');
    // a refused env value is an error, never silently replaced by the default
    const bad = { AOFORGE_DECISION_BASE_URL: 'http://192.0.2.5:11434' };
    assert.equal(typeof client.resolveEndpoint('decision', undefined, bad).error, 'string');
  });

  test('the client resolves its endpoint from the env override', () => {
    const h = mk({ decision: shadow(), env: { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499' } });
    h.c.decide('routing', { prompt: 'x' }, 'none');
    const job = JSON.parse(fs.readFileSync(store.listJobs(h.dir)[0], 'utf8'));
    assert.equal(job.baseUrl, 'http://127.0.0.1:11499');
  });
});

describe('module shape', () => {
  test('REASONS lists the contract reasons', () => {
    assert.deepEqual([...client.REASONS], [
      'off', 'shadow', 'not-asked', 'unavailable:down', 'unavailable:missing', 'unavailable:cold',
      'timeout', 'malformed', 'error',
    ]);
  });

  test('the top-level requires are the config and builtins only', () => {
    const src = fs.readFileSync(path.join(__dirname, 'decision-client.cjs'), 'utf8');
    const top = [...src.matchAll(/^(?:const|let|var)\s.*?require\('([^']+)'\)/gm)].map((m) => m[1]);
    for (const name of top) assert.ok(['fs', 'os', 'path', './decision-config.cjs'].includes(name), `top-level require of ${name}`);
    assert.ok(top.includes('./decision-config.cjs'));
  });

  test('mode off loads nothing but the config (a fresh process)', () => {
    const script = [
      "const c = require('./decision-client.cjs');",
      "const r = c.decideOnce(null, 'routing', { prompt: 'x' }, 'none');",
      'const loaded = Object.keys(require.cache).map((f) => require("path").basename(f)).filter((f) => f.startsWith("decision-") || f === "notices.cjs");',
      'process.stdout.write(JSON.stringify({ reason: r.reason, loaded }));',
    ].join('\n');
    const out = childProcess.spawnSync(process.execPath, ['-e', script], { cwd: __dirname, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(out.status, 0, out.stderr);
    const got = JSON.parse(out.stdout);
    assert.equal(got.reason, 'off');
    assert.deepEqual(got.loaded.sort(), ['decision-client.cjs', 'decision-config.cjs']);
  });

  test('the default spawnWorker does nothing under NODE_TEST_CONTEXT', () => {
    const spawn = mock.method(childProcess, 'spawn', () => { throw new Error('a worker must not be spawned under a test'); });
    const project = fx.makeProject({ decision: shadow() });
    const home = fx.makeHome();
    made.push(project, home);
    const dir = fx.stateDirIn(home);
    const c = client.createClient({
      planningDir: project.planningDir,
      env: { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: dir },
      home,
      deps: { lookup: () => fakeAdapter() },
    });
    const r = c.decide('routing', { prompt: 'x' }, 'none');
    assert.equal(r.reason, 'shadow');
    assert.equal(spawn.mock.callCount(), 0);
    assert.equal(store.listJobs(dir).length, 1, 'the job file stays for the test to see');
  });
});

describe('decision-usecases index', () => {
  test('get() returns the adapter of each of the ten use cases and names() lists them', () => {
    assert.deepEqual(usecases.names(), [...config.USE_CASES]);
    for (const name of config.USE_CASES) {
      const a = usecases.get(name);
      assert.ok(a, name);
      assert.equal(a.name, name);
      assert.equal(typeof a.questions, 'function');
      assert.equal(typeof a.state, 'function');
      assert.equal(typeof a.fromAnswers, 'function');
    }
  });

  test('get() answers null for an unknown name, an excluded name and an inherited property', () => {
    for (const name of ['nope', 'bash', 'diff', 'constructor', '__proto__', 'toString', '', undefined, null, 5]) {
      assert.equal(usecases.get(name), null, String(name));
    }
  });
});

// ---- Task 2 tests are appended below ----
