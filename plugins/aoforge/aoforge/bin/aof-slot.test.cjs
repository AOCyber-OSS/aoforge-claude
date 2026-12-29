'use strict';

/**
 * bin/aof-slot.cjs (TRD 93-05): real runner processes against a fake HOME, with only the 93-01 PATH shims
 * (fake-job, sysctl, ps) on PATH. Never the real ~/.cache/heavy-slots.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const fx = require('./lib/__fixtures__/resource-fixtures.cjs');
const { installResourceShims, makeScenario } = require('./lib/__fixtures__/resource-shims.cjs');

const AOF_SLOT = path.join(__dirname, 'aof-slot.cjs');

function setup(t, capacityLimits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-slot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const shim = installResourceShims({
    dir: path.join(dir, 'shims'),
    scenario: makeScenario({
      sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }],
      ps: [{ argv: fx.PS_TREE_ARGV, stdout: fx.psText([{ pid: 1, ppid: 0, rssKiB: 1 }]) }],
    }),
  });
  if (capacityLimits) {
    const stateDir = path.join(home, '.claude', 'aoforge', 'state', 'resources');
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(stateDir, 'capacity.json'),
      JSON.stringify(fx.capacityFile({ checked_at: new Date().toISOString(), limits: { ...capacityLimits, admit_bytes: { '*heavy': 1, '*light': 1 } } })),
    );
  }
  // AOFORGE_RESOURCES_NO_REFRESH: a real runner must not start a detached capacity check from a test (TRD 93-08).
  return { dir, home, shim, env: (extra = {}) => shim.env({ HOME: home, AOFORGE_RESOURCES_NO_REFRESH: '1', ...extra }) };
}

function waitFor(cond, ms) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - started > ms) return reject(new Error('condition not met in time'));
      setTimeout(tick, 25);
    };
    tick();
  });
}

function exited(child) {
  return new Promise((resolve) => {
    let stderr = '';
    let stdout = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.on('data', (d) => { stdout += d; });
    child.on('close', (code, signal) => resolve({ code, signal, stderr, stdout }));
  });
}

test('21. light lane, usage errors, and argv after -- passed through untouched', (t) => {
  const s = setup(t);
  const ok = spawnSync(process.execPath, [AOF_SLOT, '--kind', 'light', '--wait', '5', '--', 'fake-job', '--print', 'hi'], {
    cwd: s.home,
    env: s.env({ CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id }),
    encoding: 'utf-8',
    timeout: 30000,
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, 'hi\n');
  assert.equal(s.shim.records('fake-job')[0].env.AOFORGE_SLOT, 'light:1');
  assert.ok(fs.existsSync(path.join(s.home, '.cache', 'heavy-light-slots')));
  assert.deepEqual(fs.readdirSync(path.join(s.home, '.cache', 'heavy-light-slots')), [], 'released');

  for (const argv of [['--bogus', '--', 'x'], ['--kind', 'heavy'], ['--kind', 'medium', '--', 'x'], ['--wait', 'soon', '--', 'x'], ['--kind', 'heavy', '--']]) {
    const bad = spawnSync(process.execPath, [AOF_SLOT, ...argv], { cwd: s.home, env: s.env(), encoding: 'utf-8' });
    assert.equal(bad.status, 2, argv.join(' '));
    assert.match(bad.stderr, /usage: aof-slot\.cjs \[--kind heavy\|light\] \[--wait <s>\] \[--agent <id>\] -- <command\.\.\.>/);
  }

  const carried = spawnSync(process.execPath, [AOF_SLOT, '--', 'fake-job', '--raw', '--help', '--cwd', '/x', '--'], {
    cwd: s.home,
    env: s.env(),
    encoding: 'utf-8',
  });
  assert.equal(carried.status, 0, carried.stderr);
  assert.deepEqual(s.shim.records('fake-job').pop().argv, ['--raw', '--help', '--cwd', '/x', '--']);
});

test('22. two runners with heavy 1: the second starts only after the first ends and says who it waits for', async (t) => {
  const s = setup(t, { heavy_slots: 1, light_slots: 1, agents_per_session: 1 });
  const aStart = path.join(s.dir, 'a-start');
  const bStart = path.join(s.dir, 'b-start');
  const a = spawn(process.execPath, [AOF_SLOT, '--wait', '30', '--', 'fake-job', '--touch', aStart, '--ms', '1500'], {
    cwd: s.home,
    env: s.env({ CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id }),
  });
  const aDone = exited(a);
  await waitFor(() => fs.existsSync(aStart), 15000);
  const b = spawn(process.execPath, [AOF_SLOT, '--wait', '30', '--', 'fake-job', '--touch', bStart], {
    cwd: s.home,
    env: s.env({ CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id }),
  });
  const [ra, rb] = await Promise.all([aDone, exited(b)]);
  assert.equal(ra.code, 0, ra.stderr);
  assert.equal(rb.code, 0, rb.stderr);
  const recs = s.shim.records('fake-job');
  const recA = recs.find((r) => r.argv.includes(aStart));
  const recB = recs.find((r) => r.argv.includes(bStart));
  assert.ok(recB.started_at >= recA.ended_at, `B started ${recB.started_at}, A ended ${recA.ended_at}`);
  assert.match(rb.stderr, /\[aoforge\] waiting for a heavy slot: slots: 1\/1 held by slot1 session aaaaaaaa fake-job --touch/);
  assert.match(rb.stderr, /\[aoforge\] got heavy slot 1 after \d+m\d\ds/);
  assert.equal(ra.stderr, '', 'A never waited, so it printed nothing');
  assert.deepEqual(fs.readdirSync(path.join(s.home, '.cache', 'heavy-slots')), []);
  const jobsFile = fs.readdirSync(path.join(s.home, '.claude', 'aoforge', 'state', 'resources', 'history')).find((n) => n.startsWith('jobs-'));
  const lines = fs.readFileSync(path.join(s.home, '.claude', 'aoforge', 'state', 'resources', 'history', jobsFile), 'utf-8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines.map((l) => l.session_id).sort(), [fx.SESSION_A.id, fx.SESSION_B.id].sort());
  assert.ok(lines.find((l) => l.session_id === fx.SESSION_B.id).waited_ms > 0);
});

test('20b. a real runner process forwards SIGTERM to its job, releases the slot and exits 143', async (t) => {
  const s = setup(t);
  const started = path.join(s.dir, 'started');
  const r = spawn(process.execPath, [AOF_SLOT, '--', 'fake-job', '--touch', started, '--ms', '20000'], { cwd: s.home, env: s.env() });
  const done = exited(r);
  await waitFor(() => fs.existsSync(started), 15000);
  r.kill('SIGTERM');
  const res = await done;
  assert.equal(res.code, 143, res.stderr);
  assert.deepEqual(fs.readdirSync(path.join(s.home, '.cache', 'heavy-slots')), []);
});

test('95-04 8. --status prints every slot owner line, heavy then light, in slot-number order; an empty owner prints empty', (t) => {
  const s = setup(t);
  const heavy = path.join(s.home, '.cache', 'heavy-slots');
  const light = path.join(s.home, '.cache', 'heavy-light-slots');
  fx.writeSlotDir(heavy, 10, { pid: 4244, hhmm: '09:10', cwd: '/tmp/wt3', command: 'go vet ./...' });
  fx.writeSlotDir(heavy, 1, { pid: 4242, hhmm: '08:55', cwd: '/tmp/wt', command: 'go test ./...' });
  fx.writeSlotDir(heavy, 2, { pid: 4243, hhmm: '09:01', cwd: '/tmp/wt2', command: 'npm test' });
  fx.writeSlotDir(light, 1, { pid: 1, emptyOwner: true });
  const r = spawnSync(process.execPath, [AOF_SLOT, '--status'], { cwd: s.home, env: s.env(), encoding: 'utf-8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      'heavy slot1: pid 4242 08:55 /tmp/wt :: go test ./...',
      'heavy slot2: pid 4243 09:01 /tmp/wt2 :: npm test',
      'heavy slot10: pid 4244 09:10 /tmp/wt3 :: go vet ./...',
      'light slot1: ',
      '',
    ].join('\n'),
  );
  assert.equal(r.stderr, '');
});
