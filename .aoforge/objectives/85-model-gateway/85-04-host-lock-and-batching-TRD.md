---
objective: 85-model-gateway
trd: "04"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
  - plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs
autonomous: true
requirements: [GW-05]
must_haves:
  truths:
    - "Two holders of one host's lock never overlap: the second acquire waits (polling through an injected sleep, no real sleeps in tests) until the first releases"
    - "A lock whose TTL has expired is taken over; a live lock is never taken over, and release or renew never touches another owner's lock"
    - "Acquire gives up after its timeout with an explicit result, never by proceeding unlocked"
    - "Lock files live in AOFORGE_REVIEW_LOCK_DIR or an OS temp directory, never inside a .aoforge directory"
    - "planBatches groups calls per host by model so the number of model swaps per host equals its number of distinct models (two for the configured layout), where the naive order swaps on every alternation"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs
      provides: "fakeClock, fakeSleep, makeLockDir, cleanup, writeLockRecord, multiModelPrCalls"
      min_lines: 50
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs
      provides: "resolveLockDir, createHostLock, withHostLock and the TTL defaults"
      exports: ["resolveLockDir", "createHostLock", "withHostLock", "DEFAULT_TTL_MS", "DEFAULT_POLL_MS", "DEFAULT_ACQUIRE_TIMEOUT_MS"]
    - path: plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs
      provides: "planBatches, countSwaps, flattenBatches"
      exports: ["planBatches", "countSwaps", "flattenBatches"]
  key_links:
    - from: "gateway-lock.cjs acquire"
      to: "<lockDir>/<host>.lock"
      via: "fs.writeFileSync(..., { flag: 'wx' }) with token; expired -> rename to a tombstone, verify, retry"
      pattern: "flag: 'wx'"
    - from: "gateway-batch.cjs planBatches"
      to: "countSwaps"
      via: "the swap count of flattenBatches(planBatches(calls)) is the bound the tests assert"
      pattern: "countSwaps"
---

# TRD 85-04: The per-host TTL lock and model batching

<objective>
Give the gateway the two pieces that keep one GPU host from thrashing: a per-host lock with a TTL, held in a lock file
any process on the runner sees, and a batch planner that orders calls by model so a PR makes at most two model swaps per
host. Both take their clock and sleep as parameters, so every test runs without real sleeps.

Purpose: GW-05. "A per-host lock with a TTL serialises calls to one GPU host, and calls are batched by model so a PR
causes at most two model swaps per host." llama-swap reloads a model (tens of seconds for a 27B) whenever the requested
model changes; interleaving reviewer and refuter calls would reload on every call. The gateway core (85-06) holds the lock
around each call and the batch runner (85-08) holds it across each model group.
Output: fixtures, `gateway-lock.cjs`, `gateway-batch.cjs`, each with tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/review/
├── __fixtures__/host-lock-fixtures.cjs   ← CREATE (clock and sleep shared by 85-06, 85-08, 85-09)
├── gateway-lock.cjs                      ← CREATE
├── gateway-lock.test.cjs                 ← CREATE
├── gateway-batch.cjs                     ← CREATE
└── gateway-batch.test.cjs                ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.5 "Per-host lock", §9 which roles share a host and a model)
@plugins/aoforge/aoforge/bin/lib/review/config.cjs (HOST_RE: host names are ^[a-z][a-z0-9-]{0,31}$)
</context>

<embedded_context>

<codebase_examples>
Host name rule to reuse (review/config.cjs):
```js
const HOST_RE = /^[a-z][a-z0-9-]{0,31}$/;
```
Planning-directory refusal precedent (review/cli.cjs `parseOut`): review state never lands under `.aoforge/`; the
error says where it goes instead ("use the runner workspace or a temp dir").

Atomic create-if-absent, the primitive the lock uses:
```js
fs.writeFileSync(lockPath, JSON.stringify(record), { flag: 'wx', mode: 0o600 }); // throws EEXIST when held
```
Proposal §9 host layout the fixtures mirror: host `review` serves the reviewer and the refuter (two models, swapped by
llama-swap); host `ui` serves triage and the UI loop (one shared model) plus grounding (a second model).
</codebase_examples>

<anti_patterns>
- Real `setTimeout` waits in tests: inject `sleep`; the fixture sleep advances the fake clock and yields one
  `setImmediate`, so another async holder can finish.
- Stealing an expired lock with unlink-then-create: two waiters can both unlink and the second deletes the first's fresh
  lock. Rename the expired file to a unique tombstone, re-read it, and only delete it when its token is the one you saw.
- `release()` that deletes whatever file is there. Compare the token first.
- A lock directory under the project: the hook audit forbids runtime files in `.aoforge/`; refuse any path with a
  `.aoforge` segment.
- Claiming cross-machine serialisation: a file lock serialises processes on one runner machine. Say so in the header.
</anti_patterns>

<error_recovery>
- EACCES/EROFS on the lock directory: `acquire` resolves `{ ok: false, reason: 'error', detail: <code> }`; the gateway
  reports the role skipped with that reason. Never throw out of acquire/renew/release.
- A lock file that is not JSON (half-written by a crashed process): use its mtime plus the TTL to decide expiry.
- If the tombstone re-read shows a different token (you moved a live lock), put it back with `fs.linkSync(tomb, lock)`
  (EEXIST means someone else already holds: fine), remove the tombstone, keep waiting.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080; no names, emails, home paths, private hosts or real keys in committed files.
- Boundary guard: Node built-ins only (`fs`, `os`, `path`, `crypto`). Do not import `compat.cjs` home builders;
  `os.tmpdir()` is the default base.
- Tests create lock dirs with `fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-lock-'))` and remove them in `afterEach`;
  nothing is written outside them.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

Fixtures (`__fixtures__/host-lock-fixtures.cjs`, written first): `fakeClock(start = 1_700_000_000_000)` -> `{ now,
advance }`; `fakeSleep(clock)` -> async `(ms) => { clock.advance(ms); await new Promise(setImmediate) }` with a
`calls` array; `makeLockDir()` / `cleanup(dir)`; `writeLockRecord(dir, host, record | string)` (hand-built live, stale
and corrupt locks); `multiModelPrCalls()` (below).

`gateway-lock.test.cjs`:
1. `resolveLockDir({ env: {} })` -> `path.join(os.tmpdir(), 'aoforge-review-locks')`; `AOFORGE_REVIEW_LOCK_DIR` wins;
   an explicit `dir` option wins over both; a relative path or any path with a `.aoforge` segment (any case) ->
   `{ ok: false, reason }`.
2. acquire on a free host -> `{ ok: true, waitedMs: 0, stole: false }`; the file holds `{ token, owner, pid, host,
   acquired_at, expires_at }` with `expires_at = acquired_at + ttlMs`; mode 0600.
3. Two locks on one host (two `createHostLock` objects, same dir): A acquires; B's acquire stays pending while A holds
   (B polled through `fakeSleep`); after A releases, B resolves `ok` with `waitedMs` equal to the slept time; at no point
   do both report `held`.
4. Different hosts do not wait on each other.
5. An expired record (`expires_at` in the past) is taken over: `stole: true`; a live record is never taken over.
6. A corrupt lock file older than the TTL (by mtime) is taken over; a corrupt fresh one is not.
7. acquire with `acquireTimeoutMs: 2000, pollMs: 500` against a live lock -> `{ ok: false, reason: 'timeout' }` after 4
   sleeps; the other owner's file is untouched.
8. `renew()` moves `expires_at` forward; after another owner replaced the file, `renew()` -> `{ ok: false, reason:
   'lost' }`.
9. `release()` removes its own file (`removed: true`); with another owner's file in place -> `removed: false`, file kept.
10. An unwritable directory (a regular file where the dir should be) -> `{ ok: false, reason: 'error', detail }`, no throw.
11. `withHostLock(opts, fn)` runs `fn` once inside the lock and releases in `finally` (also when `fn` throws, which it
    rethrows); when acquire fails it resolves `{ ok: false, ... }` without calling `fn`.

`gateway-batch.test.cjs`:
12. `multiModelPrCalls()` in input order: `countSwaps` -> `{ review: 6, ui: 3 }` (reviewer and refuter alternate; ui
    goes ui-model, grounding-model, ui-model).
13. `flattenBatches(planBatches(calls))` -> `countSwaps` `{ review: 2, ui: 2 }`; every input call appears exactly once;
    calls keep their input order inside a group; hosts appear in first-appearance order.
14. `loaded: { review: 'refuter-model' }` puts the refuter group first and `countSwaps(..., { loaded })` gives
    `review: 1`.
15. Two phases (reviewer calls, then refuter calls planned with `loaded` = the last model of phase 1) -> review swaps
    total 2 over both phases.
16. A call missing `host` or with a non-string `model` -> TypeError naming the call id; `model: ''` forms its own group.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures and gateway-lock.cjs</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/__fixtures__/host-lock-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs</files>
  <action>
1. Write `host-lock-fixtures.cjs`. `multiModelPrCalls()` returns, in this order: `h1-review` (reviewer, host review,
   model reviewer-model), `t1` (triage, ui, ui-model), `h1-refute` (refuter, review, refuter-model), `h2-review`,
   `g1` (grounding, ui, grounding-model), `h2-refute`, `h3-review`, `u1` (ui-loop, ui, ui-model), `h3-refute`. Commit
   `test(85-04): host lock and batching fixtures`.
2. RED: Test list 1-11. Commit `test(85-04): failing tests for the per-host TTL lock`.
3. GREEN `gateway-lock.cjs` (header: objective 85, TRD 85-04, GW-05; "serialises calls to one host from every process
   on this machine; it cannot serialise two machines").

```js
const DEFAULT_TTL_MS = 600000;            // renewed before each call, so it only has to outlive one call
const DEFAULT_POLL_MS = 500;
const DEFAULT_ACQUIRE_TIMEOUT_MS = 1200000;
// resolveLockDir({ env = process.env, dir } = {}) -> { ok: true, dir } | { ok: false, reason }
// createHostLock({ dir, host, ttlMs, pollMs, acquireTimeoutMs, now = Date.now, sleep, owner, fsImpl = fs }) -> {
//   acquire(): Promise<{ ok: true, waitedMs, stole } | { ok: false, reason: 'timeout'|'error', detail?, waitedMs }>
//     mkdir -p dir (0o700); loop:
//       try wx-create <dir>/<host>.lock with { token: crypto.randomUUID(), owner, pid, host, acquired_at, expires_at }
//       EEXIST: read; expiry = record.expires_at, or mtime + ttl when unparseable
//         expired: rename to `${host}.lock.stale-${token8}-${rand}`; re-read; same token -> unlink tomb, retry now;
//                  different -> linkSync back (ignore EEXIST), unlink tomb
//         live: now() - start >= acquireTimeoutMs -> timeout; else await sleep(pollMs)
//       other errno -> { ok: false, reason: 'error', detail: code }
//   renew(): { ok: true } | { ok: false, reason: 'lost' }   token check, then write temp + rename with new expires_at
//   release(): { ok: true, removed }                          unlink only when the token is ours
//   get held()
// }
// withHostLock(lockOptions, fn) -> acquire; !ok -> return the failure; else try { return await fn(lock) } finally { release }
```
Host validated with `^[a-z][a-z0-9-]{0,31}$` (TypeError otherwise). Run GREEN. Commit `feat(85-04): per-host TTL lock`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-11 pass with no real sleeps (the test file finishes in well under a second); holders never overlap; expired
locks are taken over safely; failures are explicit.</done>
  <recovery>If case 3 hangs, the fake sleep is not yielding to the event loop or A's release never runs: add the
`setImmediate` yield and make sure the test resolves A's work before awaiting B.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: gateway-batch.cjs (plan by model, count swaps)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs, plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs</files>
  <action>
RED: Test list 12-16. Commit `test(85-04): failing tests for model batching`.

GREEN `gateway-batch.cjs` (pure; header: GW-05, "swaps per host = distinct models on that host, minus one when the
loaded model leads; the configured layout has at most two models per host"). 85-08 adds `runBatch` to this file.

```js
// planBatches(calls, { loaded = {} } = {}) -> [{ host, model, calls }]
//   each call: { id, host, model, ... } (host a host name, model a string; '' allowed)
//   hosts in first-appearance order; per host, model groups in first-appearance order except that loaded[host]
//   (when one of its calls uses it) goes first; input order kept inside a group; returns frozen groups, calls untouched
// flattenBatches(batches) -> calls in execution order
// countSwaps(sequence, { loaded = {} } = {}) -> { [host]: n }
//   a swap is a call whose model differs from the previous call's model on the same host; the first call on a host
//   counts unless loaded[host] equals its model
```
Run GREEN. Commit `feat(85-04): batch calls by model per host`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs  (exit 0)</verify>
  <done>Cases 12-16 pass; the fixture PR drops from 6 swaps to 2 on host review and from 3 to 2 on host ui.</done>
  <recovery>If a group order surprises a test, check first-appearance ordering per host, not across hosts.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling still in progress is reported, not fixed here.
- `rg -n "setTimeout" plugins/aoforge/aoforge/bin/lib/review/gateway-lock.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-batch.test.cjs` prints nothing.
- `rg -n "\.aoforge" plugins/aoforge/aoforge/bin/lib/review/gateway-lock.cjs` shows only the refusal rule and its message.
</verification>

<success_criteria>
- GW-05 (part): a TTL lock per host serialises holders on one machine without real sleeps in tests; batching bounds
  model swaps per host at its distinct-model count (two in the configured layout).
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-04-SUMMARY.md` (through `aof-tools summary post`),
listing the lock file format, the defaults, the fixture clock/sleep API and the batching rules for 85-06 and 85-08.
</output>
