'use strict';

// decision-setup-reach.repo.test.cjs (quick 50, TRD 50-05) — the installer is reachable only from `aof-tools decision setup`.
//
// `decision setup --yes` installs software and pulls an 18 GB model, so it must stay an explicit act of the user. Doctor,
// every hook, the status line and SessionStart only ever READ the machine (decision-readiness.cjs). The way to keep that
// true is structural: no module under hooks/ or bin/lib/ may name decision-install.cjs or decision-download.cjs except the
// two that are meant to:
//
//   decision-install.cjs   <- decision-cli.cjs only
//   decision-download.cjs  <- decision-install.cjs only
//   decision-cli.cjs       <- nothing under hooks/ or bin/lib/ (the dispatcher aof-tools.cjs is the one caller, in bin/)
//
// The scan reads every production .js / .cjs file under hooks/ and bin/lib/ (tests and __fixtures__ are skipped) and
// reports, per file and line, a quoted string that names one of the three modules, which catches `require('./x.cjs')`,
// `require(path.join(dir, 'x.cjs'))` and a lazy require inside a function alike. Comment lines are skipped.
//
// Tests:
//   1. decision-install.cjs is named only by decision-cli.cjs; decision-download.cjs only by decision-install.cjs;
//      decision-cli.cjs by nothing in hooks/ or bin/lib/
//   2. the walk is not vacuous: it visited hooks, doctor check 34 and decision-cli.cjs, and the dispatcher requires decision-cli.cjs
//   3. doctor check 34 requires neither the installer nor the downloader (nor the CLI), directly
//   4. sensitivity: the same scan over a temp tree reports a hook, a doctor check and a lib module that name the installer

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = __dirname; // plugins/aoforge/aoforge/bin/lib
const BIN = path.resolve(LIB, '..'); // plugins/aoforge/aoforge/bin
const PLUGIN = path.resolve(LIB, '..', '..', '..'); // plugins/aoforge
const HOOKS = path.join(PLUGIN, 'hooks');
const REPO_ROOT = path.resolve(PLUGIN, '..', '..');
const IS_AOFORGE_CHECKOUT = fs.existsSync(path.join(REPO_ROOT, 'README.md'));

// Each guarded module, and the files (relative to a scanned root, labelled `lib/` or `hooks/`) allowed to name it.
const GUARDED = Object.freeze({
  'decision-install': Object.freeze(['lib/decision-cli.cjs']),
  'decision-download': Object.freeze(['lib/decision-install.cjs']),
  'decision-cli': Object.freeze([]),
});

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
const toPosix = (rel) => rel.split(path.sep).join('/');

// A quoted string that names the module: 'decision-install.cjs', "./decision-install", `../lib/decision-install.cjs`.
const namesModule = (line, name) => new RegExp(`['"\`][^'"\`\\n]*${name}(?:\\.cjs)?['"\`]`).test(line);

function skipFile(rel) {
  const parts = rel.split(path.sep);
  return !/\.c?js$/.test(rel) || /\.test\.c?js$/.test(rel) || parts.includes('__fixtures__') || parts.includes('node_modules');
}

/**
 * scan(roots, visited) -> [{ file, line, module }]. `roots` is [{ label, dir }]; `file` is `<label>/<relative path>`. A file
 * is never reported for naming itself, and a file allowed to name a module (GUARDED) is not reported for it.
 */
function scan(roots, visited = []) {
  const hits = [];
  const walk = (root, dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(root, full);
        continue;
      }
      const rel = path.relative(root.dir, full);
      if (skipFile(rel)) continue;
      const label = `${root.label}/${toPosix(rel)}`;
      visited.push(label);
      const lines = fs.readFileSync(full, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (isComment(line)) return;
        for (const [name, allowed] of Object.entries(GUARDED)) {
          if (label === `lib/${name}.cjs` || allowed.includes(label)) continue;
          if (namesModule(line, name)) hits.push({ file: label, line: i + 1, module: name });
        }
      });
    }
  };
  for (const root of roots) walk(root, root.dir);
  return hits;
}

const REAL_ROOTS = [{ label: 'hooks', dir: HOOKS }, { label: 'lib', dir: LIB }];

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-reach-'));
  made.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body, 'utf8');
  }
  return root;
}

describe('decision-setup-reach.repo.test.cjs', { skip: IS_AOFORGE_CHECKOUT ? false : 'not an AOForge source checkout' }, () => {
  test('1. the installer is named only by decision-cli.cjs, the downloader only by decision-install.cjs, the CLI by nothing here', () => {
    const hits = scan(REAL_ROOTS);
    assert.deepEqual(hits, [], hits.map((h) => `${h.file}:${h.line} names ${h.module}`).join('\n'));
  });

  test('2. the walk is not vacuous, and the dispatcher is the one caller of decision-cli.cjs', () => {
    const visited = [];
    scan(REAL_ROOTS, visited);
    for (const expected of [
      'hooks/sync-runtime.js', 'hooks/statusline.js', 'hooks/classify-session.js',
      'lib/doctor-checks/34-decision-model.cjs', 'lib/decision-cli.cjs', 'lib/decision-install.cjs', 'lib/decision-download.cjs',
      'lib/decision-readiness.cjs',
    ]) {
      assert.ok(visited.includes(expected), `the scan never visited ${expected}`);
    }
    const dispatcher = fs.readFileSync(path.join(BIN, 'aof-tools.cjs'), 'utf8');
    assert.match(dispatcher, /require\('\.\/lib\/decision-cli\.cjs'\)/);
    assert.ok(!/decision-install|decision-download/.test(dispatcher.split('\n').filter((l) => !isComment(l)).join('\n')),
      'aof-tools.cjs must reach the installer only through decision-cli.cjs');
    // And the one allowed route is real: decision-cli.cjs does require the installer.
    const cli = fs.readFileSync(path.join(LIB, 'decision-cli.cjs'), 'utf8');
    assert.match(cli, /require\('\.\/decision-install\.cjs'\)/);
    const install = fs.readFileSync(path.join(LIB, 'decision-install.cjs'), 'utf8');
    assert.match(install, /require\('\.\/decision-download\.cjs'\)/);
  });

  test('3. doctor check 34 requires neither the installer, the downloader nor the CLI, and runs from readiness only', () => {
    const file = path.join(LIB, 'doctor-checks', '34-decision-model.cjs');
    const code = fs.readFileSync(file, 'utf8').split('\n').filter((l) => !isComment(l)).join('\n');
    for (const name of Object.keys(GUARDED)) assert.ok(!code.includes(name), `34-decision-model.cjs names ${name}`);
    assert.match(code, /decision-readiness\.cjs/);
  });

  test('4. sensitivity: a hook, a doctor check and a lib module that name the installer are reported, and allowed callers are not', () => {
    const root = tempTree({
      'hooks/evil.js': "const install = require('../aoforge/bin/lib/decision-install.cjs');\n",
      'hooks/lazy.js': "function f() {\n  return require(path.join(__dirname, 'decision-download.cjs'));\n}\n",
      'hooks/quiet.js': "// decision-install.cjs is never required here\n/* 'decision-install.cjs' */\n * 'decision-cli.cjs'\nconst x = 1;\n",
      'hooks/evil.test.js': "require('./decision-install.cjs');\n",
      'hooks/__fixtures__/f.js': "require('./decision-install.cjs');\n",
      'lib/decision-cli.cjs': "const install = require('./decision-install.cjs');\n",
      'lib/decision-install.cjs': "const dl = require('./decision-download.cjs');\n",
      'lib/doctor-checks/99-evil.cjs': "const { runPlan } = require('../decision-install');\nconst cli = require('../decision-cli.cjs');\n",
      'lib/other.cjs': "const dl = require(\"./decision-download.cjs\");\n",
    });
    const hits = scan([{ label: 'hooks', dir: path.join(root, 'hooks') }, { label: 'lib', dir: path.join(root, 'lib') }]);
    const got = hits.map((h) => `${h.file}:${h.line}:${h.module}`).sort();
    assert.deepEqual(got, [
      'hooks/evil.js:1:decision-install',
      'hooks/lazy.js:2:decision-download',
      'lib/doctor-checks/99-evil.cjs:1:decision-install',
      'lib/doctor-checks/99-evil.cjs:2:decision-cli',
      'lib/other.cjs:1:decision-download',
    ]);
  });
});
