'use strict';

// Objective 85 (the model gateway), TRD 85-02, GW-02: flat response schemas and their lint.
//
// llama.cpp crashes on complex anyOf or nested schemas, so every schema the gateway sends is flat: one top-level
// object, additionalProperties false, every property required, each property a scalar or an array of scalars. The lint
// also refuses keywords json-schema-lite would not enforce, because a server may ignore response_format and the local
// validation is then the only check: a constraint written with an unenforced keyword would be a lie.
//
// lintFlatSchema never throws and returns [{ path, msg }] in the json-schema-lite path style ('' is the root,
// 'properties.node_id', 'properties.tags.items'). The helpers that turn a schema into a request body (responseFormat,
// toolDefinition, schemaPrompt) and restrictEnum refuse a schema that fails the lint with a TypeError, and work on a
// JSON copy, so what was linted is exactly what is sent.
//
// The schemas the gateway ships live in aoforge/schemas/model/, one <name>.schema.json each, loaded with
// loadModelSchema(name) and scanned in full by model-schemas.repo.test.cjs (scanSchemaDir): a schema added there that is
// not flat fails CI. A $id is https://aoforge.aocyber.ai/schemas/model/<name>/v1.
//
// Boundary (FND-02): Node built-ins and ../json-schema-lite.cjs only.

const fs = require('fs');
const path = require('path');
const { typeOk, isPlainObject, join, validate } = require('../json-schema-lite.cjs');

const MODEL_SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas', 'model');
const SCHEMA_SUFFIX = '.schema.json';
const ID_PREFIX = 'https://aoforge.aocyber.ai/schemas/model/';
const SCHEMA_NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;

const SCALAR = ['string', 'integer', 'number', 'boolean'];
const ROOT_KEYS = ['$schema', '$id', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties'];
const PROP_KEYS = ['type', 'enum', 'const', 'description', 'minimum', 'minLength', 'pattern', 'items'];
const ARRAY_KEYS = ['type', 'description', 'items'];
const ITEM_KEYS = ['type', 'enum', 'description', 'minimum', 'minLength', 'pattern'];
// Constructs the server's grammar builder cannot take, plus the ones that only exist to build them.
const COMBINATORS = ['anyOf', 'oneOf', 'allOf', 'not', '$ref', '$defs', 'definitions', 'if', 'then', 'else',
  'patternProperties', 'dependentSchemas'];

const NAME_RE = /^[a-z][a-z0-9_-]{0,63}$/;

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** A value for a message: JSON when it has one, else its object tag. Never throws. */
function show(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch (err) {
    return Object.prototype.toString.call(value);
  }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------------------------
// The lint.

/** Reports every combinator key on a node; true when there was one (the node's other keys are then not examined). */
function combinatorErrors(node, ptr, errors) {
  let found = false;
  for (const kw of COMBINATORS) {
    if (!has(node, kw)) continue;
    found = true;
    errors.push({ path: join(ptr, kw), msg: `${kw} is not allowed: nested combinators crash the server grammar; keep schemas flat` });
  }
  return found;
}

/** A key outside `allowed` (and not a combinator, which has its own error) is a keyword nothing would enforce here. */
function unknownKeyErrors(node, ptr, allowed, errors) {
  for (const key of Object.keys(node)) {
    if (allowed.includes(key) || COMBINATORS.includes(key)) continue;
    errors.push({
      path: join(ptr, key),
      msg: `keyword ${JSON.stringify(key)} is not enforced by json-schema-lite or is not on the flat-schema allowlist here (allowed: ${allowed.join(', ')})`,
    });
  }
}

function enumErrors(values, type, ptr, errors) {
  if (!Array.isArray(values)) {
    errors.push({ path: ptr, msg: 'enum must be an array of values' });
    return;
  }
  if (values.length === 0) {
    errors.push({ path: ptr, msg: 'enum must not be empty: a schema that allows no value cannot be satisfied' });
    return;
  }
  const seen = new Set();
  for (const value of values) {
    if (!typeOk(value, type)) {
      errors.push({ path: ptr, msg: `enum value ${show(value)} is not of type ${type}` });
      return;
    }
    if (seen.has(value)) {
      errors.push({ path: ptr, msg: `enum has a duplicate value ${show(value)}` });
      return;
    }
    seen.add(value);
  }
}

/** The value keywords of a node whose type is one of SCALAR: each must suit the type, or json-schema-lite skips it. */
function scalarKeywordErrors(node, ptr, errors) {
  const type = node.type;
  if (has(node, 'enum')) enumErrors(node.enum, type, join(ptr, 'enum'), errors);
  if (has(node, 'const') && !typeOk(node.const, type)) {
    errors.push({ path: join(ptr, 'const'), msg: `const ${show(node.const)} is not of type ${type}` });
  }
  if (has(node, 'minimum') && !(typeof node.minimum === 'number' && Number.isFinite(node.minimum) && (type === 'integer' || type === 'number'))) {
    errors.push({ path: join(ptr, 'minimum'), msg: 'minimum applies to an integer or number property and must be a finite number' });
  }
  if (has(node, 'minLength') && !(Number.isInteger(node.minLength) && node.minLength >= 0 && type === 'string')) {
    errors.push({ path: join(ptr, 'minLength'), msg: 'minLength applies to a string property and must be a non-negative integer' });
  }
  if (has(node, 'pattern')) {
    if (typeof node.pattern !== 'string' || type !== 'string') {
      errors.push({ path: join(ptr, 'pattern'), msg: 'pattern applies to a string property and must be a string' });
    } else {
      try {
        new RegExp(node.pattern);
      } catch (err) {
        errors.push({ path: join(ptr, 'pattern'), msg: `pattern is not a valid regular expression: ${err.message}` });
      }
    }
  }
}

function lintItems(node, ptr, errors) {
  const itemsPtr = join(ptr, 'items');
  const items = node.items;
  if (!isPlainObject(items)) {
    errors.push({ path: itemsPtr, msg: 'an array property needs items: a schema object with a scalar type' });
    return;
  }
  if (combinatorErrors(items, itemsPtr, errors)) return;
  if (items.type === 'object' || has(items, 'properties')) {
    errors.push({ path: itemsPtr, msg: 'array of objects: items must be scalars; flatten the objects into parallel arrays or separate properties' });
    return;
  }
  if (items.type === 'array') {
    errors.push({ path: itemsPtr, msg: 'array of arrays: items must be scalars; flatten the inner arrays' });
    return;
  }
  if (Array.isArray(items.type)) {
    errors.push({ path: join(itemsPtr, 'type'), msg: `type union ${show(items.type)} is not allowed: items name one scalar type` });
    return;
  }
  if (!SCALAR.includes(items.type)) {
    errors.push({ path: itemsPtr, msg: `items type must be one of ${SCALAR.join(', ')}, got ${show(items.type)}` });
    return;
  }
  unknownKeyErrors(items, itemsPtr, ITEM_KEYS, errors);
  scalarKeywordErrors(items, itemsPtr, errors);
}

function lintProperty(node, ptr, errors) {
  if (!isPlainObject(node)) {
    errors.push({ path: ptr, msg: 'a property must be a schema object' });
    return;
  }
  if (combinatorErrors(node, ptr, errors)) return;
  if (node.type === 'object' || has(node, 'properties')) {
    errors.push({ path: ptr, msg: 'nested object: a property may not be an object; flatten it into top-level properties' });
    return;
  }
  if (Array.isArray(node.type)) {
    errors.push({ path: join(ptr, 'type'), msg: `type union ${show(node.type)} is not allowed: a property names one type` });
    return;
  }
  if (!has(node, 'type')) {
    errors.push({ path: ptr, msg: 'type is required: a property without a type accepts any value, including nested ones' });
    return;
  }
  if (node.type === 'array') {
    unknownKeyErrors(node, ptr, ARRAY_KEYS, errors);
    lintItems(node, ptr, errors);
    return;
  }
  if (!SCALAR.includes(node.type)) {
    errors.push({ path: join(ptr, 'type'), msg: `type must be one of ${SCALAR.join(', ')} or array, got ${show(node.type)}` });
    return;
  }
  unknownKeyErrors(node, ptr, PROP_KEYS, errors);
  if (has(node, 'items')) errors.push({ path: join(ptr, 'items'), msg: 'items is only valid on an array property' });
  scalarKeywordErrors(node, ptr, errors);
}

function requiredErrors(required, propKeys, errors) {
  if (!Array.isArray(required)) {
    errors.push({ path: 'required', msg: 'required must be an array listing every property' });
    return;
  }
  const listed = new Set();
  for (const key of required) {
    if (typeof key !== 'string') errors.push({ path: 'required', msg: `required entries must be strings, got ${show(key)}` });
    else if (listed.has(key)) errors.push({ path: 'required', msg: `required lists ${JSON.stringify(key)} more than once` });
    else listed.add(key);
  }
  if (!propKeys) return;
  for (const key of propKeys) {
    if (!listed.has(key)) errors.push({ path: 'required', msg: `required must list every property: ${JSON.stringify(key)} is missing` });
  }
  for (const key of listed) {
    if (!propKeys.includes(key)) errors.push({ path: 'required', msg: `required names ${JSON.stringify(key)}, which is not a property` });
  }
}

/**
 * lintFlatSchema(schema) -> [{ path, msg }]; an empty array means the schema is flat. Never throws.
 * Rules: a plain-object root of type object with a non-empty `properties`, additionalProperties false and `required`
 * listing exactly the property keys; no combinator, $ref or $defs anywhere; each property one scalar type
 * (string, integer, number, boolean) or an array of one scalar type; value keywords limited to the ones json-schema-lite
 * enforces and suited to the type; an enum is non-empty, unique and of the property's type.
 */
function lintFlatSchema(schema) {
  if (!isPlainObject(schema)) {
    return [{ path: '', msg: `a schema must be a plain JSON object, got ${schema === null ? 'null' : Array.isArray(schema) ? 'an array' : typeof schema}` }];
  }
  const errors = [];
  combinatorErrors(schema, '', errors);
  if (Array.isArray(schema.type)) {
    errors.push({ path: 'type', msg: `type union ${show(schema.type)} is not allowed: the root is an object` });
  } else if (schema.type !== 'object') {
    errors.push({ path: '', msg: `the root must be an object schema (type "object"), got ${show(schema.type)}` });
    return errors;
  }
  unknownKeyErrors(schema, '', ROOT_KEYS, errors);

  const props = schema.properties;
  let propKeys = null;
  if (!isPlainObject(props) || Object.keys(props).length === 0) {
    errors.push({ path: 'properties', msg: 'properties must be a non-empty object' });
  } else {
    propKeys = Object.keys(props);
  }
  if (schema.additionalProperties !== false) {
    errors.push({ path: 'additionalProperties', msg: 'additionalProperties must be false: an open object lets the model invent keys' });
  }
  requiredErrors(schema.required, propKeys, errors);
  if (propKeys) {
    for (const key of propKeys) lintProperty(props[key], join('properties', key), errors);
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------------------------
// Request helpers: only a lint-clean schema becomes part of a request.

function lintMessage(errors) {
  const shown = errors.slice(0, 3).map((e) => `${e.path || '(root)'}: ${e.msg}`).join('; ');
  const more = errors.length > 3 ? `; and ${errors.length - 3} more` : '';
  return `schema is not flat: ${shown}${more}`;
}

/** A JSON copy of the schema, so the lint and the request body see the same thing whatever the caller does next. */
function cloneSchema(schema) {
  let text;
  try {
    text = JSON.stringify(schema);
  } catch (err) {
    throw new TypeError(`schema is not JSON-serialisable: ${err.message}`);
  }
  if (typeof text !== 'string') throw new TypeError('schema is not JSON-serialisable: it has no JSON form');
  return JSON.parse(text);
}

/** The JSON copy of a schema once it has passed the lint; a TypeError naming the first three errors otherwise. */
function flatCopy(schema) {
  const copy = cloneSchema(schema);
  const errors = lintFlatSchema(copy);
  if (errors.length > 0) throw new TypeError(lintMessage(errors));
  return copy;
}

function assertName(fn, name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new TypeError(`${fn}: name ${show(name)} must match ${NAME_RE}`);
  }
}

/**
 * restrictEnum(schema, key, values) -> a new frozen schema in which string property `key` allows only `values` (for
 * example the node ids actually present in a tree). Refuses, with a TypeError, a schema that is not flat, an unknown
 * key, a property that is not a string, an empty or duplicated list, a non-string value and a value outside an enum the
 * property already declares: it narrows, never widens. The input is not changed.
 */
function restrictEnum(schema, key, values) {
  const copy = flatCopy(schema);
  if (typeof key !== 'string' || !has(copy.properties, key)) {
    throw new TypeError(`restrictEnum: ${show(key)} is not a property of the schema`);
  }
  const prop = copy.properties[key];
  if (prop.type !== 'string') {
    throw new TypeError(`restrictEnum: property ${JSON.stringify(key)} has type ${show(prop.type)}; only a string property can be narrowed`);
  }
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError('restrictEnum: values must be a non-empty array of strings');
  }
  const seen = new Set();
  for (const value of values) {
    if (typeof value !== 'string') throw new TypeError(`restrictEnum: value ${show(value)} is not a string`);
    if (seen.has(value)) throw new TypeError(`restrictEnum: value ${show(value)} is listed twice`);
    seen.add(value);
  }
  if (Array.isArray(prop.enum)) {
    for (const value of values) {
      if (!prop.enum.includes(value)) {
        throw new TypeError(`restrictEnum: value ${show(value)} is not in the declared enum of ${JSON.stringify(key)}; restrictEnum only narrows`);
      }
    }
  }
  prop.enum = [...values];
  const errors = lintFlatSchema(copy);
  if (errors.length > 0) throw new TypeError(lintMessage(errors));
  return deepFreeze(copy);
}

/** The response_format body for a flat schema: { type: 'json_schema', json_schema: { name, strict: true, schema } }. */
function responseFormat(name, schema) {
  assertName('responseFormat', name);
  return { type: 'json_schema', json_schema: { name, strict: true, schema: flatCopy(schema) } };
}

/** One tool for the tools array: { type: 'function', function: { name, description, parameters } }. */
function toolDefinition(name, description, schema) {
  assertName('toolDefinition', name);
  if (typeof description !== 'string' || description.trim() === '') {
    throw new TypeError('toolDefinition: description must be a non-empty string');
  }
  return { type: 'function', function: { name, description, parameters: flatCopy(schema) } };
}

/** The instruction for a server that ignores response_format: the schema, spelled out in the prompt. */
function schemaPrompt(schema) {
  return `Reply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(flatCopy(schema))}`;
}

/** validateValue(value, schema) -> [{ path, msg }] from json-schema-lite; an empty array means the value conforms. */
function validateValue(value, schema) {
  return validate(value, schema);
}

// ---------------------------------------------------------------------------------------------------------------
// The shipped model schemas (aoforge/schemas/model/).

const schemaCache = new Map();

/** The names of the schemas under MODEL_SCHEMA_DIR, for an error message. */
function shippedNames() {
  try {
    return fs.readdirSync(MODEL_SCHEMA_DIR).filter((f) => f.endsWith(SCHEMA_SUFFIX)).map((f) => f.slice(0, -SCHEMA_SUFFIX.length)).sort();
  } catch (err) {
    return [];
  }
}

/**
 * loadModelSchema(name) -> the parsed, deep-frozen schema in schemas/model/<name>.schema.json, read once. A name that is
 * not lower-case words joined by hyphens (so never a path) is a TypeError; an unknown name throws naming the ones that
 * exist; a file that is not valid JSON or fails the flat lint throws, so a broken schema never reaches a request.
 */
function loadModelSchema(name) {
  if (typeof name !== 'string' || !SCHEMA_NAME_RE.test(name)) {
    throw new TypeError(`loadModelSchema: name ${show(name)} must match ${SCHEMA_NAME_RE}`);
  }
  if (schemaCache.has(name)) return schemaCache.get(name);
  let text;
  try {
    text = fs.readFileSync(path.join(MODEL_SCHEMA_DIR, `${name}${SCHEMA_SUFFIX}`), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`unknown model schema ${JSON.stringify(name)}; available: ${shippedNames().join(', ') || '(none)'}`);
    }
    throw err;
  }
  let schema;
  try {
    schema = JSON.parse(text);
  } catch (err) {
    throw new Error(`model schema ${JSON.stringify(name)} is not valid JSON: ${err.message}`);
  }
  const errors = lintFlatSchema(schema);
  if (errors.length > 0) throw new TypeError(`model schema ${JSON.stringify(name)}: ${lintMessage(errors)}`);
  schemaCache.set(name, deepFreeze(schema));
  return schemaCache.get(name);
}

/**
 * scanSchemaDir(dir) -> [{ file, path, msg }]: every reason a directory of model schemas breaks the rule. A directory
 * with no *.schema.json is one offender (an empty guard guards nothing); each file must parse, lint flat, have a name
 * loadModelSchema accepts and carry the $id its name implies. An empty array means the directory is clean.
 */
function scanSchemaDir(dir) {
  const label = typeof dir === 'string' ? path.basename(dir) : String(dir);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(SCHEMA_SUFFIX)).sort();
  } catch (err) {
    files = [];
  }
  if (files.length === 0) {
    return [{ file: label, path: '', msg: `no model schema found: ${label} holds no *${SCHEMA_SUFFIX} file` }];
  }
  const offenders = [];
  for (const file of files) {
    const name = file.slice(0, -SCHEMA_SUFFIX.length);
    if (!SCHEMA_NAME_RE.test(name)) {
      offenders.push({ file, path: '', msg: `file name must match ${SCHEMA_NAME_RE} so loadModelSchema can load it` });
    }
    let schema;
    try {
      schema = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (err) {
      offenders.push({ file, path: '', msg: `not valid JSON: ${err.message}` });
      continue;
    }
    for (const e of lintFlatSchema(schema)) offenders.push({ file, path: e.path, msg: e.msg });
    const expectedId = `${ID_PREFIX}${name}/v1`;
    if (isPlainObject(schema) && schema.$id !== expectedId) {
      offenders.push({ file, path: '$id', msg: `$id must be ${expectedId}, got ${show(schema.$id)}` });
    }
  }
  return offenders;
}

module.exports = {
  lintFlatSchema,
  restrictEnum,
  responseFormat,
  toolDefinition,
  schemaPrompt,
  validateValue,
  loadModelSchema,
  scanSchemaDir,
  MODEL_SCHEMA_DIR,
};
