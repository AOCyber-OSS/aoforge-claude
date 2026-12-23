'use strict';
// TRD 84-05 (FND-06) — the vendored tree-sitter directory guard.
//
// bin/vendor/tree-sitter/ carries web-tree-sitter and grammar WASMs inside the runtime mirror, because neither
// the mirror nor CI has node_modules (docs/PROPOSAL-pr-review.md §6.4, §16: vendored, not a dependency). This
// fails CI when a vendored file is unlisted, missing or altered (verifyVendor recomputes every sha256), when the
// runtime is not the pinned web-tree-sitter, when package.json grows a dependency, or when a node_modules path
// appears under bin/vendor/. Re-vendor with scripts/vendor-tree-sitter.cjs; never edit a vendored byte.
//
//   8. verifyVendor(VENDOR_DIR) is [] against the committed directory.
//   9. The runtime entries come from npm:web-tree-sitter@0.27.1.
//  10. package.json has exactly one dependency (node-pty) and no other dependency section.
//  11. No path under bin/vendor/ contains node_modules.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { VENDOR_DIR, readVendor, verifyVendor } = require('./vendor.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const IS_AOFORGE_CHECKOUT = fs.existsSync(path.join(REPO_ROOT, 'README.md'));
const BIN_VENDOR = path.join(__dirname, '..', '..', 'vendor');
const RUNTIME_SOURCE = 'npm:web-tree-sitter@0.27.1';
const RUNTIME_FILES = { 'web-tree-sitter.cjs': 'package/web-tree-sitter.cjs', 'web-tree-sitter.wasm': 'package/web-tree-sitter.wasm' };
const DEPENDENCY_SECTIONS = ['devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'];

/** Every path (files and directories) under `dir`, relative to it. */
function walkAll(dir, prefix = '') {
  const out = [];
  for (const ent of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    out.push(rel);
    if (ent.isDirectory()) out.push(...walkAll(dir, rel));
  }
  return out;
}

describe('vendor.repo.test.cjs', { skip: IS_AOFORGE_CHECKOUT ? false : 'not an AOForge source checkout' }, () => {
  test('8: the committed vendor directory verifies clean', () => {
    assert.ok(fs.existsSync(path.join(VENDOR_DIR, 'VENDOR.json')), `${VENDOR_DIR}/VENDOR.json exists`);
    assert.deepEqual(verifyVendor(VENDOR_DIR), [], 're-vendor with scripts/vendor-tree-sitter.cjs; never edit a vendored byte');
  });

  test('9: the runtime entries are the pinned web-tree-sitter pair', () => {
    const { files } = readVendor(VENDOR_DIR);
    const runtime = Object.keys(files).filter((rel) => files[rel].role === 'runtime').sort();
    assert.deepEqual(runtime, Object.keys(RUNTIME_FILES).sort());
    for (const rel of runtime) {
      assert.equal(files[rel].source, RUNTIME_SOURCE, `${rel} source`);
      assert.equal(files[rel].from, RUNTIME_FILES[rel], `${rel} path inside the tarball`);
      assert.match(files[rel].integrity, /^sha512-[A-Za-z0-9+/]+=*$/, `${rel} tarball integrity`);
    }
  });

  test('10: package.json still has exactly one dependency and no other dependency section', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.deepEqual(pkg.dependencies, { 'node-pty': '1.1.0' });
    for (const key of DEPENDENCY_SECTIONS) assert.ok(!(key in pkg), `package.json has no ${key}`);
  });

  test('11: no path under bin/vendor/ contains node_modules', () => {
    const all = walkAll(BIN_VENDOR);
    assert.ok(all.length > 0, 'bin/vendor/ is not empty');
    assert.deepEqual(all.filter((rel) => rel.includes('node_modules')), []);
  });

  test('the guard covers what it claims: a runtime pair, grammars with extensions, licences', () => {
    const { files } = readVendor(VENDOR_DIR);
    const roles = Object.values(files).map((e) => e.role);
    assert.ok(roles.filter((r) => r === 'grammar').length >= 5, 'at least the five official grammars');
    assert.ok(roles.includes('license'), 'licence files are listed');
    assert.ok(roles.includes('query'), 'tags queries are listed');
    for (const [rel, e] of Object.entries(files)) {
      if (e.role === 'grammar') assert.ok(e.extensions.length > 0, `${rel} claims extensions`);
    }
  });
});
