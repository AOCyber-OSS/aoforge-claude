'use strict';
// objective 86, TRD 86-01 (QUAL-02): fingerprint.cjs — a line-independent finding fingerprint and the hidden markers.
// Hand-built inputs only; the fixtures come from __fixtures__/review-report-fixtures.cjs.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fx = require('../__fixtures__/review-report-fixtures.cjs');

const MODULE = path.join(__dirname, 'fingerprint.cjs');
const fp = require('./fingerprint.cjs');

const HEX16 = /^[0-9a-f]{16}$/;
const A = 'abcdef0123456789';
const B = '0123456789abcdef';

describe('fingerprint', () => {
  test('1. returns 16 lowercase hex characters and is the same on every call and after a re-require', () => {
    const f = fx.finding();
    const first = fp.fingerprint(f);
    assert.match(first, HEX16);
    assert.equal(fp.fingerprint(f), first);
    delete require.cache[require.resolve(MODULE)];
    const fresh = require(MODULE);
    assert.equal(fresh.fingerprint(f), first);
  });

  test('1b. the algorithm is pinned: a known finding keeps a known fingerprint (posted fingerprints outlive a release)', () => {
    // sha256 of 'src/a.js\x1fadd\x1flogic\x1fadd returns nan for an empty list', first 16 hex, computed outside this module.
    assert.equal(fp.fingerprint(fx.finding()), 'fa0db856ca2bae9d');
  });

  test('2. two findings that differ only in line have the same fingerprint', () => {
    assert.equal(fp.fingerprint(fx.finding({ line: 10 })), fp.fingerprint(fx.finding({ line: 14 })));
    assert.equal(fp.fingerprint(fx.finding({ line: 10 })), fp.fingerprint(fx.finding({ line: undefined })));
  });

  describe('3. line references inside a claim do not matter', () => {
    const same = (a, b) => assert.equal(
      fp.fingerprint(fx.finding({ message: a })),
      fp.fingerprint(fx.finding({ message: b })),
      `${a} should equal ${b}`
    );

    test('line N, lines N-M and line N:C', () => {
      same('returns NaN at line 10', 'returns NaN at line 44');
      same('returns NaN at line 10', 'returns NaN at lines 10-12');
      same('returns NaN at line 10', 'returns NaN at line 10:4');
      same('returns NaN at lines 3 to 9', 'returns NaN at lines 30 to 90');
    });

    test('a trailing period after a removed reference does not leave a trailing space', () => {
      same('returns NaN at line 10.', 'returns NaN at line 44');
      same('returns NaN at line 10!', 'returns NaN at lines 10-12');
      assert.equal(fp.normaliseClaim('returns NaN at line 10.'), fp.normaliseClaim('returns NaN at line 44'));
    });

    test('L44 and L10-L12', () => {
      same('returns NaN (L44)', 'returns NaN (L12)');
      same('returns NaN (L10-L12)', 'returns NaN (L44)');
    });

    test('path:line and path:line:col', () => {
      same('returns NaN in src/a.js:10:4', 'returns NaN in src/a.js:12');
      same('returns NaN in src/a.js:10', 'returns NaN in src/a.js');
    });
  });

  test('4. case, backticks, inner and surrounding whitespace and a trailing period do not matter', () => {
    const a = fp.fingerprint(fx.finding({ message: '`add` returns NaN.' }));
    assert.equal(a, fp.fingerprint(fx.finding({ message: 'ADD   returns nan' })));
    assert.equal(a, fp.fingerprint(fx.finding({ message: '  add\treturns\n NaN!  ' })));
  });

  test('5. a different file, symbol, rule or claim each give a different fingerprint', () => {
    const base = fp.fingerprint(fx.finding());
    assert.notEqual(fp.fingerprint(fx.finding({ file: 'src/b.js' })), base);
    assert.notEqual(fp.fingerprint(fx.finding({ symbol: 'sub' })), base);
    assert.notEqual(fp.fingerprint(fx.finding({ rule: 'style' })), base);
    assert.notEqual(fp.fingerprint(fx.finding({ message: 'add returns undefined for an empty list' })), base);
  });

  test('5b. fields cannot bleed into each other: moving text across a field boundary changes the fingerprint', () => {
    const one = fp.fingerprint({ file: 'src/a.js', symbol: 'add logic', rule: '', message: 'x' });
    const two = fp.fingerprint({ file: 'src/a.js', symbol: 'add', rule: 'logic', message: 'x' });
    assert.notEqual(one, two);
  });

  test('6. symbol wins over anchor, anchor is used without a symbol, and neither is still stable', () => {
    const withSymbol = fp.fingerprint({ file: 'src/a.js', symbol: 'add', anchor: 'function add(a, b) {', rule: 'logic', message: 'm' });
    assert.equal(withSymbol, fp.fingerprint({ file: 'src/a.js', symbol: 'add', rule: 'logic', message: 'm' }));
    const anchorOnly = fp.fingerprint({ file: 'src/a.js', anchor: 'function add(a, b) {', rule: 'logic', message: 'm' });
    assert.notEqual(anchorOnly, withSymbol);
    assert.equal(anchorOnly, fp.fingerprint({ file: 'src/a.js', symbol: 'function  add(a, b) {', rule: 'logic', message: 'm' }));
    const neither = fp.fingerprint({ file: 'src/a.js', rule: 'logic', message: 'm' });
    assert.match(neither, HEX16);
    assert.equal(neither, fp.fingerprint({ file: 'src/a.js', rule: 'logic', message: 'm' }));
    assert.notEqual(neither, withSymbol);
  });

  test('7. ./src/a.js, src\\a.js and src/a.js give the same fingerprint', () => {
    const base = fp.fingerprint(fx.finding({ file: 'src/a.js' }));
    assert.equal(fp.fingerprint(fx.finding({ file: './src/a.js' })), base);
    assert.equal(fp.fingerprint(fx.finding({ file: 'src\\a.js' })), base);
    assert.equal(fp.fingerprint(fx.finding({ file: '././src/a.js' })), base);
  });

  test('8. rule Unit equals unit and a missing rule equals general', () => {
    assert.equal(fp.fingerprint(fx.finding({ rule: 'Unit' })), fp.fingerprint(fx.finding({ rule: 'unit' })));
    assert.equal(fp.fingerprint(fx.finding({ rule: ' unit ' })), fp.fingerprint(fx.finding({ rule: 'unit' })));
    const general = fp.fingerprint(fx.finding({ rule: 'general' }));
    assert.equal(fp.fingerprint(fx.finding({ rule: undefined })), general);
    assert.equal(fp.fingerprint(fx.finding({ rule: '' })), general);
  });

  test('9. digits that are not line references are kept: timeout 30s differs from timeout 60s', () => {
    const a = fp.fingerprint(fx.finding({ message: 'request timeout 30s is too short' }));
    const b = fp.fingerprint(fx.finding({ message: 'request timeout 60s is too short' }));
    assert.notEqual(a, b);
  });

  test('a finding with no file, no message or nothing at all still fingerprints', () => {
    assert.match(fp.fingerprint({}), HEX16);
    assert.match(fp.fingerprint({ message: null, file: null }), HEX16);
    assert.equal(fp.fingerprint({}), fp.fingerprint({ file: '', symbol: '', rule: '', message: '' }));
  });
});

describe('normaliseClaim', () => {
  test('strips line references only and returns a trimmed, lowercase, single-spaced claim', () => {
    assert.equal(fp.normaliseClaim('`Add` returns NaN at line 10.'), 'add returns nan at');
    assert.equal(fp.normaliseClaim('timeout 30s'), 'timeout 30s');
    assert.equal(fp.normaliseClaim('see src/a.js:10:4 for the cause'), 'see src/a.js for the cause');
    assert.equal(fp.normaliseClaim(undefined), '');
    assert.equal(fp.normaliseClaim(null), '');
  });

  // A pack's message is untrusted input and can be one enormous token. The path:line pattern once rescanned a long run
  // of word characters from every start, so 200,000 characters took about 25 seconds (found by TRD 86-03).
  test('a very long message with no spaces is normalised in linear time, and path:line still drops out', () => {
    const started = process.hrtime.bigint();
    const out = fp.normaliseClaim(`${'m'.repeat(200000)} at src/a.js:10:4`);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 3000, `took ${Math.round(ms)} ms`);
    assert.equal(out, `${'m'.repeat(200000)} at src/a.js`);
  });
});

describe('finding markers', () => {
  test('10. parseFindingMarkers returns every marker in first-seen order, unique, tolerant of spacing and CRLF', () => {
    const body = [
      'First finding.',
      fp.findingMarker(A),
      '',
      'Second finding.',
      `<!--    aoforge:finding    fp=${B}   -->`,
      'Repeat of the first.',
      fp.findingMarker(A),
    ].join('\r\n');
    assert.deepEqual(fp.parseFindingMarkers(body), [A, B]);
  });

  test('10b. parseFindingMarkers ignores a marker that is not 16 lowercase hex characters', () => {
    const body = [
      '<!-- aoforge:finding fp=xyz -->',
      `<!-- aoforge:finding fp=${A.slice(0, 15)} -->`,
      `<!-- aoforge:finding fp=${A.toUpperCase()} -->`,
      `<!-- aoforge:finding fp=${A}0 -->`,
      '<!-- aoforge:other fp=abcdef0123456789 -->',
      `<!-- aoforge:finding fp=${B} -->`,
    ].join('\n');
    assert.deepEqual(fp.parseFindingMarkers(body), [B]);
  });

  test('10c. parseFindingMarkers returns [] for a non-string or a body without markers', () => {
    assert.deepEqual(fp.parseFindingMarkers(undefined), []);
    assert.deepEqual(fp.parseFindingMarkers(null), []);
    assert.deepEqual(fp.parseFindingMarkers(42), []);
    assert.deepEqual(fp.parseFindingMarkers({}), []);
    assert.deepEqual(fp.parseFindingMarkers('plain text'), []);
  });

  test('10d. a marker written by findingMarker is read back by parseFindingMarkers, and called twice it does not carry state', () => {
    const marker = fp.findingMarker(fp.fingerprint(fx.finding()));
    assert.equal(marker, '<!-- aoforge:finding fp=fa0db856ca2bae9d -->');
    assert.deepEqual(fp.parseFindingMarkers(`text\n${marker}`), ['fa0db856ca2bae9d']);
    assert.deepEqual(fp.parseFindingMarkers(`text\n${marker}`), ['fa0db856ca2bae9d']);
  });

  test('11. findingMarker throws TypeError unless given 16 lowercase hex characters', () => {
    assert.throws(() => fp.findingMarker('nothex'), TypeError);
    assert.throws(() => fp.findingMarker(A.toUpperCase()), TypeError);
    assert.throws(() => fp.findingMarker(A.slice(1)), TypeError);
    assert.throws(() => fp.findingMarker(undefined), TypeError);
    assert.throws(() => fp.findingMarker(`${A} -->`), TypeError);
  });
});

describe('annotation tag', () => {
  test('12. parseAnnotationTag(annotationTag(fp)) is fp, no tag is null and a tag among other words is found', () => {
    assert.equal(fp.annotationTag(A), `aoforge-fp=${A}`);
    assert.equal(fp.parseAnnotationTag(fp.annotationTag(A)), A);
    assert.equal(fp.parseAnnotationTag('no tag'), null);
    assert.equal(fp.parseAnnotationTag(`junit.xml: test failed ${fp.annotationTag(B)} on retry`), B);
    assert.equal(fp.parseAnnotationTag(`line one\n${fp.annotationTag(B)}\nline three`), B);
  });

  test('12b. parseAnnotationTag rejects a malformed tag and a non-string', () => {
    assert.equal(fp.parseAnnotationTag('aoforge-fp=xyz'), null);
    assert.equal(fp.parseAnnotationTag(`aoforge-fp=${A}0`), null);
    assert.equal(fp.parseAnnotationTag(`xaoforge-fp=${A}`), null);
    assert.equal(fp.parseAnnotationTag(undefined), null);
    assert.equal(fp.parseAnnotationTag(7), null);
  });

  test('12c. annotationTag throws TypeError for a malformed fingerprint', () => {
    assert.throws(() => fp.annotationTag('nothex'), TypeError);
  });
});

describe('sticky marker', () => {
  test('13. STICKY_MARKER is the review marker and isStickyBody reads only the first line, after CRLF normalisation', () => {
    assert.equal(fp.STICKY_MARKER, '<!-- aoforge:review -->');
    assert.equal(fp.isStickyBody('<!-- aoforge:review -->\r\nbody'), true);
    assert.equal(fp.isStickyBody('<!-- aoforge:review -->\nbody'), true);
    assert.equal(fp.isStickyBody('  <!-- aoforge:review -->  \nbody'), true);
    assert.equal(fp.isStickyBody('<!-- aoforge:review -->'), true);
    assert.equal(fp.isStickyBody('intro\n<!-- aoforge:review -->\nbody'), false);
    assert.equal(fp.isStickyBody('no marker here'), false);
    assert.equal(fp.isStickyBody(''), false);
    assert.equal(fp.isStickyBody(undefined), false);
    assert.equal(fp.isStickyBody(null), false);
  });
});

test('the exported surface is exactly the TRD API', () => {
  assert.deepEqual(
    Object.keys(fp).sort(),
    ['STICKY_MARKER', 'annotationTag', 'findingMarker', 'fingerprint', 'isStickyBody', 'normaliseClaim', 'parseAnnotationTag', 'parseFindingMarkers']
  );
});
