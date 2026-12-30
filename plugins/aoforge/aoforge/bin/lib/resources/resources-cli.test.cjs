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
  assert.match(r.stdout, /^agents per session 8 {2}agents_per_session 8: share of 8 across 1 session\(s\) \(at least 1\)/m);
  assert.match(r.stdout, /^state normal/m);
  assert.match(r.stdout, /memory pressure warn ignored \(no reading 10 min to 3 h old; 40% free\)/);
  const j = run(h, ['check', '--json']);
  assert.equal(j.code, 0);
  const rec = JSON.parse(j.stdout);
  assert.equal(rec.limits.heavy_slots, 1);
  // RES-23 (TRD 95-05): install-heavy joins the subcommands.
  assert.deepEqual(cli.SUBCOMMANDS, ['check', 'limits', 'slots', 'schedule', 'install-heavy']);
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

test('16. resources limits: the defaults sentence without a check; the 24 h summary and job lines with history', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const none = run(h, ['limits']);
  assert.equal(none.code, 0);
  assert.match(none.stdout, /no capacity check yet; using defaults heavy 2, light 1, agents 1/);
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
  assert.match(lines[0], /no capacity check yet; using defaults heavy 2, light 1, agents 1/);
  assert.deepEqual(lines.slice(1, 4), ['heavy slots 2', 'light slots 1', 'agents per session 1']);
  assert.equal(lines[4], '');
  assert.equal(lines.slice(5).join('\n'), text.stdout, 'the slots view follows the summary');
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

// Keep this case last (TRD 95-02).
test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
