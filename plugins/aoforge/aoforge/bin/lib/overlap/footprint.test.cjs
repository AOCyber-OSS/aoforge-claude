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

const fx = require('../__fixtures__/overlap-map-fixtures.cjs');

describe('3. parseMap on the FORMAT.md example', () => {
  const r = fp.parseMap(fx.EDEN_BIZ_MAP, '.aoforge/footprint.yml');

  test('parses, with the source as given', () => {
    assert.equal(r.ok, true, r.error);
    assert.equal(r.map.source, '.aoforge/footprint.yml');
    assert.equal(r.map.topLevel, false);
  });

  test('six subsystems, sorted, long and short form', () => {
    assert.deepEqual(r.map.subsystems.map((s) => s.name), ['auth', 'billing', 'dashboard', 'trades', 'web', 'webhooks']);
    const billing = r.map.subsystems.find((s) => s.name === 'billing');
    assert.deepEqual(billing, {
      name: 'billing',
      paths: ['internal/billing/**', 'proto/billing/**'],
      writes: ['subscription.status'],
      reads: ['plan.price'],
      tests: ['./internal/billing/...'],
    });
    const trades = r.map.subsystems.find((s) => s.name === 'trades');
    assert.deepEqual(trades, { name: 'trades', paths: ['internal/trades/**', 'web/trades/**'], writes: [], reads: [], tests: [] });
  });

  test('three barrier classes, three risk classes, signals kept', () => {
    assert.deepEqual(r.map.barriers.map((b) => b.name), ['ci', 'contracts', 'migrations']);
    assert.deepEqual(r.map.barriers.find((b) => b.name === 'contracts').globs, ['proto/**', 'openapi/**', 'go.mod', 'go.sum']);
    assert.deepEqual(r.map.risk.map((b) => b.name), ['security', 'user', 'ux']);
    assert.deepEqual(r.map.signals, { writers: ['status', 'state'] });
  });

  test('values plan.price and subscription.status, compiled', () => {
    assert.deepEqual(r.map.values.map((v) => v.name), ['plan.price', 'subscription.status']);
    const price = r.map.values[0];
    assert.equal(price.write.length, 1);
    assert.equal(price.read.length, 0);
    assert.ok(price.write[0] instanceof RegExp);
    assert.ok(price.write[0].test('p.Price = 5'));
    const status = r.map.values[1];
    assert.equal(status.write.length, 2);
    assert.equal(status.read.length, 2);
    assert.ok(status.read[0].test('if sub.Status == "active" {'));
    assert.ok(!status.write[0].test('if sub.Status == "active" {'));
  });
});

describe('4. parseMap errors name the key or value at fault', () => {
  for (const [name, bad] of Object.entries(fx.BAD_MAPS)) {
    test(name, () => {
      const r = fp.parseMap(bad.text, 'x.yml');
      assert.equal(r.ok, false);
      assert.equal(r.map, undefined);
      assert.match(r.error, new RegExp(bad.names.replace(/[.]/g, '\\.')));
    });
  }

  test('an unknown key names its line', () => {
    assert.match(fp.parseMap(fx.BAD_MAPS.unknownKey.text, 'x.yml').error, /line 4/);
  });

  test('a lookahead is refused as something core cannot compile', () => {
    assert.match(fp.parseMap(fx.BAD_MAPS.lookahead.text, 'x.yml').error, /lookaround/);
  });

  test('a backreference is refused too', () => {
    const r = fp.parseMap("values:\n  plan.price: ['(a)\\1']\n", 'x.yml');
    assert.equal(r.ok, false);
    assert.match(r.error, /plan\.price.*backreference/);
  });

  test('an empty file is an error', () => {
    assert.match(fp.parseMap('', 'x.yml').error, /empty/);
    assert.match(fp.parseMap('# only a comment\n', 'x.yml').error, /empty/);
  });

  test('a top level that is not a mapping is an error', () => {
    assert.match(fp.parseMap('- billing\n', 'x.yml').error, /mapping/);
  });
});

describe('5. loadMap', () => {
  const pathMod = require('path');
  const fsMod = require('fs');
  const os = require('os');

  test('reads <repo>/.aoforge/footprint.yml when present', () => {
    const repo = fx.repoWithMap(fx.EDEN_BIZ_MAP);
    try {
      const r = fp.loadMap(repo);
      assert.equal(r.ok, true, r.error);
      assert.equal(r.map.source, '.aoforge/footprint.yml');
      assert.equal(r.map.subsystems.length, 6);
    } finally {
      fx.cleanup();
    }
  });

  test('no file means the default map', () => {
    const repo = fsMod.mkdtempSync(pathMod.join(os.tmpdir(), 'overlap-nomap-'));
    try {
      const r = fp.loadMap(repo);
      assert.equal(r.ok, true);
      assert.equal(r.map.source, 'default');
    } finally {
      fsMod.rmSync(repo, { recursive: true, force: true });
    }
  });

  test('an explicit mapPath wins over the repo map', () => {
    const repo = fx.repoWithMap(fx.BAD_MAPS.unknownKey.text);
    const other = fx.repoWithMap(fx.EDEN_BIZ_MAP);
    try {
      const mapPath = pathMod.join(other, '.aoforge', 'footprint.yml');
      const r = fp.loadMap(repo, { mapPath });
      assert.equal(r.ok, true, r.error);
      assert.equal(r.map.source, mapPath);
    } finally {
      fx.cleanup();
    }
  });

  test('a present file that does not parse is {ok: false}, never the default', () => {
    const repo = fx.repoWithMap(fx.BAD_MAPS.version2.text);
    try {
      const r = fp.loadMap(repo);
      assert.equal(r.ok, false);
      assert.match(r.error, /^\.aoforge\/footprint\.yml: .*version 2/);
    } finally {
      fx.cleanup();
    }
  });

  test('reads through an injected fs', () => {
    const seen = [];
    const fakeFs = {
      existsSync: (f) => { seen.push(f); return true; },
      readFileSync: () => fx.EDEN_BIZ_MAP,
    };
    const r = fp.loadMap('/nowhere/repo', { fs: fakeFs });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(seen, [pathMod.join('/nowhere/repo', '.aoforge', 'footprint.yml')]);
  });
});

const exampleMap = () => fp.parseMap(fx.EDEN_BIZ_MAP, '.aoforge/footprint.yml').map;

describe('6. compute with the example map', () => {
  test('billing paths: subsystem billing, its declared writes and reads, risk user', () => {
    const f = fp.compute(exampleMap(), { repo: 'AOCyberAI/eden-biz', paths: fx.PATHS.billing });
    assert.deepEqual(f.subsystems, ['billing']);
    assert.deepEqual(f.writes, ['subscription.status']);
    assert.deepEqual(f.reads, ['plan.price']);
    assert.deepEqual(f.risk, ['user']);
    assert.deepEqual(f.barriers, []);
    assert.equal(f.map, '.aoforge/footprint.yml');
    assert.equal(f.value_map, true);
    assert.equal(f.engine, 'plugin');
    assert.equal(f.repo, 'AOCyberAI/eden-biz');
  });

  test('a dashboard path reads subscription.status', () => {
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: fx.PATHS.dashboard });
    assert.deepEqual(f.subsystems, ['dashboard']);
    assert.deepEqual(f.reads, ['subscription.status']);
    assert.deepEqual(f.writes, []);
  });

  test('a root file and web/trades/x: trades and web, risk ux', () => {
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: [...fx.PATHS.rootFile, ...fx.PATHS.trades] });
    assert.deepEqual(f.subsystems, ['trades', 'web']);
    assert.deepEqual(f.risk, ['ux']);
    assert.deepEqual(f.files, ['README.md', 'web/trades/x.tsx']);
    assert.deepEqual(f.size, { files: 2 });
  });

  test('the default map has no value map', () => {
    assert.equal(fp.compute(fp.defaultMap(), { repo: 'o/r', paths: fx.PATHS.billing }).value_map, false);
  });
});

describe('7. compute with lines', () => {
  test('an added sub.Status = StatusCanceled in webhooks adds the write', () => {
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: fx.PATHS.webhooks, lines: [fx.LINES.statusWrite] });
    assert.deepEqual(f.subsystems, ['webhooks']);
    assert.deepEqual(f.writes, ['subscription.status']);
    assert.deepEqual(f.reads, []);
  });

  test('an added comparison adds a read, not a write', () => {
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: fx.PATHS.webhooks, lines: [fx.LINES.statusRead] });
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.reads, ['subscription.status']);
  });

  test('a removed line adds nothing', () => {
    const removed = { path: 'internal/webhooks/stripe.go', added: [], removed: ['  sub.Status = StatusCanceled'] };
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: fx.PATHS.webhooks, lines: [removed] });
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.reads, []);
  });
});

describe('8. compute output', () => {
  test('an empty path list gives empty arrays, never null', () => {
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths: [] });
    for (const k of ['subsystems', 'barriers', 'risk', 'writes', 'reads', 'files']) {
      assert.ok(Array.isArray(f[k]), k);
      assert.equal(f[k].length, 0, k);
    }
    const none = fp.compute(exampleMap(), {});
    for (const k of ['subsystems', 'barriers', 'risk', 'writes', 'reads', 'files']) assert.deepEqual(none[k], [], k);
    assert.equal(none.repo, null);
  });

  test('lists are sorted by bytes and deduplicated', () => {
    const paths = ['web/b.tsx', 'internal/billing/sub.go', 'web/b.tsx', 'internal/auth/x.go', 'Z.md'];
    const f = fp.compute(exampleMap(), { repo: 'o/r', paths });
    assert.deepEqual(f.files, ['Z.md', 'internal/auth/x.go', 'internal/billing/sub.go', 'web/b.tsx']);
    assert.deepEqual(f.subsystems, ['auth', 'billing', 'web']);
    assert.deepEqual(f.risk, ['security', 'user', 'ux']);
  });
});

describe('9. compare', () => {
  const at = (repo, paths, lines) => fp.compute(exampleMap(), { repo, paths, lines });

  test('a billing change and a dashboard claim share subscription.status with no file in common', () => {
    const o = fp.compare(at('o/r', fx.PATHS.billing), at('o/r', fx.PATHS.dashboard));
    assert.deepEqual(o, { subsystems: [], values: ['subscription.status'], barriers: [], files: [], overlap: true });
  });

  test('two readers do not overlap', () => {
    const dashboard = at('o/r', fx.PATHS.dashboard);
    const webhooksReader = at('o/r', fx.PATHS.webhooks, [fx.LINES.statusRead]);
    assert.deepEqual(webhooksReader.reads, ['subscription.status']);
    assert.deepEqual(fp.compare(dashboard, webhooksReader), { subsystems: [], values: [], barriers: [], files: [], overlap: false });
  });

  test('two writers overlap on the value', () => {
    const o = fp.compare(at('o/r', fx.PATHS.billing), at('o/r', fx.PATHS.webhooks, [fx.LINES.statusWrite]));
    assert.deepEqual(o.values, ['subscription.status']);
    assert.equal(o.overlap, true);
  });

  test('a migration in both shares the migrations barrier', () => {
    const o = fp.compare(at('o/r', ['migrations/0042_a.sql']), at('o/r', ['migrations/0043_b.sql']));
    assert.deepEqual(o.barriers, ['migrations']);
    assert.deepEqual(o.files, []);
    assert.equal(o.overlap, true);
  });

  test('shared exact paths appear in files and count as an overlap on their own', () => {
    const a = fp.compute(fp.defaultMap(), { repo: 'o/r', paths: ['README.md', 'x.txt'] });
    const b = fp.compute(fp.defaultMap(), { repo: 'o/r', paths: ['README.md'] });
    assert.deepEqual(fp.compare(a, b), { subsystems: [], values: [], barriers: [], files: ['README.md'], overlap: true });
  });

  test('shared subsystems are listed', () => {
    const o = fp.compare(at('o/r', ['web/trades/a.tsx']), at('o/r', ['web/home.tsx']));
    assert.deepEqual(o.subsystems, ['web']);
    assert.equal(o.overlap, true);
  });

  test('compare is symmetric', () => {
    const pairs = [
      [at('o/r', fx.PATHS.billing), at('o/r', fx.PATHS.dashboard)],
      [at('o/r', fx.PATHS.billing), at('o/r', fx.PATHS.webhooks, [fx.LINES.statusWrite])],
      [at('o/r', ['migrations/1.sql', 'web/a.tsx']), at('o/r', ['migrations/2.sql', 'web/trades/b.tsx'])],
    ];
    for (const [a, b] of pairs) assert.deepEqual(fp.compare(a, b), fp.compare(b, a));
  });
});

describe('10. wrong-owner', () => {
  test('wrong-owner: two repos touching billing and the same path share no subsystem, file or value', () => {
    const a = fp.compute(exampleMap(), { repo: 'AOCyberAI/eden-biz', paths: fx.PATHS.billing });
    const b = fp.compute(exampleMap(), { repo: 'AOCyberAI/aodex', paths: [...fx.PATHS.billing, ...fx.PATHS.dashboard] });
    assert.deepEqual(fp.compare(a, b), { subsystems: [], values: [], barriers: [], files: [], overlap: false });
    assert.deepEqual(fp.compare(b, a), { subsystems: [], values: [], barriers: [], files: [], overlap: false });
  });

  test('wrong-owner: repo names compare case-insensitively, as GitHub slugs do', () => {
    const a = fp.compute(exampleMap(), { repo: 'AOCyberAI/Eden-Biz', paths: fx.PATHS.billing });
    const b = fp.compute(exampleMap(), { repo: 'aocyberai/eden-biz', paths: fx.PATHS.billing });
    assert.equal(fp.compare(a, b).overlap, true);
  });

  test('wrong-owner: computing B leaves A and the map unchanged (no shared mutable state)', () => {
    const map = exampleMap();
    const a = fp.compute(map, { repo: 'o/a', paths: fx.PATHS.billing });
    const before = JSON.stringify(a);
    const mapBefore = JSON.stringify(map);
    const b = fp.compute(map, { repo: 'o/b', paths: [...fx.PATHS.dashboard, ...fx.PATHS.trades] });
    b.subsystems.push('mutated');
    b.files.push('mutated');
    assert.equal(JSON.stringify(a), before);
    assert.equal(JSON.stringify(map), mapBefore);
    assert.deepEqual(fp.compute(map, { repo: 'o/a', paths: fx.PATHS.billing }), a);
  });
});

// 11. (TRD 99-05, shared with 99-08) intentFootprint: the footprint of named subsystems, with no files.
describe('11. intentFootprint', () => {
  test('named subsystems with their declared writes and reads, no files, no barriers; undeclared names listed', () => {
    const { footprint, unknown } = fp.intentFootprint(exampleMap(), { repo: 'o/a', subsystems: ['dashboard', 'billing', 'nope', 'billing'] });
    assert.deepEqual(footprint.subsystems, ['billing', 'dashboard']);
    assert.deepEqual(footprint.writes, ['subscription.status']);
    assert.deepEqual(footprint.reads, ['plan.price', 'subscription.status']);
    assert.deepEqual([footprint.files, footprint.barriers, footprint.risk], [[], [], []]);
    assert.equal(footprint.intent, true);
    assert.equal(footprint.repo, 'o/a');
    assert.deepEqual(unknown, ['nope']);
  });

  test('under the default map a name is a top-level directory, taken as given', () => {
    const { footprint, unknown } = fp.intentFootprint(fp.defaultMap(), { repo: 'o/a', subsystems: ['web'] });
    assert.deepEqual(footprint.subsystems, ['web']);
    assert.deepEqual(unknown, []);
  });

  test('wrong-owner: an intent footprint never overlaps another repo', () => {
    const a = fp.intentFootprint(exampleMap(), { repo: 'o/a', subsystems: ['billing'] }).footprint;
    const b = fp.compute(exampleMap(), { repo: 'o/b', paths: fx.PATHS.billing });
    assert.equal(fp.compare(a, b).overlap, false);
    const c = fp.compute(exampleMap(), { repo: 'o/a', paths: fx.PATHS.dashboard });
    assert.deepEqual(fp.compare(a, c).values, ['subscription.status']);
  });
});
