'use strict';

// The commands that need no model run (quick 48): --check, --show and --probe-length. Every fixture comes from the
// registry; nothing here names one, so `--cases x` loads only x and a broken sibling cannot fail it.
//
//   --check [--cases a,b]            load each fixture, run contract.validateFixture, scan the fixture file, every case
//                                    and (unless SCAN_STATES says otherwise) every built state with privacy.cjs, print one
//                                    line per use case and one `FAIL <uc>/<id>: ...` per error; exit 1 on any error.
//                                    No network call.
//   --show <uc>/<id> [--blind] [--with-baseline]
//                                    print the state, the questions as sent and the gold of one case. The baseline answer
//                                    (with abstain flags) only with --with-baseline, so a labeller does not see the
//                                    heuristic while writing gold; --blind prints state and questions only.
//   --probe-length --models m[,n] [--cases]
//                                    send every state once per model and print each case at or above PROBE_TOKENS input
//                                    tokens PER QUESTION and every failure, then the max, mean and median tokens per question and
//                                    per request, overall and per use case; never an answer or an accuracy; exit 1 when there is
//                                    a case over or a failure.
//
// The limit is per question prompt, not per request (measured on tev1 and tev1:0.8b, Ollama 0.40.23, quick 48-11): the server
// builds one prompt per question, each the state plus that one question, and answers HTTP 400 `prompt <i> has N tokens; expected
// 1-2048` for the first one over 2048. A request of four questions with 2,040 tokens each (8,160 in all) is accepted.
// usage.input_tokens is the SUM over those prompts, so the figure that meets the limit is input_tokens / questions: the mean
// prompt of the request. The server still checks the longest prompt, so a request whose longest question runs over the mean by
// more than the margin below fails (and is printed as a failure) rather than passing unseen.

const fs = require('fs');
const path = require('path');
const registry = require('./registry.cjs');
const contract = require('./contract.cjs');
const privacy = require('./privacy.cjs');
const so = require('./systemone.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const PROMPT_LIMIT = 2048; // tev1 and tev1:0.8b take at most this many tokens in ONE question prompt (the state plus the question)
const PROBE_TOKENS = 1900; // a request whose mean question prompt reaches this is printed: the margin under PROMPT_LIMIT
const STATE_SCAN_KINDS = ['email', 'name', 'home-path', 'token'];

const firstLine = (s) => String(s).split('\n')[0];

function ctxOf(opts) {
  return { repoRoot: REPO_ROOT, maxStateChars: contract.MAX_STATE_CHARS, diffChars: opts.diffChars };
}

/** loadFixtures(names) -> {loaded: [{name, fx}], errors: ['<name>.cjs: <error>']} (a failed load never throws). */
function loadFixtures(names) {
  const loaded = [];
  const errors = [];
  for (const name of names) {
    try {
      loaded.push({ name, fx: registry.load(name) });
    } catch (e) {
      errors.push(`${name}.cjs: ${firstLine(e.message)}`);
    }
  }
  return { loaded, errors };
}

function describeCounts(fx) {
  const counts = contract.goldCounts(fx);
  const groups = Object.entries(counts).map(([group, byValue]) => `${group} ${Object.entries(byValue).map(([v, n]) => `${v} ${n}`).join(' ')}`);
  const n = fx.CASES.length;
  const hard = fx.CASES.filter((c) => c.hard === true).length;
  const real = fx.CASES.filter((c) => c.src === 'real').length;
  const pct = (k) => `${Math.round((k / n) * 100)}%`;
  const realText = fx.CASES.some((c) => c.src !== undefined) ? `, real ${pct(real)}` : '';
  return `${fx.USE_CASE}: ${n} cases, ${groups.join(', ')}; ${hard} hard (${pct(hard)})${realText}`;
}

// A hit on a line of the fixture source belongs to a case when the line names its id; otherwise it is outside a case.
function privacyErrors(uc, fx, files) {
  const errors = [];
  const seen = new Set();
  const add = (where, hit) => {
    const key = `${where}|${hit.kind}|${hit.excerpt}`;
    if (seen.has(key)) return;
    seen.add(key);
    errors.push(`${where}: privacy ${hit.kind}: ${hit.excerpt}`);
  };
  const quoted = (id) => [`'${id}'`, `"${id}"`, `\`${id}\``];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (const hit of privacy.scanText(lines.join('\n'), {})) {
      const line = lines[hit.line - 1];
      const owner = fx.CASES.find((c) => quoted(c.id).some((q) => line.includes(q)));
      if (owner) add(`${uc}/${owner.id}`, hit);
      else add(`${uc} (${path.basename(file)} line ${hit.line})`, hit);
    }
  }
  for (const c of fx.CASES) {
    for (const hit of privacy.scanText(JSON.stringify(c), {})) add(`${uc}/${c.id}`, hit);
  }
  return errors;
}

function stateErrors(uc, fx, ctx) {
  if (fx.SCAN_STATES === false) return [];
  const kinds = Array.isArray(fx.SCAN_STATES) ? fx.SCAN_STATES : STATE_SCAN_KINDS;
  const errors = [];
  for (const s of contract.buildStates(fx, ctx)) {
    if (s.error || typeof s.state !== 'string') continue; // validateFixture already reported it
    for (const hit of privacy.scanText(s.state, { kinds })) errors.push(`${uc}/${s.c.id}: privacy ${hit.kind} in the state: ${hit.excerpt}`);
  }
  return errors;
}

function runCheck(opts) {
  const names = opts.cases || registry.list();
  const ctx = ctxOf(opts);
  const { loaded, errors } = loadFixtures(names);
  const lines = [];
  for (const { name, fx } of loaded) {
    const uc = fx.USE_CASE || name;
    const files = [registry.fileOf(name), path.join(__dirname, `state-${name}.cjs`)];
    errors.push(...contract.validateFixture(fx, registry.fileOf(name), ctx));
    try {
      errors.push(...privacyErrors(uc, fx, files));
      errors.push(...stateErrors(uc, fx, ctx));
      lines.push(describeCounts(fx));
    } catch (e) {
      errors.push(`${uc}: could not be checked: ${firstLine(e.message)}`);
    }
  }
  for (const l of lines) console.log(l);
  const info = privacy.privateNamesInfo();
  if (!info.hasDevDir) console.log(`note: ${info.devDir} not found; the private-name denylist holds only the git remote owner slugs (${info.remoteOwners.length})`);
  if (!info.dictionary) console.log('note: /usr/share/dict/words not found; generic directory names stay on the private-name denylist');
  if (errors.length > 0) {
    for (const e of errors) console.error(`FAIL ${e}`);
    return 1;
  }
  console.log('fixtures ok (no network call made)');
  return 0;
}

function runShow(opts) {
  const slash = opts.show.indexOf('/');
  const uc = opts.show.slice(0, slash);
  const id = opts.show.slice(slash + 1);
  let fx;
  try {
    fx = registry.load(uc);
  } catch (e) {
    console.error(`cannot load ${uc}: ${firstLine(e.message)}`);
    return 2;
  }
  const c = fx.CASES.find((item) => item.id === id);
  if (!c) {
    console.error(`${uc} has no case ${JSON.stringify(id)}`);
    return 2;
  }
  const ctx = ctxOf(opts);
  const questions = contract.questionsOf(fx, c);
  console.log('--- state ---');
  console.log(fx.state(c, ctx));
  console.log('--- questions ---');
  console.log(JSON.stringify(so.buildRequest('model', 'state', questions).questions, null, 2));
  if (opts.blind) return 0;
  console.log('--- gold ---');
  console.log(JSON.stringify(c.gold));
  console.log(`why: ${c.why}`);
  console.log(`hard: ${c.hard}${c.src ? `, src: ${c.src}` : ''}`);
  if (opts.withBaseline) {
    console.log('--- baseline ---');
    if (!fx.baseline) console.log('(this use case has no baseline)');
    else {
      console.log(`${fx.baseline.label}${fx.baseline.abstain ? ` (abstains when: ${fx.baseline.abstain})` : ''}`);
      console.log(JSON.stringify(fx.baseline.run(c, ctx), null, 2));
    }
  }
  return 0;
}

// ── --probe-length helpers (pure) ───────────────────────────────────────────────────────────────────────────────

/** stats(values) -> {n, min, max, mean, median} (the median of an even count is the mean of the middle two), or null for no values. */
function stats(values) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  const mid = n >> 1;
  return {
    n,
    min: sorted[0],
    max: sorted[n - 1],
    mean: sorted.reduce((a, b) => a + b, 0) / n,
    median: n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
  };
}

/** probeRow(uc, id, k, inputTokens) -> {uc, id, k, total, perQuestion}: k questions, input_tokens summed over their prompts. */
function probeRow(uc, id, k, inputTokens) {
  return { uc, id, k, total: inputTokens, perQuestion: inputTokens / k };
}

/** overLimit(row) -> whether the mean question prompt of the request is at or above PROBE_TOKENS. */
const overLimit = (row) => row.perQuestion >= PROBE_TOKENS;

/** summarizeProbe(rows) -> {all, byUseCase}: stats of total and perQuestion with the case holding each maximum, overall and per use case. */
function summarizeProbe(rows) {
  const maxOf = (list, key) => list.reduce((best, r) => (best === null || r[key] > best[key] ? r : best), null);
  const of = (list) => {
    const top = maxOf(list, 'total');
    const topQ = maxOf(list, 'perQuestion');
    const ks = list.map((r) => r.k);
    const lo = Math.min(...ks);
    const hi = Math.max(...ks);
    return {
      n: list.length,
      questions: lo === hi ? String(lo) : `${lo}-${hi}`,
      total: stats(list.map((r) => r.total)),
      perQuestion: stats(list.map((r) => r.perQuestion)),
      totalMaxId: `${top.uc}/${top.id}`,
      perQuestionMaxId: `${topQ.uc}/${topQ.id}`,
    };
  };
  if (rows.length === 0) return { all: null, byUseCase: [] };
  const order = [];
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.uc)) {
      groups.set(r.uc, []);
      order.push(r.uc);
    }
    groups.get(r.uc).push(r);
  }
  return { all: of(rows), byUseCase: order.map((uc) => ({ uc, ...of(groups.get(uc)) })) };
}

const num0 = (x) => String(Math.round(x));

/** formatProbe(model, summary) -> the lines printed after a model's counts: overall stats, then one row per use case. */
function formatProbe(model, summary) {
  if (!summary.all) return [];
  const a = summary.all;
  const line = (label, s, id) => `  ${label}: max ${num0(s.max)} (${id}), mean ${num0(s.mean)}, median ${num0(s.median)}`;
  const out = [
    line('tokens per question (state plus one question, the figure the limit applies to)', a.perQuestion, a.perQuestionMaxId),
    line('tokens per request (summed over its questions)', a.total, a.totalMaxId),
    `  ${'use case'.padEnd(22)}${'n'.padStart(5)}${'q'.padStart(5)} | per question: ${'max'.padStart(5)}${'mean'.padStart(6)}${'median'.padStart(7)} | per request: ${'max'.padStart(5)}${'mean'.padStart(6)}${'median'.padStart(7)}`,
  ];
  for (const u of summary.byUseCase) {
    out.push(
      `  ${u.uc.padEnd(22)}${String(u.n).padStart(5)}${u.questions.padStart(5)} |               ${num0(u.perQuestion.max).padStart(5)}${num0(u.perQuestion.mean).padStart(6)}${num0(u.perQuestion.median).padStart(7)} |              ${num0(u.total.max).padStart(5)}${num0(u.total.mean).padStart(6)}${num0(u.total.median).padStart(7)}`,
    );
  }
  return out;
}

async function runProbeLength(opts) {
  const { askSystemOne } = require('./ask.cjs');
  const names = opts.cases || registry.list();
  const { loaded, errors } = loadFixtures(names);
  for (const e of errors) console.error(`FAIL ${e}`);
  const tags = await so.getJson(opts.baseUrl, '/api/tags', 3000);
  if (!tags.ok) {
    console.log(`ollama not reachable at ${opts.baseUrl}: ${tags.error}`);
    return 0;
  }
  const present = (tags.json.models || []).map((m) => m.name);
  const ctx = ctxOf(opts);
  const req = { baseUrl: opts.baseUrl, timeoutMs: opts.timeoutMs };
  let bad = errors.length;
  for (const model of opts.models) {
    if (!so.hasModel(present, model)) {
      console.log(`${model}: skipped (not pulled)`);
      continue;
    }
    let sent = 0;
    let over = 0;
    let failed = 0;
    const rows = [];
    for (const { fx } of loaded) {
      for (const s of contract.buildStates(fx, ctx)) {
        const label = `${model} ${fx.USE_CASE}/${s.c.id}`;
        if (s.error) {
          console.log(`${label} FAIL state() threw: ${s.error}`);
          failed += 1;
          continue;
        }
        sent += 1;
        const questions = contract.questionsOf(fx, s.c);
        const res = await askSystemOne(req, model, questions, s.state);
        if (!res.ok) {
          console.log(`${label} FAIL ${res.error}`);
          failed += 1;
          continue;
        }
        const row = probeRow(fx.USE_CASE, s.c.id, questions.length, res.usage.input_tokens);
        rows.push(row);
        if (overLimit(row)) {
          console.log(`${label} ${num0(row.perQuestion)} per question (${row.total} over ${row.k} question${row.k === 1 ? '' : 's'})`);
          over += 1;
        }
      }
    }
    console.log(`${model}: ${sent} sent, ${over} at or above ${PROBE_TOKENS} tokens per question (limit ${PROMPT_LIMIT}), ${failed} failed`);
    for (const l of formatProbe(model, summarizeProbe(rows))) console.log(l);
    bad += over + failed;
  }
  return bad > 0 ? 1 : 0;
}

async function main(opts) {
  if (opts.check) return runCheck(opts);
  if (opts.show) return runShow(opts);
  if (opts.probeLength) return runProbeLength(opts);
  throw new Error('check.cjs: nothing to do (--check, --show or --probe-length)');
}

module.exports = { main, runCheck, runShow, runProbeLength, loadFixtures, describeCounts, stats, probeRow, overLimit, summarizeProbe, formatProbe, PROBE_TOKENS, PROMPT_LIMIT };
