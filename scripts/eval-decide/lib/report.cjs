'use strict';

// The report of the decision-model eval (quick 48): per-use-case tables from a run directory, with hybrid rows, flips and the
// pre-registered RULE verdict (lib/score.cjs).
//
//   main(opts)                   opts.report = the run directory (meta.json and records-*.jsonl). Reads them, loads each
//                                fixture named in meta (restricted to opts.cases), writes <dir>/metrics.json, then either
//                                writeGenerated(opts.write, md) or prints md. Returns the exit code (2: no usable run dir).
//   renderReport({fixtures, meta, records})  the markdown; fixtures are loaded fixture modules, records the parsed lines of
//                                every records-*.jsonl. With no records only the baseline rows are drawn.
//   buildReport(args)            {md, metrics}: renderReport plus the object written to metrics.json.
//   writeGenerated(file, md)     replaces the text between the two markers in file and leaves every other line alone.
//
// Rows per use case: the baseline (live from fixture.baseline.run); per model the repeats collapsed (score.collapseRepeats), then
// `hybrid:<model>` (score.hybridAnswers over the baseline and the collapsed answers) when baseline.aoforge && baseline.hybrid !== false;
// `chat:<m>` rows are shown beside them but are not passed to the rule (a chat baseline is a reference, not a candidate).
// A model's row covers the cases it has records for; an incomplete run is flagged under the table and in the verdict line.
//
// Prompt-cache replays (quick 48-11): a record's usage.cached_tokens is the server's prompt_eval_cached_count. A request whose
// cached tokens cover its whole input (isReplay) was answered from the cache, not computed, so p50 and p95 leave it out, and
// the report counts the replays per model and repeat. A record from before the count existed has no cached_tokens: only its
// repeat 1 is timed, as before.
//   isReplay(rec), latencyOf(recs), replaySummary(records), sliceNotes(fixture, ctx)   pure helpers, exported for the tests

const fs = require('fs');
const path = require('path');
const registry = require('./registry.cjs');
const contract = require('./contract.cjs');
const score = require('./score.cjs');
const metricsLib = require('./metrics.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const START = '<!-- eval-decide:generated:start -->';
const END = '<!-- eval-decide:generated:end -->';

// ── formatting ──────────────────────────────────────────────────────────────────────────────────────────────────

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const pct = (x) => (isNum(x) ? `${(x * 100).toFixed(1)}%` : '-');
const pct0 = (x) => (isNum(x) ? `${Math.round(x * 100)}%` : '-');
const fix3 = (x) => (isNum(x) ? x.toFixed(3) : '-');
const ms0 = (x) => (isNum(x) ? String(Math.round(x)) : '-');
const mean = (xs) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

function ciText(acc) {
  if (!acc || acc.n === 0 || !isNum(acc.rate)) return '-';
  return `${pct(acc.rate)} (${(acc.low * 100).toFixed(1)}-${(acc.high * 100).toFixed(1)})`;
}

const accText = (acc) => (acc && acc.n > 0 ? pct(acc.rate) : '-');
const cell = (x) => String(x).replace(/\|/g, '\\|');

function table(header, rows) {
  const out = [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`];
  for (const r of rows) out.push(`| ${r.map(cell).join(' | ')} |`);
  return out.join('\n');
}

// ── reading a run directory ─────────────────────────────────────────────────────────────────────────────────────

function readRecords(dir, warn) {
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /^records-.*\.jsonl$/.test(f)).sort();
  } catch (e) {
    return out;
  }
  for (const f of files) {
    let bad = 0;
    let firstBad = 0;
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (line.trim() === '') return;
      try {
        const r = JSON.parse(line);
        if (!r || typeof r.uc !== 'string' || typeof r.id !== 'string' || typeof r.model !== 'string') throw new Error('not a record');
        out.push(r);
      } catch (e) {
        bad += 1;
        if (firstBad === 0) firstBad = i + 1;
      }
    });
    if (bad > 0) warn(`${f}: skipped ${bad} unparsable line(s), the first at line ${firstBad}`);
  }
  return out;
}

// ── one use case ────────────────────────────────────────────────────────────────────────────────────────────────

function primaryGroups(fx, groupNames) {
  if (fx.PRIMARY === undefined || fx.PRIMARY === null || fx.PRIMARY === 'pooled') return groupNames.slice();
  return Array.isArray(fx.PRIMARY) ? fx.PRIMARY : [fx.PRIMARY];
}

/** majority(fx, names) -> accuracy of always answering each PRIMARY group's most common gold value, over its scored items. */
function majority(fx, names) {
  const counts = contract.goldCounts(fx);
  let best = 0;
  let all = 0;
  for (const g of names) {
    const byValue = Object.values(counts[g] || {});
    best += byValue.length === 0 ? 0 : Math.max(...byValue);
    all += byValue.reduce((a, b) => a + b, 0);
  }
  return all === 0 ? null : best / all;
}

const inputTokensOf = (r) => (r.usage && isNum(r.usage.input_tokens) ? r.usage.input_tokens : null);

/** isReplay(rec) -> whether the server answered the request entirely from its prompt cache (cached tokens cover the input). */
function isReplay(r) {
  if (!r || !r.usage) return false;
  const { cached_tokens: cached, input_tokens: input } = r.usage;
  return isNum(cached) && isNum(input) && input > 0 && cached >= input;
}

// A request is timed when it measured a computation: a counted request that was not a replay, or (a record with no count) a repeat 1.
const isTimed = (r) => (r.usage && isNum(r.usage.cached_tokens) ? !isReplay(r) : (r.repeat || 1) === 1);

/** latencyOf(recs) -> {n, answered, replays, p50, p95, inTok} over the answered requests; the percentiles and inTok are over the timed ones. */
function latencyOf(recs) {
  const answered = recs.filter((r) => r.answers);
  const timed = answered.filter(isTimed);
  const times = timed.map((r) => r.ms).filter(isNum);
  return {
    n: times.length,
    answered: answered.length,
    replays: answered.filter(isReplay).length,
    p50: metricsLib.percentile(times, 50),
    p95: metricsLib.percentile(times, 95),
    inTok: mean(timed.map(inputTokensOf).filter(isNum)),
  };
}

/**
 * replaySummary(records) -> Map model -> {answered, reported, replays, byRepeat: {[repeat]: {n, replays}}}. reported counts the answered
 * requests that carry a cached-token count; byRepeat covers those only.
 */
function replaySummary(records) {
  const out = new Map();
  for (const r of records) {
    if (!r.answers) continue;
    if (!out.has(r.model)) out.set(r.model, { answered: 0, reported: 0, replays: 0, byRepeat: {} });
    const s = out.get(r.model);
    s.answered += 1;
    if (!(r.usage && isNum(r.usage.cached_tokens))) continue;
    s.reported += 1;
    const k = r.repeat || 1;
    if (!s.byRepeat[k]) s.byRepeat[k] = { n: 0, replays: 0 };
    s.byRepeat[k].n += 1;
    if (isReplay(r)) {
      s.replays += 1;
      s.byRepeat[k].replays += 1;
    }
  }
  return out;
}

/**
 * sliceNotes(fx, ctx) -> one line per slice (the built-in hard and real, and every SUBSETS entry) that is empty or holds a single
 * class of PRIMARY gold values. The accuracy of a one-class slice is the rate on that class (a specificity or a recall), not an
 * accuracy over both. A slice of 10 or more items with a single item off its main class is called nearly one class. An empty hard
 * or real slice is not a note: a fixture need not have real cases.
 */
function sliceNotes(fx, ctx) {
  const full = score.scoreUseCase({ fixture: fx, cases: fx.CASES, answersById: new Map(), ctx });
  const slices = [['hard', full.hard, true], ['real', full.real, true], ...Object.entries(full.subsets).map(([name, s]) => [name, s, false])];
  const notes = [];
  for (const [name, s, builtIn] of slices) {
    const classes = Object.keys(s.golds || {});
    if (s.n === 0) {
      if (!builtIn) notes.push(`\`${name}\` is empty: its predicate selects no case, so its column reads - for every row.`);
    } else if (classes.length === 1 && s.n >= 2) {
      notes.push(`\`${name}\` holds one class: ${s.n} items, all ${classes[0]}. Its accuracy is the rate on that class alone, not a balanced accuracy.`);
    } else if (classes.length === 1) {
      notes.push(`\`${name}\` holds a single item (${classes[0]}).`);
    } else if (s.n >= 10) {
      const top = classes.reduce((a, b) => (s.golds[b] > s.golds[a] ? b : a));
      if (s.n - s.golds[top] <= 1) notes.push(`\`${name}\` is nearly one class: ${s.golds[top]} of ${s.n} items are ${top}. Its accuracy is close to the rate on that class alone.`);
    }
  }
  return notes;
}

/** analyse(fx, records, labels, ctx) -> {rows, groupNames, primaryNames, baseline, hasBaseline, ...} for one use case. */
function analyse(fx, records, labels, ctx) {
  const questionsOf = (c) => contract.questionsOf(fx, c);
  const ids = new Set(fx.CASES.map((c) => c.id));
  const baseline = fx.baseline || null;
  const hasHybrid = Boolean(baseline && baseline.aoforge && baseline.hybrid !== false);
  const rows = [];

  let baseAnswers = null;
  if (baseline) {
    baseAnswers = new Map();
    for (const c of fx.CASES) {
      let a = null;
      try {
        a = baseline.run(c, ctx);
      } catch (e) {
        a = null;
      }
      baseAnswers.set(c.id, a);
    }
    rows.push({
      label: baseline.label, kind: 'baseline', model: null, cases: fx.CASES,
      score: score.scoreUseCase({ fixture: fx, cases: fx.CASES, answersById: baseAnswers, ctx }),
      flips: null, latency: null, requests: 0, failed: 0, timedOut: 0, asked: null, sharedLatency: false, hybrid: false,
    });
  }

  const groupNames = rows.length > 0 ? Object.keys(rows[0].score.groups) : null;
  const incomplete = [];
  for (const label of labels) {
    const mine = records.filter((r) => r.model === label && r.uc === fx.USE_CASE && ids.has(r.id));
    if (mine.length === 0) continue;
    const seen = new Set();
    const byCase = new Map();
    for (const r of mine.slice().sort((a, b) => a.repeat - b.repeat)) {
      const key = JSON.stringify([r.id, r.repeat]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!byCase.has(r.id)) byCase.set(r.id, []);
      byCase.get(r.id).push(r.answers || null);
    }
    const attempted = fx.CASES.filter((c) => byCase.has(c.id));
    if (attempted.length < fx.CASES.length) incomplete.push(`${label} has records for ${attempted.length} of ${fx.CASES.length} cases`);
    const collapsed = new Map();
    for (const c of attempted) collapsed.set(c.id, score.collapseRepeats(byCase.get(c.id), questionsOf(c)));
    const uniq = mine.filter((r, i) => mine.findIndex((x) => x.id === r.id && x.repeat === r.repeat) === i);
    const failedRecs = uniq.filter((r) => !r.answers);
    // Ollama answers a request it has already seen from a prompt cache in a few ms (routing p50 50 ms computed, 3.5 ms replayed),
    // so latencyOf leaves the replays out (a record with no cached count: only its repeat 1)
    const latency = latencyOf(uniq);
    const modelScore = score.scoreUseCase({ fixture: fx, cases: attempted, answersById: collapsed, ctx });
    const flipsOf = (lists) => {
      const m = new Map();
      for (const [id, list] of lists) m.set(id, list);
      return score.flips(m);
    };
    rows.push({
      label, kind: label.startsWith('chat:') ? 'chat' : 'model', model: label, cases: attempted, score: modelScore,
      flips: flipsOf(byCase), latency, requests: uniq.length, failed: failedRecs.length, timedOut: failedRecs.filter((r) => r.timedOut).length,
      asked: null, sharedLatency: false, hybrid: false,
    });
    if (hasHybrid && !label.startsWith('chat:')) {
      const hybrids = new Map();
      for (const c of attempted) hybrids.set(c.id, score.hybridAnswers(baseAnswers.get(c.id), collapsed.get(c.id), questionsOf(c)));
      const repeatLists = new Map();
      for (const c of attempted) {
        repeatLists.set(c.id, byCase.get(c.id).filter(Boolean).map((a) => score.hybridAnswers(baseAnswers.get(c.id), a, questionsOf(c))));
      }
      const hybridScore = score.scoreUseCase({ fixture: fx, cases: attempted, answersById: hybrids, ctx });
      const names = primaryGroups(fx, Object.keys(hybridScore.groups));
      let items = 0;
      let asked = 0;
      for (const c of attempted) {
        for (const q of questionsOf(c)) {
          if (!names.includes(q.group || q.name) || c.gold[q.name] === undefined || c.gold[q.name] === null) continue;
          items += 1;
          const a = hybrids.get(c.id) ? hybrids.get(c.id)[q.name] : null;
          if (a && a.source === 'model') asked += 1;
        }
      }
      rows.push({
        label: `hybrid:${label}`, kind: 'hybrid', model: label, cases: attempted, score: hybridScore,
        flips: flipsOf(repeatLists), latency, requests: uniq.length, failed: failedRecs.length, timedOut: failedRecs.filter((r) => r.timedOut).length,
        asked: items === 0 ? null : asked / items, sharedLatency: true, hybrid: true,
      });
    }
  }
  const names = groupNames || (rows[0] ? Object.keys(rows[0].score.groups) : []);
  return {
    rows, groupNames: names, primaryNames: primaryGroups(fx, names), baseline, hasBaseline: Boolean(baseline && baseline.aoforge), incomplete,
    sliceNotes: sliceNotes(fx, ctx),
  };
}

function decisionOf(fx, an) {
  const cost = fx.COST;
  const rows = [];
  for (const r of an.rows) {
    if (r.kind === 'chat') continue;
    if (r.kind === 'hybrid' && !an.hasBaseline) continue;
    const p = r.score.primary;
    rows.push({
      label: r.label,
      kind: r.kind,
      model: r.model,
      acc: p.acc,
      errRate: cost === 'fp' ? p.fpRate : cost === 'fn' ? p.fnRate : null,
      failRate: r.requests > 0 ? r.failed / r.requests : null,
      flipRate: r.flips && r.flips.of > 0 ? r.flips.flipped / r.flips.of : null,
      p95: r.latency ? r.latency.p95 : null,
    });
  }
  if (!rows.some((r) => r.kind !== 'baseline')) return null;
  return score.decide({
    hasBaseline: an.hasBaseline,
    cost,
    accept: fx.ACCEPT !== undefined ? fx.ACCEPT : score.RULE.defaultAccept,
    latencyBudgetMs: fx.LATENCY_BUDGET_MS,
    rows,
  });
}

// ── rendering ───────────────────────────────────────────────────────────────────────────────────────────────────

const COLUMNS = ['row', 'n', 'acc (95% CI)', 'hard acc', 'real acc', 'F1 or +-1', 'FP', 'FN', 'Brier', 'ECE', 'p50 ms', 'p95 ms', 'fail', 'flips', 'asked model', 'in tok'];

function rowCells(r, typeOfPrimary) {
  const p = r.score.primary;
  const base = r.kind === 'baseline';
  const star = r.sharedLatency ? '*' : '';
  const second = typeOfPrimary === 'choice' ? fix3(p.f1) : typeOfPrimary === 'score' ? accText(p.pm1) : '-';
  const lat = r.latency;
  return [
    r.label,
    p.n,
    base && p.answered === 0 ? 'n/a' : ciText(p.acc),
    accText(r.score.hard.acc),
    accText(r.score.real.acc),
    second,
    pct(p.fpRate),
    pct(p.fnRate),
    fix3(p.brier) + (base && isNum(p.brier) ? ' (one-hot)' : ''),
    fix3(p.ece) + (base && isNum(p.ece) ? ' (one-hot)' : ''),
    lat ? ms0(lat.p50) + (isNum(lat.p50) ? star : '') : '-',
    lat ? ms0(lat.p95) + (isNum(lat.p95) ? star : '') : '-',
    base ? '-' : `${r.failed}/${r.requests}${r.timedOut > 0 ? ` (t/o ${r.timedOut})` : ''}`,
    r.flips && r.flips.of > 0 ? `${r.flips.flipped}/${r.flips.of}` : '-',
    r.asked === null ? '-' : pct0(r.asked),
    lat && isNum(lat.inTok) ? Math.round(lat.inTok) + star : '-',
  ];
}

function groupCell(r, g) {
  const s = r.score.groups[g];
  if (!s) return '-';
  if (r.kind === 'baseline' && s.answered === 0) return 'n/a';
  return s.n === 0 ? '-' : `${pct(s.acc.rate)} (${s.acc.k}/${s.n})`;
}

function sliceCell(s) {
  return s.n === 0 ? '-' : `${pct(s.acc.rate)} (${s.acc.k}/${s.n})`;
}

function renderUseCase(fx, an, decision, ruleOf) {
  const lines = [];
  const n = fx.CASES.length;
  const hard = fx.CASES.filter((c) => c.hard === true).length;
  const hasSrc = fx.CASES.some((c) => c.src !== undefined);
  const real = fx.CASES.filter((c) => c.src === 'real').length;
  const primary = an.primaryNames.join(', ');
  const b = an.baseline;
  lines.push(`### ${fx.USE_CASE}: ${fx.TITLE}`);
  lines.push('');
  lines.push(`- Source: ${fx.SOURCE}`);
  lines.push(`- Cases: ${n}; hard ${hard} (${pct0(hard / n)})${hasSrc ? `; real ${real} (${pct0(real / n)})` : ''}`);
  lines.push(`- PRIMARY: ${primary}; COST: ${fx.COST}; latency budget (p95): ${fx.LATENCY_BUDGET_MS} ms; ACCEPT: ${fx.ACCEPT !== undefined ? fx.ACCEPT : `${ruleOf.defaultAccept} (default)`}`);
  if (!b) lines.push('- Baseline: no AOForge heuristic');
  else if (!b.aoforge) lines.push(`- Baseline: ${b.label}, ${b.name}; not an AOForge heuristic, so a reference only`);
  else {
    lines.push(`- Baseline: ${b.label}, ${b.name}`);
    lines.push(`- Abstains when: ${b.abstain || 'never'}${b.hybrid === false ? '; no hybrid row for this use case' : ''}`);
  }
  const maj = majority(fx, an.primaryNames);
  lines.push(`- Majority-class accuracy of PRIMARY (always the commonest gold answer): ${pct(maj)}`);
  lines.push('');
  if (an.rows.length === 0) {
    lines.push('_No baseline and no model records for this use case._');
    lines.push('');
    return lines;
  }
  const typeOfPrimary = an.rows[0].score.primary.type;
  lines.push(table(COLUMNS, an.rows.map((r) => rowCells(r, typeOfPrimary))));
  lines.push('');
  if (an.rows.some((r) => r.sharedLatency)) lines.push('`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.');
  if (an.rows.some((r) => r.kind === 'chat')) lines.push('`chat:` rows are a reference (a JSON-schema chat model); the rule does not consider them.');
  for (const note of an.incomplete) lines.push(`Incomplete: ${note}.`);
  const replayed = an.rows.filter((r) => r.kind === 'model' && r.latency && r.latency.replays > 0);
  if (replayed.length > 0) {
    lines.push(`Prompt-cache replays, left out of p50 and p95: ${replayed.map((r) => `${r.label} ${r.latency.replays} of ${r.latency.answered} requests`).join('; ')}.`);
  }
  const noLatency = an.rows.filter((r) => r.kind === 'model' && r.latency && r.latency.answered > 0 && r.latency.n === 0);
  for (const r of noLatency) lines.push(`${r.label}: every answered request was a prompt-cache replay, so it has no latency and the rule treats a model with no p95 as ineligible; run it on a server with the disk KV cache off.`);
  if (an.rows.some((r) => r.sharedLatency) || an.rows.some((r) => r.kind === 'chat') || an.incomplete.length > 0 || replayed.length > 0) lines.push('');
  if (an.sliceNotes.length > 0) {
    lines.push('Slice notes:');
    lines.push('');
    for (const note of an.sliceNotes) lines.push(`- ${note}`);
    lines.push('');
  }

  if (an.groupNames.length >= 2) {
    lines.push('Accuracy per question group (k/n):');
    lines.push('');
    lines.push(table(['row', ...an.groupNames], an.rows.map((r) => [r.label, ...an.groupNames.map((g) => groupCell(r, g))])));
    lines.push('');
  }
  const subsetNames = Object.keys(fx.SUBSETS || {});
  if (subsetNames.length > 0) {
    lines.push('Accuracy per slice (k/n over PRIMARY):');
    lines.push('');
    lines.push(table(['row', ...subsetNames], an.rows.map((r) => [r.label, ...subsetNames.map((s) => sliceCell(r.score.subsets[s]))])));
    lines.push('');
  }

  if (!decision) {
    lines.push(`Rule verdict (RULE v${ruleOf.version}): not evaluated (no model records)`);
  } else {
    const flag = an.incomplete.length > 0 ? ' (the run is incomplete)' : '';
    lines.push(`Rule verdict (RULE v${ruleOf.version}): **${decision.verdict}**; separable from runner-up: ${decision.separable ? 'yes' : 'no'}; ${decision.reasons.join('; ')}${flag}`);
  }
  lines.push('');
  return lines;
}

const COLUMN_DEFS = [
  '`n`: scored PRIMARY items (a case with several PRIMARY questions counts once per question).',
  '`acc (95% CI)`: exact PRIMARY accuracy over items, with the Wilson 95% interval; a failed request counts as wrong; repeats are collapsed first (mean probabilities, then argmax), so the interval is over items, not repeats.',
  '`hard acc`, `real acc`: the same accuracy over the cases marked hard, and over cases with src real (`-` when there are none).',
  '`F1 or +-1`: macro-F1 for a choice PRIMARY; accuracy within one level for a score PRIMARY.',
  '`FP`, `FN`: the false-positive and false-negative rates of a yes/no PRIMARY, over answered items.',
  '`Brier`, `ECE`: the mean squared probability error and the 10-bin top-label calibration error over answered items; a baseline is always fully confident, so its figures are marked `(one-hot)`.',
  '`p50 ms`, `p95 ms`: warm wall-clock latency over the answered requests of that model that were computed. A request the server answered entirely from its prompt cache (cached tokens cover the input) is a replay, takes a few milliseconds and is left out; the discarded warm-up is not recorded. A record from before the cached count existed counts only in repeat 1.',
  '`fail`: failed requests over all requests of all repeats, timeouts in brackets.',
  '`flips`: cases whose answer changed between repeats, over cases with two or more answered repeats; `-` with one repeat (not measured).',
  '`asked model`: for a hybrid row, the share of PRIMARY items answered by the model because the heuristic abstained.',
  '`in tok`: mean input tokens per timed request: the sum over the request\'s question prompts, each the state plus one question.',
];

function dateRange(records) {
  const times = records.map((r) => r.at).filter((t) => typeof t === 'string').sort();
  return times.length === 0 ? 'no records' : `${times[0]} to ${times[times.length - 1]} (UTC)`;
}

/** cacheLines(summary, repeats) -> the markdown bullet (and caveats) on prompt-cache replays for the run section. */
function cacheLines(summary, repeats) {
  const models = Array.from(summary.entries()).filter(([, s]) => s.answered > 0);
  if (models.length === 0) return [];
  if (models.every(([, s]) => s.reported === 0)) return ['- Prompt cache: no record reports a cached-token count, so replays cannot be told from computed requests; only repeat 1 is timed.'];
  const parts = models.filter(([, s]) => s.reported > 0).map(([model, s]) => {
    const rounds = Object.keys(s.byRepeat).sort((a, b) => a - b).map((k) => `r${k} ${s.byRepeat[k].replays}`).join(', ');
    return `${model}: ${s.replays} of ${s.reported} answered requests (${pct(s.replays / s.reported)})${repeats > 1 ? `, by repeat ${rounds}` : ''}`;
  });
  const lines = [`- Prompt cache: requests the server answered entirely from its prompt cache (replays, a few ms, left out of p50 and p95): ${parts.join('; ')}.`];
  if (models.some(([, s]) => s.byRepeat[1] && s.byRepeat[1].replays > 0)) {
    lines.push('  A replay in repeat 1 means the server already held that prompt from an earlier process: the MLX runner keeps a disk KV cache that survives unloads and restarts. For latencies measured on fresh computations run against a server started with OLLAMA_KV_CACHE_DISK_SIZE=0 (README, "Repeats and the prompt cache"). Answers are unaffected: a replay returns the answer a computation gives.');
  }
  if (models.some(([, s]) => Object.entries(s.byRepeat).some(([k, v]) => Number(k) > 1 && v.replays > 0))) {
    lines.push('  Replays in a repeat after the first mean that repeat was not an independent computation, so the flips column understates instability for those cases.');
  }
  return lines;
}

/** buildReport({fixtures, meta, records}) -> {md, metrics}. */
function buildReport({ fixtures, meta, records }) {
  const m = meta || {};
  const rule = m.rule || score.RULE;
  const config = m.config || {};
  const ctx = { repoRoot: REPO_ROOT, maxStateChars: contract.MAX_STATE_CHARS, diffChars: isNum(config.diffChars) ? config.diffChars : 3500 };
  // meta's models first (its order), then models only the records know, and chat references last; each label once
  const listed = (m.models || []).map((x) => x.name);
  const extra = Array.from(new Set(records.map((r) => r.model))).filter((l) => !listed.includes(l)).sort();
  const labels = Array.from(new Set([...listed, ...extra]));
  labels.sort((a, b) => Number(a.startsWith('chat:')) - Number(b.startsWith('chat:')));

  const out = [];
  out.push('## Run');
  out.push('');
  out.push(`- Records: ${records.length}; ${dateRange(records)}`);
  out.push(`- HEAD at the start of the run: ${m.head ? String(m.head).slice(0, 12) : 'unknown'}; Ollama ${m.ollamaVersion || 'unknown'}`);
  out.push(`- Models: ${(m.models || []).length > 0 ? m.models.map((x) => `${x.name} (${x.status})`).join(', ') : 'none'}${config.chatModel ? `; chat reference: ${config.chatModel}` : ''}`);
  const repeats = config.repeat || 1;
  const repeatNote = repeats === 1
    ? ' (flips are not measured with one repeat)'
    : config.resetModel ? ' (the model is unloaded before each repeat so that it recomputes; see the prompt-cache line)' : ' (this run did not unload the model between repeats: a later repeat may be a replay; see the prompt-cache line)';
  out.push(`- Repeats per case: ${repeats}${repeatNote}; diff state cap: ${ctx.diffChars} characters`);
  out.push(...cacheLines(replaySummary(records), config.repeat || 1));
  out.push(`- RULE v${rule.version}, fixed before any model ran: a model or hybrid row is eligible when its failed requests are at most ${pct(rule.maxFailRate)}, its flipped cases at most ${pct(rule.maxFlipRate)} and its p95 within the use case's budget. With an AOForge heuristic a row must then beat the baseline by ${(rule.margin * 100).toFixed(0)} points of accuracy and, for COST fp or fn, keep that error within ${(rule.errSlack * 100).toFixed(0)} points of the baseline's; a pure model must also beat the best acceptable hybrid by ${(rule.margin * 100).toFixed(0)} points. With no AOForge heuristic a model needs accuracy of at least ACCEPT (default ${rule.defaultAccept}) and a Wilson low bound of at least ACCEPT minus ${(rule.lowSlack * 100).toFixed(0)} points. Numbers: margin ${rule.margin}, errSlack ${rule.errSlack}, lowSlack ${rule.lowSlack}, maxFailRate ${rule.maxFailRate}, maxFlipRate ${rule.maxFlipRate}, defaultAccept ${rule.defaultAccept}.`);
  out.push('- Hybrid rows: the heuristic decides when it fires and the model when it abstains; each use case below states its abstain condition.');
  out.push('');
  out.push('Columns:');
  out.push('');
  for (const d of COLUMN_DEFS) out.push(`- ${d}`);
  out.push('');
  out.push('## Results');
  out.push('');

  const metrics = { meta: { created: m.created || null, head: m.head || null, ollamaVersion: m.ollamaVersion || null, config, models: m.models || [], rule }, useCases: {} };
  const summary = [];
  for (const fx of fixtures) {
    const an = analyse(fx, records, labels, ctx);
    let decision = null;
    try {
      decision = decisionOf(fx, an);
    } catch (e) {
      out.push(`_The rule could not be applied to ${fx.USE_CASE}: ${e.message}_`);
    }
    out.push(...renderUseCase(fx, an, decision, rule));
    const primary = an.rows[0] ? an.rows[0].score.primary : null;
    const baseRow = an.rows.find((r) => r.kind === 'baseline') || null;
    summary.push({ fx, an, decision, baseRow, n: primary ? primary.n : 0 });
    metrics.useCases[fx.USE_CASE] = {
      title: fx.TITLE,
      cost: fx.COST,
      latencyBudgetMs: fx.LATENCY_BUDGET_MS,
      rows: Object.fromEntries(an.rows.map((r) => [r.label, {
        kind: r.kind, model: r.model, cases: r.cases.length, score: r.score, flips: r.flips, latency: r.latency,
        failures: { requests: r.requests, failed: r.failed, timedOut: r.timedOut }, askedModelShare: r.asked,
      }])),
      incomplete: an.incomplete,
      sliceNotes: an.sliceNotes,
      decision,
    };
  }

  out.push('## Summary');
  out.push('');
  out.push(table(
    ['use case', 'n', 'verdict', 'winner (acc, 95% CI)', 'baseline acc', 'winner p95 ms', 'budget ms', 'separable'],
    summary.map(({ fx, decision, baseRow, n }) => {
      if (!decision) return [fx.USE_CASE, n, 'n/a (no model records)', '-', baseRow ? pct(baseRow.score.primary.acc.rate) : '-', '-', fx.LATENCY_BUDGET_MS, '-'];
      const w = decision.winner;
      return [
        fx.USE_CASE, n, decision.verdict,
        w ? `${w.label} ${ciText(w.acc)}` : '-',
        baseRow ? pct(baseRow.score.primary.acc.rate) : 'no heuristic',
        w && w.kind !== 'baseline' && isNum(w.p95) ? ms0(w.p95) : '-',
        fx.LATENCY_BUDGET_MS,
        decision.separable ? 'yes' : 'no',
      ];
    }),
  ));
  out.push('');
  return { md: out.join('\n'), metrics };
}

function renderReport(args) {
  return buildReport(args).md;
}

// ── the generated region ────────────────────────────────────────────────────────────────────────────────────────

function template(region) {
  return [
    '# Decision-model eval: report',
    '',
    'Generated tables: run.cjs --report <dir> --write <file>; everything outside the markers is written by hand.',
    '',
    region,
    '',
    '## Recommendations',
    '',
    '_(written by hand after the run)_',
    '',
  ].join('\n');
}

/**
 * writeGenerated(file, md): replace the text between the generated markers and nothing else. A missing file is created from a
 * template; a file without markers gets the region before its `## Recommendations` heading, or at its end.
 */
function writeGenerated(file, md) {
  const region = `${START}\n${String(md).replace(/\s+$/, '')}\n${END}`;
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, template(region));
    return;
  }
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf(START);
  const z = text.indexOf(END);
  let next;
  if (a === -1 && z === -1) {
    const at = text.search(/^## Recommendations\s*$/m);
    next = at === -1 ? `${text.replace(/\s+$/, '')}\n\n${region}\n` : `${text.slice(0, at)}${region}\n\n${text.slice(at)}`;
  } else if (a === -1 || z === -1 || z < a) {
    throw new Error(`${file}: the generated-region markers are unbalanced; fix or remove them by hand`);
  } else {
    next = `${text.slice(0, a)}${region}${text.slice(z + END.length)}`;
  }
  fs.writeFileSync(file, next);
}

// ── the command ─────────────────────────────────────────────────────────────────────────────────────────────────

function main(opts) {
  const dir = opts.report;
  const warn = (msg) => process.stderr.write(`warning: ${msg}\n`);
  const metaFile = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaFile)) {
    console.error('no meta.json in the run directory given to --report');
    return 2;
  }
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  } catch (e) {
    console.error(`meta.json is unreadable: ${String(e.message).split('\n')[0]}`);
    return 2;
  }
  const records = readRecords(dir, warn);
  const inMeta = Object.keys(meta.fixtures || {});
  const names = registry.list().filter((n) => inMeta.includes(n) && (!opts.cases || opts.cases.includes(n)));
  const config = meta.config || {};
  const ctx = { repoRoot: REPO_ROOT, maxStateChars: contract.MAX_STATE_CHARS, diffChars: isNum(config.diffChars) ? config.diffChars : 3500 };
  const { fixtureHash } = require('./runner.cjs');
  const fixtures = [];
  for (const uc of names) {
    let fx;
    try {
      fx = registry.load(uc);
    } catch (e) {
      warn(`${uc}: cannot load the fixture (${String(e.message).split('\n')[0]}); left out of the report`);
      continue;
    }
    try {
      const built = contract.buildStates(fx, ctx);
      const hash = fixtureHash(fx, fx.CASES, built.map((s) => s.state));
      if (hash !== meta.fixtures[uc].hash) warn(`${uc}: the fixture differs from the one this run used (${meta.fixtures[uc].hash.slice(0, 8)} -> ${hash.slice(0, 8)}); labels or states changed after the run`);
    } catch (e) {
      warn(`${uc}: could not check the fixture hash (${String(e.message).split('\n')[0]})`);
    }
    fixtures.push(fx);
  }
  const { md, metrics } = buildReport({ fixtures, meta, records });
  fs.writeFileSync(path.join(dir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
  if (opts.write) {
    writeGenerated(opts.write, md);
    console.log(`report written: ${fixtures.length} use case(s), ${records.length} records; metrics.json is in the run directory`);
  } else {
    console.log(md);
  }
  return 0;
}

module.exports = { main, renderReport, buildReport, writeGenerated, readRecords, isReplay, latencyOf, replaySummary, sliceNotes, START, END };
