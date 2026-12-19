'use strict';

/**
 * decision-transport.cjs — the only network code of the decision client (quick 49, TRD 49-02).
 *
 *   request({method, url, body, timeoutMs}, {env, spawnSyncImpl, spawnSync}) -> {ok, status, json, error, timedOut, ms}
 *
 * request() is synchronous because the hooks call it from a synchronous main(). It runs ONE node child that fetches
 * the URL with an abort timeout and reports a result on stdout. Nothing in this process uses fetch or an async API.
 *
 *   - Loopback only: a URL that is not http on 127.0.0.1, [::1] or localhost, or that uses port 8080, is refused
 *     before anything is spawned (decision-config.isLoopbackUrl). The child sends `redirect: 'error'`, so a loopback
 *     server cannot bounce a request off the machine.
 *   - The child gets {PATH} as its whole environment: no NODE_OPTIONS, proxy variables or credentials.
 *   - Under `node --test` (NODE_TEST_CONTEXT set) it never connects. It serves the JSON file named by
 *     AOFORGE_DECISION_FAKE_RESPONSES ({"GET /api/tags": {status, json}, ...}) or returns
 *     `network disabled under node --test`. Outside a test run that variable is ignored.
 *   - It never throws. Every failure is {ok: false, ...} with `status` 0 when no HTTP status was seen.
 *
 * Test seams: `spawnSyncImpl` replaces child_process.spawnSync and also lifts the test-context guard (the test is then
 * in charge of what runs). `spawnSync` replaces only the default spawner and stays behind the guard.
 */

const fs = require('fs');
const childProcess = require('child_process');
const { isLoopbackUrl } = require('./decision-config.cjs');

const DEFAULT_TIMEOUT_MS = 5000;
const OUTER_TIMEOUT_SLACK_MS = 1000; // covers node startup; the child aborts first
const MAX_BUFFER = 4 * 1024 * 1024; // a System One answer is 1-3 KB, but /api/tags lists every model
const METHODS = new Set(['GET', 'POST']);
const NETWORK_DISABLED = 'network disabled under node --test';

// The child: read one request from stdin, fetch it with an abort timer, print one result as JSON. It exits through the
// stdout write callback, so a keep-alive socket cannot hold it open and the result is never cut short.
const CHILD_SCRIPT = [
  'const chunks = [];',
  "process.stdin.on('data', (c) => chunks.push(c));",
  "process.stdin.on('end', () => {",
  '  main().then(',
  '    (out) => emit(out),',
  "    (e) => emit({ ok: false, status: 0, json: null, error: String((e && e.message) || e), timedOut: false, ms: 0 }),",
  '  );',
  '});',
  'function emit(out) {',
  '  process.stdout.write(JSON.stringify(out), () => process.exit(0));',
  '}',
  'async function main() {',
  "  const req = JSON.parse(Buffer.concat(chunks).toString('utf8'));",
  '  const ac = new AbortController();',
  '  const t0 = process.hrtime.bigint();',
  '  const elapsed = () => Math.round(Number(process.hrtime.bigint() - t0) / 1e5) / 10;',
  '  const timer = setTimeout(() => ac.abort(), req.timeoutMs);',
  "  const hasBody = req.body !== undefined && req.body !== null && req.method !== 'GET';",
  '  try {',
  '    const res = await fetch(req.url, {',
  '      method: req.method,',
  "      headers: hasBody ? { 'content-type': 'application/json' } : undefined,",
  '      body: hasBody ? JSON.stringify(req.body) : undefined,',
  '      signal: ac.signal,',
  "      redirect: 'error',",
  '    });',
  '    const text = await res.text();',
  '    let json = null;',
  '    let parseError = null;',
  '    try {',
  '      json = JSON.parse(text);',
  '    } catch (e) {',
  "      parseError = 'response is not JSON';",
  '    }',
  '    let error = null;',
  '    if (!res.ok) {',
  "      const detail = json && typeof json.error === 'string' ? ': ' + json.error : parseError ? ' (' + parseError + ')' : '';",
  "      error = 'HTTP ' + res.status + detail;",
  '    } else if (parseError) {',
  '      error = parseError;',
  '    }',
  '    return { ok: res.ok && parseError === null, status: res.status, json, error, timedOut: false, ms: elapsed() };',
  '  } catch (e) {',
  "    const timedOut = ac.signal.aborted || (e && e.name === 'AbortError');",
  '    const cause = e && e.cause;',
  '    const code = cause && (cause.code || (Array.isArray(cause.errors) && cause.errors[0] && cause.errors[0].code));',
  "    const reason = timedOut ? 'timeout after ' + req.timeoutMs + ' ms' : code || (cause && cause.message) || (e && e.message) || String(e);",
  '    return { ok: false, status: 0, json: null, error: reason, timedOut: Boolean(timedOut), ms: elapsed() };',
  '  } finally {',
  '    clearTimeout(timer);',
  '  }',
  '}',
].join('\n');

/** testContext(env) -> whether this process runs under `node --test` (NODE_TEST_CONTEXT is set and not empty). */
function testContext(env) {
  return Boolean(env && env.NODE_TEST_CONTEXT);
}

function failure(error, timedOut = false) {
  return { ok: false, status: 0, json: null, error, timedOut, ms: 0 };
}

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function firstLine(text, max = 120) {
  return String(text).split('\n')[0].slice(0, max);
}

// Fake responses ------------------------------------------------------------------------------------------------

function firstQuestionName(body) {
  if (!isObject(body) || body.questions === undefined || body.questions === null) return null;
  const q = body.questions;
  if (Array.isArray(q)) return q[0] && typeof q[0].name === 'string' ? q[0].name : null;
  const keys = isObject(q) ? Object.keys(q) : [];
  return keys.length > 0 ? keys[0] : null;
}

function routeResult(route, req) {
  if (!isObject(route)) return failure('fake route is not an object');
  const ms = typeof route.ms === 'number' && Number.isFinite(route.ms) ? route.ms : 0;
  if (route.timedOut) return { ...failure(`timeout after ${req.timeoutMs} ms`, true), ms };
  if (route.error !== undefined && route.status === undefined) return { ...failure(String(route.error)), ms };
  const status = Number.isInteger(route.status) ? route.status : 200;
  const json = route.json === undefined ? null : route.json;
  const ok = status >= 200 && status < 300;
  const bodyError = json && typeof json.error === 'string' ? `: ${json.error}` : '';
  return { ok, status, json, error: ok ? null : `HTTP ${status}${bodyError}`, timedOut: false, ms };
}

function fakeResponse(req, file) {
  if (!file) return failure(NETWORK_DISABLED);
  let routes;
  try {
    routes = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return failure(`fake responses file unreadable: ${firstLine(e && e.message ? e.message : e)}`);
  }
  if (!isObject(routes)) return failure('fake responses file is not a JSON object');
  let pathname;
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    return failure('no fake route');
  }
  const base = `${req.method} ${pathname}`;
  const question = firstQuestionName(req.body);
  const keys = question === null ? [base] : [`${base}#${question}`, base];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(routes, key)) return routeResult(routes[key], req);
  }
  return failure('no fake route');
}

// The spawn path ------------------------------------------------------------------------------------------------

// Fills the fields a child result may lack. A result that is not an object is not a result.
function normalise(parsed) {
  if (!isObject(parsed)) return null;
  return {
    ok: parsed.ok === true,
    status: Number.isFinite(parsed.status) ? parsed.status : 0,
    json: parsed.json === undefined ? null : parsed.json,
    error: typeof parsed.error === 'string' ? parsed.error : null,
    timedOut: parsed.timedOut === true,
    ms: Number.isFinite(parsed.ms) ? parsed.ms : 0,
  };
}

function fromChild(r) {
  if (r && r.error) {
    if (r.error.code === 'ETIMEDOUT') return failure('transport timeout', true);
    return failure(`transport failed: ${firstLine(r.error.message || r.error)}`);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(r && typeof r.stdout === 'string' ? r.stdout : '');
  } catch {
    parsed = null;
  }
  const result = normalise(parsed);
  if (result) return result;
  const stderr = r && typeof r.stderr === 'string' && r.stderr.trim() !== '' ? `: ${firstLine(r.stderr.trim())}` : '';
  return failure(`child output was not JSON${stderr}`);
}

/**
 * request(req, deps) -> {ok, status, json, error, timedOut, ms}. See the file header. `req.method` is GET or POST
 * (default GET); `req.timeoutMs` defaults to 5000. Never throws.
 */
function request(req, deps = {}) {
  try {
    if (!isObject(req)) return failure('request must be an object');
    const env = deps.env !== undefined ? deps.env : process.env;
    const method = String(req.method || 'GET').toUpperCase();
    if (!METHODS.has(method)) return failure(`request refused: method ${method} is not allowed`);
    if (!isLoopbackUrl(req.url)) return failure('request refused: the URL is not loopback http, or uses a refused port');
    const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? Math.floor(req.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const normalised = { method, url: req.url, body: req.body, timeoutMs };

    if (!deps.spawnSyncImpl && testContext(env)) {
      return fakeResponse(normalised, env.AOFORGE_DECISION_FAKE_RESPONSES);
    }

    const spawn = deps.spawnSyncImpl || deps.spawnSync || childProcess.spawnSync;
    const r = spawn(process.execPath, ['-e', CHILD_SCRIPT], {
      input: JSON.stringify(normalised),
      env: { PATH: (env && env.PATH) || '' },
      timeout: timeoutMs + OUTER_TIMEOUT_SLACK_MS,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER,
    });
    return fromChild(r);
  } catch (e) {
    return failure(`transport error: ${firstLine(e && e.message ? e.message : e)}`);
  }
}

module.exports = { request, testContext, CHILD_SCRIPT };
