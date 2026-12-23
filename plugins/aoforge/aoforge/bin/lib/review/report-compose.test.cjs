'use strict';
// Objective 86, TRD 86-03 (POST-01, POST-02, POST-03, POST-05, QUAL-02) — composing what `review report` posts: the
// report input document, which findings are posted and where, the conclusion, then (Task 2) the check-run, review,
// fallback and superseded payloads. Everything here is pure: hand-built fixtures, no GitHub, no clock.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const compose = require('./report-compose.cjs');
const { buildDiffMap } = require('./diff-hunks.cjs');
const { fingerprint } = require('./fingerprint.cjs');
const { sha, patch, prFile, finding, advisoryFinding, target, reportInput } = require('../__fixtures__/review-report-fixtures.cjs');

const { validateReportInput, classify, conclude } = compose;

const SCHEMA_FILE = path.join(__dirname, '..', '..', '..', 'schemas', 'review-report-input.schema.json');

function pathsOf(issues) {
  return issues.map((i) => i.path);
}

// ---------------------------------------------------------------------------------------------------------------
// Case 1: the input schema

describe('validateReportInput', () => {
  test('a complete report input validates', () => {
    assert.deepEqual(validateReportInput(reportInput()), []);
  });

  for (const key of ['pr', 'head_sha', 'findings', 'schema_version']) {
    test(`dropping ${key} is reported at ${key}`, () => {
      const doc = reportInput();
      delete doc[key];
      assert.deepEqual(pathsOf(validateReportInput(doc)), [key]);
    });
  }

  test('a head_sha that is not 40 lowercase hex characters is reported', () => {
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ head_sha: 'abc' }))), ['head_sha']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ head_sha: 'A'.repeat(40) }))), ['head_sha']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ head_sha: 'a'.repeat(41) }))), ['head_sha']);
  });

  test('an unknown top-level key is reported at that key', () => {
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ extra: 1 }))), ['extra']);
  });

  test('a finding with an unknown severity is reported at that finding', () => {
    const doc = reportInput({ findings: [finding({ severity: 'high' })] });
    assert.deepEqual(pathsOf(validateReportInput(doc)), ['findings[0].severity']);
  });

  test('a finding with an unknown key is accepted', () => {
    const doc = reportInput({ findings: [finding({ fix_available: true })] });
    assert.deepEqual(validateReportInput(doc), []);
  });

  test('a finding needs a non-empty message and a line of at least 1', () => {
    const noMessage = reportInput({ findings: [finding({ message: '' })] });
    assert.deepEqual(pathsOf(validateReportInput(noMessage)), ['findings[0].message']);
    const lineZero = reportInput({ findings: [finding({ line: 0 })] });
    assert.deepEqual(pathsOf(validateReportInput(lineZero)), ['findings[0].line']);
    const fractional = reportInput({ findings: [finding({ line: 1.5 })] });
    assert.deepEqual(pathsOf(validateReportInput(fractional)), ['findings[0].line']);
  });

  test('an advisory entry is held to the same finding shape', () => {
    assert.deepEqual(validateReportInput(reportInput({ advisory: [advisoryFinding()] })), []);
    const bad = reportInput({ advisory: [advisoryFinding({ severity: 'critical' })] });
    assert.deepEqual(pathsOf(validateReportInput(bad)), ['advisory[0].severity']);
  });

  test('an evidence entry needs a known kind', () => {
    const bad = reportInput({ findings: [finding({ evidence: [{ kind: 'opinion' }] })] });
    assert.deepEqual(pathsOf(validateReportInput(bad)), ['findings[0].evidence[0].kind']);
    for (const kind of ['test', 'flow', 'check', 'agreement']) {
      assert.deepEqual(validateReportInput(reportInput({ findings: [finding({ evidence: [{ kind }] })] })), [], kind);
    }
  });

  test('pr is an integer of at least 1; schema_version is exactly 1; repo is owner/name', () => {
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ pr: 0 }))), ['pr']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ pr: 7.5 }))), ['pr']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ schema_version: 2 }))), ['schema_version']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ repo: 'no-slash' }))), ['repo']);
    const noRepo = reportInput();
    delete noRepo.repo;
    assert.deepEqual(validateReportInput(noRepo), []);
  });

  test('a target needs an id and a known status, and takes no other key', () => {
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ targets: [{ status: 'pass' }] }))), ['targets[0].id']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ targets: [target({ status: 'ok' })] }))), ['targets[0].status']);
    assert.deepEqual(pathsOf(validateReportInput(reportInput({ targets: [target({ note: 'x' })] }))), ['targets[0].note']);
    for (const status of ['pass', 'fail', 'skipped', 'missing', 'error']) {
      const doc = reportInput({ targets: [target({ status, reason: 'why' })] });
      assert.deepEqual(validateReportInput(doc), [], status);
    }
  });

  test('a document that is not an object is reported rather than thrown', () => {
    assert.ok(validateReportInput(null).length > 0);
    assert.ok(validateReportInput('pass').length > 0);
    assert.ok(validateReportInput([]).length > 0);
  });
});

// What json-schema-lite enforces (json-schema-lite.cjs header). A keyword outside this set is silently ignored, so a
// constraint written with it would be a lie. Same set and walk as result-schemas.test.cjs.
const SUPPORTED = new Set([
  '$ref', 'type', 'const', 'enum', 'pattern', 'minLength', 'format', 'minimum', 'required', 'properties',
  'additionalProperties', 'propertyNames', 'items', 'uniqueItems', 'anyOf', 'oneOf',
]);
const ANNOTATION = new Set(['$schema', '$id', '$defs', 'title', 'description', 'schema_version']);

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

describe('review-report-input schema text', () => {
  const text = fs.readFileSync(SCHEMA_FILE, 'utf8');
  const schema = JSON.parse(text);

  test('it has the house header and a top level that refuses unknown keys', () => {
    assert.equal(schema.$id, 'https://aoforge.aocyber.ai/schemas/review-report-input/v1');
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.schema_version, 1);
    assert.equal(schema.type, 'object');
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual([...schema.required].sort(), ['findings', 'head_sha', 'pr', 'schema_version']);
  });

  test('it uses only keywords json-schema-lite enforces', () => {
    assert.deepEqual(unsupportedKeywords(schema), []);
  });

  test('the subset walk reports a keyword json-schema-lite ignores', () => {
    const copy = JSON.parse(text);
    copy.properties.findings.maxItems = 5;
    assert.deepEqual(unsupportedKeywords(copy), [{ path: 'properties.findings.maxItems', keyword: 'maxItems' }]);
  });

  test('it names no stack and no person', () => {
    assert.doesNotMatch(text, /flutter|\bdart\b|maestro|playwright|pubspec|@[a-z0-9-]+\.[a-z]/i);
  });

  test('the finding definition says the review computes the fingerprint itself', () => {
    assert.match(schema.$defs.finding.properties.fingerprint.description, /ignore/i);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 2 and 3: classification

const DIFF = buildDiffMap([prFile()]); // src/a.js: head lines 8-11 are in the hunk; heading `function add(a, b) {`
const HEADING = 'function add(a, b) {';

describe('classify', () => {
  test('an evidenced finding on a line inside the hunk is posted inline', () => {
    const { posted, advisory } = classify(reportInput(), DIFF);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].placement, 'inline');
    assert.equal(posted[0].reason, 'in-hunk');
    assert.deepEqual(advisory, []);
  });

  test('a posted entry carries the finding itself and its fingerprint', () => {
    const f = finding();
    const [entry] = classify(reportInput({ findings: [f] }), DIFF).posted;
    assert.equal(entry.finding, f);
    assert.match(entry.fingerprint, /^[0-9a-f]{16}$/);
  });

  test('an evidenced finding outside the hunk is posted in the body with the reason kept', () => {
    const { posted } = classify(reportInput({ findings: [finding({ line: 40 })] }), DIFF);
    assert.equal(posted[0].placement, 'body');
    assert.equal(posted[0].reason, 'outside-hunk');
  });

  test('an evidenced finding in a file that is not in the diff is posted in the body', () => {
    const { posted } = classify(reportInput({ findings: [finding({ file: 'src/other.js', line: 3 })] }), DIFF);
    assert.equal(posted[0].placement, 'body');
    assert.equal(posted[0].reason, 'file-not-in-diff');
  });

  test('an evidenced finding with no line is posted in the body', () => {
    const f = finding();
    delete f.line;
    const { posted } = classify(reportInput({ findings: [f] }), DIFF);
    assert.equal(posted[0].placement, 'body');
    assert.equal(posted[0].reason, 'no-line');
  });

  test('a finding with absent or empty evidence is advisory, "no evidence", and not posted', () => {
    const none = finding();
    delete none.evidence;
    const empty = finding({ message: 'another claim', evidence: [] });
    const { posted, advisory } = classify(reportInput({ findings: [none, empty] }), DIFF);
    assert.deepEqual(posted, []);
    assert.deepEqual(advisory.map((a) => a.why), ['no evidence', 'no evidence']);
    assert.equal(advisory[0].finding, none);
  });

  test('an input.advisory entry is advisory with why "advisory", even with evidence', () => {
    const withEvidence = finding({ message: 'has evidence but was filed advisory' });
    const { posted, advisory } = classify(reportInput({ findings: [], advisory: [advisoryFinding(), withEvidence] }), DIFF);
    assert.deepEqual(posted, []);
    assert.deepEqual(advisory.map((a) => a.why), ['advisory', 'advisory']);
    assert.equal(advisory[1].finding, withEvidence);
  });

  test('input order is kept: posted in findings order, advisory in findings order then input.advisory', () => {
    const a = finding({ message: 'first claim' });
    const b = finding({ message: 'second claim', line: 40 });
    const c = finding({ message: 'unbacked claim', evidence: [] });
    const adv = advisoryFinding();
    const { posted, advisory } = classify(reportInput({ findings: [a, c, b], advisory: [adv] }), DIFF);
    assert.deepEqual(posted.map((p) => p.finding.message), ['first claim', 'second claim']);
    assert.deepEqual(advisory.map((x) => x.finding.message), ['unbacked claim', adv.message]);
  });

  test('a supplied fingerprint is ignored and replaced by the computed one', () => {
    const supplied = 'f'.repeat(16);
    const { posted } = classify(reportInput({ findings: [finding({ fingerprint: supplied })] }), DIFF);
    assert.notEqual(posted[0].fingerprint, supplied);
    assert.equal(
      posted[0].fingerprint,
      fingerprint({ file: 'src/a.js', symbol: 'add', anchor: HEADING, rule: 'logic', message: 'add returns NaN for an empty list' })
    );
  });

  test('the rule falls back to the tool when the finding has no rule', () => {
    const f = finding();
    delete f.rule;
    const [entry] = classify(reportInput({ findings: [f] }), DIFF).posted;
    assert.equal(
      entry.fingerprint,
      fingerprint({ file: 'src/a.js', symbol: 'add', anchor: HEADING, rule: 'unit', message: 'add returns NaN for an empty list' })
    );
  });

  test('classify does not change its input', () => {
    const input = reportInput({ findings: [finding({ fingerprint: 'f'.repeat(16) })], advisory: [advisoryFinding()] });
    const before = JSON.stringify(input);
    classify(input, DIFF);
    assert.equal(JSON.stringify(input), before);
  });

  test('a missing findings or advisory list is treated as empty', () => {
    const { posted, advisory } = classify({ head_sha: sha('a') }, DIFF);
    assert.deepEqual(posted, []);
    assert.deepEqual(advisory, []);
  });
});

describe('classify anchor and fingerprint stability', () => {
  const noSymbol = () => {
    const f = finding();
    delete f.symbol;
    return f;
  };

  test('a symbol, when present, is the anchor', () => {
    const [entry] = classify(reportInput(), DIFF).posted;
    assert.equal(entry.anchor, 'add');
  });

  test('with no symbol, the hunk heading is the anchor', () => {
    const [entry] = classify(reportInput({ findings: [noSymbol()] }), DIFF).posted;
    assert.equal(entry.anchor, HEADING);
  });

  test('with no symbol and a line outside every hunk, the anchor is empty', () => {
    const f = noSymbol();
    f.line = 40;
    const [entry] = classify(reportInput({ findings: [f] }), DIFF).posted;
    assert.equal(entry.anchor, '');
  });

  test('the same finding moved down 4 lines in a second diff keeps its fingerprint', () => {
    const shifted = buildDiffMap([
      prFile({
        patch: patch([
          {
            oldStart: 8,
            newStart: 8,
            heading: HEADING,
            lines: [' const x = a;', ' const y = b;', ' let total = 0;', '+// a', '+// b', '+// c', '+// d', '+total = x + y;'],
          },
        ]),
      }),
    ]);
    const before = classify(reportInput({ findings: [noSymbol()] }), DIFF).posted[0];
    const moved = noSymbol();
    moved.line = 15;
    const after = classify(reportInput({ findings: [moved] }), shifted).posted[0];
    assert.equal(after.placement, 'inline');
    assert.equal(after.fingerprint, before.fingerprint);
  });

  test('a different rule or claim gives a different fingerprint', () => {
    const base = classify(reportInput({ findings: [noSymbol()] }), DIFF).posted[0].fingerprint;
    const otherRule = Object.assign(noSymbol(), { rule: 'security' });
    const otherClaim = Object.assign(noSymbol(), { message: 'add overflows for large lists' });
    assert.notEqual(classify(reportInput({ findings: [otherRule] }), DIFF).posted[0].fingerprint, base);
    assert.notEqual(classify(reportInput({ findings: [otherClaim] }), DIFF).posted[0].fingerprint, base);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 4: the conclusion

const posted = (severity) => ({ finding: finding({ severity }) });

describe('conclude', () => {
  test('no posted finding and every target passing is success', () => {
    const v = conclude({ posted: [], targets: [target(), target({ id: 'lint' })] });
    assert.equal(v.conclusion, 'success');
    assert.equal(v.incomplete, false);
    assert.deepEqual(v.reasons, []);
  });

  test('no targets at all is success', () => {
    assert.equal(conclude({ posted: [] }).conclusion, 'success');
    assert.equal(conclude({ posted: [], targets: [] }).conclusion, 'success');
  });

  test('one posted warning is neutral, and the reason counts it as advisory', () => {
    const v = conclude({ posted: [posted('warning')], targets: [target()] });
    assert.equal(v.conclusion, 'neutral');
    assert.equal(v.incomplete, false);
    assert.deepEqual(v.reasons, ['1 finding (advisory)']);
  });

  test('a posted error with required false is neutral', () => {
    const v = conclude({ posted: [posted('error'), posted('error')], required: false });
    assert.equal(v.conclusion, 'neutral');
    assert.deepEqual(v.reasons, ['2 findings (advisory)']);
  });

  test('a posted error with required true is failure, and the reason counts the error findings', () => {
    const v = conclude({ posted: [posted('error'), posted('warning')], required: true });
    assert.equal(v.conclusion, 'failure');
    assert.deepEqual(v.reasons, ['required: 1 evidenced error finding']);
  });

  test('a posted warning with required true is neutral', () => {
    const v = conclude({ posted: [posted('warning')], required: true });
    assert.equal(v.conclusion, 'neutral');
  });

  for (const status of ['skipped', 'missing', 'error', 'fail']) {
    test(`a target with status ${status} and no findings is neutral and incomplete, naming the target`, () => {
      const v = conclude({ posted: [], targets: [target(), target({ id: 'e2e', status, reason: 'review host down' })] });
      assert.equal(v.conclusion, 'neutral');
      assert.equal(v.incomplete, true);
      assert.deepEqual(v.reasons, [`e2e: ${status} (review host down)`]);
    });
  }

  test('a non-pass target without a reason is named by id and status alone', () => {
    const v = conclude({ posted: [], targets: [target({ id: 'unit', status: 'skipped' })] });
    assert.deepEqual(v.reasons, ['unit: skipped']);
  });

  test('a target with no status never concludes success', () => {
    const v = conclude({ posted: [], targets: [{ id: 'unit' }] });
    assert.equal(v.conclusion, 'neutral');
    assert.equal(v.incomplete, true);
  });

  test('an advisory-only report (nothing posted) is success', () => {
    const { posted: p } = classify(reportInput({ findings: [], advisory: [advisoryFinding()] }), DIFF);
    assert.equal(conclude({ posted: p, targets: [target()] }).conclusion, 'success');
  });

  test('required true, a posted error and a skipped target is failure, with both reasons', () => {
    const v = conclude({
      posted: [posted('error')],
      targets: [target({ id: 'unit', status: 'skipped', reason: 'no runner' })],
      required: true,
    });
    assert.equal(v.conclusion, 'failure');
    assert.equal(v.incomplete, true);
    assert.deepEqual(v.reasons, ['unit: skipped (no runner)', 'required: 1 evidenced error finding']);
  });

  test('the conclusion never reads an advisory entry: only the posted list decides', () => {
    const { posted: p, advisory } = classify(
      reportInput({ findings: [finding({ evidence: [] })], advisory: [advisoryFinding({ severity: 'error' })] }),
      DIFF
    );
    assert.equal(p.length, 0);
    assert.equal(advisory.length, 2);
    assert.equal(conclude({ posted: p, targets: [target()], required: true }).conclusion, 'success');
  });
});
