'use strict';

// step-table.test.cjs (TRD 97-03) — a hand-written step table read from a planning document: which rows it gives, and that a
// table that cannot be found or read is a problem that names what was found, never an empty result.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { parseStepTable } = require('./step-table.cjs');
const { MEMBER_NAMES, MEMBERS, STEP_DOC, STEP_HEADING, EXPECTED_ROWS } = require('../__fixtures__/program-fixtures.cjs');

const parse = (text, options = {}) => parseStepTable(text, { heading: STEP_HEADING, members: MEMBER_NAMES, defaultMember: 'alpha', ...options });

/** A document with one table under STEP_HEADING; `rows` are written as they are. */
const doc = (...rows) => ['# Plan', '', `## ${STEP_HEADING}`, '', '| Step | Project and objective | What | Needs |', '|---|---|---|---|', ...rows, ''].join('\n');

/** The one problem of `text` as `where: message`. */
function problem(text, options) {
  const r = parse(text, options);
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  return `${r.problems[0].where}: ${r.problems[0].message}`;
}

describe('parseStepTable: the reference table', () => {
  test('gives 24 rows and 28 items with their steps and needs', () => {
    const { ok, rows, problems } = parse(STEP_DOC);
    assert.deepEqual(problems, []);
    assert.equal(ok, true);
    assert.equal(rows.length, 24);
    assert.deepEqual(rows.map((r) => ({ step: r.step, items: r.items, needs: r.needs.map((n) => n.key) })), EXPECTED_ROWS);
    const listed = MEMBERS.flatMap((m) => m.objectives.map((n) => `${m.name}:${n}`));
    assert.equal(listed.length, 28);
    assert.deepEqual(rows.flatMap((r) => r.items).sort(), listed.sort());
  });

  test('gives the step as a number to order by, and null for "Later"', () => {
    const { rows } = parse(STEP_DOC);
    assert.deepEqual(rows.map((r) => r.order), EXPECTED_ROWS.map((r) => (r.step === 'Later' ? null : Number(r.step))));
  });

  test('keeps the note of a need, and the text it cannot read', () => {
    const { rows } = parse(STEP_DOC);
    const row = (item) => rows.find((r) => r.items.includes(item));
    assert.deepEqual(row('delta:4').needs, [{ key: 'gamma:24', note: 'for remote senders' }]);
    assert.deepEqual(row('alpha:62').needs, [{ key: 'alpha:61', note: null }]);
    assert.deepEqual(row('delta:6').needs, []);
    assert.deepEqual(row('delta:6').needsUnparsed, ['Outside approval']);
    assert.equal(rows.filter((r) => r.needsUnparsed.length).length, 1);
    assert.ok(rows.every((r) => r.itemsUnparsed.length === 0 && r.notes.length === 0));
  });

  test('gives the line of each row in the document', () => {
    const lines = STEP_DOC.split('\n');
    const { rows } = parse(STEP_DOC);
    assert.equal(lines[rows[0].line - 1], '| 1 | `alpha` 61 | - | — |');
    assert.equal(lines[rows[23].line - 1], '| Later | `delta` 6, `epsilon-app` 5 | - | Outside approval |');
  });

  test('reads the same from CRLF text', () => {
    assert.deepEqual(parse(STEP_DOC.replace(/\n/g, '\r\n')), parse(STEP_DOC));
  });
});

describe('parseStepTable: finding the table', () => {
  test('matches the heading with or without its #, and through bold marks', () => {
    for (const heading of [`## ${STEP_HEADING}`, ` ${STEP_HEADING} `, `**${STEP_HEADING}**`]) assert.equal(parse(STEP_DOC, { heading }).rows.length, 24, heading);
    assert.equal(parse(STEP_DOC.replace(`## ${STEP_HEADING}`, `### **${STEP_HEADING}** ###`)).rows.length, 24);
  });

  test('a part of the heading, or the text outside a heading, is not enough', () => {
    const p = problem(STEP_DOC, { heading: 'Work by project' });
    assert.match(p, /^heading: no heading "Work by project"/);
    assert.ok(p.includes(STEP_HEADING) && p.includes('5. Next section'), p);
    assert.match(problem(`# Plan\n\n${STEP_HEADING}\n\n| Step | Objective | Needs |\n|---|---|---|\n| 1 | alpha 61 | - |\n`), /^heading: no heading .*found: Plan/);
  });

  test('ignores headings and tables inside a code fence', () => {
    const fenced = ['```', `## ${STEP_HEADING}`, '| Step | Objective | Needs |', '|---|---|---|', '| 9 | alpha 99 | 98 |', '```'].join('\n');
    const rows = parse(STEP_DOC.replace('Text before the table.', () => fenced).replace('Each step can start when the one before it is done.', () => fenced)).rows;
    assert.equal(rows.length, 24);
  });

  test('reads the first table under a deeper heading of the section, not one of the next section', () => {
    const table = '| Step | Objective | Needs |\n|---|---|---|\n| 1 | alpha 61 | - |\n';
    assert.equal(parse(`## ${STEP_HEADING}\n\n### Table\n\n${table}`).rows.length, 1);
    for (const next of ['## Next', '# Next']) {
      assert.match(problem(`## ${STEP_HEADING}\n\nText.\n\n${next}\n\n${table}`), new RegExp(`^heading: no table under "${STEP_HEADING}"`));
    }
  });

  test('the table ends at the next heading, a blank line or a line without a pipe', () => {
    for (const end of ['## 5. Next | section', '', 'Text after the table.']) {
      const { ok, rows } = parse(`${doc('| 1 | alpha 61 | - | — |').trimEnd()}\n${end}\n| 9 | alpha 99 | - | 98 |\n`);
      assert.equal(ok, true, end);
      assert.deepEqual(rows.flatMap((r) => r.items), ['alpha:61'], end);
    }
  });
});

describe('parseStepTable: columns and rows', () => {
  test('finds the columns by name, in any order and case, "Depends on" for the needs', () => {
    const { ok, rows } = parse(`## ${STEP_HEADING}\n\n| **Depends on** | STEP | Objectives |\n|:--|--:|---|\n| 61 | 2 | alpha 62 |\n`);
    assert.equal(ok, true);
    assert.deepEqual(rows.map((r) => [r.order, r.items, r.needs.map((n) => n.key)]), [[2, ['alpha:62'], ['alpha:61']]]);
  });

  test('a missing column is a problem that names it and the columns that were found', () => {
    for (const [header, missing] of [
      ['| Phase | Objective | Needs |', 'Step'],
      ['| Step | Item | Needs |', 'objective'],
      ['| Step | Objective | What |', 'Needs'],
    ]) {
      const p = problem(`## ${STEP_HEADING}\n\n${header}\n|---|---|---|\n| 1 | alpha 61 | - |\n`);
      assert.match(p, new RegExp(`^line 3: .*${missing}`));
      assert.ok(p.includes(header.slice(2, -2).split(' | ').join(', ')), p);
    }
  });

  test('a row that names no item is a problem, and the other rows are still read', () => {
    const r = parse(doc('| 1 | alpha 61 | - | — |', '| 2 | The review list | - | 61 |', '| 2 | — | - | 61 |', '| 2 | 62 | - | 61 |'));
    assert.equal(r.ok, false);
    assert.deepEqual(r.problems.map((p) => p.where), ['line 8', 'line 9', 'line 10']);
    assert.match(r.problems[0].message, /The review list/);
    assert.equal(r.rows.length, 4);
    assert.deepEqual(r.rows[1].itemsUnparsed, ['The review list']);
  });

  test('a table without rows is a problem', () => {
    assert.match(problem(doc()), /^line 5: the table has no rows/);
  });

  test('a bare number needs a default member', () => {
    const [row] = parse(doc('| 2 | alpha 62 | - | 61, beta 33 |'), { defaultMember: null }).rows;
    assert.deepEqual(row.needsUnparsed, ['61, beta 33']);
    assert.deepEqual(row.needs, []);
  });

  test('an escaped pipe stays in its cell, and a missing last cell reads as empty', () => {
    const [first, second] = parse(doc('| 1 | alpha 61 | a \\| b | beta 33 |', '| 1 | alpha 62 |')).rows;
    assert.deepEqual(first.needs, [{ key: 'beta:33', note: null }]);
    assert.deepEqual([second.items, second.needs, second.needsUnparsed], [['alpha:62'], [], []]);
  });

  test('keeps what the grammar calls a note', () => {
    const [row] = parse(doc('| 1 | alpha 61 (with 62) | - | beta 33. Pairs well with beta 36. |')).rows;
    assert.deepEqual(row.notes, ['(with 62)', 'Pairs well with beta 36']);
  });

  test('anything that is not text is a problem, without throwing', () => {
    for (const value of [undefined, null, 62]) assert.match(problem(value), /^heading: no heading/);
  });
});
