'use strict';

// score.test.cjs (TRD 99-05) — overlaps between the units of one repo, scored and split into conflicts (active work)
// and opportunities (a plan involved).
//
// Test list (in this order):
//  10. Two alpha units sharing internal/billing/sub.go and subsystem billing, both high: raw 2 + 1 = 3, watch; with a
//      shared migrations barrier on top: conflict; the same pair at medium: 3 x 0.6 = 1.8, info.
//  11. Under the default map a shared top-level subsystem alone scores 0.25: info.
//  12. Units in different repos never pair; a unit never pairs with itself.
//  13. Active-vs-active pairs are conflicts; a plan vs an active unit sharing files is a sequence-after-active
//      opportunity (x 0.5) saving "avoids a conflict on K shared file(s)"; plan-vs-plan entries come from streamline
//      unchanged.
//  14. Two units owned by the same session are at most watch, same_owner: true.
//  Also: the weights and levels are pinned; at most 5 shared files count; conflicts sort by score, then id.
//  15. (quick 66) A stacked pair leaves conflicts for stacks, with no bundle; siblings stay a conflict; a plan beside
//      either unit of a stack is still sequenced after it.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const fp = require('./footprint.cjs');
const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const sc = require('./score.cjs');

const ALPHA = fp.parseMap(ux.ALPHA_MAP, '.aoforge/footprint.yml').map;
const alpha = (o) => ux.unit({ map: ALPHA, ...o });
const SUB = 'internal/billing/sub.go';
const EXPORT = 'internal/billing/export.go';

describe('score', () => {
  test('the weights and levels are the decision', () => {
    assert.deepEqual(sc.WEIGHTS, { barrier: 4, value: 3, file: 2, subsystem: 1, subsystemDefaultMap: 0.25 });
    assert.equal(sc.FILE_CAP, 5);
    assert.equal(sc.PLAN_FACTOR, 0.5);
    assert.deepEqual(sc.LEVELS, { conflict: 4, watch: 2 });
    assert.deepEqual([4, 3.99, 2, 1.99, 0].map(sc.levelOf), ['conflict', 'watch', 'watch', 'info', 'info']);
  });

  test('10. a shared file and subsystem is watch, a shared barrier makes it a conflict, medium confidence info', () => {
    const a = alpha({ branch: 'feat/a', files: [SUB] });
    const b = alpha({ branch: 'feat/b', files: [SUB, EXPORT] });
    const [w, ...rest] = sc.findings([a, b]).conflicts;
    assert.equal(rest.length, 0);
    assert.deepEqual(w.units, [a.key, b.key]);
    assert.deepEqual(w.shares, { barriers: [], values: [], files: [SUB], subsystems: ['billing'] });
    assert.equal(w.raw, 3);
    assert.equal(w.score, 3);
    assert.equal(w.level, 'watch');
    assert.match(w.id, /^ov-[0-9a-f]{10}$/);

    const a2 = alpha({ branch: 'feat/a', files: [SUB, 'migrations/0003_drop.sql'] });
    const b2 = alpha({ branch: 'feat/b', files: [SUB, 'migrations/0004_add.sql'] });
    const [c] = sc.findings([a2, b2]).conflicts;
    assert.deepEqual(c.shares.barriers, ['migrations']);
    assert.equal(c.raw, 7);
    assert.equal(c.level, 'conflict');

    const am = alpha({ branch: 'feat/a', files: [SUB], confidence: 'medium' });
    const [i] = sc.findings([am, b]).conflicts;
    assert.equal(i.raw, 3);
    assert.equal(i.score, 1.8);
    assert.equal(i.level, 'info');
  });

  test('11. under the default map a shared top-level directory alone is 0.25, info', () => {
    const a = ux.unit({ repo: 'o/beta', branch: 'feat/a', files: ['web/a.js'] });
    const b = ux.unit({ repo: 'o/beta', branch: 'feat/b', files: ['web/b.js'] });
    const [i] = sc.findings([a, b]).conflicts;
    assert.deepEqual(i.shares.subsystems, ['web']);
    assert.equal(i.score, 0.25);
    assert.equal(i.level, 'info');
  });

  test('12. units in different repos never pair, and a unit never pairs with itself', () => {
    const a = ux.unit({ repo: 'o/alpha', branch: 'feat/x', files: ['web/x.js'] });
    const b = ux.unit({ repo: 'o/beta', branch: 'feat/x', files: ['web/x.js'] });
    assert.deepEqual(sc.findings([a, b]), { conflicts: [], opportunities: [], stacks: [] });
    assert.deepEqual(sc.findings([a, a]).conflicts, []);
    const none = alpha({ branch: 'feat/none', files: ['README.md'] });
    assert.deepEqual(sc.findings([alpha({ branch: 'feat/a', files: [SUB] }), none]).conflicts, [], 'nothing shared, no finding');
  });

  test('13. active pairs are conflicts; a plan beside active work is an opportunity; streamline entries pass through', () => {
    const pr = alpha({ branch: 'fix/12-billing', files: [SUB], stage: 'pr', kinds: ['pr', 'branch'], pr: { number: 7, url: 'https://github.com/o/alpha/pull/7' } });
    const wt = alpha({ branch: 'feat/b', files: [SUB] });
    const plan = alpha({ key: 'o/alpha#plan:50-01', files: [SUB], stage: 'plan', kinds: ['plan'], root: null, plan: { key: 'o/alpha#plan:50-01', trd: '01' } });
    const plan2 = alpha({ key: 'o/alpha#plan:51-01', files: [SUB], stage: 'plan', kinds: ['plan'], root: null, plan: { key: 'o/alpha#plan:51-01', trd: '01' } });
    const streamlined = { id: 'op-0123456789', kind: 'sequence', members: [plan.key, plan2.key], owners: [], saving: 'avoids a conflict on 1 shared file(s)', proposal: 'Plan 51-01 after 50-01 (o/alpha): they share x.' };
    const r = sc.findings([pr, wt, plan, plan2], { opportunities: [streamlined] });
    assert.deepEqual(r.conflicts.map((c) => c.units), [[wt.key, pr.key]], 'unit keys sorted');
    assert.deepEqual(r.opportunities[0], streamlined);
    const seq = r.opportunities.filter((o) => o.kind === 'sequence-after-active');
    assert.deepEqual(seq.map((o) => o.members).sort(), [[pr.key, plan.key], [pr.key, plan2.key], [wt.key, plan.key], [wt.key, plan2.key]].sort());
    const first = seq.find((o) => o.members.includes(pr.key) && o.members.includes(plan.key));
    assert.equal(first.score, 1.5);
    assert.equal(first.level, 'info');
    assert.deepEqual(first.shares.files, [SUB]);
    assert.equal(first.saving, 'avoids a conflict on 1 shared file(s)');
    assert.deepEqual(first.order, [pr.key, plan.key]);
    assert.match(first.id, /^op-[0-9a-f]{10}$/);
    assert.equal(first.proposal, 'Plan 50-01 after PR #7 (o/alpha): they share internal/billing/sub.go.');
    const quiet = alpha({ key: 'o/alpha#plan:52-01', files: [EXPORT], stage: 'plan', kinds: ['plan'], root: null, plan: { key: 'o/alpha#plan:52-01', trd: '01' } });
    assert.deepEqual(sc.findings([pr, quiet]).opportunities, [], 'a shared subsystem alone does not sequence a plan');
  });

  test('14. two units of the same session are at most watch', () => {
    const owner = { session: ux.SESSION.b7, name: 'b7', source: 'session-file', confidence: 'high' };
    const a = alpha({ branch: 'feat/a', files: [SUB, 'migrations/0003_drop.sql'], owner });
    const b = alpha({ branch: 'feat/b', files: [SUB, 'migrations/0004_add.sql'], owner });
    const [same] = sc.findings([a, b]).conflicts;
    assert.equal(same.score, 7);
    assert.equal(same.level, 'watch');
    assert.equal(same.same_owner, true);
    const other = alpha({ branch: 'feat/b', files: [SUB, 'migrations/0004_add.sql'], owner: { session: ux.SESSION.c1, name: 'c1' } });
    const [diff] = sc.findings([a, other]).conflicts;
    assert.equal(diff.level, 'conflict');
    assert.equal(diff.same_owner, false);
  });

  test('15. stacked pairs are stacks, not conflicts; siblings stay; plans are sequenced as before', () => {
    const H = { lower: '1'.repeat(40), upper: '2'.repeat(40), side: '3'.repeat(40) };
    const ancestry = { 'o/alpha': { [H.lower]: [H.lower], [H.upper]: [H.lower, H.upper], [H.side]: [H.lower, H.side] } };
    const lower = alpha({ branch: 'feat/lower', files: [SUB], head: H.lower });
    const upper = alpha({ branch: 'feat/upper', files: [SUB], head: H.upper });
    const side = alpha({ branch: 'feat/side', files: [SUB], head: H.side });
    const plan = alpha({ key: 'o/alpha#plan:50-01', files: [SUB], stage: 'plan', kinds: ['plan'], root: null, plan: { key: 'o/alpha#plan:50-01', trd: '01' } });
    const r = sc.findings([upper, side, lower, plan], { ancestry });
    assert.deepEqual(r.stacks, [
      { units: [lower.key, side.key], via: 'ancestor' },
      { units: [lower.key, upper.key], via: 'ancestor' },
    ]);
    assert.deepEqual(r.conflicts.map((c) => c.units), [[side.key, upper.key]], 'siblings');
    assert.equal(r.opportunities.filter((o) => o.kind === 'sequence-after-active').length, 3);
    assert.equal(sc.findings([upper, side, lower]).conflicts.length, 3, 'with no ancestry every pair is a conflict, as before');

    const pr = alpha({ branch: 'feat/upper', files: [SUB], stage: 'pr', kinds: ['pr'], pr: { number: 2, url: 'https://github.com/o/alpha/pull/2', base: 'feat/lower' } });
    const byBase = sc.findings([lower, pr]);
    assert.deepEqual(byBase.stacks, [{ units: [lower.key, pr.key], via: 'pr-base' }]);
    assert.deepEqual(byBase.conflicts, []);
  });

  test('at most five shared files count, and conflicts sort by score then id', () => {
    const files = ['web/1.js', 'web/2.js', 'web/3.js', 'web/4.js', 'web/5.js', 'web/6.js', 'web/7.js'];
    const a = ux.unit({ repo: 'o/beta', branch: 'feat/a', files });
    const b = ux.unit({ repo: 'o/beta', branch: 'feat/b', files });
    const c = ux.unit({ repo: 'o/beta', branch: 'feat/c', files: ['web/1.js'] });
    const r = sc.findings([c, b, a]).conflicts;
    assert.equal(r[0].raw, 10.25);
    assert.deepEqual(r[0].units, [a.key, b.key]);
    assert.deepEqual(r.map((x) => x.score), [10.25, 2.25, 2.25]);
    assert.ok(r[1].id < r[2].id);
    assert.deepEqual(sc.findings([a, b, c]).conflicts.map((x) => x.id), r.map((x) => x.id), 'input order does not matter');
  });
});
