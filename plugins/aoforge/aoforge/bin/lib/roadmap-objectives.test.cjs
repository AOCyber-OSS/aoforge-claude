'use strict';

// roadmap-objectives.test.cjs (TRD 97-03) — roadmapObjectives(content), the text half of analyzeRoadmap: it reads a
// ROADMAP.md given as text, so a roadmap read from another repository and the local file go through one parser.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { roadmapObjectives, analyzeRoadmap } = require('./roadmap.cjs');
const { MEMBERS, OUTSIDE_DEPENDS, DEPENDS, roadmapFor } = require('./__fixtures__/program-fixtures.cjs');

const cleanup = [];
afterEach(() => {
  while (cleanup.length) fs.rmSync(cleanup.pop(), { recursive: true, force: true });
});

/** One objective section whose body is the given lines. */
const section = (...lines) => ['### Objective 5: Item 5', '', ...lines, ''].join('\n');
const dependsText = (...lines) => roadmapObjectives(section(...lines))[0].depends_text;

describe('roadmapObjectives: the fields of each objective', () => {
  test('gives number, name, goal, depends_on, depends_text, depends_list, depends_table, depends_other and roadmap_complete, in document order', () => {
    const text = [
      '- [x] **Objective 5: Item 5**',
      '- [ ] **Objective 4.1: Item 4.1**',
      '',
      section('**Goal:** Placeholder goal.', '**Depends on:** 61;', 'beta 33.', '**Status:** Planned'),
      '### Objective 4.1: Item 4.1 (INSERTED)',
      '',
      '**Goal**: Another goal.',
      '**Depends on**: Objective 5',
      '',
    ].join('\n');
    assert.deepEqual(roadmapObjectives(text), [
      { number: '5', name: 'Item 5', goal: 'Placeholder goal.', depends_on: '61;', depends_text: '61; beta 33.', depends_list: null, depends_table: null, depends_other: null, roadmap_complete: true },
      { number: '4.1', name: 'Item 4.1', goal: 'Another goal.', depends_on: 'Objective 5', depends_text: 'Objective 5', depends_list: null, depends_table: null, depends_other: null, roadmap_complete: false },
    ]);
  });

  test('gives null for a missing goal and a missing "Depends on" line', () => {
    const [o] = roadmapObjectives(section('Only text.'));
    assert.equal(o.goal, null);
    assert.equal(o.depends_on, null);
    assert.equal(o.depends_text, null);
  });

  test('never borrows the "Depends on" line of the next objective', () => {
    const [five, six] = roadmapObjectives(`${section('**Goal:** Placeholder goal.')}\n### Objective 6: Item 6\n\n**Depends on:** 61\n`);
    assert.equal(five.depends_text, null);
    assert.equal(six.depends_text, '61');
  });

  test('gives an empty list for text without an objective heading', () => {
    assert.deepEqual(roadmapObjectives('# Roadmap\n\nNothing here.\n'), []);
  });

  test('reads the same from CRLF text as from LF text', () => {
    const text = section('**Goal:** Placeholder goal.', '**Depends on:** 61;', 'beta 33.', '**Status:** Planned');
    assert.deepEqual(roadmapObjectives(text.replace(/\n/g, '\r\n')), roadmapObjectives(text));
  });

  test('reads every line of the fixture roadmaps, in both label forms', () => {
    for (const { name } of MEMBERS) {
      for (const o of roadmapObjectives(roadmapFor(name))) {
        const key = `${name}:${o.number}`;
        assert.equal(o.depends_text, { ...DEPENDS, ...OUTSIDE_DEPENDS }[key], key);
        assert.equal(o.depends_list, null, key);
        assert.equal(o.depends_table, null, key);
        assert.equal(o.depends_other, null, key);
        assert.equal(o.name, `Item ${o.number}`);
      }
    }
  });
});

describe('roadmapObjectives: where depends_text ends', () => {
  test('is null for an empty value followed by the next label, where depends_on keeps what it always gave', () => {
    const [o] = roadmapObjectives(section('**Depends on:**', '**Status:** Planned'));
    assert.equal(o.depends_text, null);
    assert.equal(o.depends_on, '**Status:** Planned');
  });

  test('joins a value wrapped over several lines', () => {
    assert.equal(dependsText('**Depends on:** 61;', '  beta 33 and', '34.'), '61; beta 33 and 34.');
  });

  test('joins a value that starts on the line after the label', () => {
    assert.equal(dependsText('**Depends on:**', '61; beta 33.'), '61; beta 33.');
  });

  test('keeps a wrapped line that starts with bold text and no colon', () => {
    assert.equal(dependsText('**Depends on:** Objective 4;', '**outside approval**. Wait for it before starting.'),
      'Objective 4; **outside approval**. Wait for it before starting.');
  });

  test('keeps a wrapped line that starts with a number and a period: it is not a list item', () => {
    assert.equal(dependsText('**Depends on:** 61, 62,', '72. Pairs well with beta 36.'), '61, 62, 72. Pairs well with beta 36.');
    assert.equal(dependsText('**Depends on:** 3,', '1.'), '3, 1.');
  });

  test('keeps a wrapped line that starts with a plus: "+" joins references', () => {
    assert.equal(dependsText('**Depends on:** Objectives 45, 46 (must land)', '+ 39, 40.'), 'Objectives 45, 46 (must land) + 39, 40.');
  });

  for (const [what, line] of [
    ['a blank line', ''],
    ['a line of spaces', '   '],
    ['the next label, colon inside the bold', '**Status:** 62'],
    ['the next label, colon outside the bold', '**Status**: 62'],
    ['a label with an aside before its colon', '**Success Criteria** (what must be TRUE):'],
    ['a heading', '#### Notes on 62'],
    ['a dash list item', '- 62'],
    ['an indented list item', '  * 62'],
    ['a list item that starts a numbered list', '1. The criterion of 62'],
    ['a table row', '| 62 | 63 |'],
  ]) {
    test(`ends at ${what}`, () => {
      assert.equal(dependsText('**Depends on:** 61.', line, 'More text about 62.'), '61.');
    });
  }
});

// D-97-05: depends_text ends at a list, so a list that belongs to the value is given apart, for a caller to report.
describe('roadmapObjectives: depends_list, the list that directly follows the value', () => {
  const dependsList = (...lines) => roadmapObjectives(section(...lines))[0].depends_list;

  test('holds every item of the list, with its wrapped lines, as written', () => {
    assert.equal(dependsList('**Depends on:** 61.', '- beta 33', '  for its examples', '  - gamma 24', '* alpha 72', '**Status:** Planned'),
      '- beta 33 for its examples - gamma 24 * alpha 72');
  });

  test('holds a numbered list', () => {
    assert.equal(dependsList('**Depends on:** these:', '1. beta 33', '2. gamma 24'), '1. beta 33 2. gamma 24');
  });

  test('holds the list of a value that is only a list', () => {
    const [o] = roadmapObjectives(section('**Depends on:**', '- beta 33'));
    assert.equal(o.depends_text, null);
    assert.equal(o.depends_list, '- beta 33');
  });

  test('holds an item whose bold text names a number: it can state a need', () => {
    assert.equal(dependsList('**Depends on:** 61.', '- **beta 33**: the format'), '- **beta 33**: the format');
  });

  for (const [what, ...lines] of [
    ['a blank line', '', '- beta 33'],
    ['a heading', '#### Notes', '- beta 33'],
    ['the next label', '**Status:** Planned', '- beta 33'],
    ['a table row', '| 62 | 63 |', '- beta 33'],
    ['a list item that is a field, colon outside the bold', '- **Requirements**: PRG-04', '- beta 33'],
    ['a list item that is a field, colon inside the bold', '- **Status:** Planned', '- beta 33'],
    ['nothing: the text wraps', 'beta 33 and', '34.'],
  ]) {
    test(`is null when the value is followed by ${what}`, () => {
      assert.equal(dependsList('**Depends on:** 61.', ...lines), null);
    });
  }

  for (const line of ['', '#### Notes', '**Status:** Planned', '| 62 | 63 |', '- **Requirements**: PRG-04']) {
    test(`ends at ${line || 'a blank line'}`, () => {
      assert.equal(dependsList('**Depends on:** 61.', '- beta 33', line, '- gamma 24'), '- beta 33');
    });
  }

  test('leaves out checkbox lines: they are the plans of the objective', () => {
    assert.equal(dependsList('**Depends on:** 61.', '- [ ] 05-01: First plan', '  with a wrapped line', '- [x] 05-02: Second plan'), null);
    assert.equal(dependsList('**Depends on:** 61.', '- [ ] 05-01: First plan', '- beta 33'), '- beta 33');
  });
});

// D-97-05: depends_text also ends at a table row, so a table that belongs to the value is given apart in the same way.
describe('roadmapObjectives: depends_table, the table that directly follows the value', () => {
  const valueOf = (...lines) => roadmapObjectives(section(...lines))[0];
  const dependsTable = (...lines) => valueOf(...lines).depends_table;

  test('holds every row of the table, as written', () => {
    assert.equal(dependsTable('**Depends on:** 61.', '| Needs | Why |', '|---|---|', '  | beta 33 | format |', '**Status:** Planned'),
      '| Needs | Why | |---|---| | beta 33 | format |');
  });

  test('holds the table of a value that is only a table', () => {
    const o = valueOf('**Depends on:**', '| beta 33 |');
    assert.deepEqual([o.depends_text, o.depends_list, o.depends_table], [null, null, '| beta 33 |']);
  });

  test('holds what follows the table with nothing between: a row without pipes and a list', () => {
    const o = valueOf('**Depends on:** 61.', '| beta 33 |', 'gamma 24', '- alpha 72');
    assert.deepEqual([o.depends_text, o.depends_list, o.depends_table], ['61.', null, '| beta 33 | gamma 24 - alpha 72']);
  });

  test('holds the table that follows the list of the value, beside the list', () => {
    const o = valueOf('**Depends on:** 61.', '- beta 33', '| gamma 24 |');
    assert.deepEqual([o.depends_list, o.depends_table], ['- beta 33', '| gamma 24 |']);
  });

  for (const [what, ...lines] of [
    ['a blank line', '', '| beta 33 |'],
    ['a heading', '#### Notes', '| beta 33 |'],
    ['the next label', '**Status:** Planned', '| beta 33 |'],
    ['a list item that is a field', '- **Requirements**: PRG-04', '| beta 33 |'],
    ['checkbox lines: the table stands under the plans', '- [ ] 05-01: First plan', '| beta 33 |'],
    ['nothing: the text wraps', 'beta 33 and', '34.'],
  ]) {
    test(`is null when the value is followed by ${what}`, () => {
      assert.equal(dependsTable('**Depends on:** 61.', ...lines), null);
    });
  }

  for (const line of ['', '#### Notes', '**Status:** Planned', '- **Requirements**: PRG-04']) {
    test(`ends at ${line || 'a blank line'}`, () => {
      assert.equal(dependsTable('**Depends on:** 61.', '| beta 33 |', line, '| gamma 24 |'), '| beta 33 |');
    });
  }

  test('leaves out checkbox lines: they are the plans of the objective', () => {
    assert.equal(dependsTable('**Depends on:** 61.', '| beta 33 |', '- [ ] 05-01: First plan', '  with a wrapped line'), '| beta 33 |');
  });
});

// D-97-05 (TRD 97-06): only the first label of a section is read, so every other one is given apart for a caller to report.
describe('roadmapObjectives: depends_other, every other "Depends on" label of the section', () => {
  const valueOf = (...lines) => roadmapObjectives(section(...lines))[0];
  const textAndOther = (...lines) => {
    const o = valueOf(...lines);
    return [o.depends_text, o.depends_other];
  };

  for (const form of [
    '**Depends on:** beta 33',
    '**Depends on**: beta 33',
    '- **Depends on:** beta 33',
    '**Depends on:**',
    '**Depends on:** Nothing.',
    '**Depends on :** beta 33',
    '**Depends on** beta 33',
    '**Depends on (other projects):** beta 33',
    '__Depends on:__ beta 33',
    '*Depends-on:* beta 33',
    'Depends on: beta 33',
    '#### Depends on',
    '| **Depends on** | beta 33 |',
  ]) {
    test(`gives ${form} after the value, as written`, () => {
      assert.deepEqual(textAndOther('**Depends on:** Nothing.', '', form), ['Nothing.', form]);
    });
  }

  test('gives only the part from the label of a line that says other things first', () => {
    assert.deepEqual(textAndOther('**Goal:** Placeholder goal (Depends on: beta 33).', '**Depends on:** Nothing.'),
      ['Nothing.', 'Depends on: beta 33).']);
  });

  test('gives a form that is not read as the value, standing before the first label', () => {
    assert.deepEqual(textAndOther('Depends on: beta 33', '', '**Depends on:** 61.'), ['61.', 'Depends on: beta 33']);
  });

  test('gives two more labels, one directly under the value, joined by a space', () => {
    assert.deepEqual(textAndOther('**Depends on:** 61.', '**Depends on:** beta 33', '', 'Depends on: gamma 24'),
      ['61.', '**Depends on:** beta 33 Depends on: gamma 24']);
  });

  test('gives the label of a section without a first label', () => {
    assert.deepEqual(textAndOther('Depends on: beta 33'), [null, 'Depends on: beta 33']);
  });

  test('reads the same from CRLF text as from LF text', () => {
    const text = section('**Goal:** Placeholder goal.', '**Depends on:** 61.', '**Status:** Planned', '', '**Depends on:** beta 33', 'Depends on: gamma 24');
    assert.equal(roadmapObjectives(text)[0].depends_other, '**Depends on:** beta 33 Depends on: gamma 24');
    assert.deepEqual(roadmapObjectives(text.replace(/\n/g, '\r\n')), roadmapObjectives(text));
  });

  test('gives a label under a lower heading of the same objective', () => {
    assert.deepEqual(textAndOther('**Depends on:** 61.', '', '#### Notes', '', '**Depends on:** beta 33'), ['61.', '**Depends on:** beta 33']);
    const [o] = roadmapObjectives(['## Objective 5: Item 5', '', '**Depends on:** 61.', '', '### Notes', '', '**Depends on:** beta 33', ''].join('\n'));
    assert.deepEqual([o.depends_text, o.depends_other], ['61.', '**Depends on:** beta 33']);
  });

  for (const heading of ['## Later', '### Idea: Item']) {
    test(`takes no label under ${heading}, which is another section`, () => {
      assert.deepEqual(textAndOther('**Depends on:** 61.', '', heading, '', '**Depends on:** beta 33'), ['61.', null]);
      assert.deepEqual(textAndOther('Only text.', '', heading, '', '**Depends on:** Nothing.'), [null, null]);
    });
  }

  for (const fence of ['```', '~~~']) {
    test(`takes a ## line inside a ${fence} block for code, not for the end of the section`, () => {
      const block = [`${fence}markdown`, '## Heading in an example', fence];
      const second = ['**Depends on:** 61.', '', ...block, '', '**Depends on:** beta 33'];
      assert.deepEqual(textAndOther(...second), ['61.', '**Depends on:** beta 33']);
      assert.deepEqual(textAndOther(...block, '', '**Depends on:** beta 33'), ['beta 33', null]);
      assert.deepEqual(roadmapObjectives(section(...second).replace(/\n/g, '\r\n')), roadmapObjectives(section(...second)));
      // a heading after the block still ends the section
      assert.deepEqual(textAndOther('**Depends on:** 61.', '', ...block, '', '## Later', '', '**Depends on:** beta 33'), ['61.', null]);
    });
  }

  for (const line of [
    'It depends on the format.',
    'depends on the export of beta 33',
    'Depends on beta 33 for its examples.',
    '**Depends on the vendor** for now.',
    '- [ ] 05-01: First plan, "Depends on" text',
  ]) {
    test(`is null for ${line}`, () => {
      assert.equal(valueOf('**Depends on:** 61.', '', line).depends_other, null);
    });
  }

  test('is null for what the value already holds: a second label on its line, or in its list', () => {
    assert.equal(valueOf('**Depends on:** 61. **Depends on:** beta 33').depends_other, null);
    const o = valueOf('**Depends on:** 61.', '- Depends on: beta 33');
    assert.deepEqual([o.depends_list, o.depends_other], ['- Depends on: beta 33', null]);
  });
});

// ─── analyzeRoadmap is unchanged ─────────────────────────────────────────────────────────────────────────────────────

const ANALYZE_ROADMAP = [
  '# Roadmap: Fixture',
  '',
  '## v1.0 First milestone',
  '',
  '- [x] **Objective 1: Item 1**',
  '- [ ] **Objective 2: Item 2**',
  '- [ ] **Objective 2.1: Item 2.1**',
  '- [ ] **Objective 9: Item 9**',
  '',
  '## Objective 1: Item 1',
  '',
  '**Goal:** Placeholder goal 1.',
  '**Depends on:** Nothing.',
  '',
  '### Objective 2: Item 2',
  '',
  '**Goal**: Placeholder goal 2.',
  '**Depends on**: Objective 1;',
  'alpha 61.',
  '',
  '### Objective 2.1: Item 2.1 (INSERTED)',
  '',
  '**Goal:** Placeholder goal 2.1.',
  '**Depends on:**',
  '**Status:** Planned',
  '',
  '## v1.1 Second milestone',
  '',
  '### Objective 3: Item 3',
  '',
  'No labels here.',
  '',
  '#### Objective 4: Item 4',
  '',
  '**Depends on:** 3',
  '',
  '### Objective 5: Item 5',
  '',
  '### Objective 6: Item 6',
  '',
].join('\n');

const ANALYZE_DISK = {
  '01-item-1': ['01-01-TRD.md', '01-01-SUMMARY.md'],
  '02-item-2': ['02-01-TRD.md', '02-02-TRD.md', '02-01-SUMMARY.md'],
  '02.1-item-2-1': ['02.1-01-TRD.md'],
  '03-item-3': ['03-RESEARCH.md'],
  '04-item-4': ['04-CONTEXT.md'],
  '05-item-5': [],
};

// The output for that project, captured from the code as it was before roadmapObjectives was extracted.
const ANALYZE_BEFORE = `{
 "milestones": [
  {
   "heading": "v1.0 First milestone",
   "version": "v1.0"
  },
  {
   "heading": "v1.1 Second milestone",
   "version": "v1.1"
  }
 ],
 "objectives": [
  {
   "number": "1",
   "name": "Item 1",
   "goal": "Placeholder goal 1.",
   "depends_on": "Nothing.",
   "job_count": 1,
   "summary_count": 1,
   "has_context": false,
   "has_research": false,
   "disk_status": "complete",
   "roadmap_complete": true
  },
  {
   "number": "2",
   "name": "Item 2",
   "goal": "Placeholder goal 2.",
   "depends_on": "Objective 1;",
   "job_count": 2,
   "summary_count": 1,
   "has_context": false,
   "has_research": false,
   "disk_status": "partial",
   "roadmap_complete": false
  },
  {
   "number": "2.1",
   "name": "Item 2.1",
   "goal": "Placeholder goal 2.1.",
   "depends_on": "**Status:** Planned",
   "job_count": 1,
   "summary_count": 0,
   "has_context": false,
   "has_research": false,
   "disk_status": "planned",
   "roadmap_complete": false
  },
  {
   "number": "3",
   "name": "Item 3",
   "goal": null,
   "depends_on": null,
   "job_count": 0,
   "summary_count": 0,
   "has_context": false,
   "has_research": true,
   "disk_status": "researched",
   "roadmap_complete": false
  },
  {
   "number": "4",
   "name": "Item 4",
   "goal": null,
   "depends_on": "3",
   "job_count": 0,
   "summary_count": 0,
   "has_context": true,
   "has_research": false,
   "disk_status": "discussed",
   "roadmap_complete": false
  },
  {
   "number": "5",
   "name": "Item 5",
   "goal": null,
   "depends_on": null,
   "job_count": 0,
   "summary_count": 0,
   "has_context": false,
   "has_research": false,
   "disk_status": "empty",
   "roadmap_complete": false
  },
  {
   "number": "6",
   "name": "Item 6",
   "goal": null,
   "depends_on": null,
   "job_count": 0,
   "summary_count": 0,
   "has_context": false,
   "has_research": false,
   "disk_status": "no_directory",
   "roadmap_complete": false
  }
 ],
 "objective_count": 7,
 "completed_objectives": 1,
 "total_jobs": 4,
 "total_summaries": 2,
 "progress_percent": 50,
 "current_objective": "2",
 "next_objective": "3",
 "missing_objective_details": [
  "9"
 ]
}`;

test('analyzeRoadmap output is byte-identical to the output before the text parser was extracted', () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-roadmap-objectives-'));
  cleanup.push(project);
  const planning = path.join(project, '.aoforge');
  for (const [dir, files] of Object.entries(ANALYZE_DISK)) {
    fs.mkdirSync(path.join(planning, 'objectives', dir), { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(planning, 'objectives', dir, f), '# Fixture\n', 'utf-8');
  }
  fs.writeFileSync(path.join(planning, 'ROADMAP.md'), ANALYZE_ROADMAP, 'utf-8');
  assert.equal(JSON.stringify(analyzeRoadmap(project), null, 1), ANALYZE_BEFORE);
});
