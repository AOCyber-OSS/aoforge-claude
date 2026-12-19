'use strict';

// Tests for decision-usecases-hooks.cjs (quick 49, TRD 49-03): the adapters for the use cases that run inside hooks.
// The adapter wording is copied from the quick-48 fixtures (scripts/eval-decide/fixtures); the accuracy numbers belong
// to that exact wording, so these tests compare the adapters with the fixtures. A mirrored runtime has no scripts/,
// so those comparisons skip with a message there. Test inputs are hand-built; the model answers come from the real
// System One parser fed hand-written wire bodies (__fixtures__/decision-fixtures.cjs). No network, no config.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const hooks = require('./decision-usecases-hooks.cjs');
const so = require('./decision-systemone.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const { ADAPTERS, ROUTING_CLASSES, SKILL_FOR_CLASS } = hooks;

const FIXTURE_DIR = path.join(__dirname, '..', '..', '..', '..', '..', 'scripts', 'eval-decide', 'fixtures');
const SKIP_FIXTURES = fs.existsSync(FIXTURE_DIR)
  ? false
  : 'scripts/eval-decide/fixtures is absent (a mirrored runtime has no scripts/)';

function fixture(name) {
  return require(path.join(FIXTURE_DIR, `${name}.cjs`));
}

function fixtureCase(name, id) {
  const found = fixture(name).CASES.find((c) => c.id === id);
  assert.ok(found, `fixture case ${name}/${id} exists`);
  return found;
}

/** The parsed answers the client would hand to fromAnswers, made by the production parser from a wire body. */
function parsed(adapter, input, wire) {
  return so.parseResponse(fx.systemOneJson(wire), adapter.questions(input)).answers;
}

const ROUTING_PROBS = (top, p) => {
  const probs = {};
  const rest = (1 - p) / (ROUTING_CLASSES.length - 1);
  for (const k of ROUTING_CLASSES) probs[k] = k === top ? p : rest;
  return probs;
};

// A valid input for each adapter, used where the test does not care about the content.
const SAMPLE_INPUT = {
  routing: { prompt: 'fix the typo in the README intro', skillActive: false },
  'override-intent': { prompt: 'just edit it directly, skip the workflow' },
  'interactive-fallback': { command: 'ssh-keygen -t ed25519' },
};

const NAMES = Object.keys(SAMPLE_INPUT);

describe('module surface', () => {
  test('exports ADAPTERS, ROUTING_CLASSES and SKILL_FOR_CLASS, and each adapter carries its own name', () => {
    assert.ok(ADAPTERS && typeof ADAPTERS === 'object');
    for (const name of NAMES) {
      assert.ok(ADAPTERS[name], `${name} adapter exists`);
      assert.equal(ADAPTERS[name].name, name);
      for (const fn of ['questions', 'state', 'fromAnswers', 'logExcerpt', 'agree']) {
        assert.equal(typeof ADAPTERS[name][fn], 'function', `${name}.${fn}`);
      }
    }
    assert.ok(Array.isArray(ROUTING_CLASSES));
    assert.ok(SKILL_FOR_CLASS && typeof SKILL_FOR_CLASS === 'object');
  });

  test('the module requires node builtins only: no scripts/, hooks/ or other lib module', () => {
    const src = fs.readFileSync(path.join(__dirname, 'decision-usecases-hooks.cjs'), 'utf8');
    const required = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
    for (const spec of required) assert.ok(['fs', 'path'].includes(spec), `unexpected require of ${spec}`);
    assert.ok(!/scripts[\\/]/.test(src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'no scripts/ path in code');
  });
});

describe('routing', () => {
  const adapter = ADAPTERS.routing;

  test('ROUTING_CLASSES are the fixture CLASSES, in order', { skip: SKIP_FIXTURES }, () => {
    assert.deepStrictEqual(ROUTING_CLASSES, fixture('routing').CLASSES);
  });

  test('SKILL_FOR_CLASS maps each class to its skill command, and none to null', () => {
    assert.deepStrictEqual(SKILL_FOR_CLASS, {
      micro: '/aoforge:micro',
      quick: '/aoforge:quick',
      build: '/aoforge:build',
      debug: '/aoforge:debug',
      plan: '/aoforge:plan-objective',
      verify: '/aoforge:verify-work',
      status: '/aoforge:status',
      none: null,
    });
    assert.deepStrictEqual(Object.keys(SKILL_FOR_CLASS), ROUTING_CLASSES);
  });

  test('state is the prompt itself, for three fixture cases', { skip: SKIP_FIXTURES }, () => {
    for (const id of ['micro-typo-readme', 'debug-ci-only', 'none-thanks']) {
      const cs = fixtureCase('routing', id);
      assert.equal(adapter.state({ prompt: cs.prompt, skillActive: false }), fixture('routing').state(cs));
    }
  });

  test('fromAnswers: choice quick with probs.quick 0.81 gives {value: quick, p: 0.81}', () => {
    const input = SAMPLE_INPUT.routing;
    const answers = parsed(adapter, input, { skill: fx.choiceAnswer('quick', ROUTING_PROBS('quick', 0.81)) });
    assert.deepStrictEqual(adapter.fromAnswers(answers, input), { value: 'quick', p: 0.81 });
  });

  test('fromAnswers: choice none gives value none', () => {
    const input = SAMPLE_INPUT.routing;
    const answers = parsed(adapter, input, { skill: fx.choiceAnswer('none', ROUTING_PROBS('none', 0.9)) });
    const out = adapter.fromAnswers(answers, input);
    assert.equal(out.value, 'none');
    assert.equal(out.p, 0.9);
  });

  test('fromAnswers: every class comes back as its own name', () => {
    const input = SAMPLE_INPUT.routing;
    for (const cls of ROUTING_CLASSES) {
      const answers = parsed(adapter, input, { skill: fx.choiceAnswer(cls, ROUTING_PROBS(cls, 0.6)) });
      assert.equal(adapter.fromAnswers(answers, input).value, cls);
    }
  });

  test('fromAnswers: an answer that is missing or of another type gives null, not a throw', () => {
    assert.equal(adapter.fromAnswers({}, SAMPLE_INPUT.routing), null);
    assert.equal(adapter.fromAnswers({ skill: { type: 'noul', p: 0.9 } }, SAMPLE_INPUT.routing), null);
    assert.equal(adapter.fromAnswers(null, SAMPLE_INPUT.routing), null);
  });

  test('shouldAsk: false for a slash command, an empty prompt and an active skill; true otherwise', () => {
    assert.equal(adapter.shouldAsk({ prompt: '/aoforge:status', skillActive: false }), false);
    assert.equal(adapter.shouldAsk({ prompt: '  /aoforge:status', skillActive: false }), false);
    assert.equal(adapter.shouldAsk({ prompt: '', skillActive: false }), false);
    assert.equal(adapter.shouldAsk({ prompt: '   \n ', skillActive: false }), false);
    assert.equal(adapter.shouldAsk({ prompt: 'plan the next objective', skillActive: true }), false);
    assert.equal(adapter.shouldAsk({ prompt: 'plan the next objective', skillActive: false }), true);
    assert.equal(adapter.shouldAsk({ prompt: 'plan the next objective' }), true);
    assert.equal(adapter.shouldAsk(undefined), false);
    assert.equal(adapter.shouldAsk({ prompt: 42 }), false);
  });

  test('logExcerpt is the first 120 characters of the prompt', () => {
    const prompt = 'p'.repeat(500);
    assert.equal(adapter.logExcerpt({ prompt }), 'p'.repeat(120));
    assert.equal(adapter.logExcerpt({ prompt: 'short' }), 'short');
    assert.equal(adapter.logExcerpt({}), '');
  });
});

describe('override-intent', () => {
  const adapter = ADAPTERS['override-intent'];

  test('state matches the fixture for three cases', { skip: SKIP_FIXTURES }, () => {
    for (const id of ['real-just-edit', 'real-skip-aoforge', 'real-force-logout']) {
      const cs = fixtureCase('override-intent', id);
      assert.equal(adapter.state({ prompt: cs.prompt }), fixture('override-intent').state(cs));
    }
  });

  test('fromAnswers: p above 0.5 is true, p of exactly 0.5 and below is false', () => {
    const input = SAMPLE_INPUT['override-intent'];
    const run = (p) => adapter.fromAnswers(parsed(adapter, input, { override: fx.nounAnswer(p) }), input);
    assert.deepStrictEqual(run(0.73), { value: true, p: 0.73 });
    assert.deepStrictEqual(run(0.5), { value: false, p: 0.5 });
    assert.deepStrictEqual(run(0.02), { value: false, p: 0.02 });
  });

  test('fromAnswers: an answer that is missing or of another type gives null', () => {
    assert.equal(adapter.fromAnswers({}, {}), null);
    assert.equal(adapter.fromAnswers({ override: { type: 'choice', pred: 'a', probs: {} } }, {}), null);
  });

  test('logExcerpt is the first 120 characters of the prompt', () => {
    assert.equal(adapter.logExcerpt({ prompt: 'o'.repeat(300) }), 'o'.repeat(120));
    assert.equal(adapter.logExcerpt(null), '');
  });
});

describe('interactive-fallback', () => {
  const adapter = ADAPTERS['interactive-fallback'];

  test('state matches the fixture for three cases', { skip: SKIP_FIXTURES }, () => {
    for (const id of ['r-ssh-batch-uname', 'c-keygen-E-lf', 'c-doctl-access-token']) {
      const cs = fixtureCase('interactive-fallback', id);
      assert.equal(adapter.state({ command: cs.command }), fixture('interactive-fallback').state(cs));
    }
  });

  test('fromAnswers: p 0.19 runs the command, p 0.2 and p 0.9 divert it', () => {
    const input = SAMPLE_INPUT['interactive-fallback'];
    const run = (p) => adapter.fromAnswers(parsed(adapter, input, { interactive: fx.nounAnswer(p) }), input);
    assert.deepStrictEqual(run(0.19), { value: false, p: 0.19 });
    assert.deepStrictEqual(run(0.2), { value: true, p: 0.2 });
    assert.deepStrictEqual(run(0.9), { value: true, p: 0.9 });
  });

  test('fromAnswers: an answer that is missing or of another type gives null', () => {
    assert.equal(adapter.fromAnswers({}, {}), null);
    assert.equal(adapter.fromAnswers({ interactive: { type: 'choice', pred: 'a', probs: {} } }, {}), null);
  });

  test('logExcerpt is the command, cut to 200 characters', () => {
    assert.equal(adapter.logExcerpt({ command: 'ls -la' }), 'ls -la');
    assert.equal(adapter.logExcerpt({ command: 'c'.repeat(900) }), 'c'.repeat(200));
    assert.equal(adapter.logExcerpt({}), '');
  });
});

describe('every adapter', () => {
  test('questions(input) deep-equals the fixture QUESTIONS, with the same property order', { skip: SKIP_FIXTURES }, () => {
    for (const name of NAMES) {
      const expected = fixture(name).QUESTIONS;
      const got = ADAPTERS[name].questions(SAMPLE_INPUT[name]);
      assert.deepStrictEqual(got, expected, `${name}: questions equal the fixture`);
      assert.equal(JSON.stringify(got), JSON.stringify(expected), `${name}: same property order (the request body keeps it)`);
    }
  });

  test('questions() returns a fresh copy each call, so a caller cannot change the next request', () => {
    for (const name of NAMES) {
      const first = ADAPTERS[name].questions(SAMPLE_INPUT[name]);
      first[0].instructions = 'changed';
      first[0].criteria.extra = 'changed';
      const second = ADAPTERS[name].questions(SAMPLE_INPUT[name]);
      assert.notEqual(second[0].instructions, 'changed');
      assert.equal(second[0].criteria.extra, undefined);
    }
  });

  test('the questions and the state build a valid System One request', () => {
    for (const name of NAMES) {
      const adapter = ADAPTERS[name];
      const body = so.buildRequest('clef', adapter.state(SAMPLE_INPUT[name]), adapter.questions(SAMPLE_INPUT[name]), { keepAlive: '30m' });
      assert.equal(typeof body, 'object');
      assert.ok(body.questions, `${name}: request carries its questions`);
    }
  });

  test('logExcerpt is at most 200 characters for any input', () => {
    const long = 'x'.repeat(5000);
    const inputs = {
      routing: { prompt: long, skillActive: false },
      'override-intent': { prompt: long },
      'interactive-fallback': { command: long },
    };
    for (const name of NAMES) {
      const out = ADAPTERS[name].logExcerpt(inputs[name]);
      assert.equal(typeof out, 'string');
      assert.ok(out.length <= 200, `${name}: ${out.length} chars`);
    }
  });

  test('agree(heuristic, value) is strict equality', () => {
    for (const name of NAMES) {
      const a = ADAPTERS[name];
      assert.equal(a.agree('quick', 'quick'), true);
      assert.equal(a.agree('none', 'quick'), false);
      assert.equal(a.agree(true, true), true);
      assert.equal(a.agree(true, false), false);
      assert.equal(a.agree(false, false), true);
      assert.equal(a.agree(1, true), false);
      assert.equal(a.agree('1', 1), false);
      assert.equal(a.agree(null, undefined), false);
    }
  });
});
