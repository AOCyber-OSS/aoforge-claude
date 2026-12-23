'use strict';
// Objective 85, TRD 85-08 (GW-05, GW-06): runBatch executes a PR's model calls grouped by host and model, each host's
// groups under one hold of that host's lock, hosts side by side. The proof runs the real gateway (model-gateway.cjs)
// over the fake transport, a fake clock and a fake sleep with a fresh lock directory, so nothing here opens a
// connection or waits on a timer. Builders this file needs beyond the shared fixtures are hand-built below.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { runBatch, countSwaps } = require('./gateway-batch.cjs');
const { createGateway } = require('../model-gateway.cjs');
const { loadModelSchema } = require('./gateway-schema.cjs');
const fx = require('./__fixtures__/gateway-fixtures.cjs');
const lockFx = require('./__fixtures__/host-lock-fixtures.cjs');

const REVIEW = fx.FIXTURE_URLS.review;
const UI = fx.FIXTURE_URLS.ui;

const REVIEW_MODELS = ['reviewer-model', 'refuter-model'];
const UI_MODELS = ['ui-model', 'grounding-model'];

const UI_DOWN = 'host ui (AOFORGE_LLM_UI_URL): ';

const CHAT_REVIEW = `POST ${REVIEW}/v1/chat/completions`;
const CHAT_UI = `POST ${UI}/v1/chat/completions`;

const SCHEMA = loadModelSchema('refuter-verdict');
const VERDICT = { decision: 'keep', reason: 'real bug', confidence: 0.7 };

// What one answer costs, by model: how long it takes on the fake clock and the usage the server reports.
const MODEL_MS = { 'reviewer-model': 4000, 'refuter-model': 2000, 'ui-model': 1000, 'grounding-model': 1500 };
const MODEL_USAGE = {
  'reviewer-model': [1200, 150],
  'refuter-model': [900, 60],
  'ui-model': [400, 40],
  'grounding-model': [300, 20],
};

// ---------------------------------------------------------------------------------------------------------------
// Builders.

/** The nine calls of one PR (host-lock-fixtures multiModelPrCalls) as ask requests; the host and model are the gateway's. */
function prAskCalls() {
  return lockFx.multiModelPrCalls().map(({ id, role }) => ({
    id,
    role,
    messages: [{ role: 'user', content: `hunk ${id}` }],
    schema: SCHEMA,
    schemaName: 'refuter_verdict',
  }));
}

/**
 * Virtual time for calls that overlap. Two hosts run side by side, so a route that simply advanced the shared clock
 * would stretch every call in flight on the other host. wait(ms) registers a timer instead; once every chain is blocked
 * (a setImmediate after the microtasks drain) the earliest timer fires and the clock moves to it, so a call's wall time
 * is exactly its own duration whatever else is running.
 */
function virtualTime(clock) {
  const timers = [];
  let armed = false;
  function drain() {
    armed = false;
    if (timers.length === 0) return;
    const at = Math.min(...timers.map((timer) => timer.at));
    const due = timers.filter((timer) => timer.at === at);
    for (const timer of due) timers.splice(timers.indexOf(timer), 1);
    if (at > clock.now()) clock.advance(at - clock.now());
    for (const timer of due) timer.resolve();
    arm();
  }
  function arm() {
    if (armed || timers.length === 0) return;
    armed = true;
    setImmediate(drain);
  }
  return {
    wait(ms) {
      return new Promise((resolve) => {
        timers.push({ at: clock.now() + ms, resolve });
        arm();
      });
    },
  };
}

/** A chat route that answers every POST with a valid verdict and usage, after the model's own time on `time`. */
function verdictAnswer(time) {
  return async (req) => {
    const model = req.body.model;
    await time.wait(MODEL_MS[model]);
    const [prompt, completion] = MODEL_USAGE[model];
    return fx.ok(fx.chatJson(VERDICT, { usage: fx.usage(prompt, completion) }));
  };
}

/** The model of each chat POST the transport received for `host`, in the order they were issued. */
function postedModels(transport, host) {
  return transport.calls
    .filter((call) => call.method === 'POST' && call.url.startsWith(fx.FIXTURE_URLS[host]))
    .map((call) => call.body.model);
}

/** Lets the event loop run, so every waiter that can make progress has. */
async function ticks(n = 12) {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
}

// ---------------------------------------------------------------------------------------------------------------
// Test world: a gateway on the fake transport, one clock and sleep, and a lock directory removed afterwards.

const lockDirs = [];
afterEach(() => {
  while (lockDirs.length) lockFx.cleanup(lockDirs.pop());
});

function newLockDir() {
  const dir = lockFx.makeLockDir();
  lockDirs.push(dir);
  return dir;
}

function modelRoutes() {
  return {
    [`GET ${REVIEW}/v1/models`]: fx.ok(fx.modelsList(REVIEW_MODELS)),
    [`GET ${UI}/v1/models`]: fx.ok(fx.modelsList(UI_MODELS)),
  };
}

/**
 * A gateway wired to the fake transport. Both chat routes answer with `verdictAnswer`; `options.routes` (an object, or a
 * function of that answer) overrides routes; `options.gateway` overrides createGateway options.
 */
function world(options = {}) {
  const clock = options.clock || lockFx.fakeClock();
  const sleep = options.sleep || lockFx.fakeSleep(clock);
  const lockDir = options.lockDir || newLockDir();
  const time = virtualTime(clock);
  const answer = verdictAnswer(time);
  const extra = typeof options.routes === 'function' ? options.routes(answer) : options.routes || {};
  const transport = fx.fakeTransport({
    ...modelRoutes(),
    [CHAT_REVIEW]: answer,
    [CHAT_UI]: answer,
    ...extra,
  });
  const gateway = createGateway({
    config: fx.reviewConfig(),
    env: options.env || fx.gatewayEnv(),
    transport,
    now: clock.now,
    sleep,
    lockDir,
    ...(options.gateway || {}),
  });
  return { gateway, transport, clock, sleep, lockDir, time, answer };
}

/** Everything a result, a report or a summary text could leak: the planted key and every fixture endpoint. */
function leaks(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const needles = [fx.PLANTED_KEY, ...Object.values(fx.FIXTURE_URLS), '192.0.2.'];
  return needles.filter((needle) => text.includes(needle));
}

const holds = (req, id) => JSON.stringify(req.body.messages).includes(`hunk ${id}`);

// ---------------------------------------------------------------------------------------------------------------
// 1, 6-10, 13-18. runBatch: grouped execution under each host's lock.

describe('runBatch', () => {
  test('1. a PR of nine calls returns nine results in input order, each ok with its verdict', async () => {
    const { gateway } = world();
    const calls = prAskCalls();
    const results = await runBatch(gateway, calls);
    assert.equal(results.length, 9);
    assert.deepEqual(results.map((r) => r.id), calls.map((c) => c.id));
    for (const result of results) {
      assert.equal(result.status, 'ok', `${result.id}: ${JSON.stringify(result)}`);
      assert.deepEqual(result.value, VERDICT);
      assert.equal(result.attempts, 1);
    }
    assert.deepEqual(
      results.map((r) => [r.role, r.host, r.model]),
      [
        ['reviewer', 'review', 'reviewer-model'],
        ['triage', 'ui', 'ui-model'],
        ['refuter', 'review', 'refuter-model'],
        ['reviewer', 'review', 'reviewer-model'],
        ['grounding', 'ui', 'grounding-model'],
        ['refuter', 'review', 'refuter-model'],
        ['reviewer', 'review', 'reviewer-model'],
        ['ui-loop', 'ui', 'ui-model'],
        ['refuter', 'review', 'refuter-model'],
      ],
    );
  });

  test('6. the hosts run side by side: the first ui POST is issued before the last review POST, and the batch takes the slower host\'s time', async () => {
    const { gateway, transport, clock } = world();
    const started = clock.now();
    await runBatch(gateway, prAskCalls());
    const order = transport.calls.filter((call) => call.method === 'POST').map((call) => (call.url.startsWith(REVIEW) ? 'review' : 'ui'));
    assert.ok(order.indexOf('ui') < order.lastIndexOf('review'), order.join(' '));
    // review: three reviewer calls (4 s) and three refuter calls (2 s); ui: 1 s + 1 s + 1.5 s. Run one after the other
    // the batch would take 21.5 s; side by side it takes the review host's 18 s.
    assert.equal(clock.now() - started, 18000);
  });

  test('7. an unreachable ui host skips its calls with the ui reason; the review calls are ok and no chat POST reaches ui', async () => {
    const { gateway, transport } = world({ routes: { [`GET ${UI}/v1/models`]: fx.unreachable() } });
    const results = await runBatch(gateway, prAskCalls());
    const reason = `${UI_DOWN}unreachable (ECONNREFUSED)`;
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    assert.deepEqual(byId.t1, { id: 't1', status: 'skipped', role: 'triage', host: 'ui', reason });
    assert.deepEqual(byId.g1, { id: 'g1', status: 'skipped', role: 'grounding', host: 'ui', reason });
    assert.deepEqual(byId.u1, { id: 'u1', status: 'skipped', role: 'ui-loop', host: 'ui', reason });
    const reviewIds = ['h1-review', 'h1-refute', 'h2-review', 'h2-refute', 'h3-review', 'h3-refute'];
    for (const id of reviewIds) assert.equal(byId[id].status, 'ok', id);
    assert.deepEqual(postedModels(transport, 'ui'), []);
    assert.equal(postedModels(transport, 'review').length, 6);
    assert.deepEqual(results.map((r) => r.id), prAskCalls().map((c) => c.id));
  });

  test('8. a foreign live lock on host review skips its six calls with the busy reason while the ui calls run', async () => {
    const clock = lockFx.fakeClock();
    const lockDir = newLockDir();
    lockFx.writeLockRecord(lockDir, 'review', {
      token: 'foreign-token',
      owner: 'another-run',
      pid: 1,
      host: 'review',
      acquired_at: clock.now(),
      expires_at: clock.now() + 600000,
    });
    const { gateway, transport } = world({ clock, lockDir, gateway: { lock: { pollMs: 500, acquireTimeoutMs: 2000 } } });
    const results = await runBatch(gateway, prAskCalls());
    const busy = 'host review busy: lock not acquired within 2 s';
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    for (const id of ['h1-review', 'h1-refute', 'h2-review', 'h2-refute', 'h3-review', 'h3-refute']) {
      assert.equal(byId[id].status, 'skipped', id);
      assert.equal(byId[id].host, 'review');
      assert.equal(byId[id].reason, busy);
    }
    assert.equal(byId['h1-review'].role, 'reviewer');
    assert.equal(byId['h1-refute'].role, 'refuter');
    for (const id of ['t1', 'g1', 'u1']) assert.equal(byId[id].status, 'ok', id);
    assert.deepEqual(postedModels(transport, 'review'), []);
    assert.equal(postedModels(transport, 'ui').length, 3);
    assert.ok(gateway.report().hosts.review.lock_wait_ms >= 2000);
  });

  test('9. one call answered malformed twice is an error of its own; the rest of its group is ok and the model stays loaded', async () => {
    const { gateway, transport } = world({
      routes: (answer) => ({
        [CHAT_REVIEW]: (req, index) => (holds(req, 'h2-review') ? fx.ok(fx.chatText('I cannot answer that.')) : answer(req, index)),
      }),
    });
    const results = await runBatch(gateway, prAskCalls());
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    assert.equal(byId['h2-review'].status, 'error');
    assert.equal(byId['h2-review'].kind, 'malformed');
    assert.equal(byId['h2-review'].attempts, 2);
    assert.equal(byId['h2-review'].id, 'h2-review');
    for (const id of ['h1-review', 'h3-review', 'h1-refute', 'h2-refute', 'h3-refute']) assert.equal(byId[id].status, 'ok', id);
    assert.equal(results.filter((r) => r.status === 'ok').length, 8);
    // the retry is one more reviewer POST inside the same group: four reviewer posts, then three refuter posts
    assert.deepEqual(postedModels(transport, 'review'), [...Array(4).fill('reviewer-model'), ...Array(3).fill('refuter-model')]);
  });

  test('10. a non-array calls, a duplicate, missing or empty id, a non-object call or a call with no role is a TypeError before any request', async () => {
    const { gateway, transport } = world();
    const call = (id) => ({ id, role: 'reviewer', messages: [{ role: 'user', content: 'hunk' }], schema: SCHEMA, schemaName: 'refuter_verdict' });
    const bad = [
      ['calls is not an array', undefined, /calls must be an array/],
      ['calls is null', null, /calls must be an array/],
      ['calls is a string', 'h1', /calls must be an array/],
      ['a duplicate id', [call('a'), call('b'), call('a')], /duplicate id "a"/],
      ['a missing id', [call('a'), { role: 'reviewer', messages: [] }], /call #1 needs an id/],
      ['an empty id', [call('')], /call #0 needs an id/],
      ['a numeric id', [call(7)], /call #0 needs an id/],
      ['a null call', [call('a'), null], /call #1 is not an object/],
      ['a missing role', [{ id: 'a', messages: [] }], /call "a" needs a role/],
    ];
    for (const [name, calls, pattern] of bad) {
      await assert.rejects(() => runBatch(gateway, calls), (err) => err instanceof TypeError && pattern.test(err.message), name);
    }
    await assert.rejects(() => runBatch(null, []), (err) => err instanceof TypeError && /gateway/.test(err.message));
    await assert.rejects(() => runBatch({ ask() {} }, []), (err) => err instanceof TypeError && /preflight/.test(err.message));
    assert.equal(transport.calls.length, 0);
  });

  test('13. a call that throws is an internal error of its own, its reason carries nothing it threw, and its group goes on', async () => {
    const { gateway } = world();
    const spied = {
      ...gateway,
      ask: (request) => {
        if (JSON.stringify(request.messages).includes('hunk h2-review')) throw new Error(`boom ${fx.PLANTED_KEY} ${REVIEW}`);
        return gateway.ask(request);
      },
    };
    const results = await runBatch(spied, prAskCalls());
    const failed = results.find((r) => r.id === 'h2-review');
    assert.equal(failed.status, 'error');
    assert.equal(failed.kind, 'internal');
    assert.equal(failed.role, 'reviewer');
    assert.equal(failed.host, 'review');
    assert.deepEqual(leaks(failed), []);
    assert.equal(results.filter((r) => r.status === 'ok').length, 8);
  });

  test('14. a host whose lock call throws gets an internal error for each of its calls while the other host runs', async () => {
    const { gateway } = world();
    const spied = {
      ...gateway,
      withHostLock: (host, fn) => {
        if (host === 'ui') throw new Error(`no lock for ${UI}`);
        return gateway.withHostLock(host, fn);
      },
    };
    const results = await runBatch(spied, prAskCalls());
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    for (const id of ['t1', 'g1', 'u1']) {
      assert.equal(byId[id].status, 'error', id);
      assert.equal(byId[id].kind, 'internal', id);
      assert.deepEqual(leaks(byId[id]), []);
    }
    for (const id of ['h1-review', 'h1-refute', 'h2-review', 'h2-refute', 'h3-review', 'h3-refute']) assert.equal(byId[id].status, 'ok', id);
  });

  test('15. no calls is no results and no request', async () => {
    const { gateway, transport } = world();
    assert.deepEqual(await runBatch(gateway, []), []);
    assert.equal(transport.calls.length, 0);
  });

  test('16. an unknown role is a TypeError before any request', async () => {
    const { gateway, transport } = world();
    const calls = [{ id: 'a', role: 'no-such-role', messages: [{ role: 'user', content: 'x' }], schema: SCHEMA, schemaName: 'refuter_verdict' }];
    await assert.rejects(() => runBatch(gateway, calls), TypeError);
    assert.equal(transport.calls.length, 0);
  });

  test('17. each ask receives only the ask fields; a host, model or other field on the call changes nothing', async () => {
    const { gateway, transport } = world();
    const seen = [];
    const spied = {
      ...gateway,
      ask: (request) => {
        seen.push(request);
        return gateway.ask(request);
      },
    };
    const results = await runBatch(spied, [
      {
        id: 'a',
        role: 'refuter',
        messages: [{ role: 'user', content: 'hunk a' }],
        schema: SCHEMA,
        schemaName: 'refuter_verdict',
        system: 'You are the refuter.',
        maxTokens: 300,
        host: 'ui',
        model: 'ui-model',
        note: 'not an ask field',
      },
      { id: 'b', role: 'reviewer', messages: [{ role: 'user', content: 'hunk b' }], schema: SCHEMA, schemaName: 'refuter_verdict' },
    ]);
    assert.deepEqual(results.map((r) => r.status), ['ok', 'ok']);
    const keys = (request) => Object.keys(request).sort();
    assert.deepEqual(seen.map(keys).sort(), [['maxTokens', 'messages', 'role', 'schema', 'schemaName', 'system'], ['messages', 'role', 'schema', 'schemaName']]);
    const [refuterPost] = transport.calls.filter((c) => c.method === 'POST' && c.body.model === 'refuter-model');
    assert.ok(refuterPost.url.startsWith(REVIEW));
    assert.equal(refuterPost.body.max_tokens, 300);
    assert.ok(refuterPost.body.messages[0].content.startsWith('You are the refuter.'));
    assert.deepEqual(postedModels(transport, 'ui'), []);
  });

  test('18. each host\'s calls run under one hold of its lock, not one per group', async () => {
    const { gateway } = world();
    const held = [];
    const spied = {
      ...gateway,
      withHostLock: (host, fn) => {
        held.push(host);
        return gateway.withHostLock(host, fn);
      },
    };
    await runBatch(spied, prAskCalls());
    assert.deepEqual(held.sort(), ['review', 'ui']);
  });

  /** A world whose host review is held by a foreign live lock, so every review call is skipped as busy. */
  function busyWorld() {
    const clock = lockFx.fakeClock();
    const lockDir = newLockDir();
    lockFx.writeLockRecord(lockDir, 'review', {
      token: 'foreign-token',
      owner: 'another-run',
      pid: 1,
      host: 'review',
      acquired_at: clock.now(),
      expires_at: clock.now() + 600000,
    });
    return world({ clock, lockDir, gateway: { lock: { pollMs: 500, acquireTimeoutMs: 2000 } } });
  }

  test('19. a call skipped because its host\'s lock was busy is handed to gateway.recordSkip once, with its role, host and reason, so the report counts it', async () => {
    const { gateway } = busyWorld();
    const recorded = [];
    const withLedger = { ...gateway, recordSkip: (role, host, reason) => recorded.push({ role, host, reason }) };
    const results = await runBatch(withLedger, prAskCalls());
    const busy = 'host review busy: lock not acquired within 2 s';
    assert.deepEqual(
      recorded.map((r) => [r.role, r.host, r.reason]).sort(),
      [
        ['refuter', 'review', busy],
        ['refuter', 'review', busy],
        ['refuter', 'review', busy],
        ['reviewer', 'review', busy],
        ['reviewer', 'review', busy],
        ['reviewer', 'review', busy],
      ],
    );
    assert.equal(results.filter((r) => r.status === 'skipped').length, 6, 'the results are unchanged');
  });

  test('19b. a call skipped before the lock (its role was not ready) is not recorded again: preflight already wrote it', async () => {
    const { gateway } = world({ routes: { [`GET ${UI}/v1/models`]: fx.unreachable() } });
    const recorded = [];
    const withLedger = { ...gateway, recordSkip: (...args) => recorded.push(args) };
    const results = await runBatch(withLedger, prAskCalls());
    assert.equal(results.filter((r) => r.status === 'skipped').length, 3);
    assert.deepEqual(recorded, []);
  });

  test('19c. a recordSkip that throws, or a gateway without one, changes no result', async () => {
    const throwing = busyWorld();
    const withThrow = {
      ...throwing.gateway,
      recordSkip: () => {
        throw new Error(`ledger fault ${fx.PLANTED_KEY} ${REVIEW}`);
      },
    };
    const results = await runBatch(withThrow, prAskCalls());
    assert.equal(results.filter((r) => r.status === 'skipped').length, 6);
    assert.equal(results.filter((r) => r.status === 'ok').length, 3);
    assert.deepEqual(leaks(results), []);

    const plain = busyWorld();
    assert.equal(typeof plain.gateway.recordSkip, 'undefined', 'the gateway itself carries no such member');
    const again = await runBatch(plain.gateway, prAskCalls());
    assert.equal(again.filter((r) => r.status === 'skipped').length, 6);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 2-5, 11-12. The multi-model PR proof: objective 85's success criterion 5, end to end over the fake transport.

describe('the multi-model PR', () => {
  test('2. review POSTs reviewer-model x3 then refuter-model x3: two swaps on host review and two on host ui', async () => {
    const { gateway, transport } = world();
    await runBatch(gateway, prAskCalls());
    assert.deepEqual(postedModels(transport, 'review'), [...Array(3).fill('reviewer-model'), ...Array(3).fill('refuter-model')]);
    assert.deepEqual(postedModels(transport, 'ui'), ['ui-model', 'ui-model', 'grounding-model']);
    const report = gateway.report();
    assert.equal(report.hosts.review.swaps, 2);
    assert.equal(report.hosts.ui.swaps, 2);
    // what the transport received agrees with what the gateway counted
    const sequence = transport.calls
      .filter((call) => call.method === 'POST')
      .map((call) => ({ host: call.url.startsWith(REVIEW) ? 'review' : 'ui', model: call.body.model }));
    assert.deepEqual(countSwaps(sequence), { review: 2, ui: 2 });
  });

  test('3. the same nine calls asked one by one in input order swap six times on review and three on ui', async () => {
    const { gateway, transport } = world();
    for (const { id, ...request } of prAskCalls()) {
      const outcome = await gateway.ask(request);
      assert.equal(outcome.status, 'ok', id);
    }
    assert.deepEqual(postedModels(transport, 'review'), ['reviewer-model', 'refuter-model', 'reviewer-model', 'refuter-model', 'reviewer-model', 'refuter-model']);
    const report = gateway.report();
    assert.equal(report.hosts.review.swaps, 6);
    assert.equal(report.hosts.ui.swaps, 3);
  });

  test('4. across two phases the review host swaps twice, because the second phase starts with the model it already holds', async () => {
    const { gateway, transport } = world();
    const call = (id, role) => ({ id, role, messages: [{ role: 'user', content: `hunk ${id}` }], schema: SCHEMA, schemaName: 'refuter_verdict' });

    const first = await runBatch(gateway, [call('p1-a', 'reviewer'), call('p1-b', 'reviewer'), call('p1-c', 'reviewer')]);
    assert.deepEqual(first.map((r) => r.status), ['ok', 'ok', 'ok']);
    assert.deepEqual(postedModels(transport, 'review'), Array(3).fill('reviewer-model'));
    assert.equal(gateway.report().hosts.review.swaps, 1);

    const second = await runBatch(gateway, [call('p2-x', 'refuter'), call('p2-y', 'refuter'), call('p2-z', 'refuter'), call('p2-re', 'reviewer')]);
    assert.deepEqual(second.map((r) => r.id), ['p2-x', 'p2-y', 'p2-z', 'p2-re']);
    assert.deepEqual(second.map((r) => r.status), ['ok', 'ok', 'ok', 'ok']);
    // the re-review goes first: the host already holds the reviewer model, so only the refuter group swaps
    assert.deepEqual(postedModels(transport, 'review').slice(3), ['reviewer-model', 'refuter-model', 'refuter-model', 'refuter-model']);
    assert.equal(gateway.report().hosts.review.swaps, 2);
  });

  test('5. while a batch holds host review, another gateway\'s call to it waits: its POST comes after all six of the batch\'s', { timeout: 5000 }, async () => {
    const lockDir = newLockDir();
    const firstReview = fx.deferred(); // the batch's first review POST has arrived: the batch holds the host
    const release = fx.deferred(); // holds that POST, and with it the whole batch on host review
    const { gateway, transport } = world({
      lockDir,
      routes: (answer) => ({
        [CHAT_REVIEW]: async (req, index) => {
          if (index === 0) {
            firstReview.resolve();
            await release.promise;
          }
          return answer(req, index);
        },
      }),
    });
    // a second gateway: its own clock and sleep, the same lock directory and the same transport
    const otherClock = lockFx.fakeClock();
    const other = createGateway({
      config: fx.reviewConfig(),
      env: fx.gatewayEnv(),
      transport,
      now: otherClock.now,
      sleep: lockFx.fakeSleep(otherClock),
      lockDir,
      owner: 'other-gateway',
    });

    const batch = runBatch(gateway, prAskCalls());
    await firstReview.promise;
    const late = other.ask({ role: 'reviewer', messages: [{ role: 'user', content: 'late call' }], schema: SCHEMA, schemaName: 'refuter_verdict' });
    await ticks(25);
    assert.equal(postedModels(transport, 'review').length, 1, 'only the held POST has been issued; the other gateway is waiting');

    release.resolve();
    const [results, lateResult] = await Promise.all([batch, late]);
    assert.equal(results.filter((r) => r.status === 'ok').length, 9);
    assert.equal(lateResult.status, 'ok');

    const reviewPosts = transport.calls.filter((call) => call.method === 'POST' && call.url.startsWith(REVIEW));
    assert.equal(reviewPosts.length, 7);
    assert.deepEqual(reviewPosts.map((call) => call.body.messages.at(-1).content), [
      'hunk h1-review',
      'hunk h2-review',
      'hunk h3-review',
      'hunk h1-refute',
      'hunk h2-refute',
      'hunk h3-refute',
      'late call',
    ]);
    assert.ok(other.report().hosts.review.lock_wait_ms > 0, 'the waiting gateway reports the time it waited');
  });

  test('11. after the batch the report states per-role wall time and tokens and per-host swaps, and formatReport carries them', async () => {
    const { gateway } = world();
    await runBatch(gateway, prAskCalls());
    const { roles, hosts, totals } = gateway.report();

    const expected = {
      reviewer: { calls: 3, wall_ms: 12000, prompt_tokens: 3600, completion_tokens: 450 },
      refuter: { calls: 3, wall_ms: 6000, prompt_tokens: 2700, completion_tokens: 180 },
      triage: { calls: 1, wall_ms: 1000, prompt_tokens: 400, completion_tokens: 40 },
      'ui-loop': { calls: 1, wall_ms: 1000, prompt_tokens: 400, completion_tokens: 40 },
      grounding: { calls: 1, wall_ms: 1500, prompt_tokens: 300, completion_tokens: 20 },
    };
    for (const [role, want] of Object.entries(expected)) {
      const got = roles[role];
      assert.equal(got.calls, want.calls, `${role} calls`);
      assert.equal(got.ok, want.calls, `${role} ok`);
      assert.equal(got.wall_ms, want.wall_ms, `${role} wall_ms`);
      assert.equal(got.prompt_tokens, want.prompt_tokens, `${role} prompt_tokens`);
      assert.equal(got.completion_tokens, want.completion_tokens, `${role} completion_tokens`);
      assert.equal(got.tokens_reported, 'all', `${role} tokens_reported`);
    }
    assert.equal(hosts.review.swaps, 2);
    assert.equal(hosts.ui.swaps, 2);
    assert.deepEqual(hosts.review.models_used, REVIEW_MODELS);
    assert.deepEqual(hosts.ui.models_used, UI_MODELS);
    assert.equal(totals.calls, 9);
    assert.equal(totals.prompt_tokens, 7400);
    assert.equal(totals.completion_tokens, 730);

    const text = gateway.formatReport();
    assert.ok(text.includes('| reviewer | 3 | 3 | 0 | 0 | 12.0 s | 3600 | 450 |'), text);
    assert.ok(text.includes('| refuter | 3 | 3 | 0 | 0 | 6.0 s | 2700 | 180 |'), text);
    assert.ok(text.includes('| triage | 1 | 1 | 0 | 0 | 1.0 s | 400 | 40 |'), text);
    assert.ok(text.includes('| ui-loop | 1 | 1 | 0 | 0 | 1.0 s | 400 | 40 |'), text);
    assert.ok(text.includes('| grounding | 1 | 1 | 0 | 0 | 1.5 s | 300 | 20 |'), text);
    assert.ok(text.includes('- review: up, 2 model swaps, lock wait '), text);
    assert.ok(text.includes('- ui: up, 2 model swaps, lock wait '), text);
  });

  test('12. no result, report or report text says pass, carries the key, or names a fixture endpoint', async () => {
    const leaky = (host) => `connect failed to ${fx.FIXTURE_URLS[host]} with ${fx.PLANTED_KEY}-${host}`;
    const { gateway } = world({
      routes: (answer) => ({
        [`GET ${UI}/v1/models`]: { ...fx.unreachable(), error: leaky('ui') },
        [CHAT_REVIEW]: (req, index) =>
          holds(req, 'h2-refute') ? fx.httpError(500, { error: { message: leaky('review') } }) : answer(req, index),
      }),
    });
    const results = await runBatch(gateway, prAskCalls());
    assert.deepEqual(results.map((r) => r.status), ['ok', 'skipped', 'ok', 'ok', 'skipped', 'error', 'ok', 'skipped', 'ok']);
    assert.ok(results.every((r) => ['ok', 'skipped', 'error'].includes(r.status)));
    const report = gateway.report();
    const text = gateway.formatReport();
    for (const part of [results, report, text]) {
      assert.deepEqual(leaks(part), []);
      assert.ok(!/"pass"/.test(JSON.stringify(part)), 'no pass status');
    }
    assert.ok(!/\bpass\b/i.test(text), text);
  });
});
