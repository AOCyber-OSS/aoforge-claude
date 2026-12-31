'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { resourcePaths } = require('./paths.cjs');
const history = require('./history.cjs');

const GIB = 1073741824;
const DAY = 86400000;

function ctx(h, iso) {
  return { paths: resourcePaths({ home: h.home }), fs, now: () => Date.parse(iso) };
}

test('1. appendHistory writes one line per record into the UTC month file; readHistory returns them oldest first', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const c = ctx(h, '2026-12-28T12:40:00.000Z');
  history.appendHistory('jobs', fx.jobRecord({ at: '2026-12-28T12:33:00.000Z', exit: 0 }), c);
  history.appendHistory('jobs', fx.jobRecord({ at: '2026-12-28T12:35:00.000Z', exit: 1 }), c);
  const file = path.join(h.stateDir, 'history', 'jobs-2026-12.jsonl');
  assert.equal(fs.readFileSync(file, 'utf-8').trim().split('\n').length, 2);
  const all = history.readHistory('jobs', { ...c, sinceMs: DAY });
  assert.deepEqual(all.map((r) => r.exit), [0, 1]);
  assert.deepEqual(history.readHistory('capacity', { ...c, sinceMs: DAY }), []);
});

test('2. readHistory spans a month boundary, filters by age and skips a corrupt line', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const dir = path.join(h.stateDir, 'history');
  fs.writeFileSync(
    path.join(dir, 'jobs-2026-11.jsonl'),
    JSON.stringify(fx.jobRecord({ at: '2026-11-30T23:00:00.000Z', label: 'nov' })) + '\n{corrupt\n' +
      JSON.stringify(fx.jobRecord({ at: '2026-11-01T00:00:00.000Z', label: 'too old' })) + '\n',
  );
  fs.writeFileSync(path.join(dir, 'jobs-2026-12.jsonl'), JSON.stringify(fx.jobRecord({ at: '2026-12-01T01:00:00.000Z', label: 'dec' })) + '\n');
  fs.writeFileSync(path.join(dir, 'jobs-2026-10.jsonl'), JSON.stringify(fx.jobRecord({ at: '2026-10-15T00:00:00.000Z', label: 'oct' })) + '\n');
  const c = ctx(h, '2026-12-02T00:00:00.000Z');
  const got = history.readHistory('jobs', { ...c, sinceMs: 14 * DAY });
  assert.deepEqual(got.map((r) => r.label), ['nov', 'dec']);
});

test('3. pruneHistory deletes a month that ended 100 days ago and keeps one that ended 70 days ago', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const dir = path.join(h.stateDir, 'history');
  for (const name of ['jobs-2026-08.jsonl', 'jobs-2026-09.jsonl', 'capacity-2026-08.jsonl', 'capacity-2026-12.jsonl', 'notes.txt']) {
    fs.writeFileSync(path.join(dir, name), '{}\n');
  }
  // 2026-08 ended 2026-09-01, 100 days before 2026-12-10; 2026-09 ended 2026-10-01, 70 days before.
  const removed = history.pruneHistory({ ...ctx(h, '2026-12-10T00:00:00.000Z'), keepDays: 90 });
  assert.deepEqual(removed.sort(), ['capacity-2026-08.jsonl', 'jobs-2026-08.jsonl']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['capacity-2026-12.jsonl', 'jobs-2026-09.jsonl', 'notes.txt']);
});

test('4. jobStats: nearest-rank percentiles per label and kind; fewer than 5 samples give null percentiles', () => {
  const now = Date.parse('2026-12-28T12:00:00.000Z');
  const records = [];
  for (let i = 1; i <= 10; i++) {
    records.push(fx.jobRecord({ at: '2026-12-27T00:00:00.000Z', label: 'go test', kind: 'heavy', peak_rss_bytes: i * GIB, duration_ms: i * 60000 }));
  }
  for (let i = 1; i <= 4; i++) {
    records.push(fx.jobRecord({ at: '2026-12-27T00:00:00.000Z', label: 'flutter test', kind: 'light', peak_rss_bytes: i * GIB, duration_ms: 1000 }));
  }
  records.push(fx.jobRecord({ at: '2026-12-01T00:00:00.000Z', label: 'go test', kind: 'heavy', peak_rss_bytes: 99 * GIB }));
  const stats = history.jobStats(records, { now });
  assert.deepEqual(stats.byLabel['go test'], {
    kind: 'heavy',
    n: 10,
    p50_rss: 5 * GIB,
    p90_rss: 9 * GIB,
    p50_ms: 300000,
    p90_ms: 540000,
  });
  assert.deepEqual(stats.byLabel['flutter test'], { kind: 'light', n: 4, p50_rss: null, p90_rss: null, p50_ms: null, p90_ms: null });
  assert.equal(stats.byKind.heavy.n, 10);
  assert.equal(stats.byKind.heavy.p90_rss, 9 * GIB);
  assert.equal(stats.byKind.light.n, 4);
  assert.equal(stats.byKind.light.p90_rss, null);
  assert.deepEqual(history.jobStats([], { now }).byLabel, {});
});

// ─── TRD 100-02: a job counts by the lane it asked for ───

const AT_100 = Date.parse('2026-12-30T12:00:00.000Z');

test('100-02 1. byKind counts the asked lane: five heavy runs asked light count as light; records with no requested_kind count by kind', () => {
  const moved = fx.lightRuns('go test', [2, 2, 3, 3, 4], { requested_kind: 'light', kind: 'heavy' });
  const heavy = [6, 6, 7, 7, 8].map((g) => fx.jobRecord({ at: '2026-12-29T12:00:00.000Z', label: 'go test', kind: 'heavy', peak_rss_bytes: g * GIB }));
  const stats = history.jobStats([...moved, ...heavy], { now: AT_100 });
  assert.equal(stats.byKind.light.n, 5);
  assert.equal(stats.byKind.light.p90_rss, 4 * GIB);
  assert.equal(stats.byKind.heavy.n, 5);
  assert.equal(stats.byKind.heavy.p90_rss, 8 * GIB, 'the moved runs are not in heavy');
  const plain = history.jobStats(fx.lightRuns('node --test', [1, 1, 1, 1, 1]), { now: AT_100 });
  assert.equal(plain.byKind.light.n, 5, 'no requested_kind: counted by kind');
  assert.equal(plain.byKind.heavy.n, 0);
});

test('100-02 2. byLightLabel: the light-asked runs of each label (n, p90), null under 5 runs; heavy-asked runs are not in it', () => {
  const records = [
    ...fx.lightRuns('go test', [1, 1, 2, 2, 3, 6]),
    ...fx.lightRuns('flutter test', [2, 2, 2, 2]),
    ...[9, 9, 9, 9, 9].map((g) => fx.jobRecord({ at: '2026-12-29T12:00:00.000Z', label: 'go test', kind: 'heavy', peak_rss_bytes: g * GIB })),
  ];
  const stats = history.jobStats(records, { now: AT_100 });
  assert.deepEqual(stats.byLightLabel['go test'], { n: 6, p90_rss: 6 * GIB });
  assert.deepEqual(stats.byLightLabel['flutter test'], { n: 4, p90_rss: null });
  assert.deepEqual(Object.keys(stats.byLightLabel).sort(), ['flutter test', 'go test']);
  assert.deepEqual(history.jobStats([], { now: AT_100 }).byLightLabel, {});
  assert.equal(stats.byLabel['go test'].n, 11, 'byLabel still mixes both lanes');
});

test('100-03 11. a job\'s size is its tree peak plus its containers\' peak, in byLabel, byKind and byLightLabel; records without containers are unchanged', () => {
  const withContainers = fx.lightRuns('go test', [1, 1, 1, 1, 1]).map((r) => ({ ...r, containers_peak_bytes: 2 * GIB }));
  const plain = [4, 4, 4, 4, 4].map((g) => fx.jobRecord({ at: '2026-12-29T12:00:00.000Z', label: 'npm test', kind: 'heavy', peak_rss_bytes: g * GIB }));
  const stats = history.jobStats([...withContainers, ...plain], { now: AT_100 });
  assert.equal(stats.byLabel['go test'].p90_rss, 3 * GIB);
  assert.equal(stats.byLabel['go test'].p50_rss, 3 * GIB);
  assert.equal(stats.byKind.light.p90_rss, 3 * GIB);
  assert.deepEqual(stats.byLightLabel['go test'], { n: 5, p90_rss: 3 * GIB });
  assert.equal(stats.byLabel['npm test'].p90_rss, 4 * GIB, 'no containers_peak_bytes: the tree peak alone');
  assert.equal(stats.byKind.heavy.p90_rss, 4 * GIB);
  // A record whose tree was never sampled still counts its containers; one with neither is left out.
  const onlyContainers = fx.lightRuns('docker compose up', [0, 0, 0, 0, 0]).map((r) => ({ ...r, peak_rss_bytes: null, containers_peak_bytes: 2 * GIB }));
  const none = fx.lightRuns('make daemon', [0, 0, 0, 0, 0]).map((r) => ({ ...r, peak_rss_bytes: null, containers_peak_bytes: null }));
  const s2 = history.jobStats([...onlyContainers, ...none], { now: AT_100 });
  assert.equal(s2.byLabel['docker compose up'].p90_rss, 2 * GIB);
  assert.equal(s2.byLabel['make daemon'].p90_rss, null, 'no size at all: no percentile');
});
