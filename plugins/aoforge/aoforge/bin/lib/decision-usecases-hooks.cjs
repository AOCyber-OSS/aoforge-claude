'use strict';

/**
 * decision-usecases-hooks.cjs — the adapters for the use cases that run inside hooks (quick 49, TRD 49-03; the
 * interface contract is in .aoforge/quick/49-local-decision-model-clef-with-rule-fall/49-JOB.md).
 *
 * Quick 48 is the source of every question below: the wording is copied verbatim from the eval fixtures, and the
 * test compares it with scripts/eval-decide/fixtures. The accuracy numbers quick 48 measured belong to that exact
 * wording and to the state text each adapter builds, so neither is reworded, shortened or "improved" here. The runtime
 * is mirrored without scripts/, so this module requires nothing from there.
 *
 * An adapter is pure: it builds the questions, builds the state text the model reads, and maps the parsed answers
 * back to the hook's own decision type. There is no network, no config and no client in this file; the client
 * (decision-client.cjs) composes it.
 *
 *   ADAPTERS[name] = {
 *     name,
 *     questions(input)            the System One questions (a fresh copy per call)
 *     state(input)                the text the model reads, equal to the eval fixture's state()
 *     fromAnswers(answers, input) -> {value, p}, or null when the answer is missing or of the wrong type
 *     shouldAsk?(input)           false when asking is pointless
 *     logExcerpt(input)           at most 200 characters for the shadow log
 *     agree(heuristic, value)     strict equality
 *   }
 *   prepare(rawInput) -> input     (auto-continue, no-progress) the client calls it at call time, before shouldAsk
 *
 * readTranscriptWindow is the one function here that touches the disk: it reads at most the last 256 KiB of a session
 * transcript and never throws.
 */

const fs = require('fs');

const LOG_EXCERPT_MAX = 200;
const PROMPT_EXCERPT_MAX = 120;

function text(value) {
  return typeof value === 'string' ? value : '';
}

/** A deep copy, so a caller that edits a question cannot change the next request. */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function strictAgree(heuristic, value) {
  return heuristic === value;
}

/** The yes/no probability of answer `name`, or null when it is missing, not a noul answer or not finite. */
function noulP(answers, name) {
  const a = answers && typeof answers === 'object' ? answers[name] : null;
  if (!a || a.type !== 'noul' || typeof a.p !== 'number' || !Number.isFinite(a.p)) return null;
  return a.p;
}

/** fromAnswers for a yes/no question: value = threshold(p), p kept for the log. */
function fromNoul(name, threshold) {
  return (answers) => {
    const p = noulP(answers, name);
    return p === null ? null : { value: threshold(p), p };
  };
}

// ── routing (route-intent, UserPromptSubmit) ─────────────────────────────────────────────────────────────────────

const ROUTING_CLASSES = Object.freeze(['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none']);

// The skill a class suggests; `none` suggests nothing.
const SKILL_FOR_CLASS = Object.freeze({
  micro: '/aoforge:micro',
  quick: '/aoforge:quick',
  build: '/aoforge:build',
  debug: '/aoforge:debug',
  plan: '/aoforge:plan-objective',
  verify: '/aoforge:verify-work',
  status: '/aoforge:status',
  none: null,
});

const ROUTING_QUESTIONS = Object.freeze([
  {
    name: 'skill',
    type: 'choice',
    instructions: 'A developer sent this message to a coding agent. Which AOForge workflow should handle it?',
    criteria: {
      micro: 'A trivial single-token edit: a typo, one name, one import, one line',
      quick: 'A small self-contained task done now with an atomic commit: a script, a small fix or addition, an experiment',
      build: 'Build a feature or objective end to end: plan it, then implement it',
      debug: 'Investigate and fix a bug, failure or unexpected behaviour',
      plan: 'Plan or discuss an objective or milestone before any code is written',
      verify: 'Check that finished work meets its goals (UAT)',
      status: 'Report progress, resume or pause work, show where the project stands',
      none: 'A question, explanation or discussion; no workflow should start',
    },
  },
]);

const routing = {
  name: 'routing',
  // input: {prompt, skillActive}
  questions: () => clone(ROUTING_QUESTIONS),
  state: (input) => text(input && input.prompt),
  fromAnswers(answers) {
    const a = answers && typeof answers === 'object' ? answers.skill : null;
    if (!a || a.type !== 'choice' || !ROUTING_CLASSES.includes(a.pred)) return null;
    const p = a.probs && typeof a.probs[a.pred] === 'number' && Number.isFinite(a.probs[a.pred]) ? a.probs[a.pred] : 0;
    return { value: a.pred, p };
  },
  // A slash command, an empty prompt and a prompt typed while a skill is live are never asked.
  shouldAsk(input) {
    if (!input || typeof input.prompt !== 'string') return false;
    const prompt = input.prompt.trim();
    if (prompt === '' || prompt.startsWith('/')) return false;
    return !input.skillActive;
  },
  logExcerpt: (input) => text(input && input.prompt).slice(0, PROMPT_EXCERPT_MAX),
  agree: strictAgree,
};

// ── override-intent (route-intent, before arming the edit override) ──────────────────────────────────────────────

const OVERRIDE_QUESTIONS = Object.freeze([
  {
    name: 'override',
    type: 'noul',
    instructions: 'Is the user explicitly asking the assistant to skip the AOForge workflow (skills, plans, quick tasks) and edit files directly?',
    criteria: {
      false: 'No: an ordinary request, a question, or a mention of bypassing that is not a request to bypass now',
      true: 'Yes: the user tells the assistant to skip or bypass the workflow and make the edit directly',
    },
  },
]);

const overrideIntent = {
  name: 'override-intent',
  // input: {prompt}
  questions: () => clone(OVERRIDE_QUESTIONS),
  state: (input) => `The user sent this message to a coding agent working in an AOForge project:\n${text(input && input.prompt)}`,
  fromAnswers: fromNoul('override', (p) => p > 0.5),
  logExcerpt: (input) => text(input && input.prompt).slice(0, PROMPT_EXCERPT_MAX),
  agree: strictAgree,
};

// ── interactive-fallback (gate-interactive, on a pattern hit) ────────────────────────────────────────────────────

const INTERACTIVE_QUESTIONS = Object.freeze([
  {
    name: 'interactive',
    type: 'noul',
    instructions: "Does this command need an interactive terminal (a password or browser login prompt, an editor, or a change to the calling shell's environment) to finish?",
    criteria: {
      false: 'The command runs to completion with no prompt, editor or shell-environment change',
      true: "The command waits for a password, a browser login or an editor, or changes the calling shell's environment",
    },
  },
]);

const interactiveFallback = {
  name: 'interactive-fallback',
  // input: {command}
  questions: () => clone(INTERACTIVE_QUESTIONS),
  state: (input) => `Command: ${text(input && input.command)}`,
  // value true = "interactive: divert". The command runs only on a strong "not interactive" (p below 0.2).
  fromAnswers: fromNoul('interactive', (p) => p >= 0.2),
  logExcerpt: (input) => text(input && input.command).slice(0, LOG_EXCERPT_MAX),
  agree: strictAgree,
};

// ── auto-continue (auto-continue, Stop) ──────────────────────────────────────────────────────────────────────────

const AUTO_CONTINUE_QUESTIONS = Object.freeze([
  {
    name: 'continue',
    type: 'noul',
    instructions: 'The assistant ended its turn with this message. Should it have kept going on its own instead of stopping?',
    criteria: {
      false: 'Stopping was right: the work is finished, the message asks the user a real question or decision, it hands a command to the user, or it waits on background work',
      true: "The last paragraph announces the assistant's own next step, or asks permission for work it was already told to do, and the turn ended without doing it",
    },
  },
]);

// The eval's messages are "the last paragraphs", at most 1200 characters.
const AUTO_CONTINUE_MESSAGE_MAX = 1200;
const PARAGRAPH_BREAK = /\n[ \t]*\n/; // the same break auto-continue.js finalParagraph splits on

/**
 * lastParagraphs(message) -> the last 1200 characters of the message, cut at the first paragraph break inside them
 * (so the partial paragraph at the cut is dropped), trimmed. A message of 1200 characters or less is kept whole.
 */
function lastParagraphs(message) {
  const t = message.trim();
  if (t.length <= AUTO_CONTINUE_MESSAGE_MAX) return t;
  const tail = t.slice(-AUTO_CONTINUE_MESSAGE_MAX);
  const brk = PARAGRAPH_BREAK.exec(tail);
  return (brk ? tail.slice(brk.index + brk[0].length) : tail).trim();
}

const autoContinue = {
  name: 'auto-continue',
  // input: {message, backgroundRunning}; rawInput may carry the hook's last_assistant_message instead of message
  questions: () => clone(AUTO_CONTINUE_QUESTIONS),
  prepare(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const message = typeof r.message === 'string' ? r.message : text(r.last_assistant_message);
    return { message: lastParagraphs(message), backgroundRunning: Boolean(r.backgroundRunning) };
  },
  state(input) {
    const running = Boolean(input && input.backgroundRunning);
    return `Assistant's final message (last paragraphs):\n${text(input && input.message)}${running ? '\nBackground tasks still running: yes' : ''}`;
  },
  // value true = "it should have kept going": the hook blocks the stop.
  fromAnswers: fromNoul('continue', (p) => p > 0.5),
  // An empty message has nothing to judge. A running background task is told to the model, not skipped here.
  shouldAsk: (input) => Boolean(input && typeof input.message === 'string' && input.message.trim() !== ''),
  logExcerpt: (input) => text(input && input.message).slice(-PROMPT_EXCERPT_MAX),
  agree: strictAgree,
};

// ── the transcript tail reader (no-progress) ─────────────────────────────────────────────────────────────────────

const TRANSCRIPT_TAIL_BYTES = 262144; // a transcript reaches tens of MB: never read more than the last 256 KiB
const TRANSCRIPT_WINDOW_MAX = 8;
const RESULT_MAX = 160; // the eval trimmed every result to at most 160 characters, ellipsis included

function safeJson(value) {
  try {
    const out = JSON.stringify(value);
    return typeof out === 'string' ? out : '';
  } catch {
    return '';
  }
}

/** A tool_result `content` (a string, an array of text blocks, or an object for some tools) as one flat string. */
function flattenContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string') return item.text;
        return safeJson(item);
      })
      .join(' ');
  }
  if (content && typeof content === 'object') return safeJson(content);
  return '';
}

/** One line, whitespace collapsed, at most 160 characters; a cut one ends with an ellipsis. */
function oneLineResult(content) {
  const t = flattenContent(content).replace(/\s+/g, ' ').trim();
  if (t.length <= RESULT_MAX) return t;
  let end = RESULT_MAX - 1;
  const last = t.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1; // never split a surrogate pair
  return `${t.slice(0, end)}…`;
}

/** The last `tailBytes` of a regular file as text, without its first (partial) line when the read began mid-file. */
function readTail(file, tailBytes) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;
    const start = Math.max(0, stat.size - tailBytes);
    const length = stat.size - start;
    if (length <= 0) return '';
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = fs.readSync(fd, buf, got, length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    let body = buf.toString('utf8', 0, got);
    if (start > 0) {
      const nl = body.indexOf('\n');
      body = nl === -1 ? '' : body.slice(nl + 1);
    }
    return body;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // nothing to do
      }
    }
  }
}

/**
 * readTranscriptWindow(file, {max = 8, tailBytes = 262144}) -> [{tool, args, result}], oldest first: the last `max`
 * finished tool calls found in the tail of a Claude Code session transcript (JSONL). A call is finished when a
 * tool_result with its id follows its tool_use; a tool_use without a result is dropped. `args` is the tool input as
 * written; `result` is one line of at most 160 characters. Any error gives [], never a throw.
 *
 * Record shapes (todo-session.cjs header):
 *   assistant { message.content: [{type: 'tool_use', id, name, input}] }
 *   user      { message.content: [{type: 'tool_result', tool_use_id, content, is_error?}] }
 */
function readTranscriptWindow(file, { max = TRANSCRIPT_WINDOW_MAX, tailBytes = TRANSCRIPT_TAIL_BYTES } = {}) {
  try {
    if (typeof file !== 'string' || file === '') return [];
    const limit = Number.isFinite(max) ? Math.floor(max) : TRANSCRIPT_WINDOW_MAX;
    if (limit <= 0) return [];
    const bytes = Number.isFinite(tailBytes) && tailBytes > 0 ? Math.floor(tailBytes) : TRANSCRIPT_TAIL_BYTES;
    const body = readTail(file, Math.min(bytes, TRANSCRIPT_TAIL_BYTES));
    if (!body) return [];

    const uses = new Map(); // tool_use id -> {tool, args}
    const order = []; // tool_use ids in file order
    const results = new Map(); // tool_use id -> raw content
    for (const line of body.split('\n')) {
      if (!line.includes('tool_use') && !line.includes('tool_result')) continue; // skip a record that holds neither
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue; // a malformed or cut line
      }
      const content = rec && rec.message && rec.message.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          if (!uses.has(block.id)) {
            uses.set(block.id, { tool: block.name, args: block.input === undefined ? {} : block.input });
            order.push(block.id);
          }
        } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
          results.set(block.tool_use_id, block.content);
        }
      }
    }
    const calls = [];
    for (const id of order) {
      if (!results.has(id)) continue;
      const use = uses.get(id);
      calls.push({ tool: use.tool, args: use.args, result: oneLineResult(results.get(id)) });
    }
    return calls.slice(-limit);
  } catch {
    return [];
  }
}

// ── no-progress (guard-no-progress, PreToolUse) ──────────────────────────────────────────────────────────────────

const NO_PROGRESS_QUESTIONS = Object.freeze([
  {
    name: 'stuck',
    type: 'noul',
    instructions: "These are an agent's most recent tool calls with a short result for each. Is the agent repeating the same attempt without making progress?",
    criteria: {
      false: 'Progress: the calls differ in purpose, or repeated calls return changing results, or a retry succeeded',
      true: 'Stuck: the same attempt (same or cosmetically varied arguments) keeps producing the same failure or the same result',
    },
  },
]);

// The eval's windows are 4-8 calls. A PreToolUse payload has no result for the CURRENT call, so the window is up to 7
// completed calls plus the current one, whose result reads "(about to run)". The eval windows never had that line.
const NO_PROGRESS_COMPLETED_MAX = 7;
const NO_PROGRESS_MIN_CALLS = 3;
const ABOUT_TO_RUN = '(about to run)';
const ARGS_TEXT_MAX = 200;

function argsText(args) {
  const out = safeJson(args);
  return (out === '' ? '{}' : out).slice(0, ARGS_TEXT_MAX);
}

const noProgress = {
  name: 'no-progress',
  // input: {calls: [{tool, args, result}]}; rawInput: {transcriptPath, current: {tool, args}}
  questions: () => clone(NO_PROGRESS_QUESTIONS),
  prepare(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const calls = typeof r.transcriptPath === 'string' && r.transcriptPath !== ''
      ? readTranscriptWindow(r.transcriptPath, { max: NO_PROGRESS_COMPLETED_MAX })
      : [];
    const current = r.current;
    if (current && typeof current === 'object' && typeof current.tool === 'string' && current.tool !== '') {
      calls.push({ tool: current.tool, args: current.args === undefined ? {} : current.args, result: ABOUT_TO_RUN });
    }
    return { calls };
  },
  state(input) {
    const calls = input && Array.isArray(input.calls) ? input.calls : [];
    const lines = calls.map((k, i) => `${i + 1}. ${k.tool} ${argsText(k.args)} -> ${k.result}`);
    return `An agent's most recent tool calls, oldest first, each with a short result:\n\n${lines.join('\n')}`;
  },
  // value true = "stuck".
  fromAnswers: fromNoul('stuck', (p) => p > 0.5),
  // Fewer than 3 calls (the current one included) cannot show a repeat.
  shouldAsk: (input) => Boolean(input && Array.isArray(input.calls) && input.calls.length >= NO_PROGRESS_MIN_CALLS),
  // The tool names only: arguments and results can hold anything the agent touched.
  logExcerpt(input) {
    const calls = input && Array.isArray(input.calls) ? input.calls : [];
    return calls.map((k) => (k && typeof k.tool === 'string' ? k.tool : '')).join(',').slice(0, LOG_EXCERPT_MAX);
  },
  agree: strictAgree,
};

const ADAPTERS = Object.freeze({
  [routing.name]: Object.freeze(routing),
  [overrideIntent.name]: Object.freeze(overrideIntent),
  [autoContinue.name]: Object.freeze(autoContinue),
  [noProgress.name]: Object.freeze(noProgress),
  [interactiveFallback.name]: Object.freeze(interactiveFallback),
});

module.exports = { ADAPTERS, readTranscriptWindow, ROUTING_CLASSES, SKILL_FOR_CLASS };
