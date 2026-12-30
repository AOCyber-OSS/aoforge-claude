'use strict';

/**
 * verify-absolute-paths.test.cjs — TRD 97-01 tests 22-26 (PRG-02): the verify verbs find a file named by an absolute path.
 *
 * `path.join(cwd, '/abs/file')` looks for `<cwd>/abs/file`, so an existing file of the project or of a sibling read as
 * "File not found". An absolute path that exists is now used as it is; everything else is joined onto cwd as before.
 *
 *   22  verify artifacts     23  verify key-links     24  verify objective-evidence (a SUMMARY's key_files)
 *   25  a missing absolute file, and a leading-slash path that means "from the project root"
 *   26  relative and `../` paths: the whole JSON, captured from the code before the change (3.4.0)
 *   27  the other two verbs with the same join: verify-summary and verify references
 *
 * no_llm_test_data: literal files in a disposable directory, a fake HOME, no repository, no network, no port. The verbs
 * are spawned as users run them.
 */

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./__fixtures__/upgrade-fixtures.cjs');
const mr = require('./__fixtures__/multi-repo-fixtures.cjs');

const TOOLS_PATH = path.join(__dirname, '..', 'aof-tools.cjs');
const OBJ = '.aoforge/objectives/07-paths';
const TRD = `${OBJ}/07-01-paths-TRD.md`;
const SUMMARY = `${OBJ}/07-01-SUMMARY.md`;

after(() => mr.cleanup());

/** A project `app` beside a plain directory `lib`; both hold one source file. */
function project() {
  const base = mr.tempBase();
  const app = path.join(base, 'app');
  const lib = path.join(base, 'lib');
  mr.write(app, 'src/a.js', "const foo = require('../../lib/foo.js');\nmodule.exports = { a: foo };\n");
  mr.write(lib, 'foo.js', 'module.exports = function fooImpl() {};\n');
  mr.write(app, '.aoforge/ROADMAP.md', '# Roadmap\n\n## Objectives\n\n### Objective 7: Paths\n**Goal:** Paths\n');
  return { base, app, lib };
}

/** Write the TRD: `artifacts` is a list of paths, `links` a list of [from, to, pattern?]. */
function writeTrd(app, { artifacts = [], links = [] }) {
  const out = ['---', 'objective: 07-paths', 'trd: "01"', 'type: standard', 'wave: 1', 'must_haves:'];
  if (artifacts.length) out.push('  artifacts:');
  for (const p of artifacts) out.push(`    - path: ${p}`, '      provides: "a file"');
  if (links.length) out.push('  key_links:');
  for (const [from, to, pattern] of links) {
    out.push(`    - from: ${from}`, `      to: ${to}`, '      via: "require"');
    if (pattern) out.push(`      pattern: "${pattern}"`);
  }
  out.push('---', '', '# TRD 07-01: Paths', '');
  mr.write(app, TRD, out.join('\n'));
}

function writeSummary(app, keyFiles, body = '') {
  mr.write(app, SUMMARY, [
    '---', 'objective: 07-paths', 'job: "01"', 'key-files:', '  created:', ...keyFiles.map((f) => `    - ${f}`), '---', '',
    '# Objective 07 TRD 01: Paths Summary', '', body, '', '## Self-Check: PASSED', '',
  ].join('\n'));
}

function run(app, ...args) {
  const r = spawnSync(process.execPath, [TOOLS_PATH, '--cwd', app, ...args], {
    cwd: app, env: fx.gitEnv(mr.home()), encoding: 'utf-8',
  });
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

describe('absolute paths in the verify verbs', () => {
  test('22. verify artifacts: an absolute path in the project and in a sibling is found', () => {
    const { app, lib } = project();
    const inApp = path.join(app, 'src/a.js');
    const inLib = path.join(lib, 'foo.js');
    writeTrd(app, { artifacts: [inApp, inLib] });
    assert.deepEqual(run(app, 'verify', 'artifacts', TRD), {
      all_passed: true,
      passed: 2,
      total: 2,
      artifacts: [inApp, inLib].map((p) => ({ path: p, exists: true, issues: [], passed: true })),
    });
  });

  test('23. verify key-links: absolute from and to, matched in the source, in the target and by reference', () => {
    const { app, lib } = project();
    const from = path.join(app, 'src/a.js');
    const to = path.join(lib, 'foo.js');
    mr.write(app, 'src/b.js', `// uses ${to}\n`);
    const b = path.join(app, 'src/b.js');
    writeTrd(app, { links: [[from, to, 'require'], [from, to, 'fooImpl'], [b, to]] });
    const r = run(app, 'verify', 'key-links', TRD);
    assert.equal(r.all_verified, true, JSON.stringify(r));
    assert.deepEqual(r.links.map((l) => [l.from, l.to, l.detail]), [
      [from, to, 'Pattern found in source'],
      [from, to, 'Pattern found in target'],
      [b, to, 'Target referenced in source'],
    ]);
  });

  test('24. verify objective-evidence: an absolute key_files entry reads exists: true and is reported as written', () => {
    const { app, lib } = project();
    const inLib = path.join(lib, 'foo.js');
    writeTrd(app, { artifacts: [inLib] });
    writeSummary(app, [inLib, 'src/a.js']);
    const r = run(app, 'verify', 'objective-evidence', '7');
    assert.deepEqual(r.trds[0].summary.key_files, [{ path: inLib, exists: true }, { path: 'src/a.js', exists: true }]);
    assert.deepEqual(r.rollup.missing_key_files, []);
    assert.deepEqual(r.rollup.artifacts_failed, []);
  });

  test('25. an absolute path to a missing file is still "File not found"', () => {
    const { app, lib } = project();
    const gone = path.join(lib, 'gone.js');
    writeTrd(app, { artifacts: [gone], links: [[gone, 'src/a.js', 'x']] });
    writeSummary(app, [gone]);
    assert.deepEqual(run(app, 'verify', 'artifacts', TRD).artifacts, [{ path: gone, exists: false, issues: ['File not found'], passed: false }]);
    assert.equal(run(app, 'verify', 'key-links', TRD).links[0].detail, 'Source file not found');
    assert.deepEqual(run(app, 'verify', 'objective-evidence', '7').rollup.missing_key_files, [`07-01: ${gone}`]);
  });

  test('25. a leading slash that names no absolute file still means the project root', () => {
    const { app } = project();
    writeTrd(app, { artifacts: ['/src/a.js'], links: [['/src/a.js', '/src/a.js', 'require']] });
    writeSummary(app, ['/src/a.js']);
    assert.equal(run(app, 'verify', 'artifacts', TRD).all_passed, true);
    assert.equal(run(app, 'verify', 'key-links', TRD).all_verified, true);
    assert.deepEqual(run(app, 'verify', 'objective-evidence', '7').trds[0].summary.key_files, [{ path: '/src/a.js', exists: true }]);
  });
});

describe('relative paths give the same output as before (test 26)', () => {
  const ARTIFACTS = {
    all_passed: false,
    passed: 3,
    total: 4,
    artifacts: [
      { path: 'src/a.js', exists: true, issues: [], passed: true },
      { path: './src/a.js', exists: true, issues: [], passed: true },
      { path: '../lib/foo.js', exists: true, issues: [], passed: true },
      { path: 'src/missing.js', exists: false, issues: ['File not found'], passed: false },
    ],
  };
  const LINKS = {
    all_verified: false,
    verified: 3,
    total: 4,
    unchecked: 0,
    links: [
      { from: 'src/a.js', to: '../lib/foo.js', via: 'require', verified: true, detail: 'Pattern found in source' },
      { from: 'src/a.js', to: '../lib/foo.js', via: 'require', verified: true, detail: 'Pattern found in target' },
      { from: 'src/a.js', to: '../lib/foo.js', via: 'require', verified: true, detail: 'Target referenced in source' },
      { from: 'src/missing.js', to: 'src/a.js', via: 'require', verified: false, detail: 'Source file not found' },
    ],
  };

  function relativeProject() {
    const { app } = project();
    writeTrd(app, {
      artifacts: ['src/a.js', './src/a.js', '../lib/foo.js', 'src/missing.js'],
      links: [
        ['src/a.js', '../lib/foo.js', 'require'], ['src/a.js', '../lib/foo.js', 'fooImpl'], ['src/a.js', '../lib/foo.js'],
        ['src/missing.js', 'src/a.js', 'x'],
      ],
    });
    writeSummary(app, ['src/a.js', '../lib/foo.js', 'src/missing.js']);
    return app;
  }

  test('26. verify artifacts', () => {
    assert.deepEqual(run(relativeProject(), 'verify', 'artifacts', TRD), ARTIFACTS);
  });

  test('26. verify key-links', () => {
    assert.deepEqual(run(relativeProject(), 'verify', 'key-links', TRD), LINKS);
  });

  test('26. verify objective-evidence', () => {
    const r = run(relativeProject(), 'verify', 'objective-evidence', '7');
    assert.deepEqual(r.trds, [{
      id: '07-01',
      trd: TRD,
      artifacts: ARTIFACTS,
      key_links: LINKS,
      summary: {
        exists: true,
        path: SUMMARY,
        self_check: 'PASSED',
        checkpoint: false,
        key_files: [
          { path: 'src/a.js', exists: true },
          { path: '../lib/foo.js', exists: true },
          { path: 'src/missing.js', exists: false },
        ],
      },
      commits: null,
    }]);
    assert.deepEqual(r.rollup, {
      trds: 1,
      summaries: 1,
      checkpoints: [],
      no_self_check: [],
      self_check_failed: [],
      artifacts_failed: ['07-01'],
      key_links_failed: ['07-01'],
      no_commits: [],
      missing_key_files: ['07-01: src/missing.js'],
    });
  });

  test('26. verify-summary and verify references', () => {
    const { app } = project();
    writeSummary(app, ['src/a.js'], 'Created `src/a.js` and `src/missing.js`.');
    assert.deepEqual(run(app, 'verify-summary', SUMMARY), {
      passed: false,
      checks: {
        summary_exists: true,
        files_created: { checked: 2, found: 1, missing: ['src/missing.js'] },
        commits_exist: false,
        self_check: 'passed',
      },
      errors: ['Missing files: src/missing.js'],
    });
    mr.write(app, 'notes.md', 'See @src/a.js and @../lib/foo.js and `src/a.js`, `src/missing.js`.\n');
    assert.deepEqual(run(app, 'verify', 'references', 'notes.md'), { valid: false, found: 2, missing: ['src/missing.js'], total: 3 });
  });
});

describe('the other two verbs with the same join (test 27)', () => {
  test('27. verify-summary: an absolute SUMMARY path, and absolute files mentioned in it', () => {
    const { app, lib } = project();
    writeSummary(app, ['src/a.js'], `Created \`${path.join(lib, 'foo.js')}\` and \`${path.join(app, 'src/a.js')}\`.`);
    const r = run(app, 'verify-summary', path.join(app, SUMMARY));
    assert.equal(r.checks.summary_exists, true, JSON.stringify(r));
    assert.deepEqual(r.checks.files_created, { checked: 2, found: 2, missing: [] });
    assert.equal(r.passed, true);
  });

  test('27. verify references: absolute @ and backtick references', () => {
    const { app, lib } = project();
    mr.write(app, 'notes.md', `See @${path.join(lib, 'foo.js')} and \`${path.join(app, 'src/a.js')}\` and \`${path.join(lib, 'gone.js')}\`.\n`);
    assert.deepEqual(run(app, 'verify', 'references', 'notes.md'), {
      valid: false, found: 2, missing: [path.join(lib, 'gone.js')], total: 3,
    });
  });
});
