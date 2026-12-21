'use strict';

// Request building, response parsing and transport for Ollama's System One endpoint (POST /v1/systemone).
// buildRequest and parseResponse are pure; post and getJson are the only functions that touch the network, and they
// never throw. Needs a global fetch (Node 18+).
//
// A request holds an ORDERED OBJECT of questions keyed by name: noul (yes/no, answer is P(true)), choice (2-26 named
// options) and score (2-10 ordered levels). Shapes seen live are recorded in README.md.

class ParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ParseError';
  }
}

const NAME_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_QUESTIONS = 64;

function isPlainObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function validateQuestion(question) {
  const { name, type, criteria } = question;
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new RangeError(`question name ${JSON.stringify(name)}: expected 1-100 ASCII letters, digits, '_', '.' or '-'`);
  }
  if (typeof question.instructions !== 'string' || question.instructions.trim() === '') {
    throw new RangeError(`question ${name}: instructions must be a non-empty string`);
  }
  if (type === 'noul') {
    if (criteria === undefined) return;
    if (!isPlainObject(criteria) || typeof criteria.false !== 'string' || typeof criteria.true !== 'string') {
      throw new RangeError(`question ${name}: noul criteria must be {false, true} strings`);
    }
    return;
  }
  if (type === 'choice') {
    if (!isPlainObject(criteria)) throw new RangeError(`question ${name}: choice criteria must be an object`);
    const keys = Object.keys(criteria);
    if (keys.length < 2 || keys.length > 26) {
      throw new RangeError(`question ${name}: choice takes 2-26 options, got ${keys.length}`);
    }
    for (const k of keys) {
      if (typeof criteria[k] !== 'string' || criteria[k].trim() === '') {
        throw new RangeError(`question ${name}: option ${JSON.stringify(k)} has an empty description`);
      }
    }
    return;
  }
  if (type === 'score') {
    if (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > 10) {
      throw new RangeError(`question ${name}: score takes 2-10 levels`);
    }
    for (const [i, level] of criteria.entries()) {
      if (typeof level !== 'string' || level.trim() === '') {
        throw new RangeError(`question ${name}: level ${i} has an empty description`);
      }
    }
    return;
  }
  throw new RangeError(`question ${name}: unknown type ${JSON.stringify(type)}`);
}

/**
 * buildRequest(model, state, questions, {keepAlive}) -> the POST /v1/systemone body.
 * questions is an array of {name, type, instructions, criteria}; the body keys them by name in array order.
 */
function buildRequest(model, state, questions, opts = {}) {
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > MAX_QUESTIONS) {
    throw new RangeError(`a request takes 1-${MAX_QUESTIONS} questions, got ${Array.isArray(questions) ? questions.length : 'none'}`);
  }
  const body = { model, state, keep_alive: opts.keepAlive || '5m', questions: {} };
  for (const question of questions) {
    validateQuestion(question);
    if (Object.prototype.hasOwnProperty.call(body.questions, question.name)) {
      throw new RangeError(`duplicate question name ${question.name}`);
    }
    const out = { type: question.type, instructions: question.instructions };
    if (question.criteria !== undefined) out.criteria = question.criteria;
    body.questions[question.name] = out;
  }
  return body;
}

function finite(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function argmaxIndex(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i += 1) if (arr[i] > arr[best]) best = i;
  return best;
}

function parseNoul(name, a) {
  if (!finite(a.noul) || a.noul < 0 || a.noul > 1) {
    throw new ParseError(`answer ${name}: noul must be a number in [0, 1], got ${JSON.stringify(a.noul)}`);
  }
  return { type: 'noul', p: a.noul };
}

function parseChoice(name, a, question) {
  const options = Object.keys(question.criteria);
  if (typeof a.choice !== 'string' || !options.includes(a.choice)) {
    throw new ParseError(`answer ${name}: choice ${JSON.stringify(a.choice)} is not one of ${options.join(', ')}`);
  }
  const probs = {};
  const raw = isPlainObject(a.probabilities) ? a.probabilities : {};
  for (const opt of options) {
    const v = raw[opt];
    if (v !== undefined && !finite(v)) throw new ParseError(`answer ${name}: probability of ${opt} is not a number`);
    probs[opt] = v === undefined ? 0 : v;
  }
  return { type: 'choice', pred: a.choice, probs, confidence: finite(a.confidence) ? a.confidence : null };
}

function parseScore(name, a, question) {
  const levels = question.criteria.length;
  let probs;
  if (Array.isArray(a.probabilities)) probs = a.probabilities.slice();
  else if (isPlainObject(a.probabilities)) probs = Object.keys(a.probabilities).map((k) => a.probabilities[k]); // insertion order = level order
  else throw new ParseError(`answer ${name}: score probabilities missing`);
  if (probs.length !== levels) {
    throw new ParseError(`answer ${name}: ${probs.length} score probabilities for ${levels} levels`);
  }
  if (!probs.every(finite)) throw new ParseError(`answer ${name}: a score probability is not a number`);
  if (!finite(a.score)) throw new ParseError(`answer ${name}: score is not a number`);
  return {
    type: 'score',
    score: a.score,
    pred: argmaxIndex(probs),
    probs,
    confidence: finite(a.confidence) ? a.confidence : null,
    legend: isPlainObject(a.legend) ? a.legend : {},
  };
}

/**
 * parseResponse(json, questions) -> {answers: {[name]: normalized}, usage: {input_tokens, output_tokens, cached_tokens}}.
 * input_tokens is the SUM over the request's question prompts (each is the state plus one question); cached_tokens is the
 * response's prompt_eval_cached_count, the part of that sum the server's prompt cache already held (null when the server
 * does not report a count). A request whose cached_tokens equals input_tokens was a replay, not a computation.
 * Throws ParseError for a server error, a missing or mistyped answer, or an out-of-range value.
 */
function parseResponse(json, questions) {
  if (!isPlainObject(json)) throw new ParseError('response is not a JSON object');
  if (json.error !== undefined) {
    throw new ParseError(`server error: ${typeof json.error === 'string' ? json.error : JSON.stringify(json.error)}`);
  }
  if (!isPlainObject(json.answers)) throw new ParseError('response has no answers object');
  const answers = {};
  for (const question of questions) {
    const a = json.answers[question.name];
    if (!isPlainObject(a)) throw new ParseError(`no answer for question ${question.name}`);
    if (a.type !== question.type) {
      throw new ParseError(`answer ${question.name}: type ${JSON.stringify(a.type)}, expected ${question.type}`);
    }
    if (question.type === 'noul') answers[question.name] = parseNoul(question.name, a);
    else if (question.type === 'choice') answers[question.name] = parseChoice(question.name, a, question);
    else answers[question.name] = parseScore(question.name, a, question);
  }
  const u = isPlainObject(json.usage) ? json.usage : {};
  const cached = json.prompt_eval_cached_count;
  return {
    answers,
    usage: {
      input_tokens: finite(u.input_tokens) ? u.input_tokens : 0,
      output_tokens: finite(u.output_tokens) ? u.output_tokens : 0,
      cached_tokens: finite(cached) && cached >= 0 ? cached : null,
    },
  };
}

/** hasModel(tagNames, name) -> whether name is pulled; a name with no ':' also matches name + ':latest'. */
function hasModel(tagNames, name) {
  const wanted = name.includes(':') ? name : `${name}:latest`;
  return tagNames.includes(wanted);
}

async function request(method, baseUrl, path, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - t0) / 1e6;
  try {
    const res = await fetch(new URL(path, baseUrl), {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    let parseFailure = null;
    try {
      json = JSON.parse(text);
    } catch (e) {
      parseFailure = `non-JSON body: ${text.slice(0, 120)}`;
    }
    const error = res.ok
      ? parseFailure
      : `HTTP ${res.status}${json && typeof json.error === 'string' ? `: ${json.error}` : parseFailure ? ` (${parseFailure})` : ''}`;
    return { ok: res.ok && parseFailure === null, status: res.status, json, error, timedOut: false, ms: elapsed() };
  } catch (e) {
    const timedOut = controller.signal.aborted;
    const cause = e && e.cause;
    const causeCode = cause && (cause.code || (Array.isArray(cause.errors) && cause.errors[0] && cause.errors[0].code));
    const reason = timedOut ? `timeout after ${timeoutMs} ms` : causeCode || (cause && cause.message) || (e && e.message) || String(e);
    return { ok: false, status: 0, json: null, error: reason, timedOut, ms: elapsed() };
  } finally {
    clearTimeout(timer);
  }
}

/** post(baseUrl, path, body, timeoutMs) -> {ok, status, json, error, timedOut, ms}; never throws. */
function post(baseUrl, path, body, timeoutMs) {
  return request('POST', baseUrl, path, body, timeoutMs);
}

/** getJson(baseUrl, path, timeoutMs) -> the same shape as post, for a GET with no body. */
function getJson(baseUrl, path, timeoutMs) {
  return request('GET', baseUrl, path, undefined, timeoutMs);
}

module.exports = { buildRequest, parseResponse, hasModel, post, getJson, ParseError };
