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
//   5.  review judge and review report exit 2
//   6.  review with no subcommand, or an unknown one, exits 1 naming plan, run, judge and report
//   7.  an unknown flag exits 1 from the dispatcher's guard, before the subcommand runs
//   8.  review report --out .aoforge/review exits 1 naming .aoforge/ and leaves the project tree byte-identical
//   9.  review plan in a directory with no .aoforge/ exits 2 (the legacy-layout guard does not refuse it); HOME stays empty
//   10. --help lists review with the writing mark; review --help and review plan --help print the usage and exit 0
// and one parity assertion: FLAG_SPEC.review.subcommands equals SUBCOMMANDS (values and bools), so the tables cannot drift.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const review = require('./cli.cjs');

const { parseReviewArgs, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT, cmdReviewRoute } = review;

const { FLAG_SPEC } = require('../flag-spec.cjs');

const CWD = path.resolve('/Users/example/project');
const TOOLS = path.join(__dirname, '..', '..', 'aof-tools.cjs');

describe('review module contract', () => {
  test('exports the router, the parser, the subcommand table and the exit code', () => {
    assert.equal(typeof cmdReviewRoute, 'function');
    assert.equal(typeof parseReviewArgs, 'function');
    assert.equal(NOT_IMPLEMENTED_EXIT, 2);
    assert.deepEqual(Object.keys(SUBCOMMANDS).sort(), ['judge', 'plan', 'report', 'run']);
  });

  test('requires only path, ../helpers.cjs and ../compat.cjs', () => {
    const source = fs.readFileSync(path.join(__dirname, 'cli.cjs'), 'utf8');
    const required = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(required, ['../compat.cjs', '../helpers.cjs', 'path']);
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
      const parsed = parseReviewArgs('report', ['--out', 'build/review'], { cwd: CWD });
      assert.deepEqual(parsed, { ok: true, options: { out: path.resolve(CWD, 'build/review') } });
    });

    test('keeps an absolute path elsewhere, spaced or inline', () => {
      const elsewhere = path.resolve('/Users/example/runner-workspace/review');
      assert.deepEqual(parseReviewArgs('judge', ['--out', elsewhere], { cwd: CWD }), { ok: true, options: { out: elsewhere } });
      assert.deepEqual(parseReviewArgs('judge', [`--out=${elsewhere}`], { cwd: CWD }), { ok: true, options: { out: elsewhere } });
    });

    test('refuses the planning directory itself and anything inside it, naming .aoforge/', () => {
      for (const bad of ['.aoforge', '.aoforge/', '.aoforge/review', './.aoforge/a/b', 'build/../.aoforge/x', path.join(CWD, '.aoforge', 'review')]) {
        const parsed = parseReviewArgs('report', ['--out', bad], { cwd: CWD });
        assert.equal(parsed.ok, false, `out ${bad}`);
        assert.match(parsed.error, /\.aoforge\//, `out ${bad}`);
      }
    });

    test('refuses a differently-cased spelling of the planning directory (case-insensitive file systems)', () => {
      const parsed = parseReviewArgs('report', ['--out', '.AOForge/review'], { cwd: CWD });
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, /\.aoforge\//);
    });

    test('accepts a sibling whose name only starts like the planning directory, and the project root', () => {
      for (const ok of ['.aoforge-review', '.aoforge.bak/x', 'aoforge', '.']) {
        const parsed = parseReviewArgs('report', ['--out', ok], { cwd: CWD });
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
      for (const sub of ['plan', 'judge', 'report']) {
        assert.equal(parseReviewArgs(sub, ['--out', 'x'], { cwd: CWD }).ok, true, sub);
      }
      assert.equal(parseReviewArgs('run', ['--local', '--out', 'x'], { cwd: CWD }).ok, true, 'run');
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

  test('5. review judge and review report exit 2', () => {
    for (const sub of ['judge', 'report']) {
      const r = run(['review', sub], { cwd: project, home });
      assert.equal(r.status, 2, `${sub}: ${r.stderr}`);
      assert.equal(JSON.parse(r.stdout).command, `review ${sub}`);
    }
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
    const r = run(['review', 'report', '--out', '.aoforge/review'], { cwd: project, home });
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
});
