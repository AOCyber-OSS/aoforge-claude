'use strict';

/**
 * 34-decision-model.cjs — quick 49 (TRD 49-12). Report-only.
 *
 * Whether the local decision model (clef) is available, from cached state only:
 *   - the project's `decision` config section (decision-config.readDecisionConfig), and
 *   - the health record the hooks and `aof-tools decision probe` leave in the state dir (decision-store.readHealth).
 *
 * It never probes and never makes a request: a doctor run must stay instant and offline, and `decision probe` is the
 * user's command for a fresh answer (named in `fix_command`). It never flips a config key either, so `fixable` is
 * always false and the module exports no `fix`. Project scope: `--global` runs the same checks as before.
 *
 *   config errors                              warn, the errors listed (a refused baseUrl turns decision off, so this
 *                                              comes before the off answer)
 *   decision off                               ok
 *   on, health up                              ok, model, address and age (an expired record says so)
 *   on, no record for this model and address   warn, never probed
 *   on, health cold, missing or down           warn, the status and the age
 *
 * Top-level requires are builtins plus the config and store modules, so the doctor stays loadable from the mirror.
 */

const { planningRoot } = require('../compat.cjs');
const { readDecisionConfig, modeFor, stateDir, USE_CASES } = require('../decision-config.cjs');
const store = require('../decision-store.cjs');

const PROBE_COMMAND = 'aof-tools decision probe';
const STATUS_COMMAND = 'aof-tools decision status';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 20 s, 3 min, 1 h, 2 days: the coarse age a finding shows. A negative age (a clock set back) reads as 0 s. */
function ago(ms) {
  const age = Math.max(0, ms);
  if (age < MIN) return `${Math.floor(age / SEC)} s`;
  if (age < HOUR) return `${Math.floor(age / MIN)} min`;
  if (age < 2 * DAY) return `${Math.floor(age / HOUR)} h`;
  return `${Math.floor(age / DAY)} days`;
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

function firstLine(text, max = 120) {
  const line = String(text).split('\n')[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function modesOf(cfg) {
  const modes = {};
  for (const name of USE_CASES) modes[name] = modeFor(cfg, name);
  return modes;
}

function run(ctx) {
  const env = ctx.env || {};
  const planningDir = ctx.projectRoot ? planningRoot(ctx.projectRoot) : null;
  const cfg = readDecisionConfig(planningDir, { env });
  const modes = modesOf(cfg);
  const errors = cfg.errors.slice();
  const details = (health) => ({ modes, health, errors });

  if (errors.length > 0) {
    return {
      severity: 'warn',
      finding: `decision config has ${errors.length === 1 ? 'an error' : `${errors.length} errors`}: ${errors.join('; ')}`,
      fixable: false,
      fix_command: STATUS_COMMAND,
      details: details(null),
    };
  }

  if (cfg.enabled !== true) {
    return { severity: 'ok', finding: 'decision model off (decision.enabled false)', fixable: false, details: details(null) };
  }
  if (cfg.skipped) {
    return { severity: 'ok', finding: 'decision model off (AOFORGE_SKIP_DECISION=1)', fixable: false, details: details(null) };
  }

  const dir = stateDir({ env, home: ctx.userHome });
  const rec = store.readHealth(dir, { baseUrl: cfg.baseUrl, model: cfg.model });
  if (!rec) {
    return {
      severity: 'warn',
      finding: `decision is on but ${cfg.model} was never probed`,
      fixable: false,
      fix_command: PROBE_COMMAND,
      details: details(null),
    };
  }

  const nowMs = ctx.now.getTime();
  const at = store.checkedAtMs(rec);
  const known = Number.isFinite(at);
  const ageMs = known ? nowMs - at : null;
  const fresh = store.freshHealth(rec, nowMs) !== null;
  const health = { ...rec, age_ms: ageMs, fresh };
  const where = hostOf(cfg.baseUrl);
  const checked = known ? `checked ${ago(ageMs)} ago` : 'checked at an unknown time';

  if (rec.status === 'up') {
    return {
      severity: 'ok',
      finding: fresh
        ? `${cfg.model} up at ${where} (${checked})`
        : `${cfg.model} last seen up at ${where} (${checked}, cached record expired)`,
      fixable: false,
      details: details(health),
    };
  }

  const why = typeof rec.error === 'string' && rec.error !== '' ? `: ${firstLine(rec.error)}` : '';
  return {
    severity: 'warn',
    finding: `${cfg.model} is ${rec.status} at ${where} (${checked})${why}`,
    fixable: false,
    fix_command: PROBE_COMMAND,
    details: details(health),
  };
}

module.exports = {
  id: 'decision-model',
  title: 'Local decision model',
  scope: 'project',
  run,
  ago,
};
