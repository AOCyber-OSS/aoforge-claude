'use strict';

// depends.test.cjs (TRD 97-03) — the "Depends on" grammar. A false link is worse than a missing one, so what the grammar
// cannot read must come back as unparsed, and every string used here is also checked for lost words.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { parseDependsOn, readClause } = require('./depends.cjs');
const {
  MEMBER_NAMES, DEPENDS, EXPECTED_LINKS, EXPECTED_LINK_NOTES, EXPECTED_NOTES, EXPECTED_UNPARSED,
} = require('../__fixtures__/program-fixtures.cjs');

const key = (l) => `${l.project}${l.kind === 'issue' ? '#' : ':'}${l.number}`;
const holdsReference = (s) => /\d/.test(s) || MEMBER_NAMES.some((m) => new RegExp(`(?<![\\w-])${m}(?![\\w-])`, 'i').test(s));

/** The words of `text` that are in no link, unparsed text or note. A parenthesis without a reference may be left out. */
function lostWords(text, out) {
  const plain = text.replace(/\*\*|`/g, '');
  const balanced = plain.split('(').length === plain.split(')').length;
  const kept = balanced ? plain.replace(/\([^()]*\)/g, (p) => (holdsReference(p) ? p : ' ')) : plain;
  const words = (s) => (s.toLowerCase().match(/[a-z0-9]+(?:[.-][a-z0-9]+)*/g) || []).map((w) => (/^\d/.test(w) ? w.replace(/^0+(?=\d)/, '') : w));
  const found = new Set(words([...out.unparsed, ...out.notes, ...out.links.map((l) => `${l.project} ${l.number} ${l.note || ''}`)].join(' ')));
  for (const w of out.links.length ? ['objective', 'objectives', 'and'] : []) found.add(w);
  for (const w of out.none ? ['nothing', 'new', 'none', 'n', 'a'] : []) found.add(w);
  return words(kept).filter((w) => !found.has(w));
}

/** Parse as the roadmap of `self` and check that no word is lost. */
function parse(text, self = 'alpha') {
  const out = parseDependsOn(text, { self, members: MEMBER_NAMES });
  assert.deepEqual(lostWords(text, out), [], `lost words of ${JSON.stringify(text)}`);
  return out;
}

/** The result with links as reference keys, for whole-object comparisons. */
const summary = (out) => ({ none: out.none, links: out.links.map(key), unparsed: out.unparsed, notes: out.notes });

describe('parseDependsOn: the 28 reference items', () => {
  for (const [item, text] of Object.entries(DEPENDS)) {
    test(`${item}: ${text}`, () => {
      const out = parse(text, item.split(':')[0]);
      assert.deepEqual(out.links.map(key), EXPECTED_LINKS[item]);
      for (const l of out.links) assert.equal(l.note, EXPECTED_LINK_NOTES[`${item} -> ${key(l)}`]);
      assert.deepEqual(out.notes, EXPECTED_NOTES[item] || []);
      assert.deepEqual(out.unparsed, EXPECTED_UNPARSED[item] || []);
      assert.equal(out.none, /^nothing/i.test(text));
    });
  }

  test('give 45 links, 10 notes and 5 items with unparsed text', () => {
    const all = Object.entries(DEPENDS).map(([item, text]) => parse(text, item.split(':')[0]));
    assert.equal(all.length, 28);
    assert.equal(all.reduce((n, o) => n + o.links.length, 0), 45);
    assert.equal(all.reduce((n, o) => n + o.notes.length, 0), 10);
    assert.equal(all.filter((o) => o.unparsed.length).length, 5);
  });
});

describe('parseDependsOn: other forms of real roadmaps', () => {
  for (const text of [
    'Objectives A–G',
    '78-82 for the written parts',
    '39/quick 12',
    'Alpha Node Objectives 17 and 19 (done).',
    'other-app objective 45',
    'alpha 61 or 62.',
    'alpha 61 (unbalanced',
  ]) {
    test(`makes no link from: ${text}`, () => {
      const out = parse(text);
      assert.deepEqual(out.links, []);
      assert.equal(out.none, false);
      assert.equal(out.unparsed.length, 1);
    });
  }

  test('reads references joined by a plus, around a parenthesis', () => {
    assert.deepEqual(summary(parse('Objectives 45, 46, 47 (must land) + 39, 40 (final checks).')),
      { none: false, links: ['alpha:45', 'alpha:46', 'alpha:47', 'alpha:39', 'alpha:40'], unparsed: [], notes: [] });
  });

  test('drops leading zeros', () => {
    assert.deepEqual(parse('Objective 09').links, [{ project: 'alpha', kind: 'objective', number: '9' }]);
  });

  test('keeps the link of one clause and returns the other clause as unparsed', () => {
    assert.deepEqual(summary(parse('Objective 45; the new layout lands first.')),
      { none: false, links: ['alpha:45'], unparsed: ['the new layout lands first'], notes: [] });
  });

  test('reads the exact form of an objective and of an issue', () => {
    assert.deepEqual(parse('alpha:62; zeta#1207.').links, [
      { project: 'alpha', kind: 'objective', number: '62' },
      { project: 'zeta', kind: 'issue', number: '1207' },
    ]);
  });

  test('keeps a parenthesis with a number as a note', () => {
    assert.deepEqual(summary(parse('Objective 4 (and 5).')), { none: false, links: ['alpha:4'], unparsed: [], notes: ['(and 5)'] });
  });

  test('makes no link from an issue with a decimal number', () => {
    assert.deepEqual(summary(parse('zeta#4.1')), { none: false, links: [], unparsed: ['zeta#4.1'], notes: [] });
  });

  test('makes no link from a bare number after an exact reference: it is not clear whose it is', () => {
    assert.deepEqual(summary(parse('alpha:62, 63', 'beta')), { none: false, links: [], unparsed: ['alpha:62, 63'], notes: [] });
    assert.deepEqual(summary(parse('63, alpha:62', 'beta')), { none: false, links: ['beta:63', 'alpha:62'], unparsed: [], notes: [] });
  });

  test('matches member names from the start of a token, longest first, in any case', () => {
    assert.deepEqual(parse('Alpha-Node 28; beta 33; ETA 25; Zeta 1207').links.map(key), ['alpha-node:28', 'beta:33', 'eta:25', 'zeta:1207']);
    assert.deepEqual(summary(parse('theta 25')), { none: false, links: [], unparsed: ['theta 25'], notes: [] });
  });
});

describe('parseDependsOn: nothing and none', () => {
  for (const text of ['Nothing.', 'Nothing new.', 'none', 'N/A', '—', '–', '-']) {
    test(`reads as none: ${text}`, () => {
      assert.deepEqual(parse(text), { none: true, links: [], unparsed: [], notes: [] });
    });
  }

  for (const [text, note] of [
    ['nothing outstanding — the library is in use.', 'nothing outstanding — the library is in use'],
    ['Nothing. Waits for the vendor contract.', 'Waits for the vendor contract'],
  ]) {
    test(`reads as none with a note: ${text}`, () => {
      assert.deepEqual(parse(text), { none: true, links: [], unparsed: [], notes: [note] });
    });
  }

  for (const text of [
    'Nothing new; alpha 61.',
    'None beyond alpha 62.',
    'Nothing, except objective 5.',
    'Nothing beyond delta.',
    'Nothing (except alpha 62).',
    'none (runs in parallel with 35).',
    'none, but it comes first — 46, 48 and 49 wait for it.',
    '- alpha 61',
    'Nothing (3) new.',
    '(3) Nothing.',
  ]) {
    test(`is unparsed, not none: ${text}`, () => {
      assert.deepEqual(parse(text), { none: false, links: [], unparsed: [text.replace(/\.$/, '')], notes: [] });
    });
  }

  for (const [text, rest] of [
    ['Nothing. alpha 61.', 'alpha 61'],
    ['Nothing. Waits for alpha 72.', 'Waits for alpha 72'],
    ['Nothing. Blocked until objective 5 lands.', 'Blocked until objective 5 lands'],
    ['Nothing new. Also needs alpha 72 to ship.', 'Also needs alpha 72 to ship'],
  ]) {
    test(`is none with the second sentence unparsed: ${text}`, () => {
      assert.deepEqual(parse(text), { none: true, links: [], unparsed: [rest], notes: [] });
    });
  }
});

describe('parseDependsOn: a need behind a real link', () => {
  for (const [text, unparsed] of [
    ['alpha 61. Also needs alpha 72.', 'Also needs alpha 72'],
    ['alpha 61. Still waiting on alpha 72.', 'Still waiting on alpha 72'],
    ['alpha 61. Blocked by objective 5.', 'Blocked by objective 5'],
    ['alpha 61 (also needs alpha 72).', '(also needs alpha 72)'],
  ]) {
    test(`keeps the link and returns the rest as unparsed: ${text}`, () => {
      assert.deepEqual(summary(parse(text)), { none: false, links: ['alpha:61'], unparsed: [unparsed], notes: [] });
    });
  }

  test('makes no link when the for-phrase may state a need', () => {
    assert.deepEqual(summary(parse('gamma 24 for senders once alpha 72 lands.')),
      { none: false, links: [], unparsed: ['gamma 24 for senders once alpha 72 lands'], notes: [] });
  });

  test('does not hide a reference in a for-phrase', () => {
    assert.deepEqual(summary(parse('gamma 24 for remote senders and beta 33.')),
      { none: false, links: ['gamma:24', 'beta:33'], unparsed: [], notes: [] });
    for (const text of ['gamma 24 for senders with alpha 72', 'gamma 24 for beta 33 and 34']) {
      assert.deepEqual(summary(parse(text)), { none: false, links: [], unparsed: [text], notes: [] });
    }
  });

  for (const [text, note] of [
    ['alpha 61. Works with beta 36.', 'Works with beta 36'],
    ['alpha 61. The last check runs against a stand-in until delta 5.', 'The last check runs against a stand-in until delta 5'],
    ['alpha 61. Waits for the vendor contract.', 'Waits for the vendor contract'],
    ['alpha 61. (See the plan.)', '(See the plan.)'],
    ['alpha 61. Works with the vendor;', 'Works with the vendor;'],
  ]) {
    test(`keeps the link and a note: ${text}`, () => {
      assert.deepEqual(summary(parse(text)), { none: false, links: ['alpha:61'], unparsed: [], notes: [note] });
    });
  }
});

describe('parseDependsOn: a text never reads as empty', () => {
  // A caller sees an item without links, unparsed text or `none` as one that states nothing, so a text must give one.
  for (const text of ['(see the plan).', '(see beta 36).', ';', '.', '(see the plan). Pairs well with beta 36.']) {
    test(`returns something for: ${text}`, () => {
      const out = parseDependsOn(text, { self: 'alpha', members: MEMBER_NAMES });
      assert.equal(out.none, false);
      assert.deepEqual(out.links, []);
      assert.equal(out.unparsed.length, 1);
    });
  }

  test('gives nothing at all only for a blank text', () => {
    assert.deepEqual(parseDependsOn('  ', { self: 'alpha', members: MEMBER_NAMES }), { none: false, links: [], unparsed: [], notes: [] });
  });
});

describe('readClause', () => {
  const ctx = { own: null, self: null, members: MEMBER_NAMES };

  test('takes a bare number only when it knows whose it is', () => {
    assert.deepEqual(readClause('61, 62', { ...ctx, own: 'alpha' }).links.map(key), ['alpha:61', 'alpha:62']);
    assert.deepEqual(readClause('61, 62', ctx), { links: [], unparsed: '61, 62' });
  });

  test('carries a named project to the numbers after it, and "Objective N" back to the own project', () => {
    assert.deepEqual(readClause('alpha 71, 72, objective 5 and 6', { ...ctx, own: 'beta', self: 'beta' }).links.map(key),
      ['alpha:71', 'alpha:72', 'beta:5', 'beta:6']);
  });

  test('is unparsed as a whole when anything is left over', () => {
    for (const text of ['alpha 61 first', 'alpha 61,', 'alpha 61 62', 'alpha', '']) {
      assert.deepEqual(readClause(text, ctx), { links: [], unparsed: text });
    }
  });

  test('reads nothing as a project when there are no members', () => {
    assert.deepEqual(readClause(':5', { own: null, self: null, members: [] }), { links: [], unparsed: ':5' });
  });
});
