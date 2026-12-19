'use strict';

// Tests for decision-download.cjs (quick 50, TRD 50-02). No test opens a socket or runs a tool: the allowlist and the
// parsers are pure, the download child runs in-process against an injected `httpsGet`, fetchVerified takes a fake
// `download`, and the macOS checks take a fake `exec`. All inputs are hand-written from the measured values in the
// TRD (the redirect chain, the sha256sum.txt lines, the codesign and spctl output).

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const dl = require('./decision-download.cjs');

const { isAllowedUrl, assetUrl, parseSha256Sums, parseLatestLocation } = dl;

describe('isAllowedUrl', () => {
  test('1. accepts the official download hosts, paths and asset hosts', () => {
    const allowed = [
      'https://ollama.com/download/Ollama-darwin.zip',
      'https://ollama.com/download/Ollama-darwin.zip?version=0.40.25',
      'https://ollama.com/install.sh',
      'https://github.com/ollama/ollama/releases/latest/download/Ollama-darwin.zip',
      'https://github.com/ollama/ollama/releases/download/v0.40.25/install.sh',
      'https://github.com/ollama/ollama/releases/latest',
      'https://release-assets.githubusercontent.com/github-production-release-asset/1/x',
      'https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/x',
      'https://ollama.com:443/install.sh',
    ];
    for (const url of allowed) assert.equal(isAllowedUrl(url), true, url);
  });

  test('2. refuses http, other ports, lookalike hosts, credentials, other paths and non-URLs', () => {
    const refused = [
      'http://ollama.com/install.sh',
      'https://ollama.com:8080/install.sh',
      'https://ollama.com:8443/install.sh',
      'https://ollama.com.evil.example/install.sh',
      'https://evil-ollama.com/install.sh',
      'https://notgithub.com/ollama/ollama/releases/download/v1/x',
      'https://ollama.com./install.sh',
      'https://user:pw@ollama.com/install.sh',
      'https://user@ollama.com/install.sh',
      'https://github.com/someone/ollama/releases/download/v1/x',
      'https://github.com/ollama/ollama/issues/1',
      'https://github.com/ollama/ollama',
      'https://ollama.com/library/clef',
      'https://ollama.com/install.sh.evil',
      'https://ollama.com/download/../library/clef',
      'https://ollama.com/download/%2e%2e/library/clef',
      'https://192.0.2.10/install.sh',
      'https://githubusercontent.com/x',
      'https://evil.githubusercontent.com/x',
      'ftp://ollama.com/install.sh',
      'file:///etc/passwd',
      'not a url',
      '',
      null,
      undefined,
      42,
    ];
    for (const url of refused) assert.equal(isAllowedUrl(url), false, String(url));
  });

  test('2b. ALLOW_RULES is one deep-frozen list with the four contracted hosts', () => {
    assert.ok(Object.isFrozen(dl.ALLOW_RULES));
    for (const rule of dl.ALLOW_RULES) {
      assert.ok(Object.isFrozen(rule));
      if (rule.paths) assert.ok(Object.isFrozen(rule.paths));
    }
    assert.deepEqual(
      dl.ALLOW_RULES.map((r) => r.host),
      ['ollama.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    );
    assert.deepEqual(dl.ALLOW_RULES[0].paths, ['/download/', '/install.sh']);
    assert.deepEqual(dl.ALLOW_RULES[1].paths, ['/ollama/ollama/releases/']);
    assert.equal(dl.ALLOW_RULES[2].paths, undefined);
    assert.equal(dl.ALLOW_RULES[3].paths, undefined);
  });

  test('2c. the constants match the contract', () => {
    assert.equal(dl.RELEASES, 'https://github.com/ollama/ollama/releases');
    assert.equal(dl.MAC_TEAM_ID, '3MU9H2V9Y9');
    assert.equal(dl.MAX_HOPS, 5);
  });
});

describe('assetUrl', () => {
  test('3. builds the releases/download URL for a pinned x.y.z version', () => {
    assert.equal(
      assetUrl('0.40.25', 'Ollama-darwin.zip'),
      'https://github.com/ollama/ollama/releases/download/v0.40.25/Ollama-darwin.zip',
    );
    assert.equal(
      assetUrl('0.40.25', 'sha256sum.txt'),
      'https://github.com/ollama/ollama/releases/download/v0.40.25/sha256sum.txt',
    );
    assert.equal(isAllowedUrl(assetUrl('0.40.25', 'install.sh')), true);
  });

  test('3b. refuses latest, a v prefix, a partial version, and names that are not plain file names', () => {
    assert.equal(assetUrl('latest', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('v0.40.25', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40.25-rc1', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40.25', 'a/b'), null);
    assert.equal(assetUrl('0.40.25', '../x'), null);
    assert.equal(assetUrl('0.40.25', '..'), null);
    assert.equal(assetUrl('0.40.25', '.'), null);
    assert.equal(assetUrl('0.40.25', ''), null);
    assert.equal(assetUrl('0.40.25', 'a b'), null);
    assert.equal(assetUrl('0.40.25', 'x?y=1'), null);
    assert.equal(assetUrl(undefined, 'x'), null);
    assert.equal(assetUrl('0.40.25', undefined), null);
  });
});

describe('parseSha256Sums', () => {
  const INSTALL = '17659c2456c9e65a3b11056b76da51774911cb822f47bf44f7f3ecc0c40528a8';
  const ZIP = 'f5aef5fd69ab8da5d075bff558caaae58f663cc10894e7ca1f5ce854aa765c2d';

  test('4. reads the measured lines and skips blank and malformed ones', () => {
    const text = [
      `${INSTALL}  ./install.sh`,
      '',
      'this line is not a checksum',
      `${ZIP}  ./Ollama-darwin.zip`,
      'deadbeef  ./short-digest.bin',
      '',
    ].join('\n');
    assert.deepEqual(parseSha256Sums(text), { 'install.sh': INSTALL, 'Ollama-darwin.zip': ZIP });
  });

  test('4b. lowercases digests, accepts the binary marker and CRLF, and never lets __proto__ through', () => {
    const upper = ZIP.toUpperCase();
    const text = `${upper} *./Ollama-darwin.zip\r\n${INSTALL}  ./__proto__\r\n`;
    const sums = parseSha256Sums(text);
    assert.deepEqual(sums, { 'Ollama-darwin.zip': ZIP });
    assert.equal(Object.getPrototypeOf(sums), Object.prototype);
  });

  test('4c. returns an empty map for text that is not a string', () => {
    assert.deepEqual(parseSha256Sums(undefined), {});
    assert.deepEqual(parseSha256Sums(null), {});
    assert.deepEqual(parseSha256Sums(''), {});
  });
});

describe('parseLatestLocation', () => {
  test('5. returns the version from the measured tag URL, and null for anything else', () => {
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40.25'), '0.40.25');
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/nightly'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40.25-rc1'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/latest'), null);
    assert.equal(parseLatestLocation(''), null);
    assert.equal(parseLatestLocation(undefined), null);
    assert.equal(parseLatestLocation(null), null);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Task 2: the download child, download, resolveLatestVersion, fetchVerified, extractZip, verifyMacApp
// ---------------------------------------------------------------------------------------------------------------------

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});
const tempDir = (prefix) => {
  const dir = fx.makeTempDir(prefix);
  made.push(dir);
  return dir;
};

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const PATH_ENV = process.env.PATH || '/usr/bin:/bin';
const TEST_ENV = { PATH: PATH_ENV, NODE_TEST_CONTEXT: 'child-v8' };
const PROD_ENV = { PATH: PATH_ENV };
const DISABLED = 'disabled under node --test';

const ZIP_URL = 'https://ollama.com/download/Ollama-darwin.zip';
const TAG_URL = 'https://github.com/ollama/ollama/releases/download/v0.40.25/Ollama-darwin.zip';
const ASSET_URL = 'https://release-assets.githubusercontent.com/github-production-release-asset/1/x';

// A fake https.get: routes maps a URL to {status, headers, body, abort, hang}. The callback gets a PassThrough that
// carries statusCode and headers, like a real response; the return value is a request that can be destroyed.
function fakeGet(routes) {
  const calls = [];
  const requests = [];
  const fn = (url, opts, cb) => {
    calls.push({ url, opts });
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => {
      req.destroyed = true;
    };
    requests.push(req);
    const route = routes[url];
    if (!route) {
      setImmediate(() => req.emit('error', new Error(`no fake route for ${url}`)));
      return req;
    }
    if (route.hang) return req;
    setImmediate(() => {
      const res = new PassThrough();
      res.statusCode = route.status;
      res.headers = route.headers || {};
      cb(res);
      if (route.abort) {
        res.write(route.body || '');
        setImmediate(() => res.destroy());
      } else {
        res.end(route.body || '');
      }
    });
    return req;
  };
  return { fn, calls, requests };
}

const chainRoutes = (count, last) => {
  const routes = {};
  const url = (i) => `https://github.com/ollama/ollama/releases/download/v1.0.0/hop${i}`;
  for (let i = 0; i < count; i += 1) routes[url(i)] = { status: 302, headers: { location: url(i + 1) } };
  routes[url(count)] = last;
  return { routes, first: url(0) };
};

function runIn(dir, routes, request, deps = {}) {
  const get = fakeGet(routes);
  const dest = path.join(dir, 'out.bin');
  const req = { url: ZIP_URL, dest, timeoutMs: 2000, maxBytes: 1024, allow: dl.ALLOW_RULES, ...request };
  const progress = [];
  return dl
    .runChild(req, { httpsGet: get.fn, fs, progress: (line) => progress.push(line), ...deps })
    .then((result) => ({ result, get, dest, progress }));
}

const noFiles = (dest) => {
  assert.equal(fs.existsSync(dest), false, 'no final file');
  assert.equal(fs.existsSync(`${dest}.part`), false, 'no .part file');
};

describe('runChild: the download child, run in-process against an injected httpsGet', () => {
  test('7. a 307 to an allowed host, then 200: ok, sha256 of the body, one hop, .part renamed to the file', async () => {
    const dir = tempDir('dl-child-');
    const { result, get, dest } = await runIn(dir, {
      [ZIP_URL]: { status: 307, headers: { location: TAG_URL } },
      [TAG_URL]: { status: 200, body: 'hello' },
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.bytes, 5);
    assert.equal(result.sha256, sha('hello'));
    assert.equal(result.hops, 1);
    assert.equal(result.finalUrl, TAG_URL);
    assert.equal(result.error, null);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'hello');
    assert.equal(fs.existsSync(`${dest}.part`), false);
    assert.deepEqual(
      get.calls.map((c) => c.url),
      [ZIP_URL, TAG_URL],
    );
    assert.equal(get.calls[0].opts.headers['user-agent'], 'aoforge-decision-setup');
  });

  test('7a. follows the measured two-hop chain, resolving a relative location against the current URL', async () => {
    const dir = tempDir('dl-child-');
    const { result, get } = await runIn(dir, {
      [ZIP_URL]: { status: 307, headers: { location: '/ollama/ollama/releases/latest/download/Ollama-darwin.zip' } },
      'https://ollama.com/ollama/ollama/releases/latest/download/Ollama-darwin.zip': {
        status: 302,
        headers: { location: ASSET_URL },
      },
      [ASSET_URL]: { status: 200, body: 'abcdef' },
    });
    // The relative location resolves against ollama.com, whose path is outside its rule, so the chain stops there.
    assert.equal(result.ok, false);
    assert.equal(result.error, 'redirect to ollama.com refused');
    assert.equal(get.calls.length, 1);

    const dir2 = tempDir('dl-child-');
    const second = await runIn(dir2, {
      [ZIP_URL]: { status: 307, headers: { location: 'https://github.com/ollama/ollama/releases/latest/download/Ollama-darwin.zip' } },
      'https://github.com/ollama/ollama/releases/latest/download/Ollama-darwin.zip': {
        status: 302,
        headers: { location: ASSET_URL },
      },
      [ASSET_URL]: { status: 200, body: 'abcdef' },
    });
    assert.equal(second.result.ok, true, second.result.error);
    assert.equal(second.result.hops, 2);
    assert.equal(second.result.finalUrl, ASSET_URL);
    assert.equal(second.result.sha256, sha('abcdef'));
  });

  test('7b. a redirect to a host outside the allowlist is refused, never requested, and leaves no file', async () => {
    const refusals = [
      ['https://evil.example/x', 'redirect to evil.example refused'],
      ['http://ollama.com/install.sh', 'redirect to ollama.com refused'],
      ['https://ollama.com:8080/install.sh', 'redirect to ollama.com refused'],
      ['https://user:pw@ollama.com/install.sh', 'redirect to ollama.com refused'],
      ['https://ollama.com.evil.example/install.sh', 'redirect to ollama.com.evil.example refused'],
      ['https://github.com/someone/else/releases/download/v1/x', 'redirect to github.com refused'],
      ['https://192.0.2.10/install.sh', 'redirect to 192.0.2.10 refused'],
    ];
    for (const [location, error] of refusals) {
      const dir = tempDir('dl-child-');
      const { result, get, dest } = await runIn(dir, { [ZIP_URL]: { status: 302, headers: { location } } });
      assert.equal(result.ok, false, location);
      assert.equal(result.error, error, location);
      assert.equal(get.calls.length, 1, `${location} was never requested`);
      assert.equal(result.hops, 0);
      noFiles(dest);
    }
  });

  test('7c. a refused first URL is never requested', async () => {
    const dir = tempDir('dl-child-');
    const { result, get, dest } = await runIn(dir, {}, { url: 'https://evil.example/x' });
    assert.equal(result.ok, false);
    assert.match(result.error, /evil\.example/);
    assert.match(result.error, /refused/);
    assert.equal(get.calls.length, 0);
    noFiles(dest);
  });

  test('7d. six redirects fail with "too many redirects"; five then a body succeed', async () => {
    const six = chainRoutes(6, { status: 200, body: 'x' });
    const dirA = tempDir('dl-child-');
    const a = await runIn(dirA, six.routes, { url: six.first });
    assert.equal(a.result.ok, false);
    assert.equal(a.result.error, 'too many redirects');
    assert.equal(a.result.hops, dl.MAX_HOPS);
    assert.equal(a.get.calls.length, 6, 'the sixth redirect response was read, then the chain stopped');
    noFiles(a.dest);

    const five = chainRoutes(5, { status: 200, body: 'ok' });
    const dirB = tempDir('dl-child-');
    const b = await runIn(dirB, five.routes, { url: five.first });
    assert.equal(b.result.ok, true, b.result.error);
    assert.equal(b.result.hops, 5);
    assert.equal(fs.readFileSync(b.dest, 'utf8'), 'ok');
  });

  test('7e. a body past maxBytes fails and leaves no .part; so does an announced length past it', async () => {
    const dirA = tempDir('dl-child-');
    const a = await runIn(dirA, { [ZIP_URL]: { status: 200, body: 'ten bytes!' } }, { maxBytes: 4 });
    assert.equal(a.result.ok, false);
    assert.match(a.result.error, /exceeds 4 bytes/);
    noFiles(a.dest);

    const dirB = tempDir('dl-child-');
    const b = await runIn(
      dirB,
      { [ZIP_URL]: { status: 200, headers: { 'content-length': '999999' }, body: 'x' } },
      { maxBytes: 4 },
    );
    assert.equal(b.result.ok, false);
    assert.match(b.result.error, /exceeds 4 bytes/);
    noFiles(b.dest);
  });

  test('7f. a non-200 answer, a short body, a dropped connection and a network error each fail cleanly', async () => {
    const cases = [
      [{ status: 404 }, /^HTTP 404$/],
      [{ status: 503 }, /^HTTP 503$/],
      [{ status: 200, headers: { 'content-length': '10' }, body: 'short' }, /incomplete download: got 5 of 10 bytes/],
      [{ status: 200, body: 'abc', abort: true }, /connection closed before the download finished/],
      [{ status: 302, headers: {} }, /redirect without a location/],
    ];
    for (const [route, pattern] of cases) {
      const dir = tempDir('dl-child-');
      const { result, dest } = await runIn(dir, { [ZIP_URL]: route });
      assert.equal(result.ok, false, JSON.stringify(route));
      assert.match(result.error, pattern, JSON.stringify(route));
      noFiles(dest);
    }
    const dir = tempDir('dl-child-');
    const net = await runIn(dir, {});
    assert.equal(net.result.ok, false);
    assert.match(net.result.error, /no fake route/);
    noFiles(net.dest);
  });

  test('7g. a request that never answers is cut at timeoutMs and destroyed', async () => {
    const dir = tempDir('dl-child-');
    const { result, get, dest } = await runIn(dir, { [ZIP_URL]: { hang: true } }, { timeoutMs: 30 });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'timeout after 30 ms');
    assert.equal(get.requests[0].destroyed, true);
    noFiles(dest);
  });

  test('7h. an unwritable destination fails with a write error and no file', async () => {
    const dir = tempDir('dl-child-');
    const dest = path.join(dir, 'missing-dir', 'out.bin');
    const { result } = await runIn(dir, { [ZIP_URL]: { status: 200, body: 'abc' } }, { dest });
    assert.equal(result.ok, false);
    assert.match(result.error, /write failed/);
    assert.equal(fs.existsSync(dest), false);
  });

  test('7i. headOnly reads the first answer and does not follow it', async () => {
    const dir = tempDir('dl-child-');
    const latest = `${dl.RELEASES}/latest`;
    const location = `${dl.RELEASES}/tag/v0.40.25`;
    const { result, get, dest } = await runIn(
      dir,
      { [latest]: { status: 302, headers: { location } } },
      { url: latest, headOnly: true, dest: undefined },
    );
    assert.deepEqual(
      { ok: result.ok, status: result.status, location: result.location, error: result.error },
      { ok: true, status: 302, location, error: null },
    );
    assert.equal(get.calls.length, 1);
    noFiles(dest);
  });

  test('7j. progress lines appear once per 5% for a large body and never for a small one', async () => {
    const dir = tempDir('dl-child-');
    const big = Buffer.alloc(2 * 1024 * 1024, 7);
    const a = await runIn(
      dir,
      { [ZIP_URL]: { status: 200, headers: { 'content-length': String(big.length) }, body: big } },
      { maxBytes: 4 * 1024 * 1024 },
    );
    assert.equal(a.result.ok, true, a.result.error);
    assert.ok(a.progress.length >= 1 && a.progress.length <= 21, `progress lines: ${a.progress.length}`);
    assert.match(a.progress[a.progress.length - 1], /100%/);
    assert.match(a.progress[0], /out\.bin/);

    const dir2 = tempDir('dl-child-');
    const b = await runIn(dir2, { [ZIP_URL]: { status: 200, headers: { 'content-length': '5' }, body: 'hello' } });
    assert.equal(b.result.ok, true);
    assert.deepEqual(b.progress, []);
  });
});

describe('CHILD_SCRIPT: the real script, run in a real child with https.get replaced by a preload', () => {
  // The script is runChild's source plus its helpers, stringified. Running it for real is what proves that nothing in
  // runChild reaches for a module-scope name the child does not have.
  const PRELOAD = [
    "const https = require('https');",
    "const { PassThrough } = require('stream');",
    "const { EventEmitter } = require('events');",
    'const routes = JSON.parse(process.env.FAKE_ROUTES);',
    'https.get = (url, opts, cb) => {',
    '  const req = new EventEmitter();',
    '  req.destroy = () => {};',
    '  setImmediate(() => {',
    '    const route = routes[String(url)];',
    "    if (!route) { req.emit('error', new Error('no fake route for ' + url)); return; }",
    '    const res = new PassThrough();',
    '    res.statusCode = route.status;',
    '    res.headers = route.headers || {};',
    '    cb(res);',
    "    res.end(route.body || '');",
    '  });',
    '  return req;',
    '};',
  ].join('\n');

  function withPreload(routes) {
    const scripts = tempDir('dl-preload-');
    const preload = path.join(scripts, 'preload.cjs');
    fs.writeFileSync(preload, PRELOAD);
    return (command, args, options) =>
      childProcess.spawnSync(command, ['-r', preload, ...args], {
        ...options,
        env: { ...options.env, FAKE_ROUTES: JSON.stringify(routes) },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
  }

  test('7k. download() through the real child: a redirect, a body, a digest and a renamed file', () => {
    const out = tempDir('dl-out-');
    const dest = path.join(out, 'file.bin');
    const spawnSyncImpl = withPreload({
      [ZIP_URL]: { status: 307, headers: { location: TAG_URL } },
      [TAG_URL]: { status: 302, headers: { location: ASSET_URL } },
      [ASSET_URL]: { status: 200, body: 'hello' },
    });
    const r = dl.download({ url: ZIP_URL, dest }, { env: TEST_ENV, spawnSyncImpl });
    assert.deepEqual(r, { ok: true, bytes: 5, sha256: sha('hello'), finalUrl: ASSET_URL, hops: 2, error: null });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'hello');
    assert.equal(fs.existsSync(`${dest}.part`), false);
  });

  test('7l. download() through the real child: a refused hop and a missing route leave nothing behind', () => {
    const out = tempDir('dl-out-');
    const dest = path.join(out, 'file.bin');
    const refused = dl.download(
      { url: ZIP_URL, dest },
      {
        env: TEST_ENV,
        spawnSyncImpl: withPreload({ [ZIP_URL]: { status: 302, headers: { location: 'https://evil.example/x' } } }),
      },
    );
    assert.equal(refused.ok, false);
    assert.equal(refused.error, 'redirect to evil.example refused');
    noFiles(dest);

    const missing = dl.download({ url: ZIP_URL, dest }, { env: TEST_ENV, spawnSyncImpl: withPreload({}) });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /no fake route/);
    noFiles(dest);
  });

  test('7m. resolveLatestVersion() through the real child reads the tag and does not follow it', () => {
    const latest = `${dl.RELEASES}/latest`;
    const spawnSyncImpl = withPreload({
      [latest]: { status: 302, headers: { location: `${dl.RELEASES}/tag/v0.40.25` } },
    });
    assert.deepEqual(dl.resolveLatestVersion({ env: TEST_ENV, spawnSyncImpl }), {
      ok: true,
      version: '0.40.25',
      error: null,
    });
  });

  test('7n. the script answers a bad request with a JSON error, not a crash', () => {
    const r = childProcess.spawnSync(process.execPath, ['-e', dl.CHILD_SCRIPT], {
      input: 'not json',
      env: { PATH: PATH_ENV },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, false);
    assert.match(out.error, /request/);
  });
});

function spawnSpy(result) {
  const calls = [];
  const fn = (command, args, options) => {
    calls.push({ command, args, options });
    return typeof result === 'function' ? result(command, args, options) : result;
  };
  return { fn, calls };
}

const childOk = (payload) => ({ status: 0, signal: null, stdout: JSON.stringify(payload), stderr: null });

describe('download (parent)', () => {
  test('6. writes the url, the final dest, the limits and the allow rules to the child, and returns its answer', () => {
    const dir = tempDir('dl-parent-');
    const dest = path.join(dir, 'Ollama-darwin.zip');
    const spy = spawnSpy(childOk({ ok: true, bytes: 5, sha256: 'ab', hops: 2, finalUrl: ASSET_URL }));
    const r = dl.download({ url: ZIP_URL, dest }, { env: TEST_ENV, spawnSyncImpl: spy.fn });
    assert.deepEqual(r, { ok: true, bytes: 5, sha256: 'ab', finalUrl: ASSET_URL, hops: 2, error: null });
    assert.equal(spy.calls.length, 1);
    const call = spy.calls[0];
    assert.equal(call.command, process.execPath);
    assert.deepEqual(call.args, ['-e', dl.CHILD_SCRIPT]);
    const sent = JSON.parse(call.options.input);
    assert.equal(sent.url, ZIP_URL);
    assert.equal(sent.dest, dest, 'the child, not the parent, appends .part');
    assert.equal(sent.timeoutMs, 30 * 60 * 1000);
    assert.equal(sent.maxBytes, 3 * 1024 * 1024 * 1024);
    assert.deepEqual(sent.allow, JSON.parse(JSON.stringify(dl.ALLOW_RULES)));
    assert.deepEqual(call.options.env, { PATH: PATH_ENV });
    assert.equal(call.options.timeout, 30 * 60 * 1000 + 5000);
    assert.deepEqual(call.options.stdio, ['pipe', 'pipe', 'inherit']);
  });

  test('6a. honours timeoutMs and maxBytes from the caller', () => {
    const dir = tempDir('dl-parent-');
    const spy = spawnSpy(childOk({ ok: true, bytes: 1, sha256: 'ab', hops: 0, finalUrl: ZIP_URL }));
    dl.download({ url: ZIP_URL, dest: path.join(dir, 'f'), timeoutMs: 1234, maxBytes: 65536 }, { env: TEST_ENV, spawnSyncImpl: spy.fn });
    const sent = JSON.parse(spy.calls[0].options.input);
    assert.equal(sent.timeoutMs, 1234);
    assert.equal(sent.maxBytes, 65536);
    assert.equal(spy.calls[0].options.timeout, 1234 + 5000);
  });

  test('6b. a first URL that is not allowed is refused with no spawn', () => {
    const dir = tempDir('dl-parent-');
    const dest = path.join(dir, 'f');
    const refused = [
      'http://ollama.com/install.sh',
      'https://ollama.com:8080/install.sh',
      'https://evil.example/x',
      'https://ollama.com/library/clef',
      'https://192.0.2.10/install.sh',
      'not a url',
      undefined,
    ];
    for (const url of refused) {
      const spy = spawnSpy(childOk({ ok: true }));
      const r = dl.download({ url, dest }, { env: TEST_ENV, spawnSyncImpl: spy.fn });
      assert.equal(r.ok, false, String(url));
      assert.match(r.error, /refused/, String(url));
      assert.equal(spy.calls.length, 0, String(url));
    }
  });

  test('6c. a request without a destination or that is not an object is refused with no spawn', () => {
    const spy = spawnSpy(childOk({ ok: true }));
    for (const req of [{ url: ZIP_URL }, { url: ZIP_URL, dest: '' }, null, 'x']) {
      const r = dl.download(req, { env: TEST_ENV, spawnSyncImpl: spy.fn });
      assert.equal(r.ok, false);
    }
    assert.equal(spy.calls.length, 0);
  });

  test('6d. a failing child is reported, never thrown, and its .part file is removed', () => {
    const dir = tempDir('dl-parent-');
    const dest = path.join(dir, 'f.bin');
    const failures = [
      [{ error: Object.assign(new Error('spawnSync node ETIMEDOUT'), { code: 'ETIMEDOUT' }) }, /timed out/],
      [{ error: new Error('spawn failed') }, /spawn failed/],
      [{ status: 0, stdout: 'not json', stderr: null }, /not JSON/],
      [{ status: 0, stdout: JSON.stringify({ ok: false, error: 'HTTP 404', hops: 1, finalUrl: ZIP_URL }) }, /^HTTP 404$/],
      [{ status: 0, stdout: JSON.stringify([1, 2]) }, /not JSON|not an object/],
    ];
    for (const [child, pattern] of failures) {
      fs.writeFileSync(`${dest}.part`, 'half');
      const r = dl.download({ url: ZIP_URL, dest }, { env: TEST_ENV, spawnSyncImpl: () => child });
      assert.equal(r.ok, false);
      assert.match(r.error, pattern);
      assert.equal(fs.existsSync(`${dest}.part`), false, 'a failed child leaves no partial file');
    }
    const thrown = dl.download({ url: ZIP_URL, dest }, {
      env: TEST_ENV,
      spawnSyncImpl: () => {
        throw new Error('boom');
      },
    });
    assert.equal(thrown.ok, false);
    assert.match(thrown.error, /boom/);
  });
});

describe('resolveLatestVersion', () => {
  const LATEST = `${dl.RELEASES}/latest`;
  const headAnswer = (status, location) => childOk({ ok: true, status, location, hops: 0, error: null });

  test('7o. asks the child for the first answer of releases/latest only, and parses the tag', () => {
    const spy = spawnSpy(headAnswer(302, `${dl.RELEASES}/tag/v0.40.25`));
    const r = dl.resolveLatestVersion({ env: TEST_ENV, spawnSyncImpl: spy.fn });
    assert.deepEqual(r, { ok: true, version: '0.40.25', error: null });
    assert.equal(spy.calls.length, 1);
    const sent = JSON.parse(spy.calls[0].options.input);
    assert.equal(sent.url, LATEST);
    assert.equal(sent.headOnly, true);
    assert.deepEqual(sent.allow, JSON.parse(JSON.stringify(dl.ALLOW_RULES)));
  });

  test('7p. fails on a page that does not redirect, a tag it cannot read, a refused host and a failing child', () => {
    const cases = [
      [headAnswer(200, null), /did not redirect/],
      [headAnswer(302, `${dl.RELEASES}/tag/nightly`), /tag/],
      [headAnswer(302, 'https://evil.example/ollama/ollama/releases/tag/v0.40.25'), /refused/],
      [headAnswer(302, null), /did not redirect/],
      [{ status: 0, stdout: JSON.stringify({ ok: false, error: 'timeout after 15000 ms' }) }, /timeout after 15000 ms/],
    ];
    for (const [child, pattern] of cases) {
      const r = dl.resolveLatestVersion({ env: TEST_ENV, spawnSyncImpl: () => child });
      assert.equal(r.ok, false);
      assert.equal(r.version, null);
      assert.match(r.error, pattern);
    }
  });
});

describe('fetchVerified', () => {
  const VERSION = '0.40.25';
  const ASSET = 'Ollama-darwin.zip';
  const BYTES = Buffer.from('pretend this is a zip');
  const SUMS_URL = `${dl.RELEASES}/download/v${VERSION}/sha256sum.txt`;
  const FILE_URL = `${dl.RELEASES}/download/v${VERSION}/${ASSET}`;

  // A fake download that writes the bytes it is told to serve at req.dest, like the real child does.
  function fakeDownloader(served) {
    const calls = [];
    const fn = (req) => {
      calls.push(req);
      if (!Object.prototype.hasOwnProperty.call(served, req.url)) return { ok: false, error: 'HTTP 404', hops: 0 };
      fs.writeFileSync(req.dest, served[req.url]);
      return { ok: true, bytes: served[req.url].length, sha256: sha(served[req.url]), finalUrl: req.url, hops: 1, error: null };
    };
    return { fn, calls };
  }
  const sumsFor = (digest, name = ASSET) => `${'0'.repeat(64)}  ./install.sh\n${digest}  ./${name}\n`;

  test('8. a matching digest is ok: both files come from the same pinned tag, the sums file is gone', () => {
    const dir = tempDir('dl-fetch-');
    const d = fakeDownloader({ [SUMS_URL]: sumsFor(sha(BYTES)), [FILE_URL]: BYTES });
    const r = dl.fetchVerified({ version: VERSION, asset: ASSET, dir }, { download: d.fn });
    assert.deepEqual(r, { ok: true, file: path.join(dir, ASSET), sha256: sha(BYTES), expected: sha(BYTES), error: null });
    assert.equal(fs.existsSync(r.file), true);
    assert.equal(fs.existsSync(path.join(dir, 'sha256sum.txt')), false);
    assert.deepEqual(
      d.calls.map((c) => c.url),
      [SUMS_URL, FILE_URL],
    );
    assert.equal(d.calls[0].maxBytes, 64 * 1024);
    assert.equal(d.calls[0].dest, path.join(dir, 'sha256sum.txt'));
    assert.equal(d.calls[1].dest, path.join(dir, ASSET));
  });

  test('8a. the digest comparison is case-insensitive and creates the directory', () => {
    const dir = path.join(tempDir('dl-fetch-'), 'nested', 'dir');
    const d = fakeDownloader({ [SUMS_URL]: sumsFor(sha(BYTES).toUpperCase()), [FILE_URL]: BYTES });
    const r = dl.fetchVerified({ version: VERSION, asset: ASSET, dir }, { download: d.fn });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.expected, sha(BYTES));
  });

  test('8b. a mismatching digest is not ok, deletes the file and names both digests', () => {
    const dir = tempDir('dl-fetch-');
    const wrong = sha(Buffer.from('some other file'));
    const d = fakeDownloader({ [SUMS_URL]: sumsFor(wrong), [FILE_URL]: BYTES });
    const r = dl.fetchVerified({ version: VERSION, asset: ASSET, dir }, { download: d.fn });
    assert.equal(r.ok, false);
    assert.equal(r.error, `sha256 mismatch for ${ASSET}: got ${sha(BYTES)}, expected ${wrong}`);
    assert.equal(r.sha256, sha(BYTES));
    assert.equal(r.expected, wrong);
    assert.equal(r.file, null);
    assert.equal(fs.existsSync(path.join(dir, ASSET)), false);
  });

  test('8c. a sums file without the asset is an error naming the asset, and the asset is never downloaded', () => {
    const dir = tempDir('dl-fetch-');
    const d = fakeDownloader({ [SUMS_URL]: sumsFor(sha(BYTES), 'something-else.zip'), [FILE_URL]: BYTES });
    const r = dl.fetchVerified({ version: VERSION, asset: ASSET, dir }, { download: d.fn });
    assert.equal(r.ok, false);
    assert.match(r.error, /Ollama-darwin\.zip/);
    assert.match(r.error, /sha256sum\.txt/);
    assert.equal(d.calls.length, 1);
    assert.equal(fs.existsSync(path.join(dir, ASSET)), false);
  });

  test('8d. a failed download of the sums or of the asset is reported and leaves no verified file', () => {
    const dirA = tempDir('dl-fetch-');
    const a = dl.fetchVerified({ version: VERSION, asset: ASSET, dir: dirA }, { download: fakeDownloader({}).fn });
    assert.equal(a.ok, false);
    assert.match(a.error, /sha256sum\.txt/);
    assert.match(a.error, /HTTP 404/);

    const dirB = tempDir('dl-fetch-');
    const b = dl.fetchVerified(
      { version: VERSION, asset: ASSET, dir: dirB },
      { download: fakeDownloader({ [SUMS_URL]: sumsFor(sha(BYTES)) }).fn },
    );
    assert.equal(b.ok, false);
    assert.match(b.error, /Ollama-darwin\.zip/);
    assert.match(b.error, /HTTP 404/);
    assert.equal(fs.existsSync(path.join(dirB, ASSET)), false);
  });

  test('8e. refuses latest, a partial version, a path-like asset and the sums file itself, with no download', () => {
    const dir = tempDir('dl-fetch-');
    const d = fakeDownloader({});
    const bad = [
      { version: 'latest', asset: ASSET, dir },
      { version: '0.40', asset: ASSET, dir },
      { version: VERSION, asset: '../x', dir },
      { version: VERSION, asset: 'a/b', dir },
      { version: VERSION, asset: 'sha256sum.txt', dir },
      { version: VERSION, asset: ASSET, dir: '' },
      { version: VERSION, asset: ASSET },
      null,
    ];
    for (const opts of bad) {
      const r = dl.fetchVerified(opts, { download: d.fn });
      assert.equal(r.ok, false, JSON.stringify(opts));
      assert.equal(typeof r.error, 'string');
    }
    assert.equal(d.calls.length, 0);
  });

  test('8f. without an injected download it goes through the parent download and its spawn seam', () => {
    const dir = tempDir('dl-fetch-');
    const urls = [];
    const spawnSyncImpl = (command, args, options) => {
      const sent = JSON.parse(options.input);
      urls.push(sent.url);
      fs.writeFileSync(sent.dest, sent.url === SUMS_URL ? sumsFor(sha(BYTES)) : BYTES);
      return childOk({ ok: true, bytes: 1, sha256: sent.url === SUMS_URL ? sha('x') : sha(BYTES), hops: 1, finalUrl: sent.url });
    };
    const r = dl.fetchVerified({ version: VERSION, asset: ASSET, dir }, { env: TEST_ENV, spawnSyncImpl });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(urls, [SUMS_URL, FILE_URL]);
  });
});

describe('verifyMacApp', () => {
  const APP = '/opt/test-apps/Ollama.app';
  const CODESIGN_DV = (team) =>
    [
      'Executable=/opt/test-apps/Ollama.app/Contents/MacOS/Ollama',
      'Identifier=example.bundle.id',
      'Format=app bundle with Mach-O universal (x86_64 arm64)',
      'Authority=Developer ID Application: Example Vendor (3MU9H2V9Y9)',
      'Authority=Developer ID Certification Authority',
      'Authority=Apple Root CA',
      'Notarization Ticket=stapled',
      `TeamIdentifier=${team}`,
      'Sealed Resources version=2 rules=13 files=1',
    ].join('\n');
  const SPCTL_OK = `${APP}: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Example Vendor (3MU9H2V9Y9)\n`;

  // A fake exec keyed by the program and its first argument; each entry is {status, stderr}.
  function fakeExec(overrides = {}) {
    const calls = [];
    const table = {
      'codesign --verify': { status: 0, stdout: '', stderr: '' },
      'codesign -dv': { status: 0, stdout: '', stderr: CODESIGN_DV('3MU9H2V9Y9') },
      'spctl --assess': { status: 0, stdout: '', stderr: SPCTL_OK },
      ...overrides,
    };
    const fn = (command, args, options) => {
      calls.push({ command, args, options });
      return table[`${command} ${args[0]}`];
    };
    return { fn, calls };
  }

  test('9. passes when the signature verifies, spctl says Notarized Developer ID and the team is right', () => {
    const x = fakeExec();
    const r = dl.verifyMacApp(APP, { exec: x.fn });
    assert.deepEqual(r, { ok: true, checks: { signature: true, notarized: true, team: true }, error: null });
    assert.deepEqual(
      x.calls.map((c) => [c.command, c.args]),
      [
        ['codesign', ['--verify', '--deep', '--strict', APP]],
        ['codesign', ['-dv', '--verbose=2', APP]],
        ['spctl', ['--assess', '--type', 'execute', '-vv', APP]],
      ],
    );
  });

  test('9a. a wrong TeamIdentifier fails the team check, even when the Authority line carries the right id', () => {
    const x = fakeExec({ 'codesign -dv': { status: 0, stdout: '', stderr: CODESIGN_DV('AAAAAAAAAA') } });
    const r = dl.verifyMacApp(APP, { exec: x.fn });
    assert.equal(r.ok, false);
    assert.deepEqual(r.checks, { signature: true, notarized: true, team: false });
    assert.match(r.error, /AAAAAAAAAA/);
    assert.match(r.error, /3MU9H2V9Y9/);
  });

  test('9b. a TeamIdentifier that only starts with the right id, or is missing, fails the team check', () => {
    for (const stderr of ['TeamIdentifier=3MU9H2V9Y9X\n', 'TeamIdentifier=3MU9H2V9Y\n', 'Identifier=3MU9H2V9Y9\n', '']) {
      const r = dl.verifyMacApp(APP, { exec: fakeExec({ 'codesign -dv': { status: 0, stdout: '', stderr } }).fn });
      assert.equal(r.ok, false, stderr);
      assert.equal(r.checks.team, false, stderr);
    }
  });

  test('9c. spctl rejected, or accepted as plain Developer ID without notarization, fails the notarized check', () => {
    const rejected = fakeExec({
      'spctl --assess': { status: 3, stdout: '', stderr: `${APP}: rejected\nsource=no usable signature\n` },
    });
    const a = dl.verifyMacApp(APP, { exec: rejected.fn });
    assert.equal(a.ok, false);
    assert.deepEqual(a.checks, { signature: true, notarized: false, team: true });
    assert.match(a.error, /notariz/i);

    const plain = fakeExec({ 'spctl --assess': { status: 0, stdout: '', stderr: `${APP}: accepted\nsource=Developer ID\n` } });
    const b = dl.verifyMacApp(APP, { exec: plain.fn });
    assert.equal(b.ok, false);
    assert.equal(b.checks.notarized, false);
  });

  test('9d. a codesign verify that exits 1 fails the signature check and reports why', () => {
    const x = fakeExec({
      'codesign --verify': { status: 1, stdout: '', stderr: `${APP}: a sealed resource is missing or invalid\nmore\n` },
    });
    const r = dl.verifyMacApp(APP, { exec: x.fn });
    assert.equal(r.ok, false);
    assert.equal(r.checks.signature, false);
    assert.match(r.error, /sealed resource is missing or invalid/);
    assert.doesNotMatch(r.error, /more/, 'only the first line of the tool output is reported');
  });

  test('9e. a program that cannot run, a throwing exec and an unusable path each fail without throwing', () => {
    const missing = dl.verifyMacApp(APP, { exec: () => ({ status: null, stdout: '', stderr: '', error: 'spawn codesign ENOENT' }) });
    assert.equal(missing.ok, false);
    assert.deepEqual(missing.checks, { signature: false, notarized: false, team: false });

    const thrown = dl.verifyMacApp(APP, {
      exec: () => {
        throw new Error('boom');
      },
    });
    assert.equal(thrown.ok, false);

    const x = fakeExec();
    for (const bad of ['-rf', '', undefined, `${APP}\0x`]) {
      const r = dl.verifyMacApp(bad, { exec: x.fn });
      assert.equal(r.ok, false, String(bad));
    }
    assert.equal(x.calls.length, 0, 'an unusable path never reaches exec');
  });
});

describe('extractZip', () => {
  const ZIP = '/opt/test-downloads/Ollama-darwin.zip';

  test('10. refuses a destination that is not empty, with no exec', () => {
    const dest = tempDir('dl-extract-');
    fs.writeFileSync(path.join(dest, 'left-over.txt'), 'x');
    const calls = [];
    const r = dl.extractZip(ZIP, dest, { platform: 'darwin', exec: (...a) => (calls.push(a), { status: 0 }) });
    assert.equal(r.ok, false);
    assert.match(r.error, /not empty/);
    assert.equal(calls.length, 0);
  });

  test('10a. on linux (and any non-darwin platform) it is an error without exec', () => {
    const dest = tempDir('dl-extract-');
    for (const platform of ['linux', 'win32']) {
      const calls = [];
      const r = dl.extractZip(ZIP, dest, { platform, exec: (...a) => (calls.push(a), { status: 0 }) });
      assert.equal(r.ok, false, platform);
      assert.match(r.error, /macOS/);
      assert.equal(calls.length, 0, platform);
    }
  });

  test('10b. on darwin it runs ditto -x -k into an empty or a missing directory', () => {
    const empty = tempDir('dl-extract-');
    const missing = path.join(tempDir('dl-extract-'), 'not-yet');
    for (const dest of [empty, missing]) {
      const calls = [];
      const r = dl.extractZip(ZIP, dest, {
        platform: 'darwin',
        exec: (command, args, options) => {
          calls.push({ command, args, options });
          return { status: 0, stdout: '', stderr: '' };
        },
      });
      assert.deepEqual(r, { ok: true, error: null });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].command, 'ditto');
      assert.deepEqual(calls[0].args, ['-x', '-k', ZIP, dest]);
      assert.equal(calls[0].options.timeoutMs, 120000);
    }
  });

  test('10c. a failing ditto, a throwing exec and an unusable path are errors', () => {
    const dest = tempDir('dl-extract-');
    const failed = dl.extractZip(ZIP, dest, {
      platform: 'darwin',
      exec: () => ({ status: 1, stdout: '', stderr: 'ditto: bad archive\nmore' }),
    });
    assert.equal(failed.ok, false);
    assert.match(failed.error, /ditto: bad archive/);
    assert.doesNotMatch(failed.error, /more/);

    const thrown = dl.extractZip(ZIP, dest, {
      platform: 'darwin',
      exec: () => {
        throw new Error('boom');
      },
    });
    assert.equal(thrown.ok, false);

    const calls = [];
    const exec = (...a) => (calls.push(a), { status: 0 });
    for (const [zip, to] of [['-bad.zip', dest], [ZIP, '-bad'], ['', dest], [ZIP, ''], [undefined, dest]]) {
      assert.equal(dl.extractZip(zip, to, { platform: 'darwin', exec }).ok, false);
    }
    assert.equal(calls.length, 0);
  });
});

describe('the test-context guard', () => {
  const counted = ['spawnSync', 'spawn', 'execFileSync', 'execFile', 'execSync', 'exec', 'fork'];

  function withSpies(fn) {
    const original = {};
    const seen = [];
    for (const name of counted) {
      original[name] = childProcess[name];
      childProcess[name] = (...args) => {
        seen.push(name);
        return { status: 1, stdout: '', stderr: '', error: new Error('spy') };
      };
    }
    try {
      return fn(seen);
    } finally {
      for (const name of counted) childProcess[name] = original[name];
    }
  }

  test('11. with nothing injected, every function that would connect or exec returns the disabled error', () => {
    const dir = tempDir('dl-guard-');
    withSpies((seen) => {
      const results = {
        download: dl.download({ url: ZIP_URL, dest: path.join(dir, 'f') }, { env: TEST_ENV }),
        resolveLatestVersion: dl.resolveLatestVersion({ env: TEST_ENV }),
        extractZip: dl.extractZip('/opt/test-downloads/z.zip', path.join(dir, 'x'), { env: TEST_ENV, platform: 'darwin' }),
        verifyMacApp: dl.verifyMacApp('/opt/test-apps/Ollama.app', { env: TEST_ENV }),
        fetchVerified: dl.fetchVerified({ version: '0.40.25', asset: 'Ollama-darwin.zip', dir: path.join(dir, 'v') }, { env: TEST_ENV }),
      };
      for (const [name, r] of Object.entries(results)) {
        assert.equal(r.ok, false, name);
        assert.equal(r.error, DISABLED, name);
      }
      assert.deepEqual(results.verifyMacApp.checks, { signature: false, notarized: false, team: false });
      assert.equal(results.resolveLatestVersion.version, null);
      assert.deepEqual(seen, [], 'no child_process call was made');
    });
    assert.equal(fs.existsSync(path.join(dir, 'v')), false, 'fetchVerified created nothing');
  });

  test('11a. NODE_TEST_CONTEXT in process.env disables them too, whatever env was passed', () => {
    const had = Object.prototype.hasOwnProperty.call(process.env, 'NODE_TEST_CONTEXT');
    const before = process.env.NODE_TEST_CONTEXT;
    process.env.NODE_TEST_CONTEXT = 'child-v8';
    const dir = tempDir('dl-guard-');
    try {
      withSpies((seen) => {
        assert.equal(dl.download({ url: ZIP_URL, dest: path.join(dir, 'f') }, { env: PROD_ENV }).error, DISABLED);
        assert.equal(dl.resolveLatestVersion({ env: PROD_ENV }).error, DISABLED);
        assert.equal(dl.verifyMacApp('/opt/test-apps/Ollama.app', { env: PROD_ENV }).error, DISABLED);
        assert.deepEqual(seen, []);
      });
    } finally {
      if (had) process.env.NODE_TEST_CONTEXT = before;
      else delete process.env.NODE_TEST_CONTEXT;
    }
  });

  test('11b. an injected seam lifts the guard for that function only', () => {
    const dir = tempDir('dl-guard-');
    const spy = spawnSpy(childOk({ ok: true, bytes: 1, sha256: 'ab', hops: 0, finalUrl: ZIP_URL }));
    const r = dl.download({ url: ZIP_URL, dest: path.join(dir, 'f') }, { env: TEST_ENV, spawnSyncImpl: spy.fn });
    assert.equal(r.ok, true);
    assert.equal(spy.calls.length, 1);
    assert.equal(dl.verifyMacApp('/opt/test-apps/Ollama.app', { env: TEST_ENV, spawnSyncImpl: spy.fn }).error, DISABLED);
  });
});

describe('the module source', () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, 'decision-download.cjs'), 'utf8');

  test('12. uses no global fetch, abort controller, promise streams, statfs or shell, and runs no curl or wget', () => {
    assert.doesNotMatch(SOURCE, /\bfetch\(/);
    assert.doesNotMatch(SOURCE, /AbortController/);
    assert.doesNotMatch(SOURCE, /stream\/promises/);
    assert.doesNotMatch(SOURCE, /statfsSync/);
    assert.doesNotMatch(SOURCE, /shell:\s*true/);
    assert.doesNotMatch(SOURCE, /['"`](curl|wget)['"` ]/);
    assert.doesNotMatch(SOURCE, /\bexecSync\b|childProcess\.exec\(/);
  });

  test('12a. requires only node builtins', () => {
    const required = [...SOURCE.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    const builtins = new Set(['fs', 'path', 'child_process', 'https', 'crypto']);
    for (const name of required) assert.ok(builtins.has(name), `${name} is a node builtin`);
  });

  test('12b. the CHILD_SCRIPT embeds the shared rules function and constants, not copies written twice', () => {
    assert.match(dl.CHILD_SCRIPT, /function urlRefusal\(/);
    assert.match(dl.CHILD_SCRIPT, /function runChild\(/);
    assert.match(dl.CHILD_SCRIPT, /const MAX_HOPS = 5;/);
  });
});
