---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "02"
type: tdd
wave: 2
depends_on: ["93-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
autonomous: true
requirements: [RES-01, RES-02]
must_haves:
  truths:
    - "The light reading makes exactly one sysctl call, one `docker ps` (3 s timeout) and one `ps -axo` call on macOS, never `docker system df`, and returns a schema-1 reading even when every source fails (null fields plus `errors`)"
    - "The memory reading used at job start is one sysctl call on macOS and file reads on Linux, returning total, available, pressure and swap"
    - "Docker free disk is estimated without Docker: min(disk image max - allocated, host free) on Docker Desktop, statfs of the Docker root on Linux"
    - "The full reading adds `docker system df` (60 s timeout) and `du -sk` of every worktree under the configured roots"
    - "Slot holders are read from both slot dirs exactly as the old script writes them (owner line, optional meta.json, empty owner = held), with each holder's process-tree RSS"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
      provides: "resourcePaths({home, env}), RESOURCE_DEFAULTS, resourceConfig({home, fs})"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
      provides: "listHolders(dir, opts), listWaiters(queueDir, opts), parseOwnerLine(text), isAlive(pid)"
    - path: plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
      provides: "readMemory(opts), readLight(opts), readFull(opts), treeRss(psText, rootPid), dockerDiskEstimate(opts)"
      min_lines: 180
  key_links:
    - from: "probe.cjs readLight"
      to: "slot-dirs.cjs listHolders + treeRss"
      via: "held_rss_bytes is the sum of holders' tree RSS from one ps call"
      pattern: "held_rss_bytes"
    - from: "probe.cjs"
      to: "resource-fixtures.cjs SYSCTL_ARGV / DOCKER_PS_ARGV / PS_TREE_ARGV"
      via: "the probe calls exactly the argv the fixtures answer"
      pattern: "SYSCTL_ARGV"
---

# TRD 93-02: Probe readings, paths and slot-dir reader

<objective>
Implement the readings the capacity check and the limiter take: the light reading (Mark's hourly check, well under
1 s), the full reading (daily: `docker system df` and worktree sizes), the ~20 ms memory reading a job takes at start,
the cheap Docker free-disk estimate, and the read-only view of both slot directories with each holder's process-tree
RSS. Plus the paths and config module every later resources TRD uses.

Purpose: RES-01 and RES-02. Everything is injected (exec, fs, platform, home, proc root, clock) so tests run on the
93-01 shims and builders only.
Output: `lib/resources/paths.cjs`, `slot-dirs.cjs`, `probe.cjs` and their tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/resources/
├── paths.cjs        ← CREATE
├── paths.test.cjs   ← CREATE
├── slot-dirs.cjs    ← CREATE
├── slot-dirs.test.cjs ← CREATE
├── probe.cjs        ← CREATE
└── probe.test.cjs   ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Module style (CommonJS, synchronous, injected seams), as in `lib/service-installer.cjs` and `lib/global-config.cjs`:
```js
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
function realExec(cmd, args, { timeout = 3000 } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error, timedOut: !!(r.error && r.error.code === 'ETIMEDOUT') };
}
```
`lib/compat.cjs` exports `runtimeHome(home)` (`<home>/.claude/aoforge`): build the state dir from it
(`path.join(runtimeHome(home), 'state', 'resources')`), never from `os.homedir()`.

Global config file: `<home>/.claude/aoforge/global-config.json` (lib/global-config.cjs); read it directly with the
injected `fs` here, tolerate absence and bad JSON, take only its `resources` object.

The old limiter's owner line (93-RESEARCH section 3): `pid <pid> <HH:MM> <cwd> :: <command>`; the pid is field 2.
</codebase_examples>

<anti_patterns>
- Never `docker system df` in the light reading (10 s); never `memory_pressure` (needless); never `vm_stat` parsing
  when `kern.memorystatus_level` is available.
- Never throw from a reading: a failing source becomes `{source, message}` in `errors` and null fields.
- Do not delete anything in `slot-dirs.cjs`: it is read-only. Claiming and reclaiming are 93-05's.
- No `os.homedir()` / `process.env` reads inside functions: take `home`, `env` from options (defaults only at the
  outermost entry points of later TRDs).
</anti_patterns>

<error_recovery>
- `fs.statfsSync` exists from Node 18.15; if `typeof fs.statfsSync !== 'function'`, record an error for host free and
  use `max - allocated` alone.
- `spawnSync` with `ENOENT` (docker not installed): `docker.available = false`, no error spam beyond one entry.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (93-01: builders and the schema-1 reading)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs (93-01: fakeExec)
@plugins/aoforge/aoforge/bin/lib/compat.cjs (runtimeHome)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (Shared state; config keys)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (section 2, measurements)
</context>

<research_context>
- macOS: one `sysctl -n hw.memsize hw.ncpu kern.memorystatus_level kern.memorystatus_vm_pressure_level vm.swapusage
  vm.loadavg` takes ~3 ms; pressure level 1/2/4 = normal/warn/critical; available = level% x total.
- Docker Desktop disk image: `<home>/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw`, sparse;
  `st_size` = virtual max, `st_blocks * 512` = allocated; Docker VM memory: `MemoryMiB` in
  `<home>/Library/Group Containers/group.com.docker/settings-store.json`.
- Linux: `/proc/meminfo` MemAvailable/SwapTotal/SwapFree, `/proc/loadavg`, `/proc/pressure/memory` `some avg60`.
</research_context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: paths.cjs and slot-dirs.cjs</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs</files>
  <action>
Fixtures: 93-01's `makeResourceHome`, `writeSlotDir`, `writeQueueEntry`, `SESSION_A`, `SESSION_B`, `deadPid`.
Test list cases 1-6 first (RED), one at a time.

`paths.cjs`:
- `resourcePaths({home, env = {}})` -> `{stateDir, capacityFile, overridesFile, historyDir, queueDir(kind), agentsDir,
  sessionsDir, proxyDir, checkLock, heavySlotsDir, lightSlotsDir, slotsDir(kind), globalConfigFile}`.
  `stateDir` = `env.AOFORGE_RESOURCES_DIR || <runtimeHome(home)>/state/resources`; slot dirs
  `<home>/.cache/heavy-slots` and `<home>/.cache/heavy-light-slots`; `kind` is `'heavy'|'light'` (anything else throws).
- `RESOURCE_DEFAULTS` (frozen) = exactly the keys and values in 93-CONTEXT "Shared state" plus
  `docker_disk_image: null` (null = the platform default).
- `resourceConfig({home, fs})` -> `RESOURCE_DEFAULTS` deep-merged with `global-config.json`'s `resources` object;
  unknown keys kept; bad JSON or a non-object `resources` -> defaults plus `{warning}`.

`slot-dirs.cjs`:
- `isAlive(pid)`: `process.kill(pid, 0)`; true, false on `ESRCH`, true on `EPERM`; non-integer -> false.
- `parseOwnerLine(text)` -> `{pid, hhmm, cwd, command}`; returns `{pid: null}` for empty text (the instant between
  the old script's `mkdir` and `echo`). Split on the first ` :: ` for the command.
- `listHolders(dir, {fs, isAlive})` -> holders for every `slot<N>` directory, sorted by N:
  `{slot, pid, alive, owner_line, hhmm, cwd, command, plugin, label, kind, session_id, agent_id, started_at, admit_bytes}`;
  `plugin` true when `meta.json` exists (its fields fill label..admit_bytes; malformed meta = plugin false); an empty
  owner is `alive: true`. A missing dir -> `[]`.
- `listWaiters(queueDir, {fs, isAlive})` -> parsed `<pid>.json` entries with `alive`, sorted by `since` then pid;
  unreadable entries skipped.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs` exits 0</verify>
  <done>Cases 1-6 pass after an observed RED.</done>
  <recovery>If `slot10` sorts before `slot2`, sort by the parsed integer, not the name.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: readMemory, treeRss and the Docker disk estimate</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs</files>
  <action>
Test list cases 7-12 first (RED). All functions take `{exec = realExec, fs = require('fs'), platform = process.platform,
procRoot = '/proc', home, env = {}, now = () => Date.now(), cpus = () => require('os').cpus().length}`.

- `readMemory(opts)`: darwin -> one `exec('sysctl', SYSCTL_ARGV, {timeout: 2000})` (use the exact argv from
  `resource-fixtures.cjs`; define the constant in probe.cjs and have the fixture test assert they are equal), parse the
  six lines into `{memory, swap, cpu}` (swap `total = <n><K|M|G>  used = <n><K|M|G>`; load `{ a b c }`). linux ->
  read `<procRoot>/meminfo`, `loadavg`, `pressure/memory`; pressure from PSI `some avg60` (>= 40 critical, >= 10 warn,
  else normal), or from available % when PSI is missing (< 10 critical, < 20 warn). Other platforms -> `os.totalmem()`
  / `os.freemem()`, pressure null, plus an error. Return `{memory, swap, cpu, errors, took_ms}`.
- `treeRss(psText, rootPid)`: parse `pid ppid rss` rows, walk descendants of `rootPid` (inclusive), return bytes
  (KiB x 1024); 0 when the root is absent.
- `dockerDiskEstimate(opts, config)`: darwin -> image path `config.docker_disk_image ||
  <home>/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw`; `fs.statSync` -> `max = size`,
  `allocated = blocks * 512`; `fs.statfsSync(path.dirname(image))` -> host free `bavail * bsize`;
  `free_estimate = min(max - allocated, host_free)`; `source: 'docker-desktop-image'`. linux -> statfs of
  `config.docker_root || '/var/lib/docker'`: `max = blocks * bsize`, `allocated = (blocks - bfree) * bsize`,
  `free_estimate = bavail * bsize`, `source: 'statfs'`. Missing file -> `null` plus an error. Tests inject a fake `fs`
  with `statSync` / `statfsSync` returning literal numbers.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs` exits 0 (cases 7-12)</verify>
  <done>Cases 7-12 pass after an observed RED; one sysctl call per memory reading.</done>
  <recovery>If `vm.swapusage` arrives with `G` units on a large machine, the unit table handles it; add a case, not a special path.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: readLight and readFull</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs</files>
  <action>
Test list cases 13-19 first (RED).

`readLight(opts)` -> schema-1 reading (93-01 shape) with `kind: 'light'`:
1. `readMemory` (memory, swap, cpu).
2. `exec('docker', DOCKER_PS_ARGV, {timeout: 3000})` -> containers (5 tab-separated fields; empty session = null);
   failure or ENOENT -> `docker.available = false` and one error; Docker VM memory from `settings-store.json`
   `MemoryMiB` (darwin only, file read; absent -> null).
3. `dockerDiskEstimate`.
4. Slots: `listHolders` on both slot dirs; one `exec('ps', PS_TREE_ARGV, {timeout: 2000})` only when at least one
   holder has a live pid; each holder's `rss_bytes = treeRss(psText, pid)`; `held_rss_bytes` = sum over both kinds.
5. Queue: live waiter counts from `queue/heavy` and `queue/light`.
6. `took_ms` from `opts.now`; `at` = ISO of `now()`.
No source may throw; each failure appends to `errors`.

`readFull(opts)` = `readLight` plus, with `kind: 'full'`:
- `docker.system_df` from `exec('docker', DOCKER_DF_ARGV, {timeout: 60000})` (one JSON object per line; failure ->
  null plus error);
- `worktrees`: roots = `config.worktree_roots` when non-empty, else `[<home>/Source/.df-worktrees]` if it exists;
  a worktree is any directory at depth 1 or 2 under a root that contains a `.git` FILE (not directory); one
  `exec('du', ['-sk', ...paths], {timeout: 300000})`; `total_bytes` and `top` = the 20 largest
  `{path, bytes}`; no roots -> `null`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs` exits 0 (cases 7-19)</verify>
  <done>All 19 cases pass after an observed RED; the light reading's exec log has no `system df` and at most 3 calls.</done>
  <recovery>If `du` with hundreds of paths exceeds ARG_MAX, batch paths 200 per call and sum.</recovery>
</task>

</tasks>

## Test list

1. `resourcePaths({home})` puts state under `<home>/.claude/aoforge/state/resources` and slots under `<home>/.cache`; `AOFORGE_RESOURCES_DIR` moves only the state dir; `queueDir('medium')` throws.
2. `resourceConfig` returns the defaults with no config file; a `resources.max_heavy_slots: 3` file overrides that key only; bad JSON -> defaults with a warning.
3. `parseOwnerLine('pid 66802 12:30 /tmp/wt :: go test ./...')` -> pid 66802, command `go test ./...`; a command containing ` :: ` keeps everything after the first separator.
4. `listHolders` reads an old-script slot (owner only) as `plugin: false` and a plugin slot (owner + meta) with its label and session; an empty owner is held and alive.
5. Isolation: `listHolders` reports SESSION_B's live holder as alive with `session_id` B and a `deadPid()` holder as `alive: false`; nothing is deleted.
6. `listWaiters` sorts by `since`, marks a dead waiter `alive: false`, skips a corrupt file.
7. `readMemory` on darwin parses the 2026-12-28 sysctl text: total 34359738368, available_pct 40, pressure warn, swap used 12013.06 MiB in bytes, 10 cpus, load15 8.06; exactly one exec call.
8. Pressure level 4 -> critical; level 1 -> normal; an unexpected value -> null.
9. `readMemory` on linux reads MemAvailable and PSI `avg60=15.00` -> warn; without the pressure file and 8 % available -> critical.
10. A sysctl that times out returns null memory fields and one error; it does not throw.
11. `treeRss` sums a root with two children and one grandchild; an unrelated process is not counted; a missing root -> 0.
12. `dockerDiskEstimate`: size 1 TiB, allocated 126 GB, host free 223 GB -> estimate = min(1 TiB - 126 GB, 223 GB) = 223 GB; host free 10 GB -> 10 GB; missing image -> null plus error.
13. `readLight` with shims for every source returns a complete schema-1 reading; `kind: 'light'`; errors empty.
14. `readLight` never calls `docker system df`, `du` or `vm_stat` (exec log).
15. Docker not installed (ENOENT) -> `docker.available false`, containers `[]`, the reading still completes.
16. Two live holders (A heavy, B light) -> `held_rss_bytes` is the sum of both trees from one `ps` call; no ps call with no live holder.
17. Wrong-session: holders of SESSION_A and SESSION_B are both reported with their own `session_id`; the reading never merges them.
18. `readFull` adds `system_df` rows and worktree sizes; a worktree root with a `.git` directory (a main checkout) is not measured.
19. `readFull` with `docker system df` timing out keeps every light field and records one error.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "os\\.homedir\\(|process\\.env" plugins/aoforge/aoforge/bin/lib/resources/paths.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs` is empty.
- `rg -n "system', *'df'|system df" plugins/aoforge/aoforge/bin/lib/resources/probe.cjs` appears only inside `readFull`.
</verification>

<success_criteria>
- RES-01: the light reading is complete, cheap and never fails. RES-02 (reading half): the full reading measures Docker and worktrees.
- Later TRDs read slots and memory only through these functions.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-02-SUMMARY.md` via
`aof-tools summary post`. Executors: scoped tests through `~/.local/bin/heavy --light`; no real `sysctl`, `docker` or
`ps` in any test; no subagents.
</output>
