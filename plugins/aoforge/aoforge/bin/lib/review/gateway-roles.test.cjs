'use strict';

/**
 * gateway-roles.test.cjs — objective 85, TRD 85-01 (GW-01): role routing from the runner environment.
 * Fixtures are hand-built (__fixtures__/gateway-fixtures.cjs); no test reads the real process environment.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/gateway-fixtures.cjs');
const { GATEWAY_ROLES, ESCALATION_HOST, resolveRole, checkEndpointUrl } = require('./gateway-roles.cjs');

describe('GATEWAY_ROLES', () => {
  test('is the five config roles followed by escalation', () => {
    assert.deepEqual([...GATEWAY_ROLES], ['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding', 'escalation']);
    assert.equal(ESCALATION_HOST, 'escalation');
    assert.ok(Object.isFrozen(GATEWAY_ROLES));
  });
});

describe('resolveRole', () => {
  const config = fx.reviewConfig();
  const env = fx.gatewayEnv();

  test('reviewer resolves to the review host, its URL, its key and its model', () => {
    assert.deepEqual(resolveRole('reviewer', { config, env }), {
      ok: true,
      role: 'reviewer',
      host: 'review',
      model: 'reviewer-model',
      baseUrl: 'http://192.0.2.10:9301',
      apiKey: `${fx.PLANTED_KEY}-review`,
      env: { url: 'AOFORGE_LLM_REVIEW_URL', api_key: 'AOFORGE_LLM_REVIEW_API_KEY' },
    });
  });

  test('triage resolves to the ui host', () => {
    const got = resolveRole('triage', { config, env });
    assert.equal(got.ok, true);
    assert.equal(got.host, 'ui');
    assert.equal(got.baseUrl, 'http://192.0.2.20:9302');
    assert.equal(got.model, 'ui-model');
    assert.equal(got.apiKey, `${fx.PLANTED_KEY}-ui`);
  });

  test('every config role resolves when both hosts are set', () => {
    for (const role of ['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding']) {
      const got = resolveRole(role, { config, env });
      assert.equal(got.ok, true, role);
      assert.equal(got.role, role);
    }
  });

  test('a role re-hosted in config reads that host\'s variables', () => {
    const rehosted = fx.reviewConfig({ models: { refuter: { host: 'cpu-box' } } });
    const withBox = fx.gatewayEnv({ review: true, ui: true, 'cpu-box': { url: 'http://192.0.2.40:9304', key: 'sk-test-box' } });
    const got = resolveRole('refuter', { config: rehosted, env: withBox });
    assert.equal(got.ok, true);
    assert.equal(got.host, 'cpu-box');
    assert.equal(got.baseUrl, 'http://192.0.2.40:9304');
    assert.equal(got.apiKey, 'sk-test-box');
    assert.deepEqual(got.env, { url: 'AOFORGE_LLM_CPU_BOX_URL', api_key: 'AOFORGE_LLM_CPU_BOX_API_KEY' });
    assert.equal(got.model, 'refuter-model');
  });

  test('an unset URL variable skips the role and names the variable', () => {
    const got = resolveRole('triage', { config, env: fx.gatewayEnv({ review: true }) });
    assert.equal(got.ok, false);
    assert.equal(got.status, 'skipped');
    assert.equal(got.role, 'triage');
    assert.equal(got.host, 'ui');
    assert.match(got.reason, /AOFORGE_LLM_UI_URL/);
    assert.deepEqual(got.env, { url: 'AOFORGE_LLM_UI_URL', api_key: 'AOFORGE_LLM_UI_API_KEY' });
  });

  test('an empty URL variable counts as unset', () => {
    const got = resolveRole('reviewer', { config, env: { AOFORGE_LLM_REVIEW_URL: '' } });
    assert.equal(got.ok, false);
    assert.match(got.reason, /AOFORGE_LLM_REVIEW_URL is not set/);
  });

  test('a missing key with a URL set is fine: a key is optional', () => {
    const got = resolveRole('reviewer', { config, env: fx.gatewayEnv({ review: 'http://192.0.2.10:9301', ui: true }) });
    assert.equal(got.ok, true);
    assert.equal(got.apiKey, null);
  });

  test('an empty key is no key', () => {
    const got = resolveRole('reviewer', { config, env: fx.gatewayEnv({ review: { url: 'http://192.0.2.10:9301', key: '' } }) });
    assert.equal(got.ok, true);
    assert.equal(got.apiKey, null);
  });

  test('a URL variable that is not usable skips the role with the variable and the reason', () => {
    const bad = fx.gatewayEnv({ review: { url: 'http://192.0.2.10:8080', key: fx.PLANTED_KEY }, ui: true });
    const got = resolveRole('reviewer', { config, env: bad });
    assert.equal(got.ok, false);
    assert.equal(got.status, 'skipped');
    assert.match(got.reason, /AOFORGE_LLM_REVIEW_URL is not a usable endpoint: port 8080 is never used for a model server/);
  });

  test('a refused URL never reaches the reason, neither does a credential in it nor the key', () => {
    const url = 'http://user:pw@192.0.2.10:9301/path';
    const bad = fx.gatewayEnv({ review: { url, key: fx.PLANTED_KEY } });
    const got = resolveRole('reviewer', { config, env: bad });
    assert.equal(got.ok, false);
    for (const secret of [url, 'pw', 'user:', '192.0.2.10', fx.PLANTED_KEY]) {
      assert.ok(!got.reason.includes(secret), `reason repeats ${secret}: ${got.reason}`);
    }
    assert.equal(Object.prototype.hasOwnProperty.call(got, 'apiKey'), false);
    assert.ok(!JSON.stringify(got).includes(fx.PLANTED_KEY));
  });

  test('a config that names no host for the role falls back to the default host and an empty model', () => {
    const got = resolveRole('refuter', { config: { models: {} }, env });
    assert.equal(got.ok, true);
    assert.equal(got.host, 'review');
    assert.equal(got.model, '');
    assert.equal(resolveRole('grounding', { env }).host, 'ui');
  });

  test('a configured host that is not a host name skips the role instead of throwing', () => {
    const odd = fx.reviewConfig({ models: { refuter: { host: 'Not A Host!' } } });
    const got = resolveRole('refuter', { config: odd, env });
    assert.equal(got.ok, false);
    assert.equal(got.status, 'skipped');
    assert.match(got.reason, /review\.models\.refuter\.host is not a host name/);
  });

  test('results are frozen', () => {
    assert.ok(Object.isFrozen(resolveRole('reviewer', { config, env })));
    assert.ok(Object.isFrozen(resolveRole('triage', { config, env: {} })));
  });
});

describe('resolveRole: escalation', () => {
  const env = fx.gatewayEnv({ review: true, ui: true, escalation: true });

  test('is skipped while review.escalation.enabled is false, even with the URL set', () => {
    const got = resolveRole('escalation', { config: fx.reviewConfig(), env });
    assert.equal(got.ok, false);
    assert.equal(got.status, 'skipped');
    assert.equal(got.host, 'escalation');
    assert.match(got.reason, /escalation is off/);
    assert.match(got.reason, /review\.escalation\.enabled is false/);
    assert.match(got.reason, /nothing leaves the machine/);
  });

  test('is skipped when the config has no escalation section at all', () => {
    const got = resolveRole('escalation', { config: { models: {} }, env });
    assert.equal(got.ok, false);
    assert.match(got.reason, /nothing leaves the machine/);
  });

  test('resolves when enabled and its URL is set: host escalation, no model chosen here', () => {
    const got = resolveRole('escalation', { config: fx.reviewConfig({ escalation: { enabled: true } }), env });
    assert.equal(got.ok, true);
    assert.equal(got.role, 'escalation');
    assert.equal(got.host, 'escalation');
    assert.equal(got.model, '');
    assert.equal(got.baseUrl, 'https://192.0.2.30:9303');
    assert.equal(got.apiKey, `${fx.PLANTED_KEY}-escalation`);
    assert.deepEqual(got.env, { url: 'AOFORGE_LLM_ESCALATION_URL', api_key: 'AOFORGE_LLM_ESCALATION_API_KEY' });
  });

  test('enabled but with no URL is skipped and names AOFORGE_LLM_ESCALATION_URL', () => {
    const got = resolveRole('escalation', { config: fx.reviewConfig({ escalation: { enabled: true } }), env: fx.gatewayEnv() });
    assert.equal(got.ok, false);
    assert.match(got.reason, /AOFORGE_LLM_ESCALATION_URL is not set/);
  });
});

describe('resolveRole: contract', () => {
  test('an unknown role throws a TypeError that lists the roles', () => {
    assert.throws(
      () => resolveRole('critic', { config: fx.reviewConfig(), env: fx.gatewayEnv() }),
      (err) => err instanceof TypeError && /unknown gateway role "critic"/.test(err.message) && GATEWAY_ROLES.every((r) => err.message.includes(r)),
    );
  });

  test('reads only the env it is handed, never process.env', () => {
    const name = 'AOFORGE_LLM_REVIEW_URL';
    const saved = process.env[name];
    const config = fx.reviewConfig();
    try {
      process.env[name] = 'http://192.0.2.99:9399';
      const handed = resolveRole('reviewer', { config, env: fx.gatewayEnv() });
      assert.equal(handed.baseUrl, 'http://192.0.2.10:9301');
      assert.equal(resolveRole('reviewer', { config, env: {} }).ok, false);
      delete process.env[name];
      assert.deepEqual(resolveRole('reviewer', { config, env: fx.gatewayEnv() }), handed);
    } finally {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    }
  });
});

describe('checkEndpointUrl', () => {
  test('normalises a trailing slash and a final /v1 to the bare origin', () => {
    for (const url of ['http://192.0.2.10:9301', 'http://192.0.2.10:9301/', 'http://192.0.2.10:9301/v1', 'http://192.0.2.10:9301/v1/']) {
      assert.deepEqual(checkEndpointUrl(url), { ok: true, baseUrl: 'http://192.0.2.10:9301' }, url);
    }
  });

  test('keeps a path prefix, with or without a final /v1', () => {
    assert.deepEqual(checkEndpointUrl('https://192.0.2.30:9303/gw'), { ok: true, baseUrl: 'https://192.0.2.30:9303/gw' });
    assert.deepEqual(checkEndpointUrl('https://192.0.2.30:9303/gw/'), { ok: true, baseUrl: 'https://192.0.2.30:9303/gw' });
    assert.deepEqual(checkEndpointUrl('https://192.0.2.30:9303/gw/v1'), { ok: true, baseUrl: 'https://192.0.2.30:9303/gw' });
  });

  test('refuses what is not a usable endpoint, with a reason each', () => {
    const cases = [
      ['ftp://192.0.2.10', /not http or https/],
      ['not a url', /not a URL/],
      ['', /not a URL/],
      [42, /not a URL/],
      ['http://user:pw@192.0.2.10:9301', /carries credentials; put the key in the _API_KEY variable/],
      ['http://user@192.0.2.10:9301', /carries credentials/],
      ['http://192.0.2.10:8080', /port 8080 is never used for a model server/],
      ['https://192.0.2.10:8080/v1', /port 8080/],
      ['http://192.0.2.10:9301/?a=1', /has a query or fragment/],
      ['http://192.0.2.10:9301/#x', /has a query or fragment/],
    ];
    for (const [url, why] of cases) {
      const got = checkEndpointUrl(url);
      assert.equal(got.ok, false, String(url));
      assert.match(got.why, why, String(url));
    }
  });

  test('a refusal never repeats the value it refused', () => {
    for (const url of ['ftp://192.0.2.10', 'http://user:pw@192.0.2.10:9301', 'http://192.0.2.10:8080', 'http://192.0.2.10:9301/?token=abc', 'secret-value']) {
      const got = checkEndpointUrl(url);
      assert.equal(got.ok, false);
      for (const piece of ['192.0.2.10', 'pw', 'token', 'abc', 'secret-value', 'user']) {
        assert.ok(!got.why.includes(piece), `${got.why} repeats ${piece}`);
      }
    }
  });
});
