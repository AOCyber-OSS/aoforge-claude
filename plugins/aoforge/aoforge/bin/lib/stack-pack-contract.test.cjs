'use strict';

// Pack contract 2 compatibility matrix (objective 84, TRD 84-02, FND-04).
//
//   new core x contract-1 pack    keeps loading unchanged (both shipped packs, a maximal contract-1 manifest)
//   new core x contract-2 pack    impact, standup, ui.targets|replay|explore validate and the pack is enabled
//   new core x contract-1 pack declaring a contract-2 key    one issue per key, never enabled
//   new core x contract-3 pack    one issue only, naming the contract and the supported list
//   released core (3.1.1) x contract-2 pack    refused with its own contract issue; contract 1 still accepted
//
// The released core is a frozen fixture (__fixtures__/contract-1-core.cjs), byte-checked against the tag.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const packs = require('./stack-packs.cjs');
const { mirrorPack } = require('./pack-mirror.cjs');
const { packRoots } = require('./__fixtures__/stack-pack-env.cjs');
const { contract1Manifest, maximalContract1Manifest, contract2Manifest } = require('./__fixtures__/pack-manifests.cjs');
const { validateManifestV1 } = require('./__fixtures__/contract-1-core.cjs');

const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..', '..');
const RELEASE_TAG = 'aoforge--v3.1.1';
const SCHEMA_REL = 'plugins/aoforge/aoforge/schemas/stack-pack.schema.json';
const FIXTURE_SCHEMA = path.join(__dirname, '__fixtures__', 'stack-pack.contract-1.schema.json');

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A pack tree on disk holding exactly `manifest`; returns its root. */
function writePack(manifest) {
  const root = tmp('contract-pack-');
  fs.writeFileSync(path.join(root, 'aoforge-stack.json'), JSON.stringify(manifest, null, 2));
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: manifest.plugin, version: '1.0.0' }));
  return root;
}

function withStacksDir(dir, fn) {
  const prev = process.env.AOFORGE_STACKS_DIR;
  process.env.AOFORGE_STACKS_DIR = dir;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.AOFORGE_STACKS_DIR; else process.env.AOFORGE_STACKS_DIR = prev;
  }
}

/** Mirror each manifest into one fresh stacks dir and discover them. Returns { name: pack }. */
function discoverMirrored(manifests) {
  const stacks = tmp('contract-stacks-');
  for (const m of manifests) mirrorPack({ packRoot: writePack(m), stacksDir: stacks });
  const found = withStacksDir(stacks, () => packs.discoverPacks({ userHome: tmp('contract-home-') }));
  return Object.fromEntries(found.map((p) => [p.name, p]));
}

describe('new core', () => {
  test('1. both shipped packs (contract 1) validate with no issues', () => {
    const roots = packRoots();
    assert.ok(roots.length >= 2, 'the repo ships at least the flutter and web packs');
    for (const root of roots) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'aoforge-stack.json'), 'utf8'));
      assert.equal(manifest.contract, 1, `${path.basename(root)} stays on contract 1`);
      assert.deepEqual(packs.validateManifest(manifest), [], path.basename(root));
    }
  });

  test('2. a maximal contract-1 manifest validates with no issues', () => {
    assert.deepEqual(packs.validateManifest(maximalContract1Manifest()), []);
  });

  test('3. a contract-2 manifest validates; ui.targets[].runner is a string or an array of strings', () => {
    assert.deepEqual(packs.validateManifest(contract2Manifest()), []);

    const asString = contract2Manifest();
    asString.ui.targets[0].runner = 'aoforge-review';
    assert.deepEqual(packs.validateManifest(asString), []);

    const asArray = contract2Manifest();
    asArray.ui.targets[0].runner = ['aoforge-review', 'large'];
    assert.deepEqual(packs.validateManifest(asArray), []);

    const withPlatform = contract2Manifest();
    withPlatform.ui.targets[0].platform = 'demo-os';
    assert.deepEqual(packs.validateManifest(withPlatform), []);
  });

  test('3b. CONTRACT_VERSIONS is [1, 2] and CONTRACT_2_KEYS names the five keys', () => {
    assert.deepEqual([...packs.CONTRACT_VERSIONS], [1, 2]);
    assert.deepEqual([...packs.CONTRACT_2_KEYS], ['impact', 'standup', 'ui.targets', 'ui.replay', 'ui.explore']);
  });

  const KEY_DECLARATIONS = {
    impact: () => contract1Manifest({ impact: contract2Manifest().impact }),
    standup: () => contract1Manifest({ standup: contract2Manifest().standup }),
    'ui.targets': () => contract1Manifest({ ui: { targets: contract2Manifest().ui.targets } }),
    'ui.replay': () => contract1Manifest({ ui: { replay: contract2Manifest().ui.replay } }),
    'ui.explore': () => contract1Manifest({ ui: { explore: contract2Manifest().ui.explore } }),
  };

  for (const [key, build] of Object.entries(KEY_DECLARATIONS)) {
    test(`4. a contract-1 manifest declaring ${key} gets exactly one issue`, () => {
      assert.deepEqual(packs.validateManifest(build()), [`${key} requires contract 2 (this pack declares contract 1)`]);
    });
  }

  test('4b. a contract-1 manifest declaring all five keys gets one issue per key, in key order', () => {
    const m = contract1Manifest({
      impact: contract2Manifest().impact,
      standup: contract2Manifest().standup,
      ui: { targets: contract2Manifest().ui.targets, replay: contract2Manifest().ui.replay, explore: contract2Manifest().ui.explore },
    });
    assert.deepEqual(packs.validateManifest(m), [...packs.CONTRACT_2_KEYS].map((k) => `${k} requires contract 2 (this pack declares contract 1)`));
  });

  test('4c. a contract-1 manifest with other ui keys only is still clean', () => {
    assert.deepEqual(packs.validateManifest(contract1Manifest({ ui: { metrics_paths: ['src'], pattern_catalogue: null } })), []);
  });

  test('5. an unsupported contract (3) gets one issue only, with no schema noise', () => {
    const issues = packs.validateManifest({ ...contract1Manifest(), contract: 3, bogus: 1 });
    assert.equal(issues.length, 1, issues.join('\n'));
    assert.match(issues[0], /^contract 3 is not supported \(core supports 1, 2\)/);
  });

  test('5b. a contract-3 manifest that declares the contract-2 keys still gets that one issue only', () => {
    const issues = packs.validateManifest(contract2Manifest({ contract: 3 }));
    assert.equal(issues.length, 1, issues.join('\n'));
    assert.match(issues[0], /^contract 3 is not supported \(core supports 1, 2\)/);
  });

  describe('6. shape errors on contract 2', () => {
    // Each mutation yields exactly one issue, on the path that was broken.
    const CASES = [
      ['impact without command', (m) => { delete m.impact.command; }, 'impact.command'],
      ['impact.result_schema 2', (m) => { m.impact.result_schema = 2; }, 'impact.result_schema'],
      ['impact with an unknown key', (m) => { m.impact.bogus = true; }, 'impact.bogus'],
      ['standup.timeout_s 0', (m) => { m.standup.timeout_s = 0; }, 'standup.timeout_s'],
      ['standup.timeout_s not an integer', (m) => { m.standup.timeout_s = 1.5; }, 'standup.timeout_s'],
      ['target id "UI Web"', (m) => { m.ui.targets[0].id = 'UI Web'; }, 'ui.targets[0].id'],
      ['target with an extra key', (m) => { m.ui.targets[0].bogus = 1; }, 'ui.targets[0].bogus'],
      ['target without a driver', (m) => { delete m.ui.targets[0].driver; }, 'ui.targets[0].driver'],
      ['target runner 5', (m) => { m.ui.targets[0].runner = 5; }, 'ui.targets[0].runner'],
      ['target runner an empty string', (m) => { m.ui.targets[0].runner = ''; }, 'ui.targets[0].runner'],
      ['ui.replay as a string, not argv', (m) => { m.ui.replay = 'node x'; }, 'ui.replay'],
      ['ui.explore as a string, not argv', (m) => { m.ui.explore = 'node x'; }, 'ui.explore'],
    ];
    for (const [label, mutate, at] of CASES) {
      test(label, () => {
        const m = contract2Manifest();
        mutate(m);
        const issues = packs.validateManifest(m);
        assert.equal(issues.length, 1, issues.join('\n'));
        assert.ok(issues[0].startsWith(`${at}:`), `expected an issue at ${at}, got: ${issues[0]}`);
      });
    }
  });
});

describe('released contract-1 core (3.1.1)', () => {
  test('7. refuses a contract-2 manifest with its contract issue', () => {
    const issues = validateManifestV1(contract2Manifest());
    assert.ok(issues.includes('contract 2 is not supported (core supports 1)'), issues.join('\n'));
  });

  test('8. still accepts contract-1 manifests, minimal and maximal', () => {
    assert.deepEqual(validateManifestV1(contract1Manifest()), []);
    assert.deepEqual(validateManifestV1(maximalContract1Manifest()), []);
  });

  test('8b. still accepts both shipped packs', () => {
    for (const root of packRoots()) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'aoforge-stack.json'), 'utf8'));
      assert.deepEqual(validateManifestV1(manifest), [], path.basename(root));
    }
  });

  test('9. the frozen schema fixture is byte-identical to the release tag', (t) => {
    const r = spawnSync('git', ['show', `${RELEASE_TAG}:${SCHEMA_REL}`], { cwd: REPO_ROOT, encoding: 'buffer' });
    if (r.error || r.status !== 0) {
      t.skip(`tag ${RELEASE_TAG} not reachable from ${REPO_ROOT}; fetch it with: git fetch origin tag ${RELEASE_TAG} --no-tags`);
      return;
    }
    assert.ok(Buffer.compare(r.stdout, fs.readFileSync(FIXTURE_SCHEMA)) === 0, 'stack-pack.contract-1.schema.json differs from the tag');
  });
});

describe('discovery across contracts', () => {
  test('10. a contract-2 pack is enabled; a contract-3 pack and a contract-1 pack declaring impact are not', () => {
    const found = discoverMirrored([
      contract2Manifest({ name: 'two', plugin: 'aoforge-stack-two' }),
      contract2Manifest({ name: 'three', plugin: 'aoforge-stack-three', contract: 3 }),
      contract1Manifest({ name: 'one-impact', plugin: 'aoforge-stack-one-impact', impact: contract2Manifest().impact }),
      contract1Manifest({ name: 'one', plugin: 'aoforge-stack-one' }),
    ]);

    assert.equal(found.two.enabled, true);
    assert.deepEqual(found.two.issues, []);

    assert.equal(found.three.enabled, false);
    assert.equal(found.three.issues.length, 1, found.three.issues.join('\n'));
    assert.match(found.three.issues[0], /^contract 3 is not supported \(core supports 1, 2\)/);

    assert.equal(found['one-impact'].enabled, false);
    assert.deepEqual(found['one-impact'].issues, ['impact requires contract 2 (this pack declares contract 1)']);

    assert.equal(found.one.enabled, true);
    assert.deepEqual(found.one.issues, []);
  });
});
