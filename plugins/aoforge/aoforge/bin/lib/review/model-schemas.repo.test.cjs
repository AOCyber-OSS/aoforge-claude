'use strict';
// Objective 85, TRD 85-02 (GW-02): the repo guard over every schema the model gateway can send. Each file under
// aoforge/schemas/model/ must be flat (no nested anyOf or objects, nothing json-schema-lite would not enforce) and carry
// the $id its file name implies. A schema added there that breaks the rule fails this test, not a review run.

const { afterEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { lintFlatSchema, loadModelSchema, scanSchemaDir, MODEL_SCHEMA_DIR } = require('./gateway-schema.cjs');
const { nestedAnyOf, nestedObject } = require('./__fixtures__/flat-schemas.cjs');

const SUFFIX = '.schema.json';
const ID_PREFIX = 'https://aoforge.aocyber.ai/schemas/model/';

const shipped = () => fs.readdirSync(MODEL_SCHEMA_DIR).filter((f) => f.endsWith(SUFFIX)).sort();

describe('schemas/model/', () => {
  test('holds at least one *.schema.json', () => {
    assert.ok(shipped().length >= 1, `no *.schema.json under ${MODEL_SCHEMA_DIR}`);
    assert.ok(shipped().includes(`refuter-verdict${SUFFIX}`));
  });

  test('every shipped schema is flat: scanSchemaDir reports no offender', () => {
    const offenders = scanSchemaDir(MODEL_SCHEMA_DIR);
    assert.deepEqual(
      offenders,
      [],
      `a model schema breaks the flat-schema rule (GW-02):\n${offenders.map((o) => `${o.file} ${o.path || '(root)'}: ${o.msg}`).join('\n')}`
    );
  });

  test('each $id is https://aoforge.aocyber.ai/schemas/model/<file name without .schema.json>/v1', () => {
    for (const file of shipped()) {
      const name = file.slice(0, -SUFFIX.length);
      const schema = JSON.parse(fs.readFileSync(path.join(MODEL_SCHEMA_DIR, file), 'utf8'));
      assert.equal(schema.$id, `${ID_PREFIX}${name}/v1`, file);
    }
  });

  test('each shipped schema lints clean and loads by name', () => {
    for (const file of shipped()) {
      const name = file.slice(0, -SUFFIX.length);
      const schema = loadModelSchema(name);
      assert.deepEqual(lintFlatSchema(schema), [], file);
      assert.ok(Object.isFrozen(schema), file);
    }
  });
});

describe('the guard bites', () => {
  const made = [];
  afterEach(() => {
    while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
  });

  /** A copy of the real directory, plus one planted file. */
  function copyWith(file, schema) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-schemas-'));
    made.push(dir);
    for (const name of shipped()) fs.copyFileSync(path.join(MODEL_SCHEMA_DIR, name), path.join(dir, name));
    if (file) {
      const id = `${ID_PREFIX}${file.slice(0, -SUFFIX.length)}/v1`;
      fs.writeFileSync(path.join(dir, file), JSON.stringify({ $id: id, ...schema }, null, 2));
    }
    return dir;
  }

  test('control: a copy of the real directory scans clean', () => {
    assert.deepEqual(scanSchemaDir(copyWith()), []);
  });

  test('a planted nested-anyOf schema fails the scan, naming the file and the anyOf', () => {
    const offenders = scanSchemaDir(copyWith(`planted-any-of${SUFFIX}`, nestedAnyOf()));
    assert.ok(offenders.length >= 1, 'the planted schema was not caught');
    assert.ok(offenders.every((o) => o.file === `planted-any-of${SUFFIX}`), JSON.stringify(offenders));
    assert.ok(offenders.some((o) => /anyOf/.test(o.msg)), JSON.stringify(offenders));
  });

  test('a planted nested-object schema fails the scan, naming the file and the nested object', () => {
    const offenders = scanSchemaDir(copyWith(`planted-object${SUFFIX}`, nestedObject()));
    assert.ok(offenders.length >= 1, 'the planted schema was not caught');
    assert.ok(offenders.every((o) => o.file === `planted-object${SUFFIX}`), JSON.stringify(offenders));
    assert.ok(offenders.some((o) => /nested object/.test(o.msg)), JSON.stringify(offenders));
  });
});
