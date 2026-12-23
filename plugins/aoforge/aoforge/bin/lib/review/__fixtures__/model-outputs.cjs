'use strict';

// Objective 85, TRD 85-03 (GW-03): hand-written replies of the kinds a small local model produces, for the repair shim
// (gateway-repair.test.cjs). Every value is a literal written by hand, not captured or generated. Model, tool and node
// names are neutral: `click`, `type_text`, `scroll`, `done`, `n7`.
//
// Raw replies are strings. Tool-call messages are builders, so each test gets a fresh object it may mutate.
// The verdict a clean reply carries is { decision: 'keep', reason: 'real bug', confidence: 0.7 }; the damaged copies
// that name a different verdict say { decision: 'drop', reason: 'style only', confidence: 0.9 } in a comment below.

// The undamaged reply: a plain JSON object.
const CLEAN = '{"decision":"keep","reason":"real bug","confidence":0.7}';

// A reasoning block, then the object. Verdict: keep / real bug / 0.7.
const THINK_PREFIX = '<think>The hunk adds a null check...</think>\n{"decision":"keep","reason":"real bug","confidence":0.7}';

// The closing tag only: some chat templates open the think block themselves. Verdict: keep / real bug / 0.7.
const ORPHAN_CLOSE_THINK =
  'Let me reason about the hunk first. It adds a null check.\n</think>\n{"decision":"keep","reason":"real bug","confidence":0.7}';

// The reply was cut off while the model was still thinking: no answer at all.
const THINK_ONLY = '<think>I am still working out what the hunk does and';

// Prose, then a fenced block tagged json. Verdict: drop / style only / 0.9.
const FENCED_JSON =
  'Here is my verdict:\n```json\n{"decision": "drop", "reason": "style only", "confidence": 0.9}\n```\nHope that helps.';

// A fence with no language tag. Verdict: drop / style only / 0.9.
const FENCED_PLAIN = '```\n{"decision": "drop", "reason": "style only", "confidence": 0.9}\n```';

// A code sample fenced first, then the verdict fenced. The shim must pick the fence that holds the object.
const TWO_FENCES =
  'The change looks like:\n```diff\n- if (x) {\n+ if (x != null) {\n```\nVerdict:\n```json\n{"decision":"keep","reason":"real bug","confidence":0.7}\n```';

// The object sits inside a sentence. Verdict: keep / real bug / 0.7.
const PROSE_WRAPPED =
  'After reading the hunk my verdict is {"decision":"keep","reason":"real bug","confidence":0.7} and I am fairly sure.';

// A trailing comma in an object and in an array. Verdict: drop, reasons [style only, naming], 0.9.
const TRAILING_COMMAS = '{"decision":"drop","reasons":["style only","naming",],"confidence":0.9,}';

// Think block, prose, a fence and a trailing comma all at once. Verdict: drop / style only / 0.9.
const THINK_AND_FENCE =
  '<think>The hunk adds a null check...</think>\n\nHere is my verdict:\n```json\n{"decision": "drop", "reason": "style only", "confidence": 0.9,}\n```';

// Braces inside a JSON string, with prose after the object. reason === 'use {} here'.
const BRACE_IN_STRING = 'Verdict: {"decision":"keep","reason":"use {} here","confidence":0.6} That is all.';

// A brace and an escaped quote inside a string. reason === 'use {} here, not "}"'.
const BRACE_ESCAPED_QUOTE =
  'Verdict: {"decision":"keep","reason":"use {} here, not \\"}\\"","confidence":0.6} That is all.';

// A comma that belongs to a string must survive trailing-comma removal. reason === 'a,}' and 'b,]'.
const COMMA_IN_STRING = '{"decision":"keep","reason":"a,}","note":"b,]","confidence":0.5,}';

// The reply stops in the middle of a string, so the object is never closed.
const TRUNCATED = '{"decision":"keep","reason":"the null check is missing in the';

// The reply stops after a nested object opened.
const TRUNCATED_NESTED = '{"decision":"keep","findings":[{"line":12,"note":"unchecked';

// Valid JSON, but an array and not an object.
const TOP_LEVEL_ARRAY = '[{"decision":"keep"},{"decision":"drop"}]';

// An array with prose after it: the reply opens with an array, so there is no object to take.
const ARRAY_THEN_PROSE = '[{"decision":"keep"}] I hope that is what you wanted.';

// The JSON text of a string that itself holds the verdict: a double-encoded object. Verdict: keep / real bug / 0.7.
const DOUBLE_ENCODED =
  '"{\\"decision\\":\\"keep\\",\\"reason\\":\\"real bug\\",\\"confidence\\":0.7}"';

// No JSON anywhere.
const NOT_JSON = 'I could not decide, the hunk is ambiguous.';

// Braces that do not hold JSON.
const BROKEN_OBJECT = 'The verdict is {decision: keep} for now.';

const EMPTY = '';

// Tool-call messages, in the OpenAI-compatible assistant shape.

function call(id, name, args) {
  return { id, type: 'function', function: { name, arguments: args } };
}

// tool mode, well formed.
function toolCallOk() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'click', '{"node_id":"n7"}')] };
}

// A trailing comma in the arguments.
function toolCallBadArgs() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'click', '{"node_id":"n7",}')] };
}

// arguments is a JSON string of a JSON string.
function toolCallDoubleEncoded() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'click', '"{\\"node_id\\":\\"n7\\"}"')] };
}

// arguments is already an object, not a string.
function toolCallObjectArgs() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'click', { node_id: 'n7' })] };
}

// A tool that takes no arguments, called with an empty arguments string.
function toolCallEmptyArgs() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'done', '')] };
}

// arguments the shim cannot make into an object.
function toolCallUnrepairableArgs() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'click', 'click the seventh node')] };
}

// arguments cut off in the middle of the object.
function toolCallTruncatedArgs() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'type_text', '{"node_id":"n7","text":"hel')] };
}

// A tool the session never offered.
function toolCallUnknownName() {
  return { role: 'assistant', content: null, tool_calls: [call('call_1', 'teleport', '{"node_id":"n7"}')] };
}

// Two calls in one message.
function toolCallTwo() {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [call('call_1', 'click', '{"node_id":"n7"}'), call('call_2', 'type_text', '{"node_id":"n8","text":"hello"}')],
  };
}

// The <tool_call> form some local models write into content, with tool_calls null.
function toolCallInContent() {
  return {
    role: 'assistant',
    content: '<tool_call>\n{"name": "click", "arguments": {"node_id": "n7"}}\n</tool_call>',
    tool_calls: null,
  };
}

// The same call as a bare JSON object in content.
function toolCallJsonInContent() {
  return { role: 'assistant', content: '{"name":"click","arguments":{"node_id":"n7"}}', tool_calls: null };
}

// A `parameters` key instead of `arguments`, after a think block.
function toolCallParametersInContent() {
  return {
    role: 'assistant',
    content: '<think>I should press the seventh node.</think>\n{"name":"click","parameters":{"node_id":"n7"}}',
    tool_calls: null,
  };
}

// The <tool_call> form naming a tool that was never offered.
function toolCallUnknownInContent() {
  return {
    role: 'assistant',
    content: '<tool_call>\n{"name": "teleport", "arguments": {"node_id": "n7"}}\n</tool_call>',
    tool_calls: null,
  };
}

// A reply in plain text, tool_calls null: the model is not finished, it just stopped calling tools.
function plainTextNoTool() {
  return { role: 'assistant', content: 'I have clicked the button, the task is done.', tool_calls: null };
}

// Neither content nor tool calls.
function emptyMessage() {
  return { role: 'assistant', content: null, tool_calls: null };
}

module.exports = {
  CLEAN,
  THINK_PREFIX,
  ORPHAN_CLOSE_THINK,
  THINK_ONLY,
  FENCED_JSON,
  FENCED_PLAIN,
  TWO_FENCES,
  PROSE_WRAPPED,
  TRAILING_COMMAS,
  THINK_AND_FENCE,
  BRACE_IN_STRING,
  BRACE_ESCAPED_QUOTE,
  COMMA_IN_STRING,
  TRUNCATED,
  TRUNCATED_NESTED,
  TOP_LEVEL_ARRAY,
  ARRAY_THEN_PROSE,
  DOUBLE_ENCODED,
  NOT_JSON,
  BROKEN_OBJECT,
  EMPTY,
  toolCallOk,
  toolCallBadArgs,
  toolCallDoubleEncoded,
  toolCallObjectArgs,
  toolCallEmptyArgs,
  toolCallUnrepairableArgs,
  toolCallTruncatedArgs,
  toolCallUnknownName,
  toolCallTwo,
  toolCallInContent,
  toolCallJsonInContent,
  toolCallParametersInContent,
  toolCallUnknownInContent,
  plainTextNoTool,
  emptyMessage,
};
