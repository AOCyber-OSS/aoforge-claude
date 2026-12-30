'use strict';

// refs.test.cjs (TRD 97-03) — one reference (`alpha:62`, `zeta#1207`, `alpha:61@v1.4.0`) and the `needs:` list of an
// OBJECTIVE.md. A need that is lost in reading would show an item as ready, so every odd way to write the list must end in
// `refs` or in `malformed`.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { parseRef, refKey, parseNeeds, ignoredDependsOn } = require('./refs.cjs');
const { objectiveMd } = require('../__fixtures__/program-fixtures.cjs');

describe('parseRef', () => {
  for (const [text, expected] of [
    ['alpha:62', { project: 'alpha', kind: 'objective', number: '62', tag: null }],
    ['alpha:4.1', { project: 'alpha', kind: 'objective', number: '4.1', tag: null }],
    ['alpha:4.10', { project: 'alpha', kind: 'objective', number: '4.10', tag: null }],
    ['zeta#1207', { project: 'zeta', kind: 'issue', number: '1207', tag: null }],
    ['alpha:61@v1.4.0', { project: 'alpha', kind: 'objective', number: '61', tag: 'v1.4.0' }],
    ['alpha:61@alpha/v1.4.0', { project: 'alpha', kind: 'objective', number: '61', tag: 'alpha/v1.4.0' }],
    ['Epsilon-App:02', { project: 'epsilon-app', kind: 'objective', number: '2', tag: null }],
    ['  alpha:62 ', { project: 'alpha', kind: 'objective', number: '62', tag: null }],
  ]) {
    test(`reads ${JSON.stringify(text)}`, () => {
      assert.deepEqual(parseRef(text), { ok: true, ...expected });
    });
  }

  for (const [text, reason] of [
    ['61', /names no project/],
    ['alpha', /names no objective or issue/],
    ['alpha:', /names no objective or issue/],
    ['alpha:x', /not an objective number/],
    ['alpha:-1', /not an objective number/],
    ['alpha:4.1.2', /not an objective number/],
    ['alpha#4.1', /not an issue number/],
    ['zeta#12@v1', /an issue has no tag/],
    ['alpha:61@', /no tag after the @/],
    ['alpha:61@v1 beta', /not a tag name/],
    ['alpha:61@../v1', /not a tag name/],
    [':61', /names no project/],
    ['alpha beta:61', /not a project name/],
    ['alpha: 62', /not an objective number/],
    ['', /empty/],
  ]) {
    test(`refuses ${JSON.stringify(text)} with a reason`, () => {
      const r = parseRef(text);
      assert.deepEqual(Object.keys(r), ['ok', 'text', 'reason']);
      assert.equal(r.ok, false);
      assert.equal(r.text, text);
      assert.match(r.reason, reason);
    });
  }

  test('refuses anything that is not text, without throwing', () => {
    for (const value of [undefined, null, 62, {}, [], Object.create(null)]) {
      const r = parseRef(value);
      assert.equal(r.ok, false);
      assert.equal(typeof r.text, 'string');
      assert.equal(typeof r.reason, 'string');
    }
  });
});

describe('refKey', () => {
  test('is the reference without its tag', () => {
    assert.equal(refKey(parseRef('Alpha:062')), 'alpha:62');
    assert.equal(refKey(parseRef('zeta#1207')), 'zeta#1207');
    assert.equal(refKey(parseRef('alpha:61@v1.4.0')), 'alpha:61');
  });
});

/** parseNeeds as { present, refs: ['alpha:61@v1.4.0', ...], malformed: ['text', ...] }. */
function needs(text) {
  const r = parseNeeds(text);
  for (const m of r.malformed) assert.ok(m.reason, `a reason for ${m.text}`);
  return { present: r.present, refs: r.refs.map((x) => refKey(x) + (x.tag ? `@${x.tag}` : '')), malformed: r.malformed.map((m) => m.text) };
}
const needsOf = (raw) => needs(objectiveMd({ raw }));

describe('parseNeeds: ways to write the list', () => {
  test('reads a list with one quoted reference per line', () => {
    assert.deepEqual(needs(objectiveMd({ needs: ['alpha:62', 'zeta#1207'] })), { present: true, refs: ['alpha:62', 'zeta#1207'], malformed: [] });
  });

  test('reads an item with a comment after it', () => {
    assert.deepEqual(needsOf('needs:\n  - "alpha:61@v1.4.0"   # why'), { present: true, refs: ['alpha:61@v1.4.0'], malformed: [] });
    assert.deepEqual(needsOf('needs:\n  - zeta#1207 # why'), { present: true, refs: ['zeta#1207'], malformed: [] });
  });

  test('reads a list with comment lines and blank lines in it', () => {
    assert.deepEqual(needsOf('needs:   # what it waits for\n  # the export\n  - alpha:61\n\n# the format\n  - beta:33\nowner: none'),
      { present: true, refs: ['alpha:61', 'beta:33'], malformed: [] });
  });

  test('reads a list on one line', () => {
    assert.deepEqual(needsOf('needs: [alpha:62, zeta#1207]'), { present: true, refs: ['alpha:62', 'zeta#1207'], malformed: [] });
    assert.deepEqual(needsOf('needs: ["alpha:62"]   # why'), { present: true, refs: ['alpha:62'], malformed: [] });
  });

  test('reads a single reference as one item', () => {
    assert.deepEqual(needsOf('needs: alpha:62'), { present: true, refs: ['alpha:62'], malformed: [] });
  });

  test('reads an empty list as present without needs', () => {
    assert.deepEqual(needs(objectiveMd({ needs: [] })), { present: true, refs: [], malformed: [] });
    assert.deepEqual(needsOf('needs: []   # none'), { present: true, refs: [], malformed: [] });
  });

  test('reads CRLF text like LF text', () => {
    const text = objectiveMd({ needs: ['alpha:62', 'beta:33'] });
    assert.deepEqual(parseNeeds(text.replace(/\n/g, '\r\n')), parseNeeds(text));
  });

  test('collapses duplicates, but not two tags of one objective', () => {
    assert.deepEqual(needsOf('needs: [alpha:62, Alpha:062, alpha:62@v1, alpha:62@v1, alpha:62@v2]'),
      { present: true, refs: ['alpha:62', 'alpha:62@v1', 'alpha:62@v2'], malformed: [] });
  });

  test('gives present: false without a needs: key or without frontmatter', () => {
    assert.deepEqual(needs(objectiveMd()), { present: false, refs: [], malformed: [] });
    assert.deepEqual(needs('# Item\n\nText.\n'), { present: false, refs: [], malformed: [] });
    assert.deepEqual(needs(''), { present: false, refs: [], malformed: [] });
  });
});

describe('parseNeeds: what cannot be read is malformed, never lost', () => {
  test('a bare number is malformed beside good references', () => {
    assert.deepEqual(needsOf('needs: [61, alpha:62]'), { present: true, refs: ['alpha:62'], malformed: ['61'] });
  });

  test('a key with nothing under it, or a list that is not indented, says how to write it', () => {
    for (const raw of ['needs:', 'needs:   # later', 'needs:\n- alpha:62', 'needs:\n- alpha:62\n- beta:33']) {
      const r = parseNeeds(objectiveMd({ raw }));
      assert.deepEqual(r, { present: true, refs: [], malformed: [{ text: 'needs:', reason: 'indent the list, or write needs: [] for none' }] }, raw);
    }
  });

  for (const [what, raw, refs, malformed] of [
    ['a list over several lines in brackets', 'needs: [\n  alpha:62,\n  "beta:33"\n]', [], ['alpha:62,', '"beta:33"']],
    ['brackets that are not closed', 'needs: [alpha:62,\n  beta:33]', [], ['[alpha:62,', 'beta:33]']],
    ['a line without a dash inside the list', 'needs:\n  - alpha:62\n  beta:33', ['alpha:62'], ['beta:33']],
    ['another bullet inside the list', 'needs:\n  - alpha:62\n  * beta:33', ['alpha:62'], ['* beta:33']],
    ['a tab after the dash', 'needs:\n  - alpha:62\n  -\tbeta:33', ['alpha:62'], ['-\tbeta:33']],
    ['an item that is not indented, and the ones it hides', 'needs: [\n- gamma:24\n  - alpha:61', [], ['- gamma:24', '- alpha:61']],
    ['an empty item', 'needs:\n  - alpha:62\n  -', ['alpha:62'], ['-']],
    ['a list under a value on the line', 'needs: alpha:62\n  - beta:33', ['alpha:62'], ['- beta:33']],
    ['a list under brackets', 'needs: [alpha:62]\n  - beta:33', ['alpha:62'], ['- beta:33']],
    ['two references in one item', 'needs: alpha:62, beta:33', [], ['alpha:62, beta:33']],
    ['the word none', 'needs: none', [], ['none']],
  ]) {
    test(`${what}`, () => {
      assert.deepEqual(needsOf(raw), { present: true, refs, malformed });
    });
  }

  test('a mapping is malformed', () => {
    const r = needsOf('needs:\n  alpha: 62');
    assert.deepEqual(r.refs, []);
    assert.ok(r.present && r.malformed.length);
  });

  test('a second needs: key is malformed, and both lists are read', () => {
    assert.deepEqual(needsOf('needs: [alpha:62]\nowner: none\nneeds: []'), { present: true, refs: ['alpha:62'], malformed: ['needs:'] });
  });

  test('a needs: line in the body is malformed when the frontmatter has none', () => {
    const r = parseNeeds(`${objectiveMd()}\nneeds: [alpha:62]\n`);
    assert.equal(r.present, false);
    assert.deepEqual(r.refs, []);
    assert.equal(r.malformed.length, 1);
    assert.equal(r.malformed[0].text, 'needs: [alpha:62]');
    assert.match(r.malformed[0].reason, /found in the body/);
    assert.equal(parseNeeds('# Item\n\nneeds:\n  - alpha:62\n').malformed.length, 1);
  });

  test('a needs: line in the body is ignored inside a code fence, or when the frontmatter has the key', () => {
    assert.deepEqual(needs(`${objectiveMd()}\n\`\`\`yaml\nneeds: [alpha:62]\n\`\`\`\n`), { present: false, refs: [], malformed: [] });
    assert.deepEqual(needs(`${objectiveMd()}\n~~~~\n\`\`\`\nneeds: [alpha:62]\n~~~~\n`), { present: false, refs: [], malformed: [] });
    assert.deepEqual(needs(`${objectiveMd({ needs: [] })}\nneeds: [alpha:62]\n`), { present: true, refs: [], malformed: [] });
  });

  test('anything that is not text gives present: false, without throwing', () => {
    for (const value of [undefined, null, 62, {}, []]) assert.deepEqual(parseNeeds(value), { present: false, refs: [], malformed: [] });
  });
});

// TRD 97-06 (gap closure, D-97-05): a line meant as the needs: key and not read as it would lose a need without a message.
describe('parseNeeds: a near miss of the needs: key is malformed, never lost', () => {
  const reason = /^is not the needs: key: write needs: at the start of a line of the frontmatter/;
  const good = 'needs: [alpha:61]\n';

  /** The near miss is reported once, with its own reason, alone and after a good list whose ref is kept. */
  function reportsOnce(raw, text, beside = raw) {
    for (const [frontmatter, present, refs] of [[raw, false, []], [good + beside, true, ['alpha:61']]]) {
      assert.deepEqual(needsOf(frontmatter), { present, refs, malformed: [text] }, frontmatter);
      assert.match(parseNeeds(objectiveMd({ raw: frontmatter })).malformed[0].reason, reason);
    }
  }

  // [what, frontmatter, the line that is shown, the frontmatter after a good list when it has to differ]
  for (const [what, raw, text, beside] of [
    ['a capital letter, over a list', 'Needs:\n  - beta:33', 'Needs:'],
    ['capitals', 'NEEDS: [beta:33]', 'NEEDS: [beta:33]'],
    ['the singular, over a list', 'need:\n  - beta:33', 'need:'],
    ['a space before the colon', 'needs : [beta:33]', 'needs : [beta:33]'],
    ['double quotes', '"needs": [beta:33]', '"needs": [beta:33]'],
    ['single quotes, over a list', "'needs':\n  - beta:33", "'needs':"],
    ['an indent, over a list', '  needs:\n    - beta:33', 'needs:', 'overrides:\n  needs:\n    - beta:33'],
    ['a tab before it', '\tneeds: [beta:33]', 'needs: [beta:33]', 'overrides:\n\tneeds: [beta:33]'],
    ['first under another key', 'overrides:\n  needs: [beta:33]', 'needs: [beta:33]'],
    ['after another key under one', 'overrides:\n  depth: quick\n  needs: [beta:33]', 'needs: [beta:33]'],
    ['in braces after a key', 'overrides: { depth: "quick", needs: [beta:33] }', 'overrides: { depth: "quick", needs: [beta:33] }'],
    ['in braces, first', 'overrides: { needs: [beta:33] }', 'overrides: { needs: [beta:33] }'],
    ['as a list item', '- needs: [beta:33]', '- needs: [beta:33]', 'checks:\n  - needs: [beta:33]'],
    ['no colon, over a list', 'needs\n  - beta:33', 'needs'],
    ['no colon, before a list in brackets', 'needs [beta:33]', 'needs [beta:33]'],
    ['an equals sign', 'needs=beta:33', 'needs=beta:33'],
    ['after the text of a value has ended', 'notes: |\n  some text\nNeeds: [beta:33]', 'Needs: [beta:33]'],
  ]) {
    test(`reports ${what}`, () => {
      reportsOnce(raw, text, beside);
    });
  }

  const near = 'Needs: [beta:33]';
  for (const [what, text] of [
    ['after a byte order mark', `\uFEFF---\nwork: feature\n${near}\n---\n\n# Item\n`],
    ['after a blank line', `\n---\nwork: feature\n${near}\n---\n`],
    ['with spaces after the first ---', `---  \nwork: feature\n${near}\n---\n`],
    ['closed by ...', `---\nwork: feature\n${near}\n...\n\n# Item\n`],
    ['not closed', `---\nwork: feature\n${near}\n`],
    ['not closed, with CRLF line ends', `---\r\nwork: feature\r\n${near}\r\n`],
  ]) {
    test(`reports it in frontmatter that is not read: ${what}`, () => {
      assert.deepEqual(needs(text), { present: false, refs: [], malformed: [near] });
      assert.match(parseNeeds(text).malformed[0].reason, reason);
    });
  }

  test('reports a near miss inside an exact list once, not twice', () => {
    assert.deepEqual(needsOf('needs:\n  - alpha:61\n  needs: beta:33'), { present: true, refs: ['alpha:61'], malformed: ['needs: beta:33'] });
  });

  // ─── what is no near miss ──────────────────────────────────────────────────

  for (const raw of [
    // other keys that contain the word
    'needs_review: true',
    'needs-review: true',
    'needs.review: true',
    'needed: [beta:33]',
    '_needs: x',
    'special_needs: x',
    // text of a value
    'title: What the export needs: beta:33',
    'title: "needs: beta:33"',
    'tags: [needs, need]',
    'tags:\n  - needs',
    'tags:\n  - needs a review',
    'tags:\n  - "needs: a format"',
    'overrides: { note: "depth, needs: more" }',
    // block and quoted text
    'notes: |\n  needs: [beta:33]',
    'notes: >-\n  needs: [beta:33]',
    'notes: |2-   # why\n  needs: [beta:33]',
    'overrides:\n  why: |\n    needs: [beta:33]',
    'tags:\n  - |\n    needs: [beta:33]',
    'title: "first\n  needs: [beta:33]"',
    "title: 'first\n  needs: [beta:33]'",
    // comments
    '# needs: [beta:33]',
    '  # needs: [beta:33]',
  ]) {
    test(`reports nothing for ${JSON.stringify(raw)}`, () => {
      assert.deepEqual(needsOf(raw), { present: false, refs: [], malformed: [] });
      assert.deepEqual(needsOf(`${raw}\n${good}`.trimEnd()), { present: true, refs: ['alpha:61'], malformed: [] });
    });
  }

  for (const [what, text] of [
    ['prose in the body', `${objectiveMd()}\nNeeds: a designer.\n`],
    ['a bold label in the body', `${objectiveMd()}\n**Needs:** beta:33\n`],
    ['a heading in the body', `${objectiveMd()}\n## Needs\n`],
    ['a file without frontmatter', '# Item\n\nNeeds: a designer.\n'],
    ['a file without frontmatter and a --- line in the middle', '# Item\n\n---\n\nNeeds: a designer.\n'],
    ['the body after a byte order mark and closed frontmatter', `\uFEFF${objectiveMd()}\nNeeds: a designer.\n\n\`\`\`yaml\nNeeds: [beta:33]\n\`\`\`\n`],
    ['the body after an empty frontmatter block', '---\n---\n\nNeeds: a designer.\n'],
  ]) {
    test(`reports nothing for ${what}`, () => {
      assert.deepEqual(needs(text), { present: false, refs: [], malformed: [] });
    });
  }
});

// quick 59: `depends_on:` is what people write in an OBJECTIVE.md before they hear of `needs:`. It is not read, so it is said.
describe('ignoredDependsOn: the value of a depends_on: key, which is not read', () => {
  const md = (raw) => objectiveMd({ raw });
  for (const [what, raw, value] of [
    ['a flow list', 'depends_on: [49, 50]', '[49, 50]'],
    ['a flow list with quoted items', 'depends_on: ["49-01", \'50\']', '[49-01, 50]'],
    ['a flow list over several lines', 'depends_on: [\n  49,\n  50,\n]', '[49, 50]'],
    ['a block list', 'depends_on:\n  - 49\n  - "50"', '[49, 50]'],
    ['a block list without indentation', 'depends_on:\n- 49\n- 50\nmilestone: v1', '[49, 50]'],
    ['a block list with a comment and an empty line', 'depends_on:\n  # why\n\n  - 49 # first', '[49]'],
    ['plain text', 'depends_on: Objective 50', 'Objective 50'],
    ['quoted text', 'depends_on: "Objective 50 and #51"', 'Objective 50 and #51'],
    ['text before a comment', 'depends_on: Objective 50   # decided later', 'Objective 50'],
    ['text on the lines below', 'depends_on:\n  Objective 50,\n  then 51', 'Objective 50, then 51'],
    ['block text', 'depends_on: |\n  Objective 50\n  and 51', 'Objective 50 and 51'],
    ['folded text', 'depends_on: >-\n  Objective 50', 'Objective 50'],
    ['a list that has none beside a number', 'depends_on: [none, 50]', '[50]'],
  ]) {
    test(`gives ${what}`, () => {
      assert.equal(ignoredDependsOn(md(raw)), value);
      assert.equal(ignoredDependsOn(md(raw).replace(/\n/g, '\r\n')), value);
    });
  }

  for (const raw of [
    'depends_on:', 'depends_on: []', 'depends_on: [ ]', 'depends_on: none', 'depends_on: None', 'depends_on: "none"', 'depends_on: ""',
    'depends_on: [none]', 'depends_on:\n  - none', 'depends_on: [] # nothing', 'depends_on: null', 'depends_on: ~', 'depends_on: [',
    'depends_on:\n  - ""',
  ]) {
    test(`gives nothing for ${JSON.stringify(raw)}`, () => {
      assert.equal(ignoredDependsOn(md(raw)), null);
    });
  }

  for (const [what, text] of [
    ['no depends_on: at all', objectiveMd()],
    ['another key that starts the same', md('depends_on_note: 50')],
    ['the key under another key', md('overrides:\n  depends_on: [50]')],
    ['the word inside block text', md('notes: |\n  depends_on: 50')],
    ['the word in the body', `${objectiveMd()}\ndepends_on: 50\n`],
    ['a file without frontmatter', '# Item\n\ndepends_on: 50\n'],
    ['no text', undefined],
  ]) {
    test(`gives nothing for ${what}`, () => {
      assert.equal(ignoredDependsOn(text), null);
    });
  }
});
