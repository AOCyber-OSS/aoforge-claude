'use strict';
// Objective 85, TRD 85-09 (GW-01..GW-06): one scenario per success criterion of the objective, each run through
// lib/model-gateway.cjs alone. The code under test is createGateway and the methods it returns (preflight, ask, session,
// batch, report, formatReport); everything below it is reached only the way a caller reaches it. The fixtures are the
// shared hand-built ones (fake transport, fake clock, fake sleep, a fresh lock directory), and globalThis.fetch is
// replaced for the whole file by a stub that records and throws, so a call that escaped the injected transport would
// fail loudly instead of connecting. Nothing here opens a connection or waits on a timer.

const { describe, test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { createGateway } = require('./model-gateway.cjs');
const { loadModelSchema } = require('./review/gateway-schema.cjs');
const fx = require('./review/__fixtures__/gateway-fixtures.cjs');
const lockFx = require('./review/__fixtures__/host-lock-fixtures.cjs');
const sm = require('./review/__fixtures__/scripted-models.cjs');

const REVIEW = fx.FIXTURE_URLS.review;
const UI = fx.FIXTURE_URLS.ui;
const ESCALATION = fx.FIXTURE_URLS.escalation;

const MODELS_REVIEW = `GET ${REVIEW}/v1/models`;
const MODELS_UI = `GET ${UI}/v1/models`;
const MODELS_ESCALATION = `GET ${ESCALATION}/v1/models`;
const CHAT_REVIEW = `POST ${REVIEW}/v1/chat/completions`;
const CHAT_UI = `POST ${UI}/v1/chat/completions`;

const SCHEMA = loadModelSchema('refuter-verdict');
const VERDICT = { decision: 'keep', reason: 'real bug', confidence: 0.7 };

const REVIEW_ROLES = ['reviewer', 'refuter'];
const DOWN_REVIEW = 'host review (AOFORGE_LLM_REVIEW_URL): unreachable (ECONNREFUSED)';
const NETWORK_OFF = 'network disabled under node --test';

// ---------------------------------------------------------------------------------------------------------------
// No test in this file may reach the network: fetch is a recorder that throws.

const fetchCalls = [];
let realFetch;

before(() => {
  realFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    fetchCalls.push(args);
    throw new Error('globalThis.fetch must never be called by a gateway scenario');
  };
});

after(() => {
  globalThis.fetch = realFetch;
});

afterEach(() => {
  const seen = fetchCalls.length;
  fetchCalls.length = 0;
  assert.equal(seen, 0, 'the gateway called globalThis.fetch');
});

// ---------------------------------------------------------------------------------------------------------------
// Builders.

const lockDirs = [];
afterEach(() => {
  while (lockDirs.length) lockFx.cleanup(lockDirs.pop());
});

function newLockDir() {
  const dir = lockFx.makeLockDir();
  lockDirs.push(dir);
  return dir;
}

function verdictReply(usage = fx.usage(100, 10)) {
  return fx.ok(fx.chatJson(VERDICT, { usage }));
}

/** A route answering every chat request with a valid verdict after advancing the clock by `ms`. */
function verdictRoute(clock, ms = 250) {
  return (req, index) => {
    clock.advance(ms);
    return verdictReply(fx.usage(100 + index, 10 + (index % 5)));
  };
}

/**
 * A gateway on the fake transport. `routes` is an object, or a function (clock) => object, merged over the default model
 * lists and verdict chat routes; `config`, `env` and `gateway` override what the gateway is built with.
 */
function world(options = {}) {
  const clock = lockFx.fakeClock();
  const sleep = lockFx.fakeSleep(clock);
  const lockDir = options.lockDir || newLockDir();
  const given = typeof options.routes === 'function' ? options.routes(clock) : options.routes || {};
  const transport = fx.fakeTransport({
    [MODELS_REVIEW]: fx.ok(fx.modelsList(['reviewer-model', 'refuter-model'])),
    [MODELS_UI]: fx.ok(fx.modelsList(['ui-model', 'grounding-model'])),
    [CHAT_REVIEW]: verdictRoute(clock),
    [CHAT_UI]: verdictRoute(clock),
    ...given,
  });
  const gateway = createGateway({
    config: options.config || fx.reviewConfig(),
    env: options.env || fx.gatewayEnv(),
    transport,
    now: clock.now,
    sleep,
    lockDir,
    ...(options.gateway || {}),
  });
  return { gateway, transport, clock, sleep, lockDir };
}

/** The nine calls of one PR (reviewer and refuter alternate on host review) as batch calls. */
function prAskCalls() {
  return lockFx.multiModelPrCalls().map(({ id, role }) => ({
    id,
    role,
    messages: [{ role: 'user', content: `hunk ${id}` }],
    schema: SCHEMA,
    schemaName: 'refuter_verdict',
  }));
}

function reviewAsk(content = 'hunk x', role = 'reviewer') {
  return { role, messages: [{ role: 'user', content }], schema: SCHEMA, schemaName: 'refuter_verdict' };
}

/** The chat requests the transport saw, optionally only those for one host. */
function posts(transport, host) {
  return transport.calls.filter((call) => call.method === 'POST' && (host === undefined || call.url.startsWith(fx.FIXTURE_URLS[host])));
}

/** Lets the event loop run, so every waiter that can make progress has. */
async function ticks(n = 25) {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function spy(result = true) {
  const fn = (...args) => {
    fn.calls.push(args);
    return result;
  };
  fn.calls = [];
  return fn;
}

// ---------------------------------------------------------------------------------------------------------------
// The facade: one module, every capability.

describe('the facade', () => {
  test('0a. session and batch are members of the gateway beside the six it already had', () => {
    const { gateway } = world();
    for (const name of ['resolve', 'health', 'preflight', 'complete', 'ask', 'session', 'batch', 'withHostLock', 'lastModel', 'report', 'formatReport']) {
      assert.equal(typeof gateway[name], 'function', name);
    }
  });

  test('0b. a bad session option is a TypeError at construction, and a bad batch is a rejection before any request', async () => {
    const { gateway, transport } = world();
    assert.throws(() => gateway.session({}), TypeError);
    assert.throws(() => gateway.session({ role: 'ui-loop', tools: sm.buildTools() }), (err) => err instanceof TypeError && /postcondition/.test(err.message));
    await assert.rejects(() => gateway.batch('not a list'), TypeError);
    await assert.rejects(() => gateway.batch([{ id: 'a' }]), TypeError);
    assert.equal(transport.calls.length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 1. All model calls go through the gateway behind an injectable transport; npm test makes no network
// connection.

describe('criterion 1: no network', () => {
  test('1. a full run (preflight, ask, a three-turn session, a batch of the fixture PR) completes over the fake transport and fetch is never called', async () => {
    const sessionReplies = [
      sm.callOf('click', { node_id: 'n7' }),
      sm.callOf('scroll', { direction: 'down' }),
      sm.callOf('done', { summary: 'Settings screen is open' }),
    ];
    let sessionTurn = 0;
    const { gateway, transport } = world({
      routes: (clock) => ({
        // the ui chat route serves the session (a request with tools) and the batch asks (a request with a response format)
        [CHAT_UI]: (req, index) => {
          clock.advance(250);
          if (Array.isArray(req.body.tools)) return sessionReplies[Math.min(sessionTurn++, sessionReplies.length - 1)];
          return verdictReply(fx.usage(100 + index, 10));
        },
      }),
    });

    const pre = await gateway.preflight();
    assert.equal(pre.reviewer.status, 'ready');
    assert.equal(pre['ui-loop'].status, 'ready');
    assert.equal(pre.escalation.status, 'skipped', 'escalation is off by default');

    const asked = await gateway.ask(reviewAsk('hunk 1'));
    assert.equal(asked.status, 'ok');
    assert.deepEqual(asked.value, VERDICT);

    const postcondition = spy(true);
    const session = gateway.session({ role: 'ui-loop', tools: sm.buildTools(), postcondition });
    const first = await session.next('Home screen');
    const second = await session.next('Settings list');
    const third = await session.next('Settings screen, open');
    assert.deepEqual([first.status, second.status, third.status], ['action', 'action', 'done']);
    assert.equal(postcondition.calls.length, 1);

    const results = await gateway.batch(prAskCalls());
    assert.equal(results.length, 9);
    assert.ok(results.every((r) => r.status === 'ok'), JSON.stringify(results.filter((r) => r.status !== 'ok')));

    assert.ok(transport.calls.length > 0, 'the traffic went through the injected transport');
    assert.equal(fetchCalls.length, 0, 'fetch was never called');
  });

  test('2. with no transport injected, under node --test, every configured role is skipped as "network disabled" and fetch is never called', async () => {
    const gateway = createGateway({
      config: fx.reviewConfig({ escalation: { enabled: true } }),
      env: fx.gatewayEnv({ review: true, ui: true, escalation: true }),
      lockDir: newLockDir(),
    });
    const pre = await gateway.preflight();
    assert.deepEqual(Object.keys(pre).sort(), [...gateway.roles].sort(), 'all six roles are reported');
    for (const [role, entry] of Object.entries(pre)) {
      assert.equal(entry.status, 'skipped', role);
      assert.ok(entry.reason.includes(NETWORK_OFF), `${role}: ${entry.reason}`);
    }
    const asked = await gateway.ask(reviewAsk());
    assert.equal(asked.status, 'skipped');
    assert.ok(asked.reason.includes(NETWORK_OFF), asked.reason);
    assert.equal(fetchCalls.length, 0, 'the default transport refused before it looked at fetch');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 2. A role resolves to its endpoint from env; a lint rejects a review schema with nested anyOf or nested
// objects.

describe('criterion 2: roles from env, flat schemas', () => {
  test('3. with escalation on and three hosts in env, preflight resolves all six roles to their hosts and each health check hits that host\'s URL', async () => {
    const { gateway, transport } = world({
      config: fx.reviewConfig({ escalation: { enabled: true } }),
      env: fx.gatewayEnv({ review: true, ui: true, escalation: true }),
      routes: { [MODELS_ESCALATION]: fx.ok(fx.modelsList(['escalation-model'])) },
    });
    const pre = await gateway.preflight();
    const hosts = Object.fromEntries(Object.entries(pre).map(([role, entry]) => [role, entry.host]));
    assert.deepEqual(hosts, {
      triage: 'ui',
      'ui-loop': 'ui',
      grounding: 'ui',
      reviewer: 'review',
      refuter: 'review',
      escalation: 'escalation',
    });
    for (const [role, entry] of Object.entries(pre)) assert.equal(entry.status, 'ready', `${role}: ${JSON.stringify(entry)}`);
    assert.equal(pre.reviewer.model, 'reviewer-model');
    assert.equal(pre.escalation.model, 'escalation-model', 'the escalation model is the one the host serves');
    for (const role of gateway.roles) assert.equal(gateway.resolve(role).host, hosts[role], role);

    const checks = transport.calls.filter((call) => call.method === 'GET').map((call) => call.url).sort();
    const expected = [`${ESCALATION}/v1/models`, `${REVIEW}/v1/models`, `${UI}/v1/models`].sort();
    assert.deepEqual(checks, expected, 'one health check per host, at that host\'s URL');
  });

  test('3b. a role whose host variable is unset is skipped with the variable named, and nothing is sent for it', async () => {
    const { gateway, transport } = world({ env: fx.gatewayEnv({ ui: true }) });
    const pre = await gateway.preflight();
    assert.deepEqual(pre.reviewer, { status: 'skipped', host: 'review', reason: 'AOFORGE_LLM_REVIEW_URL is not set' });
    assert.equal(pre.triage.status, 'ready');
    const asked = await gateway.ask(reviewAsk());
    assert.equal(asked.status, 'skipped');
    assert.equal(asked.reason, 'AOFORGE_LLM_REVIEW_URL is not set');
    assert.equal(transport.calls.filter((call) => call.url.startsWith(REVIEW)).length, 0);
  });

  test('4. ask with a schema holding a nested anyOf, and with one holding a nested object, is refused and no chat request is made', async () => {
    const { gateway, transport } = world();
    const nestedAnyOf = {
      type: 'object',
      additionalProperties: false,
      required: ['verdict'],
      properties: { verdict: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
    };
    const nestedObject = {
      type: 'object',
      additionalProperties: false,
      required: ['verdict'],
      properties: {
        verdict: { type: 'object', additionalProperties: false, required: ['kind'], properties: { kind: { type: 'string' } } },
      },
    };
    for (const [name, schema] of [['nested anyOf', nestedAnyOf], ['nested object', nestedObject]]) {
      const out = await gateway.ask({ ...reviewAsk(), schema });
      assert.equal(out.status, 'error', name);
      assert.equal(out.kind, 'refused', name);
      assert.match(out.reason, /not flat/, name);
    }
    assert.equal(posts(transport).length, 0, 'no chat request');
    assert.equal(transport.calls.length, 0, 'not even a health check: a bad schema costs no request at all');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 3. Malformed JSON or tool output is repaired by the shim or retried once and then reported; a scripted
// looping model is stopped by call fingerprinting.

describe('criterion 3: repair, retry, loop', () => {
  test('5a. a reply in a code fence is repaired: ok, repaired, one request', async () => {
    const fenced = fx.ok(fx.chatText(`\`\`\`json\n${JSON.stringify(VERDICT)}\n\`\`\``));
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fenced] } });
    const out = await gateway.ask(reviewAsk());
    assert.equal(out.status, 'ok');
    assert.deepEqual(out.value, VERDICT);
    assert.equal(out.repaired, true);
    assert.equal(out.attempts, 1);
    assert.equal(posts(transport, 'review').length, 1);
    assert.equal(gateway.report().roles.reviewer.repaired, 1);
  });

  test('5b. a malformed reply followed by a valid one is ok after exactly one retry, and the retry says what was wrong', async () => {
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText('I think this is a real bug.')), verdictReply()] } });
    const out = await gateway.ask(reviewAsk());
    assert.equal(out.status, 'ok');
    assert.deepEqual(out.value, VERDICT);
    assert.equal(out.attempts, 2);
    const requests = posts(transport, 'review');
    assert.equal(requests.length, 2);
    assert.match(requests[1].body.messages.at(-1).content, /Your reply was not usable/);
    assert.equal(gateway.report().roles.reviewer.retries, 1);
  });

  test('5c. two malformed replies are reported malformed after exactly two requests, never a pass', async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText('I think this is a real bug.')), fx.ok(fx.chatText('Yes, a real bug.'))] },
    });
    const out = await gateway.ask(reviewAsk());
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
    assert.equal(out.attempts, 2);
    assert.equal(posts(transport, 'review').length, 2, 'one retry and no more');
    assert.equal(gateway.report().roles.reviewer.ok, 0);
  });

  test('6. gateway.session with a scripted looping model is told "already applied" on the third identical call and stopped with kind loop on the fourth', async () => {
    const observation = 'Home screen: button n7 "Open settings"';
    const { gateway, transport } = world({ routes: { [CHAT_UI]: sm.loopingModel() } });
    const session = gateway.session({ role: 'ui-loop', tools: sm.buildTools(), postcondition: spy(true) });
    assert.equal((await session.next(observation)).status, 'action');
    assert.equal((await session.next(observation)).status, 'action');
    const stopped = await session.next(observation);
    assert.equal(stopped.status, 'error');
    assert.equal(stopped.kind, 'loop');

    const requests = posts(transport, 'ui');
    assert.equal(requests.length, 4, 'four requests: the model was stopped, not left to run');
    const told = requests[3].body.messages.at(-1);
    assert.equal(told.role, 'tool');
    assert.match(told.content, /already applied/i, 'the model had been told before it was stopped');
    assert.equal(gateway.report().roles['ui-loop'].calls, 4);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 4. An unreachable host fails its health check and marks that role's work skipped with the reason, never
// pass.

describe('criterion 4: a down host is skipped, never pass', () => {
  test('7. with host review unreachable, preflight, ask, batch and a session moved to that host are all skipped with the reason and nothing is sent to it', async () => {
    const { gateway, transport } = world({
      config: fx.reviewConfig({ models: { 'ui-loop': { host: 'review', model: 'reviewer-model' } } }),
      routes: { [MODELS_REVIEW]: fx.unreachable() },
    });
    const everything = [];

    const pre = await gateway.preflight();
    for (const role of [...REVIEW_ROLES, 'ui-loop']) {
      assert.deepEqual(pre[role], { status: 'skipped', host: 'review', reason: DOWN_REVIEW }, role);
    }
    assert.equal(pre.triage.status, 'ready', 'a host that is up is not affected');
    everything.push(pre);

    const asked = await gateway.ask(reviewAsk());
    assert.deepEqual(asked, { status: 'skipped', role: 'reviewer', host: 'review', reason: DOWN_REVIEW });
    everything.push(asked);

    const reviewCalls = prAskCalls().filter((call) => REVIEW_ROLES.includes(call.role));
    const batch = await gateway.batch(reviewCalls);
    assert.equal(batch.length, 6);
    for (const result of batch) {
      assert.equal(result.status, 'skipped', result.id);
      assert.equal(result.reason, DOWN_REVIEW, result.id);
    }
    everything.push(batch);

    const postcondition = spy(true);
    const session = gateway.session({ role: 'ui-loop', tools: sm.buildTools(), postcondition });
    const turn = await session.next('Home screen');
    assert.equal(turn.status, 'skipped');
    assert.equal(turn.reason, DOWN_REVIEW);
    assert.equal(postcondition.calls.length, 0, 'a skipped session never claims a result');
    everything.push(turn);

    assert.equal(posts(transport, 'review').length, 0, 'not one chat request reached the down host');
    assert.ok(!/"status":"(ok|pass)"/.test(JSON.stringify(everything)), 'no result anywhere is ok or pass');
    const report = gateway.report();
    assert.equal(report.roles.reviewer.ok, 0);
    assert.ok(report.roles.reviewer.skipped >= 1);
    assert.ok(report.roles.refuter.skipped >= 1);
    assert.equal(report.hosts.review.health, 'down');
    assert.ok(gateway.formatReport().includes(DOWN_REVIEW), 'the report states why');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 5. Two concurrent calls to one GPU host serialise under a TTL lock, a multi-model PR does at most two
// model swaps per host, and the report states per-role wall time and token counts.

describe('criterion 5: contention, swaps, report', () => {
  test('8. two gateways sharing a lock directory never overlap on host review: the second POST is issued after the first resolves', { timeout: 5000 }, async () => {
    const lockDir = newLockDir();
    const events = [];
    const label = (req) => req.body.messages.at(-1).content;
    const firstPosted = fx.deferred();
    const release = fx.deferred();
    const { gateway, transport } = world({
      lockDir,
      routes: {
        [CHAT_REVIEW]: async (req, index) => {
          events.push(`post ${label(req)}`);
          if (index === 0) {
            firstPosted.resolve();
            await release.promise;
          }
          events.push(`done ${label(req)}`);
          return verdictReply();
        },
      },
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

    const a = gateway.ask(reviewAsk('call A', 'reviewer'));
    await firstPosted.promise;
    const b = other.ask(reviewAsk('call B', 'refuter'));
    await ticks();
    assert.deepEqual(events, ['post call A'], 'the second gateway is waiting: only the held POST has been issued');

    release.resolve();
    const [first, second] = await Promise.all([a, b]);
    assert.equal(first.status, 'ok');
    assert.equal(second.status, 'ok');
    assert.deepEqual(events, ['post call A', 'done call A', 'post call B', 'done call B'], 'the calls never overlapped');
    assert.ok(other.report().hosts.review.lock_wait_ms > 0, 'the waiting gateway reports the time it waited');
  });

  test('9. gateway.batch of the fixture PR makes at most two swaps per host and formatReport states wall time and tokens for every role that ran', async () => {
    const { gateway, transport } = world();
    const results = await gateway.batch(prAskCalls());
    assert.deepEqual(results.map((r) => r.status), Array(9).fill('ok'));

    const report = gateway.report();
    assert.ok(report.hosts.review.swaps <= 2, `review swaps: ${report.hosts.review.swaps}`);
    assert.ok(report.hosts.ui.swaps <= 2, `ui swaps: ${report.hosts.ui.swaps}`);
    const reviewModels = posts(transport, 'review').map((call) => call.body.model);
    assert.deepEqual(reviewModels, [...Array(3).fill('reviewer-model'), ...Array(3).fill('refuter-model')], 'one model at a time on the review host');

    const text = gateway.formatReport();
    const ran = ['reviewer', 'refuter', 'triage', 'ui-loop', 'grounding'];
    for (const role of ran) {
      assert.ok(report.roles[role].wall_ms > 0, `${role} has a wall time`);
      assert.ok(report.roles[role].prompt_tokens > 0 && report.roles[role].completion_tokens > 0, `${role} has token counts`);
      const row = new RegExp(`^\\| ${role} \\| \\d+ \\| \\d+ \\| \\d+ \\| \\d+ \\| \\d+\\.\\d s \\| \\d+ \\| \\d+ \\|$`, 'm');
      assert.match(text, row, `${role} row in:\n${text}`);
    }
    assert.ok(!/\| escalation \|/.test(text), 'a role that did not run has no row');
    assert.match(text, /- review: up, \d model swaps?, lock wait /);
    assert.match(text, /- ui: up, \d model swaps?, lock wait /);
  });

  test('10. a batch whose host is busy skips that host\'s calls, and every one of those skips is in the report with its reason', async () => {
    const lockDir = newLockDir();
    const clock = lockFx.fakeClock();
    lockFx.writeLockRecord(lockDir, 'review', {
      token: 'foreign-token',
      owner: 'another-run',
      pid: 1,
      host: 'review',
      acquired_at: clock.now(),
      expires_at: clock.now() + 600000,
    });
    const { gateway, transport } = world({ lockDir, gateway: { lock: { pollMs: 500, acquireTimeoutMs: 2000 } } });
    const results = await gateway.batch(prAskCalls());
    const busy = 'host review busy: lock not acquired within 2 s';

    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    for (const id of ['h1-review', 'h2-review', 'h3-review', 'h1-refute', 'h2-refute', 'h3-refute']) {
      assert.equal(byId[id].status, 'skipped', id);
      assert.equal(byId[id].reason, busy, id);
    }
    for (const id of ['t1', 'g1', 'u1']) assert.equal(byId[id].status, 'ok', id);
    assert.equal(posts(transport, 'review').length, 0);

    const report = gateway.report();
    assert.equal(report.roles.reviewer.skipped, 3, 'three reviewer calls were skipped and the report counts three');
    assert.equal(report.roles.refuter.skipped, 3, 'three refuter calls were skipped and the report counts three');
    assert.deepEqual(report.roles.reviewer.skip_reasons, [busy]);
    assert.equal(report.roles.reviewer.ok, 0);
    assert.ok(report.hosts.review.lock_wait_ms >= 2000, 'the wait is in the report too');
    const text = gateway.formatReport();
    assert.ok(text.includes(`- reviewer skipped: ${busy}`), text);
    assert.ok(text.includes(`- refuter skipped: ${busy}`), text);
  });
});
