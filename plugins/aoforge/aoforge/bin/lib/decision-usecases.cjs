'use strict';

/**
 * decision-usecases.cjs — the adapter index of the decision client (quick 49, TRD 49-05).
 *
 *   get(name)  -> the adapter of a use case, or null
 *   names()    -> the ten use-case names, in decision-config order
 *
 * The adapters live in two modules, one per call-site family: decision-usecases-hooks.cjs (routing, override-intent,
 * auto-continue, no-progress, interactive-fallback) and decision-usecases-cli.cjs (the other five). Each is required
 * on first use, so a hook asking for a routing adapter never loads the CLI family and the reverse. A module that cannot
 * be loaded answers null for its names (the client then fails open with reason 'error'); get never throws.
 */

const { USE_CASES } = require('./decision-config.cjs');

const HOOK_NAMES = new Set(['routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback']);

const FAMILY_FILE = { hooks: './decision-usecases-hooks.cjs', cli: './decision-usecases-cli.cjs' };
const loaded = {};

function adaptersOf(family) {
  if (!Object.prototype.hasOwnProperty.call(loaded, family)) {
    try {
      const mod = require(FAMILY_FILE[family]);
      loaded[family] = mod && mod.ADAPTERS && typeof mod.ADAPTERS === 'object' ? mod.ADAPTERS : null;
    } catch {
      loaded[family] = null;
    }
  }
  return loaded[family];
}

/** get(name) -> the adapter for a use case, or null for an unknown name, an excluded one, or a family that will not load. */
function get(name) {
  if (typeof name !== 'string' || !USE_CASES.includes(name)) return null;
  const adapters = adaptersOf(HOOK_NAMES.has(name) ? 'hooks' : 'cli');
  if (!adapters || !Object.prototype.hasOwnProperty.call(adapters, name)) return null;
  return adapters[name] || null;
}

/** names() -> the use-case names (a fresh array). */
function names() {
  return USE_CASES.slice();
}

module.exports = { get, names };
