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
 *       swap: { total_bytes, used_bytes, swapouts_bytes?, swapins_bytes? } | null,
 *             (the two counters, TRD 95-06, are optional and cumulative since boot: bytes written to and read from
 *             swap, from `vm_stat` or /proc/vmstat; null when unreadable; 93's readings have neither)
 *       cpu: { count, load1, load5, load15 },
 *       docker: { available, cli (TRD 100-03: the docker CLI that ran, null when none), containers: [{ id, name, image,
 *                 status, session }], vm_memory_bytes,
 *                 disk: { max_bytes, allocated_bytes, host_free_bytes, free_estimate_bytes, source } | null,
 *                 system_df: null | [ { Type, TotalCount, Active, Size, Reclaimable } ] },
 *       slots: { heavy: [holder], light: [holder], held_rss_bytes },
 *       queue: { heavy: <live waiters>, light: <live waiters> },
 *       agents: { running: <live agents + reservations, every session>, by_session: { <id>: n },
 *                 sessions: <live Claude sessions>, dead: [<id>] }   (TRD 96-03; the light reading only)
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
// TRD 100-03: the container sampler's `docker ps` (id, creation time, the aoforge.session label), typed here.
const DOCKER_JOB_PS_ARGV = Object.freeze(['ps', '--no-trunc', '--format', '{{.ID}}\t{{.CreatedAt}}\t{{.Label "aoforge.session"}}']);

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

/**
 * macOS `vm_stat` output (TRD 95-06), the four lines the 2026-12-29 machine printed after the header: each line is
 * the name, the value right-aligned to column 52, then `.` (53 characters).
 */
function vmStatText({ pageSize = 16384, free = 5108, inactive, speculative, pageouts = 1517576, swapins = 181003761, swapouts = 190277902 } = {}) {
  const line = (name, v) => `${name}${String(v).padStart(52 - name.length)}.`;
  // TRD 100-07: the inactive and speculative pages (the free-memory hold), printed only when given.
  const more = [];
  if (inactive !== undefined) more.push(line('Pages inactive:', inactive));
  if (speculative !== undefined) more.push(line('Pages speculative:', speculative));
  return (
    [
      `Mach Virtual Memory Statistics: (page size of ${pageSize} bytes)`,
      line('Pages free:', free),
      ...more,
      line('Pageouts:', pageouts),
      line('Swapins:', swapins),
      line('Swapouts:', swapouts),
    ].join('\n') + '\n'
  );
}

/** Linux /proc files: `{meminfo, loadavg, 'pressure/memory', vmstat}` (vmstat's pswpin/pswpout: TRD 95-06). */
function procFiles({
  memTotalKiB = 32768000,
  memAvailableKiB = 13107200,
  swapTotalKiB = 13631488,
  swapFreeKiB = 1330114,
  load = [0.5, 0.4, 0.3],
  psiSomeAvg60 = 5,
  pswpin = 1200,
  pswpout = 3400,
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
  const vmstat = ['nr_free_pages 262144', `pswpin ${pswpin}`, `pswpout ${pswpout}`, 'pgfault 987654'].join('\n') + '\n';
  return { meminfo, loadavg, 'pressure/memory': pressure, vmstat };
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

// ─── Process trees with CPU and elapsed times (TRD 95-01) ───

/** `ps -axo pid=,ppid=,etime=,time=` output: right-aligned columns, each as wide as its widest value. */
function psCpuText(rows) {
  const cols = ['pid', 'ppid', 'etime', 'time'];
  const widths = cols.map((c) => Math.max(...rows.map((r) => String(r[c]).length)));
  return rows.map((r) => cols.map((c, i) => String(r[c]).padStart(widths[i])).join(' ') + '\n').join('');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** CPU seconds as `ps time` prints them: macOS `m:ss.cc` (minutes run past 60), Linux `[dd-]hh:mm:ss`. */
function cpuTime(seconds, platform = 'darwin') {
  if (platform === 'linux') {
    const total = Math.floor(seconds);
    const days = Math.floor(total / 86400);
    const rest = total % 86400;
    const hms = `${pad2(Math.floor(rest / 3600))}:${pad2(Math.floor((rest % 3600) / 60))}:${pad2(rest % 60)}`;
    return days > 0 ? `${days}-${hms}` : hms;
  }
  const cs = Math.round(seconds * 100);
  const minutes = Math.floor(cs / 6000);
  const secs = Math.floor((cs % 6000) / 100);
  return `${minutes}:${pad2(secs)}.${pad2(cs % 100)}`;
}

/** Elapsed seconds as `ps etime` prints them: `[[dd-]hh:]mm:ss`. */
function elapsed(seconds) {
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const ms = `${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`;
  if (days > 0) return `${days}-${pad2(hours)}:${ms}`;
  if (hours > 0) return `${pad2(hours)}:${ms}`;
  return ms;
}

/**
 * Rows for psCpuText from a typed tree: `root` (ppid 1 unless given) and `children` (ppid the root's pid unless
 * given), each `{pid, ppid?, elapsedS, cpuS}`.
 */
function processTree({ root, children = [], platform = 'darwin' }) {
  const row = (p, ppid) => ({ pid: p.pid, ppid, etime: elapsed(p.elapsedS), time: cpuTime(p.cpuS, platform) });
  return [row(root, root.ppid === undefined ? 1 : root.ppid), ...children.map((c) => row(c, c.ppid === undefined ? root.pid : c.ppid))];
}

/**
 * The 2026-12-29 stall as ps printed it: the old script's zsh (61 min, 0.01 s) -> `bash -c 'gen_api.sh && dart pub
 * run build_runner build'` (61 min, 0.02 s) -> dart (59 min, 0.07 s). 0.10 s of CPU in an hour.
 */
const STALLED_BUILD_RUNNER = Object.freeze([
  Object.freeze({ pid: 4242, ppid: 1, etime: '01:01:00', time: '0:00.01' }),
  Object.freeze({ pid: 4243, ppid: 4242, etime: '01:01:00', time: '0:00.02' }),
  Object.freeze({ pid: 4250, ppid: 4243, etime: '59:00', time: '0:00.07' }),
]);

/**
 * `lsof -Fpfn` output: a `p<pid>` line, then `f<fd>` and `n<name>` per entry; consecutive entries of one pid share
 * its `p` line, as lsof prints them.
 */
function lsofText(entries) {
  let out = '';
  let last = null;
  for (const e of entries) {
    if (e.pid !== last) out += `p${e.pid}\n`;
    last = e.pid;
    out += `f${e.fd}\nn${e.name}\n`;
  }
  return out;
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
    cli: 'docker',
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
  agents: { running: 0, by_session: {}, sessions: 0, dead: [] },
  worktrees: null,
  errors: [],
});

/** A schema-1 reading; defaults to the 2026-12-28 machine (32 GiB, 40 %, warn, 10 cpus, 0 containers, no holders). */
function reading(overrides = {}) {
  return deepMerge(clone(READING_DEFAULT), overrides);
}

/**
 * The 2026-12-29 14:47:30 UTC reading of this Mac (TRD 95-06): pressure warn at 43 % free, swap 14.5 of 16 GiB and
 * nothing swapping (Swapouts 190277902 pages of 16384 bytes), load 3.18 3.5 4.52, 390 MiB held, two heavy waiters.
 * 93's rule gave heavy 1 from it.
 */
const STICKY_SWAP_READING = Object.freeze(
  reading({
    at: '2026-12-29T14:47:30.000Z',
    memory: { total_bytes: 34359738368, available_bytes: 14774687498, available_pct: 43, pressure: 'warn' },
    swap: { total_bytes: 17179869184, used_bytes: 15619850240, swapouts_bytes: 190277902 * 16384, swapins_bytes: 181003761 * 16384 },
    cpu: { count: 10, load1: 3.18, load5: 3.5, load15: 4.52 },
    slots: { held_rss_bytes: 409026560 },
    queue: { heavy: 2, light: 0 },
  }),
);

/**
 * A reading of a machine of a given size (TRD 96-01): `totalGib` of memory with `freePct` free, `cpus` cores,
 * `heldGib` held by the slot holders `holders`. Every default is a literal; nothing is generated.
 */
function machineReading({
  totalGib,
  freePct,
  cpus,
  heldGib = 0,
  holders = [],
  pressure = 'normal',
  load = [1, 1, 2],
  at = '2026-12-28T12:00:00.000Z',
  swap = { total_bytes: 8 * GIB, used_bytes: 2 * GIB },
} = {}) {
  const total = totalGib * GIB;
  return reading({
    at,
    memory: { total_bytes: total, available_bytes: Math.round((total * freePct) / 100), available_pct: freePct, pressure },
    swap,
    cpu: { count: cpus, load1: load[0], load5: load[1], load15: load[2] },
    slots: { heavy: holders, light: [], held_rss_bytes: heldGib * GIB },
  });
}

/** An idle 32 GiB Mac: 70 % free, 10 cpus, pressure normal, load15 2. Memory alone sets heavy 4. */
const IDLE_32_READING = Object.freeze(machineReading({ totalGib: 32, freePct: 70, cpus: 10 }));
/** A 128 GiB, 16 cpu box at 80 % free, load15 4: memory allows 20 heavy jobs, the CPU count bounds it at 16. */
const BIG_BOX_READING = Object.freeze(machineReading({ totalGib: 128, freePct: 80, cpus: 16, load: [2, 3, 4] }));
/** A 16 GiB, 8 cpu Mac at 60 % free, load15 2: a 5.6 GiB budget, one heavy job. */
const SMALL_MAC_READING = Object.freeze(machineReading({ totalGib: 16, freePct: 60, cpus: 8 }));

// ─── Claude process trees, agent samples and registries (TRD 96-02) ───

/**
 * `ps -axo pid=,ppid=,rss=` text for a Claude process tree: the Claude row (ppid 1, `claudeMiB`), `rows`
 * (`{pid, ppid, mib}`), and two unrelated 5000 MiB rows (pids 900 and 901 under ppid 1) that must never count.
 */
function claudeTreePs({ claudePid, claudeMiB = 450, rows = [] } = {}) {
  return psText([
    { pid: claudePid, ppid: 1, rssKiB: claudeMiB * 1024 },
    ...rows.map((r) => ({ pid: r.pid, ppid: r.ppid, rssKiB: r.mib * 1024 })),
    { pid: 900, ppid: 1, rssKiB: 5000 * 1024 },
    { pid: 901, ppid: 1, rssKiB: 5000 * 1024 },
  ]);
}

/**
 * Session A's Claude tree: Claude 450 MiB; an MCP server 50 MiB and two tools 60 + 40 MiB under it; a slot holder
 * (aof-slot pid 7101, 30 MiB) under the first tool, running its job pid 7102 at 2048 MiB. 2678 MiB in all, 600
 * without the holder's subtree.
 */
const SAMPLE_TREE_A = claudeTreePs({
  claudePid: SESSION_A.claudePid,
  rows: [
    { pid: 7001, ppid: SESSION_A.claudePid, mib: 50 },
    { pid: 7002, ppid: SESSION_A.claudePid, mib: 60 },
    { pid: 7003, ppid: SESSION_A.claudePid, mib: 40 },
    { pid: 7101, ppid: 7002, mib: 30 },
    { pid: 7102, ppid: 7101, mib: 2048 },
  ],
});

/** One `agents` history line (a stop sample of session A: 1300 MiB tree, 500 MiB base, two running). */
function agentSample(overrides = {}) {
  return deepMerge(
    {
      schema: 1,
      at: '2026-12-28T12:40:00.000Z',
      event: 'stop',
      session_id: SESSION_A.id,
      agent_id: 'a1',
      agent_type: 'general-purpose',
      claude_pid: SESSION_A.claudePid,
      tree_rss_bytes: 1300 * MIB,
      excluded_rss_bytes: 0,
      running: 2,
      base_bytes: 500 * MIB,
      per_agent_bytes: 400 * MIB,
    },
    overrides,
  );
}

/** Per-agent costs in MiB: five of session A, three of session B. */
const AGENT_SAMPLES_A = Object.freeze([317, 430, 563, 389, 625]);
const AGENT_SAMPLES_B = Object.freeze([702, 455, 288]);

/** Stop lines of `sessionId`, one per MiB value, the first at `at` and each next one a minute later. */
function agentSampleLines(sessionId, mibList, { at = '2026-12-28T12:40:00.000Z' } = {}) {
  const claudePid = sessionId === SESSION_A.id ? SESSION_A.claudePid : sessionId === SESSION_B.id ? SESSION_B.claudePid : null;
  const start = Date.parse(at);
  return mibList.map((mib, i) =>
    agentSample({
      at: new Date(start + i * 60000).toISOString(),
      session_id: sessionId,
      agent_id: `${sessionId.slice(0, 1)}${i + 1}`,
      claude_pid: claudePid,
      per_agent_bytes: mib * MIB,
    }),
  );
}

/** A session's agent registry as agents.cjs writes it, with the 96-02 fields `claude_pid` and `rss_base`. */
function agentRegistry({ sessionId, agents = {}, pending = [], claude_pid = null, rss_base = null, transcript_dir = null } = {}) {
  return { schema: 1, session_id: sessionId, transcript_dir, agents, pending, claude_pid, rss_base };
}

/** Write `<stateDir>/agents/<session_id>.json`; returns the path. */
function writeAgentRegistry(stateDir, reg) {
  const dir = path.join(stateDir, 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${reg.session_id}.json`);
  fs.writeFileSync(file, JSON.stringify(reg) + '\n');
  return file;
}

// ─── Several sessions' registries, lock files and a lock race (TRD 96-03) ───

/** A third session for the machine-wide count; each test takes its (dead) pid from `deadPid()`. */
const SESSION_C = Object.freeze({ id: 'cccccccc-0000-4000-8000-00000000000c' });

/**
 * One registry per spec `{sessionId, claudePid, agents, pending, stale}`: `agents` agents started 5 minutes before
 * `now`, `pending` reservations 30 s old, `stale` agents started 25 h ago (dropped by the 24 h rule), and the
 * `claude_pid` given (null when absent). -> {files: {<sessionId>: path}}
 */
function sessionsWithAgents(stateDir, specs, { now = Date.parse('2026-12-28T12:30:00.000Z') } = {}) {
  const files = {};
  const recent = new Date(now - 5 * 60000).toISOString();
  const old = new Date(now - 25 * 3600000).toISOString();
  for (const spec of specs) {
    const tag = spec.sessionId.slice(0, 1);
    const agents = {};
    for (let i = 1; i <= (spec.agents || 0); i++) agents[`${tag}${i}`] = { type: 'general-purpose', started_at: recent, last_event_at: recent };
    for (let i = 1; i <= (spec.stale || 0); i++) agents[`${tag}old${i}`] = { type: 'general-purpose', started_at: old, last_event_at: old };
    const pending = [];
    for (let i = 1; i <= (spec.pending || 0); i++) pending.push({ tool_use_id: `toolu_${tag}${i}`, at: new Date(now - 30000).toISOString() });
    const reg = agentRegistry({ sessionId: spec.sessionId, agents, pending, claude_pid: spec.claudePid === undefined ? null : spec.claudePid });
    files[spec.sessionId] = writeAgentRegistry(stateDir, reg);
  }
  return { files };
}

/** Write a lock body exactly as owned-lock.cjs does (`{"pid","token","at"}`, no newline); returns its bytes. */
function lockFile(file, { pid, token, at }) {
  const bytes = JSON.stringify({ pid, token, at });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return bytes;
}

/**
 * The source of a `node -e` child for the real-process lock race: it acquires `lockFile` with owned-lock.cjs (by
 * absolute path, the real isAlive), appends `enter <pid>`, holds `holdMs`, appends `exit <pid>` to `logFile`, then
 * releases. Run it with env `{PATH}` only.
 */
function lockRaceScript({ lockFile: file, logFile, holdMs = 20 }) {
  const lib = path.join(__dirname, '..', 'resources', 'owned-lock.cjs');
  return [
    `const lock = require(${JSON.stringify(lib)});`,
    `const fs = require('fs');`,
    `const held = lock.acquire(${JSON.stringify(file)}, { giveUpMs: 10000 });`,
    `fs.appendFileSync(${JSON.stringify(logFile)}, 'enter ' + process.pid + '\\n');`,
    `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${Number(holdMs)});`,
    `fs.appendFileSync(${JSON.stringify(logFile)}, 'exit ' + process.pid + '\\n');`,
    `held.release();`,
  ].join('\n');
}

/** The job statistics behind the 14:47 reading's job_mem: heavy p90 3.3 GiB, light p90 1.1 GiB. */
const STICKY_STATS = Object.freeze({
  byKind: { heavy: { n: 12, p90_rss: 3518152704 }, light: { n: 30, p90_rss: 1161428992 } },
  byLabel: {},
});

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
        'heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job = 3; -1 memory pressure warn with swap growing 2.0 GiB/h; at most 10 cpus',
        'light_slots 1: budget 14.0 GiB - 4.0 held back for memory pressure - 2 x 4.0 per heavy job = 2.0 / 1.5 per light job = 1; at most 8 (10 cpus - 2 heavy)',
        'agents_per_session 1: state busy (memory pressure warn)',
      ],
      override: null,
      reading_at: '2026-12-28T12:00:00.000Z',
    },
    overrides,
  );
}

/**
 * TRD 96-04: a capacity file of the 96 shape (schema 1 with added fields): `agents_total`, `agent_bytes` and the share
 * `agents_per_session`, the five reasons in deriveLimits' exact formats, `inputs.agents` and `inputs.agent_cost`.
 * Literal values of the sticky 12-29 reading (`STICKY_SWAP_READING` with `STICKY_STATS`, default 1 GiB per agent).
 * `capacityFile()` stays the 3.4.0 shape on purpose: it is the per-session fallback path.
 */
function machineCapacityFile(overrides = {}) {
  return deepMerge(
    {
      schema: 1,
      checked_at: '2026-12-29T14:47:00.000Z',
      kind: 'light',
      limits: {
        heavy_slots: 2,
        light_slots: 2,
        agents_total: 8,
        agents_per_session: 8,
        agent_bytes: 1073741824,
        admit_bytes: { '*heavy': 4591894528, '*light': 2235170816 },
      },
      state: 'normal',
      reasons: [
        'heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); at most 10 cpus',
        'light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)',
        'agents_total 8: free 9.0 GiB (budget 9.3 - 0.4 running jobs at admit size) / 1.0 per agent (default 1 GiB; 0 of 5 samples) = 8 more + 0 running',
        'agents_per_session 8: share of 8 across 1 session(s) (at least 1)',
        'state normal: 2 waiting (a label; no limit depends on it)',
      ],
      override: null,
      inputs: {
        agents: { running: 0, by_session: {}, sessions: 0, dead: [] },
        agent_cost: { bytes: 1073741824, source: 'default', n: 0, needed: 5 },
      },
      reading_at: '2026-12-29T14:47:00.000Z',
    },
    overrides,
  );
}

/** TRD 98-03: every signal's text on the sticky 12-29 reading, as backpressure.cjs `evaluate` joins them. */
const STICKY_BACKPRESSURE_TEXT =
  'heavy queue 2 waiting for 2 slot(s) (0 held); memory pressure warn (not critical); swap rate unknown (no reading 10 min to 3 h old); ' +
  'load1 3.18 under 10 cpus; light queue 0 waiting (not a signal)';

/**
 * TRD 98-03: a capacity file of the 98 shape. `machineCapacityFile()`'s keys and literal heavy and light reasons, with
 * agents_total = 0 running + 1 more (every signal clear on the sticky 12-29 reading), the share 1, `inputs.backpressure`
 * (the literal `evaluate` result plus `room`) and the reading itself. Schema 1 that only gains fields:
 * `machineCapacityFile()` stays the 96 shape, a valid input for the gate, the CLI and doctor 40.
 */
function backpressureCapacityFile(overrides = {}) {
  return deepMerge(
    {
      schema: 1,
      checked_at: '2026-12-29T14:47:00.000Z',
      kind: 'light',
      limits: {
        heavy_slots: 2,
        light_slots: 2,
        agents_total: 1,
        agents_per_session: 1,
        agent_bytes: 1073741824,
        admit_bytes: { '*heavy': 4591894528, '*light': 2235170816 },
      },
      state: 'normal',
      reasons: [
        'heavy_slots 2: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 / 3.3 per heavy job = 2; memory pressure warn ignored (no reading 10 min to 3 h old; 43% free); at most 10 cpus',
        'light_slots 2: budget 9.3 GiB - 2 x 3.3 per heavy job = 2.8 / 1.1 per light job = 2; at most 8 (10 cpus - 2 heavy)',
        `agents_total 1: 0 running + 1 more (every signal clear: ${STICKY_BACKPRESSURE_TEXT})`,
        'agents_per_session 1: share of 1 across 1 session(s) (at least 1)',
        'state normal: 2 waiting (a label; no limit depends on it)',
      ],
      override: null,
      inputs: {
        agents: { running: 0, by_session: {}, sessions: 0, dead: [] },
        agent_cost: { bytes: 1073741824, source: 'default', n: 0, needed: 5 },
        backpressure: {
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
          text: STICKY_BACKPRESSURE_TEXT,
          failed_text: '',
        },
      },
      reading_at: STICKY_SWAP_READING.at,
      reading: clone(STICKY_SWAP_READING),
    },
    overrides,
  );
}

// ─── Fake home, slot dirs and queue entries ───

/**
 * The base for temp homes (TRD 95-01): `os.tmpdir()` when it already starts with `/private/tmp`, else `/private/tmp`
 * on darwin (where `/tmp` is a symlink to it, so a home built from `/tmp` compares unequal to its real path), else
 * `os.tmpdir()` (Linux CI has no `/private/tmp`).
 */
function tmpBase() {
  const tmp = os.tmpdir();
  if (tmp.startsWith('/private/tmp')) return tmp;
  if (process.platform === 'darwin' && fs.existsSync('/private/tmp')) return '/private/tmp';
  return tmp;
}

/** A temp home with both slot dirs and the resources state tree. Nothing here touches the real home. */
function makeResourceHome() {
  const home = fs.mkdtempSync(path.join(tmpBase(), 'aof-res-'));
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

/**
 * Write Claude Code's `<home>/.claude/sessions/<pid>.json` with the 2.1.348 field names (`pid`, `sessionId`, `cwd`,
 * `name`, `startedAt`, `status`); `fields` override any of them (a reused pid writes a different `pid`). Returns the path.
 */
function writeClaudeSession(home, { pid, sessionId, name = 'test session', cwd = '/tmp/wt', fields = {} } = {}) {
  const dir = path.join(home, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  const body = { pid, sessionId, cwd, name, startedAt: 1767009600000, status: 'idle', ...fields };
  fs.writeFileSync(file, JSON.stringify(body) + '\n');
  return file;
}

/**
 * The meta.json object `claimSlot` writes (TRD 95-02), key for key, plus `child_pid` and `progress` when given (the
 * runner adds them after spawn and on each heartbeat).
 */
function pluginMeta({
  pid,
  session_id = null,
  agent_id = null,
  claude_pid = null,
  child_pid = null,
  label = 'go test',
  kind = 'heavy',
  started_at,
  admit_bytes = null,
  progress = null,
  cwd = null,
  requested_kind = null,
  promoted = null,
} = {}) {
  // TRD 100-02 (named fixture change): claimSlot also writes requested_kind and promoted, null unless the job asked.
  const meta = { schema: 1, pid, session_id, agent_id, claude_pid, kind, label, started_at, admit_bytes, cwd, requested_kind, promoted };
  if (child_pid !== null) meta.child_pid = child_pid;
  if (progress !== null) meta.progress = progress;
  return meta;
}

// ─── CPU scenarios and the real-exec guard (TRD 95-02) ───

const { makeScenario, fakeExec } = require('./resource-shims.cjs');

/**
 * TRD 96-05: the seams of a fake Mac for an inline reading (`readCapacity({inline: true, ...machineSeams()})`):
 * sysctl from `sysctlText` with the given level, pressure, load and cpus (2 GiB of swap used), vm_stat, Docker down,
 * an empty ps. `exec` records each call as `{cmd, args}` in `calls`. `procRoot` points nowhere, so a Linux branch
 * reached by mistake reads nothing real.
 */
function machineSeams({ levelPct = 70, pressure = 1, load = [1.0, 1.2, 1.5], cpus = 10 } = {}, { sysctlCode = 0 } = {}) {
  const sysctl = sysctlCode === 0
    ? { argv: SYSCTL_ARGV, stdout: sysctlText({ levelPct, pressure, load, cpus, swapUsedMiB: 2048 }) }
    : { argv: SYSCTL_ARGV, code: sysctlCode, stderr: 'sysctl: unknown oid\n' };
  const inner = fakeExec(
    makeScenario({
      sysctl: [sysctl],
      vm_stat: [{ argv: [], stdout: vmStatText() }],
      docker: [{ argv: null, code: 1, stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n' }],
      ps: [{ argv: null, stdout: '' }],
    }),
  );
  const calls = [];
  const exec = (cmd, args = [], opts = {}) => {
    calls.push({ cmd: path.basename(String(cmd)), args: (args || []).map(String) });
    return inner(cmd, args, opts);
  };
  return { exec, platform: 'darwin', cpus: () => cpus, procRoot: '/nonexistent-proc', calls };
}

/** TRD 96-05: `machineSeams()` whose sysctl exits 1, so the reading's memory source fails. */
function failingMachineSeams() {
  return machineSeams({}, { sysctlCode: 1 });
}

const PS_CPU_ARGV = Object.freeze(['-axo', 'pid=,ppid=,etime=,time=']);
const LSOF_PREFIX = Object.freeze(['-a', '-b', '-w', '-p']);

/**
 * One sample of a fake machine: `ps` with PS_CPU_ARGV answers psCpuText of the trees, `ps` with PS_TREE_ARGV a
 * matching psText (102400 KiB per process), `lsof` (prefix `-a -b -w -p`) answers lsofText(lsof) or exits lsofCode.
 * A second call describes a later sample; tests swap scenarios between samples.
 */
function cpuScenario({ trees = [], lsof = null, lsofCode = 0 } = {}) {
  const rows = trees.flatMap((tr) => processTree(tr));
  const rss = rows.map((r) => ({ pid: r.pid, ppid: r.ppid, rssKiB: 102400 }));
  return makeScenario({
    ps: [
      { argv: PS_CPU_ARGV.slice(), stdout: rows.length ? psCpuText(rows) : '' },
      { argv: PS_TREE_ARGV.slice(), stdout: rss.length ? psText(rss) : '' },
    ],
    lsof: [{ argv: LSOF_PREFIX.slice(), prefix: true, code: lsof ? 0 : lsofCode, stdout: lsof ? lsofText(lsof) : '' }],
  });
}

/** Empty process tables and an lsof that exits 1: no holder gets a verdict, nothing reaches a real tool. */
function quietCpuScenario() {
  return cpuScenario({ trees: [], lsof: null, lsofCode: 1 });
}

/**
 * Replace `probe.realExec` for the rest of this test process with a recorder that throws
 * `real exec called in a test: <cmd>`. Every resource module looks `probe.realExec` up when it runs, so a test that
 * forgets its exec seam fails instead of running the real `ps` or `lsof`. Returns `{calls, reset, restore}`.
 */
function forbidRealExec() {
  const probe = require('../resources/probe.cjs');
  const original = probe.realExec;
  const originalAsync = probe.realExecAsync;
  const calls = [];
  probe.realExec = function forbiddenRealExec(cmd, args) {
    calls.push({ cmd: String(cmd), args: (args || []).map(String) });
    throw new Error(`real exec called in a test: ${cmd}`);
  };
  // TRD 100-03: the container sampler's async exec is guarded the same way (recorded, then a rejection).
  probe.realExecAsync = function forbiddenRealExecAsync(cmd, args) {
    calls.push({ cmd: String(cmd), args: (args || []).map(String) });
    return Promise.reject(new Error(`real async exec called in a test: ${cmd}`));
  };
  // TRD 100-06: the only real kill (hung.realKill) records and throws, so a stop that reaches it fails the test.
  const hung = require('../resources/hung.cjs');
  const originalKill = hung.realKill;
  hung.realKill = function forbiddenRealKill(pid, sig) {
    calls.push({ cmd: 'kill', args: [String(sig), String(pid)] });
    throw new Error(`real kill called in a test: ${sig} ${pid}`);
  };
  return {
    calls,
    reset: () => {
      calls.length = 0;
    },
    restore: () => {
      probe.realExec = original;
      probe.realExecAsync = originalAsync;
      hung.realKill = originalKill;
    },
  };
}

/**
 * Session B's 12-29 stall as one holder (TRD 95-02): an old-script `bash -c '... build_runner build'` in heavy slot1
 * (pid 4242, worktree `/tmp/src/aodex/flutter`, owner line 61 min before `now`) under B's Claude pid 7002
 * (`sessions/7002.json`, name "B session"); its tree 4242 > 4243 > 4250 used 0.10 s of CPU in 61 min, and 4250's
 * stdout is `<home>/b-build.log`, last written 61 min ago. Returns `{exec, isAlive, log, pid, claudePid}`;
 * `isAlive` treats every pid as live, so the fake pids hold their slot on any machine.
 */
function stalledOldScript(h, { now }) {
  const at = now - 61 * 60000;
  const d = new Date(at);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  writeSlotDir(h.heavyDir, 1, { pid: 4242, hhmm, cwd: '/tmp/src/aodex/flutter', command: "bash -c 'gen_api.sh && dart pub run build_runner build'" });
  writeClaudeSession(h.home, { pid: 7002, sessionId: SESSION_B.id, name: 'B session', cwd: '/tmp/src/aodex' });
  const log = path.join(h.home, 'b-build.log');
  fs.writeFileSync(log, 'build output\n');
  fs.utimesSync(log, at / 1000, at / 1000);
  const scenario = cpuScenario({
    trees: [
      {
        root: { pid: 7002, elapsedS: 18000, cpuS: 600 },
        children: [
          { pid: 4242, ppid: 7002, elapsedS: 3660, cpuS: 0.01 },
          { pid: 4243, ppid: 4242, elapsedS: 3660, cpuS: 0.02 },
          { pid: 4250, ppid: 4243, elapsedS: 3540, cpuS: 0.07 },
        ],
      },
    ],
    lsof: [{ pid: 4250, fd: 1, name: log }],
  });
  return { exec: fakeExec(scenario), isAlive: () => true, log, pid: 4242, claudePid: 7002 };
}

/**
 * A fake clock for multi-poll waits (TRD 95-03): `sleep(ms)` counts a poll, runs `actions[polls]` when there is one
 * (an explicit function the test wrote: write an override, remove a slot dir, rewrite capacity.json), then moves the
 * clock by `ms`. So `actions[1]` runs during the first sleep, before the second poll. `{now, sleep, polls}`.
 */
function scriptedClock({ start = Date.parse('2026-12-28T12:30:00.000Z'), actions = {} } = {}) {
  let t = start;
  let polls = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      polls += 1;
      if (typeof actions[polls] === 'function') await actions[polls]();
      t += ms;
    },
    get polls() {
      return polls;
    },
  };
}

// ─── TRD 95-04: shim runs ───

const REPO_BIN = path.resolve(__dirname, '..', '..');
/** The repo's own runner and `heavy` shim (never the mirror in ~/.claude/aoforge, never ~/.local/bin/heavy). */
const REPO_SLOT_RUNNER = path.join(REPO_BIN, 'aof-slot.cjs');
const REPO_HEAVY_SHIM = path.join(REPO_BIN, 'heavy');

/** A PATH-shim scenario for a shim run: sysctl and an empty machine for ps (CPU and RSS) and lsof. */
function shimScenario() {
  return { tools: { ...makeScenario({ sysctl: [{ argv: SYSCTL_ARGV, stdout: sysctlText() }] }).tools, ...quietCpuScenario().tools } };
}

/**
 * Run the repo's `bin/heavy` as `/bin/sh <shim> ...args` with HOME = `home` (a temp home), AOFORGE_SLOT_RUNNER = the
 * repo runner (unless `env` sets it), AOFORGE_RESOURCES_NO_REFRESH=1, and PATH = the resource shims' bin + node's dir,
 * plus `/bin:/usr/bin` only when `withSystemPath` (the fallback needs mkdir, awk, date, sleep, rm). The shims answer
 * shimScenario() unless `shims` (an installResourceShims result) is given. Returns `{status, signal, stdout, stderr,
 * env, shims}`.
 */
function shimRun({ home, args = [], env = {}, shims, withSystemPath = false, timeoutMs = 20000, cwd } = {}) {
  const s = shims || shimTools(home);
  const runEnv = shimEnv({ home, env, shims: s, withSystemPath });
  const res = spawnSync('/bin/sh', [REPO_HEAVY_SHIM, ...args], { cwd: cwd || home, env: runEnv, encoding: 'utf-8', timeout: timeoutMs });
  return { status: res.status, signal: res.signal, stdout: res.stdout, stderr: res.stderr, env: runEnv, shims: s };
}

/** The PATH shims for a shim run, under `<home>/.shim-tools`, answering shimScenario(). */
function shimTools(home) {
  const { installResourceShims } = require('./resource-shims.cjs');
  return installResourceShims({ dir: path.join(home, '.shim-tools'), scenario: shimScenario() });
}

/** The environment shimRun uses (for a case that spawns the shim itself, to signal it or watch it run). */
function shimEnv({ home, env = {}, shims, withSystemPath = false }) {
  const PATH = [shims.binDir, path.dirname(process.execPath), ...(withSystemPath ? ['/bin', '/usr/bin'] : [])].join(path.delimiter);
  return { AOFORGE_SLOT_RUNNER: REPO_SLOT_RUNNER, AOFORGE_RESOURCES_NO_REFRESH: '1', ...env, HOME: home, PATH };
}

/** Write `<home>/.claude/aoforge/state/resources/capacity.json` checked now (so no lazy refresh starts). Returns the path. */
function freshCapacity(home, limits = {}) {
  const file = require('../resources/paths.cjs').resourcePaths({ home }).capacityFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rec = capacityFile({ checked_at: new Date().toISOString(), limits: { heavy_slots: 2, light_slots: 1, agents_per_session: 1, ...limits } });
  fs.writeFileSync(file, JSON.stringify(rec));
  return file;
}

// ─── TRD 95-05: the old ~/.local/bin/heavy ───

/**
 * The old `~/.local/bin/heavy` zsh script, byte for byte as it was on 2026-12-29 (1251 bytes, sha256
 * 51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb). Typed here from the TRD, never read from disk.
 */
const OLD_HEAVY_SCRIPT =
  [
    '#!/bin/zsh',
    '# heavy: machine-wide limit on heavy jobs (go test/build, flutter test/analyze, docker builds).',
    '# Usage: heavy <command...>   Waits for one of $HEAVY_SLOTS slots (default 2, Mark 12-14), runs, frees the slot.',
    '# Status: heavy --status',
    'SLOTS=${HEAVY_SLOTS:-2}; DIR=$HOME/.cache/heavy-slots',
    '# --light: a separate 1-slot lane for short single-file test runs (a few minutes at most),',
    '# so they never queue behind a full-suite run.',
    'if [[ "$1" == "--light" ]]; then shift; SLOTS=${HEAVY_LIGHT_SLOTS:-1}; DIR=$HOME/.cache/heavy-light-slots; mkdir -p $DIR; fi',
    'if [[ "$1" == "--status" ]]; then',
    '  for d in $HOME/.cache/heavy-slots/slot*(N); do echo "heavy $(basename $d): $(cat $d/owner 2>/dev/null)"; done',
    '  for d in $HOME/.cache/heavy-light-slots/slot*(N); do echo "light $(basename $d): $(cat $d/owner 2>/dev/null)"; done; exit 0; fi',
    'claim(){ for i in {1..$SLOTS}; do',
    '  if mkdir $DIR/slot$i 2>/dev/null; then echo "pid $$ $(date +%H:%M) $PWD :: $*" > $DIR/slot$i/owner; SLOT=$DIR/slot$i; return 0; fi',
    '  # reclaim a slot whose owner died',
    '  p=$(awk \'{print $2}\' $DIR/slot$i/owner 2>/dev/null); [[ -n $p ]] && ! kill -0 $p 2>/dev/null && rm -rf $DIR/slot$i',
    'done; return 1; }',
    'until claim "$@"; do sleep 15; done',
    'trap \'rm -rf $SLOT\' EXIT INT TERM',
    '"$@"',
  ].join('\n') + '\n';

/** Write `<home>/.local/bin/heavy` (the old script by default) with `mode`, creating the dir. Returns its path. */
function installOldHeavy(home, { text = OLD_HEAVY_SCRIPT, mode = 0o755 } = {}) {
  const file = path.join(home, '.local', 'bin', 'heavy');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.chmodSync(file, mode);
  return file;
}

/** Write a plugin waiter's queue entry; returns its path. */
function writeQueueEntry(stateDir, kind, { pid, session_id, label = 'go test', since = '2026-12-28T12:30:00.000Z', reason = 'no free heavy slot', priority, priority_why, priority_path } = {}) {
  const dir = path.join(stateDir, 'queue', kind);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  const entry = { pid, session_id, label, since, reason };
  // TRD 100-07: the waiter's class and why, only when given (entries before 100-07 have neither).
  if (priority !== undefined) entry.priority = priority;
  if (priority_why !== undefined) entry.priority_why = priority_why;
  if (priority_path !== undefined) entry.priority_path = priority_path;
  fs.writeFileSync(file, JSON.stringify(entry) + '\n');
  return file;
}

// ─── Queue and slot states of several sessions, pulse seams, a signals record (TRD 98-01) ───

/** One `writeQueueEntry` per `{pid, session_id, since}` of `list` (an absent `since` keeps its default); returns the files. */
function writeWaiters(stateDir, kind, list) {
  return list.map(({ pid, session_id, since }) => writeQueueEntry(stateDir, kind, { pid, session_id, since }));
}

/**
 * Slot holders of several sessions: `<kind dir>/slot<i+1>/` per `{pid, session_id}` of `list`, with the owner line
 * and the plugin's meta.json (started 2026-12-30T12:00:00.000Z). `h` is `makeResourceHome()`'s value. Returns the slots.
 */
function writeHolders(h, kind, list) {
  const dir = kind === 'light' ? h.lightDir : h.heavyDir;
  return list.map(({ pid, session_id }, i) =>
    writeSlotDir(dir, i + 1, { pid, meta: pluginMeta({ pid, session_id, kind, started_at: '2026-12-30T12:00:00.000Z' }) }),
  );
}

/** An `isAlive` seam that answers true only for the pids in `pids`. */
function aliveOnly(pids) {
  const live = new Set(pids);
  return (pid) => live.has(pid);
}

/**
 * The seams of a fake Mac for a pulse (`probe.readPulse`): `sysctl` from `sysctlText` with the given level, pressure,
 * load and cpus (2 GiB of swap used), `vm_stat` from `vmStatText({swapouts})`. `exec` records `{cmd, args, timeout}`
 * per call in `calls` and advances the clock (`now`, from `start`) by `stepMs`. `sysctl` or `vmStat` set to
 * `'timeout'` answers a timed-out run, `'fail'` an exit 1. Any other command throws: a pulse runs only those two.
 */
function pulseSeams(opts = {}) {
  return pulseSeamsWith(opts, (load) => load);
}

/** pulseSeams with the load of the i-th sysctl answer from `loadAt(load, i)` (pulseSequence, TRD 100-01). */
function pulseSeamsWith(
  {
    levelPct = 70,
    pressure = 1,
    load = [1.0, 1.2, 1.5],
    cpus = 10,
    swapouts = 190277902,
    stepMs = 0,
    start = Date.parse('2026-12-30T12:00:00.000Z'),
    sysctl = 'ok',
    vmStat = 'ok',
  } = {},
  loadAt,
) {
  let clock = start;
  let sysctlCalls = 0;
  const calls = [];
  const answer = (mode, cmd, stdout) => {
    if (mode === 'timeout') return { status: null, stdout: '', stderr: '', timedOut: true };
    if (mode === 'fail') return { status: 1, stdout: '', stderr: `${cmd}: failed\n`, timedOut: false };
    return { status: 0, stdout, stderr: '', timedOut: false };
  };
  const exec = (cmd, args = [], opts = {}) => {
    const name = path.basename(String(cmd));
    calls.push({ cmd: name, args: (args || []).map(String), timeout: opts ? opts.timeout : undefined });
    clock += stepMs;
    if (name === 'sysctl') {
      const l = loadAt(load, sysctlCalls);
      sysctlCalls += 1;
      return answer(sysctl, name, sysctlText({ levelPct, pressure, load: l, cpus, swapUsedMiB: 2048 }));
    }
    if (name === 'vm_stat') return answer(vmStat, name, vmStatText({ swapouts }));
    throw new Error(`unexpected command in a pulse: ${name}`);
  };
  return { exec, platform: 'darwin', cpus: () => cpus, procRoot: '/nonexistent-proc', now: () => clock, calls };
}

/**
 * TRD 100-01: `pulseSeams(opts)` whose i-th sysctl answer carries `loads[i]` as load1 (the last repeats); load5 and
 * load15 stay pulseSeams' (1.2, 1.5). Every sysctl call counts, a readMemory's as a pulse's.
 */
function pulseSequence(loads, opts = {}) {
  return pulseSeamsWith(opts, (load, i) => [loads[Math.min(i, loads.length - 1)], load[1], load[2]]);
}

const PRESSURE_WORDS = Object.freeze({
  normal: 'memory pressure normal',
  warn: 'memory pressure warn (not critical)',
  critical: 'memory pressure critical',
});

/**
 * The jobSignals-shaped result of one machine state (TRD 100-01), its texts typed here as jobSignals prints them
 * (never by calling it): memory_pressure, swap (limit 1 GiB/h), swap_free (Mark's option 1: under the floor fails only
 * with swap written out) and load. A null number is unknown.
 */
function stateSignals({
  load1,
  cpus = 10,
  pressure = 'normal',
  swapRateGibH = 0,
  minutes = 62,
  swapFreeGib = 6,
  swapTotalGib = 8,
  floorGib = 3,
  sourceText = 'reading taken now in 0 ms',
  holds,
} = {}) {
  const p = PRESSURE_WORDS[pressure] ? pressure : null;
  const memory = { id: 'memory_pressure', ok: p !== 'critical', unknown: p === null, text: p === null ? 'memory pressure unknown' : PRESSURE_WORDS[p], pressure: p };

  const rate = swapRateGibH === null ? null : swapRateGibH * GIB;
  const swapOk = rate === null || swapRateGibH < 1;
  let swapText = 'swap rate unknown (no reading 10 min to 3 h old)';
  if (rate !== null) {
    const head = `swap written out at ${swapRateGibH.toFixed(1)} GiB/h over ${minutes}m`;
    swapText = swapOk ? `${head}, under 1 GiB/h` : `${head} (limit 1 GiB/h)`;
  }
  const swap = { id: 'swap', ok: swapOk, unknown: rate === null, text: swapText, rate, minutes: rate === null ? null : minutes, limit_gib_per_hour: 1 };

  const free = swapFreeGib === null ? null : swapFreeGib * GIB;
  const total = swapTotalGib === null ? null : swapTotalGib * GIB;
  let freeOk = true;
  let freeUnknown = false;
  let freeText;
  const under = () => `free swap ${swapFreeGib.toFixed(1)} GiB under the ${floorGib} GiB floor`;
  if (total === 0) freeText = 'no swap configured (free swap ignored)';
  else if (!(floorGib > 0)) freeText = 'free swap floor off';
  else if (free === null || total === null) {
    freeUnknown = true;
    freeText = 'free swap unknown';
  } else if (swapFreeGib >= floorGib) freeText = `free swap ${swapFreeGib.toFixed(1)} GiB, at or over the ${floorGib} GiB floor`;
  else if (rate === null) {
    freeUnknown = true;
    freeText = `${under()}, swap rate unknown`;
  } else if (swapOk) freeText = `${under()}, swap not being written out`;
  else {
    freeOk = false;
    freeText = `${under()} and swap is being written out`;
  }
  const swapFree = { id: 'swap_free', ok: freeOk, unknown: freeUnknown, text: freeText, free_bytes: free, total_bytes: total, floor_gib: floorGib };

  const l1 = load1 === null || load1 === undefined ? null : load1;
  const loadOk = l1 === null || l1 < cpus;
  const load = {
    id: 'load',
    ok: loadOk,
    unknown: l1 === null,
    text: l1 === null ? 'load1 unknown' : `load1 ${l1.toFixed(2)} ${loadOk ? 'under' : 'at or above'} ${cpus} cpus`,
    load1: l1,
    cpus,
  };

  // TRD 100-07: the two memory holds before load, only with `holds` (as jobSignals with its holds input).
  const signals = [memory, swap, swapFree, ...(holds ? holdSignals(holds) : []), load];
  const failing = signals.filter((s) => !s.ok);
  return {
    clear: failing.length === 0,
    failed: failing.map((s) => s.id),
    signals,
    text: signals.map((s) => s.text).join('; '),
    failed_text: failing.map((s) => s.text).join('; '),
    source_text: sourceText,
  };
}

/** TRD 100-07: the swap_used and mem_free hold literals for `{swapUsedGib, memFreePct, ceilingGib = 10, floorPct = 20}`. */
function holdSignals({ swapUsedGib, memFreePct, ceilingGib = 10, floorPct = 20 } = {}) {
  const pct = (x) => String(Math.round(x * 10) / 10);
  const used = Number.isFinite(swapUsedGib) ? swapUsedGib * GIB : null;
  const ceil = ceilingGib > 0 ? ceilingGib : null;
  let swapUsed;
  if (ceil === null) swapUsed = { ok: true, unknown: false, text: 'swap used ceiling off' };
  else if (used === null) swapUsed = { ok: true, unknown: true, text: 'swap used unknown' };
  else if (swapUsedGib > ceil) swapUsed = { ok: false, unknown: false, text: `swap used ${swapUsedGib.toFixed(1)} GiB > ${ceil}` };
  else swapUsed = { ok: true, unknown: false, text: `swap used ${swapUsedGib.toFixed(1)} GiB, at or under the ${ceil} GiB ceiling` };
  const free = Number.isFinite(memFreePct) ? memFreePct : null;
  const floor = floorPct > 0 ? floorPct : null;
  let memFree;
  if (floor === null) memFree = { ok: true, unknown: false, text: 'free memory floor off' };
  else if (free === null) memFree = { ok: true, unknown: true, text: 'free memory unknown' };
  else if (free < floor) memFree = { ok: false, unknown: false, text: `free memory ${pct(free)}% < ${floor}%` };
  else memFree = { ok: true, unknown: false, text: `free memory ${pct(free)}%, at or over the ${floor}% floor` };
  return [
    { id: 'swap_used', ...swapUsed, used_bytes: used, ceiling_gib: Number.isFinite(ceilingGib) ? ceilingGib : null },
    { id: 'mem_free', ...memFree, free_pct: free, floor_pct: Number.isFinite(floorPct) ? floorPct : null },
  ];
}

/**
 * TRD 100-01: a `readMachine({signals})` seam for waitForSlot. Each call takes the next of `states` (the last
 * repeats) and returns `{memory, signals}`: memory a readMemory-shaped reading of 32 GiB with `availGiB` free and the
 * state's pressure; signals the state's jobSignals-shaped result, or null when called with `{signals: false}`. A state
 * `'throw'` throws `machine read failed`. `seq.calls` counts every call, `seq.signalCalls` those asking for signals.
 */
function machineSequence(states, { availGiB = 16 } = {}) {
  let i = 0;
  const seq = function readMachine({ signals } = {}) {
    seq.calls += 1;
    if (signals) seq.signalCalls += 1;
    const state = states[Math.min(i, states.length - 1)];
    i += 1;
    if (state === 'throw') throw new Error('machine read failed');
    const pressure = state.pressure === undefined ? 'normal' : state.pressure;
    return {
      memory: { memory: { total_bytes: 32 * GIB, available_bytes: availGiB * GIB, available_pct: null, pressure }, swap: null, cpu: {}, errors: [] },
      signals: signals ? stateSignals(state) : null,
    };
  };
  seq.calls = 0;
  seq.signalCalls = 0;
  return seq;
}

/**
 * TRD 100-02: one `jobRecord` of `label` per GiB value of `gibList` (`peak_rss_bytes` the rounded bytes), kind light by
 * default; `requested_kind` is set only when given (records before 100-02 have none).
 */
function lightRuns(label, gibList, { requested_kind, kind = 'light', session_id = SESSION_A.id, at = '2026-12-29T12:00:00.000Z' } = {}) {
  return gibList.map((g) => {
    const r = jobRecord({ at, label, kind, session_id, peak_rss_bytes: Math.round(g * GIB) });
    if (requested_kind !== undefined) r.requested_kind = requested_kind;
    return r;
  });
}

/**
 * TRD 100-02: `signalsCapacityFile({now, ageSec})` whose limits move `labels` (`{label: {p90Gib, n}}`) from light to
 * heavy over a `budgetGib` light budget (job_mem.light the same, the 1.5 GiB default): `limits.light_to_heavy` and
 * `inputs.light_budget` in rounded bytes, as deriveLimits writes them.
 */
function promotedCapacityFile({ now, ageSec = 40, labels = { 'go test': { p90Gib: 2.3, n: 178 } }, budgetGib = 2.1 } = {}) {
  const r = signalsCapacityFile({ now, ageSec });
  const budget = Math.round(budgetGib * GIB);
  r.limits.light_to_heavy = {};
  for (const [label, { p90Gib, n }] of Object.entries(labels)) r.limits.light_to_heavy[label] = { p90_rss: Math.round(p90Gib * GIB), n, budget_bytes: budget };
  r.inputs.light_budget = { bytes: budget, job_mem_light: budget, default_bytes: Math.round(1.5 * GIB) };
  return r;
}

/**
 * TRD 100-01: write a calm shared pulse cache `<stateDir>/pulse.json` taken `ageSec` before `now`: the pulse
 * pulseSeams' defaults give (32 GiB at 70 % free, 10 cpus, load5 1.2, load15 1.5, 13 GiB of swap with `swapUsedMiB`
 * used, the 12-29 swap counters), with `load1` and the sysctl pressure level `pressure` (1 normal, 2 warn, 4 critical).
 * The cache names no session, job or pid. Returns its path.
 */
function pulseCacheFile(h, { now, ageSec = 0, load1 = 1.2, pressure = 1, swapUsedMiB = 2048 } = {}) {
  const file = path.join(h.stateDir, 'pulse.json');
  fs.mkdirSync(h.stateDir, { recursive: true });
  const levels = { 1: 'normal', 2: 'warn', 4: 'critical' };
  const body = {
    schema: 1,
    at: new Date(now - ageSec * 1000).toISOString(),
    took_ms: 30,
    memory: { total_bytes: 34359738368, available_bytes: 24051816858, available_pct: 70, pressure: levels[pressure] || null },
    swap: { total_bytes: 13958643712, used_bytes: swapUsedMiB * MIB, swapouts_bytes: 190277902 * 16384, swapins_bytes: 181003761 * 16384 },
    cpu: { count: 10, load1, load5: 1.2, load15: 1.5 },
    errors: [],
  };
  fs.writeFileSync(file, JSON.stringify(body) + '\n');
  return file;
}

/**
 * #211 swap hold (3.7.1): pulse.json with its short history of swap counters. The pulse is `ageSec` before `now`, with
 * `swapoutsBytes` swapped out so far (null for none, as on Linux), `usedGib` of `totalGib` swap used, and `recent`:
 * earlier pulses as `{agoSec (before this pulse), swapoutsBytes, usedGib}`, oldest first. `recent: null` leaves the key
 * out (a pulse.json written before 3.7.1). Literal values only.
 */
function swapHistoryCache(h, { now, ageSec = 40, swapoutsBytes = 190277902 * 16384, usedGib = 4, totalGib = 5, recent = [] } = {}) {
  const file = path.join(h.stateDir, 'pulse.json');
  fs.mkdirSync(h.stateDir, { recursive: true });
  const atMs = now - ageSec * 1000;
  const body = {
    schema: 1,
    at: new Date(atMs).toISOString(),
    took_ms: 30,
    memory: { total_bytes: 34359738368, available_bytes: 24051816858, available_pct: 70, pressure: 'normal' },
    swap: { total_bytes: totalGib * GIB, used_bytes: Math.round(usedGib * GIB), swapouts_bytes: swapoutsBytes, swapins_bytes: 181003761 * 16384 },
    cpu: { count: 10, load1: 3.9, load5: 4.5, load15: 5 },
    errors: [],
  };
  if (recent !== null) {
    body.recent = recent.map((e) => ({
      at: new Date(atMs - e.agoSec * 1000).toISOString(),
      swapouts_bytes: e.swapoutsBytes === undefined ? swapoutsBytes : e.swapoutsBytes,
      used_bytes: Math.round((e.usedGib === undefined ? usedGib : e.usedGib) * GIB),
    }));
  }
  fs.writeFileSync(file, JSON.stringify(body) + '\n');
  return file;
}

/**
 * A schema-1 capacity record for the backpressure signals: checked and read `ageSec` before `now`, `heavySlots` heavy
 * slots, a 32 GiB reading at 70 % free with the given pressure, `cpu {count: cpus, load1}` (load5 1, load15 2), the
 * swap-out counter `swapoutsBytes`, the waiter counts `queue`, and the record's own swap rate in `inputs` (null unless
 * `swapRateGibH` is given). Literal values only.
 */
function signalsCapacityFile({
  now = Date.parse('2026-12-30T12:00:00.000Z'),
  ageSec = 40,
  heavySlots = 2,
  queue = { heavy: 0, light: 0 },
  pressure = 'normal',
  load1 = 2,
  cpus = 10,
  swapoutsBytes = 190277902 * 16384,
  swapRateGibH = null,
  windowMinutes = null,
} = {}) {
  const at = new Date(now - ageSec * 1000).toISOString();
  const r = machineReading({
    totalGib: 32,
    freePct: 70,
    cpus,
    pressure,
    load: [load1, 1, 2],
    at,
    swap: { total_bytes: 8 * GIB, used_bytes: 2 * GIB, swapouts_bytes: swapoutsBytes },
  });
  r.queue = { ...queue };
  return {
    schema: 1,
    checked_at: at,
    kind: 'light',
    limits: {
      heavy_slots: heavySlots,
      light_slots: 1,
      agents_per_session: 1,
      admit_bytes: { '*heavy': 5368709120, '*light': 2684354560 },
    },
    state: 'normal',
    reasons: [],
    override: null,
    inputs: { swap_rate: swapRateGibH === null ? null : swapRateGibH * GIB, window_minutes: windowMinutes },
    reading_at: at,
    reading: r,
  };
}

/** TRD 100-03: `docker ps` for DOCKER_JOB_PS_ARGV, one `id\tcreatedAt\tsession` line per container ('' without a session). */
function dockerJobPsText(containers) {
  return containers.map((c) => [c.id, c.createdAt, c.session === undefined || c.session === null ? '' : c.session].join('\t') + '\n').join('');
}

/** TRD 100-03: `docker stats --no-stream --format '{{.ID}}\t{{.MemUsage}}'` output, one `id\tmem` line per container. */
function dockerStatsText(rows) {
  return rows.map((r) => `${r.id}\t${r.mem}\n`).join('');
}

/**
 * TRD 100-03: a makeScenario-style scenario answering `docker` for DOCKER_JOB_PS_ARGV (`ps`, exit `psCode`, after
 * `psDelayMs`) and for any `stats` argv (exit `statsCode`). `ps` and `stats` are a text or a list of texts: the
 * k-th call gets the k-th (the last repeats), counted by fakeExecAsync.
 */
function containerScenario({ ps = '', stats = '', psCode = 0, statsCode = 0, psDelayMs = 0 } = {}) {
  const list = (x) => (Array.isArray(x) ? x : [x]);
  const sc = makeScenario({
    docker: [
      { argv: DOCKER_JOB_PS_ARGV.slice(), stdout: list(ps)[0], code: psCode, delay_ms: psDelayMs },
      { argv: ['stats'], prefix: true, stdout: list(stats)[0], code: statsCode },
    ],
  });
  sc.tools.docker[0].seq = list(ps);
  sc.tools.docker[1].seq = list(stats);
  return sc;
}

/**
 * TRD 100-03: an async exec `(cmd, args, {timeout}) -> Promise<{status, stdout, stderr, timedOut}>` over a scenario
 * (matched by the command's basename, like fakeExec): it resolves after the entry's `delay_ms` with a real setTimeout,
 * rejects with an ETIMEDOUT error at `timeout` when the delay is longer, and rejects with ENOENT for a command named
 * in `enoent` (exact text, so `docker` can be missing while `/x/bin/docker` answers). Records `calls`
 * (`{cmd, tool, argv, timeout, at}`) and `pending` (calls not yet settled).
 */
function fakeExecAsync(scenario, { enoent = [] } = {}) {
  const { answer } = require('./resource-shims.cjs');
  const seen = new Map();
  function execAsync(cmd, args = [], opts = {}) {
    const tool = path.basename(String(cmd));
    const argv = (args || []).map(String);
    const timeout = opts && Number.isFinite(opts.timeout) ? opts.timeout : undefined;
    execAsync.calls.push({ cmd: String(cmd), tool, argv, timeout, at: Date.now() });
    if (enoent.includes(String(cmd))) return Promise.reject(Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' }));
    let entry = answer(scenario, tool, argv);
    if (entry && Array.isArray(entry.seq)) {
      const k = seen.get(entry) || 0;
      seen.set(entry, k + 1);
      entry = { ...entry, stdout: String(entry.seq[Math.min(k, entry.seq.length - 1)]) };
    }
    const res = entry
      ? { status: entry.code, stdout: entry.stdout, stderr: entry.stderr, timedOut: false }
      : { status: 1, stdout: '', stderr: `[resource-shim] no match: ${[tool, ...argv].join(' ')}\n`, timedOut: false };
    const delay = entry ? entry.delay_ms : 0;
    execAsync.pending += 1;
    return new Promise((resolve, reject) => {
      const done = (fn) => {
        execAsync.pending -= 1;
        fn();
      };
      if (timeout !== undefined && timeout > 0 && delay > timeout) {
        setTimeout(() => done(() => reject(Object.assign(new Error(`${tool} timed out after ${timeout} ms`), { code: 'ETIMEDOUT' }))), timeout);
      } else if (delay > 0) {
        setTimeout(() => done(() => resolve(res)), delay);
      } else {
        done(() => resolve(res));
      }
    });
  }
  execAsync.calls = [];
  execAsync.pending = 0;
  return execAsync;
}

/** TRD 100-03: the slot meta `containers` value the sampler writes: `{count, bytes, items: [{id, bytes}], sampled_at}`. */
function containersMeta({ items = [], sampledAt } = {}) {
  const list = items.map((x) => ({ id: x.id, bytes: Math.round(x.gib * GIB) }));
  return { count: list.length, bytes: list.reduce((n, x) => n + x.bytes, 0), items: list, sampled_at: sampledAt };
}

/**
 * TRD 100-04: a plugin holder in `kind` slot `n` whose meta (pluginMeta) also carries the heartbeat's
 * `rss_sample_bytes` (`rssGib`, rounded bytes) and, when given, the container sampler's `containers`
 * (containersMeta of `{items, sampledAt}`). Returns the slot dir.
 */
function sampledHolder(h, kind, n, { pid, session_id = null, claude_pid = null, label = 'go test', rssGib = 1, containers = null, startedAt = '2026-12-28T12:30:00.000Z', cwd = '/tmp/wt' } = {}) {
  const meta = { ...pluginMeta({ pid, session_id, claude_pid, label, kind, started_at: startedAt, cwd }), rss_sample_bytes: Math.round(rssGib * GIB) };
  if (containers) meta.containers = containersMeta(containers);
  return writeSlotDir(kind === 'light' ? h.lightDir : h.heavyDir, n, { pid, cwd, command: label, meta });
}

/**
 * TRD 100-04: a literal early-warning notice (the shape strain.observe writes): episode 12:30 UTC on 12-28, written
 * three minutes later, load and swap bad, A's go test on top; `over` replaces top-level keys.
 */
function earlyWarningNotice(over = {}) {
  return {
    schema: 1,
    kind: 'early_warning',
    episode: 1798461000000,
    since: '2026-12-28T12:30:00.000Z',
    at: '2026-12-28T12:33:00.000Z',
    parts: [
      { id: 'load', text: 'load1 34.20 over 2 x 10 cpus' },
      { id: 'swap', text: 'swap written out at 3.1 GiB/h (limit 1 GiB/h)' },
    ],
    text: 'load1 34.20 over 2 x 10 cpus; swap written out at 3.1 GiB/h (limit 1 GiB/h)',
    top_jobs: [
      { label: 'go test', kind: 'heavy', session_id: SESSION_A.id, session_name: 'Biz org API', bytes: 6120328397, containers: { count: 2, bytes: 3650722202 }, minutes: 6 },
      { label: 'flutter test', kind: 'heavy', session_id: SESSION_B.id, session_name: null, bytes: 2469606195, containers: null, minutes: 2 },
    ],
    running: { heavy: 3, light: 1 },
    waiting: { heavy: 8, light: 0 },
    ...over,
  };
}

// ─── TRD 100-06: hung helper process tables (literal ps lines) ───

const HUNG_PS_ARGV = Object.freeze(['-axww', '-o', 'pid=,ppid=,etime=,time=,rss=,command=']);
const FSMONITOR_GIT = 'git -c protocol.ext.allow=never -c core.alternateRefsCommand=git for-each-ref --format=%(objectname) fsmonitor--daemon run';
const FSMONITOR_WRAPPER = `/bin/sh -c exec 3<&0; "$@" & watcher=$!; wait $watcher ${FSMONITOR_GIT}`;

const two = (n) => String(n).padStart(2, '0');

/** `ps etime` as ps prints it: `d-hh:mm:ss` from a day, `hh:mm:ss` from an hour, else `mm:ss`. */
function etimeText(sec) {
  const s = Math.floor(sec);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = `${two(m)}:${two(s % 60)}`;
  if (d) return `${d}-${two(h)}:${rest}`;
  return h ? `${two(h)}:${rest}` : rest;
}

/** macOS `ps time`: `m:ss.cc`. */
function cpuText(cpuS) {
  const cs = Math.round(cpuS * 100);
  const m = Math.floor(cs / 6000);
  const rest = cs - m * 6000;
  return `${m}:${two(Math.floor(rest / 100))}.${two(rest % 100)}`;
}

/** The HUNG_PS_ARGV text for rows `{pid, ppid, elapsedS, cpuS, rssKiB, command}`, padded as ps pads its columns. */
function procTable(rows) {
  return rows
    .map((r) => `${String(r.pid).padStart(4)} ${String(r.ppid).padStart(5)} ${etimeText(r.elapsedS).padStart(10)} ${cpuText(r.cpuS).padStart(9)} ${String(r.rssKiB).padStart(6)} ${r.command}\n`)
    .join('');
}

/** n Claude Code fsmonitor pairs: a `/bin/sh -c exec 3<&0; ...` wrapper under `claudePid` and its git child. */
function fsmonitorRows({ claudePid, n, firstPid, ageMin, cpuS = 0.4, rssKiB = 2048 }) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const wrapper = firstPid + 2 * i;
    rows.push({ pid: wrapper, ppid: claudePid, elapsedS: ageMin * 60, cpuS: 0.01, rssKiB, command: FSMONITOR_WRAPPER });
    rows.push({ pid: wrapper + 1, ppid: wrapper, elapsedS: ageMin * 60, cpuS, rssKiB, command: FSMONITOR_GIT });
  }
  return rows;
}

/** A polling loop a finished agent left (a `sleep 30` child), or a shell stuck on `cat /tmp/fifo`. */
function loopShellRows({ claudePid, pid, ageDays, child = 'sleep', cpuS }) {
  const age = ageDays * 86400;
  if (child === 'cat') {
    return [
      { pid, ppid: claudePid, elapsedS: age, cpuS: cpuS === undefined ? 0.02 : cpuS, rssKiB: 1200, command: 'bash -c cat /tmp/fifo' },
      { pid: pid + 1, ppid: pid, elapsedS: age, cpuS: 0.01, rssKiB: 600, command: 'cat /tmp/fifo' },
    ];
  }
  return [
    { pid, ppid: claudePid, elapsedS: age, cpuS: cpuS === undefined ? 2.5 : cpuS, rssKiB: 1600, command: 'zsh -c while true; do ...; sleep 30; done' },
    { pid: pid + 1, ppid: pid, elapsedS: 12, cpuS: 0, rssKiB: 800, command: 'sleep 30' },
  ];
}

/**
 * A flagged shell that holds other Claude sessions (100-06 verifier finding, 12-30): shell `pid` (12 d, a 12 s sleep
 * child pid+1, under `parentPid`: a Claude pid, or 1 for an orphan) with its own stuck `cat /tmp/fifo` (pid+30, 12 d);
 * another session's Claude `otherClaudePid` (a session file the caller writes) with its 3 d helper otherClaudePid+7;
 * and a `claude bg-spare` binary with no session file, otherClaudePid+17, with its 3 d child otherClaudePid+18.
 */
function crossSessionRows({ parentPid, pid = 600, otherClaudePid = 7003, shell } = {}) {
  const age = 12 * 86400;
  return [
    { pid, ppid: parentPid, elapsedS: age, cpuS: 2.5, rssKiB: 1600, command: shell || 'zsh -c while true; do ...; sleep 30; done' },
    { pid: pid + 1, ppid: pid, elapsedS: 12, cpuS: 0, rssKiB: 800, command: 'sleep 30' },
    { pid: pid + 30, ppid: pid, elapsedS: age, cpuS: 0.01, rssKiB: 600, command: 'cat /tmp/fifo' },
    { pid: otherClaudePid, ppid: pid, elapsedS: 3 * 86400, cpuS: 400, rssKiB: 500000, command: 'claude --resume cccccccc-0000-4000-8000-00000000000c' },
    { pid: otherClaudePid + 7, ppid: otherClaudePid, elapsedS: 3 * 86400, cpuS: 2, rssKiB: 90000, command: 'node /w/mcp-server.js' },
    { pid: otherClaudePid + 17, ppid: pid, elapsedS: 3 * 86400, cpuS: 5, rssKiB: 200000, command: 'claude bg-spare --bg-spare /tmp/cc-daemon-501/spare.sock' },
    { pid: otherClaudePid + 18, ppid: otherClaudePid + 17, elapsedS: 3 * 86400, cpuS: 1, rssKiB: 40000, command: 'node /w/helper.js' },
  ];
}

/**
 * A `claude --bg` session as the live tree had it (12-31): the background launcher `claude --bg-pt` (launcherPid,
 * under `launcherParent`, no session file) runs the session's Claude (claudePid, its session file the caller writes),
 * and that Claude holds three fsmonitor pairs 20 to 22 h old, wrapper then git: 34904/34906, 49560/49562, 64872/64873
 * (the pids `reap --mine --dry-run` listed as guarded). With `selfPid`, this command's own shell and node under the
 * session (selfPid - 1, selfPid), as `reap --mine` runs.
 */
function bgSessionRows({ launcherPid = 20385, claudePid = 20420, launcherParent = 1, selfPid = null } = {}) {
  const pair = (wrapper, git, ageH) => [
    { pid: wrapper, ppid: claudePid, elapsedS: ageH * 3600, cpuS: 0.01, rssKiB: 2048, command: FSMONITOR_WRAPPER },
    { pid: git, ppid: wrapper, elapsedS: ageH * 3600, cpuS: 0.4, rssKiB: 2048, command: FSMONITOR_GIT },
  ];
  const rows = [
    { pid: launcherPid, ppid: launcherParent, elapsedS: 23 * 3600, cpuS: 40, rssKiB: 180000, command: 'claude --bg-pt' },
    { pid: claudePid, ppid: launcherPid, elapsedS: 22 * 3600 + 600, cpuS: 700, rssKiB: 500000, command: 'claude' },
    ...pair(34904, 34906, 22),
    ...pair(49560, 49562, 21),
    ...pair(64872, 64873, 20),
  ];
  if (Number.isInteger(selfPid)) {
    rows.push(
      { pid: selfPid - 1, ppid: claudePid, elapsedS: 2, cpuS: 0.01, rssKiB: 1600, command: claudeShell('node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine') },
      { pid: selfPid, ppid: selfPid - 1, elapsedS: 1, cpuS: 0.1, rssKiB: 40000, command: 'node /Users/test/.claude/aoforge/bin/aof-tools.cjs resources reap --mine' },
    );
  }
  return rows;
}

/** A command as Claude Code's Bash tool runs it (checked 12-30): a zsh that sources its shell snapshot, then evals. */
function claudeShell(command) {
  return `/bin/zsh -c source /Users/test/.claude/shell-snapshots/snapshot-zsh-tbklly.sh 2>/dev/null || true && eval '${command}' < /dev/null && pwd -P >| /private/tmp/claude-7c1e-cwd`;
}

/**
 * A literal hung.json body (TRD 100-06): A (7001, "Biz org API") holds 2 fsmonitor helpers and a dead-wait loop, B
 * (7002) 4 fsmonitor helpers, C (7003) 2 stale shells; 9 helpers in 3 sessions; A looks stalled.
 */
function hungRecord({ at, sessions, orphaned, stalled, orphans_stopped } = {}) {
  const fsm = (count, firstPid) => ({ rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count, rss_bytes: count * 4 * MIB, oldest_s: 7200, pids: [...Array(count * 2).keys()].map((i) => firstPid + i) });
  return {
    schema: 1,
    at,
    sessions: sessions || [
      { claude_pid: 7002, session_id: SESSION_B.id, session_name: 'B session', count: 4, rss_bytes: 16 * MIB, groups: [fsm(4, 1500)] },
      { claude_pid: 7001, session_id: SESSION_A.id, session_name: 'Biz org API', count: 3, rss_bytes: 10 * MIB, groups: [fsm(2, 1000), { rule: 'dead_wait', shape: 'zsh -c', count: 1, rss_bytes: 2 * MIB, oldest_s: 172800, pids: [18151] }] },
      { claude_pid: 7003, session_id: SESSION_C.id, session_name: null, count: 2, rss_bytes: 4 * MIB, groups: [{ rule: 'shell', shape: 'zsh -c', count: 2, rss_bytes: 4 * MIB, oldest_s: 1036800, pids: [3600, 3602] }] },
    ],
    orphaned: orphaned || { count: 0, rss_bytes: 0, oldest_s: 0, pids: [], groups: [] },
    stalled: stalled || [{ kind: 'session', pid: 7001, session_id: SESSION_A.id, session_name: 'Biz org API', app: null, why: 'busy with no transcript write for 45 min and no CPU while no tool runs', minutes: 45 }],
    total: { count: 9, rss_bytes: 30 * MIB, sessions: 3 },
    truncated: false,
    orphans_stopped: orphans_stopped || { count: 0, pids: [] },
  };
}

/**
 * #211: the live `HUNG_PS_ARGV` rows for a hung record (hungRecord's shape) `ageMs` after its reading: every listed
 * pid alive with its group's shape (an fsmonitor group's even pids the wrapper, odd ones git; any other group a
 * `zsh -c` loop), started `oldest_s` before the reading, and each session's Claude and each stalled pid alive. `gone`
 * pids are left out; `reused` pids are alive with a `node` command started after the reading (a pid the system gave
 * to a new process).
 */
function hungLiveRows(record, { ageMs, gone = [], reused = [] } = {}) {
  const sinceS = Math.round(ageMs / 1000);
  const skip = new Set(gone);
  const fresh = new Set(reused);
  const rows = [];
  const seen = new Set();
  const push = (row) => {
    if (seen.has(row.pid) || skip.has(row.pid)) return;
    seen.add(row.pid);
    rows.push(fresh.has(row.pid) ? { ...row, elapsedS: 30, command: 'node /w/new-process.js' } : row);
  };
  const groupRows = (g, claudePid) => {
    g.pids.forEach((pid, i) => {
      const elapsedS = sinceS + (g.oldest_s || 3600);
      if (g.rule === 'fsmonitor') {
        const wrapper = i % 2 === 0;
        push({ pid, ppid: wrapper ? claudePid : pid - 1, elapsedS, cpuS: 0.4, rssKiB: 2048, command: wrapper ? FSMONITOR_WRAPPER : FSMONITOR_GIT });
      } else {
        push({ pid, ppid: claudePid, elapsedS, cpuS: 0.5, rssKiB: 1600, command: 'zsh -c while true; do ...; sleep 30; done' });
      }
    });
  };
  for (const s of record.sessions || []) {
    push({ pid: s.claude_pid, ppid: 1, elapsedS: sinceS + 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' });
    for (const g of s.groups || []) groupRows(g, s.claude_pid);
  }
  for (const g of (record.orphaned && record.orphaned.groups) || []) groupRows(g, 1);
  for (const x of record.stalled || []) {
    push({ pid: x.pid, ppid: 1, elapsedS: sinceS + 20 * 86400, cpuS: 900, rssKiB: 500000, command: x.kind === 'terminal' ? `/Applications/${x.app}.app/Contents/MacOS/${x.app}` : 'claude' });
  }
  return rows;
}

module.exports = {
  GIB,
  MIB,
  SYSCTL_ARGV,
  PS_TREE_ARGV,
  DOCKER_PS_ARGV,
  DOCKER_DF_ARGV,
  DOCKER_JOB_PS_ARGV,
  dockerJobPsText,
  dockerStatsText,
  containerScenario,
  fakeExecAsync,
  containersMeta,
  sampledHolder,
  earlyWarningNotice,
  SESSION_A,
  SESSION_B,
  deadPid,
  sysctlText,
  procFiles,
  writeProcRoot,
  psText,
  psCpuText,
  cpuTime,
  elapsed,
  processTree,
  STALLED_BUILD_RUNNER,
  lsofText,
  dockerPsText,
  dockerSystemDfText,
  duText,
  deepMerge,
  reading,
  holder,
  jobRecord,
  capacityFile,
  machineCapacityFile,
  backpressureCapacityFile,
  STICKY_BACKPRESSURE_TEXT,
  tmpBase,
  makeResourceHome,
  writeSlotDir,
  writeQueueEntry,
  writeClaudeSession,
  pluginMeta,
  PS_CPU_ARGV,
  cpuScenario,
  quietCpuScenario,
  stalledOldScript,
  scriptedClock,
  REPO_SLOT_RUNNER,
  REPO_HEAVY_SHIM,
  shimScenario,
  shimRun,
  shimTools,
  shimEnv,
  freshCapacity,
  OLD_HEAVY_SCRIPT,
  installOldHeavy,
  vmStatText,
  STICKY_SWAP_READING,
  STICKY_STATS,
  machineReading,
  IDLE_32_READING,
  BIG_BOX_READING,
  SMALL_MAC_READING,
  claudeTreePs,
  SAMPLE_TREE_A,
  agentSample,
  AGENT_SAMPLES_A,
  AGENT_SAMPLES_B,
  agentSampleLines,
  agentRegistry,
  writeAgentRegistry,
  SESSION_C,
  sessionsWithAgents,
  lockFile,
  lockRaceScript,
  machineSeams,
  failingMachineSeams,
  fakeExec,
  forbidRealExec,
  writeWaiters,
  writeHolders,
  aliveOnly,
  pulseSeams,
  signalsCapacityFile,
  pulseSequence,
  machineSequence,
  stateSignals,
  holdSignals,
  pulseCacheFile,
  swapHistoryCache,
  lightRuns,
  promotedCapacityFile,
  HUNG_PS_ARGV,
  FSMONITOR_GIT,
  FSMONITOR_WRAPPER,
  procTable,
  fsmonitorRows,
  loopShellRows,
  crossSessionRows,
  bgSessionRows,
  claudeShell,
  hungRecord,
  hungLiveRows,
};
