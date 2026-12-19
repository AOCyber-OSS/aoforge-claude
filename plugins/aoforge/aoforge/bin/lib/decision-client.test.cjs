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

// ---- Task 2: the mode-on path ----

const readLog = (dir) => store.readRecords(dir, {});
const healthOf = (dir) => store.readHealth(dir, { baseUrl: BASE, model: 'clef' });
const warmJobs = (dir) => store.listJobs(dir).map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter((j) => j.kind === 'warm');

describe('decide(): on, answering', () => {
  test('7. on with fresh up health sends one POST and returns the model answer and its record', () => {
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(h.dir, healthRec('up', T0 - 1000));
    const text = `${'x'.repeat(100)}SECRET-TAIL`;
    const r = h.c.decide('routing', { text }, false);
    assert.deepEqual({ value: r.value, source: r.source, mode: r.mode, reason: r.reason, p: r.p }, {
      value: true, source: 'model', mode: 'on', reason: null, p: 0.9,
    });
    assert.equal(typeof r.ms, 'number');
    assert.equal(h.tr.calls.length, 1, 'fresh health: no probe');
    const call = h.tr.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, `${BASE}/v1/systemone`);
    assert.deepEqual(call.body, so.buildRequest('clef', `state:${text}`, [QUESTION], { keepAlive: '30m' }));
    assert.equal(call.timeoutMs, 5000);
    const log = readLog(h.dir);
    assert.equal(log.length, 1);
    assert.deepEqual(
      { use_case: log[0].use_case, mode: log[0].mode, source: log[0].source, model: log[0].model, heuristic: log[0].heuristic, value: log[0].value, p: log[0].p, agree: log[0].agree, reason: log[0].reason },
      { use_case: 'routing', mode: 'on', source: 'on', model: 'clef', heuristic: false, value: true, p: 0.9, agree: false, reason: null },
    );
    assert.equal(typeof log[0].ms, 'number');
    assert.equal(log[0].excerpt, 'x'.repeat(20));
    assert.equal(JSON.stringify(log[0]).includes('SECRET-TAIL'), false, 'the raw input is never logged');
    assert.equal(h.spawns.length, 0);
  });

  test('7b. an answer that agrees with the heuristic is logged agree true', () => {
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.2)) });
    store.writeHealth(h.dir, healthRec('up', T0));
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.value, false);
    assert.equal(r.source, 'model');
    assert.equal(readLog(h.dir)[0].agree, true);
  });

  test('8. on with no health probes tags then ps, writes up, then sends the POST', () => {
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.8)) });
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.source, 'model');
    assert.deepEqual(h.tr.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /api/tags', 'GET /api/ps', 'POST /v1/systemone']);
    assert.equal(healthOf(h.dir).status, 'up');
    assert.equal(healthOf(h.dir).checked_at, new Date(T0).toISOString());
    for (const probeCall of h.tr.calls.slice(0, 2)) {
      assert.ok(probeCall.timeoutMs < 5000, 'the probe is shorter than the decision timeout');
      assert.ok(probeCall.timeoutMs <= 1500);
    }
  });

  test('8b. the probe timeout stays below a short decision timeout', () => {
    const h = mk({ decision: fx.enabledDecision({ timeoutMs: 400, useCases: { routing: 'on' } }), routes: upRoutes(answerJson(0.8)) });
    h.c.decide('routing', { text: 'a' }, false);
    for (const probeCall of h.tr.calls.slice(0, 2)) assert.ok(probeCall.timeoutMs < 400, `probe ${probeCall.timeoutMs}`);
  });

  test('8c. a second call within the health TTL does not probe again', () => {
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.8)) });
    h.c.decide('routing', { text: 'a' }, false);
    h.clock.t += 120000;
    h.c.decide('routing', { text: 'b' }, false);
    assert.deepEqual(h.tr.calls.map((c) => c.method), ['GET', 'GET', 'POST', 'POST']);
  });

  test('18b. on mode prepares a deferPrepare adapter before the POST, and a null prepare is not-asked', () => {
    const seen = [];
    const adapter = fakeAdapter({
      deferPrepare: true,
      prepare: (locator) => { seen.push(locator); return locator.file === 'gone.js' ? null : { text: 'read from disk' }; },
    });
    const h = mk({ decision: fx.enabledDecision({ useCases: { 'secret-vs-fixture': 'on' } }), adapter, routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(h.dir, healthRec('up', T0));
    const locator = { root: '/r', file: 'a.js', line: 2 };
    const r = h.c.decide('secret-vs-fixture', locator, true);
    assert.equal(r.source, 'model');
    assert.deepEqual(seen, [locator]);
    assert.equal(h.tr.calls[0].body.state, 'state:read from disk');

    const none = h.c.decide('secret-vs-fixture', { root: '/r', file: 'gone.js', line: 1 }, true);
    assert.equal(none.reason, 'not-asked');
    assert.equal(h.tr.calls.length, 1, 'no request for a locator that prepares to null');
  });
});

describe('decide(): on, unavailable', () => {
  test('9. a refused probe is unavailable:down, queues one global notice and the next call within the TTL does neither', () => {
    const h = mk({ decision: on(), routes: { 'GET /api/tags': { error: 'ECONNREFUSED' } }, useDefaultNotify: true });
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(r.value, false);
    assert.equal(r.source, 'heuristic');
    assert.equal(r.mode, 'on');
    assert.equal(h.tr.calls.length, 1);
    assert.equal(healthOf(h.dir).status, 'down');
    const first = noticesAt(h.home);
    assert.equal(first.length, 1);
    assert.equal(first[0].key, 'decision-unavailable');
    assert.equal(first[0].level, 'warn');
    assert.equal(first[0].source, 'decision');
    assert.equal(first[0].message, 'Local decision model clef at http://127.0.0.1:11434 is down; AOForge is using its rule-based checks. Run `aof-tools decision probe` to re-check.');
    const log = readLog(h.dir);
    assert.equal(log.length, 1);
    assert.equal(log[0].value, null);
    assert.equal(log[0].reason, 'unavailable:down');
    assert.equal(log[0].source, 'on');

    h.clock.t = T0 + 30000;
    const again = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(again.reason, 'unavailable:down');
    assert.equal(h.tr.calls.length, 1, 'cached health: no request');
    const second = noticesAt(h.home);
    assert.equal(second.length, 1);
    assert.equal(second[0].id, first[0].id, 'no new notice');
  });

  test('9b. a model that is not pulled is unavailable:missing and also notified', () => {
    const h = mk({ decision: on(), routes: { 'GET /api/tags': { status: 200, json: fx.tagsJson(['other:latest']) } } });
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:missing');
    assert.equal(healthOf(h.dir).status, 'missing');
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0].message, /is missing;/);
  });

  test('10. the notice is sent at most once per 6 hours', () => {
    const h = mk({ decision: on(), routes: { 'GET /api/tags': { error: 'ECONNREFUSED' } } });
    h.c.decide('routing', { text: 'a' }, false);
    assert.equal(h.notes.length, 1);
    h.clock.t = T0 + 3600000;
    assert.equal(h.c.decide('routing', { text: 'a' }, false).reason, 'unavailable:down');
    assert.equal(h.notes.length, 1, 'health expired and re-probed, but the notice is still quiet');
    assert.equal(h.tr.calls.length, 2, 'the expired record was probed again');
    h.clock.t = T0 + 7 * 3600000;
    h.c.decide('routing', { text: 'a' }, false);
    assert.equal(h.notes.length, 2);
    assert.deepEqual(h.notes[0], { ...h.notes[1] });
    assert.equal(h.notes[0].key, 'decision-unavailable');
  });

  test('10b. a notify that throws never changes the answer', () => {
    const h = mk({ decision: on(), routes: { 'GET /api/tags': { error: 'ECONNREFUSED' } }, deps: { notify: () => { throw new Error('disk full'); } } });
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:down');
  });

  test('10c. without a chosen HOME a test run never writes a notice', () => {
    const notices = require('./notices.cjs');
    const append = mock.method(notices, 'appendNotice', () => { throw new Error('the real home must not be written'); });
    const project = fx.makeProject({ decision: on() });
    const home = fx.makeHome();
    made.push(project, home);
    const c = client.createClient({
      planningDir: project.planningDir,
      env: { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home) },
      deps: { request: fx.fakeTransport({ 'GET /api/tags': { error: 'ECONNREFUSED' } }).request, lookup: () => fakeAdapter() },
    });
    assert.equal(c.decide('routing', { text: 'a' }, false).reason, 'unavailable:down');
    assert.equal(append.mock.callCount(), 0);
  });

  test('11. a cold model gives unavailable:cold and one warm-up job per two minutes', () => {
    const routes = { ...upRoutes(answerJson(0.9)), 'GET /api/ps': { status: 200, json: fx.psJson([]) } };
    const h = mk({ decision: on(), routes });
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:cold');
    assert.equal(r.value, false);
    assert.equal(h.tr.calls.some((c) => c.method === 'POST'), false, 'a hook never waits through a model load');
    assert.equal(healthOf(h.dir).status, 'cold');
    let warm = warmJobs(h.dir);
    assert.equal(warm.length, 1);
    assert.deepEqual(
      { kind: warm[0].kind, baseUrl: warm[0].baseUrl, model: warm[0].model, keepAlive: warm[0].keepAlive, created_at: warm[0].created_at },
      { kind: 'warm', baseUrl: BASE, model: 'clef', keepAlive: '30m', created_at: T0 },
    );
    assert.equal(h.spawns.length, 1);
    assert.equal(h.notes.length, 0, 'a cold model is warming, not an outage');
    assert.equal(readLog(h.dir)[0].reason, 'unavailable:cold');

    h.clock.t = T0 + 60000;
    assert.equal(h.c.decide('routing', { text: 'a' }, false).reason, 'unavailable:cold');
    assert.equal(warmJobs(h.dir).length, 1, 'no second warm job inside the guard');
    assert.equal(h.spawns.length, 1);

    h.clock.t = T0 + 130000;
    h.c.decide('routing', { text: 'a' }, false);
    warm = warmJobs(h.dir);
    assert.equal(warm.length, 2);
    assert.equal(h.spawns.length, 2);
  });

  test('12. a cold model with coldWaitMs waits through the load and answers', () => {
    const routes = { ...upRoutes(answerJson(0.9)), 'GET /api/ps': { status: 200, json: fx.psJson([]) } };
    const h = mk({ decision: on(), routes });
    const r = h.c.decide('routing', { text: 'a' }, false, { coldWaitMs: 60000 });
    assert.equal(r.source, 'model');
    assert.equal(r.value, true);
    const post = h.tr.calls.find((c) => c.method === 'POST');
    assert.equal(post.timeoutMs, 60000);
    assert.equal(healthOf(h.dir).status, 'up', 'an answer proves the model is loaded');
    assert.equal(warmJobs(h.dir).length, 0);
  });

  test('12b. a coldWaitMs below the timeout does not shorten it, and a warm model ignores coldWaitMs', () => {
    const routes = { ...upRoutes(answerJson(0.9)), 'GET /api/ps': { status: 200, json: fx.psJson([]) } };
    const cold = mk({ decision: on(), routes });
    cold.c.decide('routing', { text: 'a' }, false, { coldWaitMs: 1000 });
    assert.equal(cold.tr.calls.find((c) => c.method === 'POST').timeoutMs, 5000);
    const warm = mk({ decision: on(), routes: upRoutes(answerJson(0.9)) });
    warm.c.decide('routing', { text: 'a' }, false, { coldWaitMs: 60000 });
    assert.equal(warm.tr.calls.find((c) => c.method === 'POST').timeoutMs, 5000);
  });

  test('13. a POST that times out is reason timeout, marks the model cold and queues a warm-up', () => {
    const h = mk({ decision: on(), routes: upRoutes({ timedOut: true }) });
    store.writeHealth(h.dir, healthRec('up', T0));
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'timeout');
    assert.equal(r.value, false);
    assert.equal(r.source, 'heuristic');
    assert.equal(healthOf(h.dir).status, 'cold');
    assert.equal(warmJobs(h.dir).length, 1);
    assert.equal(h.spawns.length, 1);
    assert.equal(h.notes.length, 0);
    assert.equal(readLog(h.dir)[0].reason, 'timeout');
  });

  test('14. a POST answered 404 is unavailable:missing and marks the endpoint missing', () => {
    const h = mk({ decision: on(), routes: upRoutes({ status: 404, json: { error: 'page not found' } }) });
    store.writeHealth(h.dir, healthRec('up', T0));
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:missing');
    assert.equal(healthOf(h.dir).status, 'missing');
    assert.equal(healthOf(h.dir).error, 'no /v1/systemone');
    assert.equal(h.notes.length, 1);
  });

  test('14b. a connection error on the POST marks the model down and notifies', () => {
    const h = mk({ decision: on(), routes: upRoutes({ error: 'ECONNRESET' }) });
    store.writeHealth(h.dir, healthRec('up', T0));
    const r = h.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(healthOf(h.dir).status, 'down');
    assert.equal(h.notes.length, 1);
    h.clock.t = T0 + 5000;
    h.c.decide('routing', { text: 'a' }, false);
    assert.equal(h.tr.calls.filter((c) => c.method === 'POST').length, 1, 'down is cached: no second POST');
  });

  test('14c. the call stays inside timeoutMs plus one second when the probe is slow', () => {
    for (const [spentPerGet, expected] of [[2000, 2000], [2950, null]]) {
      const posts = [];
      let h = null;
      const request = (req) => {
        if (req.method === 'GET') {
          h.clock.t += spentPerGet;
          const json = new URL(req.url).pathname === '/api/tags' ? fx.tagsJson(['clef:latest']) : fx.psJson(['clef:latest']);
          return { ok: true, status: 200, json, error: null, timedOut: false, ms: spentPerGet };
        }
        posts.push(req.timeoutMs);
        return { ok: true, status: 200, json: fx.systemOneJson({ q: fx.nounAnswer(0.9) }), error: null, timedOut: false, ms: 10 };
      };
      h = mk({ decision: on(), deps: { request } });
      const r = h.c.decide('routing', { text: 'a' }, false);
      if (expected === null) {
        // 2 x 2950 ms of the 6000 ms budget is gone: under the 200 ms floor no request is sent
        assert.equal(posts.length, 0);
        assert.equal(r.reason, 'timeout');
        assert.equal(r.value, false);
      } else {
        assert.equal(posts.length, 1);
        assert.equal(posts[0], expected, 'timeoutMs 5000 + 1000 of slack - 4000 spent probing');
        assert.equal(r.source, 'model');
      }
    }
  });
});

describe('decide(): on, bad answers', () => {
  test('15. an answer without the question is malformed; a 200 that is not JSON is malformed', () => {
    const noQuestion = mk({ decision: on(), routes: upRoutes({ status: 200, json: fx.systemOneJson({ other: fx.nounAnswer(0.9) }) }) });
    store.writeHealth(noQuestion.dir, healthRec('up', T0));
    assert.equal(noQuestion.c.decide('routing', { text: 'a' }, false).reason, 'malformed');

    const notJson = mk({
      decision: on(),
      deps: { request: () => ({ ok: false, status: 200, json: null, error: 'response is not JSON', timedOut: false, ms: 4 }) },
    });
    store.writeHealth(notJson.dir, healthRec('up', T0));
    const r = notJson.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'malformed');
    assert.equal(r.value, false);
    assert.equal(healthOf(notJson.dir).status, 'up', 'a bad answer does not make the model unavailable');
    assert.equal(readLog(notJson.dir)[0].reason, 'malformed');
  });

  test('15b. an out-of-range probability, a null json and a null fromAnswers are malformed', () => {
    for (const post of [{ status: 200, json: fx.systemOneJson({ q: { type: 'noul', noul: 1.5 } }) }, { status: 200, json: null }]) {
      const h = mk({ decision: on(), routes: upRoutes(post) });
      store.writeHealth(h.dir, healthRec('up', T0));
      assert.equal(h.c.decide('routing', { text: 'a' }, false).reason, 'malformed');
    }
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.9)), adapter: fakeAdapter({ fromAnswers: () => null }) });
    store.writeHealth(h.dir, healthRec('up', T0));
    assert.equal(h.c.decide('routing', { text: 'a' }, false).reason, 'malformed');
  });

  test('15c. another HTTP error, a throwing transport and a throwing adapter are error', () => {
    const http500 = mk({ decision: on(), routes: upRoutes({ status: 500, json: { error: 'model runner has unexpectedly stopped' } }) });
    store.writeHealth(http500.dir, healthRec('up', T0));
    assert.equal(http500.c.decide('routing', { text: 'a' }, false).reason, 'error');
    assert.equal(healthOf(http500.dir).status, 'up');

    const throwing = mk({ decision: on(), deps: { request: () => { throw new Error('boom'); } } });
    store.writeHealth(throwing.dir, healthRec('up', T0));
    assert.equal(throwing.c.decide('routing', { text: 'a' }, false).reason, 'error');

    const badAdapter = mk({ decision: on(), routes: upRoutes(answerJson(0.9)), adapter: fakeAdapter({ state: () => { throw new Error('x'); } }) });
    store.writeHealth(badAdapter.dir, healthRec('up', T0));
    const r = badAdapter.c.decide('routing', { text: 'a' }, false);
    assert.equal(r.reason, 'error');
    assert.equal(r.value, false);
  });

  test('a question the System One port refuses is an error, not a request', () => {
    const h = mk({ decision: on(), routes: upRoutes(answerJson(0.9)), adapter: fakeAdapter({ questions: () => [] }) });
    store.writeHealth(h.dir, healthRec('up', T0));
    assert.equal(h.c.decide('routing', { text: 'a' }, false).reason, 'error');
    assert.equal(h.tr.calls.length, 0);
  });
});

describe('decide(): chunked adapters', () => {
  const SUMMARY = [
    '# Quick 1 Summary', '', '**A feature**', '', '## Accomplishments', '', '- built the thing', '',
    '## Task Evidence', '', '| Task | Verify | Status |', '|---|---|---|', '| 1 | `npm test` | PASS |', '',
  ].join('\n');
  const truths = ['t1', 't2', 't3', 't4', 't5', 't6'];
  const answersFor = (ps) => (req) => ({
    status: 200,
    json: fx.systemOneJson(Object.fromEntries(Object.keys(req.body.questions).map((k, i) => [k, fx.nounAnswer(ps[i])]))),
  });

  test('17. six truths are two POSTs and the values and probabilities are concatenated in order', () => {
    const chunkPs = [[0.9, 0.1, 0.8, 0.2], [0.7, 0.3]];
    let n = 0;
    const h = mk({
      decision: fx.enabledDecision({ useCases: { 'summary-evidence': 'on' } }),
      routes: upRoutes((req) => answersFor(chunkPs[n++])(req)),
      deps: { lookup: usecases.get },
    });
    store.writeHealth(h.dir, healthRec('up', T0));
    const heuristic = [true, true, true, true, true, true];
    const r = h.c.decide('summary-evidence', { summaryText: SUMMARY, truths }, heuristic);
    assert.equal(r.source, 'model');
    assert.deepEqual(r.value, [true, false, true, false, true, false]);
    assert.deepEqual(r.p, [0.9, 0.1, 0.8, 0.2, 0.7, 0.3]);
    const posts = h.tr.calls.filter((c) => c.method === 'POST');
    assert.equal(posts.length, 2);
    assert.deepEqual(Object.keys(posts[0].body.questions), ['c1', 'c2', 'c3', 'c4']);
    assert.deepEqual(Object.keys(posts[1].body.questions), ['c1', 'c2']);
    const log = readLog(h.dir);
    assert.equal(log.length, 1);
    assert.equal(log[0].agree, false);
    assert.deepEqual(log[0].value, r.value);
  });

  test('17b. when the second chunk fails the whole call returns the heuristic with that reason', () => {
    for (const [second, reason] of [[{ status: 500, json: { error: 'x' } }, 'error'], [{ timedOut: true }, 'timeout'], [{ status: 200, json: fx.systemOneJson({}) }, 'malformed']]) {
      let n = 0;
      const h = mk({
        decision: fx.enabledDecision({ useCases: { 'summary-evidence': 'on' } }),
        routes: upRoutes((req) => (n++ === 0 ? answersFor([0.9, 0.1, 0.8, 0.2])(req) : second)),
        deps: { lookup: usecases.get },
      });
      store.writeHealth(h.dir, healthRec('up', T0));
      const heuristic = [true, true, true, true, true, true];
      const r = h.c.decide('summary-evidence', { summaryText: SUMMARY, truths }, heuristic);
      assert.equal(r.reason, reason);
      assert.equal(r.source, 'heuristic');
      assert.deepEqual(r.value, heuristic);
      assert.equal(readLog(h.dir)[0].value, null);
    }
  });

  test('17c. four truths or fewer are one POST', () => {
    const h = mk({
      decision: fx.enabledDecision({ useCases: { 'summary-evidence': 'on' } }),
      routes: upRoutes(answersFor([0.9, 0.1, 0.8])),
      deps: { lookup: usecases.get },
    });
    store.writeHealth(h.dir, healthRec('up', T0));
    const r = h.c.decide('summary-evidence', { summaryText: SUMMARY, truths: ['a', 'b', 'c'] }, [true, true, true]);
    assert.deepEqual(r.value, [true, false, true]);
    assert.equal(h.tr.calls.filter((c) => c.method === 'POST').length, 1);
  });
});

describe('composition: the real transport, the real routing adapter', () => {
  test('21. a model answer from the fake-responses file reaches the call site as value quick', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: { routing: 'on' } }) });
    const home = fx.makeHome();
    const filesDir = fx.makeTempDir('decision-fake-');
    made.push(project, home, filesDir);
    const probs = { micro: 0.02, quick: 0.9, build: 0.03, debug: 0.01, plan: 0.01, verify: 0.01, status: 0.01, none: 0.01 };
    const responses = fx.writeFakeResponses(filesDir, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#skill': { status: 200, json: fx.systemOneJson({ skill: fx.choiceAnswer('quick', probs) }) },
    });
    const dir = fx.stateDirIn(home);
    const env = { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: dir, AOFORGE_DECISION_FAKE_RESPONSES: responses };
    const r = client.decideOnce(project.planningDir, 'routing', { prompt: 'please add a small script that lists todos', skillActive: false }, 'none', { env, home });
    assert.equal(r.value, 'quick');
    assert.equal(r.source, 'model');
    assert.equal(r.mode, 'on');
    assert.equal(r.reason, null);
    assert.equal(r.p, 0.9);
    assert.equal(healthOf(dir).status, 'up');
    const log = readLog(dir);
    assert.equal(log.length, 1);
    assert.equal(log[0].value, 'quick');
    assert.equal(log[0].agree, false);
  });

  test('21b. under a test with no fake responses the model is unreachable and the call falls back', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: { routing: 'on' } }) });
    const home = fx.makeHome();
    made.push(project, home);
    const env = { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home) };
    const r = client.decideOnce(project.planningDir, 'routing', { prompt: 'please add a small script', skillActive: false }, 'none', { env, home });
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(r.value, 'none');
    assert.equal(r.source, 'heuristic');
  });

  test('21c. a client whose env lacks NODE_TEST_CONTEXT still cannot reach the network from a test process', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: { routing: 'on' } }) });
    const home = fx.makeHome();
    made.push(project, home);
    const env = { AOFORGE_DECISION_STATE_DIR: fx.stateDirIn(home), PATH: process.env.PATH };
    const spawn = mock.method(childProcess, 'spawnSync', () => { throw new Error('the transport must not spawn a child under a test'); });
    const r = client.decideOnce(project.planningDir, 'routing', { prompt: 'please add a small script', skillActive: false }, 'none', { env, home, deps: { notify: () => {} } });
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(spawn.mock.callCount(), 0);
  });
});
