'use strict';

// Tests for the pure helpers of lib/runner.cjs (quick 48-11): which failures are recorded, the resume keys of a records file
// (including a killed half line) and the fixture hash that pins a run. No network, no git.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const runner = require('./runner.cjs');

const { describe, it } = test;

describe('isTransport', () => {
  it('is true for a request that never reached a working server', () => {
    assert.equal(runner.isTransport({ ok: false, timedOut: false, error: 'ECONNREFUSED' }), true);
    assert.equal(runner.isTransport({ ok: false, timedOut: false, error: 'fetch failed' }), true);
  });
  it('is false for a success, a timeout and a failure that is the model request is own', () => {
    assert.equal(runner.isTransport({ ok: true }), false);
    assert.equal(runner.isTransport({ ok: false, timedOut: true, error: 'timeout after 120000 ms' }), false);
    for (const error of ['HTTP 400: prompt 0 has 2480 tokens; expected 1-2048', 'ParseError: no answer for question q', 'RangeError: duplicate question name', 'ChatParse: q: not a boolean', 'non-JSON body: <html>']) {
      assert.equal(runner.isTransport({ ok: false, timedOut: false, error }), false, error);
    }
  });
});

describe('recordsFile', () => {
  it('turns a model label into a safe file name', () => {
    assert.equal(path.basename(runner.recordsFile('/d', 'tev1:0.8b')), 'records-tev1_0.8b.jsonl');
    assert.equal(path.basename(runner.recordsFile('/d', 'chat:org/model')), 'records-chat_org_model.jsonl');
  });
});

describe('loadKeys', () => {
  const withFile = (text, fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-decide-runner-'));
    try {
      const file = path.join(dir, 'records-m.jsonl');
      if (text !== null) fs.writeFileSync(file, text);
      return fn(file);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const line = (uc, id, repeat) => `${JSON.stringify({ uc, id, repeat, answers: null })}\n`;

  it('returns the (use case, id, repeat) keys of a records file, and none for a missing file', () => {
    withFile(line('a', 'x', 1) + line('a', 'x', 2) + line('b', 'x', 1), (file) => {
      const keys = runner.loadKeys(file, () => {});
      assert.equal(keys.size, 3);
      assert.ok(keys.has(JSON.stringify(['a', 'x', 2])));
    });
    withFile(null, (file) => assert.equal(runner.loadKeys(file, () => {}).size, 0));
  });
  it('skips a half-written last line with a warning and ends the file with a newline so the next record starts on its own line', () => {
    const warnings = [];
    withFile(line('a', 'x', 1) + '{"uc":"a","id":"y","rep', (file) => {
      const keys = runner.loadKeys(file, (m) => warnings.push(m));
      assert.equal(keys.size, 1);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /skipped 1 unparsable line/);
      assert.ok(fs.readFileSync(file, 'utf8').endsWith('\n'));
    });
  });
  it('rejects a line that parses but is not a record', () => {
    withFile(`${JSON.stringify({ hello: 1 })}\n${line('a', 'x', 1)}`, (file) => {
      assert.equal(runner.loadKeys(file, () => {}).size, 1);
    });
  });
});

describe('fixtureHash', () => {
  const fx = { QUESTIONS: [{ name: 'q', type: 'noul', instructions: 'Is it?', criteria: { false: 'no', true: 'yes' } }] };
  const cases = [{ id: 'a', gold: { q: true } }, { id: 'b', gold: { q: false } }];
  const hash = (cs, states) => runner.fixtureHash(fx, cs, states);

  it('is stable for the same ids, gold, questions and states', () => {
    assert.equal(hash(cases, ['s1', 's2']), hash(cases, ['s1', 's2']));
    assert.match(hash(cases, ['s1', 's2']), /^[0-9a-f]{64}$/);
  });
  it('changes with a gold value, a state or a case id, so a changed fixture cannot resume an old run', () => {
    const base = hash(cases, ['s1', 's2']);
    assert.notEqual(hash([{ id: 'a', gold: { q: false } }, cases[1]], ['s1', 's2']), base);
    assert.notEqual(hash(cases, ['s1', 's2 changed']), base);
    assert.notEqual(hash([{ id: 'a2', gold: { q: true } }, cases[1]], ['s1', 's2']), base);
  });
});
