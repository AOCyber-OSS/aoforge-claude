'use strict';

// facts.test.cjs (TRD 97-04 task 1) — whether an objective, an issue or a tag is delivered, and what an objective needs,
// judged from text alone. Test list (the TRD's numbers):
//
//   9.  objectiveFacts: each row of the delivery table; SUMMARYs that are deferred, checkpoints, unreadable or empty; decimal
//       ids; `04` and `4`; a SUMMARY with a slug in its name; a cut file list.
//   10. Links: a value over two lines; `needs:` against the text; malformed entries; a list or a table after the value; two headings;
//       no statement at all.
//   11. Tag and issue answers.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { objectiveFacts, issueFacts, tagFacts, objectiveFiles } = require('./facts.cjs');
const { MEMBERS, MEMBER_NAMES, EXPECTED_LINKS, EXPECTED_LINK_NOTES, EXPECTED_NOTES, EXPECTED_UNPARSED, roadmapFor, objectiveMd } = require('../__fixtures__/program-fixtures.cjs');
const summaries = require('../__fixtures__/summary-completion-fixtures.cjs');

// ─── builders ────────────────────────────────────────────────────────────────

const verification = (status) => `---\nobjective: item\n${status === undefined ? '' : `status: ${status}\n`}---\n\n# Verification\n`;

/**
 * The facts of one objective of alpha. `files` maps a name inside `dir` to its text (or null / { error }), `depends` is its
 * "Depends on" text (null: no such line), `ticked` its roadmap checkbox, `member` overrides fields of the member.
 */
function factsOf({ number = '61', dir = '61-item-61', files = {}, depends = 'Nothing.', ticked = false, member = {} } = {}) {
  let roadmap = roadmapFor('alpha', { [number]: depends });
  if (ticked) roadmap = roadmap.replace(`- [ ] **Objective ${number}:`, `- [x] **Objective ${number}:`);
  const texts = Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dir}/${name}`, text]));
  return objectiveFacts({
    number,
    member: { name: 'alpha', ok: true, reason: null, roadmap, paths: Object.keys(texts), truncated: false, ...member },
    members: MEMBER_NAMES,
    texts,
  });
}

const DELIVERED = {
  'OBJECTIVE.md': objectiveMd(),
  '61-01-TRD.md': null,
  '61-02-second-plan-TRD.md': null,
  '61-01-SUMMARY.md': summaries.COMPLETE_PASSED,
  '61-02-second-plan-SUMMARY.md': summaries.COMPLETE_ALL_TICKED_NO_SELF_CHECK,
  '61-VERIFICATION.md': verification('passed'),
};
const stateOf = (spec) => {
  const f = factsOf(spec);
  return [f.state, f.reason];
};
const links = (f) => f.links.map((l) => l.key + (l.tag ? `@${l.tag}` : ''));

// ─── 9. delivery ─────────────────────────────────────────────────────────────

describe('objectiveFacts: whether the objective is delivered', () => {
  test('is delivered with a passed VERIFICATION and a finished SUMMARY for every TRD', () => {
    assert.deepEqual(stateOf({ files: DELIVERED }), ['delivered', null]);
  });

  test('takes the title from the roadmap', () => {
    assert.equal(factsOf({ files: DELIVERED }).title, 'Item 61');
  });

  test('accepts VERIFICATION.md without a number', () => {
    const { '61-VERIFICATION.md': text, ...rest } = DELIVERED;
    assert.deepEqual(stateOf({ files: { ...rest, 'VERIFICATION.md': text } }), ['delivered', null]);
  });

  test('does not take the verification of one TRD, or of a subdirectory, for the objective\'s', () => {
    const { '61-VERIFICATION.md': text, ...rest } = DELIVERED;
    assert.deepEqual(stateOf({ files: { ...rest, '61-01-VERIFICATION.md': text, 'old/61-VERIFICATION.md': text } }), ['undelivered', '2 of 2 TRDs have a SUMMARY file']);
  });

  for (const [what, text] of [
    ['deferred', summaries.STATUS_DEFERRED],
    ['a checkpoint', summaries.STATUS_CHECKPOINT],
    ['a progress checkpoint with an unticked task', summaries.PROGRESS_CHECKPOINT],
    ['empty', ''],
  ]) {
    test(`is not delivered when a SUMMARY is ${what}, and names the TRD`, () => {
      assert.deepEqual(stateOf({ files: { ...DELIVERED, '61-01-SUMMARY.md': text } }), ['undelivered', 'no finished SUMMARY for 61-01']);
    });
  }

  test('is not delivered when TRDs have no SUMMARY, and names them', () => {
    const files = { ...DELIVERED, '61-03-TRD.md': null, '61-04-TRD.md': null };
    assert.deepEqual(stateOf({ files }), ['undelivered', 'no finished SUMMARY for 61-03, 61-04']);
  });

  test('is unknown when a SUMMARY cannot be read', () => {
    const files = { ...DELIVERED, '61-02-second-plan-SUMMARY.md': { error: 'timed out' } };
    assert.deepEqual(stateOf({ files }), ['unknown', '61-item-61/61-02-second-plan-SUMMARY.md: timed out']);
  });

  test('does not ask for a SUMMARY that belongs to no TRD', () => {
    assert.deepEqual(stateOf({ files: { ...DELIVERED, '61-09-SUMMARY.md': { error: 'timed out' } } }), ['delivered', null]);
  });

  for (const status of ['gaps_found', 'human_needed']) {
    test(`is not delivered with a VERIFICATION that says ${status}`, () => {
      assert.deepEqual(stateOf({ files: { ...DELIVERED, '61-VERIFICATION.md': verification(status) } }), ['undelivered', `verification: ${status}`]);
    });
  }

  test('is unknown with any other VERIFICATION status, shown as written, or with none', () => {
    const say = (text) => stateOf({ files: { ...DELIVERED, '61-VERIFICATION.md': text } });
    assert.deepEqual(say(verification('mostly passed')), ['unknown', 'the VERIFICATION status is "mostly passed"']);
    assert.deepEqual(say(verification()), ['unknown', 'the VERIFICATION has no status']);
    assert.deepEqual(say('# Verification\n\nstatus: passed\n'), ['unknown', 'the VERIFICATION has no status']);
  });

  test('reads a VERIFICATION with CRLF line ends', () => {
    assert.deepEqual(stateOf({ files: { ...DELIVERED, '61-VERIFICATION.md': verification('passed').replace(/\n/g, '\r\n') } }), ['delivered', null]);
  });

  test('is unknown when the roadmap box is ticked and main has no VERIFICATION', () => {
    const { '61-VERIFICATION.md': _, ...files } = DELIVERED;
    assert.deepEqual(stateOf({ files, ticked: true }), ['unknown', 'the roadmap says complete, but main has no VERIFICATION']);
    assert.deepEqual(stateOf({ ticked: true }), ['unknown', 'the roadmap says complete, but main has no VERIFICATION']);
  });

  test('is not delivered without a VERIFICATION, and counts the SUMMARY files', () => {
    const files = { '61-01-TRD.md': null, '61-02-TRD.md': null, '61-03-TRD.md': null, '61-01-SUMMARY.md': null };
    assert.deepEqual(stateOf({ files }), ['undelivered', '1 of 3 TRDs have a SUMMARY file']);
  });

  test('is not started without a directory, or without a TRD in it', () => {
    assert.deepEqual(stateOf(), ['undelivered', 'not started']);
    assert.deepEqual(stateOf({ files: { 'OBJECTIVE.md': objectiveMd() } }), ['undelivered', 'not started']);
  });

  test('is missing without a roadmap heading and without a directory', () => {
    assert.deepEqual(stateOf({ number: '99' }), ['missing', 'not on main (archived milestones are not searched)']);
  });

  test('is not missing with a directory only', () => {
    assert.deepEqual(stateOf({ number: '99', dir: '99-item', files: { 'OBJECTIVE.md': objectiveMd({ needs: [] }) } }), ['undelivered', 'not started']);
  });

  test('is cancelled when OBJECTIVE.md says so, whatever the VERIFICATION says', () => {
    for (const status of ['cancelled', 'Canceled']) {
      assert.deepEqual(stateOf({ files: { ...DELIVERED, 'OBJECTIVE.md': objectiveMd({ status }) } }), ['cancelled', 'cancelled']);
    }
  });

  test('is not delivered when OBJECTIVE.md says it was reopened: the VERIFICATION is of the earlier work', () => {
    assert.deepEqual(stateOf({ files: { ...DELIVERED, 'OBJECTIVE.md': objectiveMd({ status: 'reopened' }) } }), ['undelivered', 'reopened']);
  });

  test('is unknown when two directories have its number, and names both', () => {
    const paths = ['61-item-61/OBJECTIVE.md', '61-other/OBJECTIVE.md'];
    assert.deepEqual(stateOf({ member: { paths } }), ['unknown', 'two directories have this number: 61-item-61, 61-other']);
  });

  for (const name of ['OBJECTIVE.md', '61-VERIFICATION.md']) {
    test(`is unknown when ${name} cannot be read, or was not read`, () => {
      assert.deepEqual(stateOf({ files: { ...DELIVERED, [name]: { error: 'timed out' } } }), ['unknown', `61-item-61/${name}: timed out`]);
      assert.deepEqual(stateOf({ files: { ...DELIVERED, [name]: null } }), ['unknown', `61-item-61/${name}: listed on main, but not read`]);
    });
  }

  test('is unknown with the member\'s reason when the member was not read', () => {
    const f = factsOf({ member: { ok: false, reason: 'gh: Forbidden (HTTP 403)', roadmap: undefined, paths: undefined } });
    assert.deepEqual([f.state, f.reason, f.cause, f.title, f.links, f.links_known], ['unknown', 'alpha was not read: gh: Forbidden (HTTP 403)', 'member', null, [], false]);
  });

  describe('with a file list that GitHub cut', () => {
    const reason = 'the list of files on main is too long to read in full';
    test('is unknown when its directory is not in the list', () => {
      assert.deepEqual(stateOf({ member: { truncated: true, paths: ['60-item/OBJECTIVE.md'] } }), ['unknown', reason]);
      assert.deepEqual(stateOf({ number: '99', member: { truncated: true, paths: [] } }), ['unknown', reason]);
    });
    test('is unknown when its directory is the last one: the cut may be in it', () => {
      assert.deepEqual(stateOf({ files: DELIVERED, member: { truncated: true } }), ['unknown', reason]);
    });
    test('is judged as usual when another directory follows', () => {
      const paths = [...Object.keys(DELIVERED).map((f) => `61-item-61/${f}`), '62-item-62/OBJECTIVE.md'];
      assert.deepEqual(stateOf({ files: DELIVERED, member: { truncated: true, paths } }), ['delivered', null]);
    });
  });

  test('finds the directory of a decimal id and of a padded one, and no other', () => {
    const paths = ['04-four/A.md', '04.1-one/B.md', '04.10-ten/C.md', '45-x/D.md'];
    assert.deepEqual(objectiveFiles('4.1', paths).dirs, ['04.1-one']);
    assert.deepEqual(objectiveFiles('4.10', paths).dirs, ['04.10-ten']);
    assert.deepEqual(objectiveFiles('4', paths).dirs, ['04-four']);
    assert.deepEqual(objectiveFiles('04', paths).dirs, ['04-four']);
  });

  test('reads a padded heading and padded file names for the id 4', () => {
    const roadmap = '- [ ] **Objective 04: Item 4**\n\n### Objective 04: Item 4\n\n**Depends on:** 61.\n';
    const files = { '04-01-TRD.md': null, '04-01-SUMMARY.md': summaries.COMPLETE_PASSED, '04-VERIFICATION.md': verification('passed') };
    const f = factsOf({ number: '4', dir: '04-item', files, member: { roadmap } });
    assert.deepEqual([f.state, f.title, links(f)], ['delivered', 'Item 4', ['alpha:61']]);
  });
});

// ─── 10. links ───────────────────────────────────────────────────────────────

describe('objectiveFacts: what the objective needs', () => {
  const withNeeds = (needs, more = {}) => ({ files: { 'OBJECTIVE.md': objectiveMd({ needs, ...more.md }) }, ...more });

  test('proposes the links, notes and unparsed text of every fixture item', () => {
    for (const { name, objectives } of MEMBERS) {
      for (const number of objectives) {
        const key = `${name}:${number}`;
        const f = objectiveFacts({ number, member: { name, ok: true, reason: null, roadmap: roadmapFor(name), paths: [], truncated: false }, members: MEMBER_NAMES, texts: {} });
        assert.deepEqual(links(f), EXPECTED_LINKS[key], key);
        assert.equal(f.source, 'proposed', key);
        assert.deepEqual(f.notes, EXPECTED_NOTES[key] || [], key);
        assert.deepEqual(f.unresolved.map((u) => u.text), EXPECTED_UNPARSED[key] || [], key);
        for (const l of f.links) assert.equal(l.note, EXPECTED_LINK_NOTES[`${key} -> ${l.key}`] || null);
      }
    }
  });

  test('reads a need on the second line of the value', () => {
    assert.deepEqual(links(factsOf({ depends: '62;\nbeta 33.' })), ['alpha:62', 'beta:33']);
  });

  test('gives one link for a reference that the text has twice, with both notes', () => {
    const f = factsOf({ depends: 'gamma 24 for senders; gamma 24 for receivers; 62.' });
    assert.deepEqual(links(f), ['gamma:24', 'alpha:62']);
    assert.equal(f.links[0].note, 'for senders; for receivers');
  });

  test('takes needs: when it is there, and says how the text differs', () => {
    const f = factsOf(withNeeds(['alpha:62@v1.4.0', 'zeta#1207'], { depends: '62; beta 33.' }));
    assert.equal(f.source, 'declared');
    assert.deepEqual(links(f), ['alpha:62@v1.4.0', 'zeta#1207']);
    assert.deepEqual(f.differs, { needs_only: ['zeta#1207'], text_only: ['beta:33'] });
    assert.deepEqual(f.unresolved, []);
  });

  test('finds no difference between equal sets, in any order, or when only one side is there', () => {
    assert.equal(factsOf(withNeeds(['beta:33', 'alpha:62'], { depends: '62; beta 33.' })).differs, null);
    assert.equal(factsOf(withNeeds(['alpha:62'], { depends: null })).differs, null);
    assert.equal(factsOf({ depends: '62.' }).differs, null);
  });

  test('takes needs: [] as needing nothing', () => {
    const f = factsOf(withNeeds([], { depends: 'Nothing.' }));
    assert.deepEqual([f.source, f.links, f.unresolved, f.differs], ['declared', [], [], null]);
    assert.deepEqual(factsOf(withNeeds([], { depends: '62.' })).differs, { needs_only: [], text_only: ['alpha:62'] });
  });

  test('keeps text it cannot read apart when needs: decides', () => {
    const f = factsOf(withNeeds(['alpha:62'], { depends: '62; outside approval. Can start now.' }));
    assert.deepEqual(f.unresolved, []);
    assert.deepEqual(f.unread.map((u) => u.text), ['outside approval']);
    assert.deepEqual(f.notes, ['Can start now']);
  });

  test('reports malformed needs: beside the good ones', () => {
    const f = factsOf(withNeeds(['alpha:62', '63'], { depends: null }));
    assert.deepEqual(links(f), ['alpha:62']);
    assert.deepEqual(f.unresolved.map((u) => [u.code, u.text]), [['malformed_reference', '63']]);
  });

  test('reports a needs: line in the body, and still proposes the text\'s links', () => {
    const f = factsOf({ files: { 'OBJECTIVE.md': `${objectiveMd()}\nneeds: [beta:33]\n` }, depends: '62.' });
    assert.deepEqual([f.source, links(f)], ['proposed', ['alpha:62']]);
    assert.deepEqual(f.unresolved.map((u) => u.code), ['malformed_reference']);
  });

  test('reports an objective that states no dependencies at all', () => {
    for (const depends of [null, '****']) {
      const f = factsOf({ depends });
      assert.deepEqual([f.source, f.links], [null, []]);
      assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: null, reason: 'states no dependencies: add needs:' }]);
    }
  });

  test('reports a list that directly follows the value (D-97-05)', () => {
    const f = factsOf({ depends: '62.\n- beta 33' });
    assert.deepEqual(links(f), ['alpha:62']);
    assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: '- beta 33', reason: 'a list is not read' }]);
  });

  test('reports a value that is only a list, and does not say that nothing is stated', () => {
    const f = factsOf({ depends: '\n- beta 33' });
    assert.deepEqual([f.source, links(f)], ['proposed', []]);
    assert.deepEqual(f.unresolved.map((u) => u.text), ['- beta 33']);
  });

  test('takes a list as unread text only when needs: decides', () => {
    const f = factsOf(withNeeds(['alpha:62'], { depends: '62.\n- beta 33' }));
    assert.deepEqual([f.unresolved, f.unread.map((u) => u.text)], [[], ['- beta 33']]);
  });

  test('reports a table that directly follows the value (D-97-05)', () => {
    const f = factsOf({ depends: '62.\n| beta 33 |' });
    assert.deepEqual(links(f), ['alpha:62']);
    assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: '| beta 33 |', reason: 'a table is not read' }]);
  });

  test('reports a value that is only a table, and does not say that nothing is stated', () => {
    const f = factsOf({ depends: '\n| beta 33 |' });
    assert.deepEqual([f.source, links(f)], ['proposed', []]);
    assert.deepEqual(f.unresolved.map((u) => u.text), ['| beta 33 |']);
  });

  test('takes a table as unread text only when needs: decides', () => {
    const f = factsOf(withNeeds(['alpha:62'], { depends: '62.\n| beta 33 |' }));
    assert.deepEqual([f.unresolved, f.unread.map((u) => u.text)], [[], ['| beta 33 |']]);
  });

  // TRD 97-06: only the first label of a section is read, so another one leaves the needs open.
  const secondLabel = 'only the first **Depends on:** of a section is read';

  test('reports a second label, and keeps the links of the first (D-97-05)', () => {
    const f = factsOf({ depends: '62.\n\n**Depends on:** beta 33' });
    assert.deepEqual(links(f), ['alpha:62']);
    assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: '**Depends on:** beta 33', reason: secondLabel }]);
  });

  test('takes a second label as unread text only when needs: decides', () => {
    const f = factsOf(withNeeds(['alpha:62'], { depends: '62.\n\n**Depends on:** beta 33' }));
    assert.deepEqual([f.unresolved, f.unread.map((u) => u.text)], [[], ['**Depends on:** beta 33']]);
  });

  test('does not say that nothing is stated when the only label is one that is not read', () => {
    const roadmap = '### Objective 61: Item 61\n\nDepends on: beta 33\n';
    const f = factsOf({ member: { roadmap } });
    assert.deepEqual([f.source, links(f)], ['proposed', []]);
    assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: 'Depends on: beta 33', reason: secondLabel }]);
  });

  describe('with two headings for the objective', () => {
    const twice = (first, second) => ({ member: { roadmap: `${first}\n### Objective 61: Item 61 again\n\n${second}\n` } });
    const heading = (text) => `### Objective 61: Item 61\n\n**Depends on:** ${text}\n`;
    test('takes the links of both and reports the difference', () => {
      const f = factsOf(twice(heading('62.'), '**Depends on:** beta 33.'));
      assert.deepEqual(links(f), ['alpha:62', 'beta:33']);
      assert.deepEqual(f.unresolved, [{ code: 'unparsed', text: '62. | beta 33.', reason: 'two headings of this objective differ' }]);
    });
    test('reports the difference when only one has a table under the value', () => {
      const f = factsOf(twice(heading('62.'), '**Depends on:** 62.\n| beta 33 |'));
      assert.deepEqual(f.unresolved.map((u) => [u.text, u.reason]),
        [['62. | 62. | beta 33 |', 'two headings of this objective differ'], ['| beta 33 |', 'a table is not read']]);
    });
    test('reports the difference and the label when one has only a label that is not read', () => {
      const f = factsOf(twice(heading('Nothing.'), 'Depends on: beta 33'));
      assert.deepEqual(f.unresolved.map((u) => [u.text, u.reason]),
        [['Nothing. | Depends on: beta 33', 'two headings of this objective differ'], ['Depends on: beta 33', secondLabel]]);
    });
    test('reports nothing when they agree, or when one states nothing', () => {
      for (const second of ['**Depends on:** 62.', 'Only text.']) {
        const f = factsOf(twice(heading('62.'), second));
        assert.deepEqual([links(f), f.unresolved], [['alpha:62'], []]);
      }
    });
  });

  test('says whether the links are known: not when OBJECTIVE.md was not read, or when it is missing', () => {
    assert.equal(factsOf({ depends: '62.' }).links_known, true);
    const f = factsOf({ files: { 'OBJECTIVE.md': { error: 'timed out' } }, depends: '62.' });
    assert.deepEqual([f.links_known, links(f)], [false, ['alpha:62']]);
    const missing = factsOf({ number: '99' });
    assert.deepEqual([missing.links_known, missing.unresolved], [false, []]);
  });
});

// quick 59: an OBJECTIVE.md may hold a depends_on: key, which no rule reads.
describe('objectiveFacts: a depends_on: key that is not read', () => {
  const of = (raw, more = {}) => factsOf({ files: { 'OBJECTIVE.md': objectiveMd({ raw, ...more }) }, depends: '62.' });

  test('keeps its value, and changes neither the links nor what is open', () => {
    const f = of('depends_on: Objective 50');
    assert.equal(f.ignored_depends_on, 'Objective 50');
    assert.deepEqual([f.source, links(f), f.unresolved], ['proposed', ['alpha:62'], []]);
  });

  test('says nothing when needs: is there, also an empty one', () => {
    for (const needs of [['alpha:62'], []]) assert.equal(of('depends_on: [50]', { needs }).ignored_depends_on, null);
  });

  test('says nothing without the key, without OBJECTIVE.md, or when nothing was read', () => {
    assert.equal(factsOf({ files: { 'OBJECTIVE.md': objectiveMd() } }).ignored_depends_on, null);
    assert.equal(factsOf().ignored_depends_on, null);
    assert.equal(factsOf({ files: { 'OBJECTIVE.md': { error: 'timed out' } } }).ignored_depends_on, null);
    assert.equal(factsOf({ number: '99' }).ignored_depends_on, null);
  });
});

// ─── 11. tags and issues ─────────────────────────────────────────────────────

describe('tagFacts', () => {
  test('is delivered when published, undelivered when not, and unknown when it was not read', () => {
    assert.deepEqual(tagFacts({ tag: 'v1.4.0', ok: true }), { state: 'delivered', reason: null, cause: null });
    assert.deepEqual(tagFacts({ tag: 'v1.4.0', ok: false, missing: true, reason: 'x' }), { state: 'undelivered', reason: 'v1.4.0 is not published', cause: null });
    assert.deepEqual(tagFacts({ tag: 'v1.4.0', ok: false, reason: 'timed out' }), { state: 'unknown', reason: 'tag v1.4.0: timed out', cause: 'read' });
  });
});

describe('issueFacts', () => {
  const issue = (state, state_reason, pr = false) => {
    const f = issueFacts({ ok: true, value: { state, state_reason, pr } });
    return [f.state, f.reason];
  };
  test('is delivered only when closed as completed', () => {
    assert.deepEqual(issue('closed', 'completed'), ['delivered', null]);
    assert.deepEqual(issue('open', null), ['undelivered', 'open']);
    assert.deepEqual(issue('open', 'reopened'), ['undelivered', 'open']);
    assert.deepEqual(issue('closed', 'not_planned'), ['undelivered', 'closed as not planned']);
    assert.deepEqual(issue('closed', 'duplicate'), ['undelivered', 'closed as duplicate']);
  });
  test('is unknown when closed without a reason, or with an unknown state', () => {
    assert.deepEqual(issue('closed', null), ['unknown', 'closed without a reason']);
    assert.deepEqual(issue('closed', 'other'), ['unknown', 'closed with the reason "other"']);
    assert.deepEqual(issue(undefined, null), ['unknown', 'the answer has no state']);
  });
  test('is unknown for a pull request, also a closed one', () => {
    assert.deepEqual(issue('closed', 'completed', true), ['unknown', 'is a pull request, not an issue']);
  });
  test('is unknown when it was not found or not read', () => {
    const missing = issueFacts({ ok: false, missing: true, reason: 'gh: Not Found (HTTP 404)' });
    assert.deepEqual([missing.state, missing.reason, missing.cause], ['unknown', 'not found, or no access', 'read']);
    const failed = issueFacts({ ok: false, reason: 'timed out' });
    assert.deepEqual([failed.state, failed.reason, failed.cause], ['unknown', 'timed out', 'read']);
  });
});
