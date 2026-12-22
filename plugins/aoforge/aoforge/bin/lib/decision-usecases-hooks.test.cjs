'use strict';

// Tests for decision-usecases-hooks.cjs (quick 49, TRD 49-03): the adapters for the use cases that run inside hooks.
// The adapter wording is copied from the quick-48 fixtures (scripts/eval-decide/fixtures); the accuracy numbers belong
// to that exact wording, so these tests compare the adapters with the fixtures. A mirrored runtime has no scripts/,
// so those comparisons skip with a message there. Test inputs are hand-built; the model answers come from the real
// System One parser fed hand-written wire bodies (__fixtures__/decision-fixtures.cjs). No network, no config.

const { describe, test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const hooks = require('./decision-usecases-hooks.cjs');
const so = require('./decision-systemone.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const { ADAPTERS, ROUTING_CLASSES, SKILL_FOR_CLASS, readTranscriptWindow } = hooks;

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});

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
  'auto-continue': { message: 'All three call sites use the new helper.\n\nRunning the full test suite.', backgroundRunning: false },
  'no-progress': {
    calls: [
      { tool: 'Bash', args: { command: 'npm test' }, result: 'FAIL 3 tests' },
      { tool: 'Bash', args: { command: 'npm test' }, result: 'FAIL 3 tests' },
      { tool: 'Bash', args: { command: 'npm test' }, result: 'FAIL 3 tests' },
    ],
  },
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
    assert.equal(typeof readTranscriptWindow, 'function');
    assert.deepStrictEqual(Object.keys(ADAPTERS).sort(), NAMES.slice().sort());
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

describe('auto-continue', () => {
  const adapter = ADAPTERS['auto-continue'];
  const para = (i) => `paragraph ${String(i).padStart(2, '0')} ${'abcdefghij'.repeat(9)}`; // 103 characters
  const paragraphs = (n) => Array.from({ length: n }, (_, i) => para(i)).join('\n\n');

  test('state matches the fixture, with and without a background task running', { skip: SKIP_FIXTURES }, () => {
    for (const id of ['ann-run-suite', 'ann-next-comma', 'real-wait-ci-run']) {
      const cs = fixtureCase('auto-continue', id);
      const out = adapter.state({ message: cs.message, backgroundRunning: Boolean(cs.background_running) });
      assert.equal(out, fixture('auto-continue').state(cs), id);
    }
    assert.equal(fixtureCase('auto-continue', 'real-wait-ci-run').background_running, true);
    assert.equal(fixtureCase('auto-continue', 'ann-run-suite').background_running, undefined);
  });

  test('state names the background tasks line only when one is running', () => {
    assert.equal(adapter.state({ message: 'done', backgroundRunning: false }), "Assistant's final message (last paragraphs):\ndone");
    assert.equal(
      adapter.state({ message: 'done', backgroundRunning: true }),
      "Assistant's final message (last paragraphs):\ndone\nBackground tasks still running: yes",
    );
  });

  test('fromAnswers: p above 0.5 is true (block), 0.5 and below is false (allow the stop)', () => {
    const input = SAMPLE_INPUT['auto-continue'];
    const run = (p) => adapter.fromAnswers(parsed(adapter, input, { continue: fx.nounAnswer(p) }), input);
    assert.deepStrictEqual(run(0.73), { value: true, p: 0.73 });
    assert.deepStrictEqual(run(0.5), { value: false, p: 0.5 });
    assert.deepStrictEqual(run(0.02), { value: false, p: 0.02 });
    assert.equal(adapter.fromAnswers({}, input), null);
  });

  test('prepare: a 3,000-character message keeps only the last paragraphs, at most 1200 characters, from a paragraph start', () => {
    const message = paragraphs(30);
    assert.ok(message.length > 3000);
    const out = adapter.prepare({ message, backgroundRunning: false });
    assert.ok(out.message.length <= 1200, `${out.message.length} chars`);
    assert.ok(out.message.length >= 1200 - 105, 'drops at most the one partial paragraph at the cut');
    assert.ok(message.endsWith(out.message), 'a suffix of the message');
    assert.equal(message.slice(message.length - out.message.length - 2, message.length - out.message.length), '\n\n', 'starts right after a paragraph break');
    assert.ok(out.message.startsWith('paragraph '), 'the first kept paragraph is whole');
    assert.ok(out.message.endsWith(para(29)));
    assert.equal(out.backgroundRunning, false);
  });

  test('prepare: a message without a paragraph break keeps its last 1200 characters', () => {
    const flat = 'a'.repeat(3000);
    assert.equal(adapter.prepare({ message: flat }).message, 'a'.repeat(1200));
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'); // single newlines only
    assert.equal(adapter.prepare({ message: lines }).message, lines.slice(-1200).trim());
  });

  test('prepare: a paragraph break written as a blank line with spaces still counts', () => {
    const message = `${'x'.repeat(1500)}\n \nfinal paragraph here`;
    assert.equal(adapter.prepare({ message }).message, 'final paragraph here');
  });

  test('prepare: a message of at most 1200 characters is kept whole, trimmed', () => {
    const message = `  ${para(1)}\n\n${para(2)}\n\n  `;
    assert.equal(adapter.prepare({ message }).message, `${para(1)}\n\n${para(2)}`);
    const exact = `${'b'.repeat(598)}\n\n${'c'.repeat(600)}`;
    assert.equal(exact.length, 1200);
    assert.equal(adapter.prepare({ message: exact }).message, exact);
  });

  test('prepare: reads last_assistant_message too, coerces backgroundRunning and survives a non-string message', () => {
    assert.deepStrictEqual(adapter.prepare({ last_assistant_message: 'ok', backgroundRunning: 1 }), { message: 'ok', backgroundRunning: true });
    assert.deepStrictEqual(adapter.prepare({ message: 42 }), { message: '', backgroundRunning: false });
    assert.deepStrictEqual(adapter.prepare(undefined), { message: '', backgroundRunning: false });
  });

  test('shouldAsk: false for an empty message, true otherwise (a background task is told to the model, not skipped here)', () => {
    assert.equal(adapter.shouldAsk({ message: '', backgroundRunning: false }), false);
    assert.equal(adapter.shouldAsk({ message: '  \n ', backgroundRunning: false }), false);
    assert.equal(adapter.shouldAsk({ message: 'Running the suite.', backgroundRunning: false }), true);
    assert.equal(adapter.shouldAsk({ message: 'Running the suite.', backgroundRunning: true }), true);
    assert.equal(adapter.shouldAsk(undefined), false);
  });

  test('logExcerpt is the last 120 characters of the message', () => {
    assert.equal(adapter.logExcerpt({ message: `${'m'.repeat(500)}END` }), `${'m'.repeat(117)}END`);
    assert.equal(adapter.logExcerpt({ message: 'short' }), 'short');
    assert.equal(adapter.logExcerpt({}), '');
  });
});

// ── a hand-built transcript ───────────────────────────────────────────────────────────────────────────────────────

/** The assistant tool_use line and the user tool_result line of one finished call. `content` is stored as given. */
function toolPair(id, name, input, content, extra = {}) {
  return [
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }),
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
      toolUseResult: { stdout: 'structured', ...extra },
    }),
  ];
}

/** A call whose result never arrived: only the assistant tool_use line. */
function toolUseOnly(id, name, input) {
  return JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
}

const NOISE = {
  system: JSON.stringify({ type: 'system', subtype: 'init', cwd: 'project' }),
  text: JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Looking at the failing test now.' }] } }),
  userText: JSON.stringify({ type: 'user', message: { role: 'user', content: 'please continue' } }),
  malformed: '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"x"',
  blank: '',
};

function writeTranscript(lines, name = 'session.jsonl') {
  const dir = fx.makeTempDir('decision-transcript-');
  made.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

describe('readTranscriptWindow', () => {
  test('returns the finished calls in order, with intact args and results flattened and cut to 160 characters', () => {
    const longResult = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' \n ');
    const lines = [
      NOISE.system,
      ...toolPair('t1', 'Read', { file_path: 'src/a.js', offset: 10 }, 'first  line\n  second\tline'),
      NOISE.text,
      NOISE.malformed,
      toolUseOnly('t-lost', 'Bash', { command: 'sleep 1' }), // no result: dropped
      ...toolPair('t2', 'Bash', { command: 'npm test', env: { CI: '1' } }, [{ type: 'text', text: 'ok 1' }, { type: 'text', text: 'ok 2' }]),
      NOISE.blank,
      NOISE.userText,
      ...toolPair('t3', 'Grep', { pattern: 'foo', path: ['a', 'b'] }, longResult),
      ...toolPair('t4', 'Task', { prompt: 'x' }, { stdout: 'a', code: 0 }),
      ...toolPair('t5', 'Edit', { file_path: 'b.js', old_string: 'a', new_string: 'b' }, 'short'),
    ];
    const calls = readTranscriptWindow(writeTranscript(lines), { max: 8 });
    assert.deepStrictEqual(calls.map((c) => c.tool), ['Read', 'Bash', 'Grep', 'Task', 'Edit']);
    assert.deepStrictEqual(calls[0].args, { file_path: 'src/a.js', offset: 10 });
    assert.deepStrictEqual(calls[1].args, { command: 'npm test', env: { CI: '1' } });
    assert.deepStrictEqual(calls[2].args, { pattern: 'foo', path: ['a', 'b'] });
    assert.equal(calls[0].result, 'first line second line');
    assert.equal(calls[1].result, 'ok 1 ok 2');
    assert.equal(calls[2].result.length, 160);
    assert.ok(calls[2].result.endsWith('…'));
    assert.ok(calls[2].result.startsWith('word0 word1 word2'));
    assert.ok(!/\s{2}|\n|\t/.test(calls[2].result), 'whitespace is collapsed to single spaces');
    assert.equal(calls[3].result, '{"stdout":"a","code":0}');
    assert.equal(calls[4].result, 'short');
    for (const c of calls) assert.deepStrictEqual(Object.keys(c).sort(), ['args', 'result', 'tool']);
  });

  test('a result of exactly 160 characters is not cut, and 161 is cut to 160 with an ellipsis', () => {
    const lines = [...toolPair('a', 'Bash', {}, 'r'.repeat(160)), ...toolPair('b', 'Bash', {}, 'r'.repeat(161))];
    const calls = readTranscriptWindow(writeTranscript(lines));
    assert.equal(calls[0].result, 'r'.repeat(160));
    assert.equal(calls[1].result, `${'r'.repeat(159)}…`);
  });

  test('keeps only the last max calls (default 8)', () => {
    const lines = [];
    for (let i = 0; i < 12; i += 1) lines.push(...toolPair(`id${i}`, 'Bash', { command: `cmd ${i}` }, `out ${i}`));
    const file = writeTranscript(lines);
    assert.deepStrictEqual(readTranscriptWindow(file).map((c) => c.args.command), ['cmd 4', 'cmd 5', 'cmd 6', 'cmd 7', 'cmd 8', 'cmd 9', 'cmd 10', 'cmd 11']);
    assert.deepStrictEqual(readTranscriptWindow(file, { max: 3 }).map((c) => c.args.command), ['cmd 9', 'cmd 10', 'cmd 11']);
    assert.deepStrictEqual(readTranscriptWindow(file, { max: 0 }), []);
  });

  test('a result with no text and an error result both come back as strings', () => {
    const lines = [
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e1', name: 'Bash', input: { command: 'false' } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e1', content: 'exit 1: boom', is_error: true }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e2', name: 'Bash', input: { command: 'true' } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e2' }] } }),
    ];
    const calls = readTranscriptWindow(writeTranscript(lines));
    assert.deepStrictEqual(calls.map((c) => c.result), ['exit 1: boom', '']);
  });

  test('reads only the tail: a call in the first part of a 400 KiB transcript is absent, and a partial first line is survived', () => {
    const pad = 'z'.repeat(1000);
    const lines = [];
    let bytes = 0;
    const add = (pairLines) => {
      for (const l of pairLines) {
        lines.push(l);
        bytes += Buffer.byteLength(l) + 1;
      }
    };
    let n = 0;
    const addPair = (tool) => {
      const k = n;
      n += 1;
      add(toolPair(`${tool}-${k}`, tool, { n: k }, 'ok', { pad }));
    };
    while (bytes < 100 * 1024) addPair('FirstTool');
    while (bytes < 400 * 1024) addPair('LateTool');
    const file = writeTranscript(lines);
    assert.ok(fs.statSync(file).size >= 400 * 1024);

    const readSync = mock.method(fs, 'readSync');
    let calls;
    let bytesRead;
    try {
      calls = readTranscriptWindow(file, { max: 100000 });
      bytesRead = readSync.mock.calls.reduce((sum, c) => sum + c.result, 0);
    } finally {
      readSync.mock.restore();
    }
    assert.ok(bytesRead > 0 && bytesRead <= 262144, `read ${bytesRead} bytes`);
    assert.ok(calls.length > 100, 'the tail still holds many calls');
    assert.ok(calls.every((c) => c.tool === 'LateTool'), 'nothing from the first 100 KiB');
    assert.ok(calls.length < n, 'not the whole file');
    assert.deepStrictEqual(calls.slice(-2).map((c) => c.args.n), [n - 2, n - 1]);
  });

  test('a cut inside the first line drops that partial line: its result then has no call, and the rest is parsed', () => {
    const pair1 = toolPair('p1', 'Read', { file_path: 'one' }, 'one');
    const pair2 = toolPair('p2', 'Read', { file_path: 'two' }, 'two');
    const file = writeTranscript([...pair1, ...pair2]);
    const total = fs.statSync(file).size;
    const full = readTranscriptWindow(file, { max: 8 });
    assert.deepStrictEqual(full.map((c) => c.args.file_path), ['one', 'two']);
    // the tail starts 12 bytes into the p1 tool_use line
    const calls = readTranscriptWindow(file, { max: 8, tailBytes: total - 12 });
    assert.deepStrictEqual(calls.map((c) => c.args.file_path), ['two']);
  });

  test('a missing file, a directory, garbage and a non-string path give [] without throwing', () => {
    const dir = fx.makeTempDir('decision-transcript-');
    made.push(dir);
    assert.deepStrictEqual(readTranscriptWindow(path.join(dir, 'missing.jsonl')), []);
    assert.deepStrictEqual(readTranscriptWindow(dir), []);
    const garbage = path.join(dir, 'garbage.jsonl');
    fs.writeFileSync(garbage, Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x7b, 0x7d, 0x0a, 0x80, 0x81, 0x0a, 0x5b, 0x5d]));
    assert.deepStrictEqual(readTranscriptWindow(garbage), []);
    const text = path.join(dir, 'text.jsonl');
    fs.writeFileSync(text, 'not json\n[1,2,3]\n"a string"\nnull\n{"type":"assistant","message":null}\n');
    assert.deepStrictEqual(readTranscriptWindow(text), []);
    const empty = path.join(dir, 'empty.jsonl');
    fs.writeFileSync(empty, '');
    assert.deepStrictEqual(readTranscriptWindow(empty), []);
    for (const bad of [undefined, null, 42, {}, '']) assert.deepStrictEqual(readTranscriptWindow(bad), []);
  });
});

describe('no-progress', () => {
  const adapter = ADAPTERS['no-progress'];
  const bash = (command, result = 'ok') => ({ tool: 'Bash', args: { command }, result });

  test('state on a hand-built window equals the fixture state for the same calls', { skip: SKIP_FIXTURES }, () => {
    const calls = [
      bash('npm test -- --grep a', 'FAIL a'),
      bash('npm test -- --grep a | tail', 'FAIL a'),
      { tool: 'Read', args: { file_path: 'x'.repeat(300) }, result: 'content' },
      bash('npm test', 'ok'),
    ];
    assert.equal(adapter.state({ calls }), fixture('no-progress').state({ calls }));
    assert.ok(adapter.state({ calls }).includes('1. Bash {"command":"npm test -- --grep a"} -> FAIL a'));
  });

  test('state equals the fixture state for real fixture windows, including one with args over 200 characters', { skip: SKIP_FIXTURES }, () => {
    const cases = fixture('no-progress').CASES;
    const long = cases.find((c) => c.calls.some((k) => JSON.stringify(k.args).length > 200));
    assert.ok(long, 'a fixture window with a long args object exists');
    for (const cs of [cases[0], cases[cases.length - 1], long]) {
      assert.equal(adapter.state({ calls: cs.calls }), fixture('no-progress').state(cs), cs.id);
    }
  });

  test('fromAnswers: p above 0.5 is true (stuck), 0.5 and below is false', () => {
    const input = SAMPLE_INPUT['no-progress'];
    const run = (p) => adapter.fromAnswers(parsed(adapter, input, { stuck: fx.nounAnswer(p) }), input);
    assert.deepStrictEqual(run(0.73), { value: true, p: 0.73 });
    assert.deepStrictEqual(run(0.5), { value: false, p: 0.5 });
    assert.deepStrictEqual(run(0.02), { value: false, p: 0.02 });
    assert.equal(adapter.fromAnswers({}, input), null);
  });

  test('prepare: at most 7 completed calls from the transcript, then the current call marked (about to run)', () => {
    const lines = [];
    for (let i = 0; i < 9; i += 1) lines.push(...toolPair(`c${i}`, 'Bash', { command: `cmd ${i}` }, `out ${i}`));
    const file = writeTranscript(lines);
    const out = adapter.prepare({ transcriptPath: file, current: { tool: 'Bash', args: { command: 'cmd 9' } } });
    assert.deepStrictEqual(Object.keys(out), ['calls']);
    assert.equal(out.calls.length, 8);
    assert.deepStrictEqual(out.calls.slice(0, 7).map((c) => c.args.command), ['cmd 2', 'cmd 3', 'cmd 4', 'cmd 5', 'cmd 6', 'cmd 7', 'cmd 8']);
    assert.deepStrictEqual(out.calls[7], { tool: 'Bash', args: { command: 'cmd 9' }, result: '(about to run)' });
    const stateText = adapter.state(out);
    assert.ok(stateText.endsWith('8. Bash {"command":"cmd 9"} -> (about to run)'));
  });

  test('prepare: the current call is not counted twice when its tool_use is already in the transcript', () => {
    const lines = [
      ...toolPair('d1', 'Bash', { command: 'a' }, 'one'),
      ...toolPair('d2', 'Bash', { command: 'b' }, 'two'),
      toolUseOnly('d3', 'Bash', { command: 'c' }),
    ];
    const out = adapter.prepare({ transcriptPath: writeTranscript(lines), current: { tool: 'Bash', args: { command: 'c' } } });
    assert.deepStrictEqual(out.calls.map((c) => c.args.command), ['a', 'b', 'c']);
    assert.equal(out.calls[2].result, '(about to run)');
  });

  test('prepare: a missing transcript or a missing current call still gives a window, and nothing throws', () => {
    const missing = path.join(fx.makeTempDir('decision-transcript-'), 'nope.jsonl');
    made.push(path.dirname(missing));
    assert.deepStrictEqual(adapter.prepare({ transcriptPath: missing, current: { tool: 'Bash', args: {} } }).calls.map((c) => c.result), ['(about to run)']);
    assert.deepStrictEqual(adapter.prepare({ transcriptPath: missing }).calls, []);
    assert.deepStrictEqual(adapter.prepare(undefined).calls, []);
    const file = writeTranscript(toolPair('k1', 'Read', { file_path: 'a' }, 'x'));
    assert.deepStrictEqual(adapter.prepare({ transcriptPath: file }).calls.map((c) => c.tool), ['Read']);
    assert.deepStrictEqual(adapter.prepare({ transcriptPath: file, current: { args: {} } }).calls.map((c) => c.tool), ['Read']);
  });

  test('shouldAsk: false with fewer than 3 calls in total (current included), true from 3', () => {
    const file = writeTranscript([...toolPair('s1', 'Bash', { command: 'a' }, 'x'), ...toolPair('s2', 'Bash', { command: 'b' }, 'y')]);
    const two = adapter.prepare({ transcriptPath: file });
    assert.equal(adapter.shouldAsk(two), false);
    const one = adapter.prepare({ transcriptPath: file, current: { tool: 'Bash', args: { command: 'c' } } });
    assert.equal(one.calls.length, 3);
    assert.equal(adapter.shouldAsk(one), true);
    assert.equal(adapter.shouldAsk({ calls: [] }), false);
    assert.equal(adapter.shouldAsk(undefined), false);
    assert.equal(adapter.shouldAsk({ calls: 'x' }), false);
  });

  test('logExcerpt names the tools only, joined with a comma, never the arguments or results', () => {
    const input = {
      calls: [
        { tool: 'Read', args: { file_path: 'SECRET-ARG-VALUE' }, result: 'SECRET-RESULT' },
        { tool: 'Bash', args: { command: 'SECRET-COMMAND' }, result: 'x' },
        { tool: 'Bash', args: { command: 'SECRET-COMMAND' }, result: '(about to run)' },
      ],
    };
    assert.equal(adapter.logExcerpt(input), 'Read,Bash,Bash');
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
      'auto-continue': { message: long, backgroundRunning: false },
      'no-progress': { calls: Array.from({ length: 8 }, () => ({ tool: 'T'.repeat(60), args: { a: long }, result: long })) },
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
