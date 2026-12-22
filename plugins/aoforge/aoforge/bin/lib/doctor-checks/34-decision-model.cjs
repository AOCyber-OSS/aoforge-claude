'use strict';

/**
 * 34-decision-model.cjs — quick 49 (TRD 49-12), reworked by quick 50 (TRD 50-04). Report-only.
 *
 * Whether this machine can run the configured local decision model (clef), and what to do next. It asks
 * decision-readiness (the one implementation `aof-tools decision setup` shares): collectFacts in doctor mode, then the
 * pure assess. The verdict is `ready`, `installable` or `insufficient`.
 *
 * What it probes (quick 49 never probed; this reverses it, within tight bounds):
 *   - local facts: os, memory, installed tools, free disk (fs and statfs reads);
 *   - `ollama --version` (2 s) and, on Linux when it is on PATH, `nvidia-smi` (3 s);
 *   - loopback GETs at half the client's probe timeout (100 to 1500 ms), stopping after the first failed /api/version.
 * A typical run costs well under a second; `details.ms` says what this one cost.
 *
 * It writes nothing: no health cache, no state file. The cached health (decision-store.readHealth) is only read, for
 * `details.health`. It never runs from a hook, SessionStart or the status line: only `aof-tools doctor` calls it.
 *
 * Install lives in `aof-tools decision setup --yes`, never here (quick 50, decision 1). Doctor's fix contract is safe,
 * reversible repairs, and the doctor skill applies fixes without asking in yolo mode, so a sudo package install and an
 * 18 GB pull would turn one consent into a standing one. So `fixable` is always false and the module exports no `fix`.
 * `fix_command` is `aof-tools decision setup` only for an installable verdict; an insufficient verdict gets its reasons
 * and a hint instead, because setup cannot fix the hardware.
 *
 *   config errors                              warn, the errors listed (a refused baseUrl turns decision off, so this
 *                                              comes before the off answer; nothing is probed)
 *   AOFORGE_SKIP_DECISION=1                    ok, nothing is probed
 *   decision off                               ok, always. Cheap facts only (os, which, fs, statfs: no exec, no HTTP),
 *                                              and the verdict is marked "not fully checked; decision is off"
 *   on, ready                                  ok, model, address, server version, and a count of advice
 *   on, installable                            warn, the reasons; fix_command `aof-tools decision setup`
 *   on, insufficient                           warn, the blocking reasons, an alternative when there is one, a hint;
 *                                              no fix_command
 *   the readiness check itself fails           warn (ok while decision is off), the failure and the hint
 *
 * Tests: `runWith(ctx, {collect, deps})` injects the collector, or the host and request seams of the real collectFacts.
 * With nothing injected, a run under `node --test` probes nothing (decision-readiness's test-context guard).
 *
 * Top-level requires are builtins plus the config and store modules; decision-readiness (which loads the transport) is
 * required inside runWith, so loading the doctor registry loads neither.
 */

const { planningRoot } = require('../compat.cjs');
const { readDecisionConfig, modeFor, stateDir, USE_CASES } = require('../decision-config.cjs');
const store = require('../decision-store.cjs');

const SETUP_COMMAND = 'aof-tools decision setup';
const STATUS_COMMAND = 'aof-tools decision status';
const FULL_REPORT_HINT = `${SETUP_COMMAND} shows the full report`;
const GIB = 1073741824;

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 20 s, 3 min, 1 h, 2 days: the coarse age of a cached health record. A negative age (a clock set back) reads as 0 s. */
function ago(ms) {
  const age = Math.max(0, ms);
  if (age < MIN) return `${Math.floor(age / SEC)} s`;
  if (age < HOUR) return `${Math.floor(age / MIN)} min`;
  if (age < 2 * DAY) return `${Math.floor(age / HOUR)} h`;
  return `${Math.floor(age / DAY)} days`;
}

function isObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

function firstLine(text, max = 120) {
  const line = String(text === undefined || text === null ? '' : text).split('\n')[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A reason or advice text as a clause: without its closing full stop, so clauses join with semicolons. */
function clause(text) {
  return String(text === undefined || text === null ? '' : text).trim().replace(/\.+$/, '');
}

function modesOf(cfg) {
  const modes = {};
  for (const name of USE_CASES) modes[name] = modeFor(cfg, name);
  return modes;
}

/** The cached health record for this model and address, with its age; null when there is none. Read-only, never throws. */
function cachedHealth(cfg, ctx, env) {
  try {
    const rec = store.readHealth(stateDir({ env, home: ctx.userHome }), { baseUrl: cfg.baseUrl, model: cfg.model });
    if (!rec) return null;
    const nowMs = ctx.now.getTime();
    const at = store.checkedAtMs(rec);
    const known = Number.isFinite(at);
    const ageMs = known ? nowMs - at : null;
    return {
      ...rec,
      age_ms: ageMs,
      age: known ? ago(ageMs) : null,
      fresh: store.freshHealth(rec, nowMs) !== null,
    };
  } catch {
    return null;
  }
}

/** A small, stable summary of the collected facts for details. Never the whole facts. */
function factsSummary(facts) {
  const sect = (name) => (isObj(facts[name]) ? facts[name] : {});
  const os = sect('os');
  const gpu = sect('gpu');
  const ollama = sect('ollama');
  const server = sect('server');
  const model = sect('model');
  const modelDetails = isObj(model.details) ? model.details : {};
  const platform = typeof os.platform === 'string' ? os.platform : null;
  const arch = typeof os.arch === 'string' ? os.arch : null;
  const mem = typeof os.totalMemBytes === 'number' && Number.isFinite(os.totalMemBytes) ? os.totalMemBytes : null;
  const value = (v) => (v === undefined ? null : v);
  return {
    os: platform && arch ? `${platform}/${arch}` : platform,
    appleSilicon: value(os.appleSilicon),
    memGiB: mem === null ? null : Math.round((mem / GIB) * 10) / 10,
    gpu: {
      smi: value(gpu.smi),
      devices: Array.isArray(gpu.nvidia) ? gpu.nvidia.map((g) => (isObj(g) ? g.name : null)).filter((n) => typeof n === 'string') : [],
    },
    ollama: { client: value(ollama.clientVersion), channel: value(ollama.channel) },
    server: { reachable: value(server.reachable), version: value(server.version) },
    model: { present: value(model.present), quantization: value(modelDetails.quantization_level), runner: value(modelDetails.runner) },
  };
}

/**
 * Collect the facts and assess them. Never throws: a failure comes back as {failure}. The readiness module loads here,
 * not at the top of the file.
 */
function readiness(cfg, ctx, on, injected) {
  try {
    const readinessModule = require('../decision-readiness.cjs');
    const collect = typeof injected.collect === 'function' ? injected.collect : readinessModule.collectFacts;
    const facts = collect({
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      timeouts: readinessModule.TIMEOUTS.doctor(cfg),
      stopWhenDown: true,
      cheap: !on,
      env: ctx.env,
      home: ctx.userHome,
    }, injected.deps);
    if (!isObj(facts)) throw new Error('the readiness probes returned no facts');
    if (facts.error) throw new Error(firstLine(facts.error));
    const assessment = readinessModule.assess(facts);
    if (!isObj(assessment) || !readinessModule.VERDICTS.includes(assessment.verdict)) throw new Error('the assessment returned no verdict');
    return { facts, assessment };
  } catch (e) {
    return { failure: firstLine(e && e.message !== undefined ? e.message : e) || 'unknown error' };
  }
}

/**
 * runWith(ctx, {collect, deps}) -> {severity, finding, fixable, fix_command?, details}. `collect(opts, deps)` replaces
 * decision-readiness's collectFacts; `deps` is handed to whichever collector runs (the host and request seams of the
 * real one). Both are for tests: a doctor run passes neither.
 */
function runWith(ctx, inject) {
  const injected = isObj(inject) ? inject : {};
  const env = ctx.env || {};
  const planningDir = ctx.projectRoot ? planningRoot(ctx.projectRoot) : null;
  const cfg = readDecisionConfig(planningDir, { env });
  const modes = modesOf(cfg);
  const errors = cfg.errors.slice();
  const details = (health, extra) => ({ modes, errors, health, ...(extra || {}) });

  if (errors.length > 0) {
    return {
      severity: 'warn',
      finding: `decision config has ${errors.length === 1 ? 'an error' : `${errors.length} errors`}: ${errors.join('; ')}`,
      fixable: false,
      fix_command: STATUS_COMMAND,
      details: details(null),
    };
  }
  if (cfg.skipped) {
    return { severity: 'ok', finding: 'decision model off (AOFORGE_SKIP_DECISION=1)', fixable: false, details: details(null) };
  }

  const on = cfg.enabled === true;
  const started = Date.now();
  const outcome = readiness(cfg, ctx, on, injected);
  const ms = Date.now() - started;

  if (outcome.failure !== undefined) {
    const why = outcome.failure;
    const failed = details(on ? cachedHealth(cfg, ctx, env) : null, { verdict: null, error: why, ms });
    if (!on) {
      return { severity: 'ok', finding: `decision model off (decision.enabled false); readiness not checked (${why})`, fixable: false, details: failed };
    }
    return { severity: 'warn', finding: `readiness check failed: ${why}; ${FULL_REPORT_HINT}`, fixable: false, details: failed };
  }

  const { facts, assessment: a } = outcome;
  const full = details(on ? cachedHealth(cfg, ctx, env) : null, {
    verdict: a.verdict,
    reasons: a.reasons,
    advice: a.advice,
    alternative: a.alternative || null,
    facts_summary: factsSummary(facts),
    ms,
  });

  if (!on) {
    const off = 'decision model off (decision.enabled false)';
    if (facts.probes_disabled) {
      return { severity: 'ok', finding: `${off}; readiness not checked (${clause(facts.probes_disabled)})`, fixable: false, details: full };
    }
    const first = a.verdict !== 'ready' && a.reasons.length > 0 ? `: ${clause(a.reasons[0].text)}` : '';
    return {
      severity: 'ok',
      finding: `${off}; this machine: ${a.verdict}, not fully checked; decision is off${first}`,
      fixable: false,
      details: full,
    };
  }

  const where = hostOf(cfg.baseUrl);
  if (a.verdict === 'ready') {
    const server = facts.server && facts.server.version ? `Ollama ${facts.server.version}` : 'Ollama version unknown';
    const tips = a.advice.length > 0 ? `; ${a.advice.length} advice` : '';
    return { severity: 'ok', finding: `${cfg.model} ready at ${where} (${server})${tips}`, fixable: false, details: full };
  }

  if (a.verdict === 'installable') {
    return {
      severity: 'warn',
      finding: `${cfg.model} is not ready: ${a.reasons.map((r) => clause(r.text)).join('; ')}`,
      fixable: false,
      fix_command: SETUP_COMMAND,
      details: full,
    };
  }

  // insufficient: setup cannot fix the hardware, so no fix_command (the doctor skill lists every fix_command as a manual action).
  const blocking = a.reasons.filter((r) => r.blocking);
  const why = (blocking.length > 0 ? blocking : a.reasons).map((r) => clause(r.text)).join('; ');
  const alternative = a.alternative && a.alternative.text ? ` (${clause(a.alternative.text)})` : '';
  return {
    severity: 'warn',
    finding: `this machine cannot run ${cfg.model}: ${why}${alternative}; ${FULL_REPORT_HINT}`,
    fixable: false,
    details: full,
  };
}

function run(ctx) {
  return runWith(ctx, {});
}

module.exports = {
  id: 'decision-model',
  title: 'Local decision model',
  scope: 'project',
  run,
  runWith,
  ago,
};
