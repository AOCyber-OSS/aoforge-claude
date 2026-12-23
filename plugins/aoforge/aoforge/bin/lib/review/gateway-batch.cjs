'use strict';

/**
 * review/gateway-batch.cjs — order a PR's model calls so each GPU host swaps models as rarely as it can, and run them in
 * that order (objective 85, TRD 85-04 and TRD 85-08, GW-05).
 *
 * llama-swap reloads a model whenever the requested model changes, and a 27B reload takes tens of seconds. A PR's calls
 * arrive interleaved (reviewer, refuter, reviewer, refuter, ...), so running them in arrival order swaps on every
 * alternation. Grouping the calls of one host by model bounds the swaps per host by its number of distinct models, minus
 * one when the model already loaded on the host leads. The configured layout has at most two models per host, so a PR
 * costs at most two swaps per host.
 *
 * planBatches, flattenBatches and countSwaps are pure: no clock, no fs, no network. A call is `{ id, host, model, ... }`:
 * `host` a config host name (the rule of review/config.cjs) and `model` a string, where '' is a model of its own.
 * Anything else is a TypeError that names the call. runBatch (85-08) takes the gateway as a parameter and requires
 * nothing, so this file still depends on nothing at all.
 *
 *   planBatches(calls, { loaded })  [{ host, model, calls }]: hosts in first-appearance order; inside a host the models
 *                                   in first-appearance order, except that `loaded[host]` (when a call uses it) leads;
 *                                   input order inside a group. Frozen groups; the calls themselves are untouched.
 *   flattenBatches(batches)         the calls in execution order
 *   countSwaps(sequence, { loaded }) { [host]: n }: a swap is a call whose model differs from the previous call's on the
 *                                   same host; the first call on a host swaps unless `loaded[host]` is its model
 *   runBatch(gateway, calls)        Promise<[{ id, status, ... }]>: asks every call through the gateway, grouped by host
 *                                   and model under one hold of each host's lock, hosts side by side; one result per
 *                                   input id, in input order (see its comment)
 *
 * Node built-ins only (it uses none); the review boundary guard scans this file.
 */

/** The same rule review/config.cjs applies to host names (and it keeps names like `__proto__` out of the maps). */
const HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/** The model `loaded` says is on `host`, or undefined when it says none. */
function loadedModel(loaded, host) {
  if (loaded === null || typeof loaded !== 'object' || !hasOwn(loaded, host)) return undefined;
  return typeof loaded[host] === 'string' ? loaded[host] : undefined;
}

function checkCall(call, index, who) {
  if (call === null || typeof call !== 'object') {
    throw new TypeError(`${who}: call #${index} is not an object`);
  }
  const label = call.id === undefined ? `call #${index}` : `call "${String(call.id)}"`;
  if (typeof call.host !== 'string' || !HOST_RE.test(call.host)) {
    throw new TypeError(`${who}: ${label} needs a host name matching ${HOST_RE}`);
  }
  if (typeof call.model !== 'string') {
    throw new TypeError(`${who}: ${label} needs a string model ('' is allowed)`);
  }
}

function checkList(value, who, what) {
  if (!Array.isArray(value)) throw new TypeError(`${who}: ${what} must be an array`);
}

/** planBatches(calls, { loaded = {} } = {}) -> frozen [{ host, model, calls }] */
function planBatches(calls, { loaded = {} } = {}) {
  checkList(calls, 'planBatches', 'calls');
  const byHost = new Map();
  calls.forEach((call, index) => {
    checkCall(call, index, 'planBatches');
    if (!byHost.has(call.host)) byHost.set(call.host, new Map());
    const models = byHost.get(call.host);
    if (!models.has(call.model)) models.set(call.model, []);
    models.get(call.model).push(call);
  });

  const batches = [];
  for (const [host, models] of byHost) {
    const order = [...models.keys()];
    const resident = loadedModel(loaded, host);
    if (resident !== undefined && models.has(resident)) {
      order.splice(order.indexOf(resident), 1);
      order.unshift(resident);
    }
    for (const model of order) {
      batches.push(Object.freeze({ host, model, calls: Object.freeze(models.get(model)) }));
    }
  }
  return Object.freeze(batches);
}

/** flattenBatches(batches) -> the calls of every group, in execution order (a new, unfrozen array) */
function flattenBatches(batches) {
  checkList(batches, 'flattenBatches', 'batches');
  const flat = [];
  batches.forEach((group, index) => {
    if (group === null || typeof group !== 'object' || !Array.isArray(group.calls)) {
      throw new TypeError(`flattenBatches: batch #${index} has no calls array`);
    }
    flat.push(...group.calls);
  });
  return flat;
}

/** countSwaps(sequence, { loaded = {} } = {}) -> { [host]: swaps }, one key per host that appears in `sequence` */
function countSwaps(sequence, { loaded = {} } = {}) {
  checkList(sequence, 'countSwaps', 'sequence');
  const previous = new Map();
  const swaps = new Map();
  sequence.forEach((call, index) => {
    checkCall(call, index, 'countSwaps');
    const before = previous.has(call.host) ? previous.get(call.host) : loadedModel(loaded, call.host);
    const count = swaps.has(call.host) ? swaps.get(call.host) : 0;
    swaps.set(call.host, before === call.model ? count : count + 1);
    previous.set(call.host, call.model);
  });
  return Object.fromEntries(swaps);
}

// ---------------------------------------------------------------------------------------------------------------
// runBatch (objective 85, TRD 85-08, GW-05 and GW-06).

/** The fields of a call that `gateway.ask` reads. The host and the model are the gateway's to choose, never the call's. */
const ASK_FIELDS = ['role', 'messages', 'schema', 'schemaName', 'system', 'maxTokens'];

function askRequest(call) {
  const request = {};
  for (const field of ASK_FIELDS) {
    if (call[field] !== undefined) request[field] = call[field];
  }
  return request;
}

function checkRun(gateway, calls) {
  if (gateway === null || typeof gateway !== 'object') throw new TypeError('runBatch: gateway must be an object');
  for (const name of ['preflight', 'lastModel', 'withHostLock', 'ask']) {
    if (typeof gateway[name] !== 'function') throw new TypeError(`runBatch: gateway.${name} must be a function`);
  }
  checkList(calls, 'runBatch', 'calls');
  const seen = new Set();
  calls.forEach((call, index) => {
    if (call === null || typeof call !== 'object') throw new TypeError(`runBatch: call #${index} is not an object`);
    if (typeof call.id !== 'string' || call.id === '') {
      throw new TypeError(`runBatch: call #${index} needs an id (a non-empty string)`);
    }
    if (seen.has(call.id)) throw new TypeError(`runBatch: duplicate id "${call.id}"`);
    seen.add(call.id);
    if (typeof call.role !== 'string' || call.role === '') {
      throw new TypeError(`runBatch: call "${call.id}" needs a role (a non-empty string)`);
    }
  });
}

/** The result of a call whose ask threw: a fixed reason plus the error's class name, never its message. */
function internalError(call, err) {
  const name = err && typeof err.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(err.name) ? err.name : 'Error';
  return {
    id: call.id,
    status: 'error',
    kind: 'internal',
    role: call.role,
    host: call.host,
    model: call.model,
    reason: `the call failed unexpectedly (${name})`,
  };
}

async function askOne(gateway, call) {
  try {
    return { id: call.id, ...(await gateway.ask(call.request)) };
  } catch (err) {
    return internalError(call, err);
  }
}

/**
 * A call that was skipped because its host's lock could not be had never reaches `gateway.ask`, so the gateway's own
 * ledger writes (a skip in preflight, a skip in ask) do not cover it. When the gateway offers `recordSkip(role, host,
 * reason)` (createGateway hands it to `gateway.batch`) the skip is written there, so the report's `skipped` count and
 * reasons include it. A gateway without one, or a recordSkip that throws, changes no result: the ledger is a report, not
 * a part of the answer.
 */
function recordSkip(gateway, role, host, reason) {
  if (typeof gateway.recordSkip !== 'function') return;
  try {
    gateway.recordSkip(role, host, reason);
  } catch {
    // a ledger fault must not turn a skipped call into anything else, nor put its message into a result
  }
}

/** One host's groups, back to back under a single hold of its lock. Sets a result for every call it was given. */
async function runHost(gateway, host, groups, results) {
  const mine = flattenBatches(groups);
  let locked = null;
  try {
    locked = await gateway.withHostLock(host, async () => {
      for (const call of mine) results.set(call.id, await askOne(gateway, call));
    });
  } catch {
    locked = null; // the lock call itself threw: the calls it never ran are internal errors below
  }
  for (const call of mine) {
    if (results.has(call.id)) continue;
    if (locked !== null && locked.ok === false) {
      results.set(call.id, { id: call.id, status: 'skipped', role: call.role, host, reason: locked.reason });
      recordSkip(gateway, call.role, host, locked.reason);
    } else {
      results.set(call.id, internalError(call, null));
    }
  }
}

/**
 * runBatch(gateway, calls) -> Promise<[{ id, status, ... }]>, one result per input call, in input order.
 *
 * A call is an ask request plus an `id`: `{ id, role, messages, schema, schemaName, system?, maxTokens? }`. The host and
 * the model come from the gateway's preflight of the roles, never from the call. A TypeError (a rejection) comes before
 * any request when `calls` is not an array, an id is missing or repeated, a call is not an object or has no role, the
 * gateway lacks a member, or a role is not one the gateway serves.
 *
 *   1. preflight every role once: a role whose host is down, unset or without the model is skipped with that reason
 *   2. group the rest by host and model (planBatches); the hosts run side by side, one chain each
 *   3. a host's chain takes the host lock once (gateway.withHostLock) and asks its calls group by group, in order, inside
 *      it: no other caller can load a third model between two groups, and the lock is re-entrant so each ask reuses it
 *   4. a lock that cannot be had skips each of that host's calls with the gateway's reason (and, when the gateway has
 *      recordSkip, writes each skip into its ledger); a down host mid-run skips
 *      the calls after it (the gateway's own answer); a call that fails, or throws, is an error of its own and the
 *      group goes on
 *
 * A result is the gateway's outcome (`ok`, `skipped` or `error`, never `pass`) with the `id` added; a skip or an error
 * that never reached the gateway carries `role`, `host` and a `reason`.
 */
async function runBatch(gateway, calls) {
  checkRun(gateway, calls);
  if (calls.length === 0) return [];

  const pre = await gateway.preflight([...new Set(calls.map((call) => call.role))]);
  const results = new Map();
  const ready = [];
  for (const call of calls) {
    const entry = pre[call.role];
    if (entry.status === 'ready') {
      ready.push({ id: call.id, role: call.role, host: entry.host, model: entry.model, request: askRequest(call) });
    } else {
      results.set(call.id, { id: call.id, status: 'skipped', role: call.role, host: entry.host, reason: entry.reason });
    }
  }

  // Each host starts with the model it already holds: a second phase on the same gateway then costs no swap to begin.
  const hosts = [...new Set(ready.map((call) => call.host))];
  const loaded = {};
  for (const host of hosts) {
    const resident = gateway.lastModel(host);
    if (typeof resident === 'string' && resident !== '') loaded[host] = resident;
  }
  const groups = planBatches(ready, { loaded });
  await Promise.all(
    hosts.map((host) =>
      runHost(
        gateway,
        host,
        groups.filter((group) => group.host === host),
        results,
      ),
    ),
  );
  return calls.map((call) => results.get(call.id));
}

module.exports = {
  planBatches,
  flattenBatches,
  countSwaps,
  runBatch,
};
