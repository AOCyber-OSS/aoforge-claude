'use strict';
// Objective 85, TRD 85-02 (GW-02): the flat-schema lint, the request helpers built on it and the local validation.
// Hand-built fixtures only (__fixtures__/flat-schemas.cjs); no network, no files outside a temp directory.

const { afterEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  lintFlatSchema,
  restrictEnum,
  responseFormat,
  toolDefinition,
  schemaPrompt,
  validateValue,
  loadModelSchema,
  scanSchemaDir,
  MODEL_SCHEMA_DIR,
} = require('./gateway-schema.cjs');
const fx = require('./__fixtures__/flat-schemas.cjs');

const pathsOf = (errors) => errors.map((e) => e.path);

describe('lintFlatSchema: flat schemas pass', () => {
  for (const name of ['flatAction', 'flatVerdict', 'flatWithArray']) {
    test(`${name} lints to no errors`, () => {
      assert.deepEqual(lintFlatSchema(fx[name]()), []);
    });
  }

  test('the root may carry $schema, $id, title and description', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'https://aoforge.aocyber.ai/schemas/model/x/v1',
      title: 'x',
      description: 'y',
      ...fx.flatVerdict(),
    };
    assert.deepEqual(lintFlatSchema(schema), []);
  });

  test('a property may use const, pattern, minimum, minLength and description', () => {
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'slug', 'n', 'name'],
      properties: {
        kind: { type: 'string', const: 'finding' },
        slug: { type: 'string', pattern: '^[a-z]+$' },
        n: { type: 'integer', minimum: 1, description: 'a count' },
        name: { type: 'string', minLength: 1 },
      },
    };
    assert.deepEqual(lintFlatSchema(schema), []);
  });

  test('linting does not change the schema it is given', () => {
    const schema = fx.nestedAnyOf();
    const before = JSON.stringify(schema);
    lintFlatSchema(schema);
    assert.equal(JSON.stringify(schema), before);
  });
});

describe('lintFlatSchema: every bad fixture is refused, by the rule that names it', () => {
  // [fixture, path of the offending node, the words the message must carry]
  const CASES = [
    ['nestedObject', 'properties.target', /nested object/],
    ['arrayOfObjects', 'properties.steps.items', /array of objects/],
    ['arrayOfArrays', 'properties.grid.items', /array of arrays/],
    ['nestedAnyOf', 'properties.choice.anyOf', /anyOf/],
    ['topAnyOf', 'anyOf', /anyOf/],
    ['withOneOf', 'properties.value.oneOf', /oneOf/],
    ['withAllOf', 'allOf', /allOf/],
    ['typeUnion', 'properties.note.type', /type union/],
    ['openObject', 'additionalProperties', /additionalProperties/],
    ['notAllRequired', 'required', /required/],
    ['unenforcedKeyword', 'properties.score.maximum', /not enforced/],
    ['emptyEnum', 'properties.action.enum', /enum/],
  ];

  for (const [name, expectedPath, rule] of CASES) {
    test(`${name} is refused at ${expectedPath}`, () => {
      const errors = lintFlatSchema(fx[name]());
      assert.ok(errors.length >= 1, `${name} linted clean`);
      const hit = errors.find((e) => e.path === expectedPath);
      assert.ok(hit, `no error at ${expectedPath}: ${JSON.stringify(errors)}`);
      assert.match(hit.msg, rule);
    });
  }

  test('a single construct yields a single error: no cascade of follow-up complaints', () => {
    for (const name of ['nestedObject', 'arrayOfObjects', 'arrayOfArrays', 'nestedAnyOf', 'topAnyOf', 'withOneOf',
      'withAllOf', 'typeUnion', 'openObject', 'notAllRequired', 'unenforcedKeyword', 'emptyEnum']) {
      const errors = lintFlatSchema(fx[name]());
      assert.equal(errors.length, 1, `${name}: ${JSON.stringify(errors)}`);
    }
  });

  test('withRef reports $ref and $defs, each at its own path', () => {
    const errors = lintFlatSchema(fx.withRef());
    assert.deepEqual(pathsOf(errors).sort(), ['$defs', 'properties.node_id.$ref']);
    for (const e of errors) assert.match(e.msg, /\$ref|\$defs/);
    assert.match(errors.find((e) => e.path === 'properties.node_id.$ref').msg, /\$ref is not allowed/);
  });

  test('every combinator keyword is refused wherever it appears', () => {
    for (const kw of ['anyOf', 'oneOf', 'allOf', 'not', '$ref', '$defs', 'definitions', 'if', 'then', 'else',
      'patternProperties', 'dependentSchemas']) {
      const onProperty = fx.flatAction();
      onProperty.properties.text[kw] = kw === 'anyOf' || kw === 'oneOf' || kw === 'allOf' ? [] : {};
      assert.ok(lintFlatSchema(onProperty).some((e) => e.path === `properties.text.${kw}`), `${kw} on a property`);
      const onItems = fx.flatWithArray();
      onItems.properties.tags.items[kw] = kw === 'anyOf' || kw === 'oneOf' || kw === 'allOf' ? [] : {};
      assert.ok(lintFlatSchema(onItems).some((e) => e.path === `properties.tags.items.${kw}`), `${kw} on items`);
    }
  });

  test('an unknown keyword at the root, on a property and on items is refused as not enforced', () => {
    const root = fx.flatAction();
    root.minProperties = 1;
    assert.ok(lintFlatSchema(root).some((e) => e.path === 'minProperties' && /not enforced/.test(e.msg)));
    const prop = fx.flatAction();
    prop.properties.text.maxLength = 10;
    assert.ok(lintFlatSchema(prop).some((e) => e.path === 'properties.text.maxLength' && /not enforced/.test(e.msg)));
    const items = fx.flatWithArray();
    items.properties.tags.items.maxLength = 10;
    assert.ok(lintFlatSchema(items).some((e) => e.path === 'properties.tags.items.maxLength' && /not enforced/.test(e.msg)));
    const minItems = fx.flatWithArray();
    minItems.properties.tags.minItems = 1;
    assert.ok(lintFlatSchema(minItems).some((e) => e.path === 'properties.tags.minItems' && /not enforced/.test(e.msg)));
  });

  test('a property that declares properties, without type object, is a nested object', () => {
    const schema = fx.flatAction();
    schema.properties.text = { type: 'string', properties: { a: { type: 'string' } } };
    assert.ok(lintFlatSchema(schema).some((e) => e.path === 'properties.text' && /nested object/.test(e.msg)));
  });

  test('a property with no type, an unknown type or a null type is refused', () => {
    for (const bad of [{}, { type: 'null' }, { type: 'date' }, { enum: ['a'] }]) {
      const schema = fx.flatAction();
      schema.properties.text = bad;
      const errors = lintFlatSchema(schema);
      assert.ok(errors.some((e) => e.path.startsWith('properties.text') && /type/.test(e.msg)), JSON.stringify([bad, errors]));
    }
  });

  test('an array property needs scalar items; a missing or union item type is refused', () => {
    for (const items of [undefined, {}, { type: ['string', 'integer'] }, { type: 'null' }, 'string']) {
      const schema = fx.flatWithArray();
      if (items === undefined) delete schema.properties.tags.items;
      else schema.properties.tags.items = items;
      assert.ok(lintFlatSchema(schema).length >= 1, `items ${JSON.stringify(items)} linted clean`);
    }
  });

  test('items on a scalar property, and an enum on an array property, are refused', () => {
    const scalar = fx.flatAction();
    scalar.properties.text.items = { type: 'string' };
    assert.ok(lintFlatSchema(scalar).some((e) => e.path === 'properties.text.items' && /array/.test(e.msg)));
    const array = fx.flatWithArray();
    array.properties.tags.enum = ['bug'];
    assert.ok(lintFlatSchema(array).some((e) => e.path === 'properties.tags.enum'));
  });

  test('enum rules: duplicates, a value of the wrong type, and a non-array are each refused', () => {
    const dup = fx.flatAction();
    dup.properties.action.enum = ['click', 'click'];
    assert.ok(lintFlatSchema(dup).some((e) => e.path === 'properties.action.enum' && /duplicate/.test(e.msg)));
    const wrong = fx.flatAction();
    wrong.properties.action.enum = ['click', 3];
    assert.ok(lintFlatSchema(wrong).some((e) => e.path === 'properties.action.enum' && /string/.test(e.msg)));
    const notArray = fx.flatAction();
    notArray.properties.action.enum = 'click';
    assert.ok(lintFlatSchema(notArray).some((e) => e.path === 'properties.action.enum'));
    const itemsEmpty = fx.flatWithArray();
    itemsEmpty.properties.tags.items.enum = [];
    assert.ok(lintFlatSchema(itemsEmpty).some((e) => e.path === 'properties.tags.items.enum' && /enum/.test(e.msg)));
  });

  test('a keyword used on the wrong type, or with a bad value, is refused', () => {
    const cases = [
      ['minimum', { type: 'string', minimum: 1 }],
      ['minimum', { type: 'integer', minimum: '1' }],
      ['minLength', { type: 'integer', minLength: 1 }],
      ['minLength', { type: 'string', minLength: -1 }],
      ['pattern', { type: 'integer', pattern: '^a' }],
      ['pattern', { type: 'string', pattern: '(' }],
      ['const', { type: 'string', const: 3 }],
    ];
    for (const [keyword, prop] of cases) {
      const schema = fx.flatAction();
      schema.properties.text = prop;
      const errors = lintFlatSchema(schema);
      assert.ok(errors.some((e) => e.path === `properties.text.${keyword}`), `${JSON.stringify(prop)}: ${JSON.stringify(errors)}`);
    }
  });

  test('required: a missing key and an extra key are each named; so are properties that are absent or empty', () => {
    const missing = fx.notAllRequired();
    assert.match(lintFlatSchema(missing)[0].msg, /"text"/);
    const extra = fx.flatAction();
    extra.required.push('ghost');
    assert.ok(lintFlatSchema(extra).some((e) => e.path === 'required' && /"ghost"/.test(e.msg)));
    const dupe = fx.flatAction();
    dupe.required.push('action');
    assert.ok(lintFlatSchema(dupe).some((e) => e.path === 'required' && /more than once/.test(e.msg)));
    const absent = fx.flatAction();
    delete absent.required;
    assert.ok(lintFlatSchema(absent).some((e) => e.path === 'required'));
    const noProps = { type: 'object', additionalProperties: false, required: [], properties: {} };
    assert.ok(lintFlatSchema(noProps).some((e) => e.path === 'properties'));
    const noPropsKey = { type: 'object', additionalProperties: false, required: [] };
    assert.ok(lintFlatSchema(noPropsKey).some((e) => e.path === 'properties'));
  });

  test('additionalProperties: true or a schema is refused, as is a root type other than object', () => {
    for (const value of [true, {}, { type: 'string' }]) {
      const schema = fx.flatAction();
      schema.additionalProperties = value;
      assert.ok(lintFlatSchema(schema).some((e) => e.path === 'additionalProperties'));
    }
  });

  test('a property that is not a schema object is refused', () => {
    for (const bad of [null, 'string', [], 3]) {
      const schema = fx.flatAction();
      schema.properties.text = bad;
      assert.ok(lintFlatSchema(schema).some((e) => e.path === 'properties.text'), JSON.stringify(bad));
    }
  });
});

describe('lintFlatSchema: input that is not a schema', () => {
  for (const [label, value] of [['null', null], ['an array', []], ['a string', 'x'], ['undefined', undefined], ['a number', 7]]) {
    test(`${label} yields one root error and does not throw`, () => {
      const errors = lintFlatSchema(value);
      assert.equal(errors.length, 1);
      assert.equal(errors[0].path, '');
    });
  }

  test('{ type: "string" } yields one root error', () => {
    const errors = lintFlatSchema({ type: 'string' });
    assert.equal(errors.length, 1);
    assert.equal(errors[0].path, '');
    assert.match(errors[0].msg, /object/);
  });

  test('an object-typed root with a type union is refused as a type union', () => {
    const errors = lintFlatSchema({ ...fx.flatAction(), type: ['object', 'null'] });
    assert.ok(errors.some((e) => e.path === 'type' && /type union/.test(e.msg)));
  });

  test('a deep, odd object never throws', () => {
    let deep = { type: 'string' };
    for (let i = 0; i < 200; i++) deep = { type: 'array', items: deep };
    const schema = fx.flatAction();
    schema.properties.text = deep;
    assert.ok(lintFlatSchema(schema).length >= 1);
    assert.doesNotThrow(() => lintFlatSchema(Object.create(null)));
    assert.doesNotThrow(() => lintFlatSchema(new Map()));
    assert.doesNotThrow(() => lintFlatSchema(() => 1));
  });
});

describe('restrictEnum', () => {
  test('narrows a string property to the given values, lint-clean, without touching the original', () => {
    const original = fx.flatAction();
    const before = JSON.stringify(original);
    const narrowed = restrictEnum(original, 'node_id', ['n1', 'n7']);
    assert.deepEqual(narrowed.properties.node_id.enum, ['n1', 'n7']);
    assert.equal(narrowed.properties.node_id.type, 'string');
    assert.deepEqual(lintFlatSchema(narrowed), []);
    assert.equal(JSON.stringify(original), before);
    assert.equal(original.properties.node_id.enum, undefined);
    assert.notEqual(narrowed, original);
  });

  test('the result is frozen, all the way down', () => {
    const narrowed = restrictEnum(fx.flatAction(), 'node_id', ['n1']);
    assert.ok(Object.isFrozen(narrowed));
    assert.ok(Object.isFrozen(narrowed.properties.node_id));
    assert.ok(Object.isFrozen(narrowed.properties.node_id.enum));
    assert.ok(Object.isFrozen(narrowed.required));
  });

  test('a frozen input schema is accepted', () => {
    const once = restrictEnum(fx.flatAction(), 'node_id', ['n1', 'n2', 'n3']);
    const twice = restrictEnum(once, 'node_id', ['n2']);
    assert.deepEqual(twice.properties.node_id.enum, ['n2']);
  });

  test('narrows an existing enum, and refuses a value outside it', () => {
    const narrowed = restrictEnum(fx.flatAction(), 'action', ['click', 'done']);
    assert.deepEqual(narrowed.properties.action.enum, ['click', 'done']);
    assert.throws(() => restrictEnum(fx.flatAction(), 'action', ['click', 'swipe']), (err) => {
      assert.ok(err instanceof TypeError);
      assert.match(err.message, /swipe/);
      return true;
    });
  });

  test('throws a TypeError for an unknown key, a non-string property, an empty list, duplicates, a non-string value', () => {
    const cases = [
      ['unknown key', () => restrictEnum(fx.flatAction(), 'nope', ['a'])],
      ['inherited key', () => restrictEnum(fx.flatAction(), 'toString', ['a'])],
      ['non-string property', () => restrictEnum(fx.flatVerdict(), 'confidence', ['a'])],
      ['array property', () => restrictEnum(fx.flatWithArray(), 'tags', ['bug'])],
      ['empty list', () => restrictEnum(fx.flatAction(), 'node_id', [])],
      ['duplicates', () => restrictEnum(fx.flatAction(), 'node_id', ['n1', 'n1'])],
      ['non-string value', () => restrictEnum(fx.flatAction(), 'node_id', ['n1', 7])],
      ['not an array', () => restrictEnum(fx.flatAction(), 'node_id', 'n1')],
      ['not a string key', () => restrictEnum(fx.flatAction(), 7, ['n1'])],
      ['non-flat input', () => restrictEnum(fx.nestedAnyOf(), 'node_id', ['n1'])],
      ['non-schema input', () => restrictEnum(null, 'node_id', ['n1'])],
    ];
    for (const [label, run] of cases) {
      assert.throws(run, (err) => err instanceof TypeError, label);
    }
  });
});

describe('responseFormat', () => {
  test('builds the json_schema shape with strict true', () => {
    const body = responseFormat('refuter_verdict', fx.flatVerdict());
    assert.deepEqual(body, {
      type: 'json_schema',
      json_schema: { name: 'refuter_verdict', strict: true, schema: fx.flatVerdict() },
    });
  });

  test('the schema in the body is a copy: changing the caller schema afterwards does not change the body', () => {
    const schema = fx.flatVerdict();
    const body = responseFormat('refuter_verdict', schema);
    schema.properties.extra = { type: 'object' };
    assert.equal(body.json_schema.schema.properties.extra, undefined);
  });

  test('a schema that fails the lint throws a TypeError listing the errors, at most three', () => {
    const bad = fx.nestedAnyOf();
    bad.properties.more = { oneOf: [] };
    bad.properties.more2 = { oneOf: [] };
    bad.properties.more3 = { oneOf: [] };
    bad.required.push('more', 'more2', 'more3');
    assert.throws(() => responseFormat('x', fx.nestedAnyOf()), (err) => {
      assert.ok(err instanceof TypeError);
      assert.match(err.message, /properties\.choice\.anyOf/);
      assert.match(err.message, /anyOf is not allowed/);
      return true;
    });
    assert.throws(() => responseFormat('x', bad), (err) => {
      assert.match(err.message, /and 1 more/);
      return true;
    });
  });

  test('a bad name throws a TypeError', () => {
    for (const name of ['Bad Name', '', '9lives', 'a'.repeat(65), 'with.dot', null, 7]) {
      assert.throws(() => responseFormat(name, fx.flatVerdict()), (err) => err instanceof TypeError, String(name));
    }
    assert.doesNotThrow(() => responseFormat('a'.repeat(64), fx.flatVerdict()));
    assert.doesNotThrow(() => responseFormat('a-b_c9', fx.flatVerdict()));
  });

  test('a non-schema or a non-serialisable schema throws a TypeError', () => {
    assert.throws(() => responseFormat('x', null), TypeError);
    assert.throws(() => responseFormat('x', undefined), TypeError);
    const cyclic = fx.flatVerdict();
    cyclic.properties.self = cyclic;
    assert.throws(() => responseFormat('x', cyclic), TypeError);
  });
});

describe('toolDefinition', () => {
  test('builds the function shape', () => {
    assert.deepEqual(toolDefinition('click', 'Click a node', fx.flatAction()), {
      type: 'function',
      function: { name: 'click', description: 'Click a node', parameters: fx.flatAction() },
    });
  });

  test('a bad schema, a bad name or a missing description throws a TypeError', () => {
    assert.throws(() => toolDefinition('click', 'Click a node', fx.nestedObject()), TypeError);
    assert.throws(() => toolDefinition('Click It', 'Click a node', fx.flatAction()), TypeError);
    assert.throws(() => toolDefinition('click', '', fx.flatAction()), TypeError);
    assert.throws(() => toolDefinition('click', undefined, fx.flatAction()), TypeError);
  });
});

describe('schemaPrompt', () => {
  test('carries the compact JSON of the schema and says one JSON object', () => {
    const schema = fx.flatVerdict();
    const text = schemaPrompt(schema);
    assert.ok(text.includes(JSON.stringify(schema)), 'compact schema JSON');
    assert.match(text, /one JSON object/);
    assert.ok(!text.includes('\n  '), 'no pretty-printing');
  });

  test('refuses a schema that fails the lint', () => {
    assert.throws(() => schemaPrompt(fx.arrayOfObjects()), TypeError);
  });
});

describe('validateValue', () => {
  const verdict = fx.flatVerdict();

  test('a conforming value has no errors', () => {
    assert.deepEqual(validateValue({ decision: 'keep', reason: 'r', confidence: 0.8 }, verdict), []);
  });

  test('a value outside the enum is reported at that key', () => {
    const errors = validateValue({ decision: 'maybe', reason: 'r', confidence: 0.8 }, verdict);
    assert.deepEqual(pathsOf(errors), ['decision']);
  });

  test('an extra key is reported', () => {
    const errors = validateValue({ decision: 'keep', reason: 'r', confidence: 0.8, extra: 1 }, verdict);
    assert.deepEqual(pathsOf(errors), ['extra']);
    assert.match(errors[0].msg, /unknown key/);
  });

  test('a missing key is reported', () => {
    const errors = validateValue({ decision: 'keep', confidence: 0.8 }, verdict);
    assert.deepEqual(pathsOf(errors), ['reason']);
    assert.match(errors[0].msg, /required/);
  });

  test('a wrong type, an empty reason and a negative confidence are each reported', () => {
    assert.deepEqual(pathsOf(validateValue({ decision: 'keep', reason: 'r', confidence: '0.8' }, verdict)), ['confidence']);
    assert.deepEqual(pathsOf(validateValue({ decision: 'keep', reason: '', confidence: 0.8 }, verdict)), ['reason']);
    assert.deepEqual(pathsOf(validateValue({ decision: 'keep', reason: 'r', confidence: -1 }, verdict)), ['confidence']);
  });

  test('a value that is not an object is reported, not thrown', () => {
    assert.ok(validateValue('keep', verdict).length >= 1);
    assert.ok(validateValue(null, verdict).length >= 1);
    assert.ok(validateValue([], verdict).length >= 1);
  });
});

describe('loadModelSchema', () => {
  test('MODEL_SCHEMA_DIR is aoforge/schemas/model and exists', () => {
    assert.equal(path.basename(MODEL_SCHEMA_DIR), 'model');
    assert.equal(path.basename(path.dirname(MODEL_SCHEMA_DIR)), 'schemas');
    assert.ok(fs.statSync(MODEL_SCHEMA_DIR).isDirectory());
  });

  test('returns the shipped refuter verdict: frozen, cached, flat', () => {
    const schema = loadModelSchema('refuter-verdict');
    assert.ok(Object.isFrozen(schema));
    assert.ok(Object.isFrozen(schema.properties.decision));
    assert.equal(loadModelSchema('refuter-verdict'), schema);
    assert.deepEqual(lintFlatSchema(schema), []);
    assert.deepEqual(schema.properties.decision.enum, ['keep', 'drop']);
    assert.deepEqual(validateValue({ decision: 'drop', reason: 'not a defect', confidence: 0.9 }, schema), []);
  });

  test('an unknown name throws and names the schemas that exist', () => {
    assert.throws(() => loadModelSchema('no-such-schema'), (err) => {
      assert.match(err.message, /no-such-schema/);
      assert.match(err.message, /refuter-verdict/);
      return true;
    });
  });

  test('a path-like or malformed name throws a TypeError before any file is read', () => {
    for (const name of ['../x', '../../package', 'a/b', 'a.b', 'Refuter', '-x', '9x', '', ' ', 'x'.repeat(65), null, undefined, 7, {}]) {
      assert.throws(() => loadModelSchema(name), (err) => err instanceof TypeError, String(name));
    }
  });

  test('the returned schema cannot be changed by the caller', () => {
    const schema = loadModelSchema('refuter-verdict');
    assert.throws(() => {
      schema.properties.decision.enum.push('maybe');
    }, TypeError);
  });
});

describe('scanSchemaDir', () => {
  const made = [];
  const tmpDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-schemas-'));
    made.push(dir);
    return dir;
  };
  afterEach(() => {
    while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
  });
  const idFor = (name) => `https://aoforge.aocyber.ai/schemas/model/${name}/v1`;
  const put = (dir, file, schema) => fs.writeFileSync(path.join(dir, file), typeof schema === 'string' ? schema : JSON.stringify(schema, null, 2));

  test('the shipped directory scans clean', () => {
    assert.deepEqual(scanSchemaDir(MODEL_SCHEMA_DIR), []);
  });

  test('one good file and one with a nested anyOf: one offender, naming the bad file and the construct', () => {
    const dir = tmpDir();
    put(dir, 'good.schema.json', { $id: idFor('good'), ...fx.flatVerdict() });
    put(dir, 'bad.schema.json', { $id: idFor('bad'), ...fx.nestedAnyOf() });
    const offenders = scanSchemaDir(dir);
    assert.equal(offenders.length, 1, JSON.stringify(offenders));
    assert.equal(offenders[0].file, 'bad.schema.json');
    assert.equal(offenders[0].path, 'properties.choice.anyOf');
    assert.match(offenders[0].msg, /anyOf/);
  });

  test('a nested object is an offender too', () => {
    const dir = tmpDir();
    put(dir, 'bad.schema.json', { $id: idFor('bad'), ...fx.nestedObject() });
    const offenders = scanSchemaDir(dir);
    assert.equal(offenders.length, 1);
    assert.match(offenders[0].msg, /nested object/);
  });

  test('an empty directory, a missing directory and a directory with no *.schema.json each report that no schema was found', () => {
    const empty = tmpDir();
    const onlyOther = tmpDir();
    put(onlyOther, 'README.md', '# not a schema');
    put(onlyOther, 'x.json', '{}');
    for (const dir of [empty, onlyOther, path.join(empty, 'missing')]) {
      const offenders = scanSchemaDir(dir);
      assert.equal(offenders.length, 1, dir);
      assert.match(offenders[0].msg, /no model schema found/);
    }
  });

  test('an unparseable file is an offender', () => {
    const dir = tmpDir();
    put(dir, 'broken.schema.json', '{ "type": "object", ');
    const offenders = scanSchemaDir(dir);
    assert.equal(offenders.length, 1);
    assert.equal(offenders[0].file, 'broken.schema.json');
    assert.match(offenders[0].msg, /not valid JSON/);
  });

  test('a file holding JSON that is not a schema object is an offender', () => {
    const dir = tmpDir();
    put(dir, 'list.schema.json', '[]');
    const offenders = scanSchemaDir(dir);
    assert.ok(offenders.length >= 1);
    assert.ok(offenders.every((o) => o.file === 'list.schema.json'));
  });

  test('a $id that does not match the file name is an offender, at $id', () => {
    const dir = tmpDir();
    put(dir, 'one.schema.json', { $id: idFor('two'), ...fx.flatVerdict() });
    put(dir, 'two.schema.json', { ...fx.flatVerdict() });
    const offenders = scanSchemaDir(dir);
    assert.deepEqual(offenders.map((o) => `${o.file}:${o.path}`), ['one.schema.json:$id', 'two.schema.json:$id']);
    assert.match(offenders[0].msg, new RegExp(idFor('one').replace(/[.]/g, '\\.')));
  });

  test('a file name loadModelSchema could not load is an offender', () => {
    const dir = tmpDir();
    put(dir, 'Bad_Name.schema.json', { $id: idFor('Bad_Name'), ...fx.flatVerdict() });
    const offenders = scanSchemaDir(dir);
    assert.equal(offenders.length, 1);
    assert.equal(offenders[0].file, 'Bad_Name.schema.json');
    assert.match(offenders[0].msg, /file name/);
  });

  test('offenders come back in file-name order, each with file, path and msg', () => {
    const dir = tmpDir();
    put(dir, 'b.schema.json', { $id: idFor('b'), ...fx.openObject() });
    put(dir, 'a.schema.json', { $id: idFor('a'), ...fx.emptyEnum() });
    const offenders = scanSchemaDir(dir);
    assert.deepEqual(offenders.map((o) => o.file), ['a.schema.json', 'b.schema.json']);
    for (const o of offenders) {
      assert.equal(typeof o.file, 'string');
      assert.equal(typeof o.path, 'string');
      assert.equal(typeof o.msg, 'string');
    }
  });
});
