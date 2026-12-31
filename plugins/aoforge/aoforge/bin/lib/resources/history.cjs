'use strict';

/**
 * Capacity and job history (TRD 93-04): monthly jsonl files under `<stateDir>/history/`, kept 90 days.
 *
 *   history/capacity-YYYY-MM.jsonl  one line per capacity check (hourly or daily)
 *   history/jobs-YYYY-MM.jsonl      one line per finished limited job (written by the runner, 93-05)
 *   history/agents-YYYY-MM.jsonl    one line per sampled subagent start or stop (track-agents, TRD 96-02)
 *
 * Every function takes `{paths, fs, now}` (paths = resourcePaths(...)); months are UTC.
 */

const nodeFs = require('fs');
const path = require('path');

const STREAMS = Object.freeze(['capacity', 'jobs', 'agents']);
const DAY_MS = 86400000;
const FILE_RE = /^(capacity|jobs|agents)-(\d{4})-(\d{2})\.jsonl$/;

function checkStream(stream) {
  if (!STREAMS.includes(stream)) throw new Error(`history: unknown stream "${stream}" (expected capacity, jobs or agents)`);
  return stream;
}

function monthKey(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** ms of the first instant after the month (the moment the month ended). */
function monthEnd(year, month) {
  return Date.UTC(year, month, 1); // month is 1-based here, so this is the 1st of the next month
}

/** Append one record as a JSON line to `<stream>-YYYY-MM.jsonl` (UTC month of now). */
function appendHistory(stream, record, { paths, fs = nodeFs, now = () => Date.now() } = {}) {
  checkStream(stream);
  fs.mkdirSync(paths.historyDir, { recursive: true });
  const file = path.join(paths.historyDir, `${stream}-${monthKey(now())}.jsonl`);
  fs.appendFileSync(file, JSON.stringify(record) + '\n');
  return file;
}

function listFiles(fs, dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Records with `at` within the last `sinceMs`, oldest first, from the month files that can hold them. */
function readHistory(stream, { paths, fs = nodeFs, now = () => Date.now(), sinceMs = 90 * DAY_MS } = {}) {
  checkStream(stream);
  const since = now() - sinceMs;
  const fromMonth = monthKey(since);
  const out = [];
  for (const name of listFiles(fs, paths.historyDir)) {
    const m = FILE_RE.exec(name);
    if (!m || m[1] !== stream || `${m[2]}-${m[3]}` < fromMonth) continue;
    let text;
    try {
      text = fs.readFileSync(path.join(paths.historyDir, name), 'utf-8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      const at = Date.parse(rec && rec.at);
      if (Number.isFinite(at) && at >= since) out.push(rec);
    }
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Delete month files whose whole month ended more than `keepDays` ago; returns the removed names. */
function pruneHistory({ paths, fs = nodeFs, now = () => Date.now(), keepDays = 90 } = {}) {
  const removed = [];
  for (const name of listFiles(fs, paths.historyDir)) {
    const m = FILE_RE.exec(name);
    if (!m) continue;
    if (now() - monthEnd(Number(m[2]), Number(m[3])) > keepDays * DAY_MS) {
      try {
        fs.rmSync(path.join(paths.historyDir, name), { force: true });
        removed.push(name);
      } catch {
        // A file that cannot be removed now is tried again at the next check.
      }
    }
  }
  return removed;
}

/** Nearest-rank percentile of an ascending array. */
function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1];
}

/** TRD 100-03: a job's measured size, its tree peak plus its containers' peak (either may be absent). */
function jobSize(r) {
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  return n(r.peak_rss_bytes) + n(r.containers_peak_bytes);
}

function summarise(records, minSamples) {
  const rss = records.map(jobSize).filter((v) => v > 0).sort((a, b) => a - b);
  const ms = records.map((r) => r.duration_ms).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const enough = records.length >= minSamples;
  return {
    n: records.length,
    p50_rss: enough ? percentile(rss, 50) : null,
    p90_rss: enough ? percentile(rss, 90) : null,
    p50_ms: enough ? percentile(ms, 50) : null,
    p90_ms: enough ? percentile(ms, 90) : null,
  };
}

/** TRD 100-02 (P-55): the lane a job asked for (a job moved light -> heavy keeps `requested_kind: 'light'`). */
function askedKind(r) {
  return r.requested_kind || r.kind;
}

/**
 * Per-label and per-kind job statistics over the last `days`: `{byLabel: {<label>: {kind, n, p50_rss, p90_rss,
 * p50_ms, p90_ms}}, byKind: {heavy, light}, byLightLabel: {<label>: {n, p90_rss}}}`. Fewer than `minSamples` records
 * give `n` and null percentiles. Machine-wide: every session's jobs count alike.
 *
 * TRD 100-02: `byKind` counts a job by the lane it asked for, so moving a label to heavy neither shrinks the light
 * budget nor pulls the next label over; `byLightLabel` is each label's light-asked runs only (a `go test` label mixes
 * `./...` runs with narrow ones).
 */
function jobStats(records, { days = 14, minSamples = 5, now = Date.now() } = {}) {
  const nowMs = typeof now === 'function' ? now() : now;
  const since = nowMs - days * DAY_MS;
  const recent = (records || []).filter((r) => r && Date.parse(r.at) >= since && typeof r.label === 'string');
  const byLabelRecords = new Map();
  for (const r of recent) {
    if (!byLabelRecords.has(r.label)) byLabelRecords.set(r.label, []);
    byLabelRecords.get(r.label).push(r);
  }
  const byLabel = {};
  for (const [label, list] of byLabelRecords) {
    byLabel[label] = { kind: list[list.length - 1].kind || null, ...summarise(list, minSamples) };
  }
  const byKind = {};
  for (const kind of ['heavy', 'light']) byKind[kind] = summarise(recent.filter((r) => askedKind(r) === kind), minSamples);
  const lightByLabel = new Map();
  for (const r of recent) {
    if (askedKind(r) !== 'light') continue;
    if (!lightByLabel.has(r.label)) lightByLabel.set(r.label, []);
    lightByLabel.get(r.label).push(r);
  }
  const byLightLabel = {};
  for (const [label, list] of lightByLabel) {
    const s = summarise(list, minSamples);
    byLightLabel[label] = { n: s.n, p90_rss: s.p90_rss };
  }
  return { byLabel, byKind, byLightLabel };
}

module.exports = { STREAMS, appendHistory, readHistory, pruneHistory, jobStats, percentile, askedKind };
