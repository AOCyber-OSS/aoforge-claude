---
objective: 100-heavy-jobs-follow-live-load
trd: "02"
type: tdd
wave: 2
depends_on: ["100-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
autonomous: true
requirements: [RES-52, RES-56]
must_haves:
  truths:
    - "jobStats counts a job by the lane it asked for (requested_kind, else kind), so job_mem.light does not move when a label is moved to heavy"
    - "The capacity check lists every label whose light-asked runs measure above the light budget, max(job_mem.light, default_job_mem_gib.light), as limits.light_to_heavy, with a reason line; inputs.light_budget is always written"
    - "runJob moves any light request (hook route, heavy --light, aof-slot --kind light) whose label is listed to the heavy lane, keeps it there while it waits, and records kind heavy, requested_kind light, promoted true"
    - "The waiting line, the queue entry, the slot meta and `resources slots` say the job moved from light and why"
    - "A heavy request is never moved, and a record without light_to_heavy moves nothing"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/history.cjs
      provides: "byKind by asked lane; byLightLabel"
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "light budget, limits.light_to_heavy, inputs.light_budget, the light_to_heavy reason, lightToHeavy(limits, label)"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "the move at job start; requested_kind and promoted in meta, queue entry and job record"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
      provides: "the `(light -> heavy: ...)` text on holder and waiter rows"
  key_links:
    - from: "runner.cjs runJob"
      to: "capacity.cjs lightToHeavy"
      via: "rc.limits from the first readCapacity of the job"
      pattern: "lightToHeavy\\("
    - from: "capacity.cjs deriveLimits"
      to: "history.cjs jobStats byLightLabel"
      via: "stats passed by runCheck"
      pattern: "byLightLabel"
---

# TRD 100-02: Large light jobs run in the heavy lane

<objective>
Measure light jobs by what they cost and move the ones that cost too much. The capacity check already has 14 days of
job peaks per label; from this TRD it also takes the light-asked runs per label and lists, in `limits.light_to_heavy`,
every label whose p90 is above the light budget (the memory each light slot is sized by, never below the configured
1.5 GiB). The runner moves any light request for a listed label to the heavy lane at job start, so it waits under the
live signals of 100-01, and says so.

Purpose: RES-52 (the measure, the move, the reason in the record, the waiting line and `resources slots`; the
limiter's note is 100-05), RES-56. OBJECTIVE.md P-55 fixes the budget and why job_mem counts the asked lane.
Output: changes in `history.cjs`, `capacity.cjs`, `runner.cjs`, `slots.cjs`, `slot-dirs.cjs`, `slots-view.cjs`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`history.jobStats(records, {days = 14, minSamples = 5, now})` -> `{byLabel: {<label>: {kind, n, p50_rss, p90_rss,
p50_ms, p90_ms}}, byKind: {heavy, light}}`; `byKind[kind] = summarise(recent.filter((r) => r.kind === kind))`;
`summarise` uses nearest-rank `percentile(sorted, p)` over `peak_rss_bytes > 0` and gives null percentiles under
`minSamples`.

`capacity.jobMemory(stats, config)` -> `{heavy, light}`: `byKind[kind].p90_rss` when `n >= MIN_SAMPLES` (5), else
`config.default_job_mem_gib[kind] * GIB`. `deriveLimits` builds `reasons` with lines that start `<key> <value>: `
(`heavy_slots 3: budget ...`, `light_slots 1: ... / 2.1 per light job = 1`); `resources-cli reasonFor(reasons, key)`
finds a line by `startsWith(key + ' ')`. Two return paths: the fallback (`memory reading unavailable`, `derived =
{...DEFAULT_LIMITS, admit_bytes}`) and the full path (`derived = {heavy_slots, ..., admit_bytes}`); `readCapacity`
returns `capacity.derived_limits || capacity.limits` with the live override applied, as `rc.limits`.

`runner.runJob`: `const kind = o.kind === 'light' ? 'light' : 'heavy'` at the top; `label = labelOf(o.argv).label`
after `rc`; `limitsFor(rc, kind, label)`; `waitForSlot({... kind, label, ...})`; the claim's `meta` is `{session_id,
agent_id, claude_pid, label, admit_bytes}`; the history record `{schema, at, label, kind, peak_rss_bytes, ...}`.
`slots.claimUnderLock` writes meta field by field (`schema, pid, session_id, agent_id, claude_pid, kind, label,
started_at, admit_bytes, cwd`) and `slots.enqueue` writes the entry field by field (`pid, session_id, agent_id, label,
cwd, reason, since`): new fields must be added there. `slot-dirs.listHolders` picks meta fields one by one.

`slots-view.holderRows` / `waiterRows` build fixed columns and append the STUCK text last, unpadded.

Real numbers for the case literals (this Mac, 12-30): `job_mem.light` 2.08 GiB; light `go test` 178 runs p90 2.26
GiB; light `flutter test` 102 runs p90 2.14 GiB; light `node --test` p90 0.35 GiB.
</codebase_examples>

<anti_patterns>
- Do not decide the move in the hook or the classifier: the runner is the one place (any light request reaches it),
  and the hook only words it (100-05).
- Do not record a moved job as `kind: 'light'` or drop its asked lane: the measure must keep counting it, or the label
  drops back to light after 14 days and flips (P-55).
- Do not compare against the label's mixed `byLabel` p90: `go test` mixes `./...` runs with narrow ones; only its
  light-asked runs count.
- No new setting; the budget uses `default_job_mem_gib.light` as its floor.
- Fixtures are literal values; no generated data, no property-based library.
</anti_patterns>

<error_recovery>
- Fixtures and existing records have no `requested_kind`, so `byKind` must give the same numbers as before for them;
  every existing history and capacity case passes unchanged. If one fails, the fallback to `kind` is missing.
- Add `limits.light_to_heavy` and its reason line only when at least one label moves, so existing records and exact
  reason lists stay as they are; `inputs.light_budget` is always written (inputs only gain keys). If an existing case
  compares `inputs` with `deepEqual`, name it as an expected change.
- A runJob case that passes `kind: 'light'` with a stats-free record keeps its light lane: no listed label, no move.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (P-55)
@plugins/aoforge/aoforge/bin/lib/resources/history.cjs (summarise, jobStats)
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs (jobMemory 68-75, deriveLimits 137-347, readCapacity 523-565)
@plugins/aoforge/aoforge/bin/lib/resources/runner.cjs (waitForSlot status line, limitsFor, runJob)
@plugins/aoforge/aoforge/bin/lib/resources/slots.cjs (claimUnderLock, enqueue)
@plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs (holderRows, waiterRows)
</context>

<gotchas>
- `GiB` texts use capacity's `gib()` (one decimal). The budget text names both inputs: `max of <x.x> per light job
  and <y.y> default_job_mem_gib.light`.
- "Above" is strict: a label exactly at the budget stays light.
- 100-01's gate applies to a moved job as to any heavy job (it is heavy from job start); nothing extra is needed.
- `labelOf(argv)` labels `go test -run X ./pkg` and `go test ./...` both `go test`; that is why only light-asked runs
  are measured.
- `resources-cli` prints known reason keys only; showing `light_to_heavy` there is 100-04.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures; job_mem by asked lane; the light budget and light_to_heavy in the check</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.cjs, plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs</files>
  <action>
Fixture cases F1-F2 first, then test list cases 1-9, one at a time.
- Fixtures: `lightRuns(label, gibList, {requested_kind, kind = 'light', session_id = SESSION_A.id, at =
  '2026-12-29T12:00:00.000Z'} = {})` -> one `jobRecord` per entry with `peak_rss_bytes: gib * GIB` (no
  `requested_kind` key unless given); `promotedCapacityFile({now, ageSec = 40, labels = {'go test': {p90Gib: 2.3, n:
  178}}, budgetGib = 2.1})` -> `signalsCapacityFile` plus `limits.light_to_heavy` and `inputs.light_budget` (literal
  bytes).
- `history.cjs`: `askedKind(r) = r.requested_kind || r.kind`; `byKind` filters by it; new `byLightLabel: {<label>:
  {n, p90_rss}}` over records with `askedKind(r) === 'light'` (summarise, so under 5 runs `p90_rss` is null).
- `capacity.cjs` deriveLimits, in both return paths:
  ```
  budget = max(jobMem.light, cfg.default_job_mem_gib.light * GIB)
  moved  = labels of stats.byLightLabel with n >= MIN_SAMPLES and p90_rss > budget, by p90 descending
  inputs.light_budget = {bytes: budget, job_mem_light: jobMem.light, default_bytes}     always
  when moved is not empty:
    derived.light_to_heavy = {<label>: {p90_rss, n, budget_bytes: budget}}
    reason `light_to_heavy <k>: go test 2.3 GiB (p90 of 178 light runs), flutter test 2.1 GiB (p90 of 102 light runs)
            over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)`
  ```
  `applyOverride` never touches `light_to_heavy`. Export `lightToHeavy(limits, label)` -> the entry plus `label`, or
  null (no map, no entry, a non-object). Header comment: one paragraph for TRD 100-02.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0</verify>
  <done>F1-F2 and cases 1-9 pass with RED evidence; every existing history and capacity case passes unchanged or is named as an expected change.</done>
  <recovery>If the fallback path's exact limits are pinned by a case, keep `light_to_heavy` out of `derived` when nothing moves (it is) and rerun; never loosen the case.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The runner moves a listed light request to heavy and records why</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.cjs</files>
  <action>
Test list cases 10-14.
- `runJob`: `asked = o.kind === 'light' ? 'light' : 'heavy'`; after `rc` and `label`: `promo = asked === 'light' ?
  capacity.lightToHeavy(rc.limits, label) : null`; `lane = promo ? 'heavy' : asked`. Every later use of the kind
  (limitsFor, readLimits, waitForSlot, readMachine from 100-01, the heartbeat, AOFORGE_SLOT, the history record) uses
  `lane`. The lane is decided once: a record that changes mid-wait does not move the job back.
- `waitForSlot` takes `o.promoted` and `o.requested_kind`: the status line becomes `[aoforge] waiting for a heavy slot
  (moved from light: <label> measures <p90> GiB, over the <budget> GiB light budget): <reason>; ...`; `slots.enqueue`
  and the claim's meta carry `promoted` (the entry, or null) and `requested_kind`.
- `slots.cjs`: `enqueue` and `claimUnderLock` write `requested_kind` and `promoted` (null when absent).
  `slot-dirs.listHolders` picks `requested_kind` and `promoted` (null when absent).
- History record: `kind: lane`, `requested_kind: asked`, `promoted: !!promo`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slot-dirs.test.cjs` exits 0</verify>
  <done>Cases 10-14 pass with RED evidence; every existing runner, slots and slot-dirs case passes unchanged (new fields are null in their meta and entries).</done>
  <recovery>If an existing slots case deepEquals a meta or queue entry, name the two added null fields as an expected change in the SUMMARY rather than leaving them out.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `resources slots` says a job moved from light</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs</files>
  <action>
Test list cases 15-16. In `holderRows` and `waiterRows`, append (last, unpadded, after any STUCK text)
`  (light -> heavy: <p90> GiB p90 over the <budget> GiB light budget)` when the holder's or waiter's `promoted` is an
object. `--json` (`slotsView`) already carries the holder and waiter objects; check `promoted` and `requested_kind`
are in them. Rows without it are byte-identical. Close with one full suite (see verification).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0; then the full suite under the load rule</verify>
  <done>Cases 15-16 pass with RED evidence; slots-view.test.cjs ends with its `forbidRealExec` case passing; the full suite fails only on the known base failures.</done>
  <recovery>If a column shifts in an existing row, the text was added inside the padded columns: move it after the last column.</recovery>
</task>

</tasks>

## Test list

Fixtures:

- F1. `lightRuns('go test', [1, 2, 6])` gives 3 records, kind light, `peak_rss_bytes` 1, 2 and 6 GiB, no `requested_kind` key; `{requested_kind: 'light', kind: 'heavy'}` sets both.
- F2. `promotedCapacityFile({now})` has schema 1, `limits.light_to_heavy['go test']` `{p90_rss: 2.3 GiB, n: 178, budget_bytes: 2.1 GiB}` and `inputs.light_budget.bytes` 2.1 GiB.

Statistics and the check (history.test.cjs, capacity.test.cjs):

1. Asked lane: 5 records kind heavy with `requested_kind` light count in `byKind.light` (n 5) and not in `byKind.heavy`; records without `requested_kind` count by `kind` (every existing jobStats case unchanged).
2. `byLightLabel`: `go test` light runs [1, 1, 2, 2, 3, 6] GiB -> n 6, p90 6 GiB; a label with 4 light runs has `p90_rss` null; heavy-asked `go test ./...` runs are not in it.
3. Moves: light jobs whose p90 is 2.08 GiB and `go test` light runs with p90 2.3 GiB (n 6): `limits.light_to_heavy` `{'go test': {p90_rss, n: 6, budget_bytes: 2.08 GiB}}`; the reason is exactly `light_to_heavy 1: go test 2.3 GiB (p90 of 6 light runs) over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)`.
4. The floor: light jobs measuring 1.1 GiB give a budget of 1.5 GiB; a label at 1.4 stays, a label at 1.6 moves.
5. Edges: a label exactly at the budget stays; n 4 never moves; no light history: no `light_to_heavy` key and no reason line, `inputs.light_budget` present with the default.
6. Stable: the same history with the moved label's runs recorded `kind: 'heavy', requested_kind: 'light'` gives the same budget and the same list.
7. Two labels move, the bigger first in the reason (`go test 2.3 GiB ..., flutter test 2.1 GiB ...`).
8. The fallback path (no memory reading) still carries a moved label; an override `heavy_slots=1` leaves `light_to_heavy` as it is; `readCapacity` returns it in `rc.limits`; `lightToHeavy(limits, 'go test')` is the entry with `label`, `lightToHeavy(limits, 'node --test')` and `lightToHeavy({}, 'go test')` are null.
9. Additive: every top-level, `limits` and `inputs` key of `fx.backpressureCapacityFile()`'s record is still written by `runCheck`, schema 1.

The runner (runner.test.cjs, temp home, fake spawn):

10. Moved: `runJob({kind: 'light', argv: ['go', 'test', '-run', 'TestX', './pkg']})` with `go test` listed claims `heavy-slots/slot1` (the light dir stays empty); meta has `kind: 'heavy'`, `requested_kind: 'light'` and `promoted` the entry; the job record has `kind: 'heavy'`, `requested_kind: 'light'`, `promoted: true`; exit 0.
11. Not listed: `node --test a.test.cjs` asked light stays in the light dir with `promoted` null and `requested_kind: 'light'` in meta and record.
12. Waiting while moved: both heavy slots held: the line is `[aoforge] waiting for a heavy slot (moved from light: go test measures 2.3 GiB, over the 2.1 GiB light budget): slots: 2/2 held by ...`; the queue entry carries `promoted`; the record is rewritten mid-wait without `light_to_heavy` and the job still claims a heavy slot.
13. Never moved: a heavy request for a listed label stays heavy with `promoted: false`; no capacity file (`AOFORGE_RESOURCES_NO_REFRESH=1`, fixed fallback) moves nothing.
14. Isolation: the label was measured from session B's runs only; A's light request moves and A's record names session A; B's light holder (`node --test`, light dir) keeps its meta byte-identical and B's queue entry is unchanged.

`resources slots` (slots-view.test.cjs):

15. A moved holder's row ends with `  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)`, a moved waiter's row the same after its reason; `--json` holders carry `promoted` and `requested_kind`; every other row is byte-identical to before.
16. Guards: `no test in this file called the real exec` in runner.test.cjs, capacity.test.cjs and slots-view.test.cjs.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/history.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end of the TRD, only when the 5-minute load in `uptime` is under 10; run_in_background)</test>
</validation_gates>

<verification>
- Post the SUMMARY, run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd finalize 100-02`, then the full
  suite, then post the SUMMARY again with the full-suite line.
- Full suite: read `uptime` first; at a 5-minute load of 10 or more wait 5 minutes and read it again (up to 6 times).
  No run-anyway fallback: if it never drops, record the readings and say the full suite was not run.
- Full-suite failures are only the known base ones (aoforge-watch and handoff-e2e without node-pty).
- `rg -n "lightToHeavy" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` finds the one call; nothing reads the
  real `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`.
</verification>

<success_criteria>
- RES-52: cases 1-13 and 15 (the measure by asked lane, the budget, the list and its reason, the move at job start,
  the waiting line, meta, entry, record and `resources slots`).
- RES-56: case 14 (B's runs measure the label, A's job carries only A; B's files unchanged); case 16.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-02-SUMMARY.md` via `aof-tools summary
post`, quoting case 3's reason, case 12's waiting line and case 15's row as printed, and listing every named expected
test change. Executors: scoped tests through `~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at
the end under the load rule; no subagents.
</output>
