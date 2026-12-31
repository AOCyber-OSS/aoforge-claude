---
objective: 100-heavy-jobs-follow-live-load
verified: 2026-12-31T03:19:25Z
re_verified: 2026-12-31
status: passed
score: 7/7 success criteria verified (criterion 6 re-verified after the fix in bfe480a4)
re_verification:
  by: executor, at the coordinator's request
  items:
    - item: "criterion 6 safety invariant (the gap below)"
      status: fixed
      commits: [051aa9a1, 3669c520, bfe480a4, 5f317431]
      tests:
        - "hung.test.cjs: 100-06 24. heal and reap: C's Claude under A's flagged shell, C's helper, a claude binary with no session file and its child are never in planHeal or planReap; the shell and its own cat are"
        - "resources-cli.test.cjs: 100-06 21b. reap --mine never stops another session"
        - "hung.test.cjs: 100-06 25. orphans: an orphaned shell-snapshot loop holding C's live Claude gives planOrphans the loop and its own cat only"
        - "hung.test.cjs: 100-06 26. the plan guard: a pid that is a Claude session, or has one other than the caller's Claude up its chain, or is not in the table, is refused and listed in guarded"
    - item: "warning: old-layout.legacy.test.cjs case c ran a real ps -axww"
      status: fixed
      commits: [3669c520, bfe480a4]
      tests:
        - "hung.test.cjs: 100-06 27. autoHeal runs no ps and writes no marker when no session file names this session"
        - "old-layout.legacy.test.cjs: c. route-results emits both notices on the next prompt, and nothing on the one after; it runs no ps"
gaps:
  - truth: "AOForge never stops a process that has another live Claude session up its chain (criterion 6, RES-57, P-62)"
    status: fixed (2026-12-31, bfe480a4; was failed)
    reason: >-
      detect() adds every descendant (>= 60 min old) of a flagged shell (self_wait, dead_wait, shell rules) to the
      group's kill list without checking who owns that descendant. A Claude session B started under session A's
      flagged shell, and B's own children, land in A's planHeal/planReap pids. The same applies to an orphaned
      shell-snapshot shell: a live session under it lands in planOrphans, which the hourly check stops.
      Reproduced with fake ps rows only (scratch test outside the repo):
      A's shell 600 (2 d, sleep child) > claude 7003 (session file B) > node 7010 (2 h)
      gives planHeal(7001).pids = [600, 7003, 7010]. With 600 an orphaned shell-snapshot shell under pid 1,
      planOrphans.pids = [600, 7003, 7010].
    artifacts:
      - path: "plugins/aoforge/aoforge/bin/lib/resources/hung.cjs"
        issue: "line 486 passes descendants(p.pid) unfiltered into add(); add() (lines 372-388) pushes every extra >= 60 min old into g.pids"
      - path: "plugins/aoforge/aoforge/bin/lib/resources/hung.cjs"
        issue: "planFor (line ~701) only excludes the caller's own claude pid; planOrphans takes o.pids as is"
    missing:
      - "In add(), or at line 486, drop any extra that has a session file itself (sessionAt(q.pid)), together with that process's subtree, and any extra whose owner(q.pid) is not the flagged process's owner (for an orphan: any extra with a non-null owner)"
      - "A hung.test.cjs case for a nested session under A's flagged shell (heal and reap) and under an orphaned snapshot shell (planOrphans). Each must leave the nested claude pid and its children out of pids"
---

# Objective 100: Heavy jobs follow live load — Verification Report

**Objective Goal:** A heavy job gets a slot only while the machine keeps up. The check is live, at the moment the job asks: load, swap being written out, memory pressure and the waiting queue, not an hourly memory number. Large "light" jobs and the containers that jobs start are counted. Sessions get an early warning before the machine locks up (#195).
**Verified:** 2026-12-31T03:19:25Z at tip 8a90ecef (PR #196, draft, CLEAN, base = origin/main 6d152452)
**Status:** passed (re-verified 2026-12-31: the criterion 6 gap and the case c warning are fixed; see Re-verification)
**Re-verification:** Yes (the two failing items only)

## Goal Achievement

| # | Success criterion | Status | Evidence |
|---|---|---|---|
| 1 | Heavy admission is checked against the live signals: load1 < cpus, swap-out under the rule, pressure not critical, and free swap under 3 GiB only while swap is written out. Re-checked every poll, from the record at most 120 s old, else one shared pulse. There is a floor of one job, re-checked under the claim lock. | VERIFIED | `runner.cjs` waitForSlot (198-412) reads `readMachine({signals: running>0})` on every poll, and `busy` blocks only with a running non-stuck holder. `backpressure.cjs` jobSignals (180) builds pressure, swap, swap_free (Mark's option 1, 135-149), the holds, then load. machineSignals (293-411) uses the record at most 120 s old, else `pulse.json` at most 120 s old, else one pulse by the O_EXCL lock winner; a lost lock means no pulse. Under the claim lock, `slots.claimUnderLock` uses `requireNoHeavyHolder` with stuckKeys. Unknown signals are clear. The light lane is not gated. |
| 2 | Large light jobs move to the heavy lane, with the reason shown | VERIFIED | `history.jobStats` counts by the asked lane (`askedKind`) and gives `byLightLabel`. `capacity.lightMoves` (85-102) uses the budget max(job_mem.light, default) with p90 > budget and n >= 5, giving `light_to_heavy` and its reason. `runner.runJob` 771 promotes once at start; the job record keeps `requested_kind`/`promoted`. `slots-view` movedText shows it on holders and waiters, and the limit-heavy note does too. |
| 3 | Containers are charged to their job, and the reading counts them | VERIFIED | `runner.makeContainerSampler` (617-677) runs async `docker ps`, then `docker stats`. It never uses spawnSync, skips containers created before the job or labelled for another session, and stops on a docker failure. It writes slot meta `containers` and `containers_peak_bytes`. `history.jobSize` = rss + containers. `probe.readSlots` (612-644) counts each fresh container id once. `defaultDockerPaths` (probe 103-113) fixes the launchd ENOENT. |
| 4 | Early warning: one notice per episode, no storm, shown in `resources` | VERIFIED | `strain.cjs`: judge (2x cpus, swap rule, critical), episode 180 s with a 150 s gap, an O_EXCL claim per episode, 30 min cooldown, `early-warning.json`. takeNotice uses an O_EXCL marker per session and episode. Delivery is through route-results (UserPromptSubmit) and the limit-heavy note. `resources` and `resources limits` show it (resources-cli 337, 485, 623). |
| 5 | Nothing operators set is loosened; the shim is unchanged; docs are in place | VERIFIED | `bin/heavy` diff vs 87715734: 0 lines. Signals only hold back: an override of `heavy_slots` still sets the count, and `AOFORGE_LIMIT=off`/`enabled:false` paths are unchanged. CHANGELOG [Unreleased], `docs/RESOURCES.md` (+200), the site guide, HOOKS-REFERENCE and CLAUDE.md (two rewordings, no net line growth) all describe the rule. |
| 6 | Hung helpers: own healed, orphans stopped, stalled sessions detected and never killed, inbox notices de-duplicated and throttled, **never a process with another live session up its chain** | VERIFIED (re-verified 2026-12-31; was FAILED) | Detection, the per-session inbox (fingerprints, 30 min, 6 h for stalled), autoHeal (own Claude pid via ppid, payload session id must match, 10 min throttle, at least 60 min old, TERM then KILL after 5 s), the orphan stop on the hourly check only, stalled detection with no stop, and doctor 45 (report only) are all present and tested. **Gap (fixed in bfe480a4):** a flagged shell's descendants were killed without an owner check (see gaps and Re-verification). |
| 7 | Priority lane with a starvation guard; two memory holds | VERIFIED | `priority.cjs`: class from the job's own env/cwd only; a starved waiter is keyed since+30 min. The runner orders waiters and blocks normals while a high waits (`highAhead`). Under the lock, claimUnderLock uses `yieldToHigh`. Nothing is preempted and slot counts are unchanged. Holds: `swapUsedSignal` (`swap used X GiB > 10`) and `memFreeSignal` (`free memory X% < 20%`) from vm_stat free + inactive + speculative (probe 217-221). |

**Score:** 7/7 (6/7 at the first verification)

### Key links (`verify key-links` reported "Source file not found" for every TRD because the TRDs name modules by their short names; checked by hand)

| From | To | Status |
|---|---|---|
| runner.runJob | backpressure.machineSignals/jobSignals via liveReaders + pulseCache | WIRED (runner 573-602, 780-799) |
| runner.waitForSlot | slots.claimSlot requireNoHeavyHolder | WIRED (runner 321-325, slots 177-182) |
| runner.runJob | capacity.lightToHeavy | WIRED (runner 771) |
| capacity.deriveLimits | history.jobStats byLightLabel | WIRED (capacity 189, 356, 387) |
| runner.spawnJob | probe.runDockerAsync (sampler) | WIRED (runner 617-677, 887) |
| probe.readSlots | slot meta containers.items | WIRED (probe 625-636) |
| runner waiter/heartbeat | strain.observe | WIRED (runner 268-275, 557, 587-601) |
| resources-cli | strain.readNotice | WIRED (486, 584) |
| limit-heavy.js / route-results.js | strain.takeNotice, capacity.lightToHeavy | WIRED |
| capacity check | hung detect, writeRecord, writeInboxes, planOrphans + stopPids | WIRED (capacity 522-588) |
| route-results.js | hung.autoHeal + takeOwnNotice | WIRED (route-results 152-179) |
| slots.claimUnderLock | priority.highWaiting (yieldToHigh) | WIRED (slots 184-188) |

### Tests (scoped, `~/.local/bin/heavy --light node --test`)

- backpressure, slots, priority, strain, hung, history, paths, slots-view, doctor 45, resource-fixtures: **159/159 pass**
- runner, capacity, probe, resources-cli, heavy-shim, limit-heavy, route-results: **272/272 pass**
- CI `Unit suite` run 52889470320 at 8a90ecef: success (PW-9 is on the known list)

### Hermetic tests (fake readings and kills)

- Every in-process test file that touches the new code calls `fx.forbidRealExec()`, which replaces `probe.realExec`, `probe.realExecAsync` and `hung.realKill` (the only `process.kill` call). A real call throws and fails the test.
- Spawned hooks and the runner get `HOOK_ENV`/`shim.env` (`AOFORGE_RESOURCES_NO_REFRESH=1`, a temp HOME, a PATH of fake commands). NO_REFRESH turns off the inline reading, the pulse and autoHeal's `ps`.
- Warning (not a blocker): `old-layout.legacy.test.cjs` case c spawns `route-results.js` with a session id. Its hermetic env strips every `AOFORGE_*` variable, so NO_REFRESH is absent. `autoHeal` therefore runs one **real `ps -axww`**. It is then refused because the temp HOME has no session files, so nothing is signalled. This is a read of the real machine, against RES-56. **Fixed (2026-12-31):** autoHeal now runs no `ps` and writes no marker until a session file names the prompting session, and the test's hook env carries `AOFORGE_RESOURCES_NO_REFRESH=1` and `AOFORGE_RESOURCES_CPUS=16`; case c puts a recording fake `ps` first on PATH and asserts it is never called.

### Anti-patterns

None blocking. No TODO, FIXME or placeholder text in the new modules.

## Risks for landing

1. **The gap above (blocker; fixed 2026-12-31 in bfe480a4, see Re-verification).** In the nested-session case, a session's own UserPromptSubmit hook, `reap --mine`, or the hourly orphan stop TERMs and then KILLs another live Claude session. This is rare: it needs a `claude` started under a looping or long-lived shell. But it breaks Mark's hard rule, and it is the only automatic killer in the objective.
2. **`swap_used_ceiling_gib` 10 on this Mac.** OBJECTIVE.md says macOS keeps swap used high until a reboot (13.5 GiB at the lock-up). While swap used stays over 10 GiB, the hold is effectively one heavy job at a time (the floor), probably all day after any spike. This is Mark's call, but expect a throughput drop and complaints. `0` turns it off.
3. **Head-of-line blocking in the priority lane.** A high waiter held back by its own memory admit size blocks smaller normal jobs that would fit, for up to 30 min (the starvation guard).
4. **The UserPromptSubmit cost.** A heal runs a `ps` (3 s timeout) plus up to 5 s of TERM wait, at most once per 10 min per session.
5. **A narrow early-warning race.** strain.json is read, changed and renamed, and the cooldown is checked before the claim. Two observers that compute different `since` values in the same instant could each write a notice. This is cosmetic: at most two notices.
6. **Observers are aoforge jobs only.** With no heavy waiter and no running slot job, an overload produces no early warning (P-57's chosen design).
7. `job_mem.heavy` now leaves out moved light jobs (they count by the lane they asked for), so heavy slots are sized without them. This is intended, but worth watching.

## Re-verification (2026-12-31)

Requested by the coordinator for the two failing items only. Each was fixed test first (RED 3669c520, GREEN bfe480a4).

**1. Criterion 6: no stop reaches another live Claude session.**
- Fix: `hung.cjs` detect walks a flagged shell's subtree with `ownDescendants`. The walk stops at any Claude session, meaning a process with its own session file or a `claude` binary (a spare, or one whose file is gone). It never takes that process or its subtree. It keeps only processes of the flagged process's own session; for an orphan, only processes with no session. The final guard is `guardOf`, used by planFor (planHeal, planReap) and planOrphans. It refuses any pid that has a session other than the caller's own Claude among itself and its ancestors, or any session at all for an orphan. It also refuses every pid of a result with no process table, and lists the refused pids in `guarded`. The process table reaches the plans through a non-enumerable `chainOf`, which is never in the record.
- The verifier's reproduction is case 24's table (`fx.crossSessionRows`, commit 051aa9a1). Before the fix, 3669c520 showed it failing, with A's shell pids `[600, 630, 7003, 7010, 7020, 7021]`. After the fix the pids are `[600, 630]`. Before the fix `reap --mine` stopped 29 processes; after it, 25.
- Tests: `hung.test.cjs` cases 24 (heal and reap), 25 (orphans) and 26 (the guard), and `resources-cli.test.cjs` case 21b (`reap --mine` through the CLI with fake ps and kill). Each was run as a single file through `heavy --light`. Every file passes: hung 22/22, resources-cli 34/34, capacity 63/63, probe 27/27, route-results 35/35, resource-fixtures 56/56. The stack-neutrality and regex-escape guards pass 15/15 and doc-refs passes 17/17.

**2. Warning: old-layout case c ran a real `ps`.**
- Fix: `autoHeal` returns `no session file for this session` before its marker write and its `ps` when no `<pid>.json` in the sessions directory names the prompting session. This covers every hermetic-home hook spawn, not just this test. The test's `hookEnv` also carries the HOOK_ENV seams.
- Tests: `hung.test.cjs` case 27, and `old-layout.legacy.test.cjs` case c. In case c a recording fake `ps` is first on PATH. Before the fix it recorded `-axww -o pid=,ppid=,etime=,time=,rss=,command=`; now it records nothing. Before adding the env seam, the fix alone turned case c green. old-layout passes 7/7.

CI for the push of these commits: see PR #196, `test (npm test, gated)`.

## Human verification

None needed beyond closing the gap (closed). After the fix, a live check that `resources` shows hung helpers on this Mac is a nice-to-have.

---
_Verified: 2026-12-31T03:19:25Z_
_Verifier: Claude (verifier)_
