'use strict';

/**
 * Heavy-command classifier (TRD 93-03). One test per CASES entry, plus the cases that need extra assertions.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { CASES } = require('../__fixtures__/heavy-command-cases.cjs');
const cc = require('./classify-command.cjs');

const PLACEHOLDER = () => '<P> ';
const REAL_PREFIX = (job) => `node ~/.claude/aoforge/bin/aof-slot.cjs --kind ${job.kind} --wait 100 -- `;

function expectedJobs(c) {
  return c.jobs.map((j) => {
    const at = c.command.indexOf(j.at);
    assert.ok(at >= 0, `case ${c.name}: "${j.at}" not in the command`);
    const out = { label: j.label, kind: j.kind, at, creates_containers: j.creates_containers };
    if (j.replace) {
      const start = c.command.indexOf(j.replace);
      out.replace = { start, end: start + j.replace.length };
    }
    return out;
  });
}

function actualJobs(res) {
  return res.jobs.map((j) => {
    const out = { label: j.label, kind: j.kind, at: j.at, creates_containers: j.creates_containers };
    if (j.replace) out.replace = { start: j.replace.start, end: j.replace.end };
    return out;
  });
}

for (const c of CASES) {
  test(`case ${c.name}`, () => {
    const res = cc.classifyCommand(c.command, c.toolName ? { toolName: c.toolName } : undefined);
    assert.deepEqual(actualJobs(res), expectedJobs(c));
    if (c.notes.length === 0) {
      assert.deepEqual(res.notes, [], `no notes expected, got ${JSON.stringify(res.notes)}`);
    } else {
      for (const n of c.notes) assert.ok(res.notes.some((x) => x.text.includes(n)), `note "${n}" missing from ${JSON.stringify(res.notes)}`);
    }
    assert.equal(res.escaped, c.escaped === true);
    if (c.rewritten !== undefined) assert.equal(cc.applyRewrites(c.command, res.jobs, PLACEHOLDER), c.rewritten);
  });
}

test('the heavy table is frozen and classifyArgv reads argv, not text', () => {
  assert.ok(Object.isFrozen(cc.HEAVY_TABLE));
  assert.deepEqual(cc.classifyArgv(['go', 'test', './...']), { label: 'go test', kind: 'heavy', creates_containers: true });
  assert.deepEqual(cc.classifyArgv(['/usr/local/go/bin/go', 'build', './...']), { label: 'go build', kind: 'heavy', creates_containers: false });
  assert.equal(cc.classifyArgv(['go', 'test', '-count', '3', './pkg']).kind, 'light');
  assert.equal(cc.classifyArgv(['go', 'test', '-count', '4', './pkg']).kind, 'heavy');
  assert.equal(cc.classifyArgv(['go', 'test', '-bench', '.', './pkg']).kind, 'heavy');
  assert.equal(cc.classifyArgv(['go', 'test', '-timeout', '5m', '-p', '1', './pkg']).kind, 'light');
  assert.equal(cc.classifyArgv(['go', 'test', './pkg/...']).kind, 'heavy');
  assert.equal(cc.classifyArgv(['flutter', 'test', '-j', '1', 'test/a_test.dart', 'test/b_test.dart']).kind, 'light');
  assert.equal(cc.classifyArgv(['flutter', 'test', 'test/a_test.dart', 'test/b_test.dart', 'test/c_test.dart']).kind, 'heavy');
  assert.equal(cc.classifyArgv(['flutter', 'test', 'test/widgets/']).kind, 'heavy');
  assert.deepEqual(cc.classifyArgv(['flutter', 'pub', 'run', 'build_runner', 'build']), {
    label: 'flutter build_runner',
    kind: 'heavy',
    creates_containers: false,
  });
  assert.equal(cc.classifyArgv(['dart', 'test', 'test/x_test.dart']).kind, 'light');
  assert.equal(cc.classifyArgv(['dart', 'run', 'build_runner', 'build']).label, 'dart build_runner');
  assert.equal(cc.classifyArgv(['docker', '--context', 'desktop-linux', 'build', '.']).label, 'docker build');
  assert.equal(cc.classifyArgv(['docker', 'image', 'build', '.']).label, 'docker image build');
  assert.equal(cc.classifyArgv(['docker', 'compose', 'build']).label, 'docker compose build');
  assert.equal(cc.classifyArgv(['docker', 'compose', '-p', 'x', 'up', '--wait']).label, 'docker compose up');
  assert.equal(cc.classifyArgv(['docker-compose', 'up', '--detach']).label, 'docker-compose up');
  assert.equal(cc.classifyArgv(['docker-compose', 'up']), null);
  assert.equal(cc.classifyArgv(['npm', 'run-script', 'test']).label, 'npm test');
  assert.equal(cc.classifyArgv(['npm', '--prefix', '/x', 'test']).label, 'npm test');
  assert.equal(cc.classifyArgv(['yarn', 'run', 'test']).label, 'yarn test');
  assert.equal(cc.classifyArgv(['swift', 'test']).label, 'swift test');
  for (const none of [['go', 'run', '.'], ['go', 'mod', 'tidy'], ['go', 'generate'], ['npm', 'start'], ['npm', 'install'], ['docker', 'ps'], ['flutter', 'run'], ['xcodebuild'], ['cargo', 'build']]) {
    assert.equal(cc.classifyArgv(none), null, none.join(' '));
  }
});

test('extra: redirects, find -exec, quoted heavy words and nested shells', () => {
  const find = cc.classifyCommand("find . -name '*_test.go' -execdir go test \\;");
  assert.equal(find.jobs.length, 1);
  assert.equal(find.jobs[0].at, 0);
  assert.equal(find.jobs[0].kind, 'heavy');
  const redirect = cc.classifyCommand('go test ./pkg > out.log 2>&1');
  assert.equal(redirect.jobs[0].kind, 'light', 'redirect words are not packages');
  const quoted = cc.classifyCommand('"go" test ./...');
  assert.equal(quoted.jobs.length, 1, 'a quoted literal command word is still the command');
  const doas = cc.classifyCommand('doas flutter build ios');
  assert.deepEqual(doas.jobs, []);
  assert.ok(doas.notes.some((n) => n.label === 'flutter build' && n.text.includes('under doas')));
  const evalCase = cc.classifyCommand("eval 'go test ./...'");
  assert.deepEqual(evalCase.jobs, []);
  assert.ok(evalCase.notes.some((n) => n.text.includes('under eval')));
  const comment = cc.classifyCommand('ls # go test ./...');
  assert.deepEqual(comment.jobs, []);
  const lc = cc.classifyCommand("zsh -lc 'cd x && npm test'");
  assert.deepEqual(lc.jobs.map((j) => [j.at, j.label]), [[0, 'npm test']]);
  const subshell = cc.classifyCommand('(cd x && go vet ./...)');
  assert.deepEqual(subshell.jobs.map((j) => j.label), ['go vet']);
  const amp = cc.classifyCommand('go test ./a & go test ./b');
  assert.equal(amp.jobs.length, 1);
  assert.ok(amp.notes.some((n) => n.text.includes('runs alongside')));
  const noteLabels = cc.classifyCommand("echo 'x", { toolName: 'Bash' }).notes.map((n) => n.label);
  assert.deepEqual(noteLabels, [null]);
  assert.deepEqual(cc.classifyCommand('go test', { toolName: 'Monitor' }).notes.map((n) => n.label), [null]);
});

test('18. applyRewrites on case 7 inserts the prefix before the go word only', () => {
  const command = 'cd /tmp/wt && go test ./... 2>&1 | tail -40';
  const { jobs } = cc.classifyCommand(command);
  assert.equal(cc.applyRewrites(command, jobs, PLACEHOLDER), 'cd /tmp/wt && <P> go test ./... 2>&1 | tail -40');
  assert.equal(cc.applyRewrites(command, [], PLACEHOLDER), command, 'no jobs: unchanged');
});

test('19. applyRewrites with two jobs keeps both offsets valid (descending order)', () => {
  const command = 'go build ./... && go test ./...';
  const { jobs } = cc.classifyCommand(command);
  const out = cc.applyRewrites(command, jobs, (j) => `<${j.label}> `);
  assert.equal(out, '<go build> go build ./... && <go test> go test ./...');
  const mixed = 'heavy go vet ./... ; go test ./x';
  const r = cc.classifyCommand(mixed);
  assert.equal(cc.applyRewrites(mixed, r.jobs, PLACEHOLDER), '<P> go vet ./... ; <P> go test ./x');
});

test('20. idempotence: every rewritten case, rewritten with the real prefix, classifies to no jobs', () => {
  let rewrote = 0;
  for (const c of CASES) {
    const res = cc.classifyCommand(c.command, c.toolName ? { toolName: c.toolName } : undefined);
    if (!res.jobs.length) continue;
    rewrote++;
    const once = cc.applyRewrites(c.command, res.jobs, REAL_PREFIX);
    const again = cc.classifyCommand(once);
    // An already-limited runner holds its pipeline's slot, so a second heavy command beside it stays a note.
    assert.deepEqual(again.jobs, [], `${c.name}: ${once}`);
  }
  assert.ok(rewrote >= 25, `only ${rewrote} cases rewrote`);
});

test('95-07 1. stripProgramPrefixes skips leading assignments, env with its options and assignments, nice, nohup, timeout and stdbuf', () => {
  assert.deepEqual(cc.stripProgramPrefixes(['env', 'TMPDIR=/private/tmp/aof-83-19-WRUtUo/83-20/tmp', 'npm', 'test']), ['npm', 'test']);
  assert.deepEqual(cc.stripProgramPrefixes(['timeout', '600', 'nice', '-n', '5', 'go', 'test']), ['go', 'test']);
  assert.deepEqual(cc.stripProgramPrefixes(['A=1', 'nohup', 'stdbuf', '-o', 'L', 'env', '-i', 'B=2', 'make', 'daemon']), ['make', 'daemon']);
  assert.deepEqual(cc.stripProgramPrefixes(['go', 'test']), ['go', 'test']);
  assert.deepEqual(cc.classifyArgv(['env', 'TMPDIR=/x', 'go', 'test', './...']), { label: 'go test', kind: 'heavy', creates_containers: true });
});
