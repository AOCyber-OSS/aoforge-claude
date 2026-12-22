'use strict';

// Test list (TRD 84-05 task 2, FND-06): the re-vendoring script's pure parts. Its network run is the one-off
// vendoring procedure; what it produced is checked by bin/lib/review/vendor.repo.test.cjs.
//
//   7. planCommands(SOURCES, work) uses only `npm pack <spec> --ignore-scripts --pack-destination <dir>`,
//      `npm view <spec> dist.integrity` and `tar -xzf`, each source in its own directory under work; no argv
//      holds `install` or `i`; every spec is pinned (name@x.y.z).
//   -  SOURCES: one licence file per source, in-tarball paths under package/, one extension per grammar.
//   -  tarballName, integrityOf and stringifyVendor (sorted keys, 2-space, trailing newline).
//   -  main: --dry-run prints the plan without spawning; a non-empty --work, or no mode, is refused.

const { after, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { SOURCES, planCommands, tarballName, integrityOf, stringifyVendor, main } = require('./vendor-tree-sitter.cjs');

const PINNED = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+@\d+\.\d+\.\d+$/;

const made = [];
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

/** A main() io that records what it prints. */
function io() {
  const out = [];
  const err = [];
  return { out: (s) => out.push(s), err: (s) => err.push(s), lines: { out, err } };
}

describe('vendor-tree-sitter.cjs', () => {
  test('7: the plan packs, views and extracts pinned specs, each in its own directory, and never installs', () => {
    const work = path.join('scratch', 'work');
    const steps = planCommands(SOURCES, work);
    assert.equal(steps.length, SOURCES.length * 3, 'pack, view and extract per source');
    for (const s of steps) {
      assert.ok(Array.isArray(s.argv), 'argv is an array (spawned without a shell)');
      for (const bad of ['install', 'i', 'ci', 'add']) assert.ok(!s.argv.includes(bad), `${s.cmd} ${s.argv.join(' ')}: no ${bad}`);
      assert.equal(path.dirname(s.cwd), work, `${s.cwd} is a direct child of the work dir`);
      if (s.cmd === 'npm' && s.argv[0] === 'pack') {
        assert.deepEqual(s.argv, ['pack', s.argv[1], '--ignore-scripts', '--pack-destination', s.cwd]);
        assert.match(s.argv[1], PINNED);
      } else if (s.cmd === 'npm') {
        assert.deepEqual(s.argv, ['view', s.argv[1], 'dist.integrity']);
        assert.match(s.argv[1], PINNED);
      } else {
        assert.equal(s.cmd, 'tar');
        assert.deepEqual(s.argv, ['-xzf', s.argv[1]]);
        assert.match(s.argv[1], /^[a-z0-9._-]+\.tgz$/);
      }
    }
    const dirs = new Set(steps.map((s) => s.cwd));
    assert.equal(dirs.size, SOURCES.length, 'one fresh directory per source');
    for (const src of SOURCES) {
      const own = steps.filter((s) => s.argv.includes(src.spec));
      assert.equal(own.length, 2, `${src.spec}: one pack and one view`);
      assert.equal(new Set(own.map((s) => s.cwd)).size, 1, `${src.spec}: both in one directory`);
    }
  });

  test('SOURCES pin web-tree-sitter 0.27.1 and the official grammars, with in-tarball paths and one licence each', () => {
    assert.deepEqual(SOURCES.map((s) => s.spec), [
      'web-tree-sitter@0.27.1',
      'tree-sitter-go@0.25.0',
      'tree-sitter-javascript@0.25.0',
      'tree-sitter-python@0.25.0',
      'tree-sitter-typescript@0.23.2',
    ]);
    const claimed = new Map();
    for (const src of SOURCES) {
      assert.equal(src.kind, 'npm', `${src.spec} kind`);
      assert.match(src.spec, PINNED);
      assert.match(src.license, /^[A-Za-z0-9.-]+$/, `${src.spec} SPDX licence`);
      assert.match(src.licenseFrom, /^package\//, `${src.spec} licence path inside the tarball`);
      for (const from of src.runtime || []) assert.match(from, /^package\/[^/]+$/);
      for (const g of src.grammars || []) {
        assert.match(g.language, /^[a-z][a-z0-9_]*$/);
        assert.match(g.from, /^package\/.+\.wasm$/);
        assert.ok(g.tags === null || /^package\/.+\.scm$/.test(g.tags), `${g.language} tags path`);
        for (const ext of g.extensions) {
          assert.ok(!claimed.has(ext), `${ext} claimed by ${claimed.get(ext)} and ${g.language}`);
          claimed.set(ext, g.language);
        }
      }
    }
    assert.deepEqual(SOURCES[0].runtime, ['package/web-tree-sitter.cjs', 'package/web-tree-sitter.wasm']);
    assert.deepEqual([...claimed.keys()].sort(), ['.cjs', '.cts', '.go', '.js', '.jsx', '.mjs', '.mts', '.py', '.ts', '.tsx']);
  });

  test('tarballName follows npm pack: scope folded into the name, then the version', () => {
    assert.equal(tarballName('web-tree-sitter@0.27.1'), 'web-tree-sitter-0.27.1.tgz');
    assert.equal(tarballName('@scope/pkg@1.2.3'), 'scope-pkg-1.2.3.tgz');
  });

  test('integrityOf is the npm sha512 integrity of the tarball bytes', () => {
    const buf = Buffer.from('tarball bytes');
    assert.equal(integrityOf(buf), `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`);
  });

  test('stringifyVendor sorts keys at every depth, indents by two and ends with a newline', () => {
    const text = stringifyVendor({ schema: 1, files: { 'b.wasm': { z: 1, a: [3, 1] }, 'a.cjs': { role: 'runtime' } }, about: 'x' });
    assert.equal(
      text,
      '{\n  "about": "x",\n  "files": {\n    "a.cjs": {\n      "role": "runtime"\n    },\n    "b.wasm": {\n      "a": [\n        3,\n        1\n      ],\n      "z": 1\n    }\n  },\n  "schema": 1\n}\n',
    );
  });

  test('main --dry-run prints the plan and spawns nothing', async () => {
    const t = io();
    const code = await main(['--dry-run'], { ...t, spawn: () => assert.fail('dry run spawned') });
    assert.equal(code, 0);
    const text = t.lines.out.join('\n');
    for (const src of SOURCES) assert.ok(text.includes(`npm pack ${src.spec} --ignore-scripts`), `${src.spec} in the plan`);
  });

  test('main refuses a non-empty --work and a missing mode', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-script-'));
    made.push(dir);
    fs.writeFileSync(path.join(dir, 'left-over'), 'x');
    const t = io();
    assert.equal(await main(['--work', dir], { ...t, spawn: () => assert.fail('spawned') }), 1);
    assert.match(t.lines.err.join('\n'), /empty/);
    const u = io();
    assert.equal(await main([], { ...u, spawn: () => assert.fail('spawned') }), 1);
    assert.match(u.lines.err.join('\n'), /usage/);
  });
});
