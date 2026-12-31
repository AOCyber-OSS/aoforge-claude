'use strict';

/**
 * Machine readings for the capacity check and the heavy-job limiter (TRD 93-02).
 *
 *   readMemory(opts)  the ~20 ms reading a job takes at start: one `sysctl` call on macOS, /proc reads on Linux.
 *   readPulse(opts)   the agent gate's pulse (TRD 98-01): readMemory plus the swap-out counter, `sysctl` and
 *                     `vm_stat` only on macOS (1 s timeout each), /proc on Linux; written nowhere.
 *   readLight(opts)   the hourly reading (well under 1 s): memory, swap (with the cumulative swap-out and swap-in
 *                     counters from one `vm_stat`, or /proc/vmstat on Linux: TRD 95-06), CPU, load, `docker ps`, the Docker VM
 *                     memory, a Docker free-disk estimate that never asks Docker, the slot holders with their
 *                     process-tree RSS (one `ps` call) and the live waiter counts. Never `docker system df`.
 *   readFull(opts)    the daily reading: readLight plus `docker system df` and `du -sk` of every worktree.
 *
 * Every reading has the schema-1 shape documented in the 93-01 resource fixtures, and none throws: a source
 * that fails becomes null fields plus `{source, message}` in `errors`. Everything is injected (exec, fs, platform,
 * procRoot, home, env, now, cpus) so tests run on the 93-01 fakes only.
 *
 * Containers (TRD 100-03, P-56): `docker` is run by its bare name first; only when that gives ENOENT (launchd's PATH
 * has no docker) are the known install paths (`dockerPaths`, a seam of the probe, the runner and the capacity check)
 * looked at, each once, and the first that runs is the reading's `docker.cli`. runDocker and runDockerAsync share that
 * rule; the runner's container sampler uses the async one with DOCKER_JOB_PS_ARGV and `docker stats` (3 s each). The
 * light reading's held memory adds each running job's fresh container sample (meta `containers`, at most 120 s old),
 * each container id once, heavy slots first.
 */

const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFile } = require('child_process');
const { resourcePaths, resourceConfig } = require('./paths.cjs');
const { listHolders, listWaiters } = require('./slot-dirs.cjs');

const SYSCTL_ARGV = Object.freeze([
  '-n',
  'hw.memsize',
  'hw.ncpu',
  'kern.memorystatus_level',
  'kern.memorystatus_vm_pressure_level',
  'vm.swapusage',
  'vm.loadavg',
]);
const PS_TREE_ARGV = Object.freeze(['-axo', 'pid=,ppid=,rss=']);
// TRD 95-06: `vm_stat` (no arguments) for the cumulative swap-out and swap-in page counters, in the light reading only.
const VM_STAT_ARGV = Object.freeze([]);
const VM_STAT_TIMEOUT_MS = 2000;
// Linux /proc/vmstat counts pages; 4096 bytes is the x86-64 page size (arm64 kernels may use 16 or 64 KiB: pageSize seam).
const LINUX_PAGE_SIZE = 4096;
const DOCKER_PS_ARGV = Object.freeze([
  'ps',
  '--no-trunc',
  '--format',
  '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Label "aoforge.session"}}',
]);

// TRD 100-03: the container sampler's listing (id, creation time, the aoforge.session label) and its stats argv.
const DOCKER_JOB_PS_ARGV = Object.freeze(['ps', '--no-trunc', '--format', '{{.ID}}\t{{.CreatedAt}}\t{{.Label "aoforge.session"}}']);
const DOCKER_STATS_ARGV = Object.freeze(['stats', '--no-stream', '--no-trunc', '--format', '{{.ID}}\t{{.MemUsage}}']);
// A container sample counts in the reading's held memory while at most this old.
const CONTAINER_FRESH_MS = 120000;

const SYSCTL_TIMEOUT_MS = 2000;
// TRD 98-01 (P-45): each command of the agent gate's pulse gets 1 s, so a pulse costs at most 2 s.
const PULSE_TIMEOUT_MS = 1000;
const DOCKER_PS_TIMEOUT_MS = 3000;
const PS_TIMEOUT_MS = 2000;
const DOCKER_DF_TIMEOUT_MS = 60000;
const DU_TIMEOUT_MS = 300000;
const DU_BATCH = 200;
const TOP_WORKTREES = 20;

const PRESSURE_LEVELS = Object.freeze({ 1: 'normal', 2: 'warn', 4: 'critical' });
const UNITS = Object.freeze({ K: 1024, M: 1048576, G: 1073741824, T: 1099511627776 });

function realExec(cmd, args, { timeout = 3000, maxBuffer = 1048576 } = {}) {
  // TRD 100-06: the hung table (`ps -axww`) passes a larger maxBuffer; every other call keeps Node's 1 MiB.
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    status: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error,
    timedOut: !!(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

/**
 * TRD 100-03: the async exec `(cmd, args, {timeout}) -> Promise<{status, stdout, stderr, timedOut}>` over execFile
 * (SIGKILL at the timeout). An exit code resolves; a spawn error (ENOENT) or the timeout rejects (code ETIMEDOUT).
 */
function realExecAsync(cmd, args, { timeout = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 4 * 1048576 }, (err, stdout, stderr) => {
      if (!err) return resolve({ status: 0, stdout: stdout || '', stderr: stderr || '', timedOut: false });
      if (Number.isInteger(err.code)) return resolve({ status: err.code, stdout: stdout || '', stderr: stderr || '', timedOut: false });
      if (err.killed && !err.code) return reject(Object.assign(new Error(`${cmd} timed out after ${timeout} ms`), { code: 'ETIMEDOUT' }));
      return reject(err);
    });
  });
}

/** The known docker install paths, looked at only after the bare `docker` gave ENOENT (TRD 100-03). */
function defaultDockerPaths(home) {
  const h = home || os.homedir();
  return [
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    path.join(h, '.docker', 'bin', 'docker'),
    '/Applications/Docker.app/Contents/Resources/bin/docker',
    path.join(h, '.orbstack', 'bin', 'docker'),
    '/usr/bin/docker',
  ];
}

function withDefaults(opts = {}) {
  return {
    // Looked up when a reading runs, so a test guard that replaces `probe.realExec` covers this module too (95-02).
    exec: opts.exec || ((cmd, args, o) => module.exports.realExec(cmd, args, o)),
    fs: opts.fs || nodeFs,
    platform: opts.platform || process.platform,
    procRoot: opts.procRoot || '/proc',
    home: opts.home,
    env: opts.env || {},
    now: opts.now || (() => Date.now()),
    cpus: opts.cpus || (() => os.cpus().length),
    // TRD 96-03: the liveness check of the agents step (slot-dirs isAlive, looked up when it runs).
    isAlive: opts.isAlive || ((pid) => require('./slot-dirs.cjs').isAlive(pid)),
    config: opts.config,
    pageSize: Number.isInteger(opts.pageSize) && opts.pageSize > 0 ? opts.pageSize : LINUX_PAGE_SIZE,
    // TRD 98-01: the pulse's shorter exec timeout for sysctl and vm_stat. Undefined unless a caller passes it, so
    // every other reading keeps its 2000 ms constants.
    timeoutMs: opts.timeoutMs,
    // TRD 100-03: the docker CLI seams. Looked up when used, like exec, so a test guard covers realExecAsync too.
    execAsync: opts.execAsync || ((cmd, args, o) => module.exports.realExecAsync(cmd, args, o)),
    dockerCli: opts.dockerCli,
    dockerPaths: Array.isArray(opts.dockerPaths) ? opts.dockerPaths : defaultDockerPaths(opts.home),
    // TRD 100-06: the hung step runs only for the capacity check (never an inline reading or the pulse).
    hung: opts.hung === true,
    hungBaseline: opts.hungBaseline,
    hungBaselineAt: opts.hungBaselineAt,
    onHung: opts.onHung,
  };
}

const isEnoent = (res) => Boolean(res && res.error && res.error.code === 'ENOENT');
// A known path "runs" unless spawning it failed (ENOENT, EACCES): a timeout or an exit code means it ran.
const didNotRun = (res) => Boolean(res && res.error && res.error.code !== 'ETIMEDOUT' && !res.timedOut);

function dockerCandidates(o, first) {
  const fsx = o.fs || nodeFs;
  const list = Array.isArray(o.dockerPaths) ? o.dockerPaths : defaultDockerPaths(o.home);
  return list.filter((p) => {
    if (!p || p === first) return false;
    try {
      return fsx.existsSync(p);
    } catch {
      return false;
    }
  });
}

/**
 * Run docker `args` (TRD 100-03) -> `{res, cli}`: `o.dockerCli || 'docker'` first; on ENOENT each `dockerPaths` entry
 * that exists, once, and the first that runs. `cli` is null when none ran (`res` is then the first ENOENT).
 */
function runDocker(o, args, timeout) {
  const first = o.dockerCli || 'docker';
  const res = o.exec(first, args.slice(), { timeout });
  if (!isEnoent(res)) return { res, cli: first };
  for (const p of dockerCandidates(o, first)) {
    const r = o.exec(p, args.slice(), { timeout });
    if (!didNotRun(r)) return { res: r, cli: p };
  }
  return { res, cli: null };
}

/** runDocker over `o.execAsync`; a rejection becomes `{status: null, error, timedOut}`. Never rejects. */
async function runDockerAsync(o, args, timeout) {
  const execAsync = o.execAsync || ((cmd, a, x) => module.exports.realExecAsync(cmd, a, x));
  const one = async (cli) => {
    try {
      return await execAsync(cli, args.slice(), { timeout });
    } catch (err) {
      return { status: null, stdout: '', stderr: '', error: err, timedOut: Boolean(err && err.code === 'ETIMEDOUT') };
    }
  };
  const first = o.dockerCli || 'docker';
  const res = await one(first);
  if (!isEnoent(res)) return { res, cli: first };
  for (const p of dockerCandidates(o, first)) {
    const r = await one(p);
    if (!didNotRun(r)) return { res: r, cli: p };
  }
  return { res, cli: null };
}

/** `2026-12-30 17:08:12 -0500 EST` -> epoch ms, or null for a line that does not parse (never charged). */
function parseDockerCreated(text) {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})/.exec(String(text || '').trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`);
  return Number.isFinite(ms) ? ms : null;
}

const MEM_UNITS = { B: 1, KiB: 1024, MiB: 1048576, GiB: 1073741824, TiB: 1099511627776, kB: 1000, MB: 1e6, GB: 1e9 };

/** `1.234GiB / 7.654GiB` -> bytes used (the part before ` / `); an unknown unit or text is 0. */
function parseMemUsage(text) {
  const used = String(text || '').split(' / ')[0].trim();
  const m = /^([\d.]+)\s*([A-Za-z]+)$/.exec(used);
  if (!m || !Object.prototype.hasOwnProperty.call(MEM_UNITS, m[2])) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) ? Math.round(n * MEM_UNITS[m[2]]) : 0;
}

/** `vm_stat` text -> `{page_size, swapins, swapouts}` (pages), or null without a page size or a Swapouts line. */
/** TRD 100-07: the memory reading plus vm_free_bytes and vm_free_pct (one decimal), when vm_stat had all three lines. */
function withVmFree(memory, counters) {
  const free = counters && counters.vm_free_bytes;
  if (!memory || !Number.isFinite(free) || !Number.isFinite(memory.total_bytes) || memory.total_bytes <= 0) return memory;
  return { ...memory, vm_free_bytes: free, vm_free_pct: Math.round((free / memory.total_bytes) * 1000) / 10 };
}

const PAGES_RE = Object.freeze({
  free: /^Pages free:\s+(\d+)\.?\s*$/m,
  inactive: /^Pages inactive:\s+(\d+)\.?\s*$/m,
  speculative: /^Pages speculative:\s+(\d+)\.?\s*$/m,
});

function parseVmStat(text) {
  const s = String(text || '');
  const ps = /page size of (\d+) bytes/.exec(s);
  const out = /^Swapouts:\s+(\d+)\.?\s*$/m.exec(s);
  const inn = /^Swapins:\s+(\d+)\.?\s*$/m.exec(s);
  if (!ps || !out) return null;
  // TRD 100-07: free + inactive + speculative pages (the free-memory hold), only when all three lines are there.
  const parts = Object.values(PAGES_RE).map((re) => {
    const m = re.exec(s);
    return m ? Number(m[1]) : null;
  });
  const freePages = parts.every((x) => x !== null) ? parts.reduce((a, b) => a + b, 0) : null;
  const v = { page_size: Number(ps[1]), swapins: inn ? Number(inn[1]) : null, swapouts: Number(out[1]) };
  if (freePages !== null) v.free_pages = freePages;
  return v;
}

/**
 * The cumulative swap counters, in bytes since boot: `{swapouts_bytes, swapins_bytes}` (null when unreadable).
 * darwin: one `vm_stat`; linux: `<procRoot>/vmstat` pswpout/pswpin x pageSize. Failures go to `errors`.
 */
function readSwapCounters(o, errors) {
  const none = { swapouts_bytes: null, swapins_bytes: null };
  if (o.platform === 'darwin') {
    const timeout = o.timeoutMs || VM_STAT_TIMEOUT_MS;
    const res = o.exec('vm_stat', [...VM_STAT_ARGV], { timeout });
    const failure = execFailure('vm_stat', res, timeout);
    if (failure) {
      errors.push({ source: 'vm_stat', message: failure });
      return none;
    }
    const v = parseVmStat(res.stdout);
    if (!v) {
      errors.push({ source: 'vm_stat', message: 'no page size or Swapouts line' });
      return none;
    }
    const c = { swapouts_bytes: v.swapouts * v.page_size, swapins_bytes: v.swapins === null ? null : v.swapins * v.page_size };
    // TRD 100-07: not a swap counter (not enumerable, so the swap object is unchanged): withVmFree moves it to memory.
    if (Number.isFinite(v.free_pages)) Object.defineProperty(c, 'vm_free_bytes', { value: v.free_pages * v.page_size, enumerable: false });
    return c;
  }
  if (o.platform === 'linux') {
    let text;
    try {
      text = o.fs.readFileSync(path.join(o.procRoot, 'vmstat'), 'utf-8');
    } catch {
      errors.push({ source: 'vmstat', message: `cannot read ${path.join(o.procRoot, 'vmstat')}` });
      return none;
    }
    const n = (key) => {
      const m = new RegExp(`^${key} (\\d+)$`, 'm').exec(text);
      return m ? Number(m[1]) * o.pageSize : null;
    };
    const out = { swapouts_bytes: n('pswpout'), swapins_bytes: n('pswpin') };
    if (out.swapouts_bytes === null) errors.push({ source: 'vmstat', message: 'no pswpout line' });
    return out;
  }
  return none;
}

function safeCpus(cpus) {
  try {
    const n = cpus();
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Why an exec result is not a usable answer, or null when it is. */
function execFailure(cmd, res, timeout) {
  if (!res) return `${cmd} returned nothing`;
  if (res.timedOut) return `${cmd} timed out after ${timeout} ms`;
  if (res.error) return `${cmd} failed: ${res.error.code || res.error.message}`;
  if (res.status !== 0) return `${cmd} exited ${res.status}: ${String(res.stderr || '').trim().slice(0, 200)}`;
  return null;
}

function nullMemory() {
  return { total_bytes: null, available_bytes: null, available_pct: null, pressure: null };
}

function nullCpu(cpus) {
  return { count: safeCpus(cpus), load1: null, load5: null, load15: null };
}

function parseLoad(text) {
  const m = /([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(String(text || ''));
  if (!m) return null;
  return { load1: Number(m[1]), load5: Number(m[2]), load15: Number(m[3]) };
}

function sizeBytes(n, unit) {
  return Math.round(Number(n) * (UNITS[unit] || 1));
}

function readDarwin(o, errors) {
  const timeout = o.timeoutMs || SYSCTL_TIMEOUT_MS;
  const res = o.exec('sysctl', SYSCTL_ARGV.slice(), { timeout });
  const failure = execFailure('sysctl', res, timeout);
  if (failure) {
    errors.push({ source: 'sysctl', message: failure });
    return { memory: nullMemory(), swap: null, cpu: nullCpu(o.cpus) };
  }
  const lines = String(res.stdout).split('\n');
  const total = Number(lines[0]);
  const ncpu = Number(lines[1]);
  const level = Number(lines[2]);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(level)) {
    errors.push({ source: 'sysctl', message: 'sysctl output unreadable' });
    return { memory: nullMemory(), swap: null, cpu: nullCpu(o.cpus) };
  }
  const memory = {
    total_bytes: total,
    available_bytes: Math.round((total * level) / 100),
    available_pct: level,
    pressure: PRESSURE_LEVELS[Number(lines[3])] || null,
  };
  const sm = /total = ([\d.]+)([KMGT])\s+used = ([\d.]+)([KMGT])/.exec(lines[4] || '');
  const swap = sm ? { total_bytes: sizeBytes(sm[1], sm[2]), used_bytes: sizeBytes(sm[3], sm[4]) } : null;
  if (!sm) errors.push({ source: 'sysctl', message: 'vm.swapusage unreadable' });
  const load = parseLoad(lines[5]);
  const cpu = {
    count: Number.isInteger(ncpu) && ncpu > 0 ? ncpu : safeCpus(o.cpus),
    load1: load ? load.load1 : null,
    load5: load ? load.load5 : null,
    load15: load ? load.load15 : null,
  };
  return { memory, swap, cpu };
}

function readLinux(o, errors) {
  const read = (rel) => {
    try {
      return o.fs.readFileSync(path.join(o.procRoot, rel), 'utf-8');
    } catch {
      return null;
    }
  };
  let memory = nullMemory();
  let swap = null;
  const meminfo = read('meminfo');
  if (meminfo === null) {
    errors.push({ source: 'meminfo', message: `cannot read ${path.join(o.procRoot, 'meminfo')}` });
  } else {
    const kib = (key) => {
      const m = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(meminfo);
      return m ? Number(m[1]) : null;
    };
    const total = kib('MemTotal');
    const avail = kib('MemAvailable');
    if (total && avail !== null) {
      const pct = Math.round((avail / total) * 1000) / 10;
      memory = { total_bytes: total * 1024, available_bytes: avail * 1024, available_pct: pct, pressure: null };
      // TRD 100-07: the free-memory hold's percent; on Linux it is MemAvailable over MemTotal.
      memory.vm_free_pct = pct;
      const psi = read('pressure/memory');
      const pm = psi && /^some avg10=[\d.]+ avg60=([\d.]+)/m.exec(psi);
      if (pm) {
        const avg60 = Number(pm[1]);
        memory.pressure = avg60 >= 40 ? 'critical' : avg60 >= 10 ? 'warn' : 'normal';
      } else {
        memory.pressure = pct < 10 ? 'critical' : pct < 20 ? 'warn' : 'normal';
      }
    } else {
      errors.push({ source: 'meminfo', message: 'MemTotal or MemAvailable missing' });
    }
    const swapTotal = kib('SwapTotal');
    const swapFree = kib('SwapFree');
    if (swapTotal !== null && swapFree !== null) swap = { total_bytes: swapTotal * 1024, used_bytes: (swapTotal - swapFree) * 1024 };
  }
  const loadText = read('loadavg');
  const load = parseLoad(loadText);
  if (!load) errors.push({ source: 'loadavg', message: `cannot read ${path.join(o.procRoot, 'loadavg')}` });
  const cpu = { count: safeCpus(o.cpus), load1: load ? load.load1 : null, load5: load ? load.load5 : null, load15: load ? load.load15 : null };
  return { memory, swap, cpu };
}

function readOther(o, errors) {
  errors.push({ source: 'platform', message: `no pressure reading on ${o.platform}: memory from os.totalmem/os.freemem` });
  const total = os.totalmem();
  const free = os.freemem();
  const load = os.loadavg();
  return {
    memory: { total_bytes: total, available_bytes: free, available_pct: Math.round((free / total) * 1000) / 10, pressure: null },
    swap: null,
    cpu: { count: safeCpus(o.cpus), load1: load[0], load5: load[1], load15: load[2] },
  };
}

/** The memory reading a job takes at start: `{memory, swap, cpu, errors, took_ms}`. Never throws. */
function readMemory(opts = {}) {
  const o = withDefaults(opts);
  const t0 = o.now();
  const errors = [];
  let result;
  try {
    if (o.platform === 'darwin') result = readDarwin(o, errors);
    else if (o.platform === 'linux') result = readLinux(o, errors);
    else result = readOther(o, errors);
  } catch (err) {
    errors.push({ source: 'memory', message: err.message });
    result = { memory: nullMemory(), swap: null, cpu: nullCpu(o.cpus) };
  }
  return { ...result, errors, took_ms: o.now() - t0 };
}

/**
 * TRD 98-01 (P-44, P-45): the pulse the agent gate takes when the capacity check is over 120 s old, the cheapest
 * reading that answers memory pressure, swap and load. darwin: `sysctl` then `vm_stat`, each with a 1000 ms timeout
 * (no docker, ps or du); linux: /proc files only. Written nowhere. Never throws: a source that fails or times out
 * leaves its fields null and adds `{source, message}` to `errors`.
 * -> {schema: 1, at, kind: 'pulse', platform, took_ms, memory, swap, cpu, errors}
 */
function readPulse(opts = {}) {
  const o = withDefaults({ ...opts, timeoutMs: opts.timeoutMs || PULSE_TIMEOUT_MS });
  const t0 = o.now();
  const errors = [];
  const pulse = {
    schema: 1,
    at: new Date(t0).toISOString(),
    kind: 'pulse',
    platform: o.platform,
    took_ms: 0,
    memory: nullMemory(),
    swap: null,
    cpu: nullCpu(o.cpus),
    errors,
  };
  try {
    const m = readMemory(o);
    pulse.memory = m.memory;
    pulse.swap = m.swap;
    pulse.cpu = m.cpu;
    errors.push(...m.errors);
  } catch (err) {
    errors.push({ source: 'memory', message: err.message });
  }
  try {
    // As the light reading's swap-counters step: the swap-out counter merged over the swap usage.
    if (o.platform === 'darwin' || o.platform === 'linux') {
      const c = readSwapCounters(o, errors);
      pulse.swap = { ...(pulse.swap || { total_bytes: null, used_bytes: null }), ...c };
      pulse.memory = withVmFree(pulse.memory, c);
    }
  } catch (err) {
    errors.push({ source: 'swap-counters', message: err.message });
  }
  pulse.took_ms = o.now() - t0;
  return pulse;
}

/** Bytes of RSS of `rootPid` and all its descendants, from `ps -axo pid=,ppid=,rss=` text (RSS in KiB). */
function treeRss(psText, rootPid) {
  const rss = new Map();
  const children = new Map();
  for (const line of String(psText || '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [pid, ppid, kib] = parts.map(Number);
    if (!Number.isInteger(pid)) continue;
    rss.set(pid, Number.isFinite(kib) ? kib : 0);
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  if (!rss.has(rootPid)) return 0;
  let total = 0;
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += rss.get(pid) || 0;
    for (const c of children.get(pid) || []) stack.push(c);
  }
  return total * 1024;
}

/**
 * Docker free-disk estimate without asking Docker: `{disk, errors}`.
 * Docker Desktop: the sparse VM image's maximum minus its allocated blocks, bounded by the host's free space
 * (a lower bound: deleted but untrimmed space still counts as used). Linux: statfs of the Docker root.
 */
function dockerDiskEstimate(opts = {}, config = {}) {
  const o = withDefaults(opts);
  const errors = [];
  if (o.platform === 'darwin') {
    const image =
      config.docker_disk_image ||
      path.join(o.home || '', 'Library', 'Containers', 'com.docker.docker', 'Data', 'vms', '0', 'data', 'Docker.raw');
    let st;
    try {
      st = o.fs.statSync(image);
    } catch (err) {
      errors.push({ source: 'docker-disk', message: `cannot stat ${image}: ${err.code || err.message}` });
      return { disk: null, errors };
    }
    const max = Number(st.size);
    const allocated = Number(st.blocks) * 512;
    let hostFree = null;
    if (typeof o.fs.statfsSync !== 'function') {
      errors.push({ source: 'host-free', message: 'fs.statfsSync is not available (Node 18.15+)' });
    } else {
      try {
        const sf = o.fs.statfsSync(path.dirname(image));
        hostFree = Number(sf.bavail) * Number(sf.bsize);
      } catch (err) {
        errors.push({ source: 'host-free', message: `cannot statfs ${path.dirname(image)}: ${err.code || err.message}` });
      }
    }
    const headroom = Math.max(0, max - allocated);
    return {
      disk: {
        max_bytes: max,
        allocated_bytes: allocated,
        host_free_bytes: hostFree,
        free_estimate_bytes: hostFree === null ? headroom : Math.min(headroom, hostFree),
        source: 'docker-desktop-image',
      },
      errors,
    };
  }
  if (o.platform === 'linux') {
    const root = config.docker_root || '/var/lib/docker';
    try {
      if (typeof o.fs.statfsSync !== 'function') throw new Error('fs.statfsSync is not available (Node 18.15+)');
      const sf = o.fs.statfsSync(root);
      const bsize = Number(sf.bsize);
      return {
        disk: {
          max_bytes: Number(sf.blocks) * bsize,
          allocated_bytes: (Number(sf.blocks) - Number(sf.bfree)) * bsize,
          host_free_bytes: Number(sf.bavail) * bsize,
          free_estimate_bytes: Number(sf.bavail) * bsize,
          source: 'statfs',
        },
        errors,
      };
    } catch (err) {
      errors.push({ source: 'docker-disk', message: `cannot statfs ${root}: ${err.code || err.message}` });
      return { disk: null, errors };
    }
  }
  errors.push({ source: 'docker-disk', message: `no Docker disk estimate on ${o.platform}` });
  return { disk: null, errors };
}

function readDockerVmMemory(o) {
  if (o.platform !== 'darwin' || !o.home) return null;
  const file = path.join(o.home, 'Library', 'Group Containers', 'group.com.docker', 'settings-store.json');
  try {
    const mib = Number(JSON.parse(o.fs.readFileSync(file, 'utf-8')).MemoryMiB);
    return Number.isFinite(mib) && mib > 0 ? mib * 1048576 : null;
  } catch {
    return null;
  }
}

function readDocker(o, errors, config) {
  const docker = { available: false, cli: null, containers: [], vm_memory_bytes: readDockerVmMemory(o), disk: null, system_df: null };
  const { res, cli } = runDocker(o, DOCKER_PS_ARGV, DOCKER_PS_TIMEOUT_MS);
  docker.cli = cli;
  const failure =
    res && res.error && res.error.code === 'ENOENT' ? 'docker is not installed (ENOENT)' : execFailure('docker ps', res, DOCKER_PS_TIMEOUT_MS);
  if (failure) {
    errors.push({ source: 'docker-ps', message: failure });
  } else {
    docker.available = true;
    for (const line of String(res.stdout).split('\n')) {
      if (!line.trim()) continue;
      const [id, name, image, status, session] = line.split('\t');
      docker.containers.push({ id, name, image, status, session: session ? session : null });
    }
  }
  const est = dockerDiskEstimate(o, config);
  docker.disk = est.disk;
  errors.push(...est.errors);
  return docker;
}

function readSlots(o, errors, p) {
  const heavy = listHolders(p.heavySlotsDir, { fs: o.fs });
  const light = listHolders(p.lightSlotsDir, { fs: o.fs });
  const live = [...heavy, ...light].filter((h) => h.alive && Number.isInteger(h.pid));
  let psText = null;
  if (live.length) {
    const res = o.exec('ps', PS_TREE_ARGV.slice(), { timeout: PS_TIMEOUT_MS });
    const failure = execFailure('ps', res, PS_TIMEOUT_MS);
    if (failure) errors.push({ source: 'ps', message: failure });
    else psText = res.stdout;
  }
  let held = 0;
  const nowMs = o.now();
  // TRD 100-03: each container id once, heavy slots first, then light, in slot order.
  const charged = new Set();
  for (const h of [...heavy, ...light]) {
    h.containers_bytes = 0;
    if (h.alive && Number.isInteger(h.pid)) {
      h.rss_bytes = psText === null ? null : treeRss(psText, h.pid);
      held += h.rss_bytes || 0;
      const c = h.containers;
      if (c && Array.isArray(c.items) && Number.isFinite(c.sampled_at) && nowMs - c.sampled_at <= CONTAINER_FRESH_MS) {
        for (const it of c.items) {
          if (!it || !it.id || charged.has(it.id)) continue;
          charged.add(it.id);
          h.containers_bytes += Number(it.bytes) > 0 ? Number(it.bytes) : 0;
        }
      }
      held += h.containers_bytes;
    } else {
      h.rss_bytes = 0;
    }
  }
  return { heavy, light, held_rss_bytes: held };
}

function readQueue(o, p) {
  const count = (kind) => listWaiters(p.queueDir(kind), { fs: o.fs }).filter((w) => w.alive).length;
  return { heavy: count('heavy'), light: count('light') };
}

function loadConfig(o, errors) {
  if (o.config) return o.config;
  const config = resourceConfig({ home: o.home, fs: o.fs, env: o.env });
  if (config.warning) errors.push({ source: 'config', message: config.warning });
  return config;
}

/** The hourly light reading (schema 1, `kind: 'light'`). Never runs `docker system df`. Never throws. */
function readLight(opts = {}) {
  const o = withDefaults(opts);
  const t0 = o.now();
  const errors = [];
  const reading = {
    schema: 1,
    at: new Date(t0).toISOString(),
    kind: 'light',
    platform: o.platform,
    took_ms: 0,
    memory: nullMemory(),
    swap: null,
    cpu: nullCpu(o.cpus),
    docker: { available: false, cli: null, containers: [], vm_memory_bytes: null, disk: null, system_df: null },
    slots: { heavy: [], light: [], held_rss_bytes: 0 },
    queue: { heavy: 0, light: 0 },
    agents: { running: 0, by_session: {}, sessions: 0, dead: [] },
    worktrees: null,
    errors,
  };
  const step = (source, fn) => {
    try {
      fn();
    } catch (err) {
      errors.push({ source, message: err.message });
    }
  };
  let config = {};
  let p = null;
  step('config', () => {
    config = loadConfig(o, errors);
    p = resourcePaths({ home: o.home, env: o.env });
  });
  step('memory', () => {
    const m = readMemory(o);
    reading.memory = m.memory;
    reading.swap = m.swap;
    reading.cpu = m.cpu;
    errors.push(...m.errors);
  });
  step('swap-counters', () => {
    // RES-24: the light reading (never readMemory) carries the swap-out counter the memory rule measures growth by.
    if (o.platform !== 'darwin' && o.platform !== 'linux') return;
    const c = readSwapCounters(o, errors);
    reading.swap = { ...(reading.swap || { total_bytes: null, used_bytes: null }), ...c };
    reading.memory = withVmFree(reading.memory, c);
  });
  step('docker', () => {
    reading.docker = readDocker(o, errors, config);
  });
  if (p) {
    step('slots', () => {
      reading.slots = readSlots(o, errors, p);
    });
    step('queue', () => {
      reading.queue = readQueue(o, p);
    });
    step('agents', () => {
      reading.agents = readAgents(o, p, config);
    });
    if (o.hung) {
      reading.hung = null;
      step('ps-hung', () => {
        reading.hung = readHung(o, errors, p, config, reading.at);
      });
    }
  }
  reading.took_ms = o.now() - t0;
  return reading;
}

/**
 * TRD 100-06: one `ps -axww` table for the hung helper rules (hung.cjs), its record in the reading (no baseline) and the
 * full result through `o.onHung` (the check writes hung.json, the inboxes and stops orphans). Required here, not at the
 * top: hung.cjs requires stuck.cjs, which requires this module.
 */
function readHung(o, errors, p, config, at) {
  const hung = require('./hung.cjs');
  const res = o.exec('ps', hung.HUNG_PS_ARGV.slice(), { timeout: hung.HUNG_PS_TIMEOUT_MS, maxBuffer: hung.HUNG_PS_MAX_BUFFER });
  const failure = execFailure('ps', res, hung.HUNG_PS_TIMEOUT_MS);
  if (failure) {
    errors.push({ source: 'ps-hung', message: failure });
    return null;
  }
  const d = hung.detect({
    procs: hung.parseProcs(res.stdout),
    nowMs: o.now(),
    baseline: o.hungBaseline,
    baselineAt: o.hungBaselineAt,
    config,
    fs: o.fs,
    sessionsDir: p.claudeSessionsDir,
    projectsDir: p.claudeProjectsDir,
    readRegistry: hung.registryReader({ paths: p, fs: o.fs }),
  });
  if (typeof o.onHung === 'function') o.onHung(d);
  return hung.toRecord(d, { at });
}

/**
 * TRD 96-03: the subagents running machine-wide when the reading is taken (every session's registry, read only) and
 * the live Claude sessions, so the check knows what runs when it measures. First used by 96-04.
 */
function readAgents(o, p, config) {
  // Required here, not at the top: agents.cjs requires stuck.cjs, which requires this module.
  const agents = require('./agents.cjs');
  const count = agents.machineCount({ paths: p, fs: o.fs, now: o.now, isAlive: o.isAlive, staleMinutes: config && config.stale_agent_minutes });
  return { running: count.total, by_session: count.by_session, sessions: agents.liveSessionCount({ paths: p, fs: o.fs, isAlive: o.isAlive }), dead: count.dead };
}

/** Directories at depth 1 or 2 under `root` that hold a `.git` FILE (a linked worktree), sorted. */
function findWorktrees(fs, root) {
  const found = [];
  const isWorktree = (dir) => {
    try {
      return fs.statSync(path.join(dir, '.git')).isFile();
    } catch {
      return false;
    }
  };
  const hasGitDir = (dir) => {
    try {
      return fs.statSync(path.join(dir, '.git')).isDirectory();
    } catch {
      return false;
    }
  };
  const subdirs = (dir) => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => path.join(dir, e.name));
    } catch {
      return [];
    }
  };
  for (const d1 of subdirs(root)) {
    if (isWorktree(d1)) {
      found.push(d1);
      continue;
    }
    if (hasGitDir(d1)) continue;
    for (const d2 of subdirs(d1)) if (isWorktree(d2)) found.push(d2);
  }
  return found.sort();
}

function readWorktrees(o, errors, config) {
  const configured = Array.isArray(config.worktree_roots) ? config.worktree_roots.filter(Boolean) : [];
  let roots = configured;
  if (!roots.length && o.home) {
    const dflt = path.join(o.home, 'Source', '.df-worktrees');
    if (o.fs.existsSync(dflt)) roots = [dflt];
  }
  if (!roots.length) return null;
  const paths = [];
  for (const root of roots) paths.push(...findWorktrees(o.fs, root));
  const sizes = [];
  for (let i = 0; i < paths.length; i += DU_BATCH) {
    const batch = paths.slice(i, i + DU_BATCH);
    const res = o.exec('du', ['-sk', ...batch], { timeout: DU_TIMEOUT_MS });
    const failure = execFailure('du', res, DU_TIMEOUT_MS);
    // du exits 1 when one path vanished mid-run but still prints the rest: keep what it printed.
    if (failure && !(res && res.status === 1 && res.stdout)) {
      errors.push({ source: 'du', message: failure });
      continue;
    }
    for (const line of String(res.stdout).split('\n')) {
      const m = /^(\d+)\t(.+)$/.exec(line);
      if (m) sizes.push({ path: m[2], bytes: Number(m[1]) * 1024 });
    }
  }
  sizes.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return { roots, total_bytes: sizes.reduce((s, x) => s + x.bytes, 0), top: sizes.slice(0, TOP_WORKTREES) };
}

/** The daily full reading: readLight plus `docker system df` and worktree sizes (`kind: 'full'`). Never throws. */
function readFull(opts = {}) {
  const o = withDefaults(opts);
  const t0 = o.now();
  const reading = readLight(o);
  reading.kind = 'full';
  const errors = reading.errors;
  let config = {};
  try {
    config = o.config || resourceConfig({ home: o.home, fs: o.fs, env: o.env });
  } catch (err) {
    errors.push({ source: 'config', message: err.message });
  }
  if (reading.docker.available) {
    // The ~10 s Docker size query: daily only (D-RES-3), never in readLight. The CLI the light reading found (100-03).
    const dockerDfArgv = ['system', 'df', '--format', '{{json .}}'];
    try {
      const res = o.exec(reading.docker.cli || 'docker', dockerDfArgv, { timeout: DOCKER_DF_TIMEOUT_MS });
      const failure = execFailure('docker system df', res, DOCKER_DF_TIMEOUT_MS);
      if (failure) {
        errors.push({ source: 'docker-system-df', message: failure });
      } else {
        reading.docker.system_df = String(res.stdout)
          .split('\n')
          .filter((l) => l.trim())
          .map((l) => JSON.parse(l));
      }
    } catch (err) {
      reading.docker.system_df = null;
      errors.push({ source: 'docker-system-df', message: err.message });
    }
  }
  try {
    reading.worktrees = readWorktrees(o, errors, config);
  } catch (err) {
    errors.push({ source: 'worktrees', message: err.message });
  }
  reading.took_ms = o.now() - t0;
  return reading;
}

module.exports = {
  SYSCTL_ARGV,
  PS_TREE_ARGV,
  DOCKER_PS_ARGV,
  DOCKER_JOB_PS_ARGV,
  DOCKER_STATS_ARGV,
  DOCKER_PS_TIMEOUT_MS,
  CONTAINER_FRESH_MS,
  VM_STAT_ARGV,
  realExec,
  realExecAsync,
  runDocker,
  runDockerAsync,
  parseDockerCreated,
  parseMemUsage,
  execFailure,
  parseVmStat,
  readMemory,
  PULSE_TIMEOUT_MS,
  readPulse,
  treeRss,
  dockerDiskEstimate,
  readLight,
  readFull,
};
