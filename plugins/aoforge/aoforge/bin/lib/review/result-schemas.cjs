'use strict';

// The pack-to-core result documents the review reads (objective 84, FND-05): what a pack's verify, impact and standup
// hooks print on stdout. One schema file per kind under aoforge/schemas/, checked by json-schema-lite. Boundary: this
// module requires only Node built-ins and ../json-schema-lite.cjs; the worst-first status rank stays in the stack layer
// (stack-packs-cli.cjs), and review code imports it from there.

const fs = require('fs');
const path = require('path');
const { validate } = require('../json-schema-lite.cjs');

const SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas');

const RESULT_KINDS = Object.freeze(['verify', 'impact', 'standup']);

const cache = new Map();

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** The parsed schema for a result kind, read once and frozen. Throws on a kind outside RESULT_KINDS. */
function schemaFor(kind) {
  if (!RESULT_KINDS.includes(kind)) {
    throw new Error(`unknown result kind ${JSON.stringify(kind)}; expected one of: ${RESULT_KINDS.join(', ')}`);
  }
  if (!cache.has(kind)) {
    const file = path.join(SCHEMA_DIR, `${kind}-result.schema.json`);
    cache.set(kind, deepFreeze(JSON.parse(fs.readFileSync(file, 'utf8'))));
  }
  return cache.get(kind);
}

/** validateResult(kind, value) -> [{ path, msg }]; an empty array means the document is valid. */
function validateResult(kind, value) {
  return validate(value, schemaFor(kind));
}

module.exports = { validateResult, schemaFor, RESULT_KINDS };
