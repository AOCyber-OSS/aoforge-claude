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

// ─── Task 2: text builders, canonical shapes, fake home and sessions ────────

const fx = require('./__fixtures__/resource-fixtures.cjs');

test('6. sysctlText() equals the six lines measured on 2026-12-28', () => {
  assert.equal(
    fx.sysctlText(),
    '34359738368\n' +
      '10\n' +
      '40\n' +
      '2\n' +
      'total = 13312.00M  used = 12013.06M  free = 1298.94M  (encrypted)\n' +
      '{ 5.75 7.41 8.06 }\n',
  );
  assert.deepEqual(fx.SYSCTL_ARGV, [
    '-n', 'hw.memsize', 'hw.ncpu', 'kern.memorystatus_level', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage', 'vm.loadavg',
  ]);
  const critical = fx.sysctlText({ pressure: 4, levelPct: 8, swapUsedMiB: 512, swapTotalMiB: 1024 });
  assert.match(critical, /^34359738368\n10\n8\n4\ntotal = 1024\.00M {2}used = 512\.00M {2}free = 512\.00M {2}\(encrypted\)\n/);
});

test('7. psText and dockerPsText round-trip through their separators', () => {
  const rows = [
    { pid: 2304, ppid: 94489, rssKiB: 812336 },
    { pid: 1, ppid: 0, rssKiB: 12 },
    { pid: 94489, ppid: 1, rssKiB: 4096 },
  ];
  const text = fx.psText(rows);
  assert.equal(text, ' 2304 94489 812336\n    1     0     12\n94489     1   4096\n');
  const parsed = text.trim().split('\n').map((l) => {
    const [pid, ppid, rssKiB] = l.trim().split(/\s+/).map(Number);
    return { pid, ppid, rssKiB };
  });
  assert.deepEqual(parsed, rows);
  assert.deepEqual(fx.PS_TREE_ARGV, ['-axo', 'pid=,ppid=,rss=']);

  const containers = [
    { id: 'c0ffee01', name: 'pg-a', image: 'pgvector/pgvector:pg17', status: 'Up 2 hours', session: fx.SESSION_A.id },
    { id: 'c0ffee02', name: 'redis', image: 'redis:7', status: 'Exited (0) 3 days ago', session: '' },
  ];
  const ps = fx.dockerPsText(containers);
  // Split on newlines without trimming: an empty session label is a trailing empty field.
  const back = ps.split('\n').filter(Boolean).map((l) => {
    const [id, name, image, status, session] = l.split('\t');
    return { id, name, image, status, session };
  });
  assert.deepEqual(back, containers);
  assert.deepEqual(fx.DOCKER_PS_ARGV, [
    'ps', '--no-trunc', '--format', '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Label "aoforge.session"}}',
  ]);
  assert.deepEqual(fx.DOCKER_DF_ARGV, ['system', 'df', '--format', '{{json .}}']);
  const df = fx.dockerSystemDfText([{ Type: 'Images', TotalCount: '12', Active: '3', Size: '9.1GB', Reclaimable: '6GB (65%)' }]);
  assert.deepEqual(JSON.parse(df.trim()), { Type: 'Images', TotalCount: '12', Active: '3', Size: '9.1GB', Reclaimable: '6GB (65%)' });
  assert.equal(fx.duText([{ kib: 1024, path: '/w/a' }, { kib: 7, path: '/w/b' }]), '1024\t/w/a\n7\t/w/b\n');
});

test('8. procFiles produce Linux-format meminfo, loadavg and PSI lines', (t) => {
  const files = fx.procFiles({ memTotalKiB: 32768000, memAvailableKiB: 12000000, psiSomeAvg60: 12.5 });
  assert.match(files.meminfo, /^MemTotal: {7}32768000 kB$/m);
  assert.match(files.meminfo, /^MemAvailable: {3}12000000 kB$/m);
  assert.match(files.meminfo, /^SwapTotal: +\d+ kB$/m);
  assert.match(files.meminfo, /^SwapFree: +\d+ kB$/m);
  assert.match(files.loadavg, /^\d+\.\d\d \d+\.\d\d \d+\.\d\d \d+\/\d+ \d+\n$/);
  assert.match(files['pressure/memory'], /^some avg10=0\.00 avg60=12\.50 avg300=0\.00 total=0$/m);
  const root = tempDir(t);
  fx.writeProcRoot(root, files);
  assert.equal(fs.readFileSync(path.join(root, 'pressure', 'memory'), 'utf-8'), files['pressure/memory']);
  assert.equal(fs.readFileSync(path.join(root, 'meminfo'), 'utf-8'), files.meminfo);
});

test('9. reading() defaults to the 2026-12-28 machine and deep-merges overrides', () => {
  const r = fx.reading();
  assert.equal(r.schema, 1);
  assert.equal(r.kind, 'light');
  assert.equal(r.memory.total_bytes, 34359738368);
  assert.equal(r.memory.available_pct, 40);
  assert.equal(r.memory.pressure, 'warn');
  assert.equal(r.cpu.count, 10);
  assert.equal(r.cpu.load15, 8.06);
  assert.equal(r.swap.total_bytes, 13312 * 1048576);
  assert.equal(r.swap.used_bytes, Math.round(12013.06 * 1048576));
  assert.deepEqual(r.docker.containers, []);
  assert.deepEqual(r.slots, { heavy: [], light: [], held_rss_bytes: 0 });
  assert.deepEqual(r.queue, { heavy: 0, light: 0 });
  assert.deepEqual(r.errors, []);
  const c = fx.reading({ memory: { pressure: 'critical' } });
  assert.equal(c.memory.pressure, 'critical');
  assert.equal(c.memory.total_bytes, 34359738368, 'siblings survive the merge');
  assert.equal(fx.reading().memory.pressure, 'warn', 'defaults are not mutated');
  const h = fx.holder({ pid: 42, session_id: fx.SESSION_B.id });
  assert.equal(h.pid, 42);
  assert.equal(h.session_id, fx.SESSION_B.id);
  assert.equal(fx.jobRecord().label, 'go test');
  assert.equal(fx.jobRecord({ exit: 3 }).exit, 3);
  const cap = fx.capacityFile({ limits: { heavy_slots: 3 } });
  assert.equal(cap.limits.heavy_slots, 3);
  assert.equal(cap.limits.light_slots, 1);
  assert.equal(cap.limits.admit_bytes['*heavy'], 5368709120);
});

test('10. writeSlotDir writes the old script\'s owner line, pid as the second field', (t) => {
  const home = fx.makeResourceHome();
  t.after(home.cleanup);
  fx.writeSlotDir(home.heavyDir, 1, { pid: 66802, cwd: '/Users/x/wt', command: 'go -C /Users/x/wt test -p 1 ./internal/...' });
  const owner = fs.readFileSync(path.join(home.heavyDir, 'slot1', 'owner'), 'utf-8');
  assert.equal(owner, 'pid 66802 12:30 /Users/x/wt :: go -C /Users/x/wt test -p 1 ./internal/...\n');
  assert.equal(owner.split(/\s+/)[1], '66802');
  assert.equal(fs.existsSync(path.join(home.heavyDir, 'slot1', 'meta.json')), false);
  fx.writeSlotDir(home.heavyDir, 2, { pid: 1, emptyOwner: true });
  assert.equal(fs.readFileSync(path.join(home.heavyDir, 'slot2', 'owner'), 'utf-8'), '');
  fx.writeSlotDir(home.lightDir, 1, { pid: 7, meta: { label: 'go test', session_id: fx.SESSION_A.id } });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home.lightDir, 'slot1', 'meta.json'), 'utf-8')), {
    label: 'go test',
    session_id: fx.SESSION_A.id,
  });
  const q = fx.writeQueueEntry(home.stateDir, 'heavy', { pid: 99, session_id: fx.SESSION_B.id, label: 'npm test', since: 1000, reason: 'no free slot' });
  assert.equal(q, path.join(home.stateDir, 'queue', 'heavy', '99.json'));
  assert.equal(JSON.parse(fs.readFileSync(q, 'utf-8')).session_id, fx.SESSION_B.id);
});

test('11. makeResourceHome builds every directory under a temp root; cleanup removes it', () => {
  const before = process.env.HOME;
  const home = fx.makeResourceHome();
  try {
    assert.ok(home.home.startsWith(fs.realpathSync(os.tmpdir())) || home.home.startsWith(os.tmpdir()));
    assert.notEqual(home.home, os.homedir());
    for (const d of [
      home.heavyDir,
      home.lightDir,
      home.stateDir,
      path.join(home.stateDir, 'history'),
      path.join(home.stateDir, 'queue', 'heavy'),
      path.join(home.stateDir, 'queue', 'light'),
      path.join(home.stateDir, 'agents'),
    ]) {
      assert.ok(fs.statSync(d).isDirectory(), d);
    }
    assert.equal(home.heavyDir, path.join(home.home, '.cache', 'heavy-slots'));
    assert.equal(home.lightDir, path.join(home.home, '.cache', 'heavy-light-slots'));
    assert.equal(home.stateDir, path.join(home.home, '.claude', 'aoforge', 'state', 'resources'));
  } finally {
    home.cleanup();
  }
  assert.equal(fs.existsSync(home.home), false);
  assert.equal(process.env.HOME, before);
});

test('12. isolation fixture: two distinct live sessions and a provably dead pid', () => {
  assert.notEqual(fx.SESSION_A.id, fx.SESSION_B.id);
  assert.notEqual(fx.SESSION_A.claudePid, fx.SESSION_B.claudePid);
  assert.doesNotThrow(() => process.kill(fx.SESSION_A.claudePid, 0));
  assert.doesNotThrow(() => process.kill(fx.SESSION_B.claudePid, 0));
  const dead = fx.deadPid();
  assert.ok(Number.isInteger(dead) && dead > 0);
  assert.throws(() => process.kill(dead, 0), { code: 'ESRCH' });
});

// ─── Task 3: hook payload and transcript builders ───────────────────────────

const hfx = require('../../../hooks/__fixtures__/resource-hook-fixtures.js');

test('13. bashPayload omits timeout, background and agent fields unless given', () => {
  const p = hfx.bashPayload({ command: 'go test ./...' });
  assert.equal(p.hook_event_name, 'PreToolUse');
  assert.equal(p.tool_name, 'Bash');
  assert.equal(p.session_id, fx.SESSION_A.id);
  assert.equal(p.permission_mode, 'auto');
  assert.equal(p.cwd, '/tmp/wt');
  assert.equal(p.tool_use_id, 'toolu_test_1');
  assert.deepEqual(p.tool_input, { command: 'go test ./...', description: 'test' });
  assert.equal('timeout' in p.tool_input, false);
  assert.equal('run_in_background' in p.tool_input, false);
  assert.equal('agent_id' in p, false);
  assert.equal('agent_type' in p, false);
  const q = hfx.bashPayload({ command: 'npm test', timeout: 300000, runInBackground: true, agentId: 'ag1', sessionId: fx.SESSION_B.id });
  assert.equal(q.tool_input.timeout, 300000);
  assert.equal(q.tool_input.run_in_background, true);
  assert.equal(q.agent_id, 'ag1');
  assert.equal(q.agent_type, 'general-purpose');
  assert.equal(q.session_id, fx.SESSION_B.id);
  assert.equal(hfx.bashPayload({ command: 'tail -f x', toolName: 'Monitor' }).tool_name, 'Monitor');

  const a = hfx.agentPayload({ sessionId: fx.SESSION_A.id });
  assert.equal(a.tool_name, 'Agent');
  assert.deepEqual(a.tool_input, { prompt: 'p', description: 'd', subagent_type: 'general-purpose' });
  assert.equal(a.tool_use_id, 'toolu_agent_1');
  const post = hfx.postAgentPayload({ sessionId: fx.SESSION_A.id });
  assert.equal(post.hook_event_name, 'PostToolUse');
  assert.deepEqual(post.tool_response, { status: 'async_launched', agentId: 'a1' });
  assert.deepEqual(hfx.postAgentPayload({ status: 'completed' }).tool_response, { status: 'completed', agentId: 'a1', content: [] });
  const start = hfx.subagentStartPayload({ sessionId: fx.SESSION_B.id, agentId: 'b1', agentType: 'aoforge:executor' });
  assert.equal(start.hook_event_name, 'SubagentStart');
  assert.equal(start.agent_id, 'b1');
  assert.equal(start.agent_type, 'aoforge:executor');
  const stop = hfx.subagentStopPayload({ sessionId: fx.SESSION_A.id, agentId: 'a1' });
  assert.equal(stop.hook_event_name, 'SubagentStop');
  assert.equal(stop.last_assistant_message, '');
  assert.equal(stop.stop_hook_active, false);
  assert.deepEqual(stop.background_tasks, []);
  assert.match(stop.agent_transcript_path, /agent-a1\.jsonl$/);
});

test('14. stopPayload omits background_tasks when the registry is unreachable', () => {
  const none = hfx.stopPayload({});
  assert.equal(none.hook_event_name, 'Stop');
  assert.equal('background_tasks' in none, false);
  const tasks = [{ id: 't1', type: 'subagent', status: 'running' }];
  assert.deepEqual(hfx.stopPayload({ backgroundTasks: tasks, sessionId: fx.SESSION_B.id }).background_tasks, tasks);
  assert.equal(hfx.stopPayload({ sessionId: fx.SESSION_B.id }).session_id, fx.SESSION_B.id);
});

test('15. writeTranscriptLayout ages agent transcripts and marks finished only where asked', (t) => {
  const projects = tempDir(t);
  const transcript = hfx.writeTranscriptLayout(projects, fx.SESSION_A.id, [
    { id: 'old', mtimeMsAgo: 200 * 60 * 1000, finished: false },
    { id: 'done', mtimeMsAgo: 0, finished: true },
  ]);
  assert.equal(transcript, path.join(projects, `${fx.SESSION_A.id}.jsonl`));
  assert.ok(fs.existsSync(transcript));
  const sub = path.join(projects, fx.SESSION_A.id, 'subagents');
  const ageMin = (Date.now() - fs.statSync(path.join(sub, 'agent-old.jsonl')).mtimeMs) / 60000;
  assert.ok(ageMin > 199 && ageMin < 201, `age ${ageMin}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sub, 'agent-old.meta.json'), 'utf-8')), { agentType: 'general-purpose' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sub, 'agent-done.meta.json'), 'utf-8')), {
    agentType: 'general-purpose',
    finished: true,
  });
  // Another session's layout lives beside it and never mixes.
  hfx.writeTranscriptLayout(projects, fx.SESSION_B.id, [{ id: 'b1', mtimeMsAgo: 0, finished: false }]);
  assert.deepEqual(fs.readdirSync(sub).sort(), ['agent-done.jsonl', 'agent-done.meta.json', 'agent-old.jsonl', 'agent-old.meta.json']);
});
