'use strict';

/**
 * Probe readings (TRD 93-02). Every external answer comes from the 93-01 fakes: no real sysctl, docker, ps or du.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { makeScenario, fakeExec } = require('../__fixtures__/resource-shims.cjs');
// TRD 98-01: no case here may reach a real sysctl, vm_stat, docker or ps.
const realExecGuard = fx.forbidRealExec();
const probe = require('./probe.cjs');

const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const IMAGE_SIZE = 1099511627776; // 1 TiB sparse maximum
const IMAGE_BLOCKS = 245931424; // 126 GB allocated
const BSIZE = 4096;

/** A fake fs: the real fs for everything except the Docker image stat and statfs, which answer literals. */
function diskFs({ imagePath, bavail = 58458112, missing = false } = {}) {
  return {
    ...fs,
    statSync(p, ...rest) {
      if (p === imagePath) {
        if (missing) throw Object.assign(new Error(`ENOENT: no such file or directory, stat '${p}'`), { code: 'ENOENT' });
        return { size: IMAGE_SIZE, blocks: IMAGE_BLOCKS };
      }
      return fs.statSync(p, ...rest);
    },
    statfsSync(p) {
      if (p === path.dirname(imagePath)) return { bavail, bsize: BSIZE, blocks: 0, bfree: 0 };
      throw new Error(`unexpected statfs ${p}`);
    },
  };
}

function imagePathFor(home) {
  return path.join(home, 'Library', 'Containers', 'com.docker.docker', 'Data', 'vms', '0', 'data', 'Docker.raw');
}

function writeDockerSettings(home, memoryMiB = 10240) {
  const dir = path.join(home, 'Library', 'Group Containers', 'group.com.docker');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings-store.json'), JSON.stringify({ MemoryMiB: memoryMiB }));
}

function lightScenario(extra = {}) {
  return makeScenario({
    sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }],
    // TRD 95-06: readLight also asks vm_stat for the swap-out counter.
    vm_stat: [{ argv: [], stdout: fx.vmStatText() }],
    docker: [
      {
        argv: fx.DOCKER_PS_ARGV,
        stdout: fx.dockerPsText([{ id: 'c0ffee01', name: 'pg-a', image: 'pgvector/pgvector:pg17', status: 'Up 2 hours', session: fx.SESSION_A.id }]),
      },
    ],
    ...extra,
  });
}

function baseOpts(h, exec, more = {}) {
  return {
    exec,
    fs: diskFs({ imagePath: imagePathFor(h.home) }),
    platform: 'darwin',
    home: h.home,
    env: {},
    now: () => NOW,
    cpus: () => 10,
    ...more,
  };
}

// ─── Task 2: readMemory, treeRss and the Docker disk estimate ───

test('7. readMemory on darwin parses the 2026-12-28 sysctl text with exactly one exec call', () => {
  assert.deepEqual(probe.SYSCTL_ARGV, fx.SYSCTL_ARGV);
  assert.deepEqual(probe.DOCKER_PS_ARGV, fx.DOCKER_PS_ARGV);
  assert.deepEqual(probe.PS_TREE_ARGV, fx.PS_TREE_ARGV);
  const exec = fakeExec(makeScenario({ sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }] }));
  const m = probe.readMemory({ exec, platform: 'darwin', now: () => NOW });
  assert.equal(exec.calls.length, 1);
  assert.equal(m.memory.total_bytes, 34359738368);
  assert.equal(m.memory.available_pct, 40);
  assert.equal(m.memory.available_bytes, 13743895347);
  assert.equal(m.memory.pressure, 'warn');
  assert.equal(m.swap.used_bytes, Math.round(12013.06 * 1048576));
  assert.equal(m.swap.total_bytes, 13312 * 1048576);
  assert.equal(m.cpu.count, 10);
  assert.equal(m.cpu.load1, 5.75);
  assert.equal(m.cpu.load15, 8.06);
  assert.deepEqual(m.errors, []);
  assert.equal(typeof m.took_ms, 'number');
});

test('8. pressure level 4 is critical, 1 is normal, anything else is null', () => {
  const read = (pressure) =>
    probe.readMemory({
      exec: fakeExec(makeScenario({ sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText({ pressure }) }] })),
      platform: 'darwin',
    }).memory.pressure;
  assert.equal(read(4), 'critical');
  assert.equal(read(1), 'normal');
  assert.equal(read(2), 'warn');
  assert.equal(read(3), null);
  const gib = probe.readMemory({
    exec: fakeExec(
      makeScenario({
        sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText().replace(/total = .*\n/, 'total = 2.00G  used = 1.50G  free = 0.50G  (encrypted)\n') }],
      }),
    ),
    platform: 'darwin',
  });
  assert.equal(gib.swap.total_bytes, 2 * 1073741824);
  assert.equal(gib.swap.used_bytes, 1.5 * 1073741824);
});

test('9. readMemory on linux reads MemAvailable and PSI, falling back to available percent', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-proc-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fx.writeProcRoot(root, fx.procFiles({ memTotalKiB: 32768000, memAvailableKiB: 16384000, psiSomeAvg60: 15, load: [1.5, 1.25, 1] }));
  const exec = fakeExec(makeScenario({}));
  const m = probe.readMemory({ exec, platform: 'linux', procRoot: root, cpus: () => 8 });
  assert.equal(exec.calls.length, 0, 'no process spawned on linux');
  assert.equal(m.memory.total_bytes, 32768000 * 1024);
  assert.equal(m.memory.available_bytes, 16384000 * 1024);
  assert.equal(m.memory.available_pct, 50);
  assert.equal(m.memory.pressure, 'warn');
  assert.equal(m.swap.total_bytes, 13631488 * 1024);
  assert.equal(m.swap.used_bytes, (13631488 - 1330114) * 1024);
  assert.deepEqual(m.cpu, { count: 8, load1: 1.5, load5: 1.25, load15: 1 });

  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-proc-'));
  t.after(() => fs.rmSync(bare, { recursive: true, force: true }));
  const files = fx.procFiles({ memTotalKiB: 32768000, memAvailableKiB: 2621440 });
  delete files['pressure/memory'];
  fx.writeProcRoot(bare, files);
  const low = probe.readMemory({ exec, platform: 'linux', procRoot: bare, cpus: () => 8 });
  assert.equal(low.memory.available_pct, 8);
  assert.equal(low.memory.pressure, 'critical');
});

test('10. a sysctl that times out yields null memory fields and one error, never a throw', () => {
  const exec = fakeExec(makeScenario({ sysctl: [{ argv: fx.SYSCTL_ARGV, delay_ms: 5000 }] }));
  const m = probe.readMemory({ exec, platform: 'darwin', cpus: () => 10 });
  assert.deepEqual(m.memory, { total_bytes: null, available_bytes: null, available_pct: null, pressure: null });
  assert.equal(m.swap, null);
  assert.equal(m.cpu.count, 10);
  assert.equal(m.cpu.load15, null);
  assert.equal(m.errors.length, 1);
  assert.equal(m.errors[0].source, 'sysctl');
  assert.match(m.errors[0].message, /timed out/);
});

test('11. treeRss sums a root, its children and grandchildren only', () => {
  const text = fx.psText([
    { pid: 100, ppid: 1, rssKiB: 1000 },
    { pid: 101, ppid: 100, rssKiB: 200 },
    { pid: 102, ppid: 100, rssKiB: 30 },
    { pid: 103, ppid: 101, rssKiB: 4 },
    { pid: 200, ppid: 1, rssKiB: 99999 },
  ]);
  assert.equal(probe.treeRss(text, 100), (1000 + 200 + 30 + 4) * 1024);
  assert.equal(probe.treeRss(text, 101), (200 + 4) * 1024);
  assert.equal(probe.treeRss(text, 555), 0);
  assert.equal(probe.treeRss('', 100), 0);
});

test('12. dockerDiskEstimate takes the smaller of the image headroom and the host free space', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const imagePath = imagePathFor(h.home);
  const est = probe.dockerDiskEstimate({ fs: diskFs({ imagePath }), platform: 'darwin', home: h.home }, {});
  assert.deepEqual(est.disk, {
    max_bytes: IMAGE_SIZE,
    allocated_bytes: IMAGE_BLOCKS * 512,
    host_free_bytes: 58458112 * BSIZE,
    free_estimate_bytes: 58458112 * BSIZE,
    source: 'docker-desktop-image',
  });
  const tight = probe.dockerDiskEstimate({ fs: diskFs({ imagePath, bavail: 2441406 }), platform: 'darwin', home: h.home }, {});
  assert.equal(tight.disk.free_estimate_bytes, 2441406 * BSIZE);
  const missing = probe.dockerDiskEstimate({ fs: diskFs({ imagePath, missing: true }), platform: 'darwin', home: h.home }, {});
  assert.equal(missing.disk, null);
  assert.equal(missing.errors.length, 1);
  assert.equal(missing.errors[0].source, 'docker-disk');
  const custom = '/custom/Docker.raw';
  const viaConfig = probe.dockerDiskEstimate({ fs: diskFs({ imagePath: custom }), platform: 'darwin', home: h.home }, { docker_disk_image: custom });
  assert.equal(viaConfig.disk.max_bytes, IMAGE_SIZE);

  const linuxFs = { statfsSync: (p) => (p === '/var/lib/docker' ? { blocks: 1000, bfree: 400, bavail: 300, bsize: 4096 } : null) };
  const linux = probe.dockerDiskEstimate({ fs: linuxFs, platform: 'linux', home: h.home }, {});
  assert.deepEqual(linux.disk, {
    max_bytes: 1000 * 4096,
    allocated_bytes: 600 * 4096,
    host_free_bytes: 300 * 4096,
    free_estimate_bytes: 300 * 4096,
    source: 'statfs',
  });
});

// ─── Task 3: readLight and readFull ───

test('13. readLight returns a complete schema-1 light reading when every source answers', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeDockerSettings(h.home);
  const exec = fakeExec(lightScenario());
  const r = probe.readLight(baseOpts(h, exec));
  assert.equal(r.schema, 1);
  assert.equal(r.kind, 'light');
  assert.equal(r.platform, 'darwin');
  assert.equal(r.at, '2026-12-28T12:00:00.000Z');
  assert.equal(r.took_ms, 0);
  assert.deepEqual(r.errors, []);
  assert.equal(r.memory.pressure, 'warn');
  assert.equal(r.docker.available, true);
  assert.deepEqual(r.docker.containers, [
    { id: 'c0ffee01', name: 'pg-a', image: 'pgvector/pgvector:pg17', status: 'Up 2 hours', session: fx.SESSION_A.id },
  ]);
  assert.equal(r.docker.vm_memory_bytes, 10240 * 1048576);
  assert.equal(r.docker.disk.source, 'docker-desktop-image');
  assert.equal(r.docker.system_df, null);
  assert.deepEqual(r.slots, { heavy: [], light: [], held_rss_bytes: 0 });
  assert.deepEqual(r.queue, { heavy: 0, light: 0 });
  // TRD 96-03 (named change): the light reading gains `agents`, the machine-wide count, here an empty machine.
  assert.deepEqual(r.agents, { running: 0, by_session: {}, sessions: 0, dead: [] });
  assert.equal(r.worktrees, null);
  // Same keys as the canonical 93-01 shape.
  assert.deepEqual(Object.keys(r).sort(), Object.keys(fx.reading()).sort());
  assert.deepEqual(Object.keys(r.docker).sort(), Object.keys(fx.reading().docker).sort());
});

test('96-03 14. readLight carries the machine\'s agents: 6 running in A and B, 2 live Claude sessions, C dead; an unreadable agents dir is one error', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  writeDockerSettings(h.home);
  const A = fx.SESSION_A.id;
  const B = fx.SESSION_B.id;
  const C = fx.SESSION_C.id;
  const deadPid = fx.deadPid();
  fx.sessionsWithAgents(
    h.stateDir,
    [
      { sessionId: A, claudePid: fx.SESSION_A.claudePid, agents: 2 },
      { sessionId: B, claudePid: fx.SESSION_B.claudePid, agents: 3, pending: 1, stale: 2 },
      { sessionId: C, claudePid: deadPid, agents: 4 },
    ],
    { now: NOW },
  );
  fx.writeClaudeSession(h.home, { pid: fx.SESSION_A.claudePid, sessionId: A });
  fx.writeClaudeSession(h.home, { pid: fx.SESSION_B.claudePid, sessionId: B });
  fx.writeClaudeSession(h.home, { pid: deadPid, sessionId: C });
  fx.writeClaudeSession(h.home, { pid: 1, sessionId: 'reused', fields: { pid: 2 } });
  const r = probe.readLight(baseOpts(h, fakeExec(lightScenario())));
  assert.deepEqual(r.agents, { running: 6, by_session: { [A]: 2, [B]: 4 }, sessions: 2, dead: [C] });
  assert.deepEqual(r.errors, []);

  const agentsDir = path.join(h.stateDir, 'agents');
  fs.rmSync(agentsDir, { recursive: true, force: true });
  fs.writeFileSync(agentsDir, 'not a dir');
  const bad = probe.readLight(baseOpts(h, fakeExec(lightScenario())));
  assert.deepEqual(bad.agents, { running: 0, by_session: {}, sessions: 0, dead: [] });
  assert.deepEqual(bad.errors.map((e) => e.source), ['agents']);
  assert.equal(bad.memory.pressure, 'warn', 'the reading completes');
});

// RES-24 (TRD 95-06 case 4): readLight needs the swap-out counter and sysctl has no documented one, so it runs vm_stat
// exactly once; readMemory (the per-job reading) still makes one sysctl call.
test('14 / 95-06 4. readMemory makes one exec call (sysctl); readLight never runs docker system df or du, and runs vm_stat exactly once', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const mem = fakeExec(lightScenario());
  probe.readMemory(baseOpts(h, mem));
  assert.deepEqual(mem.calls.map((c) => c.tool), ['sysctl']);
  const exec = fakeExec(lightScenario());
  probe.readLight(baseOpts(h, exec));
  assert.ok(exec.calls.length <= 4, JSON.stringify(exec.calls));
  assert.equal(exec.calls.filter((c) => c.tool === 'vm_stat').length, 1);
  for (const c of exec.calls) {
    assert.notEqual(c.tool, 'du');
    assert.ok(!(c.tool === 'docker' && c.argv[0] === 'system'), JSON.stringify(c));
  }
});

test('95-06 1. darwin readLight runs vm_stat once and sets swapouts_bytes and swapins_bytes from the pages and page size', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const exec = fakeExec(lightScenario());
  const r = probe.readLight(baseOpts(h, exec));
  assert.deepEqual(exec.calls.filter((c) => c.tool === 'vm_stat').map((c) => c.argv), [probe.VM_STAT_ARGV]);
  assert.equal(r.swap.swapouts_bytes, 190277902 * 16384);
  assert.equal(r.swap.swapins_bytes, 181003761 * 16384);
  assert.ok(Number.isFinite(r.swap.used_bytes) && Number.isFinite(r.swap.total_bytes), 'swap usage still from sysctl');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(probe.parseVmStat(fx.vmStatText()), { page_size: 16384, swapins: 181003761, swapouts: 190277902 });
  assert.equal(probe.parseVmStat('no counters here\n'), null);
});

test('95-06 2. vm_stat exits 1: counters null, one vm_stat error, memory, swap usage and cpu intact', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const exec = fakeExec(lightScenario({ vm_stat: [{ argv: [], code: 1, stderr: 'vm_stat: broken' }] }));
  const r = probe.readLight(baseOpts(h, exec));
  assert.equal(r.swap.swapouts_bytes, null);
  assert.equal(r.swap.swapins_bytes, null);
  assert.deepEqual(r.errors.map((e) => e.source), ['vm_stat']);
  assert.match(r.errors[0].message, /vm_stat exited 1/);
  assert.equal(r.memory.pressure, 'warn');
  assert.equal(r.memory.available_pct, 40);
  assert.ok(r.swap.used_bytes > 0);
  assert.equal(r.cpu.load15, 8.06);
});

test('95-06 3. linux readLight reads pswpout and pswpin from <procRoot>/vmstat: pages x 4096', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const root = fx.writeProcRoot(path.join(h.home, 'proc'), fx.procFiles());
  const exec = fakeExec(makeScenario({ docker: [{ argv: fx.DOCKER_PS_ARGV, stdout: '' }] }));
  const r = probe.readLight(baseOpts(h, exec, { platform: 'linux', procRoot: root }));
  assert.equal(r.swap.swapouts_bytes, 3400 * 4096);
  assert.equal(r.swap.swapins_bytes, 1200 * 4096);
  assert.equal(exec.calls.filter((c) => c.tool === 'vm_stat').length, 0);
  assert.equal(r.errors.filter((e) => e.source === 'vmstat').length, 0);
  const big = probe.readLight(baseOpts(h, exec, { platform: 'linux', procRoot: root, pageSize: 65536 }));
  assert.equal(big.swap.swapouts_bytes, 3400 * 65536, 'the pageSize seam');
});

test('15. Docker not installed: available false, no containers, the reading still completes', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const base = fakeExec(lightScenario());
  const exec = (cmd, args, o) => {
    if (cmd === 'docker') {
      return { status: null, stdout: '', stderr: '', timedOut: false, error: Object.assign(new Error('spawnSync docker ENOENT'), { code: 'ENOENT' }) };
    }
    return base(cmd, args, o);
  };
  // TRD 100-03 (named change): no known docker path, so the retry after ENOENT never stats the real machine.
  const r = probe.readLight(baseOpts(h, exec, { dockerPaths: [] }));
  assert.equal(r.docker.available, false);
  assert.deepEqual(r.docker.containers, []);
  assert.equal(r.errors.filter((e) => e.source === 'docker-ps').length, 1);
  assert.equal(r.memory.total_bytes, 34359738368, 'memory still read');
});

test('16. two live holders: held_rss_bytes sums both trees from one ps call; no ps without a live holder', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const a = fx.SESSION_A.claudePid;
  const b = fx.SESSION_B.claudePid;
  fx.writeSlotDir(h.heavyDir, 1, { pid: a, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_A.id } });
  fx.writeSlotDir(h.lightDir, 1, { pid: b, meta: { label: 'go test', kind: 'light', session_id: fx.SESSION_B.id } });
  const ps = fx.psText([
    { pid: a, ppid: 1, rssKiB: 1000 },
    { pid: 90001, ppid: a, rssKiB: 3000000 },
    { pid: b, ppid: 1, rssKiB: 500 },
    { pid: 90002, ppid: b, rssKiB: 1000000 },
    { pid: 90003, ppid: 1, rssKiB: 777 },
  ]);
  const exec = fakeExec(lightScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: ps }] }));
  const r = probe.readLight(baseOpts(h, exec));
  assert.equal(exec.calls.filter((c) => c.tool === 'ps').length, 1);
  assert.equal(r.slots.heavy[0].rss_bytes, (1000 + 3000000) * 1024);
  assert.equal(r.slots.light[0].rss_bytes, (500 + 1000000) * 1024);
  assert.equal(r.slots.held_rss_bytes, (1000 + 3000000 + 500 + 1000000) * 1024);

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  fx.writeSlotDir(h2.heavyDir, 1, { pid: fx.deadPid() });
  const exec2 = fakeExec(lightScenario());
  const r2 = probe.readLight(baseOpts(h2, exec2));
  assert.equal(exec2.calls.filter((c) => c.tool === 'ps').length, 0);
  assert.equal(r2.slots.heavy[0].alive, false);
  assert.equal(r2.slots.held_rss_bytes, 0);
});

test('17. wrong-session: holders of A and B keep their own session ids; waiters are counted per kind', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.SESSION_A.claudePid, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_A.id } });
  fx.writeSlotDir(h.heavyDir, 2, { pid: fx.SESSION_B.claudePid, meta: { label: 'npm test', kind: 'heavy', session_id: fx.SESSION_B.id } });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: fx.SESSION_B.claudePid, session_id: fx.SESSION_B.id });
  fx.writeQueueEntry(h.stateDir, 'light', { pid: fx.deadPid(), session_id: fx.SESSION_A.id });
  const ps = fx.psText([
    { pid: fx.SESSION_A.claudePid, ppid: 1, rssKiB: 10 },
    { pid: fx.SESSION_B.claudePid, ppid: 1, rssKiB: 20 },
  ]);
  const r = probe.readLight(baseOpts(h, fakeExec(lightScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: ps }] }))));
  assert.deepEqual(
    r.slots.heavy.map((x) => [x.slot, x.session_id]),
    [
      [1, fx.SESSION_A.id],
      [2, fx.SESSION_B.id],
    ],
  );
  assert.deepEqual(r.queue, { heavy: 1, light: 0 }, 'a dead waiter is not counted');
});

test('18. readFull adds system df rows and worktree sizes; a main checkout (.git directory) is not measured', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const root = path.join(h.home, 'Source', '.df-worktrees');
  const wt1 = path.join(root, 'repo-a', 'one');
  const wt2 = path.join(root, 'two');
  const main = path.join(root, 'main-checkout');
  for (const d of [wt1, wt2]) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '.git'), 'gitdir: /elsewhere\n');
  }
  fs.mkdirSync(path.join(main, '.git'), { recursive: true });
  const dfRows = [
    { Type: 'Images', TotalCount: '12', Active: '3', Size: '9.1GB', Reclaimable: '6GB (65%)' },
    { Type: 'Containers', TotalCount: '4', Active: '1', Size: '120MB', Reclaimable: '80MB (66%)' },
  ];
  const exec = fakeExec(
    lightScenario({
      docker: [
        { argv: fx.DOCKER_PS_ARGV, stdout: '' },
        { argv: fx.DOCKER_DF_ARGV, stdout: fx.dockerSystemDfText(dfRows) },
      ],
      du: [{ argv: ['-sk', wt1, wt2], stdout: fx.duText([{ kib: 2048, path: wt1 }, { kib: 4096, path: wt2 }]) }],
    }),
  );
  const r = probe.readFull(baseOpts(h, exec));
  assert.equal(r.kind, 'full');
  assert.deepEqual(r.docker.system_df, dfRows);
  assert.deepEqual(r.worktrees, {
    roots: [root],
    total_bytes: (2048 + 4096) * 1024,
    top: [
      { path: wt2, bytes: 4096 * 1024 },
      { path: wt1, bytes: 2048 * 1024 },
    ],
  });
  assert.deepEqual(r.errors, []);
  assert.ok(!exec.calls.some((c) => c.tool === 'du' && c.argv.includes(main)));
});

test('19. readFull with docker system df timing out keeps every light field and records one error', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const exec = fakeExec(
    lightScenario({
      docker: [
        { argv: fx.DOCKER_PS_ARGV, stdout: '' },
        { argv: fx.DOCKER_DF_ARGV, delay_ms: 70000 },
      ],
    }),
  );
  const r = probe.readFull(baseOpts(h, exec));
  assert.equal(r.kind, 'full');
  assert.equal(r.docker.system_df, null);
  assert.equal(r.docker.available, true);
  assert.equal(r.memory.total_bytes, 34359738368);
  assert.equal(r.worktrees, null, 'no roots on this fake home');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].source, 'docker-system-df');
});

// ─── TRD 98-01: the pulse (memory pressure, swap and load for the agent gate) ───

test('98-01 13. darwin pulse: exactly sysctl and vm_stat, each with a 1000 ms timeout; memory, cpu and swap-outs filled; the other readings keep 2000 ms', (t) => {
  const s = fx.pulseSeams({ stepMs: 400 });
  const p = probe.readPulse(s);
  assert.equal(probe.PULSE_TIMEOUT_MS, 1000);
  assert.deepEqual(s.calls, [
    { cmd: 'sysctl', args: [...fx.SYSCTL_ARGV], timeout: 1000 },
    { cmd: 'vm_stat', args: [], timeout: 1000 },
  ]);
  assert.deepEqual(Object.keys(p), ['schema', 'at', 'kind', 'platform', 'took_ms', 'memory', 'swap', 'cpu', 'errors']);
  assert.equal(p.schema, 1);
  assert.equal(p.kind, 'pulse');
  assert.equal(p.platform, 'darwin');
  assert.equal(p.at, '2026-12-30T12:00:00.000Z');
  assert.equal(p.took_ms, 800);
  assert.deepEqual(p.memory, { total_bytes: 34359738368, available_bytes: Math.round((34359738368 * 70) / 100), available_pct: 70, pressure: 'normal' });
  assert.deepEqual(p.cpu, { count: 10, load1: 1, load5: 1.2, load15: 1.5 });
  assert.equal(p.swap.swapouts_bytes, 190277902 * 16384);
  assert.equal(p.swap.swapins_bytes, 181003761 * 16384);
  assert.equal(p.swap.used_bytes, 2048 * 1048576);
  assert.deepEqual(p.errors, []);

  // Every existing reading keeps its 2000 ms timeouts: timeoutMs is only the pulse's.
  const seen = [];
  const recorder = (cmd, args, o) => {
    seen.push([cmd, o.timeout]);
    return { status: 0, stdout: cmd === 'sysctl' ? fx.sysctlText() : cmd === 'vm_stat' ? fx.vmStatText() : '', stderr: '', timedOut: false };
  };
  probe.readMemory({ exec: recorder, platform: 'darwin', now: () => NOW });
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  probe.readLight(baseOpts(h, recorder));
  assert.deepEqual(seen.filter(([cmd]) => cmd === 'sysctl' || cmd === 'vm_stat'), [
    ['sysctl', 2000],
    ['sysctl', 2000],
    ['vm_stat', 2000],
  ]);
});

test('98-01 14. linux pulse: memory, pressure, load and pswpout from <procRoot> with zero exec calls', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const root = fx.writeProcRoot(path.join(h.home, 'proc'), fx.procFiles({ psiSomeAvg60: 45, load: [6.5, 5, 4] }));
  const calls = [];
  const exec = (cmd) => {
    calls.push(cmd);
    throw new Error(`no exec on linux: ${cmd}`);
  };
  const p = probe.readPulse({ exec, platform: 'linux', procRoot: root, cpus: () => 8, now: () => NOW });
  assert.deepEqual(calls, []);
  assert.equal(p.kind, 'pulse');
  assert.equal(p.platform, 'linux');
  assert.equal(p.memory.total_bytes, 32768000 * 1024);
  assert.equal(p.memory.pressure, 'critical', 'PSI some avg60 45 is critical');
  assert.deepEqual(p.cpu, { count: 8, load1: 6.5, load5: 5, load15: 4 });
  assert.equal(p.swap.swapouts_bytes, 3400 * 4096);
  assert.equal(p.swap.used_bytes, (13631488 - 1330114) * 1024);
  assert.deepEqual(p.errors, []);
});

test('98-01 15. failure: sysctl times out and vm_stat exits 1: memory and load null, two errors, no throw', () => {
  const s = fx.pulseSeams({ sysctl: 'timeout', vmStat: 'fail' });
  let p;
  assert.doesNotThrow(() => {
    p = probe.readPulse(s);
  });
  assert.deepEqual(p.memory, { total_bytes: null, available_bytes: null, available_pct: null, pressure: null });
  assert.equal(p.cpu.load1, null);
  assert.equal(p.cpu.count, 10, 'the cpu count still comes from the seam');
  assert.equal(p.swap.swapouts_bytes, null);
  assert.deepEqual(p.errors, [
    { source: 'sysctl', message: 'sysctl timed out after 1000 ms' },
    { source: 'vm_stat', message: 'vm_stat exited 1: vm_stat: failed' },
  ]);
  assert.deepEqual(
    s.calls.map((c) => [c.cmd, c.timeout]),
    [
      ['sysctl', 1000],
      ['vm_stat', 1000],
    ],
  );
  const thrown = probe.readPulse({ ...fx.pulseSeams(), exec: () => { throw new Error('spawn blew up'); } });
  assert.deepEqual(thrown.errors.map((e) => e.source), ['memory', 'swap-counters']);
  assert.equal(thrown.memory.pressure, null);
});

// Keep this case last (TRD 98-01 case 18).
// ─── TRD 100-03: docker found after ENOENT; containers charged once ───

const ENOENT_RES = () => ({ status: null, stdout: '', stderr: '', timedOut: false, error: Object.assign(new Error('spawnSync docker ENOENT'), { code: 'ENOENT' }) });

function twoContainerScenario() {
  return lightScenario({
    docker: [
      {
        argv: fx.DOCKER_PS_ARGV,
        stdout: fx.dockerPsText([
          { id: 'c0ffee01', name: 'pg-a', image: 'pgvector/pgvector:pg17', status: 'Up 2 hours', session: fx.SESSION_A.id },
          { id: 'c0ffee02', name: 'redis-b', image: 'redis:7', status: 'Up 5 minutes' },
        ]),
      },
    ],
  });
}

test('100-03 1. launchd: the bare docker gives ENOENT, so the reading runs the known path once and counts its containers', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const cli = path.join(h.home, 'bin', 'docker');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, '');
  const base = fakeExec(twoContainerScenario());
  const dockerCalls = [];
  const exec = (cmd, args, o) => {
    if (path.basename(String(cmd)) === 'docker') dockerCalls.push(String(cmd));
    if (cmd === 'docker') return ENOENT_RES();
    return base(cmd, args, o);
  };
  const r = probe.readLight(baseOpts(h, exec, { dockerPaths: [cli] }));
  assert.deepEqual(dockerCalls, ['docker', cli], 'the bare name, then the known path once');
  assert.equal(r.docker.available, true);
  assert.equal(r.docker.cli, cli);
  assert.equal(r.docker.containers.length, 2);
  assert.deepEqual(r.errors.filter((e) => e.source === 'docker-ps'), []);
});

test('100-03 2. not installed: ENOENT and no known path: available false, the same error text, cli null', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const base = fakeExec(lightScenario());
  const exec = (cmd, args, o) => (path.basename(String(cmd)) === 'docker' ? ENOENT_RES() : base(cmd, args, o));
  const r = probe.readLight(baseOpts(h, exec, { dockerPaths: [] }));
  assert.equal(r.docker.available, false);
  assert.equal(r.docker.cli, null);
  assert.deepEqual(r.errors.filter((e) => e.source === 'docker-ps').map((e) => e.message), ['docker is not installed (ENOENT)']);
  // A known path that is not there is never run.
  const calls = [];
  const exec2 = (cmd, args, o) => {
    if (path.basename(String(cmd)) === 'docker') calls.push(String(cmd));
    return path.basename(String(cmd)) === 'docker' ? ENOENT_RES() : base(cmd, args, o);
  };
  const r2 = probe.readLight(baseOpts(h, exec2, { dockerPaths: [path.join(h.home, 'nowhere', 'docker')] }));
  assert.deepEqual(calls, ['docker']);
  assert.equal(r2.docker.available, false);
});

test('100-03 3. on PATH: the bare docker answers, so no known path is looked at and docker runs once', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const base = diskFs({ imagePath: imagePathFor(h.home) });
  const looked = [];
  const spyFs = {
    ...base,
    existsSync: (p) => {
      looked.push(String(p));
      return fs.existsSync(p);
    },
  };
  const exec = fakeExec(twoContainerScenario());
  // The default dockerPaths (no seam): none of them may be looked at.
  const r = probe.readLight({ ...baseOpts(h, exec), fs: spyFs });
  assert.deepEqual(looked.filter((p) => path.basename(p) === 'docker'), []);
  assert.equal(exec.calls.filter((c) => c.tool === 'docker').length, 1);
  assert.equal(r.docker.cli, 'docker');
  assert.equal(r.docker.containers.length, 2);
});

test('100-03 4. held memory charges each fresh container once (heavy first, slot order); a stale sample or a dead holder adds 0', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const a = fx.SESSION_A.claudePid;
  const b = fx.SESSION_B.claudePid;
  const fresh = NOW - 30000;
  fx.writeSlotDir(h.heavyDir, 1, { pid: a, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_A.id, containers: fx.containersMeta({ items: [{ id: 'c1', gib: 1 }], sampledAt: fresh }) } });
  fx.writeSlotDir(h.heavyDir, 2, {
    pid: b,
    meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_B.id, containers: fx.containersMeta({ items: [{ id: 'c1', gib: 1 }, { id: 'c2', gib: 0.5 }], sampledAt: fresh }) },
  });
  const ps = fx.psText([
    { pid: a, ppid: 1, rssKiB: 1048576 },
    { pid: b, ppid: 1, rssKiB: 1048576 },
  ]);
  const r = probe.readLight(baseOpts(h, fakeExec(lightScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: ps }] }))));
  assert.equal(r.slots.held_rss_bytes, 3.5 * fx.GIB, 'two trees, c1 once, c2');
  assert.equal(r.slots.heavy[0].containers_bytes, 1 * fx.GIB);
  assert.equal(r.slots.heavy[1].containers_bytes, 0.5 * fx.GIB);
  assert.equal(r.slots.heavy[0].rss_bytes, 1 * fx.GIB, 'the tree stays the tree');

  const h2 = fx.makeResourceHome();
  t.after(h2.cleanup);
  fx.writeSlotDir(h2.heavyDir, 1, { pid: a, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_A.id, containers: fx.containersMeta({ items: [{ id: 'c1', gib: 1 }], sampledAt: NOW - 5 * 60000 }) } });
  fx.writeSlotDir(h2.heavyDir, 2, { pid: fx.deadPid(), meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_B.id, containers: fx.containersMeta({ items: [{ id: 'c2', gib: 2 }], sampledAt: fresh }) } });
  const ps2 = fx.psText([{ pid: a, ppid: 1, rssKiB: 1048576 }]);
  const r2 = probe.readLight(baseOpts(h2, fakeExec(lightScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: ps2 }] }))));
  assert.equal(r2.slots.held_rss_bytes, 1 * fx.GIB, 'the tree only');
  assert.equal(r2.slots.heavy[0].containers_bytes, 0, 'a 5-minute-old sample');
  assert.equal(r2.slots.heavy[1].containers_bytes, 0, 'a dead holder');
});

// ─── TRD 100-07: free memory from vm_stat (free + inactive + speculative) ───

test('100-07 12. vm_stat free 10000, inactive 50000, speculative 2000 pages of 16384 on 32 GiB: vm_free_bytes and vm_free_pct 3 in the pulse and the light reading; without the inactive line neither key', (t) => {
  const answer = (vm) => (cmd) => ({ status: 0, stdout: cmd === 'sysctl' ? fx.sysctlText() : cmd === 'vm_stat' ? vm : '', stderr: '', timedOut: false });
  const full = answer(fx.vmStatText({ free: 10000, inactive: 50000, speculative: 2000 }));
  const p = probe.readPulse({ exec: full, platform: 'darwin', now: () => NOW, cpus: () => 10 });
  assert.equal(p.memory.vm_free_bytes, 62000 * 16384);
  assert.equal(p.memory.vm_free_pct, 3);
  assert.equal(p.swap.swapouts_bytes, 190277902 * 16384, 'the counters as before');
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const r = probe.readLight(baseOpts(h, (cmd, args, o) => (cmd === 'sysctl' || cmd === 'vm_stat' ? full(cmd) : { status: 1, stdout: '', stderr: 'none', timedOut: false })));
  assert.deepEqual([r.memory.vm_free_bytes, r.memory.vm_free_pct], [62000 * 16384, 3]);
  const partial = probe.readPulse({ exec: answer(fx.vmStatText({ free: 10000, speculative: 2000 })), platform: 'darwin', now: () => NOW, cpus: () => 10 });
  assert.equal('vm_free_bytes' in partial.memory, false);
  assert.equal('vm_free_pct' in partial.memory, false);
  const root = fx.writeProcRoot(path.join(h.home, 'proc'), fx.procFiles({ memTotalKiB: 32768000, memAvailableKiB: 4096000 }));
  const lin = probe.readPulse({ exec: () => { throw new Error('no exec on linux'); }, platform: 'linux', procRoot: root, cpus: () => 8, now: () => NOW });
  assert.equal(lin.memory.vm_free_pct, 12.5, 'Linux: MemAvailable over MemTotal');
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});

// ─── TRD 100-06: the hung step ───

test('100-06 15. readLight({hung: true}) takes one HUNG ps (timeout 3000), keeps the record (no baseline) and hands the full result to onHung; without hung: no call, no key; ps exiting 1: one ps-hung error, hung null, the rest as before', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: fx.SESSION_A.id, name: 'Biz org API' });
  const rows = [
    { pid: 6000, ppid: 1, elapsedS: 30 * 86400, cpuS: 12, rssKiB: 4000, command: '-zsh' },
    { pid: 7001, ppid: 6000, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
    ...fx.fsmonitorRows({ claudePid: 7001, n: 2, firstPid: 1000, ageMin: 90 }),
  ];
  const seams = fx.machineSeams();
  const HUNG = fx.HUNG_PS_ARGV.join(' ');
  const timeouts = [];
  const answer = (status) => (cmd, args = [], o = {}) => {
    if (path.basename(String(cmd)) === 'ps' && args.join(' ') === HUNG) {
      timeouts.push(o.timeout);
      return status === 0 ? { status: 0, stdout: fx.procTable(rows), stderr: '' } : { status: 1, stdout: '', stderr: 'ps: boom\n' };
    }
    return seams.exec(cmd, args, o);
  };
  const opts = (exec, more = {}) => ({ exec, fs, platform: 'darwin', home: h.home, env: {}, now: () => NOW, cpus: () => 10, procRoot: '/nonexistent-proc', ...more });
  let full = null;
  const r = probe.readLight(opts(answer(0), { hung: true, hungBaseline: {}, onHung: (d) => { full = d; } }));
  assert.deepEqual(timeouts, [3000]);
  assert.equal(r.hung.schema, 1);
  assert.deepEqual([r.hung.sessions[0].session_id, r.hung.sessions[0].count], [fx.SESSION_A.id, 2]);
  assert.equal(r.hung.baseline, undefined);
  assert.ok(full && full.baseline && full.baseline[1001], 'the full result carries the baseline');

  timeouts.length = 0;
  const plain = probe.readLight(opts(answer(0)));
  assert.deepEqual(timeouts, []);
  assert.equal('hung' in plain, false);

  const bad = probe.readLight(opts(answer(1), { hung: true }));
  assert.equal(bad.hung, null);
  assert.deepEqual(bad.errors.filter((e) => e.source === 'ps-hung').length, 1);
  assert.deepEqual(bad.errors.filter((e) => e.source !== 'ps-hung'), r.errors);
});
