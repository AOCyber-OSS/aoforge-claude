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
//
// TRD 84-06 adds a `git-build` source (a grammar with no prebuilt WASM that loads in the vendored runtime):
//   5. planCommands for it: `git clone --no-checkout <https URL> <dir>`, `git -C <dir> checkout <40-hex>`,
//      `npx --yes --package=tree-sitter-cli@0.27.1 -- tree-sitter generate` and `... build --wasm -o out.wasm`;
//      every command carries the neutral HOME (inside the work dir); no argv holds `install`.
//   -  the git-build source is pinned: an https URL, a 40-hex commit, a pinned tool, a licence file in the repo.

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
    const npmSources = SOURCES.filter((s) => s.kind === 'npm');
    const steps = planCommands(npmSources, work);
    assert.equal(steps.length, npmSources.length * 3, 'pack, view and extract per source');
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
    assert.equal(dirs.size, npmSources.length, 'one fresh directory per source');
    for (const src of npmSources) {
      const own = steps.filter((s) => s.argv.includes(src.spec));
      assert.equal(own.length, 2, `${src.spec}: one pack and one view`);
      assert.equal(new Set(own.map((s) => s.cwd)).size, 1, `${src.spec}: both in one directory`);
    }
  });

  test('SOURCES pin web-tree-sitter 0.27.1 and the official grammars, with in-tarball paths and one licence each', () => {
    const npmSources = SOURCES.filter((s) => s.kind === 'npm');
    assert.deepEqual(npmSources.map((s) => s.spec), [
      'web-tree-sitter@0.27.1',
      'tree-sitter-go@0.25.0',
      'tree-sitter-javascript@0.25.0',
      'tree-sitter-python@0.25.0',
      'tree-sitter-typescript@0.23.2',
    ]);
    assert.deepEqual(SOURCES.map((s) => s.kind), ['npm', 'npm', 'npm', 'npm', 'npm', 'git-build'], 'the self-built source comes last');
    const claimed = new Map();
    for (const src of npmSources) {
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

  test('SOURCES pin the self-built grammar: an https repo at a 40-hex commit, a pinned CLI, a licence and tags path in the repo', () => {
    const git = SOURCES.filter((s) => s.kind === 'git-build');
    assert.equal(git.length, 1);
    const [src] = git;
    assert.match(src.repo, /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
    assert.match(src.commit, /^[0-9a-f]{40}$/);
    assert.equal(src.commit, '0038280b774b65c1b89ba7fec50624d8baed9fe1');
    assert.equal(src.tool, 'tree-sitter-cli@0.27.1');
    assert.match(src.tool, PINNED);
    assert.equal(src.spec, `git:${src.repo}@${src.commit}`, 'spec is the source string VENDOR.json records');
    assert.match(src.license, /^[A-Za-z0-9.-]+$/);
    assert.match(src.licenseFrom, /^[A-Za-z0-9._-]+$/, 'a file at the repo root');
    assert.equal(src.grammars.length, 1);
    const [g] = src.grammars;
    assert.equal(g.language, 'dart');
    assert.deepEqual(g.extensions, ['.dart']);
    assert.equal(g.out, 'out.wasm');
    assert.ok(g.tags === null || /^queries\/.+\.scm$/.test(g.tags), 'tags path inside the repo');
    for (const other of SOURCES.filter((s) => s.kind === 'npm')) {
      for (const og of other.grammars || []) assert.ok(!og.extensions.some((e) => g.extensions.includes(e)), `${og.language} claims a Dart extension`);
    }
  });

  test('5: the git-build plan clones, checks out the pinned commit, generates and builds under a neutral HOME', () => {
    const work = path.join('scratch', 'work');
    const [src] = SOURCES.filter((s) => s.kind === 'git-build');
    const index = SOURCES.indexOf(src);
    const steps = planCommands(SOURCES, work).filter((s) => s.spec === src.spec);
    const dir = path.join(work, String(index + 1).padStart(2, '0'));
    const repoDir = path.join(dir, 'src');
    const cli = ['--yes', `--package=${src.tool}`, '--', 'tree-sitter'];
    assert.deepEqual(
      steps.map((s) => [s.cmd, ...s.argv]),
      [
        ['git', 'clone', '--no-checkout', src.repo, repoDir],
        ['git', '-C', repoDir, 'checkout', src.commit],
        ['git', '-C', repoDir, 'rev-parse', 'HEAD'],
        ['npx', ...cli, 'generate'],
        ['npx', ...cli, 'build', '--wasm', '-o', 'out.wasm'],
      ],
    );
    assert.deepEqual(steps.map((s) => s.cwd), [dir, dir, dir, repoDir, repoDir], 'the CLI runs in the checkout, nothing runs in the repo under review');
    const home = path.join(work, 'home');
    for (const s of steps) {
      assert.equal(s.env.HOME, home, `${s.cmd} ${s.argv.join(' ')}: the neutral HOME is inside the work dir`);
      assert.equal(s.env.npm_config_cache, path.join(work, 'npm-cache'));
      assert.equal(s.env.GIT_TERMINAL_PROMPT, '0');
      assert.equal(s.env.PATH, process.env.PATH);
      assert.deepEqual(Object.keys(s.env).sort(), ['GIT_TERMINAL_PROMPT', 'HOME', 'PATH', 'npm_config_cache'], 'nothing else of the real environment leaks in');
      for (const bad of ['install', 'i', 'ci', 'add']) assert.ok(!s.argv.includes(bad), `${s.cmd}: no ${bad}`);
    }
    // PATH is the one value taken from the real environment; everything else in the plan is relative to work.
    assert.ok(!JSON.stringify(steps.map(({ env, ...rest }) => rest)).includes(os.homedir()), 'no real home path in the plan');
  });

  test('the npm steps of a mixed plan carry no env (they use the real npm config, as in 84-05)', () => {
    const steps = planCommands(SOURCES, path.join('scratch', 'work'));
    for (const s of steps.filter((x) => x.cmd === 'npm' || x.cmd === 'tar')) assert.equal(s.env, undefined);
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
    for (const src of SOURCES.filter((s) => s.kind === 'npm')) assert.ok(text.includes(`npm pack ${src.spec} --ignore-scripts`), `${src.spec} in the plan`);
    assert.match(text, /git clone --no-checkout https:\/\/\S+/);
    assert.match(text, /git -C \S+ checkout [0-9a-f]{40}/);
    assert.match(text, /npx --yes --package=tree-sitter-cli@0\.27\.1 -- tree-sitter generate/);
    assert.match(text, /npx --yes --package=tree-sitter-cli@0\.27\.1 -- tree-sitter build --wasm -o out\.wasm/);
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
