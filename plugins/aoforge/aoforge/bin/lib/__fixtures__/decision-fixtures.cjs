'use strict';

/**
 * decision-fixtures.cjs — hand-built builders for every decision-client test (quick 49, interface contract in
 * .aoforge/quick/49-local-decision-model-clef-with-rule-fall/49-JOB.md). Dependency-free (node builtins) and not a
 * test file. Every value is written by hand: no model writes or paraphrases a fixture.
 *
 *   makeProject / makeHome / stateDirIn / makeTempDir / cleanup   temp project, fake HOME, state dir (decision-config, store)
 *   enabledDecision(overrides)                                   an enabled `decision` config section (decision-config)
 *   nounAnswer / choiceAnswer / scoreAnswer / systemOneJson      System One response bodies (decision-systemone, client)
 *   tagsJson / psJson                                            GET /api/tags and /api/ps bodies (store.probe)
 *   fakeTransport(routes)                                        in-process stand-in for decision-transport.request
 *   writeFakeResponses(dir, routes)                              the AOFORGE_DECISION_FAKE_RESPONSES file (spawned tests)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// Written out here, not read from decision-config.cjs: the config test asserts the contract list against the module.
const USE_CASE_NAMES = [
  'routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback',
  'model-tier', 'change-size', 'summary-evidence', 'todo-dedupe', 'secret-vs-fixture',
];

function makeTempDir(prefix = 'decision-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * makeProject({decision, extra, config}) -> {root, planningDir}. A temp project with `.aoforge/config.json` and an
 * empty ROADMAP.md. config.json is `{...extra, decision}` (no decision key when `decision` is undefined). `config` is
 * written verbatim when it is a string, and no config.json is written when it is null.
 */
function makeProject({ decision, extra, config } = {}) {
  const root = makeTempDir('decision-project-');
  const planningDir = path.join(root, '.aoforge');
  fs.mkdirSync(planningDir, { recursive: true });
  if (config !== null) {
    let body;
    if (typeof config === 'string') {
      body = config;
    } else {
      const cfg = { ...(extra || {}) };
      if (decision !== undefined) cfg.decision = decision;
      body = JSON.stringify(cfg, null, 2) + '\n';
    }
    fs.writeFileSync(path.join(planningDir, 'config.json'), body, 'utf8');
  }
  fs.writeFileSync(path.join(planningDir, 'ROADMAP.md'), '', 'utf8');
  return { root, planningDir };
}

/** makeHome() -> a fresh empty temp dir to use as HOME. */
function makeHome() {
  return makeTempDir('decision-home-');
}

/** stateDirIn(home) -> `<home>/.claude/aoforge/state/decision`. Never creates it. */
function stateDirIn(home) {
  return path.join(home, '.claude', 'aoforge', 'state', 'decision');
}

/** enabledDecision(overrides) -> an enabled `decision` section; `{useCases: {...}}` merges into the shadow map. */
function enabledDecision(overrides = {}) {
  const { useCases, ...rest } = overrides;
  return {
    enabled: true,
    model: 'clef',
    baseUrl: 'http://127.0.0.1:11434',
    timeoutMs: 5000,
    ...rest,
    useCases: { ...Object.fromEntries(USE_CASE_NAMES.map((n) => [n, 'shadow'])), ...(useCases || {}) },
  };
}

// ---- System One response shapes (live shapes: scripts/eval-decide/README.md "Endpoint shape seen") ----

function topTwoGap(values) {
  const sorted = values.slice().sort((a, b) => b - a);
  return sorted[0] - (sorted.length > 1 ? sorted[1] : 0);
}

/** nounAnswer(p) -> a yes/no answer; p is P(true). */
function nounAnswer(p) {
  return { type: 'noul', noul: p };
}

/** choiceAnswer(pick, probs) -> a choice answer; confidence is the gap between the two largest probabilities. */
function choiceAnswer(pick, probs) {
  return { type: 'choice', choice: pick, probabilities: probs, confidence: topTwoGap(Object.values(probs)) };
}

/**
 * scoreAnswer(level, probsArray, legend) -> a score answer. `level` is the reported (possibly fractional) score;
 * probabilities and the legend are objects keyed by level index, as the live endpoint sends them.
 */
function scoreAnswer(level, probsArray, legend) {
  const probabilities = {};
  const legendOut = {};
  probsArray.forEach((p, i) => {
    probabilities[String(i)] = p;
    legendOut[String(i)] = legend && legend[i] !== undefined ? legend[i] : `Level ${i}`;
  });
  return { type: 'score', score: level, probabilities, confidence: topTwoGap(probsArray), legend: legendOut };
}

/** systemOneJson(answersByName, usage) -> a full POST /v1/systemone response body. */
function systemOneJson(answersByName, usage = { input_tokens: 300, output_tokens: 0 }) {
  return { model: 'clef', answers: answersByName, usage: { ...usage }, prompt_eval_cached_count: 0 };
}

/** tagsJson(names) -> a GET /api/tags body. */
function tagsJson(names) {
  return { models: names.map((name) => ({ name })) };
}

/** psJson(names) -> a GET /api/ps body (the models loaded in memory). */
function psJson(names) {
  return { models: names.map((name) => ({ name })) };
}

// ---- Transport stand-ins ----

function isRouteObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function toResult(route, req) {
  const ms = typeof route.ms === 'number' ? route.ms : 0;
  if (route.timedOut) {
    return { ok: false, status: 0, json: null, error: `timeout after ${req.timeoutMs} ms`, timedOut: true, ms };
  }
  if (route.error !== undefined && route.status === undefined) {
    return { ok: false, status: 0, json: null, error: String(route.error), timedOut: false, ms };
  }
  const status = route.status === undefined ? 200 : route.status;
  const json = route.json === undefined ? null : route.json;
  const ok = status >= 200 && status < 300;
  const bodyError = json && typeof json.error === 'string' ? `: ${json.error}` : '';
  return { ok, status, json, error: ok ? null : `HTTP ${status}${bodyError}`, timedOut: false, ms };
}

/**
 * fakeTransport(routes) -> {request, calls}. routes['<METHOD> <path>'] is `{status, json}`, `{timedOut: true}`,
 * `{error}` or a function (req) => any of those. request() records the call and returns the transport result
 * `{ok, status, json, error, timedOut, ms}`; an unknown route gives `{ok: false, error: 'no fake route'}`.
 */
function fakeTransport(routes = {}) {
  const calls = [];
  function request(req = {}) {
    const method = String(req.method || 'GET').toUpperCase();
    calls.push({ method, url: req.url, body: req.body, timeoutMs: req.timeoutMs });
    let pathname = String(req.url);
    try {
      pathname = new URL(req.url).pathname;
    } catch { /* keep the raw string */ }
    const route = routes[`${method} ${pathname}`];
    if (route === undefined) {
      return { ok: false, status: 0, json: null, error: 'no fake route', timedOut: false, ms: 0 };
    }
    const resolved = typeof route === 'function' ? route({ ...req, method }) : route;
    if (!isRouteObject(resolved)) {
      return { ok: false, status: 0, json: null, error: 'fake route returned no result', timedOut: false, ms: 0 };
    }
    return toResult(resolved, req);
  }
  return { request, calls };
}

/**
 * writeFakeResponses(dir, routes) -> the path of a JSON file in the AOFORGE_DECISION_FAKE_RESPONSES format
 * ({"GET /api/tags": {status, json}, ...}). Plain data only: a function route throws TypeError.
 */
function writeFakeResponses(dir, routes) {
  for (const [key, value] of Object.entries(routes)) {
    if (typeof value === 'function') throw new TypeError(`fake response ${key} is a function; a spawned process reads plain data only`);
  }
  const file = path.join(dir, 'fake-responses.json');
  fs.writeFileSync(file, JSON.stringify(routes, null, 2) + '\n', 'utf8');
  return file;
}

/** cleanup(...dirs) removes temp dirs. Takes paths, arrays of them or a makeProject result; ignores a missing one. */
function cleanup(...dirs) {
  for (const entry of dirs.flat(Infinity)) {
    const dir = entry && typeof entry === 'object' ? entry.root : entry;
    if (typeof dir === 'string' && dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = {
  makeProject, makeHome, stateDirIn, makeTempDir, enabledDecision,
  nounAnswer, choiceAnswer, scoreAnswer, systemOneJson, tagsJson, psJson,
  fakeTransport, writeFakeResponses, cleanup,
};
