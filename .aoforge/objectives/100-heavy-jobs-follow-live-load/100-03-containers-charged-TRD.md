---
objective: 100-heavy-jobs-follow-live-load
trd: "03"
type: tdd
wave: 3
depends_on: ["100-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
autonomous: true
requirements: [RES-53, RES-56]
must_haves:
  truths:
    - "The light reading finds docker when the bare `docker` is not on PATH (launchd), by trying its known install paths after ENOENT, and counts the running containers"
    - "A container-creating job samples, every 30 s, the containers created since it started and not labelled for another session, with one docker ps and at most one docker stats, async with 3 s timeouts (never spawnSync, so signal forwarding and the heartbeat are never held up), and stops at a docker failure"
    - "Those containers are charged to the job: its slot meta (`containers`), its job record (`containers_peak_bytes`), its measured size (peak_rss + containers_peak) and the capacity reading's held memory, each container once"
    - "A container created before the job started, or labelled aoforge.session for another session, is never charged to it"
    - "`resources slots` shows a holder's containers; a job that starts no containers runs no docker command"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
      provides: "docker CLI resolution after ENOENT (dockerPaths seam of probe, runner and capacity check), runDocker and runDockerAsync, DOCKER_JOB_PS_ARGV, container memory parse; readSlots charges fresh container samples once each"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "the container sampler, rss_sample_bytes in the heartbeat, containers_peak_bytes in the record"
    - path: plugins/aoforge/aoforge/bin/lib/resources/history.cjs
      provides: "a job's size = peak_rss_bytes + containers_peak_bytes"
  key_links:
    - from: "runner.cjs spawnJob timers"
      to: "probe.cjs runDocker"
      via: "the container sampler for jobs labelOf marks creates_containers"
      pattern: "creates_containers"
    - from: "probe.cjs readSlots"
      to: "slot meta containers.items"
      via: "held_rss_bytes adds each fresh container id once"
      pattern: "containers_bytes"
---

# TRD 100-03: Containers are charged to the job that started them

<objective>
Count the memory a job puts in Docker. A `go test` with testcontainers or a `docker compose up -d` starts containers
in the Docker VM, outside the job's process tree, so today nobody is charged for them, and the hourly reading cannot
even run `docker` under launchd. From this TRD the runner samples a container-creating job's own containers every
30 s with the docker CLI and charges them to the job's slot, its job record and its measured size; the capacity
reading counts them in the held memory once each; and the light reading finds docker at its install path.

Purpose: RES-53 (charge, attribution, the docker path fix), RES-56. OBJECTIVE.md P-56 fixes the method and its cost.
Output: changes in `probe.cjs`, `slot-dirs.cjs`, `runner.cjs`, `history.cjs`, `capacity.cjs`, `slots-view.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`probe.readDocker(o, errors, config)`: one `o.exec('docker', DOCKER_PS_ARGV, {timeout: DOCKER_PS_TIMEOUT_MS})`
(3000); an ENOENT error gives `docker is not installed (ENOENT)` in `errors` (source `docker-ps`); otherwise each line
`id\tname\timage\tstatus\tsession` becomes a container. `withDefaults(opts)` builds the seams (`exec`, `fs`, `home`,
...); exec is looked up at call time as `module.exports.realExec`, so `fx.forbidRealExec()` covers it.
`readSlots(o, errors, p)`: one `ps` for every live holder, `h.rss_bytes = treeRss(psText, h.pid)`, `held_rss_bytes`
the sum.

`runner.spawnJob(o, s, env, sample, beat)` starts the child and runs `every(fn, first, interval)` timers for the tree
sampler (`sampleFirstMs` 1000 / `sampleEveryMs` 5000) and the heartbeat (`heartbeatEveryMs` 60000); `makeHeartbeat`
patches `{progress}` into the job's own meta with `slots.updateSlotMeta` (which refuses a dir whose owner pid is not
ours). `labelOf(argv)` returns `{label, kind, creates_containers}`; the classifier sets `creates_containers` true for
`go test`, `npm|pnpm|yarn test` and `docker compose up -d`.

`history.summarise` sorts `peak_rss_bytes > 0`; `capacity.deriveLimits` charges running jobs as `atAdmit = sum of
max(h.rss_bytes, h.admit_bytes || kind admit)` over live holders.

Docker output formats (docker 27): `docker ps --format '{{.CreatedAt}}'` prints `2026-12-30 17:08:12 -0500 EST`;
`docker stats --no-stream --format '{{.MemUsage}}'` prints `1.234GiB / 7.654GiB`, `512.3MiB / 7.654GiB` or `0B / 0B`.
</codebase_examples>

<anti_patterns>
- Do not measure Docker VM growth or match container names (P-56).
- Do not look at the known install paths unless the bare `docker` gave ENOENT: tests answer `docker` through fake
  exec, and a stat of the real `/usr/local/bin` would be a read of the real machine.
- Never run docker for a job that starts no containers, never more than one `docker ps` and one `docker stats` per
  sample, never `docker system df` or `docker inspect` here.
- Never write another holder's meta; never charge a container whose `aoforge.session` label names another session.
- Fixtures are literal docker output typed here; no generated data.
</anti_patterns>

<error_recovery>
- **Pinned tests (name each in the SUMMARY):** probe.test.cjs case 15 (`Docker not installed`) simulates ENOENT for
  the bare `docker`; with the new retry it would find the real `/usr/local/bin/docker`: give it `dockerPaths: []`.
  `dockerPaths` is a seam of the probe, the runner and the capacity check, and defaults to `[]` in the runner tests'
  `jobOpts`, in the resources-cli test helpers and in every capacity or check case whose fake answers docker with
  ENOENT (capacity.test.cjs, resources-cli.test.cjs `check` cases, doctor-checks 40-resource-capacity.test.cjs if it
  reads the machine), so no test ever stats a real docker path. Runner case 8 passes it explicitly.
- The container sampler is async (`o.execAsync`, default `child_process.execFile` with `timeout` and `killSignal
  'SIGKILL'`); never `spawnSync` or `o.exec` in the runner. If a runner case's timing changes, its fake async exec has a
  delay beyond the 3000 ms timeout.
- If `deriveLimits` cases that pin `inputs.jobs` change, the holder fixtures gained containers by mistake: holders
  without `containers` meta must count exactly as before.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (P-56)
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (DOCKER_PS_ARGV, withDefaults, readDocker 440-459, readSlots 461-482)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (spawnJob 277-341, makeHeartbeat 349-398, runJob sampler 531-600)
@plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs (listHolders)
@plugins/aoforge/aoforge/bin/lib/resources/history.cjs (summarise)
</context>

<gotchas>
- CreatedAt parse: `^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})` -> `${date}T${time}${hh}:${mm}`; a
  line that does not parse is never charged. A container counts as the job's when created at or after the job's
  start minus 2000 ms (clock skew between the host and the VM).
- MemUsage parse: the part before ` / `, units `B`, `KiB`, `MiB`, `GiB`, `TiB` (1024 steps) and `kB`, `MB`, `GB`
  (1000 steps); anything else is 0 and that container is listed with `bytes: 0`.
- `docker stats` takes the ids as arguments: `['stats', '--no-stream', '--no-trunc', '--format',
  '{{.ID}}\t{{.MemUsage}}', ...ids]`, timeout 3000. `DOCKER_JOB_PS_ARGV` is `['ps', '--no-trunc', '--format',
  '{{.ID}}\t{{.CreatedAt}}\t{{.Label "aoforge.session"}}']`, timeout 3000.
- A container sample is fresh for the capacity reading while `sampled_at` is at most 120 s old.
- Timers: `containerFirstMs` (default 10000) and `containerEveryMs` (default 30000) seams, like `sampleFirstMs`.
- One sample in flight at a time: a timer tick while the previous sample's promise is pending skips; the job's exit
  cancels the timer and ignores a sample that resolves later (no meta write after release).
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures; docker found after ENOENT; the reading charges fresh container samples once</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs</files>
  <action>
Fixture case F1 first, then test list cases 1-4.
- Fixtures: `dockerJobPsText([{id, createdAt, session}])` (three tab-separated fields per line);
  `dockerStatsText([{id, mem}])` (`<id>\t<mem>` per line); `containerScenario({ps, stats, psCode = 0, statsCode = 0,
  psDelayMs = 0})` -> a `makeScenario`-style scenario answering `docker` for `DOCKER_JOB_PS_ARGV` and for any `stats`
  argv; `fakeExecAsync(scenario)` -> an `execAsync(cmd, args, {timeout})` returning a promise that resolves after the
  scenario's delay with real `setTimeout` (rejects with a timeout error past `timeout`), recording calls; `containersMeta({items: [{id, gib}], sampledAt})` -> the slot meta `containers` value `{count, bytes, items:
  [{id, bytes}], sampled_at}`.
- `probe.cjs`: `withDefaults` gains `dockerPaths` (default `/usr/local/bin/docker`, `/opt/homebrew/bin/docker`,
  `<home>/.docker/bin/docker`, `/Applications/Docker.app/Contents/Resources/bin/docker`, `<home>/.orbstack/bin/docker`,
  `/usr/bin/docker`). `runDocker(o, args, timeout)` -> `{res, cli}`: run `o.dockerCli || 'docker'`; on an ENOENT error
  try each `dockerPaths` entry that `o.fs.existsSync` finds, once, and return the first that runs. `readDocker` uses
  it and records `docker.cli` (null when none ran); with none found the error text stays `docker is not installed
  (ENOENT)`. Export `runDocker`, `runDockerAsync` (the same over `o.execAsync`), `DOCKER_JOB_PS_ARGV`, `parseDockerCreated`,
  `parseMemUsage`. `readLight`/`readFull` take `dockerPaths` from their options (the capacity check passes its own).
- `readSlots`: for each live holder whose meta `containers.sampled_at` is at most 120 s old, `h.containers_bytes` = the
  bytes of its `items` whose id no earlier holder (heavy dir first, then light, slot order) charged; `held_rss_bytes`
  adds them. Dead holders and stale samples add 0.
- `slot-dirs.listHolders` picks `containers` and `rss_sample_bytes` (null when absent).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs` exits 0</verify>
  <done>F1 and cases 1-4 pass with RED evidence; probe case 15 passes with `dockerPaths: []` (named change); every other probe case passes unchanged.</done>
  <recovery>If an existing probe case now calls docker twice, its fake answered ENOENT for the bare name: give that case `dockerPaths: []` too and name it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The runner's container sampler and the job's measured size</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs</files>
  <action>
Test list cases 5-11 and 10b.
- `runJob`: when `labelOf(o.argv).creates_containers` is true, build a container sampler and pass it to `spawnJob`
  as a third timer (`containerFirstMs`, `containerEveryMs`):
  ```
  started = the job's start (s.now() at spawn); cli cached per job; stopped = false; inFlight = false
  async sample(): if stopped or inFlight return; inFlight = true (finally false)
    {res, cli} = await probe.runDockerAsync({...o, dockerCli, dockerPaths: o.dockerPaths}, DOCKER_JOB_PS_ARGV, 3000)
      (async twin of runDocker over o.execAsync; same ENOENT -> dockerPaths rule); a failure (ENOENT, non-zero,
      timeout) -> stopped = true; return
    mine = lines whose created >= started - 2000 and whose session label is '' or this session's id
    items = mine.length ? stats of mine (one awaited `docker stats`; a failure -> stopped = true; return) : []
    if the job has exited: return (no write after release)
    bytes = sum; peakContainers = max(peakContainers, bytes)
    slots.updateSlotMeta(own dir, {containers: {count, bytes, items, sampled_at: now}})
  ```
  The record gains `containers_peak_bytes` (null when the sampler never sampled, 0 when it sampled none). The tree
  sampler keeps its latest sample, and the heartbeat's meta patch adds `rss_sample_bytes` (null before the first).
- `history.summarise` sizes a job as `(peak_rss_bytes || 0) + (containers_peak_bytes || 0)` (kept only when > 0), for
  `byLabel`, `byKind` and `byLightLabel` alike.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs` exits 0</verify>
  <done>Cases 5-11 and 10b pass with RED evidence; `rg -n "spawnSync|execFileSync" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` prints nothing new; every existing runner and history case passes unchanged (their records carry no containers and their jobs either start none or have no docker in their fake).</done>
  <recovery>If an existing `go test` runJob case now calls docker, its fake exec answers status 1 for docker: the sampler stops after one call. Set `containerFirstMs` beyond that case's job length rather than changing its assertions, and name it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Running jobs count their containers in the check; `resources slots` shows them</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs</files>
  <action>
Test list cases 12-14.
- `deriveLimits` `atAdmit`: `max((h.rss_bytes || 0) + (h.containers_bytes || 0), h.admit_bytes || kind admit)`.
- `slots-view` holder rows append (after STUCK, before the `(light -> heavy ...)` text of 100-02) `  +<n> container(s)
  <x.x> GiB` when the holder's `containers` is fresh (at most 120 s old) with count > 0; `--json` carries `containers`
  and `rss_sample_bytes`.
- Header comments of probe.cjs and runner.cjs: one paragraph each for TRD 100-03.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0</verify>
  <done>Cases 12-14 pass with RED evidence; each touched test file ends with its `forbidRealExec` case passing; then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate.</done>
  <recovery>If a slots-view row shifts, the container text was put inside the padded columns: append it after the last column.</recovery>
</task>

</tasks>

## Test list

Fixtures:

- F1. `dockerJobPsText([{id: 'c1', createdAt: '2026-12-28 12:30:05 +0000 UTC', session: ''}])` is `c1\t2026-12-28 12:30:05 +0000 UTC\t\n`; `dockerStatsText([{id: 'c1', mem: '1.5GiB / 7.6GiB'}])` is `c1\t1.5GiB / 7.6GiB\n`; `containersMeta({items: [{id: 'c1', gib: 1.5}], sampledAt})` has count 1 and bytes 1.5 GiB.

The reading (probe.test.cjs):

1. The launchd case: the bare `docker` answers ENOENT and `dockerPaths` is `[<temp home>/bin/docker]` (an empty file): the reading retries that path once, `docker.available` true, `docker.cli` that path, 2 containers from the fake `docker ps`, no `docker-ps` error.
2. Not installed: ENOENT and `dockerPaths: []`: `available` false and `docker is not installed (ENOENT)` as before; probe case 15 now passes `dockerPaths: []`.
3. On PATH: the bare `docker` answers: no `existsSync` of any known path (an `fs` wrapper records the calls) and one docker call.
4. Held memory: heavy slot1 (A, tree 1 GiB, containers c1 1.0 GiB fresh) and heavy slot2 (B, tree 1 GiB, containers c1 1.0 GiB and c2 0.5 GiB fresh): `held_rss_bytes` 3.5 GiB (c1 once); slot1 `containers_bytes` 1 GiB, slot2 0.5 GiB; a sample 5 min old adds 0; a dead holder adds 0.

The runner (runner.test.cjs, fake clock and fake spawn; `containerFirstMs: 10, containerEveryMs: 20`):

5. Charged: `go test ./internal/migrate` starts at T0; `docker ps` lists c0 created at T0 - 1 h and c1 created at T0 + 5 s: `docker stats` is asked for c1 only; the job's meta has `containers {count: 1, bytes: 1.5 GiB, items: [{id: 'c1', bytes}], sampled_at}`; with a second sample at 2.0 GiB the record's `containers_peak_bytes` is 2.0 GiB.
6. Labels: c2 labelled `aoforge.session=<B>` and created after A's start is never charged to A; c3 labelled with A's id is.
7. No containers: `node --test a.test.cjs` makes zero docker calls and records `containers_peak_bytes: null`.
8. Docker fails: ENOENT with `dockerPaths: []` passed explicitly -> one call, sampling stops, `containers_peak_bytes: null`; `docker ps` timing out (delay over 3000 ms) -> stops after one call; `docker stats` exiting 1 -> no charge, stops.
9. Budget: over five samples, each is exactly one `docker ps` (timeout 3000) and one `docker stats` (timeout 3000) when a container is charged, no `docker stats` when none is.
10b. Async: a fake `docker ps` that resolves after 300 ms (real timers, heartbeatEveryMs 20, containerFirstMs 10): while it is pending the heartbeat writes its meta at least twice and an emitted `SIGTERM` reaches the child at once (the fake child records it before the docker promise resolves); a tick during the pending call starts no second `docker ps`; after the job exits a late-resolving sample writes nothing.
10. Heartbeat and isolation: the heartbeat writes `rss_sample_bytes` (the latest tree sample) into A's own meta; B's slot meta in the same dir tree is byte-identical after A's job.
11. Size (history.test.cjs): records with `peak_rss_bytes` 1 GiB and `containers_peak_bytes` 2 GiB count 3 GiB in `byLabel`, `byKind` and `byLightLabel`; records without `containers_peak_bytes` are unchanged.

The check and the view:

12. `deriveLimits`: a holder with `rss_bytes` 1 GiB, `containers_bytes` 2 GiB and `admit_bytes` 1.5 GiB counts 3 GiB in `inputs.jobs`; a holder without containers counts as before.
13. `resources slots`: a holder with 1 fresh container ends its row `  +1 container 1.5 GiB`, with 2 `  +2 containers 3.0 GiB`; a stale or empty sample adds nothing; `--json` carries `containers` and `rss_sample_bytes`; other rows byte-identical.
14. Guards: `no test in this file called the real exec` in probe, runner, capacity and slots-view tests.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>full suite: push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`)</test>
</validation_gates>

<verification>
- Post the SUMMARY (`aof-tools summary post`) and run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd
  finalize 100-03`, then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`). Record its result in the SUMMARY when it
  reports; known base failures only (aoforge-watch and handoff-e2e without node-pty).
- No test runs a real `docker`; every docker answer is a fixture literal.
</verification>

<success_criteria>
- RES-53: cases 1-9 and 11-13 (the docker path fix, attribution by creation time and label, the charge in meta,
  record, size and held memory, the cost bound, the view).
- RES-56: cases 6 and 10 (B's containers and meta never touched or charged by A); case 14.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-03-SUMMARY.md` via `aof-tools summary
post`, quoting case 5's meta `containers` value and case 13's row as printed, and listing every named expected test
change. Executors: scoped tests through `~/.local/bin/heavy --light`; no full local `npm test` (CI runs it); no
subagents.
</output>
