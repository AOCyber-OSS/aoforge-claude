'use strict';

// Tests for the pure parts of lib/report.cjs (quick 48-11): replay detection, latency over computed requests, the
// single-class slice notes and the rendered slice table. A hand-built toy fixture and hand-built records: no registry, no
// network, no git.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const report = require('./report.cjs');
const score = require('./score.cjs');

const { describe, it } = test;

const rec = (id, repeat, ms, cached, input = 300, p = 0.9) => ({
  uc: 'toy', id, model: 'm1', repeat, answers: { q: { type: 'noul', p } }, error: null, timedOut: false, ms,
  usage: { input_tokens: input, output_tokens: 0, ...(cached === undefined ? {} : { cached_tokens: cached }) }, at: '2026-12-18T10:00:00.000Z',
});

// six cases: the three "real" ones are all gold false; the 'empty' slice selects nothing
const toy = {
  USE_CASE: 'toy', TITLE: 'a toy', SOURCE: 'hand-built', COST: 'fp', LATENCY_BUDGET_MS: 100,
  QUESTIONS: [{ name: 'q', type: 'noul', instructions: 'Is it?', criteria: { false: 'no', true: 'yes' } }],
  PRIMARY: 'q',
  SUBSETS: { big: (c) => c.id.startsWith('b'), empty: () => false, withCtx: (c, ctx) => ctx.repoRoot === '/r' && c.id === 'b1' },
  CASES: [
    { id: 'b1', gold: { q: true }, hard: true, src: 'written', why: 'x' },
    { id: 'b2', gold: { q: false }, hard: false, src: 'real', why: 'x' },
    { id: 'b3', gold: { q: false }, hard: false, src: 'real', why: 'x' },
    { id: 'n1', gold: { q: false }, hard: true, src: 'real', why: 'x' },
    { id: 'n2', gold: { q: true }, hard: true, src: 'written', why: 'x' },
    { id: 'n3', gold: { q: true }, hard: false, src: 'written', why: 'x' },
  ],
  state: () => 's',
  baseline: null,
};
const META = { created: 'x', head: 'abc123abc123', ollamaVersion: '0.0', config: { repeat: 2, diffChars: 3500 }, models: [{ name: 'm1', status: 'present' }], rule: score.RULE };

describe('isReplay', () => {
  it('is true when the cached tokens cover the whole input', () => {
    assert.equal(report.isReplay(rec('a', 1, 5, 300, 300)), true);
    assert.equal(report.isReplay(rec('a', 1, 5, 301, 300)), true);
  });
  it('is false for a partial hit, no hit, an unreported count and an empty input', () => {
    assert.equal(report.isReplay(rec('a', 1, 40, 44, 300)), false);
    assert.equal(report.isReplay(rec('a', 1, 40, 0, 300)), false);
    assert.equal(report.isReplay(rec('a', 1, 40, undefined, 300)), false);
    assert.equal(report.isReplay({ ...rec('a', 1, 40, null, 300) }), false);
    assert.equal(report.isReplay(rec('a', 1, 40, 0, 0)), false);
    assert.equal(report.isReplay(null), false);
    assert.equal(report.isReplay({ uc: 'toy', id: 'a', answers: null, usage: null }), false);
  });
});

describe('latencyOf', () => {
  it('leaves replays out of p50 and p95 and counts them', () => {
    const recs = [rec('a', 1, 40, 44), rec('b', 1, 50, 44), rec('c', 1, 3, 300, 300), rec('d', 2, 4, 300, 300)];
    const lat = report.latencyOf(recs);
    assert.equal(lat.n, 2);
    assert.equal(lat.replays, 2);
    assert.equal(lat.answered, 4);
    assert.ok(lat.p50 >= 40 && lat.p50 <= 50, `p50 ${lat.p50}`);
    assert.ok(lat.p95 >= 40 && lat.p95 <= 50, `p95 ${lat.p95}`);
  });
  it('keeps repeats 2 and later when they were computed', () => {
    const lat = report.latencyOf([rec('a', 1, 40, 44), rec('a', 2, 44, 44)]);
    assert.equal(lat.n, 2);
    assert.equal(lat.replays, 0);
  });
  it('trusts only repeat 1 of a record that carries no cached count (a run from before the count existed)', () => {
    const lat = report.latencyOf([rec('a', 1, 40, undefined), rec('a', 2, 4, undefined), rec('b', 2, 5, undefined)]);
    assert.equal(lat.n, 1);
    assert.equal(lat.p50, 40);
  });
  it('is empty, with null percentiles, when every request was a replay', () => {
    const lat = report.latencyOf([rec('a', 1, 4, 300, 300), rec('b', 1, 5, 300, 300)]);
    assert.equal(lat.n, 0);
    assert.equal(lat.p50, null);
    assert.equal(lat.p95, null);
    assert.equal(lat.replays, 2);
  });
  it('ignores failed requests', () => {
    const failed = { ...rec('a', 1, 9000, 0), answers: null, usage: null, error: 'HTTP 400' };
    const lat = report.latencyOf([failed, rec('b', 1, 40, 44)]);
    assert.equal(lat.n, 1);
    assert.equal(lat.answered, 1);
  });
});

describe('replaySummary', () => {
  it('counts replays per model and repeat over answered requests that report a cached count', () => {
    const recs = [
      rec('a', 1, 40, 44), rec('b', 1, 4, 300, 300), rec('a', 2, 41, 44), rec('b', 2, 4, 300, 300),
      { ...rec('c', 1, 40, undefined), model: 'm2' },
      { ...rec('x', 1, 40, 0), answers: null, usage: null, error: 'HTTP 500' },
    ];
    const s = report.replaySummary(recs);
    assert.deepEqual(s.get('m1'), { answered: 4, reported: 4, replays: 2, byRepeat: { 1: { n: 2, replays: 1 }, 2: { n: 2, replays: 1 } } });
    assert.deepEqual(s.get('m2'), { answered: 1, reported: 0, replays: 0, byRepeat: {} });
  });
});

describe('sliceNotes', () => {
  it('names a slice that holds one class, an empty slice, and leaves a mixed slice alone', () => {
    const notes = report.sliceNotes(toy, { repoRoot: '/r' });
    const text = notes.join('\n');
    assert.match(text, /real/);
    assert.match(text, /3 items/);
    assert.match(text, /all false/);
    assert.match(text, /empty/);
    assert.doesNotMatch(text, /`hard`/, 'hard holds true and false');
    assert.doesNotMatch(text, /`big`/, 'big holds true and false');
  });
  it('passes ctx on to a SUBSETS predicate', () => {
    const text = report.sliceNotes(toy, { repoRoot: '/r' }).join('\n');
    assert.match(text, /withCtx.*single item.*true/s);
    const other = report.sliceNotes(toy, { repoRoot: '/elsewhere' }).join('\n');
    assert.match(other, /withCtx.*empty/s);
  });
  it('names a slice of 10 or more items with one item off its main class as nearly one class', () => {
    const many = {
      ...toy,
      SUBSETS: { skew: () => true },
      CASES: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, gold: { q: i === 0 }, hard: i % 2 === 0, src: 'written', why: 'x' })),
    };
    const text = report.sliceNotes(many, { repoRoot: '/r' }).join('\n');
    assert.match(text, /`skew` is nearly one class: 11 of 12 items are false/);
    const two = { ...many, CASES: many.CASES.map((c, i) => ({ ...c, gold: { q: i < 2 } })) };
    assert.doesNotMatch(report.sliceNotes(two, { repoRoot: '/r' }).join('\n'), /skew/, 'two items off the main class is a real minority');
  });
  it('says nothing about real when the fixture has no real cases', () => {
    const noReal = { ...toy, CASES: toy.CASES.map((c) => ({ ...c, src: 'written' })), SUBSETS: {} };
    assert.deepEqual(report.sliceNotes(noReal, { repoRoot: '/r' }), []);
  });
});

describe('buildReport', () => {
  const records = [
    rec('b1', 1, 40, 44), rec('b2', 1, 41, 44, 300, 0.1), rec('b3', 1, 3, 300, 300, 0.1), rec('n1', 1, 42, 44, 300, 0.1), rec('n2', 1, 43, 44), rec('n3', 1, 44, 44),
    rec('b1', 2, 40, 44), rec('b2', 2, 41, 44, 300, 0.1), rec('b3', 2, 3, 300, 300, 0.1), rec('n1', 2, 42, 44, 300, 0.1), rec('n2', 2, 43, 44), rec('n3', 2, 44, 44),
  ];
  const { md, metrics } = report.buildReport({ fixtures: [toy], meta: META, records });

  it('renders one column per declared slice, with its k/n', () => {
    const header = md.split('\n').find((l) => /^\| row \| big \| empty \| withCtx \|/.test(l));
    assert.ok(header, 'the slice table header');
    const row = md.split('\n').find((l) => /^\| m1 \| .*\(\d+\/\d+\) \| - \| /.test(l));
    assert.ok(row, 'the m1 slice row, with - for the empty slice');
  });
  it('prints the single-class and empty slice notes under the table', () => {
    assert.match(md, /Slice notes/);
    assert.match(md, /real.*3 items.*all false/s);
  });
  it('reports the replays in the run section and excludes them from latency', () => {
    assert.match(md, /Prompt cache/);
    assert.match(md, /m1: 2 of 12 answered requests/);
    assert.equal(metrics.useCases.toy.rows.m1.latency.replays, 2);
    assert.equal(metrics.useCases.toy.rows.m1.latency.n, 10);
  });
  it('explains a replay in repeat 1 as a prompt the server already held', () => {
    assert.match(md, /OLLAMA_KV_CACHE_DISK_SIZE=0/);
  });
  it('stays silent about the cache when no record reports a count', () => {
    const old = records.map((r) => ({ ...r, usage: { input_tokens: 300, output_tokens: 0 } }));
    const out = report.buildReport({ fixtures: [toy], meta: META, records: old }).md;
    assert.doesNotMatch(out, /OLLAMA_KV_CACHE_DISK_SIZE/);
    assert.match(out, /Prompt cache: no record reports a cached-token count/);
  });
  it('says whether the run unloaded the model between repeats, and that flips are not measured with one repeat', () => {
    const withReset = report.buildReport({ fixtures: [toy], meta: { ...META, config: { ...META.config, repeat: 2, resetModel: true } }, records }).md;
    assert.match(withReset, /Repeats per case: 2 \(the model is unloaded before each repeat/);
    assert.match(md, /Repeats per case: 2 \(this run did not unload the model between repeats/);
    const one = report.buildReport({ fixtures: [toy], meta: { ...META, config: { ...META.config, repeat: 1 } }, records: records.filter((r) => r.repeat === 1) }).md;
    assert.match(one, /Repeats per case: 1 \(flips are not measured with one repeat\)/);
  });
  it('says so when every answered request of a model was a replay, since the rule then has no p95 for it', () => {
    const allReplays = ['b1', 'b2', 'b3', 'n1', 'n2', 'n3'].map((id) => rec(id, 1, 4, 300, 300));
    const out = report.buildReport({ fixtures: [toy], meta: { ...META, config: { ...META.config, repeat: 1 } }, records: allReplays }).md;
    assert.match(out, /m1: every answered request was a prompt-cache replay/);
  });
  it('still renders the baseline-only report with no records', () => {
    const out = report.buildReport({ fixtures: [toy], meta: META, records: [] }).md;
    assert.match(out, /### toy: a toy/);
  });
});

describe('writeGenerated', () => {
  it('replaces the text between the markers and nothing else', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-decide-report-'));
    try {
      const file = path.join(dir, 'R.md');
      report.writeGenerated(file, 'A');
      fs.appendFileSync(file, '\nhand notes\n');
      report.writeGenerated(file, 'B');
      const text = fs.readFileSync(file, 'utf8');
      assert.match(text, /\nB\n/);
      assert.doesNotMatch(text, /\nA\n/);
      assert.match(text, /hand notes/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
