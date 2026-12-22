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

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const review = require('./cli.cjs');

const { parseReviewArgs, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT, cmdReviewRoute } = review;

const CWD = path.resolve('/Users/example/project');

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
