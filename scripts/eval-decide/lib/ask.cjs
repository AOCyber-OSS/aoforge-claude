'use strict';

// The two request shapes of the decision-model eval, moved unchanged from quick 47's run.cjs except that they take the
// questions ARRAY of the case (fixture.QUESTIONS or fixture.questionsFor(c)) in place of the fixture:
//   askSystemOne(ctx, model, questions, state)  one POST /v1/systemone with every question
//   askChat(ctx, model, questions, state)       the SemIf-style baseline: the same questions put to a chat model with a
//                                               JSON-schema-constrained reply (POST /api/chat)
// ctx = {baseUrl, timeoutMs}. Both resolve to {ok: true, answers, usage, ms} or
// {ok: false, timedOut, error, ms} and never throw. usage is {input_tokens, output_tokens, cached_tokens}; a chat reply
// reports no cached count, so askChat leaves cached_tokens out.
//
//   resetModel(ctx, model)                      unload a System One model so its prompt cache is empty (quick 48-11)
//
// Why a reset: Ollama answers a System One request it has already seen from the model's prompt cache, with the same answer, a
// few ms later and no computation (prompt_eval_cached_count equals input_tokens). The request has no switch for that: it takes
// model, state, questions, images and keep_alive, and any other field is ignored (measured on 0.40.21: cache_prompt, options.seed,
// truncate and temperature left the count at 341 of 341). The cache lives in the loaded runner, so unloading the model is the
// one way to make a repeat a real computation; `keep_alive: "0"` on a System One request does that in the documented API.

const so = require('./systemone.cjs');

const KEEP_ALIVE = '10m';
const RESET_WAIT_MS = 15000;
const RESET_POLL_MS = 250;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** isLoaded(psJson, model) -> whether GET /api/ps lists the model (a name with no ':' also matches name:latest). */
function isLoaded(psJson, model) {
  const names = psJson && Array.isArray(psJson.models) ? psJson.models.map((m) => m && m.name).filter((n) => typeof n === 'string') : [];
  return so.hasModel(names, model);
}

// One tiny question about a text no fixture holds: the reset request and the warm-up share it, so that neither puts a
// prompt of the run into the model's cache.
const WARM_QUESTION = { name: 'reset', type: 'noul', instructions: 'Does the text hold any words?', criteria: { false: 'It is empty', true: 'It holds words' } };
const WARM_ITEM = Object.freeze({ state: 'cache reset', questions: Object.freeze([WARM_QUESTION]) });

/** resetRequest(model) -> the smallest valid System One body, asking the server to unload the model after the answer. */
function resetRequest(model) {
  return so.buildRequest(model, WARM_ITEM.state, WARM_ITEM.questions, { keepAlive: '0' });
}

/**
 * resetModel(ctx, model) -> {ok, wasLoaded, error}. A model that is not loaded needs nothing (its cache is already empty).
 * Otherwise one tiny request with keep_alive "0" is sent, and /api/ps is polled until the model is gone. Never throws.
 */
async function resetModel(ctx, model) {
  const before = await so.getJson(ctx.baseUrl, '/api/ps', 3000);
  if (!before.ok) return { ok: false, wasLoaded: null, error: `GET /api/ps: ${before.error}` };
  if (!isLoaded(before.json, model)) return { ok: true, wasLoaded: false, error: null };
  const res = await so.post(ctx.baseUrl, '/v1/systemone', resetRequest(model), ctx.timeoutMs);
  if (!res.ok) return { ok: false, wasLoaded: true, error: res.error };
  const deadline = Date.now() + RESET_WAIT_MS;
  for (;;) {
    const ps = await so.getJson(ctx.baseUrl, '/api/ps', 3000);
    if (ps.ok && !isLoaded(ps.json, model)) return { ok: true, wasLoaded: true, error: null };
    if (Date.now() > deadline) return { ok: false, wasLoaded: true, error: `the model was still loaded ${RESET_WAIT_MS} ms after a keep_alive 0 request` };
    await sleep(RESET_POLL_MS);
  }
}

async function askSystemOne(ctx, model, questions, state) {
  let body;
  try {
    body = so.buildRequest(model, state, questions, { keepAlive: KEEP_ALIVE });
  } catch (e) {
    return { ok: false, timedOut: false, error: `RangeError: ${e.message}`, ms: 0 };
  }
  const res = await so.post(ctx.baseUrl, '/v1/systemone', body, ctx.timeoutMs);
  if (!res.ok) return { ok: false, timedOut: res.timedOut, error: res.error, ms: res.ms };
  try {
    const parsed = so.parseResponse(res.json, questions);
    return { ok: true, answers: parsed.answers, usage: parsed.usage, ms: res.ms };
  } catch (e) {
    return { ok: false, timedOut: false, error: `${e.name}: ${e.message}`, ms: res.ms };
  }
}

function chatSchema(questions) {
  const properties = {};
  for (const q of questions) {
    if (q.type === 'noul') properties[q.name] = { type: 'boolean' };
    else if (q.type === 'choice') properties[q.name] = { type: 'string', enum: Object.keys(q.criteria) };
    else properties[q.name] = { type: 'integer', enum: q.criteria.map((_, i) => i) };
  }
  return { type: 'object', properties, required: questions.map((q) => q.name), additionalProperties: false };
}

function chatSystem(questions) {
  const parts = ['Answer every question about the text the user sends. Reply with JSON only.'];
  for (const q of questions) {
    parts.push(`\nQuestion ${q.name}: ${q.instructions}`);
    if (q.type === 'noul') {
      const c = q.criteria || {};
      parts.push(`true means: ${c.true || 'yes'}\nfalse means: ${c.false || 'no'}`);
    } else if (q.type === 'choice') {
      for (const [k, v] of Object.entries(q.criteria)) parts.push(`${k}: ${v}`);
    } else {
      q.criteria.forEach((v, i) => parts.push(`${i}: ${v}`));
    }
  }
  return parts.join('\n');
}

async function askChat(ctx, model, questions, state) {
  const body = {
    model,
    stream: false,
    think: false,
    options: { temperature: 0 },
    format: chatSchema(questions),
    messages: [{ role: 'system', content: chatSystem(questions) }, { role: 'user', content: state }],
  };
  const res = await so.post(ctx.baseUrl, '/api/chat', body, ctx.timeoutMs);
  if (!res.ok) return { ok: false, timedOut: res.timedOut, error: res.error, ms: res.ms };
  try {
    const reply = JSON.parse(res.json.message.content);
    const answers = {};
    for (const q of questions) {
      const v = reply[q.name];
      if (q.type === 'noul') {
        if (typeof v !== 'boolean') throw new Error(`${q.name}: not a boolean`);
        answers[q.name] = { type: 'noul', p: v ? 1 : 0 };
      } else if (q.type === 'choice') {
        const keys = Object.keys(q.criteria);
        if (!keys.includes(v)) throw new Error(`${q.name}: ${JSON.stringify(v)} is not an option`);
        answers[q.name] = { type: 'choice', pred: v, probs: Object.fromEntries(keys.map((k) => [k, k === v ? 1 : 0])), confidence: 1 };
      } else {
        if (!Number.isInteger(v) || v < 0 || v >= q.criteria.length) throw new Error(`${q.name}: ${JSON.stringify(v)} is not a level`);
        answers[q.name] = { type: 'score', score: v, pred: v, probs: q.criteria.map((_, i) => (i === v ? 1 : 0)), confidence: 1, legend: {} };
      }
    }
    return { ok: true, answers, usage: { input_tokens: res.json.prompt_eval_count || 0, output_tokens: res.json.eval_count || 0 }, ms: res.ms };
  } catch (e) {
    return { ok: false, timedOut: false, error: `ChatParse: ${e.message}`, ms: res.ms };
  }
}

module.exports = { askSystemOne, askChat, resetModel, isLoaded, resetRequest, chatSchema, chatSystem, KEEP_ALIVE, WARM_ITEM };
