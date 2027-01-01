'use strict';

// run.test.cjs (TRD 99-06) — runOverlap: every source within one budget, to one report.
//
// Test list (in this order):
//  10. runOverlap calls the readers in order local -> GitHub -> plans -> core footprints -> assemble -> findings, with
//      the limits of RUN_LIMITS overridden by flags.
//  11. Budget: a reader that uses up the budget leaves the later ones skipped with reason budget; the report is still
//      built.
//  12. Core: with the fake ledger installed and a local checkout, PR footprints come from core (engine core), at most
//      RUN_LIMITS.corePrs; with none, the plugin's.
//  13. No ledger, no gh, no core: a report from local reads and plans only.
//  11 (99-08). --for touches:<a,b>: a claim unit of the running session with the intent footprint (the named
//      subsystems, their declared writes and reads, no barriers), reported against the others; an undeclared name is a
//      warning. 11b: flags.only narrows the repos.
//  11 (99-09). A run records the repos it discovered in seen-repos.json (root, slug, last_seen), newest first, at most
//      30, none older than 30 days, never inside a repo; flags.record false writes nothing.
//  Also: wrong-owner: the running session is labelled you only on its own units.
//  17 (quick 66). Stacks: a PR based on another unit's branch leaves conflicts for `stacks` (report and JSON); a chain
//      of three; --for keeps the subject's stack pairs; --plan lists none.
//  18 (quick 66). On a real stack world with no PRs: ancestry and equal heads are stacks, siblings and a worktree
//      parked on an old main commit stay conflicts, and a failed rev-list warns and leaves every pair a conflict.
//  19 (quick 66). In a checkout that has only the old planning directory, one warning naming the root and
//      /aoforge:adopt, and the run goes on; none in a current checkout or with no cwd.
//  20 (quick 66). On a real stack world: uncommitted edits to one file on both sides of a stack are a conflict too,
//      untracked files included; edits on one side, or to different files, are not.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const cw = require('../__fixtures__/overlap-cli-fixtures.cjs');
const gx = require('../__fixtures__/overlap-git-fixtures.cjs');
const lr = require('./local-reader.cjs');
const rp = require('./report.cjs');
const { planningProject } = require('../__fixtures__/legacy-layout-fixtures.cjs');
const { legacyLayoutMessage } = require('../planning-layout.cjs');
const ghClient = require('../gh-client.cjs');
const owners = require('./owners.cjs');
const asm = require('./assemble.cjs');
const sc = require('./score.cjs');
const run = require('./run.cjs');

const NOW = ux.NOW;

/** Readers answering from the 99-05 unit fixtures, recording each call: `{deps, calls}`. */
function fixtureDeps(extra = {}) {
  const s = ux.sources();
  const calls = [];
  const rec = (name, fn) => (...args) => {
    calls.push({ name, arg: args[0] });
    return fn(...args);
  };
  const deps = {
    discoverRepos: rec('discoverRepos', () => ({ repos: [{ root: '/repos/alpha', name: 'alpha', slug: 'o/alpha' }, { root: '/repos/beta', name: 'beta', slug: 'o/beta' }], warnings: [] })),
    currentCheckout: () => ({ main: '/repos/alpha', top: '/wt/a5-x', branch: 'feat/x' }),
    siblingPaths: () => [],
    readLocal: rec('readLocal', () => ({ units: s.local.units, roots: s.local.roots, skipped: [], warnings: [], refs_as_of: {} })),
    readSessions: rec('readSessions', () => ({ sessions: s.local.sessions, warnings: [] })),
    loadMap: rec('loadMap', (root) => ({ ok: true, map: root.endsWith('alpha') ? s.maps['o/alpha'] : s.maps['o/beta'] })),
    readGitHub: rec('readGitHub', () => ({ claims: s.github.claims, prs: s.github.prs, skipped: [], warnings: [], rate: null })),
    readPlans: rec('readPlans', () => ({ plans: s.plans, skipped: [], warnings: [] })),
    coreFootprint: rec('coreFootprint', () => ({ ok: false, reason: 'offline' })),
    ledgerReady: () => false,
    selfSession: () => s.self,
    assemble: rec('assemble', asm.assemble),
    findings: rec('findings', sc.findings),
    clock: () => Date.parse(NOW),
    // No state dir in the fixture world (home /home/none): nothing seen, nothing recorded.
    readSeen: () => [],
    recordSeen: () => {},
    ...extra,
  };
  return { deps, calls, s };
}

const runFixture = (flags = {}, extra = {}) => {
  const f = fixtureDeps(extra);
  return { ...f, report: run.runOverlap({ cwd: '/wt/a5-x', home: '/home/none', env: {}, now: NOW, flags, deps: f.deps }) };
};

describe('runOverlap', () => {
  test('RUN_LIMITS', () => {
    assert.equal(run.RUN_LIMITS.budgetMs, 120000);
    assert.equal(run.RUN_LIMITS.corePrs, 10);
    assert.equal(run.RUN_LIMITS.coreMs, 15000);
    assert.equal(run.RUN_LIMITS.local.maxWorktrees, 40);
    assert.equal(run.RUN_LIMITS.github.issues, 50);
    assert.equal(run.RUN_LIMITS.plans.maxTrds, 400);
  });

  test('10. readers in order local, GitHub, plans, core, then assemble and findings; flags override the limits', () => {
    const { calls, report } = runFixture({ limits: { local: { maxWorktrees: 3 }, github: { issues: 5 }, corePrs: 2 } }, { ledgerReady: () => true });
    const order = calls.map((c) => c.name).filter((n, i, xs) => ['readLocal', 'readGitHub', 'readPlans', 'coreFootprint', 'assemble', 'findings'].includes(n) && xs[i - 1] !== n);
    assert.deepEqual(order, ['readLocal', 'readGitHub', 'readPlans', 'coreFootprint', 'assemble', 'findings']);
    const local = calls.find((c) => c.name === 'readLocal').arg;
    assert.equal(local.limits.maxWorktrees, 3);
    assert.ok(local.limits.budgetMs <= 120000);
    assert.deepEqual(local.repos.map((r) => r.slug), ['o/alpha', 'o/beta']);
    assert.equal(calls.find((c) => c.name === 'readGitHub').arg.limits.issues, 5);
    assert.equal(calls.filter((c) => c.name === 'coreFootprint').length, 2, 'at most corePrs');
    assert.equal(report.version, 1);
    assert.equal(report.generated_at, NOW);
    assert.ok(report.conflicts.length > 0);
    assert.ok(report.conflicts.every((c) => c.bundle && c.bundle.id === c.id));
  });

  test('11. a reader that spends the budget leaves the rest skipped, and the report is still built', () => {
    let t = Date.parse(NOW);
    const f = fixtureDeps({ clock: () => t });
    const realLocal = f.deps.readLocal;
    f.deps.readLocal = (o) => {
      t += 200000;
      return realLocal(o);
    };
    const report = run.runOverlap({ cwd: '/wt/a5-x', home: '/home/none', env: {}, now: NOW, flags: {}, deps: f.deps });
    assert.ok(!f.calls.some((c) => c.name === 'readGitHub' || c.name === 'readPlans'));
    const budget = report.skipped.filter((x) => x.reason === 'budget').map((x) => x.source);
    assert.deepEqual(budget, ['github', 'plans']);
    assert.ok(report.units.length > 0);
    assert.deepEqual(report.sources_missing, ['github', 'plans']);
  });

  test('wrong-owner: you marks the running session\'s own units only', () => {
    const { report } = runFixture();
    const you = report.units.filter((u) => u.you).map((u) => u.key);
    assert.deepEqual(you, ['o/alpha#branch:feat/x']);
    assert.equal(report.self.name, 'a5');
    assert.ok(!report.units.find((u) => u.key === 'o/alpha#branch:fix/12-billing').you, 'a5 claims issue 12, but b7 works in the worktree');
  });

  describe('stacks (quick 66)', () => {
    const A = (branch) => `o/alpha#branch:${branch}`;
    /** The fixture PRs with the base of each numbered one replaced. */
    const based = (bases) => {
      const s = ux.sources();
      const prs = s.github.prs.map((p) => (bases[p.number] ? { ...p, base: bases[p.number] } : p));
      return { readGitHub: () => ({ claims: s.github.claims, prs, skipped: [], warnings: [], rate: null }) };
    };
    const pairsOf = (r) => r.conflicts.map((c) => c.units.join(' '));

    test('17. a PR on another PR\'s branch is a stack, in the report and the JSON', () => {
      const pair = [A('feat/migrate'), A('feat/migrate-2')];
      const plain = runFixture().report;
      assert.deepEqual(plain.stacks, []);
      assert.ok(pairsOf(plain).includes(pair.join(' ')));
      const { report } = runFixture({}, based({ 9: 'feat/migrate' }));
      assert.equal(report.version, 1);
      assert.deepEqual(report.stacks, [{ units: pair, via: 'pr-base' }]);
      assert.ok(!pairsOf(report).includes(pair.join(' ')));
      assert.equal(report.conflicts.length, plain.conflicts.length - 1);
      assert.deepEqual(JSON.parse(rp.toJson(report)).stacks, report.stacks);
    });

    test('17. a chain of three, and --for keeps the subject\'s pairs only', () => {
      const chain = based({ 8: 'fix/12-billing', 9: 'feat/migrate' });
      const all = runFixture({}, chain).report;
      assert.deepEqual(all.stacks.map((x) => x.units), [
        [A('feat/migrate'), A('feat/migrate-2')],
        [A('fix/12-billing'), A('feat/migrate')],
        [A('fix/12-billing'), A('feat/migrate-2')],
      ]);
      const bottom = runFixture({ forSubject: '#7' }, chain).report;
      assert.deepEqual(bottom.stacks.map((x) => x.units[1]), [A('feat/migrate'), A('feat/migrate-2')]);
      assert.deepEqual(runFixture({ forSubject: 'feat/x' }, chain).report.stacks, []);
      assert.deepEqual(runFixture({ plan: '50' }, chain).report.stacks, []);
    });

    test('18. a real stack world: ancestry and equal heads stack; siblings and the parked worktree conflict', () => {
      const s = gx.stackWorld();
      const env = { ...s.env, AOFORGE_OVERLAP_DIR: path.join(s.base, 'overlap'), AOFORGE_PROJECTS_FILE: path.join(s.base, 'projects.json') };
      const go = () => run.runOverlap({ cwd: s.main, home: s.home, env, now: gx.FIXED_NOW, flags: { github: false, record: false } });
      const L = (branch) => `local:alpha#branch:${branch}`;
      const conflictPairs = (r) => r.conflicts.map((c) => c.units.join(' ')).sort();
      try {
        const r = go();
        assert.deepEqual(r.stacks, [
          { units: [L('feat/lower'), L('feat/sibling')], via: 'ancestor' },
          { units: [L('feat/lower'), L('feat/twin')], via: 'ancestor' },
          { units: [L('feat/lower'), L('feat/upper')], via: 'ancestor' },
          { units: [L('feat/twin'), L('feat/upper')], via: 'ancestor' },
        ]);
        assert.deepEqual(conflictPairs(r), [
          [L('feat/sibling'), L('feat/twin')],
          [L('feat/sibling'), L('feat/upper')],
          [L('feat/twin'), L('parked/old')],
          [L('feat/upper'), L('parked/old')],
        ].map((p) => p.join(' ')));

        lr._setGitRunner((argv, options) => {
          if (argv.includes('rev-list')) return { status: 128, stdout: '', stderr: 'fatal: bad object', error: null };
          const x = spawnSync('git', argv, options);
          return { status: x.status, stdout: x.stdout || '', stderr: x.stderr || '', error: null };
        });
        const failed = go();
        assert.deepEqual(failed.stacks, []);
        assert.equal(failed.conflicts.length, 8);
        assert.ok(failed.warnings.some((w) => /local:alpha: commit ancestry not read \(fatal: bad object\)/.test(w)), failed.warnings.join('\n'));
      } finally {
        lr._setGitRunner(null);
        gx.cleanup();
      }
    });
  });

  test('20. uncommitted edits to one file on both sides of a stack are a conflict too', () => {
    const s = gx.stackWorld();
    const env = { ...s.env, AOFORGE_OVERLAP_DIR: path.join(s.base, 'overlap'), AOFORGE_PROJECTS_FILE: path.join(s.base, 'projects.json') };
    const go = () => run.runOverlap({ cwd: s.main, home: s.home, env, now: gx.FIXED_NOW, flags: { github: false, record: false } });
    const L = (branch) => `local:alpha#branch:${branch}`;
    const pairOf = (list, a, b) => list.find((x) => x.units.join(' ') === `${L(a)} ${L(b)}`);
    const write = (dir, rel, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    try {
      write(s.wt.lower, 'web/app.js', "export const app = 'lower, live';\n");
      write(s.wt.sibling, 'internal/billing/sub.go', 'package billing\n// live\n');
      const oneSide = go();
      assert.equal(pairOf(oneSide.conflicts, 'feat/lower', 'feat/upper'), undefined, 'one side only');
      assert.equal(pairOf(oneSide.conflicts, 'feat/lower', 'feat/sibling'), undefined, 'different files');

      write(s.wt.upper, 'web/app.js', "export const app = 'upper, live';\n");
      write(s.wt.lower, 'notes/plan.md', 'lower\n');
      write(s.wt.upper, 'notes/plan.md', 'upper\n');
      write(s.wt.upper, 'notes/other.md', 'upper only\n');
      const r = go();
      const live = pairOf(r.conflicts, 'feat/lower', 'feat/upper');
      assert.ok(live, JSON.stringify(r.conflicts.map((c) => c.units)));
      assert.deepEqual(live.shares, { barriers: [], values: [], files: ['notes/plan.md', 'web/app.js'], subsystems: [] });
      assert.equal(live.level, 'conflict');
      assert.equal(live.bundle.owner.key, L('feat/lower'));
      assert.ok(pairOf(r.stacks, 'feat/lower', 'feat/upper'), 'and it stays a stack');
      assert.match(rp.renderText(r), /both have uncommitted changes to notes\/plan\.md, web\/app\.js and feat\/upper is built on feat\/lower/);
    } finally {
      gx.cleanup();
    }
  });

  test('19. an old-layout checkout is one warning, and the report is still built', () => {
    const old = planningProject({ layout: 'legacy', git: false });
    const current = planningProject({ layout: 'aoforge', git: false });
    try {
      const f = fixtureDeps();
      const at = (cwd, home) => run.runOverlap({ cwd, home, env: {}, now: NOW, flags: {}, deps: f.deps });
      const message = legacyLayoutMessage(old.root);
      const r = at(old.root, old.home);
      assert.deepEqual(r.warnings, [message]);
      assert.ok(message.includes(old.root) && message.includes('/aoforge:adopt'));
      assert.ok(r.conflicts.length > 0, 'and it goes on');
      const sub = path.join(old.root, 'src', 'deep');
      fs.mkdirSync(sub, { recursive: true });
      assert.deepEqual(at(sub, old.home).warnings, [message], 'from a directory below the root');
      assert.deepEqual(at(current.root, current.home).warnings, []);
      assert.deepEqual(at(null, old.home).warnings, [], 'the sweep has no cwd');
    } finally {
      old.cleanup();
      current.cleanup();
    }
  });

  describe('in the CLI world', () => {
    before(() => owners._setPidCheck(() => true));
    after(() => {
      owners._setPidCheck(null);
      ghClient._setRunGh(null);
      cw.cleanup();
    });

    test('12. with the fake ledger, PR footprints come from core, at most corePrs', () => {
      const w = cw.cliWorld({ ledger: true });
      ghClient._setRunGh(w.fake.gh.run);
      const one = run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: { limits: { corePrs: 1 } } });
      const coreUnits = (r) => r.units.filter((u) => u.engine === 'core').map((u) => u.key);
      assert.equal(coreUnits(one).length, 1);
      assert.equal(w.fake.ledger.readCalls().filter((c) => c.argv.includes('footprint')).length, 1);
      assert.equal(one.ledger.configured, true);
      const all = run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: {} });
      assert.deepEqual(coreUnits(all).sort(), ['o/alpha#branch:feat/migrate', 'o/alpha#branch:fix/12-billing', 'o/beta#branch:feat/retries']);
      assert.equal(all.sources.core, 3);

      const plain = cw.cliWorld();
      const r = run.runOverlap({ cwd: plain.cwd, home: plain.home, env: plain.env, now: cw.FIXED_NOW, flags: {} });
      assert.deepEqual(coreUnits(r), []);
      assert.equal(r.ledger.configured, false);
    });

    test('13. no ledger, no gh, no core: a report from local reads and plans only', () => {
      const w = cw.cliWorld();
      ghClient._setRunGh(w.fake.gh.run);
      const r = run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: { github: false } });
      assert.equal(w.fake.gh.calls.length, 0);
      assert.equal(r.sources.github, 'not read');
      assert.ok(r.units.some((u) => u.kinds.includes('worktree')));
      assert.ok(r.units.some((u) => u.stage === 'plan'));
      assert.ok(!r.units.some((u) => u.kinds.includes('pr')));
      const ab = r.conflicts.find((c) => c.units.includes('o/alpha#branch:feat/a-billing') && c.units.includes('o/alpha#branch:fix/193-dashboard'));
      assert.deepEqual(ab.shares.values, ['subscription.status']);
      assert.ok(r.opportunities.length > 0);
      assert.equal(r.ledger.configured, false);
    });

    test('11 (99-08). --for touches:billing is a claim of this session with the intent footprint, against the others', () => {
      const w = cw.cliWorld();
      ghClient._setRunGh(w.fake.gh.run);
      let seen = null;
      const r = run.runOverlap({
        cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: { forSubject: 'touches:billing,nosuch' },
        deps: { findings: (units, o) => { seen = units; return sc.findings(units, o); } },
      });
      const key = 'o/alpha#claim:touches';
      assert.deepEqual(r.scope.units, [key]);
      assert.equal(r.scope.error, null);
      const unit = seen.find((u) => u.key === key);
      assert.equal(unit.stage, 'claim');
      assert.deepEqual(unit.footprint.subsystems, ['billing']);
      assert.deepEqual(unit.footprint.writes, ['subscription.status']);
      assert.deepEqual(unit.footprint.reads, []);
      assert.deepEqual(unit.footprint.barriers, []);
      assert.deepEqual(unit.files, []);
      const compact = r.units.find((u) => u.key === key);
      assert.equal(compact.you, true, 'its own claim');
      assert.equal(compact.owner.name, 'a5');
      assert.ok(r.conflicts.length > 0 && r.conflicts.every((c) => c.units.includes(key)));
      const dash = r.conflicts.find((c) => c.units.includes('o/alpha#branch:fix/193-dashboard'));
      assert.deepEqual(dash.shares.values, ['subscription.status']);
      assert.ok(r.warnings.some((x) => /touches: nosuch is not a subsystem of o\/alpha/.test(x)), r.warnings.join('\n'));
    });

    test('11b (99-08). flags.only narrows the repos to the named keys; wrong-owner: another repo\'s work is not read', () => {
      const w = cw.cliWorld();
      ghClient._setRunGh(w.fake.gh.run);
      const r = run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: { only: ['o/alpha'] } });
      assert.deepEqual(r.repos.map((x) => x.slug), ['o/alpha']);
      assert.ok(!r.units.some((u) => u.repo === 'o/beta'));
      assert.ok(!w.fake.gh.calls.some((c) => c.argv.includes('name=beta')));
    });

    test('11 (99-09). a run records its repos in seen-repos.json: at most 30, none over 30 days old, never in a repo', () => {
      const w = cw.cliWorld();
      ghClient._setRunGh(w.fake.gh.run);
      const file = path.join(w.overlapDir, 'seen-repos.json');
      const old = Array.from({ length: 35 }, (_, i) => ({
        root: `/gone/r${String(i).padStart(2, '0')}`, slug: null,
        last_seen: i < 5 ? '2026-11-20T00:00:00.000Z' : `2026-12-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`,
      }));
      fs.mkdirSync(w.overlapDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ version: 1, repos: old }));
      const before = w.snapshotAll();
      run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cw.FIXED_NOW, flags: { github: false } });
      const seen = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(seen.version, 1);
      assert.equal(seen.repos.length, 30);
      assert.deepEqual(seen.repos.slice(0, 2).map((r) => r.root).sort(), [w.beta, w.main].sort(), 'this run\'s repos first');
      assert.deepEqual(seen.repos.find((r) => r.root === w.main), { root: w.main, slug: 'o/alpha', last_seen: '2026-12-30T00:00:00.000Z' });
      const cutoff = Date.parse(cw.FIXED_NOW) - 30 * 86400000;
      assert.ok(seen.repos.every((r) => Date.parse(r.last_seen) >= cutoff), 'over 30 days old: dropped');
      for (let i = 1; i < seen.repos.length; i++) assert.ok(seen.repos[i - 1].last_seen >= seen.repos[i].last_seen, 'newest first');
      assert.deepEqual(w.changedSince(before), [], 'never inside a repo or worktree');

      const kept = fs.readFileSync(file, 'utf8');
      run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: '2026-12-31T00:00:00Z', flags: { github: false, record: false } });
      assert.equal(fs.readFileSync(file, 'utf8'), kept, 'record: false writes nothing (the claim/submit check)');
    });
  });
});
