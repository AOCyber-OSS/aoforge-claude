'use strict';

// remote.test.cjs (TRD 97-04 task 2) — reading a program's members from GitHub `main`, against the strict fake of
// program-remote-fake.cjs. Test list (the TRD's numbers):
//
//   3.  Every request is a read, and everything after the head names the head's commit.
//   4.  A member that cannot be read: its reason, no further request to it, and the other members read as usual.
//   11. Tags and issues.
//   14. Batches of 50; a cut file read again raw; a tag with a slash; needs before the VERIFICATION of what they name;
//       SUMMARYs only behind a passed VERIFICATION; each member once.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const client = require('../gh-client.cjs');
const { readProgram } = require('./remote.cjs');
const { parseProgram } = require('./program-file.cjs');
const { MEMBERS, EXPECTED_LINKS, PROGRAM_YAML, objectiveMd } = require('../__fixtures__/program-fixtures.cjs');
const { fakeRemote, deliveredFiles, objectiveFilesOf, COMMITTED_AT } = require('../__fixtures__/program-remote-fake.cjs');

afterEach(() => client._resetClient());

const NOW = Date.parse('2026-01-02T10:00:00Z');
const REFERENCE = parseProgram(PROGRAM_YAML).program;

/** Read `program` from the fake described by `spec`: `{ read_at, members, facts, calls, shaOf }`. */
function read(spec, program = REFERENCE) {
  const remote = fakeRemote(spec);
  client._setRunGh(remote.run);
  const result = readProgram({ program, now: () => NOW });
  assert.deepEqual(remote.calls.filter((c) => c.kind === null).map((c) => c.argv), [], 'requests the fake does not know');
  return { ...result, ...remote };
}

/** A program of alpha and zeta with these objectives of alpha. */
const small = (...objectives) => ({
  name: 'small',
  members: [{ name: 'alpha', repo: 'example-org/alpha', objectives }, { name: 'zeta', repo: 'example-org/zeta', objectives: ['1207'] }],
  external: [],
  steps: null,
});
const kinds = (calls, member) => calls.filter((c) => c.member === member).map((c) => c.kind);
const pathsOf = (calls, kind) => calls.filter((c) => c.kind === kind).flatMap((c) => c.paths);
const needs = (number, ...refs) => objectiveFilesOf(number, { 'OBJECTIVE.md': objectiveMd({ needs: refs }) });

describe('readProgram on the reference program', () => {
  test('gives the links of every item, a fact for each outside objective, and what was read of each member', () => {
    const { facts, members, read_at, shaOf } = read({});
    for (const [key, links] of Object.entries(EXPECTED_LINKS)) assert.deepEqual(facts[key].links.map((l) => l.key), links, key);
    for (const key of ['beta:31', 'alpha-node:18', 'eta:22']) assert.equal(facts[key].state, 'undelivered', key);
    assert.equal(Object.keys(facts).length, 31);
    assert.equal(read_at, '2026-01-02T10:00:00.000Z');
    assert.deepEqual(members[0], { name: 'alpha', repo: 'example-org/alpha', ok: true, reason: null, sha: shaOf('alpha'), committed_at: COMMITTED_AT });
    assert.deepEqual(members.map((m) => m.name), MEMBERS.map((m) => m.name));
  });

  test('sends reads only, and names the commit of the head in every request for content', () => {
    const { calls, shaOf } = read({
      members: { alpha: { files: { ...deliveredFiles(61), ...needs(62, 'alpha:61@v1.4.0', 'zeta#7') } } },
      tags: { alpha: ['v1.4.0'] },
      issues: { 'zeta#7': { state: 'open' } },
    });
    assert.deepEqual([...new Set(calls.map((c) => c.kind))].sort(), ['files', 'head', 'issue', 'roadmap', 'tag', 'tree']);
    for (const { argv, kind, member } of calls) {
      assert.equal(client.isWriteArgs(argv), false, argv.join(' '));
      if (['roadmap', 'tree', 'files', 'raw'].includes(kind)) assert.ok(argv.join(' ').includes(shaOf(member)), argv.join(' '));
    }
  });

  test('reads the head, the roadmap and the file list of each member once, the head first', () => {
    const { calls } = read({ members: { alpha: { files: deliveredFiles(61) } } });
    for (const { name } of MEMBERS) assert.deepEqual(kinds(calls, name).slice(0, 3), ['head', 'roadmap', 'tree'], name);
    for (const kind of ['head', 'roadmap', 'tree']) assert.equal(calls.filter((c) => c.kind === kind).length, MEMBERS.length, kind);
  });
});

describe('a member that cannot be read', () => {
  for (const [what, spec, reason, asked] of [
    ['the head is refused', { fail: { beta: 'gh: Resource not accessible (HTTP 403)\nmore' } }, 'gh: Resource not accessible (HTTP 403)', ['head']],
    ['the head is not found', { fail: { beta: 'gh: Not Found (HTTP 404)' } }, 'repository or main branch not found, or no access', ['head']],
    ['there is no network', { fail: { beta: 'error connecting to api.github.com' } }, 'error connecting to api.github.com', ['head']],
    ['gh says nothing', { fail: { beta: ' ' } }, 'gh failed without a message', ['head']],
    ['it has no roadmap', { members: { beta: { roadmap: null } } }, 'no .aoforge/ROADMAP.md on main', ['head', 'roadmap']],
    ['its roadmap is empty', { members: { beta: { roadmap: '\n' } } }, '.aoforge/ROADMAP.md on main is empty', ['head', 'roadmap']],
    ['its roadmap cannot be read', { fail: { 'beta:roadmap': 'gh: Server Error (HTTP 502)' } }, '.aoforge/ROADMAP.md: gh: Server Error (HTTP 502)', ['head', 'roadmap']],
    ['its file list cannot be read', { fail: { 'beta:tree': 'gh: Server Error (HTTP 502)' } }, '.aoforge/objectives: gh: Server Error (HTTP 502)', ['head', 'roadmap', 'tree']],
  ]) {
    test(`is unknown with the reason when ${what}, and is not asked again`, () => {
      const { members, facts, calls } = read(spec);
      const beta = members.find((m) => m.name === 'beta');
      assert.deepEqual([beta.ok, beta.reason], [false, reason]);
      assert.deepEqual(kinds(calls, 'beta'), asked);
      for (const n of ['32', '33', '34', '35', '36']) {
        assert.deepEqual([facts[`beta:${n}`].state, facts[`beta:${n}`].reason, facts[`beta:${n}`].cause], ['unknown', `beta was not read: ${reason}`, 'member']);
      }
      assert.equal(facts['alpha:62'].state, 'undelivered');
      assert.deepEqual(members.filter((m) => !m.ok).map((m) => m.name), ['beta']);
    });
  }

  test('cuts a long reason to 200 characters', () => {
    const { members } = read({ fail: { beta: 'x'.repeat(900) } });
    assert.equal(members.find((m) => m.name === 'beta').reason.length, 200);
  });

  test('is unknown when the answer about the head is not what was asked for', () => {
    for (const stdout of ['<html>', '{}', 'null', '{"sha":"main"}']) {
      client._setRunGh(() => ({ ok: true, status: 0, stdout, stderr: '' }));
      const { members, facts } = readProgram({ program: small('61'), now: () => NOW });
      assert.deepEqual(members.map((m) => m.ok), [false, false], stdout);
      assert.equal(facts['alpha:61'].state, 'unknown');
    }
  });

  test('gives its issues the same reason, without asking', () => {
    const { facts, calls } = read({ members: { alpha: { files: needs(61, 'zeta#7') } }, fail: { zeta: 'offline' } }, small('61'));
    assert.deepEqual([facts['zeta#7'].state, facts['zeta#7'].reason, facts['zeta#7'].cause], ['unknown', 'zeta was not read: offline', 'member']);
    assert.deepEqual(kinds(calls, 'zeta'), ['head']);
  });
});

describe('files', () => {
  test('are read before what they name: OBJECTIVE.md, then the VERIFICATION of listed and linked objectives', () => {
    const files = { ...needs(62, 'alpha:60'), ...deliveredFiles(60, { more: { 'OBJECTIVE.md': objectiveMd() } }) };
    const { facts, calls } = read({ members: { alpha: { files } } }, small('62'));
    const batches = calls.filter((c) => c.kind === 'files').map((c) => c.paths);
    assert.deepEqual(batches, [
      ['62-item-62/OBJECTIVE.md'],
      ['60-item-60/OBJECTIVE.md', '60-item-60/60-VERIFICATION.md'],
      ['60-item-60/60-01-SUMMARY.md', '60-item-60/60-02-SUMMARY.md'],
    ]);
    assert.equal(facts['alpha:60'].state, 'delivered');
  });

  test('include SUMMARYs only where the VERIFICATION says passed', () => {
    const files = { ...deliveredFiles(61), ...deliveredFiles(62, { status: 'gaps_found' }), ...objectiveFilesOf(63, { '63-01-TRD.md': '#', '63-01-SUMMARY.md': '#' }) };
    const { facts, calls } = read({ members: { alpha: { files } } }, small('61', '62', '63'));
    assert.deepEqual(pathsOf(calls, 'files').filter((p) => p.includes('SUMMARY')), ['61-item-61/61-01-SUMMARY.md', '61-item-61/61-02-SUMMARY.md']);
    assert.deepEqual(['61', '62', '63'].map((n) => [facts[`alpha:${n}`].state, facts[`alpha:${n}`].reason]),
      [['delivered', null], ['undelivered', 'verification: gaps_found'], ['undelivered', '1 of 1 TRDs have a SUMMARY file']]);
  });

  test('are asked for in batches of at most 50, each path once', () => {
    const numbers = Array.from({ length: 60 }, (_, i) => String(i + 101));
    const files = Object.assign({}, ...numbers.map((n) => deliveredFiles(n, { trds: 1, more: { 'OBJECTIVE.md': objectiveMd({ needs: [] }) } })));
    const roadmap = numbers.map((n) => `### Objective ${n}: Item ${n}\n\n**Depends on:** Nothing.\n`).join('\n');
    const { facts, calls } = read({ members: { alpha: { roadmap, files } } }, small(...numbers));
    assert.deepEqual(calls.filter((c) => c.kind === 'files').map((c) => c.paths.length), [50, 10, 50, 10, 50, 10]);
    const asked = pathsOf(calls, 'files');
    assert.equal(new Set(asked).size, asked.length);
    assert.ok(numbers.every((n) => facts[`alpha:${n}`].state === 'delivered'));
  });

  test('that GraphQL cuts are read again raw, by an encoded path', () => {
    const files = { '61-über item/OBJECTIVE.md': objectiveMd({ needs: ['alpha:62'] }) };
    const { facts, calls } = read({ members: { alpha: { files, large: Object.keys(files) } } }, small('61', '62'));
    assert.deepEqual(pathsOf(calls, 'raw'), ['.aoforge/objectives/61-über item/OBJECTIVE.md']);
    assert.ok(calls.find((c) => c.kind === 'raw').argv.join(' ').includes('/61-%C3%BCber%20item/OBJECTIVE.md?ref='));
    assert.deepEqual(facts['alpha:61'].links.map((l) => l.key), ['alpha:62']);
  });

  test('that cannot be read make the objective unknown, never the text empty', () => {
    const files = { ...needs(61, 'alpha:62'), ...deliveredFiles(62) };
    const cut = read({ members: { alpha: { files, large: ['61-item-61/OBJECTIVE.md'] } }, fail: { 'alpha:raw': 'timed out' } }, small('61', '62')).facts;
    assert.deepEqual([cut['alpha:61'].state, cut['alpha:61'].reason, cut['alpha:61'].links_known], ['unknown', '61-item-61/OBJECTIVE.md: timed out', false]);
    assert.equal(cut['alpha:62'].state, 'delivered');

    const batch = read({ members: { alpha: { files } }, fail: { 'alpha:files': 'gh: Something went wrong' } }, small('61', '62')).facts;
    assert.deepEqual([batch['alpha:61'].state, batch['alpha:62'].state], ['unknown', 'unknown']);
    assert.equal(batch['alpha:62'].reason, '62-item-62/62-VERIFICATION.md: gh: Something went wrong');

    const gone = read({ members: { alpha: { files: { ...files, '61-item-61/OBJECTIVE.md': null } } } }, small('61', '62')).facts;
    assert.deepEqual([gone['alpha:61'].state, gone['alpha:61'].reason], ['unknown', '61-item-61/OBJECTIVE.md: is not a readable text']);
  });

  test('of a GraphQL answer with errors in it, or without data, are all unknown', () => {
    const files = needs(61, 'alpha:62');
    for (const answer of ['{"errors":[{"message":"timeout"}],"data":{"repository":{"f0":null}}}', '{"data":{"repository":null}}', '{"data":null}', '[]', 'null']) {
      const remote = fakeRemote({ members: { alpha: { files } } });
      client._setRunGh((argv) => (argv[1] === 'graphql' ? { ok: true, status: 0, stdout: answer, stderr: '' } : remote.run(argv)));
      const { facts } = readProgram({ program: small('61'), now: () => NOW });
      assert.equal(facts['alpha:61'].state, 'unknown', answer);
      assert.match(facts['alpha:61'].reason, /^61-item-61\/OBJECTIVE\.md: (timeout|GitHub gave .+)$/, answer);
    }
  });

  test('of a cut list make an objective that is not in it unknown', () => {
    const { facts } = read({ members: { alpha: { files: needs(60), truncated: true } } }, small('61'));
    assert.equal(facts['alpha:61'].state, 'unknown');
    assert.match(facts['alpha:61'].reason, /too long/);
  });

  test('are not asked for when a member has no objective directories', () => {
    const { facts, calls } = read({}, small('61'));
    assert.deepEqual(kinds(calls, 'alpha'), ['head', 'roadmap', 'tree']);
    assert.deepEqual([facts['alpha:61'].state, facts['alpha:61'].reason], ['undelivered', 'not started']);
  });
});

describe('tags and issues', () => {
  test('are each read once, with the slash of a tag encoded', () => {
    const files = { ...needs(61, 'alpha:63@release/1.4', 'zeta#7'), ...needs(62, 'alpha:63@release/1.4', 'zeta#7') };
    const { facts, calls } = read({ members: { alpha: { files } }, tags: { alpha: ['release/1.4'] }, issues: { 'zeta#7': { state: 'closed', state_reason: 'completed' } } }, small('61', '62'));
    assert.deepEqual([pathsOf(calls, 'tag'), pathsOf(calls, 'issue')], [['release/1.4'], ['7']]);
    assert.ok(calls.find((c) => c.kind === 'tag').argv[1].endsWith('/git/ref/tags/release%2F1.4'));
    assert.deepEqual([facts['alpha@release/1.4'].state, facts['zeta#7'].state], ['delivered', 'delivered']);
  });

  test('are undelivered or unknown as they answer', () => {
    const files = needs(61, 'alpha:63@v2', 'zeta#7', 'zeta#8', 'zeta#9');
    const issues = { 'zeta#7': { state: 'open' }, 'zeta#8': { state: 'closed', state_reason: 'completed', pull_request: {} } };
    const { facts } = read({ members: { alpha: { files } }, issues }, small('61'));
    assert.deepEqual(['alpha@v2', 'zeta#7', 'zeta#8', 'zeta#9'].map((k) => facts[k].state), ['undelivered', 'undelivered', 'unknown', 'unknown']);
    const failed = read({ members: { alpha: { files } }, issues, fail: { 'alpha:tag': 'timed out', 'zeta:issue': 'timed out' } }, small('61')).facts;
    assert.deepEqual([failed['alpha@v2'].state, failed['zeta#7'].state], ['unknown', 'unknown']);
  });

  test('of a project that is not a member are not asked for', () => {
    const { calls } = read({ members: { alpha: { files: needs(61, 'theta#5', 'theta:6@v1') } } }, small('61'));
    assert.deepEqual(calls.filter((c) => ['tag', 'issue'].includes(c.kind)), []);
  });

  test('of a member whose roadmap failed: an issue is still read', () => {
    const spec = { members: { alpha: { files: needs(61, 'zeta#7') }, zeta: { roadmap: null } }, issues: { 'zeta#7': { state: 'closed', state_reason: 'completed' } } };
    assert.equal(read(spec, small('61')).facts['zeta#7'].state, 'delivered');
  });
});
