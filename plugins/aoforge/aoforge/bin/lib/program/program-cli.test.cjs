'use strict';

// program-cli.test.cjs (TRD 97-04 task 3) — `aof-tools program check|status <file>`, in process, on program files in a temp
// directory and the strict GitHub fake. Test list (the TRD's numbers):
//
//   1. Acceptance (PRG-06): the reference program, nothing delivered: exactly the expected findings, counts and chain.
//   2. --json carries what the text says.
//   3. Reads only.
//   4. One member, or every member, that cannot be read.
//   5. Two delivered objectives release what waits for them.
//   6. An external blocker, cleared or not.
//   7. Usage and file errors: exit 1, every problem, no request.
//   8. A program without steps and external.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const client = require('../gh-client.cjs');
const { runProgramCli } = require('./program-cli.cjs');
const { STEP_DOC, PROGRAM_YAML, EXPECTED_LINKS, EXPECTED_NOTES, EXPECTED_UNPARSED, roadmapFor, objectiveMd } = require('../__fixtures__/program-fixtures.cjs');
const { fakeRemote, deliveredFiles, objectiveFilesOf } = require('../__fixtures__/program-remote-fake.cjs');

const cleanup = [];
afterEach(() => {
  client._resetClient();
  while (cleanup.length) fs.rmSync(cleanup.pop(), { recursive: true, force: true });
});

const NOW = Date.parse('2026-01-02T10:00:00Z');
const FILE = 'programs/reference.yaml';

/** A planning home with the program file and the step document (null: not written); its path. */
function home({ yaml = PROGRAM_YAML, plan = STEP_DOC } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-program-'));
  cleanup.push(dir);
  fs.mkdirSync(path.join(dir, 'programs'));
  if (yaml !== null) fs.writeFileSync(path.join(dir, FILE), yaml);
  if (plan !== null) fs.writeFileSync(path.join(dir, 'PLAN.md'), plan);
  return dir;
}

/** Run the command: `argv` as text, `spec` for the fake, `files` for home(). */
function run(argv, spec = {}, files = {}) {
  const remote = fakeRemote(spec);
  client._setRunGh(remote.run);
  const r = runProgramCli({ argv: argv.split(' ').filter(Boolean), cwd: home(files), now: () => NOW });
  return { ...r, calls: remote.calls, lines: r.stdout.split('\n') };
}
const json = (argv, spec, files) => JSON.parse(run(`${argv} --json`, spec, files).stdout);
const idsIn = (report, state) => report.items.filter((i) => i.state === state).map((i) => i.id);
const itemIn = (report, id) => report.items.find((i) => i.id === id);

/** The `  <line>` entries under a heading of the text, up to the next line that is not indented. */
function group(lines, heading) {
  const at = lines.indexOf(heading);
  if (at === -1) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => !l.startsWith('  '));
  return rest.slice(0, end === -1 ? rest.length : end);
}
const entries = (lines) => lines.filter((l) => /^ {2}\S/.test(l)).map((l) => l.trim().split(/\s+/)[0]);

const EXPECTED_FINDINGS = [
  ['table_order', 'alpha:63', 'beta:35'], ['table_order', 'beta:34', 'beta:33'], ['table_order', 'beta:36', 'alpha:72'], ['table_order', 'delta:4', 'gamma:24'],
  ['table_omits', 'beta:34', 'beta:31'], ['table_omits', 'beta:36', 'alpha:72'], ['table_omits', 'delta:5', 'epsilon-app:2'], ['table_omits', 'delta:6', 'delta:4'],
  ['table_omits', 'epsilon-app:5', 'epsilon-app:2'], ['table_omits', 'alpha-node:28', 'alpha-node:18'], ['table_omits', 'eta:25', 'eta:22'],
  ...['delta:6', 'epsilon-app:5', 'alpha-node:28', 'zeta:1207', 'eta:25'].map((k) => ['unparsed', k, null]),
  ...['alpha:61', 'alpha:67', 'alpha:71', 'alpha:72', 'gamma:24', 'delta:4', 'delta:6', 'epsilon-app:2', 'epsilon-app:5', 'zeta:1207'].map((k) => ['note', k, null]),
  ['table_implied', 'alpha:66', 'alpha:61'], ['table_implied', 'epsilon-app:4', 'alpha:70'],
  ['table_unparsed', 'delta:6', null],
  ['outside_program', 'beta:34', 'beta:31'], ['outside_program', 'alpha-node:28', 'alpha-node:18'], ['outside_program', 'eta:25', 'eta:22'],
];

// ─── 1. acceptance ───────────────────────────────────────────────────────────

describe('acceptance on the reference program, nothing delivered (PRG-06)', () => {
  test('check finds exactly the expected faults, says which links are proposed, and exits 1', () => {
    const r = run(`check ${FILE}`);
    assert.equal(r.code, 1);
    assert.equal(r.stderr, '');
    const { findings } = json(`check ${FILE}`);
    assert.deepEqual(findings.map((f) => [f.code, f.item, f.ref]), EXPECTED_FINDINGS);

    const line = (f) => `  ${f.code}: ${f.message}`;
    assert.deepEqual(group(r.lines, 'PROBLEMS'), findings.filter((f) => f.severity === 'problem').map(line));
    assert.deepEqual(group(r.lines, 'NOTICES'), findings.filter((f) => f.severity === 'notice').map(line));
    for (const f of findings) if (f.code !== 'table_unparsed') assert.match(line(f), /proposed/);
    assert.equal(r.lines[0], 'reference: 28 items in 8 projects');
    assert.equal(r.lines[r.lines.length - 2], '11 problems, 21 notices');
  });

  test('check names the two faults of PRG-06 without being told', () => {
    const { lines } = run(`check ${FILE}`);
    assert.ok(lines.includes('  table_order: beta:36 -> alpha:72 (proposed): both are in step 3'));
    assert.ok(lines.some((l) => l.startsWith('  table_omits: delta:5 -> epsilon-app:2 (proposed, for real hardware): ')));
  });

  test('status gives the counts, each item in one group, the chain and what was read, and exits 0', () => {
    const r = run(`status ${FILE}`);
    assert.equal(r.code, 0);
    assert.equal(r.stderr, '');
    assert.deepEqual(r.lines.slice(0, 10), [
      'reference: 28 items in 8 projects',
      'done 0 · ready 5 · blocked 23 · unknown 0',
      '',
      'READY',
      '  alpha:61  Item 61',
      '    note: Builds on the export that already exists',
      '  alpha:70  Item 70',
      '  alpha:71  Item 71',
      '    note: Uses tables that are already there',
      '  beta:32  Item 32',
    ]);
    assert.deepEqual(entries(group(r.lines, 'BLOCKED')).length, 23);
    assert.ok(!r.lines.includes('UNKNOWN') && !r.lines.includes('DONE'));
    const at = r.lines.indexOf('  alpha:62  Item 62');
    assert.equal(r.lines[at + 1], '    needs alpha:61 (proposed): not started');
    assert.ok(r.lines.includes('    needs gamma:24 (proposed, for remote senders): not started'));
    assert.ok(r.lines.includes('    waits for Outside approval: not cleared in the program file'));
    assert.ok(r.lines.includes('    "Depends on" text not read (proposed): "outside approval"'));
    assert.ok(r.lines.includes('Longest chain (4): alpha:61 -> beta:33 -> beta:35 -> alpha:63; same length ends: alpha:66, beta:36, zeta:1207'));
    assert.ok(r.lines.includes('Links: 45 proposed from "Depends on" text, 0 declared in needs:'));
    const read = r.lines.indexOf('Read 2026-01-02 10:00 UTC from GitHub main:');
    assert.equal(r.lines[read + 1], '  alpha        1111111  last commit 2026-01-02 09:00 UTC (1 h old)');
    assert.equal(r.lines.length, read + 1 + 8 + 1);
  });

  test('shows every note the parser kept, in the text and in the data of both commands', () => {
    for (const command of ['check', 'status']) {
      const text = run(`${command} ${FILE}`).stdout;
      for (const note of Object.values(EXPECTED_NOTES).flat()) assert.ok(text.includes(note), `${command}: ${note}`);
      const report = json(`${command} ${FILE}`);
      assert.deepEqual(Object.fromEntries(report.items.filter((i) => i.notes.length).map((i) => [i.id, i.notes])), EXPECTED_NOTES);
      assert.deepEqual(Object.fromEntries(report.items.filter((i) => i.unparsed.length).map((i) => [i.id, i.unparsed])), EXPECTED_UNPARSED);
    }
  });
});

// ─── 2, 3. data and requests ─────────────────────────────────────────────────

test('--json has the counts, items, members and chain of the text, for both commands', () => {
  const spec = { members: { alpha: { files: deliveredFiles(61) } }, fail: { eta: 'offline' } };
  const status = run(`status ${FILE}`, spec);
  const report = json(`status ${FILE}`, spec);
  assert.deepEqual(Object.keys(report), ['program', 'read_at', 'members', 'counts', 'items', 'longest_chain']);
  const { counts } = report;
  assert.equal(status.lines[1], `done ${counts.done} · ready ${counts.ready} · blocked ${counts.blocked} · unknown ${counts.unknown}`);
  for (const state of ['done', 'ready', 'blocked', 'unknown']) assert.deepEqual(entries(group(status.lines, state.toUpperCase())), idsIn(report, state));
  assert.equal(Object.values(counts).reduce((a, b) => a + b), 28);
  assert.ok(status.stdout.includes(`Longest chain (${report.longest_chain.length}): ${report.longest_chain.items.join(' -> ')}`));
  assert.deepEqual(Object.fromEntries(report.items.filter((i) => i.id !== 'eta:25').map((i) => [i.id, i.links.map((l) => l.id)])),
    Object.fromEntries(Object.entries(EXPECTED_LINKS).filter(([k]) => k !== 'eta:25')));
  assert.equal(report.read_at, '2026-01-02T10:00:00.000Z');
  assert.deepEqual(report.members[0], { name: 'alpha', repo: 'example-org/alpha', ok: true, reason: null, sha: '1'.repeat(40), committed_at: '2026-01-02T09:00:00Z', age_hours: 1 });
  assert.deepEqual([report.members[7].ok, report.members[7].reason, report.members[7].age_hours], [false, 'offline', null]);
  assert.ok(status.lines.includes('  eta          not read: offline'));

  const check = json(`check ${FILE}`, spec);
  const { ok, findings, ...same } = check;
  assert.deepEqual(same, report);
  assert.equal(ok, false);
  assert.ok(findings.length > 0);
});

test('both commands only read, and check and status ask the same', () => {
  const spec = { members: { alpha: { files: deliveredFiles(61) } } };
  const [check, status] = [run(`check ${FILE}`, spec), run(`status ${FILE}`, spec)];
  assert.ok(check.calls.length > 24);
  for (const { argv, kind } of check.calls) {
    assert.notEqual(kind, null, argv.join(' '));
    assert.equal(client.isWriteArgs(argv), false, argv.join(' '));
  }
  assert.deepEqual(status.calls, check.calls);
});

test('an age of two days or more is given in days', () => {
  const { lines } = run(`status ${FILE}`, { members: { alpha: { date: '2025-12-20T10:00:00Z' }, beta: { date: null } } });
  assert.ok(lines.includes('  alpha        1111111  last commit 2025-12-20 10:00 UTC (13 d old)'));
  assert.ok(lines.includes('  beta         2222222  last commit at an unknown time'));
});

// ─── 4. members that cannot be read ──────────────────────────────────────────

describe('a member that cannot be read', () => {
  for (const [what, stderr, reason] of [
    ['is refused', 'gh: Resource not accessible (HTTP 403)', 'gh: Resource not accessible (HTTP 403)'],
    ['is offline', 'error connecting to api.github.com', 'error connecting to api.github.com'],
    ['is not found', 'gh: Not Found (HTTP 404)', 'repository or main branch not found, or no access'],
  ]) {
    test(`leaves its items unknown and what needs them not ready, when it ${what}`, () => {
      // gamma:24 was ready before; delta:4, epsilon-app:2 need only that.
      const spec = { fail: { gamma: stderr } };
      const report = json(`status ${FILE}`, spec);
      assert.deepEqual(idsIn(report, 'unknown'), ['gamma:24', 'delta:4', 'epsilon-app:2']);
      assert.deepEqual(itemIn(report, 'gamma:24').unknown, [{ id: null, reason: `gamma was not read: ${reason}` }]);
      assert.deepEqual(idsIn(report, 'ready'), ['alpha:61', 'alpha:70', 'alpha:71', 'beta:32']);
      const status = run(`status ${FILE}`, spec);
      assert.equal(status.code, 0);
      assert.ok(status.lines.includes(`    needs gamma:24 (proposed, for remote senders): unknown, gamma was not read: ${reason}`));

      const check = run(`check ${FILE}`, spec);
      assert.equal(check.code, 1);
      assert.deepEqual(check.lines.filter((l) => l.startsWith('  unreadable')), [`  unreadable: gamma (example-org/gamma): ${reason}`]);
    });
  }

  test('makes both commands exit 1 when it is every member', () => {
    const fail = Object.fromEntries(Object.keys(EXPECTED_LINKS).map((k) => [k.split(':')[0], 'offline']));
    for (const command of ['check', 'status']) {
      const r = run(`${command} ${FILE}`, { fail });
      assert.equal(r.code, 1, command);
      assert.match(r.stderr, /^Error: no member could be read\n$/);
      assert.equal(json(`${command} ${FILE}`, { fail }).counts.unknown, 28);
    }
  });
});

// ─── 5, 6. delivery and blockers ─────────────────────────────────────────────

test('delivered objectives are done and release what waits for them only', () => {
  const report = json(`status ${FILE}`, { members: { alpha: { files: deliveredFiles(61) }, gamma: { files: deliveredFiles(24) } } });
  assert.deepEqual(idsIn(report, 'done'), ['alpha:61', 'gamma:24']);
  assert.deepEqual(idsIn(report, 'ready'), ['alpha:62', 'alpha:67', 'alpha:70', 'alpha:71', 'beta:32', 'beta:33', 'delta:4', 'epsilon-app:2']);
  assert.deepEqual(report.counts, { done: 2, ready: 8, blocked: 18, unknown: 0 });
});

test('an external blocker holds its items by title until it is cleared', () => {
  const spec = { members: { delta: { files: { ...deliveredFiles(4), ...objectiveFilesOf(6, { 'OBJECTIVE.md': objectiveMd({ needs: ['delta:4'] }) }) } } } };
  const held = json(`status ${FILE}`, spec);
  assert.deepEqual([itemIn(held, 'delta:6').state, itemIn(held, 'delta:6').blocked_by], ['blocked', [{ id: null, external: 'Outside approval', reason: 'not cleared in the program file' }]]);
  const yaml = PROGRAM_YAML.replace('    blocks: [delta:6, epsilon-app:5]', '    blocks: [delta:6, epsilon-app:5]\n    cleared: true');
  assert.notEqual(yaml, PROGRAM_YAML);
  const cleared = run(`status ${FILE}`, spec, { yaml });
  assert.ok(!cleared.stdout.includes('waits for'));
  const lines = group(cleared.lines, 'READY');
  const at = lines.indexOf('  delta:6  Item 6');
  assert.deepEqual(lines.slice(at, at + 4), ['  delta:6  Item 6', '    needs delta:4 (declared): delivered', '    text not read, but needs: decides: "outside approval"', '    note: Wait for it before starting']);
});

test('a list under "Depends on" keeps an item from being ready, and check shows it (D-97-05)', () => {
  const spec = { members: { alpha: { files: deliveredFiles(61), roadmap: roadmapFor('alpha', { 62: '61.\n- beta 33' }) } } };
  const i = itemIn(json(`status ${FILE}`, spec), 'alpha:62');
  assert.deepEqual([i.state, i.unparsed], ['unknown', ['- beta 33']]);
  assert.ok(run(`check ${FILE}`, spec).lines.includes('  unparsed: alpha:62: "Depends on" text not read (proposed): "- beta 33", a list is not read'));
});

test('a table under "Depends on" keeps an item from being ready, and check shows it (D-97-05)', () => {
  const spec = { members: { alpha: { files: deliveredFiles(61), roadmap: roadmapFor('alpha', { 62: '61.\n| beta 33 |' }) } } };
  const i = itemIn(json(`status ${FILE}`, spec), 'alpha:62');
  assert.deepEqual([i.state, i.unparsed], ['unknown', ['| beta 33 |']]);
  assert.ok(run(`check ${FILE}`, spec).lines.includes('  unparsed: alpha:62: "Depends on" text not read (proposed): "| beta 33 |", a table is not read'));
});

test('declared links are counted and shown as declared, and a difference from the text is a problem', () => {
  const spec = { members: { alpha: { files: objectiveFilesOf(62, { 'OBJECTIVE.md': objectiveMd({ needs: ['alpha:61', 'beta:32'] }) }) } } };
  const status = run(`status ${FILE}`, spec);
  assert.ok(status.lines.includes('Links: 44 proposed from "Depends on" text, 2 declared in needs:'));
  assert.ok(status.lines.includes('    needs beta:32 (declared): not started'));
  assert.ok(run(`check ${FILE}`, spec).lines.includes('  needs_differs: alpha:62: only in needs: beta:32'));
});

// ─── 7. usage ────────────────────────────────────────────────────────────────

describe('usage and file errors exit 1 before any request', () => {
  for (const [argv, message] of [
    ['', 'no subcommand'],
    ['plan', 'unknown subcommand "plan"'],
    ['check', 'check needs a program file'],
    [`status ${FILE} other.yaml`, 'status takes one program file'],
    [`status ${FILE} --raw`, 'unknown flag --raw'],
    ['status programs/none.yaml', 'cannot read programs/none.yaml: no such file'],
    ['status programs', 'cannot read programs: '],
  ]) {
    test(`program ${argv}`.trim(), () => {
      const r = run(argv);
      assert.deepEqual([r.code, r.stdout, r.calls.length], [1, '', 0]);
      assert.ok(r.stderr.startsWith(`Error: ${message}`), r.stderr);
    });
  }

  test('shows the usage with a wrong argument', () => {
    assert.match(run('plan').stderr, /usage: aof-tools program check\|status <file> \[--json\]/);
  });

  test('lists every problem of the program file', () => {
    const yaml = 'members:\n  alpha:\n    objectives: [61]\n  beta:\n    repo: beta\n    objectives: [32]\n';
    const r = run(`check ${FILE}`, {}, { yaml });
    assert.deepEqual([r.code, r.stdout, r.calls.length], [1, '', 0]);
    assert.deepEqual(r.stderr.split('\n').slice(0, 4).map((l) => l.replace(/:.*/, '')), [`Error`, '  name', '  members.alpha.repo', '  members.beta.repo']);
    assert.match(r.stderr, /^Error: programs\/reference\.yaml has 3 problems\n/);
  });

  test('reports a step document that is missing, or has no such table', () => {
    const missing = run(`check ${FILE}`, {}, { plan: null });
    assert.deepEqual([missing.code, missing.calls.length], [1, 0]);
    assert.match(missing.stderr, /steps\.file: cannot read \.\.\/PLAN\.md: no such file/);
    const other = run(`check ${FILE}`, {}, { plan: '# Plan\n\n## Other\n' });
    assert.deepEqual([other.code, other.calls.length], [1, 0]);
    assert.match(other.stderr, /steps\.heading: no heading "4\. Work by project"; found: Plan \| Other/);
  });
});

test('a step table with one unusable row is still compared, and the row is a finding', () => {
  const plan = STEP_DOC.replace('| 4 | `eta` 25 |', '| 4 | the last one |');
  const { findings } = json(`check ${FILE}`, {}, { plan });
  assert.deepEqual(findings.filter((f) => f.code === 'table_item').map((f) => f.item), [null, 'eta:25']);
});

test('the dispatcher knows the command and its help', () => {
  const cwd = home();
  const spawn = (...argv) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'aof-tools.cjs'), 'program', ...argv], { cwd, encoding: 'utf-8', timeout: 30000, env: { ...process.env, HOME: cwd } });
  const help = spawn('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /aof-tools program check\|status <file> \[--json\]/);
  assert.match(help.stdout, /only read/);
  const usage = spawn('check');
  assert.deepEqual([usage.status, usage.stdout], [1, '']);
  assert.match(usage.stderr, /check needs a program file/);
});

// ─── 8. a small program ──────────────────────────────────────────────────────

test('a program without steps and external has no table findings, and can pass', () => {
  const yaml = 'name: small\nmembers:\n  alpha:\n    repo: example-org/alpha\n    objectives: [61, 62]\n';
  const spec = { members: { alpha: { roadmap: roadmapFor('alpha', { 61: 'Nothing.' }) } } };
  const r = run(`check ${FILE}`, spec, { yaml, plan: null });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.lines.slice(0, 3), ['small: 2 items in 1 project', '', 'Links: 1 proposed from "Depends on" text, 0 declared in needs:']);
  assert.equal(r.lines[r.lines.length - 2], '0 problems, 0 notices');
  assert.deepEqual([json(`check ${FILE}`, spec, { yaml, plan: null }).ok, json(`status ${FILE}`, spec, { yaml, plan: null }).counts.ready], [true, 1]);
});

// ─── 9. near misses of needs: (TRD 97-06, D-97-05) ───────────────────────────

const NOT_THE_KEY = 'is not the needs: key: write needs: at the start of a line of the frontmatter, in lower case, without quotes or a space before the colon';

/** alpha:61 delivered, and alpha:62 with this "Depends on" text and this OBJECTIVE.md. */
const specFor62 = (depends, objective) => ({
  members: { alpha: { files: { ...deliveredFiles(61), ...objectiveFilesOf(62, { 'OBJECTIVE.md': objective }) }, roadmap: roadmapFor('alpha', { 62: depends }) } },
});

test('a near miss of needs: keeps an item from being ready, and check shows it (D-97-05)', () => {
  const spec = specFor62('Nothing.', objectiveMd({ raw: 'Needs:\n  - "beta:33"' }));
  assert.equal(itemIn(json(`status ${FILE}`, spec), 'alpha:62').state, 'unknown');
  assert.ok(run(`check ${FILE}`, spec).lines.includes(`  malformed_reference: alpha:62: needs: "Needs:": ${NOT_THE_KEY}`));
});

test('an indented needs: beside a good one keeps the item from being ready (D-97-05)', () => {
  const spec = specFor62('61.', objectiveMd({ needs: ['alpha:61'], raw: 'overrides:\n  needs: [beta:33]' }));
  assert.equal(itemIn(json(`status ${FILE}`, spec), 'alpha:62').state, 'unknown');
  assert.ok(run(`check ${FILE}`, spec).lines.includes(`  malformed_reference: alpha:62: needs: "needs: [beta:33]": ${NOT_THE_KEY}`));
});

test('a second "Depends on" label keeps an item from being ready, and check shows it (D-97-05)', () => {
  const spec = { members: { alpha: { files: deliveredFiles(61), roadmap: roadmapFor('alpha', { 62: '61.\n\n**Depends on:** beta 33' }) } } };
  const i = itemIn(json(`status ${FILE}`, spec), 'alpha:62');
  assert.deepEqual([i.state, i.unparsed], ['unknown', ['**Depends on:** beta 33']]);
  assert.ok(run(`check ${FILE}`, spec).lines.includes('  unparsed: alpha:62: "Depends on" text not read (proposed): "**Depends on:** beta 33", only the first **Depends on:** of a section is read'));
});

// ─── 10. a depends_on: key that is not read (quick 59) ───────────────────────

describe('an OBJECTIVE.md with depends_on: and no needs:', () => {
  const yaml = 'name: small\nmembers:\n  alpha:\n    repo: example-org/alpha\n    objectives: [61, 62]\n';
  const spec = (objective) => ({
    members: { alpha: { roadmap: roadmapFor('alpha', { 61: 'Nothing.' }), files: objectiveFilesOf(61, { 'OBJECTIVE.md': objective }) } },
  });
  const files = { yaml, plan: null };
  const TEXT = 'depends_on: "[49, 50]" is not read, write needs: instead';

  for (const [form, raw] of [['a flow list', 'depends_on: [49, 50]'], ['a block list', 'depends_on:\n  - 49\n  - "50"']]) {
    test(`gets one notice in check and keeps the exit code, with ${form}`, () => {
      const r = run(`check ${FILE}`, spec(objectiveMd({ raw })), files);
      assert.equal(r.code, 0, r.stdout);
      assert.deepEqual(group(r.lines, 'NOTICES'), [`  ignored_depends_on: alpha:61: ${TEXT}`]);
      assert.equal(r.lines[r.lines.length - 2], '0 problems, 1 notice');
      const report = json(`check ${FILE}`, spec(objectiveMd({ raw })), files);
      assert.deepEqual([report.ok, report.findings.map((f) => [f.code, f.severity, f.item])], [true, [['ignored_depends_on', 'notice', 'alpha:61']]]);
    });
  }

  test('keeps a ready item ready, and shows the line beside it in status, in text and in --json', () => {
    const with_ = spec(objectiveMd({ raw: 'depends_on: Objective 50' }));
    const r = run(`status ${FILE}`, with_, files);
    assert.equal(r.code, 0);
    assert.deepEqual(group(r.lines, 'READY'), ['  alpha:61  Item 61', '    depends_on: "Objective 50" is not read, write needs: instead']);
    const report = json(`status ${FILE}`, with_, files);
    assert.deepEqual([itemIn(report, 'alpha:61').state, itemIn(report, 'alpha:61').ignored_depends_on], ['ready', 'Objective 50']);
    assert.equal(itemIn(report, 'alpha:62').ignored_depends_on, null);
    assert.deepEqual(report.counts, json(`status ${FILE}`, spec(objectiveMd()), files).counts);
  });

  test('shows the line beside a done item as well', () => {
    const files61 = deliveredFiles(61, { more: { 'OBJECTIVE.md': objectiveMd({ raw: 'depends_on: [50]' }) } });
    const delivered = { members: { alpha: { roadmap: roadmapFor('alpha', { 61: 'Nothing.' }), files: files61 } } };
    const r = run(`status ${FILE}`, delivered, files);
    assert.deepEqual(group(r.lines, 'DONE'), ['  alpha:61  Item 61', '    depends_on: "[50]" is not read, write needs: instead']);
  });

  for (const [what, objective] of [
    ['needs: is there', objectiveMd({ needs: [], raw: 'depends_on: [49]' })],
    ['the value is empty', objectiveMd({ raw: 'depends_on:' })],
    ['the value is []', objectiveMd({ raw: 'depends_on: []' })],
    ['the value is none', objectiveMd({ raw: 'depends_on: none' })],
  ]) {
    test(`says nothing when ${what}`, () => {
      assert.ok(!run(`check ${FILE}`, spec(objective), files).stdout.includes('depends_on'));
      assert.ok(!run(`status ${FILE}`, spec(objective), files).stdout.includes('depends_on'));
    });
  }
});
