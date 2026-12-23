'use strict';

/**
 * lib/model-gateway.cjs — objective 85, TRD 85-06 (GW-01..GW-06)
 *
 * The only module that calls a model. Every outcome is `ok`, `skipped` or `error`, never `pass`: a model that was not
 * asked, or could not answer, never reads as a model that approved. It assembles the wave-1 pieces:
 *
 *   review/gateway-roles.cjs      which endpoint and model a role uses, from the environment it is handed
 *   review/gateway-transport.cjs  the one place a connection opens, injected here so a test never connects (GW-01)
 *   review/gateway-schema.cjs     flat response schemas, their lint and the json-schema-lite check (GW-02)
 *   review/gateway-repair.cjs     the shim that turns a local model's damaged JSON into an object (GW-03)
 *   review/gateway-lock.cjs       the per-host TTL lock that serialises calls to one GPU host (GW-05)
 *   review/gateway-ledger.cjs     every call, retry, repair, skip, lock wait and model swap (GW-06)
 *
 *   createGateway({ config, env, transport, now, sleep, lockDir, lock, timeouts, owner, temperature, seed, maxTokens })
 *     config      a readReviewConfig-shaped object (required); env  the AOFORGE_LLM_<HOST>_URL / _API_KEY variables
 *     transport   { request } (default: review/gateway-transport.cjs); now, sleep  the clock and the wait, injectable
 *     lockDir     where the host lock files live (default: AOFORGE_REVIEW_LOCK_DIR, then the OS temp directory); a
 *                 directory the lock module refuses is a TypeError here, early and loud, not a skipped role later
 *     lock        { ttlMs, pollMs, acquireTimeoutMs }; timeouts  { healthMs = 5000, callMs = 300000 }
 *
 *   gateway.roles                    the six role names
 *   gateway.resolve(role)            the role's endpoint (memoised); an unknown role is a TypeError
 *   gateway.health(host)             GET /v1/models once per host per gateway -> { host, status: 'up' | 'down', models, reason? }
 *   gateway.prepare(role)            -> { status: 'ready', role, host, model, baseUrl, headers } | { status: 'skipped', role, host, reason }
 *   gateway.preflight(roles)         checks every host once, then each role -> { [role]: ready | skipped }
 *   gateway.withHostLock(host, fn)   -> { ok: true, value } | { ok: false, reason }
 *   gateway.complete(request, hooks) one chat completion under the host lock
 *   gateway.ask(request)             complete() with a flat schema, repair, validation and one retry
 *   gateway.session(options)         a tool-loop session on a loop role: createSession(gateway, options) (review/gateway-session.cjs)
 *   gateway.batch(calls)             a phase of ask calls grouped by host and model, one hold of each host's lock, hosts side by
 *                                    side: runBatch(gateway, calls) (review/gateway-batch.cjs); every skip lands in the report
 *   gateway.lastModel(host)          the model the host served last (the ledger's answer)
 *   gateway.report() / formatReport()  per-role wall time and tokens; per-host health, swaps and lock wait
 *
 * A reason names the host and the variable that configures it, never the URL, the key or a reply body, because a reason
 * reaches CI logs: `host review (AOFORGE_LLM_REVIEW_URL): unreachable (ECONNREFUSED)`. Text taken from the transport is
 * scrubbed of the endpoint and the key before it is used, as a second line behind the transport's own scrub.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const { GATEWAY_ROLES, resolveRole } = require('./review/gateway-roles.cjs');
const defaultTransport = require('./review/gateway-transport.cjs');
const { lintFlatSchema, responseFormat, schemaPrompt, validateValue } = require('./review/gateway-schema.cjs');
const { repairJson } = require('./review/gateway-repair.cjs');
const { resolveLockDir, createHostLock, DEFAULT_ACQUIRE_TIMEOUT_MS } = require('./review/gateway-lock.cjs');
const { createLedger, formatReport: renderReport } = require('./review/gateway-ledger.cjs');
// Both take the gateway as a parameter and never require this file, so wiring them in below makes no cycle.
const { createSession } = require('./review/gateway-session.cjs');
const { runBatch } = require('./review/gateway-batch.cjs');

const DEFAULT_HEALTH_MS = 5000;
const DEFAULT_CALL_MS = 300000;
/** Longest piece of transport text a reason repeats. */
const DETAIL_MAX = 160;
/** How much of a malformed reply is quoted back to the model on the retry. */
const RAW_ECHO_MAX = 4000;
const NO_TEXT_REPLY = '(no text reply)';

function realSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function positive(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`createGateway: ${name} must be a positive number`);
  }
  return value;
}

/** One line, at most `max` characters. */
function oneLine(text, max = DETAIL_MAX) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

/** The strings a resolved role must never repeat: its key first, then its endpoint in every spelling, longest first. */
function secretsOf(resolved) {
  const keys = resolved.apiKey ? [resolved.apiKey] : [];
  const places = [resolved.baseUrl];
  try {
    const url = new URL(resolved.baseUrl);
    places.push(url.origin, url.host, url.hostname);
  } catch {
    // baseUrl came from checkEndpointUrl, so it parses; a value that does not is left as it is
  }
  const unique = (list) => [...new Set(list)].filter(Boolean).sort((a, b) => b.length - a.length);
  return { keys: unique(keys), places: unique(places) };
}

/** `text` as one short line with the role's key and endpoint removed. */
function scrub(text, resolved) {
  let out = String(text);
  const { keys, places } = secretsOf(resolved);
  for (const key of keys) out = out.split(key).join('[key]');
  for (const place of places) out = out.split(place).join('[host]');
  return oneLine(out);
}

/** The ids a GET /v1/models body lists, or null when it is not a model list. */
function modelIds(json) {
  if (!isPlainObject(json) || !Array.isArray(json.data)) return null;
  const ids = [];
  for (const entry of json.data) {
    if (entry && typeof entry.id === 'string' && entry.id !== '' && !ids.includes(entry.id)) ids.push(entry.id);
  }
  return ids;
}

/** The text of a reply's content: a string, or the text parts of a list of parts; null when there is none. */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts = content
    .map((part) => (typeof part === 'string' ? part : isPlainObject(part) && typeof part.text === 'string' ? part.text : null))
    .filter((text) => text !== null);
  return parts.length > 0 ? parts.join('') : null;
}

/** A non-negative safe integer: a token count a server really reported. */
function isCount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** What a transport that returned nothing usable (or threw) is taken to have answered. */
const TRANSPORT_FAULT = Object.freeze({ ok: false, status: 0, json: null, error: 'transport error', timedOut: false, thrown: true });

/** The transport's answer, or TRANSPORT_FAULT when it is not an object. */
function asResult(res) {
  return isPlainObject(res) ? res : TRANSPORT_FAULT;
}

/** The usage block of a reply when its counts are usable, else null (never a guess, never 0). */
function cleanUsage(usage) {
  if (!isPlainObject(usage)) return null;
  const prompt = usage.prompt_tokens;
  const completion = usage.completion_tokens;
  if (!isCount(prompt) || !isCount(completion)) return null;
  return Object.freeze({
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: isCount(usage.total_tokens) ? usage.total_tokens : prompt + completion,
  });
}

/** Adds two cleaned usage blocks; only the reported ones count, and null means no attempt reported any. */
function addUsage(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Object.freeze({
    prompt_tokens: a.prompt_tokens + b.prompt_tokens,
    completion_tokens: a.completion_tokens + b.completion_tokens,
    total_tokens: a.total_tokens + b.total_tokens,
  });
}

/** The first three lint or validation errors as one line, with the count of the rest. */
function describeIssues(errors) {
  const shown = errors.slice(0, 3).map((e) => `${e.path === '' ? '(root)' : e.path}: ${e.msg}`);
  const more = errors.length > 3 ? ` and ${errors.length - 3} more` : '';
  return `${shown.join('; ')}${more}`;
}

/** A usable token cap: a positive safe integer. */
function isTokenCap(n) {
  return Number.isSafeInteger(n) && n > 0;
}

/** Why a complete() request must not be sent at all, or null. Runs before any request, the health check included. */
function refusalOf({ messages, responseFormat: format, tools, maxTokens: cap }) {
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty array';
  if (cap !== undefined && !isTokenCap(cap)) return 'maxTokens must be a positive integer';
  if (format !== undefined) {
    const schema = isPlainObject(format) && isPlainObject(format.json_schema) ? format.json_schema.schema : undefined;
    const errors = lintFlatSchema(schema);
    if (errors.length > 0) return `the response format schema is not flat: ${describeIssues(errors)}`;
  }
  if (tools !== undefined) {
    if (!Array.isArray(tools)) return 'tools must be an array';
    for (const [index, tool] of tools.entries()) {
      const fn = isPlainObject(tool) && isPlainObject(tool.function) ? tool.function : {};
      const errors = lintFlatSchema(fn.parameters);
      if (errors.length > 0) {
        const name = typeof fn.name === 'string' && fn.name !== '' ? oneLine(fn.name, 64) : `#${index}`;
        return `the parameters of tool ${name} are not flat: ${describeIssues(errors)}`;
      }
    }
  }
  return null;
}

function createGateway(options = {}) {
  const {
    config,
    env = process.env,
    transport = defaultTransport,
    now = Date.now,
    sleep = realSleep,
    lockDir,
    lock: lockOptions = {},
    timeouts = {},
    owner = `gateway-${process.pid}`,
    temperature = 0,
    seed = 0,
    maxTokens = 2048,
  } = options || {};

  if (!isPlainObject(config)) throw new TypeError('createGateway: config is required (a readReviewConfig-shaped object)');
  if (!transport || typeof transport.request !== 'function') throw new TypeError('createGateway: transport must have a request function');
  if (typeof now !== 'function') throw new TypeError('createGateway: now must be a function');
  if (typeof sleep !== 'function') throw new TypeError('createGateway: sleep must be a function');
  const healthMs = positive('timeouts.healthMs', timeouts.healthMs === undefined ? DEFAULT_HEALTH_MS : timeouts.healthMs);
  const callMs = positive('timeouts.callMs', timeouts.callMs === undefined ? DEFAULT_CALL_MS : timeouts.callMs);
  if (!isTokenCap(maxTokens)) throw new TypeError('createGateway: maxTokens must be a positive integer');
  const resolvedDir = resolveLockDir({ env, dir: lockDir });
  if (!resolvedDir.ok) throw new TypeError(`createGateway: ${resolvedDir.reason}`);
  if (!isPlainObject(lockOptions)) throw new TypeError('createGateway: lock must be an object of { ttlMs, pollMs, acquireTimeoutMs }');
  const lockSettings = { ttlMs: lockOptions.ttlMs, pollMs: lockOptions.pollMs, acquireTimeoutMs: lockOptions.acquireTimeoutMs };
  // Built once and dropped: it makes a bad number or option a TypeError now, not a failed call later. It touches no file.
  createHostLock({ dir: resolvedDir.dir, host: 'probe', ...lockSettings, now, sleep, owner });

  const resolved = new Map(); // role -> resolveRole result
  const healthCache = new Map(); // host -> Promise<health>
  const preflightSkips = new Set(); // roles whose preflight skip is already in the ledger
  const ledger = createLedger({ now });
  const als = new AsyncLocalStorage(); // the hosts whose lock the current async chain holds

  /** resolve(role) -> the memoised resolveRole result. An unknown role is a TypeError. */
  function resolve(role) {
    let entry = resolved.get(role);
    if (!entry) {
      entry = resolveRole(role, { config, env });
      resolved.set(role, entry);
    }
    return entry;
  }

  function headersFor(role) {
    const headers = { accept: 'application/json' };
    if (role.apiKey) headers.authorization = `Bearer ${role.apiKey}`;
    return headers;
  }

  /** The roles that resolve to `host`, first usable one first. */
  function rolesOnHost(host) {
    return GATEWAY_ROLES.map((name) => resolve(name)).filter((entry) => entry.host === host);
  }

  function recordHealth(host, outcome) {
    const result = Object.freeze({
      host,
      status: outcome.status,
      models: Object.freeze(outcome.models || []),
      ...(outcome.reason ? { reason: outcome.reason } : {}),
    });
    ledger.hostStatus(host, outcome.reason ? { status: outcome.status, reason: outcome.reason } : { status: outcome.status });
    return result;
  }

  async function checkHealth(host) {
    const onHost = rolesOnHost(host);
    const usable = onHost.find((entry) => entry.ok);
    if (!usable) {
      const reason = onHost.length > 0 ? onHost[0].reason : `no role is routed to host ${host}`;
      return recordHealth(host, { status: 'down', reason: oneLine(reason, 300) });
    }
    const down = (detail) => recordHealth(host, { status: 'down', reason: `host ${host} (${usable.env.url}): ${detail}` });

    let res;
    try {
      res = asResult(
        await transport.request({
          method: 'GET',
          url: `${usable.baseUrl}/v1/models`,
          headers: headersFor(usable),
          timeoutMs: healthMs,
        }),
      );
    } catch {
      res = TRANSPORT_FAULT;
    }

    if (res.timedOut) return down(`health check timed out after ${healthMs} ms`);
    if (res.status === 0) return down(`unreachable (${scrub(res.error || 'no answer', usable)})`);
    if (res.ok || (res.status >= 200 && res.status < 300)) {
      const ids = res.ok ? modelIds(res.json) : null;
      if (ids === null) return down('GET /v1/models did not return a model list');
      return recordHealth(host, { status: 'up', models: ids });
    }
    if (res.status === 401 || res.status === 403) {
      return down(`HTTP ${res.status}: the host refused the key in ${usable.env.api_key}`);
    }
    return down(`HTTP ${res.status}`);
  }

  /** health(host): one request per host per gateway; the promise is cached before it is awaited. */
  function health(host) {
    if (typeof host !== 'string' || host === '') throw new TypeError('health: host must be a non-empty string');
    let pending = healthCache.get(host);
    if (!pending) {
      pending = checkHealth(host);
      healthCache.set(host, pending);
    }
    return pending;
  }

  function selectModel(entry, models) {
    if (entry.model !== '') {
      if (models.includes(entry.model)) return { ok: true, model: entry.model };
      return { ok: false, reason: `model ${oneLine(entry.model, 80)} is not served by host ${entry.host}` };
    }
    if (models.length === 1) return { ok: true, model: models[0] };
    const setting = entry.role === 'escalation' ? '' : ` (review.models.${entry.role}.model)`;
    return { ok: false, reason: `no model set for role ${entry.role}${setting} and host ${entry.host} serves ${models.length} models` };
  }

  /** prepare(role) -> ready (with the endpoint, model and headers a call needs) or skipped (with the reason). */
  async function prepare(role) {
    const entry = resolve(role);
    const skipped = (host, reason) => Object.freeze({ status: 'skipped', role, host, reason });
    if (!entry.ok) return skipped(entry.host, entry.reason);
    const state = await health(entry.host);
    if (state.status !== 'up') return skipped(entry.host, state.reason);
    const picked = selectModel(entry, state.models);
    if (!picked.ok) return skipped(entry.host, picked.reason);
    return Object.freeze({
      status: 'ready',
      role,
      host: entry.host,
      model: picked.model,
      baseUrl: entry.baseUrl,
      headers: Object.freeze(headersFor(entry)),
    });
  }

  /** preflight(roles) -> { [role]: { status: 'ready', host, model } | { status: 'skipped', host, reason } }. */
  async function preflight(roles = GATEWAY_ROLES) {
    if (!Array.isArray(roles)) throw new TypeError('preflight: roles must be an array of role names');
    const entries = roles.map((role) => resolve(role)); // an unknown role throws before any request
    const hosts = [...new Set(entries.filter((entry) => entry.ok).map((entry) => entry.host))];
    await Promise.all(hosts.map((host) => health(host)));
    const out = {};
    for (const role of roles) {
      const prepared = await prepare(role);
      if (prepared.status === 'ready') {
        out[role] = Object.freeze({ status: 'ready', host: prepared.host, model: prepared.model });
      } else {
        out[role] = Object.freeze({ status: 'skipped', host: prepared.host, reason: prepared.reason });
        if (!preflightSkips.has(role)) {
          preflightSkips.add(role);
          ledger.skip(role, prepared.host, prepared.reason);
        }
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------------------------
  // The per-host lock.

  function lockSeconds(ms) {
    return Number((ms / 1000).toFixed(1));
  }

  /**
   * withHostLock(host, fn) -> { ok: true, value } | { ok: false, reason }.
   * The lock is re-entrant per async chain: the hosts the current chain holds ride in an AsyncLocalStorage store, so a
   * nested call (85-08 holds a host across a model group and calls ask inside it) reuses the lock, while a concurrent
   * call from another chain waits. `fn` runs once; a throw releases the lock and propagates. The result of `fn` is
   * wrapped in `value`, so it can never be mistaken for the acquire failure.
   */
  async function withHostLock(host, fn) {
    if (typeof fn !== 'function') throw new TypeError('withHostLock: fn must be a function');
    const held = als.getStore();
    if (held && held.has(host)) return { ok: true, value: await fn() };
    const lk = createHostLock({ dir: resolvedDir.dir, host, ...lockSettings, now, sleep, owner });
    const acquired = await lk.acquire();
    if (typeof acquired.waitedMs === 'number') ledger.lockWait(host, acquired.waitedMs);
    if (!acquired.ok) {
      const reason =
        acquired.reason === 'timeout'
          ? `host ${host} busy: lock not acquired within ${lockSeconds(lockSettings.acquireTimeoutMs === undefined ? DEFAULT_ACQUIRE_TIMEOUT_MS : lockSettings.acquireTimeoutMs)} s`
          : `host ${host} lock failed: ${oneLine(acquired.detail || acquired.reason, 80)}`;
      return { ok: false, reason };
    }
    const next = new Map(held || []);
    next.set(host, lk);
    try {
      return { ok: true, value: await als.run(next, fn) };
    } finally {
      lk.release();
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // complete(): one chat completion.

  /** The host answered nothing in the middle of the run: later calls on it are skipped, not sent. */
  function markDown(host, entry, code) {
    const reason = `host ${host} (${entry.env.url}): became unreachable during the run (${code})`;
    healthCache.set(host, Promise.resolve(recordHealth(host, { status: 'down', reason })));
  }

  /** The transport's answer as { ok: true, message, finishReason, usage } or { ok: false, kind, reason, dropped? }. */
  function classify(res, entry) {
    const fail = (kind, reason, extra) => ({ ok: false, kind, reason, ...extra });
    if (res.thrown) return fail('http', 'transport error');
    if (res.timedOut) return fail('timeout', `call timed out after ${callMs} ms`);
    if (res.status === 0) {
      const code = scrub(res.error || 'no answer', entry);
      return fail('http', `unreachable (${code})`, { dropped: code });
    }
    if (!res.ok) {
      if (res.status >= 200 && res.status < 300) return fail('malformed', scrub(res.error || 'the reply was not JSON', entry));
      return fail('http', res.error ? scrub(res.error, entry) : `HTTP ${res.status}`);
    }
    const choice = isPlainObject(res.json) && Array.isArray(res.json.choices) ? res.json.choices[0] : undefined;
    if (!isPlainObject(choice)) return fail('malformed', 'the reply has no choices');
    if (!isPlainObject(choice.message)) return fail('malformed', 'the reply has no message');
    return {
      ok: true,
      message: choice.message,
      finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
      usage: cleanUsage(res.json.usage),
    };
  }

  /** The inspect hook's verdict, with a hook that throws or answers in the wrong shape turned into kind 'internal'. */
  function inspectReply(inspect, message, finishReason) {
    let verdict;
    try {
      verdict = inspect(message, finishReason);
    } catch {
      return { ok: false, kind: 'internal', reason: 'the reply could not be inspected' };
    }
    if (!isPlainObject(verdict) || typeof verdict.ok !== 'boolean') {
      return { ok: false, kind: 'internal', reason: 'the reply inspector answered in an unexpected shape' };
    }
    if (verdict.ok) return verdict;
    return {
      ok: false,
      kind: typeof verdict.kind === 'string' && verdict.kind !== '' ? verdict.kind : 'malformed',
      reason: oneLine(typeof verdict.reason === 'string' && verdict.reason !== '' ? verdict.reason : 'the reply was not usable', 300),
    };
  }

  /** Runs inside the host lock: re-check the host, renew the lock, send, classify, inspect, record. */
  async function runCall(prepared, request, hooks) {
    const { role, host, model } = prepared;
    const skipped = (reason) => {
      ledger.skip(role, host, reason);
      return { status: 'skipped', role, host, reason };
    };
    const state = await health(host);
    if (state.status !== 'up') return skipped(state.reason);

    const renewed = als.getStore().get(host).renew();
    if (!renewed.ok) {
      const reason =
        renewed.reason === 'lost'
          ? `host ${host} lock was lost before the call`
          : `host ${host} lock could not be renewed (${oneLine(renewed.detail || renewed.reason, 80)})`;
      ledger.skip(role, host, reason);
      return { status: 'error', kind: 'lock', role, host, model, reason };
    }

    const body = {
      model,
      messages: request.messages,
      temperature,
      seed,
      max_tokens: request.maxTokens === undefined ? maxTokens : request.maxTokens,
      stream: false,
    };
    if (request.responseFormat !== undefined) body.response_format = request.responseFormat;
    if (request.tools !== undefined) body.tools = request.tools;
    if (request.toolChoice !== undefined) body.tool_choice = request.toolChoice;

    const token = ledger.start(role, host, model);
    let res;
    try {
      res = asResult(
        await transport.request({
          method: 'POST',
          url: `${prepared.baseUrl}/v1/chat/completions`,
          headers: { ...prepared.headers },
          body,
          timeoutMs: callMs,
        }),
      );
    } catch {
      res = TRANSPORT_FAULT;
    }
    const entry = resolve(role);
    const verdict = classify(res, entry);
    const inspected = verdict.ok && typeof hooks.inspect === 'function' ? inspectReply(hooks.inspect, verdict.message, verdict.finishReason) : undefined;
    const failure = !verdict.ok ? verdict : inspected && !inspected.ok ? inspected : null;
    const { wall_ms: ms } = ledger.finish(token, {
      status: failure ? 'error' : 'ok',
      kind: failure ? failure.kind : undefined,
      usage: verdict.ok ? verdict.usage : undefined,
      retry: hooks.retry === true,
      repaired: Boolean(inspected && inspected.ok && inspected.repaired),
    });
    if (verdict.dropped) markDown(host, entry, verdict.dropped);

    const reply = verdict.ok ? { message: verdict.message, finishReason: verdict.finishReason, usage: verdict.usage } : {};
    if (failure) return { status: 'error', kind: failure.kind, reason: failure.reason, role, host, model, ...reply, ms };
    return { status: 'ok', role, host, model, ...reply, ms, ...(inspected ? { inspected } : {}) };
  }

  /**
   * complete({ role, messages, responseFormat, tools, toolChoice, maxTokens }, { inspect, retry }) -> an outcome:
   *   { status: 'ok', role, host, model, message, finishReason, usage, ms, inspected? }
   *   { status: 'skipped', role, host, reason }
   *   { status: 'error', kind: 'refused' | 'http' | 'timeout' | 'malformed' | 'lock' | 'internal' | <inspect kind>, reason, ... }
   * `inspect(message, finishReason) -> { ok: true, value, repaired } | { ok: false, kind, reason }` runs before the call
   * is written to the ledger, so a reply the caller cannot use is recorded as an error of that kind, and one repaired on
   * the way as repaired; `retry` marks the call as a retry. A request that fails the flat-schema lint or has no messages
   * is `error`/`refused` and sends nothing, not even the health check. An unknown role is a TypeError.
   */
  async function complete(request = {}, hooks = {}) {
    const asked = isPlainObject(request) ? request : {};
    const extra = isPlainObject(hooks) ? hooks : {};
    const refused = refusalOf(asked);
    if (refused) return { status: 'error', kind: 'refused', reason: refused, role: asked.role };
    const prepared = await prepare(asked.role);
    if (prepared.status !== 'ready') {
      ledger.skip(asked.role, prepared.host, prepared.reason);
      return { status: 'skipped', role: asked.role, host: prepared.host, reason: prepared.reason };
    }
    const locked = await withHostLock(prepared.host, () => runCall(prepared, asked, extra));
    if (!locked.ok) {
      ledger.skip(asked.role, prepared.host, locked.reason);
      return { status: 'skipped', role: asked.role, host: prepared.host, reason: locked.reason };
    }
    return locked.value;
  }

  // -------------------------------------------------------------------------------------------------------------
  // ask(): complete() with a flat schema, the repair shim, validation and one retry.

  /**
   * ask({ role, messages, schema, schemaName = 'response', system = '', maxTokens }) -> an outcome:
   *   { status: 'ok', role, host, model, value, repaired, attempts, usage, ms }
   *   { status: 'skipped', role, host, reason }
   *   { status: 'error', kind: 'refused' | 'malformed' | 'schema' | 'http' | 'timeout' | 'lock', reason, attempts, ... }
   * The schema goes out twice, as the request's json_schema response format and in the system prompt, because a local
   * server does not always enforce the first. The reply is repaired (think blocks, fences, trailing commas) and checked
   * against the schema. A reply the model wrote but that is malformed or schema-invalid gets one retry, with the reason
   * and the reply fed back; anything else (a down host, a timeout, an HTTP error, a server that sent no reply) does
   * not, because retrying a 27B model that already took minutes does not help. Both attempts run under one hold of the
   * host lock, so no other caller can swap the model between them. `usage` and `ms` are summed over the attempts.
   */
  async function ask(request = {}) {
    const asked = isPlainObject(request) ? request : {};
    const { role, messages, schema, schemaName = 'response', system = '', maxTokens: cap } = asked;
    const refuse = (reason) => ({ status: 'error', kind: 'refused', reason, role, attempts: 0 });
    if (!Array.isArray(messages) || messages.length === 0) return refuse('messages must be a non-empty array');
    if (typeof system !== 'string') return refuse('system must be a string');
    const lint = lintFlatSchema(schema);
    if (lint.length > 0) return refuse(`the schema is not flat: ${describeIssues(lint)}`);
    let format;
    try {
      format = responseFormat(schemaName, schema);
    } catch (err) {
      return refuse(oneLine(err.message, 300));
    }

    const prepared = await prepare(role);
    if (prepared.status !== 'ready') {
      ledger.skip(role, prepared.host, prepared.reason);
      return { status: 'skipped', role, host: prepared.host, reason: prepared.reason };
    }

    let raw = '';
    const inspect = (message, finishReason) => {
      const text = contentText(message.content);
      raw = text === null ? '' : text;
      if (text === null && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        return { ok: false, kind: 'malformed', reason: 'expected a JSON reply, got a tool call' };
      }
      const parsed = repairJson(raw);
      if (!parsed.ok) {
        let reason = parsed.reason;
        if (finishReason === 'length') reason += parsed.truncated ? ' (finish_reason length)' : ' (finish_reason length: the reply was cut off)';
        return { ok: false, kind: 'malformed', reason };
      }
      const issues = validateValue(parsed.value, schema);
      if (issues.length > 0) return { ok: false, kind: 'schema', reason: describeIssues(issues) };
      return { ok: true, value: parsed.value, repaired: parsed.repaired === true };
    };

    const attempts = async () => {
      let convo = [{ role: 'system', content: `${system ? `${system}\n\n` : ''}${schemaPrompt(schema)}` }, ...messages];
      let usage = null;
      let ms = 0;
      let first = null;
      for (let attempt = 1; ; attempt += 1) {
        const out = await complete(
          { role, messages: convo, responseFormat: format, ...(cap === undefined ? {} : { maxTokens: cap }) },
          { inspect, retry: attempt === 2 },
        );
        // The host went away between the attempts: report the first failure, which is what the model actually did.
        if (out.status === 'skipped') return attempt === 1 || first === null ? out : first;
        usage = addUsage(usage, out.usage);
        ms += typeof out.ms === 'number' ? out.ms : 0;
        const head = { role, host: out.host, model: out.model };
        if (out.status === 'ok') {
          return { status: 'ok', ...head, value: out.inspected.value, repaired: out.inspected.repaired === true, attempts: attempt, usage, ms };
        }
        const failure = { status: 'error', kind: out.kind, reason: out.reason, ...head, attempts: attempt, usage, ms };
        const modelReply = (out.kind === 'malformed' || out.kind === 'schema') && out.message !== undefined;
        if (attempt === 1 && modelReply) {
          first = failure;
          convo = [
            ...convo,
            { role: 'assistant', content: raw.slice(0, RAW_ECHO_MAX) || NO_TEXT_REPLY },
            { role: 'user', content: `Your reply was not usable: ${out.reason}. Reply again with only one JSON object that matches the schema.` },
          ];
          continue;
        }
        return failure;
      }
    };

    const locked = await withHostLock(prepared.host, attempts);
    if (!locked.ok) {
      ledger.skip(role, prepared.host, locked.reason);
      return { status: 'skipped', role, host: prepared.host, reason: locked.reason };
    }
    return locked.value;
  }

  function lastModel(host) {
    return ledger.lastModel(host);
  }

  function report() {
    return ledger.report();
  }

  function formatReport() {
    return renderReport(ledger.report());
  }

  /**
   * recordSkip(role, host, reason): a call that did not run because its host's lock was busy. runBatch skips such a call
   * without asking, so nothing else would write it into the ledger. It is handed to runBatch below and is not a member of
   * the gateway: a caller cannot write a skip the gateway did not see.
   */
  function recordSkip(role, host, reason) {
    ledger.skip(role, host, reason);
  }

  const gateway = {
    roles: GATEWAY_ROLES,
    resolve,
    health,
    prepare,
    preflight,
    withHostLock,
    complete,
    ask,
    lastModel,
    report,
    formatReport,
  };
  gateway.session = (sessionOptions) => createSession(gateway, sessionOptions);
  gateway.batch = (calls) => runBatch({ ...gateway, recordSkip }, calls);
  return gateway;
}

module.exports = { createGateway };
