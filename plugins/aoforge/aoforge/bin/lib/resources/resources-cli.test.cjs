'use strict';

/**
 * `aof-tools resources check|limits` (TRD 93-04). Unit cases inject exec/fs/now; case 19 spawns the real CLI with
 * the 93-01 PATH shims and a fake HOME.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { makeScenario, fakeExec, installResourceShims } = require('../__fixtures__/resource-shims.cjs');
const { resourcePaths } = require('./paths.cjs');
const history = require('./history.cjs');
const cli = require('./resources-cli.cjs');

const GIB = 1073741824;
const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const AOF_TOOLS = path.join(__dirname, '..', '..', 'aof-tools.cjs');

// TRD 95-02: `resources slots` samples holders through `ps`/`lsof`; a case that forgets its exec seam fails here.
const realExecGuard = fx.forbidRealExec();

function scenario() {
  const s = makeScenario({
    sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }],
    docker: [{ argv: fx.DOCKER_PS_ARGV, stdout: '' }],
  });
  // ps and lsof answer an empty machine, so a slots view or a sampled holder never reaches a real tool.
  return { tools: { ...s.tools, ...fx.quietCpuScenario().tools } };
}

function run(h, argv, more = {}) {
  return cli.runResourcesCli({
    argv,
    home: h.home,
    env: {},
    exec: fakeExec(scenario()),
    fs,
    now: () => NOW,
    platform: 'darwin',
    cpus: () => 10,
    ...more,
  });
}

test('15. resources check prints each limit with its reason; --json prints the record', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = run(h, ['check']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^heavy slots 1 {2}heavy_slots 1: budget /m);
  // TRD 96-01 (RES-31): light from the budget left after the heavy slot (was `light slots 1`, from heavy < 3).
  assert.match(r.stdout, /^light slots 2 {2}light_slots 2: budget 8.0 GiB - 1 x 4.0 per heavy job = 4.0 \/ 1.5 per light job = 2/m);
  // RES-24 (TRD 95-06 case 15): the default sysctl shim's warn at 40 % free with no window reading no longer counts,
  // so the machine is normal and agents per session 2; heavy stays 1 (the budget alone gives 1).
  // TRD 96-04 (named change, was `agents per session 2  agents_per_session 2`): the share of agents_total 8 (budget
  // 8.0 GiB, no penalty, 1 session); 96-06 rewrites the CLI's lines.
  // TRD 98-03 (named change, was the share of 8): agents_total is 0 running + 1 more with every signal clear.
  assert.match(r.stdout, /^agents per session 1 {2}agents_per_session 1: share of 1 across 1 session\(s\) \(at least 1\)/m);
  assert.match(r.stdout, /^state normal/m);
  assert.match(r.stdout, /memory pressure warn ignored \(no reading 10 min to 3 h old; 40% free\)/);
  const j = run(h, ['check', '--json']);
  assert.equal(j.code, 0);
  const rec = JSON.parse(j.stdout);
  assert.equal(rec.limits.heavy_slots, 1);
  // RES-23 (TRD 95-05): install-heavy joins the subcommands.
  // TRD 100-06 (named change): `reap` joins the subcommands.
  assert.deepEqual(cli.SUBCOMMANDS, ['check', 'limits', 'slots', 'schedule', 'install-heavy', 'reap']);
});

test('95-05 CLI. resources install-heavy with no shimPath uses the plugin\'s own bin/heavy; the usage names it', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.installOldHeavy(h.home);
  const r = cli.runResourcesCli({ argv: ['install-heavy', '--json'], home: h.home, env: {}, platform: 'linux' });
  assert.equal(r.code, 0, r.stderr);
  const plan = JSON.parse(r.stdout);
  assert.equal(plan.shim_path, fx.REPO_HEAVY_SHIM);
  assert.deepEqual([plan.state, plan.action, plan.shim_version], ['old-script', 'install', 1]);
  assert.match(cli.USAGE, /\| install-heavy \[--apply \| --restore\] \[--force\] \[--json\]\]$/);
  assert.equal(require('fs').readFileSync(fx.installOldHeavy(h.home), 'utf-8'), fx.OLD_HEAVY_SCRIPT, 'the dry run wrote nothing');
});

test('16. resources limits: a light reading without a check; the 24 h summary and job lines with history', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const none = run(h, ['limits']);
  assert.equal(none.code, 0);
  // TRD 96-06 (named change, was `no capacity check yet; using defaults heavy 2, light 1, agents 1`): limits reads like
  // the limiter, so with no check it takes the light reading and writes it as the check.
  assert.match(none.stdout, /^no capacity check \(or one over 24 h old\); took a light reading now \(\d+ ms\)$/m);
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).capacityFile), true);
  assert.equal(run(h, ['--json']).stdout, run(h, ['limits', '--json']).stdout, 'resources --json = limits --json');

  run(h, ['check']);
  const ctx = { paths: resourcePaths({ home: h.home }), fs, now: () => NOW };
  for (let i = 1; i <= 5; i++) {
    history.appendHistory('jobs', fx.jobRecord({ at: '2026-12-28T11:00:00.000Z', peak_rss_bytes: i * GIB, duration_ms: 120000 }), ctx);
  }
  const r = run(h, ['limits']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^heavy slots 1 /m);
  assert.match(r.stdout, /^Last 24 h: /m);
  assert.match(r.stdout, /^ {2}go test \(heavy\): n 5, p50 RSS 3\.0 GiB, p90 RSS 5\.0 GiB, p50 2m00s/m);
  const stale = run(h, ['limits'], { now: () => NOW + 3 * 3600000 });
  assert.match(stale.stdout, /stale \(checked 3h ago\)/);
  const j = JSON.parse(run(h, ['limits', '--json']).stdout);
  assert.equal(j.limits.heavy_slots, 1);
  assert.equal(j.stats.byLabel['go test'].n, 5);
});

test('17. limits --set writes an override (reason required); --clear removes it', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const noReason = run(h, ['limits', '--set', 'heavy_slots=1']);
  assert.equal(noReason.code, 1);
  assert.match(noReason.stderr, /--reason/);
  const bad = run(h, ['limits', '--set', 'foo=1', '--reason', 'x']);
  assert.equal(bad.code, 1);
  const set = run(h, ['limits', '--set', 'heavy_slots=1', '--set', 'agents_per_session=2', '--hours', '2', '--reason', 'sim run'], {
    env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id },
  });
  assert.equal(set.code, 0, set.stderr);
  const o = JSON.parse(fs.readFileSync(path.join(h.stateDir, 'overrides.json'), 'utf-8'));
  assert.deepEqual(
    { heavy_slots: o.heavy_slots, agents_per_session: o.agents_per_session, set_by: o.set_by, reason: o.reason, expires_at: o.expires_at },
    { heavy_slots: 1, agents_per_session: 2, set_by: fx.SESSION_A.id, reason: 'sim run', expires_at: '2026-12-28T14:00:00.000Z' },
  );
  assert.match(run(h, ['limits']).stdout, /^override: heavy_slots=1 agents_per_session=2 by .* until \d\d:\d\d: sim run/m);
  const clear = run(h, ['limits', '--clear']);
  assert.equal(clear.code, 0);
  assert.equal(fs.existsSync(path.join(h.stateDir, 'overrides.json')), false);
});

test('18. an unknown subcommand or flag exits 1 with usage', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  for (const argv of [['nope'], ['check', '--bogus'], ['limits', '--hours']]) {
    const r = run(h, argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.match(r.stderr, /usage: aof-tools resources/);
  }
  assert.equal(fs.existsSync(path.join(h.stateDir, 'capacity.json')), false, 'nothing ran');
});

test('19. the spawned CLI writes the fake home\'s capacity.json, takes --raw globally and never touches the real home', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const shim = installResourceShims({ dir, scenario: scenario() });
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const realCapacity = path.join(os.homedir(), '.claude', 'aoforge', 'state', 'resources', 'capacity.json');
  const before = fs.existsSync(realCapacity) ? fs.statSync(realCapacity).mtimeMs : null;
  const r = spawnSync(process.execPath, [AOF_TOOLS, 'resources', 'check', '--raw'], {
    cwd: home,
    env: shim.env({ HOME: home }),
    encoding: 'utf-8',
    timeout: 60000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /heavy slots \d/);
  const written = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'aoforge', 'state', 'resources', 'capacity.json'), 'utf-8'));
  assert.equal(written.schema, 1);
  const after = fs.existsSync(realCapacity) ? fs.statSync(realCapacity).mtimeMs : null;
  assert.equal(after, before, 'the real capacity file is untouched');
  if (process.platform === 'darwin') assert.deepEqual(shim.calls('sysctl'), [fx.SYSCTL_ARGV]);
});

test('6 (93-08). resources slots --json parses; bare resources prints the limits summary, then the slots view', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, {
    pid: fx.SESSION_A.claudePid,
    command: 'go test ./...',
    meta: { kind: 'heavy', label: 'go test', session_id: fx.SESSION_A.id, started_at: new Date(NOW - 120000).toISOString() },
  });
  const env = { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id };
  const j = run(h, ['slots', '--json'], { env });
  assert.equal(j.code, 0, j.stderr);
  const view = JSON.parse(j.stdout);
  assert.equal(view.you, fx.SESSION_A.id);
  assert.equal(view.heavy.holders[0].label, 'go test');
  const text = run(h, ['slots'], { env });
  assert.match(text.stdout, /^Heavy slots: 1 of 2 held/m);
  const bare = run(h, [], { env });
  assert.equal(bare.code, 0, bare.stderr);
  const lines = bare.stdout.split('\n');
  // TRD 96-06 (named change, was the defaults sentence and three bare lines): bare `resources` takes the light reading;
  // lines 1-5 are the five limit lines and the slots view shows the reading's heavy count.
  assert.match(lines[0], /^no capacity check \(or one over 24 h old\); took a light reading now \(\d+ ms\)$/);
  // #211 part B (named change): the live `agents now:` line follows the five limit lines.
  [/^heavy slots /, /^light slots /, /^agents \(machine\) /, /^agents per session /, /^state /, /^agents now: /].forEach((re, i) => assert.match(lines[i + 1], re));
  assert.equal(lines[7], '');
  const heavy = JSON.parse(fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8')).limits.heavy_slots;
  const after = run(h, ['slots'], { env });
  assert.match(after.stdout, new RegExp(`^Heavy slots: 1 of ${heavy} held`, 'm'));
  assert.equal(lines.slice(8).join('\n'), after.stdout, 'the slots view follows the summary');
  assert.doesNotMatch(bare.stdout, /Jobs, 14 days/, 'the summary only, not the history');
});

test('11 (93-08). resources schedule: a bad action exits 1 with usage; Linux says macOS-only; status --json parses', (t) => {
  const schedule = require('./schedule.cjs');
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  t.after(() => schedule._setRunExec(null));
  schedule._setRunExec(() => {
    throw new Error('launchctl must not run in this test');
  });
  const bad = run(h, ['schedule', 'bogus']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /unknown schedule action "bogus"/);
  assert.match(bad.stderr, /usage: aof-tools resources/);
  assert.equal(run(h, ['schedule']).code, 1, 'an action is required');
  const linux = run(h, ['schedule', 'install'], { platform: 'linux' });
  assert.equal(linux.code, 1);
  assert.match(linux.stderr, /the schedule is macOS-only; the limiter refreshes a stale capacity check by itself/);
  assert.equal(fs.existsSync(path.join(h.home, 'Library')), false);
  const status = run(h, ['schedule', 'status', '--json'], { platform: 'linux' });
  assert.equal(status.code, 0, status.stderr);
  const s = JSON.parse(status.stdout);
  assert.equal(s.supported, false);
  assert.equal(s.hourly.installed, false);
  const text = run(h, ['schedule', 'status'], { platform: 'linux' });
  assert.match(text.stdout, /macOS-only/);
});

test('95-02 12. two resources slots runs 10 s apart sample ps once; the second answers from the stored sample', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const stalled = fx.stalledOldScript(h, { now: NOW });
  const calls = [];
  const exec = (cmd, args, o) => {
    calls.push([cmd, ...(args || [])].join(' '));
    return stalled.exec(cmd, args, o);
  };
  const first = run(h, ['slots'], { exec, isAlive: stalled.isAlive });
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /STUCK no CPU 59m, no output 61m$/m);
  const second = run(h, ['slots', '--json'], { exec, isAlive: stalled.isAlive, now: () => NOW + 10000 });
  assert.equal(second.code, 0, second.stderr);
  assert.equal(JSON.parse(second.stdout).heavy.holders[0].stuck.stuck, true);
  assert.deepEqual(calls.filter((c) => c === `ps ${fx.PS_CPU_ARGV.join(' ')}`).length, 1, calls.join('\n'));
});

test('95-03 hint. limits --set says jobs already waiting apply it on their next poll; --clear does too', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const set = run(h, ['limits', '--set', 'heavy_slots=2', '--reason', 'x'], { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id } });
  assert.equal(set.code, 0, set.stderr);
  assert.match(set.stdout, / \(jobs already waiting apply it on their next poll\)$/m);
  const clear = run(h, ['limits', '--clear']);
  assert.equal(clear.code, 0, clear.stderr);
  assert.match(clear.stdout, / \(jobs already waiting apply it on their next poll\)$/m);
});

// ─── TRD 96-06: every limit explains itself; the agents now, their cost and samples ───

/** The `run` helper's fake machine with every exec call recorded as `cmd`. */
function recordingExec() {
  const inner = fakeExec(scenario());
  const calls = [];
  const exec = (cmd, args, o) => {
    calls.push(String(cmd));
    return inner(cmd, args, o);
  };
  return { exec, calls };
}

const TOOK = /^no capacity check \(or one over 24 h old\); took a light reading now \(\d+ ms\)$/;
const FIVE = [/^heavy slots /, /^light slots /, /^agents \(machine\) /, /^agents per session /, /^state /];

function writeCapacity(h, rec) {
  fs.writeFileSync(resourcePaths({ home: h.home }).capacityFile, JSON.stringify(rec));
}

test('96-06 1. limits with no check takes the light reading, says so on line 0 and prints the five limits with their reasons', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = run(h, ['limits']);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.match(lines[0], TOOK);
  assert.match(lines[1], /^heavy slots 1 {2}heavy_slots 1: budget 8\.0 GiB .*at most 10 cpus/);
  assert.match(lines[2], /^light slots 2 {2}light_slots 2: /);
  // TRD 98-03 (named change, was agents_total 8 and the share of 8): 0 running + 1 more with every signal clear.
  // #211 part B (named change): the count says it is the reading's ("at this reading").
  assert.match(lines[3], /^agents \(machine\) 1 {2}agents_total 1: 0 running at this reading \+ 1 more \(every signal clear: /);
  assert.equal(lines[4], 'agents per session 1  agents_per_session 1: share of 1 across 1 session(s) (at least 1)');
  assert.match(lines[5], /^state normal {2}state normal: .* \(a label; no limit depends on it\)$/);
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).capacityFile), true, 'the reading is the check');
});

test('96-06 2. with the reading switched off and no check: fixed fallback, and why; no sysctl call', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const rec = recordingExec();
  const r = run(h, ['limits'], { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' }, exec: rec.exec });
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines[0], 'no capacity check and no reading (off); fixed fallback heavy 2, light 1, 1 agent per session');
  assert.deepEqual(lines.slice(1, 4), ['heavy slots 2', 'light slots 1', 'agents per session 1']);
  assert.equal(rec.calls.filter((c) => c === 'sysctl').length, 0);
});

test('96-06 3. isolation: agents now sums every live session and marks the caller\'s own; a dead session counts nothing', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.machineCapacityFile({ checked_at: new Date(NOW - 10 * 60000).toISOString() }));
  const cPid = fx.deadPid();
  const { files } = fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: fx.SESSION_A.id, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3, pending: 1 },
      { sessionId: fx.SESSION_C.id, claudePid: cPid, agents: 4 },
    ],
    { now: NOW },
  );
  const cBytes = fs.readFileSync(files[fx.SESSION_C.id], 'utf-8');
  const isAlive = (pid) => pid !== cPid;
  const agentsNow = (env) => run(h, ['limits'], { env, isAlive }).stdout.split('\n').find((l) => l.startsWith('agents now'));
  assert.equal(agentsNow({ CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id }), 'agents now: 6 running across 2 session(s), 2 in this session');
  assert.equal(agentsNow({ CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id }), 'agents now: 6 running across 2 session(s), 4 in this session');
  assert.equal(agentsNow({}), 'agents now: 6 running across 2 session(s)');
  assert.equal(fs.readFileSync(files[fx.SESSION_C.id], 'utf-8'), cBytes, 'the dead session\'s file is never written');
});

// #211 part B: the hourly check counted 0 agents running while 6 were live; the line read as if it were now.
test('#211 B1. limits and bare resources: the agents_total count says it is from the check and how old; the live count is beside it; each session sees its own', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.backpressureCapacityFile({ checked_at: iso(NOW - 47 * 60000) }));
  fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: fx.SESSION_A.id, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: fx.SESSION_B.id, claudePid: fx.SESSION_B.claudePid, agents: 3, pending: 1 },
    ],
    { now: NOW },
  );
  const isAlive = () => true;
  const limits = run(h, ['limits'], { isAlive, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } }).stdout;
  assert.match(lineOf(limits, 'agents (machine)'), /^agents \(machine\) 1 {2}agents_total 1: 0 running at the check 47m ago \+ 1 more \(every signal clear: /);
  assert.equal(lineOf(limits, 'agents now:'), 'agents now: 6 running across 2 session(s), 2 in this session');

  const bare = run(h, [], { isAlive, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id } }).stdout;
  assert.match(lineOf(bare, 'agents (machine)'), /agents_total 1: 0 running at the check 47m ago \+ 1 more/);
  assert.equal(lineOf(bare, 'agents now:'), 'agents now: 6 running across 2 session(s), 4 in this session');

  // A check just taken says so, and its own count needs no age.
  const checked = run(h, ['check'], { isAlive });
  assert.match(checked.stdout, /^agents \(machine\) \d+ {2}agents_total \d+: \d+ running at this check \+ /m);
});

// TRD 98-04 (named change, case 5): the `agent cost:` lines are `agent memory:` lines, information only.
test('96-06 4 / 98-04 5. agent memory and the 14-day samples: p90 of 8 from A and B; B\'s 3 alone use the default; none recorded', (t) => {
  const seeded = (lists) => {
    const h = fx.makeResourceHome();
    t.after(h.cleanup);
    const paths = resourcePaths({ home: h.home });
    const at = '2026-12-28T11:00:00.000Z';
    for (const [session, mib] of lists) for (const line of fx.agentSampleLines(session.id, mib, { at })) history.appendHistory('agents', line, { paths, fs, now: () => NOW });
    return run(h, ['limits']).stdout.split('\n');
  };
  const both = seeded([
    [fx.SESSION_A, fx.AGENT_SAMPLES_A],
    [fx.SESSION_B, fx.AGENT_SAMPLES_B],
  ]);
  assert.ok(both.includes('agent memory: 0.7 GiB per agent (p90 of 8 samples; information only, no limit uses it)'), both.join('\n'));
  assert.equal(both.some((l) => l.startsWith('agent cost:')), false);
  assert.ok(both.includes('Agent samples, 14 days: n 8 (2 sessions), p50 0.4 GiB, p90 0.7 GiB'), both.join('\n'));
  const bOnly = seeded([[fx.SESSION_B, fx.AGENT_SAMPLES_B]]);
  assert.ok(bOnly.includes('agent memory: 1.0 GiB per agent (default 1 GiB; 3 of 5 samples; information only, no limit uses it)'), bOnly.join('\n'));
  const none = seeded([]);
  assert.ok(none.includes('Agent samples, 14 days: none recorded'), none.join('\n'));
});

test('96-06 5. a 3.4.0 record keeps its agents per session line; no machine line and no state limit line', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.capacityFile({ checked_at: new Date(NOW - 30 * 60000).toISOString() }));
  const lines = run(h, ['limits']).stdout.split('\n');
  assert.ok(lines.includes('agents per session 1  agents_per_session 1: state busy (memory pressure warn)'), lines.join('\n'));
  assert.equal(lines.some((l) => l.startsWith('agents (machine)')), false);
  assert.equal(lines.some((l) => l.startsWith('state ')), false);
});

test('96-06 6. limits --json carries agents_total, agents_now, agent_cost, agent_samples and inline; resources --json is the same', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const first = JSON.parse(run(h, ['limits', '--json']).stdout);
  // TRD 98-03 (named change, was 8): running + room on the fake machine.
  assert.equal(first.limits.agents_total, 1);
  assert.deepEqual(first.agents_now, { running: 0, by_session: {} });
  assert.equal(first.agent_cost.source, 'default');
  assert.equal(first.agent_samples.n, 0);
  assert.equal(first.inline.taken, true);
  assert.equal(first.inline.why, 'no capacity check');
  assert.equal(run(h, ['--json']).stdout, run(h, ['limits', '--json']).stdout);
  assert.deepEqual(JSON.parse(run(h, ['--json']).stdout).inline, { taken: false, why: 'fresh' });
});

test('96-06 7. check prints the five limit lines once each and no separate state line; an agents_total override is marked', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = run(h, ['check']);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split('\n');
  for (const re of FIVE) assert.equal(lines.filter((l) => re.test(l)).length, 1, `${re} once: ${r.stdout}`);
  assert.equal(lines.includes('state normal'), false, 'no separate state line');
  const set = run(h, ['limits', '--set', 'agents_total=6', '--reason', 'test'], { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } });
  assert.equal(set.code, 0, set.stderr);
  // TRD 98-03 (named change, was `agents (machine) 6 (override)`): an override of agents_total is a ceiling, so 6
  // over a derived 1 leaves 1, still marked as the override's.
  assert.match(run(h, ['limits']).stdout, /^agents \(machine\) 1 \(override\) {2}agents_total /m);
});

test('96-06 8. bare resources with no check: the took-a-reading line, the five limits, a blank line, then the slots at the reading\'s heavy count', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = run(h, []);
  assert.equal(r.code, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.match(lines[0], TOOK);
  FIVE.forEach((re, i) => assert.match(lines[i + 1], re));
  // #211 part B (named change): then the live agents line, then the blank line.
  assert.equal(lines[6], 'agents now: 0 running across 0 session(s)');
  assert.equal(lines[7], '');
  assert.match(lines.slice(8).join('\n'), /^Heavy slots: 0 of 1 held/m);
});

// TRD 98-04 (named change, was "no sysctl call"): the record is still never re-read as a check (no new capacity.json),
// but the `new agents now` verdict reads the machine as the gate does: a 96 record has no reading of its own, so one
// pulse runs (sysctl and vm_stat, nothing else).
test('96-06 9. edge: a stale 96 record (2 h) is shown as stale and never re-read; the verdict takes one pulse', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.machineCapacityFile({ checked_at: new Date(NOW - 2 * 3600000).toISOString() }));
  const before = fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8');
  const rec = recordingExec();
  const lines = run(h, ['limits'], { exec: rec.exec }).stdout.split('\n');
  assert.equal(lines[0], 'checked 2h ago (light reading), state normal; stale (checked 2h ago)');
  assert.deepEqual(rec.calls, ['sysctl', 'vm_stat']);
  assert.equal(fs.readFileSync(resourcePaths({ home: h.home }).capacityFile, 'utf-8'), before, 'the check is never re-read or rewritten');
});

// ─── TRD 98-04: `resources limits` says whether a new subagent is admitted now (cases 1-7) ───

const hhmm98 = (ms) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The lines of `limits` from `agents now:` to the ceilings line. */
function bpBlock(stdout) {
  const lines = stdout.split('\n');
  const i = lines.findIndex((l) => l.startsWith('agents now:'));
  const j = lines.findIndex((l) => l.startsWith('  every session can always start 1;'));
  return lines.slice(i, j + 1);
}

test('98-04 1. clear: a record 10 s old, no waiters: recent admissions 0 of 10, admitted, four signal lines, the light line and no ceilings', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const rec = recordingExec();
  const r = run(h, ['limits'], { exec: rec.exec });
  assert.equal(r.code, 0, r.stderr);
  t.diagnostic(`case 1 block:\n${bpBlock(r.stdout).join('\n')}`);
  assert.deepEqual(bpBlock(r.stdout), [
    'agents now: 0 running across 0 session(s)',
    'recent admissions: 0 of 10',
    `new agents now: admitted (every signal clear; queue read now; reading at ${hhmm98(NOW - 10000)}, 10 s old)`,
    '  heavy queue 0 waiting for 2 slot(s) (0 held): clear',
    '  memory pressure normal: clear',
    '  swap rate unknown (no reading 10 min to 3 h old): clear (unknown)',
    '  load1 2.00 under 10 cpus: clear',
    '  light queue 0 waiting (not a signal)',
    '  every session can always start 1; ceilings: none',
  ]);
  assert.equal(rec.calls.length, 0, 'a reading 10 s old runs no command');
});

const LIVE_WAITERS = [7001, 7002, 7003];
const aliveWith = (pids) => (pid) => pids.includes(pid) || pid === process.pid || pid === process.ppid;

test('98-04 2. held back: 3 live heavy waiters for 2 slots: the verdict names the queue and its line holds back', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  fx.writeWaiters(h.stateDir, 'heavy', LIVE_WAITERS.map((pid) => ({ pid, session_id: fx.SESSION_B.id })));
  const block = bpBlock(run(h, ['limits'], { isAlive: aliveWith(LIVE_WAITERS) }).stdout);
  assert.equal(
    block[2],
    `new agents now: held back (heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots; queue read now; reading at ${hhmm98(NOW - 10000)}, 10 s old)`,
  );
  assert.equal(block[3], '  heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots: holds back');
  assert.equal(block[4], '  memory pressure normal: clear');
});

test('98-04 3. freshness: 3 min old takes one pulse (sysctl, vm_stat); off takes none and says so; no record and off is the fallback line', (t) => {
  const m = fx.pulseSeams({ stepMs: 400 });
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: m.now(), ageSec: 180 }));
  const pulsed = run(h, ['limits'], { exec: m.exec, platform: m.platform, procRoot: m.procRoot, cpus: m.cpus, now: m.now });
  assert.deepEqual(m.calls.map((c) => [c.cmd, c.timeout]), [['sysctl', 1000], ['vm_stat', 1000]]);
  assert.equal(bpBlock(pulsed.stdout)[2], 'new agents now: admitted (every signal clear; queue read now; reading taken now in 800 ms)');

  const m2 = fx.pulseSeams();
  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  writeCapacity(h2, fx.signalsCapacityFile({ now: m2.now(), ageSec: 180 }));
  const off = run(h2, ['limits'], { exec: m2.exec, platform: m2.platform, procRoot: m2.procRoot, cpus: m2.cpus, now: m2.now, env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } });
  assert.deepEqual(m2.calls, []);
  assert.equal(
    bpBlock(off.stdout)[2],
    `new agents now: admitted (every signal clear; queue read now; reading at ${hhmm98(m2.now() - 180000)}, 3 min old (no new reading: off))`,
  );

  const h3 = fx.makeResourceHome();
  t.after(h3.cleanup);
  const rec = recordingExec();
  const lines = run(h3, ['limits'], { exec: rec.exec, env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } }).stdout.split('\n');
  const i = lines.findIndex((l) => l.startsWith('agents now:'));
  assert.deepEqual(lines.slice(i, i + 3), [
    'agents now: 0 running across 0 session(s)',
    'recent admissions: 0 of 10',
    'new agents now: 1 per session (no capacity check and no reading (off))',
  ]);
  assert.equal(lines[i + 3].startsWith('admit: '), true, 'the fallback block is the one line');
  assert.deepEqual(rec.calls, []);
});

test('98-04 4. ceilings: an override agents_total=4 set by B and a configured max_agents_per_session 2 are named', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const paths = resourcePaths({ home: h.home });
  fs.mkdirSync(path.dirname(paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(paths.globalConfigFile, JSON.stringify({ resources: { max_agents_per_session: 2 } }));
  require('./capacity.cjs').writeOverride({ home: h.home, env: {}, fs, now: () => NOW }, { values: { agents_total: 4 }, set_by: fx.SESSION_B.id, reason: 'soak' });
  const block = bpBlock(run(h, ['limits']).stdout);
  assert.equal(block[block.length - 1], '  every session can always start 1; ceilings: agents_total 4 (override), max_agents_per_session 2');
});

test('98-04 6. --json: backpressure_now and recent_admissions beside every 96 key; backpressure_now is null for the fixed fallback', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const j = JSON.parse(run(h, ['limits', '--json']).stdout);
  for (const key of ['checked_at', 'age_ms', 'stale', 'missing', 'limits', 'state', 'reasons', 'override', 'last_24h', 'stats', 'agents_now', 'agent_cost', 'agent_samples', 'inline']) {
    assert.ok(key in j, key);
  }
  assert.deepEqual(Object.keys(j.backpressure_now), ['clear', 'failed', 'failed_text', 'signals', 'light', 'source', 'source_text']);
  assert.equal(j.backpressure_now.clear, true);
  assert.equal(j.backpressure_now.signals.length, 4);
  assert.equal(j.backpressure_now.source, 'record');
  assert.equal(j.backpressure_now.source_text, `reading at ${hhmm98(NOW - 10000)}, 10 s old`);
  assert.deepEqual(j.recent_admissions, { recent: 0, cap: 10 });

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  const fallback = JSON.parse(run(h2, ['limits', '--json'], { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } }).stdout);
  assert.equal(fallback.backpressure_now, null);
  assert.deepEqual(fallback.recent_admissions, { recent: 0, cap: 10 });
});

test('98-04 7. isolation: B\'s live waiters and reservations show in A\'s view and B\'s alike; only the caller\'s own are marked; dead C counts nothing', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const paths = resourcePaths({ home: h.home });
  const agentsLib = require('./agents.cjs');
  const base = { paths, fs, now: () => NOW, sleepSync: () => {} };
  agentsLib.reserve({ ...base, sessionId: fx.SESSION_B.id, toolUseId: 'tb1' });
  agentsLib.reserve({ ...base, sessionId: fx.SESSION_B.id, toolUseId: 'tb2' });
  const at30 = new Date(NOW - 30000).toISOString();
  fx.writeAgentRegistry(h.stateDir, fx.agentRegistry({ sessionId: fx.SESSION_A.id, agents: { a1: { type: 'general-purpose', started_at: at30, last_event_at: at30 } } }));
  const waiters = fx.writeWaiters(h.stateDir, 'heavy', [7001, 7002].map((pid) => ({ pid, session_id: fx.SESSION_B.id })));
  // Dead C: 3 agents started just now, 2 fresh reservations, and a waiter whose pid is gone.
  const atNow = new Date(NOW).toISOString();
  const cAgents = {};
  for (const id of ['c1', 'c2', 'c3']) cAgents[id] = { type: 'general-purpose', started_at: atNow, last_event_at: atNow };
  const cFile = fx.writeAgentRegistry(
    h.stateDir,
    fx.agentRegistry({ sessionId: fx.SESSION_C.id, agents: cAgents, pending: [{ tool_use_id: 'tc1', at: atNow }, { tool_use_id: 'tc2', at: atNow }], claude_pid: fx.deadPid() }),
  );
  const cWaiter = fx.writeWaiters(h.stateDir, 'heavy', [{ pid: 7009, session_id: fx.SESSION_C.id }]);
  const watched = [cFile, ...cWaiter, ...waiters, path.join(paths.agentsDir, `${fx.SESSION_B.id}.json`)];
  const before = watched.map((f) => fs.readFileSync(f, 'utf-8'));
  const isAlive = aliveWith([7001, 7002]);
  const view = (sessionId) => bpBlock(run(h, ['limits'], { env: { CLAUDE_CODE_SESSION_ID: sessionId }, isAlive }).stdout);
  const a = view(fx.SESSION_A.id);
  const b = view(fx.SESSION_B.id);
  assert.equal(a[0], 'agents now: 3 running across 2 session(s), 1 in this session');
  assert.equal(b[0], 'agents now: 3 running across 2 session(s), 2 in this session');
  assert.equal(a[1], 'recent admissions: 3 of 10');
  assert.deepEqual(a.slice(1), b.slice(1), 'the verdict is the same whichever session asks');
  assert.equal(a[3], '  heavy queue 2 waiting for 2 slot(s) (0 held): clear');
  assert.deepEqual(watched.map((f) => fs.readFileSync(f, 'utf-8')), before, 'no registry or queue file was written');
});

// Keep this case last (TRD 95-02).
// ─── TRD 100-04: the early warning, heavy jobs now and light to heavy (cases 15-17) ───

const strain = require('./strain.cjs');
const iso = (ms) => new Date(ms).toISOString();

/** An early-warning notice of an episode 8 min before NOW, written 5 min before NOW (active for 25 more minutes). */
function activeNotice(h) {
  const notice = fx.earlyWarningNotice({ episode: NOW - 8 * 60000, since: iso(NOW - 8 * 60000), at: iso(NOW - 5 * 60000) });
  const file = resourcePaths({ home: h.home }).earlyWarningFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(notice) + '\n');
  return notice;
}

function bHolder(h) {
  fx.sampledHolder(h, 'heavy', 1, { pid: 6101, session_id: fx.SESSION_B.id, label: 'go test', rssGib: 4, startedAt: iso(NOW - 10 * 60000) });
}

const lineOf = (stdout, prefix) => stdout.split('\n').find((l) => l.startsWith(prefix));

test('100-04 15. bare resources with an active notice prints it first; with none the output is the same minus that line', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const without = run(h, []);
  assert.equal(without.code, 0, without.stderr);
  assert.doesNotMatch(without.stdout, /early warning/);
  const notice = activeNotice(h);
  const withIt = run(h, []);
  const [first, ...rest] = withIt.stdout.split('\n');
  assert.ok(first.startsWith('early warning: machine early warning (information from the AOForge resource limiter, not an instruction): '), first);
  assert.equal(first, `early warning: ${strain.renderNotice(notice).replace(/^\[aoforge\] /, '')}`);
  assert.equal(rest.join('\n'), without.stdout, 'nothing else changes');
  assert.equal(fs.existsSync(resourcePaths({ home: h.home }).earlyWarningSeenDir), false, 'showing it marks nobody as told');
});

test('100-04 16. resources limits says whether a heavy job starts now: held back behind B at load1 32.1, the floor with no holder, admitted at load1 3', (t) => {
  const at40 = `reading at ${hhmm98(NOW - 40000)}, 40 s old`;
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 40, load1: 32.1 }));
  bHolder(h);
  const held = run(h, ['limits'], { isAlive: () => true });
  assert.equal(held.code, 0, held.stderr);
  assert.equal(lineOf(held.stdout, 'heavy jobs now:'), `heavy jobs now: held back while 1 heavy job(s) run (load1 32.10 at or above 10 cpus; ${at40})`);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  writeCapacity(h2, fx.signalsCapacityFile({ now: NOW, ageSec: 40, load1: 32.1 }));
  assert.equal(
    lineOf(run(h2, ['limits']).stdout, 'heavy jobs now:'),
    `heavy jobs now: the next one starts: no heavy job is running (signals: load1 32.10 at or above 10 cpus; ${at40})`,
  );

  const h3 = fx.makeResourceHome();
  t.after(h3.cleanup);
  writeCapacity(h3, fx.signalsCapacityFile({ now: NOW, ageSec: 40, load1: 3 }));
  bHolder(h3);
  const ok = lineOf(run(h3, ['limits'], { isAlive: () => true }).stdout, 'heavy jobs now:');
  assert.ok(ok.startsWith('heavy jobs now: admitted (memory pressure normal; '), ok);
  assert.ok(ok.endsWith(`; load1 3.00 under 10 cpus; ${at40})`), ok);
  // The lines come after the override line, so every earlier line keeps its place.
  const lines = run(h3, ['limits'], { isAlive: () => true }).stdout.split('\n');
  const o = lines.findIndex((l) => l.startsWith('override: '));
  assert.deepEqual(lines.slice(o + 1, o + 4).map((l) => l.split(':')[0]), ['heavy jobs now', 'light to heavy', 'early warning']);
  assert.ok(lines[o - 1].startsWith('admit: '));
});

// 3.7.1: `resources limits` reads the runner's swap history in pulse.json (never writes it), so "heavy jobs now" says
// what the runner does when the long-window swap rate is over the limit but nothing was written out in the last 6 min.
test('3.7.1 swap 7. resources limits: a flat last 6 min in pulse.json admits with "written out earlier"; no pulse.json holds as before; pulse.json is never written', (t) => {
  const at40 = `reading at ${hhmm98(NOW - 40000)}, 40 s old`;
  const setup = (withCache) => {
    const h = fx.makeResourceHome();
    t.after(h.cleanup);
    writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 40, load1: 3, swapRateGibH: 1.1, windowMinutes: 59 }));
    bHolder(h);
    if (withCache) fx.swapHistoryCache(h, { now: NOW, ageSec: 100, usedGib: 2, totalGib: 8, recent: [{ agoSec: 300, usedGib: 2 }] });
    return h;
  };
  const h = setup(true);
  const file = resourcePaths({ home: h.home }).pulseFile;
  const before = fs.readFileSync(file);
  const admitted = lineOf(run(h, ['limits'], { isAlive: () => true }).stdout, 'heavy jobs now:');
  assert.ok(admitted.startsWith('heavy jobs now: admitted ('), admitted);
  assert.ok(admitted.includes('swap written out earlier (1.1 GiB/h over 59m) but not in the last 6m'), admitted);
  assert.ok(fs.readFileSync(file).equals(before), 'pulse.json is read, never written');

  const held = lineOf(run(setup(false), ['limits'], { isAlive: () => true }).stdout, 'heavy jobs now:');
  assert.equal(held, `heavy jobs now: held back while 1 heavy job(s) run (swap written out at 1.1 GiB/h over 59m (limit 1 GiB/h); ${at40})`);
});

test('100-04 17. light to heavy and early warning lines; --json adds four keys beside every 98 key; a 3 min old record takes exactly one pulse for all of it', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeCapacity(h, fx.promotedCapacityFile({ now: NOW, ageSec: 40 }));
  const r = run(h, ['limits']);
  assert.equal(lineOf(r.stdout, 'light to heavy:'), 'light to heavy: go test 2.3 GiB (p90 of 178 light runs) over the 2.1 GiB light budget');
  assert.equal(lineOf(r.stdout, 'early warning:'), 'early warning: none');
  const notice = activeNotice(h);
  assert.equal(
    lineOf(run(h, ['limits']).stdout, 'early warning:'),
    `early warning: since ${hhmm98(NOW - 8 * 60000)} (written ${hhmm98(NOW - 5 * 60000)}): load1 34.20 over 2 x 10 cpus; swap written out at 3.1 GiB/h (limit 1 GiB/h)`,
  );
  const j = JSON.parse(run(h, ['limits', '--json']).stdout);
  for (const key of ['checked_at', 'age_ms', 'stale', 'missing', 'limits', 'state', 'reasons', 'override', 'last_24h', 'stats', 'agents_now', 'agent_cost', 'agent_samples', 'inline', 'backpressure_now', 'recent_admissions']) {
    assert.ok(key in j, key);
  }
  assert.deepEqual(Object.keys(j.heavy_jobs_now), ['clear', 'floor', 'heavy_running', 'failed', 'failed_text', 'signals', 'source', 'source_text']);
  assert.deepEqual([j.heavy_jobs_now.clear, j.heavy_jobs_now.floor, j.heavy_jobs_now.heavy_running], [true, true, 0]);
  assert.deepEqual(j.light_to_heavy, { 'go test': { p90_rss: Math.round(2.3 * GIB), n: 178, budget_bytes: Math.round(2.1 * GIB) } });
  assert.deepEqual(j.light_budget, { bytes: Math.round(2.1 * GIB), job_mem_light: Math.round(2.1 * GIB), default_bytes: Math.round(1.5 * GIB) });
  assert.deepEqual(j.early_warning, notice);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  writeCapacity(h2, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const plain = run(h2, ['limits']);
  assert.equal(lineOf(plain.stdout, 'light to heavy:'), 'light to heavy: not measured yet (no light budget in this check)');
  const pj = JSON.parse(run(h2, ['limits', '--json']).stdout);
  assert.deepEqual([pj.light_to_heavy, pj.light_budget, pj.early_warning], [null, null, null]);

  const m = fx.pulseSeams({ stepMs: 400 });
  const h3 = fx.makeResourceHome();
  t.after(h3.cleanup);
  writeCapacity(h3, fx.signalsCapacityFile({ now: m.now(), ageSec: 180 }));
  const pulsed = run(h3, ['limits'], { exec: m.exec, platform: m.platform, procRoot: m.procRoot, cpus: m.cpus, now: m.now });
  assert.deepEqual(m.calls.map((c) => c.cmd), ['sysctl', 'vm_stat'], 'one pulse for the agents verdict and the heavy line');
  assert.match(lineOf(pulsed.stdout, 'heavy jobs now:'), /; reading taken now in 800 ms\)$/);

  const h4 = fx.makeResourceHome();
  t.after(h4.cleanup);
  const fallback = run(h4, ['limits'], { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } });
  assert.equal(lineOf(fallback.stdout, 'heavy jobs now:'), 'heavy jobs now: unknown (no capacity check and no reading (off))');
  assert.equal(JSON.parse(run(h4, ['limits', '--json'], { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } }).stdout).heavy_jobs_now, null);
});

// ─── TRD 100-06: hung helpers in the overview and the check, and `reap --mine` ───

const REAP = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine';

function hungHome(t, { record = true, heals = 9 } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: fx.SESSION_A.id, name: 'Biz org API' });
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: fx.SESSION_B.id, name: 'B session' });
  if (record) fs.writeFileSync(paths.hungFile, JSON.stringify(fx.hungRecord({ at: iso(NOW - 30 * 60000) })));
  if (heals) {
    fs.mkdirSync(paths.hungHealDir, { recursive: true });
    fs.writeFileSync(path.join(paths.hungHealDir, 'check.json'), JSON.stringify({ at: iso(NOW - 60000), heals: [{ at: iso(NOW - 60000), count: heals }] }));
  }
  return { h, paths };
}

/**
 * #211: an exec whose HUNG_PS_ARGV answer is the live table for `record` `ageMs` after its reading (gone and reused
 * pids as hungLiveRows takes them); every other call goes to the quiet scenario. `calls` counts the hung ps runs.
 */
function liveHungExec(record, { ageMs, gone = [], reused = [], fail = false } = {}) {
  const HUNG = fx.HUNG_PS_ARGV.join(' ');
  const inner = fakeExec(scenario());
  const exec = (cmd, args = [], o = {}) => {
    if (path.basename(String(cmd)) === 'ps' && args.join(' ') === HUNG) {
      exec.calls += 1;
      return fail ? { status: 1, stdout: '', stderr: 'ps: failed' } : { status: 0, stdout: fx.procTable(fx.hungLiveRows(record, { ageMs, gone, reused })), stderr: '' };
    }
    return inner(cmd, args, o);
  };
  exec.calls = 0;
  return exec;
}

test('100-06 20. bare resources and resources check print the hung helpers line (this session: 3 for A); nothing when none; limits --json carries hung', (t) => {
  const { h } = hungHome(t);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  // #211 (named change): the 30 min old reading is re-checked through the ps seam; every pid is alive here.
  const live = liveHungExec(fx.hungRecord({ at: iso(NOW - 30 * 60000) }), { ageMs: 30 * 60000 });
  const want = `hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: 3; stop them: ${REAP})`;
  const a = run(h, [], { exec: live, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } });
  assert.equal(a.code, 0, a.stderr);
  assert.equal(lineOf(a.stdout, 'hung helpers:'), want);
  assert.equal(lineOf(run(h, [], { exec: live, env: { CLAUDE_CODE_SESSION_ID: 'dddddddd-0000-4000-8000-00000000000d' } }).stdout, 'hung helpers:'), 'hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: none)');
  assert.equal(lineOf(run(h, [], { exec: live }).stdout, 'hung helpers:'), 'hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"');
  const j = JSON.parse(run(h, ['limits', '--json'], { exec: live, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } }).stdout);
  assert.deepEqual([j.hung.summary, j.hung.healed, j.hung.this_session, j.hung.record.total.count], ['3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"', 9, 3, 9]);

  const none = hungHome(t, { record: false, heals: 0 });
  writeCapacity(none.h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  assert.doesNotMatch(run(none.h, []).stdout, /hung helpers/);
  assert.equal(JSON.parse(run(none.h, ['limits', '--json']).stdout).hung, null);
  const clean = fx.hungRecord({ at: iso(NOW - 60000) });
  fs.writeFileSync(none.paths.hungFile, JSON.stringify({ ...clean, sessions: [], stalled: [], orphaned: { count: 0, rss_bytes: 0, oldest_s: 0, pids: [], groups: [] }, total: { count: 0, rss_bytes: 0, sessions: 0 } }));
  assert.doesNotMatch(run(none.h, []).stdout, /hung helpers/, 'a record with nothing in it prints nothing');

  const c = hungHome(t);
  const HUNG = fx.HUNG_PS_ARGV.join(' ');
  const rows = [
    { pid: 6000, ppid: 1, elapsedS: 30 * 86400, cpuS: 12, rssKiB: 4000, command: '-zsh' },
    { pid: 7001, ppid: 6000, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
    ...fx.fsmonitorRows({ claudePid: 7001, n: 2, firstPid: 1000, ageMin: 90 }),
  ];
  const inner = fakeExec(scenario());
  const exec = (cmd, args = [], o = {}) => (path.basename(String(cmd)) === 'ps' && args.join(' ') === HUNG ? { status: 0, stdout: fx.procTable(rows), stderr: '' } : inner(cmd, args, o));
  const kills = [];
  const checked = run(c.h, ['check'], { exec, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id }, kill: (pid, sig) => kills.push([pid, sig]), sleepSync: () => {} });
  assert.equal(checked.code, 0, checked.stderr);
  assert.equal(lineOf(checked.stdout, 'hung helpers:'), `hung helpers: 1 session held 2 stuck helpers, 9 healed (this session: 2; stop them: ${REAP})`);
  assert.deepEqual(kills, [], 'the check stops orphans only');
});

test('#211 A9. bare resources and limits show only the helpers still running: B\'s gone, 2 sessions held 4; B sees none of its own; one ps each', (t) => {
  const { h } = hungHome(t);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const rec = fx.hungRecord({ at: iso(NOW - 30 * 60000) });
  const gone = [1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 18151];
  const exec = liveHungExec(rec, { ageMs: 30 * 60000, gone });
  const bare = run(h, [], { exec, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } });
  assert.equal(lineOf(bare.stdout, 'hung helpers:'), `hung helpers: 2 sessions held 4 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: 2; stop them: ${REAP})`);
  assert.equal(exec.calls, 1);
  // Wrong-session isolation: B's own count is its live count (none), never A's or the old reading's 4.
  const asB = run(h, ['limits'], { exec, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id } });
  assert.equal(lineOf(asB.stdout, 'hung helpers:'), 'hung helpers: 2 sessions held 4 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (this session: none)');
  const j = JSON.parse(run(h, ['limits', '--json'], { exec }).stdout);
  assert.deepEqual([j.hung.record.total.count, j.hung.record.total.sessions], [4, 2]);
});

test('#211 A10. an old reading is labelled with its age; a failed ps says not re-checked; all gone prints no line', (t) => {
  const { h, paths } = hungHome(t, { record: false });
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const old = fx.hungRecord({ at: iso(NOW - 75 * 60000) });
  fs.writeFileSync(paths.hungFile, JSON.stringify(old));
  assert.equal(lineOf(run(h, [], { exec: liveHungExec(old, { ageMs: 75 * 60000 }) }).stdout, 'hung helpers:'),
    'hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (from a reading 75 min old)');
  assert.equal(lineOf(run(h, [], { exec: liveHungExec(old, { ageMs: 75 * 60000, fail: true }) }).stdout, 'hung helpers:'),
    'hung helpers: 3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (from a reading 75 min old, not re-checked)');
  const everyPid = [1000, 1001, 1002, 1003, 1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 18151, 3600, 3602, 7001];
  assert.doesNotMatch(run(h, [], { exec: liveHungExec(old, { ageMs: 75 * 60000, gone: everyPid }) }).stdout, /hung helpers/);
});

test('#211 A11. the early warning in bare resources never repeats a stored helper count (13 sessions held 115); the hung helpers line is the live one', (t) => {
  const { h, paths } = hungHome(t);
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const notice = fx.earlyWarningNotice({ at: iso(NOW - 5 * 60000), since: iso(NOW - 8 * 60000), episode: NOW - 8 * 60000, helpers: '13 sessions held 115 stuck helpers, 0 healed' });
  fs.writeFileSync(paths.earlyWarningFile, JSON.stringify(notice));
  const exec = liveHungExec(fx.hungRecord({ at: iso(NOW - 30 * 60000) }), { ageMs: 30 * 60000, gone: [1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 18151] });
  const out = run(h, [], { exec }).stdout;
  assert.match(out, /^early warning: machine early warning/m);
  assert.doesNotMatch(out, /115 stuck helpers/);
  assert.doesNotMatch(out, /Stuck helpers:/, 'the helpers are said once, on their own line');
  assert.equal(lineOf(out, 'hung helpers:'), 'hung helpers: 2 sessions held 4 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"');
});

// #211 part C: the early warning in bare resources names a top job's session only while its slot still holds it.
test('#211 C3. bare resources: A\'s go test ended and B\'s job took heavy slot 1: the early warning never names A for it; the slots view shows B', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  fs.mkdirSync(paths.stateDir, { recursive: true });
  writeCapacity(h, fx.signalsCapacityFile({ now: NOW, ageSec: 10 }));
  const top = fx.earlyWarningNotice().top_jobs.map((j, i) => ({ ...j, slot: i + 1, pid: 7101 + i }));
  const notice = fx.earlyWarningNotice({ at: iso(NOW - 5 * 60000), since: iso(NOW - 8 * 60000), episode: NOW - 8 * 60000, top_jobs: top });
  fs.writeFileSync(paths.earlyWarningFile, JSON.stringify(notice));
  fx.writeSlotDir(h.heavyDir, 1, { pid: 7201, command: 'go test ./...', meta: { kind: 'heavy', label: 'go test', session_id: fx.SESSION_B.id, started_at: iso(NOW - 60000) } });
  fx.writeSlotDir(h.heavyDir, 2, { pid: 7102, command: 'flutter test', meta: { kind: 'heavy', label: 'flutter test', session_id: fx.SESSION_B.id, started_at: iso(NOW - 2 * 60000) } });
  const out = run(h, [], { isAlive: () => true, env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_C.id } }).stdout;
  const warning = lineOf(out, 'early warning:');
  assert.doesNotMatch(warning, /aaaaaaaa|Biz org API/);
  assert.match(warning, /Top jobs: "flutter test" 2\.3 GiB, session bbbbbbbb, 2 min \(1 ended since the warning\)\. /);
});

function reapRows() {
  const loop = (pid, port) => [
    { pid, ppid: 7001, elapsedS: 7200, cpuS: 0.8, rssKiB: 1600, command: fx.claudeShell(`while pgrep -f "vite --port ${port}"; do sleep 5; done`) },
    { pid: pid + 1, ppid: pid, elapsedS: 3, cpuS: 0, rssKiB: 700, command: 'sleep 5' },
  ];
  return [
    { pid: 6000, ppid: 1, elapsedS: 30 * 86400, cpuS: 12, rssKiB: 4000, command: '-zsh' },
    { pid: 7001, ppid: 6000, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
    { pid: 6001, ppid: 1, elapsedS: 30 * 86400, cpuS: 11, rssKiB: 4000, command: '-zsh' },
    { pid: 7002, ppid: 6001, elapsedS: 20 * 86400, cpuS: 800, rssKiB: 500000, command: 'claude' },
    { pid: 9099, ppid: 7001, elapsedS: 2, cpuS: 0.01, rssKiB: 1600, command: fx.claudeShell('node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine') },
    { pid: 9100, ppid: 9099, elapsedS: 1, cpuS: 0.1, rssKiB: 40000, command: 'node /Users/test/.claude/aoforge/bin/aof-tools.cjs resources reap --mine' },
    ...fx.fsmonitorRows({ claudePid: 7001, n: 10, firstPid: 1000, ageMin: 90 }),
    ...loop(18000, 5173),
    ...loop(18002, 5174),
    ...loop(18004, 5175),
    ...fx.fsmonitorRows({ claudePid: 7002, n: 3, firstPid: 1500, ageMin: 3 * 24 * 60 }),
  ];
}

function reapSeams({ stubborn = [], denied = [], extra = [], rows: baseRows = reapRows() } = {}) {
  const rows = [...baseRows, ...extra];
  const alive = new Set(rows.map((r) => r.pid));
  const kills = [];
  const psCalls = [];
  let clock = 0;
  const HUNG = fx.HUNG_PS_ARGV.join(' ');
  const inner = fakeExec(scenario());
  return {
    kills,
    psCalls,
    exec: (cmd, args = [], o = {}) => {
      if (path.basename(String(cmd)) === 'ps' && args.join(' ') === HUNG) {
        psCalls.push(o.timeout);
        return { status: 0, stdout: fx.procTable(rows), stderr: '' };
      }
      return inner(cmd, args, o);
    },
    kill: (pid, sig) => {
      kills.push([pid, sig]);
      if (denied.includes(pid)) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
      if (!alive.has(pid)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
      if (sig === 'SIGKILL' || !stubborn.includes(pid)) alive.delete(pid);
    },
    isAlive: (pid) => alive.has(pid),
    sleepSync: (ms) => { clock += ms; },
    clock: () => clock,
    selfPid: 9100,
  };
}

test('100-06 21. reap --mine stops this session\'s 23 helper processes (21 on TERM, 2 on KILL) from one fresh ps; --dry-run kills nothing; B\'s never; EPERM is not permitted', (t) => {
  const { h } = hungHome(t);
  const sm = reapSeams({ stubborn: [1001, 18000] });
  const r = run(h, ['reap', '--mine'], { ...sm });
  t.diagnostic(`case 21 output: ${r.stdout.trim()}`);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'stopped 23 of 23 helper processes of this session (21 on TERM, 2 on KILL)\n');
  assert.deepEqual(sm.psCalls, [3000]);
  const termed = sm.kills.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p);
  assert.equal(termed.length, 23);
  assert.deepEqual(sm.kills.filter(([, sig]) => sig === 'SIGKILL').map(([p]) => p), [1001, 18000]);
  for (const p of [1500, 1501, 1502, 1503, 1504, 1505, 7001, 7002, 9099, 9100, 18001, 18003, 18005]) assert.ok(!sm.kills.some(([k]) => k === p), `pid ${p} is not stopped`);

  const dry = reapSeams();
  const d = run(h, ['reap', '--mine', '--dry-run'], { ...dry });
  assert.equal(d.code, 0, d.stderr);
  assert.equal(d.stdout.split('\n')[0], 'would stop 23 helper processes of this session (13 flagged); nothing stopped (--dry-run)');
  assert.match(d.stdout, /\n {2}18000 self_wait 2 h zsh -c: waits on itself: pgrep -f matches its own command\n/);
  assert.deepEqual(dry.kills, []);

  const perm = reapSeams({ denied: [1003] });
  const p = run(h, ['reap', '--mine'], { ...perm });
  assert.equal(p.code, 0, p.stderr);
  assert.equal(p.stdout, 'stopped 22 of 23 helper processes of this session (22 on TERM, 0 on KILL); not permitted: 1003\n');
  assert.ok(!perm.kills.some(([k, sig]) => k === 1003 && sig === 'SIGKILL'), 'no KILL after EPERM');
});

test('100-06 21b. reap --mine never stops another session: C\'s Claude under this session\'s loop shell, its helper, a claude binary with no session file and its child are spared; the shell and its own cat stop', (t) => {
  const { h } = hungHome(t);
  fx.writeClaudeSession(h.home, { pid: 7003, sessionId: fx.SESSION_C.id, name: 'C session' });
  const sm = reapSeams({ extra: fx.crossSessionRows({ parentPid: 7001 }) });
  const r = run(h, ['reap', '--mine'], { ...sm });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'stopped 25 of 25 helper processes of this session (25 on TERM, 0 on KILL)\n');
  const termed = sm.kills.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p);
  assert.ok(termed.includes(600) && termed.includes(630), termed.join(' '));
  for (const p of [7003, 7010, 7020, 7021, 601, 7001, 7002]) assert.ok(!sm.kills.some(([k]) => k === p), `pid ${p} is not stopped`);
});

test('100-06 22. refusals: reap without --mine; no session file up the chain; CLAUDE_PID naming another Claude process; no kill in any', (t) => {
  const { h } = hungHome(t);
  const bare = reapSeams();
  const r = run(h, ['reap'], { ...bare });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^resources: reap needs --mine: AOForge never stops another session's processes\n/);
  assert.deepEqual([bare.kills, bare.psCalls], [[], []]);

  const orphanSelf = reapSeams();
  const lost = run(h, ['reap', '--mine'], { ...orphanSelf, selfPid: 424242 });
  assert.equal(lost.code, 1);
  assert.equal(lost.stderr, 'resources reap: cannot tell which Claude session runs this command; nothing stopped\n');
  assert.deepEqual(orphanSelf.kills, []);

  const other = reapSeams();
  const wrong = run(h, ['reap', '--mine'], { ...other, env: { CLAUDE_PID: '7002' } });
  assert.equal(wrong.code, 1);
  assert.equal(wrong.stderr, "resources reap: CLAUDE_PID 7002 is not this command's Claude process (7001); nothing stopped\n");
  assert.deepEqual(other.kills, []);
  assert.equal(run(h, ['reap', '--mine', '--bogus'], { ...reapSeams() }).code, 1);
});

// ─── Quick 63 (12-31): the slots text ends its last line ───

test('quick 63 3. resources slots text ends with exactly one newline after "Light slots: 0 of N held", so the next output starts its own line; bare resources too', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const text = run(h, ['slots']);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /\nLight slots: 0 of \d+ held\n$/);
  assert.doesNotMatch(text.stdout, /\n\n$/);
  const bare = run(h, []);
  assert.equal(bare.code, 0, bare.stderr);
  assert.match(bare.stdout, /\nLight slots: 0 of \d+ held\n$/);
});

// ─── Quick 63 (12-31): a background session's own helpers ───

/** A home whose only session file is the background session's Claude (20420, session A). */
function bgHome(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeClaudeSession(h.home, { pid: 20420, sessionId: fx.SESSION_A.id, name: 'bg session' });
  return { h, paths: resourcePaths({ home: h.home }) };
}

const BG_PAIRS = [34904, 34906, 49560, 49562, 64872, 64873];

test('quick 63 1a. reap --mine in a background session (launcher claude --bg-pt -> session claude -> wrapper -> git fsmonitor) holds and stops the session\'s own 3 pairs, guards none; never the launcher, the session or this command', (t) => {
  const { h } = bgHome(t);
  const dry = reapSeams({ rows: fx.bgSessionRows({ selfPid: 9100 }) });
  const d = run(h, ['reap', '--mine', '--dry-run', '--json'], { ...dry });
  assert.equal(d.code, 0, d.stderr);
  const j = JSON.parse(d.stdout);
  assert.deepEqual([j.claude_pid, j.plan.pids, j.plan.flagged, j.plan.guarded], [20420, BG_PAIRS, [34906, 49562, 64873], undefined]);
  assert.deepEqual(dry.kills, []);

  const sm = reapSeams({ rows: fx.bgSessionRows({ selfPid: 9100 }) });
  const r = run(h, ['reap', '--mine'], { ...sm });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'stopped 6 of 6 helper processes of this session (6 on TERM, 0 on KILL)\n');
  assert.deepEqual(sm.kills.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p), BG_PAIRS);
  for (const p of [20385, 20420, 9099, 9100]) assert.ok(!sm.kills.some(([k]) => k === p), `pid ${p} is not stopped`);
});

test('quick 63 1g. reap --mine in a background session never stops another session: B\'s Claude under this session\'s loop shell, its helper, a claude binary and its child are spared; the shell, its cat and the 3 pairs stop', (t) => {
  const { h } = bgHome(t);
  fx.writeClaudeSession(h.home, { pid: 7003, sessionId: fx.SESSION_B.id, name: 'B session' });
  const sm = reapSeams({ rows: fx.bgSessionRows({ selfPid: 9100 }), extra: fx.crossSessionRows({ parentPid: 20420 }) });
  const r = run(h, ['reap', '--mine'], { ...sm });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'stopped 8 of 8 helper processes of this session (8 on TERM, 0 on KILL)\n');
  assert.deepEqual(sm.kills.map(([p]) => p).sort((a, b) => a - b), [600, 630, ...BG_PAIRS]);
});

// ─── TRD 100-07: a failing hold in heavy jobs now ───

test('100-07 16b. resources limits names a failing hold in heavy jobs now', (t) => {
  const at40 = `reading at ${hhmm98(NOW - 40000)}, 40 s old`;
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const rec = fx.signalsCapacityFile({ now: NOW, ageSec: 40 });
  rec.reading.swap.used_bytes = Math.round(10.4 * GIB);
  writeCapacity(h, rec);
  bHolder(h);
  const held = run(h, ['limits'], { isAlive: () => true });
  assert.equal(lineOf(held.stdout, 'heavy jobs now:'), `heavy jobs now: held back while 1 heavy job(s) run (swap used 10.4 GiB > 10; ${at40})`);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
