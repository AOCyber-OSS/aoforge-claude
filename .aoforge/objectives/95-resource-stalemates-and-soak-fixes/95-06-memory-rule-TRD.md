---
objective: 95-resource-stalemates-and-soak-fixes
trd: "06"
type: tdd
wave: 6
depends_on: ["95-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
autonomous: true
requirements: [RES-24, RES-27]
must_haves:
  truths:
    - "The hourly reading carries cumulative swap-out and swap-in counters (macOS `vm_stat`, Linux `/proc/vmstat`); the per-job memory reading stays one `sysctl` call"
    - "Swap growth is measured over a window: the newest history reading 10 minutes to 3 hours old, in GiB per hour of swap written out"
    - "Memory pressure `warn` costs a heavy slot and makes the machine busy only with swap growing at `swap_growth_gib_per_hour` (default 1) or free memory under `pressure_free_pct` (default 25 %); otherwise the reason line says it was ignored and why"
    - "The 2026-12-29 14:47 reading (warn, 43 % free, swap 14.5/16 GiB, nothing swapping) gives heavy 2, not 1"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
      provides: "window selection, swap_rate, warn corroboration, reason lines"
    - path: plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
      provides: "VM_STAT_ARGV, parseVmStat, swap.swapouts_bytes / swapins_bytes in readLight"
  key_links:
    - from: "capacity.cjs runCheck"
      to: "history capacity lines"
      via: "the newest reading 10 min..3 h old as `previous`"
      pattern: "WINDOW_MIN_MS|10 \\* 60000"
    - from: "capacity.cjs deriveLimits"
      to: "reading.swap.swapouts_bytes"
      via: "swap_rate = swapped out since the window reading / hours"
      pattern: "swapouts_bytes"
---

# TRD 95-06: The memory rule: pressure plus swap growth, not swap fullness

<objective>
Stop sticky swap from pinning the machine to one heavy slot. macOS raises `kern.memorystatus_vm_pressure_level` to
`warn` when swap is nearly full, even with half the memory free and nothing swapping; 93's rule took one slot off for
every `warn`. After this TRD a `warn` counts only when swap is actually being written out over a window, or free
memory is low, and the reason line says which.

Purpose: RES-24 (Mark 12-29: "Use the pressure level and swap growth over a window, not swap fullness. Live evidence:
swap at 14.9/16 GB, load around 3, half the memory free, still pinned to heavy=1 all day"), RES-27.
Output: swap counters in the light reading, the window, the new rule and its reasons, two config keys.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
93's rule (capacity.cjs `deriveLimits`) to change:
```js
const swapUp = swapGrowth !== null && swapGrowth >= GIB;
const penalty = pressure === 'warn' || swapUp ? 1 : 0;
...
if (pressure !== 'normal') busy.push(`memory pressure ${pressure === null ? 'unknown' : pressure}`);
```
`runCheck` takes `previous = recent[recent.length - 1]` from `readHistory('capacity', {sinceMs: 3 h})`: often a
lazy-refresh reading a few minutes old, too short a window for a rate.

Real readings, 2026-12-29 (this Mac, read only):
- `capacity.json` 14:47:30 UTC: `memory {total_bytes 34359738368, available_bytes 14774687498, available_pct 43,
  pressure warn}`, `swap {total_bytes 17179869184, used_bytes 15619850240}`, `cpu {count 10, load 3.18 3.5 4.52}`,
  `slots.held_rss_bytes 409026560`, `queue {heavy 2, light 0}`, job_mem from stats `heavy 3518152704, light
  1161428992`; reason `heavy_slots 1: budget 9.3 GiB (32.0 total - 17.9 baseline - 4.8 reserve) - 1.1 light = 8.3 /
  3.3 per heavy job = 2; -1 memory pressure warn; cap 4`; the previous history line was 18 h older.
- `vm_stat` (0.00 s):
```
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     5108.
Pageouts:                                    1517576.
Swapins:                                   181003761.
Swapouts:                                  190277902.
```
  90 s later Swapouts had grown by 0 pages; `sysctl` then read level 1 (normal) at 51 % free.
- Linux `/proc/vmstat` has `pswpin <pages>` and `pswpout <pages>` lines.
</codebase_examples>

<anti_patterns>
- Do not add `vm_stat` to `readMemory` (the ~20 ms per-job reading): only `readLight`/`readFull`.
- Do not call `memory_pressure`: it prints the same free percentage as `kern.memorystatus_level` (93-02's rule stands).
- Do not use `vm.compressor.swapper.swapouts_total`: it exists on this Mac's sysctl but is undocumented; `vm_stat`
  is the stable source.
- Do not bump the reading or capacity `schema`: `readCapacity` rejects any capacity file whose schema is not 1, and
  93's history lines must still parse. The new swap fields are optional; document them in the resource-fixtures
  header comment.
- Changing a 93 test's expectation is allowed only where this TRD names it (cases 4, 14, 15 below), each with a
  comment citing RES-24.
</anti_patterns>

<error_recovery>
- `vm_stat` fails or prints no `Swapouts:` line -> counters null, one `{source: 'vm_stat', message}` error, the rule
  falls back to `used_bytes` growth over the window.
- A counter lower than the window's (a reboot) -> fall back to `used_bytes` growth.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-27, RES-24)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md ("How the limits are derived")
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
@plugins/aoforge/aoforge/bin/lib/resources/probe.cjs
@plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs
</context>

<gotchas>
- macOS swap is dynamic: `used_bytes` can fall when swap files are released, so a negative `used_bytes` delta is not
  "swap shrinking pressure"; only the swap-out counter measures writing to swap.
- Linux `pswpout` counts pages; use a `pageSize` seam defaulting to 4096 (x86-64). Say so in a comment.
- With the window at least 10 minutes long, a lazy refresh a few minutes after the hourly check never yields a huge
  per-hour rate from a tiny interval.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders for vm_stat, /proc/vmstat and the 12-29 readings</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Cases F1-F3, RED then GREEN. Literal numbers from the embedded readings; nothing generated.
- `vmStatText({pageSize = 16384, free = 5108, pageouts = 1517576, swapins = 181003761, swapouts = 190277902})` -> the
  `vm_stat` text: the header, then `Pages free:`, `Pageouts:`, `Swapins:`, `Swapouts:` lines, names padded to the
  real column and values ending in `.`.
- `procFiles` gains `vmstat` (`pswpin`/`pswpout` lines; defaults 1200 and 3400).
- `STICKY_SWAP_READING`: the 14:47 reading as a `reading()` override (memory, swap with `swapouts_bytes:
  190277902 * 16384`, cpu, held RSS, queue). `STICKY_STATS`: `{byKind: {heavy: {n: 12, p90_rss: 3518152704}, light:
  {n: 30, p90_rss: 1161428992}}, byLabel: {}}`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F3 pass after an observed RED.</done>
  <recovery>If `reading()`'s deep merge drops the new swap fields, merge them explicitly in the override rather than changing `deepMerge`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Swap counters in the light reading</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/probe.cjs, plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs</files>
  <action>
Cases 1-4, one at a time. `VM_STAT_ARGV = []`; `parseVmStat(text)` -> `{page_size, swapins, swapouts}` or null.
`readLight` (and so `readFull`), darwin: one `exec('vm_stat', [], {timeout: 2000})`; set `reading.swap.swapouts_bytes`
and `swapins_bytes` (pages x page size) when `reading.swap` exists (else `{total_bytes: null, used_bytes: null, ...}`).
linux: `<procRoot>/vmstat` `pswpout`/`pswpin` x `pageSize` (default 4096). Failures go to `errors`.
Probe case 14 of 93-02 (`readLight never runs docker system df, du or vm_stat`) becomes `... never runs docker system
df or du, and runs vm_stat exactly once` (comment: RES-24 needs the swap-out counter; sysctl has no documented one).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs` exits 0</verify>
  <done>Cases 1-4 pass after an observed RED; `readMemory` still makes one exec call.</done>
  <recovery>If the CLI tests' PATH shims have no `vm_stat` entry and now fail loudly, add a `vm_stat` catch-all with `vmStatText()` to the default scenario those tests build (not a silent fallback in probe.cjs).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The window and the rule</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.cjs, plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</files>
  <action>
Cases 5-16, one at a time. `RESOURCE_DEFAULTS` adds `pressure_free_pct: 25`, `swap_growth_gib_per_hour: 1`.

`runCheck`: `previous` = the newest capacity history line whose `at` is 10 min to 3 h before the reading (`WINDOW_MIN_MS
= 10 * 60000`), else null. `deriveLimits` (`previous` is that window reading):
```
hours     = (reading.at - previous.at) / 1 h
out       = reading.swap.swapouts_bytes - previous.swap.swapouts_bytes   (both finite and out >= 0, else null)
growth    = out ?? max(0, reading.swap.used_bytes - previous.swap.used_bytes)   (null when neither is known)
swap_rate = growth / hours                                       (null without a window)
swapping  = swap_rate >= swap_growth_gib_per_hour GiB
low_free  = memory.available_pct < pressure_free_pct
warn_counts = pressure == 'warn' && (swapping || low_free)
penalty   = warn_counts || swapping ? 1 : 0        critical still forces heavy 1
busy      = critical, warn_counts, swapping, or load15 >= 1.5 x cpus
idle      = !busy && pressure in {normal, warn-not-counted} && load15 < 0.5 x cpus && !swapping && nobody waits
```
Reason parts: `-1 memory pressure warn with swap growing 2.1 GiB/h` | `-1 memory pressure warn with 18% free` |
`-1 swap growing 1.5 GiB/h`; an ignored warn adds `memory pressure warn ignored (swap not growing: 0.0 GiB/h over
62m; 43% free)` or `(no reading 10 min to 3 h old; 43% free)`. `inputs` gains `swap_rate`, `window_minutes`,
`warn_counted`; `swap_growth` stays (the used-bytes delta) for 93's readers.
Named changes to 93 expectations: capacity case 5 (the 12-28 reading) gets a window reading 60 min earlier with
swapouts 2.0 GiB lower, so it keeps heavy 2 / busy / agents 1 with the new reason text; resources-cli case 15 (the
default sysctl shim: warn at 40 % free, no window) now says `state normal` and `agents per session 2` (heavy stays 1:
the budget alone gives 1).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs` exits 0</verify>
  <done>Cases 5-16 pass after an observed RED; the only changed 93 expectations are the named ones, each with a RES-24 comment.</done>
  <recovery>If another 93 test turns out to encode "warn always costs a slot", stop, list it in the SUMMARY with its file and line, and change it only with the same corroboration fix as case 5 (give it the swap growth its scenario implies), never by deleting the assertion.</recovery>
</task>

</tasks>

## Test list

Fixtures (Task 1):
- F1. `vmStatText()` starts `Mach Virtual Memory Statistics: (page size of 16384 bytes)` and has `Swapouts:` with `190277902.`.
- F2. `procFiles().vmstat` has `pswpin 1200` and `pswpout 3400` lines.
- F3. `STICKY_SWAP_READING` has pressure `warn`, `available_pct` 43, swap used 15619850240 of 17179869184, load15 4.52, queue heavy 2.

Probe (Task 2):
1. darwin `readLight` runs `vm_stat` once and sets `swap.swapouts_bytes` = 190277902 x 16384 and `swapins_bytes` = 181003761 x 16384.
2. `vm_stat` exits 1 -> counters null, one `vm_stat` error, memory, swap usage and cpu intact.
3. linux `readLight` reads `/proc/vmstat` from the fake proc root: counters = pages x 4096.
4. `readMemory` makes exactly one exec call (`sysctl`) on darwin; `readLight` never runs `docker system df` or `du` and runs `vm_stat` exactly once (93-02 case 14, revised).

Rule (Task 3):
5. `STICKY_SWAP_READING` + `STICKY_STATS`, no window reading -> heavy 2 (93's rule gave 1); reason contains `memory pressure warn ignored (no reading 10 min to 3 h old; 43% free)`; state normal (2 waiting); agents 2.
6. The same with a window reading 62 min earlier and the same swapouts -> heavy 2, `ignored (swap not growing: 0.0 GiB/h over 62m; 43% free)`.
7. warn with swapouts 2.1 GiB higher than 60 min earlier -> heavy 1, `-1 memory pressure warn with swap growing 2.1 GiB/h`, busy, agents 1.
8. warn at 18 % free, swap flat -> `-1 memory pressure warn with 18% free`, busy.
9. Pressure normal, swap growing 1.5 GiB/h -> `-1 swap growing 1.5 GiB/h`, busy.
10. Critical -> heavy 1 whatever the swap (unchanged).
11. Window choice in `runCheck`: history lines 2 min and 40 min old -> the 40-min one; only a 4 h old line -> no window; a window counter higher than now (reboot) -> the `used_bytes` fallback.
12. 93-style readings without counters -> the `used_bytes` growth fallback; 93's case 7 passes unchanged.
13. `pressure_free_pct: 50` makes case 5 count the warn (heavy 1); `swap_growth_gib_per_hour: 3` makes case 7's 2.1 GiB/h not count.
14. 93's case 5 (the 12-28 reading), given its swap growth, keeps heavy 2 / busy / agents 1 with `-1 memory pressure warn with swap growing 2.0 GiB/h`.
15. resources-cli case 15 now prints `state normal` and `agents per session 2`; heavy slots stays 1.
16. Isolation: an override `heavy_slots=1` set by session B still replaces the derived 2 and its reason names `override by bbbbbbbb-...`; `deriveLimits` reads no session from the environment (its output is the same with `CLAUDE_CODE_SESSION_ID` set to A or unset).

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/probe.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs plugins/aoforge/aoforge/bin/lib/resources/paths.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `rg -n "vm_stat" plugins/aoforge/aoforge/bin/lib/resources/probe.cjs` shows it in the light reading only, not in `readMemory`.
- Full-suite failures are only the known base ones (about 10); list them in the SUMMARY with every 93 expectation this TRD changed.
</verification>

<success_criteria>
- RES-24: sticky swap no longer costs a slot; real swapping or low memory still does, and the reason says which.
- RES-27: limits stay machine-wide and an override stays its setter's.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-06-SUMMARY.md` via
`aof-tools summary post`, with the before/after reason line for the 12-29 reading. Executors: never run
`resources check` against the real home; scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end; no subagents.
</output>
