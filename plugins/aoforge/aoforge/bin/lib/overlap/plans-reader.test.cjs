'use strict';

// plans-reader.test.cjs (TRD 99-04) — the planned TRDs of every known repo, from directory listings first, read only.
//
// Test list (in this order):
//   1. A TRD with a SUMMARY is not a plan; one without is, with objective, trd, files_modified, requirements, wave,
//      depends_on and tasks [{name, files}].
//   2. An objective whose VERIFICATION says status: passed is skipped without reading its TRDs.
//   3. A TRD executed on a branch (SUMMARY only in the worktree copy) is not a plan anywhere.
//   4. The same TRD on main and in b7's worktree is one plan, the worktree copy (owner b7, where worktree); a TRD only
//      on main has owner null and where main.
//   5. Decimal ids (72.1-03), comma-string files_modified and an unreadable file (a warning) are handled.
//   6. Bounds: maxTrds cuts the list (skipped `limit`, newest objectives kept); a TRD over maxBytes is a warning.
//   7. wrong-owner: reading the whole world changes no listing and no mtime, and a main copy never gets an owner.
//   8. An objective a ROADMAP.md of the repo marks complete (`- [x] Objective 18:` or `- [x] **Objective 21: ...**`) is
//      skipped in every copy, its TRDs never read; `Objective 1` marks only objective 1 (10-01 stays) and a ticked TRD
//      line is no objective mark (83-02 stays). wrong-owner: b7's stale ROADMAP does not bring alpha's 18 back, beta's
//      mark for its own 83 never skips alpha's 83, and alpha's mark for 18 never skips beta's 18.
//   9. An archived objective (a directory of that name under `.aoforge/milestones/v<N>-objectives/`, as `milestone
//      complete` leaves it) is skipped, with its copy left in `.aoforge/objectives/` never read and the archive's own
//      TRDs never plans. wrong-owner: alpha's archive never skips another repo's directory of the same name.
//  10. A slugged SUMMARY (`83-01-fixtures-SUMMARY.md`, the TRD 53-02 pairing core uses) marks its TRD executed, as
//      `83-01-SUMMARY.md` does; a SUMMARY of another TRD key (83-01) never marks 83-02 or 83-04 executed.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const px = require('../__fixtures__/overlap-plan-fixtures.cjs');
const pr = require('./plans-reader.cjs');

let w;
before(() => {
  w = px.planWorld();
});
after(() => px.cleanup());

const keysOf = (r) => r.plans.map((p) => p.key).sort();
const planOf = (r, key) => r.plans.find((p) => p.key === key);

describe('parseTrd', () => {
  test('frontmatter and tasks from a TRD text', () => {
    const t = pr.parseTrd(px.trdText({
      objective: '41-billing-export', trd: '02', files: ['a.go'], requirements: ['BIL-02'], wave: 2, depends_on: ['41-01'],
      title: 'Owners export invoices.', tasks: [{ name: 'Task 1: One', files: ['a.go', 'b.go'] }],
    }));
    assert.deepEqual(t, {
      objective: '41-billing-export', trd: '02', title: 'Owners export invoices.', files_modified: ['a.go'], requirements: ['BIL-02'],
      wave: 2, depends_on: ['41-01'], tasks: [{ name: 'Task 1: One', files: ['a.go', 'b.go'] }],
    });
  });
});

describe('readPlans', () => {
  test('1. a delivered TRD is not a plan; a planned one is, with its fields', () => {
    const r = pr.readPlans({ repos: w.repos });
    assert.ok(!keysOf(r).includes('o/alpha#plan:41-01'));
    const p = planOf(r, 'o/alpha#plan:41-02');
    assert.equal(p.repo, 'o/alpha');
    assert.equal(p.objective, '41-billing-export');
    assert.equal(p.objective_dir, '41-billing-export');
    assert.equal(p.trd, '02');
    assert.deepEqual(p.files_modified, ['internal/billing/export.go', 'internal/billing/sub.go']);
    assert.deepEqual(p.requirements, ['BIL-02']);
    assert.equal(p.wave, 1);
    assert.deepEqual(p.depends_on, ['41-01']);
    assert.equal(p.title, 'Owners export invoices as CSV.');
    assert.deepEqual(p.tasks.map((t) => t.name), ['Task 2: Add CSV export for invoices', 'Task 3: Email the monthly invoice summary to owners', 'Task 4: Retry failed invoice webhooks']);
    assert.deepEqual(p.tasks[0].files, ['internal/billing/export.go']);
    assert.equal(p.path, path.join(w.alpha, '.aoforge', 'objectives', '41-billing-export', '41-02-csv-export-TRD.md'));
  });

  test('2. a verified objective is skipped without reading its TRDs', () => {
    const reads = [];
    const spy = { ...fs, readFileSync: (f, ...a) => { reads.push(String(f)); return fs.readFileSync(f, ...a); } };
    const r = pr.readPlans({ repos: w.repos, fs: spy });
    assert.ok(!keysOf(r).includes('o/alpha#plan:40-01'));
    assert.ok(!reads.some((f) => f.endsWith('40-01-old-TRD.md')), reads.join('\n'));
  });

  test('3. a TRD executed on a branch is not a plan anywhere', () => {
    const r = pr.readPlans({ repos: w.repos });
    assert.ok(!keysOf(r).includes('o/alpha#plan:44-01'));
  });

  test('4. the worktree copy wins with its owner; a main-only TRD has no owner', () => {
    const r = pr.readPlans({ repos: w.repos });
    assert.deepEqual(keysOf(r), ['o/alpha#plan:41-02', 'o/alpha#plan:42-01', 'o/alpha#plan:43-01', 'o/beta#plan:7-01']);
    const tiles = planOf(r, 'o/alpha#plan:42-01');
    assert.equal(tiles.owner, 'b7');
    assert.deepEqual(tiles.where, { kind: 'worktree', root: w.alphaWt, branch: 'feat/tiles' });
    assert.match(tiles.title, /worktree copy/);
    const main = planOf(r, 'o/alpha#plan:41-02');
    assert.equal(main.owner, null);
    assert.deepEqual(main.where, { kind: 'main', root: w.alpha, branch: null });
    assert.equal(planOf(r, 'o/alpha#plan:43-01').owner, 'b7');
  });

  test('5. decimal ids, comma-string files_modified and an unreadable file', () => {
    const extra = path.join(w.base, 'gamma');
    const dir = path.join(extra, '.aoforge', 'objectives', '72.1-gap');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '72.1-03-gap-TRD.md'), '---\nobjective: 72.1-gap\ntrd: "03"\nfiles_modified: a.go, b/c.go\n---\n\n<tasks>\n</tasks>\n');
    fs.mkdirSync(path.join(dir, '72.1-04-broken-TRD.md'));
    const r = pr.readPlans({ repos: [{ repo: 'o/gamma', root: extra, worktrees: [] }] });
    const p = planOf(r, 'o/gamma#plan:72.1-03');
    assert.deepEqual(p.files_modified, ['a.go', 'b/c.go']);
    assert.equal(p.trd, '03');
    assert.ok(r.warnings.some((x) => x.includes('72.1-04-broken-TRD.md')), r.warnings.join('\n'));
  });

  test('6. maxTrds keeps the newest objectives; a TRD over maxBytes is a warning', () => {
    const r = pr.readPlans({ repos: w.repos, limits: { ...pr.PLAN_LIMITS, maxTrds: 2 } });
    assert.deepEqual(keysOf(r), ['o/alpha#plan:42-01', 'o/alpha#plan:43-01']);
    assert.deepEqual(r.skipped.map((s) => [s.what, s.reason]).sort(), [['o/alpha#plan:41-02', 'limit'], ['o/beta#plan:7-01', 'limit']]);
    const small = pr.readPlans({ repos: w.repos, limits: { ...pr.PLAN_LIMITS, maxBytes: 300 } });
    assert.ok(small.warnings.some((x) => /41-02-csv-export-TRD\.md.*over 300 bytes/.test(x)), small.warnings.join('\n'));
    assert.ok(!keysOf(small).includes('o/alpha#plan:41-02'));
  });

  test('7. wrong-owner: nothing is written and a main copy never gets an owner', () => {
    const before = [w.alpha, w.alphaWt, w.beta].map(px.snapshot);
    const r = pr.readPlans({ repos: [{ ...w.repos[0], owner: 'c1' }, w.repos[1]] });
    assert.deepEqual([w.alpha, w.alphaWt, w.beta].map(px.snapshot), before);
    for (const p of r.plans.filter((x) => x.where.kind === 'main')) assert.equal(p.owner, null, p.key);
    assert.ok(!r.plans.some((p) => p.owner === 'c1'));
  });

  test('8. an objective the ROADMAP marks complete is skipped in every copy, its TRDs never read; wrong-owner: a mark covers only its own repo', () => {
    const d = px.doneWorld();
    const reads = [];
    const spy = { ...fs, readFileSync: (f, ...a) => { reads.push(String(f)); return fs.readFileSync(f, ...a); } };
    const r = pr.readPlans({ repos: d.repos, fs: spy });
    const keys = keysOf(r);
    for (const k of ['o/alpha#plan:18-03', 'o/alpha#plan:21-04']) assert.ok(!keys.includes(k), `${k}: its objective is marked complete`);
    assert.ok(!reads.some((f) => /(18-03-preview|21-04-loader)-TRD\.md$/.test(f)), reads.join('\n'));
    assert.ok(keys.includes('o/alpha#plan:10-01'), 'Objective 1 is marked, not 10');
    assert.ok(keys.includes('o/alpha#plan:83-02'), 'a ticked TRD line is not an objective mark');
    // wrong-owner
    assert.ok(!r.plans.some((p) => p.objective_dir === '18-polish'), 'b7\'s stale ROADMAP does not bring alpha\'s 18 back');
    assert.ok(keys.includes('o/alpha#plan:83-04'), 'beta\'s mark for its own 83 never skips alpha\'s');
    assert.equal(planOf(r, 'o/alpha#plan:83-04').owner, null);
    assert.equal(planOf(r, 'o/alpha#plan:83-05').owner, 'b7');
    assert.ok(keys.includes('o/beta#plan:18-01'), 'alpha\'s mark for 18 never skips beta\'s');
  });

  test('9. an archived objective is skipped and its leftover copy never read; wrong-owner: an archive covers only its own repo', () => {
    const d = px.doneWorld();
    const reads = [];
    const spy = { ...fs, readFileSync: (f, ...a) => { reads.push(String(f)); return fs.readFileSync(f, ...a); } };
    const r = pr.readPlans({ repos: d.repos, fs: spy });
    assert.ok(!keysOf(r).includes('o/alpha#plan:06-01'), 'archived in milestones/v1.1-objectives');
    assert.ok(!reads.some((f) => f.endsWith('06-01-aggregator-TRD.md')), reads.join('\n'));

    // wrong-owner: gamma has a 06-checks of its own and no archive; alpha's archive never skips it
    const gamma = path.join(d.base, 'gamma');
    const dir = path.join(gamma, '.aoforge', 'objectives', '06-checks');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '06-01-aggregator-TRD.md'), px.trdText({ objective: '06-checks', trd: '01', slug: 'aggregator', files: ['lib/todos.cjs'] }));
    const both = pr.readPlans({ repos: [...d.repos, { repo: 'o/gamma', root: gamma, worktrees: [] }] });
    assert.ok(keysOf(both).includes('o/gamma#plan:06-01'));
    assert.ok(!keysOf(both).includes('o/alpha#plan:06-01'));
  });

  test('10. a slugged SUMMARY marks its TRD executed; it never marks another TRD key', () => {
    const d = px.doneWorld();
    const r = pr.readPlans({ repos: d.repos });
    assert.deepEqual(keysOf(r), ['o/alpha#plan:10-01', 'o/alpha#plan:83-02', 'o/alpha#plan:83-04', 'o/alpha#plan:83-05', 'o/beta#plan:18-01']);
  });
});
