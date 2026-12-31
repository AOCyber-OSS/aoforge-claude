'use strict';

// map-fixtures.test.cjs (TRD 99-01) — the overlap map fixtures are what they claim to be, so a footprint test that
// fails is the footprint's fault and never a fixture's.
//
// Test list:
//   1. EDEN_BIZ_MAP (the FORMAT.md example) parses with parseYamlLite and holds its six subsystems.
//   2. Every BAD_MAPS text but duplicateKey parses as YAML; duplicateKey is refused by yaml-lite as a duplicate.
//   3. Every BAD_MAPS text carries the word its error must name.
//   4. PATHS and LINES are plain repo-relative data (no absolute path, no leading slash).
//   5. repoWithMap writes <repo>/.aoforge/footprint.yml; cleanup removes it.
//   6. wrong-owner: two repoWithMap calls give two distinct directories, neither holding the other's map.
//   7. coreFootprintAnswer is core's footprint answer built by work-ledger-fixtures, with overrides applied.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { parseYamlLite, YamlLiteError } = require('../yaml-lite.cjs');
const fx = require('../__fixtures__/overlap-map-fixtures.cjs');
const wl = require('../__fixtures__/work-ledger-fixtures.cjs');

describe('overlap map fixtures', () => {
  test('1. EDEN_BIZ_MAP parses with parseYamlLite and holds its six subsystems', () => {
    const doc = parseYamlLite(fx.EDEN_BIZ_MAP);
    assert.equal(doc.version, 1);
    assert.deepEqual(Object.keys(doc.subsystems).sort(), ['auth', 'billing', 'dashboard', 'trades', 'web', 'webhooks']);
    assert.deepEqual(Object.keys(doc.barriers).sort(), ['ci', 'contracts', 'migrations']);
    assert.deepEqual(Object.keys(doc.values).sort(), ['plan.price', 'subscription.status']);
  });

  test('2. every BAD_MAPS text but duplicateKey parses as YAML; duplicateKey is a yaml-lite duplicate', () => {
    for (const [name, bad] of Object.entries(fx.BAD_MAPS)) {
      if (name === 'duplicateKey') {
        assert.throws(() => parseYamlLite(bad.text), (err) => err instanceof YamlLiteError && /duplicate key/.test(err.message));
      } else {
        assert.doesNotThrow(() => parseYamlLite(bad.text), `${name} should parse as YAML`);
      }
    }
  });

  test('3. every BAD_MAPS text carries the word its error must name', () => {
    assert.deepEqual(Object.keys(fx.BAD_MAPS).sort(), [
      'badName', 'badPattern', 'duplicateKey', 'lookahead', 'noPaths', 'unknownKey', 'unknownSubsystemField', 'version2',
    ]);
    for (const [name, bad] of Object.entries(fx.BAD_MAPS)) {
      assert.equal(typeof bad.names, 'string', name);
      assert.ok(bad.text.includes(bad.names), `${name}: text should carry ${bad.names}`);
    }
  });

  test('4. PATHS and LINES are repo-relative data', () => {
    for (const [name, list] of Object.entries(fx.PATHS)) {
      assert.ok(Array.isArray(list) && list.length > 0, name);
      for (const p of list) assert.ok(!p.startsWith('/') && !path.isAbsolute(p), `${name}: ${p}`);
    }
    for (const [name, l] of Object.entries(fx.LINES)) {
      assert.ok(!path.isAbsolute(l.path), name);
      assert.ok(Array.isArray(l.added) && Array.isArray(l.removed), name);
    }
  });

  test('5. repoWithMap writes <repo>/.aoforge/footprint.yml and cleanup removes it', () => {
    const repo = fx.repoWithMap(fx.EDEN_BIZ_MAP);
    const file = path.join(repo, '.aoforge', 'footprint.yml');
    assert.equal(fs.readFileSync(file, 'utf8'), fx.EDEN_BIZ_MAP);
    fx.cleanup();
    assert.equal(fs.existsSync(repo), false);
  });

  test('6. wrong-owner: two repoWithMap calls give two distinct directories, neither holding the other map', () => {
    const a = fx.repoWithMap(fx.EDEN_BIZ_MAP);
    const b = fx.repoWithMap(fx.BAD_MAPS.unknownKey.text);
    try {
      assert.notEqual(a, b);
      assert.ok(!a.startsWith(b + path.sep) && !b.startsWith(a + path.sep));
      assert.equal(fs.readFileSync(path.join(a, '.aoforge', 'footprint.yml'), 'utf8'), fx.EDEN_BIZ_MAP);
      assert.equal(fs.readFileSync(path.join(b, '.aoforge', 'footprint.yml'), 'utf8'), fx.BAD_MAPS.unknownKey.text);
    } finally {
      fx.cleanup();
    }
  });

  test('7. coreFootprintAnswer is okFootprint with overrides applied', () => {
    assert.deepEqual(fx.coreFootprintAnswer(), wl.okFootprint());
    const answer = fx.coreFootprintAnswer({ footprint: { subsystems: ['billing'] }, value_map: true });
    assert.equal(answer.code, 0);
    assert.deepEqual(answer.json.footprint, wl.footprintObj({ subsystems: ['billing'] }));
    assert.equal(answer.json.value_map, true);
  });
});
