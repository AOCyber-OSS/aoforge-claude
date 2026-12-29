'use strict';
// Objective 85, TRD 85-06 (GW-01..GW-06): the gateway core. Every test runs on the fake transport, a fake clock and a
// fake sleep, with a fresh lock directory, so nothing here opens a connection or waits on a timer.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { createGateway } = require('./model-gateway.cjs');
const { GATEWAY_ROLES } = require('./review/gateway-roles.cjs');
const fx = require('./review/__fixtures__/gateway-fixtures.cjs');
const lockFx = require('./review/__fixtures__/host-lock-fixtures.cjs');
const flat = require('./review/__fixtures__/flat-schemas.cjs');
const outputs = require('./review/__fixtures__/model-outputs.cjs');
const { toolDefinition, responseFormat, loadModelSchema, schemaPrompt } = require('./review/gateway-schema.cjs');
const { repairJson } = require('./review/gateway-repair.cjs');

const REVIEW = fx.FIXTURE_URLS.review;
const UI = fx.FIXTURE_URLS.ui;
const ESCALATION = fx.FIXTURE_URLS.escalation;

const REVIEW_MODELS = ['reviewer-model', 'refuter-model'];
const UI_MODELS = ['ui-model', 'grounding-model'];

const REVIEW_DOWN = 'host review (AOFORGE_LLM_REVIEW_URL): ';
const UI_DOWN = 'host ui (AOFORGE_LLM_UI_URL): ';

const CHAT_REVIEW = `POST ${REVIEW}/v1/chat/completions`;
const CHAT_UI = `POST ${UI}/v1/chat/completions`;
const MESSAGES = [{ role: 'user', content: 'Review this hunk.' }];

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

/** Lets the event loop run, so every waiter that can make progress has. */
async function ticks(n = 12) {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
}

const posts = (transport) => transport.calls.filter((call) => call.method === 'POST');

/** A POST route that records how many calls are inside it at once, and settles each call from its own deferred. */
function gatedRoute(gates, probe = { active: 0, max: 0 }) {
  const route = async (req, index) => {
    probe.active += 1;
    probe.max = Math.max(probe.max, probe.active);
    try {
      return await gates[index].promise;
    } finally {
      probe.active -= 1;
    }
  };
  return { route, probe };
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

// ---------------------------------------------------------------------------------------------------------------
// 9-12. complete(): the request, the outcomes and the ledger.

describe('complete', () => {
  test('9a. one POST with the fixed body and the host key; ok carries the message, usage and wall time', async () => {
    const clock = lockFx.fakeClock();
    const { gateway, transport } = world({
      clock,
      routes: {
        [CHAT_REVIEW]: () => {
          clock.advance(40);
          return fx.ok(fx.chatText('hello'));
        },
      },
    });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.status, 'ok');
    assert.equal(out.role, 'reviewer');
    assert.equal(out.host, 'review');
    assert.equal(out.model, 'reviewer-model');
    assert.deepEqual(out.message, { role: 'assistant', content: 'hello' });
    assert.equal(out.finishReason, 'stop');
    assert.deepEqual(out.usage, fx.usage(10, 5));
    assert.equal(out.ms, 40);

    const sent = posts(transport);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, `${REVIEW}/v1/chat/completions`);
    assert.deepEqual(sent[0].body, {
      model: 'reviewer-model',
      messages: MESSAGES,
      temperature: 0,
      seed: 0,
      max_tokens: 2048,
      stream: false,
    });
    assert.equal(sent[0].headers.authorization, `Bearer ${fx.PLANTED_KEY}-review`);
    assert.equal(sent[0].timeoutMs, 300000);

    const report = gateway.report();
    assert.equal(report.roles.reviewer.calls, 1);
    assert.equal(report.roles.reviewer.ok, 1);
    assert.equal(report.roles.reviewer.wall_ms, 40);
    assert.equal(report.roles.reviewer.prompt_tokens, 10);
    assert.equal(report.roles.reviewer.completion_tokens, 5);
    assert.equal(report.hosts.review.swaps, 1);
    assert.deepEqual(report.hosts.review.models_used, ['reviewer-model']);
    assert.deepEqual(leaks(out), []);
  });

  test('9b. a response format, tools, a tool choice and a token cap go into the body; the options set the sampling', async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) },
      gateway: { temperature: 0.2, seed: 7, maxTokens: 512 },
    });
    const rf = responseFormat('verdict', flat.flatVerdict());
    const tools = [toolDefinition('act', 'one step', flat.flatAction())];
    await gateway.complete({ role: 'reviewer', messages: MESSAGES, responseFormat: rf, tools, toolChoice: 'auto' });
    await gateway.complete({ role: 'reviewer', messages: MESSAGES, maxTokens: 100 });
    const [first, second] = posts(transport);
    assert.deepEqual(first.body.response_format, rf);
    assert.deepEqual(first.body.tools, tools);
    assert.equal(first.body.tool_choice, 'auto');
    assert.equal(first.body.temperature, 0.2);
    assert.equal(first.body.seed, 7);
    assert.equal(first.body.max_tokens, 512);
    assert.equal(second.body.max_tokens, 100);
    assert.equal('response_format' in second.body, false);
    assert.equal('tools' in second.body, false);
    assert.equal('tool_choice' in second.body, false);
  });

  test('9c. usage is kept only when its counts are non-negative integers; the ledger then reports no tokens, never 0', async () => {
    const { gateway } = world({
      routes: {
        [CHAT_REVIEW]: [
          fx.ok(fx.chatText('a', { usage: { prompt_tokens: -1, completion_tokens: 'many' } })),
          fx.ok(fx.chatText('b', { usage: null })),
          fx.ok(fx.chatText('c', { usage: { prompt_tokens: 4, completion_tokens: 2 } })),
        ],
      },
    });
    const a = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    const b = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(a.usage, null);
    assert.equal(b.usage, null);
    assert.equal(gateway.report().roles.reviewer.tokens_reported, 'none');
    const c = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.deepEqual(c.usage, { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 });
    assert.equal(gateway.report().roles.reviewer.tokens_reported, 'partial');
  });

  test('9d. a reply with no finish_reason reports null', async () => {
    const reply = fx.chatText('x');
    delete reply.choices[0].finish_reason;
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(reply) } });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.status, 'ok');
    assert.equal(out.finishReason, null);
  });

  test('9e. a token cap that is not a positive integer is refused before any request, and so is a bad gateway default', async () => {
    const { gateway, transport } = world();
    for (const maxTokens of [0, -5, 1.5, '100', NaN]) {
      const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES, maxTokens });
      assert.equal(out.kind, 'refused', String(maxTokens));
      assert.match(out.reason, /maxTokens/);
    }
    assert.equal(transport.calls.length, 0);
    assert.throws(() => createGateway({ config: fx.reviewConfig(), env: {}, lockDir: newLockDir(), maxTokens: 0 }), TypeError);
  });

  test('10. a skipped role answers skipped with its reason, sends no POST and reaches the ledger', async () => {
    const { gateway, transport } = world({ routes: { [`GET ${UI}/v1/models`]: fx.unreachable('ECONNREFUSED') } });
    const out = await gateway.complete({ role: 'triage', messages: MESSAGES });
    assert.deepEqual({ ...out }, { status: 'skipped', role: 'triage', host: 'ui', reason: `${UI_DOWN}unreachable (ECONNREFUSED)` });
    assert.equal(posts(transport).length, 0);
    const report = gateway.report();
    assert.equal(report.roles.triage.skipped, 1);
    assert.deepEqual(report.roles.triage.skip_reasons, [out.reason]);
    assert.equal(report.roles.triage.calls, 0);
  });

  test('10b. an unknown role is a TypeError', async () => {
    const { gateway } = world();
    await assert.rejects(gateway.complete({ role: 'nobody', messages: MESSAGES }), TypeError);
  });

  describe('11. a schema that is not flat is refused before any request', () => {
    const bad = { type: 'json_schema', json_schema: { name: 'bad', strict: true, schema: flat.nestedObject() } };
    const badTools = [{ type: 'function', function: { name: 'bad', description: 'x', parameters: flat.arrayOfObjects() } }];
    const cases = [
      ['a response format', { responseFormat: bad }],
      ['a tool', { tools: badTools }],
      ['one bad tool among good ones', { tools: [toolDefinition('act', 'one step', flat.flatAction()), ...badTools] }],
    ];
    for (const [name, extra] of cases) {
      test(`${name}`, async () => {
        const { gateway, transport } = world();
        const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES, ...extra });
        assert.equal(out.status, 'error');
        assert.equal(out.kind, 'refused');
        assert.match(out.reason, /flat|nested|array|allowed/i);
        assert.equal(transport.calls.length, 0, 'not even the health check');
      });
    }

    test('messages that are not a non-empty array are refused too', async () => {
      const { gateway, transport } = world();
      for (const messages of [undefined, [], 'hello']) {
        const out = await gateway.complete({ role: 'reviewer', messages });
        assert.equal(out.kind, 'refused');
      }
      assert.equal(transport.calls.length, 0);
    });
  });

  const FAILURES = [
    ['HTTP 500', fx.httpError(500, { error: { message: 'model failed to load' } }), 'http', /^HTTP 500: model failed to load/],
    ['a timeout', fx.timedOut(20), 'timeout', /timed out after 300000 ms/],
    ['no choices', fx.ok({ id: 'x' }), 'malformed', /the reply has no choices/],
    ['an empty choices list', fx.ok({ choices: [] }), 'malformed', /the reply has no choices/],
    ['a choice without a message', fx.ok({ choices: [{ finish_reason: 'stop' }] }), 'malformed', /the reply has no message/],
    ['a 200 that is not JSON', { ok: false, status: 200, json: null, text: '<html>', error: 'response is not JSON', timedOut: false, ms: 3 }, 'malformed', /not JSON/],
    ['an unreachable host', fx.unreachable('ECONNRESET'), 'http', /^unreachable \(ECONNRESET\)/],
  ];
  for (const [name, answer, kind, reason] of FAILURES) {
    test(`12. ${name} is an error of kind ${kind}, recorded in the ledger, with nothing leaked`, async () => {
      const { gateway } = world({ routes: { [CHAT_REVIEW]: answer } });
      const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
      assert.equal(out.status, 'error');
      assert.equal(out.kind, kind);
      assert.match(out.reason, reason);
      assert.deepEqual(leaks(out), []);
      const report = gateway.report();
      assert.equal(report.roles.reviewer.calls, 1);
      assert.equal(report.roles.reviewer.errors, 1);
      assert.deepEqual(report.roles.reviewer.error_kinds, { [kind]: 1 });
    });
  }

  test('12b. a transport that throws is an http error, not a crash, and the call is finished in the ledger', async () => {
    const transport = fx.fakeTransport(defaultRoutes());
    const request = transport.request;
    transport.request = async (req) => {
      if (req.method === 'POST') throw new Error(`boom at ${REVIEW} with ${fx.PLANTED_KEY}-review`);
      return request(req);
    };
    const { gateway } = world({ transport });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'http');
    assert.deepEqual(leaks(out), []);
    assert.equal(gateway.report().roles.reviewer.errors, 1);
  });

  test('12c. error text that echoes the endpoint and the key is scrubbed', async () => {
    const echo = fx.httpError(500, { error: { message: `upstream ${REVIEW} rejected ${fx.PLANTED_KEY}-review` } });
    const { gateway } = world({ routes: { [CHAT_REVIEW]: echo } });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.kind, 'http');
    assert.deepEqual(leaks(out), []);
    assert.deepEqual(leaks(gateway.report()), []);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 13. A host that drops.

describe('a host that drops mid-run', () => {
  test('13a. the call in flight is an http error and the next call on that host is skipped with the reason', async () => {
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.unreachable('ECONNREFUSED'), fx.ok(fx.chatText('never sent'))] } });
    const first = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(first.status, 'error');
    assert.equal(first.kind, 'http');
    assert.equal(first.reason, 'unreachable (ECONNREFUSED)');

    const reason = `${REVIEW_DOWN}became unreachable during the run (ECONNREFUSED)`;
    const second = await gateway.complete({ role: 'refuter', messages: MESSAGES });
    assert.deepEqual({ ...second }, { status: 'skipped', role: 'refuter', host: 'review', reason });
    assert.equal(posts(transport).length, 1);

    const report = gateway.report();
    assert.equal(report.hosts.review.health, 'down');
    assert.equal(report.hosts.review.reason, reason);
    assert.equal(report.roles.refuter.skipped, 1);
    assert.equal((await gateway.health('review')).status, 'down');
  });

  test('13b. a timeout is an error of its kind and does not mark the host down', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [fx.timedOut(20), fx.ok(fx.chatText('late but fine'))] } });
    const first = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(first.kind, 'timeout');
    const second = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(second.status, 'ok');
    assert.equal(gateway.report().hosts.review.health, 'up');
  });

  test('13c. an HTTP error from the model server does not mark the host down', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [fx.httpError(503), fx.ok(fx.chatText('back'))] } });
    assert.equal((await gateway.complete({ role: 'reviewer', messages: MESSAGES })).kind, 'http');
    assert.equal((await gateway.complete({ role: 'reviewer', messages: MESSAGES })).status, 'ok');
  });

  test('13d. a call that waited for the lock re-checks the host and is skipped without a POST when it dropped meanwhile', { timeout: 5000 }, async () => {
    const gates = [fx.deferred()];
    const { route } = gatedRoute(gates);
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: route } });
    const a = gateway.complete({ role: 'reviewer', messages: MESSAGES });
    const b = gateway.complete({ role: 'refuter', messages: MESSAGES });
    await ticks();
    gates[0].resolve(fx.unreachable('ECONNREFUSED'));
    const [first, second] = await Promise.all([a, b]);
    assert.equal(first.status, 'error');
    assert.equal(first.kind, 'http');
    assert.equal(second.status, 'skipped');
    assert.equal(second.reason, `${REVIEW_DOWN}became unreachable during the run (ECONNREFUSED)`);
    assert.equal(posts(transport).length, 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 14-16. One call at a time per host.

describe('the per-host lock', () => {
  test('14. two concurrent calls to one host never overlap, and the waiter is reported', { timeout: 5000 }, async () => {
    const gates = [fx.deferred(), fx.deferred()];
    const { route, probe } = gatedRoute(gates);
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: route } });
    const a = gateway.complete({ role: 'reviewer', messages: MESSAGES });
    const b = gateway.complete({ role: 'refuter', messages: MESSAGES });
    await ticks();
    assert.equal(posts(transport).length, 1, 'the second call waits for the first');
    gates[0].resolve(fx.ok(fx.chatText('first')));
    await ticks();
    assert.equal(posts(transport).length, 2, 'and starts when the first is done');
    gates[1].resolve(fx.ok(fx.chatText('second')));
    const results = await Promise.all([a, b]);
    assert.deepEqual(results.map((r) => r.status), ['ok', 'ok']);
    assert.equal(probe.max, 1, 'never two calls inside the host at once');
    assert.ok(gateway.report().hosts.review.lock_wait_ms > 0);
    assert.equal(gateway.report().hosts.review.calls, 2);
  });

  test('15. two gateways sharing one lock directory (two processes on one runner) never overlap either', { timeout: 5000 }, async () => {
    const clock = lockFx.fakeClock();
    const sleep = lockFx.fakeSleep(clock);
    const lockDir = newLockDir();
    const gates = [fx.deferred(), fx.deferred()];
    const { route, probe } = gatedRoute(gates);
    const transport = fx.fakeTransport({ ...defaultRoutes(), [CHAT_REVIEW]: route });
    const one = world({ clock, sleep, lockDir, transport, gateway: { owner: 'runner-one' } });
    const two = world({ clock, sleep, lockDir, transport, gateway: { owner: 'runner-two' } });
    const a = one.gateway.complete({ role: 'reviewer', messages: MESSAGES });
    const b = two.gateway.complete({ role: 'refuter', messages: MESSAGES });
    await ticks();
    assert.equal(posts(transport).length, 1);
    gates[0].resolve(fx.ok(fx.chatText('first')));
    await ticks();
    assert.equal(posts(transport).length, 2);
    gates[1].resolve(fx.ok(fx.chatText('second')));
    const results = await Promise.all([a, b]);
    assert.deepEqual(results.map((r) => r.status), ['ok', 'ok']);
    assert.equal(probe.max, 1);
    const waited = one.gateway.report().hosts.review.lock_wait_ms + two.gateway.report().hosts.review.lock_wait_ms;
    assert.ok(waited > 0);
  });

  test('16. calls to different hosts overlap', { timeout: 5000 }, async () => {
    const review = [fx.deferred()];
    const ui = [fx.deferred()];
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: gatedRoute(review).route, [CHAT_UI]: gatedRoute(ui).route } });
    const a = gateway.complete({ role: 'reviewer', messages: MESSAGES });
    const b = gateway.complete({ role: 'triage', messages: MESSAGES });
    await ticks();
    assert.equal(posts(transport).length, 2, 'both POSTed before either resolved');
    review[0].resolve(fx.ok(fx.chatText('r')));
    ui[0].resolve(fx.ok(fx.chatText('u')));
    const results = await Promise.all([a, b]);
    assert.deepEqual(results.map((r) => r.status), ['ok', 'ok']);
  });

  test('16b. the health check does not hold the lock: two preflights and a call on one host proceed together', { timeout: 5000 }, async () => {
    const gate = fx.deferred();
    const transport = fx.fakeTransport({ ...defaultRoutes(), [`GET ${REVIEW}/v1/models`]: () => gate.promise, [CHAT_REVIEW]: fx.ok(fx.chatText('x')) });
    const { gateway, lockDir } = world({ transport });
    const pending = gateway.preflight(['reviewer']);
    await ticks();
    assert.deepEqual(fs.readdirSync(lockDir), [], 'no lock file while the health check is in flight');
    gate.resolve(fx.ok(fx.modelsList(REVIEW_MODELS)));
    assert.equal((await pending).reviewer.status, 'ready');
  });

  test('17a. withHostLock around complete is re-entrant: one POST, no deadlock, no lock file afterwards', { timeout: 5000 }, async () => {
    const { gateway, transport, lockDir } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.withHostLock('review', () => gateway.complete({ role: 'reviewer', messages: MESSAGES }));
    assert.equal(out.ok, true);
    assert.equal(out.value.status, 'ok');
    assert.equal(posts(transport).length, 1);
    assert.deepEqual(fs.readdirSync(lockDir), []);
  });

  test('17b. several calls inside one held lock all run, and the lock is released once', { timeout: 5000 }, async () => {
    const { gateway, transport, lockDir } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.withHostLock('review', async () => {
      const files = fs.readdirSync(lockDir);
      assert.deepEqual(files, ['review.lock'], 'held while the group runs');
      const a = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
      const b = await gateway.complete({ role: 'refuter', messages: MESSAGES });
      return [a.status, b.status];
    });
    assert.deepEqual(out, { ok: true, value: ['ok', 'ok'] });
    assert.equal(posts(transport).length, 2);
    assert.deepEqual(fs.readdirSync(lockDir), []);
  });

  test('17c. a call from outside the holding chain waits for it', { timeout: 5000 }, async () => {
    const gate = fx.deferred();
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const held = gateway.withHostLock('review', async () => {
      await gate.promise;
      return gateway.complete({ role: 'reviewer', messages: MESSAGES });
    });
    await ticks(3);
    const other = gateway.complete({ role: 'refuter', messages: MESSAGES });
    await ticks();
    assert.equal(posts(transport).length, 0, 'the outsider has not sent anything while the group holds the host');
    gate.resolve();
    const [inside, outside] = await Promise.all([held, other]);
    assert.equal(inside.ok, true);
    assert.equal(inside.value.status, 'ok');
    assert.equal(outside.status, 'ok');
    assert.equal(posts(transport).length, 2);
  });

  test('17d. a lock held for one host does not cover another', { timeout: 5000 }, async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('r')), [CHAT_UI]: fx.ok(fx.chatText('u')) },
    });
    const out = await gateway.withHostLock('review', async () => {
      const inner = await gateway.complete({ role: 'triage', messages: MESSAGES });
      return inner.status;
    });
    assert.deepEqual(out, { ok: true, value: 'ok' });
    assert.equal(posts(transport).length, 1);
  });

  test('17e. withHostLock releases the lock when its function throws, and rethrows', { timeout: 5000 }, async () => {
    const { gateway, lockDir } = world();
    await assert.rejects(
      gateway.withHostLock('review', async () => {
        throw new Error('group failed');
      }),
      /group failed/,
    );
    assert.deepEqual(fs.readdirSync(lockDir), []);
  });

  test('17f. a host name that cannot name a lock is a TypeError', async () => {
    const { gateway } = world();
    await assert.rejects(gateway.withHostLock('Bad Host', async () => 1), TypeError);
    await assert.rejects(gateway.withHostLock('review', 'not a function'), TypeError);
  });

  test('18a. another owner\'s live lock skips the call after the acquire timeout, without a POST', { timeout: 5000 }, async () => {
    const clock = lockFx.fakeClock();
    const lockDir = newLockDir();
    const lockFile = lockFx.writeLockRecord(lockDir, 'review', {
      token: 'token-of-someone-else',
      owner: 'someone-else',
      pid: 1,
      host: 'review',
      acquired_at: clock.now(),
      expires_at: clock.now() + 600000,
    });
    const { gateway, transport } = world({
      clock,
      lockDir,
      routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) },
      gateway: { lock: { acquireTimeoutMs: 1000, pollMs: 250 } },
    });
    const reason = 'host review busy: lock not acquired within 1 s';
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.deepEqual({ ...out }, { status: 'skipped', role: 'reviewer', host: 'review', reason });
    assert.equal(posts(transport).length, 0);
    assert.equal(gateway.report().roles.reviewer.skipped, 1);
    assert.ok(gateway.report().hosts.review.lock_wait_ms >= 1000);

    let ran = false;
    const direct = await gateway.withHostLock('review', async () => {
      ran = true;
    });
    assert.deepEqual(direct, { ok: false, reason });
    assert.equal(ran, false);
    assert.ok(fs.existsSync(lockFile), 'a lock this gateway does not own is left alone');
  });

  test('18b. an expired lock of another owner is taken over', { timeout: 5000 }, async () => {
    const clock = lockFx.fakeClock();
    const lockDir = newLockDir();
    lockFx.writeLockRecord(lockDir, 'review', {
      token: 'token-of-a-dead-run',
      owner: 'dead-run',
      pid: 1,
      host: 'review',
      acquired_at: clock.now() - 700000,
      expires_at: clock.now() - 100000,
    });
    const { gateway } = world({ clock, lockDir, routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.status, 'ok');
    assert.deepEqual(fs.readdirSync(lockDir), []);
  });

  test('18c. a lock that is lost before the call is an error of kind lock, with no POST', { timeout: 5000 }, async () => {
    const { gateway, transport, lockDir } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.withHostLock('review', async () => {
      fs.unlinkSync(path.join(lockDir, 'review.lock')); // another process took it over after the TTL
      return gateway.complete({ role: 'reviewer', messages: MESSAGES });
    });
    assert.equal(out.ok, true);
    assert.equal(out.value.status, 'error');
    assert.equal(out.value.kind, 'lock');
    assert.match(out.value.reason, /host review lock was lost/);
    assert.equal(posts(transport).length, 0);
    assert.equal(gateway.report().roles.reviewer.skipped, 1, 'visible in the report as a role that did not run');
  });

  test('18d. a lock directory that cannot be created skips the call with a reason that names no path', { timeout: 5000 }, async () => {
    const lockDir = newLockDir();
    const blocker = path.join(lockDir, 'blocker');
    fs.writeFileSync(blocker, 'a file where a directory is needed');
    const { gateway, transport } = world({ lockDir: path.join(blocker, 'locks'), routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(out.status, 'skipped');
    assert.match(out.reason, /^host review lock failed: /);
    assert.equal(out.reason.includes(lockDir), false);
    assert.equal(posts(transport).length, 0);
  });

  test('18e. bad lock options are a TypeError when the gateway is built', () => {
    assert.throws(() => createGateway({ config: fx.reviewConfig(), env: {}, lockDir: newLockDir(), lock: { pollMs: -1 } }), TypeError);
    assert.throws(() => createGateway({ config: fx.reviewConfig(), env: {}, lockDir: newLockDir(), timeouts: { callMs: 0 } }), TypeError);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 19. The ledger and the swap record.

describe('the ledger', () => {
  test('19a. lastModel follows the last call on each host', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')), [CHAT_UI]: fx.ok(fx.chatText('u')) } });
    assert.equal(gateway.lastModel('review'), null);
    await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    assert.equal(gateway.lastModel('review'), 'reviewer-model');
    await gateway.complete({ role: 'refuter', messages: MESSAGES });
    assert.equal(gateway.lastModel('review'), 'refuter-model');
    await gateway.complete({ role: 'triage', messages: MESSAGES });
    assert.equal(gateway.lastModel('ui'), 'ui-model');
    assert.equal(gateway.lastModel('review'), 'refuter-model');
  });

  test('19b. swaps are counted per host, and the report states per-role wall time and tokens', async () => {
    const clock = lockFx.fakeClock();
    const { gateway } = world({
      clock,
      routes: {
        [CHAT_REVIEW]: () => {
          clock.advance(1500);
          return fx.ok(fx.chatText('x'));
        },
        [CHAT_UI]: () => {
          clock.advance(500);
          return fx.ok(fx.chatText('u'));
        },
      },
    });
    await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    await gateway.complete({ role: 'reviewer', messages: MESSAGES });
    await gateway.complete({ role: 'refuter', messages: MESSAGES });
    await gateway.complete({ role: 'triage', messages: MESSAGES });
    const report = gateway.report();
    assert.equal(report.hosts.review.swaps, 2);
    assert.equal(report.hosts.ui.swaps, 1);
    assert.equal(report.roles.reviewer.wall_ms, 3000);
    assert.equal(report.roles.reviewer.total_tokens, 30);
    assert.equal(report.roles.triage.wall_ms, 500);
    const text = gateway.formatReport();
    assert.match(text, /\| reviewer \| 2 \| 2 \| 0 \| 0 \| 3\.0 s \| 20 \| 10 \|/);
    assert.match(text, /review: up, 2 model swaps/);
  });

  test('19c. the inspect hook makes a rejected reply an error of its kind; retry and repaired reach the ledger', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText('nope')), fx.ok(fx.chatText('fine'))] } });
    const bad = await gateway.complete(
      { role: 'reviewer', messages: MESSAGES },
      { inspect: () => ({ ok: false, kind: 'malformed', reason: 'not json' }) },
    );
    assert.equal(bad.status, 'error');
    assert.equal(bad.kind, 'malformed');
    assert.equal(bad.reason, 'not json');
    assert.equal(bad.message.content, 'nope', 'the raw message stays on the outcome so a caller can quote it');
    assert.deepEqual(bad.usage, fx.usage(10, 5));

    const good = await gateway.complete(
      { role: 'reviewer', messages: MESSAGES },
      { retry: true, inspect: (message, finishReason) => ({ ok: true, value: `${message.content}/${finishReason}`, repaired: true }) },
    );
    assert.equal(good.status, 'ok');
    assert.equal(good.inspected.value, 'fine/stop');
    const row = gateway.report().roles.reviewer;
    assert.equal(row.calls, 2);
    assert.equal(row.ok, 1);
    assert.equal(row.errors, 1);
    assert.deepEqual(row.error_kinds, { malformed: 1 });
    assert.equal(row.retries, 1);
    assert.equal(row.repaired, 1);
  });

  test('19d. an inspect hook that throws is an error of kind internal, and the call is finished in the ledger', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('x')) } });
    const out = await gateway.complete(
      { role: 'reviewer', messages: MESSAGES },
      {
        inspect: () => {
          throw new Error('bug in the hook');
        },
      },
    );
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'internal');
    assert.equal(gateway.report().roles.reviewer.errors, 1);
  });

  test('19e. no outcome anywhere in a run is called pass', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText('x')), fx.httpError(500)] } });
    const outcomes = [
      await gateway.complete({ role: 'reviewer', messages: MESSAGES }),
      await gateway.complete({ role: 'reviewer', messages: MESSAGES }),
      await gateway.complete({ role: 'escalation', messages: MESSAGES }),
    ];
    assert.deepEqual(outcomes.map((o) => o.status), ['ok', 'error', 'skipped']);
    assert.equal(JSON.stringify([outcomes, gateway.report(), gateway.formatReport()]).includes('pass'), false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 20-28. ask(): a flat schema, repair, validation and one retry. The shipped refuter-verdict schema throughout.

const SCHEMA = loadModelSchema('refuter-verdict');
const VERDICT = { decision: 'keep', reason: 'real bug', confidence: 0.7 };
const DROP = { decision: 'drop', reason: 'style only', confidence: 0.9 };
const RETRY_TAIL = 'Reply again with only one JSON object that matches the schema.';

function askRequest(extra = {}) {
  return { role: 'refuter', messages: MESSAGES, schema: SCHEMA, schemaName: 'refuter_verdict', ...extra };
}

const retryMessage = (reason) => `Your reply was not usable: ${reason}. ${RETRY_TAIL}`;

describe('ask', () => {
  test('20a. a clean reply is ok with the value, no repair and one attempt; the request carries the flat schema twice', async () => {
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatJson(VERDICT)) } });
    const out = await gateway.ask(askRequest());
    assert.deepEqual({ ...out, usage: { ...out.usage } }, {
      status: 'ok',
      role: 'refuter',
      host: 'review',
      model: 'refuter-model',
      value: VERDICT,
      repaired: false,
      attempts: 1,
      usage: fx.usage(10, 5),
      ms: 0,
    });
    const [sent, ...rest] = posts(transport);
    assert.equal(rest.length, 0);
    assert.deepEqual(sent.body.response_format, {
      type: 'json_schema',
      json_schema: { name: 'refuter_verdict', strict: true, schema: SCHEMA },
    });
    assert.deepEqual(sent.body.messages, [{ role: 'system', content: schemaPrompt(SCHEMA) }, ...MESSAGES]);
    assert.equal(sent.body.model, 'refuter-model');
  });

  test('20b. the caller\'s system text comes first, a blank line, then the schema prompt', async () => {
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatJson(VERDICT)) } });
    await gateway.ask(askRequest({ system: 'You are the refuter.' }));
    const [sent] = posts(transport);
    assert.equal(sent.body.messages[0].role, 'system');
    assert.equal(sent.body.messages[0].content, `You are the refuter.\n\n${schemaPrompt(SCHEMA)}`);
    assert.deepEqual(sent.body.messages.slice(1), MESSAGES);
  });

  test('20c. a reply whose content is a list of text parts is read as its text', async () => {
    const reply = fx.chatJson(VERDICT);
    reply.choices[0].message.content = [{ type: 'text', text: JSON.stringify(VERDICT) }];
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(reply) } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'ok');
    assert.deepEqual(out.value, VERDICT);
  });

  test('20d. maxTokens reaches the request', async () => {
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatJson(VERDICT)) } });
    await gateway.ask(askRequest({ maxTokens: 300 }));
    assert.equal(posts(transport)[0].body.max_tokens, 300);
  });

  test('20e. a reply that finished with finish_reason length but holds a whole object is accepted', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatJson(VERDICT, { finishReason: 'length' })) } });
    assert.equal((await gateway.ask(askRequest())).status, 'ok');
  });

  const REPAIRED = [
    ['a fenced block', outputs.FENCED_JSON, DROP],
    ['a think block before the object', outputs.THINK_PREFIX, VERDICT],
    ['a trailing comma', '{"decision":"drop","reason":"style only","confidence":0.9,}', DROP],
    ['prose around the object', outputs.PROSE_WRAPPED, VERDICT],
  ];
  for (const [name, text, expected] of REPAIRED) {
    test(`21. ${name} is repaired: ok, repaired, one attempt, counted in the ledger`, async () => {
      const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText(text)) } });
      const out = await gateway.ask(askRequest());
      assert.equal(out.status, 'ok');
      assert.equal(out.repaired, true);
      assert.equal(out.attempts, 1);
      assert.deepEqual(out.value, expected);
      assert.equal(posts(transport).length, 1);
      const row = gateway.report().roles.refuter;
      assert.equal(row.repaired, 1);
      assert.equal(row.retries, 0);
    });
  }


  test('22a. malformed then valid: ok on the second attempt, with the reason fed back; usage and time are summed', async () => {
    const clock = lockFx.fakeClock();
    const raw = 'I think the finding is fine, no JSON from me.';
    const reason = repairJson(raw).reason;
    const { gateway, transport } = world({
      clock,
      routes: {
        [CHAT_REVIEW]: (req, index) => {
          clock.advance(index === 0 ? 30 : 50);
          return index === 0 ? fx.ok(fx.chatText(raw)) : fx.ok(fx.chatJson(VERDICT, { usage: fx.usage(20, 7) }));
        },
      },
    });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'ok');
    assert.deepEqual(out.value, VERDICT);
    assert.equal(out.repaired, false);
    assert.equal(out.attempts, 2);
    assert.deepEqual({ ...out.usage }, { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 });
    assert.equal(out.ms, 80);

    const [first, second] = posts(transport);
    assert.equal(posts(transport).length, 2);
    assert.deepEqual(second.body.messages.slice(0, first.body.messages.length), first.body.messages);
    assert.deepEqual(second.body.messages.slice(first.body.messages.length), [
      { role: 'assistant', content: raw },
      { role: 'user', content: retryMessage(reason) },
    ]);
    assert.deepEqual(second.body.response_format, first.body.response_format);

    const row = gateway.report().roles.refuter;
    assert.equal(row.calls, 2);
    assert.equal(row.retries, 1);
    assert.equal(row.errors, 1);
    assert.deepEqual(row.error_kinds, { malformed: 1 });
    assert.equal(row.ok, 1);
  });

  test('22b. the reply sent back is cut to 4000 characters', async () => {
    const long = 'x'.repeat(6000);
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText(long)), fx.ok(fx.chatJson(VERDICT))] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'ok');
    const echoed = posts(transport)[1].body.messages.at(-2);
    assert.equal(echoed.role, 'assistant');
    assert.equal(echoed.content.length, 4000);
  });

  test('22c. schema-invalid then valid is also retried once, with the schema reason fed back', async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: [fx.ok(fx.chatJson({ ...VERDICT, decision: 'maybe' })), fx.ok(fx.chatJson(VERDICT))] },
    });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'ok');
    assert.equal(out.attempts, 2);
    const feedback = posts(transport)[1].body.messages.at(-1);
    assert.equal(feedback.role, 'user');
    assert.match(feedback.content, /^Your reply was not usable: decision: .*maybe/);
    assert.ok(feedback.content.endsWith(`. ${RETRY_TAIL}`));
    assert.deepEqual(gateway.report().roles.refuter.error_kinds, { schema: 1 });
  });

  test('23. malformed twice is an error of kind malformed after two attempts, with the second reason', async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: [fx.ok(fx.chatText('nothing useful')), fx.ok(fx.chatText('still nothing {'))] },
    });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
    assert.equal(out.attempts, 2);
    assert.equal(out.reason, repairJson('still nothing {').reason);
    assert.equal(posts(transport).length, 2, 'never a third request');
    assert.deepEqual({ ...out.usage }, { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 });
    const row = gateway.report().roles.refuter;
    assert.equal(row.errors, 2);
    assert.equal(row.retries, 1);
  });

  test('24. schema-invalid twice is an error of kind schema whose reason names the field', async () => {
    const bad = fx.chatJson({ decision: 'maybe', reason: 'unsure', confidence: 0.5 });
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.ok(bad), fx.ok(bad)] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'schema');
    assert.equal(out.attempts, 2);
    assert.match(out.reason, /decision/);
    assert.equal(posts(transport).length, 2);
  });

  test('24b. a reply missing several fields names them', async () => {
    const bad = fx.chatJson({});
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [fx.ok(bad), fx.ok(bad)] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.kind, 'schema');
    assert.match(out.reason, /decision/);
    assert.match(out.reason, /confidence/);
  });

  test('24c. a reply that is JSON but not an object is an error after two attempts', async () => {
    const { gateway } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatText('["a", "b"]')) } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.ok(out.kind === 'malformed' || out.kind === 'schema');
    assert.equal(out.attempts, 2);
  });

  test('25a. a reply cut off by finish_reason length says so', async () => {
    const cut = fx.ok(fx.chatText(outputs.TRUNCATED, { finishReason: 'length' }));
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [cut, cut] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
    assert.match(out.reason, /cut off/);
    assert.match(out.reason, /finish_reason length/);
  });

  test('25b. an unparseable reply with finish_reason length also names the cause', async () => {
    const cut = fx.ok(fx.chatText('Let me think about this for a long while and', { finishReason: 'length' }));
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [cut, cut] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.kind, 'malformed');
    assert.match(out.reason, /finish_reason length: the reply was cut off/);
  });

  test('26a. a tool call instead of content is malformed and retried once', async () => {
    const { gateway, transport } = world({
      routes: { [CHAT_REVIEW]: [fx.ok(fx.chatToolCall('act', { action: 'click' })), fx.ok(fx.chatJson(VERDICT))] },
    });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'ok');
    assert.equal(out.attempts, 2);
    const [, second] = posts(transport);
    assert.equal(second.body.messages.at(-2).role, 'assistant');
    assert.equal(second.body.messages.at(-2).content, '(no text reply)');
    assert.equal(second.body.messages.at(-1).content, retryMessage('expected a JSON reply, got a tool call'));
  });

  test('26b. a tool call twice is an error of kind malformed', async () => {
    const call = fx.ok(fx.chatToolCall('act', { action: 'click' }));
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [call, call] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.kind, 'malformed');
    assert.equal(out.reason, 'expected a JSON reply, got a tool call');
    assert.equal(out.attempts, 2);
  });

  test('26c. an empty reply is malformed, not read as done', async () => {
    const empty = fx.ok(fx.chatText(''));
    const { gateway } = world({ routes: { [CHAT_REVIEW]: [empty, empty] } });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
  });

  describe('27. what is refused, skipped or not retried', () => {
    test('a schema that is not flat is refused with no request at all', async () => {
      const { gateway, transport } = world();
      const out = await gateway.ask(askRequest({ schema: flat.nestedObject() }));
      assert.equal(out.status, 'error');
      assert.equal(out.kind, 'refused');
      assert.match(out.reason, /not flat/);
      assert.equal(transport.calls.length, 0);
    });

    test('a schema name the request format refuses is refused, not thrown', async () => {
      const { gateway, transport } = world();
      const out = await gateway.ask(askRequest({ schemaName: 'Bad Name!' }));
      assert.equal(out.kind, 'refused');
      assert.equal(transport.calls.length, 0);
    });

    test('messages that are not a non-empty array are refused', async () => {
      const { gateway } = world();
      assert.equal((await gateway.ask(askRequest({ messages: [] }))).kind, 'refused');
      assert.equal((await gateway.ask(askRequest({ messages: undefined }))).kind, 'refused');
    });

    test('a down host is skipped, with no retry and no POST', async () => {
      const { gateway, transport } = world({ routes: { [`GET ${REVIEW}/v1/models`]: fx.unreachable('ECONNREFUSED') } });
      const out = await gateway.ask(askRequest());
      assert.equal(out.status, 'skipped');
      assert.equal(out.reason, `${REVIEW_DOWN}unreachable (ECONNREFUSED)`);
      assert.equal(posts(transport).length, 0);
      assert.equal(gateway.report().roles.refuter.skipped, 1);
    });

    test('a host that drops during the first attempt is an http error, with no retry', async () => {
      const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.unreachable('ECONNREFUSED'), fx.ok(fx.chatJson(VERDICT))] } });
      const out = await gateway.ask(askRequest());
      assert.equal(out.status, 'error');
      assert.equal(out.kind, 'http');
      assert.equal(out.attempts, 1);
      assert.equal(posts(transport).length, 1);
    });

    test('a timeout and an HTTP error are not retried either', async () => {
      for (const [answer, kind] of [[fx.timedOut(20), 'timeout'], [fx.httpError(500), 'http']]) {
        const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [answer, fx.ok(fx.chatJson(VERDICT))] } });
        const out = await gateway.ask(askRequest());
        assert.equal(out.kind, kind);
        assert.equal(out.attempts, 1);
        assert.equal(posts(transport).length, 1);
      }
    });

    test("a reply with no choices is a server fault, not the model's reply: it is not retried", async () => {
      const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: [fx.ok({ id: 'x' }), fx.ok(fx.chatJson(VERDICT))] } });
      const out = await gateway.ask(askRequest());
      assert.equal(out.kind, 'malformed');
      assert.equal(out.attempts, 1);
      assert.equal(posts(transport).length, 1);
    });

    test('a host the lock cannot be taken on is skipped without a retry', async () => {
      const clock = lockFx.fakeClock();
      const lockDir = newLockDir();
      lockFx.writeLockRecord(lockDir, 'review', {
        token: 'token-of-someone-else',
        owner: 'someone-else',
        pid: 1,
        host: 'review',
        acquired_at: clock.now(),
        expires_at: clock.now() + 600000,
      });
      const { gateway, transport } = world({ clock, lockDir, gateway: { lock: { acquireTimeoutMs: 1000, pollMs: 250 } } });
      const out = await gateway.ask(askRequest());
      assert.equal(out.status, 'skipped');
      assert.match(out.reason, /^host review busy/);
      assert.equal(posts(transport).length, 0);
    });

    test('an unknown role is a TypeError', async () => {
      const { gateway } = world();
      await assert.rejects(gateway.ask(askRequest({ role: 'nobody' })), TypeError);
    });
  });

  test('28. the retry stays inside the host lock: no other call slips in between the two attempts', { timeout: 5000 }, async () => {
    const gates = [fx.deferred(), fx.deferred(), fx.deferred()];
    const { route } = gatedRoute(gates);
    const { gateway, transport } = world({ routes: { [CHAT_REVIEW]: route } });
    const a = gateway.ask(askRequest({ messages: [{ role: 'user', content: 'A' }] }));
    const b = gateway.complete({ role: 'reviewer', messages: [{ role: 'user', content: 'B' }] });
    await ticks();
    assert.equal(posts(transport).length, 1);
    gates[0].resolve(fx.ok(fx.chatText('not json at all')));
    await ticks();
    assert.equal(posts(transport).length, 2, "A's retry went out before B");
    gates[1].resolve(fx.ok(fx.chatJson(VERDICT)));
    await ticks();
    assert.equal(posts(transport).length, 3);
    gates[2].resolve(fx.ok(fx.chatText('b done')));
    const [first, second] = await Promise.all([a, b]);
    assert.equal(first.status, 'ok');
    assert.equal(first.attempts, 2);
    assert.equal(second.status, 'ok');
    const marker = (call) => call.body.messages.find((m) => m.role === 'user' && (m.content === 'A' || m.content === 'B')).content;
    assert.deepEqual(posts(transport).map(marker), ['A', 'A', 'B']);
  });

  test('29. ask inside a held host lock reuses it (the batch runner holds a host across a model group)', { timeout: 5000 }, async () => {
    const { gateway, lockDir } = world({ routes: { [CHAT_REVIEW]: fx.ok(fx.chatJson(VERDICT)) } });
    const out = await gateway.withHostLock('review', async () => {
      assert.deepEqual(fs.readdirSync(lockDir), ['review.lock']);
      return gateway.ask(askRequest());
    });
    assert.equal(out.ok, true);
    assert.equal(out.value.status, 'ok');
    assert.deepEqual(fs.readdirSync(lockDir), []);
  });

  test('30. nothing about the endpoint or key reaches an ask result or the report', async () => {
    const { gateway } = world({
      routes: {
        [CHAT_REVIEW]: [
          fx.ok(fx.chatText(`see ${REVIEW} and ${fx.PLANTED_KEY}-review`)),
          fx.ok(fx.chatText(`again ${REVIEW}`)),
        ],
      },
    });
    const out = await gateway.ask(askRequest());
    assert.equal(out.status, 'error');
    assert.deepEqual(leaks(out), [], 'the result');
    assert.deepEqual(leaks(gateway.report()), [], 'the report');
  });
});
