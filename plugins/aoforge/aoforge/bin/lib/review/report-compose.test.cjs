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
const { fingerprint, findingMarker, parseFindingMarkers, annotationTag, STICKY_MARKER, isStickyBody } = require('./fingerprint.cjs');
const { sha, patch, prFile, finding, advisoryFinding, target, reportInput } = require('../__fixtures__/review-report-fixtures.cjs');

const {
  validateReportInput, classify, conclude,
  buildCheckRun, buildReview, buildFallback, buildSuperseded, capText,
  CHECK_NAME, EXTERNAL_ID, STATUS_CONTEXT, TEXT_MAX, COMMENT_MAX,
} = compose;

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

// ---------------------------------------------------------------------------------------------------------------
// Task 2: payloads and caps

const IDENTITY = { describe: 'the workflow token of example-org/example-repo' };
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Classify, conclude and return everything a builder takes. */
function prep(over = {}, required = false) {
  const input = reportInput(over);
  const classified = classify(input, DIFF);
  const verdict = conclude({ posted: classified.posted, targets: input.targets, required });
  return { input, classified, verdict, identity: IDENTITY };
}

describe('constants', () => {
  test('the names, the context and the limits are the ones GitHub and the poster rely on', () => {
    assert.equal(CHECK_NAME, 'AOForge Review');
    assert.equal(EXTERNAL_ID, 'aoforge-review');
    assert.equal(STATUS_CONTEXT, 'aoforge/review');
    assert.equal(TEXT_MAX, 65535);
    assert.equal(COMMENT_MAX, 65536);
    assert.equal(compose.STATUS_DESCRIPTION_MAX, 140);
    assert.equal(compose.ANNOTATION_TITLE_MAX, 255);
    assert.equal(compose.ANNOTATION_MESSAGE_MAX, 4000);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 5: the check run

describe('buildCheckRun', () => {
  test('it is the completed AOForge Review check for the full head SHA, with the verdict', () => {
    const run = buildCheckRun(prep({ targets: [target(), target({ id: 'e2e', status: 'skipped', reason: 'no review host' })] }));
    assert.equal(run.name, 'AOForge Review');
    assert.equal(run.external_id, 'aoforge-review');
    assert.equal(run.status, 'completed');
    assert.equal(run.conclusion, 'neutral');
    assert.equal(run.head_sha, sha('a'));
    assert.deepEqual(Object.keys(run.output), ['title', 'summary', 'text']);
  });

  test('the title names the conclusion and the counts', () => {
    const two = buildCheckRun(prep({ findings: [finding(), finding({ message: 'second claim' })] }));
    assert.equal(two.output.title, 'AOForge Review: neutral - 2 findings');
    const none = buildCheckRun(prep({ findings: [] }));
    assert.equal(none.output.title, 'AOForge Review: success - no findings');
    const skipped = buildCheckRun(prep({ findings: [], targets: [target({ status: 'skipped' })] }));
    assert.equal(skipped.output.title, 'AOForge Review: neutral - no findings, incomplete: 1 target skipped');
    const mixed = buildCheckRun(prep({
      findings: [],
      targets: [target({ id: 'a', status: 'skipped' }), target({ id: 'b', status: 'error' })],
    }));
    assert.match(mixed.output.title, /incomplete: 2 targets not passed$/);
  });

  test('the summary carries the full head SHA, the identity, the verdict, each non-pass target and each advisory item', () => {
    const { summary } = buildCheckRun(prep({
      findings: [finding(), finding({ message: 'unbacked claim', evidence: [] })],
      advisory: [advisoryFinding()],
      targets: [target(), target({ id: 'e2e', status: 'skipped', reason: 'no review host' })],
      summary: 'Reviewed one file.',
    })).output;
    assert.equal(summary.split('\n')[0].includes(sha('a')), true, 'the head SHA is on the first line');
    assert.ok(summary.includes(IDENTITY.describe));
    assert.ok(summary.includes('Reviewed one file.'));
    assert.ok(summary.includes('e2e: skipped (no review host)'), 'the verdict reason');
    assert.match(summary, /\| e2e \| skipped \| no review host \|/);
    assert.match(summary, /\| unit \| pass \|/);
    assert.ok(summary.includes('unbacked claim'), 'an unbacked finding is listed in the advisory lane');
    assert.ok(summary.includes('no evidence'));
    assert.ok(summary.includes('consider naming the magic number'), 'an advisory finding is listed');
    assert.match(summary, /error 1/);
  });

  test('a clean report says nothing was posted', () => {
    const { summary, text } = buildCheckRun(prep({ findings: [] })).output;
    assert.match(summary, /Posted findings: none/);
    assert.equal(text, 'No findings were posted.');
  });

  test('the text lists each posted finding with file, line, rule, message and evidence', () => {
    const { text } = buildCheckRun(prep()).output;
    for (const part of ['src/a.js', '11', 'logic', 'add returns NaN for an empty list', 'test', 'junit.xml', 'test/a.test.js::adds failed']) {
      assert.ok(text.includes(part), `text names ${part}`);
    }
  });

  test('an annotation per posted finding with a line, levelled by severity, tagged with its fingerprint', () => {
    const run = buildCheckRun(prep({
      findings: [
        finding({ severity: 'error', line: 11, message: 'an error' }),
        finding({ severity: 'warning', line: 10, message: 'a warning' }),
        finding({ severity: 'info', line: 9, message: 'a note' }),
      ],
    }));
    assert.deepEqual(run.annotations.map((a) => a.annotation_level), ['failure', 'warning', 'notice']);
    const classified = classify(reportInput({
      findings: [
        finding({ severity: 'error', line: 11, message: 'an error' }),
        finding({ severity: 'warning', line: 10, message: 'a warning' }),
        finding({ severity: 'info', line: 9, message: 'a note' }),
      ],
    }), DIFF);
    run.annotations.forEach((a, i) => {
      assert.equal(a.path, 'src/a.js');
      assert.equal(a.start_line, a.end_line);
      assert.equal(a.raw_details, annotationTag(classified.posted[i].fingerprint));
      assert.equal(a.title, 'logic');
    });
    assert.deepEqual(run.annotations.map((a) => a.start_line), [11, 10, 9]);
    assert.deepEqual(run.annotations.map((a) => a.message), ['an error', 'a warning', 'a note']);
  });

  test('a body-placed finding with a line still gets an annotation; one with no line does not', () => {
    const noLine = finding({ message: 'no line here' });
    delete noLine.line;
    const noFile = finding({ message: 'no file here' });
    delete noFile.file;
    const run = buildCheckRun(prep({ findings: [finding({ line: 40, message: 'outside the hunk' }), noLine, noFile] }));
    assert.deepEqual(run.annotations.map((a) => a.message), ['outside the hunk']);
    assert.ok(run.output.text.includes('no line here'), 'the unannotated finding is still in the text');
  });

  test('an advisory finding and an unbacked finding never become an annotation', () => {
    const run = buildCheckRun(prep({
      findings: [finding({ message: 'unbacked', evidence: [] })],
      advisory: [advisoryFinding({ severity: 'error' })],
    }));
    assert.deepEqual(run.annotations, []);
    assert.equal(run.conclusion, 'success');
  });

  test('the title falls back from rule to tool', () => {
    const f = finding();
    delete f.rule;
    assert.equal(buildCheckRun(prep({ findings: [f] })).annotations[0].title, 'unit');
  });

  test('120 posted findings with lines make 120 annotations (paging is the poster\'s job)', () => {
    const findings = Array.from({ length: 120 }, (_, i) => finding({ message: `claim number ${i}`, line: 8 + (i % 4) }));
    assert.equal(buildCheckRun(prep({ findings })).annotations.length, 120);
  });

  test('the input is not changed and the summary needs no identity', () => {
    const p = prep();
    const before = JSON.stringify(p.input);
    const run = buildCheckRun({ input: p.input, classified: p.classified, verdict: p.verdict });
    assert.equal(JSON.stringify(p.input), before);
    assert.doesNotMatch(run.output.summary, /Posted as/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 6: caps

describe('capText', () => {
  test('a string that fits is returned unchanged', () => {
    assert.equal(capText('short', 10), 'short');
    assert.equal(capText('exactly ten', 11), 'exactly ten');
  });

  test('a longer string keeps the head and ends with the note, within max', () => {
    const out = capText('a'.repeat(100), 30, '[cut]');
    assert.equal(out, `${'a'.repeat(25)}[cut]`);
    assert.ok(out.length <= 30);
  });

  test('the default note points at the run artifact', () => {
    const out = capText('x'.repeat(200000), TEXT_MAX);
    assert.ok(out.length <= TEXT_MAX);
    assert.ok(out.endsWith('the full list is in the run artifact'));
  });

  test('an emoji straddling the cut never leaves a lone surrogate', () => {
    const split = capText(`${'a'.repeat(14)}\u{1F600}${'b'.repeat(50)}`, 20, '[cut]');
    assert.equal(split, `${'a'.repeat(14)}[cut]`);
    assert.doesNotMatch(split, LONE_SURROGATE);
    const fits = capText(`${'a'.repeat(13)}\u{1F600}${'b'.repeat(50)}`, 20, '[cut]');
    assert.equal(fits, `${'a'.repeat(13)}\u{1F600}[cut]`);
    assert.doesNotMatch(fits, LONE_SURROGATE);
  });

  test('a string of nothing but emoji stays within max in UTF-16 units', () => {
    const out = capText('\u{1F600}'.repeat(100000), 1001, '...');
    assert.ok(out.length <= 1001);
    assert.doesNotMatch(out, LONE_SURROGATE);
    assert.ok(out.endsWith('...'));
  });

  test('a note longer than max is itself cut', () => {
    assert.equal(capText('abcdefgh', 2, '...'), '..');
    assert.equal(capText('abcdefgh', 3, '...'), '...');
  });

  test('a missing text is the empty string', () => {
    assert.equal(capText(undefined, 10), '');
    assert.equal(capText(null, 10), '');
  });
});

describe('check-run caps', () => {
  function oversized() {
    const findings = Array.from({ length: 2000 }, (_, i) => finding({ message: `claim number ${i}`, line: 8 + (i % 4) }));
    findings[7] = finding({ message: 'm'.repeat(200000), line: 9 });
    return prep({ findings, advisory: Array.from({ length: 3000 }, (_, i) => advisoryFinding({ message: `advice ${i}` })) });
  }

  test('summary and text stay within 65,535 characters and the summary still begins with the head SHA', () => {
    const { output } = buildCheckRun(oversized());
    assert.ok(output.summary.length <= 65535, `summary ${output.summary.length}`);
    assert.ok(output.text.length <= 65535, `text ${output.text.length}`);
    assert.ok(output.summary.split('\n')[0].includes(sha('a')));
    assert.ok(output.text.endsWith('the full list is in the run artifact'));
    assert.ok(output.summary.endsWith('the full list is in the run artifact'));
    assert.match(output.summary, /neutral/, 'the verdict survives the cut');
  });

  test('the title stays within 255 characters', () => {
    const reason = 'r'.repeat(5000);
    const run = buildCheckRun(prep({ findings: [], targets: [target({ id: 'i'.repeat(400), status: 'skipped', reason })] }));
    assert.ok(run.output.title.length <= 255);
  });

  test('an annotation title is at most 255 characters and its message at most 4,000', () => {
    const run = buildCheckRun(prep({ findings: [finding({ rule: 'r'.repeat(1000), message: 'm'.repeat(10000) })] }));
    assert.equal(run.annotations.length, 1);
    assert.ok(run.annotations[0].title.length <= 255);
    assert.ok(run.annotations[0].message.length <= 4000);
    assert.equal(run.annotations[0].raw_details.length, 'aoforge-fp='.length + 16, 'the tag is never cut');
  });

  test('an oversized report summary does not push the verdict out', () => {
    const { summary } = buildCheckRun(prep({ summary: 's'.repeat(100000), targets: [target({ status: 'skipped', reason: 'no runner' })] })).output;
    assert.ok(summary.length <= 65535);
    assert.ok(summary.includes('unit: skipped (no runner)'));
    assert.ok(summary.includes('| unit | skipped | no runner |'));
  });

  test('a pipe or a newline in a target cell cannot break the table', () => {
    const { summary } = buildCheckRun(prep({ targets: [target({ id: 'a|b', status: 'fail', reason: 'line one\nline two' })] })).output;
    assert.match(summary, /\| a\\\|b \| fail \| line one line two \|/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 7: the review

function allBodies(payload) {
  return [payload.body, ...payload.comments.map((c) => c.body)].join('\n');
}

describe('buildReview', () => {
  test('a clean report builds no review', () => {
    const { payload, counts } = buildReview(prep({ findings: [] }));
    assert.equal(payload, null);
    assert.deepEqual(counts, { inline: 0, body: 0, skipped: 0 });
  });

  test('a report with only advisory and unbacked findings builds no review', () => {
    const { payload } = buildReview(prep({ findings: [finding({ evidence: [] })], advisory: [advisoryFinding()] }));
    assert.equal(payload, null);
  });

  test('every posted fingerprint already posted builds no review and counts the skips', () => {
    const p = prep({ findings: [finding(), finding({ message: 'second claim', line: 40 })] });
    const already = new Set(p.classified.posted.map((x) => x.fingerprint));
    const { payload, counts } = buildReview({ ...p, alreadyPosted: already });
    assert.equal(payload, null);
    assert.deepEqual(counts, { inline: 0, body: 0, skipped: 2 });
  });

  test('the payload has no event, names the head commit and puts an in-diff finding inline with its marker', () => {
    const p = prep();
    const { payload, counts } = buildReview(p);
    assert.deepEqual(Object.keys(payload).sort(), ['body', 'comments', 'commit_id']);
    assert.equal('event' in payload, false);
    assert.equal(payload.commit_id, sha('a'));
    assert.equal(payload.comments.length, 1);
    const [c] = payload.comments;
    assert.equal(c.path, 'src/a.js');
    assert.equal(c.line, 11);
    assert.equal(c.side, 'RIGHT');
    assert.ok(c.body.includes('**error** add returns NaN for an empty list'));
    assert.ok(c.body.includes('Evidence: test (junit.xml): test/a.test.js::adds failed'));
    assert.ok(c.body.trimEnd().endsWith(findingMarker(p.classified.posted[0].fingerprint)));
    assert.deepEqual(counts, { inline: 1, body: 0, skipped: 0 });
    assert.equal(payload.body, 'AOForge Review of aaaaaaa: 1 new finding');
  });

  test('a finding outside the diff goes in the body with its marker, and the markers read back exactly', () => {
    const p = prep({
      findings: [
        finding({ message: 'inline claim' }),
        finding({ message: 'outside claim', line: 40, severity: 'warning' }),
        finding({ message: 'other file claim', file: 'src/other.js', line: 3 }),
        finding({ message: 'unbacked claim', evidence: [] }),
      ],
      advisory: [advisoryFinding()],
    });
    const { payload, counts } = buildReview(p);
    assert.equal(payload.comments.length, 1);
    assert.match(payload.body, /^AOForge Review of aaaaaaa: 3 new findings\n/);
    assert.ok(payload.body.includes('Findings outside the diff'));
    assert.ok(payload.body.includes('src/a.js:40'));
    assert.ok(payload.body.includes('**warning** outside claim'));
    assert.ok(payload.body.includes('src/other.js:3'));
    assert.ok(!payload.body.includes('unbacked claim'));
    assert.deepEqual(counts, { inline: 1, body: 2, skipped: 0 });
    // the body is read before the comments, so compare as sets
    assert.deepEqual(parseFindingMarkers(allBodies(payload)).sort(), p.classified.posted.map((x) => x.fingerprint).sort());
  });

  test('a body-placed finding with no line is listed by file alone, and with no file by message alone', () => {
    const noLine = finding({ message: 'no line claim' });
    delete noLine.line;
    const noFile = finding({ message: 'no file claim' });
    delete noFile.file;
    delete noFile.line;
    const { payload } = buildReview(prep({ findings: [noLine, noFile] }));
    assert.match(payload.body, /- `src\/a\.js` \*\*error\*\* no line claim <!-- aoforge:finding fp=[0-9a-f]{16} -->/);
    assert.match(payload.body, /- \*\*error\*\* no file claim <!-- aoforge:finding fp=[0-9a-f]{16} -->/);
  });

  test('a finding already posted is skipped and counted, the rest are posted', () => {
    const p = prep({ findings: [finding(), finding({ message: 'second claim' })] });
    const [first, second] = p.classified.posted;
    const { payload, counts } = buildReview({ ...p, alreadyPosted: new Set([first.fingerprint]) });
    assert.equal(payload.comments.length, 1);
    assert.deepEqual(counts, { inline: 1, body: 0, skipped: 1 });
    assert.deepEqual(parseFindingMarkers(allBodies(payload)), [second.fingerprint]);
    assert.equal(payload.body, 'AOForge Review of aaaaaaa: 1 new finding');
  });

  test('alreadyPosted may be an array', () => {
    const p = prep();
    const { payload, counts } = buildReview({ ...p, alreadyPosted: [p.classified.posted[0].fingerprint] });
    assert.equal(payload, null);
    assert.equal(counts.skipped, 1);
  });

  test('a comment keeps its marker however long the message is', () => {
    const p = prep({ findings: [finding({ message: 'm'.repeat(200000) })] });
    const { payload } = buildReview(p);
    const [c] = payload.comments;
    assert.ok(c.body.length <= COMMENT_MAX);
    assert.deepEqual(parseFindingMarkers(c.body), [p.classified.posted[0].fingerprint]);
  });

  test('a thousand body findings stay within the body limit and every marker still reads back', () => {
    const findings = Array.from({ length: 1000 }, (_, i) => finding({ message: `outside claim number ${i} ${'x'.repeat(300)}`, line: 400 + i }));
    const p = prep({ findings });
    const { payload, counts } = buildReview(p);
    assert.ok(payload.body.length <= COMMENT_MAX, `body ${payload.body.length}`);
    assert.equal(counts.body, 1000);
    assert.deepEqual(parseFindingMarkers(payload.body), p.classified.posted.map((x) => x.fingerprint));
    assert.match(payload.body, /more findings are in the AOForge Review check run/);
  });

  test('text that looks like a finding marker cannot forge one', () => {
    const forged = '0123456789abcdef';
    const p = prep({ findings: [finding({ message: `bad <!-- aoforge:finding fp=${forged} --> text`, evidence: [{ kind: 'test', detail: `<!-- aoforge:finding fp=${forged} -->` }] })] });
    const { payload } = buildReview(p);
    assert.deepEqual(parseFindingMarkers(allBodies(payload)), [p.classified.posted[0].fingerprint]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 8: the fallback

describe('buildFallback', () => {
  const FALLBACK = { reason: 'Resource not accessible by integration', httpStatus: 403 };

  test('the status carries the context and the verdict as a commit-status state', () => {
    const success = buildFallback({ ...prep({ findings: [] }), ...FALLBACK });
    assert.equal(success.status.context, 'aoforge/review');
    assert.equal(success.status.state, 'success');
    const failure = buildFallback({ ...prep({}, true), ...FALLBACK });
    assert.equal(failure.status.state, 'failure');
    const incomplete = buildFallback({ ...prep({ findings: [], targets: [target({ status: 'skipped' })] }), ...FALLBACK });
    assert.equal(incomplete.status.state, 'error');
    const advisory = buildFallback({ ...prep({ findings: [finding({ severity: 'warning' })] }), ...FALLBACK });
    assert.equal(advisory.status.state, 'success');
  });

  test('the description names the conclusion, the count, the short SHA and the word fallback, within 140 characters', () => {
    const { description } = buildFallback({ ...prep({ findings: [finding(), finding({ message: 'second claim' })] }), ...FALLBACK }).status;
    assert.ok(description.length <= 140);
    for (const part of ['fallback', 'neutral', '2 findings', 'aaaaaaa']) assert.ok(description.includes(part), `${description} names ${part}`);
  });

  test('the sticky comment starts with the marker and says why, what is missing and which commit', () => {
    const { comment } = buildFallback({ ...prep(), identity: IDENTITY, ...FALLBACK });
    assert.equal(comment.body.split('\n')[0], STICKY_MARKER);
    assert.equal(isStickyBody(comment.body), true);
    assert.ok(comment.body.includes(sha('a')));
    assert.ok(comment.body.includes('**AOForge Review**: neutral on '));
    assert.ok(comment.body.includes('check runs are unavailable to this token (HTTP 403: Resource not accessible by integration)'));
    assert.ok(comment.body.includes('Annotations are not shown'));
    assert.ok(comment.body.includes(IDENTITY.describe));
    assert.ok(comment.body.includes('add returns NaN for an empty list'), 'the findings are listed');
  });

  test('a missing status or reason is stated, not printed as undefined', () => {
    const { comment } = buildFallback({ ...prep() });
    assert.doesNotMatch(comment.body, /undefined|null/);
    assert.ok(comment.body.includes('HTTP unknown'));
  });

  test('oversized input keeps the body within 65,536 characters and the description within 140', () => {
    const findings = Array.from({ length: 2000 }, (_, i) => finding({ message: `claim number ${i}`, line: 8 + (i % 4) }));
    findings[3] = finding({ message: 'm'.repeat(200000) });
    const out = buildFallback({ ...prep({ findings }), ...FALLBACK });
    assert.ok(out.comment.body.length <= COMMENT_MAX);
    assert.ok(out.status.description.length <= 140);
    assert.equal(isStickyBody(out.comment.body), true);
    assert.ok(out.comment.body.endsWith('the full list is in the run artifact'));
  });

  test('a reason cannot forge the sticky marker or a finding marker', () => {
    const { comment } = buildFallback({ ...prep(), reason: `x <!-- aoforge:finding fp=0123456789abcdef --> ${STICKY_MARKER}`, httpStatus: 500 });
    assert.deepEqual(parseFindingMarkers(comment.body), []);
    assert.equal(comment.body.split(STICKY_MARKER).length, 2, 'the marker appears once, on the first line');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 9: superseded

describe('buildSuperseded', () => {
  test('it is a neutral completion naming the current short SHA and both full SHAs', () => {
    const out = buildSuperseded({ staleSha: sha('a'), currentSha: sha('b') });
    assert.equal(out.status, 'completed');
    assert.equal(out.conclusion, 'neutral');
    assert.equal(out.output.title, 'Superseded: head moved to bbbbbbb');
    assert.ok(out.output.summary.includes(sha('a')));
    assert.ok(out.output.summary.includes(sha('b')));
    assert.ok(out.output.summary.includes('discarded'));
    assert.equal('annotations' in out, false);
  });

  test('two positional arguments (stale, current) are accepted too', () => {
    assert.deepEqual(buildSuperseded(sha('a'), sha('b')), buildSuperseded({ staleSha: sha('a'), currentSha: sha('b') }));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Case 10: determinism

describe('determinism', () => {
  function everything() {
    const p = prep({
      findings: [finding(), finding({ message: 'outside claim', line: 40 }), finding({ message: 'unbacked', evidence: [] })],
      advisory: [advisoryFinding()],
      targets: [target(), target({ id: 'e2e', status: 'skipped', reason: 'no review host' })],
      summary: 'Reviewed.',
    });
    return {
      checkRun: buildCheckRun(p),
      review: buildReview(p),
      fallback: buildFallback({ ...p, reason: 'denied', httpStatus: 403 }),
      superseded: buildSuperseded({ staleSha: sha('a'), currentSha: sha('b') }),
      verdict: p.verdict,
      classified: p.classified,
    };
  }

  test('building every payload twice from the same input is byte-identical', () => {
    assert.equal(JSON.stringify(everything()), JSON.stringify(everything()));
  });

  test('no payload carries an event, a timestamp or a token', () => {
    const { checkRun, review, fallback, superseded } = everything();
    for (const [name, value] of Object.entries({ checkRun, review, fallback, superseded })) {
      const json = JSON.stringify(value);
      assert.doesNotMatch(json, /"event"\s*:/, `${name}: no event key`);
      assert.doesNotMatch(json, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, `${name}: no timestamp`);
      assert.doesNotMatch(json, /gh[pousr]_[A-Za-z0-9]|github_pat_|Bearer /, `${name}: no credential`);
    }
  });
});
