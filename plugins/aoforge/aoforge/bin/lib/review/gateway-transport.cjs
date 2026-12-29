'use strict';

/**
 * review/gateway-transport.cjs — objective 85, TRD 85-01 (GW-01)
 *
 * The only network code of the review family. Every other review module reaches a model through the gateway, and the
 * gateway reaches the network only through request() below, injected as `transport` so a test never connects.
 * gateway-network.repo.test.cjs fails CI when any other review file calls fetch or requires a net module.
 *
 *   request({ method, url, headers, body, timeoutMs }, { env, fetchImpl, now }) -> Promise<result>   never rejects
 *   result = { ok, status, json, text, error, timedOut, ms }
 *     ok        true only for a 2xx reply whose body parses as JSON
 *     status    the HTTP status, 0 when no reply was received or the request was refused
 *     json      the parsed body (null when there is none, it is not JSON, or a failure body echoed a secret)
 *     text      the first 2000 characters of the body, scrubbed (for diagnostics)
 *     error     null on success, else one short line: `request refused: ...`, NETWORK_DISABLED, `HTTP 500: ...`, a
 *               connection code such as ECONNREFUSED, `timeout after N ms`, `response is not JSON`
 *     timedOut  true when the timeout fired
 *     ms        elapsed milliseconds from the injected clock
 *
 * Under `node --test` (NODE_TEST_CONTEXT set in `env`) the default transport answers NETWORK_DISABLED before it looks at
 * fetch at all, so a test that forgot to inject one still cannot connect. Injecting `fetchImpl` lifts that guard: it is
 * the test seam. A result never holds the URL, its host or a header value that looks like a credential: error and text are
 * scrubbed of them, and a failure body that echoes one is not passed on. Redirects are an error, one fixed port is refused
 * (it is never a model server; see validate), and only GET and POST over http or https are sent. A string body is sent verbatim; any
 * other body is sent as JSON.
 */

const NETWORK_DISABLED = 'network disabled under node --test';

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 2000;
const MAX_DETAIL_CHARS = 160;
const DEFAULT_TIMEOUT_MS = 300000;
const MAX_TIMER_MS = 2147483647;
const METHODS = ['GET', 'POST'];
const SECRET_HEADER = /auth|key|token|secret|cookie|credential/i;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{2,40}$/;

function failure(fields) {
  return { ok: false, status: 0, json: null, text: '', error: null, timedOut: false, ms: 0, ...fields };
}

function refused(why) {
  return failure({ error: `request refused: ${why}` });
}

/** validate(req) -> { ok: true, method, target } | { ok: false, why }; `why` never holds the URL. */
function validate(req) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) return { ok: false, why: 'request must be an object' };
  const method = typeof req.method === 'string' ? req.method.toUpperCase() : '';
  if (!METHODS.includes(method)) return { ok: false, why: `method must be ${METHODS.join(' or ')}` };
  if (typeof req.url !== 'string' || req.url === '') return { ok: false, why: 'url is missing' };
  let target;
  try {
    target = new URL(req.url);
  } catch {
    return { ok: false, why: 'url is not a URL' };
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return { ok: false, why: 'url is not http or https' };
  if (target.username || target.password) return { ok: false, why: 'url carries credentials' };
  if (target.port === '8080') return { ok: false, why: 'port 8080 is never used for a model server' };
  return { ok: true, method, target };
}

/** The strings a result must not repeat: the URL, its origin and host, and any credential-looking header value. */
function scrubberFor(req, target) {
  const secrets = new Set();
  const add = (value) => {
    if (typeof value === 'string' && value.length >= 4) secrets.add(value);
  };
  add(req.url);
  add(target.href);
  add(target.origin);
  add(target.host);
  add(target.hostname);
  const headers = req.headers && typeof req.headers === 'object' ? req.headers : {};
  for (const [name, raw] of Object.entries(headers)) {
    if (!SECRET_HEADER.test(name) || raw === undefined || raw === null) continue;
    const value = String(raw).trim();
    add(value);
    const token = /^\S+\s+(\S.*)$/.exec(value); // `Bearer <token>`: the token alone as well
    if (token) add(token[1]);
  }
  const ordered = [...secrets].sort((a, b) => b.length - a.length);
  return (text) => ordered.reduce((acc, secret) => acc.split(secret).join('[redacted]'), String(text));
}

function firstLine(text, max) {
  return String(text).split(/\r?\n/)[0].trim().slice(0, max);
}

function errorCode(err) {
  const cause = err && err.cause;
  const code = (cause && (cause.code || (Array.isArray(cause.errors) && cause.errors[0] && cause.errors[0].code))) || (err && err.code);
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : null;
}

function requestHeaders(req, hasBody) {
  const headers = {};
  const given = req.headers && typeof req.headers === 'object' ? req.headers : {};
  for (const [name, value] of Object.entries(given)) {
    if (value !== undefined && value !== null) headers[name] = String(value);
  }
  if (hasBody && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['content-type'] = 'application/json';
  }
  return headers;
}

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

/**
 * request(req, { env, fetchImpl, now }) -> Promise<result> (see the header). `env` is only read for NODE_TEST_CONTEXT and
 * defaults to the process environment; `fetchImpl` defaults to the global fetch; `now` defaults to Date.now.
 */
async function request(req, deps) {
  const { env = process.env, fetchImpl, now = Date.now } = deps || {};

  const checked = validate(req);
  if (!checked.ok) return refused(checked.why);
  const { method, target } = checked;

  // The guard runs before the global fetch is looked at, so a forgotten injection in a test cannot connect.
  if (!fetchImpl && env && env.NODE_TEST_CONTEXT) return failure({ error: NETWORK_DISABLED });
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') return failure({ error: 'fetch is not available (Node 18 or newer is needed)' });

  // setTimeout fires at once for a delay past 2^31 - 1, so a longer wait is capped there
  const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? Math.min(req.timeoutMs, MAX_TIMER_MS) : DEFAULT_TIMEOUT_MS;
  const scrub = scrubberFor(req, target);
  const started = now();
  const finish = (fields) => ({ ...failure({}), ...fields, ms: now() - started });

  const controller = new AbortController();
  let timer = null;
  let timedOut = false;
  try {
    const hasBody = req.body !== undefined && req.body !== null;
    const init = { method, headers: requestHeaders(req, hasBody), signal: controller.signal, redirect: 'error' };
    if (hasBody) init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);

    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const res = await doFetch(req.url, init);

    const declared = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : NaN);
    if (declared > MAX_BODY_BYTES) return finish({ status: res.status, error: 'response larger than 8 MiB' });
    const body = await res.text();
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return finish({ status: res.status, error: 'response larger than 8 MiB' });

    const text = scrub(body.slice(0, MAX_TEXT_CHARS));
    const parsed = parseJson(body);

    if (!res.ok) {
      const detail = parsed.ok && parsed.value && parsed.value.error ? parsed.value.error : null;
      const raw = detail && typeof detail === 'object' ? detail.message : detail;
      const message = typeof raw === 'string' ? firstLine(scrub(raw), MAX_DETAIL_CHARS) : '';
      const clean = parsed.ok && scrub(body) === body;
      return finish({
        status: res.status,
        json: clean ? parsed.value : null,
        text,
        error: message ? `HTTP ${res.status}: ${message}` : `HTTP ${res.status}`,
      });
    }
    if (!parsed.ok) return finish({ status: res.status, text, error: 'response is not JSON' });
    return finish({ ok: true, status: res.status, json: parsed.value, text });
  } catch (err) {
    if (timedOut || (err && err.name === 'AbortError')) return finish({ error: `timeout after ${timeoutMs} ms`, timedOut: true });
    const message = err && typeof err.message === 'string' ? firstLine(scrub(err.message), MAX_DETAIL_CHARS) : '';
    return finish({ error: errorCode(err) || message || 'request failed' });
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

module.exports = { request, NETWORK_DISABLED };
