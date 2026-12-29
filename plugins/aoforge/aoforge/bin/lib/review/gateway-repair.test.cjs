'use strict';

// Objective 85, TRD 85-03 (GW-03): the repair shim, against hand-written local-model replies.

const test = require('node:test');
const assert = require('node:assert/strict');

const { repairJson, extractToolCall } = require('./gateway-repair.cjs');
const fx = require('./__fixtures__/model-outputs.cjs');

const KEEP = { decision: 'keep', reason: 'real bug', confidence: 0.7 };
const DROP = { decision: 'drop', reason: 'style only', confidence: 0.9 };
const TOOLS = { toolNames: ['click', 'type_text', 'scroll', 'done'] };

// ---- repairJson (cases 1-6) ----

test('1. a clean reply is returned as is, with no steps', () => {
  assert.deepEqual(repairJson(fx.CLEAN), { ok: true, value: KEEP, repaired: false, steps: [] });
});

test('1b. surrounding whitespace is not a repair', () => {
  const r = repairJson(`\n  ${fx.CLEAN}  \n`);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, false);
  assert.deepEqual(r.steps, []);
});

const DAMAGED = [
  ['THINK_PREFIX', fx.THINK_PREFIX, KEEP, ['strip-think']],
  ['ORPHAN_CLOSE_THINK', fx.ORPHAN_CLOSE_THINK, KEEP, ['strip-think']],
  ['FENCED_JSON', fx.FENCED_JSON, DROP, ['strip-fences']],
  ['FENCED_PLAIN', fx.FENCED_PLAIN, DROP, ['strip-fences']],
  ['TWO_FENCES', fx.TWO_FENCES, KEEP, ['strip-fences']],
  ['PROSE_WRAPPED', fx.PROSE_WRAPPED, KEEP, ['extract-object']],
  [
    'TRAILING_COMMAS',
    fx.TRAILING_COMMAS,
    { decision: 'drop', reasons: ['style only', 'naming'], confidence: 0.9 },
    ['trailing-commas'],
  ],
  ['THINK_AND_FENCE', fx.THINK_AND_FENCE, DROP, ['strip-think', 'strip-fences', 'trailing-commas']],
  ['BRACE_IN_STRING', fx.BRACE_IN_STRING, { decision: 'keep', reason: 'use {} here', confidence: 0.6 }, ['extract-object']],
  ['DOUBLE_ENCODED', fx.DOUBLE_ENCODED, KEEP, ['double-encoded']],
];

for (const [name, text, expected, steps] of DAMAGED) {
  test(`2. ${name} is repaired, naming ${steps.join(' > ')}`, () => {
    const r = repairJson(text);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.repaired, true);
    assert.deepEqual(r.value, expected);
    assert.deepEqual(r.steps, steps);
  });
}

test('2b. the result and its steps are frozen', () => {
  const r = repairJson(fx.THINK_PREFIX);
  assert.ok(Object.isFrozen(r));
  assert.ok(Object.isFrozen(r.steps));
  assert.ok(Object.isFrozen(repairJson(fx.NOT_JSON)));
});

test('2c. a step that changes nothing is not listed', () => {
  // The fence body already is the object, so extract-object has nothing to do.
  assert.deepEqual(repairJson(fx.FENCED_PLAIN).steps, ['strip-fences']);
});

test('2d. a fence left open (no closing fence) still yields the object', () => {
  const r = repairJson('```json\n{"decision":"keep","reason":"real bug","confidence":0.7}');
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, KEEP);
  assert.deepEqual(r.steps, ['strip-fences']);
});

test('3. braces and escaped quotes inside a string do not end the object', () => {
  const r = repairJson(fx.BRACE_IN_STRING);
  assert.equal(r.ok, true);
  assert.equal(r.value.reason, 'use {} here');
  assert.equal(r.value.confidence, 0.6);
  const e = repairJson(fx.BRACE_ESCAPED_QUOTE);
  assert.equal(e.ok, true);
  assert.equal(e.value.reason, 'use {} here, not "}"');
});

test('3b. a comma followed by a closing bracket inside a string survives trailing-comma removal', () => {
  const r = repairJson(fx.COMMA_IN_STRING);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { decision: 'keep', reason: 'a,}', note: 'b,]', confidence: 0.5 });
  assert.deepEqual(r.steps, ['trailing-commas']);
});

test('4. a truncated reply is reported as truncated, with the reason it ends inside the object', () => {
  for (const text of [fx.TRUNCATED, fx.TRUNCATED_NESTED]) {
    const r = repairJson(text);
    assert.equal(r.ok, false);
    assert.equal(r.truncated, true);
    assert.match(r.reason, /ends inside the object/);
  }
});

test('4b. a reply that is only a think block is not an object cut off, and is not guessed at', () => {
  const r = repairJson(fx.THINK_ONLY);
  assert.equal(r.ok, false);
  assert.notEqual(r.truncated, true);
  assert.match(r.reason, /only a think block/);
});

test('5. an array or a bare string is not an object', () => {
  for (const text of [fx.TOP_LEVEL_ARRAY, fx.ARRAY_THEN_PROSE, '"just a string"', '42', 'true', 'null']) {
    const r = repairJson(text);
    assert.equal(r.ok, false, text);
    assert.match(r.reason, /not an object/, text);
  }
});

test('5b. text that is not JSON, empty, or not a string is a failure with a reason, never a throw', () => {
  for (const input of [fx.NOT_JSON, fx.BROKEN_OBJECT, fx.EMPTY, '   \n ', null, undefined, 42, {}, []]) {
    let r;
    assert.doesNotThrow(() => {
      r = repairJson(input);
    });
    assert.equal(r.ok, false);
    assert.equal(typeof r.reason, 'string');
    assert.ok(r.reason.length > 0);
  }
  assert.match(repairJson(fx.EMPTY).reason, /empty reply/);
  assert.match(repairJson(null).reason, /empty reply/);
  assert.match(repairJson(fx.NOT_JSON).reason, /no JSON object/);
});

test('6. a reply over 1 MiB is refused, naming the cap', () => {
  const r = repairJson('a'.repeat(1024 * 1024 + 1));
  assert.equal(r.ok, false);
  assert.match(r.reason, /larger than 1 MiB/);
});

test('6b. a reply of exactly 1 MiB is still scanned', () => {
  const pad = ' '.repeat(1024 * 1024 - fx.CLEAN.length);
  const r = repairJson(fx.CLEAN + pad);
  assert.equal(r.ok, true);
});

// ---- extractToolCall (cases 7-12) ----

test('7. a well-formed tool call is read from tool_calls', () => {
  assert.deepEqual(extractToolCall(fx.toolCallOk(), TOOLS), {
    ok: true,
    name: 'click',
    args: { node_id: 'n7' },
    repaired: false,
    source: 'tool_calls',
  });
});

test('8. bad, double-encoded, object and empty arguments', () => {
  const bad = extractToolCall(fx.toolCallBadArgs(), TOOLS);
  assert.equal(bad.ok, true);
  assert.deepEqual(bad.args, { node_id: 'n7' });
  assert.equal(bad.repaired, true);
  assert.equal(bad.source, 'tool_calls');

  const dbl = extractToolCall(fx.toolCallDoubleEncoded(), TOOLS);
  assert.equal(dbl.ok, true);
  assert.deepEqual(dbl.args, { node_id: 'n7' });
  assert.equal(dbl.repaired, true);

  const obj = extractToolCall(fx.toolCallObjectArgs(), TOOLS);
  assert.equal(obj.ok, true);
  assert.deepEqual(obj.args, { node_id: 'n7' });
  assert.equal(obj.repaired, false);

  const empty = extractToolCall(fx.toolCallEmptyArgs(), TOOLS);
  assert.equal(empty.ok, true);
  assert.equal(empty.name, 'done');
  assert.deepEqual(empty.args, {});
  assert.equal(empty.repaired, true);
});

test('8b. arguments the shim cannot repair are malformed, with the reason; a cut-off one says so', () => {
  const bad = extractToolCall(fx.toolCallUnrepairableArgs(), TOOLS);
  assert.equal(bad.ok, false);
  assert.equal(bad.kind, 'malformed');
  assert.match(bad.reason, /click/);

  const cut = extractToolCall(fx.toolCallTruncatedArgs(), TOOLS);
  assert.equal(cut.ok, false);
  assert.equal(cut.kind, 'malformed');
  assert.equal(cut.truncated, true);
  assert.match(cut.reason, /ends inside the object/);
});

test('8c. arguments that are an array are malformed', () => {
  const m = fx.toolCallOk();
  m.tool_calls[0].function.arguments = [1, 2];
  const r = extractToolCall(m, TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'malformed');
});

test('9. an unknown tool name is malformed and the reason names the allowed tools', () => {
  const r = extractToolCall(fx.toolCallUnknownName(), TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'malformed');
  assert.match(r.reason, /teleport/);
  for (const name of TOOLS.toolNames) assert.match(r.reason, new RegExp(name));
});

test('9b. a long tool name is cut to 64 characters in the reason', () => {
  const m = fx.toolCallOk();
  m.tool_calls[0].function.name = 'x'.repeat(200);
  const r = extractToolCall(m, TOOLS);
  assert.equal(r.ok, false);
  assert.ok(r.reason.includes('x'.repeat(64)));
  assert.ok(!r.reason.includes('x'.repeat(65)));
});

test('9c. a call with no function name is malformed', () => {
  const m = fx.toolCallOk();
  delete m.tool_calls[0].function.name;
  const r = extractToolCall(m, TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'malformed');
});

test('10. two tool calls: the first one, with extra_calls 1', () => {
  const r = extractToolCall(fx.toolCallTwo(), TOOLS);
  assert.equal(r.ok, true);
  assert.equal(r.name, 'click');
  assert.deepEqual(r.args, { node_id: 'n7' });
  assert.equal(r.extra_calls, 1);
});

test('11. a <tool_call> block in content, and a bare JSON call in content', () => {
  for (const msg of [fx.toolCallInContent(), fx.toolCallJsonInContent(), fx.toolCallParametersInContent()]) {
    const r = extractToolCall(msg, TOOLS);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.name, 'click');
    assert.deepEqual(r.args, { node_id: 'n7' });
    assert.equal(r.source, 'content');
    assert.equal(r.repaired, true);
  }
});

test('11b. a <tool_call> block naming an unknown tool is malformed', () => {
  const r = extractToolCall(fx.toolCallUnknownInContent(), TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'malformed');
  assert.match(r.reason, /teleport/);
});

test('11c. an empty tool_calls array falls through to content', () => {
  const m = fx.toolCallInContent();
  m.tool_calls = [];
  assert.equal(extractToolCall(m, TOOLS).ok, true);
});

test('12. a plain-text reply with tool_calls null is no_tool_call, never done', () => {
  const r = extractToolCall(fx.plainTextNoTool(), TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'no_tool_call');
  assert.match(r.reason, /plain text with no tool call/);
});

test('12b. a message with neither content nor tool_calls is no_tool_call', () => {
  const r = extractToolCall(fx.emptyMessage(), TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'no_tool_call');
});

test('12c. a content JSON object that is not a tool call is no_tool_call', () => {
  const r = extractToolCall({ role: 'assistant', content: fx.CLEAN, tool_calls: null }, TOOLS);
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'no_tool_call');
});

test('12d. a non-object message is malformed', () => {
  for (const m of [null, undefined, 'click', 42, [fx.toolCallOk()]]) {
    const r = extractToolCall(m, TOOLS);
    assert.equal(r.ok, false);
    assert.equal(r.kind, 'malformed');
  }
});

test('12e. without toolNames any named tool is accepted; with an empty list none is', () => {
  assert.equal(extractToolCall(fx.toolCallUnknownName()).ok, true);
  assert.equal(extractToolCall(fx.toolCallOk(), { toolNames: [] }).ok, false);
});
