---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "04"
type: tdd
wave: 3
depends_on: ["93-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
autonomous: true
requirements: [RES-03, RES-04]
must_haves:
  truths:
    - "`aof-tools resources check` takes the light reading, derives heavy slots, light slots, agents per session and per-label admission memory exactly as 93-CONTEXT specifies, writes capacity.json atomically and appends one history line"
    - "`aof-tools resources check --full` does the same from the full reading"
    - "`aof-tools resources limits` prints every limit with its inputs and arithmetic, the override, a 24-hour summary and per-label job statistics; `--json` prints the record"
    - "`limits --set heavy_slots=1 --hours 4 --reason ...` writes a machine-wide override that replaces the derived value until it expires; `--clear` removes it"
    - "History keeps 90 days in monthly jsonl files; job statistics use the last 14 days and need 5 samples per label"
    - "Missing or day-old capacity reads as Mark's defaults (heavy 2, light 1, agents 1)"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "deriveLimits, runCheck, readCapacity, readOverride, writeOverride, clearOverride, DEFAULT_LIMITS"
      min_lines: 180
    - path: plugins/aoforge/aoforge/bin/lib/resources/history.cjs
      provides: "appendHistory, readHistory, pruneHistory, jobStats"
    - path: plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
      provides: "runResourcesCli({argv, home, env, exec, fs, now}) -> {code, stdout, stderr}; SUBCOMMANDS"
  key_links:
    - from: "aof-tools.cjs case 'resources'"
      to: "resources-cli.cjs runResourcesCli"
      via: "dispatch arm"
      pattern: "case 'resources'"
    - from: "capacity.cjs runCheck"
      to: "probe.cjs readLight/readFull + history.cjs"
      via: "reading -> deriveLimits -> capacity.json + history line"
      pattern: "deriveLimits\\("
---

# TRD 93-04: Capacity limits, history and `aof-tools resources check|limits`

<objective>
Turn readings into limits. `capacity.cjs` derives heavy slots, light slots, agents per session and per-label
admission memory from the current reading, the previous one and the job history, with a reason line per limit and an
expiring machine-wide override; `history.cjs` keeps capacity and job history for 90 days and computes per-label job
statistics; `aof-tools resources check [--full]` and `resources limits [--set|--clear]` expose them.

Purpose: RES-03 and RES-04 (the history half; the runner writes job records in 93-05). Mark: "From that data it sets
the current limits" and "History: kept so the limits can be reviewed and tuned".
Output: `history.cjs`, `capacity.cjs`, `resources-cli.cjs`, their tests, and the `resources` command wired into
`aof-tools` (help, flag-spec, dispatch).
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
A command family with its own parser, as `doctor` is wired (aof-tools.cjs ~line 975):
```js
case 'doctor': {
  const os = require('os');
  const { output: outputDoctor } = require('./lib/helpers.cjs');
  const { runDoctorCli } = require('./lib/doctor-cli.cjs');
  const r = runDoctorCli({ cwd, argv: args.slice(1), env: process.env, userHome: os.homedir() });
  if (!r.ok) error(r.message);
  ...
}
```
flag-spec.cjs entry for a family whose module parses its own flags:
```js
doctor: { ownParser: true, reason: 'doctor-cli.cjs parseArgs rejects unknown flags (usage: ...)' },
```
help.cjs entries carry `usage`, `summary`, detail lines and `mutates: true` for a command that writes; read the
`doctor` and `stack` entries and copy their shape. `dispatch-completeness.test.cjs` and `help.test.cjs` must stay green.

Atomic write in this codebase: write `<file>.tmp` then `fs.renameSync` (global-config.cjs `writeConfig`).
</codebase_examples>

<anti_patterns>
- Do not re-read the machine in `deriveLimits`: it is pure (reading, previous, stats, config, override, now in; limits out).
- Do not round inside the arithmetic; round only in the reason text (one decimal GiB).
- Never let an override exceed `max_heavy_slots` silently: clamp and say so in the reason.
- Do not add `resources` defaults to global-config.cjs `DEFAULT_CONFIG` (locked v1.2 keys); merge in `resourceConfig` (93-02).
</anti_patterns>

<error_recovery>
- If `help.test.cjs` fails on the new entry, compare field by field with the `doctor` entry.
- If the dispatch-completeness test lists `resources`, the help entry or the dispatch arm is missing; add both.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md ("How the limits are derived", "Shared state")
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs (93-02)
@plugins/aoforge/aoforge/bin/lib/resources/paths.cjs (93-02)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (93-01: reading, jobRecord, capacityFile)
@plugins/aoforge/aoforge/bin/aof-tools.cjs (the doctor arm; the --raw/--cwd/--help pre-switch)
@plugins/aoforge/aoforge/bin/lib/help.cjs (doctor, stack entries)
@plugins/aoforge/aoforge/bin/lib/flag-spec.cjs (ownParser entries)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: history.cjs and deriveLimits</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/history.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Fixtures: 93-01 `reading`, `jobRecord`, `makeResourceHome`. Cases 1-9, one at a time.

`history.cjs` (all take `{paths, fs, now}`):
- `appendHistory(stream, record)` with `stream` `'capacity'|'jobs'` -> appends one JSON line to
  `history/<stream>-YYYY-MM.jsonl` (UTC month of `now()`); creates the dir.
- `readHistory(stream, {sinceMs})` -> records with `at` >= now - sinceMs from the month files that can hold them,
  oldest first; a corrupt line is skipped.
- `pruneHistory({keepDays = 90})` deletes month files whose whole month ended more than `keepDays` ago.
- `jobStats(records, {days = 14, minSamples = 5, now})` -> `{byLabel: {<label>: {kind, n, p50_rss, p90_rss,
  p50_ms, p90_ms}}, byKind: {heavy: {...}, light: {...}}}`; percentiles by nearest rank on sorted values; labels or kinds
  with fewer than `minSamples` carry `n` but null percentiles.

`capacity.cjs` `deriveLimits({reading, previous, stats, config, override, now})` -> `{limits: {heavy_slots, light_slots,
agents_per_session, admit_bytes: {<label>: n, '*heavy': n, '*light': n}}, state, reasons: [string], inputs: {total,
avail, held, baseline, reserve, budget, job_mem, swap_growth, pressure, load_ratio}}` implementing 93-CONTEXT's
arithmetic exactly (previous counts only when its `at` is within 3 h of `reading.at`). A reading with null memory ->
`DEFAULT_LIMITS` plus reason `memory reading unavailable; defaults`. Overrides (`{heavy_slots?, light_slots?,
agents_per_session?, expires_at, set_by, reason}`, unexpired) replace the named values (heavy clamped to
`[1, max_heavy_slots]`) and add `override by <set_by> until <HH:MM>: <reason>`. Reason line format as the example in
93-CONTEXT (one decimal GiB).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0 (cases 1-9)</verify>
  <done>Cases 1-9 pass after an observed RED; the 2026-12-28 reading with two holders holding 6 GiB derives heavy 2, light 1, agents 1, state busy; without holders heavy 1.</done>
  <recovery>If the worked example does not give heavy 2, print `inputs` in the failing test and compare line by line with the 93-CONTEXT formula before changing either.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: runCheck, readCapacity and overrides</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Cases 10-14 (RED, GREEN).

- `runCheck({home, env, kind = 'light', exec, fs, now, platform, procRoot})`: reading = `readLight`/`readFull`
  (93-02); `previous` = the newest capacity history record of the last 3 h; `stats = jobStats(readHistory('jobs',
  {sinceMs: 14 days}))`; config from `resourceConfig`; override from `readOverride`; `deriveLimits`; write
  `capacity.json` atomically: `{schema: 1, checked_at, kind, limits, state, reasons, override, inputs, reading}`; append
  a capacity history line `{schema: 1, at, kind, memory, swap, cpu, docker: {containers: n, disk_free_estimate_bytes,
  system_df?}, worktrees_total_bytes?, held_rss_bytes, queue, limits, state}` (no container list, no worktree list);
  `pruneHistory()`. Returns the capacity record.
- `readCapacity({home, env, fs, now})` -> `{capacity|null, limits, ageMs, stale: ageMs > 90 min, missing: none or
  ageMs > 24 h}`; `limits` = `DEFAULT_LIMITS` when missing. Never throws (a corrupt file = missing).
- `writeOverride({home, env, fs, now}, {values, hours = 4, set_by, reason})` validates names (only the three limit
  keys), integers >= 1, writes `overrides.json` atomically with `expires_at`; `clearOverride` removes it;
  `readOverride` ignores an expired one.
- `DEFAULT_LIMITS = Object.freeze({heavy_slots: 2, light_slots: 1, agents_per_session: 1})`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0 (cases 1-14)</verify>
  <done>Cases 10-14 pass after an observed RED; capacity.json is never half-written.</done>
  <recovery>If history grows during tests, each test uses its own `makeResourceHome()`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `aof-tools resources check|limits` CLI</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs</files>
  <action>
Cases 15-19 (RED, GREEN). Unit cases call `runResourcesCli` with injected `exec`/`fs`/`now`; case 19 spawns
`node aof-tools.cjs resources check` with the 93-01 PATH shims and a fake HOME.

`runResourcesCli({argv, home, env, exec, fs, now, platform, procRoot})` -> `{code, stdout, stderr}`; exported
`SUBCOMMANDS = ['check', 'limits']` (93-08 and 94 add more). Parses its own flags; an unknown flag or subcommand ->
code 1 with usage. Bare `resources` = `limits`.
- `check [--full] [--json]`: runs `runCheck`; text: one line per limit (`heavy slots 2  <reason>`), state, took_ms,
  errors; `--json` prints the record.
- `limits [--json]`: reads capacity (says `no capacity check yet; using defaults heavy 2, light 1, agents 1` when
  missing, `stale (checked 3h ago)` when stale), prints each limit and reason, the override, `Last 24 h:` (min-max
  available GiB, pressure counts, swap min-max, heavy slot min-max from capacity history), and `Jobs, 14 days:` one line
  per label (n, p50/p90 RSS, p50 duration).
- `limits --set heavy_slots=1 [--set agents_per_session=2] [--hours N] --reason <text>`: `--reason` required;
  `set_by` = `env.CLAUDE_CODE_SESSION_ID` or `env.USER`; `limits --clear`.

Wire: `case 'resources'` in aof-tools.cjs (pass `os.homedir()`, `process.env`; print stdout/stderr; exit with `code`);
help.cjs entry (`usage: aof-tools resources <check [--full] [--json] | limits [--json] [--set k=v]... [--hours N]
--reason <text> | limits --clear>`, `mutates: true`); flag-spec `resources: { ownParser: true, reason:
'resources-cli.cjs rejects an unknown flag or subcommand before it reads or writes state' }`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` exits 0</verify>
  <done>Cases 15-19 pass after an observed RED; help and dispatch-completeness tests green.</done>
  <recovery>If `--reason "two words"` is split, the CLI is re-joining argv; take argv values as given.</recovery>
</task>

</tasks>

## Test list

1. `appendHistory('jobs', r)` writes `history/jobs-2026-12.jsonl`; two appends -> two lines; `readHistory` returns both oldest first.
2. `readHistory` spans a month boundary (records in `-2026-11` and `-2026-12` files) and skips a corrupt line.
3. `pruneHistory` deletes a file whose month ended 100 days ago and keeps one that ended 60 days ago.
4. `jobStats`: 10 `go test` records with literal RSS values give the nearest-rank p50/p90; 4 `flutter test` records give `n: 4` and null percentiles.
5. `deriveLimits` on the 2026-12-28 reading (32 GiB, 40 %, warn, 10 cpus, defaults) with two live holders whose trees hold 6 GiB -> budget 14.0 GiB, heavy 2, light 1, agents 1, state busy, and a heavy reason line naming budget, per-job GiB and `-1 memory pressure warn`; the same reading with no holders -> budget 8.0 GiB, heavy 1.
6. Idle machine (normal pressure, 70 % available, load15 2.0, swap flat, empty queue) -> heavy 4 (capped by max_heavy_slots), light 2, agents 3, state idle.
7. Critical pressure forces heavy 1 even with a large budget; swap growth of 1.5 GiB since a reading 1 h old gives -1 and state busy; a previous reading 5 h old is ignored.
8. Job stats with p90 `go test` 6 GiB lower heavy slots and set `admit_bytes['go test']` = 7 GiB; held RSS of running jobs is not counted as baseline.
9. Override `{heavy_slots: 9}` with max 4 -> heavy 4 and a clamp reason; an expired override is ignored.
10. `runCheck` with shims writes `capacity.json` (schema 1, limits, reasons) and one capacity history line without container or worktree lists.
11. `runCheck({kind: 'full'})` records `system_df` and `worktrees_total_bytes` in the history line.
12. `readCapacity` with no file -> defaults, `missing: true`; a 2 h old file -> `stale: true`, its own limits; a 25 h old file -> defaults; a corrupt file -> defaults.
13. `writeOverride` refuses `foo=1` and `heavy_slots=0`; writes `expires_at` now + 4 h by default; `clearOverride` removes it.
14. Isolation: an override set by session A applies machine-wide (the next derive uses it) and records `set_by` A; a job history record of session B counts in the stats like A's (stats are machine-wide, never per session).
15. `resources check` prints `heavy slots 2` with its reason and exits 0; `--json` prints parseable JSON with `limits`.
16. `resources limits` with no capacity file prints the defaults sentence; with history prints `Last 24 h:` and a `go test` job line.
17. `resources limits --set heavy_slots=1 --reason "sim run"` writes the override; without `--reason` exits 1; `--clear` removes it.
18. `resources nope` and `resources check --bogus` exit 1 with usage; `aof-tools resources check --raw` does not reach the module as a flag (the global pre-switch takes it).
19. Spawned `node aof-tools.cjs resources check` with the PATH shims and a fake HOME writes the fake home's capacity.json and never the real one.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs resources --help` exits 0 and names `check` and `limits`.
- `rg -n "deriveLimits" plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs` shows a function with no fs or exec use inside it.
</verification>

<success_criteria>
- RES-03: limits come from the machine and history, with the arithmetic on screen and an expiring override.
- RES-04 (history half): job records are stored, pruned at 90 days, and summarised per label.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-04-SUMMARY.md` via
`aof-tools summary post`, with the worked example's numbers. Executors: scoped tests through
`~/.local/bin/heavy --light`; never write the real `~/.claude/aoforge/state`; no subagents.
</output>
