'use strict';

/**
 * Tests for review/config.cjs (objective 84, TRD 84-04, FND-08): the `review.*` section of .aoforge/config.json.
 * Non-secret settings only. Hand-built fixtures with neutral values; an endpoint or key anywhere under `review` is
 * refused, and no error text ever carries the value that was refused (the planted values below are not real).
 */

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rc = require('./config.cjs');

const TEMPLATE_PATH = path.join(__dirname, '..', '..', '..', 'templates', 'config.json');
const PLANTED_KEY = 'sk-test-not-a-real-key';
const REFUSED_URL = 'http://192.0.2.10:8091/v1';

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

/** A full valid section equal to DEFAULTS, with `over` merged one level deep (an object over an object merges). */
function reviewSection(over = {}) {
  const base = JSON.parse(JSON.stringify(rc.DEFAULTS));
  for (const [key, value] of Object.entries(over)) {
    base[key] = isObject(base[key]) && isObject(value) ? { ...base[key], ...value } : value;
  }
  return base;
}

/** A temp project whose .aoforge/config.json is `cfg` (an object) or `cfg` verbatim (a string); null writes no file. */
function projectWithConfig(cfg) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-config-'));
  made.push(root);
  const planningDir = path.join(root, '.aoforge');
  fs.mkdirSync(planningDir, { recursive: true });
  if (cfg !== null) {
    const body = typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2) + '\n';
    fs.writeFileSync(path.join(planningDir, 'config.json'), body, 'utf8');
  }
  return { root, planningDir };
}

function defaultsPlusErrors(errors = []) {
  return { ...JSON.parse(JSON.stringify(rc.DEFAULTS)), errors };
}

describe('readReviewConfig: defaults', () => {
  test('1. an absent section, a null planning dir and a {} config all read as DEFAULTS with no errors', () => {
    assert.deepEqual(rc.readReviewConfig(null), defaultsPlusErrors());
    assert.deepEqual(rc.readReviewConfig(undefined), defaultsPlusErrors());
    assert.deepEqual(rc.readReviewConfig(projectWithConfig({}).planningDir), defaultsPlusErrors());
    assert.deepEqual(rc.readReviewConfig(projectWithConfig({ mode: 'yolo' }).planningDir), defaultsPlusErrors());
    assert.deepEqual(rc.readReviewConfig(projectWithConfig(null).planningDir), defaultsPlusErrors());
    assert.deepEqual(rc.validateReviewSection(undefined), { config: JSON.parse(JSON.stringify(rc.DEFAULTS)), errors: [] });
  });

  test('1b. the documented defaults: review off, advisory, cap 10, escalation off', () => {
    assert.equal(rc.DEFAULTS.enabled, false);
    assert.equal(rc.DEFAULTS.required, false);
    assert.equal(rc.DEFAULTS.max_findings, 10);
    assert.equal(rc.DEFAULTS.escalation.enabled, false);
    assert.deepEqual(rc.DEFAULTS.ignore, []);
  });

  test('1c. the result is a fresh mutable copy: changing it never changes DEFAULTS', () => {
    const cfg = rc.readReviewConfig(null);
    cfg.models.reviewer.model = 'x';
    cfg.ignore.push('y');
    cfg.errors.push('z');
    assert.equal(rc.DEFAULTS.models.reviewer.model, '');
    assert.deepEqual(rc.DEFAULTS.ignore, []);
    assert.deepEqual(rc.readReviewConfig(null), defaultsPlusErrors());
    assert.ok(Object.isFrozen(rc.DEFAULTS) && Object.isFrozen(rc.DEFAULTS.models.reviewer), 'DEFAULTS is deep-frozen');
  });

  test('2. DEFAULTS deep-equals the review section of templates/config.json; ROLES is the five names in order', () => {
    const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8'));
    assert.deepEqual(rc.DEFAULTS, template.review);
    assert.deepEqual([...rc.ROLES], ['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding']);
    assert.deepEqual(
      [...rc.ESCALATION_TRIGGERS],
      ['high-severity', 'disagreement', 'failed-postcondition', 'security-path'],
    );
  });

  test('2b. a full valid section equal to DEFAULTS reads back with no errors; a valid custom one is kept', () => {
    assert.deepEqual(rc.validateReviewSection(reviewSection()), { config: JSON.parse(JSON.stringify(rc.DEFAULTS)), errors: [] });
    const custom = reviewSection({
      enabled: true,
      required: true,
      ignore: ['dist/**', '**/*.min.js'],
      max_findings: 25,
      models: { reviewer: { host: 'review', model: 'qwen3.6-27b:q5_k_m' } },
      targets: { include: ['ui-web'], exclude: ['docs'] },
      escalation: { enabled: true, triggers: ['security-path'], max_hunks: 8 },
    });
    const { config, errors } = rc.validateReviewSection(custom);
    assert.deepEqual(errors, []);
    assert.deepEqual(config, custom);
  });
});

describe('validateReviewSection: each key', () => {
  test('3. enabled and required must be booleans; a bad value is reported and the default used', () => {
    const { config, errors } = rc.validateReviewSection({ enabled: 'yes', required: 1 });
    assert.equal(errors.length, 2);
    assert.match(errors[0], /^review\.enabled: must be true or false/);
    assert.match(errors[1], /^review\.required: must be true or false/);
    assert.equal(config.enabled, false);
    assert.equal(config.required, false);
    assert.equal(rc.validateReviewSection({ enabled: true, required: true }).config.enabled, true);
  });

  test('4. max_findings: 0, 101, 2.5 and "10" are refused (value 10); 1 and 100 are accepted', () => {
    for (const bad of [0, 101, 2.5, '10', null, -3]) {
      const { config, errors } = rc.validateReviewSection({ max_findings: bad });
      assert.equal(errors.length, 1, `${JSON.stringify(bad)}: ${JSON.stringify(errors)}`);
      assert.match(errors[0], /^review\.max_findings: must be an integer from 1 to 100/);
      assert.equal(config.max_findings, 10);
    }
    for (const good of [1, 100, 10, 42]) {
      const { config, errors } = rc.validateReviewSection({ max_findings: good });
      assert.deepEqual(errors, []);
      assert.equal(config.max_findings, good);
    }
  });

  test('5. ignore: an empty or oversized entry is an error at its index and is dropped; a non-array gives []', () => {
    const { config, errors } = rc.validateReviewSection({ ignore: ['dist/**', '', 'x'.repeat(257), 'a\u0000b', 7, 'ok/**'] });
    assert.deepEqual(errors.map((e) => e.split(':')[0]), ['review.ignore.1', 'review.ignore.2', 'review.ignore.3', 'review.ignore.4']);
    assert.deepEqual(config.ignore, ['dist/**', 'ok/**']);
    const bad = rc.validateReviewSection({ ignore: 'dist/**' });
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0], /^review\.ignore: must be an array/);
    assert.deepEqual(bad.config.ignore, []);
    assert.deepEqual(rc.validateReviewSection({ ignore: ['x'.repeat(256)] }).errors, []);
  });

  test('6. models: a role override is accepted (model names may hold . : / - _); defaults fill missing fields', () => {
    for (const model of ['qwen3.6-27b:q5_k_m', 'org/model_name-7b', 'name@sha+1', '']) {
      const { config, errors } = rc.validateReviewSection({ models: { reviewer: { host: 'review', model } } });
      assert.deepEqual(errors, [], model);
      assert.equal(config.models.reviewer.model, model);
    }
    const partial = rc.validateReviewSection({ models: { refuter: { model: 'm1' } } });
    assert.deepEqual(partial.errors, []);
    assert.deepEqual(partial.config.models.refuter, { host: 'review', model: 'm1' });
    assert.deepEqual(partial.config.models.reviewer, rc.DEFAULTS.models.reviewer);
  });

  test('6b. models: an unknown role names ROLES; a bad host or model falls back to the role default', () => {
    const role = rc.validateReviewSection({ models: { critic: { host: 'review', model: 'm' } } });
    assert.equal(role.errors.length, 1);
    assert.match(role.errors[0], /^review\.models\.critic: unknown role/);
    for (const name of rc.ROLES) assert.ok(role.errors[0].includes(name), name);
    assert.equal(Object.hasOwn(role.config.models, 'critic'), false);

    const host = rc.validateReviewSection({ models: { reviewer: { host: 'Review Box', model: 'm1' } } });
    assert.equal(host.errors.length, 1);
    assert.match(host.errors[0], /^review\.models\.reviewer\.host: /);
    assert.deepEqual(host.config.models.reviewer, { host: 'review', model: 'm1' });

    const model = rc.validateReviewSection({ models: { reviewer: { host: 'ui', model: 'has space' } } });
    assert.equal(model.errors.length, 1);
    assert.match(model.errors[0], /^review\.models\.reviewer\.model: /);
    assert.deepEqual(model.config.models.reviewer, { host: 'ui', model: '' });

    const shape = rc.validateReviewSection({ models: { reviewer: 'm1', triage: { host: 'ui', colour: 'x' } }, });
    assert.equal(shape.errors.length, 2);
    assert.match(shape.errors[0], /^review\.models\.reviewer: must be an object/);
    assert.match(shape.errors[1], /^review\.models\.triage\.colour: unknown key/);

    const notObject = rc.validateReviewSection({ models: ['reviewer'] });
    assert.equal(notObject.errors.length, 1);
    assert.match(notObject.errors[0], /^review\.models: must be an object/);
    assert.deepEqual(notObject.config.models, rc.DEFAULTS.models);
  });

  test('7. targets: an id that is not lower-case kebab is an error at its index and is dropped', () => {
    const { config, errors } = rc.validateReviewSection({ targets: { include: ['ui-web'], exclude: ['Bad Id', 'docs'] } });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^review\.targets\.exclude\.0: /);
    assert.deepEqual(config.targets, { include: ['ui-web'], exclude: ['docs'] });
    const shape = rc.validateReviewSection({ targets: { include: 'ui-web', extra: [] } });
    assert.equal(shape.errors.length, 2);
    assert.ok(shape.errors.some((e) => /^review\.targets\.include: must be an array/.test(e)), shape.errors.join('\n'));
    assert.ok(shape.errors.some((e) => /^review\.targets\.extra: unknown key/.test(e)), shape.errors.join('\n'));
    assert.deepEqual(shape.config.targets, { include: [], exclude: [] });
  });

  test('8. escalation: an unknown trigger names the four; max_hunks is an integer from 1 to 50', () => {
    const { config, errors } = rc.validateReviewSection({
      escalation: { enabled: true, triggers: ['high-severity', 'always'], max_hunks: 5 },
    });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^review\.escalation\.triggers\.1: /);
    for (const name of rc.ESCALATION_TRIGGERS) assert.ok(errors[0].includes(name), name);
    assert.deepEqual(config.escalation, { enabled: true, triggers: ['high-severity'], max_hunks: 5 });

    for (const bad of [0, 51, 1.5, '5']) {
      const r = rc.validateReviewSection({ escalation: { max_hunks: bad } });
      assert.equal(r.errors.length, 1, JSON.stringify(bad));
      assert.match(r.errors[0], /^review\.escalation\.max_hunks: must be an integer from 1 to 50/);
      assert.equal(r.config.escalation.max_hunks, 5);
    }
    assert.equal(rc.validateReviewSection({ escalation: { max_hunks: 50 } }).config.escalation.max_hunks, 50);
    assert.deepEqual(rc.validateReviewSection({ escalation: { triggers: [] } }).config.escalation.triggers, []);
    assert.deepEqual(
      rc.validateReviewSection({ escalation: { triggers: ['disagreement', 'disagreement'] } }).config.escalation.triggers,
      ['disagreement'],
    );
    const notObject = rc.validateReviewSection({ escalation: true });
    assert.match(notObject.errors[0], /^review\.escalation: must be an object/);
    assert.deepEqual(notObject.config.escalation, rc.DEFAULTS.escalation);
  });

  test('9. an unknown key is an error that lists the known ones; a section that is not an object reads as DEFAULTS', () => {
    const { config, errors } = rc.validateReviewSection({ colour: 'red', enabled: true });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^review\.colour: unknown key/);
    for (const key of ['enabled', 'required', 'ignore', 'max_findings', 'models', 'targets', 'escalation']) {
      assert.ok(errors[0].includes(key), key);
    }
    assert.equal(config.enabled, true);
    for (const bad of [null, 'on', 3, ['a']]) {
      const r = rc.validateReviewSection(bad);
      assert.equal(r.errors.length, 1, JSON.stringify(bad));
      assert.match(r.errors[0], /^review: must be an object/);
      assert.deepEqual(r.config, JSON.parse(JSON.stringify(rc.DEFAULTS)));
    }
  });

  test('9b. a key that is not a plain identifier is never echoed', () => {
    const odd = `${PLANTED_KEY} ${'tail '.repeat(20)}`;
    const { errors } = rc.validateReviewSection({ [odd]: 1 });
    assert.equal(errors.length, 1);
    assert.match(errors[0], /unknown key/);
    assert.equal(errors[0].includes(PLANTED_KEY), false);
    const secretOdd = rc.validateReviewSection({ [`${PLANTED_KEY} x_token`]: 1 });
    assert.equal(secretOdd.errors.length, 1);
    assert.match(secretOdd.errors[0], /AOFORGE_LLM_<HOST>_URL/);
    assert.equal(secretOdd.errors[0].includes(PLANTED_KEY), false);
  });
});

describe('endpoints and keys are refused', () => {
  const ENV_NOTE = /AOFORGE_LLM_<HOST>_URL.*AOFORGE_LLM_<HOST>_API_KEY/;

  const CASES = [
    ['review.models.reviewer.url', { models: { reviewer: { url: PLANTED_KEY } } }],
    ['review.models.reviewer.endpoint', { models: { reviewer: { endpoint: PLANTED_KEY } } }],
    ['review.escalation.api_key', { escalation: { api_key: PLANTED_KEY } }],
    ['review.escalation.apiKey', { escalation: { apiKey: PLANTED_KEY } }],
    ['review.token', { token: PLANTED_KEY }],
    ['review.secret', { secret: PLANTED_KEY }],
    ['review.password', { password: PLANTED_KEY }],
    ['review.models.triage.baseUrl', { models: { triage: { baseUrl: PLANTED_KEY } } }],
  ];

  for (const [pathName, section] of CASES) {
    test(`10. ${pathName} -> one error naming the env variables; the value is never echoed or kept`, () => {
      const { config, errors } = rc.validateReviewSection(section);
      assert.equal(errors.length, 1, JSON.stringify(errors));
      assert.ok(errors[0].startsWith(`${pathName}: `), errors[0]);
      assert.match(errors[0], ENV_NOTE);
      assert.equal(errors[0].includes(PLANTED_KEY), false);
      assert.equal(JSON.stringify(config).includes(PLANTED_KEY), false);
      assert.deepEqual(config, JSON.parse(JSON.stringify(rc.DEFAULTS)), 'the dropped key leaves the defaults');
    });
  }

  test('10b. the legitimate keys are not mistaken for secrets (host, max_findings, max_hunks, ui-loop)', () => {
    const section = reviewSection({
      max_findings: 12,
      models: { 'ui-loop': { host: 'ui', model: 'm' } },
      escalation: { max_hunks: 7 },
    });
    assert.deepEqual(rc.validateReviewSection(section).errors, []);
  });

  test('11. a URL-shaped string anywhere is an error at its path; the value is never echoed', () => {
    const model = rc.validateReviewSection({ models: { reviewer: { model: REFUSED_URL } } });
    assert.equal(model.errors.length, 1, JSON.stringify(model.errors));
    assert.ok(model.errors[0].startsWith('review.models.reviewer.model: '), model.errors[0]);
    assert.match(model.errors[0], ENV_NOTE);
    assert.equal(model.config.models.reviewer.model, '');

    const ignore = rc.validateReviewSection({ ignore: ['https://x.test/a', 'dist/**'] });
    assert.equal(ignore.errors.length, 1, JSON.stringify(ignore.errors));
    assert.ok(ignore.errors[0].startsWith('review.ignore.0: '), ignore.errors[0]);
    assert.deepEqual(ignore.config.ignore, ['dist/**']);

    const cap = rc.validateReviewSection({ max_findings: REFUSED_URL });
    assert.equal(cap.errors.length, 1, JSON.stringify(cap.errors));
    assert.equal(cap.config.max_findings, 10);

    const whole = rc.validateReviewSection(REFUSED_URL);
    assert.equal(whole.errors.length, 1);
    assert.ok(whole.errors[0].startsWith('review: '), whole.errors[0]);

    for (const r of [model, ignore, cap, whole]) {
      const text = JSON.stringify(r);
      assert.equal(text.includes('192.0.2.10'), false, text);
      assert.equal(text.includes('x.test'), false, text);
    }
  });

  test('11b. a URL-shaped value inside a role object does not also raise a second error', () => {
    const r = rc.validateReviewSection({ models: { reviewer: { host: REFUSED_URL, model: 'm1' } } });
    assert.equal(r.errors.length, 1, JSON.stringify(r.errors));
    assert.deepEqual(r.config.models.reviewer, { host: 'review', model: 'm1' });
  });
});

describe('endpointEnv and the environment', () => {
  test('12. endpointEnv names the two variables; a host is upper-cased with - mapped to _', () => {
    assert.deepEqual(rc.endpointEnv('review'), { url: 'AOFORGE_LLM_REVIEW_URL', api_key: 'AOFORGE_LLM_REVIEW_API_KEY' });
    assert.deepEqual(rc.endpointEnv('ui'), { url: 'AOFORGE_LLM_UI_URL', api_key: 'AOFORGE_LLM_UI_API_KEY' });
    assert.deepEqual(
      rc.endpointEnv('ui-loop-host'),
      { url: 'AOFORGE_LLM_UI_LOOP_HOST_URL', api_key: 'AOFORGE_LLM_UI_LOOP_HOST_API_KEY' },
    );
    assert.throws(() => rc.endpointEnv('Review Box'), TypeError);
    assert.throws(() => rc.endpointEnv(''), TypeError);
    assert.throws(() => rc.endpointEnv(undefined), TypeError);
  });

  test('12b. the config reads no environment: output is identical with the endpoint variables set', () => {
    const project = projectWithConfig({ review: reviewSection({ enabled: true }) });
    const before = rc.readReviewConfig(project.planningDir);
    const saved = {};
    const names = ['AOFORGE_LLM_REVIEW_URL', 'AOFORGE_LLM_REVIEW_API_KEY', 'AOFORGE_LLM_UI_URL'];
    for (const name of names) saved[name] = process.env[name];
    process.env.AOFORGE_LLM_REVIEW_URL = REFUSED_URL;
    process.env.AOFORGE_LLM_REVIEW_API_KEY = PLANTED_KEY;
    process.env.AOFORGE_LLM_UI_URL = REFUSED_URL;
    try {
      assert.deepEqual(rc.readReviewConfig(project.planningDir), before);
      assert.equal(JSON.stringify(rc.readReviewConfig(project.planningDir)).includes(PLANTED_KEY), false);
    } finally {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  });

  test('12c. the module source never touches the process environment', () => {
    const source = fs.readFileSync(path.join(__dirname, 'config.cjs'), 'utf8');
    assert.equal(/process\s*\.\s*env/.test(source), false);
  });
});

describe('readReviewConfig: the file', () => {
  test('13. an unparseable config.json -> one error `config.json: not valid JSON`, DEFAULTS returned', () => {
    const project = projectWithConfig(`{ "review": { "token": "${PLANTED_KEY}" `);
    const cfg = rc.readReviewConfig(project.planningDir);
    assert.deepEqual(cfg, defaultsPlusErrors(['config.json: not valid JSON']));
    assert.equal(JSON.stringify(cfg).includes(PLANTED_KEY), false);
  });

  test('13b. a config.json that is not an object, or cannot be read, is one error and DEFAULTS', () => {
    assert.deepEqual(
      rc.readReviewConfig(projectWithConfig('[1, 2]').planningDir),
      defaultsPlusErrors(['config.json: not a JSON object']),
    );
    const project = projectWithConfig({});
    const denied = {
      readFileSync() {
        const e = new Error(`EACCES: permission denied, open '${PLANTED_KEY}'`);
        e.code = 'EACCES';
        throw e;
      },
    };
    const cfg = rc.readReviewConfig(project.planningDir, { fsImpl: denied });
    assert.deepEqual(cfg, defaultsPlusErrors(['config.json: cannot be read (EACCES)']));
    assert.equal(JSON.stringify(cfg).includes(PLANTED_KEY), false);
  });

  test('13c. the section is read from config.json and carries its errors', () => {
    const project = projectWithConfig({ mode: 'yolo', review: { enabled: true, max_findings: 0, token: PLANTED_KEY } });
    const cfg = rc.readReviewConfig(project.planningDir);
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.max_findings, 10);
    assert.equal(cfg.errors.length, 2);
    assert.equal(JSON.stringify(cfg).includes(PLANTED_KEY), false);
  });

  test('13d. `review: null` in config.json is an error, not the absent section', () => {
    const cfg = rc.readReviewConfig(projectWithConfig({ review: null }).planningDir);
    assert.equal(cfg.errors.length, 1);
    assert.match(cfg.errors[0], /^review: must be an object/);
  });
});
