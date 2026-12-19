'use strict';
// Tests for decision-usecases-cli.cjs (quick 49, TRD 49-04): the adapters for the use cases asked from aof-tools
// commands. Question wording is proved against scripts/eval-decide/fixtures/<name>.cjs and those tests skip with a
// message when scripts/ is absent (the runtime mirror ships without it). Every input is hand-built. No network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cli = require('./decision-usecases-cli.cjs');
const ex = require('./decision-excerpt.cjs');
const so = require('./decision-systemone.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const FIXTURE_DIR = path.join(REPO_ROOT, 'scripts', 'eval-decide', 'fixtures');
const HAVE_EVAL = fs.existsSync(FIXTURE_DIR);
const SKIP = HAVE_EVAL ? false : 'scripts/eval-decide is absent in this checkout (the runtime mirror ships without it)';
const fixture = (name) => require(path.join(FIXTURE_DIR, `${name}.cjs`));

const { ADAPTERS } = cli;

// ---- hand-built SUMMARYs ----

const H1 = '# Quick 49 TRD 01: Decision client foundation Summary';

function fullSummary() {
  return [
    '---', 'objective: quick-49', '---', '',
    H1, '',
    '**Loopback-only config with per-use-case modes.**', '',
    '## Accomplishments', '',
    '- The config reader falls back to DEFAULTS for a malformed file',
    '- A refused base URL turns the client off and is reported',
    '',
    '## Task Evidence', '',
    '| Task | Verify Command | Exit Code | Status |',
    '|---|---|---|---|',
    '| 1: Fixtures | `node --test fixtures.test.cjs` | 0 | PASS |',
    '| 2: Config | `node --test config.test.cjs` | 0 | PASS |',
    '',
    '## Deviations from Plan', '', 'None.', '',
  ].join('\n');
}

function shippedSummary() {
  return [
    '---', 'objective: 22-x', '---', '',
    '# Objective 22 TRD 01: Branch flag Summary', '',
    '## What shipped', '',
    '- Init commands given --branch read the planning state from that branch with git show',
    '- A missing state on the current branch errors with a hint that names the flag',
    '',
    '## Tests', '',
    '- 32 init tests pass, RED then GREEN commits recorded',
    '',
    '## Notes', '', 'Nothing else.', '',
  ].join('\n');
}

function bareSummary() {
  const body = Array.from({ length: 80 }, (_, i) => `Free text line ${i} about the branch flag and the planning state`).join('\n');
  return `---\nobjective: 22-x\n---\n\n# Objective 22 TRD 02: Flag docs Summary\n\n${body}\n`;
}

// 6 (first three adapters; the todo and secret adapters join in the test below once they exist)
test('model-tier and change-size ask the eval fixture questions verbatim, and summary-evidence builds c1..cK like questionsFor', { skip: SKIP }, () => {
  assert.deepEqual(ADAPTERS['model-tier'].questions({ text: 'x' }), fixture('model-tier').QUESTIONS);
  assert.deepEqual(ADAPTERS['change-size'].questions({ description: 'x' }), fixture('change-size').QUESTIONS);
  const evidence = fixture('summary-evidence');
  for (const truths of [['alpha works', 'beta is logged'], ['only one'], ['a', 'b', 'c', 'd']]) {
    assert.deepEqual(ADAPTERS['summary-evidence'].questions({ summaryText: fullSummary(), truths }), evidence.questionsFor({ criteria: truths }));
  }
  // every question builds into a valid request
  for (const [name, input] of [['model-tier', { text: 'x' }], ['change-size', { description: 'x' }], ['summary-evidence', { summaryText: fullSummary(), truths: ['p', 'q'] }]]) {
    const questions = ADAPTERS[name].questions(input);
    const body = so.buildRequest('clef', 'state', questions);
    assert.deepEqual(Object.keys(body.questions), questions.map((q) => q.name));
  }
});

test('adapters carry their own names and the module exports its constants', () => {
  for (const name of ['model-tier', 'change-size', 'summary-evidence']) assert.equal(ADAPTERS[name].name, name);
  assert.deepEqual(cli.TIER_RANK, { haiku: 0, sonnet: 1, opus: 2 });
  assert.equal(cli.MAX_CRITERIA, 4);
});

// 7
test('model-tier: state is the task text cut to 1500 chars; fromAnswers gives the class and its probability', () => {
  const a = ADAPTERS['model-tier'];
  assert.equal(a.state({ text: 'Bump the lockfile.', agent: 'executor' }), 'Bump the lockfile.');
  const long = 'x'.repeat(2000);
  assert.equal(a.state({ text: long }), long.slice(0, 1500));
  const answers = { tier: { type: 'choice', pred: 'opus', probs: { haiku: 0.1, sonnet: 0.2, opus: 0.7 }, confidence: 0.5 } };
  assert.deepEqual(a.fromAnswers(answers, { text: 'x' }), { value: 'opus', p: 0.7 });
  // through the real parser: probabilities for options the model omitted read as 0
  const questions = a.questions({ text: 'x' });
  const parsed = so.parseResponse(fx.systemOneJson({ tier: fx.choiceAnswer('sonnet', { haiku: 0.25, sonnet: 0.6, opus: 0.15 }) }), questions);
  assert.deepEqual(a.fromAnswers(parsed.answers, { text: 'x' }), { value: 'sonnet', p: 0.6 });
  assert.equal(a.agree('sonnet', 'sonnet'), true);
  assert.equal(a.agree('sonnet', 'opus'), false);
  assert.equal(a.logExcerpt({ text: long }), 'x'.repeat(120));
  assert.equal(a.logExcerpt({ text: 'two\nlines   here' }), 'two lines here');
  assert.equal(a.shouldAsk({ text: 'something' }), true);
  for (const bad of [{ text: '' }, { text: '   ' }, { text: 5 }, {}, null, undefined]) assert.equal(a.shouldAsk(bad), false, JSON.stringify(bad));
});

test('model-tier: state equals the fixture state for the eval cases', { skip: SKIP }, () => {
  const f = fixture('model-tier');
  assert.ok(f.CASES.length >= 40);
  for (const c of f.CASES) assert.equal(ADAPTERS['model-tier'].state({ text: c.text, agent: c.role }), f.state(c), c.id);
});

// 8
test('change-size: state is the description cut to 1000 chars; fromAnswers gives the class and p; agree compares classes', () => {
  const a = ADAPTERS['change-size'];
  assert.equal(a.state({ description: 'rename the flag' }), 'rename the flag');
  const long = 'y'.repeat(1400);
  assert.equal(a.state({ description: long }), long.slice(0, 1000));
  const answers = { size: { type: 'choice', pred: 'build', probs: { micro: 0.05, quick: 0.3, build: 0.65 }, confidence: 0.35 } };
  assert.deepEqual(a.fromAnswers(answers, { description: 'x' }), { value: 'build', p: 0.65 });
  assert.equal(a.agree('quick', 'quick'), true);
  assert.equal(a.agree('micro', 'build'), false);
  assert.equal(a.logExcerpt({ description: long }), 'y'.repeat(120));
  assert.equal(a.shouldAsk({ description: 'x' }), true);
  for (const bad of [{ description: '' }, { description: ' \n ' }, { description: null }, {}, null]) assert.equal(a.shouldAsk(bad), false, JSON.stringify(bad));
});

test('change-size: state equals the fixture state for the eval cases', { skip: SKIP }, () => {
  const f = fixture('change-size');
  for (const c of f.CASES) assert.equal(ADAPTERS['change-size'].state({ description: c.desc }), f.state(c), c.id);
});

// 9
test('summary-evidence: chunks splits the truths into requests of at most 4; questions are c1..cK per chunk', () => {
  const a = ADAPTERS['summary-evidence'];
  const truths = ['t1 holds', 't2 holds', 't3 holds', 't4 holds', 't5 holds', 't6 holds'];
  const parts = a.chunks({ summaryText: fullSummary(), truths });
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => p.truths), [truths.slice(0, 4), truths.slice(4)]);
  assert.deepEqual(parts.map((p) => p.offset), [0, 4]);
  for (const p of parts) assert.equal(p.summaryText, fullSummary());
  assert.deepEqual(a.questions(parts[0]).map((q) => q.name), ['c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(a.questions(parts[1]).map((q) => q.name), ['c1', 'c2']);
  assert.equal(a.questions(parts[1])[1].instructions, 'Does the SUMMARY show evidence that: t6 holds');
  assert.equal(a.chunks({ summaryText: 's', truths: truths.slice(0, 4) }).length, 1);
  assert.deepEqual(a.chunks({ summaryText: 's', truths: [] }), []);
  assert.deepEqual(a.chunks({ summaryText: 's' }), []);
  assert.deepEqual(a.chunks(null), []);
  assert.equal(a.chunks({ summaryText: 's', truths: new Array(9).fill('t') }).length, 3);
});

test('summary-evidence: fromAnswers returns one boolean and one probability per truth, in order', () => {
  const a = ADAPTERS['summary-evidence'];
  const input = { summaryText: fullSummary(), truths: ['one', 'two', 'three', 'four'] };
  const parsed = so.parseResponse(fx.systemOneJson({
    c1: fx.nounAnswer(0.93), c2: fx.nounAnswer(0.2), c3: fx.nounAnswer(0.51), c4: fx.nounAnswer(0.5),
  }), a.questions(input));
  assert.deepEqual(a.fromAnswers(parsed.answers, input), { value: [true, false, true, false], p: [0.93, 0.2, 0.51, 0.5] });
  const two = { summaryText: 's', truths: ['one', 'two'] };
  assert.deepEqual(a.fromAnswers({ c1: { type: 'noul', p: 0.1 }, c2: { type: 'noul', p: 0.9 }, c3: { type: 'noul', p: 1 } }, two), { value: [false, true], p: [0.1, 0.9] });
});

test('summary-evidence: agree compares the arrays elementwise; shouldAsk wants 1 to 4 truths and a SUMMARY', () => {
  const a = ADAPTERS['summary-evidence'];
  assert.equal(a.agree([true, false, true], [true, false, true]), true);
  assert.equal(a.agree([true, false, true], [true, true, true]), false);
  assert.equal(a.agree([true, false], [true, false, true]), false);
  assert.equal(a.agree(true, [true]), false);
  assert.equal(a.agree(null, null), false);
  assert.equal(a.shouldAsk({ summaryText: fullSummary(), truths: ['a'] }), true);
  assert.equal(a.shouldAsk({ summaryText: fullSummary(), truths: ['a', 'b', 'c', 'd'] }), true);
  assert.equal(a.shouldAsk({ summaryText: fullSummary(), truths: ['a', 'b', 'c', 'd', 'e'] }), false, 'five truths must be chunked first');
  assert.equal(a.shouldAsk({ summaryText: fullSummary(), truths: [] }), false);
  assert.equal(a.shouldAsk({ summaryText: '', truths: ['a'] }), false);
  assert.equal(a.shouldAsk({ summaryText: fullSummary(), truths: ['a', ''] }), false);
  assert.equal(a.shouldAsk(null), false);
  assert.equal(a.logExcerpt({ summaryText: fullSummary(), truths: ['a'] }), 'Quick 49 TRD 01: Decision client foundation Summary');
  assert.equal(a.logExcerpt({ summaryText: `# ${'h'.repeat(200)}\n`, truths: ['a'] }), 'h'.repeat(120));
  assert.equal(a.logExcerpt({ summaryText: 'no heading', truths: ['a'] }), '');
});

test('summary-evidence: state picks the SUMMARY lines for the truths within the per-request budget', () => {
  const a = ADAPTERS['summary-evidence'];
  const truths = ['The config reader falls back to DEFAULTS', 'A refused base URL turns the client off'];
  const text = fullSummary();
  // a SUMMARY that fits the budget is the plain excerpt of the two sections
  assert.equal(a.state({ summaryText: text, truths }), ex.pickExcerpt(text, ['Accomplishments', 'Task Evidence'], truths, ex.budgetFor(2)));
  assert.equal(a.state({ summaryText: text, truths }), ex.excerpt(text, ['Accomplishments', 'Task Evidence'], ex.budgetFor(2)));
  // a larger SUMMARY is cut to the budget of its chunk: 1030 for three truths, 740 for four
  const rows = Array.from({ length: 40 }, (_, i) => `| ${i + 3}: Extra | \`node --test extra${i}.test.cjs\` | 0 | PASS |`).join('\n');
  const big = text.replace('| 2: Config | `node --test config.test.cjs` | 0 | PASS |', (m) => `${m}\n${rows}`);
  assert.ok(ex.excerpt(big, ['Accomplishments', 'Task Evidence'], 100000).length > 2000);
  const three = a.state({ summaryText: big, truths: ['x one', 'y two', 'z three'] });
  assert.ok(three.length <= 1030 && three.length > 0, `length ${three.length}`);
  const four = a.state({ summaryText: big, truths: ['x one', 'y two', 'z three', 'w four'] });
  assert.ok(four.length <= 740 && four.length > 0, `length ${four.length}`);
});

// 10
test('summary-evidence: a SUMMARY without Accomplishments and Task Evidence uses What shipped and Tests; with none, the H1 and 1500 chars', () => {
  const a = ADAPTERS['summary-evidence'];
  const truths = ['Init commands read the planning state from the named branch', 'A missing state errors with a hint'];
  const shipped = shippedSummary();
  const got = a.state({ summaryText: shipped, truths });
  assert.equal(got, ex.pickExcerpt(shipped, ['What shipped', 'Tests'], truths, ex.budgetFor(2)));
  assert.ok(got.includes('Init commands given --branch read the planning state'));
  assert.ok(got.includes('32 init tests pass'));
  assert.equal(got.includes('Nothing else'), false, 'the Notes section is not among the fallback sections');
  // only one of the primary sections present: that one is used, not the fallback list
  const onlyEvidence = fullSummary().replace(/## Accomplishments[\s\S]*?## Task Evidence/, '## Task Evidence');
  assert.equal(a.state({ summaryText: onlyEvidence, truths }), ex.pickExcerpt(onlyEvidence, ['Task Evidence'], truths, ex.budgetFor(2)));
  // none of the known sections: the H1 and the first 1500 characters of the body
  const bare = bareSummary();
  const body = bare.split('\n').slice(6).join('\n');
  assert.equal(a.state({ summaryText: bare, truths }), `Objective 22 TRD 02: Flag docs Summary\n${body.slice(0, 1500)}`);
  // four truths allow 740 characters: the body is cut to the budget instead of 1500
  const four = a.state({ summaryText: bare, truths: ['a one', 'b two', 'c three', 'd four'] });
  assert.ok(four.length <= 740, `length ${four.length}`);
  assert.ok(four.startsWith('Objective 22 TRD 02: Flag docs Summary\nFree text line 0'));
  // no H1 either
  assert.equal(a.state({ summaryText: 'just text\nmore text', truths }), 'just text\nmore text');
});

test('summary-evidence: a failure inside pickExcerpt falls back to the plain excerpt', () => {
  const a = ADAPTERS['summary-evidence'];
  const real = ex.pickExcerpt;
  const text = fullSummary();
  ex.pickExcerpt = () => { throw new Error('boom'); };
  try {
    assert.equal(a.state({ summaryText: text, truths: ['alpha', 'beta'] }), ex.excerpt(text, ['Accomplishments', 'Task Evidence'], ex.budgetFor(2)));
  } finally {
    ex.pickExcerpt = real;
  }
});

test('summary-evidence: state equals the eval fixture state for a case without keep', { skip: SKIP }, () => {
  // The fixture's state() loads the SUMMARY from git history, so compare with the pieces it is built from instead:
  // its budget formula and S.pickExcerpt are what the adapter must reproduce for the same text, sections and criteria.
  const S = require(path.join(REPO_ROOT, 'scripts', 'eval-decide', 'lib', 'state-summary-evidence.cjs'));
  const text = fullSummary();
  const truths = ['The config reader falls back to DEFAULTS', 'A refused base URL turns the client off', 'The sweep is quiet'];
  const budget = Math.floor((1800 / truths.length - 64) / 0.52 / 10) * 10;
  assert.equal(ADAPTERS['summary-evidence'].state({ summaryText: text, truths }), S.pickExcerpt(text, ['Accomplishments', 'Task Evidence'], truths, budget, undefined));
});

// ======================================================================================================================
// Task 3: todo-dedupe and secret-vs-fixture
// ======================================================================================================================

/** A token-shaped, obviously fake value built from parts at run time, so the sweep's patterns do not match this file. */
const fakeSecret = () => ['sk', '_live_', 'Zx9Kd83Lm2Pq7Rt5Vw1Yb4Nc6'].join('');

const TODO_FILE = [
  '---',
  'created: 2026-12-01T10:00:00Z',
  'title: Fix the admin UI healthz 404',
  'area: admin UI container',
  'files:',
  '  - docker/entrypoint.sh:12-30',
  '---',
  '',
  '## Problem',
  '',
  'The /healthz location is written by the same entrypoint hook, so the orchestrator marks the container unhealthy.',
  '',
  'It happens after every restart.',
  '',
  '## Solution',
  '',
  'Write the location before the hook runs.',
  '',
].join('\n');

test('all five adapters are present, named after their keys, and ask the fixture questions', { skip: SKIP }, () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), ['change-size', 'model-tier', 'secret-vs-fixture', 'summary-evidence', 'todo-dedupe']);
  for (const [key, a] of Object.entries(ADAPTERS)) {
    assert.equal(a.name, key);
    for (const fn of ['questions', 'state', 'fromAnswers', 'agree', 'logExcerpt', 'shouldAsk']) assert.equal(typeof a[fn], 'function', `${key}.${fn}`);
  }
  // 6: the two adapters added in this task
  assert.deepEqual(ADAPTERS['todo-dedupe'].questions({ a: {}, b: {} }), fixture('todo-dedupe').QUESTIONS);
  assert.deepEqual(ADAPTERS['secret-vs-fixture'].questions({ path: 'a', text: 'b' }), fixture('secret-vs-fixture').QUESTIONS);
  for (const name of ['todo-dedupe', 'secret-vs-fixture']) {
    const questions = ADAPTERS[name].questions({});
    assert.deepEqual(Object.keys(so.buildRequest('clef', 'state', questions).questions), questions.map((q) => q.name));
  }
});

// 11
test('parseTodo reads title, area and the Problem section of a todo file', () => {
  assert.deepEqual(cli.parseTodo(TODO_FILE), {
    title: 'Fix the admin UI healthz 404',
    area: 'admin UI container',
    problem: 'The /healthz location is written by the same entrypoint hook, so the orchestrator marks the container unhealthy.\n\nIt happens after every restart.',
  });
  // CRLF and a quoted title
  const crlf = TODO_FILE.replace(/\n/g, '\r\n').replace('title: Fix the admin UI healthz 404', 'title: "Fix: the healthz 404"');
  const got = cli.parseTodo(crlf);
  assert.equal(got.title, 'Fix: the healthz 404');
  assert.equal(got.area, 'admin UI container');
  assert.ok(got.problem.startsWith('The /healthz location is written'));
  assert.equal(got.problem.includes('Solution'), false);
  assert.equal(got.problem.includes('\r'), false);
  // frontmatter without an area and without a Problem heading: the whole body is the problem
  assert.deepEqual(cli.parseTodo('---\ntitle: Tidy the docs\n---\n\nThe docs mention a flag that is gone.\n'), { title: 'Tidy the docs', area: '', problem: 'The docs mention a flag that is gone.' });
});

test('parseTodo on a file without frontmatter takes the title from the first heading or line and the rest as the problem', () => {
  assert.deepEqual(
    cli.parseTodo('# Rotate the signing key\n\nThe key in the release job is two years old.\n\nRotate it and record the owner.\n'),
    { title: 'Rotate the signing key', area: '', problem: 'The key in the release job is two years old.\n\nRotate it and record the owner.' },
  );
  assert.deepEqual(
    cli.parseTodo('Rotate the signing key\nThe key in the release job is two years old.\n'),
    { title: 'Rotate the signing key', area: '', problem: 'The key in the release job is two years old.' },
  );
  assert.deepEqual(cli.parseTodo(''), { title: '', area: '', problem: '' });
  assert.deepEqual(cli.parseTodo(null), { title: '', area: '', problem: '' });
  assert.deepEqual(cli.parseTodo(42), { title: '', area: '', problem: '' });
});

// 12
test('prefilterTodos keeps the pending todos that share words or the area, the equal title first', () => {
  const fresh = {
    title: 'Cache the planning digest between hooks',
    area: 'hooks',
    problem: 'The statusline recomputes the digest on every refresh and spends time parsing STATE.md.',
  };
  const t = (stem, title, area, problem) => ({ stem, title, area, problem });
  const pending = [
    t('b-words', 'Digest cache invalidation on STATE.md edits', 'state', 'The cached planning digest must drop when STATE.md changes between hook runs.'),
    t('c-area', 'Rename gate flags', 'hooks', 'Unify the flag names across the gates.'),
    t('d-stop', 'Show the new set', 'misc', 'The new set was used with that and this.'),
    t('e-one-word', 'Document planning vocabulary', 'docs', 'Write the glossary.'),
    t('f-many', 'Statusline refresh spends time parsing', 'other', 'Parsing state and refresh spends time in the statusline.'),
    t('g-none', 'Upgrade the release workflow', 'ci', 'Pin the action versions.'),
    t('h-none', 'Trim the changelog', 'docs', 'Remove stale entries.'),
    t('z-equal', 'cache the PLANNING digest  between hooks', 'unrelated', 'Nothing in common.'),
  ];
  const got = cli.prefilterTodos(fresh, pending);
  assert.deepEqual(got.map((x) => x.stem), ['z-equal', 'f-many', 'b-words', 'c-area']);
  assert.equal(got[0], pending[7], 'the original objects are returned');
  // the equal-title todo is kept even with no shared word and no area
  assert.deepEqual(cli.prefilterTodos({ title: 'Trim the changelog', area: '', problem: '' }, pending).map((x) => x.stem), ['h-none']);
  // an empty area never counts as a shared area
  assert.deepEqual(cli.prefilterTodos({ title: 'Zzz', area: '', problem: '' }, [t('x', 'Qqq', '', 'Www')]), []);
  // no pending todos, or a non-array
  assert.deepEqual(cli.prefilterTodos(fresh, []), []);
  assert.deepEqual(cli.prefilterTodos(fresh, null), []);
});

test('prefilterTodos caps the result at 5 (or max), ties broken by stem', () => {
  const fresh = { title: 'Zzz', area: 'hooks', problem: '' };
  const pending = ['s8', 's3', 's1', 's7', 's2', 's6', 's5', 's4'].map((stem) => ({ stem, title: `Todo ${stem}`, area: 'Hooks', problem: 'p' }));
  assert.deepEqual(cli.prefilterTodos(fresh, pending).map((x) => x.stem), ['s1', 's2', 's3', 's4', 's5']);
  assert.deepEqual(cli.prefilterTodos(fresh, pending, { max: 2 }).map((x) => x.stem), ['s1', 's2']);
  // the equal title counts toward the cap and comes first
  pending.push({ stem: 's9', title: 'ZZZ', area: 'x', problem: '' });
  assert.deepEqual(cli.prefilterTodos(fresh, pending, { max: 2 }).map((x) => x.stem), ['s9', 's1']);
});

// 13
test('todo-dedupe: state is the eval fixture state, cut at 900 characters of problem per todo', { skip: SKIP }, () => {
  const f = fixture('todo-dedupe');
  assert.ok(f.CASES.length >= 20);
  for (const c of f.CASES) assert.equal(ADAPTERS['todo-dedupe'].state({ a: c.a, b: c.b }), f.state(c), c.id);
  const long = { title: 'T', area: 'A', problem: `${'word '.repeat(400)}` };
  const state = ADAPTERS['todo-dedupe'].state({ a: long, b: long });
  assert.ok(state.length < 2000, `length ${state.length}`);
  assert.equal(ADAPTERS['todo-dedupe'].state({ a: { title: 'x', problem: 'p' }, b: { title: 'y', area: 'z', problem: 'q' } }), 'Todo A\nTitle: x\nArea: \np\n\nTodo B\nTitle: y\nArea: z\nq');
});

test('todo-dedupe: the existing todo is A and the new one is B; logExcerpt names both titles; shouldAsk wants both', () => {
  const a = ADAPTERS['todo-dedupe'];
  const existing = { title: 'Existing todo', area: 'x', problem: 'old problem' };
  const added = { title: 'New todo', area: 'x', problem: 'new problem' };
  const state = a.state({ a: existing, b: added });
  assert.ok(state.indexOf('Todo A\nTitle: Existing todo') === 0);
  assert.ok(state.includes('\n\nTodo B\nTitle: New todo'));
  assert.equal(a.logExcerpt({ a: existing, b: added }), 'Existing todo | New todo');
  assert.equal(a.logExcerpt({ a: { title: 'a'.repeat(150) }, b: { title: 'b'.repeat(150) } }).length, 200);
  assert.equal(a.shouldAsk({ a: existing, b: added }), true);
  for (const bad of [{ a: existing }, { b: added }, { a: { title: '' }, b: added }, { a: existing, b: { problem: 'x' } }, null, {}]) assert.equal(a.shouldAsk(bad), false, JSON.stringify(bad));
  assert.equal(a.agree(true, true), true);
  assert.equal(a.agree(false, true), false);
});

// 14
test('readSecretContext returns the line with up to 2 lines on each side', () => {
  const dir = fx.makeTempDir('decision-cli-secret-');
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'a.js'), ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'].join('\n'));
    assert.deepEqual(cli.readSecretContext(dir, 'src/a.js', 4), { path: 'src/a.js', text: 'l2\nl3\nl4\nl5\nl6' });
    assert.deepEqual(cli.readSecretContext(dir, 'src/a.js', 1), { path: 'src/a.js', text: 'l1\nl2\nl3' });
    assert.deepEqual(cli.readSecretContext(dir, 'src/a.js', 7), { path: 'src/a.js', text: 'l5\nl6\nl7' });
    assert.deepEqual(cli.readSecretContext(dir, 'src/a.js', 4, { before: 0, after: 1 }), { path: 'src/a.js', text: 'l4\nl5' });
    // a trailing newline does not add an empty last line, and CRLF is read as lines
    fs.writeFileSync(path.join(dir, 'b.txt'), 'one\r\ntwo\r\nthree\r\n');
    assert.deepEqual(cli.readSecretContext(dir, 'b.txt', 3), { path: 'b.txt', text: 'one\ntwo\nthree' });
    // each line is cut to 300 characters
    fs.writeFileSync(path.join(dir, 'c.txt'), `short\n${'z'.repeat(500)}\nend\n`);
    assert.deepEqual(cli.readSecretContext(dir, 'c.txt', 2), { path: 'c.txt', text: `short\n${'z'.repeat(300)}\nend` });
  } finally {
    fx.cleanup(dir);
  }
});

test('readSecretContext returns null for a missing file, a file over 1 MiB, a binary file, a bad line or a path outside the root', () => {
  const dir = fx.makeTempDir('decision-cli-secret-');
  const outside = fx.makeTempDir('decision-cli-outside-');
  try {
    assert.equal(cli.readSecretContext(dir, 'nope.txt', 1), null);
    fs.writeFileSync(path.join(dir, 'big.txt'), Buffer.alloc(2 * 1024 * 1024, 'a'));
    assert.equal(cli.readSecretContext(dir, 'big.txt', 1), null);
    fs.writeFileSync(path.join(dir, 'edge.txt'), Buffer.alloc(1024 * 1024, 'a'));
    assert.equal(cli.readSecretContext(dir, 'edge.txt', 1).path, 'edge.txt', 'exactly 1 MiB is read');
    fs.writeFileSync(path.join(dir, 'bin.dat'), Buffer.from([0x61, 0x00, 0x62, 0x0a, 0x63]));
    assert.equal(cli.readSecretContext(dir, 'bin.dat', 1), null);
    fs.writeFileSync(path.join(dir, 'ok.txt'), 'a\nb\nc\n');
    for (const line of [0, -1, 4, 99, 1.5, NaN, '2', null, undefined]) assert.equal(cli.readSecretContext(dir, 'ok.txt', line), null, String(line));
    assert.equal(cli.readSecretContext(dir, '', 1), null);
    assert.equal(cli.readSecretContext(dir, 5, 1), null);
    assert.equal(cli.readSecretContext('', 'ok.txt', 1), null);
    // a directory is not a file
    fs.mkdirSync(path.join(dir, 'sub'));
    assert.equal(cli.readSecretContext(dir, 'sub', 1), null);
    // outside the root, by `..` and by an absolute path
    fs.writeFileSync(path.join(outside, 'other.txt'), 'x\ny\n');
    assert.equal(cli.readSecretContext(dir, path.join('..', path.basename(outside), 'other.txt'), 1), null);
    assert.equal(cli.readSecretContext(dir, path.join(outside, 'other.txt'), 1), null);
  } finally {
    fx.cleanup(dir, outside);
  }
});

// 15
test('secret-vs-fixture: deferPrepare, prepare reads the file, state is the fixture state, logExcerpt is file:line only', { skip: SKIP }, () => {
  const f = fixture('secret-vs-fixture');
  const a = ADAPTERS['secret-vs-fixture'];
  assert.equal(a.deferPrepare, true);
  const dir = fx.makeTempDir('decision-cli-secret-');
  try {
    // the same shape as an eval case, with extra file lines around the window
    const c = {
      id: 'unit-aws-doc-example',
      path: 'docs/aws_quickstart.py',
      before: ['# Example from the provider documentation. Not a real key.', 'import os'],
      line: 'aws_access_key_id = "{{VALUE}}"',
      after: ['aws_secret_access_key = os.environ["CLOUD_SECRET"]', 'print("ok")'],
      value: ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'],
    };
    const built = f.state(c).split('\n').slice(1);
    const at = c.before.length + 1;
    fs.mkdirSync(path.join(dir, 'docs'));
    fs.writeFileSync(path.join(dir, c.path), ['x1', 'x2', 'x3', ...built, 'y1', 'y2', 'y3'].join('\n'));
    const prepared = a.prepare({ root: dir, file: c.path, line: at + 3 });
    assert.equal(prepared.path, c.path);
    assert.equal(prepared.line, at + 3);
    assert.equal(prepared.text, built.join('\n'));
    assert.equal(a.state(prepared), f.state(c));
    assert.equal(a.state({ root: dir, file: c.path, line: at + 3 }), f.state(c), 'a raw locator is read on the spot');
    // logExcerpt names the place and never the line, the context or the root
    for (const input of [prepared, { root: dir, file: c.path, line: at + 3 }]) {
      const log = a.logExcerpt(input);
      assert.equal(log, `${c.path}:${at + 3}`);
      assert.equal(log.includes('EXAMPLE'), false);
      assert.equal(log.includes(dir), false);
    }
    // a missing file prepares to null, and null is never asked
    assert.equal(a.prepare({ root: dir, file: 'docs/gone.py', line: 3 }), null);
    assert.equal(a.shouldAsk(null), false);
  } finally {
    fx.cleanup(dir);
  }
});

test('secret-vs-fixture: state equals the fixture state for every eval case whose window fits 2 lines each side', { skip: SKIP }, () => {
  const f = fixture('secret-vs-fixture');
  const a = ADAPTERS['secret-vs-fixture'];
  const dir = fx.makeTempDir('decision-cli-secret-');
  let compared = 0;
  try {
    for (const c of f.CASES) {
      if (c.before.length > 2 || c.after.length > 2) continue;
      const built = f.state(c).split('\n').slice(1);
      if (built.length !== c.before.length + 1 + c.after.length) continue; // a value that spans several lines (a key block)
      if (built.some((l) => l.length > 300)) continue;
      const file = path.join(dir, `case-${compared}.txt`);
      fs.writeFileSync(file, built.join('\n'));
      assert.equal(a.state(a.prepare({ root: dir, file: path.basename(file), line: c.before.length + 1 })), `File: ${path.basename(file)}\n${built.join('\n')}`, c.id);
      compared += 1;
    }
  } finally {
    fx.cleanup(dir);
  }
  assert.ok(compared >= 20, `compared ${compared} cases`);
});

test('secret-vs-fixture: shouldAsk takes a locator or a prepared input, never an empty one; logExcerpt never holds the secret', () => {
  const a = ADAPTERS['secret-vs-fixture'];
  assert.equal(a.shouldAsk({ root: '/x', file: 'a/b.js', line: 3 }), true);
  assert.equal(a.shouldAsk({ path: 'a/b.js', text: 'some text' }), true);
  for (const bad of [{ root: '/x', file: '', line: 3 }, { root: '/x', file: 'a', line: 0 }, { root: '/x', file: 'a', line: 2.5 }, { root: '/x', file: 'a' }, { path: 'a', text: '' }, { path: 'a' }, {}, null, undefined]) {
    assert.equal(a.shouldAsk(bad), false, JSON.stringify(bad));
  }
  const secret = fakeSecret();
  const prepared = { path: 'lib/x.js', line: 9, text: `const k = "${secret}";` };
  assert.equal(a.logExcerpt(prepared), 'lib/x.js:9');
  assert.equal(a.logExcerpt(prepared).includes(secret), false);
  assert.equal(a.logExcerpt(null), '');
  assert.equal(a.state(prepared), `File: lib/x.js\nconst k = "${secret}";`);
  assert.equal(a.state(null), '');
});

// 16
test('fromAnswers for todo-dedupe and secret-vs-fixture: a probability above 0.5 is true, 0.5 is false', () => {
  const dedupe = ADAPTERS['todo-dedupe'];
  const secret = ADAPTERS['secret-vs-fixture'];
  assert.deepEqual(dedupe.fromAnswers({ duplicate: { type: 'noul', p: 0.51 } }), { value: true, p: 0.51 });
  assert.deepEqual(dedupe.fromAnswers({ duplicate: { type: 'noul', p: 0.5 } }), { value: false, p: 0.5 });
  assert.deepEqual(secret.fromAnswers({ real: { type: 'noul', p: 0.51 } }), { value: true, p: 0.51 });
  assert.deepEqual(secret.fromAnswers({ real: { type: 'noul', p: 0.5 } }), { value: false, p: 0.5 });
  assert.deepEqual(secret.fromAnswers({ real: { type: 'noul', p: 0.02 } }), { value: false, p: 0.02 });
  // through the real parser
  const parsed = so.parseResponse(fx.systemOneJson({ real: fx.nounAnswer(0.88) }), secret.questions({}));
  assert.deepEqual(secret.fromAnswers(parsed.answers), { value: true, p: 0.88 });
  // an answer that is missing or not a number is not usable
  for (const bad of [{}, null, undefined, { duplicate: {} }, { duplicate: { p: 'x' } }, { other: { p: 0.9 } }]) assert.equal(dedupe.fromAnswers(bad), null, JSON.stringify(bad));
  assert.equal(secret.agree(true, true), true);
  assert.equal(secret.agree(true, false), false);
});
