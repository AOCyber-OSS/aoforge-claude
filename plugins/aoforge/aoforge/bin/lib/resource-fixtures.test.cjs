'use strict';

/**
 * Self-test of the objective 93/94 resource fixtures (TRD 93-01): the scenario-driven fakes and PATH
 * shims, the text builders, the canonical shapes, the fake home, the two sessions and the hook payload
 * builders. Nothing here reaches a real system tool, the real home or launchd.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const shims = require('./__fixtures__/resource-shims.cjs');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-shim-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ─── Task 1: scenario, fakeExec and PATH shims ──────────────────────────────

test('1. fakeExec answers an exact argv, then the longest matching prefix, then the catch-all', () => {
  const scenario = shims.makeScenario({
    docker: [
      { argv: ['ps', '-q'], stdout: 'exact\n' },
      { argv: ['ps'], prefix: true, stdout: 'short prefix\n' },
      { argv: ['ps', '--no-trunc'], prefix: true, stdout: 'long prefix\n' },
      { argv: null, stdout: 'catch-all\n' },
    ],
  });
  const exec = shims.fakeExec(scenario);
  assert.equal(exec('docker', ['ps', '-q']).stdout, 'exact\n');
  assert.equal(exec('/usr/local/bin/docker', ['ps', '--no-trunc', '--format', 'x']).stdout, 'long prefix\n');
  assert.equal(exec('docker', ['ps', '-a']).stdout, 'short prefix\n');
  assert.equal(exec('docker', ['info']).stdout, 'catch-all\n');
  const first = exec('docker', ['ps', '-q']);
  assert.equal(first.status, 0);
  assert.equal(first.timedOut, false);
  assert.deepEqual(exec.calls[1], { tool: 'docker', argv: ['ps', '--no-trunc', '--format', 'x'] });
  assert.equal(exec.calls.length, 5);
});

test('2. fakeExec with no matching entry fails loudly with status 1 and a no-match message', () => {
  const exec = shims.fakeExec(shims.makeScenario({ sysctl: [{ argv: ['-n', 'hw.ncpu'], stdout: '10\n' }] }));
  const res = exec('sysctl', ['-n', 'hw.memsize']);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /^\[resource-shim\] no match: sysctl -n hw\.memsize/);
  const unknown = exec('vm_stat', []);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /^\[resource-shim\] no match: vm_stat/);
});

test('3. fakeExec reports a timeout at once when delay_ms exceeds opts.timeout', () => {
  const exec = shims.fakeExec(shims.makeScenario({ docker: [{ argv: ['ps', '-q'], delay_ms: 5000 }] }));
  const started = Date.now();
  const res = exec('docker', ['ps', '-q'], { timeout: 100 });
  assert.ok(Date.now() - started < 100, 'the fake never sleeps');
  assert.equal(res.timedOut, true);
  assert.equal(res.status, null);
  // Without a timeout the entry answers (still without sleeping).
  assert.equal(exec('docker', ['ps', '-q']).status, 0);
});

test('4. an installed sysctl shim prints the scenario stdout, exits 0 and logs its argv', (t) => {
  const dir = tempDir(t);
  const shim = shims.installResourceShims({
    dir,
    scenario: shims.makeScenario({ sysctl: [{ argv: ['-n', 'hw.ncpu'], stdout: '10\n' }] }),
  });
  const res = spawnSync('sysctl', ['-n', 'hw.ncpu'], { env: shim.env(), encoding: 'utf-8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '10\n');
  assert.deepEqual(shim.calls('sysctl'), [['-n', 'hw.ncpu']]);
  assert.equal(fs.statSync(path.join(shim.binDir, 'sysctl')).mode & 0o777, 0o755);
});

test('5. a shim fails loudly on an unknown argv and its PATH never reaches /usr/bin', (t) => {
  const dir = tempDir(t);
  const shim = shims.installResourceShims({
    dir,
    scenario: shims.makeScenario({ docker: [{ argv: ['ps', '-q'], stdout: '' }] }),
  });
  const env = shim.env({ EXTRA: '1' });
  const res = spawnSync('docker', ['system', 'df'], { env, encoding: 'utf-8' });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\[resource-shim\] no match/);
  assert.equal(env.EXTRA, '1');
  assert.equal(env.HOME, dir);
  const entries = env.PATH.split(':');
  assert.equal(entries[0], shim.binDir);
  // Only the shim dir and the running node's own dir: nothing else a real tool could be found in.
  assert.deepEqual(entries, [shim.binDir, path.dirname(process.execPath)]);
  if (path.dirname(process.execPath) !== '/usr/bin') assert.ok(!entries.includes('/usr/bin'), env.PATH);
});

test('5b. the fake-job shim honours --print, --exit and --touch and logs the env it received', (t) => {
  const dir = tempDir(t);
  const shim = shims.installResourceShims({ dir, scenario: shims.makeScenario({}) });
  const touched = path.join(dir, 'touched');
  const res = spawnSync('fake-job', ['--touch', touched, '--print', 'hi', '--exit', '3', '--raw', '--help'], {
    env: shim.env({ AOFORGE_SLOT: 'heavy:1', CLAUDE_CODE_SESSION_ID: 'sess-x' }),
    encoding: 'utf-8',
  });
  assert.equal(res.status, 3);
  assert.equal(res.stdout, 'hi\n');
  assert.ok(fs.existsSync(touched));
  const [call] = shim.records('fake-job');
  assert.deepEqual(call.argv, ['--touch', touched, '--print', 'hi', '--exit', '3', '--raw', '--help']);
  assert.equal(call.env.AOFORGE_SLOT, 'heavy:1');
  assert.equal(call.env.CLAUDE_CODE_SESSION_ID, 'sess-x');
  assert.equal(call.env.DOCKER_HOST, null);
  assert.equal(typeof call.started_at, 'number');
});
