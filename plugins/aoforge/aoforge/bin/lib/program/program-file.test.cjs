'use strict';

// program-file.test.cjs (TRD 97-03) — the shared program file: what a good file gives, and that every mistake is refused
// with a message that names the place. All problems of a file are reported together.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { parseProgram } = require('./program-file.cjs');
const { MEMBERS, PROGRAM_YAML, STEP_HEADING } = require('../__fixtures__/program-fixtures.cjs');

/** A small good file; each test replaces or adds one part of it. */
const SMALL = [
  'name: small',
  'members:',
  '  alpha:',
  '    repo: example-org/alpha',
  '    objectives: [61, "4.10"]',
  '  beta:',
  '    repo: example-org/beta',
  '    objectives: [33]',
  '',
].join('\n');

/** The problems of `text` as `where: message` lines; the program must then be null. */
function problems(text) {
  const r = parseProgram(text);
  assert.equal(r.ok, false);
  assert.equal(r.program, null);
  return r.problems.map((p) => `${p.where}: ${p.message}`);
}
const swap = (from, to) => {
  assert.ok(SMALL.includes(from), from);
  return SMALL.replace(from, () => to);
};
/** The one problem of `text`. */
function problem(text) {
  const all = problems(text);
  assert.equal(all.length, 1, all.join('\n'));
  return all[0];
}

describe('parseProgram: a good file', () => {
  test('reads the reference program, members in file order', () => {
    const { ok, program, problems: found } = parseProgram(PROGRAM_YAML);
    assert.deepEqual(found, []);
    assert.equal(ok, true);
    assert.deepEqual(program, {
      name: 'reference',
      members: MEMBERS.map(({ name, slug, objectives }) => ({ name, repo: slug, objectives })),
      external: [{ title: 'Outside approval', blocks: ['delta:6', 'epsilon-app:5'], cleared: false }],
      steps: { file: '../PLAN.md', heading: STEP_HEADING, default_member: 'alpha' },
    });
  });

  test('external and steps are optional, also as empty keys', () => {
    const members = [
      { name: 'alpha', repo: 'example-org/alpha', objectives: ['61', '4.10'] },
      { name: 'beta', repo: 'example-org/beta', objectives: ['33'] },
    ];
    const expected = { ok: true, program: { name: 'small', members, external: [], steps: null }, problems: [] };
    assert.deepEqual(parseProgram(SMALL), expected);
    assert.deepEqual(parseProgram(`${SMALL}external:\nsteps:\n`), expected);
  });

  test('gives names and ids in canonical form', () => {
    const { program } = parseProgram(`${swap('  alpha:', '  Alpha:').replace('[33]', '["033"]')}external:\n  - title: Approval\n    blocks: [ALPHA:061, beta:33, beta:33]\n    cleared: true\n`);
    assert.deepEqual(program.members.map((m) => [m.name, m.objectives]), [['alpha', ['61', '4.10']], ['beta', ['33']]]);
    assert.deepEqual(program.external, [{ title: 'Approval', blocks: ['alpha:61', 'beta:33'], cleared: true }]);
  });

  test('takes a comment after a key that opens a block, as the shape in the module header writes it (TRD 97-05)', () => {
    const text = [
      'name: small   # one line',
      'members:   # the projects',
      '  alpha:   # the first',
      '    repo: example-org/alpha',
      '    objectives:   # its own',
      '      - 61',
      '',
      '      - "4.10"',
      'external:                      # optional: blockers outside every member',
      '  # a line of its own',
      '  - title: Approval',
      '    blocks:   # what it holds',
      '    - alpha:61',
      '    cleared: false             # optional',
      'steps:                         # optional: a table to compare',
      '  file: ../PLAN.md             # relative to this file',
      '  heading: "4. Work by project"',
      '',
    ].join('\r\n');
    const { program, problems: found } = parseProgram(text);
    assert.deepEqual(found, []);
    assert.deepEqual(program.members, [{ name: 'alpha', repo: 'example-org/alpha', objectives: ['61', '4.10'] }]);
    assert.deepEqual(program.external, [{ title: 'Approval', blocks: ['alpha:61'], cleared: false }]);
    assert.deepEqual(program.steps, { file: '../PLAN.md', heading: '4. Work by project', default_member: null });
  });

  test('keeps a value that starts with "#" on a key that opens no block', () => {
    const { program } = parseProgram(`${SMALL}steps:\n  file: PLAN.md\n  heading: ## Work by project\n`);
    assert.equal(program.steps.heading, '## Work by project');
  });

  test('steps may leave out default_member', () => {
    const { program } = parseProgram(`${SMALL}steps:\n  file: PLAN.md\n  heading: Work\n`);
    assert.deepEqual(program.steps, { file: 'PLAN.md', heading: 'Work', default_member: null });
  });
});

describe('parseProgram: the whole file', () => {
  test('a YAML error names its line', () => {
    assert.match(problem('name: small\nmembers:\n\talpha:\n'), /^line 3: .*tab/);
    assert.match(problem('name: small\nname: again\n'), /^line 2: duplicate key/);
  });

  test('an empty file, a list, and something that is not text are not a program', () => {
    assert.match(problem(''), /^file: .*empty/);
    assert.match(problem('- alpha\n- beta\n'), /^file: .*not a mapping/);
    for (const value of [undefined, null, 62, {}]) assert.match(problem(value), /^file: /);
  });

  test('several problems are reported together, in file order', () => {
    assert.deepEqual(problems([
      'members:',
      '  alpha:',
      '    repo: alpha',
      '    objectives: [4.1]',
      'steps:',
      '  file: /plans/PLAN.md',
      '  heading: Work',
      '  default_member: gamma',
      '',
    ].join('\n')).map((p) => p.split(': ')[0]), ['name', 'members.alpha.repo', 'members.alpha.objectives', 'steps.file', 'steps.default_member']);
  });
});

describe('parseProgram: name and members', () => {
  test('refuses a missing name and one that is not text', () => {
    assert.match(problem(swap('name: small\n', '')), /^name: is missing/);
    assert.match(problem(swap('name: small', 'name: 2026')), /^name: must be text/);
  });

  test('refuses a file without members', () => {
    for (const members of ['', 'members:\n', 'members: {}\n', 'members: [alpha]\n']) {
      assert.match(problem(`name: small\n${members}`), /^members: /, members);
    }
  });

  test('refuses a member name with other characters, and one that reads as a number', () => {
    assert.match(problem(swap('  beta:', '  be/ta:')), /^members\.be\/ta: .*letters, digits/);
    assert.match(problem(swap('  beta:', '  42:')), /^members\.42: .*at least one letter/);
  });

  test('refuses two names that differ only in case', () => {
    assert.match(problem(swap('  beta:', '  Alpha:')), /^members\.Alpha: .*twice/);
  });

  test('refuses a member that is not a mapping', () => {
    assert.match(problem(swap('  beta:\n    repo: example-org/beta\n    objectives: [33]\n', '  beta: example-org/beta\n')), /^members\.beta: .*repo and objectives/);
  });

  test('refuses a repo that is not owner/name', () => {
    for (const repo of ['beta', 'https://github.com/example-org/beta', 'example-org/beta/tree', 'example-org/..', 'example-org/', '7']) {
      assert.match(problem(swap('repo: example-org/beta', `repo: ${repo}`)), /^members\.beta\.repo: .*owner\/name/, repo);
    }
    assert.match(problem(swap('    repo: example-org/beta\n', '')), /^members\.beta\.repo: is missing/);
  });
});

describe('parseProgram: objectives', () => {
  const where = /^members\.beta\.objectives: /;

  test('refuses a missing or empty list', () => {
    assert.match(problem(swap('    objectives: [33]\n', '')), where);
    assert.match(problem(swap('objectives: [33]', 'objectives: []')), where);
    assert.match(problem(swap('objectives: [33]', 'objectives: 33')), where);
  });

  test('refuses an unquoted decimal id and says to quote it', () => {
    const p = problem(swap('objectives: [33]', 'objectives: [33, 4.10]'));
    assert.match(p, where);
    assert.ok(p.includes('quote decimal ids: "4.10"'), p);
  });

  test('refuses text that is not an id', () => {
    for (const id of ['x', '"4.1.2"', '-3', '33-36', 'true']) {
      const p = problem(swap('objectives: [33]', `objectives: [33, ${id}]`));
      assert.match(p, where);
      assert.ok(p.includes(id.replace(/"/g, '')), p);
    }
  });

  test('refuses a repeat, also when it is written differently', () => {
    assert.match(problem(swap('objectives: [33]', 'objectives: [33, "033"]')), /^members\.beta\.objectives: .*33.*twice/);
  });

  test('keeps 4.1 and 4.10 apart', () => {
    const { program } = parseProgram(swap('objectives: [33]', 'objectives: ["4.1", "4.10"]'));
    assert.deepEqual(program.members[1].objectives, ['4.1', '4.10']);
  });
});

describe('parseProgram: external blockers', () => {
  const external = (...lines) => `${SMALL}external:\n${lines.map((l) => `  ${l}\n`).join('')}`;

  test('refuses blocks that are malformed or name something the file does not list', () => {
    for (const [entry, message] of [
      ['33', /names no project/],
      ['gamma:24', /gamma is not a member/],
      ['beta:34', /beta:34 is not listed/],
      ['beta#33', /objective/],
      ['beta:33@v1.4.0', /tag/],
    ]) {
      const p = problem(external('- title: Approval', `  blocks: [alpha:61, ${entry}]`));
      assert.match(p, /^external\[1\]\.blocks: /);
      assert.match(p, message);
    }
  });

  test('refuses an entry without a title or without blocks, and names which entry', () => {
    assert.match(problem(external('- title: First', '  blocks: [alpha:61]', '- blocks: [alpha:61]')), /^external\[2\]\.title: is missing/);
    assert.match(problem(external('- title: Approval')), /^external\[1\]\.blocks: /);
    assert.match(problem(external('- title: Approval', '  blocks: []')), /^external\[1\]\.blocks: /);
    assert.match(problem(external('- Approval')), /^external\[1\]: /);
    assert.match(problem(`${SMALL}external: Approval\n`), /^external: must be a list/);
  });

  test('refuses a cleared value that is not true or false', () => {
    for (const value of ['yes', '1', '"true"', '']) {
      assert.match(problem(external('- title: Approval', '  blocks: [alpha:61]', `  cleared: ${value}`)), /^external\[1\]\.cleared: .*true or false/, value);
    }
  });
});

describe('parseProgram: steps', () => {
  const steps = (...lines) => `${SMALL}steps:\n${lines.map((l) => `  ${l}\n`).join('')}`;

  test('refuses a file that is absolute, starts with ~ or is missing', () => {
    for (const file of ['/plans/PLAN.md', '~/plans/PLAN.md', 'C:\\plans\\PLAN.md', '\\\\host\\PLAN.md']) {
      assert.match(problem(steps(`file: ${file}`, 'heading: Work')), /^steps\.file: .*relative/, file);
    }
    assert.match(problem(steps('heading: Work')), /^steps\.file: is missing/);
  });

  test('refuses a missing heading and one that is not text', () => {
    assert.match(problem(steps('file: PLAN.md')), /^steps\.heading: is missing/);
    assert.match(problem(steps('file: PLAN.md', 'heading: 4')), /^steps\.heading: must be text/);
  });

  test('refuses a default_member that is not a member', () => {
    assert.match(problem(steps('file: PLAN.md', 'heading: Work', 'default_member: gamma')), /^steps\.default_member: gamma is not a member/);
  });

  test('refuses steps that are not a mapping', () => {
    assert.match(problem(`${SMALL}steps: PLAN.md\n`), /^steps: /);
  });
});

describe('parseProgram: unknown keys', () => {
  test('are refused at every level', () => {
    for (const [text, where] of [
      [`${SMALL}owner: none\n`, 'owner'],
      [`${SMALL.trimEnd()}\n    branch: main\n`, 'members.beta.branch'],
      [`${SMALL}external:\n  - title: Approval\n    blocks: [alpha:61]\n    due: soon\n`, 'external[1].due'],
      [`${SMALL}steps:\n  file: PLAN.md\n  heading: Work\n  column: Needs\n`, 'steps.column'],
    ]) {
      const p = problem(text);
      assert.ok(p.startsWith(`${where}: unknown key`), p);
    }
  });

  test('a path says that local paths belong in the project registry', () => {
    const p = problem(`${SMALL.trimEnd()}\n    path: ../beta\n`);
    assert.match(p, /^members\.beta\.path: .*aof-tools projects.*never in a shared file/);
    assert.match(problem(`${SMALL}path: ..\n`), /^path: .*aof-tools projects/);
  });
});
