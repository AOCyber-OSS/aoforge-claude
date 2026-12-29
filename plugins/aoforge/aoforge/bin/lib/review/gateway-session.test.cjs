'use strict';
// Objective 85, TRD 85-07 (GW-03): the tool-loop session. Every test runs a scripted model over the fake transport, a
// fake clock and a fresh lock directory (see __fixtures__/scripted-models.cjs), so nothing here opens a connection or
// waits on a timer. A scripted route answers the index-th chat request, so a "model" that loops loops whatever it is told.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { createSession } = require('./gateway-session.cjs');
const { alreadyAppliedMessage, fingerprint } = require('./gateway-loop.cjs');
const { toolDefinition } = require('./gateway-schema.cjs');
const fx = require('./__fixtures__/gateway-fixtures.cjs');
const sm = require('./__fixtures__/scripted-models.cjs');

afterEach(sm.cleanup);

const PLAIN_TEXT_CORRECTION = 'Reply with exactly one tool call; plain text is not accepted.';
const LOOP_REASON = 'loop: the model repeated an action it was told was already applied';

/** A callable that records its arguments and answers `result` (a value, or a function of the arguments). */
function spy(result = true) {
  const fn = (...args) => {
    fn.calls.push(args);
    return typeof result === 'function' ? result(...args) : result;
  };
  fn.calls = [];
  return fn;
}

/** A session over a scripted gateway. `options` overrides the session options; `world` the sessionGateway options. */
function open(route, options = {}, world = {}) {
  const w = sm.sessionGateway(route, world);
  const opts = { role: 'ui-loop', tools: sm.buildTools(), ...options };
  if (!('postcondition' in opts)) opts.postcondition = spy(true);
  const session = createSession(w.gateway, opts);
  return { ...w, session, postcondition: opts.postcondition };
}

const chats = (transport) => sm.chatRequests(transport);
const toolMessages = (request) => request.body.messages.filter((m) => m.role === 'tool');

// ---------------------------------------------------------------------------------------------------------------
// 1. Construction: a session that could never work is refused when it is built, not on its first turn.

describe('createSession: construction', () => {
  const gateway = () => sm.sessionGateway(sm.loopingModel()).gateway;
  const base = () => ({ role: 'ui-loop', tools: sm.buildTools(), postcondition: () => true });
  const jsonBase = () => ({ role: 'ui-loop', mode: 'json', schema: sm.actionSchema(), postcondition: () => true });

  test('1a. a gateway without complete is a TypeError', () => {
    assert.throws(() => createSession({}, base()), TypeError);
    assert.throws(() => createSession(undefined, base()), TypeError);
    assert.throws(() => createSession({ complete: 'not a function' }, base()), TypeError);
  });

  test('1b. a missing postcondition is a TypeError: "done" is never checked by default', () => {
    const options = base();
    delete options.postcondition;
    assert.throws(() => createSession(gateway(), options), (err) => err instanceof TypeError && /postcondition/.test(err.message));
    assert.throws(() => createSession(gateway(), { ...base(), postcondition: true }), TypeError);
  });

  test('1c. a tool whose parameters are not flat is a TypeError that names the tool', () => {
    const tools = sm.buildTools();
    tools[1].parameters = {
      type: 'object',
      additionalProperties: false,
      required: ['target'],
      properties: {
        target: { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'string' } } },
      },
    };
    assert.throws(() => createSession(gateway(), { ...base(), tools }), (err) => err instanceof TypeError && /type_text/.test(err.message));
  });

  test('1d. a doneTool that is not among the tools is a TypeError', () => {
    assert.throws(() => createSession(gateway(), { ...base(), doneTool: 'finish' }), (err) => err instanceof TypeError && /finish/.test(err.message));
    const withoutDone = sm.buildTools().filter((t) => t.name !== 'done');
    assert.throws(() => createSession(gateway(), { ...base(), tools: withoutDone }), TypeError);
  });

  test('1e. json mode: a schema whose action enum lacks the done value is a TypeError', () => {
    const schema = sm.actionSchema();
    schema.properties.action.enum = ['click', 'scroll'];
    assert.throws(() => createSession(gateway(), { ...jsonBase(), schema }), (err) => err instanceof TypeError && /done/.test(err.message));
    assert.throws(() => createSession(gateway(), { ...jsonBase(), doneValue: 'finished' }), TypeError, 'a doneValue the enum does not list');
    assert.throws(() => createSession(gateway(), { ...jsonBase(), actionKey: 'verb' }), TypeError, 'an actionKey the schema does not declare');
    const noSchema = jsonBase();
    delete noSchema.schema;
    assert.throws(() => createSession(gateway(), noSchema), TypeError);
    assert.throws(() => createSession(gateway(), { ...jsonBase(), schema: { type: 'object' } }), TypeError, 'a schema that is not flat');
  });

  test('1f. an unknown mode is a TypeError', () => {
    assert.throws(() => createSession(gateway(), { ...base(), mode: 'text' }), (err) => err instanceof TypeError && /mode/.test(err.message));
  });

  test('1g. every other bad option is a TypeError too', () => {
    const bad = [
      { role: '' },
      { role: 'no-such-role' },
      { tools: [] },
      { tools: 'click' },
      { tools: [...sm.buildTools(), sm.buildTools()[0]] },
      { tools: [{ name: 'click', description: '', parameters: sm.buildTools()[0].parameters }, ...sm.buildTools().slice(1)] },
      { maxSteps: 0 },
      { repeatLimit: 1 },
      { maxDoneRejections: -1 },
      { maxDoneRejections: 1.5 },
      { maxTokens: 0 },
      { toolChoice: 5 },
      { system: 7 },
    ];
    for (const over of bad) {
      assert.throws(() => createSession(gateway(), { ...base(), ...over }), TypeError, JSON.stringify(over).slice(0, 80));
    }
  });

  test('1h. valid options build a session with a history of one system message and no steps', () => {
    const tools = createSession(gateway(), base());
    assert.equal(tools.steps, 0);
    assert.equal(tools.history.length, 1);
    assert.equal(tools.history[0].role, 'system');
    assert.equal(typeof tools.next, 'function');
    const json = createSession(gateway(), jsonBase());
    assert.equal(json.history[0].role, 'system');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 2. Tools mode: the request, the tool results sent back, and a done claim.

describe('tools mode', () => {
  test('2a. an action comes back with its fingerprint; the next observation is the tool result; done needs the post-condition', async () => {
    const route = sm.scripted([sm.callOf('click', { node_id: 'n7' }), sm.callOf('done', { summary: 'Settings screen is open' })]);
    const { session, transport, postcondition } = open(route, { system: 'You drive one screen.' });

    const first = await session.next('Home screen ...');
    const action = { name: 'click', args: { node_id: 'n7' } };
    assert.deepEqual(first, { status: 'action', step: 1, action, fingerprint: fingerprint(action, 'Home screen ...') });
    assert.match(first.fingerprint, /^[0-9a-f]{16}$/);

    const [req1] = chats(transport);
    assert.equal(req1.url, `${sm.UI}/v1/chat/completions`);
    assert.equal(req1.body.model, 'ui-model');
    assert.equal(req1.body.tool_choice, 'required');
    assert.equal(req1.body.tools.length, 4);
    assert.deepEqual(
      req1.body.tools,
      sm.TOOLS.map((t) => toolDefinition(t.name, t.description, t.parameters)),
    );
    const [system, ...rest] = req1.body.messages;
    assert.equal(system.role, 'system');
    assert.ok(system.content.includes('You drive one screen.'));
    for (const tool of sm.TOOLS) {
      assert.ok(system.content.includes(tool.name), `the system message lists ${tool.name}`);
      assert.ok(system.content.includes(JSON.stringify(tool.parameters)), `the system message gives the schema of ${tool.name}`);
    }
    assert.deepEqual(rest, [{ role: 'user', content: 'Home screen ...' }]);
    assert.equal(postcondition.calls.length, 0, 'an action is not a claim');

    const second = await session.next('Settings screen ...');
    assert.deepEqual(second, { status: 'done', step: 2, claim: { name: 'done', args: { summary: 'Settings screen is open' } } });
    const [, req2] = chats(transport);
    assert.deepEqual(req2.body.messages.slice(1), [
      { role: 'user', content: 'Home screen ...' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'click', arguments: '{"node_id":"n7"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'Settings screen ...' },
    ]);
    assert.equal(postcondition.calls.length, 1);
    assert.deepEqual(postcondition.calls[0], [{ name: 'done', args: { summary: 'Settings screen is open' } }, 'Settings screen ...']);
    assert.equal(chats(transport).length, 2, 'one request per model turn');
  });

  test('2b. history is a copy and steps counts the actions the guard has seen', async () => {
    const { session } = open(sm.scripted([sm.callOf('click', { node_id: 'n1' }), sm.callOf('scroll', { direction: 'up' })]));
    await session.next('Home screen');
    await session.next('Home screen, scrolled');
    assert.equal(session.steps, 2);
    const copy = session.history;
    assert.deepEqual(copy.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'assistant']);
    copy.push({ role: 'user', content: 'tampered' });
    copy[1].content = 'tampered';
    assert.equal(session.history.length, 5);
    assert.equal(session.history[1].content, 'Home screen');
  });

  test('2c. a reply with two tool calls uses the first, and the history keeps one call with a session id and its result', async () => {
    const twoCalls = fx.ok({
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'srv_a', type: 'function', function: { name: 'click', arguments: '{"node_id":"n7"}' } },
              { id: 'srv_b', type: 'function', function: { name: 'scroll', arguments: '{"direction":"up"}' } },
            ],
          },
        },
      ],
      usage: fx.usage(10, 5),
    });
    const { session, transport } = open(sm.scripted([twoCalls, sm.callOf('scroll', { direction: 'down' })]));
    const first = await session.next('Home screen');
    assert.deepEqual(first.action, { name: 'click', args: { node_id: 'n7' } });
    await session.next('Settings screen');
    const [, req2] = chats(transport);
    const calls = req2.body.messages.filter((m) => m.tool_calls);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].tool_calls.length, 1);
    assert.equal(calls[0].tool_calls[0].id, 'call_1');
    assert.deepEqual(toolMessages(req2).map((m) => m.tool_call_id), ['call_1']);
  });

  test('2d. toolChoice and maxTokens are options of the request', async () => {
    const { session, transport } = open(sm.loopingModel(), { toolChoice: 'auto', maxTokens: 256 });
    await session.next('Home screen');
    const [req] = chats(transport);
    assert.equal(req.body.tool_choice, 'auto');
    assert.equal(req.body.max_tokens, 256);
  });

  test('2e. an observation that is not a string is a TypeError, and nothing is sent', async () => {
    const { session, transport } = open(sm.loopingModel());
    await assert.rejects(session.next(5), TypeError);
    await assert.rejects(session.next(undefined), TypeError);
    assert.equal(chats(transport).length, 0);
  });

  test('2f. a failure of the gateway leaves the history as it was, so the same observation can be sent again', async () => {
    const route = sm.scripted([fx.httpError(500, { error: { message: 'model failed to load' } }), sm.callOf('click', { node_id: 'n7' })]);
    const { session, transport } = open(route);
    const failed = await session.next('Home screen');
    assert.equal(failed.status, 'error');
    assert.equal(failed.kind, 'http');
    assert.match(failed.reason, /500/);
    assert.equal(session.history.length, 1, 'only the system message: the observation was not kept');
    assert.equal(session.steps, 0);
    const again = await session.next('Home screen');
    assert.equal(again.status, 'action');
    assert.equal(again.step, 1);
    const [, retry] = chats(transport);
    assert.deepEqual(retry.body.messages.slice(1), [{ role: 'user', content: 'Home screen' }], 'the observation went out once');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 3-5. Loop fingerprinting: the same call on the same state is "already applied", then a stop.

describe('loop fingerprinting', () => {
  const OBSERVATION = 'Home screen: button n7 "Open settings"';

  test('3. a model that repeats one call on one screen is told so on the third, and stopped on the fourth', async () => {
    const { session, transport } = open(sm.loopingModel());
    const one = await session.next(OBSERVATION);
    const two = await session.next(OBSERVATION);
    assert.deepEqual([one.status, one.step, two.status, two.step], ['action', 1, 'action', 2]);
    assert.equal(chats(transport).length, 2);

    const three = await session.next(OBSERVATION);
    assert.equal(three.status, 'error');
    assert.equal(three.kind, 'loop');
    assert.equal(three.step, 4);
    assert.equal(three.reason, LOOP_REASON);
    const requests = chats(transport);
    assert.equal(requests.length, 4, 'exactly four requests were made');
    assert.deepEqual(requests[3].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_3', content: alreadyAppliedMessage(2) });
    assert.deepEqual(requests[2].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_2', content: OBSERVATION });
    assert.equal(session.history.length, 5, 'an error leaves the history as the last action left it');
  });

  test('4. a model that changes its action after "already applied" is not stopped', async () => {
    const { session, transport } = open(sm.loopThenRecover());
    await session.next(OBSERVATION);
    await session.next(OBSERVATION);
    const third = await session.next(OBSERVATION);
    assert.equal(third.status, 'action');
    assert.equal(third.step, 4);
    assert.deepEqual(third.action, { name: 'scroll', args: { direction: 'down' } });
    assert.equal(chats(transport).length, 4);
    assert.equal(chats(transport)[3].body.messages.at(-1).content, alreadyAppliedMessage(2));

    const next = await session.next('Home screen, scrolled');
    assert.equal(next.status, 'action');
    const requests = chats(transport);
    assert.deepEqual(requests[4].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_4', content: 'Home screen, scrolled' });
    assert.deepEqual(
      toolMessages(requests[4]).map((m) => m.tool_call_id),
      ['call_1', 'call_2', 'call_3', 'call_4'],
      'every call has exactly one result, the injected one included',
    );
  });

  test('5. the same action on a screen that keeps changing is progress; only maxSteps ends it', async () => {
    const { session, transport } = open(sm.loopingModel(), { maxSteps: 12 });
    for (let i = 1; i <= 12; i += 1) {
      const out = await session.next(`Screen ${i}`);
      assert.equal(out.status, 'action', `step ${i}`);
      assert.equal(out.step, i);
    }
    const stop = await session.next('Screen 13');
    assert.equal(stop.status, 'error');
    assert.equal(stop.kind, 'max_steps');
    assert.equal(stop.step, 13);
    assert.match(stop.reason, /max steps 12/);
    const requests = chats(transport);
    assert.equal(requests.length, 13);
    for (const request of requests) {
      assert.deepEqual(
        toolMessages(request).filter((m) => m.content.startsWith('Already applied')),
        [],
        'no injection on a changing screen',
      );
    }
  });

  test('5b. repeatLimit is an option: with 2 the second identical call is already the injection', async () => {
    const { session } = open(sm.loopingModel(), { repeatLimit: 2 });
    assert.equal((await session.next(OBSERVATION)).status, 'action');
    const second = await session.next(OBSERVATION);
    assert.equal(second.status, 'error');
    assert.equal(second.kind, 'loop');
    assert.equal(second.step, 3);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6-8. Plain text, calls written into the content, bad arguments: repaired, or asked again once, then reported.

describe('tool-call output', () => {
  test('6. plain text with tool_calls null is asked again once, then reported as no_tool_call; never done', async () => {
    const { session, transport, gateway, postcondition } = open(sm.plainTextModel());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'no_tool_call');
    assert.equal(out.step, 0);
    assert.match(out.reason, /plain text/);

    const requests = chats(transport);
    assert.equal(requests.length, 2, 'one corrective re-ask');
    assert.deepEqual(requests[1].body.messages.slice(-2), [
      { role: 'assistant', content: 'I clicked the button, the task is done.' },
      { role: 'user', content: PLAIN_TEXT_CORRECTION },
    ]);
    assert.equal(postcondition.calls.length, 0, 'plain text is not a claim, so the post-condition was never asked');

    const row = gateway.report().roles['ui-loop'];
    assert.equal(row.calls, 2);
    assert.equal(row.errors, 2);
    assert.deepEqual({ ...row.error_kinds }, { no_tool_call: 2 });
    assert.equal(row.retries, 1);
    assert.equal(session.history.length, 1, 'nothing was kept');
  });

  test('6b. a model that answers in plain text once and then calls a tool gets its action', async () => {
    const { session } = open(sm.scripted([sm.textOf('Let me look at the screen.'), sm.callOf('click', { node_id: 'n3' })]));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, { name: 'click', args: { node_id: 'n3' } });
    assert.equal(out.step, 1);
  });

  test('6c. a polite "done" in plain text is not a claim even when finish_reason is stop', async () => {
    const { session, postcondition } = open(sm.scripted([sm.textOf('Done. The settings screen is open.')]));
    const out = await session.next('Settings screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'no_tool_call');
    assert.equal(postcondition.calls.length, 0);
  });

  test('7. a call written into the content is recovered and counted as repaired', async () => {
    const { session, transport, gateway } = open(sm.toolCallInContentModel());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, { name: 'click', args: { node_id: 'n7' } });
    assert.equal(gateway.report().roles['ui-loop'].repaired, 1);
    await session.next('Settings screen');
    const [, req2] = chats(transport);
    assert.deepEqual(req2.body.messages[2], {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'click', arguments: '{"node_id":"n7"}' } }],
    });
  });

  test('8. arguments outside the schema are asked again once, naming the error', async () => {
    const { session, transport, gateway } = open(sm.badArgsThenGood());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, { name: 'click', args: { node_id: 'n7' } });
    assert.equal(out.step, 1, 'the rejected call was not an action');

    const requests = chats(transport);
    assert.equal(requests.length, 2);
    const [echo, correction] = requests[1].body.messages.slice(-2);
    assert.equal(echo.role, 'assistant');
    assert.match(echo.content, /click/);
    assert.match(echo.content, /n99/);
    assert.equal(correction.role, 'user');
    assert.match(correction.content, /node_id: value "n99" is not one of the declared values/);
    const row = gateway.report().roles['ui-loop'];
    assert.deepEqual({ ...row.error_kinds }, { schema: 1 });
    assert.equal(row.retries, 1);
    assert.equal(row.ok, 1);
  });

  test('8b. arguments that are still wrong after the re-ask are reported as schema', async () => {
    const { session, transport } = open(sm.scripted([sm.callOf('click', { node_id: 'n99' })]));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'schema');
    assert.match(out.reason, /node_id/);
    assert.equal(chats(transport).length, 2, 'asked again once, not twice');
  });

  test('8c. arguments cut off mid-object are asked again once; a clean call after that is an action', async () => {
    const { session, transport } = open(sm.scripted([sm.callOf('click', '{"node_id": '), sm.callOf('click', { node_id: 'n9' })]));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, { name: 'click', args: { node_id: 'n9' } });
    assert.equal(chats(transport).length, 2);
  });

  test('8d. a tool the session did not offer is malformed; the re-ask lists the tools that exist', async () => {
    const { session, transport } = open(sm.scripted([sm.callOf('hover', { node_id: 'n7' })]));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
    assert.match(out.reason, /unknown tool "hover"/);
    const correction = chats(transport)[1].body.messages.at(-1);
    assert.equal(correction.role, 'user');
    assert.match(correction.content, /allowed tools: click, type_text, scroll, done/);
  });

  test('8e. a damaged call is repaired by the shim without a re-ask', async () => {
    const { session, transport, gateway } = open(sm.scripted([sm.callOf('click', '{"node_id": "n7",}')]));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action.args, { node_id: 'n7' });
    assert.equal(chats(transport).length, 1);
    assert.equal(gateway.report().roles['ui-loop'].repaired, 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 9-10. "Done" is a claim: the caller's post-condition has to hold before the session reports it.

describe('post-conditions', () => {
  const REJECTION = 'Not done: route did not change. Continue.';

  test('9. a claim the post-condition rejects is fed back as a tool result; the model carries on, and a later claim that holds is done', async () => {
    const postcondition = spy((claim, observation) => (postcondition.calls.length === 1 ? { ok: false, reason: 'route did not change' } : true));
    const { session, transport } = open(sm.doneTooEarly(), { postcondition });

    const first = await session.next('Home screen');
    assert.equal(first.status, 'action', 'the rejected claim is not returned; the next action is');
    assert.deepEqual(first.action, { name: 'click', args: { node_id: 'n3' } });
    assert.equal(first.step, 2, 'the rejected claim was a step');
    assert.equal(postcondition.calls.length, 1);
    assert.deepEqual(postcondition.calls[0], [{ name: 'done', args: { summary: 'Settings screen is open' } }, 'Home screen']);

    const [, req2] = chats(transport);
    assert.deepEqual(req2.body.messages.at(-1), { role: 'tool', tool_call_id: 'call_1', content: REJECTION });

    const second = await session.next('Settings screen');
    assert.deepEqual(second, { status: 'done', step: 3, claim: { name: 'done', args: { summary: 'Settings screen is open' } } });
    assert.equal(postcondition.calls.length, 2);
    const [, , req3] = chats(transport);
    assert.deepEqual(
      toolMessages(req3).map((m) => [m.tool_call_id, m.content]),
      [['call_1', REJECTION], ['call_2', 'Settings screen']],
      'every call has exactly one result',
    );
  });

  test('10. a model that keeps claiming done is stopped after maxDoneRejections rejections, with the post-condition reason', async () => {
    const postcondition = spy({ ok: false, reason: 'route did not change' });
    const { session, transport } = open(sm.stubbornDone(), { postcondition, maxDoneRejections: 2 });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'postcondition');
    assert.equal(out.step, 3);
    assert.match(out.reason, /route did not change/);
    assert.match(out.reason, /3 done claims/);
    assert.equal(postcondition.calls.length, 3, 'the third claim is the one that ends it');
    assert.equal(chats(transport).length, 3);
    assert.equal(session.history.length, 1, 'no claim was kept');
    assert.deepEqual(chats(transport)[2].body.messages.at(-1), { role: 'tool', tool_call_id: 'call_2', content: REJECTION });
  });

  test('10b. maxDoneRejections 0 ends at the first rejected claim', async () => {
    const { session, postcondition } = open(sm.stubbornDone(), { postcondition: spy(false), maxDoneRejections: 0 });
    const out = await session.next('Home screen');
    assert.equal(out.kind, 'postcondition');
    assert.match(out.reason, /1 done claim:/);
    assert.equal(postcondition.calls.length, 1);
  });

  test('10c. the rejection count belongs to the session: a rejected claim on a later turn still counts', async () => {
    const { session, postcondition } = open(sm.stubbornDone(), { postcondition: spy(false), maxDoneRejections: 1 });
    // turn 1: claim a (rejected, 1 of 1), claim b (rejected, 2 > 1) -> error
    const first = await session.next('Home screen');
    assert.equal(first.kind, 'postcondition');
    const second = await session.next('Home screen');
    assert.equal(second.kind, 'postcondition', 'the budget is spent for the whole session');
    assert.equal(postcondition.calls.length, 3);
  });

  test('10d. the same claim on the same screen is "already applied" on the third and not asked again; the fourth stops as a loop', async () => {
    const { session, transport, postcondition } = open(sm.scripted([sm.callOf('done', { summary: 'x' })]), {
      postcondition: spy(false),
      maxDoneRejections: 5,
    });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'loop');
    assert.equal(out.step, 4);
    assert.equal(postcondition.calls.length, 2, 'the loop guard runs first: the third identical claim is not re-checked');
    assert.equal(chats(transport)[3].body.messages.at(-1).content, alreadyAppliedMessage(2));
  });

  test('10e. rejected claims count as steps: maxSteps ends a model that keeps claiming', async () => {
    const { session } = open(sm.stubbornDone(), { postcondition: spy(false), maxDoneRejections: 10, maxSteps: 3 });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'max_steps');
    assert.equal(out.step, 4);
  });

  test('9b. a post-condition answers true, { ok: true }, false or { ok: false, reason }; nothing else holds', async () => {
    const cases = [
      [true, true, null],
      [{ ok: true }, true, null],
      [false, false, 'the post-condition does not hold'],
      [{ ok: false }, false, 'the post-condition does not hold'],
      [{ ok: false, reason: '  the dialog is still open.  ' }, false, 'the dialog is still open'],
      [undefined, false, 'the post-condition answered in an unexpected shape'],
      [null, false, 'the post-condition answered in an unexpected shape'],
      ['yes', false, 'the post-condition answered in an unexpected shape'],
      [1, false, 'the post-condition answered in an unexpected shape'],
      [{ ok: 'true' }, false, 'the post-condition answered in an unexpected shape'],
    ];
    for (const [answer, holds, reason] of cases) {
      const { session } = open(sm.stubbornDone(), { postcondition: () => answer, maxDoneRejections: 0 });
      const out = await session.next('Home screen');
      const label = `answer ${JSON.stringify(answer)}`;
      if (holds) {
        assert.equal(out.status, 'done', label);
      } else {
        assert.equal(out.kind, 'postcondition', label);
        assert.ok(out.reason.endsWith(reason), `${label}: ${out.reason}`);
      }
    }
  });

  test('9c. an async post-condition is awaited', async () => {
    const { session } = open(sm.stubbornDone(), { postcondition: async () => ({ ok: true }) });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'done');
  });

  test('9d. a post-condition that throws or rejects is a rejection with the first line of its message', async () => {
    for (const postcondition of [
      () => {
        throw new Error('the checker crashed\n    at somewhere');
      },
      async () => {
        throw new Error('the checker crashed\n    at somewhere');
      },
    ]) {
      const { session, transport } = open(sm.doneTooEarly(), { postcondition: spy(postcondition) });
      const out = await session.next('Home screen');
      assert.equal(out.status, 'action', 'a throw is fed back like any other rejection, and the model goes on');
      const [, req2] = chats(transport);
      assert.equal(req2.body.messages.at(-1).content, 'Not done: postcondition threw: the checker crashed. Continue.');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 11. Json mode: the same loop, with a flat json_schema reply instead of a tool call.

describe('json mode', () => {
  const options = (over = {}) => ({ mode: 'json', schema: sm.actionSchema(), tools: undefined, ...over });
  const click = { action: 'click', node_id: 'n7', summary: '' };
  const done = { action: 'done', node_id: '', summary: 'Settings screen is open' };

  test('11. an action value is returned, and a done value with a holding post-condition ends the session', async () => {
    const { session, transport, postcondition } = open(sm.jsonActionModel([click, done]), options({ system: 'You drive one screen.' }));

    const first = await session.next('Home screen ...');
    assert.deepEqual(first, { status: 'action', step: 1, action: click, fingerprint: fingerprint(click, 'Home screen ...') });

    const [req1] = chats(transport);
    assert.equal(req1.body.tools, undefined, 'json mode sends no tools');
    assert.equal(req1.body.tool_choice, undefined);
    assert.deepEqual(req1.body.response_format, { type: 'json_schema', json_schema: { name: 'action', strict: true, schema: sm.actionSchema() } });
    const [system, ...rest] = req1.body.messages;
    assert.equal(system.role, 'system');
    assert.ok(system.content.includes('You drive one screen.'));
    assert.ok(system.content.includes(JSON.stringify(sm.actionSchema())), 'the schema is in the prompt too');
    assert.deepEqual(rest, [{ role: 'user', content: 'Home screen ...' }]);

    const second = await session.next('Settings screen ...');
    assert.deepEqual(second, { status: 'done', step: 2, claim: done });
    const [, req2] = chats(transport);
    assert.deepEqual(req2.body.messages.slice(1), [
      { role: 'user', content: 'Home screen ...' },
      { role: 'assistant', content: JSON.stringify(click) },
      { role: 'user', content: 'Settings screen ...' },
    ]);
    assert.deepEqual(postcondition.calls, [[done, 'Settings screen ...']]);
  });

  test('11b. a done value the post-condition rejects is answered with a user message, and the model carries on', async () => {
    const postcondition = spy((claim) => (postcondition.calls.length === 1 ? { ok: false, reason: 'route did not change' } : true));
    const { session, transport } = open(sm.jsonActionModel([done, click]), options({ postcondition }));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, click);
    assert.deepEqual(chats(transport)[1].body.messages.slice(-2), [
      { role: 'assistant', content: JSON.stringify(done) },
      { role: 'user', content: 'Not done: route did not change. Continue.' },
    ]);
  });

  test('11c. the loop guard works the same: "already applied" is a user message, then a stop', async () => {
    const { session, transport } = open(sm.jsonActionModel([click]), options());
    await session.next('Home screen');
    await session.next('Home screen');
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'loop');
    assert.equal(out.step, 4);
    assert.deepEqual(chats(transport)[3].body.messages.at(-1), { role: 'user', content: alreadyAppliedMessage(2) });
  });

  test('11d. a reply that is not JSON is asked again once, with the reason; then reported as malformed', async () => {
    const prose = sm.scripted([sm.textOf('I will click the button now.')]);
    const { session, transport, gateway } = open(prose, options());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'malformed');
    const requests = chats(transport);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].body.messages.slice(-2)[0], { role: 'assistant', content: 'I will click the button now.' });
    assert.match(requests[1].body.messages.at(-1).content, /^Your reply was not usable: .*Reply again with only one JSON object that matches the schema\.$/);
    assert.equal(gateway.report().roles['ui-loop'].retries, 1);
  });

  test('11e. a value outside the schema is asked again once, then reported as schema', async () => {
    const { session, transport } = open(sm.jsonActionModel([{ action: 'hover', node_id: 'n7', summary: '' }]), options());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'error');
    assert.equal(out.kind, 'schema');
    assert.match(out.reason, /action: value "hover" is not one of the declared values/);
    assert.equal(chats(transport).length, 2);
  });

  test('11f. fenced or think-wrapped JSON is repaired, counted, and not asked again', async () => {
    const fenced = sm.scripted([fx.ok(fx.chatText(`<think>the button is n7</think>\n\`\`\`json\n${JSON.stringify(click)}\n\`\`\``))]);
    const { session, transport, gateway } = open(fenced, options());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action');
    assert.deepEqual(out.action, click);
    assert.equal(chats(transport).length, 1);
    assert.equal(gateway.report().roles['ui-loop'].repaired, 1);
  });

  test('11g. a tool call in json mode is malformed, not an action', async () => {
    const { session } = open(sm.scripted([sm.callOf('click', { node_id: 'n7' }), sm.jsonOf(click)]), options());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'action', 'the re-ask got a JSON reply');
    assert.deepEqual(out.action, click);
  });

  test('11h. actionKey and doneValue name the claim', async () => {
    const schema = sm.actionSchema();
    schema.properties.verb = { type: 'string', enum: ['press', 'finish'] };
    schema.required.push('verb');
    const finish = { action: 'click', node_id: 'n1', summary: 'all set', verb: 'finish' };
    const { session, postcondition } = open(sm.jsonActionModel([finish]), options({ schema, actionKey: 'verb', doneValue: 'finish' }));
    const out = await session.next('Home screen');
    assert.equal(out.status, 'done');
    assert.deepEqual(out.claim, finish);
    assert.equal(postcondition.calls.length, 1);
  });

  test('11i. a skipped host is skipped in json mode too', async () => {
    const { session, transport } = open({ [sm.MODELS_UI]: fx.unreachable('ECONNREFUSED') }, options());
    const out = await session.next('Home screen');
    assert.equal(out.status, 'skipped');
    assert.equal(chats(transport).length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 12-13. A host that is not there, and where every request goes.

describe('the gateway applies to loop roles', () => {
  test('12. a ui host that is unreachable skips the turn: no chat request, no post-condition', async () => {
    const { session, transport, postcondition } = open({ [sm.MODELS_UI]: fx.unreachable('ECONNREFUSED') });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'skipped');
    assert.match(out.reason, /host ui \(AOFORGE_LLM_UI_URL\): unreachable \(ECONNREFUSED\)/);
    assert.equal(chats(transport).length, 0);
    assert.equal(postcondition.calls.length, 0);
    assert.equal(session.history.length, 1);
    assert.equal(session.steps, 0);
  });

  test('13. every request goes to the ui host through the gateway, and the report has the loop role wall time and tokens', async () => {
    const { session, transport, gateway } = open(sm.loopingModel());
    const obs = 'Home screen';
    await session.next(obs);
    await session.next(obs);
    await session.next(obs); // injection, then stop: two more requests

    const posts = transport.calls.filter((call) => call.method === 'POST');
    assert.equal(posts.length, 4);
    for (const call of posts) assert.equal(call.url, `${fx.FIXTURE_URLS.ui}/v1/chat/completions`);
    assert.ok(posts.every((call) => call.body.model === 'ui-model'));

    const row = gateway.report().roles['ui-loop'];
    assert.equal(row.calls, 4);
    assert.equal(row.wall_ms, 4 * 40, 'wall time of the loop role, on the fake clock');
    assert.equal(row.prompt_tokens, 40);
    assert.equal(row.completion_tokens, 20);
    assert.equal(row.tokens_reported, 'all');
    assert.match(gateway.formatReport(), /ui-loop/);
  });

  test('13b. a session never calls the transport itself: with the gateway replaced, the replacement sees every turn', async () => {
    const seen = [];
    const stub = {
      roles: ['ui-loop'],
      async complete(request, hooks) {
        seen.push({ request, hooks });
        return { status: 'skipped', role: request.role, host: 'ui', reason: 'host ui (AOFORGE_LLM_UI_URL): unreachable (ECONNREFUSED)' };
      },
    };
    const session = createSession(stub, { role: 'ui-loop', tools: sm.buildTools(), postcondition: () => true });
    const out = await session.next('Home screen');
    assert.equal(out.status, 'skipped');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].request.role, 'ui-loop');
    assert.equal(typeof seen[0].hooks.inspect, 'function');
  });

  test('13c. a gateway answer that is not ok, skipped or error is an internal error, never an action or a pass', async () => {
    const answers = [
      { status: 'pass' },
      { status: 'ok' },
      { status: 'ok', inspected: { ok: false } },
      undefined,
      'ok',
    ];
    for (const answer of answers) {
      const stub = { roles: ['ui-loop'], complete: async () => answer };
      const session = createSession(stub, { role: 'ui-loop', tools: sm.buildTools(), postcondition: () => true });
      const out = await session.next('Home screen');
      assert.equal(out.status, 'error', JSON.stringify(answer));
      assert.equal(out.kind, 'internal', JSON.stringify(answer));
      assert.equal(session.steps, 0);
    }
  });
});
