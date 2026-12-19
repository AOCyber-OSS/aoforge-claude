'use strict';
// Tests for decision-excerpt.cjs (quick 49, TRD 49-04 task 1): the production port of the eval's SUMMARY excerpt
// builder. Every SUMMARY below is hand-built. Test 4 proves the port against the eval module itself and skips with a
// message when scripts/ is absent (the runtime mirror ships without it). No network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ex = require('./decision-excerpt.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const EVAL_MODULE = path.join(REPO_ROOT, 'scripts', 'eval-decide', 'lib', 'state-summary-evidence.cjs');
const HAVE_EVAL = fs.existsSync(EVAL_MODULE);

const H1 = '# Quick 49 TRD 01: Decision client foundation Summary';
const ONE_LINER = '**Loopback-only config with per-use-case modes and a byte-for-byte port of the request code.**';

/** A small SUMMARY with frontmatter, an H1, a bold one-liner and four sections. */
function smallSummary() {
  return [
    '---',
    'objective: quick-49',
    'job: "01"',
    'requirements-completed: [Q49-01]',
    '---',
    '',
    H1,
    '',
    ONE_LINER,
    '',
    '## Performance',
    '',
    '- Duration: 35 min',
    '',
    '## Accomplishments',
    '',
    '- The config reader falls back to DEFAULTS for a malformed file',
    '- A refused base URL turns the client off and is reported',
    '',
    '## Task Evidence',
    '',
    '| Task | Verify Command | Exit Code | Status |',
    '|---|---|---|---|',
    '| 1: Fixtures | `node --test fixtures.test.cjs` | 0 | PASS |',
    '| 2: Config | `node --test config.test.cjs` | 0 | PASS |',
    '',
    '## Deviations from Plan',
    '',
    'None.',
    '',
  ].join('\n');
}

/** A SUMMARY whose two named sections are far over any small budget: 3 distinct themes, many filler lines. */
function bigSummary() {
  const lines = ['---', 'objective: quick-49', '---', '', '# Objective 7 TRD 02: Retry queue Summary', '', '**A retry queue with jittered backoff.**', '', '## Accomplishments', ''];
  lines.push('- The scheduler computes jittered backoff delays capped at five minutes for each failed delivery attempt');
  for (let i = 0; i < 12; i += 1) lines.push(`- Filler bullet number ${i} about unrelated housekeeping of directories and labels`);
  lines.push('- The dead letter store keeps a message after ten failed attempts and exposes it through the inspect command');
  for (let i = 12; i < 24; i += 1) lines.push(`- Filler bullet number ${i} about unrelated housekeeping of directories and labels`);
  lines.push(`- The metrics exporter publishes queue depth and oldest message age every thirty seconds ${'with a very long tail of words '.repeat(14)}end`);
  lines.push('', '## Task Evidence', '', '| Task | Verify Command | Exit Code | Status |', '|---|---|---|---|');
  lines.push(`| 1: Scheduler | \`${'node --test scheduler.test.cjs --test-name-pattern=backoff'.repeat(2)}\` | 0 | PASS: 14 tests, backoff delay capped at five minutes, jitter inside the window ${'and more words '.repeat(12)}|`);
  lines.push('| 2: Dead letter | `node --test deadletter.test.cjs` | 0 | PASS |');
  lines.push('', '## Deviations from Plan', '', 'None.', '');
  return lines.join('\n');
}

const SECTIONS = ['Accomplishments', 'Task Evidence'];

// 1
test('excerpt returns the H1, the bold one-liner and the named sections in the given order, without frontmatter', () => {
  const out = ex.excerpt(smallSummary(), SECTIONS, 3000);
  assert.equal(out, [
    H1,
    '',
    ONE_LINER,
    '',
    '## Accomplishments',
    '',
    '- The config reader falls back to DEFAULTS for a malformed file',
    '- A refused base URL turns the client off and is reported',
    '',
    '## Task Evidence',
    '',
    '| Task | Verify Command | Exit Code | Status |',
    '|---|---|---|---|',
    '| 1: Fixtures | `node --test fixtures.test.cjs` | 0 | PASS |',
    '| 2: Config | `node --test config.test.cjs` | 0 | PASS |',
  ].join('\n'));
  assert.equal(out.includes('objective: quick-49'), false);
  assert.equal(out.includes('## Performance'), false);
  assert.equal(out.includes('## Deviations'), false);
  // the order of the sections follows the argument, not the SUMMARY
  const flipped = ex.excerpt(smallSummary(), ['Task Evidence', 'Accomplishments'], 3000);
  assert.ok(flipped.indexOf('## Task Evidence') < flipped.indexOf('## Accomplishments'));
  // a section the SUMMARY lacks is skipped
  assert.equal(ex.excerpt(smallSummary(), ['Nope'], 3000), `${H1}\n\n${ONE_LINER}`);
});

// 2
test('excerpt over the limit ends with the cut note and stays within maxChars', () => {
  const text = bigSummary();
  const whole = ex.excerpt(text, SECTIONS, 100000);
  assert.ok(whole.length > 800);
  const out = ex.excerpt(text, SECTIONS, 500);
  assert.ok(out.length <= 500, `length ${out.length}`);
  const m = /\n\[excerpt cut: (\d+) of (\d+) chars\]$/.exec(out);
  assert.ok(m, 'the cut note closes the excerpt');
  assert.equal(Number(m[2]), whole.length);
  assert.ok(Number(m[1]) < whole.length);
  // the default limit is DEFAULT_MAX_CHARS
  assert.equal(ex.DEFAULT_MAX_CHARS, 3000);
  assert.ok(ex.excerpt(text, SECTIONS).length <= ex.DEFAULT_MAX_CHARS);
});

// 3
test('pickExcerpt keeps, per criterion, the lines sharing the most words, in SUMMARY order, squeezed to 250 chars (210 for a table row)', () => {
  const text = bigSummary();
  const criteria = [
    'The scheduler computes jittered backoff delays',
    'The dead letter store keeps a message after ten failed attempts',
    'The metrics exporter publishes queue depth',
  ];
  const out = ex.pickExcerpt(text, SECTIONS, criteria, 760);
  const lines = out.split('\n');
  assert.equal(lines[0], 'Objective 7 TRD 02: Retry queue', 'the H1 loses its marker and the trailing Summary');
  assert.ok(out.length <= 760, `length ${out.length}`);
  const at = (needle) => lines.findIndex((l) => l.includes(needle));
  const a = at('jittered backoff delays');
  const b = at('dead letter store');
  const c = at('queue depth');
  assert.ok(a > 0 && b > a && c > b, `kept lines in SUMMARY order: ${a} ${b} ${c}`);
  assert.equal(at('Filler bullet'), -1, 'filler lines are dropped when over budget');
  assert.equal(out.includes('## '), false, 'no headings');
  assert.equal(out.includes('Verify Command'), false, 'no table header');
  assert.equal(out.includes('`'), false, 'code ticks are removed');
  // a long bullet is squeezed to 250 chars, ending with ' ...'
  assert.ok(lines[c].length <= 250, `bullet ${lines[c].length}`);
  assert.ok(lines[c].endsWith(' ...'));
  // a long table row has lost its edge pipes and fits 210 chars
  const wide = ex.pickExcerpt(text, SECTIONS, ['The scheduler backoff delay capped five minutes jitter window'], 100000, undefined, true);
  const row = wide.split('\n').find((l) => l.startsWith('1: Scheduler'));
  assert.ok(row, 'the table row is kept without its leading pipe');
  assert.ok(row.length <= 210, `row ${row.length}`);
  assert.equal(row.endsWith('|'), false);
  // a SUMMARY that already fits is returned by excerpt() unchanged
  assert.equal(ex.pickExcerpt(smallSummary(), SECTIONS, ['config'], 3000), ex.excerpt(smallSummary(), SECTIONS, 3000));
});

// 4
test('port parity: pickExcerpt and excerpt equal the eval module for hand-built SUMMARYs', { skip: HAVE_EVAL ? false : 'scripts/eval-decide is absent in this checkout (the runtime mirror ships without it)' }, () => {
  const evalMod = require(EVAL_MODULE);
  const noSection = [
    '# Objective 3: Cache layer Summary', '', 'Plain prose without a section heading or a bold one-liner, long enough to be cut.',
    ...Array.from({ length: 30 }, (_, i) => `Line ${i} of free text about cache eviction and warmup`),
  ].join('\n');
  const summaries = [smallSummary(), bigSummary(), noSection];
  const criteriaSets = [
    ['The scheduler computes jittered backoff delays', 'The dead letter store keeps a message', 'The metrics exporter publishes queue depth'],
    ['config reader falls back', 'A refused base URL turns the client off'],
    ['cache eviction'],
    [],
  ];
  let compared = 0;
  for (const text of summaries) {
    for (const sections of [SECTIONS, ['Task Evidence'], ['Accomplishments', 'Nope'], []]) {
      assert.equal(ex.excerpt(text, sections, 600), evalMod.excerpt(text, sections, 600));
      assert.equal(ex.excerpt(text, sections), evalMod.excerpt(text, sections));
      for (const criteria of criteriaSets) {
        for (const limit of [200, 760, 1030, 100000]) {
          for (const noFill of [undefined, true]) {
            assert.equal(
              ex.pickExcerpt(text, sections, criteria, limit, undefined, noFill),
              evalMod.pickExcerpt(text, sections, criteria, limit, undefined, noFill),
              `sections ${JSON.stringify(sections)} criteria ${criteria.length} limit ${limit} noFill ${noFill}`,
            );
            compared += 1;
          }
        }
      }
    }
  }
  assert.ok(compared >= 300, `compared ${compared} combinations`);
  assert.deepEqual([...ex.wordSet('The scheduler computes jittered backoff_delays (maxRetries 5)')], [...evalMod.wordSet('The scheduler computes jittered backoff_delays (maxRetries 5)')]);
});

// 5
test('budgetFor follows the eval formula with a token target of 1800', () => {
  // TRD 49-04 lists budgetFor(3) as 1020; the formula it names gives 1030 (the eval fixture says "about 1,000").
  assert.equal(ex.budgetFor(3), 1030);
  assert.equal(ex.budgetFor(4), 740);
  for (let k = 1; k <= 8; k += 1) assert.equal(ex.budgetFor(k), Math.floor((1800 / k - 64) / 0.52 / 10) * 10, `k=${k}`);
  assert.equal(ex.budgetFor(1), 3330);
  assert.equal(ex.budgetFor(2), 1600);
});

// 5a: helpers the adapters use
test('presentSections lists the named sections the SUMMARY has, in the order asked, and headline gives the H1 text', () => {
  const text = smallSummary();
  assert.deepEqual(ex.presentSections(text, ['Task Evidence', 'Nope', 'Accomplishments']), ['Task Evidence', 'Accomplishments']);
  assert.deepEqual(ex.presentSections(text, ['Nope']), []);
  assert.deepEqual(ex.presentSections('', ['Task Evidence']), []);
  assert.equal(ex.headline(text), 'Quick 49 TRD 01: Decision client foundation Summary');
  assert.equal(ex.headline('no heading here\n\ntext'), '');
  assert.equal(ex.headline(''), '');
  assert.equal(ex.headline(`# ${'x'.repeat(300)}`).length, 300, 'headline does not cut; callers cut');
});

// 5b: the module is self-contained
test('decision-excerpt.cjs requires nothing: the runtime mirror has no scripts/ directory', () => {
  const src = fs.readFileSync(path.join(__dirname, 'decision-excerpt.cjs'), 'utf8');
  assert.equal(/require\(/.test(src), false);
  assert.deepEqual(Object.keys(ex).sort(), ['DEFAULT_MAX_CHARS', 'budgetFor', 'excerpt', 'headline', 'pickExcerpt', 'presentSections', 'wordSet']);
});
