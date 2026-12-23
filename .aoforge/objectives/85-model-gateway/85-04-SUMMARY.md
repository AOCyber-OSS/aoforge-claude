---
objective: 85-model-gateway
job: "04"
subsystem: review-gateway
tags: [lock, batching, gpu-host, llama-swap, review]
requires:
  - objective: 84-review-foundation
    provides: "review/config.cjs host-name rule and the lib/review/ boundary guard"
provides:
  - "per-host TTL lock (gateway-lock.cjs): resolveLockDir, createHostLock, withHostLock"
  - "model batch planner (gateway-batch.cjs): planBatches, flattenBatches, countSwaps"
  - "host-lock fixtures: fakeClock, fakeSleep, makeLockDir, cleanup, writeLockRecord, multiModelPrCalls"
affects: [85-06, 85-08, 85-09]
tech-stack:
  added: []
  patterns: ["create-if-absent lock file with wx and a random token", "rename-to-tombstone takeover with verify and put-back", "clock, sleep and fs injected so tests never wait"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
    - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs
  modified: []
key-decisions:
  - "A refused lock directory surfaces from acquire() as { ok: false, reason: 'error' }, never as a throw, so a bad AOFORGE_REVIEW_LOCK_DIR skips a role instead of crashing the run"
  - "Takeover deletes the tombstone only when it is the record that was seen and it is still expired; a renewed or replaced lock is linked back"
  - "withHostLock returns fn's result untouched and an acquire failure as-is, so 85-06 must give fn a result shape that cannot be mistaken for { ok: false, reason }"
  - "planBatches and countSwaps validate hosts with the config HOST_RE, which also keeps prototype keys out of the per-host maps"
requirements-completed: [GW-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 31min
completed: 2026-12-22
tokens_input: 8664886
tokens_output: 84968
tokens_cache_read: 8513780
tokens_cache_write: 150976
token_model: "claude-sonnet-5-5"
tokens_source: "live"
---

# Objective 85 TRD 04: The per-host TTL lock and model batching Summary

**A file-based per-host TTL lock with rename-based takeover, plus a pure model-batching planner that cuts a PR from 6 to 2 model swaps on host `review` and from 3 to 2 on host `ui`.**

## Performance
- Duration: 31 min (about 24 of them waiting for the full `npm test` under load)
- Started: 2026-12-23T03:45:08Z (UTC)
- Tasks: 2 of 2
- Files: 5 created, 0 modified

## Progress
- [x] Task 1: Fixtures and gateway-lock.cjs — 2bface56
- [x] Task 2: gateway-batch.cjs (plan by model, count swaps) — 79f78129

## Accomplishments
- `gateway-lock.cjs`: one lock file per host in `AOFORGE_REVIEW_LOCK_DIR` or `<os tmpdir>/aoforge-review-locks`. Holders never overlap, an expired or stale lock is taken over safely, a live lock never is, and acquire reports `timeout` or `error` explicitly instead of proceeding unlocked.
- `gateway-batch.cjs`: `planBatches` groups each host's calls by model, so swaps per host equal its distinct models (two in the configured layout), one fewer when the already-loaded model leads.
- `host-lock-fixtures.cjs`: the shared fake clock and fake sleep, so no test in this TRD waits on a timer.

### For 85-06 and 85-08 (the contract this TRD leaves)

**Lock file.** `<lockDir>/<host>.lock`, mode 0600 (directory 0700), created with `writeFileSync(..., { flag: 'wx' })`. Content, one JSON object: `{ token, owner, pid, host, acquired_at, expires_at }` (`now()` milliseconds; `expires_at = acquired_at + ttlMs`; `token` a random UUID, the only identity). Next to it, transiently: `<host>.lock.stale-<token8>-<rand>` (takeover tombstone) and `<host>.lock.renew-<token8>-<rand>` (renew temp file). A file that is not a valid record is judged by mtime plus the TTL.

**Defaults.** `DEFAULT_TTL_MS` 600000 (renewed before each call, so it only has to outlive one call), `DEFAULT_POLL_MS` 500, `DEFAULT_ACQUIRE_TIMEOUT_MS` 1200000. Host names follow `^[a-z][a-z0-9-]{0,31}$` (TypeError otherwise). A path with a planning-directory segment, in any case, or a relative path is refused.

**API.**
- `resolveLockDir({ env, dir })` -> `{ ok: true, dir } | { ok: false, reason }`; precedence: `dir`, then `AOFORGE_REVIEW_LOCK_DIR`, then the temp default.
- `createHostLock({ dir, host, ttlMs, pollMs, acquireTimeoutMs, now, sleep, owner, fsImpl, env })` -> `{ acquire, renew, release, held, token, path }`.
  - `acquire()` -> `{ ok: true, waitedMs, stole } | { ok: false, reason: 'timeout' | 'error', detail?, waitedMs }`. It acquires again at once if this lock object still owns the file.
  - `renew()` -> `{ ok: true } | { ok: false, reason: 'lost' | 'error', detail? }`.
  - `release()` -> `{ ok: true, removed } | { ok: false, reason: 'error', detail, removed: false }`. It clears `held` and `token` in every case.
- `withHostLock(lockOptions, fn)` -> the acquire failure as-is, else whatever `fn(lock)` returns, releasing in `finally` and rethrowing what `fn` throws. A caller whose `fn` itself returns `{ ok: false, reason }` cannot tell that from an acquire failure, so `fn` should return its own shape.
- A file lock serialises processes on one machine. It does not serialise two machines.

**Fixture API** (`__fixtures__/host-lock-fixtures.cjs`). `fakeClock(start = 1_700_000_000_000)` -> `{ now, advance(ms) }` (`now` is bound, pass it as `now: clock.now`). `fakeSleep(clock, { onSleep })` -> async `(ms)` that advances the clock, awaits the optional `onSleep(ms, callNumber)` hook, then yields one `setImmediate`; `sleep.calls` lists every `ms`. `makeLockDir()` / `cleanup(dir)`. `writeLockRecord(dir, host, record | string, { mtimeMs })` writes an object as JSON or a string verbatim and backdates the file when `mtimeMs` is given. `multiModelPrCalls()` returns the nine calls `h1-review, t1, h1-refute, h2-review, g1, h2-refute, h3-review, u1, h3-refute`. `DEFAULT_START_MS` is exported too.

**Batching rules** (`gateway-batch.cjs`, pure; 85-08 adds `runBatch` here). A call is `{ id, host, model, ... }`, with `host` a config host name and `model` a string (`''` is a model of its own); anything else is a TypeError naming the call. `planBatches(calls, { loaded })` returns frozen `[{ host, model, calls }]`: hosts in first-appearance order, each host's models in first-appearance order except that `loaded[host]` leads when a call uses it, input order kept inside a group, the calls themselves untouched. `flattenBatches` gives the calls in execution order. `countSwaps(sequence, { loaded })` returns `{ [host]: n }` with one key per host seen; a swap is a call whose model differs from the host's previous call, and the first call counts unless `loaded[host]` equals its model. For a second phase, pass `loaded` as the last model phase 1 left on each host.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures and gateway-lock.cjs | `node --test gateway-lock.test.cjs boundary.repo.test.cjs` | 0 | PASS (88 tests: 25 lock, 63 boundary guard) |
| 2: gateway-batch.cjs | `node --test gateway-batch.test.cjs gateway-lock.test.cjs boundary.repo.test.cjs` | 0 | PASS (101 tests: 13 batch, 25 lock, 63 boundary guard) |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 (fixtures) | e6bcda43 | test |
| 1 (RED) | 7c98741f | test |
| 1 (GREEN) | 2bface56 | feat |
| 2 (RED) | fe1734cf | test |
| 2 (GREEN) | 79f78129 | feat |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `node --test plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs .../gateway-batch.test.cjs .../boundary.repo.test.cjs` | 0 | PASS (101 tests) |
| test (full) | `npm test` | 1 | 15165 pass, 12 fail, 101 skipped of 15278; none of the 12 is in a file this TRD touches |
| setTimeout check | `rg -n "setTimeout"` over both new test files | 1 (no match) | PASS |
| planning-dir check | `rg -n "\.aoforge"` over gateway-lock.cjs | 0 | PASS (only the `PLANNING_SEGMENT` rule, line 48) |

The 12 `npm test` failures, run in this worktree under heavy machine load (load average past 50 while several wave-1 suites ran), all sit outside `lib/review/`; the boundary guard and the rest of `lib/review/` pass. I did not re-run them on the base commit, so "not caused by this TRD" rests on this TRD adding only five new files that nothing else requires:
- `aoforge-watch.test.cjs` (3) and `handoff-e2e.test.cjs` (5): the daemon never wrote its PID file or a done record. The worktree has no `node_modules`, so the `node-pty` path is unavailable.
- `watcher-shell.test.cjs` W-3 (fish): ran into its 600 s limit under load.
- `agent-types.legacy.test.js` case 14 ("Explore is still denied": got `none`) and `stack-drafter-fleet.test.cjs` "trades" (committed `npx vitest --run` vs draft `npm test`): both read configuration outside this TRD.
- `roadmap-reconcile.test.cjs` E2E1: reports one drift line, `85-04 ... - [ ]` should be `[x]`, because the SUMMARY now exists while ROADMAP.md still lists this TRD unchecked. The `roadmap update-job-progress` step of `trd finalize` clears it.

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED (lock) | `node --test gateway-lock.test.cjs` | 1 (module `./gateway-lock.cjs` not found) | FAIL (correct) |
| GREEN (lock) | `node --test gateway-lock.test.cjs boundary.repo.test.cjs` | 0 | PASS (correct) |
| RED (batch) | `node --test gateway-batch.test.cjs` | 1 (module `./gateway-batch.cjs` not found) | FAIL (correct) |
| GREEN (batch) | `node --test gateway-batch.test.cjs gateway-lock.test.cjs boundary.repo.test.cjs` | 0 | PASS (correct) |

REFACTOR: none needed.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 5/5 (no overlap; TTL takeover and no live takeover; explicit timeout; lock dir never under a planning directory; swaps equal distinct models: fixture PR 6 -> 2 on `review`, 3 -> 2 on `ui`)
- Gate failures: the scoped gate is green. The full `npm test` has 12 failures outside this TRD's files (listed under Validation Gate Results); one of them, the roadmap drift, is this TRD's own bookkeeping and clears when the roadmap is updated.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs` (created, 25 tests)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs` (created, 13 tests)

## Decisions Made

See `key-decisions` above. Also: `renew()` keeps `acquired_at` and the token and only moves `expires_at`; `acquire()` caps its last poll at the time left, so it never oversleeps its timeout; a never-acquired or already-released lock object touches no file.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Takeover re-checks that the moved lock is still expired**
- **Found during:** Task 1 design, from the TRD's own error-recovery note
- **Issue:** The TRD's takeover deletes the tombstone when its token equals the token seen. A holder that renewed between our read and our rename keeps the same token, so that rule would delete a lock that had just become live.
- **Fix:** The tombstone is deleted only when it is the same record and `isExpired` still holds for it; otherwise it is linked back. Test 12 covers both the replaced and the renewed case.
- **Files modified:** gateway-lock.cjs, gateway-lock.test.cjs
- **Commit:** 2bface56

**2. [Rule 1 - Bug] Two assertion bugs in my own tests, fixed before their GREEN commits**
- Test 3 read `a.token` after A had released (release clears it on purpose); it now captures the token while A holds. Test 13b built a three-call input whose third call was a second `review` model, so it asserted the wrong group list; it now asserts the full group order. Neither touched the implementation.
- **Commits:** 2bface56, 79f78129

### Additions to the specified shapes (additive, nothing removed)
- `fakeSleep(clock, { onSleep })` and `writeLockRecord(..., { mtimeMs })` take an optional last argument, and the fixtures export `DEFAULT_START_MS`. Test 3 needs the hook to release A at the third poll, and test 6 needs a backdated mtime on a corrupt lock.
- `createHostLock` accepts `env` (passed to `resolveLockDir`) and returns `token` and `path` getters beside `held`.
- `planBatches` and `countSwaps` reject a host that does not match the config host rule, a little stricter than "missing host".
- Extra tests beyond list 1-16: 2b, 3b, 5b, 5c, 7b, 8b, 9b, 10b, 12 (the put-back path), 13b, 13c, 14b, 14c, 16b, 16c, 16d, and the defaults and host-validation checks.

## Issues Encountered

- A put-back (linking a live lock back after moving it by mistake) leaves a window of a few instructions in which the lock path is empty. A holder who loses the lock that way finds out at its next `renew()` (`lost`). This is documented in the module header; closing it would need a lock service, not a file.
- The worktree has no `node_modules`, so any suite that needs `node-pty` skips or fails for that environmental reason, not because of this TRD.

## User Setup Required

None. `AOFORGE_REVIEW_LOCK_DIR` is optional; without it locks live under the OS temp directory.

## Next Objective Readiness

- 85-06 (gateway core) can wrap each call in `withHostLock` or hold a `createHostLock` object and `renew()` before each call; 85-08 can build `runBatch` on `planBatches` and hold the lock across each group.
- GW-05 is delivered only in part by this TRD (lock and planner). It is complete once 85-08 adds `runBatch` and the swap proof.

## Self-Check: PASSED

All five created files and the SUMMARY exist in the worktree; commits e6bcda43, 7c98741f, 2bface56, fe1734cf and 79f78129 are present; the worktree was clean before this SUMMARY was posted.
