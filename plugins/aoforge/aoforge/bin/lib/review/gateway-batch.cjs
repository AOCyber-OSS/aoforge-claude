'use strict';

/**
 * review/gateway-batch.cjs — order a PR's model calls so each GPU host swaps models as rarely as it can (objective 85,
 * TRD 85-04, GW-05).
 *
 * llama-swap reloads a model whenever the requested model changes, and a 27B reload takes tens of seconds. A PR's calls
 * arrive interleaved (reviewer, refuter, reviewer, refuter, ...), so running them in arrival order swaps on every
 * alternation. Grouping the calls of one host by model bounds the swaps per host by its number of distinct models, minus
 * one when the model already loaded on the host leads. The configured layout has at most two models per host, so a PR
 * costs at most two swaps per host.
 *
 * Pure: no clock, no fs, no network. A call is `{ id, host, model, ... }`: `host` a config host name (the rule of
 * review/config.cjs) and `model` a string, where '' is a model of its own. Anything else is a TypeError that names the
 * call. 85-08 adds `runBatch` to this file; it holds the host lock across each group these functions plan.
 *
 *   planBatches(calls, { loaded })  [{ host, model, calls }]: hosts in first-appearance order; inside a host the models
 *                                   in first-appearance order, except that `loaded[host]` (when a call uses it) leads;
 *                                   input order inside a group. Frozen groups; the calls themselves are untouched.
 *   flattenBatches(batches)         the calls in execution order
 *   countSwaps(sequence, { loaded }) { [host]: n }: a swap is a call whose model differs from the previous call's on the
 *                                   same host; the first call on a host swaps unless `loaded[host]` is its model
 *
 * Node built-ins only; the review boundary guard scans this file.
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

module.exports = {
  planBatches,
  flattenBatches,
  countSwaps,
};
