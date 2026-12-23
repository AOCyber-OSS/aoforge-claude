'use strict';

// Objective 85, TRD 85-03, GW-03: the repair shim for a local model's malformed JSON and tool-call output.
// Pure; structural repairs only. Nothing here rewrites the inside of a JSON string (no quote swapping, no guessing at a
// missing value): a step either removes wrapping around the object or removes a comma that cannot be valid, and a reply
// no step can fix is reported with a reason, never guessed at. The retry-once policy lives in the gateway core (85-06);
// this module supplies the repair and the verdicts. Boundary: no requires at all, no I/O.
//
// Exports:
//   repairJson(text) -> { ok: true, value, repaired, steps } | { ok: false, reason, truncated? }
//     Steps, in the order they are tried (each applies to the previous step's output, and the parse is tried after each;
//     a step that changes nothing is not listed in `steps`):
//       strip-think      remove <think>...</think> blocks (an orphan </think> keeps what follows it; an unclosed
//                        <think> drops what follows it)
//       strip-fences     take the body of the first ``` fence that holds an object or array
//       extract-object   from the first '{', the balanced object (string- and escape-aware)
//       trailing-commas  drop a ',' that is followed by '}' or ']', outside strings
//       double-encoded   the parse gave a string that itself repairs to an object (listed at the point it happens)
//     A failure has truncated: true when the reply ends inside the object, so the caller can say "probably cut off by
//     max_tokens". A reply over 1 MiB is refused before it is scanned.
//   extractToolCall(message, { toolNames }) ->
//       { ok: true, name, args, repaired, source: 'tool_calls' | 'content', extra_calls? }
//     | { ok: false, kind: 'no_tool_call' | 'malformed', reason, truncated? }
//     `message` is an OpenAI-compatible assistant message. A reply in plain text with tool_calls null is no_tool_call,
//     never "done": the session decides what it means (85-07). `toolNames` is the list of tools the session offered; left
//     out, any name is accepted, and an empty list accepts none.

const MAX_REPLY_BYTES = 1024 * 1024;
const MAX_NAME_SHOWN = 64;
const MAX_DOUBLE_ENCODING_DEPTH = 2;

const NO_TOOL_CALL = 'the model replied in plain text with no tool call';
const NOT_AN_OBJECT = 'the reply is JSON but not an object (an array or a bare value)';

function failure(reason, truncated) {
  return Object.freeze(truncated ? { ok: false, reason, truncated: true } : { ok: false, reason });
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// ---- the structural steps ----

/** Remove reasoning blocks. A closing tag with no opening tag (the chat template opened it) keeps what follows. */
function stripThink(text) {
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const closes = [...out.matchAll(/<\/think>/gi)];
  if (closes.length > 0) {
    const last = closes[closes.length - 1];
    out = out.slice(last.index + last[0].length);
  }
  const open = out.search(/<think>/i);
  if (open >= 0) out = out.slice(0, open);
  return out.trim();
}

/** The body of the first fence that holds an object or array; the text unchanged when no fence does. */
function stripFences(text) {
  const bodies = [];
  const closed = /```[A-Za-z0-9_+.-]*[ \t]*\r?\n?([\s\S]*?)```/g;
  let lastEnd = 0;
  let m;
  while ((m = closed.exec(text)) !== null) {
    bodies.push(m[1].trim());
    lastEnd = m.index + m[0].length;
  }
  // A fence the model never closed still holds a complete object more often than not.
  const open = /```[A-Za-z0-9_+.-]*[ \t]*\r?\n?([\s\S]*)$/.exec(text.slice(lastEnd));
  if (open) bodies.push(open[1].trim());

  const opening = bodies.find((b) => b.startsWith('{') || b.startsWith('['));
  if (opening !== undefined) return opening;
  const holding = bodies.find((b) => b.includes('{'));
  return holding !== undefined ? holding : text;
}

/** End index (exclusive) of the bracketed value that starts at `start`, or -1 when the text ends inside it. */
function scanBalanced(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === '{' || c === '[') {
      depth += 1;
    } else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Drop a ',' followed by optional whitespace and '}' or ']', outside strings. */
function stripTrailingCommas(text) {
  const parts = [];
  let last = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') {
        parts.push(text.slice(last, i));
        last = i + 1;
      }
    }
  }
  if (last === 0) return text;
  parts.push(text.slice(last));
  return parts.join('');
}

/** The balanced object from the first '{'; or a { fail } for a cut-off object or a leading array. */
function extractObject(text) {
  if (text.startsWith('[')) {
    const end = scanBalanced(text, 0);
    if (end > 0) {
      try {
        if (Array.isArray(JSON.parse(stripTrailingCommas(text.slice(0, end))))) {
          return { fail: failure('the reply is a JSON array, not an object') };
        }
      } catch (_) {
        // not an array after all (for example "[note] {...}"): fall through to the first brace
      }
    }
  }
  const start = text.indexOf('{');
  if (start < 0) return { fail: failure('no JSON object found in the reply') };
  const end = scanBalanced(text, start);
  if (end < 0) {
    return {
      fail: failure('the reply ends inside the object (it is never closed), so it was probably cut off', true),
    };
  }
  return text.slice(start, end);
}

const PIPELINE = Object.freeze([
  ['strip-think', stripThink],
  ['strip-fences', stripFences],
  ['extract-object', extractObject],
  ['trailing-commas', stripTrailingCommas],
]);

// ---- repairJson ----

function repairInner(text, depth) {
  if (typeof text !== 'string') return failure('empty reply');
  if (Buffer.byteLength(text, 'utf8') > MAX_REPLY_BYTES) return failure('reply larger than 1 MiB');
  let current = text.trim();
  if (current === '') return failure('empty reply');

  const steps = [];

  // 'done' result, a failure, or null when the text does not parse yet.
  const attempt = (candidate) => {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch (_) {
      return null;
    }
    if (isPlainObject(parsed)) {
      return Object.freeze({ ok: true, value: parsed, repaired: steps.length > 0, steps: Object.freeze([...steps]) });
    }
    if (typeof parsed === 'string' && depth < MAX_DOUBLE_ENCODING_DEPTH) {
      const inner = repairInner(parsed, depth + 1);
      if (inner.ok) {
        const all = [...steps, 'double-encoded', ...inner.steps];
        return Object.freeze({ ok: true, value: inner.value, repaired: true, steps: Object.freeze(all) });
      }
    }
    return failure(NOT_AN_OBJECT);
  };

  const first = attempt(current);
  if (first) return first;

  for (const [name, step] of PIPELINE) {
    const next = step(current);
    if (typeof next !== 'string') return next.fail;
    if (next !== current) {
      current = next;
      steps.push(name);
      if (current === '') {
        return failure(
          name === 'strip-think' ? 'the reply holds only a think block, with no answer after it' : 'empty reply',
        );
      }
      const result = attempt(current);
      if (result) return result;
    }
  }
  return failure('the reply is not valid JSON and no structural repair fixed it');
}

/** repairJson(text) -> { ok: true, value, repaired, steps } | { ok: false, reason, truncated? }; never throws. */
function repairJson(text) {
  return repairInner(text, 0);
}

// ---- extractToolCall ----

function malformed(reason, truncated) {
  return Object.freeze(
    truncated ? { ok: false, kind: 'malformed', reason, truncated: true } : { ok: false, kind: 'malformed', reason },
  );
}

function noToolCall(reason) {
  return Object.freeze({ ok: false, kind: 'no_tool_call', reason });
}

function isKnownTool(name, toolNames) {
  return !Array.isArray(toolNames) || toolNames.includes(name);
}

function unknownToolReason(name, toolNames) {
  const shown = String(name).slice(0, MAX_NAME_SHOWN);
  const allowed = toolNames.length > 0 ? toolNames.join(', ') : '(none)';
  return `unknown tool ${JSON.stringify(shown)}; allowed tools: ${allowed}`;
}

/** The arguments of a call as an object: { ok: true, args, repaired } | { ok: false, reason, truncated? }. */
function normalizeArguments(raw, name) {
  const shown = JSON.stringify(String(name).slice(0, MAX_NAME_SHOWN));
  if (raw === undefined || raw === null) return { ok: true, args: {}, repaired: true };
  if (isPlainObject(raw)) return { ok: true, args: raw, repaired: false };
  if (typeof raw === 'string') {
    if (raw.trim() === '') return { ok: true, args: {}, repaired: true };
    const r = repairJson(raw);
    if (r.ok) return { ok: true, args: r.value, repaired: r.repaired };
    return { ok: false, reason: `arguments for ${shown} are not usable JSON: ${r.reason}`, truncated: r.truncated === true };
  }
  return { ok: false, reason: `arguments for ${shown} must be a JSON object`, truncated: false };
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => isPlainObject(part) && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

function fromToolCalls(calls, toolNames) {
  const first = calls[0];
  if (!isPlainObject(first) || !isPlainObject(first.function)) {
    return malformed('the tool call has no function entry');
  }
  const fn = first.function;
  if (typeof fn.name !== 'string' || fn.name === '') return malformed('the tool call has no function name');
  if (!isKnownTool(fn.name, toolNames)) return malformed(unknownToolReason(fn.name, toolNames));
  const a = normalizeArguments(fn.arguments, fn.name);
  if (!a.ok) return malformed(a.reason, a.truncated);
  const result = { ok: true, name: fn.name, args: a.args, repaired: a.repaired, source: 'tool_calls' };
  if (calls.length > 1) result.extra_calls = calls.length - 1;
  return Object.freeze(result);
}

function fromContent(text, toolNames) {
  const visible = stripThink(text);
  const tagged = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/i.exec(visible);
  const body = tagged ? tagged[1] : visible;
  if (tagged && body.trim() === '') return malformed('the <tool_call> block is empty');

  const r = repairJson(body);
  if (!r.ok) {
    if (tagged) return malformed(`the <tool_call> block is not usable JSON: ${r.reason}`, r.truncated === true);
    // A bare reply that opens a JSON call and stops is a call that was cut off; anything else is just prose.
    if (r.truncated === true && body.includes('"name"')) return malformed(r.reason, true);
    return noToolCall(NO_TOOL_CALL);
  }

  const value = r.value;
  const hasArguments = 'arguments' in value || 'parameters' in value;
  if (typeof value.name !== 'string' || value.name === '' || (!tagged && !hasArguments)) {
    return tagged ? malformed('the <tool_call> block has no tool name') : noToolCall(NO_TOOL_CALL);
  }
  if (!isKnownTool(value.name, toolNames)) return malformed(unknownToolReason(value.name, toolNames));
  const a = normalizeArguments('arguments' in value ? value.arguments : value.parameters, value.name);
  if (!a.ok) return malformed(a.reason, a.truncated);
  return Object.freeze({ ok: true, name: value.name, args: a.args, repaired: true, source: 'content' });
}

/** extractToolCall(message, { toolNames }) -> see the header; never throws. */
function extractToolCall(message, options) {
  const toolNames = options && options.toolNames;
  if (!isPlainObject(message)) return malformed('the reply is not a message object');

  const calls = message.tool_calls;
  if (calls !== undefined && calls !== null && !Array.isArray(calls)) return malformed('tool_calls is not an array');
  if (Array.isArray(calls) && calls.length > 0) return fromToolCalls(calls, toolNames);

  const text = contentText(message.content);
  if (text.trim() === '') return noToolCall('the reply has no tool call and no content');
  return fromContent(text, toolNames);
}

module.exports = { repairJson, extractToolCall };
