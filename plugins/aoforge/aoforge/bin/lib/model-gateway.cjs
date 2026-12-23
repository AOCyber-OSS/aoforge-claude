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
const { resolveLockDir } = require('./review/gateway-lock.cjs');
const { createLedger, formatReport: renderReport } = require('./review/gateway-ledger.cjs');

const DEFAULT_HEALTH_MS = 5000;
const DEFAULT_CALL_MS = 300000;
/** Longest piece of transport text a reason repeats. */
const DETAIL_MAX = 160;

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
  const resolvedDir = resolveLockDir({ env, dir: lockDir });
  if (!resolvedDir.ok) throw new TypeError(`createGateway: ${resolvedDir.reason}`);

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
      res = await transport.request({
        method: 'GET',
        url: `${usable.baseUrl}/v1/models`,
        headers: headersFor(usable),
        timeoutMs: healthMs,
      });
    } catch {
      res = { ok: false, status: 0, json: null, error: 'transport error', timedOut: false };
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

  function lastModel(host) {
    return ledger.lastModel(host);
  }

  function report() {
    return ledger.report();
  }

  function formatReport() {
    return renderReport(ledger.report());
  }

  return {
    roles: GATEWAY_ROLES,
    resolve,
    health,
    prepare,
    preflight,
    lastModel,
    report,
    formatReport,
  };
}

module.exports = { createGateway };
