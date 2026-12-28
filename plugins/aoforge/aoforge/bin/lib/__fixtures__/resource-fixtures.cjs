'use strict';

/**
 * Hand-built resource fixtures (TRD 93-01): text builders that reproduce each real tool's output, the canonical
 * data shapes objectives 93 and 94 pass between modules, a fake home, and two fixed sessions for wrong-session
 * isolation cases. Every default is a literal (measured on the 2026-12-28 machine): nothing is generated.
 *
 * Canonical shapes (93-02 produces, 93-04 consumes; bump `schema` on any change):
 *
 *   reading, schema 1
 *     { schema: 1, at, kind: 'light'|'full', platform, took_ms,
 *       memory: { total_bytes, available_bytes, available_pct, pressure: 'normal'|'warn'|'critical'|null },
 *       swap: { total_bytes, used_bytes } | null,
 *       cpu: { count, load1, load5, load15 },
 *       docker: { available, containers: [{ id, name, image, status, session }], vm_memory_bytes,
 *                 disk: { max_bytes, allocated_bytes, host_free_bytes, free_estimate_bytes, source } | null,
 *                 system_df: null | [ { Type, TotalCount, Active, Size, Reclaimable } ] },
 *       slots: { heavy: [holder], light: [holder], held_rss_bytes },
 *       queue: { heavy: <live waiters>, light: <live waiters> },
 *       worktrees: null | { roots, total_bytes, top: [{ path, bytes }] },
 *       errors: [{ source, message }] }
 *
 *   holder (one slot dir as 93-02 listHolders reads it, plus the tree RSS)
 *     { slot, pid, alive, owner_line, hhmm, cwd, command, plugin, label, kind, session_id, agent_id, started_at,
 *       admit_bytes, rss_bytes }
 *
 *   job record, schema 1 (one line of history/jobs-YYYY-MM.jsonl)
 *     { schema: 1, at, label, kind, peak_rss_bytes, duration_ms, waited_ms, exit, session_id, agent_id, cwd }
 *
 *   capacity file, schema 1 (capacity.json)
 *     { schema: 1, checked_at, kind, limits: { heavy_slots, light_slots, agents_per_session,
 *       admit_bytes: { <label>: n, '*heavy': n, '*light': n } }, state: 'busy'|'normal'|'idle', reasons: [string],
 *       override, reading_at }
 *
 *   slot dir: `<dir>/slot<N>/owner` = `pid <pid> HH:MM <cwd> :: <command>` (the old `~/.local/bin/heavy` line), plus an
 *   optional `meta.json` written by the plugin runner.
 *
 *   queue entry: `<stateDir>/queue/<kind>/<pid>.json` = { pid, session_id, label, since, reason }.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GIB = 1073741824;
const MIB = 1048576;

// ─── Argv the resource modules must use (93-02 asserts its constants equal these) ───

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
const DOCKER_PS_ARGV = Object.freeze([
  'ps',
  '--no-trunc',
  '--format',
  '{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Label "aoforge.session"}}',
]);
const DOCKER_DF_ARGV = Object.freeze(['system', 'df', '--format', '{{json .}}']);

// ─── Sessions for wrong-session isolation ───

const SESSION_A = Object.freeze({ id: 'aaaaaaaa-0000-4000-8000-00000000000a', claudePid: process.pid });
const SESSION_B = Object.freeze({ id: 'bbbbbbbb-0000-4000-8000-00000000000b', claudePid: process.ppid });

/** The pid of a process that has exited (a `node -e 0` run to completion), checked to answer ESRCH. */
function deadPid() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = spawnSync(process.execPath, ['-e', '0'], { stdio: 'ignore' });
    const pid = res.pid;
    try {
      process.kill(pid, 0);
    } catch (err) {
      if (err && err.code === 'ESRCH') return pid;
    }
  }
  throw new Error('deadPid: could not find a pid that answers ESRCH after 5 attempts');
}

// ─── Text builders ───

function mib(n) {
  return Number(n).toFixed(2) + 'M';
}

/** `sysctl -n` output for SYSCTL_ARGV, byte for byte (vm.swapusage has two spaces between fields). */
function sysctlText({
  totalBytes = 34359738368,
  cpus = 10,
  levelPct = 40,
  pressure = 2,
  swapTotalMiB = 13312,
  swapUsedMiB = 12013.06,
  load = [5.75, 7.41, 8.06],
} = {}) {
  const free = Math.round((swapTotalMiB - swapUsedMiB) * 100) / 100;
  return (
    [
      String(totalBytes),
      String(cpus),
      String(levelPct),
      String(pressure),
      `total = ${mib(swapTotalMiB)}  used = ${mib(swapUsedMiB)}  free = ${mib(free)}  (encrypted)`,
      `{ ${load.map((l) => Number(l).toFixed(2)).join(' ')} }`,
    ].join('\n') + '\n'
  );
}

/** Linux /proc files: `{meminfo, loadavg, 'pressure/memory'}`. */
function procFiles({
  memTotalKiB = 32768000,
  memAvailableKiB = 13107200,
  swapTotalKiB = 13631488,
  swapFreeKiB = 1330114,
  load = [0.5, 0.4, 0.3],
  psiSomeAvg60 = 5,
} = {}) {
  const line = (key, kib) => `${(key + ':').padEnd(16)}${String(kib).padStart(8)} kB`;
  const meminfo =
    [
      line('MemTotal', memTotalKiB),
      line('MemFree', 1048576),
      line('MemAvailable', memAvailableKiB),
      line('Buffers', 204800),
      line('Cached', 4194304),
      line('SwapTotal', swapTotalKiB),
      line('SwapFree', swapFreeKiB),
    ].join('\n') + '\n';
  const loadavg = `${load.map((l) => Number(l).toFixed(2)).join(' ')} 1/200 12345\n`;
  const avg = (n) => Number(n).toFixed(2);
  const pressure =
    `some avg10=0.00 avg60=${avg(psiSomeAvg60)} avg300=0.00 total=0\n` +
    'full avg10=0.00 avg60=0.00 avg300=0.00 total=0\n';
  return { meminfo, loadavg, 'pressure/memory': pressure };
}

/** Write procFiles() output under a fake /proc root; returns the root. */
function writeProcRoot(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

/** `ps -axo pid=,ppid=,rss=` output: right-aligned columns, each as wide as its widest value, RSS in KiB. */
function psText(rows) {
  const cols = ['pid', 'ppid', 'rssKiB'];
  const widths = cols.map((c) => Math.max(...rows.map((r) => String(r[c]).length)));
  return rows.map((r) => cols.map((c, i) => String(r[c]).padStart(widths[i])).join(' ') + '\n').join('');
}

/** `docker ps` output for DOCKER_PS_ARGV: five tab-separated fields per container. */
function dockerPsText(containers) {
  return containers
    .map((c) => [c.id, c.name, c.image, c.status, c.session === undefined ? '' : c.session].join('\t') + '\n')
    .join('');
}

/** `docker system df --format '{{json .}}'` output: one JSON object per line. */
function dockerSystemDfText(rows) {
  return rows.map((r) => JSON.stringify(r) + '\n').join('');
}

/** `du -sk <paths...>` output: `<kib>\t<path>` lines. */
function duText(rows) {
  return rows.map((r) => `${r.kib}\t${r.path}\n`).join('');
}

// ─── Canonical shapes ───

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Deep merge for plain objects; arrays and scalars in `over` replace. Never mutates its inputs. */
function deepMerge(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

const READING_DEFAULT = Object.freeze({
  schema: 1,
  at: '2026-12-28T12:00:00.000Z',
  kind: 'light',
  platform: 'darwin',
  took_ms: 180,
  memory: { total_bytes: 34359738368, available_bytes: 13743895347, available_pct: 40, pressure: 'warn' },
  swap: { total_bytes: 13958643712, used_bytes: 12596606403 },
  cpu: { count: 10, load1: 5.75, load5: 7.41, load15: 8.06 },
  docker: {
    available: true,
    containers: [],
    vm_memory_bytes: 10737418240,
    disk: {
      max_bytes: 1099511627776,
      allocated_bytes: 125916889088,
      host_free_bytes: 239444426752,
      free_estimate_bytes: 239444426752,
      source: 'docker-desktop-image',
    },
    system_df: null,
  },
  slots: { heavy: [], light: [], held_rss_bytes: 0 },
  queue: { heavy: 0, light: 0 },
  worktrees: null,
  errors: [],
});

/** A schema-1 reading; defaults to the 2026-12-28 machine (32 GiB, 40 %, warn, 10 cpus, 0 containers, no holders). */
function reading(overrides = {}) {
  return deepMerge(clone(READING_DEFAULT), overrides);
}

/** One slot holder as a reading carries it. */
function holder(overrides = {}) {
  return deepMerge(
    {
      slot: 1,
      pid: 66802,
      alive: true,
      owner_line: 'pid 66802 12:30 /tmp/wt :: go test ./...',
      hhmm: '12:30',
      cwd: '/tmp/wt',
      command: 'go test ./...',
      plugin: true,
      label: 'go test',
      kind: 'heavy',
      session_id: SESSION_A.id,
      agent_id: null,
      started_at: '2026-12-28T12:30:00.000Z',
      admit_bytes: 5368709120,
      rss_bytes: 3221225472,
    },
    overrides,
  );
}

/** One job history record. */
function jobRecord(overrides = {}) {
  return deepMerge(
    {
      schema: 1,
      at: '2026-12-28T12:33:00.000Z',
      label: 'go test',
      kind: 'heavy',
      peak_rss_bytes: 3221225472,
      duration_ms: 180000,
      waited_ms: 0,
      exit: 0,
      session_id: SESSION_A.id,
      agent_id: null,
      cwd: '/tmp/wt',
    },
    overrides,
  );
}

/** A capacity.json body: the busy-machine limits of 2026-12-28. */
function capacityFile(overrides = {}) {
  return deepMerge(
    {
      schema: 1,
      checked_at: '2026-12-28T12:00:00.000Z',
      kind: 'light',
      limits: {
        heavy_slots: 2,
        light_slots: 1,
        agents_per_session: 1,
        admit_bytes: { '*heavy': 5368709120, '*light': 2684354560 },
      },
      state: 'busy',
      reasons: [
        'heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn; cap 4',
        'light_slots 1: heavy 2 < 3',
        'agents_per_session 1: state busy (memory pressure warn)',
      ],
      override: null,
      reading_at: '2026-12-28T12:00:00.000Z',
    },
    overrides,
  );
}

// ─── Fake home, slot dirs and queue entries ───

/** A temp home with both slot dirs and the resources state tree. Nothing here touches the real home. */
function makeResourceHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-'));
  const heavyDir = path.join(home, '.cache', 'heavy-slots');
  const lightDir = path.join(home, '.cache', 'heavy-light-slots');
  const stateDir = path.join(home, '.claude', 'aoforge', 'state', 'resources');
  for (const d of [
    heavyDir,
    lightDir,
    path.join(stateDir, 'history'),
    path.join(stateDir, 'queue', 'heavy'),
    path.join(stateDir, 'queue', 'light'),
    path.join(stateDir, 'agents'),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }
  return {
    home,
    stateDir,
    heavyDir,
    lightDir,
    cleanup: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

/** Write `<dir>/slot<n>/owner` exactly as `~/.local/bin/heavy` does, plus `meta.json` when `meta` is given. */
function writeSlotDir(dir, n, { pid, hhmm = '12:30', cwd = '/tmp/wt', command = 'go test ./...', meta = null, emptyOwner = false } = {}) {
  const slot = path.join(dir, `slot${n}`);
  fs.mkdirSync(slot, { recursive: true });
  fs.writeFileSync(path.join(slot, 'owner'), emptyOwner ? '' : `pid ${pid} ${hhmm} ${cwd} :: ${command}\n`);
  if (meta) fs.writeFileSync(path.join(slot, 'meta.json'), JSON.stringify(meta) + '\n');
  return slot;
}

/** Write a plugin waiter's queue entry; returns its path. */
function writeQueueEntry(stateDir, kind, { pid, session_id, label = 'go test', since = '2026-12-28T12:30:00.000Z', reason = 'no free heavy slot' } = {}) {
  const dir = path.join(stateDir, 'queue', kind);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ pid, session_id, label, since, reason }) + '\n');
  return file;
}

module.exports = {
  GIB,
  MIB,
  SYSCTL_ARGV,
  PS_TREE_ARGV,
  DOCKER_PS_ARGV,
  DOCKER_DF_ARGV,
  SESSION_A,
  SESSION_B,
  deadPid,
  sysctlText,
  procFiles,
  writeProcRoot,
  psText,
  dockerPsText,
  dockerSystemDfText,
  duText,
  deepMerge,
  reading,
  holder,
  jobRecord,
  capacityFile,
  makeResourceHome,
  writeSlotDir,
  writeQueueEntry,
};
