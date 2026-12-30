'use strict';

// graph.test.cjs (TRD 97-04 task 1) — the graph of a program: the state of each item, the findings, and the longest chain.
// Test list (the TRD's numbers):
//
//   fixture  The reference program with nothing delivered: exactly the expected findings, counts, chain and ends.
//   12. States: how each kind of need counts, alone and beside others; unread text; external blockers; notes.
//   13. Graph: cycles of one, two and three; targets that are missing or of no member; the step table against the links;
//       the chain with ties, with a delivered item and with a cycle beside it.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { buildGraph, checkFindings, statusReport } = require('./graph.cjs');
const { objectiveFacts } = require('./facts.cjs');
const { parseRef, refKey } = require('./refs.cjs');
const { parseProgram } = require('./program-file.cjs');
const { parseStepTable } = require('./step-table.cjs');
const { MEMBER_NAMES, EXPECTED_LINKS, EXPECTED_NOTES, EXPECTED_UNPARSED, OUTSIDE_DEPENDS, STEP_DOC, PROGRAM_YAML, roadmapFor } = require('../__fixtures__/program-fixtures.cjs');

// ─── builders ────────────────────────────────────────────────────────────────

const PROBLEMS = ['unreadable', 'missing_objective', 'cycle', 'malformed_reference', 'unknown_member', 'needs_differs', 'table_item', 'table_order', 'table_omits', 'table_adds'];

/** `alpha:61`, `beta:33@v1.0.0` or `zeta#7` as a link of the facts; `alpha:61 for x` carries a note. */
function link(text) {
  const [, id, note] = /^(\S+)(?: (.*))?$/.exec(text);
  const { ok, ...ref } = parseRef(id);
  assert.ok(ok, `bad reference in the test: ${text}`);
  return { key: refKey(ref), tag: null, note: note || null, ...ref };
}

/** Facts from a short spec: `needs` as references, the rest as objectiveFacts gives it. */
function fact({ needs = [], state = 'undelivered', reason = state === 'delivered' ? null : 'not started', ...more } = {}) {
  return { state, reason, cause: null, title: 'Item', links: needs.map(link), source: 'proposed', unresolved: [], unread: [], notes: [], differs: null, links_known: true, ...more };
}

/** Table rows from `step | items | needs` strings; no needs means a dash. */
function tableOf(...rows) {
  const names = MEMBER_NAMES;
  const doc = ['# T', '| Step | Objective | Needs |', '|---|---|---|', ...rows.map((r) => `| ${r} |`)].join('\n');
  return parseStepTable(doc, { heading: 'T', members: names, defaultMember: null });
}

/** The graph of `items` (key -> fact spec, in program order); `others` are facts of what the program does not list. */
function graphOf(items, { others = {}, external = [], table = null, failed = {} } = {}) {
  const members = [];
  for (const key of Object.keys(items)) {
    const [name, number] = key.split(':');
    let m = members.find((x) => x.name === name);
    if (!m) members.push(m = { name, repo: `example-org/${name}`, objectives: [] });
    m.objectives.push(number);
  }
  const specs = { ...items, ...others };
  return buildGraph({
    program: { name: 'reference', members, external, steps: null },
    members: members.map((m) => ({ name: m.name, repo: m.repo, ok: !(m.name in failed), reason: failed[m.name] || null })),
    facts: Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, fact(spec)])),
    table,
  });
}

const report = (...args) => statusReport(graphOf(...args));
const itemOf = (key, ...args) => report(...args).items.find((i) => i.id === key);
const stateOf = (key, ...args) => itemOf(key, ...args).state;
const reasons = (list) => list.map((e) => `${e.id || e.external || '-'}: ${e.reason}`);
const found = (graph, code) => checkFindings(graph).filter((f) => !code || f.code === code).map((f) => (code ? [f.item, f.ref] : [f.code, f.item, f.ref]));
const messages = (graph, code) => checkFindings(graph).filter((f) => f.code === code).map((f) => f.message);

// ─── the reference program ───────────────────────────────────────────────────

/** The reference program read from its roadmaps alone; `change` may edit the facts before the graph is built. */
function referenceGraph(change = () => {}) {
  const { program } = parseProgram(PROGRAM_YAML);
  const facts = {};
  for (const { name, objectives } of program.members) {
    const member = { name, ok: true, reason: null, roadmap: roadmapFor(name), paths: [], truncated: false };
    const outside = Object.keys(OUTSIDE_DEPENDS).filter((k) => k.startsWith(`${name}:`)).map((k) => k.split(':')[1]);
    for (const number of [...objectives, ...outside]) facts[`${name}:${number}`] = objectiveFacts({ number, member, members: MEMBER_NAMES, texts: {} });
  }
  change(facts);
  return buildGraph({
    program,
    members: program.members.map((m) => ({ ...m, ok: true, reason: null })),
    facts,
    table: parseStepTable(STEP_DOC, { heading: program.steps.heading, members: MEMBER_NAMES, defaultMember: program.steps.default_member }),
  });
}

describe('the reference program with nothing delivered', () => {
  test('has exactly the expected findings', () => {
    const got = {};
    for (const f of checkFindings(referenceGraph())) (got[f.code] = got[f.code] || []).push(f.ref ? `${f.item} -> ${f.ref}` : f.item);
    assert.deepEqual(got, {
      table_order: ['alpha:63 -> beta:35', 'beta:34 -> beta:33', 'beta:36 -> alpha:72', 'delta:4 -> gamma:24'],
      table_omits: [
        'beta:34 -> beta:31', 'beta:36 -> alpha:72', 'delta:5 -> epsilon-app:2', 'delta:6 -> delta:4',
        'epsilon-app:5 -> epsilon-app:2', 'alpha-node:28 -> alpha-node:18', 'eta:25 -> eta:22',
      ],
      unparsed: ['delta:6', 'epsilon-app:5', 'alpha-node:28', 'zeta:1207', 'eta:25'],
      note: ['alpha:61', 'alpha:67', 'alpha:71', 'alpha:72', 'gamma:24', 'delta:4', 'delta:6', 'epsilon-app:2', 'epsilon-app:5', 'zeta:1207'],
      table_implied: ['alpha:66 -> alpha:61', 'epsilon-app:4 -> alpha:70'],
      table_unparsed: ['delta:6'],
      outside_program: ['beta:34 -> beta:31', 'alpha-node:28 -> alpha-node:18', 'eta:25 -> eta:22'],
    });
  });

  test('says which need of the row implies a link, and shows the note of a link', () => {
    const graph = referenceGraph();
    const implied = messages(graph, 'table_implied');
    assert.match(implied[0], /through beta:33/);
    assert.match(implied[1], /through alpha:69/);
    assert.match(messages(graph, 'table_order').find((m) => m.startsWith('delta:4')), /for remote senders/);
    assert.match(messages(graph, 'table_omits').find((m) => m.startsWith('delta:5')), /for real hardware/);
  });

  test('has 5 ready and 23 blocked items, with the expected links, notes and unread text', () => {
    const r = statusReport(referenceGraph());
    assert.deepEqual(r.counts, { done: 0, ready: 5, blocked: 23, unknown: 0 });
    assert.deepEqual(r.items.filter((i) => i.state === 'ready').map((i) => i.id), ['alpha:61', 'alpha:70', 'alpha:71', 'beta:32', 'gamma:24']);
    assert.deepEqual(Object.fromEntries(r.items.map((i) => [i.id, i.links.map((l) => l.id)])), EXPECTED_LINKS);
    assert.deepEqual(Object.fromEntries(r.items.filter((i) => i.notes.length).map((i) => [i.id, i.notes])), EXPECTED_NOTES);
    assert.deepEqual(Object.fromEntries(r.items.filter((i) => i.unparsed.length).map((i) => [i.id, i.unparsed])), EXPECTED_UNPARSED);
  });

  test('has a longest chain of 4, the first one in program order, and names the other ends', () => {
    assert.deepEqual(statusReport(referenceGraph()).longest_chain, {
      length: 4,
      items: ['alpha:61', 'beta:33', 'beta:35', 'alpha:63'],
      same_length_ends: ['alpha:66', 'beta:36', 'zeta:1207'],
    });
  });

  test('releases the items that wait for alpha:61 and gamma:24 only, once those are delivered', () => {
    const r = statusReport(referenceGraph((facts) => {
      for (const key of ['alpha:61', 'gamma:24']) Object.assign(facts[key], { state: 'delivered', reason: null });
    }));
    const of = (state) => r.items.filter((i) => i.state === state).map((i) => i.id);
    assert.deepEqual(of('done'), ['alpha:61', 'gamma:24']);
    assert.deepEqual(of('ready'), ['alpha:62', 'alpha:67', 'alpha:70', 'alpha:71', 'beta:32', 'beta:33', 'delta:4', 'epsilon-app:2']);
  });
});

// ─── 12. states ──────────────────────────────────────────────────────────────

describe('the state of an item', () => {
  // What the one need of alpha:62 is, how it counts, the state it gives and the reason shown.
  const NEEDS = {
    delivered: [{ state: 'delivered' }, 'ready', null],
    'not delivered': [{}, 'blocked', 'not started'],
    cancelled: [{ state: 'cancelled', reason: 'cancelled' }, 'blocked', 'cancelled'],
    missing: [{ state: 'missing', reason: 'not on main' }, 'unknown', 'not on main'],
    unreadable: [{ state: 'unknown', reason: 'timed out', cause: 'read' }, 'unknown', 'timed out'],
  };
  for (const [what, [spec, state, reason]] of Object.entries(NEEDS)) {
    test(`is ${state} with one need that is ${what}, alone and beside a delivered one`, () => {
      const alone = itemOf('alpha:62', { 'alpha:62': { needs: ['beta:33'] }, 'beta:33': spec });
      assert.equal(alone.state, state);
      assert.deepEqual([...alone.blocked_by, ...alone.unknown].map((e) => e.reason), reason ? [reason] : []);
      assert.equal(stateOf('alpha:62', { 'alpha:62': { needs: ['beta:33', 'alpha:61'] }, 'alpha:61': { state: 'delivered' }, 'beta:33': spec }), state);
    });
  }

  test('is unknown with a need of a project that is not a member, alone and beside a delivered one', () => {
    const one = itemOf('alpha:62', { 'alpha:62': { needs: ['theta:5'], source: 'declared' } });
    assert.deepEqual([one.state, reasons(one.unknown)], ['unknown', ['theta:5: theta is not a member of this program']]);
    assert.equal(stateOf('alpha:62', { 'alpha:62': { needs: ['theta:5', 'alpha:61'] }, 'alpha:61': { state: 'delivered' } }), 'unknown');
  });

  test('is unknown with a need that no fact was read for', () => {
    assert.equal(stateOf('alpha:62', { 'alpha:62': { needs: ['alpha:1'] } }), 'unknown');
  });

  test('is blocked when an undelivered need is known beside an unknown one, and shows both', () => {
    const i = itemOf('alpha:62', { 'alpha:62': { needs: ['theta:5', 'alpha:61'] }, 'alpha:61': {} });
    assert.deepEqual([i.state, reasons(i.blocked_by), i.unknown.length], ['blocked', ['alpha:61: not started'], 1]);
  });

  test('needs both the objective and the tag of a link that names one', () => {
    const items = (state) => ({ 'alpha:62': { needs: ['alpha:61@v1.4.0'] }, 'alpha:61': { state } });
    const tag = (state, reason = null) => ({ others: { 'alpha@v1.4.0': { state, reason } } });
    assert.equal(stateOf('alpha:62', items('delivered'), tag('delivered')), 'ready');
    const open = itemOf('alpha:62', items('delivered'), tag('undelivered', 'v1.4.0 is not published'));
    assert.deepEqual([open.state, reasons(open.blocked_by)], ['blocked', ['alpha:61: v1.4.0 is not published']]);
    assert.equal(stateOf('alpha:62', items('delivered'), tag('unknown', 'timed out')), 'unknown');
    assert.equal(stateOf('alpha:62', items('delivered')), 'unknown');
    assert.equal(stateOf('alpha:62', items('undelivered'), tag('delivered')), 'blocked');
  });

  test('follows an issue', () => {
    for (const [state, expected] of [['delivered', 'ready'], ['undelivered', 'blocked'], ['unknown', 'unknown']]) {
      assert.equal(stateOf('alpha:62', { 'alpha:62': { needs: ['zeta#7'] }, 'zeta:1207': {} }, { others: { 'zeta#7': { state } } }), expected);
    }
  });

  test('is its own state first: done when delivered, unknown when unknown, missing or cancelled', () => {
    const own = (state) => stateOf('alpha:62', { 'alpha:62': { state, needs: ['alpha:61'] }, 'alpha:61': {} });
    assert.deepEqual(['delivered', 'unknown', 'missing', 'cancelled'].map(own), ['done', 'unknown', 'unknown', 'unknown']);
    const i = itemOf('alpha:62', { 'alpha:62': { state: 'missing', reason: 'not on main' } });
    assert.deepEqual(reasons(i.unknown), ['-: not on main']);
  });

  test('is unknown with text that was not read, and blocked beside an undelivered need', () => {
    const unresolved = [{ code: 'unparsed', text: 'outside approval', reason: 'the text is not a reference' }];
    const alone = itemOf('alpha:62', { 'alpha:62': { needs: ['alpha:61'], unresolved }, 'alpha:61': { state: 'delivered' } });
    assert.deepEqual([alone.state, alone.unparsed], ['unknown', ['outside approval']]);
    assert.match(alone.unknown[0].reason, /proposed.*"outside approval"/);
    const beside = itemOf('alpha:62', { 'alpha:62': { needs: ['alpha:61'], unresolved }, 'alpha:61': {} });
    assert.deepEqual([beside.state, beside.unparsed], ['blocked', ['outside approval']]);
  });

  test('ignores unread text when needs: decides, but keeps it', () => {
    const i = itemOf('alpha:62', { 'alpha:62': { source: 'declared', unread: [{ code: 'unparsed', text: 'outside approval', reason: 'x' }] } });
    assert.deepEqual([i.state, i.unparsed, i.unknown], ['ready', ['outside approval'], []]);
  });

  // From the text itself: alpha:61 is delivered, alpha:72 is not.
  for (const [text, state, extra] of [
    ['alpha 61.', 'ready', null],
    ['alpha 61. Also needs alpha 72.', 'unknown', { unparsed: ['Also needs alpha 72'] }],
    ['Nothing new; alpha 61.', 'unknown', { unparsed: ['Nothing new; alpha 61'] }],
    ['Nothing. Waits for alpha 72.', 'unknown', { unparsed: ['Waits for alpha 72'] }],
    ['Nothing. Waits for the vendor contract.', 'ready', { notes: ['Waits for the vendor contract'] }],
    ['alpha 61.\n- alpha 72', 'unknown', { unparsed: ['- alpha 72'] }],
    ['alpha 72.\n- beta 33', 'blocked', { unparsed: ['- beta 33'] }],
    [null, 'unknown', {}],
  ]) {
    test(`is ${state} for the text ${JSON.stringify(text)}`, () => {
      const member = { name: 'beta', ok: true, reason: null, roadmap: roadmapFor('beta', { 33: text }), paths: [], truncated: false };
      const graph = graphOf({ 'alpha:61': { state: 'delivered' }, 'alpha:72': {}, 'beta:33': objectiveFactsAsSpec(member) });
      const i = statusReport(graph).items.find((x) => x.id === 'beta:33');
      assert.equal(i.state, state);
      for (const [field, value] of Object.entries(extra || {})) assert.deepEqual(i[field], value);
      if (state !== 'ready' && i.unparsed.length) assert.equal(found(graph, 'unparsed').length, 1);
    });
  }

  function objectiveFactsAsSpec(member) {
    const { links, ...rest } = objectiveFacts({ number: '33', member, members: MEMBER_NAMES, texts: {} });
    return { ...rest, needs: links.map((l) => l.key) };
  }

  test('is blocked by an external blocker until that is cleared', () => {
    const external = (cleared) => ({ external: [{ title: 'Outside approval', blocks: ['alpha:62'], cleared }] });
    const i = itemOf('alpha:62', { 'alpha:62': {} }, external(false));
    assert.deepEqual([i.state, reasons(i.blocked_by)], ['blocked', ['Outside approval: not cleared in the program file']]);
    assert.equal(stateOf('alpha:62', { 'alpha:62': {} }, external(true)), 'ready');
  });

  test('keeps the notes of a ready item, and the notes of its links', () => {
    const i = itemOf('alpha:62', { 'alpha:62': { needs: ['alpha:61 for senders'], notes: ['Can start now'] }, 'alpha:61': { state: 'delivered' } });
    assert.deepEqual([i.state, i.notes, i.links], ['ready', ['Can start now'], [{ id: 'alpha:61', tag: null, note: 'for senders', state: 'delivered', reason: null }]]);
  });
});

// quick 59
describe('a depends_on: key that is not read', () => {
  const items = { 'alpha:61': { state: 'delivered' }, 'alpha:62': { needs: ['alpha:61'], ignored_depends_on: '[49, 50]' } };
  const text = 'depends_on: "[49, 50]" is not read, write needs: instead';

  test('is one notice of the item, and no problem', () => {
    const findings = checkFindings(graphOf(items));
    assert.deepEqual(findings, [{ code: 'ignored_depends_on', severity: 'notice', item: 'alpha:62', ref: null, message: `alpha:62: ${text}` }]);
  });

  test('leaves the state of the item as it was, and keeps the value beside it', () => {
    const i = itemOf('alpha:62', items);
    assert.deepEqual([i.state, i.ignored_depends_on, i.unknown, i.blocked_by], ['ready', '[49, 50]', [], []]);
    assert.equal(stateOf('alpha:62', { ...items, 'alpha:61': {} }), 'blocked');
  });

  test('is null beside an item without the key, also one that was not read', () => {
    assert.equal(itemOf('alpha:61', items).ignored_depends_on, null);
    const unread = buildGraph({ program: { name: 'p', members: [{ name: 'alpha', objectives: ['1'] }], external: [] }, members: [], facts: {} });
    assert.equal(statusReport(unread).items[0].ignored_depends_on, null);
  });
});

// ─── 13. the graph ───────────────────────────────────────────────────────────

describe('cycles', () => {
  const cycles = (items) => messages(graphOf(items), 'cycle').map((m) => /^[^(]*/.exec(m)[0].trim());

  test('reports a cycle of two once, from its first item in program order', () => {
    const items = { 'alpha:61': { needs: ['beta:33'] }, 'beta:33': { needs: ['alpha:61'] } };
    assert.deepEqual(cycles(items), ['alpha:61 -> beta:33 -> alpha:61']);
    assert.deepEqual(found(graphOf(items), 'cycle'), [['alpha:61', 'beta:33']]);
  });

  test('reports a cycle of three, and not the item that only leads into it', () => {
    assert.deepEqual(cycles({
      'alpha:60': { needs: ['alpha:61'] },
      'alpha:61': { needs: ['gamma:24'] },
      'beta:33': { needs: ['alpha:61'] },
      'gamma:24': { needs: ['beta:33'] },
    }), ['alpha:61 -> gamma:24 -> beta:33 -> alpha:61']);
  });

  test('reports an item that needs itself, and two separate cycles', () => {
    assert.deepEqual(cycles({
      'alpha:61': { needs: ['alpha:61'] },
      'alpha:62': { needs: ['beta:33'] },
      'beta:33': { needs: ['alpha:62'] },
    }), ['alpha:61 -> alpha:61', 'alpha:62 -> beta:33 -> alpha:62']);
  });

  test('gives a real path when a group has more than one cycle', () => {
    const items = { 'alpha:61': { needs: ['alpha:62', 'alpha:63'] }, 'alpha:62': { needs: ['alpha:63'] }, 'alpha:63': { needs: ['alpha:61'] } };
    assert.deepEqual(cycles(items), ['alpha:61 -> alpha:63 -> alpha:61']);
  });

  test('blocks the items of a cycle and leaves them out of the longest chain', () => {
    const r = report({
      'alpha:61': { needs: ['alpha:62'] },
      'alpha:62': { needs: ['alpha:61'] },
      'alpha:63': { needs: ['alpha:62'] },
      'beta:32': {},
      'beta:33': { needs: ['beta:32'] },
    });
    assert.equal(r.counts.blocked, 4);
    assert.deepEqual(r.longest_chain, { length: 2, items: ['beta:32', 'beta:33'], same_length_ends: [] });
  });
});

describe('the longest chain', () => {
  test('leaves out delivered items, and is empty when everything is delivered', () => {
    const items = (state) => ({ 'alpha:61': { state: 'delivered' }, 'alpha:62': { state, needs: ['alpha:61'] } });
    assert.deepEqual(report(items('undelivered')).longest_chain, { length: 1, items: ['alpha:62'], same_length_ends: [] });
    assert.deepEqual(report(items('delivered')).longest_chain, { length: 0, items: [], same_length_ends: [] });
  });

  test('breaks a tie inside the chain by program order, not by the order of the text', () => {
    const items = { 'alpha:61': {}, 'beta:33': {}, 'gamma:24': { needs: ['beta:33', 'alpha:61'] } };
    assert.deepEqual(report(items).longest_chain.items, ['alpha:61', 'gamma:24']);
  });
});

describe('findings about links', () => {
  test('reports a listed objective that is not on main, and each link to a missing one', () => {
    const missing = { state: 'missing', reason: 'not on main', links_known: false, source: null };
    const graph = graphOf({ 'alpha:62': { needs: ['alpha:61', 'alpha:99'] }, 'alpha:61': missing }, { others: { 'alpha:99': missing } });
    assert.deepEqual(found(graph), [['missing_objective', 'alpha:62', 'alpha:61'], ['missing_objective', 'alpha:62', 'alpha:99'], ['missing_objective', 'alpha:61', null]]);
  });

  test('reports a link to a project that is not a member', () => {
    const graph = graphOf({ 'alpha:62': { needs: ['theta:5'], source: 'declared' } });
    assert.deepEqual(messages(graph, 'unknown_member'), ['alpha:62 -> theta:5 (declared): theta is not a member of this program']);
  });

  test('reports malformed needs:, a difference between needs: and the text, and the source of each link', () => {
    const graph = graphOf({
      'alpha:62': { source: 'declared', needs: ['alpha:61'], differs: { needs_only: ['alpha:61'], text_only: ['beta:33'] }, unresolved: [{ code: 'malformed_reference', text: '63', reason: 'names no project' }] },
      'alpha:61': { state: 'cancelled', reason: 'cancelled' },
    });
    assert.deepEqual(found(graph), [
      ['malformed_reference', 'alpha:62', null], ['needs_differs', 'alpha:62', null], ['cancelled', 'alpha:62', 'alpha:61'], ['cancelled', 'alpha:61', null],
    ]);
    assert.equal(messages(graph, 'malformed_reference')[0], 'alpha:62: needs: "63": names no project');
    assert.equal(messages(graph, 'needs_differs')[0], 'alpha:62: only in needs: alpha:61; only in the "Depends on" text (proposed): beta:33');
    assert.match(messages(graph, 'cancelled')[0], /^alpha:62 -> alpha:61 \(declared\)/);
  });

  test('reports a member that was not read once, and a file, issue or tag that was not read where it is used', () => {
    const failed = { state: 'unknown', reason: 'beta was not read: offline', cause: 'member', links_known: false, source: null };
    const read = { state: 'unknown', reason: 'timed out', cause: 'read' };
    const graph = graphOf(
      { 'alpha:61': read, 'alpha:62': { needs: ['alpha:61', 'alpha:1', 'alpha:63@v1', 'alpha#7', 'beta:33'] }, 'alpha:63': { state: 'delivered' }, 'beta:33': failed, 'beta:34': failed },
      { failed: { beta: 'offline' }, others: { 'alpha:1': read, 'alpha@v1': read, 'alpha#7': read } },
    );
    assert.deepEqual(found(graph, 'unreadable'), [[null, 'beta'], ['alpha:61', null], ['alpha:62', 'alpha:1'], ['alpha:62', 'alpha:63'], ['alpha:62', 'alpha#7']]);
    assert.match(messages(graph, 'unreadable')[0], /^beta \(example-org\/beta\): offline$/);
  });

  test('reports a reference to a pull request as malformed', () => {
    const graph = graphOf({ 'alpha:62': { needs: ['alpha#7'] } }, { others: { 'alpha#7': { state: 'unknown', reason: 'is a pull request, not an issue', cause: 'reference' } } });
    assert.deepEqual(found(graph), [['malformed_reference', 'alpha:62', 'alpha#7']]);
  });

  test('marks each finding as a problem or a notice, problems first', () => {
    const findings = checkFindings(referenceGraph());
    for (const f of findings) assert.equal(f.severity, PROBLEMS.includes(f.code) ? 'problem' : 'notice', f.code);
    assert.deepEqual(findings.map((f) => f.severity).lastIndexOf('problem') + 1, findings.findIndex((f) => f.severity === 'notice'));
    assert.deepEqual(Object.keys(findings[0]), ['code', 'severity', 'item', 'ref', 'message']);
  });

  test('has no finding for a clean program', () => {
    assert.deepEqual(checkFindings(graphOf({ 'alpha:61': {}, 'alpha:62': { needs: ['alpha:61'] } })), []);
  });
});

describe('the step table against the links', () => {
  const items = { 'alpha:61': {}, 'alpha:62': { needs: ['alpha:61'] }, 'alpha:63': { needs: ['alpha:62'] } };
  const table = (...rows) => ({ table: tableOf(...rows) });

  test('agrees when the steps and needs do', () => {
    assert.deepEqual(checkFindings(graphOf(items, table('1 | alpha 61 | —', '2 | alpha 62 | alpha 61', '3 | alpha 63 | alpha 62'))), []);
  });

  test('reports a needed item in the same step and in a later one, but not beside a step without a number', () => {
    const graph = graphOf(items, table('2 | alpha 61 | —', '1 | alpha 62 | alpha 61', '1 | alpha 63 | alpha 62'));
    assert.deepEqual(found(graph), [['table_order', 'alpha:62', 'alpha:61'], ['table_order', 'alpha:63', 'alpha:62']]);
    assert.match(messages(graph, 'table_order')[0], /step 1.*step 2/);
    assert.match(messages(graph, 'table_order')[1], /both.*step 1/);
    assert.deepEqual(found(graphOf(items, table('Later | alpha 61 | —', '1 | alpha 62 | alpha 61', '2 | alpha 63 | alpha 62'))), []);
  });

  test('reports a link the row omits, and one it states only through another need', () => {
    const more = { ...items, 'alpha:63': { needs: ['alpha:62', 'alpha:61'] } };
    assert.deepEqual(found(graphOf(more, table('1 | alpha 61 | —', '2 | alpha 62 | —', '3 | alpha 63 | alpha 62'))),
      [['table_omits', 'alpha:62', 'alpha:61'], ['table_implied', 'alpha:63', 'alpha:61']]);
  });

  test('reports a need the row adds, and one that follows from its links', () => {
    assert.deepEqual(found(graphOf(items, table('1 | alpha 61 | —', '2 | alpha 62 | alpha 61', '3 | alpha 63 | alpha 62, alpha 61'))), [['table_implied', 'alpha:63', 'alpha:61']]);
    assert.deepEqual(found(graphOf(items, table('1 | alpha 61 | alpha 63', '2 | alpha 62 | alpha 61', '3 | alpha 63 | alpha 62'))), [['table_adds', 'alpha:61', 'alpha:63']]);
  });

  test('does not call a link implied by a path through the item itself', () => {
    const loop = { 'alpha:61': { needs: ['alpha:62', 'alpha:63'] }, 'alpha:62': { needs: ['alpha:61'] }, 'alpha:63': {} };
    const graph = graphOf(loop, table('3 | alpha 61 | alpha 62', '2 | alpha 62 | alpha 61', '1 | alpha 63 | —'));
    assert.deepEqual(found(graph, 'table_omits'), [['alpha:61', 'alpha:63']]);
  });

  test('accepts a need of one item for a row with several', () => {
    const shared = { 'alpha:61': {}, 'alpha:62': { needs: ['alpha:61'] }, 'alpha:63': {} };
    assert.deepEqual(found(graphOf(shared, table('1 | alpha 61 | —', '2 | alpha 62, alpha 63 | alpha 61'))), []);
  });

  test('reports an item the table lacks, one the program lacks, one listed twice and a row without one', () => {
    const graph = graphOf(items, table('1 | alpha 61 | —', '1 | alpha 61 | —', '2 | alpha 62, alpha 99 | alpha 61', '3 | Release | —'));
    assert.deepEqual(found(graph, 'table_item'), [[null, 'alpha:99'], [null, null], ['alpha:61', null], ['alpha:63', null]]);
  });

  test('does not compare the row of an item whose links were not read', () => {
    const unread = { state: 'unknown', reason: 'timed out', cause: 'read', links_known: false };
    const graph = graphOf({ 'alpha:61': {}, 'alpha:62': unread }, table('1 | alpha 61 | —', '2 | alpha 62 | alpha 61'));
    assert.deepEqual(found(graph), [['unreadable', 'alpha:62', null]]);
    // The need may be that of the item that was not read, so the other one does not lack it.
    const shared = graphOf({ 'alpha:61': {}, 'alpha:62': unread, 'alpha:63': {} }, table('1 | alpha 61 | —', '2 | alpha 62, alpha 63 | alpha 61'));
    assert.deepEqual(found(shared), [['unreadable', 'alpha:62', null]]);
  });

  test('reports text of a cell that was not read, and a note beside its references', () => {
    const graph = graphOf({ 'alpha:61': {} }, table('1 | alpha 61 (first) | the vendor contract', '2 | alpha 61 | —'));
    assert.deepEqual(found(graph, 'table_unparsed'), [['alpha:61', null]]);
    const noted = graphOf({ 'alpha:61': {}, 'alpha:62': { needs: ['alpha:61'] } }, table('1 | alpha 61 | —', '2 | alpha 62 | alpha 61. Can start now.'));
    assert.deepEqual(messages(noted, 'note'), ['alpha:62: the step table also says (line 5): "Can start now"']);
  });
});
