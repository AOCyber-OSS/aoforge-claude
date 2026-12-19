'use strict';

// Tests for decision-worker.cjs (quick 49, TRD 49-05): the detached process that answers shadow jobs and warm-ups.
// runJob and drain are called in-process with the fake transport and a temp state dir; the last tests spawn the real
// worker under NODE_TEST_CONTEXT, where the transport never connects (it serves a fake-responses file or refuses).

const { describe, test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const worker = require('./decision-worker.cjs');
const store = require('./decision-store.cjs');
const so = require('./decision-systemone.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const BASE = 'http://127.0.0.1:11434';

const made = [];
afterEach(() => {
  mock.restoreAll();
  fx.cleanup(...made.splice(0));
});

const QUESTION = { name: 'q', type: 'noul', instructions: 'Is this a test?', criteria: { false: 'No', true: 'Yes' } };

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

const healthRec = (status, atMs) => ({ status, base_url: BASE, model: 'clef', checked_at: new Date(atMs).toISOString(), ms: 3, error: null });
const healthOf = (dir) => store.readHealth(dir, { baseUrl: BASE, model: 'clef' });
const shadowJob = (over = {}) => ({
  kind: 'shadow', use_case: 'routing', input: { text: 'hello' }, heuristic: false,
  baseUrl: BASE, model: 'clef', keepAlive: '30m', timeoutMs: 5000, created_at: T0, ...over,
});
const warmJob = (over = {}) => ({ kind: 'warm', baseUrl: BASE, model: 'clef', keepAlive: '30m', timeoutMs: 5000, created_at: T0, ...over });

/** mk({routes, adapter, deps}) -> {dir, home, tr, clock, notes, deps}: deps is what runJob and drain take. */
function mk(o = {}) {
  const home = fx.makeHome();
  made.push(home);
  const dir = fx.stateDirIn(home);
  const clock = { t: o.t === undefined ? T0 : o.t };
  const tr = fx.fakeTransport(o.routes || {});
  const notes = [];
  const adapter = o.adapter === undefined ? fakeAdapter() : o.adapter;
  const deps = {
    dir,
    request: tr.request,
    lookup: () => adapter,
    now: () => clock.t,
    notify: (n) => notes.push(n),
    ...(o.deps || {}),
  };
  return { dir, home, tr, clock, notes, deps };
}

describe('constants', () => {
  test('the worker limits are the contract values', () => {
    assert.equal(worker.MAX_JOBS_PER_RUN, 20);
    assert.equal(worker.WARM_TIMEOUT_MS, 120000);
    assert.equal(typeof worker.runJob, 'function');
    assert.equal(typeof worker.drain, 'function');
  });
});

describe('runJob: shadow', () => {
  test('22. a shadow job with an up model appends model vs heuristic and writes health', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    const r = worker.runJob(shadowJob(), w.deps);
    assert.equal(r.reason, null);
    assert.deepEqual(w.tr.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /api/tags', 'GET /api/ps', 'POST /v1/systemone']);
    assert.equal(healthOf(w.dir).status, 'up');
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 1);
    assert.deepEqual(
      { use_case: log[0].use_case, mode: log[0].mode, source: log[0].source, model: log[0].model, heuristic: log[0].heuristic, value: log[0].value, p: log[0].p, agree: log[0].agree, reason: log[0].reason, excerpt: log[0].excerpt },
      { use_case: 'routing', mode: 'shadow', source: 'shadow', model: 'clef', heuristic: false, value: true, p: 0.9, agree: false, reason: null, excerpt: 'hello' },
    );
    assert.equal(typeof log[0].ms, 'number');
    assert.deepEqual(w.tr.calls[2].body, so.buildRequest('clef', 'state:hello', [QUESTION], { keepAlive: '30m' }));
    assert.equal(w.tr.calls[2].timeoutMs, 5000);
  });

  test('22b. with fresh up health the worker sends only the POST', () => {
    const w = mk({ routes: upRoutes(answerJson(0.2)) });
    store.writeHealth(w.dir, healthRec('up', T0 - 1000));
    worker.runJob(shadowJob({ heuristic: false }), w.deps);
    assert.deepEqual(w.tr.calls.map((c) => c.method), ['POST']);
    assert.equal(store.readRecords(w.dir, {})[0].agree, true);
  });

  test('22c. the default adapter lookup finds the real adapter of the use case', () => {
    const probs = { micro: 0.02, quick: 0.9, build: 0.03, debug: 0.01, plan: 0.01, verify: 0.01, status: 0.01, none: 0.01 };
    const w = mk({ routes: upRoutes({ status: 200, json: fx.systemOneJson({ skill: fx.choiceAnswer('quick', probs) }) }), deps: { lookup: undefined } });
    const job = shadowJob({ input: { prompt: 'add a small script', skillActive: false }, heuristic: 'none' });
    worker.runJob(job, w.deps);
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].value, 'quick');
    assert.equal(log[0].heuristic, 'none');
    assert.equal(log[0].agree, false);
    assert.equal(log[0].excerpt, 'add a small script');
  });

  test('23. fresh down health records unavailable:down and sends nothing', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('down', T0 - 5000));
    const r = worker.runJob(shadowJob(), w.deps);
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(w.tr.calls.length, 0);
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].reason, 'unavailable:down');
    assert.equal(log[0].value, null);
    assert.equal(log[0].source, 'shadow');
  });

  test('23b. a refused probe writes health down and one notice, and the quiet rule holds', () => {
    const w = mk({ routes: { 'GET /api/tags': { error: 'ECONNREFUSED' } } });
    const r = worker.runJob(shadowJob(), w.deps);
    assert.equal(r.reason, 'unavailable:down');
    assert.equal(healthOf(w.dir).status, 'down');
    assert.equal(w.notes.length, 1);
    assert.equal(w.notes[0].key, 'decision-unavailable');
    assert.equal(w.notes[0].level, 'warn');
    w.clock.t = T0 + 120000; // the down record expired; the worker probes again, the notice stays quiet
    worker.runJob(shadowJob({ created_at: w.clock.t }), w.deps);
    assert.equal(w.notes.length, 1);
    assert.equal(w.tr.calls.length, 2);
  });

  test('23c. with a chosen HOME the notice lands in the global notices file', () => {
    const w = mk({ routes: { 'GET /api/tags': { error: 'ECONNREFUSED' } } });
    delete w.deps.notify;
    w.deps.home = w.home;
    worker.runJob(shadowJob(), w.deps);
    const file = path.join(w.home, '.claude', 'aoforge', '.aoforge-notices.json');
    const notices = JSON.parse(fs.readFileSync(file, 'utf8')).notices;
    assert.equal(notices.length, 1);
    assert.equal(notices[0].key, 'decision-unavailable');
    assert.match(notices[0].message, /^Local decision model clef at http:\/\/127\.0\.0\.1:11434 is down;/);
  });

  test('23d. a cold model is waited for: the POST gets the long timeout and the answer is recorded', () => {
    const w = mk({ routes: { ...upRoutes(answerJson(0.9)), 'GET /api/ps': { status: 200, json: fx.psJson([]) } } });
    worker.runJob(shadowJob(), w.deps);
    const post = w.tr.calls.find((c) => c.method === 'POST');
    assert.equal(post.timeoutMs, worker.WARM_TIMEOUT_MS);
    assert.equal(store.readRecords(w.dir, {})[0].value, true);
    assert.equal(healthOf(w.dir).status, 'up');
    assert.equal(store.listJobs(w.dir).length, 0, 'the worker never queues a warm-up of its own');
  });

  test('23e. a POST failure is recorded with its reason', () => {
    const w = mk({ routes: upRoutes({ timedOut: true }) });
    store.writeHealth(w.dir, healthRec('up', T0));
    assert.equal(worker.runJob(shadowJob(), w.deps).reason, 'timeout');
    assert.equal(store.readRecords(w.dir, {})[0].reason, 'timeout');
    assert.equal(healthOf(w.dir).status, 'cold');
    assert.equal(store.listJobs(w.dir).length, 0);
  });

  test('26. a deferPrepare job is prepared in the worker; a prepare that gives null is not-asked', () => {
    const seen = [];
    const adapter = fakeAdapter({
      deferPrepare: true,
      prepare: (locator) => { seen.push(locator); return locator.file === 'gone.js' ? null : { text: 'read from disk' }; },
      logExcerpt: (input) => `${input.file || input.path || 'x'}:${input.line || ''}`,
    });
    const w = mk({ routes: upRoutes(answerJson(0.9)), adapter });
    store.writeHealth(w.dir, healthRec('up', T0));
    const locator = { root: '/r', file: 'a.js', line: 4 };
    worker.runJob(shadowJob({ use_case: 'secret-vs-fixture', input: locator, heuristic: true }), w.deps);
    assert.deepEqual(seen, [locator]);
    assert.equal(w.tr.calls[0].body.state, 'state:read from disk');
    assert.equal(store.readRecords(w.dir, {})[0].value, true);

    const gone = { root: '/r', file: 'gone.js', line: 1 };
    const r = worker.runJob(shadowJob({ use_case: 'secret-vs-fixture', input: gone, heuristic: true }), w.deps);
    assert.equal(r.reason, 'not-asked');
    assert.equal(w.tr.calls.length, 1, 'no POST for an input that prepares to null');
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 2);
    assert.equal(log[1].reason, 'not-asked');
    assert.equal(log[1].value, null);
  });

  test('28. a shadow job holds the input the client already prepared: the worker does not prepare it again (no-progress)', () => {
    const calls = [
      { tool: 'Bash', args: { command: 'make test' }, result: 'exit 1' },
      { tool: 'Bash', args: { command: 'make test' }, result: 'exit 1' },
      { tool: 'Bash', args: { command: 'make test' }, result: '(about to run)' },
    ];
    const w = mk({ routes: upRoutes({ status: 200, json: fx.systemOneJson({ stuck: fx.nounAnswer(0.9) }) }), deps: { lookup: undefined } });
    store.writeHealth(w.dir, healthRec('up', T0));
    const r = worker.runJob(shadowJob({ use_case: 'no-progress', input: { calls }, heuristic: true }), w.deps);
    assert.equal(r.reason, null, 'prepare reads a transcript path the prepared input no longer has: it must not run again');
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].value, true);
    assert.equal(log[0].reason, null);
  });

  test('28b. a non-deferred adapter is not prepared in the worker, only a deferPrepare one', () => {
    const seen = [];
    const adapter = fakeAdapter({ prepare: (raw) => { seen.push(raw); return null; } });
    const w = mk({ routes: upRoutes(answerJson(0.9)), adapter });
    store.writeHealth(w.dir, healthRec('up', T0));
    const r = worker.runJob(shadowJob({ input: { text: 'already prepared' } }), w.deps);
    assert.equal(r.reason, null);
    assert.deepEqual(seen, []);
    assert.equal(w.tr.calls[0].body.state, 'state:already prepared');
  });

  test('a shouldAsk that says no after prepare is not-asked', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)), adapter: fakeAdapter({ shouldAsk: () => false }) });
    assert.equal(worker.runJob(shadowJob(), w.deps).reason, 'not-asked');
    assert.equal(w.tr.calls.length, 0);
  });

  test('a job it cannot run is recorded as error and never throws', () => {
    const cases = [
      shadowJob({ baseUrl: 'http://192.0.2.5:11434' }),
      shadowJob({ baseUrl: 'http://127.0.0.1:8080' }),
      shadowJob({ model: undefined }),
      shadowJob({ use_case: 'not-a-use-case' }),
      { kind: 'nonsense' },
      null,
      'a string',
    ];
    for (const job of cases) {
      const w = mk({ routes: upRoutes(answerJson(0.9)), deps: { lookup: undefined } });
      let r;
      assert.doesNotThrow(() => { r = worker.runJob(job, w.deps); });
      assert.equal(r.reason, 'error', JSON.stringify(job));
      assert.equal(w.tr.calls.length, 0, 'nothing is sent for a job that cannot run');
    }
  });

  test('a job timeout beyond the cap is cut to the warm-up limit', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('up', T0));
    worker.runJob(shadowJob({ timeoutMs: 99999999 }), w.deps);
    assert.equal(w.tr.calls[0].timeoutMs, worker.WARM_TIMEOUT_MS);
  });
});

describe('runJob: warm', () => {
  test('24. a warm job sends one request with the long timeout and writes health up', () => {
    const w = mk({ routes: { 'POST /v1/systemone': { status: 200, json: fx.systemOneJson({ warm: fx.nounAnswer(0.5) }) } } });
    store.writeHealth(w.dir, healthRec('cold', T0 - 1000));
    const r = worker.runJob(warmJob(), w.deps);
    assert.equal(r.reason, null);
    assert.equal(w.tr.calls.length, 1);
    const call = w.tr.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, `${BASE}/v1/systemone`);
    assert.equal(call.timeoutMs, 120000);
    assert.equal(call.body.keep_alive, '30m');
    assert.equal(call.body.model, 'clef');
    assert.equal(call.body.state, 'warm-up');
    assert.deepEqual(Object.keys(call.body.questions), ['warm']);
    assert.equal(call.body.questions.warm.instructions, 'Is this a warm-up request?');
    assert.equal(healthOf(w.dir).status, 'up');
    assert.equal(store.readRecords(w.dir, {}).length, 0, 'a warm-up is not a decision');
  });

  test('24b. a warm job that finds the endpoint down or missing records that in the health cache', () => {
    const down = mk({ routes: { 'POST /v1/systemone': { error: 'ECONNREFUSED' } } });
    assert.equal(worker.runJob(warmJob(), down.deps).reason, 'unavailable:down');
    assert.equal(healthOf(down.dir).status, 'down');
    assert.equal(down.notes.length, 1);

    const missing = mk({ routes: { 'POST /v1/systemone': { status: 404, json: { error: 'x' } } } });
    assert.equal(worker.runJob(warmJob(), missing.deps).reason, 'unavailable:missing');
    assert.equal(healthOf(missing.dir).status, 'missing');
  });

  test('24c. a warm job that times out leaves the model cold and queues nothing', () => {
    const w = mk({ routes: { 'POST /v1/systemone': { timedOut: true } } });
    assert.equal(worker.runJob(warmJob(), w.deps).reason, 'timeout');
    assert.equal(healthOf(w.dir).status, 'cold');
    assert.equal(store.listJobs(w.dir).length, 0);
  });
});

describe('drain', () => {
  function writeShadowJobs(dir, n, over = (i) => ({})) {
    for (let i = 0; i < n; i += 1) store.writeJob(dir, shadowJob({ input: { text: `job-${i}` }, ...over(i) }));
  }

  test('25. drain takes at most 20 jobs oldest first and brackets the run with markRunning and clearRunning', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('up', T0));
    writeShadowJobs(w.dir, 25);
    const order = [];
    const spy = {
      ...store,
      markRunning: (d, pid, t) => { order.push(`mark:${pid === process.pid}`); return store.markRunning(d, pid, t); },
      clearRunning: (d, pid) => { order.push('clear'); return store.clearRunning(d, pid); },
    };
    const r = worker.drain(w.dir, { ...w.deps, store: spy });
    assert.equal(r.ran, 20);
    const posts = w.tr.calls.filter((c) => c.method === 'POST');
    assert.equal(posts.length, 20);
    assert.deepEqual(posts.map((c) => c.body.state), Array.from({ length: 20 }, (_, i) => `state:job-${i}`));
    assert.equal(store.listJobs(w.dir).length, 5, 'the rest waits for the next worker');
    assert.equal(order[0], 'mark:true');
    assert.equal(order[order.length - 1], 'clear');
    assert.equal(store.runningCount(w.dir, T0), 0);
    assert.equal(store.readRecords(w.dir, {}).length, 20);
  });

  test('25b. a job older than ten minutes is dropped with a dropped-stale record and is not asked', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('up', T0));
    store.writeJob(w.dir, shadowJob({ input: { text: 'old' }, created_at: T0 - 11 * 60000 }));
    store.writeJob(w.dir, shadowJob({ input: { text: 'new' } }));
    store.writeJob(w.dir, warmJob({ created_at: T0 - 30 * 60000 }));
    const r = worker.drain(w.dir, w.deps);
    assert.equal(r.ran, 1);
    assert.equal(r.dropped, 2);
    assert.deepEqual(w.tr.calls.map((c) => c.body.state), ['state:new']);
    const log = store.readRecords(w.dir, {});
    assert.equal(log.length, 2);
    const stale = log.find((x) => x.reason === 'dropped-stale');
    assert.equal(stale.use_case, 'routing');
    assert.equal(stale.value, null);
    assert.equal(store.listJobs(w.dir).length, 0);
  });

  test('25c. a job with no created_at counts as stale; one that cannot be parsed is skipped', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('up', T0));
    const noTime = shadowJob();
    delete noTime.created_at;
    store.writeJob(w.dir, noTime);
    fs.mkdirSync(path.join(w.dir, 'jobs'), { recursive: true });
    fs.writeFileSync(path.join(w.dir, 'jobs', `${Date.now()}-1-0000.json`), 'not json', 'utf8');
    const r = worker.drain(w.dir, w.deps);
    assert.equal(r.ran, 0);
    assert.equal(w.tr.calls.length, 0);
    assert.equal(store.readRecords(w.dir, {})[0].reason, 'dropped-stale');
  });

  test('25d. one job that throws does not stop the others, and the slot is cleared', () => {
    let n = 0;
    const adapter = fakeAdapter({ state: (input) => { n += 1; if (n === 1) throw new Error('first job breaks'); return `state:${input.text}`; } });
    const w = mk({ routes: upRoutes(answerJson(0.9)), adapter });
    store.writeHealth(w.dir, healthRec('up', T0));
    writeShadowJobs(w.dir, 3);
    const r = worker.drain(w.dir, w.deps);
    assert.equal(r.ran, 3);
    assert.equal(store.readRecords(w.dir, {}).length, 3);
    assert.equal(store.runningCount(w.dir, T0), 0);
  });

  test('25f. a job queued while the worker runs is taken in the same run, not left until a later hook call', () => {
    const w = mk({ routes: upRoutes(answerJson(0.9)) });
    store.writeHealth(w.dir, healthRec('up', T0));
    writeShadowJobs(w.dir, 1);
    const inner = w.deps.request;
    let late = false;
    w.deps.request = (req) => {
      if (!late && req.method === 'POST') {
        late = true;
        store.writeJob(w.dir, shadowJob({ input: { text: 'late' } })); // queued after the worker listed its jobs
      }
      return inner(req);
    };
    const r = worker.drain(w.dir, w.deps);
    assert.equal(r.ran, 2);
    assert.equal(store.listJobs(w.dir).length, 0);
    assert.equal(store.readRecords(w.dir, {}).length, 2);
  });

  test('25e. an empty or missing state dir drains to nothing', () => {
    const w = mk({});
    assert.deepEqual(worker.drain(w.dir, w.deps), { ran: 0, dropped: 0 });
    assert.deepEqual(worker.drain(path.join(w.dir, 'nope'), w.deps), { ran: 0, dropped: 0 });
    assert.equal(w.tr.calls.length, 0);
  });
});

describe('the worker process', () => {
  const WORKER = path.join(__dirname, 'decision-worker.cjs');

  function run(dir, extraEnv = {}) {
    const t0 = Date.now();
    const out = childProcess.spawnSync(process.execPath, [WORKER, dir], {
      encoding: 'utf8',
      timeout: 10000,
      env: { PATH: process.env.PATH, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: dir, ...extraEnv },
    });
    return { out, ms: Date.now() - t0 };
  }

  test('27. with an empty jobs dir it exits 0 within two seconds', () => {
    const dir = fx.makeTempDir('decision-worker-');
    made.push(dir);
    fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
    const { out, ms } = run(dir);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(ms < 2000, `took ${ms} ms`);
    assert.equal(store.runningCount(dir, Date.now()), 0, 'the slot is gone');
  });

  test('27b. with no state dir argument and nothing queued it still exits 0', () => {
    const dir = fx.makeTempDir('decision-worker-');
    made.push(dir);
    const out = childProcess.spawnSync(process.execPath, [WORKER], {
      encoding: 'utf8',
      timeout: 10000,
      env: { PATH: process.env.PATH, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: dir },
    });
    assert.equal(out.status, 0, out.stderr);
  });

  test('27c. under a test the worker never connects: a queued shadow job is recorded as unavailable', () => {
    const dir = fx.makeTempDir('decision-worker-');
    made.push(dir);
    store.writeJob(dir, shadowJob({ use_case: 'routing', input: { prompt: 'add a small script', skillActive: false }, heuristic: 'none', created_at: Date.now() }));
    const { out } = run(dir);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(store.listJobs(dir).length, 0);
    const log = store.readRecords(dir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].reason, 'unavailable:down');
    assert.equal(log[0].use_case, 'routing');
  });

  test('27d. the worker answers from a fake-responses file with the real transport and adapter', () => {
    const dir = fx.makeTempDir('decision-worker-');
    const filesDir = fx.makeTempDir('decision-fake-');
    made.push(dir, filesDir);
    const probs = { micro: 0.02, quick: 0.9, build: 0.03, debug: 0.01, plan: 0.01, verify: 0.01, status: 0.01, none: 0.01 };
    const responses = fx.writeFakeResponses(filesDir, {
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
      'POST /v1/systemone#skill': { status: 200, json: fx.systemOneJson({ skill: fx.choiceAnswer('quick', probs) }) },
    });
    store.writeJob(dir, shadowJob({ use_case: 'routing', input: { prompt: 'add a small script', skillActive: false }, heuristic: 'none', created_at: Date.now() }));
    const { out } = run(dir, { AOFORGE_DECISION_FAKE_RESPONSES: responses });
    assert.equal(out.status, 0, out.stderr);
    const log = store.readRecords(dir, {});
    assert.equal(log.length, 1);
    assert.equal(log[0].value, 'quick');
    assert.equal(log[0].source, 'shadow');
    assert.equal(log[0].agree, false);
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }).status, 'up');
  });
});
