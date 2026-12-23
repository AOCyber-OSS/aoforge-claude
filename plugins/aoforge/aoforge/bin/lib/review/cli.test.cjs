'use strict';

// cli.test.cjs — TRD 84-01 (FND-01): the `aof-tools review` family skeleton.
//
// Test list (the TRD's numbering):
//   11. parseReviewArgs('plan', ['--pr', '12']) -> { ok: true, options: { pr: 12 } }; --pr=12 is the same
//   12. --pr of 0, -3, 1.5, abc, or no value -> { ok: false, error } naming --pr
//   13. run --job accepts ^[a-z0-9][a-z0-9._-]{0,63}$ only; run needs exactly one of --job / --local
//   14. --out resolves against cwd; equal to or inside <cwd>/.aoforge is refused; elsewhere is accepted
//   15. a positional token (and any unknown flag) is an error naming it
// plus the module's own contract: its exports, and that it requires nothing but path, ../helpers.cjs and ../compat.cjs.
//
// Spawned `aof-tools` (a temp project dir, a temp HOME; never this repository's .aoforge/):
//   1.  review plan --pr 7 exits 2, JSON status not_implemented, command "review plan", options.pr 7
//   2.  review plan --pr 7 --raw exits 2 and prints one line starting `review plan: not implemented`
//   3.  review run --local and review run --job tests exit 2 (options.job "tests")
//   4.  review run with neither or both of --job/--local exits 1 naming both flags
//   5.  review judge exits 2 (not implemented); review report is built (objective 86) and exits 1 without --input
//   6.  review with no subcommand, or an unknown one, exits 1 naming plan, run, judge and report
//   7.  an unknown flag exits 1 from the dispatcher's guard, before the subcommand runs
//   8.  review report --out .aoforge/review exits 1 naming .aoforge/ and leaves the project tree byte-identical
//   9.  review plan in a directory with no .aoforge/ exits 2 (the legacy-layout guard does not refuse it); HOME stays empty
//   10. --help lists review with the writing mark; review --help and review plan --help print the usage and exit 0
// and one parity assertion: FLAG_SPEC.review.subcommands equals SUBCOMMANDS (values and bools), so the tables cannot drift.
//
// TRD 86-06 (POST-01 to POST-06, QUAL-02): `review report --input <file>` posts for real. The numbering below is that TRD's:
//   R1. parseReviewArgs('report', ...): --input resolves against cwd (spaced or inline), an empty value is an error, and
//       report without --input is an error naming --input
//   R2. FLAG_SPEC.review.subcommands.report is { values: ['--input', '--out'] }
//   R3. reportSettings: the input's repo wins over GITHUB_REPOSITORY; neither gives undefined; review.required comes from
//       the project's config (default false); a config error is a note, never a failure
//   R4. spawned: report with no --input exits 1 naming --input; judge still exits 2
//   R5. spawned, a clean PR: exit 0, status posted, mode check-run, success, no review, one POST check-runs and no review call
//   R6. spawned, a stale head: exit 0, status superseded, no write at all
//   R7. spawned, check runs refused (403): exit 0, a `Warning:` line on stderr, mode status-fallback, `; FALLBACK` with --raw
//   R8. spawned, --out writes report.json equal to the printed JSON
//   R9. spawned, an input that is not JSON, and one that fails the schema: exit 1 naming the problem, no gh call
//   R10. spawned, no repo in the input and no GITHUB_REPOSITORY: exit 1 naming both; GITHUB_REPOSITORY supplies it
//   R11. spawned, a configured App token: identity app, and the token appears in no output
//   R12. spawned, review.required in the project's config makes an evidenced error conclude failure (neutral without it)

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const review = require('./cli.cjs');

const { parseReviewArgs, reportSettings, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT, cmdReviewRoute } = review;

const { FLAG_SPEC } = require('../flag-spec.cjs');
const { installGhShim } = require('../__fixtures__/gh-shim.cjs');
const { sha, prFile, reportInput } = require('../__fixtures__/review-report-fixtures.cjs');

const CWD = path.resolve('/Users/example/project');
const TOOLS = path.join(__dirname, '..', '..', 'aof-tools.cjs');

describe('review module contract', () => {
  test('exports the router, the parser, the report settings, the subcommand table and the exit code', () => {
    assert.equal(typeof cmdReviewRoute, 'function');
    assert.equal(typeof parseReviewArgs, 'function');
    assert.equal(typeof reportSettings, 'function');
    assert.equal(NOT_IMPLEMENTED_EXIT, 2);
    assert.deepEqual(Object.keys(SUBCOMMANDS).sort(), ['judge', 'plan', 'report', 'run']);
  });

  test('requires only Node built-ins, ../helpers.cjs, ../compat.cjs, ./config.cjs and ./report.cjs', () => {
    const source = fs.readFileSync(path.join(__dirname, 'cli.cjs'), 'utf8');
    const required = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(required, ['../compat.cjs', '../helpers.cjs', './config.cjs', './report.cjs', 'fs', 'path']);
  });

  test('an unknown subcommand name, including an inherited property name, is not a subcommand', () => {
    for (const sub of ['bogus', 'constructor', '__proto__', 'toString']) {
      const parsed = parseReviewArgs(sub, [], { cwd: CWD });
      assert.equal(parsed.ok, false, sub);
      assert.match(parsed.error, new RegExp(sub));
    }
  });
});

describe('parseReviewArgs', () => {
  describe('--pr (case 11, 12)', () => {
    test('accepts a positive integer, spaced or inline', () => {
      assert.deepEqual(parseReviewArgs('plan', ['--pr', '12'], { cwd: CWD }), { ok: true, options: { pr: 12 } });
      assert.deepEqual(parseReviewArgs('plan', ['--pr=12'], { cwd: CWD }), { ok: true, options: { pr: 12 } });
    });

    test('plan with no flags is valid and carries no options', () => {
      assert.deepEqual(parseReviewArgs('plan', [], { cwd: CWD }), { ok: true, options: {} });
    });

    test('rejects zero, negatives, decimals, words, padded zeros and a missing value, each naming --pr', () => {
      for (const bad of ['0', '-3', '1.5', 'abc', '', '007', '12345678901', ' 1']) {
        const parsed = parseReviewArgs('plan', ['--pr', bad], { cwd: CWD });
        assert.equal(parsed.ok, false, `value ${JSON.stringify(bad)}`);
        assert.match(parsed.error, /--pr/, `value ${JSON.stringify(bad)}`);
      }
      const missing = parseReviewArgs('plan', ['--pr'], { cwd: CWD });
      assert.equal(missing.ok, false);
      assert.match(missing.error, /--pr/);
      const inlineEmpty = parseReviewArgs('plan', ['--pr='], { cwd: CWD });
      assert.equal(inlineEmpty.ok, false);
      assert.match(inlineEmpty.error, /--pr/);
    });

    test('is not accepted where the subcommand does not read it', () => {
      for (const sub of ['run', 'judge', 'report']) {
        const argv = sub === 'run' ? ['--local', '--pr', '3'] : ['--pr', '3'];
        const parsed = parseReviewArgs(sub, argv, { cwd: CWD });
        assert.equal(parsed.ok, false, sub);
        assert.match(parsed.error, /--pr/, sub);
      }
    });

    test('given twice is an error', () => {
      const parsed = parseReviewArgs('plan', ['--pr', '1', '--pr', '2'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /--pr/);
    });
  });

  describe('run --job / --local (case 13)', () => {
    test('accepts a job id', () => {
      assert.deepEqual(parseReviewArgs('run', ['--job', 'ui-web'], { cwd: CWD }), { ok: true, options: { job: 'ui-web' } });
      assert.deepEqual(parseReviewArgs('run', ['--job=tests.unit_2'], { cwd: CWD }), { ok: true, options: { job: 'tests.unit_2' } });
    });

    test('accepts --local on its own', () => {
      assert.deepEqual(parseReviewArgs('run', ['--local'], { cwd: CWD }), { ok: true, options: { local: true } });
    });

    test('rejects job ids that are paths, mixed case, spaced, empty, leading punctuation or too long', () => {
      for (const bad of ['../x', 'A B', '', 'Tests', '-lead', '.hidden', 'a/b', 'a'.repeat(65)]) {
        const parsed = parseReviewArgs('run', ['--job', bad], { cwd: CWD });
        assert.equal(parsed.ok, false, `job ${JSON.stringify(bad)}`);
        assert.match(parsed.error, /--job/, `job ${JSON.stringify(bad)}`);
      }
      assert.equal(parseReviewArgs('run', ['--job', 'a'.repeat(64)], { cwd: CWD }).ok, true);
    });

    test('needs exactly one of --job and --local, and the error names both', () => {
      const neither = parseReviewArgs('run', [], { cwd: CWD });
      assert.equal(neither.ok, false);
      assert.match(neither.error, /--job/);
      assert.match(neither.error, /--local/);
      const both = parseReviewArgs('run', ['--job', 'a', '--local'], { cwd: CWD });
      assert.equal(both.ok, false);
      assert.match(both.error, /--job/);
      assert.match(both.error, /--local/);
    });

    test('--local takes no value', () => {
      const parsed = parseReviewArgs('run', ['--local=yes'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /--local/);
    });

    test('--job and --local are not accepted by the other subcommands', () => {
      for (const sub of ['plan', 'judge', 'report']) {
        assert.equal(parseReviewArgs(sub, ['--local'], { cwd: CWD }).ok, false, `${sub} --local`);
        assert.equal(parseReviewArgs(sub, ['--job', 'a'], { cwd: CWD }).ok, false, `${sub} --job`);
      }
    });
  });

  describe('--out (case 14)', () => {
    test('resolves a relative path against cwd', () => {
      const parsed = parseReviewArgs('judge', ['--out', 'build/review'], { cwd: CWD });
      assert.deepEqual(parsed, { ok: true, options: { out: path.resolve(CWD, 'build/review') } });
      const report = parseReviewArgs('report', ['--input', 'in.json', '--out', 'build/review'], { cwd: CWD });
      assert.deepEqual(report, { ok: true, options: { input: path.resolve(CWD, 'in.json'), out: path.resolve(CWD, 'build/review') } });
    });

    test('keeps an absolute path elsewhere, spaced or inline', () => {
      const elsewhere = path.resolve('/Users/example/runner-workspace/review');
      assert.deepEqual(parseReviewArgs('judge', ['--out', elsewhere], { cwd: CWD }), { ok: true, options: { out: elsewhere } });
      assert.deepEqual(parseReviewArgs('judge', [`--out=${elsewhere}`], { cwd: CWD }), { ok: true, options: { out: elsewhere } });
    });

    test('refuses the planning directory itself and anything inside it, naming .aoforge/', () => {
      for (const bad of ['.aoforge', '.aoforge/', '.aoforge/review', './.aoforge/a/b', 'build/../.aoforge/x', path.join(CWD, '.aoforge', 'review')]) {
        const parsed = parseReviewArgs('report', ['--input', 'in.json', '--out', bad], { cwd: CWD });
        assert.equal(parsed.ok, false, `out ${bad}`);
        assert.match(parsed.error, /\.aoforge\//, `out ${bad}`);
      }
    });

    test('refuses a differently-cased spelling of the planning directory (case-insensitive file systems)', () => {
      const parsed = parseReviewArgs('report', ['--input', 'in.json', '--out', '.AOForge/review'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /\.aoforge\//);
    });

    test('accepts a sibling whose name only starts like the planning directory, and the project root', () => {
      for (const ok of ['.aoforge-review', '.aoforge.bak/x', 'aoforge', '.']) {
        const parsed = parseReviewArgs('report', ['--input', 'in.json', '--out', ok], { cwd: CWD });
        assert.equal(parsed.ok, true, `out ${ok}`);
        assert.equal(parsed.options.out, path.resolve(CWD, ok));
      }
    });

    test('needs a value', () => {
      for (const argv of [['--out'], ['--out='], ['--out', '']]) {
        const parsed = parseReviewArgs('plan', argv, { cwd: CWD });
        assert.equal(parsed.ok, false, JSON.stringify(argv));
        assert.match(parsed.error, /--out/, JSON.stringify(argv));
      }
    });

    test('is accepted by every subcommand', () => {
      for (const sub of ['plan', 'judge']) {
        assert.equal(parseReviewArgs(sub, ['--out', 'x'], { cwd: CWD }).ok, true, sub);
      }
      assert.equal(parseReviewArgs('report', ['--input', 'in.json', '--out', 'x'], { cwd: CWD }).ok, true, 'report');
      assert.equal(parseReviewArgs('run', ['--local', '--out', 'x'], { cwd: CWD }).ok, true, 'run');
    });
  });

  describe('report --input (R1)', () => {
    test('resolves against cwd, spaced or inline, and keeps an absolute path', () => {
      const expected = { ok: true, options: { input: path.resolve(CWD, 'in.json') } };
      assert.deepEqual(parseReviewArgs('report', ['--input', 'in.json'], { cwd: CWD }), expected);
      assert.deepEqual(parseReviewArgs('report', ['--input=in.json'], { cwd: CWD }), expected);
      const absolute = path.resolve('/Users/example/runner-workspace/report-input.json');
      assert.deepEqual(parseReviewArgs('report', ['--input', absolute], { cwd: CWD }), { ok: true, options: { input: absolute } });
    });

    test('an empty value or a missing value is an error naming --input', () => {
      for (const argv of [['--input'], ['--input='], ['--input', '']]) {
        const parsed = parseReviewArgs('report', argv, { cwd: CWD });
        assert.equal(parsed.ok, false, JSON.stringify(argv));
        assert.match(parsed.error, /--input/, JSON.stringify(argv));
      }
    });

    test('report without --input is an error naming --input, with or without --out', () => {
      for (const argv of [[], ['--out', 'build/review']]) {
        const parsed = parseReviewArgs('report', argv, { cwd: CWD });
        assert.equal(parsed.ok, false, JSON.stringify(argv));
        assert.match(parsed.error, /--input <file>/, JSON.stringify(argv));
      }
    });

    test('given twice is an error, and no other subcommand reads it', () => {
      assert.equal(parseReviewArgs('report', ['--input', 'a.json', '--input', 'b.json'], { cwd: CWD }).ok, false);
      for (const sub of ['plan', 'judge']) {
        const parsed = parseReviewArgs(sub, ['--input', 'a.json'], { cwd: CWD });
        assert.equal(parsed.ok, false, sub);
        assert.match(parsed.error, /--input/, sub);
      }
      assert.equal(parseReviewArgs('run', ['--local', '--input', 'a.json'], { cwd: CWD }).ok, false, 'run');
    });
  });

  describe('positionals and unknown flags (case 15)', () => {
    test('a positional token is an error naming the token', () => {
      const parsed = parseReviewArgs('judge', ['extra'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /extra/);
    });

    test('a bare -- and a single-dash token are errors too', () => {
      assert.equal(parseReviewArgs('judge', ['--'], { cwd: CWD }).ok, false);
      const dash = parseReviewArgs('judge', ['-x'], { cwd: CWD });
      assert.equal(dash.ok, false);
      assert.match(dash.error, /-x/);
    });

    test('an unknown flag is an error naming the flag, even after valid ones', () => {
      const parsed = parseReviewArgs('plan', ['--pr', '1', '--zz-unknown'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /--zz-unknown/);
    });

    test('a flag value is consumed even when it looks like a flag', () => {
      const parsed = parseReviewArgs('plan', ['--out', '--pr'], { cwd: CWD });
      assert.deepEqual(parsed, { ok: true, options: { out: path.resolve(CWD, '--pr') } });
    });
  });
});

// ─── Spawned aof-tools ────────────────────────────────────────────────────────

/** Every entry under `dir` (relative, posix) with the sha256 of each file: a byte-level snapshot of a tree. */
function tree(dir) {
  const entries = [];
  const walk = (current) => {
    for (const name of fs.readdirSync(current).sort()) {
      const full = path.join(current, name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (fs.statSync(full).isDirectory()) {
        entries.push(`${rel}/`);
        walk(full);
      } else {
        entries.push(`${rel} ${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`);
      }
    }
  };
  walk(dir);
  return entries;
}

function run(args, { cwd, home }) {
  const result = spawnSync(process.execPath, [TOOLS, '--cwd', cwd, ...args], {
    cwd,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: 'utf8',
    timeout: 60000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('aof-tools review (spawned)', () => {
  let root;
  let home;
  let project; // has an empty .aoforge/
  let bare; // has no .aoforge/ at all

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-cli-'));
    home = path.join(root, 'home');
    project = path.join(root, 'project');
    bare = path.join(root, 'bare');
    fs.mkdirSync(home);
    fs.mkdirSync(path.join(project, '.aoforge'), { recursive: true });
    fs.mkdirSync(bare);
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('1. review plan --pr 7 reports not_implemented as JSON and exits 2', () => {
    const r = run(['review', 'plan', '--pr', '7'], { cwd: project, home });
    assert.equal(r.status, 2, r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(json.status, 'not_implemented');
    assert.equal(json.command, 'review plan');
    assert.equal(json.options.pr, 7);
    assert.equal(typeof json.message, 'string');
  });

  test('2. --raw prints one text line and exits 2', () => {
    const r = run(['review', 'plan', '--pr', '7', '--raw'], { cwd: project, home });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stdout, /^review plan: not implemented/);
    assert.equal(r.stdout.trim().split('\n').length, 1);
  });

  test('3. review run --local and --job tests exit 2', () => {
    const local = run(['review', 'run', '--local'], { cwd: project, home });
    assert.equal(local.status, 2, local.stderr);
    assert.equal(JSON.parse(local.stdout).options.local, true);
    const job = run(['review', 'run', '--job', 'tests'], { cwd: project, home });
    assert.equal(job.status, 2, job.stderr);
    assert.equal(JSON.parse(job.stdout).options.job, 'tests');
  });

  test('4. review run needs exactly one of --job and --local', () => {
    for (const args of [['review', 'run'], ['review', 'run', '--job', 'a', '--local']]) {
      const r = run(args, { cwd: project, home });
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, /--job/);
      assert.match(r.stderr, /--local/);
    }
  });

  test('5. review judge still exits 2; review report is built and needs --input (R4)', () => {
    const judge = run(['review', 'judge'], { cwd: project, home });
    assert.equal(judge.status, 2, judge.stderr);
    assert.equal(JSON.parse(judge.stdout).command, 'review judge');

    const report = run(['review', 'report'], { cwd: project, home });
    assert.equal(report.status, 1, report.stdout);
    assert.match(report.stderr, /--input/);
    assert.equal(report.stdout, '');
  });

  test('6. review with no or an unknown subcommand exits 1 naming the four', () => {
    for (const args of [['review'], ['review', 'bogus']]) {
      const r = run(args, { cwd: project, home });
      assert.equal(r.status, 1, args.join(' '));
      for (const name of ['plan', 'run', 'judge', 'report']) assert.match(r.stderr, new RegExp(name), `${args.join(' ')}: ${name}`);
    }
  });

  test('7. an unknown flag exits 1 before the subcommand runs', () => {
    const judge = run(['review', 'judge', '--zz-unknown'], { cwd: project, home });
    assert.equal(judge.status, 1);
    assert.match(judge.stderr, /^Error: unknown flag --zz-unknown for `review judge`/);
    assert.equal(judge.stdout, '');
    const family = run(['review', '--zz'], { cwd: project, home });
    assert.equal(family.status, 1);
    assert.match(family.stderr, /^Error: unknown flag --zz for `review`/);
  });

  test('8. --out inside .aoforge/ is refused and the project tree is unchanged', () => {
    const before = tree(project);
    const r = run(['review', 'report', '--input', 'in.json', '--out', '.aoforge/review'], { cwd: project, home });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\.aoforge\//);
    assert.deepEqual(tree(project), before);
  });

  test('9. review plan works in a directory with no .aoforge/ and writes nothing', () => {
    const before = tree(bare);
    const r = run(['review', 'plan', '--pr', '1'], { cwd: bare, home });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(JSON.parse(r.stdout).status, 'not_implemented');
    assert.deepEqual(tree(bare), before);
    assert.deepEqual(fs.readdirSync(home), []);
    assert.equal(fs.existsSync(path.join(bare, '.aoforge')), false);
  });

  test('10. --help lists review as a writing command; review --help and review plan --help print the usage', () => {
    const top = run(['--help'], { cwd: project, home });
    assert.equal(top.status, 0);
    assert.match(top.stdout + top.stderr, /^\s+review\s+\*\s+\S/m);
    for (const args of [['review', '--help'], ['review', 'plan', '--help']]) {
      const r = run(args, { cwd: project, home });
      assert.equal(r.status, 0, args.join(' '));
      assert.match(r.stdout + r.stderr, /Usage: aof-tools review /, args.join(' '));
    }
  });

  test('no subcommand reads or writes the temp HOME or either project', () => {
    const before = [tree(project), tree(bare)];
    for (const args of [['review', 'plan'], ['review', 'run', '--local'], ['review', 'judge'], ['review', 'report']]) {
      run(args, { cwd: project, home });
      run(args, { cwd: bare, home });
    }
    assert.deepEqual([tree(project), tree(bare)], before);
    assert.deepEqual(fs.readdirSync(home), []);
  });
});

describe('FLAG_SPEC parity', () => {
  const normalise = (rule) => ({
    values: [...(rule.values || [])].sort(),
    bools: [...(rule.bools || [])].sort(),
  });

  test('FLAG_SPEC.review lists exactly the flags of cli.cjs SUBCOMMANDS, with no default rule', () => {
    const entry = FLAG_SPEC.review;
    assert.ok(entry && entry.subcommands, 'FLAG_SPEC.review.subcommands is missing');
    assert.equal(entry.default, undefined, 'a default rule would let `review --x` through');
    assert.deepEqual(Object.keys(entry.subcommands).sort(), Object.keys(SUBCOMMANDS).sort());
    for (const sub of Object.keys(SUBCOMMANDS)) {
      assert.deepEqual(normalise(entry.subcommands[sub]), normalise(SUBCOMMANDS[sub]), sub);
    }
  });

  test('report takes --input and --out in both tables (R2)', () => {
    assert.deepEqual(normalise(FLAG_SPEC.review.subcommands.report), { values: ['--input', '--out'], bools: [] });
    assert.deepEqual(normalise(SUBCOMMANDS.report), { values: ['--input', '--out'], bools: [] });
  });
});

// ─── reportSettings (R3) ──────────────────────────────────────────────────────

describe('reportSettings', () => {
  let root;
  let counter = 0;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-settings-'));
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** A temp project; `config` (an object, or a string written as is) becomes .aoforge/config.json when given. */
  function project(config) {
    counter += 1;
    const dir = path.join(root, `p${counter}`);
    fs.mkdirSync(path.join(dir, '.aoforge'), { recursive: true });
    if (config !== undefined) {
      fs.writeFileSync(path.join(dir, '.aoforge', 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
    }
    return dir;
  }

  test('the input repo wins over GITHUB_REPOSITORY', () => {
    const got = reportSettings({ cwd: project(), env: { GITHUB_REPOSITORY: 'example-org/env-repo' }, input: { repo: 'example-org/example-repo' } });
    assert.equal(got.repo, 'example-org/example-repo');
  });

  test('GITHUB_REPOSITORY is used when the input has no repo, or one that is not a string', () => {
    const env = { GITHUB_REPOSITORY: 'example-org/env-repo' };
    assert.equal(reportSettings({ cwd: project(), env, input: {} }).repo, 'example-org/env-repo');
    assert.equal(reportSettings({ cwd: project(), env, input: { repo: 5 } }).repo, 'example-org/env-repo');
    assert.equal(reportSettings({ cwd: project(), env, input: null }).repo, 'example-org/env-repo');
  });

  test('neither source gives an undefined repo; an empty GITHUB_REPOSITORY is no source', () => {
    assert.equal(reportSettings({ cwd: project(), env: {}, input: {} }).repo, undefined);
    assert.equal(reportSettings({ cwd: project(), env: { GITHUB_REPOSITORY: '' }, input: {} }).repo, undefined);
  });

  test('required comes from the project config: true when set, false when the config or the section is absent', () => {
    assert.equal(reportSettings({ cwd: project({ review: { required: true } }), env: {}, input: {} }).required, true);
    assert.equal(reportSettings({ cwd: project(), env: {}, input: {} }).required, false);
    assert.equal(reportSettings({ cwd: project({ github: { enabled: false } }), env: {}, input: {} }).required, false);
    const bare = fs.mkdtempSync(path.join(root, 'bare-'));
    assert.equal(reportSettings({ cwd: bare, env: {}, input: {} }).required, false);
  });

  test('required is never read from the input document', () => {
    const got = reportSettings({ cwd: project(), env: {}, input: { required: true, review: { required: true } } });
    assert.equal(got.required, false);
  });

  test('a config error is a note and never a failure: required is still read', () => {
    const got = reportSettings({ cwd: project({ review: { required: true, max_findings: 'many' } }), env: {}, input: {} });
    assert.equal(got.required, true);
    assert.equal(got.notes.length, 1);
    assert.match(got.notes[0], /^review config: /);
    assert.match(got.notes[0], /review\.max_findings/);
  });

  test('an unusable config.json gives the default, with a note', () => {
    const got = reportSettings({ cwd: project('{not json'), env: {}, input: {} });
    assert.equal(got.required, false);
    assert.equal(got.notes.length, 1);
    assert.match(got.notes[0], /^review config: .*config\.json/);
  });

  test('a clean config gives no notes', () => {
    assert.deepEqual(reportSettings({ cwd: project({ review: { required: false } }), env: {}, input: {} }).notes, []);
  });
});

// ─── review report, spawned against the gh shim (R5 to R12) ───────────────────

const REPO = 'example-org/example-repo';
const API = `repos/${REPO}`;
const HEAD = sha('a');
const MOVED = sha('b');
const APP_TOKEN = 'example-app-token-value-1234';

const ok = (value) => ({ code: 0, stdout: JSON.stringify(value) });
const refused = (message, status) => ({
  code: 1,
  stdout: JSON.stringify({ message, status: String(status) }),
  stderr: `gh: ${message} (HTTP ${status})\n`,
});

const checkList = (commit) => `api ${API}/commits/${commit}/check-runs?check_name=AOForge%20Review&filter=all&per_page=100`;

/** The gh table of a pull request whose head is `head`, with no check run yet and nothing posted. */
function table({ head = HEAD, ...extra } = {}) {
  return {
    [`api ${API}/pulls/7`]: ok({ state: 'open', head: { sha: head } }),
    [`api --paginate --slurp ${API}/pulls/7/files`]: ok([[prFile()]]),
    [checkList(HEAD)]: ok({ check_runs: [] }),
    [`api --method POST ${API}/check-runs --input -`]: ok({ id: 70001 }),
    ...extra,
  };
}

/** The extra entries a run that posts one inline review needs. */
const reviewTable = () => ({
  [`api --paginate --slurp ${API}/pulls/7/comments`]: ok([[]]),
  [`api --paginate --slurp ${API}/pulls/7/reviews`]: ok([[]]),
  [`api --method POST ${API}/pulls/7/reviews --input -`]: ok({ id: 5001 }),
});

/** The extra entries the visible fallback needs. */
const fallbackTable = () => ({
  [checkList(HEAD)]: refused('Resource not accessible by integration', 403),
  [`api --method POST ${API}/statuses/${HEAD} --input -`]: ok({ id: 1 }),
  [`api --paginate --slurp ${API}/issues/7/comments`]: ok([[]]),
  [`api --method POST ${API}/issues/7/comments --input -`]: ok({ id: 9001 }),
});

describe('aof-tools review report (spawned, gh shim)', () => {
  let root;
  let project; // an empty .aoforge/
  const shims = [];

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-report-cli-'));
    project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, '.aoforge'), { recursive: true });
  });

  after(() => {
    for (const shim of shims) shim.cleanup();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const newShim = (gh) => {
    const shim = installGhShim({ table: gh });
    shims.push(shim);
    return shim;
  };

  /** Write `doc` (an object, or a string written as is) under the root and return its path. */
  function inputFile(doc, name = 'report-input.json') {
    const dir = fs.mkdtempSync(path.join(root, 'in-'));
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc));
    return file;
  }

  /** Run `aof-tools review report ...` against `shim` with no ambient GitHub identity or repository. */
  function report(args, { shim, cwd = project, env = {} }) {
    const childEnv = shim.env(env);
    for (const key of ['GITHUB_REPOSITORY', 'AOFORGE_REVIEW_APP_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) {
      if (!(key in env)) delete childEnv[key];
    }
    const r = spawnSync(process.execPath, [TOOLS, '--cwd', cwd, 'review', 'report', ...args], {
      cwd,
      env: childEnv,
      encoding: 'utf8',
      timeout: 60000,
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }

  const writes = (shim) => shim.readCalls().filter((argv) => argv.includes('--method'));
  const warningLines = (stderr) => stderr.split('\n').filter((line) => line.startsWith('Warning:'));

  test('R5. a clean PR posts one check run, concludes success and makes no review call', () => {
    const shim = newShim(table());
    const r = report(['--input', inputFile(reportInput({ findings: [] }))], { shim });
    assert.equal(r.status, 0, r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(json.command, 'review report');
    assert.equal(json.status, 'posted');
    assert.equal(json.mode, 'check-run');
    assert.equal(json.conclusion, 'success');
    assert.equal(json.review, null);
    assert.equal(json.identity, 'workflow');
    assert.equal(json.repo, REPO);
    assert.equal(r.stderr, '');

    const posts = writes(shim);
    assert.equal(posts.length, 1, JSON.stringify(posts));
    assert.deepEqual(posts[0].slice(0, 4), ['api', '--method', 'POST', `${API}/check-runs`]);
    assert.equal(shim.readCalls().some((argv) => argv.join(' ').includes('pulls/7/reviews')), false);
  });

  test('R6. a stale head is superseded: exit 0 and nothing is written', () => {
    const shim = newShim(table({ head: MOVED }));
    const r = report(['--input', inputFile(reportInput())], { shim });
    assert.equal(r.status, 0, r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(json.status, 'superseded');
    assert.equal(json.current_head_sha, MOVED);
    assert.equal(json.mode, null);
    assert.equal(writes(shim).length, 0);
    assert.match(r.stderr, /^Note: head moved from /m, 'the superseded note is on stderr too');
  });

  test('R7. refused check runs fall back visibly: a Warning line on stderr, with and without --raw', () => {
    const shim = newShim(table(fallbackTable()));
    const input = inputFile(reportInput({ findings: [] }));

    const json = report(['--input', input], { shim });
    assert.equal(json.status, 0, json.stderr);
    const record = JSON.parse(json.stdout);
    assert.equal(record.mode, 'status-fallback');
    assert.equal(record.status, 'posted');
    assert.equal(record.fallback.http_status, 403);
    const warnings = warningLines(json.stderr);
    assert.equal(warnings.length, record.warnings.length);
    assert.ok(warnings.length >= 1);
    assert.match(warnings[0], /^Warning: check runs are unavailable/);
    assert.match(warnings[0], /commit status/);

    const raw = report(['--input', input, '--raw'], { shim });
    assert.equal(raw.status, 0, raw.stderr);
    assert.match(raw.stdout, /^review report: posted status-fallback success on aaaaaaa; no review; FALLBACK\n$/);
    assert.equal(raw.stdout.trim().split('\n').length, 1);
    assert.match(warningLines(raw.stderr)[0], /check runs are unavailable/);
  });

  test('R7b. a fallback whose own write fails is an error: exit 1 with the failed write on stderr', () => {
    const shim = newShim(table({
      ...fallbackTable(),
      [`api --method POST ${API}/statuses/${HEAD} --input -`]: refused('Resource not accessible by integration', 403),
    }));
    const r = report(['--input', inputFile(reportInput({ findings: [] }))], { shim });
    assert.equal(r.status, 1, r.stdout);
    const record = JSON.parse(r.stdout);
    assert.equal(record.status, 'error');
    assert.equal(record.mode, 'status-fallback');
    assert.match(r.stderr, /^Error: the fallback commit status aoforge\/review/m);
    assert.match(r.stderr, /^Warning: check runs are unavailable/m);
  });

  test('R8. --out writes report.json equal to the printed record', () => {
    const shim = newShim(table());
    const out = path.join(root, 'out', 'rev');
    const r = report(['--input', inputFile(reportInput({ findings: [] })), '--out', out], { shim });
    assert.equal(r.status, 0, r.stderr);
    const text = fs.readFileSync(path.join(out, 'report.json'), 'utf8');
    assert.deepEqual(JSON.parse(text), JSON.parse(r.stdout));
    assert.ok(text.endsWith('\n'));
    assert.deepEqual(fs.readdirSync(out), ['report.json']);
  });

  test('R8b. an --out that cannot be written is exit 1, the record is still printed and what was posted stays posted', () => {
    const shim = newShim(table());
    const blocker = path.join(root, 'out-blocker');
    fs.writeFileSync(blocker, 'a file, not a directory');
    const r = report(['--input', inputFile(reportInput({ findings: [] })), '--out', path.join(blocker, 'rev')], { shim });
    assert.equal(r.status, 1, r.stderr);
    const record = JSON.parse(r.stdout);
    assert.equal(record.status, 'posted');
    assert.equal(record.exit_code, 1);
    assert.equal(writes(shim).length, 1);
    assert.ok(record.errors.some((e) => /^could not write .*report\.json/.test(e)), JSON.stringify(record.errors));
    assert.match(r.stderr, /^Error: could not write /m);
  });

  test('R9. an input that is not JSON, and one that fails the schema, exit 1 naming the problem and call gh not at all', () => {
    const missing = path.join(root, 'no-such-input.json');
    const shim = newShim(table());

    const notJson = inputFile('{not json');
    const a = report(['--input', notJson], { shim });
    assert.equal(a.status, 1);
    assert.match(a.stderr, /^Error: /);
    assert.ok(a.stderr.includes(notJson), a.stderr);
    assert.match(a.stderr, /JSON/);
    assert.equal(a.stdout, '');

    // Node's own message quotes the first characters of the document ('Unexpected token ..., "secretbody"... is not valid JSON').
    const quoted = report(['--input', inputFile('secretbody: the rest of a document')], { shim });
    assert.equal(quoted.status, 1);
    assert.match(quoted.stderr, /not valid JSON/);
    assert.equal(quoted.stderr.includes('secretbody'), false, 'the parser message can quote the document; it is not repeated');

    const b = report(['--input', missing], { shim });
    assert.equal(b.status, 1);
    assert.ok(b.stderr.includes(missing), b.stderr);

    const body = 'a finding message that must not be echoed';
    const bad = reportInput({ schema_version: 2, pr: 'seven', findings: [{ severity: 'error', message: body, file: 7 }] });
    const c = report(['--input', inputFile(bad)], { shim });
    assert.equal(c.status, 1, c.stdout);
    assert.equal(JSON.parse(c.stdout).status, 'invalid');
    assert.match(c.stderr, /^Error: .*schema_version/m);
    assert.equal((c.stdout + c.stderr).includes(body), false, 'a finding body is never printed');

    const d = report(['--input', inputFile('[1, 2]')], { shim });
    assert.equal(d.status, 1);
    assert.match(d.stderr, /JSON object/);

    assert.deepEqual(shim.readCalls(), []);
  });

  test('R10. no repo in the input and no GITHUB_REPOSITORY exits 1 naming both; GITHUB_REPOSITORY supplies it', () => {
    const shim = newShim(table());
    const { repo, ...noRepo } = reportInput({ findings: [] });
    assert.equal(repo, REPO);
    const input = inputFile(noRepo);

    const missing = report(['--input', input], { shim });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /"repo"/);
    assert.match(missing.stderr, /GITHUB_REPOSITORY/);
    assert.deepEqual(shim.readCalls(), []);

    const supplied = report(['--input', input], { shim, env: { GITHUB_REPOSITORY: REPO } });
    assert.equal(supplied.status, 0, supplied.stderr);
    assert.equal(JSON.parse(supplied.stdout).repo, REPO);
    assert.equal(JSON.parse(supplied.stdout).status, 'posted');
  });

  test('R11. a configured App token selects the app identity and is never printed or written', () => {
    const shim = newShim(table());
    const out = path.join(root, 'out', 'app');
    const r = report(['--input', inputFile(reportInput({ findings: [] })), '--out', out], { shim, env: { AOFORGE_REVIEW_APP_TOKEN: APP_TOKEN } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).identity, 'app');
    assert.equal(r.stdout.includes(APP_TOKEN), false);
    assert.equal(r.stderr.includes(APP_TOKEN), false);
    assert.equal(fs.readFileSync(path.join(out, 'report.json'), 'utf8').includes(APP_TOKEN), false);
    assert.equal(JSON.stringify(shim.readCalls()).includes(APP_TOKEN), false, 'the token is an environment value, never an argument');
  });

  test('R12. review.required from the project config makes an evidenced error conclude failure; the default is neutral', () => {
    const required = path.join(root, 'required-project');
    fs.mkdirSync(path.join(required, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(required, '.aoforge', 'config.json'), JSON.stringify({ review: { required: true } }));

    const strict = report(['--input', inputFile(reportInput())], { shim: newShim(table(reviewTable())), cwd: required });
    assert.equal(strict.status, 0, strict.stderr);
    const strictRecord = JSON.parse(strict.stdout);
    assert.equal(strictRecord.conclusion, 'failure');
    assert.equal(strictRecord.review.inline, 1);

    const advisoryShim = newShim(table(reviewTable()));
    const advisory = report(['--input', inputFile(reportInput())], { shim: advisoryShim });
    assert.equal(advisory.status, 0, advisory.stderr);
    assert.equal(JSON.parse(advisory.stdout).conclusion, 'neutral');

    const raw = report(['--input', inputFile(reportInput()), '--raw'], { shim: newShim(table(reviewTable())), cwd: required });
    assert.match(raw.stdout, /^review report: posted check-run failure on aaaaaaa; review with 1 comment\n$/);
  });

  test('a config problem is a note in the record and on stderr, never a failure', () => {
    const odd = path.join(root, 'odd-config-project');
    fs.mkdirSync(path.join(odd, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(odd, '.aoforge', 'config.json'), JSON.stringify({ review: { max_findings: 'many' } }));
    const r = report(['--input', inputFile(reportInput({ findings: [] }))], { shim: newShim(table()), cwd: odd });
    assert.equal(r.status, 0, r.stderr);
    const record = JSON.parse(r.stdout);
    assert.ok(record.notes.some((n) => /^review config: .*review\.max_findings/.test(n)), JSON.stringify(record.notes));
    assert.match(r.stderr, /^Note: review config: /m);
  });

  test('--help names --input, the exit codes and the fallback warning', () => {
    const shim = newShim(table());
    const r = report(['--help'], { shim });
    assert.equal(r.status, 0, r.stderr);
    const text = r.stdout + r.stderr;
    assert.match(text, /report --input <file> \[--out <dir>\]/);
    assert.match(text, /AOFORGE_REVIEW_APP_TOKEN/);
    assert.match(text, /Warning:/);
    assert.match(text, /0 posted or superseded, 1 usage, input or posting error/);
    assert.deepEqual(shim.readCalls(), []);
  });

  test('--out inside .aoforge/ is refused before the input is read', () => {
    const shim = newShim(table());
    const r = report(['--input', inputFile(reportInput({ findings: [] })), '--out', '.aoforge/review'], { shim });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /\.aoforge\//);
    assert.deepEqual(shim.readCalls(), []);
    assert.equal(fs.existsSync(path.join(project, '.aoforge', 'review')), false);
  });
});
