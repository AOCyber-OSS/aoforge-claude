'use strict';
// Objective 85, TRD 85-06 (GW-01..GW-06): the gateway core. Every test runs on the fake transport, a fake clock and a
// fake sleep, with a fresh lock directory, so nothing here opens a connection or waits on a timer.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { createGateway } = require('./model-gateway.cjs');
const { GATEWAY_ROLES } = require('./review/gateway-roles.cjs');
const fx = require('./review/__fixtures__/gateway-fixtures.cjs');
const lockFx = require('./review/__fixtures__/host-lock-fixtures.cjs');

const REVIEW = fx.FIXTURE_URLS.review;
const UI = fx.FIXTURE_URLS.ui;
const ESCALATION = fx.FIXTURE_URLS.escalation;

const REVIEW_MODELS = ['reviewer-model', 'refuter-model'];
const UI_MODELS = ['ui-model', 'grounding-model'];

const REVIEW_DOWN = 'host review (AOFORGE_LLM_REVIEW_URL): ';
const UI_DOWN = 'host ui (AOFORGE_LLM_UI_URL): ';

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

function defaultRoutes() {
  return {
    [`GET ${REVIEW}/v1/models`]: fx.ok(fx.modelsList(REVIEW_MODELS)),
    [`GET ${UI}/v1/models`]: fx.ok(fx.modelsList(UI_MODELS)),
  };
}

/** A gateway wired to the fake transport. `routes` override the default model lists; `gateway` overrides options. */
function world(options = {}) {
  const clock = options.clock || lockFx.fakeClock();
  const sleep = options.sleep || lockFx.fakeSleep(clock);
  const lockDir = options.lockDir || newLockDir();
  const transport = options.transport || fx.fakeTransport({ ...defaultRoutes(), ...(options.routes || {}) });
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

/** Everything a result, a report or a summary text could leak: the planted key and every fixture endpoint. */
function leaks(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const needles = [fx.PLANTED_KEY, ...Object.values(fx.FIXTURE_URLS), '192.0.2.'];
  return needles.filter((needle) => text.includes(needle));
}

// ---------------------------------------------------------------------------------------------------------------
// 1-2. Construction, roles and the resolve cache.

describe('createGateway', () => {
  test('1a. a missing config is a TypeError', () => {
    assert.throws(() => createGateway({}), TypeError);
    assert.throws(() => createGateway(), TypeError);
    assert.throws(() => createGateway({ config: 'not an object' }), TypeError);
  });

  test('1b. a lock directory the lock module refuses is a TypeError that names the rule', () => {
    const config = fx.reviewConfig();
    assert.throws(
      () => createGateway({ config, env: {}, lockDir: '/Users/example/.aoforge/locks' }),
      (err) => err instanceof TypeError && /\.aoforge/.test(err.message),
    );
    assert.throws(
      () => createGateway({ config, env: {}, lockDir: 'relative/locks' }),
      (err) => err instanceof TypeError && /absolute/.test(err.message),
    );
  });

  test('1c. a refused AOFORGE_REVIEW_LOCK_DIR in the handed-in environment is refused the same way', () => {
    assert.throws(
      () => createGateway({ config: fx.reviewConfig(), env: { AOFORGE_REVIEW_LOCK_DIR: '/Users/example/.aoforge/locks' } }),
      (err) => err instanceof TypeError && /\.aoforge/.test(err.message),
    );
  });

  test('1d. a transport without request is a TypeError', () => {
    assert.throws(() => createGateway({ config: fx.reviewConfig(), env: {}, transport: {}, lockDir: newLockDir() }), TypeError);
  });

  test('2. roles lists the six roles and resolve is cached per role', () => {
    const { gateway } = world();
    assert.deepEqual([...gateway.roles], [...GATEWAY_ROLES]);
    assert.equal(gateway.roles.length, 6);
    assert.ok(gateway.roles.includes('escalation'));
    const first = gateway.resolve('reviewer');
    assert.equal(first.ok, true);
    assert.equal(first.host, 'review');
    assert.equal(first.baseUrl, REVIEW);
    assert.equal(gateway.resolve('reviewer'), first, 'the same object twice');
  });

  test('2b. an unknown role is a TypeError', () => {
    const { gateway } = world();
    assert.throws(() => gateway.resolve('nobody'), TypeError);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 3-4. Health.

describe('health', () => {
  test('3a. one GET /v1/models with the host key and a 5000 ms timeout; the answer lists the served models', async () => {
    const { gateway, transport } = world();
    const result = await gateway.health('review');
    assert.deepEqual({ ...result }, { host: 'review', status: 'up', models: REVIEW_MODELS });
    assert.equal(transport.calls.length, 1);
    const call = transport.calls[0];
    assert.equal(call.method, 'GET');
    assert.equal(call.url, `${REVIEW}/v1/models`);
    assert.equal(call.headers.authorization, `Bearer ${fx.PLANTED_KEY}-review`);
    assert.equal(call.timeoutMs, 5000);
  });

  test('3b. a second call and two concurrent calls issue no further request', async () => {
    const { gateway, transport } = world();
    const [a, b] = await Promise.all([gateway.health('review'), gateway.health('review')]);
    assert.equal(transport.calls.length, 1);
    assert.deepEqual({ ...a }, { ...b });
    await gateway.health('review');
    assert.equal(transport.calls.length, 1);
    await gateway.health('ui');
    assert.equal(transport.calls.length, 2, 'a different host is checked once of its own');
  });

  test('3c. a host without a key sends no authorization header', async () => {
    const { gateway, transport } = world({ env: fx.gatewayEnv({ review: REVIEW, ui: true }) });
    const result = await gateway.health('review');
    assert.equal(result.status, 'up');
    assert.equal(transport.calls[0].headers.authorization, undefined);
  });

  test('3d. the health timeout is an option', async () => {
    const { gateway, transport } = world({ gateway: { timeouts: { healthMs: 1200 } } });
    await gateway.health('review');
    assert.equal(transport.calls[0].timeoutMs, 1200);
  });

  const DOWN_CASES = [
    ['unreachable', fx.unreachable('ECONNREFUSED'), `${REVIEW_DOWN}unreachable (ECONNREFUSED)`],
    ['timeout', fx.timedOut(5000), `${REVIEW_DOWN}health check timed out after 5000 ms`],
    ['HTTP 401', fx.httpError(401, { error: { message: 'bad key' } }), `${REVIEW_DOWN}HTTP 401: the host refused the key in AOFORGE_LLM_REVIEW_API_KEY`],
    ['HTTP 403', fx.httpError(403), `${REVIEW_DOWN}HTTP 403: the host refused the key in AOFORGE_LLM_REVIEW_API_KEY`],
    ['HTTP 500', fx.httpError(500, { error: { message: 'model failed to load' } }), `${REVIEW_DOWN}HTTP 500`],
    ['an empty object', fx.ok({}), `${REVIEW_DOWN}GET /v1/models did not return a model list`],
    ['a data field that is not a list', fx.ok({ object: 'list', data: 'nope' }), `${REVIEW_DOWN}GET /v1/models did not return a model list`],
  ];
  for (const [name, answer, reason] of DOWN_CASES) {
    test(`4. ${name} marks the host down with its variable named`, async () => {
      const { gateway } = world({ routes: { [`GET ${REVIEW}/v1/models`]: answer } });
      const result = await gateway.health('review');
      assert.equal(result.status, 'down');
      assert.deepEqual([...result.models], []);
      assert.equal(result.reason, reason);
      const report = gateway.report();
      assert.equal(report.hosts.review.health, 'down');
      assert.equal(report.hosts.review.reason, reason);
      assert.deepEqual(leaks(result), []);
    });
  }

  test('4b. a served list with entries that are not models keeps only the ids', async () => {
    const { gateway } = world({
      routes: { [`GET ${REVIEW}/v1/models`]: fx.ok({ object: 'list', data: [{ id: 'reviewer-model' }, { nope: 1 }, null, { id: 'reviewer-model' }] }) },
    });
    const result = await gateway.health('review');
    assert.equal(result.status, 'up');
    assert.deepEqual([...result.models], ['reviewer-model']);
  });

  test('4c. a host no role uses is down with a reason, without a request', async () => {
    const { gateway, transport } = world();
    const result = await gateway.health('nowhere');
    assert.equal(result.status, 'down');
    assert.match(result.reason, /nowhere/);
    assert.equal(transport.calls.length, 0);
  });

  test('4d. a host whose variable is unset is down naming the variable, without a request', async () => {
    const { gateway, transport } = world({ env: fx.gatewayEnv({ review: true }) });
    const result = await gateway.health('ui');
    assert.equal(result.status, 'down');
    assert.match(result.reason, /AOFORGE_LLM_UI_URL/);
    assert.equal(transport.calls.length, 0);
  });

  test('4e. a transport that throws is a down host, not a crash', async () => {
    const transport = {
      calls: [],
      async request() {
        throw new Error(`boom talking to ${REVIEW} with ${fx.PLANTED_KEY}-review`);
      },
    };
    const { gateway } = world({ transport });
    const result = await gateway.health('review');
    assert.equal(result.status, 'down');
    assert.deepEqual(leaks(result), []);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 5-7. Preflight and model selection.

describe('preflight and model selection', () => {
  test('5. an unreachable host skips its roles with the reason; the report shows the host down and one skip per role', async () => {
    const { gateway } = world({ routes: { [`GET ${UI}/v1/models`]: fx.unreachable('ECONNREFUSED') } });
    const result = await gateway.preflight(['reviewer', 'refuter', 'triage']);
    assert.deepEqual({ ...result.reviewer }, { status: 'ready', host: 'review', model: 'reviewer-model' });
    assert.deepEqual({ ...result.refuter }, { status: 'ready', host: 'review', model: 'refuter-model' });
    assert.deepEqual({ ...result.triage }, { status: 'skipped', host: 'ui', reason: `${UI_DOWN}unreachable (ECONNREFUSED)` });

    const report = gateway.report();
    assert.equal(report.hosts.ui.health, 'down');
    assert.equal(report.hosts.ui.reason, `${UI_DOWN}unreachable (ECONNREFUSED)`);
    assert.equal(report.roles.triage.skipped, 1);
    assert.deepEqual(report.roles.triage.skip_reasons, [`${UI_DOWN}unreachable (ECONNREFUSED)`]);
    assert.equal(report.roles.reviewer, undefined, 'a ready role has no ledger entry until it calls');

    await gateway.preflight(['reviewer', 'refuter', 'triage']);
    assert.equal(gateway.report().roles.triage.skipped, 1, 'preflight records one skip per role however often it runs');
  });

  test('5b. preflight checks each host once, in parallel, before it prepares any role', async () => {
    const { gateway, transport } = world();
    const result = await gateway.preflight();
    assert.deepEqual(Object.keys(result), [...GATEWAY_ROLES]);
    assert.equal(transport.calls.filter((c) => c.method === 'GET').length, 2, 'review and ui, once each (escalation has no URL)');
    assert.equal(transport.calls.filter((c) => c.url.includes('192.0.2.30')).length, 0);
  });

  test('5c. a ready role names its model and host; preflight of an unknown role is a TypeError', async () => {
    const { gateway } = world();
    const result = await gateway.preflight(['grounding', 'ui-loop']);
    assert.deepEqual({ ...result.grounding }, { status: 'ready', host: 'ui', model: 'grounding-model' });
    assert.deepEqual({ ...result['ui-loop'] }, { status: 'ready', host: 'ui', model: 'ui-model' });
    await assert.rejects(gateway.preflight(['nobody']), TypeError);
  });

  test('6a. a configured model the host does not serve skips the role', async () => {
    const { gateway } = world({ config: fx.reviewConfig({ models: { reviewer: { model: 'ghost-model' } } }) });
    const result = await gateway.preflight(['reviewer']);
    assert.deepEqual({ ...result.reviewer }, { status: 'skipped', host: 'review', reason: 'model ghost-model is not served by host review' });
  });

  test('6b. an empty model with exactly one served model uses it', async () => {
    const { gateway } = world({
      config: fx.reviewConfig({ models: { reviewer: { model: '' } } }),
      routes: { [`GET ${REVIEW}/v1/models`]: fx.ok(fx.modelsList(['only-model'])) },
    });
    const result = await gateway.preflight(['reviewer']);
    assert.deepEqual({ ...result.reviewer }, { status: 'ready', host: 'review', model: 'only-model' });
  });

  test('6c. an empty model with two served models skips the role and names the setting', async () => {
    const { gateway } = world({ config: fx.reviewConfig({ models: { reviewer: { model: '' } } }) });
    const result = await gateway.preflight(['reviewer']);
    assert.equal(result.reviewer.status, 'skipped');
    assert.equal(result.reviewer.reason, 'no model set for role reviewer (review.models.reviewer.model) and host review serves 2 models');
  });

  test('7a. an unset host variable skips its roles naming it, and no request reaches that host', async () => {
    const { gateway, transport } = world({ env: fx.gatewayEnv({ review: true }) });
    const result = await gateway.preflight(['triage', 'ui-loop', 'grounding', 'reviewer']);
    for (const role of ['triage', 'ui-loop', 'grounding']) {
      assert.equal(result[role].status, 'skipped', role);
      assert.match(result[role].reason, /AOFORGE_LLM_UI_URL/, role);
    }
    assert.equal(result.reviewer.status, 'ready');
    assert.equal(transport.calls.filter((c) => c.url.startsWith(UI)).length, 0);
  });

  test('7b. escalation stays skipped while it is off, with no request, even when its URL is set', async () => {
    const { gateway, transport } = world({ env: fx.gatewayEnv({ review: true, ui: true, escalation: true }) });
    const result = await gateway.preflight(['escalation']);
    assert.equal(result.escalation.status, 'skipped');
    assert.match(result.escalation.reason, /escalation is off/);
    assert.equal(transport.calls.filter((c) => c.url.startsWith(ESCALATION)).length, 0);
  });

  test('7c. an enabled escalation with one served model is ready with it', async () => {
    const { gateway } = world({
      config: fx.reviewConfig({ escalation: { enabled: true } }),
      env: fx.gatewayEnv({ review: true, ui: true, escalation: true }),
      routes: { [`GET ${ESCALATION}/v1/models`]: fx.ok(fx.modelsList(['big-model'])) },
    });
    const result = await gateway.preflight(['escalation']);
    assert.deepEqual({ ...result.escalation }, { status: 'ready', host: 'escalation', model: 'big-model' });
  });

  test('7d. an enabled escalation with several served models and no model setting is skipped', async () => {
    const { gateway } = world({
      config: fx.reviewConfig({ escalation: { enabled: true } }),
      env: fx.gatewayEnv({ review: true, ui: true, escalation: true }),
      routes: { [`GET ${ESCALATION}/v1/models`]: fx.ok(fx.modelsList(['big-model', 'bigger-model'])) },
    });
    const result = await gateway.preflight(['escalation']);
    assert.equal(result.escalation.status, 'skipped');
    assert.match(result.escalation.reason, /no model set for role escalation/);
  });

  test('7e. a host name that is not a name a variable can be built from skips the role', async () => {
    const { gateway, transport } = world({ config: fx.reviewConfig({ models: { triage: { host: 'Bad Host!' } } }) });
    const result = await gateway.preflight(['triage']);
    assert.equal(result.triage.status, 'skipped');
    assert.match(result.triage.reason, /not a host name/);
    assert.equal(transport.calls.length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 8. Nothing leaks.

describe('secrets and endpoints stay out of every result', () => {
  test('8a. the planted key and the fixture URLs appear in no result, reason, report or formatted report', async () => {
    const echoing = {
      ...fx.unreachable(`connect to ${UI}/v1/models with Bearer ${fx.PLANTED_KEY}-ui failed`),
    };
    const { gateway } = world({
      env: fx.gatewayEnv({ review: true, ui: true, escalation: true }),
      config: fx.reviewConfig({ escalation: { enabled: true } }),
      routes: {
        [`GET ${REVIEW}/v1/models`]: fx.httpError(401, { error: { message: `bad key ${fx.PLANTED_KEY}-review at ${REVIEW}` } }),
        [`GET ${UI}/v1/models`]: echoing,
        [`GET ${ESCALATION}/v1/models`]: fx.httpError(500, { error: { message: `crash at ${ESCALATION} for ${fx.PLANTED_KEY}-escalation` } }),
      },
    });
    const preflight = await gateway.preflight();
    for (const host of ['review', 'ui', 'escalation']) {
      const health = await gateway.health(host);
      assert.equal(health.status, 'down', host);
      assert.deepEqual(leaks(health), [], `health of ${host}`);
    }
    assert.deepEqual(leaks(preflight), [], 'preflight');
    assert.deepEqual(leaks(gateway.report()), [], 'report');
    assert.deepEqual(leaks(gateway.formatReport()), [], 'formatReport');
  });

  test('8b. a healthy run leaks nothing either', async () => {
    const { gateway } = world();
    const preflight = await gateway.preflight();
    assert.deepEqual(leaks(preflight), []);
    assert.deepEqual(leaks(gateway.report()), []);
    assert.deepEqual(leaks(gateway.formatReport()), []);
  });
});
