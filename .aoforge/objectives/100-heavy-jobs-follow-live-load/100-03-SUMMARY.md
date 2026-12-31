---
objective: 100-heavy-jobs-follow-live-load
job: "03"
subsystem: resources
tags: [node, resources, docker]
requires:
  - objective: 100-02
    provides: "requested_kind and promoted in slot meta (the view's row order)"
provides:
  - "probe: runDocker/runDockerAsync (bare docker, then known paths after ENOENT; dockerPaths seam), docker.cli, DOCKER_JOB_PS_ARGV, DOCKER_STATS_ARGV, parseDockerCreated, parseMemUsage, realExecAsync"
  - "probe.readSlots: held memory adds each fresh container sample once (containers_bytes per holder)"
  - "runner: the async container sampler, meta containers, record containers_peak_bytes, heartbeat rss_sample_bytes"
  - "history: a job's size is peak_rss_bytes + containers_peak_bytes"
  - "capacity: a holder counts max(tree + containers, admit); resources slots shows +N containers"
affects: [resources, runner, capacity, slots-view, history]
tech-stack:
  added: []
  patterns: ["async docker CLI sampler beside the sync tree sampler"]
key-files:
  created: []
  modified:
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
key-decisions:
  - "A known docker path counts as found when it runs: a spawn error (ENOENT, EACCES) tries the next; a timeout or an exit code returns it"
  - "The sampler also drops a sample when the job exits between its docker ps and its docker stats (no stats after the exit), not only before the meta write"
  - "forbidRealExec also replaces probe.realExecAsync, so a test that forgets the async seam is caught by the same guard"
  - "The light reading's docker gains `cli` (null when none ran); the canonical fx.reading() gains cli: 'docker'"
requirements-completed: [RES-53, RES-56]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-31
---

# Objective 100 TRD 03: Containers are charged to the job that started them Summary

**A container-creating job (go test, npm test, docker compose up -d) now samples its own containers every 30 s with one async `docker ps` and one `docker stats` (3 s each, never spawnSync). They are charged to its slot meta, its job record and its measured size, and the capacity reading counts each one once. The light reading also finds docker at its install path when launchd's PATH has none.**

## Performance

- Duration: 15 min
- Started: 2026-12-31T00:32:00Z
- Completed: 2026-12-31T00:47:00Z
- Tasks: 3 (TDD, RED then GREEN commits each)
- Files modified: 13

## Progress
- [x] Task 1: Fixtures; docker found after ENOENT; the reading charges fresh container samples once — b6f597ec
- [x] Task 2: The runner's container sampler and the job's measured size — f4b4c745
- [x] Task 3: Running jobs count their containers in the check; `resources slots` shows them — 07904ed3

## Accomplishments

- Case 5's meta `containers` value, as written (T0 = 2026-12-28T12:30:00Z = 1798461000000; c0, created an hour before the job, is never asked about):

```
{ count: 1, bytes: 1610612736, items: [ { id: 'c1', bytes: 1610612736 } ], sampled_at: 1798461000000 }
```

  The second sample answers 2GiB, and the record's `containers_peak_bytes` is 2147483648.
- Case 13's rows, as printed. slot2 is also a moved job, so the containers come before the move:

```
  slot1  aaaaaaaa        go test  4m  pid <pid>  .../src/wt-1  +1 container 1.5 GiB
  slot2  bbbbbbbb (you)  go test  4m  pid <pid>  .../src/wt-2  +2 containers 3.0 GiB  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)
```

- Case 10b proves the sampler is async. While the fake `docker ps` is pending (300 ms), the heartbeat writes its meta several times and a SIGTERM reaches the fake child at once, with the docker call still pending. No second `docker ps` starts during the pending call, and after the exit the late answer writes nothing and runs no stats.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1 | `~/.local/bin/heavy --light node --test resource-fixtures.test.cjs probe.test.cjs slot-dirs.test.cjs` (with capacity, slots-view, stuck, history, backpressure, resources-cli) | 0 (225/225) | PASS |
| 2 | `~/.local/bin/heavy --light node --test runner.test.cjs history.test.cjs` | 0 (77/77) | PASS |
| 3 | `~/.local/bin/heavy --light node --test capacity.test.cjs slots-view.test.cjs probe.test.cjs runner.test.cjs history.test.cjs resource-fixtures.test.cjs` | 0 (226/226) | PASS |

Also run, all passing: aof-slot, heavy-shim, slots, stuck, doctor 40 and 41, agents, agent-cost, refresh, schedule, resources-cli, gate-agents, agents-cap e2e. `rg -n "spawnSync|execFileSync" runner.cjs` prints nothing.

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 RED | 165628d2 | test |
| 1 GREEN | b6f597ec | feat |
| 2 RED | 3740f7cb | test |
| 2 GREEN | f4b4c745 | feat |
| 3 RED | 96e3151c | test |
| 3 GREEN | 07904ed3 | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `~/.local/bin/heavy --light node --test probe, runner, history, capacity, slots-view, resource-fixtures` | 0 (226/226) | PASS |
| test (full suite) | CI `test (npm test, gated)` on #196 after the push | pending at post time | see the objective's final report |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (Task 1) | fixtures F1-F2, probe cases 1-4 | 1 | FAIL (correct) |
| GREEN (Task 1) | fixtures, probe, slot-dirs (+ adjacent) | 0 | PASS (correct) |
| RED (Task 2) | `node --test --test-name-pattern 100-03 runner.test.cjs` (7 fail), history case 11 | 1 | FAIL (correct) |
| GREEN (Task 2) | runner, history | 0 | PASS (correct) |
| RED (Task 3) | capacity case 12, slots-view case 13 | 1 | FAIL (correct) |
| GREEN (Task 3) | the gate | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5
- Gate failures: None locally; full suite on CI

## Named expected test changes

- `probe.test.cjs` case 15 (Docker not installed) passes `dockerPaths: []`, so the ENOENT retry never stats the real `/usr/local/bin/docker`.
- `runner.test.cjs` `jobOpts` gains `dockerPaths: []`. Runner case 8 also passes it explicitly.
- `probe.test.cjs` case 13 compares the reading's docker keys with the canonical `fx.reading().docker`, and that fixture now carries `cli: 'docker'` (the reading gained `docker.cli`).
- `fx.forbidRealExec()` also guards `probe.realExecAsync` (a stray async docker call is recorded and rejected).
- No `deriveLimits` case changed. A holder without `containers_bytes` counts `max(rss, admit)` as before, and no existing history case changed: their records carry no `containers_peak_bytes`.
- No other probe case calls docker twice. Only case 15 answered ENOENT, and no other test in the repo makes docker give ENOENT.

## Files Created/Modified

- `probe.cjs`: realExecAsync, defaultDockerPaths, runDocker, runDockerAsync, parseDockerCreated, parseMemUsage, docker.cli, containers in readSlots, readFull's `system df` through the CLI the reading found, header paragraph
- `slot-dirs.cjs`: listHolders picks containers and rss_sample_bytes
- `runner.cjs`: makeContainerSampler, the third timer in spawnJob (stopped by the exit), rss_sample_bytes in the heartbeat, containers_peak_bytes in the record, dockerPaths into the inline reading, header paragraph
- `history.cjs`: jobSize
- `capacity.cjs`: dockerPaths passed to the reading; tree + containers at admit
- `slots-view.cjs`: the `+N container(s)` text
- fixtures: DOCKER_JOB_PS_ARGV, dockerJobPsText, dockerStatsText, containerScenario (text or a list of texts per call), fakeExecAsync (delay, timeout, ENOENT by name, `pending`), containersMeta

## Decisions Made

See key-decisions. Stats ids are matched exactly, else by prefix either way, because docker stats can print a short id. A container that is in the listing but missing from stats is listed with `bytes: 0`.

## Deviations from Plan

### Interpretations

- Case 7 runs the real `node --test a.test.cjs` (process.execPath, a one-test file in the temp home), not a fake. It is a node process, not a machine read. The case proves no docker call is made by either exec seam.
- Case 8's timeout part runs for about 3.4 s of real time: the fake rejects at the real 3000 ms timeout, and the job outlives it, which proves that no later tick calls docker again.
- Fixture F2 (containerScenario and fakeExecAsync) is a fixture case the test list did not name. It pins the fakes the runner cases depend on.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

100-04 (the early warning) can read each holder's `containers` and `rss_sample_bytes` from meta, and the reading's `containers_bytes`.

## Self-Check: PASSED

All six commits found; every modified file present.
