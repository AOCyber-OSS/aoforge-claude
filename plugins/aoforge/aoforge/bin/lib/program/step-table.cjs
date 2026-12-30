'use strict';

// program/step-table.cjs — a hand-written "step | objective | needs" table in a planning document (objective 97), read so
// that it can be compared with the links the projects state. Pure: text in, data out. The cells use the same clause
// grammar as a roadmap's "Depends on" text.

const { parseDependsOn } = require('./depends.cjs');
const { refKey, outsideFences } = require('./refs.cjs');

const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*)$/;
const DELIMITER_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/; // the |---|---| line under a table's header
const HEADINGS_SHOWN = 10;

/** Text without `#` marks around it, bold marks and backticks. */
function plain(text) {
  return String(text).trim().replace(/^#{1,6}\s+/, '').replace(/\s+#+$/, '').replace(/\*\*|`/g, '').trim();
}

/** The cells of a table line, split at each unescaped `|`. */
function cellsOf(line) {
  return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

/**
 * Read the first table under `heading` (its full text, with or without the `#`), before the next heading of the same or a
 * higher level.
 *
 *   members        the names that count as projects
 *   defaultMember  the project a bare number in the Needs column means; without one a bare number is unparsed
 *
 * Returns `{ ok, rows, problems: [{ where, message }] }`. A row is `{ line, step, order, items, itemsUnparsed, needs,
 * needsUnparsed, notes }`: `line` is 1-based, `order` the step as a number or null ("Later"), `items` reference keys
 * (`alpha:62`), `needs` `[{ key, note }]` with `note` null without one, `notes` what either cell says beside its
 * references. A row that names no item is a problem, and stays in `rows`.
 */
function parseStepTable(text, { heading, members, defaultMember = null }) {
  const problems = [];
  const add = (where, message) => problems.push({ where, message });
  const done = (rows) => ({ ok: !problems.length, rows, problems });
  const lines = outsideFences(typeof text === 'string' ? text.split(/\r?\n/) : []);

  const headings = [];
  lines.forEach((line, i) => {
    const m = HEADING_RE.exec(line);
    if (m) headings.push({ index: i, level: m[1].length, text: plain(m[2]) });
  });
  const wanted = plain(heading);
  const at = headings.findIndex((h) => h.text === wanted);
  if (at === -1) {
    const more = headings.length > HEADINGS_SHOWN ? ` and ${headings.length - HEADINGS_SHOWN} more` : '';
    add('heading', `no heading "${wanted}"; found: ${headings.slice(0, HEADINGS_SHOWN).map((h) => h.text).join(' | ') || 'no headings'}${more}`);
    return done([]);
  }
  const start = headings[at].index + 1;
  const next = headings.slice(at + 1).find((h) => h.level <= headings[at].level);
  const end = next ? next.index : lines.length;

  let delimiter = start + 1;
  while (delimiter < end && !(lines[delimiter].includes('|') && DELIMITER_RE.test(lines[delimiter]) && lines[delimiter - 1].includes('|'))) delimiter++;
  if (delimiter >= end) {
    add('heading', `no table under "${wanted}"`);
    return done([]);
  }

  const header = cellsOf(lines[delimiter - 1]).map(plain);
  const column = (name, matches) => {
    const i = header.findIndex((h) => matches.test(h));
    if (i === -1) add(`line ${delimiter}`, `the table has no ${name} column; found: ${header.join(', ')}`);
    return i;
  };
  const stepAt = column('Step', /^step$/i);
  const itemAt = column('objective', /objective/i);
  const needsAt = column('Needs or Depends on', /^(?:needs|depends on)$/i);
  if (problems.length) return done([]);

  const rows = [];
  for (let i = delimiter + 1; i < end && lines[i].includes('|') && !HEADING_RE.test(lines[i]); i++) {
    const cells = cellsOf(lines[i]);
    const step = plain(cells[stepAt] || '');
    const itemCell = cells[itemAt] || '';
    const items = parseDependsOn(itemCell, { own: null, self: null, members });
    const needs = parseDependsOn(cells[needsAt] || '', { own: defaultMember, self: defaultMember, members });
    if (!items.links.length) add(`line ${i + 1}`, `the row names no item: "${itemCell}"; write each as <project> <objective>`);
    rows.push({
      line: i + 1,
      step,
      order: /^\d+(?:\.\d+)?$/.test(step) ? Number(step) : null,
      items: items.links.map(refKey),
      itemsUnparsed: items.unparsed,
      needs: needs.links.map((l) => ({ key: refKey(l), note: l.note || null })),
      needsUnparsed: needs.unparsed,
      notes: [...items.notes, ...needs.notes],
    });
  }
  if (!rows.length) add(`line ${delimiter}`, 'the table has no rows');
  return done(rows);
}

module.exports = { parseStepTable };
