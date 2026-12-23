'use strict';

/**
 * gateway-fixtures.cjs — objective 85, TRD 85-01 (GW-01): hand-built builders for every model-gateway test
 * (85-01 roles and transport, then 85-06 to 85-09). Dependency-free (Node built-ins only) and not a test file. Every
 * value is written by hand: no model writes or paraphrases a fixture. Hosts are TEST-NET-1 (192.0.2.x) and ports are
 * 9301 (review), 9302 (ui) and 9303 (escalation); the planted key is not a real key.
 *
 *   PLANTED_KEY / FIXTURE_URLS                          the one fake key and the fixture endpoint of each host
 *   gatewayEnv(spec)                                    an AOFORGE_LLM_<HOST>_URL / _API_KEY environment object
 *   reviewConfig(over)                                  a readReviewConfig-shaped object, written out by hand
 *   usage(prompt, completion)                           an OpenAI-style usage block
 *   modelsList(ids)                                     a GET /v1/models body
 *   chatText(text, opts) / chatJson(value, opts)        a chat completion whose message is text / JSON text
 *   chatToolCall(name, args, opts)                      a chat completion whose message calls one tool
 *   ok(json, opts) / httpError(status, json)            gateway-transport results (success / HTTP failure)
 *   unreachable(code) / timedOut(ms)                    gateway-transport results (no answer / timeout)
 *   fakeTransport(routes) -> { request, calls }         in-process stand-in for gateway-transport.request
 *   deferred() -> { promise, resolve, reject }          a promise settled from outside (concurrency tests)
 *   fakeFetch(script) -> fetch (with .calls)            a stand-in for globalThis.fetch (transport tests)
 */

const PLANTED_KEY = 'sk-test-not-a-real-key';

// TEST-NET-1 documentation addresses; never 8080, 8091 or 11434.
const FIXTURE_URLS = Object.freeze({
  review: 'http://192.0.2.10:9301',
  ui: 'http://192.0.2.20:9302',
  escalation: 'https://192.0.2.30:9303',
});

// ---------------------------------------------------------------------------------------------------------------
// Environment and configuration.

// The variable names are written literally for the three fixture hosts, so a drift in config.cjs endpointEnv shows.
const LITERAL_VARS = Object.freeze({
  review: { url: 'AOFORGE_LLM_REVIEW_URL', key: 'AOFORGE_LLM_REVIEW_API_KEY' },
  ui: { url: 'AOFORGE_LLM_UI_URL', key: 'AOFORGE_LLM_UI_API_KEY' },
  escalation: { url: 'AOFORGE_LLM_ESCALATION_URL', key: 'AOFORGE_LLM_ESCALATION_API_KEY' },
});

function varsFor(host) {
  if (LITERAL_VARS[host]) return LITERAL_VARS[host];
  const name = String(host).toUpperCase().replace(/-/g, '_');
  return { url: `AOFORGE_LLM_${name}_URL`, key: `AOFORGE_LLM_${name}_API_KEY` };
}

/**
 * gatewayEnv(spec) -> a plain environment object. Default spec `{ review: true, ui: true }`. Per host: `true` -> the
 * fixture URL plus the key `${PLANTED_KEY}-${host}`; a string -> that URL and no key; `{ url, key }` -> as given
 * (either may be omitted); `false` or absent -> no variables. A `true` for a host with no fixture URL throws.
 */
function gatewayEnv(spec = { review: true, ui: true }) {
  const env = {};
  for (const [host, value] of Object.entries(spec || {})) {
    const vars = varsFor(host);
    if (value === true) {
      if (!FIXTURE_URLS[host]) throw new TypeError(`gatewayEnv: no fixture URL for host "${host}"; pass a string or { url, key }`);
      env[vars.url] = FIXTURE_URLS[host];
      env[vars.key] = `${PLANTED_KEY}-${host}`;
    } else if (typeof value === 'string') {
      env[vars.url] = value;
    } else if (value && typeof value === 'object') {
      if (value.url !== undefined) env[vars.url] = value.url;
      if (value.key !== undefined) env[vars.key] = value.key;
    }
  }
  return env;
}

function baseReviewConfig() {
  return {
    enabled: true,
    required: false,
    ignore: [],
    max_findings: 10,
    models: {
      triage: { host: 'ui', model: 'ui-model' },
      reviewer: { host: 'review', model: 'reviewer-model' },
      refuter: { host: 'review', model: 'refuter-model' },
      // triage and ui-loop share one model on purpose (proposal section 9)
      'ui-loop': { host: 'ui', model: 'ui-model' },
      grounding: { host: 'ui', model: 'grounding-model' },
    },
    targets: { include: [], exclude: [] },
    escalation: {
      enabled: false,
      triggers: ['high-severity', 'disagreement', 'failed-postcondition', 'security-path'],
      max_hunks: 5,
    },
    errors: [],
  };
}

/**
 * reviewConfig(over) -> a readReviewConfig-shaped object. Written out here, not read from config.cjs DEFAULTS, so a
 * drift between the two shows. `over.models.<role>` merges per role; every other object key merges one level deep; a
 * scalar or an array replaces.
 */
function reviewConfig(over = {}) {
  const cfg = baseReviewConfig();
  for (const [key, value] of Object.entries(over || {})) {
    if (key === 'models' && value && typeof value === 'object') {
      for (const [role, entry] of Object.entries(value)) cfg.models[role] = { ...(cfg.models[role] || {}), ...entry };
    } else if (value && typeof value === 'object' && !Array.isArray(value) && cfg[key] && typeof cfg[key] === 'object' && !Array.isArray(cfg[key])) {
      cfg[key] = { ...cfg[key], ...value };
    } else {
      cfg[key] = value;
    }
  }
  return cfg;
}

// ---------------------------------------------------------------------------------------------------------------
// Response bodies (what a model server answers).

function usage(prompt, completion) {
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

function modelsList(ids = []) {
  return { object: 'list', data: ids.map((id) => ({ id, object: 'model' })) };
}

// opts.usage: undefined -> usage(10, 5); null -> no usage block at all.
function usageOf(opts) {
  if (opts && opts.usage === null) return undefined;
  return opts && opts.usage ? opts.usage : usage(10, 5);
}

function completion(message, finishReason, opts) {
  const body = {
    id: 'chatcmpl-fixture',
    object: 'chat.completion',
    choices: [{ index: 0, finish_reason: finishReason, message }],
  };
  const u = usageOf(opts);
  if (u) body.usage = u;
  return body;
}

function chatText(text, opts = {}) {
  const finishReason = opts.finishReason || 'stop';
  return completion({ role: 'assistant', content: text }, finishReason, opts);
}

function chatJson(value, opts = {}) {
  return chatText(JSON.stringify(value), opts);
}

/** chatToolCall(name, args, opts): `args` is a string (used verbatim, so a test can send broken JSON) or a value. */
function chatToolCall(name, args, opts = {}) {
  const finishReason = opts.finishReason || 'tool_calls';
  const message = {
    role: 'assistant',
    content: null,
    tool_calls: [
      { id: 'call_1', type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } },
    ],
  };
  return completion(message, finishReason, opts);
}

// ---------------------------------------------------------------------------------------------------------------
// Transport results: the shape gateway-transport.request resolves with.

function textOf(json) {
  return json === null || json === undefined ? '' : JSON.stringify(json);
}

function ok(json, { ms = 5 } = {}) {
  return { ok: true, status: 200, json, text: textOf(json), error: null, timedOut: false, ms };
}

function httpError(status, json = null) {
  let detail = '';
  if (json && json.error) {
    const raw = typeof json.error === 'string' ? json.error : json.error.message;
    if (typeof raw === 'string' && raw) detail = `: ${raw}`;
  }
  return { ok: false, status, json, text: textOf(json), error: `HTTP ${status}${detail}`, timedOut: false, ms: 5 };
}

function unreachable(code = 'ECONNREFUSED') {
  return { ok: false, status: 0, json: null, text: '', error: code, timedOut: false, ms: 0 };
}

function timedOut(ms = 20) {
  return { ok: false, status: 0, json: null, text: '', error: `timeout after ${ms} ms`, timedOut: true, ms };
}

// ---------------------------------------------------------------------------------------------------------------
// fakeTransport: the injectable stand-in for gateway-transport.request.

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * fakeTransport(routes) -> { request, calls }. `request(req)` is async. It records { method, url, headers, body, timeoutMs }
 * (body parsed when it is a JSON string) in `calls`, then looks up `${method} ${url}` and falls back to `${method} ${pathname}`.
 * A route is a result object, an array (a queue consumed in order; an exhausted queue answers
 * unreachable('FAKE_SCRIPT_EXHAUSTED')) or a function (req, callIndex) => result | Promise<result>, where callIndex counts
 * the calls made so far to that route. An unknown route answers unreachable('NO_FAKE_ROUTE').
 */
function fakeTransport(routes = {}) {
  const calls = [];
  const perRoute = new Map();
  async function request(req = {}) {
    const method = String(req.method || 'GET').toUpperCase();
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch { /* keep the raw string */ }
    }
    calls.push({ method, url: req.url, headers: req.headers, body, timeoutMs: req.timeoutMs });
    let pathname = String(req.url);
    try {
      pathname = new URL(req.url).pathname;
    } catch { /* keep the raw string */ }
    const exact = `${method} ${req.url}`;
    const key = Object.prototype.hasOwnProperty.call(routes, exact) ? exact : `${method} ${pathname}`;
    if (!Object.prototype.hasOwnProperty.call(routes, key)) return unreachable('NO_FAKE_ROUTE');
    const route = routes[key];
    const index = perRoute.get(key) || 0;
    perRoute.set(key, index + 1);
    if (Array.isArray(route)) return index < route.length ? route[index] : unreachable('FAKE_SCRIPT_EXHAUSTED');
    if (typeof route === 'function') return route({ ...req, method, body }, index);
    return route;
  }
  return { request, calls };
}

// ---------------------------------------------------------------------------------------------------------------
// fakeFetch: the injectable stand-in for globalThis.fetch (gateway-transport tests only).

/**
 * fakeFetch(script) -> an async fetch(url, init) with a `calls` array of { url, init }. `script` is an array of entries
 * consumed in order (one entry that is not an array answers every call):
 *   { status, body, headers }   body is a string (verbatim) or a value (JSON.stringify); status defaults to 200
 *   { reject: { code } }        throws TypeError('fetch failed') whose cause carries `code`
 *   { hang: true }              a promise that rejects with an AbortError when init.signal aborts
 * The reply is Response-like: { ok, status, headers: { get }, text }.
 */
function fakeFetch(script = []) {
  const queue = Array.isArray(script) ? script : null;
  const calls = [];
  async function fetch(url, init = {}) {
    calls.push({ url, init });
    const entry = queue ? queue[calls.length - 1] : script;
    if (entry === undefined) {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'FAKE_SCRIPT_EXHAUSTED' };
      throw err;
    }
    if (entry.reject) {
      const err = new TypeError('fetch failed');
      err.cause = { code: entry.reject.code };
      throw err;
    }
    if (entry.hang) {
      return new Promise((resolve, reject) => {
        const abort = () => {
          const err = new Error('This operation was aborted');
          err.name = 'AbortError';
          reject(err);
        };
        const signal = init.signal;
        if (!signal) return;
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    }
    const status = entry.status === undefined ? 200 : entry.status;
    const text = typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body === undefined ? null : entry.body);
    const headers = { 'content-type': 'application/json' };
    for (const [name, value] of Object.entries(entry.headers || {})) headers[name.toLowerCase()] = value;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => (headers[String(name).toLowerCase()] === undefined ? null : headers[String(name).toLowerCase()]) },
      text: async () => text,
    };
  }
  fetch.calls = calls;
  return fetch;
}

module.exports = {
  PLANTED_KEY,
  FIXTURE_URLS,
  gatewayEnv,
  reviewConfig,
  usage,
  modelsList,
  chatText,
  chatJson,
  chatToolCall,
  ok,
  httpError,
  unreachable,
  timedOut,
  fakeTransport,
  deferred,
  fakeFetch,
};
