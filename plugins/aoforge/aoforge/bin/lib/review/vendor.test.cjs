'use strict';

// Test list (TRD 84-05 task 1, FND-06): the integrity rules of the vendored tree-sitter directory.
//
//   1. contentName is the first 16 hex digits of the sha256, then the extension.
//   2. A consistent directory verifies clean.
//   3. An unlisted file, a listed file that is missing, a one-byte change, and a content-named file whose name
//      is not its hash prefix: one problem each, naming the path.
//   4. A grammar without `language` or `extensions`, or two grammars claiming one extension: a problem.
//   5. An entry without `source` or `license_file`, or a `license_file` that is not listed: a problem.
//   6. localPathHits flags /Users/<seg> and /home/<seg> except the example and Shared segments; verifyVendor
//      applies it to `built: true` entries and to VENDOR.json's own text, never to npm entries.
//
// The fixtures are hand-built: small byte buffers under content-addressed names (computed here with crypto, not
// with the module under test) and a matching VENDOR.json.

const { after, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { VENDOR_DIR, sha256, contentName, readVendor, verifyVendor, localPathHits } = require('./vendor.cjs');

// ─── fixture builders ────────────────────────────────────────────────────────────

const hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const named = (dir, buf, ext) => `${dir}/${hex(buf).slice(0, 16)}.${ext}`;

/** An entry taken from a pinned npm tarball. `@id` values name another fixture file. */
function npmEntry(over = {}) {
  return {
    source: 'npm:pkg-a@1.0.0',
    integrity: 'sha512-AAAA',
    from: 'package/file',
    license: 'MIT',
    license_file: '@lic',
    ...over,
  };
}

/** An entry built locally rather than taken from a tarball (84-06's self-built grammar is the first). */
function builtEntry(over = {}) {
  return {
    source: 'built:pkg-b@2.0.0',
    built: true,
    build: { tool: 'builder@1.0.0', command: 'builder build --wasm' },
    license: 'MIT',
    license_file: '@lic',
    ...over,
  };
}

/** A consistent set: a licence, a runtime pair, two grammars (one with a tags query) and the query. */
function defaultFiles() {
  return {
    lic: { dir: 'licenses', ext: 'txt', bytes: 'licence-a', entry: npmEntry({ role: 'license', from: 'package/LICENSE' }) },
    rtjs: { rel: 'runtime.cjs', bytes: 'runtime-js', entry: npmEntry({ role: 'runtime' }) },
    rtwasm: { rel: 'runtime.wasm', bytes: 'runtime-wasm', entry: npmEntry({ role: 'runtime' }) },
    qa: { dir: 'queries', ext: 'scm', bytes: 'query-a', entry: npmEntry({ role: 'query' }) },
    ga: {
      dir: 'grammars',
      ext: 'wasm',
      bytes: 'grammar-a',
      entry: npmEntry({ role: 'grammar', language: 'alpha', extensions: ['.a'], tags: '@qa' }),
    },
    gb: {
      dir: 'grammars',
      ext: 'wasm',
      bytes: 'grammar-b',
      entry: npmEntry({ role: 'grammar', language: 'beta', extensions: ['.b', '.bb'], tags: null }),
    },
  };
}

/**
 * Write `files` (id -> { rel? | dir+ext, bytes, entry }) into a fresh temp dir with a matching VENDOR.json.
 * `vendor(manifest)` may edit the manifest before it is written. Returns { dir, rel: id -> rel path, manifest }.
 */
const made = [];
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function makeVendorDir({ files = defaultFiles(), vendor } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-test-'));
  made.push(dir);
  const rel = {};
  for (const [id, f] of Object.entries(files)) {
    const buf = Buffer.from(f.bytes);
    rel[id] = f.rel || named(f.dir, buf, f.ext);
  }
  const resolve = (v) => (typeof v === 'string' && v.startsWith('@') ? rel[v.slice(1)] : v);
  const manifest = { schema: 1, about: 'fixture', files: {} };
  for (const [id, f] of Object.entries(files)) {
    const buf = Buffer.from(f.bytes);
    const abs = path.join(dir, rel[id]);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    const entry = { sha256: hex(buf) };
    for (const [k, v] of Object.entries(f.entry)) entry[k] = resolve(v);
    manifest.files[rel[id]] = entry;
  }
  if (vendor) vendor(manifest);
  fs.writeFileSync(path.join(dir, 'VENDOR.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir, rel, manifest };
}

/** The one problem verifyVendor reports, asserting there is exactly one and that it names `needle`. */
function oneProblem(dir, needle) {
  const problems = verifyVendor(dir);
  assert.equal(problems.length, 1, `expected one problem, got:\n${problems.join('\n')}`);
  assert.ok(problems[0].includes(needle), `the problem names ${needle}: ${problems[0]}`);
  return problems[0];
}

// ─── tests ───────────────────────────────────────────────────────────────────────

describe('vendor.cjs', () => {
  test('1: contentName is the first 16 hex of the sha256 plus the extension', () => {
    assert.equal(contentName(Buffer.from('abc'), 'wasm'), 'ba7816bf8f01cfea.wasm');
    assert.equal(sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(contentName(Buffer.from('abc'), '.scm'), 'ba7816bf8f01cfea.scm', 'a leading dot is not doubled');
  });

  test('2: a consistent directory verifies clean, and readVendor returns its manifest', () => {
    const { dir, manifest } = makeVendorDir();
    assert.deepEqual(verifyVendor(dir), []);
    assert.deepEqual(readVendor(dir), manifest);
    assert.equal(path.basename(VENDOR_DIR), 'tree-sitter');
    assert.equal(path.basename(path.dirname(VENDOR_DIR)), 'vendor');
  });

  test('3a: an unlisted file is one problem naming it', () => {
    const { dir } = makeVendorDir();
    const extra = named('grammars', Buffer.from('stray'), 'wasm');
    fs.writeFileSync(path.join(dir, extra), 'stray');
    oneProblem(dir, extra);
  });

  test('3b: a listed file that is missing is one problem naming it', () => {
    const { dir, rel } = makeVendorDir();
    fs.rmSync(path.join(dir, rel.gb));
    oneProblem(dir, rel.gb);
  });

  test('3c: a one-byte change is one problem naming the file', () => {
    const { dir, rel } = makeVendorDir();
    fs.writeFileSync(path.join(dir, rel.ga), 'grammar-A');
    oneProblem(dir, rel.ga);
    const { dir: dir2, rel: rel2 } = makeVendorDir();
    fs.writeFileSync(path.join(dir2, rel2.rtjs), 'runtime-jS');
    oneProblem(dir2, rel2.rtjs);
  });

  test('3d: a content-named file whose name is not its hash prefix is one problem naming it', () => {
    const files = defaultFiles();
    files.gb.rel = 'grammars/0000000000000000.wasm';
    const { dir } = makeVendorDir({ files });
    oneProblem(dir, 'grammars/0000000000000000.wasm');
  });

  test('4: a grammar without language or extensions, or one extension claimed twice, is a problem', () => {
    const noLang = makeVendorDir({ vendor: (m) => delete m.files[Object.keys(m.files).find((k) => m.files[k].language === 'beta')].language });
    assert.match(oneProblem(noLang.dir, noLang.rel.gb), /language/);

    const noExt = makeVendorDir({ vendor: (m) => { m.files[Object.keys(m.files).find((k) => m.files[k].language === 'alpha')].extensions = []; } });
    assert.match(oneProblem(noExt.dir, noExt.rel.ga), /extensions/);

    const files = defaultFiles();
    files.ga.entry.extensions = ['.js'];
    files.gb.entry.extensions = ['.js', '.jsx'];
    const twice = makeVendorDir({ files });
    assert.match(oneProblem(twice.dir, '.js'), /claimed/);

    const badLang = defaultFiles();
    badLang.ga.entry.language = 'Alpha Lang';
    assert.match(oneProblem(makeVendorDir({ files: badLang }).dir, 'Alpha Lang'), /language/);
  });

  test('5: an entry without source or license_file, or an unlisted license_file, is a problem', () => {
    const noSource = defaultFiles();
    delete noSource.qa.entry.source;
    const a = makeVendorDir({ files: noSource });
    assert.match(oneProblem(a.dir, a.rel.qa), /source/);

    const noLicenseFile = defaultFiles();
    delete noLicenseFile.rtwasm.entry.license_file;
    const b = makeVendorDir({ files: noLicenseFile });
    assert.match(oneProblem(b.dir, b.rel.rtwasm), /license_file/);

    const unlisted = defaultFiles();
    unlisted.rtjs.entry.license_file = 'licenses/ffffffffffffffff.txt';
    const c = makeVendorDir({ files: unlisted });
    assert.match(oneProblem(c.dir, c.rel.rtjs), /licenses\/ffffffffffffffff\.txt/);
  });

  test('5b: a licence shared by several packages lists every source with its own integrity and path', () => {
    const files = defaultFiles();
    files.lic.entry = npmEntry({
      role: 'license',
      source: ['npm:pkg-a@1.0.0', 'npm:pkg-c@3.0.0'],
      integrity: ['sha512-AAAA', 'sha512-CCCC'],
      from: ['package/LICENSE', 'package/LICENSE'],
    });
    assert.deepEqual(verifyVendor(makeVendorDir({ files }).dir), []);
    files.lic.entry.integrity = ['sha512-AAAA'];
    const short = makeVendorDir({ files });
    assert.match(oneProblem(short.dir, short.rel.lic), /integrity/);
  });

  test('5c: an npm source is pinned to an exact version and records its tarball integrity and path', () => {
    const range = defaultFiles();
    range.qa.entry.source = 'npm:pkg-a@^1.0.0';
    const a = makeVendorDir({ files: range });
    assert.match(oneProblem(a.dir, a.rel.qa), /pinned/);

    const noIntegrity = defaultFiles();
    delete noIntegrity.qa.entry.integrity;
    const b = makeVendorDir({ files: noIntegrity });
    assert.match(oneProblem(b.dir, b.rel.qa), /integrity/);
  });

  test('6a: localPathHits flags user home paths except the example and Shared ones', () => {
    assert.equal(localPathHits(Buffer.from('x /Users/someone/src y')).length, 1);
    assert.deepEqual(localPathHits(Buffer.from('/Users/example/a')), []);
    assert.deepEqual(localPathHits(Buffer.from('/Users/Shared/a')), []);
    assert.deepEqual(localPathHits(Buffer.from('/home/example/a')), []);
    assert.equal(localPathHits(Buffer.from('/home/builder/x')).length, 1);
    assert.equal(localPathHits(Buffer.from([0x00, 0xff, ...Buffer.from('/home/builder/x'), 0x00])).length, 1, 'binary bytes around a path');
  });

  test('6b: a built entry holding a home path is a problem; the same bytes on an npm entry are not', () => {
    const built = defaultFiles();
    built.gb.bytes = 'wasm /Users/someone/x wasm';
    built.gb.entry = builtEntry({ role: 'grammar', language: 'beta', extensions: ['.b'], tags: null });
    const a = makeVendorDir({ files: built });
    assert.match(oneProblem(a.dir, a.rel.gb), /\/Users\/someone/);

    const npm = defaultFiles();
    npm.gb.bytes = 'wasm /Users/someone/x wasm';
    assert.deepEqual(verifyVendor(makeVendorDir({ files: npm }).dir), []);
  });

  test('6c: VENDOR.json text holding a home path is a problem', () => {
    const { dir } = makeVendorDir({ vendor: (m) => { m.about = 'vendored from /Users/someone/work'; } });
    assert.match(oneProblem(dir, 'VENDOR.json'), /\/Users\/someone/);
  });

  test('a missing or unreadable VENDOR.json is one problem, not a throw', () => {
    const { dir } = makeVendorDir();
    fs.writeFileSync(path.join(dir, 'VENDOR.json'), '{ not json');
    oneProblem(dir, 'VENDOR.json');
    fs.rmSync(path.join(dir, 'VENDOR.json'));
    oneProblem(dir, 'VENDOR.json');
    assert.throws(() => readVendor(dir), /VENDOR\.json/);
  });

  test('vendor.cjs requires only fs, path and crypto', () => {
    const src = fs.readFileSync(path.join(__dirname, 'vendor.cjs'), 'utf8');
    const required = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(required, ['crypto', 'fs', 'path']);
  });
});
