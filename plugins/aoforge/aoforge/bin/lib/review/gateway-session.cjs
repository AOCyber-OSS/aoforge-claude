'use strict';

// Objective 85, TRD 85-07, GW-03: the tool-loop session. One model turn per step through gateway.complete; loop, plain
// text and unmet post-conditions are explicit outcomes, never silent ones. A loop role (the accessibility-tree UI loop,
// grounding) drives a screen one action at a time: the caller applies each action, reads the screen again and hands the
// new observation to next(). The session keeps the conversation, fingerprints each action together with the screen it was
// chosen from (an identical call on an identical screen is told "already applied" and then stopped), and treats nothing a
// model says in plain prose as "done".
//
// The gateway is a parameter: this module never requires the gateway core (the facade wires gateway.session() to it
// later, which keeps the dependency pointing one way). Every turn is gateway.complete, so health, the host lock, the ledger
// and the repair counters apply to a loop role exactly as they do to a review call. Boundary: Node built-ins and
// ./gateway-*.cjs only.
//
//   createSession(gateway, options) -> { next(observation), get history, get steps }
//     options: role (a gateway role), mode = 'tools' | 'json', postcondition(claim, observation) (required),
//       tools mode: tools [{ name, description, parameters }] (flat schemas), doneTool = 'done', toolChoice = 'required'
//       json mode:  schema (flat; its `actionKey` enum lists `doneValue`), schemaName = 'action', actionKey = 'action',
//                   doneValue = 'done'
//       both:       system = '', maxSteps = 12, repeatLimit = 3, maxDoneRejections = 2, maxTokens
//     A bad option is a TypeError at construction.
//
//   next(observation) -> one of (observation is the screen as text; a non-string is a TypeError)
//     { status: 'action', step, action, fingerprint }       tools: action = { name, args }; json: the reply object
//     { status: 'done', step, claim }                        a done claim whose post-condition held
//     { status: 'skipped', reason }                          the host could not be asked (down, model not served, ...)
//     { status: 'error', kind, reason, step }                kind: loop | max_steps | no_tool_call | malformed | schema |
//                                                            postcondition | http | timeout | lock | refused | internal
//   Only an action or a done keeps the turn in the history; any other outcome leaves the history as it was, so a caller
//   may send the same observation again after a skip or a transport error.
//
// What the session sends back to the model, and when:
//   a tool result (tools mode; a user message in json mode) holding the next observation, after each action
//   "Already applied: ..." (the loop guard's text) in place of a result, when the same action repeats on the same screen
//   "Reply with exactly one tool call; plain text is not accepted." once, after a reply that called no tool
//   "Your tool call was not usable: <reason>. Reply with exactly one tool call that matches that tool's parameters." once,
//     after a call with unusable or schema-invalid arguments (json mode: "Your reply was not usable: ...")

const { extractToolCall, repairJson } = require('./gateway-repair.cjs');
const { createLoopGuard } = require('./gateway-loop.cjs');
const { lintFlatSchema, toolDefinition, responseFormat, schemaPrompt, validateValue } = require('./gateway-schema.cjs');

const RAW_ECHO_MAX = 4000;
const REASON_MAX = 300;
const NOT_HOLDING = 'the post-condition does not hold';
const NO_TEXT_REPLY = '(no text reply)';
const PLAIN_TEXT_CORRECTION = 'Reply with exactly one tool call; plain text is not accepted.';
const ISSUES_SHOWN = 3;
/** The failures of a reply the model wrote: one corrective re-ask each, anything else is the gateway's and is returned. */
const REPLY_KINDS = new Set(['no_tool_call', 'malformed', 'schema']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function show(value) {
  const text = typeof value === 'string' ? JSON.stringify(value) : String(value);
  return text.length > 60 ? `${text.slice(0, 60)}...` : text;
}

function refuse(message) {
  throw new TypeError(`createSession: ${message}`);
}

function describeIssues(issues) {
  const shown = issues.slice(0, ISSUES_SHOWN).map((issue) => `${issue.path || '(root)'}: ${issue.msg}`).join('; ');
  return issues.length > ISSUES_SHOWN ? `${shown}; and ${issues.length - ISSUES_SHOWN} more` : shown;
}

function cut(text) {
  return text.length > RAW_ECHO_MAX ? text.slice(0, RAW_ECHO_MAX) : text;
}

/** A caller's reason as one short line without its closing full stop, so "Not done: <reason>. Continue." reads well. */
function cleanReason(text) {
  const line = String(text).replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX)}...` : line;
}

/** The text of a message's content: a string, or the text parts of a list. */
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

/** What the model said, for the corrective turn: its text, else its call written out, else a placeholder. */
function rawOf(message) {
  const text = contentText(message.content);
  if (text.trim() !== '') return cut(text);
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const fn = calls.length > 0 && isPlainObject(calls[0]) && isPlainObject(calls[0].function) ? calls[0].function : null;
  if (fn && typeof fn.name === 'string') {
    const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments === undefined ? {} : fn.arguments);
    return cut(`${fn.name}(${args})`);
  }
  return NO_TEXT_REPLY;
}

function positiveInteger(name, value) {
  if (!Number.isInteger(value) || value < 1) refuse(`${name} must be a positive integer, got ${show(value)}`);
  return value;
}

/** Validates the tools and builds their definitions: [{ defs, byName, names }]. */
function buildTools(tools, doneTool) {
  if (!Array.isArray(tools) || tools.length === 0) refuse('tools must be a non-empty array in tools mode');
  const defs = [];
  const byName = new Map();
  for (const tool of tools) {
    if (!isPlainObject(tool) || typeof tool.name !== 'string' || tool.name === '') refuse('every tool needs a name');
    if (byName.has(tool.name)) refuse(`tool ${show(tool.name)} is listed twice`);
    const lint = lintFlatSchema(tool.parameters);
    if (lint.length > 0) refuse(`tool ${show(tool.name)}: its parameters are not flat: ${describeIssues(lint)}`);
    let def;
    try {
      def = toolDefinition(tool.name, tool.description, tool.parameters);
    } catch (err) {
      refuse(`tool ${show(tool.name)}: ${err.message}`);
    }
    defs.push(def);
    byName.set(tool.name, def.function.parameters);
  }
  if (typeof doneTool !== 'string' || !byName.has(doneTool)) {
    refuse(`doneTool ${show(doneTool)} is not one of the tools: ${[...byName.keys()].join(', ')}`);
  }
  return { defs, byName, names: [...byName.keys()] };
}

/** The system message of a tools-mode session: the caller's text, then each tool with its schema. */
function toolsSystem(system, defs, doneTool) {
  const lines = defs.map((d) => `- ${d.function.name}: ${d.function.description}\n  parameters: ${JSON.stringify(d.function.parameters)}`);
  const head = system === '' ? '' : `${system}\n\n`;
  return (
    `${head}Reply with exactly one tool call per turn; plain text is not accepted. ` +
    `Call ${doneTool} only when the goal is met.\nTools:\n${lines.join('\n')}`
  );
}

/**
 * createSession(gateway, options): see the header. The loop inside next() is bounded: each pass is a corrective re-ask
 * (one per unusable reply), an "already applied" injection (every pass is a guard step, so maxSteps ends it) or a return.
 */
function createSession(gateway, options) {
  if (!isPlainObject(gateway) || typeof gateway.complete !== 'function') refuse('gateway must have a complete function');
  const o = isPlainObject(options) ? options : refuse('options must be an object');

  const mode = o.mode === undefined ? 'tools' : o.mode;
  if (mode !== 'tools' && mode !== 'json') refuse(`mode must be "tools" or "json", got ${show(mode)}`);
  const role = o.role;
  if (typeof role !== 'string' || role === '') refuse('role must be a non-empty string');
  if (Array.isArray(gateway.roles) && !gateway.roles.includes(role)) {
    refuse(`role ${show(role)} is not a gateway role: ${gateway.roles.join(', ')}`);
  }
  if (typeof o.postcondition !== 'function') {
    refuse('postcondition must be a function: "done" is a claim, and the caller says what has to hold before it is believed');
  }
  const postcondition = o.postcondition;
  const system = o.system === undefined ? '' : o.system;
  if (typeof system !== 'string') refuse('system must be a string');
  const toolChoice = o.toolChoice === undefined ? 'required' : o.toolChoice;
  if (!(typeof toolChoice === 'string' && toolChoice !== '') && !isPlainObject(toolChoice)) {
    refuse('toolChoice must be a string or an object');
  }
  const maxDoneRejections = o.maxDoneRejections === undefined ? 2 : o.maxDoneRejections;
  if (!Number.isInteger(maxDoneRejections) || maxDoneRejections < 0) {
    refuse(`maxDoneRejections must be an integer of at least 0, got ${show(maxDoneRejections)}`);
  }
  const maxTokens = o.maxTokens === undefined ? undefined : positiveInteger('maxTokens', o.maxTokens);
  const guard = createLoopGuard({
    ...(o.repeatLimit === undefined ? {} : { repeatLimit: o.repeatLimit }),
    ...(o.maxSteps === undefined ? {} : { maxSteps: o.maxSteps }),
  });

  let driver;
  let systemText;
  if (mode === 'tools') {
    const doneTool = o.doneTool === undefined ? 'done' : o.doneTool;
    const { defs, byName, names } = buildTools(o.tools, doneTool);
    systemText = toolsSystem(system, defs, doneTool);
    driver = {
      /** The request body fields for one turn. */
      request: (messages) => ({ role, messages, tools: defs, toolChoice, ...(maxTokens === undefined ? {} : { maxTokens }) }),
      /** The inspect hook: a tool call recovered from the reply, then checked against that tool's parameters. */
      inspect(message) {
        const t = extractToolCall(message, { toolNames: names });
        if (!t.ok) return { ok: false, kind: t.kind, reason: t.reason };
        const issues = validateValue(t.args, byName.get(t.name));
        if (issues.length > 0) {
          return { ok: false, kind: 'schema', reason: `the arguments of ${t.name} do not match its schema: ${describeIssues(issues)}` };
        }
        return { ok: true, value: { name: t.name, args: t.args }, repaired: t.repaired === true };
      },
      isDone: (action) => action.name === doneTool,
      assistant: (action, id) => ({
        role: 'assistant',
        content: null,
        tool_calls: [{ id, type: 'function', function: { name: action.name, arguments: JSON.stringify(action.args) } }],
      }),
      result: (id, text) => ({ role: 'tool', tool_call_id: id, content: text }),
      correction: (kind, reason) =>
        kind === 'no_tool_call'
          ? PLAIN_TEXT_CORRECTION
          : `Your tool call was not usable: ${reason}. Reply with exactly one tool call that matches that tool's parameters.`,
      hasResults: true,
    };
  } else {
    const actionKey = o.actionKey === undefined ? 'action' : o.actionKey;
    const doneValue = o.doneValue === undefined ? 'done' : o.doneValue;
    const schemaName = o.schemaName === undefined ? 'action' : o.schemaName;
    const lint = lintFlatSchema(o.schema);
    if (lint.length > 0) refuse(`schema is not flat: ${describeIssues(lint)}`);
    const schema = JSON.parse(JSON.stringify(o.schema));
    const prop = schema.properties[actionKey];
    if (!isPlainObject(prop)) refuse(`the schema declares no property ${show(actionKey)}`);
    if (!Array.isArray(prop.enum) || !prop.enum.includes(doneValue)) {
      refuse(`the ${show(actionKey)} enum must list the done value ${show(doneValue)}`);
    }
    let format;
    try {
      format = responseFormat(schemaName, schema);
    } catch (err) {
      refuse(err.message);
    }
    systemText = `${system === '' ? '' : `${system}\n\n`}${schemaPrompt(schema)}`;
    driver = {
      request: (messages) => ({ role, messages, responseFormat: format, ...(maxTokens === undefined ? {} : { maxTokens }) }),
      /** The inspect hook: the reply repaired into an object, then checked against the schema. */
      inspect(message, finishReason) {
        const text = contentText(message.content);
        if (text.trim() === '' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          return { ok: false, kind: 'malformed', reason: 'expected a JSON reply, got a tool call' };
        }
        const parsed = repairJson(text);
        if (!parsed.ok) {
          let reason = parsed.reason;
          if (finishReason === 'length') reason += parsed.truncated ? ' (finish_reason length)' : ' (finish_reason length: the reply was cut off)';
          return { ok: false, kind: 'malformed', reason };
        }
        const issues = validateValue(parsed.value, schema);
        if (issues.length > 0) return { ok: false, kind: 'schema', reason: describeIssues(issues) };
        return { ok: true, value: parsed.value, repaired: parsed.repaired === true };
      },
      isDone: (value) => value[actionKey] === doneValue,
      assistant: (value) => ({ role: 'assistant', content: JSON.stringify(value) }),
      result: (id, text) => ({ role: 'user', content: text }),
      correction: (kind, reason) => `Your reply was not usable: ${reason}. Reply again with only one JSON object that matches the schema.`,
      hasResults: false,
    };
  }

  let history = [{ role: 'system', content: systemText }];
  let pending = null; // id of the assistant call whose tool result is the next observation (tools mode)
  let calls = 0; // assistant calls so far: call_<n>
  let rejections = 0; // done claims the post-condition has rejected, over the whole session
  let busy = false;

  /**
   * The post-condition's answer as { ok: true } | { ok: false, reason }. true and { ok: true } hold; false and
   * { ok: false, reason } do not; a post-condition that throws or rejects, or answers anything else, does not hold either:
   * a checker that cannot say "yes" never says it by accident.
   */
  async function judge(claim, observation) {
    let answer;
    try {
      answer = await postcondition(claim, observation);
    } catch (err) {
      const first = String(err !== null && typeof err === 'object' && err.message !== undefined ? err.message : err).split('\n')[0];
      return { ok: false, reason: `postcondition threw: ${cleanReason(first)}` };
    }
    if (answer === true || (isPlainObject(answer) && answer.ok === true)) return { ok: true };
    if (answer === false) return { ok: false, reason: NOT_HOLDING };
    if (isPlainObject(answer) && answer.ok === false) {
      const reason = typeof answer.reason === 'string' ? cleanReason(answer.reason) : '';
      return { ok: false, reason: reason === '' ? NOT_HOLDING : reason };
    }
    return { ok: false, reason: 'the post-condition answered in an unexpected shape' };
  }

  async function turn(observation) {
    const work = { history: history.slice(), pending, calls };
    work.history.push(
      driver.hasResults && work.pending !== null
        ? driver.result(work.pending, observation)
        : { role: 'user', content: observation },
    );
    work.pending = null;

    let correctiveLeft = 1;
    let reAsked = false;
    for (;;) {
      const out = await gateway.complete(driver.request(work.history.slice()), { inspect: driver.inspect, retry: reAsked });
      reAsked = false;

      // The gateway is a parameter, so its answer is checked like any other input: nothing but ok, skipped and error
      // exists, and an ok that carries no inspected reply is not an action.
      if (!isPlainObject(out) || (out.status === 'ok' && !(isPlainObject(out.inspected) && out.inspected.ok === true))) {
        return { status: 'error', kind: 'internal', reason: 'the gateway answered in an unexpected shape', step: guard.step };
      }
      if (out.status !== 'ok' && out.status !== 'skipped' && out.status !== 'error') {
        return { status: 'error', kind: 'internal', reason: `the gateway answered with status ${show(out.status)}`, step: guard.step };
      }
      if (out.status === 'skipped') return { status: 'skipped', reason: out.reason };
      if (out.status === 'error') {
        if (REPLY_KINDS.has(out.kind) && out.message !== undefined && correctiveLeft > 0) {
          correctiveLeft -= 1;
          reAsked = true;
          work.history.push({ role: 'assistant', content: rawOf(out.message) }, { role: 'user', content: driver.correction(out.kind, out.reason) });
          continue;
        }
        return { status: 'error', kind: out.kind, reason: out.reason, step: guard.step };
      }
      correctiveLeft = 1;

      const action = out.inspected.value;
      const verdict = guard.observe(action, observation);
      if (verdict.verdict === 'stop') {
        const kind = verdict.reason.startsWith('max steps') ? 'max_steps' : 'loop';
        return { status: 'error', kind, reason: verdict.reason, step: verdict.step };
      }

      work.calls += 1;
      const id = `call_${work.calls}`;
      work.history.push(driver.assistant(action, id));
      if (verdict.verdict === 'inject') {
        work.history.push(driver.result(id, verdict.reason));
        continue;
      }

      const keep = () => {
        history = work.history;
        calls = work.calls;
        pending = driver.hasResults ? id : null;
      };
      if (driver.isDone(action)) {
        const held = await judge(action, observation);
        if (held.ok) {
          keep();
          return { status: 'done', step: verdict.step, claim: action };
        }
        rejections += 1;
        if (rejections > maxDoneRejections) {
          const claims = `${rejections} done claim${rejections === 1 ? '' : 's'}`;
          return { status: 'error', kind: 'postcondition', reason: `the post-condition did not hold after ${claims}: ${held.reason}`, step: verdict.step };
        }
        work.history.push(driver.result(id, `Not done: ${held.reason}. Continue.`));
        continue;
      }
      keep();
      return { status: 'action', step: verdict.step, action, fingerprint: verdict.fingerprint };
    }
  }

  async function next(observation) {
    if (typeof observation !== 'string') throw new TypeError('next: the observation must be a string (the screen as text)');
    if (busy) throw new Error('next: the previous turn has not finished; a session takes one turn at a time');
    busy = true;
    try {
      return await turn(observation);
    } finally {
      busy = false;
    }
  }

  return {
    next,
    get history() {
      return structuredClone(history);
    },
    get steps() {
      return guard.step;
    },
  };
}

module.exports = { createSession };
