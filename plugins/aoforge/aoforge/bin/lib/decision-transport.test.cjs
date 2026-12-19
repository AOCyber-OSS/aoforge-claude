'use strict';

// Tests for decision-transport.cjs (quick 49, TRD 49-02 task 1). No test opens a socket: the refusal and test-context
// guards never spawn, an injected spawnSyncImpl answers the spawn path, and the real CHILD_SCRIPT runs against a preload
// that replaces globalThis.fetch. All inputs are hand-written.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const transport = require('./decision-transport.cjs');

const { request, testContext, CHILD_SCRIPT } = transport;

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});
const tempDir = (prefix) => {
  const dir = fx.makeTempDir(prefix);
  made.push(dir);
  return dir;
};

const PATH_ENV = process.env.PATH || '/usr/bin:/bin';
const TEST_ENV = { PATH: PATH_ENV, NODE_TEST_CONTEXT: 'child-v8' };
const PROD_ENV = { PATH: PATH_ENV };
const GET_TAGS = { method: 'GET', url: 'http://127.0.0.1:11434/api/tags', timeoutMs: 2000 };

function spy(result) {
  const calls = [];
  const fn = (command, args, options) => {
    calls.push({ command, args, options });
    return typeof result === 'function' ? result(command, args, options) : result;
  };
  return { fn, calls };
}

function childOk(payload) {
  return { status: 0, signal: null, stdout: JSON.stringify(payload), stderr: '' };
}

describe('request: refusals and the test-context guard', () => {
  test('1. a non-loopback URL or port 8080 is refused and nothing is spawned', () => {
    const refused = [
      'http://192.0.2.5:11434/api/tags',
      'http://127.0.0.1:8080/api/tags',
      'https://127.0.0.1:11434/api/tags',
      'http://example.com/api/tags',
      'not a url',
    ];
    for (const url of refused) {
      const s = spy(childOk({ ok: true }));
      const r = request({ ...GET_TAGS, url }, { env: PROD_ENV, spawnSyncImpl: s.fn });
      assert.equal(r.ok, false, url);
      assert.match(r.error, /refus/i, url);
      assert.equal(r.timedOut, false);
      assert.equal(s.calls.length, 0, `${url}: spawnSyncImpl must not be called`);
    }
  });

  test('1b. a refused URL is refused in a test context too, and a missing request object does not throw', () => {
    const r = request({ ...GET_TAGS, url: 'http://192.0.2.5:11434/api/tags' }, { env: TEST_ENV });
    assert.equal(r.ok, false);
    assert.match(r.error, /refus/i);
    for (const bad of [undefined, null, 'GET', 42]) {
      const res = request(bad, { env: PROD_ENV, spawnSyncImpl: spy(childOk({ ok: true })).fn });
      assert.equal(res.ok, false);
      assert.equal(typeof res.error, 'string');
    }
  });

  test('1c. only GET and POST are sent', () => {
    const s = spy(childOk({ ok: true }));
    const r = request({ ...GET_TAGS, method: 'DELETE' }, { env: PROD_ENV, spawnSyncImpl: s.fn });
    assert.equal(r.ok, false);
    assert.match(r.error, /method/i);
    assert.equal(s.calls.length, 0);
  });

  test('2. under NODE_TEST_CONTEXT with no spawnSyncImpl and no fake file: network disabled, nothing spawned', () => {
    const s = spy(childOk({ ok: true, status: 200 }));
    const r = request(GET_TAGS, { env: TEST_ENV, spawnSync: s.fn });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'network disabled under node --test');
    assert.equal(r.timedOut, false);
    assert.equal(s.calls.length, 0, 'the default spawner must not run under a test context');
  });

  test('2b. the default env is process.env, so a test process never reaches the network', {
    skip: process.env.NODE_TEST_CONTEXT ? false : 'run under node --test',
  }, () => {
    const r = request(GET_TAGS);
    assert.equal(r.ok, false);
    assert.equal(r.error, 'network disabled under node --test');
  });

  test('testContext is true exactly when NODE_TEST_CONTEXT is set', () => {
    assert.equal(testContext({ NODE_TEST_CONTEXT: 'child-v8' }), true);
    assert.equal(testContext({ NODE_TEST_CONTEXT: '' }), false);
    assert.equal(testContext({}), false);
    assert.equal(testContext(undefined), false);
    assert.equal(testContext(null), false);
  });
});

describe('request: fake responses (test context only)', () => {
  function withFake(routes) {
    const dir = tempDir('decision-transport-fake-');
    return { ...TEST_ENV, AOFORGE_DECISION_FAKE_RESPONSES: fx.writeFakeResponses(dir, routes) };
  }

  test('3. a route serves {status, json}; the plain path serves a POST with no matching #question route', () => {
    const tags = fx.tagsJson(['clef:latest']);
    const answer = fx.systemOneJson({ pick: fx.nounAnswer(0.9) });
    const env = withFake({
      'GET /api/tags': { status: 200, json: tags },
      'POST /v1/systemone': { status: 200, json: answer },
    });
    const get = request(GET_TAGS, { env });
    assert.equal(get.ok, true);
    assert.equal(get.status, 200);
    assert.deepEqual(get.json, tags);
    assert.equal(get.error, null);
    assert.equal(get.timedOut, false);
    const post = request({
      method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', timeoutMs: 2000,
      body: { model: 'clef', questions: { pick: { type: 'noul', instructions: 'x' } } },
    }, { env });
    assert.equal(post.ok, true);
    assert.deepEqual(post.json, answer);
  });

  test('3b. a #<first question name> route wins over the plain path', () => {
    const plain = fx.systemOneJson({ skill: fx.nounAnswer(0.1) });
    const keyed = fx.systemOneJson({ skill: fx.nounAnswer(0.9) });
    const env = withFake({
      'POST /v1/systemone': { status: 200, json: plain },
      'POST /v1/systemone#skill': { status: 200, json: keyed },
    });
    const post = (name) => request({
      method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', timeoutMs: 2000,
      body: { model: 'clef', questions: { [name]: { type: 'noul', instructions: 'x' } } },
    }, { env });
    assert.deepEqual(post('skill').json, keyed);
    assert.deepEqual(post('other').json, plain);
  });

  test('3c. {timedOut:true} and {error} routes map to the result shape; an unknown route fails', () => {
    const env = withFake({
      'GET /api/tags': { timedOut: true },
      'GET /api/ps': { error: 'ECONNREFUSED' },
      'GET /api/boom': { status: 500, json: { error: 'model crashed' } },
    });
    const timed = request(GET_TAGS, { env });
    assert.equal(timed.ok, false);
    assert.equal(timed.timedOut, true);
    assert.match(timed.error, /timeout/);
    const refusedConn = request({ ...GET_TAGS, url: 'http://127.0.0.1:11434/api/ps' }, { env });
    assert.equal(refusedConn.ok, false);
    assert.equal(refusedConn.timedOut, false);
    assert.equal(refusedConn.error, 'ECONNREFUSED');
    assert.equal(refusedConn.status, 0);
    const server500 = request({ ...GET_TAGS, url: 'http://127.0.0.1:11434/api/boom' }, { env });
    assert.equal(server500.ok, false);
    assert.equal(server500.status, 500);
    assert.equal(server500.error, 'HTTP 500: model crashed');
    const unknown = request({ ...GET_TAGS, url: 'http://127.0.0.1:11434/api/nothing' }, { env });
    assert.equal(unknown.ok, false);
    assert.match(unknown.error, /no fake route/);
  });

  test('3d. an unreadable or malformed fake file fails closed', () => {
    const dir = tempDir('decision-transport-badfake-');
    const missing = request(GET_TAGS, { env: { ...TEST_ENV, AOFORGE_DECISION_FAKE_RESPONSES: path.join(dir, 'absent.json') } });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /fake responses/);
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{not json', 'utf8');
    const malformed = request(GET_TAGS, { env: { ...TEST_ENV, AOFORGE_DECISION_FAKE_RESPONSES: bad } });
    assert.equal(malformed.ok, false);
    assert.match(malformed.error, /fake responses/);
  });

  test('4. AOFORGE_DECISION_FAKE_RESPONSES outside a test context is ignored: the spawn path runs', () => {
    const dir = tempDir('decision-transport-ignored-');
    const file = fx.writeFakeResponses(dir, { 'GET /api/tags': { status: 200, json: { models: [{ name: 'from-the-file' }] } } });
    const s = spy(childOk({ ok: true, status: 200, json: { models: [] }, error: null, timedOut: false, ms: 3 }));
    const r = request(GET_TAGS, { env: { ...PROD_ENV, AOFORGE_DECISION_FAKE_RESPONSES: file }, spawnSyncImpl: s.fn });
    assert.equal(s.calls.length, 1);
    assert.deepEqual(r.json, { models: [] });
  });
});

describe('request: the spawn path', () => {
  test('5. runs one node child with exactly {PATH} as its env, the request on stdin and timeoutMs + 1000', () => {
    const s = spy(childOk({ ok: true, status: 200, json: { models: [] }, error: null, timedOut: false, ms: 12 }));
    const env = {
      ...PROD_ENV, NODE_OPTIONS: '--require /tmp/x.js', HTTPS_PROXY: 'http://proxy.invalid:3128', SOME_TOKEN: 'secret',
    };
    const req = { method: 'post', url: 'http://127.0.0.1:11434/v1/systemone', body: { a: 1 }, timeoutMs: 1500 };
    const r = request(req, { env, spawnSyncImpl: s.fn });
    assert.equal(s.calls.length, 1);
    const { command, args, options } = s.calls[0];
    assert.equal(command, process.execPath);
    assert.deepEqual(args, ['-e', CHILD_SCRIPT]);
    assert.deepEqual(options.env, { PATH: PATH_ENV });
    assert.equal(options.timeout, 2500);
    assert.equal(options.killSignal, 'SIGKILL');
    assert.equal(options.encoding, 'utf8');
    assert.equal(options.maxBuffer, 4 * 1024 * 1024);
    assert.deepEqual(JSON.parse(options.input), {
      method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', body: { a: 1 }, timeoutMs: 1500,
    });
    assert.deepEqual(r, { ok: true, status: 200, json: { models: [] }, error: null, timedOut: false, ms: 12 });
  });

  test('5b. a missing PATH becomes an empty one, and a bad timeoutMs falls back to the default', () => {
    const s = spy(childOk({ ok: true, status: 200, json: null, error: null, timedOut: false, ms: 1 }));
    request({ method: 'GET', url: 'http://localhost:11434/api/tags', timeoutMs: 'soon' }, { env: {}, spawnSyncImpl: s.fn });
    assert.deepEqual(s.calls[0].options.env, { PATH: '' });
    assert.equal(s.calls[0].options.timeout, 6000);
    assert.equal(JSON.parse(s.calls[0].options.input).timeoutMs, 5000);
  });

  test('6. ETIMEDOUT from the outer timeout is a timeout; unusable output and a throwing spawn do not throw', () => {
    const killed = spy({
      error: Object.assign(new Error('spawnSync node ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      status: null, signal: 'SIGKILL', stdout: '', stderr: '',
    });
    const t = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: killed.fn });
    assert.equal(t.ok, false);
    assert.equal(t.timedOut, true);
    assert.equal(t.error, 'transport timeout');

    for (const stdout of ['garbage', '', '[1,2]', 'null', '"text"']) {
      const bad = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: spy({ status: 0, stdout, stderr: '' }).fn });
      assert.equal(bad.ok, false, JSON.stringify(stdout));
      assert.match(bad.error, /child output/, JSON.stringify(stdout));
    }

    const crashed = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: spy({ status: 1, stdout: '', stderr: 'boom\nmore' }).fn });
    assert.equal(crashed.ok, false);
    assert.match(crashed.error, /child output/);
    assert.match(crashed.error, /boom/);

    const noSpawn = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: spy({ error: new Error('spawn node ENOENT'), stdout: null }).fn });
    assert.equal(noSpawn.ok, false);
    assert.match(noSpawn.error, /ENOENT/);

    const throwing = request(GET_TAGS, {
      env: PROD_ENV,
      spawnSyncImpl: () => {
        throw new Error('spawn exploded');
      },
    });
    assert.equal(throwing.ok, false);
    assert.match(throwing.error, /spawn exploded/);
  });

  test('6b. a child result with missing fields is normalised', () => {
    const r = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: spy(childOk({ ok: true, status: 200 })).fn });
    assert.deepEqual(r, { ok: true, status: 200, json: null, error: null, timedOut: false, ms: 0 });
    const odd = request(GET_TAGS, { env: PROD_ENV, spawnSyncImpl: spy(childOk({ ok: 'yes', status: 'x', error: 5 })).fn });
    assert.equal(odd.ok, false);
    assert.equal(odd.status, 0);
  });
});

describe('CHILD_SCRIPT run for real against a stubbed fetch', () => {
  const PRELOAD = [
    "const fs = require('fs');",
    'const mode = process.env.STUB_MODE;',
    'globalThis.fetch = (url, init) => {',
    '  if (process.env.STUB_LOG) {',
    '    fs.writeFileSync(process.env.STUB_LOG, JSON.stringify({',
    '      url: String(url), method: init.method, redirect: init.redirect, headers: init.headers, body: init.body,',
    '    }));',
    '  }',
    "  if (mode === 'ok') return Promise.resolve(new Response(JSON.stringify({ models: [{ name: 'clef:latest' }] }), { status: 200 }));",
    "  if (mode === '404') return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404 }));",
    "  if (mode === '404-text') return Promise.resolve(new Response('page not found', { status: 404 }));",
    "  if (mode === 'text') return Promise.resolve(new Response('plain words', { status: 200 }));",
    "  if (mode === 'refused') {",
    "    const cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });",
    "    return Promise.reject(new TypeError('fetch failed', { cause }));",
    '  }',
    "  if (mode === 'redirect') return Promise.reject(new TypeError('fetch failed', { cause: new Error('unexpected redirect') }));",
    "  if (mode === 'abort') {",
    '    return new Promise((resolve, reject) => {',
    "      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));",
    '    });',
    '  }',
    "  return Promise.reject(new Error('unknown STUB_MODE'));",
    '};',
  ].join('\n');

  function runChild(mode, req, extraEnv = {}) {
    const dir = tempDir('decision-transport-child-');
    const preload = path.join(dir, 'preload.cjs');
    fs.writeFileSync(preload, PRELOAD, 'utf8');
    const log = path.join(dir, 'fetch.json');
    const t0 = Date.now();
    const out = spawnSync(process.execPath, ['-r', preload, '-e', CHILD_SCRIPT], {
      input: JSON.stringify(req),
      env: { PATH: PATH_ENV, STUB_MODE: mode, STUB_LOG: log, ...extraEnv },
      encoding: 'utf8',
      timeout: 15000,
    });
    const wall = Date.now() - t0;
    assert.equal(out.status, 0, out.stderr);
    return { result: JSON.parse(out.stdout), log: fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : null, wall };
  }

  test('7a. a 200 JSON body is ok, and the stub receives redirect: error', () => {
    const { result, log } = runChild('ok', GET_TAGS);
    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.deepEqual(result.json, { models: [{ name: 'clef:latest' }] });
    assert.equal(result.error, null);
    assert.equal(result.timedOut, false);
    assert.equal(typeof result.ms, 'number');
    assert.equal(log.redirect, 'error');
    assert.equal(log.method, 'GET');
    assert.equal(log.url, 'http://127.0.0.1:11434/api/tags');
    assert.equal(log.headers, undefined);
    assert.equal(log.body, undefined);
  });

  test('7b. a POST sends its JSON body with a content-type header', () => {
    const { result, log } = runChild('ok', {
      method: 'POST', url: 'http://127.0.0.1:11434/v1/systemone', body: { model: 'clef' }, timeoutMs: 2000,
    });
    assert.equal(result.ok, true);
    assert.equal(log.method, 'POST');
    assert.equal(log.body, JSON.stringify({ model: 'clef' }));
    assert.deepEqual(log.headers, { 'content-type': 'application/json' });
  });

  test('7c. a 404 is not ok and keeps its status; the body error text is reported', () => {
    const { result } = runChild('404', GET_TAGS);
    assert.equal(result.ok, false);
    assert.equal(result.status, 404);
    assert.equal(result.error, 'HTTP 404: not found');
    assert.deepEqual(result.json, { error: 'not found' });
    const text = runChild('404-text', GET_TAGS).result;
    assert.equal(text.ok, false);
    assert.equal(text.status, 404);
    assert.match(text.error, /^HTTP 404/);
  });

  test('7d. a non-JSON 200 body is not ok: response is not JSON', () => {
    const { result } = runChild('text', GET_TAGS);
    assert.equal(result.ok, false);
    assert.equal(result.status, 200);
    assert.equal(result.error, 'response is not JSON');
    assert.equal(result.json, null);
  });

  test('7e. a stub that waits for abort ends as timedOut within about timeoutMs', () => {
    const { result, wall } = runChild('abort', { ...GET_TAGS, timeoutMs: 300 });
    assert.equal(result.ok, false);
    assert.equal(result.timedOut, true);
    assert.match(result.error, /timeout after 300 ms/);
    assert.ok(result.ms >= 250 && result.ms < 2000, `child ms ${result.ms}`);
    assert.ok(wall < 5000, `child wall ${wall}`);
  });

  test('7f. a refused connection reports its code; a redirect error is reported, not followed', () => {
    const refused = runChild('refused', GET_TAGS).result;
    assert.equal(refused.ok, false);
    assert.equal(refused.timedOut, false);
    assert.equal(refused.status, 0);
    assert.equal(refused.error, 'ECONNREFUSED');
    const redirect = runChild('redirect', GET_TAGS).result;
    assert.equal(redirect.ok, false);
    assert.match(redirect.error, /redirect/);
  });

  test('7g. a request that is not JSON on stdin gives a failed result, not a crash', () => {
    const dir = tempDir('decision-transport-badin-');
    const preload = path.join(dir, 'preload.cjs');
    fs.writeFileSync(preload, PRELOAD, 'utf8');
    const out = spawnSync(process.execPath, ['-r', preload, '-e', CHILD_SCRIPT], {
      input: 'not json', env: { PATH: PATH_ENV, STUB_MODE: 'ok' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(out.status, 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.equal(result.ok, false);
    assert.equal(typeof result.error, 'string');
  });

  test('7h. request() end to end through the real child with the stubbed fetch', () => {
    const dir = tempDir('decision-transport-e2e-');
    const preload = path.join(dir, 'preload.cjs');
    fs.writeFileSync(preload, PRELOAD, 'utf8');
    const r = request(GET_TAGS, {
      env: PROD_ENV,
      spawnSyncImpl: (cmd, args, options) => spawnSync(cmd, ['-r', preload, ...args], {
        ...options, env: { ...options.env, STUB_MODE: 'ok' },
      }),
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.json, { models: [{ name: 'clef:latest' }] });
  });
});

describe('the transport source', () => {
  const source = fs.readFileSync(path.join(__dirname, 'decision-transport.cjs'), 'utf8');

  test('the only fetch call is inside CHILD_SCRIPT, and no env other than PATH reaches the child', () => {
    const bare = source.split('\n').filter((line) => /\bfetch\(/.test(line) && !/^\s*(\/\/|\*)/.test(line));
    assert.ok(bare.length >= 1, 'CHILD_SCRIPT carries the fetch');
    const start = source.indexOf('const CHILD_SCRIPT');
    const end = source.indexOf('].join', start);
    assert.ok(start >= 0 && end > start, 'CHILD_SCRIPT is one array-joined constant');
    const before = source.slice(0, start);
    const after = source.slice(end);
    assert.doesNotMatch(before, /\bfetch\(/);
    assert.doesNotMatch(after, /\bfetch\(/);
    assert.doesNotMatch(source, /env:\s*(process\.)?env\b/, 'the child env is built from PATH only');
    assert.doesNotMatch(source, /require\(['"]https?['"]\)/);
    assert.doesNotMatch(source, /require\(['"]net['"]\)/);
  });
});
