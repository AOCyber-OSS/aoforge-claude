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
