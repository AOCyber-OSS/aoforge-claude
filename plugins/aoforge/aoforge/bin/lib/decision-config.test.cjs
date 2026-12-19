'use strict';

// Tests for decision-config.cjs (quick 49, TRD 49-01 task 2): the `decision.*` configuration, the loopback-only rule
// and the per-use-case modes. Hand-built inputs (__fixtures__/decision-fixtures.cjs), temp dirs only, no network.
// The env and fs are always injected, so the developer's own AOFORGE_DECISION_* variables never reach a test.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dc = require('./decision-config.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const TEMPLATE_PATH = path.join(__dirname, '..', '..', 'templates', 'config.json');
const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');

const CONTRACT_USE_CASES = [
  'routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback',
  'model-tier', 'change-size', 'summary-evidence', 'todo-dedupe', 'secret-vs-fixture',
];

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});

function read(project, env = {}, fsImpl) {
  made.push(project.root);
  return dc.readDecisionConfig(project.planningDir, fsImpl ? { env, fsImpl } : { env });
}

function readWith(decision, env = {}) {
  return read(fx.makeProject({ decision }), env);
}

function allOff(cfg) {
  return CONTRACT_USE_CASES.every((u) => dc.modeFor(cfg, u) === 'off');
}

// The defaults a config with no decision section reads as: every field of DEFAULTS, plus the bookkeeping fields.
function plainDefaults() {
  return {
    enabled: false,
    model: 'clef',
    baseUrl: 'http://127.0.0.1:11434',
    timeoutMs: 5000,
    keepAlive: '30m',
    useCases: Object.fromEntries(CONTRACT_USE_CASES.map((u) => [u, 'shadow'])),
    errors: [],
    sources: { model: 'default', baseUrl: 'default' },
    skipped: false,
  };
}

describe('readDecisionConfig: defaults and a missing or broken file', () => {
  test('1. no config.json -> DEFAULTS, enabled false, no errors', () => {
    const project = fx.makeProject({ config: null });
    const cfg = read(project);
    assert.deepEqual(cfg, plainDefaults());
    assert.equal(cfg.enabled, false);
    assert.deepEqual(cfg.errors, []);
  });

  test('1b. a null planningDir reads as DEFAULTS and never throws', () => {
    assert.deepEqual(dc.readDecisionConfig(null, { env: {} }), plainDefaults());
    assert.deepEqual(dc.readDecisionConfig(undefined, { env: {} }), plainDefaults());
  });

  test('1c. the returned object is a fresh mutable copy: changing it never changes DEFAULTS', () => {
    const cfg = dc.readDecisionConfig(null, { env: {} });
    cfg.useCases.routing = 'on';
    cfg.errors.push('x');
    assert.equal(dc.DEFAULTS.useCases.routing, 'shadow');
    assert.equal(dc.readDecisionConfig(null, { env: {} }).useCases.routing, 'shadow');
    assert.deepEqual(dc.readDecisionConfig(null, { env: {} }).errors, []);
  });

  test('2. a config without a decision section -> DEFAULTS; {enabled: true} -> enabled, every use case shadow', () => {
    assert.deepEqual(readWith(undefined, {}), plainDefaults());
    const on = readWith({ enabled: true });
    assert.equal(on.enabled, true);
    assert.deepEqual(on.errors, []);
    for (const u of CONTRACT_USE_CASES) assert.equal(dc.modeFor(on, u), 'shadow', u);
    assert.deepEqual(on.useCases, plainDefaults().useCases);
  });

  test('2b. a config that sets decision values reads them; sources say where each came from', () => {
    const cfg = readWith(fx.enabledDecision({ model: 'clef-flash', timeoutMs: 900, useCases: { routing: 'on' } }));
    assert.equal(cfg.model, 'clef-flash');
    assert.equal(cfg.timeoutMs, 900);
    assert.equal(cfg.useCases.routing, 'on');
    assert.equal(cfg.useCases['override-intent'], 'shadow');
    assert.deepEqual(cfg.sources, { model: 'config', baseUrl: 'config' });
    assert.deepEqual(cfg.errors, []);
  });

  test('3. malformed JSON, a JSON array and an unreadable path -> DEFAULTS and one error string each, no throw', () => {
    for (const config of ['{ "decision": ', '[1, 2]', '"text"']) {
      const cfg = read(fx.makeProject({ config }));
      assert.deepEqual({ ...cfg, errors: [] }, plainDefaults(), config);
      assert.equal(cfg.errors.length, 1, `${config}: ${cfg.errors}`);
      assert.equal(typeof cfg.errors[0], 'string');
    }
    const throwing = {
      readFileSync() {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      },
    };
    const cfg = read(fx.makeProject(), {}, throwing);
    assert.deepEqual({ ...cfg, errors: [] }, plainDefaults());
    assert.equal(cfg.errors.length, 1);
    assert.match(cfg.errors[0], /EACCES/);
    // A missing file is not an error; the error text names the file.
    assert.match(read(fx.makeProject({ config: '{ "decision": ' })).errors[0], /config\.json/);
  });

  test('3b. a decision section that is not an object is reported and read as DEFAULTS', () => {
    for (const decision of ['on', true, 5, [1], null]) {
      const cfg = readWith(decision);
      assert.deepEqual({ ...cfg, errors: [] }, plainDefaults(), JSON.stringify(decision));
      assert.equal(cfg.errors.length, 1, JSON.stringify(decision));
      assert.match(cfg.errors[0], /decision/);
    }
  });

  test('3c. enabled counts only as boolean true; any other value is reported and leaves the client off', () => {
    for (const enabled of ['true', 1, 'yes']) {
      const cfg = readWith({ enabled });
      assert.equal(cfg.enabled, false, String(enabled));
      assert.equal(cfg.errors.length, 1, String(enabled));
      assert.match(cfg.errors[0], /enabled/);
    }
  });
});

describe('validateBaseUrl and isLoopbackUrl', () => {
  test('4. accepts http on 127.0.0.1, localhost, [::1] and a bare host (port 80); the url has no trailing slash', () => {
    assert.deepEqual(dc.validateBaseUrl('http://127.0.0.1:11434'), { ok: true, url: 'http://127.0.0.1:11434' });
    assert.deepEqual(dc.validateBaseUrl('http://localhost:11434/'), { ok: true, url: 'http://localhost:11434' });
    assert.deepEqual(dc.validateBaseUrl('http://[::1]:11434'), { ok: true, url: 'http://[::1]:11434' });
    assert.deepEqual(dc.validateBaseUrl('http://127.0.0.1'), { ok: true, url: 'http://127.0.0.1' });
    assert.deepEqual(dc.validateBaseUrl('HTTP://LocalHost:11434'), { ok: true, url: 'http://localhost:11434' });
    assert.equal(dc.validateBaseUrl('http://127.0.0.1:11499').ok, true, 'the closed fallback-test port is a valid port');
  });

  test('5. refuses https, other hosts, other loopback addresses, credentials, port 8080, empty and schemeless input', () => {
    const refused = [
      'https://127.0.0.1:11434',
      'http://192.0.2.5:11434',
      'http://example.com:11434',
      'http://127.0.0.2:11434',
      'http://0.0.0.0:11434',
      'http://user:pw@127.0.0.1:11434',
      'http://user@127.0.0.1:11434',
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'http://[::1]:8080',
      'http://127.0.0.1:08080',
      '',
      null,
      undefined,
      42,
      '127.0.0.1:11434',
      'localhost:11434',
    ];
    for (const url of refused) {
      const r = dc.validateBaseUrl(url);
      assert.equal(r.ok, false, `${String(url)} must be refused`);
      assert.equal(typeof r.error, 'string', String(url));
      assert.ok(r.error.length > 0);
      assert.equal(dc.isLoopbackUrl(url), false, `isLoopbackUrl(${String(url)})`);
    }
  });

  test('5b. a base URL must be an origin: a path, query or fragment is refused, but isLoopbackUrl takes any path', () => {
    for (const url of ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/?a=1', 'http://127.0.0.1:11434/#x']) {
      assert.equal(dc.validateBaseUrl(url).ok, false, url);
    }
    assert.equal(dc.isLoopbackUrl('http://127.0.0.1:11434/v1/systemone'), true);
    assert.equal(dc.isLoopbackUrl('http://[::1]:11434/api/tags'), true);
    assert.equal(dc.isLoopbackUrl('http://127.0.0.1:8080/api/tags'), false);
    assert.equal(dc.isLoopbackUrl('http://example.com/api/tags'), false);
  });

  test('5c. a refusal names the url and a reason; a password in the url is never echoed', () => {
    const plain = dc.validateBaseUrl('http://192.0.2.5:11434');
    assert.match(plain.error, /192\.0\.2\.5/);
    assert.match(plain.error, /loopback|127\.0\.0\.1/);
    const withPw = dc.validateBaseUrl('http://user:hunter2@127.0.0.1:11434');
    assert.equal(withPw.ok, false);
    assert.doesNotMatch(withPw.error, /hunter2/);
    assert.match(dc.validateBaseUrl('http://127.0.0.1:8080').error, /8080/);
  });
});

describe('readDecisionConfig: a refused base URL or model switches the client off', () => {
  test('6. a refused decision.baseUrl -> enabled false, the error names the url and why, modeFor off for all ten', () => {
    const cfg = readWith(fx.enabledDecision({ baseUrl: 'http://192.0.2.5:11434', useCases: { routing: 'on' } }));
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.errors.length, 1);
    assert.match(cfg.errors[0], /192\.0\.2\.5/);
    assert.match(cfg.errors[0], /baseUrl/);
    assert.ok(allOff(cfg));
    assert.equal(cfg.baseUrl === 'http://127.0.0.1:11434', false, 'a refused url is never replaced by the default');
    // Port 8080 in config is refused the same way.
    const p8080 = readWith(fx.enabledDecision({ baseUrl: 'http://127.0.0.1:8080' }));
    assert.equal(p8080.enabled, false);
    assert.match(p8080.errors.join('\n'), /8080/);
    // A non-string value is refused too.
    const num = readWith(fx.enabledDecision({ baseUrl: 11434 }));
    assert.equal(num.enabled, false);
    assert.ok(allOff(num));
  });

  test('7. AOFORGE_DECISION_BASE_URL overrides config when valid; an invalid value disables, even over a valid config', () => {
    const good = readWith(fx.enabledDecision(), { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11499' });
    assert.equal(good.baseUrl, 'http://127.0.0.1:11499');
    assert.equal(good.sources.baseUrl, 'env');
    assert.equal(good.enabled, true);
    assert.deepEqual(good.errors, []);

    const bad = readWith(fx.enabledDecision(), { AOFORGE_DECISION_BASE_URL: 'http://example.com:11434' });
    assert.equal(bad.enabled, false);
    assert.equal(bad.sources.baseUrl, 'env');
    assert.match(bad.errors.join('\n'), /AOFORGE_DECISION_BASE_URL/);
    assert.match(bad.errors.join('\n'), /example\.com/);
    assert.ok(allOff(bad));

    // An env value replaces the config value, so the config url is not consulted: only the effective url is validated.
    const rescued = readWith(fx.enabledDecision({ baseUrl: 'http://192.0.2.5:11434' }), { AOFORGE_DECISION_BASE_URL: 'http://127.0.0.1:11434' });
    assert.equal(rescued.enabled, true);
    assert.deepEqual(rescued.errors, []);

    // An empty variable is the same as an unset one.
    const empty = readWith(fx.enabledDecision(), { AOFORGE_DECISION_BASE_URL: '' });
    assert.equal(empty.sources.baseUrl, 'config');
    assert.equal(empty.enabled, true);
  });

  test('8. AOFORGE_DECISION_MODEL overrides decision.model; a name with whitespace or "/" is refused and turns the client off', () => {
    const over = readWith(fx.enabledDecision({ model: 'clef' }), { AOFORGE_DECISION_MODEL: 'clef-flash:latest' });
    assert.equal(over.model, 'clef-flash:latest');
    assert.equal(over.sources.model, 'env');
    assert.equal(over.enabled, true);
    for (const name of ['clef flash', 'org/clef', '', ' clef', 'clef\n', '../x', 'a;b', 'tev1:0.8b!']) {
      const fromConfig = readWith(fx.enabledDecision({ model: name }));
      assert.equal(fromConfig.enabled, false, JSON.stringify(name));
      assert.ok(fromConfig.errors.length >= 1, JSON.stringify(name));
      assert.ok(allOff(fromConfig));
    }
    for (const name of ['clef flash', 'org/clef']) {
      const fromEnv = readWith(fx.enabledDecision(), { AOFORGE_DECISION_MODEL: name });
      assert.equal(fromEnv.enabled, false, name);
      assert.match(fromEnv.errors.join('\n'), /AOFORGE_DECISION_MODEL/);
      assert.ok(allOff(fromEnv));
    }
    assert.equal(readWith(fx.enabledDecision({ model: 'tev1:0.8b' })).enabled, true);
    assert.equal(readWith(fx.enabledDecision({ model: 'clef-flash' })).enabled, true);
  });

  test('9. AOFORGE_SKIP_DECISION=1 -> skipped true and every mode off, even with enabled true', () => {
    const cfg = readWith(fx.enabledDecision({ useCases: { routing: 'on' } }), { AOFORGE_SKIP_DECISION: '1' });
    assert.equal(cfg.skipped, true);
    assert.equal(cfg.enabled, true);
    assert.ok(allOff(cfg));
    // Only the exact value 1 skips.
    for (const v of ['0', 'true', '', 'yes']) {
      const other = readWith(fx.enabledDecision(), { AOFORGE_SKIP_DECISION: v });
      assert.equal(other.skipped, false, v);
      assert.equal(dc.modeFor(other, 'routing'), 'shadow', v);
    }
  });
});

describe('modeFor and the use-case map', () => {
  test('10. on, shadow and off are kept; an invalid value is off plus an error; unknown and excluded names are off', () => {
    const cfg = readWith(fx.enabledDecision({ useCases: { routing: 'on', 'override-intent': 'shadow', 'auto-continue': 'off' } }));
    assert.equal(dc.modeFor(cfg, 'routing'), 'on');
    assert.equal(dc.modeFor(cfg, 'override-intent'), 'shadow');
    assert.equal(dc.modeFor(cfg, 'auto-continue'), 'off');
    assert.equal(dc.modeFor(cfg, 'no-progress'), 'shadow', 'an unset use case is shadow');

    const bad = readWith(fx.enabledDecision({ useCases: { routing: 'yes' } }));
    assert.equal(dc.modeFor(bad, 'routing'), 'off');
    assert.ok(bad.errors.length >= 1);
    assert.match(bad.errors.join('\n'), /routing/);
    assert.equal(bad.enabled, true, 'a bad mode value is not fatal: the other use cases still run');
    assert.equal(dc.modeFor(bad, 'override-intent'), 'shadow');

    assert.equal(dc.modeFor(cfg, 'nope'), 'off');
    assert.equal(dc.modeFor(cfg, 'bash'), 'off');
    assert.equal(dc.modeFor(cfg, 'constructor'), 'off');
    assert.equal(dc.modeFor(cfg, undefined), 'off');
  });

  test('10b. modeFor validates a hand-built cfg itself: invalid values, disabled and a missing cfg are off', () => {
    assert.equal(dc.modeFor({ enabled: true, useCases: { routing: 'yes' } }, 'routing'), 'off');
    assert.equal(dc.modeFor({ enabled: true, useCases: { routing: 'on' } }, 'routing'), 'on');
    assert.equal(dc.modeFor({ enabled: true, useCases: {} }, 'routing'), 'shadow');
    assert.equal(dc.modeFor({ enabled: false, useCases: { routing: 'on' } }, 'routing'), 'off');
    assert.equal(dc.modeFor({ enabled: true, skipped: true, useCases: { routing: 'on' } }, 'routing'), 'off');
    assert.equal(dc.modeFor(null, 'routing'), 'off');
    assert.equal(dc.modeFor(undefined, 'routing'), 'off');
  });

  test('11. an excluded use case in the map is reported with its reason; an unknown one is reported and ignored', () => {
    const ex = readWith(fx.enabledDecision({ useCases: { bash: 'on' } }));
    assert.equal(ex.errors.length, 1);
    assert.match(ex.errors[0], /bash/);
    assert.ok(ex.errors[0].includes(dc.EXCLUDED.bash), ex.errors[0]);
    assert.equal(dc.modeFor(ex, 'bash'), 'off');
    assert.equal(Object.prototype.hasOwnProperty.call(ex.useCases, 'bash'), false);

    const unk = readWith(fx.enabledDecision({ useCases: { nope: 'on' } }));
    assert.equal(unk.errors.length, 1);
    assert.match(unk.errors[0], /nope/);
    assert.equal(Object.prototype.hasOwnProperty.call(unk.useCases, 'nope'), false);
    assert.deepEqual(Object.keys(unk.useCases), CONTRACT_USE_CASES);
    assert.equal(unk.enabled, true, 'an ignored name is not fatal');

    for (const name of Object.keys(dc.EXCLUDED)) {
      const r = readWith(fx.enabledDecision({ useCases: { [name]: 'shadow' } }));
      assert.ok(r.errors.join('\n').includes(dc.EXCLUDED[name]), name);
    }
  });

  test('11b. a useCases value that is not an object is reported and read as the shadow defaults', () => {
    const cfg = readWith({ enabled: true, useCases: 'on' });
    assert.equal(cfg.errors.length, 1);
    assert.match(cfg.errors[0], /useCases/);
    assert.equal(dc.modeFor(cfg, 'routing'), 'shadow');
  });

  test('12. timeoutMs: 5000 kept; 200 and 120000 kept; 50, 999999, 1.5 and "fast" give the default plus one error each', () => {
    assert.equal(readWith({ enabled: true, timeoutMs: 5000 }).timeoutMs, 5000);
    assert.equal(readWith({ enabled: true, timeoutMs: 200 }).timeoutMs, 200);
    assert.equal(readWith({ enabled: true, timeoutMs: 120000 }).timeoutMs, 120000);
    for (const timeoutMs of [50, 999999, 1.5, 'fast', null]) {
      const cfg = readWith({ enabled: true, timeoutMs });
      assert.equal(cfg.timeoutMs, 5000, String(timeoutMs));
      assert.equal(cfg.errors.length, 1, String(timeoutMs));
      assert.match(cfg.errors[0], /timeoutMs/);
      assert.equal(cfg.enabled, true, 'a bad timeout is not fatal');
    }
  });

  test('12b. keepAlive: a duration like 30m or 1h is kept; anything else gives the default plus one error', () => {
    assert.equal(readWith({ enabled: true, keepAlive: '10m' }).keepAlive, '10m');
    assert.equal(readWith({ enabled: true, keepAlive: '1h' }).keepAlive, '1h');
    for (const keepAlive of ['forever', '', 30, '5 m', '30m; rm']) {
      const cfg = readWith({ enabled: true, keepAlive });
      assert.equal(cfg.keepAlive, '30m', JSON.stringify(keepAlive));
      assert.equal(cfg.errors.length, 1, JSON.stringify(keepAlive));
      assert.equal(cfg.enabled, true);
    }
  });
});

describe('stateDir', () => {
  test('13. AOFORGE_DECISION_STATE_DIR wins; otherwise <home>/.claude/aoforge/state/decision; the directory is never created', () => {
    const d = fx.makeTempDir('decision-state-');
    const home = fx.makeHome();
    made.push(d, home);
    assert.equal(dc.stateDir({ env: { AOFORGE_DECISION_STATE_DIR: d } }), d);
    const dflt = dc.stateDir({ env: {}, home });
    assert.equal(dflt, path.join(home, '.claude', 'aoforge', 'state', 'decision'));
    assert.equal(dflt, fx.stateDirIn(home));
    assert.equal(fs.existsSync(dflt), false, 'stateDir does not create the directory');
    assert.equal(dc.stateDir({ env: { AOFORGE_DECISION_STATE_DIR: '' }, home }), dflt, 'an empty variable is unset');
    assert.equal(typeof dc.stateDir(), 'string');
  });
});

describe('the contract constants and the config template', () => {
  test('14. DEFAULTS deep-equals the decision section of templates/config.json; USE_CASES is the ten names in order', () => {
    const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8'));
    assert.deepEqual(dc.DEFAULTS, template.decision);
    assert.deepEqual([...dc.USE_CASES], CONTRACT_USE_CASES);
    assert.equal(dc.USE_CASES.length, 10);
    assert.deepEqual([...dc.MODES], ['off', 'shadow', 'on']);
    assert.deepEqual(Object.keys(dc.EXCLUDED), ['bash', 'diff', 'context-relevance', 'trd-quality', 'review-triage']);
    for (const reason of Object.values(dc.EXCLUDED)) assert.ok(typeof reason === 'string' && reason.length > 10);
    assert.equal(dc.DEFAULTS.enabled, false);
    assert.equal(dc.DEFAULTS.model, 'clef');
    assert.equal(dc.DEFAULTS.baseUrl, 'http://127.0.0.1:11434');
    assert.equal(dc.DEFAULTS.timeoutMs, 5000);
    assert.equal(dc.DEFAULTS.keepAlive, '30m');
  });

  test('15. DEFAULTS, its useCases, USE_CASES, MODES and EXCLUDED are frozen', () => {
    assert.ok(Object.isFrozen(dc.DEFAULTS));
    assert.ok(Object.isFrozen(dc.DEFAULTS.useCases));
    assert.ok(Object.isFrozen(dc.USE_CASES));
    assert.ok(Object.isFrozen(dc.MODES));
    assert.ok(Object.isFrozen(dc.EXCLUDED));
    assert.throws(() => { dc.DEFAULTS.enabled = true; }, TypeError);
    assert.throws(() => { dc.DEFAULTS.useCases.routing = 'on'; }, TypeError);
    assert.throws(() => { dc.USE_CASES.push('x'); }, TypeError);
    assert.throws(() => { dc.EXCLUDED.bash = 'x'; }, TypeError);
    assert.equal(dc.DEFAULTS.enabled, false);
  });

  test('config-get answers decision.enabled false (and the shadow modes) in a project whose config has no decision section', () => {
    const project = fx.makeProject({ extra: { mode: 'yolo' } });
    made.push(project.root);
    const env = { ...process.env, AOFORGE_SKIP_UPGRADE: '1' };
    const enabled = spawnSync(process.execPath, [AOF_TOOLS, '--cwd', project.root, 'config-get', 'decision.enabled', '--raw'], { encoding: 'utf8', env });
    assert.equal(enabled.status, 0, enabled.stderr);
    assert.equal(enabled.stdout.trim(), 'false');
    const routing = spawnSync(process.execPath, [AOF_TOOLS, '--cwd', project.root, 'config-get', 'decision.useCases.routing', '--raw'], { encoding: 'utf8', env });
    assert.equal(routing.status, 0, routing.stderr);
    assert.equal(routing.stdout.trim(), 'shadow');
  });
});
