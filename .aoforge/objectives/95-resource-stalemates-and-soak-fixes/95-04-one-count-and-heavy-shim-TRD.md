---
objective: 95-resource-stalemates-and-soak-fixes
trd: "04"
type: tdd
wave: 4
depends_on: ["95-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
  - plugins/aoforge/aoforge/bin/heavy
  - plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
  - plugins/aoforge/aoforge/bin/aof-slot.cjs
  - plugins/aoforge/aoforge/bin/aof-slot.test.cjs
autonomous: true
requirements: [RES-23, RES-27]
must_haves:
  truths:
    - "Every live holder of a kind counts against that kind's limit, whatever its slot number: with the limit at 1 and an old-script job in slot2, a plugin job waits"
    - "Two plugin claimers can never both take the last place: the count check, the mkdir and the owner write happen under one per-kind claim lock in the state dir, and a claimer that finds the lock held claims nothing this poll"
    - "The repo-owned `bin/heavy` shim runs `heavy <cmd>`, `heavy --light <cmd>` and `heavy --status` through aof-slot, so its callers obey the capacity limit and queue first come, first served"
    - "Without node or the runtime mirror the shim falls back to the old mkdir locks on the same slot dirs, so it never stops working"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/heavy
      provides: "POSIX sh shim, marker `# aoforge-heavy-shim v1`"
    - path: plugins/aoforge/aoforge/bin/aof-slot.cjs
      provides: "`--status`: the old script's status lines"
    - path: plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
      provides: "freeSlots counting every live holder; claimSlot under the per-kind claim lock"
  key_links:
    - from: "bin/heavy"
      to: "bin/aof-slot.cjs"
      via: "exec node \"$R\" --kind heavy|light [--wait $HEAVY_WAIT] -- \"$@\""
      pattern: "exec node \"\\$R\""
    - from: "slots.cjs freeSlots"
      to: "slot-dirs.cjs listHolders"
      via: "all live holders of the kind, no slot-number filter"
      pattern: "listHolders\\("
---

# TRD 95-04: One count for old and new callers, and a repo-owned `heavy`

<objective>
Stop a mixed machine from running more heavy jobs than the limit, or starving one side. Two changes: the plugin
counts every live holder of a kind (an old-script job in slot2 counts when the limit is 1), and the repo ships a
`heavy` shim with the old CLI that sends every call through `aof-slot`, so after 95-05 installs it, people and scripts
calling `~/.local/bin/heavy` queue with Claude sessions under one limit.

Purpose: RES-23 (soak finding 1: "the new limiter capped this session at 1 while old-script callers ran 2; the new
caller starved (51-60 min waits)"; Mark 12-29: "`~/.local/bin/heavy` must honor the same capacity limit ... keep the
old CLI (`--light`, `--status`) and the shared slot directory"), RES-27.
Output: one-count `slots.cjs`, the shim, `aof-slot --status`, tests. The install step is 95-05.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/
├── heavy                    ← CREATE (POSIX sh, mode 755)
├── heavy-shim.test.cjs      ← CREATE
├── aof-slot.cjs             ← MODIFY (--status)
└── lib/resources/slots.cjs  ← MODIFY (one count)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Today's count (slots.cjs) ignores holders above the limit, which is how the old script's slot2 escaped it:
```js
function freeSlots(o) {
  const held = slotDirs.listHolders(s.paths.slotsDir(o.kind), { fs: s.fs, isAlive: s.isAlive })
    .filter((h) => h.slot >= 1 && h.slot <= o.count && h.alive);
  return { free: Math.max(0, o.count - held.length), held };
}
```
`claimSlot` tries `slot1..slot<count>` by `mkdir` (the lock), reclaiming a dead owner's dir; keep that range: it is
what keeps two plugin claimers from both taking one place.

The old script's behaviour the shim keeps (from `~/.local/bin/heavy`, 2026-12-29; quoted, not read by tests):
`SLOTS=${HEAVY_SLOTS:-2}; DIR=$HOME/.cache/heavy-slots`; `--light` -> `HEAVY_LIGHT_SLOTS:-1`,
`$HOME/.cache/heavy-light-slots`; `--status` prints `heavy <slotN>: <owner line>` then `light <slotN>: <owner line>`
and exits 0; a claim is `mkdir $DIR/slot$i`, then `echo "pid $$ $(date +%H:%M) $PWD :: $*" > $DIR/slot$i/owner`;
a dead owner (`kill -0` fails on field 2) is `rm -rf`ed; it retries every 15 s forever; `trap 'rm -rf $SLOT' EXIT INT
TERM`; then `"$@"`.

aof-slot.cjs parses its own flags up to `--` (`parseArgs`); `--status` is a new standalone form.
Spawning tests (aof-slot.test.cjs) use `installResourceShims` and a fresh capacity file in the fake home so no lazy
refresh starts; follow them.
</codebase_examples>

<anti_patterns>
- Never touch the live `~/.local/bin/heavy` or `~/.cache/heavy-slots`: every test sets HOME to a temp home and
  `AOFORGE_SLOT_RUNNER` to the repo's `bin/aof-slot.cjs`.
- No bashisms or zsh-isms in the shim (`[[`, `{1..$N}`, `(N)` glob qualifiers): Linux CI has `/bin/sh` and no zsh.
- Do not let `HEAVY_SLOTS` raise the limit while the runner is reachable: that is the split this TRD removes.
- Do not widen `claimSlot`'s mkdir range past `count`.
- Do not put the claim lock in `~/.cache/heavy-slots`: the old script and `--status` read that dir. It lives in the
  resources state dir.
- No test reaches the real `ps`/`lsof` (every poll calls `stuck.observe` since 95-02): runner.test.cjs and
  slots-view.test.cjs cases go through their helpers' fake exec and keep the `forbidRealExec` guard green;
  heavy-shim.test.cjs spawns on PATH shims whose scenario answers `ps`/`lsof` with `quietCpuScenario()` (or
  `cpuScenario` for a case with a holder), so nothing real is on PATH and an unanswered call fails loudly.
</anti_patterns>

<error_recovery>
- `node` missing from PATH or the runner file missing: the shim runs the fallback; a test proves the fallback still
  claims, runs and frees a slot.
- A trapped INT/TERM in POSIX sh does not exit by itself: the fallback's traps remove the slot and `exit 130`/`143`.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-24, RES-23)
@plugins/aoforge/aoforge/bin/lib/resources/slots.cjs
@plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs
@plugins/aoforge/aoforge/bin/aof-slot.cjs
@plugins/aoforge/aoforge/bin/aof-slot.test.cjs
</context>

<gotchas>
- The shim is a file without an extension in `bin/`; sync-runtime mirrors it to `~/.claude/aoforge/bin/heavy`. The
  install (95-05) writes it with mode 755 itself, so do not depend on the mirror keeping the executable bit; tests run
  it as `/bin/sh <path>`.
- The runner started through the shim records the caller's `CLAUDE_CODE_SESSION_ID` when the caller is a Claude
  Bash call, and none for a human terminal: that is correct attribution, not a gap.
- 93's slots-view case for over-limit rows still holds: they are listed under "Over the limit"; only the header count
  changes to include them.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixture builders for shim runs</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Cases F1-F2, RED then GREEN.
- `REPO_SLOT_RUNNER` / `REPO_HEAVY_SHIM`: absolute paths of the repo's `bin/aof-slot.cjs` and `bin/heavy`.
- `shimRun({home, args, env = {}, shims, withSystemPath = false, timeoutMs = 20000})` -> `spawnSync('/bin/sh',
  [REPO_HEAVY_SHIM, ...args])` with `HOME=home`, `AOFORGE_SLOT_RUNNER=REPO_SLOT_RUNNER` (unless `env` overrides it),
  PATH = the resource shims' bin + the node dir, plus `/bin:/usr/bin` only when `withSystemPath` (the fallback needs
  `mkdir`, `awk`, `date`, `sleep`, `rm`). The shims' scenario includes `quietCpuScenario()` answers for `ps`/`lsof`
  unless the case passes its own `shims`. Returns `{status, stdout, stderr}`.
- `freshCapacity(home, limits)` writes a capacity file checked now, so no lazy refresh starts.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F2 pass after an observed RED.</done>
  <recovery>If `REPO_HEAVY_SHIM` does not exist yet when F1 runs, F1 asserts the path only; Task 3 creates the file.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Every live holder counts</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/slots.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.cjs, plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Cases 1-7, one at a time.
- `freeSlots(o)`: `held` = every live holder of the kind (no slot-number filter), `free = max(0, count - held.length)`.
- `claimSlot(o)` under one rule, no recount: take the per-kind claim lock `<stateDir>/claim-<kind>.lock` (`mkdir`;
  a lock older than 5 s is stale: remove and take it; EEXIST on a fresh lock -> return null, the caller tries again on
  its next poll), then `freeSlots` (0 -> release the lock, return null), then try `slot1..slot<count>` as now (mkdir,
  dead-owner reclaim, owner line, meta), then release the lock in `finally`. Plugin claimers are serialized by the
  lock, so two of them can never both take the last place. The old script does not take the lock; its callers move to
  the plugin's rules when 95-05 installs the shim.
- slots-view: `held` counts every live holder (header `Heavy slots: 2 of 1 held`); `over_limit` rows stay listed.
- The waiter's reason (`slots: 2/1 held by ...`) follows from `freeSlots`; assert it in runner.test.cjs.
- Dead holders above the limit neither count nor get removed here (doctor check 41's fix removes them).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0</verify>
  <done>Cases 1-7 pass after an observed RED. Expected changes, each with a one-line comment citing RES-23 and listed in the SUMMARY: 95-03's case 3 (B in slot1, C in slot2, the limit back to 1) now reads `slots: 2/1 held` instead of `1/1`; any 93 case whose expectation relied on above-limit holders not counting.</done>
  <recovery>If a waiter case stalls because the claim lock was left behind, the lock was not released in `finally`; never remove another claimer's fresh lock.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The `heavy` shim and `aof-slot --status`</name>
  <files>plugins/aoforge/aoforge/bin/heavy, plugins/aoforge/aoforge/bin/heavy-shim.test.cjs, plugins/aoforge/aoforge/bin/aof-slot.cjs, plugins/aoforge/aoforge/bin/aof-slot.test.cjs</files>
  <action>
Cases 8-17, one at a time.

`aof-slot.cjs --status` (the only argument): for each of `heavy` then `light`, each `slot<N>` dir in N order, print
`<kind> slot<N>: <first line of owner, or empty>`; exit 0.

`bin/heavy` (POSIX sh; second line `# aoforge-heavy-shim v1`; a short usage/what-it-does comment):
```sh
R="${AOFORGE_SLOT_RUNNER:-$HOME/.claude/aoforge/bin/aof-slot.cjs}"
if command -v node >/dev/null 2>&1 && [ -f "$R" ]; then
  [ "$1" = "--status" ] && exec node "$R" --status
  KIND=heavy; [ "$1" = "--light" ] && { KIND=light; shift; }
  [ $# -eq 0 ] && { echo 'usage: heavy [--light] <command...> | heavy --status' >&2; exit 2; }
  [ -n "$HEAVY_WAIT" ] && exec node "$R" --kind "$KIND" --wait "$HEAVY_WAIT" -- "$@"
  exec node "$R" --kind "$KIND" -- "$@"
fi
# fallback: the old script's rules on the same dirs (HEAVY_SLOTS default 2, HEAVY_LIGHT_SLOTS default 1)
```
The fallback is the old script in POSIX sh: `--light` and `--status` as before, `mkdir -p "$DIR"` for both kinds (the
old script assumed the heavy dir existed), a `while [ "$i" -le "$SLOTS" ]` claim loop writing the same owner line,
dead-owner reclaim with `kill -0`, `sleep 15` between rounds, traps `rm -rf "$SLOT"` on EXIT and `rm -rf "$SLOT";
exit 130|143` on INT|TERM, then `"$@"`. `git update-index --chmod=+x` the file.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/heavy-shim.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs` exits 0; `sh -n plugins/aoforge/aoforge/bin/heavy` exits 0</verify>
  <done>Cases 8-17 pass after an observed RED; `git ls-files -s plugins/aoforge/aoforge/bin/heavy` shows mode 100755.</done>
  <recovery>If `command -v node` fails under the test PATH, the PATH lacks the node dir: fix `shimRun`, not the shim.</recovery>
</task>

</tasks>

## Test list

Fixtures (Task 1):
- F1. `REPO_SLOT_RUNNER` and `REPO_HEAVY_SHIM` are absolute paths inside the repo; `shimRun`'s env has HOME = the temp home and never the real one.
- F2. `freshCapacity(home, {heavy_slots: 1})` writes a capacity file `readCapacity` reads as fresh (`stale: false`).

One count (Task 2):
1. Limit 2, a live old-script holder in slot3 -> `freeSlots` gives free 1, held 1.
2. Limit 1, a live old-script holder in slot2 -> free 0; `claimSlot` returns null and creates no `slot1`.
3. Limit 2, old script in slot1 -> the claim takes slot2.
4. The claim lock: limit 2, old script in slot3, a fresh `claim-heavy.lock` held by another pid -> `claimSlot` returns null and creates no slot dir; with that lock 6 s old -> it is taken over and the claim succeeds; two claims in a row (A, then B) with the lock free -> A takes slot1, B gets null (free 0), so exactly 2 live holders; the lock dir is gone after each call.
5. Dead holders above the limit neither count nor get removed.
6. slots view: `Heavy slots: 2 of 1 held`, with slot2 under "Over the limit".
7. Waiter reason: `slots: 2/1 held by slot1 session aaaaaaaa go test 3m, slot2 old script npm test 9m`.

Shim (Task 3):
8. `aof-slot --status` prints `heavy slot1: pid 4242 08:55 /tmp/wt :: go test ./...` and `light slot1: ` (empty owner) in heavy-then-light, slot order; exit 0.
9. `heavy fake-job --exit 3` with limit 1 and free slots -> runs under the runner (fake-job records `AOFORGE_SLOT=heavy:1`), exit 3.
10. `heavy --light fake-job` -> `AOFORGE_SLOT=light:1`.
11. One limit: limit 1, a live holder in slot2 (old-script owner line, a live pid), `HEAVY_WAIT=1 heavy fake-job` -> exit 75, fake-job never ran, stderr starts `[aoforge] gave up`.
12. `HEAVY_SLOTS=4` changes nothing in case 11 while the runner is reachable.
13. `heavy --status` through the shim prints the case-8 lines.
14. Fallback (`AOFORGE_SLOT_RUNNER=/nonexistent`, system PATH): `heavy fake-job` claims `slot1` with `pid <n> HH:MM <cwd> :: fake-job ...`, runs, and the slot is gone after; `HEAVY_SLOTS` is honoured there; a dead owner's slot is reclaimed; `--light` creates and uses `heavy-light-slots`.
15. No command -> `usage: heavy [--light] <command...> | heavy --status` on stderr, exit 2.
16. Isolation: session B's live plugin holder in slot1 is byte-identical after shim runs and fallback runs as A; a waiting shim caller's queue entry carries A's `CLAUDE_CODE_SESSION_ID`, never B's.
17. SIGTERM to a running `heavy fake-job --ms 5000` -> the child stops, the slot is released, the exit is 143.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/heavy-shim.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots.test.cjs plugins/aoforge/aoforge/bin/lib/resources/slots-view.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `cmp` of the live `~/.local/bin/heavy` before and after the TRD shows no change (record `shasum -a 256 ~/.local/bin/heavy` at the start and the end; read only).
- `ls ~/.cache/heavy-slots` shows no slot created by a test (only other sessions' jobs, if any).
- Full-suite failures are only the known base ones (about 10); list them in the SUMMARY.
</verification>

<success_criteria>
- RES-23: no mix of old and new callers runs more live holders than the limit, and the shim gives old callers the same queue.
- RES-27: no run as A removes or rewrites B's slot or queue entry.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-04-SUMMARY.md` via
`aof-tools summary post`. Executors: never run the shim against the real HOME; scoped tests through
`~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end; no subagents.
</output>
