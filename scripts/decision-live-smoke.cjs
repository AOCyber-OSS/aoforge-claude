#!/usr/bin/env node
'use strict';

/**
 * decision-live-smoke.cjs (quick 49, TRD 49-13): the live on / shadow / fallback matrix for the local decision model.
 *
 * It drives the ten wired use cases through their real entry points (the checkout's hooks and aof-tools.cjs, spawned
 * the way Claude Code spawns them) against the Ollama on this machine, and checks three things:
 *
 *   G1  mode on      every use case answers through its site: a `source: 'on'` record with a non-null value, and the
 *                    site's visible effect matches that value
 *   G2  shadow       every site prints exactly what it prints with decision off, and the detached worker logs a
 *                    `source: 'shadow'` model answer for every use case within 180 s
 *   G3  fallback     with the endpoint pointed at a closed loopback port every site prints exactly its decision-off
 *                    output, every record says `unavailable:down`, exactly one `decision-unavailable` notice is queued,
 *                    and the per-call overhead after the first call is under 25 ms at p50
 *
 * Agreement with the gold labels, latency, the shadow overhead and the "(about to run)" window difference are reported,
 * never gated: the model is about 90% accurate and that is not a wiring question.
 *
 * NOT A TEST. `npm test` must never reach Ollama, so this file is not named *.test.cjs and refuses to run under
 * `node --test` (NODE_TEST_CONTEXT set). Run it by hand:
 *
 *   node scripts/decision-live-smoke.cjs [--only <use case>] [--skip <n>] [--out <report.json>] [--keep] [--on-reps <n>]
 *
 * Ollama serves a repeated identical prompt from its prompt cache, so a second run of the same inputs reports a latency
 * far below what a first sight costs. `--skip <n>` takes the (n+1)th eligible case of each class (and the nth variant of
 * the two hand-built inputs) instead of the first, which gives unseen prompts for an honest latency run.
 *
 * Exit 0 when G1-G3 pass, 1 when one fails, 2 when the preflight fails (Ollama down, model absent, bad flag).
 *
 * Safety: the only hosts it talks to are 127.0.0.1 on the live Ollama port and on the closed fallback port; every URL
 * is asserted before it is used, and port 8080 is refused outright. It never pulls, creates, stops, unloads or
 * deletes a model. Every pass runs under a temp HOME, state dir and guard dir (removed at the end unless --keep), so
 * the real home and its state are never written. Builtins only, synchronous.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const LIB = path.join(REPO, 'plugins', 'aoforge', 'aoforge', 'bin', 'lib');
const HOOKS = path.join(REPO, 'plugins', 'aoforge', 'hooks');
const TOOLS = path.join(REPO, 'plugins', 'aoforge', 'aoforge', 'bin', 'aof-tools.cjs');
const FIXTURES = path.join(__dirname, 'eval-decide', 'fixtures');

const LIVE_URL = 'http://127.0.0.1:11434';
const CLOSED_URL = 'http://127.0.0.1:11499';
const MODEL = 'clef';
const SHADOW_WAIT_MS = 180000;
const OVERHEAD_LIMIT_MS = 25;
const TIMING_REPS = 3; // off and fallback calls are cheap (no model), so each is timed this many times
const USE_CASES = [
  'routing', 'override-intent', 'auto-continue', 'no-progress', 'interactive-fallback',
  'model-tier', 'change-size', 'summary-evidence', 'todo-dedupe', 'secret-vs-fixture',
];

// ---- small helpers ----

function say(line) {
  process.stderr.write(`${line}\n`);
}

function die(code, message) {
  process.stderr.write(`decision-live-smoke: ${message}\n`);
  process.exit(code);
}

/** Every URL this script builds goes through here: loopback, plain http, the live or the closed port, never port 8080. */
function assertAllowedUrl(url) {
  const u = new URL(url);
  const forbidden = /:8080(?![0-9])/.test(url);
  if (forbidden || u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !['11434', '11499'].includes(u.port)) {
    throw new Error(`refusing URL ${url}: only http://127.0.0.1 on port 11434 or 11499 is allowed`);
  }
  return url;
}

function pct(values, q) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
}
const median = (values) => pct(values, 0.5);
const fmt = (n, d = 0) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(d) : '-');
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const byId = (cases) => cases.slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
let SKIP = 0; // --skip: take the (SKIP+1)th eligible case instead of the first
const firstWhere = (cases, pred) => byId(cases).filter(pred)[SKIP] || null;
const fixture = (name) => require(path.join(FIXTURES, `${name}.cjs`));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function parseArgs(argv) {
  const o = { out: null, keep: false, only: null, onReps: 1, skip: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--keep') o.keep = true;
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--only') o.only = argv[++i];
    else if (a === '--on-reps') o.onReps = Number(argv[++i]);
    else if (a === '--skip') o.skip = Number(argv[++i]);
    else die(2, `unknown argument ${a}\nusage: node scripts/decision-live-smoke.cjs [--only <use case>] [--skip <n>] [--out <file>] [--keep] [--on-reps <n>]`);
  }
  if (o.only !== null && !USE_CASES.includes(o.only)) die(2, `--only: unknown use case ${o.only} (${USE_CASES.join(', ')})`);
  if (o.out !== null && !o.out) die(2, '--out needs a path');
  if (!Number.isInteger(o.onReps) || o.onReps < 1 || o.onReps > 10) die(2, '--on-reps needs an integer from 1 to 10');
  if (!Number.isInteger(o.skip) || o.skip < 0 || o.skip > 20) die(2, '--skip needs an integer from 0 to 20');
  return o;
}

// ---- Ollama preflight (GET only, through the checkout's own transport) ----

function httpGet(url) {
  assertAllowedUrl(url);
  const { request } = require(path.join(LIB, 'decision-transport.cjs'));
  return request({ method: 'GET', url, timeoutMs: 3000 });
}

const modelNames = (json) => ((json && Array.isArray(json.models)) ? json.models : []).map((m) => String(m.name || m.model || ''));
const isClef = (name) => name === MODEL || name.startsWith(`${MODEL}:`);

function preflight() {
  if (process.env.NODE_TEST_CONTEXT) die(2, 'refusing to run under node --test: this script talks to Ollama and is not a test');
  assertAllowedUrl(LIVE_URL);
  assertAllowedUrl(CLOSED_URL);
  const tags = httpGet(`${LIVE_URL}/api/tags`);
  if (!tags.ok) die(2, `Ollama is not reachable at ${LIVE_URL} (${tags.error}). Start Ollama; this script never starts it.`);
  if (!modelNames(tags.json).some(isClef)) die(2, `the model ${MODEL} is not in ${LIVE_URL}/api/tags. Make it available; this script never pulls a model.`);
  const ps = httpGet(`${LIVE_URL}/api/ps`);
  const loaded = ps.ok && modelNames(ps.json).some(isClef);
  if (!loaded) say(`NOTICE: ${MODEL} (about 18 GB) is not loaded; the warm-up request will load it into memory.`);
  return { loadedBefore: loaded };
}

// ---- worlds: a temp HOME, state dir, guard dir and project per pass ----

const mkTemp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function randomAlnum(n) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(n);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// Four hand-built variants, so a --skip run puts unseen text to the model. In each the SUMMARY evidences the first two
// truths and says nothing about the third: the hand-built gold is [true, true, false].
const VARIANTS = [
  {
    truths: [
      'Users can sign in with a password',
      'A session cookie is set on sign in',
      'Passwords are hashed with a per-user salt before storage',
    ],
    title: 'Sign in checks the password and sets a session cookie',
    bullets: [
      'Sign in checks the submitted password against the stored account',
      'The session cookie is set on a successful sign in',
    ],
  },
  {
    truths: [
      'The export command writes a CSV file with a header row',
      'The export command exits non-zero when the output path is unwritable',
      'Exports are compressed with gzip when --gzip is given',
    ],
    title: 'Export writes CSV with a header and fails on an unwritable path',
    bullets: [
      'The export command writes the rows to the CSV file with the header row first',
      'An unwritable output path makes the export command exit with status 1 and a message',
    ],
  },
  {
    truths: [
      'The cache returns the stored value for a key that has not expired',
      'The cache evicts the least recently used entry when it is full',
      'Expired entries are removed by a background sweep every minute',
    ],
    title: 'Cache returns live entries and evicts the least recently used one',
    bullets: [
      'A get on a live key returns the stored value',
      'A put on a full cache evicts the least recently used entry',
    ],
  },
  {
    truths: [
      'The webhook handler rejects a request with an invalid signature',
      'The webhook handler acknowledges a valid event with status 200',
      'Failed deliveries are retried with exponential backoff',
    ],
    title: 'Webhook handler checks signatures and acknowledges valid events',
    bullets: [
      'An invalid signature gets a 401 and nothing is processed',
      'A valid event is processed once and answered with status 200',
    ],
  },
];
const variant = () => VARIANTS[SKIP % VARIANTS.length];

const trdText = (truths) => `---
objective: 01-auth
requirements: [AUTH-01]
must_haves:
  truths:
${truths.map((t) => `    - "${t}"`).join('\n')}
  artifacts:
    - path: src/auth.js
      provides: sign in
---
<tasks>
<task type="auto"><name>one</name></task>
</tasks>
`;
const summaryText = (v) => `---
duration: 5min
---
# Auth Summary

**${v.title}**

## Accomplishments

${v.bullets.map((b) => `- ${b}`).join('\n')}

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: first | \`node --test one.test.js\` | 0 | PASS |
| 2: second | \`node --test two.test.js\` | 0 | PASS |

## Self-Check: PASSED
`;
const SUMMARY_GOLD = [true, true, false];

function todoFile(todo) {
  return `---\ntitle: ${todo.title}\narea: ${todo.area}\n---\n\n## Problem\n\n${todo.problem}\n`;
}

/**
 * makeWorld(label, kind, ctx) -> a project with its own HOME, state, guard and scratch dirs. kind: 'off' (decision
 * disabled), 'on', 'shadow' (every use case in that mode) or 'fallback' (on, endpoint = the closed port).
 */
function makeWorld(label, kind, ctx) {
  const w = {
    label,
    kind,
    root: mkTemp(`dls-${label}-project-`),
    home: mkTemp(`dls-${label}-home-`),
    state: mkTemp(`dls-${label}-state-`),
    guard: mkTemp(`dls-${label}-guard-`),
    scratch: mkTemp(`dls-${label}-scratch-`),
    seen: 0,
  };
  w.planning = path.join(w.root, '.aoforge');
  const mode = kind === 'shadow' ? 'shadow' : 'on';
  const decision = kind === 'off'
    ? { enabled: false }
    : { enabled: true, model: MODEL, baseUrl: LIVE_URL, useCases: Object.fromEntries(USE_CASES.map((n) => [n, mode])) };
  write(path.join(w.planning, 'config.json'), `${JSON.stringify({ decision }, null, 2)}\n`);
  write(path.join(w.planning, 'ROADMAP.md'), '');
  write(path.join(w.planning, 'objectives', '01-auth', '01-01-flow-TRD.md'), trdText(variant().truths));
  write(path.join(w.planning, 'objectives', '01-auth', '01-01-SUMMARY.md'), summaryText(variant()));
  write(path.join(w.root, 'src', 'auth.js'), 'module.exports = {};\n');
  // Two secret-shaped lines; the "real" value is built at run time from parts and lives only in this temp project.
  const real = ['sk', '_live_', randomAlnum(24)].join('');
  write(path.join(w.root, 'src', 'settings.js'), `const apiKey = "${real}";\n`);
  write(path.join(w.root, 'tests', 'fixtures', 'sample.js'), 'const apiKey = "dummy-value-for-tests";\n');
  for (const c of ctx.todoCases) write(path.join(w.planning, 'todos', 'pending', `${c.id}.md`), todoFile(c.a));
  w.env = { PATH: process.env.PATH, HOME: w.home, AOFORGE_DECISION_STATE_DIR: w.state, AOFORGE_PROGRESS_GUARD_DIR: w.guard };
  if (kind === 'fallback') w.env.AOFORGE_DECISION_BASE_URL = assertAllowedUrl(CLOSED_URL);
  spawnSync('git', ['init', '-q'], { cwd: w.root, env: { PATH: process.env.PATH, HOME: w.home } });

  const subs = [w.root, w.scratch, w.home, w.state, w.guard];
  w.normalize = (text) => {
    let t = String(text);
    for (const p of subs) t = t.split(p).join('<DIR>').split(p.replace(/^\/private/, '')).join('<DIR>');
    return t
      .replace(/h-[0-9a-f]{8}/g, 'h-<id>')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<time>');
  };
  return w;
}

function readRecords(world) {
  let names = [];
  try { names = fs.readdirSync(world.state).filter((n) => /^shadow-.*\.jsonl$/.test(n)).sort(); } catch { /* none yet */ }
  const out = [];
  for (const n of names) {
    for (const line of fs.readFileSync(path.join(world.state, n), 'utf8').split('\n')) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* a line cut by a concurrent append */ }
    }
  }
  return out;
}

/** The records appended since the last drain (the log is append-only). */
function drain(world) {
  const all = readRecords(world);
  const fresh = all.slice(world.seen);
  world.seen = all.length;
  return fresh;
}

function destroyWorld(world) {
  for (const d of [world.root, world.home, world.state, world.guard, world.scratch]) fs.rmSync(d, { recursive: true, force: true });
}

// ---- spawning ----

function spawnNode(world, file, args, input) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [file, ...args], {
    cwd: world.root, env: world.env, input: input === undefined ? '' : input, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ms: Number(process.hrtime.bigint() - t0) / 1e6 };
}

const hook = (name, world, payload) => spawnNode(world, path.join(HOOKS, name), [], JSON.stringify({ cwd: world.root, ...payload }));
const tools = (world, args) => spawnNode(world, TOOLS, ['--cwd', world.root, ...args]);

/** A timed step: its wall time, its normalized visible output, and the records it appended. */
function step(world, r, extra, prune) {
  let stdout = r.stdout;
  if (prune) {
    try {
      const j = JSON.parse(stdout);
      for (const k of prune) delete j[k];
      stdout = JSON.stringify(j);
    } catch { /* not JSON: compare as printed */ }
  }
  return { ms: r.ms, effect: { status: r.status, stdout: world.normalize(stdout), stderr: world.normalize(r.stderr), ...(extra || {}) }, recs: drain(world) };
}

const onRecs = (s, useCase) => s.recs.filter((r) => r.use_case === useCase && r.source === 'on' && r.value !== null && r.value !== undefined);
const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };

function writeTranscript(file, calls) {
  const lines = [];
  calls.forEach((c, i) => {
    const id = `tu_${i}`;
    lines.push(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: c.tool, input: c.args }] } }));
    lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: c.result }] } }));
  });
  write(file, lines.length ? `${lines.join('\n')}\n` : '');
}

// ---- the hooks' own rules, loaded read-only to pick eligible inputs ----

const INTERROGATIVE = /^\s*(?:why|how|can|could|would|should|is|are|does|did|do)\b/i; // route-intent's own rule
let hooksLib = null;
function hooksApi() {
  if (!hooksLib) {
    hooksLib = {
      matchIntent: require(path.join(HOOKS, 'route-intent.js')).matchIntent,
      hasOverridePhrase: require(path.join(HOOKS, 'lib', 'edit-override.js')).hasOverridePhrase,
      detectInteractive: require(path.join(HOOKS, 'gate-interactive.js')).detectInteractive,
      guard: require(path.join(LIB, 'progress-guard.cjs')),
      trailingRun: require(path.join(HOOKS, 'guard-no-progress.js')).trailingRun,
      IGNORED_TOOLS: require(path.join(HOOKS, 'guard-no-progress.js')).IGNORED_TOOLS,
      SKILL_FOR_CLASS: require(path.join(LIB, 'decision-usecases-hooks.cjs')).SKILL_FOR_CLASS,
      prefilterTodos: require(path.join(LIB, 'decision-usecases-cli.cjs')).prefilterTodos,
      parseTodo: require(path.join(LIB, 'decision-usecases-cli.cjs')).parseTodo,
    };
  }
  return hooksLib;
}

/** What the no-progress guard does at each call of a replayed window: a trip (warn at 3, stuck at 5) or a run point. */
function simulateGuard(calls) {
  const { guard, trailingRun, IGNORED_TOOLS } = hooksApi();
  let state = null;
  return calls.map((c) => {
    if (IGNORED_TOOLS.has(c.tool)) return { asked: false };
    const r = guard.record(state, { tool: c.tool, args: c.args });
    state = r.state;
    const runLen = trailingRun(state.recent, c.tool);
    const runPoint = !r.tripped && runLen >= 4 && runLen % 4 === 0 && runLen < guard.DEFAULT_WINDOW;
    return { asked: r.tripped || runPoint, tripped: r.tripped, level: r.level, runPoint };
  });
}

// ---- the ten use cases: pick inputs, run the real entry point, check the visible effect ----
//
// A spec: {marker, pick() -> inputs, steps(world, input, rep) -> [step], check(input, steps) -> [{visible, agree, note}]}.
// `check` looks only at mode-on records: `visible` is whether the site's effect matches the model's value, `agree`
// whether that value equals the gold label (null when there is none).

const SPECS = {
  routing: {
    marker: false,
    pick() {
      const { matchIntent, hasOverridePhrase } = hooksApi();
      // The hook asks only where matchIntent found nothing: no override phrase, not a slash command, not interrogative.
      const eligible = (c) => !hasOverridePhrase(c.prompt) && !/^\s*\//.test(c.prompt) && !INTERROGATIVE.test(c.prompt)
        && matchIntent(c.prompt, { skillActive: false }).length === 0;
      const f = fixture('routing');
      return [
        firstWhere(f.CASES, (c) => eligible(c) && c.gold.skill === 'none'),
        firstWhere(f.CASES, (c) => eligible(c) && c.gold.skill !== 'none'),
      ].filter(Boolean).map((c) => ({ id: c.id, prompt: c.prompt, gold: c.gold.skill }));
    },
    steps(world, input) {
      return [step(world, hook('route-intent.js', world, { hook_event_name: 'UserPromptSubmit', session_id: 'smoke', prompt: input.prompt }))];
    },
    check(input, steps) {
      const { SKILL_FOR_CLASS } = hooksApi();
      const s = steps[0];
      return onRecs(s, 'routing').map((rec) => {
        const skill = SKILL_FOR_CLASS[rec.value] || null;
        const advisory = skill !== null && typeof rec.p === 'number' && rec.p >= 0.5;
        return {
          visible: advisory ? s.effect.stdout.includes(skill) : s.effect.stdout === '',
          agree: rec.value === input.gold,
          note: `${rec.value} (gold ${input.gold})`,
        };
      });
    },
  },

  'override-intent': {
    marker: false,
    pick() {
      const { hasOverridePhrase } = hooksApi();
      const f = fixture('override-intent');
      return [
        firstWhere(f.CASES, (c) => hasOverridePhrase(c.prompt) && c.gold.override === true),
        firstWhere(f.CASES, (c) => hasOverridePhrase(c.prompt) && c.gold.override === false),
      ].filter(Boolean).map((c) => ({ id: c.id, prompt: c.prompt, gold: c.gold.override }));
    },
    steps(world, input) {
      const r = hook('route-intent.js', world, { hook_event_name: 'UserPromptSubmit', session_id: 'smoke', prompt: input.prompt });
      return [step(world, r, { marker: fs.existsSync(path.join(world.planning, '.edit-override')) })];
    },
    check(input, steps) {
      const s = steps[0];
      // Mode on may only withhold the marker: it is armed unless the model says "not a request".
      return onRecs(s, 'override-intent').map((rec) => ({
        visible: s.effect.marker === (rec.value !== false),
        agree: rec.value === input.gold,
        note: `${rec.value} (gold ${input.gold})`,
      }));
    },
  },

  'auto-continue': {
    marker: true,
    pick() {
      const f = fixture('auto-continue');
      return [
        firstWhere(f.CASES, (c) => c.gold.continue === true && c.background_running !== true),
        firstWhere(f.CASES, (c) => c.gold.continue === false && c.background_running !== true),
      ].filter(Boolean).map((c) => ({ id: c.id, message: c.message, gold: c.gold.continue }));
    },
    steps(world, input) {
      const r = hook('auto-continue.js', world, {
        hook_event_name: 'Stop', session_id: 'smoke', stop_hook_active: false, last_assistant_message: input.message, background_tasks: [],
      });
      return [step(world, r)];
    },
    check(input, steps) {
      const s = steps[0];
      return onRecs(s, 'auto-continue').map((rec) => ({
        visible: s.effect.stdout.includes('"decision":"block"') === (rec.value === true),
        agree: rec.value === input.gold,
        note: `${rec.value} (gold ${input.gold})`,
      }));
    },
  },

  'no-progress': {
    marker: false,
    pick() {
      const f = fixture('no-progress');
      // The counter trips at the 3rd and 5th identical call; the model is also asked at every 4th call of a same-tool
      // run (a run point). Take the first case of each class that trips, and the first that is asked at all.
      const tripped = (c) => simulateGuard(c.calls).some((x) => x.tripped);
      const asked = (c) => simulateGuard(c.calls).some((x) => x.asked);
      const picks = [
        firstWhere(f.CASES, (c) => c.gold.stuck === true && tripped(c)),
        firstWhere(f.CASES, (c) => c.gold.stuck === false && tripped(c)),
        firstWhere(f.CASES, (c) => c.gold.stuck === true && asked(c)),
        firstWhere(f.CASES, (c) => c.gold.stuck === false && asked(c)),
      ].filter(Boolean);
      return picks.filter((c, i) => picks.findIndex((d) => d.id === c.id) === i)
        .map((c) => ({ id: c.id, calls: c.calls, gold: c.gold.stuck }));
    },
    // Replays the window one PreToolUse call at a time; the transcript holds the calls before the current one.
    steps(world, input) {
      world.seq = (world.seq || 0) + 1; // a new session per replay: the guard's counter is kept per session
      const sid = `np-${input.id}-${world.label}-${world.seq}`;
      const tp = path.join(world.scratch, `${sid}.jsonl`);
      return input.calls.map((c, i) => {
        writeTranscript(tp, input.calls.slice(0, i));
        const r = hook('guard-no-progress.js', world, {
          hook_event_name: 'PreToolUse', session_id: sid, transcript_path: tp, tool_name: c.tool, tool_input: c.args,
        });
        return step(world, r);
      });
    },
    check(input, steps) {
      const trace = simulateGuard(input.calls);
      const out = [];
      steps.forEach((s, i) => {
        for (const rec of onRecs(s, 'no-progress')) {
          const t = trace[i] || {};
          const { stdout, stderr } = s.effect;
          let visible;
          if (t.tripped && t.level === 'warn') {
            visible = rec.value ? stderr.includes('No-progress guard') : (stdout === '' && stderr === '');
          } else if (t.tripped) {
            visible = rec.value ? stdout.includes('"permissionDecision":"ask"') : (stdout === '' && stderr.includes('local model judged'));
          } else {
            visible = rec.value ? stderr.includes('No-progress guard (local model)') : (stdout === '' && stderr === '');
          }
          out.push({ visible, agree: rec.value === input.gold, note: `call ${i + 1} ${t.tripped ? `trip ${t.level}` : 'run point'}: ${rec.value}` });
        }
      });
      return out;
    },
  },

  'interactive-fallback': {
    marker: false,
    pick() {
      const { detectInteractive } = hooksApi();
      const f = fixture('interactive-fallback');
      const hit = (c) => Boolean(detectInteractive(c.command));
      return [
        firstWhere(f.CASES, (c) => hit(c) && c.gold.interactive === true),
        firstWhere(f.CASES, (c) => hit(c) && c.gold.interactive === false),
      ].filter(Boolean).map((c) => ({ id: c.id, command: c.command, gold: c.gold.interactive }));
    },
    // Through pre-bash.js, the one registration of the Bash hooks.
    steps(world, input) {
      const r = hook('pre-bash.js', world, {
        hook_event_name: 'PreToolUse', session_id: 'smoke', tool_name: 'Bash', tool_input: { command: input.command },
      });
      const dir = path.join(world.root, '.aoforge-handoff', 'pending');
      const pending = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0;
      return [step(world, r, { pending })];
    },
    check(input, steps) {
      const s = steps[0];
      return onRecs(s, 'interactive-fallback').map((rec) => {
        const denied = s.effect.stdout.includes('"permissionDecision":"deny"');
        return {
          // value true = "needs a terminal" = the command is diverted; false = it runs, with no deny and no record.
          visible: denied === (rec.value === true) && s.effect.pending === (denied ? 1 : 0),
          agree: rec.value === input.gold,
          note: `${rec.value} (gold ${input.gold})`,
        };
      });
    },
  },

  'model-tier': {
    marker: false,
    pick() {
      const f = fixture('model-tier');
      // resolve-model knows only the roles of model-profiles.json (a fixture role like general-purpose is not one), and
      // floors the executor and the verdict agents at sonnet, which would hide a haiku answer.
      const known = Object.keys(require(path.join(REPO, 'plugins', 'aoforge', 'aoforge', 'references', 'model-profiles.json')).agents);
      const floored = new Set(['executor', 'verifier', 'job-checker']);
      return [
        firstWhere(f.CASES, (c) => c.gold.tier === 'haiku' && known.includes(c.role) && !floored.has(c.role)),
        firstWhere(f.CASES, (c) => c.gold.tier === 'opus' && known.includes(c.role)),
      ].filter(Boolean).map((c) => ({ id: c.id, role: c.role, focus: c.focus, text: c.text, gold: c.gold.tier }));
    },
    steps(world, input) {
      const args = ['resolve-model', input.role, '--task', input.text];
      if (input.focus) args.push('--focus', input.focus);
      return [step(world, tools(world, args))];
    },
    check(input, steps) {
      const s = steps[0];
      const j = parseJson(s.effect.stdout);
      return onRecs(s, 'model-tier').map((rec) => ({
        visible: Boolean(j) && j.tier_source === 'decision' && j.decision_tier === rec.value,
        agree: rec.value === input.gold,
        note: `${rec.value} -> tier ${j && j.tier} (gold ${input.gold})`,
      }));
    },
  },

  'change-size': {
    marker: false,
    pick() {
      const f = fixture('change-size');
      return [
        firstWhere(f.CASES, (c) => c.gold.size === 'micro'),
        firstWhere(f.CASES, (c) => c.gold.size === 'build'),
      ].filter(Boolean).map((c) => ({ id: c.id, desc: c.desc, gold: c.gold.size }));
    },
    // `init quick` asks two questions (the executor tier, then the size); only the size is checked here.
    steps(world, input) {
      return [step(world, tools(world, ['init', 'quick', input.desc]), undefined, ['timestamp', 'date'])];
    },
    check(input, steps) {
      const s = steps[0];
      const j = parseJson(s.effect.stdout);
      return onRecs(s, 'change-size').map((rec) => ({
        visible: Boolean(j) && Boolean(j.size_suggestion) && j.size_suggestion.size === rec.value,
        agree: rec.value === input.gold,
        note: `${rec.value} (gold ${input.gold})`,
      }));
    },
  },

  'summary-evidence': {
    marker: false,
    pick() {
      return [{ id: `hand-built-3-truths-v${SKIP % VARIANTS.length}`, gold: SUMMARY_GOLD }];
    },
    steps(world) {
      return [step(world, tools(world, ['verify', 'objective-evidence', '1']))];
    },
    check(input, steps) {
      const s = steps[0];
      const j = parseJson(s.effect.stdout);
      const evidence = j && j.trds && j.trds[0] && j.trds[0].model_evidence;
      return onRecs(s, 'summary-evidence').map((rec) => ({
        visible: Array.isArray(evidence) && same(evidence.map((e) => e.evidenced), rec.value),
        agree: same(rec.value, input.gold),
        note: `${JSON.stringify(rec.value)} (gold ${JSON.stringify(input.gold)})`,
      }));
    },
  },

  'todo-dedupe': {
    marker: false,
    pick() {
      const { prefilterTodos, parseTodo } = hooksApi();
      const f = fixture('todo-dedupe');
      // A case is asked about only when the prefilter keeps its pending todo.
      const asked = (c) => prefilterTodos(parseTodo(todoFile(c.b)), [{ stem: c.id, ...parseTodo(todoFile(c.a)) }], { max: 5 }).length === 1;
      return [
        firstWhere(f.CASES, (c) => asked(c) && c.gold.duplicate === true),
        firstWhere(f.CASES, (c) => asked(c) && c.gold.duplicate === false),
      ].filter(Boolean).map((c) => ({ id: c.id, a: c.a, b: c.b, gold: c.gold.duplicate }));
    },
    steps(world, input) {
      const draft = path.join(world.scratch, `draft-${input.id}.md`);
      write(draft, todoFile(input.b));
      const r = tools(world, ['todo', 'dedupe', '--from', draft, '--raw']);
      // `reason` says why the model was or was not used ('off', 'shadow', 'unavailable:down'), so it differs by mode on
      // purpose. The site's effect is {checked, duplicates}; the reason is kept apart and reported.
      const s = step(world, r, undefined, ['reason']);
      s.reason = (parseJson(r.stdout) || {}).reason;
      return [s];
    },
    check(input, steps) {
      const s = steps[0];
      const j = parseJson(s.effect.stdout);
      const recs = onRecs(s, 'todo-dedupe');
      if (!j || recs.length === 0) return [];
      const dups = Array.isArray(j.duplicates) ? j.duplicates : [];
      const predicted = dups.some((d) => d.stem === input.id);
      return [{
        visible: j.checked === recs.length && dups.length === recs.filter((r) => r.value === true).length,
        agree: predicted === input.gold,
        note: `${predicted ? 'duplicate' : 'distinct'} (gold ${input.gold ? 'duplicate' : 'distinct'})`,
      }];
    },
  },

  'secret-vs-fixture': {
    marker: false,
    pick() {
      return [{ id: 'sweep-two-lines', gold: { 'src/settings.js': true, 'tests/fixtures/sample.js': false } }];
    },
    steps(world) {
      return [step(world, tools(world, ['security', 'sweep', '--focus', 'secrets-and-code']))];
    },
    check(input, steps) {
      const s = steps[0];
      const j = parseJson(s.effect.stdout);
      const hits = j && Array.isArray(j.checks) ? j.checks.filter((c) => c.category === 'Secrets').flatMap((c) => c.hits) : [];
      return onRecs(s, 'secret-vs-fixture').map((rec) => {
        const h = hits.find((x) => rec.excerpt === `${x.file}:${x.line}`);
        return {
          visible: Boolean(h) && h.triage === (rec.value ? 'likely-real' : 'likely-fixture'),
          agree: h ? rec.value === input.gold[h.file] : null,
          note: h ? `${h.file}: ${h.triage}` : `no hit for ${rec.excerpt}`,
        };
      });
    },
  },
};

// ---- running a pass ----

function resetSite(world, spec) {
  const marker = path.join(world.planning, '.skill-active');
  if (spec.marker) {
    write(marker, JSON.stringify({ skill: 'smoke', started_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600000).toISOString() }));
  } else {
    fs.rmSync(marker, { force: true });
  }
  fs.rmSync(path.join(world.planning, '.edit-override'), { force: true });
  fs.rmSync(path.join(world.root, '.aoforge-handoff'), { recursive: true, force: true });
}

/** One input, `reps` times: the first rep's steps are the result, every rep's wall times are kept. */
function runInput(world, name, input, reps) {
  const spec = SPECS[name];
  let result = null;
  const ms = [];
  for (let rep = 0; rep < reps; rep += 1) {
    resetSite(world, spec);
    const steps = spec.steps(world, input, rep);
    ms.push(steps.map((s) => s.ms));
    if (rep === 0) result = steps;
  }
  resetSite(world, spec);
  fs.rmSync(path.join(world.planning, '.skill-active'), { force: true });
  return { steps: result, ms };
}

function runPass(world, plan, reps, log) {
  const pass = {};
  for (const name of plan.names) {
    pass[name] = {};
    for (const input of plan.inputs[name]) {
      log(`${world.kind}: ${name} / ${input.id}`);
      pass[name][input.id] = runInput(world, name, input, reps);
    }
  }
  return pass;
}

const effectsOf = (r) => r.steps.map((s) => s.effect);

// ---- reporting helpers ----

function notices(world) {
  const file = path.join(world.home, '.claude', 'aoforge', '.aoforge-notices.json');
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      if (node.key === 'decision-unavailable') found.push(node);
      else Object.values(node).forEach(walk);
    }
  };
  try { walk(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* no notices file */ }
  return found.length;
}

/** Warm the model before anything is timed: a probe, then one CLI call that waits through a cold load. */
function warmUp(ctx) {
  const world = makeWorld('warm', 'on', ctx);
  try {
    say('warm-up: decision probe');
    const probe = tools(world, ['decision', 'probe', '--raw']);
    const probed = parseJson(probe.stdout) || {};
    say('warm-up: one resolve-model call (waits through a cold load)');
    let call = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const t0 = Date.now();
      const r = tools(world, ['resolve-model', 'executor', '--task', 'rename a variable in one file']);
      call = { ms: Date.now() - t0, json: parseJson(r.stdout) };
      if (call.json && call.json.tier_source === 'decision') break;
    }
    const ps = httpGet(`${LIVE_URL}/api/ps`);
    const entry = ps.ok && Array.isArray(ps.json.models) ? ps.json.models.find((m) => isClef(String(m.name || m.model || ''))) : null;
    return {
      probeStatus: probed.status || null,
      warmMs: call.ms,
      answered: Boolean(call.json && call.json.tier_source === 'decision'),
      loaded: Boolean(entry),
      expiresAt: entry ? entry.expires_at || null : null,
    };
  } finally {
    destroyWorld(world);
  }
}

/** The "(about to run)" effect: the same no-progress window asked with and without its last, result-less line. */
function aboutToRun(world, count) {
  const { createClient } = require(path.join(LIB, 'decision-client.cjs'));
  const client = createClient({ planningDir: world.planning, env: world.env, home: world.home });
  const f = fixture('no-progress');
  const rows = [];
  for (const stuck of [true, false]) {
    for (const c of byId(f.CASES).filter((x) => x.gold.stuck === stuck && x.calls.length >= 4).slice(0, count)) {
      const done = c.calls.slice(0, -1);
      const cur = c.calls[c.calls.length - 1];
      const tp = path.join(world.scratch, `atr-${c.id}.jsonl`);
      writeTranscript(tp, done);
      const withLine = client.decide('no-progress', { transcriptPath: tp, current: { tool: cur.tool, args: cur.args } }, false);
      const without = client.decide('no-progress', { transcriptPath: tp }, false);
      rows.push({
        id: c.id,
        gold: stuck,
        withValue: withLine.source === 'model' ? withLine.value : null,
        withP: withLine.p,
        withoutValue: without.source === 'model' ? without.value : null,
        withoutP: without.p,
      });
    }
  }
  drain(world);
  return rows;
}

/** Poll the shadow log until every use case has a model answer from the detached worker, or the wait runs out. */
function waitForShadow(world, names, log) {
  const t0 = Date.now();
  const firstAt = {};
  for (;;) {
    const recs = readRecords(world);
    for (const n of names) {
      if (firstAt[n] === undefined && recs.some((r) => r.use_case === n && r.source === 'shadow' && r.value !== null && r.value !== undefined)) {
        firstAt[n] = Date.now() - t0;
        log(`shadow answer for ${n} after ${fmt(firstAt[n] / 1000, 1)} s`);
      }
    }
    if (names.every((n) => firstAt[n] !== undefined) || Date.now() - t0 >= SHADOW_WAIT_MS) break;
    sleepSync(2000);
  }
  // Let the worker finish its queue so none is left running when the temp dirs go.
  const jobsDir = path.join(world.state, 'jobs');
  const queued = () => { try { return fs.readdirSync(jobsDir).filter((n) => n.endsWith('.json')).length; } catch { return 0; } };
  while (queued() > 0 && Date.now() - t0 < SHADOW_WAIT_MS + 60000) sleepSync(2000);
  return { firstAt, waitedMs: Date.now() - t0, leftQueued: queued() };
}

// ---- main ----

function main() {
  const opts = parseArgs(process.argv.slice(2));
  SKIP = opts.skip;
  const started = new Date().toISOString();
  const pre = preflight();
  const names = opts.only ? [opts.only] : USE_CASES.slice();

  const plan = { names, inputs: {} };
  for (const n of USE_CASES) plan.inputs[n] = SPECS[n].pick();
  for (const n of names) if (plan.inputs[n].length === 0) die(2, `no eligible input for ${n}`);
  const ctx = { todoCases: plan.inputs['todo-dedupe'].map((c) => ({ id: c.id, a: c.a })) };

  const log = (m) => say(`  ${m}`);
  const worlds = [];
  const report = { started, model: MODEL, endpoint: LIVE_URL, fallbackEndpoint: CLOSED_URL, onlyUseCase: opts.only, skip: opts.skip, inputs: {} };
  for (const n of names) report.inputs[n] = plan.inputs[n].map((i) => i.id);

  try {
    // off and fallback are timed in lockstep, input by input, so machine drift hits both the same way.
    say('pass: off + fallback (no model is reached)');
    const off = makeWorld('off', 'off', ctx);
    const fb = makeWorld('fallback', 'fallback', ctx);
    worlds.push(off, fb);
    const offPass = {};
    const fbPass = {};
    for (const name of names) {
      offPass[name] = {};
      fbPass[name] = {};
      for (const input of plan.inputs[name]) {
        log(`off/fallback: ${name} / ${input.id}`);
        const a = runInput(off, name, input, 1);
        const b = runInput(fb, name, input, 1);
        for (let rep = 1; rep < TIMING_REPS; rep += 1) {
          a.ms.push(runInput(off, name, input, 1).ms[0]);
          b.ms.push(runInput(fb, name, input, 1).ms[0]);
        }
        offPass[name][input.id] = a;
        fbPass[name][input.id] = b;
      }
    }

    say('warm-up');
    report.warm = warmUp(ctx);
    report.warm.loadedBefore = pre.loadedBefore;
    if (!report.warm.answered) die(2, `the warm-up did not get a model answer from ${MODEL}; is it loading? (probe: ${report.warm.probeStatus})`);

    say('pass: on');
    const on = makeWorld('on', 'on', ctx);
    worlds.push(on);
    const onPass = runPass(on, plan, opts.onReps, log);

    say('pass: shadow');
    const shadow = makeWorld('shadow', 'shadow', ctx);
    worlds.push(shadow);
    const shadowPass = runPass(shadow, plan, 1, log);
    const drained = waitForShadow(shadow, names, log);

    if (names.includes('no-progress')) {
      say('extra: the (about to run) window difference');
      report.aboutToRun = aboutToRun(on, 4);
    }

    // ---- evaluate ----
    const rows = [];
    const g1 = { pass: true, detail: [] };
    const g2 = { pass: true, detail: [] };
    const g3 = { pass: true, detail: [] };
    const shadowRecs = readRecords(shadow);
    const fbRecs = readRecords(fb);
    const overheads = [];
    const shadowOverheads = [];

    for (const name of names) {
      let matches = 0;
      let mismatches = 0;
      let agree = 0;
      let scored = 0;
      const notes = [];
      const clientMs = [];
      let shadowSame = true;
      let fbSame = true;
      const offWall = [];
      const fbWall = [];
      for (const input of plan.inputs[name]) {
        const o = onPass[name][input.id];
        const items = SPECS[name].check(input, o.steps);
        for (const it of items) {
          if (it.visible) matches += 1; else mismatches += 1;
          if (it.agree !== null && it.agree !== undefined) { scored += 1; if (it.agree) agree += 1; }
          notes.push(`${input.id}: ${it.note}${it.visible ? '' : ' [EFFECT MISMATCH]'}`);
        }
        for (const s of o.steps) for (const r of onRecs(s, name)) clientMs.push(r.ms);
        const offEff = effectsOf(offPass[name][input.id]);
        if (!same(offEff, effectsOf(shadowPass[name][input.id]))) { shadowSame = false; notes.push(`${input.id}: SHADOW OUTPUT DIFFERS FROM OFF`); }
        if (!same(offEff, effectsOf(fbPass[name][input.id]))) { fbSame = false; notes.push(`${input.id}: FALLBACK OUTPUT DIFFERS FROM OFF`); }
        // per-step overhead = fallback (or shadow) median minus off median; the first fallback call (the probe) is skipped
        const offMs = offPass[name][input.id].ms;
        const fbMs = fbPass[name][input.id].ms;
        const shMs = shadowPass[name][input.id].ms;
        offMs[0].forEach((_, si) => {
          const offMed = median(offMs.map((rep) => rep[si]));
          offWall.push(offMed);
          fbWall.push(median(fbMs.map((rep) => rep[si])));
          const first = name === names[0] && input === plan.inputs[name][0] && si === 0;
          if (!first) overheads.push({ name, id: input.id, step: si, ms: median(fbMs.map((rep) => rep[si])) - offMed });
          shadowOverheads.push({ name, ms: shMs[0][si] - offMed });
        });
      }
      // Latency counts the first rep only (Ollama serves a repeated identical prompt from its prompt cache) and only the
      // calls that put a question to the model: the other hook calls of a replayed window cost what they cost with it off.
      const wallMs = [];
      for (const input of plan.inputs[name]) {
        const o = onPass[name][input.id];
        o.steps.forEach((s, i) => { if (onRecs(s, name).length > 0) wallMs.push(o.ms[0][i]); });
      }
      const ok1 = matches >= 1 && mismatches === 0;
      g1.detail.push({ name, ok: ok1, matches, mismatches });
      if (!ok1) g1.pass = false;

      const shadowAnswers = shadowRecs.filter((r) => r.use_case === name && r.source === 'shadow' && r.value !== null && r.value !== undefined);
      const ok2 = shadowSame && shadowAnswers.length >= 1;
      g2.detail.push({ name, ok: ok2, sameAsOff: shadowSame, answers: shadowAnswers.length, firstAnswerMs: drained.firstAt[name] === undefined ? null : drained.firstAt[name] });
      if (!ok2) g2.pass = false;

      const mine = fbRecs.filter((r) => r.use_case === name);
      const reasons = [...new Set(mine.map((r) => r.reason))];
      const ok3 = fbSame && mine.length >= 1 && reasons.length === 1 && reasons[0] === 'unavailable:down';
      g3.detail.push({ name, ok: ok3, sameAsOff: fbSame, records: mine.length, reasons });
      if (!ok3) g3.pass = false;

      rows.push({
        name,
        inputs: plan.inputs[name].length,
        onAnswers: matches + mismatches,
        effectMatches: matches,
        effectMismatches: mismatches,
        goldAgree: scored ? `${agree}/${scored}` : '-',
        onWallP50: median(wallMs),
        onWallP95: pct(wallMs, 0.95),
        onClientP50: median(clientMs),
        onClientP95: pct(clientMs, 0.95),
        samples: wallMs.length,
        offWallP50: median(offWall),
        fallbackWallP50: median(fbWall),
        shadowOverheadP50: median(shadowOverheads.filter((x) => x.name === name).map((x) => x.ms)),
        fallbackOverheadP50: median(overheads.filter((x) => x.name === name).map((x) => x.ms)),
        notes,
      });
    }

    // The first call of the fallback pass is the one that probes the closed port and queues the notice.
    const firstInput = plan.inputs[names[0]][0];
    report.firstCall = { useCase: names[0], offMs: offPass[names[0]][firstInput.id].ms[0][0], fallbackMs: fbPass[names[0]][firstInput.id].ms[0][0] };
    const noticeCount = notices(fb);
    const p50 = median(overheads.map((x) => x.ms));
    g3.noticeCount = noticeCount;
    g3.overheadP50 = p50;
    g3.overheadSamples = overheads.length;
    if (noticeCount !== 1) g3.pass = false;
    // One use case with one input has no call after the first to time: that is n/a under --only, a failure otherwise.
    if (p50 === null ? !opts.only : !(p50 < OVERHEAD_LIMIT_MS)) g3.pass = false;
    g2.waitedMs = drained.waitedMs;
    g2.leftQueued = drained.leftQueued;
    g2.shadowOverheadP50 = median(shadowOverheads.map((x) => x.ms));

    if (names.includes('todo-dedupe')) {
      const reasonsOf = (pass) => plan.inputs['todo-dedupe'].map((i) => pass['todo-dedupe'][i.id].steps[0].reason);
      report.todoDedupeReasons = { off: reasonsOf(offPass), on: reasonsOf(onPass), shadow: reasonsOf(shadowPass), fallback: reasonsOf(fbPass) };
    }
    report.finished = new Date().toISOString();
    report.gates = { G1: g1, G2: g2, G3: g3 };
    report.rows = rows;
    report.pass = g1.pass && g2.pass && g3.pass;

    process.stdout.write(`${render(report)}\n`);
    if (opts.out) fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`);
    if (opts.keep) say(`kept temp dirs: ${worlds.map((w) => w.root).join(' ')}`);
    process.exitCode = report.pass ? 0 : 1;
  } finally {
    if (!opts.keep) for (const w of worlds) destroyWorld(w);
  }
}

function render(r) {
  const L = [];
  const mark = (ok) => (ok ? 'PASS' : 'FAIL');
  L.push('# Decision model live smoke', '');
  L.push(`- model \`${r.model}\` at ${r.endpoint}; fallback endpoint ${r.fallbackEndpoint}${r.onlyUseCase ? `; only \`${r.onlyUseCase}\`` : ''}`);
  L.push(`- run ${r.started} to ${r.finished}; inputs: eligible case number ${r.skip + 1} of each class (--skip ${r.skip})`);
  L.push(`- model loaded before the run: ${r.warm.loadedBefore ? 'yes' : 'no'}; warm-up call ${fmt(r.warm.warmMs)} ms (probe said ${r.warm.probeStatus}); loaded after: ${r.warm.loaded ? 'yes' : 'no'}`, '');
  L.push('## Gates', '', '| Gate | Result | Numbers |', '|---|---|---|');
  const g = r.gates;
  L.push(`| G1 mode on | ${mark(g.G1.pass)} | ${g.G1.detail.map((d) => `${d.name} ${d.matches}/${d.matches + d.mismatches}`).join(', ')} |`);
  const differs = (d) => d.filter((x) => !x.sameAsOff).map((x) => x.name);
  const eq = (d) => (differs(d).length === 0 ? 'output equal to off for all' : `OUTPUT DIFFERS from off for ${differs(d).join(', ')}`);
  L.push(`| G2 shadow | ${mark(g.G2.pass)} | ${eq(g.G2.detail)}; model answers logged: ${g.G2.detail.map((d) => `${d.name} ${d.answers}${d.firstAnswerMs === null ? '' : ` (${fmt(d.firstAnswerMs / 1000, 1)} s)`}`).join(', ')}; waited ${fmt(g2sec(g.G2.waitedMs), 1)} s, ${g.G2.leftQueued} left queued |`);
  L.push(`| G3 fallback | ${mark(g.G3.pass)} | ${eq(g.G3.detail)}; reasons ${g.G3.detail.map((d) => `${d.name} ${d.records}x ${d.reasons.join('/')}`).join(', ')}; notices ${g.G3.noticeCount}; overhead p50 ${fmt(g.G3.overheadP50, 1)} ms over ${g.G3.overheadSamples} calls (limit ${OVERHEAD_LIMIT_MS}) |`, '');
  L.push('## Per use case', '');
  L.push('| Use case | inputs | on answers | effect matches | agree with gold | on wall p50 / p95 ms (n) | client ms p50 / p95 | off wall p50 ms | shadow overhead p50 ms | fallback wall p50 ms | fallback overhead p50 ms |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of r.rows) {
    L.push(`| ${x.name} | ${x.inputs} | ${x.onAnswers} | ${x.effectMatches}/${x.effectMatches + x.effectMismatches} | ${x.goldAgree} | ${fmt(x.onWallP50)} / ${fmt(x.onWallP95)} (${x.samples}) | ${fmt(x.onClientP50)} / ${fmt(x.onClientP95)} | ${fmt(x.offWallP50)} | ${fmt(x.shadowOverheadP50, 1)} | ${fmt(x.fallbackWallP50)} | ${fmt(x.fallbackOverheadP50, 1)} |`);
  }
  L.push('', `First fallback call (${r.firstCall.useCase}: it probes the closed port and queues the notice): ${fmt(r.firstCall.fallbackMs)} ms, against ${fmt(r.firstCall.offMs)} ms with decision off.`);
  L.push('', '## Mode-on answers', '');
  for (const x of r.rows) {
    L.push(`- ${x.name}`);
    for (const n of x.notes) L.push(`  - ${n}`);
  }
  if (r.todoDedupeReasons) {
    const t = r.todoDedupeReasons;
    L.push('', `todo-dedupe \`reason\` field by mode (kept out of the comparison, it names the mode): off ${JSON.stringify(t.off)}, on ${JSON.stringify(t.on)}, shadow ${JSON.stringify(t.shadow)}, fallback ${JSON.stringify(t.fallback)}`);
  }
  if (r.aboutToRun) {
    L.push('', '## no-progress: "(about to run)" window difference', '', '| case | gold stuck | with line | without line |', '|---|---|---|---|');
    for (const a of r.aboutToRun) L.push(`| ${a.id} | ${a.gold} | ${a.withValue} (p ${fmt(a.withP, 2)}) | ${a.withoutValue} (p ${fmt(a.withoutP, 2)}) |`);
    const both = r.aboutToRun.filter((a) => a.withValue !== null && a.withoutValue !== null);
    const flips = both.filter((a) => a.withValue !== a.withoutValue).length;
    L.push('', `${flips} of ${both.length} answered pairs flip their verdict when the last line is dropped.`);
  }
  L.push('', `Overall: ${mark(r.pass)}`);
  return L.join('\n');
}

const g2sec = (ms) => (typeof ms === 'number' ? ms / 1000 : null);

main();
