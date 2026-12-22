'use strict';
// Objective 84, TRD 84-03 (FND-05) — the pack-to-core result documents: what a pack's `impact` and `standup` hooks print,
// the optional evidence / fingerprint / confidence keys on a verify finding, and the subset guard that keeps every
// schema inside the keywords json-schema-lite really enforces.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { validateResult, schemaFor, RESULT_KINDS } = require('./result-schemas.cjs');
const { finding, verifyResult, impactResult, standupResult } = require('../__fixtures__/review-results.cjs');

const SCHEMA_DIR = path.join(__dirname, '..', '..', '..', 'schemas');

/** The paths of every issue, for an assertion that names where a document is wrong. */
function pathsOf(issues) {
  return issues.map((i) => i.path);
}

describe('impact-result', () => {
  test('a complete impact result validates, and so does a skipped one with a reason', () => {
    assert.deepEqual(validateResult('impact', impactResult()), []);
    assert.deepEqual(
      validateResult('impact', { status: 'skipped', reason: 'no engine for this change' }),
      []
    );
  });

  test('a missing status and an unknown status are each reported at status', () => {
    const missing = impactResult();
    delete missing.status;
    assert.deepEqual(pathsOf(validateResult('impact', missing)), ['status']);
    assert.deepEqual(pathsOf(validateResult('impact', impactResult({ status: 'ok' }))), ['status']);
  });

  test('a symbol without a file, or starting at line 0, is reported at that symbol', () => {
    const noFile = impactResult({ symbols: [{ name: 'add' }] });
    assert.deepEqual(pathsOf(validateResult('impact', noFile)), ['symbols[0].file']);
    const lineZero = impactResult({ symbols: [{ file: 'src/a.js', name: 'add', start_line: 0 }] });
    assert.deepEqual(pathsOf(validateResult('impact', lineZero)), ['symbols[0].start_line']);
  });

  test('a dependent label is a lowercase token; name-match is a valid label', () => {
    const bad = impactResult({ dependents: [{ file: 'src/b.js', of: 'add', via: 'Name Match' }] });
    assert.deepEqual(pathsOf(validateResult('impact', bad)), ['dependents[0].via']);
    const reserved = impactResult({ dependents: [{ file: 'src/b.js', of: 'add', via: 'name-match' }] });
    assert.deepEqual(validateResult('impact', reserved), []);
  });

  test('a widen entry needs a reason; its path is optional', () => {
    const ok = impactResult({ widen: [{ reason: 'lockfile changed', path: 'package-lock.json' }] });
    assert.deepEqual(validateResult('impact', ok), []);
    const noReason = impactResult({ widen: [{ path: 'package-lock.json' }] });
    assert.deepEqual(pathsOf(validateResult('impact', noReason)), ['widen[0].reason']);
  });
});

describe('standup-result', () => {
  test('a complete standup result validates, and every declared phase is accepted', () => {
    assert.deepEqual(validateResult('standup', standupResult()), []);
    for (const phase of ['toolchain', 'install', 'setup', 'services', 'run', 'ready', 'seed', 'test', 'teardown']) {
      assert.deepEqual(validateResult('standup', standupResult({ phase })), [], `phase ${phase}`);
    }
  });

  test('a phase outside the declared list is reported at phase', () => {
    assert.deepEqual(pathsOf(validateResult('standup', standupResult({ phase: 'deploy' }))), ['phase']);
  });

  test('a readiness kind outside service, tcp, http, log is reported', () => {
    const bad = standupResult({ readiness: [{ kind: 'ping', status: 'pass' }] });
    assert.deepEqual(pathsOf(validateResult('standup', bad)), ['readiness[0].kind']);
  });

  test('an endpoint without a url is reported at that endpoint', () => {
    const bad = standupResult({ endpoints: [{ name: 'app' }] });
    assert.deepEqual(pathsOf(validateResult('standup', bad)), ['endpoints[0].url']);
  });
});

describe('verify-result finding keys', () => {
  test('evidence, fingerprint and confidence are accepted on a finding', () => {
    const f = finding({
      evidence: [{ kind: 'test', artifact: 'junit.xml' }],
      fingerprint: 'f0a1b2c3d4e5',
      confidence: 0.8,
    });
    assert.deepEqual(validateResult('verify', verifyResult({ findings: [f] })), []);
  });

  test('an unknown evidence kind, an empty fingerprint and a negative confidence are each reported', () => {
    const badKind = finding({ evidence: [{ kind: 'opinion' }] });
    assert.deepEqual(pathsOf(validateResult('verify', verifyResult({ findings: [badKind] }))), ['findings[0].evidence[0].kind']);
    const emptyPrint = finding({ fingerprint: '' });
    assert.deepEqual(pathsOf(validateResult('verify', verifyResult({ findings: [emptyPrint] }))), ['findings[0].fingerprint']);
    const negative = finding({ confidence: -0.1 });
    assert.deepEqual(pathsOf(validateResult('verify', verifyResult({ findings: [negative] }))), ['findings[0].confidence']);
  });

  test('a v1 finding with only severity and message still validates', () => {
    const v1 = { severity: 'error', message: 'broken' };
    assert.deepEqual(validateResult('verify', verifyResult({ findings: [v1] })), []);
  });

  test('all four evidence kinds are accepted', () => {
    for (const kind of ['test', 'flow', 'check', 'agreement']) {
      const f = finding({ evidence: [{ kind }] });
      assert.deepEqual(validateResult('verify', verifyResult({ findings: [f] })), [], `kind ${kind}`);
    }
  });

  test('pack verify output stays contract 1: skipped is a step status, never the top-level status', () => {
    assert.deepEqual(pathsOf(validateResult('verify', { status: 'skipped' })), ['status']);
    assert.deepEqual(
      validateResult('verify', { status: 'pass', steps: [{ name: 'unit', status: 'skipped' }] }),
      []
    );
  });
});

describe('validateResult', () => {
  test('a known kind validates; an unknown kind throws naming the known kinds', () => {
    assert.deepEqual(validateResult('impact', impactResult()), []);
    assert.throws(() => validateResult('nope', {}), (err) => {
      assert.match(err.message, /"nope"/);
      for (const kind of RESULT_KINDS) assert.ok(err.message.includes(kind), `message names ${kind}`);
      return true;
    });
  });

  test('RESULT_KINDS is frozen and lists verify, impact, standup', () => {
    assert.deepEqual([...RESULT_KINDS], ['verify', 'impact', 'standup']);
    assert.ok(Object.isFrozen(RESULT_KINDS));
  });

  test('schemaFor returns the parsed schema, cached, and refuses an unknown kind', () => {
    assert.equal(schemaFor('impact'), schemaFor('impact'));
    assert.equal(schemaFor('standup').type, 'object');
    assert.throws(() => schemaFor('nope'), /verify, impact, standup/);
  });

  test('a non-object result is reported rather than thrown', () => {
    assert.ok(validateResult('impact', 'pass').length > 0);
    assert.ok(validateResult('standup', null).length > 0);
  });
});

describe('result schema text', () => {
  test('the two new schemas name no stack', () => {
    for (const name of ['impact-result', 'standup-result']) {
      const text = fs.readFileSync(path.join(SCHEMA_DIR, `${name}.schema.json`), 'utf8');
      assert.doesNotMatch(text, /flutter|\bdart\b|maestro|playwright|pubspec/i, name);
    }
  });

  test('each new schema is valid JSON with the verify-result header keys', () => {
    for (const name of ['impact-result', 'standup-result']) {
      const schema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, `${name}.schema.json`), 'utf8'));
      assert.equal(schema.$id, `https://aoforge.aocyber.ai/schemas/${name}/v1`);
      assert.equal(schema.schema_version, 1);
      assert.deepEqual(schema.required, ['status']);
      assert.equal(schema.type, 'object');
      assert.notEqual(schema.additionalProperties, false, 'later optional keys stay compatible');
    }
  });
});

/** Every `status` enum declared anywhere in a schema: top level, steps items, readiness items. */
function statusEnums(node, ptr = '') {
  const out = [];
  if (node === null || typeof node !== 'object') return out;
  if (node.properties && node.properties.status && Array.isArray(node.properties.status.enum)) {
    out.push({ path: ptr || '(root)', values: node.properties.status.enum });
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'enum' || key === 'required') continue;
    out.push(...statusEnums(value, ptr ? `${ptr}.${key}` : key));
  }
  return out;
}

describe('status rank', () => {
  const { STATUS_RANK, mergeStatus } = require('../stack-packs-cli.cjs');

  // Every status any result schema allows, with where it was declared.
  const declared = RESULT_KINDS.flatMap((kind) => statusEnums(schemaFor(kind)).map((e) => ({ kind, ...e })));
  const allStatuses = [...new Set(declared.flatMap((e) => e.values))];

  test('the schemas declare status enums at the places the rank must cover', () => {
    const where = declared.map((e) => `${e.kind}:${e.path}`);
    for (const expected of [
      'verify:(root)', 'verify:properties.steps.items',
      'impact:(root)', 'standup:(root)', 'standup:properties.readiness.items',
    ]) {
      assert.ok(where.includes(expected), `${expected} in ${where.join(', ')}`);
    }
  });

  test('every status a result schema allows has its own rank, and only pass ranks 0', () => {
    for (const status of allStatuses) {
      assert.ok(Object.prototype.hasOwnProperty.call(STATUS_RANK, status), `${status} has a rank`);
      if (status === 'pass') assert.equal(STATUS_RANK[status], 0);
      else assert.ok(STATUS_RANK[status] > 0, `${status} ranks above pass`);
    }
    assert.deepEqual(Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] === 0), ['pass']);
  });

  test('merging pass with any other status never yields pass', () => {
    for (const status of allStatuses.filter((s) => s !== 'pass')) {
      assert.equal(mergeStatus(['pass', status]), status, `pass then ${status}`);
      assert.equal(mergeStatus([status, 'pass']), status, `${status} then pass`);
    }
  });

  test('the order is error > missing > skipped > fail > pass', () => {
    assert.equal(mergeStatus(['fail', 'skipped']), 'skipped');
    assert.equal(mergeStatus(['skipped', 'missing']), 'missing');
    assert.equal(mergeStatus(['missing', 'error']), 'error');
    assert.equal(mergeStatus(['skipped', 'pass', 'fail']), 'skipped');
  });

  test('an unknown status merges as error, never as pass; an empty list is pass', () => {
    assert.equal(mergeStatus(['pass', 'bogus']), 'error');
    assert.equal(mergeStatus(['bogus']), 'error');
    assert.equal(mergeStatus(['fail', 'bogus']), 'error');
    assert.equal(mergeStatus([undefined]), 'error');
    assert.equal(mergeStatus(['toString']), 'error', 'an inherited property name is not a status');
    assert.equal(mergeStatus([]), 'pass');
  });
});

// What json-schema-lite enforces (json-schema-lite.cjs header). A keyword outside this set is silently ignored, so a
// constraint written with it would be a lie.
const SUPPORTED = new Set([
  '$ref', 'type', 'const', 'enum', 'pattern', 'minLength', 'format', 'minimum', 'required', 'properties',
  'additionalProperties', 'propertyNames', 'items', 'uniqueItems', 'anyOf', 'oneOf',
]);
const ANNOTATION = new Set(['$schema', '$id', '$defs', 'title', 'description', 'schema_version']);

/** Every `{ path, keyword }` in a schema that json-schema-lite would ignore (or enforce only for one value of it). */
function unsupportedKeywords(node, ptr = '') {
  const out = [];
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return out;
  for (const [key, value] of Object.entries(node)) {
    const here = ptr ? `${ptr}.${key}` : key;
    if (ANNOTATION.has(key)) {
      if (key === '$defs') {
        for (const [name, def] of Object.entries(value)) out.push(...unsupportedKeywords(def, `${here}.${name}`));
      }
      continue;
    }
    if (!SUPPORTED.has(key)) {
      out.push({ path: here, keyword: key });
      continue;
    }
    if (key === 'format' && value !== 'date') out.push({ path: here, keyword: `format:${value}` });
    if (key === 'properties') {
      for (const [name, sub] of Object.entries(value)) out.push(...unsupportedKeywords(sub, `${here}.${name}`));
    } else if (key === 'items' || key === 'propertyNames' || (key === 'additionalProperties' && typeof value === 'object')) {
      out.push(...unsupportedKeywords(value, here));
    } else if (key === 'anyOf' || key === 'oneOf') {
      value.forEach((sub, i) => out.push(...unsupportedKeywords(sub, `${here}[${i}]`)));
    }
  }
  return out;
}

describe('json-schema-lite subset', () => {
  test('the impact, standup and verify-result schemas use only keywords json-schema-lite enforces', () => {
    for (const kind of ['impact', 'standup', 'verify']) {
      assert.deepEqual(unsupportedKeywords(schemaFor(kind)), [], `${kind}-result.schema.json`);
    }
  });

  test('a keyword it ignores, placed in a copy, is reported', () => {
    const copy = JSON.parse(JSON.stringify(schemaFor('verify')));
    copy.properties.findings.items.properties.confidence = { type: 'number', minimum: 0, maximum: 1 };
    assert.deepEqual(unsupportedKeywords(copy), [
      { path: 'properties.findings.items.properties.confidence.maximum', keyword: 'maximum' },
    ]);
  });

  test('a format other than date is reported', () => {
    const copy = { type: 'object', properties: { at: { type: 'string', format: 'date-time' } } };
    assert.deepEqual(unsupportedKeywords(copy), [{ path: 'properties.at.format', keyword: 'format:date-time' }]);
  });
});
