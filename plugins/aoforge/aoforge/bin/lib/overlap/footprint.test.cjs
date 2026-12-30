'use strict';

// footprint.test.cjs (TRD 99-01) — the core ledger's footprint rules (AOCyberAI/aoforge workledger/footprint,
// FORMAT.md) ported to the plugin: globs, the default map, footprint.yml, compute and compare.
//
// Test list (in this order):
//    1. match: `**` segments, `*` and `?` inside one segment, literal globs.
//    2. defaultMap: top-level subsystems, a root file in none, the ci / contracts / migrations barriers.
//    3. parseMap on the FORMAT.md example: six subsystems, three barriers, three risk classes, two values, source.
//    4. parseMap errors: each names the key or value at fault.
//    5. loadMap: the repo's map, else the default; an explicit mapPath wins; a bad file is {ok: false}.
//    6. compute with the example map: subsystems, declared writes and reads.
//    7. compute with lines: an added write line adds a write; an added comparison adds a read only.
//    8. compute output: sorted, deduplicated arrays, never null, for an empty path list too.
//    9. compare: data values without a shared file, two readers, a shared barrier, shared files, symmetry.
//   10. wrong-owner: two repos never share a subsystem, file or value; computing one leaves the other unchanged.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const fp = require('./footprint.cjs');

describe('1. match', () => {
  for (const [glob, p, want] of [
    ['internal/**', 'internal/x.go', true],
    ['internal/**', 'internal/a/b.go', true],
    ['internal/**', 'internalx/a.go', false],
    ['**/migrations/**', 'migrations/1.sql', true],
    ['**/migrations/**', 'db/migrations/1.sql', true],
    ['**/migrations/**', 'db/migration/1.sql', false],
    ['*.go', 'a.go', true],
    ['*.go', 'a/b.go', false],
    ['**/*.proto', 'api/v1.proto', true],
    ['go.mod', 'go.mod', true],
    ['go.mod', 'a/go.mod', false],
    ['go.mod', 'go.modx', false],
    ['v?.go', 'v1.go', true],
    ['v?.go', 'v12.go', false],
    ['a*b*c', 'axxbyyc', true],
    ['a*b*c', 'axxbyy', false],
  ]) {
    test(`${glob} ${want ? 'matches' : 'does not match'} ${p}`, () => {
      assert.equal(fp.match(glob, p), want);
    });
  }
});

describe('2. defaultMap', () => {
  const map = fp.defaultMap();
  const barriersOf = (p) => fp.compute(map, { repo: 'o/r', paths: [p] }).barriers;

  test('is the default source, top-level, with no risk or values', () => {
    assert.equal(map.source, 'default');
    assert.equal(map.topLevel, true);
    assert.deepEqual(map.subsystems, []);
    assert.deepEqual(map.risk, []);
    assert.deepEqual(map.values, []);
    assert.deepEqual(map.barriers.map((b) => b.name), ['ci', 'contracts', 'migrations']);
  });

  test('a path is in its top-level directory; a root file is in none', () => {
    assert.deepEqual(fp.subsystemsOf(map, 'internal/billing/x.go'), ['internal']);
    assert.deepEqual(fp.subsystemsOf(map, 'README.md'), []);
  });

  test('migrations, ci and contracts are barriers', () => {
    assert.deepEqual(barriersOf('db/migrations/2_x.sql'), ['migrations']);
    assert.deepEqual(barriersOf('.github/workflows/ci.yml'), ['ci']);
    assert.deepEqual(barriersOf('api/v1.proto'), ['contracts']);
    assert.deepEqual(barriersOf('go.sum'), ['contracts']);
    assert.deepEqual(barriersOf('internal/billing/x.go'), []);
  });
});
