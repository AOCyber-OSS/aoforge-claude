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
    assert.ok(home.home.startsWith(fx.tmpBase() + path.sep), home.home);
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

// ─── TRD 95-01 Task 1: process trees, CPU times, lsof, Claude session files, /private/tmp homes ───

test('F1. psCpuText right-aligns each column and ends with a newline; cpuTime gives the real macOS and Linux shapes', () => {
  const text = fx.psCpuText([
    { pid: 1063, ppid: 1, etime: '29-23:27:04', time: '683:43.10' },
    { pid: 531, ppid: 1, etime: '29-23:27:24', time: '10:08.90' },
  ]);
  assert.equal(text, '1063 1 29-23:27:04 683:43.10\n 531 1 29-23:27:24  10:08.90\n');
  assert.equal(fx.cpuTime(0.07), '0:00.07');
  assert.equal(fx.cpuTime(54589.57), '909:49.57');
  assert.equal(fx.cpuTime(62, 'linux'), '00:01:02');
});

test('F2. elapsed gives the real etime shapes; processTree puts children under the root; STALLED_BUILD_RUNNER is the 12-29 shape', () => {
  assert.equal(fx.elapsed(2590024), '29-23:27:04');
  assert.equal(fx.elapsed(3660), '01:01:00');
  assert.equal(fx.elapsed(312), '05:12');
  const rows = fx.processTree({
    root: { pid: 500, elapsedS: 3660, cpuS: 12 },
    children: [{ pid: 501, elapsedS: 600, cpuS: 0.5 }, { pid: 502, ppid: 501, elapsedS: 60, cpuS: 0.07 }],
  });
  assert.deepEqual(rows, [
    { pid: 500, ppid: 1, etime: '01:01:00', time: '0:12.00' },
    { pid: 501, ppid: 500, etime: '10:00', time: '0:00.50' },
    { pid: 502, ppid: 501, etime: '01:00', time: '0:00.07' },
  ]);
  assert.equal(fx.processTree({ root: { pid: 9, elapsedS: 62, cpuS: 62 }, platform: 'linux' })[0].time, '00:01:02');
  const stalled = fx.STALLED_BUILD_RUNNER;
  assert.equal(stalled.length, 3);
  assert.deepEqual(stalled.map((r) => [r.pid, r.ppid]), [[4242, 1], [4243, 4242], [4250, 4243]]);
  const cpu = stalled.reduce((sum, r) => sum + Number(r.time.split(':')[1]), 0);
  assert.equal(Math.round(cpu * 100) / 100, 0.1);
  assert.ok(Object.isFrozen(stalled));
});

test('F3. writeClaudeSession writes <home>/.claude/sessions/<pid>.json with the 2.1.348 field names inside the temp home', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const file = fx.writeClaudeSession(h.home, { pid: 7001, sessionId: fx.SESSION_B.id, cwd: '/tmp/wt-b' });
  assert.equal(file, path.join(h.home, '.claude', 'sessions', '7001.json'));
  const body = JSON.parse(fs.readFileSync(file, 'utf-8'));
  assert.deepEqual(Object.keys(body), ['pid', 'sessionId', 'cwd', 'name', 'startedAt', 'status']);
  assert.equal(body.pid, 7001);
  assert.equal(body.sessionId, fx.SESSION_B.id);
  assert.equal(body.cwd, '/tmp/wt-b');
  assert.equal(body.name, 'test session');
  const extra = JSON.parse(fs.readFileSync(fx.writeClaudeSession(h.home, { pid: 7002, sessionId: 'x', fields: { pid: 9999 } }), 'utf-8'));
  assert.equal(extra.pid, 9999, 'fields override, so a test can write a reused-pid file');
  assert.ok(file.startsWith(h.home));
});

test('F4. lsofText emits p, f and n lines in order for two pids', () => {
  const text = fx.lsofText([
    { pid: 70932, fd: 1, name: '/private/tmp/t/out.log' },
    { pid: 70932, fd: 2, name: '/private/tmp/t/out.log' },
    { pid: 70940, fd: 1, name: 'pipe' },
  ]);
  assert.equal(text, 'p70932\nf1\nn/private/tmp/t/out.log\nf2\nn/private/tmp/t/out.log\np70940\nf1\nnpipe\n');
  assert.equal(fx.lsofText([]), '');
});

test('F5. makeResourceHome builds under /private/tmp on darwin (os.tmpdir() elsewhere), never under the real home', () => {
  const h = fx.makeResourceHome();
  try {
    const base = fx.tmpBase();
    if (process.platform === 'darwin' && fs.existsSync('/private/tmp')) assert.ok(base.startsWith('/private/tmp'), base);
    else assert.equal(base, os.tmpdir());
    assert.ok(h.home.startsWith(base + path.sep + 'aof-res-'), h.home);
    assert.equal(fs.realpathSync(h.home), h.home, 'no symlink in the path, so paths compare equal');
    assert.ok(!h.home.startsWith(os.homedir() + path.sep));
  } finally {
    h.cleanup();
  }
});

test('F6. makeScenario accepts lsof; an unmatched lsof call fails loudly; the PATH shim set includes lsof', (t) => {
  const scenario = shims.makeScenario({ lsof: [{ argv: ['-a', '-b', '-w', '-p'], prefix: true, stdout: 'p1\n' }] });
  const exec = shims.fakeExec(scenario);
  assert.equal(exec('lsof', ['-a', '-b', '-w', '-p', '1', '-d', '1,2', '-Fpfn']).stdout, 'p1\n');
  const miss = shims.fakeExec(shims.makeScenario({ lsof: [] }))('lsof', ['-p', '9']);
  assert.equal(miss.status, 1);
  assert.match(miss.stderr, /\[resource-shim\] no match: lsof -p 9/);
  assert.ok(shims.TOOLS.includes('lsof'));
  const dir = tempDir(t);
  const installed = shims.installResourceShims({ dir, scenario: shims.makeScenario({ lsof: [{ argv: null, stdout: 'p2\n' }] }) });
  const res = spawnSync(path.join(installed.binDir, 'lsof'), ['-p', '2'], { encoding: 'utf-8', env: installed.env() });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, 'p2\n');
});

// ─── TRD 95-02 Task 1: plugin meta, CPU scenarios and the real-exec guard ───

test('95-02 F1. pluginMeta equals the meta.json claimSlot writes, plus child_pid and progress when given', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const slots = require('./resources/slots.cjs');
  const { resourcePaths } = require('./resources/paths.cjs');
  const at = Date.parse('2026-12-29T14:47:00.000Z');
  const claimed = slots.claimSlot({
    kind: 'heavy',
    count: 1,
    pid: 5000,
    cwd: '/tmp/wt-b',
    command: 'go test ./...',
    meta: { session_id: fx.SESSION_B.id, claude_pid: 7002, label: 'go test' },
    paths: resourcePaths({ home: h.home }),
    now: () => at,
  });
  const written = JSON.parse(fs.readFileSync(path.join(claimed.dir, 'meta.json'), 'utf-8'));
  const same = { pid: 5000, session_id: fx.SESSION_B.id, claude_pid: 7002, started_at: new Date(at).toISOString(), cwd: '/tmp/wt-b' };
  assert.deepEqual(fx.pluginMeta(same), written);
  const more = fx.pluginMeta({ ...same, child_pid: 5001, progress: { sampled_at: at } });
  assert.equal(more.child_pid, 5001);
  assert.deepEqual(more.progress, { sampled_at: at });
  assert.deepEqual(Object.keys(fx.pluginMeta(same)), Object.keys(written), 'no extra keys unless given');
});

test('95-02 F2. cpuScenario answers ps (CPU and RSS argv) and lsof; lsofCode 1 makes lsof exit 1; quietCpuScenario is empty', () => {
  const trees = [{ root: { pid: 4242, elapsedS: 3660, cpuS: 0.01 }, children: [{ pid: 4250, elapsedS: 3540, cpuS: 0.07 }] }];
  const exec = fx.fakeExec(fx.cpuScenario({ trees, lsof: [{ pid: 4250, fd: 1, name: '/private/tmp/x.log' }] }));
  assert.equal(exec('ps', ['-axo', 'pid=,ppid=,etime=,time=']).stdout, fx.psCpuText(fx.processTree(trees[0])));
  assert.equal(
    exec('ps', fx.PS_TREE_ARGV.slice()).stdout,
    fx.psText([{ pid: 4242, ppid: 1, rssKiB: 102400 }, { pid: 4250, ppid: 4242, rssKiB: 102400 }]),
  );
  const lsof = exec('lsof', ['-a', '-b', '-w', '-p', '4242,4250', '-d', '1,2', '-Fpfn']);
  assert.equal(lsof.status, 0);
  assert.equal(lsof.stdout, 'p4250\nf1\nn/private/tmp/x.log\n');
  const failing = fx.fakeExec(fx.cpuScenario({ trees, lsof: null, lsofCode: 1 }));
  assert.equal(failing('lsof', ['-a', '-b', '-w', '-p', '4242']).status, 1);
  const quiet = fx.fakeExec(fx.quietCpuScenario());
  assert.equal(quiet('ps', ['-axo', 'pid=,ppid=,etime=,time=']).stdout, '');
  assert.equal(quiet('ps', fx.PS_TREE_ARGV.slice()).stdout, '');
  assert.equal(quiet('lsof', ['-a', '-b', '-w', '-p', '1']).status, 1);
});

test('95-02 F3. forbidRealExec: observe with no exec reaches the recorder and returns an error, never throws; reset, restore', (t) => {
  const probe = require('./resources/probe.cjs');
  const stuck = require('./resources/stuck.cjs');
  const real = probe.realExec;
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const guard = fx.forbidRealExec();
  try {
    const holder = fx.holder({ pid: 4242, plugin: false, session_id: null, owner_line: 'pid 4242 13:46 /tmp/wt-b :: npm test' });
    let res;
    assert.doesNotThrow(() => {
      res = stuck.observe({ home: h.home, env: {}, now: () => Date.parse('2026-12-29T14:47:00.000Z'), holders: [holder], platform: 'darwin' });
    });
    assert.deepEqual(guard.calls, [{ cmd: 'ps', args: ['-axo', 'pid=,ppid=,etime=,time='] }]);
    assert.match(res.error, /real exec called in a test: ps/);
    assert.equal(res.holders[0].stuck, null);
    assert.throws(() => probe.realExec('ls', []), /real exec called in a test: ls/);
    guard.reset();
    assert.deepEqual(guard.calls, []);
  } finally {
    guard.restore();
  }
  assert.equal(probe.realExec, real, 'restore puts the real exec back');
});

test('95-02 F4. every test file that reaches observe takes the guard and ends with "no test in this file called the real exec"', () => {
  for (const rel of ['resources/runner.test.cjs', 'resources/slots-view.test.cjs', 'resources/resources-cli.test.cjs', 'resources/stuck.test.cjs']) {
    const src = fs.readFileSync(path.join(__dirname, rel), 'utf-8');
    assert.match(src, /^const realExecGuard = fx\.forbidRealExec\(\);$/m, `${rel} takes the guard at the top`);
    const titles = [...src.matchAll(/^test\('([^']+)'/gm)].map((m) => m[1]);
    assert.equal(titles[titles.length - 1], 'no test in this file called the real exec', `${rel} ends with the guard case`);
  }
});

test('95-03 F1. scriptedClock runs actions[1] during the first sleep, before the second poll, and advances by the slept ms', async () => {
  const seen = [];
  const c = fx.scriptedClock({
    start: 1000,
    actions: {
      1: () => seen.push(['action 1', c.now(), c.polls]),
      3: () => seen.push(['action 3', c.now(), c.polls]),
    },
  });
  assert.equal(c.now(), 1000);
  assert.equal(c.polls, 0);
  await c.sleep(2000);
  assert.deepEqual(seen, [['action 1', 1000, 1]], 'the action runs at the sleep, before the clock moves');
  assert.equal(c.now(), 3000);
  await c.sleep(2000);
  assert.equal(c.polls, 2);
  assert.equal(c.now(), 5000);
  await c.sleep(500);
  assert.deepEqual(seen[1], ['action 3', 5000, 3]);
  assert.equal(c.now(), 5500);
});

test('95-04 F1. REPO_SLOT_RUNNER and REPO_HEAVY_SHIM are absolute repo paths; shimRun runs with the temp HOME, never the real one', (t) => {
  const repoBin = path.resolve(__dirname, '..');
  assert.equal(fx.REPO_SLOT_RUNNER, path.join(repoBin, 'aof-slot.cjs'));
  assert.equal(fx.REPO_HEAVY_SHIM, path.join(repoBin, 'heavy'));
  assert.ok(path.isAbsolute(fx.REPO_SLOT_RUNNER) && fs.existsSync(fx.REPO_SLOT_RUNNER));
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = fx.shimRun({ home: h.home, args: ['--status'] });
  assert.equal(r.env.HOME, h.home);
  assert.notEqual(r.env.HOME, os.homedir());
  assert.equal(r.env.AOFORGE_SLOT_RUNNER, fx.REPO_SLOT_RUNNER);
  const parts = r.env.PATH.split(path.delimiter);
  assert.deepEqual(parts, [r.shims.binDir, path.dirname(process.execPath)], 'no system dirs unless asked');
  assert.ok(r.shims.binDir.startsWith(h.home + path.sep), 'the PATH shims live in the temp home');
  const sys = fx.shimRun({ home: h.home, args: ['--status'], withSystemPath: true, env: { AOFORGE_SLOT_RUNNER: '/nonexistent' } });
  assert.deepEqual(sys.env.PATH.split(path.delimiter).slice(-2), ['/bin', '/usr/bin']);
  assert.equal(sys.env.AOFORGE_SLOT_RUNNER, '/nonexistent');
});

test('95-04 F2. freshCapacity writes a capacity file readCapacity reads as fresh, with the given limits', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.freshCapacity(h.home, { heavy_slots: 1 });
  const rc = require('./resources/capacity.cjs').readCapacity({ home: h.home });
  assert.equal(rc.stale, false);
  assert.equal(rc.missing, false);
  assert.equal(rc.limits.heavy_slots, 1);
  assert.equal(rc.limits.light_slots, 1);
});

test('95-05 F1. OLD_HEAVY_SCRIPT is the 2026-12-29 old script: 1251 bytes, the recorded sha256, ending with "$@"', () => {
  const buf = Buffer.from(fx.OLD_HEAVY_SCRIPT, 'utf-8');
  assert.equal(buf.length, 1251);
  assert.equal(require('crypto').createHash('sha256').update(buf).digest('hex'), '51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb');
  assert.ok(fx.OLD_HEAVY_SCRIPT.endsWith('"$@"\n'));
});

test('95-05 F2. installOldHeavy writes <home>/.local/bin/heavy with mode 755 inside the temp home', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const file = fx.installOldHeavy(h.home);
  assert.equal(file, path.join(h.home, '.local', 'bin', 'heavy'));
  assert.ok(file.startsWith(fx.tmpBase() + path.sep));
  assert.equal(fs.statSync(file).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(file, 'utf-8'), fx.OLD_HEAVY_SCRIPT);
  const other = fx.installOldHeavy(h.home, { text: 'echo hi\n', mode: 0o700 });
  assert.equal(fs.readFileSync(other, 'utf-8'), 'echo hi\n');
  assert.equal(fs.statSync(other).mode & 0o777, 0o700);
});

test('95-06 F1. vmStatText() is the 12-29 vm_stat output: the page-size header, then 53-column lines ending in "."', () => {
  const text = fx.vmStatText();
  assert.ok(text.startsWith('Mach Virtual Memory Statistics: (page size of 16384 bytes)\n'));
  assert.match(text, /^Swapouts: +190277902\.$/m);
  assert.match(text, /^Pages free: +5108\.$/m);
  assert.match(text, /^Swapins: +181003761\.$/m);
  for (const line of text.trimEnd().split('\n').slice(1)) assert.equal(line.length, 53, line);
  assert.match(fx.vmStatText({ pageSize: 4096, swapouts: 7 }), /^Mach Virtual Memory Statistics: \(page size of 4096 bytes\)\n[\s\S]*^Swapouts: +7\.$/m);
});

test('95-06 F2. procFiles().vmstat has pswpin 1200 and pswpout 3400 lines', () => {
  const { vmstat } = fx.procFiles();
  assert.match(vmstat, /^pswpin 1200$/m);
  assert.match(vmstat, /^pswpout 3400$/m);
  assert.match(fx.procFiles({ pswpout: 99 }).vmstat, /^pswpout 99$/m);
});

test('95-06 F3. STICKY_SWAP_READING is the 14:47 reading: warn at 43% free, swap 15619850240 of 17179869184, load15 4.52, heavy 2 waiting', () => {
  const r = fx.STICKY_SWAP_READING;
  assert.equal(r.at, '2026-12-29T14:47:30.000Z');
  assert.deepEqual(r.memory, { total_bytes: 34359738368, available_bytes: 14774687498, available_pct: 43, pressure: 'warn' });
  assert.deepEqual([r.swap.total_bytes, r.swap.used_bytes, r.swap.swapouts_bytes], [17179869184, 15619850240, 190277902 * 16384]);
  assert.deepEqual([r.cpu.count, r.cpu.load1, r.cpu.load5, r.cpu.load15], [10, 3.18, 3.5, 4.52]);
  assert.equal(r.slots.held_rss_bytes, 409026560);
  assert.deepEqual(r.queue, { heavy: 2, light: 0 });
  assert.deepEqual(fx.STICKY_STATS.byKind, { heavy: { n: 12, p90_rss: 3518152704 }, light: { n: 30, p90_rss: 1161428992 } });
});

test('96-01 F1. machineReading builds memory, cpu, swap and slots from literal sizes; the three machine readings are frozen', () => {
  const GIB = 1073741824;
  const r = fx.machineReading({ totalGib: 32, freePct: 70, cpus: 10 });
  assert.deepEqual(r.memory, { total_bytes: 34359738368, available_bytes: 24051816858, available_pct: 70, pressure: 'normal' });
  assert.deepEqual(r.cpu, { count: 10, load1: 1, load5: 1, load15: 2 });
  assert.deepEqual(r.swap, { total_bytes: 8 * GIB, used_bytes: 2 * GIB });
  assert.deepEqual(r.slots, { heavy: [], light: [], held_rss_bytes: 0 });
  assert.equal(r.at, '2026-12-28T12:00:00.000Z');
  assert.equal(r.schema, 1);
  const busy = fx.machineReading({
    totalGib: 16,
    freePct: 25,
    cpus: 4,
    heldGib: 3,
    holders: [fx.holder()],
    pressure: 'warn',
    load: [5, 6, 7],
    at: '2026-12-29T09:00:00.000Z',
    swap: { total_bytes: GIB, used_bytes: 0 },
  });
  assert.equal(busy.memory.available_bytes, 4 * GIB);
  assert.equal(busy.memory.pressure, 'warn');
  assert.deepEqual(busy.cpu, { count: 4, load1: 5, load5: 6, load15: 7 });
  assert.equal(busy.slots.held_rss_bytes, 3 * GIB);
  assert.equal(busy.slots.heavy.length, 1);
  assert.deepEqual(busy.swap, { total_bytes: GIB, used_bytes: 0 });
  assert.equal(busy.at, '2026-12-29T09:00:00.000Z');

  const cases = [
    [fx.IDLE_32_READING, 32, 70, 10, 2],
    [fx.BIG_BOX_READING, 128, 80, 16, 4],
    [fx.SMALL_MAC_READING, 16, 60, 8, 2],
  ];
  for (const [rd, total, pct, cpus, load15] of cases) {
    assert.ok(Object.isFrozen(rd));
    assert.equal(rd.memory.total_bytes, total * GIB);
    assert.equal(rd.memory.available_pct, pct);
    assert.equal(rd.memory.pressure, 'normal');
    assert.deepEqual([rd.cpu.count, rd.cpu.load15], [cpus, load15]);
  }
});

test('96-02 F1. SAMPLE_TREE_A sums to 2678 MiB from the Claude pid (holder included); sample lines and registries are literal', (t) => {
  const probe = require('./resources/probe.cjs');
  const MIB = 1048576;
  assert.equal(probe.treeRss(fx.SAMPLE_TREE_A, fx.SESSION_A.claudePid), 2678 * MIB);
  assert.equal(probe.treeRss(fx.SAMPLE_TREE_A, 7101), 2078 * MIB, 'the slot holder and its job');
  assert.equal(probe.treeRss(fx.SAMPLE_TREE_A, 900), 5000 * MIB, 'an unrelated row is its own tree');
  assert.equal(probe.treeRss(fx.claudeTreePs({ claudePid: 4242 }), 4242), 450 * MIB);

  assert.deepEqual(fx.agentSample(), {
    schema: 1,
    at: '2026-12-28T12:40:00.000Z',
    event: 'stop',
    session_id: fx.SESSION_A.id,
    agent_id: 'a1',
    agent_type: 'general-purpose',
    claude_pid: fx.SESSION_A.claudePid,
    tree_rss_bytes: 1300 * MIB,
    excluded_rss_bytes: 0,
    running: 2,
    base_bytes: 500 * MIB,
    per_agent_bytes: 400 * MIB,
  });
  assert.deepEqual(fx.AGENT_SAMPLES_A, [317, 430, 563, 389, 625]);
  assert.deepEqual(fx.AGENT_SAMPLES_B, [702, 455, 288]);
  assert.ok(Object.isFrozen(fx.AGENT_SAMPLES_A) && Object.isFrozen(fx.AGENT_SAMPLES_B));
  const lines = fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B);
  assert.deepEqual(
    lines.map((l) => [l.session_id, l.claude_pid, l.event, l.per_agent_bytes, l.at]),
    [
      [fx.SESSION_B.id, fx.SESSION_B.claudePid, 'stop', 702 * MIB, '2026-12-28T12:40:00.000Z'],
      [fx.SESSION_B.id, fx.SESSION_B.claudePid, 'stop', 455 * MIB, '2026-12-28T12:41:00.000Z'],
      [fx.SESSION_B.id, fx.SESSION_B.claudePid, 'stop', 288 * MIB, '2026-12-28T12:42:00.000Z'],
    ],
  );

  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const reg = fx.agentRegistry({ sessionId: fx.SESSION_A.id, claude_pid: fx.SESSION_A.claudePid, rss_base: { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' } });
  assert.deepEqual(reg, {
    schema: 1,
    session_id: fx.SESSION_A.id,
    transcript_dir: null,
    agents: {},
    pending: [],
    claude_pid: fx.SESSION_A.claudePid,
    rss_base: { bytes: 500 * MIB, at: '2026-12-28T12:30:00.000Z' },
  });
  const file = fx.writeAgentRegistry(h.stateDir, reg);
  assert.equal(file, path.join(h.stateDir, 'agents', `${fx.SESSION_A.id}.json`));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf-8')), reg);
});

test('96-03 F1. sessionsWithAgents writes literal registries; SESSION_C; lockFile bytes; lockRaceScript names its paths; reading().agents', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const now = Date.parse('2026-12-28T12:30:00.000Z');
  assert.deepEqual(fx.SESSION_C, { id: 'cccccccc-0000-4000-8000-00000000000c' });
  assert.ok(Object.isFrozen(fx.SESSION_C));
  const { files } = fx.sessionsWithAgents(h.stateDir, [{ sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3, pending: 1, stale: 2 }], { now });
  const reg = JSON.parse(fs.readFileSync(files[fx.SESSION_B.id], 'utf-8'));
  assert.equal(files[fx.SESSION_B.id], path.join(h.stateDir, 'agents', `${fx.SESSION_B.id}.json`));
  assert.equal(reg.claude_pid, fx.SESSION_B.claudePid);
  assert.equal(Object.keys(reg.agents).length, 5);
  const starts = Object.values(reg.agents).map((a) => a.started_at).sort();
  assert.deepEqual(starts, ['2026-12-27T11:30:00.000Z', '2026-12-27T11:30:00.000Z', '2026-12-28T12:25:00.000Z', '2026-12-28T12:25:00.000Z', '2026-12-28T12:25:00.000Z']);
  assert.deepEqual(reg.pending.map((p) => p.at), ['2026-12-28T12:29:30.000Z']);

  const lock = path.join(h.stateDir, 'agents', 'machine.lock');
  const bytes = fx.lockFile(lock, { pid: 4242, token: 'abcdef0123456789', at: '2026-12-28T12:30:00.000Z' });
  assert.equal(bytes, '{"pid":4242,"token":"abcdef0123456789","at":"2026-12-28T12:30:00.000Z"}');
  assert.equal(fs.readFileSync(lock, 'utf-8'), bytes);

  const src = fx.lockRaceScript({ lockFile: lock, logFile: '/private/tmp/x.log' });
  assert.ok(src.includes(JSON.stringify(lock)) && src.includes(JSON.stringify('/private/tmp/x.log')));
  assert.ok(src.includes(JSON.stringify(path.join(__dirname, 'resources', 'owned-lock.cjs'))));
  assert.deepEqual(fx.reading().agents, { running: 0, by_session: {}, sessions: 0, dead: [] });
});

test('96-04 F1. machineCapacityFile is the 96 shape (agents_total, the share, agent_bytes, five reasons); capacityFile keeps the 3.4.0 shape; tightMachineScenario is 25% free', () => {
  const m = fx.machineCapacityFile();
  assert.equal(m.schema, 1);
  assert.deepEqual(
    { ...m.limits, admit_bytes: undefined },
    { heavy_slots: 2, light_slots: 2, agents_total: 8, agents_per_session: 8, agent_bytes: 1073741824, admit_bytes: undefined },
  );
  assert.equal(m.state, 'normal');
  assert.deepEqual(
    m.reasons.map((r) => r.split(' ')[0]),
    ['heavy_slots', 'light_slots', 'agents_total', 'agents_per_session', 'state'],
  );
  assert.equal(m.reasons[2], 'agents_total 8: free 9.0 GiB (budget 9.3 - 0.4 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running');
  assert.deepEqual(m.inputs.agents, { running: 0, by_session: {}, sessions: 0, dead: [] });
  assert.deepEqual(m.inputs.agent_cost, { bytes: 1073741824, source: 'default', n: 0, needed: 5 });
  assert.equal(fx.machineCapacityFile({ limits: { agents_total: 3 } }).limits.agents_total, 3);
  assert.equal('agents_total' in fx.capacityFile().limits, false, 'the 3.4.0 shape has no agents_total');
  const tight = hfx.tightMachineScenario();
  assert.equal(tight.tools.sysctl[0].stdout, fx.sysctlText({ levelPct: 25, pressure: 1, load: [1.0, 1.2, 1.5], swapUsedMiB: 2048 }));
  assert.equal(tight.tools.sysctl[0].stdout.split('\n')[2], '25');
});

test('96-05 F1. machineSeams answers sysctl, vm_stat, docker (down) and ps, recording each call; failingMachineSeams makes sysctl exit 1', () => {
  const m = fx.machineSeams({ levelPct: 25 });
  assert.equal(m.platform, 'darwin');
  assert.equal(m.cpus(), 10);
  assert.equal(m.procRoot, '/nonexistent-proc');
  const r = m.exec('sysctl', fx.SYSCTL_ARGV, {});
  assert.equal(r.status, 0);
  assert.equal(r.stdout, fx.sysctlText({ levelPct: 25, pressure: 1, load: [1.0, 1.2, 1.5], cpus: 10, swapUsedMiB: 2048 }));
  assert.equal(m.exec('vm_stat', [], {}).stdout, fx.vmStatText());
  assert.equal(m.exec('docker', ['ps'], {}).status, 1);
  assert.equal(m.exec('ps', ['-axo', 'pid=,ppid=,rss='], {}).stdout, '');
  assert.deepEqual(
    m.calls.map((c) => c.cmd),
    ['sysctl', 'vm_stat', 'docker', 'ps'],
  );
  assert.deepEqual(m.calls[0].args, fx.SYSCTL_ARGV);
  assert.equal(fx.machineSeams({ cpus: 4 }).cpus(), 4);
  const bad = fx.failingMachineSeams();
  assert.equal(bad.exec('sysctl', fx.SYSCTL_ARGV, {}).status, 1);
  assert.equal(bad.exec('vm_stat', [], {}).status, 0);
});

test('98-01 F1. writeWaiters writes literal queue entries; writeHolders writes slot owner and meta with the session id; aliveOnly answers only its pids', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const files = fx.writeWaiters(h.stateDir, 'heavy', [
    { pid: 7001, session_id: fx.SESSION_A.id, since: '2026-12-30T11:58:00.000Z' },
    { pid: 7002, session_id: fx.SESSION_B.id },
  ]);
  assert.deepEqual(files, [path.join(h.stateDir, 'queue', 'heavy', '7001.json'), path.join(h.stateDir, 'queue', 'heavy', '7002.json')]);
  assert.equal(
    fs.readFileSync(files[0], 'utf-8'),
    JSON.stringify({ pid: 7001, session_id: fx.SESSION_A.id, label: 'go test', since: '2026-12-30T11:58:00.000Z', reason: 'no free heavy slot' }) + '\n',
  );
  assert.equal(JSON.parse(fs.readFileSync(files[1], 'utf-8')).since, '2026-12-28T12:30:00.000Z', 'writeQueueEntry keeps its default since');
  assert.deepEqual(fs.readdirSync(path.join(h.stateDir, 'queue', 'light')), []);

  const slots = fx.writeHolders(h, 'heavy', [{ pid: 7101, session_id: fx.SESSION_A.id }]);
  assert.deepEqual(slots, [path.join(h.heavyDir, 'slot1')]);
  assert.equal(fs.readFileSync(path.join(h.heavyDir, 'slot1', 'owner'), 'utf-8'), 'pid 7101 12:30 /tmp/wt :: go test ./...\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.heavyDir, 'slot1', 'meta.json'), 'utf-8')), {
    schema: 1,
    pid: 7101,
    session_id: fx.SESSION_A.id,
    agent_id: null,
    claude_pid: null,
    kind: 'heavy',
    label: 'go test',
    started_at: '2026-12-30T12:00:00.000Z',
    admit_bytes: null,
    cwd: null,
    // TRD 100-02 (named expected change): claimSlot's meta, and so pluginMeta, gains these two, null unless asked.
    requested_kind: null,
    promoted: null,
  });
  fx.writeHolders(h, 'light', [{ pid: 7201, session_id: fx.SESSION_B.id }]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(h.lightDir, 'slot1', 'meta.json'), 'utf-8')).kind, 'light');
  assert.equal(JSON.parse(fs.readFileSync(path.join(h.lightDir, 'slot1', 'meta.json'), 'utf-8')).session_id, fx.SESSION_B.id);

  const alive = fx.aliveOnly([7001]);
  assert.equal(alive(7001), true);
  assert.equal(alive(7002), false);
});

test('98-01 F2. pulseSeams answers sysctl and vm_stat byte for byte, records cmd, args and timeout, advances now by stepMs; timeout, fail and an unexpected command', () => {
  const start = Date.parse('2026-12-30T12:00:00.000Z');
  const p = fx.pulseSeams({ stepMs: 400 });
  assert.equal(p.platform, 'darwin');
  assert.equal(p.cpus(), 10);
  assert.equal(p.procRoot, '/nonexistent-proc');
  assert.equal(p.now(), start);
  const s = p.exec('/usr/sbin/sysctl', fx.SYSCTL_ARGV, { timeout: 1000 });
  assert.equal(s.status, 0);
  assert.equal(s.stdout, fx.sysctlText({ levelPct: 70, pressure: 1, load: [1.0, 1.2, 1.5], cpus: 10, swapUsedMiB: 2048 }));
  assert.equal(p.now(), start + 400);
  const v = p.exec('vm_stat', [], { timeout: 1000 });
  assert.equal(v.status, 0);
  assert.equal(v.stdout, fx.vmStatText({ swapouts: 190277902 }));
  assert.equal(p.now(), start + 800);
  assert.deepEqual(p.calls, [
    { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
    { cmd: 'vm_stat', args: [], timeout: 1000 },
  ]);
  assert.equal(fx.pulseSeams({ swapouts: 190408974 }).exec('vm_stat', [], {}).stdout, fx.vmStatText({ swapouts: 190408974 }));
  assert.equal(
    fx.pulseSeams({ pressure: 4, levelPct: 20, load: [12, 11, 10], cpus: 8 }).exec('sysctl', fx.SYSCTL_ARGV, {}).stdout,
    fx.sysctlText({ levelPct: 20, pressure: 4, load: [12, 11, 10], cpus: 8, swapUsedMiB: 2048 }),
  );

  const slow = fx.pulseSeams({ sysctl: 'timeout', vmStat: 'fail' });
  assert.deepEqual(slow.exec('sysctl', fx.SYSCTL_ARGV, { timeout: 1000 }), { status: null, stdout: '', stderr: '', timedOut: true });
  const failed = slow.exec('vm_stat', [], { timeout: 1000 });
  assert.equal(failed.status, 1);
  assert.equal(failed.timedOut, false);
  assert.equal(fx.pulseSeams({ start: 5000 }).now(), 5000);
  assert.throws(() => p.exec('docker', ['ps'], { timeout: 3000 }), /^Error: unexpected command in a pulse: docker$/);
  assert.equal(p.calls.length, 3, 'the refused command is still recorded');
});

test('98-01 F3. signalsCapacityFile is a schema-1 record whose reading is ageSec old, heavy 2, swap rate null unless given', () => {
  const now = Date.parse('2026-12-30T12:00:00.000Z');
  const r = fx.signalsCapacityFile({ now, ageSec: 40 });
  assert.equal(r.schema, 1);
  assert.equal(r.checked_at, '2026-12-30T11:59:20.000Z');
  assert.equal(r.reading_at, '2026-12-30T11:59:20.000Z');
  assert.equal(r.reading.at, '2026-12-30T11:59:20.000Z');
  assert.deepEqual(r.limits, {
    heavy_slots: 2,
    light_slots: 1,
    agents_per_session: 1,
    admit_bytes: { '*heavy': 5368709120, '*light': 2684354560 },
  });
  assert.equal('agents_total' in r.limits, false);
  assert.deepEqual(r.reading.memory, { total_bytes: 32 * fx.GIB, available_bytes: Math.round((32 * fx.GIB * 70) / 100), available_pct: 70, pressure: 'normal' });
  assert.deepEqual(r.reading.cpu, { count: 10, load1: 2, load5: 1, load15: 2 });
  assert.equal(r.reading.swap.swapouts_bytes, 190277902 * 16384);
  assert.deepEqual(r.reading.queue, { heavy: 0, light: 0 });
  assert.deepEqual(r.inputs, { swap_rate: null, window_minutes: null });

  const busy = fx.signalsCapacityFile({
    now,
    ageSec: 180,
    heavySlots: 1,
    queue: { heavy: 3, light: 1 },
    pressure: 'critical',
    load1: 12,
    cpus: 8,
    swapoutsBytes: 190146830 * 16384,
    swapRateGibH: 2.1,
    windowMinutes: 60,
  });
  assert.equal(busy.reading.at, '2026-12-30T11:57:00.000Z');
  assert.equal(busy.limits.heavy_slots, 1);
  assert.deepEqual(busy.reading.queue, { heavy: 3, light: 1 });
  assert.equal(busy.reading.memory.pressure, 'critical');
  assert.deepEqual(busy.reading.cpu, { count: 8, load1: 12, load5: 1, load15: 2 });
  assert.equal(busy.reading.swap.swapouts_bytes, 190146830 * 16384);
  assert.deepEqual(busy.inputs, { swap_rate: 2.1 * fx.GIB, window_minutes: 60 });
});

// TRD 98-03 F5. The deriveLimits half of F5 ("it equals case 1's output") is in capacity.test.cjs case 1, beside the
// rule it checks; here the record's shape and literals.
test('98-03 F5. backpressureCapacityFile is the 98 shape: every key of the 96 record, inputs.backpressure and the reading', () => {
  const r = fx.backpressureCapacityFile();
  const m = fx.machineCapacityFile();
  assert.equal(r.schema, 1);
  for (const key of Object.keys(m)) assert.ok(key in r, `top level ${key}`);
  for (const key of Object.keys(m.limits)) assert.ok(key in r.limits, `limits ${key}`);
  for (const key of Object.keys(m.inputs)) assert.ok(key in r.inputs, `inputs ${key}`);
  assert.deepEqual(Object.keys(r).filter((k) => !(k in m)), ['reading']);
  assert.deepEqual(Object.keys(r.inputs).filter((k) => !(k in m.inputs)), ['backpressure']);
  assert.deepEqual([r.limits.agents_total, r.limits.agents_per_session, r.limits.heavy_slots, r.limits.light_slots], [1, 1, 2, 2]);
  assert.deepEqual(
    r.reasons.map((x) => x.split(' ')[0]),
    ['heavy_slots', 'light_slots', 'agents_total', 'agents_per_session', 'state'],
  );
  assert.deepEqual(r.reasons.slice(0, 2), m.reasons.slice(0, 2), 'the heavy and light reasons are the 96 ones');
  assert.equal(r.reasons[4], m.reasons[4]);
  const text =
    'heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); swap rate unknown (no reading 10 min to 3 h old); ' +
    'load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)';
  assert.equal(r.reasons[2], `agents_total 1: 0 running + 1 more (every signal clear: ${text})`);
  assert.equal(r.reasons[3], 'agents_per_session 1: share of 1 across 1 session(s) (at least 1)');
  assert.deepEqual(r.inputs.backpressure, {
    clear: true,
    room: 1,
    failed: [],
    signals: [
      { id: 'heavy_queue', ok: true, unknown: false, text: 'heavy queue 2 waiting for 2 slot(s) (0 held)', waiting: 2, slots: 2, held: 0 },
      { id: 'memory_pressure', ok: true, unknown: false, text: 'memory pressure warn (not critical)', pressure: 'warn' },
      { id: 'swap', ok: true, unknown: true, text: 'swap rate unknown (no reading 10 min to 3 h old)', rate: null, minutes: null, limit_gib_per_hour: 1 },
      { id: 'load', ok: true, unknown: false, text: 'load1 3.18 under 10 cpus', load1: 3.18, cpus: 10 },
    ],
    light: { waiting: 0, text: 'light queue 0 waiting (not a signal)' },
    text,
    failed_text: '',
  });
  assert.deepEqual(r.reading, JSON.parse(JSON.stringify(fx.STICKY_SWAP_READING)));
  assert.equal(r.reading_at, fx.STICKY_SWAP_READING.at);
  // A fresh object each call, and overrides merge in.
  r.inputs.backpressure.signals[0].waiting = 99;
  assert.equal(fx.backpressureCapacityFile().inputs.backpressure.signals[0].waiting, 2);
  assert.equal(fx.backpressureCapacityFile({ checked_at: '2026-12-30T12:00:00.000Z' }).checked_at, '2026-12-30T12:00:00.000Z');
  // The 96 shape is untouched.
  assert.equal(m.limits.agents_total, 8);
  assert.equal('backpressure' in m.inputs, false);
});

// ─── TRD 100-01: a machine that changes per poll, a pulse sequence and a pulse cache file ───

test('100-01 F1. machineSequence: a readMachine seam whose signals follow the states (the last repeats), null when not asked; it counts calls and throws on demand', () => {
  const seq = fx.machineSequence([{ load1: 32.1 }, { load1: 4 }]);
  const first = seq({ signals: true });
  assert.deepEqual(first.memory, { memory: { total_bytes: 32 * fx.GIB, available_bytes: 16 * fx.GIB, available_pct: null, pressure: 'normal' }, swap: null, cpu: {}, errors: [] });
  assert.equal(first.signals.clear, false);
  assert.deepEqual(first.signals.failed, ['load']);
  assert.equal(first.signals.failed_text, 'load1 32.10 at or above 10 cpus');
  assert.equal(first.signals.source_text, 'reading taken now in 0 ms');
  assert.deepEqual(
    first.signals.signals.map((s) => [s.id, s.ok, s.unknown]),
    [
      ['memory_pressure', true, false],
      ['swap', true, false],
      ['swap_free', true, false],
      ['load', false, false],
    ],
  );
  const second = seq({ signals: true });
  assert.equal(second.signals.clear, true);
  assert.equal(second.signals.failed_text, '');
  assert.equal(
    second.signals.text,
    'memory pressure normal; swap written out at 0.0 GiB/h over 62m, under 1 GiB/h; free swap 6.0 GiB, at or over the 3 GiB floor; load1 4.00 under 10 cpus',
  );
  assert.equal(seq({ signals: true }).signals.clear, true, 'the last state repeats');
  assert.equal(seq({ signals: false }).signals, null, 'not asked: no signals');
  assert.equal(seq.calls, 4);
  assert.equal(seq.signalCalls, 3);

  const busy = fx.machineSequence([{ load1: 3, pressure: 'critical', swapRateGibH: 2.1, minutes: 60, swapFreeGib: 1.6, swapTotalGib: 14, sourceText: 'reading at 12:00, 40 s old' }], { availGiB: 1 })({ signals: true });
  assert.equal(busy.memory.memory.available_bytes, 1 * fx.GIB);
  assert.equal(busy.memory.memory.pressure, 'critical');
  assert.deepEqual(busy.signals.failed, ['memory_pressure', 'swap', 'swap_free']);
  assert.equal(
    busy.signals.failed_text,
    'memory pressure critical; swap written out at 2.1 GiB/h over 60m (limit 1 GiB/h); free swap 1.6 GiB under the 3 GiB floor and swap is being written out',
  );
  assert.equal(busy.signals.source_text, 'reading at 12:00, 40 s old');
  const unknown = fx.machineSequence([{ load1: null, pressure: null, swapRateGibH: null, swapFreeGib: null }])({ signals: true });
  assert.equal(unknown.signals.clear, true);
  assert.equal(unknown.signals.text, 'memory pressure unknown; swap rate unknown (no reading 10 min to 3 h old); free swap unknown; load1 unknown');

  const boom = fx.machineSequence(['throw']);
  assert.throws(() => boom({ signals: true }), /^Error: machine read failed$/);
  assert.throws(() => boom({ signals: false }), /^Error: machine read failed$/);
  assert.equal(boom.calls, 2);
});

test('100-01 F2. pulseSequence: the i-th sysctl answer carries loads[i] as load1 (the last repeats); calls recorded with timeout 1000 through probe.readPulse', () => {
  const probe = require('./resources/probe.cjs');
  const p = fx.pulseSequence([30, 3]);
  assert.equal(p.platform, 'darwin');
  assert.equal(p.cpus(), 10);
  const a = probe.readPulse(p);
  const b = probe.readPulse(p);
  const c = probe.readPulse(p);
  assert.deepEqual([a.cpu.load1, b.cpu.load1, c.cpu.load1], [30, 3, 3]);
  assert.deepEqual([a.cpu.load5, a.cpu.load15], [1.2, 1.5], 'load5 and load15 as pulseSeams');
  assert.deepEqual(a.errors, []);
  assert.equal(a.memory.pressure, 'normal');
  assert.deepEqual(
    p.calls,
    [
      { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
      { cmd: 'vm_stat', args: [], timeout: 1000 },
      { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
      { cmd: 'vm_stat', args: [], timeout: 1000 },
      { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
      { cmd: 'vm_stat', args: [], timeout: 1000 },
    ],
  );
  assert.equal(
    fx.pulseSequence([12]).exec('sysctl', fx.SYSCTL_ARGV, {}).stdout,
    fx.sysctlText({ levelPct: 70, pressure: 1, load: [12, 1.2, 1.5], cpus: 10, swapUsedMiB: 2048 }),
  );
  assert.equal(fx.pulseSequence([12], { levelPct: 10 }).exec('sysctl', fx.SYSCTL_ARGV, {}).stdout, fx.sysctlText({ levelPct: 10, pressure: 1, load: [12, 1.2, 1.5], cpus: 10, swapUsedMiB: 2048 }));
  assert.throws(() => p.exec('docker', ['ps'], {}), /^Error: unexpected command in a pulse: docker$/);
});

test('100-01 F3. pulseCacheFile writes a calm <stateDir>/pulse.json ageSec before now, naming no session, job or pid', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const now = Date.parse('2026-12-30T12:00:00.000Z');
  const file = fx.pulseCacheFile(h, { now, ageSec: 40 });
  assert.equal(file, path.join(h.stateDir, 'pulse.json'));
  const c = JSON.parse(fs.readFileSync(file, 'utf-8'));
  assert.deepEqual(Object.keys(c), ['schema', 'at', 'took_ms', 'memory', 'swap', 'cpu', 'errors']);
  assert.equal(c.schema, 1);
  assert.equal(c.at, '2026-12-30T11:59:20.000Z');
  assert.equal(c.took_ms, 30);
  assert.deepEqual(c.memory, { total_bytes: 34359738368, available_bytes: 24051816858, available_pct: 70, pressure: 'normal' });
  assert.deepEqual(c.swap, { total_bytes: 13958643712, used_bytes: 2147483648, swapouts_bytes: 190277902 * 16384, swapins_bytes: 181003761 * 16384 });
  assert.deepEqual(c.cpu, { count: 10, load1: 1.2, load5: 1.2, load15: 1.5 });
  assert.deepEqual(c.errors, []);
  const text = fs.readFileSync(file, 'utf-8');
  for (const s of [fx.SESSION_A.id, fx.SESSION_B.id, 'session', 'label', 'pid']) assert.ok(!text.includes(s), `the cache names ${s}`);
  const busy = JSON.parse(fs.readFileSync(fx.pulseCacheFile(h, { now, load1: 30, pressure: 4, swapUsedMiB: 12288 }), 'utf-8'));
  assert.equal(busy.at, '2026-12-30T12:00:00.000Z');
  assert.equal(busy.cpu.load1, 30);
  assert.equal(busy.memory.pressure, 'critical');
  assert.equal(busy.swap.used_bytes, 12288 * fx.MIB);
});

// ─── TRD 100-02: light runs per label and a record that moves a label to heavy ───

test('100-02 F1. lightRuns gives one literal job record per GiB value, kind light, no requested_kind key unless given', () => {
  const runs = fx.lightRuns('go test', [1, 2, 6]);
  assert.equal(runs.length, 3);
  assert.deepEqual(runs.map((r) => [r.label, r.kind, r.peak_rss_bytes]), [
    ['go test', 'light', 1 * fx.GIB],
    ['go test', 'light', 2 * fx.GIB],
    ['go test', 'light', 6 * fx.GIB],
  ]);
  for (const r of runs) {
    assert.equal('requested_kind' in r, false);
    assert.equal(r.schema, 1);
    assert.equal(r.at, '2026-12-29T12:00:00.000Z');
    assert.equal(r.session_id, fx.SESSION_A.id);
  }
  const moved = fx.lightRuns('go test', [2.5], { requested_kind: 'light', kind: 'heavy', session_id: fx.SESSION_B.id, at: '2026-12-30T09:00:00.000Z' });
  assert.deepEqual([moved[0].kind, moved[0].requested_kind, moved[0].session_id, moved[0].at], ['heavy', 'light', fx.SESSION_B.id, '2026-12-30T09:00:00.000Z']);
  assert.equal(moved[0].peak_rss_bytes, Math.round(2.5 * fx.GIB));
});

test('100-02 F2. promotedCapacityFile is the signals record plus limits.light_to_heavy and inputs.light_budget, in literal bytes', () => {
  const now = Date.parse('2026-12-30T12:00:00.000Z');
  const r = fx.promotedCapacityFile({ now });
  assert.equal(r.schema, 1);
  assert.equal(r.checked_at, '2026-12-30T11:59:20.000Z');
  assert.deepEqual(r.limits.light_to_heavy, { 'go test': { p90_rss: Math.round(2.3 * fx.GIB), n: 178, budget_bytes: Math.round(2.1 * fx.GIB) } });
  assert.deepEqual(r.inputs.light_budget, { bytes: Math.round(2.1 * fx.GIB), job_mem_light: Math.round(2.1 * fx.GIB), default_bytes: Math.round(1.5 * fx.GIB) });
  assert.equal(r.limits.heavy_slots, 2);
  const two = fx.promotedCapacityFile({ now, labels: { 'go test': { p90Gib: 2.26, n: 178 }, 'flutter test': { p90Gib: 2.14, n: 102 } }, budgetGib: 2.08 });
  assert.deepEqual(Object.keys(two.limits.light_to_heavy), ['go test', 'flutter test']);
  assert.equal(two.limits.light_to_heavy['flutter test'].budget_bytes, Math.round(2.08 * fx.GIB));
});

test('100-03 F1. dockerJobPsText, dockerStatsText and containersMeta give the literal docker lines and the slot meta value', () => {
  assert.equal(fx.dockerJobPsText([{ id: 'c1', createdAt: '2026-12-28 12:30:05 +0000 UTC', session: '' }]), 'c1\t2026-12-28 12:30:05 +0000 UTC\t\n');
  assert.equal(
    fx.dockerJobPsText([
      { id: 'c1', createdAt: '2026-12-28 12:30:05 +0000 UTC' },
      { id: 'c2', createdAt: '2026-12-30 17:08:12 -0500 EST', session: fx.SESSION_B.id },
    ]),
    `c1\t2026-12-28 12:30:05 +0000 UTC\t\nc2\t2026-12-30 17:08:12 -0500 EST\t${fx.SESSION_B.id}\n`,
  );
  assert.equal(fx.dockerStatsText([{ id: 'c1', mem: '1.5GiB / 7.6GiB' }]), 'c1\t1.5GiB / 7.6GiB\n');
  const sampledAt = Date.parse('2026-12-28T12:31:00.000Z');
  assert.deepEqual(fx.containersMeta({ items: [{ id: 'c1', gib: 1.5 }], sampledAt }), {
    count: 1,
    bytes: 1.5 * fx.GIB,
    items: [{ id: 'c1', bytes: 1.5 * fx.GIB }],
    sampled_at: sampledAt,
  });
  assert.deepEqual(fx.DOCKER_JOB_PS_ARGV, ['ps', '--no-trunc', '--format', '{{.ID}}\t{{.CreatedAt}}\t{{.Label "aoforge.session"}}']);
});

test('100-03 F2. containerScenario answers the job ps and any stats argv; fakeExecAsync resolves after the delay, rejects past the timeout and on ENOENT, and records each call', async () => {
  const ps = fx.dockerJobPsText([{ id: 'c1', createdAt: '2026-12-28 12:30:05 +0000 UTC' }]);
  const sc = fx.containerScenario({ ps, stats: [fx.dockerStatsText([{ id: 'c1', mem: '1.5GiB / 7.6GiB' }]), fx.dockerStatsText([{ id: 'c1', mem: '2GiB / 7.6GiB' }])] });
  const ex = fx.fakeExecAsync(sc);
  assert.deepEqual(await ex('docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 3000 }), { status: 0, stdout: ps, stderr: '', timedOut: false });
  const stats = ['stats', '--no-stream', '--no-trunc', '--format', '{{.ID}}\t{{.MemUsage}}', 'c1'];
  assert.equal((await ex('docker', stats, { timeout: 3000 })).stdout, 'c1\t1.5GiB / 7.6GiB\n');
  assert.equal((await ex('docker', stats, { timeout: 3000 })).stdout, 'c1\t2GiB / 7.6GiB\n', 'the second stats answer');
  assert.equal((await ex('docker', stats, { timeout: 3000 })).stdout, 'c1\t2GiB / 7.6GiB\n', 'the last one repeats');
  assert.deepEqual(
    ex.calls.map((c) => [c.cmd, c.argv[0], c.timeout]),
    [
      ['docker', 'ps', 3000],
      ['docker', 'stats', 3000],
      ['docker', 'stats', 3000],
      ['docker', 'stats', 3000],
    ],
  );

  const slow = fx.fakeExecAsync(fx.containerScenario({ ps, psDelayMs: 60 }));
  const t0 = Date.now();
  await assert.rejects(slow('docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 20 }), (err) => err.code === 'ETIMEDOUT');
  assert.ok(Date.now() - t0 >= 15, 'rejects at the timeout, not at once');
  assert.equal((await slow('docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 3000 })).stdout, ps);
  assert.ok(Date.now() - t0 >= 60);

  const failing = fx.fakeExecAsync(fx.containerScenario({ ps, psCode: 1, statsCode: 1 }));
  assert.equal((await failing('docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 3000 })).status, 1);
  assert.equal((await failing('docker', stats, { timeout: 3000 })).status, 1);

  const missing = fx.fakeExecAsync(fx.containerScenario({ ps }), { enoent: ['docker'] });
  await assert.rejects(missing('docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 3000 }), (err) => err.code === 'ENOENT');
  assert.equal((await missing('/x/bin/docker', fx.DOCKER_JOB_PS_ARGV.slice(), { timeout: 3000 })).stdout, ps, 'only the names listed are missing');
});

test('100-04 F1. sampledHolder writes a slot dir whose meta carries rss_sample_bytes and containers; earlyWarningNotice is a schema-1 notice', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const sampledAt = Date.parse('2026-12-28T12:32:30.000Z');
  const dir = fx.sampledHolder(h, 'heavy', 1, {
    pid: 7101,
    session_id: fx.SESSION_A.id,
    claude_pid: 9101,
    label: 'go test',
    rssGib: 5.7,
    containers: { items: [{ id: 'c1', gib: 1.7 }, { id: 'c2', gib: 1.7 }], sampledAt },
  });
  assert.equal(dir, path.join(h.heavyDir, 'slot1'));
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8'));
  assert.deepEqual([meta.pid, meta.session_id, meta.claude_pid, meta.label, meta.kind], [7101, fx.SESSION_A.id, 9101, 'go test', 'heavy']);
  assert.equal(meta.rss_sample_bytes, Math.round(5.7 * fx.GIB));
  assert.deepEqual(meta.containers, fx.containersMeta({ items: [{ id: 'c1', gib: 1.7 }, { id: 'c2', gib: 1.7 }], sampledAt }));
  assert.match(fs.readFileSync(path.join(dir, 'owner'), 'utf-8'), /^pid 7101 /);
  const light = fx.sampledHolder(h, 'light', 1, { pid: 7104, session_id: fx.SESSION_B.id, label: 'dart analyze', rssGib: 0.1 });
  assert.equal(light, path.join(h.lightDir, 'slot1'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(light, 'meta.json'), 'utf-8')).containers, undefined, 'no containers unless given');

  const n = fx.earlyWarningNotice();
  assert.equal(n.schema, 1);
  assert.equal(n.kind, 'early_warning');
  assert.equal(typeof n.episode, 'number');
  assert.equal(new Date(n.at).toISOString(), n.at);
  assert.deepEqual(Object.keys(n), ['schema', 'kind', 'episode', 'since', 'at', 'parts', 'text', 'top_jobs', 'running', 'waiting']);
  assert.equal(fx.earlyWarningNotice({ at: '2026-12-28T13:00:00.000Z' }).at, '2026-12-28T13:00:00.000Z');
});

// ─── TRD 100-06: hung helper process tables ───

test('100-06 F1. procTable pads the HUNG ps columns as ps does: etime d-hh:mm:ss, time m:ss.cc, rss in KiB', () => {
  const fx = require('./__fixtures__/resource-fixtures.cjs');
  assert.equal(
    fx.procTable([{ pid: 501, ppid: 7001, elapsedS: 93600, cpuS: 1.25, rssKiB: 2048, command: 'git fsmonitor--daemon run' }]),
    ' 501  7001 1-02:00:00   0:01.25   2048 git fsmonitor--daemon run\n',
  );
  assert.equal(fx.procTable([]), '');
  assert.deepEqual(fx.HUNG_PS_ARGV, ['-axww', '-o', 'pid=,ppid=,etime=,time=,rss=,command=']);
  const two = fx.procTable([
    { pid: 12, ppid: 1, elapsedS: 3540, cpuS: 3725.5, rssKiB: 100, command: 'node /w/worker.js' },
    { pid: 13, ppid: 12, elapsedS: 7200, cpuS: 0, rssKiB: 1, command: 'sleep 30' },
  ]);
  assert.equal(two, '  12     1      59:00  62:05.50    100 node /w/worker.js\n  13    12   02:00:00   0:00.00      1 sleep 30\n');
});

test('100-06 F2. fsmonitorRows gives n wrapper + git pairs under the Claude pid, 2048 KiB each, ageMin old', () => {
  const fx = require('./__fixtures__/resource-fixtures.cjs');
  const rows = fx.fsmonitorRows({ claudePid: 7001, n: 2, firstPid: 500, ageMin: 90 });
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid]), [[500, 7001], [501, 500], [502, 7001], [503, 502]]);
  assert.ok(rows.every((r) => r.rssKiB === 2048 && r.elapsedS === 5400));
  assert.equal(rows[0].command, '/bin/sh -c exec 3<&0; "$@" & watcher=$!; wait $watcher git -c protocol.ext.allow=never -c core.alternateRefsCommand=git for-each-ref --format=%(objectname) fsmonitor--daemon run');
  assert.equal(rows[1].command, 'git -c protocol.ext.allow=never -c core.alternateRefsCommand=git for-each-ref --format=%(objectname) fsmonitor--daemon run');
});

test('100-06 F3. loopShellRows gives the loop shell and its sleep (or cat) child; the three hung settings and the two paths', (t) => {
  const fx = require('./__fixtures__/resource-fixtures.cjs');
  const paths = require('./resources/paths.cjs');
  const rows = fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep' });
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid, r.command]), [
    [600, 7001, 'zsh -c while true; do ...; sleep 30; done'],
    [601, 600, 'sleep 30'],
  ]);
  assert.equal(rows[0].elapsedS, 12 * 86400);
  const cat = fx.loopShellRows({ claudePid: 7001, pid: 610, ageDays: 11, child: 'cat' });
  assert.deepEqual(cat.map((r) => [r.pid, r.ppid, r.command, r.elapsedS]), [
    [610, 7001, 'bash -c cat /tmp/fifo', 11 * 86400],
    [611, 610, 'cat /tmp/fifo', 11 * 86400],
  ]);
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const cfg = paths.resourceConfig({ home: h.home });
  assert.deepEqual([cfg.hung_age_minutes, cfg.hung_same_shape_min, cfg.hung_shell_age_hours, cfg.autoheal], [60, 10, 24, 'own']);
  const p = paths.resourcePaths({ home: h.home });
  assert.equal(p.hungFile, path.join(p.stateDir, 'hung.json'));
  assert.equal(p.noticesDir, path.join(p.stateDir, 'notices'));
  assert.equal(p.hungHealDir, path.join(p.stateDir, 'hung-heal'));
  assert.match(fx.claudeShell('sleep 5'), /^\/bin\/zsh -c source \S+\/\.claude\/shell-snapshots\/snapshot-zsh-\w+\.sh .* eval 'sleep 5' /);
  const rec = fx.hungRecord({ at: '2026-12-30T12:00:00.000Z' });
  assert.deepEqual([rec.schema, rec.total.count, rec.total.sessions, rec.sessions.reduce((n, x) => n + x.count, 0), rec.stalled.length], [1, 9, 3, 9, 1]);
});

test('100-06 F4. crossSessionRows: a 12 d shell with its sleep and cat, another Claude and its helper, and a claude binary with no session file and its child, all under the shell', () => {
  const fx = require('./__fixtures__/resource-fixtures.cjs');
  const rows = fx.crossSessionRows({ parentPid: 7001 });
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid, r.command.split(' ')[0]]), [
    [600, 7001, 'zsh'],
    [601, 600, 'sleep'],
    [630, 600, 'cat'],
    [7003, 600, 'claude'],
    [7010, 7003, 'node'],
    [7020, 600, 'claude'],
    [7021, 7020, 'node'],
  ]);
  assert.deepEqual(rows.filter((r) => r.elapsedS >= 3600).map((r) => r.pid), [600, 630, 7003, 7010, 7020, 7021], 'every process but the sleep is over 60 min');
  const orphan = fx.crossSessionRows({ parentPid: 1, pid: 910, otherClaudePid: 7004, shell: fx.claudeShell('while true; do gh pr checks 9; sleep 30; done') });
  assert.deepEqual(orphan.map((r) => [r.pid, r.ppid]), [[910, 1], [911, 910], [940, 910], [7004, 910], [7011, 7004], [7021, 910], [7022, 7021]]);
  assert.match(orphan[0].command, /shell-snapshots/);
});

// ─── TRD 100-07: the priority and memory-hold fixtures ───

test('100-07 F1-F4. writeQueueEntry takes priority (absent: no key); vmStatText takes inactive and speculative (absent: no line); stateSignals takes holds (absent: four signals); the four new defaults', (t) => {
  const paths = require('./resources/paths.cjs');
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const plain = JSON.parse(fs.readFileSync(fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 11, session_id: 'a' }), 'utf-8'));
  assert.deepEqual(Object.keys(plain), ['pid', 'session_id', 'label', 'since', 'reason']);
  const high = JSON.parse(fs.readFileSync(fx.writeQueueEntry(h.stateDir, 'heavy', { pid: 12, session_id: 'a', priority: 'high', priority_why: 'path', priority_path: '/w/aodex' }), 'utf-8'));
  assert.deepEqual([high.priority, high.priority_why, high.priority_path], ['high', 'path', '/w/aodex']);

  assert.equal(fx.vmStatText(), fx.vmStatText({}), 'no inactive or speculative line by default');
  assert.doesNotMatch(fx.vmStatText(), /inactive|speculative/);
  const vm = fx.vmStatText({ free: 10000, inactive: 50000, speculative: 2000 });
  assert.match(vm, /^Pages inactive: +50000\.$/m);
  assert.match(vm, /^Pages speculative: +2000\.$/m);

  const four = fx.stateSignals({ load1: 3 });
  assert.deepEqual(four.signals.map((x) => x.id), ['memory_pressure', 'swap', 'swap_free', 'load']);
  const six = fx.stateSignals({ load1: 3, holds: { swapUsedGib: 10.4, memFreePct: 14 } });
  assert.deepEqual(six.signals.map((x) => [x.id, x.ok]), [['memory_pressure', true], ['swap', true], ['swap_free', true], ['swap_used', false], ['mem_free', false], ['load', true]]);
  assert.equal(six.failed_text, 'swap used 10.4 GiB > 10; free memory 14% < 20%');

  const cfg = paths.resourceConfig({ home: h.home });
  assert.deepEqual([cfg.priority_paths, cfg.priority_starve_minutes, cfg.swap_used_ceiling_gib, cfg.mem_free_floor_pct], [[], 30, 10, 20]);
});
