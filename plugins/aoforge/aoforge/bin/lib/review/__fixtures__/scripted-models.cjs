'use strict';

/**
 * scripted-models.cjs — objective 85, TRD 85-07 (GW-03): hand-built "models" for the tool-loop session tests. A model
 * here is a fake-transport route for `POST <ui host>/v1/chat/completions`: a function (req, index) => transport result
 * that answers the index-th chat request of a test with a fixed reply, so a looping model loops and a plain-text model
 * never calls a tool, whatever the prompt says. Every reply is written by hand with the builders of gateway-fixtures.cjs.
 * Tool names, node ids and screens stay neutral (click, scroll, done, n7, "Settings screen").
 *
 *   NODE_IDS, TOOLS, DONE_TOOL      four flat tools: click, type_text, scroll, done (what createSession takes as `tools`)
 *   ACTION_SCHEMA                   the json-mode equivalent: one flat object with an `action` enum
 *   scripted(replies)               a route answering reply i with replies[i] (the last one repeats); a reply is a
 *                                   transport result or a function (req, index) => transport result
 *   callOf(name, args) / textOf(text) / jsonOf(value)
 *                                   one reply: a tool call / plain text with tool_calls null / a JSON text
 *   loopingModel()                  click n7, every turn
 *   loopThenRecover()               click n7 three times, then scroll down
 *   plainTextModel()                "I clicked the button, the task is done." in plain text, every turn
 *   toolCallInContentModel()        the first call written into the content, the next ones as real tool calls
 *   badArgsThenGood()               click with a node id outside the enum, then a valid click, then done
 *   doneTooEarly()                  done, then click n3, then done again
 *   stubbornDone()                  done with summaries a, b, c, ... on every turn
 *   jsonActionModel(values)         json mode: each value as a JSON reply, the last one repeats
 *   sessionGateway(routes, opts)    a gateway over the fake transport: ui host up (serving ui-model), a lock directory, a
 *                                   fake clock and sleep; the chat route advances the clock by opts.callMs (default 40)
 *   chatRequests(transport)         the chat requests the transport saw, in order
 *   cleanup()                       removes every lock directory sessionGateway made (use in afterEach)
 */

const fx = require('./gateway-fixtures.cjs');
const lockFx = require('./host-lock-fixtures.cjs');
const { createGateway } = require('../../model-gateway.cjs');

const UI = fx.FIXTURE_URLS.ui;
const CHAT_UI = `POST ${UI}/v1/chat/completions`;
const MODELS_UI = `GET ${UI}/v1/models`;
const MODELS_REVIEW = `GET ${fx.FIXTURE_URLS.review}/v1/models`;

const NODE_IDS = Object.freeze(['n1', 'n3', 'n7', 'n9']);
const DONE_TOOL = 'done';

function nodeSchema(extra = {}) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['node_id', ...Object.keys(extra)],
    properties: { node_id: { type: 'string', enum: [...NODE_IDS], description: 'the element to act on' }, ...extra },
  };
}

/** Four flat tools. Each parameters object is fresh when read through `tools()`, so a test may mutate its copy. */
function buildTools() {
  return [
    { name: 'click', description: 'Click the element with the given node id.', parameters: nodeSchema() },
    {
      name: 'type_text',
      description: 'Type text into the element with the given node id.',
      parameters: nodeSchema({ text: { type: 'string', minLength: 1 } }),
    },
    {
      name: 'scroll',
      description: 'Scroll the screen up or down.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['direction'],
        properties: { direction: { type: 'string', enum: ['up', 'down'] } },
      },
    },
    {
      name: DONE_TOOL,
      description: 'Claim that the goal is met and say what was done.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['summary'],
        properties: { summary: { type: 'string' } },
      },
    },
  ];
}

const TOOLS = Object.freeze(buildTools().map((tool) => Object.freeze(tool)));

/** The json-mode action: `action` says what to do, node_id and summary are filled in or left empty. */
function actionSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'node_id', 'summary'],
    properties: {
      action: { type: 'string', enum: ['click', 'scroll', 'done'] },
      node_id: { type: 'string' },
      summary: { type: 'string' },
    },
  };
}

const ACTION_SCHEMA = Object.freeze(actionSchema());

// ---------------------------------------------------------------------------------------------------------------
// Replies and routes.

/** A reply that calls one tool. `args` may be a string, used verbatim (broken JSON). */
function callOf(name, args) {
  return fx.ok(fx.chatToolCall(name, args));
}

/** A reply in plain text: the message has content and `tool_calls: null`. */
function textOf(text) {
  const body = fx.chatText(text);
  body.choices[0].message.tool_calls = null;
  return fx.ok(body);
}

/** A reply that is one JSON text (json mode). */
function jsonOf(value) {
  return fx.ok(fx.chatJson(value));
}

/** A route answering reply i with replies[i]; past the end the last reply repeats, so a model never runs dry. */
function scripted(replies) {
  if (!Array.isArray(replies) || replies.length === 0) throw new TypeError('scripted: replies must be a non-empty array');
  return (req, index) => {
    const reply = replies[Math.min(index, replies.length - 1)];
    return typeof reply === 'function' ? reply(req, index) : reply;
  };
}

function loopingModel() {
  return scripted([callOf('click', { node_id: 'n7' })]);
}

function loopThenRecover() {
  const click = callOf('click', { node_id: 'n7' });
  return scripted([click, click, click, callOf('scroll', { direction: 'down' })]);
}

function plainTextModel() {
  return scripted([textOf('I clicked the button, the task is done.')]);
}

function toolCallInContentModel() {
  const written = JSON.stringify({ name: 'click', arguments: { node_id: 'n7' } });
  return scripted([textOf(written), callOf('scroll', { direction: 'down' })]);
}

function badArgsThenGood() {
  return scripted([
    callOf('click', { node_id: 'n99' }),
    callOf('click', { node_id: 'n7' }),
    callOf(DONE_TOOL, { summary: 'Settings screen is open' }),
  ]);
}

function doneTooEarly() {
  return scripted([
    callOf(DONE_TOOL, { summary: 'Settings screen is open' }),
    callOf('click', { node_id: 'n3' }),
    callOf(DONE_TOOL, { summary: 'Settings screen is open' }),
  ]);
}

function stubbornDone() {
  return (req, index) => callOf(DONE_TOOL, { summary: String.fromCharCode(97 + Math.min(index, 25)) });
}

function jsonActionModel(values) {
  return scripted(values.map((value) => jsonOf(value)));
}

// ---------------------------------------------------------------------------------------------------------------
// The gateway under test.

const lockDirs = [];

/** Removes every lock directory sessionGateway made. */
function cleanup() {
  while (lockDirs.length) lockFx.cleanup(lockDirs.pop());
}

/**
 * sessionGateway(routes, opts) -> { gateway, transport, clock, sleep, lockDir }. `routes` is the ui chat route (a
 * function or an array, see fakeTransport) or an object of fake-transport routes merged over the defaults (the ui and
 * review model lists). The ui chat route advances the clock by opts.callMs per request, so the ledger has a wall time
 * to report. opts.config / opts.env override the fixture configuration and environment; opts.gateway adds
 * createGateway options.
 */
function sessionGateway(routes, opts = {}) {
  const clock = lockFx.fakeClock();
  const sleep = lockFx.fakeSleep(clock);
  const lockDir = lockFx.makeLockDir();
  lockDirs.push(lockDir);

  const given = routes === undefined || routes === null ? {} : typeof routes === 'function' || Array.isArray(routes) ? { [CHAT_UI]: routes } : routes;
  const merged = {
    [MODELS_UI]: fx.ok(fx.modelsList(['ui-model', 'grounding-model'])),
    [MODELS_REVIEW]: fx.ok(fx.modelsList(['reviewer-model', 'refuter-model'])),
    ...given,
  };
  const callMs = opts.callMs === undefined ? 40 : opts.callMs;
  const chat = merged[CHAT_UI];
  if (chat !== undefined) {
    merged[CHAT_UI] = (req, index) => {
      clock.advance(callMs);
      if (typeof chat === 'function') return chat(req, index);
      if (Array.isArray(chat)) return index < chat.length ? chat[index] : fx.unreachable('FAKE_SCRIPT_EXHAUSTED');
      return chat;
    };
  }

  const transport = fx.fakeTransport(merged);
  const gateway = createGateway({
    config: opts.config || fx.reviewConfig(),
    env: opts.env || fx.gatewayEnv(),
    transport,
    now: clock.now,
    sleep,
    lockDir,
    ...(opts.gateway || {}),
  });
  return { gateway, transport, clock, sleep, lockDir };
}

/** The chat requests (POST /v1/chat/completions) a fake transport saw, in order. */
function chatRequests(transport) {
  return transport.calls.filter((call) => call.method === 'POST' && /\/v1\/chat\/completions$/.test(call.url));
}

module.exports = {
  UI,
  CHAT_UI,
  MODELS_UI,
  NODE_IDS,
  TOOLS,
  DONE_TOOL,
  ACTION_SCHEMA,
  buildTools,
  actionSchema,
  callOf,
  textOf,
  jsonOf,
  scripted,
  loopingModel,
  loopThenRecover,
  plainTextModel,
  toolCallInContentModel,
  badArgsThenGood,
  doneTooEarly,
  stubbornDone,
  jsonActionModel,
  sessionGateway,
  chatRequests,
  cleanup,
};
