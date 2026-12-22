'use strict';

// Test list (TRD 84-05 task 3, FND-06): the loader over the vendored web-tree-sitter runtime and grammars.
//
//  12. SAMPLES and VENDOR.json's grammar languages are the same set: a grammar without a sample fails, and so
//      does a sample without a grammar.
//  13. For each: parseFile('sample.<ext>', src) has no error node and at least one node of the expected
//      definition type.
//  14. For each grammar with tags: the query compiles and captures a definition.* with its name on the sample.
//  15. grammarForPath maps an extension to its entry and an unknown one to null; parseFile of an unknown
//      extension is null.
//  16. loadParser() resolves to one initialised module, however often it is called.
//  (TRD 84-06: SAMPLES gains `dart`, the self-built grammar; 12 fails until it is vendored, 13 and 14 then
//  cover it: no error node, a function_signature, and the tags query, when one is vendored, defines makeSquare.)
//
// The samples name languages; the loader does not (everything it knows comes from VENDOR.json).

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { grammarForPath, loadParser, languageFor, parseFile, tagsQuery } = require('./tree-sitter.cjs');
const { VENDOR_DIR, readVendor } = require('./vendor.cjs');

/** One sample per vendored grammar: a function and a class or type, the node type to expect, a defined name. */
const SAMPLES = {
  go: {
    ext: '.go',
    src: 'package shapes\n\ntype Square struct {\n\tSide int\n}\n\nfunc Area(s Square) int {\n\treturn s.Side * s.Side\n}\n',
    node: 'function_declaration',
    defines: 'Area',
  },
  javascript: {
    ext: '.js',
    src: 'class Square {\n  area() {\n    return 1;\n  }\n}\n\nfunction makeSquare() {\n  return new Square();\n}\n',
    node: 'function_declaration',
    defines: 'makeSquare',
  },
  python: {
    ext: '.py',
    src: 'class Square:\n    def area(self):\n        return 1\n\n\ndef make_square():\n    return Square()\n',
    node: 'function_definition',
    defines: 'make_square',
  },
  typescript: {
    ext: '.ts',
    src: 'interface Shape {\n  area(): number;\n}\n\nfunction makeShape(): Shape {\n  return { area: () => 1 };\n}\n',
    node: 'function_declaration',
    defines: 'Shape',
  },
  tsx: {
    ext: '.tsx',
    src: 'interface Props {\n  name: string;\n}\n\nfunction Greeting(props: Props) {\n  return <div>{props.name}</div>;\n}\n',
    node: 'function_declaration',
    defines: 'Props',
  },
  // The self-built grammar (TRD 84-06): no official WASM loads in the vendored runtime.
  dart: {
    ext: '.dart',
    src: 'class Square {\n  int area() {\n    return 1;\n  }\n}\n\nSquare makeSquare() {\n  return Square();\n}\n',
    node: 'function_signature',
    defines: 'makeSquare',
  },
};

const grammars = () => {
  const { files } = readVendor(VENDOR_DIR);
  return Object.entries(files)
    .filter(([, e]) => e.role === 'grammar')
    .map(([rel, e]) => ({ path: rel, ...e }));
};

describe('tree-sitter.cjs', () => {
  test('12: every vendored grammar has a sample and every sample has a grammar', () => {
    const languages = grammars().map((g) => g.language).sort();
    assert.deepEqual(Object.keys(SAMPLES).sort(), languages);
    for (const [language, s] of Object.entries(SAMPLES)) {
      assert.equal(grammarForPath(`sample${s.ext}`).language, language, `${s.ext} maps to ${language}`);
    }
  });

  for (const [language, s] of Object.entries(SAMPLES)) {
    test(`13: the ${language} sample parses without an error node and holds a ${s.node}`, async () => {
      const parsed = await parseFile(`dir/sample${s.ext}`, s.src);
      assert.ok(parsed, 'a known extension parses');
      assert.equal(parsed.entry.language, language);
      assert.equal(parsed.tree.rootNode.hasError, false, parsed.tree.rootNode.toString());
      assert.ok(parsed.tree.rootNode.descendantsOfType(s.node).length >= 1, `a ${s.node} node`);
      assert.equal(parsed.language, await languageFor(`sample${s.ext}`), 'the cached language');
    });
  }

  test('14: each tags query compiles and captures a definition with its name', async () => {
    const tagged = grammars().filter((g) => g.tags);
    assert.ok(tagged.length >= 1, 'at least one vendored grammar carries a tags query');
    for (const g of tagged) {
      const s = SAMPLES[g.language];
      const query = await tagsQuery(grammarForPath(`sample${s.ext}`));
      assert.ok(query, `${g.language}: the tags query compiles`);
      assert.equal(query, await tagsQuery(grammarForPath(`other${s.ext}`)), `${g.language}: compiled once`);
      const { tree } = await parseFile(`sample${s.ext}`, s.src);
      const defined = query
        .matches(tree.rootNode)
        .filter((m) => m.captures.some((c) => c.name.startsWith('definition.')))
        .flatMap((m) => m.captures.filter((c) => c.name === 'name').map((c) => c.node.text));
      assert.ok(defined.includes(s.defines), `${g.language}: defines ${s.defines} (got ${defined.join(', ')})`);
    }
    const untagged = { ...grammarForPath('sample.go'), tags: null };
    assert.equal(await tagsQuery(untagged), null, 'a grammar without tags has no query');
  });

  test('15: grammarForPath maps by extension; an unknown extension is null for both lookups', async () => {
    const go = grammarForPath('a/b.go');
    const { files } = readVendor(VENDOR_DIR);
    assert.equal(go.language, 'go');
    assert.deepEqual(go, { path: go.path, ...files[go.path] });
    assert.ok(fs.existsSync(path.join(VENDOR_DIR, go.path)), 'path is the grammar file inside the vendor dir');
    assert.equal(grammarForPath('README.md'), null);
    assert.equal(grammarForPath('Makefile'), null);
    assert.equal(await parseFile('x.md', ''), null);
    assert.equal(await languageFor('x.md'), null);
    const vendor = { schema: 1, files: { 'grammars/x.wasm': { role: 'grammar', language: 'other', extensions: ['.md'] } } };
    assert.equal(grammarForPath('x.md', { vendor }).language, 'other', 'an explicit manifest is used');
  });

  test('16: loadParser initialises once and resolves to the runtime module', async () => {
    const first = loadParser();
    assert.equal(loadParser(), first, 'one cached promise');
    const mod = await first;
    assert.equal(await loadParser(), mod);
    for (const name of ['Parser', 'Language', 'Query']) assert.equal(typeof mod[name], 'function', `${name} export`);
  });

  test('tree-sitter.cjs names no language and requires only built-ins, ./vendor.cjs and the vendored runtime', () => {
    const src = fs.readFileSync(path.join(__dirname, 'tree-sitter.cjs'), 'utf8');
    const required = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(required, ['../../vendor/tree-sitter/web-tree-sitter.cjs', './vendor.cjs', 'fs', 'path']);
    const code = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const language of [...Object.keys(SAMPLES), 'golang']) {
      assert.ok(!new RegExp(`\\b${language}\\b`, 'i').test(code), `the loader names ${language}`);
    }
  });
});
