'use strict';

// overlap-cli.test.cjs (TRD 99-06) — `aof-tools overlap`, outermost first, in the hermetic CLI world.
//
// Test list (in this order):
//  1. `overlap` prints the two sections in order with the world's conflict and opportunities, exit 0, and writes
//     <state>/overlap/last.json only.
//  2. `overlap --json` prints the report JSON (version 1, conflicts, opportunities, sources, ledger); --raw is the same.
//  3. --for https://github.com/o/alpha/pull/7 keeps only findings with PR 7's unit; --for fix/12-billing the same; an
//     unknown subject exits 1 naming it.
//  4. --plan 43 lists the opportunities of objective 43's TRDs only, exit 0.
//  5. --no-github: no gh call and "GitHub not read" in Sources; gh failing: a Skipped line, exit 0.
//  6. show prints the saved report with its age; with no saved report exit 1 "no report yet: run aof-tools overlap".
//  7. An unknown flag or subcommand exits 1 before any read (the fakes record no call).
//  8. Dispatch: node aof-tools.cjs overlap --no-github --json in the world exits 0 with JSON; overlap --help prints the
//     usage.
//  9. wrong-owner: a5's units say (you), b7's and c1's never do; no file in any fixture repo or worktree changed.
// 15 (99-09). `overlap sweep [--json]` and `overlap schedule install|uninstall|status [--json]` (launchctl through the
//     seam, a fake home); an unknown schedule action exits 1 before any call; help's usage lists them.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const cw = require('../__fixtures__/overlap-cli-fixtures.cjs');
const ghClient = require('../gh-client.cjs');
const owners = require('./owners.cjs');
const localReader = require('./local-reader.cjs');
const cli = require('./overlap-cli.cjs');

const AOF = path.join(__dirname, '..', '..', 'aof-tools.cjs');
const NOW = cw.FIXED_NOW;

let w;
const runCli = (argv, o = {}) => {
  const world = o.world || w;
  ghClient._setRunGh(world.fake.gh.run);
  return cli.runOverlapCli({ argv, cwd: o.cwd || world.cwd, home: world.home, env: o.env || world.env, now: o.now || NOW, deps: o.deps });
};
const json = (r) => JSON.parse(r.stdout);

describe('aof-tools overlap', () => {
  before(() => {
    owners._setPidCheck(() => true);
    w = cw.cliWorld();
  });
  after(() => {
    owners._setPidCheck(null);
    ghClient._setRunGh(null);
    localReader._setGitRunner(null);
    cw.cleanup();
  });

  test('1. the report: conflicts, then opportunities; only last.json (and, since 99-09, seen-repos.json) is written', () => {
    const before = w.snapshotAll();
    const r = runCli([]);
    assert.equal(r.code, 0, r.stderr);
    const conflicts = r.stdout.indexOf('Conflicts in active work (');
    const opportunities = r.stdout.indexOf('Streamline opportunities in planned work (');
    assert.ok(conflicts > 0 && opportunities > conflicts, r.stdout);
    assert.match(r.stdout, / conflict {2}o\/alpha: branch feat\/a-billing \(a5, you\) and PR #7 fix\/12-billing \(b7\)$/m);
    assert.match(r.stdout, /^ {4}share {3}files internal\/billing\/sub\.go; values subscription\.status; subsystems billing; barriers -$/m);
    assert.match(r.stdout, / sequence-after-active {2}o\/alpha: /);
    assert.match(r.stdout, /^Sources: \d+ claims .*, 3 PRs, 1 branch \(as of last fetch [^)]+ ago\), 2 worktrees, 4 plans$/m);
    assert.deepEqual(w.changedSince(before), [], 'no repo or worktree file changed');
    assert.deepEqual(fs.readdirSync(w.overlapDir).sort(), ['last.json', 'seen-repos.json'], 'both in the state dir, outside every repo');
    assert.equal(JSON.parse(fs.readFileSync(path.join(w.overlapDir, 'last.json'), 'utf8')).version, 1);
    assert.deepEqual(cli.statePaths({ home: w.home, env: w.env }), { dir: w.overlapDir, last: path.join(w.overlapDir, 'last.json') });
  });

  test('2. --json prints the report JSON, and --raw is the same', () => {
    const r = runCli(['--json']);
    assert.equal(r.code, 0, r.stderr);
    const j = json(r);
    assert.equal(j.version, 1);
    for (const k of ['conflicts', 'opportunities']) assert.ok(Array.isArray(j[k]), k);
    assert.equal(typeof j.sources, 'object');
    assert.deepEqual(j.ledger, { configured: false });
    assert.deepEqual(json(runCli(['--raw'])), j);
  });

  test('3. --for a PR URL or its branch keeps only the findings with that unit; an unknown subject exits 1', () => {
    const pr = json(runCli(['--for', 'https://github.com/o/alpha/pull/7', '--json', '--all']));
    const key = 'o/alpha#branch:fix/12-billing';
    assert.ok(pr.conflicts.length > 0 && pr.opportunities.length > 0);
    assert.ok(pr.conflicts.every((c) => c.units.includes(key)));
    assert.ok(pr.opportunities.every((o) => o.members.includes(key)));
    const branch = json(runCli(['--for', 'fix/12-billing', '--json', '--all']));
    const ids = (x) => [...x.conflicts, ...x.opportunities].map((f) => f.id);
    assert.deepEqual(ids(branch), ids(pr));
    const bad = runCli(['--for', 'feat/nothing-here']);
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /no unit of work matches feat\/nothing-here/);
  });

  test('4. --plan 43 lists the opportunities of objective 43 only', () => {
    const r = runCli(['--plan', '43', '--json']);
    assert.equal(r.code, 0, r.stderr);
    const j = json(r);
    assert.deepEqual(j.conflicts, []);
    assert.ok(j.opportunities.length > 0);
    assert.ok(j.opportunities.every((o) => o.members.includes('o/alpha#plan:43-01')), JSON.stringify(j.opportunities.map((o) => o.members)));
    assert.match(runCli(['--plan', '43']).stdout, /^Overlap check, .*, plan 43$/m);
  });

  test('5. --no-github reads no GitHub and says so; a failing gh is a Skipped line, exit 0', () => {
    const quiet = cw.cliWorld();
    const r = runCli(['--no-github'], { world: quiet });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(quiet.fake.gh.calls.length, 0);
    assert.match(r.stdout, /^Sources: GitHub not read, /m);
    const failing = cw.cliWorld({ gh: 'fail' });
    const f = runCli([], { world: failing });
    assert.equal(f.code, 0, f.stderr);
    assert.match(f.stdout, /^Skipped: .*o\/alpha \(gh: not signed in\)/m);
    assert.match(f.stdout, /^Sources: GitHub not read, /m);
  });

  test('6. show prints the saved report with its age; no saved report is exit 1', () => {
    runCli([]);
    const later = new Date(Date.parse(NOW) + 5 * 60000).toISOString();
    const s = runCli(['show'], { now: later });
    assert.equal(s.code, 0, s.stderr);
    assert.match(s.stdout, /^Saved report, 5 min old \(/);
    assert.match(s.stdout, /^Conflicts in active work \(/m);
    const sj = json(runCli(['show', '--json'], { now: later }));
    assert.equal(sj.age_seconds, 300);
    assert.equal(sj.report.version, 1);
    const empty = runCli(['show'], { env: { ...w.env, AOFORGE_OVERLAP_DIR: path.join(w.base, 'overlap-empty') } });
    assert.equal(empty.code, 1);
    assert.match(empty.stderr, /no report yet: run aof-tools overlap/);
  });

  test('7. an unknown flag or subcommand exits 1 before anything is read', () => {
    const quiet = cw.cliWorld();
    const git = [];
    localReader._setGitRunner((argv) => {
      git.push(argv);
      return { status: 1, stdout: '', stderr: 'recorded', error: null };
    });
    try {
      for (const argv of [['--bogus'], ['approve', 'ov-1'], ['show', '--all'], ['--for'], ['--budget', 'soon']]) {
        const r = runCli(argv, { world: quiet });
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.stderr, /usage: aof-tools overlap/);
      }
    } finally {
      localReader._setGitRunner(null);
    }
    assert.deepEqual(git, []);
    assert.equal(quiet.fake.gh.calls.length, 0);
    assert.ok(!fs.existsSync(quiet.overlapDir));
  });

  test('8. dispatch: aof-tools overlap runs as a command, and --help prints its usage', () => {
    const r = spawnSync(process.execPath, [AOF, 'overlap', '--no-github', '--json'], { cwd: w.cwd, env: w.env, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).version, 1);
    const h = spawnSync(process.execPath, [AOF, 'overlap', '--help'], { cwd: w.cwd, env: w.env, encoding: 'utf8', timeout: 60000 });
    assert.equal(h.status, 0, h.stderr);
    assert.match(h.stdout, /aof-tools overlap \[--for <PR\|issue\|branch>\]/);
  });

  test('9. wrong-owner: only a5\'s units say you, and nothing in a repo or worktree changes', () => {
    const before = w.snapshotAll();
    const r = runCli(['--all']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /branch feat\/a-billing \(a5, you\)/);
    assert.doesNotMatch(r.stdout, /\((b7|c1)[^)]*, you\)/);
    const j = json(runCli(['--json']));
    assert.deepEqual(j.units.filter((u) => u.you).map((u) => u.owner.name), j.units.filter((u) => u.you).map(() => 'a5'));
    assert.ok(j.units.filter((u) => u.you).length > 0);
    assert.deepEqual(w.changedSince(before), []);
  });

  test('15 (99-09). sweep and schedule: the subcommands, the launchctl seam, an unknown action refused first', () => {
    const sx = require('../__fixtures__/overlap-sweep-fixtures.cjs');
    const schedule = require('./schedule.cjs');
    const sw = sx.sweepWorld({ ledger: false });
    const r = runCli(['sweep'], { world: sw, cwd: os.tmpdir() });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^Overlap sweep, /);
    assert.match(r.stdout, /digest: no ledger set up/);
    const j = json(runCli(['sweep', '--json'], { world: sw }));
    assert.equal(j.mode, 'file');
    assert.match(j.fingerprint, /^[0-9a-f]{64}$/);

    const exec = sx.execRecorder();
    schedule._setRunExec((cmd, args) => exec.run(cmd, args));
    try {
      const sched = { schedule: { platform: 'darwin', uid: 501 } };
      const plist = path.join(sw.home, 'Library', 'LaunchAgents', `${schedule.LABEL}.plist`);
      const inst = runCli(['schedule', 'install'], { world: sw, deps: sched });
      assert.equal(inst.code, 0, inst.stderr);
      assert.ok(fs.existsSync(plist), 'under the fake home');
      const st = json(runCli(['schedule', 'status', '--json'], { world: sw, deps: sched }));
      assert.equal(st.installed, true);
      assert.equal(st.loaded, true);
      assert.match(runCli(['schedule', 'status'], { world: sw, deps: sched }).stdout, /installed.*loaded/s);
      assert.equal(runCli(['schedule', 'uninstall'], { world: sw, deps: sched }).code, 0);
      assert.equal(fs.existsSync(plist), false);

      exec.answer('bootstrap', { status: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' });
      const bad = runCli(['schedule', 'install'], { world: sw, deps: sched });
      assert.equal(bad.code, 1);
      assert.match(bad.stderr, /Bootstrap failed: 5/);

      const calls = exec.calls.length;
      for (const argv of [['schedule', 'start'], ['schedule'], ['schedule', 'status', '--now'], ['sweep', '--all']]) {
        const u = runCli(argv, { world: sw, deps: sched });
        assert.equal(u.code, 1, argv.join(' '));
        assert.match(u.stderr, /usage: aof-tools overlap/);
      }
      assert.equal(exec.calls.length, calls, 'refused before any launchctl call');
    } finally {
      schedule._setRunExec(null);
    }
    const help = require('../help.cjs');
    const usage = help.COMMANDS ? help.COMMANDS.overlap.usage : cli.USAGE;
    for (const word of ['overlap sweep', 'overlap schedule install|uninstall|status']) {
      assert.ok(usage.includes(word), word);
      assert.ok(cli.USAGE.includes(word), word);
    }
  });
});
