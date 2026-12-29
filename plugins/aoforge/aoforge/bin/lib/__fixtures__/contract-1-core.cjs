'use strict';

// FROZEN. Do not edit. The contract-1 core of release aoforge--v3.1.1, kept so the compatibility tests
// (stack-pack-contract.test.cjs) can ask what a core that predates contract 2 does with a contract-2 pack.
//
// Source: `git show aoforge--v3.1.1:plugins/aoforge/aoforge/bin/lib/stack-packs.cjs`, the CONTRACT_VERSIONS
// line and validateManifest, copied verbatim. The only change is the schema it reads: the byte copy of that
// release's schema next to this file (stack-pack.contract-1.schema.json), so edits to the live schema never
// reach this fixture.

const fs = require('fs');
const path = require('path');
const { validate: schemaValidate } = require('../json-schema-lite.cjs');

const CONTRACT_VERSIONS_V1 = Object.freeze([1]);

let _schema = null;
function schemaV1() {
  if (!_schema) _schema = JSON.parse(fs.readFileSync(path.join(__dirname, 'stack-pack.contract-1.schema.json'), 'utf8'));
  return _schema;
}

function validateManifestV1(manifest) {
  const issues = schemaValidate(manifest, schemaV1()).map((e) => `${e.path || '(root)'}: ${e.msg}`);
  if (manifest && typeof manifest.contract === 'number' && !CONTRACT_VERSIONS_V1.includes(manifest.contract)) {
    issues.push(`contract ${manifest.contract} is not supported (core supports ${CONTRACT_VERSIONS_V1.join(', ')})`);
  }
  return issues;
}

module.exports = { CONTRACT_VERSIONS_V1, validateManifestV1 };
