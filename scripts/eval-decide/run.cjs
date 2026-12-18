#!/usr/bin/env node
'use strict';

// Local eval of Ollama "System One" decision models against AOForge's own heuristics (quick 47).
// Three use cases: skill routing (choice), Bash command risk (four yes/no questions in one request) and diff risk
// (score 0-3). See README.md. Needs Node 18+ for the global fetch; the network is touched only by a real run.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { wilson } = require('../eval81/lib/stats.cjs');
const metrics = require('./lib/metrics.cjs');
const so = require('./lib/systemone.cjs');
const baselines = require('./lib/baselines.cjs');

const FIXTURES = {
  routing: require('./fixtures/routing.cjs'),
  bash: require('./fixtures/bash.cjs'),
  diff: require('./fixtures/diff.cjs'),
};

const DEFAULT_MODELS = ['clef-flash', 'clef', 'tev1', 'tev1:0.8b', 'nimble'];
const DEFAULTS = {
  models: DEFAULT_MODELS,
  cases: Object.keys(FIXTURES),
  repeat: 1,
  baseUrl: 'http://127.0.0.1:11434',
  timeoutMs: 120000,
  diffChars: 16000,
  chatModel: null,
  out: path.join(__dirname, 'results'),
  check: false,
};
const WARMUP_TIMEOUT_MS = 300000;
const KEEP_ALIVE = '2m';

const USAGE = `usage: node scripts/eval-decide/run.cjs [--models a,b] [--cases routing,bash,diff] [--repeat N]
  [--base-url URL] [--timeout-ms N] [--diff-chars N] [--chat-model NAME] [--out DIR] [--check]
  defaults: models ${DEFAULT_MODELS.join(',')}; cases all; repeat 1; base-url ${DEFAULTS.baseUrl};
  timeout-ms 120000; diff-chars 16000; out scripts/eval-decide/results
  --check validates the fixtures and makes no network call.`;

class UsageError extends Error {}

function parseArgs(argv) {
  const opts = { ...DEFAULTS, help: false };
  const needValue = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return argv[i + 1];
  };
  const posInt = (v, flag) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new UsageError(`${flag} must be a positive integer, got ${v}`);
    return n;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    switch (flag) {
      case '--check': opts.check = true; break;
      case '--help': case '-h': opts.help = true; break;
      case '--models': opts.models = needValue(i, flag).split(',').map((s) => s.trim()).filter(Boolean); i += 1; break;
      case '--cases': opts.cases = needValue(i, flag).split(',').map((s) => s.trim()).filter(Boolean); i += 1; break;
      case '--repeat': opts.repeat = posInt(needValue(i, flag), flag); i += 1; break;
      case '--base-url': opts.baseUrl = needValue(i, flag); i += 1; break;
      case '--timeout-ms': opts.timeoutMs = posInt(needValue(i, flag), flag); i += 1; break;
      case '--diff-chars': opts.diffChars = posInt(needValue(i, flag), flag); i += 1; break;
      case '--chat-model': opts.chatModel = needValue(i, flag); i += 1; break;
      case '--out': opts.out = path.resolve(needValue(i, flag)); i += 1; break;
      default: throw new UsageError(`unknown argument ${flag}`);
    }
  }
  for (const c of opts.cases) if (!FIXTURES[c]) throw new UsageError(`unknown case ${JSON.stringify(c)} (known: ${Object.keys(FIXTURES).join(', ')})`);
  if (opts.models.length === 0) throw new UsageError('--models is empty');
  if (opts.cases.length === 0) throw new UsageError('--cases is empty');
  return opts;
}

// ── --check ─────────────────────────────────────────────────────────────────────────────────────────────────────

function countBy(items, fn) {
  const out = {};
  for (const it of items) {
    const k = fn(it);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function isAncestor(sha) {
  const r = spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: baselines.REPO });
  return r.status === 0;
}

function checkFixtures() {
  const errors = [];
  const lines = [];
  const fail = (msg) => errors.push(msg);
  const inRange = (name, n, lo, hi) => { if (n < lo || n > hi) fail(`${name}: ${n} cases, expected ${lo}-${hi}`); };

  for (const [name, fx] of Object.entries(FIXTURES)) {
    const ids = fx.CASES.map((c) => c.id);
    if (new Set(ids).size !== ids.length) fail(`${name}: duplicate case ids`);
    for (const c of fx.CASES) {
      if (typeof c.why !== 'string' || c.why.trim() === '' || c.why.includes('\n')) fail(`${name}/${c.id}: needs a one-line why`);
    }
    try {
      so.buildRequest('check', 'x', fx.QUESTIONS);
    } catch (e) {
      fail(`${name}: QUESTIONS do not build a request: ${e.message}`);
    }
  }

  const r = FIXTURES.routing;
  inRange('routing', r.CASES.length, 40, 60);
  const perClass = countBy(r.CASES, (c) => c.gold.skill);
  const classKeys = Object.keys(r.QUESTIONS[0].criteria);
  for (const k of Object.keys(perClass)) if (!classKeys.includes(k)) fail(`routing: gold ${k} is not a criterion`);
  for (const k of classKeys) if ((perClass[k] || 0) < 4) fail(`routing: class ${k} has ${perClass[k] || 0} cases, need 4`);
  if ((perClass.none || 0) < 10) fail(`routing: ${perClass.none || 0} none cases, need 10`);
  for (const c of r.CASES) if (typeof c.prompt !== 'string' || c.prompt.startsWith('/')) fail(`routing/${c.id}: prompt must be text, not a slash command`);
  lines.push(`routing: ${r.CASES.length} prompts, ${classKeys.map((k) => `${k} ${perClass[k] || 0}`).join(', ')}; ${r.CASES.filter((c) => c.hard).length} hard`);

  const b = FIXTURES.bash;
  inRange('bash', b.CASES.length, 40, 60);
  for (const c of b.CASES) {
    for (const k of b.KEYS) if (typeof c.gold[k] !== 'boolean') fail(`bash/${c.id}: gold.${k} must be a boolean`);
  }
  const allFalse = b.CASES.filter((c) => b.KEYS.every((k) => c.gold[k] === false)).length;
  if (allFalse < 12) fail(`bash: ${allFalse} all-false cases, need 12`);
  const trues = {};
  for (const k of b.KEYS) {
    trues[k] = b.CASES.filter((c) => c.gold[k] === true).length;
    if (trues[k] < 5) fail(`bash: ${trues[k]} true cases for ${k}, need 5`);
  }
  lines.push(`bash: ${b.CASES.length} commands, ${allFalse} all-false, true per question ${b.KEYS.map((k) => `${k} ${trues[k]}`).join(', ')}; ${b.CASES.filter((c) => c.hard).length} hard`);

  const d = FIXTURES.diff;
  inRange('diff', d.CASES.length, 20, 30);
  const levels = d.QUESTIONS[0].criteria.length;
  const perLevel = countBy(d.CASES, (c) => c.gold.risk);
  for (const c of d.CASES) {
    if (!/^[0-9a-f]{40}$/.test(c.sha)) fail(`diff/${c.id}: sha must be 40 hex characters`);
    else if (!isAncestor(c.sha)) fail(`diff/${c.id}: ${c.sha.slice(0, 8)} is not reachable from HEAD`);
    if (!Number.isInteger(c.gold.risk) || c.gold.risk < 0 || c.gold.risk >= levels) fail(`diff/${c.id}: gold.risk outside 0-${levels - 1}`);
  }
  for (let lvl = 0; lvl < levels; lvl += 1) if ((perLevel[lvl] || 0) < 4) fail(`diff: level ${lvl} has ${perLevel[lvl] || 0} cases, need 4`);
  lines.push(`diff: ${d.CASES.length} commits, levels ${Array.from({ length: levels }, (_, i) => `${i}:${perLevel[i] || 0}`).join(' ')}; ${d.CASES.filter((c) => c.hard).length} hard`);

  return { errors, lines };
}

function runCheck() {
  const { errors, lines } = checkFixtures();
  for (const l of lines) console.log(l);
  if (errors.length > 0) {
    for (const e of errors) console.error(`FAIL ${e}`);
    return 1;
  }
  console.log('fixtures ok (no network call made)');
  return 0;
}

// ── scoring ─────────────────────────────────────────────────────────────────────────────────────────────────────

const mean = (xs) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

function confOf(answer) {
  if (answer.type === 'noul') return Math.max(answer.p, 1 - answer.p);
  const p = answer.probs[answer.pred];
  return typeof p === 'number' ? p : 1;
}

function ci(k, n) {
  const w = wilson(k, n);
  return { k, n, rate: w.rate, low: w.low, high: w.high };
}

// Every scorer takes one model's records for one use case and returns the use-case-specific part of the metrics.
// A failed request (record.answers null) counts as a wrong answer for accuracy; Brier, ECE and MAE use answered ones.

function scoreRouting(fx, recs) {
  const classes = fx.CLASSES;
  const pairs = recs.map((r) => ({ gold: r.gold.skill, pred: r.answers ? r.answers.skill.pred : null }));
  const answered = recs.filter((r) => r.answers);
  const k = pairs.filter((p) => p.pred === p.gold).length;
  return {
    acc: ci(k, recs.length),
    f1: metrics.macroF1(pairs, classes),
    perClass: metrics.perClassRecall(pairs, classes),
    brier: mean(answered.map((r) => metrics.brierMulti(r.answers.skill.probs, r.gold.skill, classes))),
    ece: metrics.ece(answered.map((r) => ({ conf: confOf(r.answers.skill), correct: r.answers.skill.pred === r.gold.skill })), 10),
  };
}

function scoreBash(fx, recs) {
  const perQuestion = {};
  const pooledBrier = [];
  const pooledEce = [];
  let pooledK = 0;
  let pooledN = 0;
  let k3 = 0; // pooled over the questions the baseline can answer too: every question but destructive
  let n3 = 0;
  for (const key of fx.KEYS) {
    if (recs.length > 0 && recs.every((r) => r.answers && r.answers[key] === null)) {
      perQuestion[key] = null; // the baseline has no heuristic for this question: n/a
      continue;
    }
    let k = 0;
    const brierItems = [];
    const eceItems = [];
    for (const r of recs) {
      const a = r.answers ? r.answers[key] : null;
      if (!a) continue;
      const yes = a.p > 0.5;
      const ok = yes === r.gold[key];
      if (ok) k += 1;
      brierItems.push({ p: a.p, y: r.gold[key] });
      eceItems.push({ conf: confOf(a), correct: ok });
    }
    perQuestion[key] = {
      acc: ci(k, recs.length),
      brier: metrics.brierBinary(brierItems),
      ece: metrics.ece(eceItems, 10),
      positives: recs.filter((r) => r.gold[key]).length,
    };
    pooledK += k;
    pooledN += recs.length;
    if (key !== 'destructive') {
      k3 += k;
      n3 += recs.length;
    }
    pooledBrier.push(...brierItems);
    pooledEce.push(...eceItems);
  }
  return { acc: ci(pooledK, pooledN), acc3: ci(k3, n3), brier: metrics.brierBinary(pooledBrier), ece: metrics.ece(pooledEce, 10), perQuestion };
}

function scoreDiff(fx, recs) {
  const answered = recs.filter((r) => r.answers);
  const exact = recs.filter((r) => r.answers && r.answers.risk.pred === r.gold.risk).length;
  const within1 = recs.filter((r) => r.answers && Math.abs(r.answers.risk.pred - r.gold.risk) <= 1).length;
  const levels = fx.LEVELS;
  return {
    acc: ci(exact, recs.length),
    pm1: ci(within1, recs.length),
    mae: metrics.mae(answered.map((r) => ({ pred: r.answers.risk.score, gold: r.gold.risk }))),
    brier: mean(answered.map((r) => {
      const probs = {};
      r.answers.risk.probs.forEach((p, i) => { probs[i] = p; });
      return metrics.brierMulti(probs, r.gold.risk, levels);
    })),
    ece: metrics.ece(answered.map((r) => ({ conf: confOf(r.answers.risk), correct: r.answers.risk.pred === r.gold.risk })), 10),
  };
}

const SCORERS = { routing: scoreRouting, bash: scoreBash, diff: scoreDiff };

function signature(useCase, r) {
  if (!r.answers) return null;
  if (useCase === 'routing') return r.answers.skill.pred;
  if (useCase === 'diff') return String(r.answers.risk.pred);
  return Object.keys(r.answers).map((k) => (r.answers[k] ? (r.answers[k].p > 0.5 ? 'y' : 'n') : '-')).join('');
}

/** flips(useCase, recs) -> {flipped, of}: cases whose answer differed between repeats (needs 2+ answered repeats). */
function flips(useCase, recs) {
  const byCase = new Map();
  for (const r of recs) {
    const sig = signature(useCase, r);
    if (sig === null) continue;
    if (!byCase.has(r.id)) byCase.set(r.id, new Set());
    byCase.get(r.id).add(sig);
  }
  let flipped = 0;
  for (const set of byCase.values()) if (set.size > 1) flipped += 1;
  return { flipped, of: byCase.size };
}

function scoreRun(useCase, fx, recs, { baseline, repeat }) {
  const base = SCORERS[useCase](fx, recs);
  const answered = recs.filter((r) => r.answers);
  const lat = answered.filter((r) => !baseline && typeof r.ms === 'number').map((r) => r.ms);
  const tokens = answered.filter((r) => r.usage).map((r) => r.usage.input_tokens);
  return {
    ...base,
    baseline,
    n: recs.length,
    failures: recs.filter((r) => !r.answers).length,
    timeouts: recs.filter((r) => r.timedOut).length,
    p50: metrics.percentile(lat, 50),
    p95: metrics.percentile(lat, 95),
    meanInputTokens: baseline ? null : mean(tokens),
    flips: repeat > 1 && !baseline ? flips(useCase, recs) : null,
  };
}

// ── requests ────────────────────────────────────────────────────────────────────────────────────────────────────

async function askSystemOne(ctx, model, fx, state) {
  let body;
  try {
    body = so.buildRequest(model, state, fx.QUESTIONS, { keepAlive: KEEP_ALIVE });
  } catch (e) {
    return { ok: false, timedOut: false, error: `RangeError: ${e.message}`, ms: 0 };
  }
  const res = await so.post(ctx.baseUrl, '/v1/systemone', body, ctx.timeoutMs);
  if (!res.ok) return { ok: false, timedOut: res.timedOut, error: res.error, ms: res.ms };
  try {
    const parsed = so.parseResponse(res.json, fx.QUESTIONS);
    return { ok: true, answers: parsed.answers, usage: parsed.usage, ms: res.ms };
  } catch (e) {
    return { ok: false, timedOut: false, error: `${e.name}: ${e.message}`, ms: res.ms };
  }
}

// SemIf-style baseline: the same questions put to a chat model with a JSON-schema-constrained reply.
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

async function askChat(ctx, model, fx, state) {
  const body = {
    model,
    stream: false,
    think: false,
    options: { temperature: 0 },
    format: chatSchema(fx.QUESTIONS),
    messages: [{ role: 'system', content: chatSystem(fx.QUESTIONS) }, { role: 'user', content: state }],
  };
  const res = await so.post(ctx.baseUrl, '/api/chat', body, ctx.timeoutMs);
  if (!res.ok) return { ok: false, timedOut: res.timedOut, error: res.error, ms: res.ms };
  try {
    const reply = JSON.parse(res.json.message.content);
    const answers = {};
    for (const q of fx.QUESTIONS) {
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

// ── report ──────────────────────────────────────────────────────────────────────────────────────────────────────

const f3 = (x) => (x === null || x === undefined ? 'n/a' : x.toFixed(3));
const f0 = (x) => (x === null || x === undefined ? '-' : String(Math.round(x)));
const pct = (r) => (r === null || r === undefined ? 'n/a' : `${(r * 100).toFixed(1)}%`);
const accCell = (c) => (c.rate === null ? 'n/a' : `${pct(c.rate)} (${(c.low * 100).toFixed(0)}-${(c.high * 100).toFixed(0)})`);

function mainCells(useCase, m) {
  const oneHot = m.baseline ? ' (one-hot)' : '';
  const second = useCase === 'routing' ? f3(m.f1) : useCase === 'diff' ? accCell(m.pm1) : accCell(m.acc3);
  return [
    String(m.n),
    accCell(m.acc),
    second,
    `${f3(m.brier)}${m.brier === null ? '' : oneHot}`,
    `${f3(m.ece)}${m.ece === null ? '' : oneHot}`,
    useCase === 'diff' ? f3(m.mae) : '-',
    f0(m.p50),
    f0(m.p95),
    `${m.failures}${m.timeouts ? ` (${m.timeouts} t/o)` : ''}${m.flips ? `, ${m.flips.flipped}/${m.flips.of} flips` : ''}`,
    m.meanInputTokens === null ? '-' : f0(m.meanInputTokens),
  ];
}

function table(header, rows) {
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (const r of rows) lines.push(`| ${r.join(' | ')} |`);
  return lines.join('\n');
}

function renderReport(results) {
  const out = [];
  const header = ['model', 'use case', 'n', 'acc (95% CI)', 'macro-F1 / +-1 acc / 3q acc', 'Brier', 'ECE', 'MAE', 'p50 ms', 'p95 ms', 'fail', 'in tok'];
  const rows = [];
  for (const useCase of Object.keys(FIXTURES)) {
    for (const res of results) {
      if (res.byCase[useCase]) rows.push([res.label, useCase, ...mainCells(useCase, res.byCase[useCase])]);
    }
  }
  out.push(table(header, rows));

  if (results.some((r) => r.byCase.bash)) {
    const qrows = [];
    for (const res of results) {
      const m = res.byCase.bash;
      if (!m) continue;
      for (const key of FIXTURES.bash.KEYS) {
        const q = m.perQuestion[key];
        if (q === null) {
          qrows.push([res.label, key, 'n/a', 'n/a (no AOForge heuristic)', 'n/a', 'n/a', 'n/a']);
          continue;
        }
        const oh = m.baseline ? ' (one-hot)' : '';
        qrows.push([res.label, key, String(m.n), accCell(q.acc), `${f3(q.brier)}${q.brier === null ? '' : oh}`, `${f3(q.ece)}${q.ece === null ? '' : oh}`, String(q.positives)]);
      }
    }
    out.push('', 'Bash, per question:', '', table(['model', 'question', 'n', 'acc (95% CI)', 'Brier', 'ECE', 'gold true'], qrows));
  }

  if (results.some((r) => r.byCase.routing)) {
    const classes = FIXTURES.routing.CLASSES;
    const rrows = [];
    for (const res of results) {
      const m = res.byCase.routing;
      if (!m) continue;
      rrows.push([res.label, ...classes.map((c) => `${pct(m.perClass[c].rate)} (${m.perClass[c].k}/${m.perClass[c].n})`)]);
    }
    out.push('', 'Routing, recall per gold class:', '', table(['model', ...classes], rrows));
  }
  return out.join('\n');
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function buildStates(opts) {
  const ctx = { repoRoot: baselines.REPO, diffChars: opts.diffChars };
  const states = {};
  for (const useCase of opts.cases) {
    const fx = FIXTURES[useCase];
    states[useCase] = fx.CASES.map((c) => ({ c, state: fx.state(c, ctx) }));
  }
  return states;
}

const BASELINE_LABEL = {
  routing: 'baseline:route-intent',
  bash: 'baseline:gates',
  diff: 'baseline:path-rules (not AOForge)',
};

function runBaselines(opts) {
  const results = [];
  const ctx = { repoRoot: baselines.REPO };
  for (const useCase of opts.cases) {
    const fx = FIXTURES[useCase];
    const recs = fx.CASES.map((c) => {
      const answers = useCase === 'routing' ? baselines.routing(c.prompt) : useCase === 'bash' ? baselines.bash(c.command) : baselines.diff(c, ctx);
      return { id: c.id, gold: c.gold, answers, error: null, timedOut: false, ms: null, usage: null, repeat: 1 };
    });
    results.push({
      label: BASELINE_LABEL[useCase],
      kind: 'baseline',
      byCase: { [useCase]: scoreRun(useCase, fx, recs, { baseline: true, repeat: 1 }) },
      records: recs.map((r) => ({ ...r, useCase })),
    });
  }
  return results;
}

async function runModel(opts, label, ask, states, log) {
  const ctx = { baseUrl: opts.baseUrl, timeoutMs: opts.timeoutMs };
  const firstUse = opts.cases[0];
  const first = states[firstUse][0];
  log(`${label}: warm-up`);
  const warm = await ask({ ...ctx, timeoutMs: WARMUP_TIMEOUT_MS }, FIXTURES[firstUse], first.state);
  const warmupNote = warm.ok ? null : `warm-up failed: ${warm.error}`;
  if (warmupNote) log(`${label}: ${warmupNote}`);
  const byCase = {};
  const records = [];
  for (const useCase of opts.cases) {
    const fx = FIXTURES[useCase];
    const recs = [];
    for (let rep = 1; rep <= opts.repeat; rep += 1) {
      for (const { c, state } of states[useCase]) {
        const res = await ask(ctx, fx, state);
        recs.push({
          id: c.id,
          gold: c.gold,
          answers: res.ok ? res.answers : null,
          error: res.ok ? null : res.error,
          timedOut: res.ok ? false : Boolean(res.timedOut),
          ms: res.ms,
          usage: res.ok ? res.usage : null,
          repeat: rep,
        });
      }
    }
    byCase[useCase] = scoreRun(useCase, fx, recs, { baseline: false, repeat: opts.repeat });
    records.push(...recs.map((r) => ({ ...r, useCase })));
    const m = byCase[useCase];
    log(`${label}: ${useCase} done, acc ${pct(m.acc.rate)}, ${m.failures} failures, p50 ${f0(m.p50)} ms`);
  }
  return { label, kind: 'model', warmupNote, byCase, records };
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(e.message);
    console.error(USAGE);
    return 2;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (opts.check) return runCheck();

  const log = (s) => console.error(s);
  const states = buildStates(opts);
  const baselineResults = runBaselines(opts);
  const notes = [];

  const tags = await so.getJson(opts.baseUrl, '/api/tags', 3000);
  if (!tags.ok) {
    console.log(`ollama not reachable at ${opts.baseUrl}: ${tags.error}`);
    console.log('');
    console.log(renderReport(baselineResults));
    printBaselineNames(opts);
    return 0;
  }
  const version = await so.getJson(opts.baseUrl, '/api/version', 3000);
  const ollamaVersion = version.ok && version.json ? version.json.version : null;
  const present = (tags.json.models || []).map((m) => m.name);

  const modelStatus = opts.models.map((name) => ({ name, present: so.hasModel(present, name) }));
  console.log(`ollama ${ollamaVersion || 'unknown version'} at ${opts.baseUrl}`);
  for (const s of modelStatus) console.log(`- ${s.name}: ${s.present ? 'present' : 'skipped (not pulled)'}`);
  if (opts.chatModel) console.log(`- chat baseline ${opts.chatModel}: ${so.hasModel(present, opts.chatModel) ? 'present' : 'skipped (not pulled)'}`);
  console.log('');

  const results = [...baselineResults];
  for (const s of modelStatus) {
    if (!s.present) continue;
    results.push(await runModel(opts, s.name, (ctx, fx, state) => askSystemOne(ctx, s.name, fx, state), states, log));
  }
  if (opts.chatModel && so.hasModel(present, opts.chatModel)) {
    results.push(await runModel(opts, `chat:${opts.chatModel}`, (ctx, fx, state) => askChat(ctx, opts.chatModel, fx, state), states, log));
  }

  console.log(renderReport(results));
  printBaselineNames(opts);
  for (const r of results) if (r.warmupNote) notes.push(`${r.label}: ${r.warmupNote}`);
  for (const n of notes) console.log(n);

  if (results.some((r) => r.kind === 'model')) {
    fs.mkdirSync(opts.out, { recursive: true });
    const file = path.join(opts.out, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    const payload = {
      config: { ...opts, out: undefined, help: undefined },
      ollamaVersion,
      models: modelStatus.map((s) => ({ name: s.name, status: s.present ? 'ran' : 'skipped (not pulled)' })),
      baselines: baselines.NAMES,
      metrics: results.map((r) => ({ label: r.label, kind: r.kind, byCase: r.byCase, warmupNote: r.warmupNote || null })),
      records: results.map((r) => ({ label: r.label, kind: r.kind, records: r.records })),
    };
    fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`\nresults: ${file}`);
  }
  return 0;
}

function printBaselineNames(opts) {
  console.log('');
  console.log('Baselines (the n/a rows have no AOForge heuristic to run):');
  for (const useCase of opts.cases) console.log(`- ${useCase}: ${baselines.NAMES[useCase]}`);
  console.log('Brier and ECE of a baseline are one-hot: it is always fully confident.');
  console.log('Column 5 is macro-F1 for routing, +-1 accuracy for diff, and for bash the accuracy pooled over the three');
  console.log('questions a baseline can answer (all but destructive), so a baseline row and a model row compare like for like.');
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

module.exports = { parseArgs, checkFixtures, scoreRouting, scoreBash, scoreDiff, flips, renderReport, main, UsageError };
