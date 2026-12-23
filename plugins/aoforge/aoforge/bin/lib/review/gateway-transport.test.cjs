'use strict';

/**
 * gateway-transport.test.cjs — objective 85, TRD 85-01 (GW-01): the one module of the review family that may open a
 * connection. Every case injects a fake fetch, or proves the default transport cannot connect under node --test.
 * No test here touches a network: globalThis.fetch is stubbed wherever the default path could reach it.
 */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/gateway-fixtures.cjs');
const { request, NETWORK_DISABLED } = require('./gateway-transport.cjs');

const URL_MODELS = 'http://192.0.2.10:9301/v1/models';
const URL_CHAT = 'http://192.0.2.10:9301/v1/chat/completions';
const AUTH = `Bearer ${fx.PLANTED_KEY}`;
const UNDER_TEST = { NODE_TEST_CONTEXT: 'child-process' };

/** Run `fn` with globalThis.fetch replaced by `stub` (restored afterwards, even when `fn` throws). */
async function withGlobalFetch(stub, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'fetch');
  const saved = globalThis.fetch;
  Object.defineProperty(globalThis, 'fetch', { value: stub, configurable: true, writable: true });
  try {
    return await fn();
  } finally {
    if (had) Object.defineProperty(globalThis, 'fetch', { value: saved, configurable: true, writable: true });
    else delete globalThis.fetch;
  }
}

/** A failure result holds neither the URL (nor its host) nor the key from the authorization header. */
function assertClean(result, label) {
  const dump = JSON.stringify(result);
  for (const secret of [URL_MODELS, URL_CHAT, '192.0.2.10', '9301', fx.PLANTED_KEY, AUTH]) {
    assert.ok(!dump.includes(secret), `${label}: result repeats ${secret}: ${dump}`);
  }
}

describe('the default transport under node --test', () => {
  test('makes no connection without an injected fetch and never calls globalThis.fetch', async () => {
    let called = 0;
    const stub = () => {
      called += 1;
      throw new Error('globalThis.fetch must not be called');
    };
    await withGlobalFetch(stub, async () => {
      const got = await request({ method: 'GET', url: URL_MODELS });
      assert.equal(got.ok, false);
      assert.equal(got.status, 0);
      assert.equal(got.error, NETWORK_DISABLED);
      assert.equal(got.json, null);
      assert.equal(got.timedOut, false);
      assert.equal(called, 0);
    });
  });

  test('the guard reads the env it is given, and runs before globalThis.fetch is looked at', async () => {
    let called = 0;
    await withGlobalFetch(() => { called += 1; throw new Error('must not be called'); }, async () => {
      const got = await request({ method: 'POST', url: URL_CHAT, body: { a: 1 } }, { env: UNDER_TEST });
      assert.equal(got.error, NETWORK_DISABLED);
      assert.equal(called, 0);
    });
  });

  test('an injected fetch lifts the guard, so a test can still script a model server', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: { data: [] } }]);
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: UNDER_TEST, fetchImpl });
    assert.equal(got.ok, true);
    assert.equal(fetchImpl.calls.length, 1);
  });

  test('NETWORK_DISABLED names the reason', () => {
    assert.match(NETWORK_DISABLED, /network disabled under node --test/);
  });

  test('without an injected fetch, outside a test, and with no global fetch: the Node 18 message', async () => {
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'fetch');
    const saved = globalThis.fetch;
    try {
      Object.defineProperty(globalThis, 'fetch', { value: undefined, configurable: true, writable: true });
      const got = await request({ method: 'GET', url: URL_MODELS }, { env: {} });
      assert.equal(got.ok, false);
      assert.equal(got.status, 0);
      assert.equal(got.error, 'fetch is not available (Node 18 or newer is needed)');
    } finally {
      if (had) Object.defineProperty(globalThis, 'fetch', { value: saved, configurable: true, writable: true });
      else delete globalThis.fetch;
    }
  });

  test('outside a test it uses globalThis.fetch when no fetch is injected', async () => {
    const stub = fx.fakeFetch([{ status: 200, body: { ok: 1 } }]);
    await withGlobalFetch(stub, async () => {
      const got = await request({ method: 'GET', url: URL_MODELS }, { env: {} });
      assert.equal(got.ok, true);
      assert.deepEqual(got.json, { ok: 1 });
      assert.equal(stub.calls.length, 1);
    });
  });
});

describe('a successful request', () => {
  test('sends the method, a JSON content type, the serialised body, the caller\'s headers and redirect: error', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: fx.chatText('hello') }]);
    const got = await request(
      { method: 'POST', url: URL_CHAT, headers: { authorization: AUTH }, body: { model: 'm', messages: [] } },
      { env: {}, fetchImpl },
    );
    assert.equal(got.ok, true);
    assert.equal(got.status, 200);
    assert.equal(got.error, null);
    assert.equal(got.timedOut, false);
    assert.deepEqual(got.json, fx.chatText('hello'));
    assert.equal(fetchImpl.calls.length, 1);
    const { url, init } = fetchImpl.calls[0];
    assert.equal(url, URL_CHAT);
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['content-type'], 'application/json');
    assert.equal(init.headers.authorization, AUTH);
    assert.equal(init.body, JSON.stringify({ model: 'm', messages: [] }));
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal && typeof init.signal.aborted === 'boolean');
  });

  test('a GET carries no body and no content type', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: fx.modelsList(['m']) }]);
    const got = await request({ method: 'get', url: URL_MODELS }, { env: {}, fetchImpl });
    assert.equal(got.ok, true);
    const { init } = fetchImpl.calls[0];
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(init.headers['content-type'], undefined);
  });

  test('a caller content type wins and is not sent twice; a string body goes verbatim', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: {} }]);
    await request({ method: 'POST', url: URL_CHAT, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: '{"a":1}' }, { env: {}, fetchImpl });
    const { init } = fetchImpl.calls[0];
    assert.deepEqual(Object.keys(init.headers).filter((k) => k.toLowerCase() === 'content-type'), ['Content-Type']);
    assert.equal(init.body, '{"a":1}');
  });

  test('ms is measured with the injected clock and the text is kept for diagnostics', async () => {
    const ticks = [100, 142];
    const fetchImpl = fx.fakeFetch([{ status: 200, body: { a: 1 } }]);
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: {}, fetchImpl, now: () => ticks.shift() });
    assert.equal(got.ms, 42);
    assert.equal(got.text, '{"a":1}');
  });

  test('the kept text is cut at 2000 characters', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: JSON.stringify({ pad: 'x'.repeat(5000) }) }]);
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: {}, fetchImpl });
    assert.equal(got.ok, true);
    assert.equal(got.text.length, 2000);
    assert.equal(got.json.pad.length, 5000);
  });
});

describe('a failed request resolves, it never rejects, and it never repeats the URL or the key', () => {
  const asked = { method: 'POST', url: URL_CHAT, headers: { authorization: AUTH }, body: { a: 1 } };

  test('HTTP 500 with an error message', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 500, body: { error: { message: 'model failed to load' } } }]);
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.status, 500);
    assert.equal(got.error, 'HTTP 500: model failed to load');
    assert.deepEqual(got.json, { error: { message: 'model failed to load' } });
    assertClean(got, 'http 500');
  });

  test('HTTP error whose error is a string, a long or a multi-line message, and a body that is not JSON', async () => {
    const fetchImpl = fx.fakeFetch([
      { status: 400, body: { error: 'bad request' } },
      { status: 500, body: { error: { message: `first line\nsecond line ${'z'.repeat(300)}` } } },
      { status: 500, body: { error: { message: 'y'.repeat(300) } } },
      { status: 502, body: '<html>bad gateway</html>' },
      { status: 503, body: { detail: 'no error key' } },
    ]);
    const results = [];
    for (let k = 0; k < 5; k++) results.push(await request(asked, { env: {}, fetchImpl }));
    assert.equal(results[0].error, 'HTTP 400: bad request');
    assert.equal(results[1].error, 'HTTP 500: first line');
    assert.equal(results[2].error, `HTTP 500: ${'y'.repeat(160)}`);
    assert.equal(results[3].error, 'HTTP 502');
    assert.equal(results[3].json, null);
    assert.equal(results[4].error, 'HTTP 503');
    results.forEach((r, k) => assertClean(r, `http error ${k}`));
  });

  test('a 200 reply that is not JSON', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: 'plain text, not json' }]);
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.status, 200);
    assert.equal(got.error, 'response is not JSON');
    assert.equal(got.json, null);
    assert.equal(got.text, 'plain text, not json');
    assertClean(got, 'not json');
  });

  test('a connection error reports its code', async () => {
    const fetchImpl = fx.fakeFetch([{ reject: { code: 'ECONNREFUSED' } }]);
    const got = await request(asked, { env: {}, fetchImpl });
    assert.deepEqual({ ok: got.ok, status: got.status, error: got.error, timedOut: got.timedOut }, { ok: false, status: 0, error: 'ECONNREFUSED', timedOut: false });
    assertClean(got, 'econnrefused');
  });

  test('a connection error whose code is on the first of an aggregate', async () => {
    const fetchImpl = async () => {
      const err = new TypeError('fetch failed');
      err.cause = { errors: [{ code: 'ENOTFOUND' }] };
      throw err;
    };
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.error, 'ENOTFOUND');
  });

  test('an error with no code reports the first line of its message, scrubbed of the URL and the key', async () => {
    const fetchImpl = async () => {
      throw new Error(`could not reach ${URL_CHAT} with ${AUTH}\nstack-ish second line`);
    };
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.match(got.error, /^could not reach /);
    assert.ok(!got.error.includes('\n'));
    assertClean(got, 'message with url and key');
  });

  test('a fetch that throws before returning a promise still resolves', async () => {
    const fetchImpl = () => {
      throw new TypeError('synchronous failure');
    };
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.error, 'synchronous failure');
  });

  test('a body that cannot be read resolves as a failure', async () => {
    const fetchImpl = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => { throw new Error('socket hang up'); } });
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.error, 'socket hang up');
  });

  test('a timeout aborts the fetch and reports it', async () => {
    const fetchImpl = fx.fakeFetch([{ hang: true }]);
    const got = await request({ ...asked, timeoutMs: 20 }, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.status, 0);
    assert.equal(got.timedOut, true);
    assert.equal(got.error, 'timeout after 20 ms');
    assert.equal(fetchImpl.calls[0].init.signal.aborted, true);
    assertClean(got, 'timeout');
  });

  test('a server error body that echoes the key is not passed on', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 401, body: { error: { message: `bad key ${fx.PLANTED_KEY}` } } }]);
    const got = await request(asked, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.equal(got.status, 401);
    assertClean(got, 'echoed key');
  });
});

describe('a request that is refused before any fetch', () => {
  const refused = [
    ['method DELETE', { method: 'DELETE', url: URL_MODELS }],
    ['a missing method', { url: URL_MODELS }],
    ['port 8080', { method: 'GET', url: 'http://192.0.2.10:8080/v1/models', headers: { authorization: AUTH } }],
    ['a file URL', { method: 'GET', url: 'file:///Users/example/x' }],
    ['an ftp URL', { method: 'GET', url: 'ftp://192.0.2.10/x' }],
    ['a URL that does not parse', { method: 'GET', url: 'not a url' }],
    ['a URL with credentials', { method: 'GET', url: 'http://user:pw@192.0.2.10:9301/v1/models' }],
    ['no URL', { method: 'GET' }],
    ['null', null],
    ['a string', 'GET http://192.0.2.10:9301/'],
    ['an array', []],
  ];

  for (const [name, req] of refused) {
    test(`${name}: refused, fetch not called, nothing repeated`, async () => {
      const fetchImpl = fx.fakeFetch([{ status: 200, body: {} }]);
      const got = await request(req, { env: {}, fetchImpl });
      assert.equal(got.ok, false);
      assert.equal(got.status, 0);
      assert.match(got.error, /^request refused: /);
      assert.equal(fetchImpl.calls.length, 0);
      assert.equal(got.timedOut, false);
      assertClean(got, name);
    });
  }

  test('a refusal comes before the test-context guard, so its reason is the real one', async () => {
    const got = await request({ method: 'DELETE', url: URL_MODELS }, { env: UNDER_TEST });
    assert.match(got.error, /^request refused: /);
  });
});

describe('the size cap', () => {
  test('a reply larger than 8 MiB is refused and the error names the cap', async () => {
    const fetchImpl = fx.fakeFetch([{ status: 200, body: 'x'.repeat(8 * 1024 * 1024 + 1) }]);
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.match(got.error, /8 MiB/);
    assert.equal(got.json, null);
    assert.ok(got.text.length <= 2000);
  });

  test('a content-length over the cap is refused without reading the body', async () => {
    let read = 0;
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      headers: { get: (name) => (String(name).toLowerCase() === 'content-length' ? String(9 * 1024 * 1024) : null) },
      text: async () => { read += 1; return '{}'; },
    });
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: {}, fetchImpl });
    assert.equal(got.ok, false);
    assert.match(got.error, /8 MiB/);
    assert.equal(read, 0);
  });

  test('a reply of exactly 8 MiB is accepted', async () => {
    const pad = 'x'.repeat(8 * 1024 * 1024 - 20);
    const body = JSON.stringify({ pad });
    assert.ok(Buffer.byteLength(body) <= 8 * 1024 * 1024);
    const fetchImpl = fx.fakeFetch([{ status: 200, body }]);
    const got = await request({ method: 'GET', url: URL_MODELS }, { env: {}, fetchImpl });
    assert.equal(got.ok, true);
  });
});
