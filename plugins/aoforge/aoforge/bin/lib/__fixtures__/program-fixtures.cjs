'use strict';

// program-fixtures.cjs (TRD 97-03) — a hand-built reference program for the link and table parsers and for the program
// commands that read them: 28 items in 8 projects.
//
// Every project name, objective number and sentence here is INVENTED. Only the shapes (label forms, separators,
// parentheses, trailing sentences, a hand-written step table) follow real roadmaps. Keep it that way: this repository is
// published to a public mirror. Titles are `Item <N>`, the table's What column is `-`, slugs are `example-org/<member>`.
//
// Three name traps are deliberate: `alpha` starts `alpha-node`, `epsilon-app` has a hyphen, `eta` ends `beta` and `zeta`.

/** The program's members in file order, with the objectives it lists (28 in all). */
const MEMBERS = [
  { name: 'alpha', slug: 'example-org/alpha', objectives: ['61', '62', '63', '64', '65', '66', '67', '68', '69', '70', '71', '72'] },
  { name: 'beta', slug: 'example-org/beta', objectives: ['32', '33', '34', '35', '36'] },
  { name: 'gamma', slug: 'example-org/gamma', objectives: ['24'] },
  { name: 'delta', slug: 'example-org/delta', objectives: ['4', '5', '6'] },
  { name: 'epsilon-app', slug: 'example-org/epsilon-app', objectives: ['2', '3', '4', '5'] },
  { name: 'alpha-node', slug: 'example-org/alpha-node', objectives: ['28'] },
  { name: 'zeta', slug: 'example-org/zeta', objectives: ['1207'] },
  { name: 'eta', slug: 'example-org/eta', objectives: ['25'] },
];

const MEMBER_NAMES = MEMBERS.map((m) => m.name);

/** The "Depends on" text of each of the 28 items, keyed `<member>:<objective>`. */
const DEPENDS = {
  'alpha:61': 'Nothing new. Builds on the export that already exists.',
  'alpha:62': '61.',
  'alpha:63': '62; beta 35 (trial results).',
  'alpha:64': '62.',
  'alpha:65': '62.',
  'alpha:66': '61; beta 33 and 34; gamma 24.',
  'alpha:67': '61; gamma 24. The last check runs against a stand-in until delta 5.',
  'alpha:68': '70.',
  'alpha:69': '61, 70.',
  'alpha:70': 'Nothing.',
  'alpha:71': 'Nothing. Uses tables that are already there.',
  'alpha:72': '62, 71; beta 33. Pairs well with beta 36.',
  'beta:32': 'Nothing.',
  'beta:33': 'alpha 61 (format and examples).',
  'beta:34': 'alpha 61; objective 33; objective 31 (request source).',
  'beta:35': 'Objective 33.',
  'beta:36': 'Objective 33; alpha 71, 72.',
  'gamma:24': 'Nothing new. Uses packages that are already shipped.',
  'delta:4': 'gamma 24 for remote senders. The rest can start now.',
  'delta:5': 'Objective 4; alpha 67; epsilon-app 2 for real hardware.',
  'delta:6': 'Objective 4; **outside approval**. Wait for it before starting.',
  'epsilon-app:2': 'gamma 24. The forms in criterion 1 can start now.',
  'epsilon-app:3': 'Objective 2; alpha 69 (shared rules).',
  'epsilon-app:4': 'Objective 2; alpha 69 and 70.',
  'epsilon-app:5': 'Objective 2; **outside approval**. Wait for it before starting.',
  'alpha-node:28': 'Objective 18; alpha 69 (shared rules); epsilon-app 2. It does not need Objective 14, which is on hold.',
  'zeta:1207': 'The review list (plan-home X5) and delta objective 5 (follow-up steps).',
  'eta:25': 'Objective 22 (web pages); alpha 62 and 71; delta 4. Objective 20 for private sites only.',
};

/** Objectives that a link points at but the program does not list; they are in their member's roadmap. */
const OUTSIDE_DEPENDS = {
  'beta:31': 'Objective 30',
  'alpha-node:18': 'Objective 11 (from the first release)',
  'eta:22': 'Objective 21',
};

/** The links each item's text must give, in order: 45 in all. */
const EXPECTED_LINKS = {
  'alpha:61': [],
  'alpha:62': ['alpha:61'],
  'alpha:63': ['alpha:62', 'beta:35'],
  'alpha:64': ['alpha:62'],
  'alpha:65': ['alpha:62'],
  'alpha:66': ['alpha:61', 'beta:33', 'beta:34', 'gamma:24'],
  'alpha:67': ['alpha:61', 'gamma:24'],
  'alpha:68': ['alpha:70'],
  'alpha:69': ['alpha:61', 'alpha:70'],
  'alpha:70': [],
  'alpha:71': [],
  'alpha:72': ['alpha:62', 'alpha:71', 'beta:33'],
  'beta:32': [],
  'beta:33': ['alpha:61'],
  'beta:34': ['alpha:61', 'beta:33', 'beta:31'],
  'beta:35': ['beta:33'],
  'beta:36': ['beta:33', 'alpha:71', 'alpha:72'],
  'gamma:24': [],
  'delta:4': ['gamma:24'],
  'delta:5': ['delta:4', 'alpha:67', 'epsilon-app:2'],
  'delta:6': ['delta:4'],
  'epsilon-app:2': ['gamma:24'],
  'epsilon-app:3': ['epsilon-app:2', 'alpha:69'],
  'epsilon-app:4': ['epsilon-app:2', 'alpha:69', 'alpha:70'],
  'epsilon-app:5': ['epsilon-app:2'],
  'alpha-node:28': ['alpha-node:18', 'alpha:69', 'epsilon-app:2'],
  'zeta:1207': ['delta:5'],
  'eta:25': ['eta:22', 'alpha:62', 'alpha:71', 'delta:4'],
};

/** The note on a link, `<item> -> <link>`. */
const EXPECTED_LINK_NOTES = {
  'delta:4 -> gamma:24': 'for remote senders',
  'delta:5 -> epsilon-app:2': 'for real hardware',
};

/** Text kept as a note, one for each of these 10 items. */
const EXPECTED_NOTES = {
  'alpha:61': ['Builds on the export that already exists'],
  'alpha:67': ['The last check runs against a stand-in until delta 5'],
  'alpha:71': ['Uses tables that are already there'],
  'alpha:72': ['Pairs well with beta 36'],
  'gamma:24': ['Uses packages that are already shipped'],
  'delta:4': ['The rest can start now'],
  'delta:6': ['Wait for it before starting'],
  'epsilon-app:2': ['The forms in criterion 1 can start now'],
  'epsilon-app:5': ['Wait for it before starting'],
  'zeta:1207': ['(plan-home X5)'],
};

/** Text the grammar cannot read, for these 5 items. */
const EXPECTED_UNPARSED = {
  'delta:6': ['outside approval'],
  'epsilon-app:5': ['outside approval'],
  'alpha-node:28': ['It does not need Objective 14, which is on hold'],
  'zeta:1207': ['The review list'],
  'eta:25': ['Objective 20 for private sites only'],
};

// alpha-node and eta write the label with the colon outside the bold; the others inside.
const COLON_OUTSIDE = new Set(['alpha-node', 'eta']);

/**
 * The ROADMAP.md of one member (by name): a checklist, then a heading, a goal, the "Depends on" line and a status line for
 * each listed and each outside objective, in number order. `overrides` maps an objective number to another "Depends on"
 * text (it may hold newlines), or to null for a section without the line.
 */
function roadmapFor(member, overrides = {}) {
  const texts = { ...OUTSIDE_DEPENDS, ...DEPENDS };
  const numbers = Object.keys(texts).filter((k) => k.startsWith(`${member}:`)).map((k) => k.slice(member.length + 1))
    .sort((a, b) => Number(a) - Number(b));
  const label = (l) => (COLON_OUTSIDE.has(member) ? `**${l}**:` : `**${l}:**`);
  const sections = numbers.map((n) => {
    const text = n in overrides ? overrides[n] : texts[`${member}:${n}`];
    return [
      `### Objective ${n}: Item ${n}`,
      '',
      `${label('Goal')} Placeholder goal.`,
      ...(text === null ? [] : [`${label('Depends on')} ${text}`]),
      `${label('Status')} Planned`,
      '',
    ].join('\n');
  });
  return [
    `# Roadmap: ${member}`,
    '',
    '## Objectives',
    '',
    ...numbers.map((n) => `- [ ] **Objective ${n}: Item ${n}**`),
    '',
    '## Objective Details',
    '',
    ...sections,
  ].join('\n');
}

const STEP_HEADING = '4. Work by project';

// One row per line: step, item cell, needs cell, the items it names, the needs it states.
const STEP_ROWS = [
  ['1', '`alpha` 61', '—', ['alpha:61'], []],
  ['1', '`beta` 32', '—', ['beta:32'], []],
  ['1', '`alpha` 70', '—', ['alpha:70'], []],
  ['1', '`alpha` 71', '—', ['alpha:71'], []],
  ['1', '`gamma` 24', '—', ['gamma:24'], []],
  ['1', '`delta` 4', 'gamma 24 for remote senders', ['delta:4'], ['gamma:24']],
  ['2', '`alpha` 62', '61', ['alpha:62'], ['alpha:61']],
  ['2', '`beta` 33', '61', ['beta:33'], ['alpha:61']],
  ['2', '`beta` 34', '61, beta 33', ['beta:34'], ['alpha:61', 'beta:33']],
  ['2', '`alpha` 67', '61, gamma 24', ['alpha:67'], ['alpha:61', 'gamma:24']],
  ['2', '`alpha` 68', '70', ['alpha:68'], ['alpha:70']],
  ['2', '`alpha` 69', '61, 70', ['alpha:69'], ['alpha:61', 'alpha:70']],
  ['2', '`epsilon-app` 2', 'gamma 24', ['epsilon-app:2'], ['gamma:24']],
  ['3', '`beta` 35', 'beta 33', ['beta:35'], ['beta:33']],
  ['3', '`alpha` 63', '62, beta 35', ['alpha:63'], ['alpha:62', 'beta:35']],
  ['3', '`alpha` 64, 65', '62', ['alpha:64', 'alpha:65'], ['alpha:62']],
  ['3', '`alpha` 66', 'beta 33 and 34, gamma 24', ['alpha:66'], ['beta:33', 'beta:34', 'gamma:24']],
  ['3', '`alpha` 72, `beta` 36', '62, 71, beta 33', ['alpha:72', 'beta:36'], ['alpha:62', 'alpha:71', 'beta:33']],
  ['3', '`delta` 5', 'delta 4, alpha 67', ['delta:5'], ['delta:4', 'alpha:67']],
  ['3', '`epsilon-app` 3, 4', 'epsilon-app 2, alpha 69', ['epsilon-app:3', 'epsilon-app:4'], ['epsilon-app:2', 'alpha:69']],
  ['3', '`alpha-node` 28', 'alpha 69, epsilon-app 2', ['alpha-node:28'], ['alpha:69', 'epsilon-app:2']],
  ['4', '`zeta` 1207', 'delta 5', ['zeta:1207'], ['delta:5']],
  ['4', '`eta` 25', 'alpha 62, 71; delta 4', ['eta:25'], ['alpha:62', 'alpha:71', 'delta:4']],
  ['Later', '`delta` 6, `epsilon-app` 5', 'Outside approval', ['delta:6', 'epsilon-app:5'], []],
];

/** What the step table's 24 rows must read as. */
const EXPECTED_ROWS = STEP_ROWS.map(([step, , , items, needs]) => ({ step, items, needs }));

/** A planning document with the step table under STEP_HEADING, between a section before it and one after it. */
const STEP_DOC = [
  '# Plan',
  '',
  'Text before the table.',
  '',
  '## 3. Earlier section',
  '',
  '| Step | Project and objective | Needs |',
  '|---|---|---|',
  '| 9 | `alpha` 99 | 98 |',
  '',
  `## ${STEP_HEADING}`,
  '',
  'Each step can start when the one before it is done.',
  '',
  '| Step | Project and objective | What | Needs |',
  '|---|---|---|---|',
  ...STEP_ROWS.map(([step, item, needs]) => `| ${step} | ${item} | - | ${needs} |`),
  '',
  '## 5. Next section',
  '',
  '| Step | Project and objective | What | Needs |',
  '|---|---|---|---|',
  '| 9 | `alpha` 98 | - | 97 |',
  '',
].join('\n');

/** The shared program file of the reference program. */
const PROGRAM_YAML = `# The reference program: invented projects and numbers.
name: reference
members:
  alpha:
    repo: example-org/alpha
    objectives: [61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72]
  beta:
    repo: example-org/beta
    objectives: [32, 33, 34, 35, 36]
  gamma:
    repo: example-org/gamma
    objectives: [24]
  delta:
    repo: example-org/delta
    objectives: [4, 5, 6]
  epsilon-app:
    repo: example-org/epsilon-app
    objectives: [2, 3, 4, 5]
  alpha-node:
    repo: example-org/alpha-node
    objectives: [28]
  zeta:
    repo: example-org/zeta
    objectives: [1207]
  eta:
    repo: example-org/eta
    objectives: [25]
external:
  - title: Outside approval
    blocks: [delta:6, epsilon-app:5]
steps:
  file: ../PLAN.md
  heading: "${STEP_HEADING}"
  default_member: alpha
`;

/**
 * An OBJECTIVE.md. `needs` is a list of references, written one per line (an empty list as `needs: []`); `status` adds a
 * status line; `raw` is frontmatter text used as it is, after them.
 */
function objectiveMd({ needs, status, raw } = {}) {
  const front = ['work: feature'];
  if (status !== undefined) front.push(`status: ${status}`);
  if (needs !== undefined) front.push(...(needs.length ? ['needs:', ...needs.map((n) => `  - "${n}"`)] : ['needs: []']));
  if (raw !== undefined) front.push(raw);
  return ['---', ...front, '---', '', '# Item', '', '## Goal', '', 'Placeholder goal.', ''].join('\n');
}

module.exports = {
  MEMBERS, MEMBER_NAMES, DEPENDS, OUTSIDE_DEPENDS, EXPECTED_LINKS, EXPECTED_LINK_NOTES, EXPECTED_NOTES, EXPECTED_UNPARSED,
  STEP_HEADING, STEP_DOC, EXPECTED_ROWS, PROGRAM_YAML, roadmapFor, objectiveMd,
};
