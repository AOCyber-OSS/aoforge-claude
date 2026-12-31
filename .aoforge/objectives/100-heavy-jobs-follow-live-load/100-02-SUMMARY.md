---
objective: 100-heavy-jobs-follow-live-load
job: "02"
subsystem: resources
tags: [node, resources, limiter]
requires:
  - objective: 100-01
    provides: "the live heavy gate a moved job waits under"
provides:
  - "history.jobStats byKind by asked lane (requested_kind, else kind) and byLightLabel"
  - "capacity: the light budget, limits.light_to_heavy with its reason, inputs.light_budget, lightToHeavy(limits, label)"
  - "runner: a listed light request runs heavy from job start; requested_kind and promoted in meta, queue entry and job record"
  - "resources slots: `(light -> heavy: ...)` on moved holder and waiter rows"
affects: [resources, runner, capacity, slots-view]
tech-stack:
  added: []
  patterns: []
key-files:
  created: []
  modified:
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
key-decisions:
  - "The light_to_heavy reason sits right after the light_slots reason (both paths); the list and its reason are written only when a label moves, inputs.light_budget always"
  - "claimSlot's meta and the queue entry always carry requested_kind and promoted (null when absent), so fx.pluginMeta gains the same two null keys"
  - "The runner decides the lane once from its first readCapacity; readLimits keeps the heavy lane even when a later record drops the label"
requirements-completed: [RES-52, RES-56]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 9min
completed: 2026-12-31
---

# Objective 100 TRD 02: Large light jobs run in the heavy lane Summary

**The capacity check measures each label's light-asked runs against max(job_mem.light, 1.5 GiB) and lists the ones above it in `limits.light_to_heavy`; the runner runs those light requests heavy from job start (under 100-01's live gate) and says so in the waiting line, meta, queue entry, job record and `resources slots`.**

## Performance

- Duration: 9 min
- Started: 2026-12-31T00:21:30Z
- Completed: 2026-12-31T00:30:32Z
- Tasks: 3 (TDD, RED then GREEN commits each)
- Files modified: 12

## Progress
- [x] Task 1: Fixtures; job_mem by asked lane; the light budget and light_to_heavy in the check — 15cab8f3
- [x] Task 2: The runner moves a listed light request to heavy and records why — 84eb6cc1
- [x] Task 3: `resources slots` says a job moved from light — 13c09eed

## Accomplishments

- `jobStats` counts a job by `requested_kind || kind`; `byLightLabel` holds each label's light-asked runs. Case 6: recording the moved label's runs as heavy (asked light) keeps the same 1.8 GiB budget and the same list; counting by `kind` would have pulled `flutter test` over.
- Case 3's reason, as printed:

```
light_to_heavy 1: go test 2.3 GiB (p90 of 6 light runs) over the 2.1 GiB light budget (max of 2.1 per light job and 1.5 default_job_mem_gib.light)
```

- Case 12's waiting line, as printed:

```
[aoforge] waiting for a heavy slot (moved from light: go test measures 2.3 GiB, over the 2.1 GiB light budget): slots: 2/2 held by slot1 session bbbbbbbb go test 5m, slot2 session cccccccc go test 5m; 0 ahead; waited 0m00s
```

- Case 15's holder row (columns padded by the view; the move appended last, unpadded):

```
  slot1  aaaaaaaa  go test  4m  pid <pid>  .../aodex/go  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)
```

Case 15 asserts every row of the view is byte-identical to the same view without `promoted`, except the moved holder and the moved waiter, which are their old row plus that text.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `~/.local/bin/heavy --light node --test resource-fixtures.test.cjs history.test.cjs capacity.test.cjs` | 0 (115/115) | PASS |
| 2 | `~/.local/bin/heavy --light node --test runner, slots, slot-dirs, resource-fixtures, stuck, slots-view, resources-cli` | 0 (185/185) | PASS |
| 3 | `~/.local/bin/heavy --light node --test slots-view, history, capacity, runner, resource-fixtures` | 0 (189/189) | PASS |

`rg -n "lightToHeavy\(" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` finds the one call (line 582).

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 22afed00 | test |
| 1 GREEN | 15cab8f3 | feat |
| 2 RED | 461bb349 | test |
| 2 GREEN | 84eb6cc1 | feat |
| 3 RED | 0f7ccae6 | test |
| 3 GREEN | 13c09eed | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test history, capacity, runner, slots-view, resource-fixtures` | 0 (189/189) | PASS |
| test (full suite) | CI `test (npm test, gated)` on #196 after the push | pending at post time | see the objective's final report |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | fixtures, history, capacity tests (11 new cases fail: lightRuns, byLightLabel, light_to_heavy missing) | 1 | FAIL (correct) |
| GREEN (Task 1) | same | 0 | PASS (correct) |
| RED (Task 2) | `node --test --test-name-pattern 100-02 runner.test.cjs` (cases 10-14 fail) | 1 | FAIL (correct) |
| GREEN (Task 2) | runner, slots, slot-dirs, fixtures | 0 | PASS (correct) |
| RED (Task 3) | `node --test slots-view.test.cjs` (case 15 fails) | 1 | FAIL (correct) |
| GREEN (Task 3) | the gate | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5
- Gate failures: None locally; full suite on CI

## Named expected test changes

- `resource-fixtures.test.cjs` `98-01 F1.` (writeHolders' meta, deepEqual) gains `requested_kind: null, promoted: null`: claimSlot now writes them and `fx.pluginMeta` mirrors claimSlot key for key (`95-02 F1.` passes unchanged with the new pluginMeta).
- No history or capacity case changed: records without `requested_kind` count by `kind`, and nothing moves in any existing case, so no existing reason list gained a line.

## Files Created/Modified

- `history.cjs`: askedKind, byKind by asked lane, byLightLabel
- `capacity.cjs`: lightMoves, lightToHeavy, light_to_heavy and its reason in both paths, inputs.light_budget, header paragraph
- `runner.cjs`: the asked lane and the run lane, the move at job start, the move in the waiting line, requested_kind/promoted in meta, queue entry and record
- `slots.cjs`, `slot-dirs.cjs`: requested_kind and promoted in meta, queue entry and holders
- `slots-view.cjs`: the `(light -> heavy: ...)` text
- fixtures: lightRuns, promotedCapacityFile, pluginMeta's two keys

## Decisions Made

See key-decisions. The move text in the waiting line takes the label from the promoted entry.

## Deviations from Plan

### Interpretations

- Case 11 uses the fake job (label `fake-job --exit`) as the unlisted light request, not `node --test a.test.cjs`: a fake `node` on the PATH would shadow the node that the fake job's `#!/usr/bin/env node` needs. The case still checks that an unlisted light label stays light. Cases 10, 12, 13 and 14 run a `go test -run TestX ./pkg` argv through a `go` that is a copy of the fake job on the shim PATH.
- Case 14 measures the label with a real `capacity.runCheck` over session B's history (fake machine seams), not a hand-written record.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

100-03 (containers) and 100-05 (the hook's note naming the lane) can read `promoted`/`requested_kind` from meta and the queue entry.

## Self-Check: PASSED

All six commits found; every modified file present.
