'use strict';

// work-ledger-cli.overlap.test.cjs (TRD 99-08) — `aof-tools ledger claim|submit`, then the overlap check of that work,
// run as a person runs it: a process, in a5's worktree of the CLI world, with the fake ledger and a fake `gh` first on
// PATH (the overlap gh fake behind a script, so no real gh is ever reached).
//
// Test list:
//  12. ledger submit <PR-URL> exit 0: stderr has at most 3 finding lines and "see: aof-tools overlap --for <PR-URL>";
//      stdout and the exit code equal the run with AOFORGE_OVERLAP=off; with --json stdout is core's JSON exactly.
//  13. GitHub down: one "overlap check skipped: ..." line and the exit code unchanged; core exiting non-zero: no
//      check; AOFORGE_OVERLAP=off: no check and no GitHub read.
//  14. wrong-owner: after ledger claim the fake ledger recorded no new and no wait, the gh fake no write, the inbox no
//      file.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const cw = require('./__fixtures__/overlap-cli-fixtures.cjs');
const wl = require('./__fixtures__/work-ledger-fixtures.cjs');
const mapFx = require('./__fixtures__/overlap-map-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const GH_FAKE = path.join(__dirname, '__fixtures__', 'overlap-gh-fake.cjs');
const READER = path.join(__dirname, 'overlap', 'github-reader.cjs');
const SCOPED = path.join(__dirname, 'overlap', 'scoped.cjs');
const PR7 = 'https://github.com/o/alpha/pull/7';

const dirs = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  cw.cleanup();
});

/**
 * A `gh` script answering the scoped run's query from the overlap cassettes (OVL_FAKE_GH ok|fail), logging every argv
 * to OVL_FAKE_GH_LOG. It lives outside the world, so the world's snapshot sees only what the CLI writes.
 */
function fakeGhEnv(w, mode = 'ok') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovl-gh-bin-'));
  dirs.push(dir);
  const log = path.join(dir, 'gh-calls.jsonl');
  const script = [
    `#!${process.execPath}`,
    "'use strict';",
    "const fs = require('fs');",
    `const ghFx = require(${JSON.stringify(GH_FAKE)});`,
    `const { queryFor, GH_LIMITS } = require(${JSON.stringify(READER)});`,
    `const { SCOPED_GITHUB } = require(${JSON.stringify(SCOPED)});`,
    'const query = queryFor({ ...GH_LIMITS, ...SCOPED_GITHUB });',
    "const down = { fail: 'gh: not signed in' };",
    "const fake = ghFx.fakeGitHub({ query, ...(process.env.OVL_FAKE_GH === 'fail' ? { repos: { 'o/alpha': down, 'o/beta': down } } : {}) });",
    'const argv = process.argv.slice(2);',
    'const r = fake.run(argv);',
    "fs.appendFileSync(process.env.OVL_FAKE_GH_LOG, JSON.stringify({ argv, wrote: fake.writes.length }) + '\\n');",
    "process.stdout.write(r.stdout || '');",
    "process.stderr.write(r.stderr || '');",
    'process.exit(r.status === null ? 1 : r.status);',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'gh'), script);
  fs.chmodSync(path.join(dir, 'gh'), 0o755);
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { env: { ...w.env, PATH: `${dir}${path.delimiter}${w.env.PATH}`, OVL_FAKE_GH: mode, OVL_FAKE_GH_LOG: log }, calls };
}

function world(scenario, mode) {
  const w = cw.cliWorld({ ledger: true });
  w.fake.ledger.setScenario({ footprint: mapFx.coreFootprintAnswer(), ...scenario });
  return { w, gh: fakeGhEnv(w, mode) };
}

function ledger(w, env, args) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], { cwd: w.cwd, env, encoding: 'utf8', timeout: 120000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const overlapLines = (stderr) => stderr.split('\n').filter((l) => /^(overlap|see): /.test(l) || l.startsWith('overlap check skipped'));

describe('aof-tools ledger claim and submit: the overlap check of that work', () => {
  test('12. submit: the overlaps on stderr; stdout, --json and the exit code as without the check', () => {
    const { w, gh } = world({ submit: wl.okRequest() });
    const on = ledger(w, gh.env, ['submit', PR7]);
    const off = ledger(w, { ...gh.env, AOFORGE_OVERLAP: 'off' }, ['submit', PR7]);
    assert.equal(on.status, 0, on.stderr);
    assert.equal(on.status, off.status);
    assert.equal(on.stdout, off.stdout);
    const lines = overlapLines(on.stderr);
    const findings = lines.filter((l) => l.startsWith('overlap: '));
    assert.ok(findings.length >= 1 && findings.length <= 3, on.stderr);
    assert.equal(lines.at(-1), `see: aof-tools overlap --for ${PR7}`);
    assert.deepEqual(overlapLines(off.stderr), []);
    assert.ok(!/^(overlap|see): /m.test(on.stdout), 'never on stdout');

    const json = ledger(w, gh.env, ['submit', PR7, '--json']);
    assert.equal(json.status, 0);
    assert.deepEqual(JSON.parse(json.stdout), wl.okRequest().json, 'core\'s JSON exactly');
    assert.equal(json.stdout.trim().split('\n').length, 1);
    assert.ok(overlapLines(json.stderr).length >= 2);
  });

  test('13. GitHub down is one skipped line; a refusal runs no check; off reads nothing', () => {
    const down = world({ submit: wl.okRequest() }, 'fail');
    const r = ledger(down.w, down.gh.env, ['submit', PR7]);
    assert.equal(r.status, 0);
    const lines = overlapLines(r.stderr);
    assert.equal(lines.length, 1, r.stderr);
    assert.match(lines[0], /^overlap check skipped: .*not signed in/);

    const refused = world({ submit: wl.refusal('not-owner', { owner: wl.session('b7') }) });
    const no = ledger(refused.w, refused.gh.env, ['submit', PR7]);
    assert.equal(no.status, 3);
    assert.deepEqual(overlapLines(no.stderr), []);
    assert.deepEqual(refused.gh.calls(), [], 'core said no: no check, no read');

    const quiet = world({ claim: wl.okClaim() });
    const off = ledger(quiet.w, { ...quiet.gh.env, AOFORGE_OVERLAP: 'off' }, ['claim', 'LG-212']);
    assert.equal(off.status, 0);
    assert.deepEqual(overlapLines(off.stderr), []);
    assert.deepEqual(quiet.gh.calls(), []);
  });

  test('14. wrong-owner: claim checks a5\'s branch and creates nothing anywhere', () => {
    const { w, gh } = world({ claim: wl.okClaim() });
    const before = w.snapshotAll();
    const r = ledger(w, gh.env, ['claim', 'LG-212']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(overlapLines(r.stderr).at(-1), 'see: aof-tools overlap --for feat/a-billing');
    const verbs = w.fake.ledger.readCalls().map((c) => c.argv[0]);
    assert.equal(verbs.filter((v) => v === 'claim').length, 1, 'the one claim the person ran');
    assert.ok(!verbs.includes('new') && !verbs.includes('wait'), verbs.join(' '));
    assert.ok(gh.calls().every((c) => c.argv[0] === 'api' && c.wrote === 0), 'reads only');
    assert.equal(fs.existsSync(path.join(w.overlapDir, 'inbox')), false);
    assert.deepEqual(w.changedSince(before), []);
  });
});
