'use strict';
// Tests for the pure parts of lib/ask.cjs (quick 48-11): the loaded-model check and the cache-reset request. No network.

const test = require('node:test');
const assert = require('node:assert/strict');
const ask = require('./ask.cjs');

test('isLoaded matches a bare name against name:latest and a tagged name exactly', () => {
  const ps = { models: [{ name: 'tev1:latest' }, { name: 'tev1:0.8b' }] };
  assert.equal(ask.isLoaded(ps, 'tev1'), true);
  assert.equal(ask.isLoaded(ps, 'tev1:0.8b'), true);
  assert.equal(ask.isLoaded(ps, 'tev1:2b'), false);
  assert.equal(ask.isLoaded({ models: [{ name: 'tev1:0.8b' }] }, 'tev1'), false, 'tev1:0.8b is not tev1:latest');
});

test('isLoaded is false for an empty, missing or malformed /api/ps answer', () => {
  assert.equal(ask.isLoaded({ models: [] }, 'tev1'), false);
  assert.equal(ask.isLoaded({}, 'tev1'), false);
  assert.equal(ask.isLoaded(null, 'tev1'), false);
  assert.equal(ask.isLoaded({ models: [null, { name: 3 }, {}] }, 'tev1'), false);
});

test('resetRequest is one valid noul question asking the server to unload the model after the answer', () => {
  const body = ask.resetRequest('tev1:0.8b');
  assert.equal(body.model, 'tev1:0.8b');
  assert.equal(body.keep_alive, '0', 'a string: a number 0 would fall back to the default keep-alive');
  assert.deepEqual(Object.keys(body.questions), ['reset']);
  assert.equal(body.questions.reset.type, 'noul');
  assert.ok(body.state.length > 0);
});
