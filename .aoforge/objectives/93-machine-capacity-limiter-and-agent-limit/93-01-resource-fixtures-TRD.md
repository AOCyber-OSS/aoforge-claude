---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
autonomous: true
requirements: [RES-01]
must_haves:
  truths:
    - "One scenario object drives both an in-process fake exec (unit tests) and PATH shims (CLI tests) for sysctl, vm_stat, docker, ps, du, df, launchctl and a fake job, so no test reaches the real tool"
    - "A shim logs every argv and fails loudly (exit 1, `[resource-shim] no match`) on an argv its scenario does not answer"
    - "Builders produce the exact text each real tool prints (sysctl -n, ps -axo, docker ps --format, docker system df --format json, du -sk, /proc files) and the canonical reading, job, capacity, slot-dir and hook-payload shapes later TRDs consume"
    - "A fake home holds `.cache/heavy-slots`, `.cache/heavy-light-slots` and `.claude/aoforge/state/resources/`; nothing reads or writes the real home"
    - "Two fixed sessions A and B (ids, a live pid, a provably dead pid) exist for wrong-session isolation cases"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs
      provides: "makeScenario, fakeExec(scenario), installResourceShims({dir, scenario}) -> {binDir, env(extra), calls(tool)}"
      min_lines: 120
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "makeResourceHome, text builders, reading/job/capacity builders, writeSlotDir, writeQueueEntry, SESSION_A, SESSION_B, deadPid"
      min_lines: 200
    - path: plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js
      provides: "bashPayload, agentPayload, subagentStartPayload, subagentStopPayload, postAgentPayload, stopPayload, writeTranscriptLayout"
    - path: plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
      provides: "self-test of every shim and builder"
  key_links:
    - from: "resource-shims.cjs installResourceShims"
      to: "PATH of spawned aof-tools / aof-slot processes"
      via: "shim.env() puts <dir>/bin first and HOME at the fake home"
      pattern: "PATH"
    - from: "resource-fixtures.cjs reading()"
      to: "lib/resources/probe.cjs output (93-02) and capacity.cjs input (93-04)"
      via: "the schema-1 reading shape defined in this TRD"
      pattern: "schema: 1"
---

# TRD 93-01: Resource fixtures: PATH shims and hand-built builders

<objective>
Build the fixtures every objective-93 and objective-94 test uses: a scenario-driven fake for each external tool the
resource code calls (one object feeds both an in-process `fakeExec` and executable PATH shims), hand-built text
builders that reproduce each tool's real output, the canonical data shapes (reading, job record, capacity file, slot
dir, queue entry), hook payload builders, a fake home, and two fixed sessions for isolation tests.

Purpose: Mark's playbook makes fixture builders the first task and forbids real Docker, launchd, `sysctl` or `ps` in
tests. Defining the reading schema here, once, lets 93-02 (producer) and 93-04 (consumer) run in different waves
without drift.
Output: `__fixtures__/resource-shims.cjs`, `__fixtures__/resource-fixtures.cjs`, `hooks/__fixtures__/resource-hook-fixtures.js`,
and the self-test `lib/resource-fixtures.test.cjs`.
</objective>

<file_tree>
plugins/aoforge/
├── aoforge/bin/lib/__fixtures__/resource-shims.cjs     ← CREATE
├── aoforge/bin/lib/__fixtures__/resource-fixtures.cjs  ← CREATE
├── aoforge/bin/lib/resource-fixtures.test.cjs          ← CREATE
└── hooks/__fixtures__/resource-hook-fixtures.js        ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The PATH-shim pattern to copy is `__fixtures__/gh-shim.cjs` (TRD 46-01): the shim body is a self-contained function
serialised with `Function#toString` into an executable file whose first line is `#!/usr/bin/env node`; each call
appends `JSON.stringify(argv)` to a jsonl; the answer comes from a JSON table (exact key, then the longest prefix key);
an unmatched argv prints `[gh-shim] no match: <argv>` and exits 1; `shim.env()` puts the shim dir first on PATH and
points HOME at a temp dir. Read lines 1-120 of that file before writing.

Fake-home builders in the house style (`doctor-fixtures.cjs`): `fs.mkdtempSync(path.join(os.tmpdir(), 'aof-res-'))`,
literal hand-written content, a returned `cleanup()` that `fs.rmSync(dir, {recursive: true, force: true})`.

Exact real outputs to reproduce (measured 2026-12-28, 93-RESEARCH section 2):
```
$ sysctl -n hw.memsize hw.ncpu kern.memorystatus_level kern.memorystatus_vm_pressure_level vm.swapusage vm.loadavg
34359738368
10
40
2
total = 13312.00M  used = 12013.06M  free = 1298.94M  (encrypted)
{ 5.75 7.41 8.06 }
```
`ps -axo pid=,ppid=,rss=` prints right-aligned columns, RSS in KiB: `  2304 94489 812336`.
The old limiter's slot owner line: `pid 66802 12:30 /Users/x/wt :: go -C /Users/x/wt test -p 1 ./internal/...`.
</codebase_examples>

<anti_patterns>
- No generated or random data: every builder default is a literal value written in the file (no_llm_test_data).
- No property-based testing library; descriptive `test('...')` names (no_property_based_default, no_gherkin_layer).
- A shim must never fall through to the real tool: `env()` sets PATH to `<binDir>:` followed only by the directory of
  `process.execPath` (so `#!/usr/bin/env node` resolves), never `/usr/bin` or `/opt/homebrew/bin`.
- Never touch the real `~/.cache/heavy-slots`, `~/.claude` or launchd; never `docker` for real.
- Do not import any `lib/resources/*` module here (they do not exist yet and must not be required by fixtures).
</anti_patterns>

<error_recovery>
- If a shim's shebang cannot find node in a test, the PATH lost `path.dirname(process.execPath)`; append it in `env()`.
- If the self-test is slow, a shim `delay_ms` is set where it should not be; only the timeout cases set it.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-shim.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/doctor-fixtures.cjs (lines 1-80, house style)
@plugins/aoforge/hooks/__fixtures__/gate-fixtures.js (preToolUsePayload shape)
@plugins/aoforge/hooks/__fixtures__/stop-fixtures.js (stopPayload shape)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (Shared state)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (sections 1-3)
</context>

<gotchas>
- `vm.swapusage` uses `M` suffixes with two decimals and two spaces between fields; keep the builder byte-exact.
- `kern.memorystatus_vm_pressure_level` is 1, 2 or 4 (not 3).
- The dead pid: spawn `node -e 0` with `spawnSync`, keep its pid; it has exited when spawnSync returns. Assert
  `process.kill(pid, 0)` throws `ESRCH` in the self-test so a reused pid is caught, and pick another if not.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Scenario, fakeExec and PATH shims</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Test list first (cases 1-5 below), RED against an empty module, then implement.

`makeScenario(spec)` returns a plain object `{ tools: { <tool>: [ { argv: string[] | null, prefix: boolean, code,
stdout, stderr, delay_ms } ] } }`; `spec` maps tool names to arrays of `{argv, prefix?, code = 0, stdout = '', stderr =
'', delay_ms = 0}`; `argv: null` is the tool's catch-all answer. Tools: `sysctl`, `vm_stat`, `docker`, `ps`, `du`, `df`,
`launchctl`, `fake-job`.

Matching (shared by both fakes, one function `answer(scenario, tool, argv)`): exact argv first, then the longest
`prefix: true` entry whose argv is a prefix, then the catch-all, else `null`.

`fakeExec(scenario)` returns `exec(cmd, args, opts) -> {status, stdout, stderr, error?, timedOut}` with the same shape
the resource modules will use (`child_process.spawnSync`-like, synchronous): `cmd` is reduced to its basename; an
unknown tool or no match returns `{status: 1, stderr: '[resource-shim] no match: <tool> <argv>'}`; a `delay_ms` above
`opts.timeout` returns `{status: null, timedOut: true}` without sleeping. It records every call in `exec.calls`
(`[{tool, argv}]`).

`installResourceShims({dir, scenario})` writes `<dir>/scenario.json` and one executable per tool into `<dir>/bin`
(mode 0755). Each shim script: appends `JSON.stringify({tool, argv})` to `<dir>/calls.jsonl`, loads the scenario,
applies the same matching (inline copy inside the serialised function), sleeps `delay_ms` with
`Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)`, writes stdout/stderr, exits with `code`.
`fake-job` is special: it reads its own flags `--ms <n>` (sleep), `--exit <n>`, `--touch <file>` (create the file
first), `--print <text>`, and logs `process.env.AOFORGE_SLOT`, `DOCKER_HOST` and `CLAUDE_CODE_SESSION_ID` into the
call record, so runner tests can see what the child received. Returns `{dir, binDir, env(extra = {}), calls(tool?)}`;
`env()` = `{...extra, PATH: binDir + ':' + path.dirname(process.execPath), HOME: extra.HOME || dir}`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0 (cases 1-5)</verify>
  <done>Cases 1-5 pass after an observed RED; unmatched argv fails loudly in both fakes.</done>
  <recovery>If the serialised shim cannot see a helper, it referenced something outside its own body: inline it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Text builders, canonical shapes, fake home and sessions</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
RED with cases 6-12, then implement. Every default below is a literal.

Text builders (exact formats):
- `sysctlText({totalBytes = 34359738368, cpus = 10, levelPct = 40, pressure = 2, swapTotalMiB = 13312, swapUsedMiB = 12013.06, load = [5.75, 7.41, 8.06]})`
  -> the six lines in codebase_examples order; `SYSCTL_ARGV` exports the argv
  `['-n','hw.memsize','hw.ncpu','kern.memorystatus_level','kern.memorystatus_vm_pressure_level','vm.swapusage','vm.loadavg']`
  that 93-02 must use.
- `procFiles({memTotalKiB, memAvailableKiB, swapTotalKiB, swapFreeKiB, load, psiSomeAvg60})` -> `{ 'meminfo': ..., 'loadavg': ..., 'pressure/memory': ... }`
  in Linux formats (`MemTotal:       32768000 kB`; `0.50 0.40 0.30 1/200 12345`; `some avg10=0.00 avg60=5.00 avg300=0.00 total=0`);
  `writeProcRoot(dir, files)` writes them under a fake `/proc` root.
- `psText(rows)` rows `{pid, ppid, rssKiB}` -> right-aligned `ps -axo pid=,ppid=,rss=` output; `PS_TREE_ARGV`.
- `dockerPsText(containers)` rows `{id, name, image, status, session = ''}` -> tab-separated lines for
  `DOCKER_PS_ARGV = ['ps','--no-trunc','--format','{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Label "aoforge.session"}}']`.
- `dockerSystemDfText(rows)` rows `{Type, TotalCount, Active, Size, Reclaimable}` -> one JSON object per line
  (`DOCKER_DF_ARGV = ['system','df','--format','{{json .}}']`).
- `duText(rows)` rows `{kib, path}` -> `<kib>\t<path>` lines (`du -sk <paths...>`).

Canonical shapes (document each in the file header; 93-02 produces, 93-04 consumes; bump `schema` on change):
- `reading(overrides)` schema 1:
  `{schema: 1, at, kind: 'light'|'full', platform, took_ms, memory: {total_bytes, available_bytes, available_pct,
  pressure: 'normal'|'warn'|'critical'|null}, swap: {total_bytes, used_bytes}|null, cpu: {count, load1, load5, load15},
  docker: {available, containers: [{id, name, image, status, session}], vm_memory_bytes, disk: {max_bytes,
  allocated_bytes, host_free_bytes, free_estimate_bytes, source}|null, system_df: null|[...]}, slots: {heavy: [holder],
  light: [holder], held_rss_bytes}, queue: {heavy, light}, worktrees: null|{roots, total_bytes, top: [{path, bytes}]},
  errors: [{source, message}]}`, holder `{slot, pid, alive, owner_line, label, session_id, started_at, rss_bytes, plugin}`.
  Default = the 2026-12-28 machine (32 GiB, 40 %, warn, 10 cpus, swap 12013/13312 MiB, 0 containers, no holders).
- `jobRecord(overrides)`: `{schema: 1, at, label: 'go test', kind: 'heavy', peak_rss_bytes: 3221225472, duration_ms: 180000,
  waited_ms: 0, exit: 0, session_id: SESSION_A.id, agent_id: null, cwd: '/tmp/wt'}`.
- `capacityFile(overrides)`: `{schema: 1, checked_at, kind: 'light', limits: {heavy_slots: 2, light_slots: 1,
  agents_per_session: 1, admit_bytes: {'*heavy': 5368709120, '*light': 2684354560}}, state: 'busy', reasons: [...],
  override: null, reading_at}`.

Fake home and state: `makeResourceHome()` -> `{home, stateDir, heavyDir, lightDir, cleanup}` creating
`<home>/.cache/heavy-slots`, `<home>/.cache/heavy-light-slots`, `<home>/.claude/aoforge/state/resources/{history,queue/heavy,queue/light,agents}`.
`writeSlotDir(dir, n, {pid, hhmm = '12:30', cwd = '/tmp/wt', command = 'go test ./...', meta = null, emptyOwner = false})`
writes `slot<n>/owner` in the old script's exact format (and `meta.json` when `meta`); `writeQueueEntry(stateDir, kind,
{pid, session_id, label, since, reason})`.

Sessions: `SESSION_A = {id: 'aaaaaaaa-0000-4000-8000-00000000000a', claudePid: process.pid}`,
`SESSION_B = {id: 'bbbbbbbb-0000-4000-8000-00000000000b', claudePid: <a second live pid: process.ppid>}`,
`deadPid()` (gotchas). Export all names.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0 (cases 1-12)</verify>
  <done>Cases 6-12 pass after an observed RED; builders match the real formats character for character.</done>
  <recovery>If `psText` alignment differs from the real `ps`, align on the widest value per column and pin it with one literal expected string.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Hook payload and transcript builders</name>
  <files>plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
RED with cases 13-15, then implement (CommonJS, `'use strict'`, no test globals).

- `bashPayload({command, sessionId = SESSION_A.id, agentId, timeout, runInBackground, toolName = 'Bash', cwd = '/tmp/wt'})`
  -> `{session_id, transcript_path, cwd, permission_mode: 'auto', hook_event_name: 'PreToolUse', tool_name, tool_input:
  {command, description: 'test', timeout?, run_in_background?}, tool_use_id: 'toolu_test_1', agent_id?, agent_type?}`
  (omit `timeout` / `run_in_background` / agent fields when not given, as Claude Code does).
- `agentPayload({sessionId, agentId, subagentType = 'general-purpose', toolUseId = 'toolu_agent_1', transcriptPath})`:
  PreToolUse, `tool_name: 'Agent'`, `tool_input: {prompt: 'p', description: 'd', subagent_type}`.
- `postAgentPayload({sessionId, status = 'async_launched', agentId = 'a1'})`: PostToolUse with
  `tool_response: {status, agentId}` (`completed` also carries `content: []`).
- `subagentStartPayload({sessionId, agentId, agentType})`, `subagentStopPayload({sessionId, agentId, agentType,
  backgroundTasks = []})` (adds `agent_transcript_path`, `last_assistant_message: ''`, `stop_hook_active: false`),
  `stopPayload({sessionId, backgroundTasks})` (omit `background_tasks` when `undefined`, to model an unreachable registry).
- `writeTranscriptLayout(projectsDir, sessionId, agents)` with `agents = [{id, mtimeMsAgo, finished}]`: writes
  `<projectsDir>/<sessionId>.jsonl`, and `<projectsDir>/<sessionId>/subagents/agent-<id>.jsonl` with its mtime set by
  `fs.utimesSync` and `agent-<id>.meta.json` (`{"agentType": "general-purpose", "finished": true}` only when
  `finished`); returns the main `transcript_path` to put in payloads.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0 (cases 1-15)</verify>
  <done>All 15 cases pass after an observed RED; payload builders match the documented hook inputs.</done>
  <recovery>If a hook test later needs a field these builders omit, add it here as an option with an omitted default, never inline in a test.</recovery>
</task>

</tasks>

## Test list

Happy, edge and failure cases, one `test('...')` each, written and run one at a time:
1. `fakeExec` answers an exact argv; a longer argv falls to the longest matching prefix entry; then the catch-all.
2. `fakeExec` with no matching entry returns status 1 and stderr starting `[resource-shim] no match: sysctl`.
3. `fakeExec` with `delay_ms: 5000` and `opts.timeout: 100` returns `timedOut: true` immediately (test runs < 100 ms).
4. An installed `sysctl` shim spawned with `shim.env()` prints the scenario's stdout and exits 0; `calls('sysctl')` holds its argv.
5. A spawned unknown argv to the `docker` shim exits 1 with `[resource-shim] no match`; `PATH` from `env()` contains no `/usr/bin`.
6. `sysctlText()` equals the six literal lines measured on 2026-12-28.
7. `psText` and `dockerPsText` round-trip: splitting the output by the documented separators returns the input rows.
8. `procFiles` produce `MemAvailable` and `some avg60=` lines in Linux format.
9. `reading()` defaults to the 2026-12-28 machine; `reading({memory: {pressure: 'critical'}})` deep-merges.
10. `writeSlotDir` writes an owner line whose second field is the pid (the old script's `awk '{print $2}'`); `emptyOwner: true` writes an empty file.
11. `makeResourceHome()` creates every directory under a temp root and `cleanup()` removes it; the real home is never touched (HOME unchanged).
12. Isolation fixture: `SESSION_A.id !== SESSION_B.id`, both pids answer `kill(pid, 0)`, and `deadPid()` throws `ESRCH`.
13. `bashPayload({command: 'go test ./...'})` has no `timeout` key; with `{timeout: 300000, runInBackground: true, agentId: 'ag1'}` it carries all three.
14. `stopPayload({})` omits `background_tasks`; `stopPayload({backgroundTasks: [{id: 't1', type: 'subagent', status: 'running'}]})` carries it.
15. `writeTranscriptLayout` sets an agent transcript's mtime 200 minutes in the past and writes `finished: true` only where asked.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; known pre-existing failures: watcher-shell W-3 where fish hangs, stack-drafter-fleet "trades")</test>
</validation_gates>

<verification>
- The self-test exits 0 in under 5 seconds.
- `rg -n -e '/usr/bin' -e 'homebrew' plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-shims.cjs` shows no PATH entry built from them.
- `rg -n "require\\(.*lib/resources" plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-*.cjs` is empty.
</verification>

<success_criteria>
- Later TRDs build every external answer from these fixtures; no test in objectives 93-94 runs a real system tool.
- The reading, job, capacity, slot-dir and payload shapes are fixed in one place.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-01-SUMMARY.md` via
`aof-tools summary post`, listing every exported builder and the reading schema. Executors: the machine is under
memory pressure: scoped tests through `~/.local/bin/heavy --light`, the full suite once through `~/.local/bin/heavy`;
no subagents; never kill a process you did not start.
</output>
