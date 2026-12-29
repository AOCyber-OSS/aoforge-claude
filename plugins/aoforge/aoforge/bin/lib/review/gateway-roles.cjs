'use strict';

/**
 * review/gateway-roles.cjs — objective 85, TRD 85-01 (GW-01)
 *
 * Names the endpoint of each model role. It reads only the environment object it is handed (the gateway passes the
 * runner environment at its own edge, 85-06) and it never opens a connection: gateway-transport.cjs does that.
 * Reasons name variables, never values: an endpoint may carry credentials and a reason reaches CI logs.
 *
 *   GATEWAY_ROLES                          the five config roles, then escalation
 *   ESCALATION_HOST                        the host escalation always uses ('escalation')
 *   checkEndpointUrl(value)                -> { ok: true, baseUrl } | { ok: false, why }; `why` never holds the value
 *   resolveRole(role, { config, env })     -> { ok: true, role, host, model, baseUrl, apiKey, env: { url, api_key } }
 *                                           | { ok: false, role, host, status: 'skipped', reason, env: { url, api_key } }
 *
 * A role is skipped (not failed) when its endpoint variable is unset or unusable, or, for escalation, while
 * review.escalation.enabled is false: nothing leaves the machine by default. An unknown role throws a TypeError, because
 * that is a programming error and not a runtime condition.
 */

const { ROLES, DEFAULTS, endpointEnv } = require('./config.cjs');

const ESCALATION_HOST = 'escalation';
const GATEWAY_ROLES = Object.freeze([...ROLES, 'escalation']);

/**
 * checkEndpointUrl(value) -> { ok: true, baseUrl } | { ok: false, why }.
 * baseUrl is the origin plus the path with trailing slashes and one final `/v1` removed, so a caller appends
 * `/v1/chat/completions` whether the variable said `http://host:port`, `.../` or `.../v1`. A path prefix is kept.
 */
function checkEndpointUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return { ok: false, why: 'not a URL' };
  const text = value.trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, why: 'not a URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, why: 'not http or https' };
  if (url.username || url.password) return { ok: false, why: 'carries credentials; put the key in the _API_KEY variable' };
  if (url.port === '8080') return { ok: false, why: 'port 8080 is never used for a model server' };
  if (url.search || url.hash || /[?#]/.test(text)) return { ok: false, why: 'has a query or fragment' };
  const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return { ok: true, baseUrl: `${url.origin}${path}` };
}

function skipped(role, host, reason, env) {
  return Object.freeze({ ok: false, role, host, status: 'skipped', reason, env: Object.freeze({ ...env }) });
}

function configuredEntry(config, role) {
  const fromConfig = config && config.models && config.models[role];
  const fallback = DEFAULTS.models[role];
  const host = fromConfig && typeof fromConfig.host === 'string' ? fromConfig.host : fallback.host;
  const model = fromConfig && typeof fromConfig.model === 'string' ? fromConfig.model : fallback.model;
  return { host, model };
}

/**
 * resolveRole(role, { config, env }) -> a frozen resolved or skipped result (see the header).
 * `config` is a readReviewConfig-shaped object (a missing section or entry falls back to DEFAULTS); `env` is the
 * environment object to read AOFORGE_LLM_<HOST>_URL and _API_KEY from. `model` is '' for escalation (its model
 * selection is objective 88) and '' when the config leaves it open, which the gateway settles at health time.
 */
function resolveRole(role, { config, env } = {}) {
  if (!GATEWAY_ROLES.includes(role)) {
    throw new TypeError(`unknown gateway role "${String(role)}"; roles: ${GATEWAY_ROLES.join(', ')}`);
  }

  let host;
  let model;
  if (role === 'escalation') {
    host = ESCALATION_HOST;
    model = '';
  } else {
    ({ host, model } = configuredEntry(config, role));
  }

  let names;
  try {
    names = endpointEnv(host);
  } catch {
    // the config was not validated: the host is not a name a variable can be built from
    return skipped(role, null, `review.models.${role}.host is not a host name`, { url: null, api_key: null });
  }

  if (role === 'escalation' && !(config && config.escalation && config.escalation.enabled)) {
    return skipped(role, host, 'escalation is off for this repo (review.escalation.enabled is false); nothing leaves the machine', names);
  }

  const source = env && typeof env === 'object' ? env : {};
  const rawUrl = source[names.url];
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return skipped(role, host, `${names.url} is not set`, names);
  }
  const checked = checkEndpointUrl(rawUrl);
  if (!checked.ok) {
    return skipped(role, host, `${names.url} is not a usable endpoint: ${checked.why}`, names);
  }

  const rawKey = source[names.api_key];
  const apiKey = typeof rawKey === 'string' && rawKey.trim() !== '' ? rawKey.trim() : null;
  return Object.freeze({
    ok: true,
    role,
    host,
    model,
    baseUrl: checked.baseUrl,
    apiKey,
    env: Object.freeze({ ...names }),
  });
}

module.exports = { GATEWAY_ROLES, ESCALATION_HOST, resolveRole, checkEndpointUrl };
