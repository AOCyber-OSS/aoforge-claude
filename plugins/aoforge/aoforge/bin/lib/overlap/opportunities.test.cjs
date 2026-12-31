'use strict';

// opportunities.test.cjs (TRD 99-04) — the planned-work streamline pass: duplicate and near-duplicate tasks, plans to
// merge, plans to sequence, subsystems that want one owner, each with its saving stated.
//
// Test list (in this order):
//    8. titleTokens and similarity: "Task 2: Add CSV export for invoices" vs "Task 1: Invoice CSV export" have equal
//       token sets {csv, export, invoice}; the 0.6 and 0.8 edges.
//    9. duplicate and near-duplicate task pairs across two TRDs of different objectives: one opportunity per TRD pair,
//       listing the task pairs and similarity; same-objective pairs never appear.
//   10. merge: two or more matched pairs between two same-repo TRDs -> kind merge, "saves N tasks: one TRD instead of two".
//   11. sequence: same-repo plans sharing files -> kind sequence, the worktree-owned plan first (else the lower
//       objective), "avoids a conflict on K shared file(s)"; a shared barrier class (migrations) also sequences.
//   12. one-owner: same-repo plans sharing a footprint.yml subsystem, different owners -> "one session instead of 2 in
//       <subsystem>"; under the default map with no shared file -> nothing.
//   13. cross-repo: equal token sets -> duplicate; 0.8 -> near-duplicate; 0.75 -> nothing; a shared requirement id
//       alone -> nothing.
//   14. ids: op- + 10 hex of sha256(kind + sorted member keys); the same input in any order gives the same ids.
//   15. wrong-owner: every opportunity's owners are the owners of its own members only.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');

const px = require('../__fixtures__/overlap-plan-fixtures.cjs');
const fp = require('./footprint.cjs');
const pr = require('./plans-reader.cjs');
const op = require('./opportunities.cjs');

let world;
let maps;
before(() => {
  world = px.planWorld();
  maps = { 'o/alpha': fp.loadMap(world.alpha).map, 'o/beta': fp.loadMap(world.beta).map };
});
after(() => px.cleanup());

const plans = () => pr.readPlans({ repos: world.repos }).plans;
const between = (ops, a, b) => ops.find((o) => o.members.includes(a) && o.members.includes(b));

describe('8. titleTokens and similarity', () => {
  test('equal token sets for two spellings of one task', () => {
    assert.deepEqual(op.titleTokens('Task 2: Add CSV export for invoices'), ['csv', 'export', 'invoice']);
    assert.deepEqual(op.titleTokens('Task 1: Invoice CSV export'), ['csv', 'export', 'invoice']);
    assert.equal(op.similarity('Task 2: Add CSV export for invoices', 'Task 1: Invoice CSV export'), 1);
    assert.deepEqual(op.titleTokens('Task 3: Address the class of process'), ['address', 'class', 'process']);
  });

  test('the 0.6 and 0.8 edges', () => {
    assert.equal(op.similarity('alpha beta gamma delta epsilon', 'alpha beta gamma delta'), 0.8);
    assert.equal(op.similarity('alpha beta gamma', 'alpha beta gamma delta epsilon'), 0.6);
    assert.equal(op.similarity('', 'alpha'), 0);
    assert.equal(op.THRESHOLDS.near, 0.6);
    assert.equal(op.THRESHOLDS.crossRepo, 0.8);
    const near = op.classifyTasks({ name: 'alpha beta gamma', files: ['x.go'] }, { name: 'alpha beta gamma delta epsilon', files: ['x.go'] }, { sameRepo: true, sharedRequirement: false });
    assert.equal(near, 'near-duplicate');
    const below = op.classifyTasks({ name: 'alpha beta', files: ['x.go'] }, { name: 'alpha beta gamma delta', files: ['x.go'] }, { sameRepo: true, sharedRequirement: true });
    assert.equal(below, null, '0.5 is below the near edge');
    const noLink = op.classifyTasks({ name: 'alpha beta gamma', files: [] }, { name: 'alpha beta gamma delta epsilon', files: [] }, { sameRepo: true, sharedRequirement: false });
    assert.equal(noLink, null, '0.6 needs a shared file or requirement');
    assert.equal(op.classifyTasks({ name: 'alpha', files: [] }, { name: 'alpha', files: [] }, { sameRepo: true }), null, 'one token is never a duplicate');
  });
});

describe('9-12. same repo', () => {
  test('9. task pairs are listed per TRD pair; same-objective pairs never appear', () => {
    const a = px.plan({ trdKey: '50-01', tasks: ['Task 1: Nightly backup of the ledger'], files: ['x/a.go'] });
    const b = px.plan({ trdKey: '51-01', tasks: ['Task 2: Ledger nightly backup', 'Task 3: Unrelated thing'], files: ['y/b.go'] });
    const c = px.plan({ trdKey: '50-02', objective: a.objective, tasks: ['Task 1: Nightly backup of the ledger'], files: ['x/a.go'] });
    const ops = op.streamline([a, b, c], {});
    const ab = between(ops, a.key, b.key);
    assert.equal(ab.kind, 'duplicate');
    assert.deepEqual(ab.shares.tasks, [{ a: 'Task 1: Nightly backup of the ledger', b: 'Task 2: Ledger nightly backup', similarity: 1, kind: 'duplicate' }]);
    assert.equal(between(ops, a.key, c.key), undefined, 'same objective');
  });

  test('10. two matched pairs between two TRDs is a merge', () => {
    const o = between(op.streamline(plans(), { maps }), 'o/alpha#plan:41-02', 'o/alpha#plan:43-01');
    assert.equal(o.kind, 'merge');
    assert.equal(o.saving, 'saves 2 tasks: one TRD instead of two');
    assert.deepEqual(o.shares.requirements, ['BIL-02']);
    assert.equal(o.shares.tasks.length, 2);
    assert.match(o.proposal, /^Merge 43-01 into 41-02 \(o\/alpha\)/);
  });

  test('11. shared files sequence, the worktree-owned plan first', () => {
    const o = between(op.streamline(plans(), { maps }), 'o/alpha#plan:41-02', 'o/alpha#plan:42-01');
    assert.equal(o.kind, 'sequence');
    assert.deepEqual(o.order, ['o/alpha#plan:42-01', 'o/alpha#plan:41-02']);
    assert.deepEqual(o.shares.files, ['internal/billing/sub.go']);
    assert.equal(o.saving, 'avoids a conflict on 1 shared file(s)');
    assert.match(o.proposal, /^Plan 41-02 after 42-01 \(o\/alpha\)/);
  });

  test('11. with no owner the lower objective goes first; a shared migrations barrier sequences', () => {
    const a = px.plan({ trdKey: '61-01', files: ['migrations/0007_a.sql'] });
    const b = px.plan({ trdKey: '60-02', files: ['migrations/0008_b.sql'] });
    const o = between(op.streamline([a, b], {}), a.key, b.key);
    assert.equal(o.kind, 'sequence');
    assert.deepEqual(o.order, [b.key, a.key]);
    assert.deepEqual(o.shares.barriers, ['migrations']);
    assert.equal(o.saving, 'avoids a conflict on the migrations barrier');
  });

  test('12. a shared footprint.yml subsystem with two owners wants one owner; the default map alone never', () => {
    const a = px.plan({ trdKey: '70-01', files: ['internal/billing/a.go'], owner: 'a5' });
    const b = px.plan({ trdKey: '71-01', files: ['internal/billing/b.go'], owner: 'b7' });
    const o = between(op.streamline([a, b], { maps }), a.key, b.key);
    assert.equal(o.kind, 'one-owner');
    assert.deepEqual(o.shares.subsystems, ['billing']);
    assert.equal(o.saving, 'one session instead of 2 in billing');
    assert.match(o.proposal, /^Give o\/alpha\/billing one owner: /);
    assert.deepEqual(op.streamline([a, b], {}), [], 'default map: shared top-level directory only');
    const same = px.plan({ trdKey: '71-01', files: ['internal/billing/b.go'], owner: 'a5' });
    assert.deepEqual(op.streamline([a, same], { maps }), [], 'one owner already');
  });
});

describe('13. cross-repo', () => {
  test('equal sets duplicate, 0.8 near-duplicate, 0.75 nothing', () => {
    const o = between(op.streamline(plans(), { maps }), 'o/alpha#plan:41-02', 'o/beta#plan:7-01');
    assert.equal(o.kind, 'duplicate');
    assert.deepEqual(o.shares.tasks.map((t) => [t.a, t.b, t.similarity, t.kind]), [
      ['Task 2: Add CSV export for invoices', 'Task 1: CSV export for invoices', 1, 'duplicate'],
      ['Task 3: Email the monthly invoice summary to owners', 'Task 2: Email monthly invoice summary', 0.8, 'near-duplicate'],
    ]);
    assert.ok(!o.shares.tasks.some((t) => /Retry/.test(t.a)), '0.75 is not a near-duplicate across repos');
    assert.deepEqual(o.shares.files, []);
    assert.deepEqual(o.shares.requirements, [], 'requirement ids are per repo');
  });

  test('a shared requirement id across repos alone is nothing', () => {
    const a = px.plan({ repo: 'o/alpha', trdKey: '80-01', requirements: ['BIL-02'], tasks: ['Task 1: Something here'] });
    const b = px.plan({ repo: 'o/beta', trdKey: '9-01', requirements: ['BIL-02'], tasks: ['Task 1: Entirely different work'] });
    assert.deepEqual(op.streamline([a, b], {}), []);
  });
});

describe('14-15. ids and owners', () => {
  test('14. ids are op- + 10 hex of sha256(kind + sorted member keys), stable under reordering', () => {
    const ops = op.streamline(plans(), { maps });
    for (const o of ops) {
      const want = 'op-' + crypto.createHash('sha256').update([o.kind, ...[...o.members].sort()].join('\n')).digest('hex').slice(0, 10);
      assert.equal(o.id, want);
      assert.equal(op.opportunityId(o.kind, [...o.members].reverse()), o.id);
    }
    assert.deepEqual(op.streamline([...plans()].reverse(), { maps }), ops);
    const kinds = ops.map((o) => o.kind);
    assert.deepEqual(kinds, [...kinds].sort((x, y) => op.KIND_ORDER.indexOf(x) - op.KIND_ORDER.indexOf(y)));
  });

  test('15. wrong-owner: owners come from the members only', () => {
    const ps = plans();
    const ownerOfKey = Object.fromEntries(ps.map((p) => [p.key, p.owner]));
    for (const o of op.streamline(ps, { maps })) {
      const allowed = new Set(o.members.map((k) => ownerOfKey[k]).filter(Boolean));
      assert.deepEqual(o.owners, [...allowed].sort(), o.id);
      for (const name of ['a5', 'c1']) assert.ok(!o.proposal.includes(` ${name}`) || allowed.has(name), o.proposal);
    }
  });

  test('15. wrong-owner: a one-owner proposal names a member owner, never another session', () => {
    const a = px.plan({ trdKey: '70-01', files: ['internal/dashboard/a.go'], owner: 'a5' });
    const b = px.plan({ trdKey: '71-01', files: ['internal/dashboard/b.go'], owner: 'b7' });
    const [o] = op.streamline([a, b], { maps });
    assert.ok(['a5', 'b7'].some((n) => o.proposal.endsWith(`one owner: ${n}`)), o.proposal);
    assert.ok(path.isAbsolute(world.alpha));
  });
});
