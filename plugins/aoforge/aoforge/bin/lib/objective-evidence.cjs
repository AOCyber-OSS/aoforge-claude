'use strict';

// `aof-tools verify objective-evidence <objective>` (TRD 76-04): the verifier's mechanical evidence
// collection in one call. Per TRD it runs `verify artifacts` and `verify key-links` (the must_haves
// checks), reads the SUMMARY's Self-Check and key-files (and whether each still exists), and counts
// the TRD's commits; for the objective it adds `verify objective-completeness`. The verifier then
// spends its tokens on the judgment: do the truths hold, is the wiring real, what is a stub.
//
// Read-only. Composes the existing verbs as subprocesses (each `output()` exits), so their JSON
// is reported unchanged.
//
// A checkpoint SUMMARY (misc.cjs `isCheckpointOnlySummary`: `## Progress` and no `## Self-Check`,
// written mid-run) is not a finished TRD (quick 36): it carries `checkpoint: true`, the rollup's
// `summaries` counts final SUMMARYs only and `checkpoints` names the rest.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { output, error, trdKey, resolveFrom } = require('./helpers.cjs');
const { extractFrontmatter } = require('./frontmatter.cjs');
const { findObjectiveInternal } = require('./objective.cjs');
const { isCheckpointOnlySummary } = require('./misc.cjs');
const { parseMustHavesBlock } = require('./frontmatter.cjs');
const { planningRoot } = require('./compat.cjs');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');

function verb(cwd, argv) {
  const r = spawnSync(process.execPath, [AOF_TOOLS, '--cwd', cwd, ...argv], { encoding: 'utf-8' });
  try { return JSON.parse(r.stdout); } catch { return { error: (r.stderr || r.stdout || '').trim().slice(0, 400), exit: r.status }; }
}

function keyFiles(fm) {
  const v = fm['key-files'];
  const out = [];
  const add = (x) => { if (typeof x === 'string' && x.trim()) out.push(x.trim().replace(/^`|`$/g, '').split(/\s+[—-]\s+|:\s/)[0]); };
  if (Array.isArray(v)) v.forEach(add);
  else if (v && typeof v === 'object') Object.values(v).forEach((l) => (Array.isArray(l) ? l.forEach(add) : add(l)));
  return [...new Set(out)];
}

function commitCount(cwd, key) {
  const r = spawnSync('git', ['log', '--oneline', '--all', `--grep=(${key})`], { cwd, encoding: 'utf-8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean).length : null;
}

const TRUTH_CUT = 80;
// The verifier runs once per objective, so a cold model may take its time to load (decision-client opts).
const MODEL_CALL = Object.freeze({ coldWaitMs: 60000 });

function realDecideOnce() {
  try { return require('./decision-client.cjs').decideOnce; } catch { return null; }
}

function truthsOf(trdAbs) {
  try {
    return parseMustHavesBlock(fs.readFileSync(trdAbs, 'utf-8'), 'truths').filter((t) => typeof t === 'string' && t.trim() !== '');
  } catch { return []; }
}

// The eval's structural checks, the ones verify-completion.js warns on: a failed Self-Check, no Task Evidence table,
// or a table holding only the empty row. Every truth gets the same rule-based answer.
function structurallyEvidenced(text) {
  return !/^## Self-Check:\s*FAILED/m.test(text) && text.includes('## Task Evidence') && !text.includes('| - | - | - | - |');
}

// A call that cannot be answered now will not be answered for the next TRD either: stop asking for this run.
const stopAsking = (reason) => reason === 'off' || reason === 'timeout' || (typeof reason === 'string' && reason.startsWith('unavailable'));

/**
 * screenSummary(decide, planningDir, trdAbs, text) -> {entries, stop}. `entries` is [{truth, evidenced, p}] when the model
 * answered every truth (source 'model'), else null; the rule-based answer adds nothing. Never throws.
 */
function screenSummary(decide, planningDir, trdAbs, text) {
  const truths = truthsOf(trdAbs);
  if (truths.length === 0) return { entries: null, stop: false };
  let res = null;
  try {
    res = decide(planningDir, 'summary-evidence', { summaryText: text, truths }, truths.map(() => structurallyEvidenced(text)), MODEL_CALL);
  } catch { return { entries: null, stop: true }; }
  if (!res || res.source !== 'model') return { entries: null, stop: Boolean(res) && stopAsking(res.reason) };
  if (!Array.isArray(res.value) || res.value.length !== truths.length) return { entries: null, stop: false };
  return {
    entries: truths.map((truth, i) => ({
      truth,
      evidenced: Boolean(res.value[i]),
      p: Array.isArray(res.p) && Number.isFinite(res.p[i]) ? res.p[i] : null,
    })),
    stop: false,
  };
}

/** evidence(cwd, objective, {decideOnce}) - `decideOnce` replaces the decision client (a test's), else the real one. */
function evidence(cwd, objective, opts = {}) {
  const obj = findObjectiveInternal(cwd, objective);
  if (!obj || !obj.found) throw new Error(`objective ${objective} not found`);
  const dir = path.join(cwd, obj.directory);
  const files = fs.readdirSync(dir).sort();
  const trds = files.filter((f) => /-TRD\.md$/.test(f));
  const out = [];
  const planningDir = planningRoot(cwd);
  let decide = typeof opts.decideOnce === 'function' ? opts.decideOnce : undefined;
  let asking = true;
  for (const trd of trds) {
    const key = trdKey(trd);
    const trdRel = path.join(obj.directory, trd);
    const summary = files.find((f) => /-SUMMARY\.md$/.test(f) && trdKey(f) === key);
    let summaryState = { exists: false };
    let summaryText = null;
    if (summary) {
      const text = fs.readFileSync(path.join(dir, summary), 'utf-8');
      summaryText = text;
      const self = text.match(/^## Self-Check:\s*(PASSED|FAILED)/m);
      const kf = keyFiles(extractFrontmatter(text));
      summaryState = {
        exists: true,
        path: path.join(obj.directory, summary),
        self_check: self ? self[1] : null,
        checkpoint: isCheckpointOnlySummary(text),
        key_files: kf.map((f) => ({ path: f, exists: fs.existsSync(resolveFrom(cwd, f)) })),
      };
    }
    const entry = {
      id: key,
      trd: trdRel,
      artifacts: verb(cwd, ['verify', 'artifacts', trdRel]),
      key_links: verb(cwd, ['verify', 'key-links', trdRel]),
      summary: summaryState,
      commits: commitCount(cwd, key),
    };
    if (asking && summaryState.exists && !summaryState.checkpoint) {
      if (decide === undefined) decide = realDecideOnce();
      if (typeof decide !== 'function') {
        asking = false;
      } else {
        const screened = screenSummary(decide, planningDir, path.join(dir, trd), summaryText);
        if (screened.entries) entry.model_evidence = screened.entries;
        if (screened.stop) asking = false;
      }
    }
    out.push(entry);
  }
  const completeness = verb(cwd, ['verify', 'objective-completeness', obj.objective_number]);
  const missingKeyFiles = out.flatMap((t) => (t.summary.key_files || []).filter((k) => !k.exists).map((k) => `${t.id}: ${k.path}`));
  const result = {
    objective: obj.objective_number,
    directory: obj.directory,
    trds: out,
    completeness,
    rollup: {
      trds: out.length,
      summaries: out.filter((t) => t.summary.exists && !t.summary.checkpoint).length,
      checkpoints: out.filter((t) => t.summary.exists && t.summary.checkpoint).map((t) => t.id),
      no_self_check: out.filter((t) => t.summary.exists && t.summary.self_check === null).map((t) => t.id),
      self_check_failed: out.filter((t) => t.summary.self_check === 'FAILED').map((t) => t.id),
      artifacts_failed: out.filter((t) => t.artifacts && t.artifacts.all_passed === false).map((t) => t.id),
      key_links_failed: out.filter((t) => t.key_links && t.key_links.all_verified === false).map((t) => t.id),
      no_commits: out.filter((t) => t.commits === 0).map((t) => t.id),
      missing_key_files: missingKeyFiles,
    },
  };
  // Present only when the model answered for at least one TRD: otherwise the rollup is what it always was.
  if (out.some((t) => t.model_evidence)) {
    result.rollup.model_unevidenced = out.flatMap((t) => (t.model_evidence || [])
      .filter((e) => !e.evidenced).map((e) => `${t.id}: ${e.truth.slice(0, TRUTH_CUT)}`));
  }
  return result;
}

function cmdVerifyObjectiveEvidence(cwd, objective, raw) {
  if (!objective) error('objective required: aof-tools verify objective-evidence <objective>');
  let r;
  try { r = evidence(cwd, objective); } catch (e) { error(e.message); }
  const x = r.rollup;
  const text = [
    `Objective ${r.objective}: ${x.summaries}/${x.trds} TRDs have a final SUMMARY`,
    ...['checkpoints', 'no_self_check', 'self_check_failed', 'artifacts_failed', 'key_links_failed', 'no_commits',
      'missing_key_files']
      .filter((k) => x[k].length).map((k) => `${k}: ${x[k].join(', ')}`),
    ...(x.model_unevidenced || []).map((e) => `model_unevidenced: ${e}`),
  ].join('\n');
  output(r, raw, `${text}\n`);
}

module.exports = { evidence, keyFiles, cmdVerifyObjectiveEvidence };
