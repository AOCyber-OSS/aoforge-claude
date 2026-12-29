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
